import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Type, Upload } from 'lucide-react';
import type {
  FontInspectionResult,
  GameFontAsset,
  GameProject,
  InterfaceLang,
  ReplacementFont,
  TranslationEntry,
} from '../shared/types';
import { inspectFontBinary } from '../shared/parsers/fontInspector';
import { CURATED_GEORGIAN_FONTS } from '../shared/fontAnalyzer';

interface FontsViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  project: GameProject | null;
  fonts: GameFontAsset[];
  entries: TranslationEntry[];
  onAssignFont: (fontAssetId: string, replacementFontId: string) => void;
  onAddFontAsset: (font: GameFontAsset) => void;
}

const SAMPLE_MKHEDRULI = 'თამაშები ქართულად იწყება აქ — აბგდევზთიკლმნოპჟრსტუფქღყშჩცძწჭხჯჰ';
const SAMPLE_MTAVRULI = 'ᲐᲑᲒᲓᲔᲕᲖᲗᲘᲙᲚᲛᲜᲝᲞᲟᲠᲡᲢᲣᲤᲥᲦᲧᲨᲩᲪᲫᲬᲭᲮᲯᲰ';
const SAMPLE_PUNCT = 'ახალი თამაში · გაგრძელება · პარამეტრები · 1234567890 „“—?!';

export function FontsView({
  lang,
  isDesktop,
  project,
  fonts,
  entries,
  onAssignFont,
  onAddFontAsset,
}: FontsViewProps) {
  const isKa = lang === 'ka';
  const [selectedFontId, setSelectedFontId] = useState<string>(fonts[0]?.id ?? '');
  const [customFonts, setCustomFonts] = useState<ReplacementFont[]>([]);
  const [lastInspection, setLastInspection] = useState<FontInspectionResult | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [fontUrlMap, setFontUrlMap] = useState<Record<string, string>>({});

  const allReplacementFonts = [...CURATED_GEORGIAN_FONTS, ...customFonts];
  const activeGameFont = fonts.find((f) => f.id === selectedFontId) ?? fonts[0] ?? null;
  const activeReplacement = allReplacementFonts.find((r) => r.id === activeGameFont?.replacementFontId) ?? null;

  const projectTexts = useMemo(
    () => entries.map((e) => e.translatedText).filter((s) => s.trim().length > 0),
    [entries],
  );

  const activeInspection = lastInspection ?? activeGameFont?.inspection ?? activeReplacement?.inspection ?? null;

  const handleImportLocalFont = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    setInspectError(null);
    try {
      const buf = await file.arrayBuffer();
      const inspection = inspectFontBinary(buf, projectTexts);
      setLastInspection(inspection);

      if (!inspection.valid) {
        setInspectError(inspection.error ?? (isKa ? 'ფონტის წაკითხვა ვერ მოხერხდა.' : 'Could not inspect font binary.'));
      }

      const blobUrl = URL.createObjectURL(file);
      const safeFamily = `QartuCustom_${Date.now()}`;
      try {
        const face = new FontFace(safeFamily, buf);
        await face.load();
        document.fonts.add(face);
      } catch {
        // Preview falls back gracefully if browser rejects malformed font
      }

      const newId = `custom-${Date.now()}`;
      setFontUrlMap((prev) => ({ ...prev, [newId]: blobUrl }));

      const newRep: ReplacementFont = {
        id: newId,
        name: inspection.familyName && inspection.familyName !== 'Unknown Family' ? inspection.familyName : file.name.replace(/\.(ttf|otf)$/i, ''),
        familyCss: `"${safeFamily}", "Noto Sans Georgian", sans-serif`,
        weightRange: inspection.subfamilyName || 'Regular',
        styleType: 'sans',
        license: inspection.license || 'User-provided file (verify redistribution rights)',
        redistributable: false,
        bundled: false,
        supportedRanges: inspection.ranges.map((r) => `${r.range} (${r.coveragePct}%)`),
        georgianCoveragePct: inspection.overallGeorgianPct,
        sourceUrl: '',
        notesKa: `ბინარული SFNT ანალიზი: ${inspection.totalGlyphCount} გლიფი · მხედრული ${inspection.mkhedruliComplete ? 'სრული' : 'არასრული'} · მთავრული ${inspection.mtavruliComplete ? 'სრული' : 'არასრული'}.`,
        notesEn: `Binary SFNT scan: ${inspection.totalGlyphCount} glyphs · Mkhedruli ${inspection.mkhedruliComplete ? 'complete' : 'incomplete'} · Mtavruli ${inspection.mtavruliComplete ? 'complete' : 'incomplete'}.`,
        inspection,
      };
      setCustomFonts((prev) => [newRep, ...prev]);

      if (project) {
        const basic = inspection.ranges.find((r) => r.id === 'basic');
        const asset: GameFontAsset = {
          id: `fnt_${Date.now()}`,
          projectId: project.id,
          name: file.name,
          internalPath: file.name,
          format: file.name.toLowerCase().endsWith('.otf') ? 'otf' : 'ttf',
          sizeBytes: file.size,
          usedInGame: true,
          hasGeorgianGlyphs: inspection.mkhedruliComplete,
          georgianCoveragePct: inspection.overallGeorgianPct,
          missingCharsSample: basic ? basic.missingChars.slice(0, 16) : [],
          status: inspection.valid ? (inspection.mkhedruliComplete ? 'validated' : 'needs_replacement') : 'unsupported',
          inspection,
        };
        onAddFontAsset(asset);
        setSelectedFontId(asset.id);
      }
    } catch (err) {
      setInspectError(err instanceof Error ? err.message : 'Font inspection failed');
    } finally {
      ev.target.value = '';
    }
  };

  const [inspectStatus, setInspectStatus] = useState<string | null>(null);

  const registerInspectedAsset = (fileName: string, internalPath: string, sizeBytes: number, inspection: FontInspectionResult) => {
    const newId = `custom-${Date.now()}`;
    const family =
      inspection.familyName && inspection.familyName !== 'Unknown Family'
        ? inspection.familyName
        : fileName.replace(/\.(ttf|otf|ufont|uasset)$/i, '');

    const newRep: ReplacementFont = {
      id: newId,
      name: family,
      familyCss: `"Noto Sans Georgian", sans-serif`,
      weightRange: inspection.subfamilyName || 'Regular',
      styleType: 'sans',
      license: inspection.license || 'User-provided file (verify redistribution rights)',
      redistributable: false,
      bundled: false,
      supportedRanges: inspection.ranges.map((r) => `${r.range} (${r.coveragePct}%)`),
      georgianCoveragePct: inspection.overallGeorgianPct,
      sourceUrl: '',
      notesKa: `ბინარული SFNT ანალიზი: ${inspection.totalGlyphCount} გლიფი · მხედრული ${inspection.mkhedruliComplete ? 'სრული' : 'არასრული'} · მთავრული ${inspection.mtavruliComplete ? 'სრული' : 'არასრული'}.`,
      notesEn: `Binary SFNT scan: ${inspection.totalGlyphCount} glyphs · Mkhedruli ${inspection.mkhedruliComplete ? 'complete' : 'incomplete'} · Mtavruli ${inspection.mtavruliComplete ? 'complete' : 'incomplete'}.`,
      inspection,
    };
    setCustomFonts((prev) => [newRep, ...prev]);

    if (project) {
      const basic = inspection.ranges.find((r) => r.id === 'basic');
      const lower = fileName.toLowerCase();
      const format: GameFontAsset['format'] = lower.endsWith('.otf')
        ? 'otf'
        : lower.endsWith('.ufont')
          ? 'ufont'
          : lower.endsWith('.uasset')
            ? 'uasset'
            : 'ttf';
      const asset: GameFontAsset = {
        id: `fnt_${Date.now()}`,
        projectId: project.id,
        name: fileName,
        internalPath,
        format,
        sizeBytes,
        usedInGame: true,
        hasGeorgianGlyphs: inspection.mkhedruliComplete,
        georgianCoveragePct: inspection.overallGeorgianPct,
        missingCharsSample: basic ? basic.missingChars.slice(0, 16) : [],
        status: inspection.valid ? (inspection.mkhedruliComplete ? 'validated' : 'needs_replacement') : 'unsupported',
        inspection,
      };
      onAddFontAsset(asset);
      setSelectedFontId(asset.id);
    }
  };

  const handleDesktopInspect = async () => {
    if (!isDesktop || !window.qartuAPI) return;
    setInspectError(null);
    setInspectStatus(null);
    const paths = await window.qartuAPI.selectFiles([
      { name: 'Game & Desktop Fonts', extensions: ['ttf', 'otf', 'ufont', 'uasset'] },
    ]);
    const picked = paths[0];
    if (!picked) return;

    const lower = picked.toLowerCase();
    let targetFontPath = picked;
    if (lower.endsWith('.ufont') || lower.endsWith('.uasset')) {
      const toolsRoot = await window.qartuAPI.getToolsDirectory();
      const baseName = picked.split(/[\\/]/).pop()?.replace(/\.(ufont|uasset)$/i, '') || `font_${Date.now()}`;
      const sep = toolsRoot.includes('\\') ? '\\' : '/';
      const extractedOut = `${toolsRoot}${sep}extracted-fonts${sep}${baseName}_${Date.now()}.ttf`;
      const extractRes = await window.qartuAPI.runUeHelper({
        mode: 'extract-font',
        inputPath: picked,
        outputPath: extractedOut,
        jobId: `font_extract_${Date.now()}`,
      });
      if (!extractRes.ok) {
        setInspectError(
          extractRes.error ||
            (isKa
              ? 'QartuUeHelper-ით .ufont-იდან SFNT ფონტის ამოღება ვერ მოხერხდა.'
              : 'Could not extract embedded SFNT font from .ufont container via QartuUeHelper.'),
        );
        return;
      }
      targetFontPath = extractedOut;
      setInspectStatus(
        isKa
          ? `ამოღებულია .ttf ფაილი: ${extractedOut}`
          : `Extracted embedded SFNT font to: ${extractedOut}`,
      );
    }

    const inspection = await window.qartuAPI.inspectFontFile(targetFontPath, projectTexts);
    setLastInspection(inspection);
    if (!inspection.valid) {
      setInspectError(inspection.error ?? 'Invalid font file');
      return;
    }

    const fileName = picked.split(/[\\/]/).pop() || 'font.ttf';
    registerInspectedAsset(fileName, picked, inspection.fileSizeBytes ?? 0, inspection);
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">{isKa ? 'ფონტების მენეჯერი და SFNT ანალიზი' : 'Font Manager & Binary Inspector'}</h1>
          <p className="mt-1 text-xs text-slate-400">
            {project ? `${project.name} · ` : ''}
            {isKa
              ? 'კითხულობს რეალურ .ttf/.otf/.ufont SFNT cmap (Format 4/12) ცხრილებს ქართული დიაპაზონებისთვის.'
              : 'Reads real .ttf/.otf/.ufont SFNT cmap (Format 4/12) tables across all Georgian Unicode ranges.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDesktop && (
            <button
              onClick={() => void handleDesktopInspect()}
              className="rounded-lg border border-[var(--qg-border)] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[var(--qg-surface)]"
            >
              {isKa ? 'დისკიდან შემოწმება (.ttf/.otf/.ufont)' : 'Inspect From Disk (.ttf/.otf/.ufont)'}
            </button>
          )}
          <label className="flex cursor-pointer items-center gap-2 rounded-lg bg-[var(--qg-accent)] px-3.5 py-2 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)]">
            <Upload className="h-3.5 w-3.5" />
            <span>{isKa ? 'ფონტის შემოწმება / დამატება (.ttf/.otf)' : 'Inspect / Import Font (.ttf/.otf)'}</span>
            <input type="file" accept=".ttf,.otf" className="hidden" onChange={(e) => void handleImportLocalFont(e)} />
          </label>
        </div>
      </div>

      {inspectStatus && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          {inspectStatus}
        </div>
      )}

      {inspectError && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
          {inspectError}
        </div>
      )}

      {/* Real SFNT Binary Inspection Report */}
      {activeInspection && activeInspection.valid && (
        <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--qg-border)] pb-3">
            <div>
              <div className="text-sm font-semibold text-white">
                {activeInspection.fullName}{' '}
                <span className="font-mono text-xs font-normal text-[var(--qg-accent)]">({activeInspection.format})</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                {activeInspection.familyName} · {activeInspection.subfamilyName} · {activeInspection.totalGlyphCount} glyphs
                {activeInspection.version ? ` · ${activeInspection.version}` : ''}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                License: {activeInspection.license}
              </div>
            </div>
            <div className="text-right">
              <div className={`font-mono text-xl font-bold tabular-nums ${activeInspection.mkhedruliComplete ? 'text-emerald-400' : 'text-amber-400'}`}>
                {activeInspection.overallGeorgianPct}%
              </div>
              <div className="text-[11px] text-slate-400">
                {activeInspection.mkhedruliComplete
                  ? isKa ? 'მხედრული სრულია' : 'Mkhedruli complete'
                  : isKa ? 'აკლია მხედრული ასოები' : 'Missing Mkhedruli letters'}
              </div>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {activeInspection.ranges.map((rng) => (
              <div key={rng.id} className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3.5 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] text-[var(--qg-accent)]">{rng.range}</span>
                  <span className={`font-mono font-semibold tabular-nums ${rng.coveragePct === 100 ? 'text-emerald-400' : rng.coveragePct > 0 ? 'text-amber-400' : 'text-red-400'}`}>
                    {rng.coveragePct}%
                  </span>
                </div>
                <div className="text-slate-300">{isKa ? rng.labelKa : rng.labelEn}</div>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  {rng.supportedCodePoints} / {rng.totalCodePoints} code points
                </div>
                {rng.missingChars.length > 0 && (
                  <div className="truncate font-mono text-[11px] text-amber-300/90" title={rng.missingChars.join(' ')}>
                    {isKa ? 'აკლია: ' : 'Missing: '}
                    {rng.missingChars.slice(0, 12).join(' ')}
                    {rng.missingChars.length > 12 ? ` (+${rng.missingChars.length - 12})` : ''}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--qg-border)] pt-3 text-[11px] text-slate-400">
            <span>
              {isKa ? 'მთავრული' : 'Mtavruli'}:{' '}
              <span className={activeInspection.mtavruliComplete ? 'text-emerald-400' : 'text-amber-400'}>
                {activeInspection.mtavruliComplete ? (isKa ? 'სრული' : 'Complete') : (isKa ? 'არასრული' : 'Incomplete')}
              </span>
            </span>
            <span>·</span>
            <span>
              {isKa ? 'ნუსხური' : 'Nuskhuri'}:{' '}
              <span className={activeInspection.nuskhuriComplete ? 'text-emerald-400' : 'text-slate-300'}>
                {activeInspection.nuskhuriComplete ? (isKa ? 'სრული' : 'Complete') : (isKa ? 'ნაწილობრივი/არა' : 'Partial/Missing')}
              </span>
            </span>
            <span>·</span>
            <span>
              {isKa ? 'პუნქტუაცია („“–—…)' : 'Punctuation („“–—…)'}:{' '}
              <span className={activeInspection.punctuationComplete ? 'text-emerald-400' : 'text-amber-400'}>
                {activeInspection.punctuationComplete
                  ? (isKa ? 'სრული' : 'Complete')
                  : `${isKa ? 'აკლია' : 'Missing'}: ${(activeInspection.missingPunctuation ?? []).join(' ')}`}
              </span>
            </span>
            <span>·</span>
            <span>
              {isKa ? 'ციფრები (0–9)' : 'Digits (0–9)'}:{' '}
              <span className={activeInspection.digitsComplete ? 'text-emerald-400' : 'text-amber-400'}>
                {activeInspection.digitsComplete
                  ? (isKa ? 'სრული' : 'Complete')
                  : `${isKa ? 'აკლია' : 'Missing'}: ${(activeInspection.missingDigits ?? []).join(' ')}`}
              </span>
            </span>
          </div>

          {activeInspection.projectMissingChars.length > 0 && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
              {isKa ? 'პროექტის თარგმანებში გამოყენებული ნაკლული სიმბოლოები: ' : 'Missing chars used in your translations: '}
              <span className="font-mono">{activeInspection.projectMissingChars.join(' ')}</span>
            </div>
          )}
        </div>
      )}

      {/* Live Georgian Preview (Mkhedruli + Mtavruli) */}
      <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--qg-border)] pb-3">
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <Type className="h-4 w-4 text-[var(--qg-accent)]" />
            <span>
              {isKa ? 'ცოცხალი ქართული ნიმუში (მხედრული და მთავრული)' : 'Live Georgian Preview (Mkhedruli & Mtavruli)'}:{' '}
              <strong className="text-white">{activeReplacement?.name ?? 'Noto Sans Georgian'}</strong>
            </span>
          </div>
          {activeReplacement && fontUrlMap[activeReplacement.id] && (
            <span className="text-[11px] text-emerald-400">{isKa ? 'ლოკალური ბინარული ფონტი ჩატვირთულია' : 'Loaded from local binary'}</span>
          )}
        </div>
        <div
          className="mt-4 space-y-2.5 text-white"
          style={{ fontFamily: activeReplacement?.familyCss ?? '"Noto Sans Georgian", sans-serif' }}
        >
          <div className="text-xl font-semibold leading-snug">{SAMPLE_MKHEDRULI}</div>
          <div className="text-lg tracking-wide text-[var(--qg-accent)]">{SAMPLE_MTAVRULI}</div>
          <div className="text-sm text-slate-400">{SAMPLE_PUNCT}</div>
        </div>
      </div>

      {/* Dual Panel */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="overflow-hidden rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)]">
          <div className="border-b border-[var(--qg-border)] bg-[var(--qg-canvas)] px-5 py-3 text-xs font-semibold uppercase tracking-wide text-slate-300">
            {isKa ? 'პროექტის ფონტები' : 'PROJECT FONTS'}
          </div>
          {fonts.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {isKa
                ? 'ფონტები ჯერ არ არის დამატებული. ატვირთეთ .ttf/.otf ფაილი რეალური გლიფების შესამოწმებლად.'
                : 'No font assets imported yet. Upload a .ttf/.otf file above to run a real binary glyph audit.'}
            </div>
          ) : (
            <div className="divide-y divide-[var(--qg-elevated)]">
              {fonts.map((font) => {
                const selected = activeGameFont?.id === font.id;
                const rep = allReplacementFonts.find((r) => r.id === font.replacementFontId);
                return (
                  <button
                    key={font.id}
                    onClick={() => {
                      setSelectedFontId(font.id);
                      setLastInspection(font.inspection ?? null);
                    }}
                    className={`block w-full px-5 py-4 text-left transition-colors ${
                      selected ? 'bg-[var(--qg-surface)]' : 'hover:bg-[var(--qg-rail)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-white">{font.name}</span>
                      {rep ? (
                        <span className="flex shrink-0 items-center gap-1 text-xs text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>{rep.name}</span>
                        </span>
                      ) : font.hasGeorgianGlyphs ? (
                        <span className="flex shrink-0 items-center gap-1 text-xs text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>{font.georgianCoveragePct}%</span>
                        </span>
                      ) : (
                        <span className="flex shrink-0 items-center gap-1 text-xs text-amber-400">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          <span>{isKa ? 'აკლია ქართული' : 'Needs replacement'}</span>
                        </span>
                      )}
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-slate-500">{font.internalPath}</div>
                    <div className="mt-1 text-[11px] text-slate-400">
                      {font.format.toUpperCase()} · {(font.sizeBytes / 1024).toFixed(1)} KB · {font.georgianCoveragePct}% Georgian
                    </div>
                    {font.adapterNote && <div className="mt-1 text-[11px] text-amber-300/90">{font.adapterNote}</div>}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="overflow-hidden rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)]">
          <div className="border-b border-[var(--qg-border)] bg-[var(--qg-canvas)] px-5 py-3 text-xs font-semibold uppercase tracking-wide text-slate-300">
            {isKa ? 'ქართული ჩანაცვლებითი ფონტები' : 'REPLACEMENT FONT CATALOG'}
          </div>
          <div className="divide-y divide-[var(--qg-elevated)]">
            {allReplacementFonts.map((rep) => {
              const isAssigned = activeGameFont?.replacementFontId === rep.id;
              return (
                <div key={rep.id} className="space-y-2 px-5 py-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-white" style={{ fontFamily: rep.familyCss }}>
                        {rep.name}
                      </div>
                      <div className="truncate text-[11px] text-slate-500">
                        {rep.license} · {rep.georgianCoveragePct}% Georgian
                      </div>
                    </div>
                    <button
                      disabled={!activeGameFont}
                      onClick={() => activeGameFont && onAssignFont(activeGameFont.id, rep.id)}
                      className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-40 ${
                        isAssigned
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-[var(--qg-surface)] text-slate-200 hover:bg-[var(--qg-accent)] hover:text-[var(--qg-accent-contrast)]'
                      }`}
                    >
                      {isAssigned ? (isKa ? 'არჩეულია' : 'Assigned') : (isKa ? 'მინიჭება' : 'Assign')}
                    </button>
                  </div>
                  <p className="text-xs text-slate-400">{isKa ? rep.notesKa : rep.notesEn}</p>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
