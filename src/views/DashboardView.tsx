import { useEffect, useState } from 'react';
import { ArrowRight, Download, FolderOpen, FolderPlus, Image as ImageIcon, ShieldCheck, Sparkles } from 'lucide-react';
import type { GameProject, InterfaceLang, NavSection } from '../shared/types';
import { PROJECT_STATUS_LABELS, t } from '../shared/i18n';
import { HERO_BACKDROP_URL } from '../data/catalog';
import { CoverImage } from '../components/CoverImage';
import { ArtworkPickerModal } from '../components/ArtworkPickerModal';
import { buildNotReadyRelease, type WindowsReleaseInfo } from '../shared/releaseConfig';

interface DashboardViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  projects: GameProject[];
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  onUpdateProjectCover: (projectId: string, coverUrl: string, steamAppId?: string) => void;
  onNavigate: (section: NavSection) => void;
  onOpenWizard: () => void;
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
  onSelectProject,
  onUpdateProjectCover,
  onNavigate,
  onOpenWizard,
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

  return (
    <div className="mx-auto max-w-[1280px] space-y-8 p-6 lg:p-8">
      {/* Hero Section */}
      <section className="relative overflow-hidden rounded-xl border border-[#212C42] bg-[#111724]">
        <img
          src={HERO_BACKDROP_URL}
          alt=""
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover opacity-50"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0B0F17]/95 via-[#0B0F17]/82 to-[#0B0F17]/40" />
        <div className="relative flex flex-col gap-6 px-8 py-12 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-3">
            <p className="text-xs font-medium text-[#38BDF8]">
              {isDesktop
                ? isKa ? 'QartuGame · Windows დესკტოპ სტუდია' : 'QartuGame · Windows Desktop Studio'
                : isKa ? 'QartuGame · ლოკალური ვებ სტუდია' : 'QartuGame · Local Web Studio'}
            </p>
            <h1 className="text-balance font-[var(--font-display)] text-3xl font-bold tracking-tight text-white sm:text-4xl">
              {t('heroTitle', lang)}
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-slate-300">
              {t('heroSubtitle', lang)}
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              {!isDesktop && (
                release?.available && release.setupUrl ? (
                  <>
                    <a
                      href={release.setupUrl}
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 rounded-lg bg-[#38BDF8] px-5 py-2.5 text-sm font-semibold text-[#0B0F17] transition-colors hover:bg-[#7DD3FC] whitespace-nowrap shrink-0"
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
                        className="flex items-center gap-2 rounded-lg border border-[#2E3D5A] bg-[#111724]/85 px-4 py-2.5 text-xs font-medium text-slate-100 transition-colors hover:bg-[#1C273D] whitespace-nowrap shrink-0"
                      >
                        <Download className="h-3.5 w-3.5 text-[#38BDF8]" />
                        <span>
                          QartuGame-Portable.exe {formatMb(release.portableSizeBytes)}
                        </span>
                      </a>
                    )}
                  </>
                ) : (
                  <button
                    disabled
                    className="flex items-center gap-2 rounded-lg border border-[#2E3D5A] bg-[#111724]/85 px-5 py-2.5 text-sm font-medium text-slate-300 opacity-80 whitespace-nowrap shrink-0"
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
                className={`flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  isDesktop || !release?.available
                    ? 'bg-[#38BDF8] text-[#0B0F17] hover:bg-[#7DD3FC]'
                    : 'border border-[#2E3D5A] bg-[#111724]/80 text-slate-100 hover:bg-[#1C273D]'
                }`}
              >
                <FolderPlus className="h-4 w-4" />
                <span>{t('addGame', lang)}</span>
              </button>

              <button
                onClick={() => onNavigate('setup')}
                className="flex items-center gap-2 rounded-lg border border-[#2E3D5A] bg-[#111724]/80 px-4 py-2.5 text-sm font-medium text-slate-100 transition-colors hover:bg-[#1C273D] whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-4 w-4 text-[#38BDF8]" />
                <span>{isKa ? 'ინსტალაციის ცენტრი' : 'Setup Center'}</span>
              </button>

              {projects.length > 0 && (
                <button
                  onClick={() => onNavigate('translation')}
                  className="flex items-center gap-2 rounded-lg border border-[#2E3D5A] bg-[#111724]/80 px-5 py-2.5 text-sm font-medium text-slate-100 transition-colors hover:bg-[#1C273D] whitespace-nowrap shrink-0"
                >
                  <span>{isKa ? 'თარგმანის გახსნა' : 'Open Translation'}</span>
                  <ArrowRight className="h-4 w-4" />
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

          <div className="flex items-center gap-2.5 text-xs text-slate-300">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>{t('zeroCostLocal', lang)}</span>
          </div>
        </div>
      </section>

      {/* Summary strip directly from live state */}
      <section className="grid grid-cols-2 divide-y divide-[#212C42] rounded-xl border border-[#212C42] bg-[#111724] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="p-5">
          <div className="text-xs text-slate-400">{isKa ? 'პროექტები' : 'Projects'}</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-white">{projects.length}</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-400">{isKa ? 'ნათარგმნი სტრიქონები' : 'Translated Strings'}</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#38BDF8]">
            {translatedStrings}
            <span className="ml-1 text-sm font-normal text-slate-500">/ {totalStrings}</span>
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-400">{isKa ? 'ცვლადების შეცდომები' : 'Token Errors'}</div>
          <div className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${totalErrors > 0 ? 'text-red-400' : 'text-emerald-400'}`}>
            {totalErrors}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-400">{isKa ? 'ჩასანაცვლებელი ფონტები' : 'Fonts Needing Fix'}</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-amber-400">{fontsNeedingFix}</div>
        </div>
      </section>

      {/* Projects or Clean Empty State */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-white">
            {isKa ? 'ჩემი პროექტები' : 'Project Library'}
          </h2>
          {projects.length > 0 && (
            <button
              onClick={() => onNavigate('games')}
              className="text-xs font-medium text-[#38BDF8] hover:underline whitespace-nowrap shrink-0"
            >
              {isKa ? 'ყველას ნახვა' : 'View all'}
            </button>
          )}
        </div>

        {projects.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#2E3D5A] bg-[#111724] px-6 py-16 text-center">
            <FolderOpen className="mb-4 h-12 w-12 text-[#38BDF8]/80" />
            <h3 className="text-base font-semibold text-white">{t('emptyLibraryTitle', lang)}</h3>
            <p className="mt-2 max-w-md text-xs leading-relaxed text-slate-400">
              {t('emptyLibrarySubtitle', lang)}
            </p>
            <button
              onClick={onOpenWizard}
              className="mt-6 flex items-center gap-2 rounded-lg bg-[#38BDF8] px-5 py-2.5 text-xs font-semibold text-[#0B0F17] transition-colors hover:bg-[#7DD3FC]"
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
                  className={`group flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-[#111724] transition-colors ${
                    isActive ? 'border-[#38BDF8]/60' : 'border-[#212C42] hover:border-[#2E3D5A]'
                  }`}
                >
                  <div className="relative h-44 w-full overflow-hidden bg-[#0B0F17]">
                    <CoverImage
                      src={project.coverUrl}
                      alt={`${project.name} cover`}
                      title={project.name}
                      className="h-full w-full transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#111724] via-transparent to-transparent" />
                    <button
                      type="button"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setCoverPickerProject(project);
                      }}
                      title={isKa ? 'ოფიციალური ქავერის შეცვლა / ძებნა' : 'Fetch / Change Official Cover'}
                      className="absolute right-2.5 top-2.5 flex items-center gap-1 rounded-md border border-[#2E3D5A] bg-[#0B0F17]/85 px-2 py-1 text-[10px] font-medium text-slate-200 backdrop-blur-sm hover:border-[#38BDF8] hover:text-[#38BDF8]"
                    >
                      <ImageIcon className="h-3 w-3" />
                      <span>{isKa ? 'ქავერი' : 'Cover'}</span>
                    </button>
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-5">
                    <div>
                      <div className="flex items-center gap-2 text-[11px] text-slate-400">
                        <span className="font-mono text-[#38BDF8]">
                          {project.engine} {project.engineVersion}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {project.sourceLanguage.toUpperCase()} → {project.targetLanguage.toUpperCase()}
                        </span>
                      </div>
                      <h3 className="mt-1.5 text-base font-semibold text-white">{project.name}</h3>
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
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1C273D]">
                        <div className="h-full rounded-full bg-[#38BDF8] transition-all" style={{ width: `${pct}%` }} />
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
