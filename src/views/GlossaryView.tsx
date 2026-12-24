import React, { useMemo, useState } from 'react';
import { BookOpen, Check, Download, Lock, Plus, Trash2, Unlock, Upload } from 'lucide-react';
import type { GameProject, GlossaryTerm, InterfaceLang } from '../shared/types';
import { triggerFileDownload } from '../shared/fileFormats';
import {
  Button,
  EmptyState,
  InlineNotice,
  Input,
  PageHeader,
  Panel,
  SearchInput,
  SegmentedControl,
  Select,
} from '../components/ui/Primitives';

interface GlossaryViewProps {
  lang: InterfaceLang;
  project: GameProject | null;
  glossary: GlossaryTerm[];
  onAddGlossaryTerm: (term: Omit<GlossaryTerm, 'id'>) => void;
  onDeleteGlossaryTerm: (id: string) => void;
  onImportGlossary: (projectId: string, terms: Array<Omit<GlossaryTerm, 'id' | 'projectId'>>) => void;
  onOpenWizard: () => void;
}

const CATEGORIES = ['general', 'ui', 'character', 'location', 'item', 'quest', 'system'];

function parseCsvRows(content: string): string[][] {
  const cleaned = content.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];
    if (ch === '"' && inQuotes && next === '"') {
      cell += '"';
      i += 1;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      row.push(cell);
      cell = '';
    } else if ((ch === '\n' || (ch === '\r' && next === '\n')) && !inQuotes) {
      row.push(cell);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      cell = '';
      if (ch === '\r') i += 1;
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim().length > 0)) rows.push(row);
  return rows;
}

export function GlossaryView({
  lang,
  project,
  glossary,
  onAddGlossaryTerm,
  onDeleteGlossaryTerm,
  onImportGlossary,
  onOpenWizard,
}: GlossaryViewProps) {
  const isKa = lang === 'ka';
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [lockFilter, setLockFilter] = useState<'all' | 'locked' | 'unlocked'>('all');

  const [sourceTerm, setSourceTerm] = useState('');
  const [targetTerm, setTargetTerm] = useState('');
  const [contextNote, setContextNote] = useState('');
  const [category, setCategory] = useState('general');
  const [locked, setLocked] = useState(true);
  const [importMsg, setImportMsg] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return glossary.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (lockFilter === 'locked' && !item.locked) return false;
      if (lockFilter === 'unlocked' && item.locked) return false;
      if (!q) return true;
      return (
        item.sourceTerm.toLowerCase().includes(q) ||
        item.targetTerm.toLowerCase().includes(q) ||
        (item.context ?? '').toLowerCase().includes(q)
      );
    });
  }, [glossary, search, categoryFilter, lockFilter]);

  const handleAdd = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!project || !sourceTerm.trim() || !targetTerm.trim()) return;
    onAddGlossaryTerm({
      projectId: project.id,
      sourceTerm: sourceTerm.trim(),
      targetTerm: targetTerm.trim(),
      context: contextNote.trim() || undefined,
      alternatives: [],
      locked,
      category,
    });
    setSourceTerm('');
    setTargetTerm('');
    setContextNote('');
  };

  const handleExportCsv = () => {
    const esc = (s: string) => `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
    const rows = ['sourceTerm,targetTerm,category,locked,context'];
    for (const g of glossary) {
      rows.push([g.sourceTerm, g.targetTerm, g.category, g.locked ? 'true' : 'false', g.context ?? ''].map(esc).join(','));
    }
    triggerFileDownload(
      `${(project?.name ?? 'qartugame').replace(/\s+/g, '_')}_glossary.csv`,
      `\uFEFF${rows.join('\n')}`,
      'text/csv;charset=utf-8',
    );
  };

  const handleImportFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file || !project) return;
    const content = await file.text();
    let parsed: Array<Omit<GlossaryTerm, 'id' | 'projectId'>> = [];

    if (file.name.toLowerCase().endsWith('.json')) {
      try {
        const raw = JSON.parse(content) as unknown;
        if (Array.isArray(raw)) {
          parsed = raw
            .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
            .map((r) => ({
              sourceTerm: String(r.sourceTerm ?? r.source ?? '').trim(),
              targetTerm: String(r.targetTerm ?? r.target ?? '').trim(),
              context: r.context ? String(r.context) : undefined,
              alternatives: Array.isArray(r.alternatives) ? r.alternatives.map(String) : [],
              locked: Boolean(r.locked ?? true),
              category: String(r.category ?? 'general'),
            }))
            .filter((r) => r.sourceTerm && r.targetTerm);
        }
      } catch {
        setImportMsg(isKa ? 'JSON ფაილის წაკითხვა ვერ მოხერხდა.' : 'Could not parse glossary JSON file.');
      }
    } else {
      const rows = parseCsvRows(content);
      const startIdx = rows[0]?.[0]?.toLowerCase().includes('source') ? 1 : 0;
      for (let i = startIdx; i < rows.length; i++) {
        const row = rows[i];
        const src = row[0]?.trim();
        const tgt = row[1]?.trim();
        if (!src || !tgt) continue;
        parsed.push({
          sourceTerm: src,
          targetTerm: tgt,
          category: row[2]?.trim() || 'general',
          locked: row[3] ? row[3].trim().toLowerCase() !== 'false' : true,
          context: row[4]?.trim() || undefined,
          alternatives: [],
        });
      }
    }

    if (parsed.length > 0) {
      onImportGlossary(project.id, parsed);
      setImportMsg(
        isKa ? `იმპორტირებულია ${parsed.length} ტერმინი.` : `Imported ${parsed.length} glossary terms.`,
      );
    } else if (!importMsg) {
      setImportMsg(isKa ? 'ფაილში ვალიდური ტერმინები ვერ მოიძებნა.' : 'No valid glossary terms found in file.');
    }
    ev.target.value = '';
  };

  if (!project) {
    return (
      <div className="mx-auto max-w-[1200px] p-6 lg:p-8">
        <EmptyState
          icon={<BookOpen className="h-6 w-6" />}
          title={isKa ? 'გლოსარიუმისთვის აირჩიეთ თამაში' : 'Select a Game Project for Glossary'}
          description={
            isKa
              ? 'გლოსარიუმი ინახავს თამაშის ტერმინებს, პერსონაჟების სახელებს და დაბლოკილ თარგმანებს AI-სა და QA შემოწმებისთვის.'
              : 'Glossary stores canonical game terms, character names, and locked translations used by Gemini and QA validation.'
          }
          action={
            <Button variant="primary" onClick={onOpenWizard}>
              {isKa ? 'თამაშის დამატება' : 'Add Game'}
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="qg-fade-in mx-auto max-w-[1360px] space-y-5 p-6 lg:p-8">
      <PageHeader
        title={isKa ? 'გლოსარიუმი და ტერმინოლოგია' : 'Glossary & Terminology'}
        subtitle={
          isKa
            ? `${project.name} · ტერმინები ავტომატურად იგზავნება AI თარგმანში და მოწმდება ხარისხის კონტროლში.`
            : `${project.name} · Terms guide AI translation consistency and flag mismatches in Review QA.`
        }
        actions={
          <>
            <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--qg-border-strong)] bg-[var(--qg-elevated)] px-3 text-xs font-medium text-[var(--qg-text)] transition-colors hover:bg-[var(--qg-hover)] whitespace-nowrap shrink-0">
              <Upload className="h-3.5 w-3.5" />
              <span>{isKa ? 'იმპორტი (.csv / .json)' : 'Import (.csv / .json)'}</span>
              <input type="file" accept=".csv,.json" className="hidden" onChange={(e) => void handleImportFile(e)} />
            </label>
            <Button
              variant="secondary"
              size="sm"
              disabled={glossary.length === 0}
              leftIcon={<Download className="h-3.5 w-3.5" />}
              onClick={handleExportCsv}
            >
              {isKa ? 'ექსპორტი CSV' : 'Export CSV'}
            </Button>
          </>
        }
      />

      {importMsg && (
        <InlineNotice
          tone="info"
          action={
            <Button size="xs" variant="ghost" onClick={() => setImportMsg(null)}>
              {isKa ? 'დახურვა' : 'Dismiss'}
            </Button>
          }
        >
          {importMsg}
        </InlineNotice>
      )}

      {/* Quick Add Term Form */}
      <Panel className="p-4">
        <form onSubmit={handleAdd} className="grid gap-3 md:grid-cols-[1fr_1fr_130px_1fr_auto_auto] md:items-end">
          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[var(--qg-text-muted)]">
              {isKa ? 'წყაროს ტერმინი' : 'Source Term'}
            </label>
            <Input
              value={sourceTerm}
              onChange={(e) => setSourceTerm(e.target.value)}
              placeholder="e.g. Soulstone"
              required
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[var(--qg-text-muted)]">
              {isKa ? 'ქართული შესატყვისი' : 'Georgian Target'}
            </label>
            <Input
              value={targetTerm}
              onChange={(e) => setTargetTerm(e.target.value)}
              placeholder={isKa ? 'მაგ: სულის ქვა' : 'e.g. სულის ქვა'}
              required
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[var(--qg-text-muted)]">
              {isKa ? 'კატეგორია' : 'Category'}
            </label>
            <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full">
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[var(--qg-text-muted)]">
              {isKa ? 'კონტექსტი (არასავალდ.)' : 'Context Note'}
            </label>
            <Input
              value={contextNote}
              onChange={(e) => setContextNote(e.target.value)}
              placeholder={isKa ? 'ნივთი / პერსონაჟი…' : 'Usage note…'}
            />
          </div>
          <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 text-xs text-[var(--qg-text-secondary)]">
            <input
              type="checkbox"
              checked={locked}
              onChange={(e) => setLocked(e.target.checked)}
              className="accent-[var(--qg-accent)]"
            />
            <Lock className="h-3 w-3 text-[var(--qg-accent-soft)]" />
            <span>{isKa ? 'დაბლოკილი' : 'Locked'}</span>
          </label>
          <Button type="submit" variant="primary" size="sm" leftIcon={<Plus className="h-3.5 w-3.5" />}>
            {isKa ? 'დამატება' : 'Add Term'}
          </Button>
        </form>
      </Panel>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <SearchInput
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onClear={() => setSearch('')}
            placeholder={isKa ? 'ძებნა გლოსარიუმში…' : 'Search glossary terms…'}
            className="w-64"
          />
          <Select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
            <option value="all">{isKa ? 'ყველა კატეგორია' : 'All categories'}</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </div>

        <SegmentedControl
          value={lockFilter}
          onChange={setLockFilter}
          options={[
            { id: 'all', label: isKa ? 'ყველა' : 'All', count: glossary.length },
            { id: 'locked', label: isKa ? 'დაბლოკილი' : 'Locked', count: glossary.filter((g) => g.locked).length },
            { id: 'unlocked', label: isKa ? 'თავისუფალი' : 'Flexible', count: glossary.filter((g) => !g.locked).length },
          ]}
        />
      </div>

      {/* Glossary Table */}
      {glossary.length === 0 ? (
        <EmptyState
          icon={<BookOpen className="h-6 w-6" />}
          title={isKa ? 'გლოსარიუმი ცარიელია' : 'No Glossary Terms Yet'}
          description={
            isKa
              ? 'დაამატეთ ძირითადი ტერმინები ზემოთ ან შემოიტანეთ CSV/JSON ფაილიდან, რათა თარგმანი ერთგვაროვანი იყოს.'
              : 'Add canonical terms above or import from a CSV/JSON glossary to enforce terminology across strings.'
          }
        />
      ) : filtered.length === 0 ? (
        <Panel className="p-10 text-center text-xs text-[var(--qg-text-muted)]">
          {isKa ? 'ფილტრის მიხედვით ტერმინები ვერ მოიძებნა.' : 'No glossary terms match your active filter.'}
        </Panel>
      ) : (
        <Panel className="overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--qg-border)] bg-[var(--qg-rail)] text-[11px] font-medium text-[var(--qg-text-muted)]">
              <tr>
                <th className="px-4 py-2.5">{isKa ? 'წყარო' : 'Source Term'}</th>
                <th className="px-4 py-2.5">{isKa ? 'ქართული თარგმანი' : 'Georgian Target'}</th>
                <th className="px-4 py-2.5">{isKa ? 'კატეგორია' : 'Category'}</th>
                <th className="px-4 py-2.5">{isKa ? 'სტატუსი' : 'Enforcement'}</th>
                <th className="px-4 py-2.5">{isKa ? 'კონტექსტი' : 'Notes'}</th>
                <th className="w-14 px-4 py-2.5 text-right">{isKa ? 'მოქმ.' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--qg-border)]">
              {filtered.map((term) => (
                <tr key={term.id} className="hover:bg-[var(--qg-elevated)]/60">
                  <td className="px-4 py-2.5 font-mono font-medium text-[var(--qg-text)]">{term.sourceTerm}</td>
                  <td className="px-4 py-2.5 font-medium text-[var(--qg-accent-soft)]">{term.targetTerm}</td>
                  <td className="px-4 py-2.5 text-[var(--qg-text-secondary)]">{term.category}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] ${
                        term.locked ? 'text-[var(--qg-success)]' : 'text-[var(--qg-text-muted)]'
                      }`}
                    >
                      {term.locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                      <span>{term.locked ? (isKa ? 'სავალდებულო' : 'Strict') : isKa ? 'სარეკომენდაციო' : 'Advisory'}</span>
                    </span>
                  </td>
                  <td className="max-w-xs truncate px-4 py-2.5 text-[var(--qg-text-muted)]">
                    {term.context || '—'}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => onDeleteGlossaryTerm(term.id)}
                      title={isKa ? 'წაშლა' : 'Delete term'}
                      className="rounded p-1 text-[var(--qg-text-muted)] transition-colors hover:bg-[var(--qg-error)]/15 hover:text-[var(--qg-error)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-center justify-between border-t border-[var(--qg-border)] bg-[var(--qg-rail)] px-4 py-2 text-[11px] text-[var(--qg-text-muted)]">
            <span className="tabular-nums">
              {filtered.length} / {glossary.length} {isKa ? 'ტერმინი' : 'terms'}
            </span>
            <span className="inline-flex items-center gap-1 text-[var(--qg-success)]">
              <Check className="h-3 w-3" />
              {isKa ? 'ავტომატურად სინქრონიზებულია რედაქტორთან' : 'Synced with Translation Editor'}
            </span>
          </div>
        </Panel>
      )}
    </div>
  );
}
