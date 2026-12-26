import { inspectFontBinary } from './parsers/fontInspector';
import type { UserFontItem } from './types';

const DB_NAME = 'qartugame_user_fonts_v1';
const DB_VERSION = 1;
const STORE_NAME = 'binaries';
export const BROWSER_USER_FONTS_META_KEY = 'qartugame_user_fonts_meta_v1';

const loadedFontFamilies = new Set<string>();

function openFontDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable in this environment.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB.'));
  });
}

export async function saveBrowserFontBinary(fontId: string, bytes: Uint8Array): Promise<void> {
  const db = await openFontDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(bytes, fontId);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save font binary.'));
    };
  });
}

export async function readBrowserFontBinary(fontId: string): Promise<Uint8Array | null> {
  try {
    const db = await openFontDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(fontId);
      req.onsuccess = () => {
        db.close();
        const val = req.result;
        if (val instanceof Uint8Array) resolve(val);
        else if (val instanceof ArrayBuffer) resolve(new Uint8Array(val));
        else resolve(null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch {
    return null;
  }
}

export async function deleteBrowserFontBinary(fontId: string): Promise<void> {
  try {
    const db = await openFontDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(fontId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore IndexedDB cleanup failures cleanly
  }
}

export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const copy = bytes.slice().buffer;
    const digest = await crypto.subtle.digest('SHA-256', copy);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback FNV/hash hex when WebCrypto is unavailable in non-secure test contexts
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i] + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}${bytes.length.toString(16).padStart(8, '0')}`;
}

export const BROWSER_GLOBAL_FONTS_KEY = 'global';

export async function registerFontFaceFromBytes(
  familyKey: string,
  bytes: Uint8Array,
  descriptors?: FontFaceDescriptors,
): Promise<boolean> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) {
    return false;
  }
  if (loadedFontFamilies.has(familyKey)) return true;
  try {
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const face = descriptors ? new FontFace(familyKey, buf, descriptors) : new FontFace(familyKey, buf);
    await face.load();
    document.fonts.add(face);
    loadedFontFamilies.add(familyKey);
    return true;
  } catch {
    if (descriptors) {
      try {
        const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const fallbackFace = new FontFace(familyKey, buf);
        await fallbackFace.load();
        document.fonts.add(fallbackFace);
        loadedFontFamilies.add(familyKey);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

export async function importBrowserFontFiles(params: {
  projectId?: string;
  files: File[];
  existingFonts: UserFontItem[];
  projectTexts?: string[];
}): Promise<{
  imported: UserFontItem[];
  skippedDuplicates: string[];
  rejected: Array<{ fileName: string; reason: string }>;
}> {
  const existingHashes = new Set(params.existingFonts.map((f) => f.sha256.toLowerCase()));
  const imported: UserFontItem[] = [];
  const skippedDuplicates: string[] = [];
  const rejected: Array<{ fileName: string; reason: string }> = [];

  for (const file of params.files) {
    const lower = file.name.toLowerCase();
    const ext = lower.endsWith('.otf') ? '.otf' : lower.endsWith('.ttf') ? '.ttf' : '';
    if (lower.endsWith('.woff') || lower.endsWith('.woff2')) {
      rejected.push({
        fileName: file.name,
        reason: `Web font format (${lower.endsWith('.woff2') ? '.woff2' : '.woff'}) cannot be embedded directly into Unreal Engine builds; supply .ttf or .otf.`,
      });
      continue;
    }
    if (!ext) {
      rejected.push({
        fileName: file.name,
        reason: 'Unsupported font file extension. Supply a TrueType (.ttf) or OpenType (.otf) font file.',
      });
      continue;
    }

    const buf = new Uint8Array(await file.arrayBuffer());
    const inspection = inspectFontBinary(buf, params.projectTexts ?? []);
    if (!inspection.valid) {
      rejected.push({
        fileName: file.name,
        reason: inspection.error || 'Corrupt or invalid TrueType/OpenType binary.',
      });
      continue;
    }

    const hash = await sha256HexBytes(buf);
    if (existingHashes.has(hash.toLowerCase())) {
      skippedDuplicates.push(file.name);
      continue;
    }
    existingHashes.add(hash.toLowerCase());

    const id = `ufont_${hash.slice(0, 12)}_${Date.now().toString(36)}`;
    await saveBrowserFontBinary(id, buf);
    await registerFontFaceFromBytes(`QartuUserFont_${id}_${hash.slice(0, 8)}`, buf);

    const displayName =
      inspection.familyName && inspection.familyName !== 'Unknown Family'
        ? inspection.subfamilyName && inspection.subfamilyName !== 'Regular'
          ? `${inspection.familyName} ${inspection.subfamilyName}`
          : inspection.familyName
        : file.name.replace(/\.(ttf|otf)$/i, '');

    imported.push({
      id,
      projectId: BROWSER_GLOBAL_FONTS_KEY,
      name: displayName,
      fileName: file.name,
      storedPath: `idb://${id}`,
      format: ext === '.otf' ? 'otf' : 'ttf',
      sha256: hash,
      sizeBytes: buf.byteLength,
      license: inspection.license || 'User-provided font (verify redistribution rights)',
      redistributable: inspection.metrics?.embeddingAllowed !== false,
      addedAt: new Date().toISOString(),
      inspection,
    });
  }

  return { imported, skippedDuplicates, rejected };
}

export function readBrowserUserFontMeta(_projectId?: string): UserFontItem[] {
  try {
    const raw = localStorage.getItem(BROWSER_USER_FONTS_META_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, UserFontItem[]>;
    const legacyKeys = Object.keys(parsed).filter((k) => k !== BROWSER_GLOBAL_FONTS_KEY);
    if (legacyKeys.length === 0) {
      return Array.isArray(parsed[BROWSER_GLOBAL_FONTS_KEY]) ? parsed[BROWSER_GLOBAL_FONTS_KEY] : [];
    }

    const globalList: UserFontItem[] = Array.isArray(parsed[BROWSER_GLOBAL_FONTS_KEY])
      ? [...parsed[BROWSER_GLOBAL_FONTS_KEY]]
      : [];
    const seenSha = new Set(globalList.map((u) => u.sha256.toLowerCase()));
    const seenId = new Set(globalList.map((u) => u.id));
    for (const k of legacyKeys) {
      const items = Array.isArray(parsed[k]) ? parsed[k] : [];
      for (const item of items) {
        const sha = (item.sha256 || '').toLowerCase();
        if (seenId.has(item.id) || (sha && seenSha.has(sha))) continue;
        seenId.add(item.id);
        if (sha) seenSha.add(sha);
        globalList.push({ ...item, projectId: BROWSER_GLOBAL_FONTS_KEY });
      }
      delete parsed[k];
    }
    parsed[BROWSER_GLOBAL_FONTS_KEY] = globalList;
    localStorage.setItem(BROWSER_USER_FONTS_META_KEY, JSON.stringify(parsed));
    return globalList;
  } catch {
    return [];
  }
}

export function writeBrowserUserFontMeta(_projectId: string | undefined, list: UserFontItem[]): void {
  try {
    const normalized = list.map((u) => ({ ...u, projectId: BROWSER_GLOBAL_FONTS_KEY }));
    localStorage.setItem(BROWSER_USER_FONTS_META_KEY, JSON.stringify({ [BROWSER_GLOBAL_FONTS_KEY]: normalized }));
  } catch {
    // Never throw on metadata persistence failure
  }
}

export function deleteBrowserUserFontProjectMeta(_projectId: string): void {
  // User fonts are stored globally and must never be wiped when a project is deleted.
}
