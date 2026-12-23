import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  HelpCircle,
  Play,
  ShieldAlert,
  Sparkles,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {
  DiagnosticCheckStatus,
  DiagnosticReportSummary,
  GameFontAsset,
  GameProject,
  InterfaceLang,
  TranslationEntry,
} from '../shared/types';
import { triggerFileDownload } from '../shared/fileFormats';

interface DiagnosticsViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  project: GameProject | null;
  entries: TranslationEntry[];
  fonts: GameFontAsset[];
  report: DiagnosticReportSummary | null;
  onRunDiagnostics: (testLiveGemini: boolean) => Promise<DiagnosticReportSummary>;
  onRunRepair: (actionId: string) => Promise<{ ok: boolean; messageKa: string; messageEn: string }>;
}

export function DiagnosticsView({
  lang,
  isDesktop,
  project,
  report,
  onRunDiagnostics,
  onRunRepair,
}: DiagnosticsViewProps) {
  const isKa = lang === 'ka';
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<'all' | DiagnosticCheckStatus>('all');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [repairConfirm, setRepairConfirm] = useState<{ actionId: string; label: string } | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const handleRun = async (testLiveGemini: boolean) => {
    setBusy(true);
    setNotice(null);
    try {
      await onRunDiagnostics(testLiveGemini);
    } finally {
      setBusy(false);
    }
  };

  const handleRepair = async (actionId: string) => {
    setBusy(true);
    setRepairConfirm(null);
    setNotice(null);
    try {
      const res = await onRunRepair(actionId);
      setNotice({ ok: res.ok, text: isKa ? res.messageKa : res.messageEn });
      await onRunDiagnostics(false);
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async () => {
    if (isDesktop && window.qartuAPI) {
      const res = await window.qartuAPI.exportDiagnosticReport(project?.id);
      if (res.filePath) {
        setNotice({
          ok: true,
          text: isKa ? `დიაგნოსტიკის რეპორტი შენახულია: ${res.filePath}` : `Exported report: ${res.filePath}`,
        });
      }
      return;
    }
    if (report) {
      triggerFileDownload(
        `qartugame-diagnostics-${Date.now()}.json`,
        JSON.stringify(report, null, 2),
        'application/json',
      );
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const filteredChecks = report
    ? report.checks.filter((c) => (filter === 'all' ? true : c.status === filter))
    : [];

  const statusMeta = (status: DiagnosticCheckStatus) => {
    if (status === 'passed') {
      return {
        label: isKa ? 'წარმატებული' : 'Passed',
        icon: <CheckCircle2 className="h-4 w-4 text-emerald-400" />,
        cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
      };
    }
    if (status === 'warning') {
      return {
        label: isKa ? 'გაფრთხილება' : 'Warning',
        icon: <AlertTriangle className="h-4 w-4 text-amber-400" />,
        cls: 'border-amber-500/35 bg-amber-500/10 text-amber-200',
      };
    }
    if (status === 'failed') {
      return {
        label: isKa ? 'ჩავარდნილი' : 'Failed',
        icon: <XCircle className="h-4 w-4 text-red-400" />,
        cls: 'border-red-500/40 bg-red-500/10 text-red-200',
      };
    }
    return {
      label: isKa ? 'არ შემოწმებულა' : 'Not Tested',
      icon: <HelpCircle className="h-4 w-4 text-[var(--qg-text-muted)]" />,
      cls: 'border-[var(--qg-border)] bg-[var(--qg-surface)] text-[var(--qg-text-muted)]',
    };
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[var(--qg-text)]">
            {isKa ? 'ერთ-კლიკიანი სისტემის დიაგნოსტიკა' : 'One-Click System Diagnostics'}
          </h1>
          <p className="mt-1 text-xs text-[var(--qg-text-muted)]">
            {isKa
              ? 'მონაცემთა ბაზის მთლიანობა, ინსტრუმენტები, Gemini API, ფონტები, სარეზერვო ასლები და პაჩის მზადყოფნა.'
              : 'Verifies database integrity, dependencies, Gemini connectivity, Georgian fonts, backups, and patch readiness.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {report && (
            <button
              type="button"
              onClick={() => void handleExport()}
              className="qg-btn-ghost inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{isKa ? 'რეპორტის ექსპორტი' : 'Export JSON'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleRun(false)}
            disabled={busy}
            className="qg-btn-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{busy ? (isKa ? 'მოწმდება…' : 'Running…') : isKa ? 'სრული დიაგნოსტიკა' : 'Run Diagnostics'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleRun(true)}
            disabled={busy}
            className="qg-btn-ghost inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium text-[var(--qg-accent-soft)]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isKa ? 'შემოწმება + ცოცხალი Gemini' : 'Check + Live Gemini'}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs ${
            notice.ok
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
              : 'border-red-500/40 bg-red-500/10 text-red-200'
          }`}
        >
          {notice.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <ShieldAlert className="h-4 w-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {repairConfirm && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-100">
          <span>
            {isKa
              ? `დაადასტურეთ უსაფრთხო გამოსწორების გაშვება: ${repairConfirm.label}`
              : `Confirm safe repair action: ${repairConfirm.label}`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRepairConfirm(null)}
              className="qg-btn-ghost rounded px-3 py-1.5"
            >
              {isKa ? 'გაუქმება' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={() => void handleRepair(repairConfirm.actionId)}
              className="rounded bg-amber-500 px-3 py-1.5 font-semibold text-[#101119]"
            >
              {isKa ? 'გამოსწორების გაშვება' : 'Run Repair'}
            </button>
          </div>
        </div>
      )}

      {!report ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-12 text-center">
          <Wrench className="mb-3 h-10 w-10 text-[var(--qg-accent-soft)] opacity-80" />
          <h2 className="text-sm font-semibold text-[var(--qg-text)]">
            {isKa ? 'დიაგნოსტიკა ჯერ არ გაშვებულა' : 'Ready to inspect workspace & tools'}
          </h2>
          <p className="mt-1 max-w-md text-xs text-[var(--qg-text-muted)]">
            {isKa
              ? 'დააჭირეთ „სრული დიაგნოსტიკა“ ბაზის, არქივის ინსტრუმენტების, ფონტების და ბილდის შესამოწმებლად.'
              : 'Click Run Diagnostics to execute real health checks across storage, external tools, fonts, and build readiness.'}
          </p>
        </div>
      ) : (
        <>
          {/* Summary KPI & Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-4">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: `${isKa ? 'ყველა' : 'All'} (${report.totalChecks})` },
                  { id: 'failed', label: `${isKa ? 'ჩავარდნილი' : 'Failed'} (${report.failedCount})` },
                  { id: 'warning', label: `${isKa ? 'გაფრთხილება' : 'Warning'} (${report.warningCount})` },
                  { id: 'passed', label: `${isKa ? 'წარმატებული' : 'Passed'} (${report.passedCount})` },
                  { id: 'not_tested', label: `${isKa ? 'შეუმოწმ.' : 'Not Tested'} (${report.notTestedCount})` },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    filter === item.id
                      ? 'border-[var(--qg-accent)]/50 bg-[var(--qg-accent)]/15 text-[var(--qg-accent-soft)]'
                      : 'border-[var(--qg-border)] bg-[var(--qg-canvas)] text-[var(--qg-text-secondary)] hover:text-[var(--qg-text)]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-[var(--qg-text-muted)]">
              {new Date(report.generatedAt).toLocaleString()}
            </span>
          </div>

          {/* Diagnostic Checks List */}
          <div className="space-y-3">
            {filteredChecks.map((item) => {
              const meta = statusMeta(item.status);
              const isOpen = expandedIds.has(item.id);
              return (
                <div
                  key={item.id}
                  className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-4 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <div className="mt-0.5 shrink-0">{meta.icon}</div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[var(--qg-text)]">
                            {isKa ? item.titleKa : item.titleEn}
                          </span>
                          <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${meta.cls}`}>
                            {meta.label}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--qg-text-secondary)]">
                          {isKa ? item.explanationKa : item.explanationEn}
                        </p>
                        <div className="grid gap-1 pt-1 text-[11px] text-[var(--qg-text-muted)] sm:grid-cols-2">
                          <span>
                            <strong className="text-[var(--qg-text-secondary)]">
                              {isKa ? 'მნიშვნელობა:' : 'Why it matters:'}
                            </strong>{' '}
                            {isKa ? item.impactKa : item.impactEn}
                          </span>
                          <span>
                            <strong className="text-[var(--qg-text-secondary)]">
                              {isKa ? 'გამოსწორება:' : 'How to fix:'}
                            </strong>{' '}
                            {isKa ? item.remediationKa : item.remediationEn}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {item.repairActionId && (
                        <button
                          type="button"
                          onClick={() => {
                            const label = (isKa ? item.repairLabelKa : item.repairLabelEn) || 'Repair';
                            if (item.requiresConfirmation) {
                              setRepairConfirm({ actionId: item.repairActionId!, label });
                            } else {
                              void handleRepair(item.repairActionId!);
                            }
                          }}
                          disabled={busy}
                          className="qg-btn-ghost inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-medium text-[var(--qg-accent-soft)]"
                        >
                          <Wrench className="h-3 w-3" />
                          <span>{isKa ? item.repairLabelKa : item.repairLabelEn}</span>
                        </button>
                      )}
                      {item.technicalDetail && (
                        <button
                          type="button"
                          onClick={() => toggleExpand(item.id)}
                          className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-1.5 text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
                          title={isKa ? 'ტექნიკური დეტალები' : 'Technical details'}
                        >
                          {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        </button>
                      )}
                    </div>
                  </div>
                  {isOpen && item.technicalDetail && (
                    <pre className="mt-3 overflow-x-auto rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2.5 font-mono text-[10px] text-[var(--qg-text-secondary)]">
                      {item.technicalDetail}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
