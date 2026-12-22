import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { DependencyProgressEvent, DependencyStatus, InterfaceLang, ToolRegistryEntry } from '../shared/types';

interface ToolsViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  tools: ToolRegistryEntry[];
  onToolsChange: (tools: ToolRegistryEntry[]) => void;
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
      return { text: isKa ? 'განახლება ხელმისაწვდომია' : 'Update Available', className: 'text-[#38BDF8]' };
    case 'checking':
      return { text: isKa ? 'მოწმდება...' : 'Checking...', className: 'text-sky-300' };
    case 'downloading':
      return { text: isKa ? 'იტვირთება...' : 'Downloading...', className: 'text-[#38BDF8]' };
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

export function ToolsView({ lang, isDesktop, tools, onToolsChange }: ToolsViewProps) {
  const isKa = lang === 'ka';
  const [toolsDir, setToolsDir] = useState('');
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [progressMap, setProgressMap] = useState<Record<string, DependencyProgressEvent>>({});

  useEffect(() => {
    if (!isDesktop || !window.qartuAPI) return;
    const api = window.qartuAPI;
    void api.getToolsDirectory().then(setToolsDir);
    void api.checkAllDependencies().then(onToolsChange);
    return api.onDependencyProgress((event) => {
      setProgressMap((prev) => ({ ...prev, [event.toolId]: event }));
      if (event.status === 'installed' || event.status === 'failed' || event.status === 'update_available') {
        void api.checkAllDependencies().then(onToolsChange);
      }
    });
  }, [isDesktop, onToolsChange]);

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
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#212C42] bg-[#111724] px-3 py-2 text-xs text-slate-200 hover:bg-[#172033] disabled:opacity-40"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>{isKa ? 'საქაღალდის გახსნა' : 'Open Folder'}</span>
          </button>
          <button
            onClick={() => void handleVerifyAll()}
            disabled={!isDesktop || verifyingAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#212C42] bg-[#111724] px-3 py-2 text-xs text-slate-200 hover:bg-[#172033] disabled:opacity-40"
          >
            {verifyingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
            <span>{isKa ? 'ყველას შემოწმება' : 'Verify Installed'}</span>
          </button>
          <button
            onClick={() => void handleCheckUpdates()}
            disabled={!isDesktop || checkingUpdates}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#38BDF8] px-3.5 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] disabled:opacity-40"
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

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#212C42] bg-[#111724] p-4 text-xs text-slate-300">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <span>
            {isKa
              ? 'ყველა ბინარი იწერება მხოლოდ ოფიციალური GitHub Releases HTTPS მისამართებიდან, მოწმდება SHA-256 ჰეშით (არსებობისას) და ეშვება shell: false რეჟიმში. Oodle (oo2core_*.dll) ავტომატურად არასდროს იწერება.'
              : 'Binaries download strictly from allowlisted official GitHub Releases HTTPS URLs, verify SHA-256 digests when published, guard against zip traversal, and execute with shell: false. Proprietary Oodle DLLs are never downloaded.'}
          </span>
        </div>
        {toolsDir && (
          <div className="rounded-md border border-[#212C42] bg-[#0B0F17] px-2.5 py-1 font-mono text-[11px] text-slate-400">
            {toolsDir}
          </div>
        )}
      </div>

      <div className="space-y-3">
        {tools.map((tool) => {
          const prog = progressMap[tool.id];
          const activeStatus = prog && ['checking', 'downloading', 'installing', 'verifying'].includes(prog.status)
            ? prog.status
            : tool.dependencyStatus;
          const isWorking = ['checking', 'downloading', 'installing', 'verifying'].includes(activeStatus);
          const badge = statusLabel(activeStatus, isKa);

          return (
            <div key={tool.id} className="rounded-xl border border-[#212C42] bg-[#111724] p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-sm font-bold text-white">{tool.name}</h2>
                    <span className="font-mono text-[11px] text-slate-400">
                      v{tool.installedVersion ?? tool.version}
                      {tool.latestVersion && tool.latestVersion !== (tool.installedVersion ?? tool.version) && (
                        <span className="ml-1.5 text-[#38BDF8]">→ v{tool.latestVersion}</span>
                      )}
                    </span>
                    <span className={`text-xs font-medium ${badge.className}`}>{badge.text}</span>
                    {tool.required && (
                      <span className="rounded border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-1.5 py-0.5 text-[10px] text-[#38BDF8]">
                        {isKa ? 'საჭიროა .pak-ისთვის' : 'Required for .pak'}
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
                      className="inline-flex items-center gap-1 text-[#38BDF8] hover:underline"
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

                  {tool.oodleNote && (
                    <div className="flex items-start gap-1.5 rounded-lg border border-[#212C42] bg-[#0E131F] px-2.5 py-1.5 text-[11px] text-slate-400">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                      <span>{tool.oodleNote}</span>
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
                      <div className="h-1.5 overflow-hidden rounded-full bg-[#0B0F17]">
                        <div
                          className="h-full bg-[#38BDF8] transition-all"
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
                          className="rounded-lg border border-[#212C42] bg-[#172033] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#1E2940] disabled:opacity-40"
                        >
                          {isKa ? 'შემოწმება' : 'Verify'}
                        </button>
                      )}
                      <button
                        onClick={() => void handleInstall(tool.id)}
                        disabled={!isDesktop}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-40 ${
                          tool.updateStatus === 'update_available' || !tool.installed
                            ? 'bg-[#38BDF8] text-[#0B0F17] hover:bg-[#7DD3FC]'
                            : 'border border-[#212C42] bg-[#0E131F] text-slate-200 hover:bg-[#172033]'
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
            </div>
          );
        })}
      </div>
    </div>
  );
}
