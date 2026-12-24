import type {
  CultureActivationStrategy,
  FontBuildManifestEntry,
  FontRenderingReport,
  GameFontAsset,
  GameFontCompatibilityStatus,
  GameFontWorkflowStatus,
  GameProject,
  IntegrationApplyMode,
  LocalizationActivationReport,
  TranslationEntry,
  UserFontItem,
} from './types.js';
import { detectLocalizationCulture } from './parsers/locEntryValidator.js';

export function computeFontCompatibility(font: GameFontAsset): GameFontCompatibilityStatus {
  if (font.isOfflineAtlas || font.storageKind === 'offline_atlas') {
    return 'unsupported';
  }
  if (font.status === 'unsupported' || font.extractionState === 'unsupported') {
    return 'unsupported';
  }
  if (font.format === 'ttf' || font.format === 'otf' || font.storageKind === 'standalone_sfnt') {
    return 'full';
  }
  if (font.storageKind === 'ufont_container' || font.format === 'ufont') {
    return font.extractionState === 'failed' ? 'manual_inspection' : 'full';
  }
  if (font.format === 'composite' || font.storageKind === 'composite_font') {
    return 'partial';
  }
  if (font.format === 'uasset' || font.storageKind === 'embedded_fontface') {
    return font.extractedPreviewPath ? 'full' : 'partial';
  }
  return font.compatibilityStatus ?? 'manual_inspection';
}

export function computeFontWorkflowStatus(
  font: GameFontAsset,
  replacementFontId?: string,
  options?: { isSaved?: boolean; rebuildValidated?: boolean },
): GameFontWorkflowStatus {
  const compat = computeFontCompatibility(font);
  if (compat === 'unsupported') return 'unsupported_structure';
  if (compat === 'manual_inspection') return 'manual_inspection';

  if (replacementFontId) {
    if (options?.rebuildValidated || font.rebuildValidated || options?.isSaved) {
      return 'ready_for_build';
    }
    return 'replacement_assigned';
  }

  if (font.hasGeorgianGlyphs && font.georgianCoveragePct >= 95) {
    return 'georgian_supported';
  }

  if (!font.usedInGame && font.assetCategory === 'engine' && !font.referencedByAssets?.length) {
    return font.hasGeorgianGlyphs ? 'no_replacement_needed' : 'needs_georgian';
  }

  return 'needs_georgian';
}

export function isFontReplaceable(font: GameFontAsset): boolean {
  const compat = computeFontCompatibility(font);
  return compat === 'full' || compat === 'partial';
}

export function applyBulkFontIntegration(
  gameFonts: GameFontAsset[],
  replacementFontId: string,
  mode: IntegrationApplyMode,
  selectedGameFontId?: string,
): { updated: GameFontAsset[]; appliedCount: number; skippedUnsupported: string[] } {
  const skippedUnsupported: string[] = [];
  let appliedCount = 0;

  const updated = gameFonts.map((font) => {
    const compat = computeFontCompatibility(font);
    const replaceable = compat === 'full' || compat === 'partial';

    let shouldApply = false;
    if (mode === 'selected') {
      shouldApply = font.id === selectedGameFontId;
    } else if (mode === 'needs_georgian') {
      shouldApply = replaceable && !font.hasGeorgianGlyphs;
    } else if (mode === 'all_compatible') {
      shouldApply = replaceable && (!font.hasGeorgianGlyphs || !font.replacementFontId);
    } else if (mode === 'force_all_compatible') {
      shouldApply = replaceable;
    }

    if (!shouldApply) {
      if (
        (mode === 'selected' && font.id === selectedGameFontId && !replaceable) ||
        (mode !== 'selected' && !replaceable && !font.hasGeorgianGlyphs)
      ) {
        skippedUnsupported.push(font.name);
      }
      return font;
    }

    if (!replaceable) {
      skippedUnsupported.push(font.name);
      return font;
    }

    appliedCount += 1;
    return {
      ...font,
      replacementFontId,
      status: 'assigned' as const,
      workflowStatus: 'replacement_assigned' as const,
      rebuildValidated: false,
    };
  });

  return { updated, appliedCount, skippedUnsupported };
}

export function computeFontCoveragePct(
  fonts: GameFontAsset[],
  userFonts: UserFontItem[] = [],
): number | null {
  if (fonts.length === 0) return null;
  const replaceable = fonts.filter((f) => computeFontCompatibility(f) !== 'unsupported');
  const pool = replaceable.length > 0 ? replaceable : fonts;

  let totalScore = 0;
  for (const font of pool) {
    if (font.replacementFontId) {
      const custom = userFonts.find((u) => u.id === font.replacementFontId);
      if (custom?.inspection?.valid) {
        totalScore += custom.inspection.overallGeorgianPct;
      } else {
        totalScore += 100;
      }
    } else if (font.hasGeorgianGlyphs) {
      totalScore += Math.min(100, Math.max(0, font.georgianCoveragePct));
    } else {
      totalScore += 0;
    }
  }

  return Math.round(totalScore / pool.length);
}

export function determineProjectRootPrefix(project?: GameProject | null, fonts?: GameFontAsset[]): string {
  if (fonts) {
    for (const f of fonts) {
      const parts = (f.internalPath || '').replace(/\\/g, '/').replace(/^\/+/, '').split('/');
      if (parts.length > 1) {
        const p0 = parts[0].toLowerCase();
        if (p0 !== 'engine' && p0 !== 'content' && p0 !== 'localization' && p0 !== 'paks') {
          return parts[0];
        }
      }
    }
  }
  if (project?.name) {
    const safe = project.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    if (safe && safe.toLowerCase() !== 'game' && safe.toLowerCase() !== 'content') {
      return safe;
    }
  }
  return 'Game';
}

export interface DetectedLocalizationTarget {
  projectRoot: string;
  targetName: string;
  sourceCulture: string;
  fileName: string;
  isEngineResource: boolean;
  entries: TranslationEntry[];
}

/**
 * Extracts real Unreal Engine localization target roots, target names, cultures, and filenames
 * directly from extracted .locres entry file paths so builds mirror the original game layout.
 */
export function detectLocalizationTargetsFromEntries(
  entries: TranslationEntry[],
  fallbackProjectRoot = 'Game',
  fallbackCulture = 'en',
): DetectedLocalizationTarget[] {
  const groups = new Map<string, DetectedLocalizationTarget>();

  for (const entry of entries) {
    const clean = (entry.filePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const lower = clean.toLowerCase();
    const isLocres = entry.assetType === 'locres' || lower.endsWith('.locres');
    const segments = clean.split('/').filter(Boolean);
    const contentIdx = segments.findIndex((s) => s.toLowerCase() === 'content');
    const locIdx = segments.findIndex((s) => s.toLowerCase() === 'localization');

    let projectRoot = fallbackProjectRoot;
    let targetName = 'Game';
    let sourceCulture = entry.sourceCulture || entry.sourceLang || fallbackCulture;
    let fileName = 'Game.locres';
    let isEngineResource = false;

    if (isLocres && segments.length >= 2) {
      if (contentIdx > 0) {
        const candidateRoot = segments[contentIdx - 1];
        if (candidateRoot.toLowerCase() === 'engine') {
          projectRoot = 'Engine';
          isEngineResource = true;
        } else if (
          candidateRoot &&
          candidateRoot.toLowerCase() !== 'paks' &&
          candidateRoot.toLowerCase() !== 'localization'
        ) {
          projectRoot = candidateRoot;
        }
      } else if (segments[0].toLowerCase() === 'engine') {
        projectRoot = 'Engine';
        isEngineResource = true;
      }

      const detected = detectLocalizationCulture(clean);
      if (detected.isEngineBuiltIn) {
        isEngineResource = true;
        projectRoot = 'Engine';
      }
      if (detected.localizationTarget) {
        targetName = detected.localizationTarget;
      } else if (locIdx >= 0 && segments.length > locIdx + 2) {
        targetName = segments[locIdx + 1];
      }
      if (detected.culture && detected.culture !== 'unknown') {
        sourceCulture = detected.culture;
      }
      const last = segments[segments.length - 1];
      if (last && last.toLowerCase().endsWith('.locres')) {
        fileName = last;
      } else if (targetName) {
        fileName = `${targetName}.locres`;
      }
    }

    if (!sourceCulture || sourceCulture === 'unknown') {
      sourceCulture = fallbackCulture;
    }

    const groupKey = `${projectRoot}|${targetName}|${fileName}`;
    const existing = groups.get(groupKey);
    if (existing) {
      existing.entries.push(entry);
      // Prefer English or explicit source culture when mixed entries hit same target
      if (existing.sourceCulture === 'unknown' && sourceCulture !== 'unknown') {
        existing.sourceCulture = sourceCulture;
      }
    } else {
      groups.set(groupKey, {
        projectRoot,
        targetName,
        sourceCulture,
        fileName,
        isEngineResource,
        entries: [entry],
      });
    }
  }

  if (groups.size === 0 && entries.length > 0) {
    return [
      {
        projectRoot: fallbackProjectRoot,
        targetName: 'Game',
        sourceCulture: fallbackCulture,
        fileName: 'Game.locres',
        isEngineResource: false,
        entries,
      },
    ];
  }

  return Array.from(groups.values());
}

/**
 * Parses a comma/semicolon/whitespace-separated culture list (e.g. "en, ru") into clean unique tokens.
 */
export function parseCultureList(raw: string | undefined, fallback = 'en'): string[] {
  const cleaned = (raw || '')
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter((s) => /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/.test(s));
  const unique = Array.from(new Set(cleaned));
  return unique.length > 0 ? unique : [fallback];
}

/**
 * Discovers all distinct source cultures present across extracted localization entries
 * (excluding the target language), ordered with English first.
 */
export function detectAllSourceCultures(
  entries: TranslationEntry[],
  targetLang = 'ka',
  fallback = 'en',
): string[] {
  const seen = new Map<string, string>();
  const targetBase = targetLang.trim().toLowerCase().split('-')[0];
  for (const e of entries) {
    const candidates = [e.sourceCulture, e.sourceLang];
    for (const c of candidates) {
      const raw = (c || '').trim();
      if (!raw || raw.toLowerCase() === 'unknown') continue;
      const base = raw.toLowerCase().split('-')[0];
      if (base === targetBase) continue;
      if (!seen.has(raw.toLowerCase())) seen.set(raw.toLowerCase(), raw);
    }
    const cleanPath = (e.filePath || '').replace(/\\/g, '/');
    if (cleanPath.toLowerCase().endsWith('.locres')) {
      const det = detectLocalizationCulture(cleanPath);
      if (det.culture && det.culture !== 'unknown') {
        const base = det.culture.toLowerCase().split('-')[0];
        if (base !== targetBase && !seen.has(det.culture.toLowerCase())) {
          seen.set(det.culture.toLowerCase(), det.culture);
        }
      }
    }
  }
  if (seen.size === 0) return [fallback];
  return Array.from(seen.values()).sort((a, b) => {
    const aEn = a.toLowerCase() === 'en' || a.toLowerCase().startsWith('en-');
    const bEn = b.toLowerCase() === 'en' || b.toLowerCase().startsWith('en-');
    if (aEn && !bEn) return -1;
    if (!aEn && bEn) return 1;
    return a.localeCompare(b);
  });
}

/**
 * Picks the best source culture to override (prefers 'en' / extracted source culture, never targetLang).
 */
export function resolveActiveSourceCulture(
  entries: TranslationEntry[],
  targetLang = 'ka',
  fallback = 'en',
): string {
  const all = detectAllSourceCultures(entries, targetLang, fallback);
  return all[0] || fallback;
}

export function diagnoseLocalizationActivation(params: {
  project?: GameProject | null;
  targetCulture: string;
  locresBytesWritten: number;
  locresEntriesWritten: number;
  georgianEntriesCount: number;
  pakMountPoint?: string;
  pakPath?: string;
  pakVersion?: string;
  fonts?: GameFontAsset[];
  projectRootPrefix?: string;
  localizationTargetName?: string;
  stagedLocresPaths?: string[];
  cultureActivationStrategy?: CultureActivationStrategy;
  overrideCulture?: string;
}): LocalizationActivationReport {
  const targetCulture = (params.targetCulture || 'ka').trim() || 'ka';
  const strategy: CultureActivationStrategy = params.cultureActivationStrategy || 'override_all';
  const overrideCults = parseCultureList(params.overrideCulture, 'en');
  const overrideCult = overrideCults[0];
  const overrideDisplay = strategy === 'override_all' ? overrideCults.join(', ') : overrideCult;
  const targetName = (params.localizationTargetName || 'Game').trim() || 'Game';
  const activeCultureForPath =
    strategy === 'new_culture' ? targetCulture : overrideCult;
  const projectRoot = params.projectRootPrefix || determineProjectRootPrefix(params.project, params.fonts);
  const expectedLocresPath =
    params.stagedLocresPaths && params.stagedLocresPaths.length > 0
      ? params.stagedLocresPaths[0]
      : `${projectRoot}/Content/Localization/${targetName}/${activeCultureForPath}/${targetName}.locres`;
  const pakMountPoint = params.pakMountPoint || '../../../';
  const pakName = (params.pakPath || '').split(/[\\/]/).pop() || '';
  const pakPatchPrioritySuffix = pakName ? /_p\.pak$/i.test(pakName) : true;

  const issuesKa: string[] = [];
  const issuesEn: string[] = [];
  const iniConfigHints = [
    `[Internationalization]\n+LocalizationPaths=../../../${projectRoot}/Content/Localization/${targetName}`,
  ];

  const culturePathValid =
    expectedLocresPath.includes(`/${activeCultureForPath}/`) &&
    expectedLocresPath.toLowerCase().endsWith('.locres') &&
    (expectedLocresPath.startsWith(`${projectRoot}/Content/`) || expectedLocresPath.startsWith('Engine/Content/'));
  if (params.locresBytesWritten <= 0 || params.locresEntriesWritten <= 0) {
    issuesKa.push('Game.locres ფაილი ცარიელია ან სტრიქონები ვერ ჩაიწერა.');
    issuesEn.push('Generated Game.locres is empty or contains 0 localized entries.');
  }
  if (params.georgianEntriesCount <= 0) {
    issuesKa.push('პაჩში ნათარგმნი ქართული სტრიქონები არ არის ჩართული — თამაში ორიგინალ ენას აჩვენებს.');
    issuesEn.push('No Georgian translations were included in this build — the game will still display original text.');
  }
  if (strategy === 'new_culture') {
    issuesKa.push(`გამოყენებულია ახალი კულტურის (${targetCulture}) რეჟიმი — თუ თამაში ავტომატურად ${overrideCult}-ს ტვირთავს, ქართული ტექსტი არ გამოჩნდება. რეკომენდებულია "ყველა კულტურის ჩანაცვლება (${overrideDisplay})".`);
    issuesEn.push(`Using new culture (${targetCulture}) mode — if the game launches in "${overrideCult}", Georgian text will not load. Prefer "Override all game cultures (${overrideDisplay})".`);
  }
  if (!pakPatchPrioritySuffix) {
    issuesKa.push('PAK ფაილს არ აქვს _P.pak სუფიქსი — Unreal Engine-მა შეიძლება ბაზის არქივი უპირატესად ჩატვირთოს.');
    issuesEn.push('PAK filename lacks _P.pak override suffix — Unreal Engine may prefer base game localization.');
  }
  if (!pakMountPoint.startsWith('../../../')) {
    issuesKa.push(`PAK mount point (${pakMountPoint}) არ ემთხვევა სტანდარტულ Unreal ../../../ root-ს.`);
    issuesEn.push(`PAK mount point (${pakMountPoint}) differs from standard Unreal ../../../ root.`);
  }

  let status: LocalizationActivationReport['status'] = 'validated';
  if (params.locresBytesWritten <= 0 || params.locresEntriesWritten <= 0) {
    status = 'failed';
  } else if (params.georgianEntriesCount <= 0) {
    status = 'not_loaded';
  } else if (issuesKa.length > 0) {
    status = 'warning';
  }

  return {
    status,
    targetCulture,
    expectedLocresPath,
    stagedLocresPaths: params.stagedLocresPaths ?? [expectedLocresPath],
    localizationTargetName: targetName,
    pakMountPoint,
    pakPatchPrioritySuffix,
    pakVersion: params.pakVersion,
    locresBytesWritten: params.locresBytesWritten,
    locresEntriesWritten: params.locresEntriesWritten,
    georgianEntriesCount: params.georgianEntriesCount,
    culturePathValid,
    projectRootPrefix: projectRoot,
    cultureActivationStrategy: strategy,
    overrideCulture: strategy !== 'new_culture' ? overrideDisplay : undefined,
    iniConfigHints,
    issuesKa,
    issuesEn,
  };
}

export function diagnoseFontRendering(params: {
  fonts: GameFontAsset[];
  replacements?: FontBuildManifestEntry[];
  userFonts?: UserFontItem[];
  dryRun?: boolean;
}): FontRenderingReport {
  const fonts = params.fonts ?? [];
  const totalGameFonts = fonts.length;
  const unsupportedCount = fonts.filter((f) => computeFontCompatibility(f) === 'unsupported').length;
  const offlineAtlasCount = fonts.filter((f) => f.isOfflineAtlas || f.storageKind === 'offline_atlas').length;
  const needsReplacementCount = fonts.filter(
    (f) => !f.hasGeorgianGlyphs && computeFontCompatibility(f) !== 'unsupported',
  ).length;
  const replacedCount = fonts.filter((f) => Boolean(f.replacementFontId)).length;
  const validatedRebuiltCount = (params.replacements ?? []).filter((r) => r.validated).length;
  const fontCoveragePct = computeFontCoveragePct(fonts, params.userFonts);

  const warningsKa: string[] = [];
  const warningsEn: string[] = [];

  if (totalGameFonts === 0) {
    warningsKa.push('თამაშის ფონტები ჯერ არ არის სკანირებული. გაუშვით ფონტების სკანირება Fonts გვერდზე.');
    warningsEn.push('No game fonts scanned yet. Run a Game Font Scan in the Fonts studio to verify glyph support.');
  } else if (needsReplacementCount > 0 && replacedCount === 0) {
    warningsKa.push(
      `${needsReplacementCount} ფონტს არ აქვს ქართული გლიფები და ჩანაცვლება არ აქვს მინიჭებული — ტექსტი შეიძლება კუბიკებად (□□□) გამოჩნდეს.`,
    );
    warningsEn.push(
      `${needsReplacementCount} game font(s) lack Georgian glyphs and have no replacement assigned — text may render as tofu boxes (□□□).`,
    );
  }

  if (offlineAtlasCount > 0) {
    warningsKa.push(`${offlineAtlasCount} Offline (pre-rendered) bitmap ფონტი ვერ გადაიწყობა ავტომატურად.`);
    warningsEn.push(`${offlineAtlasCount} Offline pre-rendered bitmap font(s) cannot be automatically rebuilt.`);
  }

  const failedRebuilds = (params.replacements ?? []).filter((r) => !r.validated);
  if (failedRebuilds.length > 0) {
    warningsKa.push(`${failedRebuilds.length} ფონტის გადაწყობა გამოტოვებულია ან დამატებით ინსპექციას საჭიროებს.`);
    warningsEn.push(`${failedRebuilds.length} font replacement(s) could not be rebuilt or require manual inspection.`);
  }

  let status: FontRenderingReport['status'] = 'full';
  if (totalGameFonts === 0) {
    status = 'missing_glyphs';
  } else if (needsReplacementCount > 0 && replacedCount === 0) {
    status = 'not_applied';
  } else if (unsupportedCount === totalGameFonts && totalGameFonts > 0) {
    status = 'unsupported_structure';
  } else if (
    (fontCoveragePct !== null && fontCoveragePct < 90) ||
    failedRebuilds.length > 0 ||
    offlineAtlasCount > 0 ||
    (replacedCount > 0 && !params.dryRun && validatedRebuiltCount === 0)
  ) {
    status = 'partial';
  }

  return {
    status,
    totalGameFonts,
    needsReplacementCount,
    replacedCount,
    validatedRebuiltCount,
    unsupportedCount,
    offlineAtlasCount,
    fontCoveragePct,
    warningsKa,
    warningsEn,
  };
}
