import { useState } from 'react';
import { FolderOpen, FolderPlus, Image as ImageIcon, RefreshCw, Search, ShieldAlert, Trash2 } from 'lucide-react';
import type { GameProject, InterfaceLang, NavSection } from '../shared/types';
import { PROJECT_STATUS_LABELS, t } from '../shared/i18n';
import { CoverImage } from '../components/CoverImage';
import { ArtworkPickerModal } from '../components/ArtworkPickerModal';

interface GamesLibraryViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  projects: GameProject[];
  onSelectProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onUpdateProjectCover: (projectId: string, coverUrl: string, steamAppId?: string) => void;
  onNavigate: (section: NavSection) => void;
  onOpenWizard: () => void;
}

export function GamesLibraryView({
  lang,
  isDesktop,
  projects,
  onSelectProject,
  onDeleteProject,
  onUpdateProjectCover,
  onNavigate,
  onOpenWizard,
}: GamesLibraryViewProps) {
  const isKa = lang === 'ka';
  const [query, setQuery] = useState('');
  const [engineFilter, setEngineFilter] = useState<'ALL' | 'UE4' | 'UE5'>('ALL');
  const [scanMsg, setScanMsg] = useState<string | null>(null);
  const [coverPickerProject, setCoverPickerProject] = useState<GameProject | null>(null);

  const filtered = projects.filter((p) => {
    const matchesEngine = engineFilter === 'ALL' || p.engine === engineFilter;
    const matchesQuery =
      !query.trim() ||
      p.name.toLowerCase().includes(query.toLowerCase()) ||
      p.executable.toLowerCase().includes(query.toLowerCase());
    return matchesEngine && matchesQuery;
  });

  const handleDetectSteamEpic = async () => {
    if (isDesktop && window.qartuAPI) {
      const found = await window.qartuAPI.detectInstalledGames();
      setScanMsg(
        isKa
          ? `ნაპოვნია ${found.length} დაყენებული თამაში Steam / Epic-დან.`
          : `Found ${found.length} installed Steam / Epic games.`,
      );
      return;
    }
    setScanMsg(
      isKa
        ? 'Steam/Epic ბიბლიოთეკის ავტო-აღმოჩენა მუშაობს Windows დესკტოპ ვერსიაში. აქ გამოიყენეთ „თამაშის დამატება“.'
        : 'Automatic Steam/Epic discovery runs in the Windows desktop app. Use Add Game to import files or folders.',
    );
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">{isKa ? 'ჩემი თამაშები' : 'My Games'}</h1>
          <p className="mt-1 text-xs text-slate-400">
            {isKa
              ? 'მართე იმპორტირებული Unreal Engine 4/5 და ლოკალიზაციის პროექტები.'
              : 'Manage imported Unreal Engine 4/5 and localization projects.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void handleDetectSteamEpic()}
            className="flex items-center gap-2 rounded-lg border border-[var(--qg-border)] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-[var(--qg-surface)] whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{isKa ? 'Steam / Epic სკანირება' : 'Scan Steam / Epic'}</span>
          </button>
          <button
            onClick={onOpenWizard}
            className="flex items-center gap-2 rounded-lg bg-[var(--qg-accent)] px-4 py-2 text-xs font-semibold text-[var(--qg-accent-contrast)] transition-colors hover:bg-[var(--qg-accent-hover)] whitespace-nowrap shrink-0"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>{t('addGame', lang)}</span>
          </button>
        </div>
      </div>

      {scanMsg && (
        <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-4 py-2.5 text-xs text-slate-300">
          {scanMsg}
        </div>
      )}

      {projects.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isKa ? 'ძებნა თამაშის სახელით…' : 'Search by game name…'}
              className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] py-2 pl-9 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-[var(--qg-accent)] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] p-1">
            {(['ALL', 'UE5', 'UE4'] as const).map((eng) => (
              <button
                key={eng}
                onClick={() => setEngineFilter(eng)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  engineFilter === eng ? 'bg-[var(--qg-elevated)] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {eng === 'ALL' ? (isKa ? 'ყველა' : 'All') : eng}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Games List or Empty State */}
      <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {projects.length === 0 ? (
          <div className="col-span-full flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--qg-border)] bg-[var(--qg-rail)] px-6 py-16 text-center">
            <FolderOpen className="mb-4 h-12 w-12 text-[var(--qg-accent)]/80" />
            <h2 className="text-base font-semibold text-white">{t('emptyLibraryTitle', lang)}</h2>
            <p className="mt-2 max-w-md text-xs text-slate-400">{t('emptyLibrarySubtitle', lang)}</p>
            <button
              onClick={onOpenWizard}
              className="mt-6 flex items-center gap-2 rounded-lg bg-[var(--qg-accent)] px-5 py-2.5 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)]"
            >
              <FolderPlus className="h-4 w-4" />
              <span>{t('addGame', lang)}</span>
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="col-span-full rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-12 text-center">
            <p className="text-sm text-slate-400">
              {isKa ? 'შესაბამისი თამაში ვერ მოიძებნა.' : 'No matching games found.'}
            </p>
          </div>
        ) : (
          filtered.map((project) => {
            const pct =
              project.stats.totalStrings > 0
                ? Math.round((project.stats.translatedStrings / project.stats.totalStrings) * 100)
                : 0;
            return (
              <div
                key={project.id}
                className="flex flex-col overflow-hidden rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] transition-colors hover:border-[var(--qg-border-strong)]"
              >
                <div className="flex gap-4 p-4">
                  <CoverImage
                    src={project.coverUrl}
                    alt={`${project.name} cover`}
                    title={project.name}
                    className="h-32 w-24 shrink-0 rounded-lg border border-[var(--qg-border)]"
                  />
                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div>
                      <div className="font-mono text-[11px] text-[var(--qg-accent)]">
                        {project.engine} {project.engineVersion}
                      </div>
                      <h3 className="mt-1 truncate text-base font-semibold text-white">{project.name}</h3>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">{project.executable}</p>
                      <p className="mt-1.5 text-xs text-slate-400">
                        {PROJECT_STATUS_LABELS[project.status][lang]} ·{' '}
                        {project.installSizeBytes >= 1e9
                          ? `${(project.installSizeBytes / 1e9).toFixed(1)} GB`
                          : `${(project.installSizeBytes / 1024).toFixed(1)} KB`}
                      </p>
                    </div>
                    {project.antiCheatDetected && (
                      <div className="flex items-center gap-1.5 text-[11px] text-amber-400">
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                        <span>{project.antiCheatName}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="border-t border-[var(--qg-border)] bg-[var(--qg-canvas)] px-4 py-3">
                  <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      {project.sourceLanguage.toUpperCase()} → {project.targetLanguage.toUpperCase()}
                    </span>
                    <span className="font-mono tabular-nums text-slate-200">{pct}%</span>
                  </div>
                  <div className="mb-3 h-1 w-full overflow-hidden rounded-full bg-[var(--qg-elevated)]">
                    <div className="h-full bg-[var(--qg-accent)]" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <button
                      onClick={() => {
                        onSelectProject(project.id);
                        onNavigate('translation');
                      }}
                      className="flex-1 rounded-lg bg-[var(--qg-surface)] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[var(--qg-accent)] hover:text-[var(--qg-accent-contrast)]"
                    >
                      {isKa ? 'სამუშაო სივრცის გახსნა' : 'Open Workspace'}
                    </button>
                    <button
                      onClick={() => setCoverPickerProject(project)}
                      className="rounded-lg border border-[var(--qg-border)] p-1.5 text-slate-300 transition-colors hover:border-[var(--qg-accent)] hover:text-[var(--qg-accent)]"
                      title={isKa ? 'ქავერის შეცვლა / ძებნა' : 'Change / Fetch Cover'}
                      aria-label={`Change cover for ${project.name}`}
                    >
                      <ImageIcon className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => onDeleteProject(project.id)}
                      className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-red-500/10 hover:text-red-400"
                      aria-label={`Remove ${project.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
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
