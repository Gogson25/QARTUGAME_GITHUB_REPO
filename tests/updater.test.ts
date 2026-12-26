import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { safeRemoveTempDir } from './helpers/cleanup.js';
import { QartuDatabase } from '../electron/services/database.js';
import {
  buildPortableReplacementScript,
  confirmPortableUpdateStartup,
  detectAppEdition,
  extractElectronAutoUpdater,
  QartuUpdaterService,
} from '../electron/services/updaterService.js';
import type { UpdaterState } from '../src/shared/types.js';
import {
  classifyReleaseChannel,
  compareSemver,
  executeDownloadUpdateAction,
  executeInstallAndRestartAction,
  fetchAndValidateLatestYml,
  fetchGitHubReleasesWithDiagnostics,
  isChannelAllowed,
  isSafeUpdateUrl,
  isUpdateEligible,
  isValidPeExecutableHeader,
  parseGitHubReleaseToMetadata,
  parseSemver,
  parseSha256SumsText,
  QARTU_RELEASE_ASSETS,
  QARTUGAME_GITHUB_OWNER,
  QARTUGAME_GITHUB_REPO,
  QARTUGAME_GITHUB_REPO_SLUG,
  QARTUGAME_RELEASES_API_URL,
  QARTUGAME_RELEASES_HTML_URL,
  sanitizeReleaseNotes,
  selectBestReleaseForChannel,
  type GitHubReleaseDto,
} from '../src/shared/updaterUtils.js';
import {
  calculateNextReleaseVersion,
  findLatestPublishedStableVersion,
  incrementSemver,
  parseLatestYml,
  validateLatestYmlAgainstRelease,
} from '../src/shared/releaseVersioning.js';
import { syncVersionInRepoFiles } from '../scripts/release-version.mjs';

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
    html_url: `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases/tag/${overrides.tag_name}`,
    assets: [
      {
        name: QARTU_RELEASE_ASSETS.SETUP_EXE,
        browser_download_url: `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases/download/${overrides.tag_name}/${QARTU_RELEASE_ASSETS.SETUP_EXE}`,
        size: 1024,
      },
      {
        name: QARTU_RELEASE_ASSETS.SETUP_BLOCKMAP,
        browser_download_url: `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases/download/${overrides.tag_name}/${QARTU_RELEASE_ASSETS.SETUP_BLOCKMAP}`,
        size: 128,
      },
      {
        name: QARTU_RELEASE_ASSETS.LATEST_YML,
        browser_download_url: `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases/download/${overrides.tag_name}/${QARTU_RELEASE_ASSETS.LATEST_YML}`,
        size: 256,
      },
      {
        name: QARTU_RELEASE_ASSETS.PORTABLE_EXE,
        browser_download_url: `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases/download/${overrides.tag_name}/${QARTU_RELEASE_ASSETS.PORTABLE_EXE}`,
        size: 2048,
      },
    ],
    ...overrides,
  };
}

test('central release configuration targets public Gogson25/QartuGame-Releases and standardized assets', () => {
  assert.equal(QARTUGAME_GITHUB_OWNER, 'Gogson25');
  assert.equal(QARTUGAME_GITHUB_REPO, 'QartuGame-Releases');
  assert.equal(QARTUGAME_GITHUB_REPO_SLUG, 'Gogson25/QartuGame-Releases');
  assert.equal(QARTUGAME_RELEASES_HTML_URL, 'https://github.com/Gogson25/QartuGame-Releases/releases');
  assert.ok(QARTUGAME_RELEASES_API_URL.startsWith('https://api.github.com/repos/Gogson25/QartuGame-Releases/releases'));

  assert.equal(QARTU_RELEASE_ASSETS.SETUP_EXE, 'QartuGame-Setup.exe');
  assert.equal(QARTU_RELEASE_ASSETS.SETUP_BLOCKMAP, 'QartuGame-Setup.exe.blockmap');
  assert.equal(QARTU_RELEASE_ASSETS.PORTABLE_EXE, 'QartuGame-Portable.exe');
  assert.equal(QARTU_RELEASE_ASSETS.LATEST_YML, 'latest.yml');
  assert.equal(QARTU_RELEASE_ASSETS.SHA256SUMS, 'SHA256SUMS.txt');

  const rootDir = path.resolve(import.meta.dirname, '..');
  const builderYml = fs.readFileSync(path.join(rootDir, 'electron-builder.yml'), 'utf-8');
  assert.match(builderYml, /owner:\s*Gogson25/);
  assert.match(builderYml, /repo:\s*QartuGame-Releases/);
  assert.doesNotMatch(builderYml, /repo:\s*QARTUGAME_GITHUB_REPO/);

  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf-8')) as { version: string };
  const lock = JSON.parse(fs.readFileSync(path.join(rootDir, 'package-lock.json'), 'utf-8')) as {
    version: string;
    packages?: Record<string, { version?: string }>;
  };
  assert.equal(pkg.version, lock.version);
  assert.equal(lock.packages?.['']?.version, pkg.version);

  const workflow = fs.readFileSync(path.join(rootDir, '.github', 'workflows', 'build-windows.yml'), 'utf-8');
  assert.ok(workflow.includes('Gogson25/QartuGame-Releases'));
  assert.ok(workflow.includes('${{ secrets.QARTUGAME_RELEASES_TOKEN }}'));
  assert.ok(workflow.includes('softprops/action-gh-release@v3'));
});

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

  assert.equal(isUpdateEligible('1.0.0', '1.5.0-dev.1', 'stable'), false);
  assert.equal(isUpdateEligible('1.0.0', '1.5.0-beta.1', 'stable'), false);
  assert.equal(isUpdateEligible('1.0.0', '1.5.0-beta.1', 'beta'), true);
  assert.equal(isUpdateEligible('1.0.0', '1.5.0-dev.1', 'dev'), true);
  assert.equal(isUpdateEligible('2.0.0', '1.9.9', 'stable'), false);
  assert.equal(isUpdateEligible('2.0.0', '2.0.0', 'stable'), false);
});

test('security helpers: HTTPS GitHub allowlist, SHA-256 parsing, release notes sanitization, PE header', () => {
  assert.equal(isSafeUpdateUrl('https://github.com/Gogson25/QartuGame-Releases/releases'), true);
  assert.equal(isSafeUpdateUrl('https://objects.githubusercontent.com/file.exe'), true);
  assert.equal(isSafeUpdateUrl('http://github.com/Gogson25/QartuGame-Releases/releases'), false);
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

test('release metadata validation rejects drafts, 0-byte assets, and incomplete NSIS releases', () => {
  const draft = makeReleaseDto({ tag_name: 'v2.0.0', draft: true });
  assert.equal(parseGitHubReleaseToMetadata(draft).valid, false);

  const incompleteNsis = makeReleaseDto({
    tag_name: 'v1.5.0',
    assets: [
      {
        name: 'QartuGame-Setup.exe',
        browser_download_url: `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases/download/v1.5.0/QartuGame-Setup.exe`,
        size: 1024,
      },
    ],
  });
  const goodStable = makeReleaseDto({ tag_name: 'v1.2.0' });
  const devRelease = makeReleaseDto({ tag_name: 'v2.0.0-dev.1', prerelease: true });

  const nsisSelection = selectBestReleaseForChannel([draft, incompleteNsis, goodStable, devRelease], '1.0.0', 'stable', 'nsis');
  assert.equal(nsisSelection.best?.version, '1.2.0');
  assert.ok(nsisSelection.rejectedCount >= 2);
  assert.equal(nsisSelection.incompleteNewerCandidate?.version, '1.5.0');

  const devSelection = selectBestReleaseForChannel([draft, goodStable, devRelease], '1.0.0', 'dev', 'nsis');
  assert.equal(devSelection.best?.version, '2.0.0-dev.1');
});

test('fetchGitHubReleasesWithDiagnostics classifies 404/401/429/500/JSON/network errors and follows pagination', async () => {
  await assert.rejects(
    () =>
      fetchGitHubReleasesWithDiagnostics({
        fetchFn: async () => new Response('Not Found', { status: 404 }),
      }),
    (err: unknown) => (err as { code?: string })?.code === 'UPDATE_SOURCE_NOT_FOUND',
  );

  await assert.rejects(
    () =>
      fetchGitHubReleasesWithDiagnostics({
        fetchFn: async () =>
          new Response('API rate limit exceeded', {
            status: 403,
            headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1798156800' },
          }),
      }),
    (err: unknown) => (err as { code?: string })?.code === 'UPDATE_RATE_LIMITED',
  );

  await assert.rejects(
    () =>
      fetchGitHubReleasesWithDiagnostics({
        fetchFn: async () => new Response('Unauthorized', { status: 401 }),
      }),
    (err: unknown) => (err as { code?: string })?.code === 'UPDATE_ACCESS_DENIED',
  );

  await assert.rejects(
    () =>
      fetchGitHubReleasesWithDiagnostics({
        fetchFn: async () => new Response('Server Error', { status: 503 }),
      }),
    (err: unknown) => (err as { code?: string })?.code === 'UPDATE_SOURCE_UNAVAILABLE',
  );

  await assert.rejects(
    () =>
      fetchGitHubReleasesWithDiagnostics({
        fetchFn: async () => new Response('{"not":"an array"}', { status: 200 }),
      }),
    (err: unknown) => (err as { code?: string })?.code === 'INVALID_RELEASE_METADATA',
  );

  await assert.rejects(
    () =>
      fetchGitHubReleasesWithDiagnostics({
        fetchFn: async () => {
          throw new TypeError('fetch failed');
        },
      }),
    (err: unknown) => (err as { code?: string })?.code === 'UPDATE_NETWORK_ERROR',
  );

  let callCount = 0;
  const paged = await fetchGitHubReleasesWithDiagnostics({
    fetchFn: async (input) => {
      callCount += 1;
      const url = String(input);
      if (callCount === 1) {
        return new Response(JSON.stringify([makeReleaseDto({ tag_name: 'v1.0.1' })]), {
          status: 200,
          headers: {
            link: '<https://api.github.com/repos/Gogson25/QartuGame-Releases/releases?per_page=100&page=2>; rel="next"',
          },
        });
      }
      assert.ok(url.includes('page=2'));
      return new Response(JSON.stringify([makeReleaseDto({ tag_name: 'v1.1.0' })]), { status: 200 });
    },
  });
  assert.equal(paged.length, 2);
});

test('edition detection, hardened portable PowerShell replacement script, and startup confirmation cleanup', () => {
  assert.equal(detectAppEdition(false, {}), 'dev');
  assert.equal(detectAppEdition(true, {}), 'nsis');
  assert.equal(detectAppEdition(true, { PORTABLE_EXECUTABLE_FILE: 'C:\\Apps\\QartuGame-Portable.exe' }), 'portable');

  const script = buildPortableReplacementScript(4321);
  assert.ok(script.includes('$env:QARTU_UPDATE_TARGET_EXE'));
  assert.ok(script.includes('$env:QARTU_UPDATE_NEW_EXE'));
  assert.ok(script.includes('$env:QARTU_UPDATE_BACKUP_EXE'));
  assert.ok(script.includes('$env:QARTU_UPDATE_EXPECTED_SHA256'));
  assert.ok(script.includes('$env:QARTU_UPDATE_HANDSHAKE_FILE'));
  assert.ok(script.includes('0x4D'));
  assert.ok(script.includes('0x5A'));
  assert.ok(script.includes('if (-not $processExited)'));
  assert.ok(script.includes('Get-FileHash -LiteralPath $targetExe -Algorithm SHA256'));
  assert.ok(script.includes('Copy-Item -LiteralPath $backupExe -Destination $targetExe'));
  assert.ok(script.includes('$targetPid = 4321'));

  const dir = makeTempDir('qartu-portable-confirm-');
  try {
    const updatesDir = path.join(dir, 'updates');
    fs.mkdirSync(updatesDir, { recursive: true });
    const handshakePath = path.join(updatesDir, 'startup-ok-123.marker');
    confirmPortableUpdateStartup(dir, { QARTU_UPDATE_HANDSHAKE_FILE: handshakePath }, '1.0.2');
    assert.equal(fs.existsSync(handshakePath), true);
    const marker = JSON.parse(fs.readFileSync(handshakePath, 'utf-8')) as { version: string };
    assert.equal(marker.version, '1.0.2');
  } finally {
    safeRemoveTempDir(dir);
  }
});

test('QartuUpdaterService accurately differentiates 404 errors, empty releases, missing assets, and normal NSIS flow', async () => {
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

    const sampleSha512 = Buffer.alloc(64, 0xab).toString('base64');
    const makeLatestYml = (ver: string, fileName = QARTU_RELEASE_ASSETS.SETUP_EXE) =>
      [
        `version: ${ver}`,
        'files:',
        `  - url: ${fileName}`,
        `    sha512: ${sampleSha512}`,
        '    size: 1024',
        `path: ${fileName}`,
        `sha512: ${sampleSha512}`,
        `releaseDate: '2026-12-25T00:00:00.000Z'`,
      ].join('\n');

    let mode: '404' | 'empty' | 'incomplete_newer' | 'older' | 'newer' | 'mismatched_yml' = '404';
    const service = new QartuUpdaterService({
      appVersion: '1.0.1',
      isPackaged: true,
      dataDir: dir,
      db,
      platform: 'win32',
      env: {},
      fetchFn: async (input) => {
        const url = String(input);
        if (url.endsWith('/latest.yml')) {
          if (mode === 'mismatched_yml') {
            return new Response(makeLatestYml('1.0.1'), { status: 200 });
          }
          return new Response(makeLatestYml('1.2.0'), { status: 200 });
        }
        if (mode === '404') return new Response('Not Found', { status: 404 });
        if (mode === 'empty') return new Response('[]', { status: 200 });
        if (mode === 'incomplete_newer') {
          return new Response(
            JSON.stringify([
              makeReleaseDto({
                tag_name: 'v1.4.0',
                assets: [
                  {
                    name: QARTU_RELEASE_ASSETS.SETUP_EXE,
                    browser_download_url: `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases/download/v1.4.0/${QARTU_RELEASE_ASSETS.SETUP_EXE}`,
                    size: 1024,
                  },
                ],
              }),
            ]),
            { status: 200 },
          );
        }
        if (mode === 'older') {
          return new Response(JSON.stringify([makeReleaseDto({ tag_name: 'v1.0.0' })]), { status: 200 });
        }
        return new Response(JSON.stringify([makeReleaseDto({ tag_name: 'v1.2.0' })]), { status: 200 });
      },
      onStateChange: (s) => states.push(s),
      requestBeforeQuitFlush: async () => {
        flushCalled += 1;
        return { unsavedCount: 0, timedOut: false };
      },
      quitApp: () => {},
      loadElectronUpdater: async () => mockAutoUpdater,
    });

    // HTTP 404 must surface UPDATE_SOURCE_NOT_FOUND, never false up_to_date
    const notFound = await service.checkForUpdates({ manual: true });
    assert.equal(notFound.stage, 'error');
    assert.equal(notFound.errorCode, 'UPDATE_SOURCE_NOT_FOUND');

    // Empty repository (200 []) must report NO_PUBLISHED_RELEASES cleanly
    mode = 'empty';
    const emptyRes = await service.checkForUpdates({ manual: true });
    assert.equal(emptyRes.stage, 'up_to_date');
    assert.equal(emptyRes.statusCode, 'NO_PUBLISHED_RELEASES');

    // Incomplete newer release must surface MISSING_UPDATE_ASSETS error rather than false up_to_date
    mode = 'incomplete_newer';
    const missingAssets = await service.checkForUpdates({ manual: true });
    assert.equal(missingAssets.stage, 'error');
    assert.equal(missingAssets.errorCode, 'MISSING_UPDATE_ASSETS');

    // Older release must stay up_to_date with NO_NEWER_VERSION
    mode = 'older';
    const upToDate = await service.checkForUpdates({ manual: true });
    assert.equal(upToDate.stage, 'up_to_date');
    assert.equal(upToDate.statusCode, 'NO_NEWER_VERSION');
    assert.equal(upToDate.availableRelease, null);

    // Mismatched latest.yml version vs release tag must fail with INVALID_RELEASE_METADATA
    const prevSuccessTs = upToDate.lastSuccessfulCheckAt;
    assert.ok(prevSuccessTs);
    mode = 'mismatched_yml';
    const badYml = await service.checkForUpdates({ manual: true });
    assert.equal(badYml.stage, 'error');
    assert.equal(badYml.errorCode, 'INVALID_RELEASE_METADATA');
    assert.equal(badYml.metadataVerified, false);
    assert.equal(badYml.lastSuccessfulCheckAt, prevSuccessTs);

    // Newer complete release detected & downloaded
    mode = 'newer';
    const found = await service.checkForUpdates({ manual: true });
    assert.equal(found.stage, 'available');
    assert.equal(found.availableRelease?.version, '1.2.0');
    assert.equal(found.metadataVerified, true);
    assert.equal(found.requiredAssetsAvailable, true);
    assert.equal(found.latestYmlVersion, '1.2.0');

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
    assert.ok(states.length >= 6);
  } finally {
    db.close();
    safeRemoveTempDir(dir);
  }
});

test('QartuUpdaterService portable download enforces mandatory SHA-256 verification (digest and SHA256SUMS.txt)', async () => {
  const dir = makeTempDir('qartu-updater-portable-');
  const db = new QartuDatabase(dir);
  try {
    await db.init();

    const validExeBytes = makeFakePeBytes(2048);
    const validSha = sha256Hex(validExeBytes);
    let serveBadChecksum = false;
    let includeChecksum = false;

    const releaseWithoutChecksum = makeReleaseDto({
      tag_name: 'v1.3.0',
      assets: [
        {
          name: QARTU_RELEASE_ASSETS.PORTABLE_EXE,
          browser_download_url: `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases/download/v1.3.0/${QARTU_RELEASE_ASSETS.PORTABLE_EXE}`,
          size: validExeBytes.byteLength,
        },
      ],
    });

    const releaseWithSumsFile = makeReleaseDto({
      tag_name: 'v1.3.0',
      assets: [
        {
          name: QARTU_RELEASE_ASSETS.PORTABLE_EXE,
          browser_download_url: `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases/download/v1.3.0/${QARTU_RELEASE_ASSETS.PORTABLE_EXE}`,
          size: validExeBytes.byteLength,
        },
        {
          name: QARTU_RELEASE_ASSETS.SHA256SUMS,
          browser_download_url: `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases/download/v1.3.0/${QARTU_RELEASE_ASSETS.SHA256SUMS}`,
          size: 100,
        },
      ],
    });

    const service = new QartuUpdaterService({
      appVersion: '1.0.1',
      isPackaged: true,
      dataDir: dir,
      db,
      platform: 'win32',
      env: { PORTABLE_EXECUTABLE_FILE: path.join(dir, QARTU_RELEASE_ASSETS.PORTABLE_EXE) },
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes('/releases?')) {
          return new Response(JSON.stringify([includeChecksum ? releaseWithSumsFile : releaseWithoutChecksum]), {
            status: 200,
          });
        }
        if (url.endsWith(QARTU_RELEASE_ASSETS.SHA256SUMS)) {
          return new Response(`${validSha}  ${QARTU_RELEASE_ASSETS.PORTABLE_EXE}\n`, { status: 200 });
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

    // Missing checksums must fail closed (CHECKSUM_MISSING)
    await service.checkForUpdates({ manual: true });
    const missingShaRes = await service.downloadPortableUpdate();
    assert.equal(missingShaRes.ok, false);
    assert.equal(service.getState().errorCode, 'CHECKSUM_MISSING');

    // Re-check with SHA256SUMS.txt present
    includeChecksum = true;
    const checked = await service.checkForUpdates({ manual: true });
    assert.equal(checked.edition, 'portable');
    assert.equal(checked.stage, 'available');

    // Tampered payload must be rejected by SHA-256 check (CHECKSUM_MISMATCH)
    serveBadChecksum = true;
    const badRes = await service.downloadPortableUpdate();
    assert.equal(badRes.ok, false);
    assert.equal(service.getState().stage, 'error');
    assert.equal(service.getState().errorCode, 'CHECKSUM_MISMATCH');
    assert.ok(db.getLogs().some((l) => l.level === 'error' && l.operation === 'updater'));

    // Valid download with SHA256SUMS.txt verification must succeed
    serveBadChecksum = false;
    const okRes = await service.downloadPortableUpdate();
    assert.equal(okRes.ok, true);
    assert.ok(okRes.filePath && fs.existsSync(okRes.filePath));
    assert.equal(service.getState().stage, 'downloaded');
    assert.equal(service.getState().portableUpdateReadyPath, okRes.filePath);
  } finally {
    db.close();
    safeRemoveTempDir(dir);
  }
});

test('automatic semantic versioning handles rollover, bump types, recovery, and non-destructive duplicate protection', () => {
  assert.equal(incrementSemver('1.0.1', 'patch'), '1.0.2');
  assert.equal(incrementSemver('1.0.9', 'patch'), '1.0.10');
  assert.equal(incrementSemver('1.0.99', 'patch'), '1.0.100');
  assert.equal(incrementSemver('1.9.9', 'minor'), '1.10.0');
  assert.equal(incrementSemver('1.99.99', 'minor'), '1.100.0');
  assert.equal(incrementSemver('1.0.1', 'minor'), '1.1.0');
  assert.equal(incrementSemver('1.0.1', 'major'), '2.0.0');

  assert.equal(compareSemver('1.0.9', '1.0.10'), -1);
  assert.equal(compareSemver('1.0.10', '1.0.9'), 1);

  const releases = [
    makeReleaseDto({ tag_name: 'v1.0.1' }),
    makeReleaseDto({ tag_name: 'v1.0.9' }),
    makeReleaseDto({ tag_name: 'v1.0.10-beta.1', prerelease: true }),
    makeReleaseDto({ tag_name: 'v2.0.0', draft: true }),
  ];
  assert.equal(findLatestPublishedStableVersion(releases), '1.0.9');

  // Auto-recovery when source repo sync lagged behind public repo
  const recovered = calculateNextReleaseVersion({
    localVersion: '1.0.1',
    publishedReleases: releases,
    bumpType: 'patch',
  });
  assert.equal(recovered.version, '1.0.10');
  assert.equal(recovered.tagName, 'v1.0.10');
  assert.equal(recovered.source, 'auto_bump');

  // Retry of unpublished version reuses local version without creating gaps
  const retried = calculateNextReleaseVersion({
    localVersion: '1.0.10',
    publishedReleases: releases,
    bumpType: 'patch',
  });
  assert.equal(retried.version, '1.0.10');
  assert.equal(retried.source, 'local_ahead');

  // First release uses package.json version as-is
  const first = calculateNextReleaseVersion({
    localVersion: '1.0.1',
    publishedReleases: [],
    bumpType: 'patch',
  });
  assert.equal(first.version, '1.0.1');
  assert.equal(first.source, 'first_release');

  // Explicit MINOR / MAJOR bump
  assert.equal(
    calculateNextReleaseVersion({ localVersion: '1.0.9', publishedReleases: releases, bumpType: 'minor' }).version,
    '1.1.0',
  );
  assert.equal(
    calculateNextReleaseVersion({ localVersion: '1.0.9', publishedReleases: releases, bumpType: 'major' }).version,
    '2.0.0',
  );

  // Explicit tag matching an already published release MUST throw (never delete/overwrite)
  assert.throws(() =>
    calculateNextReleaseVersion({
      localVersion: '1.0.9',
      publishedReleases: releases,
      explicitTag: 'v1.0.9',
    }),
  );
});

test('latest.yml parsing and cross-verification catch missing files, version mismatches, wrong installer, and bad sha512', async () => {
  const goodSha512 = Buffer.alloc(64, 0xcd).toString('base64');
  const validYml = [
    'version: 1.0.2',
    'files:',
    '  - url: QartuGame-Setup.exe',
    `    sha512: ${goodSha512}`,
    '    size: 52428800',
    'path: QartuGame-Setup.exe',
    `sha512: ${goodSha512}`,
  ].join('\n');

  const parsed = parseLatestYml(validYml);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.version, '1.0.2');
  assert.equal(validateLatestYmlAgainstRelease(validYml, '1.0.2').valid, true);
  assert.equal(validateLatestYmlAgainstRelease(validYml, '1.0.3').valid, false);
  assert.equal(validateLatestYmlAgainstRelease(validYml.replace(/QartuGame-Setup\.exe/g, 'Other.exe'), '1.0.2').valid, false);
  assert.equal(validateLatestYmlAgainstRelease(validYml.replace(new RegExp(goodSha512.replace(/[+/=]/g, '\\$&'), 'g'), 'short'), '1.0.2').valid, false);

  const missingRes = await fetchAndValidateLatestYml({
    latestYmlUrl: `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases/download/v1.0.2/latest.yml`,
    expectedVersion: '1.0.2',
    fetchFn: async () => new Response('Not Found', { status: 404 }),
  });
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.errorCode, 'MISSING_UPDATE_ASSETS');

  const mismatchRes = await fetchAndValidateLatestYml({
    latestYmlUrl: `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases/download/v1.0.3/latest.yml`,
    expectedVersion: '1.0.3',
    fetchFn: async () => new Response(validYml, { status: 200 }),
  });
  assert.equal(mismatchRes.ok, false);
  assert.equal(mismatchRes.errorCode, 'INVALID_RELEASE_METADATA');
});

test('syncVersionInRepoFiles updates package.json, package-lock.json, and updater fallback atomically', () => {
  const dir = makeTempDir('qartu-ver-sync-');
  try {
    fs.mkdirSync(path.join(dir, 'src', 'shared'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'qartugame', version: '1.0.1' }, null, 2) + '\n');
    fs.writeFileSync(
      path.join(dir, 'package-lock.json'),
      JSON.stringify({ name: 'qartugame', version: '1.0.1', packages: { '': { name: 'qartugame', version: '1.0.1' } } }, null, 2) + '\n',
    );
    fs.writeFileSync(
      path.join(dir, 'src', 'shared', 'updaterUtils.ts'),
      `export const QARTUGAME_FALLBACK_APP_VERSION = '1.0.1';\n`,
    );

    const changed = syncVersionInRepoFiles(dir, '1.0.2');
    assert.deepEqual(changed, ['package.json', 'package-lock.json', 'src/shared/updaterUtils.ts']);

    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8')) as { version: string };
    const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf-8')) as {
      version: string;
      packages: Record<string, { version: string }>;
    };
    const utils = fs.readFileSync(path.join(dir, 'src', 'shared', 'updaterUtils.ts'), 'utf-8');
    assert.equal(pkg.version, '1.0.2');
    assert.equal(lock.version, '1.0.2');
    assert.equal(lock.packages[''].version, '1.0.2');
    assert.ok(utils.includes("QARTUGAME_FALLBACK_APP_VERSION = '1.0.2';"));
  } finally {
    safeRemoveTempDir(dir);
  }
});

test('GitHub Actions release workflow enforces concurrency, automatic SemVer on push to main, safe non-destructive tags, explicit PAT, RELEASE_NOTES.md, and [skip ci] version sync', () => {
  const rootDir = path.resolve(import.meta.dirname, '..');
  const workflow = fs.readFileSync(path.join(rootDir, '.github', 'workflows', 'build-windows.yml'), 'utf-8');

  assert.match(workflow, /concurrency:/);
  assert.match(workflow, /bump_type:/);
  assert.match(workflow, /default:\s*'patch'/);
  assert.ok(workflow.includes('refs/heads/main'));
  assert.ok(workflow.includes('chore\\(release\\):\\s*sync version\\b'));
  assert.ok(workflow.includes('skip release|no release'));
  assert.ok(workflow.includes('[major]'));
  assert.ok(workflow.includes('[minor]'));
  assert.ok(workflow.includes('scripts/release-version.mjs'));
  assert.ok(workflow.includes('token: ${{ secrets.QARTUGAME_RELEASES_TOKEN }}'));
  assert.ok(workflow.includes('repository: ${{ steps.release_meta.outputs.public_repo }}'));
  assert.ok(workflow.includes('release/RELEASE_NOTES.md'));
  assert.ok(workflow.includes('verify-published-release'));
  assert.ok(workflow.includes('sync-version:'));
  assert.ok(workflow.includes('token: ${{ secrets.GITHUB_TOKEN }}'));
  assert.ok(workflow.includes('[skip ci]'));
  assert.ok(!workflow.includes('-Method Delete'), 'workflow must never delete already-published releases or tags');
  assert.ok(!/env:\s*\n\s*GITHUB_TOKEN:\s*\$\{\{\s*secrets\.QARTUGAME_RELEASES_TOKEN\s*\}\}/.test(workflow));
});

test('QartuUpdaterService recovers from transient loader failure, deduplicates concurrent downloads, and rejects mismatched feed version', async () => {
  const dir = makeTempDir('qartu-updater-recovery-');
  const db = new QartuDatabase(dir);
  try {
    await db.init();

    let loadCalls = 0;
    let downloadCalls = 0;
    let feedVersion = '1.2.0';
    const releaseResolvers: Array<() => void> = [];
    const listenerCounts = new Map<string, number>();

    const mockAutoUpdater = {
      autoDownload: true,
      autoInstallOnAppQuit: true,
      allowDowngrade: true,
      allowPrerelease: false,
      channel: null as string | null,
      setFeedURL: () => {},
      removeAllListeners: (event?: string) => {
        if (event) listenerCounts.set(event, 0);
      },
      on: (event: string, listener: (...args: unknown[]) => void) => {
        listenerCounts.set(event, (listenerCounts.get(event) ?? 0) + 1);
        if (event === 'update-downloaded') {
          (mockAutoUpdater as unknown as { _emitDownloaded?: (info: unknown) => void })._emitDownloaded = listener;
        }
      },
      checkForUpdates: async () => ({ updateInfo: { version: feedVersion } }),
      downloadUpdate: async () => {
        downloadCalls += 1;
        await new Promise<void>((resolve) => {
          releaseResolvers.push(resolve);
        });
        (mockAutoUpdater as unknown as { _emitDownloaded?: (info: unknown) => void })._emitDownloaded?.({
          version: '1.2.0',
          releaseNotes: 'Recovered download',
        });
        return ['QartuGame-Setup.exe'];
      },
      quitAndInstall: () => {},
    };

    const sampleSha512 = Buffer.alloc(64, 0xcd).toString('base64');
    const latestYml = [
      'version: 1.2.0',
      'files:',
      '  - url: QartuGame-Setup.exe',
      `    sha512: ${sampleSha512}`,
      '    size: 1024',
      'path: QartuGame-Setup.exe',
      `sha512: ${sampleSha512}`,
    ].join('\n');

    const service = new QartuUpdaterService({
      appVersion: '1.0.1',
      isPackaged: true,
      dataDir: dir,
      db,
      platform: 'win32',
      env: {},
      fetchFn: async (input) => {
        const url = String(input);
        if (url.endsWith('/latest.yml')) return new Response(latestYml, { status: 200 });
        return new Response(JSON.stringify([makeReleaseDto({ tag_name: 'v1.2.0' })]), { status: 200 });
      },
      onStateChange: () => {},
      requestBeforeQuitFlush: async () => ({ unsavedCount: 0, timedOut: false }),
      quitApp: () => {},
      loadElectronUpdater: async () => {
        loadCalls += 1;
        if (loadCalls === 1) throw new Error('Transient dynamic import error');
        return mockAutoUpdater;
      },
    });

    await service.checkForUpdates({ manual: true });

    // First download fails transiently when loader throws and transitions cleanly to error stage
    const firstFail = await service.downloadAvailableUpdate();
    assert.equal(firstFail.ok, false);
    assert.equal(service.getState().stage, 'error');
    assert.equal(service.getState().errorCode, 'UPDATER_ERROR');

    // Feed mismatch must be rejected with INVALID_RELEASE_METADATA (never silently drop or download wrong build)
    feedVersion = '1.1.9';
    const mismatchRes = await service.downloadAvailableUpdate();
    assert.equal(mismatchRes.ok, false);
    assert.equal(service.getState().stage, 'error');
    assert.equal(service.getState().errorCode, 'INVALID_RELEASE_METADATA');
    assert.equal(downloadCalls, 0);

    // Concurrent retry with matching feed version recovers and deduplicates downloadUpdate call
    feedVersion = '1.2.0';
    const p1 = service.downloadAvailableUpdate();
    const p2 = service.downloadAvailableUpdate();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(downloadCalls, 1);
    releaseResolvers.shift()?.();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(service.getState().stage, 'downloaded');
    assert.equal(listenerCounts.get('update-downloaded'), 1);
  } finally {
    db.close();
    safeRemoveTempDir(dir);
  }
});

test('executeDownloadUpdateAction and executeInstallAndRestartAction emit error state without clobbering richer errors', async () => {
  let state: UpdaterState = {
    stage: 'available',
    edition: 'nsis',
    currentVersion: '1.0.1',
    channel: 'stable',
    isStartupCheck: false,
    availableRelease: null,
    latestKnownRelease: null,
    progress: null,
    error: null,
    errorCode: null,
    statusCode: null,
    portableUpdateReadyPath: null,
    supportsAutoInstall: true,
    updateSource: QARTUGAME_RELEASES_HTML_URL,
    checkInProgress: false,
    deferredByUser: false,
  };

  const dlRes = await executeDownloadUpdateAction({
    isDesktop: true,
    updaterDownload: async () => ({ ok: false, error: 'Custom download refusal' }),
    applyErrorPatch: (updater) => {
      state = updater(state);
    },
  });
  assert.equal(dlRes.ok, false);
  assert.equal(state.stage, 'error');
  assert.equal(state.error, 'Custom download refusal');
  assert.equal(state.errorCode, 'DOWNLOAD_FAILED');

  // Richer backend error already applied must NOT be overwritten
  state = {
    ...state,
    stage: 'error',
    error: 'Checksum SHA-256 mismatch',
    errorCode: 'CHECKSUM_MISMATCH',
    statusCode: 'CHECKSUM_MISMATCH',
  };
  await executeDownloadUpdateAction({
    isDesktop: true,
    updaterDownload: async () => ({ ok: false, error: 'Generic fallback' }),
    applyErrorPatch: (updater) => {
      state = updater(state);
    },
  });
  assert.equal(state.error, 'Checksum SHA-256 mismatch');
  assert.equal(state.errorCode, 'CHECKSUM_MISMATCH');

  state = { ...state, stage: 'downloaded', error: null, errorCode: null, statusCode: null };
  const instRes = await executeInstallAndRestartAction({
    isDesktop: true,
    updaterInstallAndRestart: async () => {
      throw new Error('NSIS elevation cancelled');
    },
    applyErrorPatch: (updater) => {
      state = updater(state);
    },
  });
  assert.equal(instRes.ok, false);
  assert.equal(state.stage, 'error');
  assert.equal(state.error, 'NSIS elevation cancelled');
  assert.equal(state.errorCode, 'INSTALL_FAILED');
});

test('extractElectronAutoUpdater resolves autoUpdater from both ESM named and Node CJS default interop exports', () => {
  const fakeUpdater = {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    allowDowngrade: false,
    allowPrerelease: false,
    setFeedURL: () => {},
    on: () => {},
    checkForUpdates: async () => null,
    downloadUpdate: async () => [],
    quitAndInstall: () => {},
  };

  // ESM named export
  assert.equal(extractElectronAutoUpdater({ autoUpdater: fakeUpdater }), fakeUpdater);
  // Node ESM interop shape for electron-updater ("type": "module" + CJS Object.defineProperty getter)
  assert.equal(extractElectronAutoUpdater({ default: { autoUpdater: fakeUpdater } }), fakeUpdater);
  // Lazy getter on default (matches electron-updater/out/main.js exactly)
  let getterHits = 0;
  const cjsDefaultWithGetter = {
    default: Object.defineProperty({}, 'autoUpdater', {
      enumerable: true,
      get() {
        getterHits += 1;
        return fakeUpdater;
      },
    }),
  };
  assert.equal(extractElectronAutoUpdater(cjsDefaultWithGetter), fakeUpdater);
  assert.equal(getterHits, 1);

  assert.equal(extractElectronAutoUpdater(null), null);
  assert.equal(extractElectronAutoUpdater({}), null);
  assert.equal(extractElectronAutoUpdater({ default: {} }), null);
});

