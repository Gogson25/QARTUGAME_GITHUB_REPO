import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  CURATED_GOOGLE_FONTS_CATALOG,
  type GoogleFontCatalogItem,
} from '../../src/shared/googleFontsCatalog.js';
import type { UserFontItem } from '../../src/shared/types.js';
import type { QartuDatabase } from './database.js';
import { importUserFontBuffers } from './fontService.js';
import { getAppLogger } from './loggerService.js';

const ALLOWED_FONT_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'raw.githubusercontent.com',
  'fonts.gstatic.com',
  'fonts.googleapis.com',
  'www.googleapis.com',
]);

export function isAllowedFontDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_FONT_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

async function fetchAllowlistedFontUrl(
  rawUrl: string,
  timeoutMs = 20_000,
): Promise<Response> {
  let current = rawUrl;
  for (let hop = 0; hop < 5; hop += 1) {
    if (!isAllowedFontDownloadUrl(current)) {
      throw new Error(`Blocked font download host outside allowlist: ${current}`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'QartuGame-Desktop/1.0',
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) return res;
        const resolved = new URL(loc, current).toString();
        if (!isAllowedFontDownloadUrl(resolved)) {
          throw new Error(`Blocked redirect target outside font allowlist: ${resolved}`);
        }
        current = resolved;
        continue;
      }
      return res;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Too many redirects while downloading font.');
}

function getCachePath(dataDir: string): string {
  const dir = path.resolve(dataDir, 'google-fonts-cache');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'catalog-cache.json');
}

export function loadCachedGoogleFontsCatalog(dataDir: string): {
  items: GoogleFontCatalogItem[];
  source: 'curated' | 'cache';
  updatedAt?: string;
} {
  try {
    const cacheFile = getCachePath(dataDir);
    if (fs.existsSync(cacheFile)) {
      const raw = JSON.parse(fs.readFileSync(cacheFile, 'utf-8')) as {
        updatedAt?: string;
        items?: GoogleFontCatalogItem[];
      };
      if (Array.isArray(raw.items) && raw.items.length > 0) {
        const byId = new Map<string, GoogleFontCatalogItem>();
        for (const item of CURATED_GOOGLE_FONTS_CATALOG) byId.set(item.id, item);
        for (const item of raw.items) {
          if (item && item.id && item.family && !byId.has(item.id)) {
            byId.set(item.id, item);
          }
        }
        return {
          items: Array.from(byId.values()),
          source: 'cache',
          updatedAt: raw.updatedAt,
        };
      }
    }
  } catch {
    // Fall back to bundled curated catalog
  }
  return {
    items: CURATED_GOOGLE_FONTS_CATALOG,
    source: 'curated',
  };
}

/**
 * Optionally refreshes metadata from the official Google Fonts Developer API when a user supplies an API key.
 * Never logs or persists the API key.
 */
export async function syncGoogleFontsCatalogFromApi(params: {
  dataDir: string;
  apiKey?: string;
}): Promise<{ ok: boolean; items: GoogleFontCatalogItem[]; count: number; source: 'api' | 'curated'; error?: string }> {
  const apiKey = params.apiKey?.trim();
  if (!apiKey) {
    return {
      ok: true,
      items: CURATED_GOOGLE_FONTS_CATALOG,
      count: CURATED_GOOGLE_FONTS_CATALOG.length,
      source: 'curated',
    };
  }

  try {
    const url = `https://www.googleapis.com/webfonts/v1/webfonts?sort=popularity&key=${encodeURIComponent(apiKey)}`;
    const res = await fetchAllowlistedFontUrl(url, 15_000);
    if (!res.ok) {
      throw new Error(`Google Fonts API returned HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      items?: Array<{
        family?: string;
        category?: string;
        variants?: string[];
        subsets?: string[];
        files?: Record<string, string>;
      }>;
    };

    const mapped: GoogleFontCatalogItem[] = [...CURATED_GOOGLE_FONTS_CATALOG];
    const seen = new Set(mapped.map((m) => m.family.toLowerCase()));

    for (const row of (json.items ?? []).slice(0, 150)) {
      if (!row.family || seen.has(row.family.toLowerCase())) continue;
      const subsets = row.subsets ?? [];
      const hasGeorgian = subsets.includes('georgian');
      const regularUrl = row.files?.regular;
      if (!regularUrl || !regularUrl.startsWith('https://')) continue;
      const scripts: GoogleFontCatalogItem['scripts'] = [];
      if (hasGeorgian) scripts.push('georgian');
      if (subsets.includes('latin') || subsets.includes('latin-ext')) scripts.push('latin');
      if (subsets.includes('cyrillic') || subsets.includes('cyrillic-ext')) scripts.push('cyrillic');
      if (subsets.includes('greek') || subsets.includes('greek-ext')) scripts.push('greek');
      if (subsets.includes('arabic')) scripts.push('arabic');
      if (subsets.includes('hebrew')) scripts.push('hebrew');
      if (subsets.includes('japanese')) scripts.push('japanese');
      if (subsets.includes('korean')) scripts.push('korean');
      if (subsets.includes('chinese-simplified')) scripts.push('chinese-simplified');
      if (subsets.includes('chinese-traditional')) scripts.push('chinese-traditional');
      if (subsets.includes('devanagari')) scripts.push('devanagari');
      if (subsets.includes('thai')) scripts.push('thai');
      if (scripts.length === 0) scripts.push('latin');

      const category: GoogleFontCatalogItem['category'] =
        row.category === 'serif' || row.category === 'display' || row.category === 'monospace'
          ? row.category
          : 'sans-serif';

      const id = row.family.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const isOtf = /\.otf($|\?)/i.test(regularUrl);
      const weights = (row.variants ?? ['400'])
        .map((v) => (v === 'regular' ? 400 : Number.parseInt(v, 10)))
        .filter((n) => Number.isFinite(n) && n >= 100 && n <= 900);

      mapped.push({
        id,
        family: row.family,
        category,
        scripts,
        georgianSupported: hasGeorgian,
        weights: weights.length > 0 ? Array.from(new Set(weights)).sort((a, b) => a - b) : [400],
        styles: (row.variants ?? []).some((v) => v.includes('italic')) ? ['normal', 'italic'] : ['normal'],
        license: 'Google Fonts Open Source License',
        redistributable: true,
        designer: 'Google Fonts',
        descriptionKa: `Google Fonts ბიბლიოთეკის ${row.family} (${scripts.join(', ')}).`,
        descriptionEn: `${row.family} from Google Fonts (${scripts.join(', ')}).`,
        downloadVariants: [
          {
            weight: 400,
            style: 'normal',
            fileName: `${row.family.replace(/[^a-zA-Z0-9]+/g, '')}-Regular.${isOtf ? 'otf' : 'ttf'}`,
            url: regularUrl,
            format: isOtf ? 'otf' : 'ttf',
          },
        ],
      });
      seen.add(row.family.toLowerCase());
    }

    const updatedAt = new Date().toISOString();
    fs.writeFileSync(getCachePath(params.dataDir), JSON.stringify({ updatedAt, items: mapped }, null, 2), 'utf-8');
    getAppLogger()?.info('googleFonts:sync', `Synced ${mapped.length} Google Font entries`);
    return { ok: true, items: mapped, count: mapped.length, source: 'api' };
  } catch (err) {
    getAppLogger()?.warn('googleFonts:sync', `Live sync failed: ${err instanceof Error ? err.message : String(err)}`);
    return {
      ok: false,
      items: CURATED_GOOGLE_FONTS_CATALOG,
      count: CURATED_GOOGLE_FONTS_CATALOG.length,
      source: 'curated',
      error: err instanceof Error ? err.message : 'Unable to reach Google Fonts API',
    };
  }
}

export async function downloadAndInstallGoogleFont(params: {
  dataDir: string;
  db: QartuDatabase;
  fontId: string;
  variantIndex?: number;
  projectTexts?: string[];
  catalog?: GoogleFontCatalogItem[];
}): Promise<{
  ok: boolean;
  imported?: UserFontItem;
  alreadyInstalled?: boolean;
  error?: string;
}> {
  const catalog = params.catalog ?? loadCachedGoogleFontsCatalog(params.dataDir).items;
  const item = catalog.find((c) => c.id === params.fontId);
  if (!item) {
    return { ok: false, error: `Font not found in catalog: ${params.fontId}` };
  }
  const variant = item.downloadVariants[params.variantIndex ?? 0] ?? item.downloadVariants[0];
  if (!variant) {
    return { ok: false, error: `No downloadable TTF/OTF variant available for ${item.family}.` };
  }

  try {
    const res = await fetchAllowlistedFontUrl(variant.url, 30_000);
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status} downloading ${variant.fileName}` };
    }
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength < 1024 || arrayBuf.byteLength > 25 * 1024 * 1024) {
      return { ok: false, error: 'Downloaded font file size outside valid bounds (1KB - 25MB).' };
    }
    const buf = Buffer.from(arrayBuf);
    const sha = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
    const existing = params.db.getUserFonts().find((u) => u.sha256.toLowerCase() === sha);
    if (existing) {
      return { ok: true, imported: existing, alreadyInstalled: true };
    }

    const importRes = importUserFontBuffers({
      dataDir: params.dataDir,
      files: [{ fileName: variant.fileName, bytes: buf }],
      projectTexts: params.projectTexts,
      db: params.db,
    });

    if (importRes.imported[0]) {
      const saved = importRes.imported[0];
      // Preserve verified catalog license metadata
      const enriched: UserFontItem = {
        ...saved,
        license: item.license,
        redistributable: item.redistributable,
      };
      params.db.saveUserFont(enriched);
      getAppLogger()?.info('googleFonts:download', `Installed Google Font ${item.family}`, {
        meta: { fontId: item.id, sha256Prefix: sha.slice(0, 8), sizeBytes: buf.byteLength },
      });
      return { ok: true, imported: enriched, alreadyInstalled: false };
    }

    if (importRes.skippedDuplicates.length > 0) {
      const dup = params.db.getUserFonts().find((u) => u.sha256.toLowerCase() === sha);
      return { ok: true, imported: dup, alreadyInstalled: true };
    }

    return {
      ok: false,
      error: importRes.rejected[0]?.reason ?? `Downloaded file failed SFNT validation for ${item.family}.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    getAppLogger()?.error('googleFonts:download', err, { meta: { fontId: item.id } });
    return { ok: false, error: msg };
  }
}
