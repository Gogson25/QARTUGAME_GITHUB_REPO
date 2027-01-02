/**
 * Real TextMeshPro (TMP_FontAsset + Texture2D SDF Atlas) writer & round-trip inspector
 * for both binary Unity SerializedFiles / AssetBundles and YAML `.asset` descriptors.
 */

import {
  readObjectByTypeTree,
  writeObjectByTypeTree,
  type UnityTypeTree,
  type UnityValue,
} from './unityTypeTree.js';
import {
  inspectTmpFontAssetDescriptor,
  type UnityTmpFontMetadata,
} from './unityFontProcessor.js';
import type { TmpSdfGenerationResult } from './unityTmpSdfGenerator.js';
import type { UnityMonoBehaviourRecord } from './unityTypes.js';

export function isTmpFontAssetMonoBehaviour(
  mb: Pick<UnityMonoBehaviourRecord, 'name' | 'scriptClassName' | 'scriptNamespace'>,
  typeTree?: UnityTypeTree | null,
): boolean {
  const cls = (mb.scriptClassName ?? '').toLowerCase();
  const ns = (mb.scriptNamespace ?? '').toLowerCase();
  if (cls === 'tmp_fontasset' || (ns === 'tmpro' && cls.includes('fontasset'))) {
    return true;
  }
  if (typeTree) {
    const names = new Set(typeTree.nodes.map((n) => n.name));
    if (
      (names.has('m_CharacterTable') || names.has('m_characterDictionary')) &&
      (names.has('m_GlyphTable') || names.has('m_glyphInfoList')) &&
      names.has('m_FaceInfo')
    ) {
      return true;
    }
  }
  return false;
}

function asObj(val: UnityValue | undefined): Record<string, UnityValue> | null {
  if (!val || typeof val !== 'object' || Array.isArray(val) || val instanceof Uint8Array) {
    return null;
  }
  return val as Record<string, UnityValue>;
}

function asNum(val: UnityValue | undefined, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function asStr(val: UnityValue | undefined, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function extractPPtrPathId(val: UnityValue | undefined): string | null {
  const obj = asObj(val);
  if (!obj) return null;
  const fileId = typeof obj.m_FileID === 'number' ? obj.m_FileID : 0;
  const pathId = obj.m_PathID;
  if (fileId !== 0 || pathId === undefined || pathId === null) return null;
  const s = typeof pathId === 'bigint' ? pathId.toString() : String(pathId);
  return s !== '0' ? s : null;
}

export interface BinaryTmpFontExtraction {
  metadata: UnityTmpFontMetadata;
  atlasTexturePathId: string | null;
}

/**
 * Extracts TMP_FontAsset metadata and its linked Texture2D atlas PathID from a binary
 * MonoBehaviour payload via its Unity TypeTree.
 */
export function extractBinaryTmpFontMetadata(
  mb: Pick<UnityMonoBehaviourRecord, 'name' | 'pathId'>,
  objBytes: Uint8Array,
  typeTree: UnityTypeTree,
  littleEndian = true,
): BinaryTmpFontExtraction | null {
  const decoded = readObjectByTypeTree(objBytes, typeTree, littleEndian);
  const root = decoded.value;
  if (!root || typeof root !== 'object') return null;

  const face = asObj(root.m_FaceInfo);
  const glyphTable = Array.isArray(root.m_GlyphTable) ? root.m_GlyphTable : [];
  const charTable = Array.isArray(root.m_CharacterTable) ? root.m_CharacterTable : [];
  const fallbackTable = Array.isArray(root.m_FallbackFontAssetTable) ? root.m_FallbackFontAssetTable : [];

  let atlasTexturePathId: string | null = null;
  if (Array.isArray(root.m_AtlasTextures) && root.m_AtlasTextures.length > 0) {
    atlasTexturePathId = extractPPtrPathId(root.m_AtlasTextures[0]);
  }
  if (!atlasTexturePathId) {
    atlasTexturePathId = extractPPtrPathId(root.atlas);
  }

  const descriptorObj = {
    m_Name: asStr(root.m_Name, mb.name || `TMP_FontAsset_${mb.pathId}`),
    m_FaceInfo: {
      m_FamilyName: asStr(face?.m_FamilyName, ''),
      m_StyleName: asStr(face?.m_StyleName, 'Regular'),
      m_PointSize: asNum(face?.m_PointSize, 0),
      m_LineHeight: asNum(face?.m_LineHeight, 0),
      m_AscentLine: asNum(face?.m_AscentLine, 0),
      m_DescentLine: asNum(face?.m_DescentLine, 0),
      m_Baseline: asNum(face?.m_Baseline, 0),
    },
    m_AtlasPopulationMode: asNum(root.m_AtlasPopulationMode, 0),
    m_AtlasWidth: asNum(root.m_AtlasWidth, 0),
    m_AtlasHeight: asNum(root.m_AtlasHeight, 0),
    m_GlyphTable: glyphTable,
    m_CharacterTable: charTable.map((c) => {
      const co = asObj(c);
      return { m_Unicode: asNum(co?.m_Unicode ?? co?.unicode, -1) };
    }),
    m_FallbackFontAssetTable: fallbackTable.map((fb) => {
      const fo = asObj(fb);
      return { m_PathID: fo?.m_PathID !== undefined ? String(fo.m_PathID) : undefined };
    }),
  };

  return {
    metadata: inspectTmpFontAssetDescriptor(JSON.stringify(descriptorObj), mb.name),
    atlasTexturePathId,
  };
}

/**
 * Finds the child schema field names inside a TypeTree array element (so MonoBehaviours with
 * stripped or version-specific TMP field names like `m_GlyphTable.Array.data` match cleanly).
 */
function findTypeTreeChildNamesForPath(typeTree: UnityTypeTree, parentName: string): Set<string> {
  const out = new Set<string>();
  const parentIdx = typeTree.nodes.findIndex((n) => n.name === parentName);
  if (parentIdx < 0) return out;
  const parentLevel = typeTree.nodes[parentIdx].level;
  for (let i = parentIdx + 1; i < typeTree.nodes.length; i += 1) {
    const n = typeTree.nodes[i];
    if (n.level <= parentLevel) break;
    out.add(n.name);
  }
  return out;
}

/**
 * Patches a binary TMP_FontAsset MonoBehaviour and its Texture2D atlas object (if present with TypeTree)
 * with Georgian SDF metrics, glyphs, character table, and Alpha8 SDF bitmap bytes.
 */
export function patchBinaryTmpFontAssetAndAtlas(params: {
  mbObjBytes: Uint8Array;
  mbTypeTree: UnityTypeTree;
  littleEndian: boolean;
  sdf: TmpSdfGenerationResult;
  textureObj?: {
    pathId: string;
    objBytes: Uint8Array;
    typeTree: UnityTypeTree;
  };
}): {
  mbBytes: Uint8Array;
  texturePathId?: string;
  textureBytes?: Uint8Array;
  glyphCountWritten: number;
  charCountWritten: number;
} {
  const { mbObjBytes, mbTypeTree, littleEndian, sdf, textureObj } = params;
  const page0 = sdf.atlasPages[0];
  if (!page0) {
    throw new Error('SDF generation produced zero atlas pages.');
  }

  const decodedMb = readObjectByTypeTree(mbObjBytes, mbTypeTree, littleEndian);
  const root = decodedMb.value;

  // Update TMP_FontAsset metadata & face metrics while preserving unrelated fields
  if ('m_AtlasWidth' in root) root.m_AtlasWidth = page0.width;
  if ('m_AtlasHeight' in root) root.m_AtlasHeight = page0.height;
  if ('m_AtlasPadding' in root) root.m_AtlasPadding = sdf.fontAssetJson.m_AtlasPadding;
  if ('m_AtlasRenderMode' in root) root.m_AtlasRenderMode = sdf.fontAssetJson.m_AtlasRenderMode;
  if ('m_AtlasPopulationMode' in root) root.m_AtlasPopulationMode = 0; // Static baked atlas
  if ('m_IsMultiAtlasTexturesEnabled' in root) root.m_IsMultiAtlasTexturesEnabled = 0;

  const origFace = asObj(root.m_FaceInfo);
  if (origFace) {
    const srcFace = sdf.fontAssetJson.m_FaceInfo;
    if ('m_FamilyName' in origFace) origFace.m_FamilyName = srcFace.m_FamilyName;
    if ('m_StyleName' in origFace) origFace.m_StyleName = srcFace.m_StyleName;
    if ('m_PointSize' in origFace) origFace.m_PointSize = srcFace.m_PointSize;
    if ('m_Scale' in origFace) origFace.m_Scale = srcFace.m_Scale;
    if ('m_UnitsPerEM' in origFace) origFace.m_UnitsPerEM = srcFace.m_UnitsPerEM;
    if ('m_LineHeight' in origFace) origFace.m_LineHeight = srcFace.m_LineHeight;
    if ('m_AscentLine' in origFace) origFace.m_AscentLine = srcFace.m_AscentLine;
    if ('m_CapLine' in origFace) origFace.m_CapLine = srcFace.m_CapLine;
    if ('m_MeanLine' in origFace) origFace.m_MeanLine = srcFace.m_MeanLine;
    if ('m_Baseline' in origFace) origFace.m_Baseline = srcFace.m_Baseline;
    if ('m_DescentLine' in origFace) origFace.m_DescentLine = srcFace.m_DescentLine;
    if ('m_SuperscriptOffset' in origFace) origFace.m_SuperscriptOffset = srcFace.m_SuperscriptOffset;
    if ('m_SuperscriptSize' in origFace) origFace.m_SuperscriptSize = srcFace.m_SuperscriptSize;
    if ('m_SubscriptOffset' in origFace) origFace.m_SubscriptOffset = srcFace.m_SubscriptOffset;
    if ('m_SubscriptSize' in origFace) origFace.m_SubscriptSize = srcFace.m_SubscriptSize;
    if ('m_UnderlineOffset' in origFace) origFace.m_UnderlineOffset = srcFace.m_UnderlineOffset;
    if ('m_UnderlineThickness' in origFace) origFace.m_UnderlineThickness = srcFace.m_UnderlineThickness;
    if ('m_StrikethroughOffset' in origFace) origFace.m_StrikethroughOffset = srcFace.m_StrikethroughOffset;
    if ('m_StrikethroughThickness' in origFace) origFace.m_StrikethroughThickness = srcFace.m_StrikethroughThickness;
    if ('m_TabWidth' in origFace) origFace.m_TabWidth = srcFace.m_TabWidth;
  }

  // Filter glyphs/chars to Atlas 0 when single-texture TMP target
  const targetGlyphs = sdf.fontAssetJson.m_GlyphTable.filter((g) => g.m_AtlasIndex === 0);
  const validGlyphSet = new Set(targetGlyphs.map((g) => g.m_Index));
  const targetChars = sdf.fontAssetJson.m_CharacterTable.filter((c) => validGlyphSet.has(c.m_GlyphIndex));

  const glyphSchemaFields = findTypeTreeChildNamesForPath(mbTypeTree, 'm_GlyphTable');
  if ('m_GlyphTable' in root) {
    root.m_GlyphTable = targetGlyphs.map((g) => {
      const rec: Record<string, UnityValue> = {
        m_Index: g.m_Index,
        m_Metrics: {
          m_Width: g.m_Metrics.m_Width,
          m_Height: g.m_Metrics.m_Height,
          m_HorizontalBearingX: g.m_Metrics.m_HorizontalBearingX,
          m_HorizontalBearingY: g.m_Metrics.m_HorizontalBearingY,
          m_HorizontalAdvance: g.m_Metrics.m_HorizontalAdvance,
        },
        m_GlyphRect: {
          m_X: g.m_GlyphRect.m_X,
          m_Y: g.m_GlyphRect.m_Y,
          m_Width: g.m_GlyphRect.m_Width,
          m_Height: g.m_GlyphRect.m_Height,
        },
        m_Scale: g.m_Scale,
        m_AtlasIndex: 0,
      };
      if (glyphSchemaFields.has('m_ClassDefinitionType')) {
        rec.m_ClassDefinitionType = g.m_ClassDefinitionType;
      }
      return rec;
    });
  }

  const charSchemaFields = findTypeTreeChildNamesForPath(mbTypeTree, 'm_CharacterTable');
  if ('m_CharacterTable' in root) {
    root.m_CharacterTable = targetChars.map((c) => {
      const rec: Record<string, UnityValue> = {};
      if (charSchemaFields.size === 0 || charSchemaFields.has('m_ElementType')) {
        rec.m_ElementType = c.m_ElementType;
      }
      rec.m_Unicode = c.m_Unicode;
      rec.m_GlyphIndex = c.m_GlyphIndex;
      rec.m_Scale = c.m_Scale;
      return rec;
    });
  }

  // Clear stale kerning table referencing old glyph indices
  if ('m_GlyphPairAdjustmentRecords' in root && Array.isArray(root.m_GlyphPairAdjustmentRecords)) {
    root.m_GlyphPairAdjustmentRecords = [];
  }

  const mbBytes = writeObjectByTypeTree(root, mbTypeTree, littleEndian, decodedMb.trailingBytes);

  let textureBytes: Uint8Array | undefined;
  let texturePathId: string | undefined;
  if (textureObj) {
    const decodedTex = readObjectByTypeTree(textureObj.objBytes, textureObj.typeTree, littleEndian);
    const texRoot = decodedTex.value;
    if ('m_Width' in texRoot) texRoot.m_Width = page0.width;
    if ('m_Height' in texRoot) texRoot.m_Height = page0.height;
    if ('m_CompleteImageSize' in texRoot) texRoot.m_CompleteImageSize = page0.alpha8.length;
    if ('m_MipsStripped' in texRoot) texRoot.m_MipsStripped = 0;
    if ('m_TextureFormat' in texRoot) texRoot.m_TextureFormat = 1; // TextureFormat.Alpha8
    if ('m_MipCount' in texRoot) texRoot.m_MipCount = 1;
    if ('m_ImageCount' in texRoot) texRoot.m_ImageCount = 1;
    if ('m_TextureDimension' in texRoot) texRoot.m_TextureDimension = 2;
    if ('image data' in texRoot) {
      texRoot['image data'] = page0.alpha8;
    } else if ('m_ImageData' in texRoot) {
      texRoot.m_ImageData = page0.alpha8;
    }
    const streamData = asObj(texRoot.m_StreamData);
    if (streamData) {
      if ('offset' in streamData) streamData.offset = 0;
      if ('size' in streamData) streamData.size = 0;
      if ('path' in streamData) streamData.path = '';
    }
    textureBytes = writeObjectByTypeTree(
      texRoot,
      textureObj.typeTree,
      littleEndian,
      decodedTex.trailingBytes,
    );
    texturePathId = textureObj.pathId;
  }

  return {
    mbBytes,
    texturePathId,
    textureBytes,
    glyphCountWritten: targetGlyphs.length,
    charCountWritten: targetChars.length,
  };
}

function replaceYamlScalarField(yaml: string, key: string, value: string | number): string {
  const re = new RegExp(`^(\\s*${key}:\\s*).*$`, 'm');
  if (re.test(yaml)) {
    return yaml.replace(re, `$1${value}`);
  }
  return yaml;
}

function replaceYamlBlock(yaml: string, key: string, blockBody: string): string {
  const headerRe = new RegExp(`^(\\s*)${key}:(?:\\s*\\[\\]|\\s*\\{\\})?\\r?\\n`, 'm');
  const match = yaml.match(headerRe);
  if (!match || match.index === undefined) return yaml;

  const indent = match[1];
  const afterHeaderIdx = match.index + match[0].length;
  const rest = yaml.slice(afterHeaderIdx);
  const lines = rest.split(/\r?\n/);
  let endLineIdx = 0;

  // Consume child lines belonging to this key (more indented or list items at >= indent)
  while (endLineIdx < lines.length) {
    const line = lines[endLineIdx];
    if (line.trim() === '') {
      endLineIdx += 1;
      continue;
    }
    const lineIndentMatch = line.match(/^(\s*)/);
    const lineIndent = lineIndentMatch ? lineIndentMatch[1].length : 0;
    const isListChild = line.startsWith(`${indent}- `) || line.startsWith(`${indent}  `);
    if (lineIndent > indent.length || isListChild) {
      endLineIdx += 1;
    } else {
      break;
    }
  }

  const remaining = lines.slice(endLineIdx).join('\n');
  const formattedHeader = `${indent}${key}:\n${blockBody}`;
  return `${yaml.slice(0, match.index)}${formattedHeader}${remaining}`;
}

/**
 * Updates a Unity YAML `TMP_FontAsset` `.asset` file in-place with generated Georgian
 * face metrics, glyph table, character table, and atlas dimensions.
 */
export function updateUnityYamlTmpFontAsset(
  yamlContent: string,
  sdf: TmpSdfGenerationResult,
): { updatedYaml: string; verification: UnityTmpFontMetadata } {
  const page0 = sdf.atlasPages[0];
  if (!page0) {
    throw new Error('SDF generation produced zero atlas pages.');
  }
  let out = yamlContent;
  const f = sdf.fontAssetJson.m_FaceInfo;

  out = replaceYamlScalarField(out, 'm_FamilyName', f.m_FamilyName);
  out = replaceYamlScalarField(out, 'm_StyleName', f.m_StyleName);
  out = replaceYamlScalarField(out, 'm_PointSize', f.m_PointSize);
  out = replaceYamlScalarField(out, 'm_Scale', f.m_Scale);
  out = replaceYamlScalarField(out, 'm_UnitsPerEM', f.m_UnitsPerEM);
  out = replaceYamlScalarField(out, 'm_LineHeight', f.m_LineHeight);
  out = replaceYamlScalarField(out, 'm_AscentLine', f.m_AscentLine);
  out = replaceYamlScalarField(out, 'm_CapLine', f.m_CapLine);
  out = replaceYamlScalarField(out, 'm_MeanLine', f.m_MeanLine);
  out = replaceYamlScalarField(out, 'm_Baseline', f.m_Baseline);
  out = replaceYamlScalarField(out, 'm_DescentLine', f.m_DescentLine);
  out = replaceYamlScalarField(out, 'm_AtlasWidth', page0.width);
  out = replaceYamlScalarField(out, 'm_AtlasHeight', page0.height);
  out = replaceYamlScalarField(out, 'm_AtlasPadding', sdf.fontAssetJson.m_AtlasPadding);
  out = replaceYamlScalarField(out, 'm_AtlasPopulationMode', 0);

  const glyphLines = sdf.fontAssetJson.m_GlyphTable
    .map((g) =>
      [
        `  - m_Index: ${g.m_Index}`,
        `    m_Metrics:`,
        `      m_Width: ${g.m_Metrics.m_Width}`,
        `      m_Height: ${g.m_Metrics.m_Height}`,
        `      m_HorizontalBearingX: ${g.m_Metrics.m_HorizontalBearingX}`,
        `      m_HorizontalBearingY: ${g.m_Metrics.m_HorizontalBearingY}`,
        `      m_HorizontalAdvance: ${g.m_Metrics.m_HorizontalAdvance}`,
        `    m_GlyphRect:`,
        `      m_X: ${g.m_GlyphRect.m_X}`,
        `      m_Y: ${g.m_GlyphRect.m_Y}`,
        `      m_Width: ${g.m_GlyphRect.m_Width}`,
        `      m_Height: ${g.m_GlyphRect.m_Height}`,
        `    m_Scale: ${g.m_Scale}`,
        `    m_AtlasIndex: ${g.m_AtlasIndex}`,
        `    m_ClassDefinitionType: ${g.m_ClassDefinitionType}`,
      ].join('\n'),
    )
    .join('\n') + '\n';

  const charLines = sdf.fontAssetJson.m_CharacterTable
    .map((c) =>
      [
        `  - m_ElementType: ${c.m_ElementType}`,
        `    m_Unicode: ${c.m_Unicode}`,
        `    m_GlyphIndex: ${c.m_GlyphIndex}`,
        `    m_Scale: ${c.m_Scale}`,
      ].join('\n'),
    )
    .join('\n') + '\n';

  out = replaceYamlBlock(out, 'm_GlyphTable', glyphLines);
  out = replaceYamlBlock(out, 'm_CharacterTable', charLines);

  const verification = inspectTmpFontAssetDescriptor(out, sdf.fontAssetJson.m_Name);
  return { updatedYaml: out, verification };
}
