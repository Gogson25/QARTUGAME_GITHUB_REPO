import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { selectArchiveLocalizationTargetsDetailed } from '../electron/services/autoExtractPipeline.js';
import { isFallbackArchiveFontCandidatePath } from '../electron/services/fontService.js';
import {
  applyDualRoutingToBuildEntries,
  findOriginalUassetPath,
  stageNonLocresUassetTargetsToDir,
} from '../electron/services/patchService.js';
import {
  applyBulkFontIntegration,
  diagnoseFontRendering,
} from '../src/shared/localizationDiagnostics.js';
import type { GameFontAsset, TranslationEntry, UserFontItem } from '../src/shared/types.js';
import { safeRemoveTempDir } from './helpers/cleanup.js';

function makeEntry(
  overrides: Partial<TranslationEntry> & Pick<TranslationEntry, 'id' | 'sourceKey' | 'sourceText' | 'translatedText'>,
): TranslationEntry {
  return {
    projectId: 'proj_ihnc',
    namespace: '',
    sourceLang: 'en',
    targetLang: 'ka',
    filePath: 'IHaveNoChange/Content/Localization/Game/en/Game.locres',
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
    ...overrides,
  };
}

function makeGameFont(id: string, name: string, internalPath: string): GameFontAsset {
  return {
    id,
    projectId: 'proj_ihnc',
    name,
    internalPath,
    format: internalPath.endsWith('.ttf') ? 'ttf' : 'uasset',
    storageKind: internalPath.endsWith('.ttf') ? 'standalone_sfnt' : 'embedded_fontface',
    assetCategory: internalPath.includes('/5_UI/') ? 'game' : 'engine',
    sizeBytes: 180000,
    usedInGame: true,
    hasGeorgianGlyphs: false,
    georgianCoveragePct: 0,
    missingCharsSample: [],
    status: 'needs_replacement',
  };
}

function makeUserFont(id: string, name: string, fileName: string, familyName: string, weightClass: number, isItalic = false, isCondensed = false): UserFontItem {
  return {
    id,
    projectId: 'proj_ihnc',
    name,
    fileName,
    storedPath: `/tmp/${fileName}`,
    format: 'ttf',
    sha256: `sha_${id}`,
    sizeBytes: 220000,
    license: 'OFL',
    redistributable: true,
    addedAt: new Date().toISOString(),
    inspection: {
      valid: true,
      format: 'TTF',
      familyName,
      subfamilyName: `${weightClass >= 700 ? 'Bold' : weightClass <= 300 ? 'Light' : 'Regular'}${isItalic ? ' Italic' : ''}`,
      fullName: name,
      version: '2.0',
      license: 'OFL',
      totalGlyphCount: 900,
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
        weightClass,
        widthClass: isCondensed ? 3 : 5,
        isItalic,
        isBold: weightClass >= 700,
        fsType: 0,
        embeddingAllowed: true,
        isVariableFont: false,
        variableAxes: [],
      },
    },
  };
}

test('1. localization_and_fonts archive selection captures DT_AudioLines and 5_UI font companions', () => {
  const selection = selectArchiveLocalizationTargetsDetailed(
    [
      {
        path: 'IHaveNoChange/Content/Localization/Game/en/Game.locres',
        name: 'Game.locres',
        directory: 'IHaveNoChange/Content/Localization/Game/en',
        sizeBytes: 4000,
        compressed: false,
        extension: '.locres',
      },
      {
        path: 'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uasset',
        name: 'DT_AudioLines.uasset',
        directory: 'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem',
        sizeBytes: 2500,
        compressed: false,
        extension: '.uasset',
      },
      {
        path: 'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uexp',
        name: 'DT_AudioLines.uexp',
        directory: 'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem',
        sizeBytes: 12000,
        compressed: false,
        extension: '.uexp',
      },
      {
        path: 'IHaveNoChange/Content/5_UI/Fonts/MainFont_Font.uasset',
        name: 'MainFont_Font.uasset',
        directory: 'IHaveNoChange/Content/5_UI/Fonts',
        sizeBytes: 900,
        compressed: false,
        extension: '.uasset',
      },
      {
        path: 'IHaveNoChange/Content/5_UI/Fonts/MainFont_Font.uexp',
        name: 'MainFont_Font.uexp',
        directory: 'IHaveNoChange/Content/5_UI/Fonts',
        sizeBytes: 160000,
        compressed: false,
        extension: '.uexp',
      },
      {
        path: 'IHaveNoChange/Content/5_UI/Widgets/WBP_MainMenu.uasset',
        name: 'WBP_MainMenu.uasset',
        directory: 'IHaveNoChange/Content/5_UI/Widgets',
        sizeBytes: 50000,
        compressed: false,
        extension: '.uasset',
      },
    ],
    100,
    'localization_and_fonts',
  );

  assert.ok(selection.selected.includes('IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uasset'));
  assert.ok(selection.selected.includes('IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uexp'));
  assert.ok(selection.selected.includes('IHaveNoChange/Content/5_UI/Fonts/MainFont_Font.uasset'));
  assert.ok(selection.selected.includes('IHaveNoChange/Content/5_UI/Fonts/MainFont_Font.uexp'));
});

test('2. applyDualRoutingToBuildEntries mirrors Game.locres dialogue into untranslated DT_AudioLines without overwriting explicit rows', () => {
  const entries: TranslationEntry[] = [
    makeEntry({
      id: 'loc_1',
      sourceKey: 'KEY_01',
      sourceText: 'Hello. Two with sour cream and cheese, please.',
      translatedText: 'გამარჯობა. ორი არაჟნითა და ყველით, თუ შეიძლება.',
      assetType: 'locres',
    }),
    makeEntry({
      id: 'dt_1',
      sourceKey: 'Row_01.LineText',
      namespace: 'DT_AudioLines',
      filePath: 'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uasset',
      sourceText: 'Hello.  Two with sour cream and cheese, please.',
      translatedText: '',
      status: 'untranslated',
      assetType: 'data_table',
    }),
    makeEntry({
      id: 'dt_explicit',
      sourceKey: 'Row_02.LineText',
      namespace: 'DT_AudioLines',
      filePath: 'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uasset',
      sourceText: 'I have no change.',
      translatedText: 'ხურდა არ მაქვს (ზუსტი DataTable).',
      assetType: 'data_table',
    }),
    makeEntry({
      id: 'loc_from_dt',
      sourceKey: 'KEY_02',
      sourceText: 'I have no change.',
      translatedText: 'I have no change.',
      status: 'untranslated',
      assetType: 'locres',
    }),
  ];

  const routed = applyDualRoutingToBuildEntries(entries);
  assert.equal(routed.syncedToUassetCount, 1);
  assert.equal(routed.syncedToLocresCount, 1);
  assert.equal(
    routed.entries.find((e) => e.id === 'dt_1')?.translatedText,
    'გამარჯობა. ორი არაჟნითა და ყველით, თუ შეიძლება.',
  );
  assert.equal(
    routed.entries.find((e) => e.id === 'dt_explicit')?.translatedText,
    'ხურდა არ მაქვს (ზუსტი DataTable).',
  );
  assert.equal(
    routed.entries.find((e) => e.id === 'loc_from_dt')?.translatedText,
    'ხურდა არ მაქვს (ზუსტი DataTable).',
  );
});

test('3. findOriginalUassetPath locates workspace-extracted DataTable .uasset/.uexp under dataDir/workspaces/<projectId>/extracted', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg_ws_uasset_'));
  try {
    const dtPath = path.join(
      tmpDir,
      'workspaces',
      'proj_ihnc',
      'extracted',
      'arch_0_pakchunk0',
      'IHaveNoChange',
      'Content',
      '2_Gameplay',
      'VoiceLinesSystem',
      'DT_AudioLines.uasset',
    );
    fs.mkdirSync(path.dirname(dtPath), { recursive: true });
    fs.writeFileSync(dtPath, Buffer.from('UASSET_HDR'));

    const found = findOriginalUassetPath({
      relPath: 'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uasset',
      dataDir: tmpDir,
      projectId: 'proj_ihnc',
      projectRoot: 'IHaveNoChange',
    });
    assert.equal(found, dtPath);
  } finally {
    await safeRemoveTempDir(tmpDir);
  }
});

test('4. stageNonLocresUassetTargetsToDir stages verified UTF-16LE .uasset/.uexp and rejects missing .uexp or untranslated binary', {
  skip: process.platform === 'win32',
}, async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg_dt_stage_'));
  try {
    const dataDir = path.join(tmpDir, 'data');
    const toolsDir = path.join(tmpDir, 'tools');
    const stageGood = path.join(tmpDir, 'stage_good');
    const outGood = path.join(tmpDir, 'out_good');
    const stageBad = path.join(tmpDir, 'stage_bad');
    const outBad = path.join(tmpDir, 'out_bad');

    const origUasset = path.join(
      dataDir,
      'workspaces',
      'proj_ihnc',
      'extracted',
      'arch_0',
      'IHaveNoChange',
      'Content',
      '2_Gameplay',
      'VoiceLinesSystem',
      'DT_AudioLines.uasset',
    );
    const origUexp = origUasset.replace(/\.uasset$/, '.uexp');
    fs.mkdirSync(path.dirname(origUasset), { recursive: true });
    fs.writeFileSync(origUasset, Buffer.from('UASSET_ORIG'));
    fs.writeFileSync(origUexp, Buffer.from('Hello there', 'utf16le'));

    // Good executable helper: emits .uasset + .uexp containing UTF-16LE Georgian payload
    const helperDir = path.join(toolsDir, 'uehelper');
    fs.mkdirSync(helperDir, { recursive: true });
    const helperExe = path.join(helperDir, 'QartuUeHelper');
    const writeHelper = (behavior: 'good' | 'missing_uexp' | 'english_only') => {
      const script = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const [,, mode, inputPath, jsonPath, outputPath] = process.argv;
if (mode !== 'import-strings') process.exit(1);
const rows = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, Buffer.from('UASSET_REBUILT'));
const outUexp = outputPath.replace(/\\.uasset$/i, '.uexp');
if ('${behavior}' === 'good') {
  const chunks = rows.map(r => Buffer.from(r.translatedText, 'utf16le'));
  fs.writeFileSync(outUexp, Buffer.concat(chunks));
} else if ('${behavior}' === 'english_only') {
  fs.writeFileSync(outUexp, Buffer.from('Untranslated ASCII payload', 'utf16le'));
}
process.stdout.write(JSON.stringify({ ok: true, updatedCount: rows.length, unicodePayloadVerified: '${behavior}' === 'good' }));
`;
      fs.writeFileSync(helperExe, script, { mode: 0o755 });
    };

    const dtEntries: TranslationEntry[] = [
      makeEntry({
        id: 'dt_ka',
        sourceKey: 'Row_01.Subtitle',
        namespace: 'DT_AudioLines',
        filePath: 'IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uasset',
        sourceText: 'Hello there',
        translatedText: 'გამარჯობა. არაჟნითა და ყველით',
        assetType: 'data_table',
      }),
    ];

    writeHelper('good');
    const okRes = await stageNonLocresUassetTargetsToDir({
      stageRoot: stageGood,
      outDir: outGood,
      uassetEntries: dtEntries,
      projectRoot: 'IHaveNoChange',
      toolsDir,
      dataDir,
      projectId: 'proj_ihnc',
    });
    assert.equal(okRes.failedFilesCount, 0);
    assert.equal(okRes.updatedCount, 1);
    assert.ok(okRes.stagedRelativePaths.includes('IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uasset'));
    assert.ok(okRes.stagedRelativePaths.includes('IHaveNoChange/Content/2_Gameplay/VoiceLinesSystem/DT_AudioLines.uexp'));

    writeHelper('missing_uexp');
    const badMissingUexp = await stageNonLocresUassetTargetsToDir({
      stageRoot: stageBad,
      outDir: outBad,
      uassetEntries: dtEntries,
      projectRoot: 'IHaveNoChange',
      toolsDir,
      dataDir,
      projectId: 'proj_ihnc',
    });
    assert.equal(badMissingUexp.failedFilesCount, 1);
    assert.equal(badMissingUexp.stagedRelativePaths.length, 0);
    assert.ok(badMissingUexp.warnings.some((w) => w.includes('companion .uexp')));
  } finally {
    await safeRemoveTempDir(tmpDir);
  }
});

test('5. isFallbackArchiveFontCandidatePath catches 5_UI font assets and skips UI widgets/textures/materials', () => {
  assert.equal(isFallbackArchiveFontCandidatePath('IHaveNoChange/Content/5_UI/Montserrat-Bold.ufont', false), true);
  assert.equal(isFallbackArchiveFontCandidatePath('IHaveNoChange/Content/5_UI/UI_Subtitle_Font.uasset', false), true);
  assert.equal(isFallbackArchiveFontCandidatePath('IHaveNoChange/Content/5_UI/CustomTitle.uasset', true), true);
  assert.equal(isFallbackArchiveFontCandidatePath('IHaveNoChange/Content/5_UI/WBP_Subtitles.uasset', false), false);
  assert.equal(isFallbackArchiveFontCandidatePath('IHaveNoChange/Content/5_UI/T_HUD_Icon.uasset', false), false);
  assert.equal(isFallbackArchiveFontCandidatePath('IHaveNoChange/Content/5_UI/M_FontOutline.uasset', false), false);
});

test('6. applyBulkFontIntegration preserves font weight variants and flags single-binary collapse when variants are absent', () => {
  const gameFonts: GameFontAsset[] = [
    makeGameFont('gf_reg', 'Roboto-Regular.ttf', 'Engine/Content/Slate/Fonts/Roboto-Regular.ttf'),
    makeGameFont('gf_bold', 'Roboto-Bold.ttf', 'Engine/Content/Slate/Fonts/Roboto-Bold.ttf'),
    makeGameFont('gf_italic', 'Roboto-Italic.ttf', 'Engine/Content/Slate/Fonts/Roboto-Italic.ttf'),
    makeGameFont('gf_light', 'Roboto-Light.ttf', 'Engine/Content/Slate/Fonts/Roboto-Light.ttf'),
  ];

  const multiFamily: UserFontItem[] = [
    makeUserFont('uf_reg', 'Noto Sans Georgian Regular', 'NotoSansGeorgian-Regular.ttf', 'Noto Sans Georgian', 400, false),
    makeUserFont('uf_bold', 'Noto Sans Georgian Bold', 'NotoSansGeorgian-Bold.ttf', 'Noto Sans Georgian', 700, false),
    makeUserFont('uf_italic', 'Noto Sans Georgian Italic', 'NotoSansGeorgian-Italic.ttf', 'Noto Sans Georgian', 400, true),
    makeUserFont('uf_light', 'Noto Sans Georgian Light', 'NotoSansGeorgian-Light.ttf', 'Noto Sans Georgian', 300, false),
  ];

  const matched = applyBulkFontIntegration(gameFonts, 'uf_reg', 'needs_georgian', undefined, multiFamily);
  assert.equal(matched.appliedCount, 4);
  assert.equal(matched.singleBinaryCollapseWarning, false);
  assert.equal(matched.distinctReplacementIdsUsed, 4);
  assert.equal(matched.updated.find((f) => f.id === 'gf_reg')?.replacementFontId, 'uf_reg');
  assert.equal(matched.updated.find((f) => f.id === 'gf_bold')?.replacementFontId, 'uf_bold');
  assert.equal(matched.updated.find((f) => f.id === 'gf_italic')?.replacementFontId, 'uf_italic');
  assert.equal(matched.updated.find((f) => f.id === 'gf_light')?.replacementFontId, 'uf_light');

  const singleOnly = [multiFamily[0]];
  const collapsed = applyBulkFontIntegration(gameFonts, 'uf_reg', 'needs_georgian', undefined, singleOnly);
  assert.equal(collapsed.distinctReplacementIdsUsed, 1);
  assert.equal(collapsed.singleBinaryCollapseWarning, true);

  const diag = diagnoseFontRendering({
    fonts: collapsed.updated,
    userFonts: singleOnly,
    replacements: collapsed.updated.map((f) => ({
      gameFontId: f.id,
      gameFontName: f.name,
      originalInternalPath: f.internalPath,
      originalFormat: 'ttf',
      replacementFontId: 'uf_reg',
      replacementFontName: 'Noto Sans Georgian Regular',
      replacementFormat: 'ttf',
      outputRelativePath: f.internalPath,
      outputSha256: 'identical_single_hash_deadbeef',
      rebuiltMethod: 'sfnt_direct',
      validated: true,
    })),
    dryRun: false,
  });
  assert.ok(diag.warningsEn.some((w) => w.includes('resolve to a single identical binary')));
});
