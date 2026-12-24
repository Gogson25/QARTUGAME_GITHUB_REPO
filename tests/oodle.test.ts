import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  classifyArchiveError,
  parseRepakInfoOutput,
} from '../electron/services/archiveService.js';
import { QartuDatabase } from '../electron/services/database.js';
import { listDependencyStatuses } from '../electron/services/dependencyManager.js';
import {
  buildRepakSpawnEnv,
  clearOodleConfig,
  configureOodleDll,
  detectOodleLibraries,
  getOodleConfigState,
  inspectOodleDllFile,
  inspectPeBuffer,
  saveOodleTestOutcome,
} from '../electron/services/oodleService.js';

function makeSyntheticPeDll(
  machine: number,
  isDll: boolean,
  version?: [number, number, number, number],
): Buffer {
  const buf = Buffer.alloc(1024);
  // DOS MZ header + e_lfanew = 0x80
  buf.writeUInt16LE(0x5a4d, 0);
  buf.writeUInt32LE(0x80, 0x3c);

  // PE\0\0
  buf.writeUInt32LE(0x00004550, 0x80);
  buf.writeUInt16LE(machine, 0x80 + 4);
  buf.writeUInt16LE(1, 0x80 + 6); // NumberOfSections
  buf.writeUInt16LE(0x20, 0x80 + 20); // SizeOfOptionalHeader
  buf.writeUInt16LE(isDll ? 0x2000 : 0x0002, 0x80 + 22); // Characteristics

  // Optional header magic
  const optStart = 0x80 + 24;
  buf.writeUInt16LE(machine === 0x014c ? 0x010b : 0x020b, optStart);

  // Single section ".rsrc" pointing to raw offset 0x200, size 0x100
  const secStart = optStart + 0x20;
  buf.write('.rsrc\0\0\0', secStart, 'ascii');
  buf.writeUInt32LE(0x1000, secStart + 12); // VirtualAddress
  buf.writeUInt32LE(0x100, secStart + 16); // SizeOfRawData
  buf.writeUInt32LE(0x200, secStart + 20); // PointerToRawData

  if (version) {
    const [major, minor, build, rev] = version;
    const vsOff = 0x220;
    buf.writeUInt32LE(0xfeef04bd, vsOff); // VS_FIXEDFILEINFO signature
    buf.writeUInt32LE(((major & 0xffff) << 16) | (minor & 0xffff), vsOff + 8);
    buf.writeUInt32LE(((build & 0xffff) << 16) | (rev & 0xffff), vsOff + 12);
  }

  return buf;
}

test('inspectPeBuffer accurately decodes x64, x86, arm64, version info, and rejects non-PE/non-DLL', () => {
  const x64 = inspectPeBuffer(makeSyntheticPeDll(0x8664, true, [2, 9, 10, 0]));
  assert.equal(x64.valid, true);
  assert.equal(x64.architecture, 'x64');
  assert.equal(x64.isPE64, true);
  assert.equal(x64.isDll, true);
  assert.equal(x64.fileVersion, '2.9.10.0');

  const x86 = inspectPeBuffer(makeSyntheticPeDll(0x014c, true, [2, 7, 5, 0]));
  assert.equal(x86.valid, true);
  assert.equal(x86.architecture, 'x86');
  assert.equal(x86.isPE64, false);
  assert.equal(x86.fileVersion, '2.7.5.0');

  const arm64 = inspectPeBuffer(makeSyntheticPeDll(0xaa64, true));
  assert.equal(arm64.valid, true);
  assert.equal(arm64.architecture, 'arm64');

  const exeNotDll = inspectPeBuffer(makeSyntheticPeDll(0x8664, false));
  assert.equal(exeNotDll.valid, false);
  assert.match(exeNotDll.error ?? '', /IMAGE_FILE_DLL/);

  const corrupt = inspectPeBuffer(Buffer.from('not a dll at all'));
  assert.equal(corrupt.valid, false);
});

test('detectOodleLibraries finds multi-version game & UE Oodle DLLs read-only and flags x86 incompatible', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu_oodle_scan_'));
  try {
    const gameDir = path.join(tmpRoot, 'MyGame');
    const gameBin = path.join(gameDir, 'MyGame', 'Binaries', 'Win64');
    const ueDir = path.join(tmpRoot, 'EpicGames', 'UE_5.3', 'Engine', 'Binaries', 'ThirdParty', 'Oodle', 'Win64');
    fs.mkdirSync(gameBin, { recursive: true });
    fs.mkdirSync(ueDir, { recursive: true });

    const dll9Path = path.join(gameBin, 'oo2core_9_win64.dll');
    const dll8Path = path.join(ueDir, 'oo2core_8.dll');
    const dll32Path = path.join(gameDir, 'oo2core_7_win32.dll');
    const decoyPath = path.join(gameBin, 'steam_api64.dll');

    const dll9Buf = makeSyntheticPeDll(0x8664, true, [2, 9, 12, 0]);
    fs.writeFileSync(dll9Path, dll9Buf);
    fs.writeFileSync(dll8Path, makeSyntheticPeDll(0x8664, true, [2, 8, 4, 0]));
    fs.writeFileSync(dll32Path, makeSyntheticPeDll(0x014c, true, [2, 7, 1, 0]));
    fs.writeFileSync(decoyPath, makeSyntheticPeDll(0x8664, true));

    const detected = detectOodleLibraries(gameDir, [path.join(tmpRoot, 'EpicGames', 'UE_5.3')]);
    assert.equal(detected.candidates.length, 3);
    assert.equal(detected.searchedDirs.length, 2);

    const c9 = detected.candidates.find((c) => c.fileName === 'oo2core_9_win64.dll');
    const c8 = detected.candidates.find((c) => c.fileName === 'oo2core_8.dll');
    const c32 = detected.candidates.find((c) => c.fileName === 'oo2core_7_win32.dll');

    assert.ok(c9 && c9.compatible && c9.source === 'game_dir' && c9.fileVersion === '2.9.12.0');
    assert.ok(c8 && c8.compatible && c8.source === 'unreal_engine' && c8.oodleMajorVersion === '8');
    assert.ok(c32 && !c32.compatible && c32.architecture === 'x86');
    assert.match(c32.incompatibilityReason ?? '', /32-bit/i);

    // Ensure original game file was never modified
    assert.deepEqual(fs.readFileSync(dll9Path), dll9Buf);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('configureOodleDll rejects incompatible DLLs, stages valid x64 safely in toolsDir, persists in DB, and does not claim archive-verified prematurely', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu_oodle_cfg_'));
  let db: QartuDatabase | null = null;
  let dbReloaded: QartuDatabase | null = null;
  try {
    const toolsDir = path.join(tmpRoot, 'tools');
    const dataDir = path.join(tmpRoot, 'data');
    const gameDir = path.join(tmpRoot, 'Game');
    fs.mkdirSync(path.join(toolsDir, 'repak'), { recursive: true });
    fs.mkdirSync(gameDir, { recursive: true });

    db = new QartuDatabase(dataDir);
    await db.init();

    const x86Path = path.join(gameDir, 'oo2core_7_win32.dll');
    fs.writeFileSync(x86Path, makeSyntheticPeDll(0x014c, true, [2, 7, 1, 0]));
    const wrongNamePath = path.join(gameDir, 'random.dll');
    fs.writeFileSync(wrongNamePath, makeSyntheticPeDll(0x8664, true));
    const x64Path = path.join(gameDir, 'oo2core_9_win64.dll');
    fs.writeFileSync(x64Path, makeSyntheticPeDll(0x8664, true, [2, 9, 10, 0]));

    const rejectX86 = configureOodleDll(toolsDir, x86Path, db);
    assert.equal(rejectX86.ok, false);
    assert.equal(rejectX86.state.configured, false);

    const rejectName = configureOodleDll(toolsDir, wrongNamePath, db);
    assert.equal(rejectName.ok, false);
    assert.equal(rejectName.state.configured, false);

    const accept = configureOodleDll(toolsDir, x64Path, db);
    assert.equal(accept.ok, true);
    assert.equal(accept.state.configured, true);
    assert.equal(accept.state.compatible, true);
    assert.equal(accept.state.architecture, 'x64');
    assert.equal(accept.state.verificationState, 'dll_configured_untested');
    assert.ok(accept.state.stagedPath && accept.state.stagedPath.startsWith(path.resolve(toolsDir)));
    assert.equal(fs.existsSync(accept.state.stagedPath), true);

    // Dependency statuses must not claim archiveVerified until real PAK test passes
    const toolsBeforeTest = listDependencyStatuses(toolsDir, accept.state);
    const repakBefore = toolsBeforeTest.find((t) => t.id === 'repak');
    assert.ok(repakBefore);
    assert.equal(repakBefore.oodleNote, undefined);
    assert.equal(repakBefore.archiveVerified, false);

    // Persist across a fresh QartuDatabase instance
    db.close();
    dbReloaded = new QartuDatabase(dataDir);
    await dbReloaded.init();
    const persisted = getOodleConfigState(toolsDir, dbReloaded);
    assert.equal(persisted.configured, true);
    assert.equal(persisted.dllPath, path.resolve(x64Path));
    assert.equal(persisted.verificationState, 'dll_configured_untested');

    // Verify spawn env merges staged and DLL directories cleanly
    const env = buildRepakSpawnEnv(toolsDir, persisted);
    assert.ok((env.PATH ?? '').includes(path.dirname(persisted.stagedPath!)));

    // Simulate real archive test verification saving
    const verified = saveOodleTestOutcome(toolsDir, dbReloaded, {
      verificationState: 'verified_on_archive',
      lastTestedArchive: path.join(gameDir, 'Game-Windows.pak'),
      lastTestedAt: new Date().toISOString(),
    });
    assert.equal(verified.verificationState, 'verified_on_archive');
    const repakAfter = listDependencyStatuses(toolsDir, verified).find((t) => t.id === 'repak');
    assert.equal(repakAfter?.archiveVerified, true);

    // Clearing config removes staged copy inside toolsDir and leaves original game DLL intact
    const cleared = clearOodleConfig(toolsDir, dbReloaded);
    assert.equal(cleared.configured, false);
    assert.equal(cleared.verificationState, 'not_configured');
    assert.equal(fs.existsSync(accept.state.stagedPath), false);
    assert.equal(fs.existsSync(x64Path), true);
  } finally {
    db?.close();
    dbReloaded?.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('parseRepakInfoOutput and classifyArchiveError strictly separate Oodle, Zlib/None, and AES encryption', () => {
  const zlibInfo = parseRepakInfoOutput([
    'version: V11',
    'mount point: ../../../',
    'encrypted: false',
    'compression: Zlib',
    '120 entries',
  ].join('\n'));
  assert.equal(zlibInfo.requiresOodle, false);
  assert.equal(zlibInfo.warnings.length, 0);

  const oodleInfo = parseRepakInfoOutput([
    'version: V11',
    'mount point: ../../../',
    'encrypted: false',
    'compression: Oodle',
    '420 entries',
  ].join('\n'));
  assert.equal(oodleInfo.requiresOodle, true);

  const aesDiag = classifyArchiveError('Error: AES key required to decrypt index', '', 1, true, 'RePak');
  assert.equal(aesDiag.status, 'encryption_key_required');

  const oodleDiag = classifyArchiveError('Failed to decompress with Oodle (oo2core DLL missing)', '', 1, true, 'RePak');
  assert.equal(oodleDiag.status, 'missing_compression_dependency');
});

test('inspectOodleDllFile rejects missing files cleanly', () => {
  const res = inspectOodleDllFile(path.join(os.tmpdir(), 'does-not-exist-oo2core_9_win64.dll'));
  assert.equal(res.valid, false);
  assert.equal(res.compatible, false);
});
