import { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, RotateCcw, ShieldAlert, Type } from 'lucide-react';
import { Button, InlineNotice, ModalShell } from './ui/Primitives';
import { CURATED_GEORGIAN_FONTS } from '../shared/fontAnalyzer';
import { inferUserFontStyleSignature } from '../shared/localizationDiagnostics';
import { compareFontMetrics, type FontInspectionResult } from '../shared/parsers/fontInspector';
import type { GameFontAsset, InterfaceLang, UserFontItem } from '../shared/types';

interface FontComparisonModalProps {
  open: boolean;
  onClose: () => void;
  lang: InterfaceLang;
  gameFont: GameFontAsset | null;
  userFonts: UserFontItem[];
  loadedFamilyMap: Record<string, string>;
  defaultGeorgianText?: string;
  defaultEnglishText?: string;
  onChooseFont: (font: GameFontAsset) => void;
  onClearAssignment?: (fontId: string) => void;
}

const DEFAULT_EN_TEXT = 'The quick brown fox jumps over the lazy dog';
const DEFAULT_KA_TEXT = 'ქართული ტექსტი • ᲐᲑᲒ • 0123456789';
const RAMP_SIZES = [14, 18, 24, 32] as const;

function hasGlyphForChar(inspection: FontInspectionResult | undefined, ch: string): boolean | null {
  if (!inspection || !inspection.valid) return null;
  if (!ch.trim()) return true;
  if (inspection.projectMissingChars?.includes(ch)) return false;
  if (inspection.missingPunctuation?.includes(ch)) return false;
  if (inspection.missingDigits?.includes(ch)) return false;
  if (inspection.missingLatin?.includes(ch)) return false;
  for (const r of inspection.ranges ?? []) {
    if (r.missingChars?.includes(ch)) return false;
  }
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 0x10a0 && code <= 0x10ff) {
    const basic = inspection.ranges?.find((r) => r.id === 'basic');
    if (basic) return !basic.missingChars.includes(ch);
  }
  if (code >= 0x1c90 && code <= 0x1cbf) {
    const ext = inspection.ranges?.find((r) => r.id === 'extended');
    if (ext) return !ext.missingChars.includes(ch);
  }
  return true;
}

function renderCheckedSpecimen(
  text: string,
  inspection: FontInspectionResult | undefined,
  isKa: boolean,
) {
  return Array.from(text).map((ch, idx) => {
    const ok = hasGlyphForChar(inspection, ch);
    return (
      <span
        key={idx}
        className={ok === false ? 'bg-red-500/25 text-red-300 underline decoration-red-400' : undefined}
        title={ok === false ? (isKa ? `აკლია გლიფი: ${ch}` : `Missing glyph: ${ch}`) : undefined}
      >
        {ch}
      </span>
    );
  });
}

export function FontComparisonModal({
  open,
  onClose,
  lang,
  gameFont,
  userFonts,
  loadedFamilyMap,
  defaultGeorgianText,
  defaultEnglishText,
  onChooseFont,
  onClearAssignment,
}: FontComparisonModalProps) {
  const isKa = lang === 'ka';
  const [englishSample, setEnglishSample] = useState(defaultEnglishText || DEFAULT_EN_TEXT);
  const [georgianSample, setGeorgianSample] = useState(defaultGeorgianText || DEFAULT_KA_TEXT);

  const replacement = useMemo(() => {
    if (!gameFont?.replacementFontId) return null;
    const uf = userFonts.find((u) => u.id === gameFont.replacementFontId);
    if (uf) {
      return {
        id: uf.id,
        name: uf.name,
        format: uf.format.toUpperCase(),
        isUserFont: true,
        userFont: uf,
        familyCss: loadedFamilyMap[uf.id] ?? `"QartuUserFont_${uf.id}", sans-serif`,
        inspection: uf.inspection,
        license: uf.license,
      };
    }
    const curated = CURATED_GEORGIAN_FONTS.find((c) => c.id === gameFont.replacementFontId);
    if (curated) {
      return {
        id: curated.id,
        name: curated.name,
        format: 'CURATED',
        isUserFont: false,
        userFont: null,
        familyCss: curated.familyCss,
        inspection: curated.inspection,
        license: curated.license,
      };
    }
    return null;
  }, [gameFont, userFonts, loadedFamilyMap]);

  const familyVariants = useMemo(() => {
    if (!replacement?.userFont) return [];
    const targetSig = inferUserFontStyleSignature(replacement.userFont);
    if (!targetSig.familyBase) return [replacement.userFont];
    const matching = userFonts.filter((u) => {
      const sig = inferUserFontStyleSignature(u);
      return (
        sig.familyBase === targetSig.familyBase ||
        (sig.familyBase.length > 2 &&
          targetSig.familyBase.length > 2 &&
          (sig.familyBase.includes(targetSig.familyBase) || targetSig.familyBase.includes(sig.familyBase)))
      );
    });
    return matching.sort((a, b) => {
      const sa = inferUserFontStyleSignature(a);
      const sb = inferUserFontStyleSignature(b);
      if (sa.isItalic !== sb.isItalic) return sa.isItalic ? 1 : -1;
      return sa.weight - sb.weight;
    });
  }, [replacement, userFonts]);

  const metricDelta = useMemo(
    () => compareFontMetrics(gameFont?.inspection, replacement?.inspection),
    [gameFont?.inspection, replacement?.inspection],
  );

  if (!gameFont) return null;

  const originalFamilyCss = loadedFamilyMap[gameFont.id];
  const origDisplayName = gameFont.assetName || gameFont.name;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={
        isKa
          ? `ფონტის შედარება: ${origDisplayName}`
          : `Font Comparison: ${origDisplayName}`
      }
      subtitle={gameFont.internalPath}
      icon={<Type className="h-4 w-4 text-[var(--qg-accent-soft)]" />}
      maxWidth="max-w-5xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onClose();
                onChooseFont(gameFont);
              }}
            >
              {replacement
                ? isKa
                  ? 'ფონტის შეცვლა'
                  : 'Change Font'
                : isKa
                  ? 'ჩანაცვლების არჩევა'
                  : 'Choose Replacement'}
            </Button>
            {replacement && onClearAssignment && (
              <Button
                variant="ghost"
                size="sm"
                leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                onClick={() => onClearAssignment(gameFont.id)}
              >
                {isKa ? 'მინიჭების მოხსნა' : 'Remove Assignment'}
              </Button>
            )}
          </div>
          <Button variant="primary" size="sm" onClick={onClose}>
            {isKa ? 'დახურვა' : 'Close'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Editable Dual Specimen Inputs */}
        <div className="grid gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3.5 md:grid-cols-[1fr_1fr_auto]">
          <div className="space-y-1">
            <label className="block text-[10px] font-medium uppercase tracking-wider text-[var(--qg-text-muted)]">
              {isKa ? 'ინგლისური ნიმუში' : 'English Preview Specimen'}
            </label>
            <input
              type="text"
              value={englishSample}
              onChange={(e) => setEnglishSample(e.target.value)}
              className="h-8 w-full rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2.5 text-xs text-[var(--qg-text)] focus:border-[var(--qg-accent)] focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[10px] font-medium uppercase tracking-wider text-[var(--qg-text-muted)]">
              {isKa ? 'ქართული ნიმუში' : 'Georgian Preview Specimen'}
            </label>
            <input
              type="text"
              value={georgianSample}
              onChange={(e) => setGeorgianSample(e.target.value)}
              className="h-8 w-full rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2.5 text-xs text-[var(--qg-text)] focus:border-[var(--qg-accent)] focus:outline-none"
            />
          </div>
          <div className="flex items-end">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setEnglishSample(DEFAULT_EN_TEXT);
                setGeorgianSample(DEFAULT_KA_TEXT);
              }}
            >
              {isKa ? 'სტანდარტული' : 'Reset'}
            </Button>
          </div>
        </div>

        {/* Side-by-Side Comparison Panels */}
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Original Game Font */}
          <div className="space-y-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--qg-border)] pb-2.5">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
                  {isKa ? 'ორიგინალი თამაშის ფონტი' : 'Original Game Font'}
                </div>
                <div className="text-sm font-semibold text-white">{origDisplayName}</div>
              </div>
              <div className="text-right font-mono text-[11px] text-[var(--qg-text-secondary)] tabular-nums">
                <div>{gameFont.unrealClass ?? gameFont.format.toUpperCase()}</div>
                <div className="text-[10px] text-[var(--qg-text-muted)]">
                  {gameFont.familyName && gameFont.familyName !== 'Unknown Family' ? `${gameFont.familyName} · ` : ''}
                  {gameFont.fontWeight ?? gameFont.inspection?.metrics?.weightClass ?? 400}{' '}
                  {gameFont.fontStyle ?? 'normal'}
                </div>
              </div>
            </div>

            {gameFont.isOfflineAtlas ? (
              <InlineNotice tone="error">
                {isKa
                  ? 'Offline pre-rendered bitmap ატლასი — SFNT ვექტორული გლიფები არ არსებობს.'
                  : 'Offline pre-rendered bitmap atlas — no SFNT vector binary exists to preview.'}
              </InlineNotice>
            ) : originalFamilyCss ? (
              <div className="space-y-3">
                {RAMP_SIZES.map((sz) => (
                  <div key={sz} className="space-y-1 border-b border-[var(--qg-border)]/50 pb-2 last:border-b-0 last:pb-0">
                    <div className="font-mono text-[10px] text-[var(--qg-text-muted)]">{sz}px</div>
                    <div
                      className="break-words text-white"
                      style={{
                        fontFamily: originalFamilyCss,
                        fontSize: `${sz}px`,
                        fontWeight: gameFont.fontWeight ?? 400,
                        fontStyle: gameFont.fontStyle ?? 'normal',
                        lineHeight: 1.35,
                      }}
                    >
                      {renderCheckedSpecimen(englishSample || DEFAULT_EN_TEXT, gameFont.inspection, isKa)}
                    </div>
                    <div
                      className="break-words text-[var(--qg-text-secondary)]"
                      style={{
                        fontFamily: originalFamilyCss,
                        fontSize: `${Math.max(13, Math.round(sz * 0.85))}px`,
                        lineHeight: 1.35,
                      }}
                    >
                      {renderCheckedSpecimen(georgianSample || DEFAULT_KA_TEXT, gameFont.inspection, isKa)}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-md border border-[var(--qg-border)] bg-[var(--qg-rail)] p-3 text-xs text-[var(--qg-text-muted)]">
                {isKa
                  ? 'ამოღებული SFNT პრევიუ არ არის ჩატვირთული (საჭიროა Scan Game Fonts Windows-ზე).'
                  : 'No extracted SFNT binary preview loaded yet (run Scan Game Fonts on Windows).'}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--qg-border)] pt-2.5 text-[11px] text-[var(--qg-text-muted)] tabular-nums">
              <span>
                {isKa ? 'ქართული:' : 'Georgian:'}{' '}
                <strong className={gameFont.hasGeorgianGlyphs ? 'text-emerald-400' : 'text-amber-300'}>
                  {gameFont.georgianCoveragePct}%
                </strong>
              </span>
              {gameFont.inspection && (
                <>
                  <span>·</span>
                  <span>{gameFont.inspection.totalGlyphCount} glyphs</span>
                  {gameFont.inspection.metrics && (
                    <>
                      <span>·</span>
                      <span>UPM {gameFont.inspection.metrics.unitsPerEm}</span>
                    </>
                  )}
                </>
              )}
              {gameFont.referencedByAssets && gameFont.referencedByAssets.length > 0 && (
                <>
                  <span>·</span>
                  <span>{gameFont.referencedByAssets.length} UI refs</span>
                </>
              )}
            </div>
          </div>

          {/* Replacement Font */}
          <div className="space-y-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--qg-border)] pb-2.5">
              <div>
                <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
                  <ArrowRight className="h-3 w-3 text-emerald-400" />
                  <span>{isKa ? 'ჩანაცვლების ფონტი' : 'Replacement Font'}</span>
                </div>
                <div className="text-sm font-semibold text-[var(--qg-accent-soft)]">
                  {replacement?.name ?? (isKa ? 'არ არის მინიჭებული' : 'Not Assigned')}
                </div>
              </div>
              {replacement && (
                <div className="text-right font-mono text-[11px] tabular-nums">
                  <div className={replacement.inspection?.mkhedruliComplete ? 'text-emerald-400' : 'text-amber-400'}>
                    {replacement.inspection?.overallGeorgianPct ?? 0}% KA
                  </div>
                  <div className="text-[10px] text-[var(--qg-text-muted)]">
                    {replacement.format}
                    {replacement.inspection?.metrics
                      ? ` · ${replacement.inspection.metrics.weightClass} ${replacement.inspection.metrics.isItalic ? 'italic' : 'normal'}`
                      : ''}
                  </div>
                </div>
              )}
            </div>

            {replacement ? (
              <div className="space-y-3">
                {RAMP_SIZES.map((sz) => (
                  <div key={sz} className="space-y-1 border-b border-[var(--qg-border)]/50 pb-2 last:border-b-0 last:pb-0">
                    <div className="font-mono text-[10px] text-[var(--qg-text-muted)]">{sz}px</div>
                    <div
                      className="break-words text-white"
                      style={{
                        fontFamily: replacement.familyCss,
                        fontSize: `${sz}px`,
                        lineHeight: 1.35,
                      }}
                    >
                      {renderCheckedSpecimen(georgianSample || DEFAULT_KA_TEXT, replacement.inspection, isKa)}
                    </div>
                    <div
                      className="break-words text-[var(--qg-text-secondary)]"
                      style={{
                        fontFamily: replacement.familyCss,
                        fontSize: `${Math.max(13, Math.round(sz * 0.85))}px`,
                        lineHeight: 1.35,
                      }}
                    >
                      {renderCheckedSpecimen(englishSample || DEFAULT_EN_TEXT, replacement.inspection, isKa)}
                    </div>
                  </div>
                ))}

                {/* Imported Family Style Variants */}
                {familyVariants.length > 0 && (
                  <div className="space-y-1.5 border-t border-[var(--qg-border)] pt-2.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
                      {isKa
                        ? `იმპორტირებული ოჯახის ვარიანტები (${familyVariants.length})`
                        : `Imported Family Variants (${familyVariants.length})`}
                    </div>
                    <div className="space-y-1.5">
                      {familyVariants.map((variant) => {
                        const sig = inferUserFontStyleSignature(variant);
                        const vCss = loadedFamilyMap[variant.id] ?? `"QartuUserFont_${variant.id}", sans-serif`;
                        return (
                          <div
                            key={variant.id}
                            className="flex items-center justify-between gap-3 rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2.5 py-1.5"
                          >
                            <div className="min-w-0 shrink-0 font-mono text-[10px] text-[var(--qg-text-muted)] tabular-nums">
                              {sig.weight} {sig.isItalic ? 'Italic' : 'Normal'}
                            </div>
                            <div
                              className="min-w-0 flex-1 truncate text-right text-sm text-white"
                              style={{ fontFamily: vCss }}
                            >
                              {georgianSample || DEFAULT_KA_TEXT}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--qg-border)] pt-2.5 text-[11px] text-[var(--qg-text-muted)] tabular-nums">
                  <span>
                    {isKa ? 'მხედრული:' : 'Mkhedruli:'}{' '}
                    <strong className={replacement.inspection?.mkhedruliComplete ? 'text-emerald-400' : 'text-amber-300'}>
                      {replacement.inspection?.mkhedruliComplete ? '100%' : isKa ? 'არასრული' : 'Partial'}
                    </strong>
                  </span>
                  <span>·</span>
                  <span>
                    {isKa ? 'მთავრული:' : 'Mtavruli:'}{' '}
                    <strong className={replacement.inspection?.mtavruliComplete ? 'text-emerald-400' : 'text-amber-300'}>
                      {replacement.inspection?.mtavruliComplete ? '100%' : isKa ? 'არასრული' : 'Partial'}
                    </strong>
                  </span>
                  {replacement.inspection && (
                    <>
                      <span>·</span>
                      <span>{replacement.inspection.totalGlyphCount} glyphs</span>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-start gap-3 rounded-md border border-[var(--qg-border)] bg-[var(--qg-rail)] p-4 text-xs text-[var(--qg-text-muted)]">
                <p>
                  {isKa
                    ? 'ამ თამაშის ფონტს ჯერ არ აქვს მინიჭებული ქართული ჩანაცვლება.'
                    : 'No Georgian replacement font is currently assigned to this game font.'}
                </p>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    onClose();
                    onChooseFont(gameFont);
                  }}
                >
                  {isKa ? 'ჩანაცვლების არჩევა' : 'Choose Replacement Font'}
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* SFNT Metric Comparison Summary */}
        {replacement && metricDelta && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-4 py-2.5 text-xs tabular-nums">
            <div className="flex items-center gap-2">
              {metricDelta.warnings.length > 0 ? (
                <ShieldAlert className="h-4 w-4 text-amber-400" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              )}
              <span className="font-medium text-[var(--qg-text)]">
                {isKa ? 'SFNT მეტრიკის შედარება:' : 'SFNT Metric Delta:'}
              </span>
              <span className="font-mono text-[11px] text-[var(--qg-text-secondary)]">
                {metricDelta.lineHeightChangePct > 0
                  ? `+${metricDelta.lineHeightChangePct}%`
                  : `${metricDelta.lineHeightChangePct}%`}{' '}
                line height ·{' '}
                {metricDelta.avgWidthChangePct > 0
                  ? `+${metricDelta.avgWidthChangePct}%`
                  : `${metricDelta.avgWidthChangePct}%`}{' '}
                avg width
              </span>
            </div>
            {metricDelta.warnings[0] && (
              <span className="text-[11px] text-amber-300">
                {isKa ? metricDelta.warnings[0].messageKa : metricDelta.warnings[0].messageEn}
              </span>
            )}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
