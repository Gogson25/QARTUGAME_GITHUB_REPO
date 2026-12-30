import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { appendAll } from '../../src/shared/arrayUtils.js';
import {
  classifyUassetSerializationFailure,
  summarizeSerializationAnomalies,
  type UeSerializationAnomaly,
} from '../../src/shared/parsers/serializationAnomaly.js';
import { getInstalledToolExecutable } from './dependencyManager.js';
import { getAppLogger } from './loggerService.js';

export interface ToolRunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  error?: string;
}

function runCli(exePath: string, args: string[], cwd?: string): Promise<ToolRunResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    try {
      const child = spawn(exePath, args, {
        shell: false,
        windowsHide: true,
        cwd: cwd && fs.existsSync(cwd) ? cwd : undefined,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        resolve({ ok: false, stdout, stderr, error: `${path.basename(exePath)} timed out after 120 seconds.` });
      }, 120_000);

      child.stdout?.on('data', (chunk: Buffer) => {
        if (stdout.length < 32_000) stdout += chunk.toString('utf-8');
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderr.length < 32_000) stderr += chunk.toString('utf-8');
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({ ok: false, stdout, stderr, error: err.message });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve({ ok: true, stdout, stderr });
        else {
          resolve({
            ok: false,
            stdout,
            stderr,
            error: stderr.trim() || `${path.basename(exePath)} exited with code ${code ?? 'unknown'}.`,
          });
        }
      });
    } catch (err) {
      resolve({ ok: false, stdout, stderr, error: err instanceof Error ? err.message : 'Failed to start process.' });
    }
  });
}

export async function runUnrealLocres(params: {
  toolsDir: string;
  mode: 'export' | 'import';
  locresPath: string;
  targetPath: string;
}): Promise<ToolRunResult> {
  const exePath = getInstalledToolExecutable(params.toolsDir, 'unreallocres');
  if (!exePath) {
    return {
      ok: false,
      stdout: '',
      stderr: '',
      error: 'UnrealLocres is not installed. Install it from Dependencies or use QartuGame’s built-in .locres parser.',
    };
  }
  const locres = path.resolve(params.locresPath);
  const target = path.resolve(params.targetPath);
  if (!fs.existsSync(locres)) {
    return { ok: false, stdout: '', stderr: '', error: `File not found: ${locres}` };
  }
  const args =
    params.mode === 'export'
      ? ['export', locres, '-f', target.toLowerCase().endsWith('.pot') || target.toLowerCase().endsWith('.po') ? 'pot' : 'csv', '-o', target]
      : ['import', locres, target, '-o', target.replace(/\.csv$|\.po$|\.pot$/i, '.locres')];
  return runCli(exePath, args, path.dirname(locres));
}

export interface UeHelperStringEntry {
  id: string;
  namespace: string;
  key: string;
  sourceText: string;
  assetClass: string;
  filePath: string;
  sourceKind?: 'ftext' | 'fstring' | 'string_table' | 'data_table' | 'other';
  historyType?: string;
  exportClass?: string;
  objectPath?: string;
  owningPackage?: string;
  namespaceRaw?: string;
  cultureInvariant?: boolean;
  tableId?: string;
  ueVersion?: string;
}

export async function runUeHelper(params: {
  toolsDir: string;
  mode:
    | 'version'
    | 'inspect-dir'
    | 'extract-strings'
    | 'import-strings'
    | 'extract-pak-loc'
    | 'extract-font'
    | 'inspect-fonts'
    | 'scan-archive-fonts'
    | 'extract-archive-font-assets'
    | 'extract-archive-assets'
    | 'rebuild-font'
    | 'rebuild-composite-font';
  inputPath: string;
  outputPath?: string;
  extraJsonPath?: string;
  extraArgs?: string[];
  aesKey?: string;
}): Promise<ToolRunResult> {
  const exePath = getInstalledToolExecutable(params.toolsDir, 'uehelper');
  if (!exePath) {
    return {
      ok: false,
      stdout: '',
      stderr: '',
      error: 'QartuUeHelper (CUE4Parse + UAssetAPI) is not installed or bundled in tools/uehelper.',
    };
  }

  if (params.mode === 'version') {
    return runCli(exePath, ['--version'], path.dirname(exePath));
  }

  const input = path.resolve(params.inputPath);
  if (!fs.existsSync(input)) {
    return { ok: false, stdout: '', stderr: '', error: `Input not found: ${input}` };
  }

  let args: string[];
  switch (params.mode) {
    case 'inspect-dir':
      args = ['inspect-dir', input];
      break;
    case 'extract-strings':
      if (!params.outputPath) return { ok: false, stdout: '', stderr: '', error: 'Missing outputJson path.' };
      args = ['extract-strings', input, path.resolve(params.outputPath), ...(params.extraArgs ?? [])];
      break;
    case 'import-strings':
      if (!params.extraJsonPath || !params.outputPath) {
        return { ok: false, stdout: '', stderr: '', error: 'Missing translations JSON or output path.' };
      }
      args = ['import-strings', input, path.resolve(params.extraJsonPath), path.resolve(params.outputPath)];
      break;
    case 'extract-pak-loc':
      if (!params.outputPath) return { ok: false, stdout: '', stderr: '', error: 'Missing output directory.' };
      args = ['extract-pak-loc', input, path.resolve(params.outputPath)];
      if (params.aesKey?.trim()) {
        args.push('--aes', params.aesKey.trim());
      }
      break;
    case 'extract-font':
      if (!params.outputPath) return { ok: false, stdout: '', stderr: '', error: 'Missing output font path.' };
      args = ['extract-font', input, path.resolve(params.outputPath)];
      break;
    case 'inspect-fonts':
      args = ['inspect-fonts', input];
      if (params.outputPath) {
        args.push('--extract-dir', path.resolve(params.outputPath));
      }
      break;
    case 'scan-archive-fonts':
      if (!params.extraJsonPath) return { ok: false, stdout: '', stderr: '', error: 'Missing outputJson path.' };
      args = ['scan-archive-fonts', input, path.resolve(params.extraJsonPath)];
      if (params.aesKey?.trim()) {
        args.push('--aes', params.aesKey.trim());
      }
      if (params.outputPath) {
        args.push('--extract-dir', path.resolve(params.outputPath));
      }
      break;
    case 'extract-archive-font-assets':
    case 'extract-archive-assets': {
      if (!params.outputPath || !params.extraArgs?.length) {
        return { ok: false, stdout: '', stderr: '', error: 'Missing output directory or virtual asset paths.' };
      }
      const extraArgs = params.extraArgs;
      const totalLen = extraArgs.reduce((sum, a) => sum + a.length + 1, 0);
      if (extraArgs.length <= 50 && totalLen <= 6000) {
        args = [params.mode, input, path.resolve(params.outputPath), ...extraArgs];
        if (params.aesKey?.trim()) {
          args.push('--aes', params.aesKey.trim());
        }
        break;
      }

      // Batch extraArgs into chunks of <= 50 items and <= 6000 chars to avoid Windows CLI length limits
      const batches: string[][] = [];
      let curBatch: string[] = [];
      let curLen = 0;
      for (const a of extraArgs) {
        if (curBatch.length >= 50 || (curBatch.length > 0 && curLen + a.length + 1 > 6000)) {
          batches.push(curBatch);
          curBatch = [];
          curLen = 0;
        }
        curBatch.push(a);
        curLen += a.length + 1;
      }
      if (curBatch.length > 0) batches.push(curBatch);

      const allFiles: string[] = [];
      let combinedStdout = '';
      let combinedStderr = '';

      for (const batch of batches) {
        const batchArgs = [params.mode, input, path.resolve(params.outputPath), ...batch];
        if (params.aesKey?.trim()) {
          batchArgs.push('--aes', params.aesKey.trim());
        }
        const bRes = await runCli(exePath, batchArgs, path.dirname(input));
        combinedStdout += bRes.stdout + '\n';
        combinedStderr += bRes.stderr + '\n';
        if (!bRes.ok) {
          return { ok: false, stdout: combinedStdout, stderr: combinedStderr, error: bRes.error };
        }
        try {
          const parsed = JSON.parse(bRes.stdout.trim()) as { files?: string[] };
          if (Array.isArray(parsed.files)) {
            appendAll(allFiles, parsed.files);
          }
        } catch {
          // ignore parsing error if output had non-json logs
        }
      }

      return {
        ok: true,
        stdout: JSON.stringify({ ok: true, files: allFiles, total: allFiles.length }),
        stderr: combinedStderr,
      };
    }
    case 'rebuild-font':
      if (!params.extraJsonPath || !params.outputPath) {
        return { ok: false, stdout: '', stderr: '', error: 'Missing replacement font path or output path.' };
      }
      args = ['rebuild-font', input, path.resolve(params.extraJsonPath), path.resolve(params.outputPath)];
      break;
    case 'rebuild-composite-font':
      if (!params.outputPath) {
        return { ok: false, stdout: '', stderr: '', error: 'Missing output path for composite font inspection.' };
      }
      args = ['rebuild-composite-font', input, path.resolve(params.outputPath)];
      break;
    default:
      return { ok: false, stdout: '', stderr: '', error: `Unsupported QartuUeHelper mode: ${String(params.mode)}` };
  }

  return runCli(exePath, args, path.dirname(input));
}

export async function extractStringsWithUeHelper(params: {
  toolsDir: string;
  inputPath: string;
  outputJsonPath: string;
  includeNormalExports?: boolean;
  fileListPath?: string;
  skipListPath?: string;
}): Promise<{
  ok: boolean;
  entries: UeHelperStringEntry[];
  warnings: string[];
  parsedAssets?: number;
  examinedAssets?: number;
  uexpFilesFound?: number;
  exportsInspected?: number;
  ftextValuesDiscovered?: number;
  kismetTextConstantsFound?: number;
  blueprintPackagesDiscovered?: number;
  blueprintPackagesParsed?: number;
  binaryFallbackRecoveredCount?: number;
  failedPackages?: Array<{ path: string; reason: string }>;
  anomalies?: UeSerializationAnomaly[];
  error?: string;
}> {
  const extraArgs: string[] = [];
  if (params.includeNormalExports) extraArgs.push('--include-normal-exports');
  if (params.fileListPath) extraArgs.push('--file-list', path.resolve(params.fileListPath));
  if (params.skipListPath) extraArgs.push('--skip-list', path.resolve(params.skipListPath));

  const res = await runUeHelper({
    toolsDir: params.toolsDir,
    mode: 'extract-strings',
    inputPath: params.inputPath,
    outputPath: params.outputJsonPath,
    extraArgs: extraArgs.length > 0 ? extraArgs : undefined,
  });
  if (!res.ok) {
    const error = res.error ?? 'QartuUeHelper extraction failed.';
    const anomaly = classifyUassetSerializationFailure(params.inputPath, error);
    getAppLogger()?.recordAnomaly(anomaly, {
      stage: 'uehelper:extract-strings',
      meta: {
        inputPath: params.inputPath,
        stderrTail: res.stderr.slice(-1500),
        stdoutTail: res.stdout.slice(-1000),
      },
    });
    return { ok: false, entries: [], warnings: [], anomalies: [anomaly], error };
  }
  try {
    if (!fs.existsSync(params.outputJsonPath)) {
      return { ok: false, entries: [], warnings: [], error: 'QartuUeHelper did not produce output JSON.' };
    }
    const parsed = JSON.parse(fs.readFileSync(params.outputJsonPath, 'utf-8')) as {
      entries?: UeHelperStringEntry[];
      warnings?: string[];
      parsedAssets?: number;
      examinedAssets?: number;
      uexpFilesFound?: number;
      exportsInspected?: number;
      ftextValuesDiscovered?: number;
      kismetTextConstantsFound?: number;
      blueprintPackagesDiscovered?: number;
      blueprintPackagesParsed?: number;
      binaryFallbackRecoveredCount?: number;
      failedPackages?: Array<{ path: string; reason: string }>;
    };
    const failedPackages = Array.isArray(parsed.failedPackages) ? parsed.failedPackages : undefined;
    const anomalies: UeSerializationAnomaly[] = [];
    if (failedPackages?.length) {
      for (const fp of failedPackages) {
        anomalies.push(classifyUassetSerializationFailure(fp.path, fp.reason));
      }
      const summary = summarizeSerializationAnomalies(anomalies);
      getAppLogger()?.recordAnomalyBatch(anomalies.slice(0, 60), {
        stage: 'uehelper:serialization',
        message: `Captured ${summary.totalCount} UAsset serialization anomaly/anomalies (${summary.criticalCount} critical, ${summary.warningCount} warning)`,
        counts: {
          total: summary.totalCount,
          critical: summary.criticalCount,
          warning: summary.warningCount,
        },
        summary,
        meta: {
          inputPath: params.inputPath,
          groups: summary.groups.slice(0, 12),
        },
      });
    }
    return {
      ok: true,
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
      parsedAssets: typeof parsed.parsedAssets === 'number' ? parsed.parsedAssets : undefined,
      examinedAssets: typeof parsed.examinedAssets === 'number' ? parsed.examinedAssets : undefined,
      uexpFilesFound: typeof parsed.uexpFilesFound === 'number' ? parsed.uexpFilesFound : undefined,
      exportsInspected: typeof parsed.exportsInspected === 'number' ? parsed.exportsInspected : undefined,
      ftextValuesDiscovered: typeof parsed.ftextValuesDiscovered === 'number' ? parsed.ftextValuesDiscovered : undefined,
      kismetTextConstantsFound: typeof parsed.kismetTextConstantsFound === 'number' ? parsed.kismetTextConstantsFound : undefined,
      blueprintPackagesDiscovered: typeof parsed.blueprintPackagesDiscovered === 'number' ? parsed.blueprintPackagesDiscovered : undefined,
      blueprintPackagesParsed: typeof parsed.blueprintPackagesParsed === 'number' ? parsed.blueprintPackagesParsed : undefined,
      binaryFallbackRecoveredCount:
        typeof parsed.binaryFallbackRecoveredCount === 'number' ? parsed.binaryFallbackRecoveredCount : undefined,
      failedPackages,
      anomalies: anomalies.length > 0 ? anomalies : undefined,
    };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Failed to parse QartuUeHelper JSON output.';
    getAppLogger()?.error('uehelper:extract-strings', err, {
      meta: { outputJsonPath: params.outputJsonPath, stderrTail: res.stderr.slice(-1000) },
    });
    return {
      ok: false,
      entries: [],
      warnings: [],
      error,
    };
  }
}

export async function runFfmpegConvert(params: {
  toolsDir: string;
  inputPath: string;
  outputPath: string;
  format: 'wav' | 'ogg' | 'mp3';
}): Promise<ToolRunResult> {
  const exePath = getInstalledToolExecutable(params.toolsDir, 'ffmpeg');
  if (!exePath) {
    return {
      ok: false,
      stdout: '',
      stderr: '',
      error: 'FFmpeg (LGPL) is not installed. Install FFmpeg from Dependencies only when audio conversion is needed.',
    };
  }
  const input = path.resolve(params.inputPath);
  const output = path.resolve(params.outputPath);
  if (!fs.existsSync(input)) {
    return { ok: false, stdout: '', stderr: '', error: `Audio file not found: ${input}` };
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const codecArgs =
    params.format === 'wav'
      ? ['-acodec', 'pcm_s16le']
      : params.format === 'ogg'
        ? ['-acodec', 'libvorbis']
        : ['-acodec', 'libmp3lame'];
  return runCli(exePath, ['-y', '-i', input, ...codecArgs, output]);
}
