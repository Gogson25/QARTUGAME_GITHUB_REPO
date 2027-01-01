import fs from 'fs';
import path from 'path';
import type {
  ArtworkMetadata,
  AudioAsset,
  BuildHistoryEntry,
  CharacterProfile,
  DatabaseInfo,
  DiagnosticLogEntry,
  EntriesPageRequest,
  EntriesPageResult,
  GameFontAsset,
  GameProject,
  GeminiUsageRecord,
  GlossaryTerm,
  KnowledgeBaseEntry,
  ProjectBackupRecord,
  ProjectStats,
  RecoveryPoint,
  ResourceFingerprint,
  RestorePoint,
  SubtitleCue,
  TmPageRequest,
  TmPageResult,
  TmUsageEvent,
  TranslationCheckpoint,
  TranslationEntry,
  TranslationMemoryEntry,
  UserFontItem,
} from '../../src/shared/types.js';
import { normalizeTmRecord } from '../../src/shared/tmEngine.js';
import { computeAuthoritativeProjectStats } from '../../src/shared/projectStats.js';

const CURRENT_SCHEMA_VERSION = 8;

const DEFAULT_KNOWLEDGE_BASE: KnowledgeBaseEntry[] = [
  {
    id: 'kb_ue_pak_iostore',
    category: 'archives',
    title: 'UE4/UE5 .pak vs IoStore (.utoc/.ucas)',
    content:
      'Legacy UE4 games ship cooked assets inside .pak files read by RePak. UE5 and late UE4 games often pair a thin .pak (containing .locres/.ini/config) with IoStore containers (.utoc/.ucas) handled by Retoc and CUE4Parse. Place Georgian localization mods under Content/Paks/~mods with a _P suffix so the engine mounts them with higher priority.',
    tags: ['ue4', 'ue5', 'pak', 'iostore', 'retoc', 'repak'],
    updatedAt: '2026-12-23T00:00:00.000Z',
  },
  {
    id: 'kb_locres_versions',
    category: 'engine',
    title: 'Unreal Engine LOCRES Versions (v0–v3)',
    content:
      'LOCRES v0 (Legacy) lacks a magic header and stores namespace/key hashes inline. v1 (Compact) uses a string table; v2 (Optimized) adds CRC32/CityHash64 key hashes; v3 (Optimized CityHash64 UTF-16) is standard across UE4.22+ and UE5. Always preserve Namespace + Key pairs even when English source strings are identical.',
    tags: ['locres', 'ue4', 'ue5', 'cityhash'],
    updatedAt: '2026-12-23T00:00:00.000Z',
  },
  {
    id: 'kb_georgian_fonts',
    category: 'fonts',
    title: 'Georgian Unicode Ranges & Slate CompositeFont',
    content:
      'Georgian UI localization requires complete Mkhedruli (U+10D0–U+10FF) and Mtavruli (U+1C90–U+1CBF) glyphs for all-caps headers, plus Georgian quotation marks („ “) and dashes (– —). In Unreal Engine, fonts are packaged as FontFace (.ufont) referenced by CompositeFont assets. Always validate extracted SFNT bytes via cmap Format 4/12 before assuming extraction succeeded.',
    tags: ['fonts', 'georgian', 'mkhedruli', 'mtavruli', 'ufont', 'slate'],
    updatedAt: '2026-12-23T00:00:00.000Z',
  },
  {
    id: 'kb_oodle_aes',
    category: 'troubleshooting',
    title: 'Oodle Compression & AES Keys',
    content:
      'Many commercial Unreal Engine archives use Oodle compression (oo2core_*_win64.dll) and optional AES-256 encryption. QartuGame never downloads proprietary Oodle DLLs; point Settings → Dependencies to the legitimate DLL shipped inside your own game installation.',
    tags: ['oodle', 'aes', 'compression', 'archives'],
    updatedAt: '2026-12-23T00:00:00.000Z',
  },
  {
    id: 'kb_unity_bundles_addressables',
    category: 'archives',
    title: 'Unity AssetBundles (UnityFS) & Addressables',
    content:
      'Unity games package assets inside SerializedFiles (.assets, level*), UnityFS AssetBundles (.bundle/.assetbundle with None or LZ4/LZ4HC blocks), and Addressables (StreamingAssets/aa/catalog.json or catalog.bin). QartuGame rebuilds only modified nodes/objects, preserves untouched nodes byte-for-byte, and updates matching catalog hashes without deleting catalogs or blindly disabling integrity checks. Remote Addressables URLs are reported honestly without downloading remote assets.',
    tags: ['unity', 'assetbundle', 'unityfs', 'lz4', 'addressables', 'catalog'],
    updatedAt: '2027-01-01T00:00:00.000Z',
  },
  {
    id: 'kb_unity_localization_tmp',
    category: 'engine',
    title: 'Unity Localization Package, Smart Strings & TextMeshPro',
    content:
      'Unity Localization pairs SharedTableData (stable numeric m_Id -> key mapping) with locale-specific StringTables and Smart String placeholders ({0}, {name}, plural/cond rules). TextMeshPro rich-text tags (<color>, <sprite>, <b>, <size>) must stay intact. Static TMP font atlases require pre-baked Mkhedruli (U+10D0–U+10FF) and Mtavruli (U+1C90–U+1CBF) glyphs; Dynamic TMP assets and legacy Font (ClassID 128) m_FontData can be upgraded cleanly.',
    tags: ['unity', 'localization', 'smart-strings', 'tmp', 'fonts', 'georgian'],
    updatedAt: '2027-01-01T00:00:00.000Z',
  },
  {
    id: 'kb_unity_mono_il2cpp',
    category: 'engine',
    title: 'Unity Mono vs IL2CPP Scripting Runtimes',
    content:
      'Mono builds store managed assemblies in <Game>_Data/Managed/. IL2CPP builds compile C# to native code (GameAssembly.dll) with metadata in global-metadata.dat. QartuGame prioritizes asset-based localization (.assets, bundles, StringTables, XLIFF, JSON/XML/CSV/UXML/YAML) and keeps GameAssembly.dll and global-metadata.dat strictly read-only to prevent binary corruption.',
    tags: ['unity', 'mono', 'il2cpp', 'metadata', 'safety'],
    updatedAt: '2027-01-01T00:00:00.000Z',
  },
  {
    id: 'kb_unity_i2_localization',
    category: 'engine',
    title: 'Unity I2 Localization (LanguageSourceAsset / CSV)',
    content:
      'QartuGame parses and rebuilds I2 Localization directly inside Unity SerializedFiles (TypeTree-backed and stripped canonical binary v2.7/v2.8.x with or without Languages_Touch) as well as exported I2 CSV tables. Term keys and TermTypes are preserved separately from visible text, existing locales remain untouched, and a Georgian (ka) language slot is created or updated with round-trip verification.',
    tags: ['unity', 'i2', 'localization', 'monobehaviour', 'binary', 'raft', 'firewatch'],
    updatedAt: '2027-01-01T00:00:00.000Z',
  },
  {
    id: 'kb_unity_monobehaviour_typetree',
    category: 'engine',
    title: 'Unity Custom MonoBehaviour & TypeTree Extraction',
    content:
      'When inline TypeTrees are present, QartuGame decodes nested structs, arrays, lists, and parallel key/value dictionaries inside custom MonoBehaviours, classifies player-facing text vs technical identifiers, and patches targeted string paths losslessly while keeping all booleans, numbers, PPtrs, and unknown fields intact. Mono ECMA-335 DLL metadata and IL2CPP global-metadata.dat are inspected read-only.',
    tags: ['unity', 'monobehaviour', 'typetree', 'dictionary', 'the-forest', 'mono', 'il2cpp'],
    updatedAt: '2027-01-01T00:00:00.000Z',
  },
  {
    id: 'kb_unity_tmp_sdf_generator',
    category: 'fonts',
    title: 'TextMeshPro (TMP) Georgian SDF Atlas Generation',
    content:
      'QartuGame uses opentype.js (MIT) to extract real TTF/OTF vector outlines and rasterize Euclidean Signed Distance Fields (Alpha8 + PNG preview) for Georgian Mkhedruli (U+10D0–U+10F0), Mtavruli (U+1C90–U+1CBF), punctuation, ASCII, and project-specific glyphs, producing TMP_FontAsset JSON descriptors, kerning, multi-atlas overflow pages, fallback linking, and SDF contrast validation. In-place swapping into stripped binary TMP FontAssets without TypeTree/Unity Editor bundle compilation still requires matching schema support.',
    tags: ['unity', 'tmp', 'textmeshpro', 'sdf', 'atlas', 'georgian', 'fonts'],
    updatedAt: '2027-01-01T00:00:00.000Z',
  },
  {
    id: 'kb_unity_extra_frameworks',
    category: 'engine',
    title: 'Additional Unity Localization Frameworks',
    content:
      'Strong-fingerprint adapters detect and process Smart Localization (RESX/XML), Lean Localization, Polyglot CSV, Yarn Spinner (.yarn/.strings.csv), Dialogue System for Unity (JSON), Fungus CSV, XML language databases, Firewatch-style flat UTF-8 JSON dictionaries, and SQLite localization databases (.db/.sqlite/.sqlite3 via safe copy-based better-sqlite3 rebuilds).',
    tags: ['unity', 'yarn', 'dialogue-system', 'smart-localization', 'lean', 'polyglot', 'fungus', 'sqlite', 'xml'],
    updatedAt: '2027-01-01T00:00:00.000Z',
  },
];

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
  `CREATE INDEX IF NOT EXISTS idx_entries_project_namespace ON translation_entries(project_id, namespace);`,
  `CREATE TABLE IF NOT EXISTS knowledge_base (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    tags_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS resource_fingerprints (
    project_id TEXT NOT NULL,
    relative_path TEXT NOT NULL,
    data_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, relative_path),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );`,
  `CREATE TABLE IF NOT EXISTS gemini_usage_history (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    model TEXT NOT NULL,
    created_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_gemini_usage_created ON gemini_usage_history(created_at DESC);`,
  `CREATE INDEX IF NOT EXISTS idx_tm_source ON translation_memory(source_text);`,
  `CREATE INDEX IF NOT EXISTS idx_tm_approved ON translation_memory(approved);`,
  `CREATE INDEX IF NOT EXISTS idx_tm_updated ON translation_memory(updated_at DESC);`,
  `CREATE TABLE IF NOT EXISTS tm_usage_events (
    id TEXT PRIMARY KEY,
    tm_id TEXT NOT NULL,
    project_id TEXT,
    match_type TEXT NOT NULL,
    reused INTEGER NOT NULL DEFAULT 1,
    avoided_request INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_tm_usage_project ON tm_usage_events(project_id, created_at DESC);`,
  `CREATE TABLE IF NOT EXISTS recovery_points (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_recovery_project_created ON recovery_points(project_id, created_at DESC);`,
  `CREATE TABLE IF NOT EXISTS project_backups (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_backups_project_created ON project_backups(project_id, created_at DESC);`,
  `CREATE TABLE IF NOT EXISTS user_fonts (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    name TEXT NOT NULL,
    added_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_user_fonts_project ON user_fonts(project_id, sha256);`,
  `CREATE TABLE IF NOT EXISTS font_assignments (
    project_id TEXT NOT NULL,
    game_font_id TEXT NOT NULL,
    replacement_font_id TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, game_font_id),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );`,
];

interface JsonStoreShape {
  projects: Record<string, GameProject>;
  entries: Record<string, TranslationEntry[]>;
  glossary: Record<string, GlossaryTerm[]>;
  characters: Record<string, CharacterProfile[]>;
  fonts?: Record<string, GameFontAsset[]>;
  userFonts?: UserFontItem[];
  fontAssignments?: Record<string, Record<string, string>>;
  audioAssets?: Record<string, AudioAsset[]>;
  subtitles?: Record<string, SubtitleCue[]>;
  checkpoints?: Record<string, TranslationCheckpoint>;
  artworkCache?: Record<string, ArtworkMetadata>;
  knowledgeBase?: KnowledgeBaseEntry[];
  resourceFingerprints?: Record<string, ResourceFingerprint[]>;
  geminiUsageHistory?: GeminiUsageRecord[];
  tm: TranslationMemoryEntry[];
  tmUsageEvents?: TmUsageEvent[];
  builds: Record<string, BuildHistoryEntry>;
  restorePoints: Record<string, RestorePoint>;
  recoveryPoints?: RecoveryPoint[];
  projectBackups?: ProjectBackupRecord[];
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
  close?: () => void;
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
  private activeDriver: 'sqlite' | 'json-atomic' = 'json-atomic';
  private driverError: string | undefined = undefined;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.dbPath = path.join(this.dataDir, 'qartugame.sqlite');
    this.jsonPath = path.join(this.dataDir, 'qartugame.store.json');
  }

  async init(): Promise<{ driver: 'sqlite' | 'json-atomic'; driverError?: string }> {
    try {
      const modName = 'better-sqlite3';
      const sqliteModule = await import(/* @vite-ignore */ modName);
      const DatabaseCtor = sqliteModule.default ?? sqliteModule;
      const db = new DatabaseCtor(this.dbPath) as SqliteInstance;
      db.pragma('journal_mode = WAL');
      db.pragma('foreign_keys = ON');
      // Create a pre-migration recovery backup if an existing database has an older schema version
      try {
        const hasMigrations = db
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'")
          .get();
        if (hasMigrations) {
          const row = db.prepare('SELECT MAX(version) as v FROM schema_migrations').get() as { v?: number } | undefined;
          const prevVersion = typeof row?.v === 'number' ? row.v : 0;
          if (prevVersion > 0 && prevVersion < CURRENT_SCHEMA_VERSION && fs.existsSync(this.dbPath)) {
            const backupDir = path.join(this.dataDir, 'backups');
            fs.mkdirSync(backupDir, { recursive: true });
            const stamp = new Date().toISOString().replace(/[:.]/g, '-');
            const dest = path.join(backupDir, `pre-migration-v${prevVersion}-to-v${CURRENT_SCHEMA_VERSION}-${stamp}.sqlite`);
            fs.copyFileSync(this.dbPath, dest);
          }
        }
      } catch {
        // Pre-migration backup is best-effort; never block startup on non-fatal copy error
      }
      for (const stmt of SQLITE_MIGRATIONS) {
        db.exec(stmt);
      }
      db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        CURRENT_SCHEMA_VERSION,
        new Date().toISOString(),
      );
      this.sqliteDb = db;
      this.activeDriver = 'sqlite';
      this.driverError = undefined;
      this.migrateFromJsonIfNeeded();
      const existingKbIds = new Set(this.getKnowledgeBase().map((k) => k.id));
      for (const entry of DEFAULT_KNOWLEDGE_BASE) {
        if (!existingKbIds.has(entry.id)) {
          this.saveKnowledgeBaseEntry(entry);
        }
      }
      return { driver: 'sqlite' };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.activeDriver = 'json-atomic';
      this.driverError = reason;
      console.warn(`[QartuDatabase] SQLite driver unavailable (${reason}). Falling back to atomic JSON store at ${this.jsonPath}.`);
      if (!fs.existsSync(this.jsonPath)) {
        this.writeJsonAtomic({
          projects: {},
          entries: {},
          glossary: {},
          characters: {},
          fonts: {},
          userFonts: [],
          fontAssignments: {},
          audioAssets: {},
          subtitles: {},
          checkpoints: {},
          artworkCache: {},
          knowledgeBase: DEFAULT_KNOWLEDGE_BASE,
          resourceFingerprints: {},
          geminiUsageHistory: [],
          tm: [],
          tmUsageEvents: [],
          builds: {},
          restorePoints: {},
          recoveryPoints: [],
          projectBackups: [],
          logs: [],
          settings: {},
        });
      } else {
        const existingKbIds = new Set(this.getKnowledgeBase().map((k) => k.id));
        for (const entry of DEFAULT_KNOWLEDGE_BASE) {
          if (!existingKbIds.has(entry.id)) {
            this.saveKnowledgeBaseEntry(entry);
          }
        }
      }
      return { driver: 'json-atomic', driverError: reason };
    }
  }

  getDataDir(): string {
    return this.dataDir;
  }

  runIntegrityCheck(): { ok: boolean; driver: 'sqlite' | 'json-atomic'; details: string } {
    if (this.sqliteDb) {
      try {
        const res = this.sqliteDb.prepare('PRAGMA integrity_check').get() as Record<string, unknown> | undefined;
        const value = res ? String(Object.values(res)[0] ?? '') : '';
        const ok = value.toLowerCase() === 'ok';
        return {
          ok,
          driver: 'sqlite',
          details: ok ? 'PRAGMA integrity_check returned ok' : `PRAGMA integrity_check returned: ${value || 'unknown'}`,
        };
      } catch (err) {
        return {
          ok: false,
          driver: 'sqlite',
          details: err instanceof Error ? err.message : String(err),
        };
      }
    }
    try {
      if (!fs.existsSync(this.jsonPath)) {
        return { ok: false, driver: 'json-atomic', details: `JSON database store missing at ${this.jsonPath}` };
      }
      const raw = fs.readFileSync(this.jsonPath, 'utf-8');
      JSON.parse(raw);
      return {
        ok: true,
        driver: 'json-atomic',
        details: `Atomic JSON store parsed cleanly (${Math.round(Buffer.byteLength(raw) / 1024)} KB)${this.driverError ? ` · SQLite fallback: ${this.driverError}` : ''}`,
      };
    } catch (err) {
      return {
        ok: false,
        driver: 'json-atomic',
        details: err instanceof Error ? err.message : String(err),
      };
    }
  }

  getInfo(): DatabaseInfo {
    const filePath = this.activeDriver === 'sqlite' ? this.dbPath : this.jsonPath;
    let fileSizeBytes = 0;
    try {
      if (fs.existsSync(filePath)) fileSizeBytes = fs.statSync(filePath).size;
    } catch {
      fileSizeBytes = 0;
    }
    const projects = this.getProjects();
    let totalEntries = 0;
    if (this.sqliteDb) {
      const row = this.sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM translation_entries').get() as { cnt?: number } | undefined;
      totalEntries = Number(row?.cnt ?? 0);
    } else {
      const store = this.readJson();
      for (const list of Object.values(store.entries)) totalEntries += list.length;
    }
    return {
      driver: this.activeDriver,
      driverError: this.driverError,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      dbPath: filePath,
      fileSizeBytes,
      projectCount: projects.length,
      entryCount: totalEntries,
    };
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
        userFonts: raw.userFonts ?? [],
        fontAssignments: raw.fontAssignments ?? {},
        audioAssets: raw.audioAssets ?? {},
        subtitles: raw.subtitles ?? {},
        checkpoints: raw.checkpoints ?? {},
        artworkCache: raw.artworkCache ?? {},
        knowledgeBase: raw.knowledgeBase ?? [],
        resourceFingerprints: raw.resourceFingerprints ?? {},
        geminiUsageHistory: raw.geminiUsageHistory ?? [],
        tm: raw.tm ?? [],
        tmUsageEvents: raw.tmUsageEvents ?? [],
        builds: raw.builds ?? {},
        restorePoints: raw.restorePoints ?? {},
        recoveryPoints: raw.recoveryPoints ?? [],
        projectBackups: raw.projectBackups ?? [],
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
        userFonts: [],
        fontAssignments: {},
        audioAssets: {},
        subtitles: {},
        checkpoints: {},
        artworkCache: {},
        knowledgeBase: [],
        resourceFingerprints: {},
        geminiUsageHistory: [],
        tm: [],
        tmUsageEvents: [],
        builds: {},
        restorePoints: {},
        recoveryPoints: [],
        projectBackups: [],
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

  private migrateFromJsonIfNeeded(): void {
    if (!this.sqliteDb || !fs.existsSync(this.jsonPath)) return;

    try {
      const projectCount = Number(
        (this.sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM projects').get() as { cnt?: number } | undefined)?.cnt ?? 0,
      );
      const tmCount = Number(
        (this.sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM translation_memory').get() as { cnt?: number } | undefined)
          ?.cnt ?? 0,
      );
      const userFontCount = Number(
        (this.sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM user_fonts').get() as { cnt?: number } | undefined)?.cnt ??
          0,
      );
      if (projectCount > 0 || tmCount > 0 || userFontCount > 0) {
        return;
      }

      const rawText = fs.readFileSync(this.jsonPath, 'utf-8');
      const parsed = JSON.parse(rawText) as Partial<JsonStoreShape>;
      const projects = Object.values(parsed.projects ?? {});
      const hasData =
        projects.length > 0 ||
        (parsed.tm?.length ?? 0) > 0 ||
        (parsed.userFonts?.length ?? 0) > 0 ||
        Object.keys(parsed.settings ?? {}).length > 0;
      if (!hasData) {
        return;
      }

      // Always keep a timestamped backup copy of the JSON store before migrating
      try {
        const backupDir = path.join(this.dataDir, 'backups');
        fs.mkdirSync(backupDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        fs.copyFileSync(this.jsonPath, path.join(backupDir, `pre-sqlite-migration-${stamp}.json`));
      } catch {
        // Best-effort backup copy; never discard original JSON file
      }

      const validProjectIds = new Set(projects.map((p) => p.id));
      const runMigration = this.sqliteDb.transaction(() => {
        for (const project of projects) {
          this.saveProject(project);
        }
        for (const [projectId, entries] of Object.entries(parsed.entries ?? {})) {
          if (validProjectIds.has(projectId) && Array.isArray(entries) && entries.length > 0) {
            this.saveEntries(projectId, entries);
          }
        }
        for (const [projectId, terms] of Object.entries(parsed.glossary ?? {})) {
          if (validProjectIds.has(projectId) && Array.isArray(terms) && terms.length > 0) {
            this.saveGlossary(projectId, terms);
          }
        }
        for (const [projectId, chars] of Object.entries(parsed.characters ?? {})) {
          if (validProjectIds.has(projectId) && Array.isArray(chars) && chars.length > 0) {
            this.saveCharacters(projectId, chars);
          }
        }
        for (const [projectId, fonts] of Object.entries(parsed.fonts ?? {})) {
          if (validProjectIds.has(projectId) && Array.isArray(fonts) && fonts.length > 0) {
            this.saveFonts(projectId, fonts);
          }
        }
        for (const userFont of parsed.userFonts ?? []) {
          this.saveUserFont(userFont);
        }
        for (const [projectId, assignments] of Object.entries(parsed.fontAssignments ?? {})) {
          if (!validProjectIds.has(projectId) || !assignments) continue;
          for (const [gameFontId, replacementFontId] of Object.entries(assignments)) {
            this.setFontAssignment(projectId, gameFontId, replacementFontId || null);
          }
        }
        for (const [projectId, assets] of Object.entries(parsed.audioAssets ?? {})) {
          if (validProjectIds.has(projectId) && Array.isArray(assets) && assets.length > 0) {
            this.saveAudioAssets(projectId, assets);
          }
        }
        for (const [projectId, cues] of Object.entries(parsed.subtitles ?? {})) {
          if (validProjectIds.has(projectId) && Array.isArray(cues) && cues.length > 0) {
            this.saveSubtitles(projectId, cues);
          }
        }
        for (const [projectId, checkpoint] of Object.entries(parsed.checkpoints ?? {})) {
          if (validProjectIds.has(projectId) && checkpoint) {
            this.saveCheckpoint(projectId, checkpoint);
          }
        }
        for (const [projectId, artwork] of Object.entries(parsed.artworkCache ?? {})) {
          if (validProjectIds.has(projectId) && artwork) {
            this.saveArtworkCache(projectId, artwork);
          }
        }
        for (const [projectId, fps] of Object.entries(parsed.resourceFingerprints ?? {})) {
          if (validProjectIds.has(projectId) && Array.isArray(fps) && fps.length > 0) {
            this.saveResourceFingerprints(projectId, fps);
          }
        }
        if (Array.isArray(parsed.tm) && parsed.tm.length > 0) {
          this.saveTm(parsed.tm);
        }
        for (const evt of parsed.tmUsageEvents ?? []) {
          this.saveTmUsageEvent(evt);
        }
        for (const build of Object.values(parsed.builds ?? {})) {
          if (build && validProjectIds.has(build.projectId)) {
            this.saveBuild(build);
          }
        }
        for (const rp of Object.values(parsed.restorePoints ?? {})) {
          if (rp && validProjectIds.has(rp.projectId)) {
            this.saveRestorePoint(rp);
          }
        }
        for (const rec of parsed.recoveryPoints ?? []) {
          this.saveRecoveryPoint(rec);
        }
        for (const bkp of parsed.projectBackups ?? []) {
          this.saveProjectBackup(bkp);
        }
        for (const log of parsed.logs ?? []) {
          this.saveLog(log);
        }
        for (const usage of parsed.geminiUsageHistory ?? []) {
          this.saveUsageRecord(usage);
        }
        for (const kb of parsed.knowledgeBase ?? []) {
          this.saveKnowledgeBaseEntry(kb);
        }
        if (parsed.settings && Object.keys(parsed.settings).length > 0) {
          this.saveAppSettings(parsed.settings);
        }
      });

      runMigration();
      console.info(
        `[QartuDatabase] Migrated ${projects.length} project(s) and ${(parsed.tm ?? []).length} TM record(s) from JSON store to SQLite.`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[QartuDatabase] JSON-to-SQLite migration skipped due to error: ${msg}`);
    }
  }

  /* ---- Projects ---- */

  recomputeAndSyncProjectStats(projectId: string): ProjectStats | null {
    if (this.sqliteDb) {
      const row = this.sqliteDb
        .prepare('SELECT data_json FROM projects WHERE id = ?')
        .get(projectId) as { data_json: string } | undefined;
      if (!row) return null;
      const project = JSON.parse(row.data_json) as GameProject;
      const nextStats = computeAuthoritativeProjectStats(
        this.getEntries(projectId),
        this.getFonts(projectId),
        this.getAudioAssets(projectId),
      );
      if (JSON.stringify(project.stats) !== JSON.stringify(nextStats)) {
        const updatedProject: GameProject = { ...project, stats: nextStats };
        this.sqliteDb
          .prepare('UPDATE projects SET data_json = ? WHERE id = ?')
          .run(JSON.stringify(updatedProject), projectId);
      }
      return nextStats;
    }

    const store = this.readJson();
    const project = store.projects[projectId];
    if (!project) return null;
    const nextStats = computeAuthoritativeProjectStats(
      store.entries[projectId] ?? [],
      store.fonts?.[projectId] ?? [],
      store.audioAssets?.[projectId] ?? [],
    );
    if (JSON.stringify(project.stats) !== JSON.stringify(nextStats)) {
      store.projects[projectId] = { ...project, stats: nextStats };
      this.writeJsonAtomic(store);
    }
    return nextStats;
  }

  getProjects(): GameProject[] {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT id, data_json FROM projects ORDER BY updated_at DESC')
        .all() as Array<{ id: string; data_json: string }>;
      const countEntriesStmt = this.sqliteDb.prepare(
        'SELECT COUNT(*) AS cnt FROM translation_entries WHERE project_id = ?',
      );
      const countFontsStmt = this.sqliteDb.prepare(
        'SELECT COUNT(*) AS cnt FROM fonts WHERE project_id = ?',
      );
      return rows.map((r) => {
        const project = JSON.parse(r.data_json) as GameProject;
        const missingExtendedStats = project.stats?.uniqueVisibleStrings === undefined;
        let needsSync = missingExtendedStats;
        if (!needsSync && (project.stats?.totalStrings ?? 0) === 0) {
          const cnt = (countEntriesStmt.get(r.id) as { cnt: number } | undefined)?.cnt ?? 0;
          if (cnt > 0) needsSync = true;
        }
        if (!needsSync && (project.stats?.totalFonts ?? 0) === 0) {
          const cnt = (countFontsStmt.get(r.id) as { cnt: number } | undefined)?.cnt ?? 0;
          if (cnt > 0) needsSync = true;
        }
        if (needsSync) {
          const synced = this.recomputeAndSyncProjectStats(r.id);
          if (synced) {
            return { ...project, stats: synced };
          }
        }
        return project;
      });
    }
    const store = this.readJson();
    return Object.values(store.projects)
      .map((project) => {
        const pEntries = store.entries[project.id] ?? [];
        const pFonts = store.fonts?.[project.id] ?? [];
        const pAudio = store.audioAssets?.[project.id] ?? [];
        const needsSync =
          project.stats?.uniqueVisibleStrings === undefined ||
          ((project.stats?.totalStrings ?? 0) === 0 && pEntries.length > 0) ||
          ((project.stats?.totalFonts ?? 0) === 0 && pFonts.length > 0);
        if (needsSync) {
          const synced = computeAuthoritativeProjectStats(pEntries, pFonts, pAudio);
          return { ...project, stats: synced };
        }
        return project;
      })
      .sort((a, b) => b.lastModified.localeCompare(a.lastModified));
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
        this.sqliteDb!.prepare('DELETE FROM resource_fingerprints WHERE project_id = ?').run(projectId);
        this.sqliteDb!.prepare('DELETE FROM gemini_usage_history WHERE project_id = ?').run(projectId);
        this.sqliteDb!.prepare("DELETE FROM user_fonts WHERE project_id = ? AND project_id != 'global'").run(projectId);
        this.sqliteDb!.prepare('DELETE FROM font_assignments WHERE project_id = ?').run(projectId);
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
    if (store.userFonts) {
      store.userFonts = store.userFonts.filter((u) => u.projectId === 'global' || u.projectId !== projectId);
    }
    if (store.fontAssignments) delete store.fontAssignments[projectId];
    if (store.audioAssets) delete store.audioAssets[projectId];
    if (store.subtitles) delete store.subtitles[projectId];
    if (store.checkpoints) delete store.checkpoints[projectId];
    if (store.artworkCache) delete store.artworkCache[projectId];
    if (store.resourceFingerprints) delete store.resourceFingerprints[projectId];
    if (store.geminiUsageHistory) {
      store.geminiUsageHistory = store.geminiUsageHistory.filter((r) => r.projectId !== projectId);
    }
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
      this.recomputeAndSyncProjectStats(projectId);
      return;
    }
    const store = this.readJson();
    store.entries[projectId] = entries;
    if (store.projects[projectId]) {
      store.projects[projectId] = {
        ...store.projects[projectId],
        stats: computeAuthoritativeProjectStats(
          entries,
          store.fonts?.[projectId] ?? [],
          store.audioAssets?.[projectId] ?? [],
        ),
      };
    }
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
      this.recomputeAndSyncProjectStats(projectId);
      return;
    }
    const store = this.readJson();
    const current = store.entries[projectId] ?? [];
    const byId = new Map(current.map((e) => [e.id, e]));
    for (const e of entries) {
      byId.set(e.id, e);
    }
    store.entries[projectId] = [...byId.values()];
    if (store.projects[projectId]) {
      store.projects[projectId] = {
        ...store.projects[projectId],
        stats: computeAuthoritativeProjectStats(
          store.entries[projectId],
          store.fonts?.[projectId] ?? [],
          store.audioAssets?.[projectId] ?? [],
        ),
      };
    }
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

  /* ---- Translation Memory 2.0 ---- */

  getTm(): TranslationMemoryEntry[] {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT data_json FROM translation_memory ORDER BY updated_at DESC')
        .all() as Array<{ data_json: string }>;
      return rows.map((r) => normalizeTmRecord(JSON.parse(r.data_json) as TranslationMemoryEntry));
    }
    return this.readJson().tm.map(normalizeTmRecord);
  }

  getTmPage(req: TmPageRequest): TmPageResult {
    const offset = Math.max(0, req.offset || 0);
    const limit = Math.max(1, Math.min(200, req.limit || 50));
    const search = (req.search ?? '').trim().toLowerCase();
    const scope = req.scope && req.scope !== 'all' ? req.scope : null;
    const approvalStatus = req.approvalStatus && req.approvalStatus !== 'all' ? req.approvalStatus : null;
    const projectId = req.projectId && req.projectId !== 'all' ? req.projectId : null;
    const category = req.category && req.category !== 'all' ? req.category.toLowerCase() : null;

    const all = this.getTm();
    const filtered = all.filter((r) => {
      if (scope && r.scope !== scope) return false;
      if (approvalStatus && r.approvalStatus !== approvalStatus) return false;
      if (projectId && r.projectId !== projectId) return false;
      if (category && (r.contextCategory || '').toLowerCase() !== category) return false;
      if (search) {
        const hay = `${r.sourceText} ${r.targetText} ${r.projectName} ${r.speaker ?? ''} ${r.contextNote ?? ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    return {
      entries: filtered.slice(offset, offset + limit),
      total: filtered.length,
      offset,
      limit,
    };
  }

  upsertTmRecord(rawEntry: TranslationMemoryEntry): void {
    const m = normalizeTmRecord(rawEntry);
    if (this.sqliteDb) {
      this.sqliteDb
        .prepare(
          `INSERT INTO translation_memory
            (id, source_text, target_text, source_lang, target_lang, project_name, approved, data_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             source_text = excluded.source_text,
             target_text = excluded.target_text,
             source_lang = excluded.source_lang,
             target_lang = excluded.target_lang,
             project_name = excluded.project_name,
             approved = excluded.approved,
             data_json = excluded.data_json,
             updated_at = excluded.updated_at`,
        )
        .run(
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
      return;
    }
    const store = this.readJson();
    const idx = store.tm.findIndex((x) => x.id === m.id);
    if (idx >= 0) store.tm[idx] = m;
    else store.tm.unshift(m);
    this.writeJsonAtomic(store);
  }

  deleteTmRecord(id: string): void {
    if (this.sqliteDb) {
      this.sqliteDb.prepare('DELETE FROM translation_memory WHERE id = ?').run(id);
      return;
    }
    const store = this.readJson();
    store.tm = store.tm.filter((x) => x.id !== id);
    this.writeJsonAtomic(store);
  }

  getTmUsageEvents(projectId?: string): TmUsageEvent[] {
    if (this.sqliteDb) {
      const rows = projectId
        ? (this.sqliteDb
            .prepare('SELECT data_json FROM tm_usage_events WHERE project_id = ? ORDER BY created_at DESC LIMIT 1000')
            .all(projectId) as Array<{ data_json: string }>)
        : (this.sqliteDb
            .prepare('SELECT data_json FROM tm_usage_events ORDER BY created_at DESC LIMIT 1000')
            .all() as Array<{ data_json: string }>);
      return rows.map((r) => JSON.parse(r.data_json) as TmUsageEvent);
    }
    const list = this.readJson().tmUsageEvents ?? [];
    return (projectId ? list.filter((e) => e.projectId === projectId) : list).slice(0, 1000);
  }

  saveTmUsageEvent(event: TmUsageEvent): void {
    if (this.sqliteDb) {
      this.sqliteDb
        .prepare(
          `INSERT INTO tm_usage_events
            (id, tm_id, project_id, match_type, reused, avoided_request, created_at, data_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json`,
        )
        .run(
          event.id,
          event.tmId,
          event.projectId ?? null,
          event.matchType,
          event.reused ? 1 : 0,
          event.avoidedGeminiRequest ? 1 : 0,
          event.timestamp,
          JSON.stringify(event),
        );
      return;
    }
    const store = this.readJson();
    store.tmUsageEvents = store.tmUsageEvents ?? [];
    store.tmUsageEvents.unshift(event);
    store.tmUsageEvents = store.tmUsageEvents.slice(0, 2000);
    this.writeJsonAtomic(store);
  }

  saveTm(entries: TranslationMemoryEntry[]): void {
    const normalized = entries.map(normalizeTmRecord);
    if (this.sqliteDb) {
      const del = this.sqliteDb.prepare('DELETE FROM translation_memory');
      const ins = this.sqliteDb.prepare(
        `INSERT INTO translation_memory
          (id, source_text, target_text, source_lang, target_lang, project_name, approved, data_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const tx = this.sqliteDb.transaction(() => {
        del.run();
        for (const m of normalized) {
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
    store.tm = normalized;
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
    let raw: Record<string, unknown> = {};
    if (this.sqliteDb) {
      const row = this.sqliteDb
        .prepare('SELECT data_json FROM app_settings WHERE key = ?')
        .get('app_settings') as { data_json: string } | undefined;
      if (row) {
        try {
          raw = JSON.parse(row.data_json) as Record<string, unknown>;
        } catch {
          raw = {};
        }
      }
    } else {
      raw = this.readJson().settings ?? {};
    }
    if (raw.closeToTray === undefined && typeof raw.minimizeToTray === 'boolean') {
      return { ...raw, closeToTray: raw.minimizeToTray };
    }
    return raw;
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
    if (typeof patch.closeToTray === 'boolean') {
      merged.closeToTray = patch.closeToTray;
      merged.minimizeToTray = patch.closeToTray;
    } else if (typeof patch.minimizeToTray === 'boolean' && patch.closeToTray === undefined) {
      merged.closeToTray = patch.minimizeToTray;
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
      const existing = this.getFonts(projectId);
      const existingMap = new Map(existing.map((f) => [f.id, f]));
      const upsert = this.sqliteDb.prepare(
        `INSERT INTO fonts (id, project_id, data) VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
      );
      const tx = this.sqliteDb.transaction(() => {
        for (const f of fonts) {
          const prev = existingMap.get(f.id);
          const merged: GameFontAsset = prev
            ? {
                ...prev,
                ...f,
                replacementFontId: 'replacementFontId' in f ? f.replacementFontId : prev.replacementFontId,
                noReplacementNeeded: 'noReplacementNeeded' in f ? f.noReplacementNeeded : prev.noReplacementNeeded,
              }
            : f;
          upsert.run(merged.id, projectId, JSON.stringify(merged));
          existingMap.delete(merged.id);
        }
        // Retain any existing fonts not explicitly in the new list so inventory count never drops unexpectedly
        for (const [id, prev] of existingMap.entries()) {
          const staleMerged: GameFontAsset = { ...prev, isStale: true };
          upsert.run(id, projectId, JSON.stringify(staleMerged));
        }
      });
      tx();
      this.recomputeAndSyncProjectStats(projectId);
      return;
    }
    const store = this.readJson();
    store.fonts = store.fonts ?? {};
    const existing = store.fonts[projectId] ?? [];
    const existingMap = new Map(existing.map((f) => [f.id, f]));
    const mergedList = fonts.map((f) => {
      const prev = existingMap.get(f.id);
      existingMap.delete(f.id);
      return prev
        ? {
            ...prev,
            ...f,
            replacementFontId: 'replacementFontId' in f ? f.replacementFontId : prev.replacementFontId,
            noReplacementNeeded: 'noReplacementNeeded' in f ? f.noReplacementNeeded : prev.noReplacementNeeded,
          }
        : f;
    });
    for (const prev of existingMap.values()) {
      mergedList.push({ ...prev, isStale: true });
    }
    store.fonts[projectId] = mergedList;
    if (store.projects[projectId]) {
      store.projects[projectId] = {
        ...store.projects[projectId],
        stats: computeAuthoritativeProjectStats(
          store.entries[projectId] ?? [],
          mergedList,
          store.audioAssets?.[projectId] ?? [],
        ),
      };
    }
    this.writeJsonAtomic(store);
  }

  /* ---- Managed User Fonts & Persistent Font Assignments ---- */

  getUserFonts(projectId?: string): UserFontItem[] {
    if (this.sqliteDb) {
      const rows = projectId
        ? (this.sqliteDb
            .prepare('SELECT data_json FROM user_fonts WHERE project_id = ? OR project_id = ? ORDER BY added_at DESC')
            .all(projectId, 'global') as Array<{ data_json: string }>)
        : (this.sqliteDb
            .prepare('SELECT data_json FROM user_fonts ORDER BY added_at DESC')
            .all() as Array<{ data_json: string }>);
      return rows.map((r) => JSON.parse(r.data_json) as UserFontItem);
    }
    const all = this.readJson().userFonts ?? [];
    if (!projectId) return all;
    return all.filter((u) => u.projectId === projectId || u.projectId === 'global');
  }

  saveUserFont(item: UserFontItem): void {
    if (this.sqliteDb) {
      this.sqliteDb
        .prepare(
          `INSERT INTO user_fonts (id, project_id, sha256, name, added_at, data_json)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             project_id = excluded.project_id,
             sha256 = excluded.sha256,
             name = excluded.name,
             data_json = excluded.data_json`,
        )
        .run(item.id, item.projectId, item.sha256, item.name, item.addedAt, JSON.stringify(item));
      return;
    }
    const store = this.readJson();
    const list = (store.userFonts ?? []).filter((u) => u.id !== item.id);
    list.unshift(item);
    store.userFonts = list;
    this.writeJsonAtomic(store);
  }

  deleteUserFont(fontId: string): void {
    if (this.sqliteDb) {
      this.sqliteDb.prepare('DELETE FROM user_fonts WHERE id = ?').run(fontId);
      return;
    }
    const store = this.readJson();
    store.userFonts = (store.userFonts ?? []).filter((u) => u.id !== fontId);
    this.writeJsonAtomic(store);
  }

  getFontAssignments(projectId: string): Record<string, string> {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT game_font_id, replacement_font_id FROM font_assignments WHERE project_id = ?')
        .all(projectId) as Array<{ game_font_id: string; replacement_font_id: string }>;
      const map: Record<string, string> = {};
      for (const r of rows) {
        map[r.game_font_id] = r.replacement_font_id;
      }
      return map;
    }
    return this.readJson().fontAssignments?.[projectId] ?? {};
  }

  setFontAssignment(projectId: string, gameFontId: string, replacementFontId: string | null): void {
    const now = new Date().toISOString();
    if (this.sqliteDb) {
      if (!replacementFontId) {
        this.sqliteDb
          .prepare('DELETE FROM font_assignments WHERE project_id = ? AND game_font_id = ?')
          .run(projectId, gameFontId);
      } else {
        this.sqliteDb
          .prepare(
            `INSERT INTO font_assignments (project_id, game_font_id, replacement_font_id, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(project_id, game_font_id) DO UPDATE SET
               replacement_font_id = excluded.replacement_font_id,
               updated_at = excluded.updated_at`,
          )
          .run(projectId, gameFontId, replacementFontId, now);
      }
      return;
    }
    const store = this.readJson();
    store.fontAssignments = store.fontAssignments ?? {};
    const projMap = { ...(store.fontAssignments[projectId] ?? {}) };
    if (!replacementFontId) {
      delete projMap[gameFontId];
    } else {
      projMap[gameFontId] = replacementFontId;
    }
    store.fontAssignments[projectId] = projMap;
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
      this.recomputeAndSyncProjectStats(projectId);
      return;
    }
    const store = this.readJson();
    store.audioAssets = store.audioAssets ?? {};
    store.audioAssets[projectId] = assets;
    if (store.projects[projectId]) {
      store.projects[projectId] = {
        ...store.projects[projectId],
        stats: computeAuthoritativeProjectStats(
          store.entries[projectId] ?? [],
          store.fonts?.[projectId] ?? [],
          assets,
        ),
      };
    }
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

  /* ---- Paginated Entry Search & Counts ---- */

  getEntryCounts(projectId: string): Record<string, number> {
    const counts: Record<string, number> = { total: 0 };
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT status, COUNT(*) AS cnt FROM translation_entries WHERE project_id = ? GROUP BY status')
        .all(projectId) as Array<{ status: string; cnt: number }>;
      for (const row of rows) {
        const c = Number(row.cnt ?? 0);
        counts[row.status] = c;
        counts.total += c;
      }
      return counts;
    }
    for (const e of this.getEntries(projectId)) {
      counts[e.status] = (counts[e.status] ?? 0) + 1;
      counts.total += 1;
    }
    return counts;
  }

  getEntriesPage(projectId: string, req: EntriesPageRequest): EntriesPageResult {
    const offset = Math.max(0, req.offset || 0);
    const limit = Math.max(1, Math.min(500, req.limit || 50));
    const search = (req.search ?? '').trim().toLowerCase();
    const statusFilter = req.status && req.status !== 'all' ? req.status : null;
    const categoryFilter = req.category && req.category !== 'all' ? req.category : null;

    if (this.sqliteDb && !categoryFilter && statusFilter !== 'errors') {
      const where: string[] = ['project_id = ?'];
      const args: unknown[] = [projectId];
      if (statusFilter) {
        where.push('status = ?');
        args.push(statusFilter);
      }
      if (search) {
        where.push('(LOWER(source_text) LIKE ? OR LOWER(translated_text) LIKE ? OR LOWER(source_key) LIKE ? OR LOWER(namespace) LIKE ?)');
        const like = `%${search}%`;
        args.push(like, like, like, like);
      }
      const clause = where.join(' AND ');
      const totalRow = this.sqliteDb
        .prepare(`SELECT COUNT(*) AS cnt FROM translation_entries WHERE ${clause}`)
        .get(...args) as { cnt?: number } | undefined;
      const total = Number(totalRow?.cnt ?? 0);
      const rows = this.sqliteDb
        .prepare(`SELECT data_json FROM translation_entries WHERE ${clause} ORDER BY rowid ASC LIMIT ? OFFSET ?`)
        .all(...args, limit, offset) as Array<{ data_json: string }>;
      return {
        entries: rows.map((r) => JSON.parse(r.data_json) as TranslationEntry),
        total,
        offset,
        limit,
      };
    }

    const filtered = this.getEntries(projectId).filter((e) => {
      if (statusFilter === 'errors') {
        if (!e.validationWarnings?.some((w) => w.severity === 'error')) return false;
      } else if (statusFilter && e.status !== statusFilter) {
        return false;
      }
      if (categoryFilter && e.category !== categoryFilter) return false;
      if (search) {
        const hay = `${e.sourceText} ${e.translatedText} ${e.sourceKey} ${e.namespace}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
    return {
      entries: filtered.slice(offset, offset + limit),
      total: filtered.length,
      offset,
      limit,
    };
  }

  /* ---- Gemini Usage History ---- */

  getUsageHistory(projectId?: string): GeminiUsageRecord[] {
    if (this.sqliteDb) {
      const rows = projectId
        ? (this.sqliteDb
            .prepare('SELECT data_json FROM gemini_usage_history WHERE project_id = ? ORDER BY created_at DESC LIMIT 500')
            .all(projectId) as Array<{ data_json: string }>)
        : (this.sqliteDb
            .prepare('SELECT data_json FROM gemini_usage_history ORDER BY created_at DESC LIMIT 500')
            .all() as Array<{ data_json: string }>);
      return rows.map((r) => JSON.parse(r.data_json) as GeminiUsageRecord);
    }
    const list = this.readJson().geminiUsageHistory ?? [];
    return (projectId ? list.filter((r) => r.projectId === projectId) : list).slice(0, 500);
  }

  saveUsageRecord(record: GeminiUsageRecord): void {
    if (this.sqliteDb) {
      this.sqliteDb
        .prepare(
          `INSERT INTO gemini_usage_history (id, project_id, model, created_at, data_json)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json`,
        )
        .run(record.id, record.projectId ?? null, record.model, record.timestamp, JSON.stringify(record));
      return;
    }
    const store = this.readJson();
    store.geminiUsageHistory = store.geminiUsageHistory ?? [];
    store.geminiUsageHistory.unshift(record);
    store.geminiUsageHistory = store.geminiUsageHistory.slice(0, 1000);
    this.writeJsonAtomic(store);
  }

  /* ---- Knowledge Base ---- */

  getKnowledgeBase(): KnowledgeBaseEntry[] {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT id, category, title, content, tags_json, updated_at FROM knowledge_base ORDER BY updated_at DESC')
        .all() as Array<{ id: string; category: string; title: string; content: string; tags_json: string; updated_at: string }>;
      return rows.map((r) => ({
        id: r.id,
        category: r.category as KnowledgeBaseEntry['category'],
        title: r.title,
        content: r.content,
        tags: JSON.parse(r.tags_json) as string[],
        updatedAt: r.updated_at,
      }));
    }
    return this.readJson().knowledgeBase ?? [];
  }

  saveKnowledgeBaseEntry(entry: KnowledgeBaseEntry): void {
    const updatedAt = entry.updatedAt || new Date().toISOString();
    const record: KnowledgeBaseEntry = { ...entry, updatedAt };
    if (this.sqliteDb) {
      this.sqliteDb
        .prepare(
          `INSERT INTO knowledge_base (id, category, title, content, tags_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             category = excluded.category,
             title = excluded.title,
             content = excluded.content,
             tags_json = excluded.tags_json,
             updated_at = excluded.updated_at`,
        )
        .run(record.id, record.category, record.title, record.content, JSON.stringify(record.tags ?? []), updatedAt);
      return;
    }
    const store = this.readJson();
    const list = store.knowledgeBase ?? [];
    const idx = list.findIndex((item) => item.id === record.id);
    if (idx >= 0) list[idx] = record;
    else list.unshift(record);
    store.knowledgeBase = list;
    this.writeJsonAtomic(store);
  }

  deleteKnowledgeBaseEntry(id: string): void {
    if (this.sqliteDb) {
      this.sqliteDb.prepare('DELETE FROM knowledge_base WHERE id = ?').run(id);
      return;
    }
    const store = this.readJson();
    store.knowledgeBase = (store.knowledgeBase ?? []).filter((item) => item.id !== id);
    this.writeJsonAtomic(store);
  }

  /* ---- Resource Fingerprints ---- */

  getResourceFingerprints(projectId: string): ResourceFingerprint[] {
    if (this.sqliteDb) {
      const rows = this.sqliteDb
        .prepare('SELECT data_json FROM resource_fingerprints WHERE project_id = ? ORDER BY relative_path ASC')
        .all(projectId) as Array<{ data_json: string }>;
      return rows.map((r) => JSON.parse(r.data_json) as ResourceFingerprint);
    }
    return this.readJson().resourceFingerprints?.[projectId] ?? [];
  }

  saveResourceFingerprints(projectId: string, fingerprints: ResourceFingerprint[]): void {
    const now = new Date().toISOString();
    if (this.sqliteDb) {
      const del = this.sqliteDb.prepare('DELETE FROM resource_fingerprints WHERE project_id = ?');
      const ins = this.sqliteDb.prepare(
        'INSERT INTO resource_fingerprints (project_id, relative_path, data_json, updated_at) VALUES (?, ?, ?, ?)',
      );
      const tx = this.sqliteDb.transaction(() => {
        del.run(projectId);
        for (const fp of fingerprints) {
          ins.run(projectId, fp.internalPath, JSON.stringify(fp), now);
        }
      });
      tx();
      return;
    }
    const store = this.readJson();
    store.resourceFingerprints = store.resourceFingerprints ?? {};
    store.resourceFingerprints[projectId] = fingerprints;
    this.writeJsonAtomic(store);
  }

  /* ---- Recovery Points & Project Backups ---- */

  getRecoveryPoints(projectId?: string): RecoveryPoint[] {
    if (this.sqliteDb) {
      const rows = projectId
        ? (this.sqliteDb
            .prepare('SELECT data_json FROM recovery_points WHERE project_id = ? ORDER BY created_at DESC LIMIT 50')
            .all(projectId) as Array<{ data_json: string }>)
        : (this.sqliteDb
            .prepare('SELECT data_json FROM recovery_points ORDER BY created_at DESC LIMIT 100')
            .all() as Array<{ data_json: string }>);
      return rows.map((r) => JSON.parse(r.data_json) as RecoveryPoint);
    }
    const list = this.readJson().recoveryPoints ?? [];
    return (projectId ? list.filter((r) => r.projectId === projectId) : list)
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  saveRecoveryPoint(point: RecoveryPoint): void {
    if (this.sqliteDb) {
      this.sqliteDb
        .prepare(
          `INSERT INTO recovery_points (id, project_id, created_at, data_json)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json`,
        )
        .run(point.id, point.projectId, point.createdAt, JSON.stringify(point));
      return;
    }
    const store = this.readJson();
    const list = (store.recoveryPoints ?? []).filter((r) => r.id !== point.id);
    list.unshift(point);
    store.recoveryPoints = list.slice(0, 60);
    this.writeJsonAtomic(store);
  }

  deleteRecoveryPoint(id: string): void {
    if (this.sqliteDb) {
      this.sqliteDb.prepare('DELETE FROM recovery_points WHERE id = ?').run(id);
      return;
    }
    const store = this.readJson();
    store.recoveryPoints = (store.recoveryPoints ?? []).filter((r) => r.id !== id);
    this.writeJsonAtomic(store);
  }

  getProjectBackups(projectId?: string): ProjectBackupRecord[] {
    if (this.sqliteDb) {
      const rows = projectId
        ? (this.sqliteDb
            .prepare('SELECT data_json FROM project_backups WHERE project_id = ? ORDER BY created_at DESC')
            .all(projectId) as Array<{ data_json: string }>)
        : (this.sqliteDb
            .prepare('SELECT data_json FROM project_backups ORDER BY created_at DESC')
            .all() as Array<{ data_json: string }>);
      return rows.map((r) => JSON.parse(r.data_json) as ProjectBackupRecord);
    }
    const list = this.readJson().projectBackups ?? [];
    return (projectId ? list.filter((b) => b.projectId === projectId) : list)
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  saveProjectBackup(record: ProjectBackupRecord): void {
    if (this.sqliteDb) {
      this.sqliteDb
        .prepare(
          `INSERT INTO project_backups (id, project_id, content_hash, created_at, data_json)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json`,
        )
        .run(record.id, record.projectId, record.contentHash, record.createdAt, JSON.stringify(record));
      return;
    }
    const store = this.readJson();
    const list = (store.projectBackups ?? []).filter((b) => b.id !== record.id);
    list.unshift(record);
    store.projectBackups = list;
    this.writeJsonAtomic(store);
  }

  deleteProjectBackup(id: string): void {
    if (this.sqliteDb) {
      this.sqliteDb.prepare('DELETE FROM project_backups WHERE id = ?').run(id);
      return;
    }
    const store = this.readJson();
    store.projectBackups = (store.projectBackups ?? []).filter((b) => b.id !== id);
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

  flushAndCheckpoint(): void {
    if (this.sqliteDb) {
      try {
        this.sqliteDb.pragma('wal_checkpoint(FULL)');
      } catch {
        // Ignore checkpoint errors if database is already closing
      }
    }
  }

  close(): void {
    if (this.sqliteDb) {
      try {
        this.sqliteDb.pragma('wal_checkpoint(TRUNCATE)');
      } catch {
        // Ignore checkpoint errors during shutdown
      }
      try {
        this.sqliteDb.close?.();
      } catch {
        // Ignore close errors during shutdown
      }
      this.sqliteDb = null;
    }
  }
}
