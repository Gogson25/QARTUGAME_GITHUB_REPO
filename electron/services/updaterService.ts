import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import type {
  AppSettings,
  UpdateChannel,
  UpdateEdition,
  UpdateReleaseMetadata,
  UpdaterState,
  UpdateSettings,
} from '../../src/shared/types.js';
import {
  classifyReleaseChannel,
  compareSemver,
  getDefaultUpdateSettings,
  isSafeUpdateUrl,
  isValidPeExecutableHeader,
  parseSha256SumsText,
  QARTUGAME_GITHUB_OWNER,
  QARTUGAME_GITHUB_REPO,
  QARTUGAME_GITHUB_REPO_SLUG,
  QARTUGAME_RELEASES_API_URL,
  sanitizeReleaseNotes,
  selectBestReleaseForChannel,
  type GitHubReleaseDto,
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

/**
 * Generates a hardened Windows batch/PowerShell updater helper script for the portable edition.
 * Paths are passed strictly via process environment variables to eliminate command-injection risks.
 */
export function buildPortableReplacementScript(currentPid: number): string {
  const safePid = Number.isInteger(currentPid) && currentPid > 0 ? currentPid : 0;
  return [
    '$ErrorActionPreference = "Stop"',
    `$targetPid = ${safePid}`,
    '$targetExe = $env:QARTU_UPDATE_TARGET_EXE',
    '$newExe = $env:QARTU_UPDATE_NEW_EXE',
    '$backupExe = $env:QARTU_UPDATE_BACKUP_EXE',
    'if ([string]::IsNullOrWhiteSpace($targetExe) -or [string]::IsNullOrWhiteSpace($newExe) -or [string]::IsNullOrWhiteSpace($backupExe)) { exit 2 }',
    'if (-not (Test-Path -LiteralPath $newExe)) { exit 3 }',
    '# Wait up to 30 seconds for QartuGame process to exit cleanly',
    'for ($i = 0; $i -lt 60; $i++) {',
    '  if ($targetPid -le 0) { break }',
    '  $proc = Get-Process -Id $targetPid -ErrorAction SilentlyContinue',
    '  if (-not $proc) { break }',
    '  Start-Sleep -Milliseconds 500',
    '}',
    '# Verify PE MZ signature before touching existing executable',
    '$bytes = [System.IO.File]::ReadAllBytes($newExe)',
    'if ($bytes.Length -lt 64 -or $bytes[0] -ne 0x4D -or $bytes[1] -ne 0x5A) { exit 4 }',
    '$backedUp = $false',
    'try {',
    '  if (Test-Path -LiteralPath $targetExe) {',
    '    Copy-Item -LiteralPath $targetExe -Destination $backupExe -Force',
    '    $backedUp = $true',
    '  }',
    '  # Copy with retry in case antivirus or Windows holds handle briefly',
    '  $replaced = $false',
    '  for ($attempt = 0; $attempt -lt 10; $attempt++) {',
    '    try {',
    '      Copy-Item -LiteralPath $newExe -Destination $targetExe -Force',
    '      $replaced = $true',
    '      break',
    '    } catch {',
    '      Start-Sleep -Milliseconds 600',
    '    }',
    '  }',
    '  if (-not $replaced) { throw "Could not replace portable executable after retries." }',
    '  # Verify replaced executable is intact',
    '  $finalBytes = [System.IO.File]::ReadAllBytes($targetExe)',
    '  if ($finalBytes.Length -ne $bytes.Length) { throw "Size mismatch after copy." }',
    '  Remove-Item -LiteralPath $backupExe -Force -ErrorAction SilentlyContinue',
    '  Remove-Item -LiteralPath $newExe -Force -ErrorAction SilentlyContinue',
    '  Start-Process -FilePath $targetExe',
    '} catch {',
    '  if ($backedUp -and (Test-Path -LiteralPath $backupExe)) {',
    '    Copy-Item -LiteralPath $backupExe -Destination $targetExe -Force -ErrorAction SilentlyContinue',
    '    Remove-Item -LiteralPath $backupExe -Force -ErrorAction SilentlyContinue',
    '    Start-Process -FilePath $targetExe',
    '  }',
    '  exit 5',
    '}',
    '',
  ].join('\r\n');
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toLowerCase();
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
  private downloadAbortController: AbortController | null = null;
  private updatesDir: string;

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
      progress: null,
      error: null,
      errorCode: null,
      portableUpdateReadyPath: null,
      supportsAutoInstall,
      updateSource: `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases`,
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
    if (this.updaterInitialized) return this.autoUpdater;
    this.updaterInitialized = true;
    if (this.state.edition !== 'nsis' || (this.deps.platform ?? process.platform) !== 'win32') {
      return null;
    }
    try {
      let loaded: ElectronAutoUpdaterLike | null = null;
      if (this.deps.loadElectronUpdater) {
        loaded = await this.deps.loadElectronUpdater();
      } else {
        const modName = 'electron-updater';
        const mod = (await import(/* @vite-ignore */ modName)) as { autoUpdater?: ElectronAutoUpdaterLike };
        loaded = mod.autoUpdater ?? null;
      }
      if (!loaded) return null;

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
          });
          return;
        }
        this.logEvent('info', `Update v${downloadedVersion} downloaded and verified (ready to install).`);
        this.emit({
          stage: 'downloaded',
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
        this.logEvent('error', 'electron-updater error', message);
        this.emit({
          stage: 'error',
          checkInProgress: false,
          error: message,
          errorCode: 'UPDATER_ERROR',
        });
      });

      this.autoUpdater = loaded;
      return loaded;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logEvent('warn', 'Native electron-updater unavailable; using HTTPS GitHub Release checker.', msg);
      return null;
    }
  }

  private async fetchGitHubReleases(): Promise<GitHubReleaseDto[]> {
    const fetchFn = this.deps.fetchFn ?? fetch;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetchFn(QARTUGAME_RELEASES_API_URL, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `QartuGame/${this.deps.appVersion}`,
        },
        signal: controller.signal,
      });
      if (res.status === 404) {
        return [];
      }
      if (!res.ok) {
        throw new Error(`GitHub Releases returned HTTP ${res.status}.`);
      }
      const data = await res.json();
      if (!Array.isArray(data)) {
        throw new Error('Unexpected GitHub Releases response format.');
      }
      return data as GitHubReleaseDto[];
    } finally {
      clearTimeout(timeout);
    }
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
      channel: settings.channel,
      lastCheckedAt: now,
    });

    try {
      const releases = await this.fetchGitHubReleases();
      const { best, latestCheckedCandidate, rejectedCount } = selectBestReleaseForChannel(
        releases,
        this.deps.appVersion,
        settings.channel,
        this.state.edition === 'dev' ? 'nsis' : this.state.edition,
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
          lastCheckedAt: now,
          lastCheckMessage: `Version ${best.version} is skipped. Installed: ${this.deps.appVersion}.`,
          lastCheckMessageKa: `ვერსია ${best.version} გამოტოვებულია. დაყენებულია: ${this.deps.appVersion}.`,
        });
      }

      if (!best) {
        const msgEn =
          releases.length === 0
            ? `No published releases found on GitHub yet. You are running v${this.deps.appVersion}.`
            : `QartuGame v${this.deps.appVersion} is up to date (${settings.channel} channel).`;
        const msgKa =
          releases.length === 0
            ? `GitHub-ზე გამოქვეყნებული რელიზები ჯერ არ არის. დაყენებულია v${this.deps.appVersion}.`
            : `QartuGame v${this.deps.appVersion} განახლებულია (${settings.channel} არხი).`;

        this.logEvent('info', msgEn);
        return this.emit({
          stage: 'up_to_date',
          checkInProgress: false,
          isStartupCheck: false,
          availableRelease: null,
          latestKnownRelease: latestCheckedCandidate,
          lastCheckedAt: now,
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
          lastCheckedAt: now,
          lastCheckMessage: `QartuGame v${this.deps.appVersion} is up to date.`,
          lastCheckMessageKa: `QartuGame v${this.deps.appVersion} განახლებულია.`,
        });
      }

      this.logEvent('info', `Update available: v${best.version} (${best.channel}) over installed v${this.deps.appVersion}.`);
      const nextState = this.emit({
        stage: 'available',
        checkInProgress: false,
        isStartupCheck: isStartup,
        availableRelease: best,
        latestKnownRelease: best,
        deferredByUser: false,
        lastCheckedAt: now,
        lastCheckMessage: `QartuGame v${best.version} (${best.channel}) is available.`,
        lastCheckMessageKa: `ხელმისაწვდომია QartuGame v${best.version} (${best.channel}).`,
      });

      // Automatically start background download on supported editions when enabled
      if (settings.autoDownload && this.state.supportsAutoInstall && !manual) {
        void this.downloadAvailableUpdate();
      }
      return nextState;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to reach GitHub Releases.';
      const isAbort = err instanceof Error && err.name === 'AbortError';
      const friendly = isAbort ? 'Update check timed out. Check your internet connection.' : message;
      this.logEvent('warn', 'Update check failed', friendly);
      return this.emit({
        stage: 'error',
        checkInProgress: false,
        isStartupCheck: isStartup,
        error: friendly,
        errorCode: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
        lastCheckedAt: now,
      });
    }
  }

  async downloadAvailableUpdate(): Promise<{ ok: boolean; error?: string }> {
    const release = this.state.availableRelease;
    if (!release) {
      return { ok: false, error: 'No update is currently available to download.' };
    }
    if (compareSemver(release.version, this.deps.appVersion) <= 0) {
      return { ok: false, error: 'Refusing to download an older or equal version.' };
    }

    if (this.state.edition === 'portable') {
      const res = await this.downloadPortableUpdate();
      return { ok: res.ok, error: res.error };
    }

    if (this.state.edition !== 'nsis') {
      return {
        ok: false,
        error: 'Automatic installation is available only in the packaged Windows installer or portable edition.',
      };
    }

    const updater = await this.ensureElectronUpdater();
    if (!updater) {
      return { ok: false, error: 'Native auto-updater is unavailable in this environment.' };
    }

    try {
      updater.allowPrerelease = this.state.channel !== 'stable';
      updater.channel = this.state.channel === 'stable' ? null : this.state.channel;
      this.emit({
        stage: 'downloading',
        error: null,
        errorCode: null,
        progress: { percent: 0, bytesPerSecond: 0, transferred: 0, total: release.nsisAsset?.sizeBytes ?? 0 },
      });
      await updater.checkForUpdates();
      await updater.downloadUpdate();
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Update download failed.';
      this.logEvent('error', 'NSIS update download failed', message);
      this.emit({
        stage: 'error',
        error: message,
        errorCode: 'DOWNLOAD_FAILED',
      });
      return { ok: false, error: message };
    }
  }

  private async fetchExpectedSha256(release: UpdateReleaseMetadata, assetName: string): Promise<string | undefined> {
    if (assetName.toLowerCase().includes('portable') && release.portableAsset?.sha256) {
      return release.portableAsset.sha256;
    }
    if (!release.checksumsUrl || !isSafeUpdateUrl(release.checksumsUrl)) {
      return undefined;
    }
    try {
      const fetchFn = this.deps.fetchFn ?? fetch;
      const res = await fetchFn(release.checksumsUrl, {
        headers: { 'User-Agent': `QartuGame/${this.deps.appVersion}` },
      });
      if (!res.ok) return undefined;
      const sums = parseSha256SumsText(await res.text());
      return sums[assetName.toLowerCase()];
    } catch {
      return undefined;
    }
  }

  async downloadPortableUpdate(): Promise<{ ok: boolean; filePath?: string; error?: string }> {
    const release = this.state.availableRelease;
    const asset = release?.portableAsset;
    if (!release || !asset || !isSafeUpdateUrl(asset.url)) {
      return { ok: false, error: 'Verified portable Windows executable not found in this release.' };
    }

    fs.mkdirSync(this.updatesDir, { recursive: true });
    const safeVersion = release.version.replace(/[^0-9A-Za-z._-]/g, '_');
    const partPath = assertPathInside(this.updatesDir, path.join(this.updatesDir, `QartuGame-Portable-${safeVersion}.exe.part`));
    const finalPath = assertPathInside(this.updatesDir, path.join(this.updatesDir, `QartuGame-Portable-${safeVersion}.exe`));

    this.downloadAbortController?.abort();
    const controller = new AbortController();
    this.downloadAbortController = controller;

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
      if (!res.ok || !res.body) {
        throw new Error(`Portable download failed (HTTP ${res.status}).`);
      }

      const contentLength = Number(res.headers.get('content-length') || asset.sizeBytes || 0);
      const total = contentLength > 0 ? contentLength : asset.sizeBytes;
      const out = fs.createWriteStream(partPath);
      const reader = res.body.getReader();
      let transferred = 0;
      const startedAt = Date.now();
      let lastEmitAt = 0;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            out.write(Buffer.from(value));
            transferred += value.byteLength;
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
      const fileBytes = fs.readFileSync(partPath);
      if (!isValidPeExecutableHeader(fileBytes)) {
        fs.unlinkSync(partPath);
        throw new Error('Downloaded portable file failed executable header verification (not a valid Windows .exe).');
      }
      if (asset.sizeBytes > 0 && fileBytes.byteLength !== asset.sizeBytes) {
        fs.unlinkSync(partPath);
        throw new Error(`Downloaded size mismatch (expected ${asset.sizeBytes} bytes, got ${fileBytes.byteLength}).`);
      }

      const expectedSha = await this.fetchExpectedSha256(release, asset.name);
      if (expectedSha) {
        const actualSha = sha256File(partPath);
        if (actualSha !== expectedSha) {
          fs.unlinkSync(partPath);
          throw new Error('SHA-256 checksum verification failed. The update download was rejected.');
        }
      }

      if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
      fs.renameSync(partPath, finalPath);

      this.logEvent('info', `Portable update v${release.version} downloaded and verified (${fileBytes.byteLength} bytes).`);
      this.emit({
        stage: 'downloaded',
        portableUpdateReadyPath: finalPath,
        progress: { percent: 100, bytesPerSecond: 0, transferred: fileBytes.byteLength, total: fileBytes.byteLength },
      });
      return { ok: true, filePath: finalPath };
    } catch (err) {
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // ignore cleanup error
      }
      const message = err instanceof Error ? err.message : 'Portable download failed.';
      this.logEvent('error', 'Portable update download failed', message);
      this.emit({ stage: 'error', error: message, errorCode: 'PORTABLE_DOWNLOAD_FAILED' });
      return { ok: false, error: message };
    } finally {
      this.downloadAbortController = null;
    }
  }

  async installAndRestart(): Promise<{ ok: boolean; error?: string }> {
    if (this.state.stage !== 'downloaded') {
      return { ok: false, error: 'No verified update is downloaded and ready to install.' };
    }
    const release = this.state.availableRelease;
    if (release && compareSemver(release.version, this.deps.appVersion) <= 0) {
      return { ok: false, error: 'Refusing to install an older or equal version.' };
    }

    if (this.state.edition === 'portable') {
      return this.applyPortableAndRestart();
    }

    const updater = await this.ensureElectronUpdater();
    if (!updater) {
      return { ok: false, error: 'Native auto-updater is unavailable.' };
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
      this.emit({ stage: 'error', error: msg, errorCode: 'INSTALL_FAILED' });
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

    const bytes = fs.readFileSync(newExePath);
    if (!isValidPeExecutableHeader(bytes)) {
      return { ok: false, error: 'Refusing to apply unverified portable executable.' };
    }

    this.emit({ stage: 'installing', error: null, errorCode: null });
    await this.deps.requestBeforeQuitFlush();
    this.deps.db.flushAndCheckpoint();

    const backupExePath = `${currentExePath}.bak`;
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
      stage: this.state.supportsAutoInstall || this.state.edition === 'dev' ? 'idle' : 'unsupported',
    });
  }

  getChannelForVersion(version: string): UpdateChannel {
    return classifyReleaseChannel(version);
  }
}
