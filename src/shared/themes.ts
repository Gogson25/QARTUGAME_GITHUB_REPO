import type { ThemePresetId, ThemeSettings } from './types.js';

export interface ThemePalette {
  id: Exclude<ThemePresetId, 'custom'>;
  nameKa: string;
  nameEn: string;
  descriptionKa: string;
  descriptionEn: string;
  accent: string;
  accentHover: string;
  accentSoft: string;
  accentDim: string;
  accentContrast: string;
}

export interface ResolvedThemeTokens {
  accent: string;
  accentHover: string;
  accentSoft: string;
  accentDim: string;
  accentRgb: string;
  accentContrast: string;
}

export const DEFAULT_THEME_SETTINGS: ThemeSettings = {
  presetId: 'royal_violet',
  customHex: '#A86BD0',
  compactDensity: false,
};

export const THEME_PRESETS: ThemePalette[] = [
  {
    id: 'royal_violet',
    nameKa: 'სამეფო იისფერი',
    nameEn: 'Royal Violet',
    descriptionKa: 'ძირითადი იისფერ-ლავანდის თემა მთის პეიზაჟით',
    descriptionEn: 'Default purple and lavender identity paired with dusk mountains',
    accent: '#A86BD0',
    accentHover: '#BD83E0',
    accentSoft: '#C7A5DD',
    accentDim: '#7C48A3',
    accentContrast: '#130D1B',
  },
  {
    id: 'crimson',
    nameKa: 'ბორდო',
    nameEn: 'Crimson',
    descriptionKa: 'დახვეწილი წითელი და მუქი ღვინისფერი აქცენტები',
    descriptionEn: 'Sophisticated muted crimson and burgundy accents',
    accent: '#C85C6E',
    accentHover: '#D87485',
    accentSoft: '#E3A3AE',
    accentDim: '#933A49',
    accentContrast: '#190B0E',
  },
  {
    id: 'emerald',
    nameKa: 'ზურმუხტი',
    nameEn: 'Emerald',
    descriptionKa: 'მშვიდი ზურმუხტისფერი და სალბისფერი ტონები',
    descriptionEn: 'Refined emerald and sage green accents',
    accent: '#5EB388',
    accentHover: '#77C59E',
    accentSoft: '#A3D8BD',
    accentDim: '#3F8360',
    accentContrast: '#0A1610',
  },
  {
    id: 'rose',
    nameKa: 'ვარდისფერი',
    nameEn: 'Rose',
    descriptionKa: 'ნაცრისფერ-ვარდისფერი და ნაზი მავის აქცენტები',
    descriptionEn: 'Dusty rose and muted mauve accents',
    accent: '#C77A9D',
    accentHover: '#D691B1',
    accentSoft: '#E2B4CA',
    accentDim: '#914F6E',
    accentContrast: '#190C12',
  },
  {
    id: 'amber',
    nameKa: 'ქარვა',
    nameEn: 'Amber',
    descriptionKa: 'თბილი ოქროსფერი და მიწისფერი აქცენტები',
    descriptionEn: 'Warm golden amber and earthy highlights',
    accent: '#D19D54',
    accentHover: '#DFB06E',
    accentSoft: '#E9CA9E',
    accentDim: '#9A6F32',
    accentContrast: '#1A1206',
  },
  {
    id: 'arctic',
    nameKa: 'არქტიკული',
    nameEn: 'Arctic',
    descriptionKa: 'გრილი ტალღისფერი და მშვიდი ფიქალის ტონები',
    descriptionEn: 'Muted teal and cool slate accents',
    accent: '#5FA3A8',
    accentHover: '#79B6BA',
    accentSoft: '#A7D0D3',
    accentDim: '#3E757A',
    accentContrast: '#091516',
  },
];

export function isValidHexColor(hex: string): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test(hex.trim());
}

export function normalizeHex(hex: string): string {
  const clean = hex.trim();
  if (/^#[0-9A-Fa-f]{6}$/.test(clean)) return clean.toUpperCase();
  if (/^[0-9A-Fa-f]{6}$/.test(clean)) return `#${clean.toUpperCase()}`;
  return '#A86BD0';
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const norm = normalizeHex(hex).slice(1);
  return {
    r: parseInt(norm.slice(0, 2), 16),
    g: parseInt(norm.slice(2, 4), 16),
    b: parseInt(norm.slice(4, 6), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

function mixHex(a: string, b: string, weightB: number): string {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const wa = 1 - weightB;
  return rgbToHex(ca.r * wa + cb.r * weightB, ca.g * wa + cb.g * weightB, ca.b * wa + cb.b * weightB);
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/**
 * Generates balanced hover, soft, dim, and high-contrast foreground tokens from any custom HEX accent.
 */
export function generateThemeFromCustomHex(rawHex: string): ResolvedThemeTokens {
  const base = normalizeHex(rawHex);
  const { r, g, b } = hexToRgb(base);
  const accentHover = mixHex(base, '#FFFFFF', 0.16);
  const accentSoft = mixHex(base, '#F2EFF7', 0.36);
  const accentDim = mixHex(base, '#101119', 0.34);
  const lum = relativeLuminance(base);
  const accentContrast = lum > 0.36 ? '#12101A' : '#F6F3FA';
  return {
    accent: base,
    accentHover,
    accentSoft,
    accentDim,
    accentRgb: `${r}, ${g}, ${b}`,
    accentContrast,
  };
}

export function resolveThemeTokens(settings?: Partial<ThemeSettings>): ResolvedThemeTokens {
  const presetId = settings?.presetId ?? DEFAULT_THEME_SETTINGS.presetId;
  if (presetId === 'custom' && settings?.customHex && isValidHexColor(settings.customHex)) {
    return generateThemeFromCustomHex(settings.customHex);
  }
  const preset = THEME_PRESETS.find((p) => p.id === presetId) ?? THEME_PRESETS[0];
  const { r, g, b } = hexToRgb(preset.accent);
  return {
    accent: preset.accent,
    accentHover: preset.accentHover,
    accentSoft: preset.accentSoft,
    accentDim: preset.accentDim,
    accentRgb: `${r}, ${g}, ${b}`,
    accentContrast: preset.accentContrast,
  };
}

export function applyThemeToDocument(settings?: Partial<ThemeSettings>): void {
  if (typeof document === 'undefined') return;
  const tokens = resolveThemeTokens(settings);
  const root = document.documentElement;
  root.style.setProperty('--qg-accent', tokens.accent);
  root.style.setProperty('--qg-accent-hover', tokens.accentHover);
  root.style.setProperty('--qg-accent-soft', tokens.accentSoft);
  root.style.setProperty('--qg-accent-dim', tokens.accentDim);
  root.style.setProperty('--qg-accent-rgb', tokens.accentRgb);
  root.style.setProperty('--qg-accent-contrast', tokens.accentContrast);
  root.dataset.qgTheme = settings?.presetId ?? DEFAULT_THEME_SETTINGS.presetId;
  root.dataset.qgDensity = settings?.compactDensity ? 'compact' : 'comfortable';
}
