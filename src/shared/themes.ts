import type {
  AmbientEffectId,
  AmbientIntensityPreset,
  SavedCustomTheme,
  ThemeAdvancedSettings,
  ThemeAmbientSettings,
  ThemeBackgroundStyle,
  ThemeColorPalette,
  ThemePresetId,
  ThemeSettings,
  ThemeSnapshot,
} from './types.js';

export const THEME_SCHEMA_VERSION = 2;

export interface ThemePalettePreset {
  id: Exclude<ThemePresetId, 'custom'>;
  category: 'atmospheric' | 'classic';
  nameKa: string;
  nameEn: string;
  descriptionKa: string;
  descriptionEn: string;
  palette: ThemeColorPalette;
  accentDim: string;
  accentContrast: string;
  backgroundStyle: ThemeBackgroundStyle;
  gradientColorA: string;
  gradientColorB: string;
  defaultAmbient: AmbientEffectId;
  defaultSecondaryAmbient: AmbientEffectId;
  ambientTint: string;
}

/** Backwards-compatible alias kept for any legacy imports */
export type ThemePalette = ThemePalettePreset & {
  accent: string;
  accentHover: string;
  accentSoft: string;
};

export interface ResolvedThemeTokens {
  presetId: ThemePresetId;
  palette: ThemeColorPalette;
  accent: string;
  accentHover: string;
  accentSoft: string;
  accentDim: string;
  accentRgb: string;
  accentContrast: string;
  backgroundStyle: ThemeBackgroundStyle;
  gradientColorA: string;
  gradientColorB: string;
  ambientTint: string;
  ambient: ThemeAmbientSettings;
  advanced: ThemeAdvancedSettings;
  compactDensity: boolean;
}

export interface NormalizedThemeSettings extends ThemeSettings {
  schemaVersion: number;
  presetId: ThemePresetId;
  customHex: string;
  compactDensity: boolean;
  paletteMode: 'auto' | 'manual';
  customPalette: Partial<ThemeColorPalette>;
  backgroundStyle: ThemeBackgroundStyle;
  gradientColorA: string;
  gradientColorB: string;
  ambient: ThemeAmbientSettings;
  advanced: ThemeAdvancedSettings;
  savedThemes: SavedCustomTheme[];
}

export interface ContrastIssue {
  key: keyof ThemeColorPalette;
  against: keyof ThemeColorPalette;
  ratio: number;
  minRequired: number;
  labelKa: string;
  labelEn: string;
}

export const COLOR_FIELD_META: Array<{
  key: keyof ThemeColorPalette;
  group: 'surfaces' | 'text' | 'accents' | 'semantic';
  labelKa: string;
  labelEn: string;
}> = [
  { key: 'canvas', group: 'surfaces', labelKa: 'მთავარი ფონი', labelEn: 'App Background' },
  { key: 'rail', group: 'surfaces', labelKa: 'გვერდითი პანელი', labelEn: 'Sidebar Rail' },
  { key: 'workspace', group: 'surfaces', labelKa: 'სამუშაო არე', labelEn: 'Workspace Area' },
  { key: 'surface', group: 'surfaces', labelKa: 'ბარათი / პანელი', labelEn: 'Card / Panel' },
  { key: 'elevated', group: 'surfaces', labelKa: 'ამოწეული პანელი', labelEn: 'Elevated Panel' },
  { key: 'input', group: 'surfaces', labelKa: 'შესაყვანი ველი', labelEn: 'Input Surface' },
  { key: 'hover', group: 'surfaces', labelKa: 'გადატარების ფონი', labelEn: 'Hover State' },
  { key: 'border', group: 'surfaces', labelKa: 'ჩარჩოები', labelEn: 'Borders' },
  { key: 'text', group: 'text', labelKa: 'მთავარი ტექსტი', labelEn: 'Primary Text' },
  { key: 'textSecondary', group: 'text', labelKa: 'მეორადი ტექსტი', labelEn: 'Secondary Text' },
  { key: 'textMuted', group: 'text', labelKa: 'ჩახშული ტექსტი', labelEn: 'Muted Text' },
  { key: 'accent', group: 'accents', labelKa: 'მთავარი აქცენტი', labelEn: 'Primary Accent' },
  { key: 'accentHover', group: 'accents', labelKa: 'აქცენტი (Hover)', labelEn: 'Accent Hover' },
  { key: 'accentSoft', group: 'accents', labelKa: 'ნაზი აქცენტი', labelEn: 'Accent Soft' },
  { key: 'success', group: 'semantic', labelKa: 'წარმატება', labelEn: 'Success' },
  { key: 'warning', group: 'semantic', labelKa: 'გაფრთხილება', labelEn: 'Warning' },
  { key: 'error', group: 'semantic', labelKa: 'შეცდომა', labelEn: 'Error' },
  { key: 'ai', group: 'semantic', labelKa: 'AI გამოკვეთა', labelEn: 'AI Highlight' },
];

export const AMBIENT_INTENSITY_PRESETS: Record<
  AmbientIntensityPreset,
  Pick<ThemeAmbientSettings, 'density' | 'opacity' | 'speed' | 'size' | 'glow' | 'illumination'>
> = {
  minimal: { density: 0.55, opacity: 0.48, speed: 0.55, size: 0.9, glow: 0.2, illumination: 0.22 },
  subtle: { density: 0.9, opacity: 0.72, speed: 0.85, size: 1.0, glow: 0.36, illumination: 0.4 },
  balanced: { density: 1.2, opacity: 0.86, speed: 1.1, size: 1.08, glow: 0.5, illumination: 0.55 },
  expressive: { density: 1.55, opacity: 0.98, speed: 1.35, size: 1.2, glow: 0.68, illumination: 0.72 },
};

export const DEFAULT_AMBIENT_SETTINGS: ThemeAmbientSettings = {
  enabled: true,
  primary: 'starfield',
  secondary: 'none',
  intensityPreset: 'subtle',
  ...AMBIENT_INTENSITY_PRESETS.subtle,
  reducedMotion: false,
};

export const DEFAULT_ADVANCED_SETTINGS: ThemeAdvancedSettings = {
  radiusPx: 10,
  panelOpacity: 0.9,
  borderVisibility: 1.0,
  shadowIntensity: 0.85,
  glowIntensity: 0.42,
  gradientIntensity: 0.52,
  scalePct: 100,
  fontSizePx: 13,
  transitionSpeed: 1.0,
  ornamentsVisible: true,
  cardSeparation: 1.0,
};

export const BACKGROUND_STYLE_OPTIONS: Array<{
  id: ThemeBackgroundStyle;
  labelKa: string;
  labelEn: string;
  descKa: string;
  descEn: string;
}> = [
  { id: 'starfield', labelKa: 'ვარსკვლავიანი სივრცე', labelEn: 'Deep Starfield', descKa: 'ღრმა ღამის გრადიენტი და ნაზი ვარსკვლავები', descEn: 'Midnight tonal gradient built for gentle starlight' },
  { id: 'radial_ambient', labelKa: 'რადიალური ნათება', labelEn: 'Radial Ambient', descKa: 'რბილი სინათლის კონტურები კუთხეებიდან', descEn: 'Soft corner illumination fading into dark tones' },
  { id: 'layered_gradient', labelKa: 'ფენიანი გრადიენტი', labelEn: 'Layered Gradient', descKa: 'მრავალფენოვანი ატმოსფერული სიღრმე', descEn: 'Multi-stop atmospheric depth across workspace' },
  { id: 'aurora', labelKa: 'პოლარული შუქი', labelEn: 'Aurora Veil', descKa: 'მშვიდი ირიზებული ფერების ნაკადი', descEn: 'Calm translucent ribbons of drifting color' },
  { id: 'soft_gradient', labelKa: 'რბილი გრადიენტი', labelEn: 'Soft Gradient', descKa: 'დახვეწილი დიაგონალური გადასვლა', descEn: 'Restrained diagonal surface transition' },
  { id: 'custom_atmosphere', labelKa: 'მორგებული ატმოსფერო', labelEn: 'Custom Atmosphere', descKa: 'შენი არჩეული ორი ფერის ნაზავი', descEn: 'Blend your own dual atmospheric tints' },
  { id: 'solid', labelKa: 'მთლიანი ფერი', labelEn: 'Solid Surface', descKa: 'სუფთა მინიმალისტური ერთგვაროვანი ფონი', descEn: 'Clean uniform studio backdrop' },
];

export const AMBIENT_EFFECT_OPTIONS: Array<{
  id: AmbientEffectId;
  labelKa: string;
  labelEn: string;
  descKa: string;
  descEn: string;
  kind: 'none' | 'sky' | 'particle' | 'weather' | 'wash';
}> = [
  { id: 'starfield', labelKa: 'ვარსკვლავები', labelEn: 'Starfield', descKa: 'ნელი, ნაზი ვარსკვლავების ციმციმი სიღრმით', descEn: 'Calm depth-layered stars drifting slowly with gentle twinkle', kind: 'sky' },
  { id: 'static_constellations', labelKa: 'თანავარსკვლავედები', labelEn: 'Constellations', descKa: 'მშვიდი ხაზებით შეერთებული ვარსკვლავები', descEn: 'Subtle geometric star clusters with ultra-slow shimmer', kind: 'sky' },
  { id: 'aurora', labelKa: 'ავრორა', labelEn: 'Aurora', descKa: 'ნელა მოძრავი ჩრდილოეთის ციალი', descEn: 'Slow breathing luminous bands along the horizon', kind: 'wash' },
  { id: 'floating_dust', labelKa: 'მოტივტივე მტვერი', labelEn: 'Floating Dust', descKa: 'თბილი მიკროსკოპული ნაწილაკები შუქში', descEn: 'Soft micro-motes drifting lazily through ambient light', kind: 'particle' },
  { id: 'fireflies', labelKa: 'ციცინათელები', labelEn: 'Fireflies', descKa: 'იშვიათი თბილი მანათობელი წერტილები', descEn: 'Sparse warm glows gently wandering in the dark', kind: 'particle' },
  { id: 'snowfall', labelKa: 'თოვა', labelEn: 'Snowfall', descKa: 'მსუბუქი და მშვიდი ფიფქების ცვენა', descEn: 'Quiet soft snowflakes falling in depth layers', kind: 'weather' },
  { id: 'gentle_rain', labelKa: 'ნაზი წვიმა', labelEn: 'Gentle Rain', descKa: 'დახრილი თხელი წვიმის შტრიხები', descEn: 'Fine diagonal rain streaks with minimal distraction', kind: 'weather' },
  { id: 'falling_leaves', labelKa: 'შემოდგომის ფოთლები', labelEn: 'Falling Leaves', descKa: 'ნელა მოფარფატე თბილი ფოთლები', descEn: 'Soft warm silhouettes drifting diagonally down', kind: 'weather' },
  { id: 'none', labelKa: 'გამორთული', labelEn: 'None', descKa: 'ეფექტების გარეშე', descEn: 'Pure static backdrop without ambient motion', kind: 'none' },
];

/** Maximum 2 compatible ambient layers so the workstation stays calm and legible. */
const COMPATIBLE_SECONDARIES: Record<AmbientEffectId, AmbientEffectId[]> = {
  none: ['none'],
  starfield: ['none', 'aurora', 'floating_dust', 'static_constellations'],
  static_constellations: ['none', 'aurora', 'floating_dust'],
  aurora: ['none', 'starfield', 'floating_dust', 'fireflies', 'snowfall'],
  floating_dust: ['none', 'starfield', 'aurora', 'static_constellations'],
  fireflies: ['none', 'aurora', 'floating_dust'],
  snowfall: ['none', 'aurora'],
  gentle_rain: ['none', 'aurora'],
  falling_leaves: ['none', 'floating_dust'],
};

export function getCompatibleSecondaryEffects(primary: AmbientEffectId): AmbientEffectId[] {
  return COMPATIBLE_SECONDARIES[primary] ?? ['none'];
}

export function isCompatibleAmbientPair(primary: AmbientEffectId, secondary: AmbientEffectId): boolean {
  if (secondary === 'none' || primary === 'none') return true;
  if (primary === secondary) return false;
  return (COMPATIBLE_SECONDARIES[primary] ?? []).includes(secondary);
}

function makePreset(preset: ThemePalettePreset): ThemePalette {
  return {
    ...preset,
    accent: preset.palette.accent,
    accentHover: preset.palette.accentHover,
    accentSoft: preset.palette.accentSoft,
  };
}

export const THEME_PRESETS: ThemePalette[] = [
  // ——— Atmospheric Collection ———
  makePreset({
    id: 'midnight_space',
    category: 'atmospheric',
    nameKa: 'შუაღამის სივრცე',
    nameEn: 'Midnight Space',
    descriptionKa: 'ღრმა ინდიგო და შუაღამის ლურჯი სივრცე ნაზი ვარსკვლავებით',
    descriptionEn: 'Deep midnight navy and indigo slate illuminated by delicate starlight',
    palette: {
      canvas: '#0D121D',
      rail: '#090D16',
      workspace: '#101624',
      surface: '#141C2D',
      elevated: '#1B253A',
      input: '#0B101A',
      hover: '#222F48',
      border: '#26324A',
      text: '#EAF0FB',
      textSecondary: '#A3B1CA',
      textMuted: '#6D7D99',
      accent: '#5C9CFF',
      accentHover: '#77AEFF',
      accentSoft: '#9CC4FF',
      success: '#2CC48E',
      warning: '#E5B05A',
      error: '#E86E7C',
      ai: '#9B87F5',
    },
    accentDim: '#3466BA',
    accentContrast: '#071121',
    backgroundStyle: 'starfield',
    gradientColorA: '#172342',
    gradientColorB: '#1E1635',
    defaultAmbient: 'starfield',
    defaultSecondaryAmbient: 'aurora',
    ambientTint: '#7AAEFF',
  }),
  makePreset({
    id: 'emerald_nebula',
    category: 'atmospheric',
    nameKa: 'ზურმუხტის ნისლეული',
    nameEn: 'Emerald Nebula',
    descriptionKa: 'ღრმა ზღვისფერ-გრაფიტის ფონი და ნათელი ზურმუხტისფერი სიღრმე',
    descriptionEn: 'Deep pine-charcoal depth paired with crisp emerald luminescence',
    palette: {
      canvas: '#0D1517',
      rail: '#091012',
      workspace: '#101A1D',
      surface: '#142024',
      elevated: '#1A2A2F',
      input: '#0B1315',
      hover: '#21353B',
      border: '#263C42',
      text: '#E9F4F1',
      textSecondary: '#9CB4AF',
      textMuted: '#69837D',
      accent: '#23C48A',
      accentHover: '#3AD49C',
      accentSoft: '#7BE0BA',
      success: '#23C48A',
      warning: '#E2AF58',
      error: '#E36B78',
      ai: '#4FC3D9',
    },
    accentDim: '#16875E',
    accentContrast: '#061A12',
    backgroundStyle: 'starfield',
    gradientColorA: '#12312E',
    gradientColorB: '#142130',
    defaultAmbient: 'starfield',
    defaultSecondaryAmbient: 'floating_dust',
    ambientTint: '#5CD9B4',
  }),
  makePreset({
    id: 'violet_galaxy',
    category: 'atmospheric',
    nameKa: 'იისფერი გალაქტიკა',
    nameEn: 'Violet Galaxy',
    descriptionKa: 'მდუმარე ობსიდიან-იისფერი სივრცე ლავანდის აქცენტებით',
    descriptionEn: 'Muted cosmic plum and twilight indigo with refined violet accents',
    palette: {
      canvas: '#120F1C',
      rail: '#0D0B15',
      workspace: '#161223',
      surface: '#1B162B',
      elevated: '#241D38',
      input: '#0F0C18',
      hover: '#2E2546',
      border: '#342A4F',
      text: '#F0ECF8',
      textSecondary: '#AEA4C7',
      textMuted: '#7B7096',
      accent: '#A47AE8',
      accentHover: '#B895F0',
      accentSoft: '#D1BAFA',
      success: '#38C08E',
      warning: '#E4AE5E',
      error: '#E56D80',
      ai: '#6FD1E6',
    },
    accentDim: '#7348B5',
    accentContrast: '#130A21',
    backgroundStyle: 'starfield',
    gradientColorA: '#281B45',
    gradientColorB: '#18203D',
    defaultAmbient: 'starfield',
    defaultSecondaryAmbient: 'aurora',
    ambientTint: '#B79BFF',
  }),
  makePreset({
    id: 'arctic_night',
    category: 'atmospheric',
    nameKa: 'არქტიკული ღამე',
    nameEn: 'Arctic Night',
    descriptionKa: 'სუსხიანი ფიქალის ტონები და მშვიდი ცისფერ-ციანის ციალი',
    descriptionEn: 'Crisp polar slate tones with calm glacier-cyan highlights',
    palette: {
      canvas: '#0D1419',
      rail: '#090F13',
      workspace: '#10181F',
      surface: '#141F28',
      elevated: '#1B2934',
      input: '#0B1217',
      hover: '#233442',
      border: '#283B4A',
      text: '#EAF2F6',
      textSecondary: '#9FB3BF',
      textMuted: '#6C818F',
      accent: '#54B7C7',
      accentHover: '#6FC8D6',
      accentSoft: '#A2DCE6',
      success: '#37C293',
      warning: '#E2AF5B',
      error: '#E36C7B',
      ai: '#8FA7F5',
    },
    accentDim: '#348391',
    accentContrast: '#07171B',
    backgroundStyle: 'aurora',
    gradientColorA: '#132B3A',
    gradientColorB: '#152336',
    defaultAmbient: 'aurora',
    defaultSecondaryAmbient: 'snowfall',
    ambientTint: '#7DD4E3',
  }),
  makePreset({
    id: 'rose_dusk',
    category: 'atmospheric',
    nameKa: 'ვარდისფერი ბინდი',
    nameEn: 'Rose Dusk',
    descriptionKa: 'დაისიანი ქლიავისფერ-ნაცრისფერი პალიტრა თბილი მავით',
    descriptionEn: 'Twilight charcoal-plum balanced with soft dusky rose tones',
    palette: {
      canvas: '#161117',
      rail: '#100C11',
      workspace: '#1A141C',
      surface: '#211923',
      elevated: '#2A202D',
      input: '#120D13',
      hover: '#342838',
      border: '#3B2D3F',
      text: '#F5EDF2',
      textSecondary: '#B9A6B2',
      textMuted: '#86727F',
      accent: '#D67EA4',
      accentHover: '#E397B7',
      accentSoft: '#F0BED3',
      success: '#3DC092',
      warning: '#E8B364',
      error: '#E86E7A',
      ai: '#AD8FF0',
    },
    accentDim: '#9E4D70',
    accentContrast: '#1C0B13',
    backgroundStyle: 'radial_ambient',
    gradientColorA: '#351C2F',
    gradientColorB: '#211B33',
    defaultAmbient: 'starfield',
    defaultSecondaryAmbient: 'floating_dust',
    ambientTint: '#E5A3C0',
  }),
  makePreset({
    id: 'solar_amber',
    category: 'atmospheric',
    nameKa: 'მზის ქარვა',
    nameEn: 'Solar Amber',
    descriptionKa: 'თბილი ობსიდიანის სიღრმე და ოქროსფერ-ქარვის სინათლე',
    descriptionEn: 'Warm obsidian-espresso darks lit by golden amber warmth',
    palette: {
      canvas: '#15120F',
      rail: '#100D0B',
      workspace: '#191612',
      surface: '#201B16',
      elevated: '#29231C',
      input: '#120F0C',
      hover: '#342C24',
      border: '#3B3228',
      text: '#F5EFE7',
      textSecondary: '#B9AEA0',
      textMuted: '#867B6D',
      accent: '#DDA452',
      accentHover: '#E8B66E',
      accentSoft: '#F2D2A2',
      success: '#3AB884',
      warning: '#E6A94A',
      error: '#E26A6A',
      ai: '#7FA8F2',
    },
    accentDim: '#9E6E28',
    accentContrast: '#1A1105',
    backgroundStyle: 'radial_ambient',
    gradientColorA: '#362616',
    gradientColorB: '#241B22',
    defaultAmbient: 'floating_dust',
    defaultSecondaryAmbient: 'fireflies',
    ambientTint: '#F0C073',
  }),
  makePreset({
    id: 'deep_ocean',
    category: 'atmospheric',
    nameKa: 'ღრმა ოკეანე',
    nameEn: 'Deep Ocean',
    descriptionKa: 'ოკეანის უფსკრულის ლურჯ-მწვანე სიმშვიდე და რბილი ტალღა',
    descriptionEn: 'Abyssal marine navy with tranquil sea-glass highlights',
    palette: {
      canvas: '#0A131C',
      rail: '#070E15',
      workspace: '#0D1823',
      surface: '#111E2C',
      elevated: '#17283A',
      input: '#081018',
      hover: '#1E3349',
      border: '#243B52',
      text: '#E6F1FA',
      textSecondary: '#9AB2C9',
      textMuted: '#657F96',
      accent: '#3EA8DC',
      accentHover: '#5ABBE8',
      accentSoft: '#96D5F4',
      success: '#2EC492',
      warning: '#E4B15C',
      error: '#E66E7C',
      ai: '#7F9DF7',
    },
    accentDim: '#24739C',
    accentContrast: '#06151F',
    backgroundStyle: 'layered_gradient',
    gradientColorA: '#0F2C45',
    gradientColorB: '#0E2433',
    defaultAmbient: 'floating_dust',
    defaultSecondaryAmbient: 'aurora',
    ambientTint: '#65C4EE',
  }),
  makePreset({
    id: 'forest_twilight',
    category: 'atmospheric',
    nameKa: 'ტყის ბინდი',
    nameEn: 'Forest Twilight',
    descriptionKa: 'ღამის წიწვოვანი ტყის სიმწვანე და თბილი ციცინათელები',
    descriptionEn: 'Deep mossy twilight slate accented by soft botanical sage',
    palette: {
      canvas: '#0E1411',
      rail: '#0A0F0C',
      workspace: '#121915',
      surface: '#161F1A',
      elevated: '#1E2922',
      input: '#0C120F',
      hover: '#26342C',
      border: '#2C3B32',
      text: '#EAF2EC',
      textSecondary: '#9FB3A4',
      textMuted: '#6B8071',
      accent: '#5DBB87',
      accentHover: '#77C99B',
      accentSoft: '#A9DFBF',
      success: '#48C285',
      warning: '#DFB05A',
      error: '#E06B70',
      ai: '#7EB7DE',
    },
    accentDim: '#3B855B',
    accentContrast: '#08180E',
    backgroundStyle: 'layered_gradient',
    gradientColorA: '#172E21',
    gradientColorB: '#122126',
    defaultAmbient: 'fireflies',
    defaultSecondaryAmbient: 'aurora',
    ambientTint: '#B2E68A',
  }),
  makePreset({
    id: 'crimson_eclipse',
    category: 'atmospheric',
    nameKa: 'წითელი დაბნელება',
    nameEn: 'Crimson Eclipse',
    descriptionKa: 'მუქი ობსიდიანი და მდუმარე ღვინისფერ-კორალის ნათება',
    descriptionEn: 'Obsidian velvet paired with restrained eclipse-crimson warmth',
    palette: {
      canvas: '#161013',
      rail: '#100B0E',
      workspace: '#1A1317',
      surface: '#21181C',
      elevated: '#2B1F24',
      input: '#120D10',
      hover: '#35262C',
      border: '#3C2B32',
      text: '#F5ECEF',
      textSecondary: '#BAA6AD',
      textMuted: '#86727A',
      accent: '#D46476',
      accentHover: '#E07D8D',
      accentSoft: '#EFB0BA',
      success: '#38BC8E',
      warning: '#E5AE5B',
      error: '#EB6A77',
      ai: '#9F86E8',
    },
    accentDim: '#9A3B4B',
    accentContrast: '#1C090D',
    backgroundStyle: 'radial_ambient',
    gradientColorA: '#361823',
    gradientColorB: '#221526',
    defaultAmbient: 'starfield',
    defaultSecondaryAmbient: 'floating_dust',
    ambientTint: '#E58A99',
  }),

  // ——— Classic Collection (all 6 original presets preserved) ———
  makePreset({
    id: 'emerald',
    category: 'classic',
    nameKa: 'ზურმუხტი',
    nameEn: 'Emerald',
    descriptionKa: 'გრაფიტის სამუშაო გარემო და დახვეწილი ზურმუხტისფერი აქცენტები',
    descriptionEn: 'Classic graphite workstation paired with restrained emerald accents',
    palette: {
      canvas: '#121417',
      rail: '#0E1012',
      workspace: '#131619',
      surface: '#16181B',
      elevated: '#1C2024',
      input: '#101215',
      hover: '#262B31',
      border: '#292D31',
      text: '#E8EAE9',
      textSecondary: '#9A9FA0',
      textMuted: '#6D7475',
      accent: '#19B77D',
      accentHover: '#22C98C',
      accentSoft: '#5CD4A7',
      success: '#19B77D',
      warning: '#E0A64A',
      error: '#E0636F',
      ai: '#8E82EB',
    },
    accentDim: '#12875C',
    accentContrast: '#061710',
    backgroundStyle: 'soft_gradient',
    gradientColorA: '#162822',
    gradientColorB: '#161D26',
    defaultAmbient: 'starfield',
    defaultSecondaryAmbient: 'none',
    ambientTint: '#72D9B3',
  }),
  makePreset({
    id: 'royal_violet',
    category: 'classic',
    nameKa: 'სამეფო იისფერი',
    nameEn: 'Royal Violet',
    descriptionKa: 'კლასიკური იისფერ-ლავანდის თემა მთის პეიზაჟით',
    descriptionEn: 'Classic purple and lavender identity paired with dusk mountains',
    palette: {
      canvas: '#131219',
      rail: '#0F0E14',
      workspace: '#16141E',
      surface: '#1A1822',
      elevated: '#221F2C',
      input: '#100F16',
      hover: '#2B2738',
      border: '#302C3D',
      text: '#EDEBF4',
      textSecondary: '#A29EB3',
      textMuted: '#726E84',
      accent: '#A86BD0',
      accentHover: '#BD83E0',
      accentSoft: '#C7A5DD',
      success: '#32BC8C',
      warning: '#E2AB55',
      error: '#E26878',
      ai: '#8D89F2',
    },
    accentDim: '#7C48A3',
    accentContrast: '#130D1B',
    backgroundStyle: 'soft_gradient',
    gradientColorA: '#241B38',
    gradientColorB: '#17182B',
    defaultAmbient: 'starfield',
    defaultSecondaryAmbient: 'none',
    ambientTint: '#C7A5DD',
  }),
  makePreset({
    id: 'crimson',
    category: 'classic',
    nameKa: 'ბორდო',
    nameEn: 'Crimson',
    descriptionKa: 'დახვეწილი წითელი და მუქი ღვინისფერი აქცენტები',
    descriptionEn: 'Sophisticated muted crimson and burgundy accents',
    palette: {
      canvas: '#151214',
      rail: '#100D0F',
      workspace: '#181417',
      surface: '#1C171A',
      elevated: '#251E22',
      input: '#120F11',
      hover: '#2F262B',
      border: '#342B30',
      text: '#EFEAec',
      textSecondary: '#A89DA2',
      textMuted: '#786D72',
      accent: '#C85C6E',
      accentHover: '#D87485',
      accentSoft: '#E3A3AE',
      success: '#34B889',
      warning: '#E0A850',
      error: '#E46874',
      ai: '#9B85E5',
    },
    accentDim: '#933A49',
    accentContrast: '#190B0E',
    backgroundStyle: 'soft_gradient',
    gradientColorA: '#2D1A21',
    gradientColorB: '#1A1622',
    defaultAmbient: 'none',
    defaultSecondaryAmbient: 'none',
    ambientTint: '#E3A3AE',
  }),
  makePreset({
    id: 'rose',
    category: 'classic',
    nameKa: 'ვარდისფერი',
    nameEn: 'Rose',
    descriptionKa: 'ნაცრისფერ-ვარდისფერი და ნაზი მავის აქცენტები',
    descriptionEn: 'Dusty rose and muted mauve accents',
    palette: {
      canvas: '#151216',
      rail: '#100D11',
      workspace: '#181419',
      surface: '#1C171E',
      elevated: '#251F27',
      input: '#120F13',
      hover: '#2F2732',
      border: '#352C38',
      text: '#F0EBEF',
      textSecondary: '#AA9EA8',
      textMuted: '#7A6E78',
      accent: '#C77A9D',
      accentHover: '#D691B1',
      accentSoft: '#E2B4CA',
      success: '#34B88A',
      warning: '#E2AB55',
      error: '#E26878',
      ai: '#9E8AE8',
    },
    accentDim: '#914F6E',
    accentContrast: '#190C12',
    backgroundStyle: 'soft_gradient',
    gradientColorA: '#2B1B28',
    gradientColorB: '#191726',
    defaultAmbient: 'none',
    defaultSecondaryAmbient: 'none',
    ambientTint: '#E2B4CA',
  }),
  makePreset({
    id: 'amber',
    category: 'classic',
    nameKa: 'ქარვა',
    nameEn: 'Amber',
    descriptionKa: 'თბილი ოქროსფერი და მიწისფერი აქცენტები',
    descriptionEn: 'Warm golden amber and earthy highlights',
    palette: {
      canvas: '#151310',
      rail: '#100E0C',
      workspace: '#181612',
      surface: '#1D1A16',
      elevated: '#26221C',
      input: '#12100D',
      hover: '#302B23',
      border: '#363028',
      text: '#F2EFEA',
      textSecondary: '#AAA297',
      textMuted: '#7B7367',
      accent: '#D19D54',
      accentHover: '#DFB06E',
      accentSoft: '#E9CA9E',
      success: '#34B887',
      warning: '#E2A648',
      error: '#E0686B',
      ai: '#82A0E8',
    },
    accentDim: '#9A6F32',
    accentContrast: '#1A1206',
    backgroundStyle: 'soft_gradient',
    gradientColorA: '#2B2216',
    gradientColorB: '#1A1A22',
    defaultAmbient: 'none',
    defaultSecondaryAmbient: 'none',
    ambientTint: '#E9CA9E',
  }),
  makePreset({
    id: 'arctic',
    category: 'classic',
    nameKa: 'არქტიკული',
    nameEn: 'Arctic',
    descriptionKa: 'გრილი ტალღისფერი და მშვიდი ფიქალის ტონები',
    descriptionEn: 'Muted teal and cool slate accents',
    palette: {
      canvas: '#111518',
      rail: '#0C1013',
      workspace: '#14191D',
      surface: '#171D21',
      elevated: '#1E262C',
      input: '#0E1215',
      hover: '#273138',
      border: '#2B363E',
      text: '#E9F0F2',
      textSecondary: '#9CAAB0',
      textMuted: '#6B7A80',
      accent: '#5FA3A8',
      accentHover: '#79B6BA',
      accentSoft: '#A7D0D3',
      success: '#31B98E',
      warning: '#E0AA52',
      error: '#E06875',
      ai: '#849CE6',
    },
    accentDim: '#3E757A',
    accentContrast: '#091516',
    backgroundStyle: 'soft_gradient',
    gradientColorA: '#16282C',
    gradientColorB: '#141B26',
    defaultAmbient: 'none',
    defaultSecondaryAmbient: 'none',
    ambientTint: '#A7D0D3',
  }),
];

const DEFAULT_PRESET = THEME_PRESETS.find((p) => p.id === 'midnight_space') ?? THEME_PRESETS[0];

export const DEFAULT_THEME_SETTINGS: ThemeSettings = {
  schemaVersion: THEME_SCHEMA_VERSION,
  presetId: 'midnight_space',
  customHex: DEFAULT_PRESET.palette.accent,
  compactDensity: false,
  paletteMode: 'auto',
  customPalette: {},
  backgroundStyle: 'starfield',
  gradientColorA: DEFAULT_PRESET.gradientColorA,
  gradientColorB: DEFAULT_PRESET.gradientColorB,
  ambient: { ...DEFAULT_AMBIENT_SETTINGS },
  advanced: { ...DEFAULT_ADVANCED_SETTINGS },
  savedThemes: [],
};

export function isValidHexColor(hex: string): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test(hex.trim());
}

export function normalizeHex(hex: string, fallback = '#5C9CFF'): string {
  const clean = hex.trim();
  if (/^#[0-9A-Fa-f]{6}$/.test(clean)) return clean.toUpperCase();
  if (/^[0-9A-Fa-f]{6}$/.test(clean)) return `#${clean.toUpperCase()}`;
  return fallback;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const norm = normalizeHex(hex).slice(1);
  return {
    r: parseInt(norm.slice(0, 2), 16),
    g: parseInt(norm.slice(2, 4), 16),
    b: parseInt(norm.slice(4, 6), 16),
  };
}

export function hexToRgbString(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  return `${r}, ${g}, ${b}`;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

export function mixHex(a: string, b: string, weightB: number): string {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const wa = 1 - weightB;
  return rgbToHex(ca.r * wa + cb.r * weightB, ca.g * wa + cb.g * weightB, ca.b * wa + cb.b * weightB);
}

export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function computeContrastRatio(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexA);
  const lb = relativeLuminance(hexB);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function getPresetById(presetId?: ThemePresetId): ThemePalette {
  return THEME_PRESETS.find((p) => p.id === presetId) ?? DEFAULT_PRESET;
}

/**
 * Generates balanced hover, soft, dim, and high-contrast foreground tokens from any custom HEX accent.
 */
export function generateThemeFromCustomHex(rawHex: string): {
  accent: string;
  accentHover: string;
  accentSoft: string;
  accentDim: string;
  accentRgb: string;
  accentContrast: string;
} {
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

/**
 * Generates a cohesive 18-color dark atmospheric palette harmoniously derived from a base accent color.
 */
export function generateHarmoniousPalette(baseAccentHex: string, baseBgHex?: string): ThemeColorPalette {
  const accent = normalizeHex(baseAccentHex);
  const accentTokens = generateThemeFromCustomHex(accent);
  const canvas = baseBgHex && isValidHexColor(baseBgHex)
    ? normalizeHex(baseBgHex)
    : mixHex('#0D111A', accent, 0.07);
  const rail = mixHex(canvas, '#05070B', 0.28);
  const workspace = mixHex(canvas, '#FFFFFF', 0.025);
  const surface = mixHex(canvas, '#FFFFFF', 0.052);
  const elevated = mixHex(canvas, '#FFFFFF', 0.095);
  const input = mixHex(canvas, '#05070B', 0.16);
  const hover = mixHex(canvas, '#FFFFFF', 0.13);
  const border = mixHex(mixHex(canvas, '#FFFFFF', 0.16), accent, 0.08);
  const text = mixHex('#EDF1F7', accent, 0.03);
  const textSecondary = mixHex('#A6B0C2', accent, 0.06);
  const textMuted = mixHex('#717D92', accent, 0.06);

  return {
    canvas,
    rail,
    workspace,
    surface,
    elevated,
    input,
    hover,
    border,
    text,
    textSecondary,
    textMuted,
    accent: accentTokens.accent,
    accentHover: accentTokens.accentHover,
    accentSoft: accentTokens.accentSoft,
    success: '#2CC48E',
    warning: '#E5B05A',
    error: '#E56C7A',
    ai: mixHex('#8E82EB', accent, 0.25),
  };
}

function sanitizePalettePartial(raw: unknown): Partial<ThemeColorPalette> {
  if (!raw || typeof raw !== 'object') return {};
  const src = raw as Record<string, unknown>;
  const out: Partial<ThemeColorPalette> = {};
  for (const meta of COLOR_FIELD_META) {
    const val = src[meta.key];
    if (typeof val === 'string' && isValidHexColor(val)) {
      out[meta.key] = normalizeHex(val);
    }
  }
  return out;
}

function isValidAmbientId(val: unknown): val is AmbientEffectId {
  return AMBIENT_EFFECT_OPTIONS.some((o) => o.id === val);
}

function isValidBgStyle(val: unknown): val is ThemeBackgroundStyle {
  return BACKGROUND_STYLE_OPTIONS.some((o) => o.id === val);
}

function isValidIntensity(val: unknown): val is AmbientIntensityPreset {
  return val === 'minimal' || val === 'subtle' || val === 'balanced' || val === 'expressive';
}

function isValidPresetId(val: unknown): val is ThemePresetId {
  if (val === 'custom') return true;
  return THEME_PRESETS.some((p) => p.id === val);
}

function sanitizeAmbient(raw: unknown, fallbackPreset: ThemePalette): ThemeAmbientSettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const primary: AmbientEffectId = isValidAmbientId(src.primary) ? src.primary : fallbackPreset.defaultAmbient;
  const rawSecondary: AmbientEffectId = isValidAmbientId(src.secondary) ? src.secondary : 'none';
  const secondary: AmbientEffectId = isCompatibleAmbientPair(primary, rawSecondary) ? rawSecondary : 'none';
  const intensityPreset: AmbientIntensityPreset = isValidIntensity(src.intensityPreset)
    ? src.intensityPreset
    : DEFAULT_AMBIENT_SETTINGS.intensityPreset;
  const base = AMBIENT_INTENSITY_PRESETS[intensityPreset];

  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : primary !== 'none',
    primary,
    secondary,
    intensityPreset,
    density: clampNumber(src.density, 0.2, 2.0, base.density),
    opacity: clampNumber(src.opacity, 0.1, 1.0, base.opacity),
    speed: clampNumber(src.speed, 0.2, 2.0, base.speed),
    size: clampNumber(src.size, 0.5, 1.8, base.size),
    glow: clampNumber(src.glow, 0, 1.0, base.glow),
    illumination: clampNumber(src.illumination, 0, 1.0, base.illumination),
    reducedMotion: typeof src.reducedMotion === 'boolean' ? src.reducedMotion : false,
  };
}

function sanitizeAdvanced(raw: unknown): ThemeAdvancedSettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    radiusPx: Math.round(clampNumber(src.radiusPx, 4, 16, DEFAULT_ADVANCED_SETTINGS.radiusPx)),
    panelOpacity: Number(clampNumber(src.panelOpacity, 0.72, 1.0, DEFAULT_ADVANCED_SETTINGS.panelOpacity).toFixed(2)),
    borderVisibility: Number(clampNumber(src.borderVisibility, 0.3, 1.5, DEFAULT_ADVANCED_SETTINGS.borderVisibility).toFixed(2)),
    shadowIntensity: Number(clampNumber(src.shadowIntensity, 0, 1.5, DEFAULT_ADVANCED_SETTINGS.shadowIntensity).toFixed(2)),
    glowIntensity: Number(clampNumber(src.glowIntensity, 0, 1.5, DEFAULT_ADVANCED_SETTINGS.glowIntensity).toFixed(2)),
    gradientIntensity: Number(clampNumber(src.gradientIntensity, 0, 1.0, DEFAULT_ADVANCED_SETTINGS.gradientIntensity).toFixed(2)),
    scalePct: Math.round(clampNumber(src.scalePct, 90, 110, DEFAULT_ADVANCED_SETTINGS.scalePct)),
    fontSizePx: Math.round(clampNumber(src.fontSizePx, 12, 15, DEFAULT_ADVANCED_SETTINGS.fontSizePx)),
    transitionSpeed: Number(clampNumber(src.transitionSpeed, 0, 2.0, DEFAULT_ADVANCED_SETTINGS.transitionSpeed).toFixed(2)),
    ornamentsVisible: typeof src.ornamentsVisible === 'boolean' ? src.ornamentsVisible : DEFAULT_ADVANCED_SETTINGS.ornamentsVisible,
    cardSeparation: Number(clampNumber(src.cardSeparation, 0, 1.5, DEFAULT_ADVANCED_SETTINGS.cardSeparation).toFixed(2)),
  };
}

export function extractThemeSnapshot(settings: ThemeSettings): ThemeSnapshot {
  const { savedThemes: _ignored, ...rest } = settings;
  return rest;
}

function sanitizeSavedThemes(raw: unknown): SavedCustomTheme[] {
  if (!Array.isArray(raw)) return [];
  const valid: SavedCustomTheme[] = [];
  for (const item of raw.slice(0, 32)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.id !== 'string' || typeof obj.name !== 'string' || !obj.name.trim()) continue;
    if (!obj.settings || typeof obj.settings !== 'object') continue;
    const migrated = migrateThemeSettings(obj.settings as Partial<ThemeSettings>);
    valid.push({
      id: obj.id.slice(0, 64),
      name: obj.name.trim().slice(0, 48),
      createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString(),
      settings: extractThemeSnapshot(migrated),
    });
  }
  return valid;
}

/**
 * Safely migrates legacy `{ presetId, customHex, compactDensity }` or partial theme objects
 * without ever discarding an existing user's chosen preset or accent.
 */
export function migrateThemeSettings(raw?: Partial<ThemeSettings> | null): NormalizedThemeSettings {
  const hasExisting = Boolean(raw && typeof raw === 'object' && Object.keys(raw).length > 0);
  if (!hasExisting) {
    return {
      schemaVersion: THEME_SCHEMA_VERSION,
      presetId: DEFAULT_THEME_SETTINGS.presetId,
      customHex: DEFAULT_THEME_SETTINGS.customHex ?? DEFAULT_PRESET.palette.accent,
      compactDensity: false,
      paletteMode: 'auto',
      customPalette: {},
      backgroundStyle: DEFAULT_PRESET.backgroundStyle,
      gradientColorA: DEFAULT_PRESET.gradientColorA,
      gradientColorB: DEFAULT_PRESET.gradientColorB,
      ambient: { ...DEFAULT_AMBIENT_SETTINGS },
      advanced: { ...DEFAULT_ADVANCED_SETTINGS },
      savedThemes: [],
    };
  }

  const presetId: ThemePresetId = isValidPresetId(raw?.presetId) ? raw.presetId : DEFAULT_PRESET.id;
  const preset = getPresetById(presetId);
  const customHex =
    raw?.customHex && isValidHexColor(raw.customHex)
      ? normalizeHex(raw.customHex)
      : preset.palette.accent;

  const isLegacyV1 = !raw?.schemaVersion || raw.schemaVersion < 2;
  const ambientRaw =
    raw?.ambient ??
    (isLegacyV1
      ? {
          enabled: preset.defaultAmbient !== 'none',
          primary: preset.defaultAmbient,
          secondary: 'none',
          intensityPreset: 'subtle',
        }
      : undefined);

  return {
    schemaVersion: THEME_SCHEMA_VERSION,
    presetId,
    customHex,
    compactDensity: Boolean(raw?.compactDensity),
    paletteMode: raw?.paletteMode === 'manual' ? 'manual' : 'auto',
    customPalette: sanitizePalettePartial(raw?.customPalette),
    backgroundStyle: isValidBgStyle(raw?.backgroundStyle) ? raw.backgroundStyle : preset.backgroundStyle,
    gradientColorA:
      raw?.gradientColorA && isValidHexColor(raw.gradientColorA)
        ? normalizeHex(raw.gradientColorA)
        : preset.gradientColorA,
    gradientColorB:
      raw?.gradientColorB && isValidHexColor(raw.gradientColorB)
        ? normalizeHex(raw.gradientColorB)
        : preset.gradientColorB,
    ambient: sanitizeAmbient(ambientRaw, preset),
    advanced: sanitizeAdvanced(raw?.advanced),
    savedThemes: sanitizeSavedThemes(raw?.savedThemes),
  };
}

export function resolveFullThemeTokens(raw?: Partial<ThemeSettings> | null): ResolvedThemeTokens {
  const settings = migrateThemeSettings(raw);
  const preset = getPresetById(settings.presetId);

  let basePalette: ThemeColorPalette;
  if (settings.presetId === 'custom') {
    basePalette = generateHarmoniousPalette(settings.customHex, settings.customPalette.canvas);
  } else if (settings.paletteMode === 'auto' && settings.customPalette.accent && isValidHexColor(settings.customPalette.accent)) {
    basePalette = generateHarmoniousPalette(settings.customPalette.accent, preset.palette.canvas);
  } else {
    basePalette = { ...preset.palette };
  }

  const palette: ThemeColorPalette =
    settings.paletteMode === 'manual' || settings.presetId === 'custom'
      ? { ...basePalette, ...settings.customPalette }
      : { ...basePalette, ...settings.customPalette };

  // Ensure derived accent tokens stay aligned with the active accent color
  const accentTokens = generateThemeFromCustomHex(palette.accent);
  const resolvedAccentHover = settings.customPalette.accentHover ?? (settings.presetId === 'custom' ? accentTokens.accentHover : palette.accentHover);
  const resolvedAccentSoft = settings.customPalette.accentSoft ?? (settings.presetId === 'custom' ? accentTokens.accentSoft : palette.accentSoft);
  palette.accentHover = resolvedAccentHover;
  palette.accentSoft = resolvedAccentSoft;

  const lum = relativeLuminance(palette.accent);
  const accentContrast = settings.presetId === 'custom'
    ? accentTokens.accentContrast
    : lum > 0.36
      ? '#0E1218'
      : '#F5F7FA';

  return {
    presetId: settings.presetId,
    palette,
    accent: palette.accent,
    accentHover: palette.accentHover,
    accentSoft: palette.accentSoft,
    accentDim: settings.presetId === 'custom' ? accentTokens.accentDim : mixHex(palette.accent, '#080B10', 0.34),
    accentRgb: hexToRgbString(palette.accent),
    accentContrast,
    backgroundStyle: settings.backgroundStyle,
    gradientColorA: settings.gradientColorA,
    gradientColorB: settings.gradientColorB,
    ambientTint: settings.presetId === 'custom' ? accentTokens.accentSoft : preset.ambientTint,
    ambient: settings.ambient,
    advanced: settings.advanced,
    compactDensity: settings.compactDensity,
  };
}

/** Backwards-compatible resolver returning the complete resolved theme tokens. */
export function resolveThemeTokens(settings?: Partial<ThemeSettings>): ResolvedThemeTokens {
  return resolveFullThemeTokens(settings);
}

/**
 * Checks WCAG readability between core text colors and dark surfaces without mutating user settings.
 */
export function validateThemeContrast(palette: ThemeColorPalette): ContrastIssue[] {
  const checks: Array<{
    key: keyof ThemeColorPalette;
    against: keyof ThemeColorPalette;
    minRequired: number;
    labelKa: string;
    labelEn: string;
  }> = [
    { key: 'text', against: 'canvas', minRequired: 4.5, labelKa: 'მთავარი ტექსტი ფონზე', labelEn: 'Primary text on background' },
    { key: 'text', against: 'surface', minRequired: 4.5, labelKa: 'მთავარი ტექსტი ბარათზე', labelEn: 'Primary text on card surface' },
    { key: 'textSecondary', against: 'surface', minRequired: 3.5, labelKa: 'მეორადი ტექსტი ბარათზე', labelEn: 'Secondary text on card surface' },
    { key: 'textMuted', against: 'surface', minRequired: 2.8, labelKa: 'ჩახშული ტექსტი ბარათზე', labelEn: 'Muted text on card surface' },
    { key: 'accent', against: 'canvas', minRequired: 2.6, labelKa: 'აქცენტი ფონზე', labelEn: 'Primary accent on background' },
  ];

  const issues: ContrastIssue[] = [];
  for (const check of checks) {
    const ratio = computeContrastRatio(palette[check.key], palette[check.against]);
    if (ratio < check.minRequired) {
      issues.push({
        key: check.key,
        against: check.against,
        ratio,
        minRequired: check.minRequired,
        labelKa: check.labelKa,
        labelEn: check.labelEn,
      });
    }
  }
  return issues;
}

/**
 * Nudges only low-contrast foreground tokens upward (or darkens surface if extremely bright)
 * so text becomes comfortably readable again.
 */
export function autoFixPaletteContrast(palette: ThemeColorPalette): ThemeColorPalette {
  const next: ThemeColorPalette = { ...palette };
  const ensure = (fgKey: keyof ThemeColorPalette, bgKey: keyof ThemeColorPalette, target: number) => {
    let fg = next[fgKey];
    const bg = next[bgKey];
    const bgLum = relativeLuminance(bg);
    const dir = bgLum < 0.4 ? '#F4F7FC' : '#0D1118';
    for (let i = 0; i < 12; i++) {
      if (computeContrastRatio(fg, bg) >= target) break;
      fg = mixHex(fg, dir, 0.22);
    }
    next[fgKey] = fg;
  };
  ensure('text', 'canvas', 7.0);
  ensure('text', 'surface', 7.0);
  ensure('textSecondary', 'surface', 4.6);
  ensure('textMuted', 'surface', 3.4);
  ensure('accent', 'canvas', 3.5);
  return next;
}

export function buildThemeExportJson(name: string, settings: ThemeSettings): string {
  const normalized = migrateThemeSettings(settings);
  const payload = {
    format: 'qartugame-theme',
    version: THEME_SCHEMA_VERSION,
    name: name.trim().slice(0, 48) || 'Custom Theme',
    exportedAt: new Date().toISOString(),
    theme: extractThemeSnapshot(normalized),
  };
  return JSON.stringify(payload, null, 2);
}

export function validateImportedThemeJson(raw: string):
  | { ok: true; name: string; settings: ThemeSnapshot }
  | { ok: false; errorKa: string; errorEn: string } {
  if (!raw || raw.length > 64_000) {
    return {
      ok: false,
      errorKa: 'ფაილი ცარიელია ან ზედმეტად დიდია.',
      errorEn: 'Theme JSON is empty or exceeds the maximum safe size.',
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      errorKa: 'არასწორი JSON ფორმატი.',
      errorEn: 'Invalid JSON syntax.',
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      errorKa: 'თემის სტრუქტურა არასწორია.',
      errorEn: 'Expected a theme JSON object.',
    };
  }
  const obj = parsed as Record<string, unknown>;
  const candidate =
    obj.format === 'qartugame-theme' && obj.theme && typeof obj.theme === 'object'
      ? (obj.theme as Partial<ThemeSettings>)
      : (obj as Partial<ThemeSettings>);

  if (candidate.presetId !== undefined && !isValidPresetId(candidate.presetId)) {
    return {
      ok: false,
      errorKa: 'უცნობი თემის preset ID.',
      errorEn: 'Unknown theme preset ID.',
    };
  }
  if (candidate.customHex !== undefined && typeof candidate.customHex === 'string' && !isValidHexColor(candidate.customHex)) {
    return {
      ok: false,
      errorKa: 'არასწორი HEX ფერის კოდი თემის ფაილში.',
      errorEn: 'Invalid HEX color value in imported theme.',
    };
  }

  const migrated = migrateThemeSettings(candidate);
  const name =
    typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim().slice(0, 48)
      : 'Imported Theme';
  return {
    ok: true,
    name,
    settings: extractThemeSnapshot(migrated),
  };
}

/**
 * Computes the complete CSS custom-property dictionary for any theme configuration.
 * Pure helper so both `applyThemeToDocument` and Theme Studio's live miniature preview share one source of truth.
 */
export function buildThemeCssVars(raw?: Partial<ThemeSettings> | null): Record<string, string> {
  const t = resolveFullThemeTokens(raw);
  const p = t.palette;
  const adv = t.advanced;
  const borderStrong = mixHex(p.border, p.text, 0.14);
  const borderAlpha = clampNumber(adv.borderVisibility, 0.3, 1.5, 1.0);
  const panelAlpha = clampNumber(adv.panelOpacity, 0.72, 1.0, 0.9);
  const railAlpha = Math.min(0.98, panelAlpha + 0.03);
  const surfaceAlpha = panelAlpha;
  const elevatedAlpha = Math.min(0.98, panelAlpha + 0.04);
  const shadowScale = clampNumber(adv.shadowIntensity, 0, 1.5, 0.85);
  const glowScale = clampNumber(adv.glowIntensity, 0, 1.5, 0.42);
  const sepScale = clampNumber(adv.cardSeparation, 0, 1.5, 1.0);
  const speed = clampNumber(adv.transitionSpeed, 0, 2.0, 1.0);
  const durationFast = speed <= 0 ? '0ms' : `${Math.round(140 / Math.max(0.35, speed))}ms`;
  const durationMed = speed <= 0 ? '0ms' : `${Math.round(220 / Math.max(0.35, speed))}ms`;
  const borderRgb = hexToRgbString(p.border);
  const borderStrongRgb = hexToRgbString(borderStrong);
  const effectiveBorderAlpha = Math.min(1, 0.78 * borderAlpha * (0.65 + sepScale * 0.35));
  const effectiveBorderStrongAlpha = Math.min(1, 0.9 * borderAlpha * (0.65 + sepScale * 0.35));

  return {
    '--qg-canvas': p.canvas,
    '--qg-canvas-rgb': hexToRgbString(p.canvas),
    '--qg-rail': p.rail,
    '--qg-rail-rgb': hexToRgbString(p.rail),
    '--qg-workspace': p.workspace,
    '--qg-workspace-rgb': hexToRgbString(p.workspace),
    '--qg-surface': p.surface,
    '--qg-surface-rgb': hexToRgbString(p.surface),
    '--qg-elevated': p.elevated,
    '--qg-elevated-rgb': hexToRgbString(p.elevated),
    '--qg-surface-elevated': p.elevated,
    '--qg-input': p.input,
    '--qg-input-rgb': hexToRgbString(p.input),
    '--qg-secondary': p.input,
    '--qg-hover': p.hover,
    '--qg-surface-hover': p.hover,
    '--qg-border': `rgba(${borderRgb}, ${effectiveBorderAlpha.toFixed(2)})`,
    '--qg-border-solid': p.border,
    '--qg-border-rgb': borderRgb,
    '--qg-border-strong': `rgba(${borderStrongRgb}, ${effectiveBorderStrongAlpha.toFixed(2)})`,
    '--qg-border-strong-solid': borderStrong,
    '--qg-text': p.text,
    '--qg-text-secondary': p.textSecondary,
    '--qg-text-muted': p.textMuted,
    '--qg-accent': p.accent,
    '--qg-accent-hover': p.accentHover,
    '--qg-accent-soft': p.accentSoft,
    '--qg-accent-dim': t.accentDim,
    '--qg-accent-rgb': t.accentRgb,
    '--qg-accent-contrast': t.accentContrast,
    '--qg-success': p.success,
    '--qg-warning': p.warning,
    '--qg-error': p.error,
    '--qg-ai': p.ai,
    '--qg-ai-rgb': hexToRgbString(p.ai),
    '--qg-ambient-tint': t.ambientTint,
    '--qg-ambient-tint-rgb': hexToRgbString(t.ambientTint),
    '--qg-grad-a': t.gradientColorA,
    '--qg-grad-a-rgb': hexToRgbString(t.gradientColorA),
    '--qg-grad-b': t.gradientColorB,
    '--qg-grad-b-rgb': hexToRgbString(t.gradientColorB),
    '--qg-grad-intensity': String(adv.gradientIntensity),
    '--qg-panel-alpha': String(surfaceAlpha),
    '--qg-rail-alpha': String(railAlpha.toFixed(2)),
    '--qg-elevated-alpha': String(elevatedAlpha.toFixed(2)),
    '--qg-glass-alpha': String(Math.max(0.7, railAlpha - 0.04).toFixed(2)),
    '--qg-radius': `${adv.radiusPx}px`,
    '--qg-radius-sm': `${Math.max(4, adv.radiusPx - 3)}px`,
    '--qg-radius-lg': `${Math.min(18, adv.radiusPx + 3)}px`,
    '--qg-glow': String(glowScale),
    '--qg-shadow-card':
      shadowScale <= 0.01
        ? 'none'
        : `0 1px 0 0 rgba(255, 255, 255, ${(0.03 * sepScale).toFixed(3)}) inset, 0 ${Math.round(8 * shadowScale)}px ${Math.round(24 * shadowScale)}px -14px rgba(0, 0, 0, ${(0.55 * shadowScale).toFixed(2)})`,
    '--qg-shadow-elevated':
      shadowScale <= 0.01
        ? 'none'
        : `0 ${Math.round(18 * shadowScale)}px ${Math.round(46 * shadowScale)}px -16px rgba(0, 0, 0, ${(0.78 * shadowScale).toFixed(2)}), 0 0 ${Math.round(32 * glowScale)}px -12px rgba(${t.accentRgb}, ${(0.22 * glowScale).toFixed(2)})`,
    '--qg-duration-fast': durationFast,
    '--qg-duration-med': durationMed,
    '--qg-ui-font-size': `${adv.fontSizePx}px`,
    '--qg-ui-scale': String((adv.scalePct / 100).toFixed(3)),
    '--qg-ornament-opacity': adv.ornamentsVisible ? String((0.18 + adv.gradientIntensity * 0.25).toFixed(2)) : '0',
  };
}

export function applyThemeToDocument(settings?: Partial<ThemeSettings> | null): void {
  if (typeof document === 'undefined') return;
  const resolved = resolveFullThemeTokens(settings);
  const vars = buildThemeCssVars(settings);
  const root = document.documentElement;
  for (const [key, val] of Object.entries(vars)) {
    root.style.setProperty(key, val);
  }
  root.dataset.qgTheme = resolved.presetId;
  root.dataset.qgDensity = resolved.compactDensity ? 'compact' : 'comfortable';
  root.dataset.qgBgStyle = resolved.backgroundStyle;
  root.dataset.qgReducedMotion = resolved.ambient.reducedMotion ? 'true' : 'false';
  root.dataset.qgOrnaments = resolved.advanced.ornamentsVisible ? 'on' : 'off';
  // Apply safe font size scaling on html only slightly (keeps Tailwind rem harmonious within safe bounds)
  const scaleFactor = resolved.advanced.scalePct / 100;
  const basePx = 16 * (0.94 + (scaleFactor - 0.9) * 0.6);
  root.style.fontSize = `${Math.max(14.5, Math.min(17.5, basePx)).toFixed(2)}px`;
}
