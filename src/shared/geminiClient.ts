import type {
  CharacterProfile,
  GeminiBatchEntryInput,
  GeminiBatchTranslateResponse,
  GeminiKeyStatus,
  GeminiModelsResponse,
  GeminiReviewResult,
  GeminiTestResponse,
  GeminiThinkingLevel,
  GlossaryTerm,
  TranslationMode,
} from './types';
import { GEMINI_PRIVACY_NOTICE_EN, GEMINI_PRIVACY_NOTICE_KA } from './geminiPrompts';

function isElectronDesktop(): boolean {
  return typeof window !== 'undefined' && Boolean(window.qartuAPI?.isDesktop);
}

async function safeJsonResponse<T>(res: Response): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return {
      ok: false,
      error: `Backend API returned non-JSON response (HTTP ${res.status}). Ensure server.ts is running.`,
    };
  }
  try {
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      error: `Backend API returned malformed JSON (HTTP ${res.status}).`,
    };
  }
}

export async function getGeminiKeyStatus(): Promise<GeminiKeyStatus> {
  if (isElectronDesktop() && window.qartuAPI) {
    return window.qartuAPI.geminiGetKeyStatus();
  }
  try {
    const res = await fetch('/api/gemini/status');
    const parsed = await safeJsonResponse<GeminiKeyStatus>(res);
    if (!res.ok || !parsed.ok) {
      throw new Error(parsed.ok ? `HTTP ${res.status}` : parsed.error);
    }
    return parsed.data;
  } catch {
    return {
      configured: false,
      source: 'none',
      encryptionAvailable: false,
      privacyNoticeEn: GEMINI_PRIVACY_NOTICE_EN,
      privacyNoticeKa: GEMINI_PRIVACY_NOTICE_KA,
    };
  }
}

export async function fetchAvailableGeminiModels(): Promise<GeminiModelsResponse> {
  if (isElectronDesktop() && window.qartuAPI) {
    return window.qartuAPI.geminiListModels();
  }
  try {
    const res = await fetch('/api/gemini/models');
    const parsed = await safeJsonResponse<GeminiModelsResponse>(res);
    if (!parsed.ok) {
      return {
        configured: false,
        source: 'none',
        checkedAt: new Date().toISOString(),
        models: [],
        error: parsed.error,
      };
    }
    return parsed.data;
  } catch (err) {
    return {
      configured: false,
      source: 'none',
      checkedAt: new Date().toISOString(),
      models: [],
      error: err instanceof Error ? `Failed to reach Gemini backend: ${err.message}` : 'Failed to reach Gemini backend.',
    };
  }
}

export async function runGeminiModelTest(model: string): Promise<GeminiTestResponse> {
  if (isElectronDesktop() && window.qartuAPI) {
    return window.qartuAPI.geminiTestModel(model);
  }
  try {
    const res = await fetch('/api/gemini/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
    });
    const parsed = await safeJsonResponse<GeminiTestResponse>(res);
    if (!parsed.ok) {
      return {
        ok: false,
        model,
        sampleSource: '',
        error: parsed.error,
        errorCode: 'BACKEND_UNREACHABLE',
      };
    }
    return parsed.data;
  } catch (err) {
    return {
      ok: false,
      model,
      sampleSource: '',
      error: err instanceof Error ? `Failed to reach Gemini backend: ${err.message}` : 'Failed to reach Gemini backend.',
      errorCode: 'NETWORK_ERROR',
    };
  }
}

export async function runGeminiBatchTranslate(payload: {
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
}): Promise<GeminiBatchTranslateResponse> {
  if (isElectronDesktop() && window.qartuAPI) {
    return window.qartuAPI.geminiTranslateBatch(payload);
  }
  try {
    const res = await fetch('/api/gemini/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const parsed = await safeJsonResponse<GeminiBatchTranslateResponse>(res);
    if (!parsed.ok) {
      return {
        ok: false,
        model: payload.model,
        results: [],
        error: parsed.error,
        errorCode: 'BACKEND_UNREACHABLE',
        rateLimitType: 'network_error',
      };
    }
    return parsed.data;
  } catch (err) {
    return {
      ok: false,
      model: payload.model,
      results: [],
      error:
        err instanceof Error
          ? `Failed to reach Gemini translation server: ${err.message}`
          : 'Failed to reach Gemini translation server.',
      errorCode: 'NETWORK_ERROR',
      rateLimitType: 'network_error',
    };
  }
}

export async function runGeminiQualityReview(payload: {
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
}): Promise<GeminiReviewResult> {
  if (isElectronDesktop() && window.qartuAPI) {
    return window.qartuAPI.geminiReviewTranslation(payload);
  }
  try {
    const res = await fetch('/api/gemini/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const parsed = await safeJsonResponse<GeminiReviewResult>(res);
    if (!parsed.ok) {
      return {
        reviewedAt: new Date().toISOString(),
        model: payload.model,
        meaningPreserved: true,
        hasIssue: false,
        warnings: [],
        suggestions: [],
        error: parsed.error,
      };
    }
    return parsed.data;
  } catch (err) {
    return {
      reviewedAt: new Date().toISOString(),
      model: payload.model,
      meaningPreserved: true,
      hasIssue: false,
      warnings: [],
      suggestions: [],
      error: err instanceof Error ? `Failed to reach Gemini backend: ${err.message}` : 'Failed to reach Gemini backend.',
    };
  }
}

export async function countGeminiTokens(model: string, text: string): Promise<{ tokens: number | null; exact: boolean }> {
  if (isElectronDesktop() && window.qartuAPI) {
    return window.qartuAPI.geminiCountTokens(model, text);
  }
  try {
    const res = await fetch('/api/gemini/count-tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, text }),
    });
    if (!res.ok) return { tokens: null, exact: false };
    const parsed = await safeJsonResponse<{ tokens: number | null; exact: boolean }>(res);
    return parsed.ok ? parsed.data : { tokens: null, exact: false };
  } catch {
    return { tokens: null, exact: false };
  }
}

export async function cancelGeminiRequest(jobId: string): Promise<boolean> {
  if (isElectronDesktop() && window.qartuAPI) {
    return window.qartuAPI.cancelJob(jobId);
  }
  try {
    const res = await fetch('/api/gemini/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId }),
    });
    const parsed = await safeJsonResponse<{ cancelled?: boolean }>(res);
    return parsed.ok && Boolean(parsed.data.cancelled);
  } catch {
    return false;
  }
}
