import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  ExternalLink,
  FileSearch,
  FolderOpen,
  FolderSearch,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AppSettings,
  DependencyProgressEvent,
  DependencyStatus,
  InterfaceLang,
  OodleConfigState,
  OodleDllCandidate,
  RepakArchiveTestResult,
  ToolRegistryEntry,
} from '../shared/types';

interface ToolsViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  tools: ToolRegistryEntry[];
  activeGameDir?: string;
  onToolsChange: (tools: ToolRegistryEntry[]) => void;
  onUpdateSettings?: (patch: Partial<AppSettings>) => void;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function statusLabel(status: DependencyStatus, isKa: boolean): { text: string; className: string } {
  switch (status) {
    case 'installed':
      return { text: isKa ? 'დაყენებულია და შემოწმებულია' : 'Installed & Verified', className: 'text-emerald-400' };
    case 'update_available':
      return { text: isKa ? 'განახლება ხელმისაწვდომია' : 'Update Available', className: 'text-[var(--qg-accent)]' };
    case 'checking':
      return { text: isKa ? 'მოწმდება...' : 'Checking...', className: 'text-sky-300' };
    case 'downloading':
      return { text: isKa ? 'იტვირთება...' : 'Downloading...', className: 'text-[var(--qg-accent)]' };
    case 'installing':
      return { text: isKa ? 'ინსტალირდება...' : 'Installing...', className: 'text-violet-300' };
    case 'verifying':
      return { text: isKa ? 'მოწმდება ჰეში/ბინარი...' : 'Verifying...', className: 'text-violet-300' };
    case 'failed':
      return { text: isKa ? 'შეცდომა' : 'Failed', className: 'text-red-400' };
    default:
      return { text: isKa ? 'არ არის დაყენებული' : 'Not Installed', className: 'text-amber-400' };
  }
}

export function ToolsView({
  lang,
  isDesktop,
  tools,
  activeGameDir,
  onToolsChange,
  onUpdateSettings,
}: ToolsViewProps) {
  const isKa = lang === 'ka';
  const [toolsDir, setToolsDir] = useState('');
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [progressMap, setProgressMap] = useState<Record<string, DependencyProgressEvent>>({});

  // Oodle dependency state & real RePak PAK testing state
  const [oodleState, setOodleState] = useState<OodleConfigState>({
    configured: false,
    compatible: false,
    verificationState: 'not_configured',
  });
  const [scanGameDir, setScanGameDir] = useState(activeGameDir ?? '');
  const [detectingOodle, setDetectingOodle] = useState(false);
  const [configuringOodle, setConfiguringOodle] = useState(false);
  const [oodleCandidates, setOodleCandidates] = useState<OodleDllCandidate[] | null>(null);
  const [searchedDirs, setSearchedDirs] = useState<string[]>([]);
  const [oodleActionError, setOodleActionError] = useState<string | null>(null);
  const [oodleActionInfo, setOodleActionInfo] = useState<string | null>(null);

  const [testArchivePath, setTestArchivePath] = useState('');
  const [testAesKey, setTestAesKey] = useState('');
  const [testingArchive, setTestingArchive] = useState(false);
  const [archiveTestResult, setArchiveTestResult] = useState<RepakArchiveTestResult | null>(null);

  useEffect(() => {
    if (activeGameDir && !scanGameDir) {
      setScanGameDir(activeGameDir);
    }
  }, [activeGameDir, scanGameDir]);

  useEffect(() => {
    if (!isDesktop || !window.qartuAPI) return;
    const api = window.qartuAPI;
    void api.getToolsDirectory().then(setToolsDir);
    void api.checkAllDependencies().then(onToolsChange);
    void api.oodleGetState().then(setOodleState);
    return api.onDependencyProgress((event) => {
      setProgressMap((prev) => ({ ...prev, [event.toolId]: event }));
      if (event.status === 'installed' || event.status === 'failed' || event.status === 'update_available') {
        void api.checkAllDependencies().then(onToolsChange);
      }
    });
  }, [isDesktop, onToolsChange]);

  const syncToolsAndOodle = async (nextState?: OodleConfigState) => {
    if (!window.qartuAPI) return;
    if (nextState) {
      setOodleState(nextState);
      onUpdateSettings?.({ oodleDllPath: nextState.dllPath });
    } else {
      const st = await window.qartuAPI.oodleGetState();
      setOodleState(st);
      onUpdateSettings?.({ oodleDllPath: st.dllPath });
    }
    const updatedTools = await window.qartuAPI.checkAllDependencies();
    onToolsChange(updatedTools);
  };

  const openSource = async (url: string) => {
    if (isDesktop && window.qartuAPI) {
      await window.qartuAPI.openExternalSafe(url);
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleCheckUpdates = async () => {
    if (!window.qartuAPI) return;
    setCheckingUpdates(true);
    try {
      const updated = await window.qartuAPI.checkDependencyUpdates();
      onToolsChange(updated);
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleVerifyAll = async () => {
    if (!window.qartuAPI) return;
    setVerifyingAll(true);
    try {
      const next: ToolRegistryEntry[] = [];
      for (const tool of tools) {
        if (tool.installed) {
          const verified = await window.qartuAPI.verifyDependency(tool.id);
          next.push(verified);
        } else {
          next.push(tool);
        }
      }
      onToolsChange(next);
    } finally {
      setVerifyingAll(false);
    }
  };

  const handleInstall = async (toolId: string) => {
    if (!window.qartuAPI) return;
    setProgressMap((prev) => ({
      ...prev,
      [toolId]: { toolId, status: 'checking', message: isKa ? 'მომზადება...' : 'Preparing...' },
    }));
    const res = await window.qartuAPI.installDependency(toolId);
    onToolsChange(tools.map((t) => (t.id === toolId ? res.tool : t)));
  };

  const handleVerify = async (toolId: string) => {
    if (!window.qartuAPI) return;
    const verified = await window.qartuAPI.verifyDependency(toolId);
    onToolsChange(tools.map((t) => (t.id === toolId ? verified : t)));
  };

  const handleCancel = async (toolId: string) => {
    if (!window.qartuAPI) return;
    await window.qartuAPI.cancelDependencyInstall(toolId);
  };

  const handlePickGameDir = async () => {
    if (!window.qartuAPI) return;
    const dir = await window.qartuAPI.selectGameDirectory();
    if (dir) setScanGameDir(dir);
  };

  const handleDetectOodle = async () => {
    if (!window.qartuAPI) return;
    setDetectingOodle(true);
    setOodleActionError(null);
    setOodleActionInfo(null);
    try {
      const res = await window.qartuAPI.oodleDetectLibraries(scanGameDir.trim() || undefined);
      setOodleCandidates(res.candidates);
      setSearchedDirs(res.searchedDirs);

      const compatible = res.candidates.filter((c) => c.valid && c.compatible);
      if (res.candidates.length === 0) {
        setOodleActionError(
          isKa
            ? 'oo2core_*.dll ბიბლიოთეკები ვერ მოიძებნა. გამოიყენეთ „Oodle DLL-ის არჩევა“ თამაშის საქაღალდიდან.'
            : 'No oo2core_*.dll libraries found in searched folders. Use "Browse for Oodle DLL" to select one from your game.',
        );
      } else if (compatible.length === 1) {
        // Exactly one compatible DLL found — auto-configure and require real PAK test
        const chosen = compatible[0];
        const cfg = await window.qartuAPI.oodleConfigureDll(chosen.filePath);
        await syncToolsAndOodle(cfg.state);
        if (cfg.ok) {
          setOodleActionInfo(
            isKa
              ? `ნაპოვნი და დაკონფიგურირებულია ${chosen.fileName} (${chosen.architecture}). ახლა გაუშვით რეალური .pak არქივის ტესტი.`
              : `Detected and staged ${chosen.fileName} (${chosen.architecture}). Run a real .pak test below to verify decompression.`,
          );
        } else {
          setOodleActionError(cfg.error ?? 'Failed to configure detected DLL.');
        }
      } else if (compatible.length > 1) {
        setOodleActionInfo(
          isKa
            ? `ნაპოვნია ${compatible.length} თავსებადი Oodle ვერსია. გთხოვთ აირჩიოთ სასურველი ბიბლიოთეკა სიიდან.`
            : `Found ${compatible.length} compatible Oodle libraries. Review versions and pick the one matching your game below.`,
        );
      } else {
        setOodleActionError(
          isKa
            ? 'ნაპოვნი DLL ფაილები არათავსებადია Windows x64 RePak-თან (იხილეთ მიზეზები ქვემოთ).'
            : 'Discovered Oodle DLLs are incompatible with 64-bit RePak (see details below).',
        );
      }
    } catch (err) {
      setOodleActionError(err instanceof Error ? err.message : 'Oodle detection failed.');
    } finally {
      setDetectingOodle(false);
    }
  };

  const handleBrowseOodle = async () => {
    if (!window.qartuAPI) return;
    setOodleActionError(null);
    setOodleActionInfo(null);
    const chosenPath = await window.qartuAPI.oodleBrowseDll();
    if (!chosenPath) return;
    await handleSelectCandidate(chosenPath);
  };

  const handleSelectCandidate = async (dllPath: string) => {
    if (!window.qartuAPI) return;
    setConfiguringOodle(true);
    setOodleActionError(null);
    setOodleActionInfo(null);
    try {
      const cfg = await window.qartuAPI.oodleConfigureDll(dllPath);
      await syncToolsAndOodle(cfg.state);
      if (!cfg.ok) {
        setOodleActionError(cfg.error ?? 'Selected DLL failed validation.');
      } else {
        setOodleActionInfo(
          isKa
            ? `DLL შემოწმდა და უსაფრთხოდ დაკონფიგურირდა (${cfg.state.fileName}). შეამოწმეთ რეალურ .pak არქივზე.`
            : `Validated and staged ${cfg.state.fileName} inside QartuGame runtime. Run a real .pak test below to verify.`,
        );
      }
    } catch (err) {
      setOodleActionError(err instanceof Error ? err.message : 'Failed to configure DLL.');
    } finally {
      setConfiguringOodle(false);
    }
  };

  const handleClearOodle = async () => {
    if (!window.qartuAPI) return;
    setOodleActionError(null);
    setOodleActionInfo(null);
    const cleared = await window.qartuAPI.oodleClearConfig();
    await syncToolsAndOodle(cleared);
    setArchiveTestResult(null);
  };

  const handlePickTestArchive = async () => {
    if (!window.qartuAPI) return;
    const picked = await window.qartuAPI.selectArchiveFile();
    if (picked) {
      setTestArchivePath(picked);
      setArchiveTestResult(null);
    }
  };

  const handleRunArchiveTest = async () => {
    if (!window.qartuAPI || !testArchivePath.trim()) return;
    setTestingArchive(true);
    setOodleActionError(null);
    try {
      const result = await window.qartuAPI.oodleTestArchive(testArchivePath.trim(), testAesKey.trim() || undefined);
      setArchiveTestResult(result);
      await syncToolsAndOodle(result.oodleState);
    } catch (err) {
      setOodleActionError(err instanceof Error ? err.message : 'Archive test failed.');
    } finally {
      setTestingArchive(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">
            {isKa ? 'დამოკიდებულებების მენეჯერი' : 'Dependency Manager'}
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            {isKa
              ? 'ოფიციალური ღია კოდის ინსტრუმენტების ავტომატური ჩამოტვირთვა, SHA-256 შემოწმება და ვერიფიკაცია Windows-ზე (ადმინისტრატორის უფლების გარეშე).'
              : 'Install, verify checksums, and update official open-source Unreal localization tools into your local user folder (no admin required).'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void window.qartuAPI?.openToolsDirectory()}
            disabled={!isDesktop}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-3 py-2 text-xs text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-40"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>{isKa ? 'საქაღალდის გახსნა' : 'Open Folder'}</span>
          </button>
          <button
            onClick={() => void handleVerifyAll()}
            disabled={!isDesktop || verifyingAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-3 py-2 text-xs text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-40"
          >
            {verifyingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
            <span>{isKa ? 'ყველას შემოწმება' : 'Verify Installed'}</span>
          </button>
          <button
            onClick={() => void handleCheckUpdates()}
            disabled={!isDesktop || checkingUpdates}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--qg-accent)] px-3.5 py-2 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-40"
          >
            {checkingUpdates ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            <span>{isKa ? 'განახლებების შემოწმება' : 'Check Updates'}</span>
          </button>
        </div>
      </div>

      {!isDesktop && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {isKa
              ? 'ბრაუზერის პრევიუში ავტომატური ინსტალაცია გამორთულია. Windows დესკტოპ აპლიკაციაში ყველა ინსტრუმენტი იწერება და მოწმდება %LOCALAPPDATA%\\QartuGame\\tools\\ საქაღალდეში.'
              : 'Automatic installation runs in the QartuGame Windows desktop app and installs verified binaries into %LOCALAPPDATA%\\QartuGame\\tools\\.'}
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-4 text-xs text-slate-300">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <span>
            {isKa
              ? 'ყველა ბინარი იწერება მხოლოდ ოფიციალური GitHub Releases HTTPS მისამართებიდან, მოწმდება SHA-256 ჰეშით (არსებობისას) და ეშვება shell: false რეჟიმში. Oodle (oo2core_*.dll) არასდროს იწერება ინტერნეტიდან — იძებნება მხოლოდ მომხმარებლის თამაშის/UE საქაღალდეში.'
              : 'Binaries download strictly from allowlisted official GitHub Releases HTTPS URLs, verify SHA-256 digests when published, and execute with shell: false. Proprietary Oodle DLLs are never downloaded or bundled; only existing libraries from your game or Unreal Engine install are used.'}
          </span>
        </div>
        {toolsDir && (
          <div className="rounded-md border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-1 font-mono text-[11px] text-slate-400">
            {toolsDir}
          </div>
        )}
      </div>

      <div className="space-y-4">
        {tools.map((tool) => {
          const prog = progressMap[tool.id];
          const activeStatus =
            prog && ['checking', 'downloading', 'installing', 'verifying'].includes(prog.status)
              ? prog.status
              : tool.dependencyStatus;
          const isWorking = ['checking', 'downloading', 'installing', 'verifying'].includes(activeStatus);
          const badge = statusLabel(activeStatus, isKa);
          const isRepak = tool.id === 'repak';
          const effectiveOodle = isRepak ? (tool.oodleState ?? oodleState) : undefined;
          const archiveVerified = isRepak && (tool.archiveVerified || effectiveOodle?.verificationState === 'verified_on_archive');

          return (
            <div key={tool.id} className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-sm font-bold text-white">{tool.name}</h2>
                    <span className="font-mono text-[11px] text-slate-400">
                      v{tool.installedVersion ?? tool.version}
                      {tool.latestVersion && tool.latestVersion !== (tool.installedVersion ?? tool.version) && (
                        <span className="ml-1.5 text-[var(--qg-accent)]">→ v{tool.latestVersion}</span>
                      )}
                    </span>
                    <span className={`text-xs font-medium ${badge.className}`}>{badge.text}</span>
                    {tool.required && (
                      <span className="rounded border border-[var(--qg-accent)]/30 bg-[var(--qg-accent)]/10 px-1.5 py-0.5 text-[10px] text-[var(--qg-accent)]">
                        {isKa ? 'საჭიროა .pak-ისთვის' : 'Required for .pak'}
                      </span>
                    )}
                    {isRepak && tool.installed && (
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                          archiveVerified
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                            : 'border-[var(--qg-border)] bg-[var(--qg-canvas)] text-slate-300'
                        }`}
                      >
                        {archiveVerified
                          ? isKa
                            ? 'რეალურ .pak-ზე შემოწმებულია'
                            : 'Archive-Verified'
                          : isKa
                            ? 'CLI მზადაა · არქივზე ჯერ არ შემოწმებულა'
                            : 'CLI Ready · Awaiting PAK Test'}
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-300">{isKa ? tool.purposeKa : tool.purposeEn}</p>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                    <span className="font-mono">{tool.supportedFormats.join(', ')}</span>
                    <span>
                      {isKa ? 'ლიცენზია:' : 'License:'}{' '}
                      <button
                        onClick={() => void openSource(tool.licenseUrl ?? tool.sourceUrl)}
                        className="text-slate-300 underline-offset-2 hover:underline"
                      >
                        {tool.license}
                      </button>
                    </span>
                    <button
                      onClick={() => void openSource(tool.sourceUrl)}
                      className="inline-flex items-center gap-1 text-[var(--qg-accent)] hover:underline"
                    >
                      <span>GitHub</span>
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>

                  {tool.detectedPath && (
                    <div className="truncate font-mono text-[10px] text-slate-500" title={tool.detectedPath}>
                      {tool.detectedPath}
                    </div>
                  )}

                  {tool.healthCheckOutput && (
                    <div className="font-mono text-[10px] text-emerald-400/90">
                      ✓ {tool.healthCheckOutput}
                    </div>
                  )}

                  {tool.checksumSha256 && (
                    <div className="font-mono text-[10px] text-slate-500">
                      SHA-256: {tool.checksumSha256.slice(0, 20)}…
                    </div>
                  )}

                  {(tool.lastError || prog?.error) && (
                    <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200">
                      {prog?.error ?? tool.lastError}
                    </div>
                  )}

                  {isWorking && (
                    <div className="space-y-1 pt-1">
                      <div className="flex items-center justify-between text-[11px] text-sky-200">
                        <span>{prog?.message ?? badge.text}</span>
                        <span className="tabular-nums">
                          {prog?.downloadedBytes !== undefined ? formatBytes(prog.downloadedBytes) : ''}
                          {prog?.totalBytes ? ` / ${formatBytes(prog.totalBytes)}` : ''}
                          {prog?.percent !== undefined ? ` (${prog.percent}%)` : ''}
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--qg-canvas)]">
                        <div
                          className="h-full bg-[var(--qg-accent)] transition-all"
                          style={{ width: `${prog?.percent ?? 35}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {isWorking ? (
                    <button
                      onClick={() => void handleCancel(tool.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/15 px-3 py-1.5 text-xs text-red-200 hover:bg-red-500/25"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>{isKa ? 'გაუქმება' : 'Cancel'}</span>
                    </button>
                  ) : (
                    <>
                      {tool.installed && (
                        <button
                          onClick={() => void handleVerify(tool.id)}
                          disabled={!isDesktop}
                          className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] px-3 py-1.5 text-xs text-slate-200 hover:bg-[var(--qg-elevated)] disabled:opacity-40"
                        >
                          {isKa ? 'შემოწმება' : 'Verify'}
                        </button>
                      )}
                      <button
                        onClick={() => void handleInstall(tool.id)}
                        disabled={!isDesktop}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-40 ${
                          tool.updateStatus === 'update_available' || !tool.installed
                            ? 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)]'
                            : 'border border-[var(--qg-border)] bg-[var(--qg-canvas)] text-slate-200 hover:bg-[var(--qg-surface)]'
                        }`}
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>
                          {tool.updateStatus === 'update_available'
                            ? isKa
                              ? 'განახლება'
                              : 'Update'
                            : tool.installed
                              ? isKa
                                ? 'ხელახლა დაყენება'
                                : 'Reinstall'
                              : isKa
                                ? 'დაყენება'
                                : 'Install'}
                        </span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* RePak Oodle Dependency & Real PAK Archive Verification Panel */}
              {isRepak && (
                <div className="mt-4 space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-xs font-semibold text-white">
                        <Archive className="h-4 w-4 text-[var(--qg-accent)]" />
                        <span>
                          {isKa
                            ? 'Oodle კომპრესიის ბიბლიოთეკა (oo2core_*.dll) და არქივის ტესტი'
                            : 'Oodle Compression Library (oo2core_*.dll) & Real Archive Test'}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-400">
                        {isKa
                          ? 'საჭიროა მხოლოდ მაშინ, როცა .pak არქივი იყენებს Oodle კომპრესიას. QartuGame არასდროს ცვლის თამაშის ფაილებს და არ იწერს უცხო DLL-ებს.'
                          : 'Needed only when a .pak archive uses Oodle compression. QartuGame searches your game or Unreal Engine folder read-only, validates PE architecture, and stages cleanly in its own runtime folder.'}
                      </p>
                    </div>

                    <span
                      className={`shrink-0 rounded border px-2 py-0.5 text-[11px] font-medium ${
                        effectiveOodle?.verificationState === 'verified_on_archive'
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : effectiveOodle?.verificationState === 'dll_configured_untested'
                            ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                            : effectiveOodle?.verificationState === 'validation_failed'
                              ? 'border-red-500/40 bg-red-500/15 text-red-300'
                              : 'border-[var(--qg-border)] bg-[var(--qg-rail)] text-slate-400'
                      }`}
                    >
                      {effectiveOodle?.verificationState === 'verified_on_archive'
                        ? isKa
                          ? 'დადასტურებულია რეალურ .pak-ზე'
                          : 'Verified on Real .pak'
                        : effectiveOodle?.verificationState === 'dll_configured_untested'
                          ? isKa
                            ? 'DLL შემოწმებულია · ტესტი საჭიროა'
                            : 'DLL Staged · Run Archive Test'
                          : effectiveOodle?.verificationState === 'validation_failed'
                            ? isKa
                              ? 'შემოწმება ვერ გაიარა'
                              : 'Validation / Test Failed'
                            : isKa
                              ? 'არ არის კონფიგურირებული (არჩევითი)'
                              : 'Not Configured (Optional for Zlib/None)'}
                    </span>
                  </div>

                  {/* Game Directory + Auto Detect & Browse Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={scanGameDir}
                      onChange={(e) => setScanGameDir(e.target.value)}
                      placeholder={isKa ? 'თამაშის საქაღალდე (სურვილისამებრ, ავტო-ძებნისთვის)' : 'Game folder path (for read-only oo2core_*.dll search)'}
                      disabled={!isDesktop}
                      className="min-w-[240px] flex-1 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-1.5 font-mono text-xs text-white placeholder:text-slate-500"
                    />
                    <button
                      onClick={() => void handlePickGameDir()}
                      disabled={!isDesktop}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-40"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>{isKa ? 'საქაღალდე' : 'Folder'}</span>
                    </button>
                    <button
                      onClick={() => void handleDetectOodle()}
                      disabled={!isDesktop || detectingOodle || configuringOodle}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--qg-accent)] px-3 py-1.5 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-40"
                    >
                      {detectingOodle ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderSearch className="h-3.5 w-3.5" />}
                      <span>{isKa ? 'Oodle ბიბლიოთეკის ავტო-პოვნა' : 'Automatically Detect Oodle Library'}</span>
                    </button>
                    <button
                      onClick={() => void handleBrowseOodle()}
                      disabled={!isDesktop || configuringOodle}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-40"
                    >
                      <FileSearch className="h-3.5 w-3.5" />
                      <span>{isKa ? 'Oodle DLL-ის არჩევა' : 'Browse for Oodle DLL'}</span>
                    </button>
                  </div>

                  {/* Active Configured Oodle Details */}
                  {(effectiveOodle?.configured || effectiveOodle?.lastTestError) && (
                    <div
                      className={`space-y-1.5 rounded-lg border p-3 text-xs ${
                        effectiveOodle.verificationState === 'validation_failed'
                          ? 'border-red-500/35 bg-red-500/10 text-red-100'
                          : 'border-[var(--qg-border)] bg-[var(--qg-canvas)] text-slate-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-white">
                            {effectiveOodle.fileName ?? 'oo2core DLL'}
                          </span>
                          {effectiveOodle.architecture && (
                            <span className="rounded bg-[var(--qg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--qg-accent)]">
                              {effectiveOodle.architecture.toUpperCase()}
                            </span>
                          )}
                          {effectiveOodle.fileVersion && (
                            <span className="font-mono text-[11px] text-slate-400">
                              v{effectiveOodle.fileVersion}
                            </span>
                          )}
                          {effectiveOodle.oodleMajorVersion && (
                            <span className="font-mono text-[11px] text-slate-400">
                              (Oodle {effectiveOodle.oodleMajorVersion})
                            </span>
                          )}
                        </div>
                        <button
                          onClick={() => void handleClearOodle()}
                          disabled={!isDesktop}
                          className="inline-flex items-center gap-1 rounded border border-red-500/30 px-2 py-0.5 text-[11px] text-red-300 hover:bg-red-500/15"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>{isKa ? 'გასუფთავება' : 'Clear'}</span>
                        </button>
                      </div>
                      {effectiveOodle.dllPath && (
                        <div className="truncate font-mono text-[10px] text-slate-400" title={effectiveOodle.dllPath}>
                          Source: {effectiveOodle.dllPath}
                        </div>
                      )}
                      {effectiveOodle.stagedPath && (
                        <div className="truncate font-mono text-[10px] text-slate-500" title={effectiveOodle.stagedPath}>
                          Runtime copy: {effectiveOodle.stagedPath}
                        </div>
                      )}
                      {effectiveOodle.sha256 && (
                        <div className="font-mono text-[10px] text-slate-500">
                          SHA-256: {effectiveOodle.sha256.slice(0, 24)}…
                        </div>
                      )}
                      {effectiveOodle.lastTestedArchive && (
                        <div className="truncate font-mono text-[10px] text-emerald-300/90">
                          Last tested: {effectiveOodle.lastTestedArchive}
                        </div>
                      )}
                      {effectiveOodle.lastTestError && (
                        <div className="text-[11px] text-red-300">{effectiveOodle.lastTestError}</div>
                      )}
                    </div>
                  )}

                  {oodleActionInfo && (
                    <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-200">
                      {oodleActionInfo}
                    </div>
                  )}
                  {oodleActionError && (
                    <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
                      {oodleActionError}
                    </div>
                  )}

                  {/* Discovered Candidates List (supports multiple versions cleanly) */}
                  {oodleCandidates && (
                    <div className="space-y-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                        <span>
                          {isKa
                            ? `ნაპოვნია ${oodleCandidates.length} DLL (${searchedDirs.length} საქაღალდეში)`
                            : `Found ${oodleCandidates.length} DLL candidate(s) across ${searchedDirs.length} searched directory(ies)`}
                        </span>
                        {searchedDirs.length > 0 && (
                          <span className="truncate font-mono text-[10px] text-slate-500" title={searchedDirs.join(', ')}>
                            {searchedDirs.join(' · ')}
                          </span>
                        )}
                      </div>

                      {oodleCandidates.length > 0 && (
                        <div className="divide-y divide-[var(--qg-elevated)]">
                          {oodleCandidates.map((cand) => {
                            const isActive =
                              effectiveOodle?.dllPath &&
                              effectiveOodle.dllPath.toLowerCase() === cand.filePath.toLowerCase();
                            return (
                              <div
                                key={cand.filePath}
                                className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                              >
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono font-semibold text-white">{cand.fileName}</span>
                                    <span
                                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                        cand.compatible
                                          ? 'bg-emerald-500/15 text-emerald-300'
                                          : 'bg-red-500/15 text-red-300'
                                      }`}
                                    >
                                      {cand.architecture}
                                    </span>
                                    {cand.fileVersion && (
                                      <span className="font-mono text-[10px] text-slate-400">v{cand.fileVersion}</span>
                                    )}
                                    <span className="text-[10px] text-slate-400">{cand.sourceLabel}</span>
                                  </div>
                                  <div className="truncate font-mono text-[10px] text-slate-500" title={cand.filePath}>
                                    {cand.filePath}
                                  </div>
                                  {cand.incompatibilityReason && (
                                    <div className="text-[11px] text-red-300">{cand.incompatibilityReason}</div>
                                  )}
                                </div>
                                <button
                                  onClick={() => void handleSelectCandidate(cand.filePath)}
                                  disabled={!cand.compatible || !cand.valid || configuringOodle}
                                  className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-40 ${
                                    isActive
                                      ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                                      : 'border border-[var(--qg-border)] bg-[var(--qg-surface)] text-slate-200 hover:bg-[var(--qg-elevated)]'
                                  }`}
                                >
                                  {isActive
                                    ? isKa
                                      ? 'არჩეულია'
                                      : 'Active'
                                    : cand.compatible
                                      ? isKa
                                        ? 'ამის გამოყენება'
                                        : 'Use This DLL'
                                      : isKa
                                        ? 'არათავსებადი'
                                        : 'Incompatible'}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Real .pak Decompression & Encryption Test */}
                  <div className="space-y-2 border-t border-[var(--qg-elevated)] pt-3">
                    <div className="text-[11px] font-semibold text-slate-200">
                      {isKa
                        ? 'RePak-ის რეალური ტესტი .pak არქივზე (ინდექსი + 1 ფაილის დეკომპრესია)'
                        : 'Test RePak on a Real .pak Archive (info + list + single-entry unpack)'}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={testArchivePath}
                        onChange={(e) => setTestArchivePath(e.target.value)}
                        placeholder={isKa ? 'აირჩიეთ .pak ფაილი ტესტისთვის...' : 'Select a .pak file to test...'}
                        disabled={!isDesktop}
                        className="min-w-[220px] flex-1 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-1.5 font-mono text-xs text-white placeholder:text-slate-500"
                      />
                      <button
                        onClick={() => void handlePickTestArchive()}
                        disabled={!isDesktop || testingArchive}
                        className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-40"
                      >
                        {isKa ? 'არჩევა (.pak)' : 'Select .pak'}
                      </button>
                      <input
                        type="password"
                        value={testAesKey}
                        onChange={(e) => setTestAesKey(e.target.value)}
                        placeholder={isKa ? 'AES-256 გასაღები (მხოლოდ დაშიფრულზე)' : 'AES-256 key (if encrypted)'}
                        disabled={!isDesktop}
                        className="w-52 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-1.5 font-mono text-xs text-white placeholder:text-slate-500"
                      />
                      <button
                        onClick={() => void handleRunArchiveTest()}
                        disabled={!isDesktop || !testArchivePath.trim() || testingArchive}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--qg-accent)]/50 bg-[var(--qg-accent)]/15 px-3 py-1.5 text-xs font-semibold text-[var(--qg-accent)] hover:bg-[var(--qg-accent)]/25 disabled:opacity-40"
                      >
                        {testingArchive ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                        <span>{isKa ? 'რეალური ტესტის გაშვება' : 'Run Real Archive Test'}</span>
                      </button>
                    </div>

                    {archiveTestResult && (
                      <div
                        className={`space-y-2 rounded-lg border p-3 text-xs ${
                          archiveTestResult.ok
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-100'
                            : 'border-red-500/35 bg-red-500/10 text-red-100'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 font-semibold">
                            {archiveTestResult.ok ? (
                              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                            ) : (
                              <ShieldAlert className="h-4 w-4 text-red-400" />
                            )}
                            <span>{archiveTestResult.diagnosticReason}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span className="rounded bg-[var(--qg-canvas)] px-1.5 py-0.5 font-mono text-slate-300">
                              Compression: {archiveTestResult.compression ?? 'Unknown'}
                            </span>
                            {archiveTestResult.requiresAesKey && (
                              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-medium text-amber-200">
                                AES Encryption Key Required
                              </span>
                            )}
                            {archiveTestResult.requiresOodle ? (
                              <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-medium text-sky-200">
                                Oodle Required
                              </span>
                            ) : (
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-medium text-slate-300">
                                Oodle Not Required
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="grid gap-1 font-mono text-[10px] text-slate-300 sm:grid-cols-2">
                          <div>Entries listed: {archiveTestResult.entryCount.toLocaleString()}</div>
                          <div>Tested entry: {archiveTestResult.testedEntryPath ?? '—'}</div>
                          {archiveTestResult.command && (
                            <div className="truncate sm:col-span-2" title={archiveTestResult.command}>
                              CMD: {archiveTestResult.command} (exit {archiveTestResult.exitCode ?? '—'})
                            </div>
                          )}
                        </div>

                        {(archiveTestResult.stderrTail || archiveTestResult.stdoutTail) && (
                          <pre className="max-h-28 overflow-auto rounded bg-[var(--qg-canvas)] p-2 font-mono text-[10px] text-slate-300">
                            {archiveTestResult.stderrTail || archiveTestResult.stdoutTail}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
