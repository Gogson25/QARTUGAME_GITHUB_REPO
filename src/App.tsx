import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  Database,
  FolderKanban,
  FolderPlus,
  Hammer,
  HelpCircle,
  Home,
  Info,
  Languages,
  LayoutDashboard,
  Menu,
  Mic,
  PackageCheck,
  Palette,
  PanelLeftOpen,
  Play,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Type,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  AudioAsset,
  BuildHistoryEntry,
  CharacterProfile,
  DiagnosticLogEntry,
  DiagnosticReportSummary,
  GameFontAsset,
  GameProject,
  GeminiUsageRecord,
  GlossaryTerm,
  HardwareInfo,
  InGameChecklistItem,
  NavSection,
  ProjectBackupRecord,
  RecoveryPoint,
  RestorePoint,
  SaveStateInfo,
  SubtitleCue,
  TmUsageEvent,
  ToolRegistryEntry,
  TranslationEntry,
  TranslationMemoryEntry,
  TranslationStatus,
  UpdateChannel,
  UpdaterState,
  UserFontItem,
  WorkflowStage,
} from './shared/types';
import { NAV_LABELS, t } from './shared/i18n';
import { validateTranslationEntry } from './shared/georgianQuality';
import { DEFAULT_GEMINI_FALLBACK_ORDER, GEMINI_DEFAULT_MODEL } from './shared/geminiPrompts';
import { DEFAULT_TM_SETTINGS, mergeOrUpsertTmRecord, normalizeTmRecord } from './shared/tmEngine';
import { applyThemeToDocument, DEFAULT_THEME_SETTINGS } from './shared/themes';
import { computeFontCompatibility, computeFontWorkflowStatus } from './shared/localizationDiagnostics';
import {
  BROWSER_GLOBAL_FONTS_KEY,
  deleteBrowserFontBinary,
  importBrowserFontFiles,
  readBrowserUserFontMeta,
  writeBrowserUserFontMeta,
} from './shared/browserFontStore';
import {
  createBrowserBackup,
  deleteBrowserBackupSafe,
  deleteBrowserRecoveryPoint,
  listBrowserBackups,
  listBrowserRecoveryPoints,
  restoreBrowserBackup,
  restoreBrowserRecoveryPoint,
  runBrowserSystemDiagnostics,
  saveBrowserRecoveryPoint,
  validateBrowserBackup,
} from './shared/browserReliability';
import { CANDIDATE_OLLAMA_MODELS, INITIAL_CHECKLIST, INITIAL_TOOL_REGISTRY } from './data/catalog';
import { QartuLogo } from './components/QartuLogo';
import { CoverImage } from './components/CoverImage';
import { CircularProgress } from './components/CircularProgress';
import { ImportWizardModal, type ImportCompletePayload } from './components/ImportWizardModal';
import { TestBuildModal } from './components/TestBuildModal';
import { WorkflowGuideBar } from './components/WorkflowGuideBar';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { ThemeEnvironment } from './components/themes/ThemeEnvironment';
import { WelcomeOnboardingModal } from './components/WelcomeOnboardingModal';
import { GuidedTourOverlay } from './components/GuidedTourOverlay';
import { WindowTitleBarControls } from './components/WindowTitleBar';
import {
  advanceOnboardingStep,
  advanceTourStep,
  completeOnboardingState,
  createDefaultOnboardingState,
  createDefaultTourState,
  evaluateFirstRunOnboarding,
  type GuidedTourStep,
  previousTourStep,
  sanitizeOnboardingState,
  sanitizeTourState,
  skipOnboardingState,
  skipTourState,
  startOrRestartTourState,
} from './shared/onboarding';
import { DashboardView } from './views/DashboardView';
import { SetupCenterView } from './views/SetupCenterView';
import { GamesLibraryView } from './views/GamesLibraryView';
import { GameOverviewView } from './views/GameOverviewView';
import { type ArchiveImportPayload } from './views/ArchiveExplorerView';
import { ResourcesView, type ResourceTab } from './views/ResourcesView';
import { TranslationWorkspaceView } from './views/TranslationWorkspaceView';
import { GlossaryView } from './views/GlossaryView';
import { TranslationMemoryView } from './views/TranslationMemoryView';
import { ModelsView } from './views/ModelsView';
import { ReviewView } from './views/ReviewView';
import { BuildTestView } from './views/BuildTestView';
import { BackupsView } from './views/BackupsView';
import { DiagnosticsView } from './views/DiagnosticsView';
import { ToolsView } from './views/ToolsView';
import { SettingsView, type SettingsTab } from './views/SettingsView';
import { HelpView } from './views/HelpView';
import { AboutView } from './views/AboutView';
import { StartupUpdateModal } from './components/StartupUpdateModal';
import { UpdateToastBanner } from './components/UpdateToastBanner';
import {
  executeDownloadUpdateAction,
  executeInstallAndRestartAction,
  fetchGitHubReleasesWithDiagnostics,
  formatMissingAssetsLabel,
  getDefaultUpdateSettings,
  isSafeUpdateUrl,
  QARTUGAME_FALLBACK_APP_VERSION,
  QARTUGAME_GITHUB_REPO_SLUG,
  QARTUGAME_RELEASES_HTML_URL,
  selectBestReleaseForChannel,
  UpdateDiscoveryError,
} from './shared/updaterUtils';

const STORAGE_KEY = 'qartugame_state_v2';
const LAST_PROJECT_STORAGE_KEY = 'qartugame_last_project_id';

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
  geminiBackupModelId: 'gemini-2.5-flash',
  geminiFallbackPolicy: 'fallback_to_backup',
  geminiFallbackOrder: DEFAULT_GEMINI_FALLBACK_ORDER,
  geminiAutoReview: false,
  geminiThinkingLevel: 'minimal',
  aiBatchSize: 50,
  aiConcurrency: 6,
  aiContextWindow: 8192,
  defaultProfile: 'natural_ka',
  defaultTranslationMode: 'natural',
  defaultGeorgianFontId: 'noto-sans-georgian',
  autoBackupBeforeInstall: true,
  requireInstallConfirmation: true,
  restorePointRetention: 5,
  advancedMode: false,
  processingMode: 'balanced',
  autosaveIntervalSec: 30,
  editorFontSize: 14,
  backupSettings: {
    autoBackupEnabled: true,
    autoBackupIntervalMinutes: 15,
    backupBeforeRiskOps: true,
    maxBackupsPerProject: 10,
  },
  tmSettings: DEFAULT_TM_SETTINGS,
  theme: DEFAULT_THEME_SETTINGS,
  updateSettings: getDefaultUpdateSettings(),
  closeToTray: true,
  minimizeToTray: true,
};

interface NavGroupItem {
  id: NavSection | 'add_game';
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_GROUPS: Array<{
  id: 'main' | 'workspace' | 'system';
  label: { ka: string; en: string };
  items: NavGroupItem[];
}> = [
  {
    id: 'main',
    label: { ka: 'მთავარი', en: 'Main' },
    items: [
      { id: 'dashboard', icon: Home },
      { id: 'games', icon: FolderKanban },
      { id: 'add_game', icon: FolderPlus },
    ],
  },
  {
    id: 'workspace',
    label: { ka: 'სამუშაო სივრცე', en: 'Workspace' },
    items: [
      { id: 'overview', icon: LayoutDashboard },
      { id: 'translation', icon: Languages },
      { id: 'tm', icon: Database },
      { id: 'glossary', icon: BookOpen },
      { id: 'fonts', icon: Type },
      { id: 'audio', icon: Mic },
      { id: 'review', icon: ShieldCheck },
      { id: 'build', icon: PackageCheck },
    ],
  },
  {
    id: 'system',
    label: { ka: 'სისტემა', en: 'System' },
    items: [
      { id: 'diagnostics', icon: Stethoscope },
      { id: 'backups', icon: Archive },
      { id: 'settings', icon: Settings },
    ],
  },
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

  const [section, setSectionRaw] = useState<NavSection>('dashboard');
  const [resourceTab, setResourceTab] = useState<ResourceTab>('archives');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('ai');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);

  const setSection = (next: NavSection) => {
    if (next === 'archives') {
      setResourceTab('archives');
      setSectionRaw('resources');
      return;
    }
    if (next === 'fonts') {
      setResourceTab('fonts');
      setSectionRaw('resources');
      return;
    }
    if (next === 'audio') {
      setResourceTab('audio');
      setSectionRaw('resources');
      return;
    }
    if (next === 'models') {
      setSettingsTab('models');
      setSectionRaw('settings');
      return;
    }
    if (next === 'tools' || next === 'setup') {
      setSettingsTab('dependencies');
      setSectionRaw('settings');
      return;
    }
    if (next === 'help' || next === 'about') {
      setSettingsTab('about');
      setSectionRaw('settings');
      return;
    }
    setSectionRaw(next);
  };
  const [wizardOpen, setWizardOpen] = useState(false);

  // Strictly EMPTY initial state — zero preloaded fake/demo projects
  const [projects, setProjects] = useState<GameProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [entries, setEntries] = useState<TranslationEntry[]>([]);
  const [glossary, setGlossary] = useState<GlossaryTerm[]>([]);
  const [characters, setCharacters] = useState<CharacterProfile[]>([]);
  const [tmEntries, setTmEntries] = useState<TranslationMemoryEntry[]>([]);
  const [tmUsageEvents, setTmUsageEvents] = useState<TmUsageEvent[]>([]);
  const [usageHistory, setUsageHistory] = useState<GeminiUsageRecord[]>([]);
  const [fonts, setFonts] = useState<GameFontAsset[]>([]);
  const [userFonts, setUserFonts] = useState<UserFontItem[]>([]);
  const [desktopGlobalFontUsage, setDesktopGlobalFontUsage] = useState<
    Record<string, { totalAssignments: number; projects: Array<{ projectId: string; projectName: string; count: number }> }>
  >({});
  const [audioAssets, setAudioAssets] = useState<AudioAsset[]>([]);
  const [subtitles, setSubtitles] = useState<SubtitleCue[]>([]);
  const [builds, setBuilds] = useState<BuildHistoryEntry[]>([]);
  const [restorePoints, setRestorePoints] = useState<RestorePoint[]>([]);
  const [backups, setBackups] = useState<ProjectBackupRecord[]>([]);
  const [recoveryPoints, setRecoveryPoints] = useState<RecoveryPoint[]>([]);
  const [diagnosticReport, setDiagnosticReport] = useState<DiagnosticReportSummary | null>(null);
  const [saveState, setSaveState] = useState<SaveStateInfo>({ status: 'saved', dirtyCount: 0 });
  const [testBuildOpen, setTestBuildOpen] = useState(false);
  const [checklist, setChecklist] = useState<InGameChecklistItem[]>(INITIAL_CHECKLIST);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [previewTheme, setPreviewTheme] = useState<AppSettings['theme'] | null>(null);
  const [tools, setTools] = useState<ToolRegistryEntry[]>(INITIAL_TOOL_REGISTRY);
  const [hardware, setHardware] = useState<HardwareInfo | null>(null);
  const [logs, setLogs] = useState<DiagnosticLogEntry[]>([]);
  const [focusEntryId, setFocusEntryId] = useState<string | null>(null);
  const [focusFilterErrors, setFocusFilterErrors] = useState(false);
  const [hasExtractedArchive, setHasExtractedArchive] = useState(false);
  const [pendingArchivePath, setPendingArchivePath] = useState<string | null>(null);
  const entrySaveTimersRef = useRef<Map<string, number>>(new Map());
  const updaterActionInFlightRef = useRef(false);
  const browserDirtyRef = useRef(0);
  const latestEntriesRef = useRef<TranslationEntry[]>([]);
  const latestActiveProjectRef = useRef<GameProject | null>(null);
  const latestSaveStateRef = useRef<SaveStateInfo>({ status: 'saved', dirtyCount: 0 });
  const [updaterState, setUpdaterState] = useState<UpdaterState>(() => ({
    stage: 'idle',
    edition: typeof window !== 'undefined' && window.qartuAPI?.isDesktop ? 'dev' : 'browser',
    currentVersion:
      typeof window !== 'undefined' && window.qartuAPI?.appVersion
        ? window.qartuAPI.appVersion
        : import.meta.env.VITE_APP_VERSION || QARTUGAME_FALLBACK_APP_VERSION,
    channel: 'stable',
    isStartupCheck: false,
    availableRelease: null,
    latestKnownRelease: null,
    metadataVerified: null,
    requiredAssetsAvailable: null,
    latestYmlVersion: null,
    progress: null,
    error: null,
    errorCode: null,
    statusCode: null,
    diagnosticDetails: null,
    portableUpdateReadyPath: null,
    supportsAutoInstall: false,
    updateSource: QARTUGAME_RELEASES_HTML_URL,
    checkInProgress: false,
    deferredByUser: false,
  }));

  useEffect(() => {
    latestEntriesRef.current = entries;
  }, [entries]);

  useEffect(() => {
    latestSaveStateRef.current = saveState;
  }, [saveState]);

  useEffect(() => {
    latestActiveProjectRef.current = projects.find((p) => p.id === activeProjectId) ?? null;
  }, [projects, activeProjectId]);

  useEffect(() => {
    if (!isDesktop || !window.qartuAPI) return;
    const api = window.qartuAPI;
    let unsubState: (() => void) | undefined;
    let unsubFlush: (() => void) | undefined;

    if (api.updaterGetState) {
      void api.updaterGetState().then(setUpdaterState).catch(() => {});
    }
    if (api.onUpdaterState) {
      unsubState = api.onUpdaterState((next) => {
        setUpdaterState(next);
      });
    }
    if (api.onUpdaterBeforeQuitFlush) {
      unsubFlush = api.onUpdaterBeforeQuitFlush(() => {
        void (async () => {
          let remainingUnsaved = 0;
          try {
            const pendingIds = Array.from(entrySaveTimersRef.current.keys());
            for (const timerId of entrySaveTimersRef.current.values()) {
              window.clearTimeout(timerId);
            }
            entrySaveTimersRef.current.clear();

            const proj = latestActiveProjectRef.current;
            if (proj && pendingIds.length > 0) {
              const idSet = new Set(pendingIds);
              const dirtyEntries = latestEntriesRef.current.filter((e) => idSet.has(e.id) && e.projectId === proj.id);
              if (dirtyEntries.length > 0) {
                const ok = await api.dbUpsertEntriesBatch(proj.id, dirtyEntries);
                if (!ok) remainingUnsaved = dirtyEntries.length;
              }
            }
            if (proj && api.recoverySave) {
              await api.recoverySave({
                projectId: proj.id,
                trigger: 'autosave',
                dirtyCount: remainingUnsaved,
                summary: 'Pre-update safety snapshot',
              });
            }
          } catch {
            remainingUnsaved = latestSaveStateRef.current.dirtyCount;
          } finally {
            if (api.updaterConfirmFlushComplete) {
              await api.updaterConfirmFlushComplete({ unsavedCount: remainingUnsaved }).catch(() => {});
            }
          }
        })();
      });
    }

    let unsubTrayNav: (() => void) | undefined;
    if (api.onTrayNavigate) {
      unsubTrayNav = api.onTrayNavigate((target) => {
        if (target === 'updates') {
          setSettingsTab('about');
          setSectionRaw('settings');
          return;
        }
        if (target === 'settings') {
          setSectionRaw('settings');
        }
      });
    }

    return () => {
      unsubState?.();
      unsubFlush?.();
      unsubTrayNav?.();
    };
  }, [isDesktop]);

  useEffect(() => {
    const timers = entrySaveTimersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  const handleCheckUpdates = async () => {
    if (isDesktop && window.qartuAPI?.updaterCheckNow) {
      const next = await window.qartuAPI.updaterCheckNow({ manual: true, isStartup: false });
      setUpdaterState(next);
      return;
    }

    // Honest browser-mode check against official public GitHub Releases API
    const channel: UpdateChannel = settings.updateSettings?.channel ?? updaterState.channel ?? 'stable';
    const now = new Date().toISOString();
    setUpdaterState((prev) => ({
      ...prev,
      stage: 'checking',
      checkInProgress: true,
      error: null,
      errorCode: null,
      statusCode: null,
      diagnosticDetails: null,
      channel,
      lastCheckedAt: now,
    }));

    try {
      const releases = await fetchGitHubReleasesWithDiagnostics({
        userAgent: `QartuGame/${updaterState.currentVersion}`,
      });

      if (releases.length === 0) {
        setUpdaterState((prev) => ({
          ...prev,
          stage: 'up_to_date',
          checkInProgress: false,
          availableRelease: null,
          latestKnownRelease: null,
          metadataVerified: true,
          requiredAssetsAvailable: null,
          latestYmlVersion: null,
          error: null,
          errorCode: null,
          statusCode: 'NO_PUBLISHED_RELEASES',
          diagnosticDetails: 'Repository reachable; 0 releases published.',
          lastCheckedAt: now,
          lastSuccessfulCheckAt: now,
          lastCheckMessage: `No published releases found on ${QARTUGAME_GITHUB_REPO_SLUG} yet. Installed: v${prev.currentVersion}.`,
          lastCheckMessageKa: `${QARTUGAME_GITHUB_REPO_SLUG}-ზე გამოქვეყნებული რელიზები ჯერ არ არის. დაყენებულია: v${prev.currentVersion}.`,
        }));
        return;
      }

      const {
        best,
        latestCheckedCandidate,
        incompleteNewerCandidate,
        rejectedCount,
        invalidMetadataCount,
      } = selectBestReleaseForChannel(
        releases,
        updaterState.currentVersion,
        channel,
        'browser',
      );

      if (!best) {
        if (incompleteNewerCandidate) {
          const missingLabel = formatMissingAssetsLabel(incompleteNewerCandidate, 'browser');
          const msgEn = `Release v${incompleteNewerCandidate.version} was found on GitHub, but required Windows asset(s) are missing: ${missingLabel}.`;
          const msgKa = `GitHub-ზე მოიძებნა v${incompleteNewerCandidate.version}, მაგრამ აკლია სავალდებულო ფაილები: ${missingLabel}.`;
          setUpdaterState((prev) => ({
            ...prev,
            stage: 'error',
            checkInProgress: false,
            availableRelease: null,
            latestKnownRelease: incompleteNewerCandidate,
            metadataVerified: false,
            requiredAssetsAvailable: false,
            latestYmlVersion: null,
            error: msgEn,
            errorCode: 'MISSING_UPDATE_ASSETS',
            statusCode: 'MISSING_UPDATE_ASSETS',
            diagnosticDetails: `Release ${incompleteNewerCandidate.tagName} missing: ${missingLabel}`,
            lastCheckedAt: now,
            lastCheckMessage: msgEn,
            lastCheckMessageKa: msgKa,
          }));
          return;
        }

        if (invalidMetadataCount > 0 && !latestCheckedCandidate && rejectedCount === releases.length) {
          const msgEn = 'GitHub Releases returned entries without valid QartuGame semantic version metadata.';
          const msgKa = 'GitHub Releases-ის ჩანაწერებს აკლია ვალიდური ვერსიის მეტამონაცემები.';
          setUpdaterState((prev) => ({
            ...prev,
            stage: 'error',
            checkInProgress: false,
            availableRelease: null,
            latestKnownRelease: null,
            metadataVerified: false,
            requiredAssetsAvailable: false,
            latestYmlVersion: null,
            error: msgEn,
            errorCode: 'INVALID_RELEASE_METADATA',
            statusCode: 'INVALID_RELEASE_METADATA',
            lastCheckedAt: now,
            lastCheckMessage: msgEn,
            lastCheckMessageKa: msgKa,
          }));
          return;
        }

        setUpdaterState((prev) => ({
          ...prev,
          stage: 'up_to_date',
          checkInProgress: false,
          availableRelease: null,
          latestKnownRelease: latestCheckedCandidate,
          metadataVerified: Boolean(latestCheckedCandidate),
          requiredAssetsAvailable: latestCheckedCandidate
            ? Boolean(latestCheckedCandidate.nsisAsset || latestCheckedCandidate.portableAsset)
            : null,
          latestYmlVersion: latestCheckedCandidate?.latestYmlPresent ? latestCheckedCandidate.version : null,
          error: null,
          errorCode: null,
          statusCode: latestCheckedCandidate ? 'NO_NEWER_VERSION' : 'NO_PUBLISHED_RELEASES',
          lastCheckedAt: now,
          lastSuccessfulCheckAt: now,
          lastCheckMessage: `QartuGame v${prev.currentVersion} is up to date (${channel} channel).`,
          lastCheckMessageKa: `QartuGame v${prev.currentVersion} განახლებულია (${channel} არხი).`,
        }));
        return;
      }

      setUpdaterState((prev) => ({
        ...prev,
        stage: 'available',
        checkInProgress: false,
        availableRelease: best,
        latestKnownRelease: best,
        metadataVerified: best.latestYmlPresent,
        requiredAssetsAvailable: Boolean(best.nsisAsset || best.portableAsset),
        latestYmlVersion: best.latestYmlPresent ? best.version : null,
        deferredByUser: false,
        statusCode: 'UPDATE_AVAILABLE',
        lastCheckedAt: now,
        lastSuccessfulCheckAt: now,
        lastCheckMessage: `QartuGame v${best.version} (${best.channel}) is available on GitHub.`,
        lastCheckMessageKa: `GitHub-ზე ხელმისაწვდომია QartuGame v${best.version} (${best.channel}).`,
      }));
    } catch (err) {
      if (err instanceof UpdateDiscoveryError) {
        setUpdaterState((prev) => ({
          ...prev,
          stage: 'error',
          checkInProgress: false,
          metadataVerified: false,
          requiredAssetsAvailable: null,
          error: err.message,
          errorCode: err.code,
          statusCode: err.code,
          diagnosticDetails: err.httpStatus ? `HTTP ${err.httpStatus}` : err.code,
          lastCheckedAt: now,
          lastCheckMessage: err.message,
          lastCheckMessageKa: err.messageKa,
        }));
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unable to reach GitHub Releases.';
      setUpdaterState((prev) => ({
        ...prev,
        stage: 'error',
        checkInProgress: false,
        metadataVerified: false,
        requiredAssetsAvailable: null,
        error: msg,
        errorCode: 'UPDATE_NETWORK_ERROR',
        statusCode: 'UPDATE_NETWORK_ERROR',
        lastCheckedAt: now,
        lastCheckMessage: msg,
        lastCheckMessageKa: 'GitHub Releases-თან დაკავშირება ვერ მოხერხდა.',
      }));
    }
  };

  const handleDownloadUpdate = async () => {
    if (updaterActionInFlightRef.current) return;
    updaterActionInFlightRef.current = true;
    try {
      await executeDownloadUpdateAction({
        isDesktop,
        updaterDownload: window.qartuAPI?.updaterDownload,
        applyErrorPatch: setUpdaterState,
      });
    } finally {
      updaterActionInFlightRef.current = false;
    }
  };

  const handleInstallAndRestartUpdate = async () => {
    if (updaterActionInFlightRef.current) return;
    updaterActionInFlightRef.current = true;
    try {
      await executeInstallAndRestartAction({
        isDesktop,
        updaterInstallAndRestart: window.qartuAPI?.updaterInstallAndRestart,
        applyErrorPatch: setUpdaterState,
      });
    } finally {
      updaterActionInFlightRef.current = false;
    }
  };

  const handleDeferUpdate = async () => {
    if (isDesktop && window.qartuAPI?.updaterDefer) {
      const next = await window.qartuAPI.updaterDefer();
      setUpdaterState(next);
      return;
    }
    setUpdaterState((prev) => ({ ...prev, deferredByUser: true, isStartupCheck: false }));
  };

  const handleSkipUpdateVersion = async (version?: string) => {
    if (isDesktop && window.qartuAPI?.updaterSkipVersion) {
      const next = await window.qartuAPI.updaterSkipVersion(version);
      setUpdaterState(next);
      return;
    }
    setUpdaterState((prev) => ({
      ...prev,
      deferredByUser: true,
      isStartupCheck: false,
      stage: 'up_to_date',
      availableRelease: null,
    }));
  };

  const handleChangeUpdateChannel = async (channel: UpdateChannel) => {
    const current = settings.updateSettings ?? getDefaultUpdateSettings();
    updateSettings({ updateSettings: { ...current, channel, skippedVersion: undefined } });
    if (isDesktop && window.qartuAPI?.updaterSetChannel) {
      const next = await window.qartuAPI.updaterSetChannel(channel);
      setUpdaterState(next);
      return;
    }
    setUpdaterState((prev) => ({
      ...prev,
      channel,
      availableRelease: null,
      error: null,
      errorCode: null,
      stage: 'idle',
    }));
  };

  const handleOpenReleasePage = (url?: string) => {
    const target = isSafeUpdateUrl(url) ? url : QARTUGAME_RELEASES_HTML_URL;
    if (isDesktop && window.qartuAPI?.updaterOpenReleasePage) {
      void window.qartuAPI.updaterOpenReleasePage(target);
      return;
    }
    if (isDesktop && window.qartuAPI?.openExternalSafe) {
      void window.qartuAPI.openExternalSafe(target);
      return;
    }
    window.open(target, '_blank', 'noopener,noreferrer');
  };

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
      void api.checkToolRegistry().then(setTools);
      void api.getHardwareInfo().then(setHardware);
      void api.dbGetTm().then((rows) => setTmEntries(rows.map(normalizeTmRecord)));
      if (api.dbGetTmUsageEvents) {
        void api.dbGetTmUsageEvents().then(setTmUsageEvents).catch(() => {});
      }
      void api.dbGetLogs().then(setLogs);
      if (api.fontsGetGlobalUsage) {
        void api.fontsGetGlobalUsage().then(setDesktopGlobalFontUsage).catch(() => {});
      }
      // Wait for both settings and projects before deciding first-run onboarding
      void Promise.all([api.dbGetSettings(), api.dbGetProjects()]).then(async ([saved, dbProjects]) => {
        const hasPersistedSettings = Boolean(saved && Object.keys(saved).length > 0);
        const sanitizedOnboarding = sanitizeOnboardingState(saved?.onboarding);
        const sanitizedTour = sanitizeTourState(saved?.tour);
        const decision = evaluateFirstRunOnboarding({
          hasPersistedSettings,
          existingProjectsCount: dbProjects.length,
          onboarding: sanitizedOnboarding,
        });

        let resolvedOnboarding = sanitizedOnboarding;
        if (decision.markExistingSilent) {
          resolvedOnboarding = createDefaultOnboardingState({
            status: 'completed',
            installDetectedAsExisting: true,
            completedAt: new Date().toISOString(),
          });
          void api.dbSaveSettings({ onboarding: resolvedOnboarding });
        } else if (decision.shouldShow && !resolvedOnboarding) {
          resolvedOnboarding = createDefaultOnboardingState({ status: 'in_progress' });
          void api.dbSaveSettings({ onboarding: resolvedOnboarding });
        }

        if (hasPersistedSettings || resolvedOnboarding || sanitizedTour) {
          const resolvedCloseToTray = saved?.closeToTray ?? saved?.minimizeToTray ?? true;
          setSettings((prev) => ({
            ...prev,
            ...(saved ?? {}),
            closeToTray: resolvedCloseToTray,
            minimizeToTray: resolvedCloseToTray,
            ...(resolvedOnboarding ? { onboarding: resolvedOnboarding } : {}),
            ...(sanitizedTour ? { tour: sanitizedTour } : {}),
          }));
        }

        if (decision.shouldShow) {
          setOnboardingOpen(true);
        }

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
          let rememberedId = '';
          try {
            rememberedId = localStorage.getItem(LAST_PROJECT_STORAGE_KEY) || '';
          } catch {
            // ignore
          }
          const initialProj = hydratedProjects.find((p) => p.id === rememberedId) ?? hydratedProjects[0];
          setActiveProjectId(initialProj.id);
          const [pEntries, pGlossary, pChars, pFonts, pUserFonts, pAudio, pSubs, pBuilds, pRps, pBackups, pRecovery] = await Promise.all([
            api.dbGetEntries(initialProj.id),
            api.dbGetGlossary(initialProj.id),
            api.dbGetCharacters(initialProj.id),
            api.dbGetFonts(initialProj.id),
            api.fontsGetUserLibrary ? api.fontsGetUserLibrary(initialProj.id) : Promise.resolve([]),
            api.dbGetAudioAssets(initialProj.id),
            api.dbGetSubtitles(initialProj.id),
            api.dbGetBuilds(initialProj.id),
            api.dbGetRestorePoints(initialProj.id),
            api.backupsList ? api.backupsList(initialProj.id) : Promise.resolve([]),
            api.recoveryList ? api.recoveryList(initialProj.id) : Promise.resolve([]),
          ]);
          setEntries(pEntries);
          setGlossary(pGlossary);
          setCharacters(pChars);
          setFonts(pFonts);
          setUserFonts(pUserFonts);
          setAudioAssets(pAudio);
          setSubtitles(pSubs);
          setBuilds(pBuilds);
          setRestorePoints(pRps);
          setBackups(pBackups);
          setRecoveryPoints(pRecovery);
          if (pRecovery.length > 0) {
            setSaveState({ status: 'recovery_available', dirtyCount: 0, lastSavedAt: pRecovery[0].createdAt });
          }
          if (api.dbGetUsageHistory) {
            void api.dbGetUsageHistory(initialProj.id).then(setUsageHistory).catch(() => {});
          }
        } else if (api.fontsGetUserLibrary) {
          void api.fontsGetUserLibrary(BROWSER_GLOBAL_FONTS_KEY).then(setUserFonts).catch(() => {});
        }
      });
      return;
    }

    try {
      setUserFonts(readBrowserUserFontMeta(BROWSER_GLOBAL_FONTS_KEY));
      setBackups(listBrowserBackups());
      const bRec = listBrowserRecoveryPoints();
      setRecoveryPoints(bRec);
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) {
        const freshDecision = evaluateFirstRunOnboarding({
          hasPersistedSettings: false,
          existingProjectsCount: 0,
          onboarding: undefined,
        });
        if (freshDecision.shouldShow) {
          setSettings((prev) => ({
            ...prev,
            onboarding: createDefaultOnboardingState({ status: 'in_progress' }),
          }));
          setOnboardingOpen(true);
        }
        return;
      }
      const parsed = JSON.parse(saved) as Partial<{
        projects: GameProject[];
        activeProjectId: string;
        entries: TranslationEntry[];
        glossary: GlossaryTerm[];
        characters: CharacterProfile[];
        tmEntries: TranslationMemoryEntry[];
        tmUsageEvents: TmUsageEvent[];
        usageHistory: GeminiUsageRecord[];
        fonts: GameFontAsset[];
        audioAssets: AudioAsset[];
        subtitles: SubtitleCue[];
        builds: BuildHistoryEntry[];
        restorePoints: RestorePoint[];
        checklist: InGameChecklistItem[];
        settings: AppSettings;
        logs: DiagnosticLogEntry[];
      }>;
      const existingProjectsCount = Array.isArray(parsed.projects) ? parsed.projects.length : 0;
      if (Array.isArray(parsed.projects)) setProjects(parsed.projects);
      let rememberedBrowserId = '';
      try {
        rememberedBrowserId = localStorage.getItem(LAST_PROJECT_STORAGE_KEY) || '';
      } catch {
        // ignore
      }
      let resolvedBrowserPid = '';
      if (rememberedBrowserId && Array.isArray(parsed.projects) && parsed.projects.some((p) => p.id === rememberedBrowserId)) {
        resolvedBrowserPid = rememberedBrowserId;
      } else if (parsed.activeProjectId) {
        resolvedBrowserPid = parsed.activeProjectId;
      } else if (Array.isArray(parsed.projects) && parsed.projects[0]?.id) {
        resolvedBrowserPid = parsed.projects[0].id;
      }
      if (resolvedBrowserPid) {
        setActiveProjectId(resolvedBrowserPid);
      }
      if (Array.isArray(parsed.entries)) setEntries(parsed.entries);
      if (Array.isArray(parsed.glossary)) setGlossary(parsed.glossary);
      if (Array.isArray(parsed.characters)) setCharacters(parsed.characters);
      if (Array.isArray(parsed.tmEntries)) setTmEntries(parsed.tmEntries.map(normalizeTmRecord));
      if (Array.isArray(parsed.tmUsageEvents)) setTmUsageEvents(parsed.tmUsageEvents);
      if (Array.isArray(parsed.usageHistory)) setUsageHistory(parsed.usageHistory);
      if (Array.isArray(parsed.fonts)) setFonts(parsed.fonts);
      if (Array.isArray(parsed.audioAssets)) setAudioAssets(parsed.audioAssets);
      if (Array.isArray(parsed.subtitles)) setSubtitles(parsed.subtitles);
      if (Array.isArray(parsed.builds)) setBuilds(parsed.builds);
      if (Array.isArray(parsed.restorePoints)) setRestorePoints(parsed.restorePoints);
      if (Array.isArray(parsed.checklist)) setChecklist(parsed.checklist);

      const sanitizedOnboarding = sanitizeOnboardingState(parsed.settings?.onboarding);
      const sanitizedTour = sanitizeTourState(parsed.settings?.tour);
      const decision = evaluateFirstRunOnboarding({
        hasPersistedSettings: Boolean(parsed.settings),
        existingProjectsCount,
        onboarding: sanitizedOnboarding,
      });
      let resolvedOnboarding = sanitizedOnboarding;
      if (decision.markExistingSilent) {
        resolvedOnboarding = createDefaultOnboardingState({
          status: 'completed',
          installDetectedAsExisting: true,
          completedAt: new Date().toISOString(),
        });
      } else if (decision.shouldShow && !resolvedOnboarding) {
        resolvedOnboarding = createDefaultOnboardingState({ status: 'in_progress' });
      }

      if (parsed.settings) {
        const resolvedCloseToTray = parsed.settings.closeToTray ?? parsed.settings.minimizeToTray ?? true;
        setSettings({
          ...DEFAULT_SETTINGS,
          ...parsed.settings,
          closeToTray: resolvedCloseToTray,
          minimizeToTray: resolvedCloseToTray,
          tmSettings: { ...DEFAULT_TM_SETTINGS, ...(parsed.settings.tmSettings ?? {}) },
          backupSettings: {
            autoBackupEnabled: true,
            autoBackupIntervalMinutes: 15,
            backupBeforeRiskOps: true,
            maxBackupsPerProject: 10,
            ...(parsed.settings.backupSettings ?? {}),
          },
          ...(resolvedOnboarding ? { onboarding: resolvedOnboarding } : {}),
          ...(sanitizedTour ? { tour: sanitizedTour } : {}),
        });
      } else if (resolvedOnboarding || sanitizedTour) {
        setSettings((prev) => ({
          ...prev,
          ...(resolvedOnboarding ? { onboarding: resolvedOnboarding } : {}),
          ...(sanitizedTour ? { tour: sanitizedTour } : {}),
        }));
      }
      if (decision.shouldShow) {
        setOnboardingOpen(true);
      }

      if (Array.isArray(parsed.logs)) setLogs(parsed.logs);
      if (bRec.length > 0) {
        setSaveState({ status: 'recovery_available', dirtyCount: 0, lastSavedAt: bRec[0].createdAt });
      }
    } catch {
      // Ignore corrupt browser cache and remain clean
    }
  }, [isDesktop]);

  // Persist browser state automatically with honest async save state tracking
  useEffect(() => {
    if (isDesktop) return;
    setSaveState((prev) => ({ ...prev, status: 'saving', dirtyCount: browserDirtyRef.current + 1 }));
    const timer = window.setTimeout(() => {
      const serialized = JSON.stringify({
        projects,
        activeProjectId,
        entries,
        glossary,
        characters,
        tmEntries,
        tmUsageEvents: tmUsageEvents.slice(0, 2000),
        usageHistory: usageHistory.slice(0, 500),
        fonts,
        audioAssets,
        subtitles,
        builds,
        restorePoints,
        checklist,
        settings,
        logs: logs.slice(0, 100),
      });
      try {
        localStorage.setItem(STORAGE_KEY, serialized);
        browserDirtyRef.current = 0;
        setSaveState({ status: 'saved', dirtyCount: 0, lastSavedAt: new Date().toISOString() });
      } catch (err) {
        try {
          // Reclaim recovery cache if legacy blobs consumed localStorage quota, then retry primary save
          localStorage.removeItem('qartugame_browser_recovery_v1');
          localStorage.setItem(STORAGE_KEY, serialized);
          browserDirtyRef.current = 0;
          setRecoveryPoints([]);
          setSaveState({ status: 'saved', dirtyCount: 0, lastSavedAt: new Date().toISOString() });
        } catch (retryErr) {
          setSaveState({
            status: 'error',
            dirtyCount: browserDirtyRef.current + 1,
            error: retryErr instanceof Error ? retryErr.message : err instanceof Error ? err.message : 'Browser storage write failed.',
          });
        }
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
    tmUsageEvents,
    usageHistory,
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

  const handleStartTour = () => {
    setCommandPaletteOpen(false);
    setOnboardingOpen(false);
    setPreviewTheme(null);
    updateSettings({ tour: startOrRestartTourState(0) });
    setTourOpen(true);
  };

  const handleOpenWelcome = () => {
    setCommandPaletteOpen(false);
    setTourOpen(false);
    const current = settings.onboarding ?? createDefaultOnboardingState();
    updateSettings({ onboarding: { ...current, status: 'in_progress', currentStep: 0 } });
    setOnboardingOpen(true);
  };

  const handleTourNavigateForStep = (step: GuidedTourStep) => {
    if (!step.navigateTo) return;
    if (step.navigateTo === 'settings' && step.settingsTab) {
      setSettingsTab(step.settingsTab);
      setSectionRaw('settings');
      return;
    }
    setSection(step.navigateTo);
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
    try {
      localStorage.setItem(LAST_PROJECT_STORAGE_KEY, id);
    } catch {
      // ignore
    }
    if (isDesktop && window.qartuAPI) {
      const api = window.qartuAPI;
      void Promise.all([
        api.dbGetEntries(id),
        api.dbGetGlossary(id),
        api.dbGetCharacters(id),
        api.dbGetFonts(id),
        api.fontsGetUserLibrary ? api.fontsGetUserLibrary(id) : Promise.resolve([]),
        api.dbGetAudioAssets(id),
        api.dbGetSubtitles(id),
        api.dbGetBuilds(id),
        api.dbGetRestorePoints(id),
        api.backupsList ? api.backupsList(id) : Promise.resolve([]),
        api.recoveryList ? api.recoveryList(id) : Promise.resolve([]),
      ]).then(([pEntries, pGlossary, pChars, pFonts, pUserFonts, pAudio, pSubs, pBuilds, pRps, pBackups, pRecovery]) => {
        setEntries((prev) => [...prev.filter((e) => e.projectId !== id), ...pEntries]);
        setGlossary((prev) => [...prev.filter((g) => g.projectId !== id), ...pGlossary]);
        setCharacters((prev) => [...prev.filter((c) => c.projectId !== id), ...pChars]);
        setFonts((prev) => [...prev.filter((f) => f.projectId !== id), ...pFonts]);
        setUserFonts(pUserFonts);
        setAudioAssets((prev) => [...prev.filter((a) => a.projectId !== id), ...pAudio]);
        setSubtitles(pSubs);
        setBuilds((prev) => [...prev.filter((b) => b.projectId !== id), ...pBuilds]);
        setRestorePoints((prev) => [...prev.filter((r) => r.projectId !== id), ...pRps]);
        setBackups(pBackups);
        setRecoveryPoints(pRecovery);
        if (api.fontsGetGlobalUsage) {
          void api.fontsGetGlobalUsage().then(setDesktopGlobalFontUsage).catch(() => {});
        }
      });
    } else {
      setUserFonts(readBrowserUserFontMeta(BROWSER_GLOBAL_FONTS_KEY));
      setBackups(listBrowserBackups(id));
      setRecoveryPoints(listBrowserRecoveryPoints(id));
    }
  };

  const handleUpdateEntry = (id: string, patch: Partial<TranslationEntry>, recordHistory = false) => {
    setSaveState((prev) => ({ ...prev, status: 'unsaved', dirtyCount: prev.dirtyCount + 1 }));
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
          setSaveState((s) => ({ ...s, status: 'saving' }));
          void window.qartuAPI
            ?.dbUpsertEntry(entryToSave.projectId, entryToSave)
            .then((ok) => {
              if (ok) {
                setSaveState({
                  status: entrySaveTimersRef.current.size > 0 ? 'unsaved' : 'saved',
                  dirtyCount: entrySaveTimersRef.current.size,
                  lastSavedAt: new Date().toISOString(),
                });
              } else {
                setSaveState((s) => ({
                  status: 'error',
                  dirtyCount: Math.max(1, s.dirtyCount),
                  error: 'Database returned save failure.',
                }));
              }
            })
            .catch((err) => {
              setSaveState((s) => ({
                status: 'error',
                dirtyCount: Math.max(1, s.dirtyCount),
                error: err instanceof Error ? err.message : 'Save failed.',
              }));
            });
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
    setSaveState((prev) => ({ ...prev, status: 'saving', dirtyCount: prev.dirtyCount + updates.length }));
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
        const promises: Promise<boolean>[] = [];
        for (const [pid, rows] of changedByProject.entries()) {
          if (rows.length > 0) {
            promises.push(window.qartuAPI.dbUpsertEntriesBatch(pid, rows));
          }
        }
        if (promises.length > 0) {
          void Promise.all(promises)
            .then((results) => {
              const allOk = results.every(Boolean);
              if (allOk) {
                setSaveState({
                  status: 'saved',
                  dirtyCount: 0,
                  lastSavedAt: new Date().toISOString(),
                });
              } else {
                setSaveState({
                  status: 'error',
                  dirtyCount: updates.length,
                  error: 'Batch database write failed.',
                });
              }
            })
            .catch((err) => {
              setSaveState({
                status: 'error',
                dirtyCount: updates.length,
                error: err instanceof Error ? err.message : 'Batch save failed.',
              });
            });
        } else {
          setSaveState({ status: 'saved', dirtyCount: 0, lastSavedAt: new Date().toISOString() });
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

  const handleSaveTmEntries = (next: TranslationMemoryEntry[]) => {
    const normalized = next.map(normalizeTmRecord);
    setTmEntries(normalized);
    if (isDesktop && window.qartuAPI) {
      void window.qartuAPI.dbSaveTm(normalized);
    }
  };

  const handleRecordTmUsageEvents = (
    events: TmUsageEvent[],
    hitCountsByTmId?: Record<string, { exact?: number; fuzzy?: number; contextual?: number; reuse?: number }>,
  ) => {
    if (events.length > 0) {
      setTmUsageEvents((prev) => [...events, ...prev].slice(0, 2000));
      if (isDesktop && window.qartuAPI?.dbSaveTmUsageEvent) {
        for (const ev of events) {
          void window.qartuAPI.dbSaveTmUsageEvent(ev);
        }
      }
    }
    if (hitCountsByTmId && Object.keys(hitCountsByTmId).length > 0) {
      setTmEntries((prev) => {
        const next = prev.map((rec) => {
          const delta = hitCountsByTmId[rec.id];
          if (!delta) return rec;
          return normalizeTmRecord({
            ...rec,
            reuseCount: (rec.reuseCount ?? 0) + (delta.reuse ?? 0),
            exactMatchCount: (rec.exactMatchCount ?? 0) + (delta.exact ?? 0),
            fuzzyMatchCount: (rec.fuzzyMatchCount ?? 0) + (delta.fuzzy ?? 0),
            contextualMatchCount: (rec.contextualMatchCount ?? 0) + (delta.contextual ?? 0),
            lastReusedAt: new Date().toISOString(),
          });
        });
        if (isDesktop && window.qartuAPI) {
          void window.qartuAPI.dbSaveTm(next);
        }
        return next;
      });
    }
  };

  const handleSaveToTm = (entry: TranslationEntry) => {
    if (!entry.translatedText.trim()) return;
    const now = new Date().toISOString();
    const charProf = entry.speaker
      ? characters.find((c) => c.name.toLowerCase() === entry.speaker!.toLowerCase())
      : undefined;
    const incoming: TranslationMemoryEntry = normalizeTmRecord({
      id: `tm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sourceText: entry.sourceText,
      targetText: entry.translatedText,
      sourceLang: entry.sourceLang,
      targetLang: entry.targetLang,
      projectId: entry.projectId,
      projectName: activeProject?.name ?? 'Project',
      contextCategory: entry.category,
      speaker: entry.speaker,
      filePath: entry.filePath,
      namespace: entry.namespace,
      sourceKey: entry.sourceKey,
      sceneId: entry.sceneId,
      formality: charProf?.formality,
      personality: charProf?.personality,
      contextNote: entry.contextNote,
      translationSource: entry.translationSource,
      aiModel: entry.aiModel,
      scope: 'project',
      approvalStatus: entry.status === 'verified' ? 'approved' : 'unreviewed',
      approved: entry.status === 'verified',
      createdAt: now,
      updatedAt: now,
    });
    setTmEntries((prev) => {
      const merged = mergeOrUpsertTmRecord(prev, incoming, {
        changeSource: entry.aiGenerated ? 'ai_edit' : 'manual',
        allowOverwriteApproved: true,
      });
      if (isDesktop && window.qartuAPI) {
        if (window.qartuAPI.dbUpsertTmRecord) {
          void window.qartuAPI.dbUpsertTmRecord(merged.record);
        } else {
          void window.qartuAPI.dbSaveTm(merged.list);
        }
      }
      return merged.list;
    });
  };

  const handleSaveFontAssignments = async (
    assignments: Record<string, string | null>,
    noReplacementNeededOverrides?: Record<string, boolean>,
  ) => {
    if (!activeProject) return;
    const allIds = Array.from(
      new Set([...Object.keys(assignments), ...Object.keys(noReplacementNeededOverrides ?? {})]),
    );
    if (allIds.length === 0) return;

    if (isDesktop && window.qartuAPI?.fontsSaveAssignments) {
      const updatedProjectFonts = await window.qartuAPI.fontsSaveAssignments({
        projectId: activeProject.id,
        assignments: allIds.map((gameFontId) => {
          const item: {
            gameFontId: string;
            replacementFontId?: string | null;
            noReplacementNeeded?: boolean | null;
          } = { gameFontId };
          if (Object.prototype.hasOwnProperty.call(assignments, gameFontId)) {
            item.replacementFontId = assignments[gameFontId];
          }
          if (noReplacementNeededOverrides && Object.prototype.hasOwnProperty.call(noReplacementNeededOverrides, gameFontId)) {
            item.noReplacementNeeded = noReplacementNeededOverrides[gameFontId];
          }
          return item;
        }),
      });
      setFonts((prev) => [...prev.filter((f) => f.projectId !== activeProject.id), ...updatedProjectFonts]);
      if (window.qartuAPI.fontsGetGlobalUsage) {
        void window.qartuAPI.fontsGetGlobalUsage().then(setDesktopGlobalFontUsage).catch(() => {});
      }
      return;
    }

    setFonts((prev) =>
      prev.map((f) => {
        if (f.projectId !== activeProject.id) return f;
        const hasRep = Object.prototype.hasOwnProperty.call(assignments, f.id);
        const hasNoRep = Boolean(
          noReplacementNeededOverrides && Object.prototype.hasOwnProperty.call(noReplacementNeededOverrides, f.id),
        );
        if (!hasRep && !hasNoRep) return f;
        const repId = hasRep ? (assignments[f.id] ?? undefined) : f.replacementFontId;
        const noRep = hasNoRep
          ? Boolean(noReplacementNeededOverrides![f.id])
          : repId
            ? false
            : f.noReplacementNeeded;
        const next: GameFontAsset = {
          ...f,
          replacementFontId: repId,
          noReplacementNeeded: noRep,
          rebuildValidated: repId === f.replacementFontId ? f.rebuildValidated : false,
          lastBuildStatus: repId === f.replacementFontId ? f.lastBuildStatus : 'none',
          lastBuildError: repId === f.replacementFontId ? f.lastBuildError : undefined,
        };
        const wf = computeFontWorkflowStatus(next, repId, { isSaved: Boolean(repId), rebuildValidated: false });
        return {
          ...next,
          status:
            wf === 'unsupported_structure' || wf === 'offline_atlas'
              ? ('unsupported' as const)
              : repId
                ? ('assigned' as const)
                : next.hasGeorgianGlyphs || noRep
                  ? ('validated' as const)
                  : ('needs_replacement' as const),
          workflowStatus: wf,
        };
      }),
    );
  };

  const handleScanGameFonts = async (projectId: string) => {
    const projObj = projects.find((p) => p.id === projectId);
    if (isDesktop && window.qartuAPI?.fontsScanGame && projObj?.gameDir) {
      const scanRes = await window.qartuAPI.fontsScanGame({
        projectId,
        gameDir: projObj.gameDir,
        aesKey: (projObj as any).aesKey,
      });
      setFonts((prev) => [...prev.filter((f) => f.projectId !== projectId), ...scanRes.fonts]);
      if (window.qartuAPI.fontsGetUserLibrary) {
        const refreshedUsers = await window.qartuAPI.fontsGetUserLibrary(projectId);
        setUserFonts(refreshedUsers);
      }
      if (window.qartuAPI.fontsGetGlobalUsage) {
        void window.qartuAPI.fontsGetGlobalUsage().then(setDesktopGlobalFontUsage).catch(() => {});
      }
    }
  };

  const handleImportUserFonts = async (
    files?: File[],
  ): Promise<{ importedCount: number; skippedDuplicates: string[]; rejected: Array<{ fileName: string; reason: string }> }> => {
    const targetProjectId = activeProject?.id ?? BROWSER_GLOBAL_FONTS_KEY;
    const pTexts = activeProject
      ? activeEntries.filter((e) => e.translatedText.trim().length > 0).map((e) => e.translatedText)
      : [];

    if (isDesktop && window.qartuAPI) {
      if (files && files.length > 0 && window.qartuAPI.fontsImportUserBinary) {
        const importedList: UserFontItem[] = [];
        const skippedDuplicates: string[] = [];
        const rejected: Array<{ fileName: string; reason: string }> = [];
        for (const file of files) {
          const bytes = new Uint8Array(await file.arrayBuffer());
          let binary = '';
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
          }
          const bytesBase64 = btoa(binary);
          const res = await window.qartuAPI.fontsImportUserBinary({
            projectId: targetProjectId,
            fileName: file.name,
            bytesBase64,
            projectTexts: pTexts,
          });
          if (res.ok && res.item) {
            importedList.push(res.item);
          } else if (res.duplicate) {
            skippedDuplicates.push(file.name);
          } else {
            rejected.push({ fileName: file.name, reason: res.error || 'Failed to import font.' });
          }
        }
        if (window.qartuAPI.fontsGetUserLibrary) {
          setUserFonts(await window.qartuAPI.fontsGetUserLibrary(targetProjectId));
        } else if (importedList.length > 0) {
          setUserFonts((prev) => [...importedList, ...prev]);
        }
        return {
          importedCount: importedList.length,
          skippedDuplicates,
          rejected,
        };
      }
      if (window.qartuAPI.fontsImportUserFiles) {
        const res = await window.qartuAPI.fontsImportUserFiles({
          projectId: targetProjectId,
          projectTexts: pTexts,
        });
        if (window.qartuAPI.fontsGetUserLibrary) {
          setUserFonts(await window.qartuAPI.fontsGetUserLibrary(targetProjectId));
        }
        return {
          importedCount: res.imported.length,
          skippedDuplicates: res.skippedDuplicates,
          rejected: res.rejected,
        };
      }
    }

    const res = await importBrowserFontFiles({
      projectId: BROWSER_GLOBAL_FONTS_KEY,
      files: files ?? [],
      existingFonts: userFonts,
      projectTexts: pTexts,
    });
    if (res.imported.length > 0) {
      setUserFonts((prev) => {
        const next = [...res.imported, ...prev];
        writeBrowserUserFontMeta(BROWSER_GLOBAL_FONTS_KEY, next);
        return next;
      });
    }
    return {
      importedCount: res.imported.length,
      skippedDuplicates: res.skippedDuplicates,
      rejected: res.rejected,
    };
  };

  const handleRenameUserFont = async (fontId: string, newName: string) => {
    if (isDesktop && window.qartuAPI?.fontsRenameUserFont) {
      await window.qartuAPI.fontsRenameUserFont({ fontId, name: newName });
    }
    setUserFonts((prev) => {
      const next = prev.map((u) => (u.id === fontId ? { ...u, name: newName } : u));
      if (!isDesktop) writeBrowserUserFontMeta(BROWSER_GLOBAL_FONTS_KEY, next);
      return next;
    });
  };

  const handleUpdateUserFontLicense = async (fontId: string, license: string, redistributable: boolean) => {
    if (isDesktop && window.qartuAPI?.fontsUpdateUserFontLicense) {
      await window.qartuAPI.fontsUpdateUserFontLicense({ fontId, license, redistributable });
    }
    setUserFonts((prev) => {
      const next = prev.map((u) => (u.id === fontId ? { ...u, license, redistributable } : u));
      if (!isDesktop) writeBrowserUserFontMeta(BROWSER_GLOBAL_FONTS_KEY, next);
      return next;
    });
  };

  const handleDeleteUserFont = async (fontId: string) => {
    if (isDesktop && window.qartuAPI?.fontsDeleteUserFont) {
      await window.qartuAPI.fontsDeleteUserFont({
        fontId,
        projectId: activeProject?.id ?? BROWSER_GLOBAL_FONTS_KEY,
      });
      if (window.qartuAPI.fontsGetUserLibrary) {
        setUserFonts(await window.qartuAPI.fontsGetUserLibrary(activeProject?.id ?? BROWSER_GLOBAL_FONTS_KEY));
      }
      if (activeProject) {
        const updatedProjectFonts = await window.qartuAPI.dbGetFonts(activeProject.id);
        setFonts((prev) => [...prev.filter((f) => f.projectId !== activeProject.id), ...updatedProjectFonts]);
      }
      if (window.qartuAPI.fontsGetGlobalUsage) {
        void window.qartuAPI.fontsGetGlobalUsage().then(setDesktopGlobalFontUsage).catch(() => {});
      }
      return;
    }

    await deleteBrowserFontBinary(fontId);
    setUserFonts((prev) => {
      const next = prev.filter((u) => u.id !== fontId);
      writeBrowserUserFontMeta(BROWSER_GLOBAL_FONTS_KEY, next);
      return next;
    });
    setFonts((prev) =>
      prev.map((f) => {
        if (f.replacementFontId !== fontId) return f;
        const wf = computeFontWorkflowStatus(f, undefined);
        return {
          ...f,
          replacementFontId: undefined,
          status: wf === 'unsupported_structure' ? ('unsupported' as const) : ('needs_replacement' as const),
          workflowStatus: wf,
          rebuildValidated: false,
        };
      }),
    );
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
      void window.qartuAPI.dbDeleteProject(id).then(() => {
        if (window.qartuAPI?.fontsGetGlobalUsage) {
          void window.qartuAPI.fontsGetGlobalUsage().then(setDesktopGlobalFontUsage).catch(() => {});
        }
      });
    }
  };

  const handleUpdateProject = (projectId: string, patch: Partial<GameProject>) => {
    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        const next: GameProject = { ...p, ...patch, lastModified: new Date().toISOString() };
        if (isDesktop && window.qartuAPI) {
          void window.qartuAPI.dbSaveProject(next);
        }
        return next;
      }),
    );
  };

  const handleRecordBuild = (
    build: BuildHistoryEntry,
    rp?: RestorePoint,
    backup?: ProjectBackupRecord | null,
  ) => {
    setBuilds((prev) => [build, ...prev.filter((b) => b.id !== build.id)]);
    if (backup) {
      setBackups((prev) => [backup, ...prev.filter((b) => b.id !== backup.id)]);
    }
    if (rp) {
      setRestorePoints((prev) => [rp, ...prev]);
      setProjects((prev) =>
        prev.map((p) =>
          p.id === build.projectId
            ? {
                ...p,
                status: 'installed',
                lastTestBuildId: build.isTestBuild ? build.id : p.lastTestBuildId,
              }
            : p,
        ),
      );
    } else if (!build.dryRun) {
      setProjects((prev) =>
        prev.map((p) =>
          p.id === build.projectId
            ? {
                ...p,
                status: build.isTestBuild ? p.status : 'built',
                lastTestBuildId: build.isTestBuild ? build.id : p.lastTestBuildId,
              }
            : p,
        ),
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

  /* ---- Backups, Crash Recovery & Diagnostics Handlers ---- */
  const currentWorkflowStage: WorkflowStage = useMemo(() => {
    if (section === 'games' || section === 'overview') return 'scan';
    if (section === 'resources' || section === 'archives') {
      return resourceTab === 'fonts' ? 'review' : 'extract';
    }
    if (section === 'fonts' || section === 'review') return 'review';
    if (section === 'build') return 'build';
    return 'translate';
  }, [section, resourceTab]);

  const handleCreateBackup = async (projectId: string) => {
    if (isDesktop && window.qartuAPI?.backupsCreate) {
      const res = await window.qartuAPI.backupsCreate({ projectId, trigger: 'manual' });
      const refreshed = await window.qartuAPI.backupsList?.(projectId);
      if (refreshed) setBackups(refreshed);
      return res;
    }
    const targetProj = projectsWithStats.find((p) => p.id === projectId);
    if (!targetProj) throw new Error('Project not found');
    const res = await createBrowserBackup({
      project: targetProj,
      entries: entries.filter((e) => e.projectId === projectId),
      glossary: glossary.filter((g) => g.projectId === projectId),
      characters: characters.filter((c) => c.projectId === projectId),
      fonts: fonts.filter((f) => f.projectId === projectId),
      trigger: 'manual',
      maxRetention: settings.backupSettings?.maxBackupsPerProject ?? 10,
    });
    setBackups(listBrowserBackups(projectId));
    return res;
  };

  const handleValidateBackup = async (backupId: string) => {
    if (isDesktop && window.qartuAPI?.backupsValidate) {
      return window.qartuAPI.backupsValidate(backupId);
    }
    return validateBrowserBackup(backupId);
  };

  const handleRestoreBackup = async (backupId: string) => {
    if (isDesktop && window.qartuAPI?.backupsRestore && activeProject) {
      const res = await window.qartuAPI.backupsRestore(backupId);
      if (res.ok) {
        const api = window.qartuAPI;
        const [pEntries, pGlossary, pChars, pFonts, pUserFonts, pBackups] = await Promise.all([
          api.dbGetEntries(activeProject.id),
          api.dbGetGlossary(activeProject.id),
          api.dbGetCharacters(activeProject.id),
          api.dbGetFonts(activeProject.id),
          api.fontsGetUserLibrary ? api.fontsGetUserLibrary(activeProject.id) : Promise.resolve(userFonts),
          api.backupsList ? api.backupsList(activeProject.id) : Promise.resolve([]),
        ]);
        setEntries((prev) => [...prev.filter((e) => e.projectId !== activeProject.id), ...pEntries]);
        setGlossary((prev) => [...prev.filter((g) => g.projectId !== activeProject.id), ...pGlossary]);
        setCharacters((prev) => [...prev.filter((c) => c.projectId !== activeProject.id), ...pChars]);
        setFonts((prev) => [...prev.filter((f) => f.projectId !== activeProject.id), ...pFonts]);
        setUserFonts(pUserFonts);
        setBackups(pBackups);
        if (api.fontsGetGlobalUsage) {
          void api.fontsGetGlobalUsage().then(setDesktopGlobalFontUsage).catch(() => {});
        }
        setSaveState({ status: 'saved', dirtyCount: 0, lastSavedAt: new Date().toISOString() });
      }
      return res;
    }

    const res = await restoreBrowserBackup({
      backupId,
      currentProject: activeProject,
      currentEntries: activeEntries,
      currentGlossary: activeGlossary,
      currentCharacters: activeCharacters,
      currentFonts: activeFonts,
    });
    if (res.ok && res.restored) {
      const r = res.restored;
      setProjects((prev) => prev.map((p) => (p.id === r.project.id ? r.project : p)));
      setEntries((prev) => [...prev.filter((e) => e.projectId !== r.project.id), ...r.entries]);
      setGlossary((prev) => [...prev.filter((g) => g.projectId !== r.project.id), ...r.glossary]);
      setCharacters((prev) => [...prev.filter((c) => c.projectId !== r.project.id), ...r.characters]);
      setFonts((prev) => [...prev.filter((f) => f.projectId !== r.project.id), ...r.fonts]);
      setBackups(listBrowserBackups(r.project.id));
    }
    return { ok: res.ok, error: res.error };
  };

  const handleDeleteBackup = async (backupId: string) => {
    if (isDesktop && window.qartuAPI?.backupsDelete) {
      const res = await window.qartuAPI.backupsDelete(backupId);
      if (res.deleted && activeProject && window.qartuAPI.backupsList) {
        const refreshed = await window.qartuAPI.backupsList(activeProject.id);
        setBackups(refreshed);
      }
      return res;
    }
    const res = deleteBrowserBackupSafe(backupId);
    if (res.deleted) setBackups(listBrowserBackups(activeProject?.id));
    return res;
  };

  const handleSaveRecoveryNow = async (projectId: string) => {
    if (isDesktop && window.qartuAPI?.recoverySave) {
      const pt = await window.qartuAPI.recoverySave({
        projectId,
        trigger: 'manual',
        workflowStage: currentWorkflowStage,
        dirtyCount: saveState.dirtyCount,
        summary: `Manual snapshot (${currentWorkflowStage})`,
      });
      if (window.qartuAPI.recoveryList) {
        setRecoveryPoints(await window.qartuAPI.recoveryList(projectId));
      }
      return pt;
    }
    const proj = projectsWithStats.find((p) => p.id === projectId);
    if (!proj) return null;
    const pt = saveBrowserRecoveryPoint({
      project: proj,
      entries: entries.filter((e) => e.projectId === projectId),
      trigger: 'manual',
      workflowStage: currentWorkflowStage,
      dirtyCount: saveState.dirtyCount,
    });
    setRecoveryPoints(listBrowserRecoveryPoints(projectId));
    return pt;
  };

  const handleRestoreRecovery = async (recoveryId: string) => {
    if (isDesktop && window.qartuAPI?.recoveryRestore && activeProject) {
      const res = await window.qartuAPI.recoveryRestore(recoveryId);
      if (res.ok) {
        const pEntries = await window.qartuAPI.dbGetEntries(activeProject.id);
        setEntries((prev) => [...prev.filter((e) => e.projectId !== activeProject.id), ...pEntries]);
        setSaveState({ status: 'saved', dirtyCount: 0, lastSavedAt: new Date().toISOString() });
      }
      return res;
    }
    const projEntries = entries.filter((e) => activeProject ? e.projectId === activeProject.id : true);
    const res = restoreBrowserRecoveryPoint(recoveryId, projEntries);
    if (res.ok && res.entries && res.point) {
      const pid = res.point.projectId;
      const baseForPid = entries.filter((e) => e.projectId === pid);
      const merged =
        baseForPid.length > 0 && res.entries.length === projEntries.length && pid !== activeProject?.id
          ? restoreBrowserRecoveryPoint(recoveryId, baseForPid).entries ?? res.entries
          : res.entries;
      setEntries((prev) => [...prev.filter((e) => e.projectId !== pid), ...merged]);
      setSaveState({ status: 'saved', dirtyCount: 0, lastSavedAt: new Date().toISOString() });
    }
    return { ok: res.ok, error: res.error };
  };

  const handleDeleteRecovery = async (recoveryId: string) => {
    if (isDesktop && window.qartuAPI?.recoveryDelete) {
      await window.qartuAPI.recoveryDelete(recoveryId);
      if (activeProject && window.qartuAPI.recoveryList) {
        setRecoveryPoints(await window.qartuAPI.recoveryList(activeProject.id));
      }
      return;
    }
    deleteBrowserRecoveryPoint(recoveryId);
    setRecoveryPoints(listBrowserRecoveryPoints(activeProject?.id));
  };

  const handleRunDiagnostics = async (testLiveGemini: boolean): Promise<DiagnosticReportSummary> => {
    const rep =
      isDesktop && window.qartuAPI?.diagnosticsRunFull
        ? await window.qartuAPI.diagnosticsRunFull({ projectId: activeProject?.id, testLiveGemini })
        : await runBrowserSystemDiagnostics({
            project: activeProject,
            entries: activeEntries,
            fonts: activeFonts,
            backups: backups.filter((b) => !activeProject || b.projectId === activeProject.id),
            recoveryPoints: recoveryPoints.filter((r) => !activeProject || r.projectId === activeProject.id),
            geminiModelId: settings.geminiModelId,
            testLiveGemini,
          });
    setDiagnosticReport(rep);
    return rep;
  };

  const handleRunDiagnosticRepair = async (
    actionId: string,
  ): Promise<{ ok: boolean; messageKa: string; messageEn: string }> => {
    if (isDesktop && window.qartuAPI?.diagnosticsRunRepair) {
      const res = await window.qartuAPI.diagnosticsRunRepair({ actionId, projectId: activeProject?.id });
      if (activeProject && res.ok) {
        const [pBackups, pRec] = await Promise.all([
          window.qartuAPI.backupsList ? window.qartuAPI.backupsList(activeProject.id) : Promise.resolve(backups),
          window.qartuAPI.recoveryList ? window.qartuAPI.recoveryList(activeProject.id) : Promise.resolve(recoveryPoints),
        ]);
        setBackups(pBackups);
        setRecoveryPoints(pRec);
      }
      return res;
    }
    if (actionId === 'create_backup' && activeProject) {
      const res = await handleCreateBackup(activeProject.id);
      return {
        ok: true,
        messageKa: res.deduplicated ? 'იდენტური ასლი უკვე არსებობს.' : 'სარეზერვო ასლი შეიქმნა.',
        messageEn: res.deduplicated ? 'Identical backup already exists.' : 'Verified backup created.',
      };
    }
    return {
      ok: false,
      messageKa: 'ეს შეკეთება ხელმისაწვდომია Windows დესკტოპ ვერსიაში.',
      messageEn: 'This repair action is available in the Windows Desktop app.',
    };
  };

  // Auto-recovery timer during active work
  useEffect(() => {
    if (!activeProject || activeEntries.length === 0) return;
    const intervalSec = Math.max(15, settings.autosaveIntervalSec ?? 30);
    const id = window.setInterval(() => {
      if (isDesktop && window.qartuAPI?.recoverySave) {
        void window.qartuAPI
          .recoverySave({
            projectId: activeProject.id,
            trigger: 'autosave',
            workflowStage: currentWorkflowStage,
            dirtyCount: saveState.dirtyCount,
            summary: `Autosave (${activeEntries.filter((e) => e.translatedText.trim()).length}/${activeEntries.length})`,
          })
          .then((pt) => {
            if (pt) {
              setRecoveryPoints((prev) => [pt, ...prev.filter((r) => r.id !== pt.id)].slice(0, 8));
            }
          })
          .catch(() => {});
      } else {
        const pt = saveBrowserRecoveryPoint({
          project: activeProject,
          entries: activeEntries,
          trigger: 'autosave',
          workflowStage: currentWorkflowStage,
          dirtyCount: saveState.dirtyCount,
        });
        if (pt) {
          setRecoveryPoints((prev) => [pt, ...prev.filter((r) => r.id !== pt.id)].slice(0, 8));
        }
      }
    }, intervalSec * 1000);
    return () => window.clearInterval(id);
  }, [activeProject, activeEntries, currentWorkflowStage, isDesktop, saveState.dirtyCount, settings.autosaveIntervalSec]);

  const handleClearBrowserData = () => {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(LAST_PROJECT_STORAGE_KEY);
    setProjects([]);
    setActiveProjectId('');
    setEntries([]);
    setGlossary([]);
    setCharacters([]);
    setTmEntries([]);
    setTmUsageEvents([]);
    setUsageHistory([]);
    setFonts([]);
    setAudioAssets([]);
    setSubtitles([]);
    setBuilds([]);
    setRestorePoints([]);
    setBackups([]);
    setRecoveryPoints([]);
    setLogs([]);
  };

  const activePct =
    activeProject && activeProject.stats.totalStrings > 0
      ? Math.round((activeProject.stats.translatedStrings / activeProject.stats.totalStrings) * 100)
      : 0;

  // Sync Theme Studio tokens immediately whenever theme preferences change
  useEffect(() => {
    applyThemeToDocument(settings.theme);
  }, [settings.theme]);

  // Global Ctrl+K / Cmd+K quick navigation palette shortcut
  useEffect(() => {
    const onGlobalKey = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        setCommandPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  const computedGlobalFontUsage = useMemo(() => {
    if (isDesktop) return desktopGlobalFontUsage;
    const projectNames = new Map(projects.map((p) => [p.id, p.name || p.id]));
    const usage: Record<
      string,
      { totalAssignments: number; projects: Array<{ projectId: string; projectName: string; count: number }> }
    > = {};
    const perFontPerProject = new Map<string, Map<string, number>>();
    for (const f of fonts) {
      if (!f.replacementFontId) continue;
      let projMap = perFontPerProject.get(f.replacementFontId);
      if (!projMap) {
        projMap = new Map();
        perFontPerProject.set(f.replacementFontId, projMap);
      }
      projMap.set(f.projectId, (projMap.get(f.projectId) ?? 0) + 1);
    }
    for (const [fontId, projMap] of perFontPerProject.entries()) {
      const list = Array.from(projMap.entries()).map(([projectId, count]) => ({
        projectId,
        projectName: projectNames.get(projectId) ?? projectId,
        count,
      }));
      usage[fontId] = {
        totalAssignments: list.reduce((sum, x) => sum + x.count, 0),
        projects: list,
      };
    }
    return usage;
  }, [isDesktop, desktopGlobalFontUsage, fonts, projects]);

  const showWorkspaceSubHeader =
    Boolean(activeProject) &&
    ['overview', 'translation', 'glossary', 'review', 'resources', 'build'].includes(section);

  const effectiveNavSection: NavSection =
    section === 'resources'
      ? resourceTab === 'fonts'
        ? 'fonts'
        : resourceTab === 'audio'
          ? 'audio'
          : resourceTab === 'archives'
            ? 'archives'
            : 'resources'
      : section === 'settings' && settingsTab === 'models'
        ? 'models'
        : section;

  const isNavItemActive = (id: NavSection | 'add_game'): boolean => {
    if (id === 'add_game') return wizardOpen;
    if (id === 'fonts') return section === 'resources' && resourceTab === 'fonts';
    if (id === 'audio') return section === 'resources' && resourceTab === 'audio';
    if (id === 'resources') return section === 'resources' && resourceTab !== 'fonts' && resourceTab !== 'audio';
    if (id === 'models') return section === 'settings' && settingsTab === 'models';
    if (id === 'settings') return section === 'settings' && settingsTab !== 'models' && settingsTab !== 'about';
    return section === id;
  };

  return (
    <div className="qg-ambient-bg relative flex h-screen w-full overflow-hidden text-[var(--qg-text)]">
      {/* Unified Layered Theme Environment: illustrated world + foreground + continuous particles */}
      <ThemeEnvironment
        theme={previewTheme ?? settings.theme}
        variant={section === 'dashboard' ? 'dashboard' : 'workspace'}
      />

      {/* Compact Atmospheric Left Navigation Sidebar */}
      <aside
        data-tour="sidebar-nav"
        className={`qg-rail-surface fixed inset-y-0 left-0 z-40 flex flex-col overflow-hidden border-r border-[var(--qg-border)] transition-[width,transform] duration-200 ease-out lg:static lg:z-10 lg:translate-x-0 ${
          sidebarCollapsed ? 'lg:w-[60px] w-[238px]' : 'w-[238px]'
        } ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        {/* Brand Row + Collapse Toggle */}
        <div className="shrink-0 px-3 pb-2.5 pt-3">
          <div
            className={`flex items-center ${
              sidebarCollapsed ? 'justify-between lg:justify-center' : 'justify-between'
            }`}
          >
            <button
              onClick={() => setSection('dashboard')}
              title="QartuGame"
              className="flex min-w-0 items-center gap-2.5 text-left"
            >
              <QartuLogo size={26} />
              <div className={sidebarCollapsed ? 'lg:hidden' : 'min-w-0'}>
                <div className="font-[var(--font-display)] text-[13px] font-bold tracking-tight text-[var(--qg-text)] leading-none">
                  QartuGame
                </div>
                <div className="mt-1 font-mono text-[10px] text-[var(--qg-text-muted)] leading-none">
                  v{updaterState.currentVersion}
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              title={
                sidebarCollapsed
                  ? lang === 'ka'
                    ? 'გაშლა'
                    : 'Expand sidebar'
                  : lang === 'ka'
                    ? 'ჩაკეცვა'
                    : 'Collapse sidebar'
              }
              className={`hidden h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[var(--qg-border)] bg-[var(--qg-surface)] text-[var(--qg-text-muted)] transition-colors hover:border-[var(--qg-border-strong)] hover:text-[var(--qg-text)] lg:inline-flex ${
                sidebarCollapsed ? 'lg:hidden' : ''
              }`}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setSidebarOpen(false)}
              className="rounded-md p-1 text-[var(--qg-text-muted)] hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)] lg:hidden"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Navigation Groups */}
        <nav className="flex-1 space-y-3 overflow-y-auto px-2.5 pb-3 pt-1">
          {/* MAIN Group */}
          <div className="space-y-0.5">
            {NAV_GROUPS[0].items.map(({ id, icon: Icon }) => {
              const active = isNavItemActive(id);
              const label = id === 'add_game' ? t('addGame', lang) : NAV_LABELS[id][lang];
              return (
                <button
                  key={id}
                  type="button"
                  data-tour={id === 'add_game' ? 'nav-add-game' : undefined}
                  onClick={() => {
                    if (id === 'add_game') setWizardOpen(true);
                    else setSection(id);
                    setSidebarOpen(false);
                  }}
                  title={label}
                  className={`group flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                    sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''
                  } ${
                    active
                      ? 'qg-nav-active'
                      : 'text-[var(--qg-text-secondary)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 transition-colors ${
                      active
                        ? 'text-[var(--qg-accent-soft)]'
                        : 'text-[var(--qg-text-muted)] group-hover:text-[var(--qg-text)]'
                    }`}
                  />
                  <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>{label}</span>
                </button>
              );
            })}
          </div>

          {/* WORKSPACE Group with Anchored Active Project Artwork Card */}
          <div className="space-y-1.5 pt-1">
            <div
              className={`px-2 text-[10px] font-semibold tracking-wider text-[var(--qg-text-muted)] ${
                sidebarCollapsed ? 'lg:hidden' : ''
              }`}
            >
              {NAV_GROUPS[1].label[lang].toUpperCase()}
            </div>

            {activeProject && !sidebarCollapsed ? (
              <div className="overflow-hidden rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)]">
                {/* Artwork Banner Scrim Header */}
                <div className="relative h-24 w-full overflow-hidden bg-[var(--qg-canvas)]">
                  <CoverImage
                    src={activeProject.coverUrl}
                    alt={activeProject.name}
                    title={activeProject.name}
                    className="h-full w-full"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#16181B] via-[#16181B]/65 to-black/25" />

                  <div className="absolute inset-x-2.5 top-2 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSection('games')}
                      title={lang === 'ka' ? 'ყველა თამაში' : 'All games'}
                      className="flex h-6 w-6 items-center justify-center rounded-full border border-white/15 bg-black/55 text-[#E8EAE9] backdrop-blur-sm transition-colors hover:bg-black/80"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <span className="rounded bg-black/60 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#E8EAE9] backdrop-blur-sm">
                      {activeProject.targetLanguage.toUpperCase()}
                    </span>
                  </div>

                  <div className="absolute inset-x-2.5 bottom-2 min-w-0">
                    {projectsWithStats.length > 1 ? (
                      <select
                        value={activeProject.id}
                        onChange={(e) => handleSelectProject(e.target.value)}
                        aria-label={lang === 'ka' ? 'პროექტის არჩევა' : 'Select project'}
                        className="w-full truncate bg-transparent text-[13px] font-semibold text-[#E8EAE9] focus:outline-none"
                      >
                        {projectsWithStats.map((p) => (
                          <option key={p.id} value={p.id} className="bg-[var(--qg-surface)] text-[var(--qg-text)]">
                            {p.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSection('overview')}
                        className="block w-full truncate text-left text-[13px] font-semibold text-[#E8EAE9] hover:text-[var(--qg-accent-soft)]"
                      >
                        {activeProject.name}
                      </button>
                    )}
                    <div className="mt-1 flex items-center justify-between font-mono text-[10px] tabular-nums text-[#9A9FA0]">
                      <span>{activeProject.engine}</span>
                      <span className="text-[var(--qg-accent-soft)]">{activePct}%</span>
                    </div>
                  </div>
                </div>

                {/* Nested Workspace Navigation with Live Counts */}
                <div className="space-y-0.5 p-1.5">
                  {NAV_GROUPS[1].items.map(({ id, icon: Icon }) => {
                    const active = isNavItemActive(id);
                    const label = NAV_LABELS[id as NavSection][lang];
                    const badgeCount =
                      id === 'translation'
                        ? activeProject.stats.totalStrings
                        : id === 'fonts'
                          ? activeProject.stats.totalFonts
                          : id === 'audio'
                            ? activeProject.stats.totalAudio
                            : id === 'tm'
                              ? tmEntries.length
                              : id === 'glossary'
                                ? activeGlossary.length
                                : id === 'review'
                                  ? activeProject.stats.errorStrings
                                  : null;
                    return (
                      <button
                        key={id}
                        type="button"
                        data-tour={
                          id === 'translation' || id === 'fonts' || id === 'build' ? `nav-${id}` : undefined
                        }
                        onClick={() => {
                          setSection(id as NavSection);
                          setSidebarOpen(false);
                        }}
                        className={`group flex h-7.5 w-full items-center gap-2 rounded-lg px-2 text-[12px] font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'qg-nav-active'
                            : 'text-[var(--qg-text-secondary)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]'
                        }`}
                      >
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            active
                              ? 'text-[var(--qg-accent-soft)]'
                              : 'text-[var(--qg-text-muted)] group-hover:text-[var(--qg-text)]'
                          }`}
                        />
                        <span className="truncate">{label}</span>
                        {badgeCount !== null && badgeCount > 0 && (
                          <span
                            className={`ml-auto font-mono text-[10px] tabular-nums ${
                              id === 'review'
                                ? 'text-[var(--qg-error)]'
                                : active
                                  ? 'text-[var(--qg-accent-soft)]'
                                  : 'text-[var(--qg-text-muted)]'
                            }`}
                          >
                            {badgeCount.toLocaleString()}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-0.5">
                {NAV_GROUPS[1].items.map(({ id, icon: Icon }) => {
                  const active = isNavItemActive(id);
                  const label = NAV_LABELS[id as NavSection][lang];
                  return (
                    <button
                      key={id}
                      type="button"
                      data-tour={
                        id === 'translation' || id === 'fonts' || id === 'build' ? `nav-${id}` : undefined
                      }
                      onClick={() => {
                        setSection(id as NavSection);
                        setSidebarOpen(false);
                      }}
                      title={label}
                      className={`group flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                        sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''
                      } ${
                        active
                          ? 'qg-nav-active'
                          : 'text-[var(--qg-text-secondary)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]'
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active
                            ? 'text-[var(--qg-accent-soft)]'
                            : 'text-[var(--qg-text-muted)] group-hover:text-[var(--qg-text)]'
                        }`}
                      />
                      <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>{label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* SYSTEM Group (visible compactly in sidebar) */}
          <div className="space-y-0.5 border-t border-[var(--qg-border)] pt-2.5">
            <div
              className={`px-2 pb-1 text-[10px] font-semibold tracking-wider text-[var(--qg-text-muted)] ${
                sidebarCollapsed ? 'lg:hidden' : ''
              }`}
            >
              {NAV_GROUPS[2].label[lang].toUpperCase()}
            </div>
            {NAV_GROUPS[2].items.map(({ id, icon: Icon }) => {
              const active = isNavItemActive(id);
              const label = NAV_LABELS[id as NavSection][lang];
              return (
                <button
                  key={id}
                  type="button"
                  data-tour={id === 'settings' ? 'nav-settings' : undefined}
                  onClick={() => {
                    setSection(id as NavSection);
                    setSidebarOpen(false);
                  }}
                  title={label}
                  className={`group flex h-7.5 w-full items-center gap-2.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                    sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''
                  } ${
                    active
                      ? 'qg-nav-active'
                      : 'text-[var(--qg-text-secondary)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]'
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      active
                        ? 'text-[var(--qg-accent-soft)]'
                        : 'text-[var(--qg-text-muted)] group-hover:text-[var(--qg-text)]'
                    }`}
                  />
                  <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>{label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Bottom Utility Dock */}
        <div className="mt-auto shrink-0 border-t border-[var(--qg-border)] bg-[var(--qg-rail)] p-2 space-y-1.5">
          <div className={`grid gap-1 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] p-1 ${sidebarCollapsed ? 'lg:grid-cols-1 grid-cols-4' : 'grid-cols-4'}`}>
            <button
              type="button"
              data-tour="dock-theme"
              onClick={() => {
                setSettingsTab('theme');
                setSectionRaw('settings');
                setSidebarOpen(false);
              }}
              title={lang === 'ka' ? 'თემების სტუდია' : 'Theme Studio'}
              className={`flex h-7 items-center justify-center rounded-md transition-colors ${
                section === 'settings' && settingsTab === 'theme'
                  ? 'bg-[var(--qg-accent)]/15 text-[var(--qg-accent-soft)]'
                  : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]'
              }`}
            >
              <Palette className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setSection('diagnostics');
                setSidebarOpen(false);
              }}
              title={NAV_LABELS.diagnostics[lang]}
              className={`flex h-7 items-center justify-center rounded-md transition-colors ${
                section === 'diagnostics'
                  ? 'bg-[var(--qg-accent)]/15 text-[var(--qg-accent-soft)]'
                  : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]'
              }`}
            >
              <Stethoscope className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-tour="dock-help"
              onClick={() => {
                setSection('about');
                setSidebarOpen(false);
              }}
              title={NAV_LABELS.about[lang]}
              className={`flex h-7 items-center justify-center rounded-md transition-colors ${
                section === 'settings' && settingsTab === 'about'
                  ? 'bg-[var(--qg-accent)]/15 text-[var(--qg-accent-soft)]'
                  : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]'
              }`}
            >
              <HelpCircle className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setSettings((s) => ({ ...s, interfaceLang: s.interfaceLang === 'ka' ? 'en' : 'ka' }))}
              title={lang === 'ka' ? 'ენის შეცვლა' : 'Switch Language'}
              className="flex h-7 items-center justify-center rounded-md font-mono text-[10px] font-semibold text-[var(--qg-text-secondary)] transition-colors hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]"
            >
              {lang === 'ka' ? 'KA' : 'EN'}
            </button>
          </div>

          <div
            className={`flex items-center justify-between gap-2 px-1 text-[10px] text-[var(--qg-text-muted)] ${
              sidebarCollapsed ? 'lg:justify-center' : ''
            }`}
          >
            <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>QartuGame · Gogson25</span>
            {sidebarCollapsed && (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                title={lang === 'ka' ? 'გაშლა' : 'Expand sidebar'}
                className="hidden h-7 w-7 items-center justify-center rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] text-[var(--qg-text-secondary)] hover:border-[var(--qg-accent)] hover:text-[var(--qg-text)] lg:inline-flex"
              >
                <PanelLeftOpen className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </aside>

      {sidebarOpen && (
        <div className="fixed inset-0 z-30 bg-black/65 backdrop-blur-[2px] lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Main Content */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Sleek Top Navigation Bar with Real Ctrl+K Command Palette */}
        <header
          className="qg-rail-surface relative z-20 flex h-11 shrink-0 items-center justify-between gap-3 border-b border-[var(--qg-border)] px-4"
          style={isDesktop ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined}
          onDoubleClick={(e) => {
            if (isDesktop && e.target === e.currentTarget) {
              void window.qartuAPI?.windowToggleMaximize?.();
            }
          }}
        >
          <div
            className="flex min-w-0 shrink-0 max-w-[240px] items-center gap-2.5"
            style={isDesktop ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties) : undefined}
          >
            <button
              onClick={() => setSidebarOpen(true)}
              className="rounded-md p-1.5 text-[var(--qg-text-secondary)] hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)] lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className="truncate text-[13px] font-semibold text-[var(--qg-text)] whitespace-nowrap">
              {NAV_LABELS[effectiveNavSection]?.[lang] ?? NAV_LABELS[section][lang]}
            </span>
          </div>

          {/* Real Interactive Search / Quick Command Palette Trigger */}
          <button
            type="button"
            data-tour="global-search"
            onClick={() => setCommandPaletteOpen(true)}
            style={isDesktop ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties) : undefined}
            title={
              lang === 'ka'
                ? 'მოძებნე თამაში, სექცია ან ხელსაწყო… (Ctrl+K)'
                : 'Search games, projects, tools… (Ctrl+K)'
            }
            className="hidden h-7 min-w-[130px] flex-1 max-w-[250px] items-center justify-between gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2.5 text-[11.5px] text-[var(--qg-text-muted)] transition-colors hover:border-[var(--qg-border-strong)] hover:text-[var(--qg-text-secondary)] sm:flex lg:max-w-[270px] xl:max-w-[310px]"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <Search className="h-3 w-3 shrink-0" />
              <span className="truncate">
                {lang === 'ka'
                  ? 'მოძებნე თამაში, სექცია ან ხელსაწყო…'
                  : 'Search games, projects, tools…'}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-0.5">
              <span className="qg-kbd h-4 px-1 text-[9.5px]">Ctrl</span>
              <span className="qg-kbd h-4 px-1 text-[9.5px]">K</span>
            </span>
          </button>

          <div
            className="flex shrink-0 items-center gap-1.5"
            style={isDesktop ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties) : undefined}
          >
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              aria-label="Quick search"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] text-[var(--qg-text-muted)] hover:text-[var(--qg-text)] sm:hidden"
            >
              <Search className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setSection('backups')}
              title={
                saveState.error ||
                (lang === 'ka' ? 'ავტოშენახვის და აღდგენის სტატუსი' : 'Autosave & Recovery Status')
              }
              className={`hidden h-7 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors md:inline-flex whitespace-nowrap ${
                saveState.status === 'error'
                  ? 'border-[var(--qg-error)]/40 bg-[var(--qg-error)]/10 text-[var(--qg-error)]'
                  : saveState.status === 'saving'
                    ? 'border-[var(--qg-accent)]/40 bg-[var(--qg-accent)]/10 text-[var(--qg-accent-soft)]'
                    : saveState.status === 'unsaved' || saveState.status === 'recovery_available'
                      ? 'border-[var(--qg-warning)]/40 bg-[var(--qg-warning)]/10 text-[var(--qg-warning)]'
                      : 'border-[var(--qg-border)] bg-[var(--qg-surface)] text-[var(--qg-text-secondary)] hover:border-[var(--qg-border-strong)]'
              }`}
            >
              {saveState.status === 'saving' ? (
                <RefreshCw className="h-3 w-3 animate-spin" />
              ) : saveState.status === 'error' || saveState.status === 'unsaved' || saveState.status === 'recovery_available' ? (
                <AlertTriangle className="h-3 w-3" />
              ) : (
                <CheckCircle2 className="h-3 w-3 text-[var(--qg-success)]" />
              )}
              <span>
                {saveState.status === 'saving'
                  ? lang === 'ka'
                    ? 'ინახება…'
                    : 'Saving…'
                  : saveState.status === 'unsaved'
                    ? lang === 'ka'
                      ? 'შეუნახავი'
                      : `Unsaved (${saveState.dirtyCount})`
                    : saveState.status === 'recovery_available'
                      ? lang === 'ka'
                        ? 'აღდგენა მზადაა'
                        : 'Recovery'
                      : saveState.status === 'error'
                        ? lang === 'ka'
                          ? 'შეცდომა'
                          : 'Error'
                        : lang === 'ka'
                          ? 'შენახულია'
                          : 'Saved'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSettingsTab('ai');
                setSectionRaw('settings');
              }}
              className="hidden h-7 items-center gap-1.5 rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2 text-[11px] text-[var(--qg-text-secondary)] transition-colors hover:border-[var(--qg-accent)]/45 hover:text-[var(--qg-text)] xl:inline-flex whitespace-nowrap"
              title={lang === 'ka' ? 'Gemini და AI მოდელების პარამეტრები' : 'AI Provider & Model Settings'}
            >
              <Sparkles className="h-3 w-3 text-[var(--qg-accent-soft)]" />
              <span className="font-mono text-[10px]">{settings.geminiModelId}</span>
            </button>


            {activeProject && (
              <button
                type="button"
                onClick={() => setTestBuildOpen(true)}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/12 px-2.5 text-[11px] font-semibold text-[var(--qg-accent-soft)] transition-colors hover:bg-[var(--qg-accent)]/20 whitespace-nowrap shrink-0"
              >
                <Hammer className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">{t('createTestBuild', lang)}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="qg-btn-primary h-7 shrink-0 whitespace-nowrap rounded-md px-2.5 text-[11px]"
            >
              {t('addGame', lang)}
            </button>

            <WindowTitleBarControls lang={lang} isDesktop={isDesktop} />
          </div>
        </header>

        {/* Sleek Contextual Project Workspace Bar */}
        {showWorkspaceSubHeader && activeProject && (
          <div className="qg-surface-translucent flex h-10 shrink-0 items-center justify-between gap-3 border-b border-[var(--qg-border)] px-4">
            <div className="flex min-w-0 items-center gap-3 overflow-x-auto">
              <div className="flex shrink-0 items-center gap-2">
                <span className="max-w-[190px] truncate text-[13px] font-semibold text-[var(--qg-text)]">
                  {activeProject.name}
                </span>
                <span className="rounded border border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/12 px-1.5 py-0.5 text-[10px] font-medium text-[var(--qg-accent-soft)] whitespace-nowrap">
                  {activeProject.targetLanguage === 'ka'
                    ? lang === 'ka'
                      ? 'ქართული'
                      : 'Georgian'
                    : activeProject.targetLanguage.toUpperCase()}
                </span>
              </div>

              <div className="flex items-center gap-0.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-0.5">
                {(
                  [
                    { id: 'overview', icon: LayoutDashboard, label: NAV_LABELS.overview[lang], count: null },
                    { id: 'translation', icon: Languages, label: NAV_LABELS.translation[lang], count: activeProject.stats.totalStrings },
                    { id: 'audio', icon: Mic, label: lang === 'ka' ? 'აუდიო' : 'Audio', count: activeProject.stats.totalAudio },
                    { id: 'fonts', icon: Type, label: NAV_LABELS.fonts[lang], count: activeProject.stats.totalFonts },
                    { id: 'glossary', icon: BookOpen, label: NAV_LABELS.glossary[lang], count: activeGlossary.length },
                    { id: 'archives', icon: Archive, label: lang === 'ka' ? 'არქივები' : 'Archives', count: null },
                    { id: 'review', icon: ShieldCheck, label: NAV_LABELS.review[lang], count: activeProject.stats.errorStrings },
                    { id: 'build', icon: PackageCheck, label: NAV_LABELS.build[lang], count: null },
                  ] as Array<{ id: NavSection; icon: React.ComponentType<{ className?: string }>; label: string; count: number | null }>
                ).map(({ id, icon: TabIcon, label, count }) => {
                  const active = isNavItemActive(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSection(id)}
                      title={label}
                      className={`inline-flex h-6.5 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[var(--qg-elevated)] text-[var(--qg-text)] shadow-[inset_0_0_0_1px_var(--qg-border-strong)]'
                          : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-surface)] hover:text-[var(--qg-text)]'
                      }`}
                    >
                      <TabIcon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[var(--qg-accent-soft)]' : ''}`} />
                      <span className={active ? 'inline' : 'hidden xl:inline'}>{label}</span>
                      {active && count !== null && count > 0 && (
                        <span
                          className={`rounded px-1 py-0.2 font-mono text-[10px] tabular-nums ${
                            id === 'review' && count > 0
                              ? 'bg-[var(--qg-error)]/18 text-[var(--qg-error)]'
                              : 'bg-[var(--qg-accent)]/15 text-[var(--qg-accent-soft)]'
                          }`}
                        >
                          {count.toLocaleString()}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <div className="hidden items-center gap-1.5 font-mono text-[11px] tabular-nums text-[var(--qg-text-muted)] md:flex">
                <CircularProgress value={activePct} size={22} strokeWidth={2.5} />
                <span className="text-[var(--qg-accent-soft)]">{activePct}%</span>
              </div>
              {isDesktop && (
                <button
                  type="button"
                  onClick={() => setTestBuildOpen(true)}
                  className="qg-btn-ghost hidden h-6.5 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium whitespace-nowrap md:inline-flex"
                >
                  <Play className="h-3 w-3 text-[var(--qg-success)]" />
                  <span>{lang === 'ka' ? 'გაშვება' : 'Test'}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {!isDesktop && section === 'dashboard' && (
          <div className="border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-5 py-1.5 text-[11px] text-[var(--qg-text-muted)]">
            {t('browserModeNotice', lang)}
          </div>
        )}

        {['games', 'overview', 'resources', 'archives', 'translation', 'review', 'fonts', 'build', 'tm'].includes(section) && (
          <WorkflowGuideBar
            lang={lang}
            currentSection={section}
            activeSubTab={resourceTab}
            project={activeProject}
            entries={activeEntries}
            fonts={activeFonts}
            hasExtractedArchive={hasExtractedArchive}
            advancedMode={settings.advancedMode}
            onNavigate={setSection}
            onOpenTestBuild={() => setTestBuildOpen(true)}
            onToggleMode={() => updateSettings({ advancedMode: !settings.advancedMode })}
          />
        )}

        <main className={`flex-1 min-h-0 ${section === 'translation' ? 'overflow-hidden' : 'overflow-y-auto'}`}>
          {section === 'dashboard' && (
            <DashboardView
              lang={lang}
              isDesktop={isDesktop}
              projects={projectsWithStats}
              activeProjectId={activeProject?.id ?? ''}
              theme={previewTheme ?? settings.theme}
              tmEntries={tmEntries}
              geminiModelId={settings.geminiModelId}
              backups={backups}
              builds={activeBuilds}
              recoveryPoints={recoveryPoints}
              diagnosticReport={diagnosticReport}
              onSelectProject={handleSelectProject}
              onUpdateProjectCover={handleUpdateProjectCover}
              onNavigate={setSection}
              onOpenWizard={() => setWizardOpen(true)}
              onOpenTestBuild={() => setTestBuildOpen(true)}
              onRunDiagnostics={() => {
                setSection('diagnostics');
                void handleRunDiagnostics(false);
              }}
            />
          )}
          {section === 'overview' && (
            <GameOverviewView
              lang={lang}
              isDesktop={isDesktop}
              project={activeProject}
              entries={activeEntries}
              fonts={activeFonts}
              glossary={activeGlossary}
              audioAssets={activeAudio}
              subtitles={subtitles}
              builds={activeBuilds}
              onNavigate={setSection}
              onOpenWizard={() => setWizardOpen(true)}
              onOpenTestBuild={() => setTestBuildOpen(true)}
              onUpdateProjectCover={handleUpdateProjectCover}
            />
          )}
          {section === 'glossary' && (
            <GlossaryView
              lang={lang}
              project={activeProject}
              glossary={activeGlossary}
              onAddGlossaryTerm={handleAddGlossaryTerm}
              onDeleteGlossaryTerm={handleDeleteGlossaryTerm}
              onImportGlossary={handleImportGlossary}
              onOpenWizard={() => setWizardOpen(true)}
            />
          )}
          {section === 'review' && (
            <ReviewView
              lang={lang}
              project={activeProject}
              entries={activeEntries}
              fonts={activeFonts}
              glossary={activeGlossary}
              builds={activeBuilds}
              onJumpToEntry={(entryId) => {
                setFocusEntryId(entryId);
                setFocusFilterErrors(false);
                setSection('translation');
              }}
              onNavigate={setSection}
              onOpenWizard={() => setWizardOpen(true)}
            />
          )}
          {section === 'tm' && (
            <TranslationMemoryView
              lang={lang}
              projects={projectsWithStats}
              activeProject={activeProject}
              tmEntries={tmEntries}
              tmUsageEvents={tmUsageEvents}
              usageHistory={usageHistory}
              settings={settings}
              onSaveTmEntries={handleSaveTmEntries}
              onUpdateSettings={updateSettings}
              onAddGlossaryTerm={handleAddGlossaryTerm}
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
          {section === 'resources' && (
            <ResourcesView
              lang={lang}
              isDesktop={isDesktop}
              activeTab={resourceTab}
              onTabChange={setResourceTab}
              tools={tools}
              activeProject={activeProject}
              entries={activeEntries}
              fonts={activeFonts}
              userFonts={userFonts}
              globalFontUsage={computedGlobalFontUsage}
              audioAssets={activeAudio}
              subtitles={subtitles}
              initialArchivePath={pendingArchivePath}
              onInitialArchiveHandled={() => setPendingArchivePath(null)}
              onToolsChange={setTools}
              onNavigate={setSection}
              onImportedFromArchive={handleImportedFromArchive}
              onSaveFontAssignments={handleSaveFontAssignments}
              onScanGameFonts={handleScanGameFonts}
              onImportUserFonts={handleImportUserFonts}
              onUserFontInstalled={(font) => {
                setUserFonts((prev) => [font, ...prev.filter((f) => f.id !== font.id)]);
                if (isDesktop && window.qartuAPI?.fontsGetUserLibrary) {
                  void window.qartuAPI
                    .fontsGetUserLibrary(activeProject?.id ?? BROWSER_GLOBAL_FONTS_KEY)
                    .then(setUserFonts)
                    .catch(() => {});
                }
              }}
              onRenameUserFont={handleRenameUserFont}
              onUpdateUserFontLicense={handleUpdateUserFontLicense}
              onDeleteUserFont={handleDeleteUserFont}
              onUpdateAudio={handleUpdateAudio}
              onReplaceSubtitles={handleReplaceSubtitles}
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
              tmUsageEvents={tmUsageEvents}
              usageHistory={usageHistory}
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
              onSaveTmEntries={handleSaveTmEntries}
              onRecordTmUsageEvents={handleRecordTmUsageEvents}
              onUpdateSettings={updateSettings}
              onOpenWizard={() => setWizardOpen(true)}
              onOpenTestBuild={() => setTestBuildOpen(true)}
              onNavigate={setSection}
              focusEntryId={focusEntryId}
              focusFilterErrors={focusFilterErrors}
              onClearFocus={() => {
                setFocusEntryId(null);
                setFocusFilterErrors(false);
              }}
            />
          )}
          {section === 'build' && (
            <BuildTestView
              lang={lang}
              isDesktop={isDesktop}
              project={activeProject}
              entries={activeEntries}
              fonts={activeFonts}
              userFonts={userFonts}
              audioAssets={activeAudio}
              builds={activeBuilds}
              restorePoints={restorePoints}
              checklist={checklist}
              requireInstallConfirmation={settings.requireInstallConfirmation}
              onRecordBuild={handleRecordBuild}
              onRestoreOriginal={handleRestoreOriginal}
              onUpdateProject={handleUpdateProject}
              onOpenTestBuild={() => setTestBuildOpen(true)}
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
          {section === 'backups' && (
            <BackupsView
              lang={lang}
              isDesktop={isDesktop}
              project={activeProject}
              settings={settings}
              backups={backups.filter((b) => !activeProject || b.projectId === activeProject.id)}
              recoveryPoints={recoveryPoints.filter((r) => !activeProject || r.projectId === activeProject.id)}
              onCreateBackup={handleCreateBackup}
              onValidateBackup={handleValidateBackup}
              onRestoreBackup={handleRestoreBackup}
              onDeleteBackup={handleDeleteBackup}
              onSaveRecoveryNow={handleSaveRecoveryNow}
              onRestoreRecovery={handleRestoreRecovery}
              onDeleteRecovery={handleDeleteRecovery}
              onUpdateSettings={updateSettings}
            />
          )}
          {section === 'diagnostics' && (
            <DiagnosticsView
              lang={lang}
              isDesktop={isDesktop}
              project={activeProject}
              entries={activeEntries}
              fonts={activeFonts}
              report={diagnosticReport}
              onRunDiagnostics={handleRunDiagnostics}
              onRunRepair={handleRunDiagnosticRepair}
            />
          )}
          {section === 'settings' && (
            <SettingsView
              lang={lang}
              isDesktop={isDesktop}
              settings={settings}
              hardware={hardware}
              logs={logs}
              activeTab={settingsTab}
              onTabChange={setSettingsTab}
              renderModelsTab={() => (
                <ModelsView
                  lang={lang}
                  isDesktop={isDesktop}
                  settings={settings}
                  candidates={CANDIDATE_OLLAMA_MODELS}
                  hardware={hardware}
                  onUpdateSettings={updateSettings}
                />
              )}
              renderDependenciesTab={() => (
                <div className="space-y-4">
                  <ToolsView
                    lang={lang}
                    isDesktop={isDesktop}
                    tools={tools}
                    activeGameDir={activeProject?.gameDir}
                    onToolsChange={setTools}
                    onUpdateSettings={updateSettings}
                  />
                  <SetupCenterView
                    lang={lang}
                    isDesktop={isDesktop}
                    tools={tools}
                    hardware={hardware}
                    ollamaEndpoint={settings.aiEndpoint}
                    onToolsChange={setTools}
                    onNavigate={setSection}
                  />
                </div>
              )}
              renderAboutTab={() => (
                <div className="space-y-4">
                  <AboutView
                    lang={lang}
                    isDesktop={isDesktop}
                    updaterState={updaterState}
                    settings={settings}
                    unsavedCount={saveState.dirtyCount}
                    onUpdateSettings={updateSettings}
                    onCheckUpdates={() => void handleCheckUpdates()}
                    onDownloadUpdate={() => void handleDownloadUpdate()}
                    onInstallAndRestart={() => void handleInstallAndRestartUpdate()}
                    onDeferUpdate={() => void handleDeferUpdate()}
                    onChangeChannel={(ch) => void handleChangeUpdateChannel(ch)}
                    onOpenReleasePage={handleOpenReleasePage}
                  />
                  <HelpView
                    lang={lang}
                    onStartTour={handleStartTour}
                    onOpenWelcome={handleOpenWelcome}
                  />
                </div>
              )}
              onUpdateSettings={updateSettings}
              onPreviewThemeChange={setPreviewTheme}
              onNavigate={setSection}
              onClearBrowserData={handleClearBrowserData}
            />
          )}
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

      <TestBuildModal
        open={testBuildOpen}
        lang={lang}
        isDesktop={isDesktop}
        project={activeProject}
        entries={activeEntries}
        fonts={activeFonts}
        userFonts={userFonts}
        builds={activeBuilds}
        restorePoints={restorePoints}
        workflowStage={currentWorkflowStage}
        onClose={() => setTestBuildOpen(false)}
        onRecordBuild={handleRecordBuild}
        onRestoreOriginal={handleRestoreOriginal}
        onUpdateProject={handleUpdateProject}
      />

      <StartupUpdateModal
        open={
          !onboardingOpen &&
          updaterState.isStartupCheck &&
          !updaterState.deferredByUser &&
          (updaterState.stage === 'available' ||
            updaterState.stage === 'downloading' ||
            updaterState.stage === 'verifying' ||
            updaterState.stage === 'downloaded' ||
            updaterState.stage === 'installing' ||
            updaterState.stage === 'restarting' ||
            updaterState.stage === 'error')
        }
        lang={lang}
        state={updaterState}
        onDownload={() => void handleDownloadUpdate()}
        onInstallAndRestart={() => void handleInstallAndRestartUpdate()}
        onRetry={() => void (updaterState.availableRelease ? handleDownloadUpdate() : handleCheckUpdates())}
        onContinueCurrent={() => void handleDeferUpdate()}
        onOpenReleasePage={handleOpenReleasePage}
      />

      <UpdateToastBanner
        lang={lang}
        state={updaterState}
        unsavedCount={saveState.dirtyCount}
        onDownload={() => void handleDownloadUpdate()}
        onRestartNow={() => void handleInstallAndRestartUpdate()}
        onLater={() => void handleDeferUpdate()}
        onSkipVersion={(ver) => void handleSkipUpdateVersion(ver)}
        onOpenReleasePage={handleOpenReleasePage}
      />

      <CommandPaletteModal
        open={commandPaletteOpen}
        lang={lang}
        projects={projectsWithStats}
        activeProjectId={activeProject?.id ?? ''}
        onClose={() => setCommandPaletteOpen(false)}
        onNavigate={setSection}
        onOpenThemeStudio={() => {
          setSettingsTab('theme');
          setSectionRaw('settings');
        }}
        onSelectProject={handleSelectProject}
        onOpenWizard={() => setWizardOpen(true)}
        onOpenTestBuild={() => setTestBuildOpen(true)}
        onRunDiagnostics={() => {
          setSection('diagnostics');
          void handleRunDiagnostics(false);
        }}
        onStartTour={handleStartTour}
        onOpenWelcome={handleOpenWelcome}
      />

      <WelcomeOnboardingModal
        open={onboardingOpen}
        lang={lang}
        isDesktop={isDesktop}
        theme={settings.theme}
        geminiModelId={settings.geminiModelId}
        onboarding={settings.onboarding ?? createDefaultOnboardingState()}
        onChangeLang={(nextLang) => updateSettings({ interfaceLang: nextLang })}
        onApplyTheme={(nextTheme) => updateSettings({ theme: nextTheme })}
        onPreviewThemeChange={setPreviewTheme}
        onStepChange={(nextStep) => {
          const base = settings.onboarding ?? createDefaultOnboardingState();
          updateSettings({ onboarding: advanceOnboardingStep(base, nextStep) });
        }}
        onSkip={() => {
          const base = settings.onboarding ?? createDefaultOnboardingState();
          updateSettings({ onboarding: skipOnboardingState(base) });
          setPreviewTheme(null);
          setOnboardingOpen(false);
        }}
        onComplete={(opts) => {
          const base = settings.onboarding ?? createDefaultOnboardingState();
          updateSettings({
            onboarding: completeOnboardingState(base, {
              geminiSkipped: opts.geminiSkipped,
              geminiConfiguredAtOnboarding: opts.geminiConfiguredAtOnboarding,
            }),
          });
          setPreviewTheme(null);
          setOnboardingOpen(false);
          if (opts.startTour) {
            handleStartTour();
          }
        }}
      />

      <GuidedTourOverlay
        open={tourOpen && !onboardingOpen}
        lang={lang}
        tour={settings.tour ?? createDefaultTourState()}
        onNavigateForStep={handleTourNavigateForStep}
        onNext={() => {
          const base = settings.tour ?? createDefaultTourState({ status: 'in_progress' });
          const next = advanceTourStep(base);
          updateSettings({ tour: next });
          if (next.status === 'completed') {
            setTourOpen(false);
          }
        }}
        onPrev={() => {
          const base = settings.tour ?? createDefaultTourState({ status: 'in_progress' });
          updateSettings({ tour: previousTourStep(base) });
        }}
        onSkip={() => {
          const base = settings.tour ?? createDefaultTourState({ status: 'in_progress' });
          updateSettings({ tour: skipTourState(base) });
          setTourOpen(false);
        }}
      />
    </div>
  );
}
