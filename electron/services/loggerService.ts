import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  summarizeSerializationAnomalies,
  type SerializationAnomalyReport,
  type UeSerializationAnomaly,
} from '../../src/shared/parsers/serializationAnomaly.js';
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

const homeDirRegexCache = new Map<string, { posix: RegExp; win: RegExp }>();
const HAS_GENERIC_KV_RE = /(?:api[_-]?key|token|secret|password|aesKey|client_secret)\s*[:=]/i;
const HAS_USER_PATH_RE = /[A-Za-z]:\\Users\\|\/Users\/|\/home\//i;

function getHomeDirRegexes(homeDir: string): { posix: RegExp; win: RegExp } {
  const cached = homeDirRegexCache.get(homeDir);
  if (cached) return cached;
  const normalizedHome = homeDir.replace(/[\\/]+$/, '');
  const escapedPosix = normalizedHome.replace(/\\/g, '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedWin = normalizedHome.replace(/\//g, '\\').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const compiled = {
    posix: new RegExp(escapedPosix, 'gi'),
    win: new RegExp(escapedWin, 'gi'),
  };
  if (homeDirRegexCache.size >= 8) homeDirRegexCache.clear();
  homeDirRegexCache.set(homeDir, compiled);
  return compiled;
}

export function sanitizeString(input: string, homeDir = os.homedir()): string {
  if (!input) return input;
  let out = input;

  if (out.includes('AIza')) {
    out = out.replace(GOOGLE_API_KEY_PATTERN, '[REDACTED_API_KEY]');
  }
  if (out.includes('Bearer') || out.includes('bearer') || out.includes('BEARER')) {
    out = out.replace(BEARER_PATTERN, 'Bearer [REDACTED_TOKEN]');
  }
  if ((out.includes(':') || out.includes('=')) && HAS_GENERIC_KV_RE.test(out)) {
    out = out.replace(GENERIC_KEY_VALUE_PATTERN, '$1[REDACTED]');
  }

  // Mask 64-char hex strings (likely AES keys) only when not clearly labeled sha256
  if (out.length >= 64 && !/sha-?256/i.test(out)) {
    out = out.replace(HEX_64_KEY_PATTERN, '[REDACTED_HEX_KEY]');
  }

  if (homeDir && homeDir.length >= 3 && (out.includes('/') || out.includes('\\'))) {
    const { posix, win } = getHomeDirRegexes(homeDir);
    out = out.replace(posix, '[USER_HOME]').replace(win, '[USER_HOME]');
  }

  // Also sanitize generic Windows C:\Users\<name> paths
  if ((out.includes('/') || out.includes('\\')) && HAS_USER_PATH_RE.test(out)) {
    out = out.replace(/[A-Za-z]:\\Users\\[^\\/"'\s]+/gi, '[USER_HOME]');
    out = out.replace(/\/Users\/[^/"'\s]+/g, '[USER_HOME]');
    out = out.replace(/\/home\/[^/"'\s]+/g, '[USER_HOME]');
  }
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
    const limit = Math.min(value.length, 100);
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
    const metaPart =
      record.meta && (record.level === 'warn' || record.level === 'error' || record.level === 'fatal')
        ? ` | meta=${JSON.stringify(record.meta)}`
        : '';
    const stackPart =
      record.stack && (record.level === 'error' || record.level === 'fatal')
        ? `\n${record.stack.split('\n').slice(0, 12).join('\n')}`
        : '';
    const textLine = `${record.ts} ${record.level.toUpperCase().padEnd(5)} [${record.process}]${workerPart}${tracePart}${jobPart} ${record.stage}:${record.event} ${record.message}${durationPart}${errPart}${metaPart}${stackPart}\n`;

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

  public collectRecentErrorRecords(maxCount = 200): StructuredLogRecord[] {
    const collected: StructuredLogRecord[] = [];
    for (const logPath of this.listRecentLogFiles(6)) {
      if (!logPath.endsWith('.jsonl')) continue;
      try {
        const raw = fs.readFileSync(logPath, 'utf-8');
        const lines = raw.split(/\r?\n/);
        for (let i = lines.length - 1; i >= 0; i -= 1) {
          const line = lines[i].trim();
          if (!line) continue;
          try {
            const parsed = JSON.parse(line) as StructuredLogRecord;
            if (parsed.level === 'warn' || parsed.level === 'error' || parsed.level === 'fatal') {
              collected.push(parsed);
              if (collected.length >= maxCount) return collected;
            }
          } catch {
            // skip malformed JSONL line
          }
        }
      } catch {
        // skip unreadable file
      }
    }
    return collected;
  }

  public recordAnomaly(
    anomaly: UeSerializationAnomaly,
    context?: {
      stage?: string;
      projectId?: string;
      traceId?: string;
      jobId?: string;
      meta?: Record<string, unknown>;
    },
  ): void {
    const level: LogLevel = anomaly.severity === 'critical' ? 'error' : anomaly.severity === 'warning' ? 'warn' : 'info';
    this.write({
      level,
      process: 'main',
      traceId: context?.traceId,
      jobId: context?.jobId,
      projectId: context?.projectId,
      stage: context?.stage ?? `parser:anomaly:${anomaly.subsystem}`,
      event: anomaly.severity === 'critical' ? 'error' : 'log',
      message: `[${anomaly.code}] ${anomaly.message}`,
      meta: {
        ...(context?.meta ?? {}),
        anomaly,
      },
    });
  }

  public recordAnomalyBatch(
    anomalies: UeSerializationAnomaly[],
    context?: {
      stage?: string;
      projectId?: string;
      traceId?: string;
      jobId?: string;
      message?: string;
      counts?: Record<string, number>;
      summary?: SerializationAnomalyReport;
      meta?: Record<string, unknown>;
    },
  ): void {
    if (!anomalies.length) return;
    const summary = context?.summary ?? summarizeSerializationAnomalies(anomalies);
    const level: LogLevel = summary.criticalCount > 0 ? 'error' : summary.warningCount > 0 ? 'warn' : 'info';
    this.write({
      level,
      process: 'main',
      traceId: context?.traceId,
      jobId: context?.jobId,
      projectId: context?.projectId,
      stage: context?.stage ?? 'parser:anomaly:batch',
      event: summary.criticalCount > 0 ? 'error' : 'log',
      message:
        context?.message ??
        `Captured ${summary.totalCount} Unreal serialization anomaly/anomalies (${summary.criticalCount} critical, ${summary.warningCount} warning)`,
      counts: context?.counts ?? {
        total: summary.totalCount,
        critical: summary.criticalCount,
        warning: summary.warningCount,
        info: summary.infoCount,
      },
      meta: {
        ...(context?.meta ?? {}),
        anomalies: anomalies.slice(0, 60),
        anomalySummary: summary,
      },
    });
  }

  public collectRecentAnomalies(maxCount = 250): SerializationAnomalyReport {
    const anomalies: UeSerializationAnomaly[] = [];
    for (const logPath of this.listRecentLogFiles(6)) {
      if (!logPath.endsWith('.jsonl')) continue;
      try {
        const raw = fs.readFileSync(logPath, 'utf-8');
        const lines = raw.split(/\r?\n/);
        for (let i = lines.length - 1; i >= 0; i -= 1) {
          const line = lines[i].trim();
          if (!line) continue;
          try {
            const parsed = JSON.parse(line) as StructuredLogRecord;
            const meta = parsed.meta;
            if (!meta || typeof meta !== 'object') continue;
            if (meta.anomaly && typeof meta.anomaly === 'object') {
              anomalies.push(meta.anomaly as UeSerializationAnomaly);
            }
            if (Array.isArray(meta.anomalies)) {
              for (const item of meta.anomalies) {
                if (item && typeof item === 'object') {
                  anomalies.push(item as UeSerializationAnomaly);
                }
                if (anomalies.length >= maxCount) return summarizeSerializationAnomalies(anomalies);
              }
            }
            if (anomalies.length >= maxCount) return summarizeSerializationAnomalies(anomalies);
          } catch {
            // skip malformed JSONL line
          }
        }
      } catch {
        // skip unreadable log file
      }
    }
    return summarizeSerializationAnomalies(anomalies);
  }

  public collectRecentArtifacts(dirs: Array<{ label: string; dir: string; fileNames: string[]; maxCount?: number }>): Array<{ archivePath: string; content: string }> {
    const out: Array<{ archivePath: string; content: string }> = [];
    for (const spec of dirs) {
      if (!spec.dir || !fs.existsSync(spec.dir)) continue;
      const found: Array<{ full: string; rel: string; mtimeMs: number }> = [];
      const wanted = new Set(spec.fileNames.map((n) => n.toLowerCase()));
      const walk = (cur: string, depth: number) => {
        if (depth > 4) return;
        try {
          for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
            const full = path.join(cur, entry.name);
            if (entry.isDirectory()) {
              walk(full, depth + 1);
            } else if (entry.isFile() && wanted.has(entry.name.toLowerCase())) {
              const st = fs.statSync(full);
              found.push({
                full,
                rel: path.relative(spec.dir, full).replace(/\\/g, '/'),
                mtimeMs: st.mtimeMs,
              });
            }
          }
        } catch {
          // ignore unreadable directories
        }
      };
      walk(spec.dir, 0);
      found.sort((a, b) => b.mtimeMs - a.mtimeMs);
      const limit = spec.maxCount ?? 10;
      for (const item of found.slice(0, limit)) {
        try {
          const text = fs.readFileSync(item.full, 'utf-8');
          const safeText = text.length > 512_000 ? `${text.slice(0, 512_000)}\n[Truncated]` : text;
          out.push({
            archivePath: `${spec.label}/${item.rel}`,
            content: sanitizeString(safeText),
          });
        } catch {
          // ignore unreadable artifact
        }
      }
    }
    return out;
  }

  public buildPlainTextDiagnosticReport(params: {
    systemSummary: Record<string, unknown>;
    projectMetadata?: Record<string, unknown> | null;
    errorRecords?: StructuredLogRecord[];
    extraSections?: Array<{ title: string; body: string }>;
  }): string {
    const lines: string[] = [];
    lines.push('=== QartuGame Deep Diagnostic Report ===');
    lines.push(`Generated At: ${new Date().toISOString()}`);
    lines.push(`App Version : ${this.appVersion}`);
    lines.push(`OS          : ${this.osLabel}`);
    lines.push(`Node        : ${process.version}`);
    lines.push('');
    lines.push('--- SYSTEM SUMMARY ---');
    lines.push(JSON.stringify(redactValue(params.systemSummary), null, 2));
    lines.push('');
    if (params.projectMetadata) {
      lines.push('--- ACTIVE PROJECT ---');
      lines.push(JSON.stringify(redactValue(params.projectMetadata), null, 2));
      lines.push('');
    }
    const errs = params.errorRecords ?? this.collectRecentErrorRecords(100);
    lines.push(`--- RECENT WARNINGS & ERRORS (${errs.length}) ---`);
    if (errs.length === 0) {
      lines.push('(none recorded)');
    } else {
      for (const rec of errs) {
        lines.push(`[${rec.ts}] ${rec.level.toUpperCase()} [${rec.process}] ${rec.stage}:${rec.event} — ${rec.message}`);
        if (rec.errorMessage && rec.errorMessage !== rec.message) {
          lines.push(`  Error: ${rec.errorName ?? 'Error'}: ${rec.errorMessage}`);
        }
        if (rec.counts) lines.push(`  Counts: ${JSON.stringify(rec.counts)}`);
        if (rec.meta) lines.push(`  Meta: ${JSON.stringify(redactValue(rec.meta))}`);
        if (rec.stack) lines.push(`  Stack:\n    ${rec.stack.split('\n').slice(0, 10).join('\n    ')}`);
      }
    }
    if (params.extraSections?.length) {
      for (const sec of params.extraSections) {
        lines.push('');
        lines.push(`--- ${sec.title} ---`);
        lines.push(sanitizeString(sec.body));
      }
    }
    return lines.join('\n');
  }

  public exportDiagnosticReportZip(params: {
    outputPath: string;
    systemSummary: Record<string, unknown>;
    sanitizedSettings?: Record<string, unknown>;
    projectMetadata?: Record<string, unknown> | null;
    diagnosticReport?: unknown;
    dbDiagnosticLogs?: unknown[];
    extraArtifactDirs?: Array<{ label: string; dir: string; fileNames: string[]; maxCount?: number }>;
    extraTextSections?: Array<{ title: string; body: string }>;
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

    const errorRecords = this.collectRecentErrorRecords(200);
    addJson('error-timeline.json', errorRecords);

    const anomalyReport = this.collectRecentAnomalies(250);
    addJson('serialization-anomalies.json', anomalyReport);

    if (params.extraArtifactDirs?.length) {
      for (const art of this.collectRecentArtifacts(params.extraArtifactDirs)) {
        files.push({ name: art.archivePath, content: art.content });
        includedFiles.push(art.archivePath);
      }
    }

    const anomalySection =
      anomalyReport.totalCount > 0
        ? [
            {
              title: `SERIALIZATION ANOMALIES ANALYSIS (${anomalyReport.totalCount})`,
              body: anomalyReport.groups
                .map(
                  (g) =>
                    `[${g.severity.toUpperCase()}] ${g.subsystem}:${g.code} (x${g.count})\n  Cause: ${g.likelyCause}\n  Fix  : ${g.suggestedFix}${
                      g.sampleFiles.length ? `\n  Files: ${g.sampleFiles.join(', ')}` : ''
                    }${g.sampleMessages.length ? `\n  Sample: ${g.sampleMessages[0]}` : ''}`,
                )
                .join('\n\n'),
            },
          ]
        : [];

    const plainReport = this.buildPlainTextDiagnosticReport({
      systemSummary: params.systemSummary,
      projectMetadata: params.projectMetadata,
      errorRecords,
      extraSections: [...anomalySection, ...(params.extraTextSections ?? [])],
    });
    files.push({ name: 'qartugame-report.txt', content: plainReport });
    includedFiles.push('qartugame-report.txt');

    for (const logPath of this.listRecentLogFiles(8)) {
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
