import { GoogleGenAI } from '@google/genai';
import type {
  CharacterProfile,
  GeminiBatchEntryInput,
  GeminiBatchEntryResult,
  GeminiBatchTranslateResponse,
  GeminiErrorKind,
  GeminiFallbackEvent,
  GeminiModelInfo,
  GeminiModelsResponse,
  GeminiReviewResult,
  GeminiTestResponse,
  GeminiThinkingLevel,
  GeminiUsageStats,
  GlossaryTerm,
  TranslationMode,
} from '../../src/shared/types.js';
import {
  buildGeminiBatchUserPrompt,
  buildGeminiReviewSystemPrompt,
  buildGeminiTranslationSystemPrompt,
  GEMINI_BATCH_JSON_SCHEMA,
  GEMINI_CANDIDATE_MODELS,
  GEMINI_REVIEW_JSON_SCHEMA,
  GEMINI_TEST_SAMPLE,
  parseGeminiReviewPayload,
} from '../../src/shared/geminiPrompts.js';
import { protectTokens, restoreTokens, validateTokenPreservation } from '../../src/shared/tokenProtector.js';

import crypto from 'crypto';

const activeJobs = new Map<string, AbortController>();
const parentToChildren = new Map<string, Set<string>>();
const clientCache = new Map<string, GoogleGenAI>();
const modelCooldownUntil = new Map<string, number>();
const modelPermanentFailure = new Map<string, boolean>();
const modelAvgLatencyMs = new Map<string, number>();
let lastHealthyModel: string | null = null;

export function clearGeminiModelCooldowns(modelId?: string): void {
  if (modelId) {
    modelCooldownUntil.delete(modelId);
    modelPermanentFailure.delete(modelId);
    if (lastHealthyModel === modelId) lastHealthyModel = null;
  } else {
    modelCooldownUntil.clear();
    modelPermanentFailure.clear();
    modelAvgLatencyMs.clear();
    lastHealthyModel = null;
  }
}

export function isGeminiModelInCooldown(modelId: string, now = Date.now()): boolean {
  const until = modelCooldownUntil.get(modelId);
  if (!until) return false;
  if (until <= now) {
    modelCooldownUntil.delete(modelId);
    modelPermanentFailure.delete(modelId);
    return false;
  }
  return true;
}

export function getGeminiLastHealthyModel(): string | null {
  if (!lastHealthyModel) return null;
  if (isGeminiModelInCooldown(lastHealthyModel)) return null;
  return lastHealthyModel;
}

function recordModelSuccess(modelId: string, durationMs?: number): void {
  modelCooldownUntil.delete(modelId);
  modelPermanentFailure.delete(modelId);
  lastHealthyModel = modelId;
  if (typeof durationMs === 'number' && durationMs > 0) {
    const prev = modelAvgLatencyMs.get(modelId);
    modelAvgLatencyMs.set(modelId, prev === undefined ? durationMs : Math.round(prev * 0.7 + durationMs * 0.3));
  }
}

function markModelCooldown(modelId: string, kind: GeminiErrorKind): void {
  const now = Date.now();
  if (kind === 'model_quota_or_rate_limit') {
    modelCooldownUntil.set(modelId, now + 12_000);
    modelPermanentFailure.set(modelId, false);
  } else if (kind === 'network_error') {
    modelCooldownUntil.set(modelId, now + 12_000);
    modelPermanentFailure.set(modelId, false);
  } else if (kind === 'daily_quota_exhausted') {
    modelCooldownUntil.set(modelId, now + 3_600_000);
    modelPermanentFailure.set(modelId, true);
  } else if (kind === 'model_not_found') {
    modelCooldownUntil.set(modelId, now + 3_600_000);
    modelPermanentFailure.set(modelId, true);
  } else if (kind === 'permission_denied') {
    modelCooldownUntil.set(modelId, now + 1_800_000);
    modelPermanentFailure.set(modelId, true);
  }
  if (lastHealthyModel === modelId) {
    lastHealthyModel = null;
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw new Error('Aborted');
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`${label} timed out after ${timeoutMs}ms`));
      }
    }, timeoutMs);
    const onAbort = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error('Aborted'));
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          resolve(value);
        }
      },
      (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        }
      },
    );
  });
}

export function registerGeminiChildJob(parentJobId: string, childJobId: string): void {
  let set = parentToChildren.get(parentJobId);
  if (!set) {
    set = new Set<string>();
    parentToChildren.set(parentJobId, set);
  }
  set.add(childJobId);
}

export function unregisterGeminiChildJob(parentJobId: string | undefined, childJobId: string): void {
  if (!parentJobId) return;
  const set = parentToChildren.get(parentJobId);
  if (!set) return;
  set.delete(childJobId);
  if (set.size === 0) parentToChildren.delete(parentJobId);
}

export function cancelGeminiJob(jobId: string): boolean {
  let cancelled = false;
  const direct = activeJobs.get(jobId);
  if (direct) {
    direct.abort();
    activeJobs.delete(jobId);
    cancelled = true;
  }
  const children = parentToChildren.get(jobId);
  if (children) {
    for (const childId of Array.from(children)) {
      const childCtrl = activeJobs.get(childId);
      if (childCtrl) {
        childCtrl.abort();
        activeJobs.delete(childId);
        cancelled = true;
      }
    }
    parentToChildren.delete(jobId);
  }
  return cancelled;
}

function createClient(apiKey: string): GoogleGenAI {
  const keyHash = crypto.createHash('sha256').update(apiKey).digest('hex');
  const cached = clientCache.get(keyHash);
  if (cached) return cached;
  if (clientCache.size >= 4) {
    const oldest = clientCache.keys().next().value;
    if (oldest) clientCache.delete(oldest);
  }
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  clientCache.set(keyHash, client);
  return client;
}

export function classifyGeminiError(err: unknown): {
  message: string;
  code: string;
  rateLimited: boolean;
  errorKind: GeminiErrorKind;
  status?: number;
} {
  const raw = err instanceof Error ? err.message : String(err);
  const statusMatch = raw.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  const status = statusMatch ? Number(statusMatch[1]) : undefined;
  const lower = raw.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('api key not valid') || status === 401) {
    return {
      message: 'Gemini API key is invalid or unauthorized. Please verify the configured key.',
      code: 'API_KEY_INVALID',
      rateLimited: false,
      errorKind: 'api_key_invalid',
      status,
    };
  }
  if (lower.includes('permission_denied') || status === 403) {
    return {
      message: 'Permission denied for this Gemini model or API key. Verify account access and billing tier.',
      code: 'PERMISSION_DENIED',
      rateLimited: false,
      errorKind: 'permission_denied',
      status,
    };
  }
  if (
    lower.includes('resource_exhausted') ||
    status === 429 ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    const isProjectHardExhausted =
      lower.includes('billing') ||
      lower.includes('spending cap') ||
      (lower.includes('free_tier_requests') && lower.includes('limit: 0')) ||
      lower.includes('project_quota_exhausted');
    const isDailyQuota =
      !isProjectHardExhausted &&
      (lower.includes('per day') ||
        lower.includes('per_day') ||
        lower.includes('daily') ||
        lower.includes('requestsperday'));
    if (isProjectHardExhausted) {
      return {
        message: 'Gemini project quota or billing cap is exhausted. Check Google AI Studio billing/quota limits.',
        code: 'PROJECT_QUOTA_EXHAUSTED',
        rateLimited: true,
        errorKind: 'project_quota_exhausted',
        status,
      };
    }
    if (isDailyQuota) {
      return {
        message: 'Gemini daily quota exhausted for this model. Try switching models or wait for daily reset.',
        code: 'DAILY_QUOTA_EXHAUSTED',
        rateLimited: true,
        errorKind: 'daily_quota_exhausted',
        status,
      };
    }
    return {
      message: 'Gemini model quota or rate limit reached (429). Switching to next fallback model if enabled.',
      code: 'RESOURCE_EXHAUSTED',
      rateLimited: true,
      errorKind: 'model_quota_or_rate_limit',
      status,
    };
  }
  if (lower.includes('not_found') || status === 404) {
    return {
      message: 'The selected Gemini model is unavailable for this API key or region (404).',
      code: 'MODEL_NOT_FOUND',
      rateLimited: false,
      errorKind: 'model_not_found',
      status,
    };
  }
  if (lower.includes('abort')) {
    return {
      message: 'Translation request cancelled by user.',
      code: 'CANCELLED',
      rateLimited: false,
      errorKind: 'cancelled',
    };
  }
  if (
    lower.includes('unexpected token') ||
    lower.includes('json.parse') ||
    lower.includes('invalid json') ||
    lower.includes('invalid_json_response')
  ) {
    return {
      message: 'Gemini returned malformed JSON that could not be parsed.',
      code: 'INVALID_JSON_RESPONSE',
      rateLimited: false,
      errorKind: 'invalid_json_response',
      status,
    };
  }
  if (
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('enotfound') ||
    lower.includes('network')
  ) {
    return {
      message: lower.includes('timed out') || lower.includes('timeout')
        ? 'Gemini model request timed out. Switching to a faster reserve model if enabled.'
        : 'Network connectivity error while reaching Google Gemini API.',
      code: 'NETWORK_ERROR',
      rateLimited: false,
      errorKind: 'network_error',
      status,
    };
  }

  return {
    message: raw.slice(0, 400),
    code: 'UPSTREAM_ERROR',
    rateLimited: false,
    errorKind: 'other',
    status,
  };
}

function extractErrorDetails(err: unknown) {
  return classifyGeminiError(err);
}

function extractUsage(interaction: unknown, durationMs: number): GeminiUsageStats {
  const usageRaw = (interaction as { usage?: Record<string, unknown> })?.usage;
  const inputTokens = typeof usageRaw?.total_input_tokens === 'number'
    ? usageRaw.total_input_tokens
    : typeof usageRaw?.input_tokens === 'number'
      ? usageRaw.input_tokens
      : undefined;
  const outputTokens = typeof usageRaw?.total_output_tokens === 'number'
    ? usageRaw.total_output_tokens
    : typeof usageRaw?.output_tokens === 'number'
      ? usageRaw.output_tokens
      : undefined;
  const totalTokens = typeof usageRaw?.total_tokens === 'number'
    ? usageRaw.total_tokens
    : inputTokens !== undefined && outputTokens !== undefined
      ? inputTokens + outputTokens
      : undefined;
  const cachedTokens = typeof usageRaw?.total_cached_tokens === 'number'
    ? usageRaw.total_cached_tokens
    : undefined;
  return { inputTokens, outputTokens, totalTokens, cachedTokens, durationMs };
}

function isRetryable(code: string, status?: number): boolean {
  if (
    code === 'API_KEY_INVALID' ||
    code === 'PROJECT_QUOTA_EXHAUSTED' ||
    code === 'DAILY_QUOTA_EXHAUSTED' ||
    code === 'PERMISSION_DENIED' ||
    code === 'MODEL_NOT_FOUND' ||
    code === 'CANCELLED'
  ) {
    return false;
  }
  return code === 'RESOURCE_EXHAUSTED' || (status !== undefined && status >= 500 && status <= 504);
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new Error('Aborted'));
      },
      { once: true },
    );
  });
}

async function runWithRetry<T>(
  fn: () => Promise<T>,
  signal?: AbortSignal,
  maxAttempts = 3,
  failFastOnRateLimit = false,
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (signal?.aborted) throw new Error('Aborted');
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const details = extractErrorDetails(err);
      if (failFastOnRateLimit && details.code === 'RESOURCE_EXHAUSTED') {
        throw err;
      }
      if (attempt >= maxAttempts || !isRetryable(details.code, details.status) || signal?.aborted) {
        throw err;
      }
      // Shorter jittered backoff so transient blips recover faster
      const base = Math.min(4000, 600 * Math.pow(2, attempt - 1));
      const jitter = Math.floor(Math.random() * 250);
      await sleep(base + jitter, signal);
    }
  }
  throw lastErr;
}

function buildThinkingConfig(
  model: string,
  level?: GeminiThinkingLevel,
  entries?: GeminiBatchEntryInput[],
): { thinking_level?: GeminiThinkingLevel } | undefined {
  let effectiveLevel: GeminiThinkingLevel | undefined = level;
  // For pure UI / short button-label batches, lower thinking overhead dramatically without degrading quality
  if (
    entries &&
    entries.length > 0 &&
    (effectiveLevel === 'medium' || effectiveLevel === 'high') &&
    entries.every((e) => e.category === 'ui' && e.sourceText.length <= 60)
  ) {
    effectiveLevel = 'low';
  }
  if (!effectiveLevel) return undefined;
  // gemini-4-argon rejects "minimal" with 400
  if (model === 'gemini-4-argon' && effectiveLevel === 'minimal') {
    return { thinking_level: 'low' };
  }
  return { thinking_level: effectiveLevel };
}

const EXCLUDED_MODEL_NAME_RE =
  /(?:embedding|embed|imagen|veo|lyria|tts|audio|live|whisper|aqa|robotics|computer-use|vision-only|deep-research|antigravity|genie|decision|moderation|omni|image|transcribe|nano-banana|customtools)/i;

function isTextTranslationCapableModel(bareId: string): boolean {
  const lower = bareId.toLowerCase();
  if (!lower.startsWith('gemini-')) return false;
  if (EXCLUDED_MODEL_NAME_RE.test(lower)) return false;
  return true;
}

export async function listAvailableGeminiModels(
  apiKey: string | null,
  source: GeminiModelsResponse['source'],
): Promise<GeminiModelsResponse> {
  const checkedAt = new Date().toISOString();
  if (!apiKey) {
    return {
      configured: false,
      source: 'none',
      checkedAt,
      models: GEMINI_CANDIDATE_MODELS.map((c) => ({
        ...c,
        available: false,
        status: 'unchecked',
        error: 'Gemini API key is not configured.',
      })),
      error: 'Gemini API key is not configured.',
    };
  }

  try {
    const ai = createClient(apiKey);
    const catalog = new Map<string, { inputTokenLimit?: number; outputTokenLimit?: number; displayName?: string }>();
    const pager = await ai.models.list();
    for await (const model of pager) {
      const bare = (model.name ?? '').replace(/^models\//, '');
      if (!bare) continue;
      catalog.set(bare, {
        inputTokenLimit: typeof model.inputTokenLimit === 'number' ? model.inputTokenLimit : undefined,
        outputTokenLimit: typeof model.outputTokenLimit === 'number' ? model.outputTokenLimit : undefined,
        displayName: typeof model.displayName === 'string' ? model.displayName : undefined,
      });
    }

    const models: GeminiModelInfo[] = GEMINI_CANDIDATE_MODELS.map((candidate) => {
      const hit = catalog.get(candidate.id);
      if (hit) {
        return {
          ...candidate,
          displayName: hit.displayName || candidate.displayName,
          available: true,
          status: 'available',
          inputTokenLimit: hit.inputTokenLimit,
          outputTokenLimit: hit.outputTokenLimit,
        };
      }
      return {
        ...candidate,
        available: false,
        status: 'unavailable',
        error: 'Not listed for this API key or region.',
      };
    });

    // Include ALL usable text-generation Gemini models returned live by the API account
    // so both Primary and Reserve dropdowns always reflect every compatible model.
    const priorityExtras = ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro'];
    const liveIds = Array.from(catalog.keys())
      .filter((id) => isTextTranslationCapableModel(id) && !models.some((m) => m.id === id))
      .sort((a, b) => {
        const ai = priorityExtras.indexOf(a);
        const bi = priorityExtras.indexOf(b);
        if (ai >= 0 && bi >= 0) return ai - bi;
        if (ai >= 0) return -1;
        if (bi >= 0) return 1;
        const aFlash = a.includes('flash') ? 0 : 1;
        const bFlash = b.includes('flash') ? 0 : 1;
        if (aFlash !== bFlash) return aFlash - bFlash;
        return b.localeCompare(a);
      });

    for (const extraId of liveIds) {
      const hit = catalog.get(extraId);
      if (!hit) continue;
      const lower = extraId.toLowerCase();
      const role: GeminiModelInfo['role'] = lower.includes('lite')
        ? 'fast'
        : lower.includes('flash') || lower.includes('helium')
          ? 'balanced'
          : lower.includes('argon') || lower.includes('pro')
            ? 'narrative'
            : 'other';
      models.push({
        id: extraId,
        displayName: hit.displayName || extraId,
        role,
        descriptionEn: 'Live Gemini model available on your connected API account.',
        descriptionKa: 'Gemini მოდელი, რომელიც ხელმისაწვდომია თქვენს API ანგარიშზე.',
        requiresPaidKey: extraId.startsWith('gemini-4-') && extraId !== 'gemini-4-hydrogen',
        available: true,
        status: 'available',
        inputTokenLimit: hit.inputTokenLimit,
        outputTokenLimit: hit.outputTokenLimit,
        recommended: false,
      });
    }

    return {
      configured: true,
      source,
      checkedAt,
      models,
    };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      configured: true,
      source,
      checkedAt,
      models: GEMINI_CANDIDATE_MODELS.map((c) => ({
        ...c,
        available: false,
        status: 'error',
        error: details.message,
      })),
      error: details.message,
    };
  }
}

export async function testGeminiModelTranslation(
  apiKey: string | null,
  model: string,
): Promise<GeminiTestResponse> {
  if (!apiKey) {
    return {
      ok: false,
      model,
      sampleSource: GEMINI_TEST_SAMPLE,
      error: 'Gemini API key is not configured.',
      errorCode: 'API_KEY_MISSING',
    };
  }

  const start = Date.now();
  try {
    const ai = createClient(apiKey);
    const interaction = await withTimeout(
      ai.interactions.create({
        model,
        system_instruction:
          'You are a senior Georgian game localizer. Translate the English dialogue line into natural, idiomatic, sarcastic Georgian matching game dialogue. Return ONLY the Georgian line.',
        input: `Speaker: Scout (sarcastic, casual)\nText: ${GEMINI_TEST_SAMPLE}`,
        generation_config: { thinking_level: 'low' },
        store: false,
      }),
      25_000,
      `Gemini model test (${model})`,
    );
    const output = interaction.output_text?.trim();
    if (!output) {
      return {
        ok: false,
        model,
        sampleSource: GEMINI_TEST_SAMPLE,
        usage: extractUsage(interaction, Date.now() - start),
        error: 'Gemini returned an empty response.',
        errorCode: 'EMPTY_RESPONSE',
      };
    }
    return {
      ok: true,
      model,
      sampleSource: GEMINI_TEST_SAMPLE,
      sampleTranslation: output,
      usage: extractUsage(interaction, Date.now() - start),
    };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      model,
      sampleSource: GEMINI_TEST_SAMPLE,
      error: details.message,
      errorCode: details.code,
    };
  }
}

export function shouldFallbackOnError(kind: GeminiErrorKind): boolean {
  return (
    kind === 'model_quota_or_rate_limit' ||
    kind === 'daily_quota_exhausted' ||
    kind === 'model_not_found' ||
    kind === 'permission_denied' ||
    kind === 'network_error' ||
    kind === 'invalid_json_response' ||
    kind === 'other'
  );
}

function selectBatchRelevantGlossary(glossary: GlossaryTerm[], entries: GeminiBatchEntryInput[]): GlossaryTerm[] {
  if (glossary.length <= 25) return glossary;
  const corpus = entries.map((e) => e.sourceText.toLowerCase()).join('\n');
  const relevant = glossary.filter(
    (g) => g.locked || (g.sourceTerm && corpus.includes(g.sourceTerm.toLowerCase())),
  );
  return relevant.length > 0 ? relevant.slice(0, 80) : glossary.slice(0, 25);
}

function selectBatchRelevantCharacters(characters: CharacterProfile[], entries: GeminiBatchEntryInput[]): CharacterProfile[] {
  if (characters.length <= 12) return characters;
  const speakers = new Set(entries.map((e) => e.speaker?.trim().toLowerCase()).filter(Boolean) as string[]);
  if (speakers.size === 0) return characters.slice(0, 8);
  const matched = characters.filter((c) => speakers.has(c.name.trim().toLowerCase()));
  return matched.length > 0 ? matched : characters.slice(0, 8);
}

async function translateSingleBatchOnce(
  apiKey: string,
  params: {
    jobId?: string;
    parentJobId?: string;
    model: string;
    hasFallbackModels?: boolean;
    thinkingLevel?: GeminiThinkingLevel;
    gameTitle?: string;
    mode: TranslationMode;
    profile: string;
    gameInstructions: string;
    entries: GeminiBatchEntryInput[];
    characters: CharacterProfile[];
    glossary: GlossaryTerm[];
    approvedExamples: Array<{ sourceText: string; targetText: string; speaker?: string }>;
  },
): Promise<GeminiBatchTranslateResponse> {
  const controller = new AbortController();
  const effectiveJobId = params.jobId || (params.parentJobId ? `${params.parentJobId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` : undefined);
  if (effectiveJobId) {
    activeJobs.set(effectiveJobId, controller);
    if (params.parentJobId) registerGeminiChildJob(params.parentJobId, effectiveJobId);
  }

  const start = Date.now();
  try {
    // Map long/UUID entry IDs to short sequential aliases ("0", "1", ...) inside the API call
    // to dramatically reduce output tokens and eliminate ID transcription mistakes.
    const aliasToRealId = new Map<string, string>();
    const protectedItems = params.entries.map((entry, idx) => {
      const alias = String(idx);
      aliasToRealId.set(alias, entry.id);
      const protectedRes = protectTokens(entry.sourceText);
      return {
        ...entry,
        alias,
        maskedText: protectedRes.maskedText,
        tokens: protectedRes.tokens,
      };
    });

    const filteredGlossary = selectBatchRelevantGlossary(params.glossary, params.entries);
    const filteredCharacters = selectBatchRelevantCharacters(params.characters, params.entries);

    const systemPrompt = buildGeminiTranslationSystemPrompt({
      gameTitle: params.gameTitle,
      mode: params.mode,
      profile: params.profile,
      gameInstructions: params.gameInstructions,
      glossary: filteredGlossary,
      characters: filteredCharacters,
      approvedExamples: params.approvedExamples,
    });

    const userPrompt = buildGeminiBatchUserPrompt(
      protectedItems.map(({ tokens: _t, alias, ...rest }) => ({ ...rest, id: alias })),
    );

    const ai = createClient(apiKey);
    const thinkingCfg = buildThinkingConfig(params.model, params.thinkingLevel, params.entries);

    // When reserve models exist, fail fast on 429 or hung requests so we switch immediately
    // instead of stalling the worker pool. Scale timeout cleanly for large 50–100 entry batches.
    const maxAttempts = params.hasFallbackModels ? 1 : 2;
    const timeoutMs = params.hasFallbackModels
      ? Math.min(20_000, 9_000 + params.entries.length * 160)
      : Math.min(45_000, 18_000 + params.entries.length * 280);
    const interaction = await runWithRetry(
      () =>
        withTimeout(
          ai.interactions.create({
            model: params.model,
            system_instruction: systemPrompt,
            input: userPrompt,
            ...(thinkingCfg ? { generation_config: thinkingCfg } : {}),
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: GEMINI_BATCH_JSON_SCHEMA as unknown as Record<string, unknown>,
            },
            store: false,
          }),
          timeoutMs,
          `Gemini translate (${params.model})`,
          controller.signal,
        ),
      controller.signal,
      maxAttempts,
      Boolean(params.hasFallbackModels),
    );

    const rawText = interaction.output_text?.trim() ?? '';
    if (!rawText) {
      return {
        ok: false,
        model: params.model,
        results: [],
        usage: extractUsage(interaction, Date.now() - start),
        error: 'Gemini returned an empty batch response.',
        errorCode: 'EMPTY_RESPONSE',
        rateLimitType: 'other',
      };
    }

    let parsed: { translations?: Array<{ id?: string; translatedText?: string }> };
    try {
      parsed = JSON.parse(rawText) as {
        translations?: Array<{ id?: string; translatedText?: string }>;
      };
    } catch {
      return {
        ok: false,
        model: params.model,
        results: [],
        usage: extractUsage(interaction, Date.now() - start),
        error: 'Gemini returned malformed JSON that could not be parsed.',
        errorCode: 'INVALID_JSON_RESPONSE',
        rateLimitType: 'invalid_json_response',
      };
    }
    const byRealId = new Map<string, string>();
    for (const row of parsed.translations ?? []) {
      if (typeof row.id === 'string' && typeof row.translatedText === 'string') {
        const realId = aliasToRealId.get(row.id) ?? row.id;
        byRealId.set(realId, row.translatedText);
      }
    }

    const results: GeminiBatchEntryResult[] = protectedItems.map((item) => {
      const maskedTranslation = byRealId.get(item.id);
      if (maskedTranslation === undefined) {
        return {
          id: item.id,
          translatedText: '',
          missingTokens: [],
          extraTokens: [],
          valid: false,
          error: 'Model omitted this entry ID from its response.',
        };
      }
      const restored = restoreTokens(maskedTranslation, item.tokens);
      const tokenValidation = validateTokenPreservation(item.sourceText, restored.restoredText);
      const valid =
        restored.missingTokens.length === 0 &&
        restored.extraTokens.length === 0 &&
        tokenValidation.valid;

      return {
        id: item.id,
        translatedText: restored.restoredText,
        missingTokens: restored.missingTokens,
        extraTokens: restored.extraTokens,
        valid,
        error: !valid
          ? `Placeholder mismatch: missing=${restored.missingTokens.join(',') || 'none'} extra=${restored.extraTokens.join(',') || 'none'}`
          : undefined,
      };
    });

    return {
      ok: true,
      model: params.model,
      results,
      usage: extractUsage(interaction, Date.now() - start),
    };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      model: params.model,
      results: [],
      error: details.message,
      errorCode: details.code,
      rateLimited: details.rateLimited,
      rateLimitType: details.errorKind,
    };
  } finally {
    if (effectiveJobId) {
      activeJobs.delete(effectiveJobId);
      unregisterGeminiChildJob(params.parentJobId, effectiveJobId);
    }
  }
}

export async function translateBatchWithAutoFallback(
  params: {
    model: string;
    fallbackModels?: string[];
    useCooldown?: boolean;
  },
  invoke: (model: string) => Promise<GeminiBatchTranslateResponse>,
): Promise<GeminiBatchTranslateResponse> {
  const rawOrdered = Array.from(
    new Set([params.model, ...(params.fallbackModels ?? [])].map((m) => m.trim()).filter(Boolean)),
  );
  // When cooldown circuit-breaker is enabled:
  // 1) Keep non-cooled-down models ahead of cooled-down ones.
  // 2) If primary is in cooldown, promote lastHealthyModel to the very front so subsequent
  //    batches jump straight to the working fast model without waterfalling through dead ones.
  // 3) Omit permanently failed models (404 / daily quota / 403) when healthy alternatives exist.
  let ordered = rawOrdered;
  if (params.useCooldown) {
    const healthy = rawOrdered.filter((m) => !isGeminiModelInCooldown(m));
    const transientCooled = rawOrdered.filter(
      (m) => isGeminiModelInCooldown(m) && !modelPermanentFailure.get(m),
    );
    const permanentCooled = rawOrdered.filter(
      (m) => isGeminiModelInCooldown(m) && modelPermanentFailure.get(m),
    );
    if (healthy.length > 0 && isGeminiModelInCooldown(params.model)) {
      const sortedByLatency = [...healthy].sort((a, b) => {
        const la = modelAvgLatencyMs.get(a);
        const lb = modelAvgLatencyMs.get(b);
        if (la !== undefined && lb !== undefined && la !== lb) return la - lb;
        if (la !== undefined && lb === undefined) return -1;
        if (la === undefined && lb !== undefined) return 1;
        if (lastHealthyModel) {
          if (a === lastHealthyModel) return -1;
          if (b === lastHealthyModel) return 1;
        }
        return rawOrdered.indexOf(a) - rawOrdered.indexOf(b);
      });
      ordered = [...sortedByLatency, ...transientCooled];
    } else if (healthy.length > 0) {
      ordered = [...healthy, ...transientCooled];
    } else if (transientCooled.length > 0) {
      ordered = [...transientCooled, ...permanentCooled];
    } else {
      ordered = rawOrdered;
    }
  }
  const fallbackLog: GeminiFallbackEvent[] = [];
  let lastRes: GeminiBatchTranslateResponse = {
    ok: false,
    model: params.model,
    results: [],
    error: 'No Gemini model specified.',
    rateLimitType: 'other',
  };

  for (let idx = 0; idx < ordered.length; idx += 1) {
    const currentModel = ordered[idx];
    const res = await invoke(currentModel);
    lastRes = res;
    if (res.ok) {
      if (params.useCooldown) {
        recordModelSuccess(currentModel, res.usage?.durationMs);
      }
      const skippedPrimary = ordered[0] !== params.model && currentModel !== params.model;
      return {
        ...res,
        fallbackUsed: idx > 0 || skippedPrimary,
        fallbackLog: fallbackLog.length > 0 ? fallbackLog : undefined,
      };
    }

    const kind: GeminiErrorKind = res.rateLimitType ?? 'other';
    if (params.useCooldown) {
      markModelCooldown(currentModel, kind);
    }
    if (!shouldFallbackOnError(kind) || idx >= ordered.length - 1) {
      return {
        ...res,
        fallbackUsed: fallbackLog.length > 0,
        fallbackLog: fallbackLog.length > 0 ? fallbackLog : undefined,
      };
    }

    const nextModel = ordered[idx + 1];
    fallbackLog.push({
      fromModel: currentModel,
      toModel: nextModel,
      reasonKa:
        kind === 'model_quota_or_rate_limit'
          ? `${currentModel} → ${nextModel} (ლიმიტი)`
          : `${currentModel} → ${nextModel}`,
      reasonEn:
        kind === 'model_quota_or_rate_limit'
          ? `${currentModel} → ${nextModel} (rate limit)`
          : `${currentModel} → ${nextModel}`,
      timestamp: new Date().toISOString(),
    });
    // Small jittered pause when pivoting off a 429 burst so concurrent workers don't stampede
    if (kind === 'model_quota_or_rate_limit') {
      await new Promise((r) => setTimeout(r, 80 + Math.floor(Math.random() * 140)));
    }
  }

  return {
    ...lastRes,
    fallbackUsed: fallbackLog.length > 0,
    fallbackLog: fallbackLog.length > 0 ? fallbackLog : undefined,
  };
}

export async function translateBatchWithGemini(
  apiKey: string | null,
  params: {
    jobId?: string;
    parentJobId?: string;
    model: string;
    fallbackModels?: string[];
    thinkingLevel?: GeminiThinkingLevel;
    gameTitle?: string;
    mode: TranslationMode;
    profile: string;
    gameInstructions: string;
    entries: GeminiBatchEntryInput[];
    characters: CharacterProfile[];
    glossary: GlossaryTerm[];
    approvedExamples: Array<{ sourceText: string; targetText: string; speaker?: string }>;
  },
): Promise<GeminiBatchTranslateResponse> {
  if (!apiKey) {
    return {
      ok: false,
      model: params.model,
      results: [],
      error: 'Gemini API key is not configured.',
      errorCode: 'API_KEY_MISSING',
      rateLimitType: 'api_key_invalid',
    };
  }
  if (params.entries.length === 0) {
    return { ok: true, model: params.model, results: [] };
  }

  const hasFallbackModels = (params.fallbackModels ?? []).some((m) => m.trim() && m.trim() !== params.model);

  return translateBatchWithAutoFallback(
    { model: params.model, fallbackModels: params.fallbackModels, useCooldown: true },
    (candidateModel) =>
      translateSingleBatchOnce(apiKey, {
        ...params,
        model: candidateModel,
        hasFallbackModels,
      }),
  );
}

export async function reviewTranslationWithGemini(
  apiKey: string | null,
  params: {
    jobId?: string;
    model: string;
    thinkingLevel?: GeminiThinkingLevel;
    gameTitle?: string;
    sourceText: string;
    translatedText: string;
    speaker?: string;
    characterProfile?: CharacterProfile;
    previousLine?: string;
    nextLine?: string;
    contextNote?: string;
    glossary: GlossaryTerm[];
    profile: string;
  },
): Promise<GeminiReviewResult> {
  if (!apiKey) {
    return {
      reviewedAt: new Date().toISOString(),
      model: params.model,
      meaningPreserved: true,
      hasIssue: false,
      warnings: [],
      suggestions: [],
      error: 'Gemini API key is not configured.',
    };
  }

  const start = Date.now();
  try {
    const ai = createClient(apiKey);
    const systemPrompt = buildGeminiReviewSystemPrompt({
      gameTitle: params.gameTitle,
      profile: params.profile,
      glossary: params.glossary,
      characterProfile: params.characterProfile,
    });

    const userPrompt = [
      params.speaker ? `Speaker: ${params.speaker}` : '',
      params.contextNote ? `Context: ${params.contextNote}` : '',
      params.previousLine ? `Previous line: ${params.previousLine}` : '',
      params.nextLine ? `Next line: ${params.nextLine}` : '',
      `Original English:\n${params.sourceText}`,
      `Current Georgian Translation:\n${params.translatedText}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const thinkingCfg = buildThinkingConfig(params.model, params.thinkingLevel);
    const interaction = await runWithRetry(() =>
      ai.interactions.create({
        model: params.model,
        system_instruction: systemPrompt,
        input: userPrompt,
        ...(thinkingCfg ? { generation_config: thinkingCfg } : {}),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: GEMINI_REVIEW_JSON_SCHEMA as unknown as Record<string, unknown>,
        },
        store: false,
      }),
    );

    const rawText = interaction.output_text?.trim() ?? '';
    if (!rawText) {
      throw new Error('Gemini returned an empty review response.');
    }

    const parsed = parseGeminiReviewPayload(rawText, params.model);
    return {
      ...parsed,
      usage: extractUsage(interaction, Date.now() - start),
    };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      reviewedAt: new Date().toISOString(),
      model: params.model,
      meaningPreserved: true,
      hasIssue: false,
      warnings: [],
      suggestions: [],
      error: details.message,
    };
  }
}

export async function countTokensWithGemini(
  apiKey: string | null,
  model: string,
  text: string,
): Promise<{ tokens: number | null; exact: boolean }> {
  if (!apiKey || !text) return { tokens: null, exact: false };
  try {
    const ai = createClient(apiKey);
    const res = await ai.models.countTokens({
      model,
      contents: text,
    });
    if (typeof res.totalTokens === 'number') {
      return { tokens: res.totalTokens, exact: true };
    }
    return { tokens: null, exact: false };
  } catch {
    return { tokens: null, exact: false };
  }
}
