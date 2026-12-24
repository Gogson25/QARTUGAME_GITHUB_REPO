import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, ExternalLink, RefreshCw, X } from 'lucide-react';
import type { InterfaceLang, UpdaterState } from '../shared/types';
import { formatUpdateBytes, formatUpdateSpeed } from '../shared/updaterUtils';

interface UpdateToastBannerProps {
  lang: InterfaceLang;
  state: UpdaterState;
  unsavedCount: number;
  onDownload: () => void;
  onRestartNow: () => void;
  onLater: () => void;
  onSkipVersion: (version?: string) => void;
  onOpenReleasePage: (url?: string) => void;
}

export function UpdateToastBanner({
  lang,
  state,
  unsavedCount,
  onDownload,
  onRestartNow,
  onLater,
  onSkipVersion,
  onOpenReleasePage,
}: UpdateToastBannerProps) {
  const [confirmUnsaved, setConfirmUnsaved] = useState(false);

  if (state.isStartupCheck || state.deferredByUser) return null;
  if (
    state.stage !== 'available' &&
    state.stage !== 'downloading' &&
    state.stage !== 'verifying' &&
    state.stage !== 'downloaded'
  ) {
    return null;
  }

  const isKa = lang === 'ka';
  const release = state.availableRelease;
  const percent = Math.min(100, Math.max(0, Math.round(state.progress?.percent ?? 0)));

  const handleRestartClick = () => {
    if (unsavedCount > 0 && !confirmUnsaved) {
      setConfirmUnsaved(true);
      return;
    }
    setConfirmUnsaved(false);
    onRestartNow();
  };

  return (
    <div
      className="fixed bottom-4 right-4 z-40 w-[min(420px,calc(100vw-2rem))] rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)]/95 p-3.5 shadow-2xl backdrop-blur-md"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div
            className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
              state.stage === 'downloaded'
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-[var(--qg-accent)]/40 bg-[var(--qg-accent)]/15 text-[var(--qg-accent)]'
            }`}
          >
            {state.stage === 'downloaded' ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : state.stage === 'downloading' || state.stage === 'verifying' ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-white">
              {state.stage === 'downloaded'
                ? isKa
                  ? `განახლება v${release?.version ?? ''} მზადაა`
                  : `Update v${release?.version ?? ''} is ready`
                : state.stage === 'downloading'
                  ? isKa
                    ? `განახლება იტვირთება (${percent}%)`
                    : `Downloading update (${percent}%)`
                  : state.stage === 'verifying'
                    ? isKa
                      ? 'ფაილის შემოწმება...'
                      : 'Verifying update...'
                    : isKa
                      ? `ხელმისაწვდომია QartuGame v${release?.version ?? ''}`
                      : `QartuGame v${release?.version ?? ''} available`}
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {state.stage === 'downloading' ? (
                <span className="font-mono tabular-nums">
                  {formatUpdateBytes(state.progress?.transferred)}
                  {state.progress?.total ? ` / ${formatUpdateBytes(state.progress.total)}` : ''} ·{' '}
                  {formatUpdateSpeed(state.progress?.bytesPerSecond)}
                </span>
              ) : state.stage === 'downloaded' ? (
                isKa
                  ? 'მუშაობა არ შეწყდება სანამ თავად არ გადატვირთავთ.'
                  : 'QartuGame will not close until you choose to restart.'
              ) : release?.channel ? (
                isKa ? `არხი: ${release.channel}` : `Channel: ${release.channel}`
              ) : null}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLater}
          className="rounded-md p-1 text-slate-500 transition-colors hover:bg-white/5 hover:text-slate-200"
          aria-label={isKa ? 'მოგვიანებით' : 'Later'}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {state.stage === 'downloading' && (
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-[var(--qg-accent)] transition-all duration-150"
            style={{ width: `${percent}%` }}
          />
        </div>
      )}

      {confirmUnsaved && unsavedCount > 0 && (
        <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span>
            {isKa
              ? `${unsavedCount} შეუნახავი ცვლილება ავტომატურად შეინახება გადატვირთვამდე. გავაგრძელოთ?`
              : `${unsavedCount} unsaved change(s) will be flushed before restarting. Continue?`}
          </span>
        </div>
      )}

      {state.stage !== 'downloading' && state.stage !== 'verifying' && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          {release?.version && state.stage === 'available' && (
            <button
              type="button"
              onClick={() => onSkipVersion(release.version)}
              className="mr-auto text-[11px] text-slate-400 transition-colors hover:text-slate-200"
            >
              {isKa ? 'გამოტოვება' : 'Skip'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setConfirmUnsaved(false);
              onLater();
            }}
            className="rounded-lg border border-[var(--qg-border)] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/5"
          >
            {isKa ? 'მოგვიანებით' : 'Update later'}
          </button>

          {state.stage === 'downloaded' && (
            <button
              type="button"
              onClick={handleRestartClick}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-emerald-500"
            >
              {confirmUnsaved
                ? isKa ? 'დიახ, გადატვირთვა' : 'Save & restart'
                : isKa ? 'გადატვირთვა ახლავე' : 'Restart now'}
            </button>
          )}

          {state.stage === 'available' && state.supportsAutoInstall && (
            <button
              type="button"
              onClick={onDownload}
              className="rounded-lg bg-[var(--qg-accent)] px-3 py-1.5 text-[11px] font-semibold text-white transition-opacity hover:opacity-90"
            >
              {isKa ? 'ჩამოტვირთვა' : 'Download'}
            </button>
          )}

          {state.stage === 'available' && !state.supportsAutoInstall && (
            <button
              type="button"
              onClick={() => onOpenReleasePage(release?.releaseUrl)}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--qg-accent)] px-3 py-1.5 text-[11px] font-semibold text-white transition-opacity hover:opacity-90"
            >
              <ExternalLink className="h-3 w-3" />
              {isKa ? 'გახსნა' : 'Open release'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
