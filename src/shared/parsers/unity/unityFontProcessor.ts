import { inspectFontBinary, type FontInspectionResult } from '../fontInspector.js';
import type { UnityFontAssetRecord } from './unityTypes.js';

const GEORGIAN_MKHEDRULI_MIN = 0x10d0;
const GEORGIAN_MKHEDRULI_MAX = 0x10ff;
const GEORGIAN_MTAVRULI_CODES = [
  ...Array.from({ length: 43 }, (_, i) => 0x1c90 + i),
  0x1cbd,
  0x1cbe,
  0x1cbf,
];

export interface UnityTmpFontMetadata {
  name: string;
  familyName: string;
  styleName: string;
  atlasPopulationMode: 'Static' | 'Dynamic' | 'Unknown';
  atlasWidth: number;
  atlasHeight: number;
  pointSize: number;
  lineHeight: number;
  ascentLine: number;
  descentLine: number;
  baseline: number;
  glyphCount: number;
  characterCodePoints: number[];
  fallbackFontRefs: string[];
  materialRef?: string;
  mkhedruliCoveragePct: number;
  mtavruliCoveragePct: number;
  hasFullGeorgian: boolean;
  missingMkhedruli: string[];
  missingMtavruli: string[];
  warnings: string[];
}

export interface UnityFontCompatibilityEvaluation {
  compatible: boolean;
  canReplaceSafely: boolean;
  strategy:
    | 'replace_legacy_font_data'
    | 'dynamic_tmp_fallback_compatible'
    | 'static_tmp_atlas_incompatible'
    | 'already_georgian_compatible'
    | 'inspect_only';
  inspection?: FontInspectionResult;
  tmpMetadata?: UnityTmpFontMetadata;
  missingGeorgianNote?: string;
  warnings: string[];
}

/**
 * Inspects a serialized TextMeshPro Font Asset JSON or Unity YAML descriptor.
 * Never claims Georgian compatibility solely because a source TTF exists — checks
 * the actual serialized TMP `m_CharacterTable` code points!
 */
export function inspectTmpFontAssetDescriptor(
  content: string,
  fallbackName = 'TMP_FontAsset',
): UnityTmpFontMetadata {
  const warnings: string[] = [];
  let name = fallbackName;
  let familyName = '';
  let styleName = 'Regular';
  let atlasPopulationMode: UnityTmpFontMetadata['atlasPopulationMode'] = 'Unknown';
  let atlasWidth = 0;
  let atlasHeight = 0;
  let pointSize = 0;
  let lineHeight = 0;
  let ascentLine = 0;
  let descentLine = 0;
  let baseline = 0;
  let glyphCount = 0;
  const codePointsSet = new Set<number>();
  const fallbackFontRefs: string[] = [];
  let materialRef: string | undefined;

  const trimmed = content.trim();
  if (trimmed.startsWith('{')) {
    const raw = JSON.parse(trimmed) as {
      m_Name?: string;
      m_FaceInfo?: {
        m_FamilyName?: string;
        m_StyleName?: string;
        m_PointSize?: number;
        m_LineHeight?: number;
        m_AscentLine?: number;
        m_DescentLine?: number;
        m_Baseline?: number;
      };
      m_AtlasPopulationMode?: number | string;
      m_AtlasWidth?: number;
      m_AtlasHeight?: number;
      m_GlyphTable?: unknown[];
      m_CharacterTable?: Array<{ m_Unicode?: number; unicode?: number }>;
      m_FallbackFontAssetTable?: Array<{ guid?: string; name?: string; m_PathID?: string | number }>;
      m_Material?: { guid?: string; name?: string };
    };
    name = raw.m_Name || fallbackName;
    familyName = raw.m_FaceInfo?.m_FamilyName || '';
    styleName = raw.m_FaceInfo?.m_StyleName || 'Regular';
    pointSize = Number(raw.m_FaceInfo?.m_PointSize ?? 0);
    lineHeight = Number(raw.m_FaceInfo?.m_LineHeight ?? 0);
    ascentLine = Number(raw.m_FaceInfo?.m_AscentLine ?? 0);
    descentLine = Number(raw.m_FaceInfo?.m_DescentLine ?? 0);
    baseline = Number(raw.m_FaceInfo?.m_Baseline ?? 0);
    atlasWidth = Number(raw.m_AtlasWidth ?? 0);
    atlasHeight = Number(raw.m_AtlasHeight ?? 0);
    glyphCount = Array.isArray(raw.m_GlyphTable) ? raw.m_GlyphTable.length : 0;
    if (raw.m_AtlasPopulationMode === 0 || String(raw.m_AtlasPopulationMode).toLowerCase() === 'static') {
      atlasPopulationMode = 'Static';
    } else if (raw.m_AtlasPopulationMode === 1 || String(raw.m_AtlasPopulationMode).toLowerCase() === 'dynamic') {
      atlasPopulationMode = 'Dynamic';
    }
    for (const ch of raw.m_CharacterTable ?? []) {
      const cp = ch.m_Unicode ?? ch.unicode;
      if (typeof cp === 'number' && Number.isFinite(cp)) codePointsSet.add(cp);
    }
    for (const fb of raw.m_FallbackFontAssetTable ?? []) {
      fallbackFontRefs.push(fb.name || fb.guid || String(fb.m_PathID ?? ''));
    }
    if (raw.m_Material) {
      materialRef = raw.m_Material.name || raw.m_Material.guid;
    }
  } else {
    // Unity YAML SDF asset
    name = content.match(/^\s*m_Name:\s*(.+)$/m)?.[1]?.trim() || fallbackName;
    familyName = content.match(/^\s*m_FamilyName:\s*(.+)$/m)?.[1]?.trim() || '';
    styleName = content.match(/^\s*m_StyleName:\s*(.+)$/m)?.[1]?.trim() || 'Regular';
    const modeMatch = content.match(/^\s*m_AtlasPopulationMode:\s*(\d+)/m)?.[1];
    atlasPopulationMode = modeMatch === '0' ? 'Static' : modeMatch === '1' ? 'Dynamic' : 'Unknown';
    atlasWidth = Number(content.match(/^\s*m_AtlasWidth:\s*(\d+)/m)?.[1] ?? 0);
    atlasHeight = Number(content.match(/^\s*m_AtlasHeight:\s*(\d+)/m)?.[1] ?? 0);
    pointSize = Number(content.match(/^\s*m_PointSize:\s*([0-9.-]+)/m)?.[1] ?? 0);
    lineHeight = Number(content.match(/^\s*m_LineHeight:\s*([0-9.-]+)/m)?.[1] ?? 0);
    ascentLine = Number(content.match(/^\s*m_AscentLine:\s*([0-9.-]+)/m)?.[1] ?? 0);
    descentLine = Number(content.match(/^\s*m_DescentLine:\s*([0-9.-]+)/m)?.[1] ?? 0);
    baseline = Number(content.match(/^\s*m_Baseline:\s*([0-9.-]+)/m)?.[1] ?? 0);
    glyphCount = (content.match(/^\s*-\s*m_Index:\s*\d+/gm) ?? []).length;
    for (const um of content.matchAll(/m_Unicode:\s*(\d+)/g)) {
      codePointsSet.add(Number(um[1]));
    }
    const fbSection = content.match(/m_FallbackFontAssetTable:([\s\S]*?)(?:\n\s*m_[A-Z]|\Z)/)?.[1] ?? '';
    for (const fm of fbSection.matchAll(/guid:\s*([0-9a-fA-F]+)/g)) {
      fallbackFontRefs.push(fm[1]);
    }
    materialRef = content.match(/m_Material:[^\n]*guid:\s*([0-9a-fA-F]+)/)?.[1];
  }

  const missingMkhedruli: string[] = [];
  let mkhedruliPresent = 0;
  for (let cp = GEORGIAN_MKHEDRULI_MIN; cp <= GEORGIAN_MKHEDRULI_MAX; cp += 1) {
    if (cp > 0x10f0) continue; // core 33 letters U+10D0..U+10F0
    if (codePointsSet.has(cp)) mkhedruliPresent += 1;
    else missingMkhedruli.push(String.fromCodePoint(cp));
  }
  const mkhedruliTotal = 33;
  const mkhedruliCoveragePct = Math.round((mkhedruliPresent / mkhedruliTotal) * 100);

  const missingMtavruli: string[] = [];
  let mtavruliPresent = 0;
  for (const cp of GEORGIAN_MTAVRULI_CODES) {
    if (codePointsSet.has(cp)) mtavruliPresent += 1;
    else missingMtavruli.push(String.fromCodePoint(cp));
  }
  const mtavruliCoveragePct = Math.round((mtavruliPresent / GEORGIAN_MTAVRULI_CODES.length) * 100);
  const hasFullGeorgian = missingMkhedruli.length === 0 && missingMtavruli.length === 0;

  if (atlasPopulationMode === 'Static' && !hasFullGeorgian) {
    warnings.push(
      `Static TextMeshPro atlas "${name}" lacks Georgian glyphs (Mkhedruli ${mkhedruliCoveragePct}%, Mtavruli ${mtavruliCoveragePct}%). Runtime rendering requires a Georgian-enabled TMP atlas or Dynamic fallback chain.`,
    );
  }
  if (atlasPopulationMode === 'Dynamic' && fallbackFontRefs.length === 0 && !hasFullGeorgian) {
    warnings.push(
      `Dynamic TMP Font Asset "${name}" has no pre-baked Georgian glyphs or fallback references; verify source TTF supports Mkhedruli and Mtavruli.`,
    );
  }

  return {
    name,
    familyName,
    styleName,
    atlasPopulationMode,
    atlasWidth,
    atlasHeight,
    pointSize,
    lineHeight,
    ascentLine,
    descentLine,
    baseline,
    glyphCount,
    characterCodePoints: Array.from(codePointsSet),
    fallbackFontRefs: fallbackFontRefs.filter(Boolean),
    materialRef,
    mkhedruliCoveragePct,
    mtavruliCoveragePct,
    hasFullGeorgian,
    missingMkhedruli,
    missingMtavruli,
    warnings,
  };
}

/**
 * Evaluates a discovered Unity font asset (legacy Font or TMP Font Asset) for Georgian
 * localization readiness and safe replacement strategy.
 */
export function evaluateUnityFontAsset(
  font: UnityFontAssetRecord,
  projectTexts: string[] = [],
  tmpDescriptor?: UnityTmpFontMetadata,
): UnityFontCompatibilityEvaluation {
  const warnings: string[] = [];

  if (font.kind === 'legacy_font' && font.sfntBytes && font.sfntBytes.length > 0) {
    const inspection = inspectFontBinary(font.sfntBytes, projectTexts);
    if (inspection.valid && inspection.mkhedruliComplete && inspection.mtavruliComplete) {
      return {
        compatible: true,
        canReplaceSafely: true,
        strategy: 'already_georgian_compatible',
        inspection,
        warnings,
      };
    }
    if (!inspection.valid) {
      warnings.push(`Embedded SFNT bytes inside legacy Font "${font.name}" failed inspection: ${inspection.error}`);
    } else if (!inspection.mkhedruliComplete || !inspection.mtavruliComplete) {
      warnings.push(
        `Legacy Unity Font "${font.name}" lacks full Georgian coverage (${inspection.overallGeorgianPct}%). Safe m_FontData replacement is supported.`,
      );
    }
    return {
      compatible: false,
      canReplaceSafely: font.fontDataOffsetInObject !== undefined,
      strategy: font.fontDataOffsetInObject !== undefined ? 'replace_legacy_font_data' : 'inspect_only',
      inspection,
      missingGeorgianNote: !inspection.mtavruliComplete
        ? 'Missing Georgian Mtavruli uppercase glyphs (U+1C90–U+1CBF).'
        : undefined,
      warnings,
    };
  }

  if (font.kind === 'tmp_font_asset' && tmpDescriptor) {
    warnings.push(...tmpDescriptor.warnings);
    if (tmpDescriptor.hasFullGeorgian) {
      return {
        compatible: true,
        canReplaceSafely: false,
        strategy: 'already_georgian_compatible',
        tmpMetadata: tmpDescriptor,
        warnings,
      };
    }
    if (tmpDescriptor.atlasPopulationMode === 'Dynamic') {
      return {
        compatible: false,
        canReplaceSafely: false,
        strategy: 'dynamic_tmp_fallback_compatible',
        tmpMetadata: tmpDescriptor,
        missingGeorgianNote: 'Dynamic TMP Font Asset — attach or replace source TTF/OTF with Georgian Mkhedruli + Mtavruli.',
        warnings,
      };
    }
    return {
      compatible: false,
      canReplaceSafely: false,
      strategy: 'static_tmp_atlas_incompatible',
      tmpMetadata: tmpDescriptor,
      missingGeorgianNote: `Static TMP atlas (${tmpDescriptor.atlasWidth}×${tmpDescriptor.atlasHeight}) missing Georgian glyphs.`,
      warnings,
    };
  }

  return {
    compatible: false,
    canReplaceSafely: false,
    strategy: 'inspect_only',
    warnings: ['Font asset does not contain inline SFNT bytes or a parseable TMP descriptor.'],
  };
}

/**
 * Matches a replacement font variant (Regular / Bold / SemiBold / Italic / BoldItalic)
 * against an original Unity font style name so styles are preserved instead of flattened.
 */
export function selectStyleMatchedUnityFontVariant<T extends { name: string; subfamilyName?: string }>(
  originalStyle: string | undefined,
  candidates: T[],
): T | undefined {
  if (candidates.length === 0) return undefined;
  const target = (originalStyle ?? 'regular').toLowerCase();
  const wantsBold = /bold|semibold|heavy|black|demi/i.test(target);
  const wantsItalic = /italic|oblique/i.test(target);

  const exact = candidates.find((c) => {
    const label = `${c.name} ${c.subfamilyName ?? ''}`.toLowerCase();
    const isBold = /bold|semibold|heavy|black|demi/i.test(label);
    const isItalic = /italic|oblique/i.test(label);
    return isBold === wantsBold && isItalic === wantsItalic;
  });
  return exact ?? candidates[0];
}
