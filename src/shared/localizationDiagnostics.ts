import type {
  FontBuildManifestEntry,
  FontRenderingReport,
  GameFontAsset,
  GameFontCompatibilityStatus,
  GameFontWorkflowStatus,
  GameProject,
  IntegrationApplyMode,
  LocalizationActivationReport,
  UserFontItem,
} from './types.js';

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

export function diagnoseLocalizationActivation(params: {
  project?: GameProject | null;
  targetCulture: string;
  locresBytesWritten: number;
  locresEntriesWritten: number;
  georgianEntriesCount: number;
  pakMountPoint?: string;
  pakPath?: string;
  fonts?: GameFontAsset[];
  projectRootPrefix?: string;
  cultureActivationStrategy?: 'new_culture' | 'override_existing';
  overrideCulture?: string;
}): LocalizationActivationReport {
  const targetCulture = (params.targetCulture || 'ka').trim() || 'ka';
  const strategy = params.cultureActivationStrategy || 'new_culture';
  const overrideCult = (params.overrideCulture || 'en').trim();
  const activeCultureForPath = strategy === 'override_existing' && overrideCult ? overrideCult : targetCulture;
  const projectRoot = params.projectRootPrefix || determineProjectRootPrefix(params.project, params.fonts);
  const expectedLocresPath = `${projectRoot}/Content/Localization/Game/${activeCultureForPath}/Game.locres`;
  const pakMountPoint = params.pakMountPoint || '../../../';
  const pakName = (params.pakPath || '').split(/[\\/]/).pop() || '';
  const pakPatchPrioritySuffix = pakName ? /_p\.pak$/i.test(pakName) : true;

  const issuesKa: string[] = [];
  const issuesEn: string[] = [];
  const iniConfigHints = [
    `[Internationalization]\n+LocalizationPaths=../../../${projectRoot}/Content/Localization/Game`,
  ];

  const culturePathValid = expectedLocresPath.includes(`/${activeCultureForPath}/Game.locres`) && expectedLocresPath.startsWith(`${projectRoot}/Content/`);
  if (params.locresBytesWritten <= 0 || params.locresEntriesWritten <= 0) {
    issuesKa.push('Game.locres ფაილი ცარიელია ან სტრიქონები ვერ ჩაიწერა.');
    issuesEn.push('Generated Game.locres is empty or contains 0 localized entries.');
  }
  if (params.georgianEntriesCount <= 0) {
    issuesKa.push('პაჩში ნათარგმნი ქართული სტრიქონები არ არის ჩართული — თამაში ორიგინალ ენას აჩვენებს.');
    issuesEn.push('No Georgian translations were included in this build — the game will still display original text.');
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
    pakMountPoint,
    pakPatchPrioritySuffix,
    locresBytesWritten: params.locresBytesWritten,
    locresEntriesWritten: params.locresEntriesWritten,
    georgianEntriesCount: params.georgianEntriesCount,
    culturePathValid,
    projectRootPrefix: projectRoot,
    cultureActivationStrategy: strategy,
    overrideCulture: strategy === 'override_existing' ? overrideCult : undefined,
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
