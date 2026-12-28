import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Check,
  Clock,
  Copy,
  Database,
  Download,
  Heart,
  Home,
  Languages,
  Layers,
  Palette,
  Pencil,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Wand2,
} from 'lucide-react';
import type {
  AmbientEffectId,
  AmbientIntensityPreset,
  InterfaceLang,
  SavedCustomTheme,
  ThemeColorPalette,
  ThemePresetId,
  ThemeSettings,
} from '../shared/types';
import {
  AMBIENT_EFFECT_OPTIONS,
  AMBIENT_INTENSITY_PRESETS,
  applyThemeToDocument,
  autoFixPaletteContrast,
  BACKGROUND_STYLE_OPTIONS,
  buildThemeCssVars,
  buildThemeExportJson,
  COLOR_FIELD_META,
  DEFAULT_ADVANCED_SETTINGS,
  DEFAULT_AMBIENT_SETTINGS,
  DEFAULT_THEME_SETTINGS,
  extractThemeSnapshot,
  generateHarmoniousPalette,
  getCompatibleSecondaryEffects,
  getPresetById,
  getSeasonalFeaturedPresetIds,
  isPresetFavorited,
  isValidHexColor,
  migrateThemeSettings,
  normalizeHex,
  type NormalizedThemeSettings,
  recordRecentPreset,
  resolveFullThemeTokens,
  THEME_PRESETS,
  type ThemePalette,
  type ThemePresetCategory,
  toggleFavoritePreset,
  validateImportedThemeJson,
  validateThemeContrast,
} from '../shared/themes';
import { triggerFileDownload } from '../shared/fileFormats';
import { ThemeEnvironment, ThemePreviewCard } from './themes/ThemeEnvironment';
import { QartuLogo } from './QartuLogo';
import { Button, Input, SegmentedControl } from './ui/Primitives';

type StudioTab = 'presets' | 'colors' | 'background' | 'ambient' | 'advanced' | 'saved';

interface ThemeStudioPanelProps {
  lang: InterfaceLang;
  theme?: ThemeSettings;
  onSaveTheme: (next: ThemeSettings) => void;
  onPreviewThemeChange?: (draft: ThemeSettings | null) => void;
}

function serializeComparable(t: ThemeSettings): string {
  const n = migrateThemeSettings(t);
  return JSON.stringify(extractThemeSnapshot(n));
}

export function ThemeStudioPanel({
  lang,
  theme,
  onSaveTheme,
  onPreviewThemeChange,
}: ThemeStudioPanelProps) {
  const isKa = lang === 'ka';
  const normalizedProp = useMemo(() => migrateThemeSettings(theme), [theme]);

  // Ref ALWAYS holds the latest committed theme (prevents stale-closure revert bug on Apply!)
  const committedRef = useRef<NormalizedThemeSettings>(normalizedProp);
  const propSignatureRef = useRef<string>(serializeComparable(normalizedProp));

  const [activeTab, setActiveTab] = useState<StudioTab>('presets');
  const [draft, setDraft] = useState<NormalizedThemeSettings>(normalizedProp);
  const [hexDrafts, setHexDrafts] = useState<Record<string, string>>({});
  const [hexError, setHexError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // Theme Presets 2.0 discovery state
  const [presetCategory, setPresetCategory] = useState<'all' | 'seasonal' | 'atmospheric' | 'signature' | 'classic' | 'favorites'>('all');
  const [presetQuery, setPresetQuery] = useState('');
  const [hoveredPresetId, setHoveredPresetId] = useState<Exclude<ThemePresetId, 'custom'> | null>(null);

  // Saved themes state
  const [newThemeName, setNewThemeName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [importJsonText, setImportJsonText] = useState('');
  const [importFeedback, setImportFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [showImportBox, setShowImportBox] = useState(false);

  // Sync only when external prop genuinely changes (e.g. from Quick Appearance Popover or hydration)
  useEffect(() => {
    const incomingSig = serializeComparable(normalizedProp);
    committedRef.current = normalizedProp;
    if (incomingSig !== propSignatureRef.current) {
      propSignatureRef.current = incomingSig;
      setDraft(normalizedProp);
      setHexDrafts({});
      setHexError(null);
    }
  }, [normalizedProp]);

  // Live preview across the entire app shell + AmbientBackground, restoring committedRef ONLY on unmount
  useEffect(() => {
    applyThemeToDocument(draft);
    onPreviewThemeChange?.(draft);
  }, [draft, onPreviewThemeChange]);

  useEffect(() => {
    return () => {
      applyThemeToDocument(committedRef.current);
      onPreviewThemeChange?.(null);
    };
  }, [onPreviewThemeChange]);

  const hoveredPreviewDraft = useMemo<NormalizedThemeSettings | null>(() => {
    if (!hoveredPresetId || hoveredPresetId === draft.presetId) return null;
    const preset = getPresetById(hoveredPresetId);
    return migrateThemeSettings({
      ...draft,
      presetId: hoveredPresetId,
      customHex: preset.palette.accent,
      paletteMode: 'auto',
      customPalette: {},
      backgroundStyle: preset.backgroundStyle,
      gradientColorA: preset.gradientColorA,
      gradientColorB: preset.gradientColorB,
      ambient: {
        ...draft.ambient,
        primary: preset.defaultAmbient,
        secondary: preset.defaultSecondaryAmbient,
        enabled: preset.defaultAmbient !== 'none',
      },
    });
  }, [hoveredPresetId, draft]);

  const effectivePreviewTheme = hoveredPreviewDraft ?? draft;
  const resolved = useMemo(() => resolveFullThemeTokens(effectivePreviewTheme), [effectivePreviewTheme]);
  const contrastIssues = useMemo(() => validateThemeContrast(resolveFullThemeTokens(draft).palette), [draft]);
  const hasChanges = serializeComparable(draft) !== serializeComparable(committedRef.current);

  const previewCssVars = useMemo(() => buildThemeCssVars(effectivePreviewTheme), [effectivePreviewTheme]);
  const compatibleSecondaries = useMemo(
    () => getCompatibleSecondaryEffects(draft.ambient.primary),
    [draft.ambient.primary],
  );

  const flashNotice = (msg: string) => {
    setSavedNotice(msg);
    window.setTimeout(() => setSavedNotice(null), 2400);
  };

  const commitTheme = (next: NormalizedThemeSettings, notice?: string) => {
    const prevSnapshot =
      serializeComparable(committedRef.current) !== serializeComparable(next)
        ? extractThemeSnapshot(committedRef.current)
        : next.previousTheme;
    const updatedRecents =
      next.presetId !== 'custom' && next.presetId !== committedRef.current.presetId
        ? recordRecentPreset(next.recentPresetIds, next.presetId)
        : next.recentPresetIds;
    const finalTheme = migrateThemeSettings({
      ...next,
      previousTheme: prevSnapshot,
      recentPresetIds: updatedRecents,
    });
    // Synchronously update committedRef BEFORE notifying parent so cleanup never reverts!
    committedRef.current = finalTheme;
    propSignatureRef.current = serializeComparable(finalTheme);
    setDraft(finalTheme);
    setHexDrafts({});
    setHexError(null);
    applyThemeToDocument(finalTheme);
    onPreviewThemeChange?.(null);
    onSaveTheme(finalTheme);
    flashNotice(notice ?? (isKa ? 'შენახულია' : 'Theme applied'));
  };

  const handleApply = () => {
    if (hexError) return;
    commitTheme(draft, isKa ? 'თემა შენახულია' : 'Theme applied');
  };

  const handleUndoPrevious = () => {
    if (!committedRef.current.previousTheme) return;
    const prevSnap = committedRef.current.previousTheme;
    const restored = migrateThemeSettings({
      ...prevSnap,
      savedThemes: draft.savedThemes,
      favorites: draft.favorites,
      recentPresetIds: draft.recentPresetIds,
      previousTheme: null,
    });
    committedRef.current = restored;
    propSignatureRef.current = serializeComparable(restored);
    setDraft(restored);
    setHexDrafts({});
    setHexError(null);
    applyThemeToDocument(restored);
    onPreviewThemeChange?.(null);
    onSaveTheme(restored);
    flashNotice(isKa ? 'წინა თემა აღდგა' : 'Previous theme restored');
  };

  const handleCancel = () => {
    const restored = committedRef.current;
    setDraft(restored);
    setHexDrafts({});
    setHexError(null);
    applyThemeToDocument(restored);
    onPreviewThemeChange?.(null);
  };

  const handleReset = () => {
    const defaults = migrateThemeSettings({
      ...DEFAULT_THEME_SETTINGS,
      savedThemes: draft.savedThemes,
      favorites: draft.favorites,
      recentPresetIds: draft.recentPresetIds,
    });
    commitTheme(defaults, isKa ? 'საწყისი თემა აღდგა' : 'Defaults restored');
  };

  const handleToggleFavorite = (id: string) => {
    const cleanId = id.trim();
    if (!cleanId) return;
    const nextFavs = toggleFavoritePreset(committedRef.current.favorites, cleanId);
    const updatedCommitted = migrateThemeSettings({ ...committedRef.current, favorites: nextFavs });
    committedRef.current = updatedCommitted;
    propSignatureRef.current = serializeComparable(updatedCommitted);
    setDraft((prev) => migrateThemeSettings({ ...prev, favorites: nextFavs }));
    onSaveTheme(updatedCommitted);
  };

  const handleSelectPreset = (presetId: Exclude<ThemePresetId, 'custom'>) => {
    const preset = getPresetById(presetId);
    setHexError(null);
    setHexDrafts({});
    setHoveredPresetId(null);
    setDraft((prev) => ({
      ...prev,
      presetId,
      customHex: preset.palette.accent,
      paletteMode: 'auto',
      customPalette: {},
      backgroundStyle: preset.backgroundStyle,
      gradientColorA: preset.gradientColorA,
      gradientColorB: preset.gradientColorB,
      ambient: {
        ...prev.ambient,
        primary: preset.defaultAmbient,
        secondary: preset.defaultSecondaryAmbient,
        enabled: preset.defaultAmbient !== 'none',
      },
    }));
  };

  const handleColorChange = (key: keyof ThemeColorPalette, raw: string) => {
    setHexDrafts((prev) => ({ ...prev, [key]: raw }));
    const formatted = raw.trim().startsWith('#') ? raw.trim() : `#${raw.trim()}`;
    if (!isValidHexColor(formatted)) {
      if (raw.trim().length > 0) {
        setHexError(isKa ? 'შეიყვანე სწორი HEX (#RRGGBB)' : 'Enter a valid HEX (#RRGGBB)');
      }
      return;
    }
    setHexError(null);
    const norm = normalizeHex(formatted);

    setDraft((prev) => {
      if (prev.paletteMode === 'auto' && key === 'accent') {
        const auto = generateHarmoniousPalette(norm, prev.customPalette.canvas);
        return {
          ...prev,
          presetId: 'custom',
          customHex: norm,
          customPalette: auto,
        };
      }
      return {
        ...prev,
        presetId: key === 'accent' ? 'custom' : prev.presetId,
        customHex: key === 'accent' ? norm : prev.customHex,
        paletteMode: key === 'accent' ? prev.paletteMode : 'manual',
        customPalette: {
          ...prev.customPalette,
          [key]: norm,
        },
      };
    });
  };

  const handleResetColorToken = (key: keyof ThemeColorPalette) => {
    setHexDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setHexError(null);
    setDraft((prev) => {
      const nextCustom = { ...prev.customPalette };
      delete nextCustom[key];
      return { ...prev, customPalette: nextCustom };
    });
  };

  const handleAutoFixContrast = () => {
    const fixed = autoFixPaletteContrast(resolved.palette);
    setDraft((prev) => ({
      ...prev,
      paletteMode: 'manual',
      customPalette: { ...prev.customPalette, ...fixed },
    }));
    setHexDrafts({});
    flashNotice(isKa ? 'კონტრასტი გასწორდა' : 'Contrast fixed');
  };

  const handleGenerateFromBase = () => {
    const generated = generateHarmoniousPalette(resolved.palette.accent, resolved.palette.canvas);
    setDraft((prev) => ({
      ...prev,
      presetId: 'custom',
      customHex: generated.accent,
      paletteMode: 'auto',
      customPalette: generated,
    }));
    setHexDrafts({});
  };

  const handleIntensityPreset = (preset: AmbientIntensityPreset) => {
    setDraft((prev) => ({
      ...prev,
      ambient: {
        ...prev.ambient,
        intensityPreset: preset,
        ...AMBIENT_INTENSITY_PRESETS[preset],
      },
    }));
  };

  const handlePrimaryAmbient = (effect: AmbientEffectId) => {
    const allowed = getCompatibleSecondaryEffects(effect);
    setDraft((prev) => ({
      ...prev,
      ambient: {
        ...prev.ambient,
        enabled: effect !== 'none',
        primary: effect,
        secondary: allowed.includes(prev.ambient.secondary) ? prev.ambient.secondary : 'none',
      },
    }));
  };

  // ——— Saved Custom Themes (local only) ———
  const persistSavedThemes = (nextList: SavedCustomTheme[]) => {
    const updated: NormalizedThemeSettings = { ...draft, savedThemes: nextList };
    setDraft(updated);
    const committedUpdated: NormalizedThemeSettings = { ...committedRef.current, savedThemes: nextList };
    committedRef.current = committedUpdated;
    propSignatureRef.current = serializeComparable(committedUpdated);
    onSaveTheme(committedUpdated);
  };

  const handleSaveCustomTheme = () => {
    const name = newThemeName.trim();
    if (!name) return;
    const now = new Date().toISOString();
    const entry: SavedCustomTheme = {
      id: `thm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: name.slice(0, 48),
      createdAt: now,
      updatedAt: now,
      settings: extractThemeSnapshot(draft),
    };
    persistSavedThemes([entry, ...draft.savedThemes]);
    setNewThemeName('');
    flashNotice(isKa ? 'თემა დამატებულია ბიბლიოთეკაში' : 'Saved to theme library');
  };

  const handleApplySaved = (item: SavedCustomTheme) => {
    const merged = migrateThemeSettings({
      ...item.settings,
      savedThemes: draft.savedThemes,
      favorites: committedRef.current.favorites,
      recentPresetIds: committedRef.current.recentPresetIds,
    });
    commitTheme(merged, isKa ? `გამოყენებულია: ${item.name}` : `Applied: ${item.name}`);
  };

  const handleRenameSaved = (id: string) => {
    const clean = editingName.trim().slice(0, 48);
    if (!clean) {
      setEditingId(null);
      return;
    }
    const next = draft.savedThemes.map((s) =>
      s.id === id ? { ...s, name: clean, updatedAt: new Date().toISOString() } : s,
    );
    persistSavedThemes(next);
    setEditingId(null);
  };

  const handleDuplicateSaved = (item: SavedCustomTheme) => {
    const now = new Date().toISOString();
    const copy: SavedCustomTheme = {
      id: `thm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `${item.name} (copy)`.slice(0, 48),
      createdAt: now,
      updatedAt: now,
      settings: JSON.parse(JSON.stringify(item.settings)) as SavedCustomTheme['settings'],
    };
    persistSavedThemes([copy, ...draft.savedThemes]);
  };

  const handleDeleteSaved = (id: string) => {
    const nextList = draft.savedThemes.filter((s) => s.id !== id);
    const nextFavs = committedRef.current.favorites.filter((fid) => fid !== id);
    const updated: NormalizedThemeSettings = { ...draft, savedThemes: nextList, favorites: nextFavs };
    const committedUpdated: NormalizedThemeSettings = {
      ...committedRef.current,
      savedThemes: nextList,
      favorites: nextFavs,
    };
    setDraft(updated);
    committedRef.current = committedUpdated;
    propSignatureRef.current = serializeComparable(committedUpdated);
    onSaveTheme(committedUpdated);
  };

  const handleExportTheme = (name: string, settingsToExport: ThemeSettings) => {
    const json = buildThemeExportJson(name, settingsToExport);
    const safeFile = name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'qartugame-theme';
    triggerFileDownload(`${safeFile}.json`, json, 'application/json');
  };

  const handleImportTheme = () => {
    const result = validateImportedThemeJson(importJsonText);
    if (!result.ok) {
      setImportFeedback({ ok: false, text: isKa ? result.errorKa : result.errorEn });
      return;
    }
    const now = new Date().toISOString();
    const entry: SavedCustomTheme = {
      id: `thm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: result.name,
      createdAt: now,
      updatedAt: now,
      settings: result.settings,
    };
    persistSavedThemes([entry, ...draft.savedThemes]);
    setDraft(migrateThemeSettings({ ...result.settings, savedThemes: [entry, ...draft.savedThemes] }));
    setImportJsonText('');
    setShowImportBox(false);
    setImportFeedback({
      ok: true,
      text: isKa ? `იმპორტირებულია: ${result.name}` : `Imported: ${result.name}`,
    });
  };

  const handleImportFile = (file: File | null) => {
    if (!file) return;
    if (file.size > 64_000) {
      setImportFeedback({
        ok: false,
        text: isKa ? 'ფაილი ზედმეტად დიდია (მაქს. 64KB).' : 'File is too large (max 64KB).',
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImportJsonText(reader.result);
        setShowImportBox(true);
      }
    };
    reader.readAsText(file);
  };

  const studioTabs: Array<{ id: StudioTab; label: string; icon: React.ReactNode }> = [
    { id: 'presets', label: isKa ? 'თემები' : 'Presets', icon: <Palette className="h-3.5 w-3.5" /> },
    { id: 'colors', label: isKa ? 'ფერები' : 'Colors', icon: <Wand2 className="h-3.5 w-3.5" /> },
    { id: 'background', label: isKa ? 'ფონი' : 'Background', icon: <Layers className="h-3.5 w-3.5" /> },
    { id: 'ambient', label: isKa ? 'ეფექტები' : 'Ambient', icon: <Sparkles className="h-3.5 w-3.5" /> },
    { id: 'advanced', label: isKa ? 'დამატებითი' : 'Advanced', icon: <SlidersHorizontal className="h-3.5 w-3.5" /> },
    { id: 'saved', label: isKa ? 'შენახული' : 'Saved', icon: <Bookmark className="h-3.5 w-3.5" /> },
  ];

  const seasonalFeaturedIds = useMemo(() => getSeasonalFeaturedPresetIds(), []);
  const recentPresets = useMemo(
    () =>
      draft.recentPresetIds
        .map((id) => THEME_PRESETS.find((p) => p.id === id))
        .filter((p): p is ThemePalette => Boolean(p)),
    [draft.recentPresetIds],
  );
  const favoritePresets = useMemo(
    () => THEME_PRESETS.filter((p) => isPresetFavorited(draft.favorites, p.id)),
    [draft.favorites],
  );
  const favoriteCustomThemes = useMemo(
    () => draft.savedThemes.filter((s) => isPresetFavorited(draft.favorites, s.id)),
    [draft.savedThemes, draft.favorites],
  );

  const presetMatchesQuery = (p: ThemePalette, q: string) => {
    if (!q) return true;
    const eff = AMBIENT_EFFECT_OPTIONS.find((o) => o.id === p.defaultAmbient);
    return (
      p.nameKa.toLowerCase().includes(q) ||
      p.nameEn.toLowerCase().includes(q) ||
      p.descriptionKa.toLowerCase().includes(q) ||
      p.descriptionEn.toLowerCase().includes(q) ||
      (p.badgeKa?.toLowerCase().includes(q) ?? false) ||
      (p.badgeEn?.toLowerCase().includes(q) ?? false) ||
      (eff?.labelKa.toLowerCase().includes(q) ?? false) ||
      (eff?.labelEn.toLowerCase().includes(q) ?? false) ||
      p.category.includes(q)
    );
  };

  const normalizedQuery = presetQuery.trim().toLowerCase();
  const visiblePresetGroups = useMemo(() => {
    const groups: Array<{
      id: ThemePresetCategory | 'favorites';
      titleKa: string;
      titleEn: string;
      subtitleKa: string;
      subtitleEn: string;
      items: ThemePalette[];
    }> = [
      {
        id: 'seasonal',
        titleKa: 'სეზონური კოლექცია',
        titleEn: 'Seasonal Collection',
        subtitleKa: 'თემატური პალიტრები და მოძრავი ატმოსფეროები',
        subtitleEn: 'Festive & weather-inspired atmospheric palettes',
        items: THEME_PRESETS.filter((p) => p.category === 'seasonal'),
      },
      {
        id: 'signature',
        titleKa: 'საფირმო კოლექცია',
        titleEn: 'Signature Collection',
        subtitleKa: 'QartuGame-ის გამორჩეული დიზაინ-პალიტრები',
        subtitleEn: 'Curated QartuGame signature editions',
        items: THEME_PRESETS.filter((p) => p.category === 'signature'),
      },
      {
        id: 'atmospheric',
        titleKa: 'ატმოსფერული თემები',
        titleEn: 'Atmospheric Collection',
        subtitleKa: 'ღრმა სივრცე, ავრორა და ნაზი ნაწილაკები',
        subtitleEn: 'Deep skies, polar aurora, and calm ambience',
        items: THEME_PRESETS.filter((p) => p.category === 'atmospheric'),
      },
      {
        id: 'classic',
        titleKa: 'კლასიკური თემები',
        titleEn: 'Classic Studio Presets',
        subtitleKa: 'ორიგინალური სტუდიის ფერები',
        subtitleEn: 'Original compact workstation presets',
        items: THEME_PRESETS.filter((p) => p.category === 'classic'),
      },
    ];

    if (presetCategory === 'favorites') {
      return [
        {
          id: 'favorites' as const,
          titleKa: 'რჩეული თემები',
          titleEn: 'Favorite Themes',
          subtitleKa: 'შენს მიერ მონიშნული სწრაფი თემები',
          subtitleEn: 'Presets you pinned with the heart button',
          items: favoritePresets.filter((p) => presetMatchesQuery(p, normalizedQuery)),
        },
      ];
    }

    return groups
      .filter((g) => presetCategory === 'all' || g.id === presetCategory)
      .map((g) => ({
        ...g,
        items: g.items.filter((p) => presetMatchesQuery(p, normalizedQuery)),
      }))
      .filter((g) => g.items.length > 0);
  }, [presetCategory, normalizedQuery, favoritePresets]);

  const categoryFilterOptions: Array<{
    id: 'all' | 'seasonal' | 'atmospheric' | 'signature' | 'classic' | 'favorites';
    label: string;
    count: number;
  }> = [
    { id: 'all', label: isKa ? 'ყველა' : 'All', count: THEME_PRESETS.length },
    { id: 'seasonal', label: isKa ? 'სეზონური' : 'Seasonal', count: THEME_PRESETS.filter((p) => p.category === 'seasonal').length },
    { id: 'signature', label: isKa ? 'საფირმო' : 'Signature', count: THEME_PRESETS.filter((p) => p.category === 'signature').length },
    { id: 'atmospheric', label: isKa ? 'ატმოსფერ.' : 'Atmospheric', count: THEME_PRESETS.filter((p) => p.category === 'atmospheric').length },
    { id: 'classic', label: isKa ? 'კლასიკური' : 'Classic', count: THEME_PRESETS.filter((p) => p.category === 'classic').length },
    { id: 'favorites', label: isKa ? 'რჩეული' : 'Favorites', count: favoritePresets.length + favoriteCustomThemes.length },
  ];

  const colorGroups: Array<{
    id: 'surfaces' | 'text' | 'accents' | 'semantic';
    titleKa: string;
    titleEn: string;
  }> = [
    { id: 'surfaces', titleKa: 'ზედაპირები და ჩარჩოები', titleEn: 'Surfaces & Borders' },
    { id: 'text', titleKa: 'ტექსტის იერარქია', titleEn: 'Typography Colors' },
    { id: 'accents', titleKa: 'აქცენტის ფერები', titleEn: 'Accent Tokens' },
    { id: 'semantic', titleKa: 'სტატუსები და AI', titleEn: 'Semantic & AI' },
  ];

  return (
    <div className="qg-fade-in space-y-5">
      {/* Header Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--qg-border)] pb-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-[var(--font-display)] text-xl font-bold tracking-tight text-[var(--qg-text)]">
            <Palette className="h-5 w-5 text-[var(--qg-accent-soft)]" />
            <span>{isKa ? 'თემების სტუდია' : 'Theme Studio'}</span>
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--qg-text-secondary)]">
            {isKa
              ? 'მართე ფერთა სრული პალიტრა, ატმოსფერული ფონები, ვარსკვლავები და მოძრაობის ინტენსივობა რეალურ დროში.'
              : 'Craft your atmospheric workstation with coordinated palettes, subtle ambient motion, and saved presets.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {savedNotice && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--qg-success)]">
              <Check className="h-3.5 w-3.5" />
              <span>{savedNotice}</span>
            </span>
          )}
          {committedRef.current.previousTheme && (
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<Undo2 className="h-3.5 w-3.5" />}
              onClick={handleUndoPrevious}
              title={isKa ? 'წინა თემაზე დაბრუნება' : 'Restore previous theme'}
            >
              {isKa ? 'უკან დაბრუნება' : 'Undo'}
            </Button>
          )}
          <Button variant="ghost" size="sm" leftIcon={<RotateCcw className="h-3.5 w-3.5" />} onClick={handleReset}>
            {isKa ? 'საწყისი' : 'Reset'}
          </Button>
          {hasChanges && (
            <Button variant="secondary" size="sm" onClick={handleCancel}>
              {isKa ? 'გაუქმება' : 'Cancel'}
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            leftIcon={<Check className="h-3.5 w-3.5" />}
            onClick={handleApply}
            disabled={Boolean(hexError)}
          >
            {isKa ? 'გამოყენება' : 'Apply Theme'}
          </Button>
        </div>
      </div>

      {/* Main Split: Controls + Sticky Live Preview */}
      <div className="grid gap-5 xl:grid-cols-[1.35fr_0.95fr]">
        {/* Left: Tabbed Studio Controls */}
        <div className="min-w-0 space-y-4">
          <div className="overflow-x-auto pb-0.5">
            <SegmentedControl options={studioTabs} value={activeTab} onChange={setActiveTab} />
          </div>

          {contrastIssues.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--qg-warning)]/35 bg-[var(--qg-warning)]/10 px-4 py-2.5 text-xs">
              <div className="flex min-w-0 items-start gap-2 text-[var(--qg-warning)]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <div className="font-semibold">
                    {isKa ? 'დაბალი კონტრასტი აღმოჩნდა' : 'Low readability contrast detected'}
                  </div>
                  <div className="mt-0.5 text-[11px] opacity-90">
                    {contrastIssues
                      .slice(0, 2)
                      .map((ci) => `${isKa ? ci.labelKa : ci.labelEn} (${ci.ratio}:1)`)
                      .join(' · ')}
                  </div>
                </div>
              </div>
              <Button variant="subtle" size="xs" onClick={handleAutoFixContrast}>
                {isKa ? 'კონტრასტის გასწორება' : 'Auto-fix Contrast'}
              </Button>
            </div>
          )}

          {/* TAB: Theme Presets 2.0 */}
          {activeTab === 'presets' && (
            <div className="space-y-4">
              {/* Search & Category Filters */}
              <div className="space-y-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--qg-text-muted)]" />
                  <input
                    type="text"
                    value={presetQuery}
                    onChange={(e) => setPresetQuery(e.target.value)}
                    placeholder={
                      isKa
                        ? 'მოძებნე თემა, სეზონი ან ეფექტი… (მაგ: შობა, aurora, თოვა)'
                        : 'Search themes, seasons, or effects… (e.g. Christmas, aurora, snow)'
                    }
                    className="h-8.5 w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-input)] pl-9 pr-3 text-xs text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:border-[var(--qg-accent)] focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {categoryFilterOptions.map((cat) => {
                    const active = presetCategory === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setPresetCategory(cat.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-[var(--qg-accent)]/55 bg-[var(--qg-accent)]/16 text-[var(--qg-accent-soft)]'
                            : 'border-[var(--qg-border)] bg-[var(--qg-surface)] text-[var(--qg-text-secondary)] hover:border-[var(--qg-border-strong)] hover:text-[var(--qg-text)]'
                        }`}
                      >
                        {cat.id === 'favorites' && <Heart className="h-3 w-3" />}
                        <span>{cat.label}</span>
                        <span className="font-mono text-[10px] opacity-70 tabular-nums">{cat.count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Featured Seasonal Highlights for the Current Month */}
              {presetCategory === 'all' && !normalizedQuery && seasonalFeaturedIds.length > 0 && (
                <div className="rounded-xl border border-[var(--qg-accent)]/30 bg-[var(--qg-surface)] p-3.5">
                  <div className="mb-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--qg-accent-soft)]">
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{isKa ? 'მიმდინარე სეზონის რჩეულები' : 'Featured This Season'}</span>
                    </span>
                    <span className="text-[10.5px] text-[var(--qg-text-muted)]">
                      {isKa ? 'გადაატარე მაუსი ცოცხალი ნახვისთვის' : 'Hover any card to preview'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {seasonalFeaturedIds.map((fid) => {
                      const fp = getPresetById(fid);
                      const active = draft.presetId === fp.id;
                      return (
                        <button
                          key={`feat-${fp.id}`}
                          type="button"
                          onMouseEnter={() => setHoveredPresetId(fp.id)}
                          onMouseLeave={() => setHoveredPresetId(null)}
                          onClick={() => handleSelectPreset(fp.id)}
                          className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-all ${
                            active
                              ? 'border-[var(--qg-accent)] bg-[var(--qg-elevated)] text-[var(--qg-text)]'
                              : 'border-[var(--qg-border)] bg-[var(--qg-canvas)]/75 text-[var(--qg-text-secondary)] hover:border-[var(--qg-border-strong)] hover:text-[var(--qg-text)]'
                          }`}
                        >
                          <span className="h-5 w-8 shrink-0 overflow-hidden rounded border border-white/20">
                            <ThemePreviewCard
                              preset={fp}
                              lang={lang}
                              showSwatches={false}
                              className="h-full border-b-0"
                            />
                          </span>
                          <span>{isKa ? fp.nameKa : fp.nameEn}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Recently Used Strip */}
              {presetCategory === 'all' && !normalizedQuery && recentPresets.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)]/70 px-3 py-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--qg-text-muted)]">
                    <Clock className="h-3 w-3" />
                    <span>{isKa ? 'ბოლოს:' : 'Recent:'}</span>
                  </span>
                  {recentPresets.map((rp) => (
                    <button
                      key={`recent-${rp.id}`}
                      type="button"
                      onMouseEnter={() => setHoveredPresetId(rp.id)}
                      onMouseLeave={() => setHoveredPresetId(null)}
                      onClick={() => handleSelectPreset(rp.id)}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                        draft.presetId === rp.id
                          ? 'border-[var(--qg-accent)]/50 bg-[var(--qg-accent)]/12 text-[var(--qg-accent-soft)]'
                          : 'border-[var(--qg-border)] bg-[var(--qg-canvas)]/70 text-[var(--qg-text-secondary)] hover:text-[var(--qg-text)]'
                      }`}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: rp.palette.accent }}
                      />
                      <span>{isKa ? rp.nameKa : rp.nameEn}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Grouped Preset Cards */}
              {presetCategory === 'favorites' &&
              favoritePresets.filter((p) => presetMatchesQuery(p, normalizedQuery)).length === 0 &&
              favoriteCustomThemes.filter((s) => !normalizedQuery || s.name.toLowerCase().includes(normalizedQuery)).length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--qg-border-strong)] bg-[var(--qg-surface)]/50 px-6 py-10 text-center text-xs text-[var(--qg-text-muted)]">
                  {isKa
                    ? 'რჩეული თემები ჯერ არ გაქვს. დააჭირე გულის აიქონს ნებისმიერ თემაზე.'
                    : 'No favorites yet. Click the heart icon on any theme preset or custom theme to pin it here.'}
                </div>
              ) : visiblePresetGroups.length === 0 || (presetCategory !== 'favorites' && visiblePresetGroups.every((g) => g.items.length === 0)) ? (
                <div className="rounded-xl border border-dashed border-[var(--qg-border-strong)] bg-[var(--qg-surface)]/50 px-6 py-10 text-center text-xs text-[var(--qg-text-muted)]">
                  {isKa
                    ? 'ამ ძიებით თემა ვერ მოიძებნა.'
                    : 'No theme presets match your search.'}
                </div>
              ) : (
                <div className="space-y-5">
                  {visiblePresetGroups.map((group) => (
                    <div key={group.id} className="space-y-2.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                        <div>
                          <span className="font-semibold text-[var(--qg-text)]">
                            {isKa ? group.titleKa : group.titleEn}
                          </span>
                          <span className="ml-2 text-[11px] text-[var(--qg-text-muted)]">
                            {isKa ? group.subtitleKa : group.subtitleEn}
                          </span>
                        </div>
                        <span className="text-[11px] text-[var(--qg-text-muted)] tabular-nums">
                          {group.items.length} {isKa ? 'თემა' : 'presets'}
                        </span>
                      </div>

                      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                        {group.items.map((preset) => {
                          const active = draft.presetId === preset.id;
                          const fav = isPresetFavorited(draft.favorites, preset.id);
                          const eff = AMBIENT_EFFECT_OPTIONS.find((o) => o.id === preset.defaultAmbient);
                          const isSeasonNow = seasonalFeaturedIds.includes(preset.id);
                          return (
                            <div
                              key={preset.id}
                              onMouseEnter={() => setHoveredPresetId(preset.id)}
                              onMouseLeave={() => setHoveredPresetId(null)}
                              className={`group relative overflow-hidden rounded-xl border text-left transition-all ${
                                active
                                  ? 'border-[var(--qg-accent)] bg-[var(--qg-elevated)] shadow-[0_0_0_1px_rgba(var(--qg-accent-rgb),0.28)]'
                                  : 'border-[var(--qg-border)] bg-[var(--qg-surface)] hover:border-[var(--qg-border-strong)] hover:bg-[var(--qg-elevated)]'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => handleSelectPreset(preset.id)}
                                className="flex w-full flex-col text-left"
                              >
                                {/* Real Illustrated Theme Environment Preview */}
                                <div className="relative">
                                  <ThemePreviewCard
                                    preset={preset}
                                    lang={lang}
                                    className="h-24"
                                    animated={hoveredPresetId === preset.id || draft.presetId === preset.id}
                                  />
                                  <span
                                    className="pointer-events-none absolute bottom-2 left-2 rounded px-1.5 py-0.5 font-mono text-[8.5px] font-semibold backdrop-blur-[2px]"
                                    style={{
                                      backgroundColor: 'rgba(0,0,0,0.58)',
                                      color: preset.palette.accentSoft,
                                    }}
                                  >
                                    {isKa ? eff?.labelKa : eff?.labelEn}
                                  </span>
                                  {isSeasonNow && !preset.badgeKa && (
                                    <span
                                      className="pointer-events-none absolute left-2 top-2 rounded px-1.5 py-0.5 text-[9px] font-semibold backdrop-blur-[2px]"
                                      style={{
                                        backgroundColor: 'rgba(0,0,0,0.58)',
                                        color: preset.palette.accentSoft,
                                      }}
                                    >
                                      {isKa ? 'სეზონური' : 'Seasonal'}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-start justify-between gap-2 p-3">
                                  <div className="min-w-0 flex-1 pr-6">
                                    <div className="flex items-center gap-1.5">
                                      <span className="truncate text-[12.5px] font-semibold text-[var(--qg-text)]">
                                        {isKa ? preset.nameKa : preset.nameEn}
                                      </span>
                                      {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--qg-accent-soft)]" />}
                                    </div>
                                    <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-[var(--qg-text-muted)]">
                                      {isKa ? preset.descriptionKa : preset.descriptionEn}
                                    </p>
                                  </div>
                                </div>
                              </button>

                              {/* Favorite toggle */}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleToggleFavorite(preset.id);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    handleToggleFavorite(preset.id);
                                  }
                                }}
                                aria-pressed={fav}
                                aria-label={fav ? (isKa ? 'რჩეულიდან ამოშლა' : 'Remove favorite') : (isKa ? 'რჩეულებში დამატება' : 'Add to favorites')}
                                title={fav ? (isKa ? 'რჩეულიდან ამოშლა' : 'Remove from favorites') : (isKa ? 'რჩეულებში დამატება' : 'Pin to favorites')}
                                className={`absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-md border backdrop-blur-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qg-accent)] ${
                                  fav
                                    ? 'border-rose-400/70 bg-rose-500/30 text-rose-200 shadow-sm'
                                    : 'border-white/20 bg-black/55 text-white/80 hover:border-white/45 hover:bg-black/75 hover:text-white'
                                }`}
                              >
                                <Heart className={`h-3.5 w-3.5 ${fav ? 'fill-current' : ''}`} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}

                  {/* Favorited Custom Saved Themes */}
                  {presetCategory === 'favorites' &&
                    favoriteCustomThemes.filter((s) => !normalizedQuery || s.name.toLowerCase().includes(normalizedQuery)).length > 0 && (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                          <span className="font-semibold text-[var(--qg-text)]">
                            {isKa ? 'რჩეული მორგებული თემები' : 'Favorite Custom Themes'}
                          </span>
                          <span className="text-[11px] text-[var(--qg-text-muted)] tabular-nums">
                            {favoriteCustomThemes.filter((s) => !normalizedQuery || s.name.toLowerCase().includes(normalizedQuery)).length}
                          </span>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {favoriteCustomThemes
                            .filter((s) => !normalizedQuery || s.name.toLowerCase().includes(normalizedQuery))
                            .map((item) => {
                              const tok = resolveFullThemeTokens(item.settings);
                              return (
                                <div
                                  key={`fav-custom-${item.id}`}
                                  className="flex items-center justify-between gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] px-3 py-2.5"
                                >
                                  <button
                                    type="button"
                                    onClick={() => handleApplySaved(item)}
                                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                                  >
                                    <div className="flex shrink-0 items-center gap-0.5">
                                      {[tok.palette.canvas, tok.palette.accent, tok.palette.ai].map((c, idx) => (
                                        <span
                                          key={`${item.id}-sw-${idx}`}
                                          className="h-4 w-4 rounded border border-white/15"
                                          style={{ backgroundColor: c }}
                                        />
                                      ))}
                                    </div>
                                    <div className="min-w-0">
                                      <div className="truncate text-xs font-semibold text-[var(--qg-text)]">
                                        {item.name}
                                      </div>
                                      <div className="truncate text-[10px] text-[var(--qg-text-muted)]">
                                        {tok.palette.accent}
                                      </div>
                                    </div>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      handleToggleFavorite(item.id);
                                    }}
                                    aria-pressed={true}
                                    aria-label={isKa ? 'რჩეულიდან ამოშლა' : 'Remove favorite'}
                                    title={isKa ? 'რჩეულიდან ამოშლა' : 'Remove from favorites'}
                                    className="rounded-md p-1.5 text-rose-400 hover:bg-rose-500/15"
                                  >
                                    <Heart className="h-3.5 w-3.5 fill-current" />
                                  </button>
                                </div>
                              );
                            })}
                        </div>
                      </div>
                    )}
                </div>
              )}
            </div>
          )}

          {/* TAB: 18 Editable Colors */}
          {activeTab === 'colors' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <SegmentedControl
                    value={draft.paletteMode}
                    onChange={(mode) => setDraft((prev) => ({ ...prev, paletteMode: mode }))}
                    options={[
                      { id: 'auto', label: isKa ? 'ავტო პალიტრა' : 'Auto Palette' },
                      { id: 'manual', label: isKa ? 'ხელით მართვა' : 'Manual (18)' },
                    ]}
                  />
                  <span className="text-[11px] text-[var(--qg-text-muted)]">
                    {draft.paletteMode === 'auto'
                      ? isKa
                        ? 'აქცენტის შეცვლისას ზედაპირები ავტომატურად იქმნება'
                        : 'Changing accent builds matching atmospheric surfaces'
                      : isKa
                        ? 'თითოეული ტოკენი დამოუკიდებლად იცვლება'
                        : 'Edit every surface, text, accent, and status token'}
                  </span>
                </div>
                <Button variant="subtle" size="xs" leftIcon={<Wand2 className="h-3 w-3" />} onClick={handleGenerateFromBase}>
                  {isKa ? 'პალიტრის გენერაცია' : 'Generate Harmony'}
                </Button>
              </div>

              {hexError && <p className="text-xs text-[var(--qg-error)]">{hexError}</p>}

              <div className="space-y-4">
                {colorGroups.map((group) => {
                  const fields = COLOR_FIELD_META.filter((f) => f.group === group.id);
                  return (
                    <div
                      key={group.id}
                      className="space-y-2.5 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] p-4"
                    >
                      <div className="text-xs font-semibold text-[var(--qg-text)]">
                        {isKa ? group.titleKa : group.titleEn}
                      </div>
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        {fields.map((field) => {
                          const currentVal = resolved.palette[field.key];
                          const inputVal = hexDrafts[field.key] ?? currentVal;
                          const isOverridden = Boolean(draft.customPalette[field.key]);
                          return (
                            <div
                              key={field.key}
                              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]/75 px-2.5 py-2"
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <label className="relative h-7 w-7 shrink-0 cursor-pointer overflow-hidden rounded-md border border-white/15">
                                  <input
                                    type="color"
                                    value={isValidHexColor(currentVal) ? currentVal : '#5C9CFF'}
                                    onChange={(e) => handleColorChange(field.key, e.target.value)}
                                    className="h-10 w-10 -translate-x-1 -translate-y-1 cursor-pointer border-0 bg-transparent p-0"
                                    aria-label={isKa ? field.labelKa : field.labelEn}
                                  />
                                </label>
                                <div className="min-w-0">
                                  <div className="truncate text-[11.5px] font-medium text-[var(--qg-text)]">
                                    {isKa ? field.labelKa : field.labelEn}
                                  </div>
                                  <div className="font-mono text-[10px] text-[var(--qg-text-muted)]">
                                    {field.key}
                                  </div>
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <input
                                  type="text"
                                  value={inputVal}
                                  onChange={(e) => handleColorChange(field.key, e.target.value)}
                                  className="w-[74px] rounded border border-[var(--qg-border)] bg-[var(--qg-input)] px-1.5 py-1 font-mono text-[10.5px] text-[var(--qg-text)] focus:border-[var(--qg-accent)] focus:outline-none"
                                />
                                {isOverridden && (
                                  <button
                                    type="button"
                                    onClick={() => handleResetColorToken(field.key)}
                                    title={isKa ? 'preset-ზე დაბრუნება' : 'Reset token'}
                                    className="rounded p-1 text-[var(--qg-text-muted)] hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)]"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB: Background Styles */}
          {activeTab === 'background' && (
            <div className="space-y-4">
              <div className="grid gap-2.5 sm:grid-cols-2">
                {BACKGROUND_STYLE_OPTIONS.map((opt) => {
                  const active = draft.backgroundStyle === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, backgroundStyle: opt.id }))}
                      className={`rounded-xl border p-3.5 text-left transition-all ${
                        active
                          ? 'border-[var(--qg-accent)] bg-[var(--qg-elevated)] shadow-[0_0_0_1px_rgba(var(--qg-accent-rgb),0.26)]'
                          : 'border-[var(--qg-border)] bg-[var(--qg-surface)] hover:border-[var(--qg-border-strong)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--qg-text)]">
                          {isKa ? opt.labelKa : opt.labelEn}
                        </span>
                        {active && <Check className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />}
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-[var(--qg-text-muted)]">
                        {isKa ? opt.descKa : opt.descEn}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] p-4">
                <div className="text-xs font-semibold text-[var(--qg-text)]">
                  {isKa ? 'ატმოსფერული გრადიენტის ფერები' : 'Atmospheric Gradient Colors'}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {(
                    [
                      { key: 'gradientColorA' as const, labelKa: 'პირველი ნათება', labelEn: 'Primary Tint' },
                      { key: 'gradientColorB' as const, labelKa: 'მეორე ნათება', labelEn: 'Secondary Tint' },
                    ] as const
                  ).map((item) => (
                    <div
                      key={item.key}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]/75 p-2.5"
                    >
                      <div className="flex items-center gap-2.5">
                        <label className="relative h-8 w-8 cursor-pointer overflow-hidden rounded-md border border-white/15">
                          <input
                            type="color"
                            value={draft[item.key]}
                            onChange={(e) =>
                              setDraft((prev) => ({ ...prev, [item.key]: normalizeHex(e.target.value) }))
                            }
                            className="h-12 w-12 -translate-x-2 -translate-y-2 cursor-pointer border-0 bg-transparent p-0"
                          />
                        </label>
                        <div>
                          <div className="text-xs font-medium text-[var(--qg-text)]">
                            {isKa ? item.labelKa : item.labelEn}
                          </div>
                          <div className="font-mono text-[10px] text-[var(--qg-text-muted)]">{draft[item.key]}</div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <SliderRow
                  label={isKa ? 'გრადიენტის ინტენსივობა' : 'Gradient Intensity'}
                  value={draft.advanced.gradientIntensity}
                  min={0}
                  max={1}
                  step={0.05}
                  display={`${Math.round(draft.advanced.gradientIntensity * 100)}%`}
                  onChange={(v) =>
                    setDraft((prev) => ({ ...prev, advanced: { ...prev.advanced, gradientIntensity: v } }))
                  }
                />
              </div>
            </div>
          )}

          {/* TAB: Ambient Effects */}
          {activeTab === 'ambient' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] px-4 py-3">
                <div className="flex items-center gap-3">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--qg-text)]">
                    <input
                      type="checkbox"
                      checked={draft.ambient.enabled}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          ambient: {
                            ...prev.ambient,
                            enabled: e.target.checked,
                            primary: e.target.checked && prev.ambient.primary === 'none' ? 'starfield' : prev.ambient.primary,
                          },
                        }))
                      }
                      className="h-4 w-4 accent-[var(--qg-accent)]"
                    />
                    <span>{isKa ? 'ატმოსფერული ეფექტი ჩართულია' : 'Enable ambient background'}</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--qg-text-secondary)]">
                    <input
                      type="checkbox"
                      checked={draft.ambient.reducedMotion}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          ambient: { ...prev.ambient, reducedMotion: e.target.checked },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                    />
                    <span>{isKa ? 'შემცირებული მოძრაობა' : 'Reduced motion'}</span>
                  </label>
                </div>

                <SegmentedControl
                  value={draft.ambient.intensityPreset}
                  onChange={handleIntensityPreset}
                  options={[
                    { id: 'minimal', label: isKa ? 'მინ.' : 'Minimal' },
                    { id: 'subtle', label: isKa ? 'ნაზი' : 'Subtle' },
                    { id: 'balanced', label: isKa ? 'ბალანსი' : 'Balanced' },
                    { id: 'expressive', label: isKa ? 'გამოხატ.' : 'Expressive' },
                  ]}
                />
              </div>

              <div className="space-y-2.5 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] p-4">
                <div className="text-xs font-semibold text-[var(--qg-text)]">
                  {isKa ? 'მთავარი ეფექტი' : 'Primary Effect'}
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                  {AMBIENT_EFFECT_OPTIONS.map((opt) => {
                    const active = draft.ambient.primary === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handlePrimaryAmbient(opt.id)}
                        className={`rounded-lg border p-2.5 text-left transition-colors ${
                          active
                            ? 'border-[var(--qg-accent)] bg-[var(--qg-accent)]/14 text-[var(--qg-text)]'
                            : 'border-[var(--qg-border)] bg-[var(--qg-canvas)]/70 text-[var(--qg-text-secondary)] hover:border-[var(--qg-border-strong)] hover:text-[var(--qg-text)]'
                        }`}
                      >
                        <div className="text-xs font-semibold">{isKa ? opt.labelKa : opt.labelEn}</div>
                        <div className="mt-0.5 text-[10px] leading-snug text-[var(--qg-text-muted)]">
                          {isKa ? opt.descKa : opt.descEn}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2.5 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--qg-text)]">
                    {isKa ? 'დამატებითი თავსებადი ფენა (მაქს. 2)' : 'Compatible Secondary Layer (max 2)'}
                  </span>
                  <span className="text-[10.5px] text-[var(--qg-text-muted)]">
                    {isKa ? 'მხოლოდ მშვიდი კომბინაციები' : 'Distracting combos filtered'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {compatibleSecondaries.map((secId) => {
                    const opt = AMBIENT_EFFECT_OPTIONS.find((o) => o.id === secId);
                    if (!opt) return null;
                    const active = draft.ambient.secondary === secId;
                    return (
                      <button
                        key={secId}
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            ambient: { ...prev.ambient, secondary: secId },
                          }))
                        }
                        className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-[var(--qg-accent)]/50 bg-[var(--qg-accent)]/15 text-[var(--qg-accent-soft)]'
                            : 'border-[var(--qg-border)] bg-[var(--qg-canvas)]/70 text-[var(--qg-text-secondary)] hover:text-[var(--qg-text)]'
                        }`}
                      >
                        {isKa ? opt.labelKa : opt.labelEn}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] p-4 sm:grid-cols-2">
                <SliderRow
                  label={isKa ? 'ნაწილაკების სიმჭიდროვე' : 'Particle Density'}
                  value={draft.ambient.density}
                  min={0.2}
                  max={2.0}
                  step={0.05}
                  display={`${Math.round(draft.ambient.density * 100)}%`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, ambient: { ...prev.ambient, density: v } }))}
                />
                <SliderRow
                  label={isKa ? 'გამჭვირვალობა' : 'Opacity'}
                  value={draft.ambient.opacity}
                  min={0.1}
                  max={1.0}
                  step={0.05}
                  display={`${Math.round(draft.ambient.opacity * 100)}%`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, ambient: { ...prev.ambient, opacity: v } }))}
                />
                <SliderRow
                  label={isKa ? 'სიჩქარე' : 'Drift Speed'}
                  value={draft.ambient.speed}
                  min={0.2}
                  max={2.0}
                  step={0.05}
                  display={`${draft.ambient.speed.toFixed(2)}×`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, ambient: { ...prev.ambient, speed: v } }))}
                />
                <SliderRow
                  label={isKa ? 'ნაწილაკის ზომა' : 'Particle Size'}
                  value={draft.ambient.size}
                  min={0.5}
                  max={1.8}
                  step={0.05}
                  display={`${draft.ambient.size.toFixed(2)}×`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, ambient: { ...prev.ambient, size: v } }))}
                />
                <SliderRow
                  label={isKa ? 'ნათების ძალა' : 'Glow Intensity'}
                  value={draft.ambient.glow}
                  min={0}
                  max={1.0}
                  step={0.05}
                  display={`${Math.round(draft.ambient.glow * 100)}%`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, ambient: { ...prev.ambient, glow: v } }))}
                />
                <SliderRow
                  label={isKa ? 'ფონის განათება' : 'Background Illumination'}
                  value={draft.ambient.illumination}
                  min={0}
                  max={1.0}
                  step={0.05}
                  display={`${Math.round(draft.ambient.illumination * 100)}%`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, ambient: { ...prev.ambient, illumination: v } }))}
                />
              </div>
            </div>
          )}

          {/* TAB: Advanced Appearance */}
          {activeTab === 'advanced' && (
            <div className="space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--qg-border)] pb-3">
                <div className="flex items-center gap-3">
                  <SegmentedControl
                    value={draft.compactDensity ? 'compact' : 'comfortable'}
                    onChange={(val) => setDraft((prev) => ({ ...prev, compactDensity: val === 'compact' }))}
                    options={[
                      { id: 'comfortable', label: isKa ? 'კომფორტული' : 'Comfortable' },
                      { id: 'compact', label: isKa ? 'კომპაქტური' : 'Compact' },
                    ]}
                  />
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--qg-text-secondary)]">
                    <input
                      type="checkbox"
                      checked={draft.advanced.ornamentsVisible}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          advanced: { ...prev.advanced, ornamentsVisible: e.target.checked },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                    />
                    <span>{isKa ? 'ფონის ნაზი ორნამენტი' : 'Background ornaments'}</span>
                  </label>
                </div>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      advanced: { ...DEFAULT_ADVANCED_SETTINGS },
                      ambient: { ...prev.ambient, ...DEFAULT_AMBIENT_SETTINGS, primary: prev.ambient.primary, enabled: prev.ambient.enabled },
                    }))
                  }
                >
                  {isKa ? 'საწყისი პარამეტრები' : 'Reset metrics'}
                </Button>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <SliderRow
                  label={isKa ? 'კუთხეების მომრგვალება' : 'Corner Radius'}
                  value={draft.advanced.radiusPx}
                  min={4}
                  max={16}
                  step={1}
                  display={`${draft.advanced.radiusPx}px`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, advanced: { ...prev.advanced, radiusPx: v } }))}
                />
                <SliderRow
                  label={isKa ? 'პანელების გამჭვირვალობა' : 'Panel Opacity'}
                  value={draft.advanced.panelOpacity}
                  min={0.72}
                  max={1.0}
                  step={0.02}
                  display={`${Math.round(draft.advanced.panelOpacity * 100)}%`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, advanced: { ...prev.advanced, panelOpacity: v } }))}
                />
                <SliderRow
                  label={isKa ? 'ჩარჩოების ხილვადობა' : 'Border Visibility'}
                  value={draft.advanced.borderVisibility}
                  min={0.3}
                  max={1.5}
                  step={0.05}
                  display={`${Math.round(draft.advanced.borderVisibility * 100)}%`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, advanced: { ...prev.advanced, borderVisibility: v } }))}
                />
                <SliderRow
                  label={isKa ? 'ჩრდილების სიღრმე' : 'Shadow Intensity'}
                  value={draft.advanced.shadowIntensity}
                  min={0}
                  max={1.5}
                  step={0.05}
                  display={`${Math.round(draft.advanced.shadowIntensity * 100)}%`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, advanced: { ...prev.advanced, shadowIntensity: v } }))}
                />
                <SliderRow
                  label={isKa ? 'აქცენტის ნათება' : 'Accent Glow'}
                  value={draft.advanced.glowIntensity}
                  min={0}
                  max={1.5}
                  step={0.05}
                  display={`${Math.round(draft.advanced.glowIntensity * 100)}%`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, advanced: { ...prev.advanced, glowIntensity: v } }))}
                />
                <SliderRow
                  label={isKa ? 'ბარათების გამოკვეთა' : 'Card Separation'}
                  value={draft.advanced.cardSeparation}
                  min={0}
                  max={1.5}
                  step={0.05}
                  display={`${Math.round(draft.advanced.cardSeparation * 100)}%`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, advanced: { ...prev.advanced, cardSeparation: v } }))}
                />
                <SliderRow
                  label={isKa ? 'ინტერფეისის მასშტაბი' : 'Interface Scale'}
                  value={draft.advanced.scalePct}
                  min={90}
                  max={110}
                  step={1}
                  display={`${draft.advanced.scalePct}%`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, advanced: { ...prev.advanced, scalePct: v } }))}
                />
                <SliderRow
                  label={isKa ? 'UI შრიფტის ზომა' : 'UI Font Size'}
                  value={draft.advanced.fontSizePx}
                  min={12}
                  max={15}
                  step={1}
                  display={`${draft.advanced.fontSizePx}px`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, advanced: { ...prev.advanced, fontSizePx: v } }))}
                />
                <SliderRow
                  label={isKa ? 'გადასვლების სიჩქარე' : 'Transition Speed'}
                  value={draft.advanced.transitionSpeed}
                  min={0}
                  max={2.0}
                  step={0.1}
                  display={draft.advanced.transitionSpeed === 0 ? (isKa ? 'მყისიერი' : 'Instant') : `${draft.advanced.transitionSpeed.toFixed(1)}×`}
                  onChange={(v) => setDraft((prev) => ({ ...prev, advanced: { ...prev.advanced, transitionSpeed: v } }))}
                />
              </div>
            </div>
          )}

          {/* TAB: Saved Custom Themes */}
          {activeTab === 'saved' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] p-4">
                <Input
                  value={newThemeName}
                  onChange={(e) => setNewThemeName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveCustomTheme();
                  }}
                  placeholder={isKa ? 'მიმდინარე თემის სახელი…' : 'Name current theme…'}
                  className="min-w-[200px] flex-1"
                />
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Save className="h-3.5 w-3.5" />}
                  onClick={handleSaveCustomTheme}
                  disabled={!newThemeName.trim()}
                >
                  {isKa ? 'შენახვა' : 'Save Theme'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => handleExportTheme(newThemeName.trim() || draft.presetId, draft)}
                >
                  {isKa ? 'JSON ექსპორტი' : 'Export JSON'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Upload className="h-3.5 w-3.5" />}
                  onClick={() => setShowImportBox((v) => !v)}
                >
                  {isKa ? 'იმპორტი' : 'Import'}
                </Button>
              </div>

              {showImportBox && (
                <div className="space-y-2.5 rounded-xl border border-[var(--qg-border-strong)] bg-[var(--qg-surface)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[var(--qg-text)]">
                      {isKa ? 'თემის JSON იმპორტი' : 'Import Theme JSON'}
                    </span>
                    <label className="cursor-pointer rounded-md border border-[var(--qg-border)] bg-[var(--qg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--qg-text-secondary)] hover:text-[var(--qg-text)]">
                      <span>{isKa ? 'ფაილის არჩევა' : 'Choose .json file'}</span>
                      <input
                        type="file"
                        accept=".json,application/json"
                        className="hidden"
                        onChange={(e) => handleImportFile(e.target.files?.[0] ?? null)}
                      />
                    </label>
                  </div>
                  <textarea
                    rows={5}
                    value={importJsonText}
                    onChange={(e) => setImportJsonText(e.target.value)}
                    placeholder='{"format":"qartugame-theme","name":"My Theme","theme":{...}}'
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-input)] p-2.5 font-mono text-[11px] text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:border-[var(--qg-accent)] focus:outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <Button variant="ghost" size="xs" onClick={() => setShowImportBox(false)}>
                      {isKa ? 'გაუქმება' : 'Cancel'}
                    </Button>
                    <Button variant="primary" size="xs" onClick={handleImportTheme} disabled={!importJsonText.trim()}>
                      {isKa ? 'ვალიდაცია და იმპორტი' : 'Validate & Import'}
                    </Button>
                  </div>
                </div>
              )}

              {importFeedback && (
                <p className={`text-xs ${importFeedback.ok ? 'text-[var(--qg-success)]' : 'text-[var(--qg-error)]'}`}>
                  {importFeedback.text}
                </p>
              )}

              {draft.savedThemes.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--qg-border-strong)] bg-[var(--qg-surface)]/50 px-6 py-10 text-center text-xs text-[var(--qg-text-muted)]">
                  {isKa
                    ? 'შენახული თემები ჯერ არ გაქვს. დაარქვი სახელი და შეინახე შენი პალიტრა.'
                    : 'No saved themes yet. Give your current setup a name and save it locally.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {draft.savedThemes.map((item) => {
                    const tok = resolveFullThemeTokens(item.settings);
                    const isEditing = editingId === item.id;
                    return (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)] px-3.5 py-2.5"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <div className="flex shrink-0 items-center gap-1">
                            {[tok.palette.canvas, tok.palette.surface, tok.palette.accent, tok.palette.ai].map(
                              (c, i) => (
                                <span
                                  key={`${item.id}-${i}`}
                                  className="h-4.5 w-4.5 rounded border border-white/15"
                                  style={{ backgroundColor: c }}
                                />
                              ),
                            )}
                          </div>
                          {isEditing ? (
                            <div className="flex items-center gap-1.5">
                              <Input
                                value={editingName}
                                onChange={(e) => setEditingName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleRenameSaved(item.id);
                                  if (e.key === 'Escape') setEditingId(null);
                                }}
                                className="h-7 w-44"
                              />
                              <Button variant="primary" size="xs" onClick={() => handleRenameSaved(item.id)}>
                                {isKa ? 'OK' : 'Save'}
                              </Button>
                            </div>
                          ) : (
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-[var(--qg-text)]">
                                {item.name}
                              </div>
                              <div className="text-[10px] text-[var(--qg-text-muted)]">
                                {tok.ambient.enabled ? tok.ambient.primary : 'static'} · {tok.palette.accent}
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <Button variant="subtle" size="xs" onClick={() => handleApplySaved(item)}>
                            {isKa ? 'ჩართვა' : 'Apply'}
                          </Button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleToggleFavorite(item.id);
                            }}
                            aria-pressed={isPresetFavorited(draft.favorites, item.id)}
                            aria-label={
                              isPresetFavorited(draft.favorites, item.id)
                                ? isKa ? 'რჩეულიდან ამოშლა' : 'Remove favorite'
                                : isKa ? 'რჩეულებში დამატება' : 'Add to favorites'
                            }
                            title={
                              isPresetFavorited(draft.favorites, item.id)
                                ? isKa ? 'რჩეულიდან ამოშლა' : 'Remove from favorites'
                                : isKa ? 'რჩეულებში დამატება' : 'Pin to favorites'
                            }
                            className={`rounded-md p-1.5 transition-colors ${
                              isPresetFavorited(draft.favorites, item.id)
                                ? 'text-rose-400 hover:bg-rose-500/15'
                                : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)]'
                            }`}
                          >
                            <Heart className={`h-3.5 w-3.5 ${isPresetFavorited(draft.favorites, item.id) ? 'fill-current' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(item.id);
                              setEditingName(item.name);
                            }}
                            title={isKa ? 'სახელის შეცვლა' : 'Rename'}
                            className="rounded-md p-1.5 text-[var(--qg-text-muted)] hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDuplicateSaved(item)}
                            title={isKa ? 'დუბლირება' : 'Duplicate'}
                            className="rounded-md p-1.5 text-[var(--qg-text-muted)] hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)]"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportTheme(item.name, { ...item.settings })}
                            title={isKa ? 'JSON ექსპორტი' : 'Export JSON'}
                            className="rounded-md p-1.5 text-[var(--qg-text-muted)] hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)]"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSaved(item.id)}
                            title={isKa ? 'წაშლა' : 'Delete'}
                            className="rounded-md p-1.5 text-[var(--qg-text-muted)] hover:bg-[var(--qg-error)]/15 hover:text-[var(--qg-error)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Sticky Live Miniature Workstation Preview */}
        <div className="space-y-2.5 xl:sticky xl:top-6 xl:self-start">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--qg-text-secondary)]">
              {isKa ? 'ცოცხალი წინასწარი ნახვა' : 'Live Miniature Preview'}
            </span>
            <span className="font-mono text-[10.5px] text-[var(--qg-text-muted)]">
              {resolved.ambient.enabled ? resolved.ambient.primary : 'static'}
              {resolved.ambient.secondary !== 'none' ? ` + ${resolved.ambient.secondary}` : ''}
            </span>
          </div>

          <div
            style={previewCssVars as React.CSSProperties}
            className="relative overflow-hidden rounded-xl border border-[var(--qg-border-strong)] bg-[var(--qg-canvas)] shadow-[var(--qg-shadow-elevated)]"
          >
            {/* Live Illustrated Environment + Ambient Engine inside miniature preview */}
            <ThemeEnvironment theme={effectivePreviewTheme} variant="preview" />

            <div className="relative z-10 grid min-h-[340px] grid-cols-[128px_1fr]">
              {/* Mini Sidebar */}
              <div className="qg-rail-surface flex flex-col justify-between border-r border-[var(--qg-border)] p-3">
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <QartuLogo size={20} />
                    <span className="text-[11px] font-bold text-[var(--qg-text)]">QartuGame</span>
                  </div>
                  <div className="space-y-1 text-[10.5px]">
                    <div className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[var(--qg-text-secondary)]">
                      <Home className="h-3 w-3 shrink-0" />
                      <span className="truncate">{isKa ? 'მთავარი' : 'Home'}</span>
                    </div>
                    <div className="qg-nav-active flex items-center gap-1.5 rounded-md px-2 py-1 font-medium">
                      <Languages className="h-3 w-3 shrink-0 text-[var(--qg-accent-soft)]" />
                      <span className="truncate">{isKa ? 'სამუშაო' : 'Workspace'}</span>
                    </div>
                    <div className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[var(--qg-text-secondary)]">
                      <Database className="h-3 w-3 shrink-0" />
                      <span className="truncate">{isKa ? 'მეხსიერ.' : 'Memory'}</span>
                    </div>
                  </div>
                </div>

                <div className="rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)]/80 p-2 text-[9.5px]">
                  <div className="flex items-center justify-between text-[var(--qg-text-muted)]">
                    <span>{isKa ? 'პროგრესი' : 'Progress'}</span>
                    <span className="font-mono font-semibold text-[var(--qg-accent-soft)]">74%</span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--qg-input)]">
                    <div className="qg-progress-bar h-full w-3/4 rounded-full" />
                  </div>
                </div>
              </div>

              {/* Mini Main Panel */}
              <div className="flex flex-col gap-3 p-3.5">
                {/* Mini Toolbar */}
                <div className="flex items-center justify-between gap-2 border-b border-[var(--qg-border)] pb-2.5">
                  <div className="h-6 flex-1 rounded-md border border-[var(--qg-border)] bg-[var(--qg-input)]/90 px-2 text-[10px] leading-6 text-[var(--qg-text-muted)]">
                    {isKa ? 'ძებნა…' : 'Search lines…'}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="qg-btn-ghost rounded-md px-2 py-1 text-[9.5px] font-medium">
                      {isKa ? 'ფოკუსი' : 'Focus'}
                    </span>
                    <span className="qg-btn-primary inline-flex items-center gap-1 rounded-md px-2 py-1 text-[9.5px]">
                      <Sparkles className="h-2.5 w-2.5" />
                      <span>AI</span>
                    </span>
                  </div>
                </div>

                {/* Mini Translation Card (Original + Georgian) */}
                <div className="qg-card overflow-hidden">
                  <div className="flex items-center justify-between border-b border-[var(--qg-border)] px-3 py-1.5 text-[10px]">
                    <span className="font-mono text-[var(--qg-text-muted)]">#142 · DIALOGUE</span>
                    <span className="font-medium text-[var(--qg-success)]">
                      {isKa ? 'დამტკიცებული' : 'Approved'}
                    </span>
                  </div>
                  <div className="grid divide-y divide-[var(--qg-border)] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                    <div className="p-2.5">
                      <div className="text-[9px] font-semibold tracking-wider text-[var(--qg-text-muted)]">
                        ENGLISH
                      </div>
                      <p className="mt-1 text-[10.5px] leading-relaxed text-[var(--qg-text-secondary)]">
                        Stars shimmer quietly above the northern pass.
                      </p>
                    </div>
                    <div className="bg-[var(--qg-elevated)]/65 p-2.5">
                      <div className="text-[9px] font-semibold tracking-wider text-[var(--qg-accent-soft)]">
                        GEORGIAN
                      </div>
                      <p className="mt-1 text-[10.5px] leading-relaxed text-[var(--qg-text)]">
                        ვარსკვლავები მშვიდად ციმციმებენ ჩრდილოეთის უღელტეხილზე.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Mini AI Highlight & Semantic Row */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="qg-ai-highlight rounded-lg border px-2.5 py-2 text-[10px]">
                    <div className="font-semibold">AI Suggestion</div>
                    <div className="mt-0.5 truncate opacity-85">TM 96% · {isKa ? 'ბუნებრივი ტონი' : 'Natural tone'}</div>
                  </div>
                  <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)]/88 px-2.5 py-2 text-[10px]">
                    <div className="flex items-center justify-between text-[var(--qg-text-muted)]">
                      <span>{isKa ? 'სტატუსი' : 'Health'}</span>
                      <span className="text-[var(--qg-warning)]">1 {isKa ? 'გაფრთხ.' : 'warn'}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[9.5px] text-[var(--qg-text-secondary)]">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: resolved.palette.success }} />
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: resolved.palette.warning }} />
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: resolved.palette.error }} />
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: resolved.palette.ai }} />
                    </div>
                  </div>
                </div>

                {/* Palette Strip */}
                <div className="mt-auto flex items-center justify-between gap-2 pt-1 text-[10px] text-[var(--qg-text-muted)]">
                  <span>{isKa ? 'ზედაპირი · ტექსტი · აქცენტი' : 'Canvas · Text · Accent'}</span>
                  <div className="flex items-center gap-1">
                    {[
                      resolved.palette.canvas,
                      resolved.palette.rail,
                      resolved.palette.surface,
                      resolved.palette.elevated,
                      resolved.palette.text,
                      resolved.palette.accent,
                    ].map((c, idx) => (
                      <span
                        key={`strip-${idx}`}
                        className="h-3.5 w-3.5 rounded-sm border border-white/15"
                        style={{ backgroundColor: c }}
                        title={c}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <p className="text-[11px] leading-relaxed text-[var(--qg-text-muted)]">
            {isKa
              ? 'ცვლილებები მყისიერად ჩანს მთელ აპლიკაციაში. დააჭირე „გამოყენება“, რომ პარამეტრები შეინახოს.'
              : 'Edits preview live across the entire app. Click Apply Theme to save permanently.'}
          </p>
        </div>
      </div>
    </div>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (next: number) => void;
}) {
  return (
    <label className="block space-y-1.5">
      <div className="flex items-center justify-between text-[11.5px]">
        <span className="text-[var(--qg-text-secondary)]">{label}</span>
        <span className="font-mono text-[11px] tabular-nums text-[var(--qg-text)]">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer accent-[var(--qg-accent)]"
      />
    </label>
  );
}
