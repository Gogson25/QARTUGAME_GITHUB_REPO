import React, { useEffect } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Upload,
  X,
} from 'lucide-react';
import type { InterfaceLang } from '../shared/types';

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

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const runAndClose = (fn: () => void) => {
    fn();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={isKa ? 'ექსპორტი და იმპორტი' : 'Export & Import'}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--qg-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--qg-accent)]/15 text-[var(--qg-accent)]">
              <ArrowLeftRight className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                {isKa ? 'ექსპორტი / იმპორტი' : 'Export / Import'}
              </h2>
              <p className="text-[11px] text-slate-400 truncate max-w-[300px]">{projectName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-[var(--qg-elevated)] hover:text-white"
            aria-label={isKa ? 'დახურვა' : 'Close'}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-5 p-5">
          {/* Export */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              <Download className="h-3.5 w-3.5 text-[var(--qg-accent)]" />
              <span>{isKa ? 'ექსპორტი' : 'Export'}</span>
              <span className="ml-auto font-mono font-normal text-slate-500">
                {entryCount} {isKa ? 'სტრიქონი' : 'entries'}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => runAndClose(onExportCsv)}
                disabled={entryCount === 0}
                className="flex items-start gap-2.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-left transition-colors hover:border-[var(--qg-accent)]/50 hover:bg-[var(--qg-rail)] disabled:opacity-40"
              >
                <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">CSV (.csv)</div>
                  <div className="text-[11px] text-slate-400">
                    {isKa ? 'Excel / Google Sheets' : 'Excel / spreadsheets'}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onExportPo)}
                disabled={entryCount === 0}
                className="flex items-start gap-2.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-left transition-colors hover:border-[var(--qg-accent)]/50 hover:bg-[var(--qg-rail)] disabled:opacity-40"
              >
                <FileText className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">Gettext (.po)</div>
                  <div className="text-[11px] text-slate-400">
                    {isKa ? 'სტანდარტული CAT ფორმატი' : 'Poedit & CAT editors'}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onExportBundle)}
                className="flex items-start gap-2.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-left transition-colors hover:border-[var(--qg-accent)]/50 hover:bg-[var(--qg-rail)]"
              >
                <FileJson className="mt-0.5 h-4 w-4 shrink-0 text-violet-400" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">Project (.qartuproj)</div>
                  <div className="text-[11px] text-slate-400">
                    {isKa ? 'სრული სარეზერვო ფაილი' : 'Full bundle + glossary'}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onExportGlossary)}
                disabled={glossaryCount === 0}
                className="flex items-start gap-2.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-left transition-colors hover:border-[var(--qg-accent)]/50 hover:bg-[var(--qg-rail)] disabled:opacity-40"
              >
                <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">
                    {isKa ? 'ლექსიკონი (.json)' : 'Glossary (.json)'}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {glossaryCount} {isKa ? 'ტერმინი' : 'terms'}
                  </div>
                </div>
              </button>
            </div>
          </div>

          {/* Import */}
          <div className="space-y-2.5 border-t border-[var(--qg-border)] pt-4">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              <Upload className="h-3.5 w-3.5 text-emerald-400" />
              <span>{isKa ? 'იმპორტი' : 'Import'}</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => runAndClose(onTriggerImportCsv)}
                className="flex items-start gap-2.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-left transition-colors hover:border-emerald-500/50 hover:bg-[var(--qg-rail)]"
              >
                <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">
                    {isKa ? 'თარგმანები (.csv)' : 'Translations (.csv)'}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {isKa ? 'განაახლებს ქართულ ტექსტს' : 'Updates entries by key'}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onTriggerImportGlossary)}
                className="flex items-start gap-2.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-left transition-colors hover:border-emerald-500/50 hover:bg-[var(--qg-rail)]"
              >
                <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">
                    {isKa ? 'ლექსიკონი (.json/.csv)' : 'Glossary (.json/.csv)'}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {isKa ? 'დაამატებს ტერმინებს' : 'Adds locked terms'}
                  </div>
                </div>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
