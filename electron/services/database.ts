import fs from 'fs';
import path from 'path';
import type {
  ArtworkMetadata,
  AudioAsset,
  BuildHistoryEntry,
  CharacterProfile,
  DiagnosticLogEntry,
  GameFontAsset,
  GameProject,
  GlossaryTerm,
  RestorePoint,
  SubtitleCue,
  TranslationCheckpoint,
  TranslationEntry,
  TranslationMemoryEntry,
} from '../../src/shared/types.js';

export const SQLITE_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    engine TEXT NOT NULL,
    engine_version TEXT NOT NULL,
    game_dir TEXT NOT NULL,
    data_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS translation_entries (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    source_key TEXT NOT NULL,
    namespace TEXT NOT NULL,
    source_text TEXT NOT NULL,
    translated_text TEXT NOT NULL,
    status TEXT NOT NULL,
    file_path TEXT NOT NULL,
    data_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS idx_entries_project_status ON translation_entries(project_id, status);`,
  `CREATE INDEX IF NOT EXISTS idx_entries_project_key ON translation_entries(project_id, source_key);`,
  `CREATE TABLE IF NOT EXISTS glossary_terms (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    source_term TEXT NOT NULL,
    target_term TEXT NOT NULL,
    locked INTEGER NOT NULL DEFAULT 0,
    data_json TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );`,
  `CREATE TABLE IF NOT EXISTS character_profiles (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    data_json TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );`,
  `CREATE TABLE IF NOT EXISTS translation_memory (
    id TEXT PRIMARY KEY,
    source_text TEXT NOT NULL,
    target_text TEXT NOT NULL,
    source_lang TEXT NOT NULL,
    target_lang TEXT NOT NULL,
    project_name TEXT NOT NULL,
    approved INTEGER NOT NULL DEFAULT 0,
    data_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS build_history (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    built_at TEXT NOT NULL,
    data_json TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );`,
  `CREATE TABLE IF NOT EXISTS restore_points (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    build_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    data_json TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );`,
  `CREATE TABLE IF NOT EXISTS diagnostic_logs (
    id TEXT PRIMARY KEY,
    timestamp TEXT NOT NULL,
    project_id TEXT,
    level TEXT NOT NULL,
    operation TEXT NOT NULL,
    data_json TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    data_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS fonts (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    data TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS idx_fonts_project ON fonts(project_id);`,
  `CREATE TABLE IF NOT EXISTS audio_assets (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    data TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS idx_audio_project ON audio_assets(project_id);`,
  `CREATE TABLE IF NOT EXISTS subtitles (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    data TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS idx_subtitles_project ON subtitles(project_id);`,
  `CREATE TABLE IF NOT EXISTS translation_checkpoints (
    project_id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS artwork_cache (
    project_id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
];

interface JsonStoreShape {
  projects: Record<string, GameProject>;
  entries: Record<string, TranslationEntry[]>;
  glossary: Record<string, GlossaryTerm[]>;
  characters: Record<string, CharacterProfile[]>;
  fonts?: Record<string, GameFontAsset[]>;
  audioAssets?: Record<string, AudioAsset[]>;
  subtitles?: Record<string, SubtitleCue[]>;
  checkpoints?: Record<string, TranslationCheckpoint>;
  artworkCache?: Record<string, ArtworkMetadata>;
  tm: TranslationMemoryEntry[];
  builds: Record<string, BuildHistoryEntry>;
  restorePoints: Record<string, RestorePoint>;
  logs: DiagnosticLogEntry[];
  settings?: Record<string, unknown>;
}

interface SqliteStatement {
  all: (...params: unknown[]) => unknown[];
  get: (...params: unknown[]) => unknown;
  run: (...params: unknown[]) => unknown;
}

interface SqliteInstance {
  pragma: (cmd: string) => void;
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
  transaction: <T extends (...args: unknown[]) => unknown>(fn: T) => T;
}

/**
 * Persistent local database manager.
 * Uses SQLite (`better-sqlite3`) on Electron desktop with WAL mode & parameterized statements.
 * Falls back cleanly to atomic JSON file persistence if native SQLite binary is absent.
 */
export class QartuDatabase {
  private dataDir: string;
  private jsonPath: string;
  private dbPath: string;
  private sqliteDb: SqliteInstance | null = null;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.dbPath = path.join(this.dataDir, 'qartugame.sqlite');
    this.jsonPath = path.join(this.dataDir, 'qartugame.store.json');
  }

  async init(): Promise<{ driver: 'sqlite' | 'json-atomic' }> {
    try {
      const modName = 'better-sqlite3';
      const sqliteModule = await import(/* @vite-ignore */ modName);
      const DatabaseCtor = sqliteModule.default ?? sqliteModule;
      const db = new DatabaseCtor(this.dbPath) as SqliteInstance;
      db.pragma('journal_mode = WAL');
      db.pragma('foreign_keys = ON');
      for (const stmt of SQLITE_MIGRATIONS) {
        db.exec(stmt);
      }
      db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        4,
        new Date().toISOString(),
      );
      this.sqliteDb = db;
      return { driver: 'sqlite' };
    } catch {
      if (!fs.existsSync(this.jsonPath)) {
        this.writeJsonAtomic({
          projects: {},
          entries: {},
          glossary: {},
          characters: {},
          fonts: {},
          audioAssets: {},
          subtitles: {},
          checkpoints: {},
          artworkCache: {},
          tm: [],
          builds: {},
          restorePoints: {},
          logs: [],
          settings: {},
        });
      }
      return { driver: 'json-atomic' };
    }
  }

  private readJson(): JsonStoreShape {
    try {
      const raw = JSON.parse(fs.readFileSync(this.jsonPath, 'utf-8')) as Partial<JsonStoreShape>;
      return {
        projects: raw.projects ?? {},
        entries: raw.entries ?? {},
        glossary: raw.glossary ?? {},
        characters: raw.characters ?? {},
        fonts: raw.fonts ?? {},
        audioAssets: raw.audioAssets ?? {},
        subtitles: raw.subtitles ?? {},
        checkpoints: raw.checkpoints ?? {},
        artworkCache: raw.artworkCache ?? {},
        tm: raw.tm ?? [],
        builds: raw.builds ?? {},
        restorePoints: raw.restorePoints ?? {},
        logs: raw.logs ?? [],
        settings: raw.settings ?? {},
      };
    } catch {
      return {
        projects: {},
        entries: {},
        glossary: {},
        characters: {},
        fonts: {},
        audioAssets: {},
        subtitles: {},
        checkpoints: {},
        artworkCache: {},
        tm: [],
        builds: {},
        restorePoints: {},
        logs: [],
        settings: {},
      };
    }
  }

  private writeJsonAtomic(store: JsonStoreShape): void {
    const tmp = `${this.jsonPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf-8');
    fs.renameSync(tmp, this.jsonPath);
  }

  /* ---- Projects ---- */

  getProjects(): GameProject[] {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT data_json FROM projects ORDER BY updated_at DESC')
        .all() as Array<{ data_json: string }>;
      return rows.map((r) => JSON.parse(r.data_json) as GameProject);
    }
    return Object.values(this.readJson().projects).sort((a, b) => b.lastModified.localeCompare(a.lastModified));
  }

  saveProject(project: GameProject): void {
    const updatedAt = new Date().toISOString();
    const record: GameProject = { ...project, lastModified: updatedAt };
    if (this.sqliteDb) {
      this.sqliteDb
        .prepare(
          `INSERT INTO projects (id, name, engine, engine_version, game_dir, data_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             engine = excluded.engine,
             engine_version = excluded.engine_version,
             game_dir = excluded.game_dir,
             data_json = excluded.data_json,
             updated_at = excluded.updated_at`,
        )
        .run(
          record.id,
          record.name,
          record.engine,
          record.engineVersion,
          record.gameDir,
          JSON.stringify(record),
          updatedAt,
        );
      return;
    }
    const store = this.readJson();
    store.projects[record.id] = record;
    this.writeJsonAtomic(store);
  }

  deleteProject(projectId: string): void {
    if (this.sqliteDb) {
      const tx = this.sqliteDb.transaction(() => {
        this.sqliteDb!.prepare('DELETE FROM translation_checkpoints WHERE project_id = ?').run(projectId);
        this.sqliteDb!.prepare('DELETE FROM artwork_cache WHERE project_id = ?').run(projectId);
        this.sqliteDb!.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
      });
      tx();
      return;
    }
    const store = this.readJson();
    delete store.projects[projectId];
    delete store.entries[projectId];
    delete store.glossary[projectId];
    delete store.characters[projectId];
    if (store.fonts) delete store.fonts[projectId];
    if (store.audioAssets) delete store.audioAssets[projectId];
    if (store.subtitles) delete store.subtitles[projectId];
    if (store.checkpoints) delete store.checkpoints[projectId];
    if (store.artworkCache) delete store.artworkCache[projectId];
    this.writeJsonAtomic(store);
  }

  /* ---- Translation Entries ---- */

  getEntries(projectId: string): TranslationEntry[] {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT data_json FROM translation_entries WHERE project_id = ? ORDER BY rowid ASC')
        .all(projectId) as Array<{ data_json: string }>;
      return rows.map((r) => JSON.parse(r.data_json) as TranslationEntry);
    }
    return this.readJson().entries[projectId] ?? [];
  }

  saveEntries(projectId: string, entries: TranslationEntry[]): void {
    const now = new Date().toISOString();
    if (this.sqliteDb) {
      const delStmt = this.sqliteDb.prepare('DELETE FROM translation_entries WHERE project_id = ?');
      const insStmt = this.sqliteDb.prepare(
        `INSERT INTO translation_entries
          (id, project_id, source_key, namespace, source_text, translated_text, status, file_path, data_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const tx = this.sqliteDb.transaction(() => {
        delStmt.run(projectId);
        for (const e of entries) {
          insStmt.run(
            e.id,
            projectId,
            e.sourceKey,
            e.namespace,
            e.sourceText,
            e.translatedText,
            e.status,
            e.filePath,
            JSON.stringify(e),
            e.lastModified || now,
          );
        }
      });
      tx();
      return;
    }
    const store = this.readJson();
    store.entries[projectId] = entries;
    this.writeJsonAtomic(store);
  }

  upsertEntry(projectId: string, entry: TranslationEntry): void {
    this.upsertEntriesBatch(projectId, [entry]);
  }

  upsertEntriesBatch(projectId: string, entries: TranslationEntry[]): void {
    if (entries.length === 0) return;
    const now = new Date().toISOString();
    if (this.sqliteDb) {
      const stmt = this.sqliteDb.prepare(
        `INSERT INTO translation_entries
          (id, project_id, source_key, namespace, source_text, translated_text, status, file_path, data_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           source_key = excluded.source_key,
           namespace = excluded.namespace,
           source_text = excluded.source_text,
           translated_text = excluded.translated_text,
           status = excluded.status,
           file_path = excluded.file_path,
           data_json = excluded.data_json,
           updated_at = excluded.updated_at`,
      );
      const tx = this.sqliteDb.transaction(() => {
        for (const e of entries) {
          stmt.run(
            e.id,
            projectId,
            e.sourceKey,
            e.namespace,
            e.sourceText,
            e.translatedText,
            e.status,
            e.filePath,
            JSON.stringify(e),
            e.lastModified || now,
          );
        }
      });
      tx();
      return;
    }
    const store = this.readJson();
    const current = store.entries[projectId] ?? [];
    const byId = new Map(current.map((e) => [e.id, e]));
    for (const e of entries) {
      byId.set(e.id, e);
    }
    store.entries[projectId] = [...byId.values()];
    this.writeJsonAtomic(store);
  }

  /* ---- Glossary ---- */

  getGlossary(projectId: string): GlossaryTerm[] {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT data_json FROM glossary_terms WHERE project_id = ?')
        .all(projectId) as Array<{ data_json: string }>;
      return rows.map((r) => JSON.parse(r.data_json) as GlossaryTerm);
    }
    return this.readJson().glossary[projectId] ?? [];
  }

  saveGlossary(projectId: string, terms: GlossaryTerm[]): void {
    if (this.sqliteDb) {
      const del = this.sqliteDb.prepare('DELETE FROM glossary_terms WHERE project_id = ?');
      const ins = this.sqliteDb.prepare(
        'INSERT INTO glossary_terms (id, project_id, source_term, target_term, locked, data_json) VALUES (?, ?, ?, ?, ?, ?)',
      );
      const tx = this.sqliteDb.transaction(() => {
        del.run(projectId);
        for (const t of terms) {
          ins.run(t.id, projectId, t.sourceTerm, t.targetTerm, t.locked ? 1 : 0, JSON.stringify(t));
        }
      });
      tx();
      return;
    }
    const store = this.readJson();
    store.glossary[projectId] = terms;
    this.writeJsonAtomic(store);
  }

  /* ---- Characters ---- */

  getCharacters(projectId: string): CharacterProfile[] {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT data_json FROM character_profiles WHERE project_id = ?')
        .all(projectId) as Array<{ data_json: string }>;
      return rows.map((r) => JSON.parse(r.data_json) as CharacterProfile);
    }
    return this.readJson().characters[projectId] ?? [];
  }

  saveCharacters(projectId: string, characters: CharacterProfile[]): void {
    if (this.sqliteDb) {
      const del = this.sqliteDb.prepare('DELETE FROM character_profiles WHERE project_id = ?');
      const ins = this.sqliteDb.prepare(
        'INSERT INTO character_profiles (id, project_id, name, data_json) VALUES (?, ?, ?, ?)',
      );
      const tx = this.sqliteDb.transaction(() => {
        del.run(projectId);
        for (const c of characters) {
          ins.run(c.id, projectId, c.name, JSON.stringify(c));
        }
      });
      tx();
      return;
    }
    const store = this.readJson();
    store.characters[projectId] = characters;
    this.writeJsonAtomic(store);
  }

  /* ---- Translation Memory ---- */

  getTm(): TranslationMemoryEntry[] {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT data_json FROM translation_memory ORDER BY updated_at DESC')
        .all() as Array<{ data_json: string }>;
      return rows.map((r) => JSON.parse(r.data_json) as TranslationMemoryEntry);
    }
    return this.readJson().tm;
  }

  saveTm(entries: TranslationMemoryEntry[]): void {
    if (this.sqliteDb) {
      const del = this.sqliteDb.prepare('DELETE FROM translation_memory');
      const ins = this.sqliteDb.prepare(
        `INSERT INTO translation_memory
          (id, source_text, target_text, source_lang, target_lang, project_name, approved, data_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const tx = this.sqliteDb.transaction(() => {
        del.run();
        for (const m of entries) {
          ins.run(
            m.id,
            m.sourceText,
            m.targetText,
            m.sourceLang,
            m.targetLang,
            m.projectName,
            m.approved ? 1 : 0,
            JSON.stringify(m),
            m.updatedAt,
          );
        }
      });
      tx();
      return;
    }
    const store = this.readJson();
    store.tm = entries;
    this.writeJsonAtomic(store);
  }

  /* ---- Builds & Restore Points ---- */

  getBuilds(projectId: string): BuildHistoryEntry[] {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT data_json FROM build_history WHERE project_id = ? ORDER BY built_at DESC')
        .all(projectId) as Array<{ data_json: string }>;
      return rows.map((r) => JSON.parse(r.data_json) as BuildHistoryEntry);
    }
    return Object.values(this.readJson().builds)
      .filter((b) => b.projectId === projectId)
      .sort((a, b) => b.builtAt.localeCompare(a.builtAt));
  }

  getBuildById(buildId: string): BuildHistoryEntry | null {
    if (this.sqliteDb) {
      const row = this.sqliteDb
        .prepare('SELECT data_json FROM build_history WHERE id = ?')
        .get(buildId) as { data_json: string } | undefined;
      return row ? (JSON.parse(row.data_json) as BuildHistoryEntry) : null;
    }
    return this.readJson().builds[buildId] ?? null;
  }

  saveBuild(build: BuildHistoryEntry): void {
    if (this.sqliteDb) {
      this.sqliteDb
        .prepare('INSERT INTO build_history (id, project_id, built_at, data_json) VALUES (?, ?, ?, ?)')
        .run(build.id, build.projectId, build.builtAt, JSON.stringify(build));
      return;
    }
    const store = this.readJson();
    store.builds[build.id] = build;
    this.writeJsonAtomic(store);
  }

  getRestorePoints(projectId: string): RestorePoint[] {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT data_json FROM restore_points WHERE project_id = ? ORDER BY created_at DESC')
        .all(projectId) as Array<{ data_json: string }>;
      return rows.map((r) => JSON.parse(r.data_json) as RestorePoint);
    }
    return Object.values(this.readJson().restorePoints)
      .filter((rp) => rp.projectId === projectId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getRestorePointById(rpId: string): RestorePoint | null {
    if (this.sqliteDb) {
      const row = this.sqliteDb
        .prepare('SELECT data_json FROM restore_points WHERE id = ?')
        .get(rpId) as { data_json: string } | undefined;
      return row ? (JSON.parse(row.data_json) as RestorePoint) : null;
    }
    return this.readJson().restorePoints[rpId] ?? null;
  }

  saveRestorePoint(rp: RestorePoint): void {
    if (this.sqliteDb) {
      this.sqliteDb
        .prepare(
          `INSERT INTO restore_points (id, project_id, build_id, created_at, active, data_json)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET active = excluded.active, data_json = excluded.data_json`,
        )
        .run(rp.id, rp.projectId, rp.buildId, rp.createdAt, rp.active ? 1 : 0, JSON.stringify(rp));
      return;
    }
    const store = this.readJson();
    store.restorePoints[rp.id] = rp;
    this.writeJsonAtomic(store);
  }

  /* ---- Diagnostics ---- */

  getLogs(projectId?: string): DiagnosticLogEntry[] {
    if (this.sqliteDb) {
      const rows = projectId
        ? (this.sqliteDb
            .prepare('SELECT data_json FROM diagnostic_logs WHERE project_id = ? ORDER BY timestamp DESC LIMIT 200')
            .all(projectId) as Array<{ data_json: string }>)
        : (this.sqliteDb
            .prepare('SELECT data_json FROM diagnostic_logs ORDER BY timestamp DESC LIMIT 200')
            .all() as Array<{ data_json: string }>);
      return rows.map((r) => JSON.parse(r.data_json) as DiagnosticLogEntry);
    }
    const logs = this.readJson().logs;
    return (projectId ? logs.filter((l) => l.projectId === projectId) : logs).slice(0, 200);
  }

  saveLog(log: DiagnosticLogEntry): void {
    if (this.sqliteDb) {
      this.sqliteDb
        .prepare(
          'INSERT INTO diagnostic_logs (id, timestamp, project_id, level, operation, data_json) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(log.id, log.timestamp, log.projectId ?? null, log.level, log.operation, JSON.stringify(log));
      return;
    }
    const store = this.readJson();
    store.logs.unshift(log);
    store.logs = store.logs.slice(0, 500);
    this.writeJsonAtomic(store);
  }

  /* ---- App Settings ---- */

  getAppSettings(): Record<string, unknown> {
    if (this.sqliteDb) {
      const row = this.sqliteDb
        .prepare('SELECT data_json FROM app_settings WHERE key = ?')
        .get('app_settings') as { data_json: string } | undefined;
      if (!row) return {};
      try {
        return JSON.parse(row.data_json) as Record<string, unknown>;
      } catch {
        return {};
      }
    }
    return this.readJson().settings ?? {};
  }

  saveAppSettings(patch: Record<string, unknown>): void {
    const merged: Record<string, unknown> = { ...this.getAppSettings() };
    for (const [key, val] of Object.entries(patch)) {
      if (val === undefined) {
        delete merged[key];
      } else {
        merged[key] = val;
      }
    }
    const updatedAt = new Date().toISOString();
    if (this.sqliteDb) {
      this.sqliteDb
        .prepare(
          `INSERT INTO app_settings (key, data_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET
             data_json = excluded.data_json,
             updated_at = excluded.updated_at`,
        )
        .run('app_settings', JSON.stringify(merged), updatedAt);
      return;
    }
    const store = this.readJson();
    store.settings = merged;
    this.writeJsonAtomic(store);
  }

  /* ---- Fonts, Audio, Subtitles, Checkpoints, Artwork Cache ---- */

  getFonts(projectId: string): GameFontAsset[] {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT data FROM fonts WHERE project_id = ? ORDER BY rowid ASC')
        .all(projectId) as Array<{ data: string }>;
      return rows.map((r) => JSON.parse(r.data) as GameFontAsset);
    }
    return this.readJson().fonts?.[projectId] ?? [];
  }

  saveFonts(projectId: string, fonts: GameFontAsset[]): void {
    if (this.sqliteDb) {
      const del = this.sqliteDb.prepare('DELETE FROM fonts WHERE project_id = ?');
      const ins = this.sqliteDb.prepare('INSERT INTO fonts (id, project_id, data) VALUES (?, ?, ?)');
      const tx = this.sqliteDb.transaction(() => {
        del.run(projectId);
        for (const f of fonts) {
          ins.run(f.id, projectId, JSON.stringify(f));
        }
      });
      tx();
      return;
    }
    const store = this.readJson();
    store.fonts = store.fonts ?? {};
    store.fonts[projectId] = fonts;
    this.writeJsonAtomic(store);
  }

  getAudioAssets(projectId: string): AudioAsset[] {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT data FROM audio_assets WHERE project_id = ? ORDER BY rowid ASC')
        .all(projectId) as Array<{ data: string }>;
      return rows.map((r) => JSON.parse(r.data) as AudioAsset);
    }
    return this.readJson().audioAssets?.[projectId] ?? [];
  }

  saveAudioAssets(projectId: string, assets: AudioAsset[]): void {
    if (this.sqliteDb) {
      const del = this.sqliteDb.prepare('DELETE FROM audio_assets WHERE project_id = ?');
      const ins = this.sqliteDb.prepare('INSERT INTO audio_assets (id, project_id, data) VALUES (?, ?, ?)');
      const tx = this.sqliteDb.transaction(() => {
        del.run(projectId);
        for (const a of assets) {
          ins.run(a.id, projectId, JSON.stringify(a));
        }
      });
      tx();
      return;
    }
    const store = this.readJson();
    store.audioAssets = store.audioAssets ?? {};
    store.audioAssets[projectId] = assets;
    this.writeJsonAtomic(store);
  }

  getSubtitles(projectId: string): SubtitleCue[] {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT data FROM subtitles WHERE project_id = ? ORDER BY rowid ASC')
        .all(projectId) as Array<{ data: string }>;
      return rows.map((r) => JSON.parse(r.data) as SubtitleCue);
    }
    return this.readJson().subtitles?.[projectId] ?? [];
  }

  saveSubtitles(projectId: string, cues: SubtitleCue[]): void {
    if (this.sqliteDb) {
      const del = this.sqliteDb.prepare('DELETE FROM subtitles WHERE project_id = ?');
      const ins = this.sqliteDb.prepare('INSERT INTO subtitles (id, project_id, data) VALUES (?, ?, ?)');
      const tx = this.sqliteDb.transaction(() => {
        del.run(projectId);
        for (const cue of cues) {
          const rowId = cue.id.startsWith(`${projectId}_`) ? cue.id : `${projectId}_${cue.id}`;
          ins.run(rowId, projectId, JSON.stringify(cue));
        }
      });
      tx();
      return;
    }
    const store = this.readJson();
    store.subtitles = store.subtitles ?? {};
    store.subtitles[projectId] = cues;
    this.writeJsonAtomic(store);
  }

  getCheckpoint(projectId: string): TranslationCheckpoint | null {
    if (this.sqliteDb) {
      const row = this.sqliteDb
        .prepare('SELECT data FROM translation_checkpoints WHERE project_id = ?')
        .get(projectId) as { data: string } | undefined;
      if (!row) return null;
      try {
        return JSON.parse(row.data) as TranslationCheckpoint;
      } catch {
        return null;
      }
    }
    return this.readJson().checkpoints?.[projectId] ?? null;
  }

  saveCheckpoint(projectId: string, checkpoint: TranslationCheckpoint): void {
    const updatedAt = checkpoint.updatedAt || new Date().toISOString();
    if (this.sqliteDb) {
      this.sqliteDb
        .prepare(
          `INSERT INTO translation_checkpoints (project_id, data, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(project_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
        )
        .run(projectId, JSON.stringify(checkpoint), updatedAt);
      return;
    }
    const store = this.readJson();
    store.checkpoints = store.checkpoints ?? {};
    store.checkpoints[projectId] = checkpoint;
    this.writeJsonAtomic(store);
  }

  clearCheckpoint(projectId: string): void {
    if (this.sqliteDb) {
      this.sqliteDb.prepare('DELETE FROM translation_checkpoints WHERE project_id = ?').run(projectId);
      return;
    }
    const store = this.readJson();
    if (store.checkpoints) {
      delete store.checkpoints[projectId];
      this.writeJsonAtomic(store);
    }
  }

  getArtworkCache(projectId: string): ArtworkMetadata | null {
    if (this.sqliteDb) {
      const row = this.sqliteDb
        .prepare('SELECT data FROM artwork_cache WHERE project_id = ?')
        .get(projectId) as { data: string } | undefined;
      if (!row) return null;
      try {
        return JSON.parse(row.data) as ArtworkMetadata;
      } catch {
        return null;
      }
    }
    return this.readJson().artworkCache?.[projectId] ?? null;
  }

  saveArtworkCache(projectId: string, metadata: ArtworkMetadata): void {
    const updatedAt = metadata.updatedAt || new Date().toISOString();
    if (this.sqliteDb) {
      this.sqliteDb
        .prepare(
          `INSERT INTO artwork_cache (project_id, data, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(project_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
        )
        .run(projectId, JSON.stringify(metadata), updatedAt);
      return;
    }
    const store = this.readJson();
    store.artworkCache = store.artworkCache ?? {};
    store.artworkCache[projectId] = metadata;
    this.writeJsonAtomic(store);
  }

  createDatabaseBackup(): string | null {
    const backupDir = path.join(this.dataDir, 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const source = this.sqliteDb ? this.dbPath : this.jsonPath;
    if (!fs.existsSync(source)) return null;
    const dest = path.join(backupDir, `qartugame-backup-${stamp}${path.extname(source)}`);
    fs.copyFileSync(source, dest);
    return dest;
  }
}
