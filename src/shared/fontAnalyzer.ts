import type { ReplacementFont, TranslationEntry } from './types.js';
import type { FontInspectionResult } from './parsers/fontInspector.js';

export const GEORGIAN_MKHEDRULI = 'აბგდევზთიკლმნოპჟრსტუფქღყშჩცძწჭხჯჰ';
export const GEORGIAN_MTAVRULI = 'ᲐᲑᲒᲓᲔᲕᲖᲗᲘᲙᲚᲛᲜᲝᲞᲟᲠᲡᲢᲣᲤᲥᲦᲧᲨᲩᲪᲫᲬᲭᲮᲯᲰ';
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
    notesKa: 'კარგი თავსებადობა სიმბოლოებთან, მაგრამ არ შეიცავს თანამედროვე მთავრულს (U+1C90–U+1CBF) — UE5 ToUpper() სათაურებსა და სუბტიტრებში შეიძლება უჩინარი ან X სიმბოლოები გამოჩნდეს. ამჯობინეთ Noto Sans Georgian ან FiraGO.',
    notesEn: 'Wide symbol compatibility, but lacks modern Mtavruli uppercase (U+1C90–U+1CBF) — UE5 ToUpper() titles and subtitles may render blank or fallback X glyphs. Prefer Noto Sans Georgian or FiraGO.',
  },
];

export interface GlyphCoverageResult {
  totalUniqueChars: number;
  supportedCount: number;
  missingChars: string[];
  coveragePct: number;
  supportsAllGeorgianLetters: boolean;
}

/**
 * Extracts only actually translated strings from project entries when present so font compatibility
 * checks measure real Georgian/mixed localized text rather than untranslated English source lines.
 */
export function extractTranslatedProjectTexts(entries: Array<Pick<TranslationEntry, 'translatedText' | 'sourceText'>>): string[] {
  const translatedOnly = entries
    .map((e) => e.translatedText?.trim() ?? '')
    .filter((t) => t.length > 0);
  if (translatedOnly.length > 0) return translatedOnly;
  return entries.map((e) => e.sourceText).filter((t) => Boolean(t && t.trim().length > 0));
}

export interface LiveProjectCharSummary {
  totalUniqueChars: number;
  supportedCharsCount: number;
  missingChars: string[];
  coveragePct: number | null;
  hasMtavruliCharsInProject: boolean;
  mtavruliSupported: boolean;
  mkhedruliSupported: boolean;
  affectedEntriesCount: number;
  replacementCharEntriesCount: number;
}

/**
 * Computes live project-specific character compatibility from current translation entries
 * against a parsed FontInspectionResult without relying on stale import-time snapshots.
 */
export function evaluateLiveProjectCharCoverage(
  entries: Array<Pick<TranslationEntry, 'translatedText' | 'sourceText'>>,
  inspection?: FontInspectionResult | null,
): LiveProjectCharSummary {
  const translated = entries.filter((e) => (e.translatedText?.trim().length ?? 0) > 0);
  const targetTexts = translated.length > 0 ? translated.map((e) => e.translatedText) : [];
  const replacementCharEntriesCount = translated.filter((e) => e.translatedText.includes('\uFFFD')).length;

  const uniqueChars = new Set<string>();
  let hasMtavruliCharsInProject = false;
  for (const text of targetTexts) {
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp === undefined || cp <= 0x20 || cp === 0x0a || cp === 0x0d || cp === 0x09) continue;
      uniqueChars.add(ch);
      if (cp >= 0x1c90 && cp <= 0x1cbf) hasMtavruliCharsInProject = true;
    }
  }

  if (!inspection || !inspection.valid) {
    return {
      totalUniqueChars: uniqueChars.size,
      supportedCharsCount: 0,
      missingChars: [],
      coveragePct: null,
      hasMtavruliCharsInProject,
      mtavruliSupported: false,
      mkhedruliSupported: false,
      affectedEntriesCount: 0,
      replacementCharEntriesCount,
    };
  }

  const missingKnown = new Set<string>(inspection.projectMissingChars ?? []);
  for (const r of inspection.ranges) {
    for (const mc of r.missingChars) missingKnown.add(mc);
  }
  for (const mc of inspection.missingLatin ?? []) missingKnown.add(mc);
  for (const mc of inspection.missingDigits ?? []) missingKnown.add(mc);
  for (const mc of inspection.missingPunctuation ?? []) missingKnown.add(mc);

  const missingFromProject: string[] = [];
  for (const ch of uniqueChars) {
    const cp = ch.codePointAt(0) ?? 0;
    if (missingKnown.has(ch)) {
      missingFromProject.push(ch);
      continue;
    }
    if (cp >= 0x1c90 && cp <= 0x1cbf && !inspection.mtavruliComplete) {
      missingFromProject.push(ch);
    } else if (cp >= 0x10d0 && cp <= 0x10ff && !inspection.mkhedruliComplete) {
      missingFromProject.push(ch);
    }
  }

  let affectedEntriesCount = 0;
  if (missingFromProject.length > 0) {
    const missSet = new Set(missingFromProject);
    for (const e of translated) {
      for (const ch of e.translatedText) {
        if (missSet.has(ch)) {
          affectedEntriesCount += 1;
          break;
        }
      }
    }
  }

  const totalUniqueChars = uniqueChars.size;
  const coveragePct =
    totalUniqueChars > 0
      ? Math.round(((totalUniqueChars - missingFromProject.length) / totalUniqueChars) * 100)
      : inspection.projectCoveragePct ?? (inspection.mkhedruliComplete ? 100 : inspection.overallGeorgianPct);

  return {
    totalUniqueChars,
    supportedCharsCount: Math.max(0, totalUniqueChars - missingFromProject.length),
    missingChars: missingFromProject.slice(0, 60),
    coveragePct,
    hasMtavruliCharsInProject,
    mtavruliSupported: inspection.mtavruliComplete,
    mkhedruliSupported: inspection.mkhedruliComplete,
    affectedEntriesCount,
    replacementCharEntriesCount,
  };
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
