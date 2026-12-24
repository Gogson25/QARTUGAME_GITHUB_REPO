import { AlertTriangle, CheckCircle2, Download, ExternalLink, RefreshCw, ShieldCheck, X } from 'lucide-react';
import type { InterfaceLang, UpdaterState } from '../shared/types';
import { formatUpdateBytes, formatUpdateSpeed } from '../shared/updaterUtils';
import { QartuLogo } from './QartuLogo';

interface StartupUpdateModalProps {
  open: boolean;
  lang: InterfaceLang;
  state: UpdaterState;
  onDownload: () => void;
  onInstallAndRestart: () => void;
  onRetry: () => void;
  onContinueCurrent: () => void;
  onOpenReleasePage: (url?: string) => void;
}

type StageStatus = 'pending' | 'active' | 'done' | 'error';

function resolveStageStatuses(stage: UpdaterState['stage']): {
  download: StageStatus;
  install: StageStatus;
  restart: StageStatus;
} {
  if (stage === 'downloading' || stage === 'verifying') {
    return { download: 'active', install: 'pending', restart: 'pending' };
  }
  if (stage === 'downloaded') {
    return { download: 'done', install: 'active', restart: 'pending' };
  }
  if (stage === 'installing') {
    return { download: 'done', install: 'active', restart: 'pending' };
  }
  if (stage === 'restarting') {
    return { download: 'done', install: 'done', restart: 'active' };
  }
  if (stage === 'error') {
    return { download: 'error', install: 'pending', restart: 'pending' };
  }
  return { download: 'pending', install: 'pending', restart: 'pending' };
}

export function StartupUpdateModal({
  open,
  lang,
  state,
  onDownload,
  onInstallAndRestart,
  onRetry,
  onContinueCurrent,
  onOpenReleasePage,
}: StartupUpdateModalProps) {
  if (!open) return null;

  const isKa = lang === 'ka';
  const release = state.availableRelease;
  const statuses = resolveStageStatuses(state.stage);
  const progress = state.progress;
  const percent = Math.min(100, Math.max(0, Math.round(progress?.percent ?? 0)));

  const stages: Array<{ key: 'download' | 'install' | 'restart'; label: string; status: StageStatus }> = [
    { key: 'download', label: isKa ? 'ჩამოტვირთვა' : 'Download', status: statuses.download },
    { key: 'install', label: isKa ? 'ინსტალაცია' : 'Install', status: statuses.install },
    { key: 'restart', label: isKa ? 'გადატვირთვა' : 'Restart', status: statuses.restart },
  ];

  const isBusy = state.stage === 'downloading' || state.stage === 'verifying' || state.stage === 'installing' || state.stage === 'restarting';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={isKa ? 'QartuGame განახლება' : 'QartuGame Update'}
    >
      <div className="w-full max-w-lg rounded-2xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <QartuLogo size={42} />
            <div>
              <h2 className="text-lg font-bold tracking-tight text-white">
                {state.stage === 'error'
                  ? isKa ? 'განახლება შეჩერდა' : 'Update interrupted'
                  : state.stage === 'restarting'
                    ? isKa ? 'QartuGame იტვირთება ხელახლა...' : 'Restarting QartuGame...'
                    : release
                      ? isKa ? `ახალი ვერსია v${release.version}` : `Update available: v${release.version}`
                      : isKa ? 'QartuGame განახლება' : 'QartuGame Update'}
              </h2>
              <p className="mt-0.5 font-mono text-xs text-slate-400 tabular-nums">
                v{state.currentVersion}
                {release ? ` → v${release.version}` : ''}
                {release ? ` · ${release.channel}` : ''}
              </p>
            </div>
          </div>
          {!isBusy && (
            <button
              type="button"
              onClick={onContinueCurrent}
              className="rounded-lg border border-transparent p-1.5 text-slate-400 transition-colors hover:border-[var(--qg-border)] hover:bg-white/5 hover:text-white"
              aria-label={isKa ? 'დახურვა' : 'Close'}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="mt-6 grid grid-cols-3 gap-2">
          {stages.map((item, idx) => {
            const isDone = item.status === 'done';
            const isActive = item.status === 'active';
            const isErr = item.status === 'error';
            return (
              <div
                key={item.key}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-medium transition-colors ${
                  isDone
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : isActive
                      ? 'border-[var(--qg-accent)]/60 bg-[var(--qg-accent)]/10 text-white'
                      : isErr
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                        : 'border-[var(--qg-border)] bg-[var(--qg-panel)]/60 text-slate-500'
                }`}
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current text-[10px] font-bold tabular-nums">
                  {isDone ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : isErr ? (
                    <AlertTriangle className="h-3 w-3" />
                  ) : isActive && isBusy ? (
                    <RefreshCw className="h-3 w-3 animate-spin" />
                  ) : (
                    idx + 1
                  )}
                </span>
                <span className="truncate">{item.label}</span>
              </div>
            );
          })}
        </div>

        {(state.stage === 'downloading' || state.stage === 'verifying' || state.stage === 'downloaded') && (
          <div className="mt-5 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-panel)] p-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-200">
                {state.stage === 'verifying'
                  ? isKa ? 'ფაილის მთლიანობა მოწმდება...' : 'Verifying integrity...'
                  : state.stage === 'downloaded'
                    ? isKa ? 'ჩამოტვირთულია და შემოწმებულია' : 'Downloaded and verified'
                    : isKa ? 'მიმდინარეობს ფონური ჩამოტვირთვა...' : 'Downloading update...'}
              </span>
              <span className="font-mono font-semibold text-white tabular-nums">
                {state.stage === 'downloaded' ? '100%' : `${percent}%`}
              </span>
            </div>
            <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-[var(--qg-accent)] transition-all duration-150"
                style={{ width: `${state.stage === 'downloaded' ? 100 : percent}%` }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between font-mono text-[11px] text-slate-400 tabular-nums">
              <span>
                {formatUpdateBytes(progress?.transferred)}
                {progress?.total ? ` / ${formatUpdateBytes(progress.total)}` : ''}
              </span>
              <span>
                {state.stage === 'downloading'
                  ? formatUpdateSpeed(progress?.bytesPerSecond)
                  : state.stage === 'downloaded'
                    ? isKa ? 'მზადაა ინსტალაციისთვის' : 'Ready to install'
                    : ''}
              </span>
            </div>
          </div>
        )}

        {(state.stage === 'installing' || state.stage === 'restarting') && (
          <div className="mt-5 flex items-center gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-panel)] px-4 py-3 text-xs text-slate-200">
            <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-[var(--qg-accent)]" />
            <span>
              {state.stage === 'restarting'
                ? isKa
                  ? 'პროექტები და მონაცემები შენახულია. მიმდინარეობს გადატვირთვა...'
                  : 'Projects and settings saved. Restarting into the new version...'
                : isKa
                  ? 'მიმდინარეობს მონაცემების შენახვა და განახლების გაშვება...'
                  : 'Saving workspace state and launching installer...'}
            </span>
          </div>
        )}

        {state.stage === 'error' && state.error && (
          <div className="mt-5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div className="min-w-0">
                <p className="font-medium">
                  {isKa ? 'განახლების დასრულება ვერ მოხერხდა' : 'Could not complete the update'}
                </p>
                <p className="mt-1 break-words text-rose-200/85">{state.error}</p>
              </div>
            </div>
          </div>
        )}

        {release?.releaseNotes && (
          <div className="mt-5">
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              {isKa ? 'რა შეიცვალა' : 'Release Notes'}
            </div>
            <div className="max-h-36 overflow-y-auto rounded-lg border border-[var(--qg-border)] bg-[var(--qg-panel)] p-3 text-xs leading-relaxed whitespace-pre-wrap text-slate-300">
              {release.releaseNotes}
            </div>
          </div>
        )}

        <div className="mt-5 flex items-center gap-2 text-[11px] text-slate-400">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span>
            {isKa
              ? 'თქვენი პროექტები, თარგმანები, ფონტები და პარამეტრები უცვლელი რჩება.'
              : 'Your projects, translations, fonts, and settings remain intact.'}
          </span>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5">
          {!isBusy && (
            <button
              type="button"
              onClick={onContinueCurrent}
              className="rounded-lg border border-[var(--qg-border)] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-white/5"
            >
              {isKa ? 'მიმდინარე ვერსიით გაგრძელება' : 'Continue with current version'}
            </button>
          )}

          {state.stage === 'error' && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--qg-accent)] px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {isKa ? 'თავიდან ცდა' : 'Retry'}
            </button>
          )}

          {state.stage === 'available' && state.supportsAutoInstall && (
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--qg-accent)] px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90"
            >
              <Download className="h-3.5 w-3.5" />
              {isKa ? 'განახლების ჩამოტვირთვა' : 'Download Update'}
            </button>
          )}

          {state.stage === 'available' && !state.supportsAutoInstall && (
            <button
              type="button"
              onClick={() => onOpenReleasePage(release?.releaseUrl)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--qg-accent)] px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {isKa ? 'რელიზის გახსნა' : 'Open Releases'}
            </button>
          )}

          {state.stage === 'downloaded' && (
            <button
              type="button"
              onClick={onInstallAndRestart}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {isKa ? 'ინსტალაცია და გადატვირთვა' : 'Install & Restart'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
