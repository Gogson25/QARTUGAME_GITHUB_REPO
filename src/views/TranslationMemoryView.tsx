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
  Search,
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

const APPROVAL_LABELS: Record<TmApprovalStatus, { ka: string; en: string; cls: string }> = {
  approved: {
    ka: 'დამტკიცებული',
    en: 'Approved',
    cls: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  },
  unreviewed: {
    ka: 'გადაუმოწმებელი',
    en: 'Unreviewed',
    cls: 'border-slate-500/35 bg-slate-500/10 text-slate-300',
  },
  needs_review: {
    ka: 'გადასამოწმებელი',
    en: 'Needs Review',
    cls: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
  rejected: {
    ka: 'უარყოფილი',
    en: 'Rejected',
    cls: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  },
  outdated: {
    ka: 'მოძველებული',
    en: 'Outdated',
    cls: 'border-violet-500/35 bg-violet-500/10 text-violet-300',
  },
};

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

  // Debounce search so large memories remain responsive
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
  }, [selectedRecord?.id]);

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
      isKa
        ? `გაერთიანდა ${mergedCount} თავსებადი დუბლიკატი.`
        : `Merged ${mergedCount} compatible duplicate(s).`,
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
      isKa
        ? `იმპორტი დასრულდა: +${added} ახალი, ${updated} განახლებული.`
        : `Import complete: +${added} new, ${updated} updated.`,
    );
  };

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-6 lg:p-7 qg-fade-in">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--qg-accent)]">
            <Database className="h-3.5 w-3.5" />
            <span>{isKa ? 'თარგმანის მეხსიერება 2.0' : 'Translation Memory 2.0'}</span>
          </div>
          <h1 className="font-[var(--font-display)] text-2xl font-bold tracking-tight text-white">
            {isKa ? 'კონტექსტური მეხსიერების ცენტრი' : 'Context-Aware Memory Hub'}
          </h1>
          <p className="text-xs text-slate-400">
            {isKa
              ? 'ზუსტი, ნორმალიზებული, მსგავსი და კონტექსტური დამთხვევები — მუშაობს ლოკალურად Gemini-მდე.'
              : 'Exact, normalized, fuzzy, and contextual matching running locally before every Gemini call.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-3.5 py-2 text-xs">
            <div>
              <div className="text-[10px] text-slate-400">{isKa ? 'ჩანაწერი' : 'Records'}</div>
              <div className="font-mono font-semibold tabular-nums text-white">{analytics.totalRecords}</div>
            </div>
            <div className="h-6 w-px bg-[var(--qg-elevated)]" />
            <div>
              <div className="text-[10px] text-slate-400">{isKa ? 'დამტკიცებული' : 'Approved'}</div>
              <div className="font-mono font-semibold tabular-nums text-emerald-400">{analytics.approvedRecords}</div>
            </div>
            <div className="h-6 w-px bg-[var(--qg-elevated)]" />
            <div>
              <div className="text-[10px] text-slate-400">{isKa ? 'გამოყენება' : 'Reuses'}</div>
              <div className="font-mono font-semibold tabular-nums text-[var(--qg-accent)]">{analytics.totalReuses}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--qg-border)] pb-3">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-1">
          {[
            { id: 'explorer', icon: Layers, label: isKa ? 'ჩანაწერები' : 'Explorer' },
            { id: 'analytics', icon: BarChart3, label: isKa ? 'ანალიტიკა' : 'Analytics' },
            { id: 'io', icon: Upload, label: isKa ? 'იმპორტი / ექსპორტი' : 'Import / Export' },
            { id: 'settings', icon: Settings2, label: isKa ? 'პარამეტრები' : 'Settings' },
          ].map(({ id, icon: Icon, label }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                onClick={() => setTab(id as TmTab)}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                  active ? 'qg-nav-active text-white' : 'text-slate-400 hover:bg-[var(--qg-surface)] hover:text-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {toast && (
          <div className="qg-slide-up rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-300">
            {toast}
          </div>
        )}
      </div>

      {/* EXPLORER TAB */}
      {tab === 'explorer' && (
        <div className="grid gap-5 lg:grid-cols-[1fr_390px]">
          <div className="space-y-3 min-w-0">
            {/* Search & Filters */}
            <div className="qg-card flex flex-wrap items-center gap-2 rounded-xl p-3">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={isKa ? 'ძებნა ორიგინალში, თარგმანში, მოსაუბრეში…' : 'Search source, Georgian, speaker…'}
                  className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-[var(--qg-accent)] focus:outline-none"
                />
              </div>
              <select
                value={scopeFilter}
                onChange={(e) => {
                  setScopeFilter(e.target.value as 'all' | TmScope);
                  setPage(1);
                }}
                className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="all">{isKa ? 'ყველა არეალი' : 'All scopes'}</option>
                <option value="global">{isKa ? 'გლობალური' : 'Global'}</option>
                <option value="project">{isKa ? 'პროექტის' : 'Project'}</option>
              </select>
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as 'all' | TmApprovalStatus);
                  setPage(1);
                }}
                className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="all">{isKa ? 'ყველა სტატუსი' : 'All statuses'}</option>
                {(Object.keys(APPROVAL_LABELS) as TmApprovalStatus[]).map((st) => (
                  <option key={st} value={st}>{APPROVAL_LABELS[st][lang]}</option>
                ))}
              </select>
              {categories.length > 0 && (
                <select
                  value={categoryFilter}
                  onChange={(e) => {
                    setCategoryFilter(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-1.5 text-xs text-slate-200 capitalize"
                >
                  <option value="all">{isKa ? 'კატეგორია' : 'Category'}</option>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={handleMergeCompatible}
                disabled={normalizedRecords.length < 2}
                className="qg-btn-ghost flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs disabled:opacity-40"
                title={isKa ? 'თავსებადი დუბლიკატების გაერთიანება' : 'Merge compatible duplicates'}
              >
                <Merge className="h-3.5 w-3.5 text-[var(--qg-accent)]" />
                <span>{isKa ? 'შერწყმა' : 'Merge'}</span>
              </button>
            </div>

            {/* Table */}
            <div className="qg-card overflow-hidden rounded-xl">
              {paged.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                  <Database className="mb-3 h-10 w-10 text-slate-600" />
                  <p className="text-sm font-medium text-slate-300">
                    {normalizedRecords.length === 0
                      ? isKa ? 'მეხსიერება ჯერ ცარიელია' : 'Translation Memory is empty'
                      : isKa ? 'შესაბამისი ჩანაწერი ვერ მოიძებნა' : 'No matching records'}
                  </p>
                  <p className="mt-1 max-w-md text-xs text-slate-500">
                    {isKa
                      ? 'დაამტკიცეთ თარგმანები სტუდიაში ან შემოიტანეთ CSV/JSON ფაილი.'
                      : 'Approve translations in the Localization Studio or import a CSV/JSON memory file.'}
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[var(--qg-border)] bg-[var(--qg-canvas)] text-[10px] uppercase tracking-wide text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5">{isKa ? 'ორიგინალი' : 'Source'}</th>
                        <th className="px-4 py-2.5">{isKa ? 'ქართული' : 'Georgian'}</th>
                        <th className="px-3 py-2.5">{isKa ? 'არეალი' : 'Scope'}</th>
                        <th className="px-3 py-2.5">{isKa ? 'სტატუსი' : 'Status'}</th>
                        <th className="px-3 py-2.5 text-right">{isKa ? 'გამოყ.' : 'Reuses'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--qg-surface)]">
                      {paged.map((rec) => {
                        const isSel = selectedRecord?.id === rec.id;
                        const st = APPROVAL_LABELS[rec.approvalStatus ?? 'unreviewed'];
                        return (
                          <tr
                            key={rec.id}
                            onClick={() => setSelectedId(rec.id)}
                            className={`cursor-pointer transition-colors ${
                              isSel ? 'bg-[var(--qg-elevated)]' : 'hover:bg-[var(--qg-rail)]'
                            }`}
                          >
                            <td className="max-w-[260px] px-4 py-3 text-slate-200">
                              <div className="line-clamp-2">{rec.sourceText}</div>
                              <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500">
                                <span>{rec.projectName}</span>
                                {rec.speaker && <span>· {rec.speaker}</span>}
                                {rec.contextCategory && <span>· {rec.contextCategory}</span>}
                              </div>
                            </td>
                            <td className="max-w-[260px] px-4 py-3 text-white">
                              <div className="line-clamp-2">{rec.targetText}</div>
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1 text-[11px] text-slate-300">
                                {rec.scope === 'global' ? (
                                  <Globe className="h-3 w-3 text-[var(--qg-accent)]" />
                                ) : (
                                  <Layers className="h-3 w-3 text-violet-400" />
                                )}
                                {rec.scope === 'global' ? (isKa ? 'გლობ.' : 'Global') : (isKa ? 'პროექტი' : 'Project')}
                              </span>
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <span className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-medium ${st.cls}`}>
                                {st[lang]}
                              </span>
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-300">
                              {rec.reuseCount ?? 0}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {filtered.length > PAGE_SIZE && (
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>
                  {filtered.length} {isKa ? 'ჩანაწერი' : 'records'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                    className="qg-btn-ghost rounded-md p-1.5 disabled:opacity-35"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="font-mono tabular-nums">{page} / {totalPages}</span>
                  <button
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                    className="qg-btn-ghost rounded-md p-1.5 disabled:opacity-35"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Detail Panel */}
          <div className="qg-card h-fit space-y-4 rounded-xl p-5">
            {!selectedRecord ? (
              <div className="py-16 text-center text-xs text-slate-500">
                {isKa ? 'აირჩიეთ ჩანაწერი დეტალების სანახავად.' : 'Select a memory record to inspect.'}
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-medium ${APPROVAL_LABELS[selectedRecord.approvalStatus ?? 'unreviewed'].cls}`}>
                    {APPROVAL_LABELS[selectedRecord.approvalStatus ?? 'unreviewed'][lang]}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() =>
                        handleSaveRecordEdit(
                          selectedRecord.approvalStatus,
                          selectedRecord.scope === 'global' ? 'project' : 'global',
                        )
                      }
                      className="qg-btn-ghost rounded-md px-2 py-1 text-[10px]"
                    >
                      {selectedRecord.scope === 'global'
                        ? isKa ? '→ პროექტის' : '→ Project'
                        : isKa ? '→ გლობალური' : '→ Global'}
                    </button>
                    <button
                      onClick={() => handleDeleteRecord(selectedRecord.id)}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                      aria-label="Delete record"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] uppercase tracking-wide text-slate-500">{isKa ? 'ორიგინალი' : 'Source'}</div>
                  <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-xs leading-relaxed text-slate-200 select-text">
                    {selectedRecord.sourceText}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] uppercase tracking-wide text-slate-500">{isKa ? 'ქართული თარგმანი' : 'Georgian'}</div>
                  <textarea
                    rows={3}
                    value={editTarget}
                    onChange={(e) => setEditTarget(e.target.value)}
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-xs leading-relaxed text-white focus:border-[var(--qg-accent)] focus:outline-none"
                  />
                </div>

                <input
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder={isKa ? 'კონტექსტის შენიშვნა…' : 'Context note…'}
                  className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-1.5 text-xs text-slate-200 focus:border-[var(--qg-accent)] focus:outline-none"
                />

                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => handleSaveRecordEdit('approved')}
                    className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-[var(--qg-canvas)] hover:bg-emerald-400"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{isKa ? 'დამტკიცება' : 'Approve'}</span>
                  </button>
                  <button
                    onClick={() => handleSaveRecordEdit('needs_review')}
                    className="qg-btn-ghost flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-amber-300"
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>{isKa ? 'გადასამოწმ.' : 'Review'}</span>
                  </button>
                  <button
                    onClick={() => handleSaveRecordEdit('rejected')}
                    className="qg-btn-ghost flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-rose-300"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    <span>{isKa ? 'უარყოფა' : 'Reject'}</span>
                  </button>
                  <button
                    onClick={handleConvertToGlossary}
                    className="qg-btn-ghost flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-[var(--qg-accent)]"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    <span>{isKa ? 'ლექსიკონში' : 'To Glossary'}</span>
                  </button>
                </div>

                {/* Metadata */}
                <div className="grid grid-cols-2 gap-2 border-t border-[var(--qg-border)] pt-3 text-[11px] text-slate-400">
                  <div>
                    <span className="text-slate-500">{isKa ? 'პროექტი:' : 'Project:'}</span>{' '}
                    <span className="text-slate-200">{selectedRecord.projectName}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isKa ? 'კატეგორია:' : 'Category:'}</span>{' '}
                    <span className="text-slate-200 capitalize">{selectedRecord.contextCategory || '—'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isKa ? 'მოსაუბრე:' : 'Speaker:'}</span>{' '}
                    <span className="text-slate-200">{selectedRecord.speaker ?? '—'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isKa ? 'გამოყ.:' : 'Reuses:'}</span>{' '}
                    <span className="font-mono text-[var(--qg-accent)]">{selectedRecord.reuseCount ?? 0}</span>
                  </div>
                  {selectedRecord.aiModel && (
                    <div className="col-span-2">
                      <span className="text-slate-500">{isKa ? 'მოდელი:' : 'Model:'}</span>{' '}
                      <span className="font-mono text-violet-300">{selectedRecord.aiModel}</span>
                    </div>
                  )}
                </div>

                {/* Version History */}
                <div className="space-y-2 border-t border-[var(--qg-border)] pt-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
                    <History className="h-3.5 w-3.5 text-[var(--qg-accent)]" />
                    <span>{isKa ? 'ვერსიების ისტორია' : 'Version History'}</span>
                    <span className="ml-auto font-mono text-[10px] text-slate-500">
                      {selectedRecord.versionHistory?.length ?? 0}
                    </span>
                  </div>
                  {!selectedRecord.versionHistory?.length ? (
                    <p className="text-[11px] text-slate-500">
                      {isKa ? 'ცვლილებები ჯერ არ დაფიქსირებულა.' : 'No edits recorded yet.'}
                    </p>
                  ) : (
                    <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                      {selectedRecord.versionHistory.slice().reverse().map((v, i) => (
                        <div key={i} className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2.5 text-[11px] space-y-1">
                          <div className="flex items-center justify-between text-[10px] text-slate-500">
                            <span className="capitalize">{v.changeSource}</span>
                            <span>{new Date(v.changedAt).toLocaleString()}</span>
                          </div>
                          <div className="text-slate-400 line-through">{v.previousText}</div>
                          <div className="text-emerald-300">{v.updatedText}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ANALYTICS TAB */}
      {tab === 'analytics' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: isKa ? 'სულ ჩანაწერი' : 'Total Records', value: analytics.totalRecords, cls: 'text-white' },
              { label: isKa ? 'დამტკიცებული' : 'Approved', value: analytics.approvedRecords, cls: 'text-emerald-400' },
              { label: isKa ? 'აცილებული Gemini მოთხ.' : 'Avoided Gemini Requests', value: analytics.avoidedGeminiRequests, cls: 'text-[var(--qg-accent)]' },
              {
                label: isKa ? 'დაზოგილი ტოკენები (შეფ.)' : 'Est. Tokens Saved',
                value: analytics.estimatedTokensSaved !== null ? analytics.estimatedTokensSaved.toLocaleString() : '—',
                cls: 'text-violet-300',
              },
            ].map((kpi) => (
              <div key={kpi.label} className="qg-card rounded-xl p-4">
                <div className="text-[11px] text-slate-400">{kpi.label}</div>
                <div className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${kpi.cls}`}>{kpi.value}</div>
              </div>
            ))}
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="qg-card rounded-xl p-4 space-y-2">
              <div className="text-xs font-semibold text-white">{isKa ? 'სტატუსების განაწილება' : 'Status Breakdown'}</div>
              <div className="space-y-1.5 text-xs">
                {[
                  { label: isKa ? 'დამტკიცებული' : 'Approved', v: analytics.approvedRecords, c: 'bg-emerald-500' },
                  { label: isKa ? 'გადაუმოწმებელი' : 'Unreviewed', v: analytics.unreviewedRecords, c: 'bg-slate-400' },
                  { label: isKa ? 'გადასამოწმებელი' : 'Needs Review', v: analytics.needsReviewRecords, c: 'bg-amber-400' },
                  { label: isKa ? 'უარყოფილი' : 'Rejected', v: analytics.rejectedRecords, c: 'bg-rose-500' },
                  { label: isKa ? 'მოძველებული' : 'Outdated', v: analytics.outdatedRecords, c: 'bg-violet-400' },
                ].map((row) => {
                  const pct = analytics.totalRecords > 0 ? Math.round((row.v / analytics.totalRecords) * 100) : 0;
                  return (
                    <div key={row.label} className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-slate-300">{row.label}</span>
                        <span className="font-mono tabular-nums text-slate-400">{row.v} ({pct}%)</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--qg-elevated)]">
                        <div className={`h-full rounded-full ${row.c}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="qg-card rounded-xl p-4 space-y-2">
              <div className="text-xs font-semibold text-white">{isKa ? 'დამთხვევების ტიპები' : 'Match Distribution'}</div>
              <div className="space-y-2 pt-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-300">{isKa ? 'ზუსტი (Exact)' : 'Exact matches'}</span>
                  <span className="font-mono text-[var(--qg-accent)] tabular-nums">{analytics.exactMatches}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-300">{isKa ? 'მსგავსი (Fuzzy)' : 'Fuzzy matches'}</span>
                  <span className="font-mono text-amber-300 tabular-nums">{analytics.fuzzyMatches}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-300">{isKa ? 'კონტექსტური' : 'Contextual matches'}</span>
                  <span className="font-mono text-violet-300 tabular-nums">{analytics.contextualMatches}</span>
                </div>
                <div className="flex justify-between border-t border-[var(--qg-border)] pt-2">
                  <span className="text-slate-300">{isKa ? 'სულ განმეორებითი გამოყ.' : 'Total reuses'}</span>
                  <span className="font-mono text-emerald-300 tabular-nums">{analytics.totalReuses}</span>
                </div>
                <div className="text-[10px] text-slate-500 pt-1">
                  {analytics.avgTokensPerEntryMeasured !== null
                    ? isKa
                      ? `დათვლილია რეალური საშუალოდან: ${analytics.avgTokensPerEntryMeasured} ტოკენი/სტრ.`
                      : `Based on measured average: ${analytics.avgTokensPerEntryMeasured} tokens/entry`
                    : isKa
                      ? 'ტოკენების შეფასება გამოჩნდება პირველი რეალური Gemini გაზომვის შემდეგ.'
                      : 'Token estimate unlocks after measured Gemini usage is recorded.'}
                </div>
              </div>
            </div>

            <div className="qg-card rounded-xl p-4 space-y-2">
              <div className="text-xs font-semibold text-white">{isKa ? 'ზრდა დროში' : 'Memory Growth'}</div>
              {analytics.growthByDay.length === 0 ? (
                <p className="pt-4 text-xs text-slate-500">{isKa ? 'მონაცემები ჯერ არ არის.' : 'No timeline data yet.'}</p>
              ) : (
                <div className="flex h-36 items-end gap-1.5 pt-4">
                  {(() => {
                    const max = Math.max(1, ...analytics.growthByDay.map((d) => d.count));
                    return analytics.growthByDay.map((d) => (
                      <div key={d.date} className="group flex flex-1 flex-col items-center gap-1" title={`${d.date}: ${d.count}`}>
                        <div
                          className="w-full rounded-t bg-gradient-to-t from-[var(--qg-accent-dim)] to-[var(--qg-accent)] transition-all group-hover:from-[var(--qg-accent)] group-hover:to-[var(--qg-accent)]"
                          style={{ height: `${Math.max(8, Math.round((d.count / max) * 100))}%` }}
                        />
                        <span className="text-[8px] text-slate-500 tabular-nums">{d.date.slice(5)}</span>
                      </div>
                    ));
                  })()}
                </div>
              )}
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="qg-card rounded-xl p-4 space-y-2">
              <div className="text-xs font-semibold text-white">{isKa ? 'ყველაზე ხშირად გამოყენებული' : 'Most Reused Translations'}</div>
              {analytics.topReused.length === 0 ? (
                <p className="text-xs text-slate-500">{isKa ? 'ჯერ არ არის გამოყენებული ჩანაწერები.' : 'No reused records yet.'}</p>
              ) : (
                <div className="space-y-1.5">
                  {analytics.topReused.map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <div className="truncate text-slate-200">{r.sourceText}</div>
                        <div className="truncate text-[var(--qg-accent)]">{r.targetText}</div>
                      </div>
                      <span className="shrink-0 font-mono font-semibold text-emerald-400 tabular-nums">×{r.reuseCount}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="qg-card rounded-xl p-4 space-y-2">
              <div className="text-xs font-semibold text-white">{isKa ? 'ხშირად განმეორებადი ორიგინალები' : 'Most Repeated Sources'}</div>
              {analytics.topRepeatedSources.length === 0 ? (
                <p className="text-xs text-slate-500">{isKa ? 'განმეორებები არ დაფიქსირებულა.' : 'No repeated sources found.'}</p>
              ) : (
                <div className="space-y-1.5">
                  {analytics.topRepeatedSources.map((s) => (
                    <div key={s.sourceText} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs">
                      <span className="truncate text-slate-200">{s.sourceText}</span>
                      <span className="shrink-0 font-mono text-amber-300 tabular-nums">{s.count}×</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* IMPORT / EXPORT TAB */}
      {tab === 'io' && (
        <div className="grid gap-5 md:grid-cols-2">
          <div className="qg-card space-y-4 rounded-xl p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Download className="h-4 w-4 text-[var(--qg-accent)]" />
              <span>{isKa ? 'მეხსიერების ექსპორტი' : 'Export Memory'}</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {[
                { label: isKa ? 'ყველა (.json)' : 'All (.json)', fn: () => triggerFileDownload('qartugame_tm_all.json', exportTmToJson(normalizedRecords, 'all'), 'application/json') },
                { label: isKa ? 'ყველა (.csv)' : 'All (.csv)', fn: () => triggerFileDownload('qartugame_tm_all.csv', exportTmToCsv(normalizedRecords, 'all'), 'text/csv;charset=utf-8') },
                { label: isKa ? 'გლობალური (.json)' : 'Global (.json)', fn: () => triggerFileDownload('qartugame_tm_global.json', exportTmToJson(normalizedRecords, 'global'), 'application/json') },
                { label: isKa ? 'მიმდინარე პროექტი (.json)' : 'Active Project (.json)', fn: () => activeProject && triggerFileDownload(`${activeProject.name.replace(/\s+/g, '_')}_tm.json`, exportTmToJson(normalizedRecords, 'project', activeProject.id), 'application/json'), disabled: !activeProject },
              ].map((btn) => (
                <button
                  key={btn.label}
                  onClick={btn.fn}
                  disabled={btn.disabled || normalizedRecords.length === 0}
                  className="qg-btn-ghost flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-medium disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5 text-[var(--qg-accent)]" />
                  <span>{btn.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="qg-card space-y-4 rounded-xl p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Upload className="h-4 w-4 text-emerald-400" />
              <span>{isKa ? 'მეხსიერების იმპორტი (წინასწარი ნახვით)' : 'Import Memory (with Preview)'}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={importScope}
                onChange={(e) => setImportScope(e.target.value as TmScope)}
                className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="global">{isKa ? 'გლობალურ მეხსიერებაში' : 'Into Global TM'}</option>
                <option value="project">{isKa ? 'მიმდინარე პროექტში' : 'Into Active Project'}</option>
              </select>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,.csv"
                className="hidden"
                onChange={(e) => void handleImportFile(e)}
              />
              <button
                onClick={() => importInputRef.current?.click()}
                className="qg-btn-primary rounded-lg px-4 py-1.5 text-xs"
              >
                {isKa ? 'აირჩიეთ JSON / CSV' : 'Choose JSON / CSV'}
              </button>
            </div>

            {importPreview && (
              <div className="space-y-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4 text-xs">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded bg-[var(--qg-rail)] p-2">
                    <div className="text-[10px] text-slate-400">{isKa ? 'ახალი' : 'New'}</div>
                    <div className="font-mono text-base font-semibold text-emerald-400">{importPreview.newRecords.length}</div>
                  </div>
                  <div className="rounded bg-[var(--qg-rail)] p-2">
                    <div className="text-[10px] text-slate-400">{isKa ? 'დუბლიკატი' : 'Duplicates'}</div>
                    <div className="font-mono text-base font-semibold text-slate-300">{importPreview.duplicates.length}</div>
                  </div>
                  <div className="rounded bg-[var(--qg-rail)] p-2">
                    <div className="text-[10px] text-slate-400">{isKa ? 'კონფლიქტი' : 'Conflicts'}</div>
                    <div className="font-mono text-base font-semibold text-amber-400">{importPreview.conflicts.length}</div>
                  </div>
                  <div className="rounded bg-[var(--qg-rail)] p-2">
                    <div className="text-[10px] text-slate-400">{isKa ? 'არასწორი' : 'Invalid'}</div>
                    <div className="font-mono text-base font-semibold text-rose-400">{importPreview.invalid.length}</div>
                  </div>
                </div>

                {importPreview.conflicts.length > 0 && (
                  <label className="flex items-center gap-2 text-[11px] text-amber-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={overwriteApproved}
                      onChange={(e) => setOverwriteApproved(e.target.checked)}
                      className="h-3.5 w-3.5 accent-amber-400"
                    />
                    <span>
                      {isKa
                        ? 'დავრთო უკვე დამტკიცებული თარგმანების გადაწერის ნება (ვერსია შეინახება)'
                        : 'Allow overwriting already approved translations (history preserved)'}
                    </span>
                  </label>
                )}

                <div className="flex items-center gap-2">
                  <button
                    onClick={handleConfirmImport}
                    className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[var(--qg-canvas)] hover:bg-emerald-400"
                  >
                    {isKa ? 'იმპორტის დადასტურება' : 'Confirm Import'}
                  </button>
                  <button
                    onClick={() => setImportPreview(null)}
                    className="qg-btn-ghost rounded-lg px-3 py-1.5 text-xs"
                  >
                    {isKa ? 'გაუქმება' : 'Cancel'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SETTINGS TAB */}
      {tab === 'settings' && (
        <div className="grid gap-5 md:grid-cols-2">
          <div className="qg-card space-y-4 rounded-xl p-5 text-xs">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-[var(--qg-accent)]" />
              <span>{isKa ? 'არეალი და პრიორიტეტი' : 'Scope & Priority'}</span>
            </div>

            {[
              { key: 'enabled' as const, label: isKa ? 'Translation Memory ჩართულია' : 'Enable Translation Memory' },
              { key: 'enableProject' as const, label: isKa ? 'პროექტის მეხსიერება' : 'Enable Project Memory' },
              { key: 'enableGlobal' as const, label: isKa ? 'გლობალური მეხსიერება (ყველა თამაშში)' : 'Enable Global Memory (cross-game)' },
            ].map((item) => (
              <label key={item.key} className="flex cursor-pointer items-center justify-between">
                <span className="text-slate-200">{item.label}</span>
                <input
                  type="checkbox"
                  checked={tmSettings[item.key]}
                  onChange={(e) => updateTmSettings({ [item.key]: e.target.checked })}
                  className="h-4 w-4 accent-[var(--qg-accent)]"
                />
              </label>
            ))}

            <div className="flex items-center justify-between">
              <span className="text-slate-200">{isKa ? 'პრიორიტეტი' : 'Priority'}</span>
              <select
                value={tmSettings.priority}
                onChange={(e) => updateTmSettings({ priority: e.target.value as TmSettings['priority'] })}
                className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-1 text-xs text-white"
              >
                <option value="project_first">{isKa ? 'ჯერ პროექტი' : 'Project first'}</option>
                <option value="global_first">{isKa ? 'ჯერ გლობალური' : 'Global first'}</option>
              </select>
            </div>

            <div className="border-t border-[var(--qg-border)] pt-3 space-y-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-violet-300">
                <Sparkles className="h-3.5 w-3.5" />
                <span>{isKa ? 'Gemini ტოკენების ოპტიმიზაცია' : 'Gemini Token Optimization'}</span>
              </div>
              <label className="flex cursor-pointer items-center justify-between gap-3">
                <div>
                  <div className="text-slate-200">{isKa ? 'ავტო-ჩასმა ზუსტი დამტკიცებულისთვის' : 'Auto-apply exact approved matches'}</div>
                  <div className="text-[10px] text-slate-500">{isKa ? 'ნაგულისხმევად გამორთულია' : 'Disabled by default for safety'}</div>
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
                  <div className="text-slate-200">{isKa ? 'ავტო-ჩასმა ნორმალიზებული დამტკიცებულისთვის' : 'Auto-apply normalized approved matches'}</div>
                  <div className="text-[10px] text-slate-500">{isKa ? 'მხოლოდ იდენტური ცვლადების დროს' : 'Only when placeholders match identically'}</div>
                </div>
                <input
                  type="checkbox"
                  checked={tmSettings.autoApplyNormalizedApproved}
                  onChange={(e) => updateTmSettings({ autoApplyNormalizedApproved: e.target.checked })}
                  className="h-4 w-4 accent-[var(--qg-accent)]"
                />
              </label>
              <div className="flex items-center justify-between">
                <span className="text-slate-200">{isKa ? 'მაქს. AI მაგალითი ბეტჩში' : 'Max AI context examples'}</span>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={tmSettings.maxExamplesForAi}
                  onChange={(e) => updateTmSettings({ maxExamplesForAi: Math.max(0, Math.min(10, Number(e.target.value) || 0)) })}
                  className="w-16 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-right font-mono text-white"
                />
              </div>
            </div>
          </div>

          <div className="qg-card space-y-4 rounded-xl p-5 text-xs">
            <div className="text-sm font-semibold text-white">
              {isKa ? 'მსგავსების ზღვრები და გამონაკლისები' : 'Thresholds & Excluded Projects'}
            </div>

            {[
              { key: 'extremelySimilarPct' as const, label: isKa ? 'უკიდურესად მსგავსი (%)' : 'Extremely similar (%)', min: 90, max: 99 },
              { key: 'highSimilarityPct' as const, label: isKa ? 'მაღალი მსგავსება (%)' : 'High similarity (%)', min: 75, max: 94 },
              { key: 'minFuzzyPct' as const, label: isKa ? 'მინიმალური დამთხვევა (%)' : 'Minimum fuzzy threshold (%)', min: 50, max: 85 },
            ].map((item) => (
              <div key={item.key} className="space-y-1">
                <div className="flex justify-between text-slate-300">
                  <span>{item.label}</span>
                  <span className="font-mono text-[var(--qg-accent)] tabular-nums">{tmSettings[item.key]}%</span>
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
                <span className="text-slate-200">{isKa ? 'რეგისტრის შენარჩუნება ზუსტში' : 'Preserve case in exact match'}</span>
                <input
                  type="checkbox"
                  checked={tmSettings.preserveCaseInExact}
                  onChange={(e) => updateTmSettings({ preserveCaseInExact: e.target.checked })}
                  className="h-4 w-4 accent-[var(--qg-accent)]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between">
                <span className="text-slate-200">{isKa ? 'პუნქტუაციის შენარჩუნება ზუსტში' : 'Preserve punctuation in exact match'}</span>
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
                <div className="text-[11px] font-medium text-slate-300">
                  {isKa ? 'გამორიცხული პროექტები (გლობალური ძებნიდან)' : 'Excluded Projects (from Global TM)'}
                </div>
                <div className="max-h-36 space-y-1 overflow-y-auto">
                  {projects.map((p) => {
                    const excluded = tmSettings.excludedProjectIds.includes(p.id);
                    return (
                      <label key={p.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-[var(--qg-surface)]">
                        <input
                          type="checkbox"
                          checked={excluded}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...tmSettings.excludedProjectIds, p.id]
                              : tmSettings.excludedProjectIds.filter((id) => id !== p.id);
                            updateTmSettings({ excludedProjectIds: next });
                          }}
                          className="h-3.5 w-3.5 accent-rose-400"
                        />
                        <span className="truncate text-slate-200">{p.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
