import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Cpu,
  FolderKanban,
  HelpCircle,
  Home,
  Info,
  Languages,
  Menu,
  Mic,
  PackageCheck,
  Settings,
  Sparkles,
  Type,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  AudioAsset,
  BuildHistoryEntry,
  CharacterProfile,
  DiagnosticLogEntry,
  GameFontAsset,
  GameProject,
  GlossaryTerm,
  HardwareInfo,
  InGameChecklistItem,
  NavSection,
  RestorePoint,
  SubtitleCue,
  ToolRegistryEntry,
  TranslationEntry,
  TranslationMemoryEntry,
  TranslationStatus,
} from './shared/types';
import { NAV_LABELS, t } from './shared/i18n';
import { validateTranslationEntry } from './shared/georgianQuality';
import { DEFAULT_GEMINI_FALLBACK_ORDER, GEMINI_DEFAULT_MODEL } from './shared/geminiPrompts';
import { CANDIDATE_OLLAMA_MODELS, INITIAL_CHECKLIST, INITIAL_TOOL_REGISTRY } from './data/catalog';
import { QartuLogo } from './components/QartuLogo';
import { ImportWizardModal, type ImportCompletePayload } from './components/ImportWizardModal';
import { WorkflowGuideBar } from './components/WorkflowGuideBar';
import { DashboardView } from './views/DashboardView';
import { SetupCenterView } from './views/SetupCenterView';
import { GamesLibraryView } from './views/GamesLibraryView';
import { ArchiveExplorerView, type ArchiveImportPayload } from './views/ArchiveExplorerView';
import { TranslationWorkspaceView } from './views/TranslationWorkspaceView';
import { ModelsView } from './views/ModelsView';
import { FontsView } from './views/FontsView';
import { AudioView } from './views/AudioView';
import { BuildTestView } from './views/BuildTestView';
import { ToolsView } from './views/ToolsView';
import { SettingsView } from './views/SettingsView';
import { HelpView } from './views/HelpView';
import { AboutView } from './views/AboutView';

const STORAGE_KEY = 'qartugame_state_v2';

const DEFAULT_SETTINGS: AppSettings = {
  interfaceLang: 'ka',
  defaultProjectDir: '',
  defaultOutputDir: '',
  autoSaveDebounceMs: 400,
  localOnlyMode: false,
  aiProvider: 'gemini',
  aiEndpoint: 'http://127.0.0.1:11434',
  selectedModelId: 'translategemma:12b',
  geminiModelId: GEMINI_DEFAULT_MODEL,
  geminiBackupModelId: 'gemini-3.5-flash-lite',
  geminiFallbackPolicy: 'fallback_to_backup',
  geminiFallbackOrder: DEFAULT_GEMINI_FALLBACK_ORDER,
  geminiAutoReview: false,
  geminiThinkingLevel: 'medium',
  aiBatchSize: 20,
  aiConcurrency: 3,
  aiContextWindow: 8192,
  defaultProfile: 'natural_ka',
  defaultTranslationMode: 'natural',
  defaultGeorgianFontId: 'noto-sans-georgian',
  autoBackupBeforeInstall: true,
  requireInstallConfirmation: true,
  restorePointRetention: 5,
  advancedMode: false,
};

const NAV_ITEMS: Array<{ id: NavSection; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', icon: Home },
  { id: 'setup', icon: Sparkles },
  { id: 'games', icon: FolderKanban },
  { id: 'archives', icon: Archive },
  { id: 'translation', icon: Languages },
  { id: 'models', icon: Cpu },
  { id: 'fonts', icon: Type },
  { id: 'audio', icon: Mic },
  { id: 'build', icon: PackageCheck },
  { id: 'tools', icon: Wrench },
  { id: 'settings', icon: Settings },
];

function recomputeStats(
  project: GameProject,
  entries: TranslationEntry[],
  fonts: GameFontAsset[],
  audio: AudioAsset[],
): GameProject {
  const pEntries = entries.filter((e) => e.projectId === project.id);
  const pFonts = fonts.filter((f) => f.projectId === project.id);
  const pAudio = audio.filter((a) => a.projectId === project.id);
  return {
    ...project,
    stats: {
      totalStrings: pEntries.length,
      translatedStrings: pEntries.filter((e) => e.status === 'translated' || e.status === 'verified').length,
      aiDraftStrings: pEntries.filter((e) => e.status === 'ai_draft').length,
      needsReviewStrings: pEntries.filter((e) => e.status === 'needs_review').length,
      verifiedStrings: pEntries.filter((e) => e.status === 'verified').length,
      skippedStrings: pEntries.filter((e) => e.status === 'skipped').length,
      errorStrings: pEntries.filter((e) => e.validationWarnings.some((w) => w.severity === 'error')).length,
      totalFonts: pFonts.length,
      replacedFonts: pFonts.filter((f) => Boolean(f.replacementFontId) || f.hasGeorgianGlyphs).length,
      totalAudio: pAudio.length,
      localizedAudio: pAudio.filter((a) => a.status === 'recorded').length,
    },
  };
}

export default function App() {
  const isDesktop = typeof window !== 'undefined' && Boolean(window.qartuAPI?.isDesktop);

  const [section, setSection] = useState<NavSection>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);

  // Strictly EMPTY initial state — zero preloaded fake/demo projects
  const [projects, setProjects] = useState<GameProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [entries, setEntries] = useState<TranslationEntry[]>([]);
  const [glossary, setGlossary] = useState<GlossaryTerm[]>([]);
  const [characters, setCharacters] = useState<CharacterProfile[]>([]);
  const [tmEntries, setTmEntries] = useState<TranslationMemoryEntry[]>([]);
  const [fonts, setFonts] = useState<GameFontAsset[]>([]);
  const [audioAssets, setAudioAssets] = useState<AudioAsset[]>([]);
  const [subtitles, setSubtitles] = useState<SubtitleCue[]>([]);
  const [builds, setBuilds] = useState<BuildHistoryEntry[]>([]);
  const [restorePoints, setRestorePoints] = useState<RestorePoint[]>([]);
  const [checklist, setChecklist] = useState<InGameChecklistItem[]>(INITIAL_CHECKLIST);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [tools, setTools] = useState<ToolRegistryEntry[]>(INITIAL_TOOL_REGISTRY);
  const [hardware, setHardware] = useState<HardwareInfo | null>(null);
  const [logs, setLogs] = useState<DiagnosticLogEntry[]>([]);
  const [focusEntryId, setFocusEntryId] = useState<string | null>(null);
  const [focusFilterErrors, setFocusFilterErrors] = useState(false);
  const [hasExtractedArchive, setHasExtractedArchive] = useState(false);
  const [pendingArchivePath, setPendingArchivePath] = useState<string | null>(null);
  const entrySaveTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const timers = entrySaveTimersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  const appendLog = (log: Omit<DiagnosticLogEntry, 'id' | 'timestamp'>) => {
    const full: DiagnosticLogEntry = {
      ...log,
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    setLogs((prev) => [full, ...prev.slice(0, 199)]);
    if (isDesktop && window.qartuAPI) {
      void window.qartuAPI.dbSaveLog(full);
    }
  };

  // Hydrate persisted real user data from SQLite (desktop) or localStorage (browser)
  useEffect(() => {
    if (isDesktop && window.qartuAPI) {
      const api = window.qartuAPI;
      void api.dbGetSettings().then((saved) => {
        if (saved && Object.keys(saved).length > 0) {
          setSettings((prev) => ({ ...prev, ...saved }));
        }
      });
      void api.checkToolRegistry().then(setTools);
      void api.getHardwareInfo().then(setHardware);
      void api.dbGetTm().then(setTmEntries);
      void api.dbGetLogs().then(setLogs);
      void api.dbGetProjects().then(async (dbProjects) => {
        // Hydrate any cached covers from SQLite artwork_cache
        const hydratedProjects = await Promise.all(
          dbProjects.map(async (p) => {
            if (p.coverUrl) return p;
            try {
              const cached = await api.artworkGetCached(p.id);
              if (cached?.dataUrl) {
                return { ...p, coverUrl: cached.dataUrl, steamAppId: cached.steamAppId || p.steamAppId };
              }
            } catch {
              // ignore
            }
            return p;
          }),
        );
        setProjects(hydratedProjects);
        if (hydratedProjects.length > 0) {
          const first = hydratedProjects[0];
          setActiveProjectId(first.id);
          const [pEntries, pGlossary, pChars, pFonts, pAudio, pSubs, pBuilds, pRps] = await Promise.all([
            api.dbGetEntries(first.id),
            api.dbGetGlossary(first.id),
            api.dbGetCharacters(first.id),
            api.dbGetFonts(first.id),
            api.dbGetAudioAssets(first.id),
            api.dbGetSubtitles(first.id),
            api.dbGetBuilds(first.id),
            api.dbGetRestorePoints(first.id),
          ]);
          setEntries(pEntries);
          setGlossary(pGlossary);
          setCharacters(pChars);
          setFonts(pFonts);
          setAudioAssets(pAudio);
          setSubtitles(pSubs);
          setBuilds(pBuilds);
          setRestorePoints(pRps);
        }
      });
      return;
    }

    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved) as Partial<{
        projects: GameProject[];
        activeProjectId: string;
        entries: TranslationEntry[];
        glossary: GlossaryTerm[];
        characters: CharacterProfile[];
        tmEntries: TranslationMemoryEntry[];
        fonts: GameFontAsset[];
        audioAssets: AudioAsset[];
        subtitles: SubtitleCue[];
        builds: BuildHistoryEntry[];
        restorePoints: RestorePoint[];
        checklist: InGameChecklistItem[];
        settings: AppSettings;
        logs: DiagnosticLogEntry[];
      }>;
      if (Array.isArray(parsed.projects)) setProjects(parsed.projects);
      if (parsed.activeProjectId) setActiveProjectId(parsed.activeProjectId);
      if (Array.isArray(parsed.entries)) setEntries(parsed.entries);
      if (Array.isArray(parsed.glossary)) setGlossary(parsed.glossary);
      if (Array.isArray(parsed.characters)) setCharacters(parsed.characters);
      if (Array.isArray(parsed.tmEntries)) setTmEntries(parsed.tmEntries);
      if (Array.isArray(parsed.fonts)) setFonts(parsed.fonts);
      if (Array.isArray(parsed.audioAssets)) setAudioAssets(parsed.audioAssets);
      if (Array.isArray(parsed.subtitles)) setSubtitles(parsed.subtitles);
      if (Array.isArray(parsed.builds)) setBuilds(parsed.builds);
      if (Array.isArray(parsed.restorePoints)) setRestorePoints(parsed.restorePoints);
      if (Array.isArray(parsed.checklist)) setChecklist(parsed.checklist);
      if (parsed.settings) setSettings({ ...DEFAULT_SETTINGS, ...parsed.settings });
      if (Array.isArray(parsed.logs)) setLogs(parsed.logs);
    } catch {
      // Ignore corrupt browser cache and remain clean
    }
  }, [isDesktop]);

  // Persist browser state automatically
  useEffect(() => {
    if (isDesktop) return;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            projects,
            activeProjectId,
            entries,
            glossary,
            characters,
            tmEntries,
            fonts,
            audioAssets,
            subtitles,
            builds,
            restorePoints,
            checklist,
            settings,
            logs: logs.slice(0, 100),
          }),
        );
      } catch {
        // Storage quota reached
      }
    }, settings.autoSaveDebounceMs);
    return () => window.clearTimeout(timer);
  }, [
    isDesktop,
    projects,
    activeProjectId,
    entries,
    glossary,
    characters,
    tmEntries,
    fonts,
    audioAssets,
    subtitles,
    builds,
    restorePoints,
    checklist,
    settings,
    logs,
  ]);

  const lang = settings.interfaceLang;

  const updateSettings = (patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (isDesktop && window.qartuAPI) {
        void window.qartuAPI.dbSaveSettings(patch);
      }
      return next;
    });
  };

  const projectsWithStats = useMemo(
    () => projects.map((p) => recomputeStats(p, entries, fonts, audioAssets)),
    [projects, entries, fonts, audioAssets],
  );

  const activeProject = useMemo(
    () => projectsWithStats.find((p) => p.id === activeProjectId) ?? projectsWithStats[0] ?? null,
    [projectsWithStats, activeProjectId],
  );

  const activeEntries = useMemo(
    () => (activeProject ? entries.filter((e) => e.projectId === activeProject.id) : []),
    [entries, activeProject],
  );
  const activeGlossary = useMemo(
    () => (activeProject ? glossary.filter((g) => g.projectId === activeProject.id) : []),
    [glossary, activeProject],
  );
  const activeCharacters = useMemo(
    () => (activeProject ? characters.filter((c) => c.projectId === activeProject.id) : []),
    [characters, activeProject],
  );
  const activeFonts = useMemo(
    () => (activeProject ? fonts.filter((f) => f.projectId === activeProject.id) : []),
    [fonts, activeProject],
  );
  const activeAudio = useMemo(
    () => (activeProject ? audioAssets.filter((a) => a.projectId === activeProject.id) : []),
    [audioAssets, activeProject],
  );
  const activeBuilds = useMemo(
    () => (activeProject ? builds.filter((b) => b.projectId === activeProject.id) : []),
    [builds, activeProject],
  );

  const handleSelectProject = (id: string) => {
    setActiveProjectId(id);
    if (isDesktop && window.qartuAPI) {
      const api = window.qartuAPI;
      void Promise.all([
        api.dbGetEntries(id),
        api.dbGetGlossary(id),
        api.dbGetCharacters(id),
        api.dbGetFonts(id),
        api.dbGetAudioAssets(id),
        api.dbGetSubtitles(id),
        api.dbGetBuilds(id),
        api.dbGetRestorePoints(id),
      ]).then(([pEntries, pGlossary, pChars, pFonts, pAudio, pSubs, pBuilds, pRps]) => {
        setEntries((prev) => [...prev.filter((e) => e.projectId !== id), ...pEntries]);
        setGlossary((prev) => [...prev.filter((g) => g.projectId !== id), ...pGlossary]);
        setCharacters((prev) => [...prev.filter((c) => c.projectId !== id), ...pChars]);
        setFonts((prev) => [...prev.filter((f) => f.projectId !== id), ...pFonts]);
        setAudioAssets((prev) => [...prev.filter((a) => a.projectId !== id), ...pAudio]);
        setSubtitles(pSubs);
        setBuilds((prev) => [...prev.filter((b) => b.projectId !== id), ...pBuilds]);
        setRestorePoints((prev) => [...prev.filter((r) => r.projectId !== id), ...pRps]);
      });
    }
  };

  const handleUpdateEntry = (id: string, patch: Partial<TranslationEntry>, recordHistory = false) => {
    setEntries((prev) => {
      let updatedTarget: TranslationEntry | null = null;
      const next = prev.map((e) => {
        if (e.id !== id) return e;
        const history = recordHistory
          ? [
              ...(e.history ?? []).slice(-9),
              {
                text: e.translatedText,
                status: e.status,
                source: e.translationSource,
                timestamp: e.lastModified,
              },
            ]
          : e.history;
        const merged: TranslationEntry = {
          ...e,
          ...patch,
          history,
          lastModified: new Date().toISOString(),
        };
        merged.validationWarnings = validateTranslationEntry(
          merged,
          glossary.filter((g) => g.projectId === e.projectId),
        );
        updatedTarget = merged;
        return merged;
      });

      if (isDesktop && window.qartuAPI && updatedTarget) {
        const entryToSave: TranslationEntry = updatedTarget;
        const existingTimer = entrySaveTimersRef.current.get(entryToSave.id);
        if (existingTimer !== undefined) {
          window.clearTimeout(existingTimer);
        }
        const delayMs = Math.max(120, settings.autoSaveDebounceMs || 300);
        const timerId = window.setTimeout(() => {
          entrySaveTimersRef.current.delete(entryToSave.id);
          void window.qartuAPI?.dbUpsertEntry(entryToSave.projectId, entryToSave);
        }, delayMs);
        entrySaveTimersRef.current.set(entryToSave.id, timerId);
      }
      return next;
    });
  };

  const handleBatchUpdateEntries = (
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
  ) => {
    const map = new Map(updates.map((u) => [u.id, u]));
    setEntries((prev) => {
      const changedByProject = new Map<string, TranslationEntry[]>();
      const next = prev.map((e) => {
        const u = map.get(e.id);
        if (!u) return e;
        const history = u.translatedText !== e.translatedText
          ? [
              ...(e.history ?? []).slice(-9),
              {
                text: e.translatedText,
                status: e.status,
                source: e.translationSource,
                timestamp: e.lastModified,
              },
            ]
          : e.history;
        const merged: TranslationEntry = {
          ...e,
          translatedText: u.translatedText,
          status: u.status,
          notes: u.notes ?? e.notes,
          translationSource: u.translationSource ?? e.translationSource,
          aiGenerated: u.aiGenerated ?? e.aiGenerated,
          aiModel: u.aiModel ?? e.aiModel,
          reviewSuggestion: u.reviewSuggestion !== undefined ? u.reviewSuggestion : e.reviewSuggestion,
          history,
          lastModified: new Date().toISOString(),
        };
        merged.validationWarnings = validateTranslationEntry(
          merged,
          glossary.filter((g) => g.projectId === e.projectId),
        );
        const arr = changedByProject.get(merged.projectId) ?? [];
        arr.push(merged);
        changedByProject.set(merged.projectId, arr);
        return merged;
      });
      if (isDesktop && window.qartuAPI) {
        for (const [pid, rows] of changedByProject.entries()) {
          if (rows.length > 0) {
            void window.qartuAPI.dbUpsertEntriesBatch(pid, rows);
          }
        }
      }
      return next;
    });
  };

  const handleAddGlossaryTerm = (term: Omit<GlossaryTerm, 'id'>) => {
    const created: GlossaryTerm = { ...term, id: `gl_${Date.now()}` };
    setGlossary((prev) => {
      const next = [...prev, created];
      if (isDesktop && window.qartuAPI) {
        void window.qartuAPI.dbSaveGlossary(
          term.projectId,
          next.filter((g) => g.projectId === term.projectId),
        );
      }
      return next;
    });
  };

  const handleDeleteGlossaryTerm = (id: string) => {
    setGlossary((prev) => {
      const target = prev.find((g) => g.id === id);
      const next = prev.filter((g) => g.id !== id);
      if (target && isDesktop && window.qartuAPI) {
        void window.qartuAPI.dbSaveGlossary(
          target.projectId,
          next.filter((g) => g.projectId === target.projectId),
        );
      }
      return next;
    });
  };

  const handleAddCharacter = (profile: Omit<CharacterProfile, 'id'>) => {
    const created: CharacterProfile = { ...profile, id: `ch_${Date.now()}` };
    setCharacters((prev) => {
      const next = [...prev, created];
      if (isDesktop && window.qartuAPI) {
        void window.qartuAPI.dbSaveCharacters(
          profile.projectId,
          next.filter((c) => c.projectId === profile.projectId),
        );
      }
      return next;
    });
  };

  const handleImportGlossary = (projectId: string, terms: Array<Omit<GlossaryTerm, 'id' | 'projectId'>>) => {
    const stamped: GlossaryTerm[] = terms.map((t, i) => ({
      ...t,
      id: `gl_${Date.now()}_${i}`,
      projectId,
    }));
    setGlossary((prev) => {
      const existing = new Set(prev.filter((g) => g.projectId === projectId).map((g) => g.sourceTerm.toLowerCase()));
      const merged = [...prev, ...stamped.filter((s) => !existing.has(s.sourceTerm.toLowerCase()))];
      if (isDesktop && window.qartuAPI) {
        void window.qartuAPI.dbSaveGlossary(
          projectId,
          merged.filter((g) => g.projectId === projectId),
        );
      }
      return merged;
    });
  };

  const handleUpdateCharacter = (id: string, patch: Partial<CharacterProfile>) => {
    setCharacters((prev) => {
      const target = prev.find((c) => c.id === id);
      const next = prev.map((c) => (c.id === id ? { ...c, ...patch } : c));
      if (target && isDesktop && window.qartuAPI) {
        void window.qartuAPI.dbSaveCharacters(
          target.projectId,
          next.filter((c) => c.projectId === target.projectId),
        );
      }
      return next;
    });
  };

  const handleDeleteCharacter = (id: string) => {
    setCharacters((prev) => {
      const target = prev.find((c) => c.id === id);
      const next = prev.filter((c) => c.id !== id);
      if (target && isDesktop && window.qartuAPI) {
        void window.qartuAPI.dbSaveCharacters(
          target.projectId,
          next.filter((c) => c.projectId === target.projectId),
        );
      }
      return next;
    });
  };

  const handleSaveToTm = (entry: TranslationEntry) => {
    if (!entry.translatedText.trim()) return;
    const item: TranslationMemoryEntry = {
      id: `tm_${Date.now()}`,
      sourceText: entry.sourceText,
      targetText: entry.translatedText,
      sourceLang: entry.sourceLang,
      targetLang: entry.targetLang,
      projectId: entry.projectId,
      projectName: activeProject?.name ?? 'Project',
      contextCategory: entry.category,
      approved: true,
      updatedAt: new Date().toISOString(),
    };
    setTmEntries((prev) => {
      const filtered = prev.filter((x) => x.sourceText.trim() !== item.sourceText.trim());
      const next = [item, ...filtered];
      if (isDesktop && window.qartuAPI) {
        void window.qartuAPI.dbSaveTm(next);
      }
      return next;
    });
  };

  const handleAssignFont = (fontAssetId: string, replacementFontId: string) => {
    setFonts((prev) => {
      const target = prev.find((f) => f.id === fontAssetId);
      const next = prev.map((f) => (f.id === fontAssetId ? { ...f, replacementFontId, status: 'assigned' as const } : f));
      if (target && isDesktop && window.qartuAPI) {
        void window.qartuAPI.dbSaveFonts(
          target.projectId,
          next.filter((f) => f.projectId === target.projectId),
        );
      }
      return next;
    });
  };

  const handleAddFontAsset = (font: GameFontAsset) => {
    setFonts((prev) => {
      const next = [font, ...prev];
      if (isDesktop && window.qartuAPI) {
        void window.qartuAPI.dbSaveFonts(
          font.projectId,
          next.filter((f) => f.projectId === font.projectId),
        );
      }
      return next;
    });
  };

  const handleUpdateAudio = (id: string, patch: Partial<AudioAsset>) => {
    setAudioAssets((prev) => {
      const target = prev.find((a) => a.id === id);
      const next = prev.map((a) => (a.id === id ? { ...a, ...patch } : a));
      if (target && isDesktop && window.qartuAPI) {
        void window.qartuAPI.dbSaveAudioAssets(
          target.projectId,
          next.filter((a) => a.projectId === target.projectId),
        );
      }
      return next;
    });
  };

  const handleReplaceSubtitles = (nextSubtitles: SubtitleCue[]) => {
    setSubtitles(nextSubtitles);
    if (isDesktop && window.qartuAPI && activeProject) {
      void window.qartuAPI.dbSaveSubtitles(activeProject.id, nextSubtitles);
    }
  };

  const handleUpdateProjectCover = (projectId: string, coverUrl: string, steamAppId?: string) => {
    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        const next: GameProject = {
          ...p,
          coverUrl,
          steamAppId: steamAppId || p.steamAppId,
        };
        if (isDesktop && window.qartuAPI) {
          void window.qartuAPI.dbSaveProject(next);
        }
        return next;
      }),
    );
  };

  const handleCompleteImport = (payload: ImportCompletePayload) => {
    const {
      project,
      entries: impEntries,
      fonts: impFonts,
      audioAssets: impAudio,
      subtitles: impSubs,
      glossary: impGlossary,
      warnings,
    } = payload;
    setProjects((prev) => [project, ...prev]);
    setActiveProjectId(project.id);
    if (impEntries.length > 0) setEntries((prev) => [...prev, ...impEntries]);
    if (impFonts.length > 0) setFonts((prev) => [...prev, ...impFonts]);
    if (impAudio?.length) setAudioAssets((prev) => [...prev, ...impAudio]);
    if (impSubs.length > 0) setSubtitles(impSubs);
    if (impGlossary?.length) setGlossary((prev) => [...prev, ...impGlossary]);

    if (isDesktop && window.qartuAPI) {
      void window.qartuAPI.dbSaveProject(project);
      if (impEntries.length > 0) void window.qartuAPI.dbSaveEntries(project.id, impEntries);
      if (impFonts.length > 0) void window.qartuAPI.dbSaveFonts(project.id, impFonts);
      if (impAudio?.length) void window.qartuAPI.dbSaveAudioAssets(project.id, impAudio);
      if (impSubs.length > 0) void window.qartuAPI.dbSaveSubtitles(project.id, impSubs);
      if (impGlossary?.length) void window.qartuAPI.dbSaveGlossary(project.id, impGlossary);
      if (!project.coverUrl) {
        void window.qartuAPI
          .artworkFetchAuto({
            projectId: project.id,
            gameTitle: project.name,
            steamAppId: project.steamAppId,
            gameDir: project.gameDir,
          })
          .then((meta) => {
            if (meta?.dataUrl) {
              handleUpdateProjectCover(project.id, meta.dataUrl, meta.steamAppId);
            }
          })
          .catch(() => {
            // Non-fatal: keep neutral placeholder until manually chosen
          });
      }
    }

    appendLog({
      projectId: project.id,
      level: warnings.length > 0 ? 'warn' : 'info',
      operation: 'import',
      fileOrArchive: project.name,
      messageKa: `იმპორტირებულია: ${impEntries.length} სტრიქონი, ${impFonts.length} ფონტი, ${impSubs.length} სუბტიტრი.`,
      messageEn: `Imported ${impEntries.length} strings, ${impFonts.length} fonts, ${impSubs.length} subtitles.`,
      sourceSafe: true,
    });

    setSection(impEntries.length > 0 ? 'translation' : impFonts.length > 0 ? 'fonts' : 'games');
  };

  const handleImportedFromArchive = (payload: ArchiveImportPayload) => {
    setHasExtractedArchive(true);
    const { archivePath, outputDir, entries: impEntries, fonts: impFonts, subtitles: impSubs, warnings } = payload;

    let targetProject = activeProject;
    if (!targetProject) {
      const baseName = archivePath.split(/[\\/]/).pop()?.replace(/\.(pak|utoc|ucas)$/i, '') || 'Unreal Archive';
      const now = new Date().toISOString();
      targetProject = {
        id: `proj_${Date.now()}`,
        name: baseName,
        executable: '',
        developer: '',
        publisher: '',
        releaseYear: '',
        engine: archivePath.toLowerCase().endsWith('.utoc') ? 'UE5' : 'UE4',
        engineVersion: '',
        gameDir: outputDir,
        platform: 'file',
        installSizeBytes: 0,
        sourceLanguage: 'en',
        targetLanguage: 'ka',
        availableLanguages: ['en'],
        archiveFormats: [archivePath.slice(archivePath.lastIndexOf('.')).toLowerCase()],
        encryptionDetected: false,
        aesKeyConfigured: false,
        antiCheatDetected: false,
        status: 'extracted',
        patchInstallPath: '',
        patchPathVerified: false,
        aiProfile: settings.defaultProfile,
        aiInstructions: '',
        lastModified: now,
        createdAt: now,
        stats: {
          totalStrings: 0,
          translatedStrings: 0,
          aiDraftStrings: 0,
          needsReviewStrings: 0,
          verifiedStrings: 0,
          skippedStrings: 0,
          errorStrings: 0,
          totalFonts: 0,
          replacedFonts: 0,
          totalAudio: 0,
          localizedAudio: 0,
        },
        extractionReport: {
          extractedTextAssets: impEntries.length,
          extractedFonts: impFonts.length,
          extractedAudio: 0,
          supportedNotExtracted: 0,
          partiallySupportedFormats: [],
          unsupportedFormats: [],
          encryptedArchives: [],
          requiresGameAdapter: false,
          notes: warnings,
        },
      };
      setProjects((prev) => [targetProject!, ...prev]);
      setActiveProjectId(targetProject.id);
      if (isDesktop && window.qartuAPI) {
        void window.qartuAPI.dbSaveProject(targetProject);
      }
    }

    const pid = targetProject.id;
    const normalizedEntries = impEntries.map((e, i) => ({ ...e, id: `${pid}_arch_${Date.now()}_${i}`, projectId: pid }));
    const normalizedFonts = impFonts.map((f, i) => ({ ...f, id: `${pid}_afnt_${Date.now()}_${i}`, projectId: pid }));

    if (normalizedEntries.length > 0) {
      setEntries((prev) => [...prev, ...normalizedEntries]);
      if (isDesktop && window.qartuAPI) {
        void window.qartuAPI.dbUpsertEntriesBatch(pid, normalizedEntries);
      }
    }
    if (normalizedFonts.length > 0) {
      setFonts((prev) => {
        const next = [...prev, ...normalizedFonts];
        if (isDesktop && window.qartuAPI) {
          void window.qartuAPI.dbSaveFonts(pid, next.filter((f) => f.projectId === pid));
        }
        return next;
      });
    }
    if (impSubs.length > 0) {
      setSubtitles((prev) => {
        const next = [...prev, ...impSubs];
        if (isDesktop && window.qartuAPI) {
          void window.qartuAPI.dbSaveSubtitles(pid, next);
        }
        return next;
      });
    }

    appendLog({
      projectId: pid,
      level: warnings.length > 0 ? 'warn' : 'info',
      operation: 'archive_import',
      fileOrArchive: archivePath,
      messageKa: `არქივიდან იმპორტირებულია: ${normalizedEntries.length} სტრიქონი, ${normalizedFonts.length} ფონტი.`,
      messageEn: `Imported from archive: ${normalizedEntries.length} strings, ${normalizedFonts.length} fonts.`,
      sourceSafe: true,
    });
    setSection(normalizedEntries.length > 0 ? 'translation' : normalizedFonts.length > 0 ? 'fonts' : 'archives');
  };

  const handleDeleteProject = (id: string) => {
    setProjects((prev) => {
      const next = prev.filter((p) => p.id !== id);
      if (activeProjectId === id) {
        setActiveProjectId(next[0]?.id ?? '');
      }
      return next;
    });
    setEntries((prev) => prev.filter((e) => e.projectId !== id));
    setGlossary((prev) => prev.filter((g) => g.projectId !== id));
    setCharacters((prev) => prev.filter((c) => c.projectId !== id));
    setFonts((prev) => prev.filter((f) => f.projectId !== id));
    setAudioAssets((prev) => prev.filter((a) => a.projectId !== id));
    setBuilds((prev) => prev.filter((b) => b.projectId !== id));
    setRestorePoints((prev) => prev.filter((r) => r.projectId !== id));
    if (isDesktop && window.qartuAPI) {
      void window.qartuAPI.dbDeleteProject(id);
    }
  };

  const handleRecordBuild = (build: BuildHistoryEntry, rp?: RestorePoint) => {
    setBuilds((prev) => [build, ...prev.filter((b) => b.id !== build.id)]);
    if (rp) {
      setRestorePoints((prev) => [rp, ...prev]);
      setProjects((prev) =>
        prev.map((p) => (p.id === build.projectId ? { ...p, status: 'installed' } : p)),
      );
    } else if (!build.dryRun) {
      setProjects((prev) =>
        prev.map((p) => (p.id === build.projectId ? { ...p, status: 'built' } : p)),
      );
    }
  };

  const handleRestoreOriginal = (restorePointId: string) => {
    setRestorePoints((prev) =>
      prev.map((rp) => (rp.id === restorePointId ? { ...rp, active: false } : rp)),
    );
    if (activeProject) {
      setProjects((prev) =>
        prev.map((p) => (p.id === activeProject.id ? { ...p, status: 'validated' } : p)),
      );
    }
  };

  const handleClearBrowserData = () => {
    localStorage.removeItem(STORAGE_KEY);
    setProjects([]);
    setActiveProjectId('');
    setEntries([]);
    setGlossary([]);
    setCharacters([]);
    setTmEntries([]);
    setFonts([]);
    setAudioAssets([]);
    setSubtitles([]);
    setBuilds([]);
    setRestorePoints([]);
    setLogs([]);
  };

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#0B0F17] text-[#F1F5F9]">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-[#212C42] bg-[#0E131F] transition-transform lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-[#212C42] px-5">
          <button onClick={() => setSection('dashboard')} className="flex items-center gap-2.5 text-left">
            <QartuLogo size={28} />
            <span className="font-[var(--font-display)] text-base font-bold tracking-tight text-white">
              QartuGame
            </span>
          </button>
          <button
            onClick={() => setSidebarOpen(false)}
            className="rounded p-1 text-slate-400 hover:text-white lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {NAV_ITEMS.map(({ id, icon: Icon }) => {
            const active = section === id;
            return (
              <button
                key={id}
                onClick={() => {
                  setSection(id);
                  setSidebarOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                  active ? 'bg-[#172033] text-[#38BDF8]' : 'text-slate-400 hover:bg-[#141C2B] hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{NAV_LABELS[id][lang]}</span>
              </button>
            );
          })}
        </nav>

        <div className="space-y-1 border-t border-[#212C42] p-3">
          <button
            onClick={() => {
              setSection('help');
              setSidebarOpen(false);
            }}
            className={`flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              section === 'help' ? 'bg-[#172033] text-[#38BDF8]' : 'text-slate-400 hover:bg-[#141C2B] hover:text-slate-100'
            }`}
          >
            <HelpCircle className="h-4 w-4 shrink-0" />
            <span>{NAV_LABELS.help[lang]}</span>
          </button>
          <button
            onClick={() => {
              setSection('about');
              setSidebarOpen(false);
            }}
            className={`flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              section === 'about' ? 'bg-[#172033] text-[#38BDF8]' : 'text-slate-400 hover:bg-[#141C2B] hover:text-slate-100'
            }`}
          >
            <Info className="h-4 w-4 shrink-0" />
            <span>{NAV_LABELS.about[lang]}</span>
          </button>
          <div className="flex items-center justify-between px-3 pt-1.5 text-[11px] text-slate-500">
            <span className="truncate">by Gogson25</span>
            <button
              onClick={() => setSettings((s) => ({ ...s, interfaceLang: s.interfaceLang === 'ka' ? 'en' : 'ka' }))}
              className="shrink-0 font-medium text-slate-400 hover:text-white"
            >
              {lang === 'ka' ? 'KA / EN' : 'EN / KA'}
            </button>
          </div>
        </div>
      </aside>

      {sidebarOpen && (
        <div className="fixed inset-0 z-30 bg-black/60 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#212C42] bg-[#0E131F] px-5">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="rounded p-1.5 text-slate-400 hover:bg-[#172033] hover:text-white lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-xs text-slate-400">
              <span className="whitespace-nowrap font-medium text-white">{NAV_LABELS[section][lang]}</span>
              {activeProject && (
                <>
                  <span aria-hidden="true">/</span>
                  <span className="truncate text-slate-300">{activeProject.name}</span>
                </>
              )}
            </div>
          </div>

          <button
            onClick={() => setWizardOpen(true)}
            className="shrink-0 whitespace-nowrap rounded-lg bg-[#38BDF8] px-3.5 py-1.5 text-xs font-semibold text-[#0B0F17] transition-colors hover:bg-[#7DD3FC]"
          >
            {t('addGame', lang)}
          </button>
        </header>

        {!isDesktop && section === 'dashboard' && (
          <div className="border-b border-[#212C42] bg-[#0E131F]/80 px-5 py-1.5 text-[11px] text-slate-400">
            {t('browserModeNotice', lang)}
          </div>
        )}

        {!settings.advancedMode && ['games', 'archives', 'translation', 'fonts', 'build'].includes(section) && (
          <WorkflowGuideBar
            lang={lang}
            currentSection={section}
            project={activeProject}
            entries={activeEntries}
            fonts={activeFonts}
            hasExtractedArchive={hasExtractedArchive}
            onNavigate={setSection}
            onSwitchToAdvanced={() => setSettings((s) => ({ ...s, advancedMode: true }))}
          />
        )}

        <main className={`flex-1 min-h-0 ${section === 'translation' ? 'overflow-hidden' : 'overflow-y-auto'}`}>
          {section === 'dashboard' && (
            <DashboardView
              lang={lang}
              isDesktop={isDesktop}
              projects={projectsWithStats}
              activeProjectId={activeProject?.id ?? ''}
              onSelectProject={handleSelectProject}
              onUpdateProjectCover={handleUpdateProjectCover}
              onNavigate={setSection}
              onOpenWizard={() => setWizardOpen(true)}
            />
          )}
          {section === 'setup' && (
            <SetupCenterView
              lang={lang}
              isDesktop={isDesktop}
              tools={tools}
              hardware={hardware}
              ollamaEndpoint={settings.aiEndpoint}
              onToolsChange={setTools}
              onNavigate={setSection}
            />
          )}
          {section === 'games' && (
            <GamesLibraryView
              lang={lang}
              isDesktop={isDesktop}
              projects={projectsWithStats}
              onSelectProject={handleSelectProject}
              onDeleteProject={handleDeleteProject}
              onUpdateProjectCover={handleUpdateProjectCover}
              onNavigate={setSection}
              onOpenWizard={() => setWizardOpen(true)}
            />
          )}
          {section === 'archives' && (
            <ArchiveExplorerView
              lang={lang}
              isDesktop={isDesktop}
              tools={tools}
              activeProject={activeProject}
              initialArchivePath={pendingArchivePath}
              onInitialArchiveHandled={() => setPendingArchivePath(null)}
              onToolsChange={setTools}
              onNavigate={setSection}
              onImportedFromArchive={handleImportedFromArchive}
            />
          )}
          {section === 'translation' && (
            <TranslationWorkspaceView
              lang={lang}
              isDesktop={isDesktop}
              project={activeProject}
              entries={activeEntries}
              glossary={activeGlossary}
              characters={activeCharacters}
              tmEntries={tmEntries}
              settings={settings}
              onUpdateEntry={handleUpdateEntry}
              onBatchUpdateEntries={handleBatchUpdateEntries}
              onAddGlossaryTerm={handleAddGlossaryTerm}
              onDeleteGlossaryTerm={handleDeleteGlossaryTerm}
              onImportGlossary={handleImportGlossary}
              onAddCharacter={handleAddCharacter}
              onUpdateCharacter={handleUpdateCharacter}
              onDeleteCharacter={handleDeleteCharacter}
              onSaveToTm={handleSaveToTm}
              onOpenWizard={() => setWizardOpen(true)}
              onNavigate={setSection}
              focusEntryId={focusEntryId}
              focusFilterErrors={focusFilterErrors}
              onClearFocus={() => {
                setFocusEntryId(null);
                setFocusFilterErrors(false);
              }}
            />
          )}
          {section === 'models' && (
            <ModelsView
              lang={lang}
              isDesktop={isDesktop}
              settings={settings}
              candidates={CANDIDATE_OLLAMA_MODELS}
              hardware={hardware}
              onUpdateSettings={updateSettings}
            />
          )}
          {section === 'fonts' && (
            <FontsView
              lang={lang}
              isDesktop={isDesktop}
              project={activeProject}
              fonts={activeFonts}
              entries={activeEntries}
              onAssignFont={handleAssignFont}
              onAddFontAsset={handleAddFontAsset}
            />
          )}
          {section === 'audio' && (
            <AudioView
              lang={lang}
              isDesktop={isDesktop}
              project={activeProject}
              audioAssets={activeAudio}
              subtitles={subtitles}
              onUpdateAudio={handleUpdateAudio}
              onReplaceSubtitles={handleReplaceSubtitles}
            />
          )}
          {section === 'build' && (
            <BuildTestView
              lang={lang}
              isDesktop={isDesktop}
              project={activeProject}
              entries={activeEntries}
              fonts={activeFonts}
              audioAssets={activeAudio}
              builds={activeBuilds}
              restorePoints={restorePoints}
              checklist={checklist}
              requireInstallConfirmation={settings.requireInstallConfirmation}
              onRecordBuild={handleRecordBuild}
              onRestoreOriginal={handleRestoreOriginal}
              onToggleChecklist={(id) =>
                setChecklist((prev) => prev.map((c) => (c.id === id ? { ...c, checked: !c.checked } : c)))
              }
              onOpenWizard={() => setWizardOpen(true)}
              onJumpToEntry={(entryId) => {
                setFocusEntryId(entryId);
                setFocusFilterErrors(false);
                setSection('translation');
              }}
              onShowErrors={() => {
                setFocusEntryId(null);
                setFocusFilterErrors(true);
                setSection('translation');
              }}
              onNavigateToFonts={() => setSection('fonts')}
            />
          )}
          {section === 'tools' && (
            <ToolsView
              lang={lang}
              isDesktop={isDesktop}
              tools={tools}
              activeGameDir={activeProject?.gameDir}
              onToolsChange={setTools}
              onUpdateSettings={updateSettings}
            />
          )}
          {section === 'settings' && (
            <SettingsView
              lang={lang}
              isDesktop={isDesktop}
              settings={settings}
              hardware={hardware}
              logs={logs}
              onUpdateSettings={updateSettings}
              onNavigate={setSection}
              onClearBrowserData={handleClearBrowserData}
            />
          )}
          {section === 'help' && <HelpView lang={lang} />}
          {section === 'about' && <AboutView lang={lang} />}
        </main>
      </div>

      <ImportWizardModal
        open={wizardOpen}
        lang={lang}
        isDesktop={isDesktop}
        onClose={() => setWizardOpen(false)}
        onComplete={handleCompleteImport}
        onOpenArchive={(archivePath) => {
          setPendingArchivePath(archivePath);
          setSection('archives');
        }}
      />
    </div>
  );
}
