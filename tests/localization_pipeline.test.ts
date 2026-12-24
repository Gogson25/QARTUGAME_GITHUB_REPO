import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  detectLocalizationTargetsFromEntries,
  diagnoseLocalizationActivation,
  resolveActiveSourceCulture,
} from '../src/shared/localizationDiagnostics.js';
import { parseLocres, ueStrCrc32, ueStringHash32, writeLocresCompactV1 } from '../src/shared/parsers/locresParser.js';
import { compilePatchPayloadBytes } from '../src/shared/testBuildEngine.js';
import type { BuildHistoryEntry, TranslationEntry } from '../src/shared/types.js';
import {
  detectUnrealProjectRootFromGameDir,
  executeVerifiedRestore,
  installBuiltFileIntoGame,
  resolveGameLocalizationInstallPath,
} from '../electron/services/patchService.js';

function makeEntry(overrides: Partial<TranslationEntry>): TranslationEntry {
  return {
    id: overrides.id ?? 'e1',
    projectId: overrides.projectId ?? 'p1',
    sourceKey: overrides.sourceKey ?? 'KEY_1',
    namespace: overrides.namespace ?? '',
    sourceText: overrides.sourceText ?? 'Play Game',
    translatedText: overrides.translatedText ?? 'თამაშის დაწყება',
    sourceLang: overrides.sourceLang ?? 'en',
    targetLang: overrides.targetLang ?? 'ka',
    filePath: overrides.filePath ?? 'IHaveNoChange/Content/Localization/Game/en/Game.locres',
    assetType: overrides.assetType ?? 'locres',
    category: overrides.category ?? 'ui',
    status: overrides.status ?? 'translated',
    translationSource: overrides.translationSource ?? 'manual',
    aiGenerated: false,
    bookmarked: false,
    tags: [],
    notes: '',
    validationWarnings: [],
    lastModified: new Date().toISOString(),
    ...overrides,
  };
}

test('1. Root empty namespace "" is preserved on .locres serialize and re-parse', () => {
  const bytes = writeLocresCompactV1([
    {
      namespace: '',
      key: 'PLAY_BTN',
      sourceStringHash: 0x12345678,
      sourceText: 'Play',
      value: 'თამაში',
    },
    {
      namespace: 'UI_Menu',
      key: 'EXIT_BTN',
      sourceStringHash: 0,
      sourceText: 'Exit',
      value: 'გასვლა',
    },
  ]);

  const parsed = parseLocres(bytes);
  assert.equal(parsed.entries.length, 2);
  const rootEntry = parsed.entries.find((e) => e.key === 'PLAY_BTN');
  assert.ok(rootEntry);
  assert.equal(rootEntry.namespace, '');
  assert.equal(rootEntry.sourceStringHash, 0x12345678);
  assert.equal(rootEntry.value, 'თამაში');

  const menuEntry = parsed.entries.find((e) => e.key === 'EXIT_BTN');
  assert.ok(menuEntry);
  assert.equal(menuEntry.namespace, 'UI_Menu');
  assert.equal(menuEntry.sourceStringHash, ueStrCrc32('Exit'));
  assert.notEqual(menuEntry.sourceStringHash, ueStringHash32('EXIT_BTN'));
});

test('2. Duplicate (namespace, key) entries deduplicate preferring Georgian translation', () => {
  const bytes = writeLocresCompactV1([
    { namespace: '', key: 'GREET', sourceStringHash: 0, sourceText: 'Hello', value: 'Hello' },
    { namespace: '', key: 'GREET', sourceStringHash: 0xdeadbeef, sourceText: 'Hello', value: 'გამარჯობა' },
  ]);
  const parsed = parseLocres(bytes);
  assert.equal(parsed.entries.length, 1);
  assert.equal(parsed.entries[0].value, 'გამარჯობა');
  assert.equal(parsed.entries[0].sourceStringHash, 0xdeadbeef);
});

test('3. compilePatchPayloadBytes preserves empty namespace "" and computes UE CRC-32 from sourceText', () => {
  const entry = makeEntry({
    namespace: '',
    sourceKey: 'START_KEY',
    sourceText: 'Start Game',
    translatedText: 'თამაშის დაწყება',
    sourceHash: 0,
  });
  const { bytes } = compilePatchPayloadBytes([entry], 'locres', 'ka');
  const parsed = parseLocres(bytes);
  assert.equal(parsed.entries.length, 1);
  assert.equal(parsed.entries[0].namespace, '');
  assert.equal(parsed.entries[0].sourceStringHash, ueStrCrc32('Start Game'));
  assert.equal(parsed.entries[0].value, 'თამაშის დაწყება');
});

test('4. detectLocalizationTargetsFromEntries extracts real project root, target name, culture and filename', () => {
  const entries: TranslationEntry[] = [
    makeEntry({
      id: '1',
      filePath: 'IHaveNoChange/Content/Localization/Game/en/Game.locres',
      sourceCulture: 'en',
    }),
    makeEntry({
      id: '2',
      filePath: 'IHaveNoChange/Content/Localization/Subtitles/en-US/Subtitles.locres',
      sourceCulture: 'en-US',
    }),
    makeEntry({
      id: '3',
      filePath: 'Engine/Content/Localization/Engine/en/Engine.locres',
      sourceCulture: 'en',
    }),
  ];

  const targets = detectLocalizationTargetsFromEntries(entries, 'FallbackRoot', 'en');
  assert.equal(targets.length, 3);
  assert.equal(targets[0].projectRoot, 'IHaveNoChange');
  assert.equal(targets[0].targetName, 'Game');
  assert.equal(targets[0].sourceCulture, 'en');
  assert.equal(targets[0].fileName, 'Game.locres');

  assert.equal(targets[1].projectRoot, 'IHaveNoChange');
  assert.equal(targets[1].targetName, 'Subtitles');
  assert.equal(targets[1].sourceCulture, 'en-US');
  assert.equal(targets[1].fileName, 'Subtitles.locres');

  assert.equal(targets[2].isEngineResource, true);
  assert.equal(targets[2].projectRoot, 'Engine');

  assert.equal(resolveActiveSourceCulture(entries, 'ka', 'en'), 'en');
});

test('5. diagnoseLocalizationActivation defaults to override_existing and supports both/new_culture', () => {
  const def = diagnoseLocalizationActivation({
    targetCulture: 'ka',
    locresBytesWritten: 512,
    locresEntriesWritten: 5,
    georgianEntriesCount: 5,
    pakMountPoint: '../../../',
    pakPath: 'zzz_QartuGame_TEST_0001_IHaveNoChange_ka_P.pak',
    projectRootPrefix: 'IHaveNoChange',
    localizationTargetName: 'UI',
  });
  assert.equal(def.cultureActivationStrategy, 'override_existing');
  assert.equal(def.overrideCulture, 'en');
  assert.equal(def.expectedLocresPath, 'IHaveNoChange/Content/Localization/UI/en/UI.locres');
  assert.equal(def.status, 'validated');

  const both = diagnoseLocalizationActivation({
    targetCulture: 'ka',
    locresBytesWritten: 512,
    locresEntriesWritten: 5,
    georgianEntriesCount: 5,
    pakMountPoint: '../../../',
    pakPath: 'zzz_QartuGame_TEST_0001_IHaveNoChange_ka_P.pak',
    projectRootPrefix: 'IHaveNoChange',
    cultureActivationStrategy: 'both',
    overrideCulture: 'en',
    stagedLocresPaths: [
      'IHaveNoChange/Content/Localization/Game/en/Game.locres',
      'IHaveNoChange/Content/Localization/Game/ka/Game.locres',
    ],
  });
  assert.equal(both.status, 'validated');
  assert.equal(both.stagedLocresPaths?.length, 2);
});

test('6. Disk Unreal root detection + stale QartuGame _P.pak replacement + SHA-256 restore', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-loc-pipe-'));
  try {
    const gameDir = path.join(tmpRoot, 'GameInstall');
    const modsDir = path.join(gameDir, 'IHaveNoChange', 'Content', 'Paks', '~mods');
    const buildsDir = path.join(tmpRoot, 'Builds');
    const backupsDir = path.join(tmpRoot, 'Backups');
    fs.mkdirSync(modsDir, { recursive: true });
    fs.mkdirSync(buildsDir, { recursive: true });
    fs.mkdirSync(backupsDir, { recursive: true });

    assert.equal(detectUnrealProjectRootFromGameDir(gameDir), 'IHaveNoChange');
    assert.equal(
      resolveGameLocalizationInstallPath(gameDir, undefined, 'pak', 'ka'),
      path.join('IHaveNoChange', 'Content', 'Paks', '~mods'),
    );
    assert.equal(
      resolveGameLocalizationInstallPath(gameDir, undefined, 'locres', 'en', 'Subtitles'),
      path.join('IHaveNoChange', 'Content', 'Localization', 'Subtitles', 'en'),
    );

    const oldQartuPak = path.join(modsDir, 'zzz_QartuGame_TEST_0001_IHaveNoChange_ka_P.pak');
    const thirdPartyModPak = path.join(modsDir, 'OtherCreator_CoolMod_P.pak');
    fs.writeFileSync(oldQartuPak, 'OLD_BUILD_1');
    fs.writeFileSync(thirdPartyModPak, 'THIRD_PARTY');

    const newPakPath = path.join(buildsDir, 'zzz_QartuGame_TEST_0002_IHaveNoChange_ka_P.pak');
    fs.writeFileSync(newPakPath, 'NEW_BUILD_2');

    const build: BuildHistoryEntry = {
      id: 'bld_test_2',
      projectId: 'proj_1',
      version: 'test-2',
      builtAt: new Date().toISOString(),
      outputPath: newPakPath,
      sizeBytes: 11,
      dryRun: false,
      textCoveragePct: 100,
      fontCoveragePct: 100,
      audioCoveragePct: null,
      status: 'success',
      filesCreated: [path.basename(newPakPath)],
      warnings: [],
      outputFormat: 'pak',
    };

    const rp = installBuiltFileIntoGame({
      projectId: 'proj_1',
      build,
      gameDir,
      targetSubdir: path.join('IHaveNoChange', 'Content', 'Paks', '~mods'),
      backupsRoot: backupsDir,
      gameVersion: '5.3',
    });

    assert.equal(fs.existsSync(oldQartuPak), false, 'Stale QartuGame _P.pak should be removed so newer build wins');
    assert.equal(fs.existsSync(thirdPartyModPak), true, 'Non-QartuGame mod .pak must never be touched');
    assert.equal(fs.existsSync(path.join(modsDir, path.basename(newPakPath))), true);

    const restored = executeVerifiedRestore({ gameDir, backupsRoot: backupsDir, restorePoint: rp });
    assert.equal(restored.filesRemoved, 1);
    assert.equal(restored.filesRestored, 1);
    assert.equal(fs.readFileSync(oldQartuPak, 'utf-8'), 'OLD_BUILD_1');
    assert.equal(fs.existsSync(path.join(modsDir, path.basename(newPakPath))), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
