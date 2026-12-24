import { useEffect, useState } from 'react';
import {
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
import {
  Button,
  InlineNotice,
  Input,
  PageHeader,
  Panel,
  ProgressBar,
  StatusText,
} from '../components/ui/Primitives';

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

function statusMeta(
  status: DependencyStatus,
  isKa: boolean,
): { text: string; tone: 'success' | 'accent' | 'warning' | 'error' | 'neutral' } {
  switch (status) {
    case 'installed':
      return { text: isKa ? 'დაყენებულია და შემოწმებულია' : 'Installed & Verified', tone: 'success' };
    case 'update_available':
      return { text: isKa ? 'განახლება ხელმისაწვდომია' : 'Update Available', tone: 'accent' };
    case 'checking':
      return { text: isKa ? 'მოწმდება...' : 'Checking...', tone: 'accent' };
    case 'downloading':
      return { text: isKa ? 'იტვირთება...' : 'Downloading...', tone: 'accent' };
    case 'installing':
      return { text: isKa ? 'ინსტალირდება...' : 'Installing...', tone: 'accent' };
    case 'verifying':
      return { text: isKa ? 'მოწმდება ჰეში/ბინარი...' : 'Verifying...', tone: 'accent' };
    case 'failed':
      return { text: isKa ? 'შეცდომა' : 'Failed', tone: 'error' };
    default:
      return { text: isKa ? 'არ არის დაყენებული' : 'Not Installed', tone: 'warning' };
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

  const handleBrowseOodle = async () => {
    if (!window.qartuAPI) return;
    setOodleActionError(null);
    setOodleActionInfo(null);
    const chosenPath = await window.qartuAPI.oodleBrowseDll();
    if (!chosenPath) return;
    await handleSelectCandidate(chosenPath);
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
      <PageHeader
        title={isKa ? 'დამოკიდებულებების მენეჯერი' : 'Dependency Manager'}
        subtitle={
          isKa
            ? 'ოფიციალური ღია კოდის ინსტრუმენტების ავტომატური ჩამოტვირთვა, SHA-256 შემოწმება და ვერიფიკაცია Windows-ზე (ადმინისტრატორის უფლების გარეშე).'
            : 'Install, verify checksums, and update official open-source Unreal localization tools into your local user folder (no admin required).'
        }
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<FolderOpen className="h-3.5 w-3.5" />}
              onClick={() => void window.qartuAPI?.openToolsDirectory()}
              disabled={!isDesktop}
            >
              {isKa ? 'საქაღალდის გახსნა' : 'Open Folder'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={
                verifyingAll ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[var(--qg-success)]" />
                )
              }
              onClick={() => void handleVerifyAll()}
              disabled={!isDesktop || verifyingAll}
            >
              {isKa ? 'ყველას შემოწმება' : 'Verify Installed'}
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={checkingUpdates ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => void handleCheckUpdates()}
              disabled={!isDesktop || checkingUpdates}
            >
              {isKa ? 'განახლებების შემოწმება' : 'Check Updates'}
            </Button>
          </>
        }
      />

      {!isDesktop && (
        <InlineNotice tone="warning">
          {isKa
            ? 'ბრაუზერის პრევიუში ავტომატური ინსტალაცია გამორთულია. Windows დესკტოპ აპლიკაციაში ყველა ინსტრუმენტი იწერება და მოწმდება %LOCALAPPDATA%\\QartuGame\\tools\\ საქაღალდეში.'
            : 'Automatic installation runs in the QartuGame Windows desktop app and installs verified binaries into %LOCALAPPDATA%\\QartuGame\\tools\\.'}
        </InlineNotice>
      )}

      <Panel className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs text-[var(--qg-text-secondary)]">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--qg-success)]" />
          <span className="leading-relaxed">
            {isKa
              ? 'ყველა ბინარი იწერება მხოლოდ ოფიციალური GitHub Releases HTTPS მისამართებიდან, მოწმდება SHA-256 ჰეშით (არსებობისას) და ეშვება shell: false რეჟიმში. Oodle (oo2core_*.dll) არასდროს იწერება ინტერნეტიდან — იძებნება მხოლოდ მომხმარებლის თამაშის/UE საქაღალდეში.'
              : 'Binaries download strictly from allowlisted official GitHub Releases HTTPS URLs, verify SHA-256 digests when published, and execute with shell: false. Proprietary Oodle DLLs are never downloaded or bundled; only existing libraries from your game or Unreal Engine install are used.'}
          </span>
        </div>
        {toolsDir && (
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-1 font-mono text-[11px] text-[var(--qg-text-muted)]">
            {toolsDir}
          </div>
        )}
      </Panel>

      <div className="space-y-4">
        {tools.map((tool) => {
          const prog = progressMap[tool.id];
          const activeStatus =
            prog && ['checking', 'downloading', 'installing', 'verifying'].includes(prog.status)
              ? prog.status
              : tool.dependencyStatus;
          const isWorking = ['checking', 'downloading', 'installing', 'verifying'].includes(activeStatus);
          const badge = statusMeta(activeStatus, isKa);
          const isRepak = tool.id === 'repak';
          const effectiveOodle = isRepak ? (tool.oodleState ?? oodleState) : undefined;
          const archiveVerified =
            isRepak && (tool.archiveVerified || effectiveOodle?.verificationState === 'verified_on_archive');

          return (
            <Panel key={tool.id} className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-sm font-semibold text-[var(--qg-text)]">{tool.name}</h2>
                    <span className="font-mono text-[11px] text-[var(--qg-text-muted)] tabular-nums">
                      v{tool.installedVersion ?? tool.version}
                      {tool.latestVersion && tool.latestVersion !== (tool.installedVersion ?? tool.version) && (
                        <span className="ml-1.5 text-[var(--qg-accent-soft)]">→ v{tool.latestVersion}</span>
                      )}
                    </span>
                    <span aria-hidden="true" className="text-[var(--qg-text-muted)]">·</span>
                    <StatusText tone={badge.tone}>{badge.text}</StatusText>
                    {tool.required && (
                      <>
                        <span aria-hidden="true" className="text-[var(--qg-text-muted)]">·</span>
                        <span className="text-[11px] font-medium text-[var(--qg-accent-soft)]">
                          {isKa ? 'საჭიროა .pak-ისთვის' : 'Required for .pak'}
                        </span>
                      </>
                    )}
                    {isRepak && tool.installed && (
                      <>
                        <span aria-hidden="true" className="text-[var(--qg-text-muted)]">·</span>
                        <StatusText tone={archiveVerified ? 'success' : 'neutral'}>
                          {archiveVerified
                            ? isKa
                              ? 'რეალურ .pak-ზე შემოწმებულია'
                              : 'Archive-Verified'
                            : isKa
                              ? 'CLI მზადაა · არქივზე ჯერ არ შემოწმებულა'
                              : 'CLI Ready · Awaiting PAK Test'}
                        </StatusText>
                      </>
                    )}
                  </div>

                  <p className="text-xs text-[var(--qg-text-secondary)]">{isKa ? tool.purposeKa : tool.purposeEn}</p>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--qg-text-muted)]">
                    <span className="font-mono">{tool.supportedFormats.join(', ')}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {isKa ? 'ლიცენზია:' : 'License:'}{' '}
                      <button
                        type="button"
                        onClick={() => void openSource(tool.licenseUrl ?? tool.sourceUrl)}
                        className="text-[var(--qg-text-secondary)] underline-offset-2 hover:underline"
                      >
                        {tool.license}
                      </button>
                    </span>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => void openSource(tool.sourceUrl)}
                      className="inline-flex items-center gap-1 text-[var(--qg-accent-soft)] hover:underline"
                    >
                      <span>GitHub</span>
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>

                  {tool.detectedPath && (
                    <div className="truncate font-mono text-[10px] text-[var(--qg-text-muted)]" title={tool.detectedPath}>
                      {tool.detectedPath}
                    </div>
                  )}

                  {tool.healthCheckOutput && (
                    <div className="font-mono text-[10px] text-[var(--qg-success)]">✓ {tool.healthCheckOutput}</div>
                  )}

                  {tool.checksumSha256 && (
                    <div className="font-mono text-[10px] text-[var(--qg-text-muted)]">
                      SHA-256: {tool.checksumSha256.slice(0, 20)}…
                    </div>
                  )}

                  {(tool.lastError || prog?.error) && (
                    <InlineNotice tone="error">{prog?.error ?? tool.lastError}</InlineNotice>
                  )}

                  {isWorking && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between text-[11px] text-[var(--qg-accent-soft)]">
                        <span>{prog?.message ?? badge.text}</span>
                        <span className="font-mono tabular-nums">
                          {prog?.downloadedBytes !== undefined ? formatBytes(prog.downloadedBytes) : ''}
                          {prog?.totalBytes ? ` / ${formatBytes(prog.totalBytes)}` : ''}
                          {prog?.percent !== undefined ? ` (${prog.percent}%)` : ''}
                        </span>
                      </div>
                      <ProgressBar value={prog?.percent ?? 35} />
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {isWorking ? (
                    <Button
                      variant="danger"
                      size="xs"
                      leftIcon={<XCircle className="h-3.5 w-3.5" />}
                      onClick={() => void handleCancel(tool.id)}
                    >
                      {isKa ? 'გაუქმება' : 'Cancel'}
                    </Button>
                  ) : (
                    <>
                      {tool.installed && (
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => void handleVerify(tool.id)}
                          disabled={!isDesktop}
                        >
                          {isKa ? 'შემოწმება' : 'Verify'}
                        </Button>
                      )}
                      <Button
                        variant={tool.updateStatus === 'update_available' || !tool.installed ? 'primary' : 'secondary'}
                        size="xs"
                        leftIcon={<Download className="h-3.5 w-3.5" />}
                        onClick={() => void handleInstall(tool.id)}
                        disabled={!isDesktop}
                      >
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
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {isRepak && (
                <div className="mt-4 space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-xs font-semibold text-[var(--qg-text)]">
                        <Archive className="h-4 w-4 text-[var(--qg-accent-soft)]" />
                        <span>
                          {isKa
                            ? 'Oodle კომპრესიის ბიბლიოთეკა (oo2core_*.dll) და არქივის ტესტი'
                            : 'Oodle Compression Library (oo2core_*.dll) & Real Archive Test'}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--qg-text-muted)]">
                        {isKa
                          ? 'საჭიროა მხოლოდ მაშინ, როცა .pak არქივი იყენებს Oodle კომპრესიას. QartuGame არასდროს ცვლის თამაშის ფაილებს და არ იწერს უცხო DLL-ებს.'
                          : 'Needed only when a .pak archive uses Oodle compression. QartuGame searches your game or Unreal Engine folder read-only, validates PE architecture, and stages cleanly in its own runtime folder.'}
                      </p>
                    </div>

                    <StatusText
                      tone={
                        effectiveOodle?.verificationState === 'verified_on_archive'
                          ? 'success'
                          : effectiveOodle?.verificationState === 'dll_configured_untested'
                            ? 'accent'
                            : effectiveOodle?.verificationState === 'validation_failed'
                              ? 'error'
                              : 'neutral'
                      }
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
                    </StatusText>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      value={scanGameDir}
                      onChange={(e) => setScanGameDir(e.target.value)}
                      placeholder={
                        isKa
                          ? 'თამაშის საქაღალდე (სურვილისამებრ, ავტო-ძებნისთვის)'
                          : 'Game folder path (for read-only oo2core_*.dll search)'
                      }
                      disabled={!isDesktop}
                      className="min-w-[240px] flex-1 font-mono"
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<FolderOpen className="h-3.5 w-3.5" />}
                      onClick={() => void handlePickGameDir()}
                      disabled={!isDesktop}
                    >
                      {isKa ? 'საქაღალდე' : 'Folder'}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      leftIcon={detectingOodle ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderSearch className="h-3.5 w-3.5" />}
                      onClick={() => void handleDetectOodle()}
                      disabled={!isDesktop || detectingOodle || configuringOodle}
                    >
                      {isKa ? 'Oodle ბიბლიოთეკის ავტო-პოვნა' : 'Automatically Detect Oodle Library'}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<FileSearch className="h-3.5 w-3.5" />}
                      onClick={() => void handleBrowseOodle()}
                      disabled={!isDesktop || configuringOodle}
                    >
                      {isKa ? 'Oodle DLL-ის არჩევა' : 'Browse for Oodle DLL'}
                    </Button>
                  </div>

                  {(effectiveOodle?.configured || effectiveOodle?.lastTestError) && (
                    <div
                      className={`space-y-1.5 rounded-lg border p-3 text-xs ${
                        effectiveOodle.verificationState === 'validation_failed'
                          ? 'border-[var(--qg-error)]/35 bg-[var(--qg-error)]/8 text-[var(--qg-text)]'
                          : 'border-[var(--qg-border)] bg-[var(--qg-surface)] text-[var(--qg-text-secondary)]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-[var(--qg-text)]">
                            {effectiveOodle.fileName ?? 'oo2core DLL'}
                          </span>
                          {effectiveOodle.architecture && (
                            <span className="font-mono text-[11px] text-[var(--qg-accent-soft)]">
                              · {effectiveOodle.architecture.toUpperCase()}
                            </span>
                          )}
                          {effectiveOodle.fileVersion && (
                            <span className="font-mono text-[11px] text-[var(--qg-text-muted)]">v{effectiveOodle.fileVersion}</span>
                          )}
                          {effectiveOodle.oodleMajorVersion && (
                            <span className="font-mono text-[11px] text-[var(--qg-text-muted)]">
                              (Oodle {effectiveOodle.oodleMajorVersion})
                            </span>
                          )}
                        </div>
                        <Button
                          variant="danger"
                          size="xs"
                          leftIcon={<Trash2 className="h-3 w-3" />}
                          onClick={() => void handleClearOodle()}
                          disabled={!isDesktop}
                        >
                          {isKa ? 'გასუფთავება' : 'Clear'}
                        </Button>
                      </div>
                      {effectiveOodle.dllPath && (
                        <div className="truncate font-mono text-[10px] text-[var(--qg-text-muted)]" title={effectiveOodle.dllPath}>
                          Source: {effectiveOodle.dllPath}
                        </div>
                      )}
                      {effectiveOodle.stagedPath && (
                        <div className="truncate font-mono text-[10px] text-[var(--qg-text-muted)]" title={effectiveOodle.stagedPath}>
                          Runtime copy: {effectiveOodle.stagedPath}
                        </div>
                      )}
                      {effectiveOodle.sha256 && (
                        <div className="font-mono text-[10px] text-[var(--qg-text-muted)]">
                          SHA-256: {effectiveOodle.sha256.slice(0, 24)}…
                        </div>
                      )}
                      {effectiveOodle.lastTestedArchive && (
                        <div className="truncate font-mono text-[10px] text-[var(--qg-success)]">
                          Last tested: {effectiveOodle.lastTestedArchive}
                        </div>
                      )}
                      {effectiveOodle.lastTestError && (
                        <div className="text-[11px] text-[var(--qg-error)]">{effectiveOodle.lastTestError}</div>
                      )}
                    </div>
                  )}

                  {oodleActionInfo && <InlineNotice tone="info">{oodleActionInfo}</InlineNotice>}
                  {oodleActionError && <InlineNotice tone="error">{oodleActionError}</InlineNotice>}

                  {oodleCandidates && (
                    <div className="space-y-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--qg-text-muted)]">
                        <span>
                          {isKa
                            ? `ნაპოვნია ${oodleCandidates.length} DLL (${searchedDirs.length} საქაღალდეში)`
                            : `Found ${oodleCandidates.length} DLL candidate(s) across ${searchedDirs.length} searched directory(ies)`}
                        </span>
                        {searchedDirs.length > 0 && (
                          <span className="truncate font-mono text-[10px]" title={searchedDirs.join(', ')}>
                            {searchedDirs.join(' · ')}
                          </span>
                        )}
                      </div>

                      {oodleCandidates.length > 0 && (
                        <div className="divide-y divide-[var(--qg-border)]">
                          {oodleCandidates.map((cand) => {
                            const isActive =
                              effectiveOodle?.dllPath &&
                              effectiveOodle.dllPath.toLowerCase() === cand.filePath.toLowerCase();
                            return (
                              <div key={cand.filePath} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono font-semibold text-[var(--qg-text)]">{cand.fileName}</span>
                                    <StatusText tone={cand.compatible ? 'success' : 'error'}>
                                      {cand.architecture}
                                    </StatusText>
                                    {cand.fileVersion && (
                                      <span className="font-mono text-[10px] text-[var(--qg-text-muted)]">v{cand.fileVersion}</span>
                                    )}
                                    <span className="text-[10px] text-[var(--qg-text-muted)]">· {cand.sourceLabel}</span>
                                  </div>
                                  <div className="truncate font-mono text-[10px] text-[var(--qg-text-muted)]" title={cand.filePath}>
                                    {cand.filePath}
                                  </div>
                                  {cand.incompatibilityReason && (
                                    <div className="text-[11px] text-[var(--qg-error)]">{cand.incompatibilityReason}</div>
                                  )}
                                </div>
                                <Button
                                  variant={isActive ? 'subtle' : 'secondary'}
                                  size="xs"
                                  onClick={() => void handleSelectCandidate(cand.filePath)}
                                  disabled={!cand.compatible || !cand.valid || configuringOodle}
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
                                </Button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-2.5 border-t border-[var(--qg-border)] pt-3">
                    <div className="text-[11px] font-semibold text-[var(--qg-text-secondary)]">
                      {isKa
                        ? 'RePak-ის რეალური ტესტი .pak არქივზე (ინდექსი + 1 ფაილის დეკომპრესია)'
                        : 'Test RePak on a Real .pak Archive (info + list + single-entry unpack)'}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        value={testArchivePath}
                        onChange={(e) => setTestArchivePath(e.target.value)}
                        placeholder={isKa ? 'აირჩიეთ .pak ფაილი ტესტისთვის...' : 'Select a .pak file to test...'}
                        disabled={!isDesktop}
                        className="min-w-[220px] flex-1 font-mono"
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handlePickTestArchive()}
                        disabled={!isDesktop || testingArchive}
                      >
                        {isKa ? 'არჩევა (.pak)' : 'Select .pak'}
                      </Button>
                      <Input
                        type="password"
                        value={testAesKey}
                        onChange={(e) => setTestAesKey(e.target.value)}
                        placeholder={isKa ? 'AES-256 გასაღები (მხოლოდ დაშიფრულზე)' : 'AES-256 key (if encrypted)'}
                        disabled={!isDesktop}
                        className="w-52 font-mono"
                      />
                      <Button
                        variant="subtle"
                        size="sm"
                        leftIcon={testingArchive ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                        onClick={() => void handleRunArchiveTest()}
                        disabled={!isDesktop || !testArchivePath.trim() || testingArchive}
                      >
                        {isKa ? 'რეალური ტესტის გაშვება' : 'Run Real Archive Test'}
                      </Button>
                    </div>

                    {archiveTestResult && (
                      <div
                        className={`space-y-2 rounded-lg border p-3 text-xs ${
                          archiveTestResult.ok
                            ? 'border-[var(--qg-success)]/35 bg-[var(--qg-success)]/8 text-[var(--qg-text)]'
                            : 'border-[var(--qg-error)]/35 bg-[var(--qg-error)]/8 text-[var(--qg-text)]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 font-semibold">
                            {archiveTestResult.ok ? (
                              <CheckCircle2 className="h-4 w-4 text-[var(--qg-success)]" />
                            ) : (
                              <ShieldAlert className="h-4 w-4 text-[var(--qg-error)]" />
                            )}
                            <span>{archiveTestResult.diagnosticReason}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-[var(--qg-text-secondary)]">
                            <span className="font-mono">Compression: {archiveTestResult.compression ?? 'Unknown'}</span>
                            {archiveTestResult.requiresAesKey && (
                              <StatusText tone="warning">AES Encryption Key Required</StatusText>
                            )}
                            <StatusText tone={archiveTestResult.requiresOodle ? 'accent' : 'neutral'}>
                              {archiveTestResult.requiresOodle ? 'Oodle Required' : 'Oodle Not Required'}
                            </StatusText>
                          </div>
                        </div>

                        <div className="grid gap-1 font-mono text-[10px] text-[var(--qg-text-secondary)] sm:grid-cols-2">
                          <div className="tabular-nums">Entries listed: {archiveTestResult.entryCount.toLocaleString()}</div>
                          <div>Tested entry: {archiveTestResult.testedEntryPath ?? '—'}</div>
                          {archiveTestResult.command && (
                            <div className="truncate sm:col-span-2" title={archiveTestResult.command}>
                              CMD: {archiveTestResult.command} (exit {archiveTestResult.exitCode ?? '—'})
                            </div>
                          )}
                        </div>

                        {(archiveTestResult.stderrTail || archiveTestResult.stdoutTail) && (
                          <pre className="max-h-28 overflow-auto rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2 font-mono text-[10px] text-[var(--qg-text-secondary)]">
                            {archiveTestResult.stderrTail || archiveTestResult.stdoutTail}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </Panel>
          );
        })}
      </div>
    </div>
  );
}
