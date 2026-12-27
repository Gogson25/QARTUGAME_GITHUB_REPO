import type { ThemePresetId } from '../../../shared/types';
import type { SceneRenderProps } from '../sceneTypes';

/* ============================================================================
 * Distinct lightweight atmospheric illustrations for the original 9 atmospheric
 * presets and 6 classic studio presets so ALL 29 presets display real scenery.
 * ============================================================================ */

export function SpaceHorizonScene({ accent, accentSoft, ai, canvas, gradA, gradB }: SceneRenderProps) {
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="sp-hor-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={canvas} />
          <stop offset="56%" stopColor={gradA} />
          <stop offset="100%" stopColor={gradB} />
        </linearGradient>
        <radialGradient id="sp-hor-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={accent} stopOpacity="0.48" />
          <stop offset="58%" stopColor={ai} stopOpacity="0.14" />
          <stop offset="100%" stopColor={canvas} stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="1200" height="420" fill="url(#sp-hor-bg)" />
      {/* Nebula atmospheric cloud */}
      <ellipse cx="420" cy="180" rx="360" ry="145" fill="url(#sp-hor-glow)" />
      {/* Ringed distant planet */}
      <g transform="translate(940, 148)">
        <ellipse cx="0" cy="0" rx="92" ry="18" fill="none" stroke={accentSoft} strokeWidth="5" opacity="0.28" transform="rotate(-14)" />
        <circle r="46" fill={gradA} stroke={accentSoft} strokeWidth="1.2" strokeOpacity="0.45" />
        <path d="M -38 -18 A 46 46 0 0 1 36 -28 A 40 34 0 0 0 -38 -18 Z" fill={accentSoft} opacity="0.22" />
        <path d="M -90 22 Q 0 42 88 -12" fill="none" stroke={accentSoft} strokeWidth="4.5" opacity="0.42" />
      </g>
      {/* Distant horizon rim */}
      <path d="M 0 362 Q 600 288 1200 362 L 1200 420 L 0 420 Z" fill={canvas} opacity="0.92" />
      <path d="M 0 362 Q 600 288 1200 362" fill="none" stroke={accent} strokeWidth="1.6" opacity="0.34" />
    </svg>
  );
}

export function DeepOceanScene({ accent, accentSoft, canvas, gradA }: SceneRenderProps) {
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="do-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={gradA} />
          <stop offset="55%" stopColor={canvas} />
          <stop offset="100%" stopColor="#040C14" />
        </linearGradient>
      </defs>
      <rect width="1200" height="420" fill="url(#do-bg)" />
      {/* Sunbeams filtering down through ocean water */}
      <polygon points="280,0 440,0 600,420 180,420" fill={accentSoft} opacity="0.06" />
      <polygon points="740,0 880,0 1080,420 640,420" fill={accent} opacity="0.06" />
      {/* Deep underwater ridge & kelp silhouettes */}
      <path d="M 0 340 Q 260 286 580 348 Q 920 296 1200 336 L 1200 420 L 0 420 Z" fill="#061421" />
      <path d="M 1020 420 Q 1005 340 1026 286 M 1056 420 Q 1072 332 1048 272 M 1094 420 Q 1080 356 1106 308" fill="none" stroke={accent} strokeWidth="6" strokeLinecap="round" opacity="0.28" />
    </svg>
  );
}

export function ForestTwilightScene({ accent, canvas, gradA, gradB }: SceneRenderProps) {
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="ft-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={canvas} />
          <stop offset="60%" stopColor={gradA} />
          <stop offset="100%" stopColor={gradB} />
        </linearGradient>
      </defs>
      <rect width="1200" height="420" fill="url(#ft-bg)" />
      <circle cx="820" cy="148" r="108" fill={accent} opacity="0.14" />
      <path d="M 0 330 Q 300 250 620 318 Q 920 246 1200 308 L 1200 420 L 0 420 Z" fill="#091511" />
      {/* Layered conifer ridge */}
      <path
        d="M0,360 L30,300 L60,360 L92,286 L124,360 L158,312 L192,360 L226,294 L260,360 L910,360 L946,292 L982,360 L1022,276 L1062,360 L1102,302 L1142,360 L1176,288 L1200,340 L1200,420 L0,420 Z"
        fill="#07100D"
      />
    </svg>
  );
}

export function SolarEclipseScene({ accent, accentSoft, ai, canvas, gradA }: SceneRenderProps) {
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <rect width="1200" height="420" fill={canvas} />
      <ellipse cx="880" cy="168" rx="220" ry="180" fill={accent} opacity="0.16" />
      {/* Dramatic eclipse corona */}
      <circle cx="880" cy="168" r="76" fill="none" stroke={accentSoft} strokeWidth="6" opacity="0.48" />
      <circle cx="880" cy="168" r="68" fill={gradA} />
      <circle cx="880" cy="168" r="65" fill="#06060A" />
      <circle cx="826" cy="136" r="14" fill={accentSoft} opacity="0.65" />
      {/* Silhouette ridge */}
      <path d="M 0 342 L 240 282 L 490 338 L 760 274 L 1040 336 L 1200 302 L 1200 420 L 0 420 Z" fill="#08070B" />
      <path d="M 0 342 L 240 282 L 490 338 L 760 274 L 1040 336 L 1200 302" fill="none" stroke={ai} strokeWidth="1.2" opacity="0.28" />
    </svg>
  );
}

export function ArcticRidgeScene({ accent, accentSoft, canvas, gradA }: SceneRenderProps) {
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <rect width="1200" height="420" fill={canvas} />
      <ellipse cx="600" cy="120" rx="460" ry="180" fill={gradA} opacity="0.55" />
      <polygon points="0,360 210,206 420,360" fill={gradA} opacity="0.82" />
      <polygon points="340,360 620,162 900,360" fill={gradA} />
      <polygon points="780,360 1010,194 1200,334 1200,360" fill={gradA} opacity="0.88" />
      <polygon points="620,162 560,218 620,204 680,224" fill={accentSoft} opacity="0.32" />
      <rect y="356" width="1200" height="64" fill={canvas} />
      <line x1="0" y1="356" x2="1200" y2="356" stroke={accent} strokeWidth="1.2" opacity="0.32" />
    </svg>
  );
}

export function ClassicStudioScene({ accent, accentSoft, canvas, gradA }: SceneRenderProps) {
  return (
    <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMax slice" className="h-full w-full" aria-hidden="true">
      <rect width="1200" height="420" fill={canvas} />
      <ellipse cx="960" cy="110" rx="340" ry="220" fill={gradA} opacity="0.55" />
      {/* Architectural studio diagonal panels */}
      <g opacity="0.22" stroke={accentSoft} strokeWidth="1" fill="none">
        <line x1="780" y1="420" x2="1080" y2="0" />
        <line x1="880" y1="420" x2="1180" y2="0" />
        <line x1="980" y1="420" x2="1280" y2="0" />
      </g>
      <polygon points="840,420 1020,196 1200,310 1200,420" fill={gradA} opacity="0.45" />
      <line x1="840" y1="420" x2="1020" y2="196" stroke={accent} strokeWidth="1.4" opacity="0.42" />
    </svg>
  );
}

export function renderLegacyScene(
  presetId: Exclude<ThemePresetId, 'custom'>,
  props: SceneRenderProps,
) {
  if (presetId === 'deep_ocean') return <DeepOceanScene {...props} />;
  if (presetId === 'forest_twilight') return <ForestTwilightScene {...props} />;
  if (presetId === 'crimson_eclipse' || presetId === 'solar_amber') return <SolarEclipseScene {...props} />;
  if (presetId === 'arctic_night') return <ArcticRidgeScene {...props} />;
  if (
    presetId === 'midnight_space' ||
    presetId === 'emerald_nebula' ||
    presetId === 'violet_galaxy' ||
    presetId === 'rose_dusk'
  ) {
    return <SpaceHorizonScene {...props} />;
  }
  return <ClassicStudioScene {...props} />;
}
