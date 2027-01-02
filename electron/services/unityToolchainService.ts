/**
 * Managed off-thread process runner for Unity external/bundled CLI helpers
 * (`QartuUnityHelper.exe`, optional user-installed `Cpp2IL.exe`).
 *
 * Security & Reliability:
 * - Always invokes executables via `spawn(exe, args, { shell: false, windowsHide: true })`.
 * - Enforces hard timeout, AbortSignal cancellation, and bounded stdout/stderr capture.
 * - Cleans up temporary dump directories reliably in `finally`.
 * - Never blocks the Electron main event loop or renderer UI.
 */

import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

export interface UnityProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  cancelled: boolean;
  durationMs: number;
}

export interface RunUnityToolOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  cwd?: string;
  maxOutputBytes?: number;
}

export interface UnityHelperInspectResult {
  ok: boolean;
  kind?: 'bundle' | 'serialized_file';
  path?: string;
  unityVersion?: string;
  formatVersion?: number;
  flags?: number;
  compressionType?: string;
  typeTreeEnabled?: boolean;
  objectCount?: number;
  hasClassData?: boolean;
  directoryCount?: number;
  error?: string;
}

export interface UnityHelperDumpResult {
  ok: boolean;
  generatorUsed?: string;
  hasClassData?: boolean;
  unityVersion?: string;
  outputPath?: string;
  filesTotalDiscovered?: number;
  filesScanned?: number;
  filesTruncatedByCap?: boolean;
  typesTruncatedByCap?: boolean;
  skippedCount?: number;
  typesDumped?: number;
  warnings?: string[];
  error?: string;
}

export interface UnityHelperRepackResult {
  ok: boolean;
  verified?: boolean;
  inputPath?: string;
  outputPath?: string;
  compression?: string;
  directoryCount?: number;
  replacedNodes?: string[];
  objectsPatched?: number;
  untouchedNodesVerified?: boolean;
  replacedNodesVerified?: boolean;
  outputBytes?: number;
  error?: string;
}

export interface UnityHelperPatchAssetsResult {
  ok: boolean;
  verified?: boolean;
  inputPath?: string;
  outputPath?: string;
  objectCount?: number;
  objectsPatched?: number;
  untouchedObjectsVerified?: boolean;
  patchedObjectsVerified?: boolean;
  outputBytes?: number;
  error?: string;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_OUTPUT_BYTES = 4 * 1024 * 1024; // 4 MiB

/**
 * Safely runs an external executable with no shell interpolation, bounded output
 * buffering, explicit timeout, and AbortSignal cancellation.
 */
export function runUnityHelperProcess(
  executablePath: string,
  args: string[],
  options?: RunUnityToolOptions,
): Promise<UnityProcessResult> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputBytes = options?.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const startMs = Date.now();

  return new Promise((resolve) => {
    if (options?.signal?.aborted) {
      resolve({
        exitCode: -1,
        stdout: '',
        stderr: 'Process cancelled before launch.',
        timedOut: false,
        cancelled: true,
        durationMs: 0,
      });
      return;
    }

    let settled = false;
    let timedOut = false;
    let cancelled = false;
    let stdoutBuf = '';
    let stderrBuf = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(executablePath, args, {
        shell: false,
        windowsHide: true,
        cwd: options?.cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({
        exitCode: -1,
        stdout: '',
        stderr: err instanceof Error ? err.message : String(err),
        timedOut: false,
        cancelled: false,
        durationMs: Date.now() - startMs,
      });
      return;
    }

    const finish = (exitCode: number): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', onAbort);
      resolve({
        exitCode,
        stdout: stdoutBuf,
        stderr: stderrBuf,
        timedOut,
        cancelled,
        durationMs: Date.now() - startMs,
      });
    };

    const killChild = (): void => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      const forceKill = setTimeout(() => {
        try {
          if (!settled) child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 1500);
      forceKill.unref?.();
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killChild();
    }, timeoutMs);
    timer.unref?.();

    const onAbort = (): void => {
      cancelled = true;
      killChild();
    };
    options?.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdoutBytes >= maxOutputBytes) return;
      const slice = chunk.subarray(0, Math.min(chunk.length, maxOutputBytes - stdoutBytes));
      stdoutBuf += slice.toString('utf-8');
      stdoutBytes += slice.length;
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBytes >= maxOutputBytes) return;
      const slice = chunk.subarray(0, Math.min(chunk.length, maxOutputBytes - stderrBytes));
      stderrBuf += slice.toString('utf-8');
      stderrBytes += slice.length;
    });

    child.on('error', (err) => {
      stderrBuf += err instanceof Error ? err.message : String(err);
      finish(-1);
    });

    child.on('close', (code) => {
      finish(code ?? -1);
    });
  });
}

/**
 * Resolves the local QartuUnityHelper executable path from conventional bundled or
 * managed tool directories if present.
 */
export function locateUnityHelperExecutable(candidateDirs: string[]): string | null {
  const exeNames =
    process.platform === 'win32'
      ? ['QartuUnityHelper.exe']
      : ['QartuUnityHelper', 'QartuUnityHelper.exe'];
  for (const dir of candidateDirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    for (const exe of exeNames) {
      const direct = path.join(dir, exe);
      if (fs.existsSync(direct)) return direct;
      const nested = path.join(dir, 'unityhelper', exe);
      if (fs.existsSync(nested)) return nested;
    }
  }
  return null;
}

/**
 * Runs `QartuUnityHelper inspect` and parses its structured JSON output.
 */
export async function inspectAssetWithUnityHelper(
  helperExePath: string,
  targetPath: string,
  options?: RunUnityToolOptions & { classDataPath?: string },
): Promise<UnityHelperInspectResult> {
  const args = ['inspect', targetPath];
  if (options?.classDataPath && fs.existsSync(options.classDataPath)) {
    args.push('--classdata', options.classDataPath);
  }
  const proc = await runUnityHelperProcess(helperExePath, args, options);
  if (proc.timedOut) {
    return { ok: false, error: 'QartuUnityHelper inspect timed out.' };
  }
  if (proc.cancelled) {
    return { ok: false, error: 'QartuUnityHelper inspect was cancelled.' };
  }
  if (proc.exitCode !== 0) {
    return { ok: false, error: proc.stderr.trim() || `Exited with code ${proc.exitCode}.` };
  }
  try {
    return JSON.parse(proc.stdout.trim()) as UnityHelperInspectResult;
  } catch (err) {
    return {
      ok: false,
      error: `Invalid JSON output from QartuUnityHelper: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Runs `QartuUnityHelper dump-typetrees` into a managed temp file, returns the raw JSON
 * text suitable for `UnityTypeTreeRegistry.loadExternalDumpJson()`, and always cleans up
 * temporary files.
 */
export async function dumpTypeTreesWithUnityHelper(
  helperExePath: string,
  gameDataDir: string,
  options?: RunUnityToolOptions & {
    classDataPath?: string;
    targetAssetPath?: string;
    maxFiles?: number;
    maxTypes?: number;
  },
): Promise<{ result: UnityHelperDumpResult; dumpJsonText?: string }> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-unity-tt-'));
  const dumpPath = path.join(tmpDir, 'typetrees.json');
  try {
    const args = ['dump-typetrees', gameDataDir, dumpPath];
    if (options?.classDataPath && fs.existsSync(options.classDataPath)) {
      args.push('--classdata', options.classDataPath);
    }
    if (options?.targetAssetPath && fs.existsSync(options.targetAssetPath)) {
      args.push('--target', options.targetAssetPath);
    }
    if (options?.maxFiles !== undefined) {
      args.push('--max-files', String(options.maxFiles));
    }
    if (options?.maxTypes !== undefined) {
      args.push('--max-types', String(options.maxTypes));
    }
    const proc = await runUnityHelperProcess(helperExePath, args, options);
    if (proc.timedOut) {
      return { result: { ok: false, error: 'QartuUnityHelper dump-typetrees timed out.' } };
    }
    if (proc.cancelled) {
      return { result: { ok: false, error: 'QartuUnityHelper dump-typetrees was cancelled.' } };
    }
    if (proc.exitCode !== 0) {
      return {
        result: { ok: false, error: proc.stderr.trim() || `Exited with code ${proc.exitCode}.` },
      };
    }
    const result = JSON.parse(proc.stdout.trim()) as UnityHelperDumpResult;
    const dumpJsonText = fs.existsSync(dumpPath) ? fs.readFileSync(dumpPath, 'utf-8') : undefined;
    return { result, dumpJsonText };
  } catch (err) {
    return {
      result: {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      },
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
  }
}

/**
 * Runs `QartuUnityHelper repack-bundle` with node replacements and/or serialized
 * object patches, verifying directory and untouched node integrity on output.
 */
export async function repackBundleWithUnityHelper(
  helperExePath: string,
  params: {
    inputBundlePath: string;
    outputBundlePath: string;
    compression: 'none' | 'lz4' | 'lz4hc' | 'lzma' | 'lzham';
    replaceNodes?: Record<string, Uint8Array>;
    nodeObjectPatches?: Record<string, { objects: Record<string, { rawBase64?: string; textUtf8?: string; textAssetName?: string }> }>;
  },
  options?: RunUnityToolOptions,
): Promise<UnityHelperRepackResult> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-unity-repack-'));
  try {
    const args = [
      'repack-bundle',
      params.inputBundlePath,
      params.outputBundlePath,
      '--compression',
      params.compression,
    ];
    let idx = 0;
    for (const [nodeName, bytes] of Object.entries(params.replaceNodes ?? {})) {
      const nodeFile = path.join(tmpDir, `node_${idx++}.bin`);
      fs.writeFileSync(nodeFile, bytes);
      args.push('--replace', `${nodeName}=${nodeFile}`);
    }
    if (params.nodeObjectPatches && Object.keys(params.nodeObjectPatches).length > 0) {
      const patchFile = path.join(tmpDir, 'patches.json');
      fs.writeFileSync(
        patchFile,
        JSON.stringify({ nodePatches: params.nodeObjectPatches }),
        'utf-8',
      );
      args.push('--patches', patchFile);
    }

    const proc = await runUnityHelperProcess(helperExePath, args, options);
    if (proc.timedOut) return { ok: false, error: 'QartuUnityHelper repack-bundle timed out.' };
    if (proc.cancelled) return { ok: false, error: 'QartuUnityHelper repack-bundle was cancelled.' };
    if (proc.exitCode !== 0) {
      return {
        ok: false,
        error: proc.stderr.trim() || `QartuUnityHelper repack-bundle exited with code ${proc.exitCode}.`,
      };
    }
    return JSON.parse(proc.stdout.trim()) as UnityHelperRepackResult;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
  }
}

/**
 * Runs `QartuUnityHelper patch-assets` to patch specific serialized objects in a `.assets`
 * file and round-trip verify untouched + modified objects.
 */
export async function patchAssetsWithUnityHelper(
  helperExePath: string,
  params: {
    inputAssetsPath: string;
    outputAssetsPath: string;
    objects: Record<string, { rawBase64?: string; textUtf8?: string; textAssetName?: string }>;
  },
  options?: RunUnityToolOptions,
): Promise<UnityHelperPatchAssetsResult> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-unity-patch-'));
  try {
    const patchFile = path.join(tmpDir, 'patches.json');
    fs.writeFileSync(patchFile, JSON.stringify({ objects: params.objects }), 'utf-8');
    const args = [
      'patch-assets',
      params.inputAssetsPath,
      params.outputAssetsPath,
      '--patches',
      patchFile,
    ];
    const proc = await runUnityHelperProcess(helperExePath, args, options);
    if (proc.timedOut) return { ok: false, error: 'QartuUnityHelper patch-assets timed out.' };
    if (proc.cancelled) return { ok: false, error: 'QartuUnityHelper patch-assets was cancelled.' };
    if (proc.exitCode !== 0) {
      return {
        ok: false,
        error: proc.stderr.trim() || `QartuUnityHelper patch-assets exited with code ${proc.exitCode}.`,
      };
    }
    return JSON.parse(proc.stdout.trim()) as UnityHelperPatchAssetsResult;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
  }
}
