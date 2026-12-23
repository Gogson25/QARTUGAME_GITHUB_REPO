import { ArrowRight, CheckCircle2, Circle, SlidersHorizontal } from 'lucide-react';
import type { GameFontAsset, GameProject, InterfaceLang, NavSection, TranslationEntry } from '../shared/types';

interface WorkflowGuideBarProps {
  lang: InterfaceLang;
  currentSection: NavSection;
  project: GameProject | null;
  entries: TranslationEntry[];
  fonts: GameFontAsset[];
  hasExtractedArchive: boolean;
  onNavigate: (section: NavSection) => void;
  onSwitchToAdvanced: () => void;
}

interface StepDef {
  id: NavSection;
  labelKa: string;
  labelEn: string;
  tipKa: string;
  tipEn: string;
  done: boolean;
}

export function WorkflowGuideBar({
  lang,
  currentSection,
  project,
  entries,
  fonts,
  hasExtractedArchive,
  onNavigate,
  onSwitchToAdvanced,
}: WorkflowGuideBarProps) {
  const isKa = lang === 'ka';
  const hasProject = Boolean(project);
  const hasEntries = entries.length > 0;
  const translatedCount = entries.filter((e) => e.status === 'translated' || e.status === 'verified').length;
  const errorCount = entries.filter((e) => e.validationWarnings.some((w) => w.severity === 'error')).length;
  const fontsReady =
    fonts.length === 0 || fonts.every((f) => f.hasGeorgianGlyphs || Boolean(f.replacementFontId));
  const buildReady = hasEntries && translatedCount > 0 && errorCount === 0;

  const steps: StepDef[] = [
    {
      id: 'games',
      labelKa: '1. თამაში',
      labelEn: '1. Game',
      tipKa: 'აირჩიეთ UE4/UE5 თამაშის საქაღალდე ან იმპორტირებული პროექტი.',
      tipEn: 'Select or import an Unreal Engine 4/5 game folder or file.',
      done: hasProject,
    },
    {
      id: 'archives',
      labelKa: '2. არქივი',
      labelEn: '2. Archive',
      tipKa: 'გახსენით .pak/.utoc, მონიშნეთ ლოკალიზაციის ფაილები და დააჭირეთ „ამოღება და იმპორტი“.',
      tipEn: 'Open a .pak/.utoc archive, select localizable files, and click Extract & Import.',
      done: hasExtractedArchive || hasEntries,
    },
    {
      id: 'translation',
      labelKa: '3. თარგმნა',
      labelEn: '3. Translate',
      tipKa: 'თარგმნეთ ტექსტი ქართულად და გაასწორეთ წითელი ცვლადების შეცდომები.',
      tipEn: 'Translate strings into Georgian and resolve any protected-token errors.',
      done: buildReady,
    },
    {
      id: 'fonts',
      labelKa: '4. ფონტები',
      labelEn: '4. Fonts',
      tipKa: 'შეამოწმეთ, შეიცავს თუ არა თამაშის ფონტი ქართულ სიმბოლოებს (მხედრული/მთავრული).',
      tipEn: 'Verify game fonts cover Georgian glyphs so text does not render as tofu boxes.',
      done: hasProject && fontsReady && fonts.length > 0,
    },
    {
      id: 'build',
      labelKa: '5. აგება',
      labelEn: '5. Build',
      tipKa: 'გაიარეთ ვალიდაცია და ააგეთ ქართული პაჩი SHA-256 სარეზერვო ასლით.',
      tipEn: 'Pass strict pre-build validation and compile the Georgian patch with backup.',
      done: project?.status === 'built' || project?.status === 'installed' || project?.status === 'tested_in_game',
    },
  ];

  const activeStep = steps.find((s) => s.id === currentSection) ?? steps.find((s) => !s.done) ?? steps[0];

  return (
    <div className="border-b border-[var(--qg-border)] bg-[var(--qg-canvas)]/95 px-5 py-2.5">
      <div className="mx-auto flex max-w-[1380px] flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {steps.map((step, idx) => {
              const isCurrent = step.id === currentSection;
              return (
                <div key={step.id} className="flex items-center gap-1.5">
                  <button
                    onClick={() => onNavigate(step.id)}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      isCurrent
                        ? 'border-[var(--qg-accent)]/60 bg-[var(--qg-accent)]/15 text-[var(--qg-accent)]'
                        : step.done
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                          : 'border-[var(--qg-border)] bg-[var(--qg-rail)] text-slate-400 hover:border-[var(--qg-border-strong)] hover:text-slate-200'
                    }`}
                  >
                    {step.done ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                    ) : (
                      <Circle className="h-3 w-3 shrink-0 opacity-60" />
                    )}
                    <span className="whitespace-nowrap">{isKa ? step.labelKa : step.labelEn}</span>
                  </button>
                  {idx < steps.length - 1 && <ArrowRight className="h-3 w-3 text-slate-600" />}
                </div>
              );
            })}
          </div>

          <button
            onClick={onSwitchToAdvanced}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--qg-border)] px-2 py-1 text-[11px] text-slate-400 hover:bg-[var(--qg-surface)] hover:text-white"
            title={isKa ? 'გამოცდილ რეჟიმზე გადასვლა' : 'Hide beginner workflow guide'}
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>{isKa ? 'გამოცდილი რეჟიმი' : 'Advanced Mode'}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>
            <strong className="text-slate-200">{isKa ? 'ნაბიჯის რჩევა:' : 'Next tip:'}</strong>{' '}
            {isKa ? activeStep.tipKa : activeStep.tipEn}
          </span>
          {errorCount > 0 && currentSection !== 'translation' && (
            <button
              onClick={() => onNavigate('build')}
              className="font-medium text-red-300 hover:underline"
            >
              {isKa
                ? `${errorCount} ბლოკირების შეცდომაა — იხილეთ ვალიდაცია →`
                : `${errorCount} blocking error(s) — review validation →`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
