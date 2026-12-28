import React, { useEffect, useState } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';
import type { InterfaceLang } from '../shared/types';

interface WindowTitleBarControlsProps {
  lang: InterfaceLang;
  isDesktop: boolean;
}

/**
 * Custom Windows desktop window control buttons (Minimize, Maximize/Restore, Close)
 * designed to sit seamlessly inside QartuGame's unified themed frameless header bar.
 */
export function WindowTitleBarControls({ lang, isDesktop }: WindowTitleBarControlsProps) {
  const isKa = lang === 'ka';
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (!isDesktop || !window.qartuAPI) return;
    let mounted = true;
    void window.qartuAPI.windowIsMaximized?.().then((val) => {
      if (mounted) setIsMaximized(Boolean(val));
    });
    const off = window.qartuAPI.onWindowMaximizedChanged?.((val) => {
      if (mounted) setIsMaximized(val);
    });
    return () => {
      mounted = false;
      off?.();
    };
  }, [isDesktop]);

  if (!isDesktop) return null;

  const handleMinimize = () => {
    void window.qartuAPI?.windowMinimize?.();
  };

  const handleToggleMaximize = () => {
    void window.qartuAPI?.windowToggleMaximize?.().then((next) => {
      if (typeof next === 'boolean') setIsMaximized(next);
    });
  };

  const handleClose = () => {
    void window.qartuAPI?.windowClose?.();
  };

  return (
    <div
      className="ml-1 flex h-8 shrink-0 items-center overflow-hidden rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]/45"
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      role="group"
      aria-label={isKa ? 'ფანჯრის მართვა' : 'Window controls'}
    >
      <button
        type="button"
        onClick={handleMinimize}
        title={isKa ? 'ჩაკეცვა' : 'Minimize'}
        aria-label={isKa ? 'ფანჯრის ჩაკეცვა' : 'Minimize window'}
        className="flex h-full w-9 items-center justify-center text-[var(--qg-text-secondary)] transition-colors hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)] focus:outline-none focus:ring-1 focus:ring-inset focus:ring-[var(--qg-accent)]"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={handleToggleMaximize}
        title={isMaximized ? (isKa ? 'აღდგენა' : 'Restore') : (isKa ? 'გადიდება' : 'Maximize')}
        aria-label={isMaximized ? (isKa ? 'ფანჯრის აღდგენა' : 'Restore window') : (isKa ? 'ფანჯრის გადიდება' : 'Maximize window')}
        className="flex h-full w-9 items-center justify-center text-[var(--qg-text-secondary)] transition-colors hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)] focus:outline-none focus:ring-1 focus:ring-inset focus:ring-[var(--qg-accent)]"
      >
        {isMaximized ? <Copy className="h-3 w-3 rotate-180" /> : <Square className="h-3 w-3" />}
      </button>
      <button
        type="button"
        onClick={handleClose}
        title={isKa ? 'დახურვა' : 'Close'}
        aria-label={isKa ? 'ფანჯრის დახურვა' : 'Close window'}
        className="flex h-full w-9 items-center justify-center text-[var(--qg-text-secondary)] transition-colors hover:bg-[#e11d48] hover:text-white focus:outline-none focus:ring-1 focus:ring-inset focus:ring-[#e11d48]"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
