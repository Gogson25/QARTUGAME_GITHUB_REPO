export type WritingScript =
  | 'georgian'
  | 'latin'
  | 'cyrillic'
  | 'greek'
  | 'arabic'
  | 'hebrew'
  | 'japanese'
  | 'korean'
  | 'chinese-simplified'
  | 'chinese-traditional'
  | 'devanagari'
  | 'thai';

export interface LanguageCatalogEntry {
  code: string;
  baseCode: string;
  englishName: string;
  nativeName: string;
  georgianName: string;
  script: WritingScript;
  rtl?: boolean;
  aliases?: string[];
}

export const LANGUAGE_CATALOG: LanguageCatalogEntry[] = [
  { code: 'ka', baseCode: 'ka', englishName: 'Georgian', nativeName: 'ქართული', georgianName: 'ქართული', script: 'georgian', aliases: ['ka-ge', 'geo', 'kat', 'georgian'] },
  { code: 'ka-GE', baseCode: 'ka', englishName: 'Georgian (Georgia)', nativeName: 'ქართული (საქართველო)', georgianName: 'ქართული — საქართველო', script: 'georgian' },
  { code: 'en', baseCode: 'en', englishName: 'English', nativeName: 'English', georgianName: 'ინგლისური', script: 'latin', aliases: ['eng', 'en-us', 'en-gb', 'english', 'american', 'british'] },
  { code: 'en-US', baseCode: 'en', englishName: 'English (US)', nativeName: 'English (US)', georgianName: 'ინგლისური (აშშ)', script: 'latin' },
  { code: 'en-GB', baseCode: 'en', englishName: 'English (UK)', nativeName: 'English (UK)', georgianName: 'ინგლისური (ბრიტანეთი)', script: 'latin' },
  { code: 'de', baseCode: 'de', englishName: 'German', nativeName: 'Deutsch', georgianName: 'გერმანული', script: 'latin', aliases: ['deu', 'ger', 'de-de', 'german'] },
  { code: 'fr', baseCode: 'fr', englishName: 'French', nativeName: 'Français', georgianName: 'ფრანგული', script: 'latin', aliases: ['fra', 'fre', 'fr-fr', 'french'] },
  { code: 'es', baseCode: 'es', englishName: 'Spanish', nativeName: 'Español', georgianName: 'ესპანური', script: 'latin', aliases: ['spa', 'es-es', 'es-419', 'spanish'] },
  { code: 'es-419', baseCode: 'es', englishName: 'Spanish (Latin America)', nativeName: 'Español (Latinoamérica)', georgianName: 'ესპანური (ლათ. ამერიკა)', script: 'latin' },
  { code: 'it', baseCode: 'it', englishName: 'Italian', nativeName: 'Italiano', georgianName: 'იტალიური', script: 'latin', aliases: ['ita', 'it-it', 'italian'] },
  { code: 'pt', baseCode: 'pt', englishName: 'Portuguese', nativeName: 'Português', georgianName: 'პორტუგალიური', script: 'latin', aliases: ['por', 'portuguese'] },
  { code: 'pt-BR', baseCode: 'pt', englishName: 'Portuguese (Brazil)', nativeName: 'Português (Brasil)', georgianName: 'პორტუგალიური (ბრაზილია)', script: 'latin', aliases: ['brazilian'] },
  { code: 'pt-PT', baseCode: 'pt', englishName: 'Portuguese (Portugal)', nativeName: 'Português (Portugal)', georgianName: 'პორტუგალიური (პორტუგალია)', script: 'latin' },
  { code: 'nl', baseCode: 'nl', englishName: 'Dutch', nativeName: 'Nederlands', georgianName: 'ნიდერლანდური', script: 'latin', aliases: ['nld', 'dut', 'nl-nl', 'dutch'] },
  { code: 'pl', baseCode: 'pl', englishName: 'Polish', nativeName: 'Polski', georgianName: 'პოლონური', script: 'latin', aliases: ['pol', 'pl-pl', 'polish'] },
  { code: 'tr', baseCode: 'tr', englishName: 'Turkish', nativeName: 'Türkçe', georgianName: 'თურქული', script: 'latin', aliases: ['tur', 'tr-tr', 'turkish'] },
  { code: 'cs', baseCode: 'cs', englishName: 'Czech', nativeName: 'Čeština', georgianName: 'ჩეხური', script: 'latin', aliases: ['ces', 'cze', 'cs-cz', 'czech'] },
  { code: 'sk', baseCode: 'sk', englishName: 'Slovak', nativeName: 'Slovenčina', georgianName: 'სლოვაკური', script: 'latin', aliases: ['slk', 'sk-sk', 'slovak'] },
  { code: 'hu', baseCode: 'hu', englishName: 'Hungarian', nativeName: 'Magyar', georgianName: 'უნგრული', script: 'latin', aliases: ['hun', 'hu-hu', 'hungarian'] },
  { code: 'ro', baseCode: 'ro', englishName: 'Romanian', nativeName: 'Română', georgianName: 'რუმინული', script: 'latin', aliases: ['ron', 'ro-ro', 'romanian'] },
  { code: 'sv', baseCode: 'sv', englishName: 'Swedish', nativeName: 'Svenska', georgianName: 'შვედური', script: 'latin', aliases: ['swe', 'sv-se', 'swedish'] },
  { code: 'no', baseCode: 'no', englishName: 'Norwegian', nativeName: 'Norsk', georgianName: 'ნორვეგიული', script: 'latin', aliases: ['nb', 'nb-no', 'nn', 'norwegian'] },
  { code: 'da', baseCode: 'da', englishName: 'Danish', nativeName: 'Dansk', georgianName: 'დანიური', script: 'latin', aliases: ['dan', 'da-dk', 'danish'] },
  { code: 'fi', baseCode: 'fi', englishName: 'Finnish', nativeName: 'Suomi', georgianName: 'ფინური', script: 'latin', aliases: ['fin', 'fi-fi', 'finnish'] },
  { code: 'id', baseCode: 'id', englishName: 'Indonesian', nativeName: 'Bahasa Indonesia', georgianName: 'ინდონეზიური', script: 'latin', aliases: ['ind', 'id-id', 'indonesian'] },
  { code: 'vi', baseCode: 'vi', englishName: 'Vietnamese', nativeName: 'Tiếng Việt', georgianName: 'ვიეტნამური', script: 'latin', aliases: ['vie', 'vi-vn', 'vietnamese'] },
  { code: 'ru', baseCode: 'ru', englishName: 'Russian', nativeName: 'Русский', georgianName: 'რუსული', script: 'cyrillic', aliases: ['rus', 'ru-ru', 'russian'] },
  { code: 'uk', baseCode: 'uk', englishName: 'Ukrainian', nativeName: 'Українська', georgianName: 'უკრაინული', script: 'cyrillic', aliases: ['ukr', 'uk-ua', 'ukrainian'] },
  { code: 'bg', baseCode: 'bg', englishName: 'Bulgarian', nativeName: 'Български', georgianName: 'ბულგარული', script: 'cyrillic', aliases: ['bul', 'bg-bg', 'bulgarian'] },
  { code: 'sr', baseCode: 'sr', englishName: 'Serbian', nativeName: 'Српски', georgianName: 'სერბული', script: 'cyrillic', aliases: ['srp', 'sr-rs', 'serbian'] },
  { code: 'el', baseCode: 'el', englishName: 'Greek', nativeName: 'Ελληνικά', georgianName: 'ბერძნული', script: 'greek', aliases: ['ell', 'gre', 'el-gr', 'greek'] },
  { code: 'ar', baseCode: 'ar', englishName: 'Arabic', nativeName: 'العربية', georgianName: 'არაბული', script: 'arabic', rtl: true, aliases: ['ara', 'ar-sa', 'arabic'] },
  { code: 'he', baseCode: 'he', englishName: 'Hebrew', nativeName: 'עברית', georgianName: 'ებრაული', script: 'hebrew', rtl: true, aliases: ['heb', 'he-il', 'hebrew'] },
  { code: 'ja', baseCode: 'ja', englishName: 'Japanese', nativeName: '日本語', georgianName: 'იაპონური', script: 'japanese', aliases: ['jpn', 'jp', 'ja-jp', 'japanese'] },
  { code: 'ko', baseCode: 'ko', englishName: 'Korean', nativeName: '한국어', georgianName: 'კორეული', script: 'korean', aliases: ['kor', 'kr', 'ko-kr', 'korean'] },
  { code: 'zh-Hans', baseCode: 'zh', englishName: 'Chinese (Simplified)', nativeName: '简体中文', georgianName: 'ჩინური (გამარტივებული)', script: 'chinese-simplified', aliases: ['zh-cn', 'zh-sg', 'chs', 'schinese', 'zh'] },
  { code: 'zh-Hant', baseCode: 'zh', englishName: 'Chinese (Traditional)', nativeName: '繁體中文', georgianName: 'ჩინური (ტრადიციული)', script: 'chinese-traditional', aliases: ['zh-tw', 'zh-hk', 'cht', 'tchinese'] },
  { code: 'hi', baseCode: 'hi', englishName: 'Hindi', nativeName: 'हिन्दी', georgianName: 'ჰინდი', script: 'devanagari', aliases: ['hin', 'hi-in', 'hindi'] },
  { code: 'th', baseCode: 'th', englishName: 'Thai', nativeName: 'ไทย', georgianName: 'ტაილანდური', script: 'thai', aliases: ['tha', 'th-th', 'thai'] },
  { code: 'az', baseCode: 'az', englishName: 'Azerbaijani', nativeName: 'Azərbaycan', georgianName: 'აზერბაიჯანული', script: 'latin', aliases: ['aze', 'az-az'] },
  { code: 'hy', baseCode: 'hy', englishName: 'Armenian', nativeName: 'Հայերեն', georgianName: 'სომხური', script: 'latin', aliases: ['hye', 'arm', 'hy-am'] },
];

const BY_CODE_LOWER = new Map<string, LanguageCatalogEntry>();
const BY_ALIAS_LOWER = new Map<string, LanguageCatalogEntry>();
for (const entry of LANGUAGE_CATALOG) {
  BY_CODE_LOWER.set(entry.code.toLowerCase(), entry);
  if (entry.aliases) {
    for (const alias of entry.aliases) {
      BY_ALIAS_LOWER.set(alias.toLowerCase(), entry);
    }
  }
}

export function normalizeCultureCode(raw: string): string {
  const cleaned = raw.trim().replace(/_/g, '-');
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  const exact = BY_CODE_LOWER.get(lower);
  if (exact) return exact.code;
  // Preserve explicit regional BCP-47 culture codes (e.g. ja-JP, de-DE, fr-CA)
  const parts = cleaned.split('-');
  if (parts.length === 2 && /^[a-z]{2,3}$/i.test(parts[0]) && /^[a-z0-9]{2,4}$/i.test(parts[1])) {
    const base = parts[0].toLowerCase();
    const region = parts[1].length === 4
      ? parts[1][0].toUpperCase() + parts[1].slice(1).toLowerCase()
      : parts[1].toUpperCase();
    return `${base}-${region}`;
  }
  const alias = BY_ALIAS_LOWER.get(lower);
  if (alias) return alias.code;
  return cleaned;
}

export function lookupLanguageEntry(code: string): LanguageCatalogEntry | undefined {
  if (!code) return undefined;
  const normalized = normalizeCultureCode(code);
  const lower = normalized.toLowerCase();
  return (
    BY_CODE_LOWER.get(lower) ??
    BY_ALIAS_LOWER.get(lower) ??
    BY_CODE_LOWER.get(lower.split('-')[0])
  );
}

export function formatLanguageLabel(code: string, uiLang: 'ka' | 'en'): string {
  const entry = lookupLanguageEntry(code);
  if (!entry) return code;
  if (uiLang === 'ka') {
    return `${entry.georgianName} (${entry.nativeName} · ${code})`;
  }
  return `${entry.englishName} (${entry.nativeName} · ${code})`;
}

export function getPrimaryScriptForLanguage(code: string): WritingScript {
  return lookupLanguageEntry(code)?.script ?? 'latin';
}

export function detectScriptFromTextSample(sample: string): {
  script: WritingScript | 'unknown';
  suggestedLang: string | null;
  confidence: number;
} {
  if (!sample || !sample.trim()) {
    return { script: 'unknown', suggestedLang: null, confidence: 0 };
  }
  const counts: Record<WritingScript, number> = {
    georgian: 0,
    latin: 0,
    cyrillic: 0,
    greek: 0,
    arabic: 0,
    hebrew: 0,
    japanese: 0,
    korean: 0,
    'chinese-simplified': 0,
    'chinese-traditional': 0,
    devanagari: 0,
    thai: 0,
  };
  let totalLetters = 0;

  for (let i = 0; i < Math.min(sample.length, 4000); i += 1) {
    const code = sample.charCodeAt(i);
    if ((code >= 0x10a0 && code <= 0x10ff) || (code >= 0x1c90 && code <= 0x1cbf)) {
      counts.georgian += 1;
      totalLetters += 1;
    } else if ((code >= 0x3040 && code <= 0x309f) || (code >= 0x30a0 && code <= 0x30ff)) {
      counts.japanese += 1;
      totalLetters += 1;
    } else if (code >= 0xac00 && code <= 0xd7af) {
      counts.korean += 1;
      totalLetters += 1;
    } else if (code >= 0x4e00 && code <= 0x9fff) {
      counts['chinese-simplified'] += 1;
      totalLetters += 1;
    } else if (code >= 0x0400 && code <= 0x04ff) {
      counts.cyrillic += 1;
      totalLetters += 1;
    } else if (code >= 0x0370 && code <= 0x03ff) {
      counts.greek += 1;
      totalLetters += 1;
    } else if (code >= 0x0600 && code <= 0x06ff) {
      counts.arabic += 1;
      totalLetters += 1;
    } else if (code >= 0x0590 && code <= 0x05ff) {
      counts.hebrew += 1;
      totalLetters += 1;
    } else if (code >= 0x0900 && code <= 0x097f) {
      counts.devanagari += 1;
      totalLetters += 1;
    } else if (code >= 0x0e00 && code <= 0x0e7f) {
      counts.thai += 1;
      totalLetters += 1;
    } else if ((code >= 0x0041 && code <= 0x005a) || (code >= 0x0061 && code <= 0x007a) || (code >= 0x00c0 && code <= 0x024f)) {
      counts.latin += 1;
      totalLetters += 1;
    }
  }

  if (totalLetters === 0) {
    return { script: 'unknown', suggestedLang: null, confidence: 0 };
  }

  // Japanese mixes Hiragana/Katakana + Kanji — prefer Japanese if kana is present
  if (counts.japanese > 0 && counts.japanese / totalLetters >= 0.08) {
    return {
      script: 'japanese',
      suggestedLang: 'ja',
      confidence: Math.min(0.95, (counts.japanese + counts['chinese-simplified']) / totalLetters),
    };
  }

  let bestScript: WritingScript = 'latin';
  let bestCount = 0;
  for (const [script, count] of Object.entries(counts) as Array<[WritingScript, number]>) {
    if (count > bestCount) {
      bestCount = count;
      bestScript = script;
    }
  }

  const ratio = bestCount / totalLetters;
  const scriptToLang: Partial<Record<WritingScript, string>> = {
    georgian: 'ka',
    cyrillic: 'ru',
    greek: 'el',
    arabic: 'ar',
    hebrew: 'he',
    japanese: 'ja',
    korean: 'ko',
    'chinese-simplified': 'zh-Hans',
    devanagari: 'hi',
    thai: 'th',
  };

  return {
    script: bestScript,
    suggestedLang: scriptToLang[bestScript] ?? null,
    confidence: ratio,
  };
}

export const SCRIPT_LABELS: Record<WritingScript, { ka: string; en: string }> = {
  georgian: { ka: 'ქართული', en: 'Georgian' },
  latin: { ka: 'ლათინური', en: 'Latin' },
  cyrillic: { ka: 'კირილიცა', en: 'Cyrillic' },
  greek: { ka: 'ბერძნული', en: 'Greek' },
  arabic: { ka: 'არაბული', en: 'Arabic' },
  hebrew: { ka: 'ებრაული', en: 'Hebrew' },
  japanese: { ka: 'იაპონური', en: 'Japanese' },
  korean: { ka: 'კორეული', en: 'Korean' },
  'chinese-simplified': { ka: 'ჩინური (გამარტ.)', en: 'Chinese (Simplified)' },
  'chinese-traditional': { ka: 'ჩინური (ტრად.)', en: 'Chinese (Traditional)' },
  devanagari: { ka: 'დევანაგარი', en: 'Devanagari' },
  thai: { ka: 'ტაილანდური', en: 'Thai' },
};
