import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  findUnresolvedMaskPlaceholders,
  hasUnbalancedRichTextTags,
  isInvisibleOnlyText,
  protectTokens,
  restoreTokens,
  validateTokenPreservation,
} from '../src/shared/tokenProtector.js';
import { ueCityHash64Utf16Uint32 } from '../src/shared/parsers/cityHash64.js';
import {
  mergeTranslationsIntoSourceLocres,
  parseLocres,
  verifyLocresRoundTrip,
  writeLocresOptimizedV3,
} from '../src/shared/parsers/locresParser.js';
import {
  compilePatchPayloadBytes,
  prepareTestBuildEntries,
  validateCompiledBuildOutput,
} from '../src/shared/testBuildEngine.js';
import {
  computeFontCompatibility,
  detectLocalizationTargetsFromEntries,
  diagnoseFontRendering,
  diagnoseLocalizationActivation,
  partitionEntriesByBuildTarget,
} from '../src/shared/localizationDiagnostics.js';
import { selectArchiveLocalizationTargetsDetailed } from '../electron/services/autoExtractPipeline.js';
import { findSfntOffsetNode } from '../electron/services/fontService.js';
import { createTestBuildToDisk } from '../electron/services/patchService.js';
import type { GameFontAsset, TranslationEntry, UserFontItem } from '../src/shared/types.js';
import { safeRemoveTempDir } from './helpers/cleanup.js';

function makeEntry(overrides: Partial<TranslationEntry> & Pick<TranslationEntry, 'id' | 'sourceKey' | 'sourceText' | 'translatedText'>): TranslationEntry {
  return {
    projectId: 'proj_sub_test',
    namespace: '',
    sourceLang: 'en',
    targetLang: 'ka',
    filePath: 'IHaveNoChange/Content/Localization/Game/en/Game.locres',
    assetType: 'locres',
    category: 'subtitle',
    status: 'translated',
    translationSource: 'manual',
    aiGenerated: false,
    bookmarked: false,
    tags: [],
    notes: '',
    validationWarnings: [],
    lastModified: new Date().toISOString(),
    ...overrides,
  };
}

test('1. tokenProtector detects leaked mask placeholders, unbalanced UE RichText tags, and invisible-only text', () => {
  assert.deepEqual(findUnresolvedMaskPlaceholders('გამარჯობა ⟦QG_0⟧ და ⟦QG_12⟧'), ['⟦QG_0⟧', '⟦QG_12⟧']);
  assert.deepEqual(findUnresolvedMaskPlaceholders('გამარჯობა {PlayerName}'), []);

  assert.equal(isInvisibleOnlyText(''), true);
  assert.equal(isInvisibleOnlyText('   \t\r\n  '), true);
  assert.equal(isInvisibleOnlyText('\u200B\uFEFF\u00A0'), true);
  assert.equal(isInvisibleOnlyText('ა'), false);

  // Balanced UE Slate shorthand, nested, self-closing, void tags, and plain math comparisons
  assert.equal(hasUnbalancedRichTextTags('<Bold>მნიშვნელოვანი</> ტექსტი'), false);
  assert.equal(hasUnbalancedRichTextTags('<color=gold><Bold>სუბტიტრი</></>'), false);
  assert.equal(hasUnbalancedRichTextTags('<img id="Key_E"/> დააჭირე'), false);
  assert.equal(hasUnbalancedRichTextTags('ხაზი 1<br>ხაზი 2'), false);
  assert.equal(hasUnbalancedRichTextTags('HP < 50 და STAMINA > 10'), false);

  // Broken/unbalanced markup that causes UE URichTextBlock to render empty text
  assert.equal(hasUnbalancedRichTextTags('<Bold>მნიშვნელოვანი ტექსტი'), true);
  assert.equal(hasUnbalancedRichTextTags('ტექსტი</>'), true);
  assert.equal(hasUnbalancedRichTextTags('<color=red>შეცდომა</Bold>'), true);

  // Full protect -> translate -> restore round-trip on Georgian subtitle with markup + vars + newlines
  const source = '<Bold>{Speaker}:</>\r\n"I have no change — HP < 50!" <img id="coin"/>';
  const protectedRes = protectTokens(source);
  const translatedMasked = protectedRes.maskedText.replace('I have no change — HP < 50!', 'ხურდა არ მაქვს — HP < 50!');
  const restored = restoreTokens(translatedMasked, protectedRes.tokens);
  assert.equal(restored.missingTokens.length, 0);
  assert.equal(restored.extraTokens.length, 0);
  assert.equal(validateTokenPreservation(source, restored.restoredText).valid, true);

  // Leaked placeholder and invisible-only override fail validation
  const leakedVal = validateTokenPreservation('Hello {Name}', 'გამარჯობა ⟦QG_0⟧');
  assert.equal(leakedVal.valid, false);
  assert.ok(leakedVal.issues.some((i) => i.messageEn.includes('Unresolved internal token placeholder')));
  assert.equal(validateTokenPreservation('Hello', '\u200B\uFEFF').valid, false);
});

test('2. CityHash64 UTF-16LE helper is deterministic across length buckets and matches verified UE5 key', () => {
  const verified = ueCityHash64Utf16Uint32('AFA121544FA6E0C661913CAC2728AB97');
  assert.equal(verified, 0xb9142995);
  assert.equal(ueCityHash64Utf16Uint32(''), 0);

  const lengths = [1, 4, 8, 16, 20, 32, 40, 64, 100];
  const seen = new Set<number>();
  for (const len of lengths) {
    const key = 'A'.repeat(len - 1) + String(len % 10);
    const h1 = ueCityHash64Utf16Uint32(key);
    const h2 = ueCityHash64Utf16Uint32(key);
    assert.equal(h1, h2, `hash must be deterministic for length ${len}`);
    assert.ok(h1 >= 0 && h1 <= 0xffffffff, `hash must fit uint32 for length ${len}`);
    seen.add(h1);
  }
  assert.equal(seen.size, lengths.length);
});

test('3. .locres v3 round-trip preserves Georgian subtitles and flags leaked placeholders, broken markup, and invisible text', () => {
  const longKey = 'SUBTITLE_DIALOGUE_ACT01_SCENE04_CASHIER_LINE_VERY_LONG_KEY_OVER_64_BYTES_012345';
  const expected = [
    {
      namespace: '',
      key: longKey,
      sourceStringHash: 0,
      sourceText: '<Bold>Cashier:</> Sorry,\r\nI have no change (0.50).',
      value: '<Bold>მოლარე:</> ბოდიში,\r\nხურდა არ მაქვს — ᲐᲑᲒ (0.50).',
    },
    {
      namespace: 'Subtitles',
      key: 'LEAKED',
      sourceStringHash: 0,
      sourceText: 'Hello {Name}',
      value: 'გამარჯობა ⟦QG_0⟧',
    },
    {
      namespace: 'Subtitles',
      key: 'BROKEN_TAG',
      sourceStringHash: 0,
      sourceText: '<Bold>Wait</>',
      value: '<Bold>მოიცადე',
    },
    {
      namespace: 'Subtitles',
      key: 'INVISIBLE',
      sourceStringHash: 0,
      sourceText: 'Stop!',
      value: '\u200B\uFEFF',
    },
  ];

  const bytes = writeLocresOptimizedV3(expected);
  const parsed = parseLocres(bytes);
  assert.equal(parsed.version, 3);
  assert.equal(parsed.entries.length, 4);
  assert.equal(parsed.entries.find((e) => e.key === longKey)?.value, expected[0].value);

  const rt = verifyLocresRoundTrip(bytes, expected);
  assert.equal(rt.ok, true);
  assert.equal(rt.unresolvedPlaceholderCount, 1);
  assert.equal(rt.unbalancedMarkupCount, 1);
  assert.equal(rt.invisibleOnlyCount, 1);

  const check = validateCompiledBuildOutput('locres', bytes, expected.length);
  assert.equal(check.valid, true);
  assert.ok(check.warnings.some((w) => w.includes('unresolved token placeholder')));
  assert.ok(check.warnings.some((w) => w.includes('unbalanced RichText markup')));
  assert.ok(check.warnings.some((w) => w.includes('empty or invisible-only')));
});

test('4. mergeTranslationsIntoSourceLocres reports unmatched keys and rejects invisible overrides while preserving menu keys', () => {
  const originalEn = writeLocresOptimizedV3([
    { namespace: '', key: 'MENU_PLAY', sourceStringHash: 0x11111111, sourceText: 'Play', value: 'Play' },
    { namespace: '', key: 'SUB_01', sourceStringHash: 0x22222222, sourceText: 'Hello!', value: 'Hello!' },
  ]);

  const merged = mergeTranslationsIntoSourceLocres(originalEn, [
    { namespace: '', key: 'MENU_PLAY', sourceStringHash: 0, sourceText: 'Play', value: 'თამაში' },
    { namespace: '', key: 'SUB_01', sourceStringHash: 0, sourceText: 'Hello!', value: '\u200B  ' },
    { namespace: 'DT_AudioLines', key: 'Row_1.SubtitleText', sourceStringHash: 0, sourceText: 'Line 1', value: 'ხაზი 1' },
  ]);

  assert.equal(merged.matchedCount, 1);
  assert.equal(merged.skippedInvisibleCount, 1);
  assert.equal(merged.unmatchedCount, 1);
  assert.deepEqual(merged.unmatchedKeys, ['DT_AudioLines::Row_1.SubtitleText']);
  assert.equal(merged.entries.find((e) => e.key === 'MENU_PLAY')?.value, 'თამაში');
  assert.equal(merged.entries.find((e) => e.key === 'SUB_01')?.value, 'Hello!');
});

test('5. prepareTestBuildEntries and compilePatchPayloadBytes guard against leaked tokens and invisible strings', () => {
  const entries: TranslationEntry[] = [
    makeEntry({ id: 'e1', sourceKey: 'SUB_OK', sourceText: 'Hello ', translatedText: 'გამარჯობა ' }),
    makeEntry({ id: 'e2', sourceKey: 'SUB_LEAK', sourceText: 'Hi {User}', translatedText: 'გამარჯობა ⟦QG_0⟧' }),
    makeEntry({ id: 'e3', sourceKey: 'SUB_ZWSP', sourceText: 'Bye', translatedText: '\u200B\uFEFF' }),
  ];

  const plan = prepareTestBuildEntries(entries, { includeAiDrafts: true, includeNeedsReview: true });
  assert.equal(plan.includedCount, 1);
  assert.equal(plan.compiledEntries.find((e) => e.sourceKey === 'SUB_OK')?.translatedText, 'გამარჯობა ');
  assert.equal(plan.compiledEntries.find((e) => e.sourceKey === 'SUB_LEAK')?.translatedText, 'Hi {User}');
  assert.equal(plan.compiledEntries.find((e) => e.sourceKey === 'SUB_ZWSP')?.translatedText, 'Bye');
  assert.ok(plan.warnings.some((w) => w.includes('⟦QG_N⟧')));
  assert.ok(plan.warnings.some((w) => w.includes('whitespace/zero-width-only')));

  const compiled = compilePatchPayloadBytes(plan.compiledEntries, 'locres', 'ka');
  const reparsed = parseLocres(compiled.bytes);
  // Intentional trailing space preserved when string is visible
  assert.equal(reparsed.entries.find((e) => e.key === 'SUB_OK')?.value, 'გამარჯობა ');
});

test('6. partitionEntriesByBuildTarget and detectLocalizationTargetsFromEntries isolate DataTable and SRT/VTT from Game.locres', () => {
  const entries: TranslationEntry[] = [
    makeEntry({ id: 'l1', sourceKey: 'MENU_START', sourceText: 'Start', translatedText: 'დაწყება', assetType: 'locres', category: 'ui' }),
    makeEntry({
      id: 'd1',
      sourceKey: 'Line01.Text',
      namespace: 'DT_AudioLines',
      filePath: 'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uasset',
      sourceText: 'I have no change.',
      translatedText: 'ხურდა არ მაქვს.',
      assetType: 'data_table',
      category: 'dialogue',
    }),
    makeEntry({
      id: 's1',
      sourceKey: 'SUB_1',
      namespace: 'intro.srt',
      filePath: 'IHaveNoChange/Content/Movies/intro.srt',
      sourceText: 'Welcome.',
      translatedText: 'მოგესალმებით.',
      assetType: 'subtitle',
      category: 'subtitle',
      contextNote: '00:00:01,000 --> 00:00:03,000',
    }),
  ];

  const partitioned = partitionEntriesByBuildTarget(entries);
  assert.equal(partitioned.locresEntries.length, 1);
  assert.equal(partitioned.uassetEntries.length, 1);
  assert.equal(partitioned.subtitleFileEntries.length, 1);

  const targets = detectLocalizationTargetsFromEntries(entries, 'IHaveNoChange', 'en');
  assert.equal(targets.length, 1);
  assert.equal(targets[0].entries.length, 1);
  assert.equal(targets[0].entries[0].sourceKey, 'MENU_START');
});

test('7. diagnoseFontRendering flags unreplaced subtitle/dialogue fonts and variable fvar replacement fonts', () => {
  const subFont: GameFontAsset = {
    id: 'gf_sub',
    projectId: 'p1',
    name: 'PTSans-Regular',
    internalPath: 'IHaveNoChange/Content/5_UI/PTSans-Regular.ufont',
    format: 'ufont',
    sizeBytes: 120000,
    usedInGame: true,
    hasGeorgianGlyphs: false,
    georgianCoveragePct: 0,
    missingCharsSample: [],
    status: 'needs_replacement',
    storageKind: 'ufont_container',
    referencedCategories: ['subtitle', 'dialogue'],
  };
  const menuFont: GameFontAsset = {
    id: 'gf_menu',
    projectId: 'p1',
    name: 'Bahnschrift',
    internalPath: 'IHaveNoChange/Content/5_UI/Bahnschrift.ufont',
    format: 'ufont',
    sizeBytes: 150000,
    usedInGame: true,
    hasGeorgianGlyphs: false,
    georgianCoveragePct: 0,
    missingCharsSample: [],
    status: 'assigned',
    storageKind: 'ufont_container',
    replacementFontId: 'uf_var',
    referencedCategories: ['menu'],
  };
  const variableUserFont: UserFontItem = {
    id: 'uf_var',
    projectId: 'p1',
    name: 'NotoSansGeorgian-Variable.ttf',
    fileName: 'NotoSansGeorgian-Variable.ttf',
    storedPath: '/tmp/NotoSansGeorgian-Variable.ttf',
    format: 'ttf',
    sha256: 'abc',
    sizeBytes: 80000,
    license: 'OFL',
    redistributable: true,
    addedAt: new Date().toISOString(),
    inspection: {
      valid: true,
      format: 'TTF',
      familyName: 'Noto Sans Georgian',
      subfamilyName: 'Regular',
      fullName: 'Noto Sans Georgian',
      version: '2.0',
      license: 'OFL',
      totalGlyphCount: 500,
      ranges: [],
      mkhedruliComplete: true,
      mtavruliComplete: true,
      overallGeorgianPct: 100,
      projectMissingChars: [],
      metrics: {
        unitsPerEm: 1000,
        ascent: 800,
        descent: -200,
        lineGap: 0,
        lineHeightNormalized: 1.0,
        ascentNormalized: 0.8,
        descentNormalized: -0.2,
        avgAdvanceWidthNormalized: 0.5,
        weightClass: 400,
        widthClass: 5,
        isItalic: false,
        isBold: false,
        fsType: 0,
        embeddingAllowed: true,
        isVariableFont: true,
        variableAxes: ['wght'],
      },
    },
  };

  const report = diagnoseFontRendering({ fonts: [subFont, menuFont], userFonts: [variableUserFont] });
  assert.ok(report.warningsEn.some((w) => w.includes('subtitle/dialogue font(s) (PTSans-Regular)')));
  assert.ok(report.warningsEn.some((w) => w.includes('fvar table')));
});

test('8. archive target selection and QartuUeHelper source include DT_AudioLines/voiceline assets and drop fake FontFace success', () => {
  const selection = selectArchiveLocalizationTargetsDetailed(
    [
      {
        path: 'IHaveNoChange/Content/Localization/Game/en/Game.locres',
        name: 'Game.locres',
        directory: 'IHaveNoChange/Content/Localization/Game/en',
        sizeBytes: 100,
        compressed: false,
        extension: '.locres',
      },
      {
        path: 'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uasset',
        name: 'DT_AudioLines.uasset',
        directory: 'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem',
        sizeBytes: 200,
        compressed: false,
        extension: '.uasset',
      },
      {
        path: 'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uexp',
        name: 'DT_AudioLines.uexp',
        directory: 'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem',
        sizeBytes: 500,
        compressed: false,
        extension: '.uexp',
      },
    ],
    50,
    'full_advanced',
  );
  assert.ok(selection.selected.includes('IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uasset'));
  assert.ok(selection.selected.includes('IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uexp'));

  const cs = fs.readFileSync(path.resolve('tools/QartuUeHelper/Program.cs'), 'utf-8');
  assert.ok(cs.includes('p.Contains("voiceline")'));
  assert.ok(cs.includes('p.Contains("datatable")'));
  assert.ok(cs.includes('p.Contains("dt_")'));
  assert.ok(cs.includes('TextHistoryType.StringTableEntry'));
  assert.ok(cs.includes('method = "uasset_fontface_rebuild"'));
  assert.ok(cs.includes('TryLoadUAsset(outputPath)'));
  assert.ok(cs.includes('ExtractSfntFromRawBytes(verifyBuf, outUexp)'));
});

test('9. createTestBuildToDisk warns honestly when DataTable subtitle assets are unextracted', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg_sub_test_'));
  try {
    const entries: TranslationEntry[] = [
      makeEntry({
        id: 'm1',
        sourceKey: 'MENU_PLAY',
        sourceText: 'Play',
        translatedText: 'თამაში',
        assetType: 'locres',
        category: 'ui',
      }),
      makeEntry({
        id: 'dt1',
        sourceKey: 'Line_001.SubtitleText',
        namespace: 'DT_AudioLines',
        filePath: 'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uasset',
        sourceText: 'Here is your change.',
        translatedText: 'აი თქვენი ხურდა.',
        assetType: 'data_table',
        category: 'subtitle',
      }),
    ];

    const res = await createTestBuildToDisk({
      projectId: 'proj_sub',
      projectName: 'I Have No Change',
      testBuildsRoot: tmpDir,
      toolsDir: tmpDir,
      entries,
      config: {
        projectId: 'proj_sub',
        format: 'locres',
        includeAiDrafts: true,
        includeNeedsReview: true,
        workflowStage: 'translate',
      },
      targetLang: 'ka',
      existingBuildsCount: 0,
    });

    assert.equal(res.validationPassed, true);
    assert.ok(
      res.warnings.some((w) => w.includes('DataTable/StringTable/UAsset')),
      'loose .locres test build must warn when DataTable subtitle assets are present',
    );
    const outBytes = fs.readFileSync(res.outputPath);
    const reparsed = parseLocres(outBytes);
    assert.equal(reparsed.entries.length, 2);
  } finally {
    await safeRemoveTempDir(tmpDir);
  }
});

test('10. QartuUeHelper retains standalone .ufont files when parent .uasset fails to load or lacks FontFace exports', () => {
  const cs = fs.readFileSync(path.resolve('tools/QartuUeHelper/Program.cs'), 'utf-8');
  assert.ok(!cs.includes('pairedUfonts.Contains(kv.Key)'), 'must not unconditionally skip paired .ufont entries');
  assert.ok(cs.includes('pairedUfontToParent.TryGetValue(kv.Key, out var parentUassetPath)'));
  assert.ok(cs.includes('fontAssets.TryGetValue(parentUassetPath, out var parentDto)'));
  assert.ok(cs.includes('retaining standalone .ufont payload.'));
});

test('11. computeFontCompatibility keeps .ufont containers replaceable even with legacy unsupported status', () => {
  const legacyUfont: GameFontAsset = {
    id: 'gf_legacy_ufont',
    projectId: 'p1',
    name: 'PTSans-Regular.ufont',
    internalPath: 'IHaveNoChange/Content/5_UI/PTSans-Regular.ufont',
    format: 'ufont',
    storageKind: 'ufont_container',
    sizeBytes: 120000,
    usedInGame: true,
    hasGeorgianGlyphs: false,
    georgianCoveragePct: 0,
    missingCharsSample: [],
    status: 'unsupported',
    extractionState: 'partial',
  };
  assert.equal(computeFontCompatibility(legacyUfont), 'manual_inspection');

  const offlineAtlas: GameFontAsset = {
    ...legacyUfont,
    id: 'gf_offline',
    storageKind: 'offline_atlas',
    isOfflineAtlas: true,
  };
  assert.equal(computeFontCompatibility(offlineAtlas), 'unsupported');
});

test('12. diagnoseFontRendering flags Slate-only font scans/PAKs, missing Mtavruli, and missing project chars honestly', () => {
  const slateFont: GameFontAsset = {
    id: 'gf_slate_1',
    projectId: 'p1',
    name: 'Roboto-Regular.ttf',
    internalPath: 'Engine/Content/Slate/Fonts/Roboto-Regular.ttf',
    format: 'ttf',
    storageKind: 'standalone_sfnt',
    assetCategory: 'engine',
    sizeBytes: 160000,
    usedInGame: false,
    hasGeorgianGlyphs: false,
    georgianCoveragePct: 0,
    missingCharsSample: [],
    status: 'assigned',
    replacementFontId: 'uf_dejavu',
    rebuildValidated: true,
  };
  const dejavuFont: UserFontItem = {
    id: 'uf_dejavu',
    projectId: 'p1',
    name: 'DejaVu Sans Condensed Bold',
    fileName: 'DejaVuSansCondensed-Bold.ttf',
    storedPath: '/tmp/DejaVuSansCondensed-Bold.ttf',
    format: 'ttf',
    sha256: 'def',
    sizeBytes: 600000,
    license: 'DejaVu',
    redistributable: true,
    addedAt: new Date().toISOString(),
    inspection: {
      valid: true,
      format: 'TTF',
      familyName: 'DejaVu Sans',
      subfamilyName: 'Condensed Bold',
      fullName: 'DejaVu Sans Condensed Bold',
      version: '2.37',
      license: 'DejaVu',
      totalGlyphCount: 2500,
      ranges: [],
      mkhedruliComplete: true,
      mtavruliComplete: false,
      overallGeorgianPct: 50,
      projectMissingChars: ['Დ', 'Ზ'],
      metrics: {
        unitsPerEm: 2048,
        ascent: 1901,
        descent: -483,
        lineGap: 0,
        lineHeightNormalized: 1.16,
        ascentNormalized: 0.92,
        descentNormalized: -0.24,
        avgAdvanceWidthNormalized: 0.52,
        weightClass: 700,
        widthClass: 3,
        isItalic: false,
        isBold: true,
        fsType: 0,
        embeddingAllowed: true,
        isVariableFont: false,
        variableAxes: [],
      },
    },
  };

  const report = diagnoseFontRendering({
    fonts: [slateFont],
    userFonts: [dejavuFont],
    replacements: [
      {
        gameFontId: slateFont.id,
        gameFontName: slateFont.name,
        originalInternalPath: slateFont.internalPath,
        originalFormat: 'ttf',
        replacementFontId: dejavuFont.id,
        replacementFontName: dejavuFont.name,
        replacementFormat: 'ttf',
        outputRelativePath: slateFont.internalPath,
        rebuiltMethod: 'sfnt_direct',
        validated: true,
      },
    ],
    pakVerification: {
      reopened: true,
      pakPath: '/tmp/test_P.pak',
      mountPoint: '../../../',
      pakVersion: 'V11',
      entryCount: 2,
      locresPaths: ['IHaveNoChange/Content/Localization/Game/en/Game.locres'],
      fontPaths: ['Engine/Content/Slate/Fonts/Roboto-Regular.ttf'],
      duplicatePaths: [],
      unexpectedRoots: [],
      missingExpectedPaths: [],
    },
    dryRun: false,
  });

  assert.equal(report.status, 'partial');
  assert.ok(report.warningsEn.some((w) => w.includes('Only Engine/Content/Slate/Fonts/*.ttf')));
  assert.ok(report.warningsEn.some((w) => w.includes('Mtavruli uppercase (U+1C90–U+1CBF)')));
  assert.ok(report.warningsEn.some((w) => w.includes('Დ Ზ')));
  assert.equal(report.fontVerificationStages?.find((s) => s.id === 'georgian_coverage')?.status, 'warning');
  assert.equal(report.fontVerificationStages?.find((s) => s.id === 'project_chars')?.status, 'warning');
  assert.equal(report.fontVerificationStages?.find((s) => s.id === 'references_mapped')?.status, 'warning');
  assert.equal(report.fontVerificationStages?.find((s) => s.id === 'archive_verified')?.status, 'warning');
});

test('13. findSfntOffsetNode locates embedded TTF inside .ufont wrapper and activation report warns on single culture without .locmeta', () => {
  // 24-byte Unreal bulk header + valid TTF SFNT signature with numTables=8 + table directory space
  const wrapper = Buffer.alloc(24 + 12 + 8 * 16 + 32);
  wrapper.writeUInt32BE(0x00010000, 24);
  wrapper.writeUInt16BE(8, 28);
  assert.equal(findSfntOffsetNode(wrapper), 24);
  assert.equal(findSfntOffsetNode(Buffer.alloc(16)), -1);

  const act = diagnoseLocalizationActivation({
    targetCulture: 'ka',
    locresBytesWritten: 4096,
    locresEntriesWritten: 1018,
    georgianEntriesCount: 1001,
    hasLocmeta: false,
    projectRootPrefix: 'IHaveNoChange',
    localizationTargetName: 'Game',
    stagedLocresPaths: ['IHaveNoChange/Content/Localization/Game/en/Game.locres'],
    cultureActivationStrategy: 'override_all',
    overrideCulture: 'en',
    roundTripValidated: true,
  });
  assert.ok(act.issuesEn.some((msg) => msg.includes('Only 1 culture (en) was staged without .locmeta')));
  assert.ok(act.issuesKa.some((msg) => msg.includes('მხოლოდ 1 კულტურა (en)')));
});
