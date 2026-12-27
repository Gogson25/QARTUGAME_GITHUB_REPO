import { useEffect, useRef, useState } from 'react';
import { Palette, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { AmbientEffectId, InterfaceLang, ThemePresetId, ThemeSettings } from '../shared/types';
import {
  AMBIENT_EFFECT_OPTIONS,
  getPresetById,
  migrateThemeSettings,
  THEME_PRESETS,
} from '../shared/themes';

interface QuickAppearancePopoverProps {
  lang: InterfaceLang;
  theme?: ThemeSettings;
  onUpdateTheme: (next: ThemeSettings) => void;
  onOpenThemeStudio: () => void;
}

const QUICK_PRESET_IDS: Array<Exclude<ThemePresetId, 'custom'>> = [
  'midnight_space',
  'emerald_nebula',
  'violet_galaxy',
  'arctic_night',
  'rose_dusk',
  'solar_amber',
  'deep_ocean',
  'forest_twilight',
  'emerald',
];

const QUICK_EFFECT_IDS: AmbientEffectId[] = [
  'starfield',
  'aurora',
  'floating_dust',
  'fireflies',
  'snowfall',
  'static_constellations',
  'none',
];

export function QuickAppearancePopover({
  lang,
  theme,
  onUpdateTheme,
  onOpenThemeStudio,
}: QuickAppearancePopoverProps) {
  const isKa = lang === 'ka';
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = migrateThemeSettings(theme);

  useEffect(() => {
    if (!open) return;
    const onOutside = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const handleSelectPreset = (presetId: Exclude<ThemePresetId, 'custom'>) => {
    const preset = getPresetById(presetId);
    onUpdateTheme({
      ...current,
      presetId,
      customHex: preset.palette.accent,
      paletteMode: 'auto',
      customPalette: {},
      backgroundStyle: preset.backgroundStyle,
      gradientColorA: preset.gradientColorA,
      gradientColorB: preset.gradientColorB,
      ambient: {
        ...current.ambient,
        primary: preset.defaultAmbient,
        secondary: 'none',
        enabled: preset.defaultAmbient !== 'none',
      },
    });
  };

  const handleSelectEffect = (effect: AmbientEffectId) => {
    onUpdateTheme({
      ...current,
      ambient: {
        ...current.ambient,
        primary: effect,
        secondary: 'none',
        enabled: effect !== 'none',
      },
    });
  };

  const handleToggleMotion = () => {
    onUpdateTheme({
      ...current,
      ambient: {
        ...current.ambient,
        reducedMotion: !current.ambient.reducedMotion,
      },
    });
  };

  const handleIlluminationChange = (val: number) => {
    onUpdateTheme({
      ...current,
      ambient: {
        ...current.ambient,
        illumination: val,
      },
      advanced: {
        ...current.advanced,
        gradientIntensity: Math.max(0, Math.min(1, 0.22 + val * 0.78)),
      },
    });
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={isKa ? 'სწრაფი იერსახე' : 'Quick Appearance'}
        title={isKa ? 'სწრაფი იერსახე და ატმოსფერო' : 'Quick appearance & atmosphere'}
        className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
          open
            ? 'border-[var(--qg-accent)]/50 bg-[var(--qg-accent)]/16 text-[var(--qg-accent-soft)]'
            : 'border-[var(--qg-border)] bg-[var(--qg-surface)] text-[var(--qg-text-secondary)] hover:border-[var(--qg-border-strong)] hover:text-[var(--qg-text)]'
        }`}
      >
        <Palette className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div className="qg-slide-up absolute right-0 top-9 z-50 w-72 overflow-hidden rounded-xl border border-[var(--qg-border-strong)] bg-[var(--qg-surface)] shadow-[var(--qg-shadow-elevated)] backdrop-blur-md">
          <div className="flex items-center justify-between border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--qg-text)]">
              <Sparkles className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
              <span>{isKa ? 'სწრაფი იერსახე' : 'Appearance'}</span>
            </div>
            <button
              type="button"
              onClick={handleToggleMotion}
              className={`rounded-md border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                current.ambient.reducedMotion
                  ? 'border-[var(--qg-warning)]/40 bg-[var(--qg-warning)]/12 text-[var(--qg-warning)]'
                  : 'border-[var(--qg-border)] bg-[var(--qg-elevated)] text-[var(--qg-text-secondary)] hover:text-[var(--qg-text)]'
              }`}
            >
              {current.ambient.reducedMotion
                ? isKa ? 'სტატიკური' : 'Motion Off'
                : isKa ? 'ანიმაცია ჩართ.' : 'Motion On'}
            </button>
          </div>

          <div className="space-y-3.5 p-3.5">
            {/* Theme Swatches */}
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-medium text-[var(--qg-text-muted)]">
                {isKa ? 'თემის პალიტრა' : 'Atmosphere Preset'}
              </div>
              <div className="grid grid-cols-9 gap-1.5">
                {QUICK_PRESET_IDS.map((id) => {
                  const preset = THEME_PRESETS.find((p) => p.id === id);
                  if (!preset) return null;
                  const active = current.presetId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleSelectPreset(id)}
                      title={isKa ? preset.nameKa : preset.nameEn}
                      className={`h-6 w-6 rounded-full border transition-transform hover:scale-110 ${
                        active
                          ? 'border-white ring-2 ring-[var(--qg-accent)]/60'
                          : 'border-white/15'
                      }`}
                      style={{
                        background: `radial-gradient(circle at 30% 30%, ${preset.palette.accentSoft} 0%, ${preset.palette.accent} 52%, ${preset.palette.canvas} 100%)`,
                      }}
                    />
                  );
                })}
              </div>
            </div>

            {/* Ambient Effect Selector */}
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-medium text-[var(--qg-text-muted)]">
                {isKa ? 'ფონის ეფექტი' : 'Ambient Effect'}
              </div>
              <div className="grid grid-cols-2 gap-1">
                {QUICK_EFFECT_IDS.map((eid) => {
                  const opt = AMBIENT_EFFECT_OPTIONS.find((o) => o.id === eid);
                  if (!opt) return null;
                  const active = current.ambient.enabled ? current.ambient.primary === eid : eid === 'none';
                  return (
                    <button
                      key={eid}
                      type="button"
                      onClick={() => handleSelectEffect(eid)}
                      className={`truncate rounded-md border px-2 py-1 text-left text-[11px] font-medium transition-colors ${
                        active
                          ? 'border-[var(--qg-accent)]/45 bg-[var(--qg-accent)]/15 text-[var(--qg-accent-soft)]'
                          : 'border-[var(--qg-border)] bg-[var(--qg-canvas)]/70 text-[var(--qg-text-secondary)] hover:border-[var(--qg-border-strong)] hover:text-[var(--qg-text)]'
                      }`}
                    >
                      {isKa ? opt.labelKa : opt.labelEn}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Background Illumination / Brightness Slider */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="text-[var(--qg-text-muted)]">
                  {isKa ? 'ფონის ნათება' : 'Ambient Glow'}
                </span>
                <span className="font-mono tabular-nums text-[var(--qg-text-secondary)]">
                  {Math.round(current.ambient.illumination * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={current.ambient.illumination}
                onChange={(e) => handleIlluminationChange(Number(e.target.value))}
                className="h-1.5 w-full cursor-pointer accent-[var(--qg-accent)]"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenThemeStudio();
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--qg-border-strong)] bg-[var(--qg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--qg-text)] transition-colors hover:border-[var(--qg-accent)]/45 hover:bg-[var(--qg-hover)]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
              <span>{isKa ? 'თემების სტუდიის გახსნა' : 'Open Theme Studio'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
