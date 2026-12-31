import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { QartuDatabase } from '../electron/services/database.js';
import { GeminiCredentialStore } from '../electron/services/credentialStore.js';
import { runFullSystemDiagnostics } from '../electron/services/diagnosticsService.js';
import { stageNonLocresUassetTargetsToDir } from '../electron/services/patchService.js';
import type { BuildHistoryEntry, GameProject, TranslationEntry } from '../src/shared/types.js';
import { safeRemoveTempDir } from './helpers/cleanup.js';

function makeEntry(
  overrides: Partial<TranslationEntry> & Pick<TranslationEntry, 'id' | 'sourceKey' | 'sourceText' | 'translatedText'>,
): TranslationEntry {
  return {
    projectId: 'proj_phase3',
    namespace: 'UI',
    sourceLang: 'en',
    targetLang: 'ka',
    filePath: 'MariesRoom/Content/UI/MouseInverted.uasset',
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

function makeProject(gameDir: string): GameProject {
  const now = new Date().toISOString();
  return {
    id: 'proj_phase3',
    name: "Marie's Room",
    executable: 'MariesRoom.exe',
    developer: 'Kenny Guillaume',
    publisher: 'Like Charlie',
    releaseYear: '2018',
    engine: 'UE4',
    engineVersion: '4.18',
    gameDir,
    platform: 'steam',
    installSizeBytes: 1024,
    sourceLanguage: 'en',
    targetLanguage: 'ka',
    availableLanguages: ['en'],
    archiveFormats: ['.pak'],
    encryptionDetected: false,
    aesKeyConfigured: false,
    antiCheatDetected: false,
    status: 'translating',
    patchInstallPath: '',
    patchPathVerified: false,
    aiProfile: 'natural_ka',
    aiInstructions: '',
    lastModified: now,
    createdAt: now,
    stats: {
      totalStrings: 6,
      translatedStrings: 5,
      aiDraftStrings: 0,
      needsReviewStrings: 0,
      verifiedStrings: 5,
      skippedStrings: 0,
      errorStrings: 0,
      totalFonts: 0,
      replacedFonts: 0,
      totalAudio: 0,
      localizedAudio: 0,
    },
    extractionReport: {
      extractedTextAssets: 6,
      extractedFonts: 0,
      extractedAudio: 0,
      supportedNotExtracted: 0,
      partiallySupportedFormats: [],
      unsupportedFormats: [],
      encryptedArchives: [],
      requiresGameAdapter: false,
      notes: [],
    },
  };
}

test('stageNonLocresUassetTargetsToDir accounts for 100% of UAsset entries across all reconciliation buckets and distinguishes pairs vs files', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-phase3-reconcile-'));
  try {
    const toolsDir = path.join(root, 'tools');
    const uehelperDir = path.join(toolsDir, 'uehelper');
    const dataDir = path.join(root, 'data');
    const gameDir = path.join(root, 'game');
    const stageRoot = path.join(root, 'stage');
    const outDir = path.join(root, 'out');
    fs.mkdirSync(uehelperDir, { recursive: true });
    fs.mkdirSync(path.join(gameDir, 'MariesRoom', 'Content', 'UI'), { recursive: true });
    fs.mkdirSync(stageRoot, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });

    // Create original .uasset + .uexp pairs on disk for two packages (one succeeds partially, one fails import)
    const okUasset = path.join(gameDir, 'MariesRoom', 'Content', 'UI', 'MouseInverted.uasset');
    const okUexp = path.join(gameDir, 'MariesRoom', 'Content', 'UI', 'MouseInverted.uexp');
    fs.writeFileSync(okUasset, Buffer.from('ORIG_UASSET'));
    fs.writeFileSync(okUexp, Buffer.from('ORIG_UEXP'));

    const errUasset = path.join(gameDir, 'MariesRoom', 'Content', 'UI', 'BrokenWidget.uasset');
    const errUexp = path.join(gameDir, 'MariesRoom', 'Content', 'UI', 'BrokenWidget.uexp');
    fs.writeFileSync(errUasset, Buffer.from('BROKEN_UASSET'));
    fs.writeFileSync(errUexp, Buffer.from('BROKEN_UEXP'));

    // Use runUeHelperOverride instead of a POSIX-only #!/usr/bin/env node shim so the test runs
    // identically on Windows (where plain-text shebang scripts cannot be spawned) and Linux/macOS.
    const runUeHelperOverride = async (helperParams: {
      mode: string;
      inputPath: string;
      extraJsonPath?: string;
      outputPath?: string;
    }) => {
      if (helperParams.mode === 'version') {
        return { ok: true, stdout: 'QartuUeHelper 1.0.0\n', stderr: '' };
      }
      if (helperParams.mode !== 'import-strings' || !helperParams.extraJsonPath || !helperParams.outputPath) {
        return { ok: false, stdout: '', stderr: 'Unsupported mode', error: 'Unsupported mode' };
      }
      if (path.basename(helperParams.inputPath) === 'BrokenWidget.uasset') {
        return {
          ok: false,
          stdout: '',
          stderr: 'Serialized size mismatch on BrokenWidget',
          error: 'Serialized size mismatch on BrokenWidget',
        };
      }
      const updates = JSON.parse(fs.readFileSync(helperParams.extraJsonPath, 'utf8')) as Array<{
        id: string;
        key: string;
        translatedText: string;
      }>;
      const matched = updates.filter((u) => u.key.includes('MATCHED'));
      fs.mkdirSync(path.dirname(helperParams.outputPath), { recursive: true });
      fs.writeFileSync(helperParams.outputPath, Buffer.from('UASSET_HDR'));
      const chunks = matched.map((u) => Buffer.from(u.translatedText, 'utf16le'));
      fs.writeFileSync(helperParams.outputPath.replace(/\.uasset$/i, '.uexp'), Buffer.concat(chunks));
      return {
        ok: true,
        stdout: JSON.stringify({
          updatedCount: matched.length,
          unicodePayloadVerified: true,
          matchedEntryIds: matched.map((u) => u.id),
        }),
        stderr: '',
      };
    };

    const entries: TranslationEntry[] = [
      makeEntry({
        id: 'e_unchanged',
        sourceKey: 'StaticLabel',
        sourceText: 'Invert Mouse',
        translatedText: 'Invert Mouse',
        status: 'untranslated',
      }),
      makeEntry({
        id: 'e_matched_ok',
        filePath: 'MariesRoom/Content/UI/MouseInverted.uasset',
        sourceKey: 'BtnLabel.Text::MATCHED_1',
        sourceText: 'Mouse Inverted',
        translatedText: 'მაუსის ინვერსია',
      }),
      makeEntry({
        id: 'e_locres_synth',
        filePath: 'MariesRoom/Content/UI/MouseInverted.uasset',
        sourceKey: 'Hint.Text::SYNTH_LOCRES',
        sourceText: 'Applies immediately',
        translatedText: 'გამოიყენება მაშინვე',
      }),
      makeEntry({
        id: 'e_unmatched_key',
        filePath: 'MariesRoom/Content/UI/MouseInverted.uasset',
        sourceKey: 'Hidden.Text::UNRESOLVED_KEY',
        sourceText: 'Legacy hint',
        translatedText: 'ძველი მინიშნება',
      }),
      makeEntry({
        id: 'e_missing_file',
        filePath: 'MariesRoom/Content/UI/MissingAsset.uasset',
        sourceKey: 'Missing.Text::KEY',
        sourceText: 'Missing file line',
        translatedText: 'დაკარგული ფაილის სტრიქონი',
      }),
      makeEntry({
        id: 'e_save_error',
        filePath: 'MariesRoom/Content/UI/BrokenWidget.uasset',
        sourceKey: 'Broken.Text::MATCHED_2',
        sourceText: 'Broken line',
        translatedText: 'დაზიანებული სტრიქონი',
      }),
    ];

    const res = await stageNonLocresUassetTargetsToDir({
      stageRoot,
      outDir,
      uassetEntries: entries,
      projectRoot: 'MariesRoom',
      toolsDir,
      gameDir,
      dataDir,
      projectId: 'proj_phase3',
      synthesizedLocresEntryIds: new Set(['e_locres_synth']),
      runUeHelperOverride,
    });

    // 1 pair succeeded (.uasset + .uexp = 2 staged files), 2 pairs failed (MissingAsset + BrokenWidget)
    assert.equal(res.expectedFilesCount, 3);
    assert.equal(res.failedFilesCount, 2);
    assert.equal(res.updatedCount, 1);
    assert.equal(res.stagedRelativePaths.length, 2);
    assert.deepEqual(res.stagedRelativePaths.sort(), [
      'MariesRoom/Content/UI/MouseInverted.uasset',
      'MariesRoom/Content/UI/MouseInverted.uexp',
    ]);

    const rec = res.reconciliation;
    assert.equal(rec.totalUassetEntries, 6);
    assert.equal(rec.reconciledTotal, 6);
    assert.equal(rec.unchangedSourceOnlyCount, 1);
    assert.equal(rec.uassetUpdatedCount, 1);
    assert.equal(rec.locresCompiledCount, 1);
    assert.equal(rec.helperUnmatchedKeyCount, 1);
    assert.equal(rec.missingOriginalFileCount, 1);
    assert.equal(rec.saveErrorCount, 1);
    assert.equal(
      rec.unchangedSourceOnlyCount +
        rec.uassetUpdatedCount +
        rec.locresCompiledCount +
        rec.helperUnmatchedKeyCount +
        rec.missingOriginalFileCount +
        rec.saveErrorCount,
      rec.totalUassetEntries,
    );
    assert.equal(rec.expectedPackagePairs, 3);
    assert.equal(rec.succeededPackagePairs, 1);
    assert.equal(rec.failedPackagePairs, 2);
    assert.equal(rec.stagedPackageFiles, 2);

    // Regression check: when QartuUeHelper genuinely fails on all present packages,
    // failedFilesCount must honestly report all 3 failed packages (not swallow helper errors).
    const failStageRoot = path.join(root, 'stage_fail');
    const failOutDir = path.join(root, 'out_fail');
    fs.mkdirSync(failStageRoot, { recursive: true });
    fs.mkdirSync(failOutDir, { recursive: true });
    const allFailRes = await stageNonLocresUassetTargetsToDir({
      stageRoot: failStageRoot,
      outDir: failOutDir,
      uassetEntries: entries,
      projectRoot: 'MariesRoom',
      toolsDir,
      gameDir,
      dataDir,
      projectId: 'proj_phase3',
      synthesizedLocresEntryIds: new Set(['e_locres_synth']),
      runUeHelperOverride: async () => ({
        ok: false,
        stdout: '',
        stderr: 'Simulated helper launch failure',
        error: 'Simulated helper launch failure',
      }),
    });
    assert.equal(allFailRes.expectedFilesCount, 3);
    assert.equal(allFailRes.failedFilesCount, 3);
    assert.equal(allFailRes.stagedRelativePaths.length, 0);
    assert.equal(allFailRes.reconciliation.failedPackagePairs, 3);
    assert.equal(allFailRes.reconciliation.succeededPackagePairs, 0);
    assert.equal(allFailRes.reconciliation.missingOriginalFileCount, 1);
    assert.equal(allFailRes.reconciliation.saveErrorCount, 4);
    assert.equal(allFailRes.reconciliation.unchangedSourceOnlyCount, 1);
    assert.equal(allFailRes.reconciliation.reconciledTotal, 6);
  } finally {
    safeRemoveTempDir(root);
  }
});

test('runFullSystemDiagnostics flags blocked or failed latest build as failed instead of 0 failed', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-phase3-diag-'));
  const db = new QartuDatabase(dataDir);
  await db.init();
  const toolsDir = path.join(dataDir, 'tools');
  const backupsRoot = path.join(dataDir, 'project-backups');
  fs.mkdirSync(toolsDir, { recursive: true });
  const creds = new GeminiCredentialStore(dataDir, null);

  try {
    const proj = makeProject(dataDir);
    db.saveProject(proj);

    const blockedBuild: BuildHistoryEntry = {
      id: 'bld_blocked_1',
      projectId: proj.id,
      version: '1.0.0',
      builtAt: '2026-12-30T05:00:00.000Z',
      outputPath: path.join(dataDir, 'out.pak'),
      sizeBytes: 12000,
      dryRun: false,
      textCoveragePct: 100,
      fontCoveragePct: 75,
      audioCoveragePct: null,
      status: 'blocked',
      filesCreated: ['zzz_QartuGame_MariesRoom_ka_P.pak'],
      warnings: ['DataTable validation failed'],
      outputFormat: 'pak',
      isTestBuild: false,
      validationPassed: false,
      validationFailureReasons: [
        'DataTable/UAsset validation failed (updated=0, expectedPackagePairs=90, failedPackagePairs=90, stagedPackageFiles=0, packedPackageFiles=0).',
      ],
    };
    db.saveBuild(blockedBuild);

    const failedReport = await runFullSystemDiagnostics({
      db,
      toolsDir,
      projectBackupsRoot: backupsRoot,
      geminiCreds: creds,
      projectId: proj.id,
      testLiveGemini: false,
      appVersion: '1.0.18',
    });

    const buildCheck1 = failedReport.checks.find((c) => c.id === 'latest_build_validation');
    assert.equal(buildCheck1?.status, 'failed');
    assert.ok(failedReport.failedCount >= 1);
    assert.ok(buildCheck1?.technicalDetail?.includes('bld_blocked_1'));

    // Newer clean build supersedes the blocked build
    const passedBuild: BuildHistoryEntry = {
      ...blockedBuild,
      id: 'bld_passed_2',
      builtAt: '2026-12-30T06:00:00.000Z',
      status: 'success',
      warnings: [],
      validationPassed: true,
      validationFailureReasons: [],
    };
    db.saveBuild(passedBuild);

    const passedReport = await runFullSystemDiagnostics({
      db,
      toolsDir,
      projectBackupsRoot: backupsRoot,
      geminiCreds: creds,
      projectId: proj.id,
      testLiveGemini: false,
      appVersion: '1.0.18',
    });

    const buildCheck2 = passedReport.checks.find((c) => c.id === 'latest_build_validation');
    assert.equal(buildCheck2?.status, 'passed');
  } finally {
    db.close();
    safeRemoveTempDir(dataDir);
  }
});
