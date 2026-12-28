import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  filterDetectedUnrealGames,
  fingerprintGameDirectory,
  inspectGameDirectory,
  isSteamNonGameEntry,
  parseEpicManifestItem,
} from '../electron/services/gameDetector.js';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(filePath: string, content = ''): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf-8');
}

test('fingerprintGameDirectory verifies UE4 PAK layout with Build.version and Shipping exe', () => {
  const dir = makeTempDir('qg_ue4_');
  try {
    writeFile(
      path.join(dir, 'Engine', 'Build', 'Build.version'),
      JSON.stringify({ MajorVersion: 4, MinorVersion: 27, PatchVersion: 2 }),
    );
    writeFile(path.join(dir, 'MyGame', 'Binaries', 'Win64', 'MyGame-Win64-Shipping.exe'));
    writeFile(path.join(dir, 'MyGame', 'Content', 'Paks', 'pakchunk0-WindowsNoEditor.pak'));

    const fp = fingerprintGameDirectory(dir);
    assert.equal(fp.compatibilityState, 'verified_ue4');
    assert.equal(fp.engine, 'UE4');
    assert.equal(fp.engineVersion, '4.27.2');
    assert.equal(fp.packagingProfile, 'pak');
    assert.ok(fp.confidenceScore >= 45);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fingerprintGameDirectory verifies UE5 mixed PAK + IoStore layout', () => {
  const dir = makeTempDir('qg_ue5_');
  try {
    writeFile(
      path.join(dir, 'Engine', 'Build', 'Build.version'),
      JSON.stringify({ MajorVersion: 5, MinorVersion: 4, PatchVersion: 1 }),
    );
    writeFile(path.join(dir, 'EchoGame', 'Content', 'Paks', 'EchoGame-Windows.pak'));
    writeFile(path.join(dir, 'EchoGame', 'Content', 'Paks', 'EchoGame-Windows.utoc'));
    writeFile(path.join(dir, 'EchoGame', 'Content', 'Paks', 'EchoGame-Windows.ucas'));

    const fp = fingerprintGameDirectory(dir);
    assert.equal(fp.compatibilityState, 'verified_ue5');
    assert.equal(fp.engine, 'UE5');
    assert.equal(fp.packagingProfile, 'mixed_pak_iostore');
    assert.equal(fp.hasIoStore, true);
    assert.equal(fp.hasPak, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fingerprintGameDirectory NEVER classifies bare .pak or Unity/Godot games as Unreal', () => {
  const barePakDir = makeTempDir('qg_bare_pak_');
  const unityDir = makeTempDir('qg_unity_');
  const godotDir = makeTempDir('qg_godot_');
  try {
    writeFile(path.join(barePakDir, 'data.pak'), 'not unreal');
    const bareFp = fingerprintGameDirectory(barePakDir);
    assert.equal(bareFp.compatibilityState, 'unsupported_engine');
    assert.equal(bareFp.engine, 'Unknown');
    assert.ok(bareFp.signals.includes('bare_pak_without_ue_layout'));

    const inspectedBare = inspectGameDirectory(barePakDir);
    assert.equal(inspectedBare.engine, 'Unknown');

    writeFile(path.join(unityDir, 'UnityPlayer.dll'));
    writeFile(path.join(unityDir, 'Game_Data', 'globalgamemanagers'));
    writeFile(path.join(unityDir, 'assets.pak'));
    const unityFp = fingerprintGameDirectory(unityDir);
    assert.equal(unityFp.compatibilityState, 'unsupported_engine');
    assert.equal(unityFp.nonUnrealEngine, 'Unity');

    writeFile(path.join(godotDir, 'project.godot'));
    writeFile(path.join(godotDir, 'game.pck'));
    const godotFp = fingerprintGameDirectory(godotDir);
    assert.equal(godotFp.compatibilityState, 'unsupported_engine');
    assert.equal(godotFp.nonUnrealEngine, 'Godot');
  } finally {
    fs.rmSync(barePakDir, { recursive: true, force: true });
    fs.rmSync(unityDir, { recursive: true, force: true });
    fs.rmSync(godotDir, { recursive: true, force: true });
  }
});

test('fingerprintGameDirectory handles inaccessible/missing directories cleanly', () => {
  const fp = fingerprintGameDirectory(path.join(os.tmpdir(), 'does_not_exist_qg_999999'));
  assert.equal(fp.compatibilityState, 'inaccessible');
  assert.equal(fp.engine, 'Unknown');
});

test('Steam & Epic non-game filtering excludes redistributables, runtimes, soundtracks, and incomplete installs', () => {
  assert.equal(isSteamNonGameEntry('228980', 'Steamworks Common Redistributables'), true);
  assert.equal(isSteamNonGameEntry('1628350', 'Steam Linux Runtime 3.0'), true);
  assert.equal(isSteamNonGameEntry('99999', 'My Game Soundtrack'), true);
  assert.equal(isSteamNonGameEntry('648390', "Marie's Room"), false);

  const incompleteEpic = parseEpicManifestItem(
    JSON.stringify({
      DisplayName: 'Half Installed',
      InstallLocation: 'C:/Epic/Half',
      bIsIncompleteInstall: true,
    }),
  );
  assert.equal(incompleteEpic, null);

  const toolEpic = parseEpicManifestItem(
    JSON.stringify({
      DisplayName: 'Unreal Engine 5.4',
      InstallLocation: 'C:/Epic/UE_5.4',
      AppName: 'UE_5.4',
      AppCategories: ['engines'],
      bIsIncompleteInstall: false,
    }),
  );
  assert.equal(toolEpic?.isNonGame, true);

  const realGameEpic = parseEpicManifestItem(
    JSON.stringify({
      DisplayName: 'Example UE5 Game',
      InstallLocation: 'C:/Epic/ExampleUE5',
      AppName: 'ExampleUE5App',
      CatalogItemId: 'cat_12345',
      AppCategories: ['games', 'applications'],
      bIsIncompleteInstall: false,
    }),
  );
  assert.equal(realGameEpic?.isNonGame, false);
  assert.equal(realGameEpic?.catalogItemId, 'cat_12345');
  assert.equal(realGameEpic?.appName, 'ExampleUE5App');
});

test('filterDetectedUnrealGames returns only verified UE4/UE5 by default and optionally includes uncertain', () => {
  const sample = [
    { name: 'UE4 Game', gameDir: '/a', platform: 'steam' as const, compatibilityState: 'verified_ue4' as const },
    { name: 'UE5 Game', gameDir: '/b', platform: 'epic' as const, compatibilityState: 'verified_ue5' as const },
    { name: 'Maybe UE', gameDir: '/c', platform: 'steam' as const, compatibilityState: 'possible_unreal' as const },
    { name: 'Unity Game', gameDir: '/d', platform: 'steam' as const, compatibilityState: 'unsupported_engine' as const },
    { name: 'Missing', gameDir: '/e', platform: 'epic' as const, compatibilityState: 'inaccessible' as const },
  ];

  const defaultList = filterDetectedUnrealGames(sample);
  assert.deepEqual(defaultList.map((g) => g.name), ['UE4 Game', 'UE5 Game']);

  const withUncertain = filterDetectedUnrealGames(sample, { includeUncertain: true });
  assert.deepEqual(withUncertain.map((g) => g.name), ['UE4 Game', 'UE5 Game', 'Maybe UE']);
});
