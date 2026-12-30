import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  computeFontCompatibility,
  computeFontWorkflowStatus,
  determineProjectRootPrefix,
  selectStyleMatchedUserFont,
} from '../../src/shared/localizationDiagnostics.js';
import {
  diagnoseFontInventory,
  normalizeAssetPackagePath,
  resolveCompositeSubFaces,
} from '../../src/shared/fontDiagnostics.js';
import {
  classifyPakResourceCategory,
  detectDuplicateFontBinaries,
  isFiveUiFontPath,
  SLATE_TO_ENGINE_FONTFACE_MAP,
} from '../../src/shared/pakParity.js';
import { inspectFontBinary, type FontInspectionResult } from '../../src/shared/parsers/fontInspector.js';
import { extractTranslatedProjectTexts } from '../../src/shared/fontAnalyzer.js';
import type {
  FontBuildManifestEntry,
  FontDiagnosticsReport,
  FontReferenceCategory,
  GameFontAsset,
  GameFontScanResult,
  GameProject,
  UserFontItem,
} from '../../src/shared/types.js';
import { listArchiveEntries } from './archiveService.js';
import type { QartuDatabase } from './database.js';
import { runUeHelper } from './locToolService.js';
import { assertExistingDirectory, assertPathInside } from './pathGuard.js';
import { appendAll } from '../../src/shared/arrayUtils.js';

interface UeHelperDiscoveredFontDto {
  path: string;
  assetName?: string;
  kind?: string;
  unrealClass?: string;
  storageKind?: string;
  assetCategory?: 'game' | 'engine';
  ueVersion?: string | null;
  exportClasses?: string[];
  hasFontAtlasTexture?: boolean;
  isOfflineAtlas?: boolean;
  companions?: string[];
  dependencies?: string[];
  referencedByAssets?: string[];
  compositeSubFaces?: string[];
  sizeBytes?: number;
  extracted?: boolean;
  extractedPreviewPath?: string | null;
  sourceHash?: string | null;
  warning?: string | null;
}

function sha256Hex(buf: Buffer | Uint8Array): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sanitizeFileBase(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'font';
}

export function isFallbackArchiveFontCandidatePath(itemPath: string, hasCompanionUfont = false): boolean {
  const lower = itemPath.replace(/\\/g, '/').toLowerCase();
  if (lower.endsWith('.ttf') || lower.endsWith('.otf') || lower.endsWith('.ufont')) {
    return true;
  }
  if (!lower.endsWith('.uasset')) {
    return false;
  }
  if (
    hasCompanionUfont ||
    lower.includes('/fonts/') ||
    lower.includes('/font/') ||
    lower.includes('fontface') ||
    lower.includes('compositefont') ||
    lower.includes('typeface') ||
    lower.includes('textstyle') ||
    lower.includes('fontstyle')
  ) {
    return true;
  }
  if (lower.includes('/5_ui/') || lower.includes('/ui/') || lower.includes('_ui/')) {
    const base = path.posix.basename(lower, '.uasset');
    if (/^(wbp_|bp_|t_|m_|mi_|mat_|tex_|sfx_|img_|bg_|w_|btn_|icon_|ui_widget|widget_)/i.test(base)) {
      return false;
    }
    return /(^|[/_-])(font|roboto|noto|arial|segoe|sans|serif|mono|typeface|fira|inter|barlow|cinzel|oswald|montserrat|ptsans|lato|ubuntu|bungee|tahoma|verdana|dejavu|bahnschrift|qahiri|wadik|helvetica|times|ofont|droid|calibri|impact|georgia|trebuchet|palatino|garamond|futura|avenir|source|rubik|nunito|poppins|raleway|open|bpg|sylfaen|alk|acad|subtitle|title|heading|header|dialogue|caption|hud_font|ui_font|mainfont|defaultfont)/i.test(
      base,
    );
  }
  return false;
}

function classifyReferenceCategory(refPath: string): FontReferenceCategory {
  const lower = refPath.toLowerCase();
  if (lower.includes('subtitle') || lower.includes('caption')) return 'subtitle';
  if (lower.includes('dialog') || lower.includes('convo') || lower.includes('voiceline')) return 'dialogue';
  if (lower.includes('setting') || lower.includes('option') || lower.includes('audio') || lower.includes('graphics') || lower.includes('video') || lower.includes('control')) return 'settings';
  if (lower.includes('pause') || lower.includes('esc_menu')) return 'pause';
  if (lower.includes('inventory') || lower.includes('item_slot') || lower.includes('backpack')) return 'inventory';
  if (lower.includes('loading') || lower.includes('splash') || lower.includes('loadscreen')) return 'loading';
  if (lower.includes('notif') || lower.includes('toast') || lower.includes('popup') || lower.includes('modal') || lower.includes('alert')) return 'notification';
  if (lower.includes('menu') || lower.includes('title') || lower.includes('lobby') || lower.includes('credits')) return 'menu';
  if (lower.includes('hud') || lower.includes('crosshair') || lower.includes('health')) return 'hud';
  if (lower.includes('/ui/') || lower.includes('_ui/') || lower.includes('5_ui/') || lower.includes('commonui') || lower.includes('style') || lower.includes('slate') || lower.includes('widget') || lower.includes('wbp_') || lower.includes('/w_')) return 'ui';
  return 'unknown';
}

export const GLOBAL_USER_FONTS_PROJECT_ID = 'global';

export function getUserFontsStorageDir(dataDir: string, projectId: string = GLOBAL_USER_FONTS_PROJECT_ID): string {
  const root = path.resolve(dataDir, 'user-fonts');
  fs.mkdirSync(root, { recursive: true });
  const projDir = assertPathInside(root, path.join(root, sanitizeFileBase(projectId || GLOBAL_USER_FONTS_PROJECT_ID)));
  fs.mkdirSync(projDir, { recursive: true });
  return projDir;
}

export function getExtractedFontCacheDir(dataDir: string, projectId: string): string {
  const root = path.resolve(dataDir, 'font-cache');
  fs.mkdirSync(root, { recursive: true });
  const projDir = assertPathInside(root, path.join(root, sanitizeFileBase(projectId || 'default')));
  fs.mkdirSync(projDir, { recursive: true });
  return projDir;
}

export function importUserFontBuffers(params: {
  dataDir: string;
  projectId?: string;
  files: Array<{ fileName: string; bytes: Buffer | Uint8Array }>;
  projectTexts?: string[];
  db: QartuDatabase;
}): {
  imported: UserFontItem[];
  skippedDuplicates: string[];
  rejected: Array<{ fileName: string; reason: string }>;
} {
  const globalDir = getUserFontsStorageDir(params.dataDir, GLOBAL_USER_FONTS_PROJECT_ID);
  const existing = params.db.getUserFonts();
  const existingHashes = new Set(existing.map((f) => f.sha256.toLowerCase()));

  const imported: UserFontItem[] = [];
  const skippedDuplicates: string[] = [];
  const rejected: Array<{ fileName: string; reason: string }> = [];

  for (const item of params.files) {
    const ext = path.extname(item.fileName).toLowerCase();
    if (ext === '.woff' || ext === '.woff2') {
      rejected.push({
        fileName: item.fileName,
        reason: `Web font format (${ext}) cannot be embedded directly into Unreal Engine builds; supply .ttf or .otf.`,
      });
      continue;
    }
    if (ext !== '.ttf' && ext !== '.otf') {
      rejected.push({
        fileName: item.fileName,
        reason: `Unsupported file type (${ext || 'unknown'}). Only TrueType (.ttf) and OpenType (.otf) are supported.`,
      });
      continue;
    }

    const buf = Buffer.isBuffer(item.bytes) ? item.bytes : Buffer.from(item.bytes);
    const inspection = inspectFontBinary(buf, params.projectTexts ?? []);
    if (!inspection.valid) {
      rejected.push({
        fileName: item.fileName,
        reason: inspection.error || 'Invalid TrueType/OpenType binary structure.',
      });
      continue;
    }

    const hash = sha256Hex(buf);
    if (existingHashes.has(hash)) {
      skippedDuplicates.push(item.fileName);
      continue;
    }
    existingHashes.add(hash);

    const safeBase = sanitizeFileBase(path.basename(item.fileName, ext));
    const storedName = `${safeBase}_${hash.slice(0, 8)}${ext}`;
    const storedPath = assertPathInside(globalDir, path.join(globalDir, storedName));
    fs.writeFileSync(storedPath, buf);

    const fontId = `ufont_${hash.slice(0, 12)}_${Date.now().toString(36)}`;
    const displayName =
      inspection.familyName && inspection.familyName !== 'Unknown Family'
        ? inspection.subfamilyName && inspection.subfamilyName !== 'Regular'
          ? `${inspection.familyName} ${inspection.subfamilyName}`
          : inspection.familyName
        : path.basename(item.fileName, ext);

    const record: UserFontItem = {
      id: fontId,
      projectId: GLOBAL_USER_FONTS_PROJECT_ID,
      name: displayName,
      fileName: path.basename(item.fileName),
      storedPath,
      format: ext === '.otf' ? 'otf' : 'ttf',
      sha256: hash,
      sizeBytes: buf.byteLength,
      license: inspection.license || 'Not embedded in font metadata',
      redistributable: inspection.metrics?.embeddingAllowed !== false,
      addedAt: new Date().toISOString(),
      inspection,
    };

    params.db.saveUserFont(record);
    imported.push(record);
  }

  return { imported, skippedDuplicates, rejected };
}

export function importUserFontFilesFromDisk(params: {
  dataDir: string;
  projectId?: string;
  filePaths: string[];
  projectTexts?: string[];
  db: QartuDatabase;
}): {
  imported: UserFontItem[];
  skippedDuplicates: string[];
  rejected: Array<{ fileName: string; reason: string }>;
} {
  const buffers: Array<{ fileName: string; bytes: Buffer }> = [];
  const rejectedEarly: Array<{ fileName: string; reason: string }> = [];

  for (const fp of params.filePaths) {
    const resolved = path.resolve(fp);
    const name = path.basename(resolved);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      rejectedEarly.push({ fileName: name, reason: 'File not found on disk.' });
      continue;
    }
    try {
      buffers.push({ fileName: name, bytes: fs.readFileSync(resolved) });
    } catch (err) {
      rejectedEarly.push({
        fileName: name,
        reason: err instanceof Error ? err.message : 'Unable to read font file.',
      });
    }
  }

  const res = importUserFontBuffers({
    dataDir: params.dataDir,
    projectId: params.projectId,
    files: buffers,
    projectTexts: params.projectTexts,
    db: params.db,
  });

  return {
    imported: res.imported,
    skippedDuplicates: res.skippedDuplicates,
    rejected: [...rejectedEarly, ...res.rejected],
  };
}

export function getGlobalFontUsage(params: {
  db: QartuDatabase;
}): Record<string, { totalAssignments: number; projects: Array<{ projectId: string; projectName: string; count: number }> }> {
  const usage: Record<
    string,
    { totalAssignments: number; projects: Array<{ projectId: string; projectName: string; count: number }> }
  > = {};

  for (const project of params.db.getProjects()) {
    const projectFonts = params.db.getFonts(project.id);
    const assignMap = params.db.getFontAssignments(project.id);
    const perFontCount = new Map<string, number>();
    const countedGameFontIds = new Set<string>();

    for (const gf of projectFonts) {
      countedGameFontIds.add(gf.id);
      const repId = gf.replacementFontId || assignMap[gf.id];
      if (!repId) continue;
      perFontCount.set(repId, (perFontCount.get(repId) ?? 0) + 1);
    }

    for (const [gfId, repId] of Object.entries(assignMap)) {
      if (countedGameFontIds.has(gfId) || !repId) continue;
      perFontCount.set(repId, (perFontCount.get(repId) ?? 0) + 1);
    }

    for (const [userFontId, count] of perFontCount.entries()) {
      if (!usage[userFontId]) {
        usage[userFontId] = { totalAssignments: 0, projects: [] };
      }
      usage[userFontId].totalAssignments += count;
      usage[userFontId].projects.push({
        projectId: project.id,
        projectName: project.name,
        count,
      });
    }
  }

  return usage;
}

export function migrateProjectUserFontsToGlobal(params: {
  dataDir: string;
  db: QartuDatabase;
}): {
  migratedCount: number;
  deduplicatedCount: number;
  remappedAssignments: number;
  warnings: string[];
} {
  const warnings: string[] = [];
  const allRows = params.db.getUserFonts();
  const userFontsRoot = path.resolve(params.dataDir, 'user-fonts');
  const globalDir = getUserFontsStorageDir(params.dataDir, GLOBAL_USER_FONTS_PROJECT_ID);

  let legacySubdirs: fs.Dirent[] = [];
  try {
    if (fs.existsSync(userFontsRoot)) {
      legacySubdirs = fs
        .readdirSync(userFontsRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name !== GLOBAL_USER_FONTS_PROJECT_ID);
    }
  } catch {
    legacySubdirs = [];
  }

  const rowsNeedingMigration = allRows.filter((row) => {
    if (row.projectId !== GLOBAL_USER_FONTS_PROJECT_ID) return true;
    if (!row.storedPath) return false;
    const resolved = path.resolve(row.storedPath);
    return !resolved.startsWith(globalDir + path.sep);
  });

  if (rowsNeedingMigration.length === 0 && legacySubdirs.length === 0) {
    return { migratedCount: 0, deduplicatedCount: 0, remappedAssignments: 0, warnings };
  }

  try {
    params.db.createDatabaseBackup();
  } catch (err) {
    warnings.push(
      `Pre-migration DB backup failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const globalBySha = new Map<string, UserFontItem>();
  for (const row of allRows) {
    if (row.projectId !== GLOBAL_USER_FONTS_PROJECT_ID) continue;
    const resolved = row.storedPath ? path.resolve(row.storedPath) : '';
    if (!resolved || !resolved.startsWith(globalDir + path.sep) || !fs.existsSync(resolved)) {
      continue;
    }
    const sha = (row.sha256 || sha256Hex(fs.readFileSync(resolved))).toLowerCase();
    if (!globalBySha.has(sha)) {
      globalBySha.set(sha, row);
    }
  }

  const idRemap = new Map<string, string>();
  let migratedCount = 0;
  let deduplicatedCount = 0;

  for (const item of rowsNeedingMigration) {
    const srcPath = item.storedPath ? path.resolve(item.storedPath) : '';
    const hasSrcFile = Boolean(srcPath && fs.existsSync(srcPath) && fs.statSync(srcPath).isFile());

    if (!hasSrcFile) {
      const sha = item.sha256?.toLowerCase();
      const existingGlobal = sha ? globalBySha.get(sha) : undefined;
      if (existingGlobal) {
        idRemap.set(item.id, existingGlobal.id);
        params.db.deleteUserFont(item.id);
        deduplicatedCount += 1;
      } else {
        params.db.saveUserFont({
          ...item,
          projectId: GLOBAL_USER_FONTS_PROJECT_ID,
        });
        migratedCount += 1;
        warnings.push(`Migrated global metadata for "${item.name}" without source binary on disk.`);
      }
      continue;
    }

    const srcBytes = fs.readFileSync(srcPath);
    const actualSha = sha256Hex(srcBytes).toLowerCase();
    const existingGlobal = globalBySha.get(actualSha);

    if (existingGlobal && existingGlobal.id !== item.id && existingGlobal.storedPath && fs.existsSync(existingGlobal.storedPath)) {
      const canonicalSha = sha256Hex(fs.readFileSync(existingGlobal.storedPath)).toLowerCase();
      if (canonicalSha === actualSha) {
        idRemap.set(item.id, existingGlobal.id);
        params.db.deleteUserFont(item.id);
        try {
          const safeSrc = assertPathInside(userFontsRoot, srcPath);
          if (safeSrc !== path.resolve(existingGlobal.storedPath) && fs.existsSync(safeSrc)) {
            fs.unlinkSync(safeSrc);
          }
        } catch {
          // Leave external files untouched
        }
        deduplicatedCount += 1;
        continue;
      }
    }

    const ext = path.extname(item.fileName || srcPath).toLowerCase() === '.otf' ? '.otf' : '.ttf';
    const safeBase = sanitizeFileBase(path.basename(item.fileName || srcPath, ext));
    const destName = `${safeBase}_${actualSha.slice(0, 8)}${ext}`;
    const destPath = assertPathInside(globalDir, path.join(globalDir, destName));

    if (path.resolve(srcPath) !== destPath) {
      const tmpDest = `${destPath}.tmp`;
      fs.writeFileSync(tmpDest, srcBytes);
      fs.renameSync(tmpDest, destPath);
    }

    const writtenSha = sha256Hex(fs.readFileSync(destPath)).toLowerCase();
    if (writtenSha !== actualSha) {
      warnings.push(`SHA-256 verification failed while migrating "${item.name}"; kept original file.`);
      continue;
    }

    const migratedRecord: UserFontItem = {
      ...item,
      projectId: GLOBAL_USER_FONTS_PROJECT_ID,
      storedPath: destPath,
      sha256: actualSha,
      sizeBytes: srcBytes.byteLength,
    };
    params.db.saveUserFont(migratedRecord);
    if (!globalBySha.has(actualSha)) {
      globalBySha.set(actualSha, migratedRecord);
    }
    migratedCount += 1;

    try {
      const safeSrc = assertPathInside(userFontsRoot, srcPath);
      if (safeSrc !== destPath && fs.existsSync(safeSrc)) {
        fs.unlinkSync(safeSrc);
      }
    } catch {
      // Never touch files outside user-fonts root
    }
  }

  // Import/deduplicate any orphaned .ttf/.otf binaries left inside legacy project subdirectories
  for (const subdir of legacySubdirs) {
    const dirPath = path.join(userFontsRoot, subdir.name);
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(dirPath);
    } catch {
      continue;
    }
    for (const fileName of entries) {
      const fullPath = path.join(dirPath, fileName);
      const ext = path.extname(fileName).toLowerCase();
      if (ext !== '.ttf' && ext !== '.otf') continue;
      try {
        if (!fs.statSync(fullPath).isFile()) continue;
        const buf = fs.readFileSync(fullPath);
        const sha = sha256Hex(buf).toLowerCase();
        if (globalBySha.has(sha)) {
          fs.unlinkSync(fullPath);
          deduplicatedCount += 1;
          continue;
        }
        const imported = importUserFontBuffers({
          dataDir: params.dataDir,
          files: [{ fileName, bytes: buf }],
          db: params.db,
        });
        if (imported.imported[0]) {
          globalBySha.set(sha, imported.imported[0]);
          fs.unlinkSync(fullPath);
          migratedCount += 1;
        } else if (imported.skippedDuplicates.length > 0) {
          fs.unlinkSync(fullPath);
          deduplicatedCount += 1;
        }
      } catch {
        // Skip unreadable files
      }
    }
    try {
      if (fs.existsSync(dirPath) && fs.readdirSync(dirPath).length === 0) {
        fs.rmdirSync(dirPath);
      }
    } catch {
      // Ignore cleanup errors on non-empty directories
    }
  }

  let remappedAssignments = 0;
  if (idRemap.size > 0) {
    for (const project of params.db.getProjects()) {
      const projectFonts = params.db.getFonts(project.id);
      let projectFontsChanged = false;
      const updatedFonts = projectFonts.map((gf) => {
        const mapped = gf.replacementFontId ? idRemap.get(gf.replacementFontId) : undefined;
        if (!mapped || mapped === gf.replacementFontId) return gf;
        projectFontsChanged = true;
        remappedAssignments += 1;
        params.db.setFontAssignment(project.id, gf.id, mapped);
        return { ...gf, replacementFontId: mapped };
      });
      if (projectFontsChanged) {
        params.db.saveFonts(project.id, updatedFonts);
      }

      const assignMap = params.db.getFontAssignments(project.id);
      for (const [gfId, repId] of Object.entries(assignMap)) {
        const mapped = idRemap.get(repId);
        if (mapped && mapped !== repId) {
          params.db.setFontAssignment(project.id, gfId, mapped);
          remappedAssignments += 1;
        }
      }
    }
  }

  return { migratedCount, deduplicatedCount, remappedAssignments, warnings };
}

export function deleteUserFontSafely(params: {
  dataDir: string;
  projectId?: string;
  fontId: string;
  db: QartuDatabase;
}): { deleted: boolean; clearedAssignments: number } {
  const list = params.db.getUserFonts();
  const target = list.find((u) => u.id === params.fontId);
  if (!target) return { deleted: false, clearedAssignments: 0 };

  let clearedAssignments = 0;
  const projectIdsToScan = new Set<string>(params.db.getProjects().map((p) => p.id));
  if (params.projectId && params.projectId !== GLOBAL_USER_FONTS_PROJECT_ID) {
    projectIdsToScan.add(params.projectId);
  }

  for (const pid of projectIdsToScan) {
    const fonts = params.db.getFonts(pid);
    const clearedIdsInProject = new Set<string>();
    let changed = false;
    const updatedFonts = fonts.map((f) => {
      if (f.replacementFontId !== params.fontId) return f;
      changed = true;
      clearedAssignments += 1;
      clearedIdsInProject.add(f.id);
      params.db.setFontAssignment(pid, f.id, null);
      const next: GameFontAsset = {
        ...f,
        replacementFontId: undefined,
        rebuildValidated: false,
        rebuiltOutputPath: undefined,
      };
      const wf = computeFontWorkflowStatus(next, undefined);
      return {
        ...next,
        status: wf === 'unsupported_structure' ? ('unsupported' as const) : ('needs_replacement' as const),
        workflowStatus: wf,
      };
    });
    if (changed) {
      params.db.saveFonts(pid, updatedFonts);
    }

    const assignMap = params.db.getFontAssignments(pid);
    for (const [gfId, repId] of Object.entries(assignMap)) {
      if (repId === params.fontId) {
        params.db.setFontAssignment(pid, gfId, null);
        if (!clearedIdsInProject.has(gfId)) {
          clearedAssignments += 1;
        }
      }
    }
  }

  // Delete managed copy only if inside dataDir/user-fonts (never touch user original outside app storage)
  try {
    const userFontsRoot = path.resolve(params.dataDir, 'user-fonts');
    if (target.storedPath) {
      const safePath = assertPathInside(userFontsRoot, target.storedPath);
      if (fs.existsSync(safePath)) fs.unlinkSync(safePath);
    }
  } catch {
    // Ignore file unlink errors cleanly
  }

  params.db.deleteUserFont(params.fontId);
  return { deleted: true, clearedAssignments };
}

function isPathInsideRoot(targetResolved: string, rootResolved: string): boolean {
  const normTarget = process.platform === 'win32' ? targetResolved.toLowerCase() : targetResolved;
  const normRoot = process.platform === 'win32' ? rootResolved.toLowerCase() : rootResolved;
  return normTarget === normRoot || normTarget.startsWith(normRoot + path.sep);
}

function hasDirectSfntHeader(buf: Buffer): boolean {
  if (buf.length < 16) return false;
  const isTtf = buf[0] === 0x00 && buf[1] === 0x01 && buf[2] === 0x00 && buf[3] === 0x00;
  const isOtf = buf[0] === 0x4f && buf[1] === 0x54 && buf[2] === 0x54 && buf[3] === 0x4f;
  return isTtf || isOtf;
}

export function extractSfntSliceNode(raw: Buffer): Buffer | null {
  const sfntOffset = findSfntOffsetNode(raw);
  if (sfntOffset < 0 || sfntOffset + 12 > raw.length) return null;
  const numTables = (raw[sfntOffset + 4] << 8) | raw[sfntOffset + 5];
  if (numTables < 4 || numTables > 128 || sfntOffset + 12 + numTables * 16 > raw.length) {
    return null;
  }
  let maxEnd = sfntOffset + 12 + numTables * 16;
  let hasCmap = false;
  for (let i = 0; i < numTables; i += 1) {
    const rec = sfntOffset + 12 + i * 16;
    const tag = raw.subarray(rec, rec + 4).toString('ascii');
    if (tag === 'cmap') hasCmap = true;
    const offset = raw.readUInt32BE(rec + 8);
    const len = raw.readUInt32BE(rec + 12);
    const tableEnd = sfntOffset + offset + len;
    if (tableEnd > maxEnd && tableEnd <= raw.length) {
      maxEnd = tableEnd;
    }
  }
  if (!hasCmap || maxEnd - sfntOffset < 128) return null;
  return raw.subarray(sfntOffset, maxEnd);
}

export function readSafeFontPreviewBytes(params: {
  dataDir: string;
  storedPath: string;
  projectId?: string;
  allowedExtraPaths?: string[];
  gameDir?: string;
}): Uint8Array | null {
  if (!params.storedPath) return null;
  const resolved = path.resolve(params.storedPath);
  const ext = path.extname(resolved).toLowerCase();
  const isFontExt = ext === '.ttf' || ext === '.otf' || ext === '.ufont';

  const userRoot = path.resolve(params.dataDir, 'user-fonts');
  const cacheRoot = path.resolve(params.dataDir, 'font-cache');
  const workspaceRoot = path.resolve(params.dataDir, 'workspaces');

  let allowed =
    isPathInsideRoot(resolved, userRoot) ||
    isPathInsideRoot(resolved, cacheRoot) ||
    (isFontExt && isPathInsideRoot(resolved, workspaceRoot));

  if (!allowed && isFontExt && params.gameDir) {
    allowed = isPathInsideRoot(resolved, path.resolve(params.gameDir));
  }

  if (!allowed && isFontExt && params.allowedExtraPaths?.length) {
    const normResolved = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    allowed = params.allowedExtraPaths.some((candidate) => {
      if (!candidate) return false;
      const normCand = process.platform === 'win32' ? path.resolve(candidate).toLowerCase() : path.resolve(candidate);
      return normCand === normResolved;
    });
  }

  if (!allowed || !fs.existsSync(resolved)) return null;
  try {
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return null;
    const raw = fs.readFileSync(resolved);
    if (ext === '.ufont' || !hasDirectSfntHeader(raw)) {
      const sliced = extractSfntSliceNode(raw);
      return sliced ? new Uint8Array(sliced) : null;
    }
    return new Uint8Array(raw);
  } catch {
    return null;
  }
}

export function makeFontAssetId(projectId: string, internalPath: string): string {
  const norm = internalPath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  const hash = crypto.createHash('sha1').update(`${projectId}::${norm}`).digest('hex').slice(0, 12);
  return `gfont_${hash}`;
}

export function inspectDiscoveredFontDtoToAsset(params: {
  projectId: string;
  dto: UeHelperDiscoveredFontDto;
  archivePath?: string;
  existing?: GameFontAsset;
  savedAssignedId?: string;
  projectTexts?: string[];
  scannedAt?: string;
}): GameFontAsset {
  const { dto, existing } = params;
  const normPath = dto.path.replace(/\\/g, '/').replace(/^\/+/, '');
  const id = makeFontAssetId(params.projectId, normPath);
  const scannedAt = params.scannedAt ?? new Date().toISOString();

  const previewPath = dto.extractedPreviewPath && fs.existsSync(dto.extractedPreviewPath) ? dto.extractedPreviewPath : undefined;
  let inspection = undefined;
  if (previewPath) {
    try {
      inspection = inspectFontBinary(fs.readFileSync(previewPath), params.projectTexts ?? []);
    } catch {
      inspection = undefined;
    }
  }

  const lower = normPath.toLowerCase();
  const format: GameFontAsset['format'] =
    dto.unrealClass === 'CompositeFont'
      ? 'composite'
      : lower.endsWith('.otf')
        ? 'otf'
        : lower.endsWith('.ttf')
          ? 'ttf'
          : lower.endsWith('.ufont')
            ? 'ufont'
            : 'uasset';

  const isOfflineAtlas = Boolean(dto.isOfflineAtlas || dto.storageKind === 'offline_atlas');
  const georgianCoveragePct = inspection?.valid ? inspection.overallGeorgianPct : 0;
  const hasGeorgianGlyphs = Boolean(inspection?.valid && inspection.mkhedruliComplete);
  const assignedId = params.savedAssignedId ?? existing?.replacementFontId;
  const refs = dto.referencedByAssets ?? [];
  const refCategories = Array.from(new Set(refs.map(classifyReferenceCategory)));

  const asset: GameFontAsset = {
    id,
    projectId: params.projectId,
    name: dto.assetName || path.basename(normPath),
    assetName: dto.assetName || path.basename(normPath, path.extname(normPath)),
    internalPath: normPath,
    format,
    sizeBytes: Number(dto.sizeBytes ?? 0),
    usedInGame: refs.length > 0 || dto.assetCategory !== 'engine',
    hasGeorgianGlyphs,
    georgianCoveragePct,
    missingCharsSample: inspection?.valid
      ? inspection.ranges.find((r) => r.id === 'basic')?.missingChars.slice(0, 14) ?? []
      : [],
    replacementFontId: assignedId,
    status: 'needs_replacement',
    adapterNote: dto.warning || undefined,
    inspection,
    assetCategory: dto.assetCategory ?? (lower.startsWith('engine/') || lower.includes('/engine/') ? 'engine' : 'game'),
    unrealClass: dto.unrealClass ?? (format === 'ttf' || format === 'otf' ? 'SFNT' : 'FontFace'),
    storageKind: (dto.storageKind as GameFontAsset['storageKind']) ?? (format === 'ufont' ? 'ufont_container' : format === 'ttf' || format === 'otf' ? 'standalone_sfnt' : 'embedded_fontface'),
    familyName: inspection?.valid ? inspection.familyName : undefined,
    subfamilyName: inspection?.valid ? inspection.subfamilyName : undefined,
    fontWeight: inspection?.metrics?.weightClass ?? 400,
    fontStyle: inspection?.metrics?.isItalic ? 'italic' : 'normal',
    isBold: inspection?.metrics?.isBold ?? false,
    isItalic: inspection?.metrics?.isItalic ?? false,
    extractionState: isOfflineAtlas ? 'unsupported' : dto.extracted || previewPath ? 'complete' : 'partial',
    isOfflineAtlas,
    isVariableFont: inspection?.metrics?.isVariableFont ?? false,
    referencedByAssets: refs,
    referencedCategories: refCategories,
    compositeSubFaces: (dto.compositeSubFaces ?? []).map((s, idx) => ({
      name: s,
      isPrimary: idx === 0,
    })),
    companions: dto.companions ?? [],
    extractedPreviewPath: previewPath,
    archivePath: params.archivePath,
    sourceHash: dto.sourceHash || undefined,
    rebuildValidated: existing?.rebuildValidated,
    rebuiltOutputPath: existing?.rebuiltOutputPath,
    lastScannedAt: scannedAt,
  };

  asset.compatibilityStatus = computeFontCompatibility(asset);
  asset.workflowStatus = computeFontWorkflowStatus(asset, assignedId);
  asset.status =
    asset.compatibilityStatus === 'unsupported'
      ? 'unsupported'
      : assignedId
        ? asset.rebuildValidated
          ? 'validated'
          : 'assigned'
        : hasGeorgianGlyphs
          ? 'validated'
          : 'needs_replacement';

  return asset;
}

export async function scanAndExtractProjectFonts(params: {
  dataDir: string;
  toolsDir: string;
  projectId: string;
  gameDir: string;
  aesKey?: string;
  projectTexts?: string[];
  db: QartuDatabase;
}): Promise<GameFontScanResult> {
  const gameDir = assertExistingDirectory(params.gameDir);
  const cacheDir = getExtractedFontCacheDir(params.dataDir, params.projectId);
  const scannedAt = new Date().toISOString();
  const warnings: string[] = [];
  const discoveredByPath = new Map<string, GameFontAsset>();
  const existingFonts = params.db.getFonts(params.projectId);
  const existingById = new Map(existingFonts.map((f) => [f.id, f]));
  const savedAssignments = params.db.getFontAssignments(params.projectId);
  let cue4ParseUsed = false;
  let sawLoose = false;
  let sawArchive = false;

  const registerDto = (dto: UeHelperDiscoveredFontDto, archivePath?: string) => {
    const normPath = dto.path.replace(/\\/g, '/').replace(/^\/+/, '');
    const key = normPath.toLowerCase();
    const id = makeFontAssetId(params.projectId, normPath);
    const asset = inspectDiscoveredFontDtoToAsset({
      projectId: params.projectId,
      dto,
      archivePath,
      existing: existingById.get(id),
      savedAssignedId: savedAssignments[id],
      projectTexts: params.projectTexts,
      scannedAt,
    });

    // Prefer entries with richer UAssetAPI / extracted preview data on collision
    const prev = discoveredByPath.get(key);
    if (!prev || (!prev.extractedPreviewPath && asset.extractedPreviewPath) || (prev.unrealClass === 'SFNT' && asset.unrealClass !== 'SFNT')) {
      discoveredByPath.set(key, asset);
    }
  };

  // 1. Loose font files & .uasset inspection via QartuUeHelper (or Node SFNT walk fallback)
  const looseHelperRes = await runUeHelper({
    toolsDir: params.toolsDir,
    mode: 'inspect-fonts',
    inputPath: gameDir,
    outputPath: cacheDir,
  });

  if (looseHelperRes.ok && looseHelperRes.stdout.trim()) {
    try {
      const parsed = JSON.parse(looseHelperRes.stdout) as { fonts?: UeHelperDiscoveredFontDto[] };
      for (const dto of parsed.fonts ?? []) {
        sawLoose = true;
        registerDto(dto);
      }
    } catch {
      warnings.push('Unable to parse QartuUeHelper loose font inspection output.');
    }
  } else {
    // Fallback loose walk for direct .ttf / .otf / .ufont files when QartuUeHelper isn't installed
    const stack = [gameDir];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      let dirEntries: fs.Dirent[];
      try {
        dirEntries = fs.readdirSync(cur, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const de of dirEntries) {
        const full = path.join(cur, de.name);
        if (de.isDirectory()) {
          if (de.name !== 'node_modules' && !de.name.startsWith('.')) stack.push(full);
          continue;
        }
        const ext = path.extname(de.name).toLowerCase();
        if (ext !== '.ttf' && ext !== '.otf' && ext !== '.ufont') continue;
        sawLoose = true;
        const rel = path.relative(gameDir, full).replace(/\\/g, '/');
        try {
          const buf = fs.readFileSync(full);
          let previewFile: string | null = null;
          if (ext === '.ttf' || ext === '.otf') {
            previewFile = assertPathInside(cacheDir, path.join(cacheDir, `${sanitizeFileBase(path.basename(rel, ext))}_${sha256Hex(Buffer.from(rel)).slice(0, 8)}${ext}`));
            fs.writeFileSync(previewFile, buf);
          } else {
            const sig = findSfntOffsetNode(buf);
            if (sig >= 0) {
              previewFile = assertPathInside(cacheDir, path.join(cacheDir, `${sanitizeFileBase(path.basename(rel, ext))}_${sha256Hex(Buffer.from(rel)).slice(0, 8)}.ttf`));
              fs.writeFileSync(previewFile, buf.subarray(sig));
            }
          }
          registerDto({
            path: rel,
            assetName: path.basename(rel, ext),
            unrealClass: ext === '.ufont' ? 'FontFace' : 'SFNT',
            storageKind: ext === '.ufont' ? 'ufont_container' : 'standalone_sfnt',
            assetCategory: rel.toLowerCase().startsWith('engine/') || rel.toLowerCase().includes('/engine/') ? 'engine' : 'game',
            sizeBytes: buf.byteLength,
            extracted: Boolean(previewFile),
            extractedPreviewPath: previewFile,
            sourceHash: sha256Hex(buf),
          });
        } catch {
          // ignore unreadable single font
        }
      }
    }
  }

  // 2. Archive (.pak / .utoc) font discovery via QartuUeHelper CUE4Parse
  const archiveReportPath = assertPathInside(cacheDir, path.join(cacheDir, 'archive-fonts-scan.json'));
  const archiveHelperRes = await runUeHelper({
    toolsDir: params.toolsDir,
    mode: 'scan-archive-fonts',
    inputPath: gameDir,
    outputPath: cacheDir,
    extraJsonPath: archiveReportPath,
    aesKey: params.aesKey,
  });

  if (archiveHelperRes.ok && fs.existsSync(archiveReportPath)) {
    cue4ParseUsed = true;
    try {
      const parsed = JSON.parse(fs.readFileSync(archiveReportPath, 'utf-8')) as {
        fonts?: UeHelperDiscoveredFontDto[];
        warnings?: string[];
      };
      for (const dto of parsed.fonts ?? []) {
        sawArchive = true;
        registerDto(dto, 'CUE4Parse');
      }
      if (parsed.warnings?.length) appendAll(warnings, parsed.warnings);
    } catch {
      warnings.push('Failed to read archive font scan JSON produced by QartuUeHelper.');
    }
  } else {
    // Fallback index scan via RePak / Retoc archive listing if QartuUeHelper didn't mount archives
    const archiveFiles: string[] = [];
    const stack = [gameDir];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      let entries: fs.Dirent[] = [];
      try {
        entries = fs.readdirSync(cur, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const de of entries) {
        const full = path.join(cur, de.name);
        if (de.isDirectory()) stack.push(full);
        else {
          const ext = path.extname(de.name).toLowerCase();
          if (ext === '.pak' || ext === '.utoc') archiveFiles.push(full);
        }
      }
    }
    for (const arch of archiveFiles.slice(0, 32)) {
      try {
        const listed = await listArchiveEntries(
          arch,
          params.toolsDir,
          `font_scan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          undefined,
          params.aesKey,
        );
        const ufontBases = new Set(
          listed.entries
            .filter((it) => it.path.toLowerCase().endsWith('.ufont'))
            .map((it) => it.path.toLowerCase().slice(0, -6)),
        );
        for (const item of listed.entries) {
          const lower = item.path.toLowerCase();
          const noUasset = lower.endsWith('.uasset') ? lower.slice(0, -7) : '';
          const hasCompanionUfont = noUasset ? ufontBases.has(noUasset) : false;
          if (isFallbackArchiveFontCandidatePath(item.path, hasCompanionUfont)) {
            sawArchive = true;
            const isCompHint = lower.includes('compositefont') || lower.includes('textstyle') || lower.includes('fontstyle');
            registerDto(
              {
                path: item.path,
                assetName: path.basename(item.path, path.extname(item.path)),
                unrealClass:
                  lower.endsWith('.ttf') || lower.endsWith('.otf')
                    ? 'SFNT'
                    : isCompHint
                      ? 'CompositeFont'
                      : 'FontFace',
                storageKind:
                  lower.endsWith('.ufont') || hasCompanionUfont
                    ? 'ufont_container'
                    : lower.endsWith('.ttf') || lower.endsWith('.otf')
                      ? 'standalone_sfnt'
                      : isCompHint
                        ? 'composite_font'
                        : 'embedded_fontface',
                companions: hasCompanionUfont ? [item.path.replace(/\.uasset$/i, '.ufont')] : undefined,
                assetCategory: lower.includes('/engine/') || lower.startsWith('engine/') ? 'engine' : 'game',
                sizeBytes: item.uncompressedSizeBytes ?? item.sizeBytes ?? 0,
                extracted: false,
                warning: 'Indexed inside Unreal archive; install QartuUeHelper (CUE4Parse) on Windows to extract glyph preview.',
              },
              path.basename(arch),
            );
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`Fallback archive font scan skipped "${path.basename(arch)}": ${msg}`);
      }
    }
  }

  const fonts = Array.from(discoveredByPath.values()).sort((a, b) => {
    if ((a.assetCategory ?? 'game') !== (b.assetCategory ?? 'game')) {
      return (a.assetCategory ?? 'game') === 'game' ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });

  params.db.saveFonts(params.projectId, fonts);

  const sourceMode: GameFontScanResult['sourceMode'] =
    sawLoose && sawArchive ? 'mixed' : sawArchive ? 'archives' : 'game_dir';

  return {
    fonts,
    scannedAt,
    sourceMode,
    cue4ParseUsed,
    warnings,
  };
}

export function findSfntOffsetNode(buf: Buffer): number {
  for (let i = 0; i <= buf.length - 16; i += 1) {
    const isTtf = buf[i] === 0x00 && buf[i + 1] === 0x01 && buf[i + 2] === 0x00 && buf[i + 3] === 0x00;
    const isOtf = buf[i] === 0x4f && buf[i + 1] === 0x54 && buf[i + 2] === 0x54 && buf[i + 3] === 0x4f;
    if (!isTtf && !isOtf) continue;
    const numTables = (buf[i + 4] << 8) | buf[i + 5];
    if (numTables >= 4 && numTables <= 64 && i + 12 + numTables * 16 <= buf.length) {
      return i;
    }
  }
  return -1;
}

const projectFontInspectCache = new Map<string, FontInspectionResult>();

/**
 * Re-inspects UserFontItem binaries against current translated project texts (cached by binary SHA-256 + text digest)
 * so projectMissingChars and projectMissingMtavruli never go stale when translations are added after font import.
 */
export function inspectUserFontsForProjectTexts(
  userFonts: UserFontItem[],
  projectTexts: string[],
): UserFontItem[] {
  if (!userFonts.length || !projectTexts.length) return userFonts;
  const h = crypto.createHash('sha1');
  for (const t of projectTexts) {
    h.update(t);
    h.update('\0');
  }
  const textsDigest = h.digest('hex').slice(0, 16);

  return userFonts.map((item) => {
    const cacheKey = `${item.sha256 || item.id}::${textsDigest}`;
    const cached = projectFontInspectCache.get(cacheKey);
    if (cached) {
      return { ...item, inspection: cached };
    }
    try {
      if (item.storedPath && fs.existsSync(item.storedPath)) {
        const fresh = inspectFontBinary(fs.readFileSync(item.storedPath), projectTexts);
        if (fresh.valid) {
          if (projectFontInspectCache.size >= 128) {
            const oldestKey = projectFontInspectCache.keys().next().value;
            if (oldestKey) projectFontInspectCache.delete(oldestKey);
          }
          projectFontInspectCache.set(cacheKey, fresh);
          return { ...item, inspection: fresh };
        }
      }
    } catch {
      // Ignore unreadable font binary; fall back to stored inspection
    }
    return item;
  });
}

export async function rebuildAssignedFontsForBuild(params: {
  dataDir: string;
  toolsDir: string;
  stageDir: string;
  gameDir?: string;
  projectId: string;
  fonts: GameFontAsset[];
  db: QartuDatabase;
  project?: GameProject | null;
  projectRootPrefix?: string;
  projectTexts?: string[];
  syncEngineFontFaces?: boolean;
}): Promise<{
  replacements: FontBuildManifestEntry[];
  warnings: string[];
  stagedRelativeFiles: string[];
}> {
  const rawUserFonts = params.db.getUserFonts(params.projectId);
  const projectTexts = params.projectTexts ?? [];
  const userFonts = inspectUserFontsForProjectTexts(rawUserFonts, projectTexts);
  const replacements: FontBuildManifestEntry[] = [];
  const warnings: string[] = [];
  const stagedRelativeFiles: string[] = [];
  const syncEngineFontFaces = params.syncEngineFontFaces !== false;

  const projectRoot =
    params.projectRootPrefix || determineProjectRootPrefix(params.project, params.fonts);
  const compositeChildrenById = resolveCompositeSubFaces(params.fonts);
  const fontById = new Map(params.fonts.map((f) => [f.id, f]));
  const fontByLowerPath = new Map<string, GameFontAsset>();
  const fontByPkgKey = new Map<string, GameFontAsset>();
  for (const f of params.fonts) {
    const low = f.internalPath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
    fontByLowerPath.set(low, f);
    const pkgKey = normalizeAssetPackagePath(low);
    if (!fontByPkgKey.has(pkgKey)) fontByPkgKey.set(pkgKey, f);
    for (const comp of f.companions ?? []) {
      const compLow = comp.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
      if (!fontByLowerPath.has(compLow)) fontByLowerPath.set(compLow, f);
    }
  }

  const toSourceCategory = (internalPath: string, assetCategory?: string): FontBuildManifestEntry['sourceCategory'] => {
    const cat = classifyPakResourceCategory(internalPath);
    if (cat === '5_ui_font' || cat === 'engine_fontface' || cat === 'slate_font' || cat === 'legacy_slate_font') {
      return cat;
    }
    return assetCategory === 'engine' ? 'engine_font' : 'game_font';
  };

  const assignedFonts = params.fonts.filter((f) => Boolean(f.replacementFontId) && !f.isStale);

  const buildStatusPatch = new Map<
    string,
    {
      lastBuildStatus: 'rebuilt' | 'validated' | 'skipped' | 'failed';
      lastBuildError?: string;
      lastBuildMethod: FontBuildManifestEntry['rebuiltMethod'];
      rebuildValidated: boolean;
      rebuiltOutputPath?: string;
    }
  >();

  // Expand effective build jobs: direct assigned fonts + any unassigned sub-faces referenced by an assigned CompositeFont
  // + matching EngineFonts/Faces/*.ufont / Slate/Old/Tiles/*.ttf companions when their Slate font is assigned.
  const jobMap = new Map<
    string,
    { font: GameFontAsset; replacementFontId: string; viaCompositeName?: string; viaCompanionPath?: string }
  >();
  const assignedComposites: GameFontAsset[] = [];

  for (const gf of assignedFonts) {
    const isComposite =
      gf.format === 'composite' || gf.storageKind === 'composite_font' || gf.unrealClass === 'CompositeFont';
    if (isComposite) {
      assignedComposites.push(gf);
      const childIds = compositeChildrenById.get(gf.id) ?? [];
      for (const cid of childIds) {
        const child = fontById.get(cid);
        if (!child) continue;
        // Preserve explicit child assignment; otherwise inherit parent CompositeFont assignment
        if (!child.replacementFontId && !child.noReplacementNeeded && !jobMap.has(child.id)) {
          jobMap.set(child.id, {
            font: child,
            replacementFontId: gf.replacementFontId!,
            viaCompositeName: gf.assetName || gf.name,
          });
        }
      }
    } else {
      jobMap.set(gf.id, { font: gf, replacementFontId: gf.replacementFontId! });
    }
  }

  // Auto-sync Engine FontFace / legacy Slate tile companions when the corresponding Slate TTF is assigned
  // (never overrides explicit custom assignments or noReplacementNeeded flags).
  if (syncEngineFontFaces && userFonts.length > 0) {
    for (const { slatePath, engineFacePath } of SLATE_TO_ENGINE_FONTFACE_MAP) {
      const slateFont =
        fontByLowerPath.get(slatePath.toLowerCase()) ??
        fontByPkgKey.get(normalizeAssetPackagePath(slatePath));
      const engineFaceFont =
        fontByLowerPath.get(engineFacePath.toLowerCase()) ??
        fontByPkgKey.get(normalizeAssetPackagePath(engineFacePath));
      if (!slateFont?.replacementFontId || !engineFaceFont || engineFaceFont.isStale) continue;
      if (engineFaceFont.replacementFontId || engineFaceFont.noReplacementNeeded || jobMap.has(engineFaceFont.id)) {
        continue;
      }
      if (engineFaceFont.hasGeorgianGlyphs && engineFaceFont.inspection?.mtavruliComplete) {
        continue;
      }
      const matched = selectStyleMatchedUserFont(engineFaceFont, slateFont.replacementFontId, userFonts);
      const targetRepId = matched?.id ?? slateFont.replacementFontId;
      jobMap.set(engineFaceFont.id, {
        font: engineFaceFont,
        replacementFontId: targetRepId,
        viaCompanionPath: slateFont.internalPath,
      });
    }
  }

  // Helper to resolve staged path inside Unreal PAK stage
  const toStagedRel = (internalPath: string): string => {
    const cleanRel = internalPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const lowerRel = cleanRel.toLowerCase();
    if (lowerRel.startsWith('engine/') || lowerRel.startsWith(`${projectRoot.toLowerCase()}/`)) {
      return cleanRel;
    }
    if (lowerRel.startsWith('content/') || lowerRel.startsWith('fonts/')) {
      return path.posix.join(projectRoot, cleanRel);
    }
    return path.posix.join(projectRoot, 'Content', 'Fonts', path.basename(cleanRel));
  };

  // Pre-extract archive-only .uasset/.uexp/.ubulk/.ufont files via QartuUeHelper so rebuild-font can patch them
  const extractedTempRoot = path.join(
    params.dataDir,
    'tmp_font_extract',
    `${params.projectId}_${Date.now().toString(36)}`,
  );
  const extractedFileByNormPath = new Map<string, string>();
  const archiveExtractTargets = new Set<string>();
  if (params.gameDir && fs.existsSync(params.gameDir)) {
    for (const { font } of jobMap.values()) {
      const cleanRel = font.internalPath.replace(/\\/g, '/').replace(/^\/+/, '');
      const lowerRel = cleanRel.toLowerCase();
      if (!lowerRel.endsWith('.uasset')) continue;
      const stagedRel = toStagedRel(cleanRel);
      const looseExists =
        fs.existsSync(path.join(params.gameDir, cleanRel)) ||
        fs.existsSync(path.join(params.gameDir, stagedRel));
      if (!looseExists) {
        archiveExtractTargets.add(cleanRel);
      }
    }
  }

  if (archiveExtractTargets.size > 0 && params.gameDir) {
    try {
      const aesKey = (params.project as { aesKey?: string } | null | undefined)?.aesKey;
      const extRes = await runUeHelper({
        toolsDir: params.toolsDir,
        mode: 'extract-archive-font-assets',
        inputPath: params.gameDir,
        outputPath: extractedTempRoot,
        extraArgs: Array.from(archiveExtractTargets),
        aesKey,
      });
      if (extRes.ok) {
        const parsed = JSON.parse(extRes.stdout) as { files?: string[] };
        for (const fPath of parsed.files ?? []) {
          if (fPath.toLowerCase().endsWith('.uasset') && fs.existsSync(fPath)) {
            const rel = path.relative(extractedTempRoot, fPath).replace(/\\/g, '/');
            extractedFileByNormPath.set(normalizeAssetPackagePath(rel), fPath);
          }
        }
      }
    } catch {
      // Non-fatal: individual fonts without extracted files will report honest technical errors below
    }
  }

  const validatedByFontId = new Map<string, boolean>();

  try {
    for (const { font: gFont, replacementFontId: repId, viaCompositeName, viaCompanionPath } of jobMap.values()) {
      const userFont = userFonts.find((u) => u.id === repId);
      const compat = computeFontCompatibility(gFont);
      const cleanRel = gFont.internalPath.replace(/\\/g, '/').replace(/^\/+/, '');
      const stagedRel = toStagedRel(cleanRel);
      const sourceCategory = toSourceCategory(cleanRel, gFont.assetCategory);
      const depPaths = [viaCompositeName, viaCompanionPath].filter((x): x is string => Boolean(x));

      if (compat === 'unsupported' || gFont.isOfflineAtlas) {
        const msg = `${gFont.name}: Offline/unsupported Unreal bitmap font cannot be rebuilt.`;
        warnings.push(msg);
        buildStatusPatch.set(gFont.id, {
          lastBuildStatus: 'skipped',
          lastBuildError: msg,
          lastBuildMethod: 'skipped_unsupported',
          rebuildValidated: false,
        });
        replacements.push({
          gameFontId: gFont.id,
          gameFontName: gFont.name,
          originalInternalPath: gFont.internalPath,
          originalFormat: gFont.format,
          unrealClass: gFont.unrealClass,
          storageKind: gFont.storageKind,
          replacementFontId: repId,
          replacementFontName: userFont?.name ?? repId,
          replacementFormat: userFont?.format ?? 'curated',
          outputRelativePath: gFont.internalPath,
          rebuiltMethod: 'skipped_unsupported',
          dependencyPaths: depPaths.length > 0 ? depPaths : undefined,
          sourceCategory,
          pipelineState: 'skipped',
          omissionReason: msg,
          stageLost: 'rebuild',
          status: 'skipped',
          validated: false,
          warning: msg,
        });
        validatedByFontId.set(gFont.id, false);
        continue;
      }

      if (!userFont || !userFont.storedPath || !fs.existsSync(userFont.storedPath)) {
        const msg = `${gFont.name}: Replacement "${repId}" has no local .ttf/.otf file in My Fonts to package into build.`;
        warnings.push(msg);
        buildStatusPatch.set(gFont.id, {
          lastBuildStatus: 'failed',
          lastBuildError: msg,
          lastBuildMethod: 'skipped_unsupported',
          rebuildValidated: false,
        });
        replacements.push({
          gameFontId: gFont.id,
          gameFontName: gFont.name,
          originalInternalPath: gFont.internalPath,
          originalFormat: gFont.format,
          unrealClass: gFont.unrealClass,
          storageKind: gFont.storageKind,
          replacementFontId: repId,
          replacementFontName: userFont?.name ?? repId,
          replacementFormat: userFont?.format ?? 'curated',
          outputRelativePath: gFont.internalPath,
          rebuiltMethod: 'skipped_unsupported',
          dependencyPaths: depPaths.length > 0 ? depPaths : undefined,
          sourceCategory,
          pipelineState: 'failed',
          omissionReason: msg,
          stageLost: 'rebuild',
          status: 'failed',
          validated: false,
          warning: msg,
        });
        validatedByFontId.set(gFont.id, false);
        continue;
      }

      const repBytes = fs.readFileSync(userFont.storedPath);
      const repCheck = inspectFontBinary(repBytes, projectTexts);
      if (!repCheck.valid) {
        const msg = `${gFont.name}: Replacement font binary failed SFNT validation (${repCheck.error ?? 'corrupt'}).`;
        warnings.push(msg);
        buildStatusPatch.set(gFont.id, {
          lastBuildStatus: 'failed',
          lastBuildError: msg,
          lastBuildMethod: 'skipped_unsupported',
          rebuildValidated: false,
        });
        replacements.push({
          gameFontId: gFont.id,
          gameFontName: gFont.name,
          originalInternalPath: gFont.internalPath,
          originalFormat: gFont.format,
          unrealClass: gFont.unrealClass,
          storageKind: gFont.storageKind,
          replacementFontId: repId,
          replacementFontName: userFont.name,
          replacementFormat: userFont.format,
          outputRelativePath: gFont.internalPath,
          rebuiltMethod: 'skipped_unsupported',
          dependencyPaths: depPaths.length > 0 ? depPaths : undefined,
          sourceCategory,
          pipelineState: 'failed',
          omissionReason: msg,
          stageLost: 'rebuild',
          status: 'failed',
          validated: false,
          warning: msg,
        });
        validatedByFontId.set(gFont.id, false);
        continue;
      }

      const lowerRel = cleanRel.toLowerCase();
      const isDirectSfnt = lowerRel.endsWith('.ttf') || lowerRel.endsWith('.otf');
      const isUfont = lowerRel.endsWith('.ufont');

      if (isDirectSfnt || isUfont) {
        const outPath = assertPathInside(params.stageDir, path.join(params.stageDir, stagedRel));
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, repBytes);

        const outBytes = fs.readFileSync(outPath);
        const verify = inspectFontBinary(outBytes, projectTexts);
        const validated = verify.valid;
        const method: FontBuildManifestEntry['rebuiltMethod'] = isUfont ? 'ufont_sfnt_replace' : 'sfnt_direct';
        if (validated) stagedRelativeFiles.push(stagedRel);
        else warnings.push(`${gFont.name}: Re-read validation failed after staging ${stagedRel}.`);

        const noteParts: string[] = [];
        if (viaCompositeName) noteParts.push(`Rebuilt via CompositeFont "${viaCompositeName}".`);
        if (viaCompanionPath) noteParts.push(`Auto-synced from Slate companion "${viaCompanionPath}".`);
        if (verify.projectMissingMtavruli && verify.projectMissingMtavruli.length > 0) {
          const mtavMsg = `${gFont.name}: Rebuilt font "${userFont.name}" is missing ${verify.projectMissingMtavruli.length} Mtavruli code point(s) used in project texts (${verify.projectMissingMtavruli.slice(0, 6).join(', ')}).`;
          noteParts.push(mtavMsg);
          warnings.push(mtavMsg);
        }

        const outputSha256 = sha256Hex(outBytes);
        buildStatusPatch.set(gFont.id, {
          lastBuildStatus: validated ? 'validated' : 'failed',
          lastBuildError: validated ? undefined : 'Post-write SFNT validation failed.',
          lastBuildMethod: method,
          rebuildValidated: validated,
          rebuiltOutputPath: validated ? stagedRel : undefined,
        });
        replacements.push({
          gameFontId: gFont.id,
          gameFontName: gFont.name,
          originalInternalPath: gFont.internalPath,
          originalFormat: gFont.format,
          unrealClass: gFont.unrealClass,
          storageKind: gFont.storageKind,
          replacementFontId: repId,
          replacementFontName: userFont.name,
          replacementFormat: userFont.format,
          outputRelativePath: stagedRel,
          rebuiltMethod: method,
          dependencyPaths: depPaths.length > 0 ? depPaths : undefined,
          outputSha256,
          sizeBytes: outBytes.length,
          familyName: verify.valid ? verify.familyName : undefined,
          subfamilyName: verify.valid ? verify.subfamilyName : undefined,
          weightClass: verify.metrics?.weightClass,
          isBold: verify.metrics?.isBold,
          isItalic: verify.metrics?.isItalic,
          mkhedruliCount: verify.mkhedruliCount,
          asomtavruliCount: verify.asomtavruliCount,
          mtavruliCount: verify.mtavruliCount,
          nuskhuriCount: verify.nuskhuriCount,
          projectMissingMtavruli: verify.projectMissingMtavruli,
          sourceCategory,
          pipelineState: validated ? 'validated' : 'failed',
          omissionReason: validated ? undefined : 'Post-write SFNT validation failed.',
          stageLost: validated ? undefined : 'rebuild',
          status: validated ? 'validated' : 'failed',
          validated,
          warning: noteParts.length > 0 ? noteParts.join(' ') : undefined,
        });
        validatedByFontId.set(gFont.id, validated);
        continue;
      }

      const normClean = normalizeAssetPackagePath(cleanRel);
      const looseOrigPath =
        params.gameDir && fs.existsSync(path.join(params.gameDir, cleanRel))
          ? path.join(params.gameDir, cleanRel)
          : params.gameDir && fs.existsSync(path.join(params.gameDir, stagedRel))
            ? path.join(params.gameDir, stagedRel)
            : undefined;
      const origDiskPath = looseOrigPath || extractedFileByNormPath.get(normClean);

      const hasKnownUfontCompanion =
        gFont.storageKind === 'ufont_container' ||
        Boolean(gFont.companions?.some((c) => c.toLowerCase().endsWith('.ufont'))) ||
        Boolean(origDiskPath && fs.existsSync(origDiskPath.replace(/\.uasset$/i, '.ufont')));

      const ufontRel = stagedRel.replace(/\.uasset$/i, '.ufont');
      const outUfontPath = assertPathInside(params.stageDir, path.join(params.stageDir, ufontRel));
      fs.mkdirSync(path.dirname(outUfontPath), { recursive: true });

      let helperMethod: FontBuildManifestEntry['rebuiltMethod'] = 'ufont_sfnt_replace';
      let validated = false;
      let outputRel = hasKnownUfontCompanion ? ufontRel : stagedRel;
      let outputSha256: string | undefined;
      let outputSizeBytes: number | undefined;
      let outputInspection = repCheck;
      let entryWarning: string | undefined;

      if (origDiskPath) {
        const outUassetPath = assertPathInside(params.stageDir, path.join(params.stageDir, stagedRel));
        fs.mkdirSync(path.dirname(outUassetPath), { recursive: true });
        const helperRes = await runUeHelper({
          toolsDir: params.toolsDir,
          mode: 'rebuild-font',
          inputPath: origDiskPath,
          extraJsonPath: userFont.storedPath,
          outputPath: outUassetPath,
        });
        if (helperRes.ok) {
          try {
            const parsed = JSON.parse(helperRes.stdout) as {
              validated?: boolean;
              method?: string;
              outputPath?: string;
              stagedPaths?: string[];
            };
            validated = Boolean(parsed.validated);
            if (parsed.method === 'uasset_inline_sfnt_replace') {
              helperMethod = 'uasset_inline_sfnt_replace';
            } else if (parsed.method === 'uasset_fontface_rebuild') {
              helperMethod = 'uasset_fontface_rebuild';
            } else if (parsed.method === 'ufont_sfnt_replace') {
              helperMethod = 'ufont_sfnt_replace';
            }
            if (parsed.outputPath && fs.existsSync(parsed.outputPath)) {
              outputRel = path.relative(params.stageDir, parsed.outputPath).replace(/\\/g, '/');
              stagedRelativeFiles.push(outputRel);
              const outBytes = fs.readFileSync(parsed.outputPath);
              outputSha256 = sha256Hex(outBytes);
              outputSizeBytes = outBytes.length;
              const sfntOff = parsed.outputPath.toLowerCase().endsWith('.ufont') ? 0 : findSfntOffsetNode(outBytes);
              if (sfntOff >= 0) {
                const candidateInsp = inspectFontBinary(outBytes.subarray(sfntOff), projectTexts);
                if (candidateInsp.valid) outputInspection = candidateInsp;
              }
              const companionUexp = parsed.outputPath.replace(/\.uasset$/i, '.uexp');
              if (fs.existsSync(companionUexp)) {
                stagedRelativeFiles.push(path.relative(params.stageDir, companionUexp).replace(/\\/g, '/'));
              }
              const companionUasset = parsed.outputPath.replace(/\.(uexp|ubulk)$/i, '.uasset');
              if (companionUasset !== parsed.outputPath && fs.existsSync(companionUasset)) {
                stagedRelativeFiles.push(path.relative(params.stageDir, companionUasset).replace(/\\/g, '/'));
              }
            }
            for (const sp of parsed.stagedPaths ?? []) {
              if (sp && fs.existsSync(sp)) {
                stagedRelativeFiles.push(path.relative(params.stageDir, sp).replace(/\\/g, '/'));
              }
            }
          } catch {
            validated = false;
            entryWarning = 'Failed to parse QartuUeHelper rebuild-font response.';
          }
        } else {
          entryWarning = helperRes.error;
        }
      }

      if (!validated && hasKnownUfontCompanion) {
        fs.writeFileSync(outUfontPath, repBytes);
        const outBytes = fs.readFileSync(outUfontPath);
        const verify = inspectFontBinary(outBytes, projectTexts);
        validated = verify.valid;
        helperMethod = 'ufont_sfnt_replace';
        outputRel = ufontRel;
        outputSha256 = sha256Hex(outBytes);
        outputSizeBytes = outBytes.length;
        outputInspection = verify;
        if (validated) {
          stagedRelativeFiles.push(ufontRel);
          if (!entryWarning && !origDiskPath) {
            entryWarning = 'Rebuilt .ufont bulk SFNT payload; companion .uasset remained in base IoStore/PAK.';
          }
        } else {
          warnings.push(`${gFont.name}: Companion .ufont validation failed.`);
        }
      } else if (!validated) {
        const msg =
          entryWarning ||
          `${gFont.name}: Embedded cooked FontFace (.uasset) has no companion .ufont payload and could not be rewritten safely. Extract original archive bytes with QartuUeHelper or assign a smaller static TTF.`;
        helperMethod = 'skipped_unsupported';
        entryWarning = msg;
        warnings.push(msg);
      }

      const noteParts: string[] = [];
      if (viaCompositeName) noteParts.push(`Rebuilt via CompositeFont "${viaCompositeName}".`);
      if (viaCompanionPath) noteParts.push(`Auto-synced from Slate companion "${viaCompanionPath}".`);
      if (validated && outputInspection.projectMissingMtavruli && outputInspection.projectMissingMtavruli.length > 0) {
        const mtavMsg = `${gFont.name}: Rebuilt font "${userFont.name}" is missing ${outputInspection.projectMissingMtavruli.length} Mtavruli code point(s) used in project texts (${outputInspection.projectMissingMtavruli.slice(0, 6).join(', ')}).`;
        noteParts.push(mtavMsg);
        warnings.push(mtavMsg);
      }
      if (entryWarning) noteParts.push(entryWarning);

      const rowStatus: FontBuildManifestEntry['status'] = validated
        ? 'validated'
        : helperMethod === 'skipped_unsupported'
          ? 'skipped'
          : 'failed';

      buildStatusPatch.set(gFont.id, {
        lastBuildStatus: rowStatus,
        lastBuildError: validated ? undefined : entryWarning,
        lastBuildMethod: helperMethod,
        rebuildValidated: validated,
        rebuiltOutputPath: validated ? outputRel : undefined,
      });

      replacements.push({
        gameFontId: gFont.id,
        gameFontName: gFont.name,
        originalInternalPath: gFont.internalPath,
        originalFormat: gFont.format,
        unrealClass: gFont.unrealClass,
        storageKind: gFont.storageKind,
        replacementFontId: repId,
        replacementFontName: userFont.name,
        replacementFormat: userFont.format,
        outputRelativePath: outputRel,
        rebuiltMethod: helperMethod,
        dependencyPaths: depPaths.length > 0 ? depPaths : undefined,
        outputSha256,
        sizeBytes: outputSizeBytes,
        familyName: outputInspection.valid ? outputInspection.familyName : undefined,
        subfamilyName: outputInspection.valid ? outputInspection.subfamilyName : undefined,
        weightClass: outputInspection.metrics?.weightClass,
        isBold: outputInspection.metrics?.isBold,
        isItalic: outputInspection.metrics?.isItalic,
        mkhedruliCount: outputInspection.mkhedruliCount,
        asomtavruliCount: outputInspection.asomtavruliCount,
        mtavruliCount: outputInspection.mtavruliCount,
        nuskhuriCount: outputInspection.nuskhuriCount,
        projectMissingMtavruli: outputInspection.projectMissingMtavruli,
        sourceCategory,
        pipelineState: validated ? 'validated' : rowStatus === 'skipped' ? 'skipped' : 'failed',
        omissionReason: validated ? undefined : entryWarning,
        stageLost: validated ? undefined : 'rebuild',
        status: rowStatus,
        validated,
        warning: noteParts.length > 0 ? noteParts.join(' ') : undefined,
      });
      validatedByFontId.set(gFont.id, validated);
    }

    // Record honest manifest entries for assigned CompositeFont containers based on their resolved sub-faces
    for (const comp of assignedComposites) {
      const repId = comp.replacementFontId!;
      const userFont = userFonts.find((u) => u.id === repId);
      const childIds = compositeChildrenById.get(comp.id) ?? [];
      const childFonts = childIds.map((id) => fontById.get(id)).filter((x): x is GameFontAsset => Boolean(x));
      const rebuiltChildren = childFonts.filter((cf) => validatedByFontId.get(cf.id) === true || cf.rebuildValidated);
      const depPaths = childFonts.map((cf) => cf.internalPath);
      const allResolvedAndValidated = childFonts.length > 0 && rebuiltChildren.length === childFonts.length;
      const anyValidated = rebuiltChildren.length > 0;
      const subFaceNames = (comp.compositeSubFaces ?? []).map((s) => s.name).filter(Boolean);

      const warning = allResolvedAndValidated
        ? `CompositeFont routed through ${rebuiltChildren.length}/${childFonts.length} validated sub-face asset(s).`
        : anyValidated
          ? `CompositeFont partially rebuilt (${rebuiltChildren.length}/${childFonts.length} sub-face(s) validated).`
          : childFonts.length === 0
            ? `${comp.name}: CompositeFont has no resolved sub-face assets in inventory${subFaceNames.length ? ` (declared: ${subFaceNames.slice(0, 4).join(', ')})` : ''}. Re-scan with QartuUeHelper to discover referenced FontFace/.ufont assets.`
            : `${comp.name}: None of the ${childFonts.length} referenced sub-face asset(s) could be rebuilt.`;

      if (!anyValidated) {
        warnings.push(warning);
      }

      const method: FontBuildManifestEntry['rebuiltMethod'] = anyValidated
        ? 'composite_subface_rebuild'
        : 'skipped_unsupported';
      const status: FontBuildManifestEntry['status'] = allResolvedAndValidated
        ? 'validated'
        : anyValidated
          ? 'rebuilt'
          : 'skipped';

      buildStatusPatch.set(comp.id, {
        lastBuildStatus: status,
        lastBuildError: allResolvedAndValidated ? undefined : warning,
        lastBuildMethod: method,
        rebuildValidated: allResolvedAndValidated,
        rebuiltOutputPath: anyValidated ? rebuiltChildren[0].internalPath : undefined,
      });

      replacements.push({
        gameFontId: comp.id,
        gameFontName: comp.name,
        originalInternalPath: comp.internalPath,
        originalFormat: comp.format,
        unrealClass: comp.unrealClass,
        storageKind: comp.storageKind,
        replacementFontId: repId,
        replacementFontName: userFont?.name ?? repId,
        replacementFormat: userFont?.format ?? 'curated',
        outputRelativePath: anyValidated ? toStagedRel(rebuiltChildren[0].internalPath) : toStagedRel(comp.internalPath),
        rebuiltMethod: method,
        dependencyPaths: depPaths.length > 0 ? depPaths : subFaceNames,
        sourceCategory: toSourceCategory(comp.internalPath, comp.assetCategory),
        pipelineState: allResolvedAndValidated ? 'validated' : anyValidated ? 'rebuilt' : 'skipped',
        omissionReason: allResolvedAndValidated ? undefined : warning,
        stageLost: allResolvedAndValidated ? undefined : 'rebuild',
        status,
        validated: allResolvedAndValidated,
        warning,
      });
    }

    // Track EVERY remaining non-stale discovered font so none can ever silently disappear from build reports
    const accountedIds = new Set(replacements.map((r) => r.gameFontId));
    for (const gf of params.fonts) {
      if (gf.isStale || accountedIds.has(gf.id)) continue;
      const compat = computeFontCompatibility(gf);
      const sourceCategory = toSourceCategory(gf.internalPath, gf.assetCategory);
      const hasFullGeo = Boolean(gf.hasGeorgianGlyphs && gf.inspection?.mtavruliComplete !== false);

      let rebuiltMethod: FontBuildManifestEntry['rebuiltMethod'] = 'unassigned';
      let pipelineState: FontBuildManifestEntry['pipelineState'] = 'skipped';
      let stageLost: FontBuildManifestEntry['stageLost'] = 'assignment';
      let omissionReason = 'No Georgian replacement font assigned.';

      if (hasFullGeo) {
        rebuiltMethod = 'preserved_original';
        pipelineState = 'already_georgian';
        stageLost = undefined;
        omissionReason = 'Base font already has full Georgian Mkhedruli and Mtavruli coverage.';
      } else if (gf.noReplacementNeeded) {
        rebuiltMethod = 'preserved_original';
        pipelineState = 'no_replacement_needed';
        stageLost = undefined;
        omissionReason = 'Marked as no replacement needed by user.';
      } else if (gf.isOfflineAtlas || compat === 'unsupported') {
        rebuiltMethod = 'skipped_unsupported';
        pipelineState = 'skipped';
        stageLost = 'rebuild';
        omissionReason = 'Offline bitmap atlas or unsupported Unreal font structure.';
      } else if (isFiveUiFontPath(gf.internalPath)) {
        omissionReason = 'Game UI font under 5_UI has no Georgian replacement assigned — Settings/UI screens may show question marks.';
      } else if (sourceCategory === 'engine_fontface') {
        omissionReason = 'Engine FontFace has no Georgian replacement or companion sync assigned.';
      }

      replacements.push({
        gameFontId: gf.id,
        gameFontName: gf.name,
        originalInternalPath: gf.internalPath,
        originalFormat: gf.format,
        unrealClass: gf.unrealClass,
        storageKind: gf.storageKind,
        replacementFontId: '',
        replacementFontName: '',
        replacementFormat: 'curated',
        outputRelativePath: toStagedRel(gf.internalPath),
        rebuiltMethod,
        mkhedruliCount: gf.inspection?.mkhedruliCount,
        asomtavruliCount: gf.inspection?.asomtavruliCount,
        mtavruliCount: gf.inspection?.mtavruliCount,
        nuskhuriCount: gf.inspection?.nuskhuriCount,
        projectMissingMtavruli: gf.inspection?.projectMissingMtavruli,
        sourceCategory,
        pipelineState,
        omissionReason,
        stageLost,
        status: 'skipped',
        validated: false,
        warning: stageLost ? omissionReason : undefined,
      });
    }

    // Detect single-binary collapse across distinct styles/weights
    const duplicateGroups = detectDuplicateFontBinaries(replacements);
    for (const grp of duplicateGroups) {
      if (grp.isCollapse) {
        warnings.push(
          `Single-binary font collapse detected: ${grp.paths.length} font outputs spanning ${grp.distinctStyleCount} distinct styles share identical SHA-256 ${grp.sha256.slice(0, 12)}…`,
        );
      }
    }

    // Explicitly warn if discovered 5_UI fonts are missing from validated outputs without verified justification
    const unaddressed5Ui = replacements.filter(
      (r) =>
        isFiveUiFontPath(r.originalInternalPath) &&
        !r.validated &&
        r.pipelineState !== 'already_georgian' &&
        r.pipelineState !== 'no_replacement_needed',
    );
    if (unaddressed5Ui.length > 0) {
      warnings.push(
        `${unaddressed5Ui.length} discovered 5_UI font(s) were not packaged into this build (${unaddressed5Ui.slice(0, 4).map((r) => r.gameFontName).join(', ')}${unaddressed5Ui.length > 4 ? '…' : ''}).`,
      );
    }
  } finally {
    try {
      if (fs.existsSync(extractedTempRoot)) {
        fs.rmSync(extractedTempRoot, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup errors on temp dir
    }
  }

  // Persist honest build status back into project font inventory
  if (buildStatusPatch.size > 0) {
    const existing = params.db.getFonts(params.projectId);
    const updated = existing.map((f) => {
      const patch = buildStatusPatch.get(f.id);
      if (!patch) return f;
      const merged: GameFontAsset = {
        ...f,
        ...patch,
      };
      return {
        ...merged,
        workflowStatus: computeFontWorkflowStatus(merged, merged.replacementFontId, {
          rebuildValidated: patch.rebuildValidated,
        }),
      };
    });
    params.db.saveFonts(params.projectId, updated);
  }

  return { replacements, warnings, stagedRelativeFiles: Array.from(new Set(stagedRelativeFiles)) };
}

export function runFontDiagnosticsForProject(params: {
  projectId: string;
  db: QartuDatabase;
}): FontDiagnosticsReport {
  const fonts = params.db.getFonts(params.projectId);
  const entries = params.db.getEntries(params.projectId);
  const rawUserFonts = params.db.getUserFonts(params.projectId);
  const userFonts = inspectUserFontsForProjectTexts(rawUserFonts, extractTranslatedProjectTexts(entries));
  return diagnoseFontInventory({ fonts, userFonts, entries });
}
