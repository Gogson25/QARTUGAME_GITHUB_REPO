import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {
  DependencyProgressEvent,
  DependencyStatus,
  HardwareInfo,
  InterfaceLang,
  LocalAIModel,
  NavSection,
  OllamaPullProgress,
  OllamaSetupProgressEvent,
  OllamaStatusResult,
  OodleConfigState,
  ToolRegistryEntry,
} from '../shared/types';
import { CANDIDATE_OLLAMA_MODELS } from '../data/catalog';
import { Button, InlineNotice, Panel, ProgressBar, StatusText } from '../components/ui/Primitives';

interface SetupCenterViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  tools: ToolRegistryEntry[];
  hardware: HardwareInfo | null;
  ollamaEndpoint: string;
  onToolsChange: (tools: ToolRegistryEntry[]) => void;
  onNavigate?: (section: NavSection) => void;
}

type SetupRowStatus = 'not_installed' | 'checking' | 'downloading' | 'installing' | 'verifying' | 'installed' | 'failed';

function normalizeStatus(status: DependencyStatus): SetupRowStatus {
  if (status === 'update_available') return 'installed';
  return status;
}

function getStatusBadge(
  status: SetupRowStatus,
  isKa: boolean,
): { text: string; tone: 'success' | 'accent' | 'warning' | 'error' | 'neutral' } {
  switch (status) {
    case 'installed':
      return { text: isKa ? 'დაყენებულია' : 'Installed', tone: 'success' };
    case 'checking':
      return { text: isKa ? 'მოწმდება' : 'Checking', tone: 'accent' };
    case 'downloading':
      return { text: isKa ? 'იტვირთება' : 'Downloading', tone: 'accent' };
    case 'installing':
      return { text: isKa ? 'ინსტალირდება' : 'Installing', tone: 'accent' };
    case 'verifying':
      return { text: isKa ? 'მოწმდება' : 'Verifying', tone: 'accent' };
    case 'failed':
      return { text: isKa ? 'შეცდომა' : 'Failed', tone: 'error' };
    default:
      return { text: isKa ? 'არ არის დაყენებული' : 'Not installed', tone: 'warning' };
  }
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function SetupCenterView({
  lang,
  isDesktop,
  tools,
  hardware,
  ollamaEndpoint,
  onToolsChange,
  onNavigate,
}: SetupCenterViewProps) {
  const isKa = lang === 'ka';
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(['repak', 'retoc', 'unreallocres', 'uehelper', 'ffmpeg']),
  );
  const [progressMap, setProgressMap] = useState<Record<string, DependencyProgressEvent>>({});
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatusResult | null>(null);
  const [ollamaProgress, setOllamaProgress] = useState<OllamaSetupProgressEvent | null>(null);
  const [pullProgress, setPullProgress] = useState<Record<string, OllamaPullProgress>>({});
  const [modelConfirmId, setModelConfirmId] = useState<string | null>(null);
  const [modelTestResult, setModelTestResult] = useState<Record<string, { ok: boolean; text: string }>>({});

  const [runningBatch, setRunningBatch] = useState(false);
  const [currentOp, setCurrentOp] = useState<string>('');
  const [overallDone, setOverallDone] = useState(0);
  const [overallTotal, setOverallTotal] = useState(0);
  const [logs, setLogs] = useState<string[]>([]);
  const [logsOpen, setLogsOpen] = useState(false);
  const [envSummary, setEnvSummary] = useState('');

  const addLog = (line: string) => {
    const stamp = new Date().toLocaleTimeString();
    setLogs((prev) => [`[${stamp}] ${line}`, ...prev.slice(0, 149)]);
  };

  const refreshEnvironment = async () => {
    if (!isDesktop || !window.qartuAPI) return;
    const api = window.qartuAPI;
    setCurrentOp(isKa ? 'კომპიუტერის გარემოს და ხელსაწყოების შემოწმება...' : 'Checking system environment and installed tools...');
    const [updatedTools, oStatus, hw] = await Promise.all([
      api.checkAllDependencies(),
      api.checkOllamaStatus(ollamaEndpoint),
      api.getHardwareInfo(),
    ]);
    onToolsChange(updatedTools);
    setOllamaStatus(oStatus);
    setEnvSummary(`${hw.platform} · ${hw.totalRamGb} GB RAM · ${hw.cpuCores} cores`);
    addLog(`Environment ready: ${hw.platform}, ${hw.totalRamGb} GB RAM, Ollama reachable=${oStatus.reachable}`);
    setCurrentOp('');
  };

  useEffect(() => {
    if (!isDesktop || !window.qartuAPI) return;
    const api = window.qartuAPI;
    void refreshEnvironment();

    const unsubDep = api.onDependencyProgress((event) => {
      setProgressMap((prev) => ({ ...prev, [event.toolId]: event }));
      setCurrentOp(event.message);
      addLog(`[${event.toolId}] ${event.message}${event.error ? ` — ${event.error}` : ''}`);
    });
    const unsubOllama = api.onOllamaSetupProgress((event) => {
      setOllamaProgress(event);
      setCurrentOp(event.message);
      addLog(`[ollama] ${event.message}${event.error ? ` — ${event.error}` : ''}`);
    });
    const unsubPull = api.onOllamaPullProgress((p) => {
      setPullProgress((prev) => ({ ...prev, [p.model]: p }));
      if (p.done) {
        addLog(`[ollama:${p.model}] ${p.error ? `Failed: ${p.error}` : 'Download complete.'}`);
        void api.checkOllamaStatus(ollamaEndpoint).then(setOllamaStatus);
      }
    });

    return () => {
      unsubDep();
      unsubOllama();
      unsubPull();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDesktop, ollamaEndpoint]);

  const ollamaRowStatus: SetupRowStatus = useMemo(() => {
    if (ollamaProgress && ['checking', 'downloading', 'installing', 'verifying'].includes(ollamaProgress.status)) {
      return ollamaProgress.status as SetupRowStatus;
    }
    if (ollamaProgress?.status === 'failed') return 'failed';
    if (ollamaStatus?.reachable || ollamaStatus?.cliInstalled) return 'installed';
    return 'not_installed';
  }, [ollamaProgress, ollamaStatus]);

  const allItems = useMemo(() => {
    const toolRows = tools.map((t) => {
      const p = progressMap[t.id];
      const activeStatus =
        p && ['checking', 'downloading', 'installing', 'verifying'].includes(p.status)
          ? p.status
          : p?.status === 'failed'
            ? 'failed'
            : t.dependencyStatus;
      return {
        id: t.id,
        name: t.name,
        purpose: isKa ? t.purposeKa : t.purposeEn,
        status: normalizeStatus(activeStatus),
        version: t.installedVersion ?? t.version,
        detail: p?.message ?? t.healthCheckOutput ?? t.lastError ?? t.compatibilityNote,
        error: p?.error ?? t.lastError,
        percent: p?.percent,
        required: t.id === 'repak' || t.id === 'unreallocres',
        installed: t.installed,
        oodleState: t.id === 'repak' ? t.oodleState : undefined,
      };
    });

    toolRows.push({
      id: 'ollama',
      name: isKa ? 'Ollama (არასავალდებულო)' : 'Ollama (Optional)',
      purpose: isKa
        ? 'სურვილისამებრ: ოფლაინ ლოკალური AI ძრავა. Google Gemini-ს გამოყენებისას არ არის საჭირო.'
        : 'Optional local offline AI fallback. Not required when using Google Gemini.',
      status: ollamaRowStatus,
      version: ollamaStatus?.cliVersion ?? 'latest',
      detail:
        ollamaProgress?.message ??
        (ollamaStatus?.reachable
          ? isKa
            ? `მზადაა · ${ollamaStatus.models.length} მოდელი`
            : `Service running · ${ollamaStatus.models.length} model(s)`
          : ollamaStatus?.error ?? (isKa ? 'სერვისი არ არის ჩართული' : 'Not detected on this computer')),
      error: ollamaProgress?.error ?? (ollamaRowStatus === 'failed' ? ollamaStatus?.error : undefined),
      percent: ollamaProgress?.percent,
      required: false,
      installed: Boolean(ollamaStatus?.reachable || ollamaStatus?.cliInstalled),
      oodleState: undefined as OodleConfigState | undefined,
    });

    return toolRows;
  }, [tools, progressMap, ollamaRowStatus, ollamaStatus, ollamaProgress, isKa]);

  const installedCount = allItems.filter((i) => i.status === 'installed').length;
  const failedItems = allItems.filter((i) => i.status === 'failed');

  const overallPercent = useMemo(() => {
    if (runningBatch && overallTotal > 0) {
      return Math.min(100, Math.round((overallDone / overallTotal) * 100));
    }
    return allItems.length > 0 ? Math.round((installedCount / allItems.length) * 100) : 0;
  }, [runningBatch, overallDone, overallTotal, installedCount, allItems.length]);

  const recommendedModel = useMemo<LocalAIModel>(() => {
    const ram = hardware?.totalRamGb ?? 16;
    if (ram >= 32) return CANDIDATE_OLLAMA_MODELS.find((m) => m.id === 'qwen3:30b') ?? CANDIDATE_OLLAMA_MODELS[0];
    return CANDIDATE_OLLAMA_MODELS.find((m) => m.id === 'translategemma:12b') ?? CANDIDATE_OLLAMA_MODELS[0];
  }, [hardware]);

  const runBatchInstall = async (ids: string[], mode: 'install' | 'repair') => {
    if (!isDesktop || !window.qartuAPI || ids.length === 0) return;
    const api = window.qartuAPI;
    setRunningBatch(true);
    setOverallDone(0);
    setOverallTotal(ids.length);
    setLogsOpen(true);

    try {
      await refreshEnvironment();
      let completed = 0;

      for (const id of ids) {
        if (id === 'ollama') {
          setCurrentOp(isKa ? 'Ollama-ს დაყენება და შემოწმება...' : 'Installing and checking Ollama...');
          addLog('Starting Ollama setup...');
          await api.installOllama();
          const st = await api.checkOllamaStatus(ollamaEndpoint);
          setOllamaStatus(st);
        } else {
          setCurrentOp(
            mode === 'repair'
              ? isKa
                ? `${id} აღდგენა...`
                : `Repairing ${id}...`
              : isKa
                ? `${id} დაყენება...`
                : `Installing ${id}...`,
          );
          if (mode === 'repair') {
            await api.repairDependency(id);
          } else {
            await api.installDependency(id);
          }
          const nextTools = await api.checkAllDependencies();
          onToolsChange(nextTools);
        }
        completed += 1;
        setOverallDone(completed);
      }

      setCurrentOp(isKa ? 'ყველა არჩეული ნაბიჯი დასრულდა.' : 'All requested setup steps finished.');
    } finally {
      setRunningBatch(false);
    }
  };

  const handleInstallAllRequired = () => {
    const requiredOnly = allItems.filter((i) => i.id !== 'ollama');
    const missingOrFailed = requiredOnly.filter((i) => i.status !== 'installed').map((i) => i.id);
    const target = missingOrFailed.length > 0 ? missingOrFailed : requiredOnly.map((i) => i.id);
    void runBatchInstall(target, 'install');
  };

  const handleUpdateAll = async () => {
    if (!isDesktop || !window.qartuAPI) return;
    setRunningBatch(true);
    setLogsOpen(true);
    setCurrentOp(isKa ? 'განახლებების შემოწმება...' : 'Checking for latest compatible updates...');
    try {
      const updated = await window.qartuAPI.checkDependencyUpdates();
      onToolsChange(updated);
      const toUpdate = updated.filter((t) => t.updateStatus === 'update_available').map((t) => t.id);
      if (toUpdate.length === 0) {
        setCurrentOp(isKa ? 'ყველა დაყენებული ინსტრუმენტი განახლებულია.' : 'All installed tools are up to date.');
        addLog('No updates needed.');
      } else {
        addLog(`Updating: ${toUpdate.join(', ')}`);
        await runBatchInstall(toUpdate, 'install');
      }
    } finally {
      setRunningBatch(false);
    }
  };

  const handleConfirmPullModel = async (modelId: string) => {
    if (!isDesktop || !window.qartuAPI) return;
    setModelConfirmId(null);
    setLogsOpen(true);
    addLog(`Downloading model ${modelId}...`);
    await window.qartuAPI.pullOllamaModel(ollamaEndpoint, modelId);
  };

  const handleTestModel = async (modelId: string) => {
    if (!isDesktop || !window.qartuAPI) return;
    setModelTestResult((prev) => ({ ...prev, [modelId]: { ok: false, text: isKa ? 'მოწმდება...' : 'Testing...' } }));
    const res = await window.qartuAPI.testOllamaModel(ollamaEndpoint, modelId);
    setModelTestResult((prev) => ({
      ...prev,
      [modelId]: res.ok
        ? { ok: true, text: `✓ "${res.sample}" (${res.durationMs ?? 0} ms)` }
        : { ok: false, text: res.error ?? 'Test failed' },
    }));
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 p-6 lg:p-8">
      <Panel className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-5">
          <div className="max-w-2xl space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--qg-accent-soft)]">
              <Sparkles className="h-4 w-4" />
              <span>{isKa ? 'QartuGame ინსტალაციის ცენტრი' : 'QartuGame Setup Center'}</span>
            </div>
            <h1 className="font-[var(--font-display)] text-2xl font-semibold tracking-tight text-[var(--qg-text)]">
              {isKa ? 'ერთი კლიკით სრული მომზადება' : 'One-Click Automatic Setup'}
            </h1>
            <p className="text-xs leading-relaxed text-[var(--qg-text-secondary)]">
              {isKa
                ? 'QartuGame ავტომატურად ამოწმებს კომპიუტერს, იწერს მხოლოდ ოფიციალურ ვერსიებს, ამოწმებს მთლიანობას და აყენებს ყველაფერს %LOCALAPPDATA%\\QartuGame\\tools\\ საქაღალდეში — ტერმინალისა და ხელით ძიების გარეშე.'
                : 'QartuGame automatically checks your PC, downloads verified official releases, installs them under %LOCALAPPDATA%\\QartuGame\\tools\\, tests every tool, and configures paths with zero manual setup.'}
            </p>
            {envSummary && <div className="font-mono text-[11px] text-[var(--qg-text-muted)]">{envSummary}</div>}
          </div>

          <Button
            variant="primary"
            size="lg"
            leftIcon={runningBatch ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            onClick={handleInstallAllRequired}
            disabled={!isDesktop || runningBatch}
          >
            {isKa ? 'ყველა საჭირო კომპონენტის დაყენება' : 'Install All Required Components'}
          </Button>
        </div>

        <div className="mt-5 space-y-2 border-t border-[var(--qg-border)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[var(--qg-text-secondary)]">
              {currentOp ||
                (isKa
                  ? `დაყენებულია ${installedCount} / ${allItems.length} კომპონენტი`
                  : `${installedCount} / ${allItems.length} components ready`)}
            </span>
            <span className="font-mono text-[var(--qg-accent-soft)] tabular-nums">{overallPercent}%</span>
          </div>
          <ProgressBar value={overallPercent} heightClass="h-2" />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            variant="subtle"
            size="xs"
            leftIcon={<Download className="h-3.5 w-3.5" />}
            onClick={handleInstallAllRequired}
            disabled={!isDesktop || runningBatch}
          >
            {isKa ? 'ყველას დაყენება' : 'Install All'}
          </Button>
          <Button
            variant="secondary"
            size="xs"
            leftIcon={<CheckSquare className="h-3.5 w-3.5" />}
            onClick={() => void runBatchInstall(Array.from(selectedIds), 'install')}
            disabled={!isDesktop || runningBatch || selectedIds.size === 0}
          >
            {isKa ? `მონიშნულის დაყენება (${selectedIds.size})` : `Install Selected (${selectedIds.size})`}
          </Button>
          <Button
            variant="secondary"
            size="xs"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => void handleUpdateAll()}
            disabled={!isDesktop || runningBatch}
          >
            {isKa ? 'ყველას განახლება' : 'Update All'}
          </Button>
          <Button
            variant="secondary"
            size="xs"
            leftIcon={<Wrench className="h-3.5 w-3.5" />}
            onClick={() =>
              void runBatchInstall(
                Array.from(selectedIds).filter((id) => id !== 'ollama'),
                'repair',
              )
            }
            disabled={!isDesktop || runningBatch}
          >
            {isKa ? 'ინსტალაციის შეკეთება' : 'Repair Installation'}
          </Button>
          {failedItems.length > 0 && (
            <Button
              variant="danger"
              size="xs"
              leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={() => void runBatchInstall(failedItems.map((f) => f.id), 'install')}
              disabled={!isDesktop || runningBatch}
            >
              {isKa ? `შეცდომების გამეორება (${failedItems.length})` : `Retry Failed Downloads (${failedItems.length})`}
            </Button>
          )}
          <Button
            variant="ghost"
            size="xs"
            leftIcon={<Terminal className="h-3.5 w-3.5" />}
            rightIcon={logsOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            onClick={() => setLogsOpen((v) => !v)}
            className="ml-auto"
          >
            {isKa ? 'დეტალური ლოგი' : 'Output Log'}
          </Button>
        </div>
      </Panel>

      {!isDesktop && (
        <InlineNotice tone="warning">
          {isKa
            ? 'ავტომატური ინსტალაცია მუშაობს QartuGame Windows დესკტოპ აპლიკაციაში. გთხოვთ, ჩამოტვირთოთ Windows ინსტალერი მთავარი გვერდიდან.'
            : 'One-click automatic installation runs natively inside the QartuGame Windows desktop app. Download the Windows installer from the home screen once published.'}
        </InlineNotice>
      )}

      {logsOpen && (
        <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4 font-mono text-[11px] text-[var(--qg-text-secondary)]">
          <div className="mb-2 flex items-center justify-between text-[10px] uppercase text-[var(--qg-text-muted)]">
            <span>{isKa ? 'მიმდინარე პროცესის ლოგი' : 'Live Setup Output'}</span>
            <button type="button" onClick={() => setLogs([])} className="hover:text-[var(--qg-text)]">
              {isKa ? 'გასუფთავება' : 'Clear'}
            </button>
          </div>
          <div className="max-h-48 space-y-0.5 overflow-y-auto">
            {logs.length === 0 ? (
              <div className="text-[var(--qg-text-muted)]">—</div>
            ) : (
              logs.map((line, i) => (
                <div key={i} className={line.includes('Failed') || line.includes('error') ? 'text-[var(--qg-error)]' : ''}>
                  {line}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      <Panel className="divide-y divide-[var(--qg-border)] overflow-hidden">
        {allItems.map((item) => {
          const badge = getStatusBadge(item.status, isKa);
          const checked = selectedIds.has(item.id);
          const busyRow = ['checking', 'downloading', 'installing', 'verifying'].includes(item.status);
          return (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-[var(--qg-hover)]">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <button
                  type="button"
                  onClick={() => toggleSelect(item.id)}
                  className="mt-0.5 shrink-0 text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
                  aria-label={`Select ${item.name}`}
                >
                  {checked ? <CheckSquare className="h-4 w-4 text-[var(--qg-accent-soft)]" /> : <Square className="h-4 w-4" />}
                </button>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-sm font-semibold text-[var(--qg-text)]">{item.name}</span>
                    <span className="font-mono text-[11px] text-[var(--qg-text-muted)]">{item.version}</span>
                    <span aria-hidden="true" className="text-[var(--qg-text-muted)]">·</span>
                    <StatusText
                      tone={badge.tone}
                      icon={
                        busyRow ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : item.status === 'installed' ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : item.status === 'failed' ? (
                          <XCircle className="h-3 w-3" />
                        ) : undefined
                      }
                    >
                      {badge.text}
                    </StatusText>
                  </div>
                  <p className="text-xs text-[var(--qg-text-secondary)]">{item.purpose}</p>
                  {item.detail && <div className="truncate font-mono text-[10px] text-[var(--qg-text-muted)]">{item.detail}</div>}
                  {item.error && <div className="text-[11px] text-[var(--qg-error)]">{item.error}</div>}
                  {item.id === 'repak' && (
                    <div className="flex flex-wrap items-center gap-2 text-[10px]">
                      {item.oodleState?.verificationState === 'verified_on_archive' ? (
                        <span className="text-[var(--qg-success)]">
                          {isKa
                            ? `✓ Oodle დადასტურებულია რეალურ .pak-ზე (${item.oodleState.fileName})`
                            : `✓ Oodle verified on real .pak (${item.oodleState.fileName})`}
                        </span>
                      ) : item.oodleState?.configured ? (
                        <span className="text-[var(--qg-accent-soft)]">
                          {isKa
                            ? `Oodle DLL (${item.oodleState.fileName}) დაკონფიგურირებულია — გაუშვით არქივის ტესტი`
                            : `Oodle DLL staged (${item.oodleState.fileName}) — test on a .pak archive in Dependency Manager`}
                        </span>
                      ) : (
                        <span className="text-[var(--qg-text-muted)]">
                          {isKa
                            ? 'Oodle DLL საჭიროა მხოლოდ Oodle-კომპრესირებული .pak ფაილებისთვის'
                            : 'Oodle DLL needed only for Oodle-compressed .pak files'}
                        </span>
                      )}
                      {onNavigate && (
                        <button
                          type="button"
                          onClick={() => onNavigate('tools')}
                          className="text-[var(--qg-accent-soft)] hover:underline"
                        >
                          {isKa ? 'Oodle-ის მართვა →' : 'Configure / Test Oodle →'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {busyRow ? (
                  <Button
                    variant="danger"
                    size="xs"
                    onClick={() =>
                      void (item.id === 'ollama'
                        ? window.qartuAPI?.cancelOllamaInstall()
                        : window.qartuAPI?.cancelDependencyInstall(item.id))
                    }
                  >
                    {isKa ? 'გაუქმება' : 'Cancel'}
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => void runBatchInstall([item.id], 'install')}
                    disabled={!isDesktop || runningBatch}
                  >
                    {item.status === 'installed' ? (isKa ? 'შემოწმება' : 'Reinstall') : isKa ? 'დაყენება' : 'Install'}
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </Panel>

      <Panel className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Cpu className="h-5 w-5 text-[var(--qg-accent-soft)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--qg-text)]">
                {isKa ? 'Ollama მოდელები (არასავალდებულო ოფლაინ რეჟიმი)' : 'Ollama Model Setup (Optional Offline Fallback)'}
              </h2>
              <p className="text-xs text-[var(--qg-text-muted)]">
                {isKa
                  ? `მთავარი AI პროვაიდერია Google Gemini. ლოკალური ოფლაინ მუშაობისთვის (${hardware?.totalRamGb ?? '?'} GB RAM): ${recommendedModel.name}`
                  : `Primary AI provider is Google Gemini. Optional local recommendation (${hardware?.totalRamGb ?? '?'} GB RAM): ${recommendedModel.name}`}
              </p>
            </div>
          </div>
          <StatusText tone="success" icon={<ShieldCheck className="h-3.5 w-3.5" />}>
            {isKa ? 'დიდი მოდელები იწერება მხოლოდ თქვენი დადასტურებით' : 'Large models download only after your confirmation'}
          </StatusText>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {CANDIDATE_OLLAMA_MODELS.map((model) => {
            const installed = ollamaStatus?.models.some((m) => m.name.startsWith(model.id)) ?? false;
            const pull = pullProgress[model.id];
            const pulling = pull && !pull.done;
            const testRes = modelTestResult[model.id];
            const isRec = model.id === recommendedModel.id;

            return (
              <div
                key={model.id}
                className={`space-y-2 rounded-lg border bg-[var(--qg-canvas)] p-4 ${
                  isRec ? 'border-[var(--qg-accent)]/40' : 'border-[var(--qg-border)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--qg-text)]">
                      <span>{model.name}</span>
                      {isRec && (
                        <span className="text-[11px] font-medium text-[var(--qg-accent-soft)]">
                          · {isKa ? 'რეკომენდებული' : 'Recommended'}
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-[var(--qg-text-muted)] tabular-nums">
                      ~{model.downloadSizeGb} GB · {model.requiredRamGb} GB RAM
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {installed ? (
                      <Button
                        variant="subtle"
                        size="xs"
                        onClick={() => void handleTestModel(model.id)}
                        disabled={!isDesktop}
                      >
                        {isKa ? 'შემოწმება' : 'Verify Model'}
                      </Button>
                    ) : modelConfirmId === model.id ? (
                      <div className="flex items-center gap-1.5">
                        <Button variant="ghost" size="xs" onClick={() => setModelConfirmId(null)}>
                          {isKa ? 'არა' : 'Cancel'}
                        </Button>
                        <Button variant="primary" size="xs" onClick={() => void handleConfirmPullModel(model.id)}>
                          {isKa ? 'ჩამოტვირთვა' : 'Confirm'}
                        </Button>
                      </div>
                    ) : (
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => setModelConfirmId(model.id)}
                        disabled={!isDesktop || !ollamaStatus?.reachable || Boolean(pulling)}
                      >
                        {isKa ? 'ჩამოტვირთვა' : 'Download'}
                      </Button>
                    )}
                  </div>
                </div>

                {pulling && (
                  <div className="space-y-1 text-[11px] text-[var(--qg-accent-soft)]">
                    <div className="flex justify-between">
                      <span>{pull.status}</span>
                      <span className="font-mono tabular-nums">
                        {formatBytes(pull.completed)} {pull.total ? `/ ${formatBytes(pull.total)}` : ''} {pull.percent ?? ''}%
                      </span>
                    </div>
                    <ProgressBar value={pull.percent ?? 20} />
                  </div>
                )}

                {testRes && (
                  <div className={`font-mono text-[11px] ${testRes.ok ? 'text-[var(--qg-success)]' : 'text-[var(--qg-error)]'}`}>
                    {testRes.text}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Panel>
    </div>
  );
}
