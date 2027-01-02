import { parentPort, workerData } from 'worker_threads';
import type { OodleConfigState, ScanProgressEvent } from '../../src/shared/types.js';
import { autoAnalyzeAndExtractGame } from '../services/autoExtractPipeline.js';

export interface AnalysisWorkerInput {
  jobId: string;
  traceId: string;
  projectId: string;
  gameDir: string;
  toolsDir: string;
  resourcesPath?: string;
  workspaceRoot: string;
  aesKey?: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  profile?: 'localization_only' | 'localization_and_fonts' | 'full_advanced';
  spawnEnv?: NodeJS.ProcessEnv;
  oodleState?: OodleConfigState;
}

export type AnalysisWorkerMessage =
  | { type: 'progress'; jobId: string; traceId: string; progress: ScanProgressEvent }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; stage: string; message: string; jobId: string; traceId: string; meta?: Record<string, unknown> }
  | { type: 'result'; jobId: string; traceId: string; data: Awaited<ReturnType<typeof autoAnalyzeAndExtractGame>> }
  | { type: 'error'; jobId: string; traceId: string; errorName: string; errorMessage: string; stack?: string };

async function run() {
  const input = workerData as AnalysisWorkerInput;
  const send = (msg: AnalysisWorkerMessage) => parentPort?.postMessage(msg);

  send({
    type: 'log',
    level: 'info',
    stage: 'worker:analysis',
    message: `Worker started analysis for project ${input.projectId}`,
    jobId: input.jobId,
    traceId: input.traceId,
  });

  try {
    const result = await autoAnalyzeAndExtractGame({
      projectId: input.projectId,
      gameDir: input.gameDir,
      toolsDir: input.toolsDir,
      resourcesPath: input.resourcesPath,
      workspaceRoot: input.workspaceRoot,
      aesKey: input.aesKey,
      sourceLanguage: input.sourceLanguage,
      targetLanguage: input.targetLanguage,
      profile: input.profile,
      spawnEnv: input.spawnEnv,
      oodleState: input.oodleState,
      onProgress: (progress) => {
        send({
          type: 'progress',
          jobId: input.jobId,
          traceId: input.traceId,
          progress,
        });
      },
    });

    send({
      type: 'result',
      jobId: input.jobId,
      traceId: input.traceId,
      data: result,
    });
  } catch (err) {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    send({
      type: 'error',
      jobId: input.jobId,
      traceId: input.traceId,
      errorName: errorObj.name,
      errorMessage: errorObj.message,
      stack: errorObj.stack,
    });
  }
}

void run();
