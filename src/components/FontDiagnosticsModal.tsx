import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, MapPin, ShieldAlert, Subtitles, XCircle } from 'lucide-react';
import { Button, ModalShell, SearchInput } from './ui/Primitives';
import type {
  FontDiagnosticIssue,
  FontDiagnosticsReport,
  FontScreenUsageEntry,
  InterfaceLang,
} from '../shared/types';

interface FontDiagnosticsModalProps {
  open: boolean;
  onClose: () => void;
  lang: InterfaceLang;
  report: FontDiagnosticsReport;
  initialTab?: 'issues' | 'screens' | 'subtitle';
  onJumpToFont: (fontId: string) => void;
}

export function FontDiagnosticsModal({
  open,
  onClose,
  lang,
  report,
  initialTab = 'issues',
  onJumpToFont,
}: FontDiagnosticsModalProps) {
  const isKa = lang === 'ka';
  const [activeTab, setActiveTab] = useState<'issues' | 'screens' | 'subtitle'>(initialTab);
  const [severityFilter, setSeverityFilter] = useState<'all' | 'error' | 'warning' | 'info'>('all');
  const [query, setQuery] = useState('');

  React.useEffect(() => {
    if (open) setActiveTab(initialTab);
  }, [open, initialTab]);

  const filteredIssues = useMemo(() => {
    const q = query.trim().toLowerCase();
    return report.issues.filter((issue) => {
      if (severityFilter !== 'all' && issue.severity !== severityFilter) return false;
      if (q) {
        const hay = `${issue.fontName} ${issue.assetPath} ${issue.problemEn} ${issue.problemKa} ${issue.evidence}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [report.issues, severityFilter, query]);

  const severityIcon = (sev: FontDiagnosticIssue['severity']) => {
    if (sev === 'error') return <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />;
    if (sev === 'warning') return <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />;
    return <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--qg-accent-soft)]" />;
  };

  const screenStatusClass = (status: FontScreenUsageEntry['status']) => {
    if (status === 'covered') return 'text-emerald-400';
    if (status === 'partial') return 'text-amber-400';
    if (status === 'unreplaced') return 'text-red-400';
    return 'text-[var(--qg-text-muted)]';
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={isKa ? 'ფონტების ერთი-დაჭერით დიაგნოსტიკა' : 'One-Click Font Diagnostics'}
      subtitle={
        isKa
          ? `${report.errorCount} შეცდომა · ${report.warningCount} გაფრთხილება · ${report.infoCount} შენიშვნა`
          : `${report.errorCount} errors · ${report.warningCount} warnings · ${report.infoCount} info`
      }
      icon={<ShieldAlert className="h-4 w-4 text-[var(--qg-accent-soft)]" />}
      maxWidth="max-w-4xl"
      footer={
        <div className="flex w-full items-center justify-between gap-2 text-[11px] text-[var(--qg-text-muted)]">
          <span className="tabular-nums">
            {isKa
              ? `აღმოჩენილი: ${report.breakdown.total} · თამაშის: ${report.breakdown.gameFonts} · ძრავის: ${report.breakdown.engineFonts} · Composite: ${report.breakdown.compositeFont}`
              : `Discovered: ${report.breakdown.total} · Game: ${report.breakdown.gameFonts} · Engine: ${report.breakdown.engineFonts} · Composite: ${report.breakdown.compositeFont}`}
          </span>
          <Button variant="secondary" size="sm" onClick={onClose}>
            {isKa ? 'დახურვა' : 'Close'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Tabs */}
        <div className="flex flex-wrap items-center gap-1 border-b border-[var(--qg-border)] pb-2">
          <button
            type="button"
            onClick={() => setActiveTab('issues')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'issues'
                ? 'bg-[var(--qg-elevated)] text-[var(--qg-text)]'
                : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-canvas)] hover:text-[var(--qg-text)]'
            }`}
          >
            {isKa ? `პრობლემები (${report.issues.length})` : `Issues (${report.issues.length})`}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('subtitle')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'subtitle'
                ? 'bg-[var(--qg-elevated)] text-[var(--qg-text)]'
                : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-canvas)] hover:text-[var(--qg-text)]'
            }`}
          >
            <Subtitles className="h-3.5 w-3.5" />
            <span>
              {isKa ? 'სუბტიტრების აუდიტი' : 'Subtitle Audit'}
              {report.subtitleAudit.findings.length > 0 ? ` (${report.subtitleAudit.findings.length})` : ''}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('screens')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'screens'
                ? 'bg-[var(--qg-elevated)] text-[var(--qg-text)]'
                : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-canvas)] hover:text-[var(--qg-text)]'
            }`}
          >
            <MapPin className="h-3.5 w-3.5" />
            <span>{isKa ? `ეკრანების რუკა (${report.screenUsage.length})` : `Screen Usage Map (${report.screenUsage.length})`}</span>
          </button>
        </div>

        {/* ISSUES TAB */}
        {activeTab === 'issues' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-[220px] flex-1">
                <SearchInput
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onClear={() => setQuery('')}
                  placeholder={isKa ? 'ფილტრი ფონტით ან შეცდომით…' : 'Filter issues by font or path…'}
                />
              </div>
              <div className="flex items-center gap-1">
                {(['all', 'error', 'warning', 'info'] as const).map((sev) => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setSeverityFilter(sev)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition-colors ${
                      severityFilter === sev
                        ? 'bg-[var(--qg-elevated)] text-[var(--qg-text)]'
                        : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-canvas)]'
                    }`}
                  >
                    {sev}
                  </button>
                ))}
              </div>
            </div>

            {filteredIssues.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{isKa ? 'ამ ფილტრით პრობლემები არ მოიძებნა.' : 'No diagnostic issues match this filter.'}</span>
              </div>
            ) : (
              <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                {filteredIssues.map((issue) => (
                  <div
                    key={issue.id}
                    className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-2.5">
                        {severityIcon(issue.severity)}
                        <div className="min-w-0 space-y-1">
                          <div className="font-semibold text-[var(--qg-text)]">
                            {isKa ? issue.problemKa : issue.problemEn}
                          </div>
                          <div className="truncate font-mono text-[10px] text-[var(--qg-text-muted)]" title={issue.evidence}>
                            {issue.assetPath} · {issue.evidence}
                          </div>
                          <div className="text-[11px] text-[var(--qg-text-secondary)]">
                            {isKa ? issue.recommendationKa : issue.recommendationEn}
                          </div>
                        </div>
                      </div>
                      {issue.fontId && (
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => {
                            onJumpToFont(issue.fontId!);
                            onClose();
                          }}
                        >
                          {isKa ? 'ფონტზე გადასვლა' : 'Inspect'}
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* SUBTITLE AUDIT TAB */}
        {activeTab === 'subtitle' && (
          <div className="space-y-3 text-xs">
            <div
              className={`rounded-lg border p-3.5 ${
                report.subtitleAudit.status === 'error'
                  ? 'border-red-500/35 bg-red-500/10 text-red-200'
                  : report.subtitleAudit.status === 'warning'
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
              }`}
            >
              <div className="font-semibold">
                {isKa ? report.subtitleAudit.summaryKa : report.subtitleAudit.summaryEn}
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
                <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'სუბტიტრების ფონტები' : 'Subtitle Fonts'}</div>
                <div className="mt-1 font-mono text-base font-semibold text-[var(--qg-text)] tabular-nums">
                  {report.subtitleAudit.subtitleFontCount}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
                <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'ჩაუნაცვლებელი' : 'Unreplaced'}</div>
                <div className={`mt-1 font-mono text-base font-semibold tabular-nums ${report.subtitleAudit.unreplacedSubtitleFontCount > 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                  {report.subtitleAudit.unreplacedSubtitleFontCount}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
                <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'უხილავი/ცარიელი ტექსტი' : 'Invisible / Blank Text'}</div>
                <div className={`mt-1 font-mono text-base font-semibold tabular-nums ${report.subtitleAudit.emptyOrInvisibleEntries > 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                  {report.subtitleAudit.emptyOrInvisibleEntries}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
                <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'დაუბალანსებელი RichText' : 'Unbalanced RichText'}</div>
                <div className={`mt-1 font-mono text-base font-semibold tabular-nums ${report.subtitleAudit.unbalancedRichTextEntries > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
                  {report.subtitleAudit.unbalancedRichTextEntries}
                </div>
              </div>
            </div>

            {report.subtitleAudit.subtitleWidgetRefs.length > 0 && (
              <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
                <div className="mb-1 text-[11px] font-semibold text-[var(--qg-text)]">
                  {isKa ? 'აღმოჩენილი Subtitle Widget ბმულები' : 'Detected Subtitle Widget References'}
                </div>
                <div className="space-y-0.5 font-mono text-[10px] text-[var(--qg-text-muted)]">
                  {report.subtitleAudit.subtitleWidgetRefs.slice(0, 12).map((ref) => (
                    <div key={ref} className="truncate">{ref}</div>
                  ))}
                </div>
              </div>
            )}

            {report.subtitleAudit.dialogueWaveRefs.length > 0 && (
              <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
                <div className="mb-1 text-[11px] font-semibold text-[var(--qg-text)]">
                  {isKa ? 'აღმოჩენილი DialogueWave / SoundWave ბმულები' : 'Detected DialogueWave / SoundWave References'}
                </div>
                <div className="space-y-0.5 font-mono text-[10px] text-[var(--qg-text-muted)]">
                  {report.subtitleAudit.dialogueWaveRefs.slice(0, 12).map((ref) => (
                    <div key={ref} className="truncate">{ref}</div>
                  ))}
                </div>
              </div>
            )}

            {report.subtitleAudit.findings.length > 0 && (
              <div className="max-h-[260px] space-y-2 overflow-y-auto pr-1">
                {report.subtitleAudit.findings.map((issue) => (
                  <div
                    key={issue.id}
                    className="flex items-start justify-between gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3"
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      {severityIcon(issue.severity)}
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-semibold text-[var(--qg-text)]">
                          {isKa ? issue.problemKa : issue.problemEn}
                        </div>
                        <div className="text-[11px] text-[var(--qg-text-secondary)]">
                          {isKa ? issue.recommendationKa : issue.recommendationEn}
                        </div>
                      </div>
                    </div>
                    {issue.fontId && (
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                          onJumpToFont(issue.fontId!);
                          onClose();
                        }}
                      >
                        {isKa ? 'გახსნა' : 'Inspect'}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* SCREEN USAGE MAP TAB */}
        {activeTab === 'screens' && (
          <div className="max-h-[460px] space-y-2.5 overflow-y-auto pr-1">
            {report.screenUsage.length === 0 ? (
              <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4 text-xs text-[var(--qg-text-muted)]">
                {isKa
                  ? 'UI ეკრანებისა და ფონტების კავშირები ჯერ არ აღმოჩნდა. გაუშვით Scan Game Fonts Windows დესკტოპ აპში.'
                  : 'No screen-to-font reference edges discovered yet. Run Scan Game Fonts with QartuUeHelper on Windows.'}
              </div>
            ) : (
              report.screenUsage.map((screen) => (
                <div
                  key={screen.category}
                  className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--qg-border)]/70 pb-2">
                    <span className="font-semibold text-[var(--qg-text)]">
                      {isKa ? screen.labelKa : screen.labelEn}
                    </span>
                    <span className={`font-mono text-[11px] font-medium tabular-nums ${screenStatusClass(screen.status)}`}>
                      {screen.coveredCount}/{screen.fonts.length}{' '}
                      {screen.status === 'covered'
                        ? isKa ? 'დაფარულია' : 'covered'
                        : screen.status === 'partial'
                          ? isKa ? 'ნაწილობრივი' : 'partial'
                          : isKa ? 'ჩაუნაცვლებელი' : 'unreplaced'}
                    </span>
                  </div>
                  <div className="mt-2 space-y-1.5">
                    {screen.fonts.map((f) => (
                      <div key={f.fontId} className="flex items-center justify-between gap-2 text-[11px]">
                        <div className="min-w-0">
                          <span className="font-medium text-[var(--qg-text)]">{f.fontName}</span>
                          <span className="ml-2 font-mono text-[10px] text-[var(--qg-text-muted)]">
                            {f.relation}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className={f.replaced ? 'text-emerald-400' : 'text-amber-300'}>
                            {f.replacementFontName ?? (f.replaced ? (isKa ? 'მზადაა' : 'Covered') : (isKa ? 'ორიგინალი' : 'Original'))}
                          </span>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => {
                              onJumpToFont(f.fontId);
                              onClose();
                            }}
                          >
                            {isKa ? 'არჩევა' : 'Select'}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
