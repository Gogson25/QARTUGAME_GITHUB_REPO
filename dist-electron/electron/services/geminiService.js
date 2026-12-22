import { GoogleGenAI } from '@google/genai';
import { buildGeminiBatchUserPrompt, buildGeminiReviewSystemPrompt, buildGeminiTranslationSystemPrompt, GEMINI_BATCH_JSON_SCHEMA, GEMINI_CANDIDATE_MODELS, GEMINI_REVIEW_JSON_SCHEMA, GEMINI_TEST_SAMPLE, parseGeminiReviewPayload, } from '../../src/shared/geminiPrompts.js';
import { protectTokens, restoreTokens, validateTokenPreservation } from '../../src/shared/tokenProtector.js';
const activeJobs = new Map();
export function cancelGeminiJob(jobId) {
    const ctrl = activeJobs.get(jobId);
    if (!ctrl)
        return false;
    ctrl.abort();
    activeJobs.delete(jobId);
    return true;
}
function createClient(apiKey) {
    return new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
}
function extractErrorDetails(err) {
    const raw = err instanceof Error ? err.message : String(err);
    const statusMatch = raw.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
    const status = statusMatch ? Number(statusMatch[1]) : undefined;
    const lower = raw.toLowerCase();
    if (lower.includes('api_key_invalid') || lower.includes('api key not valid') || status === 401) {
        return {
            message: 'Gemini API key is invalid or unauthorized. Please verify the configured key.',
            code: 'API_KEY_INVALID',
            rateLimited: false,
            status,
        };
    }
    if (lower.includes('permission_denied') || status === 403) {
        return {
            message: 'Permission denied for this Gemini model or API key. Verify account access and billing tier.',
            code: 'PERMISSION_DENIED',
            rateLimited: false,
            status,
        };
    }
    if (lower.includes('resource_exhausted') || status === 429 || lower.includes('quota')) {
        return {
            message: 'Gemini quota or rate limit reached (429). Wait briefly or use a billing-enabled key if accessing a paid model.',
            code: 'RESOURCE_EXHAUSTED',
            rateLimited: true,
            status,
        };
    }
    if (lower.includes('not_found') || status === 404) {
        return {
            message: 'The selected Gemini model is unavailable for this API key or region (404).',
            code: 'MODEL_NOT_FOUND',
            rateLimited: false,
            status,
        };
    }
    if (lower.includes('abort')) {
        return {
            message: 'Translation request cancelled by user.',
            code: 'CANCELLED',
            rateLimited: false,
        };
    }
    return {
        message: raw.slice(0, 400),
        code: 'UPSTREAM_ERROR',
        rateLimited: false,
        status,
    };
}
function extractUsage(interaction, durationMs) {
    const usageRaw = interaction?.usage;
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
function isRetryable(code, status) {
    return code === 'RESOURCE_EXHAUSTED' || (status !== undefined && status >= 500 && status <= 504);
}
async function sleep(ms, signal) {
    await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('Aborted'));
        }, { once: true });
    });
}
async function runWithRetry(fn, signal, maxAttempts = 3) {
    let lastErr;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        if (signal?.aborted)
            throw new Error('Aborted');
        try {
            return await fn();
        }
        catch (err) {
            lastErr = err;
            const details = extractErrorDetails(err);
            if (attempt >= maxAttempts || !isRetryable(details.code, details.status) || signal?.aborted) {
                throw err;
            }
            await sleep(Math.min(8000, 1200 * Math.pow(2, attempt - 1)), signal);
        }
    }
    throw lastErr;
}
function buildThinkingConfig(model, level) {
    if (!level)
        return undefined;
    // gemini-4-argon rejects "minimal" with 400
    if (model === 'gemini-4-argon' && level === 'minimal') {
        return { thinking_level: 'low' };
    }
    return { thinking_level: level };
}
export async function listAvailableGeminiModels(apiKey, source) {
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
        const catalog = new Map();
        const pager = await ai.models.list();
        for await (const model of pager) {
            const bare = (model.name ?? '').replace(/^models\//, '');
            if (!bare)
                continue;
            catalog.set(bare, {
                inputTokenLimit: typeof model.inputTokenLimit === 'number' ? model.inputTokenLimit : undefined,
                outputTokenLimit: typeof model.outputTokenLimit === 'number' ? model.outputTokenLimit : undefined,
                displayName: typeof model.displayName === 'string' ? model.displayName : undefined,
            });
        }
        const models = GEMINI_CANDIDATE_MODELS.map((candidate) => {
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
        // Also include other usable general Gemini text models found (e.g. gemini-4-neon, gemini-3.5-flash-lite)
        const extraOrder = ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'];
        for (const extraId of extraOrder) {
            const hit = catalog.get(extraId);
            if (hit && !models.some((m) => m.id === extraId)) {
                models.push({
                    id: extraId,
                    displayName: hit.displayName || extraId,
                    role: 'other',
                    descriptionEn: 'Additional Gemini model returned live by your API account.',
                    descriptionKa: 'დამატებითი Gemini მოდელი, რომელიც ხელმისაწვდომია თქვენს API ანგარიშზე.',
                    requiresPaidKey: extraId.startsWith('gemini-4-') && extraId !== 'gemini-4-hydrogen',
                    available: true,
                    status: 'available',
                    inputTokenLimit: hit.inputTokenLimit,
                    outputTokenLimit: hit.outputTokenLimit,
                    recommended: false,
                });
            }
        }
        return {
            configured: true,
            source,
            checkedAt,
            models,
        };
    }
    catch (err) {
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
export async function testGeminiModelTranslation(apiKey, model) {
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
        const interaction = await ai.interactions.create({
            model,
            system_instruction: 'You are a senior Georgian game localizer. Translate the English dialogue line into natural, idiomatic, sarcastic Georgian matching game dialogue. Return ONLY the Georgian line.',
            input: `Speaker: Scout (sarcastic, casual)\nText: ${GEMINI_TEST_SAMPLE}`,
            store: false,
        });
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
    }
    catch (err) {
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
export async function translateBatchWithGemini(apiKey, params) {
    if (!apiKey) {
        return {
            ok: false,
            model: params.model,
            results: [],
            error: 'Gemini API key is not configured.',
            errorCode: 'API_KEY_MISSING',
        };
    }
    if (params.entries.length === 0) {
        return { ok: true, model: params.model, results: [] };
    }
    const controller = new AbortController();
    if (params.jobId)
        activeJobs.set(params.jobId, controller);
    const start = Date.now();
    try {
        const protectedItems = params.entries.map((entry) => {
            const protectedRes = protectTokens(entry.sourceText);
            return {
                ...entry,
                maskedText: protectedRes.maskedText,
                tokens: protectedRes.tokens,
            };
        });
        const systemPrompt = buildGeminiTranslationSystemPrompt({
            gameTitle: params.gameTitle,
            mode: params.mode,
            profile: params.profile,
            gameInstructions: params.gameInstructions,
            glossary: params.glossary,
            characters: params.characters,
            approvedExamples: params.approvedExamples,
        });
        const userPrompt = buildGeminiBatchUserPrompt(protectedItems.map(({ tokens: _t, ...rest }) => rest));
        const ai = createClient(apiKey);
        const thinkingCfg = buildThinkingConfig(params.model, params.thinkingLevel);
        const interaction = await runWithRetry(() => ai.interactions.create({
            model: params.model,
            system_instruction: systemPrompt,
            input: userPrompt,
            ...(thinkingCfg ? { generation_config: thinkingCfg } : {}),
            response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: GEMINI_BATCH_JSON_SCHEMA,
            },
            store: false,
        }), controller.signal);
        const rawText = interaction.output_text?.trim() ?? '';
        if (!rawText) {
            return {
                ok: false,
                model: params.model,
                results: [],
                usage: extractUsage(interaction, Date.now() - start),
                error: 'Gemini returned an empty batch response.',
                errorCode: 'EMPTY_RESPONSE',
            };
        }
        const parsed = JSON.parse(rawText);
        const byId = new Map();
        for (const row of parsed.translations ?? []) {
            if (typeof row.id === 'string' && typeof row.translatedText === 'string') {
                byId.set(row.id, row.translatedText);
            }
        }
        const results = protectedItems.map((item) => {
            const maskedTranslation = byId.get(item.id);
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
            const valid = restored.missingTokens.length === 0 &&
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
    }
    catch (err) {
        const details = extractErrorDetails(err);
        return {
            ok: false,
            model: params.model,
            results: [],
            error: details.message,
            errorCode: details.code,
            rateLimited: details.rateLimited,
        };
    }
    finally {
        if (params.jobId)
            activeJobs.delete(params.jobId);
    }
}
export async function reviewTranslationWithGemini(apiKey, params) {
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
        const interaction = await runWithRetry(() => ai.interactions.create({
            model: params.model,
            system_instruction: systemPrompt,
            input: userPrompt,
            ...(thinkingCfg ? { generation_config: thinkingCfg } : {}),
            response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: GEMINI_REVIEW_JSON_SCHEMA,
            },
            store: false,
        }));
        const rawText = interaction.output_text?.trim() ?? '';
        if (!rawText) {
            throw new Error('Gemini returned an empty review response.');
        }
        const parsed = parseGeminiReviewPayload(rawText, params.model);
        return {
            ...parsed,
            usage: extractUsage(interaction, Date.now() - start),
        };
    }
    catch (err) {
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
export async function countTokensWithGemini(apiKey, model, text) {
    if (!apiKey || !text)
        return { tokens: null, exact: false };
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
    }
    catch {
        return { tokens: null, exact: false };
    }
}
