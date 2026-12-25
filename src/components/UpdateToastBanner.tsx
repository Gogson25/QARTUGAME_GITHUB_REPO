import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, ExternalLink, RefreshCw, X } from 'lucide-react';
import type { InterfaceLang, UpdaterState } from '../shared/types';
import { formatUpdateBytes, formatUpdateSpeed } from '../shared/updaterUtils';
import { Button, InlineNotice, ProgressBar } from './ui/Primitives';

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
    state.stage !== 'downloaded' &&
    state.stage !== 'installing' &&
    state.stage !== 'restarting' &&
    !(state.stage === 'error' && state.availableRelease)
  ) {
    return null;
  }

  const isKa = lang === 'ka';
  const release = state.availableRelease;
  const percent = Math.min(100, Math.max(0, Math.round(state.progress?.percent ?? 0)));
  const isBusy =
    state.stage === 'downloading' ||
    state.stage === 'verifying' ||
    state.stage === 'installing' ||
    state.stage === 'restarting';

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
      className="qg-slide-up fixed bottom-4 right-4 z-40 w-[min(420px,calc(100vw-2rem))] rounded-xl border border-[var(--qg-border-strong)] bg-[var(--qg-elevated)] p-3.5 shadow-[var(--qg-shadow-elevated)]"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div
            className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
              state.stage === 'error'
                ? 'border-[var(--qg-error)]/35 bg-[var(--qg-error)]/12 text-[var(--qg-error)]'
                : state.stage === 'downloaded'
                  ? 'border-[var(--qg-success)]/35 bg-[var(--qg-success)]/12 text-[var(--qg-success)]'
                  : 'border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/12 text-[var(--qg-accent-soft)]'
            }`}
          >
            {state.stage === 'error' ? (
              <AlertTriangle className="h-4 w-4" />
            ) : state.stage === 'downloaded' ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : isBusy ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-[var(--qg-text)]">
              {state.stage === 'error'
                ? isKa
                  ? `განახლების შეცდომა (v${release?.version ?? ''})`
                  : `Update failed (v${release?.version ?? ''})`
                : state.stage === 'restarting'
                  ? isKa
                    ? 'QartuGame გადაიტვირთება...'
                    : 'Restarting QartuGame...'
                  : state.stage === 'installing'
                    ? isKa
                      ? 'ინსტალაციის მომზადება...'
                      : 'Preparing update...'
                    : state.stage === 'downloaded'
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
            <p className="mt-0.5 text-[11px] text-[var(--qg-text-muted)]">
              {state.stage === 'error' ? (
                <span className="text-[var(--qg-error)]">{state.error || (isKa ? 'ჩამოტვირთვა ვერ მოხერხდა.' : 'Download failed.')}</span>
              ) : state.stage === 'downloading' ? (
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
        {!isBusy && (
          <button
            type="button"
            onClick={onLater}
            className="rounded-md p-1 text-[var(--qg-text-muted)] transition-colors hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)]"
            aria-label={isKa ? 'მოგვიანებით' : 'Later'}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {state.stage === 'downloading' && (
        <div className="mt-2.5">
          <ProgressBar value={percent} />
        </div>
      )}

      {confirmUnsaved && unsavedCount > 0 && (
        <InlineNotice tone="warning" className="mt-2.5 px-3 py-2 text-[11px]">
          {isKa
            ? `${unsavedCount} შეუნახავი ცვლილება ავტომატურად შეინახება გადატვირთვამდე. გავაგრძელოთ?`
            : `${unsavedCount} unsaved change(s) will be flushed before restarting. Continue?`}
        </InlineNotice>
      )}

      {!isBusy && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          {release?.version && (state.stage === 'available' || state.stage === 'error') && (
            <button
              type="button"
              onClick={() => onSkipVersion(release.version)}
              className="mr-auto text-[11px] text-[var(--qg-text-muted)] transition-colors hover:text-[var(--qg-text)]"
            >
              {isKa ? 'გამოტოვება' : 'Skip'}
            </button>
          )}
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              setConfirmUnsaved(false);
              onLater();
            }}
          >
            {state.stage === 'error' ? (isKa ? 'დახურვა' : 'Dismiss') : isKa ? 'მოგვიანებით' : 'Update later'}
          </Button>

          {state.stage === 'downloaded' && (
            <Button variant="primary" size="xs" onClick={handleRestartClick}>
              {confirmUnsaved
                ? isKa
                  ? 'დიახ, გადატვირთვა'
                  : 'Save & restart'
                : isKa
                  ? 'გადატვირთვა ახლავე'
                  : 'Restart now'}
            </Button>
          )}

          {state.stage === 'error' && state.supportsAutoInstall && (
            <Button variant="primary" size="xs" leftIcon={<RefreshCw className="h-3 w-3" />} onClick={onDownload}>
              {isKa ? 'თავიდან ცდა' : 'Retry'}
            </Button>
          )}

          {state.stage === 'available' && state.supportsAutoInstall && (
            <Button variant="primary" size="xs" onClick={onDownload}>
              {isKa ? 'ჩამოტვირთვა' : 'Download'}
            </Button>
          )}

          {((state.stage === 'available' && !state.supportsAutoInstall) ||
            (state.stage === 'error' && !state.supportsAutoInstall)) && (
            <Button
              variant="primary"
              size="xs"
              leftIcon={<ExternalLink className="h-3 w-3" />}
              onClick={() => onOpenReleasePage(release?.releaseUrl)}
            >
              {isKa ? 'გახსნა' : 'Open release'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
