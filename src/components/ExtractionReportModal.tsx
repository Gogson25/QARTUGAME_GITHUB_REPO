import React, { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  FileText,
  Filter,
  Layers,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import type { ExtractionResourceReport, ExtractionScanCounts, InterfaceLang } from '../shared/types';

interface ExtractionReportModalProps {
  lang: InterfaceLang;
  isOpen: boolean;
  gameName: string;
  engine: string;
  profile: string;
  selectedCulture?: string;
  detectedCultures: string[];
  counts?: ExtractionScanCounts;
  resources: ExtractionResourceReport[];
  warnings: string[];
  onClose: () => void;
}

export function ExtractionReportModal({
  lang,
  isOpen,
  gameName,
  engine,
  profile,
  selectedCulture,
  detectedCultures,
  counts,
  resources,
  warnings,
  onClose,
}: ExtractionReportModalProps) {
  const isKa = lang === 'ka';
  const [filterType, setFilterType] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');

  if (!isOpen) return null;

  const filteredResources = resources.filter((r) => {
    if (filterType === 'included' && !r.includedInMainTable) return false;
    if (filterType === 'errors' && r.status !== 'error' && r.status !== 'unsupported') return false;
    if (filterType === 'engine' && !r.isEngineResource) return false;
    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      return r.internalPath.toLowerCase().includes(q) || r.archivePath.toLowerCase().includes(q) || r.detectedLanguage.toLowerCase().includes(q);
    }
    return true;
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col rounded-2xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--qg-border)] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--qg-accent)]/10 text-[var(--qg-accent)]">
              <Archive className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">
                {isKa ? 'ექსტრაქციისა და რესურსების ანგარიში' : 'Extraction & Resource Report'}
              </h2>
              <p className="text-xs text-slate-400">
                {gameName} · {engine} · {profile} · Primary Culture: <span className="font-semibold text-[var(--qg-accent)]">{selectedCulture ?? 'en'}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-[var(--qg-elevated)] hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Stats Grid */}
        {counts && (
          <div className="grid grid-cols-2 gap-3 border-b border-[var(--qg-border)] bg-[var(--qg-canvas)] p-6 sm:grid-cols-4 lg:grid-cols-8">
            <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-3 text-center">
              <div className="text-[10px] font-medium text-slate-400">{isKa ? 'არქივები' : 'Archives'}</div>
              <div className="text-lg font-bold text-white">{counts.archivesInspected}</div>
            </div>
            <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-3 text-center">
              <div className="text-[10px] font-medium text-slate-400">{isKa ? 'LOCRES ნაპოვნი' : 'LOCRES Found'}</div>
              <div className="text-lg font-bold text-[var(--qg-accent)]">{counts.locresDiscovered}</div>
            </div>
            <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-3 text-center">
              <div className="text-[10px] font-medium text-slate-400">{isKa ? 'LOCRES დამუშავებული' : 'LOCRES Parsed'}</div>
              <div className="text-lg font-bold text-emerald-400">{counts.locresParsed}</div>
            </div>
            <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-3 text-center">
              <div className="text-[10px] font-medium text-slate-400">{isKa ? 'უნიკალური სტრიქონი' : 'Valid Unique'}</div>
              <div className="text-lg font-bold text-emerald-400">{counts.validUniqueEntries}</div>
            </div>
            <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-3 text-center">
              <div className="text-[10px] font-medium text-slate-400">{isKa ? 'დუბლიკატი' : 'Duplicates'}</div>
              <div className="text-lg font-bold text-amber-400">{counts.duplicateEntries}</div>
            </div>
            <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-3 text-center">
              <div className="text-[10px] font-medium text-slate-400">{isKa ? 'არავალიდური' : 'Invalid'}</div>
              <div className="text-lg font-bold text-red-400">{counts.invalidRecords}</div>
            </div>
            <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-3 text-center">
              <div className="text-[10px] font-medium text-slate-400">{isKa ? 'შრიფტები' : 'Fonts'}</div>
              <div className="text-lg font-bold text-purple-400">{counts.fontsDiscovered}</div>
            </div>
            <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-3 text-center">
              <div className="text-[10px] font-medium text-slate-400">{isKa ? 'დრო (წმ)' : 'Elapsed (s)'}</div>
              <div className="text-lg font-bold text-slate-200">{counts.elapsedSeconds}s</div>
            </div>
          </div>
        )}

        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--qg-border)] px-6 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setFilterType('all')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                filterType === 'all' ? 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)]' : 'bg-[var(--qg-surface)] text-slate-300 hover:bg-[var(--qg-elevated)]'
              }`}
            >
              {isKa ? 'ყველა რესურსი' : `All Resources (${resources.length})`}
            </button>
            <button
              type="button"
              onClick={() => setFilterType('included')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                filterType === 'included' ? 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)]' : 'bg-[var(--qg-surface)] text-slate-300 hover:bg-[var(--qg-elevated)]'
              }`}
            >
              {isKa ? 'მთავარ ცხრილში ჩართული' : `Included in Table (${resources.filter((r) => r.includedInMainTable).length})`}
            </button>
            <button
              type="button"
              onClick={() => setFilterType('engine')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                filterType === 'engine' ? 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)]' : 'bg-[var(--qg-surface)] text-slate-300 hover:bg-[var(--qg-elevated)]'
              }`}
            >
              {isKa ? 'ძრავის რესურსები' : `Engine Built-in (${resources.filter((r) => r.isEngineResource).length})`}
            </button>
            <button
              type="button"
              onClick={() => setFilterType('errors')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                filterType === 'errors' ? 'bg-red-500 text-white' : 'bg-[var(--qg-surface)] text-slate-300 hover:bg-[var(--qg-elevated)]'
              }`}
            >
              {isKa ? 'გაფრთხილებები / შეცდომები' : `Errors / Unsupported (${resources.filter((r) => r.status === 'error' || r.status === 'unsupported').length})`}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              placeholder={isKa ? 'ძებნა გზით ან არქივით...' : 'Search path or archive...'}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:border-[var(--qg-accent)] focus:outline-none"
            />
          </div>
        </div>

        {/* Resources Table */}
        <div className="flex-1 overflow-y-auto p-6">
          {filteredResources.length === 0 ? (
            <div className="py-12 text-center text-slate-500">
              {isKa ? 'რესურსები ვერ მოიძებნა ამ ფილტრით.' : 'No resources match the selected filter.'}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--qg-border)]">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-[var(--qg-rail)] text-[10px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-4 py-3">{isKa ? 'არქივი / წყარო' : 'Archive / Source'}</th>
                    <th className="px-4 py-3">{isKa ? 'შიდა გზა' : 'Internal Path'}</th>
                    <th className="px-4 py-3">{isKa ? 'ენა / კულტურა' : 'Culture'}</th>
                    <th className="px-4 py-3">{isKa ? 'პარსერი' : 'Parser'}</th>
                    <th className="px-4 py-3 text-right">{isKa ? 'ნაპოვნია' : 'Raw'}</th>
                    <th className="px-4 py-3 text-right">{isKa ? 'ვალიდური' : 'Valid'}</th>
                    <th className="px-4 py-3 text-right">{isKa ? 'დუბლიკატი' : 'Dup'}</th>
                    <th className="px-4 py-3 text-center">{isKa ? 'სტატუსი' : 'Status'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--qg-border)]">
                  {filteredResources.map((res) => (
                    <tr key={res.id} className="hover:bg-[var(--qg-rail)]">
                      <td className="max-w-[180px] truncate px-4 py-3 font-medium text-slate-200" title={res.archivePath}>
                        {res.archivePath}
                      </td>
                      <td className="max-w-[280px] truncate px-4 py-3 font-mono text-slate-300" title={res.internalPath}>
                        {res.internalPath}
                      </td>
                      <td className="px-4 py-3">
                        <span className="rounded bg-[var(--qg-elevated)] px-2 py-0.5 font-mono text-[10px] text-[var(--qg-accent)]">
                          {res.detectedLanguage}
                        </span>
                        {res.isEngineResource && (
                          <span className="ml-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[9px] text-slate-400">Engine</span>
                        )}
                        {res.isModResource && (
                          <span className="ml-1.5 rounded bg-purple-950 px-1.5 py-0.5 text-[9px] text-purple-300">Mod</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-400">{res.parserUsed}</td>
                      <td className="px-4 py-3 text-right font-mono text-slate-300">{res.rawEntriesFound}</td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-emerald-400">{res.validEntriesCount}</td>
                      <td className="px-4 py-3 text-right font-mono text-amber-400">{res.duplicateCount}</td>
                      <td className="px-4 py-3 text-center">
                        {res.includedInMainTable ? (
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-950/80 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" /> Included
                          </span>
                        ) : res.status === 'parsed' ? (
                          <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-400">
                            Parsed (Skipped)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded bg-red-950/80 px-2 py-0.5 text-[10px] font-medium text-red-300">
                            <XCircle className="h-3 w-3" /> {res.status}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {warnings.length > 0 && (
            <div className="mt-6 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
              <div className="mb-2 flex items-center gap-2 text-xs font-bold text-amber-300">
                <AlertTriangle className="h-4 w-4" />
                <span>{isKa ? 'ექსტრაქციის გაფრთხილებები' : 'Extraction Warnings & Notes'}</span>
              </div>
              <ul className="list-inside list-disc space-y-1 text-xs text-amber-200/80">
                {warnings.slice(0, 15).map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--qg-border)] px-6 py-4">
          <div className="text-xs text-slate-400">
            Detected Cultures: <span className="font-semibold text-slate-200">{detectedCultures.join(', ') || 'None'}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-[var(--qg-accent)] px-5 py-2 text-xs font-bold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)]"
          >
            {isKa ? 'დახურვა' : 'Close Report'}
          </button>
        </div>
      </div>
    </div>
  );
}
