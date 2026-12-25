#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  calculateNextReleaseVersion,
  normalizeBumpType,
  validateLatestYmlAgainstRelease,
} from '../src/shared/releaseVersioning.js';
import {
  QARTU_RELEASE_ASSETS,
  QARTUGAME_GITHUB_REPO_SLUG,
} from '../src/shared/updaterUtils.js';

const REQUIRED_PUBLIC_ASSETS = [
  QARTU_RELEASE_ASSETS.SETUP_EXE,
  QARTU_RELEASE_ASSETS.SETUP_BLOCKMAP,
  QARTU_RELEASE_ASSETS.PORTABLE_EXE,
  QARTU_RELEASE_ASSETS.LATEST_YML,
  QARTU_RELEASE_ASSETS.SHA256SUMS,
  'RELEASE_NOTES.md',
];

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args[key] = next;
      i += 1;
    } else {
      args[key] = 'true';
    }
  }
  return args;
}

function appendGithubOutput(entries) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  const lines = Object.entries(entries).map(([k, v]) => `${k}=${String(v ?? '')}`);
  fs.appendFileSync(outputPath, `${lines.join('\n')}\n`, 'utf-8');
}

function readJsonFile(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

function writeJsonFile(filePath, obj) {
  fs.writeFileSync(filePath, `${JSON.stringify(obj, null, 2)}\n`, 'utf-8');
}

export function syncVersionInRepoFiles(rootDir, newVersion) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(newVersion)) {
    throw new Error(`Invalid SemVer version for sync: "${newVersion}"`);
  }

  const pkgPath = path.join(rootDir, 'package.json');
  const lockPath = path.join(rootDir, 'package-lock.json');
  const updaterUtilsPath = path.join(rootDir, 'src', 'shared', 'updaterUtils.ts');

  if (!fs.existsSync(pkgPath)) throw new Error('Missing package.json');
  if (!fs.existsSync(lockPath)) throw new Error('Missing package-lock.json');

  const pkg = readJsonFile(pkgPath);
  const lock = readJsonFile(lockPath);

  const changedFiles = [];

  if (pkg.version !== newVersion) {
    pkg.version = newVersion;
    writeJsonFile(pkgPath, pkg);
    changedFiles.push('package.json');
  }

  let lockChanged = false;
  if (lock.version !== newVersion) {
    lock.version = newVersion;
    lockChanged = true;
  }
  if (lock.packages && lock.packages[''] && lock.packages[''].version !== newVersion) {
    lock.packages[''].version = newVersion;
    lockChanged = true;
  }
  if (lockChanged) {
    writeJsonFile(lockPath, lock);
    changedFiles.push('package-lock.json');
  }

  if (fs.existsSync(updaterUtilsPath)) {
    const raw = fs.readFileSync(updaterUtilsPath, 'utf-8');
    const updated = raw.replace(
      /export const QARTUGAME_FALLBACK_APP_VERSION = '[^']+';/,
      `export const QARTUGAME_FALLBACK_APP_VERSION = '${newVersion}';`,
    );
    if (updated !== raw) {
      fs.writeFileSync(updaterUtilsPath, updated, 'utf-8');
      changedFiles.push('src/shared/updaterUtils.ts');
    }
  }

  return changedFiles;
}

async function fetchAllReleasesForCi(repoSlug, token) {
  const collected = [];
  let url = `https://api.github.com/repos/${repoSlug}/releases?per_page=100`;
  let pages = 0;

  while (url && pages < 10) {
    pages += 1;
    const headers = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'QartuGame-Release-CLI',
    };
    if (token && token.trim()) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }

    const res = await fetch(url, { headers, cache: 'no-store' });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Failed to fetch releases from ${repoSlug}: HTTP ${res.status} ${body.slice(0, 200)}`);
    }
    const data = await res.json();
    if (!Array.isArray(data)) {
      throw new Error(`Unexpected response from ${repoSlug} releases API (expected JSON array).`);
    }
    collected.push(...data);

    const link = res.headers.get('link') || '';
    const nextMatch = /<([^>]+)>\s*;\s*rel="next"/i.exec(link);
    url = nextMatch ? nextMatch[1] : '';
  }

  return collected;
}

async function runCalculate(args) {
  const rootDir = path.resolve(args['root'] || process.cwd());
  const repoSlug = args['repo'] || QARTUGAME_GITHUB_REPO_SLUG;
  const bumpType = normalizeBumpType(args['bump'] || 'patch');
  const explicitTag = args['tag'] || '';
  const shouldPublish = String(args['publish'] ?? 'true').toLowerCase() !== 'false';
  const token = process.env.QARTUGAME_RELEASES_TOKEN || '';

  const pkg = readJsonFile(path.join(rootDir, 'package.json'));
  const localVersion = String(pkg.version || '').trim();

  if (!shouldPublish) {
    const out = {
      version: localVersion,
      tag_name: `v${localVersion}`,
      should_publish: 'false',
      is_prerelease: String(localVersion.includes('-')),
      public_repo: repoSlug,
      public_head_sha: '',
      latest_published_stable: '',
      version_source: 'ci_only',
    };
    appendGithubOutput(out);
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  if (!token.trim()) {
    throw new Error(`QARTUGAME_RELEASES_TOKEN secret is required to publish releases to ${repoSlug}.`);
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token.trim()}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'QartuGame-Release-CLI',
  };

  const repoRes = await fetch(`https://api.github.com/repos/${repoSlug}`, { headers, cache: 'no-store' });
  if (!repoRes.ok) {
    throw new Error(`Cannot access public release repository ${repoSlug} (HTTP ${repoRes.status}).`);
  }
  const repoInfo = await repoRes.json();
  const defaultBranch = repoInfo.default_branch || 'main';

  const branchRes = await fetch(`https://api.github.com/repos/${repoSlug}/git/ref/heads/${defaultBranch}`, {
    headers,
    cache: 'no-store',
  });
  if (!branchRes.ok) {
    throw new Error(`Cannot resolve ${repoSlug}:${defaultBranch} HEAD SHA (HTTP ${branchRes.status}).`);
  }
  const branchInfo = await branchRes.json();
  const headSha = String(branchInfo?.object?.sha || '').trim();
  if (!headSha) {
    throw new Error(`Resolved empty HEAD SHA for ${repoSlug}:${defaultBranch}.`);
  }

  const releases = await fetchAllReleasesForCi(repoSlug, token);
  let calc = calculateNextReleaseVersion({
    localVersion,
    publishedReleases: releases,
    bumpType,
    explicitTag: explicitTag || null,
  });

  // Never overwrite or delete an existing tag on the public repository.
  // For explicit tag pushes, fail immediately. For automatic runs, safely skip orphaned tags
  // left behind by an interrupted upload so future pushes to main never get stuck.
  let tagAdvances = 0;
  const seenReleases = [...releases];
  while (tagAdvances < 20) {
    const tagCheck = await fetch(`https://api.github.com/repos/${repoSlug}/git/ref/tags/${calc.tagName}`, {
      headers,
      cache: 'no-store',
    });
    if (tagCheck.status === 404) {
      break;
    }
    if (tagCheck.status !== 200) {
      throw new Error(`Unexpected status while checking tag ${calc.tagName} in ${repoSlug}: HTTP ${tagCheck.status}.`);
    }
    if (calc.source === 'explicit_tag') {
      throw new Error(
        `Git tag ${calc.tagName} already exists in ${repoSlug}. Refusing to overwrite or delete existing tags.`,
      );
    }
    tagAdvances += 1;
    seenReleases.push({ tag_name: calc.tagName, draft: false, prerelease: false });
    const bumped = calculateNextReleaseVersion({
      localVersion: calc.version,
      publishedReleases: seenReleases,
      bumpType: 'patch',
      explicitTag: null,
    });
    console.warn(`Tag ${calc.tagName} already exists in ${repoSlug} without a published release; advancing automatically to ${bumped.tagName}.`);
    calc = bumped;
  }
  if (tagAdvances >= 20) {
    throw new Error(`Too many consecutive existing tags found in ${repoSlug} while calculating automatic release version.`);
  }

  const out = {
    version: calc.version,
    tag_name: calc.tagName,
    should_publish: 'true',
    is_prerelease: String(calc.isPrerelease),
    public_repo: repoSlug,
    public_head_sha: headSha,
    latest_published_stable: calc.latestPublishedStable || '',
    version_source: calc.source,
  };
  appendGithubOutput(out);
  console.log(JSON.stringify(out, null, 2));
}

function runSync(args) {
  const rootDir = path.resolve(args['root'] || process.cwd());
  const version = String(args['version'] || '').trim();
  if (!version) throw new Error('Missing --version for sync mode.');
  const changed = syncVersionInRepoFiles(rootDir, version);
  console.log(JSON.stringify({ ok: true, version, changedFiles: changed }, null, 2));
}

function runVerifyLatestYml(args) {
  const filePath = path.resolve(args['file'] || 'release/latest.yml');
  const expectedVersion = String(args['version'] || '').trim();
  const expectedInstaller = String(args['installer'] || QARTU_RELEASE_ASSETS.SETUP_EXE).trim();
  if (!fs.existsSync(filePath)) throw new Error(`Missing latest.yml file: ${filePath}`);
  const raw = fs.readFileSync(filePath, 'utf-8');
  const res = validateLatestYmlAgainstRelease(raw, expectedVersion, expectedInstaller);
  if (!res.valid) {
    throw new Error(`latest.yml validation failed: ${res.error}`);
  }
  console.log(JSON.stringify({ ok: true, version: res.parsed.version, path: res.parsed.path }, null, 2));
}

async function runVerifyPublishedRelease(args) {
  const repoSlug = args['repo'] || QARTUGAME_GITHUB_REPO_SLUG;
  const tag = String(args['tag'] || '').trim();
  const expectedVersion = String(args['version'] || tag.replace(/^v/i, '')).trim();
  if (!tag || !expectedVersion) {
    throw new Error('Missing --tag and/or --version for verify-published-release.');
  }

  const token = (process.env.QARTUGAME_RELEASES_TOKEN || '').trim();
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'QartuGame-Release-CLI',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  let release = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const res = await fetch(`https://api.github.com/repos/${repoSlug}/releases/tags/${encodeURIComponent(tag)}`, {
      headers,
      cache: 'no-store',
    });
    if (res.ok) {
      const candidate = await res.json();
      if (candidate && !candidate.draft) {
        release = candidate;
        break;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }

  if (!release || release.draft) {
    throw new Error(`Public release verification failed: ${tag} is missing or still a draft in ${repoSlug}.`);
  }

  const assets = Array.isArray(release.assets) ? release.assets : [];
  for (const name of REQUIRED_PUBLIC_ASSETS) {
    const match = assets.find((a) => a.name === name);
    if (!match) {
      throw new Error(`Published release ${tag} in ${repoSlug} is missing required asset "${name}".`);
    }
    if (match.state !== 'uploaded' || Number(match.size || 0) <= 0) {
      throw new Error(`Published asset "${name}" is invalid (state=${match.state}, size=${match.size}).`);
    }
  }

  // Verify published latest.yml is publicly downloadable and matches the release tag version
  const latestAsset = assets.find((a) => a.name === QARTU_RELEASE_ASSETS.LATEST_YML);
  const ymlRes = await fetch(latestAsset.browser_download_url, {
    headers: { 'User-Agent': 'QartuGame-Release-CLI' },
    cache: 'no-store',
  });
  if (!ymlRes.ok) {
    throw new Error(`Published latest.yml could not be downloaded publicly (HTTP ${ymlRes.status}).`);
  }
  const ymlCheck = validateLatestYmlAgainstRelease(await ymlRes.text(), expectedVersion, QARTU_RELEASE_ASSETS.SETUP_EXE);
  if (!ymlCheck.valid) {
    throw new Error(`Published latest.yml validation failed: ${ymlCheck.error}`);
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        repo: repoSlug,
        tag,
        version: expectedVersion,
        releaseName: release.name,
        verifiedAssets: REQUIRED_PUBLIC_ASSETS,
        latestYmlVersion: ymlCheck.parsed.version,
      },
      null,
      2,
    ),
  );
}

const isDirectExecution =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const args = parseArgs(process.argv.slice(2));
  const mode = String(args['mode'] || '').trim();
  const run = async () => {
    if (mode === 'calculate') await runCalculate(args);
    else if (mode === 'sync') runSync(args);
    else if (mode === 'verify-latest-yml') runVerifyLatestYml(args);
    else if (mode === 'verify-published-release') await runVerifyPublishedRelease(args);
    else {
      throw new Error('Usage: release-version.mjs --mode <calculate|sync|verify-latest-yml|verify-published-release>');
    }
  };
  run().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
