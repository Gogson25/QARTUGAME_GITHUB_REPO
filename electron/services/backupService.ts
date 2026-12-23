import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  CharacterProfile,
  GameFontAsset,
  GameProject,
  GlossaryTerm,
  ProjectBackupRecord,
  RecoveryPoint,
  TranslationCheckpoint,
  TranslationEntry,
  WorkflowStage,
} from '../../src/shared/types.js';
import type { QartuDatabase } from './database.js';
import { assertPathInside } from './pathGuard.js';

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
}

export interface RecoveryPayload {
  projectId: string;
  entries: TranslationEntry[];
  checkpoint: TranslationCheckpoint | null;
}

function computeCanonicalHash(data: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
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

  const translatedCount = entries.filter((e) => e.translatedText.trim().length > 0).length;
  const contentHash = computeCanonicalHash({
    projectName: project.name,
    entries: entries.map((e) => [e.id, e.translatedText, e.status, e.notes]),
    glossary,
    characters,
    fonts: fonts.map((f) => [f.id, f.replacementFontId, f.status]),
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
      if (stale.filePath && fs.existsSync(stale.filePath)) {
        try {
          fs.unlinkSync(stale.filePath);
        } catch {
          // Ignore file removal error
        }
      }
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
    const verifyHash = computeCanonicalHash({
      projectName: parsed.project.name,
      entries: parsed.entries.map((e) => [e.id, e.translatedText, e.status, e.notes]),
      glossary: parsed.glossary ?? [],
      characters: parsed.characters ?? [],
      fonts: (parsed.fonts ?? []).map((f) => [f.id, f.replacementFontId, f.status]),
    });
    if (record.contentHash && verifyHash !== record.contentHash) {
      return { valid: false, error: 'Backup integrity hash mismatch (file may be corrupted or modified).' };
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
  backupId: string;
}): {
  ok: boolean;
  project?: GameProject;
  entries?: TranslationEntry[];
  glossary?: GlossaryTerm[];
  characters?: CharacterProfile[];
  fonts?: GameFontAsset[];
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

  params.db.saveProject(payload.project);
  params.db.saveEntries(payload.project.id, payload.entries);
  params.db.saveGlossary(payload.project.id, payload.glossary ?? []);
  params.db.saveCharacters(payload.project.id, payload.characters ?? []);
  params.db.saveFonts(payload.project.id, payload.fonts ?? []);
  for (const gf of payload.fonts ?? []) {
    params.db.setFontAssignment(payload.project.id, gf.id, gf.replacementFontId ?? null);
  }

  return {
    ok: true,
    project: payload.project,
    entries: payload.entries,
    glossary: payload.glossary ?? [],
    characters: payload.characters ?? [],
    fonts: payload.fonts ?? [],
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
  if (target.filePath && fs.existsSync(target.filePath)) {
    try {
      fs.unlinkSync(target.filePath);
    } catch {
      // ignore
    }
  }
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
