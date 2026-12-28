import type {
  UpdateChannel,
  UpdateErrorCode,
  UpdateReleaseAsset,
  UpdateReleaseMetadata,
  UpdaterState,
} from './types.js';

export const QARTUGAME_GITHUB_OWNER = 'Gogson25';
export const QARTUGAME_GITHUB_REPO = 'QartuGame-Releases';
export const QARTUGAME_GITHUB_REPO_SLUG = `${QARTUGAME_GITHUB_OWNER}/${QARTUGAME_GITHUB_REPO}`;
export const QARTUGAME_RELEASES_API_URL = `https://api.github.com/repos/${QARTUGAME_GITHUB_REPO_SLUG}/releases?per_page=100`;
export const QARTUGAME_RELEASES_HTML_URL = `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases`;
export const QARTUGAME_FALLBACK_APP_VERSION = '1.0.16';

export const QARTU_RELEASE_ASSETS = {
  SETUP_EXE: 'QartuGame-Setup.exe',
  SETUP_BLOCKMAP: 'QartuGame-Setup.exe.blockmap',
  PORTABLE_EXE: 'QartuGame-Portable.exe',
  LATEST_YML: 'latest.yml',
  SHA256SUMS: 'SHA256SUMS.txt',
} as const;

const ALLOWED_UPDATE_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

export interface ParsedSemver {
  valid: boolean;
  raw: string;
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
  build?: string;
  channel: UpdateChannel;
}

export interface GitHubReleaseAssetDto {
  name?: string;
  browser_download_url?: string;
  size?: number;
  digest?: string | null;
}

export interface GitHubReleaseDto {
  tag_name?: string;
  name?: string;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  html_url?: string;
  assets?: GitHubReleaseAssetDto[];
}

export class UpdateDiscoveryError extends Error {
  code: UpdateErrorCode;
  httpStatus?: number;
  messageKa: string;

  constructor(code: UpdateErrorCode, messageEn: string, messageKa: string, httpStatus?: number) {
    super(messageEn);
    this.name = 'UpdateDiscoveryError';
    this.code = code;
    this.messageKa = messageKa;
    this.httpStatus = httpStatus;
  }
}

export function classifyReleaseChannel(rawVersion: string, isPrereleaseFlag?: boolean): UpdateChannel {
  const lower = String(rawVersion || '').toLowerCase();
  if (/(^|[._-])(dev|alpha|nightly|canary|snapshot)([._-]|$|\d)/.test(lower)) {
    return 'dev';
  }
  if (/(^|[._-])(beta|rc|pre|preview)([._-]|$|\d)/.test(lower) || isPrereleaseFlag) {
    return 'beta';
  }
  return 'stable';
}

export function parseSemver(raw: string): ParsedSemver {
  const input = String(raw || '').trim();
  const normalized = input.replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/.exec(normalized);
  if (!match) {
    return {
      valid: false,
      raw: input,
      major: 0,
      minor: 0,
      patch: 0,
      prerelease: [],
      channel: 'dev',
    };
  }
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3], 10);
  const prerelease = match[4] ? match[4].split('.').filter(Boolean) : [];
  const build = match[5] || undefined;
  return {
    valid: true,
    raw: normalized,
    major,
    minor,
    patch,
    prerelease,
    build,
    channel: classifyReleaseChannel(normalized, false),
  };
}

/**
 * SemVer 2.0 comparison: returns -1 if a < b, 0 if equal, 1 if a > b.
 * Invalid versions sort below valid ones.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa.valid && !pb.valid) return 0;
  if (!pa.valid) return -1;
  if (!pb.valid) return 1;

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  // Release without prerelease is higher than prerelease of same core version
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;

  const maxLen = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < maxLen; i += 1) {
    const idA = pa.prerelease[i];
    const idB = pb.prerelease[i];
    if (idA === undefined) return -1;
    if (idB === undefined) return 1;
    if (idA === idB) continue;

    const numA = /^\d+$/.test(idA);
    const numB = /^\d+$/.test(idB);
    if (numA && numB) {
      const nA = Number.parseInt(idA, 10);
      const nB = Number.parseInt(idB, 10);
      return nA < nB ? -1 : 1;
    }
    if (numA && !numB) return -1;
    if (!numA && numB) return 1;
    return idA < idB ? -1 : 1;
  }
  return 0;
}

/**
 * Stable users only receive stable updates.
 * Beta users receive stable + beta updates.
 * Dev users receive stable + beta + dev updates.
 */
export function isChannelAllowed(candidate: UpdateChannel, selected: UpdateChannel): boolean {
  if (selected === 'dev') return true;
  if (selected === 'beta') return candidate === 'stable' || candidate === 'beta';
  return candidate === 'stable';
}

export function isUpdateEligible(
  currentVersion: string,
  candidateVersion: string,
  selectedChannel: UpdateChannel,
  candidateIsPrereleaseFlag?: boolean,
): boolean {
  const parsed = parseSemver(candidateVersion);
  if (!parsed.valid) return false;
  const candidateChannel = classifyReleaseChannel(parsed.raw, candidateIsPrereleaseFlag);
  if (!isChannelAllowed(candidateChannel, selectedChannel)) return false;
  return compareSemver(candidateVersion, currentVersion) > 0;
}

export function isSafeUpdateUrl(rawUrl: string | undefined): rawUrl is string {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_UPDATE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function normalizeReleaseSha256(digest: string | null | undefined): string | undefined {
  if (!digest || typeof digest !== 'string') return undefined;
  const match = /^(?:sha256:)?([a-fA-F0-9]{64})$/.exec(digest.trim());
  return match ? match[1].toLowerCase() : undefined;
}

export function parseSha256SumsText(raw: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const line of String(raw || '').split(/\r?\n/)) {
    const match = /^([a-fA-F0-9]{64})\s+[* ]?([^\s]+)$/.exec(line.trim());
    if (match) {
      map[match[2].toLowerCase()] = match[1].toLowerCase();
    }
  }
  return map;
}

/**
 * Strips raw HTML tags and unsafe scripts from release notes so they render
 * cleanly as readable plain text without dangerouslySetInnerHTML.
 */
export function sanitizeReleaseNotes(raw: string | null | undefined): string {
  if (!raw) return '';
  return String(raw)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, 8000);
}

export interface ReleaseValidationResult {
  valid: boolean;
  metadata?: UpdateReleaseMetadata;
  reason?: string;
}

export function parseGitHubReleaseToMetadata(dto: GitHubReleaseDto): ReleaseValidationResult {
  if (!dto || dto.draft) {
    return { valid: false, reason: 'Release is a draft and not ready for distribution.' };
  }
  const tagName = typeof dto.tag_name === 'string' ? dto.tag_name.trim() : '';
  const parsedVer = parseSemver(tagName);
  if (!parsedVer.valid) {
    return { valid: false, reason: `Release tag "${tagName || 'empty'}" is not a valid semantic version.` };
  }

  const channel = classifyReleaseChannel(parsedVer.raw, Boolean(dto.prerelease));
  const assets = Array.isArray(dto.assets) ? dto.assets : [];

  let nsisAsset: UpdateReleaseAsset | undefined;
  let portableAsset: UpdateReleaseAsset | undefined;
  let latestYmlAsset: UpdateReleaseAsset | undefined;
  let checksumsAsset: UpdateReleaseAsset | undefined;
  let blockmapPresent = false;

  for (const a of assets) {
    const name = typeof a.name === 'string' ? a.name.trim() : '';
    const lower = name.toLowerCase();
    const url = typeof a.browser_download_url === 'string' ? a.browser_download_url : '';
    if (!name || !isSafeUpdateUrl(url)) continue;

    const sizeBytes = typeof a.size === 'number' && Number.isFinite(a.size) ? Math.max(0, a.size) : 0;
    if (sizeBytes <= 0) continue;
    const sha256 = normalizeReleaseSha256(a.digest);

    if (
      lower === 'latest.yml' ||
      (channel === 'beta' && lower === 'beta.yml') ||
      (channel === 'dev' && lower === 'alpha.yml')
    ) {
      latestYmlAsset = { name, url, sizeBytes, sha256 };
    } else if (
      lower === QARTU_RELEASE_ASSETS.SETUP_BLOCKMAP.toLowerCase() ||
      (lower.endsWith('.blockmap') && lower.includes('setup'))
    ) {
      blockmapPresent = true;
    } else if (lower === QARTU_RELEASE_ASSETS.SHA256SUMS.toLowerCase() || lower === 'checksums.txt') {
      checksumsAsset = { name, url, sizeBytes, sha256 };
    } else if (
      lower === QARTU_RELEASE_ASSETS.PORTABLE_EXE.toLowerCase() ||
      (lower.endsWith('.exe') && lower.includes('portable'))
    ) {
      portableAsset = { name, url, sizeBytes, sha256 };
    } else if (
      lower === QARTU_RELEASE_ASSETS.SETUP_EXE.toLowerCase() ||
      (lower.endsWith('.exe') && lower.includes('setup'))
    ) {
      nsisAsset = { name, url, sizeBytes, sha256 };
    }
  }

  const missingNsisAssets: string[] = [];
  if (!nsisAsset) missingNsisAssets.push(QARTU_RELEASE_ASSETS.SETUP_EXE);
  if (!blockmapPresent) missingNsisAssets.push(QARTU_RELEASE_ASSETS.SETUP_BLOCKMAP);
  if (!latestYmlAsset) missingNsisAssets.push(QARTU_RELEASE_ASSETS.LATEST_YML);

  const missingPortableAssets: string[] = [];
  if (!portableAsset) missingPortableAssets.push(QARTU_RELEASE_ASSETS.PORTABLE_EXE);

  const nsisAutoUpdateComplete = missingNsisAssets.length === 0;
  const releaseUrl = isSafeUpdateUrl(dto.html_url) ? dto.html_url : undefined;

  const metadata: UpdateReleaseMetadata = {
    version: parsedVer.raw,
    tagName,
    title: typeof dto.name === 'string' && dto.name.trim() ? dto.name.trim() : `QartuGame v${parsedVer.raw}`,
    channel,
    publishedAt: typeof dto.published_at === 'string' ? dto.published_at : undefined,
    releaseNotes: sanitizeReleaseNotes(dto.body),
    releaseUrl,
    nsisAsset,
    portableAsset,
    checksumsUrl: checksumsAsset?.url,
    latestYmlUrl: latestYmlAsset?.url,
    latestYmlAssetName: latestYmlAsset?.name,
    latestYmlPresent: Boolean(latestYmlAsset),
    blockmapPresent,
    checksumsPresent: Boolean(checksumsAsset),
    missingNsisAssets,
    missingPortableAssets,
    nsisAutoUpdateComplete,
  };

  if (!nsisAsset && !portableAsset) {
    return {
      valid: false,
      metadata,
      reason: 'Release contains no verified Windows executable assets.',
    };
  }

  return {
    valid: true,
    metadata,
  };
}

export function selectBestReleaseForChannel(
  releases: GitHubReleaseDto[],
  currentVersion: string,
  selectedChannel: UpdateChannel,
  edition: 'nsis' | 'portable' | 'dev' | 'browser' = 'nsis',
): {
  best: UpdateReleaseMetadata | null;
  latestCheckedCandidate: UpdateReleaseMetadata | null;
  incompleteNewerCandidate: UpdateReleaseMetadata | null;
  rejectedCount: number;
  invalidMetadataCount: number;
} {
  let latestCheckedCandidate: UpdateReleaseMetadata | null = null;
  let incompleteNewerCandidate: UpdateReleaseMetadata | null = null;
  let best: UpdateReleaseMetadata | null = null;
  let rejectedCount = 0;
  let invalidMetadataCount = 0;

  for (const dto of releases) {
    if (!dto || dto.draft) {
      rejectedCount += 1;
      continue;
    }

    const parsed = parseGitHubReleaseToMetadata(dto);
    const meta = parsed.metadata;

    if (!meta) {
      rejectedCount += 1;
      invalidMetadataCount += 1;
      continue;
    }

    if (!isChannelAllowed(meta.channel, selectedChannel)) {
      continue;
    }

    if (!parsed.valid) {
      rejectedCount += 1;
      if (compareSemver(meta.version, currentVersion) > 0) {
        if (!incompleteNewerCandidate || compareSemver(meta.version, incompleteNewerCandidate.version) > 0) {
          incompleteNewerCandidate = meta;
        }
      }
      continue;
    }

    // Track highest valid channel-matching release even if equal/older so UI can show "latest available"
    if (!latestCheckedCandidate || compareSemver(meta.version, latestCheckedCandidate.version) > 0) {
      latestCheckedCandidate = meta;
    }

    const editionComplete =
      edition === 'nsis'
        ? meta.nsisAutoUpdateComplete
        : edition === 'portable'
          ? Boolean(meta.portableAsset)
          : edition === 'browser'
            ? Boolean(meta.nsisAsset || meta.portableAsset)
            : meta.nsisAutoUpdateComplete;

    if (!editionComplete) {
      rejectedCount += 1;
      if (compareSemver(meta.version, currentVersion) > 0) {
        if (!incompleteNewerCandidate || compareSemver(meta.version, incompleteNewerCandidate.version) > 0) {
          incompleteNewerCandidate = meta;
        }
      }
      continue;
    }

    if (compareSemver(meta.version, currentVersion) > 0) {
      if (!best || compareSemver(meta.version, best.version) > 0) {
        best = meta;
      }
    }
  }

  return { best, latestCheckedCandidate, incompleteNewerCandidate, rejectedCount, invalidMetadataCount };
}

function parseNextLinkHeader(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="next"/i.exec(part.trim());
    if (match && isSafeUpdateUrl(match[1])) {
      try {
        const u = new URL(match[1]);
        if (u.hostname.toLowerCase() === 'api.github.com') {
          return u.toString();
        }
      } catch {
        // ignore invalid URL
      }
    }
  }
  return null;
}

export async function fetchGitHubReleasesWithDiagnostics(options?: {
  fetchFn?: typeof fetch;
  userAgent?: string;
  apiUrl?: string;
  timeoutMs?: number;
  maxPages?: number;
}): Promise<GitHubReleaseDto[]> {
  const fetchFn = options?.fetchFn ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 12000;
  const maxPages = Math.max(1, Math.min(10, options?.maxPages ?? 5));
  const collected: GitHubReleaseDto[] = [];
  let nextUrl: string | null = options?.apiUrl ?? QARTUGAME_RELEASES_API_URL;
  let pageCount = 0;

  while (nextUrl && pageCount < maxPages) {
    if (!isSafeUpdateUrl(nextUrl)) {
      throw new UpdateDiscoveryError(
        'INVALID_RELEASE_METADATA',
        'Blocked untrusted GitHub Releases pagination URL.',
        'დაბლოკილია არასანდო GitHub Releases მისამართი.',
      );
    }

    pageCount += 1;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    let res: Response;
    const isBrowserRuntime = typeof window !== 'undefined' && typeof window.document !== 'undefined';
    try {
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      };
      if (!isBrowserRuntime) {
        headers['Cache-Control'] = 'no-cache';
        headers['Pragma'] = 'no-cache';
        if (options?.userAgent) headers['User-Agent'] = options.userAgent;
      }
      res = await fetchFn(nextUrl, {
        headers,
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timeout);
      const isAbort = err instanceof Error && err.name === 'AbortError';
      if (isAbort) {
        throw new UpdateDiscoveryError(
          'UPDATE_TIMEOUT',
          'Update check timed out while contacting GitHub Releases.',
          'GitHub Releases-თან დაკავშირების დრო ამოიწურა.',
        );
      }
      throw new UpdateDiscoveryError(
        'UPDATE_NETWORK_ERROR',
        err instanceof Error && err.message ? err.message : 'Unable to reach GitHub Releases.',
        'GitHub Releases-თან კავშირი ვერ დამყარდა. შეამოწმეთ ინტერნეტი.',
      );
    } finally {
      clearTimeout(timeout);
    }

    if (res.url && !isSafeUpdateUrl(res.url)) {
      throw new UpdateDiscoveryError(
        'UPDATE_ACCESS_DENIED',
        'Redirected to an untrusted host while checking GitHub Releases.',
        'განახლების შემოწმებისას გადამისამართდა არასანდო სერვერზე.',
      );
    }

    if (res.status === 404) {
      throw new UpdateDiscoveryError(
        'UPDATE_SOURCE_NOT_FOUND',
        `Official release repository (${QARTUGAME_GITHUB_REPO_SLUG}) was not found or is inaccessible (HTTP 404).`,
        `ოფიციალური რელიზების რეპოზიტორი (${QARTUGAME_GITHUB_REPO_SLUG}) ვერ მოიძებნა ან მიუწვდომელია (HTTP 404).`,
        404,
      );
    }

    if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
      const resetUnix = Number(res.headers.get('x-ratelimit-reset') || '0');
      const resetHint =
        Number.isFinite(resetUnix) && resetUnix > 0
          ? ` Retry after ${new Date(resetUnix * 1000).toLocaleTimeString('en-US', { timeStyle: 'short' })}.`
          : '';
      throw new UpdateDiscoveryError(
        'UPDATE_RATE_LIMITED',
        `GitHub API rate limit exceeded (HTTP ${res.status}).${resetHint}`,
        `GitHub API-ის მოთხოვნების ლიმიტი ამოიწურა (HTTP ${res.status}). სცადეთ მოგვიანებით.`,
        res.status,
      );
    }

    if (res.status === 401 || res.status === 403) {
      let bodyText = '';
      try {
        bodyText = await res.text();
      } catch {
        // ignore body read error
      }
      if (/rate\s*limit/i.test(bodyText)) {
        throw new UpdateDiscoveryError(
          'UPDATE_RATE_LIMITED',
          `GitHub API rate limit exceeded (HTTP ${res.status}).`,
          `GitHub API-ის მოთხოვნების ლიმიტი ამოიწურა (HTTP ${res.status}).`,
          res.status,
        );
      }
      throw new UpdateDiscoveryError(
        'UPDATE_ACCESS_DENIED',
        `Access to GitHub Releases was denied (HTTP ${res.status}).`,
        `GitHub Releases-ზე წვდომა უარყოფილია (HTTP ${res.status}).`,
        res.status,
      );
    }

    if (res.status >= 500) {
      throw new UpdateDiscoveryError(
        'UPDATE_SOURCE_UNAVAILABLE',
        `GitHub Releases is temporarily unavailable (HTTP ${res.status}).`,
        `GitHub Releases დროებით მიუწვდომელია (HTTP ${res.status}).`,
        res.status,
      );
    }

    if (!res.ok) {
      throw new UpdateDiscoveryError(
        'UPDATE_SOURCE_UNAVAILABLE',
        `GitHub Releases returned unexpected HTTP ${res.status}.`,
        `GitHub Releases-მა დააბრუნა შეცდომა HTTP ${res.status}.`,
        res.status,
      );
    }

    let data: unknown;
    try {
      data = await res.json();
    } catch {
      throw new UpdateDiscoveryError(
        'INVALID_RELEASE_METADATA',
        'GitHub Releases returned invalid JSON metadata.',
        'GitHub Releases-მა დააბრუნა დაზიანებული JSON მეტამონაცემები.',
        res.status,
      );
    }

    if (!Array.isArray(data)) {
      throw new UpdateDiscoveryError(
        'INVALID_RELEASE_METADATA',
        'Unexpected GitHub Releases response format (expected release array).',
        'GitHub Releases-ის პასუხის ფორმატი არასწორია.',
        res.status,
      );
    }

    collected.push(...(data as GitHubReleaseDto[]));
    nextUrl = parseNextLinkHeader(res.headers.get('link'));
  }

  return collected;
}

/**
 * Fetches and validates `latest.yml` directly from GitHub Releases to catch missing files,
 * corrupt YAML, missing sha512 digests, or release-tag/metadata version mismatches.
 */
export async function fetchAndValidateLatestYml(params: {
  latestYmlUrl: string | undefined;
  expectedVersion: string;
  expectedInstallerName?: string;
  fetchFn?: typeof fetch;
  userAgent?: string;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  version?: string;
  path?: string;
  errorCode?: UpdateErrorCode;
  errorEn?: string;
  errorKa?: string;
}> {
  if (!params.latestYmlUrl || !isSafeUpdateUrl(params.latestYmlUrl)) {
    return {
      ok: false,
      errorCode: 'MISSING_UPDATE_ASSETS',
      errorEn: 'Release is missing a valid latest.yml metadata asset URL.',
      errorKa: 'რელიზს აკლია latest.yml მეტამონაცემების მისამართი.',
    };
  }

  const fetchFn = params.fetchFn ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), params.timeoutMs ?? 12000);
  try {
    const headers: Record<string, string> = {};
    if (typeof window === 'undefined' && params.userAgent) {
      headers['User-Agent'] = params.userAgent;
      headers['Cache-Control'] = 'no-cache';
    }
    const res = await fetchFn(params.latestYmlUrl, {
      headers,
      cache: 'no-store',
      signal: controller.signal,
    });
    if (res.url && !isSafeUpdateUrl(res.url)) {
      return {
        ok: false,
        errorCode: 'UPDATE_ACCESS_DENIED',
        errorEn: 'latest.yml redirected to an untrusted host.',
        errorKa: 'latest.yml გადამისამართდა არასანდო სერვერზე.',
      };
    }
    if (res.status === 404) {
      return {
        ok: false,
        errorCode: 'MISSING_UPDATE_ASSETS',
        errorEn: `latest.yml was not found for release v${params.expectedVersion} (HTTP 404).`,
        errorKa: `ვერსიისთვის v${params.expectedVersion} latest.yml ვერ მოიძებნა (HTTP 404).`,
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        errorCode: 'UPDATE_SOURCE_UNAVAILABLE',
        errorEn: `Failed to download latest.yml metadata (HTTP ${res.status}).`,
        errorKa: `latest.yml მეტამონაცემების ჩატვირთვა ვერ მოხერხდა (HTTP ${res.status}).`,
      };
    }

    const rawText = await res.text();
    const { validateLatestYmlAgainstRelease } = await import('./releaseVersioning.js');
    const check = validateLatestYmlAgainstRelease(
      rawText,
      params.expectedVersion,
      params.expectedInstallerName ?? QARTU_RELEASE_ASSETS.SETUP_EXE,
    );
    if (!check.valid) {
      return {
        ok: false,
        version: check.parsed.version,
        path: check.parsed.path,
        errorCode: 'INVALID_RELEASE_METADATA',
        errorEn: check.error || 'latest.yml metadata validation failed.',
        errorKa: `latest.yml ვალიდაცია ჩავარდა: ${check.error || 'მეტამონაცემები არ ემთხვევა რელიზს.'}`,
      };
    }

    return {
      ok: true,
      version: check.parsed.version,
      path: check.parsed.path,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      errorCode: isAbort ? 'UPDATE_TIMEOUT' : 'UPDATE_NETWORK_ERROR',
      errorEn: isAbort
        ? 'Timed out while retrieving latest.yml metadata.'
        : err instanceof Error
          ? err.message
          : 'Unable to retrieve latest.yml metadata.',
      errorKa: isAbort
        ? 'latest.yml მეტამონაცემების ჩამოტვირთვის დრო ამოიწურა.'
        : 'latest.yml მეტამონაცემების ჩატვირთვა ვერ მოხერხდა.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function formatMissingAssetsLabel(
  meta: UpdateReleaseMetadata,
  edition: 'nsis' | 'portable' | 'dev' | 'browser',
): string {
  const missing =
    edition === 'portable'
      ? meta.missingPortableAssets ?? []
      : edition === 'nsis' || edition === 'dev'
        ? meta.missingNsisAssets ?? []
        : [...(meta.missingNsisAssets ?? []), ...(meta.missingPortableAssets ?? [])];
  return missing.length > 0 ? missing.join(', ') : QARTU_RELEASE_ASSETS.SETUP_EXE;
}

export function formatUpdateBytes(bytes: number | undefined | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatUpdateSpeed(bytesPerSecond: number | undefined | null): string {
  if (!bytesPerSecond || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '—';
  return `${formatUpdateBytes(bytesPerSecond)}/s`;
}

export function isValidPeExecutableHeader(bytes: Uint8Array): boolean {
  // Valid Windows PE/EXE always begins with MZ (0x4D 0x5A) and is larger than minimal DOS stub
  return bytes.byteLength >= 64 && bytes[0] === 0x4d && bytes[1] === 0x5a;
}

export function getDefaultUpdateSettings() {
  return {
    channel: 'stable' as UpdateChannel,
    autoCheckOnStartup: true,
    autoDownload: true,
    periodicCheckHours: 4,
  };
}

export async function executeDownloadUpdateAction(opts: {
  isDesktop: boolean;
  updaterDownload?: () => Promise<{ ok: boolean; error?: string }>;
  applyErrorPatch: (updater: (prev: UpdaterState) => UpdaterState) => void;
}): Promise<{ ok: boolean; error?: string }> {
  if (!opts.isDesktop || !opts.updaterDownload) {
    const error = 'Automatic update download is only available in the desktop app.';
    opts.applyErrorPatch((prev) =>
      prev.stage === 'error' && prev.error
        ? prev
        : {
            ...prev,
            stage: 'error',
            error,
            errorCode: 'UPDATER_ERROR',
            statusCode: 'UPDATER_ERROR',
          },
    );
    return { ok: false, error };
  }

  try {
    const res = await opts.updaterDownload();
    if (!res?.ok) {
      const error = res?.error || 'Update download could not be started.';
      opts.applyErrorPatch((prev) =>
        prev.stage === 'error' && prev.error
          ? prev
          : {
              ...prev,
              stage: 'error',
              error,
              errorCode: 'DOWNLOAD_FAILED',
              statusCode: 'DOWNLOAD_FAILED',
            },
      );
      return { ok: false, error };
    }
    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Update download failed.';
    opts.applyErrorPatch((prev) =>
      prev.stage === 'error' && prev.error
        ? prev
        : {
            ...prev,
            stage: 'error',
            error,
            errorCode: 'DOWNLOAD_FAILED',
            statusCode: 'DOWNLOAD_FAILED',
          },
    );
    return { ok: false, error };
  }
}

export async function executeInstallAndRestartAction(opts: {
  isDesktop: boolean;
  updaterInstallAndRestart?: () => Promise<{ ok: boolean; error?: string }>;
  applyErrorPatch: (updater: (prev: UpdaterState) => UpdaterState) => void;
}): Promise<{ ok: boolean; error?: string }> {
  if (!opts.isDesktop || !opts.updaterInstallAndRestart) {
    const error = 'Automatic installation is only available in the desktop app.';
    opts.applyErrorPatch((prev) =>
      prev.stage === 'error' && prev.error
        ? prev
        : {
            ...prev,
            stage: 'error',
            error,
            errorCode: 'INSTALL_FAILED',
            statusCode: 'INSTALL_FAILED',
          },
    );
    return { ok: false, error };
  }

  try {
    const res = await opts.updaterInstallAndRestart();
    if (!res?.ok) {
      const error = res?.error || 'Unable to install downloaded update.';
      opts.applyErrorPatch((prev) =>
        prev.stage === 'error' && prev.error
          ? prev
          : {
              ...prev,
              stage: 'error',
              error,
              errorCode: 'INSTALL_FAILED',
              statusCode: 'INSTALL_FAILED',
            },
      );
      return { ok: false, error };
    }
    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Unable to install downloaded update.';
    opts.applyErrorPatch((prev) =>
      prev.stage === 'error' && prev.error
        ? prev
        : {
            ...prev,
            stage: 'error',
            error,
            errorCode: 'INSTALL_FAILED',
            statusCode: 'INSTALL_FAILED',
          },
    );
    return { ok: false, error };
  }
}
