import React, { useEffect, useId, useRef, useState } from 'react';
import { Info, X } from 'lucide-react';
import type { InterfaceLang } from '../../shared/types';

export interface InfoPopoverProps {
  lang: InterfaceLang;
  titleKa: string;
  titleEn: string;
  whatKa: string;
  whatEn: string;
  whyKa?: string;
  whyEn?: string;
  whenKa?: string;
  whenEn?: string;
  align?: 'left' | 'right' | 'center';
  className?: string;
}

/**
 * Subtle, keyboard-accessible contextual `i` info popover for explaining technical concepts
 * without cluttering the interface with permanent walls of text.
 */
export function InfoPopover({
  lang,
  titleKa,
  titleEn,
  whatKa,
  whatEn,
  whyKa,
  whyEn,
  whenKa,
  whenEn,
  align = 'left',
  className = '',
}: InfoPopoverProps) {
  const isKa = lang === 'ka';
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const alignClass =
    align === 'right'
      ? 'right-0'
      : align === 'center'
        ? 'left-1/2 -translate-x-1/2'
        : 'left-0';

  return (
    <span ref={rootRef} className={`relative inline-flex items-center align-middle ${className}`}>
      <button
        type="button"
        aria-label={isKa ? `ინფორმაცია: ${titleKa}` : `Info: ${titleEn}`}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors focus:outline-none focus:ring-1 focus:ring-[var(--qg-accent)] ${
          open
            ? 'border-[var(--qg-accent)] bg-[var(--qg-accent)]/20 text-[var(--qg-accent-soft)]'
            : 'border-[var(--qg-border-strong)] bg-transparent text-[var(--qg-text-muted)] hover:border-[var(--qg-accent)]/60 hover:text-[var(--qg-text)]'
        }`}
      >
        <Info className="h-2.5 w-2.5" />
      </button>

      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label={isKa ? titleKa : titleEn}
          onClick={(e) => e.stopPropagation()}
          className={`absolute top-full z-[90] mt-1.5 w-72 max-w-[85vw] rounded-xl border border-[var(--qg-border-strong)] bg-[var(--qg-elevated)] p-3 text-left shadow-2xl ${alignClass}`}
        >
          <div className="flex items-start justify-between gap-2 pb-1.5 border-b border-[var(--qg-border)]">
            <span className="text-[11px] font-semibold text-[var(--qg-text)]">
              {isKa ? titleKa : titleEn}
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={isKa ? 'დახურვა' : 'Close'}
              className="rounded p-0.5 text-[var(--qg-text-muted)] hover:bg-[var(--qg-surface)] hover:text-[var(--qg-text)]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          <div className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-[var(--qg-text-secondary)]">
            <p>{isKa ? whatKa : whatEn}</p>
            {(whyKa || whyEn) && (
              <p>
                <span className="font-medium text-[var(--qg-text)]">
                  {isKa ? 'რატომ არის მნიშვნელოვანი: ' : 'Why it matters: '}
                </span>
                {isKa ? whyKa : whyEn}
              </p>
            )}
            {(whenKa || whenEn) && (
              <p>
                <span className="font-medium text-[var(--qg-text)]">
                  {isKa ? 'როდის გამოიყენება: ' : 'When to use: '}
                </span>
                {isKa ? whenKa : whenEn}
              </p>
            )}
          </div>
        </div>
      )}
    </span>
  );
}
