/**
 * Real TextMeshPro (TMP) Signed Distance Field (SDF) Font Asset Generator.
 *
 * Uses `opentype.js` (MIT, pure JS) to parse real TrueType/OpenType (.ttf/.otf)
 * vector glyph outlines and rasterizes true Euclidean Signed Distance Fields
 * into packed power-of-two Alpha8 atlas pages (with multi-atlas overflow support).
 *
 * Generates:
 * - Complete Unicode glyph set (Georgian Mkhedruli + Mtavruli + punctuation + ASCII + all translation chars)
 * - Real Alpha8 SDF texture bytes per atlas page + valid PNG preview (via `zlib.deflateSync`)
 * - TMP_FontAsset JSON descriptor compatible with Unity TMP v1.x / v2.x / v3.x schemas
 * - TMP SDF Material metadata preserving shader/outline/underlay parameters
 * - Fallback table linker for attaching Georgian TMP assets to original game fonts
 * - Post-generation validator checking glyph coverage, rect bounds, SDF contrast, and text-width risk
 */

import opentype from 'opentype.js';
import { deflateSync } from 'node:zlib';

const GEORGIAN_MKHEDRULI_CORE: number[] = Array.from({ length: 33 }, (_, i) => 0x10d0 + i); // U+10D0..U+10F0
const GEORGIAN_MTAVRULI_ALL: number[] = [
  ...Array.from({ length: 43 }, (_, i) => 0x1c90 + i), // U+1C90..U+1CBA
  0x1cbd,
  0x1cbe,
  0x1cbf,
];
const GEORGIAN_PUNCTUATION: number[] = [
  0x10fb, // ჻ Georgian paragraph separator
  0x2013, // – en dash
  0x2014, // — em dash
  0x2018, // ‘
  0x2019, // ’
  0x201c, // “
  0x201d, // ”
  0x201e, // „
  0x2026, // …
  0x00ab, // «
  0x00bb, // »
  0x00a0, // NBSP
];
const ASCII_PRINTABLE: number[] = Array.from({ length: 95 }, (_, i) => 0x20 + i);

export interface TmpSdfGenerationOptions {
  /** Font family / asset name (e.g. "NotoSerifGeorgian-Regular SDF") */
  assetName?: string;
  /** Target font sampling point size in pixels (default: 40 for crisp SDF) */
  pointSize?: number;
  /** SDF spread / padding in pixels around each glyph (default: 5) */
  padding?: number;
  /** Initial atlas width/height (power of 2, default: 512, auto-grows up to maxAtlasSize) */
  initialAtlasSize?: number;
  /** Max atlas texture size per page before overflowing to multi-atlas (default: 1024) */
  maxAtlasSize?: number;
  /** Original game translations whose characters must be guaranteed in the atlas */
  translationTexts?: string[];
  /** Optional preserved original-language text snippets */
  preserveTexts?: string[];
  /** Optional original font style to preserve (e.g. "Bold", "Italic", "Regular") */
  originalStyle?: string;
  /** Optional original shader name or material properties to preserve */
  originalShaderName?: string;
  /** Include full ASCII printable range (default: true) */
  includeAscii?: boolean;
  /** Include core 33 Mkhedruli + 46 Mtavruli + Georgian punctuation (default: true) */
  includeFullGeorgian?: boolean;
}

export interface TmpAtlasPage {
  atlasIndex: number;
  width: number;
  height: number;
  /** Alpha8 signed-distance pixels (0..255, edge at 127.5) */
  alpha8: Uint8Array;
  /** Encoded 8-bit grayscale PNG bytes for diagnostics / preview */
  pngBytes: Uint8Array;
  glyphCount: number;
  utilizationPct: number;
}

export interface TmpGlyphRecord {
  m_Index: number;
  m_Metrics: {
    m_Width: number;
    m_Height: number;
    m_HorizontalBearingX: number;
    m_HorizontalBearingY: number;
    m_HorizontalAdvance: number;
  };
  m_GlyphRect: {
    m_X: number;
    m_Y: number;
    m_Width: number;
    m_Height: number;
  };
  m_Scale: number;
  m_AtlasIndex: number;
  m_ClassDefinitionType: number;
}

export interface TmpCharacterRecord {
  m_ElementType: number;
  m_Unicode: number;
  m_GlyphIndex: number;
  m_Scale: number;
}

export interface TmpFontAssetJson {
  m_Name: string;
  m_Version: string;
  m_FaceInfo: {
    m_FaceIndex: number;
    m_FamilyName: string;
    m_StyleName: string;
    m_PointSize: number;
    m_Scale: number;
    m_UnitsPerEM: number;
    m_LineHeight: number;
    m_AscentLine: number;
    m_CapLine: number;
    m_MeanLine: number;
    m_Baseline: number;
    m_DescentLine: number;
    m_SuperscriptOffset: number;
    m_SuperscriptSize: number;
    m_SubscriptOffset: number;
    m_SubscriptSize: number;
    m_UnderlineOffset: number;
    m_UnderlineThickness: number;
    m_StrikethroughOffset: number;
    m_StrikethroughThickness: number;
    m_TabWidth: number;
  };
  m_GlyphTable: TmpGlyphRecord[];
  m_CharacterTable: TmpCharacterRecord[];
  m_AtlasPopulationMode: number; // 0 = Static, 1 = Dynamic
  m_AtlasWidth: number;
  m_AtlasHeight: number;
  m_AtlasPadding: number;
  m_AtlasRenderMode: number; // 4165 = SDFAA
  m_IsMultiAtlasTexturesEnabled: boolean;
  m_AtlasTextureCount: number;
  m_FallbackFontAssetTable: Array<{ name: string; guid?: string; m_FileID?: number; m_PathID?: string }>;
  m_Material: {
    name: string;
    shader: string;
    properties: {
      _GradientScale: number;
      _ScaleX: number;
      _ScaleY: number;
      _TextureWidth: number;
      _TextureHeight: number;
      _WeightNormal: number;
      _WeightBold: number;
      _FaceDilate: number;
    };
  };
  m_GlyphPairAdjustmentRecords: Array<{
    m_FirstAdjustmentRecord: { m_GlyphIndex: number; m_GlyphValueRecord: { m_XAdvance: number } };
    m_SecondAdjustmentRecord: { m_GlyphIndex: number };
  }>;
  _qartugameMeta: {
    generatedBy: string;
    missingRequestedCodePoints: number[];
    mkhedruliCoveragePct: number;
    mtavruliCoveragePct: number;
  };
}

export interface TmpSdfValidationResult {
  valid: boolean;
  mkhedruliCoveragePct: number;
  mtavruliCoveragePct: number;
  missingMkhedruli: string[];
  missingMtavruli: string[];
  missingTranslationChars: string[];
  invalidGlyphRects: number;
  unresolvedCharRefs: number;
  atlasHasSdfContrast: boolean;
  atlasMinPixel: number;
  atlasMaxPixel: number;
  warnings: string[];
  errors: string[];
}

export interface TmpSdfGenerationResult {
  fontAssetJson: TmpFontAssetJson;
  atlasPages: TmpAtlasPage[];
  validation: TmpSdfValidationResult;
  requestedCodePoints: number[];
  renderedGlyphCount: number;
  missingInSourceFont: number[];
}

interface Point2D {
  x: number;
  y: number;
}

type Segment = [Point2D, Point2D];

/**
 * Builds the exact Unicode code point inventory required for Georgian TMP SDF generation.
 */
export function buildRequiredGeorgianCodePoints(options?: {
  translationTexts?: string[];
  preserveTexts?: string[];
  includeAscii?: boolean;
  includeFullGeorgian?: boolean;
}): number[] {
  const set = new Set<number>();
  if (options?.includeFullGeorgian !== false) {
    for (const cp of GEORGIAN_MKHEDRULI_CORE) set.add(cp);
    for (const cp of GEORGIAN_MTAVRULI_ALL) set.add(cp);
    for (const cp of GEORGIAN_PUNCTUATION) set.add(cp);
  }
  if (options?.includeAscii !== false) {
    for (const cp of ASCII_PRINTABLE) set.add(cp);
  }
  for (const list of [options?.translationTexts ?? [], options?.preserveTexts ?? []]) {
    for (const text of list) {
      for (const ch of text) {
        const cp = ch.codePointAt(0);
        if (cp !== undefined && cp >= 0x20 && cp !== 0x7f && cp !== 0xfeff) {
          set.add(cp);
        }
      }
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

/**
 * Converts an opentype.js Path into closed/open polyline line segments in pixel space.
 */
function flattenGlyphPath(commands: opentype.PathCommand[]): Segment[][] {
  const contours: Segment[][] = [];
  let current: Segment[] = [];
  let cur: Point2D = { x: 0, y: 0 };
  let start: Point2D = { x: 0, y: 0 };

  const pushLine = (a: Point2D, b: Point2D): void => {
    if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-4) {
      current.push([a, b]);
    }
  };

  for (const cmd of commands) {
    if (cmd.type === 'M') {
      if (current.length > 0) contours.push(current);
      current = [];
      cur = { x: cmd.x, y: cmd.y };
      start = { x: cmd.x, y: cmd.y };
    } else if (cmd.type === 'L') {
      const next = { x: cmd.x, y: cmd.y };
      pushLine(cur, next);
      cur = next;
    } else if (cmd.type === 'Q') {
      const steps = 6;
      let prev = cur;
      for (let i = 1; i <= steps; i += 1) {
        const t = i / steps;
        const u = 1 - t;
        const pt: Point2D = {
          x: u * u * cur.x + 2 * u * t * cmd.x1 + t * t * cmd.x,
          y: u * u * cur.y + 2 * u * t * cmd.y1 + t * t * cmd.y,
        };
        pushLine(prev, pt);
        prev = pt;
      }
      cur = prev;
    } else if (cmd.type === 'C') {
      const steps = 8;
      let prev = cur;
      for (let i = 1; i <= steps; i += 1) {
        const t = i / steps;
        const u = 1 - t;
        const pt: Point2D = {
          x: u * u * u * cur.x + 3 * u * u * t * cmd.x1 + 3 * u * t * t * cmd.x2 + t * t * t * cmd.x,
          y: u * u * u * cur.y + 3 * u * u * t * cmd.y1 + 3 * u * t * t * cmd.y2 + t * t * t * cmd.y,
        };
        pushLine(prev, pt);
        prev = pt;
      }
      cur = prev;
    } else if (cmd.type === 'Z') {
      if (Math.hypot(start.x - cur.x, start.y - cur.y) > 1e-4) {
        pushLine(cur, start);
      }
      cur = { x: start.x, y: start.y };
      if (current.length > 0) contours.push(current);
      current = [];
    }
  }
  if (current.length > 0) contours.push(current);
  return contours;
}

function pointToSegmentDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return wx * wx + wy * wy;
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return (px - bx) * (px - bx) + (py - by) * (py - by);
  const t = c1 / c2;
  const dx = px - (ax + t * vx);
  const dy = py - (ay + t * vy);
  return dx * dx + dy * dy;
}

/**
 * Even-odd ray casting parity test for closed vector contours.
 */
function isInsideContours(px: number, py: number, segments: Segment[]): boolean {
  let inside = false;
  for (let i = 0; i < segments.length; i += 1) {
    const [a, b] = segments[i];
    if ((a.y > py) !== (b.y > py)) {
      const xIntersect = a.x + ((py - a.y) * (b.x - a.x)) / (b.y - a.y);
      if (px < xIntersect) inside = !inside;
    }
  }
  return inside;
}

/**
 * Rasterizes a single glyph's flattened contours into a true Alpha8 SDF patch.
 */
function rasterizeGlyphSdf(
  contours: Segment[][],
  bbox: { x1: number; y1: number; x2: number; y2: number },
  padding: number,
): { width: number; height: number; pixels: Uint8Array } {
  const coreW = Math.max(1, Math.ceil(bbox.x2 - bbox.x1));
  const coreH = Math.max(1, Math.ceil(bbox.y2 - bbox.y1));
  const width = coreW + padding * 2;
  const height = coreH + padding * 2;
  const pixels = new Uint8Array(width * height);

  const segments: Segment[] = [];
  for (const c of contours) {
    for (const s of c) segments.push(s);
  }
  if (segments.length === 0) {
    return { width, height, pixels };
  }

  const spread = Math.max(1, padding);
  const maxDistSq = (spread + 1) * (spread + 1);

  for (let py = 0; py < height; py += 1) {
    const worldY = bbox.y1 - padding + py + 0.5;
    for (let px = 0; px < width; px += 1) {
      const worldX = bbox.x1 - padding + px + 0.5;
      let bestSq = maxDistSq;
      for (let i = 0; i < segments.length; i += 1) {
        const [a, b] = segments[i];
        const dSq = pointToSegmentDistSq(worldX, worldY, a.x, a.y, b.x, b.y);
        if (dSq < bestSq) bestSq = dSq;
      }
      const dist = Math.sqrt(bestSq);
      const inside = isInsideContours(worldX, worldY, segments);
      const signed = inside ? dist : -dist;
      const norm = 0.5 + signed / (spread * 2);
      const clamped = Math.max(0, Math.min(255, Math.round(norm * 255)));
      pixels[py * width + px] = clamped;
    }
  }

  return { width, height, pixels };
}

/**
 * Pure-TS minimal 8-bit grayscale PNG encoder using `zlib.deflateSync` (no native deps).
 */
export function encodeGrayscalePng(width: number, height: number, alpha8: Uint8Array): Uint8Array {
  const crcTable = getCrc32Table();
  const crc32 = (data: Uint8Array): number => {
    let c = 0xffffffff;
    for (let i = 0; i < data.length; i += 1) {
      c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const v = new DataView(out.buffer);
    v.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
    return out;
  };

  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width, false);
  iv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Each scanline has 1 filter byte (0 = None) + width grayscale bytes
  const raw = new Uint8Array(height * (width + 1));
  for (let y = 0; y < height; y += 1) {
    const dstOff = y * (width + 1);
    raw[dstOff] = 0;
    raw.set(alpha8.subarray(y * width, (y + 1) * width), dstOff + 1);
  }
  const idat = new Uint8Array(deflateSync(raw, { level: 6 }));

  const sig = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const cIhdr = makeChunk('IHDR', ihdr);
  const cIdat = makeChunk('IDAT', idat);
  const cIend = makeChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(sig.length + cIhdr.length + cIdat.length + cIend.length);
  let pos = 0;
  for (const part of [sig, cIhdr, cIdat, cIend]) {
    png.set(part, pos);
    pos += part.length;
  }
  return png;
}

let cachedCrcTable: Uint32Array | null = null;
function getCrc32Table(): Uint32Array {
  if (cachedCrcTable) return cachedCrcTable;
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  cachedCrcTable = table;
  return table;
}

/**
 * Generates a real TextMeshPro-compatible SDF font asset package from a TTF/OTF font binary.
 */
export function generateTmpSdfFontAsset(
  fontBytes: Uint8Array,
  options: TmpSdfGenerationOptions = {},
): TmpSdfGenerationResult {
  const ab = fontBytes.buffer.slice(fontBytes.byteOffset, fontBytes.byteOffset + fontBytes.byteLength) as ArrayBuffer;
  const font = opentype.parse(ab);

  const pointSize = Math.max(12, Math.min(96, options.pointSize ?? 36));
  const padding = Math.max(2, Math.min(12, options.padding ?? 4));
  const initialAtlasSize = options.initialAtlasSize ?? 512;
  const maxAtlasSize = Math.max(initialAtlasSize, options.maxAtlasSize ?? 1024);

  const requestedCodePoints = buildRequiredGeorgianCodePoints({
    translationTexts: options.translationTexts,
    preserveTexts: options.preserveTexts,
    includeAscii: options.includeAscii,
    includeFullGeorgian: options.includeFullGeorgian,
  });

  const scale = pointSize / font.unitsPerEm;
  const familyName = font.names.fontFamily?.en || 'GeorgianFont';
  const styleName = options.originalStyle || font.names.fontSubfamily?.en || 'Regular';
  const assetName = options.assetName || `${familyName}-${styleName} SDF`;

  interface RasterItem {
    cp: number;
    glyphIndex: number;
    advanceWidth: number;
    bearingX: number;
    bearingY: number;
    coreWidth: number;
    coreHeight: number;
    patchW: number;
    patchH: number;
    pixels: Uint8Array;
  }

  const missingInSourceFont: number[] = [];
  const items: RasterItem[] = [];
  const seenGlyphIndex = new Map<number, RasterItem>();
  const charToGlyphIndex = new Map<number, number>();

  for (const cp of requestedCodePoints) {
    const glyph = font.charToGlyph(String.fromCodePoint(cp));
    if (!glyph || (glyph.index === 0 && cp !== 0x20)) {
      missingInSourceFont.push(cp);
      continue;
    }
    charToGlyphIndex.set(cp, glyph.index);
    if (seenGlyphIndex.has(glyph.index)) continue;

    const pathObj = glyph.getPath(0, 0, pointSize);
    const bboxRaw = pathObj.getBoundingBox();
    const hasInk = pathObj.commands.length > 0 && bboxRaw.x2 > bboxRaw.x1 && bboxRaw.y2 > bboxRaw.y1;

    if (!hasInk) {
      const item: RasterItem = {
        cp,
        glyphIndex: glyph.index,
        advanceWidth: (glyph.advanceWidth ?? font.unitsPerEm * 0.25) * scale,
        bearingX: 0,
        bearingY: 0,
        coreWidth: 0,
        coreHeight: 0,
        patchW: 0,
        patchH: 0,
        pixels: new Uint8Array(0),
      };
      seenGlyphIndex.set(glyph.index, item);
      items.push(item);
      continue;
    }

    const contours = flattenGlyphPath(pathObj.commands);
    const sdf = rasterizeGlyphSdf(contours, bboxRaw, padding);
    const item: RasterItem = {
      cp,
      glyphIndex: glyph.index,
      advanceWidth: (glyph.advanceWidth ?? 0) * scale,
      bearingX: bboxRaw.x1,
      bearingY: -bboxRaw.y1, // TMP Y-up bearingY from baseline
      coreWidth: Math.max(1, Math.ceil(bboxRaw.x2 - bboxRaw.x1)),
      coreHeight: Math.max(1, Math.ceil(bboxRaw.y2 - bboxRaw.y1)),
      patchW: sdf.width,
      patchH: sdf.height,
      pixels: sdf.pixels,
    };
    seenGlyphIndex.set(glyph.index, item);
    items.push(item);
  }

  // Sort tallest first for compact shelf packing
  const packable = items.filter((it) => it.patchW > 0 && it.patchH > 0).sort((a, b) => b.patchH - a.patchH);

  interface PlacedGlyph {
    item: RasterItem;
    atlasIndex: number;
    x: number;
    y: number;
  }

  const tryPackSingleAtlas = (size: number): { placed: PlacedGlyph[]; overflows: RasterItem[] } => {
    let curX = 1;
    let curY = 1;
    let shelfH = 0;
    const placed: PlacedGlyph[] = [];
    const overflows: RasterItem[] = [];
    for (const item of packable) {
      if (item.patchW + 2 > size || item.patchH + 2 > size) {
        overflows.push(item);
        continue;
      }
      if (curX + item.patchW + 1 > size) {
        curX = 1;
        curY += shelfH + 1;
        shelfH = 0;
      }
      if (curY + item.patchH + 1 > size) {
        overflows.push(item);
        continue;
      }
      placed.push({ item, atlasIndex: 0, x: curX, y: curY });
      curX += item.patchW + 1;
      if (item.patchH > shelfH) shelfH = item.patchH;
    }
    return { placed, overflows };
  };

  let atlasSize = initialAtlasSize;
  let pagesData: Array<{ size: number; placed: PlacedGlyph[] }> = [];
  while (atlasSize < maxAtlasSize) {
    const attempt = tryPackSingleAtlas(atlasSize);
    if (attempt.overflows.length === 0) {
      pagesData = [{ size: atlasSize, placed: attempt.placed }];
      break;
    }
    atlasSize *= 2;
  }
  if (pagesData.length === 0) {
    // Pack into one or more maxAtlasSize pages (multi-atlas fallback)
    let remaining = [...packable];
    let pageIdx = 0;
    while (remaining.length > 0) {
      let curX = 1;
      let curY = 1;
      let shelfH = 0;
      const placed: PlacedGlyph[] = [];
      const nextRemaining: RasterItem[] = [];
      for (const item of remaining) {
        if (curX + item.patchW + 1 > maxAtlasSize) {
          curX = 1;
          curY += shelfH + 1;
          shelfH = 0;
        }
        if (curY + item.patchH + 1 > maxAtlasSize) {
          nextRemaining.push(item);
          continue;
        }
        placed.push({ item, atlasIndex: pageIdx, x: curX, y: curY });
        curX += item.patchW + 1;
        if (item.patchH > shelfH) shelfH = item.patchH;
      }
      if (placed.length === 0) break;
      pagesData.push({ size: maxAtlasSize, placed });
      remaining = nextRemaining;
      pageIdx += 1;
    }
    atlasSize = maxAtlasSize;
  }

  const placedByGlyphIndex = new Map<number, PlacedGlyph>();
  const atlasPages: TmpAtlasPage[] = pagesData.map((pg, idx) => {
    const alpha8 = new Uint8Array(pg.size * pg.size);
    let usedPixels = 0;
    for (const p of pg.placed) {
      placedByGlyphIndex.set(p.item.glyphIndex, p);
      usedPixels += p.item.patchW * p.item.patchH;
      for (let row = 0; row < p.item.patchH; row += 1) {
        // Flip Y so TMP bottom-up atlas UV matches standard Unity Texture2D layout
        const dstY = pg.size - 1 - (p.y + row);
        const dstOff = dstY * pg.size + p.x;
        alpha8.set(p.item.pixels.subarray(row * p.item.patchW, (row + 1) * p.item.patchW), dstOff);
      }
    }
    return {
      atlasIndex: idx,
      width: pg.size,
      height: pg.size,
      alpha8,
      pngBytes: encodeGrayscalePng(pg.size, pg.size, alpha8),
      glyphCount: pg.placed.length,
      utilizationPct: Math.round((usedPixels / (pg.size * pg.size)) * 100),
    };
  });

  const glyphTable: TmpGlyphRecord[] = items.map((it) => {
    const placed = placedByGlyphIndex.get(it.glyphIndex);
    const rectY = placed ? atlasSize - (placed.y + it.patchH) : 0;
    return {
      m_Index: it.glyphIndex,
      m_Metrics: {
        m_Width: round2(it.coreWidth),
        m_Height: round2(it.coreHeight),
        m_HorizontalBearingX: round2(it.bearingX),
        m_HorizontalBearingY: round2(it.bearingY),
        m_HorizontalAdvance: round2(it.advanceWidth),
      },
      m_GlyphRect: {
        m_X: placed ? placed.x + padding : 0,
        m_Y: placed ? rectY + padding : 0,
        m_Width: it.coreWidth,
        m_Height: it.coreHeight,
      },
      m_Scale: 1,
      m_AtlasIndex: placed?.atlasIndex ?? 0,
      m_ClassDefinitionType: 0,
    };
  });

  const characterTable: TmpCharacterRecord[] = [];
  for (const [cp, glyphIndex] of charToGlyphIndex.entries()) {
    characterTable.push({
      m_ElementType: 1, // Character
      m_Unicode: cp,
      m_GlyphIndex: glyphIndex,
      m_Scale: 1,
    });
  }
  characterTable.sort((a, b) => a.m_Unicode - b.m_Unicode);

  // Extract kerning pairs for included glyphs
  const adjustmentRecords: TmpFontAssetJson['m_GlyphPairAdjustmentRecords'] = [];
  if (glyphTable.length <= 400) {
    const gMap = new Map<number, opentype.Glyph>();
    for (const cp of charToGlyphIndex.keys()) {
      const g = font.charToGlyph(String.fromCodePoint(cp));
      gMap.set(g.index, g);
    }
    const gList = Array.from(gMap.values());
    for (let i = 0; i < Math.min(gList.length, 120); i += 1) {
      for (let j = 0; j < Math.min(gList.length, 120); j += 1) {
        const kern = font.getKerningValue(gList[i], gList[j]);
        if (kern !== 0) {
          adjustmentRecords.push({
            m_FirstAdjustmentRecord: {
              m_GlyphIndex: gList[i].index,
              m_GlyphValueRecord: { m_XAdvance: round2(kern * scale) },
            },
            m_SecondAdjustmentRecord: { m_GlyphIndex: gList[j].index },
          });
          if (adjustmentRecords.length >= 2000) break;
        }
      }
      if (adjustmentRecords.length >= 2000) break;
    }
  }

  const ascentLine = round2(font.ascender * scale);
  const descentLine = round2(font.descender * scale);
  const lineHeight = round2((font.ascender - font.descender) * scale * 1.15);
  const isBold = /bold|semibold|heavy|black|demi/i.test(styleName);

  const fontAssetJson: TmpFontAssetJson = {
    m_Name: assetName,
    m_Version: '1.1.0',
    m_FaceInfo: {
      m_FaceIndex: 0,
      m_FamilyName: familyName,
      m_StyleName: styleName,
      m_PointSize: pointSize,
      m_Scale: 1,
      m_UnitsPerEM: font.unitsPerEm,
      m_LineHeight: lineHeight,
      m_AscentLine: ascentLine,
      m_CapLine: round2(ascentLine * 0.78),
      m_MeanLine: round2(ascentLine * 0.56),
      m_Baseline: 0,
      m_DescentLine: descentLine,
      m_SuperscriptOffset: round2(ascentLine * 0.65),
      m_SuperscriptSize: 0.5,
      m_SubscriptOffset: round2(descentLine * 0.5),
      m_SubscriptSize: 0.5,
      m_UnderlineOffset: round2(descentLine * 0.4),
      m_UnderlineThickness: round2(pointSize * 0.06),
      m_StrikethroughOffset: round2(ascentLine * 0.32),
      m_StrikethroughThickness: round2(pointSize * 0.05),
      m_TabWidth: round2(pointSize * 1.5),
    },
    m_GlyphTable: glyphTable,
    m_CharacterTable: characterTable,
    m_AtlasPopulationMode: 0, // Static (pre-baked Georgian SDF!)
    m_AtlasWidth: atlasSize,
    m_AtlasHeight: atlasSize,
    m_AtlasPadding: padding,
    m_AtlasRenderMode: 4165, // SDFAA
    m_IsMultiAtlasTexturesEnabled: atlasPages.length > 1,
    m_AtlasTextureCount: atlasPages.length,
    m_FallbackFontAssetTable: [],
    m_Material: {
      name: `${assetName} Material`,
      shader: options.originalShaderName || 'TextMeshPro/Distance Field',
      properties: {
        _GradientScale: padding + 1,
        _ScaleX: 1,
        _ScaleY: 1,
        _TextureWidth: atlasSize,
        _TextureHeight: atlasSize,
        _WeightNormal: 0,
        _WeightBold: isBold ? 0.75 : 0.5,
        _FaceDilate: 0,
      },
    },
    m_GlyphPairAdjustmentRecords: adjustmentRecords,
    _qartugameMeta: {
      generatedBy: 'QartuGame TMP SDF Generator (opentype.js)',
      missingRequestedCodePoints: missingInSourceFont,
      mkhedruliCoveragePct: 0,
      mtavruliCoveragePct: 0,
    },
  };

  const validation = validateTmpSdfFontAsset(fontAssetJson, atlasPages, options.translationTexts ?? []);
  fontAssetJson._qartugameMeta.mkhedruliCoveragePct = validation.mkhedruliCoveragePct;
  fontAssetJson._qartugameMeta.mtavruliCoveragePct = validation.mtavruliCoveragePct;

  return {
    fontAssetJson,
    atlasPages,
    validation,
    requestedCodePoints,
    renderedGlyphCount: packable.length,
    missingInSourceFont,
  };
}

/**
 * Re-validates a generated TMP_FontAsset descriptor + atlas buffers for complete
 * internal consistency, Georgian coverage, bounds safety, and non-flat SDF signal.
 */
export function validateTmpSdfFontAsset(
  asset: TmpFontAssetJson,
  atlasPages: TmpAtlasPage[],
  translationTexts: string[] = [],
): TmpSdfValidationResult {
  const warnings: string[] = [];
  const errors: string[] = [];

  const cpSet = new Set(asset.m_CharacterTable.map((c) => c.m_Unicode));
  const glyphSet = new Set(asset.m_GlyphTable.map((g) => g.m_Index));

  const missingMkhedruli = GEORGIAN_MKHEDRULI_CORE.filter((cp) => !cpSet.has(cp)).map((cp) => String.fromCodePoint(cp));
  const missingMtavruli = GEORGIAN_MTAVRULI_ALL.filter((cp) => !cpSet.has(cp)).map((cp) => String.fromCodePoint(cp));
  const mkhedruliCoveragePct = Math.round(((GEORGIAN_MKHEDRULI_CORE.length - missingMkhedruli.length) / GEORGIAN_MKHEDRULI_CORE.length) * 100);
  const mtavruliCoveragePct = Math.round(((GEORGIAN_MTAVRULI_ALL.length - missingMtavruli.length) / GEORGIAN_MTAVRULI_ALL.length) * 100);

  const missingTranslationSet = new Set<string>();
  for (const t of translationTexts) {
    for (const ch of t) {
      const cp = ch.codePointAt(0);
      if (cp !== undefined && cp > 0x20 && cp !== 0x7f && !cpSet.has(cp)) {
        missingTranslationSet.add(ch);
      }
    }
  }
  const missingTranslationChars = Array.from(missingTranslationSet);

  let unresolvedCharRefs = 0;
  for (const ch of asset.m_CharacterTable) {
    if (!glyphSet.has(ch.m_GlyphIndex)) unresolvedCharRefs += 1;
  }

  let invalidGlyphRects = 0;
  for (const g of asset.m_GlyphTable) {
    const pg = atlasPages[g.m_AtlasIndex];
    if (!pg) {
      invalidGlyphRects += 1;
      continue;
    }
    const r = g.m_GlyphRect;
    if (r.m_X < 0 || r.m_Y < 0 || r.m_Width < 0 || r.m_Height < 0 || r.m_X + r.m_Width > pg.width || r.m_Y + r.m_Height > pg.height) {
      invalidGlyphRects += 1;
    }
  }

  let minPx = 255;
  let maxPx = 0;
  for (const pg of atlasPages) {
    for (let i = 0; i < pg.alpha8.length; i += 1) {
      const v = pg.alpha8[i];
      if (v < minPx) minPx = v;
      if (v > maxPx) maxPx = v;
    }
  }
  const atlasHasSdfContrast = atlasPages.length > 0 && maxPx - minPx >= 100;

  if (unresolvedCharRefs > 0) errors.push(`${unresolvedCharRefs} character table entries reference missing glyph indices.`);
  if (invalidGlyphRects > 0) errors.push(`${invalidGlyphRects} glyph rects fall outside atlas texture bounds.`);
  if (!atlasHasSdfContrast) errors.push('SDF atlas texture appears blank or lacks signed-distance contrast.');
  if (missingMkhedruli.length > 0) warnings.push(`Missing ${missingMkhedruli.length} Georgian Mkhedruli letter(s) in source font.`);
  if (missingMtavruli.length > 0) warnings.push(`Missing ${missingMtavruli.length} Georgian Mtavruli letter(s) in source font.`);
  if (missingTranslationChars.length > 0) warnings.push(`Translation uses ${missingTranslationChars.length} glyph(s) not present in source font.`);

  return {
    valid: errors.length === 0,
    mkhedruliCoveragePct,
    mtavruliCoveragePct,
    missingMkhedruli,
    missingMtavruli,
    missingTranslationChars,
    invalidGlyphRects,
    unresolvedCharRefs,
    atlasHasSdfContrast,
    atlasMinPixel: atlasPages.length > 0 ? minPx : 0,
    atlasMaxPixel: atlasPages.length > 0 ? maxPx : 0,
    warnings,
    errors,
  };
}

/**
 * Estimates whether a Georgian translation may overflow an original TMP UI box
 * compared against the English source length and expansion ratio.
 */
export function detectTmpTextOverflowRisk(
  originalText: string,
  translatedText: string,
): { overflowRisk: boolean; expansionRatio: number; reason?: string } {
  const srcLen = Math.max(1, originalText.trim().length);
  const dstLen = translatedText.trim().length;
  const expansionRatio = round2(dstLen / srcLen);
  if (dstLen > 12 && expansionRatio >= 1.65) {
    return {
      overflowRisk: true,
      expansionRatio,
      reason: `Georgian text is ${Math.round((expansionRatio - 1) * 100)}% longer than original (${srcLen} → ${dstLen} chars); check UI button/subtitle width.`,
    };
  }
  return { overflowRisk: false, expansionRatio };
}

/**
 * Safely appends a fallback TMP Font Asset reference to an existing TMP descriptor JSON
 * without duplicating existing entries or removing original references.
 */
export function linkTmpFallbackFontAsset(
  descriptorJson: string,
  fallbackRef: { name: string; guid?: string; m_FileID?: number; m_PathID?: string },
): string {
  const parsed = JSON.parse(descriptorJson) as Record<string, unknown>;
  const existing = Array.isArray(parsed.m_FallbackFontAssetTable)
    ? (parsed.m_FallbackFontAssetTable as Array<Record<string, unknown>>)
    : [];
  const alreadyLinked = existing.some(
    (entry) =>
      (fallbackRef.guid && entry.guid === fallbackRef.guid) ||
      (fallbackRef.m_PathID && String(entry.m_PathID) === String(fallbackRef.m_PathID)) ||
      (fallbackRef.name && entry.name === fallbackRef.name),
  );
  if (!alreadyLinked) {
    existing.push(fallbackRef);
  }
  parsed.m_FallbackFontAssetTable = existing;
  return JSON.stringify(parsed, null, 2);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
