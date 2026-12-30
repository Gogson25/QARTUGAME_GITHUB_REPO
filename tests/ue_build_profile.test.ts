import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  detectUeBuildStrategyProfile,
  inferRetocVersionFromHints,
  resolvePakParamsFromContainers,
  resolveRecommendedPakFileName,
} from '../electron/services/ueBuildProfile.js';

function safeRemove(dir: string) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup failures
  }
}

test('detectUeBuildStrategyProfile detects sfpaks + startuppackages cache architecture (Days Gone style)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-ue-sfpaks-'));
  try {
    const paksDir = path.join(tmp, 'BendGame', 'Content', 'Paks');
    const sfpaksDir = path.join(tmp, 'BendGame', 'Content', 'sfpaks');
    fs.mkdirSync(paksDir, { recursive: true });
    fs.mkdirSync(sfpaksDir, { recursive: true });
    fs.writeFileSync(path.join(sfpaksDir, 'startuppackages.pak'), Buffer.alloc(16));

    const profile = detectUeBuildStrategyProfile({
      gameDir: tmp,
      gameName: 'OpenWorldSurvival',
      basePakVersion: 'V8',
      hasGameLocres: true,
    });

    assert.equal(profile.archetype, 'ue4_sfpaks_override');
    assert.equal(profile.hasSfpaksCache, true);
    assert.equal(profile.hasStartupPackagesPak, true);
    assert.equal(profile.recommendedPakVersion, 'V8');
    assert.equal(profile.recommendedLocresVersion, 2);
    assert.equal(profile.recommendedInstallSubdir, 'BendGame/Content/Paks');
    assert.ok(profile.alternativeInstallSubdirs.some((p) => p.includes('Saved\\Paks')));
  } finally {
    safeRemove(tmp);
  }
});

test('detectUeBuildStrategyProfile detects custom binary .bin + SQLiteDB architecture (Hogwarts Legacy style)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-ue-custombin-'));
  try {
    const locDir = path.join(tmp, 'Phoenix', 'Content', 'Localization', 'WIN64');
    const dbDir = path.join(tmp, 'Phoenix', 'Content', 'SQLiteDB');
    const paksDir = path.join(tmp, 'Phoenix', 'Content', 'Paks');
    fs.mkdirSync(locDir, { recursive: true });
    fs.mkdirSync(dbDir, { recursive: true });
    fs.mkdirSync(paksDir, { recursive: true });
    fs.writeFileSync(path.join(locDir, 'MAIN-enUS.bin'), Buffer.alloc(32));
    fs.writeFileSync(path.join(dbDir, 'PhoenixShipData.sqlite'), Buffer.alloc(32));
    fs.writeFileSync(path.join(paksDir, 'pakchunk0-WindowsNoEditor.utoc'), Buffer.alloc(32));
    fs.writeFileSync(path.join(paksDir, 'pakchunk0-WindowsNoEditor.ucas'), Buffer.alloc(32));

    const profile = detectUeBuildStrategyProfile({
      gameDir: tmp,
      gameName: 'MagicSchool',
      basePakVersion: 'V11',
      hasGameLocres: false,
    });

    assert.equal(profile.archetype, 'ue_custom_binary_loc');
    assert.equal(profile.containerMode, 'custom_binary_required');
    assert.equal(profile.extractionPriority[0], 'custom_binary');
    assert.ok(profile.customLocalizationContainers.some((c) => c.kind === 'win64_bin'));
    assert.ok(profile.customLocalizationContainers.some((c) => c.kind === 'sqlite_db'));
    assert.ok(profile.blockers.some((b) => b.includes('.bin')));
    assert.ok(profile.notes.some((n) => n.toLowerCase().includes('sqlite')));
  } finally {
    safeRemove(tmp);
  }
});

test('detectUeBuildStrategyProfile detects UE5 IoStore Zen + pakchunk naming + .sig files', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-ue-iostore-'));
  try {
    const paksDir = path.join(tmp, 'MyUE5Title', 'Content', 'Paks');
    fs.mkdirSync(paksDir, { recursive: true });
    fs.writeFileSync(path.join(paksDir, 'pakchunk0-Windows.pak'), Buffer.alloc(16));
    fs.writeFileSync(path.join(paksDir, 'pakchunk0-Windows.utoc'), Buffer.alloc(16));
    fs.writeFileSync(path.join(paksDir, 'pakchunk0-Windows.ucas'), Buffer.alloc(16));
    fs.writeFileSync(path.join(paksDir, 'pakchunk0-Windows.sig'), Buffer.alloc(16));

    const profile = detectUeBuildStrategyProfile({
      gameDir: tmp,
      gameName: 'MyUE5Title',
      engineVersion: '5.3',
      basePakVersion: 'V11',
      hasGameLocres: true,
    });

    assert.equal(profile.archetype, 'ue_iostore_zen');
    assert.equal(profile.containerMode, 'pak_plus_iostore');
    assert.equal(profile.hasIoStore, true);
    assert.equal(profile.requiresSignatureBypass, true);
    assert.equal(profile.signatureFilesFound, 1);
    assert.equal(profile.pakNamingMode, 'pakchunk_p');
    assert.equal(profile.recommendedRetocVersion, 'UE5_3');
    assert.equal(profile.detectedPlatformSuffix, 'Windows');
    assert.equal(
      resolveRecommendedPakFileName({ profile, projectName: 'MyUE5Title', targetLang: 'ka' }),
      'pakchunk99-Windows_QartuGame_ka_P.pak',
    );
  } finally {
    safeRemove(tmp);
  }
});

test('detectUeBuildStrategyProfile detects Blueprint FText (no Game.locres) UE4.18 architecture', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-ue-bp-'));
  try {
    const paksDir = path.join(tmp, 'NarrativeRoom', 'Content', 'Paks');
    fs.mkdirSync(paksDir, { recursive: true });
    fs.writeFileSync(path.join(paksDir, 'NarrativeRoom-WindowsNoEditor.pak'), Buffer.alloc(16));

    const profile = detectUeBuildStrategyProfile({
      gameDir: tmp,
      gameName: 'NarrativeRoom',
      basePakVersion: 'V4',
      hasGameLocres: false,
      blueprintEntryCount: 478,
    });

    assert.equal(profile.archetype, 'ue_blueprint_ftext');
    assert.equal(profile.recommendedPakVersion, 'V4');
    assert.equal(profile.recommendedLocresVersion, 1);
    assert.equal(profile.extractionPriority[0], 'blueprint_ftext');
    assert.equal(profile.pakNamingMode, 'zzz_patch_p');
    assert.equal(
      resolveRecommendedPakFileName({ profile, projectName: 'NarrativeRoom', targetLang: 'ka' }),
      'zzz_QartuGame_NarrativeRoom_ka_P.pak',
    );
  } finally {
    safeRemove(tmp);
  }
});

test('detectUeBuildStrategyProfile detects loose-only localization and anti-cheat blocker', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-ue-loose-'));
  try {
    const locDir = path.join(tmp, 'IndieGame', 'Content', 'Localization', 'Game', 'en');
    fs.mkdirSync(locDir, { recursive: true });
    fs.writeFileSync(path.join(locDir, 'Game.locres'), Buffer.alloc(16));

    const profile = detectUeBuildStrategyProfile({
      gameDir: tmp,
      gameName: 'IndieGame',
      hasGameLocres: true,
      antiCheatDetected: true,
      antiCheatName: 'EasyAntiCheat',
    });

    assert.equal(profile.archetype, 'ue_loose_localization');
    assert.equal(profile.containerMode, 'loose_only');
    assert.ok(profile.antiCheatWarning?.includes('EasyAntiCheat'));
    assert.ok(profile.blockers.some((b) => b.includes('EasyAntiCheat')));
  } finally {
    safeRemove(tmp);
  }
});

test('inferRetocVersionFromHints and resolvePakParamsFromContainers handle UE4/UE5 versions cleanly', () => {
  assert.equal(inferRetocVersionFromHints({ engineVersion: 'UE4.27' }), 'UE4_27');
  assert.equal(inferRetocVersionFromHints({ engineVersion: '5.1' }), 'UE5_1');
  assert.equal(inferRetocVersionFromHints({ engineVersion: '5.4.2' }), 'UE5_4');
  assert.equal(inferRetocVersionFromHints({ basePakVersion: 'V11' }), 'UE5_3');
  assert.equal(inferRetocVersionFromHints({ basePakVersion: 'V10' }), 'UE4_27');

  const resolved = resolvePakParamsFromContainers([
    { relativePath: 'pak0.pak', format: 'pak', encrypted: true },
    { relativePath: 'pak1.pak', format: 'pak', encrypted: false, pakVersion: 11, mountPoint: '../../../MyGame' },
  ]);
  assert.deepEqual(resolved, { pakVersion: 'V11', mountPoint: '../../../MyGame/' });
});
