import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import {
  buildNotReadyRelease,
  isValidGitHubRepoSlug,
  parseWindowsReleasePayload,
  type GitHubReleasePayloadLike,
} from './src/shared/releaseConfig.ts';
import {
  GEMINI_DEFAULT_MODEL,
  GEMINI_PRIVACY_NOTICE_EN,
  GEMINI_PRIVACY_NOTICE_KA,
} from './src/shared/geminiPrompts.ts';
import {
  cancelGeminiJob,
  countTokensWithGemini,
  listAvailableGeminiModels,
  reviewTranslationWithGemini,
  testGeminiModelTranslation,
  translateBatchWithGemini,
} from './electron/services/geminiService.ts';
import type {
  CharacterProfile,
  GeminiBatchEntryInput,
  GeminiThinkingLevel,
  GlossaryTerm,
  TranslationMode,
} from './src/shared/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getServerGeminiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  return key || null;
}

function maskKeyHint(key: string): string {
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      app: 'QartuGame',
      mode: 'browser-preview',
      localFilesystemAccess: false,
      localAIRequired: false,
      primaryAiProvider: 'gemini',
      geminiConfigured: Boolean(getServerGeminiKey()),
    });
  });

  app.get('/api/gemini/status', (_req, res) => {
    const key = getServerGeminiKey();
    res.json({
      configured: Boolean(key),
      source: key ? 'server_env' : 'none',
      maskedHint: key ? maskKeyHint(key) : undefined,
      encryptionAvailable: false,
      defaultModel: GEMINI_DEFAULT_MODEL,
      privacyNoticeEn: GEMINI_PRIVACY_NOTICE_EN,
      privacyNoticeKa: GEMINI_PRIVACY_NOTICE_KA,
    });
  });

  app.get('/api/gemini/models', async (_req, res) => {
    const key = getServerGeminiKey();
    const result = await listAvailableGeminiModels(key, key ? 'server_env' : 'none');
    res.json(result);
  });

  app.post('/api/gemini/test', async (req, res) => {
    const model = typeof req.body?.model === 'string' && req.body.model.trim()
      ? req.body.model.trim()
      : GEMINI_DEFAULT_MODEL;
    const result = await testGeminiModelTranslation(getServerGeminiKey(), model);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/gemini/translate', async (req, res) => {
    const body = (req.body ?? {}) as {
      jobId?: unknown;
      parentJobId?: unknown;
      model?: unknown;
      fallbackModels?: unknown;
      thinkingLevel?: unknown;
      gameTitle?: unknown;
      mode?: unknown;
      profile?: unknown;
      gameInstructions?: unknown;
      entries?: unknown;
      characters?: unknown;
      glossary?: unknown;
      approvedExamples?: unknown;
    };

    const model = typeof body.model === 'string' && body.model.trim()
      ? body.model.trim()
      : GEMINI_DEFAULT_MODEL;
    const entries = Array.isArray(body.entries) ? (body.entries as GeminiBatchEntryInput[]) : [];
    if (entries.length === 0) {
      res.status(400).json({ ok: false, model, results: [], error: 'No entries provided.' });
      return;
    }

    const mode: TranslationMode =
      body.mode === 'natural' ||
      body.mode === 'cinematic' ||
      body.mode === 'contextual' ||
      body.mode === 'literary' ||
      body.mode === 'ui' ||
      body.mode === 'manual'
        ? body.mode
        : 'natural';

    const thinkingLevel: GeminiThinkingLevel | undefined =
      body.thinkingLevel === 'minimal' ||
      body.thinkingLevel === 'low' ||
      body.thinkingLevel === 'medium' ||
      body.thinkingLevel === 'high'
        ? body.thinkingLevel
        : undefined;

    const fallbackModels = Array.isArray(body.fallbackModels)
      ? body.fallbackModels.filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
      : undefined;

    const result = await translateBatchWithGemini(getServerGeminiKey(), {
      jobId: typeof body.jobId === 'string' ? body.jobId : undefined,
      parentJobId: typeof body.parentJobId === 'string' ? body.parentJobId : undefined,
      model,
      fallbackModels,
      thinkingLevel,
      gameTitle: typeof body.gameTitle === 'string' ? body.gameTitle : undefined,
      mode,
      profile: typeof body.profile === 'string' ? body.profile : 'Natural Georgian',
      gameInstructions: typeof body.gameInstructions === 'string' ? body.gameInstructions : '',
      entries,
      characters: Array.isArray(body.characters) ? (body.characters as CharacterProfile[]) : [],
      glossary: Array.isArray(body.glossary) ? (body.glossary as GlossaryTerm[]) : [],
      approvedExamples: Array.isArray(body.approvedExamples)
        ? (body.approvedExamples as Array<{ sourceText: string; targetText: string; speaker?: string }>)
        : [],
    });

    res.status(result.ok ? 200 : result.rateLimited ? 429 : 400).json(result);
  });

  app.post('/api/gemini/review', async (req, res) => {
    const body = (req.body ?? {}) as {
      jobId?: unknown;
      model?: unknown;
      thinkingLevel?: unknown;
      gameTitle?: unknown;
      sourceText?: unknown;
      translatedText?: unknown;
      speaker?: unknown;
      characterProfile?: unknown;
      previousLine?: unknown;
      nextLine?: unknown;
      contextNote?: unknown;
      glossary?: unknown;
      profile?: unknown;
    };

    if (typeof body.sourceText !== 'string' || typeof body.translatedText !== 'string') {
      res.status(400).json({ error: 'sourceText and translatedText are required.' });
      return;
    }

    const model = typeof body.model === 'string' && body.model.trim()
      ? body.model.trim()
      : GEMINI_DEFAULT_MODEL;
    const thinkingLevel: GeminiThinkingLevel | undefined =
      body.thinkingLevel === 'minimal' ||
      body.thinkingLevel === 'low' ||
      body.thinkingLevel === 'medium' ||
      body.thinkingLevel === 'high'
        ? body.thinkingLevel
        : undefined;

    const result = await reviewTranslationWithGemini(getServerGeminiKey(), {
      jobId: typeof body.jobId === 'string' ? body.jobId : undefined,
      model,
      thinkingLevel,
      gameTitle: typeof body.gameTitle === 'string' ? body.gameTitle : undefined,
      sourceText: body.sourceText,
      translatedText: body.translatedText,
      speaker: typeof body.speaker === 'string' ? body.speaker : undefined,
      characterProfile:
        body.characterProfile && typeof body.characterProfile === 'object'
          ? (body.characterProfile as CharacterProfile)
          : undefined,
      previousLine: typeof body.previousLine === 'string' ? body.previousLine : undefined,
      nextLine: typeof body.nextLine === 'string' ? body.nextLine : undefined,
      contextNote: typeof body.contextNote === 'string' ? body.contextNote : undefined,
      glossary: Array.isArray(body.glossary) ? (body.glossary as GlossaryTerm[]) : [],
      profile: typeof body.profile === 'string' ? body.profile : 'Natural Georgian',
    });

    res.status(result.error ? 400 : 200).json(result);
  });

  app.post('/api/gemini/count-tokens', async (req, res) => {
    const model = typeof req.body?.model === 'string' && req.body.model.trim()
      ? req.body.model.trim()
      : GEMINI_DEFAULT_MODEL;
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    const result = await countTokensWithGemini(getServerGeminiKey(), model, text);
    res.json(result);
  });

  app.post('/api/gemini/cancel', (req, res) => {
    const jobId = typeof req.body?.jobId === 'string' ? req.body.jobId : '';
    res.json({ cancelled: jobId ? cancelGeminiJob(jobId) : false });
  });

  app.get('/api/release/latest', async (_req, res) => {
    const repoSlug = process.env.QARTUGAME_GITHUB_REPO?.trim() || 'Gogson25/QartuGame-Releases';
    if (!isValidGitHubRepoSlug(repoSlug)) {
      res.json(buildNotReadyRelease('not_configured'));
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const apiUrl = `https://api.github.com/repos/${repoSlug}/releases/latest`;
      const ghRes = await fetch(apiUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'QartuGame-Web/1.0',
        },
        signal: controller.signal,
      });
      if (ghRes.status === 404) {
        res.json(buildNotReadyRelease('no_release'));
        return;
      }
      if (!ghRes.ok) {
        res.json(buildNotReadyRelease('network_error'));
        return;
      }
      const data = (await ghRes.json()) as GitHubReleasePayloadLike;
      res.json(parseWindowsReleasePayload(data));
    } catch {
      res.json(buildNotReadyRelease('network_error'));
    } finally {
      clearTimeout(timeout);
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`QartuGame server running at http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start QartuGame server:', err);
  process.exit(1);
});
