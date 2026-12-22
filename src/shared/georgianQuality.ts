import type {
  BenchmarkCase,
  CharacterProfile,
  GlossaryTerm,
  TranslationEntry,
  TranslationMemoryEntry,
  TranslationMode,
  ValidationIssue,
} from './types';
import { validateTokenPreservation } from './tokenProtector';

export const GEORGIAN_CHAR_REGEX = /[\u10D0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/;
export const CYRILLIC_CHAR_REGEX = /[\u0400-\u04FF]/;

export function stripProtectedSyntax(text: string): string {
  return text
    .replace(/\\u[0-9a-fA-F]{4}|\\[nrt\\]/g, ' ')
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9_.:=-]*(?:\s+[^<>]*)?\/?>|<\/>/g, ' ')
    .replace(/\$\{[a-zA-Z0-9_.]+\}|\$[A-Z][A-Z0-9_]{1,}/g, ' ')
    .replace(/\{[a-zA-Z0-9_.:,\-\s]+\}/g, ' ')
    .replace(/\[[A-Z0-9_]{2,}(?::[A-Za-z0-9_]+)?\]/g, ' ')
    .replace(/%[0-9]*\$?[+#0\- ]*[0-9]*(?:\.[0-9]+)?[sdifuxXeEgG]|%%/g, ' ')
    .trim();
}

export function getGeorgianRatio(text: string): number {
  const cleaned = stripProtectedSyntax(text);
  const letters = cleaned.match(/[\p{L}]/gu) ?? [];
  if (letters.length === 0) return 1;
  const georgianCount = letters.filter((ch) => GEORGIAN_CHAR_REGEX.test(ch)).length;
  return georgianCount / letters.length;
}

export function validateTranslationEntry(
  entry: Pick<TranslationEntry, 'sourceText' | 'translatedText' | 'status' | 'maxLength'>,
  glossary: GlossaryTerm[] = [],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const source = entry.sourceText;
  const target = entry.translatedText;

  if (entry.status === 'unchanged' || entry.status === 'skipped') {
    return issues;
  }

  if (!target.trim()) {
    if (entry.status !== 'untranslated') {
      issues.push({
        code: 'empty_translation',
        severity: 'warning',
        messageKa: 'თარგმანის ველი ცარიელია.',
        messageEn: 'Translation field is empty.',
      });
    }
    return issues;
  }

  const tokenResult = validateTokenPreservation(source, target);
  issues.push(...tokenResult.issues);

  const cleanedSource = stripProtectedSyntax(source);
  const cleanedTarget = stripProtectedSyntax(target);
  if (cleanedSource.length > 3 && cleanedSource.toLowerCase() === cleanedTarget.toLowerCase()) {
    issues.push({
      code: 'untranslated_same',
      severity: 'warning',
      messageKa: 'თარგმანი იდენტურია ორიგინალისა — შესაძლოა არ გადაითარგმნა.',
      messageEn: 'Translation is identical to source text.',
    });
  }

  if (CYRILLIC_CHAR_REGEX.test(target) && !CYRILLIC_CHAR_REGEX.test(source)) {
    issues.push({
      code: 'cyrillic_leak',
      severity: 'warning',
      messageKa: 'აღმოჩენილია კირილიცას სიმბოლოები ქართულ თარგმანში.',
      messageEn: 'Unexpected Cyrillic characters detected in Georgian text.',
    });
  }

  const letterCount = (cleanedTarget.match(/[\p{L}]/gu) ?? []).length;
  if (letterCount >= 4 && getGeorgianRatio(target) < 0.45) {
    issues.push({
      code: 'low_georgian_ratio',
      severity: 'warning',
      messageKa: 'ტექსტში ქართული ასოების წილი დაბალია.',
      messageEn: 'Low proportion of Georgian characters detected.',
    });
  }

  const limit = entry.maxLength ?? (source.length > 10 ? Math.ceil(source.length * 1.9) : 28);
  if (cleanedTarget.length > limit && cleanedSource.length > 0) {
    issues.push({
      code: 'length_overflow',
      severity: 'info',
      messageKa: `თარგმანი გრძელია (${cleanedTarget.length} / რეკომ. ${limit} სიმბოლო) — შეამოწმეთ UI განლაგება.`,
      messageEn: `Translation is lengthy (${cleanedTarget.length} / rec. ${limit} chars) — check UI fit.`,
    });
  }

  const lowerSource = source.toLowerCase();
  for (const term of glossary) {
    if (!term.locked) continue;
    if (lowerSource.includes(term.sourceTerm.toLowerCase())) {
      const targetLower = target.toLowerCase();
      const allowed = [term.targetTerm, ...term.alternatives].map((t) => t.toLowerCase());
      const matchesRoot = allowed.some((a) => targetLower.includes(a.slice(0, Math.max(3, a.length - 2))));
      if (!matchesRoot) {
        issues.push({
          code: 'glossary_mismatch',
          severity: 'warning',
          messageKa: `ტერმინი „${term.sourceTerm}“ ლექსიკონში დაფიქსირებულია როგორც „${term.targetTerm}“.`,
          messageEn: `Locked term "${term.sourceTerm}" expects "${term.targetTerm}".`,
        });
      }
    }
  }

  return issues;
}

export interface TranslationMemoryMatch {
  entry: TranslationMemoryEntry;
  similarityPct: number;
  exact: boolean;
}

function normalizeForMatch(s: string): string {
  return stripProtectedSyntax(s)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const row = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) row[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    let prev = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const val = Math.min(row[j] + 1, prev + 1, row[j - 1] + cost);
      row[j - 1] = prev;
      prev = val;
    }
    row[b.length] = prev;
  }
  return row[b.length];
}

export function findTranslationMemoryMatches(
  sourceText: string,
  tmEntries: TranslationMemoryEntry[],
  limit = 5,
  minSimilarityPct = 45,
): TranslationMemoryMatch[] {
  const normSource = normalizeForMatch(sourceText);
  if (!normSource) return [];

  const scored: TranslationMemoryMatch[] = [];
  for (const entry of tmEntries) {
    const normCandidate = normalizeForMatch(entry.sourceText);
    if (!normCandidate) continue;

    if (entry.sourceText.trim() === sourceText.trim()) {
      scored.push({ entry, similarityPct: 100, exact: true });
      continue;
    }

    const maxLen = Math.max(normSource.length, normCandidate.length);
    if (maxLen > 240) continue;
    const dist = levenshtein(normSource, normCandidate);
    const pct = Math.round(((maxLen - dist) / maxLen) * 100);
    if (pct >= minSimilarityPct) {
      scored.push({ entry, similarityPct: pct, exact: normSource === normCandidate });
    }
  }

  return scored.sort((a, b) => b.similarityPct - a.similarityPct).slice(0, limit);
}

const MODE_INSTRUCTIONS: Record<TranslationMode, string> = {
  natural:
    'რეჟიმი: ბუნებრივი თარგმანი. მთავარი პრიორიტეტია ცოცხალი, გამართული, მშობლიური ქართული — თითქოს ტექსტი თავიდანვე ქართულად დაიწერა.',
  cinematic:
    'რეჟიმი: კინემატოგრაფიული ლოკალიზაცია. შეინარჩუნე დრამატული წონა, ტემპი, ემოციური სიმძაფრე და ქვეტექსტი გამომხატველ ქართულში.',
  contextual:
    'რეჟიმი: კონტექსტური თარგმანი. მაქსიმალურად გაითვალისწინე წინა/შემდეგი რეპლიკები, სცენის ატმოსფერო, მოსაუბრის ხასიათი და ურთიერთობა თანამოსაუბრესთან.',
  literary:
    'რეჟიმი: მხატვრული ლოკალიზაცია. გადათარგმნე იდიომები, იუმორი, სარკაზმი და კულტურული რეფერენსები ბუნებრივი ქართული ეკვივალენტებით აზრის დაუკარგავად.',
  ui: 'რეჟიმი: ინტერფეისი (UI). გამოიყენე მაქსიმალურად მოკლე, მკაფიო, ლაკონიური ქართული ფორმულირება მენიუსა და ღილაკებისთვის.',
  manual: '',
};

export function buildLocalAIPrompt(params: {
  gameTitle?: string;
  sourceText: string;
  maskedText: string;
  mode?: TranslationMode;
  profile: string;
  gameInstructions: string;
  speaker?: string;
  characterProfile?: CharacterProfile;
  previousLine?: string;
  nextLine?: string;
  contextNote?: string;
  glossary: GlossaryTerm[];
  tmHint?: string;
}): { systemPrompt: string; userPrompt: string } {
  const activeGlossary = params.glossary
    .filter((g) => params.sourceText.toLowerCase().includes(g.sourceTerm.toLowerCase()))
    .slice(0, 15)
    .map((g) => `"${g.sourceTerm}" -> "${g.targetTerm}"${g.locked ? ' (სავალდებულო)' : ''}`)
    .join('\n');

  const mode = params.mode ?? 'contextual';

  const systemPrompt = [
    'შენ ხარ გამოცდილი ქართველი თამაშების ლოკალიზატორი.',
    'თარგმნე ტექსტი ბუნებრივ, ჟღერად ქართულ ენაზე.',
    'არ თარგმნო სიტყვასიტყვით. მოერიდე ინგლისურ და რუსულ კალკებს, არაბუნებრივ ოფიციოზს და კირილიცას.',
    'კატეგორიულად არ შეცვალო, არ წაშალო, არ გააორმაგო და არ დაამატო დაცული მარკერები ფორმატით ⟦QG_0⟧, ⟦QG_1⟧ და ა.შ.',
    'დააბრუნე მხოლოდ საბოლოო ქართული თარგმანი ყოველგვარი კომენტარის, ბრჭყალების ან ახსნა-განმარტების გარეშე.',
    MODE_INSTRUCTIONS[mode],
    `სტილის პროფილი: ${params.profile}`,
    params.gameTitle ? `თამაში: ${params.gameTitle}` : '',
    params.gameInstructions ? `თამაშის სტილისტური ინსტრუქცია: ${params.gameInstructions}` : '',
    activeGlossary ? `ლექსიკონის ტერმინები:\n${activeGlossary}` : '',
    params.tmHint ? `მსგავსი დადასტურებული თარგმანი (მხოლოდ ცნობისთვის): ${params.tmHint}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const charDetails = params.characterProfile
    ? `პერსონაჟი: ${params.characterProfile.name} | როლი: ${params.characterProfile.role} | ხასიათი: ${params.characterProfile.personality} | ფორმალურობა: ${params.characterProfile.formality} | მეტყველება: ${params.characterProfile.speechStyle}`
    : params.speaker
      ? `მოსაუბრე: ${params.speaker}`
      : '';

  const contextParts = [
    charDetails,
    params.contextNote ? `კონტექსტი: ${params.contextNote}` : '',
    params.previousLine ? `წინა რეპლიკა: ${params.previousLine}` : '',
    params.nextLine ? `შემდეგი რეპლიკა: ${params.nextLine}` : '',
    `სათარგმნი ტექსტი:\n${params.maskedText}`,
  ].filter(Boolean);

  return {
    systemPrompt,
    userPrompt: contextParts.join('\n'),
  };
}

/**
 * Standard Georgian localization benchmark prompt suite (NOT fake game library data).
 * Used strictly in the AI Model Benchmark screen to compare real installed Ollama models side-by-side.
 */
export const GEORGIAN_BENCHMARK_CASES: BenchmarkCase[] = [
  {
    id: 'bench-humor',
    category: 'Humor / Sarcasm',
    speaker: 'Scout',
    sourceText: "Oh brilliant, the ancient bridge just collapsed. Don't tell me that was our shortcut.",
    contextNote: 'Sarcastic remark after a plan fails; needs natural Georgian irony.',
    expectedTokens: [],
  },
  {
    id: 'bench-tokens',
    category: 'Token Preservation',
    speaker: 'System',
    sourceText: 'Hello {PlayerName}, you picked up %dx <color=gold>[ITEM_SHIELD]</>.\\nPress $KEY_INV to open Inventory.',
    contextNote: 'Must preserve every placeholder, markup tag, and escape exactly.',
    expectedTokens: ['{PlayerName}', '%d', '<color=gold>', '[ITEM_SHIELD]', '</>', '\\n', '$KEY_INV'],
  },
  {
    id: 'bench-idiom',
    category: 'Idiom / Literary',
    speaker: 'Veteran',
    sourceText: "Keep your chin up, kid. We're not out of the woods yet, but we're still breathing.",
    contextNote: 'Avoid literal translation of "chin up" and "out of the woods".',
    expectedTokens: [],
  },
  {
    id: 'bench-ui',
    category: 'Concise UI',
    speaker: 'UI',
    sourceText: 'Resume Game',
    contextNote: 'Short main-menu button label.',
    expectedTokens: [],
  },
];
