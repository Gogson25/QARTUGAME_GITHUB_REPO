import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Worker } from 'worker_threads';
import type { ScanProgressEvent } from '../../src/shared/types.js';
import type { AnalysisWorkerInput, AnalysisWorkerMessage } from '../workers/analysisWorker.js';
import { autoAnalyzeAndExtractGame } from './autoExtractPipeline.js';
import { createTraceId, getAppLogger } from './loggerService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface ActiveWorkerJob {
  jobId: string;
  traceId: string;
  projectId: string;
  startedAt: number;
  cancel: () => Promise<void>;
}

const activeJobs = new Map<string, ActiveWorkerJob>();

function resolveAnalysisWorkerPath(): string | null {
  const candidates = [
    path.join(__dirname, '..', 'workers', 'analysisWorker.js'),
    path.join(__dirname, 'workers', 'analysisWorker.js'),
  ];
  for (const cand of candidates) {
    try {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
        return cand;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

export async function cancelAnalysisJob(jobId: string): Promise<boolean> {
  const job = activeJobs.get(jobId);
  if (!job) return false;
  await job.cancel();
  activeJobs.delete(jobId);
  getAppLogger()?.info('worker:cancel', `Cancelled analysis job ${jobId}`, {
    jobId,
    traceId: job.traceId,
    projectId: job.projectId,
  });
  return true;
}

export function listActiveAnalysisJobs(): Array<{ jobId: string; projectId: string; startedAt: number }> {
  return Array.from(activeJobs.values()).map((j) => ({
    jobId: j.jobId,
    projectId: j.projectId,
    startedAt: j.startedAt,
  }));
}

/**
 * Executes `autoAnalyzeAndExtractGame` inside a dedicated Node worker thread so the Electron
 * main process and UI remain responsive. Falls back cleanly to in-process async execution
 * only if the compiled worker script is unavailable (e.g. direct tsx unit test runner).
 */
export async function runAutoAnalyzeInWorker(params: Omit<AnalysisWorkerInput, 'jobId' | 'traceId'> & {
  jobId?: string;
  traceId?: string;
  onProgress?: (event: ScanProgressEvent) => void;
}): Promise<Awaited<ReturnType<typeof autoAnalyzeAndExtractGame>>> {
  const jobId = params.jobId || `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const traceId = params.traceId || createTraceId('scan');
  const logger = getAppLogger();
  const startedAt = Date.now();

  logger?.write({
    level: 'info',
    process: 'main',
    event: 'start',
    stage: 'game:autoAnalyzeAndExtract',
    message: `Starting analysis job ${jobId} for project ${params.projectId}`,
    jobId,
    traceId,
    projectId: params.projectId,
    meta: {
      gameDir: params.gameDir,
      profile: params.profile ?? 'localization_and_fonts',
      targetLanguage: params.targetLanguage ?? 'ka',
    },
  });

  const workerPath = resolveAnalysisWorkerPath();
  if (!workerPath) {
    // Graceful fallback for direct TS execution contexts (e.g. unit tests)
    try {
      const result = await autoAnalyzeAndExtractGame({
        projectId: params.projectId,
        gameDir: params.gameDir,
        toolsDir: params.toolsDir,
        resourcesPath: params.resourcesPath,
        workspaceRoot: params.workspaceRoot,
        aesKey: params.aesKey,
        sourceLanguage: params.sourceLanguage,
        targetLanguage: params.targetLanguage,
        profile: params.profile,
        spawnEnv: params.spawnEnv,
        oodleState: params.oodleState,
        onProgress: params.onProgress,
      });
      logger?.write({
        level: 'info',
        process: 'main',
        event: 'complete',
        stage: 'game:autoAnalyzeAndExtract',
        message: `Completed in-process analysis job ${jobId}`,
        jobId,
        traceId,
        projectId: params.projectId,
        durationMs: Date.now() - startedAt,
        counts: {
          entries: result.entries.length,
          fonts: result.fonts.length,
          assets: result.assets.length,
        },
      });
      return result;
    } catch (err) {
      logger?.error('game:autoAnalyzeAndExtract', err, { jobId, traceId, projectId: params.projectId });
      throw err;
    }
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const workerInput: AnalysisWorkerInput = {
      jobId,
      traceId,
      projectId: params.projectId,
      gameDir: params.gameDir,
      toolsDir: params.toolsDir,
      resourcesPath: params.resourcesPath,
      workspaceRoot: params.workspaceRoot,
      aesKey: params.aesKey,
      sourceLanguage: params.sourceLanguage,
      targetLanguage: params.targetLanguage,
      profile: params.profile,
      spawnEnv: params.spawnEnv,
      oodleState: params.oodleState,
    };

    const worker = new Worker(workerPath, { workerData: workerInput });
    const workerId = `w_${worker.threadId}`;

    const cleanup = () => {
      activeJobs.delete(jobId);
    };

    activeJobs.set(jobId, {
      jobId,
      traceId,
      projectId: params.projectId,
      startedAt,
      cancel: async () => {
        if (!settled) {
          settled = true;
          await worker.terminate();
          reject(new Error('Analysis cancelled by user.'));
        }
      },
    });

    worker.on('message', (msg: AnalysisWorkerMessage) => {
      if (msg.type === 'progress') {
        params.onProgress?.(msg.progress);
      } else if (msg.type === 'log') {
        logger?.write({
          level: msg.level,
          process: 'worker',
          workerId,
          event: 'log',
          stage: msg.stage,
          message: msg.message,
          jobId: msg.jobId,
          traceId: msg.traceId,
          projectId: params.projectId,
          meta: msg.meta,
        });
      } else if (msg.type === 'result') {
        if (settled) return;
        settled = true;
        cleanup();
        logger?.write({
          level: 'info',
          process: 'main',
          workerId,
          event: 'complete',
          stage: 'game:autoAnalyzeAndExtract',
          message: `Completed worker analysis job ${jobId}`,
          jobId,
          traceId,
          projectId: params.projectId,
          durationMs: Date.now() - startedAt,
          counts: {
            entries: msg.data.entries.length,
            fonts: msg.data.fonts.length,
            assets: msg.data.assets.length,
          },
        });
        resolve(msg.data);
      } else if (msg.type === 'error') {
        if (settled) return;
        settled = true;
        cleanup();
        const err = new Error(msg.errorMessage || 'Worker analysis failed.');
        err.name = msg.errorName || 'WorkerError';
        if (msg.stack) err.stack = msg.stack;
        logger?.error('game:autoAnalyzeAndExtract', err, {
          process: 'worker',
          workerId,
          jobId,
          traceId,
          projectId: params.projectId,
          durationMs: Date.now() - startedAt,
        });
        reject(err);
      }
    });

    worker.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      logger?.error('worker:threadError', err, {
        process: 'worker',
        workerId,
        jobId,
        traceId,
        projectId: params.projectId,
        durationMs: Date.now() - startedAt,
      });
      reject(err);
    });

    worker.on('exit', (code) => {
      cleanup();
      if (!settled && code !== 0) {
        settled = true;
        const err = new Error(`Analysis worker exited unexpectedly with code ${code}.`);
        logger?.error('worker:unexpectedExit', err, {
          process: 'worker',
          workerId,
          jobId,
          traceId,
          projectId: params.projectId,
          durationMs: Date.now() - startedAt,
        });
        reject(err);
      }
    });
  });
}
