import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  evaluateDataTableValidation,
  stageLocalizationTargetsToDir,
} from '../electron/services/patchService.js';
import type { TranslationEntry } from '../src/shared/types.js';
import { safeRemoveTempDir } from './helpers/cleanup.js';

function makeEntry(
  overrides: Partial<TranslationEntry> & Pick<TranslationEntry, 'id' | 'sourceKey' | 'sourceText' | 'translatedText'>,
): TranslationEntry {
  return {
    projectId: 'proj_bp_only',
    namespace: 'UI',
    sourceLang: 'en',
    targetLang: 'ka',
    filePath: 'SampleBP/Content/Blueprints/UI/MainMenu.uasset',
    assetType: 'uasset',
    sourceKind: 'ftext',
    category: 'ui',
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

test('evaluateDataTableValidation handles clean, partial, and blocked UAsset rebuild outcomes', () => {
  // No translated UAssets -> always passes
  assert.deepEqual(
    evaluateDataTableValidation({
      translatedUassetCount: 0,
      stagedLocEntriesWritten: 0,
      primaryLocresValid: false,
      updatedCount: 0,
      failedFilesCount: 0,
      expectedFilesCount: 0,
      pakReopened: true,
      dataTableInPakCount: 0,
      missingUassetInPakCount: 0,
    }),
    { passed: true },
  );

  // .locres-primary game with untouched UAsset fallback -> passes
  assert.deepEqual(
    evaluateDataTableValidation({
      translatedUassetCount: 12,
      stagedLocEntriesWritten: 1000,
      primaryLocresValid: true,
      updatedCount: 0,
      failedFilesCount: 0,
      expectedFilesCount: 2,
      pakReopened: true,
      dataTableInPakCount: 0,
      missingUassetInPakCount: 0,
    }),
    { passed: true },
  );

  // Blueprint-only game with 0 rebuilt UAssets -> strictly blocked even if primaryLocresValid is true
  assert.equal(
    evaluateDataTableValidation({
      translatedUassetCount: 469,
      stagedLocEntriesWritten: 0,
      primaryLocresValid: true,
      updatedCount: 0,
      failedFilesCount: 90,
      expectedFilesCount: 90,
      pakReopened: true,
      dataTableInPakCount: 0,
      missingUassetInPakCount: 0,
    }).passed,
    false,
  );

  // Missing packed DataTable/UAsset files in reopened PAK -> strictly blocked
  assert.equal(
    evaluateDataTableValidation({
      translatedUassetCount: 469,
      stagedLocEntriesWritten: 0,
      primaryLocresValid: true,
      updatedCount: 440,
      failedFilesCount: 0,
      expectedFilesCount: 90,
      pakReopened: true,
      dataTableInPakCount: 0,
      missingUassetInPakCount: 0,
    }).passed,
    false,
  );
  assert.equal(
    evaluateDataTableValidation({
      translatedUassetCount: 469,
      stagedLocEntriesWritten: 0,
      primaryLocresValid: true,
      updatedCount: 440,
      failedFilesCount: 0,
      expectedFilesCount: 90,
      pakReopened: true,
      dataTableInPakCount: 176,
      missingUassetInPakCount: 2,
    }).passed,
    false,
  );

  // Marie's Room partial rebuild (88/90 files = 97.8%, 440/469 strings) -> passes with clear warning
  const partialRes = evaluateDataTableValidation({
    translatedUassetCount: 469,
    stagedLocEntriesWritten: 0,
    primaryLocresValid: true,
    updatedCount: 440,
    failedFilesCount: 2,
    expectedFilesCount: 90,
    pakReopened: true,
    dataTableInPakCount: 176,
    missingUassetInPakCount: 0,
  });
  assert.equal(partialRes.passed, true);
  assert.ok(partialRes.partialWarning?.includes('88/90'));
  assert.ok(partialRes.partialWarning?.includes('2 skipped asset(s)'));

  // Catastrophic failure (60/90 files = 66.7% < 80%) -> strictly blocked
  assert.equal(
    evaluateDataTableValidation({
      translatedUassetCount: 469,
      stagedLocEntriesWritten: 0,
      primaryLocresValid: true,
      updatedCount: 280,
      failedFilesCount: 30,
      expectedFilesCount: 90,
      pakReopened: true,
      dataTableInPakCount: 120,
      missingUassetInPakCount: 0,
    }).passed,
    false,
  );

  // Clean 0-failure build -> passes without partialWarning
  const cleanRes = evaluateDataTableValidation({
    translatedUassetCount: 469,
    stagedLocEntriesWritten: 0,
    primaryLocresValid: true,
    updatedCount: 469,
    failedFilesCount: 0,
    expectedFilesCount: 90,
    pakReopened: true,
    dataTableInPakCount: 180,
    missingUassetInPakCount: 0,
  });
  assert.deepEqual(cleanRes, { passed: true });
});

test('stageLocalizationTargetsToDir skips fake empty Game.locres for Blueprint-only games and still blocks empty builds', () => {
  const stageBp = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-bp-stage-'));
  const stageEmpty = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-empty-stage-'));
  try {
    const bpEntries: TranslationEntry[] = [
      makeEntry({
        id: 'bp_1',
        sourceKey: 'BtnPlay.Text::KEY1',
        sourceText: 'Start Game',
        translatedText: 'თამაშის დაწყება',
      }),
      makeEntry({
        id: 'bp_2',
        sourceKey: 'BtnExit.Text::KEY2',
        sourceText: 'Quit',
        translatedText: 'გასვლა',
      }),
    ];

    const bpResult = stageLocalizationTargetsToDir({
      stageRoot: stageBp,
      entries: bpEntries,
      fonts: [],
      targetLang: 'ka',
      strategy: 'override_all',
      overrideCulture: 'en',
    });

    assert.equal(bpResult.primaryLocresValid, true);
    assert.equal(bpResult.stagedRelativePaths.length, 0);
    assert.equal(bpResult.totalBytesWritten, 0);
    assert.ok(
      bpResult.warnings.some((w) => w.includes('Blueprint/DataTable/UAsset localization entry/entries')),
    );
    assert.equal(fs.existsSync(path.join(stageBp, 'SampleBP/Content/Localization/Game/en/Game.locres')), false);

    // Project with zero .locres entries and zero translated UAsset entries must still fail
    const emptyResult = stageLocalizationTargetsToDir({
      stageRoot: stageEmpty,
      entries: [
        makeEntry({
          id: 'bp_untranslated',
          sourceKey: 'Untranslated::KEY3',
          sourceText: 'Untranslated label',
          translatedText: 'Untranslated label',
          status: 'untranslated',
        }),
      ],
      fonts: [],
      targetLang: 'ka',
      strategy: 'override_all',
      overrideCulture: 'en',
    });

    assert.equal(emptyResult.primaryLocresValid, false);
    assert.equal(emptyResult.stagedRelativePaths.length, 1);
  } finally {
    safeRemoveTempDir(stageBp);
    safeRemoveTempDir(stageEmpty);
  }
});
