import { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  FolderOpen,
  FolderPlus,
  Hammer,
  Image as ImageIcon,
  Languages,
  Mic,
  PackageCheck,
  ShieldAlert,
  ShieldCheck,
  Type,
} from 'lucide-react';
import type {
  AudioAsset,
  BuildHistoryEntry,
  GameFontAsset,
  GameProject,
  GlossaryTerm,
  InterfaceLang,
  NavSection,
  SubtitleCue,
  TranslationEntry,
} from '../shared/types';
import { PROJECT_STATUS_LABELS, t } from '../shared/i18n';
import { computeAuthoritativeProjectStats } from '../shared/projectStats';
import { CoverImage } from '../components/CoverImage';
import { ArtworkPickerModal } from '../components/ArtworkPickerModal';
import { Button, EmptyState, InlineNotice, Panel, ProgressBar, StatusText } from '../components/ui/Primitives';

interface GameOverviewViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  project: GameProject | null;
  entries: TranslationEntry[];
  fonts: GameFontAsset[];
  glossary: GlossaryTerm[];
  audioAssets: AudioAsset[];
  subtitles: SubtitleCue[];
  builds: BuildHistoryEntry[];
  onNavigate: (section: NavSection) => void;
  onOpenWizard: () => void;
  onOpenTestBuild: () => void;
  onUpdateProjectCover: (projectId: string, coverUrl: string, steamAppId?: string) => void;
}

export function GameOverviewView({
  lang,
  isDesktop,
  project,
  entries,
  fonts,
  glossary,
  audioAssets,
  subtitles,
  builds,
  onNavigate,
  onOpenWizard,
  onOpenTestBuild,
  onUpdateProjectCover,
}: GameOverviewViewProps) {
  const isKa = lang === 'ka';
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);

  if (!project) {
    return (
      <div className="mx-auto max-w-[1200px] p-6 lg:p-8">
        <EmptyState
          icon={<FolderOpen className="h-6 w-6" />}
          title={isKa ? 'აქტიური პროექტი არ არის არჩეული' : 'No Active Game Project Selected'}
          description={
            isKa
              ? 'აირჩიეთ თამაში ბიბლიოთეკიდან ან შემოიტანეთ ახალი თამაშის საქაღალდე / ლოკალიზაციის ფაილი.'
              : 'Select a project from your Games Library or import a game folder / localization file to inspect its overview.'
          }
          action={
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <Button variant="primary" leftIcon={<FolderPlus className="h-4 w-4" />} onClick={onOpenWizard}>
                {t('addGame', lang)}
              </Button>
              <Button variant="secondary" onClick={() => onNavigate('games')}>
                {isKa ? 'ბიბლიოთეკის გახსნა' : 'Open Library'}
              </Button>
            </div>
          }
        />
      </div>
    );
  }

  const authStats = computeAuthoritativeProjectStats(entries, fonts, audioAssets);
  const totalStrings = authStats.totalStrings;
  const uniqueVisibleStrings = authStats.uniqueVisibleStrings;
  const verifiedCount = authStats.verifiedStrings;
  const manualCount = authStats.manualTranslatedStrings;
  const aiDraftCount = authStats.aiDraftStrings;
  const needsReviewCount = authStats.needsReviewStrings;
  const errorCount = authStats.errorStrings;
  const untranslatedCount = authStats.untranslatedStrings;
  const completedCount = authStats.translatedStrings;
  const progressPct = totalStrings > 0 ? Math.round((completedCount / totalStrings) * 100) : 0;

  const replacedFontsCount = authStats.replacedFonts;
  const fontsPct = fonts.length > 0 ? Math.round((replacedFontsCount / fonts.length) * 100) : 100;
  const localizedAudioCount = authStats.localizedAudio;
  const latestBuild = builds[0] ?? null;

  return (
    <div className="qg-fade-in mx-auto max-w-[1440px] space-y-5 p-4 lg:px-6 lg:py-5">
      {/* Project Header Card */}
      <Panel className="overflow-hidden">
        <div className="flex flex-col gap-5 p-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <div className="group relative h-28 w-20 shrink-0 overflow-hidden rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
              <CoverImage src={project.coverUrl} alt={project.name} title={project.name} className="h-full w-full" />
              <button
                type="button"
                onClick={() => setCoverPickerOpen(true)}
                title={isKa ? 'ქავერის შეცვლა' : 'Change Cover'}
                className="absolute inset-x-1 bottom-1 flex items-center justify-center gap-1 rounded bg-black/75 py-1 text-[10px] font-medium text-white opacity-0 transition-opacity group-hover:opacity-100"
              >
                <ImageIcon className="h-3 w-3" />
                <span>{isKa ? 'ქავერი' : 'Cover'}</span>
              </button>
            </div>

            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--qg-text-muted)]">
                <span className="font-mono font-medium text-[var(--qg-accent-soft)]">
                  {project.engine} {project.engineVersion}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {project.sourceLanguage.toUpperCase()} → {project.targetLanguage.toUpperCase()}
                </span>
                <span aria-hidden="true">·</span>
                <span>{PROJECT_STATUS_LABELS[project.status][lang]}</span>
              </div>

              <h1 className="font-[var(--font-display)] text-xl font-bold tracking-tight text-[var(--qg-text)]">
                {project.name}
              </h1>

              <p className="truncate font-mono text-[11px] text-[var(--qg-text-muted)]">{project.gameDir}</p>

              <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[var(--qg-text-secondary)]">
                <span className="tabular-nums">
                  {isKa ? 'სულ სტრიქონი' : 'Strings'}:{' '}
                  <strong className="font-mono text-[var(--qg-text)]">
                    {completedCount.toLocaleString()}/{totalStrings.toLocaleString()}
                  </strong>
                  {uniqueVisibleStrings < totalStrings && (
                    <span className="ml-1 text-[var(--qg-text-muted)]">
                      ({uniqueVisibleStrings.toLocaleString()} {isKa ? 'უნიკ.' : 'unique'})
                    </span>
                  )}
                </span>
                <span aria-hidden="true" className="text-[var(--qg-text-muted)]">
                  ·
                </span>
                <span className="tabular-nums">
                  {isKa ? 'ფონტები' : 'Fonts'}:{' '}
                  <strong className="font-mono text-[var(--qg-text)]">
                    {replacedFontsCount}/{fonts.length}
                  </strong>
                </span>
                <span aria-hidden="true" className="text-[var(--qg-text-muted)]">
                  ·
                </span>
                <span className="tabular-nums">
                  {isKa ? 'გლოსარიუმი' : 'Glossary'}:{' '}
                  <strong className="font-mono text-[var(--qg-text)]">{glossary.length}</strong>
                </span>
                {project.antiCheatDetected && (
                  <>
                    <span aria-hidden="true" className="text-[var(--qg-text-muted)]">
                      ·
                    </span>
                    <StatusText tone="warning" icon={<ShieldAlert className="h-3.5 w-3.5" />}>
                      {project.antiCheatName || 'Anti-Cheat'}
                    </StatusText>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="primary"
              leftIcon={<Languages className="h-3.5 w-3.5" />}
              rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
              onClick={() => onNavigate('translation')}
            >
              {isKa ? 'თარგმნის გახსნა' : 'Open Translation'}
            </Button>
            <Button
              variant="subtle"
              leftIcon={<Hammer className="h-3.5 w-3.5" />}
              onClick={onOpenTestBuild}
            >
              {t('createTestBuild', lang)}
            </Button>
            <Button
              variant="secondary"
              leftIcon={<PackageCheck className="h-3.5 w-3.5" />}
              onClick={() => onNavigate('build')}
            >
              {isKa ? 'აგება' : 'Build Patch'}
            </Button>
          </div>
        </div>
      </Panel>

      {/* Diagnostics / Encryption Warnings if applicable */}
      {project.encryptionDetected && !project.aesKeyConfigured && (
        <InlineNotice
          tone="warning"
          title={isKa ? 'დაშიფრული არქივები აღმოჩენილია (AES)' : 'Encrypted Archives Detected (AES)'}
          action={
            <Button size="sm" variant="secondary" onClick={() => onNavigate('archives')}>
              {isKa ? 'არქივების მკვლევარი' : 'Archive Explorer'}
            </Button>
          }
        >
          {isKa
            ? 'თამაშის ზოგიერთი .pak / .utoc არქივი მოითხოვს AES გასაღებს სრული ინსპექციისთვის.'
            : 'Some game .pak / .utoc archives require an AES key for full extraction and inspection.'}
        </InlineNotice>
      )}

      {/* Breakdown Metrics Grid */}
      <div className="grid gap-4 md:grid-cols-3">
        <Panel className="p-4.5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--qg-text-secondary)]">
              {isKa ? 'ტექსტის პროგრესი' : 'Text Localization'}
            </span>
            <span className="font-mono text-lg font-bold tabular-nums text-[var(--qg-accent-soft)]">
              {progressPct}%
            </span>
          </div>
          <ProgressBar value={progressPct} tone={errorCount > 0 ? 'warning' : 'accent'} />
          <div className="grid grid-cols-4 gap-2 pt-1 text-[11px] tabular-nums">
            <div>
              <div className="text-[var(--qg-text-muted)]">{isKa ? 'ნათარგმნი' : 'Translated'}</div>
              <div className="font-mono font-semibold text-[var(--qg-text)]">{completedCount}</div>
            </div>
            <div>
              <div className="text-[var(--qg-text-muted)]">{isKa ? 'დამტკიც.' : 'Approved'}</div>
              <div className="font-mono font-semibold text-[var(--qg-success)]">{verifiedCount}</div>
            </div>
            <div>
              <div className="text-[var(--qg-text-muted)]">{isKa ? 'ხელით' : 'Edited'}</div>
              <div className="font-mono font-semibold text-[var(--qg-text)]">{manualCount}</div>
            </div>
            <div>
              <div className="text-[var(--qg-text-muted)]">{isKa ? 'დარჩენილი' : 'Remaining'}</div>
              <div className="font-mono font-semibold text-[var(--qg-text-secondary)]">{untranslatedCount}</div>
            </div>
          </div>
        </Panel>

        <Panel className="p-4.5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--qg-text-secondary)]">
              {isKa ? 'ქართული ფონტების მზადყოფნა' : 'Georgian Font Readiness'}
            </span>
            <span className="font-mono text-lg font-bold tabular-nums text-[var(--qg-text)]">
              {fonts.length > 0 ? `${fontsPct}%` : '—'}
            </span>
          </div>
          <ProgressBar value={fontsPct} tone={replacedFontsCount < fonts.length ? 'warning' : 'success'} />
          <div className="flex items-center justify-between pt-1 text-[11px] text-[var(--qg-text-secondary)]">
            <span className="tabular-nums">
              {fonts.length === 0
                ? isKa
                  ? 'ფონტები ჯერ არ სკანირებულა'
                  : 'No fonts scanned yet'
                : isKa
                  ? `${replacedFontsCount} / ${fonts.length} მზადაა`
                  : `${replacedFontsCount} / ${fonts.length} ready`}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('fonts')}
              className="font-medium text-[var(--qg-accent-soft)] hover:underline"
            >
              {isKa ? 'ფონტების სტუდია →' : 'Font Studio →'}
            </button>
          </div>
        </Panel>

        <Panel className="p-4.5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--qg-text-secondary)]">
              {isKa ? 'QA და ხარისხის სტატუსი' : 'QA & Review Status'}
            </span>
            {errorCount === 0 && needsReviewCount === 0 ? (
              <StatusText tone="success" icon={<ShieldCheck className="h-3.5 w-3.5" />}>
                {isKa ? 'სუფთაა' : 'Clean'}
              </StatusText>
            ) : (
              <StatusText tone={errorCount > 0 ? 'error' : 'warning'} icon={<AlertTriangle className="h-3.5 w-3.5" />}>
                {errorCount > 0
                  ? isKa
                    ? `${errorCount} შეცდომა`
                    : `${errorCount} errors`
                  : isKa
                    ? `${needsReviewCount} გადასამოწმ.`
                    : `${needsReviewCount} review`}
              </StatusText>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2 text-[11px] tabular-nums">
            <div>
              <div className="text-[var(--qg-text-muted)]">{isKa ? 'AI ვერსია' : 'AI Draft'}</div>
              <div className="font-mono font-semibold text-[var(--qg-accent-soft)]">{aiDraftCount}</div>
            </div>
            <div>
              <div className="text-[var(--qg-text-muted)]">{isKa ? 'შემოწმება' : 'Review'}</div>
              <div className="font-mono font-semibold text-[var(--qg-warning)]">{needsReviewCount}</div>
            </div>
            <div>
              <div className="text-[var(--qg-text-muted)]">{isKa ? 'შეცდომა' : 'Errors'}</div>
              <div
                className={`font-mono font-semibold ${errorCount > 0 ? 'text-[var(--qg-error)]' : 'text-[var(--qg-success)]'}`}
              >
                {errorCount}
              </div>
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => onNavigate('review')}
              className="text-[11px] font-medium text-[var(--qg-accent-soft)] hover:underline"
            >
              {isKa ? 'QA შემოწმების გახსნა →' : 'Open Review Center →'}
            </button>
          </div>
        </Panel>
      </div>

      {/* Workspace Quick Modules + Technical Details */}
      <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <Panel className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[var(--qg-text)]">
              {isKa ? 'სამუშაო მოდულები' : 'Workspace Modules'}
            </h2>
            <span className="text-[11px] text-[var(--qg-text-muted)]">
              {isKa ? 'სწრაფი გადასვლა პროექტის სექციებზე' : 'Jump directly to any project workflow step'}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {[
              {
                nav: 'translation' as NavSection,
                icon: Languages,
                title: isKa ? 'თარგმნის რედაქტორი' : 'Translation Editor',
                meta: isKa ? `${totalStrings.toLocaleString()} სტრიქონი` : `${totalStrings.toLocaleString()} strings`,
              },
              {
                nav: 'glossary' as NavSection,
                icon: BookOpen,
                title: isKa ? 'გლოსარიუმი' : 'Glossary & Terminology',
                meta: isKa ? `${glossary.length} ტერმინი` : `${glossary.length} terms`,
              },
              {
                nav: 'fonts' as NavSection,
                icon: Type,
                title: isKa ? 'ფონტების სტუდია' : 'Font Studio',
                meta: isKa ? `${replacedFontsCount}/${fonts.length} ჩანაცვლებული` : `${replacedFontsCount}/${fonts.length} replaced`,
              },
              {
                nav: 'audio' as NavSection,
                icon: Mic,
                title: isKa ? 'აუდიო და სუბტიტრები' : 'Audio & Subtitles',
                meta: isKa
                  ? `${subtitles.length} სუბტიტრი · ${localizedAudioCount}/${audioAssets.length} კლიპი`
                  : `${subtitles.length} cues · ${localizedAudioCount}/${audioAssets.length} clips`,
              },
              {
                nav: 'archives' as NavSection,
                icon: Archive,
                title: isKa ? 'არქივები (.pak / .utoc)' : 'Archive Explorer',
                meta: project.archiveFormats.join(', ') || project.engine,
              },
              {
                nav: 'review' as NavSection,
                icon: CheckCircle2,
                title: isKa ? 'ხარისხის კონტროლი (QA)' : 'Review & QA',
                meta: isKa
                  ? `${errorCount} შეცდომა · ${needsReviewCount} შესამოწმებელი`
                  : `${errorCount} errors · ${needsReviewCount} flagged`,
              },
            ].map(({ nav, icon: Icon, title, meta }) => (
              <button
                key={nav}
                type="button"
                onClick={() => onNavigate(nav)}
                className="qg-card-interactive flex items-center justify-between gap-3 rounded-lg p-3.5 text-left"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] text-[var(--qg-accent-soft)]">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-[var(--qg-text)]">{title}</div>
                    <div className="truncate font-mono text-[11px] tabular-nums text-[var(--qg-text-muted)]">{meta}</div>
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--qg-text-muted)]" />
              </button>
            ))}
          </div>
        </Panel>

        <Panel className="p-5 space-y-4">
          <h2 className="text-sm font-semibold text-[var(--qg-text)]">
            {isKa ? 'პროექტის ტექნიკური მონაცემები' : 'Technical & Build Summary'}
          </h2>

          <dl className="divide-y divide-[var(--qg-border)] text-xs">
            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-[var(--qg-text-muted)]">{isKa ? 'აღმასრულებელი' : 'Executable'}</dt>
              <dd className="truncate font-mono text-[var(--qg-text)]">{project.executable || '—'}</dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-[var(--qg-text-muted)]">{isKa ? 'არსებული კულტურები' : 'Detected Cultures'}</dt>
              <dd className="truncate font-mono text-[var(--qg-text)]">
                {project.availableLanguages.length > 0 ? project.availableLanguages.join(', ') : project.sourceLanguage}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-[var(--qg-text-muted)]">{isKa ? 'პაჩის საქაღალდე' : 'Mods Install Path'}</dt>
              <dd className="max-w-[260px] truncate font-mono text-[var(--qg-text-secondary)]" title={project.patchInstallPath}>
                {project.patchInstallPath || '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-[var(--qg-text-muted)]">{isKa ? 'ბოლო ბილდი' : 'Latest Build'}</dt>
              <dd className="font-mono text-[var(--qg-text)]">
                {latestBuild
                  ? `${latestBuild.version} · ${latestBuild.status} (${new Date(latestBuild.builtAt).toLocaleDateString()})`
                  : isKa
                    ? 'ჯერ არ აგებულა'
                    : 'Not built yet'}
              </dd>
            </div>
          </dl>

          {builds.length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between text-[11px] font-medium text-[var(--qg-text-muted)]">
                <span>{isKa ? 'ბოლო ბილდები' : 'Recent Builds'}</span>
                <button
                  type="button"
                  onClick={() => onNavigate('build')}
                  className="text-[var(--qg-accent-soft)] hover:underline"
                >
                  {isKa ? 'ყველა' : 'View all'}
                </button>
              </div>
              <div className="divide-y divide-[var(--qg-border)] rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
                {builds.slice(0, 3).map((b) => (
                  <div key={b.id} className="flex items-center justify-between gap-2 px-3 py-2 text-[11px]">
                    <div className="min-w-0 truncate font-mono text-[var(--qg-text)]">
                      {b.version} · {b.outputFormat.toUpperCase()}
                    </div>
                    <span
                      className={`font-mono tabular-nums ${
                        b.status === 'success'
                          ? 'text-[var(--qg-success)]'
                          : b.status === 'blocked'
                            ? 'text-[var(--qg-error)]'
                            : 'text-[var(--qg-warning)]'
                      }`}
                    >
                      {b.textCoveragePct}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Panel>
      </div>

      <ArtworkPickerModal
        open={coverPickerOpen}
        lang={lang}
        isDesktop={isDesktop}
        project={project}
        onClose={() => setCoverPickerOpen(false)}
        onApplyCover={onUpdateProjectCover}
      />
    </div>
  );
}
