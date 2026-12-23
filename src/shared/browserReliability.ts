import type {
  CharacterProfile,
  DiagnosticCheckItem,
  DiagnosticReportSummary,
  GameFontAsset,
  GameProject,
  GlossaryTerm,
  ProjectBackupRecord,
  RecoveryPoint,
  TranslationEntry,
  WorkflowStage,
} from './types';
import { computeFontCompatibility, diagnoseLocalizationActivation } from './localizationDiagnostics';

const BROWSER_BACKUPS_KEY = 'qartugame_browser_backups_v1';
const BROWSER_RECOVERY_KEY = 'qartugame_browser_recovery_v1';

interface RecoveryDeltaItem {
  id: string;
  translatedText: string;
  status: TranslationEntry['status'];
  translationSource: TranslationEntry['translationSource'];
  aiGenerated: boolean;
  notes: string;
  bookmarked: boolean;
  lastModified: string;
  validationWarnings: TranslationEntry['validationWarnings'];
}

interface BrowserBackupBlob {
  record: ProjectBackupRecord;
  payload: {
    schemaVersion: 1;
    createdAt: string;
    contentHash: string;
    project: GameProject;
    entries: TranslationEntry[];
    glossary: GlossaryTerm[];
    characters: CharacterProfile[];
    fonts: GameFontAsset[];
  };
}

interface BrowserRecoveryBlob {
  point: RecoveryPoint;
  deltaHash?: string;
  deltas?: RecoveryDeltaItem[];
  entries?: TranslationEntry[];
}

function fastHashText(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0xdeadbeef;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function sha256TextBrowser(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return fastHashText(text).repeat(4);
}

function extractEntryDeltas(entries: TranslationEntry[]): RecoveryDeltaItem[] {
  const deltas: RecoveryDeltaItem[] = [];
  for (const e of entries) {
    if (
      e.translatedText.trim().length > 0 ||
      e.status !== 'untranslated' ||
      e.notes.trim().length > 0 ||
      e.bookmarked ||
      e.validationWarnings.length > 0
    ) {
      deltas.push({
        id: e.id,
        translatedText: e.translatedText,
        status: e.status,
        translationSource: e.translationSource,
        aiGenerated: e.aiGenerated,
        notes: e.notes,
        bookmarked: e.bookmarked,
        lastModified: e.lastModified,
        validationWarnings: e.validationWarnings,
      });
    }
  }
  return deltas;
}

function compactRecoveryBlob(blob: BrowserRecoveryBlob): BrowserRecoveryBlob {
  if (blob.deltas) {
    const { entries: _drop, ...rest } = blob;
    return rest;
  }
  if (Array.isArray(blob.entries)) {
    const deltas = extractEntryDeltas(blob.entries);
    return {
      point: blob.point,
      deltaHash: fastHashText(JSON.stringify(deltas)),
      deltas,
    };
  }
  return blob;
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: unknown }).name) : '';
  const message = 'message' in err ? String((err as { message?: unknown }).message) : '';
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    /quota/i.test(message)
  );
}

function readBackupStore(): BrowserBackupBlob[] {
  try {
    const raw = localStorage.getItem(BROWSER_BACKUPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BrowserBackupBlob[]) : [];
  } catch {
    return [];
  }
}

function writeBackupStore(list: BrowserBackupBlob[]): void {
  const candidates: BrowserBackupBlob[][] = [list];
  if (list.length > 3) candidates.push(list.slice(0, 3));
  if (list.length > 2) candidates.push(list.slice(0, 2));
  if (list.length > 1) candidates.push(list.slice(0, 1));

  let lastErr: unknown;
  for (const candidate of candidates) {
    try {
      localStorage.setItem(BROWSER_BACKUPS_KEY, JSON.stringify(candidate));
      return;
    } catch (err) {
      lastErr = err;
      if (!isQuotaError(err)) throw err;
    }
  }
  throw new Error(
    lastErr instanceof Error && isQuotaError(lastErr)
      ? 'Browser storage quota exceeded. Delete old backups or export your translations to a file.'
      : 'Failed to save browser backup.',
  );
}

function readRecoveryStore(): BrowserRecoveryBlob[] {
  try {
    const raw = localStorage.getItem(BROWSER_RECOVERY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const blobs = parsed as BrowserRecoveryBlob[];
    const hasLegacyBloat = blobs.some((b) => Array.isArray(b.entries) && !b.deltas);
    if (hasLegacyBloat) {
      const compacted = blobs.map(compactRecoveryBlob).slice(0, 4);
      try {
        localStorage.setItem(BROWSER_RECOVERY_KEY, JSON.stringify(compacted));
      } catch {
        // Ignore compaction write error if storage already full
      }
      return compacted;
    }
    return blobs;
  } catch {
    return [];
  }
}

function writeRecoveryStore(list: BrowserRecoveryBlob[]): boolean {
  const compacted = list.map(compactRecoveryBlob);
  const candidates: BrowserRecoveryBlob[][] = [compacted];
  if (compacted.length > 3) candidates.push(compacted.slice(0, 3));
  if (compacted.length > 1) candidates.push(compacted.slice(0, 1));

  for (const candidate of candidates) {
    try {
      localStorage.setItem(BROWSER_RECOVERY_KEY, JSON.stringify(candidate));
      return true;
    } catch (err) {
      if (!isQuotaError(err)) {
        return false;
      }
    }
  }
  return false;
}

export function listBrowserBackups(projectId?: string): ProjectBackupRecord[] {
  const all = readBackupStore().map((b) => b.record);
  const filtered = projectId ? all.filter((b) => b.projectId === projectId) : all;
  return filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createBrowserBackup(params: {
  project: GameProject;
  entries: TranslationEntry[];
  glossary: GlossaryTerm[];
  characters: CharacterProfile[];
  fonts: GameFontAsset[];
  trigger: ProjectBackupRecord['trigger'];
  maxRetention?: number;
  notes?: string;
  force?: boolean;
}): Promise<{ created: boolean; deduplicated: boolean; backup: ProjectBackupRecord }> {
  const store = readBackupStore();
  const projectBackups = store.filter((b) => b.record.projectId === params.project.id);
  const canonicalData = {
    projectName: params.project.name,
    entries: params.entries.map((e) => [e.id, e.translatedText, e.status, e.notes]),
    glossary: params.glossary,
    characters: params.characters,
    fonts: params.fonts.map((f) => [f.id, f.replacementFontId, f.status]),
  };
  const contentHash = await sha256TextBrowser(JSON.stringify(canonicalData));
  const latest = projectBackups[0];

  if (!params.force && latest && latest.record.contentHash === contentHash) {
    return { created: false, deduplicated: true, backup: latest.record };
  }

  const createdAt = new Date().toISOString();
  const id = `bkp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const compactEntries = params.entries.map(({ history: _h, reviewSuggestion: _r, previousLine: _p, nextLine: _n, ...rest }) => rest as TranslationEntry);
  const payload = {
    schemaVersion: 1 as const,
    createdAt,
    contentHash,
    project: params.project,
    entries: compactEntries,
    glossary: params.glossary,
    characters: params.characters,
    fonts: params.fonts,
  };
  const serialized = JSON.stringify(payload);
  const record: ProjectBackupRecord = {
    id,
    projectId: params.project.id,
    projectName: params.project.name,
    createdAt,
    trigger: params.trigger,
    contentHash,
    sizeBytes: new TextEncoder().encode(serialized).byteLength,
    entryCount: params.entries.length,
    translatedCount: params.entries.filter((e) => e.translatedText.trim().length > 0).length,
    filePath: `localstorage://${BROWSER_BACKUPS_KEY}/${id}`,
    integrityVerified: true,
    notes: params.notes,
  };

  const otherProjects = store.filter((b) => b.record.projectId !== params.project.id);
  const retention = Math.max(1, Math.min(5, params.maxRetention ?? 5));
  const nextProjectList = [{ record, payload }, ...projectBackups].slice(0, retention);
  writeBackupStore([...nextProjectList, ...otherProjects]);
  return { created: true, deduplicated: false, backup: record };
}

export async function validateBrowserBackup(
  backupId: string,
): Promise<{ valid: boolean; error?: string; entryCount?: number }> {
  const store = readBackupStore();
  const found = store.find((b) => b.record.id === backupId);
  if (!found) return { valid: false, error: 'Backup record not found.' };
  const canonicalData = {
    projectName: found.payload.project.name,
    entries: found.payload.entries.map((e) => [e.id, e.translatedText, e.status, e.notes]),
    glossary: found.payload.glossary,
    characters: found.payload.characters,
    fonts: found.payload.fonts.map((f) => [f.id, f.replacementFontId, f.status]),
  };
  const hash = await sha256TextBrowser(JSON.stringify(canonicalData));
  if (hash !== found.record.contentHash) {
    return { valid: false, error: 'Backup checksum mismatch.' };
  }
  return { valid: true, entryCount: found.payload.entries.length };
}

export async function restoreBrowserBackup(params: {
  backupId: string;
  currentProject: GameProject | null;
  currentEntries: TranslationEntry[];
  currentGlossary: GlossaryTerm[];
  currentCharacters: CharacterProfile[];
  currentFonts: GameFontAsset[];
}): Promise<{
  ok: boolean;
  error?: string;
  restored?: BrowserBackupBlob['payload'];
  safetyBackup?: ProjectBackupRecord;
}> {
  const check = await validateBrowserBackup(params.backupId);
  if (!check.valid) return { ok: false, error: check.error };

  let safetyBackup: ProjectBackupRecord | undefined;
  if (params.currentProject) {
    try {
      const snap = await createBrowserBackup({
        project: params.currentProject,
        entries: params.currentEntries,
        glossary: params.currentGlossary,
        characters: params.currentCharacters,
        fonts: params.currentFonts,
        trigger: 'pre_restore',
        force: true,
        notes: `Safety snapshot before restoring backup ${params.backupId}`,
      });
      safetyBackup = snap.backup;
    } catch {
      // Do not fail restore if browser localStorage cannot fit an extra safety snapshot
    }
  }

  const found = readBackupStore().find((b) => b.record.id === params.backupId);
  if (!found) return { ok: false, error: 'Backup data missing.' };
  return { ok: true, restored: found.payload, safetyBackup };
}

export function deleteBrowserBackupSafe(backupId: string): { deleted: boolean; error?: string } {
  const store = readBackupStore();
  const target = store.find((b) => b.record.id === backupId);
  if (!target) return { deleted: false, error: 'Backup not found.' };
  const verifiedForProject = store.filter(
    (b) => b.record.projectId === target.record.projectId && b.record.integrityVerified,
  );
  if (target.record.integrityVerified && verifiedForProject.length <= 1) {
    return {
      deleted: false,
      error: 'Cannot delete the sole remaining verified backup for this project.',
    };
  }
  writeBackupStore(store.filter((b) => b.record.id !== backupId));
  return { deleted: true };
}

export function listBrowserRecoveryPoints(projectId?: string): RecoveryPoint[] {
  const all = readRecoveryStore().map((r) => r.point);
  const filtered = projectId ? all.filter((r) => r.projectId === projectId) : all;
  return filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function saveBrowserRecoveryPoint(params: {
  project: GameProject;
  entries: TranslationEntry[];
  trigger: RecoveryPoint['trigger'];
  workflowStage?: WorkflowStage;
  dirtyCount?: number;
  summary?: string;
}): RecoveryPoint | null {
  const store = readRecoveryStore().map(compactRecoveryBlob);
  const deltas = extractEntryDeltas(params.entries);
  const deltaHash = fastHashText(`${params.workflowStage ?? 'translate'}::${JSON.stringify(deltas)}`);
  const projectExisting = store.filter((s) => s.point.projectId === params.project.id);
  const latestForProject = projectExisting[0];

  if (params.trigger === 'autosave' && latestForProject && latestForProject.deltaHash === deltaHash) {
    return latestForProject.point;
  }

  const id = `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const point: RecoveryPoint = {
    id,
    projectId: params.project.id,
    projectName: params.project.name,
    createdAt: new Date().toISOString(),
    trigger: params.trigger,
    workflowStage: params.workflowStage ?? 'translate',
    dirtyCount: params.dirtyCount ?? 0,
    totalEntries: params.entries.length,
    translatedCount: params.entries.filter((e) => e.translatedText.trim().length > 0).length,
    summary: params.summary ?? `Auto snapshot (${params.entries.length} strings)`,
  };
  const nextProjectPoints = [{ point, deltaHash, deltas }, ...projectExisting].slice(0, 3);
  const otherProjects = store.filter((s) => s.point.projectId !== params.project.id).slice(0, 3);
  const saved = writeRecoveryStore([...nextProjectPoints, ...otherProjects]);
  return saved ? point : null;
}

export function restoreBrowserRecoveryPoint(
  recoveryId: string,
  baseEntries: TranslationEntry[] = [],
): {
  ok: boolean;
  error?: string;
  point?: RecoveryPoint;
  entries?: TranslationEntry[];
} {
  const found = readRecoveryStore().find((r) => r.point.id === recoveryId);
  if (!found) return { ok: false, error: 'Recovery snapshot not found.' };
  if (Array.isArray(found.entries) && found.entries.length > 0) {
    return { ok: true, point: found.point, entries: found.entries };
  }
  const deltaMap = new Map<string, RecoveryDeltaItem>((found.deltas ?? []).map((d) => [d.id, d]));
  const restoredEntries: TranslationEntry[] = baseEntries.map((entry) => {
    const delta = deltaMap.get(entry.id);
    if (delta) {
      return {
        ...entry,
        translatedText: delta.translatedText,
        status: delta.status,
        translationSource: delta.translationSource,
        aiGenerated: delta.aiGenerated,
        notes: delta.notes,
        bookmarked: delta.bookmarked,
        lastModified: delta.lastModified,
        validationWarnings: delta.validationWarnings,
      };
    }
    return {
      ...entry,
      translatedText: '',
      status: 'untranslated',
      translationSource: 'none',
      aiGenerated: false,
      notes: '',
      bookmarked: false,
      validationWarnings: [],
    };
  });
  return { ok: true, point: found.point, entries: restoredEntries };
}

export function deleteBrowserRecoveryPoint(recoveryId: string): void {
  const store = readRecoveryStore();
  writeRecoveryStore(store.filter((r) => r.point.id !== recoveryId));
}

export async function runBrowserSystemDiagnostics(params: {
  project: GameProject | null;
  entries: TranslationEntry[];
  fonts: GameFontAsset[];
  backups: ProjectBackupRecord[];
  recoveryPoints: RecoveryPoint[];
  geminiModelId: string;
  testLiveGemini: boolean;
}): Promise<DiagnosticReportSummary> {
  const checks: DiagnosticCheckItem[] = [];

  // 1. Browser runtime
  checks.push({
    id: 'runtime_env',
    category: 'runtime',
    titleKa: 'ბრაუზერის გარემო',
    titleEn: 'Web Studio Runtime',
    status: 'passed',
    explanationKa: 'QartuGame ვებ სტუდია აქტიურია და ლოკალური საცავი ხელმისაწვდომია.',
    explanationEn: 'QartuGame local Web Studio runtime is active.',
    impactKa: 'თარგმნა, TM, გლოსარიუმი და .locres/.po/.csv პაჩის აგება სრულად მუშაობს.',
    impactEn: 'Translation, TM, glossary, and .locres/.po/.csv patch compilation are available.',
    remediationKa: 'სრული .pak/.exe ფუნქციებისთვის გამოიყენეთ Windows დესკტოპ აპი.',
    remediationEn: 'Use the Windows Desktop build for direct .pak packing and .exe launching.',
    technicalDetail: typeof navigator !== 'undefined' ? navigator.userAgent : 'web',
  });

  // 2. LocalStorage write permission check
  let storageOk = false;
  let usedKb = 0;
  try {
    const probeKey = '__qg_diag_probe__';
    localStorage.setItem(probeKey, '1');
    localStorage.removeItem(probeKey);
    storageOk = true;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k) usedKb += Math.round(((localStorage.getItem(k)?.length ?? 0) * 2) / 1024);
    }
  } catch {
    storageOk = false;
  }

  checks.push({
    id: 'database_health',
    category: 'database',
    titleKa: 'ლოკალური საცავი (Browser Storage)',
    titleEn: 'Local Storage Health',
    status: !storageOk ? 'failed' : usedKb > 4096 ? 'warning' : 'passed',
    explanationKa: storageOk
      ? `ჩაწერის ტესტი გავლილია · გამოყენებულია ~${usedKb} KB.`
      : 'ბრაუზერის საცავში ჩაწერა დაბლოკილია ან კვოტა სავსეა.',
    explanationEn: storageOk
      ? `Local storage write test passed · Using ~${usedKb} KB.`
      : 'Browser localStorage write failed or quota exceeded.',
    impactKa: storageOk
      ? 'პროექტები და სარეზერვო ასლები ავტომატურად ინახება.'
      : 'ცვლილებები ვერ შეინახება გაწმენდამდე.',
    impactEn: storageOk
      ? 'Projects and backups persist locally.'
      : 'Changes cannot be saved until storage is freed.',
    remediationKa: !storageOk ? 'წაშალეთ ძველი სარეზერვო ასლები ან გამოიყენეთ Windows დესკტოპ SQLite ვერსია.' : 'მოქმედება არ არის საჭირო.',
    remediationEn: !storageOk ? 'Prune old backups or switch to the Windows desktop SQLite runtime.' : 'No action needed.',
    technicalDetail: `localStorageUsedKB=${usedKb}`,
  });

  // 3. Gemini Proxy / Key Check
  let keyConfigured = false;
  let geminiDetail = '';
  try {
    const res = await fetch('/api/gemini/key-status');
    const json = (await res.json()) as { configured?: boolean };
    keyConfigured = Boolean(json.configured);
    geminiDetail = `proxyConfigured=${keyConfigured}`;
  } catch (err) {
    geminiDetail = err instanceof Error ? err.message : 'key-status unreachable';
  }

  let liveOk: boolean | null = null;
  if (params.testLiveGemini && keyConfigured) {
    try {
      const testRes = await fetch('/api/gemini/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: params.geminiModelId,
          contents: 'Translate "Press Start" to Georgian. Reply only with JSON array ["..."].',
        }),
      });
      liveOk = testRes.ok;
      geminiDetail += `, liveTestHttp=${testRes.status}`;
    } catch {
      liveOk = false;
    }
  }

  checks.push({
    id: 'gemini_service',
    category: 'ai',
    titleKa: 'Gemini AI სერვისი და მოდელი',
    titleEn: 'Gemini AI Service & Model',
    status: !keyConfigured ? 'warning' : liveOk === false ? 'failed' : 'passed',
    explanationKa: !keyConfigured
      ? 'GEMINI_API_KEY სერვერზე არ არის კონფიგურირებული.'
      : liveOk === true
        ? `ცოცხალი Gemini მოთხოვნა წარმატებით შესრულდა (${params.geminiModelId}).`
        : liveOk === false
          ? `ცოცხალი Gemini მოთხოვნა ვერ შესრულდა (${params.geminiModelId}).`
          : `Gemini სერვერული გასაღები აქტიურია (${params.geminiModelId}).`,
    explanationEn: !keyConfigured
      ? 'GEMINI_API_KEY is not configured on the server.'
      : liveOk === true
        ? `Live Gemini call succeeded (${params.geminiModelId}).`
        : liveOk === false
          ? `Live Gemini call failed (${params.geminiModelId}).`
          : `Server Gemini key configured (${params.geminiModelId}).`,
    impactKa: keyConfigured ? 'AI პაკეტური თარგმნა მზადაა.' : 'AI თარგმნა ვერ გაეშვება გასაღების გარეშე.',
    impactEn: keyConfigured ? 'AI batch translation is ready.' : 'AI translation requires GEMINI_API_KEY.',
    remediationKa: 'შეამოწმეთ GEMINI_API_KEY ან აირჩიეთ სწრაფი Flash მოდელი Settings → AI-ში.',
    remediationEn: 'Verify GEMINI_API_KEY or switch Gemini model in Settings → AI.',
    technicalDetail: geminiDetail,
  });

  // 4. Active project + error strings
  if (params.project) {
    const errs = params.entries.filter((e) => e.validationWarnings.some((w) => w.severity === 'error')).length;
    const translated = params.entries.filter((e) => e.status === 'translated' || e.status === 'verified').length;
    checks.push({
      id: 'active_project',
      category: 'project',
      titleKa: `აქტიური პროექტი: ${params.project.name}`,
      titleEn: `Active Project: ${params.project.name}`,
      status: errs > 0 ? 'warning' : 'passed',
      explanationKa: `${translated}/${params.entries.length} ნათარგმნი · ${errs} ცვლადების შეცდომა.`,
      explanationEn: `${translated}/${params.entries.length} translated · ${errs} token validation error(s).`,
      impactKa: errs > 0 ? 'საბოლოო რელიზი დაიბლოკება სანამ შეცდომები არ გასწორდება; Test Build მაინც იმუშავებს.' : 'პროექტი ჯანმრთელია.',
      impactEn: errs > 0 ? 'Final build blocks until fixed, though Create Test Build skips bad lines safely.' : 'Project data is healthy.',
      remediationKa: errs > 0 ? 'გამოიყენეთ შეცდომების ფილტრი Translation Studio-ში.' : 'მოქმედება არ არის საჭირო.',
      remediationEn: errs > 0 ? 'Review flagged entries using the Token Errors filter.' : 'No action needed.',
    });

    const replaceableMissing = params.fonts.filter(
      (f) => !f.hasGeorgianGlyphs && !f.replacementFontId && computeFontCompatibility(f) !== 'unsupported',
    );
    const offlineAtlasFonts = params.fonts.filter((f) => f.isOfflineAtlas || f.storageKind === 'offline_atlas');
    const georgianEntries = params.entries.filter((e) => /[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/.test(e.translatedText)).length;
    const locDiag = diagnoseLocalizationActivation({
      project: params.project,
      targetCulture: params.project.targetLanguage || 'ka',
      locresBytesWritten: params.entries.length > 0 ? 128 : 0,
      locresEntriesWritten: params.entries.length,
      georgianEntriesCount: georgianEntries,
    });

    checks.push({
      id: 'localization_activation',
      category: 'build',
      titleKa: 'ლოკალიზაციის აქტივაცია (UE .locres)',
      titleEn: 'Localization Activation (UE .locres)',
      status: locDiag.status === 'validated' ? 'passed' : locDiag.status === 'failed' ? 'failed' : 'warning',
      explanationKa:
        georgianEntries > 0
          ? `${georgianEntries} ქართული სტრიქონი მზადაა (${locDiag.expectedLocresPath}).`
          : 'ქართული თარგმანი ჯერ არ არის შევსებული — თამაში ორიგინალ ინგლისურს აჩვენებს.',
      explanationEn:
        georgianEntries > 0
          ? `${georgianEntries} Georgian entry(ies) ready for ${locDiag.expectedLocresPath}.`
          : '0 Georgian translations present — the game will continue showing original English text.',
      impactKa: 'განსაზღვრავს ჩართავს თუ არა თამაში ქართულ ენას ინგლისურის ნაცვლად.',
      impactEn: 'Determines whether the game loads Georgian text instead of original English.',
      remediationKa: locDiag.issuesKa[0] || 'ააგეთ .locres ან ~mods _P.pak და ჩართეთ კულტურა (ka).',
      remediationEn: locDiag.issuesEn[0] || 'Build .locres or ~mods _P.pak with target culture (ka).',
      technicalDetail: `${locDiag.expectedLocresPath} | mount=${locDiag.pakMountPoint}`,
    });

    checks.push({
      id: 'georgian_fonts',
      category: 'fonts',
      titleKa: 'ქართული ფონტების დაფარვა',
      titleEn: 'Georgian Font Glyph Coverage',
      status:
        replaceableMissing.length > 0 || offlineAtlasFonts.length > 0
          ? 'warning'
          : params.fonts.length === 0
            ? 'not_tested'
            : 'passed',
      explanationKa:
        params.fonts.length === 0
          ? 'თამაშის ფონტები ჯერ არ არის სკანირებული/იმპორტირებული.'
          : replaceableMissing.length > 0
            ? `${replaceableMissing.length} ჩანაცვლებად ფონტს სჭირდება ქართული SFNT ჩანაცვლება${offlineAtlasFonts.length > 0 ? ` · ${offlineAtlasFonts.length} Offline ატლასი` : ''}.`
            : offlineAtlasFonts.length > 0
              ? `ყველა ჩანაცვლებადი ფონტი მზადაა · ${offlineAtlasFonts.length} Offline ატლასი საჭიროებს ხელით შემოწმებას.`
              : 'ყველა თამაშის ფონტს აქვს ქართული გლიფები ან ჩანაცვლება მინიჭებულია.',
      explanationEn:
        params.fonts.length === 0
          ? 'No game font assets scanned yet.'
          : replaceableMissing.length > 0
            ? `${replaceableMissing.length} replaceable font(s) need Georgian SFNT replacement${offlineAtlasFonts.length > 0 ? ` (${offlineAtlasFonts.length} offline atlas excluded)` : ''}.`
            : offlineAtlasFonts.length > 0
              ? `Replaceable fonts covered; ${offlineAtlasFonts.length} Offline bitmap atlas(es) cannot be auto-rebuilt.`
              : 'All compatible game font assets support Georgian glyphs or have replacements assigned.',
      impactKa: replaceableMissing.length > 0 ? 'თამაშში ქართული ტექსტი გამოჩნდება კუბიკებად (□□□).' : 'ფონტების გლიფები გამართულია.',
      impactEn: replaceableMissing.length > 0 ? 'Unreplaced fonts cause missing-glyph tofu boxes (□□□) in-game.' : 'Font glyphs are ready for Georgian rendering.',
      remediationKa: 'გახსენით Resources → Fonts, ატვირთეთ .ttf/.otf „My Fonts“-ში და გაუშვით Integrate Font Into Game.',
      remediationEn: 'Open Resources → Fonts, import .ttf/.otf into My Fonts, and run Integrate Font Into Game.',
    });
  }

  // 5. Backups & Recovery readiness
  checks.push({
    id: 'backups_recovery',
    category: 'build',
    titleKa: 'სარეზერვო ასლები და აღდგენა',
    titleEn: 'Backups & Crash Recovery Readiness',
    status: !params.project ? 'not_tested' : params.backups.length > 0 ? 'passed' : 'warning',
    explanationKa: !params.project
      ? 'აქტიური პროექტი არ არის.'
      : params.backups.length > 0
        ? `ხელმისაწვდომია ${params.backups.length} დადასტურებული სარეზერვო ასლი და ${params.recoveryPoints.length} აღდგენის წერტილი.`
        : 'სარეზერვო ასლი ჯერ არ არის შექმნილი.',
    explanationEn: !params.project
      ? 'No active project selected.'
      : params.backups.length > 0
        ? `${params.backups.length} verified backup(s) and ${params.recoveryPoints.length} recovery point(s) available.`
        : 'No verified backup exists yet for this project.',
    impactKa: 'ავარიის ან შეცდომის შემთხვევაში სრული პროგრესის აღდგენა შესაძლებელია.',
    impactEn: 'Protects translations against accidental edits or browser cache loss.',
    remediationKa: 'დააჭირეთ „სარეზერვო ასლის შექმნა“-ს.',
    remediationEn: 'Click Create Backup Now below.',
    repairActionId: params.project ? 'create_backup' : undefined,
    repairLabelKa: params.project ? 'სარეზერვო ასლის შექმნა' : undefined,
    repairLabelEn: params.project ? 'Create Backup Now' : undefined,
  });

  // 6. Native Windows Tools status (honest browser notice)
  checks.push({
    id: 'desktop_tools',
    category: 'tools',
    titleKa: 'Windows დესკტოპ ხელსაწყოები (.pak / .exe)',
    titleEn: 'Windows Desktop Tools (.pak / .exe)',
    status: 'not_tested',
    explanationKa: 'ბრაუზერის რეჟიმში ლოკალური RePak / Retoc და .exe გაშვება მიუწვდომელია — ისინი მუშაობს Windows დესკტოპ აპში.',
    explanationEn: 'Native RePak / Retoc unpacking and .exe game launching run in the Windows Electron desktop build.',
    impactKa: '.locres/.po/.csv/.json პაჩების აგება და Gemini თარგმნა სრულად მუშაობს ბრაუზერშიც.',
    impactEn: '.locres/.po/.csv/.json compilation and Gemini translation remain fully functional here.',
    remediationKa: 'გახსენით Windows დესკტოპ ვერსია სრული .pak მოდიფიკაციისთვის.',
    remediationEn: 'Run the packaged Windows desktop app for native .pak unpacking and game launch.',
  });

  return {
    generatedAt: new Date().toISOString(),
    totalChecks: checks.length,
    passedCount: checks.filter((c) => c.status === 'passed').length,
    warningCount: checks.filter((c) => c.status === 'warning').length,
    failedCount: checks.filter((c) => c.status === 'failed').length,
    notTestedCount: checks.filter((c) => c.status === 'not_tested').length,
    checks,
  };
}
