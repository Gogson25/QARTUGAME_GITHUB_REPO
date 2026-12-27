import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Compass, X } from 'lucide-react';
import type { InterfaceLang, NavSection, TourState } from '../shared/types';
import { GUIDED_TOUR_STEPS, type GuidedTourStep } from '../shared/onboarding';
import { Button } from './ui/Primitives';

interface GuidedTourOverlayProps {
  open: boolean;
  lang: InterfaceLang;
  tour: TourState;
  onNavigateForStep: (step: GuidedTourStep) => void;
  onNext: () => void;
  onPrev: () => void;
  onSkip: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const VIEWPORT_PAD = 16;
const CARD_WIDTH = 340;
const CARD_EST_HEIGHT = 230;

function isElementVisible(el: Element | null): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
  return true;
}

export function GuidedTourOverlay({
  open,
  lang,
  tour,
  onNavigateForStep,
  onNext,
  onPrev,
  onSkip,
}: GuidedTourOverlayProps) {
  const isKa = lang === 'ka';
  const stepIndex = Math.max(0, Math.min(GUIDED_TOUR_STEPS.length - 1, tour.currentStepIndex));
  const step = GUIDED_TOUR_STEPS[stepIndex];
  const isLast = stepIndex >= GUIDED_TOUR_STEPS.length - 1;

  const [rect, setRect] = useState<SpotlightRect | null>(null);
  const [viewport, setViewport] = useState({ w: 1280, h: 720 });
  const cardRef = useRef<HTMLDivElement>(null);
  const lastNavStepRef = useRef<string | null>(null);

  // Trigger safe navigation when entering a step that points to a specific view/tab
  useEffect(() => {
    if (!open || !step) {
      lastNavStepRef.current = null;
      return;
    }
    if (lastNavStepRef.current !== step.id) {
      lastNavStepRef.current = step.id;
      if (step.navigateTo) {
        onNavigateForStep(step);
      }
    }
  }, [open, step, onNavigateForStep]);

  const measureTarget = useCallback(() => {
    if (typeof window === 'undefined' || !open || !step) return;
    setViewport({ w: window.innerWidth, h: window.innerHeight });

    const el = document.querySelector(step.targetSelector);
    if (isElementVisible(el)) {
      const r = el.getBoundingClientRect();
      const pad = 6;
      setRect({
        top: Math.max(4, r.top - pad),
        left: Math.max(4, r.left - pad),
        width: Math.min(window.innerWidth - 8, r.width + pad * 2),
        height: Math.min(window.innerHeight - 8, r.height + pad * 2),
      });
    } else {
      setRect(null);
    }
  }, [open, step]);

  // Re-measure immediately and briefly after navigation transitions settle
  useLayoutEffect(() => {
    if (!open) return;
    measureTarget();
    const el = step ? document.querySelector(step.targetSelector) : null;
    if (isElementVisible(el)) {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    }
    const t1 = window.setTimeout(measureTarget, 120);
    const t2 = window.setTimeout(measureTarget, 340);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [open, step, measureTarget]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => measureTarget();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [open, measureTarget]);

  // Keyboard navigation
  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onSkip();
      } else if (ev.key === 'ArrowRight' || ev.key === 'Enter') {
        ev.preventDefault();
        onNext();
      } else if (ev.key === 'ArrowLeft' && stepIndex > 0) {
        ev.preventDefault();
        onPrev();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, stepIndex, onNext, onPrev, onSkip]);

  if (!open || !step) return null;

  // Compute safe popover position clamped strictly inside viewport
  const cardWidth = Math.min(CARD_WIDTH, viewport.w - VIEWPORT_PAD * 2);
  const measuredH = cardRef.current?.offsetHeight || CARD_EST_HEIGHT;

  let cardStyle: React.CSSProperties;
  if (!rect) {
    cardStyle = {
      top: '50%',
      left: '50%',
      width: cardWidth,
      transform: 'translate(-50%, -50%)',
    };
  } else {
    const spaceRight = viewport.w - (rect.left + rect.width) - VIEWPORT_PAD;
    const spaceLeft = rect.left - VIEWPORT_PAD;
    const spaceBottom = viewport.h - (rect.top + rect.height) - VIEWPORT_PAD;
    const spaceTop = rect.top - VIEWPORT_PAD;

    let top = rect.top;
    let left = rect.left;

    if (spaceRight >= cardWidth + 14) {
      left = rect.left + rect.width + 14;
      top = Math.min(Math.max(VIEWPORT_PAD, rect.top), viewport.h - measuredH - VIEWPORT_PAD);
    } else if (spaceBottom >= measuredH + 14) {
      top = rect.top + rect.height + 14;
      left = Math.min(Math.max(VIEWPORT_PAD, rect.left), viewport.w - cardWidth - VIEWPORT_PAD);
    } else if (spaceTop >= measuredH + 14) {
      top = rect.top - measuredH - 14;
      left = Math.min(Math.max(VIEWPORT_PAD, rect.left), viewport.w - cardWidth - VIEWPORT_PAD);
    } else if (spaceLeft >= cardWidth + 14) {
      left = rect.left - cardWidth - 14;
      top = Math.min(Math.max(VIEWPORT_PAD, rect.top), viewport.h - measuredH - VIEWPORT_PAD);
    } else {
      top = Math.max(VIEWPORT_PAD, Math.min(viewport.h - measuredH - VIEWPORT_PAD, viewport.h / 2 - measuredH / 2));
      left = Math.max(VIEWPORT_PAD, viewport.w / 2 - cardWidth / 2);
    }

    cardStyle = { top, left, width: cardWidth };
  }

  const progressPct = Math.round(((stepIndex + 1) / GUIDED_TOUR_STEPS.length) * 100);

  return (
    <div
      className="fixed inset-0 z-[80]"
      role="dialog"
      aria-modal="true"
      aria-label={isKa ? 'ინტერაქტიული გზამკვლევი ტური' : 'Interactive Guided Tour'}
    >
      {/* Dimmed backdrop or spotlight cutout */}
      {rect ? (
        <div
          className="pointer-events-auto fixed rounded-xl border-2 border-[var(--qg-accent)] transition-all duration-200"
          style={{
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
            boxShadow: '0 0 0 9999px rgba(5, 7, 13, 0.72), 0 0 24px rgba(var(--qg-accent-rgb), 0.35)',
          }}
        />
      ) : (
        <div className="fixed inset-0 bg-[#05070D]/72 backdrop-blur-[1px]" />
      )}

      {/* Floating Popover Card */}
      <div
        ref={cardRef}
        style={cardStyle}
        className="qg-slide-up fixed z-[81] overflow-hidden rounded-xl border border-[var(--qg-border-strong)] bg-[var(--qg-surface)] shadow-[var(--qg-shadow-elevated)] transition-all duration-200"
      >
        <div className="h-1 w-full bg-[var(--qg-input)]">
          <div className="qg-progress-bar h-full transition-all duration-300" style={{ width: `${progressPct}%` }} />
        </div>

        <div className="space-y-3 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--qg-accent)]/16 text-[var(--qg-accent-soft)]">
                <Compass className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-accent-soft)] tabular-nums">
                  {stepIndex + 1} / {GUIDED_TOUR_STEPS.length}
                </div>
                <h3 className="truncate text-sm font-bold text-[var(--qg-text)]">
                  {isKa ? step.titleKa : step.titleEn}
                </h3>
              </div>
            </div>
            <button
              type="button"
              onClick={onSkip}
              aria-label={isKa ? 'ტურის დახურვა' : 'Exit tour'}
              className="rounded p-1 text-[var(--qg-text-muted)] hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <p className="text-xs leading-relaxed text-[var(--qg-text-secondary)]">
            {isKa ? step.bodyKa : step.bodyEn}
          </p>

          {(step.tipKa || step.tipEn) && (
            <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]/70 px-3 py-2 text-[11px] leading-snug text-[var(--qg-text-muted)]">
              {isKa ? step.tipKa : step.tipEn}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <Button variant="ghost" size="xs" onClick={onSkip}>
              {isKa ? 'გამოტოვება' : 'Skip'}
            </Button>
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="xs"
                leftIcon={<ArrowLeft className="h-3 w-3" />}
                onClick={onPrev}
                disabled={stepIndex === 0}
              >
                {isKa ? 'უკან' : 'Back'}
              </Button>
              <Button
                variant="primary"
                size="xs"
                rightIcon={isLast ? <Check className="h-3 w-3" /> : <ArrowRight className="h-3 w-3" />}
                onClick={onNext}
              >
                {isLast ? (isKa ? 'დასრულება' : 'Finish') : isKa ? 'შემდეგი' : 'Next'}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export type { NavSection };
