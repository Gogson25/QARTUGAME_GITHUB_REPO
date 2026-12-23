import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import type { GameProject, TranslationEntry } from '../src/shared/types.ts';
import {
  compilePatchPayloadBytes,
  prepareTestBuildEntries,
  validateCompiledBuildOutput,
} from '../src/shared/testBuildEngine.ts';
import { parseLocres } from '../src/shared/parsers/locresParser.ts';
import { QartuDatabase } from '../electron/services/database.ts';
import {
  createProjectBackup,
  deleteProjectBackupSafe,
  restoreProjectBackup,
  restoreProjectRecoveryPoint,
  saveProjectRecoveryPoint,
  validateProjectBackup,
} from '../electron/services/backupService.ts';
import { createTestBuildToDisk } from '../electron/services/patchService.ts';
import { detectGameExecutables, launchGameExecutableSafe } from '../electron/services/gameDetector.ts';
import {
  executeDiagnosticRepairAction,
  runFullSystemDiagnostics,
} from '../electron/services/diagnosticsService.ts';
import { GeminiCredentialStore } from '../electron/services/credentialStore.ts';
import {
  listBrowserRecoveryPoints,
  restoreBrowserRecoveryPoint,
  saveBrowserRecoveryPoint,
} from '../src/shared/browserReliability.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeProject(overrides: Partial<GameProject> = {}): GameProject {
  const now = new Date().toISOString();
  return {
    id: 'proj_test_1',
    name: 'Shadow Trial UE5',
    executable: 'ShadowTrial.exe',
    developer: 'Studio',
    publisher: 'Pub',
    releaseYear: '2026',
    engine: 'UE5',
    engineVersion: '5.3.2',
    gameDir: '',
    platform: 'manual',
    installSizeBytes: 1024,
    sourceLanguage: 'en',
    targetLanguage: 'ka',
    availableLanguages: ['en'],
    archiveFormats: ['.pak', '.utoc'],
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
      totalStrings: 4,
      translatedStrings: 2,
      aiDraftStrings: 1,
      needsReviewStrings: 0,
      verifiedStrings: 1,
      skippedStrings: 0,
      errorStrings: 1,
      totalFonts: 0,
      replacedFonts: 0,
      totalAudio: 0,
      localizedAudio: 0,
    },
    extractionReport: {
      extractedTextAssets: 1,
      extractedFonts: 0,
      extractedAudio: 0,
      supportedNotExtracted: 0,
      partiallySupportedFormats: [],
      unsupportedFormats: [],
      encryptedArchives: [],
      requiresGameAdapter: false,
      notes: [],
    },
    ...overrides,
  };
}

function makeEntries(projectId: string): TranslationEntry[] {
  const now = new Date().toISOString();
  return [
    {
      id: `${projectId}_e1`,
      projectId,
      sourceKey: 'KEY_START',
      namespace: 'UI',
      sourceText: 'Start Game',
      translatedText: 'თამაშის დაწყება',
      sourceLang: 'en',
      targetLang: 'ka',
      filePath: 'Game/UI/Menu.locres',
      assetType: 'locres',
      category: 'ui',
      status: 'verified',
      translationSource: 'manual',
      aiGenerated: false,
      tags: [],
      notes: '',
      bookmarked: false,
      lastModified: now,
      validationWarnings: [],
    },
    {
      id: `${projectId}_e2`,
      projectId,
      sourceKey: 'KEY_AI_DRAFT',
      namespace: 'Dialogue',
      sourceText: 'Stay sharp, traveler.',
      translatedText: 'ფრთხილად იყავი, მოგზაურო.',
      sourceLang: 'en',
      targetLang: 'ka',
      filePath: 'Game/Dialogue/Intro.locres',
      assetType: 'locres',
      category: 'dialogue',
      status: 'ai_draft',
      translationSource: 'gemini',
      aiGenerated: true,
      tags: [],
      notes: '',
      bookmarked: false,
      lastModified: now,
      validationWarnings: [],
    },
    {
      id: `${projectId}_e3`,
      projectId,
      sourceKey: 'KEY_UNTRANSLATED',
      namespace: 'UI',
      sourceText: 'Press {Key} to interact',
      translatedText: '',
      sourceLang: 'en',
      targetLang: 'ka',
      filePath: 'Game/UI/Hud.locres',
      assetType: 'locres',
      category: 'ui',
      status: 'untranslated',
      translationSource: 'none',
      aiGenerated: false,
      tags: [],
      notes: '',
      bookmarked: false,
      lastModified: now,
      validationWarnings: [],
    },
    {
      id: `${projectId}_e4`,
      projectId,
      sourceKey: 'KEY_BROKEN_TOKEN',
      namespace: 'UI',
      sourceText: 'HP: {0} / {1}',
      translatedText: 'სიცოცხლე: დაზიანებული',
      sourceLang: 'en',
      targetLang: 'ka',
      filePath: 'Game/UI/Hud.locres',
      assetType: 'locres',
      category: 'ui',
      status: 'translated',
      translationSource: 'manual',
      aiGenerated: false,
      tags: [],
      notes: '',
      bookmarked: false,
      lastModified: now,
      validationWarnings: [
        {
          code: 'missing_token',
          severity: 'error',
          messageKa: 'აკლია {0}',
          messageEn: 'Missing {0}',
        },
      ],
    },
  ];
}

test('testBuildEngine: partial translation Test Build preserves untranslated and broken-token lines cleanly', () => {
  const entries = makeEntries('p1');
  const plan = prepareTestBuildEntries(entries, {
    includeAiDrafts: true,
    includeNeedsReview: true,
  });

  // verified + ai_draft included; untranslated + broken-token fall back to original sourceText
  assert.equal(plan.includedCount, 2);
  assert.equal(plan.untranslatedPreservedCount, 1);
  assert.equal(plan.errorSkippedCount, 1);
  assert.equal(plan.compiledEntries.length, 4);
  assert.equal(plan.compiledEntries[0].translatedText, 'თამაშის დაწყება');
  assert.equal(plan.compiledEntries[1].translatedText, 'ფრთხილად იყავი, მოგზაურო.');
  assert.equal(plan.compiledEntries[2].translatedText, 'Press {Key} to interact');
  assert.equal(plan.compiledEntries[3].translatedText, 'HP: {0} / {1}');

  const compiled = compilePatchPayloadBytes(plan.compiledEntries, 'locres', 'ka');
  const check = validateCompiledBuildOutput('locres', compiled.bytes, plan.compiledEntries.length);
  assert.equal(check.valid, true);

  const parsed = parseLocres(compiled.bytes);
  assert.equal(parsed.entries.length, 4);
  assert.equal(parsed.entries.find((e) => e.key === 'KEY_START')?.value, 'თამაშის დაწყება');
  assert.equal(parsed.entries.find((e) => e.key === 'KEY_BROKEN_TOKEN')?.value, 'HP: {0} / {1}');
});

test('patchService: createTestBuildToDisk writes isolated numbered test builds and manifests', async () => {
  const root = makeTempDir('qg-testbuild-');
  try {
    const entries = makeEntries('proj_tb');
    const b1 = await createTestBuildToDisk({
      projectId: 'proj_tb',
      projectName: 'TestGame',
      testBuildsRoot: root,
      toolsDir: path.join(root, 'tools'),
      entries,
      config: {
        projectId: 'proj_tb',
        format: 'locres',
        includeAiDrafts: true,
        includeNeedsReview: true,
        deployToGame: false,
        workflowStage: 'translate',
      },
      targetLang: 'ka',
      existingBuildsCount: 0,
    });
    const b2 = await createTestBuildToDisk({
      projectId: 'proj_tb',
      projectName: 'TestGame',
      testBuildsRoot: root,
      toolsDir: path.join(root, 'tools'),
      entries,
      config: {
        projectId: 'proj_tb',
        format: 'po',
        includeAiDrafts: false,
        includeNeedsReview: true,
        deployToGame: false,
        workflowStage: 'review',
      },
      targetLang: 'ka',
      existingBuildsCount: 1,
    });

    assert.equal(b1.isTestBuild, true);
    assert.equal(b1.testBuildNumber, 1);
    assert.equal(b1.validationPassed, true);
    assert.ok(fs.existsSync(b1.outputPath));
    assert.ok(fs.existsSync(path.join(b1.outputDir!, 'test-build-manifest.json')));

    assert.equal(b2.isTestBuild, true);
    assert.equal(b2.testBuildNumber, 2);
    assert.equal(b2.includedCount, 1);
    assert.ok(fs.existsSync(b2.outputPath));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('gameDetector: detects Win64-Shipping preferred executable & blocks path traversal / non-exe launch', () => {
  const gameDir = makeTempDir('qg-game-');
  const outsideExe = path.join(os.tmpdir(), 'outside_evil.exe');
  try {
    fs.writeFileSync(path.join(gameDir, 'CrashReportClient.exe'), 'stub');
    fs.writeFileSync(path.join(gameDir, 'MyGame.exe'), 'stub');
    const badScript = path.join(gameDir, 'launch_helper.bat');
    fs.writeFileSync(badScript, 'echo hi');
    const shippingDir = path.join(gameDir, 'MyGame', 'Binaries', 'Win64');
    fs.mkdirSync(shippingDir, { recursive: true });
    const shippingExe = path.join(shippingDir, 'MyGame-Win64-Shipping.exe');
    fs.writeFileSync(shippingExe, 'stub');
    fs.writeFileSync(outsideExe, 'stub');

    const detected = detectGameExecutables(gameDir);
    assert.equal(detected.some((c) => c.fileName === 'CrashReportClient.exe'), false);
    assert.equal(detected.length, 2);
    assert.equal(detected[0].fileName, 'MyGame-Win64-Shipping.exe');
    assert.equal(detected[0].recommended, true);

    const blockedOutside = launchGameExecutableSafe({
      executablePath: outsideExe,
      gameDir,
      patchActive: true,
    });
    assert.equal(blockedOutside.launched, false);
    assert.ok(blockedOutside.error);

    const blockedNonExe = launchGameExecutableSafe({
      executablePath: badScript,
      gameDir,
      patchActive: true,
    });
    assert.equal(blockedNonExe.launched, false);
    assert.match(blockedNonExe.error || '', /\.exe/i);

    const blockedMissing = launchGameExecutableSafe({
      executablePath: path.join(gameDir, 'DoesNotExist.exe'),
      gameDir,
      patchActive: true,
    });
    assert.equal(blockedMissing.launched, false);
    assert.match(blockedMissing.error || '', /not found/i);
  } finally {
    fs.rmSync(gameDir, { recursive: true, force: true });
    if (fs.existsSync(outsideExe)) fs.unlinkSync(outsideExe);
  }
});

test('database + backupService: deduplication, sole backup protection, pre-restore snapshot, and recovery', async () => {
  const dataDir = makeTempDir('qg-db-');
  const backupsRoot = path.join(dataDir, 'project-backups');
  const db = new QartuDatabase(dataDir);
  await db.init();

  try {
    const info = db.getInfo();
    assert.equal(info.schemaVersion, 7);
    assert.equal(db.runIntegrityCheck().ok, true);

    const proj = makeProject({ gameDir: dataDir });
    const initialEntries = makeEntries(proj.id);
    db.saveProject(proj);
    db.saveEntries(proj.id, initialEntries);

    // First backup succeeds
    const res1 = createProjectBackup({
      db,
      projectBackupsRoot: backupsRoot,
      projectId: proj.id,
      trigger: 'manual',
    });
    assert.equal(res1.created, true);
    assert.equal(res1.deduplicated, false);

    // Unchanged backup is deduplicated cleanly
    const resDedup = createProjectBackup({
      db,
      projectBackupsRoot: backupsRoot,
      projectId: proj.id,
      trigger: 'auto_interval',
    });
    assert.equal(resDedup.created, false);
    assert.equal(resDedup.deduplicated, true);

    // Sole verified backup cannot be deleted
    const delBlocked = deleteProjectBackupSafe({ db, backupId: res1.backup.id });
    assert.equal(delBlocked.deleted, false);
    assert.match(delBlocked.error || '', /only verified backup/i);

    // Validate backup integrity passes
    const val = validateProjectBackup({ db, backupId: res1.backup.id });
    assert.equal(val.valid, true);
    assert.equal(val.entryCount, 4);

    // Modify live entries and take recovery snapshot
    const modifiedEntries = initialEntries.map((e) =>
      e.id === `${proj.id}_e3`
        ? { ...e, translatedText: 'დააჭირე {Key}-ს', status: 'translated' as const }
        : e,
    );
    db.saveEntries(proj.id, modifiedEntries);

    const rp = saveProjectRecoveryPoint({
      db,
      projectId: proj.id,
      trigger: 'autosave',
      workflowStage: 'translate',
      dirtyCount: 1,
    });
    assert.ok(rp);

    // Restore original backup -> creates pre_restore safety snapshot + reverts e3
    const restored = restoreProjectBackup({
      db,
      projectBackupsRoot: backupsRoot,
      backupId: res1.backup.id,
    });
    assert.equal(restored.ok, true);
    assert.ok(restored.safetyBackup?.id);
    const afterRestoreEntries = db.getEntries(proj.id);
    assert.equal(afterRestoreEntries.find((e) => e.id === `${proj.id}_e3`)?.translatedText, '');

    // Restore recovery point brings back the edited translation
    const recRestore = restoreProjectRecoveryPoint({ db, recoveryId: rp!.id });
    assert.equal(recRestore.ok, true);
    const afterRecEntries = db.getEntries(proj.id);
    assert.equal(
      afterRecEntries.find((e) => e.id === `${proj.id}_e3`)?.translatedText,
      'დააჭირე {Key}-ს',
    );
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('diagnosticsService: runs full health checks and safe repair actions accurately', async () => {
  const dataDir = makeTempDir('qg-diag-');
  const db = new QartuDatabase(dataDir);
  await db.init();
  const toolsDir = path.join(dataDir, 'tools');
  const backupsRoot = path.join(dataDir, 'project-backups');
  fs.mkdirSync(toolsDir, { recursive: true });
  const creds = new GeminiCredentialStore(dataDir, null);

  try {
    const proj = makeProject({ gameDir: dataDir });
    db.saveProject(proj);
    db.saveEntries(proj.id, makeEntries(proj.id));

    const report1 = await runFullSystemDiagnostics({
      db,
      toolsDir,
      projectBackupsRoot: backupsRoot,
      geminiCreds: creds,
      projectId: proj.id,
      testLiveGemini: false,
      appVersion: '1.0.0',
    });

    assert.ok(report1.totalChecks >= 9);
    assert.equal(
      report1.passedCount + report1.warningCount + report1.failedCount + report1.notTestedCount,
      report1.totalChecks,
    );
    const bkpCheckBefore = report1.checks.find((c) => c.id === 'backup_recovery_health');
    assert.equal(bkpCheckBefore?.status, 'warning');
    assert.equal(bkpCheckBefore?.repairActionId, 'create_backup');

    const repair = await executeDiagnosticRepairAction({
      actionId: 'create_backup',
      db,
      toolsDir,
      projectBackupsRoot: backupsRoot,
      projectId: proj.id,
    });
    assert.equal(repair.ok, true);

    const report2 = await runFullSystemDiagnostics({
      db,
      toolsDir,
      projectBackupsRoot: backupsRoot,
      geminiCreds: creds,
      projectId: proj.id,
      testLiveGemini: false,
      appVersion: '1.0.0',
    });
    const bkpCheckAfter = report2.checks.find((c) => c.id === 'backup_recovery_health');
    assert.equal(bkpCheckAfter?.status, 'passed');
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('browserReliability: delta recovery deduplicates unchanged autosaves, restores cleanly, and survives QuotaExceededError', () => {
  const store = new Map<string, string>();
  let failQuota = false;
  const origStorage = (globalThis as { localStorage?: Storage }).localStorage;

  (globalThis as unknown as { localStorage: Partial<Storage> }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (failQuota) {
        const err = new Error('QuotaExceededError: Storage full');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    key: (idx: number) => Array.from(store.keys())[idx] ?? null,
    get length() {
      return store.size;
    },
  };

  try {
    const proj = makeProject({ id: 'proj_browser_rec' });
    const baseEntries = makeEntries(proj.id);

    const pt1 = saveBrowserRecoveryPoint({
      project: proj,
      entries: baseEntries,
      trigger: 'autosave',
      workflowStage: 'translate',
    });
    assert.ok(pt1);

    // Identical autosave should deduplicate and return the same recovery point
    const ptDup = saveBrowserRecoveryPoint({
      project: proj,
      entries: baseEntries,
      trigger: 'autosave',
      workflowStage: 'translate',
    });
    assert.equal(ptDup?.id, pt1!.id);
    assert.equal(listBrowserRecoveryPoints(proj.id).length, 1);

    // Mutate later state; restoring pt1 reverts later edit back to untranslated
    const mutated = baseEntries.map((e) =>
      e.id === `${proj.id}_e3`
        ? { ...e, translatedText: 'შემდგომი რედაქტირება', status: 'translated' as const }
        : e,
    );
    const restored = restoreBrowserRecoveryPoint(pt1!.id, mutated);
    assert.equal(restored.ok, true);
    assert.equal(restored.entries?.find((e) => e.id === `${proj.id}_e3`)?.translatedText, '');
    assert.equal(restored.entries?.find((e) => e.id === `${proj.id}_e1`)?.translatedText, 'თამაშის დაწყება');

    // Simulate full browser localStorage -> must return null cleanly without throwing QuotaExceededError
    failQuota = true;
    const blockedPt = saveBrowserRecoveryPoint({
      project: proj,
      entries: mutated,
      trigger: 'autosave',
      workflowStage: 'translate',
    });
    assert.equal(blockedPt, null);
  } finally {
    if (origStorage !== undefined) {
      (globalThis as { localStorage?: Storage }).localStorage = origStorage;
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }
});
