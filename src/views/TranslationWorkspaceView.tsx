import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderPlus,
  History,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Redo2,
  Replace,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Undo2,
  Upload,
  Users,
} from 'lucide-react';
import type {
  AppSettings,
  CharacterProfile,
  GameProject,
  GlossaryTerm,
  InterfaceLang,
  NavSection,
  TranslationEntry,
  TranslationMemoryEntry,
  TranslationMode,
  TranslationStatus,
} from '../shared/types';
import { MODE_LABELS, PROFILE_LABELS, STATUS_LABELS } from '../shared/i18n';
import { buildLocalAIPrompt, findTranslationMemoryMatches } from '../shared/georgianQuality';
import { buildContextAwareBatches, DEFAULT_GEMINI_FALLBACK_ORDER } from '../shared/geminiPrompts';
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

interface TranslationWorkspaceViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  project: GameProject | null;
  entries: TranslationEntry[];
  glossary: GlossaryTerm[];
  characters: CharacterProfile[];
  tmEntries: TranslationMemoryEntry[];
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
  onOpenWizard: () => void;
  onNavigate?: (section: NavSection) => void;
  focusEntryId?: string | null;
  focusFilterErrors?: boolean;
  onClearFocus?: () => void;
}

const PAGE_SIZE = 50;

export function TranslationWorkspaceView({
  lang,
  isDesktop,
  project,
  entries,
  glossary,
  characters,
  tmEntries,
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
  onOpenWizard,
  onNavigate,
  focusEntryId,
  focusFilterErrors,
  onClearFocus,
}: TranslationWorkspaceViewProps) {
  const isKa = lang === 'ka';
  const [viewLayout, setViewLayout] = useState<'split' | 'table'>('split');
  const [focusMode, setFocusMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [showReplace, setShowReplace] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | TranslationStatus | 'bookmarked' | 'errors' | 'variables' | 'review'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'key' | 'status' | 'source'>('key');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string>(entries[0]?.id ?? '');
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [translationMode, setTranslationMode] = useState<TranslationMode>(settings.defaultTranslationMode);
  const [contextTab, setContextTab] = useState<'review' | 'tm' | 'glossary' | 'characters' | 'history'>('review');

  const [aiStatusMsg, setAiStatusMsg] = useState<string | null>(null);
  const [aiErrorMsg, setAiErrorMsg] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchPaused, setBatchPaused] = useState(false);
  const [batchDoneCount, setBatchDoneCount] = useState(0);
  const [batchTotalCount, setBatchTotalCount] = useState(0);
  const [failedBatchIds, setFailedBatchIds] = useState<string[]>([]);
  const [sessionUsage, setSessionUsage] = useState<{ input: number; output: number; cached: number }>({
    input: 0,
    output: 0,
    cached: 0,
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
  } | null>(null);
  const [activeTokenCount, setActiveTokenCount] = useState<number | null>(null);

  const [undoStack, setUndoStack] = useState<Array<{ id: string; prev: string; next: string }>>([]);
  const [redoStack, setRedoStack] = useState<Array<{ id: string; prev: string; next: string }>>([]);

  const batchStopRef = useRef(false);
  const batchPauseRef = useRef(false);
  const activeJobIdRef = useRef<string | null>(null);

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
  }, [searchQuery, statusFilter, categoryFilter, sortBy, project?.id]);

  useEffect(() => {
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
    }
    if (focusEntryId && entries.some((e) => e.id === focusEntryId)) {
      setSelectedId(focusEntryId);
      setStatusFilter('all');
      setSearchQuery('');
      setCategoryFilter('all');
    }
    onClearFocus?.();
  }, [focusEntryId, focusFilterErrors, entries, onClearFocus]);

  const filteredEntries = useMemo(() => {
    const base = entries.filter((e) => {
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
  }, [entries, statusFilter, categoryFilter, searchQuery, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const pagedEntries = filteredEntries.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const activeEntry = useMemo(
    () => entries.find((e) => e.id === selectedId) ?? filteredEntries[0] ?? null,
    [entries, selectedId, filteredEntries],
  );
  const activeIndex = activeEntry ? filteredEntries.findIndex((e) => e.id === activeEntry.id) : -1;

  const tmMatches = useMemo(
    () => (activeEntry ? findTranslationMemoryMatches(activeEntry.sourceText, tmEntries, 5, 40) : []),
    [activeEntry, tmEntries],
  );

  const activeTokens = useMemo(
    () => (activeEntry ? extractProtectedTokens(activeEntry.sourceText) : []),
    [activeEntry],
  );

  const totalCount = entries.length;
  const translatedCount = entries.filter((e) => e.status === 'translated' || e.status === 'verified').length;
  const aiDraftCount = entries.filter((e) => e.status === 'ai_draft').length;
  const errorCount = entries.filter((e) => e.validationWarnings.some((w) => w.severity === 'error')).length;
  const pct = totalCount > 0 ? Math.round((translatedCount / totalCount) * 100) : 0;

  const jumpRelative = (delta: number) => {
    if (filteredEntries.length === 0) return;
    const nextIdx = Math.max(0, Math.min(filteredEntries.length - 1, activeIndex + delta));
    setSelectedId(filteredEntries[nextIdx].id);
    setPage(Math.floor(nextIdx / PAGE_SIZE) + 1);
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
    const loadCheckpoint = async () => {
      if (isDesktop && window.qartuAPI?.dbGetCheckpoint) {
        try {
          const cp = await window.qartuAPI.dbGetCheckpoint(project.id);
          if (!cancelled && cp && cp.queueIds?.length > 0) {
            const completedSet = new Set(cp.completedIds ?? []);
            const remainingIds = cp.queueIds.filter((id) => !completedSet.has(id));
            if (remainingIds.length > 0) {
              setSavedCheckpoint({
                projectId: project.id,
                remainingIds,
                completedCount: completedSet.size,
                totalCount: cp.queueIds.length,
                activeModel: cp.activeModel,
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
          };
          if (parsed.projectId === project.id && Array.isArray(parsed.remainingIds) && parsed.remainingIds.length > 0) {
            setSavedCheckpoint(parsed);
            return;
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
  }, [project?.id, isDesktop]);

  if (!project) {
    return (
      <div className="flex h-[calc(100vh-56px)] flex-col items-center justify-center p-8 text-center">
        <FolderPlus className="mb-4 h-12 w-12 text-[#38BDF8]/80" />
        <h2 className="text-base font-semibold text-white">
          {isKa ? 'ჯერ არ არის არჩეული პროექტი' : 'No active project selected'}
        </h2>
        <p className="mt-2 max-w-md text-xs text-slate-400">
          {isKa
            ? 'შემოიტანე თამაშის საქაღალდე ან ლოკალიზაციის ფაილი თარგმნის დასაწყებად.'
            : 'Import a real game folder or localization file to open the translation workspace.'}
        </p>
        <button
          onClick={onOpenWizard}
          className="mt-5 rounded-lg bg-[#38BDF8] px-5 py-2.5 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC]"
        >
          {isKa ? 'თამაშის / ფაილის დამატება' : 'Add Game / File'}
        </button>
      </div>
    );
  }

  const activeGeminiModel = settings.geminiModelId || 'gemini-3.8-flash';

  const getOrderedFallbackModels = (primaryModel: string): string[] => {
    if (settings.geminiFallbackPolicy !== 'fallback_to_backup') return [];
    const list = settings.geminiFallbackOrder?.length
      ? settings.geminiFallbackOrder
      : DEFAULT_GEMINI_FALLBACK_ORDER;
    const enabled = list.filter((m) => m.enabled).map((m) => m.id);
    if (settings.geminiBackupModelId && !enabled.includes(settings.geminiBackupModelId)) {
      enabled.push(settings.geminiBackupModelId);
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
      const next = { projectId, ...data };
      localStorage.setItem(`qartugame_checkpoint_${projectId}`, JSON.stringify(next));
      if (isDesktop && window.qartuAPI?.dbSaveCheckpoint) {
        void window.qartuAPI.dbSaveCheckpoint(projectId, {
          projectId,
          jobId: activeJobIdRef.current || `batch_${Date.now()}`,
          queueIds: data.remainingIds,
          completedIds: [],
          failedIds: [],
          activeModel: data.activeModel,
          paused: false,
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
      .filter((m) => m.approved && m.targetText.trim())
      .slice(0, 10)
      .map((m) => ({ sourceText: m.sourceText, targetText: m.targetText }));

  const translateSingleWithOllama = async (entry: TranslationEntry): Promise<{ ok: boolean; error?: string }> => {
    const protectedRes = protectTokens(entry.sourceText);
    const charProf = entry.speaker
      ? characters.find((c) => c.name.toLowerCase() === entry.speaker!.toLowerCase())
      : undefined;
    const topTm = findTranslationMemoryMatches(entry.sourceText, tmEntries, 1, 70)[0];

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
  ): Promise<{
    ok: boolean;
    error?: string;
    failedIds: string[];
    modelUsed: string;
    translatedMap: Record<string, string>;
    fallbackNotice?: string;
  }> => {
    const modelToUse = overrideModel || activeGeminiModel;
    const fallbackModels = overrideModel ? [] : getOrderedFallbackModels(modelToUse);
    const jobId = `gem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    activeJobIdRef.current = jobId;

    const res = await runGeminiBatchTranslate({
      jobId,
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
      approvedExamples: getApprovedExamples(),
    });

    if (activeJobIdRef.current === jobId) activeJobIdRef.current = null;

    if (res.usage) {
      setSessionUsage((u) => ({
        input: u.input + (res.usage?.inputTokens ?? 0),
        output: u.output + (res.usage?.outputTokens ?? 0),
        cached: u.cached + (res.usage?.cachedTokens ?? 0),
      }));
    }

    const usedModel = res.model || modelToUse;
    const fallbackNotice = res.fallbackLog?.length
      ? res.fallbackLog.map((f) => (isKa ? f.reasonKa : f.reasonEn)).join(' ')
      : undefined;

    if (!res.ok) {
      return {
        ok: false,
        error: res.error ?? 'Gemini translation failed.',
        failedIds: batchEntries.map((e) => e.id),
        modelUsed: usedModel,
        translatedMap: {},
        fallbackNotice,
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

    return { ok: true, failedIds, modelUsed: usedModel, translatedMap, fallbackNotice };
  };

  const handleLocalAiTranslate = async (overrideModel?: string) => {
    if (!activeEntry) return;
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
      const res = await translateEntriesWithGemini([activeEntry], targetModel);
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
          await handleLocalAiTranslate(settings.geminiBackupModelId);
          return;
        }
        if (settings.geminiFallbackPolicy === 'ask' && canOfferBackup) {
          setPendingFallback({
            failedModel: targetModel,
            backupModel: settings.geminiBackupModelId,
            error: res.error ?? 'Model request failed.',
            queueIds: [activeEntry.id],
          });
        }
        setAiErrorMsg(res.error ?? 'Gemini translation failed.');
        return;
      }

      setAiStatusMsg(
        res.fallbackNotice
          ? `${res.fallbackNotice} (${res.modelUsed})`
          : isKa
            ? `Google Gemini (${res.modelUsed}) დრაფტი ჩასმულია.`
            : `Google Gemini (${res.modelUsed}) draft inserted.`,
      );
      setAiBusy(false);

      if (settings.geminiAutoReview && activeEntry.category === 'dialogue') {
        const updatedText = res.translatedMap[activeEntry.id];
        if (updatedText) {
          void handleReviewWithGemini(updatedText);
        }
      }
      return;
    }

    const res = await translateSingleWithOllama(activeEntry);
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
    setContextTab('review');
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
        input: u.input + (review.usage?.inputTokens ?? 0),
        output: u.output + (review.usage?.outputTokens ?? 0),
        cached: u.cached + (review.usage?.cachedTokens ?? 0),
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
    setBatchRunning(true);
    setBatchPaused(false);
    setBatchDoneCount(0);
    setBatchTotalCount(queue.length);
    setFailedBatchIds([]);
    setPendingFallback(null);
    setAiStatusMsg(null);
    setAiErrorMsg(null);

    if (settings.aiProvider === 'gemini') {
      let currentModel = overrideModel || activeGeminiModel;
      const batches = buildContextAwareBatches(queue, settings.aiBatchSize || 12);
      const concurrency = Math.max(1, Math.min(4, settings.aiConcurrency || 1));
      const allFailed: string[] = [];
      let completed = 0;
      let latestFallbackNotice: string | null = null;

      for (let i = 0; i < batches.length; i += concurrency) {
        if (batchStopRef.current) {
          const remainingIds = batches.slice(i).flat().map((e) => e.id);
          persistBatchCheckpoint(project.id, {
            remainingIds,
            completedCount: completed,
            totalCount: queue.length,
            activeModel: currentModel,
          });
          break;
        }
        while (batchPauseRef.current && !batchStopRef.current) {
          await new Promise((r) => setTimeout(r, 250));
        }
        if (batchStopRef.current) {
          const remainingIds = batches.slice(i).flat().map((e) => e.id);
          persistBatchCheckpoint(project.id, {
            remainingIds,
            completedCount: completed,
            totalCount: queue.length,
            activeModel: currentModel,
          });
          break;
        }

        const slice = batches.slice(i, i + concurrency);
        const batchResponses = await Promise.all(
          slice.map((batch) => translateEntriesWithGemini(batch, overrideModel ? currentModel : undefined)),
        );

        let fatalError: string | null = null;
        batchResponses.forEach((r, idx) => {
          allFailed.push(...r.failedIds);
          if (r.fallbackNotice) latestFallbackNotice = r.fallbackNotice;
          if (r.ok && r.modelUsed) currentModel = r.modelUsed;
          if (!r.ok && r.error) fatalError = r.error;
          completed += slice[idx].length;
        });

        setBatchDoneCount(Math.min(completed, queue.length));
        setFailedBatchIds([...allFailed]);
        if (latestFallbackNotice) {
          setAiStatusMsg(latestFallbackNotice);
        }

        const remainingIds = batches.slice(i + concurrency).flat().map((e) => e.id);
        persistBatchCheckpoint(project.id, remainingIds.length > 0 ? {
          remainingIds,
          completedCount: Math.min(completed, queue.length),
          totalCount: queue.length,
          activeModel: currentModel,
        } : null);

        if (fatalError && !batchStopRef.current) {
          const retryIds = batches.slice(i).flat().map((e) => e.id);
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
          break;
        }
      }

      setBatchRunning(false);
      setBatchPaused(false);
      if (batchStopRef.current) {
        setAiStatusMsg(isKa ? 'პაკეტური თარგმნა გაჩერდა — პროგრესი შენახულია გასაგრძელებლად.' : 'Batch paused/cancelled — checkpoint saved to resume.');
      } else if (allFailed.length === 0) {
        persistBatchCheckpoint(project.id, null);
        setAiStatusMsg(
          latestFallbackNotice
            ? `${latestFallbackNotice} · ${isKa ? `დასრულდა (${queue.length})` : `Completed (${queue.length})`}`
            : isKa
              ? `Gemini პაკეტური თარგმნა დასრულდა (${queue.length}).`
              : `Gemini batch complete (${queue.length} strings).`,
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
    if (activeJobIdRef.current) {
      void cancelGeminiRequest(activeJobIdRef.current);
      activeJobIdRef.current = null;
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

  return (
    <div className="flex h-[calc(100vh-56px)] flex-col overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#212C42] bg-[#0E131F] px-4 py-2">
        <div className="flex min-w-0 items-center gap-3 text-xs">
          <span className="truncate font-semibold text-white">{project.name}</span>
          <span className="hidden font-mono tabular-nums text-slate-300 sm:inline">
            {translatedCount}/{totalCount} ({pct}%)
          </span>
          {aiDraftCount > 0 && (
            <span className="hidden text-violet-300 tabular-nums md:inline">
              · AI: {aiDraftCount}
            </span>
          )}
          {errorCount > 0 && (
            <span className="font-medium text-red-400 tabular-nums">
              · {isKa ? `შეცდომა: ${errorCount}` : `Errors: ${errorCount}`}
            </span>
          )}
          {savedIndicator && (
            <span className="flex items-center gap-1 text-emerald-400">
              <Check className="h-3.5 w-3.5" />
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={translationMode}
            onChange={(e) => setTranslationMode(e.target.value as TranslationMode)}
            className="rounded-md border border-[#232F46] bg-[#0B0F17] px-2 py-1 text-[11px] text-slate-200 focus:border-[#38BDF8] focus:outline-none"
          >
            {(Object.keys(MODE_LABELS) as TranslationMode[]).map((m) => (
              <option key={m} value={m}>{MODE_LABELS[m][lang]}</option>
            ))}
          </select>

          <button
            onClick={() => setViewLayout((v) => (v === 'split' ? 'table' : 'split'))}
            className="rounded-md border border-[#232F46] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-[#172033]"
          >
            {viewLayout === 'split' ? (isKa ? 'ცხრილი' : 'Table') : (isKa ? 'რედაქტორი' : 'Split')}
          </button>

          <button
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            className="rounded-md border border-[#232F46] p-1 text-slate-300 hover:bg-[#172033] disabled:opacity-30"
            title={isKa ? 'დაბრუნება (Undo)' : 'Undo'}
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            className="rounded-md border border-[#232F46] p-1 text-slate-300 hover:bg-[#172033] disabled:opacity-30"
            title={isKa ? 'გამეორება (Redo)' : 'Redo'}
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          {!batchRunning ? (
            <button
              onClick={() => void handleStartBatch()}
              disabled={translationMode === 'manual'}
              className="flex items-center gap-1 rounded-md border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-2.5 py-1 text-[11px] font-medium text-[#38BDF8] hover:bg-[#38BDF8]/20 disabled:opacity-40"
            >
              <Sparkles className="h-3 w-3" />
              <span>
                {checkedIds.size > 0
                  ? `Gemini (${checkedIds.size})`
                  : isKa
                    ? 'პაკეტური Gemini'
                    : 'Batch Gemini'}
              </span>
            </button>
          ) : (
            <div className="flex items-center gap-1 text-[11px]">
              <span className="font-mono text-[#38BDF8] tabular-nums">{batchDoneCount}/{batchTotalCount}</span>
              <button
                onClick={() => {
                  batchPauseRef.current = !batchPauseRef.current;
                  setBatchPaused(batchPauseRef.current);
                }}
                className="rounded border border-[#2E3D5A] p-1 text-slate-200 hover:bg-[#172033]"
                aria-label="Pause batch"
              >
                {batchPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
              </button>
              <button
                onClick={handleCancelBatch}
                className="rounded border border-red-500/40 p-1 text-red-300 hover:bg-red-500/10"
                aria-label="Cancel batch"
              >
                <Square className="h-3 w-3" />
              </button>
            </div>
          )}

          {savedCheckpoint && !batchRunning && (
            <div className="flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200">
              <span>
                {isKa
                  ? `დარჩენილია ${savedCheckpoint.remainingIds.length} სტრიქონი`
                  : `${savedCheckpoint.remainingIds.length} pending`}
              </span>
              <button
                onClick={() => void handleStartBatch(savedCheckpoint.remainingIds)}
                className="font-semibold text-[#38BDF8] hover:underline"
              >
                {isKa ? 'გაგრძელება' : 'Resume'}
              </button>
              <button
                onClick={() => persistBatchCheckpoint(project.id, null)}
                className="text-slate-400 hover:text-white"
                aria-label="Discard checkpoint"
              >
                ×
              </button>
            </div>
          )}

          {failedBatchIds.length > 0 && !batchRunning && (
            <button
              onClick={() => void handleStartBatch(failedBatchIds)}
              className="rounded-md border border-red-500/40 bg-red-500/15 px-2 py-1 text-[11px] text-red-200 hover:bg-red-500/25"
            >
              {isKa ? `გამეორება (${failedBatchIds.length})` : `Retry Failed (${failedBatchIds.length})`}
            </button>
          )}

          <input ref={fileInputRef} type="file" accept=".csv" className="hidden" onChange={(e) => void handleImportCsv(e)} />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1 rounded-md border border-[#232F46] px-2 py-1 text-[11px] text-slate-300 hover:bg-[#172033]"
            title="Import CSV"
          >
            <Upload className="h-3 w-3" />
            <span className="hidden sm:inline">CSV</span>
          </button>
          <button
            onClick={() => triggerFileDownload(`${project.name.replace(/\s+/g, '_')}_ka.csv`, exportTranslationsToCsv(entries), 'text/csv;charset=utf-8')}
            className="flex items-center gap-1 rounded-md border border-[#232F46] px-2 py-1 text-[11px] text-slate-300 hover:bg-[#172033]"
            title="Export CSV"
          >
            <Download className="h-3 w-3" />
            <span>CSV</span>
          </button>
          <button
            onClick={() => triggerFileDownload(`${project.name.replace(/\s+/g, '_')}_ka.po`, exportTranslationsToPo(entries, project.name))}
            className="rounded-md border border-[#232F46] px-2 py-1 text-[11px] text-slate-300 hover:bg-[#172033]"
          >
            PO
          </button>
          <button
            onClick={() =>
              triggerFileDownload(
                `${project.name.replace(/\s+/g, '_')}.qartuproj.json`,
                exportProjectBundle(project, entries, glossary),
                'application/json',
              )
            }
            className="hidden rounded-md border border-[#232F46] px-2 py-1 text-[11px] text-slate-300 hover:bg-[#172033] md:inline-block"
          >
            .qartuproj
          </button>
          <button
            onClick={() => setFocusMode((f) => !f)}
            className="flex items-center gap-1 rounded-md bg-[#172033] px-2.5 py-1 text-[11px] font-medium text-[#38BDF8] hover:bg-[#1C273D]"
          >
            {focusMode ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
            <span>{isKa ? 'ფოკუსი' : 'Focus'}</span>
          </button>
        </div>
      </div>

      {/* Main Content */}
      {focusMode && activeEntry ? (
        <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto bg-[#0B0F17] p-6">
          <div className="w-full max-w-3xl space-y-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="font-mono">{activeEntry.sourceKey} · {activeIndex + 1} / {filteredEntries.length}</span>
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
              className="rounded-xl border border-[#212C42] bg-[#111724] p-6 text-lg leading-relaxed text-slate-100 select-text"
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
              className="w-full rounded-xl border border-[#2E3D5A] bg-[#0E131F] p-5 text-lg leading-relaxed text-white focus:border-[#38BDF8] focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button onClick={() => jumpRelative(-1)} className="rounded-lg border border-[#2E3D5A] px-4 py-2 text-xs text-slate-200 hover:bg-[#172033]">
                  {isKa ? 'წინა' : 'Previous'}
                </button>
                <button onClick={() => jumpRelative(1)} className="rounded-lg border border-[#2E3D5A] px-4 py-2 text-xs text-slate-200 hover:bg-[#172033]">
                  {isKa ? 'შემდეგი' : 'Next'}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void handleLocalAiTranslate()}
                  disabled={aiBusy || translationMode === 'manual'}
                  className="flex items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/10 px-4 py-2 text-xs font-medium text-violet-300 disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{settings.aiProvider === 'gemini' ? `Gemini (${activeGeminiModel})` : isKa ? 'ლოკალური AI' : 'Local AI'}</span>
                </button>
                <button
                  onClick={() => {
                    onUpdateEntry(activeEntry.id, { status: 'verified' }, true);
                    onSaveToTm(activeEntry);
                    jumpRelative(1);
                  }}
                  className="rounded-lg bg-emerald-500 px-5 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-emerald-400"
                >
                  {isKa ? 'დადასტურება და შემდეგი' : 'Approve & Next'}
                </button>
              </div>
            </div>
            {aiErrorMsg && <p className="text-xs text-red-300">{aiErrorMsg}</p>}
            {aiStatusMsg && <p className="text-xs text-emerald-300">{aiStatusMsg}</p>}
          </div>
        </div>
      ) : viewLayout === 'table' ? (
        <div className="flex flex-1 min-h-0 flex-col bg-[#0B0F17]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#212C42] bg-[#0E131F] px-4 py-2 text-xs">
            <div className="flex items-center gap-2">
              <input
                ref={searchRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onContextMenu={(ev) => setContextMenu(buildContextMenuFromEvent(ev))}
                placeholder={isKa ? 'ძებნა…' : 'Search…'}
                className="w-56 rounded border border-[#232F46] bg-[#0B0F17] px-2.5 py-1 text-xs text-white"
              />
              <button
                onClick={() => setShowReplace((s) => !s)}
                className="rounded border border-[#232F46] px-2 py-1 text-[11px] text-slate-300 hover:bg-[#172033]"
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
                    className="w-40 rounded border border-[#232F46] bg-[#0B0F17] px-2 py-1 text-xs text-white"
                  />
                  <button
                    onClick={handleFindReplaceAll}
                    className="rounded bg-[#38BDF8] px-2.5 py-1 text-[11px] font-semibold text-[#0B0F17]"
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
                className="rounded border border-[#232F46] bg-[#0B0F17] px-2 py-1 text-[11px] text-slate-300"
              >
                <option value="key">Sort: ID</option>
                <option value="status">Sort: Status</option>
                <option value="source">Sort: Source</option>
              </select>
              <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded border border-[#232F46] p-1 text-slate-300 disabled:opacity-40">
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="font-mono text-[11px] tabular-nums text-slate-400">{page} / {totalPages}</span>
              <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="rounded border border-[#232F46] p-1 text-slate-300 disabled:opacity-40">
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-[#212C42] bg-[#111724] text-[10px] uppercase text-slate-400">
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
                      className="h-3.5 w-3.5 accent-[#38BDF8]"
                    />
                  </th>
                  <th className="w-36 px-3 py-2">ID</th>
                  <th className="w-28 px-3 py-2">Speaker</th>
                  <th className="w-24 px-3 py-2">Category</th>
                  <th className="px-3 py-2">{isKa ? 'ორიგინალი' : 'Original'}</th>
                  <th className="px-3 py-2">{isKa ? 'ქართული თარგმანი' : 'Georgian'}</th>
                  <th className="w-32 px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#182132]">
                {pagedEntries.map((entry) => {
                  const hasErr = entry.validationWarnings.some((w) => w.severity === 'error');
                  return (
                    <tr key={entry.id} className="align-top hover:bg-[#111724]">
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          checked={checkedIds.has(entry.id)}
                          onChange={() => toggleChecked(entry.id)}
                          className="h-3.5 w-3.5 accent-[#38BDF8]"
                        />
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-400 break-all">{entry.sourceKey}</td>
                      <td className="px-3 py-2 text-[11px] text-slate-400">{entry.speaker ?? '—'}</td>
                      <td className="px-3 py-2 text-[11px] text-slate-500 capitalize">{entry.category}</td>
                      <td
                        onContextMenu={(ev) =>
                          setContextMenu(
                            buildContextMenuFromEvent(ev, {
                              entry,
                              readOnlyText: entry.sourceText,
                            }),
                          )
                        }
                        className="px-3 py-2 text-slate-200 whitespace-pre-wrap select-text"
                      >
                        {entry.sourceText}
                      </td>
                      <td className="px-3 py-2">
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
                          className="w-full rounded border border-[#232F46] bg-[#0E131F] px-2 py-1 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                        />
                      </td>
                      <td className="px-3 py-2 text-[11px]">
                        <span className={hasErr ? 'text-red-400 font-medium' : entry.status === 'verified' ? 'text-emerald-400' : 'text-slate-400'}>
                          {hasErr ? (isKa ? 'შეცდომა' : 'Error') : STATUS_LABELS[entry.status][lang]}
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
        <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[230px_1fr_390px]">
          {/* Left Panel: Filters */}
          <aside className="hidden min-h-0 flex-col space-y-5 overflow-y-auto border-r border-[#212C42] bg-[#0E131F] p-4 lg:flex">
            <div className="space-y-1.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  ref={searchRef}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onContextMenu={(ev) => setContextMenu(buildContextMenuFromEvent(ev))}
                  placeholder={isKa ? 'ძებნა (Ctrl+F)' : 'Search (Ctrl+F)'}
                  className="w-full rounded-lg border border-[#212C42] bg-[#0B0F17] py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
              <button
                onClick={() => setShowReplace((s) => !s)}
                className="flex items-center gap-1.5 text-[11px] text-slate-400 hover:text-white"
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
                    className="w-full rounded border border-[#232F46] bg-[#0B0F17] px-2 py-1 text-[11px] text-white"
                  />
                  <button
                    onClick={handleFindReplaceAll}
                    className="w-full rounded bg-[#172033] py-1 text-[11px] font-medium text-[#38BDF8] hover:bg-[#1C273D]"
                  >
                    {isKa ? 'ყველას ჩანაცვლება' : 'Replace All'}
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-1">
              <div className="mb-1.5 text-[11px] font-medium text-slate-500">
                {isKa ? 'სტატუსი' : 'Status Filter'}
              </div>
              {(
                [
                  { id: 'all', label: isKa ? 'ყველა' : 'All', count: entries.length },
                  { id: 'untranslated', label: isKa ? 'უთარგმნელი' : 'Untranslated', count: entries.filter((e) => e.status === 'untranslated').length },
                  { id: 'ai_draft', label: isKa ? 'AI ნათარგმნი' : 'AI Translated', count: aiDraftCount },
                  { id: 'review', label: isKa ? 'შეთავაზებით' : 'AI Suggestions', count: entries.filter((e) => e.reviewSuggestion?.hasIssue).length },
                  { id: 'needs_review', label: isKa ? 'გადასამოწმებელი' : 'Needs Review', count: entries.filter((e) => e.status === 'needs_review').length },
                  { id: 'errors', label: isKa ? 'შეცდომები' : 'Token Errors', count: errorCount },
                  { id: 'variables', label: isKa ? 'ცვლადები' : 'With Variables', count: entries.filter((e) => extractProtectedTokens(e.sourceText).length > 0).length },
                  { id: 'bookmarked', label: isKa ? 'ჩანიშნული' : 'Bookmarked', count: entries.filter((e) => e.bookmarked).length },
                  { id: 'verified', label: isKa ? 'დამტკიცებული' : 'Approved', count: entries.filter((e) => e.status === 'verified').length },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  onClick={() => setStatusFilter(item.id)}
                  className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs transition-colors ${
                    statusFilter === item.id ? 'bg-[#172033] font-medium text-[#38BDF8]' : 'text-slate-400 hover:bg-[#141C2B] hover:text-slate-200'
                  }`}
                >
                  <span className="truncate">{item.label}</span>
                  <span className="font-mono text-[11px] tabular-nums text-slate-500">{item.count}</span>
                </button>
              ))}
            </div>

            <div className="space-y-1 border-t border-[#212C42] pt-3">
              <div className="mb-1.5 text-[11px] font-medium text-slate-500">{isKa ? 'კატეგორია' : 'Category'}</div>
              {['all', 'ui', 'dialogue', 'subtitle', 'quest', 'item', 'tutorial', 'system'].map((cat) => (
                <button
                  key={cat}
                  onClick={() => setCategoryFilter(cat)}
                  className={`flex w-full rounded-md px-2.5 py-1 text-xs capitalize ${
                    categoryFilter === cat ? 'bg-[#172033] font-medium text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {cat === 'all' ? (isKa ? 'ყველა' : 'All') : cat}
                </button>
              ))}
            </div>
          </aside>

          {/* Center Panel: Paginated List */}
          <div className="flex min-h-0 flex-col border-r border-[#212C42] bg-[#0B0F17]">
            <div className="flex-1 overflow-y-auto divide-y divide-[#182132]">
              {pagedEntries.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  {entries.length === 0
                    ? isKa
                      ? 'ამ პროექტში ტექსტური სტრიქონები არ მოიძებნა.'
                      : 'No strings extracted in this project yet.'
                    : isKa
                      ? 'შესაბამისი სტრიქონი ვერ მოიძებნა.'
                      : 'No matching strings.'}
                </div>
              ) : (
                pagedEntries.map((entry) => {
                  const isSel = activeEntry?.id === entry.id;
                  const hasErr = entry.validationWarnings.some((w) => w.severity === 'error');
                  return (
                    <div
                      key={entry.id}
                      onClick={() => setSelectedId(entry.id)}
                      className={`flex cursor-pointer gap-2.5 px-3.5 py-3 text-left transition-colors ${
                        isSel ? 'bg-[#172033]' : 'hover:bg-[#111724]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checkedIds.has(entry.id)}
                        onClick={(ev) => ev.stopPropagation()}
                        onChange={() => toggleChecked(entry.id)}
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#38BDF8]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="truncate font-mono text-slate-400">
                            {entry.sourceKey}
                            {entry.speaker ? ` · ${entry.speaker}` : ''}
                          </span>
                          <span
                            className={`shrink-0 text-[10px] ${
                              hasErr
                                ? 'font-medium text-red-400'
                                : entry.status === 'verified'
                                  ? 'text-emerald-400'
                                  : entry.status === 'ai_draft'
                                    ? 'text-violet-300'
                                    : entry.status === 'translated'
                                      ? 'text-[#38BDF8]'
                                      : 'text-slate-500'
                            }`}
                          >
                            {hasErr ? (isKa ? 'შეცდომა' : 'Error') : STATUS_LABELS[entry.status][lang]}
                          </span>
                        </div>
                        <div className="mt-1 line-clamp-2 text-xs text-slate-300">{entry.sourceText}</div>
                        {entry.translatedText && (
                          <div className="mt-1 line-clamp-2 text-xs text-white/95">{entry.translatedText}</div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {filteredEntries.length > PAGE_SIZE && (
              <div className="flex items-center justify-between border-t border-[#212C42] bg-[#0E131F] px-3 py-1.5 text-[11px] text-slate-400">
                <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="flex items-center gap-1 disabled:opacity-40">
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>{isKa ? 'წინა' : 'Prev'}</span>
                </button>
                <span className="font-mono tabular-nums">
                  {page} / {totalPages} ({filteredEntries.length})
                </span>
                <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="flex items-center gap-1 disabled:opacity-40">
                  <span>{isKa ? 'შემდეგი' : 'Next'}</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Right Panel: Editor & Context */}
          <div className="flex min-h-0 flex-col space-y-4 overflow-y-auto bg-[#111724] p-5">
            {!activeEntry ? (
              <div className="flex flex-1 items-center justify-center text-xs text-slate-500">
                {isKa ? 'აირჩიე სტრიქონი რედაქტირებისთვის.' : 'Select a string to edit.'}
              </div>
            ) : (
              <>
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[11px] text-[#38BDF8]">
                      {activeEntry.namespace}::{activeEntry.sourceKey}
                    </span>
                    <button
                      onClick={() => onUpdateEntry(activeEntry.id, { bookmarked: !activeEntry.bookmarked })}
                      className={`rounded p-1 ${activeEntry.bookmarked ? 'text-amber-400' : 'text-slate-500 hover:text-slate-300'}`}
                      aria-label="Toggle bookmark"
                    >
                      <Bookmark className="h-4 w-4" fill={activeEntry.bookmarked ? 'currentColor' : 'none'} />
                    </button>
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
                    className="rounded-lg border border-[#212C42] bg-[#0B0F17] p-3 text-sm leading-relaxed text-slate-100 whitespace-pre-wrap select-text"
                  >
                    {activeEntry.sourceText}
                  </div>

                  {activeTokens.length > 0 && (
                    <div className="text-[11px] text-slate-400">
                      <span className="font-medium text-slate-300">{isKa ? 'დაცული ცვლადები' : 'Protected tokens'}: </span>
                      <span className="font-mono text-amber-300">{activeTokens.join('  ')}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="text-slate-500">{isKa ? 'მოსაუბრე:' : 'Speaker:'}</span>
                    <select
                      value={activeEntry.speaker ?? ''}
                      onChange={(e) => onUpdateEntry(activeEntry.id, { speaker: e.target.value || undefined })}
                      className="rounded border border-[#232F46] bg-[#0B0F17] px-2 py-0.5 text-[11px] text-slate-200 focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="">{isKa ? '— უცნობი —' : '— None —'}</option>
                      {activeEntry.speaker && !characters.some((c) => c.name === activeEntry.speaker) && (
                        <option value={activeEntry.speaker}>{activeEntry.speaker}</option>
                      )}
                      {characters.map((ch) => (
                        <option key={ch.id} value={ch.name}>{ch.name}</option>
                      ))}
                    </select>
                    <button
                      onClick={() => void handleCountActiveTokens()}
                      className="ml-auto text-[10px] text-slate-400 hover:text-[#38BDF8]"
                    >
                      {activeTokenCount !== null
                        ? `${activeTokenCount} tokens`
                        : isKa ? 'ტოკენები?' : 'Count tokens'}
                    </button>
                  </div>

                  <textarea
                    rows={4}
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
                    placeholder={isKa ? 'ქართული თარგმანი…' : 'Georgian translation…'}
                    className="w-full rounded-lg border border-[#2E3D5A] bg-[#0B0F17] p-3 text-sm leading-relaxed text-white focus:border-[#38BDF8] focus:outline-none"
                  />

                  {activeEntry.validationWarnings.length > 0 && (
                    <div className="space-y-1.5 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs">
                      {activeEntry.validationWarnings.map((w, i) => (
                        <div key={`${w.code}-${i}`} className="flex items-start gap-2 text-red-200">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
                          <span>{isKa ? w.messageKa : w.messageEn}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => void handleLocalAiTranslate()}
                      disabled={aiBusy || translationMode === 'manual'}
                      className="flex items-center gap-1.5 rounded-lg bg-[#38BDF8] px-3 py-1.5 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] disabled:opacity-40"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>
                        {aiBusy
                          ? (isKa ? 'ითარგმნება…' : 'Translating…')
                          : settings.aiProvider === 'gemini'
                            ? (isKa ? 'Gemini თარგმანი' : 'Translate (Gemini)')
                            : (isKa ? 'ლოკალური AI' : 'Local AI')}
                      </span>
                    </button>
                    {settings.aiProvider === 'gemini' && (
                      <button
                        onClick={() => void handleReviewWithGemini()}
                        disabled={reviewBusy || !activeEntry.translatedText.trim()}
                        className="rounded-lg border border-violet-500/40 bg-violet-500/10 px-2.5 py-1.5 text-xs font-medium text-violet-300 hover:bg-violet-500/20 disabled:opacity-40"
                      >
                        {reviewBusy ? (isKa ? 'მოწმდება…' : 'Reviewing…') : (isKa ? 'შემოწმება' : 'Review')}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        onUpdateEntry(activeEntry.id, { status: 'verified' }, true);
                        onSaveToTm(activeEntry);
                        setSavedIndicator(true);
                        window.setTimeout(() => setSavedIndicator(false), 900);
                      }}
                      className="flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-[#0B0F17] hover:bg-emerald-400"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{isKa ? 'დამტკიცება' : 'Approve'}</span>
                    </button>
                    <select
                      value={activeEntry.status}
                      onChange={(e) => onUpdateEntry(activeEntry.id, { status: e.target.value as TranslationStatus }, true)}
                      className="ml-auto rounded-lg border border-[#232F46] bg-[#0B0F17] px-2 py-1.5 text-xs text-slate-200"
                    >
                      {(Object.keys(STATUS_LABELS) as TranslationStatus[]).map((st) => (
                        <option key={st} value={st}>{STATUS_LABELS[st][lang]}</option>
                      ))}
                    </select>
                  </div>

                  {pendingFallback && (
                    <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">
                      <div>
                        {isKa
                          ? `${pendingFallback.failedModel} ვერ გაეშვა: ${pendingFallback.error}. გსურთ გადართვა სარეზერვო მოდელზე (${pendingFallback.backupModel})?`
                          : `${pendingFallback.failedModel} failed: ${pendingFallback.error}. Switch to backup model (${pendingFallback.backupModel})?`}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => {
                            const pf = pendingFallback;
                            setPendingFallback(null);
                            if (pf.queueIds.length === 1) void handleLocalAiTranslate(pf.backupModel);
                            else void handleStartBatch(pf.queueIds, pf.backupModel);
                          }}
                          className="rounded bg-[#38BDF8] px-2.5 py-1 text-[11px] font-semibold text-[#0B0F17]"
                        >
                          {isKa ? `გაგრძელება (${pendingFallback.backupModel})` : `Use ${pendingFallback.backupModel}`}
                        </button>
                        <button
                          onClick={() => setPendingFallback(null)}
                          className="rounded border border-[#2E3D5A] px-2.5 py-1 text-[11px] text-slate-200"
                        >
                          {isKa ? 'გაუქმება' : 'Cancel'}
                        </button>
                      </div>
                    </div>
                  )}

                  {aiErrorMsg && (
                    <div className="flex items-start justify-between gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-[11px] text-red-200">
                      <span>{aiErrorMsg}</span>
                      {onNavigate && (
                        <button onClick={() => onNavigate('models')} className="shrink-0 font-semibold text-[#38BDF8] hover:underline">
                          {isKa ? 'AI პარამეტრები →' : 'AI Settings →'}
                        </button>
                      )}
                    </div>
                  )}

                  {aiStatusMsg && (
                    <p className="rounded-lg border border-[#212C42] bg-[#0B0F17] p-2.5 text-[11px] text-emerald-300">
                      {aiStatusMsg}
                    </p>
                  )}

                  {(sessionUsage.input > 0 || sessionUsage.output > 0) && (
                    <div className="font-mono text-[10px] text-slate-500">
                      API usage: {sessionUsage.input} in · {sessionUsage.output} out
                      {sessionUsage.cached > 0 ? ` · ${sessionUsage.cached} cached` : ''} tokens
                    </div>
                  )}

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
                    className="w-full rounded-lg border border-[#212C42] bg-[#0B0F17] px-3 py-1.5 text-xs text-slate-200 focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>

                {/* Context Tabs */}
                <div className="border-t border-[#212C42] pt-3">
                  <div className="mb-3 flex items-center gap-1 rounded-lg border border-[#212C42] bg-[#0B0F17] p-1">
                    {[
                      { id: 'review', label: isKa ? 'შემოწმება' : 'Review' },
                      { id: 'tm', label: 'TM' },
                      { id: 'glossary', label: isKa ? 'ლექსიკონი' : 'Glossary' },
                      { id: 'characters', label: isKa ? 'პერსონაჟი' : 'Speakers' },
                      { id: 'history', label: isKa ? 'ისტორია' : 'History' },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        onClick={() => setContextTab(tab.id as typeof contextTab)}
                        className={`flex-1 rounded-md py-1 text-[10px] font-medium whitespace-nowrap ${
                          contextTab === tab.id ? 'bg-[#172033] text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {tab.label}
                        {tab.id === 'review' && activeEntry.reviewSuggestion?.hasIssue ? ' •' : ''}
                      </button>
                    ))}
                  </div>

                  {contextTab === 'review' && (
                    <div className="space-y-3 text-xs">
                      {!activeEntry.reviewSuggestion ? (
                        <div className="space-y-2 rounded-lg border border-[#212C42] bg-[#0B0F17] p-3 text-slate-400">
                          <p>
                            {isKa
                              ? 'გაუშვით Gemini-ის მეორე შემოწმება აზრის, ბუნებრიობის, გრამატიკის, პერსონაჟის ხმის და ცვლადების შესამოწმებლად.'
                              : 'Run a second-pass Gemini review to check meaning, natural Georgian phrasing, grammar, character voice, glossary terms, and placeholders.'}
                          </p>
                          <button
                            onClick={() => void handleReviewWithGemini()}
                            disabled={reviewBusy || !activeEntry.translatedText.trim()}
                            className="rounded-md bg-[#172033] px-3 py-1.5 text-[11px] font-medium text-[#38BDF8] hover:bg-[#1E2940] disabled:opacity-40"
                          >
                            {reviewBusy ? (isKa ? 'მოწმდება…' : 'Reviewing…') : (isKa ? 'შემოწმების გაშვება' : 'Run Quality Review')}
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2.5 rounded-lg border border-[#212C42] bg-[#0B0F17] p-3">
                          <div className="flex items-center justify-between text-[10px] text-slate-400">
                            <span className="font-mono">{activeEntry.reviewSuggestion.model}</span>
                            <span className={activeEntry.reviewSuggestion.hasIssue ? 'text-amber-400' : 'text-emerald-400'}>
                              {activeEntry.reviewSuggestion.hasIssue
                                ? isKa ? 'გაუმჯობესების შეთავაზება' : 'Suggestion available'
                                : isKa ? 'შენიშვნა არ არის' : 'No issues found'}
                            </span>
                          </div>

                          {activeEntry.reviewSuggestion.warnings.map((w, i) => (
                            <div key={i} className="text-[11px] text-amber-200">• {w}</div>
                          ))}
                          {activeEntry.reviewSuggestion.suggestions.map((s, i) => (
                            <div key={i} className="text-[11px] text-slate-300">→ {s}</div>
                          ))}

                          {activeEntry.reviewSuggestion.suggestedTranslation && (
                            <div className="space-y-2 border-t border-[#212C42] pt-2">
                              <div className="grid gap-2 text-[11px]">
                                <div>
                                  <div className="text-[10px] text-slate-500">{isKa ? 'ორიგინალი' : 'Original'}</div>
                                  <div className="text-slate-300">{activeEntry.sourceText}</div>
                                </div>
                                <div>
                                  <div className="text-[10px] text-slate-500">{isKa ? 'მიმდინარე' : 'Current'}</div>
                                  <div className="text-slate-200">{activeEntry.translatedText}</div>
                                </div>
                                <div>
                                  <div className="text-[10px] text-[#38BDF8]">{isKa ? 'შეთავაზება' : 'Suggested Improvement'}</div>
                                  <div className="rounded border border-[#38BDF8]/30 bg-[#111724] p-2 text-white">
                                    {activeEntry.reviewSuggestion.suggestedTranslation}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 pt-1">
                                <button
                                  onClick={() => {
                                    applyEditedText(
                                      activeEntry,
                                      activeEntry.reviewSuggestion!.suggestedTranslation!,
                                      'gemini',
                                    );
                                    onUpdateEntry(activeEntry.id, { reviewSuggestion: undefined, status: 'verified' }, true);
                                  }}
                                  className="rounded bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-[#0B0F17] hover:bg-emerald-400"
                                >
                                  {isKa ? 'მიღება' : 'Approve'}
                                </button>
                                <button
                                  onClick={() => onUpdateEntry(activeEntry.id, { reviewSuggestion: undefined })}
                                  className="rounded border border-[#2E3D5A] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-[#172033]"
                                >
                                  {isKa ? 'უარყოფა' : 'Reject'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {contextTab === 'tm' && (
                    <div className="space-y-2">
                      {tmMatches.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          {isKa ? 'თარგმანის მეხსიერებაში მსგავსი ჩანაწერი ჯერ არ არის.' : 'No translation memory matches yet.'}
                        </p>
                      ) : (
                        tmMatches.map((m) => (
                          <div key={m.entry.id} className="rounded-lg border border-[#212C42] bg-[#0B0F17] p-2.5 text-xs space-y-1">
                            <div className="flex items-center justify-between text-[11px] text-slate-500">
                              <span>{m.entry.projectName}</span>
                              <span className="font-mono tabular-nums text-[#38BDF8]">{m.similarityPct}%</span>
                            </div>
                            <div className="text-slate-400">{m.entry.sourceText}</div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-white">{m.entry.targetText}</span>
                              <button
                                onClick={() =>
                                  onUpdateEntry(activeEntry.id, {
                                    translatedText: m.entry.targetText,
                                    status: 'needs_review',
                                    translationSource: 'tm',
                                  }, true)
                                }
                                className="shrink-0 text-[11px] text-[#38BDF8] hover:underline"
                              >
                                {isKa ? 'ჩასმა' : 'Apply'}
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {contextTab === 'glossary' && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-end gap-1.5">
                        <input
                          ref={glossaryImportRef}
                          type="file"
                          accept=".json,.csv"
                          className="hidden"
                          onChange={(e) => void handleImportGlossaryFile(e)}
                        />
                        <button
                          onClick={() => glossaryImportRef.current?.click()}
                          className="rounded border border-[#232F46] px-2 py-0.5 text-[10px] text-slate-300 hover:bg-[#172033]"
                        >
                          {isKa ? 'იმპორტი' : 'Import'}
                        </button>
                        <button
                          onClick={() =>
                            triggerFileDownload(
                              `${project.name.replace(/\s+/g, '_')}_glossary.json`,
                              JSON.stringify(glossary, null, 2),
                              'application/json',
                            )
                          }
                          disabled={glossary.length === 0}
                          className="rounded border border-[#232F46] px-2 py-0.5 text-[10px] text-slate-300 hover:bg-[#172033] disabled:opacity-40"
                        >
                          {isKa ? 'ექსპორტი' : 'Export'}
                        </button>
                      </div>
                      {glossary.map((term) => (
                        <div key={term.id} className="flex items-center justify-between rounded-lg border border-[#212C42] bg-[#0B0F17] px-3 py-2 text-xs">
                          <div>
                            <span className="text-slate-200">{term.sourceTerm}</span> →{' '}
                            <span className="text-[#38BDF8]">{term.targetTerm}</span>
                          </div>
                          <button
                            onClick={() => onDeleteGlossaryTerm(term.id)}
                            className="text-[11px] text-slate-500 hover:text-red-400"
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
                          className="w-1/2 rounded border border-[#232F46] bg-[#0B0F17] px-2 py-1 text-xs text-white"
                        />
                        <input
                          value={newTargetTerm}
                          onChange={(e) => setNewTargetTerm(e.target.value)}
                          onContextMenu={(ev) => setContextMenu(buildContextMenuFromEvent(ev))}
                          placeholder="ქართული"
                          className="w-1/2 rounded border border-[#232F46] bg-[#0B0F17] px-2 py-1 text-xs text-white"
                        />
                        <button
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
                          className="rounded bg-[#38BDF8] px-2.5 py-1 text-xs font-semibold text-[#0B0F17]"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {contextTab === 'characters' && (
                    <div className="space-y-2">
                      {characters.map((ch) => (
                        <div key={ch.id} className="rounded-lg border border-[#212C42] bg-[#0B0F17] p-2.5 text-xs space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="flex items-center gap-1.5 font-semibold text-white">
                              <Users className="h-3.5 w-3.5 text-[#38BDF8]" />
                              {ch.name}
                            </span>
                            <button onClick={() => onDeleteCharacter(ch.id)} className="text-slate-500 hover:text-red-400">×</button>
                          </div>
                          <div className="flex gap-1.5">
                            <input
                              value={ch.role}
                              onChange={(e) => onUpdateCharacter(ch.id, { role: e.target.value })}
                              placeholder={isKa ? 'როლი' : 'Role'}
                              className="w-1/2 rounded border border-[#232F46] bg-[#111724] px-2 py-0.5 text-[10px] text-slate-200"
                            />
                            <select
                              value={ch.formality}
                              onChange={(e) => onUpdateCharacter(ch.id, { formality: e.target.value as CharacterProfile['formality'] })}
                              className="w-1/2 rounded border border-[#232F46] bg-[#111724] px-1.5 py-0.5 text-[10px] text-slate-200"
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
                            placeholder={isKa ? 'ხასიათი (მაგ: სარკასტული, უხეში)' : 'Personality (e.g. sarcastic, blunt)'}
                            className="w-full rounded border border-[#232F46] bg-[#111724] px-2 py-0.5 text-[10px] text-slate-200"
                          />
                          <input
                            value={ch.speechStyle}
                            onChange={(e) => onUpdateCharacter(ch.id, { speechStyle: e.target.value })}
                            placeholder={isKa ? 'მეტყველების სტილი' : 'Speech style / tone'}
                            className="w-full rounded border border-[#232F46] bg-[#111724] px-2 py-0.5 text-[10px] text-slate-200"
                          />
                          <input
                            value={ch.relationships}
                            onChange={(e) => onUpdateCharacter(ch.id, { relationships: e.target.value })}
                            placeholder={isKa ? 'ურთიერთობები' : 'Relationships'}
                            className="w-full rounded border border-[#232F46] bg-[#111724] px-2 py-0.5 text-[10px] text-slate-200"
                          />
                        </div>
                      ))}
                      <div className="space-y-1.5 border-t border-[#212C42] pt-2">
                        <div className="flex gap-1.5">
                          <input
                            value={newCharName}
                            onChange={(e) => setNewCharName(e.target.value)}
                            placeholder={isKa ? 'სახელი' : 'Name'}
                            className="w-1/2 rounded border border-[#232F46] bg-[#0B0F17] px-2 py-1 text-[11px] text-white"
                          />
                          <input
                            value={newCharRole}
                            onChange={(e) => setNewCharRole(e.target.value)}
                            placeholder={isKa ? 'როლი' : 'Role'}
                            className="w-1/2 rounded border border-[#232F46] bg-[#0B0F17] px-2 py-1 text-[11px] text-white"
                          />
                        </div>
                        <div className="flex gap-1.5">
                          <select
                            value={newCharFormality}
                            onChange={(e) => setNewCharFormality(e.target.value as CharacterProfile['formality'])}
                            className="w-1/3 rounded border border-[#232F46] bg-[#0B0F17] px-2 py-1 text-[11px] text-white"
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
                            className="w-2/3 rounded border border-[#232F46] bg-[#0B0F17] px-2 py-1 text-[11px] text-white"
                          />
                        </div>
                        <input
                          value={newCharStyle}
                          onChange={(e) => setNewCharStyle(e.target.value)}
                          placeholder={isKa ? 'მეტყველების სტილი…' : 'Speech style / tone…'}
                          className="w-full rounded border border-[#232F46] bg-[#0B0F17] px-2 py-1 text-[11px] text-white"
                        />
                        <input
                          value={newCharRelations}
                          onChange={(e) => setNewCharRelations(e.target.value)}
                          placeholder={isKa ? 'ურთიერთობები…' : 'Relationships…'}
                          className="w-full rounded border border-[#232F46] bg-[#0B0F17] px-2 py-1 text-[11px] text-white"
                        />
                        <button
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
                          className="w-full rounded bg-[#172033] py-1 text-[11px] font-medium text-[#38BDF8] hover:bg-[#1C273D]"
                        >
                          {isKa ? '+ პერსონაჟის დამატება' : '+ Add Character'}
                        </button>
                      </div>
                    </div>
                  )}

                  {contextTab === 'history' && (
                    <div className="space-y-2">
                      {!activeEntry.history?.length ? (
                        <p className="text-xs text-slate-500">
                          {isKa ? 'ამ სტრიქონს ჯერ არ აქვს რედაქტირების ისტორია.' : 'No edit history recorded yet.'}
                        </p>
                      ) : (
                        activeEntry.history.slice().reverse().map((rev, idx) => (
                          <div key={idx} className="rounded-lg border border-[#212C42] bg-[#0B0F17] p-2.5 text-xs space-y-1">
                            <div className="flex items-center justify-between text-[10px] text-slate-500">
                              <span className="flex items-center gap-1">
                                <History className="h-3 w-3" />
                                {new Date(rev.timestamp).toLocaleString()}
                              </span>
                              <button
                                onClick={() => onUpdateEntry(activeEntry.id, { translatedText: rev.text, status: rev.status }, false)}
                                className="flex items-center gap-1 text-[#38BDF8] hover:underline"
                              >
                                <RotateCcw className="h-3 w-3" />
                                {isKa ? 'დაბრუნება' : 'Revert'}
                              </button>
                            </div>
                            <div className="text-slate-200">{rev.text || '(empty)'}</div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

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
