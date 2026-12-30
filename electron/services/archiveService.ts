import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import readline from 'readline';
import type {
  ArchiveEntry,
  ArchiveInfo,
  ArchiveInspectionStatus,
  ArchiveProgressEvent,
  ArchiveToolCapabilities,
  AssetCategory,
  DiskSpaceInfo,
  OodleConfigState,
  PakComparisonResult,
  PakDiffEntry,
  RepakArchiveTestResult,
  ResourceType,
} from '../../src/shared/types.js';
import { inspectPakFooter, validateLocalAesKeyFormat } from './aesKeyService.js';
import type { QartuDatabase } from './database.js';
import { getInstalledToolExecutable } from './dependencyManager.js';
import {
  buildRepakSpawnEnv,
  getDefaultOodleState,
  getOodleConfigState,
  saveOodleTestOutcome,
} from './oodleService.js';
import { getAppLogger } from './loggerService.js';
import { assertExistingDirectory, assertPathInside } from './pathGuard.js';

const activeArchiveJobs = new Map<string, ChildProcess>();
const cancelledJobIds = new Set<string>();
const MAX_TAIL_CHARS = 16_000;
const capabilityCache = new Map<string, { mtimeMs: number; caps: ArchiveToolCapabilities }>();

function appendTail(current: string, chunk: string): string {
  const next = current + chunk;
  return next.length > MAX_TAIL_CHARS ? next.slice(next.length - MAX_TAIL_CHARS) : next;
}

export function cancelArchiveJob(jobId: string): boolean {
  cancelledJobIds.add(jobId);
  const proc = activeArchiveJobs.get(jobId);
  if (!proc) return false;
  try {
    proc.kill('SIGTERM');
    setTimeout(() => {
      if (!proc.killed) {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    }, 1500);
  } catch {
    return false;
  }
  activeArchiveJobs.delete(jobId);
  return true;
}

export function cancelAllArchiveJobs(): number {
  let count = 0;
  for (const [jobId, proc] of Array.from(activeArchiveJobs.entries())) {
    cancelledJobIds.add(jobId);
    try {
      proc.kill('SIGTERM');
      count += 1;
    } catch {
      // Ignore already exited processes
    }
    activeArchiveJobs.delete(jobId);
  }
  return count;
}

/**
 * Splits an array of archive file paths into safe batches to avoid Windows CLI length limits.
 * On Windows, CreateProcessW / uv_spawn fails with ENAMETOOLONG when the serialized command line
 * exceeds 32,767 characters (and cmd.exe limits to 8,191 chars).
 * We default to max 70 items or 7,000 characters per batch for a guaranteed safe margin.
 */
export function chunkSelectedPathsForCli(
  paths: string[],
  maxChars = 7000,
  maxItems = 70,
): string[][] {
  if (!paths || paths.length === 0) return [];
  const chunks: string[][] = [];
  let currentChunk: string[] = [];
  let currentLength = 0;

  for (const p of paths) {
    const itemLength = p.length + 6; // allowance for ' -i ' and quotation/escape characters
    if (
      currentChunk.length >= maxItems ||
      (currentChunk.length > 0 && currentLength + itemLength > maxChars)
    ) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentLength = 0;
    }
    currentChunk.push(p);
    currentLength += itemLength;
  }

  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }
  return chunks;
}

export function getDiskSpace(targetDir: string): DiskSpaceInfo {
  let probeDir = path.resolve(targetDir || process.cwd());
  while (!fs.existsSync(probeDir)) {
    const parent = path.dirname(probeDir);
    if (parent === probeDir) break;
    probeDir = parent;
  }

  const statfsFn = (fs as unknown as { statfsSync?: (p: string) => { bavail: number; bsize: number; blocks: number } }).statfsSync;
  if (typeof statfsFn === 'function') {
    const s = statfsFn(probeDir);
    return {
      targetDir: path.resolve(targetDir),
      freeBytes: Number(s.bavail) * Number(s.bsize),
      totalBytes: Number(s.blocks) * Number(s.bsize),
    };
  }
  return {
    targetDir: path.resolve(targetDir),
    freeBytes: 0,
    totalBytes: 0,
  };
}

export function validateArchiveEntryPath(baseDir: string, entryPath: string): string {
  if (!entryPath || entryPath.includes('\0')) {
    throw new Error('Archive entry path is empty or contains null bytes.');
  }
  const normalized = entryPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (/^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Archive entry contains unsafe drive prefix: "${entryPath}"`);
  }
  const segments = normalized.split('/');
  if (segments.some((s) => s === '..')) {
    throw new Error(`Archive entry escapes target directory: "${entryPath}"`);
  }
  return assertPathInside(baseDir, path.join(baseDir, ...segments));
}

/**
 * Strips leading Unreal Engine mount-point relative prefixes (e.g. ../../../Project/Content/...)
 * while strictly validating that no remaining path traversal or unsafe drive segments exist.
 */
export function normalizeUnrealArchiveExtractPath(baseDir: string, entryPath: string): string {
  const clean = entryPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const ueMountMatch = clean.match(/^(?:\.\.\/)+((?:Engine|[A-Za-z0-9_.-]+)\/(?:Content|Plugins)\/.+)$/i);
  const candidateForSafetyCheck = ueMountMatch ? ueMountMatch[1] : clean;
  validateArchiveEntryPath(baseDir, candidateForSafetyCheck);
  return clean;
}

export function classifyArchiveEntryType(ext: string): ResourceType {
  switch (ext.toLowerCase()) {
    case '.locres':
    case '.locmeta':
    case '.po':
    case '.pot':
    case '.manifest':
      return 'LOCALIZATION_RESOURCE';
    case '.ttf':
    case '.otf':
    case '.ufont':
      return 'FONT_RESOURCE';
    case '.wav':
    case '.ogg':
    case '.mp3':
    case '.bnk':
    case '.wem':
      return 'AUDIO_RESOURCE';
    case '.csv':
    case '.json':
    case '.xml':
    case '.ini':
    case '.txt':
    case '.srt':
    case '.vtt':
      return 'TEXT_RESOURCE';
    case '.uasset':
    case '.uexp':
    case '.umap':
    case '.ubulk':
      return 'UNREAL_ASSET';
    case '.pak':
      return 'PAK_ARCHIVE';
    case '.utoc':
    case '.ucas':
      return 'IOSTORE_CONTAINER';
    default:
      return 'OTHER';
  }
}

export function classifyArchiveError(
  stderr: string,
  stdout: string,
  exitCode: number | null,
  toolInstalled: boolean,
  toolName = 'RePak',
): { status: ArchiveInspectionStatus; diagnosticReason: string } {
  if (!toolInstalled) {
    return {
      status: 'repak_not_installed',
      diagnosticReason: `${toolName} is not installed. Install ${toolName} from QartuGame Setup Center or Tools to inspect and extract this archive.`,
    };
  }
  const combined = `${stderr}\n${stdout}`.toLowerCase();
  if (
    /aes|encrypted|encryption key|no key|wrong key|invalid key|missing key|requires.*key|decrypt/.test(combined)
  ) {
    return {
      status: 'encryption_key_required',
      diagnosticReason:
        'This archive appears to be AES-encrypted or the provided AES-256 key was rejected. Enter a valid 64-hex AES key and retry.',
    };
  }
  if (/oodle|oo2core|compression.*not.*found|missing.*dll|decompress.*oodle/.test(combined)) {
    return {
      status: 'missing_compression_dependency',
      diagnosticReason:
        'Archive uses Oodle compression and requires a legitimately obtained oo2core_*.dll placed beside the tool or game executable.',
    };
  }
  if (
    /unsupported.*version|unknown.*version|pak version|version.*not supported|invalid version/.test(combined)
  ) {
    return {
      status: 'unsupported_version',
      diagnosticReason: `${toolName} reported an unsupported Unreal archive format version.`,
    };
  }
  if (
    /corrupt|truncated|unexpected eof|failed to fill whole buffer|bad magic|not a pak|invalid pak|invalid magic|checksum|hash mismatch/.test(
      combined,
    )
  ) {
    return {
      status: 'corrupted_archive',
      diagnosticReason: 'Archive appears corrupted, truncated, or is not a valid Unreal container.',
    };
  }
  const detail = stderr.trim().split(/\r?\n/)[0] || stdout.trim().split(/\r?\n/)[0];
  return {
    status: 'inspection_failed',
    diagnosticReason: detail
      ? `${toolName} failed (exit ${exitCode ?? 'unknown'}): ${detail.slice(0, 220)}`
      : `${toolName} exited with code ${exitCode ?? 'unknown'}.`,
  };
}

function formatSafeCommand(exePath: string, args: string[]): string {
  const safeArgs = args.map((arg, idx) => {
    const prev = idx > 0 ? args[idx - 1] : '';
    if (prev === '--aes-key' || prev === '-a') {
      return '<AES_KEY_REDACTED>';
    }
    return /\s/.test(arg) ? `"${arg}"` : arg;
  });
  return `${path.basename(exePath)} ${safeArgs.join(' ')}`.trim();
}

export function toArchiveEntry(rawPath: string): ArchiveEntry | null {
  const cleaned = rawPath.trim().replace(/^"+|"+$/g, '').replace(/\\/g, '/');
  if (!cleaned || cleaned.endsWith('/')) return null;
  if (cleaned.startsWith('mount point:') || cleaned.startsWith('version:') || cleaned.startsWith('encrypted')) {
    return null;
  }
  const idx = cleaned.lastIndexOf('/');
  const name = idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
  const directory = idx >= 0 ? cleaned.slice(0, idx) : '';
  const dotIdx = name.lastIndexOf('.');
  const extension = dotIdx >= 0 ? name.slice(dotIdx).toLowerCase() : '';
  return {
    path: cleaned,
    name,
    directory,
    extension,
    resourceType: classifyArchiveEntryType(extension),
  };
}

export function parseRepakInfoOutput(stdout: string): Partial<ArchiveInfo> & { warnings: string[]; requiresOodle: boolean } {
  const result: Partial<ArchiveInfo> & { warnings: string[]; requiresOodle: boolean } = {
    warnings: [],
    requiresOodle: false,
  };
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const versionMatch = line.match(/version\s*:\s*V?(\d+)/i);
    if (versionMatch) result.pakVersion = parseInt(versionMatch[1], 10);

    const mountMatch = line.match(/mount\s*point\s*:\s*(.+)$/i);
    if (mountMatch) result.mountPoint = mountMatch[1].trim();

    const encMatch = line.match(/encrypted\s*:\s*(true|false|yes|no)/i);
    if (encMatch) result.encrypted = encMatch[1].toLowerCase() === 'true' || encMatch[1].toLowerCase() === 'yes';

    const compMatch = line.match(/compression\s*:\s*(.+)$/i);
    if (compMatch) {
      result.compression = compMatch[1].trim();
      if (/oodle/i.test(result.compression)) {
        result.requiresOodle = true;
        result.warnings.push('Oodle compression detected.');
      }
    }

    const countMatch = line.match(/(\d+)\s+(?:files|entries)/i);
    if (countMatch) result.entryCount = parseInt(countMatch[1], 10);
  }
  return result;
}

export function parseRepakListOutput(stdout: string): ArchiveEntry[] {
  const entries: ArchiveEntry[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const entry = toArchiveEntry(line);
    if (entry) entries.push(entry);
  }
  return entries;
}

export function parseRetocListOutput(stdout: string): ArchiveEntry[] {
  const entries: ArchiveEntry[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('---') || line.startsWith('===')) continue;
    // retoc list prints paths directly or with leading metadata columns separated by spaces/tabs
    const pathMatch = line.match(/([A-Za-z0-9_./-]+\.[A-Za-z0-9]{2,10})$/);
    const candidate = pathMatch ? pathMatch[1] : line;
    const entry = toArchiveEntry(candidate);
    if (entry) entries.push(entry);
  }
  return entries;
}

function normalizeAesKey(aesKey?: string): string | undefined {
  if (!aesKey || !aesKey.trim()) return undefined;
  const check = validateLocalAesKeyFormat(aesKey);
  if (!check.validFormat) {
    throw new Error(check.reason ?? 'Invalid AES-256 key format (must be 64 hexadecimal characters).');
  }
  return aesKey.trim().replace(/^0x/i, '');
}

function runSpawnCapture(
  exePath: string,
  args: string[],
  jobId?: string,
  env?: NodeJS.ProcessEnv,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(exePath, args, {
      shell: false,
      windowsHide: true,
      env: env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (jobId) activeArchiveJobs.set(jobId, child);

    let stdout = '';
    let stderr = '';

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = appendTail(stdout, chunk.toString('utf-8'));
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = appendTail(stderr, chunk.toString('utf-8'));
    });
    child.on('error', (err) => {
      if (jobId) activeArchiveJobs.delete(jobId);
      reject(err);
    });
    child.on('close', (code) => {
      if (jobId) activeArchiveJobs.delete(jobId);
      resolve({ code, stdout, stderr });
    });
  });
}

function assertArchiveFile(archivePath: string): { resolved: string; ext: string; sizeBytes: number } {
  if (typeof archivePath !== 'string' || !archivePath.trim()) {
    throw new Error('Archive path must be a non-empty string.');
  }
  const resolved = path.resolve(archivePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Archive file not found: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error(`Path is not a file: ${resolved}`);
  }
  const ext = path.extname(resolved).toLowerCase();
  if (ext !== '.pak' && ext !== '.utoc' && ext !== '.ucas') {
    throw new Error(`Unsupported archive format "${ext}". Expected .pak, .utoc, or .ucas.`);
  }
  return { resolved, ext, sizeBytes: stat.size };
}

function resolveIoStoreUtocPath(resolvedPath: string, ext: string): string {
  if (ext === '.ucas') {
    const siblingUtoc = resolvedPath.slice(0, -5) + '.utoc';
    if (fs.existsSync(siblingUtoc)) return siblingUtoc;
  }
  return resolvedPath;
}

export async function probeArchiveToolCapabilities(
  toolsDir: string,
  tool: 'repak' | 'retoc',
): Promise<ArchiveToolCapabilities> {
  const exePath = getInstalledToolExecutable(toolsDir, tool);
  if (!exePath) {
    return {
      tool,
      installed: false,
      supportsIncludeFlag: false,
      supportsOutputFlag: false,
      supportsAesKeyFlag: false,
      error: `${tool === 'repak' ? 'RePak' : 'Retoc'} is not installed.`,
    };
  }

  let mtimeMs = 0;
  try {
    mtimeMs = fs.statSync(exePath).mtimeMs;
  } catch {
    mtimeMs = 0;
  }

  const cached = capabilityCache.get(exePath);
  if (cached && cached.mtimeMs === mtimeMs) {
    return cached.caps;
  }

  try {
    const [verRes, helpRes, unpackHelpRes] = await Promise.all([
      runSpawnCapture(exePath, ['--version']),
      runSpawnCapture(exePath, ['--help']),
      runSpawnCapture(exePath, ['unpack', '--help']),
    ]);
    const version = (verRes.stdout || verRes.stderr).trim().split(/\r?\n/)[0]?.slice(0, 100);
    const rootHelp = `${helpRes.stdout}\n${helpRes.stderr}`;
    const unpackHelp = `${unpackHelpRes.stdout}\n${unpackHelpRes.stderr}`;
    const combinedHelp = `${rootHelp}\n${unpackHelp}`;

    const caps: ArchiveToolCapabilities = {
      tool,
      installed: true,
      executablePath: exePath,
      version: version || undefined,
      supportsAesKeyFlag: /--aes-key|\s-a[\s,]/.test(rootHelp),
      supportsOutputFlag: /--output|\s-o[\s,]/.test(unpackHelp),
      supportsIncludeFlag: /--include|\s-i[\s,]/.test(unpackHelp),
      rawHelp: combinedHelp.slice(0, 4000),
    };
    capabilityCache.set(exePath, { mtimeMs, caps });
    return caps;
  } catch (err) {
    return {
      tool,
      installed: true,
      executablePath: exePath,
      supportsIncludeFlag: false,
      supportsOutputFlag: false,
      supportsAesKeyFlag: false,
      error: err instanceof Error ? err.message : `Failed to probe ${tool}.`,
    };
  }
}

export async function inspectArchive(
  archivePath: string,
  toolsDir: string,
  aesKey?: string,
  options?: { spawnEnv?: NodeJS.ProcessEnv; oodleState?: OodleConfigState },
): Promise<ArchiveInfo> {
  const { resolved, ext, sizeBytes } = assertArchiveFile(archivePath);
  const validKey = normalizeAesKey(aesKey);
  const spawnEnv = options?.spawnEnv;
  const oodleConfigured = Boolean(options?.oodleState?.configured && options?.oodleState?.compatible);

  if (ext === '.utoc' || ext === '.ucas') {
    const utocPath = resolveIoStoreUtocPath(resolved, ext);
    const caps = await probeArchiveToolCapabilities(toolsDir, 'retoc');
    if (!caps.installed || !caps.executablePath) {
      const diag = classifyArchiveError('', '', null, false, 'Retoc');
      return {
        filePath: utocPath,
        format: 'iostore',
        fileSizeBytes: sizeBytes,
        entryCount: 0,
        engineHint: 'UE5 IoStore',
        backendTool: 'retoc',
        status: diag.status,
        requiresOodle: false,
        requiresAesKey: false,
        diagnosticReason: diag.diagnosticReason,
        warnings: [diag.diagnosticReason],
      };
    }

    const args = validKey ? ['--aes-key', validKey, 'info', utocPath] : ['info', utocPath];
    const command = formatSafeCommand(caps.executablePath, args);
    const res = await runSpawnCapture(caps.executablePath, args, undefined, spawnEnv);
    const warnings: string[] = [];
    const countMatch = (res.stdout + '\n' + res.stderr).match(/(\d+)\s+(?:chunks|files|entries)/i);
    if (res.code !== 0) {
      const diag = classifyArchiveError(res.stderr, res.stdout, res.code, true, 'Retoc');
      warnings.push(diag.diagnosticReason);
      return {
        filePath: utocPath,
        format: 'iostore',
        fileSizeBytes: sizeBytes,
        entryCount: countMatch ? parseInt(countMatch[1], 10) : 0,
        engineHint: 'UE5 IoStore',
        backendTool: 'retoc',
        status: diag.status,
        requiresOodle: diag.status === 'missing_compression_dependency',
        requiresAesKey: diag.status === 'encryption_key_required',
        diagnosticReason: diag.diagnosticReason,
        exitCode: res.code,
        command,
        stdoutTail: res.stdout,
        stderrTail: res.stderr,
        repakVersion: caps.version,
        warnings,
      };
    }
    return {
      filePath: utocPath,
      format: 'iostore',
      fileSizeBytes: sizeBytes,
      entryCount: countMatch ? parseInt(countMatch[1], 10) : 0,
      engineHint: 'UE5 IoStore',
      backendTool: 'retoc',
      status: 'index_readable',
      requiresOodle: false,
      requiresAesKey: false,
      exitCode: res.code,
      command,
      stdoutTail: res.stdout,
      stderrTail: res.stderr,
      repakVersion: caps.version,
      warnings,
    };
  }

  // .pak archive
  const caps = await probeArchiveToolCapabilities(toolsDir, 'repak');
  if (!caps.installed || !caps.executablePath) {
    const footer = inspectPakFooter(resolved);
    const diag = classifyArchiveError('', '', null, false, 'RePak');
    const warnings = [diag.diagnosticReason];
    if (!footer.isPak && footer.reason) {
      warnings.push(`Footer inspection warning: ${footer.reason}`);
    }
    return {
      filePath: resolved,
      format: 'pak',
      fileSizeBytes: sizeBytes,
      pakVersion: footer.version,
      entryCount: 0,
      engineHint: footer.isPak ? 'UE4 / UE5 Pak' : 'Unrecognized Pak footer',
      backendTool: 'footer-only',
      status: diag.status,
      requiresOodle: false,
      requiresAesKey: false,
      diagnosticReason: diag.diagnosticReason,
      warnings,
    };
  }

  const supportedFlags = [
    caps.supportsAesKeyFlag ? '--aes-key' : null,
    caps.supportsOutputFlag ? '--output' : null,
    caps.supportsIncludeFlag ? '--include' : null,
  ].filter((f): f is string => Boolean(f));

  const args = validKey ? ['--aes-key', validKey, 'info', resolved] : ['info', resolved];
  const command = formatSafeCommand(caps.executablePath, args);
  const res = await runSpawnCapture(caps.executablePath, args, undefined, spawnEnv);
  if (res.code !== 0) {
    const footer = inspectPakFooter(resolved);
    const diag = classifyArchiveError(res.stderr, res.stdout, res.code, true, 'RePak');
    return {
      filePath: resolved,
      format: 'pak',
      fileSizeBytes: sizeBytes,
      pakVersion: footer.version,
      encrypted: diag.status === 'encryption_key_required' ? true : undefined,
      entryCount: 0,
      backendTool: 'repak',
      status: diag.status,
      requiresOodle: diag.status === 'missing_compression_dependency',
      requiresAesKey: diag.status === 'encryption_key_required',
      diagnosticReason: diag.diagnosticReason,
      exitCode: res.code,
      command,
      stdoutTail: res.stdout,
      stderrTail: res.stderr,
      repakVersion: caps.version,
      supportedFlags,
      warnings: [diag.diagnosticReason],
    };
  }

  const parsed = parseRepakInfoOutput(res.stdout);
  const requiresOodle = parsed.requiresOodle;
  const requiresAesKey = Boolean(parsed.encrypted && !validKey);
  const warnings = oodleConfigured
    ? parsed.warnings.filter((w) => !/oodle/i.test(w))
    : [];
  const status: ArchiveInspectionStatus = requiresAesKey
    ? 'encryption_key_required'
    : 'index_readable';

  let diagnosticReason: string | undefined;
  if (requiresAesKey) {
    diagnosticReason =
      'This archive uses AES encryption and requires a valid 64-hex AES-256 key before entries can be decrypted.';
    warnings.push(diagnosticReason);
  } else if (requiresOodle && !oodleConfigured) {
    diagnosticReason =
      'This archive uses Oodle compression. Configure a compatible oo2core_*.dll in Dependency Manager before extracting compressed files.';
    warnings.push(diagnosticReason);
  }

  return {
    filePath: resolved,
    format: 'pak',
    fileSizeBytes: sizeBytes,
    pakVersion: parsed.pakVersion,
    mountPoint: parsed.mountPoint,
    encrypted: parsed.encrypted,
    compression: parsed.compression,
    entryCount: parsed.entryCount ?? 0,
    engineHint: parsed.pakVersion && parsed.pakVersion >= 11 ? 'UE4.26+ / UE5 Pak' : 'UE4 Pak',
    backendTool: 'repak',
    status,
    requiresOodle,
    requiresAesKey,
    diagnosticReason,
    exitCode: res.code,
    command,
    stdoutTail: res.stdout,
    stderrTail: res.stderr,
    repakVersion: caps.version,
    supportedFlags,
    warnings,
  };
}

const MAX_INDEX_CACHE_ENTRIES = 10;
const archiveIndexSessionCache = new Map<
  string,
  {
    mtimeMs: number;
    sizeBytes: number;
    info: ArchiveInfo;
    entries: ArchiveEntry[];
    stdoutTail: string;
    stderrTail: string;
  }
>();

export async function listArchiveEntries(
  archivePath: string,
  toolsDir: string,
  jobId: string,
  onProgress?: (event: ArchiveProgressEvent) => void,
  aesKey?: string,
  options?: { spawnEnv?: NodeJS.ProcessEnv; oodleState?: OodleConfigState; bypassCache?: boolean },
): Promise<{ info: ArchiveInfo; entries: ArchiveEntry[]; stdoutTail: string; stderrTail: string }> {
  const { resolved, ext } = assertArchiveFile(archivePath);
  const validKey = normalizeAesKey(aesKey);
  const targetForStat = ext === '.utoc' || ext === '.ucas' ? resolveIoStoreUtocPath(resolved, ext) : resolved;
  const targetStat = fs.statSync(targetForStat);
  const cacheKey = `${targetForStat}::${validKey ? 'aes' : 'open'}`;

  if (!options?.bypassCache) {
    const cached = archiveIndexSessionCache.get(cacheKey);
    if (
      cached &&
      cached.mtimeMs === targetStat.mtimeMs &&
      cached.sizeBytes === targetStat.size &&
      cached.entries.length > 0
    ) {
      onProgress?.({
        jobId,
        operation: 'list',
        message: `Loaded ${cached.entries.length.toLocaleString()} cached entries.`,
        entriesFound: cached.entries.length,
        done: true,
      });
      return {
        info: cached.info,
        entries: cached.entries,
        stdoutTail: cached.stdoutTail,
        stderrTail: cached.stderrTail,
      };
    }
  }

  const info = await inspectArchive(resolved, toolsDir, validKey, options);

  const isIoStore = ext === '.utoc' || ext === '.ucas';
  const toolId = isIoStore ? 'retoc' : 'repak';
  const exePath = getInstalledToolExecutable(toolsDir, toolId);
  const targetPath = isIoStore ? resolveIoStoreUtocPath(resolved, ext) : resolved;

  if (!exePath) {
    const msg = `${isIoStore ? 'Retoc' : 'RePak'} is not installed. Install it from the Dependencies page to read archive entries.`;
    onProgress?.({ jobId, operation: 'list', message: msg, done: true, error: msg });
    return { info, entries: [], stdoutTail: '', stderrTail: msg };
  }

  const args = validKey ? ['--aes-key', validKey, 'list', targetPath] : ['list', targetPath];
  const command = formatSafeCommand(exePath, args);

  onProgress?.({ jobId, operation: 'list', message: `Streaming index from ${path.basename(targetPath)}...`, entriesFound: 0 });

  return new Promise((resolve, reject) => {
    const child = spawn(exePath, args, {
      shell: false,
      windowsHide: true,
      env: options?.spawnEnv ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    activeArchiveJobs.set(jobId, child);

    const entries: ArchiveEntry[] = [];
    let stdoutTail = '';
    let stderrTail = '';
    let lastEmit = 0;

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = appendTail(stderrTail, chunk.toString('utf-8'));
    });

    if (child.stdout) {
      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      rl.on('line', (line) => {
        stdoutTail = appendTail(stdoutTail, `${line}\n`);
        const parsed = isIoStore ? parseRetocListOutput(line)[0] : toArchiveEntry(line);
        if (parsed) {
          entries.push(parsed);
          const now = Date.now();
          if (now - lastEmit > 150) {
            lastEmit = now;
            onProgress?.({
              jobId,
              operation: 'list',
              message: `Indexed ${entries.length.toLocaleString()} entries...`,
              entriesFound: entries.length,
            });
          }
        }
      });
    }

    child.on('error', (err) => {
      activeArchiveJobs.delete(jobId);
      reject(err);
    });

    child.on('close', (code) => {
      activeArchiveJobs.delete(jobId);
      if (code !== 0) {
        const diag = classifyArchiveError(stderrTail, stdoutTail, code, true, isIoStore ? 'Retoc' : 'RePak');
        getAppLogger()?.warn('archive:list', `Archive list failed (${path.basename(targetPath)}, exit=${code}): ${diag.diagnosticReason}`, {
          meta: {
            toolId,
            targetPath,
            exitCode: code,
            entriesFound: entries.length,
            stderrTail: stderrTail.slice(-1500),
            stdoutTail: stdoutTail.slice(-1000),
          },
        });
        onProgress?.({
          jobId,
          operation: 'list',
          message: diag.diagnosticReason,
          entriesFound: entries.length,
          done: true,
          error: diag.diagnosticReason,
        });
        resolve({
          info: {
            ...info,
            entryCount: entries.length,
            status: diag.status,
            requiresOodle: info.requiresOodle || diag.status === 'missing_compression_dependency',
            requiresAesKey: diag.status === 'encryption_key_required',
            diagnosticReason: diag.diagnosticReason,
            exitCode: code,
            command,
            stdoutTail,
            stderrTail,
            warnings: Array.from(new Set([...info.warnings, diag.diagnosticReason])),
          },
          entries,
          stdoutTail,
          stderrTail,
        });
        return;
      }

      onProgress?.({
        jobId,
        operation: 'list',
        message: `Indexed ${entries.length.toLocaleString()} entries.`,
        entriesFound: entries.length,
        done: true,
      });
      const finalInfo: ArchiveInfo = {
        ...info,
        entryCount: entries.length,
        status: 'index_readable',
        exitCode: code,
        command,
        stdoutTail,
        stderrTail,
      };
      if (entries.length > 0) {
        if (archiveIndexSessionCache.size >= MAX_INDEX_CACHE_ENTRIES) {
          const oldestKey = archiveIndexSessionCache.keys().next().value;
          if (oldestKey) archiveIndexSessionCache.delete(oldestKey);
        }
        archiveIndexSessionCache.set(cacheKey, {
          mtimeMs: targetStat.mtimeMs,
          sizeBytes: targetStat.size,
          info: finalInfo,
          entries,
          stdoutTail,
          stderrTail,
        });
      }
      resolve({
        info: finalInfo,
        entries,
        stdoutTail,
        stderrTail,
      });
    });
  });
}

export async function extractArchive(params: {
  archivePath: string;
  outputDir: string;
  toolsDir: string;
  selectedPaths?: string[];
  aesKey?: string;
  jobId: string;
  spawnEnv?: NodeJS.ProcessEnv;
  onProgress?: (event: ArchiveProgressEvent) => void;
}): Promise<{ ok: boolean; extractedCount: number; outputDir: string; stdoutTail: string; stderrTail: string; error?: string }> {
  const { archivePath, outputDir, toolsDir, selectedPaths, aesKey, jobId, spawnEnv, onProgress } = params;
  const { resolved, ext } = assertArchiveFile(archivePath);
  const validKey = normalizeAesKey(aesKey);
  const safeOutputDir = path.resolve(outputDir);
  fs.mkdirSync(safeOutputDir, { recursive: true });

  // Disk space safeguard before extraction
  const space = getDiskSpace(safeOutputDir);
  if (space.totalBytes > 0 && space.freeBytes < 64 * 1024 * 1024) {
    const err = `Insufficient disk space at ${safeOutputDir} (less than 64 MB free).`;
    return { ok: false, extractedCount: 0, outputDir: safeOutputDir, stdoutTail: '', stderrTail: '', error: err };
  }

  // Validate every selected path against traversal before launching CLI (allowing UE ../../../ mount prefixes)
  const safeSelected = (selectedPaths ?? []).map((entryPath) =>
    normalizeUnrealArchiveExtractPath(safeOutputDir, entryPath),
  );

  const isIoStore = ext === '.utoc' || ext === '.ucas';
  const toolId = isIoStore ? 'retoc' : 'repak';
  const exePath = getInstalledToolExecutable(toolsDir, toolId);
  if (!exePath) {
    const error = `${isIoStore ? 'Retoc' : 'RePak'} is not installed. Install it from Dependencies first.`;
    return { ok: false, extractedCount: 0, outputDir: safeOutputDir, stdoutTail: '', stderrTail: '', error };
  }

  const targetPath = isIoStore ? resolveIoStoreUtocPath(resolved, ext) : resolved;
  const caps = await probeArchiveToolCapabilities(toolsDir, toolId);

  if (!isIoStore && safeSelected.length > 0 && caps.rawHelp && !caps.supportsIncludeFlag) {
    return {
      ok: false,
      extractedCount: 0,
      outputDir: safeOutputDir,
      stdoutTail: '',
      stderrTail: '',
      error: `Installed RePak (${caps.version ?? 'unknown'}) does not advertise -i/--include in "repak unpack --help". Refusing to unpack the entire archive automatically.`,
    };
  }

  cancelledJobIds.delete(jobId);

  // Prepare batch argument lists. When selective unpacking in RePak, size each batch dynamically below
  // Windows CreateProcessW's 32,767 char limit so we minimize process launches while never triggering ENAMETOOLONG.
  const buildRepakBatchArgs = (chunk: string[]): string[] => {
    const batchArgs = validKey ? ['--aes-key', validKey, 'unpack'] : ['unpack'];
    for (const p of chunk) {
      batchArgs.push('-i', p);
    }
    batchArgs.push('-o', safeOutputDir, targetPath);
    return batchArgs;
  };

  const batches: { args: string[]; itemsCount: number; chunk?: string[] }[] = [];
  if (isIoStore) {
    batches.push({
      args: validKey
        ? ['--aes-key', validKey, 'unpack', targetPath, safeOutputDir]
        : ['unpack', targetPath, safeOutputDir],
      itemsCount: 0,
    });
  } else if (safeSelected.length === 0) {
    batches.push({
      args: validKey
        ? ['--aes-key', validKey, 'unpack', '-o', safeOutputDir, targetPath]
        : ['unpack', '-o', safeOutputDir, targetPath],
      itemsCount: 0,
    });
  } else {
    const baseCmdLen =
      exePath.length +
      targetPath.length +
      safeOutputDir.length +
      (validKey ? validKey.length + 14 : 0) +
      64;
    const maxCliPayload = Math.max(4000, 24000 - baseCmdLen);
    const chunks = chunkSelectedPathsForCli(safeSelected, maxCliPayload, 500);
    for (const chunk of chunks) {
      batches.push({ args: buildRepakBatchArgs(chunk), itemsCount: chunk.length, chunk });
    }
  }

  onProgress?.({
    jobId,
    operation: 'extract',
    message:
      safeSelected.length > 0 && !isIoStore
        ? `Extracting ${safeSelected.length} selected file(s) across ${batches.length} batch(es)...`
        : `Extracting archive to ${safeOutputDir}...`,
    filesProcessed: 0,
    totalFiles: safeSelected.length > 0 ? safeSelected.length : undefined,
  });

  let aggregatedStdoutTail = '';
  let aggregatedStderrTail = '';
  let totalProcessed = 0;
  let accumulatedItems = 0;

  for (let bIndex = 0; bIndex < batches.length; bIndex += 1) {
    if (cancelledJobIds.has(jobId)) {
      cancelledJobIds.delete(jobId);
      const cancelMsg = 'Extraction cancelled by user.';
      onProgress?.({ jobId, operation: 'extract', message: cancelMsg, done: true, error: cancelMsg });
      return {
        ok: false,
        extractedCount: accumulatedItems,
        outputDir: safeOutputDir,
        stdoutTail: aggregatedStdoutTail,
        stderrTail: aggregatedStderrTail,
        error: cancelMsg,
      };
    }

    const currentBatch = batches[bIndex];
    const { args: batchArgs, itemsCount } = currentBatch;
    const isMultiBatch = batches.length > 1;

    if (isMultiBatch) {
      onProgress?.({
        jobId,
        operation: 'extract',
        message: `Extracting batch ${bIndex + 1}/${batches.length} (${accumulatedItems}/${safeSelected.length} files)...`,
        filesProcessed: accumulatedItems,
        totalFiles: safeSelected.length,
      });
    }

    const batchResult = await new Promise<{ ok: boolean; stdoutTail: string; stderrTail: string; lines: number; error?: string }>((resolve) => {
      let bStdout = '';
      let bStderr = '';
      let bLines = 0;

      let child: ChildProcess;
      try {
        child = spawn(exePath, batchArgs, {
          shell: false,
          windowsHide: true,
          env: spawnEnv ?? process.env,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        activeArchiveJobs.set(jobId, child);
      } catch (spawnErr: unknown) {
        activeArchiveJobs.delete(jobId);
        const errMsg = spawnErr instanceof Error ? spawnErr.message : String(spawnErr);
        resolve({ ok: false, stdoutTail: '', stderrTail: '', lines: 0, error: errMsg });
        return;
      }

      child.stdout?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf-8');
        bStdout = appendTail(bStdout, text);
        const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
        bLines += lines.length;
        if (!isMultiBatch) {
          onProgress?.({
            jobId,
            operation: 'extract',
            message: lines[lines.length - 1]?.slice(0, 140) ?? 'Extracting...',
            filesProcessed: totalProcessed + bLines,
            totalFiles: safeSelected.length > 0 ? safeSelected.length : undefined,
          });
        }
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        bStderr = appendTail(bStderr, chunk.toString('utf-8'));
      });

      child.on('error', (err) => {
        activeArchiveJobs.delete(jobId);
        resolve({ ok: false, stdoutTail: bStdout, stderrTail: bStderr, lines: bLines, error: err.message });
      });

      child.on('close', (code) => {
        activeArchiveJobs.delete(jobId);
        if (code !== 0) {
          const error = bStderr.trim() || `${toolId} unpack failed with exit code ${code ?? 'unknown'}.`;
          resolve({ ok: false, stdoutTail: bStdout, stderrTail: bStderr, lines: bLines, error });
        } else {
          resolve({ ok: true, stdoutTail: bStdout, stderrTail: bStderr, lines: bLines });
        }
      });
    });

    aggregatedStdoutTail = appendTail(aggregatedStdoutTail, batchResult.stdoutTail);
    aggregatedStderrTail = appendTail(aggregatedStderrTail, batchResult.stderrTail);
    totalProcessed += batchResult.lines;

    if (!batchResult.ok) {
      const err = batchResult.error ?? `${toolId} unpack failed on batch ${bIndex + 1}.`;
      // Adaptive ENAMETOOLONG safety: automatically bisect batch if CLI length exceeded OS ceiling
      if (/ENAMETOOLONG/i.test(err) && currentBatch.chunk && currentBatch.chunk.length > 1) {
        const mid = Math.ceil(currentBatch.chunk.length / 2);
        const left = currentBatch.chunk.slice(0, mid);
        const right = currentBatch.chunk.slice(mid);
        batches.splice(
          bIndex + 1,
          0,
          { args: buildRepakBatchArgs(left), itemsCount: left.length, chunk: left },
          { args: buildRepakBatchArgs(right), itemsCount: right.length, chunk: right },
        );
        continue;
      }

      onProgress?.({ jobId, operation: 'extract', message: err, done: true, error: err });
      return {
        ok: false,
        extractedCount: accumulatedItems,
        outputDir: safeOutputDir,
        stdoutTail: aggregatedStdoutTail,
        stderrTail: aggregatedStderrTail,
        error: err,
      };
    }

    accumulatedItems += itemsCount;
    if (isMultiBatch) {
      onProgress?.({
        jobId,
        operation: 'extract',
        message: `Extracted batch ${bIndex + 1}/${batches.length} (${accumulatedItems}/${safeSelected.length} files)`,
        filesProcessed: accumulatedItems,
        totalFiles: safeSelected.length,
      });
    }
  }

  cancelledJobIds.delete(jobId);
  const finalExtractedCount = safeSelected.length > 0 ? safeSelected.length : Math.max(1, totalProcessed);

  onProgress?.({
    jobId,
    operation: 'extract',
    message: `Extraction complete to ${safeOutputDir}`,
    filesProcessed: finalExtractedCount,
    totalFiles: finalExtractedCount,
    done: true,
  });

  return {
    ok: true,
    extractedCount: finalExtractedCount,
    outputDir: safeOutputDir,
    stdoutTail: aggregatedStdoutTail,
    stderrTail: aggregatedStderrTail,
  };
}

export async function packArchive(params: {
  inputDir: string;
  outputPakPath: string;
  toolsDir: string;
  version?: string;
  mountPoint?: string;
  jobId: string;
  spawnEnv?: NodeJS.ProcessEnv;
  onProgress?: (event: ArchiveProgressEvent) => void;
}): Promise<{ ok: boolean; outputPakPath: string; stdoutTail: string; stderrTail: string; error?: string }> {
  const { inputDir, outputPakPath, toolsDir, version, mountPoint, jobId, spawnEnv, onProgress } = params;
  const safeInputDir = assertExistingDirectory(inputDir);
  const safeOutputPak = path.resolve(outputPakPath);
  if (path.extname(safeOutputPak).toLowerCase() !== '.pak') {
    return {
      ok: false,
      outputPakPath: safeOutputPak,
      stdoutTail: '',
      stderrTail: '',
      error: 'Output file must end with .pak extension.',
    };
  }

  const exePath = getInstalledToolExecutable(toolsDir, 'repak');
  if (!exePath) {
    return {
      ok: false,
      outputPakPath: safeOutputPak,
      stdoutTail: '',
      stderrTail: '',
      error: 'RePak is not installed. Install RePak from Dependencies to pack .pak archives.',
    };
  }

  fs.mkdirSync(path.dirname(safeOutputPak), { recursive: true });
  const args: string[] = ['pack'];
  if (version && /^V?\d+$/i.test(version.trim())) {
    args.push('--version', version.trim().toUpperCase().startsWith('V') ? version.trim().toUpperCase() : `V${version.trim()}`);
  }
  if (mountPoint && mountPoint.trim()) {
    args.push('--mount-point', mountPoint.trim());
  }
  args.push(safeInputDir, safeOutputPak);

  onProgress?.({ jobId, operation: 'pack', message: `Packing ${path.basename(safeOutputPak)}...` });
  const res = await runSpawnCapture(exePath, args, jobId, spawnEnv);
  if (res.code !== 0 || !fs.existsSync(safeOutputPak) || fs.statSync(safeOutputPak).size === 0) {
    const error = res.stderr.trim() || `repak pack failed (exit ${res.code ?? 'unknown'}).`;
    getAppLogger()?.error('archive:pack', new Error(error), {
      meta: {
        jobId,
        args,
        version,
        mountPoint,
        inputDir: safeInputDir,
        outputPakPath: safeOutputPak,
        exitCode: res.code,
        stderrTail: res.stderr.slice(-2000),
        stdoutTail: res.stdout.slice(-1500),
      },
    });
    onProgress?.({ jobId, operation: 'pack', message: error, done: true, error });
    return { ok: false, outputPakPath: safeOutputPak, stdoutTail: res.stdout, stderrTail: res.stderr, error };
  }

  onProgress?.({ jobId, operation: 'pack', message: `Created ${safeOutputPak}`, done: true });
  return { ok: true, outputPakPath: safeOutputPak, stdoutTail: res.stdout, stderrTail: res.stderr };
}

/**
 * Converts a staged legacy asset directory (or .pak archive) into an Unreal Engine
 * IoStore Zen container pair (.utoc + .ucas) using `retoc to-zen`.
 */
export async function packIoStoreArchive(params: {
  inputPath: string;
  outputUtocPath: string;
  toolsDir: string;
  ueVersion?: string;
  aesKey?: string;
  jobId: string;
  spawnEnv?: NodeJS.ProcessEnv;
  onProgress?: (event: ArchiveProgressEvent) => void;
}): Promise<{
  ok: boolean;
  outputUtocPath: string;
  outputUcasPath: string;
  stdoutTail: string;
  stderrTail: string;
  error?: string;
}> {
  const { inputPath, outputUtocPath, toolsDir, ueVersion, aesKey, jobId, spawnEnv, onProgress } = params;
  const safeInput = path.resolve(inputPath);
  const safeUtoc = path.resolve(outputUtocPath);
  const safeUcas = safeUtoc.replace(/\.utoc$/i, '.ucas');

  if (!fs.existsSync(safeInput)) {
    return {
      ok: false,
      outputUtocPath: safeUtoc,
      outputUcasPath: safeUcas,
      stdoutTail: '',
      stderrTail: '',
      error: `IoStore input path not found: ${safeInput}`,
    };
  }
  if (!safeUtoc.toLowerCase().endsWith('.utoc')) {
    return {
      ok: false,
      outputUtocPath: safeUtoc,
      outputUcasPath: safeUcas,
      stdoutTail: '',
      stderrTail: '',
      error: 'Output IoStore path must end with .utoc extension.',
    };
  }

  const exePath = getInstalledToolExecutable(toolsDir, 'retoc');
  if (!exePath) {
    return {
      ok: false,
      outputUtocPath: safeUtoc,
      outputUcasPath: safeUcas,
      stdoutTail: '',
      stderrTail: '',
      error: 'Retoc is not installed. Install Retoc from Dependencies to build UE5 IoStore (.utoc/.ucas) patches.',
    };
  }

  fs.mkdirSync(path.dirname(safeUtoc), { recursive: true });
  const args: string[] = [];
  const validKey = normalizeAesKey(aesKey);
  if (validKey) {
    args.push('--aes-key', validKey);
  }
  args.push('to-zen');
  if (ueVersion && /^UE[45]_\d+$/i.test(ueVersion.trim())) {
    args.push('--version', ueVersion.trim().toUpperCase());
  }
  args.push(safeInput, safeUtoc);

  onProgress?.({ jobId, operation: 'pack', message: `Packing IoStore ${path.basename(safeUtoc)}...` });
  const res = await runSpawnCapture(exePath, args, jobId, spawnEnv);
  const hasUtoc = fs.existsSync(safeUtoc) && fs.statSync(safeUtoc).size > 0;
  const hasUcas = fs.existsSync(safeUcas) && fs.statSync(safeUcas).size > 0;

  if (res.code !== 0 || !hasUtoc || !hasUcas) {
    const error = res.stderr.trim() || `retoc to-zen failed (exit ${res.code ?? 'unknown'}).`;
    getAppLogger()?.error('archive:packIoStore', new Error(error), {
      meta: {
        jobId,
        args,
        ueVersion,
        inputPath: safeInput,
        outputUtocPath: safeUtoc,
        exitCode: res.code,
        hasUtoc,
        hasUcas,
        stderrTail: res.stderr.slice(-2000),
        stdoutTail: res.stdout.slice(-1500),
      },
    });
    onProgress?.({ jobId, operation: 'pack', message: error, done: true, error });
    return { ok: false, outputUtocPath: safeUtoc, outputUcasPath: safeUcas, stdoutTail: res.stdout, stderrTail: res.stderr, error };
  }

  onProgress?.({ jobId, operation: 'pack', message: `Created ${safeUtoc}`, done: true });
  return { ok: true, outputUtocPath: safeUtoc, outputUcasPath: safeUcas, stdoutTail: res.stdout, stderrTail: res.stderr };
}

function countFilesInDirRecursive(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += countFilesInDirRecursive(full);
    else if (entry.isFile()) total += 1;
  }
  return total;
}

/**
 * Runs a real end-to-end RePak test on a user-selected .pak archive:
 * 1. Runs `repak info` to inspect encryption & compression methods cleanly.
 * 2. Distinguishes AES encryption failure from Oodle compression requirements.
 * 3. Runs `repak list` to verify index readability and choose one small test entry.
 * 4. Runs `repak unpack -i <entry>` into an isolated temp directory (cleaned immediately)
 *    to genuinely test decompression before marking RePak/Oodle as verified.
 */
export async function testRepakWithArchive(params: {
  archivePath: string;
  toolsDir: string;
  db: QartuDatabase;
  aesKey?: string;
}): Promise<RepakArchiveTestResult> {
  const { archivePath, toolsDir, db, aesKey } = params;
  const currentOodle = getOodleConfigState(toolsDir, db);
  const spawnEnv = buildRepakSpawnEnv(toolsDir, currentOodle);
  const now = new Date().toISOString();

  let resolved: string;
  let ext: string;
  try {
    const validated = assertArchiveFile(archivePath);
    resolved = validated.resolved;
    ext = validated.ext;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid archive path.';
    return {
      ok: false,
      archivePath,
      repakInstalled: Boolean(getInstalledToolExecutable(toolsDir, 'repak')),
      requiresOodle: false,
      requiresAesKey: false,
      entryCount: 0,
      decompressionTested: false,
      stepFailed: 'info',
      diagnosticReason: msg,
      oodleState: currentOodle,
      stdoutTail: '',
      stderrTail: msg,
    };
  }

  if (ext !== '.pak') {
    const msg = 'Archive test with RePak requires a .pak archive (.utoc/.ucas IoStore containers use Retoc).';
    return {
      ok: false,
      archivePath: resolved,
      repakInstalled: Boolean(getInstalledToolExecutable(toolsDir, 'repak')),
      requiresOodle: false,
      requiresAesKey: false,
      entryCount: 0,
      decompressionTested: false,
      stepFailed: 'info',
      diagnosticReason: msg,
      oodleState: currentOodle,
      stdoutTail: '',
      stderrTail: '',
    };
  }

  let validKey: string | undefined;
  try {
    validKey = normalizeAesKey(aesKey);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid AES key format.';
    return {
      ok: false,
      archivePath: resolved,
      repakInstalled: Boolean(getInstalledToolExecutable(toolsDir, 'repak')),
      requiresOodle: false,
      requiresAesKey: true,
      entryCount: 0,
      decompressionTested: false,
      stepFailed: 'info',
      diagnosticReason: msg,
      oodleState: currentOodle,
      stdoutTail: '',
      stderrTail: msg,
    };
  }

  const caps = await probeArchiveToolCapabilities(toolsDir, 'repak');
  if (!caps.installed || !caps.executablePath) {
    const msg = 'RePak executable is not installed. Install RePak before testing a .pak archive.';
    return {
      ok: false,
      archivePath: resolved,
      repakInstalled: false,
      requiresOodle: false,
      requiresAesKey: false,
      entryCount: 0,
      decompressionTested: false,
      stepFailed: 'repak_missing',
      diagnosticReason: msg,
      oodleState: currentOodle,
      stdoutTail: '',
      stderrTail: msg,
    };
  }

  const repakExe = caps.executablePath;
  const infoArgs = validKey ? ['--aes-key', validKey, 'info', resolved] : ['info', resolved];
  const infoCmd = formatSafeCommand(repakExe, infoArgs);
  const infoRes = await runSpawnCapture(repakExe, infoArgs, undefined, spawnEnv);

  if (infoRes.code !== 0) {
    const diag = classifyArchiveError(infoRes.stderr, infoRes.stdout, infoRes.code, true, 'RePak');
    const isAes = diag.status === 'encryption_key_required';
    const isOodle = diag.status === 'missing_compression_dependency';
    const nextOodleState = isOodle
      ? saveOodleTestOutcome(toolsDir, db, {
          verificationState: 'validation_failed',
          lastTestedArchive: resolved,
          lastTestedAt: now,
          lastTestError: diag.diagnosticReason,
        })
      : currentOodle;
    return {
      ok: false,
      archivePath: resolved,
      repakInstalled: true,
      requiresOodle: isOodle,
      requiresAesKey: isAes,
      encrypted: isAes ? true : undefined,
      entryCount: 0,
      decompressionTested: false,
      stepFailed: 'info',
      diagnosticReason: diag.diagnosticReason,
      oodleState: nextOodleState,
      exitCode: infoRes.code,
      command: infoCmd,
      stdoutTail: infoRes.stdout,
      stderrTail: infoRes.stderr,
    };
  }

  const parsedInfo = parseRepakInfoOutput(infoRes.stdout);
  const requiresOodle = parsedInfo.requiresOodle;
  const requiresAesKey = Boolean(parsedInfo.encrypted && !validKey);

  if (requiresAesKey) {
    const msg = 'Archive is AES-encrypted and requires a valid 64-hex AES-256 key (not an Oodle issue).';
    return {
      ok: false,
      archivePath: resolved,
      repakInstalled: true,
      requiresOodle,
      requiresAesKey: true,
      compression: parsedInfo.compression,
      encrypted: true,
      entryCount: parsedInfo.entryCount ?? 0,
      decompressionTested: false,
      stepFailed: 'info',
      diagnosticReason: msg,
      oodleState: currentOodle,
      exitCode: infoRes.code,
      command: infoCmd,
      stdoutTail: infoRes.stdout,
      stderrTail: infoRes.stderr,
    };
  }

  // Step 2: Run repak list
  const listArgs = validKey ? ['--aes-key', validKey, 'list', resolved] : ['list', resolved];
  const listCmd = formatSafeCommand(repakExe, listArgs);
  const listRes = await new Promise<{ code: number | null; stdoutTail: string; stderrTail: string; entriesCount: number; sampleEntry?: string }>((resolve) => {
    const child = spawn(repakExe, listArgs, {
      shell: false,
      windowsHide: true,
      env: spawnEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdoutTail = '';
    let stderrTail = '';
    let entriesCount = 0;
    let firstEntry: string | undefined;
    let preferredEntry: string | undefined;

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = appendTail(stderrTail, chunk.toString('utf-8'));
    });

    if (child.stdout) {
      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      rl.on('line', (line) => {
        stdoutTail = appendTail(stdoutTail, `${line}\n`);
        const entry = toArchiveEntry(line);
        if (entry) {
          entriesCount += 1;
          if (!firstEntry) firstEntry = entry.path;
          if (
            !preferredEntry &&
            /\.(ini|json|txt|uproject|locmeta|locres|po|csv)$/i.test(entry.name)
          ) {
            preferredEntry = entry.path;
          }
        }
      });
    }

    child.on('error', (err) => {
      resolve({ code: -1, stdoutTail, stderrTail: err.message, entriesCount, sampleEntry: preferredEntry ?? firstEntry });
    });
    child.on('close', (code) => {
      resolve({ code, stdoutTail, stderrTail, entriesCount, sampleEntry: preferredEntry ?? firstEntry });
    });
  });

  if (listRes.code !== 0) {
    const diag = classifyArchiveError(listRes.stderrTail, listRes.stdoutTail, listRes.code, true, 'RePak');
    const isAes = diag.status === 'encryption_key_required';
    const isOodle = !isAes && (requiresOodle || diag.status === 'missing_compression_dependency');
    const nextOodleState = isOodle
      ? saveOodleTestOutcome(toolsDir, db, {
          verificationState: 'validation_failed',
          lastTestedArchive: resolved,
          lastTestedAt: now,
          lastTestError: diag.diagnosticReason,
        })
      : currentOodle;
    return {
      ok: false,
      archivePath: resolved,
      repakInstalled: true,
      requiresOodle: isOodle,
      requiresAesKey: isAes,
      compression: parsedInfo.compression,
      encrypted: parsedInfo.encrypted,
      entryCount: listRes.entriesCount || parsedInfo.entryCount || 0,
      decompressionTested: false,
      stepFailed: 'list',
      diagnosticReason: diag.diagnosticReason,
      oodleState: nextOodleState,
      exitCode: listRes.code,
      command: listCmd,
      stdoutTail: listRes.stdoutTail,
      stderrTail: listRes.stderrTail,
    };
  }

  // Step 3: Exercise real single-entry decompression if possible
  const sampleEntry = listRes.sampleEntry;
  if (!sampleEntry) {
    const msg = 'Archive index is readable but contains 0 extractable file entries to decompression-test.';
    return {
      ok: true,
      archivePath: resolved,
      repakInstalled: true,
      requiresOodle,
      requiresAesKey: false,
      compression: parsedInfo.compression,
      encrypted: parsedInfo.encrypted,
      entryCount: listRes.entriesCount,
      decompressionTested: false,
      diagnosticReason: msg,
      oodleState: currentOodle,
      exitCode: 0,
      command: listCmd,
      stdoutTail: listRes.stdoutTail,
      stderrTail: listRes.stderrTail,
    };
  }

  const tempExtractDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartugame-repak-test-'));
  try {
    const unpackArgs = validKey
      ? ['--aes-key', validKey, 'unpack', '-i', sampleEntry, '-o', tempExtractDir, resolved]
      : ['unpack', '-i', sampleEntry, '-o', tempExtractDir, resolved];
    const unpackCmd = formatSafeCommand(repakExe, unpackArgs);
    const unpackRes = await runSpawnCapture(repakExe, unpackArgs, undefined, spawnEnv);
    const extractedFiles = countFilesInDirRecursive(tempExtractDir);

    if (unpackRes.code !== 0 || extractedFiles === 0) {
      const diag = classifyArchiveError(unpackRes.stderr, unpackRes.stdout, unpackRes.code, true, 'RePak');
      const isAes = diag.status === 'encryption_key_required';
      const isOodle = !isAes && (requiresOodle || diag.status === 'missing_compression_dependency');
      let reason = diag.diagnosticReason;
      if (isOodle && currentOodle.configured && currentOodle.fileName) {
        reason = `${diag.diagnosticReason} Configured DLL (${currentOodle.fileName}) failed to decompress "${sampleEntry}" — check whether this game requires a different oo2core_* major version.`;
      }
      const nextOodleState = isOodle
        ? saveOodleTestOutcome(toolsDir, db, {
            verificationState: 'validation_failed',
            lastTestedArchive: resolved,
            lastTestedAt: now,
            lastTestError: reason,
          })
        : currentOodle;
      return {
        ok: false,
        archivePath: resolved,
        repakInstalled: true,
        requiresOodle: isOodle,
        requiresAesKey: isAes,
        compression: parsedInfo.compression,
        encrypted: parsedInfo.encrypted,
        entryCount: listRes.entriesCount || parsedInfo.entryCount || 0,
        testedEntryPath: sampleEntry,
        decompressionTested: false,
        stepFailed: 'unpack_sample',
        diagnosticReason: reason,
        oodleState: nextOodleState,
        exitCode: unpackRes.code,
        command: unpackCmd,
        stdoutTail: unpackRes.stdout,
        stderrTail: unpackRes.stderr,
      };
    }

    let nextOodleState = currentOodle;
    let reason: string;
    if (requiresOodle) {
      nextOodleState = saveOodleTestOutcome(toolsDir, db, {
        verificationState: 'verified_on_archive',
        lastTestedArchive: resolved,
        lastTestedAt: now,
        lastTestError: undefined,
      });
      reason = `Real Oodle decompression succeeded on "${sampleEntry}" using ${currentOodle.fileName ?? 'Oodle DLL'} (${parsedInfo.compression ?? 'Oodle'}).`;
    } else {
      const compLabel = parsedInfo.compression || 'Uncompressed / Standard';
      reason = `Real archive test succeeded on "${sampleEntry}" (Compression: ${compLabel}). This archive does not use Oodle compression.`;
    }

    return {
      ok: true,
      archivePath: resolved,
      repakInstalled: true,
      requiresOodle,
      requiresAesKey: false,
      compression: parsedInfo.compression,
      encrypted: parsedInfo.encrypted,
      entryCount: listRes.entriesCount || parsedInfo.entryCount || 0,
      testedEntryPath: sampleEntry,
      decompressionTested: true,
      diagnosticReason: reason,
      oodleState: nextOodleState,
      exitCode: 0,
      command: unpackCmd,
      stdoutTail: unpackRes.stdout,
      stderrTail: unpackRes.stderr,
    };
  } finally {
    fs.rmSync(tempExtractDir, { recursive: true, force: true });
  }
}

export { getDefaultOodleState };

function toAssetCategoryFromResource(resourceType?: ResourceType, ext?: string): AssetCategory {
  if (ext === '.srt' || ext === '.vtt') return 'subtitle';
  switch (resourceType) {
    case 'LOCALIZATION_RESOURCE':
    case 'TEXT_RESOURCE':
    case 'UNREAL_ASSET':
      return 'text';
    case 'FONT_RESOURCE':
      return 'font';
    case 'AUDIO_RESOURCE':
      return 'audio';
    case 'PAK_ARCHIVE':
    case 'IOSTORE_CONTAINER':
      return 'archive';
    default:
      return 'other';
  }
}

function isLocalizationDiffCandidate(entry: PakDiffEntry): boolean {
  const lower = entry.path.toLowerCase();
  if (entry.resourceType === 'LOCALIZATION_RESOURCE') return true;
  if (entry.category === 'subtitle') return true;
  if (entry.resourceType === 'TEXT_RESOURCE') {
    return (
      lower.includes('local') ||
      lower.includes('dialog') ||
      lower.includes('subtit') ||
      lower.includes('string') ||
      lower.includes('text')
    );
  }
  if (entry.resourceType === 'UNREAL_ASSET') {
    return (
      lower.includes('/localization/') ||
      lower.includes('stringtable') ||
      lower.includes('datatable') ||
      lower.includes('dialogue') ||
      lower.includes('subtitle')
    );
  }
  return false;
}

export function computePakEntryDiff(
  entriesA: ArchiveEntry[],
  entriesB: ArchiveEntry[],
  archiveA: ArchiveInfo,
  archiveB: ArchiveInfo,
  warnings: string[] = [],
): PakComparisonResult {
  const mapA = new Map<string, ArchiveEntry>();
  for (const a of entriesA) {
    mapA.set(a.path.replace(/\\/g, '/').toLowerCase(), a);
  }
  const mapB = new Map<string, ArchiveEntry>();
  for (const b of entriesB) {
    mapB.set(b.path.replace(/\\/g, '/').toLowerCase(), b);
  }

  const added: PakDiffEntry[] = [];
  const replaced: PakDiffEntry[] = [];
  const baseOnlyAll: PakDiffEntry[] = [];

  for (const [key, entryB] of mapB.entries()) {
    const entryA = mapA.get(key);
    const category = toAssetCategoryFromResource(entryB.resourceType, entryB.extension);
    if (entryA) {
      replaced.push({
        path: entryB.path,
        name: entryB.name,
        directory: entryB.directory,
        status: 'replaced',
        category,
        resourceType: entryB.resourceType,
        sizeA: entryA.uncompressedSizeBytes ?? entryA.sizeBytes,
        sizeB: entryB.uncompressedSizeBytes ?? entryB.sizeBytes,
        compressedA: entryA.compressed,
        compressedB: entryB.compressed,
      });
    } else {
      added.push({
        path: entryB.path,
        name: entryB.name,
        directory: entryB.directory,
        status: 'added',
        category,
        resourceType: entryB.resourceType,
        sizeB: entryB.uncompressedSizeBytes ?? entryB.sizeBytes,
        compressedB: entryB.compressed,
      });
    }
  }

  for (const [key, entryA] of mapA.entries()) {
    if (!mapB.has(key)) {
      baseOnlyAll.push({
        path: entryA.path,
        name: entryA.name,
        directory: entryA.directory,
        status: 'unchanged',
        category: toAssetCategoryFromResource(entryA.resourceType, entryA.extension),
        resourceType: entryA.resourceType,
        sizeA: entryA.uncompressedSizeBytes ?? entryA.sizeBytes,
        compressedA: entryA.compressed,
      });
    }
  }

  const modEntries = [...added, ...replaced];
  const localizationFiles = modEntries.filter(isLocalizationDiffCandidate);
  const fontFiles = modEntries.filter((e) => e.category === 'font');
  const audioFiles = modEntries.filter((e) => e.category === 'audio');

  // Sort baseOnly prioritizing localization/font/text files, capped for safe IPC serialization
  baseOnlyAll.sort((a, b) => {
    const aLoc = isLocalizationDiffCandidate(a) || a.category === 'font' ? 0 : 1;
    const bLoc = isLocalizationDiffCandidate(b) || b.category === 'font' ? 0 : 1;
    if (aLoc !== bLoc) return aLoc - bLoc;
    return a.path.localeCompare(b.path);
  });

  return {
    archiveA,
    archiveB,
    totalEntriesA: entriesA.length,
    totalEntriesB: entriesB.length,
    added,
    replaced,
    baseOnly: baseOnlyAll.slice(0, 2000),
    unchangedCount: baseOnlyAll.length,
    localizationFiles,
    fontFiles,
    audioFiles,
    warnings,
  };
}

export async function comparePakArchives(params: {
  archivePathA: string;
  archivePathB: string;
  toolsDir: string;
  aesKeyA?: string;
  aesKeyB?: string;
  jobId?: string;
  spawnEnv?: NodeJS.ProcessEnv;
  oodleState?: OodleConfigState;
}): Promise<PakComparisonResult> {
  const baseJob = params.jobId ?? `cmp_${Date.now()}`;
  const resA = await listArchiveEntries(
    params.archivePathA,
    params.toolsDir,
    `${baseJob}_a`,
    undefined,
    params.aesKeyA,
    { spawnEnv: params.spawnEnv, oodleState: params.oodleState },
  );
  const resB = await listArchiveEntries(
    params.archivePathB,
    params.toolsDir,
    `${baseJob}_b`,
    undefined,
    params.aesKeyB,
    { spawnEnv: params.spawnEnv, oodleState: params.oodleState },
  );

  const warnings = [...resA.info.warnings, ...resB.info.warnings];
  return computePakEntryDiff(resA.entries, resB.entries, resA.info, resB.info, warnings);
}


