import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_UNREAL_MODS_DIR,
  detectAllSourceCultures,
  detectLocalizationTargetsFromEntries,
  diagnoseLocalizationActivation,
  inferUnrealRootFromModsPath,
  previewLocalizationOutputPaths,
  resolveActiveSourceCulture,
  resolveTargetUeModsDir,
} from '../src/shared/localizationDiagnostics.js';
import { ueCityHash64Utf16Uint32 } from '../src/shared/parsers/cityHash64.js';
import {
  mergeTranslationsIntoSourceLocres,
  parseLocres,
  ueStrCrc32,
  ueStringHash32,
  verifyLocresRoundTrip,
  writeLocresCompactV1,
  writeLocresOptimizedV3,
} from '../src/shared/parsers/locresParser.js';
import { compilePatchPayloadBytes } from '../src/shared/testBuildEngine.js';
import type { BuildHistoryEntry, TranslationEntry } from '../src/shared/types.js';
import {
  detectUnrealProjectRootFromGameDir,
  discoverSiblingLocalizationCultures,
  executeVerifiedRestore,
  installBuiltArtifactsIntoModsFolder,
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

test('5. diagnoseLocalizationActivation defaults to override_all and supports override_existing/both/new_culture', () => {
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
  assert.equal(def.cultureActivationStrategy, 'override_all');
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

test('7. UE5 .locres v3 matches real working Tranzio CityHash64 hash, root namespace bytes, and refCount', () => {
  // Exact hash verified from IHaveNoChange/Content/Localization/Game/en/Game.locres
  assert.equal(ueCityHash64Utf16Uint32(''), 0);
  assert.equal(ueCityHash64Utf16Uint32('AFA121544FA6E0C661913CAC2728AB97'), 0xb9142995);

  const bin = writeLocresOptimizedV3([
    {
      namespace: '',
      key: 'AFA121544FA6E0C661913CAC2728AB97',
      sourceStringHash: 0x63bdcfd5,
      sourceText: 'Continue',
      value: 'გაგრძელება',
    },
    {
      namespace: '',
      key: 'DUPE_VALUE_KEY',
      sourceStringHash: 0,
      sourceText: 'Continue',
      value: 'გაგრძელება',
    },
  ]);

  // Version byte at offset 16 must be 3 (Optimized_CityHash64_UTF16)
  assert.equal(bin[16], 3);
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  assert.equal(view.getUint32(25, true), 2); // EntriesCount
  assert.equal(view.getUint32(29, true), 1); // NamespaceCount
  assert.equal(view.getUint32(33, true), 0); // Root namespace StrHash == 0
  assert.equal(view.getInt32(37, true), 1); // FString len 1 ("\0")
  assert.equal(bin[41], 0);
  assert.equal(view.getUint32(42, true), 2); // KeyCount
  // First key hash bytes must equal 95 29 14 B9
  assert.deepEqual(Array.from(bin.slice(46, 50)), [0x95, 0x29, 0x14, 0xb9]);

  // Verify round-trip parse and refCount === 2 in string table
  const reparsed = parseLocres(bin);
  assert.equal(reparsed.version, 3);
  assert.equal(reparsed.entries.length, 2);
  assert.equal(reparsed.entries[0].namespace, '');
  assert.equal(reparsed.entries[0].value, 'გაგრძელება');
  const strTableOffset = Number(view.getBigInt64(17, true));
  assert.equal(view.getInt32(strTableOffset, true), 1); // 1 unique string
  // refCount sits in last 4 bytes of file
  assert.equal(view.getInt32(bin.byteLength - 4, true), 2);
});

test('8. discoverSiblingLocalizationCultures finds en + ru cultures inside extracted archive folder', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-sibling-cult-'));
  try {
    const enDir = path.join(tmpRoot, 'extracted', 'proj_1', 'arch_0', 'IHaveNoChange', 'Content', 'Localization', 'Game', 'en');
    const ruDir = path.join(tmpRoot, 'extracted', 'proj_1', 'arch_0', 'IHaveNoChange', 'Content', 'Localization', 'Game', 'ru');
    const kaDir = path.join(tmpRoot, 'extracted', 'proj_1', 'arch_0', 'IHaveNoChange', 'Content', 'Localization', 'Game', 'ka');
    fs.mkdirSync(enDir, { recursive: true });
    fs.mkdirSync(ruDir, { recursive: true });
    fs.mkdirSync(kaDir, { recursive: true });
    fs.writeFileSync(path.join(enDir, 'Game.locres'), 'x');
    fs.writeFileSync(path.join(ruDir, 'Game.locres'), 'x');
    fs.writeFileSync(path.join(kaDir, 'Game.locres'), 'x');

    const discovered = discoverSiblingLocalizationCultures({
      dataDir: tmpRoot,
      projectId: 'proj_1',
      targetName: 'Game',
      targetLang: 'ka',
    });
    assert.deepEqual(discovered, ['en', 'ru']);

    const entryCultures = detectAllSourceCultures([
      makeEntry({ id: '1', sourceCulture: 'ru', filePath: 'IHaveNoChange/Content/Localization/Game/ru/Game.locres' }),
      makeEntry({ id: '2', sourceCulture: 'en', filePath: 'IHaveNoChange/Content/Localization/Game/en/Game.locres' }),
      makeEntry({ id: '3', sourceCulture: 'ka', filePath: 'IHaveNoChange/Content/Localization/Game/ka/Game.locres' }),
    ]);
    assert.deepEqual(entryCultures, ['en', 'ru']);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('9. resolveTargetUeModsDir and inferUnrealRootFromModsPath target exact I Have No Change ~mods path', () => {
  assert.equal(DEFAULT_UNREAL_MODS_DIR, 'C:\\Games\\I Have No Change\\IHaveNoChange\\Content\\Paks\\~mods');
  assert.equal(resolveTargetUeModsDir(null), DEFAULT_UNREAL_MODS_DIR);

  const inferred = inferUnrealRootFromModsPath(DEFAULT_UNREAL_MODS_DIR);
  assert.ok(inferred);
  assert.equal(inferred.gameRootDir, 'C:\\Games\\I Have No Change');
  assert.equal(inferred.projectSubfolder, 'IHaveNoChange');
  assert.equal(inferred.modsDir, DEFAULT_UNREAL_MODS_DIR);

  const inferredFromPaks = inferUnrealRootFromModsPath('C:\\Games\\I Have No Change\\IHaveNoChange\\Content\\Paks');
  assert.ok(inferredFromPaks);
  assert.equal(inferredFromPaks.modsDir, DEFAULT_UNREAL_MODS_DIR);

  const legacyProject = {
    name: 'I Have No Change',
    gameDir: 'C:\\Games\\I Have No Change',
    patchInstallPath: 'C:\\Games\\I Have No Change\\Content\\Localization\\Game\\ka',
  } as any;
  assert.equal(resolveTargetUeModsDir(legacyProject), DEFAULT_UNREAL_MODS_DIR);

  const genericLegacyProject = {
    name: 'OtherGame',
    gameDir: 'C:\\Games\\OtherGame',
    patchInstallPath: 'C:\\Games\\OtherGame\\Content\\Localization\\Game\\ka',
  } as any;
  assert.equal(resolveTargetUeModsDir(genericLegacyProject), 'C:\\Games\\OtherGame\\OtherGame\\Content\\Paks\\~mods');
});

test('10. installBuiltArtifactsIntoModsFolder copies .pak, .utoc, and .ucas directly to ~mods and cleans stale QartuGame files', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-mods-direct-'));
  try {
    const gameRoot = path.join(tmpRoot, 'I Have No Change');
    const modsDir = path.join(gameRoot, 'IHaveNoChange', 'Content', 'Paks', '~mods');
    const basePakDir = path.join(gameRoot, 'IHaveNoChange', 'Content', 'Paks');
    const buildDir = path.join(tmpRoot, 'builds', 'b1');
    const backupsDir = path.join(tmpRoot, 'backups');
    fs.mkdirSync(basePakDir, { recursive: true });
    fs.mkdirSync(buildDir, { recursive: true });
    fs.mkdirSync(backupsDir, { recursive: true });

    // Base pak must remain untouched; ~mods does not exist yet
    fs.writeFileSync(path.join(basePakDir, 'IHaveNoChange-Windows.pak'), 'BASE');

    // Prepare .pak + companion .utoc + .ucas artifacts
    const pakFile = path.join(buildDir, 'zzz_QartuGame_TEST_0002_I_Have_No_Change_ka_P.pak');
    const utocFile = path.join(buildDir, 'zzz_QartuGame_TEST_0002_I_Have_No_Change_ka_P.utoc');
    const ucasFile = path.join(buildDir, 'zzz_QartuGame_TEST_0002_I_Have_No_Change_ka_P.ucas');
    fs.writeFileSync(pakFile, 'PAK_DATA_123');
    fs.writeFileSync(utocFile, 'UTOC_DATA_456');
    fs.writeFileSync(ucasFile, 'UCAS_DATA_789');

    // First deploy creates ~mods and copies all 3 artifacts
    const build1: BuildHistoryEntry = {
      id: 'b1',
      projectId: 'p1',
      version: 'test-2',
      builtAt: new Date().toISOString(),
      outputPath: pakFile,
      outputDir: buildDir,
      sizeBytes: 39,
      dryRun: false,
      textCoveragePct: 50,
      fontCoveragePct: 100,
      audioCoveragePct: null,
      status: 'success',
      filesCreated: [path.basename(pakFile)],
      warnings: [],
      outputFormat: 'pak',
    };
    const res1 = installBuiltArtifactsIntoModsFolder({
      projectId: 'p1',
      build: build1,
      targetModsDir: modsDir,
      backupsRoot: backupsDir,
      gameVersion: 'UE5',
    });
    assert.equal(res1.installedModsDir, path.resolve(modsDir));
    assert.equal(res1.effectiveGameDir, path.resolve(gameRoot));
    assert.equal(res1.installedFiles.length, 3);
    assert.equal(fs.readFileSync(path.join(modsDir, path.basename(pakFile)), 'utf-8'), 'PAK_DATA_123');
    assert.equal(fs.readFileSync(path.join(modsDir, path.basename(utocFile)), 'utf-8'), 'UTOC_DATA_456');
    assert.equal(fs.readFileSync(path.join(modsDir, path.basename(ucasFile)), 'utf-8'), 'UCAS_DATA_789');

    // Add a third-party mod that must NEVER be touched
    fs.writeFileSync(path.join(modsDir, 'zzz_Tranzio_keep_P.pak'), 'KEEP_ME');

    // Second deploy replaces stale QartuGame .pak/.utoc/.ucas while preserving base + third-party mods
    const buildDir2 = path.join(tmpRoot, 'builds', 'b2');
    fs.mkdirSync(buildDir2, { recursive: true });
    const pak2 = path.join(buildDir2, 'zzz_QartuGame_TEST_0003_I_Have_No_Change_ka_P.pak');
    const utoc2 = path.join(buildDir2, 'zzz_QartuGame_TEST_0003_I_Have_No_Change_ka_P.utoc');
    fs.writeFileSync(pak2, 'PAK_V2');
    fs.writeFileSync(utoc2, 'UTOC_V2');
    const build2: BuildHistoryEntry = {
      ...build1,
      id: 'b2',
      outputPath: pak2,
      outputDir: buildDir2,
      filesCreated: [path.basename(pak2), path.basename(utoc2)],
    };
    const res2 = installBuiltArtifactsIntoModsFolder({
      projectId: 'p1',
      build: build2,
      targetModsDir: modsDir,
      backupsRoot: backupsDir,
      gameVersion: 'UE5',
    });

    assert.equal(fs.existsSync(path.join(modsDir, path.basename(pakFile))), false);
    assert.equal(fs.existsSync(path.join(modsDir, path.basename(utocFile))), false);
    assert.equal(fs.existsSync(path.join(modsDir, path.basename(ucasFile))), false);
    assert.equal(fs.readFileSync(path.join(modsDir, path.basename(pak2)), 'utf-8'), 'PAK_V2');
    assert.equal(fs.readFileSync(path.join(modsDir, path.basename(utoc2)), 'utf-8'), 'UTOC_V2');
    assert.equal(fs.readFileSync(path.join(modsDir, 'zzz_Tranzio_keep_P.pak'), 'utf-8'), 'KEEP_ME');
    assert.equal(fs.readFileSync(path.join(basePakDir, 'IHaveNoChange-Windows.pak'), 'utf-8'), 'BASE');

    // Verified SHA-256 restore removes build2 and restores build1's .pak/.utoc/.ucas
    const restored = executeVerifiedRestore({
      gameDir: res2.effectiveGameDir,
      backupsRoot: backupsDir,
      restorePoint: res2.restorePoint,
    });
    assert.equal(restored.filesRemoved, 2);
    assert.equal(restored.filesRestored, 3);
    assert.equal(fs.readFileSync(path.join(modsDir, path.basename(pakFile)), 'utf-8'), 'PAK_DATA_123');
    assert.equal(fs.readFileSync(path.join(modsDir, path.basename(utocFile)), 'utf-8'), 'UTOC_DATA_456');
    assert.equal(fs.readFileSync(path.join(modsDir, path.basename(ucasFile)), 'utf-8'), 'UCAS_DATA_789');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('11. mergeTranslationsIntoSourceLocres preserves unrelated keys, duplicate text with distinct keys, and per-culture hashes', () => {
  const originalEn = writeLocresOptimizedV3([
    { namespace: '', key: 'BTN_PLAY', sourceStringHash: 0x11111111, sourceText: 'Start', value: 'Start' },
    { namespace: '', key: 'BTN_RESUME', sourceStringHash: 0x22222222, sourceText: 'Start', value: 'Start' },
    { namespace: 'System', key: 'UNRELATED_KEY', sourceStringHash: 0x33333333, sourceText: 'Keep me', value: 'Keep me' },
  ]);

  const merged = mergeTranslationsIntoSourceLocres(originalEn, [
    { namespace: '', key: 'BTN_PLAY', sourceStringHash: 0, value: 'დაწყება', sourceText: 'Start' },
    { namespace: '', key: 'BTN_RESUME', sourceStringHash: 0, value: 'გაგრძელება', sourceText: 'Start' },
  ]);

  assert.equal(merged.matchedCount, 2);
  assert.equal(merged.preservedOriginalCount, 1);

  const mergedBytes = writeLocresOptimizedV3(merged.entries);
  const parsed = parseLocres(mergedBytes);
  assert.equal(parsed.entries.length, 3);
  assert.equal(parsed.entries.find((e) => e.key === 'BTN_PLAY')?.value, 'დაწყება');
  assert.equal(parsed.entries.find((e) => e.key === 'BTN_PLAY')?.sourceStringHash, 0x11111111);
  assert.equal(parsed.entries.find((e) => e.key === 'BTN_RESUME')?.value, 'გაგრძელება');
  assert.equal(parsed.entries.find((e) => e.key === 'BTN_RESUME')?.sourceStringHash, 0x22222222);
  assert.equal(parsed.entries.find((e) => e.key === 'UNRELATED_KEY')?.value, 'Keep me');
  assert.equal(parsed.entries.find((e) => e.key === 'UNRELATED_KEY')?.sourceStringHash, 0x33333333);
});

test('12. verifyLocresRoundTrip passes on valid v3 output and catches altered or missing keys', () => {
  const bytes = writeLocresOptimizedV3([
    { namespace: '', key: 'A', sourceStringHash: 0, sourceText: 'Play', value: 'თამაში' },
    { namespace: 'Menu', key: 'B', sourceStringHash: 0, sourceText: 'Settings', value: 'პარამეტრები' },
  ]);

  const okRes = verifyLocresRoundTrip(bytes, [
    { namespace: '', key: 'A', sourceStringHash: 0, value: 'თამაში' },
    { namespace: 'Menu', key: 'B', sourceStringHash: 0, value: 'პარამეტრები' },
  ]);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.reopenedCount, 2);
  assert.equal(okRes.missingKeys.length, 0);
  assert.equal(okRes.mismatchedValues.length, 0);

  const badRes = verifyLocresRoundTrip(bytes, [
    { namespace: '', key: 'A', sourceStringHash: 0, value: 'სხვა ტექსტი' },
    { namespace: 'Menu', key: 'MISSING', sourceStringHash: 0, value: 'არ არსებობს' },
  ]);
  assert.equal(badRes.ok, false);
  assert.equal(badRes.missingKeys.length, 1);
  assert.equal(badRes.mismatchedValues.length, 1);
});

test('13. selected_cultures, missing .locmeta, previewLocalizationOutputPaths, and 8-step verificationChecks stay honest about runtime status', () => {
  const paths = previewLocalizationOutputPaths({
    projectRoot: 'IHaveNoChange',
    targetName: 'Game',
    fileName: 'Game.locres',
    targetCulture: 'ka',
    strategy: 'selected_cultures',
    overrideCultures: ['en', 'ru'],
  });
  assert.deepEqual(paths, [
    'IHaveNoChange/Content/Localization/Game/en/Game.locres',
    'IHaveNoChange/Content/Localization/Game/ru/Game.locres',
  ]);

  const diag = diagnoseLocalizationActivation({
    targetCulture: 'ka',
    locresBytesWritten: 4096,
    locresEntriesWritten: 50,
    georgianEntriesCount: 50,
    pakMountPoint: '../../../',
    pakPath: 'zzz_QartuGame_TEST_0001_Game_ka_P.pak',
    projectRootPrefix: 'IHaveNoChange',
    localizationTargetName: 'Game',
    cultureActivationStrategy: 'selected_cultures',
    overrideCulture: 'en, ru',
    hasLocmeta: false,
    roundTripValidated: true,
    pakVerification: {
      reopened: true,
      pakPath: 'zzz_QartuGame_TEST_0001_Game_ka_P.pak',
      mountPoint: '../../../',
      pakVersion: 'V11',
      entryCount: 2,
      locresPaths: paths,
      fontPaths: [],
      duplicatePaths: [],
      unexpectedRoots: [],
      missingExpectedPaths: [],
    },
    inGameVerified: false,
  });

  assert.equal(diag.verificationChecks?.length, 8);
  const runtimeCheck = diag.verificationChecks?.find((c) => c.id === 'runtime_verified');
  assert.equal(runtimeCheck?.status, 'pending');
  assert.equal(diag.inGameVerified, false);
  assert.ok(diag.issuesEn.some((m) => m.includes('.locmeta')));
});

test('14. GitHub Actions workflow uses Node 24 actions and package.json declares electron/electron-builder explicitly', () => {
  const workflowPath = path.resolve('.github/workflows/build-windows.yml');
  const workflow = fs.readFileSync(workflowPath, 'utf-8');
  assert.ok(workflow.includes('actions/checkout@v7'));
  assert.ok(workflow.includes('actions/setup-node@v5'));
  assert.ok(workflow.includes('actions/setup-dotnet@v6'));
  assert.ok(workflow.includes('actions/upload-artifact@v7'));
  assert.ok(workflow.includes('softprops/action-gh-release@v3'));
  assert.equal(workflow.includes('actions/checkout@v4'), false);
  assert.equal(workflow.includes('actions/setup-dotnet@v4'), false);
  assert.equal(workflow.includes('actions/upload-artifact@v4'), false);
  assert.equal(workflow.includes('softprops/action-gh-release@v2'), false);
  assert.equal(workflow.includes('npm install --save-dev'), false);
  assert.ok(workflow.includes('npm ci --no-audit --no-fund'));

  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf-8')) as {
    devDependencies?: Record<string, string>;
  };
  assert.ok(pkg.devDependencies?.electron, 'electron must be declared in package.json devDependencies');
  assert.ok(pkg.devDependencies?.['electron-builder'], 'electron-builder must be declared in package.json devDependencies');
});

test('15. Positive-length CP-1252 ANSI FStrings in .locres decode cleanly without injecting U+FFFD, and round-trip detects literal U+FFFD', () => {
  // Craft a minimal valid v1 .locres whose positive-length string table entry contains CP-1252 bytes:
  // 0x93 (“), 0x48 (H), 0x69 (i), 0x94 (”), 0x96 (–), 0x85 (…) + NUL
  const magic = Buffer.from([
    0x0e, 0x14, 0x74, 0x75, 0x67, 0x4a, 0x03, 0xfc,
    0x4a, 0x15, 0x90, 0x9d, 0xc3, 0x37, 0x7f, 0x1b,
  ]);

  const cp1252Bytes = Buffer.from([0x93, 0x48, 0x69, 0x94, 0x96, 0x85, 0x00]); // “Hi”–…\0
  const body = Buffer.concat([
    Buffer.from([0x01, 0x00, 0x00, 0x00]), // namespaceCount = 1
    Buffer.from([0x00, 0x00, 0x00, 0x00]), // ns = "" (len 0)
    Buffer.from([0x01, 0x00, 0x00, 0x00]), // keyCount = 1
    Buffer.from([0x03, 0x00, 0x00, 0x00]), // key len = 3
    Buffer.from('K1\0', 'ascii'),
    Buffer.from([0x00, 0x00, 0x00, 0x00]), // hash = 0
    Buffer.from([0x00, 0x00, 0x00, 0x00]), // stringIndex = 0
  ]);

  const headerSize = 16 + 1 + 8;
  const header = Buffer.alloc(headerSize);
  magic.copy(header, 0);
  header.writeUInt8(1, 16); // Compact v1
  header.writeBigInt64LE(BigInt(headerSize + body.byteLength), 17);

  const strLenBuf = Buffer.alloc(4);
  strLenBuf.writeInt32LE(cp1252Bytes.length, 0);
  const strTable = Buffer.concat([
    Buffer.from([0x01, 0x00, 0x00, 0x00]), // strCount = 1
    strLenBuf,
    cp1252Bytes,
  ]);

  const locresBuf = Buffer.concat([header, body, strTable]);
  const parsed = parseLocres(locresBuf);
  assert.equal(parsed.entries.length, 1);
  assert.equal(parsed.entries[0].value.includes('\uFFFD'), false);
  assert.ok(parsed.entries[0].value.includes('Hi'));

  // Round-trip & validateCompiledBuildOutput catch literal U+FFFD if ever present
  const poisonedBytes = writeLocresOptimizedV3([
    { namespace: '', key: 'BAD', sourceStringHash: 0, value: 'ტექსტი \uFFFD შეცდომა' },
  ]);
  const rt = verifyLocresRoundTrip(poisonedBytes, [
    { namespace: '', key: 'BAD', sourceStringHash: 0, value: 'ტექსტი \uFFFD შეცდომა' },
  ]);
  assert.equal(rt.replacementCharCount, 1);
  assert.deepEqual(rt.replacementCharKeys, ['::BAD']);
});


