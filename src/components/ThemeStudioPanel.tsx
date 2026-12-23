import { useEffect, useState } from 'react';
import { Check, Database, Home, Languages, Palette, RotateCcw, Sparkles } from 'lucide-react';
import type { InterfaceLang, ThemePresetId, ThemeSettings } from '../shared/types';
import {
  applyThemeToDocument,
  DEFAULT_THEME_SETTINGS,
  isValidHexColor,
  normalizeHex,
  resolveThemeTokens,
  THEME_PRESETS,
} from '../shared/themes';
import { MountainArt } from './MountainArt';
import { QartuLogo } from './QartuLogo';

interface ThemeStudioPanelProps {
  lang: InterfaceLang;
  theme?: ThemeSettings;
  onSaveTheme: (next: ThemeSettings) => void;
}

export function ThemeStudioPanel({ lang, theme, onSaveTheme }: ThemeStudioPanelProps) {
  const isKa = lang === 'ka';
  const saved: ThemeSettings = {
    presetId: theme?.presetId ?? DEFAULT_THEME_SETTINGS.presetId,
    customHex: theme?.customHex ?? DEFAULT_THEME_SETTINGS.customHex,
    compactDensity: theme?.compactDensity ?? false,
  };

  const [draft, setDraft] = useState<ThemeSettings>(saved);
  const [hexInput, setHexInput] = useState<string>(saved.customHex ?? '#A86BD0');
  const [hexError, setHexError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  // Sync local draft whenever persisted settings change externally
  useEffect(() => {
    setDraft({
      presetId: theme?.presetId ?? DEFAULT_THEME_SETTINGS.presetId,
      customHex: theme?.customHex ?? DEFAULT_THEME_SETTINGS.customHex,
      compactDensity: theme?.compactDensity ?? false,
    });
    if (theme?.customHex) setHexInput(theme.customHex);
  }, [theme?.presetId, theme?.customHex, theme?.compactDensity]);

  // Live preview: temporarily apply draft theme to the document while editing,
  // and cleanly restore the saved theme if the user navigates away without saving.
  useEffect(() => {
    applyThemeToDocument(draft);
    return () => {
      applyThemeToDocument(saved);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.presetId, draft.customHex, draft.compactDensity]);

  const previewTokens = resolveThemeTokens(draft);
  const hasChanges =
    draft.presetId !== saved.presetId ||
    (draft.presetId === 'custom' && normalizeHex(draft.customHex ?? '') !== normalizeHex(saved.customHex ?? '')) ||
    Boolean(draft.compactDensity) !== Boolean(saved.compactDensity);

  const handleSelectPreset = (presetId: Exclude<ThemePresetId, 'custom'>) => {
    setHexError(null);
    setSavedNotice(false);
    const preset = THEME_PRESETS.find((p) => p.id === presetId);
    setDraft((prev) => ({
      ...prev,
      presetId,
      customHex: preset?.accent ?? prev.customHex,
    }));
    if (preset) setHexInput(preset.accent);
  };

  const handleHexChange = (value: string) => {
    setHexInput(value);
    setSavedNotice(false);
    const formatted = value.trim().startsWith('#') ? value.trim() : `#${value.trim()}`;
    if (isValidHexColor(formatted)) {
      setHexError(null);
      setDraft((prev) => ({ ...prev, presetId: 'custom', customHex: formatted.toUpperCase() }));
    } else if (value.trim().length > 0) {
      setHexError(isKa ? 'შეიყვანე სწორი HEX კოდი (#RRGGBB)' : 'Enter a valid HEX code (#RRGGBB)');
    }
  };

  const handleApply = () => {
    if (draft.presetId === 'custom' && !isValidHexColor(draft.customHex ?? '')) {
      setHexError(isKa ? 'შეიყვანე სწორი HEX კოდი (#RRGGBB)' : 'Enter a valid HEX code (#RRGGBB)');
      return;
    }
    const finalTheme: ThemeSettings = {
      presetId: draft.presetId,
      customHex: normalizeHex(draft.customHex ?? '#A86BD0'),
      compactDensity: Boolean(draft.compactDensity),
    };
    onSaveTheme(finalTheme);
    applyThemeToDocument(finalTheme);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2200);
  };

  const handleCancel = () => {
    setDraft(saved);
    setHexInput(saved.customHex ?? '#A86BD0');
    setHexError(null);
    applyThemeToDocument(saved);
  };

  const handleReset = () => {
    setDraft(DEFAULT_THEME_SETTINGS);
    setHexInput(DEFAULT_THEME_SETTINGS.customHex ?? '#A86BD0');
    setHexError(null);
    onSaveTheme(DEFAULT_THEME_SETTINGS);
    applyThemeToDocument(DEFAULT_THEME_SETTINGS);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2200);
  };

  return (
    <div className="qg-fade-in space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-[var(--qg-text)]">
            <Palette className="h-5 w-5 text-[var(--qg-accent)]" />
            <span>{isKa ? 'თემების სტუდია' : 'Theme Studio'}</span>
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--qg-text-secondary)]">
            {isKa
              ? 'აირჩიე აქცენტის ფერი ან შექმენი შენი პალიტრა. მთის პეიზაჟი და ლოგოს სილუეტი ყველა თემაზე უცვლელი რჩება.'
              : 'Choose a preset accent theme or define a custom HEX color. Mountain artwork and brand silhouette stay unchanged across every theme.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleReset}
            className="qg-btn-ghost inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{isKa ? 'საწყისი' : 'Reset'}</span>
          </button>
          {hasChanges && (
            <button
              type="button"
              onClick={handleCancel}
              className="qg-btn-ghost rounded-lg px-3 py-2 text-xs font-medium"
            >
              {isKa ? 'გაუქმება' : 'Cancel'}
            </button>
          )}
          <button
            type="button"
            onClick={handleApply}
            disabled={Boolean(hexError)}
            className="qg-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" />
            <span>{savedNotice ? (isKa ? 'შენახულია' : 'Saved') : isKa ? 'გამოყენება' : 'Apply Theme'}</span>
          </button>
        </div>
      </div>

      {/* Built-in Theme Presets */}
      <section className="space-y-3">
        <div className="text-xs font-medium text-[var(--qg-text-secondary)]">
          {isKa ? 'ჩაშენებული თემები' : 'Built-in Presets'}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {THEME_PRESETS.map((preset) => {
            const active = draft.presetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={`group flex flex-col gap-3 rounded-xl border p-4 text-left transition-all ${
                  active
                    ? 'border-[var(--qg-accent)] bg-[var(--qg-elevated)] shadow-[0_0_0_1px_rgba(var(--qg-accent-rgb),0.25)]'
                    : 'border-[var(--qg-border)] bg-[var(--qg-surface)] hover:border-[var(--qg-border-strong)] hover:bg-[var(--qg-elevated)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="h-6 w-6 rounded-lg border border-white/10 shadow-inner"
                      style={{ background: `linear-gradient(135deg, ${preset.accent} 0%, ${preset.accentSoft} 100%)` }}
                    />
                    <div>
                      <div className="text-sm font-semibold text-[var(--qg-text)]">
                        {isKa ? preset.nameKa : preset.nameEn}
                      </div>
                      <div className="font-mono text-[10px] text-[var(--qg-text-muted)]">{preset.accent}</div>
                    </div>
                  </div>
                  {active && <Check className="h-4 w-4 text-[var(--qg-accent)]" />}
                </div>
                <p className="text-[11px] leading-relaxed text-[var(--qg-text-secondary)]">
                  {isKa ? preset.descriptionKa : preset.descriptionEn}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Custom Accent Color + Density */}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] p-5">
          <div>
            <h3 className="text-sm font-semibold text-[var(--qg-text)]">
              {isKa ? 'მორგებული ფერი' : 'Custom Accent Color'}
            </h3>
            <p className="mt-1 text-[11px] text-[var(--qg-text-muted)]">
              {isKa
                ? 'ავტომატურად იქმნება hover, ფოკუსის და კონტრასტული ტექსტის ტონები.'
                : 'Hover, soft focus, dim, and high-contrast foreground tokens are generated automatically.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="relative flex h-10 w-14 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-[var(--qg-border)]">
              <input
                type="color"
                value={isValidHexColor(hexInput) ? normalizeHex(hexInput) : previewTokens.accent}
                onChange={(e) => handleHexChange(e.target.value)}
                className="h-14 w-18 cursor-pointer border-0 bg-transparent p-0"
                aria-label="Pick custom accent color"
              />
            </label>
            <input
              type="text"
              value={hexInput}
              onChange={(e) => handleHexChange(e.target.value)}
              placeholder="#A86BD0"
              className="qg-editor-focus w-36 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 font-mono text-xs text-[var(--qg-text)]"
            />
            <div className="flex items-center gap-1.5">
              <span
                className="h-6 w-6 rounded-md border border-white/10"
                title="Accent"
                style={{ backgroundColor: previewTokens.accent }}
              />
              <span
                className="h-6 w-6 rounded-md border border-white/10"
                title="Hover"
                style={{ backgroundColor: previewTokens.accentHover }}
              />
              <span
                className="h-6 w-6 rounded-md border border-white/10"
                title="Soft"
                style={{ backgroundColor: previewTokens.accentSoft }}
              />
              <span
                className="h-6 w-6 rounded-md border border-white/10"
                title="Dim"
                style={{ backgroundColor: previewTokens.accentDim }}
              />
            </div>
          </div>

          {hexError && <p className="text-[11px] text-[var(--qg-error)]">{hexError}</p>}
        </section>

        <section className="space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] p-5">
          <div>
            <h3 className="text-sm font-semibold text-[var(--qg-text)]">
              {isKa ? 'ინტერფეისის სიმჭიდროვე' : 'Workspace Density'}
            </h3>
            <p className="mt-1 text-[11px] text-[var(--qg-text-muted)]">
              {isKa
                ? 'კომპაქტური რეჟიმი ზრდის ეკრანზე ხილული სტრიქონების რაოდენობას.'
                : 'Compact density fits more translation rows on screen without sacrificing Georgian readability.'}
            </p>
          </div>

          <div className="inline-flex rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-1">
            <button
              type="button"
              onClick={() => setDraft((prev) => ({ ...prev, compactDensity: false }))}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                !draft.compactDensity
                  ? 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)]'
                  : 'text-[var(--qg-text-secondary)] hover:text-[var(--qg-text)]'
              }`}
            >
              {isKa ? 'კომფორტული' : 'Comfortable'}
            </button>
            <button
              type="button"
              onClick={() => setDraft((prev) => ({ ...prev, compactDensity: true }))}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                draft.compactDensity
                  ? 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)]'
                  : 'text-[var(--qg-text-secondary)] hover:text-[var(--qg-text)]'
              }`}
            >
              {isKa ? 'კომპაქტური' : 'Compact'}
            </button>
          </div>
        </section>
      </div>

      {/* Live Interactive Preview */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-[var(--qg-text-secondary)]">
            {isKa ? 'ცოცხალი გადახედვა' : 'Live Preview'}
          </span>
          <span className="text-[11px] text-[var(--qg-text-muted)]">
            {isKa ? 'მთის ილუსტრაცია უცვლელია' : 'Mountain artwork stays untouched'}
          </span>
        </div>

        <div className="overflow-hidden rounded-2xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] shadow-[var(--qg-shadow-elevated)]">
          <div className="grid min-h-[280px] md:grid-cols-[200px_1fr]">
            {/* Mini Sidebar with untouched mountain art */}
            <div className="relative flex flex-col justify-between overflow-hidden border-r border-[var(--qg-border)] bg-[var(--qg-rail)] p-3.5">
              <div className="relative z-10 space-y-4">
                <div className="flex items-center gap-2">
                  <QartuLogo size={24} />
                  <span className="text-xs font-bold text-[var(--qg-text)]">QartuGame</span>
                </div>
                <div className="space-y-1 text-[11px]">
                  <div className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[var(--qg-text-secondary)]">
                    <Home className="h-3.5 w-3.5" />
                    <span>{isKa ? 'მთავარი' : 'Dashboard'}</span>
                  </div>
                  <div className="qg-nav-active flex items-center gap-2 rounded-lg px-2.5 py-1.5 font-medium">
                    <Languages className="h-3.5 w-3.5 text-[var(--qg-accent)]" />
                    <span>{isKa ? 'თარგმანი' : 'Workspace'}</span>
                  </div>
                  <div className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[var(--qg-text-secondary)]">
                    <Database className="h-3.5 w-3.5" />
                    <span>{isKa ? 'მეხსიერება' : 'Memory'}</span>
                  </div>
                </div>
              </div>
              <div className="relative mt-6 h-24 overflow-hidden rounded-lg border border-[var(--qg-border)]">
                <MountainArt variant="sidebar" className="h-full w-full object-bottom" />
                <div className="absolute inset-0 bg-gradient-to-t from-[var(--qg-rail)]/80 via-transparent to-transparent" />
              </div>
            </div>

            {/* Mini Workspace */}
            <div className="flex flex-col justify-between gap-4 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-[var(--qg-text)]">
                    {isKa ? 'დიალოგის რედაქტორი' : 'Dialogue Editor'}
                  </div>
                  <div className="h-1.5 w-44 overflow-hidden rounded-full bg-[var(--qg-secondary)]">
                    <div className="qg-progress-bar h-full w-2/3 rounded-full" />
                  </div>
                </div>
                <button type="button" className="qg-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[11px]">
                  <Sparkles className="h-3 w-3" />
                  <span>{isKa ? 'თარგმნა' : 'Translate'}</span>
                </button>
              </div>

              {/* Sample selected row */}
              <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] overflow-hidden text-xs">
                <div className="qg-row-selected flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[11px] text-[var(--qg-text-secondary)]">Follow me to the northern ridge.</div>
                    <div className="mt-0.5 font-medium text-[var(--qg-text)]">გამომყევი ჩრდილოეთის ქედისკენ.</div>
                  </div>
                  <span className="shrink-0 text-[10px] font-medium text-[var(--qg-success)]">
                    {isKa ? 'დამტკიც.' : 'Approved'}
                  </span>
                </div>
              </div>

              {/* Sample Georgian editor + TM suggestion */}
              <div className="grid gap-3 md:grid-cols-[1.2fr_1fr]">
                <div
                  className="rounded-xl border p-3 text-xs"
                  style={{
                    borderColor: previewTokens.accentSoft,
                    backgroundColor: 'var(--qg-elevated)',
                    boxShadow: `0 0 0 3px rgba(${previewTokens.accentRgb}, 0.14)`,
                  }}
                >
                  <div className="text-[10px] text-[var(--qg-accent-soft)]">{isKa ? 'ქართული თარგმანი' : 'Georgian Target'}</div>
                  <div className="mt-1.5 text-[13px] leading-relaxed text-[var(--qg-text)]">
                    {isKa ? 'ცეცხლის შუქზე ჩრდილები იკვეთება.' : 'ცეცხლის შუქზე ჩრდილები იკვეთება.'}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] p-3 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[var(--qg-accent-soft)]">TM</span>
                    <span className="font-mono font-semibold text-[var(--qg-accent)]">94%</span>
                  </div>
                  <div className="mt-1.5 text-[var(--qg-text)]">გამომყევი ქედისკენ.</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
