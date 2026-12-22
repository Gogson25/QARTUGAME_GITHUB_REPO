import type {
  CharacterProfile,
  GeminiBatchEntryInput,
  GeminiModelInfo,
  GeminiReviewResult,
  GlossaryTerm,
  TranslationMode,
} from './types.js';

export const GEMINI_PRIVACY_NOTICE_EN =
  'Only the extracted dialogue and UI text entries you choose to translate (plus relevant speaker/glossary context) are sent to Google Gemini for translation. Full game archives (.pak/.utoc/.ucas) are never uploaded.';

export const GEMINI_PRIVACY_NOTICE_KA =
  'თარგმნისთვის Google Gemini-ში იგზავნება მხოლოდ თქვენ მიერ არჩეული ტექსტური სტრიქონები (და შესაბამისი მოსაუბრის/ლექსიკონის კონტექსტი). სრული თამაშის არქივები (.pak/.utoc/.ucas) არასოდეს იტვირთება.';

export const GEMINI_DEFAULT_MODEL = 'gemini-3.8-flash';

export const DEFAULT_GEMINI_FALLBACK_ORDER: Array<{ id: string; enabled: boolean }> = [
  { id: 'gemini-4-argon', enabled: true },
  { id: 'gemini-3.8-flash', enabled: true },
  { id: 'gemini-3.5-flash-lite', enabled: true },
  { id: 'gemini-helium', enabled: true },
];

export const GEMINI_CANDIDATE_MODELS: Array<{
  id: string;
  displayName: string;
  role: GeminiModelInfo['role'];
  descriptionEn: string;
  descriptionKa: string;
  requiresPaidKey: boolean;
  recommended: boolean;
}> = [
  {
    id: 'gemini-4-argon',
    displayName: 'Gemini 4 Argon',
    role: 'narrative',
    descriptionEn:
      'Preferred high-quality candidate for complex narrative dialogue, humor, idioms, and natural Georgian localization.',
    descriptionKa:
      'უმაღლესი ხარისხის კანდიდატი რთული სიუჟეტური დიალოგებისთვის, იუმორის, იდიომების და ბუნებრივი ქართული ლოკალიზაციისთვის.',
    requiresPaidKey: true,
    recommended: true,
  },
  {
    id: 'gemini-3.8-flash',
    displayName: 'Gemini 3.8 Flash',
    role: 'balanced',
    descriptionEn:
      'Efficient, balanced model ideal for large game localization projects with tens of thousands of strings.',
    descriptionKa:
      'ეფექტური და დაბალანსებული მოდელი დიდი თამაშების ათასობით სტრიქონის სათარგმნად.',
    requiresPaidKey: false,
    recommended: false,
  },
  {
    id: 'gemini-3.5-flash-lite',
    displayName: 'Gemini 3.5 Flash Lite',
    role: 'fast',
    descriptionEn:
      'Fast, high-throughput Gemini Flash Lite model ideal for UI strings and quota fallback.',
    descriptionKa:
      'სწრაფი და მაღალი გამტარუნარიანობის Flash Lite მოდელი UI სტრიქონებისა და ავტომატური რეზერვისთვის.',
    requiresPaidKey: false,
    recommended: false,
  },
  {
    id: 'gemini-helium',
    displayName: 'Gemini Helium',
    role: 'fast',
    descriptionEn:
      'Lightweight fallback Gemini model — enabled when your connected API account supports it.',
    descriptionKa:
      'მსუბუქი სარეზერვო Gemini მოდელი — გამოიყენება მაშინ, როცა თქვენს API ანგარიშს აქვს მასზე წვდომა.',
    requiresPaidKey: false,
    recommended: false,
  },
];

export const GEMINI_TEST_SAMPLE =
  "Oh brilliant, the ancient bridge just collapsed. Don't tell me that was our shortcut.";

export const MODE_GUIDANCE: Record<TranslationMode, string> = {
  natural:
    'MODE: Natural Game Localization — Prioritize fluent, living, idiomatic Georgian that sounds written natively in Georgian. Rewrite English sentence structure whenever literal order sounds awkward.',
  cinematic:
    'MODE: Cinematic Localization — Preserve dramatic weight, pacing, emotional intensity, subtext, and cinematic dialogue rhythm in expressive Georgian.',
  contextual:
    'MODE: Contextual Dialogue — Heavily rely on speaker personality, relationships, scene context, and surrounding lines so tone and formality fit the exact moment.',
  literary:
    'MODE: Literary / Idiomatic Localization — Adapt idioms, sarcasm, humor, wordplay, and cultural references into natural Georgian equivalents without losing meaning.',
  ui:
    'MODE: UI Localization — Use concise, clear, scannable Georgian suited for buttons, HUD labels, menus, and notifications. Avoid wordy explanations.',
  manual: 'MODE: Manual (AI disabled).',
};

export function buildGeminiTranslationSystemPrompt(params: {
  gameTitle?: string;
  mode: TranslationMode;
  profile: string;
  gameInstructions?: string;
  glossary: GlossaryTerm[];
  characters: CharacterProfile[];
  approvedExamples?: Array<{ sourceText: string; targetText: string; speaker?: string }>;
}): string {
  const glossaryLines = params.glossary
    .slice(0, 80)
    .map((g) => {
      const alt = g.alternatives.length ? ` (alt: ${g.alternatives.join(', ')})` : '';
      const lock = g.locked ? ' [LOCKED]' : '';
      return `- "${g.sourceTerm}" => "${g.targetTerm}"${alt}${lock}${g.context ? ` — ${g.context}` : ''}`;
    })
    .join('\n');

  const charLines = params.characters
    .slice(0, 40)
    .map((c) => {
      const parts = [
        `Name: ${c.name}`,
        c.role ? `Role: ${c.role}` : '',
        c.gender !== 'unknown' ? `Gender: ${c.gender}` : '',
        `Formality: ${c.formality}`,
        c.personality ? `Personality: ${c.personality}` : '',
        c.speechStyle ? `Speech style: ${c.speechStyle}` : '',
        c.relationships ? `Relationships: ${c.relationships}` : '',
        c.commonExpressions.length ? `Expressions: ${c.commonExpressions.join(' | ')}` : '',
      ].filter(Boolean);
      return `- ${parts.join(' | ')}`;
    })
    .join('\n');

  const exampleLines = (params.approvedExamples ?? [])
    .slice(0, 12)
    .map((ex) => `- ${ex.speaker ? `[${ex.speaker}] ` : ''}"${ex.sourceText}" => "${ex.targetText}"`)
    .join('\n');

  return [
    'You are a senior Georgian video game localization director and native Georgian translator.',
    'Translate every game string into natural, authentic, publication-grade Georgian (ქართული ენა).',
    '',
    'ABSOLUTE LOCALIZATION PRINCIPLES (priority order):',
    '1. Preserve exact meaning, intent, and subtext — never add filler or drop crucial details.',
    '2. Natural Georgian grammar, morphology, cases, verb agreement, and idiomatic word order.',
    '3. Match each character’s voice, age, formality, humor, sarcasm, slang, aggression, or tenderness.',
    '4. Adapt English idioms, irony, jokes, and wordplay into natural Georgian equivalents — NEVER translate idioms word-for-word.',
    '5. Avoid robotic literal calques, stiff bureaucratic Georgian for casual dialogue, and any Cyrillic characters.',
    '6. Use natural Georgian punctuation (quotes „…“, dashes, commas) appropriate to spoken or UI text.',
    '7. Keep terminology strictly consistent with the project glossary and approved examples.',
    '8. STRICT TOKEN PROTECTION: Preserve every masked placeholder token (⟦QG_0⟧, ⟦QG_1⟧, etc.) EXACTLY as given — never translate, delete, reorder inconsistently, duplicate, alter spacing inside, or invent tokens.',
    '',
    MODE_GUIDANCE[params.mode] || MODE_GUIDANCE.natural,
    `Style profile: ${params.profile || 'Natural Georgian'}`,
    params.gameTitle ? `Game title: ${params.gameTitle}` : '',
    params.gameInstructions?.trim() ? `Project-specific instructions:\n${params.gameInstructions.trim()}` : '',
    charLines ? `Character profiles (maintain consistent voice throughout the game):\n${charLines}` : '',
    glossaryLines ? `Project glossary (use these exact Georgian terms for [LOCKED] items):\n${glossaryLines}` : '',
    exampleLines ? `Previously approved translations (tone & terminology reference):\n${exampleLines}` : '',
    '',
    'Return ONLY valid JSON matching the requested schema. Keep every input "id" unchanged and in the exact same order.',
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

export function buildGeminiBatchUserPrompt(
  items: Array<GeminiBatchEntryInput & { maskedText: string }>,
): string {
  const payload = items.map((item) => ({
    id: item.id,
    key: item.sourceKey,
    category: item.category,
    ...(item.sceneId ? { scene: item.sceneId } : {}),
    ...(item.speaker ? { speaker: item.speaker } : {}),
    ...(item.contextNote ? { context: item.contextNote } : {}),
    ...(item.previousLine ? { previousLine: item.previousLine } : {}),
    ...(item.nextLine ? { nextLine: item.nextLine } : {}),
    text: item.maskedText,
  }));
  return `Translate the following ${items.length} game localization entries into natural Georgian.\nPreserve every ⟦QG_N⟧ placeholder token verbatim.\n\nINPUT JSON:\n${JSON.stringify(payload, null, 2)}`;
}

export const GEMINI_BATCH_JSON_SCHEMA = {
  type: 'object',
  properties: {
    translations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Exact unchanged entry ID from input.' },
          translatedText: {
            type: 'string',
            description: 'Natural Georgian translation with all ⟦QG_N⟧ tokens preserved verbatim.',
          },
        },
        required: ['id', 'translatedText'],
      },
    },
  },
  required: ['translations'],
} as const;

export function buildGeminiReviewSystemPrompt(params: {
  gameTitle?: string;
  profile: string;
  glossary: GlossaryTerm[];
  characterProfile?: CharacterProfile;
}): string {
  const glossaryLines = params.glossary
    .slice(0, 50)
    .map((g) => `- "${g.sourceTerm}" => "${g.targetTerm}"${g.locked ? ' [LOCKED]' : ''}`)
    .join('\n');

  return [
    'You are a lead Georgian game localization QA editor reviewing an existing Georgian translation against its English source.',
    'Evaluate strictly WITHOUT inventing any numerical quality scores:',
    '- Meaning preservation and speaker intent',
    '- Natural Georgian grammar, sentence flow, and idioms (flag literal/robotic phrasing)',
    '- Character personality, formality, and emotional tone',
    '- Terminology consistency with the glossary',
    '- Whether any important information was dropped or distorted',
    '- Whether all placeholders, markup tags, and formatting are intact',
    '',
    'If the translation is already natural, accurate, and faithful, set hasIssue=false and leave suggestedTranslation empty.',
    'If you find a concrete improvement, explain concisely in Georgian/English warnings and provide one improved Georgian suggestedTranslation.',
    params.gameTitle ? `Game: ${params.gameTitle}` : '',
    `Style profile: ${params.profile}`,
    params.characterProfile
      ? `Speaker profile: ${params.characterProfile.name} (${params.characterProfile.role}, ${params.characterProfile.formality}, ${params.characterProfile.personality}, ${params.characterProfile.speechStyle})`
      : '',
    glossaryLines ? `Glossary:\n${glossaryLines}` : '',
    'Return ONLY valid JSON matching the requested schema.',
  ]
    .filter(Boolean)
    .join('\n');
}

export const GEMINI_REVIEW_JSON_SCHEMA = {
  type: 'object',
  properties: {
    meaningPreserved: { type: 'boolean' },
    hasIssue: { type: 'boolean' },
    warnings: {
      type: 'array',
      items: { type: 'string' },
      description: 'Concrete issues found (grammar, literal phrasing, voice mismatch, glossary, dropped info, tokens).',
    },
    suggestions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Short actionable editor notes explaining why the revision reads better.',
    },
    suggestedTranslation: {
      type: 'string',
      description: 'Improved natural Georgian translation when hasIssue is true; empty string otherwise.',
    },
  },
  required: ['meaningPreserved', 'hasIssue', 'warnings', 'suggestions', 'suggestedTranslation'],
} as const;

export function parseGeminiReviewPayload(rawText: string, model: string): Omit<GeminiReviewResult, 'usage'> {
  const parsed = JSON.parse(rawText.trim()) as {
    meaningPreserved?: unknown;
    hasIssue?: unknown;
    warnings?: unknown;
    suggestions?: unknown;
    suggestedTranslation?: unknown;
  };
  const warnings = Array.isArray(parsed.warnings)
    ? parsed.warnings.filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
    : [];
  const suggestions = Array.isArray(parsed.suggestions)
    ? parsed.suggestions.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : [];
  const suggestedTranslation =
    typeof parsed.suggestedTranslation === 'string' && parsed.suggestedTranslation.trim().length > 0
      ? parsed.suggestedTranslation.trim()
      : undefined;

  return {
    reviewedAt: new Date().toISOString(),
    model,
    meaningPreserved: Boolean(parsed.meaningPreserved ?? true),
    hasIssue: Boolean(parsed.hasIssue || warnings.length > 0 || suggestedTranslation),
    warnings,
    suggestions,
    suggestedTranslation,
  };
}

/**
 * Groups translation entries into context-aware batches keeping scene/file/speaker lines together
 * while preserving deterministic ordering and original entry IDs.
 */
export function buildContextAwareBatches<
  T extends { id: string; filePath?: string; sceneId?: string; speaker?: string; category?: string; sourceText: string },
>(entries: T[], maxBatchSize: number, maxApproxChars = 4800): T[][] {
  const safeSize = Math.max(1, Math.min(50, Math.floor(maxBatchSize || 12)));
  if (entries.length === 0) return [];

  // Group by scene/file preserving insertion order so consecutive dialogue stays together
  const grouped = new Map<string, T[]>();
  for (const entry of entries) {
    const groupKey = `${entry.sceneId || entry.filePath || 'default'}::${entry.category || 'general'}`;
    const list = grouped.get(groupKey);
    if (list) list.push(entry);
    else grouped.set(groupKey, [entry]);
  }

  const batches: T[][] = [];
  for (const groupEntries of grouped.values()) {
    let current: T[] = [];
    let currentChars = 0;

    for (const item of groupEntries) {
      const itemLen = item.sourceText.length + 120; // overhead for metadata
      if (current.length > 0 && (current.length >= safeSize || currentChars + itemLen > maxApproxChars)) {
        batches.push(current);
        current = [];
        currentChars = 0;
      }
      current.push(item);
      currentChars += itemLen;
    }

    if (current.length > 0) {
      batches.push(current);
    }
  }

  return batches;
}
