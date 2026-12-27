import { useEffect, useState } from 'react';
import type { InterfaceLang, ThemePresetId, ThemeSettings } from '../../shared/types';
import { getPresetById, migrateThemeSettings, type ThemePalette } from '../../shared/themes';
import { AmbientBackground } from '../AmbientBackground';
import {
  buildScenePropsFromTheme,
  hasRichForegroundScene,
  type SceneRenderProps,
  type SceneVariant,
} from './sceneTypes';
import {
  AutumnEmberScene,
  ChristmasEveScene,
  HalloweenNightScene,
  NewYearScene,
  SpringBlossomScene,
  SummerCoastScene,
  WinterFrostScene,
} from './scenes/SeasonalScenes';
import {
  AuroraBorealisScene,
  CyberpunkNeonScene,
  GeorgianHighlandsScene,
  MidnightAmethystScene,
  ObsidianScene,
  SakuraEveningScene,
  VelvetDuskScene,
} from './scenes/AtmosphericSignatureScenes';
import { renderLegacyScene } from './scenes/LegacyAtmosphericScenes';

/* Track document visibility once so CSS scene animations pause when minimized/backgrounded */
function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  );
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onChange = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  return visible;
}

export function renderThemeIllustration(
  presetId: Exclude<ThemePresetId, 'custom'>,
  props: SceneRenderProps,
) {
  switch (presetId) {
    case 'christmas_eve':
      return <ChristmasEveScene {...props} />;
    case 'new_year_celebration':
      return <NewYearScene {...props} />;
    case 'winter_frost':
      return <WinterFrostScene {...props} />;
    case 'autumn_ember':
      return <AutumnEmberScene {...props} />;
    case 'halloween_night':
      return <HalloweenNightScene {...props} />;
    case 'spring_blossom':
      return <SpringBlossomScene {...props} />;
    case 'summer_coast':
      return <SummerCoastScene {...props} />;
    case 'aurora_borealis':
      return <AuroraBorealisScene {...props} />;
    case 'midnight_amethyst':
      return <MidnightAmethystScene {...props} />;
    case 'sakura_evening':
      return <SakuraEveningScene {...props} />;
    case 'cyberpunk_neon':
      return <CyberpunkNeonScene {...props} />;
    case 'georgian_highlands':
      return <GeorgianHighlandsScene {...props} />;
    case 'obsidian':
      return <ObsidianScene {...props} />;
    case 'velvet_dusk':
      return <VelvetDuskScene {...props} />;
    default:
      return renderLegacyScene(presetId, props);
  }
}

/* ============================================================================
 * ThemeBackground — Layer 1 (sky, horizon, mountains, skyline) + Layer 2
 * (midground trees, towers, buildings, moon, aurora).
 * ============================================================================ */
export function ThemeBackground({
  theme,
  variant = 'app',
  className = '',
}: {
  theme?: Partial<ThemeSettings> | null;
  variant?: SceneVariant;
  className?: string;
}) {
  const compact = variant === 'card' || variant === 'preview';
  const { presetId, props } = buildScenePropsFromTheme(theme, 'bg', compact);

  const opacityClass =
    variant === 'hero'
      ? 'opacity-95'
      : variant === 'card'
        ? 'opacity-100'
        : variant === 'preview'
          ? 'opacity-90'
          : variant === 'dashboard'
            ? 'opacity-58'
            : variant === 'workspace'
              ? 'opacity-30'
              : 'opacity-46';

  return (
    <div
      data-theme-scene={presetId}
      data-scene-layer="bg"
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden select-none transition-opacity duration-500 ${opacityClass} ${className}`}
    >
      {renderThemeIllustration(presetId, props)}
    </div>
  );
}

/* ============================================================================
 * ThemeForeground — Layer 3 (foreground seasonal/cultural details: Christmas
 * tree & presents, pumpkins, jack-o'-lanterns, Georgian khinkali & mtsvadi,
 * snowman, cherry branches, sailboat, botanicals).
 * Safely suppressed behind heavy text editors (`variant="workspace"`).
 * ============================================================================ */
export function ThemeForeground({
  theme,
  variant = 'dashboard',
  className = '',
}: {
  theme?: Partial<ThemeSettings> | null;
  variant?: SceneVariant;
  className?: string;
}) {
  const compact = variant === 'card' || variant === 'preview';
  const { presetId, props } = buildScenePropsFromTheme(theme, 'fg', compact);

  if (variant === 'workspace' || !hasRichForegroundScene(presetId)) {
    return null;
  }

  const opacityClass =
    variant === 'hero'
      ? 'opacity-100'
      : variant === 'card'
        ? 'opacity-100'
        : variant === 'preview'
          ? 'opacity-88'
          : 'opacity-68';

  return (
    <div
      data-scene-layer="fg"
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden select-none transition-opacity duration-500 ${opacityClass} ${className}`}
    >
      {renderThemeIllustration(presetId, props)}
    </div>
  );
}

/* ============================================================================
 * ThemeAmbientEffects — Layer 4 (existing continuous canvas particle engine,
 * starfield, snowfall, falling leaves, fireflies, rain, aurora, shimmer).
 * ============================================================================ */
export function ThemeAmbientEffects({
  theme,
  previewMode = false,
  className = '',
}: {
  theme?: Partial<ThemeSettings> | null;
  previewMode?: boolean;
  className?: string;
}) {
  return <AmbientBackground theme={theme} previewMode={previewMode} className={className} />;
}

/* ============================================================================
 * ThemeEnvironment — Full layered composition combining:
 *   Layer 1 & 2: ThemeBackground (illustrated world)
 *   Layer 3: ThemeForeground (seasonal & Georgian cultural details)
 *   Layer 4: ThemeAmbientEffects (continuous particles & starfield)
 * Automatically pauses CSS animations when reduced motion is enabled, ambient
 * is disabled, or the app window/tab is minimized/backgrounded.
 * ============================================================================ */
export function ThemeEnvironment({
  theme,
  variant = 'app',
  showAmbient = true,
  className = '',
}: {
  theme?: Partial<ThemeSettings> | null;
  variant?: SceneVariant;
  showAmbient?: boolean;
  className?: string;
}) {
  const docVisible = useDocumentVisible();
  const { presetId, animated } = buildScenePropsFromTheme(theme, 'full', variant === 'card' || variant === 'preview');
  const shouldRunCssAnim = animated && docVisible;

  return (
    <div
      aria-hidden="true"
      data-env-preset={presetId}
      data-env-animate={shouldRunCssAnim ? 'running' : 'static'}
      data-env-paused={!docVisible ? 'true' : 'false'}
      className={`pointer-events-none absolute inset-0 z-0 overflow-hidden select-none ${className}`}
    >
      <ThemeBackground theme={theme} variant={variant} />
      <ThemeForeground theme={theme} variant={variant} />

      {/* Readability veil so text panels stay crisp on full-app backgrounds */}
      {(variant === 'app' || variant === 'dashboard' || variant === 'workspace') && (
        <div
          className="absolute inset-0"
          style={{
            background:
              variant === 'workspace'
                ? 'radial-gradient(ellipse 80% 75% at 50% 42%, rgba(var(--qg-canvas-rgb), 0.72) 0%, rgba(var(--qg-canvas-rgb), 0.48) 100%)'
                : 'radial-gradient(ellipse 78% 72% at 38% 36%, rgba(var(--qg-canvas-rgb), 0.42) 0%, rgba(var(--qg-canvas-rgb), 0.22) 100%)',
          }}
        />
      )}

      {showAmbient && (
        <ThemeAmbientEffects
          theme={theme}
          previewMode={variant === 'preview' || variant === 'card'}
        />
      )}
    </div>
  );
}

/* ============================================================================
 * ThemeHeroBanner — Rich scenic backdrop integrated directly behind the
 * Dashboard welcome/project header panel with a measured left-to-right scrim
 * so typography stays ≥ 4.5:1 while artwork shines vividly on the right!
 * ============================================================================ */
export function ThemeHeroBanner({
  theme,
  className = '',
}: {
  theme?: Partial<ThemeSettings> | null;
  className?: string;
}) {
  const docVisible = useDocumentVisible();
  const { presetId, animated } = buildScenePropsFromTheme(theme, 'full', false);
  const shouldRunCssAnim = animated && docVisible;

  return (
    <div
      aria-hidden="true"
      data-env-preset={presetId}
      data-env-animate={shouldRunCssAnim ? 'running' : 'static'}
      className={`pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit] select-none ${className}`}
    >
      <ThemeBackground theme={theme} variant="hero" />
      <ThemeForeground theme={theme} variant="hero" />
      {/* Measured contrast scrim: keeps left-side headings ultra crisp while right-side artwork shines */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(96deg, rgba(var(--qg-surface-rgb), 0.90) 0%, rgba(var(--qg-surface-rgb), 0.72) 44%, rgba(var(--qg-surface-rgb), 0.16) 78%, rgba(var(--qg-surface-rgb), 0.06) 100%)',
        }}
      />
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(180deg, rgba(var(--qg-surface-rgb), 0.18) 0%, transparent 45%, rgba(var(--qg-surface-rgb), 0.36) 100%)',
        }}
      />
    </div>
  );
}

/* ============================================================================
 * ThemePreviewCard — Renders the REAL illustrated theme environment inside
 * Theme Studio preset cards and Welcome Onboarding showcase cards.
 * ============================================================================ */
export function ThemePreviewCard({
  preset,
  lang,
  showSwatches = true,
  className = 'h-24',
  animated = false,
}: {
  preset: ThemePalette;
  lang: InterfaceLang;
  showSwatches?: boolean;
  className?: string;
  animated?: boolean;
}) {
  const isKa = lang === 'ka';
  const docVisible = useDocumentVisible();
  const previewTheme = migrateThemeSettings({
    presetId: preset.id,
    customHex: preset.palette.accent,
    backgroundStyle: preset.backgroundStyle,
    gradientColorA: preset.gradientColorA,
    gradientColorB: preset.gradientColorB,
    ambient: {
      primary: preset.defaultAmbient,
      secondary: preset.defaultSecondaryAmbient,
      enabled: animated && preset.defaultAmbient !== 'none',
      reducedMotion: !animated,
    },
  });

  const resolvedPreset = getPresetById(preset.id);
  const { props } = buildScenePropsFromTheme(previewTheme, 'full', true);
  const cssAnimState = animated && docVisible ? 'running' : 'static';

  return (
    <div
      data-env-preset={resolvedPreset.id}
      data-env-animate={cssAnimState}
      className={`relative w-full overflow-hidden border-b border-white/10 ${className}`}
      style={{ backgroundColor: preset.palette.canvas }}
    >
      {/* Full illustrated world (Layer 1, 2, 3) */}
      <div className="absolute inset-0">
        {renderThemeIllustration(resolvedPreset.id, { ...props, layer: 'full', compact: true })}
      </div>

      {/* Gentle bottom fade for swatches & badge legibility */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: 'linear-gradient(180deg, rgba(0,0,0,0.08) 0%, transparent 56%, rgba(0,0,0,0.44) 100%)',
        }}
      />

      {showSwatches && (
        <div className="relative z-10 flex h-full items-end justify-between gap-2 p-2">
          <div className="flex items-center gap-1">
            {[
              preset.palette.surface,
              preset.palette.accent,
              preset.palette.ai,
              preset.palette.text,
            ].map((c, idx) => (
              <span
                key={`${preset.id}-sw-${idx}`}
                className="h-2.5 w-2.5 rounded-sm border border-white/25 shadow-sm"
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
          {preset.badgeKa && (
            <span
              className="rounded px-1.5 py-0.5 text-[9px] font-semibold backdrop-blur-[2px]"
              style={{
                backgroundColor: 'rgba(0,0,0,0.58)',
                color: preset.palette.accentSoft,
              }}
            >
              {isKa ? preset.badgeKa : preset.badgeEn}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
