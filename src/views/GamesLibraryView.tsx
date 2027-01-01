import { useMemo, useState } from 'react';
import {
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  LayoutGrid,
  List,
  RefreshCw,
  ShieldAlert,
  Star,
  Trash2,
} from 'lucide-react';
import type { GameProject, InterfaceLang, NavSection } from '../shared/types';
import { PROJECT_STATUS_LABELS, t } from '../shared/i18n';
import { CoverImage } from '../components/CoverImage';
import { ArtworkPickerModal } from '../components/ArtworkPickerModal';
import {
  Button,
  EmptyState,
  InlineNotice,
  PageHeader,
  Panel,
  ProgressBar,
  SearchInput,
  SegmentedControl,
  Select,
} from '../components/ui/Primitives';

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

const PINNED_STORAGE_KEY = 'qartugame_pinned_projects';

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
  const [engineFilter, setEngineFilter] = useState<'ALL' | 'UE5' | 'UE4' | 'Unity' | 'FAVORITES'>('ALL');
  const [sortBy, setSortBy] = useState<'recent' | 'progress' | 'name'>('recent');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [scanMsg, setScanMsg] = useState<string | null>(null);
  const [coverPickerProject, setCoverPickerProject] = useState<GameProject | null>(null);
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(PINNED_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const togglePin = (id: string) => {
    setPinnedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id];
      try {
        localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects
      .filter((p) => {
        if (engineFilter === 'FAVORITES' && !pinnedIds.includes(p.id)) return false;
        if ((engineFilter === 'UE4' || engineFilter === 'UE5' || engineFilter === 'Unity') && p.engine !== engineFilter) return false;
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.executable.toLowerCase().includes(q) ||
          p.gameDir.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aPin = pinnedIds.includes(a.id) ? 1 : 0;
        const bPin = pinnedIds.includes(b.id) ? 1 : 0;
        if (aPin !== bPin) return bPin - aPin;
        if (sortBy === 'name') return a.name.localeCompare(b.name);
        if (sortBy === 'progress') {
          const pctA = a.stats.totalStrings > 0 ? a.stats.translatedStrings / a.stats.totalStrings : 0;
          const pctB = b.stats.totalStrings > 0 ? b.stats.translatedStrings / b.stats.totalStrings : 0;
          return pctB - pctA;
        }
        return new Date(b.lastModified).getTime() - new Date(a.lastModified).getTime();
      });
  }, [projects, engineFilter, query, sortBy, pinnedIds]);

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
    <div className="qg-fade-in mx-auto max-w-[1360px] space-y-5 p-6 lg:p-8">
      <PageHeader
        title={isKa ? 'თამაშების ბიბლიოთეკა' : 'Games Library'}
        subtitle={
          isKa
            ? 'მართე იმპორტირებული Unreal Engine 4/5 და ლოკალიზაციის პროექტები ლოკალურად.'
            : 'Manage your local Unreal Engine 4/5 and localization projects.'
        }
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => void handleDetectSteamEpic()}
            >
              {isKa ? 'Steam / Epic სკანირება' : 'Scan Steam / Epic'}
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<FolderPlus className="h-3.5 w-3.5" />}
              onClick={onOpenWizard}
            >
              {t('addGame', lang)}
            </Button>
          </>
        }
      />

      {scanMsg && <InlineNotice tone="info">{scanMsg}</InlineNotice>}

      {projects.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <SearchInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onClear={() => setQuery('')}
              placeholder={isKa ? 'ძებნა სახელით ან ფაილით…' : 'Search games…'}
              className="w-64"
            />

            <SegmentedControl
              value={engineFilter}
              onChange={setEngineFilter}
              options={[
                { id: 'ALL', label: isKa ? 'ყველა' : 'All', count: projects.length },
                { id: 'UE5', label: 'UE5' },
                { id: 'UE4', label: 'UE4' },
                { id: 'Unity', label: 'Unity' },
                { id: 'FAVORITES', label: isKa ? 'რჩეული' : 'Pinned', count: pinnedIds.length },
              ]}
            />
          </div>

          <div className="flex items-center gap-2">
            <Select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'recent' | 'progress' | 'name')}
              aria-label={isKa ? 'დახარისხება' : 'Sort games'}
            >
              <option value="recent">{isKa ? 'ბოლო აქტივობით' : 'Recently Modified'}</option>
              <option value="progress">{isKa ? 'პროგრესით %' : 'Completion %'}</option>
              <option value="name">{isKa ? 'სახელით A–Z' : 'Name A–Z'}</option>
            </Select>

            <div className="flex items-center rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                title={isKa ? 'ბადის ხედი' : 'Grid View'}
                className={`rounded-md p-1.5 transition-colors ${
                  viewMode === 'grid' ? 'bg-[var(--qg-elevated)] text-[var(--qg-text)]' : 'text-[var(--qg-text-muted)]'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                title={isKa ? 'სიის ხედი' : 'Compact List'}
                className={`rounded-md p-1.5 transition-colors ${
                  viewMode === 'list' ? 'bg-[var(--qg-elevated)] text-[var(--qg-text)]' : 'text-[var(--qg-text-muted)]'
                }`}
              >
                <List className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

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
      ) : filtered.length === 0 ? (
        <Panel className="p-12 text-center text-xs text-[var(--qg-text-muted)]">
          {isKa ? 'შესაბამისი თამაში ვერ მოიძებნა.' : 'No games match your filter.'}
        </Panel>
      ) : viewMode === 'list' ? (
        <Panel className="overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--qg-border)] bg-[var(--qg-rail)] text-[11px] font-medium text-[var(--qg-text-muted)]">
              <tr>
                <th className="w-10 px-3 py-2.5" />
                <th className="px-4 py-2.5">{isKa ? 'თამაში' : 'Project'}</th>
                <th className="px-4 py-2.5">{isKa ? 'ძრავი' : 'Engine'}</th>
                <th className="px-4 py-2.5">{isKa ? 'ენები' : 'Cultures'}</th>
                <th className="px-4 py-2.5">{isKa ? 'პროგრესი' : 'Progress'}</th>
                <th className="px-4 py-2.5 text-right">{isKa ? 'მოქმედება' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--qg-border)]">
              {filtered.map((project) => {
                const pct =
                  project.stats.totalStrings > 0
                    ? Math.round((project.stats.translatedStrings / project.stats.totalStrings) * 100)
                    : 0;
                const pinned = pinnedIds.includes(project.id);
                return (
                  <tr key={project.id} className="hover:bg-[var(--qg-elevated)]/60">
                    <td className="px-3 py-2.5 text-center">
                      <button
                        type="button"
                        onClick={() => togglePin(project.id)}
                        className={pinned ? 'text-[var(--qg-warning)]' : 'text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]'}
                        aria-label="Toggle favorite"
                      >
                        <Star className={`h-3.5 w-3.5 ${pinned ? 'fill-current' : ''}`} />
                      </button>
                    </td>
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(project.id);
                          onNavigate('overview');
                        }}
                        className="font-semibold text-[var(--qg-text)] hover:text-[var(--qg-accent-soft)]"
                      >
                        {project.name}
                      </button>
                      <div className="font-mono text-[10px] text-[var(--qg-text-muted)]">{project.executable}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[var(--qg-text-secondary)]">
                      {project.engine} {project.engineVersion}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[var(--qg-text-secondary)]">
                      {project.sourceLanguage.toUpperCase()} → {project.targetLanguage.toUpperCase()}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <ProgressBar value={pct} heightClass="h-1" className="w-24" />
                        <span className="font-mono tabular-nums text-[var(--qg-text)]">{pct}%</span>
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => {
                            onSelectProject(project.id);
                            onNavigate('translation');
                          }}
                        >
                          {isKa ? 'სტუდია' : 'Open'}
                        </Button>
                        {confirmDeleteId === project.id ? (
                          <Button
                            size="xs"
                            variant="danger"
                            onClick={() => {
                              onDeleteProject(project.id);
                              setConfirmDeleteId(null);
                            }}
                          >
                            {isKa ? 'დადასტურ.' : 'Confirm'}
                          </Button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(project.id)}
                            className="rounded p-1 text-[var(--qg-text-muted)] hover:bg-[var(--qg-error)]/15 hover:text-[var(--qg-error)]"
                            aria-label={`Remove ${project.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((project) => {
            const pct =
              project.stats.totalStrings > 0
                ? Math.round((project.stats.translatedStrings / project.stats.totalStrings) * 100)
                : 0;
            const pinned = pinnedIds.includes(project.id);
            return (
              <Panel key={project.id} className="flex flex-col overflow-hidden hover:border-[var(--qg-border-strong)]">
                <div className="flex gap-4 p-4">
                  <div className="relative h-32 w-24 shrink-0 overflow-hidden rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
                    <CoverImage
                      src={project.coverUrl}
                      alt={`${project.name} cover`}
                      title={project.name}
                      className="h-full w-full"
                    />
                    <button
                      type="button"
                      onClick={() => togglePin(project.id)}
                      title={isKa ? 'ფავორიტში დამატება' : 'Pin game'}
                      className={`absolute left-1.5 top-1.5 rounded bg-black/70 p-1 transition-colors ${
                        pinned ? 'text-[var(--qg-warning)]' : 'text-white/70 hover:text-white'
                      }`}
                    >
                      <Star className={`h-3 w-3 ${pinned ? 'fill-current' : ''}`} />
                    </button>
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div>
                      <div className="font-mono text-[11px] text-[var(--qg-accent-soft)]">
                        {project.engine} {project.engineVersion}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(project.id);
                          onNavigate('overview');
                        }}
                        className="mt-1 block w-full truncate text-left text-base font-semibold text-[var(--qg-text)] hover:text-[var(--qg-accent-soft)]"
                      >
                        {project.name}
                      </button>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--qg-text-muted)]">
                        {project.executable}
                      </p>
                      <p className="mt-1.5 text-xs text-[var(--qg-text-secondary)]">
                        {PROJECT_STATUS_LABELS[project.status][lang]} ·{' '}
                        <span className="tabular-nums">
                          {project.installSizeBytes >= 1e9
                            ? `${(project.installSizeBytes / 1e9).toFixed(1)} GB`
                            : `${(project.installSizeBytes / 1024).toFixed(1)} KB`}
                        </span>
                      </p>
                    </div>
                    {project.antiCheatDetected && (
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--qg-warning)]">
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                        <span>{project.antiCheatName}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="border-t border-[var(--qg-border)] bg-[var(--qg-rail)] px-4 py-3 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] text-[var(--qg-text-secondary)]">
                    <span>
                      {project.sourceLanguage.toUpperCase()} → {project.targetLanguage.toUpperCase()}
                    </span>
                    <span className="font-mono tabular-nums text-[var(--qg-text)]">
                      {pct}% · {project.stats.translatedStrings}/{project.stats.totalStrings}
                    </span>
                  </div>
                  <ProgressBar value={pct} heightClass="h-1" />
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <Button
                      size="xs"
                      variant="primary"
                      className="flex-1"
                      onClick={() => {
                        onSelectProject(project.id);
                        onNavigate('translation');
                      }}
                    >
                      {isKa ? 'სამუშაო სივრცე' : 'Open Studio'}
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => {
                        onSelectProject(project.id);
                        onNavigate('overview');
                      }}
                    >
                      {isKa ? 'მიმოხილვა' : 'Overview'}
                    </Button>
                    <button
                      type="button"
                      onClick={() => setCoverPickerProject(project)}
                      className="rounded-lg border border-[var(--qg-border)] p-1.5 text-[var(--qg-text-secondary)] transition-colors hover:border-[var(--qg-accent)] hover:text-[var(--qg-accent-soft)]"
                      title={isKa ? 'ქავერის შეცვლა' : 'Change Cover'}
                      aria-label={`Change cover for ${project.name}`}
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                    </button>
                    {confirmDeleteId === project.id ? (
                      <Button
                        size="xs"
                        variant="danger"
                        onClick={() => {
                          onDeleteProject(project.id);
                          setConfirmDeleteId(null);
                        }}
                      >
                        {isKa ? 'წაშლა' : 'Delete'}
                      </Button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(project.id)}
                        className="rounded-lg p-1.5 text-[var(--qg-text-muted)] transition-colors hover:bg-[var(--qg-error)]/15 hover:text-[var(--qg-error)]"
                        aria-label={`Remove ${project.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </Panel>
            );
          })}
        </div>
      )}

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
