import type { UpdateChannel } from './types.js';
import {
  classifyReleaseChannel,
  compareSemver,
  parseSemver,
  QARTU_RELEASE_ASSETS,
  type GitHubReleaseDto,
} from './updaterUtils.js';

export type VersionBumpType = 'patch' | 'minor' | 'major';

export const QARTU_ALL_RELEASE_ASSETS = [
  QARTU_RELEASE_ASSETS.SETUP_EXE,
  QARTU_RELEASE_ASSETS.SETUP_BLOCKMAP,
  QARTU_RELEASE_ASSETS.PORTABLE_EXE,
  QARTU_RELEASE_ASSETS.LATEST_YML,
  QARTU_RELEASE_ASSETS.SHA256SUMS,
  'RELEASE_NOTES.md',
] as const;

export interface ParsedLatestYml {
  valid: boolean;
  version?: string;
  path?: string;
  sha512?: string;
  releaseDate?: string;
  files: Array<{ url: string; sha512?: string; size?: number }>;
  error?: string;
}

export interface NextVersionCalculationResult {
  version: string;
  tagName: string;
  isPrerelease: boolean;
  channel: UpdateChannel;
  latestPublishedStable: string | null;
  source: 'explicit_tag' | 'local_ahead' | 'first_release' | 'auto_bump';
  bumpType: VersionBumpType;
}

function unquoteYamlScalar(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Increments a semantic version cleanly using numeric components (never lexicographic math).
 * Always produces a clean stable X.Y.Z version.
 */
export function incrementSemver(rawVersion: string, bumpType: VersionBumpType = 'patch'): string {
  const parsed = parseSemver(rawVersion);
  if (!parsed.valid) {
    throw new Error(`Invalid semantic version: "${rawVersion}"`);
  }
  if (bumpType === 'major') {
    return `${parsed.major + 1}.0.0`;
  }
  if (bumpType === 'minor') {
    return `${parsed.major}.${parsed.minor + 1}.0`;
  }
  return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
}

/**
 * Normalizes a release bump selector value from CI inputs.
 * Defaults to 'patch' when omitted or empty.
 */
export function normalizeBumpType(raw?: string | null): VersionBumpType {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (clean === 'major' || clean === 'minor' || clean === 'patch') {
    return clean;
  }
  if (!clean) return 'patch';
  throw new Error(`Invalid version bump type "${raw}". Allowed values: patch, minor, major.`);
}

/**
 * Finds the highest valid published stable release version from GitHub Releases DTOs.
 */
export function findLatestPublishedStableVersion(releases: GitHubReleaseDto[]): string | null {
  let latest: string | null = null;
  for (const dto of releases) {
    if (!dto || dto.draft || dto.prerelease) continue;
    const tag = typeof dto.tag_name === 'string' ? dto.tag_name.trim() : '';
    const parsed = parseSemver(tag);
    if (!parsed.valid) continue;
    if (parsed.prerelease.length > 0) continue;
    if (classifyReleaseChannel(parsed.raw, false) !== 'stable') continue;
    if (!latest || compareSemver(parsed.raw, latest) > 0) {
      latest = parsed.raw;
    }
  }
  return latest;
}

/**
 * Checks whether a given tag or normalized version already exists as a published (non-draft) release.
 */
export function hasPublishedReleaseVersion(releases: GitHubReleaseDto[], versionOrTag: string): boolean {
  const target = parseSemver(versionOrTag);
  if (!target.valid) return false;
  return releases.some((dto) => {
    if (!dto || dto.draft) return false;
    const tag = typeof dto.tag_name === 'string' ? dto.tag_name.trim() : '';
    const parsed = parseSemver(tag);
    return parsed.valid && compareSemver(parsed.raw, target.raw) === 0;
  });
}

/**
 * Authoritative automatic SemVer calculation for QartuGame releases.
 *
 * Rules:
 * - Explicit tag pushes (`vX.Y.Z`) use the exact tag version and reject already-published tags.
 * - Automatic release runs inspect `Gogson25/QartuGame-Releases`:
 *   - No published stable releases yet -> use `localVersion`.
 *   - `localVersion` is strictly ahead of latest published stable (e.g. intentional minor/major or retry of unpublished version) -> reuse `localVersion` to avoid gaps.
 *   - Otherwise (including when source repo sync lagged behind public repo) -> bump `latestPublishedStable` by `bumpType` (default `patch`).
 */
export function calculateNextReleaseVersion(params: {
  localVersion: string;
  publishedReleases: GitHubReleaseDto[];
  bumpType?: VersionBumpType | string | null;
  explicitTag?: string | null;
}): NextVersionCalculationResult {
  const bumpType = normalizeBumpType(params.bumpType);
  const localParsed = parseSemver(params.localVersion);
  if (!localParsed.valid) {
    throw new Error(`package.json version "${params.localVersion}" is not a valid semantic version.`);
  }

  const latestPublishedStable = findLatestPublishedStableVersion(params.publishedReleases);

  if (params.explicitTag && params.explicitTag.trim().length > 0) {
    const rawTag = params.explicitTag.trim();
    if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(rawTag)) {
      throw new Error(`Release tag "${rawTag}" must match SemVer format vX.Y.Z.`);
    }
    const parsedTag = parseSemver(rawTag);
    if (!parsedTag.valid) {
      throw new Error(`Release tag "${rawTag}" is not a valid semantic version.`);
    }
    if (hasPublishedReleaseVersion(params.publishedReleases, parsedTag.raw)) {
      throw new Error(
        `Release ${rawTag} already exists as a published release. Never overwrite or delete published releases; choose a newer version.`,
      );
    }
    const channel = classifyReleaseChannel(parsedTag.raw, parsedTag.prerelease.length > 0);
    return {
      version: parsedTag.raw,
      tagName: rawTag,
      isPrerelease: parsedTag.prerelease.length > 0,
      channel,
      latestPublishedStable,
      source: 'explicit_tag',
      bumpType,
    };
  }

  if (!latestPublishedStable) {
    const channel = classifyReleaseChannel(localParsed.raw, localParsed.prerelease.length > 0);
    return {
      version: localParsed.raw,
      tagName: `v${localParsed.raw}`,
      isPrerelease: localParsed.prerelease.length > 0,
      channel,
      latestPublishedStable: null,
      source: 'first_release',
      bumpType,
    };
  }

  // If local version is strictly ahead of latest published stable AND user requested default patch,
  // reuse it (prevents unnecessary gaps on retries of unpublished releases or manual version bumps).
  if (bumpType === 'patch' && localParsed.prerelease.length === 0 && compareSemver(localParsed.raw, latestPublishedStable) > 0) {
    if (!hasPublishedReleaseVersion(params.publishedReleases, localParsed.raw)) {
      return {
        version: localParsed.raw,
        tagName: `v${localParsed.raw}`,
        isPrerelease: false,
        channel: 'stable',
        latestPublishedStable,
        source: 'local_ahead',
        bumpType,
      };
    }
  }

  const nextVersion = incrementSemver(latestPublishedStable, bumpType);
  if (hasPublishedReleaseVersion(params.publishedReleases, nextVersion)) {
    throw new Error(`Calculated next version v${nextVersion} already exists as a published release.`);
  }

  return {
    version: nextVersion,
    tagName: `v${nextVersion}`,
    isPrerelease: false,
    channel: 'stable',
    latestPublishedStable,
    source: 'auto_bump',
    bumpType,
  };
}

/**
 * Parses electron-builder's generated `latest.yml` metadata without external YAML dependencies.
 */
export function parseLatestYml(rawText: string): ParsedLatestYml {
  const normalized = String(rawText ?? '').replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return { valid: false, files: [], error: 'latest.yml is empty.' };
  }

  const lines = normalized.split('\n');
  let version: string | undefined;
  let topPath: string | undefined;
  let topSha512: string | undefined;
  let releaseDate: string | undefined;
  const files: Array<{ url: string; sha512?: string; size?: number }> = [];
  let inFilesSection = false;
  let currentFile: { url: string; sha512?: string; size?: number } | null = null;

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const isIndented = /^\s+/.test(line);

    if (!isIndented) {
      if (currentFile) {
        files.push(currentFile);
        currentFile = null;
      }
      inFilesSection = false;
      const sep = line.indexOf(':');
      if (sep < 0) continue;
      const key = line.slice(0, sep).trim();
      const val = unquoteYamlScalar(line.slice(sep + 1));

      if (key === 'version' && val) version = val;
      else if (key === 'path' && val) topPath = val;
      else if (key === 'sha512' && val) topSha512 = val;
      else if (key === 'releaseDate' && val) releaseDate = val;
      else if (key === 'files') inFilesSection = true;
      continue;
    }

    if (inFilesSection) {
      const trimmed = line.trim();
      if (trimmed.startsWith('-')) {
        if (currentFile) files.push(currentFile);
        currentFile = { url: '' };
        const rest = trimmed.slice(1).trim();
        const sep = rest.indexOf(':');
        if (sep > 0) {
          const k = rest.slice(0, sep).trim();
          const v = unquoteYamlScalar(rest.slice(sep + 1));
          if (k === 'url') currentFile.url = v;
          else if (k === 'sha512') currentFile.sha512 = v;
          else if (k === 'size') {
            const n = Number.parseInt(v, 10);
            if (Number.isFinite(n) && n > 0) currentFile.size = n;
          }
        }
      } else if (currentFile) {
        const sep = trimmed.indexOf(':');
        if (sep > 0) {
          const k = trimmed.slice(0, sep).trim();
          const v = unquoteYamlScalar(trimmed.slice(sep + 1));
          if (k === 'url') currentFile.url = v;
          else if (k === 'sha512') currentFile.sha512 = v;
          else if (k === 'size') {
            const n = Number.parseInt(v, 10);
            if (Number.isFinite(n) && n > 0) currentFile.size = n;
          }
        }
      }
    }
  }
  if (currentFile) files.push(currentFile);

  if (!version) {
    return { valid: false, path: topPath, sha512: topSha512, releaseDate, files, error: 'latest.yml is missing version field.' };
  }
  const parsedVer = parseSemver(version);
  if (!parsedVer.valid) {
    return { valid: false, version, path: topPath, sha512: topSha512, releaseDate, files, error: `latest.yml version "${version}" is not valid SemVer.` };
  }

  return {
    valid: true,
    version: parsedVer.raw,
    path: topPath,
    sha512: topSha512,
    releaseDate,
    files,
  };
}

/**
 * Validates `latest.yml` strictly against expected release version and installer filename.
 */
export function validateLatestYmlAgainstRelease(
  rawYml: string,
  expectedVersion: string,
  expectedInstallerName: string = QARTU_RELEASE_ASSETS.SETUP_EXE,
): { valid: boolean; parsed: ParsedLatestYml; error?: string } {
  const parsed = parseLatestYml(rawYml);
  if (!parsed.valid || !parsed.version) {
    return { valid: false, parsed, error: parsed.error || 'latest.yml could not be parsed.' };
  }

  const expectedParsed = parseSemver(expectedVersion);
  if (!expectedParsed.valid) {
    return { valid: false, parsed, error: `Expected version "${expectedVersion}" is not valid SemVer.` };
  }

  if (compareSemver(parsed.version, expectedParsed.raw) !== 0) {
    return {
      valid: false,
      parsed,
      error: `latest.yml version (${parsed.version}) does not match release version (${expectedParsed.raw}).`,
    };
  }

  const lowerInstaller = expectedInstallerName.toLowerCase();
  const pathMatches = (parsed.path || '').toLowerCase() === lowerInstaller;
  const fileEntry = parsed.files.find((f) => f.url.toLowerCase() === lowerInstaller);
  if (!pathMatches && !fileEntry) {
    return {
      valid: false,
      parsed,
      error: `latest.yml does not reference expected installer "${expectedInstallerName}".`,
    };
  }

  const sha512 = parsed.sha512 || fileEntry?.sha512 || '';
  if (!sha512 || sha512.length < 80 || !/^[A-Za-z0-9+/=]+$/.test(sha512)) {
    return {
      valid: false,
      parsed,
      error: 'latest.yml is missing a valid base64 sha512 integrity digest.',
    };
  }

  if (fileEntry && fileEntry.size !== undefined && fileEntry.size <= 0) {
    return {
      valid: false,
      parsed,
      error: `latest.yml reports invalid installer size (${fileEntry.size}).`,
    };
  }

  return { valid: true, parsed };
}
