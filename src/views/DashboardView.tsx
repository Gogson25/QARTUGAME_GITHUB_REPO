import { useEffect, useMemo, useState } from 'react';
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
  Languages,
  PackageCheck,
  ShieldAlert,
  Stethoscope,
  Type,
} from 'lucide-react';
import type {
  BuildHistoryEntry,
  DiagnosticReportSummary,
  GameProject,
  InterfaceLang,
  NavSection,
  ProjectBackupRecord,
  RecoveryPoint,
  ThemeSettings,
  TranslationMemoryEntry,
} from '../shared/types';
import { PROJECT_STATUS_LABELS, t } from '../shared/i18n';
import { CoverImage } from '../components/CoverImage';
import { ArtworkPickerModal } from '../components/ArtworkPickerModal';
import { ThemeHeroBanner } from '../components/themes/ThemeEnvironment';
import { buildNotReadyRelease, type WindowsReleaseInfo } from '../shared/releaseConfig';
import { Button, EmptyState, InlineNotice, Panel, ProgressBar } from '../components/ui/Primitives';

interface DashboardViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  projects: GameProject[];
  activeProjectId: string;
  theme?: ThemeSettings;
  tmEntries?: TranslationMemoryEntry[];
  geminiModelId?: string;
  backups?: ProjectBackupRecord[];
  builds?: BuildHistoryEntry[];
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
  theme,
  tmEntries = [],
  geminiModelId,
  backups = [],
  builds = [],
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

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;
  const totalStrings = projects.reduce((sum, p) => sum + p.stats.totalStrings, 0);
  const translatedStrings = projects.reduce((sum, p) => sum + p.stats.translatedStrings, 0);
  const totalErrors = projects.reduce((sum, p) => sum + p.stats.errorStrings, 0);
  const totalFonts = projects.reduce((sum, p) => sum + p.stats.totalFonts, 0);
  const replacedFonts = projects.reduce((sum, p) => sum + p.stats.replacedFonts, 0);
  const fontsNeedingFix = Math.max(0, totalFonts - replacedFonts);
  const approvedTmCount = tmEntries.filter((r) => r.approvalStatus === 'approved' || r.approved).length;
  const overallPct = totalStrings > 0 ? Math.round((translatedStrings / totalStrings) * 100) : 0;

  const recentActivity = useMemo(() => {
    const items: Array<{
      id: string;
      timestamp: string;
      kind: 'build' | 'backup' | 'recovery' | 'diagnostics';
      title: string;
      detail: string;
      nav: NavSection;
    }> = [];

    for (const b of builds.slice(0, 4)) {
      items.push({
        id: `build_${b.id}`,
        timestamp: b.builtAt,
        kind: 'build',
        title: isKa ? `ბილდი ${b.version}` : `Build ${b.version}`,
        detail: `${b.outputFormat.toUpperCase()} · ${b.textCoveragePct}% · ${b.status}`,
        nav: 'build',
      });
    }
    for (const bk of backups.slice(0, 3)) {
      items.push({
        id: `bk_${bk.id}`,
        timestamp: bk.createdAt,
        kind: 'backup',
        title: isKa ? `ასლი: ${bk.projectName}` : `Backup: ${bk.projectName}`,
        detail: `${bk.translatedCount}/${bk.entryCount} · ${bk.trigger}`,
        nav: 'backups',
      });
    }
    for (const rp of recoveryPoints.slice(0, 2)) {
      items.push({
        id: `rp_${rp.id}`,
        timestamp: rp.createdAt,
        kind: 'recovery',
        title: isKa ? `აღდგენის წერტილი` : `Recovery Snapshot`,
        detail: `${rp.projectName} · ${rp.translatedCount}/${rp.totalEntries}`,
        nav: 'backups',
      });
    }
    if (diagnosticReport) {
      items.push({
        id: `diag_${diagnosticReport.generatedAt}`,
        timestamp: diagnosticReport.generatedAt,
        kind: 'diagnostics',
        title: isKa ? 'სისტემის დიაგნოსტიკა' : 'System Diagnostics',
        detail: `${diagnosticReport.passedCount}/${diagnosticReport.totalChecks} ${isKa ? 'გავლილი' : 'passed'}`,
        nav: 'diagnostics',
      });
    }

    return items
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 6);
  }, [builds, backups, recoveryPoints, diagnosticReport, isKa]);

  const activePct =
    activeProject && activeProject.stats.totalStrings > 0
      ? Math.round((activeProject.stats.translatedStrings / activeProject.stats.totalStrings) * 100)
      : 0;

  return (
    <div className="qg-fade-in mx-auto max-w-[1440px] space-y-5 p-4 lg:px-6 lg:py-5">
      {/* Control Center Header + Active Workspace Strip */}
      <div className="grid gap-4 lg:grid-cols-[1.55fr_1fr] lg:items-stretch">
        <Panel className="relative flex flex-col justify-between overflow-hidden p-5">
          <ThemeHeroBanner theme={theme} />
          <div className="relative z-10 flex flex-1 flex-col justify-between">
          {activeProject ? (
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
              <div className="flex min-w-0 items-start gap-4">
                <div className="relative h-24 w-18 shrink-0 overflow-hidden rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
                  <CoverImage
                    src={activeProject.coverUrl}
                    alt={activeProject.name}
                    title={activeProject.name}
                    className="h-full w-full"
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--qg-text-muted)]">
                    <span className="font-mono font-medium text-[var(--qg-accent-soft)]">
                      {activeProject.engine} {activeProject.engineVersion}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {activeProject.sourceLanguage.toUpperCase()} → {activeProject.targetLanguage.toUpperCase()}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{PROJECT_STATUS_LABELS[activeProject.status][lang]}</span>
                  </div>
                  <h1 className="font-[var(--font-display)] text-xl font-bold tracking-tight text-[var(--qg-text)]">
                    {activeProject.name}
                  </h1>
                  <p className="truncate font-mono text-[11px] text-[var(--qg-text-muted)]">
                    {activeProject.gameDir}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Languages className="h-3.5 w-3.5" />}
                  rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
                  onClick={() => onNavigate('translation')}
                >
                  {isKa ? 'თარგმნის გაგრძელება' : 'Resume Translation'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onNavigate('overview')}
                >
                  {isKa ? 'მიმოხილვა' : 'Overview'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="text-xs font-medium text-[var(--qg-accent-soft)]">
                {isDesktop
                  ? isKa
                    ? 'QartuGame · Windows ლოკალიზაციის სტუდია'
                    : 'QartuGame · Windows Localization Workstation'
                  : isKa
                    ? 'QartuGame · ლოკალური ვებ-სამუშაო სივრცე'
                    : 'QartuGame · Local Localization Workstation'}
              </div>
              <h1 className="font-[var(--font-display)] text-2xl font-bold tracking-tight text-[var(--qg-text)]">
                {t('heroTitle', lang)}
              </h1>
              <p className="max-w-xl text-xs leading-relaxed text-[var(--qg-text-secondary)]">
                {t('heroSubtitle', lang)}
              </p>
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <Button variant="primary" leftIcon={<FolderPlus className="h-4 w-4" />} onClick={onOpenWizard}>
                  {t('addGame', lang)}
                </Button>
                {!isDesktop && release?.available && release.setupUrl && (
                  <a
                    href={release.setupUrl}
                    rel="noopener noreferrer"
                    className="inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--qg-border-strong)] bg-[var(--qg-elevated)] px-4 text-xs font-medium text-[var(--qg-text)] transition-colors hover:bg-[var(--qg-hover)] whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>
                      {isKa ? 'Windows ვერსია' : 'Windows App'} {formatMb(release.setupSizeBytes)}
                    </span>
                  </a>
                )}
              </div>
            </div>
          )}

          {activeProject && (
            <div className="mt-5 space-y-2 border-t border-[var(--qg-border)] pt-4">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--qg-text-secondary)]">
                  {isKa ? 'აქტიური პროექტის პროგრესი' : 'Active Project Completion'}
                </span>
                <span className="font-mono tabular-nums font-semibold text-[var(--qg-text)]">
                  {activePct}% · {activeProject.stats.translatedStrings.toLocaleString()}/
                  {activeProject.stats.totalStrings.toLocaleString()}
                </span>
              </div>
              <ProgressBar
                value={activePct}
                tone={activeProject.stats.errorStrings > 0 ? 'warning' : 'accent'}
              />
            </div>
          )}
          </div>
        </Panel>

        {/* Quick Actions Panel */}
        <Panel className="flex flex-col justify-between p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-[var(--qg-text)]">
              {isKa ? 'სწრაფი მოქმედებები' : 'Workstation Actions'}
            </h2>
            {geminiModelId && (
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="font-mono text-[11px] text-[var(--qg-text-muted)] hover:text-[var(--qg-accent-soft)]"
              >
                {geminiModelId}
              </button>
            )}
          </div>

          <div className="my-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onOpenWizard}
              className="flex items-center gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-left text-xs font-medium text-[var(--qg-text)] transition-colors hover:border-[var(--qg-accent)]/45"
            >
              <FolderPlus className="h-3.5 w-3.5 shrink-0 text-[var(--qg-accent-soft)]" />
              <span className="truncate">{t('addGame', lang)}</span>
            </button>
            <button
              type="button"
              onClick={() => (activeProject && onOpenTestBuild ? onOpenTestBuild() : onNavigate('build'))}
              className="flex items-center gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-left text-xs font-medium text-[var(--qg-text)] transition-colors hover:border-[var(--qg-accent)]/45"
            >
              <Hammer className="h-3.5 w-3.5 shrink-0 text-[var(--qg-accent-soft)]" />
              <span className="truncate">{t('createTestBuild', lang)}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('tm')}
              className="flex items-center gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-left text-xs font-medium text-[var(--qg-text)] transition-colors hover:border-[var(--qg-accent)]/45"
            >
              <Database className="h-3.5 w-3.5 shrink-0 text-[var(--qg-accent-soft)]" />
              <span className="truncate">{isKa ? 'მეხსიერება (TM)' : 'Memory (TM)'}</span>
            </button>
            <button
              type="button"
              onClick={() => (onRunDiagnostics ? onRunDiagnostics() : onNavigate('diagnostics'))}
              className="flex items-center gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-left text-xs font-medium text-[var(--qg-text)] transition-colors hover:border-[var(--qg-accent)]/45"
            >
              <Stethoscope className="h-3.5 w-3.5 shrink-0 text-[var(--qg-success)]" />
              <span className="truncate">{isKa ? 'დიაგნოსტიკა' : 'Diagnostics'}</span>
            </button>
          </div>

          <div className="flex items-center justify-between border-t border-[var(--qg-border)] pt-3 text-[11px] text-[var(--qg-text-muted)]">
            <span>{isKa ? 'ყველა მონაცემი ინახება ლოკალურად' : 'All projects stored strictly locally'}</span>
            <button
              type="button"
              onClick={() => onNavigate('backups')}
              className="font-medium text-[var(--qg-text-secondary)] hover:text-[var(--qg-text)]"
            >
              {isKa ? `${backups.length} ასლი` : `${backups.length} backups`}
            </button>
          </div>
        </Panel>
      </div>

      {/* 4-Column Progress Visualizations */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <Panel className="p-4 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--qg-text-muted)]">
            <span>{isKa ? 'ნათარგმნი სტრიქონები' : 'Translated Strings'}</span>
            <span className="font-mono tabular-nums text-[var(--qg-accent-soft)]">{overallPct}%</span>
          </div>
          <div className="font-mono text-2xl font-bold tabular-nums text-[var(--qg-text)]">
            {translatedStrings.toLocaleString()}
            <span className="ml-1.5 text-xs font-normal text-[var(--qg-text-muted)]">
              / {totalStrings.toLocaleString()}
            </span>
          </div>
          <ProgressBar value={overallPct} heightClass="h-1" />
        </Panel>

        <button
          type="button"
          onClick={() => onNavigate('tm')}
          className="qg-card-interactive rounded-xl p-4 text-left space-y-2"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--qg-text-muted)]">
            <span>{isKa ? 'თარგმანის მეხსიერება' : 'Translation Memory'}</span>
            <Database className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
          </div>
          <div className="font-mono text-2xl font-bold tabular-nums text-[var(--qg-text)]">
            {tmEntries.length.toLocaleString()}
          </div>
          <div className="text-[11px] text-[var(--qg-text-secondary)] tabular-nums">
            {approvedTmCount.toLocaleString()} {isKa ? 'დამტკიცებული ჩანაწერი' : 'approved records'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('fonts')}
          className="qg-card-interactive rounded-xl p-4 text-left space-y-2"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--qg-text-muted)]">
            <span>{isKa ? 'ფონტების მზადყოფნა' : 'Georgian Fonts'}</span>
            <Type className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
          </div>
          <div className="font-mono text-2xl font-bold tabular-nums text-[var(--qg-text)]">
            {replacedFonts}
            <span className="ml-1 text-xs font-normal text-[var(--qg-text-muted)]">/ {totalFonts}</span>
          </div>
          <div className={`text-[11px] tabular-nums ${fontsNeedingFix > 0 ? 'text-[var(--qg-warning)]' : 'text-[var(--qg-success)]'}`}>
            {fontsNeedingFix > 0
              ? isKa
                ? `${fontsNeedingFix} საჭიროებს ჩანაცვლებას`
                : `${fontsNeedingFix} need replacement`
              : totalFonts > 0
                ? isKa
                  ? 'ყველა ფონტი მზადაა'
                  : 'All fonts ready'
                : isKa
                  ? 'ფონტები არ არის'
                  : 'No fonts scanned'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('review')}
          className="qg-card-interactive rounded-xl p-4 text-left space-y-2"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--qg-text-muted)]">
            <span>{isKa ? 'ხარისხის შემოწმება' : 'QA & Validation'}</span>
            <CheckCircle2
              className={`h-3.5 w-3.5 ${totalErrors > 0 ? 'text-[var(--qg-error)]' : 'text-[var(--qg-success)]'}`}
            />
          </div>
          <div
            className={`font-mono text-2xl font-bold tabular-nums ${
              totalErrors > 0 ? 'text-[var(--qg-error)]' : 'text-[var(--qg-success)]'
            }`}
          >
            {totalErrors}
          </div>
          <div className="text-[11px] text-[var(--qg-text-secondary)]">
            {diagnosticReport
              ? isKa
                ? `${diagnosticReport.passedCount}/${diagnosticReport.totalChecks} სისტ. შემოწმება`
                : `${diagnosticReport.passedCount}/${diagnosticReport.totalChecks} checks passed`
              : isKa
                ? 'ცვლადების და ტექსტის შეცდომები'
                : 'Blocking placeholder errors'}
          </div>
        </button>
      </div>

      {/* Recovery Snapshot Alert if available */}
      {recoveryPoints.length > 0 && (
        <InlineNotice
          tone="warning"
          title={isKa ? 'აღდგენის წერტილი ხელმისაწვდომია' : 'Recovery Snapshot Available'}
          action={
            <Button size="xs" variant="secondary" onClick={() => onNavigate('backups')}>
              {isKa ? 'აღდგენის ცენტრი' : 'Open Backups'}
            </Button>
          }
        >
          {recoveryPoints[0].projectName} · {recoveryPoints[0].translatedCount}/{recoveryPoints[0].totalEntries}{' '}
          {isKa ? 'სტრიქონი' : 'strings'} ({new Date(recoveryPoints[0].createdAt).toLocaleTimeString()})
        </InlineNotice>
      )}

      {/* Main Lower Grid: Recent Games & Recent Local Activity */}
      <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[var(--qg-text)]">
              {isKa ? 'ბოლო პროექტები' : 'Recent Games'}
            </h2>
            {projects.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('games')}
                className="text-xs font-medium text-[var(--qg-accent-soft)] hover:underline"
              >
                {isKa ? 'ყველა თამაში →' : 'View Library →'}
              </button>
            )}
          </div>

          {projects.length === 0 ? (
            <EmptyState
              icon={<FolderOpen className="h-6 w-6" />}
              title={t('emptyLibraryTitle', lang)}
              description={t('emptyLibrarySubtitle', lang)}
              action={
                <Button variant="primary" leftIcon={<FolderPlus className="h-4 w-4" />} onClick={onOpenWizard}>
                  {t('addGame', lang)}
                </Button>
              }
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {projects.slice(0, 6).map((project) => {
                const pct =
                  project.stats.totalStrings > 0
                    ? Math.round((project.stats.translatedStrings / project.stats.totalStrings) * 100)
                    : 0;
                const isActive = project.id === activeProject?.id;
                return (
                  <Panel
                    key={project.id}
                    className={`flex flex-col justify-between overflow-hidden transition-colors hover:border-[var(--qg-accent)]/45 ${
                      isActive ? 'border-[var(--qg-accent)]/45' : ''
                    }`}
                  >
                    <div className="flex gap-3.5 p-4">
                      <div className="group relative h-24 w-18 shrink-0 overflow-hidden rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
                        <CoverImage
                          src={project.coverUrl}
                          alt={project.name}
                          title={project.name}
                          className="h-full w-full"
                        />
                        <button
                          type="button"
                          onClick={() => setCoverPickerProject(project)}
                          title={isKa ? 'ქავერის შეცვლა' : 'Change Cover'}
                          className="absolute inset-x-1 bottom-1 flex items-center justify-center rounded bg-black/75 py-0.5 text-[10px] text-white opacity-0 transition-opacity group-hover:opacity-100"
                        >
                          <ImageIcon className="h-3 w-3" />
                        </button>
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 text-[10px] font-mono text-[var(--qg-text-muted)]">
                          <span className="text-[var(--qg-accent-soft)]">{project.engine}</span>
                          <span>·</span>
                          <span>
                            {project.sourceLanguage.toUpperCase()}→{project.targetLanguage.toUpperCase()}
                          </span>
                          {isActive && (
                            <>
                              <span>·</span>
                              <span className="text-[var(--qg-success)]">{isKa ? 'აქტიური' : 'Active'}</span>
                            </>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            onSelectProject(project.id);
                            onNavigate('overview');
                          }}
                          className="block w-full truncate text-left text-sm font-semibold text-[var(--qg-text)] hover:text-[var(--qg-accent-soft)]"
                        >
                          {project.name}
                        </button>

                        <div className="text-[11px] text-[var(--qg-text-secondary)]">
                          {PROJECT_STATUS_LABELS[project.status][lang]}
                          {project.antiCheatDetected && (
                            <span className="ml-1.5 inline-flex items-center gap-1 text-[var(--qg-warning)]">
                              <ShieldAlert className="h-3 w-3" />
                              {project.antiCheatName}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="border-t border-[var(--qg-border)] bg-[var(--qg-rail)] px-4 py-2.5 space-y-2">
                      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-[var(--qg-text-secondary)]">
                        <span>
                          {project.stats.translatedStrings}/{project.stats.totalStrings}
                        </span>
                        <span>{pct}%</span>
                      </div>
                      <ProgressBar value={pct} heightClass="h-1" />
                      <div className="flex items-center gap-2 pt-0.5">
                        <Button
                          size="xs"
                          variant="secondary"
                          className="flex-1"
                          onClick={() => {
                            onSelectProject(project.id);
                            onNavigate('translation');
                          }}
                        >
                          {isKa ? 'თარგმნა' : 'Translate'}
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            onSelectProject(project.id);
                            onNavigate('overview');
                          }}
                        >
                          {isKa ? 'მიმოხილვა' : 'Overview'}
                        </Button>
                      </div>
                    </div>
                  </Panel>
                );
              })}
            </div>
          )}
        </section>

        {/* Recent Local Activity */}
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-[var(--qg-text)]">
            {isKa ? 'ბოლო ლოკალური აქტივობა' : 'Recent Activity'}
          </h2>
          <Panel className="overflow-hidden">
            {recentActivity.length === 0 ? (
              <div className="p-8 text-center text-xs text-[var(--qg-text-muted)]">
                {isKa
                  ? 'ბილდები, სარეზერვო ასლები და დიაგნოსტიკის შედეგები გამოჩნდება აქ.'
                  : 'Builds, verified backups, recovery snapshots, and diagnostics will appear here.'}
              </div>
            ) : (
              <div className="divide-y divide-[var(--qg-border)]">
                {recentActivity.map((item) => {
                  const Icon =
                    item.kind === 'build'
                      ? PackageCheck
                      : item.kind === 'backup'
                        ? Archive
                        : item.kind === 'recovery'
                          ? History
                          : Stethoscope;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onNavigate(item.nav)}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--qg-elevated)]"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--qg-border)] bg-[var(--qg-canvas)] text-[var(--qg-accent-soft)]">
                          <Icon className="h-3.5 w-3.5" />
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-[var(--qg-text)]">{item.title}</div>
                          <div className="truncate font-mono text-[11px] text-[var(--qg-text-muted)]">{item.detail}</div>
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--qg-text-muted)]">
                        {new Date(item.timestamp).toLocaleDateString()}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </Panel>
        </section>
      </div>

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
