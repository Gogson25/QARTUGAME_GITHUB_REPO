import { useEffect, useState } from 'react';
import {
  Archive,
  ArrowRight,
  CheckCircle2,
  Database,
  Download,
  FolderOpen,
  FolderPlus,
  Hammer,
  History,
  Image as ImageIcon,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Zap,
} from 'lucide-react';
import type {
  DiagnosticReportSummary,
  GameProject,
  InterfaceLang,
  NavSection,
  ProjectBackupRecord,
  RecoveryPoint,
  TranslationMemoryEntry,
} from '../shared/types';
import { PROJECT_STATUS_LABELS, t } from '../shared/i18n';
import { CoverImage } from '../components/CoverImage';
import { MountainArt } from '../components/MountainArt';
import { ArtworkPickerModal } from '../components/ArtworkPickerModal';
import { buildNotReadyRelease, type WindowsReleaseInfo } from '../shared/releaseConfig';

interface DashboardViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  projects: GameProject[];
  activeProjectId: string;
  tmEntries?: TranslationMemoryEntry[];
  geminiModelId?: string;
  backups?: ProjectBackupRecord[];
  recoveryPoints?: RecoveryPoint[];
  diagnosticReport?: DiagnosticReportSummary | null;
  onSelectProject: (id: string) => void;
  onUpdateProjectCover: (projectId: string, coverUrl: string, steamAppId?: string) => void;
  onNavigate: (section: NavSection) => void;
  onOpenWizard: () => void;
  onOpenTestBuild?: () => void;
  onRunDiagnostics?: () => void;
}

function formatMb(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  return `(${(bytes / (1024 * 1024)).toFixed(0)} MB)`;
}

export function DashboardView({
  lang,
  isDesktop,
  projects,
  activeProjectId,
  tmEntries = [],
  geminiModelId,
  backups = [],
  recoveryPoints = [],
  diagnosticReport = null,
  onSelectProject,
  onUpdateProjectCover,
  onNavigate,
  onOpenWizard,
  onOpenTestBuild,
  onRunDiagnostics,
}: DashboardViewProps) {
  const isKa = lang === 'ka';
  const [release, setRelease] = useState<WindowsReleaseInfo | null>(null);
  const [coverPickerProject, setCoverPickerProject] = useState<GameProject | null>(null);

  useEffect(() => {
    if (isDesktop) return;
    let active = true;
    fetch('/api/release/latest')
      .then((res) => res.json() as Promise<WindowsReleaseInfo>)
      .then((data) => {
        if (active) setRelease(data);
      })
      .catch(() => {
        if (active) setRelease(buildNotReadyRelease('network_error'));
      });
    return () => {
      active = false;
    };
  }, [isDesktop]);

  const totalStrings = projects.reduce((sum, p) => sum + p.stats.totalStrings, 0);
  const translatedStrings = projects.reduce((sum, p) => sum + p.stats.translatedStrings, 0);
  const totalErrors = projects.reduce((sum, p) => sum + p.stats.errorStrings, 0);
  const fontsNeedingFix = projects.reduce(
    (sum, p) => sum + Math.max(0, p.stats.totalFonts - p.stats.replacedFonts),
    0,
  );
  const approvedTmCount = tmEntries.filter((r) => r.approvalStatus === 'approved' || r.approved).length;
  const overallPct = totalStrings > 0 ? Math.round((translatedStrings / totalStrings) * 100) : 0;

  return (
    <div className="qg-fade-in mx-auto max-w-[1320px] space-y-7 p-6 lg:p-8">
      {/* Hero Section */}
      <section className="relative overflow-hidden rounded-2xl border border-[var(--qg-border)] bg-[var(--qg-surface)] shadow-[0_24px_64px_-24px_rgba(6,6,14,0.85)]">
        <MountainArt
          variant="banner"
          className="absolute inset-0 h-full w-full opacity-70"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#101119]/92 via-[#151522]/78 to-[#191A27]/35" />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#191A27]/85 via-transparent to-transparent" />

        <div className="relative flex flex-col gap-6 px-8 py-11 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-3.5">
            <div className="inline-flex items-center gap-2 rounded-lg border border-[var(--qg-accent)]/25 bg-[var(--qg-accent)]/10 px-2.5 py-1 text-[11px] font-medium text-[var(--qg-accent-soft)]">
              <Zap className="h-3 w-3 text-[var(--qg-accent)]" />
              <span>
                {isDesktop
                  ? isKa ? 'QartuGame · Windows დესკტოპ სტუდია' : 'QartuGame · Windows Desktop Studio'
                  : isKa ? 'QartuGame · ლოკალური ვებ სტუდია' : 'QartuGame · Local Web Studio'}
              </span>
              {geminiModelId && (
                <>
                  <span className="text-[var(--qg-accent)]/40">·</span>
                  <span className="font-mono text-[10px] text-slate-200">{geminiModelId}</span>
                </>
              )}
            </div>

            <h1 className="text-balance font-[var(--font-display)] text-3xl font-bold tracking-tight text-white sm:text-[38px] leading-[1.12]">
              {t('heroTitle', lang)}
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-slate-300/95">
              {t('heroSubtitle', lang)}
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              {!isDesktop && (
                release?.available && release.setupUrl ? (
                  <>
                    <a
                      href={release.setupUrl}
                      rel="noopener noreferrer"
                      className="qg-btn-primary inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm whitespace-nowrap shrink-0"
                    >
                      <Download className="h-4 w-4" />
                      <span>
                        {isKa ? 'ჩამოტვირთე QartuGame Windows-ისთვის' : 'Download QartuGame for Windows'}{' '}
                        {formatMb(release.setupSizeBytes)}
                      </span>
                    </a>
                    {release.portableUrl && (
                      <a
                        href={release.portableUrl}
                        rel="noopener noreferrer"
                        className="qg-btn-ghost inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-xs font-medium whitespace-nowrap shrink-0"
                      >
                        <Download className="h-3.5 w-3.5 text-[var(--qg-accent)]" />
                        <span>
                          QartuGame-Portable.exe {formatMb(release.portableSizeBytes)}
                        </span>
                      </a>
                    )}
                  </>
                ) : (
                  <button
                    disabled
                    className="qg-btn-ghost inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-xs font-medium opacity-70 whitespace-nowrap shrink-0"
                  >
                    <Download className="h-4 w-4 text-slate-400" />
                    <span>
                      {isKa ? 'Windows ინსტალერი ჯერ მზად არ არის.' : 'Windows installer is not ready yet.'}
                    </span>
                  </button>
                )
              )}

              <button
                onClick={onOpenWizard}
                className={`inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm whitespace-nowrap shrink-0 ${
                  isDesktop || !release?.available ? 'qg-btn-primary' : 'qg-btn-ghost font-medium'
                }`}
              >
                <FolderPlus className="h-4 w-4" />
                <span>{t('addGame', lang)}</span>
              </button>

              <button
                onClick={() => onNavigate('tm')}
                className="qg-btn-ghost inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium whitespace-nowrap shrink-0"
              >
                <Database className="h-4 w-4 text-[var(--qg-accent)]" />
                <span>{isKa ? 'თარგმანის მეხსიერება' : 'Translation Memory'}</span>
              </button>

              <button
                onClick={() => onNavigate('setup')}
                className="qg-btn-ghost inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-4 w-4 text-[var(--qg-accent)]" />
                <span>{isKa ? 'ინსტალაციის ცენტრი' : 'Setup Center'}</span>
              </button>

              {projects.length > 0 && (
                <>
                  <button
                    onClick={() => onNavigate('translation')}
                    className="qg-btn-ghost inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium whitespace-nowrap shrink-0"
                  >
                    <span>{isKa ? 'თარგმანის გახსნა' : 'Open Translation'}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  {onOpenTestBuild && (
                    <button
                      onClick={onOpenTestBuild}
                      className="qg-btn-ghost inline-flex items-center gap-2 rounded-lg border-[var(--qg-accent)]/40 px-4 py-2.5 text-sm font-medium text-[var(--qg-accent-soft)] whitespace-nowrap shrink-0"
                    >
                      <Hammer className="h-4 w-4" />
                      <span>{t('createTestBuild', lang)}</span>
                    </button>
                  )}
                </>
              )}
              {onRunDiagnostics && (
                <button
                  onClick={onRunDiagnostics}
                  className="qg-btn-ghost inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium whitespace-nowrap shrink-0"
                >
                  <Stethoscope className="h-4 w-4 text-[var(--qg-accent)]" />
                  <span>{isKa ? 'სისტემის დიაგნოსტიკა' : 'Run Diagnostics'}</span>
                </button>
              )}
            </div>

            {!isDesktop && release && !release.available && (
              <p className="text-[11px] text-slate-400">
                {isKa
                  ? 'როგორც კი Windows ბილდი გამოქვეყნდება, „Download QartuGame for Windows“ ავტომატურად გააქტიურდება.'
                  : 'Once the real Windows GitHub Release is published, this button will automatically download QartuGame-Setup.exe.'}
              </p>
            )}
          </div>

          <div className="flex flex-col items-start gap-2 rounded-xl border border-[var(--qg-border)]/80 bg-[var(--qg-canvas)]/75 px-4 py-3 text-xs text-slate-300 backdrop-blur-md lg:items-end">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>{t('zeroCostLocal', lang)}</span>
            </div>
            {totalStrings > 0 && (
              <div className="flex items-center gap-2.5 text-[11px] text-slate-400">
                <span>{isKa ? 'საერთო პროგრესი' : 'Overall progress'}</span>
                <span className="font-mono font-semibold tabular-nums text-[var(--qg-accent-soft)]">{overallPct}%</span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Live Stats Strip */}
      <section className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
        <div className="qg-card rounded-xl p-4.5">
          <div className="text-[11px] font-medium text-slate-400">{isKa ? 'პროექტები' : 'Projects'}</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-white">{projects.length}</div>
        </div>

        <div className="qg-card rounded-xl p-4.5">
          <div className="text-[11px] font-medium text-slate-400">{isKa ? 'ნათარგმნი სტრიქონები' : 'Translated Strings'}</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[var(--qg-accent)]">
            {translatedStrings}
            <span className="ml-1 text-xs font-normal text-slate-500">/ {totalStrings}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('tm')}
          className="qg-card-interactive rounded-xl p-4.5 text-left"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
            <span>{isKa ? 'TM ჩანაწერები' : 'TM Records'}</span>
            <Database className="h-3.5 w-3.5 text-[var(--qg-accent)]" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[var(--qg-accent-soft)]">
            {tmEntries.length}
            <span className="ml-1.5 text-[11px] font-normal text-emerald-400">
              {approvedTmCount} {isKa ? 'დამტ.' : 'appr.'}
            </span>
          </div>
        </button>

        <div className="qg-card rounded-xl p-4.5">
          <div className="text-[11px] font-medium text-slate-400">{isKa ? 'ცვლადების შეცდომები' : 'Token Errors'}</div>
          <div className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${totalErrors > 0 ? 'text-red-400' : 'text-emerald-400'}`}>
            {totalErrors}
          </div>
        </div>

        <div className="qg-card rounded-xl p-4.5 col-span-2 sm:col-span-1">
          <div className="text-[11px] font-medium text-slate-400">{isKa ? 'ჩასანაცვლებელი ფონტები' : 'Fonts Needing Fix'}</div>
          <div className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${fontsNeedingFix > 0 ? 'text-amber-400' : 'text-slate-200'}`}>
            {fontsNeedingFix}
          </div>
        </div>
      </section>

      {/* Crash Recovery Alert + System Reliability Strip */}
      {recoveryPoints.length > 0 && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
          <div className="flex items-center gap-2.5">
            <History className="h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <span className="font-semibold">
                {isKa ? 'ხელმისაწვდომია ავარიული აღდგენის წერტილი:' : 'Session Recovery Snapshot Available:'}
              </span>{' '}
              <span className="text-amber-200/90">
                {recoveryPoints[0].projectName} · {recoveryPoints[0].translatedCount}/{recoveryPoints[0].totalEntries}{' '}
                {isKa ? 'სტრიქონი' : 'strings'} ({new Date(recoveryPoints[0].createdAt).toLocaleTimeString()})
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('backups')}
            className="rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30"
          >
            {isKa ? 'აღდგენის ცენტრის გახსნა →' : 'Open Recovery Center →'}
          </button>
        </section>
      )}

      <section className="grid gap-3.5 md:grid-cols-2">
        <button
          type="button"
          onClick={() => onNavigate('backups')}
          className="qg-card-interactive flex items-center justify-between gap-3 rounded-xl p-4 text-left"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--qg-accent)]/25 bg-[var(--qg-accent)]/10">
              <Archive className="h-5 w-5 text-[var(--qg-accent)]" />
            </div>
            <div>
              <div className="text-xs font-semibold text-white">
                {isKa ? 'სარეზერვო ასლები და აღდგენა' : 'Project Backups & Recovery'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {isKa
                  ? `${backups.length} დადასტურებული ასლი · ${recoveryPoints.length} აღდგენის წერტილი`
                  : `${backups.length} verified backup(s) · ${recoveryPoints.length} recovery point(s)`}
              </div>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-slate-400" />
        </button>

        <button
          type="button"
          onClick={() => (onRunDiagnostics ? onRunDiagnostics() : onNavigate('diagnostics'))}
          className="qg-card-interactive flex items-center justify-between gap-3 rounded-xl p-4 text-left"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/10">
              <Stethoscope className="h-5 w-5 text-emerald-400" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <span>{isKa ? 'ერთ-კლიკიანი დიაგნოსტიკა' : 'One-Click System Diagnostics'}</span>
                {diagnosticReport && (
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-400">
                    <CheckCircle2 className="h-3 w-3" />
                    {diagnosticReport.passedCount}/{diagnosticReport.totalChecks}
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {diagnosticReport
                  ? isKa
                    ? `${diagnosticReport.passedCount} გავლილი · ${diagnosticReport.warningCount} გაფრთხილება · ${diagnosticReport.failedCount} შეცდომა`
                    : `${diagnosticReport.passedCount} passed · ${diagnosticReport.warningCount} warning · ${diagnosticReport.failedCount} failed`
                  : isKa
                    ? 'ბაზის, დისკის, ხელსაწყოების, ფონტების და AI-ს შემოწმება'
                    : 'Inspect DB, disk permissions, tools, fonts, and Gemini readiness'}
              </div>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-slate-400" />
        </button>
      </section>

      {/* Projects or Clean Empty State */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold tracking-tight text-white">
            {isKa ? 'ჩემი პროექტები' : 'Project Library'}
          </h2>
          {projects.length > 0 && (
            <button
              onClick={() => onNavigate('games')}
              className="text-xs font-medium text-[var(--qg-accent)] hover:text-[var(--qg-accent-soft)] hover:underline whitespace-nowrap shrink-0"
            >
              {isKa ? 'ყველას ნახვა' : 'View all'}
            </button>
          )}
        </div>

        {projects.length === 0 ? (
          <div className="qg-card flex flex-col items-center justify-center rounded-2xl border-dashed border-[var(--qg-border)] px-6 py-16 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--qg-accent)]/25 bg-[var(--qg-accent)]/10">
              <FolderOpen className="h-7 w-7 text-[var(--qg-accent)]" />
            </div>
            <h3 className="text-base font-semibold text-white">{t('emptyLibraryTitle', lang)}</h3>
            <p className="mt-2 max-w-md text-xs leading-relaxed text-slate-400">
              {t('emptyLibrarySubtitle', lang)}
            </p>
            <button
              onClick={onOpenWizard}
              className="qg-btn-primary mt-6 inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-xs"
            >
              <FolderPlus className="h-4 w-4" />
              <span>{t('addGame', lang)}</span>
            </button>
          </div>
        ) : (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {projects.map((project) => {
              const pct =
                project.stats.totalStrings > 0
                  ? Math.round((project.stats.translatedStrings / project.stats.totalStrings) * 100)
                  : 0;
              const isActive = project.id === activeProjectId;
              return (
                <div
                  key={project.id}
                  onClick={() => {
                    onSelectProject(project.id);
                    onNavigate('translation');
                  }}
                  className={`qg-card-interactive group flex cursor-pointer flex-col overflow-hidden rounded-2xl ${
                    isActive ? 'ring-1 ring-[var(--qg-accent)]/55 border-[var(--qg-accent)]/55' : ''
                  }`}
                >
                  <div className="relative h-44 w-full overflow-hidden bg-[var(--qg-canvas)]">
                    <CoverImage
                      src={project.coverUrl}
                      alt={`${project.name} cover`}
                      title={project.name}
                      className="h-full w-full transition-transform duration-500 ease-out group-hover:scale-[1.05]"
                    />
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[var(--qg-rail)] via-[var(--qg-rail)]/20 to-transparent" />
                    <button
                      type="button"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setCoverPickerProject(project);
                      }}
                      title={isKa ? 'ოფიციალური ქავერის შეცვლა / ძებნა' : 'Fetch / Change Official Cover'}
                      className="absolute right-2.5 top-2.5 flex items-center gap-1 rounded-lg border border-[var(--qg-border)]/90 bg-[var(--qg-canvas)]/85 px-2.5 py-1 text-[10px] font-medium text-slate-200 backdrop-blur-md transition-colors hover:border-[var(--qg-accent)] hover:text-[var(--qg-accent)]"
                    >
                      <ImageIcon className="h-3 w-3" />
                      <span>{isKa ? 'ქავერი' : 'Cover'}</span>
                    </button>
                    {isActive && (
                      <div className="absolute left-2.5 top-2.5 rounded-md border border-[var(--qg-accent)]/40 bg-[var(--qg-canvas)]/85 px-2 py-0.5 text-[10px] font-semibold text-[var(--qg-accent-soft)] backdrop-blur-md">
                        {isKa ? 'აქტიური' : 'Active'}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-5">
                    <div>
                      <div className="flex items-center gap-2 text-[11px] text-slate-400">
                        <span className="font-mono font-medium text-[var(--qg-accent)]">
                          {project.engine} {project.engineVersion}
                        </span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span>
                          {project.sourceLanguage.toUpperCase()} → {project.targetLanguage.toUpperCase()}
                        </span>
                      </div>
                      <h3 className="mt-1.5 text-base font-semibold text-white group-hover:text-[var(--qg-accent-soft)] transition-colors">
                        {project.name}
                      </h3>
                      <p className="mt-1 text-xs text-slate-400">
                        {PROJECT_STATUS_LABELS[project.status][lang]}
                        {project.antiCheatDetected && ` · ${project.antiCheatName}`}
                        {project.encryptionDetected && !project.aesKeyConfigured
                          ? isKa ? ' · დაშიფრულია (AES)' : ' · Encrypted (AES)'
                          : ''}
                      </p>
                    </div>

                    <div className="mt-5 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">{isKa ? 'პროგრესი' : 'Progress'}</span>
                        <span className="font-mono tabular-nums text-slate-200">
                          {pct}% · {project.stats.translatedStrings}/{project.stats.totalStrings}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--qg-elevated)]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[var(--qg-accent)] to-[var(--qg-accent-hover)] transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ArtworkPickerModal
        open={Boolean(coverPickerProject)}
        lang={lang}
        isDesktop={isDesktop}
        project={coverPickerProject}
        onClose={() => setCoverPickerProject(null)}
        onApplyCover={onUpdateProjectCover}
      />
    </div>
  );
}
