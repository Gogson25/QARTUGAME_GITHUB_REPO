import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import https from 'https';
import path from 'path';
import type { DependencyProgressEvent, DependencyStatus, OodleConfigState, ToolRegistryEntry } from '../../src/shared/types.js';
import { assertPathInside } from './pathGuard.js';

export interface ToolManifestRecord {
  id: string;
  installedVersion: string;
  executablePath: string;
  installedAt: string;
  lastCheckedAt: string;
  checksumSha256?: string;
  sourceUrl: string;
  healthCheckOutput?: string;
}

interface ToolDefinition {
  id: string;
  name: string;
  fallbackVersion: string;
  executableName: string;
  healthArgs: string[];
  purposeKa: string;
  purposeEn: string;
  required: boolean;
  supportedFormats: string[];
  compatibilityNote: string;
  sourceUrl: string;
  releaseApiUrl: string;
  license: string;
  licenseUrl: string;
  oodleNote?: string;
  bundledBuiltin?: boolean;
  assetMatcher: (assetName: string) => boolean;
}

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    id: 'repak',
    name: 'RePak',
    fallbackVersion: '0.2.3',
    executableName: 'repak.exe',
    healthArgs: ['--version'],
    purposeKa: 'Unreal Engine .pak არქივების ინდექსის წაკითხვა, შერჩევითი ამოღება და შეფუთვა (მრავალ-GB ფაილებისთვის)',
    purposeEn: 'Read index, selectively extract, validate, and repack multi-GB Unreal Engine .pak archives',
    required: true,
    supportedFormats: ['.pak (v1–v11)', 'Zlib / Gzip / Oodle*'],
    compatibilityNote: 'Official trumank/repak release. *Proprietary Oodle DLL is never downloaded automatically.',
    sourceUrl: 'https://github.com/trumank/repak',
    releaseApiUrl: 'https://api.github.com/repos/trumank/repak/releases/latest',
    license: 'MIT / Apache-2.0',
    licenseUrl: 'https://github.com/trumank/repak/blob/master/LICENSE-MIT',
    assetMatcher: (name) => {
      const n = name.toLowerCase();
      return n.endsWith('.zip') && (n.includes('pc-windows-msvc') || n.includes('windows') || n.includes('win64')) && !n.includes('arm');
    },
  },
  {
    id: 'retoc',
    name: 'Retoc',
    fallbackVersion: '0.1.5',
    executableName: 'retoc.exe',
    healthArgs: ['--version'],
    purposeKa: 'Unreal Engine 5 IoStore (.utoc/.ucas) კონტეინერების ინსპექტირება და ამოღება',
    purposeEn: 'Inspect manifests and convert/extract Unreal Engine 5 IoStore (.utoc/.ucas) containers',
    required: false,
    supportedFormats: ['.utoc', '.ucas', 'Zen assets'],
    compatibilityNote: 'UE5 IoStore (depends on game container version)',
    sourceUrl: 'https://github.com/trumank/retoc',
    releaseApiUrl: 'https://api.github.com/repos/trumank/retoc/releases/latest',
    license: 'MIT',
    licenseUrl: 'https://github.com/trumank/retoc/blob/master/LICENSE',
    assetMatcher: (name) => {
      const n = name.toLowerCase();
      return n.endsWith('.zip') && (n.includes('pc-windows-msvc') || n.includes('windows') || n.includes('win64')) && !n.includes('arm');
    },
  },
  {
    id: 'unreallocres',
    name: 'UnrealLocres',
    fallbackVersion: '1.1.0',
    executableName: 'UnrealLocres.exe',
    healthArgs: ['--help'],
    purposeKa: '.locres v0–v3 ექსპორტი/იმპორტი CSV და PO ფორმატებში (დამატებით ჩაშენებული პარსერიც არსებობს)',
    purposeEn: 'Official CLI export/import for Unreal .locres v0–v3 to/from CSV & PO (alongside built-in parser)',
    required: false,
    supportedFormats: ['.locres (v0–v3)', '.csv', '.po'],
    compatibilityNote: 'Built-in parser also handles .locres without external CLI',
    sourceUrl: 'https://github.com/akintos/UnrealLocres',
    releaseApiUrl: 'https://api.github.com/repos/akintos/UnrealLocres/releases/latest',
    license: 'MIT',
    licenseUrl: 'https://github.com/akintos/UnrealLocres/blob/master/LICENSE',
    assetMatcher: (name) => {
      const n = name.toLowerCase();
      return n.endsWith('.zip') || n.endsWith('.exe');
    },
  },
  {
    id: 'uehelper',
    name: 'QartuUeHelper (CUE4Parse + UAssetAPI)',
    fallbackVersion: '1.0.0',
    executableName: 'QartuUeHelper.exe',
    healthArgs: ['--version'],
    purposeKa: 'CUE4Parse (Apache-2.0) და UAssetAPI (MIT) — StringTable, DataTable, .uasset/.uexp ტექსტებისა და .ufont ფონტების ამოღება',
    purposeEn: 'CUE4Parse (Apache-2.0) + UAssetAPI (MIT) — Extract & update StringTable, DataTable, .uasset strings, and .ufont fonts',
    required: false,
    supportedFormats: ['.uasset', '.uexp', '.umap', '.ufont', 'IoStore / PAK'],
    compatibilityNote: 'Built-in QartuGame .NET 8 helper powered by CUE4Parse (Apache-2.0) & UAssetAPI (MIT)',
    sourceUrl: 'https://github.com/CUE4Parse/CUE4Parse',
    releaseApiUrl: 'https://api.github.com/repos/atenfyr/UAssetAPI/releases/latest',
    license: 'Apache-2.0 / MIT',
    licenseUrl: 'https://github.com/FabianFG/CUE4Parse/blob/master/LICENSE',
    bundledBuiltin: true,
    assetMatcher: () => false,
  },
  {
    id: 'unityhelper',
    name: 'QartuUnityHelper (AssetsTools.NET + Mono.Cecil + Cpp2IL)',
    fallbackVersion: '1.0.0',
    executableName: 'QartuUnityHelper.exe',
    healthArgs: ['--version'],
    purposeKa: 'AssetsTools.NET (MIT), Mono.Cecil (MIT) და Cpp2IL (MIT) — Unity TypeTree აღდგენა, stripped MonoBehaviour და AssetBundle ინსპექტირება',
    purposeEn: 'AssetsTools.NET (MIT) + Mono.Cecil (MIT) + Cpp2IL (MIT) — Unity TypeTree recovery, stripped MonoBehaviour & AssetBundle inspection/repacking',
    required: false,
    supportedFormats: ['.assets', '.bundle', 'Mono / IL2CPP TypeTree'],
    compatibilityNote: 'Built-in QartuGame .NET 10 helper powered by MIT-licensed AssetsTools.NET 3.0.6, Mono.Cecil 0.11.6, and AssetsTools.NET.Cpp2IL 3.0.6',
    sourceUrl: 'https://github.com/nesrak1/AssetsTools.NET',
    releaseApiUrl: 'https://api.github.com/repos/nesrak1/AssetsTools.NET/releases/latest',
    license: 'MIT',
    licenseUrl: 'https://github.com/nesrak1/AssetsTools.NET/blob/master/LICENSE',
    bundledBuiltin: true,
    assetMatcher: () => false,
  },
  {
    id: 'cpp2il',
    name: 'Cpp2IL (Optional IL2CPP Metadata Analyzer)',
    fallbackVersion: '2022.1.0-pre-release.16',
    executableName: 'Cpp2IL.exe',
    healthArgs: ['--version'],
    purposeKa: 'IL2CPP თამაშების სტრუქტურული ტიპებისა და ველების წასაკითხად (არასავალდებულო, მხოლოდ IL2CPP)',
    purposeEn: 'Optional read-only IL2CPP metadata & binary type analyzer for advanced Unity IL2CPP games',
    required: false,
    supportedFormats: ['global-metadata.dat', 'GameAssembly.dll (read-only)'],
    compatibilityNote: 'Optional official SamboyCoding/Cpp2IL release (MIT). Never modifies game binaries.',
    sourceUrl: 'https://github.com/SamboyCoding/Cpp2IL',
    releaseApiUrl: 'https://api.github.com/repos/SamboyCoding/Cpp2IL/releases/latest',
    license: 'MIT',
    licenseUrl: 'https://github.com/SamboyCoding/Cpp2IL/blob/development/LICENSE',
    assetMatcher: (name) => {
      const n = name.toLowerCase();
      return (n.endsWith('.zip') || n.endsWith('.exe')) && n.includes('win') && !n.includes('arm') && !n.includes('linux');
    },
  },
  {
    id: 'ffmpeg',
    name: 'FFmpeg',
    fallbackVersion: '7.1',
    executableName: 'ffmpeg.exe',
    healthArgs: ['-version'],
    purposeKa: 'აუდიო ფაილების დეკოდირება და კონვერტაცია (მხოლოდ აუდიო მოდულის საჭიროებისას)',
    purposeEn: 'Audio decoding and conversion (installed only when audio features are used)',
    required: false,
    supportedFormats: ['.wav', '.ogg', '.mp3', '.flac'],
    compatibilityNote: 'Optional — uses official FFmpeg LGPL Windows build (BtbN/FFmpeg-Builds)',
    sourceUrl: 'https://github.com/BtbN/FFmpeg-Builds',
    releaseApiUrl: 'https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest',
    license: 'LGPL-2.1+',
    licenseUrl: 'https://ffmpeg.org/legal.html',
    assetMatcher: (name) => {
      const n = name.toLowerCase();
      return n.endsWith('.zip') && n.includes('win64') && n.includes('lgpl') && !n.includes('gpl-shared') && !n.includes('vulkan');
    },
  },
];

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

const activeDownloads = new Map<string, AbortController>();

export function getDefaultToolsDir(fallbackUserDataDir: string): string {
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, 'QartuGame', 'tools');
  }
  return path.join(fallbackUserDataDir, 'QartuGame', 'tools');
}

export function isAllowedDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function getManifestPath(toolsDir: string): string {
  return path.join(toolsDir, 'tools-manifest.json');
}

export function loadToolManifest(toolsDir: string): Record<string, ToolManifestRecord> {
  const manifestPath = getManifestPath(toolsDir);
  if (!fs.existsSync(manifestPath)) return {};
  try {
    const raw = fs.readFileSync(manifestPath, 'utf-8');
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, ToolManifestRecord>;
    }
    return {};
  } catch {
    return {};
  }
}

export function saveToolManifest(toolsDir: string, manifest: Record<string, ToolManifestRecord>): void {
  fs.mkdirSync(toolsDir, { recursive: true });
  const manifestPath = getManifestPath(toolsDir);
  const tmpPath = `${manifestPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2), 'utf-8');
  fs.renameSync(tmpPath, manifestPath);
}

export function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
    stream.on('error', reject);
  });
}

export function normalizeVersion(tagOrVersion: string): string {
  return tagOrVersion.trim().replace(/^v/i, '');
}

export function isNewerVersion(latest: string | undefined, installed: string | undefined): boolean {
  if (!latest || !installed) return false;
  const a = normalizeVersion(latest).split('.').map((n) => parseInt(n, 10));
  const b = normalizeVersion(installed).split('.').map((n) => parseInt(n, 10));
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const av = Number.isFinite(a[i]) ? a[i] : 0;
    const bv = Number.isFinite(b[i]) ? b[i] : 0;
    if (av > bv) return true;
    if (av < bv) return false;
  }
  return false;
}

/**
 * Finds an executable path by checking the manifest first, then conventional tool subdirectories.
 */
function findExecutableRecursively(rootDir: string, exeNames: string[], maxDepth = 4): string | null {
  if (!fs.existsSync(rootDir)) return null;
  const loweredTargets = new Set(exeNames.map((n) => n.toLowerCase()));
  const queue: Array<{ dir: string; depth: number }> = [{ dir: rootDir, depth: 0 }];

  while (queue.length > 0) {
    const { dir, depth } = queue.shift()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.name === '__MACOSX') continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < maxDepth) queue.push({ dir: fullPath, depth: depth + 1 });
        continue;
      }
      if (loweredTargets.has(entry.name.toLowerCase())) {
        try {
          return assertPathInside(rootDir, fullPath);
        } catch {
          continue;
        }
      }
    }
  }
  return null;
}

function getCandidateExeNames(def: ToolDefinition): string[] {
  const base = def.executableName.replace(/\.exe$/i, '');
  if (process.platform === 'win32') {
    return [def.executableName, `${def.id}.exe`];
  }
  return [base, def.id, def.executableName];
}

function findBundledToolExecutable(def: ToolDefinition): string | null {
  if (!def.bundledBuiltin) return null;
  const candidates = getCandidateExeNames(def);
  const searchDirs: string[] = [];
  const resourcesPath = (process as { resourcesPath?: string }).resourcesPath;
  if (typeof resourcesPath === 'string' && resourcesPath) {
    searchDirs.push(path.join(resourcesPath, 'tools', def.id));
    searchDirs.push(path.join(resourcesPath, 'tools-bundle', def.id));
  }
  searchDirs.push(path.resolve('tools-bundle', def.id));

  const projectDirName = def.id === 'unityhelper' ? 'QartuUnityHelper' : 'QartuUeHelper';
  const rids = process.platform === 'win32' ? ['win-x64'] : ['linux-x64', 'win-x64'];
  for (const rid of rids) {
    searchDirs.push(path.resolve('tools', projectDirName, 'bin', 'Release', 'net10.0', rid, 'publish'));
    searchDirs.push(path.resolve('tools', projectDirName, 'bin', 'Release', 'net10.0', rid));
    searchDirs.push(path.resolve('tools', projectDirName, 'bin', 'Release', 'net8.0', rid, 'publish'));
    searchDirs.push(path.resolve('tools', projectDirName, 'bin', 'Release', 'net8.0', rid));
  }

  for (const dir of searchDirs) {
    const found = findExecutableRecursively(dir, candidates, 3);
    if (found) return found;
  }
  return null;
}

export function getInstalledToolExecutable(toolsDir: string, toolId: string): string | null {
  const def = TOOL_DEFINITIONS.find((t) => t.id === toolId);
  if (!def) return null;
  const manifest = loadToolManifest(toolsDir);
  const record = manifest[toolId];
  if (record?.executablePath && fs.existsSync(record.executablePath)) {
    return record.executablePath;
  }
  const toolSubdir = path.join(toolsDir, toolId);
  const installed = findExecutableRecursively(toolSubdir, getCandidateExeNames(def));
  if (installed) return installed;
  return findBundledToolExecutable(def);
}

export function runExecutableHealthCheck(
  executablePath: string,
  args: string[],
): Promise<{ ok: boolean; output: string; error?: string }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (result: { ok: boolean; output: string; error?: string }) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    try {
      const child = spawn(executablePath, args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        finish({ ok: false, output: (stdout + stderr).trim().slice(0, 400), error: 'Health check timed out.' });
      }, 15_000);

      child.stdout?.on('data', (chunk: Buffer) => {
        if (stdout.length < 4096) stdout += chunk.toString('utf-8');
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderr.length < 4096) stderr += chunk.toString('utf-8');
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        finish({ ok: false, output: '', error: err.message });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        const combined = (stdout.trim() || stderr.trim()).split(/\r?\n/)[0]?.slice(0, 220) ?? '';
        if (code === 0) {
          finish({ ok: true, output: combined || `Exit code 0 (${path.basename(executablePath)})` });
        } else {
          finish({
            ok: false,
            output: combined,
            error: `${path.basename(executablePath)} exited with code ${code ?? 'unknown'}`,
          });
        }
      });
    } catch (err) {
      finish({ ok: false, output: '', error: err instanceof Error ? err.message : 'Failed to spawn executable.' });
    }
  });
}

function buildEntryFromDef(
  def: ToolDefinition,
  record: ToolManifestRecord | undefined,
  detectedPath: string | null,
  overrides?: Partial<ToolRegistryEntry>,
): ToolRegistryEntry {
  const installed = Boolean(detectedPath);
  const installedVersion = record?.installedVersion ?? (installed ? def.fallbackVersion : undefined);
  const status: DependencyStatus = installed ? 'installed' : 'not_installed';
  return {
    id: def.id,
    name: def.name,
    version: installedVersion ?? def.fallbackVersion,
    installedVersion,
    executableName: def.executableName,
    purposeKa: def.purposeKa,
    purposeEn: def.purposeEn,
    required: def.required,
    installed,
    dependencyStatus: status,
    detectedPath: detectedPath ?? undefined,
    supportedFormats: def.supportedFormats,
    compatibilityNote: def.compatibilityNote,
    updateStatus: installed ? 'up_to_date' : 'not_installed',
    sourceUrl: def.sourceUrl,
    releaseApiUrl: def.releaseApiUrl,
    license: def.license,
    licenseUrl: def.licenseUrl,
    integrityStatus: record?.checksumSha256 ? 'verified' : installed ? 'unverified' : 'pending',
    checksumSha256: record?.checksumSha256,
    lastCheckedAt: record?.lastCheckedAt,
    healthCheckOutput: record?.healthCheckOutput,
    oodleNote: def.oodleNote,
    ...overrides,
  };
}

export function listDependencyStatuses(
  toolsDir: string,
  oodleState?: OodleConfigState,
): ToolRegistryEntry[] {
  const manifest = loadToolManifest(toolsDir);
  return TOOL_DEFINITIONS.map((def) => {
    const exePath = getInstalledToolExecutable(toolsDir, def.id);
    const overrides: Partial<ToolRegistryEntry> | undefined =
      def.id === 'repak' && oodleState
        ? {
            oodleState,
            archiveVerified: oodleState.verificationState === 'verified_on_archive',
          }
        : undefined;
    return buildEntryFromDef(def, manifest[def.id], exePath, overrides);
  });
}

interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
  digest?: string;
}

interface GitHubRelease {
  tag_name?: string;
  name?: string;
  html_url?: string;
  assets?: GitHubReleaseAsset[];
}

function httpsGetBuffer(url: string, headers: Record<string, string>, maxRedirects = 6): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (!isAllowedDownloadUrl(url)) {
      reject(new Error(`Blocked non-allowlisted download URL: ${url}`));
      return;
    }

    const req = https.get(url, { headers, timeout: 30_000 }, (res) => {
      const code = res.statusCode ?? 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (maxRedirects <= 0) {
          reject(new Error('Too many redirects while contacting release endpoint.'));
          return;
        }
        const nextUrl = new URL(res.headers.location, url).toString();
        httpsGetBuffer(nextUrl, headers, maxRedirects - 1).then(resolve, reject);
        return;
      }
      if (code < 200 || code >= 300) {
        res.resume();
        reject(new Error(`HTTP ${code} from ${new URL(url).hostname}`));
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > 8 * 1024 * 1024) {
          req.destroy(new Error('Release metadata response exceeded 8 MB safety limit.'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });

    req.on('timeout', () => req.destroy(new Error('Release check timed out.')));
    req.on('error', reject);
  });
}

function downloadFileWithProgress(
  url: string,
  destPath: string,
  signal: AbortSignal,
  onProgress: (downloadedBytes: number, totalBytes?: number) => void,
  maxRedirects = 6,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Download cancelled by user.'));
      return;
    }
    if (!isAllowedDownloadUrl(url)) {
      reject(new Error(`Blocked non-allowlisted download URL: ${url}`));
      return;
    }

    const req = https.get(
      url,
      { headers: { 'User-Agent': 'QartuGame-Desktop/1.0' }, timeout: 60_000 },
      (res) => {
        const code = res.statusCode ?? 0;
        if (code >= 300 && code < 400 && res.headers.location) {
          res.resume();
          if (maxRedirects <= 0) {
            reject(new Error('Too many redirects during dependency download.'));
            return;
          }
          const nextUrl = new URL(res.headers.location, url).toString();
          downloadFileWithProgress(nextUrl, destPath, signal, onProgress, maxRedirects - 1).then(resolve, reject);
          return;
        }
        if (code < 200 || code >= 300) {
          res.resume();
          reject(new Error(`Download failed with HTTP ${code} from ${new URL(url).hostname}`));
          return;
        }

        const totalBytes = res.headers['content-length'] ? parseInt(res.headers['content-length'], 10) : undefined;
        let downloaded = 0;
        let lastEmit = 0;
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        const out = fs.createWriteStream(destPath);

        const cleanupOnError = (err: Error) => {
          out.destroy();
          try {
            if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
          } catch {
            // ignore
          }
          reject(err);
        };

        const onAbort = () => {
          req.destroy(new Error('Download cancelled by user.'));
          cleanupOnError(new Error('Download cancelled by user.'));
        };
        signal.addEventListener('abort', onAbort, { once: true });

        res.on('data', (chunk: Buffer) => {
          downloaded += chunk.length;
          const now = Date.now();
          if (now - lastEmit > 120 || (totalBytes && downloaded >= totalBytes)) {
            lastEmit = now;
            onProgress(downloaded, totalBytes);
          }
        });
        res.pipe(out);
        out.on('finish', () => {
          signal.removeEventListener('abort', onAbort);
          out.close(() => {
            onProgress(downloaded, totalBytes);
            resolve();
          });
        });
        out.on('error', (err) => {
          signal.removeEventListener('abort', onAbort);
          cleanupOnError(err);
        });
        res.on('error', (err) => {
          signal.removeEventListener('abort', onAbort);
          cleanupOnError(err);
        });
      },
    );

    req.on('timeout', () => req.destroy(new Error('Download timed out.')));
    req.on('error', reject);
  });
}

async function fetchLatestRelease(def: ToolDefinition): Promise<GitHubRelease> {
  const raw = await httpsGetBuffer(def.releaseApiUrl, {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'QartuGame-Desktop/1.0',
  });
  return JSON.parse(raw.toString('utf-8')) as GitHubRelease;
}

function parseExpectedSha256FromChecksumText(text: string, targetFileName: string): string | null {
  const loweredTarget = targetFileName.toLowerCase();
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!match) continue;
    const [, hash, filePart] = match;
    const base = path.basename(filePart.trim()).toLowerCase();
    if (base === loweredTarget) return hash.toLowerCase();
  }
  return null;
}

/**
 * Pure-Node ZIP central directory entry path validator to prevent Zip-Slip path traversal
 * before extracting with the platform archiver.
 */
export function validateArchiveEntrySafety(entryName: string): boolean {
  if (!entryName || entryName.includes('\0')) return false;
  const normalized = entryName.replace(/\\/g, '/');
  if (normalized.startsWith('/')) return false;
  if (/^[a-zA-Z]:/.test(normalized)) return false;
  const parts = normalized.split('/');
  if (parts.some((p) => p === '..')) return false;
  // Explicitly refuse proprietary Oodle DLLs
  if (/^oo2core.*\.dll$/i.test(path.posix.basename(normalized))) return false;
  return true;
}

export function inspectZipEntriesForSafety(zipPath: string): { safe: boolean; reason?: string; count: number } {
  const buf = fs.readFileSync(zipPath);
  // Locate End of Central Directory signature (0x06054b50) within last 65KB
  const minOffset = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    return { safe: false, reason: 'Invalid ZIP archive: End of Central Directory not found.', count: 0 };
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  let cursor = cdOffset;
  let count = 0;

  while (count < totalEntries && cursor + 46 <= buf.length) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) {
      return { safe: false, reason: 'Corrupt ZIP central directory header.', count };
    }
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const nameStart = cursor + 46;
    if (nameStart + nameLen > buf.length) {
      return { safe: false, reason: 'Truncated ZIP entry filename.', count };
    }
    const entryName = buf.subarray(nameStart, nameStart + nameLen).toString('utf-8');
    if (!validateArchiveEntrySafety(entryName)) {
      return { safe: false, reason: `Unsafe archive entry blocked: "${entryName}"`, count };
    }
    cursor = nameStart + nameLen + extraLen + commentLen;
    count += 1;
  }

  return { safe: true, count };
}

function extractZipArchive(zipPath: string, destDir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(destDir, { recursive: true });
    let cmd: string;
    let args: string[];
    const env = { ...process.env };

    if (process.platform === 'win32') {
      cmd = 'powershell.exe';
      args = [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Expand-Archive -LiteralPath $env:QARTU_ZIP -DestinationPath $env:QARTU_DEST -Force',
      ];
      env.QARTU_ZIP = zipPath;
      env.QARTU_DEST = destDir;
    } else {
      cmd = 'unzip';
      args = ['-o', '-q', zipPath, '-d', destDir];
    }

    const child = spawn(cmd, args, { shell: false, windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString('utf-8');
    });
    child.on('error', (err) => reject(new Error(`Archive extractor failed to launch: ${err.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Archive extraction failed (exit ${code}): ${stderr.trim() || 'unknown error'}`));
    });
  });
}

export function cancelDependencyInstall(toolId: string): boolean {
  const controller = activeDownloads.get(toolId);
  if (!controller) return false;
  controller.abort();
  activeDownloads.delete(toolId);
  return true;
}

export async function verifyDependency(
  toolsDir: string,
  toolId: string,
  onProgress?: (event: DependencyProgressEvent) => void,
): Promise<ToolRegistryEntry> {
  const def = TOOL_DEFINITIONS.find((t) => t.id === toolId);
  if (!def) throw new Error(`Unknown dependency: ${toolId}`);

  onProgress?.({ toolId, status: 'verifying', message: `Verifying ${def.name}...` });
  const manifest = loadToolManifest(toolsDir);
  const record = manifest[toolId];
  const exePath = getInstalledToolExecutable(toolsDir, toolId);

  if (!exePath) {
    return buildEntryFromDef(def, record, null, {
      dependencyStatus: 'not_installed',
      installed: false,
      lastError: `${def.executableName} not found in ${path.join(toolsDir, toolId)}`,
    });
  }

  const health = await runExecutableHealthCheck(exePath, def.healthArgs);
  const now = new Date().toISOString();

  if (!health.ok) {
    return buildEntryFromDef(def, record, exePath, {
      dependencyStatus: 'failed',
      installed: false,
      integrityStatus: 'unverified',
      lastCheckedAt: now,
      lastError: health.error ?? 'Executable health check failed.',
      healthCheckOutput: health.output,
    });
  }

  const checksumSha256 = record?.checksumSha256 ?? (await computeFileSha256(exePath));
  manifest[toolId] = {
    id: toolId,
    installedVersion: record?.installedVersion ?? def.fallbackVersion,
    executablePath: exePath,
    installedAt: record?.installedAt ?? now,
    lastCheckedAt: now,
    checksumSha256,
    sourceUrl: def.sourceUrl,
    healthCheckOutput: health.output,
  };
  saveToolManifest(toolsDir, manifest);

  const verified = buildEntryFromDef(def, manifest[toolId], exePath, {
    dependencyStatus: 'installed',
    installed: true,
    integrityStatus: 'verified',
    healthCheckOutput: health.output,
    lastCheckedAt: now,
  });
  onProgress?.({
    toolId,
    status: 'installed',
    message: `${def.name} verified.`,
    version: verified.installedVersion,
  });
  return verified;
}

export async function checkDependencyUpdates(
  toolsDir: string,
  onProgress?: (event: DependencyProgressEvent) => void,
): Promise<ToolRegistryEntry[]> {
  const manifest = loadToolManifest(toolsDir);
  const results: ToolRegistryEntry[] = [];

  for (const def of TOOL_DEFINITIONS) {
    onProgress?.({ toolId: def.id, status: 'checking', message: `Checking latest release for ${def.name}...` });
    const exePath = getInstalledToolExecutable(toolsDir, def.id);
    const record = manifest[def.id];
    const now = new Date().toISOString();

    if (def.bundledBuiltin) {
      results.push(
        buildEntryFromDef(def, record, exePath, {
          latestVersion: def.fallbackVersion,
          dependencyStatus: exePath ? 'installed' : 'not_installed',
          updateStatus: exePath ? 'up_to_date' : 'not_installed',
          lastCheckedAt: now,
        }),
      );
      continue;
    }

    try {
      const release = await fetchLatestRelease(def);
      const latestVersion = release.tag_name ? normalizeVersion(release.tag_name) : undefined;
      const hasUpdate = Boolean(exePath && latestVersion && isNewerVersion(latestVersion, record?.installedVersion ?? def.fallbackVersion));
      const status: DependencyStatus = exePath ? (hasUpdate ? 'update_available' : 'installed') : 'not_installed';
      results.push(
        buildEntryFromDef(def, record, exePath, {
          latestVersion,
          dependencyStatus: status,
          updateStatus: exePath ? (hasUpdate ? 'update_available' : 'up_to_date') : 'not_installed',
          lastCheckedAt: now,
        }),
      );
      onProgress?.({
        toolId: def.id,
        status,
        message: latestVersion ? `${def.name} latest: v${latestVersion}` : `${def.name} checked.`,
        version: latestVersion,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to check GitHub releases.';
      results.push(
        buildEntryFromDef(def, record, exePath, {
          dependencyStatus: exePath ? 'installed' : 'not_installed',
          lastCheckedAt: now,
          lastError: msg,
        }),
      );
      onProgress?.({
        toolId: def.id,
        status: exePath ? 'installed' : 'failed',
        message: `Update check failed for ${def.name}: ${msg}`,
        error: msg,
      });
    }
  }

  return results;
}

export async function installDependency(
  toolsDir: string,
  toolId: string,
  onProgress?: (event: DependencyProgressEvent) => void,
): Promise<{ ok: boolean; tool: ToolRegistryEntry; error?: string }> {
  const def = TOOL_DEFINITIONS.find((t) => t.id === toolId);
  if (!def) {
    throw new Error(`Unknown dependency ID: ${toolId}`);
  }

  if (def.bundledBuiltin) {
    const bundledExe = findBundledToolExecutable(def);
    if (!bundledExe) {
      const existingExe = getInstalledToolExecutable(toolsDir, toolId);
      const sourceProject = def.id === 'unityhelper' ? 'tools/QartuUnityHelper' : 'tools/QartuUeHelper';
      const msg =
        `${def.executableName} (${def.name}) is built inside the Windows release package. If missing in dev mode, compile ${sourceProject} with .NET 10 SDK.`;
      const tool = buildEntryFromDef(def, loadToolManifest(toolsDir)[toolId], existingExe, {
        dependencyStatus: existingExe ? 'installed' : 'not_installed',
        lastError: existingExe ? undefined : msg,
      });
      onProgress?.({ toolId, status: tool.dependencyStatus, message: msg, error: existingExe ? undefined : msg });
      return { ok: Boolean(existingExe), tool, error: existingExe ? undefined : msg };
    }
    const targetDir = path.join(toolsDir, toolId);
    fs.mkdirSync(targetDir, { recursive: true });
    const destExe = assertPathInside(targetDir, path.join(targetDir, path.basename(bundledExe)));
    if (path.resolve(bundledExe) !== path.resolve(destExe)) {
      fs.copyFileSync(bundledExe, destExe);
    }
    const health = await runExecutableHealthCheck(destExe, def.healthArgs);
    const checksum = await computeFileSha256(destExe);
    const now = new Date().toISOString();
    const manifest = loadToolManifest(toolsDir);
    manifest[toolId] = {
      id: toolId,
      installedVersion: def.fallbackVersion,
      executablePath: destExe,
      installedAt: now,
      lastCheckedAt: now,
      checksumSha256: checksum,
      sourceUrl: def.sourceUrl,
      healthCheckOutput: health.output,
    };
    saveToolManifest(toolsDir, manifest);
    const tool = buildEntryFromDef(def, manifest[toolId], destExe, {
      dependencyStatus: health.ok ? 'installed' : 'failed',
      installed: health.ok,
      integrityStatus: 'verified',
      healthCheckOutput: health.output,
      lastCheckedAt: now,
      lastError: health.error,
    });
    onProgress?.({ toolId, status: tool.dependencyStatus, message: health.ok ? `${def.name} ready.` : health.error ?? 'Check failed.' });
    return { ok: health.ok, tool, error: health.error };
  }

  if (process.platform !== 'win32') {
    const exePath = getInstalledToolExecutable(toolsDir, toolId);
    const msg =
      'Automatic prebuilt binary installation targets Windows x64 (.exe). On Linux/macOS, place the native binary inside the tools directory and click Verify.';
    const tool = buildEntryFromDef(def, loadToolManifest(toolsDir)[toolId], exePath, {
      dependencyStatus: exePath ? 'installed' : 'failed',
      lastError: msg,
    });
    onProgress?.({ toolId, status: tool.dependencyStatus, message: msg, error: msg });
    return { ok: false, tool, error: msg };
  }

  if (activeDownloads.has(toolId)) {
    const existing = listDependencyStatuses(toolsDir).find((t) => t.id === toolId)!;
    return { ok: false, tool: existing, error: `${def.name} installation is already running.` };
  }

  const controller = new AbortController();
  activeDownloads.set(toolId, controller);

  const stagingDir = path.join(toolsDir, '.downloads');
  const toolTargetDir = path.join(toolsDir, toolId);
  let tempDownloadPath = '';

  try {
    onProgress?.({ toolId, status: 'checking', message: `Checking official GitHub release for ${def.name}...` });
    const release = await fetchLatestRelease(def);
    const assets = release.assets ?? [];
    const matched = assets.find((a) => def.assetMatcher(a.name) && !/oo2core/i.test(a.name));
    if (!matched) {
      throw new Error(`No compatible Windows x64 asset found in ${def.sourceUrl} latest release.`);
    }

    if (!isAllowedDownloadUrl(matched.browser_download_url)) {
      throw new Error(`Blocked non-allowlisted asset URL: ${matched.browser_download_url}`);
    }

    const version = release.tag_name ? normalizeVersion(release.tag_name) : def.fallbackVersion;
    fs.mkdirSync(stagingDir, { recursive: true });
    tempDownloadPath = path.join(stagingDir, `${toolId}-${Date.now()}-${path.basename(matched.name)}`);

    onProgress?.({
      toolId,
      status: 'downloading',
      message: `Downloading ${matched.name}...`,
      downloadedBytes: 0,
      totalBytes: matched.size,
      percent: 0,
      version,
    });

    await downloadFileWithProgress(
      matched.browser_download_url,
      tempDownloadPath,
      controller.signal,
      (downloadedBytes, totalBytes) => {
        const total = totalBytes ?? matched.size;
        const percent = total > 0 ? Math.min(100, Math.round((downloadedBytes / total) * 100)) : undefined;
        onProgress?.({
          toolId,
          status: 'downloading',
          message: `Downloading ${matched.name}...`,
          downloadedBytes,
          totalBytes: total,
          percent,
          version,
        });
      },
    );

    // SHA-256 verification when GitHub digest or SHA256SUMS sidecar is provided
    onProgress?.({ toolId, status: 'verifying', message: `Verifying checksum for ${matched.name}...`, version });
    const actualHash = await computeFileSha256(tempDownloadPath);
    let expectedHash: string | null = null;
    if (matched.digest && matched.digest.toLowerCase().startsWith('sha256:')) {
      expectedHash = matched.digest.slice(7).toLowerCase();
    } else {
      const checksumAsset = assets.find((a) => /sha256/i.test(a.name) && a.size < 256 * 1024);
      if (checksumAsset && isAllowedDownloadUrl(checksumAsset.browser_download_url)) {
        try {
          const sumBuf = await httpsGetBuffer(checksumAsset.browser_download_url, { 'User-Agent': 'QartuGame-Desktop/1.0' });
          expectedHash = parseExpectedSha256FromChecksumText(sumBuf.toString('utf-8'), matched.name);
        } catch {
          // Optional checksum sidecar unavailable
        }
      }
    }

    if (expectedHash && expectedHash !== actualHash) {
      throw new Error(`SHA-256 verification failed for ${matched.name}. Expected ${expectedHash}, got ${actualHash}.`);
    }

    onProgress?.({ toolId, status: 'installing', message: `Extracting ${def.name} into ${toolTargetDir}...`, version });
    const tempExtractDir = path.join(stagingDir, `${toolId}-extract-${Date.now()}`);
    if (matched.name.toLowerCase().endsWith('.zip')) {
      const zipCheck = inspectZipEntriesForSafety(tempDownloadPath);
      if (!zipCheck.safe) {
        throw new Error(zipCheck.reason ?? 'Archive failed safety check.');
      }
      await extractZipArchive(tempDownloadPath, tempExtractDir);
    } else if (matched.name.toLowerCase().endsWith('.exe')) {
      fs.mkdirSync(toolTargetDir, { recursive: true });
      const targetExe = assertPathInside(toolTargetDir, path.join(toolTargetDir, def.executableName));
      fs.mkdirSync(tempExtractDir, { recursive: true });
      fs.copyFileSync(tempDownloadPath, path.join(tempExtractDir, path.basename(targetExe)));
    } else {
      throw new Error(`Unsupported release archive format: ${matched.name}`);
    }

    const foundStagingExe = findExecutableRecursively(tempExtractDir, getCandidateExeNames(def));
    if (!foundStagingExe) {
      throw new Error(`Extracted archive did not contain ${def.executableName}.`);
    }

    // Replace tool directory safely
    const backupDir = `${toolTargetDir}.bak-${Date.now()}`;
    const hadOld = fs.existsSync(toolTargetDir);
    if (hadOld) fs.renameSync(toolTargetDir, backupDir);
    try {
      fs.renameSync(tempExtractDir, toolTargetDir);
    } catch (err) {
      if (hadOld && fs.existsSync(backupDir)) fs.renameSync(backupDir, toolTargetDir);
      throw err;
    }
    if (hadOld && fs.existsSync(backupDir)) {
      fs.rmSync(backupDir, { recursive: true, force: true });
    }

    const finalExe = findExecutableRecursively(toolTargetDir, getCandidateExeNames(def));
    if (!finalExe) {
      throw new Error(`Failed to locate installed executable for ${def.name}.`);
    }

    onProgress?.({ toolId, status: 'verifying', message: `Running health check for ${def.name}...`, version });
    const health = await runExecutableHealthCheck(finalExe, def.healthArgs);
    if (!health.ok) {
      throw new Error(health.error ?? `${def.name} health check failed.`);
    }

    const now = new Date().toISOString();
    const manifest = loadToolManifest(toolsDir);
    manifest[toolId] = {
      id: toolId,
      installedVersion: version,
      executablePath: finalExe,
      installedAt: now,
      lastCheckedAt: now,
      checksumSha256: actualHash,
      sourceUrl: def.sourceUrl,
      healthCheckOutput: health.output,
    };
    saveToolManifest(toolsDir, manifest);

    const installedTool = buildEntryFromDef(def, manifest[toolId], finalExe, {
      latestVersion: version,
      dependencyStatus: 'installed',
      installed: true,
      integrityStatus: expectedHash ? 'verified' : 'unverified',
      checksumSha256: actualHash,
      healthCheckOutput: health.output,
      lastCheckedAt: now,
    });

    onProgress?.({
      toolId,
      status: 'installed',
      message: `${def.name} v${version} installed and verified.`,
      version,
      percent: 100,
    });
    return { ok: true, tool: installedTool };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Installation failed.';
    const existingExe = getInstalledToolExecutable(toolsDir, toolId);
    const failedTool = buildEntryFromDef(def, loadToolManifest(toolsDir)[toolId], existingExe, {
      dependencyStatus: 'failed',
      installed: Boolean(existingExe),
      lastError: message,
      lastCheckedAt: new Date().toISOString(),
    });
    onProgress?.({ toolId, status: 'failed', message, error: message });
    return { ok: false, tool: failedTool, error: message };
  } finally {
    activeDownloads.delete(toolId);
    if (tempDownloadPath && fs.existsSync(tempDownloadPath)) {
      try {
        fs.unlinkSync(tempDownloadPath);
      } catch {
        // ignore
      }
    }
  }
}

export async function repairDependency(
  toolsDir: string,
  toolId: string,
  onProgress?: (event: DependencyProgressEvent) => void,
): Promise<{ ok: boolean; tool: ToolRegistryEntry; error?: string }> {
  const def = TOOL_DEFINITIONS.find((t) => t.id === toolId);
  if (!def) {
    throw new Error(`Unknown dependency ID: ${toolId}`);
  }
  const toolTargetDir = path.join(toolsDir, toolId);
  if (process.platform === 'win32' && fs.existsSync(toolTargetDir)) {
    onProgress?.({ toolId, status: 'installing', message: `Clearing damaged installation for ${def.name}...` });
    fs.rmSync(toolTargetDir, { recursive: true, force: true });
    const manifest = loadToolManifest(toolsDir);
    delete manifest[toolId];
    saveToolManifest(toolsDir, manifest);
  }
  return installDependency(toolsDir, toolId, onProgress);
}
