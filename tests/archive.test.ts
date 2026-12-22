import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  classifyArchiveEntryType,
  classifyArchiveError,
  toArchiveEntry,
  validateArchiveEntryPath,
} from '../electron/services/archiveService.js';
import { inspectGameDirectory } from '../electron/services/gameDetector.js';
import { classifyExtension, UnrealEngineAdapter } from '../electron/services/unrealAdapter.js';

test('classifyExtension treats .pak as selectable PAK_ARCHIVE (never OTHER)', () => {
  const withRepak = classifyExtension('.pak', { repakInstalled: true });
  assert.equal(withRepak.category, 'archive');
  assert.equal(withRepak.resourceType, 'PAK_ARCHIVE');
  assert.equal(withRepak.supported, true);
  assert.equal(withRepak.supportLevel, 'full');
  assert.equal(withRepak.archiveStatus, 'ready_to_inspect');
  assert.ok(withRepak.diagnosticReason && withRepak.diagnosticReason.length > 0);

  const withoutRepak = classifyExtension('.pak', { repakInstalled: false });
  assert.equal(withoutRepak.category, 'archive');
  assert.equal(withoutRepak.resourceType, 'PAK_ARCHIVE');
  assert.equal(withoutRepak.supported, true);
  assert.equal(withoutRepak.supportLevel, 'partial');
  assert.equal(withoutRepak.archiveStatus, 'repak_not_installed');
  assert.match(withoutRepak.diagnosticReason ?? '', /RePak/i);
});

test('classifyExtension treats .utoc and .ucas as selectable IOSTORE_CONTAINER', () => {
  for (const ext of ['.utoc', '.ucas']) {
    const res = classifyExtension(ext, { retocInstalled: true });
    assert.equal(res.category, 'archive');
    assert.equal(res.resourceType, 'IOSTORE_CONTAINER');
    assert.equal(res.supported, true);
    assert.equal(res.archiveStatus, 'ready_to_inspect');
  }
});

test('classifyExtension assigns resourceType and diagnosticReason to partial assets', () => {
  const uasset = classifyExtension('.uasset');
  assert.equal(uasset.resourceType, 'UNREAL_ASSET');
  assert.equal(uasset.supportLevel, 'partial');
  assert.match(uasset.diagnosticReason ?? '', /QartuUeHelper|CUE4Parse|UAssetAPI/i);

  const ufont = classifyExtension('.ufont');
  assert.equal(ufont.resourceType, 'FONT_RESOURCE');
  assert.equal(ufont.supportLevel, 'partial');
  assert.ok(ufont.diagnosticReason);

  const locres = classifyExtension('.locres');
  assert.equal(locres.resourceType, 'LOCALIZATION_RESOURCE');
  assert.equal(locres.supportLevel, 'full');
});

test('classifyArchiveEntryType maps common Unreal entries accurately', () => {
  assert.equal(classifyArchiveEntryType('.locres'), 'LOCALIZATION_RESOURCE');
  assert.equal(classifyArchiveEntryType('.po'), 'LOCALIZATION_RESOURCE');
  assert.equal(classifyArchiveEntryType('.ttf'), 'FONT_RESOURCE');
  assert.equal(classifyArchiveEntryType('.otf'), 'FONT_RESOURCE');
  assert.equal(classifyArchiveEntryType('.ufont'), 'FONT_RESOURCE');
  assert.equal(classifyArchiveEntryType('.wav'), 'AUDIO_RESOURCE');
  assert.equal(classifyArchiveEntryType('.ogg'), 'AUDIO_RESOURCE');
  assert.equal(classifyArchiveEntryType('.csv'), 'TEXT_RESOURCE');
  assert.equal(classifyArchiveEntryType('.json'), 'TEXT_RESOURCE');
  assert.equal(classifyArchiveEntryType('.uasset'), 'UNREAL_ASSET');
  assert.equal(classifyArchiveEntryType('.uexp'), 'UNREAL_ASSET');
  assert.equal(classifyArchiveEntryType('.pak'), 'PAK_ARCHIVE');
  assert.equal(classifyArchiveEntryType('.utoc'), 'IOSTORE_CONTAINER');
  assert.equal(classifyArchiveEntryType('.xyz'), 'OTHER');
});

test('classifyArchiveError differentiates real RePak failure conditions', () => {
  assert.equal(classifyArchiveError('', '', null, false, 'RePak').status, 'repak_not_installed');
  assert.equal(
    classifyArchiveError('Error: archive is encrypted, missing AES key', '', 1, true, 'RePak').status,
    'encryption_key_required',
  );
  assert.equal(
    classifyArchiveError('Error: Oodle compression requires oo2core_9_win64.dll', '', 1, true, 'RePak').status,
    'missing_compression_dependency',
  );
  assert.equal(
    classifyArchiveError('Error: unsupported pak version V15', '', 1, true, 'RePak').status,
    'unsupported_version',
  );
  assert.equal(
    classifyArchiveError('Error: bad magic / truncated archive', '', 1, true, 'RePak').status,
    'corrupted_archive',
  );
  assert.equal(
    classifyArchiveError('Error: unexpected failure', '', 2, true, 'RePak').status,
    'inspection_failed',
  );
});

test('toArchiveEntry attaches resourceType and skips metadata lines', () => {
  const entry = toArchiveEntry('Game/Content/Localization/Game/en/Game.locres');
  assert.ok(entry);
  assert.equal(entry.name, 'Game.locres');
  assert.equal(entry.extension, '.locres');
  assert.equal(entry.resourceType, 'LOCALIZATION_RESOURCE');
  assert.equal(toArchiveEntry('mount point: ../../../'), null);
  assert.equal(toArchiveEntry('Game/Content/'), null);
});

test('validateArchiveEntryPath blocks path traversal and absolute prefixes', () => {
  const base = path.join(os.tmpdir(), 'qartu_safe_out');
  assert.throws(() => validateArchiveEntryPath(base, '../escape.locres'));
  assert.throws(() => validateArchiveEntryPath(base, 'C:/Windows/System32/bad.dll'));
  assert.throws(() => validateArchiveEntryPath(base, 'foo\0bar.locres'));
  const ok = validateArchiveEntryPath(base, 'Game/Content/Localization/Game.locres');
  assert.ok(ok.startsWith(path.resolve(base)));
});

test('inspectGameDirectory and UnrealEngineAdapter.scan detect main and ~mods .pak files as archives', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu_pak_scan_'));
  try {
    const paksDir = path.join(tmpRoot, 'TestGame', 'Content', 'Paks');
    const modsDir = path.join(paksDir, '~mods');
    const tranzioDir = path.join(tmpRoot, '.tranzio');
    fs.mkdirSync(modsDir, { recursive: true });
    fs.mkdirSync(tranzioDir, { recursive: true });

    // Synthetic stub files only (NOT real game archives)
    fs.writeFileSync(path.join(paksDir, 'TestGame-Windows.pak'), Buffer.alloc(16));
    fs.writeFileSync(path.join(modsDir, 'zzz_Mod_ka_P.pak'), Buffer.alloc(16));
    fs.writeFileSync(path.join(tranzioDir, 'installed.json'), '{"ok":true}');

    const inspected = inspectGameDirectory(tmpRoot);
    assert.ok(inspected.archiveFormats?.includes('.pak'));
    assert.equal(inspected.engine, 'UE4');

    const adapter = new UnrealEngineAdapter();
    const { assets } = await adapter.scan('proj_test', tmpRoot);
    const pakAssets = assets.filter((a) => a.format === '.pak');
    assert.equal(pakAssets.length, 2);
    for (const pak of pakAssets) {
      assert.equal(pak.category, 'archive');
      assert.equal(pak.resourceType, 'PAK_ARCHIVE');
      assert.equal(pak.supported, true);
      assert.equal(pak.selected, true);
      assert.ok(pak.diagnosticReason);
    }

    const jsonAsset = assets.find((a) => a.relativePath.endsWith('installed.json'));
    assert.ok(jsonAsset);
    assert.equal(jsonAsset.category, 'text');
    assert.equal(jsonAsset.supportLevel, 'full');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
