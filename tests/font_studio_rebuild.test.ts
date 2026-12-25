import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyBulkFontIntegration,
  computeFontCompatibility,
  computeFontWorkflowStatus,
  diagnoseFontRendering,
  isFontReplaceable,
} from '../src/shared/localizationDiagnostics';
import {
  auditSubtitlePipeline,
  buildFontReferenceGraph,
  computeFontInventoryBreakdown,
  deriveUnicodeRangesFromTexts,
  diagnoseFontInventory,
  normalizeAssetPackagePath,
  resolveCompositeSubFaces,
} from '../src/shared/fontDiagnostics';
import type { GameFontAsset, TranslationEntry, UserFontItem } from '../src/shared/types';

function makeFont(overrides: Partial<GameFontAsset> = {}): GameFontAsset {
  return {
    id: overrides.id ?? 'f1',
    projectId: 'proj1',
    name: overrides.name ?? 'Roboto-Regular',
    internalPath: overrides.internalPath ?? 'IHaveNoChange/Content/UI/Fonts/Roboto-Regular.ufont',
    format: overrides.format ?? 'ufont',
    sizeBytes: 120000,
    usedInGame: true,
    hasGeorgianGlyphs: false,
    georgianCoveragePct: 0,
    missingCharsSample: [],
    status: 'needs_replacement',
    storageKind: 'ufont_container',
    unrealClass: 'FontFace',
    assetCategory: 'game',
    ...overrides,
  };
}

function makeUserFont(overrides: Partial<UserFontItem> = {}): UserFontItem {
  return {
    id: overrides.id ?? 'uf1',
    projectId: 'proj1',
    name: overrides.name ?? 'Noto Sans Georgian',
    fileName: 'NotoSansGeorgian-Regular.ttf',
    storedPath: '/tmp/NotoSansGeorgian-Regular.ttf',
    format: 'ttf',
    sha256: 'abc123',
    sizeBytes: 180000,
    license: 'SIL OFL 1.1',
    redistributable: true,
    addedAt: new Date().toISOString(),
    inspection: {
      valid: true,
      format: 'TTF',
      familyName: 'Noto Sans Georgian',
      subfamilyName: 'Regular',
      fullName: 'Noto Sans Georgian Regular',
      version: '1.0',
      license: 'SIL OFL 1.1',
      totalGlyphCount: 600,
      overallGeorgianPct: 100,
      mkhedruliComplete: true,
      mtavruliComplete: true,
      ranges: [],
      missingPunctuation: [],
      missingDigits: [],
      missingLatin: [],
      projectCoveragePct: 100,
      projectMissingChars: [],
      metrics: {
        unitsPerEm: 1000,
        ascent: 800,
        descent: -200,
        lineGap: 100,
        lineHeightNormalized: 1.1,
        ascentNormalized: 0.8,
        descentNormalized: -0.2,
        avgAdvanceWidthNormalized: 0.55,
        weightClass: 400,
        widthClass: 5,
        isBold: false,
        isItalic: false,
        fsType: 0,
        embeddingAllowed: true,
        isVariableFont: false,
        variableAxes: [],
      },
    },
    ...overrides,
  };
}

test('computeFontCompatibility unlocks partial .ufont containers while keeping true offline atlas unsupported', () => {
  const unextractedUfont = makeFont({
    id: 'u1',
    format: 'ufont',
    storageKind: 'ufont_container',
    extractionState: 'partial',
    extractedPreviewPath: undefined,
  });
  assert.equal(computeFontCompatibility(unextractedUfont), 'full');
  assert.equal(isFontReplaceable(unextractedUfont), true);

  const compositeWithSubs = makeFont({
    id: 'c1',
    format: 'composite',
    storageKind: 'composite_font',
    unrealClass: 'CompositeFont',
    compositeSubFaces: [{ name: 'Roboto-Regular', fontAssetPath: 'IHaveNoChange/Content/UI/Fonts/Roboto-Regular' }],
  });
  assert.equal(computeFontCompatibility(compositeWithSubs), 'partial');
  assert.equal(isFontReplaceable(compositeWithSubs), true);

  const offlineAtlas = makeFont({
    id: 'o1',
    format: 'uasset',
    storageKind: 'offline_atlas',
    isOfflineAtlas: true,
  });
  assert.equal(computeFontCompatibility(offlineAtlas), 'unsupported');
  assert.equal(isFontReplaceable(offlineAtlas), false);
});

test('computeFontWorkflowStatus respects noReplacementNeeded, stale, failed, rebuild_required, and composite_font', () => {
  assert.equal(
    computeFontWorkflowStatus(makeFont({ noReplacementNeeded: true }), undefined),
    'no_replacement_needed',
  );
  assert.equal(
    computeFontWorkflowStatus(makeFont({ isStale: true }), undefined),
    'stale',
  );
  assert.equal(
    computeFontWorkflowStatus(makeFont({ lastBuildStatus: 'failed', replacementFontId: 'uf1' }), 'uf1'),
    'failed',
  );
  assert.equal(
    computeFontWorkflowStatus(makeFont({ lastBuildStatus: 'skipped', replacementFontId: 'uf1' }), 'uf1'),
    'rebuild_required',
  );
  assert.equal(
    computeFontWorkflowStatus(makeFont({ isOfflineAtlas: true, storageKind: 'offline_atlas' }), undefined),
    'offline_atlas',
  );
  assert.equal(
    computeFontWorkflowStatus(
      makeFont({ format: 'composite', storageKind: 'composite_font', unrealClass: 'CompositeFont' }),
      undefined,
    ),
    'composite_font',
  );
});

test('applyBulkFontIntegration preserves custom assignments, skips noReplacementNeeded/offline, and reports reasons', () => {
  const fonts: GameFontAsset[] = [
    makeFont({ id: 'f_unassigned', name: 'MenuFont' }),
    makeFont({ id: 'f_custom', name: 'CustomSettingsFont', replacementFontId: 'custom_user_font' }),
    makeFont({ id: 'f_skip', name: 'UnusedEngineFont', noReplacementNeeded: true }),
    makeFont({ id: 'f_geo', name: 'AlreadyGeorgian', hasGeorgianGlyphs: true, georgianCoveragePct: 100 }),
    makeFont({ id: 'f_off', name: 'BitmapAtlas', isOfflineAtlas: true, storageKind: 'offline_atlas' }),
  ];

  const res = applyBulkFontIntegration(fonts, 'noto_ka', 'needs_georgian');
  assert.equal(res.appliedCount, 1);
  assert.equal(res.updated.find((f) => f.id === 'f_unassigned')?.replacementFontId, 'noto_ka');
  assert.equal(res.updated.find((f) => f.id === 'f_custom')?.replacementFontId, 'custom_user_font');
  assert.equal(res.updated.find((f) => f.id === 'f_skip')?.replacementFontId, undefined);
  assert.equal(res.updated.find((f) => f.id === 'f_geo')?.replacementFontId, undefined);
  assert.equal(res.updated.find((f) => f.id === 'f_off')?.replacementFontId, undefined);

  assert.ok(res.skippedReasons.some((r) => r.fontId === 'f_custom' && r.reason === 'already_assigned'));
  assert.ok(res.skippedReasons.some((r) => r.fontId === 'f_skip' && r.reason === 'no_replacement_needed'));
  assert.ok(res.skippedReasons.some((r) => r.fontId === 'f_off' && r.reason === 'offline_atlas'));
  assert.deepEqual(res.skippedUnsupported, ['BitmapAtlas']);

  // Force replace overrides custom assignment but still skips offline atlas
  const forceRes = applyBulkFontIntegration(fonts, 'noto_ka', 'force_all_compatible');
  assert.equal(forceRes.updated.find((f) => f.id === 'f_custom')?.replacementFontId, 'noto_ka');
  assert.equal(forceRes.updated.find((f) => f.id === 'f_off')?.replacementFontId, undefined);
});

test('reference graph uses full package paths, avoids bare-name collisions, and separates screen usage', () => {
  const menuRoboto = makeFont({
    id: 'roboto_menu',
    name: 'Roboto',
    internalPath: 'IHaveNoChange/Content/UI/Menu/Roboto.uasset',
    format: 'uasset',
    storageKind: 'embedded_fontface',
    referencedByAssets: ['IHaveNoChange/Content/UI/MainMenu/WBP_MainMenu.uasset'],
  });
  const settingsRoboto = makeFont({
    id: 'roboto_settings',
    name: 'Roboto',
    internalPath: 'IHaveNoChange/Content/UI/Settings/Roboto.uasset',
    format: 'uasset',
    storageKind: 'embedded_fontface',
    referencedByAssets: ['IHaveNoChange/Content/UI/Settings/WBP_Settings.uasset'],
  });
  const subtitleComp = makeFont({
    id: 'comp_sub',
    name: 'SubtitleComposite',
    internalPath: 'IHaveNoChange/Content/UI/Subtitles/SubtitleComposite.uasset',
    format: 'composite',
    storageKind: 'composite_font',
    unrealClass: 'CompositeFont',
    compositeSubFaces: [
      { name: 'Roboto', fontAssetPath: 'IHaveNoChange/Content/UI/Settings/Roboto' },
    ],
    referencedByAssets: ['Engine/Content/EngineFonts/DefaultSubtitleWidget.uasset'],
  });

  assert.equal(
    normalizeAssetPackagePath('IHaveNoChange/Content/UI/Settings/Roboto.Roboto'),
    'ihavenochange/content/ui/settings/roboto',
  );

  const subMap = resolveCompositeSubFaces([menuRoboto, settingsRoboto, subtitleComp]);
  assert.deepEqual(subMap.get('comp_sub'), ['roboto_settings']);

  const graph = buildFontReferenceGraph([menuRoboto, settingsRoboto, subtitleComp], []);
  const menuCats = graph.categoriesByFontId.get('roboto_menu') ?? [];
  const settingsCats = graph.categoriesByFontId.get('roboto_settings') ?? [];
  assert.ok(menuCats.includes('menu'));
  assert.ok(!menuCats.includes('subtitle'));
  assert.ok(settingsCats.includes('settings'));
  assert.ok(settingsCats.includes('subtitle'));

  const subEdge = (graph.edgesByFontId.get('roboto_settings') ?? []).find((e) => e.category === 'subtitle');
  assert.equal(subEdge?.relation, 'transitive');
});

test('auditSubtitlePipeline catches blank/invisible text, unbalanced RichText, missing Mtavruli, and unreplaced subtitle font', () => {
  const subFont = makeFont({
    id: 'sf1',
    name: 'SubtitleFace',
    referencedByAssets: ['Game/UI/Subtitles/DefaultSubtitleWidget.uasset'],
  });
  const userNoMtavruli = makeUserFont({
    id: 'uf_nomt',
    name: 'OldGeorgian',
    inspection: {
      ...makeUserFont().inspection,
      mtavruliComplete: false,
    },
  });
  const makeEntry = (id: string, sourceText: string, translatedText: string): TranslationEntry => ({
    id,
    projectId: 'proj1',
    sourceKey: id,
    namespace: 'Game',
    sourceLang: 'en',
    targetLang: 'ka',
    sourceText,
    translatedText,
    filePath: 'Game.locres',
    assetType: 'locres',
    category: 'dialogue',
    status: 'translated',
    translationSource: 'manual',
    aiGenerated: false,
    bookmarked: false,
    tags: [],
    notes: '',
    validationWarnings: [],
    lastModified: new Date().toISOString(),
  });
  const entries: TranslationEntry[] = [
    makeEntry('e1', 'Hello world', '\u200B   '),
    makeEntry('e2', 'Press E', '<Bold>დააჭირეთ E'),
    makeEntry('e3', 'Door', 'კარი □'),
  ];

  const auditUnrep = auditSubtitlePipeline({ fonts: [subFont], userFonts: [userNoMtavruli], entries });
  assert.equal(auditUnrep.status, 'error');
  assert.equal(auditUnrep.unreplacedSubtitleFontCount, 1);
  assert.equal(auditUnrep.emptyOrInvisibleEntries, 1);
  assert.equal(auditUnrep.unbalancedRichTextEntries, 1);
  assert.equal(auditUnrep.unresolvedMaskEntries, 1);

  const auditNoMt = auditSubtitlePipeline({
    fonts: [{ ...subFont, replacementFontId: 'uf_nomt' }],
    userFonts: [userNoMtavruli],
    entries: [],
  });
  assert.equal(auditNoMt.status, 'warning');
  assert.deepEqual(auditNoMt.fontsMissingMtavruli, ['OldGeorgian']);
});

test('deriveUnicodeRangesFromTexts includes Georgian Mkhedruli, Mtavruli, and project extra symbols', () => {
  const ranges = deriveUnicodeRangesFromTexts(['გამარჯობა ᲐᲑᲒ — ₾ 100%']);
  assert.ok(ranges.some((r) => r.from === 0x10a0 && r.to === 0x10ff));
  assert.ok(ranges.some((r) => r.from === 0x1c90 && r.to === 0x1cbf));
  assert.ok(ranges.some((r) => 0x20be >= r.from && 0x20be <= r.to)); // Lari sign ₾
});

test('computeFontInventoryBreakdown and diagnoseFontRendering report accurate buildTotals', () => {
  const fonts: GameFontAsset[] = [
    makeFont({ id: 'a', assetCategory: 'game', replacementFontId: 'uf1', rebuildValidated: true, lastBuildStatus: 'validated' }),
    makeFont({ id: 'b', assetCategory: 'engine', format: 'ttf', storageKind: 'standalone_sfnt', internalPath: 'Engine/Content/Slate/Fonts/Roboto.ttf' }),
    makeFont({ id: 'c', format: 'composite', storageKind: 'composite_font', unrealClass: 'CompositeFont' }),
    makeFont({ id: 'd', isOfflineAtlas: true, storageKind: 'offline_atlas' }),
    makeFont({ id: 'e', noReplacementNeeded: true }),
    makeFont({ id: 'f', hasGeorgianGlyphs: true, georgianCoveragePct: 100 }),
  ];

  const bd = computeFontInventoryBreakdown(fonts);
  assert.equal(bd.total, 6);
  assert.equal(bd.gameFonts, 5);
  assert.equal(bd.engineFonts, 1);
  assert.equal(bd.compositeFont, 1);
  assert.equal(bd.offlineAtlas, 1);
  assert.equal(bd.alreadyGeorgian, 1);
  assert.equal(bd.assigned, 1);
  assert.equal(bd.validated, 1);
  assert.equal(bd.noReplacementNeeded, 1);

  const report = diagnoseFontRendering({
    fonts,
    userFonts: [makeUserFont()],
    replacements: [
      {
        gameFontId: 'a',
        gameFontName: 'Roboto',
        originalInternalPath: 'a.ufont',
        originalFormat: 'ufont',
        replacementFontId: 'uf1',
        replacementFontName: 'Noto Sans Georgian',
        replacementFormat: 'ttf',
        outputRelativePath: 'a.ufont',
        rebuiltMethod: 'ufont_sfnt_replace',
        status: 'validated',
        validated: true,
      },
      {
        gameFontId: 'c',
        gameFontName: 'Comp',
        originalInternalPath: 'c.uasset',
        originalFormat: 'composite',
        replacementFontId: 'uf1',
        replacementFontName: 'Noto Sans Georgian',
        replacementFormat: 'ttf',
        outputRelativePath: 'c.uasset',
        rebuiltMethod: 'skipped_unsupported',
        status: 'skipped',
        validated: false,
      },
    ],
  });
  assert.equal(report.buildTotals?.discovered, 6);
  assert.equal(report.buildTotals?.validated, 1);
  assert.equal(report.buildTotals?.skipped, 1);
  assert.equal(report.buildTotals?.failed, 0);

  const fullDiag = diagnoseFontInventory({ fonts, userFonts: [makeUserFont()], entries: [] });
  assert.equal(fullDiag.breakdown.total, 6);
  assert.ok(fullDiag.issues.some((i) => i.category === 'offline_atlas'));
});
