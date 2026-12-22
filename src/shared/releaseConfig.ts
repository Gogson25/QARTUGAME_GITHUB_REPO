export interface WindowsReleaseInfo {
  available: boolean;
  version?: string;
  publishedAt?: string;
  releaseUrl?: string;
  setupUrl?: string;
  setupSizeBytes?: number;
  portableUrl?: string;
  portableSizeBytes?: number;
  reason?: 'not_configured' | 'no_release' | 'no_windows_assets' | 'network_error';
  messageEn: string;
  messageKa: string;
}

export interface GitHubReleaseAssetLike {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

export interface GitHubReleasePayloadLike {
  tag_name?: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  html_url?: string;
  assets?: GitHubReleaseAssetLike[];
}

const VALID_REPO_SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ALLOWED_RELEASE_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

export function isValidGitHubRepoSlug(slug: string | undefined): slug is string {
  if (!slug) return false;
  const trimmed = slug.trim();
  if (!VALID_REPO_SLUG.test(trimmed)) return false;
  return !trimmed.includes('..');
}

export function isValidWindowsExeDownloadUrl(rawUrl: string | undefined): rawUrl is string {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (!ALLOWED_RELEASE_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    return parsed.pathname.toLowerCase().endsWith('.exe');
  } catch {
    return false;
  }
}

export function buildNotReadyRelease(
  reason: NonNullable<WindowsReleaseInfo['reason']>,
): WindowsReleaseInfo {
  return {
    available: false,
    reason,
    messageEn: 'Windows installer is not ready yet.',
    messageKa: 'Windows ინსტალერი ჯერ მზად არ არის.',
  };
}

/**
 * Strictly extracts verified Windows .exe assets from a GitHub Release response.
 * Never treats source-code ZIPs, tarballs, or missing files as downloadable installers.
 */
export function parseWindowsReleasePayload(payload: GitHubReleasePayloadLike): WindowsReleaseInfo {
  if (payload.draft) {
    return buildNotReadyRelease('no_release');
  }

  const assets = Array.isArray(payload.assets) ? payload.assets : [];
  const setupAsset = assets.find(
    (a) =>
      typeof a.name === 'string' &&
      a.name.toLowerCase() === 'qartugame-setup.exe' &&
      isValidWindowsExeDownloadUrl(a.browser_download_url),
  );
  const portableAsset = assets.find(
    (a) =>
      typeof a.name === 'string' &&
      a.name.toLowerCase() === 'qartugame-portable.exe' &&
      isValidWindowsExeDownloadUrl(a.browser_download_url),
  );

  if (!setupAsset && !portableAsset) {
    return buildNotReadyRelease('no_windows_assets');
  }

  const version = payload.tag_name ? payload.tag_name.replace(/^v/i, '') : undefined;
  return {
    available: true,
    version,
    publishedAt: payload.published_at,
    releaseUrl:
      typeof payload.html_url === 'string' && payload.html_url.startsWith('https://github.com/')
        ? payload.html_url
        : undefined,
    setupUrl: setupAsset?.browser_download_url,
    setupSizeBytes: setupAsset?.size,
    portableUrl: portableAsset?.browser_download_url,
    portableSizeBytes: portableAsset?.size,
    messageEn: version ? `QartuGame v${version} for Windows is ready.` : 'QartuGame for Windows is ready.',
    messageKa: version ? `QartuGame v${version} Windows-ისთვის მზად არის.` : 'QartuGame Windows-ისთვის მზად არის.',
  };
}
