import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { createRequire } from 'module';
import type {
  AppSettings,
  UpdateChannel,
  UpdateEdition,
  UpdateErrorCode,
  UpdateReleaseMetadata,
  UpdaterState,
  UpdateSettings,
} from '../../src/shared/types.js';
import {
  classifyReleaseChannel,
  compareSemver,
  fetchAndValidateLatestYml,
  fetchGitHubReleasesWithDiagnostics,
  formatMissingAssetsLabel,
  getDefaultUpdateSettings,
  isSafeUpdateUrl,
  isValidPeExecutableHeader,
  parseSha256SumsText,
  QARTUGAME_FALLBACK_APP_VERSION,
  QARTUGAME_GITHUB_OWNER,
  QARTUGAME_GITHUB_REPO,
  QARTUGAME_GITHUB_REPO_SLUG,
  QARTUGAME_RELEASES_HTML_URL,
  sanitizeReleaseNotes,
  selectBestReleaseForChannel,
  UpdateDiscoveryError,
} from '../../src/shared/updaterUtils.js';
import type { QartuDatabase } from './database.js';
import { assertPathInside } from './pathGuard.js';

export interface PortableUpdatePlan {
  currentExePath: string;
  downloadedExePath: string;
  backupExePath: string;
  scriptPath: string;
  scriptContent: string;
}

export interface UpdaterServiceDeps {
  appVersion: string;
  isPackaged: boolean;
  dataDir: string;
  db: QartuDatabase;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  fetchFn?: typeof fetch;
  onStateChange: (state: UpdaterState) => void;
  requestBeforeQuitFlush: () => Promise<{ unsavedCount: number; timedOut: boolean }>;
  quitApp: () => void;
  loadElectronUpdater?: () => Promise<ElectronAutoUpdaterLike | null>;
}

interface ElectronAutoUpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowDowngrade: boolean;
  allowPrerelease: boolean;
  channel?: string | null;
  setFeedURL: (options: { provider: 'github'; owner: string; repo: string; private?: boolean }) => void;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  removeAllListeners?: (event?: string) => void;
  checkForUpdates: () => Promise<{ updateInfo?: { version?: string; releaseNotes?: unknown; releaseDate?: string } } | null>;
  downloadUpdate: () => Promise<string[]>;
  quitAndInstall: (isSilent?: boolean, isForceRunAfter?: boolean) => void;
}

/**
 * Extracts `autoUpdater` from either an ESM namespace (`{ autoUpdater }`) or a Node/Electron
 * CJS interop namespace (`{ default: { autoUpdater } }`). `electron-updater` exposes `autoUpdater`
 * via `Object.defineProperty(exports, 'autoUpdater', { get })`, which Node's ESM CJS lexer does not
 * hoist as a named export when `"type": "module"` is set in `package.json`.
 */
export function extractElectronAutoUpdater(mod: unknown): ElectronAutoUpdaterLike | null {
  if (!mod || typeof mod !== 'object') return null;
  const record = mod as {
    autoUpdater?: ElectronAutoUpdaterLike | null;
    default?: { autoUpdater?: ElectronAutoUpdaterLike | null } | null;
  };
  const candidate = record.autoUpdater ?? record.default?.autoUpdater ?? null;
  if (!candidate || typeof candidate !== 'object') return null;
  return candidate;
}

export function detectAppEdition(isPackaged: boolean, env: NodeJS.ProcessEnv = process.env): UpdateEdition {
  const portableExe = env.PORTABLE_EXECUTABLE_FILE || env.PORTABLE_EXECUTABLE_DIR;
  if (portableExe && portableExe.trim().length > 0) {
    return 'portable';
  }
  if (!isPackaged) {
    return 'dev';
  }
  return 'nsis';
}

function readPeHeaderBytes(filePath: string, length = 64): Uint8Array {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    const bytesRead = fs.readSync(fd, buf, 0, length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
}

async function sha256FileStream(filePath: string): Promise<{ sha256: string; sizeBytes: number }> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let sizeBytes = 0;
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk: string | Buffer) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      sizeBytes += buf.byteLength;
      hash.update(buf);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve({ sha256: hash.digest('hex').toLowerCase(), sizeBytes }));
  });
}

/**
 * Called during application startup (`app.whenReady()` after `db.init()`) to acknowledge a
 * portable self-update launch and clean up staged installer/backup artifacts.
 */
export function confirmPortableUpdateStartup(
  dataDir: string,
  env: NodeJS.ProcessEnv = process.env,
  appVersion = QARTUGAME_FALLBACK_APP_VERSION,
): void {
  const updatesDir = path.join(dataDir, 'updates');
  const handshakeFile = env.QARTU_UPDATE_HANDSHAKE_FILE?.trim();
  if (handshakeFile) {
    try {
      const safeTarget = assertPathInside(updatesDir, path.resolve(handshakeFile));
      fs.mkdirSync(path.dirname(safeTarget), { recursive: true });
      fs.writeFileSync(
        safeTarget,
        JSON.stringify({ version: appVersion, confirmedAt: new Date().toISOString() }),
        'utf-8',
      );
    } catch {
      // Ignore invalid/out-of-bounds handshake targets cleanly
    }
  }

  try {
    if (!fs.existsSync(updatesDir)) return;
    const now = Date.now();
    for (const entry of fs.readdirSync(updatesDir)) {
      const fullPath = path.join(updatesDir, entry);
      if (entry.endsWith('.part') || /^QartuGame-Portable-.*\.exe(\.sha256)?$/i.test(entry)) {
        try {
          const stat = fs.statSync(fullPath);
          if (now - stat.mtimeMs > 10_000) {
            fs.unlinkSync(fullPath);
          }
        } catch {
          // ignore locked files
        }
      } else if (/^startup-ok-.*\.marker$/i.test(entry)) {
        try {
          const stat = fs.statSync(fullPath);
          if (now - stat.mtimeMs > 60_000) {
            fs.unlinkSync(fullPath);
          }
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // Never fail startup on update artifact cleanup
  }
}

/**
 * Generates a hardened Windows PowerShell self-replacement script for the portable edition.
 * Paths and expected hashes are passed strictly via environment variables to avoid shell injection.
 * Verifies process exit, PE header, exact byte size, SHA-256 hash, and startup confirmation before
 * removing backup; automatically rolls back on failure.
 */
export function buildPortableReplacementScript(currentPid: number): string {
  const safePid = Number.isInteger(currentPid) && currentPid > 0 ? currentPid : 0;
  return [
    '$ErrorActionPreference = "Stop"',
    `$targetPid = ${safePid}`,
    '$targetExe = $env:QARTU_UPDATE_TARGET_EXE',
    '$newExe = $env:QARTU_UPDATE_NEW_EXE',
    '$backupExe = $env:QARTU_UPDATE_BACKUP_EXE',
    '$expectedSha = ($env:QARTU_UPDATE_EXPECTED_SHA256 | ForEach-Object { $_.ToLowerInvariant().Trim() })',
    '$expectedSize = 0L',
    'if ($env:QARTU_UPDATE_EXPECTED_SIZE) { [void][int64]::TryParse($env:QARTU_UPDATE_EXPECTED_SIZE, [ref]$expectedSize) }',
    '$handshakeFile = $env:QARTU_UPDATE_HANDSHAKE_FILE',
    '$logFile = $env:QARTU_UPDATE_LOG_FILE',
    'function Write-UpdateLog([string]$msg) {',
    '  if ([string]::IsNullOrWhiteSpace($logFile)) { return }',
    '  try {',
    '    $dir = Split-Path -Parent $logFile',
    '    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }',
    '    Add-Content -LiteralPath $logFile -Value ("[" + (Get-Date -Format "o") + "] " + $msg)',
    '  } catch {}',
    '}',
    'function Test-PeHeader([string]$filePath) {',
    '  $fs = [System.IO.File]::OpenRead($filePath)',
    '  try {',
    '    $buf = New-Object byte[] 64',
    '    $read = $fs.Read($buf, 0, 64)',
    '    return ($read -ge 64 -and $buf[0] -eq 0x4D -and $buf[1] -eq 0x5A)',
    '  } finally {',
    '    $fs.Dispose()',
    '  }',
    '}',
    'if ([string]::IsNullOrWhiteSpace($targetExe) -or [string]::IsNullOrWhiteSpace($newExe) -or [string]::IsNullOrWhiteSpace($backupExe) -or [string]::IsNullOrWhiteSpace($expectedSha)) { Write-UpdateLog "Missing required updater env vars"; exit 2 }',
    'if (-not (Test-Path -LiteralPath $newExe)) { Write-UpdateLog "Staged executable missing"; exit 3 }',
    '# Wait up to 30 seconds for QartuGame process to exit cleanly, and abort if still locked/running',
    '$processExited = ($targetPid -le 0)',
    'for ($i = 0; $i -lt 60; $i++) {',
    '  if ($targetPid -le 0) { $processExited = $true; break }',
    '  $proc = Get-Process -Id $targetPid -ErrorAction SilentlyContinue',
    '  if (-not $proc) { $processExited = $true; break }',
    '  Start-Sleep -Milliseconds 500',
    '}',
    'if (-not $processExited) { Write-UpdateLog "Original QartuGame process ($targetPid) did not exit in time; aborting safely."; exit 6 }',
    '# Verify PE MZ signature, exact size, and SHA-256 without reading entire executable into memory',
    'if (-not (Test-PeHeader $newExe)) { Write-UpdateLog "Staged file failed PE MZ check"; exit 4 }',
    '$stagedLen = (Get-Item -LiteralPath $newExe).Length',
    'if ($expectedSize -gt 0 -and $stagedLen -ne $expectedSize) { Write-UpdateLog "Staged file size mismatch"; exit 4 }',
    '$stagedHash = (Get-FileHash -LiteralPath $newExe -Algorithm SHA256).Hash.ToLowerInvariant()',
    'if ($stagedHash -ne $expectedSha) { Write-UpdateLog "Staged SHA-256 mismatch"; exit 4 }',
    '$backedUp = $false',
    'try {',
    '  if (Test-Path -LiteralPath $targetExe) {',
    '    Copy-Item -LiteralPath $targetExe -Destination $backupExe -Force',
    '    $backedUp = $true',
    '  }',
    '  $replaced = $false',
    '  for ($attempt = 0; $attempt -lt 12; $attempt++) {',
    '    try {',
    '      Copy-Item -LiteralPath $newExe -Destination $targetExe -Force',
    '      $replaced = $true',
    '      break',
    '    } catch {',
    '      Start-Sleep -Milliseconds 600',
    '    }',
    '  }',
    '  if (-not $replaced) { throw "Could not replace portable executable after retries." }',
    '  $finalLen = (Get-Item -LiteralPath $targetExe).Length',
    '  if ($finalLen -ne $stagedLen) { throw "Copied executable length mismatch." }',
    '  $finalHash = (Get-FileHash -LiteralPath $targetExe -Algorithm SHA256).Hash.ToLowerInvariant()',
    '  if ($finalHash -ne $expectedSha) { throw "Copied executable SHA-256 mismatch." }',
    '  if ($handshakeFile -and (Test-Path -LiteralPath $handshakeFile)) { Remove-Item -LiteralPath $handshakeFile -Force -ErrorAction SilentlyContinue }',
    '  $launched = Start-Process -FilePath $targetExe -PassThru',
    '  if (-not $launched) { throw "Failed to launch updated executable." }',
    '  # Wait up to 20 seconds for startup handshake or early crash detection before removing backup',
    '  $startupConfirmed = $false',
    '  for ($waitIdx = 0; $waitIdx -lt 40; $waitIdx++) {',
    '    if ($handshakeFile -and (Test-Path -LiteralPath $handshakeFile)) { $startupConfirmed = $true; break }',
    '    if ($launched.HasExited) {',
    '      if ($launched.ExitCode -eq 0 -and $handshakeFile -and (Test-Path -LiteralPath $handshakeFile)) { $startupConfirmed = $true; break }',
    '      throw ("Updated executable exited prematurely with code " + $launched.ExitCode)',
    '    }',
    '    Start-Sleep -Milliseconds 500',
    '  }',
    '  if ($startupConfirmed -or (-not $launched.HasExited)) {',
    '    Remove-Item -LiteralPath $backupExe -Force -ErrorAction SilentlyContinue',
    '    Remove-Item -LiteralPath $newExe -Force -ErrorAction SilentlyContinue',
    '    Write-UpdateLog "Portable update succeeded and verified."',
    '  }',
    '} catch {',
    '  Write-UpdateLog ("Portable update failed, rolling back: " + $_.Exception.Message)',
    '  if ($backedUp -and (Test-Path -LiteralPath $backupExe)) {',
    '    for ($rb = 0; $rb -lt 6; $rb++) {',
    '      try {',
    '        Copy-Item -LiteralPath $backupExe -Destination $targetExe -Force',
    '        break',
    '      } catch {',
    '        Start-Sleep -Milliseconds 400',
    '      }',
    '    }',
    '    Remove-Item -LiteralPath $backupExe -Force -ErrorAction SilentlyContinue',
    '    Start-Process -FilePath $targetExe -ErrorAction SilentlyContinue',
    '  }',
    '  exit 5',
    '}',
    '',
  ].join('\r\n');
}

function extractReleaseNotesText(notes: unknown): string {
  if (!notes) return '';
  if (typeof notes === 'string') return sanitizeReleaseNotes(notes);
  if (Array.isArray(notes)) {
    return sanitizeReleaseNotes(
      notes
        .map((n) => (n && typeof n === 'object' && 'note' in n ? String((n as { note?: unknown }).note ?? '') : ''))
        .filter(Boolean)
        .join('\n\n'),
    );
  }
  return '';
}

export class QartuUpdaterService {
  private deps: UpdaterServiceDeps;
  private state: UpdaterState;
  private periodicTimer: NodeJS.Timeout | null = null;
  private autoUpdater: ElectronAutoUpdaterLike | null = null;
  private updaterInitialized = false;
  private updaterInitPromise: Promise<ElectronAutoUpdaterLike | null> | null = null;
  private downloadInFlight: Promise<{ ok: boolean; error?: string }> | null = null;
  private installInFlight: Promise<{ ok: boolean; error?: string }> | null = null;
  private downloadAbortController: AbortController | null = null;
  private updatesDir: string;
  private lastUpdaterLoadError: string | null = null;
  private portableVerifiedSha256: string | null = null;
  private portableVerifiedSizeBytes: number | null = null;

  constructor(deps: UpdaterServiceDeps) {
    this.deps = deps;
    this.updatesDir = path.join(deps.dataDir, 'updates');
    const savedSettings = this.readUpdateSettings();
    const edition = detectAppEdition(deps.isPackaged, deps.env ?? process.env);
    const platform = deps.platform ?? process.platform;
    const supportsAutoInstall =
      platform === 'win32' &&
      (edition === 'nsis' ||
        (edition === 'portable' && Boolean((deps.env ?? process.env).PORTABLE_EXECUTABLE_FILE)));

    this.state = {
      stage: edition === 'dev' ? 'idle' : supportsAutoInstall ? 'idle' : 'unsupported',
      edition,
      currentVersion: deps.appVersion,
      channel: savedSettings.channel,
      isStartupCheck: false,
      availableRelease: null,
      latestKnownRelease: null,
      metadataVerified: null,
      requiredAssetsAvailable: null,
      latestYmlVersion: null,
      progress: null,
      error: null,
      errorCode: null,
      statusCode: null,
      diagnosticDetails: null,
      portableUpdateReadyPath: null,
      supportsAutoInstall,
      updateSource: QARTUGAME_RELEASES_HTML_URL,
      checkInProgress: false,
      deferredByUser: false,
    };
  }

  private readUpdateSettings(): UpdateSettings {
    const raw = (this.deps.db.getAppSettings() as Partial<AppSettings>).updateSettings;
    const defaults = getDefaultUpdateSettings();
    if (!raw || typeof raw !== 'object') return defaults;
    const channel: UpdateChannel =
      raw.channel === 'beta' || raw.channel === 'dev' || raw.channel === 'stable' ? raw.channel : 'stable';
    const periodicCheckHours =
      typeof raw.periodicCheckHours === 'number' && Number.isFinite(raw.periodicCheckHours)
        ? Math.min(24, Math.max(1, Math.round(raw.periodicCheckHours)))
        : defaults.periodicCheckHours;
    return {
      channel,
      autoCheckOnStartup: raw.autoCheckOnStartup !== false,
      autoDownload: raw.autoDownload !== false,
      periodicCheckHours,
      skippedVersion: typeof raw.skippedVersion === 'string' ? raw.skippedVersion : undefined,
    };
  }

  private saveUpdateSettings(patch: Partial<UpdateSettings>): UpdateSettings {
    const current = this.readUpdateSettings();
    const next: UpdateSettings = { ...current, ...patch };
    const appSettings = this.deps.db.getAppSettings() as Record<string, unknown>;
    this.deps.db.saveAppSettings({ ...appSettings, updateSettings: next });
    return next;
  }

  private emit(patch: Partial<UpdaterState>): UpdaterState {
    this.state = { ...this.state, ...patch };
    try {
      this.deps.onStateChange({ ...this.state });
    } catch {
      // Never break main process updater loop on closed renderer window
    }
    return { ...this.state };
  }

  private logEvent(level: 'info' | 'warn' | 'error', message: string, details?: string) {
    try {
      this.deps.db.saveLog({
        id: `upd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        level,
        operation: 'updater',
        tool: 'qartu-updater',
        messageEn: details ? `${message} (${details})` : message,
        messageKa: details ? `${message} (${details})` : message,
        sourceSafe: true,
      });
    } catch {
      // Logging must never crash updater
    }
  }

  getState(): UpdaterState {
    return { ...this.state };
  }

  startScheduler(): void {
    this.stopScheduler();
    const settings = this.readUpdateSettings();
    if (settings.autoCheckOnStartup && this.state.edition !== 'dev') {
      setTimeout(() => {
        void this.checkForUpdates({ manual: false, isStartup: true });
      }, 1500);
    }
    const intervalMs = Math.max(1, settings.periodicCheckHours) * 60 * 60 * 1000;
    this.periodicTimer = setInterval(() => {
      if (this.state.edition !== 'dev' && !this.state.checkInProgress) {
        void this.checkForUpdates({ manual: false, isStartup: false });
      }
    }, intervalMs);
    this.periodicTimer.unref?.();
  }

  stopScheduler(): void {
    if (this.periodicTimer) {
      clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
    this.downloadAbortController?.abort();
    this.downloadAbortController = null;
  }

  private async ensureElectronUpdater(): Promise<ElectronAutoUpdaterLike | null> {
    if (this.updaterInitialized && this.autoUpdater) return this.autoUpdater;
    if (this.updaterInitPromise) return this.updaterInitPromise;

    this.updaterInitPromise = (async () => {
      if (this.state.edition !== 'nsis' || (this.deps.platform ?? process.platform) !== 'win32') {
        return null;
      }
      this.lastUpdaterLoadError = null;
      try {
        let loaded: ElectronAutoUpdaterLike | null = null;
        if (this.deps.loadElectronUpdater) {
          loaded = await this.deps.loadElectronUpdater();
        } else {
          const modName = 'electron-updater';
          let importErr: string | null = null;
          try {
            const mod = await import(/* @vite-ignore */ modName);
            loaded = extractElectronAutoUpdater(mod);
          } catch (err) {
            importErr = err instanceof Error ? err.message : String(err);
          }
          if (!loaded) {
            try {
              const req = createRequire(import.meta.url);
              loaded = extractElectronAutoUpdater(req(modName));
            } catch (reqErr) {
              const reqMsg = reqErr instanceof Error ? reqErr.message : String(reqErr);
              this.lastUpdaterLoadError = importErr ? `${importErr}; require fallback: ${reqMsg}` : reqMsg;
            }
          }
        }
        if (!loaded) {
          const detail = this.lastUpdaterLoadError ?? 'autoUpdater export was missing or null';
          this.lastUpdaterLoadError = detail;
          this.logEvent('warn', 'Native electron-updater returned null; retrying on next download attempt.', detail);
          return null;
        }

        loaded.autoDownload = false;
        loaded.autoInstallOnAppQuit = false;
        loaded.allowDowngrade = false;
        loaded.allowPrerelease = this.state.channel !== 'stable';
        loaded.channel = this.state.channel === 'stable' ? null : this.state.channel;
        loaded.setFeedURL({
          provider: 'github',
          owner: QARTUGAME_GITHUB_OWNER,
          repo: QARTUGAME_GITHUB_REPO,
          private: false,
        });

        loaded.removeAllListeners?.('download-progress');
        loaded.removeAllListeners?.('update-downloaded');
        loaded.removeAllListeners?.('error');

        loaded.on('download-progress', (raw) => {
          const p = raw as { percent?: number; bytesPerSecond?: number; transferred?: number; total?: number };
          this.emit({
            stage: 'downloading',
            progress: {
              percent: Math.min(100, Math.max(0, Number(p.percent ?? 0))),
              bytesPerSecond: Math.max(0, Number(p.bytesPerSecond ?? 0)),
              transferred: Math.max(0, Number(p.transferred ?? 0)),
              total: Math.max(0, Number(p.total ?? 0)),
            },
          });
        });

        loaded.on('update-downloaded', (raw) => {
          const info = raw as { version?: string; releaseNotes?: unknown; releaseDate?: string };
          const downloadedVersion = typeof info?.version === 'string' ? info.version : this.state.availableRelease?.version;
          if (!downloadedVersion || compareSemver(downloadedVersion, this.deps.appVersion) <= 0) {
            this.logEvent('warn', `Ignored downloaded update older or equal to installed (${downloadedVersion ?? 'unknown'}).`);
            this.emit({
              stage: 'error',
              error: 'Downloaded update version is not newer than the currently installed version.',
              errorCode: 'DOWNGRADE_BLOCKED',
              statusCode: 'DOWNGRADE_BLOCKED',
            });
            return;
          }
          this.logEvent('info', `Update v${downloadedVersion} downloaded and verified (ready to install).`);
          this.emit({
            stage: 'downloaded',
            error: null,
            errorCode: null,
            statusCode: null,
            progress: {
              percent: 100,
              bytesPerSecond: 0,
              transferred: this.state.progress?.total ?? 0,
              total: this.state.progress?.total ?? 0,
            },
            availableRelease: this.state.availableRelease
              ? {
                  ...this.state.availableRelease,
                  version: downloadedVersion,
                  releaseNotes: this.state.availableRelease.releaseNotes || extractReleaseNotesText(info?.releaseNotes),
                }
              : null,
          });
        });

        loaded.on('error', (raw) => {
          const message = raw instanceof Error ? raw.message : String(raw || 'Unknown updater error.');
          const lower = message.toLowerCase();
          const code: UpdateErrorCode = lower.includes('404') || lower.includes('not found')
            ? 'UPDATE_SOURCE_NOT_FOUND'
            : lower.includes('sha512') || lower.includes('checksum') || lower.includes('digest')
              ? 'CHECKSUM_MISMATCH'
              : lower.includes('timeout')
                ? 'UPDATE_TIMEOUT'
                : 'UPDATER_ERROR';
          this.logEvent('error', 'electron-updater error', `${code}: ${message}`);
          this.emit({
            stage: 'error',
            checkInProgress: false,
            error: message,
            errorCode: code,
            statusCode: code,
          });
        });

        this.autoUpdater = loaded;
        this.updaterInitialized = true;
        return loaded;
      } catch (err) {
        this.autoUpdater = null;
        this.updaterInitialized = false;
        const msg = err instanceof Error ? err.message : String(err);
        this.lastUpdaterLoadError = msg;
        this.logEvent('warn', 'Native electron-updater unavailable; using HTTPS GitHub Release checker.', msg);
        return null;
      }
    })().finally(() => {
      this.updaterInitPromise = null;
    });

    return this.updaterInitPromise;
  }

  private failDownload(
    errorCode: UpdateErrorCode,
    message: string,
    opts?: { clearAvailableRelease?: boolean },
  ): { ok: false; error: string } {
    this.logEvent('error', 'Update download blocked/failed', `${errorCode}: ${message}`);
    this.emit({
      stage: 'error',
      checkInProgress: false,
      error: message,
      errorCode,
      statusCode: errorCode,
      ...(opts?.clearAvailableRelease ? { availableRelease: null } : {}),
    });
    return { ok: false, error: message };
  }

  async checkForUpdates(opts?: { manual?: boolean; isStartup?: boolean }): Promise<UpdaterState> {
    if (this.state.checkInProgress) return this.getState();

    const settings = this.readUpdateSettings();
    const manual = Boolean(opts?.manual);
    const isStartup = Boolean(opts?.isStartup);
    const now = new Date().toISOString();

    this.emit({
      stage: 'checking',
      checkInProgress: true,
      isStartupCheck: isStartup,
      error: null,
      errorCode: null,
      statusCode: null,
      diagnosticDetails: null,
      channel: settings.channel,
      lastCheckedAt: now,
    });

    try {
      const releases = await fetchGitHubReleasesWithDiagnostics({
        fetchFn: this.deps.fetchFn,
        userAgent: `QartuGame/${this.deps.appVersion}`,
      });

      if (releases.length === 0) {
        const msgEn = `No published releases found on ${QARTUGAME_GITHUB_REPO_SLUG} yet. Installed: v${this.deps.appVersion}.`;
        const msgKa = `${QARTUGAME_GITHUB_REPO_SLUG}-ზე გამოქვეყნებული რელიზები ჯერ არ არის. დაყენებულია: v${this.deps.appVersion}.`;
        this.logEvent('info', msgEn, 'NO_PUBLISHED_RELEASES');
        return this.emit({
          stage: 'up_to_date',
          checkInProgress: false,
          isStartupCheck: false,
          availableRelease: null,
          latestKnownRelease: null,
          metadataVerified: true,
          requiredAssetsAvailable: null,
          latestYmlVersion: null,
          error: null,
          errorCode: null,
          statusCode: 'NO_PUBLISHED_RELEASES',
          diagnosticDetails: 'Repository reachable; 0 releases published.',
          lastCheckedAt: now,
          lastSuccessfulCheckAt: now,
          lastCheckMessage: msgEn,
          lastCheckMessageKa: msgKa,
        });
      }

      const checkEdition = this.state.edition === 'dev' ? 'nsis' : this.state.edition;
      const {
        best,
        latestCheckedCandidate,
        incompleteNewerCandidate,
        rejectedCount,
        invalidMetadataCount,
      } = selectBestReleaseForChannel(
        releases,
        this.deps.appVersion,
        settings.channel,
        checkEdition,
      );

      if (rejectedCount > 0) {
        this.logEvent('info', `Skipped ${rejectedCount} incomplete/draft GitHub release(s) during update check.`);
      }

      // Guard against non-manual prompts for versions the user explicitly skipped
      if (best && !manual && settings.skippedVersion && compareSemver(best.version, settings.skippedVersion) === 0) {
        return this.emit({
          stage: 'up_to_date',
          checkInProgress: false,
          isStartupCheck: false,
          availableRelease: null,
          latestKnownRelease: best,
          metadataVerified: true,
          requiredAssetsAvailable: true,
          latestYmlVersion: best.latestYmlPresent ? best.version : null,
          statusCode: 'UP_TO_DATE',
          lastCheckedAt: now,
          lastSuccessfulCheckAt: now,
          lastCheckMessage: `Version ${best.version} is skipped. Installed: ${this.deps.appVersion}.`,
          lastCheckMessageKa: `ვერსია ${best.version} გამოტოვებულია. დაყენებულია: ${this.deps.appVersion}.`,
        });
      }

      if (!best) {
        if (incompleteNewerCandidate) {
          const missingLabel = formatMissingAssetsLabel(incompleteNewerCandidate, checkEdition);
          const msgEn = `Release v${incompleteNewerCandidate.version} was found on GitHub, but required update asset(s) are missing: ${missingLabel}.`;
          const msgKa = `GitHub-ზე მოიძებნა v${incompleteNewerCandidate.version}, მაგრამ აკლია სავალდებულო ფაილები: ${missingLabel}.`;
          this.logEvent('warn', msgEn, 'MISSING_UPDATE_ASSETS');
          return this.emit({
            stage: 'error',
            checkInProgress: false,
            isStartupCheck: isStartup,
            availableRelease: null,
            latestKnownRelease: incompleteNewerCandidate,
            metadataVerified: false,
            requiredAssetsAvailable: false,
            latestYmlVersion: null,
            error: msgEn,
            errorCode: 'MISSING_UPDATE_ASSETS',
            statusCode: 'MISSING_UPDATE_ASSETS',
            diagnosticDetails: `Release ${incompleteNewerCandidate.tagName} missing: ${missingLabel}`,
            lastCheckedAt: now,
            lastCheckMessage: msgEn,
            lastCheckMessageKa: msgKa,
          });
        }

        if (invalidMetadataCount > 0 && !latestCheckedCandidate && rejectedCount === releases.length) {
          const msgEn = 'GitHub Releases returned entries without valid QartuGame semantic version metadata.';
          const msgKa = 'GitHub Releases-ის ჩანაწერებს აკლია ვალიდური ვერსიის მეტამონაცემები.';
          this.logEvent('warn', msgEn, 'INVALID_RELEASE_METADATA');
          return this.emit({
            stage: 'error',
            checkInProgress: false,
            isStartupCheck: isStartup,
            availableRelease: null,
            latestKnownRelease: null,
            metadataVerified: false,
            requiredAssetsAvailable: false,
            latestYmlVersion: null,
            error: msgEn,
            errorCode: 'INVALID_RELEASE_METADATA',
            statusCode: 'INVALID_RELEASE_METADATA',
            diagnosticDetails: `Rejected ${rejectedCount} release entries with invalid version tags.`,
            lastCheckedAt: now,
            lastCheckMessage: msgEn,
            lastCheckMessageKa: msgKa,
          });
        }

        const hasPublishedValidRelease = Boolean(latestCheckedCandidate);
        const msgEn = hasPublishedValidRelease
          ? `QartuGame v${this.deps.appVersion} is up to date (${settings.channel} channel).`
          : `No published releases matched ${settings.channel} channel yet. Installed: v${this.deps.appVersion}.`;
        const msgKa = hasPublishedValidRelease
          ? `QartuGame v${this.deps.appVersion} განახლებულია (${settings.channel} არხი).`
          : `${settings.channel} არხში გამოქვეყნებული რელიზები ჯერ არ არის. დაყენებულია: v${this.deps.appVersion}.`;

        this.logEvent('info', msgEn);
        return this.emit({
          stage: 'up_to_date',
          checkInProgress: false,
          isStartupCheck: false,
          availableRelease: null,
          latestKnownRelease: latestCheckedCandidate,
          metadataVerified: hasPublishedValidRelease,
          requiredAssetsAvailable: latestCheckedCandidate
            ? checkEdition === 'portable'
              ? Boolean(latestCheckedCandidate.portableAsset)
              : latestCheckedCandidate.nsisAutoUpdateComplete
            : null,
          latestYmlVersion: latestCheckedCandidate?.latestYmlPresent ? latestCheckedCandidate.version : null,
          error: null,
          errorCode: null,
          statusCode: hasPublishedValidRelease ? 'NO_NEWER_VERSION' : 'NO_PUBLISHED_RELEASES',
          diagnosticDetails: null,
          lastCheckedAt: now,
          lastSuccessfulCheckAt: now,
          lastCheckMessage: msgEn,
          lastCheckMessageKa: msgKa,
        });
      }

      // Extra safety guard against channel violation or downgrade
      if (compareSemver(best.version, this.deps.appVersion) <= 0) {
        return this.emit({
          stage: 'up_to_date',
          checkInProgress: false,
          isStartupCheck: false,
          availableRelease: null,
          latestKnownRelease: latestCheckedCandidate,
          metadataVerified: true,
          requiredAssetsAvailable: true,
          latestYmlVersion: latestCheckedCandidate?.latestYmlPresent ? latestCheckedCandidate.version : null,
          statusCode: 'NO_NEWER_VERSION',
          lastCheckedAt: now,
          lastSuccessfulCheckAt: now,
          lastCheckMessage: `QartuGame v${this.deps.appVersion} is up to date.`,
          lastCheckMessageKa: `QartuGame v${this.deps.appVersion} განახლებულია.`,
        });
      }

      // For NSIS/dev editions, fetch and cross-verify latest.yml against the GitHub release tag
      let verifiedLatestYmlVersion: string | null = best.latestYmlPresent ? best.version : null;
      if (checkEdition !== 'portable' && best.latestYmlUrl) {
        const ymlValidation = await fetchAndValidateLatestYml({
          latestYmlUrl: best.latestYmlUrl,
          expectedVersion: best.version,
          fetchFn: this.deps.fetchFn,
          userAgent: `QartuGame/${this.deps.appVersion}`,
        });
        if (!ymlValidation.ok) {
          const code: UpdateErrorCode = ymlValidation.errorCode ?? 'INVALID_RELEASE_METADATA';
          const msgEn = ymlValidation.errorEn ?? 'latest.yml metadata validation failed.';
          const msgKa = ymlValidation.errorKa ?? 'latest.yml მეტამონაცემების ვალიდაცია ჩავარდა.';
          this.logEvent('warn', msgEn, code);
          return this.emit({
            stage: 'error',
            checkInProgress: false,
            isStartupCheck: isStartup,
            availableRelease: null,
            latestKnownRelease: best,
            metadataVerified: false,
            requiredAssetsAvailable: best.nsisAutoUpdateComplete,
            latestYmlVersion: ymlValidation.version ?? null,
            error: msgEn,
            errorCode: code,
            statusCode: code,
            diagnosticDetails: `Release ${best.tagName} latest.yml check failed`,
            lastCheckedAt: now,
            lastCheckMessage: msgEn,
            lastCheckMessageKa: msgKa,
          });
        }
        verifiedLatestYmlVersion = ymlValidation.version ?? best.version;
      }

      this.logEvent('info', `Update available: v${best.version} (${best.channel}) over installed v${this.deps.appVersion}.`);
      const nextState = this.emit({
        stage: 'available',
        checkInProgress: false,
        isStartupCheck: isStartup,
        availableRelease: best,
        latestKnownRelease: best,
        metadataVerified: true,
        requiredAssetsAvailable: checkEdition === 'portable' ? Boolean(best.portableAsset) : best.nsisAutoUpdateComplete,
        latestYmlVersion: verifiedLatestYmlVersion,
        deferredByUser: false,
        statusCode: 'UPDATE_AVAILABLE',
        diagnosticDetails: null,
        lastCheckedAt: now,
        lastSuccessfulCheckAt: now,
        lastCheckMessage: `QartuGame v${best.version} (${best.channel}) is available.`,
        lastCheckMessageKa: `ხელმისაწვდომია QartuGame v${best.version} (${best.channel}).`,
      });

      // Automatically start background download on supported editions when enabled
      if (settings.autoDownload && this.state.supportsAutoInstall && !manual) {
        void this.downloadAvailableUpdate();
      }
      return nextState;
    } catch (err) {
      if (err instanceof UpdateDiscoveryError) {
        this.logEvent('warn', 'Update check failed', `${err.code}: ${err.message}`);
        return this.emit({
          stage: 'error',
          checkInProgress: false,
          isStartupCheck: isStartup,
          metadataVerified: false,
          requiredAssetsAvailable: null,
          error: err.message,
          errorCode: err.code,
          statusCode: err.code,
          diagnosticDetails: err.httpStatus ? `HTTP ${err.httpStatus}` : err.code,
          lastCheckedAt: now,
          lastCheckMessage: err.message,
          lastCheckMessageKa: err.messageKa,
        });
      }
      const message = err instanceof Error ? err.message : 'Unable to reach GitHub Releases.';
      const isAbort = err instanceof Error && err.name === 'AbortError';
      const code: UpdateErrorCode = isAbort ? 'UPDATE_TIMEOUT' : 'UPDATE_NETWORK_ERROR';
      const friendly = isAbort ? 'Update check timed out. Check your internet connection.' : message;
      this.logEvent('warn', 'Update check failed', `${code}: ${friendly}`);
      return this.emit({
        stage: 'error',
        checkInProgress: false,
        isStartupCheck: isStartup,
        metadataVerified: false,
        requiredAssetsAvailable: null,
        error: friendly,
        errorCode: code,
        statusCode: code,
        lastCheckedAt: now,
        lastCheckMessage: friendly,
        lastCheckMessageKa: isAbort
          ? 'განახლების შემოწმების დრო ამოიწურა.'
          : 'GitHub Releases-თან დაკავშირება ვერ მოხერხდა.',
      });
    }
  }

  async downloadAvailableUpdate(): Promise<{ ok: boolean; error?: string }> {
    if (this.downloadInFlight) {
      return this.downloadInFlight;
    }
    this.downloadInFlight = this._downloadAvailableUpdateImpl().finally(() => {
      this.downloadInFlight = null;
    });
    return this.downloadInFlight;
  }

  private async _downloadAvailableUpdateImpl(): Promise<{ ok: boolean; error?: string }> {
    const release = this.state.availableRelease;
    if (!release) {
      return this.failDownload('DOWNLOAD_FAILED', 'No update is currently available to download.');
    }
    if (compareSemver(release.version, this.deps.appVersion) <= 0) {
      return this.failDownload('DOWNGRADE_BLOCKED', 'Refusing to download an older or equal version.', {
        clearAvailableRelease: true,
      });
    }

    if (this.state.edition === 'portable') {
      const res = await this.downloadPortableUpdate();
      return { ok: res.ok, error: res.error };
    }

    if (this.state.edition !== 'nsis') {
      return this.failDownload(
        'DOWNLOAD_FAILED',
        'Automatic installation is available only in the packaged Windows installer or portable edition.',
      );
    }

    if (!release.nsisAutoUpdateComplete) {
      const missing = formatMissingAssetsLabel(release, 'nsis');
      return this.failDownload(
        'MISSING_UPDATE_ASSETS',
        `Installer release v${release.version} is missing required auto-update asset(s): ${missing}.`,
      );
    }

    const updater = await this.ensureElectronUpdater();
    if (!updater) {
      const detail = this.lastUpdaterLoadError ? ` (${this.lastUpdaterLoadError})` : '';
      return this.failDownload('UPDATER_ERROR', `Native auto-updater is unavailable in this environment.${detail}`);
    }

    try {
      updater.allowPrerelease = this.state.channel !== 'stable';
      updater.channel =
        release.latestYmlAssetName?.toLowerCase() === 'latest.yml' || this.state.channel === 'stable'
          ? null
          : this.state.channel;
      this.logEvent('info', `Starting installer update download for v${release.version} (${this.state.channel}).`);
      this.emit({
        stage: 'downloading',
        error: null,
        errorCode: null,
        statusCode: null,
        progress: { percent: 0, bytesPerSecond: 0, transferred: 0, total: release.nsisAsset?.sizeBytes ?? 0 },
      });
      const checkResult = await updater.checkForUpdates();
      const feedVer = checkResult?.updateInfo?.version;
      if (feedVer && compareSemver(feedVer, this.deps.appVersion) <= 0) {
        return this.failDownload('DOWNGRADE_BLOCKED', 'Update feed returned an older or equal version.', {
          clearAvailableRelease: true,
        });
      }
      if (feedVer && compareSemver(feedVer, release.version) !== 0) {
        return this.failDownload(
          'INVALID_RELEASE_METADATA',
          `Update feed version v${feedVer} did not match verified GitHub release v${release.version}.`,
        );
      }
      await updater.downloadUpdate();
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Update download failed.';
      const lower = message.toLowerCase();
      const code: UpdateErrorCode =
        lower.includes('404') || lower.includes('not found')
          ? 'UPDATE_SOURCE_NOT_FOUND'
          : lower.includes('sha512') || lower.includes('checksum') || lower.includes('digest')
            ? 'CHECKSUM_MISMATCH'
            : lower.includes('timeout')
              ? 'UPDATE_TIMEOUT'
              : 'DOWNLOAD_FAILED';
      return this.failDownload(code, message);
    }
  }

  private async fetchExpectedSha256(release: UpdateReleaseMetadata, assetName: string): Promise<string | undefined> {
    if (assetName.toLowerCase().includes('portable') && release.portableAsset?.sha256) {
      return release.portableAsset.sha256;
    }
    if (!release.checksumsUrl || !isSafeUpdateUrl(release.checksumsUrl)) {
      return undefined;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const fetchFn = this.deps.fetchFn ?? fetch;
      const res = await fetchFn(release.checksumsUrl, {
        headers: { 'User-Agent': `QartuGame/${this.deps.appVersion}` },
        signal: controller.signal,
      });
      if (res.url && !isSafeUpdateUrl(res.url)) return undefined;
      if (!res.ok) return undefined;
      const sums = parseSha256SumsText(await res.text());
      return sums[assetName.toLowerCase()];
    } catch {
      return undefined;
    } finally {
      clearTimeout(timeout);
    }
  }

  async downloadPortableUpdate(): Promise<{ ok: boolean; filePath?: string; error?: string }> {
    const release = this.state.availableRelease;
    const asset = release?.portableAsset;
    if (!release || !asset || !isSafeUpdateUrl(asset.url)) {
      const msg = 'Verified portable Windows executable not found in this release.';
      return this.failDownload('MISSING_UPDATE_ASSETS', msg);
    }

    fs.mkdirSync(this.updatesDir, { recursive: true });
    const safeVersion = release.version.replace(/[^0-9A-Za-z._-]/g, '_');
    const partPath = assertPathInside(this.updatesDir, path.join(this.updatesDir, `QartuGame-Portable-${safeVersion}.exe.part`));
    const finalPath = assertPathInside(this.updatesDir, path.join(this.updatesDir, `QartuGame-Portable-${safeVersion}.exe`));

    this.downloadAbortController?.abort();
    const controller = new AbortController();
    this.downloadAbortController = controller;
    this.portableVerifiedSha256 = null;
    this.portableVerifiedSizeBytes = null;

    this.emit({
      stage: 'downloading',
      error: null,
      errorCode: null,
      progress: { percent: 0, bytesPerSecond: 0, transferred: 0, total: asset.sizeBytes },
    });

    try {
      const fetchFn = this.deps.fetchFn ?? fetch;
      const res = await fetchFn(asset.url, {
        headers: { 'User-Agent': `QartuGame/${this.deps.appVersion}` },
        signal: controller.signal,
      });
      if (res.url && !isSafeUpdateUrl(res.url)) {
        throw new UpdateDiscoveryError(
          'UPDATE_ACCESS_DENIED',
          'Portable update download redirected to an untrusted host.',
          'პორტატული განახლება გადამისამართდა არასანდო სერვერზე.',
        );
      }
      if (!res.ok || !res.body) {
        throw new UpdateDiscoveryError(
          res.status === 404 ? 'MISSING_UPDATE_ASSETS' : 'PORTABLE_DOWNLOAD_FAILED',
          `Portable download failed (HTTP ${res.status}).`,
          `პორტატული ვერსიის ჩამოტვირთვა ვერ მოხერხდა (HTTP ${res.status}).`,
          res.status,
        );
      }

      const contentLength = Number(res.headers.get('content-length') || asset.sizeBytes || 0);
      const total = contentLength > 0 ? contentLength : asset.sizeBytes;
      const out = fs.createWriteStream(partPath);
      const hasher = crypto.createHash('sha256');
      const reader = res.body.getReader();
      let transferred = 0;
      const startedAt = Date.now();
      let lastEmitAt = 0;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            const buf = Buffer.from(value);
            hasher.update(buf);
            if (!out.write(buf)) {
              await new Promise<void>((resolve) => out.once('drain', resolve));
            }
            transferred += buf.byteLength;
            const now = Date.now();
            if (now - lastEmitAt >= 120) {
              const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
              this.emit({
                stage: 'downloading',
                progress: {
                  percent: total > 0 ? Math.min(99, Math.round((transferred / total) * 100)) : 0,
                  bytesPerSecond: Math.round(transferred / elapsedSec),
                  transferred,
                  total,
                },
              });
              lastEmitAt = now;
            }
          }
        }
      } finally {
        await new Promise<void>((resolve, reject) => {
          out.end((err?: Error | null) => (err ? reject(err) : resolve()));
        });
      }

      this.emit({ stage: 'verifying' });
      const stat = fs.statSync(partPath);
      const header = readPeHeaderBytes(partPath, 64);
      if (!isValidPeExecutableHeader(header)) {
        fs.unlinkSync(partPath);
        throw new UpdateDiscoveryError(
          'PORTABLE_DOWNLOAD_FAILED',
          'Downloaded portable file failed executable header verification (not a valid Windows .exe).',
          'ჩამოტვირთული ფაილი არ არის ვალიდური Windows .exe პროგრამა.',
        );
      }
      if (asset.sizeBytes > 0 && stat.size !== asset.sizeBytes) {
        fs.unlinkSync(partPath);
        throw new UpdateDiscoveryError(
          'PORTABLE_DOWNLOAD_FAILED',
          `Downloaded size mismatch (expected ${asset.sizeBytes} bytes, got ${stat.size}).`,
          'ჩამოტვირთული ფაილის ზომა არ ემთხვევა მოსალოდნელს.',
        );
      }

      const expectedSha = await this.fetchExpectedSha256(release, asset.name);
      if (!expectedSha) {
        fs.unlinkSync(partPath);
        throw new UpdateDiscoveryError(
          'CHECKSUM_MISSING',
          'Release is missing verified SHA-256 checksum metadata (digest or SHA256SUMS.txt).',
          'რელიზს აკლია SHA-256 საკონტროლო ჯამი — უსაფრთხოების მიზნით ჩამოტვირთვა უარყოფილია.',
        );
      }
      const actualSha = hasher.digest('hex').toLowerCase();
      if (actualSha !== expectedSha) {
        fs.unlinkSync(partPath);
        throw new UpdateDiscoveryError(
          'CHECKSUM_MISMATCH',
          'SHA-256 checksum verification failed. The update download was rejected.',
          'SHA-256 საკონტროლო ჯამი არ დაემთხვა. ფაილი უარყოფილია.',
        );
      }

      if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
      fs.renameSync(partPath, finalPath);
      this.portableVerifiedSha256 = actualSha;
      this.portableVerifiedSizeBytes = stat.size;

      this.logEvent('info', `Portable update v${release.version} downloaded and verified (${stat.size} bytes, sha256=${actualSha.slice(0, 12)}…).`);
      this.emit({
        stage: 'downloaded',
        portableUpdateReadyPath: finalPath,
        progress: { percent: 100, bytesPerSecond: 0, transferred: stat.size, total: stat.size },
      });
      return { ok: true, filePath: finalPath };
    } catch (err) {
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // ignore cleanup error
      }
      const errorCode: UpdateErrorCode = err instanceof UpdateDiscoveryError ? err.code : 'PORTABLE_DOWNLOAD_FAILED';
      const message = err instanceof Error ? err.message : 'Portable download failed.';
      this.logEvent('error', 'Portable update download failed', `${errorCode}: ${message}`);
      this.emit({ stage: 'error', error: message, errorCode, statusCode: errorCode });
      return { ok: false, error: message };
    } finally {
      this.downloadAbortController = null;
    }
  }

  async installAndRestart(): Promise<{ ok: boolean; error?: string }> {
    if (this.installInFlight) {
      return this.installInFlight;
    }
    this.installInFlight = this._installAndRestartImpl().finally(() => {
      this.installInFlight = null;
    });
    return this.installInFlight;
  }

  private async _installAndRestartImpl(): Promise<{ ok: boolean; error?: string }> {
    if (this.state.stage !== 'downloaded') {
      const message = 'No verified update is downloaded and ready to install.';
      this.logEvent('warn', 'Install blocked', message);
      return { ok: false, error: message };
    }
    const release = this.state.availableRelease;
    if (release && compareSemver(release.version, this.deps.appVersion) <= 0) {
      return this.failDownload('DOWNGRADE_BLOCKED', 'Refusing to install an older or equal version.', {
        clearAvailableRelease: true,
      });
    }

    if (this.state.edition === 'portable') {
      return this.applyPortableAndRestart();
    }

    const updater = await this.ensureElectronUpdater();
    if (!updater) {
      const detail = this.lastUpdaterLoadError ? ` (${this.lastUpdaterLoadError})` : '';
      const message = `Native auto-updater is unavailable.${detail}`;
      this.logEvent('error', 'Install failed', message);
      this.emit({ stage: 'error', error: message, errorCode: 'INSTALL_FAILED', statusCode: 'INSTALL_FAILED' });
      return { ok: false, error: message };
    }

    try {
      this.emit({ stage: 'installing', error: null, errorCode: null });
      const flushResult = await this.deps.requestBeforeQuitFlush();
      this.deps.db.flushAndCheckpoint();
      this.logEvent(
        'info',
        `Installing QartuGame v${release?.version ?? 'latest'} and restarting (unsaved=${flushResult.unsavedCount}, timedOut=${flushResult.timedOut}).`,
      );
      this.emit({ stage: 'restarting' });
      setTimeout(() => {
        updater.quitAndInstall(false, true);
      }, 250);
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to launch installer.';
      this.logEvent('error', 'Install & restart failed', msg);
      this.emit({ stage: 'error', error: msg, errorCode: 'INSTALL_FAILED', statusCode: 'INSTALL_FAILED' });
      return { ok: false, error: msg };
    }
  }

  async applyPortableAndRestart(): Promise<{ ok: boolean; error?: string }> {
    const env = this.deps.env ?? process.env;
    const currentExePath = env.PORTABLE_EXECUTABLE_FILE ? path.resolve(env.PORTABLE_EXECUTABLE_FILE) : '';
    const newExePath = this.state.portableUpdateReadyPath ? path.resolve(this.state.portableUpdateReadyPath) : '';

    if (!currentExePath || !newExePath || !fs.existsSync(newExePath)) {
      return {
        ok: false,
        error: 'Automatic portable replacement requires running QartuGame-Portable.exe with a verified downloaded update.',
      };
    }

    const header = readPeHeaderBytes(newExePath, 64);
    if (!isValidPeExecutableHeader(header)) {
      return { ok: false, error: 'Refusing to apply unverified portable executable.' };
    }

    const { sha256: verifiedSha, sizeBytes: verifiedSize } = await sha256FileStream(newExePath);
    if (
      (this.portableVerifiedSha256 && verifiedSha !== this.portableVerifiedSha256) ||
      (this.portableVerifiedSizeBytes && verifiedSize !== this.portableVerifiedSizeBytes)
    ) {
      return { ok: false, error: 'Staged portable update failed pre-install integrity verification.' };
    }

    this.emit({ stage: 'installing', error: null, errorCode: null });
    await this.deps.requestBeforeQuitFlush();
    this.deps.db.flushAndCheckpoint();

    fs.mkdirSync(this.updatesDir, { recursive: true });
    const backupExePath = `${currentExePath}.bak`;
    const handshakePath = assertPathInside(this.updatesDir, path.join(this.updatesDir, `startup-ok-${Date.now()}.marker`));
    const logPath = assertPathInside(this.updatesDir, path.join(this.updatesDir, 'portable-update.log'));
    const scriptPath = path.join(os.tmpdir(), `qartugame-portable-update-${Date.now()}.ps1`);
    fs.writeFileSync(scriptPath, buildPortableReplacementScript(process.pid), 'utf-8');

    this.logEvent('info', `Launching detached portable self-updater helper for v${this.state.availableRelease?.version ?? 'latest'}.`);
    this.emit({ stage: 'restarting' });

    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        shell: false,
        env: {
          ...process.env,
          QARTU_UPDATE_TARGET_EXE: currentExePath,
          QARTU_UPDATE_NEW_EXE: newExePath,
          QARTU_UPDATE_BACKUP_EXE: backupExePath,
          QARTU_UPDATE_EXPECTED_SHA256: verifiedSha,
          QARTU_UPDATE_EXPECTED_SIZE: String(verifiedSize),
          QARTU_UPDATE_HANDSHAKE_FILE: handshakePath,
          QARTU_UPDATE_LOG_FILE: logPath,
        },
      },
    );
    child.unref();

    setTimeout(() => {
      this.deps.quitApp();
    }, 300);
    return { ok: true };
  }

  deferUpdate(): UpdaterState {
    return this.emit({
      deferredByUser: true,
      isStartupCheck: false,
    });
  }

  skipVersion(version?: string): UpdaterState {
    const target = version ?? this.state.availableRelease?.version;
    if (target) {
      this.saveUpdateSettings({ skippedVersion: target });
    }
    return this.emit({
      deferredByUser: true,
      isStartupCheck: false,
      stage: 'up_to_date',
      availableRelease: null,
    });
  }

  setChannel(channel: UpdateChannel): UpdaterState {
    const validChannel: UpdateChannel =
      channel === 'beta' || channel === 'dev' || channel === 'stable' ? channel : 'stable';
    this.saveUpdateSettings({ channel: validChannel, skippedVersion: undefined });
    if (this.autoUpdater) {
      this.autoUpdater.allowPrerelease = validChannel !== 'stable';
      this.autoUpdater.channel = validChannel === 'stable' ? null : validChannel;
    }
    this.logEvent('info', `Update release channel changed to ${validChannel}.`);
    return this.emit({
      channel: validChannel,
      availableRelease: null,
      error: null,
      errorCode: null,
      statusCode: null,
      stage: this.state.supportsAutoInstall || this.state.edition === 'dev' ? 'idle' : 'unsupported',
    });
  }

  getChannelForVersion(version: string): UpdateChannel {
    return classifyReleaseChannel(version);
  }
}
