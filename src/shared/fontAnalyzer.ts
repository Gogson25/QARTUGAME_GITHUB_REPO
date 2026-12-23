import type { ReplacementFont } from './types';

export const GEORGIAN_MKHEDRULI = 'აბგდევზთიკლმნოპჟრსტუფქღყშჩცძწჭხჯჰ';
export const GEORGIAN_PUNCTUATION = '„“—–…!?.,:;()[]-';
export const GEORGIAN_NUMERALS = '0123456789';

export const CURATED_GEORGIAN_FONTS: ReplacementFont[] = [
  {
    id: 'noto-sans-georgian',
    name: 'Noto Sans Georgian',
    familyCss: '"Noto Sans Georgian", sans-serif',
    weightRange: '400–700',
    styleType: 'sans',
    license: 'SIL Open Font License 1.1',
    redistributable: true,
    bundled: true,
    supportedRanges: ['Georgian Mkhedruli', 'Georgian Mtavruli', 'Latin Basic', 'Digits', 'Punctuation'],
    georgianCoveragePct: 100,
    sourceUrl: 'https://fonts.google.com/noto/specimen/Noto+Sans+Georgian',
    notesKa: 'სუფთა, მკაფიო ფონტი ინტერფეისისა და სუბტიტრებისთვის. სრული ქართული მხედრული და მთავრული დაფარვა.',
    notesEn: 'Crisp, legible sans-serif ideal for UI and subtitles with full Georgian Mkhedruli and Mtavruli coverage.',
  },
  {
    id: 'noto-serif-georgian',
    name: 'Noto Serif Georgian',
    familyCss: '"Noto Serif Georgian", serif',
    weightRange: '400–700',
    styleType: 'serif',
    license: 'SIL Open Font License 1.1',
    redistributable: true,
    bundled: true,
    supportedRanges: ['Georgian Mkhedruli', 'Georgian Mtavruli', 'Latin Basic', 'Digits', 'Punctuation'],
    georgianCoveragePct: 100,
    sourceUrl: 'https://fonts.google.com/noto/specimen/Noto+Serif+Georgian',
    notesKa: 'კლასიკური სერიფული ფონტი ფენტეზი, RPG და ისტორიული თამაშების დიალოგებისა და დოკუმენტებისთვის.',
    notesEn: 'Classic serif ideal for fantasy, RPG, and historical narrative text.',
  },
  {
    id: 'firago-georgian',
    name: 'FiraGO',
    familyCss: '"Noto Sans Georgian", "Plus Jakarta Sans", sans-serif',
    weightRange: '300–800',
    styleType: 'sans',
    license: 'SIL Open Font License 1.1',
    redistributable: true,
    bundled: false,
    supportedRanges: ['Georgian Mkhedruli', 'Georgian Mtavruli', 'Latin Extended', 'Cyrillic', 'Digits'],
    georgianCoveragePct: 100,
    sourceUrl: 'https://bboxtype.com/typefaces/FiraGO/',
    notesKa: 'მოდერნული ტექნიკური ფონტი Sci-Fi და თანამედროვე UI-სთვის. იმპორტის შემდეგ სრულად თავსებადია OFL ლიცენზიით.',
    notesEn: 'Modern geometric humanist sans great for sci-fi and clean UI. Available under SIL OFL 1.1.',
  },
  {
    id: 'dejavu-sans-georgian',
    name: 'DejaVu Sans',
    familyCss: '"Noto Sans Georgian", sans-serif',
    weightRange: '400–700',
    styleType: 'sans',
    license: 'Bitstream Vera / DejaVu License',
    redistributable: true,
    bundled: false,
    supportedRanges: ['Georgian Mkhedruli', 'Latin Extended', 'Symbols'],
    georgianCoveragePct: 91,
    sourceUrl: 'https://dejavu-fonts.github.io/',
    notesKa: 'კარგი თავსებადობა სიმბოლოებთან, მაგრამ არ შეიცავს სრულ თანამედროვე მთავრულს.',
    notesEn: 'Wide symbol compatibility; lacks full modern Mtavruli uppercase coverage.',
  },
];

export interface GlyphCoverageResult {
  totalUniqueChars: number;
  supportedCount: number;
  missingChars: string[];
  coveragePct: number;
  supportsAllGeorgianLetters: boolean;
}

export function analyzeProjectGlyphCoverage(
  texts: string[],
  font: ReplacementFont | null,
  hasGeorgianSupport = true,
): GlyphCoverageResult {
  const uniqueChars = new Set<string>();
  for (const text of texts) {
    for (const ch of text) {
      if (ch.trim().length === 0) continue;
      uniqueChars.add(ch);
    }
  }

  for (const ch of GEORGIAN_MKHEDRULI) {
    uniqueChars.add(ch);
  }

  const missingChars: string[] = [];
  for (const ch of uniqueChars) {
    const code = ch.charCodeAt(0);
    const isGeorgianMkhedruli = code >= 0x10d0 && code <= 0x10ff;
    const isGeorgianMtavruli = code >= 0x1c90 && code <= 0x1cbf;

    if (font?.inspection?.valid) {
      if (font.inspection.projectMissingChars.includes(ch)) {
        missingChars.push(ch);
        continue;
      }
      if (isGeorgianMkhedruli && !font.inspection.mkhedruliComplete) {
        const range = font.inspection.ranges.find((r) => r.id === 'basic');
        if (range?.missingChars.includes(ch)) missingChars.push(ch);
      } else if (isGeorgianMtavruli && !font.inspection.mtavruliComplete) {
        const range = font.inspection.ranges.find((r) => r.id === 'extended');
        if (range?.missingChars.includes(ch)) missingChars.push(ch);
      }
      continue;
    }

    if (!hasGeorgianSupport && (isGeorgianMkhedruli || isGeorgianMtavruli)) {
      missingChars.push(ch);
    } else if (font && font.georgianCoveragePct < 100 && isGeorgianMtavruli) {
      missingChars.push(ch);
    }
  }

  const totalUniqueChars = uniqueChars.size;
  const supportedCount = totalUniqueChars - missingChars.length;
  const coveragePct = totalUniqueChars > 0 ? Math.round((supportedCount / totalUniqueChars) * 100) : 100;
  const supportsAllGeorgianLetters = missingChars.every((ch) => {
    const code = ch.charCodeAt(0);
    return !(code >= 0x10d0 && code <= 0x10ff);
  });

  return {
    totalUniqueChars,
    supportedCount,
    missingChars: missingChars.slice(0, 60),
    coveragePct,
    supportsAllGeorgianLetters,
  };
}
