import { useMemo, useState } from 'react';
import { Check, Type } from 'lucide-react';
import { Button, ModalShell, SearchInput } from './ui/Primitives';
import type { GameFontAsset, InterfaceLang, UserFontItem } from '../shared/types';

interface FontPickerModalProps {
  open: boolean;
  onClose: () => void;
  lang: InterfaceLang;
  targetFont: GameFontAsset | null;
  userFonts: UserFontItem[];
  loadedFamilyMap: Record<string, string>;
  onAssign: (gameFontId: string, userFontId: string, autoAdvance: boolean) => void;
}

export function FontPickerModal({
  open,
  onClose,
  lang,
  targetFont,
  userFonts,
  loadedFamilyMap,
  onAssign,
}: FontPickerModalProps) {
  const isKa = lang === 'ka';
  const [query, setQuery] = useState('');
  const [autoAdvance, setAutoAdvance] = useState(true);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return userFonts.filter((u) => {
      if (!q) return true;
      return `${u.name} ${u.fileName} ${u.license}`.toLowerCase().includes(q);
    });
  }, [userFonts, query]);

  return (
    <ModalShell
      open={open && Boolean(targetFont)}
      onClose={onClose}
      title={
        isKa
          ? `ფონტის არჩევა: ${targetFont?.assetName ?? targetFont?.name ?? ''}`
          : `Choose Font for ${targetFont?.assetName ?? targetFont?.name ?? ''}`
      }
      subtitle={targetFont?.internalPath}
      icon={<Type className="h-4 w-4 text-[var(--qg-accent-soft)]" />}
      maxWidth="max-w-2xl"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-[11px] text-[var(--qg-text-secondary)]">
            <input
              type="checkbox"
              checked={autoAdvance}
              onChange={(e) => setAutoAdvance(e.target.checked)}
              className="accent-[var(--qg-accent)]"
            />
            <span>
              {isKa
                ? 'მინიჭების შემდეგ გადასვლა შემდეგ ფონტზე'
                : 'Auto-advance to next font needing Georgian'}
            </span>
          </label>
          <Button variant="secondary" size="sm" onClick={onClose}>
            {isKa ? 'დახურვა' : 'Close'}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <SearchInput
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onClear={() => setQuery('')}
          placeholder={isKa ? 'ძებნა My Fonts-ში…' : 'Search My Fonts…'}
        />

        {filtered.length === 0 ? (
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4 text-xs text-[var(--qg-text-muted)]">
            {userFonts.length === 0
              ? isKa
                ? 'ჯერ ატვირთეთ .ttf / .otf ქართული ფონტი მარჯვენა „My Fonts“ პანელში.'
                : 'Import a .ttf or .otf Georgian font in the My Fonts panel first.'
              : isKa
                ? 'ფონტი ვერ მოიძებნა.'
                : 'No fonts match your search.'}
          </div>
        ) : (
          <div className="max-h-[380px] space-y-2 overflow-y-auto pr-1">
            {filtered.map((uf) => {
              const isCurrent = targetFont?.replacementFontId === uf.id;
              const familyCss = loadedFamilyMap[uf.id] ?? `"QartuUserFont_${uf.id}", sans-serif`;
              return (
                <div
                  key={uf.id}
                  className={`rounded-lg border p-3 transition-colors ${
                    isCurrent
                      ? 'border-emerald-500/50 bg-emerald-500/10'
                      : 'border-[var(--qg-border)] bg-[var(--qg-canvas)] hover:border-[var(--qg-accent)]/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-semibold text-white">{uf.name}</span>
                        <span className="font-mono text-[10px] uppercase text-[var(--qg-text-muted)]">
                          {uf.format}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-[var(--qg-text-muted)] tabular-nums">
                        <span className={uf.inspection?.mkhedruliComplete ? 'text-emerald-400' : 'text-amber-400'}>
                          {uf.inspection?.overallGeorgianPct ?? 0}% KA
                        </span>
                        <span>·</span>
                        <span>
                          {isKa ? 'მთავრული:' : 'Mtavruli:'}{' '}
                          {uf.inspection?.mtavruliComplete ? '100%' : isKa ? 'არასრული' : 'Partial'}
                        </span>
                        {uf.inspection?.metrics?.isVariableFont && (
                          <>
                            <span>·</span>
                            <span className="text-amber-300">Variable (fvar)</span>
                          </>
                        )}
                      </div>
                    </div>
                    <Button
                      size="xs"
                      variant={isCurrent ? 'subtle' : 'primary'}
                      leftIcon={isCurrent ? <Check className="h-3 w-3" /> : undefined}
                      onClick={() => {
                        if (targetFont) {
                          onAssign(targetFont.id, uf.id, autoAdvance);
                          onClose();
                        }
                      }}
                    >
                      {isCurrent ? (isKa ? 'მინიჭებულია' : 'Selected') : isKa ? 'არჩევა' : 'Assign'}
                    </Button>
                  </div>
                  <div
                    className="mt-2 truncate text-sm text-white"
                    style={{ fontFamily: familyCss }}
                  >
                    ქართული ტექსტი · ᲐᲑᲒ · 0123456789
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
