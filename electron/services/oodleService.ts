import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  OodleArchitecture,
  OodleConfigState,
  OodleDllCandidate,
} from '../../src/shared/types.js';
import type { QartuDatabase } from './database.js';
import { getInstalledToolExecutable } from './dependencyManager.js';
import { assertPathInside } from './pathGuard.js';

const OODLE_FILENAME_RE = /^oo2core_.*\.dll$/i;
const SKIP_SCAN_DIRS = new Set([
  'node_modules',
  '.git',
  '$recycle.bin',
  'system volume information',
  '__macosx',
]);

export interface PeInspectionResult {
  valid: boolean;
  architecture: OodleArchitecture;
  isPE64: boolean;
  isDll: boolean;
  fileVersion?: string;
  error?: string;
}

/**
 * Pure-Node Portable Executable (PE/COFF) header & RT_VERSION parser.
 * Inspects DLL architecture (x64 vs x86 vs arm64) and VS_FIXEDFILEINFO version
 * safely in memory without executing external binaries or loading the DLL.
 */
export function inspectPeBuffer(buf: Buffer): PeInspectionResult {
  if (buf.length < 64) {
    return { valid: false, architecture: 'unknown', isPE64: false, isDll: false, error: 'File is smaller than DOS header (64 bytes).' };
  }
  const dosMagic = buf.readUInt16LE(0);
  if (dosMagic !== 0x5a4d) {
    return { valid: false, architecture: 'unknown', isPE64: false, isDll: false, error: 'Missing MZ DOS header; file is not a valid Windows PE binary.' };
  }

  const peOffset = buf.readUInt32LE(0x3c);
  if (peOffset < 64 || peOffset + 24 > buf.length) {
    return { valid: false, architecture: 'unknown', isPE64: false, isDll: false, error: 'Invalid PE header offset (e_lfanew).' };
  }

  const peSig = buf.readUInt32LE(peOffset);
  if (peSig !== 0x00004550) {
    return { valid: false, architecture: 'unknown', isPE64: false, isDll: false, error: 'Missing PE\\0\\0 signature.' };
  }

  const machine = buf.readUInt16LE(peOffset + 4);
  const numberOfSections = buf.readUInt16LE(peOffset + 6);
  const sizeOfOptionalHeader = buf.readUInt16LE(peOffset + 20);
  const characteristics = buf.readUInt16LE(peOffset + 22);
  const isDll = (characteristics & 0x2000) !== 0;

  let architecture: OodleArchitecture = 'unknown';
  let isPE64 = false;
  if (machine === 0x8664) {
    architecture = 'x64';
    isPE64 = true;
  } else if (machine === 0x014c) {
    architecture = 'x86';
    isPE64 = false;
  } else if (machine === 0xaa64) {
    architecture = 'arm64';
    isPE64 = true;
  }

  const optStart = peOffset + 24;
  if (sizeOfOptionalHeader >= 2 && optStart + 2 <= buf.length) {
    const optMagic = buf.readUInt16LE(optStart);
    if (optMagic === 0x020b) {
      isPE64 = true;
    } else if (optMagic === 0x010b) {
      isPE64 = false;
    }
  }

  const fileVersion = extractFixedFileVersion(buf, optStart, sizeOfOptionalHeader, numberOfSections);

  return {
    valid: isDll && architecture !== 'unknown',
    architecture,
    isPE64,
    isDll,
    fileVersion,
    error: !isDll ? 'PE binary does not carry IMAGE_FILE_DLL characteristic.' : undefined,
  };
}

function extractFixedFileVersion(
  buf: Buffer,
  optStart: number,
  sizeOfOptionalHeader: number,
  numberOfSections: number,
): string | undefined {
  const secTableStart = optStart + sizeOfOptionalHeader;
  const sections: Array<{ name: string; virtualAddr: number; rawSize: number; rawPtr: number }> = [];

  for (let i = 0; i < Math.min(numberOfSections, 96); i += 1) {
    const off = secTableStart + i * 40;
    if (off + 40 > buf.length) break;
    const rawName = buf.subarray(off, off + 8).toString('ascii').replace(/\0.*$/, '');
    const virtualAddr = buf.readUInt32LE(off + 12);
    const rawSize = buf.readUInt32LE(off + 16);
    const rawPtr = buf.readUInt32LE(off + 20);
    sections.push({ name: rawName, virtualAddr, rawSize, rawPtr });
  }

  // Locate .rsrc section for VS_FIXEDFILEINFO signature 0xFEEF04BD (LE: bd 04 ef fe)
  const rsrcSections = sections.filter((s) => s.name === '.rsrc');
  const searchRanges =
    rsrcSections.length > 0
      ? rsrcSections.map((s) => ({
          start: Math.max(0, s.rawPtr),
          end: Math.min(buf.length, s.rawPtr + s.rawSize),
        }))
      : [{ start: 0, end: Math.min(buf.length, 4 * 1024 * 1024) }];

  for (const range of searchRanges) {
    for (let pos = range.start; pos + 52 <= range.end; pos += 4) {
      if (buf.readUInt32LE(pos) === 0xfeef04bd) {
        const ms = buf.readUInt32LE(pos + 8);
        const ls = buf.readUInt32LE(pos + 12);
        const major = (ms >>> 16) & 0xffff;
        const minor = ms & 0xffff;
        const build = (ls >>> 16) & 0xffff;
        const rev = ls & 0xffff;
        return `${major}.${minor}.${build}.${rev}`;
      }
    }
  }
  return undefined;
}

export function extractOodleMajorFromFilename(fileName: string): string | undefined {
  const m = fileName.match(/^oo2core_(\d+)/i);
  return m ? m[1] : undefined;
}

export function isOodleDllFilename(fileName: string): boolean {
  return OODLE_FILENAME_RE.test(fileName.trim());
}

function computeFileSha256Sync(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toLowerCase();
}

export function inspectOodleDllFile(
  filePath: string,
  source: OodleDllCandidate['source'] = 'user_selected',
  sourceLabel?: string,
): OodleDllCandidate {
  const resolved = path.resolve(filePath);
  const fileName = path.basename(resolved);
  const label = sourceLabel ?? (source === 'game_dir' ? 'Game Directory' : source === 'unreal_engine' ? 'Unreal Engine' : source === 'app_runtime' ? 'QartuGame Runtime' : 'User Selected');
  const oodleMajorVersion = extractOodleMajorFromFilename(fileName);

  if (!fs.existsSync(resolved)) {
    return {
      filePath: resolved,
      fileName,
      source,
      sourceLabel: label,
      architecture: 'unknown',
      isPE64: false,
      compatible: false,
      incompatibilityReason: 'DLL file does not exist on disk.',
      oodleMajorVersion,
      sizeBytes: 0,
      valid: false,
      validationError: 'File not found.',
    };
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch (err) {
    return {
      filePath: resolved,
      fileName,
      source,
      sourceLabel: label,
      architecture: 'unknown',
      isPE64: false,
      compatible: false,
      incompatibilityReason: err instanceof Error ? err.message : 'Unable to stat DLL file.',
      oodleMajorVersion,
      sizeBytes: 0,
      valid: false,
      validationError: 'Unable to read file metadata.',
    };
  }

  if (!stat.isFile() || stat.size < 64) {
    return {
      filePath: resolved,
      fileName,
      source,
      sourceLabel: label,
      architecture: 'unknown',
      isPE64: false,
      compatible: false,
      incompatibilityReason: 'Selected path is not a valid binary DLL file.',
      oodleMajorVersion,
      sizeBytes: stat.size,
      valid: false,
      validationError: 'File is empty or not a regular file.',
    };
  }

  if (!isOodleDllFilename(fileName)) {
    return {
      filePath: resolved,
      fileName,
      source,
      sourceLabel: label,
      architecture: 'unknown',
      isPE64: false,
      compatible: false,
      incompatibilityReason: 'Filename must match oo2core_*.dll (for example oo2core_9_win64.dll).',
      oodleMajorVersion,
      sizeBytes: stat.size,
      valid: false,
      validationError: `Unexpected DLL filename "${fileName}". Expected oo2core_*.dll.`,
    };
  }

  try {
    const buf = fs.readFileSync(resolved);
    const pe = inspectPeBuffer(buf);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();

    if (!pe.valid) {
      return {
        filePath: resolved,
        fileName,
        source,
        sourceLabel: label,
        architecture: pe.architecture,
        isPE64: pe.isPE64,
        compatible: false,
        incompatibilityReason: pe.error ?? 'Invalid Windows DLL PE header.',
        fileVersion: pe.fileVersion,
        oodleMajorVersion,
        sizeBytes: stat.size,
        sha256,
        valid: false,
        validationError: pe.error ?? 'Invalid PE DLL header.',
      };
    }

    const compatible = pe.architecture === 'x64' && pe.isPE64;
    let incompatibilityReason: string | undefined;
    if (!compatible) {
      if (pe.architecture === 'x86') {
        incompatibilityReason = '32-bit (x86) Oodle DLL is incompatible with 64-bit Windows RePak.';
      } else if (pe.architecture === 'arm64') {
        incompatibilityReason = 'ARM64 Oodle DLL is incompatible with Windows x64 RePak.';
      } else {
        incompatibilityReason = `Unsupported PE architecture "${pe.architecture}" for Windows x64 RePak.`;
      }
    }

    return {
      filePath: resolved,
      fileName,
      source,
      sourceLabel: label,
      architecture: pe.architecture,
      isPE64: pe.isPE64,
      compatible,
      incompatibilityReason,
      fileVersion: pe.fileVersion,
      oodleMajorVersion,
      sizeBytes: stat.size,
      sha256,
      valid: true,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to read DLL binary.';
    return {
      filePath: resolved,
      fileName,
      source,
      sourceLabel: label,
      architecture: 'unknown',
      isPE64: false,
      compatible: false,
      incompatibilityReason: msg,
      oodleMajorVersion,
      sizeBytes: stat.size,
      valid: false,
      validationError: msg,
    };
  }
}

export function findUnrealEngineInstallDirs(): string[] {
  const dirs = new Set<string>();

  if (process.platform === 'win32') {
    const programData = process.env.ProgramData || 'C:\\ProgramData';
    const launcherManifest = path.join(programData, 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat');
    if (fs.existsSync(launcherManifest)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(launcherManifest, 'utf-8')) as {
          InstallationList?: Array<{ InstallLocation?: string; AppName?: string }>;
        };
        for (const item of parsed.InstallationList ?? []) {
          if (!item.InstallLocation) continue;
          const isEngine = !item.AppName || /^UE_/i.test(item.AppName) || /unreal/i.test(item.AppName);
          if (isEngine && fs.existsSync(item.InstallLocation)) {
            dirs.add(path.resolve(item.InstallLocation));
          }
        }
      } catch {
        // Ignore malformed launcher manifest
      }
    }

    const roots = [
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Epic Games'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Epic Games'),
      'C:\\Epic Games',
      'D:\\Program Files\\Epic Games',
      'D:\\Epic Games',
      'E:\\Program Files\\Epic Games',
      'E:\\Epic Games',
    ];
    for (const root of roots) {
      if (!fs.existsSync(root)) continue;
      try {
        for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
          if (entry.isDirectory() && /^UE_/i.test(entry.name)) {
            dirs.add(path.resolve(path.join(root, entry.name)));
          }
        }
      } catch {
        // Ignore permission errors on system roots
      }
    }
  }

  return Array.from(dirs);
}

function scanDirectoryForOodleDlls(
  rootDir: string,
  source: OodleDllCandidate['source'],
  sourceLabel: string,
  maxDepth = 7,
): OodleDllCandidate[] {
  if (!fs.existsSync(rootDir)) return [];
  const results: OodleDllCandidate[] = [];
  const queue: Array<{ dir: string; depth: number }> = [{ dir: path.resolve(rootDir), depth: 0 }];

  while (queue.length > 0) {
    const { dir, depth } = queue.shift()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const lowered = entry.name.toLowerCase();
      if (entry.isDirectory()) {
        if (depth < maxDepth && !SKIP_SCAN_DIRS.has(lowered)) {
          queue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
        }
        continue;
      }
      if (entry.isFile() && isOodleDllFilename(entry.name)) {
        const fullPath = path.join(dir, entry.name);
        results.push(inspectOodleDllFile(fullPath, source, sourceLabel));
      }
    }
  }

  return results;
}

/**
 * Searches the selected game directory and installed Unreal Engine directories
 * (read-only) for legitimate existing oo2core_*.dll / oo2core_*_win64.dll libraries.
 */
export function detectOodleLibraries(
  gameDir?: string,
  extraUnrealDirs?: string[],
): { candidates: OodleDllCandidate[]; searchedDirs: string[] } {
  const searchedDirs: string[] = [];
  const foundByKey = new Map<string, OodleDllCandidate>();

  const addCandidates = (items: OodleDllCandidate[]) => {
    for (const item of items) {
      const key = process.platform === 'win32' ? item.filePath.toLowerCase() : item.filePath;
      if (!foundByKey.has(key)) {
        foundByKey.set(key, item);
      }
    }
  };

  if (gameDir && gameDir.trim()) {
    const resolvedGame = path.resolve(gameDir);
    if (fs.existsSync(resolvedGame) && fs.statSync(resolvedGame).isDirectory()) {
      searchedDirs.push(resolvedGame);
      addCandidates(scanDirectoryForOodleDlls(resolvedGame, 'game_dir', 'Selected Game Directory'));
    }
  }

  const ueDirs = Array.from(
    new Set([
      ...findUnrealEngineInstallDirs(),
      ...(extraUnrealDirs ?? []).filter((d) => d && fs.existsSync(d)),
    ]),
  );

  for (const ueDir of ueDirs) {
    const resolvedUe = path.resolve(ueDir);
    const alreadyInSearched = searchedDirs.some((d) =>
      process.platform === 'win32' ? d.toLowerCase() === resolvedUe.toLowerCase() : d === resolvedUe,
    );
    if (!alreadyInSearched) {
      searchedDirs.push(resolvedUe);
      addCandidates(scanDirectoryForOodleDlls(resolvedUe, 'unreal_engine', `Unreal Engine (${path.basename(resolvedUe)})`));
    }
  }

  const candidates = Array.from(foundByKey.values()).sort((a, b) => {
    if (a.compatible !== b.compatible) return a.compatible ? -1 : 1;
    if (a.source !== b.source) return a.source === 'game_dir' ? -1 : 1;
    const majorA = parseInt(a.oodleMajorVersion || '0', 10);
    const majorB = parseInt(b.oodleMajorVersion || '0', 10);
    if (majorA !== majorB) return majorB - majorA;
    return a.fileName.localeCompare(b.fileName);
  });

  return { candidates, searchedDirs };
}

export function getRepakRuntimeDir(toolsDir: string): string {
  const repakExe = getInstalledToolExecutable(toolsDir, 'repak');
  if (repakExe) {
    try {
      const exeDir = path.dirname(repakExe);
      return assertPathInside(toolsDir, exeDir);
    } catch {
      // Fall back inside toolsDir
    }
  }
  return assertPathInside(toolsDir, path.join(toolsDir, 'repak'));
}

function cleanupStagedOodleDlls(toolsDir: string, keepStagedPath?: string): void {
  const repakRoot = path.join(toolsDir, 'repak');
  if (!fs.existsSync(repakRoot)) return;
  const targets = [repakRoot, getRepakRuntimeDir(toolsDir)];
  for (const dir of new Set(targets)) {
    if (!fs.existsSync(dir)) continue;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isFile() && isOodleDllFilename(entry.name)) {
          const candidatePath = assertPathInside(toolsDir, path.join(dir, entry.name));
          if (keepStagedPath && path.resolve(candidatePath) === path.resolve(keepStagedPath)) {
            continue;
          }
          fs.unlinkSync(candidatePath);
        }
      }
    } catch {
      // Ignore non-fatal cleanup errors
    }
  }
}

export function getDefaultOodleState(): OodleConfigState {
  return {
    configured: false,
    compatible: false,
    verificationState: 'not_configured',
  };
}

export function getOodleConfigState(toolsDir: string, db: QartuDatabase): OodleConfigState {
  const settings = db.getAppSettings();
  const saved = settings.oodleConfig as OodleConfigState | undefined;
  const savedPath = saved?.dllPath ?? (typeof settings.oodleDllPath === 'string' ? settings.oodleDllPath : undefined);

  if (!savedPath) {
    return getDefaultOodleState();
  }

  if (!fs.existsSync(savedPath)) {
    return {
      ...getDefaultOodleState(),
      dllPath: savedPath,
      verificationState: 'validation_failed',
      lastTestError: `Configured Oodle DLL no longer exists at: ${savedPath}`,
    };
  }

  const candidate = inspectOodleDllFile(savedPath, 'user_selected');
  if (!candidate.valid || !candidate.compatible) {
    return {
      configured: false,
      dllPath: candidate.filePath,
      fileName: candidate.fileName,
      architecture: candidate.architecture,
      fileVersion: candidate.fileVersion,
      oodleMajorVersion: candidate.oodleMajorVersion,
      sha256: candidate.sha256,
      compatible: false,
      verificationState: 'validation_failed',
      lastTestError: candidate.incompatibilityReason || candidate.validationError || 'Oodle DLL validation failed.',
    };
  }

  // Ensure staged copy inside QartuGame's toolsDir is present and intact
  const runtimeDir = getRepakRuntimeDir(toolsDir);
  const expectedStaged = assertPathInside(toolsDir, path.join(runtimeDir, candidate.fileName));
  if (!fs.existsSync(expectedStaged)) {
    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.copyFileSync(candidate.filePath, expectedStaged);
  }

  const unchanged = saved?.sha256 && saved.sha256 === candidate.sha256;
  return {
    configured: true,
    dllPath: candidate.filePath,
    stagedPath: expectedStaged,
    fileName: candidate.fileName,
    architecture: candidate.architecture,
    fileVersion: candidate.fileVersion,
    oodleMajorVersion: candidate.oodleMajorVersion,
    sha256: candidate.sha256,
    compatible: true,
    verificationState: unchanged && saved?.verificationState ? saved.verificationState : 'dll_configured_untested',
    lastTestedArchive: unchanged ? saved?.lastTestedArchive : undefined,
    lastTestedAt: unchanged ? saved?.lastTestedAt : undefined,
    lastTestError: unchanged ? saved?.lastTestError : undefined,
  };
}

/**
 * Validates a user-selected or auto-detected oo2core_*.dll and safely stages a copy
 * inside QartuGame's own RePak runtime directory (never modifies game files).
 */
export function configureOodleDll(
  toolsDir: string,
  dllPath: string,
  db: QartuDatabase,
): { ok: boolean; state: OodleConfigState; candidate?: OodleDllCandidate; error?: string } {
  const candidate = inspectOodleDllFile(dllPath, 'user_selected');
  if (!candidate.valid) {
    const err = candidate.validationError || candidate.incompatibilityReason || 'Selected file is not a valid Oodle DLL.';
    return {
      ok: false,
      state: getOodleConfigState(toolsDir, db),
      candidate,
      error: err,
    };
  }
  if (!candidate.compatible) {
    const err = candidate.incompatibilityReason || `Architecture ${candidate.architecture} is not compatible with Windows x64 RePak.`;
    return {
      ok: false,
      state: getOodleConfigState(toolsDir, db),
      candidate,
      error: err,
    };
  }

  const runtimeDir = getRepakRuntimeDir(toolsDir);
  fs.mkdirSync(runtimeDir, { recursive: true });
  const stagedPath = assertPathInside(toolsDir, path.join(runtimeDir, candidate.fileName));

  cleanupStagedOodleDlls(toolsDir, stagedPath);
  if (path.resolve(candidate.filePath) !== path.resolve(stagedPath)) {
    fs.copyFileSync(candidate.filePath, stagedPath);
  }

  const stagedHash = computeFileSha256Sync(stagedPath);
  const newState: OodleConfigState = {
    configured: true,
    dllPath: candidate.filePath,
    stagedPath,
    fileName: candidate.fileName,
    architecture: candidate.architecture,
    fileVersion: candidate.fileVersion,
    oodleMajorVersion: candidate.oodleMajorVersion,
    sha256: stagedHash,
    compatible: true,
    // Strictly not marked verified until a real archive decompression test succeeds
    verificationState: 'dll_configured_untested',
  };

  db.saveAppSettings({
    oodleDllPath: candidate.filePath,
    oodleConfig: newState,
  });

  return { ok: true, state: newState, candidate };
}

export function clearOodleConfig(toolsDir: string, db: QartuDatabase): OodleConfigState {
  cleanupStagedOodleDlls(toolsDir);
  const cleared = getDefaultOodleState();
  db.saveAppSettings({
    oodleDllPath: undefined,
    oodleConfig: cleared,
  });
  return cleared;
}

export function saveOodleTestOutcome(
  toolsDir: string,
  db: QartuDatabase,
  patch: Partial<Pick<OodleConfigState, 'verificationState' | 'lastTestedArchive' | 'lastTestedAt' | 'lastTestError'>>,
): OodleConfigState {
  const current = getOodleConfigState(toolsDir, db);
  const updated: OodleConfigState = {
    ...current,
    ...patch,
  };
  db.saveAppSettings({
    oodleDllPath: updated.dllPath,
    oodleConfig: updated,
  });
  return updated;
}

/**
 * Builds an isolated child process environment so RePak can find the configured
 * oo2core_*.dll via QartuGame's staged runtime folder and original DLL folder
 * without touching Windows system directories or original game files.
 */
export function buildRepakSpawnEnv(toolsDir: string, state: OodleConfigState): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const extraDirs: string[] = [];

  if (state.stagedPath && fs.existsSync(state.stagedPath)) {
    extraDirs.push(path.dirname(state.stagedPath));
  }
  if (state.dllPath && fs.existsSync(state.dllPath)) {
    const dllDir = path.dirname(state.dllPath);
    if (!extraDirs.includes(dllDir)) {
      extraDirs.push(dllDir);
    }
  }
  const repakDir = getRepakRuntimeDir(toolsDir);
  if (fs.existsSync(repakDir) && !extraDirs.includes(repakDir)) {
    extraDirs.push(repakDir);
  }

  if (extraDirs.length > 0) {
    const sep = path.delimiter;
    const currentPath = env.PATH ?? env.Path ?? '';
    const merged = [...extraDirs, currentPath].filter(Boolean).join(sep);
    env.PATH = merged;
    if (process.platform === 'win32') {
      env.Path = merged;
    }
  }
  return env;
}
