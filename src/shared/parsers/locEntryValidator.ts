import type { ExtractionResourceReport, TranslationEntry } from '../types.js';

const CULTURE_SEGMENT_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/;

const CONTROL_GARBAGE_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const UNREAL_INTERNAL_PATH_RE = /^\/(?:Game|Script|Engine|Temp|Niagara|Paper2D)\//i;
const ASSET_REF_RE = /^(?:Class|BlueprintGeneratedClass|MaterialInstanceConstant|StaticMesh|SoundWave|Texture2D|Font|DataTable|StringTable)'\/(?:Game|Script|Engine)\//i;
const TECHNICAL_NODE_ID_RE = /^(?:K2Node_|EdGraphPin_|AnimGraphNode_|MaterialExpression|SceneComponent_|Default__)[A-Za-z0-9_]+$/;
const HEX_GUID_ONLY_RE = /^(?:\{[0-9a-fA-F-]{32,36}\}|[0-9a-fA-F]{32})$/;

export interface CultureDetectionResult {
  culture: string;
  isEngineBuiltIn: boolean;
  isModResource: boolean;
  localizationTarget?: string;
}

export function detectLocalizationCulture(filePath: string): CultureDetectionResult {
  const clean = filePath.replace(/\\/g, '/');
  const lower = clean.toLowerCase();
  const isEngineBuiltIn =
    lower.startsWith('engine/') ||
    lower.includes('/engine/content/localization/') ||
    lower.includes('/engine/plugins/');
  const isModResource = lower.includes('~mods/') || lower.includes('/~mods');

  const segments = clean.split('/').filter(Boolean);
  const baseName = segments[segments.length - 1] ?? clean;
  const stem = baseName.replace(/\.(?:locres|locmeta|po|pot|manifest|csv|json|srt|vtt)$/i, '');

  const locIdx = segments.findIndex((s) => s.toLowerCase() === 'localization');
  if (locIdx >= 0) {
    // Standard / Plugin structure:
    // Content/Localization/<Target>/<culture>/<File>.locres
    // Plugins/<Plugin>/Content/Localization/<Target>/<culture>/<File>.locres
    // Content/Localization/<Target>/<Platform>/<culture>/<File>.locres
    // or Flattened: Content/Localization/<culture>/<Target>.locres
    const afterLoc = segments.slice(locIdx + 1, -1); // exclude filename
    if (afterLoc.length >= 2) {
      const candidateCulture = afterLoc[afterLoc.length - 1];
      if (CULTURE_SEGMENT_RE.test(candidateCulture)) {
        return {
          culture: candidateCulture,
          isEngineBuiltIn,
          isModResource,
          localizationTarget: afterLoc[0],
        };
      }
      const nestedCulture = afterLoc.find((s) => CULTURE_SEGMENT_RE.test(s));
      if (nestedCulture) {
        return {
          culture: nestedCulture,
          isEngineBuiltIn,
          isModResource,
          localizationTarget: afterLoc[0],
        };
      }
    }
    if (afterLoc.length === 1) {
      if (CULTURE_SEGMENT_RE.test(afterLoc[0])) {
        return {
          culture: afterLoc[0],
          isEngineBuiltIn,
          isModResource,
          localizationTarget: stem || undefined,
        };
      }
      return {
        culture: 'unknown',
        isEngineBuiltIn,
        isModResource,
        localizationTarget: afterLoc[0],
      };
    }
  }

  // UE L10N override layout: Content/L10N/<culture>/.../<File>.locres
  const l10nIdx = segments.findIndex((s) => s.toLowerCase() === 'l10n');
  if (l10nIdx >= 0 && l10nIdx + 1 < segments.length - 1) {
    const candidateCulture = segments[l10nIdx + 1];
    if (CULTURE_SEGMENT_RE.test(candidateCulture)) {
      return {
        culture: candidateCulture,
        isEngineBuiltIn,
        isModResource,
        localizationTarget: stem || undefined,
      };
    }
  }

  // Fallback check on filename suffix like Game_en.po, Dialogue_ka.locres, UI-pt-BR.locres
  const suffixMatch = baseName.match(/^(.+?)[_.-]([a-z]{2,3}(?:-[A-Z]{2,4})?)\.(?:locres|locmeta|po|pot|manifest|csv|json|srt|vtt)$/i);
  if (suffixMatch && CULTURE_SEGMENT_RE.test(suffixMatch[2])) {
    return {
      culture: suffixMatch[2],
      isEngineBuiltIn,
      isModResource,
      localizationTarget: suffixMatch[1] || undefined,
    };
  }

  return {
    culture: 'unknown',
    isEngineBuiltIn,
    isModResource,
    localizationTarget: /\.(?:locres|locmeta)$/i.test(baseName) ? stem || undefined : undefined,
  };
}

export function isSameCultureFamily(detected: string, preferred: string): boolean {
  const a = detected.trim().toLowerCase();
  const b = preferred.trim().toLowerCase();
  if (!a || !b || a === 'unknown') return false;
  if (a === b) return true;
  const baseA = a.split('-')[0];
  const baseB = b.split('-')[0];
  return baseA.length >= 2 && baseA === baseB;
}

/**
 * Checks whether a loose or archived .csv/.json/.xml/.ini file is actually a genuine
 * localization file rather than mod installation metadata (.tranzio/installed.json)
 * or unrelated Unreal engine/game config files.
 */
export function isGenuineLocalizationTextFile(relPath: string): boolean {
  const clean = relPath.replace(/\\/g, '/');
  const lower = clean.toLowerCase();
  const base = lower.split('/').pop() ?? lower;

  // Explicitly exclude Tranzio / installer metadata & standard config/manifest files
  if (
    lower.includes('.tranzio/') ||
    base === 'installed.json' ||
    base === 'package.json' ||
    base === 'tsconfig.json' ||
    base === 'build.version' ||
    base.endsWith('.uproject') ||
    base.endsWith('.uplugin') ||
    base === 'build-manifest.json'
  ) {
    return false;
  }

  if (lower.startsWith('engine/')) {
    return false;
  }

  // Must explicitly reside under a localization/dialogue/subtitle/table path or have explicit localization naming
  return /(?:^|\/)(?:localization|localisation|locales|translations|i18n|subtitles|dialogue|dialog|lang|stringtables?|datatables?)\/|_(?:en|ka|de|fr|es|ru|ja|loc|strings?)\.(?:csv|json|xml|ini)$/i.test(
    lower,
  );
}

export interface EntryValidationOutcome {
  valid: boolean;
  reason?: string;
}

/**
 * Strictly validates an extracted localization entry before admitting it to the translation workspace.
 * Rejects binary garbage, invalid UTF decoding, raw Unreal asset paths, technical blueprint IDs,
 * empty/malformed strings, and unparsed metadata while preserving every genuine .locres localization string.
 */
export function validateExtractedLocEntry(raw: {
  namespace?: string;
  key?: string;
  sourceText?: string;
  assetType?: TranslationEntry['assetType'];
}): EntryValidationOutcome {
  const text = raw.sourceText ?? '';
  const key = (raw.key ?? '').trim();

  if (!text || text.trim().length === 0) {
    return { valid: false, reason: 'empty_text' };
  }

  if (CONTROL_GARBAGE_RE.test(text)) {
    return { valid: false, reason: 'binary_control_chars' };
  }

  // Count Unicode replacement characters (invalid UTF-8/UTF-16 decoding artifact)
  const replacementCount = (text.match(/\uFFFD/g) ?? []).length;
  if (replacementCount > 0 && replacementCount >= Math.max(2, Math.ceil(text.length * 0.15))) {
    return { valid: false, reason: 'corrupt_encoding' };
  }

  const trimmed = text.trim();
  if (UNREAL_INTERNAL_PATH_RE.test(trimmed) || ASSET_REF_RE.test(trimmed)) {
    return { valid: false, reason: 'unreal_internal_path' };
  }

  if (TECHNICAL_NODE_ID_RE.test(trimmed) || HEX_GUID_ONLY_RE.test(trimmed)) {
    return { valid: false, reason: 'technical_identifier' };
  }

  // Guard against unparsed JSON/binary blob dumps accidentally picked up as strings
  if (raw.assetType !== 'locres') {
    if (!key) {
      return { valid: false, reason: 'missing_key' };
    }
    if ((trimmed.startsWith('{') && trimmed.endsWith('}') && trimmed.includes('":')) || trimmed.endsWith('.uasset') || trimmed.endsWith('.umap')) {
      return { valid: false, reason: 'unparsed_metadata_or_asset_ref' };
    }
  }

  return { valid: true };
}

export function deduplicateLocEntries(
  entries: TranslationEntry[],
  existingSignatures?: Set<string>,
): { unique: TranslationEntry[]; duplicateCount: number } {
  const seen = existingSignatures ?? new Set<string>();
  const unique: TranslationEntry[] = [];
  let duplicateCount = 0;

  for (const e of entries) {
    const culture = (e.sourceCulture ?? e.sourceLang ?? 'unknown').toLowerCase();
    const sig = `${culture}::${e.namespace}::${e.sourceKey}::${e.sourceText}`;
    if (seen.has(sig)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(sig);
    unique.push(e);
  }

  return { unique, duplicateCount };
}

/**
 * Chooses which culture/resource set should populate the main translation table when multiple
 * languages or Engine built-in .locres files exist, preventing silent cross-language merging.
 */
export function selectPrimaryLocresCulture(
  resources: ExtractionResourceReport[],
  preferredSourceLang = 'en',
): string | undefined {
  const parsedLocres = resources.filter(
    (r) => r.resourceType === 'LOCALIZATION_RESOURCE' && r.parserUsed === 'parseLocres' && r.status === 'parsed' && r.validEntriesCount > 0,
  );
  if (parsedLocres.length === 0) return undefined;

  const gameLocres = parsedLocres.filter((r) => !r.isEngineResource);
  const pool = gameLocres.length > 0 ? gameLocres : parsedLocres;

  // Prefer non-mod base game .locres matching preferredSourceLang first
  const nonModMatching = pool.find((r) => !r.isModResource && isSameCultureFamily(r.detectedLanguage, preferredSourceLang));
  if (nonModMatching) return nonModMatching.detectedLanguage;

  const anyMatching = pool.find((r) => isSameCultureFamily(r.detectedLanguage, preferredSourceLang));
  if (anyMatching) return anyMatching.detectedLanguage;

  // Otherwise choose the non-mod culture with highest valid entry count
  const byCultureCount = new Map<string, number>();
  for (const r of pool) {
    const bonus = r.isModResource ? 0 : 1000;
    const prev = byCultureCount.get(r.detectedLanguage) ?? 0;
    byCultureCount.set(r.detectedLanguage, prev + r.validEntriesCount + bonus);
  }
  let bestCulture: string | undefined;
  let bestScore = -1;
  for (const [culture, score] of byCultureCount.entries()) {
    if (score > bestScore) {
      bestScore = score;
      bestCulture = culture;
    }
  }
  return bestCulture;
}

/**
 * Classifies an asset type into one of the four strictly separated extraction buckets.
 */
export function classifyExtractionCategory(
  assetType: TranslationEntry['assetType'],
  tags: string[] = [],
): 'primary_localization' | 'structured_text' | 'unreal_asset_text' | 'raw_diagnostic' {
  if (tags.includes('unstructured_candidate')) return 'raw_diagnostic';
  if (assetType === 'locres' || assetType === 'po' || assetType === 'manifest') {
    return 'primary_localization';
  }
  if (assetType === 'uasset') return 'unreal_asset_text';
  if (
    assetType === 'string_table' ||
    assetType === 'data_table' ||
    assetType === 'dialogue' ||
    assetType === 'ui' ||
    assetType === 'subtitle' ||
    assetType === 'csv' ||
    assetType === 'json' ||
    assetType === 'xml' ||
    assetType === 'ini'
  ) {
    return 'structured_text';
  }
  return 'raw_diagnostic';
}

/**
 * Strict primary queue inclusion rule:
 * - Never includes Engine built-in or Engine-plugin boilerplate
 * - Never includes raw diagnostic / speculative unstructured candidates
 * - Never lets non-LOCRES files bypass culture filtering when they carry an explicit non-matching culture
 * - Preserves valid entries when culture metadata is absent ('unknown')
 * - Allows verified game-owned FText NormalExports in normal localization_and_fonts mode
 */
export function shouldIncludeEntryInPrimaryQueue(
  entry: Pick<
    TranslationEntry,
    'filePath' | 'sourceCulture' | 'sourceLang' | 'assetType' | 'tags' | 'ownership' | 'sourceKind'
  >,
  primaryCulture: string,
  profile: 'localization_only' | 'localization_and_fonts' | 'full_advanced',
): { include: boolean; reason?: string } {
  const lowerPath = entry.filePath.replace(/\\/g, '/').toLowerCase();
  if (entry.ownership === 'engine') {
    return { include: false, reason: 'engine_builtin_resource' };
  }
  if (entry.ownership === 'engine_plugin') {
    return { include: false, reason: 'engine_plugin_resource' };
  }
  if (
    lowerPath.startsWith('engine/') ||
    lowerPath.includes('/engine/content/localization/') ||
    lowerPath.includes('/engine/plugins/')
  ) {
    return { include: false, reason: 'engine_builtin_resource' };
  }
  if (entry.tags?.includes('unstructured_candidate')) {
    return { include: false, reason: 'raw_diagnostic_candidate' };
  }
  if (entry.sourceKind === 'fstring' && entry.assetType === 'uasset') {
    return { include: false, reason: 'unverified_uasset_fstring' };
  }

  const detectedCulture = (entry.sourceCulture ?? '').trim().toLowerCase();
  if (
    primaryCulture &&
    primaryCulture !== 'unknown' &&
    detectedCulture &&
    detectedCulture !== 'unknown' &&
    !isSameCultureFamily(detectedCulture, primaryCulture)
  ) {
    return { include: false, reason: `secondary_culture_${detectedCulture}` };
  }

  if (profile === 'localization_only') {
    const allowedTypes = new Set<TranslationEntry['assetType']>([
      'locres',
      'po',
      'manifest',
      'subtitle',
      'csv',
      'json',
      'xml',
      'ini',
    ]);
    if (!allowedTypes.has(entry.assetType)) {
      return { include: false, reason: 'excluded_by_localization_only_profile' };
    }
  }

  return { include: true };
}

