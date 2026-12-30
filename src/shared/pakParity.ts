import type {
  DuplicateBinaryGroup,
  EngineFontDependencyLink,
  FontBuildManifestEntry,
  GameFontAsset,
  PakParityReport,
  PakParityResourceEntry,
  PakParityResourceStatus,
} from './types.js';

export const I_HAVE_NO_CHANGE_5UI_FONTS: readonly string[] = [
  'IHaveNoChange/Content/5_UI/Bahnschrift.ufont',
  'IHaveNoChange/Content/5_UI/PTSans-Bold.ufont',
  'IHaveNoChange/Content/5_UI/PTSans-BoldItalic.ufont',
  'IHaveNoChange/Content/5_UI/PTSans-Regular.ufont',
  'IHaveNoChange/Content/5_UI/Qahiri-Regular.ufont',
  'IHaveNoChange/Content/5_UI/Wadik.ufont',
  'IHaveNoChange/Content/5_UI/helvetica_bold.ufont',
  'IHaveNoChange/Content/5_UI/helvetica_light.ufont',
  'IHaveNoChange/Content/5_UI/helvetica_oblique.ufont',
  'IHaveNoChange/Content/5_UI/helvetica_regular.ufont',
  'IHaveNoChange/Content/5_UI/ofont_ru_Times_New_Roman.ufont',
];

export const ENGINE_FONT_FACES: readonly string[] = [
  'Engine/Content/EngineFonts/Faces/DroidSansFallback.ufont',
  'Engine/Content/EngineFonts/Faces/DroidSansMono.ufont',
  'Engine/Content/EngineFonts/Faces/RobotoBold.ufont',
  'Engine/Content/EngineFonts/Faces/RobotoBoldItalic.ufont',
  'Engine/Content/EngineFonts/Faces/RobotoItalic.ufont',
  'Engine/Content/EngineFonts/Faces/RobotoLight.ufont',
  'Engine/Content/EngineFonts/Faces/RobotoRegular.ufont',
];

/**
 * The 5 Engine FontFace resources missing from the historical QartuGame baseline PAK
 * (which only included Engine/Content/EngineFonts/Faces/RobotoRegular.ufont).
 */
export const REFERENCE_MISSING_ENGINE_FONTFACES: readonly string[] = [
  'Engine/Content/EngineFonts/Faces/DroidSansFallback.ufont',
  'Engine/Content/EngineFonts/Faces/DroidSansMono.ufont',
  'Engine/Content/EngineFonts/Faces/RobotoBoldItalic.ufont',
  'Engine/Content/EngineFonts/Faces/RobotoItalic.ufont',
  'Engine/Content/EngineFonts/Faces/RobotoLight.ufont',
];

export const LEGACY_SLATE_FONT_PATHS: readonly string[] = [
  'Engine/Content/Slate/Old/Tiles/Roboto-Bold.ttf',
];

export const I_HAVE_NO_CHANGE_DATATABLE_PATHS: readonly string[] = [
  'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uasset',
  'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uexp',
];

export const SLATE_FONT_PATHS: readonly string[] = [
  'Engine/Content/Slate/Fonts/DroidSansFallback.ttf',
  'Engine/Content/Slate/Fonts/DroidSansMono.ttf',
  'Engine/Content/Slate/Fonts/NotoNaskhArabicUI-Regular.ttf',
  'Engine/Content/Slate/Fonts/NotoSansThai-Regular.ttf',
  'Engine/Content/Slate/Fonts/Roboto-Black.ttf',
  'Engine/Content/Slate/Fonts/Roboto-BlackItalic.ttf',
  'Engine/Content/Slate/Fonts/Roboto-Bold.ttf',
  'Engine/Content/Slate/Fonts/Roboto-BoldCondensed.ttf',
  'Engine/Content/Slate/Fonts/Roboto-BoldCondensedItalic.ttf',
  'Engine/Content/Slate/Fonts/Roboto-BoldItalic.ttf',
  'Engine/Content/Slate/Fonts/Roboto-Italic.ttf',
  'Engine/Content/Slate/Fonts/Roboto-Light.ttf',
  'Engine/Content/Slate/Fonts/Roboto-Medium.ttf',
  'Engine/Content/Slate/Fonts/Roboto-Regular.ttf',
];

/**
 * Verified mapping between Slate UI fonts and Unreal Engine's runtime FontFace containers.
 * Note: EngineFonts/Roboto.uasset composes Regular/Light/Italic/Bold/BoldItalic;
 * DroidSansFallback and DroidSansMono map 1:1 with their Slate TTF counterparts.
 */
export const SLATE_TO_ENGINE_FONTFACE_MAP: ReadonlyArray<{
  slatePath: string;
  engineFacePath: string;
}> = [
  {
    slatePath: 'Engine/Content/Slate/Fonts/DroidSansFallback.ttf',
    engineFacePath: 'Engine/Content/EngineFonts/Faces/DroidSansFallback.ufont',
  },
  {
    slatePath: 'Engine/Content/Slate/Fonts/DroidSansMono.ttf',
    engineFacePath: 'Engine/Content/EngineFonts/Faces/DroidSansMono.ufont',
  },
  {
    slatePath: 'Engine/Content/Slate/Fonts/Roboto-Bold.ttf',
    engineFacePath: 'Engine/Content/EngineFonts/Faces/RobotoBold.ufont',
  },
  {
    slatePath: 'Engine/Content/Slate/Fonts/Roboto-BoldItalic.ttf',
    engineFacePath: 'Engine/Content/EngineFonts/Faces/RobotoBoldItalic.ufont',
  },
  {
    slatePath: 'Engine/Content/Slate/Fonts/Roboto-Italic.ttf',
    engineFacePath: 'Engine/Content/EngineFonts/Faces/RobotoItalic.ufont',
  },
  {
    slatePath: 'Engine/Content/Slate/Fonts/Roboto-Light.ttf',
    engineFacePath: 'Engine/Content/EngineFonts/Faces/RobotoLight.ufont',
  },
  {
    slatePath: 'Engine/Content/Slate/Fonts/Roboto-Regular.ttf',
    engineFacePath: 'Engine/Content/EngineFonts/Faces/RobotoRegular.ufont',
  },
  {
    slatePath: 'Engine/Content/Slate/Fonts/Roboto-Bold.ttf',
    engineFacePath: 'Engine/Content/Slate/Old/Tiles/Roboto-Bold.ttf',
  },
];

/**
 * Complete 20 paths identified in the verified Tranzio reference audit that were absent
 * from the historical QartuGame baseline PAK (plus the shared Engine Fonts & Locres entries).
 */
export const I_HAVE_NO_CHANGE_REFERENCE_20_MISSING: readonly string[] = [
  ...REFERENCE_MISSING_ENGINE_FONTFACES,
  ...LEGACY_SLATE_FONT_PATHS,
  ...I_HAVE_NO_CHANGE_DATATABLE_PATHS,
  ...I_HAVE_NO_CHANGE_5UI_FONTS,
  'IHaveNoChange/Content/Localization/Game/ru/Game.locres',
];

export const I_HAVE_NO_CHANGE_REFERENCE_MANIFEST: readonly string[] = [
  'Engine/Content/EngineFonts/Faces/DroidSansFallback.ufont',
  'Engine/Content/EngineFonts/Faces/DroidSansMono.ufont',
  'Engine/Content/EngineFonts/Faces/RobotoBoldItalic.ufont',
  'Engine/Content/EngineFonts/Faces/RobotoItalic.ufont',
  'Engine/Content/EngineFonts/Faces/RobotoLight.ufont',
  'Engine/Content/EngineFonts/Faces/RobotoRegular.ufont',
  ...SLATE_FONT_PATHS,
  ...LEGACY_SLATE_FONT_PATHS,
  ...I_HAVE_NO_CHANGE_DATATABLE_PATHS,
  ...I_HAVE_NO_CHANGE_5UI_FONTS,
  'IHaveNoChange/Content/Localization/Game/en/Game.locres',
  'IHaveNoChange/Content/Localization/Game/ru/Game.locres',
];

function normPath(p: string): string {
  return (p || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
}

export function isFiveUiFontPath(internalPath: string): boolean {
  const lower = normPath(internalPath).toLowerCase();
  return lower.includes('/5_ui/') && /\.(ufont|ttf|otf|uasset)$/i.test(lower);
}

export function classifyPakResourceCategory(
  internalPath: string,
): PakParityResourceEntry['category'] {
  const lower = normPath(internalPath).toLowerCase();
  if (lower.endsWith('.locres') || lower.endsWith('.locmeta')) return 'locres';
  if (lower.includes('/5_ui/') && /\.(ufont|ttf|otf|uasset)$/i.test(lower)) return '5_ui_font';
  if (lower.startsWith('engine/content/enginefonts/faces/') && /\.(ufont|ttf|otf|uasset)$/i.test(lower)) {
    return 'engine_fontface';
  }
  if (lower.startsWith('engine/content/slate/old/') && /\.(ttf|otf|ufont)$/i.test(lower)) {
    return 'legacy_slate_font';
  }
  if (lower.startsWith('engine/content/slate/fonts/') && /\.(ttf|otf|ufont)$/i.test(lower)) {
    return 'slate_font';
  }
  if (/\.(uasset|uexp|ubulk)$/i.test(lower) && !/(\/fonts?\/|fontface|compositefont)/i.test(lower)) {
    return 'datatable';
  }
  return 'other';
}

export function getStyleBucketFromPath(p: string): string {
  const lower = normPath(p).toLowerCase();
  const base = lower.split('/').pop()?.replace(/\.(ttf|otf|ufont|uasset)$/i, '') ?? lower;
  const weight = /black|heavy/.test(base)
    ? 900
    : /extrabold|ultrabold/.test(base)
      ? 800
      : /semibold|demibold/.test(base)
        ? 600
        : /bold/.test(base)
          ? 700
          : /medium/.test(base)
            ? 500
            : /extralight|ultralight/.test(base)
              ? 200
              : /light/.test(base)
                ? 300
                : /thin/.test(base)
                  ? 100
                  : 400;
  const italic = /italic|oblique/.test(base) ? 'i' : 'n';
  const condensed = /condensed|narrow/.test(base) ? 'c' : 'r';
  return `${weight}:${italic}:${condensed}`;
}

/**
 * Groups rebuilt/packaged font assets by output SHA-256 hash and detects when distinct
 * font families/weights/styles collapse onto a single identical binary (e.g. 15 Engine fonts
 * all overwritten with one FiraGO ExtraBold payload).
 */
export function detectDuplicateFontBinaries(
  replacements: FontBuildManifestEntry[],
): DuplicateBinaryGroup[] {
  const bySha = new Map<string, FontBuildManifestEntry[]>();
  for (const r of replacements) {
    if (!r.validated || !r.outputSha256) continue;
    const sha = r.outputSha256.toLowerCase();
    const list = bySha.get(sha) ?? [];
    list.push(r);
    bySha.set(sha, list);
  }

  const groups: DuplicateBinaryGroup[] = [];
  for (const [sha256, entries] of bySha.entries()) {
    if (entries.length < 2) continue;
    const uniquePaths = Array.from(new Set(entries.map((e) => normPath(e.outputRelativePath || e.originalInternalPath))));
    if (uniquePaths.length < 2) continue;
    const styleBuckets = new Set(uniquePaths.map(getStyleBucketFromPath));
    const isCollapse = uniquePaths.length >= 3 && styleBuckets.size >= 2;
    groups.push({
      sha256,
      sizeBytes: entries[0].sizeBytes,
      familyName: entries[0].familyName,
      subfamilyName: entries[0].subfamilyName,
      paths: uniquePaths,
      distinctStyleCount: styleBuckets.size,
      isCollapse,
    });
  }

  return groups.sort((a, b) => b.paths.length - a.paths.length);
}

function normPkgKey(raw: string): string {
  const clean = normPath(raw)
    .replace(/\.(uasset|uexp|ubulk|ufont|ttf|otf)$/i, '')
    .toLowerCase();
  const slashIdx = clean.lastIndexOf('/');
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx > slashIdx && slashIdx >= 0) {
    return clean.slice(0, dotIdx);
  }
  return clean;
}

/**
 * Checks runtime linkage between Engine/Content/Slate/Fonts/*.ttf and Engine/Content/EngineFonts/Faces/*.ufont.
 */
export function analyzeEngineFontFaceLinks(
  fonts: GameFontAsset[],
  replacements?: FontBuildManifestEntry[],
): EngineFontDependencyLink[] {
  const fontByLowerPath = new Map<string, GameFontAsset>();
  const fontByPkgKey = new Map<string, GameFontAsset>();
  for (const f of fonts) {
    const low = normPath(f.internalPath).toLowerCase();
    fontByLowerPath.set(low, f);
    const pkg = normPkgKey(f.internalPath);
    if (!fontByPkgKey.has(pkg)) fontByPkgKey.set(pkg, f);
    for (const comp of f.companions ?? []) {
      const compLow = normPath(comp).toLowerCase();
      if (!fontByLowerPath.has(compLow)) fontByLowerPath.set(compLow, f);
    }
  }
  const repByLowerPath = new Map<string, FontBuildManifestEntry>();
  const repByPkgKey = new Map<string, FontBuildManifestEntry>();
  for (const r of replacements ?? []) {
    const origLow = normPath(r.originalInternalPath).toLowerCase();
    repByLowerPath.set(origLow, r);
    const origPkg = normPkgKey(r.originalInternalPath);
    if (!repByPkgKey.has(origPkg)) repByPkgKey.set(origPkg, r);
    if (r.outputRelativePath) {
      const outLow = normPath(r.outputRelativePath).toLowerCase();
      repByLowerPath.set(outLow, r);
      const outPkg = normPkgKey(r.outputRelativePath);
      if (!repByPkgKey.has(outPkg)) repByPkgKey.set(outPkg, r);
    }
  }

  return SLATE_TO_ENGINE_FONTFACE_MAP.map(({ slatePath, engineFacePath }) => {
    const sLow = slatePath.toLowerCase();
    const eLow = engineFacePath.toLowerCase();
    const ePkg = normPkgKey(engineFacePath);
    const slateFont = fontByLowerPath.get(sLow) ?? fontByPkgKey.get(normPkgKey(slatePath));
    const engineFont = fontByLowerPath.get(eLow) ?? fontByPkgKey.get(ePkg);
    const slateRep = repByLowerPath.get(sLow) ?? repByPkgKey.get(normPkgKey(slatePath));
    const engineRep = repByLowerPath.get(eLow) ?? repByPkgKey.get(ePkg);

    const slatePresent = Boolean(slateFont || slateRep?.validated);
    const engineFacePresent = Boolean(engineFont || engineRep?.validated);
    const slateAssigned = Boolean(slateFont?.replacementFontId || slateRep?.validated);
    const engineFaceAssigned = Boolean(
      engineFont?.replacementFontId ||
        engineFont?.noReplacementNeeded ||
        (engineFont?.hasGeorgianGlyphs && engineFont.georgianCoveragePct >= 95) ||
        engineRep?.validated,
    );
    return {
      slatePath,
      engineFacePath,
      slatePresent,
      engineFacePresent,
      slateAssigned,
      engineFaceAssigned,
      synced: !slateAssigned || !engineFacePresent || engineFaceAssigned,
    };
  });
}

function isIHaveNoChangeProject(projectRoot: string, pakPaths: string[], fonts: GameFontAsset[]): boolean {
  const pr = (projectRoot || '').toLowerCase();
  if (pr.includes('ihavenochange')) return true;
  if (pakPaths.some((p) => p.toLowerCase().includes('ihavenochange'))) return true;
  if (fonts.some((f) => f.internalPath.toLowerCase().includes('ihavenochange'))) return true;
  return false;
}

/**
 * Generates a machine-readable PAK parity report comparing actual archive contents,
 * rebuilt font metadata, Georgian glyph coverage, DataTables, and localization files
 * against the project inventory and (when applicable) the verified reference manifest.
 */
export function buildPakParityReport(params: {
  projectRoot: string;
  pakPaths: string[];
  fonts: GameFontAsset[];
  fontReplacements: FontBuildManifestEntry[];
  expectedStagedPaths?: string[];
  referenceManifestPaths?: readonly string[];
  projectTexts?: string[];
}): PakParityReport {
  const normalizedPakPaths = params.pakPaths.map(normPath);
  const pakPathSetLower = new Set(normalizedPakPaths.map((p) => p.toLowerCase()));
  const useIhcReference =
    !params.referenceManifestPaths &&
    isIHaveNoChangeProject(params.projectRoot, normalizedPakPaths, params.fonts);
  const referencePaths: readonly string[] =
    params.referenceManifestPaths ?? (useIhcReference ? I_HAVE_NO_CHANGE_REFERENCE_MANIFEST : []);

  const repByLowerOrig = new Map<string, FontBuildManifestEntry>();
  const repByLowerOut = new Map<string, FontBuildManifestEntry>();
  for (const r of params.fontReplacements) {
    repByLowerOrig.set(normPath(r.originalInternalPath).toLowerCase(), r);
    if (r.outputRelativePath) {
      repByLowerOut.set(normPath(r.outputRelativePath).toLowerCase(), r);
    }
  }

  const fontByLowerPath = new Map<string, GameFontAsset>();
  for (const f of params.fonts) {
    fontByLowerPath.set(normPath(f.internalPath).toLowerCase(), f);
  }

  const duplicateBinaryGroups = detectDuplicateFontBinaries(params.fontReplacements);
  const engineStyleCollapseDetected = duplicateBinaryGroups.some((g) => g.isCollapse);
  const engineFontFaceLinks = analyzeEngineFontFaceLinks(params.fonts, params.fontReplacements);

  // Collect exact Mtavruli code points missing across rebuilt/packaged fonts
  const missingMtavruliSet = new Set<string>();
  for (const r of params.fontReplacements) {
    if (!r.validated) continue;
    for (const cp of r.projectMissingMtavruli ?? []) {
      missingMtavruliSet.add(cp);
    }
  }
  const projectMissingMtavruli = Array.from(missingMtavruliSet).sort();

  const buildEntryForPath = (rawPath: string): PakParityResourceEntry => {
    const clean = normPath(rawPath);
    const low = clean.toLowerCase();
    const category = classifyPakResourceCategory(clean);
    const presentInPak = pakPathSetLower.has(low);
    const rep = repByLowerOut.get(low) ?? repByLowerOrig.get(low);
    const gf = fontByLowerPath.get(low);

    const familyName = rep?.familyName ?? gf?.familyName;
    const subfamilyName = rep?.subfamilyName ?? gf?.subfamilyName;
    const mkhedruliCount = rep?.mkhedruliCount ?? gf?.inspection?.mkhedruliCount;
    const mtavruliCount = rep?.mtavruliCount ?? gf?.inspection?.mtavruliCount;
    const asomtavruliCount = rep?.asomtavruliCount ?? gf?.inspection?.asomtavruliCount;
    const nuskhuriCount = rep?.nuskhuriCount ?? gf?.inspection?.nuskhuriCount;
    const assigned = Boolean(gf?.replacementFontId || (rep?.replacementFontId && rep.rebuiltMethod !== 'unassigned'));

    let parityStatus: PakParityResourceStatus = 'missing_required';
    let stageLost: PakParityResourceEntry['stageLost'] = null;
    let reason = '';

    if (presentInPak) {
      parityStatus = 'present_validated';
      reason = rep?.validated
        ? `Rebuilt & validated in PAK (${rep.rebuiltMethod}).`
        : category === 'locres'
          ? 'Localization resource present in PAK (QartuGame translations preserved).'
          : category === 'datatable'
            ? 'DataTable/UAsset resource present in PAK (subtitle/dialogue pipeline).'
            : 'Resource present in PAK.';
    } else if (gf?.hasGeorgianGlyphs && (gf.inspection?.mtavruliComplete !== false)) {
      parityStatus = 'base_game_valid';
      reason = 'Base-game font already contains complete Georgian Mkhedruli and Mtavruli glyphs; no override needed.';
    } else if (gf?.noReplacementNeeded) {
      parityStatus = 'intentionally_omitted';
      reason = gf.adapterNote || 'Marked as No Replacement Needed by user.';
    } else if (category === 'locres' && low.endsWith('/ru/game.locres')) {
      parityStatus = 'intentionally_omitted';
      reason = 'Optional Russian culture override; QartuGame targets active game culture without copying third-party mod localization.';
    } else if (category === 'legacy_slate_font' && !gf) {
      parityStatus = 'intentionally_omitted';
      reason = 'Legacy Slate tile font not discovered as an active dependency in current scan.';
    } else if (category === 'datatable') {
      const anyDtInPak = normalizedPakPaths.some((p) => p.toLowerCase().includes('dt_audiolines'));
      if (anyDtInPak) {
        parityStatus = 'present_validated';
        reason = 'Subtitle DataTable present in PAK.';
      } else {
        parityStatus = 'intentionally_omitted';
        reason = 'Not staged because no translated rows were assigned to this DataTable asset (verify active subtitle source).';
        stageLost = 'staging';
      }
    } else if (!gf && !rep) {
      parityStatus = 'missing_required';
      stageLost = 'scan';
      reason = 'Asset was not discovered during game font scan or extraction.';
    } else if (gf && !gf.replacementFontId) {
      parityStatus = 'missing_required';
      stageLost = 'assignment';
      reason = 'Discovered in font inventory, but no Georgian replacement font is assigned.';
    } else if (rep && !rep.validated) {
      parityStatus = 'missing_required';
      stageLost = rep.stageLost ?? (rep.status === 'failed' ? 'rebuild' : 'staging');
      reason = rep.omissionReason || rep.warning || `Font rebuild did not succeed (${rep.status ?? 'skipped'}).`;
    } else {
      parityStatus = 'missing_required';
      stageLost = 'packaging';
      reason = 'Asset was assigned/staged but missing from the reopened PAK index.';
    }

    return {
      internalPath: clean,
      category,
      presentInPak,
      sizeBytes: rep?.sizeBytes ?? gf?.sizeBytes,
      sha256: rep?.outputSha256 ?? gf?.sourceHash,
      familyName,
      subfamilyName,
      mkhedruliCount,
      mtavruliCount,
      asomtavruliCount,
      nuskhuriCount,
      projectMissingMtavruli: rep?.projectMissingMtavruli ?? gf?.inspection?.projectMissingMtavruli,
      assigned,
      replacementFontName: rep?.replacementFontName || undefined,
      pipelineState: presentInPak ? 'packaged' : rep?.pipelineState ?? (gf?.replacementFontId ? 'assigned' : gf ? 'discovered' : undefined),
      parityStatus,
      reason,
      stageLost,
    };
  };

  const referenceAudit = referencePaths.map(buildEntryForPath);

  const allPathSet = new Map<string, string>();
  for (const p of normalizedPakPaths) allPathSet.set(p.toLowerCase(), p);
  for (const f of params.fonts) {
    const clean = normPath(f.internalPath);
    if (!allPathSet.has(clean.toLowerCase())) allPathSet.set(clean.toLowerCase(), clean);
  }
  const allResources = Array.from(allPathSet.values()).sort().map(buildEntryForPath);

  // 5_UI parity counts
  const fiveUiInventory = params.fonts.filter((f) => isFiveUiFontPath(f.internalPath) && !f.isStale);
  const fiveUiDiscoveredCount = fiveUiInventory.length;
  const fiveUiAssignedCount = fiveUiInventory.filter((f) => Boolean(f.replacementFontId)).length;
  const fiveUiPackagedPaths = normalizedPakPaths.filter(isFiveUiFontPath);
  const fiveUiPackagedCount = fiveUiPackagedPaths.length;
  const fiveUiExpectedCount = useIhcReference
    ? I_HAVE_NO_CHANGE_5UI_FONTS.length
    : fiveUiDiscoveredCount;

  const fiveUiUnaccounted = useIhcReference
    ? referenceAudit.filter((e) => e.category === '5_ui_font' && e.parityStatus === 'missing_required')
    : allResources.filter((e) => e.category === '5_ui_font' && e.parityStatus === 'missing_required');
  const fiveUiParityPassed =
    fiveUiExpectedCount === 0 || (fiveUiPackagedCount >= fiveUiExpectedCount && fiveUiUnaccounted.length === 0) || fiveUiUnaccounted.length === 0;

  // Engine FontFace counts
  const engineFaceInventory = params.fonts.filter(
    (f) => classifyPakResourceCategory(f.internalPath) === 'engine_fontface' && !f.isStale,
  );
  const engineFontFacesDiscoveredCount = engineFaceInventory.length;
  const engineFontFacesPackagedCount = normalizedPakPaths.filter(
    (p) => classifyPakResourceCategory(p) === 'engine_fontface',
  ).length;

  const expectedSetLower = new Set((params.expectedStagedPaths ?? []).map((p) => normPath(p).toLowerCase()));
  const missingExpectedPaths = (params.expectedStagedPaths ?? [])
    .map(normPath)
    .filter((p) => !pakPathSetLower.has(p.toLowerCase()));

  const refSetLower = new Set(referencePaths.map((p) => normPath(p).toLowerCase()));
  const unexpectedPaths = referencePaths.length > 0
    ? normalizedPakPaths.filter((p) => !refSetLower.has(p.toLowerCase()) && !expectedSetLower.has(p.toLowerCase()))
    : [];

  const failureReasons: string[] = [];
  const warnings: string[] = [];

  if (engineStyleCollapseDetected) {
    const collapsed = duplicateBinaryGroups.filter((g) => g.isCollapse);
    for (const grp of collapsed) {
      failureReasons.push(
        `Single-binary font collapse detected: ${grp.paths.length} distinct font paths (${grp.distinctStyleCount} styles) share identical SHA-256 ${grp.sha256.slice(0, 12)} (${grp.familyName ?? 'unknown'} ${grp.subfamilyName ?? ''}).`.trim(),
      );
    }
  }

  if (fiveUiExpectedCount > 0 && !fiveUiParityPassed) {
    failureReasons.push(
      `5_UI font parity failed: ${fiveUiPackagedCount}/${fiveUiExpectedCount} 5_UI font(s) packaged in PAK (${fiveUiUnaccounted.length} missing without verified base-game/omission reason).`,
    );
  }

  if (projectMissingMtavruli.length > 0) {
    failureReasons.push(
      `Missing Georgian Mtavruli glyph(s) actually used in project translations: ${projectMissingMtavruli.join(', ')}. Settings/uppercase UI may render question marks or tofu.`,
    );
  }

  const unsyncedEngineFaces = engineFontFaceLinks.filter(
    (l) => l.slateAssigned && l.engineFacePresent && !l.engineFaceAssigned,
  );
  if (unsyncedEngineFaces.length > 0) {
    warnings.push(
      `${unsyncedEngineFaces.length} Engine Slate font(s) are replaced without matching EngineFonts/Faces/*.ufont companion overrides: ${unsyncedEngineFaces.map((l) => l.engineFacePath.split('/').pop()).join(', ')}.`,
    );
  }

  if (missingExpectedPaths.length > 0) {
    failureReasons.push(`PAK is missing ${missingExpectedPaths.length} expected staged path(s).`);
  }

  const fontEntriesCount = normalizedPakPaths.filter((p) =>
    /\.(ufont|ttf|otf)$/i.test(p) || (/(\/fonts?\/|\/5_ui\/)/i.test(p) && /\.(uasset|uexp)$/i.test(p)),
  ).length;
  const locresCount = normalizedPakPaths.filter((p) => p.toLowerCase().endsWith('.locres')).length;
  const dataTableCount = normalizedPakPaths.filter(
    (p) => /\.(uasset|uexp)$/i.test(p) && !/(\/fonts?\/|\/5_ui\/)/i.test(p),
  ).length;

  const fontParityPassed = failureReasons.length === 0;

  return {
    generatedAt: new Date().toISOString(),
    referenceProfile: useIhcReference ? 'IHaveNoChange_36_reference' : undefined,
    totalPakEntries: normalizedPakPaths.length,
    fontEntriesCount,
    fiveUiDiscoveredCount,
    fiveUiAssignedCount,
    fiveUiPackagedCount,
    fiveUiExpectedCount,
    fiveUiParityPassed,
    engineFontFacesDiscoveredCount,
    engineFontFacesPackagedCount,
    engineStyleCollapseDetected,
    duplicateBinaryGroups,
    engineFontFaceLinks,
    locresCount,
    dataTableCount,
    projectMissingMtavruli,
    missingExpectedPaths,
    unexpectedPaths,
    referenceAudit,
    allResources,
    fontParityPassed,
    failureReasons,
    warnings,
  };
}
