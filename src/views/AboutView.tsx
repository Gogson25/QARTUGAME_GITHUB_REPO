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
  QARTUGAME_GITHUB_REPO_SLUG,
  QARTUGAME_RELEASES_HTML_URL,
} from '../shared/updaterUtils';
import { QartuLogo } from '../components/QartuLogo';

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

  const currentVersion = updaterState?.currentVersion ?? '1.0.0';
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
        return isKa ? 'განახლებულია (უახლესი ვერსია)' : 'Up to date';
      case 'error':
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
      <div className="flex flex-col items-center rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] px-8 py-12 text-center">
        <QartuLogo size={72} />
        <h1 className="mt-5 font-[var(--font-display)] text-3xl font-bold tracking-tight text-white">
          QartuGame
        </h1>
        <p className="mt-3 text-base font-semibold text-[var(--qg-accent)]">
          Created by Gogson25 — Goga Otarashvili
        </p>
        <p className="mt-1.5 text-sm font-medium text-slate-200">
          Founder &amp; Developer: Gogson25 (გოგა ოთარაშვილი)
        </p>
        <p className="mt-4 max-w-lg text-xs leading-relaxed text-slate-400">
          {isKa
            ? 'პერსონალური Windows დესკტოპ სტუდია Unreal Engine 4 და 5 თამაშების ქართულად სრული, ბუნებრივი ლოკალიზაციისთვის Google Gemini-ს მხარდაჭერით (Ollama — სურვილისამებრ, ოფლაინ რეჟიმისთვის).'
            : 'Personal Windows desktop studio for natural Georgian localization of Unreal Engine 4 & 5 games, powered by Google Gemini with optional local Ollama support.'}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-xs text-slate-400">
          <span className="font-mono text-slate-300 tabular-nums">Version {currentVersion}</span>
          <span aria-hidden="true">·</span>
          <span>Windows 10 / 11 (x64)</span>
          <span aria-hidden="true">·</span>
          <span>{edition === 'portable' ? 'Portable Edition' : edition === 'nsis' ? 'Installer Edition' : edition === 'browser' ? 'Browser Preview' : 'Dev Build'}</span>
        </div>
      </div>

      {/* Automatic Application Update Center */}
      <section className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-white">
              {isKa ? 'აპლიკაციის განახლებები' : 'Application Updates'}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {isKa
                ? `ოფიციალური წყარო: GitHub Releases (${QARTUGAME_GITHUB_REPO_SLUG}). ეს ანახლებს თავად QartuGame-ს და არა თამაშის პატჩს.`
                : `Official source: GitHub Releases (${QARTUGAME_GITHUB_REPO_SLUG}). Updates QartuGame itself, not game translation patches.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onCheckUpdates}
              disabled={updaterState?.checkInProgress || stage === 'downloading' || stage === 'installing' || stage === 'restarting'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-panel)] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-white/10 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${updaterState?.checkInProgress ? 'animate-spin' : ''}`} />
              {isKa ? 'განახლებების შემოწმება' : 'Check for Updates'}
            </button>
            <button
              type="button"
              onClick={() => onOpenReleasePage?.(latestRelease?.releaseUrl || QARTUGAME_RELEASES_HTML_URL)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-white/5 hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {isKa ? 'რელიზები' : 'Releases'}
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-panel)] p-3.5">
            <div className="text-[11px] text-slate-400">
              {isKa ? 'დაყენებული ვერსია' : 'Installed Version'}
            </div>
            <div className="mt-1 font-mono text-sm font-semibold text-white tabular-nums">
              v{currentVersion}
            </div>
          </div>
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-panel)] p-3.5">
            <div className="text-[11px] text-slate-400">
              {isKa ? 'ბოლო ხელმისაწვდომი' : 'Latest Available'}
            </div>
            <div className="mt-1 font-mono text-sm font-semibold text-white tabular-nums">
              {latestRelease ? `v${latestRelease.version}` : '—'}
              {latestRelease && latestRelease.channel !== 'stable' ? (
                <span className="ml-2 text-[10px] font-sans font-medium uppercase text-amber-300">
                  {latestRelease.channel}
                </span>
              ) : null}
            </div>
          </div>
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-panel)] p-3.5">
            <div className="text-[11px] text-slate-400">
              {isKa ? 'ბოლო შემოწმება' : 'Last Check'}
            </div>
            <div className="mt-1 text-xs font-medium text-slate-200 tabular-nums">
              {formatCheckedAt(updaterState?.lastCheckedAt, isKa)}
            </div>
          </div>
        </div>

        {/* Status banner */}
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs ${
            stage === 'error'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              : stage === 'downloaded'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : stage === 'up_to_date'
                  ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-200'
                  : stage === 'available'
                    ? 'border-[var(--qg-accent)]/50 bg-[var(--qg-accent)]/10 text-white'
                    : 'border-[var(--qg-border)] bg-[var(--qg-panel)] text-slate-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {stage === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            ) : stage === 'up_to_date' || stage === 'downloaded' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : stage === 'checking' || stage === 'downloading' || stage === 'verifying' || stage === 'installing' || stage === 'restarting' ? (
              <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-[var(--qg-accent)]" />
            ) : (
              <ShieldCheck className="h-4 w-4 shrink-0 text-slate-400" />
            )}
            <div>
              <div className="font-semibold">{stageLabel}</div>
              {(isKa ? updaterState?.lastCheckMessageKa : updaterState?.lastCheckMessage) && (
                <div className="mt-0.5 text-[11px] opacity-85">
                  {isKa ? updaterState?.lastCheckMessageKa : updaterState?.lastCheckMessage}
                </div>
              )}
              {stage === 'error' && updaterState?.error && (
                <div className="mt-0.5 text-[11px] opacity-90">{updaterState.error}</div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {stage === 'available' && updaterState?.supportsAutoInstall && (
              <>
                <button
                  type="button"
                  onClick={onDownloadUpdate}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--qg-accent)] px-3.5 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                >
                  <Download className="h-3.5 w-3.5" />
                  {isKa ? 'განახლების ჩამოტვირთვა' : 'Download Update'}
                </button>
                <button
                  type="button"
                  onClick={onDeferUpdate}
                  className="rounded-lg border border-[var(--qg-border)] px-3 py-1.5 text-xs text-slate-200 transition-colors hover:bg-white/5"
                >
                  {isKa ? 'მოგვიანებით' : 'Update Later'}
                </button>
              </>
            )}

            {stage === 'available' && !updaterState?.supportsAutoInstall && (
              <button
                type="button"
                onClick={() => onOpenReleasePage?.(availableRelease?.releaseUrl || QARTUGAME_RELEASES_HTML_URL)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--qg-accent)] px-3.5 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {isKa ? 'GitHub-დან გადმოწერა' : 'Download from GitHub'}
              </button>
            )}

            {stage === 'downloaded' && (
              <>
                <button
                  type="button"
                  onClick={onDeferUpdate}
                  className="rounded-lg border border-[var(--qg-border)] px-3 py-1.5 text-xs text-slate-200 transition-colors hover:bg-white/5"
                >
                  {isKa ? 'მოგვიანებით' : 'Update Later'}
                </button>
                <button
                  type="button"
                  onClick={handleRestartClick}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {confirmRestartUnsaved
                    ? isKa ? 'შენახვა და გადატვირთვა' : 'Save & Restart'
                    : isKa ? 'გადატვირთვა და განახლება' : 'Restart & Update'}
                </button>
              </>
            )}
          </div>
        </div>

        {confirmRestartUnsaved && unsavedCount > 0 && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              {isKa
                ? `გაქვთ ${unsavedCount} შეუნახავი ცვლილება. გადატვირთვამდე QartuGame ავტომატურად შეინახავს მონაცემებს. დააწკაპუნეთ ხელახლა დასადასტურებლად.`
                : `You have ${unsavedCount} unsaved change(s). QartuGame will flush autosaves before restarting. Click again to confirm.`}
            </span>
          </div>
        )}

        {(stage === 'downloading' || stage === 'verifying') && (
          <div className="space-y-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-panel)] p-4">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">
                {stage === 'verifying'
                  ? isKa ? 'SHA-256 და PE მთლიანობის შემოწმება...' : 'Checking SHA-256 checksum & executable header...'
                  : isKa ? 'მიმდინარეობს ჩამოტვირთვა...' : 'Downloading update package...'}
              </span>
              <span className="font-mono font-semibold text-white tabular-nums">{percent}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-[var(--qg-accent)] transition-all duration-150"
                style={{ width: `${percent}%` }}
              />
            </div>
            <div className="flex items-center justify-between font-mono text-[11px] text-slate-400 tabular-nums">
              <span>
                {formatUpdateBytes(updaterState?.progress?.transferred)}
                {updaterState?.progress?.total ? ` / ${formatUpdateBytes(updaterState.progress.total)}` : ''}
              </span>
              <span>{formatUpdateSpeed(updaterState?.progress?.bytesPerSecond)}</span>
            </div>
          </div>
        )}

        {/* Channel & Auto-update Preferences */}
        <div className="grid gap-4 border-t border-[var(--qg-border)] pt-4 sm:grid-cols-2">
          <div>
            <label htmlFor="qg-update-channel" className="block text-xs font-medium text-slate-300">
              {isKa ? 'განახლების არხი' : 'Release Channel'}
            </label>
            <select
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
              className="mt-1.5 w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-panel)] px-3 py-2 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
            >
              <option value="stable">{isKa ? 'Stable (რეკომენდებული)' : 'Stable (recommended)'}</option>
              <option value="beta">{isKa ? 'Beta (წინასწარი ვერსიები)' : 'Beta (pre-releases)'}</option>
              <option value="dev">{isKa ? 'Dev (დეველოპერული ბილდები)' : 'Dev (development builds)'}</option>
            </select>
            <p className="mt-1 text-[11px] text-slate-500">
              {isKa
                ? 'Stable არხი არასდროს აყენებს Dev ან Beta ვერსიას ავტომატურად.'
                : 'Stable never installs dev or beta builds unless you explicitly switch.'}
            </p>
          </div>

          <div className="space-y-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-panel)] px-3 py-2 text-xs text-slate-200">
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
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-panel)] px-3 py-2 text-xs text-slate-200">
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

        {/* Portable / Browser honest explanation */}
        {!updaterState?.supportsAutoInstall && (
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-panel)]/70 px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-400">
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
          </div>
        )}

        {latestRelease?.releaseNotes && (
          <div className="space-y-1.5 border-t border-[var(--qg-border)] pt-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              {isKa ? `ცვლილებები (v${latestRelease.version})` : `Release Notes (v${latestRelease.version})`}
            </div>
            <div className="max-h-48 overflow-y-auto rounded-lg border border-[var(--qg-border)] bg-[var(--qg-panel)] p-3.5 text-xs leading-relaxed whitespace-pre-wrap text-slate-300">
              {latestRelease.releaseNotes}
            </div>
          </div>
        )}
      </section>

      <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-6 space-y-3 text-xs text-slate-300">
        <h2 className="text-sm font-semibold text-white">
          {isKa ? 'ლიცენზიები და მადლობა' : 'Licenses & Credits'}
        </h2>
        <p>
          {isKa
            ? 'QartuGame აგებულია Electron, React, TypeScript, Vite, Tailwind CSS, SQLite, Lucide Icons და Google Gemini (@google/genai) ტექნოლოგიებზე.'
            : 'Built with Electron, React, TypeScript, Vite, Tailwind CSS, SQLite, Lucide Icons, and Google Gemini (@google/genai).'}
        </p>
        <div className="grid gap-2 pt-2 text-[11px] text-slate-400 sm:grid-cols-2">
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
      </div>
    </div>
  );
}
