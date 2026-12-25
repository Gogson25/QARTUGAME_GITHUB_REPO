import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type {
  AppSettings,
  InterfaceLang,
  UpdateChannel,
  UpdaterState,
} from '../shared/types';
import {
  formatUpdateBytes,
  formatUpdateSpeed,
  getDefaultUpdateSettings,
  QARTUGAME_FALLBACK_APP_VERSION,
  QARTUGAME_GITHUB_REPO_SLUG,
  QARTUGAME_RELEASES_HTML_URL,
} from '../shared/updaterUtils';
import { QartuLogo } from '../components/QartuLogo';
import { Button, InlineNotice, Panel, ProgressBar, Select, StatusText } from '../components/ui/Primitives';

interface AboutViewProps {
  lang: InterfaceLang;
  isDesktop?: boolean;
  updaterState?: UpdaterState;
  settings?: AppSettings;
  unsavedCount?: number;
  onUpdateSettings?: (patch: Partial<AppSettings>) => void;
  onCheckUpdates?: () => void;
  onDownloadUpdate?: () => void;
  onInstallAndRestart?: () => void;
  onDeferUpdate?: () => void;
  onChangeChannel?: (channel: UpdateChannel) => void;
  onOpenReleasePage?: (url?: string) => void;
}

function formatCheckedAt(iso: string | undefined, isKa: boolean): string {
  if (!iso) return isKa ? 'ჯერ არ შემოწმებულა' : 'Never checked';
  try {
    return new Date(iso).toLocaleString(isKa ? 'ka-GE' : 'en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return iso;
  }
}

export function AboutView({
  lang,
  isDesktop = false,
  updaterState,
  settings,
  unsavedCount = 0,
  onUpdateSettings,
  onCheckUpdates,
  onDownloadUpdate,
  onInstallAndRestart,
  onDeferUpdate,
  onChangeChannel,
  onOpenReleasePage,
}: AboutViewProps) {
  const isKa = lang === 'ka';
  const [confirmRestartUnsaved, setConfirmRestartUnsaved] = useState(false);

  const updateSettings = {
    ...getDefaultUpdateSettings(),
    ...(settings?.updateSettings ?? {}),
  };

  const currentVersion =
    updaterState?.currentVersion ?? (import.meta.env.VITE_APP_VERSION || QARTUGAME_FALLBACK_APP_VERSION);
  const activeChannel: UpdateChannel = updaterState?.channel ?? updateSettings.channel;
  const availableRelease = updaterState?.availableRelease ?? null;
  const latestRelease = availableRelease ?? updaterState?.latestKnownRelease ?? null;
  const stage = updaterState?.stage ?? 'idle';
  const edition = updaterState?.edition ?? (isDesktop ? 'dev' : 'browser');
  const percent = Math.min(100, Math.max(0, Math.round(updaterState?.progress?.percent ?? 0)));

  const stageLabel = (() => {
    switch (stage) {
      case 'checking':
        return isKa ? 'მოწმდება GitHub Releases...' : 'Checking GitHub Releases...';
      case 'available':
        return isKa ? `ახალი ვერსია v${availableRelease?.version ?? ''}` : `Update available: v${availableRelease?.version ?? ''}`;
      case 'downloading':
        return isKa ? `ჩამოტვირთვა (${percent}%)` : `Downloading (${percent}%)`;
      case 'verifying':
        return isKa ? 'მთლიანობის შემოწმება...' : 'Verifying integrity...';
      case 'downloaded':
        return isKa ? 'მზადაა გადატვირთვისთვის' : 'Ready to install & restart';
      case 'installing':
        return isKa ? 'ინსტალაციის მომზადება...' : 'Preparing installer...';
      case 'restarting':
        return isKa ? 'გადატვირთვა...' : 'Restarting...';
      case 'up_to_date':
        if (updaterState?.statusCode === 'NO_PUBLISHED_RELEASES') {
          return isKa ? 'გამოქვეყნებული რელიზები ჯერ არ არის' : 'No published releases yet';
        }
        return isKa ? 'განახლებულია (უახლესი ვერსია)' : 'Up to date';
      case 'error':
        if (updaterState?.errorCode === 'UPDATE_SOURCE_NOT_FOUND') {
          return isKa ? 'რელიზების წყარო ვერ მოიძებნა (404)' : 'Release repository not found (404)';
        }
        if (updaterState?.errorCode === 'UPDATE_RATE_LIMITED') {
          return isKa ? 'GitHub API მოთხოვნების ლიმიტი ამოიწურა' : 'GitHub API rate limit exceeded';
        }
        if (updaterState?.errorCode === 'MISSING_UPDATE_ASSETS') {
          return isKa ? 'რელიზს აკლია სავალდებულო ფაილები' : 'Release is missing required assets';
        }
        return isKa ? 'შემოწმება/განახლება ვერ მოხერხდა' : 'Update check failed';
      case 'unsupported':
        return isKa ? 'ხელით განახლება (GitHub Releases)' : 'Manual update via GitHub Releases';
      default:
        return isKa ? 'მზადაა შესამოწმებლად' : 'Ready to check';
    }
  })();

  const handleRestartClick = () => {
    if (unsavedCount > 0 && !confirmRestartUnsaved) {
      setConfirmRestartUnsaved(true);
      return;
    }
    setConfirmRestartUnsaved(false);
    onInstallAndRestart?.();
  };

  return (
    <div className="mx-auto max-w-[820px] space-y-6 p-6 lg:p-10">
      <Panel className="flex flex-col items-center px-8 py-11 text-center">
        <QartuLogo size={72} />
        <h1 className="mt-5 font-[var(--font-display)] text-3xl font-bold tracking-tight text-[var(--qg-text)]">
          QartuGame
        </h1>
        <p className="mt-3 text-base font-semibold text-[var(--qg-accent-soft)]">
          Created by Gogson25 — Goga Otarashvili
        </p>
        <p className="mt-1.5 text-sm font-medium text-[var(--qg-text-secondary)]">
          Founder &amp; Developer: Gogson25 (გოგა ოთარაშვილი)
        </p>
        <p className="mt-4 max-w-lg text-xs leading-relaxed text-[var(--qg-text-muted)]">
          {isKa
            ? 'პერსონალური Windows დესკტოპ სტუდია Unreal Engine 4 და 5 თამაშების ქართულად სრული, ბუნებრივი ლოკალიზაციისთვის Google Gemini-ს მხარდაჭერით (Ollama — სურვილისამებრ, ოფლაინ რეჟიმისთვის).'
            : 'Personal Windows desktop studio for natural Georgian localization of Unreal Engine 4 & 5 games, powered by Google Gemini with optional local Ollama support.'}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-xs text-[var(--qg-text-muted)]">
          <span className="font-mono text-[var(--qg-text-secondary)] tabular-nums">Version {currentVersion}</span>
          <span aria-hidden="true">·</span>
          <span>Windows 10 / 11 (x64)</span>
          <span aria-hidden="true">·</span>
          <span>
            {edition === 'portable'
              ? 'Portable Edition'
              : edition === 'nsis'
                ? 'Installer Edition'
                : edition === 'browser'
                  ? 'Browser Preview'
                  : 'Dev Build'}
          </span>
        </div>
      </Panel>

      <Panel className="space-y-5 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[var(--qg-text)]">
              {isKa ? 'აპლიკაციის განახლებები' : 'Application Updates'}
            </h2>
            <p className="mt-1 text-xs text-[var(--qg-text-muted)]">
              {isKa
                ? `ოფიციალური წყარო: GitHub Releases (${QARTUGAME_GITHUB_REPO_SLUG}). ეს ანახლებს თავად QartuGame-ს და არა თამაშის პატჩს.`
                : `Official source: GitHub Releases (${QARTUGAME_GITHUB_REPO_SLUG}). Updates QartuGame itself, not game translation patches.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className={`h-3.5 w-3.5 ${updaterState?.checkInProgress ? 'animate-spin' : ''}`} />}
              onClick={onCheckUpdates}
              disabled={
                updaterState?.checkInProgress ||
                stage === 'downloading' ||
                stage === 'installing' ||
                stage === 'restarting'
              }
            >
              {isKa ? 'განახლებების შემოწმება' : 'Check for Updates'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<ExternalLink className="h-3.5 w-3.5" />}
              onClick={() => onOpenReleasePage?.(latestRelease?.releaseUrl || QARTUGAME_RELEASES_HTML_URL)}
            >
              {isKa ? 'რელიზები' : 'Releases'}
            </Button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3.5">
            <div className="text-[11px] text-[var(--qg-text-muted)]">
              {isKa ? 'დაყენებული ვერსია' : 'Installed Version'}
            </div>
            <div className="mt-1 font-mono text-sm font-semibold text-[var(--qg-text)] tabular-nums">
              v{currentVersion}
            </div>
          </div>
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3.5">
            <div className="text-[11px] text-[var(--qg-text-muted)]">
              {isKa ? 'ბოლო ხელმისაწვდომი' : 'Latest Available'}
            </div>
            <div className="mt-1 flex items-center gap-2 font-mono text-sm font-semibold text-[var(--qg-text)] tabular-nums">
              <span>{latestRelease ? `v${latestRelease.version}` : '—'}</span>
              {latestRelease && latestRelease.channel !== 'stable' ? (
                <StatusText tone="warning" className="font-sans text-[10px] uppercase">
                  {latestRelease.channel}
                </StatusText>
              ) : null}
            </div>
          </div>
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3.5">
            <div className="text-[11px] text-[var(--qg-text-muted)]">
              {isKa ? 'ბოლო წარმატებული შემოწმება' : 'Last Successful Check'}
            </div>
            <div className="mt-1 text-xs font-medium text-[var(--qg-text-secondary)] tabular-nums">
              {formatCheckedAt(updaterState?.lastSuccessfulCheckAt ?? (stage !== 'error' ? updaterState?.lastCheckedAt : undefined), isKa)}
            </div>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3 text-[11px]">
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3.5 py-2.5 flex items-center justify-between">
            <span className="text-[var(--qg-text-muted)]">{isKa ? 'არხი' : 'Channel'}</span>
            <span className="font-mono font-medium uppercase text-[var(--qg-text-secondary)]">{activeChannel}</span>
          </div>
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3.5 py-2.5 flex items-center justify-between">
            <span className="text-[var(--qg-text-muted)]">{isKa ? 'მეტამონაცემები (latest.yml)' : 'Metadata (latest.yml)'}</span>
            <StatusText
              tone={
                updaterState?.metadataVerified === true
                  ? 'success'
                  : updaterState?.metadataVerified === false
                    ? 'error'
                    : 'neutral'
              }
            >
              {updaterState?.metadataVerified === true
                ? updaterState.latestYmlVersion
                  ? `v${updaterState.latestYmlVersion}`
                  : isKa ? 'ვალიდური' : 'Verified'
                : updaterState?.metadataVerified === false
                  ? isKa ? 'შეცდომა' : 'Failed'
                  : '—'}
            </StatusText>
          </div>
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3.5 py-2.5 flex items-center justify-between">
            <span className="text-[var(--qg-text-muted)]">{isKa ? 'რელიზის ფაილები' : 'Required Assets'}</span>
            <StatusText
              tone={
                updaterState?.requiredAssetsAvailable === true
                  ? 'success'
                  : updaterState?.requiredAssetsAvailable === false
                    ? 'error'
                    : 'neutral'
              }
            >
              {updaterState?.requiredAssetsAvailable === true
                ? isKa ? 'ხელმისაწვდომია' : 'Available'
                : updaterState?.requiredAssetsAvailable === false
                  ? isKa ? 'აკლია' : 'Missing'
                  : '—'}
            </StatusText>
          </div>
        </div>

        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            stage === 'error'
              ? 'border-[var(--qg-error)]/35 bg-[var(--qg-error)]/8 text-[var(--qg-text)]'
              : stage === 'downloaded' || stage === 'up_to_date'
                ? 'border-[var(--qg-success)]/35 bg-[var(--qg-success)]/8 text-[var(--qg-text)]'
                : stage === 'available'
                  ? 'border-[var(--qg-accent)]/40 bg-[var(--qg-accent)]/10 text-[var(--qg-text)]'
                  : 'border-[var(--qg-border)] bg-[var(--qg-canvas)] text-[var(--qg-text-secondary)]'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            {stage === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--qg-error)]" />
            ) : stage === 'up_to_date' || stage === 'downloaded' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--qg-success)]" />
            ) : stage === 'checking' ||
              stage === 'downloading' ||
              stage === 'verifying' ||
              stage === 'installing' ||
              stage === 'restarting' ? (
              <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-[var(--qg-accent-soft)]" />
            ) : (
              <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--qg-text-muted)]" />
            )}
            <div className="min-w-0">
              <div className="font-semibold text-[var(--qg-text)]">{stageLabel}</div>
              {(isKa ? updaterState?.lastCheckMessageKa : updaterState?.lastCheckMessage) && (
                <div className="mt-0.5 text-[11px] text-[var(--qg-text-secondary)]">
                  {isKa ? updaterState?.lastCheckMessageKa : updaterState?.lastCheckMessage}
                </div>
              )}
              {stage === 'error' && updaterState?.error && (
                <div className="mt-0.5 text-[11px] text-[var(--qg-error)]">
                  {updaterState.error}
                  {updaterState.errorCode ? (
                    <span className="ml-1.5 font-mono text-[10px] opacity-80">[{updaterState.errorCode}]</span>
                  ) : null}
                  {updaterState.diagnosticDetails ? (
                    <span className="ml-1.5 font-mono text-[10px] opacity-75">· {updaterState.diagnosticDetails}</span>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {stage === 'error' && (
              <>
                {availableRelease && updaterState?.supportsAutoInstall && (
                  <Button
                    variant="primary"
                    size="xs"
                    leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                    onClick={onDownloadUpdate}
                  >
                    {isKa ? 'თავიდან ჩამოტვირთვა' : 'Retry Download'}
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="xs"
                  leftIcon={<ExternalLink className="h-3.5 w-3.5" />}
                  onClick={() => onOpenReleasePage?.(latestRelease?.releaseUrl || QARTUGAME_RELEASES_HTML_URL)}
                >
                  {isKa ? 'GitHub-ზე შემოწმება' : 'Open Releases'}
                </Button>
              </>
            )}
            {stage === 'available' && updaterState?.supportsAutoInstall && (
              <>
                <Button
                  variant="primary"
                  size="xs"
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                  disabled={Boolean(updaterState?.checkInProgress)}
                  onClick={onDownloadUpdate}
                >
                  {isKa ? 'განახლების ჩამოტვირთვა' : 'Download Update'}
                </Button>
                <Button variant="secondary" size="xs" onClick={onDeferUpdate}>
                  {isKa ? 'მოგვიანებით' : 'Update Later'}
                </Button>
              </>
            )}

            {stage === 'available' && !updaterState?.supportsAutoInstall && (
              <Button
                variant="primary"
                size="xs"
                leftIcon={<ExternalLink className="h-3.5 w-3.5" />}
                onClick={() => onOpenReleasePage?.(availableRelease?.releaseUrl || QARTUGAME_RELEASES_HTML_URL)}
              >
                {isKa ? 'GitHub-დან გადმოწერა' : 'Download from GitHub'}
              </Button>
            )}

            {stage === 'downloaded' && (
              <>
                <Button variant="secondary" size="xs" onClick={onDeferUpdate}>
                  {isKa ? 'მოგვიანებით' : 'Update Later'}
                </Button>
                <Button
                  variant="primary"
                  size="xs"
                  leftIcon={<CheckCircle2 className="h-3.5 w-3.5" />}
                  onClick={handleRestartClick}
                >
                  {confirmRestartUnsaved
                    ? isKa
                      ? 'შენახვა და გადატვირთვა'
                      : 'Save & Restart'
                    : isKa
                      ? 'გადატვირთვა და განახლება'
                      : 'Restart & Update'}
                </Button>
              </>
            )}
          </div>
        </div>

        {confirmRestartUnsaved && unsavedCount > 0 && (
          <InlineNotice tone="warning">
            {isKa
              ? `გაქვთ ${unsavedCount} შეუნახავი ცვლილება. გადატვირთვამდე QartuGame ავტომატურად შეინახავს მონაცემებს. დააწკაპუნეთ ხელახლა დასადასტურებლად.`
              : `You have ${unsavedCount} unsaved change(s). QartuGame will flush autosaves before restarting. Click again to confirm.`}
          </InlineNotice>
        )}

        {(stage === 'downloading' || stage === 'verifying') && (
          <div className="space-y-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--qg-text-secondary)]">
                {stage === 'verifying'
                  ? isKa
                    ? 'SHA-256 და PE მთლიანობის შემოწმება...'
                    : 'Checking SHA-256 checksum & executable header...'
                  : isKa
                    ? 'მიმდინარეობს ჩამოტვირთვა...'
                    : 'Downloading update package...'}
              </span>
              <span className="font-mono font-semibold text-[var(--qg-text)] tabular-nums">{percent}%</span>
            </div>
            <ProgressBar value={percent} heightClass="h-2" />
            <div className="flex items-center justify-between font-mono text-[11px] text-[var(--qg-text-muted)] tabular-nums">
              <span>
                {formatUpdateBytes(updaterState?.progress?.transferred)}
                {updaterState?.progress?.total ? ` / ${formatUpdateBytes(updaterState.progress.total)}` : ''}
              </span>
              <span>{formatUpdateSpeed(updaterState?.progress?.bytesPerSecond)}</span>
            </div>
          </div>
        )}

        <div className="grid gap-4 border-t border-[var(--qg-border)] pt-4 sm:grid-cols-2">
          <div>
            <label htmlFor="qg-update-channel" className="mb-1.5 block text-xs font-medium text-[var(--qg-text-secondary)]">
              {isKa ? 'განახლების არხი' : 'Release Channel'}
            </label>
            <Select
              id="qg-update-channel"
              value={activeChannel}
              onChange={(e) => {
                const next = e.target.value as UpdateChannel;
                if (onChangeChannel) {
                  onChangeChannel(next);
                } else if (onUpdateSettings) {
                  onUpdateSettings({ updateSettings: { ...updateSettings, channel: next, skippedVersion: undefined } });
                }
              }}
              className="w-full"
            >
              <option value="stable">{isKa ? 'Stable (რეკომენდებული)' : 'Stable (recommended)'}</option>
              <option value="beta">{isKa ? 'Beta (წინასწარი ვერსიები)' : 'Beta (pre-releases)'}</option>
              <option value="dev">{isKa ? 'Dev (დეველოპერული ბილდები)' : 'Dev (development builds)'}</option>
            </Select>
            <p className="mt-1.5 text-[11px] text-[var(--qg-text-muted)]">
              {isKa
                ? 'Stable არხი არასდროს აყენებს Dev ან Beta ვერსიას ავტომატურად.'
                : 'Stable never installs dev or beta builds unless you explicitly switch.'}
            </p>
          </div>

          <div className="space-y-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3.5 py-2.5 text-xs text-[var(--qg-text)]">
              <span>{isKa ? 'შემოწმება გაშვებისას' : 'Check automatically on startup'}</span>
              <input
                type="checkbox"
                checked={updateSettings.autoCheckOnStartup}
                onChange={(e) =>
                  onUpdateSettings?.({
                    updateSettings: { ...updateSettings, autoCheckOnStartup: e.target.checked },
                  })
                }
                className="h-4 w-4 accent-[var(--qg-accent)]"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3.5 py-2.5 text-xs text-[var(--qg-text)]">
              <span>{isKa ? 'ფონური ჩამოტვირთვა' : 'Download updates in background'}</span>
              <input
                type="checkbox"
                checked={updateSettings.autoDownload}
                onChange={(e) =>
                  onUpdateSettings?.({
                    updateSettings: { ...updateSettings, autoDownload: e.target.checked },
                  })
                }
                className="h-4 w-4 accent-[var(--qg-accent)]"
              />
            </label>
          </div>
        </div>

        {!updaterState?.supportsAutoInstall && (
          <InlineNotice tone="info">
            {edition === 'browser'
              ? isKa
                ? 'ბრაუზერის რეჟიმში განახლებების შემოწმება რეალურად უკავშირდება GitHub Releases API-ს. ავტომატური ინსტალაცია და გადატვირთვა მუშაობს Windows დესკტოპ აპლიკაციაში (Installer ან Portable).'
                : 'In browser mode, update checks query GitHub Releases directly. Automatic download, install, and restart run inside the packaged Windows desktop app (Installer or Portable).'
              : edition === 'dev'
                ? isKa
                  ? 'დეველოპმენტის რეჟიმში ავტომატური თვით-ინსტალაცია გამორთულია; შეგიძლიათ შეამოწმოთ რელიზები GitHub-იდან.'
                  : 'Automatic self-installation is disabled in dev mode, though you can still check GitHub Releases here.'
                : isKa
                  ? 'თუ Portable ვერსია გაშვებულია დესკტოპის სტანდარტული wrapper-ის გარეშე, გამოიყენეთ GitHub Releases ბმული უახლესი ფაილის ჩამოსატვირთად — თქვენი მონაცემები უცვლელი რჩება.'
                  : 'If this portable build lacks the electron-builder portable wrapper path, download the latest executable from GitHub Releases manually—your user data stays untouched.'}
          </InlineNotice>
        )}

        {latestRelease?.releaseNotes && (
          <div className="space-y-1.5 border-t border-[var(--qg-border)] pt-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--qg-text-muted)]">
              {isKa ? `ცვლილებები (v${latestRelease.version})` : `Release Notes (v${latestRelease.version})`}
            </div>
            <div className="max-h-48 overflow-y-auto rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3.5 text-xs leading-relaxed whitespace-pre-wrap text-[var(--qg-text-secondary)]">
              {latestRelease.releaseNotes}
            </div>
          </div>
        )}
      </Panel>

      <Panel className="space-y-3 p-6 text-xs text-[var(--qg-text-secondary)]">
        <h2 className="text-sm font-semibold text-[var(--qg-text)]">
          {isKa ? 'ლიცენზიები და მადლობა' : 'Licenses & Credits'}
        </h2>
        <p>
          {isKa
            ? 'QartuGame აგებულია Electron, React, TypeScript, Vite, Tailwind CSS, SQLite, Lucide Icons და Google Gemini (@google/genai) ტექნოლოგიებზე.'
            : 'Built with Electron, React, TypeScript, Vite, Tailwind CSS, SQLite, Lucide Icons, and Google Gemini (@google/genai).'}
        </p>
        <div className="grid gap-2 pt-2 text-[11px] text-[var(--qg-text-muted)] sm:grid-cols-2">
          <div>· Google Gemini (@google/genai) — Primary AI Engine</div>
          <div>· React / Vite / Tailwind CSS — MIT License</div>
          <div>· Lucide Icons — ISC License</div>
          <div>· electron-updater — MIT License</div>
          <div>· RePak — MIT / Apache-2.0 (external adapter)</div>
          <div>· Retoc — MIT (external adapter)</div>
          <div>· UnrealLocres — MIT (external adapter)</div>
          <div>· CUE4Parse — Apache-2.0 (QartuUeHelper)</div>
          <div>· UAssetAPI — MIT (QartuUeHelper)</div>
          <div>· Noto Sans / Serif Georgian — SIL OFL 1.1</div>
          <div>· Ollama — MIT (optional local fallback)</div>
        </div>
      </Panel>
    </div>
  );
}
