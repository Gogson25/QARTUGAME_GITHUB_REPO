import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  ArtworkCandidate,
  ArtworkMetadata,
  ArtworkPreviewResult,
  PlatformSource,
} from '../../src/shared/types.js';
import type { QartuDatabase } from './database.js';
import { getAppLogger } from './loggerService.js';

export const ALLOWED_ARTWORK_API_HOSTS = new Set([
  'store.steampowered.com',
  'id.twitch.tv',
  'api.igdb.com',
  'api.rawg.io',
]);

export const ALLOWED_ARTWORK_IMAGE_HOSTS = new Set([
  'shared.fastly.steamstatic.com',
  'shared.akamai.steamstatic.com',
  'cdn.cloudflare.steamstatic.com',
  'cdn.akamai.steamstatic.com',
  'steamcdn-a.akamaihd.net',
  'images.igdb.com',
  'media.rawg.io',
]);

export function isAllowedArtworkHost(
  rawUrl: string,
  kind: 'api' | 'image' | 'any' = 'any',
): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (kind === 'api') return ALLOWED_ARTWORK_API_HOSTS.has(host);
    if (kind === 'image') return ALLOWED_ARTWORK_IMAGE_HOSTS.has(host);
    return ALLOWED_ARTWORK_API_HOSTS.has(host) || ALLOWED_ARTWORK_IMAGE_HOSTS.has(host);
  } catch {
    return false;
  }
}

export function normalizeGameTitleForSearch(rawTitle: string): string {
  return rawTitle
    .replace(/[’‘`´]/g, "'")
    .replace(/\b(win64|win32|shipping|retail|edition|definitive|goty|remastered|build\s*\d+)\b/gi, ' ')
    .replace(/[_.-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2') // split CamelCase folders like MariesRoom -> Maries Room
    .replace(/\s+/g, ' ')
    .trim();
}

export function titleSimilarityScore(query: string, candidate: string): number {
  const q = normalizeGameTitleForSearch(query).toLowerCase();
  const c = normalizeGameTitleForSearch(candidate).toLowerCase();
  if (!q || !c) return 0;
  if (q === c) return 100;
  const qStrip = q.replace(/['":!?&()[\],]/g, '').replace(/\s+/g, ' ').trim();
  const cStrip = c.replace(/['":!?&()[\],]/g, '').replace(/\s+/g, ' ').trim();
  if (qStrip && qStrip === cStrip) return 96;
  const qCompact = qStrip.replace(/\s+/g, '');
  const cCompact = cStrip.replace(/\s+/g, '');
  if (qCompact && qCompact === cCompact) return 95;
  if (cStrip.includes(qStrip) || qStrip.includes(cStrip)) return 85;
  const qTokens = new Set(qStrip.split(' ').filter((t) => t.length >= 2));
  const cTokens = new Set(cStrip.split(' ').filter((t) => t.length >= 2));
  if (qTokens.size === 0 || cTokens.size === 0) return 20;
  let overlap = 0;
  for (const t of qTokens) {
    if (cTokens.has(t)) overlap += 1;
  }
  return Math.round((overlap / Math.max(qTokens.size, cTokens.size)) * 80);
}

export function buildSteamCoverFallbackUrls(appId: string, headerImageHint?: string): string[] {
  const urls: string[] = [
    `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900_2x.jpg`,
    `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900.jpg`,
    `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/library_600x900.jpg`,
    `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
    `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`,
    `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/capsule_616x353.jpg`,
  ];
  if (headerImageHint && isAllowedArtworkHost(headerImageHint, 'image')) {
    urls.push(headerImageHint);
  }
  return Array.from(new Set(urls));
}

async function fetchAllowlistedWithRedirects(
  url: string,
  init: RequestInit,
  kind: 'api' | 'image' | 'any',
  timeoutMs = 12000,
): Promise<Response> {
  let current = url;
  for (let hop = 0; hop < 4; hop += 1) {
    if (!isAllowedArtworkHost(current, kind)) {
      throw new Error(`Blocked host outside artwork allowlist: ${current}`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(current, {
        ...init,
        redirect: 'manual',
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) return res;
        const resolved = new URL(location, current).toString();
        if (!isAllowedArtworkHost(resolved, kind)) {
          throw new Error(`Blocked redirect target outside allowlist: ${resolved}`);
        }
        current = resolved;
        continue;
      }
      return res;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Too many redirects while fetching artwork.');
}

function guessMimeAndExt(filePathOrUrl: string, contentType?: string | null): { mime: string; ext: string } {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('png') || /\.png($|\?)/i.test(filePathOrUrl)) return { mime: 'image/png', ext: '.png' };
  if (ct.includes('webp') || /\.webp($|\?)/i.test(filePathOrUrl)) return { mime: 'image/webp', ext: '.webp' };
  return { mime: 'image/jpeg', ext: '.jpg' };
}

function sanitizeProjectFileId(projectId: string): string {
  const cleaned = projectId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return cleaned || `proj_${Date.now()}`;
}

export function scanLocalGameCoverAssets(gameDir?: string): ArtworkCandidate[] {
  if (!gameDir || !fs.existsSync(gameDir)) return [];
  const results: ArtworkCandidate[] = [];
  const visitedDirs = new Set<string>();

  const walk = (dir: string, depth: number) => {
    if (depth > 3 || results.length >= 4) return;
    let resolved: string;
    try {
      resolved = fs.realpathSync(dir);
    } catch {
      return;
    }
    if (visitedDirs.has(resolved)) return;
    visitedDirs.add(resolved);

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(resolved, { withFileTypes: true });
    } catch {
      return;
    }

    for (const ent of entries) {
      if (results.length >= 4) break;
      const full = path.join(resolved, ent.name);
      if (ent.isDirectory()) {
        const lower = ent.name.toLowerCase();
        if (lower === 'node_modules' || lower === 'intermediate' || lower === 'saved') continue;
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        const lower = ent.name.toLowerCase();
        if (!/\.(png|jpe?g|webp)$/i.test(lower)) continue;
        if (!/(cover|capsule|header|splash|banner|poster|boxart|keyart)/i.test(lower)) continue;
        try {
          const st = fs.statSync(full);
          if (st.size < 4096 || st.size > 5 * 1024 * 1024) continue;
          const bytes = fs.readFileSync(full);
          const { mime } = guessMimeAndExt(full);
          const dataUrl = `data:${mime};base64,${bytes.toString('base64')}`;
          results.push({
            id: `local_${Buffer.from(full).toString('base64url').slice(0, 24)}`,
            title: path.basename(gameDir),
            source: 'local_asset',
            imageUrl: dataUrl,
            thumbnailUrl: dataUrl,
            confidence: 55,
            attribution: `Local game asset (${ent.name})`,
          });
        } catch {
          // ignore unreadable asset
        }
      }
    }
  };

  walk(gameDir, 0);
  return results;
}

async function searchSteamCandidates(gameTitle: string, steamAppId?: string): Promise<ArtworkCandidate[]> {
  const candidates: ArtworkCandidate[] = [];
  const seenAppIds = new Set<string>();

  if (steamAppId && /^\d+$/.test(steamAppId.trim())) {
    const appId = steamAppId.trim();
    seenAppIds.add(appId);
    try {
      const detailUrl = `https://store.steampowered.com/api/appdetails?appids=${appId}&l=english`;
      const res = await fetchAllowlistedWithRedirects(detailUrl, { method: 'GET' }, 'api');
      if (res.ok) {
        const json = (await res.json()) as Record<
          string,
          {
            success?: boolean;
            data?: {
              name?: string;
              developers?: string[];
              publishers?: string[];
              release_date?: { date?: string };
              header_image?: string;
            };
          }
        >;
        const entry = json[appId];
        if (entry?.success && entry.data) {
          const name = entry.data.name || gameTitle;
          const libraryCover = `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900_2x.jpg`;
          const headerUrl =
            entry.data.header_image && isAllowedArtworkHost(entry.data.header_image, 'image')
              ? entry.data.header_image
              : `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
          candidates.push({
            id: `steam_${appId}_lib`,
            title: name,
            source: 'steam',
            imageUrl: libraryCover,
            thumbnailUrl: headerUrl,
            releaseYear: entry.data.release_date?.date?.match(/\b(19|20)\d{2}\b/)?.[0],
            developer: entry.data.developers?.[0],
            publisher: entry.data.publishers?.[0],
            steamAppId: appId,
            externalId: appId,
            confidence: 98,
            attribution: `Steam Store (AppID ${appId})`,
          });
        }
      }
    } catch {
      // fall through to storesearch
    }
  }

  const normalized = normalizeGameTitleForSearch(gameTitle);
  if (!normalized) return candidates;

  try {
    const searchUrl = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(normalized)}&l=english&cc=US`;
    const res = await fetchAllowlistedWithRedirects(searchUrl, { method: 'GET' }, 'api');
    if (res.ok) {
      const json = (await res.json()) as {
        items?: Array<{ id?: number; name?: string; tiny_image?: string }>;
      };
      for (const item of (json.items ?? []).slice(0, 6)) {
        if (!item.id || !item.name) continue;
        const appId = String(item.id);
        if (seenAppIds.has(appId)) continue;
        seenAppIds.add(appId);
        const libraryCover = `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900_2x.jpg`;
        const headerUrl = `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
        candidates.push({
          id: `steam_${appId}`,
          title: item.name,
          source: 'steam',
          imageUrl: libraryCover,
          thumbnailUrl: headerUrl,
          steamAppId: appId,
          externalId: appId,
          confidence: titleSimilarityScore(normalized, item.name),
          attribution: `Steam Store (AppID ${appId})`,
        });
      }
    }
  } catch {
    // Steam storesearch unavailable
  }

  return candidates;
}

let cachedTwitchToken: { token: string; expiresAt: number } | null = null;

async function getTwitchAppToken(clientId: string, clientSecret: string): Promise<string> {
  if (cachedTwitchToken && cachedTwitchToken.expiresAt > Date.now() + 60_000) {
    return cachedTwitchToken.token;
  }
  const url = `https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(clientId)}&client_secret=${encodeURIComponent(clientSecret)}&grant_type=client_credentials`;
  const res = await fetchAllowlistedWithRedirects(url, { method: 'POST' }, 'api');
  if (!res.ok) {
    throw new Error(`Twitch OAuth failed (HTTP ${res.status})`);
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error('Twitch OAuth returned empty access_token.');
  }
  cachedTwitchToken = {
    token: json.access_token,
    expiresAt: Date.now() + Math.max(60, json.expires_in ?? 3600) * 1000,
  };
  return json.access_token;
}

async function searchIgdbCandidates(
  gameTitle: string,
  clientId?: string,
  clientSecret?: string,
): Promise<ArtworkCandidate[]> {
  if (!clientId || !clientSecret) return [];
  const normalized = normalizeGameTitleForSearch(gameTitle).replace(/"/g, '');
  if (!normalized) return [];

  try {
    const token = await getTwitchAppToken(clientId, clientSecret);
    const body = `search "${normalized}"; fields name,first_release_date,cover.image_id,involved_companies.company.name,involved_companies.developer; limit 6;`;
    const res = await fetchAllowlistedWithRedirects(
      'https://api.igdb.com/v4/games',
      {
        method: 'POST',
        headers: {
          'Client-ID': clientId,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'text/plain',
        },
        body,
      },
      'api',
    );
    if (!res.ok) return [];
    const games = (await res.json()) as Array<{
      id: number;
      name: string;
      first_release_date?: number;
      cover?: { image_id?: string };
      involved_companies?: Array<{ developer?: boolean; company?: { name?: string } }>;
    }>;

    const out: ArtworkCandidate[] = [];
    for (const g of games) {
      if (!g.cover?.image_id) continue;
      const imageId = g.cover.image_id.replace(/[^a-zA-Z0-9_-]/g, '');
      if (!imageId) continue;
      const dev = g.involved_companies?.find((ic) => ic.developer)?.company?.name;
      const year = g.first_release_date
        ? String(new Date(g.first_release_date * 1000).getUTCFullYear())
        : undefined;
      out.push({
        id: `igdb_${g.id}`,
        title: g.name,
        source: 'igdb',
        imageUrl: `https://images.igdb.com/igdb/image/upload/t_cover_big_2x/${imageId}.jpg`,
        thumbnailUrl: `https://images.igdb.com/igdb/image/upload/t_cover_small_2x/${imageId}.jpg`,
        releaseYear: year,
        developer: dev,
        externalId: String(g.id),
        confidence: titleSimilarityScore(normalized, g.name),
        attribution: 'IGDB Official Cover',
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchRawgCandidates(gameTitle: string, rawgApiKey?: string): Promise<ArtworkCandidate[]> {
  if (!rawgApiKey) return [];
  const normalized = normalizeGameTitleForSearch(gameTitle);
  if (!normalized) return [];

  try {
    const url = `https://api.rawg.io/api/games?key=${encodeURIComponent(rawgApiKey)}&search=${encodeURIComponent(normalized)}&page_size=6`;
    const res = await fetchAllowlistedWithRedirects(url, { method: 'GET' }, 'api');
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: Array<{
        id: number;
        name: string;
        released?: string;
        background_image?: string;
      }>;
    };
    const out: ArtworkCandidate[] = [];
    for (const g of data.results ?? []) {
      if (!g.background_image || !isAllowedArtworkHost(g.background_image, 'image')) continue;
      out.push({
        id: `rawg_${g.id}`,
        title: g.name,
        source: 'rawg',
        imageUrl: g.background_image,
        thumbnailUrl: g.background_image,
        releaseYear: g.released ? g.released.slice(0, 4) : undefined,
        externalId: String(g.id),
        confidence: titleSimilarityScore(normalized, g.name),
        attribution: 'RAWG Games Database',
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function searchArtworkCandidates(params: {
  gameTitle: string;
  steamAppId?: string;
  gameDir?: string;
  twitchClientId?: string;
  twitchClientSecret?: string;
  rawgApiKey?: string;
}): Promise<ArtworkCandidate[]> {
  const [steam, igdb, rawg] = await Promise.all([
    searchSteamCandidates(params.gameTitle, params.steamAppId),
    searchIgdbCandidates(params.gameTitle, params.twitchClientId, params.twitchClientSecret),
    searchRawgCandidates(params.gameTitle, params.rawgApiKey),
  ]);
  const localAssets = scanLocalGameCoverAssets(params.gameDir);

  const combined = [...steam, ...igdb, ...rawg, ...localAssets];
  const seenUrls = new Set<string>();
  const deduped: ArtworkCandidate[] = [];
  for (const cand of combined) {
    if (seenUrls.has(cand.imageUrl)) continue;
    seenUrls.add(cand.imageUrl);
    deduped.push(cand);
  }

  return deduped.sort((a, b) => b.confidence - a.confidence);
}

async function downloadAndCacheImage(params: {
  projectId: string;
  cacheRoot: string;
  candidate: ArtworkCandidate;
}): Promise<ArtworkMetadata> {
  fs.mkdirSync(params.cacheRoot, { recursive: true });
  const safeId = sanitizeProjectFileId(params.projectId);
  const now = new Date().toISOString();

  if (params.candidate.imageUrl.startsWith('data:image/')) {
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(params.candidate.imageUrl);
    if (!match) {
      throw new Error('Invalid local image data URI.');
    }
    const ext = match[1].includes('png') ? '.png' : match[1].includes('webp') ? '.webp' : '.jpg';
    const localPath = path.join(params.cacheRoot, `${safeId}${ext}`);
    fs.writeFileSync(localPath, Buffer.from(match[2], 'base64'));
    return {
      projectId: params.projectId,
      source: params.candidate.source,
      localPath,
      dataUrl: params.candidate.imageUrl,
      titleMatched: params.candidate.title,
      steamAppId: params.candidate.steamAppId,
      attribution: params.candidate.attribution,
      verified: true,
      updatedAt: now,
    };
  }

  const urlsToTry: string[] = [params.candidate.imageUrl];
  if (params.candidate.thumbnailUrl && params.candidate.thumbnailUrl !== params.candidate.imageUrl) {
    urlsToTry.push(params.candidate.thumbnailUrl);
  }
  if (params.candidate.source === 'steam' && params.candidate.steamAppId && /^\d+$/.test(params.candidate.steamAppId)) {
    for (const fallbackUrl of buildSteamCoverFallbackUrls(params.candidate.steamAppId, params.candidate.thumbnailUrl)) {
      if (!urlsToTry.includes(fallbackUrl)) {
        urlsToTry.push(fallbackUrl);
      }
    }
  }

  const logger = getAppLogger();
  let lastErr = 'Unable to download cover image.';
  for (const targetUrl of urlsToTry) {
    try {
      const res = await fetchAllowlistedWithRedirects(targetUrl, { method: 'GET' }, 'image', 12000);
      if (!res.ok) {
        lastErr = `HTTP ${res.status} fetching cover`;
        logger?.warn('artwork:download', `${lastErr} (${targetUrl})`, { projectId: params.projectId });
        continue;
      }
      const contentType = res.headers.get('content-type') || '';
      if (contentType && !contentType.toLowerCase().startsWith('image/')) {
        lastErr = `Unexpected content-type: ${contentType}`;
        continue;
      }
      const arrayBuf = await res.arrayBuffer();
      if (arrayBuf.byteLength < 1024 || arrayBuf.byteLength > 10 * 1024 * 1024) {
        lastErr = 'Downloaded image size outside valid bounds (1KB - 10MB).';
        continue;
      }
      const buf = Buffer.from(arrayBuf);
      const { mime, ext } = guessMimeAndExt(targetUrl, contentType);
      const localPath = path.join(params.cacheRoot, `${safeId}${ext}`);
      fs.writeFileSync(localPath, buf);
      logger?.info('artwork:download', `Cached cover for ${params.candidate.title}`, {
        projectId: params.projectId,
        meta: { source: params.candidate.source, url: targetUrl, sizeBytes: buf.byteLength },
      });
      return {
        projectId: params.projectId,
        source: params.candidate.source,
        localPath,
        remoteUrl: targetUrl,
        dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
        titleMatched: params.candidate.title,
        steamAppId: params.candidate.steamAppId,
        attribution: params.candidate.attribution,
        verified: true,
        updatedAt: now,
      };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      logger?.warn('artwork:download', `Cover fetch error (${targetUrl}): ${lastErr}`, { projectId: params.projectId });
    }
  }

  throw new Error(lastErr);
}

export async function fetchAndCacheOfficialArtwork(params: {
  projectId: string;
  gameTitle: string;
  steamAppId?: string;
  gameDir?: string;
  cacheRoot: string;
  db: QartuDatabase;
  twitchClientId?: string;
  twitchClientSecret?: string;
  rawgApiKey?: string;
}): Promise<ArtworkMetadata> {
  const candidates = await searchArtworkCandidates({
    gameTitle: params.gameTitle,
    steamAppId: params.steamAppId,
    gameDir: params.gameDir,
    twitchClientId: params.twitchClientId,
    twitchClientSecret: params.twitchClientSecret,
    rawgApiKey: params.rawgApiKey,
  });

  for (const cand of candidates) {
    try {
      const meta = await downloadAndCacheImage({
        projectId: params.projectId,
        cacheRoot: params.cacheRoot,
        candidate: cand,
      });
      params.db.saveArtworkCache(params.projectId, meta);
      return meta;
    } catch {
      // Try next candidate
    }
  }

  const fallback: ArtworkMetadata = {
    projectId: params.projectId,
    source: 'placeholder',
    titleMatched: params.gameTitle,
    steamAppId: params.steamAppId,
    verified: false,
    updatedAt: new Date().toISOString(),
  };
  params.db.saveArtworkCache(params.projectId, fallback);
  return fallback;
}

export async function selectArtworkCandidate(params: {
  projectId: string;
  candidate: ArtworkCandidate;
  cacheRoot: string;
  db: QartuDatabase;
}): Promise<ArtworkMetadata> {
  const meta = await downloadAndCacheImage({
    projectId: params.projectId,
    cacheRoot: params.cacheRoot,
    candidate: params.candidate,
  });
  params.db.saveArtworkCache(params.projectId, meta);
  return meta;
}

export function uploadCustomArtworkFile(params: {
  projectId: string;
  sourceFilePath: string;
  cacheRoot: string;
  db: QartuDatabase;
}): ArtworkMetadata {
  if (!fs.existsSync(params.sourceFilePath)) {
    throw new Error('Selected cover image does not exist.');
  }
  const st = fs.statSync(params.sourceFilePath);
  if (st.size > 10 * 1024 * 1024) {
    throw new Error('Cover image exceeds 10 MB limit.');
  }
  const buf = fs.readFileSync(params.sourceFilePath);
  const { mime, ext } = guessMimeAndExt(params.sourceFilePath);
  fs.mkdirSync(params.cacheRoot, { recursive: true });
  const localPath = path.join(params.cacheRoot, `${sanitizeProjectFileId(params.projectId)}${ext}`);
  fs.writeFileSync(localPath, buf);
  const meta: ArtworkMetadata = {
    projectId: params.projectId,
    source: 'custom_upload',
    localPath,
    dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    attribution: `Custom upload (${path.basename(params.sourceFilePath)})`,
    verified: true,
    updatedAt: new Date().toISOString(),
  };
  params.db.saveArtworkCache(params.projectId, meta);
  return meta;
}

export async function testExternalArtworkProviders(params: {
  twitchClientId?: string;
  twitchClientSecret?: string;
  rawgApiKey?: string;
}): Promise<{
  steamOk: boolean;
  igdbOk: boolean | null;
  rawgOk: boolean | null;
  details: string[];
}> {
  const details: string[] = [];
  let steamOk = false;
  try {
    const res = await fetchAllowlistedWithRedirects(
      'https://store.steampowered.com/api/storesearch/?term=Portal&l=english&cc=US',
      { method: 'GET' },
      'api',
      8000,
    );
    steamOk = res.ok;
    details.push(steamOk ? 'Steam Store API: OK (no key required)' : `Steam Store API: HTTP ${res.status}`);
  } catch (err) {
    details.push(`Steam Store API: ${err instanceof Error ? err.message : 'unreachable'}`);
  }

  let igdbOk: boolean | null = null;
  if (params.twitchClientId && params.twitchClientSecret) {
    try {
      const items = await searchIgdbCandidates('Portal', params.twitchClientId, params.twitchClientSecret);
      igdbOk = items.length > 0;
      details.push(igdbOk ? 'IGDB (Twitch OAuth): OK' : 'IGDB (Twitch OAuth): failed or empty');
    } catch (err) {
      igdbOk = false;
      details.push(`IGDB: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  let rawgOk: boolean | null = null;
  if (params.rawgApiKey) {
    try {
      const items = await searchRawgCandidates('Portal', params.rawgApiKey);
      rawgOk = items.length > 0;
      details.push(rawgOk ? 'RAWG API: OK' : 'RAWG API: invalid key or empty response');
    } catch (err) {
      rawgOk = false;
      details.push(`RAWG API: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  return { steamOk, igdbOk, rawgOk, details };
}

/**
 * Generates a stable, collision-resistant cache identity for a game across
 * discovery, selection, scanning, confirmation, and project creation.
 * Prefers store identifiers (Steam AppID, Epic CatalogItemId/AppName) over display names.
 */
export function buildArtworkIdentityKey(params: {
  platform?: PlatformSource;
  steamAppId?: string;
  epicCatalogItemId?: string;
  epicAppName?: string;
  gameDir?: string;
  gameTitle: string;
}): string {
  const cleanSteam = params.steamAppId?.trim();
  if (cleanSteam && /^\d+$/.test(cleanSteam)) {
    return `steam_${cleanSteam}`;
  }
  const cleanEpic = params.epicCatalogItemId?.trim() || params.epicAppName?.trim();
  if (cleanEpic) {
    const safeEpic = cleanEpic.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    return `epic_${safeEpic}`;
  }
  if (params.gameDir && params.gameDir.trim()) {
    const hash = crypto.createHash('sha1').update(params.gameDir.trim().toLowerCase()).digest('hex').slice(0, 16);
    return `dir_${hash}`;
  }
  const norm = normalizeGameTitleForSearch(params.gameTitle).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32);
  const hash = crypto.createHash('sha1').update(params.gameTitle.trim().toLowerCase()).digest('hex').slice(0, 8);
  return `title_${norm || 'game'}_${hash}`;
}

const previewMemoryCache = new Map<string, ArtworkPreviewResult>();
const inFlightPreviews = new Map<string, Promise<ArtworkPreviewResult>>();

export function clearArtworkPreviewCache(): void {
  previewMemoryCache.clear();
  inFlightPreviews.clear();
}

function readDiskCachedPreview(cacheRoot: string, identityKey: string): ArtworkPreviewResult | null {
  const previewDir = path.join(cacheRoot, 'previews');
  if (!fs.existsSync(previewDir)) return null;
  const safeKey = sanitizeProjectFileId(identityKey);
  const metaPath = path.join(previewDir, `${safeKey}.json`);
  for (const ext of ['.jpg', '.png', '.webp']) {
    const imgPath = path.join(previewDir, `${safeKey}${ext}`);
    if (!fs.existsSync(imgPath)) continue;
    try {
      const buf = fs.readFileSync(imgPath);
      if (buf.byteLength < 1024) continue;
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      let storedMeta: { source?: ArtworkPreviewResult['source']; steamAppId?: string; externalId?: string; titleMatched?: string; imageUrl?: string } = {};
      if (fs.existsSync(metaPath)) {
        storedMeta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as typeof storedMeta;
      }
      return {
        key: identityKey,
        dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
        imageUrl: storedMeta.imageUrl,
        source: storedMeta.source ?? 'steam',
        steamAppId: storedMeta.steamAppId,
        externalId: storedMeta.externalId,
        titleMatched: storedMeta.titleMatched,
        cached: true,
      };
    } catch {
      return null;
    }
  }
  return null;
}

function writeDiskCachedPreview(
  cacheRoot: string,
  identityKey: string,
  meta: ArtworkMetadata,
): void {
  if (!meta.dataUrl) return;
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(meta.dataUrl);
  if (!match) return;
  const previewDir = path.join(cacheRoot, 'previews');
  fs.mkdirSync(previewDir, { recursive: true });
  const safeKey = sanitizeProjectFileId(identityKey);
  const ext = match[1].includes('png') ? '.png' : match[1].includes('webp') ? '.webp' : '.jpg';
  fs.writeFileSync(path.join(previewDir, `${safeKey}${ext}`), Buffer.from(match[2], 'base64'));
  fs.writeFileSync(
    path.join(previewDir, `${safeKey}.json`),
    JSON.stringify({
      source: meta.source,
      steamAppId: meta.steamAppId,
      titleMatched: meta.titleMatched,
      imageUrl: meta.remoteUrl,
      updatedAt: meta.updatedAt,
    }),
    'utf-8',
  );
}

/**
 * Resolves and caches official cover artwork for any game during discovery, selection,
 * scanning, and confirmation — deduplicating concurrent requests and keying by stable ID.
 */
export async function resolveGameArtworkPreview(params: {
  key?: string;
  gameTitle: string;
  platform?: PlatformSource;
  steamAppId?: string;
  epicAppName?: string;
  epicCatalogItemId?: string;
  gameDir?: string;
  cacheRoot: string;
  twitchClientId?: string;
  twitchClientSecret?: string;
  rawgApiKey?: string;
}): Promise<ArtworkPreviewResult> {
  const identityKey = params.key?.trim() || buildArtworkIdentityKey(params);
  const memHit = previewMemoryCache.get(identityKey);
  if (memHit && memHit.dataUrl) {
    return { ...memHit, cached: true };
  }

  const diskHit = readDiskCachedPreview(params.cacheRoot, identityKey);
  if (diskHit) {
    previewMemoryCache.set(identityKey, diskHit);
    return diskHit;
  }

  const existingPromise = inFlightPreviews.get(identityKey);
  if (existingPromise) return existingPromise;

  const task = (async (): Promise<ArtworkPreviewResult> => {
    const logger = getAppLogger();
    try {
      const candidates = await searchArtworkCandidates({
        gameTitle: params.gameTitle,
        steamAppId: params.steamAppId,
        gameDir: params.gameDir,
        twitchClientId: params.twitchClientId,
        twitchClientSecret: params.twitchClientSecret,
        rawgApiKey: params.rawgApiKey,
      });

      const previewCacheRoot = path.join(params.cacheRoot, 'previews');
      for (const cand of candidates) {
        try {
          const downloaded = await downloadAndCacheImage({
            projectId: identityKey,
            cacheRoot: previewCacheRoot,
            candidate: cand,
          });
          writeDiskCachedPreview(params.cacheRoot, identityKey, downloaded);
          const result: ArtworkPreviewResult = {
            key: identityKey,
            dataUrl: downloaded.dataUrl,
            imageUrl: downloaded.remoteUrl,
            source: downloaded.source,
            steamAppId: downloaded.steamAppId ?? params.steamAppId,
            externalId: cand.externalId,
            titleMatched: downloaded.titleMatched,
            cached: false,
          };
          previewMemoryCache.set(identityKey, result);
          return result;
        } catch {
          // Try next candidate in fallback chain
        }
      }

      const empty: ArtworkPreviewResult = {
        key: identityKey,
        source: 'placeholder',
        steamAppId: params.steamAppId,
        titleMatched: params.gameTitle,
        cached: false,
        error: 'No official artwork candidate could be resolved.',
      };
      logger?.warn('artwork:preview', `No artwork resolved for "${params.gameTitle}" (${identityKey})`);
      return empty;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger?.warn('artwork:preview', `Preview resolution failed for "${params.gameTitle}": ${msg}`);
      return {
        key: identityKey,
        source: 'placeholder',
        steamAppId: params.steamAppId,
        cached: false,
        error: msg,
      };
    } finally {
      inFlightPreviews.delete(identityKey);
    }
  })();

  inFlightPreviews.set(identityKey, task);
  return task;
}

