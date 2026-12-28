import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileArchive,
  FolderOpen,
  HelpCircle,
  Play,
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
import {
  Button,
  EmptyState,
  IconButton,
  InlineNotice,
  ModalShell,
  PageHeader,
  Panel,
  SegmentedControl,
  StatusText,
} from '../components/ui/Primitives';
import { InfoPopover } from '../components/ui/InfoPopover';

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
  const [logsInfo, setLogsInfo] = useState<{ logsDir: string; fileCount: number; totalBytes: number } | null>(null);

  useEffect(() => {
    if (!isDesktop || !window.qartuAPI?.diagGetLogsInfo) return;
    let mounted = true;
    void window.qartuAPI
      .diagGetLogsInfo()
      .then((info) => {
        if (mounted) setLogsInfo(info);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [isDesktop]);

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

  const handleExportZip = async () => {
    if (!isDesktop || !window.qartuAPI?.diagExportZip) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await window.qartuAPI.diagExportZip(project?.id);
      if (!res.filePath) return;
      setNotice({
        ok: true,
        text: isKa
          ? `დიაგნოსტიკის ZIP არქივი შენახულია (საიდუმლოებები გასუფთავებულია): ${res.filePath}`
          : `Diagnostic ZIP exported (secrets redacted): ${res.filePath}`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : isKa ? 'ZIP ექსპორტი ვერ მოხერხდა.' : 'Failed to export diagnostic ZIP.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleOpenLogsDir = async () => {
    if (!isDesktop || !window.qartuAPI?.diagOpenLogsDir) return;
    await window.qartuAPI.diagOpenLogsDir();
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
        tone: 'success' as const,
        icon: <CheckCircle2 className="h-3.5 w-3.5 text-[var(--qg-success)]" />,
      };
    }
    if (status === 'warning') {
      return {
        label: isKa ? 'გაფრთხილება' : 'Warning',
        tone: 'warning' as const,
        icon: <AlertTriangle className="h-3.5 w-3.5 text-[var(--qg-warning)]" />,
      };
    }
    if (status === 'failed') {
      return {
        label: isKa ? 'ჩავარდნილი' : 'Failed',
        tone: 'error' as const,
        icon: <XCircle className="h-3.5 w-3.5 text-[var(--qg-error)]" />,
      };
    }
    return {
      label: isKa ? 'არ შემოწმებულა' : 'Not Tested',
      tone: 'neutral' as const,
      icon: <HelpCircle className="h-3.5 w-3.5 text-[var(--qg-text-muted)]" />,
    };
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 p-6 lg:p-8">
      <PageHeader
        title={isKa ? 'ერთ-კლიკიანი სისტემის დიაგნოსტიკა' : 'One-Click System Diagnostics'}
        subtitle={
          isKa
            ? 'მონაცემთა ბაზის მთლიანობა, ინსტრუმენტები, Gemini API, ფონტები, სარეზერვო ასლები და პაჩის მზადყოფნა.'
            : 'Verifies database integrity, dependencies, Gemini connectivity, Georgian fonts, backups, and patch readiness.'
        }
        actions={
          <>
            {isDesktop && (
              <span className="inline-flex items-center gap-1">
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<FileArchive className="h-3.5 w-3.5" />}
                  onClick={() => void handleExportZip()}
                  disabled={busy}
                >
                  {isKa ? 'დიაგნოსტიკის ZIP' : 'Export ZIP Report'}
                </Button>
                <InfoPopover
                  lang={lang}
                  titleKa="დიაგნოსტიკის ZIP რეპორტი"
                  titleEn="Diagnostic ZIP Report"
                  whatKa="ქმნის ZIP არქივს ბოლო სესიის სტრუქტურირებული ჟურნალებით და სისტემის ინფორმაციით."
                  whatEn="Bundles recent structured session logs and system info into a shareable ZIP."
                  whyKa="API გასაღებები, AES გასაღებები და მომხმარებლის საქაღალდის სახელები ავტომატურად იშლება."
                  whyEn="API keys, AES keys, tokens, and home paths are automatically redacted."
                />
              </span>
            )}
            {isDesktop && (
              <Button
                variant="ghost"
                size="sm"
                leftIcon={<FolderOpen className="h-3.5 w-3.5" />}
                onClick={() => void handleOpenLogsDir()}
              >
                {isKa ? 'ჟურნალები' : 'Logs Folder'}
              </Button>
            )}
            {report && (
              <Button variant="secondary" size="sm" leftIcon={<Download className="h-3.5 w-3.5" />} onClick={() => void handleExport()}>
                {isKa ? 'რეპორტის ექსპორტი' : 'Export JSON'}
              </Button>
            )}
            <Button
              variant="subtle"
              size="sm"
              leftIcon={<Sparkles className="h-3.5 w-3.5" />}
              onClick={() => void handleRun(true)}
              disabled={busy}
            >
              {isKa ? 'შემოწმება + ცოცხალი Gemini' : 'Check + Live Gemini'}
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Play className="h-3.5 w-3.5" />}
              onClick={() => void handleRun(false)}
              disabled={busy}
            >
              {busy ? (isKa ? 'მოწმდება…' : 'Running…') : isKa ? 'სრული დიაგნოსტიკა' : 'Run Diagnostics'}
            </Button>
          </>
        }
      />

      {isDesktop && logsInfo && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)]/70 px-3.5 py-2 text-[11px] text-[var(--qg-text-muted)]">
          <span>
            {isKa
              ? `სტრუქტურირებული ჟურნალები: ${logsInfo.fileCount} ფაილი (${(logsInfo.totalBytes / 1024).toFixed(1)} KB)`
              : `Structured session logs: ${logsInfo.fileCount} file(s) (${(logsInfo.totalBytes / 1024).toFixed(1)} KB)`}
          </span>
          <span className="truncate font-mono text-[10.5px]">{logsInfo.logsDir}</span>
        </div>
      )}

      {notice && <InlineNotice tone={notice.ok ? 'success' : 'error'}>{notice.text}</InlineNotice>}

      <ModalShell
        open={Boolean(repairConfirm)}
        onClose={() => setRepairConfirm(null)}
        title={isKa ? 'უსაფრთხო გამოსწორების დადასტურება' : 'Confirm Safe Repair Action'}
        subtitle={repairConfirm?.label}
        icon={<Wrench className="h-4 w-4" />}
        maxWidth="max-w-md"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setRepairConfirm(null)}>
              {isKa ? 'გაუქმება' : 'Cancel'}
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Wrench className="h-3.5 w-3.5" />}
              onClick={() => repairConfirm && void handleRepair(repairConfirm.actionId)}
            >
              {isKa ? 'გამოსწორების გაშვება' : 'Run Repair'}
            </Button>
          </>
        }
      >
        <p className="text-xs leading-relaxed text-[var(--qg-text-secondary)]">
          {isKa
            ? `დაადასტურეთ უსაფრთხო გამოსწორების გაშვება: ${repairConfirm?.label ?? ''}`
            : `Run automated repair action: ${repairConfirm?.label ?? ''}`}
        </p>
      </ModalShell>

      {!report ? (
        <EmptyState
          icon={<Wrench className="h-5 w-5" />}
          title={isKa ? 'დიაგნოსტიკა ჯერ არ გაშვებულა' : 'Ready to inspect workspace & tools'}
          description={
            isKa
              ? 'დააჭირეთ „სრული დიაგნოსტიკა“ ბაზის, არქივის ინსტრუმენტების, ფონტების და ბილდის შესამოწმებლად.'
              : 'Click Run Diagnostics to execute real health checks across storage, external tools, fonts, and build readiness.'
          }
          action={
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Play className="h-3.5 w-3.5" />}
              onClick={() => void handleRun(false)}
              disabled={busy}
            >
              {isKa ? 'სრული დიაგნოსტიკა' : 'Run Diagnostics'}
            </Button>
          }
        />
      ) : (
        <>
          <Panel className="flex flex-wrap items-center justify-between gap-3 p-3.5">
            <SegmentedControl
              value={filter}
              onChange={setFilter}
              options={[
                { id: 'all', label: isKa ? 'ყველა' : 'All', count: report.totalChecks },
                { id: 'failed', label: isKa ? 'ჩავარდნილი' : 'Failed', count: report.failedCount },
                { id: 'warning', label: isKa ? 'გაფრთხილება' : 'Warning', count: report.warningCount },
                { id: 'passed', label: isKa ? 'წარმატებული' : 'Passed', count: report.passedCount },
                { id: 'not_tested', label: isKa ? 'შეუმოწმ.' : 'Not Tested', count: report.notTestedCount },
              ]}
            />
            <span className="font-mono text-[11px] text-[var(--qg-text-muted)] tabular-nums">
              {new Date(report.generatedAt).toLocaleString()}
            </span>
          </Panel>

          <div className="space-y-2.5">
            {filteredChecks.map((item) => {
              const meta = statusMeta(item.status);
              const isOpen = expandedIds.has(item.id);
              return (
                <Panel key={item.id} className="p-4 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <StatusText tone={meta.tone} icon={meta.icon}>
                          {meta.label}
                        </StatusText>
                        <span aria-hidden="true" className="text-[var(--qg-text-muted)]">·</span>
                        <span className="font-semibold text-[var(--qg-text)]">
                          {isKa ? item.titleKa : item.titleEn}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed text-[var(--qg-text-secondary)]">
                        {isKa ? item.explanationKa : item.explanationEn}
                      </p>
                      <div className="grid gap-1.5 pt-1 text-[11px] text-[var(--qg-text-muted)] sm:grid-cols-2">
                        <span>
                          <strong className="font-medium text-[var(--qg-text-secondary)]">
                            {isKa ? 'მნიშვნელობა:' : 'Why it matters:'}
                          </strong>{' '}
                          {isKa ? item.impactKa : item.impactEn}
                        </span>
                        <span>
                          <strong className="font-medium text-[var(--qg-text-secondary)]">
                            {isKa ? 'გამოსწორება:' : 'How to fix:'}
                          </strong>{' '}
                          {isKa ? item.remediationKa : item.remediationEn}
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {item.repairActionId && (
                        <Button
                          variant="subtle"
                          size="xs"
                          leftIcon={<Wrench className="h-3 w-3" />}
                          disabled={busy}
                          onClick={() => {
                            const label = (isKa ? item.repairLabelKa : item.repairLabelEn) || 'Repair';
                            if (item.requiresConfirmation) {
                              setRepairConfirm({ actionId: item.repairActionId!, label });
                            } else {
                              void handleRepair(item.repairActionId!);
                            }
                          }}
                        >
                          {isKa ? item.repairLabelKa : item.repairLabelEn}
                        </Button>
                      )}
                      {item.technicalDetail && (
                        <IconButton
                          size="xs"
                          onClick={() => toggleExpand(item.id)}
                          title={isKa ? 'ტექნიკური დეტალები' : 'Technical details'}
                          active={isOpen}
                        >
                          {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        </IconButton>
                      )}
                    </div>
                  </div>
                  {isOpen && item.technicalDetail && (
                    <pre className="mt-3 overflow-x-auto rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 font-mono text-[11px] leading-relaxed text-[var(--qg-text-secondary)]">
                      {item.technicalDetail}
                    </pre>
                  )}
                </Panel>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
