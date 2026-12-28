import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { buildZipBuffer, type ZipInputFile } from './zipBuilder.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export interface StructuredLogRecord {
  ts: string;
  level: LogLevel;
  appVersion: string;
  os: string;
  process: 'main' | 'worker' | 'renderer';
  workerId?: string;
  traceId?: string;
  jobId?: string;
  projectId?: string;
  stage: string;
  event: 'start' | 'complete' | 'progress' | 'log' | 'error';
  message: string;
  durationMs?: number;
  counts?: Record<string, number>;
  meta?: Record<string, unknown>;
  errorName?: string;
  errorMessage?: string;
  stack?: string;
}

const SENSITIVE_KEY_PATTERN = /(api[_-]?key|secret|token|password|passwd|auth|authorization|aes[_-]?key|credential|cookie|session)/i;
const GOOGLE_API_KEY_PATTERN = /\bAIza[0-9A-Za-z_-]{20,}\b/g;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi;
const HEX_64_KEY_PATTERN = /\b[0-9a-fA-F]{64}\b/g;
const GENERIC_KEY_VALUE_PATTERN = /((?:api[_-]?key|token|secret|password|aesKey|client_secret)\s*[:=]\s*["']?)([^\s"',;}]+)/gi;

export function sanitizeString(input: string, homeDir = os.homedir()): string {
  if (!input) return input;
  let out = input
    .replace(GOOGLE_API_KEY_PATTERN, '[REDACTED_API_KEY]')
    .replace(BEARER_PATTERN, 'Bearer [REDACTED_TOKEN]')
    .replace(GENERIC_KEY_VALUE_PATTERN, '$1[REDACTED]');

  // Mask 64-char hex strings (likely AES keys) only when not clearly labeled sha256
  if (!/sha-?256/i.test(out)) {
    out = out.replace(HEX_64_KEY_PATTERN, '[REDACTED_HEX_KEY]');
  }

  if (homeDir && homeDir.length >= 3) {
    const normalizedHome = homeDir.replace(/[\\/]+$/, '');
    const escapedPosix = normalizedHome.replace(/\\/g, '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedWin = normalizedHome.replace(/\//g, '\\').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escapedPosix, 'gi'), '[USER_HOME]');
    out = out.replace(new RegExp(escapedWin, 'gi'), '[USER_HOME]');
  }

  // Also sanitize generic Windows C:\Users\<name> paths
  out = out.replace(/[A-Za-z]:\\Users\\[^\\/"'\s]+/gi, '[USER_HOME]');
  out = out.replace(/\/Users\/[^/"'\s]+/g, '[USER_HOME]');
  out = out.replace(/\/home\/[^/"'\s]+/g, '[USER_HOME]');
  return out;
}

export function redactValue(value: unknown, homeDir = os.homedir(), depth = 0): unknown {
  if (depth > 5) return '[MAX_DEPTH]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return sanitizeString(value, homeDir);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: sanitizeString(value.message, homeDir),
      stack: value.stack ? sanitizeString(value.stack, homeDir) : undefined,
    };
  }
  if (Array.isArray(value)) {
    const limit = Math.min(value.length, 50);
    const out: unknown[] = new Array(limit);
    for (let i = 0; i < limit; i += 1) {
      out[i] = redactValue(value[i], homeDir, depth + 1);
    }
    if (value.length > limit) {
      out.push(`[+${value.length - limit} more items]`);
    }
    return out;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactValue(v, homeDir, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export function createTraceId(prefix = 'trc'): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

export interface LoggerOptions {
  logsDir: string;
  appVersion: string;
  maxFileBytes?: number;
  maxTotalBytes?: number;
  maxFiles?: number;
  sessionId?: string;
}

export interface LogsStorageInfo {
  logsDir: string;
  fileCount: number;
  totalBytes: number;
  currentSessionFile: string;
  latestErrorSummary?: string;
}

export class StructuredLogger {
  private readonly logsDir: string;
  private readonly appVersion: string;
  private readonly osLabel: string;
  private readonly maxFileBytes: number;
  private readonly maxTotalBytes: number;
  private readonly maxFiles: number;
  private readonly sessionId: string;
  private partIndex = 0;
  private currentJsonlPath = '';
  private currentTextPath = '';
  private currentSizeBytes = 0;
  private latestErrorSummary?: string;

  constructor(opts: LoggerOptions) {
    this.logsDir = path.resolve(opts.logsDir);
    this.appVersion = opts.appVersion || '1.0.0';
    this.osLabel = `${process.platform} ${os.release()} (${process.arch})`;
    this.maxFileBytes = opts.maxFileBytes ?? 4 * 1024 * 1024; // 4 MB per file
    this.maxTotalBytes = opts.maxTotalBytes ?? 24 * 1024 * 1024; // 24 MB total cap
    this.maxFiles = opts.maxFiles ?? 16;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    this.sessionId = opts.sessionId ?? `${stamp}_${crypto.randomBytes(2).toString('hex')}`;
    fs.mkdirSync(this.logsDir, { recursive: true });
    this.updateSessionPaths();
    this.enforceRetention();
  }

  private updateSessionPaths(): void {
    const suffix = this.partIndex > 0 ? `_p${this.partIndex}` : '';
    this.currentJsonlPath = path.join(this.logsDir, `qartugame_${this.sessionId}${suffix}.jsonl`);
    this.currentTextPath = path.join(this.logsDir, `qartugame_${this.sessionId}${suffix}.log`);
    try {
      this.currentSizeBytes = fs.existsSync(this.currentJsonlPath)
        ? fs.statSync(this.currentJsonlPath).size
        : 0;
    } catch {
      this.currentSizeBytes = 0;
    }
  }

  private rotateIfNeeded(incomingBytes: number): void {
    if (this.currentSizeBytes + incomingBytes <= this.maxFileBytes) return;
    this.partIndex += 1;
    this.updateSessionPaths();
    this.enforceRetention();
  }

  public enforceRetention(): void {
    try {
      const files = fs
        .readdirSync(this.logsDir)
        .filter((f) => f.endsWith('.jsonl') || f.endsWith('.log'))
        .map((name) => {
          const full = path.join(this.logsDir, name);
          try {
            const st = fs.statSync(full);
            return { name, full, size: st.size, mtimeMs: st.mtimeMs };
          } catch {
            return null;
          }
        })
        .filter((x): x is { name: string; full: string; size: number; mtimeMs: number } => x !== null)
        .sort((a, b) => a.mtimeMs - b.mtimeMs); // oldest first

      let totalBytes = 0;
      for (const f of files) totalBytes += f.size;

      while (
        files.length > 2 &&
        (totalBytes > this.maxTotalBytes || files.length > this.maxFiles)
      ) {
        const oldest = files.shift()!;
        if (oldest.full === this.currentJsonlPath || oldest.full === this.currentTextPath) {
          continue;
        }
        try {
          fs.unlinkSync(oldest.full);
          totalBytes -= oldest.size;
        } catch {
          // ignore deletion failure on locked files
        }
      }
    } catch {
      // non-fatal retention error
    }
  }

  public write(entry: Omit<StructuredLogRecord, 'ts' | 'appVersion' | 'os'> & { ts?: string }): StructuredLogRecord {
    const safeMeta = entry.meta
      ? (redactValue(entry.meta) as Record<string, unknown>)
      : undefined;
    const record: StructuredLogRecord = {
      ts: entry.ts ?? new Date().toISOString(),
      level: entry.level,
      appVersion: this.appVersion,
      os: this.osLabel,
      process: entry.process,
      workerId: entry.workerId,
      traceId: entry.traceId,
      jobId: entry.jobId,
      projectId: entry.projectId,
      stage: sanitizeString(entry.stage),
      event: entry.event,
      message: sanitizeString(entry.message),
      durationMs: typeof entry.durationMs === 'number' ? Math.max(0, Math.round(entry.durationMs)) : undefined,
      counts: entry.counts,
      meta: safeMeta,
      errorName: entry.errorName ? sanitizeString(entry.errorName) : undefined,
      errorMessage: entry.errorMessage ? sanitizeString(entry.errorMessage) : undefined,
      stack: entry.stack ? sanitizeString(entry.stack) : undefined,
    };

    if (record.level === 'error' || record.level === 'fatal') {
      this.latestErrorSummary = `[${record.stage}] ${record.errorMessage || record.message}`;
    }

    const jsonLine = `${JSON.stringify(record)}\n`;
    const durationPart = record.durationMs !== undefined ? ` (${record.durationMs}ms)` : '';
    const tracePart = record.traceId ? ` [trace=${record.traceId}]` : '';
    const jobPart = record.jobId ? ` [job=${record.jobId}]` : '';
    const workerPart = record.workerId ? ` [worker=${record.workerId}]` : '';
    const errPart = record.errorMessage ? ` | ${record.errorName ?? 'Error'}: ${record.errorMessage}` : '';
    const textLine = `${record.ts} ${record.level.toUpperCase().padEnd(5)} [${record.process}]${workerPart}${tracePart}${jobPart} ${record.stage}:${record.event} ${record.message}${durationPart}${errPart}\n`;

    try {
      const byteLen = Buffer.byteLength(jsonLine, 'utf-8');
      this.rotateIfNeeded(byteLen);
      fs.appendFileSync(this.currentJsonlPath, jsonLine, 'utf-8');
      fs.appendFileSync(this.currentTextPath, textLine, 'utf-8');
      this.currentSizeBytes += byteLen;
    } catch {
      // Never crash the app due to logging I/O failures
    }

    return record;
  }

  public info(stage: string, message: string, extra?: Partial<Omit<StructuredLogRecord, 'ts' | 'level' | 'appVersion' | 'os' | 'stage' | 'message'>>): StructuredLogRecord {
    return this.write({
      level: 'info',
      process: extra?.process ?? 'main',
      event: extra?.event ?? 'log',
      stage,
      message,
      ...extra,
    });
  }

  public warn(stage: string, message: string, extra?: Partial<Omit<StructuredLogRecord, 'ts' | 'level' | 'appVersion' | 'os' | 'stage' | 'message'>>): StructuredLogRecord {
    return this.write({
      level: 'warn',
      process: extra?.process ?? 'main',
      event: extra?.event ?? 'log',
      stage,
      message,
      ...extra,
    });
  }

  public error(
    stage: string,
    err: unknown,
    extra?: Partial<Omit<StructuredLogRecord, 'ts' | 'appVersion' | 'os' | 'stage' | 'message'>>,
  ): StructuredLogRecord {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    return this.write({
      level: extra?.level ?? 'error',
      process: extra?.process ?? 'main',
      event: 'error',
      stage,
      message: errorObj.message,
      errorName: errorObj.name,
      errorMessage: errorObj.message,
      stack: errorObj.stack,
      ...extra,
    });
  }

  public getLogsInfo(): LogsStorageInfo {
    let fileCount = 0;
    let totalBytes = 0;
    try {
      for (const name of fs.readdirSync(this.logsDir)) {
        if (!name.endsWith('.jsonl') && !name.endsWith('.log')) continue;
        const st = fs.statSync(path.join(this.logsDir, name));
        fileCount += 1;
        totalBytes += st.size;
      }
    } catch {
      // ignore
    }
    return {
      logsDir: this.logsDir,
      fileCount,
      totalBytes,
      currentSessionFile: this.currentJsonlPath,
      latestErrorSummary: this.latestErrorSummary,
    };
  }

  public listRecentLogFiles(maxCount = 8): string[] {
    try {
      return fs
        .readdirSync(this.logsDir)
        .filter((f) => f.endsWith('.jsonl') || f.endsWith('.log'))
        .map((name) => {
          const full = path.join(this.logsDir, name);
          return { full, mtimeMs: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, maxCount)
        .map((x) => x.full);
    } catch {
      return [];
    }
  }

  public exportDiagnosticReportZip(params: {
    outputPath: string;
    systemSummary: Record<string, unknown>;
    sanitizedSettings?: Record<string, unknown>;
    projectMetadata?: Record<string, unknown> | null;
    diagnosticReport?: unknown;
    dbDiagnosticLogs?: unknown[];
  }): { filePath: string; sizeBytes: number; includedFiles: string[] } {
    const files: ZipInputFile[] = [];
    const includedFiles: string[] = [];

    const addJson = (name: string, payload: unknown) => {
      files.push({
        name,
        content: JSON.stringify(redactValue(payload), null, 2),
      });
      includedFiles.push(name);
    };

    addJson('manifest.json', {
      product: 'QartuGame',
      appVersion: this.appVersion,
      exportedAt: new Date().toISOString(),
      os: this.osLabel,
      nodeVersion: process.version,
      note: 'Diagnostic package excludes API keys, AES keys, passwords, raw game archives, and full translation texts.',
    });

    addJson('system-summary.json', params.systemSummary);
    if (params.sanitizedSettings) {
      addJson('settings-redacted.json', params.sanitizedSettings);
    }
    if (params.projectMetadata) {
      addJson('active-project-metadata.json', params.projectMetadata);
    }
    if (params.diagnosticReport) {
      addJson('diagnostics-checks.json', params.diagnosticReport);
    }
    if (params.dbDiagnosticLogs?.length) {
      addJson('db-diagnostic-logs.json', params.dbDiagnosticLogs.slice(0, 500));
    }

    for (const logPath of this.listRecentLogFiles(6)) {
      try {
        const st = fs.statSync(logPath);
        const maxSlice = 2 * 1024 * 1024;
        let text: string;
        if (st.size > maxSlice) {
          const fd = fs.openSync(logPath, 'r');
          try {
            const buf = Buffer.alloc(maxSlice);
            fs.readSync(fd, buf, 0, maxSlice, st.size - maxSlice);
            text = `[Truncated to latest 2 MB]\n${buf.toString('utf-8')}`;
          } finally {
            fs.closeSync(fd);
          }
        } else {
          text = fs.readFileSync(logPath, 'utf-8');
        }
        const entryName = `logs/${path.basename(logPath)}`;
        files.push({ name: entryName, content: sanitizeString(text) });
        includedFiles.push(entryName);
      } catch {
        // skip unreadable log file
      }
    }

    const zipBuf = buildZipBuffer(files);
    fs.mkdirSync(path.dirname(params.outputPath), { recursive: true });
    fs.writeFileSync(params.outputPath, zipBuf);
    return {
      filePath: params.outputPath,
      sizeBytes: zipBuf.byteLength,
      includedFiles,
    };
  }
}

let singletonLogger: StructuredLogger | null = null;

export function initAppLogger(opts: LoggerOptions): StructuredLogger {
  singletonLogger = new StructuredLogger(opts);
  return singletonLogger;
}

export function getAppLogger(): StructuredLogger | null {
  return singletonLogger;
}
