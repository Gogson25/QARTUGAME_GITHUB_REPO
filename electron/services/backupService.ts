import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { inspectFontBinary } from '../../src/shared/parsers/fontInspector.js';
import type {
  CharacterProfile,
  GameFontAsset,
  GameProject,
  GlossaryTerm,
  ProjectBackupRecord,
  RecoveryPoint,
  TranslationCheckpoint,
  TranslationEntry,
  UserFontItem,
  WorkflowStage,
} from '../../src/shared/types.js';
import type { QartuDatabase } from './database.js';
import { getUserFontsStorageDir, GLOBAL_USER_FONTS_PROJECT_ID } from './fontService.js';
import { assertPathInside } from './pathGuard.js';

export interface BackupGlobalUserFontEntry {
  item: UserFontItem;
  snapshotRelPath?: string;
  snapshotSha256?: string;
}

export interface ProjectBackupPayload {
  schemaVersion: 1;
  createdAt: string;
  trigger: ProjectBackupRecord['trigger'];
  contentHash: string;
  project: GameProject;
  entries: TranslationEntry[];
  glossary: GlossaryTerm[];
  characters: CharacterProfile[];
  fonts: GameFontAsset[];
  globalUserFonts?: BackupGlobalUserFontEntry[];
}

export interface RecoveryPayload {
  projectId: string;
  entries: TranslationEntry[];
  checkpoint: TranslationCheckpoint | null;
}

function computeCanonicalHash(data: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

function removeBackupArtifacts(filePath?: string): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Ignore file removal error
  }
  try {
    const baseDir = filePath.replace(/\.qgbak\.json$/i, '.fonts');
    if (baseDir !== filePath && fs.existsSync(baseDir)) {
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  } catch {
    // Ignore font snapshot folder cleanup error
  }
}

export function createProjectBackup(params: {
  db: QartuDatabase;
  projectBackupsRoot: string;
  projectId: string;
  trigger: ProjectBackupRecord['trigger'];
  maxRetention?: number;
  notes?: string;
  force?: boolean;
}): { created: boolean; deduplicated: boolean; backup: ProjectBackupRecord } {
  const project = params.db.getProjects().find((p) => p.id === params.projectId);
  if (!project) {
    throw new Error(`Project not found for backup: ${params.projectId}`);
  }

  const entries = params.db.getEntries(params.projectId);
  const glossary = params.db.getGlossary(params.projectId);
  const characters = params.db.getCharacters(params.projectId);
  const fonts = params.db.getFonts(params.projectId);
  const globalFonts = params.db.getUserFonts();

  const translatedCount = entries.filter((e) => e.translatedText.trim().length > 0).length;
  const contentHash = computeCanonicalHash({
    projectName: project.name,
    entries: entries.map((e) => [e.id, e.translatedText, e.status, e.notes]),
    glossary,
    characters,
    fonts: fonts.map((f) => [f.id, f.replacementFontId, f.status]),
    ...(globalFonts.length > 0
      ? { globalUserFontShas: globalFonts.map((u) => [u.id, u.sha256, u.name]).sort((a, b) => a[0].localeCompare(b[0])) }
      : {}),
  });

  const existing = params.db.getProjectBackups(params.projectId);
  const latest = existing[0];
  if (!params.force && latest && latest.contentHash === contentHash && latest.filePath && fs.existsSync(latest.filePath)) {
    return { created: false, deduplicated: true, backup: latest };
  }

  const backupId = `bkp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const projectDir = path.join(params.projectBackupsRoot, params.projectId);
  fs.mkdirSync(projectDir, { recursive: true });
  const filePath = assertPathInside(projectDir, path.join(projectDir, `${backupId}.qgbak.json`));
  const backupFontsDir = assertPathInside(projectDir, path.join(projectDir, `${backupId}.fonts`));

  const globalUserFonts: BackupGlobalUserFontEntry[] = [];
  if (globalFonts.length > 0) {
    fs.mkdirSync(backupFontsDir, { recursive: true });
    for (const uf of globalFonts) {
      let snapshotRelPath: string | undefined;
      let snapshotSha256: string | undefined;
      if (uf.storedPath && fs.existsSync(uf.storedPath)) {
        try {
          const bytes = fs.readFileSync(uf.storedPath);
          const actualSha = crypto.createHash('sha256').update(bytes).digest('hex').toLowerCase();
          const ext = path.extname(uf.storedPath).toLowerCase() === '.otf' ? '.otf' : '.ttf';
          const safeId = uf.id.replace(/[^a-zA-Z0-9._-]+/g, '_');
          const snapName = `${safeId}_${actualSha.slice(0, 8)}${ext}`;
          const snapPath = assertPathInside(backupFontsDir, path.join(backupFontsDir, snapName));
          fs.writeFileSync(snapPath, bytes);
          snapshotRelPath = path.posix.join(`${backupId}.fonts`, snapName);
          snapshotSha256 = actualSha;
        } catch {
          snapshotRelPath = undefined;
          snapshotSha256 = undefined;
        }
      }
      globalUserFonts.push({
        item: { ...uf, projectId: GLOBAL_USER_FONTS_PROJECT_ID },
        snapshotRelPath,
        snapshotSha256,
      });
    }
  }

  const createdAt = new Date().toISOString();
  const payload: ProjectBackupPayload = {
    schemaVersion: 1,
    createdAt,
    trigger: params.trigger,
    contentHash,
    project,
    entries,
    glossary,
    characters,
    fonts,
    ...(globalUserFonts.length > 0 ? { globalUserFonts } : {}),
  };

  const rawJson = JSON.stringify(payload, null, 2);
  const tmpFile = `${filePath}.tmp`;
  fs.writeFileSync(tmpFile, rawJson, 'utf-8');
  fs.renameSync(tmpFile, filePath);

  const stat = fs.statSync(filePath);
  const record: ProjectBackupRecord = {
    id: backupId,
    projectId: params.projectId,
    projectName: project.name,
    createdAt,
    trigger: params.trigger,
    contentHash,
    sizeBytes: stat.size,
    entryCount: entries.length,
    translatedCount,
    filePath,
    integrityVerified: true,
    notes: params.notes,
  };

  params.db.saveProjectBackup(record);

  // Enforce retention policy safely: NEVER delete the last remaining valid backup
  const retention = Math.max(1, params.maxRetention ?? 10);
  const updatedList = params.db.getProjectBackups(params.projectId);
  if (updatedList.length > retention) {
    const validBackups = updatedList.filter((b) => b.integrityVerified && b.filePath && fs.existsSync(b.filePath));
    const toRemove = updatedList.slice(retention);
    for (const stale of toRemove) {
      const remainingValidCount = validBackups.filter((v) => v.id !== stale.id).length;
      if (remainingValidCount < 1) {
        continue;
      }
      removeBackupArtifacts(stale.filePath);
      params.db.deleteProjectBackup(stale.id);
    }
  }

  return { created: true, deduplicated: false, backup: record };
}

export function validateProjectBackup(params: {
  db: QartuDatabase;
  backupId: string;
}): { valid: boolean; error?: string; entryCount?: number; payload?: ProjectBackupPayload } {
  const record = params.db.getProjectBackups().find((b) => b.id === params.backupId);
  if (!record) {
    return { valid: false, error: 'Backup record not found in database.' };
  }
  if (!record.filePath || !fs.existsSync(record.filePath)) {
    return { valid: false, error: `Backup archive file is missing on disk (${record.filePath ?? 'no path'}).` };
  }
  try {
    const raw = fs.readFileSync(record.filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<ProjectBackupPayload>;
    if (!parsed.project || !Array.isArray(parsed.entries)) {
      return { valid: false, error: 'Backup archive is malformed (missing project or entries).' };
    }
    const baseObj = {
      projectName: parsed.project.name,
      entries: parsed.entries.map((e) => [e.id, e.translatedText, e.status, e.notes]),
      glossary: parsed.glossary ?? [],
      characters: parsed.characters ?? [],
      fonts: (parsed.fonts ?? []).map((f) => [f.id, f.replacementFontId, f.status]),
    };
    const legacyHash = computeCanonicalHash(baseObj);
    const withFontsHash = parsed.globalUserFonts
      ? computeCanonicalHash({
          ...baseObj,
          globalUserFontShas: parsed.globalUserFonts
            .map((g) => [g.item.id, g.item.sha256, g.item.name])
            .sort((a, b) => a[0].localeCompare(b[0])),
        })
      : legacyHash;
    if (record.contentHash && withFontsHash !== record.contentHash && legacyHash !== record.contentHash) {
      return { valid: false, error: 'Backup integrity hash mismatch (file may be corrupted or modified).' };
    }

    if (Array.isArray(parsed.globalUserFonts)) {
      const backupDir = path.dirname(record.filePath);
      for (const snap of parsed.globalUserFonts) {
        if (!snap.snapshotRelPath) continue;
        const absSnap = assertPathInside(backupDir, path.join(backupDir, snap.snapshotRelPath));
        if (!fs.existsSync(absSnap)) {
          return { valid: false, error: `Missing backed up global font binary: ${snap.item.fileName}` };
        }
        if (snap.snapshotSha256) {
          const actual = crypto.createHash('sha256').update(fs.readFileSync(absSnap)).digest('hex').toLowerCase();
          if (actual !== snap.snapshotSha256.toLowerCase()) {
            return { valid: false, error: `Corrupt global font snapshot: ${snap.item.fileName}` };
          }
        }
      }
    }

    return { valid: true, entryCount: parsed.entries.length, payload: parsed as ProjectBackupPayload };
  } catch (err) {
    return {
      valid: false,
      error: `Backup unreadable: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function restoreProjectBackup(params: {
  db: QartuDatabase;
  projectBackupsRoot: string;
  dataDir?: string;
  backupId: string;
}): {
  ok: boolean;
  project?: GameProject;
  entries?: TranslationEntry[];
  glossary?: GlossaryTerm[];
  characters?: CharacterProfile[];
  fonts?: GameFontAsset[];
  restoredGlobalFonts?: number;
  safetyBackup?: ProjectBackupRecord | null;
  error?: string;
} {
  const check = validateProjectBackup({ db: params.db, backupId: params.backupId });
  if (!check.valid || !check.payload) {
    return { ok: false, error: check.error || 'Backup integrity verification failed.' };
  }

  const payload = check.payload;
  let safetyBackup: ProjectBackupRecord | null = null;
  try {
    const preRestore = createProjectBackup({
      db: params.db,
      projectBackupsRoot: params.projectBackupsRoot,
      projectId: payload.project.id,
      trigger: 'pre_restore',
      force: true,
      notes: `Safety snapshot before restoring backup ${params.backupId}`,
    });
    safetyBackup = preRestore.backup;
  } catch {
    safetyBackup = null;
  }

  // Restore any missing global My Fonts binaries safely (never overwrite or duplicate existing global fonts)
  let restoredGlobalFonts = 0;
  const globalFontIdRemap = new Map<string, string>();
  const resolvedDataDir = params.dataDir || path.dirname(params.projectBackupsRoot);
  const backupRecord = params.db.getProjectBackups().find((b) => b.id === params.backupId);
  const backupDir = backupRecord?.filePath ? path.dirname(backupRecord.filePath) : null;

  if (Array.isArray(payload.globalUserFonts) && payload.globalUserFonts.length > 0 && resolvedDataDir) {
    const globalDir = getUserFontsStorageDir(resolvedDataDir, GLOBAL_USER_FONTS_PROJECT_ID);
    const existingGlobal = params.db.getUserFonts();
    const bySha = new Map<string, UserFontItem>();
    const byId = new Map<string, UserFontItem>();
    for (const gf of existingGlobal) {
      byId.set(gf.id, gf);
      if (gf.sha256) bySha.set(gf.sha256.toLowerCase(), gf);
    }

    for (const snap of payload.globalUserFonts) {
      const snapSha = (snap.snapshotSha256 || snap.item.sha256 || '').toLowerCase();
      const existingMatch = (snapSha && bySha.get(snapSha)) || byId.get(snap.item.id);

      if (existingMatch && existingMatch.storedPath && fs.existsSync(existingMatch.storedPath)) {
        if (existingMatch.id !== snap.item.id) {
          globalFontIdRemap.set(snap.item.id, existingMatch.id);
        }
        continue;
      }

      if (!backupDir || !snap.snapshotRelPath) continue;
      try {
        const snapAbs = assertPathInside(backupDir, path.join(backupDir, snap.snapshotRelPath));
        if (!fs.existsSync(snapAbs)) continue;
        const bytes = fs.readFileSync(snapAbs);
        const inspection = inspectFontBinary(bytes);
        if (!inspection.valid) continue;

        const actualSha = crypto.createHash('sha256').update(bytes).digest('hex').toLowerCase();
        const shaDuplicate = bySha.get(actualSha);
        if (shaDuplicate && shaDuplicate.storedPath && fs.existsSync(shaDuplicate.storedPath)) {
          if (shaDuplicate.id !== snap.item.id) {
            globalFontIdRemap.set(snap.item.id, shaDuplicate.id);
          }
          continue;
        }

        const ext = path.extname(snap.item.fileName || snapAbs).toLowerCase() === '.otf' ? '.otf' : '.ttf';
        const safeBase = (snap.item.fileName || 'font').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/\.(ttf|otf)$/i, '') || 'font';
        const destName = `${safeBase}_${actualSha.slice(0, 8)}${ext}`;
        const destPath = assertPathInside(globalDir, path.join(globalDir, destName));
        const tmpDest = `${destPath}.tmp`;
        fs.writeFileSync(tmpDest, bytes);
        fs.renameSync(tmpDest, destPath);

        const targetId = byId.has(snap.item.id) ? `ufont_${actualSha.slice(0, 12)}_${Date.now().toString(36)}` : snap.item.id;
        if (targetId !== snap.item.id) {
          globalFontIdRemap.set(snap.item.id, targetId);
        }

        const restoredRecord: UserFontItem = {
          ...snap.item,
          id: targetId,
          projectId: GLOBAL_USER_FONTS_PROJECT_ID,
          storedPath: destPath,
          sha256: actualSha,
          sizeBytes: bytes.byteLength,
          inspection: inspection,
        };
        params.db.saveUserFont(restoredRecord);
        bySha.set(actualSha, restoredRecord);
        byId.set(targetId, restoredRecord);
        restoredGlobalFonts += 1;
      } catch {
        // Skip invalid snapshot cleanly without corrupting global library
      }
    }
  }

  const normalizedFonts = (payload.fonts ?? []).map((gf) => {
    const mapped = gf.replacementFontId ? globalFontIdRemap.get(gf.replacementFontId) : undefined;
    return mapped ? { ...gf, replacementFontId: mapped } : gf;
  });

  params.db.saveProject(payload.project);
  params.db.saveEntries(payload.project.id, payload.entries);
  params.db.saveGlossary(payload.project.id, payload.glossary ?? []);
  params.db.saveCharacters(payload.project.id, payload.characters ?? []);
  params.db.saveFonts(payload.project.id, normalizedFonts);
  for (const gf of normalizedFonts) {
    params.db.setFontAssignment(payload.project.id, gf.id, gf.replacementFontId ?? null);
  }

  return {
    ok: true,
    project: payload.project,
    entries: payload.entries,
    glossary: payload.glossary ?? [],
    characters: payload.characters ?? [],
    fonts: normalizedFonts,
    restoredGlobalFonts,
    safetyBackup,
  };
}

export function deleteProjectBackupSafe(params: {
  db: QartuDatabase;
  backupId: string;
}): { deleted: boolean; error?: string } {
  const all = params.db.getProjectBackups();
  const target = all.find((b) => b.id === params.backupId);
  if (!target) {
    return { deleted: false, error: 'Backup not found.' };
  }
  const projectBackups = all.filter((b) => b.projectId === target.projectId && b.integrityVerified);
  if (target.integrityVerified && projectBackups.length <= 1) {
    return {
      deleted: false,
      error: 'Cannot delete the only verified backup for this project. Create a newer backup first.',
    };
  }
  removeBackupArtifacts(target.filePath);
  params.db.deleteProjectBackup(target.id);
  return { deleted: true };
}

export function saveProjectRecoveryPoint(params: {
  db: QartuDatabase;
  projectId: string;
  trigger: RecoveryPoint['trigger'];
  workflowStage?: WorkflowStage;
  activeEntryId?: string;
  dirtyCount?: number;
  summary?: string;
}): RecoveryPoint | null {
  const project = params.db.getProjects().find((p) => p.id === params.projectId);
  if (!project) return null;

  const entries = params.db.getEntries(params.projectId);
  const checkpoint = params.db.getCheckpoint(params.projectId);
  const translatedCount = entries.filter((e) => e.translatedText.trim().length > 0).length;

  const payload: RecoveryPayload = {
    projectId: params.projectId,
    entries,
    checkpoint,
  };

  const point: RecoveryPoint = {
    id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    projectId: params.projectId,
    projectName: project.name,
    createdAt: new Date().toISOString(),
    trigger: params.trigger,
    workflowStage: params.workflowStage ?? project.lastWorkflowStage,
    activeEntryId: params.activeEntryId,
    totalEntries: entries.length,
    translatedCount,
    dirtyCount: params.dirtyCount ?? 0,
    checkpoint,
    summary:
      params.summary ||
      `${translatedCount}/${entries.length} strings (${params.trigger.replace('_', ' ')})`,
    payloadJson: JSON.stringify(payload),
  };

  params.db.saveRecoveryPoint(point);

  // Keep max 10 recent recovery points per project
  const existing = params.db.getRecoveryPoints(params.projectId);
  if (existing.length > 10) {
    for (const stale of existing.slice(10)) {
      params.db.deleteRecoveryPoint(stale.id);
    }
  }

  return point;
}

export function restoreProjectRecoveryPoint(params: {
  db: QartuDatabase;
  recoveryId: string;
}): {
  ok: boolean;
  entries?: TranslationEntry[];
  checkpoint?: TranslationCheckpoint | null;
  workflowStage?: WorkflowStage;
  activeEntryId?: string;
  error?: string;
} {
  const point = params.db.getRecoveryPoints().find((r) => r.id === params.recoveryId);
  if (!point) {
    return { ok: false, error: 'Recovery point not found.' };
  }
  if (!point.payloadJson) {
    return { ok: false, error: 'Recovery point payload is empty.' };
  }
  try {
    const payload = JSON.parse(point.payloadJson) as RecoveryPayload;
    if (!Array.isArray(payload.entries)) {
      return { ok: false, error: 'Recovery point entries are invalid.' };
    }
    params.db.saveEntries(point.projectId, payload.entries);
    if (payload.checkpoint) {
      params.db.saveCheckpoint(point.projectId, payload.checkpoint);
    }
    return {
      ok: true,
      entries: payload.entries,
      checkpoint: payload.checkpoint ?? null,
      workflowStage: point.workflowStage,
      activeEntryId: point.activeEntryId,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
