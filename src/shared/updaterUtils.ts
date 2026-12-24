import type {
  UpdateChannel,
  UpdateReleaseAsset,
  UpdateReleaseMetadata,
} from './types.js';

export const QARTUGAME_GITHUB_OWNER = 'Gogson25';
export const QARTUGAME_GITHUB_REPO = 'QARTUGAME_GITHUB_REPO';
export const QARTUGAME_GITHUB_REPO_SLUG = `${QARTUGAME_GITHUB_OWNER}/${QARTUGAME_GITHUB_REPO}`;
export const QARTUGAME_RELEASES_API_URL = `https://api.github.com/repos/${QARTUGAME_GITHUB_REPO_SLUG}/releases?per_page=30`;
export const QARTUGAME_RELEASES_HTML_URL = `https://github.com/${QARTUGAME_GITHUB_REPO_SLUG}/releases`;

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
    const sha256 = normalizeReleaseSha256(a.digest);

    if (lower === 'latest.yml' || (channel === 'beta' && lower === 'beta.yml') || (channel === 'dev' && lower === 'alpha.yml')) {
      latestYmlAsset = { name, url, sizeBytes, sha256 };
    } else if (lower.endsWith('.blockmap')) {
      blockmapPresent = true;
    } else if (lower === 'sha256sums.txt' || lower === 'checksums.txt') {
      checksumsAsset = { name, url, sizeBytes, sha256 };
    } else if (lower.endsWith('.exe') && lower.includes('portable')) {
      portableAsset = { name, url, sizeBytes, sha256 };
    } else if (lower.endsWith('.exe') && (lower.includes('setup') || !lower.includes('portable'))) {
      nsisAsset = { name, url, sizeBytes, sha256 };
    }
  }

  // Never treat an incomplete release (without any valid Windows installer/portable exe) as an update
  if (!nsisAsset && !portableAsset) {
    return { valid: false, reason: 'Release contains no verified Windows executable assets.' };
  }

  const releaseUrl = isSafeUpdateUrl(dto.html_url) ? dto.html_url : undefined;
  const nsisAutoUpdateComplete = Boolean(nsisAsset && latestYmlAsset);

  return {
    valid: true,
    metadata: {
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
      latestYmlPresent: Boolean(latestYmlAsset),
      blockmapPresent,
      nsisAutoUpdateComplete,
    },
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
  rejectedCount: number;
} {
  let latestCheckedCandidate: UpdateReleaseMetadata | null = null;
  let best: UpdateReleaseMetadata | null = null;
  let rejectedCount = 0;

  for (const dto of releases) {
    const parsed = parseGitHubReleaseToMetadata(dto);
    if (!parsed.valid || !parsed.metadata) {
      rejectedCount += 1;
      continue;
    }
    const meta = parsed.metadata;
    if (!isChannelAllowed(meta.channel, selectedChannel)) {
      continue;
    }

    // Track highest channel-matching release even if equal/older so UI can show "latest available"
    if (!latestCheckedCandidate || compareSemver(meta.version, latestCheckedCandidate.version) > 0) {
      latestCheckedCandidate = meta;
    }

    // Require complete NSIS metadata (latest.yml + Setup.exe) for NSIS auto-updater
    if (edition === 'nsis' && !meta.nsisAutoUpdateComplete) {
      rejectedCount += 1;
      continue;
    }
    if (edition === 'portable' && !meta.portableAsset) {
      rejectedCount += 1;
      continue;
    }

    if (compareSemver(meta.version, currentVersion) > 0) {
      if (!best || compareSemver(meta.version, best.version) > 0) {
        best = meta;
      }
    }
  }

  return { best, latestCheckedCandidate, rejectedCount };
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
