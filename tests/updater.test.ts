import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { QartuDatabase } from '../electron/services/database.js';
import {
  buildPortableReplacementScript,
  detectAppEdition,
  QartuUpdaterService,
} from '../electron/services/updaterService.js';
import type { UpdaterState } from '../src/shared/types.js';
import {
  classifyReleaseChannel,
  compareSemver,
  isChannelAllowed,
  isSafeUpdateUrl,
  isUpdateEligible,
  isValidPeExecutableHeader,
  parseGitHubReleaseToMetadata,
  parseSemver,
  parseSha256SumsText,
  sanitizeReleaseNotes,
  selectBestReleaseForChannel,
  type GitHubReleaseDto,
} from '../src/shared/updaterUtils.js';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeFakePeBytes(size = 256): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes[0] = 0x4d; // 'M'
  bytes[1] = 0x5a; // 'Z'
  return bytes;
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex').toLowerCase();
}

function makeReleaseDto(overrides: Partial<GitHubReleaseDto> & { tag_name: string }): GitHubReleaseDto {
  const ver = overrides.tag_name.replace(/^v/i, '');
  return {
    name: `QartuGame v${ver}`,
    body: `Changes in ${ver}`,
    draft: false,
    prerelease: false,
    published_at: '2026-12-24T00:00:00Z',
    html_url: `https://github.com/Gogson25/QARTUGAME_GITHUB_REPO/releases/tag/${overrides.tag_name}`,
    assets: [
      {
        name: 'QartuGame-Setup.exe',
        browser_download_url: `https://github.com/Gogson25/QARTUGAME_GITHUB_REPO/releases/download/${overrides.tag_name}/QartuGame-Setup.exe`,
        size: 1024,
      },
      {
        name: 'QartuGame-Setup.exe.blockmap',
        browser_download_url: `https://github.com/Gogson25/QARTUGAME_GITHUB_REPO/releases/download/${overrides.tag_name}/QartuGame-Setup.exe.blockmap`,
        size: 128,
      },
      {
        name: 'latest.yml',
        browser_download_url: `https://github.com/Gogson25/QARTUGAME_GITHUB_REPO/releases/download/${overrides.tag_name}/latest.yml`,
        size: 256,
      },
      {
        name: 'QartuGame-Portable.exe',
        browser_download_url: `https://github.com/Gogson25/QARTUGAME_GITHUB_REPO/releases/download/${overrides.tag_name}/QartuGame-Portable.exe`,
        size: 2048,
      },
    ],
    ...overrides,
  };
}

test('semver parsing, comparison, and prerelease ordering', () => {
  const parsed = parseSemver('v2.3.4-beta.2+build99');
  assert.equal(parsed.valid, true);
  assert.equal(parsed.major, 2);
  assert.equal(parsed.minor, 3);
  assert.equal(parsed.patch, 4);
  assert.deepEqual(parsed.prerelease, ['beta', '2']);
  assert.equal(parsed.channel, 'beta');

  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('1.1.0', '1.0.9'), 1);
  assert.equal(compareSemver('1.0.0', '2.0.0'), -1);
  assert.equal(compareSemver('1.2.0', '1.2.0-beta.1'), 1);
  assert.equal(compareSemver('1.2.0-beta.2', '1.2.0-beta.10'), -1);
  assert.equal(compareSemver('1.2.0-alpha.1', '1.2.0-beta.1'), -1);
  assert.equal(compareSemver('not-a-version', '1.0.0'), -1);
});

test('release channel classification and downgrade protection', () => {
  assert.equal(classifyReleaseChannel('1.2.0', false), 'stable');
  assert.equal(classifyReleaseChannel('1.2.0-beta.1', false), 'beta');
  assert.equal(classifyReleaseChannel('1.2.0', true), 'beta');
  assert.equal(classifyReleaseChannel('1.2.0-dev.3', false), 'dev');
  assert.equal(classifyReleaseChannel('1.2.0-alpha.1', false), 'dev');
  assert.equal(classifyReleaseChannel('1.2.0-nightly.20261224', false), 'dev');

  assert.equal(isChannelAllowed('stable', 'stable'), true);
  assert.equal(isChannelAllowed('beta', 'stable'), false);
  assert.equal(isChannelAllowed('dev', 'stable'), false);
  assert.equal(isChannelAllowed('beta', 'beta'), true);
  assert.equal(isChannelAllowed('dev', 'beta'), false);
  assert.equal(isChannelAllowed('dev', 'dev'), true);

  // Dev never installs over stable unless explicitly chosen
  assert.equal(isUpdateEligible('1.0.0', '1.5.0-dev.1', 'stable'), false);
  assert.equal(isUpdateEligible('1.0.0', '1.5.0-beta.1', 'stable'), false);
  assert.equal(isUpdateEligible('1.0.0', '1.5.0-beta.1', 'beta'), true);
  assert.equal(isUpdateEligible('1.0.0', '1.5.0-dev.1', 'dev'), true);
  // Downgrade blocked
  assert.equal(isUpdateEligible('2.0.0', '1.9.9', 'stable'), false);
  assert.equal(isUpdateEligible('2.0.0', '2.0.0', 'stable'), false);
});

test('security helpers: HTTPS GitHub allowlist, SHA-256 parsing, release notes sanitization, PE header', () => {
  assert.equal(isSafeUpdateUrl('https://github.com/Gogson25/QARTUGAME_GITHUB_REPO/releases'), true);
  assert.equal(isSafeUpdateUrl('https://objects.githubusercontent.com/file.exe'), true);
  assert.equal(isSafeUpdateUrl('http://github.com/Gogson25/QARTUGAME_GITHUB_REPO/releases'), false);
  assert.equal(isSafeUpdateUrl('https://evil.example.com/QartuGame-Setup.exe'), false);
  assert.equal(isSafeUpdateUrl('javascript:alert(1)'), false);

  const hashA = 'a'.repeat(64);
  const hashB = 'b'.repeat(64);
  const parsedSums = parseSha256SumsText(`${hashA}  QartuGame-Setup.exe\n${hashB} *QartuGame-Portable.exe\ninvalid line`);
  assert.equal(parsedSums['qartugame-setup.exe'], hashA);
  assert.equal(parsedSums['qartugame-portable.exe'], hashB);

  const sanitized = sanitizeReleaseNotes('## Fix\n<script>alert(1)</script><b>Bold</b> safe text');
  assert.equal(sanitized.includes('<script>'), false);
  assert.equal(sanitized.includes('alert(1)'), false);
  assert.equal(sanitized.includes('<b>'), false);
  assert.equal(sanitized.includes('Bold safe text'), true);

  assert.equal(isValidPeExecutableHeader(makeFakePeBytes()), true);
  assert.equal(isValidPeExecutableHeader(new Uint8Array([0x00, 0x00, 0x00])), false);
  assert.equal(isValidPeExecutableHeader(new Uint8Array([0x4d, 0x5a])), false);
});

test('release metadata validation rejects drafts and incomplete NSIS releases', () => {
  const draft = makeReleaseDto({ tag_name: 'v2.0.0', draft: true });
  assert.equal(parseGitHubReleaseToMetadata(draft).valid, false);

  const incompleteNsis = makeReleaseDto({
    tag_name: 'v1.5.0',
    assets: [
      {
        name: 'QartuGame-Setup.exe',
        browser_download_url: 'https://github.com/Gogson25/QARTUGAME_GITHUB_REPO/releases/download/v1.5.0/QartuGame-Setup.exe',
        size: 1024,
      },
    ],
  });
  const goodStable = makeReleaseDto({ tag_name: 'v1.2.0' });
  const devRelease = makeReleaseDto({ tag_name: 'v2.0.0-dev.1', prerelease: true });

  const nsisSelection = selectBestReleaseForChannel([draft, incompleteNsis, goodStable, devRelease], '1.0.0', 'stable', 'nsis');
  assert.equal(nsisSelection.best?.version, '1.2.0');
  assert.ok(nsisSelection.rejectedCount >= 2);

  const devSelection = selectBestReleaseForChannel([draft, goodStable, devRelease], '1.0.0', 'dev', 'nsis');
  assert.equal(devSelection.best?.version, '2.0.0-dev.1');
});

test('edition detection and hardened portable PowerShell replacement script', () => {
  assert.equal(detectAppEdition(false, {}), 'dev');
  assert.equal(detectAppEdition(true, {}), 'nsis');
  assert.equal(detectAppEdition(true, { PORTABLE_EXECUTABLE_FILE: 'C:\\Apps\\QartuGame-Portable.exe' }), 'portable');

  const script = buildPortableReplacementScript(4321);
  assert.ok(script.includes('$env:QARTU_UPDATE_TARGET_EXE'));
  assert.ok(script.includes('$env:QARTU_UPDATE_NEW_EXE'));
  assert.ok(script.includes('$env:QARTU_UPDATE_BACKUP_EXE'));
  assert.ok(script.includes('0x4D'));
  assert.ok(script.includes('0x5A'));
  assert.ok(script.includes('Copy-Item -LiteralPath $backupExe -Destination $targetExe'));
  assert.ok(script.includes('$targetPid = 4321'));
});

test('QartuUpdaterService handles update check, downgrade block, error recovery, flush handshake, and channel switch', async () => {
  const dir = makeTempDir('qartu-updater-nsis-');
  const db = new QartuDatabase(dir);
  try {
    await db.init();

  const states: UpdaterState[] = [];
  let flushCalled = 0;
  let quitAndInstallArgs: { isSilent?: boolean; isForceRunAfter?: boolean } | null = null;
  let downloadedHandler: ((info: unknown) => void) | null = null;
  let progressHandler: ((p: unknown) => void) | null = null;

  const mockAutoUpdater = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    allowDowngrade: true,
    allowPrerelease: false,
    channel: null as string | null,
    setFeedURL: () => {},
    on: (event: string, listener: (...args: unknown[]) => void) => {
      if (event === 'update-downloaded') downloadedHandler = (info) => listener(info);
      if (event === 'download-progress') progressHandler = (p) => listener(p);
    },
    checkForUpdates: async () => ({ updateInfo: { version: '1.2.0' } }),
    downloadUpdate: async () => {
      progressHandler?.({ percent: 50, bytesPerSecond: 102400, transferred: 512, total: 1024 });
      downloadedHandler?.({ version: '1.2.0', releaseNotes: 'Bug fixes' });
      return ['QartuGame-Setup.exe'];
    },
    quitAndInstall: (isSilent?: boolean, isForceRunAfter?: boolean) => {
      quitAndInstallArgs = { isSilent, isForceRunAfter };
    },
  };

  let releasesPayload: GitHubReleaseDto[] = [makeReleaseDto({ tag_name: 'v0.9.0' })];
  const service = new QartuUpdaterService({
    appVersion: '1.0.0',
    isPackaged: true,
    dataDir: dir,
    db,
    platform: 'win32',
    env: {},
    fetchFn: async () => new Response(JSON.stringify(releasesPayload), { status: 200 }),
    onStateChange: (s) => states.push(s),
    requestBeforeQuitFlush: async () => {
      flushCalled += 1;
      return { unsavedCount: 0, timedOut: false };
    },
    quitApp: () => {},
    loadElectronUpdater: async () => mockAutoUpdater,
  });

  // Older release must never trigger update
  const upToDate = await service.checkForUpdates({ manual: true });
  assert.equal(upToDate.stage, 'up_to_date');
  assert.equal(upToDate.availableRelease, null);

  // Newer stable release detected & downloaded
  releasesPayload = [makeReleaseDto({ tag_name: 'v1.2.0' })];
  const found = await service.checkForUpdates({ manual: true });
  assert.equal(found.stage, 'available');
  assert.equal(found.availableRelease?.version, '1.2.0');

  const dl = await service.downloadAvailableUpdate();
  assert.equal(dl.ok, true);
  assert.equal(service.getState().stage, 'downloaded');
  assert.equal(mockAutoUpdater.autoDownload, false);
  assert.equal(mockAutoUpdater.allowDowngrade, false);

  // Install & restart triggers pre-quit flush before quitAndInstall
  const inst = await service.installAndRestart();
  assert.equal(inst.ok, true);
  assert.equal(flushCalled, 1);
  assert.equal(service.getState().stage, 'restarting');
  await new Promise((r) => setTimeout(r, 320));
  assert.deepEqual(quitAndInstallArgs, { isSilent: false, isForceRunAfter: true });

  // Channel switch clears stale available release and persists setting
  const switched = service.setChannel('beta');
  assert.equal(switched.channel, 'beta');
  assert.equal(switched.availableRelease, null);
  assert.ok(db.getLogs().some((l) => l.operation === 'updater'));
  assert.ok(states.length >= 5);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('QartuUpdaterService portable download verifies PE header and SHA-256 checksum', async () => {
  const dir = makeTempDir('qartu-updater-portable-');
  const db = new QartuDatabase(dir);
  try {
    await db.init();

  const validExeBytes = makeFakePeBytes(2048);
  const validSha = sha256Hex(validExeBytes);
  let serveBadChecksum = false;

  const portableRelease = makeReleaseDto({
    tag_name: 'v1.3.0',
    assets: [
      {
        name: 'QartuGame-Portable.exe',
        browser_download_url: 'https://github.com/Gogson25/QARTUGAME_GITHUB_REPO/releases/download/v1.3.0/QartuGame-Portable.exe',
        size: validExeBytes.byteLength,
        digest: `sha256:${validSha}`,
      },
    ],
  });

  const service = new QartuUpdaterService({
    appVersion: '1.0.0',
    isPackaged: true,
    dataDir: dir,
    db,
    platform: 'win32',
    env: { PORTABLE_EXECUTABLE_FILE: path.join(dir, 'QartuGame-Portable.exe') },
    fetchFn: async (input) => {
      const url = String(input);
      if (url.includes('/releases?')) {
        return new Response(JSON.stringify([portableRelease]), { status: 200 });
      }
      if (serveBadChecksum) {
        const tampered = makeFakePeBytes(2048);
        tampered[100] = 0xff;
        return new Response(Buffer.from(tampered), {
          status: 200,
          headers: { 'content-length': String(tampered.byteLength) },
        });
      }
      return new Response(Buffer.from(validExeBytes), {
        status: 200,
        headers: { 'content-length': String(validExeBytes.byteLength) },
      });
    },
    onStateChange: () => {},
    requestBeforeQuitFlush: async () => ({ unsavedCount: 0, timedOut: false }),
    quitApp: () => {},
  });

  const checked = await service.checkForUpdates({ manual: true });
  assert.equal(checked.edition, 'portable');
  assert.equal(checked.stage, 'available');

  // Tampered download must be rejected by SHA-256 verification
  serveBadChecksum = true;
  const badRes = await service.downloadPortableUpdate();
  assert.equal(badRes.ok, false);
  assert.equal(service.getState().stage, 'error');
  assert.ok(db.getLogs().some((l) => l.level === 'error' && l.operation === 'updater'));

  // Valid download must succeed and set portableUpdateReadyPath
  serveBadChecksum = false;
  const okRes = await service.downloadPortableUpdate();
  assert.equal(okRes.ok, true);
  assert.ok(okRes.filePath && fs.existsSync(okRes.filePath));
  assert.equal(service.getState().stage, 'downloaded');
  assert.equal(service.getState().portableUpdateReadyPath, okRes.filePath);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
