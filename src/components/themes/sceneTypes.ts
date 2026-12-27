import type { ThemePresetId, ThemeSettings } from '../../shared/types';
import { getPresetById, migrateThemeSettings, resolveFullThemeTokens } from '../../shared/themes';

export type SceneVariant = 'app' | 'dashboard' | 'workspace' | 'hero' | 'preview' | 'card';

export interface SceneRenderProps {
  /** Resolved accent hex color for subtle harmonization */
  accent: string;
  accentSoft: string;
  ai: string;
  canvas: string;
  gradA: string;
  gradB: string;
  /** Compact thumbnail mode trims micro-details for ultra-crisp 160px-300px cards */
  compact?: boolean;
  /** Optional animation gate — CSS class qg-scene-anim pauses when static */
  animated?: boolean;
  /** Which layer to render */
  layer: 'bg' | 'fg' | 'full';
}

export const DEDICATED_SCENE_PRESET_IDS: ReadonlyArray<Exclude<ThemePresetId, 'custom'>> = [
  'christmas_eve',
  'new_year_celebration',
  'winter_frost',
  'autumn_ember',
  'halloween_night',
  'spring_blossom',
  'summer_coast',
  'aurora_borealis',
  'midnight_amethyst',
  'sakura_evening',
  'cyberpunk_neon',
  'georgian_highlands',
  'obsidian',
  'velvet_dusk',
];

export const LEGACY_ATMOSPHERIC_SCENE_IDS: ReadonlyArray<Exclude<ThemePresetId, 'custom'>> = [
  'midnight_space',
  'emerald_nebula',
  'violet_galaxy',
  'arctic_night',
  'rose_dusk',
  'solar_amber',
  'deep_ocean',
  'forest_twilight',
  'crimson_eclipse',
];

export function resolveScenePresetId(theme?: Partial<ThemeSettings> | null): Exclude<ThemePresetId, 'custom'> {
  const migrated = migrateThemeSettings(theme);
  if (migrated.presetId && migrated.presetId !== 'custom') {
    return migrated.presetId;
  }
  // Custom themes fall back gracefully based on background style
  if (migrated.backgroundStyle === 'aurora') return 'aurora_borealis';
  if (migrated.backgroundStyle === 'starfield') return 'midnight_space';
  return 'obsidian';
}

export function buildScenePropsFromTheme(
  theme: Partial<ThemeSettings> | null | undefined,
  layer: 'bg' | 'fg' | 'full',
  compact: boolean,
): { presetId: Exclude<ThemePresetId, 'custom'>; props: SceneRenderProps; animated: boolean } {
  const resolved = resolveFullThemeTokens(theme);
  const presetId = resolveScenePresetId(theme);
  const preset = getPresetById(presetId);
  const animated = Boolean(resolved.ambient.enabled && !resolved.ambient.reducedMotion);
  return {
    presetId,
    animated,
    props: {
      accent: resolved.palette.accent,
      accentSoft: resolved.palette.accentSoft,
      ai: resolved.palette.ai,
      canvas: resolved.palette.canvas,
      gradA: resolved.gradientColorA || preset.gradientColorA,
      gradB: resolved.gradientColorB || preset.gradientColorB,
      compact,
      animated,
      layer,
    },
  };
}

export function hasRichForegroundScene(presetId: Exclude<ThemePresetId, 'custom'>): boolean {
  return (
    presetId === 'christmas_eve' ||
    presetId === 'new_year_celebration' ||
    presetId === 'winter_frost' ||
    presetId === 'autumn_ember' ||
    presetId === 'halloween_night' ||
    presetId === 'spring_blossom' ||
    presetId === 'summer_coast' ||
    presetId === 'sakura_evening' ||
    presetId === 'georgian_highlands' ||
    presetId === 'velvet_dusk'
  );
}
