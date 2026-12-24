import {
  ArrowLeftRight,
  BookOpen,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Upload,
} from 'lucide-react';
import type { InterfaceLang } from '../shared/types';
import { ModalShell } from './ui/Primitives';

interface ExpImpModalProps {
  open: boolean;
  lang: InterfaceLang;
  projectName: string;
  entryCount: number;
  glossaryCount: number;
  onClose: () => void;
  onExportCsv: () => void;
  onExportPo: () => void;
  onExportBundle: () => void;
  onExportGlossary: () => void;
  onTriggerImportCsv: () => void;
  onTriggerImportGlossary: () => void;
}

export function ExpImpModal({
  open,
  lang,
  projectName,
  entryCount,
  glossaryCount,
  onClose,
  onExportCsv,
  onExportPo,
  onExportBundle,
  onExportGlossary,
  onTriggerImportCsv,
  onTriggerImportGlossary,
}: ExpImpModalProps) {
  const isKa = lang === 'ka';

  const runAndClose = (fn: () => void) => {
    fn();
    onClose();
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      maxWidth="max-w-lg"
      icon={<ArrowLeftRight className="h-4 w-4" />}
      title={isKa ? 'ექსპორტი / იმპორტი' : 'Export & Import'}
      subtitle={projectName}
    >
      <div className="space-y-5">
        {/* Export */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--qg-text-secondary)]">
            <span className="flex items-center gap-1.5">
              <Download className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
              <span>{isKa ? 'ექსპორტი' : 'Export'}</span>
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[var(--qg-text-muted)]">
              {entryCount.toLocaleString()} {isKa ? 'სტრიქონი' : 'entries'}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => runAndClose(onExportCsv)}
              disabled={entryCount === 0}
              className="flex items-start gap-2.5 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-left transition-colors hover:border-[var(--qg-accent)]/50 hover:bg-[var(--qg-elevated)] disabled:opacity-40"
            >
              <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-[var(--qg-success)]" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--qg-text)]">CSV (.csv)</div>
                <div className="text-[11px] text-[var(--qg-text-muted)]">
                  {isKa ? 'Excel / Google Sheets' : 'Excel / spreadsheets'}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => runAndClose(onExportPo)}
              disabled={entryCount === 0}
              className="flex items-start gap-2.5 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-left transition-colors hover:border-[var(--qg-accent)]/50 hover:bg-[var(--qg-elevated)] disabled:opacity-40"
            >
              <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--qg-accent-soft)]" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--qg-text)]">Gettext (.po)</div>
                <div className="text-[11px] text-[var(--qg-text-muted)]">
                  {isKa ? 'სტანდარტული CAT ფორმატი' : 'Poedit & CAT editors'}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => runAndClose(onExportBundle)}
              className="flex items-start gap-2.5 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-left transition-colors hover:border-[var(--qg-accent)]/50 hover:bg-[var(--qg-elevated)]"
            >
              <FileJson className="mt-0.5 h-4 w-4 shrink-0 text-[var(--qg-accent)]" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--qg-text)]">Project (.qartuproj)</div>
                <div className="text-[11px] text-[var(--qg-text-muted)]">
                  {isKa ? 'სრული სარეზერვო ფაილი' : 'Full bundle + glossary'}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => runAndClose(onExportGlossary)}
              disabled={glossaryCount === 0}
              className="flex items-start gap-2.5 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-left transition-colors hover:border-[var(--qg-accent)]/50 hover:bg-[var(--qg-elevated)] disabled:opacity-40"
            >
              <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-[var(--qg-warning)]" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--qg-text)]">
                  {isKa ? 'ლექსიკონი (.json)' : 'Glossary (.json)'}
                </div>
                <div className="text-[11px] tabular-nums text-[var(--qg-text-muted)]">
                  {glossaryCount} {isKa ? 'ტერმინი' : 'terms'}
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Import */}
        <div className="space-y-2.5 border-t border-[var(--qg-border)] pt-4">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--qg-text-secondary)]">
            <Upload className="h-3.5 w-3.5 text-[var(--qg-success)]" />
            <span>{isKa ? 'იმპორტი' : 'Import'}</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => runAndClose(onTriggerImportCsv)}
              className="flex items-start gap-2.5 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-left transition-colors hover:border-[var(--qg-success)]/50 hover:bg-[var(--qg-elevated)]"
            >
              <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-[var(--qg-success)]" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--qg-text)]">
                  {isKa ? 'თარგმანები (.csv)' : 'Translations (.csv)'}
                </div>
                <div className="text-[11px] text-[var(--qg-text-muted)]">
                  {isKa ? 'განაახლებს ქართულ ტექსტს' : 'Updates entries by key'}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => runAndClose(onTriggerImportGlossary)}
              className="flex items-start gap-2.5 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-left transition-colors hover:border-[var(--qg-success)]/50 hover:bg-[var(--qg-elevated)]"
            >
              <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-[var(--qg-warning)]" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--qg-text)]">
                  {isKa ? 'ლექსიკონი (.json/.csv)' : 'Glossary (.json/.csv)'}
                </div>
                <div className="text-[11px] text-[var(--qg-text-muted)]">
                  {isKa ? 'დაამატებს ტერმინებს' : 'Adds locked terms'}
                </div>
              </div>
            </button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
