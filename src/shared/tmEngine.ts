import type {
  CharacterProfile,
  GeminiUsageRecord,
  GlossaryTerm,
  TmAnalytics,
  TmApprovalStatus,
  TmConfidenceBand,
  TmImportPreview,
  TmMatchResult,
  TmMatchType,
  TmSettings,
  TmUsageEvent,
  TranslationEntry,
  TranslationMemoryEntry,
} from './types.js';
import { extractProtectedTokens } from './tokenProtector.js';
import { stripProtectedSyntax } from './georgianQuality.js';
import { parseCsvFull } from './parsers/textFormats.js';

export const DEFAULT_TM_SETTINGS: TmSettings = {
  enabled: true,
  enableGlobal: true,
  enableProject: true,
  priority: 'project_first',
  autoApplyExactApproved: false,
  autoApplyNormalizedApproved: false,
  minFuzzyPct: 70,
  extremelySimilarPct: 95,
  highSimilarityPct: 85,
  excludedProjectIds: [],
  preserveCaseInExact: false,
  preservePunctuationInExact: true,
  maxExamplesForAi: 4,
};

export function resolveTmSettings(partial?: Partial<TmSettings>): TmSettings {
  return {
    ...DEFAULT_TM_SETTINGS,
    ...(partial ?? {}),
    excludedProjectIds: Array.isArray(partial?.excludedProjectIds)
      ? partial.excludedProjectIds
      : DEFAULT_TM_SETTINGS.excludedProjectIds,
  };
}

/**
 * Safely upgrades any legacy TM record into a full TM 2.0 record without losing existing data.
 */
export function normalizeTmRecord(raw: TranslationMemoryEntry): TranslationMemoryEntry {
  const approvalStatus: TmApprovalStatus =
    raw.approvalStatus ?? (raw.inappropriate ? 'rejected' : raw.approved ? 'approved' : 'unreviewed');
  const scope = raw.scope ?? (raw.projectId ? 'project' : 'global');
  const createdAt = raw.createdAt ?? raw.updatedAt ?? new Date().toISOString();
  return {
    ...raw,
    approvalStatus,
    approved: approvalStatus === 'approved',
    scope,
    createdAt,
    updatedAt: raw.updatedAt || createdAt,
    reuseCount: typeof raw.reuseCount === 'number' ? raw.reuseCount : 0,
    exactMatchCount: typeof raw.exactMatchCount === 'number' ? raw.exactMatchCount : 0,
    fuzzyMatchCount: typeof raw.fuzzyMatchCount === 'number' ? raw.fuzzyMatchCount : 0,
    contextualMatchCount: typeof raw.contextualMatchCount === 'number' ? raw.contextualMatchCount : 0,
    versionHistory: Array.isArray(raw.versionHistory) ? raw.versionHistory : [],
  };
}

/**
 * Conservative normalization preserving meaningful tokens/placeholders and optionally case/punctuation.
 */
export function normalizeTmText(
  text: string,
  options?: { preserveCase?: boolean; preservePunctuation?: boolean },
): string {
  const collapsed = text.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  const base = options?.preservePunctuation
    ? collapsed
    : stripProtectedSyntax(collapsed).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  return options?.preserveCase ? base : base.toLowerCase();
}

function normalizeForFuzzy(text: string): string {
  return stripProtectedSyntax(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTokens(norm: string): string[] {
  if (!norm) return [];
  return Array.from(new Set(norm.split(' ').filter(Boolean)));
}

function extractTrigrams(norm: string): string[] {
  if (norm.length <= 3) return norm ? [norm] : [];
  const padded = ` ${norm} `;
  const set = new Set<string>();
  for (let i = 0; i <= padded.length - 3; i += 1) {
    set.add(padded.slice(i, i + 3));
  }
  return Array.from(set);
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

function diceCoefficient(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  let shared = 0;
  for (const item of a) {
    if (setB.has(item)) shared += 1;
  }
  return (2 * shared) / (a.length + b.length);
}

/**
 * Combined similarity score blending edit distance, character trigrams, and token overlap.
 */
export function computeCombinedSimilarity(normA: string, normB: string): number {
  if (!normA || !normB) return 0;
  if (normA === normB) return 100;
  const maxLen = Math.max(normA.length, normB.length);
  const editRatio = maxLen <= 260 ? (maxLen - levenshtein(normA, normB)) / maxLen : diceCoefficient(extractTrigrams(normA), extractTrigrams(normB));
  const triRatio = diceCoefficient(extractTrigrams(normA), extractTrigrams(normB));
  const tokRatio = diceCoefficient(extractTokens(normA), extractTokens(normB));
  return Math.max(0, Math.min(100, Math.round((editRatio * 0.45 + triRatio * 0.3 + tokRatio * 0.25) * 100)));
}

export function getConfidenceBand(pct: number, settings: TmSettings = DEFAULT_TM_SETTINGS): TmConfidenceBand {
  if (pct >= 100) return 'exact';
  if (pct >= settings.extremelySimilarPct) return 'extremely_similar';
  if (pct >= settings.highSimilarityPct) return 'high';
  if (pct >= settings.minFuzzyPct) return 'possible';
  return 'weak';
}

function checkPlaceholderCompatibility(sourceText: string, candidateSource: string): boolean {
  const a = extractProtectedTokens(sourceText).sort().join('|');
  const b = extractProtectedTokens(candidateSource).sort().join('|');
  return a === b;
}

function findGlossaryConflicts(
  sourceText: string,
  targetText: string,
  glossary: GlossaryTerm[],
): Array<{ sourceTerm: string; expectedTarget: string }> {
  if (!glossary.length) return [];
  const lowerSrc = sourceText.toLowerCase();
  const lowerTgt = targetText.toLowerCase();
  const conflicts: Array<{ sourceTerm: string; expectedTarget: string }> = [];
  for (const term of glossary) {
    if (!term.locked || !term.sourceTerm) continue;
    if (!lowerSrc.includes(term.sourceTerm.toLowerCase())) continue;
    const allowed = [term.targetTerm, ...(term.alternatives ?? [])].map((t) => t.toLowerCase());
    const ok = allowed.some((a) => a && lowerTgt.includes(a.slice(0, Math.max(3, a.length - 2))));
    if (!ok) {
      conflicts.push({ sourceTerm: term.sourceTerm, expectedTarget: term.targetTerm });
    }
  }
  return conflicts;
}

export interface TmEngineQuery {
  sourceText: string;
  projectId?: string;
  speaker?: string;
  category?: string;
  sceneId?: string;
  filePath?: string;
  formality?: 'formal' | 'casual' | 'mixed' | 'archaic';
  genre?: string;
  characterProfile?: CharacterProfile;
  glossary?: GlossaryTerm[];
}

export interface TmEngineIndex {
  entries: TranslationMemoryEntry[];
  exactMap: Map<string, number[]>;
  normMap: Map<string, number[]>;
  trigramMap: Map<string, number[]>;
  tokenMap: Map<string, number[]>;
  normFuzzyTexts: string[];
  normStrictTexts: string[];
}

export function buildTmEngineIndex(
  rawEntries: TranslationMemoryEntry[],
  settings: TmSettings = DEFAULT_TM_SETTINGS,
): TmEngineIndex {
  const entries = rawEntries.map(normalizeTmRecord);
  const exactMap = new Map<string, number[]>();
  const normMap = new Map<string, number[]>();
  const trigramMap = new Map<string, number[]>();
  const tokenMap = new Map<string, number[]>();
  const normFuzzyTexts = new Array<string>(entries.length);
  const normStrictTexts = new Array<string>(entries.length);

  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    const trimmed = e.sourceText.trim();
    const exBucket = exactMap.get(trimmed);
    if (exBucket) exBucket.push(i);
    else exactMap.set(trimmed, [i]);

    const strictNorm = normalizeTmText(e.sourceText, {
      preserveCase: settings.preserveCaseInExact,
      preservePunctuation: settings.preservePunctuationInExact,
    });
    normStrictTexts[i] = strictNorm;
    if (strictNorm) {
      const nBucket = normMap.get(strictNorm);
      if (nBucket) nBucket.push(i);
      else normMap.set(strictNorm, [i]);
    }

    const fuzzyNorm = normalizeForFuzzy(e.sourceText);
    normFuzzyTexts[i] = fuzzyNorm;
    if (!fuzzyNorm || fuzzyNorm.length > 320) continue;

    for (const tri of extractTrigrams(fuzzyNorm)) {
      const tb = trigramMap.get(tri);
      if (tb) tb.push(i);
      else trigramMap.set(tri, [i]);
    }
    for (const tok of extractTokens(fuzzyNorm)) {
      const kb = tokenMap.get(tok);
      if (kb) kb.push(i);
      else tokenMap.set(tok, [i]);
    }
  }

  return { entries, exactMap, normMap, trigramMap, tokenMap, normFuzzyTexts, normStrictTexts };
}

function isUiCategory(cat?: string): boolean {
  const c = (cat ?? '').toLowerCase();
  return c === 'ui' || c === 'system' || c === 'tutorial' || c === 'menu';
}

function scoreContextCompatibility(
  query: TmEngineQuery,
  candidate: TranslationMemoryEntry,
  settings: TmSettings,
  glossaryConflicts: Array<{ sourceTerm: string; expectedTarget: string }>,
): { score: number; reasons: string[]; strongContextMatch: boolean } {
  let score = 0;
  const reasons: string[] = [];
  let strongMatches = 0;

  if (query.projectId && candidate.projectId && query.projectId === candidate.projectId) {
    score += settings.priority === 'project_first' ? 22 : 10;
    reasons.push('same_project');
    strongMatches += 1;
  } else if (candidate.scope === 'global' && settings.priority === 'global_first') {
    score += 12;
    reasons.push('global_priority');
  }

  if (query.speaker && candidate.speaker) {
    if (query.speaker.trim().toLowerCase() === candidate.speaker.trim().toLowerCase()) {
      score += 16;
      reasons.push('same_speaker');
      strongMatches += 1;
    } else {
      score -= 14;
      reasons.push('different_speaker');
    }
  }

  if (query.category && candidate.contextCategory) {
    if (query.category.toLowerCase() === candidate.contextCategory.toLowerCase()) {
      score += 10;
      reasons.push('same_category');
      strongMatches += 1;
    } else if (isUiCategory(query.category) !== isUiCategory(candidate.contextCategory)) {
      score -= 18;
      reasons.push('ui_vs_dialogue_mismatch');
    }
  }

  if (query.sceneId && candidate.sceneId && query.sceneId === candidate.sceneId) {
    score += 10;
    reasons.push('same_scene');
    strongMatches += 1;
  } else if (query.filePath && candidate.filePath && query.filePath === candidate.filePath) {
    score += 6;
    reasons.push('same_file');
  }

  const queryFormality = query.formality ?? query.characterProfile?.formality;
  if (queryFormality && candidate.formality) {
    if (queryFormality === candidate.formality) {
      score += 7;
      reasons.push('same_formality');
    } else {
      score -= 8;
      reasons.push('different_formality');
    }
  }

  if (query.genre && candidate.genre && query.genre.toLowerCase() === candidate.genre.toLowerCase()) {
    score += 6;
    reasons.push('same_genre');
  }

  if (candidate.approvalStatus === 'approved') {
    score += 12;
    reasons.push('approved');
  } else if (candidate.approvalStatus === 'needs_review') {
    score -= 4;
  } else if (candidate.approvalStatus === 'rejected' || candidate.approvalStatus === 'outdated' || candidate.inappropriate) {
    score -= 35;
    reasons.push(candidate.approvalStatus ?? 'rejected');
  }

  if (glossaryConflicts.length > 0) {
    score -= glossaryConflicts.length * 10;
    reasons.push('glossary_conflict');
  } else if (query.glossary && query.glossary.length > 0) {
    const srcLower = query.sourceText.toLowerCase();
    if (query.glossary.some((g) => g.locked && srcLower.includes(g.sourceTerm.toLowerCase()))) {
      score += 8;
      reasons.push('glossary_aligned');
    }
  }

  return { score, reasons, strongContextMatch: strongMatches >= 2 };
}

/**
 * Queries Translation Memory using all 4 levels:
 * Exact, Normalized (placeholder-safe), Indexed Fuzzy (combined), and Context-Aware ranking.
 */
export function queryTranslationMemory(
  query: TmEngineQuery,
  rawEntries: TranslationMemoryEntry[],
  options?: {
    settings?: Partial<TmSettings>;
    limit?: number;
    includeRejected?: boolean;
    index?: TmEngineIndex;
  },
): TmMatchResult[] {
  const settings = resolveTmSettings(options?.settings);
  if (!settings.enabled || !query.sourceText.trim()) return [];

  const limit = Math.max(1, Math.min(25, options?.limit ?? 6));
  const index = options?.index ?? buildTmEngineIndex(rawEntries, settings);
  const trimmedQuery = query.sourceText.trim();
  const strictQuery = normalizeTmText(query.sourceText, {
    preserveCase: settings.preserveCaseInExact,
    preservePunctuation: settings.preservePunctuationInExact,
  });
  const fuzzyQuery = normalizeForFuzzy(query.sourceText);
  const excludedSet = new Set(settings.excludedProjectIds);

  const candidateSet = new Set<number>();

  // Level A: Exact
  for (const idx of index.exactMap.get(trimmedQuery) ?? []) candidateSet.add(idx);
  // Level B: Normalized
  if (strictQuery) {
    for (const idx of index.normMap.get(strictQuery) ?? []) candidateSet.add(idx);
  }
  // Level C: Indexed Fuzzy retrieval via trigrams + tokens (avoids scanning entire DB)
  if (fuzzyQuery) {
    const hitCounts = new Map<number, number>();
    const tris = extractTrigrams(fuzzyQuery);
    for (const tri of tris) {
      const bucket = index.trigramMap.get(tri);
      if (!bucket) continue;
      for (const idx of bucket) {
        hitCounts.set(idx, (hitCounts.get(idx) ?? 0) + 1);
      }
    }
    const toks = extractTokens(fuzzyQuery);
    for (const tok of toks) {
      const bucket = index.tokenMap.get(tok);
      if (!bucket) continue;
      for (const idx of bucket) {
        hitCounts.set(idx, (hitCounts.get(idx) ?? 0) + 2);
      }
    }
    const minHits = Math.max(1, Math.floor(tris.length * 0.2));
    for (const [idx, cnt] of hitCounts) {
      if (cnt >= minHits) candidateSet.add(idx);
    }
  }

  const results: TmMatchResult[] = [];
  for (const idx of candidateSet) {
    const entry = index.entries[idx];
    if (!entry || !entry.targetText.trim()) continue;
    if (entry.projectId && excludedSet.has(entry.projectId) && entry.projectId !== query.projectId) continue;

    const isProjectMatch = Boolean(query.projectId && entry.projectId === query.projectId);
    const scope = entry.scope ?? (entry.projectId ? 'project' : 'global');
    if (scope === 'global' && !settings.enableGlobal && !isProjectMatch) continue;
    if (scope === 'project' && !isProjectMatch && !settings.enableGlobal) continue;
    if (isProjectMatch && !settings.enableProject) continue;

    if (!options?.includeRejected && (entry.inappropriate || entry.approvalStatus === 'rejected' || entry.approvalStatus === 'outdated')) {
      continue;
    }

    const isRawExact = entry.sourceText.trim() === trimmedQuery;
    const isNormExact = !isRawExact && Boolean(strictQuery) && index.normStrictTexts[idx] === strictQuery;
    const placeholderCompatible = checkPlaceholderCompatibility(query.sourceText, entry.sourceText);

    const baseSimilarityPct = isRawExact
      ? 100
      : isNormExact
        ? 99
        : computeCombinedSimilarity(fuzzyQuery, index.normFuzzyTexts[idx]);

    if (!isRawExact && !isNormExact && baseSimilarityPct < settings.minFuzzyPct) continue;
    // Never treat normalized match as 99% safe if placeholders differ
    const adjustedBase = isNormExact && !placeholderCompatible ? Math.min(82, baseSimilarityPct) : baseSimilarityPct;

    const glossaryConflicts = findGlossaryConflicts(query.sourceText, entry.targetText, query.glossary ?? []);
    const ctx = scoreContextCompatibility(query, entry, settings, glossaryConflicts);

    let matchType: TmMatchType = 'fuzzy';
    if (isRawExact) {
      matchType = ctx.strongContextMatch ? 'contextual' : 'exact';
    } else if (isNormExact && placeholderCompatible) {
      matchType = ctx.strongContextMatch ? 'contextual' : 'normalized';
    } else if (ctx.strongContextMatch && adjustedBase >= settings.minFuzzyPct) {
      matchType = 'contextual';
    }

    const confidenceBand = getConfidenceBand(isRawExact ? 100 : adjustedBase, settings);
    if (confidenceBand === 'weak') continue;

    results.push({
      entry,
      similarityPct: isRawExact ? 100 : adjustedBase,
      baseSimilarityPct: adjustedBase,
      contextScore: ctx.score,
      matchType,
      confidenceBand,
      exact: isRawExact && placeholderCompatible,
      placeholderCompatible,
      reasons: ctx.reasons,
      glossaryConflicts,
    });
  }

  return results
    .sort((a, b) => {
      // Exact/normalized approved matches rank highest, then context-weighted similarity
      const rankA = a.baseSimilarityPct * 1.4 + a.contextScore;
      const rankB = b.baseSimilarityPct * 1.4 + b.contextScore;
      if (rankB !== rankA) return rankB - rankA;
      return (b.entry.reuseCount ?? 0) - (a.entry.reuseCount ?? 0);
    })
    .slice(0, limit);
}

/**
 * Safely creates or updates a TM record while preserving version history on edits.
 * Never merges two records with conflicting speaker/key contexts.
 */
export function mergeOrUpsertTmRecord(
  existingList: TranslationMemoryEntry[],
  incomingRaw: TranslationMemoryEntry,
  options?: {
    changeSource?: 'manual' | 'ai_edit' | 'import' | 'merge' | 'review';
    reason?: string;
    allowOverwriteApproved?: boolean;
  },
): { list: TranslationMemoryEntry[]; record: TranslationMemoryEntry; merged: boolean } {
  const incoming = normalizeTmRecord(incomingRaw);
  const incomingSrc = incoming.sourceText.trim();
  const matchIdx = existingList.findIndex((item) => {
    const e = normalizeTmRecord(item);
    if (e.id === incoming.id) return true;
    if (e.sourceText.trim() !== incomingSrc) return false;
    // Do NOT merge records from different speakers or clearly different categories/keys
    if ((e.speaker ?? '').toLowerCase() !== (incoming.speaker ?? '').toLowerCase()) return false;
    if (e.contextCategory !== incoming.contextCategory) return false;
    if (e.scope !== incoming.scope) return false;
    if (e.scope === 'project' && e.projectId !== incoming.projectId) return false;
    return true;
  });

  if (matchIdx < 0) {
    return { list: [incoming, ...existingList], record: incoming, merged: false };
  }

  const prev = normalizeTmRecord(existingList[matchIdx]);
  const textChanged = prev.targetText.trim() !== incoming.targetText.trim();

  // Protect existing approved record unless explicitly allowed
  if (prev.approvalStatus === 'approved' && textChanged && options?.allowOverwriteApproved === false) {
    return { list: existingList, record: prev, merged: true };
  }

  const now = new Date().toISOString();
  const versionHistory = [...(prev.versionHistory ?? [])];
  if (textChanged && prev.targetText.trim()) {
    versionHistory.push({
      previousText: prev.targetText,
      updatedText: incoming.targetText,
      changedAt: now,
      changeSource: options?.changeSource ?? 'manual',
      reason: options?.reason,
    });
  }

  const updated: TranslationMemoryEntry = normalizeTmRecord({
    ...prev,
    ...incoming,
    id: prev.id,
    createdAt: prev.createdAt ?? prev.updatedAt,
    updatedAt: now,
    reuseCount: Math.max(prev.reuseCount ?? 0, incoming.reuseCount ?? 0),
    exactMatchCount: Math.max(prev.exactMatchCount ?? 0, incoming.exactMatchCount ?? 0),
    fuzzyMatchCount: Math.max(prev.fuzzyMatchCount ?? 0, incoming.fuzzyMatchCount ?? 0),
    contextualMatchCount: Math.max(prev.contextualMatchCount ?? 0, incoming.contextualMatchCount ?? 0),
    versionHistory: versionHistory.slice(-25),
  });

  const nextList = [...existingList];
  nextList[matchIdx] = updated;
  return { list: nextList, record: updated, merged: true };
}

/**
 * Computes average measured tokens per translated entry strictly from real Gemini usage history.
 * Returns null if no real measurements exist (never fabricates estimates).
 */
export function getMeasuredAvgTokensPerEntry(usageHistory: GeminiUsageRecord[]): number | null {
  let totalTokens = 0;
  let totalEntries = 0;
  for (const r of usageHistory) {
    if (!r.measured || r.entriesTranslated <= 0) continue;
    const tok = (r.inputTokens ?? 0) + (r.outputTokens ?? 0);
    if (tok <= 0) continue;
    totalTokens += tok;
    totalEntries += r.entriesTranslated;
  }
  if (totalEntries === 0) return null;
  return Math.round(totalTokens / totalEntries);
}

/**
 * Local TM-before-Gemini pipeline hook.
 * Reuses approved exact/normalized matches locally (when enabled) so they NEVER hit Gemini,
 * and selects only the most relevant approved examples to send as Gemini context.
 */
export function applyTmBeforeGeminiBatch(params: {
  entries: TranslationEntry[];
  tmEntries: TranslationMemoryEntry[];
  settings?: Partial<TmSettings>;
  projectId: string;
  genre?: string;
  characters?: CharacterProfile[];
  glossary?: GlossaryTerm[];
  usageHistory?: GeminiUsageRecord[];
}): {
  autoApplied: Array<{ entryId: string; match: TmMatchResult }>;
  toTranslate: TranslationEntry[];
  relevantExamples: Array<{ sourceText: string; targetText: string; speaker?: string }>;
  avoidedEntriesCount: number;
  estimatedTokensSaved: number | null;
  usageEvents: TmUsageEvent[];
} {
  const settings = resolveTmSettings(params.settings);
  if (!settings.enabled || params.tmEntries.length === 0) {
    return {
      autoApplied: [],
      toTranslate: params.entries,
      relevantExamples: [],
      avoidedEntriesCount: 0,
      estimatedTokensSaved: null,
      usageEvents: [],
    };
  }

  const index = buildTmEngineIndex(params.tmEntries, settings);
  const autoApplied: Array<{ entryId: string; match: TmMatchResult }> = [];
  const toTranslate: TranslationEntry[] = [];
  const usageEvents: TmUsageEvent[] = [];
  const exampleMap = new Map<string, { sourceText: string; targetText: string; speaker?: string; score: number }>();
  const avgTokensPerEntry = getMeasuredAvgTokensPerEntry(params.usageHistory ?? []);
  const now = new Date().toISOString();

  for (const entry of params.entries) {
    const charProf = entry.speaker
      ? params.characters?.find((c) => c.name.toLowerCase() === entry.speaker!.toLowerCase())
      : undefined;
    const matches = queryTranslationMemory(
      {
        sourceText: entry.sourceText,
        projectId: params.projectId,
        speaker: entry.speaker,
        category: entry.category,
        sceneId: entry.sceneId,
        filePath: entry.filePath,
        genre: params.genre,
        characterProfile: charProf,
        glossary: params.glossary,
      },
      params.tmEntries,
      { settings, limit: 3, index },
    );

    const best = matches[0];
    const canAutoExact =
      settings.autoApplyExactApproved &&
      best &&
      best.entry.approvalStatus === 'approved' &&
      best.exact &&
      best.placeholderCompatible &&
      best.glossaryConflicts.length === 0 &&
      !best.reasons.includes('ui_vs_dialogue_mismatch');
    const canAutoNorm =
      settings.autoApplyNormalizedApproved &&
      best &&
      best.entry.approvalStatus === 'approved' &&
      (best.matchType === 'normalized' || (best.matchType === 'contextual' && best.baseSimilarityPct >= 99)) &&
      best.placeholderCompatible &&
      best.glossaryConflicts.length === 0 &&
      !best.reasons.includes('ui_vs_dialogue_mismatch');

    if (best && (canAutoExact || canAutoNorm)) {
      autoApplied.push({ entryId: entry.id, match: best });
      usageEvents.push({
        id: `tmev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        tmId: best.entry.id,
        projectId: params.projectId,
        matchType: best.matchType,
        reused: true,
        avoidedGeminiRequest: true,
        estimatedTokensSaved: avgTokensPerEntry ?? undefined,
        timestamp: now,
      });
      continue;
    }

    toTranslate.push(entry);
    if (best && best.entry.approvalStatus === 'approved' && best.similarityPct >= settings.highSimilarityPct) {
      const exKey = best.entry.sourceText.trim();
      const score = best.similarityPct + best.contextScore;
      const prevEx = exampleMap.get(exKey);
      if (!prevEx || score > prevEx.score) {
        exampleMap.set(exKey, {
          sourceText: best.entry.sourceText,
          targetText: best.entry.targetText,
          speaker: best.entry.speaker,
          score,
        });
      }
    }
  }

  const relevantExamples = Array.from(exampleMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, settings.maxExamplesForAi))
    .map(({ sourceText, targetText, speaker }) => ({ sourceText, targetText, speaker }));

  return {
    autoApplied,
    toTranslate,
    relevantExamples,
    avoidedEntriesCount: autoApplied.length,
    estimatedTokensSaved: avgTokensPerEntry !== null ? autoApplied.length * avgTokensPerEntry : null,
    usageEvents,
  };
}

/**
 * Computes real TM analytics strictly from stored records, reuse events, and measured Gemini usage.
 */
export function computeTmAnalytics(
  rawRecords: TranslationMemoryEntry[],
  usageEvents: TmUsageEvent[] = [],
  usageHistory: GeminiUsageRecord[] = [],
): TmAnalytics {
  const records = rawRecords.map(normalizeTmRecord);
  let approvedRecords = 0;
  let unreviewedRecords = 0;
  let needsReviewRecords = 0;
  let rejectedRecords = 0;
  let outdatedRecords = 0;
  let globalRecords = 0;
  let projectRecords = 0;
  let exactMatches = 0;
  let fuzzyMatches = 0;
  let contextualMatches = 0;
  let totalReuses = 0;

  const sourceCounts = new Map<string, number>();
  const dayCounts = new Map<string, number>();

  for (const r of records) {
    if (r.approvalStatus === 'approved') approvedRecords += 1;
    else if (r.approvalStatus === 'needs_review') needsReviewRecords += 1;
    else if (r.approvalStatus === 'rejected') rejectedRecords += 1;
    else if (r.approvalStatus === 'outdated') outdatedRecords += 1;
    else unreviewedRecords += 1;

    if (r.scope === 'global') globalRecords += 1;
    else projectRecords += 1;

    exactMatches += r.exactMatchCount ?? 0;
    fuzzyMatches += r.fuzzyMatchCount ?? 0;
    contextualMatches += r.contextualMatchCount ?? 0;
    totalReuses += r.reuseCount ?? 0;

    const sk = r.sourceText.trim();
    if (sk) sourceCounts.set(sk, (sourceCounts.get(sk) ?? 0) + 1);

    const day = (r.createdAt || r.updatedAt || '').slice(0, 10);
    if (day) dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1);
  }

  let avoidedGeminiRequests = 0;
  let loggedTokensSaved = 0;
  let hasLoggedTokens = false;
  for (const ev of usageEvents) {
    if (ev.avoidedGeminiRequest) avoidedGeminiRequests += 1;
    if (typeof ev.estimatedTokensSaved === 'number' && ev.estimatedTokensSaved > 0) {
      loggedTokensSaved += ev.estimatedTokensSaved;
      hasLoggedTokens = true;
    }
  }

  const avgTokensPerEntryMeasured = getMeasuredAvgTokensPerEntry(usageHistory);
  const estimatedTokensSaved = hasLoggedTokens
    ? loggedTokensSaved
    : avgTokensPerEntryMeasured !== null && avoidedGeminiRequests > 0
      ? avoidedGeminiRequests * avgTokensPerEntryMeasured
      : null;

  const topReused = [...records]
    .filter((r) => (r.reuseCount ?? 0) > 0)
    .sort((a, b) => (b.reuseCount ?? 0) - (a.reuseCount ?? 0))
    .slice(0, 8)
    .map((r) => ({
      id: r.id,
      sourceText: r.sourceText,
      targetText: r.targetText,
      reuseCount: r.reuseCount ?? 0,
      projectName: r.projectName,
    }));

  const topRepeatedSources = Array.from(sourceCounts.entries())
    .filter(([, count]) => count > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([sourceText, count]) => ({ sourceText, count }));

  const growthByDay = Array.from(dayCounts.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-14)
    .map(([date, count]) => ({ date, count }));

  return {
    totalRecords: records.length,
    approvedRecords,
    unreviewedRecords,
    needsReviewRecords,
    rejectedRecords,
    outdatedRecords,
    globalRecords,
    projectRecords,
    exactMatches,
    fuzzyMatches,
    contextualMatches,
    totalReuses,
    avoidedGeminiRequests,
    estimatedTokensSaved,
    avgTokensPerEntryMeasured,
    topReused,
    topRepeatedSources,
    growthByDay,
  };
}

/* ---- Import / Export ---- */

function csvEscape(v: string): string {
  if (/[",\n\r]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
}

export function exportTmToJson(records: TranslationMemoryEntry[], scope: 'all' | 'global' | 'project' = 'all', projectId?: string): string {
  const filtered = records
    .map(normalizeTmRecord)
    .filter((r) => {
      if (scope === 'global') return r.scope === 'global';
      if (scope === 'project') return r.projectId === projectId;
      return true;
    });
  return JSON.stringify(
    {
      format: 'qartugame-tm-v2',
      exportedAt: new Date().toISOString(),
      scope,
      count: filtered.length,
      entries: filtered,
    },
    null,
    2,
  );
}

export function exportTmToCsv(records: TranslationMemoryEntry[], scope: 'all' | 'global' | 'project' = 'all', projectId?: string): string {
  const filtered = records
    .map(normalizeTmRecord)
    .filter((r) => {
      if (scope === 'global') return r.scope === 'global';
      if (scope === 'project') return r.projectId === projectId;
      return true;
    });
  const header = ['key', 'source', 'translation', 'category', 'speaker', 'project', 'scope', 'status', 'context'].join(',');
  const rows = filtered.map((r) =>
    [
      csvEscape(r.sourceKey || r.id),
      csvEscape(r.sourceText),
      csvEscape(r.targetText),
      csvEscape(r.contextCategory || ''),
      csvEscape(r.speaker || ''),
      csvEscape(r.projectName || ''),
      csvEscape(r.scope || 'global'),
      csvEscape(r.approvalStatus || 'unreviewed'),
      csvEscape(r.contextNote || ''),
    ].join(','),
  );
  return `\uFEFF${header}\n${rows.join('\n')}`;
}

export function previewTmImport(
  rawText: string,
  fileName: string,
  existingEntries: TranslationMemoryEntry[],
  defaults: { projectId?: string; projectName?: string; scope?: 'global' | 'project' },
): TmImportPreview {
  const existing = existingEntries.map(normalizeTmRecord);
  const bySource = new Map<string, TranslationMemoryEntry[]>();
  for (const e of existing) {
    const key = e.sourceText.trim();
    const list = bySource.get(key);
    if (list) list.push(e);
    else bySource.set(key, [e]);
  }

  let parsedRaw: Array<Partial<TranslationMemoryEntry>> = [];
  const invalid: TmImportPreview['invalid'] = [];
  const now = new Date().toISOString();

  if (fileName.toLowerCase().endsWith('.json')) {
    try {
      const json = JSON.parse(rawText) as unknown;
      if (Array.isArray(json)) parsedRaw = json as Array<Partial<TranslationMemoryEntry>>;
      else if (json && typeof json === 'object' && Array.isArray((json as { entries?: unknown[] }).entries)) {
        parsedRaw = (json as { entries: Array<Partial<TranslationMemoryEntry>> }).entries;
      } else {
        invalid.push({ index: 0, reason: 'JSON must be an array or { entries: [] }.' });
      }
    } catch {
      invalid.push({ index: 0, reason: 'Invalid JSON syntax.' });
    }
  } else {
    const rows = parseCsvFull(rawText);
    parsedRaw = rows.map((r) => ({
      sourceKey: r.key,
      sourceText: r.sourceText,
      targetText: r.translatedText,
      contextNote: r.contextNote,
      contextCategory: 'imported',
      scope: defaults.scope ?? 'global',
      projectId: defaults.scope === 'project' ? defaults.projectId : undefined,
      projectName: defaults.projectName ?? 'Imported',
    }));
  }

  const newRecords: TranslationMemoryEntry[] = [];
  const duplicates: TmImportPreview['duplicates'] = [];
  const conflicts: TmImportPreview['conflicts'] = [];

  parsedRaw.forEach((row, index) => {
    const sourceText = typeof row.sourceText === 'string' ? row.sourceText.trim() : '';
    const targetText = typeof row.targetText === 'string' ? row.targetText.trim() : '';
    if (!sourceText || !targetText) {
      invalid.push({ index: index + 1, reason: 'Missing source or translation text.' });
      return;
    }
    const candidate = normalizeTmRecord({
      id: typeof row.id === 'string' && row.id.trim() ? row.id.trim() : `tm_imp_${Date.now()}_${index}`,
      sourceText,
      targetText,
      sourceLang: typeof row.sourceLang === 'string' ? row.sourceLang : 'en',
      targetLang: typeof row.targetLang === 'string' ? row.targetLang : 'ka',
      projectId: row.projectId ?? (defaults.scope === 'project' ? defaults.projectId : undefined),
      projectName: typeof row.projectName === 'string' && row.projectName.trim() ? row.projectName : defaults.projectName ?? 'Imported',
      contextCategory: typeof row.contextCategory === 'string' && row.contextCategory.trim() ? row.contextCategory : 'dialogue',
      approved: Boolean(row.approved ?? row.approvalStatus === 'approved'),
      approvalStatus: row.approvalStatus ?? (row.approved ? 'approved' : 'unreviewed'),
      scope: row.scope ?? defaults.scope ?? 'global',
      speaker: row.speaker,
      filePath: row.filePath,
      namespace: row.namespace,
      sourceKey: row.sourceKey,
      sceneId: row.sceneId,
      genre: row.genre,
      formality: row.formality,
      contextNote: row.contextNote,
      updatedAt: row.updatedAt || now,
      createdAt: row.createdAt || now,
    });

    const matches = bySource.get(sourceText) ?? [];
    if (matches.length === 0) {
      newRecords.push(candidate);
      return;
    }
    const exactTarget = matches.find((m) => m.targetText.trim() === targetText);
    if (exactTarget) {
      duplicates.push({ incoming: candidate, existing: exactTarget });
    } else {
      conflicts.push({ incoming: candidate, existing: matches[0] });
    }
  });

  return {
    totalParsed: parsedRaw.length,
    newRecords,
    duplicates,
    conflicts,
    invalid,
  };
}
