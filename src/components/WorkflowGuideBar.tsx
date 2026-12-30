import { CheckCircle2, ChevronRight, Circle, SlidersHorizontal } from 'lucide-react';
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
  activeSubTab?: string;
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
  activeSubTab,
  project,
  entries,
  fonts,
  hasExtractedArchive,
  advancedMode,
  onNavigate,
  onToggleMode,
}: WorkflowGuideBarProps) {
  const isKa = lang === 'ka';
  const hasProject = Boolean(project);
  const hasEntries = entries.length > 0;
  const isTranslated = (e: TranslationEntry) =>
    e.status === 'translated' ||
    e.status === 'verified' ||
    e.status === 'ai_draft' ||
    (Boolean(e.translatedText?.trim()) && e.translatedText.trim() !== (e.sourceText || '').trim());
  const translatedCount = entries.filter(isTranslated).length;
  const errorCount = entries.filter((e) => e.validationWarnings.some((w) => w.severity === 'error')).length;
  const fontsReady =
    fonts.length === 0 || fonts.every((f) => f.hasGeorgianGlyphs || Boolean(f.replacementFontId));
  const reviewReady = hasEntries && translatedCount > 0 && errorCount === 0 && fontsReady;

  const stages: StageDef[] = [
    { stage: 'scan', section: 'overview', done: hasProject },
    { stage: 'extract', section: 'archives', done: hasExtractedArchive || hasEntries },
    { stage: 'translate', section: 'translation', done: hasEntries && translatedCount > 0 },
    { stage: 'review', section: 'review', done: reviewReady },
    {
      stage: 'build',
      section: 'build',
      done:
        project?.status === 'built' ||
        project?.status === 'installed' ||
        project?.status === 'tested_in_game',
    },
  ];

  const isStageActive = (item: StageDef) => {
    if (item.stage === 'scan') return currentSection === 'overview' || currentSection === 'games';
    if (item.stage === 'extract') return currentSection === 'resources' && activeSubTab !== 'fonts' && activeSubTab !== 'audio';
    if (item.stage === 'review') return currentSection === 'review';
    return item.section === currentSection;
  };

  const currentIdx = stages.findIndex(isStageActive);
  const nextStage =
    currentIdx >= 0 && currentIdx < stages.length - 1
      ? stages[currentIdx + 1]
      : stages.find((s) => !s.done) ?? null;

  return (
    <div className="shrink-0 border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-3 py-1 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
        {/* 5-Stage Localization Pipeline */}
        <div className="flex flex-wrap items-center gap-0.5">
          {stages.map((item, idx) => {
            const meta = WORKFLOW_STAGE_LABELS[item.stage];
            const isCurrent = isStageActive(item);
            return (
              <div key={item.stage} className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => onNavigate(item.section)}
                  className={`inline-flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 sm:gap-1.5 sm:px-2 ${
                    isCurrent
                      ? 'border-[var(--qg-accent)]/45 bg-[var(--qg-accent)]/12 text-[var(--qg-accent-soft)]'
                      : item.done
                        ? 'border-transparent bg-transparent text-[var(--qg-success)] hover:bg-[var(--qg-elevated)]'
                        : 'border-transparent bg-transparent text-[var(--qg-text-muted)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]'
                  }`}
                >
                  {item.done ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                  ) : (
                    <Circle className="h-2.5 w-2.5 shrink-0 opacity-55" />
                  )}
                  <span className="font-mono text-[10px] tracking-tight">{meta.code}</span>
                  {!advancedMode && <span className="hidden xl:inline">{isKa ? meta.ka : meta.en}</span>}
                </button>
                {idx < stages.length - 1 && (
                  <ChevronRight className="h-3 w-3 text-[var(--qg-text-muted)]/45" />
                )}
              </div>
            );
          })}
        </div>

        {/* Context-Aware Continue + Density/Complexity Toggle */}
        <div className="flex items-center gap-2 shrink-0">
          {nextStage && (
            <button
              type="button"
              onClick={() => onNavigate(nextStage.section)}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2 text-[11px] font-medium text-[var(--qg-text-secondary)] transition-colors hover:border-[var(--qg-accent)]/45 hover:text-[var(--qg-text)] whitespace-nowrap shrink-0"
            >
              <span>
                {isKa ? 'შემდეგი:' : 'Next:'} {isKa ? WORKFLOW_STAGE_LABELS[nextStage.stage].ka : WORKFLOW_STAGE_LABELS[nextStage.stage].en}
              </span>
              <ChevronRight className="h-3 w-3 text-[var(--qg-accent-soft)]" />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleMode}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2 text-[11px] text-[var(--qg-text-muted)] transition-colors hover:text-[var(--qg-text)] whitespace-nowrap shrink-0"
            title={isKa ? 'მარტივი / გამოცდილი რეჟიმის გადართვა' : 'Switch Simplified / Advanced Mode'}
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>
              {advancedMode ? (isKa ? 'გამოცდილი' : 'Advanced') : isKa ? 'მარტივი' : 'Simple'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
