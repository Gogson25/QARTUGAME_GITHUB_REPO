import { ArrowRight, CheckCircle2, Circle, Hammer, SlidersHorizontal } from 'lucide-react';
import type {
  GameFontAsset,
  GameProject,
  InterfaceLang,
  NavSection,
  TranslationEntry,
  WorkflowStage,
} from '../shared/types';
import { WORKFLOW_STAGE_LABELS } from '../shared/i18n';

interface WorkflowGuideBarProps {
  lang: InterfaceLang;
  currentSection: NavSection;
  project: GameProject | null;
  entries: TranslationEntry[];
  fonts: GameFontAsset[];
  hasExtractedArchive: boolean;
  advancedMode: boolean;
  onNavigate: (section: NavSection) => void;
  onOpenTestBuild: () => void;
  onToggleMode: () => void;
}

interface StageDef {
  stage: WorkflowStage;
  section: NavSection;
  done: boolean;
}

export function WorkflowGuideBar({
  lang,
  currentSection,
  project,
  entries,
  fonts,
  hasExtractedArchive,
  advancedMode,
  onNavigate,
  onOpenTestBuild,
  onToggleMode,
}: WorkflowGuideBarProps) {
  const isKa = lang === 'ka';
  const hasProject = Boolean(project);
  const hasEntries = entries.length > 0;
  const translatedCount = entries.filter((e) => e.status === 'translated' || e.status === 'verified').length;
  const errorCount = entries.filter((e) => e.validationWarnings.some((w) => w.severity === 'error')).length;
  const fontsReady =
    fonts.length === 0 || fonts.every((f) => f.hasGeorgianGlyphs || Boolean(f.replacementFontId));
  const reviewReady = hasEntries && translatedCount > 0 && errorCount === 0 && fontsReady;

  const stages: StageDef[] = [
    { stage: 'scan', section: 'games', done: hasProject },
    { stage: 'extract', section: 'archives', done: hasExtractedArchive || hasEntries },
    { stage: 'translate', section: 'translation', done: hasEntries && translatedCount > 0 },
    { stage: 'review', section: 'fonts', done: reviewReady },
    {
      stage: 'build',
      section: 'build',
      done:
        project?.status === 'built' ||
        project?.status === 'installed' ||
        project?.status === 'tested_in_game',
    },
  ];

  const currentIdx = stages.findIndex(
    (s) =>
      s.section === currentSection ||
      (s.stage === 'extract' && currentSection === 'resources'),
  );
  const nextStage =
    currentIdx >= 0 && currentIdx < stages.length - 1
      ? stages[currentIdx + 1]
      : stages.find((s) => !s.done) ?? null;

  return (
    <div className="shrink-0 border-b border-[var(--qg-border)] bg-[var(--qg-canvas)]/95 px-5 py-2">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2.5">
        {/* 5-Stage Pipeline Steps */}
        <div className="flex flex-wrap items-center gap-1">
          {stages.map((item, idx) => {
            const meta = WORKFLOW_STAGE_LABELS[item.stage];
            const isCurrent =
              item.section === currentSection ||
              (item.stage === 'extract' && currentSection === 'resources');
            return (
              <div key={item.stage} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onNavigate(item.section)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                    isCurrent
                      ? 'border-[var(--qg-accent)]/60 bg-[var(--qg-accent)]/15 text-[var(--qg-accent-soft)]'
                      : item.done
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                        : 'border-[var(--qg-border)] bg-[var(--qg-rail)] text-[var(--qg-text-muted)] hover:border-[var(--qg-border-strong)] hover:text-[var(--qg-text)]'
                  }`}
                >
                  {item.done ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                  ) : (
                    <Circle className="h-3 w-3 shrink-0 opacity-60" />
                  )}
                  <span className="font-mono text-[10px] opacity-80">{meta.code}</span>
                  {!advancedMode && <span className="hidden sm:inline">{isKa ? meta.ka : meta.en}</span>}
                </button>
                {idx < stages.length - 1 && (
                  <ArrowRight className="h-3 w-3 text-[var(--qg-text-muted)]/60" />
                )}
              </div>
            );
          })}
        </div>

        {/* Context-Aware Continue + Permanent Create Test Build + Mode Toggle */}
        <div className="flex flex-wrap items-center gap-2">
          {project && (
            <button
              type="button"
              onClick={onOpenTestBuild}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--qg-accent)]/40 bg-[var(--qg-accent)]/12 px-2.5 py-1 text-[11px] font-semibold text-[var(--qg-accent-soft)] transition-colors hover:bg-[var(--qg-accent)]/22"
            >
              <Hammer className="h-3 w-3" />
              <span>{isKa ? 'ტესტ ბილდი' : 'Create Test Build'}</span>
            </button>
          )}

          {nextStage && (
            <button
              type="button"
              onClick={() => onNavigate(nextStage.section)}
              className="qg-btn-ghost inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium"
            >
              <span>
                {isKa ? 'გაგრძელება:' : 'Continue:'}{' '}
                {WORKFLOW_STAGE_LABELS[nextStage.stage].code}
              </span>
              <ArrowRight className="h-3 w-3 text-[var(--qg-accent)]" />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleMode}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--qg-border)] bg-[var(--qg-rail)] px-2 py-1 text-[11px] text-[var(--qg-text-secondary)] hover:bg-[var(--qg-surface)] hover:text-[var(--qg-text)]"
            title={isKa ? 'მარტივი / გამოცდილი რეჟიმის გადართვა' : 'Switch Simplified / Advanced Mode'}
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>
              {advancedMode
                ? isKa ? 'გამოცდილი' : 'Advanced'
                : isKa ? 'მარტივი' : 'Simplified'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
