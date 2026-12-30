import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Bookmark,
  BookOpen,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Database,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  History,
  LayoutGrid,
  Maximize2,
  PanelLeft,
  PanelLeftClose,
  PanelRight,
  Pause,
  Play,
  Redo2,
  Replace,
  RotateCcw,
  Save,
  Search,
  SkipForward,
  Sparkles,
  Square,
  Undo2,
  Users,
  Wand2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AppSettings,
  CharacterProfile,
  GameProject,
  GeminiUsageRecord,
  GlossaryTerm,
  InterfaceLang,
  NavSection,
  TmMatchResult,
  TmUsageEvent,
  TranslationEntry,
  TranslationMemoryEntry,
  TranslationMode,
  TranslationStatus,
} from '../shared/types';
import { MODE_LABELS, PROFILE_LABELS, STATUS_LABELS } from '../shared/i18n';
import { buildLocalAIPrompt } from '../shared/georgianQuality';
import {
  computeAuthoritativeProjectStats,
  isEntryStrictlyApproved,
  isEntryUsablyTranslated,
} from '../shared/projectStats';
import {
  applyTmBeforeGeminiBatch,
  buildTmEngineIndex,
  normalizeTmRecord,
  queryTranslationMemory,
  resolveTmSettings,
} from '../shared/tmEngine';
import {
  buildContextAwareBatches,
  buildEntryDedupKey,
  DEFAULT_GEMINI_FALLBACK_ORDER,
  isOpaqueHashKey,
} from '../shared/geminiPrompts';
import {
  cancelGeminiRequest,
  countGeminiTokens,
  runGeminiBatchTranslate,
  runGeminiQualityReview,
} from '../shared/geminiClient';
import { extractProtectedTokens, protectTokens, restoreTokens } from '../shared/tokenProtector';
import {
  exportProjectBundle,
  exportTranslationsToCsv,
  exportTranslationsToPo,
  triggerFileDownload,
} from '../shared/fileFormats';
import { parseCsvFull } from '../shared/parsers/textFormats';
import {
  buildContextMenuFromEvent,
  EditorContextMenu,
  type ContextMenuState,
} from '../components/EditorContextMenu';
import { ExpImpModal } from '../components/ExpImpModal';

interface TranslationWorkspaceViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  project: GameProject | null;
  entries: TranslationEntry[];
  glossary: GlossaryTerm[];
  characters: CharacterProfile[];
  tmEntries: TranslationMemoryEntry[];
  tmUsageEvents?: TmUsageEvent[];
  usageHistory?: GeminiUsageRecord[];
  settings: AppSettings;
  onUpdateEntry: (id: string, patch: Partial<TranslationEntry>, recordHistory?: boolean) => void;
  onBatchUpdateEntries: (
    updates: Array<{
      id: string;
      translatedText: string;
      status: TranslationStatus;
      notes?: string;
      translationSource?: TranslationEntry['translationSource'];
      aiGenerated?: boolean;
      aiModel?: string;
      reviewSuggestion?: TranslationEntry['reviewSuggestion'];
    }>,
  ) => void;
  onAddGlossaryTerm: (term: Omit<GlossaryTerm, 'id'>) => void;
  onDeleteGlossaryTerm: (id: string) => void;
  onImportGlossary: (projectId: string, terms: Array<Omit<GlossaryTerm, 'id' | 'projectId'>>) => void;
  onAddCharacter: (profile: Omit<CharacterProfile, 'id'>) => void;
  onUpdateCharacter: (id: string, patch: Partial<CharacterProfile>) => void;
  onDeleteCharacter: (id: string) => void;
  onSaveToTm: (entry: TranslationEntry) => void;
  onSaveTmEntries?: (next: TranslationMemoryEntry[]) => void;
  onRecordTmUsageEvents?: (
    events: TmUsageEvent[],
    hitCountsByTmId?: Record<string, { exact?: number; fuzzy?: number; contextual?: number; reuse?: number }>,
  ) => void;
  onUpdateSettings?: (patch: Partial<AppSettings>) => void;
  onOpenWizard: () => void;
  onOpenTestBuild?: () => void;
  onNavigate?: (section: NavSection) => void;
  focusEntryId?: string | null;
  focusFilterErrors?: boolean;
  onClearFocus?: () => void;
}

const PAGE_SIZE = 50;

function formatEta(seconds: number | null, isKa: boolean): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) {
    return isKa ? 'ითვლება…' : 'Calculating…';
  }
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) {
    return isKa ? `~${total} წმ` : `~${total}s`;
  }
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins < 60) {
    return isKa ? `~${mins}წთ ${secs}წმ` : `~${mins}m ${secs}s`;
  }
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return isKa ? `~${hrs}სთ ${remMins}წთ` : `~${hrs}h ${remMins}m`;
}

function formatEntryDisplayLabel(entry: TranslationEntry, rowNumber: number): string {
  if (!isOpaqueHashKey(entry.sourceKey)) {
    return entry.speaker ? `${entry.sourceKey} · ${entry.speaker}` : entry.sourceKey;
  }
  return entry.speaker ? `#${rowNumber} · ${entry.speaker}` : `#${rowNumber} · ${entry.category}`;
}

function formatEditorHeaderLabel(entry: TranslationEntry, rowNumber: number): string {
  const cleanNs = entry.namespace && !isOpaqueHashKey(entry.namespace) ? entry.namespace : '';
  const cleanKey = !isOpaqueHashKey(entry.sourceKey) ? entry.sourceKey : '';
  if (cleanNs && cleanKey) return `${cleanNs} :: ${cleanKey}`;
  if (cleanKey) return cleanKey;
  if (cleanNs) return `${cleanNs} · #${rowNumber}`;
  return `#${rowNumber} · ${entry.category}`;
}

interface FileTreeFile {
  path: string;
  name: string;
  total: number;
  translated: number;
  pct: number;
}

interface FileTreeFolder {
  dir: string;
  label: string;
  total: number;
  translated: number;
  pct: number;
  files: FileTreeFile[];
}

function buildFileTree(entries: TranslationEntry[]): FileTreeFolder[] {
  const fileMap = new Map<string, { total: number; translated: number }>();
  for (const e of entries) {
    const fp = e.filePath?.trim() || 'Ungrouped';
    const cur = fileMap.get(fp) ?? { total: 0, translated: 0 };
    cur.total += 1;
    if (isEntryUsablyTranslated(e)) cur.translated += 1;
    fileMap.set(fp, cur);
  }

  const folderMap = new Map<string, FileTreeFolder>();
  for (const [fullPath, counts] of fileMap.entries()) {
    const normalized = fullPath.replace(/\\/g, '/');
    const lastSlash = normalized.lastIndexOf('/');
    const dir = lastSlash >= 0 ? normalized.slice(0, lastSlash) : 'Root';
    const name = lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
    const label = dir.split('/').slice(-2).join('/') || 'Root';
    const folder = folderMap.get(dir) ?? {
      dir,
      label,
      total: 0,
      translated: 0,
      pct: 0,
      files: [],
    };
    folder.total += counts.total;
    folder.translated += counts.translated;
    folder.files.push({
      path: fullPath,
      name,
      total: counts.total,
      translated: counts.translated,
      pct: counts.total > 0 ? Math.round((counts.translated / counts.total) * 100) : 0,
    });
    folderMap.set(dir, folder);
  }

  return Array.from(folderMap.values())
    .map((f) => ({
      ...f,
      pct: f.total > 0 ? Math.round((f.translated / f.total) * 100) : 0,
      files: f.files.sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => a.dir.localeCompare(b.dir));
}

const WS_LAYOUT_STORAGE_KEY = 'qartugame_ws_layout_v1';

interface WorkspaceLayoutPrefs {
  leftOpen: boolean;
  rightOpen: boolean;
  leftWidth: number;
  rightWidth: number;
  editorOpen: boolean;
  editorHeight: number;
}

function loadWorkspaceLayout(): WorkspaceLayoutPrefs {
  const compactWidth = typeof window !== 'undefined' && window.innerWidth < 1420;
  const hideRightDefault = typeof window !== 'undefined' && window.innerWidth < 1220;
  const defaults: WorkspaceLayoutPrefs = {
    leftOpen: true,
    rightOpen: !hideRightDefault,
    leftWidth: compactWidth ? 216 : 245,
    rightWidth: compactWidth ? 288 : 330,
    editorOpen: true,
    editorHeight: 248,
  };
  try {
    const raw = localStorage.getItem(WS_LAYOUT_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<WorkspaceLayoutPrefs>;
    return {
      leftOpen: typeof parsed.leftOpen === 'boolean' ? parsed.leftOpen : defaults.leftOpen,
      rightOpen: typeof parsed.rightOpen === 'boolean' ? parsed.rightOpen : defaults.rightOpen,
      leftWidth:
        typeof parsed.leftWidth === 'number'
          ? Math.max(190, Math.min(340, parsed.leftWidth))
          : defaults.leftWidth,
      rightWidth:
        typeof parsed.rightWidth === 'number'
          ? Math.max(270, Math.min(440, parsed.rightWidth))
          : defaults.rightWidth,
      editorOpen: typeof parsed.editorOpen === 'boolean' ? parsed.editorOpen : defaults.editorOpen,
      editorHeight:
        typeof parsed.editorHeight === 'number'
          ? Math.max(145, Math.min(480, parsed.editorHeight))
          : defaults.editorHeight,
    };
  } catch {
    return defaults;
  }
}

export function TranslationWorkspaceView({
  lang,
  isDesktop,
  project,
  entries,
  glossary,
  characters,
  tmEntries,
  usageHistory = [],
  settings,
  onUpdateEntry,
  onBatchUpdateEntries,
  onAddGlossaryTerm,
  onDeleteGlossaryTerm,
  onImportGlossary,
  onAddCharacter,
  onUpdateCharacter,
  onDeleteCharacter,
  onSaveToTm,
  onSaveTmEntries,
  onRecordTmUsageEvents,
  onUpdateSettings,
  onOpenWizard,
  onOpenTestBuild,
  onNavigate,
  focusEntryId,
  focusFilterErrors,
  onClearFocus,
}: TranslationWorkspaceViewProps) {
  const isKa = lang === 'ka';
  const [tmCompareId, setTmCompareId] = useState<string | null>(null);
  const [viewLayout, setViewLayout] = useState<'cards'>('cards');
  const [focusMode, setFocusMode] = useState(false);
  const [goToLineInput, setGoToLineInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [showReplace, setShowReplace] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | TranslationStatus | 'bookmarked' | 'errors' | 'variables' | 'review'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [fileFilter, setFileFilter] = useState<string>('all');
  const [fileSearch, setFileSearch] = useState('');
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [sortBy, setSortBy] = useState<'key' | 'status' | 'source'>('key');
  const [page, setPage] = useState(1);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<string>(entries[0]?.id ?? '');
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [translationMode, setTranslationMode] = useState<TranslationMode>(settings.defaultTranslationMode);
  const [contextTab, setContextTab] = useState<'tm' | 'context' | 'glossary' | 'history' | 'gemini'>('tm');
  const [glossaryPopoverOpen, setGlossaryPopoverOpen] = useState(false);
  const [confirmClearId, setConfirmClearId] = useState<string | null>(null);
  const [layoutPrefs, setLayoutPrefs] = useState<WorkspaceLayoutPrefs>(() => loadWorkspaceLayout());
  const targetTextareaRef = useRef<HTMLTextAreaElement>(null);
  const editorFontSize = Math.max(12, Math.min(20, settings.editorFontSize ?? 14));
  const hydratedProjectMemoryRef = useRef<string>('');

  useEffect(() => {
    try {
      localStorage.setItem(WS_LAYOUT_STORAGE_KEY, JSON.stringify(layoutPrefs));
    } catch {
      // Ignore storage quota errors
    }
  }, [layoutPrefs]);

  const startPanelResize = (side: 'left' | 'right', ev: React.PointerEvent<HTMLDivElement>) => {
    ev.preventDefault();
    const startX = ev.clientX;
    const initialWidth = side === 'left' ? layoutPrefs.leftWidth : layoutPrefs.rightWidth;
    const onMove = (moveEv: PointerEvent) => {
      const delta = moveEv.clientX - startX;
      setLayoutPrefs((prev) => {
        if (side === 'left') {
          return { ...prev, leftWidth: Math.max(190, Math.min(340, initialWidth + delta)) };
        }
        return { ...prev, rightWidth: Math.max(270, Math.min(440, initialWidth - delta)) };
      });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
    };
    document.body.style.cursor = 'col-resize';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startEditorResize = (ev: React.PointerEvent<HTMLDivElement>) => {
    ev.preventDefault();
    const startY = ev.clientY;
    const initialHeight = layoutPrefs.editorHeight;
    const onMove = (moveEv: PointerEvent) => {
      const delta = startY - moveEv.clientY;
      setLayoutPrefs((prev) => ({
        ...prev,
        editorHeight: Math.max(145, Math.min(480, initialHeight + delta)),
      }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
    };
    document.body.style.cursor = 'row-resize';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const [aiStatusMsg, setAiStatusMsg] = useState<string | null>(null);
  const [aiStatusDetail, setAiStatusDetail] = useState<string | null>(null);
  const [aiErrorMsg, setAiErrorMsg] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchPaused, setBatchPaused] = useState(false);
  const [batchDoneCount, setBatchDoneCount] = useState(0);
  const [batchTotalCount, setBatchTotalCount] = useState(0);
  const [batchElapsedMs, setBatchElapsedMs] = useState(0);
  const [batchActiveModel, setBatchActiveModel] = useState('');
  const [batchDedupSaved, setBatchDedupSaved] = useState(0);
  const [expImpOpen, setExpImpOpen] = useState(false);
  const [failedBatchIds, setFailedBatchIds] = useState<string[]>([]);
  const [sessionUsage, setSessionUsage] = useState<{
    input: number;
    output: number;
    cached: number;
    requests: number;
    totalLatencyMs: number;
    entriesTranslated: number;
    dedupSaved: number;
    activeModel: string;
    fallbackCount: number;
    stringsPerSec: number;
  }>({
    input: 0,
    output: 0,
    cached: 0,
    requests: 0,
    totalLatencyMs: 0,
    entriesTranslated: 0,
    dedupSaved: 0,
    activeModel: '',
    fallbackCount: 0,
    stringsPerSec: 0,
  });
  const [pendingFallback, setPendingFallback] = useState<{
    failedModel: string;
    backupModel: string;
    error: string;
    queueIds: string[];
  } | null>(null);
  const [savedCheckpoint, setSavedCheckpoint] = useState<{
    projectId: string;
    remainingIds: string[];
    completedCount: number;
    totalCount: number;
    activeModel: string;
    sourceFingerprint?: string;
  } | null>(null);
  const [activeTokenCount, setActiveTokenCount] = useState<number | null>(null);

  const [undoStack, setUndoStack] = useState<Array<{ id: string; prev: string; next: string }>>([]);
  const [redoStack, setRedoStack] = useState<Array<{ id: string; prev: string; next: string }>>([]);

  const batchStopRef = useRef(false);
  const batchPauseRef = useRef(false);
  const batchStartedAtRef = useRef<number>(0);
  const batchPausedAccumRef = useRef<number>(0);
  const batchPauseStartedAtRef = useRef<number | null>(null);
  const activeParentJobIdRef = useRef<string | null>(null);
  const activeChildJobIdsRef = useRef<Set<string>>(new Set());

  const [savedIndicator, setSavedIndicator] = useState(false);
  const [newSourceTerm, setNewSourceTerm] = useState('');
  const [newTargetTerm, setNewTargetTerm] = useState('');
  const [newCharName, setNewCharName] = useState('');
  const [newCharRole, setNewCharRole] = useState('');
  const [newCharFormality, setNewCharFormality] = useState<CharacterProfile['formality']>('casual');
  const [newCharPersonality, setNewCharPersonality] = useState('');
  const [newCharStyle, setNewCharStyle] = useState('');
  const [newCharRelations, setNewCharRelations] = useState('');

  const searchRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const glossaryImportRef = useRef<HTMLInputElement>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  useEffect(() => {
    setPage(1);
    setVisibleCount(PAGE_SIZE);
  }, [searchQuery, statusFilter, categoryFilter, fileFilter, sortBy, project?.id]);

  // Live ticker for real-time batch speed (str/s) and ETA
  useEffect(() => {
    if (!batchRunning) return;
    if (batchPaused) {
      if (batchPauseStartedAtRef.current === null) {
        batchPauseStartedAtRef.current = Date.now();
      }
      return;
    }
    if (batchPauseStartedAtRef.current !== null) {
      batchPausedAccumRef.current += Date.now() - batchPauseStartedAtRef.current;
      batchPauseStartedAtRef.current = null;
    }
    const tick = () => {
      if (batchStartedAtRef.current > 0) {
        setBatchElapsedMs(Math.max(0, Date.now() - batchStartedAtRef.current - batchPausedAccumRef.current));
      }
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [batchRunning, batchPaused]);

  const fileTree = useMemo(() => buildFileTree(entries), [entries]);

  useEffect(() => {
    if (fileTree.length > 0 && expandedDirs.size === 0) {
      setExpandedDirs(new Set(fileTree.slice(0, 6).map((f) => f.dir)));
    }
  }, [fileTree, expandedDirs.size]);

  useEffect(() => {
    const pid = project?.id;
    if (!pid) return;
    if (hydratedProjectMemoryRef.current === pid) return;
    hydratedProjectMemoryRef.current = pid;
    setConfirmClearId(null);
    try {
      const raw = localStorage.getItem('qartugame_ws_memory_v1');
      const all = raw ? (JSON.parse(raw) as Record<string, {
        fileFilter?: string;
        statusFilter?: typeof statusFilter;
        categoryFilter?: string;
        searchQuery?: string;
        selectedId?: string;
        viewLayout?: string;
      }>) : {};
      const mem = all[pid];
      if (mem) {
        if (mem.fileFilter) setFileFilter(mem.fileFilter);
        else setFileFilter('all');
        if (mem.statusFilter) setStatusFilter(mem.statusFilter);
        if (mem.categoryFilter) setCategoryFilter(mem.categoryFilter);
        if (typeof mem.searchQuery === 'string') setSearchQuery(mem.searchQuery);
        // Legacy 'table' or 'split' preferences seamlessly migrate to 'cards' (Workspace mode)
        setViewLayout('cards');
        if (mem.selectedId && entries.some((e) => e.id === mem.selectedId)) {
          setSelectedId(mem.selectedId);
        }
        return;
      }
    } catch {
      // ignore memory parse error
    }
    setFileFilter('all');
  }, [project?.id, entries]);

  useEffect(() => {
    const pid = project?.id;
    if (!pid || hydratedProjectMemoryRef.current !== pid) return;
    try {
      const raw = localStorage.getItem('qartugame_ws_memory_v1');
      const all = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      all[pid] = {
        fileFilter,
        statusFilter,
        categoryFilter,
        searchQuery,
        selectedId,
        viewLayout,
      };
      localStorage.setItem('qartugame_ws_memory_v1', JSON.stringify(all));
    } catch {
      // ignore quota error
    }
  }, [project?.id, fileFilter, statusFilter, categoryFilter, searchQuery, selectedId, viewLayout]);

  useEffect(() => {
    setConfirmClearId(null);
    if (!entries.some((e) => e.id === selectedId)) {
      setSelectedId(entries[0]?.id ?? '');
    }
  }, [entries, selectedId]);

  useEffect(() => {
    if (!focusEntryId && !focusFilterErrors) return;
    if (focusFilterErrors) {
      setStatusFilter('errors');
      setSearchQuery('');
      setCategoryFilter('all');
      setFileFilter('all');
    }
    if (focusEntryId && entries.some((e) => e.id === focusEntryId)) {
      setSelectedId(focusEntryId);
      setStatusFilter('all');
      setSearchQuery('');
      setCategoryFilter('all');
      setFileFilter('all');
    }
    onClearFocus?.();
  }, [focusEntryId, focusFilterErrors, entries, onClearFocus]);

  const filteredEntries = useMemo(() => {
    const base = entries.filter((e) => {
      if (fileFilter !== 'all' && (e.filePath?.trim() || 'Ungrouped') !== fileFilter) return false;
      if (statusFilter === 'bookmarked' && !e.bookmarked) return false;
      if (statusFilter === 'errors' && e.validationWarnings.filter((w) => w.severity === 'error').length === 0) return false;
      if (statusFilter === 'variables' && extractProtectedTokens(e.sourceText).length === 0) return false;
      if (statusFilter === 'review' && !e.reviewSuggestion?.hasIssue) return false;
      if (
        statusFilter !== 'all' &&
        statusFilter !== 'bookmarked' &&
        statusFilter !== 'errors' &&
        statusFilter !== 'variables' &&
        statusFilter !== 'review' &&
        e.status !== statusFilter
      ) {
        return false;
      }
      if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          e.sourceText.toLowerCase().includes(q) ||
          e.translatedText.toLowerCase().includes(q) ||
          e.sourceKey.toLowerCase().includes(q) ||
          e.filePath.toLowerCase().includes(q) ||
          (e.speaker ?? '').toLowerCase().includes(q)
        );
      }
      return true;
    });

    return [...base].sort((a, b) => {
      if (sortBy === 'status') return a.status.localeCompare(b.status);
      if (sortBy === 'source') return a.sourceText.localeCompare(b.sourceText);
      return a.sourceKey.localeCompare(b.sourceKey);
    });
  }, [entries, fileFilter, statusFilter, categoryFilter, searchQuery, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const pagedEntries = filteredEntries.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const visibleEntries = useMemo(
    () => filteredEntries.slice(0, visibleCount),
    [filteredEntries, visibleCount],
  );
  const hasMoreVisible = visibleCount < filteredEntries.length;

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || !hasMoreVisible) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (obsEntries) => {
        if (obsEntries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(filteredEntries.length, prev + PAGE_SIZE));
        }
      },
      { rootMargin: '280px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreVisible, filteredEntries.length]);

  const activeEntry = useMemo(
    () => entries.find((e) => e.id === selectedId) ?? filteredEntries[0] ?? null,
    [entries, selectedId, filteredEntries],
  );
  const activeIndex = activeEntry ? filteredEntries.findIndex((e) => e.id === activeEntry.id) : -1;

  const tmSettings = useMemo(
    () => resolveTmSettings(settings.tmSettings),
    [settings.tmSettings],
  );

  const tmEngineIndex = useMemo(
    () => buildTmEngineIndex(tmEntries, tmSettings),
    [tmEntries, tmSettings],
  );

  const tmMatches: TmMatchResult[] = useMemo(() => {
    if (!activeEntry || !tmSettings.enabled || tmEntries.length === 0) return [];
    const charProf = activeEntry.speaker
      ? characters.find((c) => c.name.toLowerCase() === activeEntry.speaker!.toLowerCase())
      : undefined;
    return queryTranslationMemory(
      {
        sourceText: activeEntry.sourceText,
        projectId: project?.id ?? '',
        speaker: activeEntry.speaker,
        category: activeEntry.category,
        sceneId: activeEntry.sceneId,
        filePath: activeEntry.filePath,
        genre: project?.engine,
        characterProfile: charProf,
        glossary,
      },
      tmEntries,
      { settings: tmSettings, index: tmEngineIndex, limit: 8 },
    );
  }, [activeEntry, tmEntries, tmSettings, tmEngineIndex, characters, project, glossary]);

  const applyTmSuggestion = (match: TmMatchResult, mode: 'replace' | 'insert') => {
    if (!activeEntry) return;
    const nextText =
      mode === 'replace'
        ? match.entry.targetText
        : activeEntry.translatedText.trim()
          ? `${activeEntry.translatedText} ${match.entry.targetText}`
          : match.entry.targetText;
    onUpdateEntry(
      activeEntry.id,
      {
        translatedText: nextText,
        status: 'needs_review',
        translationSource: 'tm',
      },
      true,
    );
    const ev: TmUsageEvent = {
      id: `tmev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tmId: match.entry.id,
      projectId: project?.id ?? activeEntry.projectId,
      matchType: match.matchType,
      reused: true,
      avoidedGeminiRequest: false,
      timestamp: new Date().toISOString(),
    };
    const hitKey =
      match.matchType === 'exact' || match.matchType === 'normalized'
        ? 'exact'
        : match.matchType === 'contextual'
          ? 'contextual'
          : 'fuzzy';
    onRecordTmUsageEvents?.([ev], {
      [match.entry.id]: { reuse: 1, [hitKey]: 1 },
    });
  };

  const handleMarkTmInappropriate = (tmId: string) => {
    if (!onSaveTmEntries) return;
    const next = tmEntries.map((rec) =>
      rec.id === tmId
        ? normalizeTmRecord({
            ...rec,
            inappropriate: true,
            approvalStatus: 'rejected',
            approved: false,
            updatedAt: new Date().toISOString(),
          })
        : rec,
    );
    onSaveTmEntries(next);
  };

  const activeTokens = useMemo(
    () => (activeEntry ? extractProtectedTokens(activeEntry.sourceText) : []),
    [activeEntry],
  );

  const wsStats = useMemo(() => computeAuthoritativeProjectStats(entries), [entries]);
  const totalCount = wsStats.totalStrings;
  const translatedCount = wsStats.translatedStrings;
  const approvedCount = entries.filter(isEntryStrictlyApproved).length;
  const uniqueVisibleCount = wsStats.uniqueVisibleStrings;
  const untranslatedCount = wsStats.untranslatedStrings;
  const reviewCount = entries.filter((e) => e.status === 'needs_review' || Boolean(e.reviewSuggestion?.hasIssue)).length;
  const aiDraftCount = wsStats.aiDraftStrings;
  const errorCount = wsStats.errorStrings;
  const pct = totalCount > 0 ? Math.round((translatedCount / totalCount) * 100) : 0;

  const approvableEntries = useMemo(() => {
    const scope = checkedIds.size > 0
      ? entries.filter((e) => checkedIds.has(e.id))
      : filteredEntries;
    return scope.filter((e) => e.translatedText.trim().length > 0 && e.status !== 'verified');
  }, [checkedIds, entries, filteredEntries]);

  const handleApproveAll = () => {
    if (approvableEntries.length === 0) return;
    onBatchUpdateEntries(
      approvableEntries.map((e) => ({
        id: e.id,
        translatedText: e.translatedText,
        status: 'verified' as TranslationStatus,
        translationSource: e.translationSource,
        aiGenerated: e.aiGenerated,
        aiModel: e.aiModel,
      })),
    );
    const count = approvableEntries.length;
    if (checkedIds.size > 0) {
      setCheckedIds(new Set());
    }
    setSavedIndicator(true);
    window.setTimeout(() => setSavedIndicator(false), 1100);
    setAiStatusDetail(null);
    setAiStatusMsg(
      isKa
        ? `დამტკიცდა ${count} სტრიქონი.`
        : `Approved ${count} ${count === 1 ? 'entry' : 'entries'}.`,
    );
  };

  const jumpRelative = (delta: number) => {
    if (filteredEntries.length === 0) return;
    const nextIdx = Math.max(0, Math.min(filteredEntries.length - 1, activeIndex + delta));
    setSelectedId(filteredEntries[nextIdx].id);
    setPage(Math.floor(nextIdx / PAGE_SIZE) + 1);
    setVisibleCount((c) => Math.max(c, nextIdx + 1));
  };

  const handleGoToLine = () => {
    const raw = Number.parseInt(goToLineInput.trim(), 10);
    if (!Number.isFinite(raw) || raw < 1 || filteredEntries.length === 0) return;
    const clampedIdx = Math.max(0, Math.min(filteredEntries.length - 1, raw - 1));
    const target = filteredEntries[clampedIdx];
    setSelectedId(target.id);
    setPage(Math.floor(clampedIdx / PAGE_SIZE) + 1);
    setVisibleCount((c) => Math.max(c, clampedIdx + 1));
    setGoToLineInput('');
  };

  const jumpNextMatching = (predicate: (entry: TranslationEntry) => boolean) => {
    if (filteredEntries.length === 0) return;
    const start = activeIndex >= 0 ? activeIndex : -1;
    for (let offset = 1; offset <= filteredEntries.length; offset += 1) {
      const idx = (start + offset) % filteredEntries.length;
      if (predicate(filteredEntries[idx])) {
        setSelectedId(filteredEntries[idx].id);
        setPage(Math.floor(idx / PAGE_SIZE) + 1);
        setVisibleCount((c) => Math.max(c, idx + 1));
        return;
      }
    }
    setAiStatusMsg(isKa ? 'მეტი შესაბამისი სტრიქონი აღარ არის.' : 'No more matching strings in current view.');
  };

  const copyPlainText = async (text: string, labelKa: string, labelEn: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setAiStatusDetail(null);
      setAiStatusMsg(isKa ? labelKa : labelEn);
    } catch {
      setAiErrorMsg(isKa ? 'ბუფერში კოპირება ვერ მოხერხდა.' : 'Could not copy to clipboard.');
    }
  };

  const insertTokenOrTerm = (snippet: string) => {
    if (!activeEntry) return;
    const el = targetTextareaRef.current;
    if (el && typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const cur = activeEntry.translatedText;
      const next = `${cur.slice(0, start)}${snippet}${cur.slice(end)}`;
      applyEditedText(activeEntry, next, 'manual');
      requestAnimationFrame(() => {
        el.focus();
        const pos = start + snippet.length;
        el.setSelectionRange(pos, pos);
      });
    } else {
      const cur = activeEntry.translatedText;
      const spacer = cur && !cur.endsWith(' ') && !cur.endsWith('\n') ? ' ' : '';
      applyEditedText(activeEntry, `${cur}${spacer}${snippet}`, 'manual');
    }
  };

  const applyEditedText = (entry: TranslationEntry, nextText: string, source: TranslationEntry['translationSource'] = 'manual') => {
    if (nextText !== entry.translatedText) {
      setUndoStack((s) => [...s.slice(-29), { id: entry.id, prev: entry.translatedText, next: nextText }]);
      setRedoStack([]);
    }
    onUpdateEntry(entry.id, {
      translatedText: nextText,
      status: nextText.trim() ? 'translated' : 'untranslated',
      translationSource: source,
    });
  };

  const handleUndo = () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s.slice(-29), last]);
    onUpdateEntry(last.id, {
      translatedText: last.prev,
      status: last.prev.trim() ? 'translated' : 'untranslated',
      translationSource: 'manual',
    });
    setSelectedId(last.id);
  };

  const handleRedo = () => {
    const last = redoStack[redoStack.length - 1];
    if (!last) return;
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s.slice(-29), last]);
    onUpdateEntry(last.id, {
      translatedText: last.next,
      status: last.next.trim() ? 'translated' : 'untranslated',
      translationSource: 'manual',
    });
    setSelectedId(last.id);
  };

  useEffect(() => {
    setActiveTokenCount(null);
  }, [activeEntry?.id]);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && focusMode) {
        setFocusMode(false);
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f') {
        ev.preventDefault();
        searchRef.current?.focus();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && activeEntry) {
        ev.preventDefault();
        onUpdateEntry(activeEntry.id, { status: activeEntry.translatedText.trim() ? 'verified' : activeEntry.status }, true);
        setSavedIndicator(true);
        window.setTimeout(() => setSavedIndicator(false), 900);
        jumpRelative(1);
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key === 'ArrowRight') {
        ev.preventDefault();
        jumpRelative(1);
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key === 'ArrowLeft') {
        ev.preventDefault();
        jumpRelative(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  useEffect(() => {
    let cancelled = false;
    if (!project?.id) {
      setSavedCheckpoint(null);
      return;
    }
    const currentFingerprint = `${entries.length}:${entries[0]?.sourceKey ?? ''}:${entries[entries.length - 1]?.sourceKey ?? ''}`;
    const validIds = new Set(entries.map((e) => e.id));
    const loadCheckpoint = async () => {
      if (isDesktop && window.qartuAPI?.dbGetCheckpoint) {
        try {
          const cp = await window.qartuAPI.dbGetCheckpoint(project.id);
          if (!cancelled && cp && cp.queueIds?.length > 0) {
            if (cp.sourceFingerprint && cp.sourceFingerprint !== currentFingerprint) {
              return;
            }
            const completedSet = new Set(cp.completedIds ?? []);
            const remainingIds = cp.queueIds.filter((id) => !completedSet.has(id) && validIds.has(id));
            if (remainingIds.length > 0) {
              setSavedCheckpoint({
                projectId: project.id,
                remainingIds,
                completedCount: completedSet.size,
                totalCount: cp.queueIds.length,
                activeModel: cp.activeModel,
                sourceFingerprint: cp.sourceFingerprint,
              });
              return;
            }
          }
        } catch {
          // fall back to localStorage below
        }
      }
      try {
        const raw = localStorage.getItem(`qartugame_checkpoint_${project.id}`);
        if (raw && !cancelled) {
          const parsed = JSON.parse(raw) as {
            projectId: string;
            remainingIds: string[];
            completedCount: number;
            totalCount: number;
            activeModel: string;
            sourceFingerprint?: string;
          };
          if (
            parsed.projectId === project.id &&
            Array.isArray(parsed.remainingIds) &&
            (!parsed.sourceFingerprint || parsed.sourceFingerprint === currentFingerprint)
          ) {
            const filteredRemaining = parsed.remainingIds.filter((id) => validIds.has(id));
            if (filteredRemaining.length > 0) {
              setSavedCheckpoint({ ...parsed, remainingIds: filteredRemaining });
              return;
            }
          }
        }
      } catch {
        // ignore corrupt checkpoint
      }
      if (!cancelled) setSavedCheckpoint(null);
    };
    void loadCheckpoint();
    return () => {
      cancelled = true;
    };
  }, [project?.id, isDesktop, entries.length]);

  if (!project) {
    return (
      <div className="flex h-[calc(100vh-56px)] flex-col items-center justify-center p-8 text-center">
        <FolderPlus className="mb-4 h-12 w-12 text-[var(--qg-accent)]/80" />
        <h2 className="text-base font-semibold text-white">
          {isKa ? 'ჯერ არ არის არჩეული პროექტი' : 'No active project selected'}
        </h2>
        <p className="mt-2 max-w-md text-xs text-[var(--qg-text-muted)]">
          {isKa
            ? 'შემოიტანე თამაშის საქაღალდე ან ლოკალიზაციის ფაილი თარგმნის დასაწყებად.'
            : 'Import a real game folder or localization file to open the translation workspace.'}
        </p>
        <button
          onClick={onOpenWizard}
          className="mt-5 rounded-lg bg-[var(--qg-accent)] px-5 py-2.5 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)]"
        >
          {isKa ? 'თამაშის / ფაილის დამატება' : 'Add Game / File'}
        </button>
      </div>
    );
  }

  const activeGeminiModel = settings.geminiModelId || 'gemini-helium';

  const getOrderedFallbackModels = (primaryModel: string): string[] => {
    if (settings.geminiFallbackPolicy === 'stop') return [];
    const list = settings.geminiFallbackOrder?.length
      ? settings.geminiFallbackOrder
      : DEFAULT_GEMINI_FALLBACK_ORDER;
    const enabled = list.filter((m) => m.enabled).map((m) => m.id);
    if (settings.geminiBackupModelId && !enabled.includes(settings.geminiBackupModelId)) {
      enabled.unshift(settings.geminiBackupModelId);
    }
    // Always append proven fast reserve models so hitting daily quota or timeout on one model
    // never stalls the entire batch run.
    for (const defaultId of ['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-3.1-flash-lite', 'gemini-2.5-flash']) {
      if (!enabled.includes(defaultId)) {
        enabled.push(defaultId);
      }
    }
    return enabled.filter((id) => id !== primaryModel);
  };

  const persistBatchCheckpoint = (
    projectId: string,
    data: { remainingIds: string[]; completedCount: number; totalCount: number; activeModel: string } | null,
  ) => {
    try {
      if (!data || data.remainingIds.length === 0) {
        localStorage.removeItem(`qartugame_checkpoint_${projectId}`);
        if (isDesktop && window.qartuAPI?.dbClearCheckpoint) {
          void window.qartuAPI.dbClearCheckpoint(projectId);
        }
        setSavedCheckpoint(null);
        return;
      }
      const sourceFingerprint = `${entries.length}:${entries[0]?.sourceKey ?? ''}:${entries[entries.length - 1]?.sourceKey ?? ''}`;
      const next = { projectId, sourceFingerprint, ...data };
      localStorage.setItem(`qartugame_checkpoint_${projectId}`, JSON.stringify(next));
      if (isDesktop && window.qartuAPI?.dbSaveCheckpoint) {
        void window.qartuAPI.dbSaveCheckpoint(projectId, {
          projectId,
          jobId: activeParentJobIdRef.current || `batch_${Date.now()}`,
          queueIds: data.remainingIds,
          completedIds: [],
          failedIds: [],
          activeModel: data.activeModel,
          paused: batchPauseRef.current,
          sourceFingerprint,
          updatedAt: new Date().toISOString(),
        });
      }
      setSavedCheckpoint(next);
    } catch {
      // ignore storage failure
    }
  };

  const getApprovedExamples = () =>
    tmEntries
      .filter((m) => (m.approvalStatus === 'approved' || m.approved) && !m.inappropriate && m.targetText.trim())
      .sort((a, b) => (b.reuseCount ?? 0) - (a.reuseCount ?? 0))
      .slice(0, tmSettings.maxExamplesForAi || 4)
      .map((m) => ({ sourceText: m.sourceText, targetText: m.targetText }));

  const translateSingleWithOllama = async (entry: TranslationEntry): Promise<{ ok: boolean; error?: string }> => {
    const protectedRes = protectTokens(entry.sourceText);
    const charProf = entry.speaker
      ? characters.find((c) => c.name.toLowerCase() === entry.speaker!.toLowerCase())
      : undefined;
    const topTm = queryTranslationMemory(
      {
        sourceText: entry.sourceText,
        projectId: project.id,
        speaker: entry.speaker,
        category: entry.category,
        sceneId: entry.sceneId,
        filePath: entry.filePath,
        characterProfile: charProf,
        glossary,
      },
      tmEntries,
      { settings: tmSettings, index: tmEngineIndex, limit: 1 },
    )[0];

    const { systemPrompt, userPrompt } = buildLocalAIPrompt({
      gameTitle: project.name,
      sourceText: entry.sourceText,
      maskedText: protectedRes.maskedText,
      mode: translationMode,
      profile: PROFILE_LABELS[project.aiProfile][lang],
      gameInstructions: project.aiInstructions,
      speaker: entry.speaker,
      characterProfile: charProf,
      previousLine: entry.previousLine,
      nextLine: entry.nextLine,
      contextNote: entry.contextNote,
      glossary,
      tmHint: topTm?.entry.targetText,
    });

    let rawText = '';
    if (isDesktop && window.qartuAPI) {
      const response = await window.qartuAPI.translateWithLocalAI({
        jobId: `tr_${entry.id}`,
        endpoint: settings.aiEndpoint,
        model: settings.selectedModelId,
        prompt: userPrompt,
        systemPrompt,
        provider: settings.aiProvider === 'llamacpp' ? 'llamacpp' : 'ollama',
      });
      if (response.error || !response.text) {
        return { ok: false, error: response.error ?? 'Local AI returned empty response.' };
      }
      rawText = response.text;
    } else {
      try {
        const res = await fetch(`${settings.aiEndpoint.replace(/\/$/, '')}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: settings.selectedModelId,
            stream: false,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          }),
        });
        if (!res.ok) return { ok: false, error: `Ollama HTTP ${res.status}` };
        const data = (await res.json()) as { message?: { content?: string } };
        rawText = data.message?.content?.trim() ?? '';
        if (!rawText) return { ok: false, error: 'Empty response from Ollama.' };
      } catch {
        return {
          ok: false,
          error: isKa
            ? 'ლოკალური Ollama მიუწვდომელია. გადართე Google Gemini-ზე პარამეტრებში.'
            : 'Local Ollama unreachable. Switch to Google Gemini in Settings.',
        };
      }
    }

    const restored = restoreTokens(rawText, protectedRes.tokens);
    onUpdateEntry(
      entry.id,
      {
        translatedText: restored.restoredText,
        status: restored.missingTokens.length > 0 ? 'error' : 'ai_draft',
        translationSource: 'local_ai',
        aiGenerated: true,
        aiModel: settings.selectedModelId,
      },
      true,
    );
    return { ok: true };
  };

  const translateEntriesWithGemini = async (
    batchEntries: TranslationEntry[],
    overrideModel?: string,
    extraExamples?: Array<{ sourceText: string; targetText: string; speaker?: string }>,
  ): Promise<{
    ok: boolean;
    error?: string;
    failedIds: string[];
    modelUsed: string;
    translatedMap: Record<string, string>;
    fallbackNotice?: string;
    fallbackDetail?: string;
  }> => {
    const modelToUse = overrideModel || activeGeminiModel;
    const fallbackModels = overrideModel ? [] : getOrderedFallbackModels(modelToUse);
    const parentJobId = activeParentJobIdRef.current || `parent_${Date.now()}`;
    const jobId = `gem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    activeChildJobIdsRef.current.add(jobId);

    const res = await runGeminiBatchTranslate({
      jobId,
      parentJobId,
      model: modelToUse,
      fallbackModels,
      thinkingLevel: settings.geminiThinkingLevel,
      gameTitle: project.name,
      mode: translationMode,
      profile: PROFILE_LABELS[project.aiProfile][lang],
      gameInstructions: project.aiInstructions,
      entries: batchEntries.map((e) => ({
        id: e.id,
        sourceKey: e.sourceKey,
        sourceText: e.sourceText,
        speaker: e.speaker,
        sceneId: e.sceneId,
        category: e.category,
        previousLine: e.previousLine,
        nextLine: e.nextLine,
        contextNote: e.contextNote,
      })),
      characters,
      glossary,
      approvedExamples: extraExamples && extraExamples.length > 0 ? extraExamples : getApprovedExamples(),
    });

    activeChildJobIdsRef.current.delete(jobId);

    const usedModel = res.model || modelToUse;
    if (res.usage) {
      setSessionUsage((u) => ({
        ...u,
        input: u.input + (res.usage?.inputTokens ?? 0),
        output: u.output + (res.usage?.outputTokens ?? 0),
        cached: u.cached + (res.usage?.cachedTokens ?? 0),
        requests: u.requests + 1,
        totalLatencyMs: u.totalLatencyMs + (res.usage?.durationMs ?? 0),
        entriesTranslated: u.entriesTranslated + (res.ok ? batchEntries.length : 0),
        activeModel: usedModel,
        fallbackCount: u.fallbackCount + (res.fallbackUsed ? 1 : 0),
      }));
      if (isDesktop && window.qartuAPI?.dbSaveUsageRecord) {
        void window.qartuAPI.dbSaveUsageRecord({
          id: `usage_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          projectId: project.id,
          model: usedModel,
          inputTokens: res.usage.inputTokens ?? 0,
          outputTokens: res.usage.outputTokens ?? 0,
          cachedTokens: res.usage.cachedTokens ?? 0,
          entriesTranslated: res.ok ? batchEntries.length : 0,
          durationMs: res.usage.durationMs ?? 0,
          retries: 0,
          fallbackUsed: Boolean(res.fallbackUsed),
          measured: true,
          timestamp: new Date().toISOString(),
        });
      }
    }

    let fallbackNotice: string | undefined;
    let fallbackDetail: string | undefined;
    if (res.fallbackLog?.length) {
      const hops = res.fallbackLog.length;
      const targetModel = res.fallbackLog[hops - 1].toModel;
      fallbackNotice = isKa
        ? `⚡ გადართულია ${targetModel}-ზე${hops > 1 ? ` (${hops} გამოტოვებულია)` : ''}`
        : `⚡ Switched to ${targetModel}${hops > 1 ? ` (${hops} skipped)` : ''}`;
      fallbackDetail = res.fallbackLog.map((f) => (isKa ? f.reasonKa : f.reasonEn)).join(' | ');
    }

    if (!res.ok) {
      return {
        ok: false,
        error: res.error ?? 'Gemini translation failed.',
        failedIds: batchEntries.map((e) => e.id),
        modelUsed: usedModel,
        translatedMap: {},
        fallbackNotice,
        fallbackDetail,
      };
    }

    const updates: Array<{
      id: string;
      translatedText: string;
      status: TranslationStatus;
      translationSource: TranslationEntry['translationSource'];
      aiGenerated: boolean;
      aiModel: string;
    }> = [];
    const failedIds: string[] = [];
    const translatedMap: Record<string, string> = {};

    for (const row of res.results) {
      if (!row.translatedText && row.error) {
        failedIds.push(row.id);
        continue;
      }
      translatedMap[row.id] = row.translatedText;
      updates.push({
        id: row.id,
        translatedText: row.translatedText,
        status: row.valid ? 'ai_draft' : 'error',
        translationSource: 'gemini',
        aiGenerated: true,
        aiModel: usedModel,
      });
    }

    if (updates.length > 0) {
      onBatchUpdateEntries(updates);
    }

    return { ok: true, failedIds, modelUsed: usedModel, translatedMap, fallbackNotice, fallbackDetail };
  };

  const handleLocalAiTranslate = async (overrideModel?: string, entryOverride?: TranslationEntry) => {
    const targetEntry = entryOverride ?? activeEntry;
    if (!targetEntry) return;
    if (entryOverride) {
      setSelectedId(entryOverride.id);
    }
    if (translationMode === 'manual') {
      setAiErrorMsg(isKa ? 'არჩეულია ხელით თარგმნის რეჟიმი.' : 'Manual mode is active.');
      return;
    }
    if (settings.aiProvider === 'none') {
      setAiErrorMsg(isKa ? 'AI პროვაიდერი გამორთულია პარამეტრებში.' : 'AI provider is disabled in Settings.');
      return;
    }

    setAiBusy(true);
    setAiStatusMsg(null);
    setAiErrorMsg(null);
    setPendingFallback(null);

    if (settings.aiProvider === 'gemini') {
      const targetModel = overrideModel || activeGeminiModel;
      const res = await translateEntriesWithGemini([targetEntry], overrideModel);
      if (!res.ok) {
        setAiBusy(false);
        const canOfferBackup =
          !overrideModel &&
          settings.geminiBackupModelId &&
          settings.geminiBackupModelId !== targetModel;
        if (settings.geminiFallbackPolicy === 'fallback_to_backup' && canOfferBackup) {
          setAiStatusMsg(
            isKa
              ? `სარეზერვო მოდელით გამეორება: ${settings.geminiBackupModelId}…`
              : `Using configured backup model: ${settings.geminiBackupModelId}…`,
          );
          await handleLocalAiTranslate(settings.geminiBackupModelId, targetEntry);
          return;
        }
        if (settings.geminiFallbackPolicy === 'ask' && canOfferBackup) {
          setPendingFallback({
            failedModel: targetModel,
            backupModel: settings.geminiBackupModelId,
            error: res.error ?? 'Model request failed.',
            queueIds: [targetEntry.id],
          });
        }
        setAiErrorMsg(res.error ?? 'Gemini translation failed.');
        return;
      }

      setAiStatusDetail(res.fallbackDetail ?? null);
      setAiStatusMsg(
        res.fallbackNotice
          ? res.fallbackNotice
          : isKa
            ? `Google Gemini (${res.modelUsed}) დრაფტი ჩასმულია.`
            : `Google Gemini (${res.modelUsed}) draft inserted.`,
      );
      setAiBusy(false);

      if (settings.geminiAutoReview && targetEntry.category === 'dialogue') {
        const updatedText = res.translatedMap[targetEntry.id];
        if (updatedText) {
          void handleReviewWithGemini(updatedText);
        }
      }
      return;
    }

    const res = await translateSingleWithOllama(targetEntry);
    setAiBusy(false);
    if (res.ok) {
      setAiStatusMsg(
        isKa
          ? `ლოკალური AI დრაფტი ჩასმულია (${settings.selectedModelId}).`
          : `Local AI draft inserted (${settings.selectedModelId}).`,
      );
    } else {
      setAiErrorMsg(res.error ?? 'Translation failed.');
    }
  };

  const handleReviewWithGemini = async (overrideText?: string) => {
    if (!activeEntry) return;
    const textToReview = overrideText ?? activeEntry.translatedText;
    if (!textToReview.trim()) {
      setAiErrorMsg(isKa ? 'ჯერ ჩაწერეთ ან გადათარგმნეთ ტექსტი შემოწმებისთვის.' : 'Enter or translate text before reviewing.');
      return;
    }
    setReviewBusy(true);
    setAiErrorMsg(null);
    setContextTab('gemini');
    const charProf = activeEntry.speaker
      ? characters.find((c) => c.name.toLowerCase() === activeEntry.speaker!.toLowerCase())
      : undefined;
    const review = await runGeminiQualityReview({
      model: activeGeminiModel,
      thinkingLevel: settings.geminiThinkingLevel,
      gameTitle: project.name,
      sourceText: activeEntry.sourceText,
      translatedText: textToReview,
      speaker: activeEntry.speaker,
      characterProfile: charProf,
      previousLine: activeEntry.previousLine,
      nextLine: activeEntry.nextLine,
      contextNote: activeEntry.contextNote,
      glossary,
      profile: PROFILE_LABELS[project.aiProfile][lang],
    });
    setReviewBusy(false);
    if (review.usage) {
      setSessionUsage((u) => ({
        ...u,
        input: u.input + (review.usage?.inputTokens ?? 0),
        output: u.output + (review.usage?.outputTokens ?? 0),
        cached: u.cached + (review.usage?.cachedTokens ?? 0),
        requests: u.requests + 1,
        totalLatencyMs: u.totalLatencyMs + (review.usage?.durationMs ?? 0),
      }));
    }
    if (review.error) {
      setAiErrorMsg(review.error);
      return;
    }
    onUpdateEntry(activeEntry.id, { reviewSuggestion: review }, false);
    setAiStatusMsg(
      review.hasIssue
        ? isKa
          ? 'Gemini-მ იპოვა გაუმჯობესების შეთავაზება (ნახე Review ჩანართი).'
          : 'Gemini suggested an improvement — inspect the Review tab.'
        : isKa
          ? 'Gemini შემოწმება: შენიშვნები არ არის.'
          : 'Gemini review: looks natural and faithful.',
    );
  };

  const handleStartBatch = async (specificIds?: string[], overrideModel?: string) => {
    const queue = specificIds
      ? entries.filter((e) => specificIds.includes(e.id))
      : checkedIds.size > 0
        ? entries.filter((e) => checkedIds.has(e.id))
        : filteredEntries.filter((e) => e.status === 'untranslated');

    if (queue.length === 0) {
      setAiStatusMsg(isKa ? 'სათარგმნი სტრიქონები არ არის.' : 'No strings queued for translation.');
      return;
    }

    batchStopRef.current = false;
    batchPauseRef.current = false;
    batchStartedAtRef.current = Date.now();
    batchPausedAccumRef.current = 0;
    batchPauseStartedAtRef.current = null;
    activeParentJobIdRef.current = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    activeChildJobIdsRef.current.clear();
    setBatchRunning(true);
    setBatchPaused(false);
    setBatchDoneCount(0);
    setBatchTotalCount(queue.length);
    setBatchElapsedMs(0);
    setBatchDedupSaved(0);
    setBatchActiveModel(settings.aiProvider === 'gemini' ? overrideModel || activeGeminiModel : settings.selectedModelId);
    setFailedBatchIds([]);
    setPendingFallback(null);
    setAiStatusMsg(null);
    setAiStatusDetail(null);
    setAiErrorMsg(null);

    if (settings.aiProvider === 'gemini') {
      let currentModel = overrideModel || activeGeminiModel;
      const runStartedAt = batchStartedAtRef.current;

      // Step 1: Local TM-before-Gemini pipeline (no Gemini request for safely auto-reused exact matches)
      const tmPlan = applyTmBeforeGeminiBatch({
        entries: queue,
        tmEntries,
        settings: tmSettings,
        projectId: project.id,
        genre: project.engine,
        characters,
        glossary,
        usageHistory,
      });

      const tmReusedCount = tmPlan.autoApplied.length;
      if (tmReusedCount > 0) {
        onBatchUpdateEntries(
          tmPlan.autoApplied.map(({ entryId, match }) => ({
            id: entryId,
            translatedText: match.entry.targetText,
            status: 'needs_review' as TranslationStatus,
            translationSource: 'tm' as const,
            aiGenerated: false,
          })),
        );
        const hitCounts: Record<string, { exact?: number; fuzzy?: number; contextual?: number; reuse?: number }> = {};
        for (const { match } of tmPlan.autoApplied) {
          const prev = hitCounts[match.entry.id] ?? {};
          hitCounts[match.entry.id] = {
            ...prev,
            reuse: (prev.reuse ?? 0) + 1,
            exact: (prev.exact ?? 0) + 1,
          };
        }
        onRecordTmUsageEvents?.(tmPlan.usageEvents, hitCounts);
      }

      const aiQueue = tmPlan.toTranslate;
      const relevantExamples = tmPlan.relevantExamples.map((ex) => ({
        sourceText: ex.sourceText,
        targetText: ex.targetText,
      }));

      // If every single string was resolved locally by TM, finish immediately with zero API calls
      if (aiQueue.length === 0) {
        persistBatchCheckpoint(project.id, null);
        setBatchDoneCount(queue.length);
        setBatchRunning(false);
        setBatchPaused(false);
        setAiStatusDetail(null);
        setAiStatusMsg(
          isKa
            ? `TM მეხსიერებიდან მყისიერად შეივსო ${tmReusedCount} სტრიქონი · Gemini მოთხოვნა არ გაგზავნილა!`
            : `Reused ${tmReusedCount} strings locally from TM · 0 Gemini requests needed!`,
        );
        return;
      }

      // Step 2: Deduplicate identical untranslated strings within the remaining AI queue
      const dedupGroups = new Map<string, TranslationEntry[]>();
      const uniqueQueue: TranslationEntry[] = [];
      for (const entry of aiQueue) {
        const key = buildEntryDedupKey(entry);
        const list = dedupGroups.get(key);
        if (list) {
          list.push(entry);
        } else {
          dedupGroups.set(key, [entry]);
          uniqueQueue.push(entry);
        }
      }
      const dedupSavedCount = aiQueue.length - uniqueQueue.length;
      setBatchDedupSaved(dedupSavedCount);
      if (dedupSavedCount > 0) {
        setSessionUsage((u) => ({ ...u, dedupSaved: u.dedupSaved + dedupSavedCount }));
      }

      const batches = buildContextAwareBatches(uniqueQueue, settings.aiBatchSize || 50);
      const concurrency = Math.max(1, Math.min(12, settings.aiConcurrency || 6));
      const allFailed: string[] = [];
      const failedSet = new Set<string>();
      const completedUniqueIds = new Set<string>(tmPlan.autoApplied.map((a) => a.entryId));
      let completed = tmReusedCount;
      if (tmReusedCount > 0) {
        setBatchDoneCount(tmReusedCount);
      }
      let latestFallbackNotice: string | null = null;
      let latestFallbackDetail: string | null = null;
      let fatalError: string | null = null;
      let fatalRetryIds: string[] = [];
      let nextBatchIdx = 0;
      let lastCheckpointAt = 0;

      const buildRemainingIds = (): string[] => {
        const remaining: string[] = [];
        for (const e of queue) {
          if (!completedUniqueIds.has(e.id) || failedSet.has(e.id)) {
            remaining.push(e.id);
          }
        }
        return remaining;
      };

      const maybeSaveCheckpoint = (force = false) => {
        const now = Date.now();
        if (!force && now - lastCheckpointAt < 1500) return;
        lastCheckpointAt = now;
        const remainingIds = buildRemainingIds();
        persistBatchCheckpoint(
          project.id,
          remainingIds.length > 0
            ? {
                remainingIds,
                completedCount: Math.min(completed, queue.length),
                totalCount: queue.length,
                activeModel: currentModel,
              }
            : null,
        );
      };

      // True sliding-window worker pool with gentle startup stagger so parallel requests
      // don't collide on millisecond 0 and trigger burst 429 rate limits.
      const runWorker = async (workerIdx: number) => {
        if (workerIdx > 0) {
          await new Promise((r) => setTimeout(r, workerIdx * 35));
        }
        while (!batchStopRef.current && !fatalError) {
          while (batchPauseRef.current && !batchStopRef.current && !fatalError) {
            await new Promise((r) => setTimeout(r, 150));
          }
          if (batchStopRef.current || fatalError) break;

          const myIdx = nextBatchIdx;
          if (myIdx >= batches.length) break;
          nextBatchIdx += 1;

          const batch = batches[myIdx];
          const res = await translateEntriesWithGemini(
            batch,
            overrideModel ? currentModel : undefined,
            relevantExamples,
          );

          if (res.fallbackNotice) {
            latestFallbackNotice = res.fallbackNotice;
            if (res.fallbackDetail) latestFallbackDetail = res.fallbackDetail;
          }
          if (res.ok && res.modelUsed) {
            if (overrideModel) currentModel = res.modelUsed;
            setBatchActiveModel(res.modelUsed);
          }

          // Fan out translations to any duplicate siblings sharing the exact same dedup key
          const fanOutUpdates: Array<{
            id: string;
            translatedText: string;
            status: TranslationStatus;
            translationSource: TranslationEntry['translationSource'];
            aiGenerated: boolean;
            aiModel: string;
          }> = [];
          let batchCountDelta = 0;

          for (const rep of batch) {
            const group = dedupGroups.get(buildEntryDedupKey(rep)) ?? [rep];
            const translated = res.translatedMap[rep.id];
            if (res.ok && translated !== undefined) {
              for (const member of group) {
                completedUniqueIds.add(member.id);
                if (member.id !== rep.id) {
                  fanOutUpdates.push({
                    id: member.id,
                    translatedText: translated,
                    status: 'ai_draft',
                    translationSource: 'gemini',
                    aiGenerated: true,
                    aiModel: res.modelUsed || currentModel,
                  });
                }
              }
              batchCountDelta += group.length;
            } else {
              for (const member of group) {
                failedSet.add(member.id);
                allFailed.push(member.id);
              }
              if (!res.ok) batchCountDelta += 0;
              else batchCountDelta += group.length;
            }
          }

          if (fanOutUpdates.length > 0) {
            onBatchUpdateEntries(fanOutUpdates);
          }

          completed += batchCountDelta;
          const elapsedSec = Math.max(0.1, (Date.now() - runStartedAt) / 1000);
          const rate = completed / elapsedSec;
          setSessionUsage((u) => ({ ...u, stringsPerSec: Number(rate.toFixed(1)) }));
          setBatchDoneCount(Math.min(completed, queue.length));
          if (allFailed.length > 0) setFailedBatchIds([...allFailed]);
          if (latestFallbackNotice) {
            setAiStatusMsg(latestFallbackNotice);
            if (latestFallbackDetail) setAiStatusDetail(latestFallbackDetail);
          }

          if (!res.ok && res.error && !batchStopRef.current) {
            fatalError = res.error;
            fatalRetryIds = buildRemainingIds();
            break;
          }

          maybeSaveCheckpoint(false);
        }
      };

      const workerCount = Math.min(concurrency, batches.length);
      await Promise.all(Array.from({ length: workerCount }, (_, idx) => runWorker(idx)));

      if (fatalError && !batchStopRef.current) {
        const retryIds = fatalRetryIds.length > 0 ? fatalRetryIds : buildRemainingIds();
        persistBatchCheckpoint(project.id, {
          remainingIds: retryIds,
          completedCount: Math.min(completed, queue.length),
          totalCount: queue.length,
          activeModel: currentModel,
        });
        setAiErrorMsg(fatalError);
        if (
          !overrideModel &&
          settings.geminiFallbackPolicy === 'ask' &&
          settings.geminiBackupModelId &&
          settings.geminiBackupModelId !== currentModel
        ) {
          setPendingFallback({
            failedModel: currentModel,
            backupModel: settings.geminiBackupModelId,
            error: fatalError,
            queueIds: retryIds,
          });
        }
      } else {
        maybeSaveCheckpoint(true);
      }

      setBatchRunning(false);
      setBatchPaused(false);
      const totalElapsedSec = Math.max(0.1, (Date.now() - runStartedAt - batchPausedAccumRef.current) / 1000);
      const avgRate = (completed / totalElapsedSec).toFixed(1);
      if (batchStopRef.current) {
        setAiStatusDetail(null);
        setAiStatusMsg(
          isKa
            ? 'პაკეტური თარგმნა გაჩერდა — პროგრესი შენახულია გასაგრძელებლად.'
            : 'Batch paused/cancelled — checkpoint saved to resume.',
        );
      } else if (!fatalError && allFailed.length === 0) {
        persistBatchCheckpoint(project.id, null);
        const tmNote =
          tmReusedCount > 0
            ? isKa
              ? ` · ${tmReusedCount} TM-დან`
              : ` · ${tmReusedCount} from TM`
            : '';
        const dedupNote =
          dedupSavedCount > 0
            ? isKa
              ? ` · ${dedupSavedCount} დუბლიკატი მყისიერად`
              : ` · ${dedupSavedCount} duplicates instant`
            : '';
        setAiStatusDetail(latestFallbackDetail);
        setAiStatusMsg(
          latestFallbackNotice
            ? `${latestFallbackNotice} · ${isKa ? `დასრულდა (${queue.length}, ${avgRate} სტრ./წმ${tmNote}${dedupNote})` : `Done (${queue.length}, ${avgRate} str/s${tmNote}${dedupNote})`}`
            : isKa
              ? `დასრულდა: ${queue.length} სტრიქონი · ${avgRate} სტრ./წმ${tmNote}${dedupNote}`
              : `Done: ${queue.length} strings · ${avgRate} str/s${tmNote}${dedupNote}`,
        );
      }
      return;
    }

    let failed = 0;
    const ollamaFailed: string[] = [];
    for (let i = 0; i < queue.length; i += 1) {
      if (batchStopRef.current) break;
      while (batchPauseRef.current && !batchStopRef.current) {
        await new Promise((r) => setTimeout(r, 250));
      }
      if (batchStopRef.current) break;

      const res = await translateSingleWithOllama(queue[i]);
      if (!res.ok) {
        failed += 1;
        ollamaFailed.push(queue[i].id);
        setAiErrorMsg(res.error ?? 'Batch item failed');
        if (i === 0) break;
      }
      setBatchDoneCount(i + 1);
      setFailedBatchIds([...ollamaFailed]);
    }

    setBatchRunning(false);
    setBatchPaused(false);
    if (failed === 0 && !batchStopRef.current) {
      setAiStatusMsg(
        isKa ? `პაკეტური თარგმნა დასრულდა (${queue.length}).` : `Batch complete (${queue.length} strings).`,
      );
    }
  };

  const handleCancelBatch = () => {
    batchStopRef.current = true;
    setBatchRunning(false);
    const parentId = activeParentJobIdRef.current;
    const childIds = Array.from(activeChildJobIdsRef.current);
    activeParentJobIdRef.current = null;
    activeChildJobIdsRef.current.clear();
    if (parentId) {
      void cancelGeminiRequest(parentId);
    }
    for (const childId of childIds) {
      void cancelGeminiRequest(childId);
    }
  };

  const handleCountActiveTokens = async () => {
    if (!activeEntry) return;
    const res = await countGeminiTokens(activeGeminiModel, activeEntry.sourceText);
    setActiveTokenCount(res.tokens);
  };

  const handleImportGlossaryFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.json')) {
        const raw = JSON.parse(text) as Array<Partial<GlossaryTerm>>;
        if (Array.isArray(raw)) {
          onImportGlossary(
            project.id,
            raw
              .filter((r) => typeof r.sourceTerm === 'string' && typeof r.targetTerm === 'string')
              .map((r) => ({
                sourceTerm: r.sourceTerm!.trim(),
                targetTerm: r.targetTerm!.trim(),
                context: r.context,
                alternatives: Array.isArray(r.alternatives) ? r.alternatives : [],
                locked: r.locked ?? true,
                category: r.category || 'Imported',
              })),
          );
          setAiStatusMsg(isKa ? 'ლექსიკონი იმპორტირებულია.' : 'Glossary imported.');
        }
      } else {
        const rows = parseCsvFull(text);
        onImportGlossary(
          project.id,
          rows
            .filter((r) => r.sourceText && r.translatedText)
            .map((r) => ({
              sourceTerm: r.sourceText.trim(),
              targetTerm: r.translatedText.trim(),
              alternatives: [],
              locked: true,
              category: 'CSV',
            })),
        );
        setAiStatusMsg(isKa ? 'ლექსიკონი CSV-დან იმპორტირებულია.' : 'Glossary imported from CSV.');
      }
    } catch {
      setAiErrorMsg(isKa ? 'ლექსიკონის ფაილის წაკითხვა ვერ მოხერხდა.' : 'Could not parse glossary file.');
    }
    ev.target.value = '';
  };

  const handleFindReplaceAll = () => {
    if (!searchQuery.trim()) return;
    const updates = filteredEntries
      .filter((e) => e.translatedText.includes(searchQuery))
      .map((e) => ({
        id: e.id,
        translatedText: e.translatedText.split(searchQuery).join(replaceQuery),
        status: e.status,
      }));
    if (updates.length > 0) {
      onBatchUpdateEntries(updates);
      setAiStatusMsg(
        isKa ? `ჩანაცვლდა ${updates.length} სტრიქონში.` : `Replaced in ${updates.length} row(s).`,
      );
    }
  };

  const handleImportCsv = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const records = parseCsvFull(await file.text());
    const updates: Array<{ id: string; translatedText: string; status: TranslationStatus; notes?: string }> = [];
    for (const row of records) {
      const match = entries.find((e) => e.sourceKey === row.key);
      if (match) {
        updates.push({
          id: match.id,
          translatedText: row.translatedText,
          status: row.translatedText.trim() ? 'needs_review' : match.status,
          notes: row.contextNote,
        });
      }
    }
    if (updates.length > 0) {
      onBatchUpdateEntries(updates);
      setAiStatusMsg(
        isKa ? `იმპორტირებულია ${updates.length} სტრიქონი CSV-დან.` : `Imported ${updates.length} rows from CSV.`,
      );
    }
    ev.target.value = '';
  };

  const toggleChecked = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleContextMenuEntryAction = (
    action: 'copy_original' | 'copy_translation' | 'paste_translation' | 'clear_translation',
    entry: TranslationEntry,
    clipboardText?: string,
  ) => {
    if (action === 'copy_original') {
      setAiStatusMsg(isKa ? 'ორიგინალი ტექსტი დაკოპირდა.' : 'Original text copied.');
      return;
    }
    if (action === 'copy_translation') {
      setAiStatusMsg(isKa ? 'ქართული თარგმანი დაკოპირდა.' : 'Georgian translation copied.');
      return;
    }
    if (action === 'paste_translation' && typeof clipboardText === 'string') {
      applyEditedText(entry, clipboardText, 'manual');
      setAiStatusMsg(isKa ? 'ბუფერიდან ჩაისვა თარგმანში.' : 'Pasted clipboard text into translation.');
      return;
    }
    if (action === 'clear_translation') {
      applyEditedText(entry, '', 'manual');
    }
  };

  const statusStyle = (entry: TranslationEntry) => {
    const hasErr = entry.validationWarnings.some((w) => w.severity === 'error');
    if (hasErr) {
      return {
        label: isKa ? 'შეცდომა' : 'Error',
        cls: 'text-[var(--qg-error)]',
        dot: 'bg-[var(--qg-error)]',
        icon: <AlertTriangle className="h-3 w-3 shrink-0" />,
      };
    }
    if (entry.status === 'verified') {
      return {
        label: STATUS_LABELS.verified[lang],
        cls: 'text-[var(--qg-success)]',
        dot: 'bg-[var(--qg-success)]',
        icon: <CheckCircle2 className="h-3 w-3 shrink-0" />,
      };
    }
    if (entry.status === 'translated') {
      return {
        label: STATUS_LABELS.translated[lang],
        cls: 'text-[var(--qg-accent-soft)]',
        dot: 'bg-[var(--qg-accent)]',
        icon: <Check className="h-3 w-3 shrink-0" />,
      };
    }
    if (entry.status === 'ai_draft') {
      return {
        label: STATUS_LABELS.ai_draft[lang],
        cls: 'text-[var(--qg-accent-soft)]',
        dot: 'bg-[var(--qg-accent-hover)]',
        icon: <Sparkles className="h-3 w-3 shrink-0" />,
      };
    }
    if (entry.status === 'needs_review') {
      return {
        label: STATUS_LABELS.needs_review[lang],
        cls: 'text-[var(--qg-warning)]',
        dot: 'bg-[var(--qg-warning)]',
        icon: <AlertTriangle className="h-3 w-3 shrink-0" />,
      };
    }
    return {
      label: STATUS_LABELS[entry.status][lang],
      cls: 'text-[var(--qg-text-muted)]',
      dot: 'bg-[var(--qg-text-muted)]',
      icon: null,
    };
  };

  const filteredFileTree = useMemo(() => {
    const q = fileSearch.trim().toLowerCase();
    if (!q) return fileTree;
    return fileTree
      .map((folder) => ({
        ...folder,
        files: folder.files.filter(
          (f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q),
        ),
      }))
      .filter((folder) => folder.files.length > 0);
  }, [fileTree, fileSearch]);

  const activeFileShort =
    fileFilter === 'all'
      ? null
      : fileFilter.replace(/\\/g, '/').split('/').pop() || fileFilter;

  const entryPct =
    filteredEntries.length > 0 && activeIndex >= 0
      ? Math.round(((activeIndex + 1) / filteredEntries.length) * 100)
      : 0;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-transparent text-[var(--qg-text)]">
      {/* Tranzio-Inspired Progress Strip & Action Bar */}
      <div className="qg-rail-surface flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-[var(--qg-border)] px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2">
          {/* Progress Meter */}
          <div className="flex flex-col gap-1 min-w-[168px]">
            <div className="flex items-center justify-between gap-3 text-[10px] font-semibold uppercase tracking-[0.06em]">
              <span className="text-[var(--qg-text-muted)]">
                {isKa ? 'ქართულად ნათარგმნი' : 'Georgian translated'}
              </span>
              <span className="font-mono tabular-nums text-[var(--qg-accent-soft)]">{pct}%</span>
            </div>
            <div className="h-[5px] w-full overflow-hidden rounded-full bg-[var(--qg-secondary)]">
              <div
                className="h-full rounded-full bg-[var(--qg-accent)] transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
              />
            </div>
          </div>

          <div className="hidden h-7 w-px bg-[var(--qg-border)] sm:block" />

          {/* Tabular Metric Strip */}
          <div className="flex items-center gap-5">
            <div className="flex flex-col">
              <span className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-[var(--qg-text-muted)]">
                {isKa ? 'ნათარგმნი' : 'Translated'}
              </span>
              <span
                className="font-mono text-[13px] font-semibold tabular-nums text-[var(--qg-text)]"
                title={
                  isKa
                    ? `სულ ${totalCount} ჩანაწერი · ${uniqueVisibleCount} უნიკალური ტექსტი · ${approvedCount} დამტკიცებული`
                    : `${totalCount} entries · ${uniqueVisibleCount} unique strings · ${approvedCount} approved`
                }
              >
                {translatedCount.toLocaleString()}{' '}
                <span className="text-[11px] font-normal text-[var(--qg-text-muted)]">
                  / {totalCount.toLocaleString()}
                </span>
              </span>
            </div>
            <div className="hidden flex-col xl:flex">
              <span className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-[var(--qg-text-muted)]">
                {isKa ? 'უნიკალური' : 'Unique'}
              </span>
              <span className="font-mono text-[13px] font-semibold tabular-nums text-[var(--qg-text-secondary)]">
                {uniqueVisibleCount.toLocaleString()}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-[var(--qg-text-muted)]">
                {isKa ? 'დასათარგმნი' : 'To do'}
              </span>
              <span className="font-mono text-[13px] font-semibold tabular-nums text-[var(--qg-text)]">
                {untranslatedCount.toLocaleString()}
              </span>
            </div>
            <div className="hidden flex-col sm:flex">
              <span className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-[var(--qg-text-muted)]">
                {isKa ? 'გადასახ.' : 'Review'}
              </span>
              <span className={`font-mono text-[13px] font-semibold tabular-nums ${reviewCount > 0 ? 'text-[var(--qg-warning)]' : 'text-[var(--qg-text)]'}`}>
                {reviewCount.toLocaleString()}
              </span>
            </div>
            <div className="hidden flex-col md:flex">
              <span className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-[var(--qg-text-muted)]">
                {isKa ? 'AI დრაფტი' : 'AI draft'}
              </span>
              <span className={`font-mono text-[13px] font-semibold tabular-nums ${aiDraftCount > 0 ? 'text-[var(--qg-accent-soft)]' : 'text-[var(--qg-text)]'}`}>
                {aiDraftCount.toLocaleString()}
              </span>
            </div>
            {errorCount > 0 && (
              <button
                type="button"
                onClick={() => setStatusFilter('errors')}
                className="flex flex-col text-left"
              >
                <span className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-[var(--qg-error)]">
                  {isKa ? 'შეცდომები' : 'Errors'}
                </span>
                <span className="font-mono text-[13px] font-semibold tabular-nums text-[var(--qg-error)]">
                  {errorCount.toLocaleString()}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Right Primary Actions + View Switcher */}
        <div className="flex flex-wrap items-center gap-1.5">
          {!batchRunning ? (
            <button
              type="button"
              onClick={() => void handleStartBatch()}
              disabled={translationMode === 'manual'}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[var(--qg-accent)]/40 bg-[var(--qg-accent)]/12 px-3 text-[11.5px] font-medium text-[var(--qg-accent-soft)] transition-colors hover:bg-[var(--qg-accent)]/20 disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--qg-accent)]" />
              <span className="tabular-nums">
                {checkedIds.size > 0
                  ? `${isKa ? 'თარგმნა AI' : 'Translate AI'} (${checkedIds.size})`
                  : isKa
                    ? 'თარგმნა AI-ით'
                    : 'Translate with AI'}
              </span>
            </button>
          ) : (
            <div className="flex h-8 items-center gap-1.5 rounded-md border border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/10 px-2.5 text-[11px] shrink-0">
              <span className="font-mono tabular-nums text-[var(--qg-accent-soft)]">
                {batchDoneCount}/{batchTotalCount}
              </span>
              <button
                type="button"
                onClick={() => {
                  batchPauseRef.current = !batchPauseRef.current;
                  setBatchPaused(batchPauseRef.current);
                }}
                className="rounded p-0.5 text-[var(--qg-text-secondary)] hover:bg-[var(--qg-hover)]"
                aria-label="Pause batch"
              >
                {batchPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
              </button>
              <button
                type="button"
                onClick={handleCancelBatch}
                className="rounded p-0.5 text-[var(--qg-error)] hover:bg-[var(--qg-error)]/15"
                aria-label="Cancel batch"
              >
                <Square className="h-3 w-3" />
              </button>
            </div>
          )}

          {/* Simplified 2-Mode Switcher: Workspace | Focus */}
          <div className="inline-flex h-8 items-center gap-0.5 rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setFocusMode(false);
                setViewLayout('cards');
              }}
              aria-pressed={!focusMode}
              title={isKa ? 'სამუშაო რეჟიმი' : 'Translation workspace'}
              className={`inline-flex h-6.5 items-center gap-1.5 rounded px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                !focusMode
                  ? 'border border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/14 text-[var(--qg-accent-soft)]'
                  : 'border border-transparent text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]'
              }`}
            >
              <LayoutGrid className="h-3 w-3" />
              <span>{isKa ? 'სამუშაო' : 'Workspace'}</span>
            </button>
            <button
              type="button"
              onClick={() => setFocusMode(true)}
              aria-pressed={focusMode}
              title={isKa ? 'ფოკუსის რეჟიმი' : 'Distraction-free focus mode'}
              className={`inline-flex h-6.5 items-center gap-1.5 rounded px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                focusMode
                  ? 'border border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/14 text-[var(--qg-accent-soft)]'
                  : 'border border-transparent text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]'
              }`}
            >
              <Maximize2 className="h-3 w-3" />
              <span>{isKa ? 'ფოკუსი' : 'Focus'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleApproveAll}
            disabled={approvableEntries.length === 0}
            className="inline-flex h-8 items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2.5 text-[11px] font-medium text-[var(--qg-text-secondary)] hover:border-[var(--qg-success)]/45 hover:text-[var(--qg-success)] disabled:opacity-35"
            title={isKa ? 'ყველა თარგმნილი სტრიქონის დამტკიცება' : 'Approve all translated strings in view'}
          >
            <CheckCheck className="h-3.5 w-3.5" />
            <span className="hidden lg:inline tabular-nums">
              {approvableEntries.length > 0 ? `(${approvableEntries.length})` : isKa ? 'დამტკიც.' : 'Approve'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setExpImpOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2.5 text-[11px] font-medium text-[var(--qg-text-secondary)] hover:border-[var(--qg-border-strong)] hover:text-[var(--qg-text)]"
            title={isKa ? 'ექსპორტი / იმპორტი' : 'Export / Import'}
          >
            <ArrowLeftRight className="h-3 w-3 text-[var(--qg-text-muted)]" />
            <span className="hidden xl:inline">Exp / Imp</span>
          </button>

          {!focusMode && (
            <button
              type="button"
              onClick={() => setLayoutPrefs((p) => ({ ...p, rightOpen: !p.rightOpen }))}
              title={isKa ? 'კონტექსტის და TM პანელი' : 'Toggle TM & context panel'}
              className={`h-8 w-8 inline-flex items-center justify-center rounded-md border transition-colors shrink-0 ${
                layoutPrefs.rightOpen
                  ? 'border-[var(--qg-accent)]/40 bg-[var(--qg-accent)]/12 text-[var(--qg-accent-soft)]'
                  : 'border-[var(--qg-border)] bg-[var(--qg-surface)] text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]'
              }`}
            >
              <PanelRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Sub-toolbar: Line Counter, Go to line, Active Chips, Mode & Sort */}
      <div className="qg-rail-surface flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--qg-border)] px-4 py-1.5 text-[11.5px]">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          {!focusMode && !layoutPrefs.leftOpen && (
            <button
              type="button"
              onClick={() => setLayoutPrefs((p) => ({ ...p, leftOpen: true }))}
              title={isKa ? 'ფილტრების პანელის ჩვენება' : 'Show filter sidebar'}
              className="rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] p-1 text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
            >
              <PanelLeft className="h-3.5 w-3.5" />
            </button>
          )}
          <span className="font-mono text-[11px] tabular-nums text-[var(--qg-text-secondary)]">
            {isKa ? 'სტრიქ.' : 'Line'}{' '}
            <strong className="font-semibold text-[var(--qg-text)]">
              {filteredEntries.length > 0 ? Math.max(1, activeIndex + 1) : 0}
            </strong>{' '}
            {isKa ? '/ ' : 'of '}
            {filteredEntries.length.toLocaleString()}
            <span className="mx-1.5 text-[var(--qg-text-muted)]">·</span>
            {isKa ? 'გვ.' : 'page'} {page} {isKa ? '/ ' : 'of '} {totalPages}
          </span>

          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              handleGoToLine();
            }}
            className="hidden items-center sm:flex"
          >
            <input
              type="number"
              min={1}
              max={Math.max(1, filteredEntries.length)}
              value={goToLineInput}
              onChange={(e) => setGoToLineInput(e.target.value)}
              placeholder={isKa ? 'ხაზზე გადასვლა ↵' : 'Go to line ↵'}
              className="h-6.5 w-28 rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2 text-[11px] text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:border-[var(--qg-accent)] focus:outline-none tabular-nums"
            />
          </form>

          {activeFileShort && (
            <button
              type="button"
              onClick={() => setFileFilter('all')}
              title={fileFilter}
              className="inline-flex items-center gap-1 rounded border border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/12 px-1.5 py-0.5 text-[10px] font-medium text-[var(--qg-accent-soft)] hover:bg-[var(--qg-accent)]/20"
            >
              <FileText className="h-2.5 w-2.5" />
              <span className="max-w-[140px] truncate">{activeFileShort}</span>
              <X className="h-2.5 w-2.5" />
            </button>
          )}

          {savedCheckpoint && !batchRunning && (
            <div className="flex items-center gap-1.5 rounded border border-[var(--qg-warning)]/40 bg-[var(--qg-warning)]/12 px-2 py-0.5 text-[10.5px] text-[var(--qg-warning)]">
              <span className="tabular-nums">
                {isKa ? `${savedCheckpoint.remainingIds.length} დარჩ.` : `${savedCheckpoint.remainingIds.length} pending`}
              </span>
              <button
                type="button"
                onClick={() => void handleStartBatch(savedCheckpoint.remainingIds)}
                className="font-semibold text-[var(--qg-accent-soft)] hover:underline"
              >
                {isKa ? 'გაგრძ.' : 'Resume'}
              </button>
              <button
                type="button"
                onClick={() => persistBatchCheckpoint(project.id, null)}
                className="text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
                aria-label="Discard checkpoint"
              >
                ×
              </button>
            </div>
          )}

          {failedBatchIds.length > 0 && !batchRunning && (
            <button
              type="button"
              onClick={() => void handleStartBatch(failedBatchIds)}
              className="rounded border border-[var(--qg-error)]/40 bg-[var(--qg-error)]/12 px-2 py-0.5 text-[10.5px] tabular-nums text-[var(--qg-error)] hover:bg-[var(--qg-error)]/20"
            >
              {isKa ? `გამეორება (${failedBatchIds.length})` : `Retry (${failedBatchIds.length})`}
            </button>
          )}

          {savedIndicator && (
            <span className="inline-flex items-center gap-1 text-[10.5px] text-[var(--qg-success)]">
              <Check className="h-3 w-3" />
              <span>{isKa ? 'შენახულია' : 'Saved'}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <select
            value={translationMode}
            onChange={(e) => setTranslationMode(e.target.value as TranslationMode)}
            className="h-6.5 rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2 text-[10.5px] text-[var(--qg-text-secondary)] focus:border-[var(--qg-accent)] focus:outline-none"
          >
            {(Object.keys(MODE_LABELS) as TranslationMode[]).map((m) => (
              <option key={m} value={m}>{MODE_LABELS[m][lang]}</option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="h-6.5 rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2 text-[10.5px] text-[var(--qg-text-secondary)] focus:border-[var(--qg-accent)] focus:outline-none"
          >
            <option value="key">{isKa ? 'სორტი: რიგი' : 'Sort: Order'}</option>
            <option value="status">{isKa ? 'სორტი: სტატუსი' : 'Sort: Untranslated first'}</option>
            <option value="source">{isKa ? 'სორტი: ტექსტი' : 'Sort: Source'}</option>
          </select>

          {filteredEntries.length > PAGE_SIZE && (
            <div className="flex items-center gap-0.5 pl-1">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] p-1 text-[var(--qg-text-secondary)] hover:bg-[var(--qg-hover)] disabled:opacity-35"
              >
                <ChevronLeft className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] p-1 text-[var(--qg-text-secondary)] hover:bg-[var(--qg-hover)] disabled:opacity-35"
              >
                <ChevronRight className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Live Real-Time Progress Bar (speed + ETA) */}
      {batchRunning && (() => {
        const progressPct = batchTotalCount > 0 ? Math.min(100, Math.round((batchDoneCount / batchTotalCount) * 100)) : 0;
        const elapsedSec = Math.max(0.25, batchElapsedMs / 1000);
        const liveRate = batchDoneCount > 0 ? batchDoneCount / elapsedSec : 0;
        const remaining = Math.max(0, batchTotalCount - batchDoneCount);
        const etaSeconds = liveRate > 0.05 ? remaining / liveRate : null;
        return (
          <div className="shrink-0 border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-4 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold tabular-nums text-[var(--qg-accent-soft)]">
                  {batchPaused
                    ? isKa ? 'დაპაუზებულია' : 'Paused'
                    : isKa ? 'ითარგმნება…' : 'Translating…'}{' '}
                  {batchDoneCount}/{batchTotalCount} ({progressPct}%)
                </span>
                <span className="font-mono tabular-nums text-[var(--qg-success)]">
                  {batchDoneCount > 0
                    ? `${liveRate.toFixed(1)} ${isKa ? 'სტრ./წმ' : 'str/s'}`
                    : isKa ? 'გაზომვა…' : 'Measuring…'}
                </span>
                <span className="font-mono tabular-nums text-[var(--qg-text-secondary)]">
                  ETA: {formatEta(etaSeconds, isKa)}
                </span>
                {batchDedupSaved > 0 && (
                  <span className="hidden tabular-nums text-[var(--qg-accent-soft)] sm:inline">
                    · {batchDedupSaved} {isKa ? 'დუბლიკატი მყისიერად' : 'dedup instant'}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {batchActiveModel && (
                  <span className="hidden font-mono text-[10px] text-[var(--qg-text-muted)] md:inline">
                    {batchActiveModel}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    batchPauseRef.current = !batchPauseRef.current;
                    setBatchPaused(batchPauseRef.current);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-[var(--qg-border)] bg-[var(--qg-elevated)] px-2 py-0.5 text-[10px] text-[var(--qg-text-secondary)] hover:bg-[var(--qg-hover)]"
                >
                  {batchPaused ? <Play className="h-2.5 w-2.5" /> : <Pause className="h-2.5 w-2.5" />}
                  <span>{batchPaused ? (isKa ? 'გაგრძელება' : 'Resume') : (isKa ? 'პაუზა' : 'Pause')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleCancelBatch}
                  className="inline-flex items-center gap-1 rounded border border-[var(--qg-error)]/40 bg-[var(--qg-error)]/10 px-2 py-0.5 text-[10px] text-[var(--qg-error)] hover:bg-[var(--qg-error)]/20"
                >
                  <Square className="h-2.5 w-2.5" />
                  <span>{isKa ? 'გაჩერება' : 'Stop'}</span>
                </button>
              </div>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--qg-secondary)]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  batchPaused ? 'bg-[var(--qg-warning)]' : 'qg-progress-bar'
                }`}
                style={{ width: `${Math.max(2, progressPct)}%` }}
              />
            </div>
          </div>
        );
      })()}

      {/* Main Content Area */}
      {focusMode && activeEntry ? (
        <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto bg-transparent p-6">
          <div className="w-full max-w-3xl space-y-5">
            <div className="flex items-center justify-between text-xs text-[var(--qg-text-muted)]">
              <span className="font-mono">
                {formatEditorHeaderLabel(activeEntry, activeIndex + 1)} · {activeIndex + 1} / {filteredEntries.length}
              </span>
              <span>{activeEntry.speaker ?? activeEntry.category}</span>
            </div>
            <div
              onContextMenu={(ev) =>
                setContextMenu(
                  buildContextMenuFromEvent(ev, {
                    entry: activeEntry,
                    readOnlyText: activeEntry.sourceText,
                  }),
                )
              }
              className="select-text rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] p-6 text-lg leading-relaxed text-[var(--qg-text)]"
            >
              {activeEntry.sourceText}
            </div>
            <textarea
              rows={5}
              value={activeEntry.translatedText}
              onChange={(e) => applyEditedText(activeEntry, e.target.value, 'manual')}
              onContextMenu={(ev) =>
                setContextMenu(
                  buildContextMenuFromEvent(ev, {
                    entry: activeEntry,
                    isTranslationField: true,
                    onApplyValue: (nextVal) => applyEditedText(activeEntry, nextVal, 'manual'),
                  }),
                )
              }
              placeholder={isKa ? 'ჩაწერე ქართული თარგმანი…' : 'Enter Georgian translation…'}
              className="qg-editor-focus w-full rounded-xl border border-[var(--qg-border-strong)] bg-[var(--qg-rail)] p-5 text-lg leading-relaxed text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)]"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => jumpRelative(-1)}
                  className="qg-btn-ghost rounded-lg px-4 py-2 text-xs font-medium"
                >
                  {isKa ? 'წინა' : 'Previous'}
                </button>
                <button
                  type="button"
                  onClick={() => jumpRelative(1)}
                  className="qg-btn-ghost rounded-lg px-4 py-2 text-xs font-medium"
                >
                  {isKa ? 'შემდეგი' : 'Next'}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleLocalAiTranslate()}
                  disabled={aiBusy || translationMode === 'manual'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--qg-accent)]/40 bg-[var(--qg-accent)]/12 px-4 py-2 text-xs font-medium text-[var(--qg-accent-soft)] hover:bg-[var(--qg-accent)]/20 disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{settings.aiProvider === 'gemini' ? `Gemini (${activeGeminiModel})` : isKa ? 'ლოკალური AI' : 'Local AI'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateEntry(activeEntry.id, { status: 'verified' }, true);
                    onSaveToTm(activeEntry);
                    jumpRelative(1);
                  }}
                  className="rounded-lg bg-[var(--qg-success)] px-5 py-2 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:brightness-105"
                >
                  {isKa ? 'დადასტურება და შემდეგი' : 'Approve & Next'}
                </button>
              </div>
            </div>
            {tmMatches.length > 0 && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--qg-accent)]/30 bg-[var(--qg-surface)] px-4 py-2.5 text-xs">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Database className="h-3.5 w-3.5 shrink-0 text-[var(--qg-accent)]" />
                  <span className="font-mono font-semibold text-[var(--qg-accent-soft)]">{tmMatches[0].similarityPct}%</span>
                  <span className="truncate text-[var(--qg-text-secondary)]">{tmMatches[0].entry.targetText}</span>
                </div>
                <button
                  type="button"
                  onClick={() => applyTmSuggestion(tmMatches[0], 'replace')}
                  className="shrink-0 rounded-md border border-[var(--qg-accent)]/40 bg-[var(--qg-accent)]/12 px-2.5 py-1 text-[11px] font-medium text-[var(--qg-accent-soft)] hover:bg-[var(--qg-accent)]/20"
                >
                  {isKa ? 'ჩასმა' : 'Apply'}
                </button>
              </div>
            )}
            {aiErrorMsg && <p className="text-xs text-[var(--qg-error)]">{aiErrorMsg}</p>}
            {aiStatusMsg && <p className="text-xs text-[var(--qg-success)]">{aiStatusMsg}</p>}
          </div>
        </div>
      ) : viewLayout !== 'cards' ? (
        <div className="flex min-h-0 flex-1 flex-col bg-[var(--qg-canvas)]">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-4 py-2 text-xs">
            <div className="flex items-center gap-2">
              <input
                ref={searchRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onContextMenu={(ev) => setContextMenu(buildContextMenuFromEvent(ev))}
                placeholder={isKa ? 'ძებნა…' : 'Search…'}
                className="w-56 rounded-md border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-1 text-xs text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:border-[var(--qg-accent)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowReplace((s) => !s)}
                className="rounded-md border border-[var(--qg-border)] bg-[var(--qg-elevated)] px-2 py-1 text-[11px] text-[var(--qg-text-secondary)] hover:bg-[var(--qg-hover)]"
              >
                <Replace className="h-3.5 w-3.5" />
              </button>
              {showReplace && (
                <>
                  <input
                    value={replaceQuery}
                    onChange={(e) => setReplaceQuery(e.target.value)}
                    onContextMenu={(ev) => setContextMenu(buildContextMenuFromEvent(ev))}
                    placeholder={isKa ? 'ჩანაცვლება…' : 'Replace with…'}
                    className="w-40 rounded-md border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-xs text-[var(--qg-text)]"
                  />
                  <button
                    type="button"
                    onClick={handleFindReplaceAll}
                    className="qg-btn-primary rounded-md px-2.5 py-1 text-[11px]"
                  >
                    {isKa ? 'ყველას ჩანაცვლება' : 'Replace All'}
                  </button>
                </>
              )}
            </div>
            <div className="flex items-center gap-2">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="rounded-md border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-[11px] text-[var(--qg-text-secondary)]"
              >
                <option value="key">{isKa ? 'სორტი: რიგი' : 'Sort: Order'}</option>
                <option value="status">{isKa ? 'სორტი: სტატუსი' : 'Sort: Status'}</option>
                <option value="source">{isKa ? 'სორტი: ტექსტი' : 'Sort: Source'}</option>
              </select>
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded-md border border-[var(--qg-border)] bg-[var(--qg-elevated)] p-1 text-[var(--qg-text-secondary)] disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="font-mono text-[11px] tabular-nums text-[var(--qg-text-muted)]">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-md border border-[var(--qg-border)] bg-[var(--qg-elevated)] p-1 text-[var(--qg-text-secondary)] disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-[var(--qg-border)] bg-[var(--qg-surface)] text-[10px] font-semibold uppercase tracking-wide text-[var(--qg-text-muted)]">
                <tr>
                  <th className="w-9 px-3 py-2">
                    <input
                      type="checkbox"
                      checked={pagedEntries.length > 0 && pagedEntries.every((e) => checkedIds.has(e.id))}
                      onChange={(e) => {
                        setCheckedIds((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) pagedEntries.forEach((row) => next.add(row.id));
                          else pagedEntries.forEach((row) => next.delete(row.id));
                          return next;
                        });
                      }}
                      className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                    />
                  </th>
                  <th className="w-24 px-3 py-2">#</th>
                  <th className="w-28 px-3 py-2">{isKa ? 'მოსაუბრე' : 'Speaker'}</th>
                  <th className="w-24 px-3 py-2">{isKa ? 'ტიპი' : 'Category'}</th>
                  <th className="px-3 py-2">{isKa ? 'ორიგინალი' : 'Original'}</th>
                  <th className="px-3 py-2">{isKa ? 'ქართული თარგმანი' : 'Georgian'}</th>
                  <th className="w-32 px-3 py-2">{isKa ? 'სტატუსი' : 'Status'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--qg-border)]/70">
                {pagedEntries.map((entry, idx) => {
                  const st = statusStyle(entry);
                  const rowNum = (page - 1) * PAGE_SIZE + idx + 1;
                  return (
                    <tr key={entry.id} className="align-top transition-colors hover:bg-[var(--qg-surface)]/80">
                      <td className="qg-density-row px-3 py-2">
                        <input
                          type="checkbox"
                          checked={checkedIds.has(entry.id)}
                          onChange={() => toggleChecked(entry.id)}
                          className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                        />
                      </td>
                      <td className="qg-density-row px-3 py-2 font-mono text-[11px] text-[var(--qg-text-muted)]">
                        {isOpaqueHashKey(entry.sourceKey) ? `#${rowNum}` : entry.sourceKey}
                      </td>
                      <td className="qg-density-row px-3 py-2 text-[11px] text-[var(--qg-text-secondary)]">
                        {entry.speaker ?? '—'}
                      </td>
                      <td className="qg-density-row px-3 py-2 text-[11px] capitalize text-[var(--qg-text-muted)]">
                        {entry.category}
                      </td>
                      <td
                        onContextMenu={(ev) =>
                          setContextMenu(
                            buildContextMenuFromEvent(ev, {
                              entry,
                              readOnlyText: entry.sourceText,
                            }),
                          )
                        }
                        className="qg-density-row select-text whitespace-pre-wrap px-3 py-2 text-[var(--qg-text-secondary)]"
                      >
                        {entry.sourceText}
                      </td>
                      <td className="qg-density-row px-3 py-2">
                        <textarea
                          rows={2}
                          value={entry.translatedText}
                          onChange={(e) => applyEditedText(entry, e.target.value, 'manual')}
                          onContextMenu={(ev) =>
                            setContextMenu(
                              buildContextMenuFromEvent(ev, {
                                entry,
                                isTranslationField: true,
                                onApplyValue: (nextVal) => applyEditedText(entry, nextVal, 'manual'),
                              }),
                            )
                          }
                          className="qg-editor-focus w-full rounded-md border border-[var(--qg-border)] bg-[var(--qg-rail)] px-2 py-1 text-xs text-[var(--qg-text)]"
                        />
                      </td>
                      <td className="qg-density-row px-3 py-2 text-[11px]">
                        <span className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${st.cls}`}>
                          {st.icon ?? <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />}
                          <span>{st.label}</span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* THREE-AREA STUDIO WORKBENCH */
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* AREA 1: Collapsible & Resizable File Tree + Status Filters */}
          {layoutPrefs.leftOpen && (
            <>
              <aside
                style={{ width: layoutPrefs.leftWidth }}
                className="hidden min-h-0 shrink-0 flex-col overflow-hidden border-r border-[var(--qg-border)] bg-[var(--qg-rail)] lg:flex"
              >
                <div className="flex-1 overflow-y-auto p-3 space-y-4">
                  {/* Search & Find/Replace */}
                  <div className="space-y-1.5">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--qg-text-muted)]" />
                      <input
                        ref={searchRef}
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        onContextMenu={(ev) => setContextMenu(buildContextMenuFromEvent(ev))}
                        placeholder={isKa ? 'ძებნა (Ctrl+F)' : 'Search strings…'}
                        className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] py-1.5 pl-8 pr-2.5 text-xs text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:border-[var(--qg-accent)] focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowReplace((s) => !s)}
                      className="flex items-center gap-1.5 text-[11px] text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
                    >
                      <Replace className="h-3 w-3" />
                      <span>{isKa ? 'ჩანაცვლება' : 'Find & Replace'}</span>
                    </button>
                    {showReplace && (
                      <div className="space-y-1.5 pt-1">
                        <input
                          value={replaceQuery}
                          onChange={(e) => setReplaceQuery(e.target.value)}
                          onContextMenu={(ev) => setContextMenu(buildContextMenuFromEvent(ev))}
                          placeholder={isKa ? 'რით ჩანაცვლდეს' : 'Replace with'}
                          className="w-full rounded-md border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-[11px] text-[var(--qg-text)]"
                        />
                        <button
                          type="button"
                          onClick={handleFindReplaceAll}
                          className="w-full rounded-md border border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/12 py-1 text-[11px] font-medium text-[var(--qg-accent-soft)] hover:bg-[var(--qg-accent)]/20"
                        >
                          {isKa ? 'ყველას ჩანაცვლება' : 'Replace All'}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Hierarchical Project File Tree */}
                  <div className="space-y-1.5 border-t border-[var(--qg-border)] pt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
                        {isKa ? 'ფაილები' : 'Files'}
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-[var(--qg-text-muted)]">
                        {fileTree.reduce((sum, f) => sum + f.files.length, 0)}
                      </span>
                    </div>
                    {fileTree.length > 2 && (
                      <input
                        value={fileSearch}
                        onChange={(e) => setFileSearch(e.target.value)}
                        placeholder={isKa ? 'ფაილის ფილტრი…' : 'Filter files…'}
                        className="w-full rounded-md border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-[10px] text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:border-[var(--qg-accent)] focus:outline-none"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => setFileFilter('all')}
                      className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[11px] transition-colors ${
                        fileFilter === 'all'
                          ? 'qg-nav-active font-medium'
                          : 'text-[var(--qg-text-secondary)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--qg-accent)]" />
                        <span>{isKa ? 'ყველა ფაილი' : 'All Files'}</span>
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-[var(--qg-text-muted)]">
                        {entries.length}
                      </span>
                    </button>

                    <div className="space-y-0.5 max-h-56 overflow-y-auto pr-0.5">
                      {filteredFileTree.map((folder) => {
                        const isOpen = expandedDirs.has(folder.dir) || Boolean(fileSearch.trim());
                        return (
                          <div key={folder.dir} className="space-y-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setExpandedDirs((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(folder.dir)) next.delete(folder.dir);
                                  else next.add(folder.dir);
                                  return next;
                                });
                              }}
                              title={folder.dir}
                              className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-[10px] text-[var(--qg-text-muted)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]"
                            >
                              <span className="flex min-w-0 items-center gap-1">
                                {isOpen ? (
                                  <ChevronDown className="h-3 w-3 shrink-0" />
                                ) : (
                                  <ChevronRight className="h-3 w-3 shrink-0" />
                                )}
                                <Folder className="h-3 w-3 shrink-0 text-[var(--qg-accent)]/80" />
                                <span className="truncate font-medium">{folder.label}</span>
                              </span>
                              <span className="ml-1 shrink-0 font-mono tabular-nums">{folder.pct}%</span>
                            </button>
                            {isOpen && (
                              <div className="ml-3 space-y-0.5 border-l border-[var(--qg-border)] pl-1.5">
                                {folder.files.map((file) => {
                                  const isSelected = fileFilter === file.path;
                                  return (
                                    <button
                                      key={file.path}
                                      type="button"
                                      onClick={() => setFileFilter(isSelected ? 'all' : file.path)}
                                      title={file.path}
                                      className={`w-full rounded-md px-2 py-1 text-left transition-colors ${
                                        isSelected
                                          ? 'qg-row-selected text-[var(--qg-text)]'
                                          : 'text-[var(--qg-text-secondary)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-1 text-[10px]">
                                        <span className="flex min-w-0 items-center gap-1.5">
                                          <FileText className="h-3 w-3 shrink-0 text-[var(--qg-text-muted)]" />
                                          <span className="truncate">{file.name}</span>
                                        </span>
                                        <span className="shrink-0 font-mono tabular-nums text-[var(--qg-text-muted)]">
                                          {file.translated}/{file.total}
                                        </span>
                                      </div>
                                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-[var(--qg-secondary)]">
                                        <div
                                          className="h-full rounded-full bg-[var(--qg-accent)] transition-all"
                                          style={{ width: `${file.pct}%` }}
                                        />
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Status Filter */}
                  <div className="space-y-1 border-t border-[var(--qg-border)] pt-3">
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
                      {isKa ? 'ჩვენება' : 'Show'}
                    </div>
                    {(
                      [
                        { id: 'all', label: isKa ? 'ყველა' : 'All', count: entries.length, dot: 'bg-[var(--qg-accent)]' },
                        { id: 'untranslated', label: isKa ? 'დასათარგმნი' : 'To do', count: untranslatedCount, dot: 'bg-[var(--qg-text-muted)]/60' },
                        { id: 'translated', label: isKa ? 'ნათარგმნი' : 'Translated', count: entries.filter((e) => e.status === 'translated').length, dot: 'bg-[var(--qg-accent)]' },
                        { id: 'verified', label: isKa ? 'დამტკიცებული' : 'Approved', count: entries.filter((e) => e.status === 'verified').length, dot: 'bg-[var(--qg-success)]' },
                        { id: 'ai_draft', label: isKa ? 'AI ნათარგმნი' : 'AI Translated', count: aiDraftCount, dot: 'bg-[var(--qg-accent-soft)]' },
                        { id: 'needs_review', label: isKa ? 'გადასახ.' : 'Needs Review', count: entries.filter((e) => e.status === 'needs_review').length, dot: 'bg-[var(--qg-warning)]' },
                        { id: 'review', label: isKa ? 'შეთავაზებით' : 'AI Suggestions', count: entries.filter((e) => e.reviewSuggestion?.hasIssue).length, dot: 'bg-[var(--qg-accent-soft)]' },
                        { id: 'errors', label: isKa ? 'შეცდომები' : 'Token Errors', count: errorCount, dot: 'bg-[var(--qg-error)]' },
                        { id: 'variables', label: isKa ? 'ცვლადები' : 'With Variables', count: entries.filter((e) => extractProtectedTokens(e.sourceText).length > 0).length, dot: 'bg-[var(--qg-warning)]' },
                        { id: 'bookmarked', label: isKa ? 'ჩანიშნული' : 'Bookmarked', count: entries.filter((e) => e.bookmarked).length, dot: 'bg-[var(--qg-warning)]' },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setStatusFilter(item.id)}
                        className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[11.5px] transition-colors ${
                          statusFilter === item.id
                            ? 'qg-nav-active font-medium'
                            : 'text-[var(--qg-text-secondary)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${item.dot}`} />
                          <span className="truncate">{item.label}</span>
                        </span>
                        <span className="font-mono text-[10.5px] tabular-nums text-[var(--qg-text-muted)]">
                          {item.count.toLocaleString()}
                        </span>
                      </button>
                    ))}
                  </div>

                  {/* Category Filter */}
                  <div className="space-y-1 border-t border-[var(--qg-border)] pt-3">
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
                      {isKa ? 'კატეგორია' : 'Category'}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {['all', 'ui', 'dialogue', 'subtitle', 'quest', 'item', 'tutorial', 'system'].map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setCategoryFilter(cat)}
                          className={`rounded border px-2 py-0.5 text-[10px] capitalize transition-colors ${
                            categoryFilter === cat
                              ? 'border-[var(--qg-accent)]/45 bg-[var(--qg-accent)]/15 font-medium text-[var(--qg-accent-soft)]'
                              : 'border-[var(--qg-border)] bg-[var(--qg-canvas)] text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]'
                          }`}
                        >
                          {cat === 'all' ? (isKa ? 'ყველა' : 'All') : cat}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setLayoutPrefs((p) => ({ ...p, leftOpen: false }))}
                  className="flex shrink-0 items-center gap-1.5 border-t border-[var(--qg-border)] px-3 py-2 text-[11px] text-[var(--qg-text-muted)] transition-colors hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]"
                >
                  <PanelLeftClose className="h-3.5 w-3.5" />
                  <span>{isKa ? 'პანელის დამალვა' : 'Hide sidebar'}</span>
                </button>
              </aside>
              <div
                onPointerDown={(ev) => startPanelResize('left', ev)}
                title={isKa ? 'გაათრიე ზომის შესაცვლელად' : 'Drag to resize'}
                className="hidden w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[var(--qg-accent)]/50 lg:block"
              />
            </>
          )}

          {/* AREA 2: Center Translation Workbench (Cards Feed) */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent">
            {viewLayout === 'cards' ? (
              <div className="relative flex min-h-0 flex-1 flex-col">
                <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
                  {/* Inline status/error banners */}
                  {(aiErrorMsg || aiStatusMsg) && (
                    <div
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11.5px] ${
                        aiErrorMsg
                          ? 'border-[var(--qg-error)]/40 bg-[var(--qg-error)]/10 text-[var(--qg-error)]'
                          : 'border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/10 text-[var(--qg-accent-soft)]'
                      }`}
                    >
                      <span className="truncate">{aiErrorMsg ?? aiStatusMsg}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setAiErrorMsg(null);
                          setAiStatusMsg(null);
                        }}
                        className="shrink-0 opacity-75 hover:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {visibleEntries.length === 0 ? (
                    <div className="flex h-64 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--qg-border)] p-8 text-center text-xs text-[var(--qg-text-muted)]">
                      <span>
                        {entries.length === 0
                          ? isKa
                            ? 'ამ პროექტში ტექსტური სტრიქონები არ მოიძებნა.'
                            : 'No strings extracted in this project yet.'
                          : isKa
                            ? 'შესაბამისი სტრიქონი ვერ მოიძებნა.'
                            : 'No matching strings for the active filter.'}
                      </span>
                      {(fileFilter !== 'all' || statusFilter !== 'all' || categoryFilter !== 'all' || searchQuery.trim()) && (
                        <button
                          type="button"
                          onClick={() => {
                            setFileFilter('all');
                            setStatusFilter('all');
                            setCategoryFilter('all');
                            setSearchQuery('');
                          }}
                          className="rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] px-3 py-1 text-[11px] font-medium text-[var(--qg-accent-soft)] hover:bg-[var(--qg-hover)]"
                        >
                          {isKa ? 'ფილტრის გასუფთავება' : 'Reset filters'}
                        </button>
                      )}
                    </div>
                  ) : (
                    visibleEntries.map((entry, idx) => {
                      const prevEntry = idx > 0 ? visibleEntries[idx - 1] : null;
                      const showCategoryDivider = !prevEntry || prevEntry.category !== entry.category;
                      const catGroupCount = showCategoryDivider
                        ? filteredEntries.filter((e) => e.category === entry.category).length
                        : 0;
                      const rowNum = idx + 1;
                      const isSel = activeEntry?.id === entry.id;
                      const st = statusStyle(entry);
                      const tokens = extractProtectedTokens(entry.sourceText);
                      const hasErr = entry.validationWarnings.some((w) => w.severity === 'error');
                      const hasWarn = entry.validationWarnings.length > 0;
                      const isDone = entry.status === 'verified' || entry.status === 'translated';
                      const keyDisplay = formatEntryDisplayLabel(entry, rowNum);
                      return (
                        <React.Fragment key={entry.id}>
                          {showCategoryDivider && (
                            <div className="flex items-center gap-2.5 pt-1.5 pb-0.5">
                              <span className="h-1.5 w-1.5 rounded-full bg-[var(--qg-accent)]" />
                              <span className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[var(--qg-text-secondary)]">
                                {entry.category}
                              </span>
                              <div className="h-px flex-1 bg-[var(--qg-border)]" />
                              <span className="font-mono text-[10.5px] tabular-nums text-[var(--qg-text-muted)]">
                                {catGroupCount}
                              </span>
                            </div>
                          )}
                          <article
                            onClick={() => setSelectedId(entry.id)}
                            className={`overflow-hidden rounded-lg border transition-colors ${
                              isSel
                                ? 'border-[var(--qg-accent)]/55 bg-[var(--qg-surface)] shadow-[0_0_0_1px_rgba(var(--qg-accent-rgb),0.14)]'
                                : 'border-[var(--qg-border)] bg-[var(--qg-surface)]/80 hover:border-[var(--qg-border-strong)]'
                            }`}
                          >
                            {/* Card Top Meta Row */}
                            <div className="flex items-center justify-between gap-2 border-b border-[var(--qg-border)]/70 px-3.5 py-2">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <input
                                  type="checkbox"
                                  checked={checkedIds.has(entry.id)}
                                  onClick={(ev) => ev.stopPropagation()}
                                  onChange={() => toggleChecked(entry.id)}
                                  className="h-3.5 w-3.5 shrink-0 accent-[var(--qg-accent)]"
                                  aria-label={`Select line ${rowNum}`}
                                />
                                <span className="font-mono text-[11px] tabular-nums text-[var(--qg-text-muted)]">
                                  #{rowNum}
                                </span>
                                <span
                                  className={`inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                                    hasErr
                                      ? 'bg-[var(--qg-error)]/14 text-[var(--qg-error)]'
                                      : isDone
                                        ? 'bg-[var(--qg-success)]/14 text-[var(--qg-success)]'
                                        : entry.status === 'ai_draft'
                                          ? 'bg-[var(--qg-accent)]/14 text-[var(--qg-accent-soft)]'
                                          : entry.status === 'needs_review'
                                            ? 'bg-[var(--qg-warning)]/14 text-[var(--qg-warning)]'
                                            : 'bg-[var(--qg-secondary)] text-[var(--qg-text-muted)]'
                                  }`}
                                >
                                  <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
                                  <span>{st.label}</span>
                                </span>
                                <span
                                  title={entry.sourceKey}
                                  className="truncate font-mono text-[10.5px] text-[var(--qg-text-muted)]"
                                >
                                  {keyDisplay}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <span className="mr-1.5 hidden text-[10.5px] text-[var(--qg-text-muted)] sm:inline">
                                  {entry.speaker ?? entry.category}
                                </span>
                                <button
                                  type="button"
                                  disabled={aiBusy || translationMode === 'manual'}
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    void handleLocalAiTranslate(undefined, entry);
                                  }}
                                  title={isKa ? 'AI-ით თარგმნა' : 'Translate this line with AI'}
                                  className="rounded p-1 text-[var(--qg-text-muted)] transition-colors hover:bg-[var(--qg-accent)]/14 hover:text-[var(--qg-accent-soft)] disabled:opacity-35"
                                >
                                  <Sparkles className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    onUpdateEntry(entry.id, { bookmarked: !entry.bookmarked });
                                  }}
                                  title={isKa ? 'ჩანიშვნა' : 'Bookmark'}
                                  className={`rounded p-1 transition-colors hover:bg-[var(--qg-hover)] ${
                                    entry.bookmarked ? 'text-[var(--qg-warning)]' : 'text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]'
                                  }`}
                                >
                                  <Bookmark className="h-3.5 w-3.5" fill={entry.bookmarked ? 'currentColor' : 'none'} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    onUpdateEntry(entry.id, { status: 'verified' }, true);
                                    onSaveToTm(entry);
                                    setSavedIndicator(true);
                                    window.setTimeout(() => setSavedIndicator(false), 900);
                                  }}
                                  title={isKa ? 'დამტკიცება' : 'Approve & save to TM'}
                                  className={`rounded p-1 transition-colors hover:bg-[var(--qg-success)]/15 ${
                                    entry.status === 'verified'
                                      ? 'text-[var(--qg-success)]'
                                      : 'text-[var(--qg-text-muted)] hover:text-[var(--qg-success)]'
                                  }`}
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>

                            {/* Side-by-Side Source & Georgian Editor */}
                            <div className="grid grid-cols-1 divide-y divide-[var(--qg-border)]/70 md:grid-cols-2 md:divide-x md:divide-y-0">
                              <div
                                onContextMenu={(ev) =>
                                  setContextMenu(
                                    buildContextMenuFromEvent(ev, {
                                      entry,
                                      readOnlyText: entry.sourceText,
                                    }),
                                  )
                                }
                                className="px-4 py-3"
                              >
                                <div className="mb-1.5 text-[9.5px] font-semibold uppercase tracking-[0.08em] text-[var(--qg-text-muted)]">
                                  {isKa ? 'ორიგინალი (ENG)' : 'English'}
                                </div>
                                <p
                                  style={{ fontSize: `${Math.max(12.5, Math.min(16, editorFontSize - 0.5))}px` }}
                                  className="select-text whitespace-pre-wrap break-words leading-[1.6] text-[var(--qg-text)]/92"
                                >
                                  {entry.sourceText}
                                </p>
                              </div>
                              <div className="px-4 py-3 bg-[var(--qg-canvas)]/35">
                                <div className="mb-1.5 flex items-center gap-1.5 text-[9.5px] font-semibold uppercase tracking-[0.08em] text-[var(--qg-accent-soft)]">
                                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--qg-accent)]" />
                                  <span>{isKa ? 'ქართული' : 'Georgian'}</span>
                                </div>
                                <textarea
                                  ref={isSel ? targetTextareaRef : undefined}
                                  rows={Math.max(2, Math.min(6, Math.ceil((entry.translatedText || entry.sourceText).length / 68)))}
                                  value={entry.translatedText}
                                  onFocus={() => setSelectedId(entry.id)}
                                  onChange={(e) => applyEditedText(entry, e.target.value, 'manual')}
                                  onContextMenu={(ev) =>
                                    setContextMenu(
                                      buildContextMenuFromEvent(ev, {
                                        entry,
                                        isTranslationField: true,
                                        onApplyValue: (nextVal) => applyEditedText(entry, nextVal, 'manual'),
                                      }),
                                    )
                                  }
                                  placeholder={isKa ? 'ჩაწერე ქართული თარგმანი…' : 'Write Georgian translation…'}
                                  style={{ fontSize: `${Math.max(13, Math.min(17, editorFontSize))}px` }}
                                  className="w-full resize-none rounded border border-transparent bg-transparent p-0 leading-[1.65] text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)]/60 focus:border-[var(--qg-accent)]/35 focus:bg-[var(--qg-rail)]/70 focus:px-2 focus:py-1 focus:outline-none"
                                />
                              </div>
                            </div>

                            {/* Card Footer Metadata */}
                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--qg-border)]/60 bg-[var(--qg-rail)]/45 px-3.5 py-1.5 text-[10.5px]">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex items-center gap-1 rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2 py-0.5 text-[9.5px] font-medium uppercase tracking-wide text-[var(--qg-text-secondary)]">
                                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--qg-accent)]" />
                                  {entry.category}
                                </span>
                                {tokens.slice(0, 4).map((tok) => (
                                  <button
                                    key={tok}
                                    type="button"
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      setSelectedId(entry.id);
                                      insertTokenOrTerm(tok);
                                    }}
                                    className="rounded border border-[var(--qg-warning)]/35 bg-[var(--qg-warning)]/10 px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--qg-warning)] hover:bg-[var(--qg-warning)]/20"
                                    title={isKa ? 'ჩასვი ტოკენი თარგმანში' : 'Insert variable into translation'}
                                  >
                                    {tok}
                                  </button>
                                ))}
                                {hasWarn && (
                                  <span className={`inline-flex items-center gap-1 font-medium ${hasErr ? 'text-[var(--qg-error)]' : 'text-[var(--qg-warning)]'}`}>
                                    <AlertTriangle className="h-3 w-3" />
                                    <span>{isKa ? entry.validationWarnings[0]?.messageKa : entry.validationWarnings[0]?.messageEn}</span>
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 font-mono text-[10px] tabular-nums text-[var(--qg-text-muted)]">
                                {entry.translatedText.trim() && (
                                  <span className="text-[var(--qg-success)]">
                                    ✓ {isKa ? 'შენახ.' : 'Saved'}
                                  </span>
                                )}
                                <span>
                                  {entry.translatedText.length} / {entry.sourceText.length} {isKa ? 'სიმბ.' : 'chars'}
                                </span>
                              </div>
                            </div>
                          </article>
                        </React.Fragment>
                      );
                    })
                  )}
                  {filteredEntries.length > 0 && (
                    <div ref={loadMoreSentinelRef} className="flex flex-col items-center justify-center gap-2 py-4 text-[11px] text-[var(--qg-text-muted)]">
                      <span className="font-mono tabular-nums">
                        {hasMoreVisible
                          ? isKa
                            ? `ნაჩვენებია ${visibleEntries.length.toLocaleString()} / ${filteredEntries.length.toLocaleString()} სტრიქონი`
                            : `Showing ${visibleEntries.length.toLocaleString()} of ${filteredEntries.length.toLocaleString()} entries`
                          : isKa
                            ? `ყველა ${filteredEntries.length.toLocaleString()} სტრიქონი ჩატვირთულია`
                            : `Showing ${filteredEntries.length.toLocaleString()} of ${filteredEntries.length.toLocaleString()} · All entries loaded`}
                      </span>
                      {hasMoreVisible && (
                        <button
                          type="button"
                          onClick={() => setVisibleCount((prev) => Math.min(filteredEntries.length, prev + PAGE_SIZE))}
                          className="rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] px-3 py-1 text-[11px] font-medium text-[var(--qg-accent-soft)] transition-colors hover:border-[var(--qg-border-strong)] hover:bg-[var(--qg-hover)]"
                        >
                          {isKa
                            ? `კიდევ ${Math.min(PAGE_SIZE, filteredEntries.length - visibleEntries.length)} სტრიქონის ჩატვირთვა`
                            : `Load ${Math.min(PAGE_SIZE, filteredEntries.length - visibleEntries.length)} more`}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Floating Back to Line 1 pill when scrolled deep */}
                {(activeIndex > 4 || visibleCount > PAGE_SIZE) && filteredEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setPage(1);
                      setSelectedId(filteredEntries[0].id);
                      const scrollContainer = loadMoreSentinelRef.current?.parentElement;
                      scrollContainer?.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="absolute bottom-4 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 rounded-full bg-[var(--qg-accent)] px-3.5 py-1.5 text-[11.5px] font-semibold text-[var(--qg-accent-contrast)] shadow-lg transition-transform hover:scale-[1.02]"
                  >
                    <span>↵ {isKa ? 'პირველ ხაზზე დაბრუნება' : 'Back to line 1'}</span>
                  </button>
                )}
              </div>
            ) : (
              <>
            {/* Compact Table Header + Quick Filter Bar */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--qg-border)] bg-[var(--qg-rail)]/80 px-3 py-1.5 text-[11px]">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[var(--qg-text-muted)]">
                <span className="font-mono tabular-nums text-[var(--qg-text-secondary)]">
                  {filteredEntries.length}
                </span>
                <span>{isKa ? 'სტრიქონი' : 'strings'}</span>
                <div className="hidden items-center gap-1 border-l border-[var(--qg-border)] pl-2 sm:flex">
                  {(
                    [
                      { id: 'all', label: isKa ? 'ყველა' : 'All' },
                      { id: 'untranslated', label: isKa ? 'უთარგმნ.' : 'Untranslated' },
                      { id: 'needs_review', label: isKa ? 'გადასახ.' : 'Review' },
                      { id: 'errors', label: isKa ? 'შეცდ.' : 'Errors' },
                      { id: 'bookmarked', label: isKa ? 'ჩანიშნ.' : 'Saved' },
                    ] as const
                  ).map((qf) => (
                    <button
                      key={qf.id}
                      type="button"
                      onClick={() => setStatusFilter(qf.id)}
                      className={`rounded px-1.5 py-0.5 text-[10px] transition-colors ${
                        statusFilter === qf.id
                          ? 'bg-[var(--qg-accent)]/20 font-semibold text-[var(--qg-accent-soft)]'
                          : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]'
                      }`}
                    >
                      {qf.label}
                    </button>
                  ))}
                  {(fileFilter !== 'all' || statusFilter !== 'all' || categoryFilter !== 'all' || searchQuery.trim()) && (
                    <button
                      type="button"
                      onClick={() => {
                        setFileFilter('all');
                        setStatusFilter('all');
                        setCategoryFilter('all');
                        setSearchQuery('');
                      }}
                      className="rounded px-1.5 py-0.5 text-[10px] text-[var(--qg-warning)] hover:bg-[var(--qg-warning)]/10"
                    >
                      {isKa ? 'გასუფთ.' : 'Reset'}
                    </button>
                  )}
                </div>
                {checkedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setCheckedIds(new Set())}
                    className="rounded border border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/12 px-1.5 py-0.5 text-[10px] text-[var(--qg-accent-soft)]"
                  >
                    {checkedIds.size} {isKa ? 'მონიშნ.' : 'selected'} ×
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {onOpenTestBuild && (
                  <button
                    type="button"
                    onClick={onOpenTestBuild}
                    className="hidden rounded border border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/10 px-1.5 py-0.5 text-[10px] font-medium text-[var(--qg-accent-soft)] hover:bg-[var(--qg-accent)]/20 md:inline-flex"
                  >
                    {isKa ? 'ტესტ ბილდი' : 'Test Build'}
                  </button>
                )}
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                  className="rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-1.5 py-0.5 text-[10px] text-[var(--qg-text-secondary)]"
                >
                  <option value="key">{isKa ? 'რიგი' : 'Order'}</option>
                  <option value="status">{isKa ? 'სტატუსი' : 'Status'}</option>
                  <option value="source">{isKa ? 'ტექსტი' : 'Source'}</option>
                </select>
                {filteredEntries.length > PAGE_SIZE && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => p - 1)}
                      className="rounded border border-[var(--qg-border)] bg-[var(--qg-elevated)] p-0.5 text-[var(--qg-text-secondary)] disabled:opacity-35"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <span className="font-mono text-[10px] tabular-nums text-[var(--qg-text-muted)]">
                      {page}/{totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => p + 1)}
                      className="rounded border border-[var(--qg-border)] bg-[var(--qg-elevated)] p-0.5 text-[var(--qg-text-secondary)] disabled:opacity-35"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Compact Entry Table */}
            <div className="min-h-[120px] flex-1 overflow-auto">
              {pagedEntries.length === 0 ? (
                <div className="flex h-full items-center justify-center p-8 text-center text-xs text-[var(--qg-text-muted)]">
                  {entries.length === 0
                    ? isKa
                      ? 'ამ პროექტში ტექსტური სტრიქონები არ მოიძებნა.'
                      : 'No strings extracted in this project yet.'
                    : isKa
                      ? 'შესაბამისი სტრიქონი ვერ მოიძებნა.'
                      : 'No matching strings for the active filter.'}
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-[var(--qg-border)] bg-[var(--qg-surface)] text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
                    <tr>
                      <th className="w-8 px-2.5 py-1.5">
                        <input
                          type="checkbox"
                          checked={pagedEntries.length > 0 && pagedEntries.every((e) => checkedIds.has(e.id))}
                          onChange={(e) => {
                            setCheckedIds((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) pagedEntries.forEach((row) => next.add(row.id));
                              else pagedEntries.forEach((row) => next.delete(row.id));
                              return next;
                            });
                          }}
                          className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                        />
                      </th>
                      <th className="w-24 px-2 py-1.5">{isKa ? 'წყარო' : 'Key'}</th>
                      <th className="px-2 py-1.5">{isKa ? 'ორიგინალი' : 'Source Text'}</th>
                      <th className="px-2 py-1.5">{isKa ? 'ქართული' : 'Georgian Translation'}</th>
                      <th className="w-28 px-2.5 py-1.5 text-right">{isKa ? 'სტატუსი' : 'Status'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--qg-border)]/55">
                    {pagedEntries.map((entry, idx) => {
                      const isSel = activeEntry?.id === entry.id;
                      const st = statusStyle(entry);
                      const rowNum = (page - 1) * PAGE_SIZE + idx + 1;
                      return (
                        <tr
                          key={entry.id}
                          onClick={() => setSelectedId(entry.id)}
                          onDoubleClick={() => {
                            setSelectedId(entry.id);
                            setLayoutPrefs((p) => (p.editorOpen ? p : { ...p, editorOpen: true }));
                          }}
                          className={`cursor-pointer transition-colors ${
                            isSel ? 'qg-row-selected' : 'hover:bg-[var(--qg-surface)]/75'
                          }`}
                        >
                          <td className="qg-density-row px-2.5 py-2 align-middle">
                            <input
                              type="checkbox"
                              checked={checkedIds.has(entry.id)}
                              onClick={(ev) => ev.stopPropagation()}
                              onChange={() => toggleChecked(entry.id)}
                              className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                            />
                          </td>
                          <td className="qg-density-row max-w-[110px] truncate px-2 py-2 align-middle font-mono text-[10px] text-[var(--qg-text-muted)]">
                            {formatEntryDisplayLabel(entry, rowNum)}
                          </td>
                          <td
                            onContextMenu={(ev) =>
                              setContextMenu(
                                buildContextMenuFromEvent(ev, {
                                  entry,
                                  readOnlyText: entry.sourceText,
                                }),
                              )
                            }
                            className="qg-density-row max-w-[300px] px-2 py-2 align-middle text-[var(--qg-text-secondary)]"
                          >
                            <div className="line-clamp-2 leading-snug">{entry.sourceText}</div>
                          </td>
                          <td
                            onContextMenu={(ev) =>
                              setContextMenu(
                                buildContextMenuFromEvent(ev, {
                                  entry,
                                  readOnlyText: entry.translatedText,
                                }),
                              )
                            }
                            className="qg-density-row max-w-[320px] px-2 py-2 align-middle"
                          >
                            {entry.translatedText ? (
                              <div className="line-clamp-2 leading-snug text-[var(--qg-text)]">
                                {entry.translatedText}
                              </div>
                            ) : (
                              <span className="italic text-[11px] text-[var(--qg-text-muted)]/70">
                                {isKa ? 'უთარგმნელი' : 'Empty'}
                              </span>
                            )}
                          </td>
                          <td className="qg-density-row px-2.5 py-2 text-right align-middle">
                            <span className={`inline-flex items-center justify-end gap-1.5 whitespace-nowrap text-[11px] font-medium ${st.cls}`}>
                              {st.icon ?? <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />}
                              <span>{st.label}</span>
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Side-by-Side Source & Georgian Translation Editors (Resizable & Collapsible) */}
            {activeEntry && !layoutPrefs.editorOpen && (
              <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--qg-border-strong)] bg-[var(--qg-surface)] px-3.5 py-1.5 text-[11px]">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span className="shrink-0 font-mono font-medium text-[var(--qg-accent-soft)]">
                    {formatEditorHeaderLabel(activeEntry, Math.max(1, activeIndex + 1))}
                  </span>
                  <span className="truncate text-[var(--qg-text-muted)]">
                    {activeEntry.sourceText}
                  </span>
                  {activeEntry.translatedText && (
                    <>
                      <span className="shrink-0 text-[var(--qg-text-muted)]">→</span>
                      <span className="truncate text-[var(--qg-text)]">
                        {activeEntry.translatedText}
                      </span>
                    </>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => jumpRelative(-1)}
                    disabled={activeIndex <= 0}
                    className="qg-btn-ghost rounded p-1 disabled:opacity-35"
                    title={isKa ? 'წინა' : 'Prev'}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="font-mono text-[10px] tabular-nums text-[var(--qg-text-muted)]">
                    {filteredEntries.length > 0 ? activeIndex + 1 : 0}/{filteredEntries.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => jumpRelative(1)}
                    disabled={activeIndex < 0 || activeIndex >= filteredEntries.length - 1}
                    className="qg-btn-ghost rounded p-1 disabled:opacity-35"
                    title={isKa ? 'შემდეგი' : 'Next'}
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoutPrefs((p) => ({ ...p, editorOpen: true }))}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--qg-accent)]/40 bg-[var(--qg-accent)]/12 px-2.5 py-1 text-[11px] font-medium text-[var(--qg-accent-soft)] hover:bg-[var(--qg-accent)]/20"
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                    <span>{isKa ? 'რედაქტორის გახსნა' : 'Expand Editor'}</span>
                  </button>
                </div>
              </div>
            )}

            {activeEntry && layoutPrefs.editorOpen && (
              <>
                <div
                  onPointerDown={startEditorResize}
                  onDoubleClick={() => setLayoutPrefs((p) => ({ ...p, editorHeight: 248 }))}
                  title={
                    isKa
                      ? 'გაათრიე რედაქტორის სიმაღლის შესაცვლელად (ორმაგი კლიკი: ნაგულისხმევი)'
                      : 'Drag to resize editor height (double-click to reset)'
                  }
                  className="group flex h-2 shrink-0 cursor-row-resize items-center justify-center border-t border-[var(--qg-border-strong)] bg-[var(--qg-rail)] transition-colors hover:bg-[var(--qg-accent)]/20"
                >
                  <span className="h-0.5 w-10 rounded-full bg-[var(--qg-border-strong)] transition-colors group-hover:bg-[var(--qg-accent)]" />
                </div>

                <div
                  style={{ height: layoutPrefs.editorHeight }}
                  className="flex shrink-0 flex-col overflow-hidden bg-[var(--qg-surface)]"
                >
                  {/* Editor Meta Header & Alerts */}
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--qg-border)] bg-[var(--qg-elevated)]/65 px-3.5 py-1 text-[11px]">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-mono font-medium text-[var(--qg-accent-soft)]">
                        {formatEditorHeaderLabel(activeEntry, Math.max(1, activeIndex + 1))}
                      </span>
                      <span className="text-[var(--qg-text-muted)]">·</span>
                      <span className="text-[11px] capitalize text-[var(--qg-text-muted)]">
                        {activeEntry.category}
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdateEntry(activeEntry.id, { bookmarked: !activeEntry.bookmarked })}
                        className={`rounded p-0.5 transition-colors ${
                          activeEntry.bookmarked
                            ? 'text-[var(--qg-warning)]'
                            : 'text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]'
                        }`}
                        aria-label="Toggle bookmark"
                      >
                        <Bookmark className="h-3.5 w-3.5" fill={activeEntry.bookmarked ? 'currentColor' : 'none'} />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      {onUpdateSettings && (
                        <div className="hidden items-center gap-0.5 rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-1 py-0.5 text-[10px] sm:flex">
                          <button
                            type="button"
                            onClick={() => onUpdateSettings({ editorFontSize: Math.max(12, editorFontSize - 1) })}
                            className="px-1 text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
                            title={isKa ? 'ტექსტის დაპატარავება' : 'Decrease editor font size'}
                          >
                            A-
                          </button>
                          <span className="font-mono text-[9px] text-[var(--qg-text-muted)]">{editorFontSize}</span>
                          <button
                            type="button"
                            onClick={() => onUpdateSettings({ editorFontSize: Math.min(20, editorFontSize + 1) })}
                            className="px-1 text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
                            title={isKa ? 'ტექსტის გადიდება' : 'Increase editor font size'}
                          >
                            A+
                          </button>
                        </div>
                      )}
                      <select
                        value={activeEntry.speaker ?? ''}
                        onChange={(e) => onUpdateEntry(activeEntry.id, { speaker: e.target.value || undefined })}
                        className="rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-1.5 py-0.5 text-[10px] text-[var(--qg-text-secondary)] focus:border-[var(--qg-accent)] focus:outline-none"
                      >
                        <option value="">{isKa ? '— მოსაუბრე —' : '— Speaker —'}</option>
                        {activeEntry.speaker && !characters.some((c) => c.name === activeEntry.speaker) && (
                          <option value={activeEntry.speaker}>{activeEntry.speaker}</option>
                        )}
                        {characters.map((ch) => (
                          <option key={ch.id} value={ch.name}>{ch.name}</option>
                        ))}
                      </select>
                      <select
                        value={activeEntry.status}
                        onChange={(e) =>
                          onUpdateEntry(activeEntry.id, { status: e.target.value as TranslationStatus }, true)
                        }
                        className="rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-1.5 py-0.5 text-[10px] text-[var(--qg-text-secondary)] focus:border-[var(--qg-accent)] focus:outline-none"
                      >
                        {(Object.keys(STATUS_LABELS) as TranslationStatus[]).map((st) => (
                          <option key={st} value={st}>{STATUS_LABELS[st][lang]}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setLayoutPrefs((p) => ({ ...p, editorOpen: false }))}
                        title={isKa ? 'რედაქტორის ჩაკეცვა მეტი სტრიქონის სანახავად' : 'Collapse editor to show more strings'}
                        className="inline-flex items-center gap-1 rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--qg-text-secondary)] hover:border-[var(--qg-accent)]/50 hover:text-[var(--qg-text)]"
                      >
                        <ChevronDown className="h-3 w-3" />
                        <span>{isKa ? 'ჩაკეცვა' : 'Collapse'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Scrollable Alert + Editors Body so shrinking never clips controls */}
                  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                    {/* Alert banners if active */}
                    {(pendingFallback || aiErrorMsg || aiStatusMsg || activeEntry.validationWarnings.length > 0) && (
                      <div className="shrink-0 space-y-1.5 border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-3.5 py-1.5">
                        {pendingFallback && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--qg-warning)]/40 bg-[var(--qg-warning)]/10 px-3 py-1.5 text-[11px] text-[var(--qg-text)]">
                            <span>
                              {isKa
                                ? `${pendingFallback.failedModel} ვერ გაეშვა: ${pendingFallback.error}. გადავრთო ${pendingFallback.backupModel}-ზე?`
                                : `${pendingFallback.failedModel} failed: ${pendingFallback.error}. Switch to ${pendingFallback.backupModel}?`}
                            </span>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  const pf = pendingFallback;
                                  setPendingFallback(null);
                                  if (pf.queueIds.length === 1) void handleLocalAiTranslate(pf.backupModel);
                                  else void handleStartBatch(pf.queueIds);
                                }}
                                className="qg-btn-primary rounded px-2 py-0.5 text-[10px]"
                              >
                                {isKa ? 'რეზერვით გაგრძელება' : 'Resume w/ Reserve'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingFallback(null)}
                                className="rounded border border-[var(--qg-border)] px-2 py-0.5 text-[10px] text-[var(--qg-text-secondary)]"
                              >
                                {isKa ? 'გაუქმება' : 'Cancel'}
                              </button>
                            </div>
                          </div>
                        )}

                        {aiErrorMsg && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--qg-error)]/35 bg-[var(--qg-error)]/10 px-3 py-1.5 text-[11px] text-[var(--qg-text)]">
                            <span className="text-[var(--qg-error)]">{aiErrorMsg}</span>
                            <div className="flex shrink-0 items-center gap-2">
                              {savedCheckpoint && savedCheckpoint.remainingIds.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAiErrorMsg(null);
                                    void handleStartBatch(savedCheckpoint.remainingIds);
                                  }}
                                  className="qg-btn-primary rounded px-2 py-0.5 text-[10px]"
                                >
                                  {isKa
                                    ? `გაგრძელება (${savedCheckpoint.remainingIds.length})`
                                    : `Resume (${savedCheckpoint.remainingIds.length})`}
                                </button>
                              )}
                              {onNavigate && (
                                <button
                                  type="button"
                                  onClick={() => onNavigate('models')}
                                  className="font-semibold text-[var(--qg-accent-soft)] hover:underline"
                                >
                                  {isKa ? 'AI პარამეტრები →' : 'AI Settings →'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setAiErrorMsg(null)}
                                className="text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        )}

                        {aiStatusMsg && !aiErrorMsg && (
                          <div
                            title={aiStatusDetail ?? undefined}
                            className="flex items-center justify-between gap-2 rounded-lg border border-[var(--qg-success)]/25 bg-[var(--qg-success)]/8 px-3 py-1 text-[11px] text-[var(--qg-success)]"
                          >
                            <span className="truncate">{aiStatusMsg}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setAiStatusMsg(null);
                                setAiStatusDetail(null);
                              }}
                              className="shrink-0 text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        )}

                        {activeEntry.validationWarnings.length > 0 && (
                          <div className="flex flex-wrap gap-2 rounded-lg border border-[var(--qg-error)]/30 bg-[var(--qg-error)]/8 px-2.5 py-1.5 text-[10px]">
                            {activeEntry.validationWarnings.map((w, i) => (
                              <div key={`${w.code}-${i}`} className="flex items-center gap-1.5 text-[var(--qg-error)]">
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                <span>{isKa ? w.messageKa : w.messageEn}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Two-Column Source & Georgian Editors */}
                    <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 p-2.5 md:grid-cols-2">
                      {/* Source Column */}
                      <div className="flex min-h-0 flex-col gap-1">
                        <div className="flex shrink-0 items-center justify-between text-[10px]">
                          <span className="font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
                            {isKa ? 'ორიგინალი' : 'Source'} · {activeEntry.sourceLang.toUpperCase()}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleCountActiveTokens()}
                              className="text-[var(--qg-text-muted)] hover:text-[var(--qg-accent-soft)]"
                            >
                              {activeTokenCount !== null
                                ? `${activeTokenCount} tok`
                                : isKa ? 'ტოკენები' : 'Tokens'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void copyPlainText(
                                  activeEntry.sourceText,
                                  'ორიგინალი დაკოპირდა.',
                                  'Source copied to clipboard.',
                                )
                              }
                              className="inline-flex items-center gap-1 text-[var(--qg-text-secondary)] hover:text-[var(--qg-accent-soft)]"
                            >
                              <Copy className="h-3 w-3" />
                              <span>{isKa ? 'კოპირება' : 'Copy'}</span>
                            </button>
                          </div>
                        </div>
                        <div
                          onContextMenu={(ev) =>
                            setContextMenu(
                              buildContextMenuFromEvent(ev, {
                                entry: activeEntry,
                                readOnlyText: activeEntry.sourceText,
                              }),
                            )
                          }
                          style={{ fontSize: `${editorFontSize}px` }}
                          className="min-h-[42px] flex-1 select-text overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 leading-relaxed text-[var(--qg-text-secondary)]"
                        >
                          {activeEntry.sourceText}
                        </div>
                        {activeTokens.length > 0 && (
                          <div className="flex shrink-0 flex-wrap items-center gap-1 text-[10px]">
                            <span className="text-[var(--qg-text-muted)]">
                              {isKa ? 'ცვლადები:' : 'Placeholders:'}
                            </span>
                            {activeTokens.map((tok, i) => (
                              <button
                                key={`${tok}-${i}`}
                                type="button"
                                onClick={() => insertTokenOrTerm(tok)}
                                title={isKa ? 'კურსორთან ჩასმა' : 'Click to insert at cursor'}
                                className="rounded border border-[var(--qg-warning)]/35 bg-[var(--qg-warning)]/12 px-1.5 py-0.5 font-mono text-[10px] text-[var(--qg-warning)] hover:bg-[var(--qg-warning)]/20"
                              >
                                {tok}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Georgian Target Column */}
                      <div className="flex min-h-0 flex-col gap-1">
                        <div className="flex shrink-0 items-center justify-between text-[10px]">
                          <span className="font-semibold uppercase tracking-wider text-[var(--qg-accent-soft)]">
                            {isKa ? 'ქართული თარგმანი' : 'Georgian Translation'} · KA
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="font-mono tabular-nums text-[var(--qg-text-muted)]">
                              {activeEntry.translatedText.length} {isKa ? 'სიმბ.' : 'chars'}
                            </span>
                            <button
                              type="button"
                              onClick={() => applyEditedText(activeEntry, activeEntry.sourceText, 'manual')}
                              title={isKa ? 'ორიგინალის ჩასმა თარგმანში' : 'Copy Source into Translation'}
                              className="inline-flex items-center gap-1 text-[var(--qg-text-secondary)] hover:text-[var(--qg-accent-soft)]"
                            >
                              <ArrowLeftRight className="h-3 w-3" />
                              <span>{isKa ? 'ორიგინალი →' : 'Copy Src'}</span>
                            </button>
                            {activeEntry.translatedText.trim().length > 0 && (
                              confirmClearId === activeEntry.id ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    applyEditedText(activeEntry, '', 'manual');
                                    setConfirmClearId(null);
                                  }}
                                  className="inline-flex items-center gap-1 rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-red-300 hover:bg-red-500/30"
                                >
                                  <span>{isKa ? 'დაადასტურეთ წაშლა' : 'Confirm Clear'}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmClearId(activeEntry.id)}
                                  title={isKa ? 'თარგმანის გასუფთავება' : 'Clear Translation'}
                                  className="inline-flex items-center gap-1 text-[var(--qg-text-muted)] hover:text-red-400"
                                >
                                  <XCircle className="h-3 w-3" />
                                  <span>{isKa ? 'წაშლა' : 'Clear'}</span>
                                </button>
                              )
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                void copyPlainText(
                                  activeEntry.translatedText,
                                  'თარგმანი დაკოპირდა.',
                                  'Translation copied to clipboard.',
                                )
                              }
                              disabled={!activeEntry.translatedText}
                              className="inline-flex items-center gap-1 text-[var(--qg-text-secondary)] hover:text-[var(--qg-accent-soft)] disabled:opacity-40"
                            >
                              <Copy className="h-3 w-3" />
                              <span>{isKa ? 'კოპირება' : 'Copy'}</span>
                            </button>
                          </div>
                        </div>
                        <textarea
                          ref={targetTextareaRef}
                          value={activeEntry.translatedText}
                          onChange={(e) => applyEditedText(activeEntry, e.target.value, 'manual')}
                          onContextMenu={(ev) =>
                            setContextMenu(
                              buildContextMenuFromEvent(ev, {
                                entry: activeEntry,
                                isTranslationField: true,
                                onApplyValue: (nextVal) => applyEditedText(activeEntry, nextVal, 'manual'),
                              }),
                            )
                          }
                          style={{ fontSize: `${editorFontSize}px` }}
                          placeholder={isKa ? 'ჩაწერეთ ბუნებრივი ქართული თარგმანი…' : 'Enter natural Georgian translation…'}
                          className="qg-editor-focus min-h-[42px] w-full flex-1 resize-none rounded-lg border border-[var(--qg-border-strong)] bg-[var(--qg-rail)] px-3 py-2 leading-relaxed text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)]"
                        />
                        <input
                          value={activeEntry.notes}
                          onChange={(e) => onUpdateEntry(activeEntry.id, { notes: e.target.value })}
                          onContextMenu={(ev) =>
                            setContextMenu(
                              buildContextMenuFromEvent(ev, {
                                onApplyValue: (nextVal) => onUpdateEntry(activeEntry.id, { notes: nextVal }),
                              }),
                            )
                          }
                          placeholder={isKa ? 'მთარგმნელის შენიშვნა…' : 'Translator notes…'}
                          className="w-full shrink-0 rounded-md border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-0.5 text-[11px] text-[var(--qg-text-secondary)] placeholder:text-[var(--qg-text-muted)]/70 focus:border-[var(--qg-accent)] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                {/* Working Editing Toolbar */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--qg-border)] bg-[var(--qg-rail)]/80 px-3.5 py-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (activeEntry.translatedText.trim()) {
                          onUpdateEntry(activeEntry.id, { status: activeEntry.status === 'untranslated' ? 'translated' : activeEntry.status }, true);
                          onSaveToTm(activeEntry);
                        }
                        setSavedIndicator(true);
                        window.setTimeout(() => setSavedIndicator(false), 900);
                      }}
                      className="qg-btn-ghost inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium"
                      title={isKa ? 'შენახვა და TM-ში ჩაწერა' : 'Save & record in TM'}
                    >
                      <Save className="h-3 w-3 text-[var(--qg-accent)]" />
                      <span>{isKa ? 'შენახვა' : 'Save'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleUndo}
                      disabled={undoStack.length === 0}
                      className="qg-btn-ghost rounded-md p-1 disabled:opacity-30"
                      title={isKa ? 'დაბრუნება (Undo)' : 'Undo'}
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleRedo}
                      disabled={redoStack.length === 0}
                      className="qg-btn-ghost rounded-md p-1 disabled:opacity-30"
                      title={isKa ? 'გამეორება (Redo)' : 'Redo'}
                    >
                      <Redo2 className="h-3.5 w-3.5" />
                    </button>
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setGlossaryPopoverOpen((o) => !o)}
                        disabled={glossary.length === 0}
                        className="qg-btn-ghost inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] disabled:opacity-35"
                      >
                        <BookOpen className="h-3 w-3 text-[var(--qg-accent-soft)]" />
                        <span>{isKa ? 'ტერმინი' : 'Glossary'}</span>
                      </button>
                      {glossaryPopoverOpen && glossary.length > 0 && (
                        <div className="absolute bottom-8 left-0 z-30 max-h-48 w-64 overflow-y-auto rounded-lg border border-[var(--qg-border-strong)] bg-[var(--qg-elevated)] p-1.5 shadow-xl">
                          {glossary.map((term) => (
                            <button
                              key={term.id}
                              type="button"
                              onClick={() => {
                                insertTokenOrTerm(term.targetTerm);
                                setGlossaryPopoverOpen(false);
                              }}
                              className="flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-[11px] hover:bg-[var(--qg-hover)]"
                            >
                              <span className="truncate text-[var(--qg-text-muted)]">{term.sourceTerm}</span>
                              <span className="truncate font-medium text-[var(--qg-accent-soft)]">{term.targetTerm}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setContextTab('tm');
                        setLayoutPrefs((p) => ({ ...p, rightOpen: true }));
                      }}
                      className="qg-btn-ghost inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px]"
                    >
                      <Database className="h-3 w-3 text-[var(--qg-accent)]" />
                      <span>TM{tmMatches.length > 0 ? ` (${tmMatches.length})` : ''}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleLocalAiTranslate()}
                      disabled={aiBusy || translationMode === 'manual'}
                      className="qg-btn-primary inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] disabled:opacity-40"
                    >
                      <Wand2 className="h-3 w-3" />
                      <span>
                        {aiBusy
                          ? (isKa ? 'ითარგმნება…' : 'Translating…')
                          : settings.aiProvider === 'gemini'
                            ? (isKa ? 'Gemini AI' : 'Gemini AI')
                            : (isKa ? 'ლოკალური AI' : 'Local AI')}
                      </span>
                    </button>
                    {settings.aiProvider === 'gemini' && (
                      <button
                        type="button"
                        onClick={() => {
                          setContextTab('gemini');
                          setLayoutPrefs((p) => ({ ...p, rightOpen: true }));
                          void handleReviewWithGemini();
                        }}
                        disabled={reviewBusy || !activeEntry.translatedText.trim()}
                        className="qg-btn-ghost rounded-md px-2.5 py-1 text-[11px] font-medium text-[var(--qg-accent-soft)] disabled:opacity-40"
                      >
                        {reviewBusy ? (isKa ? 'მოწმდება…' : 'Reviewing…') : (isKa ? 'შემოწმება' : 'Validate')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateEntry(activeEntry.id, { status: 'verified' }, true);
                        onSaveToTm(activeEntry);
                        setSavedIndicator(true);
                        window.setTimeout(() => setSavedIndicator(false), 900);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-[var(--qg-success)] px-2.5 py-1 text-[11px] font-semibold text-[var(--qg-accent-contrast)] hover:brightness-105"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{isKa ? 'დამტკიცება' : 'Approve'}</span>
                    </button>
                  </div>
                </div>

                {/* Navigation Footer */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--qg-border)] bg-[var(--qg-canvas)]/70 px-3.5 py-1 text-[10px]">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => jumpRelative(-1)}
                      disabled={activeIndex <= 0}
                      className="qg-btn-ghost inline-flex items-center gap-1 rounded px-2 py-0.5 disabled:opacity-35"
                    >
                      <ChevronLeft className="h-3 w-3" />
                      <span>{isKa ? 'წინა' : 'Prev'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => jumpRelative(1)}
                      disabled={activeIndex < 0 || activeIndex >= filteredEntries.length - 1}
                      className="qg-btn-ghost inline-flex items-center gap-1 rounded px-2 py-0.5 disabled:opacity-35"
                    >
                      <span>{isKa ? 'შემდეგი' : 'Next'}</span>
                      <ChevronRight className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => jumpNextMatching((e) => e.status === 'untranslated' || !e.translatedText.trim())}
                      className="qg-btn-ghost inline-flex items-center gap-1 rounded px-2 py-0.5"
                    >
                      <SkipForward className="h-3 w-3 text-[var(--qg-accent)]" />
                      <span>{isKa ? 'შემდ. უთარგმ.' : 'Next Untranslated'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => jumpNextMatching((e) => e.status === 'needs_review' || Boolean(e.reviewSuggestion?.hasIssue))}
                      className="qg-btn-ghost hidden items-center gap-1 rounded px-2 py-0.5 sm:inline-flex"
                    >
                      <AlertTriangle className="h-3 w-3 text-[var(--qg-warning)]" />
                      <span>{isKa ? 'შემდ. გადასახ.' : 'Next Review'}</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-2.5 font-mono tabular-nums text-[var(--qg-text-muted)]">
                    <span>
                      {filteredEntries.length > 0 ? activeIndex + 1 : 0} / {filteredEntries.length}
                    </span>
                    <span className="text-[var(--qg-accent-soft)]">{entryPct}%</span>
                  </div>
                </div>
                </div>
              </>
            )}
              </>
            )}
          </div>

          {/* AREA 3: Collapsible & Resizable Context / TM / Glossary / History / Gemini Inspector */}
          {layoutPrefs.rightOpen && activeEntry && (
            <>
              <div
                onPointerDown={(ev) => startPanelResize('right', ev)}
                title={isKa ? 'გაათრიე ზომის შესაცვლელად' : 'Drag to resize'}
                className="hidden w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[var(--qg-accent)]/50 lg:block"
              />
              <aside
                style={{ width: layoutPrefs.rightWidth }}
                className="hidden min-h-0 shrink-0 flex-col overflow-hidden border-l border-[var(--qg-border)] bg-[var(--qg-surface)] lg:flex"
              >
                {/* Right Panel Tab Strip */}
                <div className="flex shrink-0 items-center gap-0.5 border-b border-[var(--qg-border)] bg-[var(--qg-rail)] p-1.5">
                  {(
                    [
                      { id: 'tm', label: 'TM', count: tmMatches.length },
                      { id: 'context', label: isKa ? 'კონტ.' : 'Context', count: 0 },
                      ...(settings.advancedMode || glossary.length > 0
                        ? [{ id: 'glossary', label: isKa ? 'ლექს.' : 'Glossary', count: 0 }]
                        : []),
                      ...(settings.advancedMode || (activeEntry.history?.length ?? 0) > 0
                        ? [{ id: 'history', label: isKa ? 'ისტ.' : 'History', count: activeEntry.history?.length ?? 0 }]
                        : []),
                      { id: 'gemini', label: 'Gemini', count: activeEntry.reviewSuggestion?.hasIssue ? 1 : 0 },
                    ] as ReadonlyArray<{ id: typeof contextTab; label: string; count: number }>
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setContextTab(tab.id)}
                      className={`flex-1 whitespace-nowrap rounded-md px-1.5 py-1 text-[10px] font-medium transition-colors ${
                        contextTab === tab.id
                          ? 'bg-[var(--qg-elevated)] text-[var(--qg-accent-soft)] shadow-[inset_0_0_0_1px_rgba(var(--qg-accent-rgb),0.3)]'
                          : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-elevated)]/60 hover:text-[var(--qg-text)]'
                      }`}
                    >
                      {tab.label}
                      {tab.count > 0 ? ` (${tab.count})` : ''}
                    </button>
                  ))}
                </div>

                <div className="flex-1 overflow-y-auto p-3 space-y-3">
                  {/* TM Tab */}
                  {contextTab === 'tm' && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSaveToTm(activeEntry)}
                          disabled={!activeEntry.translatedText.trim()}
                          className="qg-btn-ghost inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[10px] font-medium disabled:opacity-40"
                        >
                          <Bookmark className="h-3 w-3 text-[var(--qg-accent)]" />
                          <span>{isKa ? 'TM-ში შენახვა' : 'Save to TM'}</span>
                        </button>
                        {onNavigate && (
                          <button
                            type="button"
                            onClick={() => onNavigate('tm')}
                            className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--qg-accent-soft)] hover:underline"
                          >
                            <Database className="h-3 w-3" />
                            <span>{isKa ? 'TM ცენტრი' : 'TM Hub'}</span>
                          </button>
                        )}
                      </div>

                      {!tmSettings.enabled ? (
                        <p className="rounded-lg border border-[var(--qg-warning)]/30 bg-[var(--qg-warning)]/8 p-3 text-[11px] text-[var(--qg-warning)]">
                          {isKa
                            ? 'თარგმანის მეხსიერება გამორთულია პარამეტრებში.'
                            : 'Translation Memory is disabled in settings.'}
                        </p>
                      ) : tmMatches.length === 0 ? (
                        <p className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-xs text-[var(--qg-text-muted)]">
                          {isKa
                            ? 'თარგმანის მეხსიერებაში მსგავსი ჩანაწერი ჯერ არ არის.'
                            : 'No translation memory matches for this string yet.'}
                        </p>
                      ) : (
                        tmMatches.map((m) => {
                          const isComparing = tmCompareId === m.entry.id;
                          const approvalBadge =
                            m.entry.approvalStatus === 'approved'
                              ? { label: isKa ? 'დამტკიც.' : 'Approved', cls: 'text-[var(--qg-success)] bg-[var(--qg-success)]/12 border-[var(--qg-success)]/25' }
                              : m.entry.approvalStatus === 'needs_review'
                                ? { label: isKa ? 'გადასახ.' : 'Review', cls: 'text-[var(--qg-warning)] bg-[var(--qg-warning)]/12 border-[var(--qg-warning)]/25' }
                                : m.entry.approvalStatus === 'rejected'
                                  ? { label: isKa ? 'უარყ.' : 'Rejected', cls: 'text-[var(--qg-error)] bg-[var(--qg-error)]/12 border-[var(--qg-error)]/25' }
                                  : { label: isKa ? 'დრაფტი' : 'Draft', cls: 'text-[var(--qg-text-muted)] bg-[var(--qg-secondary)] border-[var(--qg-border)]' };

                          const matchLabel =
                            m.matchType === 'exact'
                              ? isKa ? 'ზუსტი' : 'Exact'
                              : m.matchType === 'normalized'
                                ? isKa ? 'ნორმ.' : 'Norm.'
                                : m.matchType === 'contextual'
                                  ? isKa ? 'კონტექსტ.' : 'Context'
                                  : isKa ? 'მსგავსი' : 'Fuzzy';

                          return (
                            <div
                              key={m.entry.id}
                              className="space-y-2 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2.5 text-xs transition-colors hover:border-[var(--qg-border-strong)]"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                                <div className="flex items-center gap-1.5">
                                  <span className="rounded border border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/15 px-1.5 py-0.5 font-mono font-semibold tabular-nums text-[var(--qg-accent-soft)]">
                                    {m.similarityPct}%
                                  </span>
                                  <span className="rounded border border-[var(--qg-border)] bg-[var(--qg-elevated)] px-1.5 py-0.5 font-medium text-[var(--qg-text-secondary)]">
                                    {matchLabel}
                                  </span>
                                  <span className={`rounded border px-1.5 py-0.5 font-medium ${approvalBadge.cls}`}>
                                    {approvalBadge.label}
                                  </span>
                                </div>
                                <span className="text-[var(--qg-text-muted)]">
                                  {m.entry.scope === 'global' ? (isKa ? 'გლობ.' : 'Global') : m.entry.projectName}
                                </span>
                              </div>

                              <div className="text-[11px] leading-relaxed text-[var(--qg-text-muted)]">{m.entry.sourceText}</div>
                              <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2.5 py-1.5 text-[12px] leading-relaxed text-[var(--qg-text)]">
                                {m.entry.targetText}
                              </div>

                              {(m.entry.speaker || m.entry.contextCategory || (m.entry.reuseCount ?? 0) > 0) && (
                                <div className="flex flex-wrap items-center gap-2 text-[10px] text-[var(--qg-text-muted)]">
                                  {m.entry.speaker && <span>{m.entry.speaker}</span>}
                                  {m.entry.contextCategory && <span className="capitalize">{m.entry.contextCategory}</span>}
                                  {(m.entry.reuseCount ?? 0) > 0 && (
                                    <span className="font-mono tabular-nums text-[var(--qg-text-secondary)]">
                                      ×{m.entry.reuseCount}
                                    </span>
                                  )}
                                </div>
                              )}

                              {m.glossaryConflicts && m.glossaryConflicts.length > 0 && (
                                <div className="flex items-start gap-1.5 rounded-lg border border-[var(--qg-warning)]/30 bg-[var(--qg-warning)]/8 px-2 py-1.5 text-[10px] text-[var(--qg-warning)]">
                                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                  <span>
                                    {isKa ? 'გლოსარიუმის კონფლიქტი:' : 'Glossary conflict:'}{' '}
                                    {m.glossaryConflicts.map((c) => `${c.sourceTerm} → ${c.expectedTarget}`).join(', ')}
                                  </span>
                                </div>
                              )}

                              {isComparing && (
                                <div className="space-y-1 rounded-lg border border-[var(--qg-border-strong)] bg-[var(--qg-rail)] p-2 text-[11px]">
                                  <div className="text-[10px] text-[var(--qg-text-muted)]">
                                    {isKa ? 'მიმდინარე:' : 'Current:'}
                                  </div>
                                  <div className="text-[var(--qg-text-secondary)]">
                                    {activeEntry.translatedText.trim() || (isKa ? '(ცარიელია)' : '(empty)')}
                                  </div>
                                  <div className="pt-1 text-[10px] text-[var(--qg-accent-soft)]">
                                    {isKa ? 'TM ვარიანტი:' : 'TM suggestion:'}
                                  </div>
                                  <div className="text-[var(--qg-text)]">{m.entry.targetText}</div>
                                </div>
                              )}

                              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => applyTmSuggestion(m, 'replace')}
                                    className="rounded-md bg-[var(--qg-accent)]/18 px-2 py-1 text-[10px] font-semibold text-[var(--qg-accent-soft)] hover:bg-[var(--qg-accent)]/28"
                                  >
                                    {isKa ? 'ჩანაცვლება' : 'Apply'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => applyTmSuggestion(m, 'insert')}
                                    className="qg-btn-ghost rounded-md px-2 py-1 text-[10px]"
                                  >
                                    {isKa ? 'ჩამატება' : 'Insert'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setTmCompareId(isComparing ? null : m.entry.id)}
                                    className={`rounded-md border px-2 py-1 text-[10px] transition-colors ${
                                      isComparing
                                        ? 'border-[var(--qg-accent)]/50 bg-[var(--qg-accent)]/15 text-[var(--qg-accent-soft)]'
                                        : 'border-[var(--qg-border)] text-[var(--qg-text-secondary)] hover:bg-[var(--qg-hover)]'
                                    }`}
                                  >
                                    {isKa ? 'შედარება' : 'Compare'}
                                  </button>
                                </div>
                                {onSaveTmEntries && (
                                  <button
                                    type="button"
                                    onClick={() => handleMarkTmInappropriate(m.entry.id)}
                                    title={isKa ? 'შეუფერებლად მონიშვნა' : 'Mark Inappropriate'}
                                    className="rounded p-1 text-[var(--qg-text-muted)] hover:bg-[var(--qg-error)]/12 hover:text-[var(--qg-error)]"
                                  >
                                    <XCircle className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {/* Context Tab (real entry metadata + adjacent lines + speaker profiles) */}
                  {contextTab === 'context' && (
                    <div className="space-y-3 text-xs">
                      <div className="space-y-2 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
                        <div className="text-[11px] font-semibold text-[var(--qg-text-secondary)]">
                          {isKa ? 'სტრიქონის კონტექსტი' : 'String Context'}
                        </div>
                        <div className="space-y-1.5 text-[11px]">
                          {activeEntry.filePath && (
                            <div className="flex justify-between gap-2">
                              <span className="shrink-0 text-[var(--qg-text-muted)]">{isKa ? 'ფაილი' : 'File'}</span>
                              <span className="truncate font-mono text-[10px] text-[var(--qg-text-secondary)]" title={activeEntry.filePath}>
                                {activeEntry.filePath}
                              </span>
                            </div>
                          )}
                          {activeEntry.namespace && (
                            <div className="flex justify-between gap-2">
                              <span className="shrink-0 text-[var(--qg-text-muted)]">{isKa ? 'სივრცე' : 'Namespace'}</span>
                              <span className="truncate font-mono text-[10px] text-[var(--qg-text-secondary)]">
                                {activeEntry.namespace}
                              </span>
                            </div>
                          )}
                          {activeEntry.sceneId && (
                            <div className="flex justify-between gap-2">
                              <span className="shrink-0 text-[var(--qg-text-muted)]">{isKa ? 'სცენა' : 'Scene'}</span>
                              <span className="font-mono text-[10px] text-[var(--qg-accent-soft)]">
                                {activeEntry.sceneId}
                              </span>
                            </div>
                          )}
                          {activeEntry.speaker && (
                            <div className="flex justify-between gap-2">
                              <span className="shrink-0 text-[var(--qg-text-muted)]">{isKa ? 'მოსაუბრე' : 'Speaker'}</span>
                              <span className="text-[var(--qg-text)]">{activeEntry.speaker}</span>
                            </div>
                          )}
                          {!activeEntry.filePath && !activeEntry.namespace && !activeEntry.sceneId && !activeEntry.speaker && (
                            <div className="text-[11px] text-[var(--qg-text-muted)]">
                              {isKa ? 'დამატებითი მეტადატა არ არის მითითებული.' : 'No additional source metadata attached.'}
                            </div>
                          )}
                        </div>

                        {(activeEntry.previousLine || activeEntry.nextLine || activeEntry.contextNote) && (
                          <div className="space-y-2 border-t border-[var(--qg-border)] pt-2">
                            {activeEntry.previousLine && (
                              <div>
                                <div className="text-[10px] text-[var(--qg-text-muted)]">
                                  {isKa ? 'წინა ხაზი' : 'Previous line'}
                                </div>
                                <div className="mt-0.5 text-[11px] text-[var(--qg-text-secondary)]">
                                  {activeEntry.previousLine}
                                </div>
                              </div>
                            )}
                            {activeEntry.nextLine && (
                              <div>
                                <div className="text-[10px] text-[var(--qg-text-muted)]">
                                  {isKa ? 'შემდეგი ხაზი' : 'Next line'}
                                </div>
                                <div className="mt-0.5 text-[11px] text-[var(--qg-text-secondary)]">
                                  {activeEntry.nextLine}
                                </div>
                              </div>
                            )}
                            {activeEntry.contextNote && (
                              <div>
                                <div className="text-[10px] text-[var(--qg-accent-soft)]">
                                  {isKa ? 'შენიშვნა' : 'Context note'}
                                </div>
                                <div className="mt-0.5 text-[11px] text-[var(--qg-text)]">
                                  {activeEntry.contextNote}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Character Profiles */}
                      <div className="space-y-2">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
                          {isKa ? 'პერსონაჟების პროფილები' : 'Speaker Profiles'}
                        </div>
                        {characters.map((ch) => (
                          <div key={ch.id} className="space-y-1.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2.5 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="flex items-center gap-1.5 font-semibold text-[var(--qg-text)]">
                                <Users className="h-3.5 w-3.5 text-[var(--qg-accent)]" />
                                {ch.name}
                              </span>
                              <button
                                type="button"
                                onClick={() => onDeleteCharacter(ch.id)}
                                className="text-[var(--qg-text-muted)] hover:text-[var(--qg-error)]"
                              >
                                ×
                              </button>
                            </div>
                            <div className="flex gap-1.5">
                              <input
                                value={ch.role}
                                onChange={(e) => onUpdateCharacter(ch.id, { role: e.target.value })}
                                placeholder={isKa ? 'როლი' : 'Role'}
                                className="w-1/2 rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2 py-0.5 text-[10px] text-[var(--qg-text-secondary)]"
                              />
                              <select
                                value={ch.formality}
                                onChange={(e) => onUpdateCharacter(ch.id, { formality: e.target.value as CharacterProfile['formality'] })}
                                className="w-1/2 rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--qg-text-secondary)]"
                              >
                                <option value="casual">casual</option>
                                <option value="formal">formal</option>
                                <option value="mixed">mixed</option>
                                <option value="archaic">archaic</option>
                              </select>
                            </div>
                            <input
                              value={ch.personality}
                              onChange={(e) => onUpdateCharacter(ch.id, { personality: e.target.value })}
                              placeholder={isKa ? 'ხასიათი' : 'Personality'}
                              className="w-full rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2 py-0.5 text-[10px] text-[var(--qg-text-secondary)]"
                            />
                            <input
                              value={ch.speechStyle}
                              onChange={(e) => onUpdateCharacter(ch.id, { speechStyle: e.target.value })}
                              placeholder={isKa ? 'მეტყველების სტილი' : 'Speech style'}
                              className="w-full rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2 py-0.5 text-[10px] text-[var(--qg-text-secondary)]"
                            />
                            <input
                              value={ch.relationships}
                              onChange={(e) => onUpdateCharacter(ch.id, { relationships: e.target.value })}
                              placeholder={isKa ? 'ურთიერთობები' : 'Relationships'}
                              className="w-full rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2 py-0.5 text-[10px] text-[var(--qg-text-secondary)]"
                            />
                          </div>
                        ))}
                        <div className="space-y-1.5 rounded-lg border border-dashed border-[var(--qg-border)] p-2.5">
                          <div className="flex gap-1.5">
                            <input
                              value={newCharName}
                              onChange={(e) => setNewCharName(e.target.value)}
                              placeholder={isKa ? 'სახელი' : 'Name'}
                              className="w-1/2 rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-[11px] text-[var(--qg-text)]"
                            />
                            <input
                              value={newCharRole}
                              onChange={(e) => setNewCharRole(e.target.value)}
                              placeholder={isKa ? 'როლი' : 'Role'}
                              className="w-1/2 rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-[11px] text-[var(--qg-text)]"
                            />
                          </div>
                          <div className="flex gap-1.5">
                            <select
                              value={newCharFormality}
                              onChange={(e) => setNewCharFormality(e.target.value as CharacterProfile['formality'])}
                              className="w-1/3 rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-[11px] text-[var(--qg-text)]"
                            >
                              <option value="casual">casual</option>
                              <option value="formal">formal</option>
                              <option value="mixed">mixed</option>
                              <option value="archaic">archaic</option>
                            </select>
                            <input
                              value={newCharPersonality}
                              onChange={(e) => setNewCharPersonality(e.target.value)}
                              placeholder={isKa ? 'ხასიათი' : 'Personality'}
                              className="w-2/3 rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-[11px] text-[var(--qg-text)]"
                            />
                          </div>
                          <input
                            value={newCharStyle}
                            onChange={(e) => setNewCharStyle(e.target.value)}
                            placeholder={isKa ? 'მეტყველების სტილი…' : 'Speech style…'}
                            className="w-full rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-[11px] text-[var(--qg-text)]"
                          />
                          <input
                            value={newCharRelations}
                            onChange={(e) => setNewCharRelations(e.target.value)}
                            placeholder={isKa ? 'ურთიერთობები…' : 'Relationships…'}
                            className="w-full rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-[11px] text-[var(--qg-text)]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (!newCharName.trim()) return;
                              onAddCharacter({
                                projectId: project.id,
                                name: newCharName.trim(),
                                gender: 'unknown',
                                role: newCharRole.trim() || 'Character',
                                personality: newCharPersonality.trim(),
                                formality: newCharFormality,
                                speechStyle: newCharStyle.trim(),
                                commonExpressions: [],
                                relationships: newCharRelations.trim(),
                              });
                              setNewCharName('');
                              setNewCharRole('');
                              setNewCharPersonality('');
                              setNewCharStyle('');
                              setNewCharRelations('');
                            }}
                            className="w-full rounded-md border border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/12 py-1 text-[11px] font-medium text-[var(--qg-accent-soft)] hover:bg-[var(--qg-accent)]/20"
                          >
                            {isKa ? '+ პერსონაჟის დამატება' : '+ Add Character'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Glossary Tab */}
                  {contextTab === 'glossary' && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => glossaryImportRef.current?.click()}
                          className="qg-btn-ghost rounded px-2 py-0.5 text-[10px]"
                        >
                          {isKa ? 'იმპორტი' : 'Import'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerFileDownload(
                              `${project.name.replace(/\s+/g, '_')}_glossary.json`,
                              JSON.stringify(glossary, null, 2),
                              'application/json',
                            )
                          }
                          disabled={glossary.length === 0}
                          className="qg-btn-ghost rounded px-2 py-0.5 text-[10px] disabled:opacity-40"
                        >
                          {isKa ? 'ექსპორტი' : 'Export'}
                        </button>
                      </div>
                      {glossary.map((term) => (
                        <div
                          key={term.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs"
                        >
                          <button
                            type="button"
                            onClick={() => insertTokenOrTerm(term.targetTerm)}
                            title={isKa ? 'დააჭირე თარგმანში ჩასასმელად' : 'Click to insert into editor'}
                            className="min-w-0 flex-1 text-left"
                          >
                            <span className="text-[var(--qg-text-secondary)]">{term.sourceTerm}</span>{' '}
                            <span className="text-[var(--qg-text-muted)]">→</span>{' '}
                            <span className="font-medium text-[var(--qg-accent-soft)]">{term.targetTerm}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteGlossaryTerm(term.id)}
                            className="text-[11px] text-[var(--qg-text-muted)] hover:text-[var(--qg-error)]"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                      <div className="flex gap-1.5 pt-1">
                        <input
                          value={newSourceTerm}
                          onChange={(e) => setNewSourceTerm(e.target.value)}
                          onContextMenu={(ev) => setContextMenu(buildContextMenuFromEvent(ev))}
                          placeholder="EN"
                          className="w-1/2 rounded-md border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-xs text-[var(--qg-text)]"
                        />
                        <input
                          value={newTargetTerm}
                          onChange={(e) => setNewTargetTerm(e.target.value)}
                          onContextMenu={(ev) => setContextMenu(buildContextMenuFromEvent(ev))}
                          placeholder="ქართული"
                          className="w-1/2 rounded-md border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-xs text-[var(--qg-text)]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!newSourceTerm.trim() || !newTargetTerm.trim()) return;
                            onAddGlossaryTerm({
                              projectId: project.id,
                              sourceTerm: newSourceTerm.trim(),
                              targetTerm: newTargetTerm.trim(),
                              alternatives: [],
                              locked: true,
                              category: 'Custom',
                            });
                            setNewSourceTerm('');
                            setNewTargetTerm('');
                          }}
                          className="qg-btn-primary rounded-md px-2.5 py-1 text-xs"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* History Tab */}
                  {contextTab === 'history' && (
                    <div className="space-y-2">
                      {!activeEntry.history?.length ? (
                        <p className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-xs text-[var(--qg-text-muted)]">
                          {isKa ? 'ამ სტრიქონს ჯერ არ აქვს რედაქტირების ისტორია.' : 'No edit history recorded yet.'}
                        </p>
                      ) : (
                        activeEntry.history.slice().reverse().map((rev, idx) => (
                          <div
                            key={idx}
                            className="space-y-1 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2.5 text-xs"
                          >
                            <div className="flex items-center justify-between text-[10px] text-[var(--qg-text-muted)]">
                              <span className="flex items-center gap-1">
                                <History className="h-3 w-3" />
                                {new Date(rev.timestamp).toLocaleString()}
                              </span>
                              <button
                                type="button"
                                onClick={() => onUpdateEntry(activeEntry.id, { translatedText: rev.text, status: rev.status }, false)}
                                className="flex items-center gap-1 font-medium text-[var(--qg-accent-soft)] hover:underline"
                              >
                                <RotateCcw className="h-3 w-3" />
                                {isKa ? 'დაბრუნება' : 'Revert'}
                              </button>
                            </div>
                            <div className="text-[var(--qg-text)]">{rev.text || '(empty)'}</div>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {/* Gemini AI & Review Tab */}
                  {contextTab === 'gemini' && (
                    <div className="space-y-3 text-xs">
                      <div className="space-y-2 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 font-semibold text-[var(--qg-text)]">
                            <Sparkles className="h-3.5 w-3.5 text-[var(--qg-accent)]" />
                            <span>{settings.aiProvider === 'gemini' ? 'Google Gemini' : isKa ? 'ლოკალური AI' : 'Local AI'}</span>
                          </span>
                          <span className="font-mono text-[10px] text-[var(--qg-accent-soft)]">
                            {activeGeminiModel}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => void handleLocalAiTranslate()}
                            disabled={aiBusy || translationMode === 'manual'}
                            className="qg-btn-primary inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] disabled:opacity-40"
                          >
                            <Sparkles className="h-3 w-3" />
                            <span>{aiBusy ? (isKa ? 'ითარგმნება…' : 'Translating…') : (isKa ? 'თარგმნა' : 'Translate')}</span>
                          </button>
                          {settings.aiProvider === 'gemini' && (
                            <button
                              type="button"
                              onClick={() => void handleReviewWithGemini()}
                              disabled={reviewBusy || !activeEntry.translatedText.trim()}
                              className="qg-btn-ghost flex-1 rounded-md px-2.5 py-1.5 text-[11px] font-medium disabled:opacity-40"
                            >
                              {reviewBusy ? (isKa ? 'მოწმდება…' : 'Reviewing…') : (isKa ? 'შემოწმება' : 'Review')}
                            </button>
                          )}
                        </div>
                        {onNavigate && (
                          <button
                            type="button"
                            onClick={() => onNavigate('models')}
                            className="text-[10px] font-medium text-[var(--qg-accent-soft)] hover:underline"
                          >
                            {isKa ? 'მოდელებისა და პარამეტრების მართვა →' : 'Configure models & fallbacks →'}
                          </button>
                        )}
                      </div>

                      {!activeEntry.reviewSuggestion ? (
                        <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-[11px] text-[var(--qg-text-muted)]">
                          {isKa
                            ? 'გაუშვით Gemini-ის მეორე შემოწმება აზრის, ბუნებრიობის, გრამატიკის, პერსონაჟის ხმის და ცვლადების შესამოწმებლად.'
                            : 'Run a second-pass Gemini review to verify meaning, natural Georgian phrasing, grammar, character voice, glossary terms, and placeholders.'}
                        </div>
                      ) : (
                        <div className="space-y-2.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
                          <div className="flex items-center justify-between text-[10px] text-[var(--qg-text-muted)]">
                            <span className="font-mono">{activeEntry.reviewSuggestion.model}</span>
                            <span className={activeEntry.reviewSuggestion.hasIssue ? 'text-[var(--qg-warning)]' : 'text-[var(--qg-success)]'}>
                              {activeEntry.reviewSuggestion.hasIssue
                                ? isKa ? 'გაუმჯობესების შეთავაზება' : 'Suggestion available'
                                : isKa ? 'შენიშვნა არ არის' : 'No issues found'}
                            </span>
                          </div>
                          {activeEntry.reviewSuggestion.warnings.map((w, i) => (
                            <div key={i} className="text-[11px] text-[var(--qg-warning)]">• {w}</div>
                          ))}
                          {activeEntry.reviewSuggestion.suggestions.map((s, i) => (
                            <div key={i} className="text-[11px] text-[var(--qg-text-secondary)]">→ {s}</div>
                          ))}
                          {activeEntry.reviewSuggestion.suggestedTranslation && (
                            <div className="space-y-2 border-t border-[var(--qg-border)] pt-2">
                              <div className="text-[10px] font-medium text-[var(--qg-accent-soft)]">
                                {isKa ? 'შეთავაზება' : 'Suggested Improvement'}
                              </div>
                              <div className="rounded-md border border-[var(--qg-accent)]/35 bg-[var(--qg-surface)] p-2 text-[var(--qg-text)]">
                                {activeEntry.reviewSuggestion.suggestedTranslation}
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    applyEditedText(
                                      activeEntry,
                                      activeEntry.reviewSuggestion!.suggestedTranslation!,
                                      'gemini',
                                    );
                                    onUpdateEntry(activeEntry.id, { reviewSuggestion: undefined, status: 'verified' }, true);
                                  }}
                                  className="rounded-md bg-[var(--qg-success)] px-2.5 py-1 text-[11px] font-semibold text-[var(--qg-accent-contrast)] hover:brightness-105"
                                >
                                  {isKa ? 'მიღება' : 'Approve'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onUpdateEntry(activeEntry.id, { reviewSuggestion: undefined })}
                                  className="qg-btn-ghost rounded-md px-2.5 py-1 text-[11px]"
                                >
                                  {isKa ? 'უარყოფა' : 'Reject'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {(sessionUsage.input > 0 || sessionUsage.output > 0) && (
                        <div className="space-y-1 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2.5 font-mono text-[10px] tabular-nums text-[var(--qg-text-muted)]">
                          <div className="font-sans text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-secondary)]">
                            {isKa ? 'სესიის სტატისტიკა' : 'Session Metrics'}
                          </div>
                          <div>
                            {sessionUsage.activeModel ? `${sessionUsage.activeModel} · ` : ''}
                            {sessionUsage.stringsPerSec > 0 ? `${sessionUsage.stringsPerSec} str/s` : ''}
                          </div>
                          <div>
                            {sessionUsage.requests} req · {sessionUsage.input} in · {sessionUsage.output} out
                          </div>
                          {(sessionUsage.cached > 0 || sessionUsage.dedupSaved > 0 || sessionUsage.fallbackCount > 0) && (
                            <div>
                              {sessionUsage.cached > 0 ? `${sessionUsage.cached} cached ` : ''}
                              {sessionUsage.dedupSaved > 0 ? `${sessionUsage.dedupSaved} dedup ` : ''}
                              {sessionUsage.fallbackCount > 0 ? `${sessionUsage.fallbackCount} fallback` : ''}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </aside>
            </>
          )}
        </div>
      )}

      {/* Always-mounted hidden file inputs for unified Exp/Imp modal */}
      <input ref={fileInputRef} type="file" accept=".csv" className="hidden" onChange={(e) => void handleImportCsv(e)} />
      <input
        ref={glossaryImportRef}
        type="file"
        accept=".json,.csv"
        className="hidden"
        onChange={(e) => void handleImportGlossaryFile(e)}
      />

      <ExpImpModal
        open={expImpOpen}
        lang={lang}
        projectName={project.name}
        entryCount={entries.length}
        glossaryCount={glossary.length}
        onClose={() => setExpImpOpen(false)}
        onExportCsv={() =>
          triggerFileDownload(
            `${project.name.replace(/\s+/g, '_')}_ka.csv`,
            exportTranslationsToCsv(entries),
            'text/csv;charset=utf-8',
          )
        }
        onExportPo={() =>
          triggerFileDownload(
            `${project.name.replace(/\s+/g, '_')}_ka.po`,
            exportTranslationsToPo(entries, project.name),
          )
        }
        onExportBundle={() =>
          triggerFileDownload(
            `${project.name.replace(/\s+/g, '_')}.qartuproj.json`,
            exportProjectBundle(project, entries, glossary),
            'application/json',
          )
        }
        onExportGlossary={() =>
          triggerFileDownload(
            `${project.name.replace(/\s+/g, '_')}_glossary.json`,
            JSON.stringify(glossary, null, 2),
            'application/json',
          )
        }
        onTriggerImportCsv={() => fileInputRef.current?.click()}
        onTriggerImportGlossary={() => glossaryImportRef.current?.click()}
      />

      <EditorContextMenu
        lang={lang}
        menu={contextMenu}
        canCustomUndo={undoStack.length > 0}
        canCustomRedo={redoStack.length > 0}
        onCustomUndo={handleUndo}
        onCustomRedo={handleRedo}
        onEntryAction={handleContextMenuEntryAction}
        onClose={() => setContextMenu(null)}
      />
    </div>
  );
}
