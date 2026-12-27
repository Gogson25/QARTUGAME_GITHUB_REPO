import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BookOpen,
  ChevronRight,
  Compass,
  Database,
  FolderKanban,
  FolderPlus,
  Hammer,
  HelpCircle,
  Home,
  Languages,
  LayoutDashboard,
  Mic,
  PackageCheck,
  Palette,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Type,
} from 'lucide-react';
import type { GameProject, InterfaceLang, NavSection } from '../shared/types';
import { NAV_LABELS } from '../shared/i18n';

export interface CommandItem {
  id: string;
  group: 'views' | 'projects' | 'actions';
  label: string;
  hint?: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

interface CommandPaletteModalProps {
  open: boolean;
  lang: InterfaceLang;
  projects: GameProject[];
  activeProjectId: string;
  onClose: () => void;
  onNavigate: (section: NavSection) => void;
  onOpenThemeStudio: () => void;
  onSelectProject: (id: string) => void;
  onOpenWizard: () => void;
  onOpenTestBuild: () => void;
  onRunDiagnostics: () => void;
  onStartTour?: () => void;
  onOpenWelcome?: () => void;
}

export function CommandPaletteModal({
  open,
  lang,
  projects,
  activeProjectId,
  onClose,
  onNavigate,
  onOpenThemeStudio,
  onSelectProject,
  onOpenWizard,
  onOpenTestBuild,
  onRunDiagnostics,
  onStartTour,
  onOpenWelcome,
}: CommandPaletteModalProps) {
  const isKa = lang === 'ka';
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const views: CommandItem[] = [
      { id: 'v_dashboard', group: 'views', label: NAV_LABELS.dashboard[lang], icon: Home, onSelect: () => onNavigate('dashboard') },
      { id: 'v_games', group: 'views', label: NAV_LABELS.games[lang], icon: FolderKanban, onSelect: () => onNavigate('games') },
      { id: 'v_overview', group: 'views', label: NAV_LABELS.overview[lang], icon: LayoutDashboard, onSelect: () => onNavigate('overview') },
      { id: 'v_translation', group: 'views', label: NAV_LABELS.translation[lang], icon: Languages, onSelect: () => onNavigate('translation') },
      { id: 'v_tm', group: 'views', label: NAV_LABELS.tm[lang], icon: Database, onSelect: () => onNavigate('tm') },
      { id: 'v_glossary', group: 'views', label: NAV_LABELS.glossary[lang], icon: BookOpen, onSelect: () => onNavigate('glossary') },
      { id: 'v_fonts', group: 'views', label: NAV_LABELS.fonts[lang], icon: Type, onSelect: () => onNavigate('fonts') },
      { id: 'v_audio', group: 'views', label: NAV_LABELS.audio[lang], icon: Mic, onSelect: () => onNavigate('audio') },
      { id: 'v_archives', group: 'views', label: NAV_LABELS.archives[lang], icon: Archive, onSelect: () => onNavigate('archives') },
      { id: 'v_review', group: 'views', label: NAV_LABELS.review[lang], icon: ShieldCheck, onSelect: () => onNavigate('review') },
      { id: 'v_build', group: 'views', label: NAV_LABELS.build[lang], icon: PackageCheck, onSelect: () => onNavigate('build') },
      { id: 'v_diagnostics', group: 'views', label: NAV_LABELS.diagnostics[lang], icon: Stethoscope, onSelect: () => onNavigate('diagnostics') },
      { id: 'v_backups', group: 'views', label: NAV_LABELS.backups[lang], icon: Archive, onSelect: () => onNavigate('backups') },
      { id: 'v_settings', group: 'views', label: NAV_LABELS.settings[lang], icon: Settings, onSelect: () => onNavigate('settings') },
      { id: 'v_theme', group: 'views', label: isKa ? 'თემების სტუდია' : 'Theme Studio', icon: Palette, onSelect: onOpenThemeStudio },
      { id: 'v_about', group: 'views', label: NAV_LABELS.about[lang], icon: HelpCircle, onSelect: () => onNavigate('about') },
    ];

    const projectItems: CommandItem[] = projects.map((p) => ({
      id: `p_${p.id}`,
      group: 'projects',
      label: p.name,
      hint: `${p.engine}${p.id === activeProjectId ? (isKa ? ' · აქტიური' : ' · Active') : ''}`,
      icon: FolderKanban,
      onSelect: () => {
        onSelectProject(p.id);
        onNavigate('overview');
      },
    }));

    const actions: CommandItem[] = [
      {
        id: 'a_add_game',
        group: 'actions',
        label: isKa ? 'ახალი თამაშის / ფაილის დამატება' : 'Add Game / Import File',
        icon: FolderPlus,
        onSelect: onOpenWizard,
      },
      ...(activeProjectId
        ? [
            {
              id: 'a_test_build',
              group: 'actions' as const,
              label: isKa ? 'ტესტ ბილდის შექმნა' : 'Create Test Build',
              icon: Hammer,
              onSelect: onOpenTestBuild,
            },
          ]
        : []),
      {
        id: 'a_diag',
        group: 'actions',
        label: isKa ? 'სისტემის დიაგნოსტიკის გაშვება' : 'Run System Diagnostics',
        icon: Stethoscope,
        onSelect: onRunDiagnostics,
      },
      ...(onStartTour
        ? [
            {
              id: 'a_tour',
              group: 'actions' as const,
              label: isKa ? 'ინტერაქტიული ტურის დაწყება' : 'Start Interactive Tour',
              hint: isKa ? 'გზამკვლევი' : 'Guide',
              icon: Compass,
              onSelect: onStartTour,
            },
          ]
        : []),
      ...(onOpenWelcome
        ? [
            {
              id: 'a_welcome',
              group: 'actions' as const,
              label: isKa ? 'საწყისი გზამკვლევის გახსნა' : 'Open Welcome Setup',
              hint: isKa ? 'კონფიგურაცია' : 'Setup',
              icon: Sparkles,
              onSelect: onOpenWelcome,
            },
          ]
        : []),
    ];

    return [...actions, ...projectItems, ...views];
  }, [lang, isKa, projects, activeProjectId, onNavigate, onOpenThemeStudio, onSelectProject, onOpenWizard, onOpenTestBuild, onRunDiagnostics, onStartTour, onOpenWelcome]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.hint?.toLowerCase().includes(q) ?? false) ||
        item.group.includes(q),
    );
  }, [items, query]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(0);
    }
  }, [filtered.length, activeIndex]);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        setActiveIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        setActiveIndex((prev) => (filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0));
      } else if (ev.key === 'Enter' && filtered[activeIndex]) {
        ev.preventDefault();
        const item = filtered[activeIndex];
        onClose();
        item.onSelect();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, filtered, activeIndex, onClose]);

  if (!open) return null;

  const groupLabels: Record<CommandItem['group'], string> = {
    actions: isKa ? 'მოქმედებები' : 'Actions',
    projects: isKa ? 'პროექტები' : 'Projects',
    views: isKa ? 'სექციები' : 'Sections',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-[12vh] backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="qg-slide-up flex max-h-[68vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[var(--qg-border-strong)] bg-[var(--qg-surface)] shadow-[var(--qg-shadow-elevated)]">
        <div className="flex items-center gap-2.5 border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[var(--qg-text-muted)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder={
              isKa
                ? 'მოძებნე თამაში, სექცია ან ხელსაწყო…'
                : 'Jump to games, sections, or tools…'
            }
            className="w-full bg-transparent text-sm text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="qg-kbd shrink-0 cursor-pointer hover:text-[var(--qg-text)]"
          >
            Esc
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-[var(--qg-text-muted)]">
              {isKa ? 'შესაბამისი შედეგი ვერ მოიძებნა.' : 'No matching commands found.'}
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === activeIndex;
              const showHeader = idx === 0 || filtered[idx - 1].group !== item.group;
              return (
                <React.Fragment key={item.id}>
                  {showHeader && (
                    <div className="px-2.5 pb-1 pt-2 text-[10px] font-medium text-[var(--qg-text-muted)]">
                      {groupLabels[item.group]}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      onClose();
                      item.onSelect();
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                      isSelected
                        ? 'bg-[var(--qg-accent)]/14 text-[var(--qg-text)]'
                        : 'text-[var(--qg-text-secondary)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isSelected ? 'text-[var(--qg-accent-soft)]' : 'text-[var(--qg-text-muted)]'
                        }`}
                      />
                      <span className="truncate font-medium">{item.label}</span>
                      {item.hint && (
                        <span className="truncate font-mono text-[10px] text-[var(--qg-text-muted)]">
                          {item.hint}
                        </span>
                      )}
                    </span>
                    <ChevronRight
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isSelected ? 'text-[var(--qg-accent-soft)] opacity-100' : 'opacity-0'
                      }`}
                    />
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
