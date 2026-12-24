import { AlertTriangle, CheckCircle2, Download, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';
import type { InterfaceLang, UpdaterState } from '../shared/types';
import { formatUpdateBytes, formatUpdateSpeed } from '../shared/updaterUtils';
import { QartuLogo } from './QartuLogo';
import { Button, InlineNotice, ModalShell, ProgressBar } from './ui/Primitives';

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
  if (stage === 'downloaded' || stage === 'installing') {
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

  const isBusy =
    state.stage === 'downloading' ||
    state.stage === 'verifying' ||
    state.stage === 'installing' ||
    state.stage === 'restarting';

  const modalTitle =
    state.stage === 'error'
      ? isKa
        ? 'განახლება შეჩერდა'
        : 'Update interrupted'
      : state.stage === 'restarting'
        ? isKa
          ? 'QartuGame იტვირთება ხელახლა...'
          : 'Restarting QartuGame...'
        : release
          ? isKa
            ? `ახალი ვერსია v${release.version}`
            : `Update available: v${release.version}`
          : isKa
            ? 'QartuGame განახლება'
            : 'QartuGame Update';

  return (
    <ModalShell
      open={open}
      onClose={isBusy ? undefined : onContinueCurrent}
      maxWidth="max-w-lg"
      icon={<QartuLogo size={24} />}
      title={modalTitle}
      subtitle={
        <span className="font-mono tabular-nums">
          v{state.currentVersion}
          {release ? ` → v${release.version}` : ''}
          {release ? ` · ${release.channel}` : ''}
        </span>
      }
      footer={
        <>
          <div className="flex items-center gap-1.5 text-[11px] text-[var(--qg-text-muted)]">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--qg-success)]" />
            <span>{isKa ? 'პროექტები და პარამეტრები უცვლელი რჩება' : 'Projects & settings stay intact'}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!isBusy && (
              <Button variant="ghost" size="sm" onClick={onContinueCurrent}>
                {isKa ? 'მოგვიანებით' : 'Continue Current'}
              </Button>
            )}
            {state.stage === 'error' && (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<ExternalLink className="h-3.5 w-3.5" />}
                  onClick={() => onOpenReleasePage(release?.releaseUrl)}
                >
                  {isKa ? 'რელიზების გახსნა' : 'Open Releases'}
                </Button>
                <Button variant="primary" size="sm" leftIcon={<RefreshCw className="h-3.5 w-3.5" />} onClick={onRetry}>
                  {isKa ? 'თავიდან ცდა' : 'Retry'}
                </Button>
              </>
            )}
            {state.stage === 'available' && state.supportsAutoInstall && (
              <Button variant="primary" size="sm" leftIcon={<Download className="h-3.5 w-3.5" />} onClick={onDownload}>
                {isKa ? 'განახლების ჩამოტვირთვა' : 'Download Update'}
              </Button>
            )}
            {state.stage === 'available' && !state.supportsAutoInstall && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<ExternalLink className="h-3.5 w-3.5" />}
                onClick={() => onOpenReleasePage(release?.releaseUrl)}
              >
                {isKa ? 'რელიზის გახსნა' : 'Open Releases'}
              </Button>
            )}
            {state.stage === 'downloaded' && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<CheckCircle2 className="h-3.5 w-3.5" />}
                onClick={onInstallAndRestart}
              >
                {isKa ? 'ინსტალაცია და გადატვირთვა' : 'Install & Restart'}
              </Button>
            )}
          </div>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {stages.map((item, idx) => {
            const isDone = item.status === 'done';
            const isActive = item.status === 'active';
            const isErr = item.status === 'error';
            return (
              <div
                key={item.key}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                  isDone
                    ? 'border-[var(--qg-success)]/35 bg-[var(--qg-success)]/10 text-[var(--qg-success)]'
                    : isActive
                      ? 'border-[var(--qg-accent)]/50 bg-[var(--qg-accent)]/10 text-[var(--qg-text)]'
                      : isErr
                        ? 'border-[var(--qg-error)]/35 bg-[var(--qg-error)]/10 text-[var(--qg-error)]'
                        : 'border-[var(--qg-border)] bg-[var(--qg-canvas)] text-[var(--qg-text-muted)]'
                }`}
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current text-[10px] font-bold tabular-nums">
                  {isDone ? (
                    <CheckCircle2 className="h-3 w-3" />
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
          <div className="space-y-2 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--qg-text)]">
                {state.stage === 'verifying'
                  ? isKa
                    ? 'ფაილის მთლიანობა მოწმდება...'
                    : 'Verifying integrity...'
                  : state.stage === 'downloaded'
                    ? isKa
                      ? 'ჩამოტვირთულია და შემოწმებულია'
                      : 'Downloaded and verified'
                    : isKa
                      ? 'მიმდინარეობს ფონური ჩამოტვირთვა...'
                      : 'Downloading update...'}
              </span>
              <span className="font-mono font-semibold tabular-nums text-[var(--qg-text)]">
                {state.stage === 'downloaded' ? '100%' : `${percent}%`}
              </span>
            </div>
            <ProgressBar
              value={state.stage === 'downloaded' ? 100 : percent}
              tone={state.stage === 'downloaded' ? 'success' : 'accent'}
              heightClass="h-2"
            />
            <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-[var(--qg-text-muted)]">
              <span>
                {formatUpdateBytes(progress?.transferred)}
                {progress?.total ? ` / ${formatUpdateBytes(progress.total)}` : ''}
              </span>
              <span>
                {state.stage === 'downloading'
                  ? formatUpdateSpeed(progress?.bytesPerSecond)
                  : state.stage === 'downloaded'
                    ? isKa
                      ? 'მზადაა ინსტალაციისთვის'
                      : 'Ready to install'
                    : ''}
              </span>
            </div>
          </div>
        )}

        {(state.stage === 'installing' || state.stage === 'restarting') && (
          <div className="flex items-center gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-4 py-3 text-xs text-[var(--qg-text)]">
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
          <InlineNotice
            tone="error"
            title={isKa ? 'განახლების დასრულება ვერ მოხერხდა' : 'Could not complete the update'}
          >
            <span className="break-words">{state.error}</span>
          </InlineNotice>
        )}

        {release?.releaseNotes && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-[var(--qg-text-muted)]">
              {isKa ? 'რა შეიცვალა' : 'Release Notes'}
            </div>
            <div className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-xs leading-relaxed text-[var(--qg-text-secondary)]">
              {release.releaseNotes}
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
}
