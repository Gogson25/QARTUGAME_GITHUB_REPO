import type { WritingScript } from './languageCatalog.js';

export interface GoogleFontCatalogItem {
  id: string;
  family: string;
  category: 'sans-serif' | 'serif' | 'display' | 'monospace';
  scripts: WritingScript[];
  georgianSupported: boolean;
  weights: number[];
  styles: Array<'normal' | 'italic'>;
  license: string;
  redistributable: boolean;
  designer: string;
  descriptionKa: string;
  descriptionEn: string;
  /** Direct HTTPS TrueType/OpenType source URLs (verified official google/fonts or fonts.gstatic.com). */
  downloadVariants: Array<{
    weight: number;
    style: 'normal' | 'italic';
    fileName: string;
    url: string;
    format: 'ttf' | 'otf';
  }>;
  previewText?: string;
}

export const CURATED_GOOGLE_FONTS_CATALOG: GoogleFontCatalogItem[] = [
  {
    id: 'noto-sans-georgian',
    family: 'Noto Sans Georgian',
    category: 'sans-serif',
    scripts: ['georgian', 'latin'],
    georgianSupported: true,
    weights: [400, 500, 600, 700, 800],
    styles: ['normal'],
    license: 'SIL Open Font License 1.1 (OFL)',
    redistributable: true,
    designer: 'Google Fonts',
    descriptionKa: 'სტანდარტული, მკაფიო ქართული და ლათინური სანს-სერიფი თამაშის UI-სა და სუბტიტრებისთვის.',
    descriptionEn: 'Clean, modern Georgian + Latin sans-serif ideal for game UI, HUD, and subtitles.',
    previewText: 'თამაშის მენიუ · ახალი თამაში · „გამარჯობა“ 123',
    downloadVariants: [
      {
        weight: 400,
        style: 'normal',
        fileName: 'NotoSansGeorgian-Regular.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/notosansgeorgian/NotoSansGeorgian%5Bwdth%2Cwght%5D.ttf',
        format: 'ttf',
      },
    ],
  },
  {
    id: 'noto-serif-georgian',
    family: 'Noto Serif Georgian',
    category: 'serif',
    scripts: ['georgian', 'latin'],
    georgianSupported: true,
    weights: [400, 500, 600, 700],
    styles: ['normal'],
    license: 'SIL Open Font License 1.1 (OFL)',
    redistributable: true,
    designer: 'Google Fonts',
    descriptionKa: 'ელეგანტური სერიფული ქართული ფონტი RPG დიალოგების, წიგნების და ნარატიული თამაშებისთვის.',
    descriptionEn: 'Classic Georgian serif crafted for RPG lore books, narrative games, and subtitles.',
    previewText: 'უძველესი წიგნის ფურცლებზე ასე ეწერა: „გზა გრძელია…“',
    downloadVariants: [
      {
        weight: 400,
        style: 'normal',
        fileName: 'NotoSerifGeorgian-Regular.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/notoserifgeorgian/NotoSerifGeorgian%5Bwdth%2Cwght%5D.ttf',
        format: 'ttf',
      },
    ],
  },
  {
    id: 'noto-sans',
    family: 'Noto Sans',
    category: 'sans-serif',
    scripts: ['latin', 'cyrillic', 'greek'],
    georgianSupported: false,
    weights: [400, 500, 600, 700],
    styles: ['normal', 'italic'],
    license: 'SIL Open Font License 1.1 (OFL)',
    redistributable: true,
    designer: 'Google Fonts',
    descriptionKa: 'მრავალენოვანი სანს-სერიფი ლათინური, კირილიცა და ბერძნული დამწერლობებისთვის.',
    descriptionEn: 'Harmonized multi-script sans-serif supporting Latin, Cyrillic, and Greek.',
    previewText: 'The quick brown fox · Привет мир · Γεια σου κόσμε',
    downloadVariants: [
      {
        weight: 400,
        style: 'normal',
        fileName: 'NotoSans-Regular.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/notosans/NotoSans%5Bwdth%2Cwght%5D.ttf',
        format: 'ttf',
      },
      {
        weight: 400,
        style: 'italic',
        fileName: 'NotoSans-Italic.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/notosans/NotoSans-Italic%5Bwdth%2Cwght%5D.ttf',
        format: 'ttf',
      },
    ],
  },
  {
    id: 'inter',
    family: 'Inter',
    category: 'sans-serif',
    scripts: ['latin', 'cyrillic', 'greek'],
    georgianSupported: false,
    weights: [400, 500, 600, 700, 800],
    styles: ['normal', 'italic'],
    license: 'SIL Open Font License 1.1 (OFL)',
    redistributable: true,
    designer: 'Rasmus Andersson',
    descriptionKa: 'ინტერფეისზე ოპტიმიზებული ფონტი მაღალი წაკითხვადობით მცირე ზომებში.',
    descriptionEn: 'UI-first variable sans-serif engineered for razor-sharp legibility at small sizes.',
    previewText: 'PLAY · SETTINGS · INVENTORY · Настройки · Επιλογές',
    downloadVariants: [
      {
        weight: 400,
        style: 'normal',
        fileName: 'Inter-Regular.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/inter/Inter%5Bopsz%2Cwght%5D.ttf',
        format: 'ttf',
      },
    ],
  },
  {
    id: 'roboto',
    family: 'Roboto',
    category: 'sans-serif',
    scripts: ['latin', 'cyrillic', 'greek'],
    georgianSupported: false,
    weights: [400, 500, 700],
    styles: ['normal', 'italic'],
    license: 'Apache License 2.0 / OFL',
    redistributable: true,
    designer: 'Christian Robertson',
    descriptionKa: 'უნივერსალური ფონტი Unreal Engine-ის დეფოლტ UI სტილთან მაღალი თავსებადობით.',
    descriptionEn: 'Universal sans-serif closely matching Unreal Engine’s default Slate typography.',
    previewText: 'Continue Game · Загрузка · Συνέχεια 0123456789',
    downloadVariants: [
      {
        weight: 400,
        style: 'normal',
        fileName: 'Roboto-Regular.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/roboto/Roboto%5Bwdth%2Cwght%5D.ttf',
        format: 'ttf',
      },
    ],
  },
  {
    id: 'noto-sans-arabic',
    family: 'Noto Sans Arabic',
    category: 'sans-serif',
    scripts: ['arabic'],
    georgianSupported: false,
    weights: [400, 500, 600, 700],
    styles: ['normal'],
    license: 'SIL Open Font License 1.1 (OFL)',
    redistributable: true,
    designer: 'Google Fonts',
    descriptionKa: 'არაბული დამწერლობისთვის ოპტიმიზებული ფონტი RTL თამაშების ლოკალიზაციისთვის.',
    descriptionEn: 'Balanced sans-serif for Arabic right-to-left game localization.',
    previewText: 'ابدأ اللعبة · الإعدادات · متابعة',
    downloadVariants: [
      {
        weight: 400,
        style: 'normal',
        fileName: 'NotoSansArabic-Regular.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/notosansarabic/NotoSansArabic%5Bwdth%2Cwght%5D.ttf',
        format: 'ttf',
      },
    ],
  },
  {
    id: 'noto-sans-hebrew',
    family: 'Noto Sans Hebrew',
    category: 'sans-serif',
    scripts: ['hebrew'],
    georgianSupported: false,
    weights: [400, 500, 600, 700],
    styles: ['normal'],
    license: 'SIL Open Font License 1.1 (OFL)',
    redistributable: true,
    designer: 'Google Fonts',
    descriptionKa: 'ებრაული დამწერლობისთვის განკუთვნილი სუფთა სანს-სერიფი.',
    descriptionEn: 'Clean modern sans-serif designed for Hebrew game interfaces.',
    previewText: 'התחל משחק · הגדרות · המשך',
    downloadVariants: [
      {
        weight: 400,
        style: 'normal',
        fileName: 'NotoSansHebrew-Regular.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/notosanshebrew/NotoSansHebrew%5Bwdth%2Cwght%5D.ttf',
        format: 'ttf',
      },
    ],
  },
  {
    id: 'noto-sans-jp',
    family: 'Noto Sans JP',
    category: 'sans-serif',
    scripts: ['japanese', 'latin'],
    georgianSupported: false,
    weights: [400, 500, 700],
    styles: ['normal'],
    license: 'SIL Open Font License 1.1 (OFL)',
    redistributable: true,
    designer: 'Google Fonts',
    descriptionKa: 'იაპონური (Hiragana, Katakana, Kanji) ფონტი თამაშებისთვის.',
    descriptionEn: 'Comprehensive Japanese UI and subtitle font (Hiragana, Katakana, Kanji).',
    previewText: '新しいゲーム · 設定 · 続きから',
    downloadVariants: [
      {
        weight: 400,
        style: 'normal',
        fileName: 'NotoSansJP-Regular.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf',
        format: 'ttf',
      },
    ],
  },
  {
    id: 'noto-sans-kr',
    family: 'Noto Sans KR',
    category: 'sans-serif',
    scripts: ['korean', 'latin'],
    georgianSupported: false,
    weights: [400, 500, 700],
    styles: ['normal'],
    license: 'SIL Open Font License 1.1 (OFL)',
    redistributable: true,
    designer: 'Google Fonts',
    descriptionKa: 'კორეული (Hangul) ფონტი თანამედროვე UI დიზაინისთვის.',
    descriptionEn: 'Clean Korean Hangul sans-serif for menus, HUDs, and dialogue.',
    previewText: '새 게임 · 설정 · 이어하기',
    downloadVariants: [
      {
        weight: 400,
        style: 'normal',
        fileName: 'NotoSansKR-Regular.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/notosanskr/NotoSansKR%5Bwght%5D.ttf',
        format: 'ttf',
      },
    ],
  },
  {
    id: 'noto-sans-sc',
    family: 'Noto Sans SC',
    category: 'sans-serif',
    scripts: ['chinese-simplified', 'latin'],
    georgianSupported: false,
    weights: [400, 500, 700],
    styles: ['normal'],
    license: 'SIL Open Font License 1.1 (OFL)',
    redistributable: true,
    designer: 'Google Fonts',
    descriptionKa: 'გამარტივებული ჩინური (Simplified Chinese) ფონტი.',
    descriptionEn: 'Simplified Chinese sans-serif with clean stroke balance for game UI.',
    previewText: '开始游戏 · 设置 · 继续',
    downloadVariants: [
      {
        weight: 400,
        style: 'normal',
        fileName: 'NotoSansSC-Regular.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf',
        format: 'ttf',
      },
    ],
  },
  {
    id: 'noto-sans-tc',
    family: 'Noto Sans TC',
    category: 'sans-serif',
    scripts: ['chinese-traditional', 'latin'],
    georgianSupported: false,
    weights: [400, 500, 700],
    styles: ['normal'],
    license: 'SIL Open Font License 1.1 (OFL)',
    redistributable: true,
    designer: 'Google Fonts',
    descriptionKa: 'ტრადიციული ჩინური (Traditional Chinese) ფონტი.',
    descriptionEn: 'Traditional Chinese sans-serif for menus and dialogue boxes.',
    previewText: '開始遊戲 · 設定 · 繼續',
    downloadVariants: [
      {
        weight: 400,
        style: 'normal',
        fileName: 'NotoSansTC-Regular.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/notosanstc/NotoSansTC%5Bwght%5D.ttf',
        format: 'ttf',
      },
    ],
  },
  {
    id: 'noto-sans-devanagari',
    family: 'Noto Sans Devanagari',
    category: 'sans-serif',
    scripts: ['devanagari'],
    georgianSupported: false,
    weights: [400, 500, 700],
    styles: ['normal'],
    license: 'SIL Open Font License 1.1 (OFL)',
    redistributable: true,
    designer: 'Google Fonts',
    descriptionKa: 'ჰინდი / დევანაგარის დამწერლობის ფონტი.',
    descriptionEn: 'Devanagari script sans-serif supporting Hindi and related languages.',
    previewText: 'नया खेल · सेटिंग्स · जारी रखें',
    downloadVariants: [
      {
        weight: 400,
        style: 'normal',
        fileName: 'NotoSansDevanagari-Regular.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/notosansdevanagari/NotoSansDevanagari%5Bwdth%2Cwght%5D.ttf',
        format: 'ttf',
      },
    ],
  },
  {
    id: 'noto-sans-thai',
    family: 'Noto Sans Thai',
    category: 'sans-serif',
    scripts: ['thai'],
    georgianSupported: false,
    weights: [400, 500, 700],
    styles: ['normal'],
    license: 'SIL Open Font License 1.1 (OFL)',
    redistributable: true,
    designer: 'Google Fonts',
    descriptionKa: 'ტაილანდური დამწერლობის ფონტი.',
    descriptionEn: 'Crisp Thai script font designed for digital interfaces.',
    previewText: 'เริ่มเกมใหม่ · ตั้งค่า · เล่นต่อ',
    downloadVariants: [
      {
        weight: 400,
        style: 'normal',
        fileName: 'NotoSansThai-Regular.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/notosansthai/NotoSansThai%5Bwdth%2Cwght%5D.ttf',
        format: 'ttf',
      },
    ],
  },
  {
    id: 'jetbrains-mono',
    family: 'JetBrains Mono',
    category: 'monospace',
    scripts: ['latin', 'cyrillic', 'greek'],
    georgianSupported: false,
    weights: [400, 500, 700],
    styles: ['normal', 'italic'],
    license: 'SIL Open Font License 1.1 (OFL)',
    redistributable: true,
    designer: 'JetBrains',
    descriptionKa: 'მონოსიგანის ფონტი ტერმინალის, HUD კოდებისა და sci-fi თამაშებისთვის.',
    descriptionEn: 'Crisp monospace font for sci-fi terminals, debug HUDs, and technical readouts.',
    previewText: 'SYS://READY [0x4F2A] · 100% OK · Код доступа',
    downloadVariants: [
      {
        weight: 400,
        style: 'normal',
        fileName: 'JetBrainsMono-Regular.ttf',
        url: 'https://github.com/google/fonts/raw/main/ofl/jetbrainsmono/JetBrainsMono%5Bwght%5D.ttf',
        format: 'ttf',
      },
    ],
  },
];

export function filterGoogleFontsCatalog(params: {
  query?: string;
  script?: WritingScript | 'all';
  georgianOnly?: boolean;
  items?: GoogleFontCatalogItem[];
}): GoogleFontCatalogItem[] {
  const source = params.items ?? CURATED_GOOGLE_FONTS_CATALOG;
  const q = (params.query ?? '').trim().toLowerCase();
  const script = params.script ?? 'all';

  return source.filter((item) => {
    if (params.georgianOnly && !item.georgianSupported) return false;
    if (script !== 'all' && !item.scripts.includes(script)) return false;
    if (q) {
      const hay = `${item.family} ${item.category} ${item.designer} ${item.descriptionEn} ${item.descriptionKa} ${item.scripts.join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
