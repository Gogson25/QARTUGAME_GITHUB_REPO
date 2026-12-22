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

export async function getGeminiKeyStatus(): Promise<GeminiKeyStatus> {
  if (isElectronDesktop() && window.qartuAPI) {
    return window.qartuAPI.geminiGetKeyStatus();
  }
  try {
    const res = await fetch('/api/gemini/status');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as GeminiKeyStatus;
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
  const res = await fetch('/api/gemini/models');
  return (await res.json()) as GeminiModelsResponse;
}

export async function runGeminiModelTest(model: string): Promise<GeminiTestResponse> {
  if (isElectronDesktop() && window.qartuAPI) {
    return window.qartuAPI.geminiTestModel(model);
  }
  const res = await fetch('/api/gemini/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model }),
  });
  return (await res.json()) as GeminiTestResponse;
}

export async function runGeminiBatchTranslate(payload: {
  jobId?: string;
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
  const res = await fetch('/api/gemini/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as GeminiBatchTranslateResponse;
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
  const res = await fetch('/api/gemini/review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as GeminiReviewResult;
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
    return (await res.json()) as { tokens: number | null; exact: boolean };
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
    const data = (await res.json()) as { cancelled?: boolean };
    return Boolean(data.cancelled);
  } catch {
    return false;
  }
}
