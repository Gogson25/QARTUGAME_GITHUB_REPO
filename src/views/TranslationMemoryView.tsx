import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  Globe,
  History,
  Layers,
  Merge,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import type {
  AppSettings,
  GameProject,
  GeminiUsageRecord,
  GlossaryTerm,
  InterfaceLang,
  TmApprovalStatus,
  TmImportPreview,
  TmScope,
  TmSettings,
  TmUsageEvent,
  TranslationMemoryEntry,
} from '../shared/types';
import {
  computeTmAnalytics,
  exportTmToCsv,
  exportTmToJson,
  mergeOrUpsertTmRecord,
  normalizeTmRecord,
  previewTmImport,
  resolveTmSettings,
} from '../shared/tmEngine';
import { triggerFileDownload } from '../shared/fileFormats';
import {
  Button,
  EmptyState,
  IconButton,
  InlineNotice,
  PageHeader,
  Panel,
  ProgressBar,
  SearchInput,
  SegmentedControl,
  Select,
  StatusText,
} from '../components/ui/Primitives';

interface TranslationMemoryViewProps {
  lang: InterfaceLang;
  projects: GameProject[];
  activeProject: GameProject | null;
  tmEntries: TranslationMemoryEntry[];
  tmUsageEvents: TmUsageEvent[];
  usageHistory: GeminiUsageRecord[];
  settings: AppSettings;
  onSaveTmEntries: (next: TranslationMemoryEntry[]) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onAddGlossaryTerm: (term: Omit<GlossaryTerm, 'id'>) => void;
}

type TmTab = 'explorer' | 'analytics' | 'io' | 'settings';

const PAGE_SIZE = 25;

const APPROVAL_META: Record<TmApprovalStatus, { ka: string; en: string; tone: 'success' | 'neutral' | 'warning' | 'error' | 'accent' }> = {
  approved: { ka: 'დამტკიცებული', en: 'Approved', tone: 'success' },
  unreviewed: { ka: 'გადაუმოწმებელი', en: 'Unreviewed', tone: 'neutral' },
  needs_review: { ka: 'გადასამოწმებელი', en: 'Needs Review', tone: 'warning' },
  rejected: { ka: 'უარყოფილი', en: 'Rejected', tone: 'error' },
  outdated: { ka: 'მოძველებული', en: 'Outdated', tone: 'accent' },
};

function ApprovalDot({ status }: { status: TmApprovalStatus }) {
  const color =
    status === 'approved'
      ? 'bg-[var(--qg-success)]'
      : status === 'needs_review'
        ? 'bg-[var(--qg-warning)]'
        : status === 'rejected'
          ? 'bg-[var(--qg-error)]'
          : status === 'outdated'
            ? 'bg-[var(--qg-accent)]'
            : 'bg-[var(--qg-text-muted)]';
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${color}`} />;
}

export function TranslationMemoryView({
  lang,
  projects,
  activeProject,
  tmEntries,
  tmUsageEvents,
  usageHistory,
  settings,
  onSaveTmEntries,
  onUpdateSettings,
  onAddGlossaryTerm,
}: TranslationMemoryViewProps) {
  const isKa = lang === 'ka';
  const tmSettings = useMemo(() => resolveTmSettings(settings.tmSettings), [settings.tmSettings]);
  const normalizedRecords = useMemo(() => tmEntries.map(normalizeTmRecord), [tmEntries]);

  const [tab, setTab] = useState<TmTab>('explorer');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'all' | TmScope>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | TmApprovalStatus>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string>('');
  const [editTarget, setEditTarget] = useState('');
  const [editNote, setEditNote] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const [importPreview, setImportPreview] = useState<TmImportPreview | null>(null);
  const [overwriteApproved, setOverwriteApproved] = useState(false);
  const [importScope, setImportScope] = useState<TmScope>('global');
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim().toLowerCase());
      setPage(1);
    }, 180);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const flashToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 2600);
  };

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const r of normalizedRecords) {
      if (r.contextCategory) set.add(r.contextCategory);
    }
    return Array.from(set).sort();
  }, [normalizedRecords]);

  const filtered = useMemo(() => {
    return normalizedRecords.filter((r) => {
      if (scopeFilter !== 'all' && r.scope !== scopeFilter) return false;
      if (statusFilter !== 'all' && r.approvalStatus !== statusFilter) return false;
      if (categoryFilter !== 'all' && r.contextCategory !== categoryFilter) return false;
      if (debouncedSearch) {
        const hay = `${r.sourceText} ${r.targetText} ${r.projectName} ${r.speaker ?? ''} ${r.contextNote ?? ''}`.toLowerCase();
        if (!hay.includes(debouncedSearch)) return false;
      }
      return true;
    });
  }, [normalizedRecords, scopeFilter, statusFilter, categoryFilter, debouncedSearch]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const selectedRecord = useMemo(
    () => normalizedRecords.find((r) => r.id === selectedId) ?? paged[0] ?? null,
    [normalizedRecords, selectedId, paged],
  );

  useEffect(() => {
    if (selectedRecord) {
      setEditTarget(selectedRecord.targetText);
      setEditNote(selectedRecord.contextNote ?? '');
    } else {
      setEditTarget('');
      setEditNote('');
    }
  }, [selectedRecord]);

  const analytics = useMemo(
    () => computeTmAnalytics(normalizedRecords, tmUsageEvents, usageHistory),
    [normalizedRecords, tmUsageEvents, usageHistory],
  );

  const updateTmSettings = (patch: Partial<TmSettings>) => {
    onUpdateSettings({ tmSettings: { ...tmSettings, ...patch } });
  };

  const handleSaveRecordEdit = (nextStatus?: TmApprovalStatus, nextScope?: TmScope) => {
    if (!selectedRecord) return;
    const trimmed = editTarget.trim();
    if (!trimmed) return;
    const updatedCandidate: TranslationMemoryEntry = {
      ...selectedRecord,
      targetText: trimmed,
      contextNote: editNote.trim() || undefined,
      approvalStatus: nextStatus ?? selectedRecord.approvalStatus ?? 'unreviewed',
      approved: (nextStatus ?? selectedRecord.approvalStatus) === 'approved',
      inappropriate: (nextStatus ?? selectedRecord.approvalStatus) === 'rejected',
      scope: nextScope ?? selectedRecord.scope ?? 'global',
      updatedAt: new Date().toISOString(),
    };
    const { list } = mergeOrUpsertTmRecord(normalizedRecords, updatedCandidate, {
      changeSource: 'manual',
      reason: nextStatus ? `Status → ${nextStatus}` : 'Manual edit',
      allowOverwriteApproved: true,
    });
    onSaveTmEntries(list);
    flashToast(isKa ? 'ჩანაწერი განახლდა და ვერსია შეინახა.' : 'Record updated with version history.');
  };

  const handleDeleteRecord = (id: string) => {
    onSaveTmEntries(normalizedRecords.filter((r) => r.id !== id));
    if (selectedId === id) setSelectedId('');
    flashToast(isKa ? 'ჩანაწერი წაიშალა.' : 'Record deleted.');
  };

  const handleMergeCompatible = () => {
    let list: TranslationMemoryEntry[] = [];
    let mergedCount = 0;
    for (const r of normalizedRecords) {
      const res = mergeOrUpsertTmRecord(list, r, {
        changeSource: 'merge',
        allowOverwriteApproved: false,
      });
      list = res.list;
      if (res.merged) mergedCount += 1;
    }
    onSaveTmEntries(list);
    flashToast(
      isKa ? `გაერთიანდა ${mergedCount} თავსებადი დუბლიკატი.` : `Merged ${mergedCount} compatible duplicate(s).`,
    );
  };

  const handleConvertToGlossary = () => {
    if (!selectedRecord || !activeProject) {
      flashToast(isKa ? 'ჯერ აირჩიეთ აქტიური პროექტი.' : 'Select an active project first.');
      return;
    }
    onAddGlossaryTerm({
      projectId: activeProject.id,
      sourceTerm: selectedRecord.sourceText.trim(),
      targetTerm: selectedRecord.targetText.trim(),
      alternatives: [],
      locked: true,
      category: selectedRecord.contextCategory || 'TM',
      context: selectedRecord.contextNote,
    });
    flashToast(isKa ? 'დაემატა პროექტის ლექსიკონში.' : 'Added to project glossary.');
  };

  const handleImportFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const preview = previewTmImport(text, file.name, normalizedRecords, {
      projectId: activeProject?.id,
      projectName: activeProject?.name ?? 'Imported',
      scope: importScope,
    });
    setImportPreview(preview);
    ev.target.value = '';
  };

  const handleConfirmImport = () => {
    if (!importPreview) return;
    let next = [...normalizedRecords];
    let added = 0;
    let updated = 0;
    for (const rec of importPreview.newRecords) {
      next = [rec, ...next];
      added += 1;
    }
    for (const conflict of importPreview.conflicts) {
      if (conflict.existing.approvalStatus === 'approved' && !overwriteApproved) continue;
      const res = mergeOrUpsertTmRecord(next, conflict.incoming, {
        changeSource: 'import',
        reason: 'Imported conflict resolution',
        allowOverwriteApproved: overwriteApproved,
      });
      next = res.list;
      updated += 1;
    }
    onSaveTmEntries(next);
    setImportPreview(null);
    setOverwriteApproved(false);
    flashToast(
      isKa ? `იმპორტი დასრულდა: +${added} ახალი, ${updated} განახლებული.` : `Import complete: +${added} new, ${updated} updated.`,
    );
  };

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-6 lg:p-8 qg-fade-in">
      <PageHeader
        title={isKa ? 'კონტექსტური მეხსიერების ცენტრი' : 'Translation Memory Hub'}
        subtitle={
          isKa
            ? 'ზუსტი, ნორმალიზებული, მსგავსი და კონტექსტური დამთხვევები — მუშაობს ლოკალურად Gemini-მდე.'
            : 'Exact, normalized, fuzzy, and contextual matching running locally before every Gemini call.'
        }
        actions={
          <Panel className="flex items-center divide-x divide-[var(--qg-border)] px-1 py-1 text-xs">
            <div className="px-3 py-1">
              <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'ჩანაწერი' : 'Records'}</div>
              <div className="font-mono font-semibold text-[var(--qg-text)] tabular-nums">{analytics.totalRecords}</div>
            </div>
            <div className="px-3 py-1">
              <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'დამტკიცებული' : 'Approved'}</div>
              <div className="font-mono font-semibold text-[var(--qg-success)] tabular-nums">{analytics.approvedRecords}</div>
            </div>
            <div className="px-3 py-1">
              <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'გამოყენება' : 'Reuses'}</div>
              <div className="font-mono font-semibold text-[var(--qg-accent-soft)] tabular-nums">{analytics.totalReuses}</div>
            </div>
          </Panel>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          value={tab}
          onChange={setTab}
          options={[
            { id: 'explorer', label: isKa ? 'ჩანაწერები' : 'Explorer', icon: <Layers className="h-3.5 w-3.5" /> },
            { id: 'analytics', label: isKa ? 'ანალიტიკა' : 'Analytics', icon: <BarChart3 className="h-3.5 w-3.5" /> },
            { id: 'io', label: isKa ? 'იმპორტი / ექსპორტი' : 'Import / Export', icon: <Upload className="h-3.5 w-3.5" /> },
            { id: 'settings', label: isKa ? 'პარამეტრები' : 'Settings', icon: <Settings2 className="h-3.5 w-3.5" /> },
          ]}
        />

        {toast && <InlineNotice tone="success">{toast}</InlineNotice>}
      </div>

      {tab === 'explorer' && (
        <div className="grid gap-5 lg:grid-cols-[1fr_390px]">
          <div className="min-w-0 space-y-3">
            <Panel className="flex flex-wrap items-center gap-2 p-3">
              <SearchInput
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onClear={() => setSearchInput('')}
                placeholder={isKa ? 'ძებნა ორიგინალში, თარგმანში, მოსაუბრეში…' : 'Search source, Georgian, speaker…'}
                className="min-w-[200px] flex-1"
              />
              <Select
                value={scopeFilter}
                onChange={(e) => {
                  setScopeFilter(e.target.value as 'all' | TmScope);
                  setPage(1);
                }}
              >
                <option value="all">{isKa ? 'ყველა არეალი' : 'All scopes'}</option>
                <option value="global">{isKa ? 'გლობალური' : 'Global'}</option>
                <option value="project">{isKa ? 'პროექტის' : 'Project'}</option>
              </Select>
              <Select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as 'all' | TmApprovalStatus);
                  setPage(1);
                }}
              >
                <option value="all">{isKa ? 'ყველა სტატუსი' : 'All statuses'}</option>
                {(Object.keys(APPROVAL_META) as TmApprovalStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {APPROVAL_META[st][lang]}
                  </option>
                ))}
              </Select>
              {categories.length > 0 && (
                <Select
                  value={categoryFilter}
                  onChange={(e) => {
                    setCategoryFilter(e.target.value);
                    setPage(1);
                  }}
                  className="capitalize"
                >
                  <option value="all">{isKa ? 'კატეგორია' : 'Category'}</option>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </Select>
              )}
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Merge className="h-3.5 w-3.5" />}
                onClick={handleMergeCompatible}
                disabled={normalizedRecords.length < 2}
                title={isKa ? 'თავსებადი დუბლიკატების გაერთიანება' : 'Merge compatible duplicates'}
              >
                {isKa ? 'შერწყმა' : 'Merge'}
              </Button>
            </Panel>

            <Panel className="overflow-hidden">
              {paged.length === 0 ? (
                <EmptyState
                  icon={<Database className="h-5 w-5" />}
                  title={
                    normalizedRecords.length === 0
                      ? isKa
                        ? 'მეხსიერება ჯერ ცარიელია'
                        : 'Translation Memory is empty'
                      : isKa
                        ? 'შესაბამისი ჩანაწერი ვერ მოიძებნა'
                        : 'No matching records'
                  }
                  description={
                    isKa
                      ? 'დაამტკიცეთ თარგმანები სტუდიაში ან შემოიტანეთ CSV/JSON ფაილი.'
                      : 'Approve translations in the Localization Studio or import a CSV/JSON memory file.'
                  }
                  className="border-0 bg-transparent"
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[var(--qg-border)] bg-[var(--qg-rail)] text-[10px] uppercase tracking-wide text-[var(--qg-text-muted)]">
                      <tr>
                        <th className="px-4 py-2.5">{isKa ? 'ორიგინალი' : 'Source'}</th>
                        <th className="px-4 py-2.5">{isKa ? 'ქართული' : 'Georgian'}</th>
                        <th className="px-3 py-2.5">{isKa ? 'არეალი' : 'Scope'}</th>
                        <th className="px-3 py-2.5">{isKa ? 'სტატუსი' : 'Status'}</th>
                        <th className="px-3 py-2.5 text-right">{isKa ? 'გამოყ.' : 'Reuses'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--qg-border)]">
                      {paged.map((rec) => {
                        const isSel = selectedRecord?.id === rec.id;
                        const statusKey = rec.approvalStatus ?? 'unreviewed';
                        const st = APPROVAL_META[statusKey];
                        return (
                          <tr
                            key={rec.id}
                            onClick={() => setSelectedId(rec.id)}
                            className={`cursor-pointer transition-colors ${
                              isSel ? 'bg-[var(--qg-elevated)]' : 'hover:bg-[var(--qg-hover)]'
                            }`}
                          >
                            <td className="max-w-[260px] px-4 py-3 text-[var(--qg-text-secondary)]">
                              <div className="line-clamp-2">{rec.sourceText}</div>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--qg-text-muted)]">
                                <span>{rec.projectName}</span>
                                {rec.speaker && <span>· {rec.speaker}</span>}
                                {rec.contextCategory && <span>· {rec.contextCategory}</span>}
                              </div>
                            </td>
                            <td className="max-w-[260px] px-4 py-3 text-[var(--qg-text)]">
                              <div className="line-clamp-2">{rec.targetText}</div>
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--qg-text-secondary)]">
                                {rec.scope === 'global' ? (
                                  <Globe className="h-3 w-3 text-[var(--qg-accent-soft)]" />
                                ) : (
                                  <Layers className="h-3 w-3 text-[var(--qg-text-muted)]" />
                                )}
                                {rec.scope === 'global' ? (isKa ? 'გლობ.' : 'Global') : isKa ? 'პროექტი' : 'Project'}
                              </span>
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <StatusText tone={st.tone} icon={<ApprovalDot status={statusKey} />}>
                                {st[lang]}
                              </StatusText>
                            </td>
                            <td className="px-3 py-3 text-right font-mono text-[var(--qg-text-secondary)] tabular-nums">
                              {rec.reuseCount ?? 0}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            {filtered.length > PAGE_SIZE && (
              <div className="flex items-center justify-between text-xs text-[var(--qg-text-muted)]">
                <span className="tabular-nums">
                  {filtered.length} {isKa ? 'ჩანაწერი' : 'records'}
                </span>
                <div className="flex items-center gap-2">
                  <IconButton size="xs" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </IconButton>
                  <span className="font-mono tabular-nums">
                    {page} / {totalPages}
                  </span>
                  <IconButton size="xs" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </IconButton>
                </div>
              </div>
            )}
          </div>

          <Panel className="h-fit space-y-4 p-5">
            {!selectedRecord ? (
              <div className="py-16 text-center text-xs text-[var(--qg-text-muted)]">
                {isKa ? 'აირჩიეთ ჩანაწერი დეტალების სანახავად.' : 'Select a memory record to inspect.'}
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <StatusText
                    tone={APPROVAL_META[selectedRecord.approvalStatus ?? 'unreviewed'].tone}
                    icon={<ApprovalDot status={selectedRecord.approvalStatus ?? 'unreviewed'} />}
                  >
                    {APPROVAL_META[selectedRecord.approvalStatus ?? 'unreviewed'][lang]}
                  </StatusText>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        handleSaveRecordEdit(
                          selectedRecord.approvalStatus,
                          selectedRecord.scope === 'global' ? 'project' : 'global',
                        )
                      }
                    >
                      {selectedRecord.scope === 'global'
                        ? isKa
                          ? '→ პროექტის'
                          : '→ Project'
                        : isKa
                          ? '→ გლობალური'
                          : '→ Global'}
                    </Button>
                    <IconButton
                      size="xs"
                      onClick={() => handleDeleteRecord(selectedRecord.id)}
                      aria-label="Delete record"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[var(--qg-error)]" />
                    </IconButton>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-[var(--qg-text-muted)]">
                    {isKa ? 'ორიგინალი' : 'Source'}
                  </div>
                  <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-xs leading-relaxed text-[var(--qg-text-secondary)] select-text">
                    {selectedRecord.sourceText}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-[var(--qg-text-muted)]">
                    {isKa ? 'ქართული თარგმანი' : 'Georgian'}
                  </div>
                  <textarea
                    rows={3}
                    value={editTarget}
                    onChange={(e) => setEditTarget(e.target.value)}
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-xs leading-relaxed text-[var(--qg-text)] focus:border-[var(--qg-accent)] focus:outline-none"
                  />
                </div>

                <input
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder={isKa ? 'კონტექსტის შენიშვნა…' : 'Context note…'}
                  className="h-8 w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 text-xs text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:border-[var(--qg-accent)] focus:outline-none"
                />

                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<CheckCircle2 className="h-3.5 w-3.5" />}
                    onClick={() => handleSaveRecordEdit('approved')}
                  >
                    {isKa ? 'დამტკიცება' : 'Approve'}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<AlertTriangle className="h-3.5 w-3.5 text-[var(--qg-warning)]" />}
                    onClick={() => handleSaveRecordEdit('needs_review')}
                  >
                    {isKa ? 'გადასამოწმ.' : 'Review'}
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    leftIcon={<XCircle className="h-3.5 w-3.5" />}
                    onClick={() => handleSaveRecordEdit('rejected')}
                  >
                    {isKa ? 'უარყოფა' : 'Reject'}
                  </Button>
                  <Button
                    variant="subtle"
                    size="sm"
                    leftIcon={<BookOpen className="h-3.5 w-3.5" />}
                    onClick={handleConvertToGlossary}
                  >
                    {isKa ? 'ლექსიკონში' : 'To Glossary'}
                  </Button>
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-[var(--qg-border)] pt-3 text-[11px] text-[var(--qg-text-muted)]">
                  <div>
                    <span>{isKa ? 'პროექტი:' : 'Project:'}</span>{' '}
                    <span className="text-[var(--qg-text-secondary)]">{selectedRecord.projectName}</span>
                  </div>
                  <div>
                    <span>{isKa ? 'კატეგორია:' : 'Category:'}</span>{' '}
                    <span className="text-[var(--qg-text-secondary)] capitalize">{selectedRecord.contextCategory || '—'}</span>
                  </div>
                  <div>
                    <span>{isKa ? 'მოსაუბრე:' : 'Speaker:'}</span>{' '}
                    <span className="text-[var(--qg-text-secondary)]">{selectedRecord.speaker ?? '—'}</span>
                  </div>
                  <div>
                    <span>{isKa ? 'გამოყ.:' : 'Reuses:'}</span>{' '}
                    <span className="font-mono text-[var(--qg-accent-soft)] tabular-nums">{selectedRecord.reuseCount ?? 0}</span>
                  </div>
                  {selectedRecord.aiModel && (
                    <div className="col-span-2">
                      <span>{isKa ? 'მოდელი:' : 'Model:'}</span>{' '}
                      <span className="font-mono text-[var(--qg-accent-soft)]">{selectedRecord.aiModel}</span>
                    </div>
                  )}
                </div>

                <div className="space-y-2 border-t border-[var(--qg-border)] pt-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--qg-text-secondary)]">
                    <History className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
                    <span>{isKa ? 'ვერსიების ისტორია' : 'Version History'}</span>
                    <span className="ml-auto font-mono text-[10px] text-[var(--qg-text-muted)] tabular-nums">
                      {selectedRecord.versionHistory?.length ?? 0}
                    </span>
                  </div>
                  {!selectedRecord.versionHistory?.length ? (
                    <p className="text-[11px] text-[var(--qg-text-muted)]">
                      {isKa ? 'ცვლილებები ჯერ არ დაფიქსირებულა.' : 'No edits recorded yet.'}
                    </p>
                  ) : (
                    <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                      {selectedRecord.versionHistory
                        .slice()
                        .reverse()
                        .map((v, i) => (
                          <div key={i} className="space-y-1 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2.5 text-[11px]">
                            <div className="flex items-center justify-between text-[10px] text-[var(--qg-text-muted)]">
                              <span className="capitalize">{v.changeSource}</span>
                              <span className="tabular-nums">{new Date(v.changedAt).toLocaleString()}</span>
                            </div>
                            <div className="text-[var(--qg-text-muted)] line-through">{v.previousText}</div>
                            <div className="text-[var(--qg-success)]">{v.updatedText}</div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </Panel>
        </div>
      )}

      {tab === 'analytics' && (
        <div className="space-y-5">
          <Panel className="overflow-hidden">
            <div className="grid divide-y divide-[var(--qg-border)] sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
              {[
                { label: isKa ? 'სულ ჩანაწერი' : 'Total Records', value: analytics.totalRecords, cls: 'text-[var(--qg-text)]' },
                { label: isKa ? 'დამტკიცებული' : 'Approved', value: analytics.approvedRecords, cls: 'text-[var(--qg-success)]' },
                { label: isKa ? 'აცილებული Gemini მოთხ.' : 'Avoided Gemini Requests', value: analytics.avoidedGeminiRequests, cls: 'text-[var(--qg-accent-soft)]' },
                {
                  label: isKa ? 'დაზოგილი ტოკენები (შეფ.)' : 'Est. Tokens Saved',
                  value: analytics.estimatedTokensSaved !== null ? analytics.estimatedTokensSaved.toLocaleString() : '—',
                  cls: 'text-[var(--qg-text)]',
                },
              ].map((kpi) => (
                <div key={kpi.label} className="p-4">
                  <div className="text-[11px] text-[var(--qg-text-muted)]">{kpi.label}</div>
                  <div className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${kpi.cls}`}>{kpi.value}</div>
                </div>
              ))}
            </div>
          </Panel>

          <div className="grid gap-4 md:grid-cols-3">
            <Panel className="space-y-3 p-4">
              <div className="text-xs font-semibold text-[var(--qg-text)]">{isKa ? 'სტატუსების განაწილება' : 'Status Breakdown'}</div>
              <div className="space-y-2.5 text-xs">
                {[
                  { label: isKa ? 'დამტკიცებული' : 'Approved', v: analytics.approvedRecords, tone: 'success' as const },
                  { label: isKa ? 'გადაუმოწმებელი' : 'Unreviewed', v: analytics.unreviewedRecords, tone: 'accent' as const },
                  { label: isKa ? 'გადასამოწმებელი' : 'Needs Review', v: analytics.needsReviewRecords, tone: 'warning' as const },
                  { label: isKa ? 'უარყოფილი' : 'Rejected', v: analytics.rejectedRecords, tone: 'error' as const },
                  { label: isKa ? 'მოძველებული' : 'Outdated', v: analytics.outdatedRecords, tone: 'accent' as const },
                ].map((row) => {
                  const pct = analytics.totalRecords > 0 ? Math.round((row.v / analytics.totalRecords) * 100) : 0;
                  return (
                    <div key={row.label} className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[var(--qg-text-secondary)]">{row.label}</span>
                        <span className="font-mono text-[var(--qg-text-muted)] tabular-nums">
                          {row.v} ({pct}%)
                        </span>
                      </div>
                      <ProgressBar value={pct} tone={row.tone} />
                    </div>
                  );
                })}
              </div>
            </Panel>

            <Panel className="space-y-2 p-4">
              <div className="text-xs font-semibold text-[var(--qg-text)]">{isKa ? 'დამთხვევების ტიპები' : 'Match Distribution'}</div>
              <div className="space-y-2 pt-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-[var(--qg-text-secondary)]">{isKa ? 'ზუსტი (Exact)' : 'Exact matches'}</span>
                  <span className="font-mono text-[var(--qg-accent-soft)] tabular-nums">{analytics.exactMatches}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--qg-text-secondary)]">{isKa ? 'მსგავსი (Fuzzy)' : 'Fuzzy matches'}</span>
                  <span className="font-mono text-[var(--qg-warning)] tabular-nums">{analytics.fuzzyMatches}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--qg-text-secondary)]">{isKa ? 'კონტექსტური' : 'Contextual matches'}</span>
                  <span className="font-mono text-[var(--qg-text)] tabular-nums">{analytics.contextualMatches}</span>
                </div>
                <div className="flex justify-between border-t border-[var(--qg-border)] pt-2">
                  <span className="text-[var(--qg-text-secondary)]">{isKa ? 'სულ განმეორებითი გამოყ.' : 'Total reuses'}</span>
                  <span className="font-mono text-[var(--qg-success)] tabular-nums">{analytics.totalReuses}</span>
                </div>
                <div className="pt-1 text-[10px] text-[var(--qg-text-muted)]">
                  {analytics.avgTokensPerEntryMeasured !== null
                    ? isKa
                      ? `დათვლილია რეალური საშუალოდან: ${analytics.avgTokensPerEntryMeasured} ტოკენი/სტრ.`
                      : `Based on measured average: ${analytics.avgTokensPerEntryMeasured} tokens/entry`
                    : isKa
                      ? 'ტოკენების შეფასება გამოჩნდება პირველი რეალური Gemini გაზომვის შემდეგ.'
                      : 'Token estimate unlocks after measured Gemini usage is recorded.'}
                </div>
              </div>
            </Panel>

            <Panel className="space-y-2 p-4">
              <div className="text-xs font-semibold text-[var(--qg-text)]">{isKa ? 'ზრდა დროში' : 'Memory Growth'}</div>
              {analytics.growthByDay.length === 0 ? (
                <p className="pt-4 text-xs text-[var(--qg-text-muted)]">{isKa ? 'მონაცემები ჯერ არ არის.' : 'No timeline data yet.'}</p>
              ) : (
                <div className="flex h-36 items-end gap-1.5 pt-4">
                  {(() => {
                    const max = Math.max(1, ...analytics.growthByDay.map((d) => d.count));
                    return analytics.growthByDay.map((d) => (
                      <div key={d.date} className="group flex flex-1 flex-col items-center gap-1" title={`${d.date}: ${d.count}`}>
                        <div
                          className="w-full rounded-t bg-gradient-to-t from-[var(--qg-accent-dim)] to-[var(--qg-accent)] transition-all group-hover:opacity-90"
                          style={{ height: `${Math.max(8, Math.round((d.count / max) * 100))}%` }}
                        />
                        <span className="text-[8px] text-[var(--qg-text-muted)] tabular-nums">{d.date.slice(5)}</span>
                      </div>
                    ));
                  })()}
                </div>
              )}
            </Panel>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <Panel className="space-y-2 p-4">
              <div className="text-xs font-semibold text-[var(--qg-text)]">
                {isKa ? 'ყველაზე ხშირად გამოყენებული' : 'Most Reused Translations'}
              </div>
              {analytics.topReused.length === 0 ? (
                <p className="text-xs text-[var(--qg-text-muted)]">{isKa ? 'ჯერ არ არის გამოყენებული ჩანაწერები.' : 'No reused records yet.'}</p>
              ) : (
                <div className="space-y-1.5">
                  {analytics.topReused.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[var(--qg-text-secondary)]">{r.sourceText}</div>
                        <div className="truncate text-[var(--qg-accent-soft)]">{r.targetText}</div>
                      </div>
                      <span className="shrink-0 font-mono font-semibold text-[var(--qg-success)] tabular-nums">×{r.reuseCount}</span>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel className="space-y-2 p-4">
              <div className="text-xs font-semibold text-[var(--qg-text)]">
                {isKa ? 'ხშირად განმეორებადი ორიგინალები' : 'Most Repeated Sources'}
              </div>
              {analytics.topRepeatedSources.length === 0 ? (
                <p className="text-xs text-[var(--qg-text-muted)]">{isKa ? 'განმეორებები არ დაფიქსირებულა.' : 'No repeated sources found.'}</p>
              ) : (
                <div className="space-y-1.5">
                  {analytics.topRepeatedSources.map((s) => (
                    <div
                      key={s.sourceText}
                      className="flex items-center justify-between gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs"
                    >
                      <span className="truncate text-[var(--qg-text-secondary)]">{s.sourceText}</span>
                      <span className="shrink-0 font-mono text-[var(--qg-warning)] tabular-nums">{s.count}×</span>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>
        </div>
      )}

      {tab === 'io' && (
        <div className="grid gap-5 md:grid-cols-2">
          <Panel className="space-y-4 p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--qg-text)]">
              <Download className="h-4 w-4 text-[var(--qg-accent-soft)]" />
              <span>{isKa ? 'მეხსიერების ექსპორტი' : 'Export Memory'}</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {[
                {
                  label: isKa ? 'ყველა (.json)' : 'All (.json)',
                  fn: () => triggerFileDownload('qartugame_tm_all.json', exportTmToJson(normalizedRecords, 'all'), 'application/json'),
                },
                {
                  label: isKa ? 'ყველა (.csv)' : 'All (.csv)',
                  fn: () => triggerFileDownload('qartugame_tm_all.csv', exportTmToCsv(normalizedRecords, 'all'), 'text/csv;charset=utf-8'),
                },
                {
                  label: isKa ? 'გლობალური (.json)' : 'Global (.json)',
                  fn: () =>
                    triggerFileDownload('qartugame_tm_global.json', exportTmToJson(normalizedRecords, 'global'), 'application/json'),
                },
                {
                  label: isKa ? 'მიმდინარე პროექტი (.json)' : 'Active Project (.json)',
                  fn: () =>
                    activeProject &&
                    triggerFileDownload(
                      `${activeProject.name.replace(/\s+/g, '_')}_tm.json`,
                      exportTmToJson(normalizedRecords, 'project', activeProject.id),
                      'application/json',
                    ),
                  disabled: !activeProject,
                },
              ].map((btn) => (
                <Button
                  key={btn.label}
                  variant="secondary"
                  size="sm"
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                  onClick={btn.fn}
                  disabled={btn.disabled || normalizedRecords.length === 0}
                >
                  {btn.label}
                </Button>
              ))}
            </div>
          </Panel>

          <Panel className="space-y-4 p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--qg-text)]">
              <Upload className="h-4 w-4 text-[var(--qg-success)]" />
              <span>{isKa ? 'მეხსიერების იმპორტი (წინასწარი ნახვით)' : 'Import Memory (with Preview)'}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={importScope} onChange={(e) => setImportScope(e.target.value as TmScope)}>
                <option value="global">{isKa ? 'გლობალურ მეხსიერებაში' : 'Into Global TM'}</option>
                <option value="project">{isKa ? 'მიმდინარე პროექტში' : 'Into Active Project'}</option>
              </Select>
              <input ref={importInputRef} type="file" accept=".json,.csv" className="hidden" onChange={(e) => void handleImportFile(e)} />
              <Button variant="primary" size="sm" onClick={() => importInputRef.current?.click()}>
                {isKa ? 'აირჩიეთ JSON / CSV' : 'Choose JSON / CSV'}
              </Button>
            </div>

            {importPreview && (
              <div className="space-y-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4 text-xs">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] p-2">
                    <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'ახალი' : 'New'}</div>
                    <div className="font-mono text-base font-semibold text-[var(--qg-success)] tabular-nums">
                      {importPreview.newRecords.length}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] p-2">
                    <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'დუბლიკატი' : 'Duplicates'}</div>
                    <div className="font-mono text-base font-semibold text-[var(--qg-text-secondary)] tabular-nums">
                      {importPreview.duplicates.length}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] p-2">
                    <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'კონფლიქტი' : 'Conflicts'}</div>
                    <div className="font-mono text-base font-semibold text-[var(--qg-warning)] tabular-nums">
                      {importPreview.conflicts.length}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] p-2">
                    <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'არასწორი' : 'Invalid'}</div>
                    <div className="font-mono text-base font-semibold text-[var(--qg-error)] tabular-nums">
                      {importPreview.invalid.length}
                    </div>
                  </div>
                </div>

                {importPreview.conflicts.length > 0 && (
                  <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--qg-warning)]">
                    <input
                      type="checkbox"
                      checked={overwriteApproved}
                      onChange={(e) => setOverwriteApproved(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                    />
                    <span>
                      {isKa
                        ? 'დავრთო უკვე დამტკიცებული თარგმანების გადაწერის ნება (ვერსია შეინახება)'
                        : 'Allow overwriting already approved translations (history preserved)'}
                    </span>
                  </label>
                )}

                <div className="flex items-center gap-2">
                  <Button variant="primary" size="xs" onClick={handleConfirmImport}>
                    {isKa ? 'იმპორტის დადასტურება' : 'Confirm Import'}
                  </Button>
                  <Button variant="ghost" size="xs" onClick={() => setImportPreview(null)}>
                    {isKa ? 'გაუქმება' : 'Cancel'}
                  </Button>
                </div>
              </div>
            )}
          </Panel>
        </div>
      )}

      {tab === 'settings' && (
        <div className="grid gap-5 md:grid-cols-2">
          <Panel className="space-y-4 p-5 text-xs">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--qg-text)]">
              <ShieldCheck className="h-4 w-4 text-[var(--qg-accent-soft)]" />
              <span>{isKa ? 'არეალი და პრიორიტეტი' : 'Scope & Priority'}</span>
            </div>

            {[
              { key: 'enabled' as const, label: isKa ? 'Translation Memory ჩართულია' : 'Enable Translation Memory' },
              { key: 'enableProject' as const, label: isKa ? 'პროექტის მეხსიერება' : 'Enable Project Memory' },
              { key: 'enableGlobal' as const, label: isKa ? 'გლობალური მეხსიერება (ყველა თამაშში)' : 'Enable Global Memory (cross-game)' },
            ].map((item) => (
              <label key={item.key} className="flex cursor-pointer items-center justify-between">
                <span className="text-[var(--qg-text-secondary)]">{item.label}</span>
                <input
                  type="checkbox"
                  checked={tmSettings[item.key]}
                  onChange={(e) => updateTmSettings({ [item.key]: e.target.checked })}
                  className="h-4 w-4 accent-[var(--qg-accent)]"
                />
              </label>
            ))}

            <div className="flex items-center justify-between">
              <span className="text-[var(--qg-text-secondary)]">{isKa ? 'პრიორიტეტი' : 'Priority'}</span>
              <Select
                value={tmSettings.priority}
                onChange={(e) => updateTmSettings({ priority: e.target.value as TmSettings['priority'] })}
              >
                <option value="project_first">{isKa ? 'ჯერ პროექტი' : 'Project first'}</option>
                <option value="global_first">{isKa ? 'ჯერ გლობალური' : 'Global first'}</option>
              </Select>
            </div>

            <div className="space-y-2.5 border-t border-[var(--qg-border)] pt-3">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--qg-accent-soft)]">
                <Sparkles className="h-3.5 w-3.5" />
                <span>{isKa ? 'Gemini ტოკენების ოპტიმიზაცია' : 'Gemini Token Optimization'}</span>
              </div>
              <label className="flex cursor-pointer items-center justify-between gap-3">
                <div>
                  <div className="text-[var(--qg-text)]">
                    {isKa ? 'ავტო-ჩასმა ზუსტი დამტკიცებულისთვის' : 'Auto-apply exact approved matches'}
                  </div>
                  <div className="text-[10px] text-[var(--qg-text-muted)]">
                    {isKa ? 'ნაგულისხმევად გამორთულია' : 'Disabled by default for safety'}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={tmSettings.autoApplyExactApproved}
                  onChange={(e) => updateTmSettings({ autoApplyExactApproved: e.target.checked })}
                  className="h-4 w-4 accent-[var(--qg-accent)]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3">
                <div>
                  <div className="text-[var(--qg-text)]">
                    {isKa ? 'ავტო-ჩასმა ნორმალიზებული დამტკიცებულისთვის' : 'Auto-apply normalized approved matches'}
                  </div>
                  <div className="text-[10px] text-[var(--qg-text-muted)]">
                    {isKa ? 'მხოლოდ იდენტური ცვლადების დროს' : 'Only when placeholders match identically'}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={tmSettings.autoApplyNormalizedApproved}
                  onChange={(e) => updateTmSettings({ autoApplyNormalizedApproved: e.target.checked })}
                  className="h-4 w-4 accent-[var(--qg-accent)]"
                />
              </label>
              <div className="flex items-center justify-between">
                <span className="text-[var(--qg-text-secondary)]">
                  {isKa ? 'მაქს. AI მაგალითი ბეტჩში' : 'Max AI context examples'}
                </span>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={tmSettings.maxExamplesForAi}
                  onChange={(e) =>
                    updateTmSettings({ maxExamplesForAi: Math.max(0, Math.min(10, Number(e.target.value) || 0)) })
                  }
                  className="h-8 w-16 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 text-right font-mono text-[var(--qg-text)] focus:border-[var(--qg-accent)] focus:outline-none"
                />
              </div>
            </div>
          </Panel>

          <Panel className="space-y-4 p-5 text-xs">
            <div className="text-sm font-semibold text-[var(--qg-text)]">
              {isKa ? 'მსგავსების ზღვრები და გამონაკლისები' : 'Thresholds & Excluded Projects'}
            </div>

            {[
              { key: 'extremelySimilarPct' as const, label: isKa ? 'უკიდურესად მსგავსი (%)' : 'Extremely similar (%)', min: 90, max: 99 },
              { key: 'highSimilarityPct' as const, label: isKa ? 'მაღალი მსგავსება (%)' : 'High similarity (%)', min: 75, max: 94 },
              { key: 'minFuzzyPct' as const, label: isKa ? 'მინიმალური დამთხვევა (%)' : 'Minimum fuzzy threshold (%)', min: 50, max: 85 },
            ].map((item) => (
              <div key={item.key} className="space-y-1">
                <div className="flex justify-between text-[var(--qg-text-secondary)]">
                  <span>{item.label}</span>
                  <span className="font-mono text-[var(--qg-accent-soft)] tabular-nums">{tmSettings[item.key]}%</span>
                </div>
                <input
                  type="range"
                  min={item.min}
                  max={item.max}
                  value={tmSettings[item.key]}
                  onChange={(e) => updateTmSettings({ [item.key]: Number(e.target.value) })}
                  className="w-full accent-[var(--qg-accent)]"
                />
              </div>
            ))}

            <div className="space-y-2 border-t border-[var(--qg-border)] pt-3">
              <label className="flex cursor-pointer items-center justify-between">
                <span className="text-[var(--qg-text-secondary)]">
                  {isKa ? 'რეგისტრის შენარჩუნება ზუსტში' : 'Preserve case in exact match'}
                </span>
                <input
                  type="checkbox"
                  checked={tmSettings.preserveCaseInExact}
                  onChange={(e) => updateTmSettings({ preserveCaseInExact: e.target.checked })}
                  className="h-4 w-4 accent-[var(--qg-accent)]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between">
                <span className="text-[var(--qg-text-secondary)]">
                  {isKa ? 'პუნქტუაციის შენარჩუნება ზუსტში' : 'Preserve punctuation in exact match'}
                </span>
                <input
                  type="checkbox"
                  checked={tmSettings.preservePunctuationInExact}
                  onChange={(e) => updateTmSettings({ preservePunctuationInExact: e.target.checked })}
                  className="h-4 w-4 accent-[var(--qg-accent)]"
                />
              </label>
            </div>

            {projects.length > 0 && (
              <div className="space-y-2 border-t border-[var(--qg-border)] pt-3">
                <div className="text-[11px] font-medium text-[var(--qg-text-secondary)]">
                  {isKa ? 'გამორიცხული პროექტები (გლობალური ძებნიდან)' : 'Excluded Projects (from Global TM)'}
                </div>
                <div className="max-h-36 space-y-1 overflow-y-auto">
                  {projects.map((p) => {
                    const excluded = tmSettings.excludedProjectIds.includes(p.id);
                    return (
                      <label
                        key={p.id}
                        className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-[var(--qg-hover)]"
                      >
                        <input
                          type="checkbox"
                          checked={excluded}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...tmSettings.excludedProjectIds, p.id]
                              : tmSettings.excludedProjectIds.filter((id) => id !== p.id);
                            updateTmSettings({ excludedProjectIds: next });
                          }}
                          className="h-3.5 w-3.5 accent-[var(--qg-error)]"
                        />
                        <span className="truncate text-[var(--qg-text)]">{p.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}
