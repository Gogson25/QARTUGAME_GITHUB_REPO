import { execFile } from 'child_process';
import os from 'os';
import type { HardwareInfo, OllamaPullProgress, OllamaStatusResult } from '../../src/shared/types.js';
import { isAllowedLocalAiEndpoint } from './pathGuard.js';

const activeJobs = new Map<string, AbortController>();

export function detectSystemHardware(): HardwareInfo {
  const cpus = os.cpus();
  const totalRamGb = Math.round(os.totalmem() / 1024 / 1024 / 1024);
  const freeRamGb = Math.round(os.freemem() / 1024 / 1024 / 1024);
  return {
    platform: `${os.platform()} ${os.release()} (${os.arch()})`,
    cpuModel: cpus[0]?.model ?? 'Unknown CPU',
    cpuCores: cpus.length,
    totalRamGb,
    freeRamGb,
    gpuName: process.platform === 'win32' ? 'Detecting on Windows via WMI/DirectX' : 'Host GPU not queried in container',
    vramGb: 0,
    freeDiskGb: 0,
    detected: true,
  };
}

function checkOllamaCli(): Promise<{ installed: boolean; version?: string }> {
  return new Promise((resolve) => {
    execFile('ollama', ['--version'], { shell: false, timeout: 4000 }, (err, stdout, stderr) => {
      if (err) {
        resolve({ installed: false });
        return;
      }
      const text = `${stdout} ${stderr}`.trim();
      resolve({ installed: true, version: text || 'installed' });
    });
  });
}

export async function checkOllamaStatus(endpoint: string): Promise<OllamaStatusResult> {
  const cli = await checkOllamaCli();
  if (!isAllowedLocalAiEndpoint(endpoint)) {
    return {
      cliInstalled: cli.installed,
      cliVersion: cli.version,
      reachable: false,
      endpoint,
      models: [],
      error: 'Only localhost / 127.0.0.1 endpoints are allowed by default.',
    };
  }
  try {
    const clean = endpoint.replace(/\/$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`${clean}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) {
      return {
        cliInstalled: cli.installed,
        cliVersion: cli.version,
        reachable: false,
        endpoint: clean,
        models: [],
        error: `Ollama HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as {
      models?: Array<{ name: string; size?: number; modified_at?: string }>;
    };
    return {
      cliInstalled: cli.installed,
      cliVersion: cli.version,
      reachable: true,
      endpoint: clean,
      models: (data.models ?? []).map((m) => ({
        name: m.name,
        sizeBytes: m.size ?? 0,
        modifiedAt: m.modified_at,
      })),
    };
  } catch (err) {
    return {
      cliInstalled: cli.installed,
      cliVersion: cli.version,
      reachable: false,
      endpoint,
      models: [],
      error: err instanceof Error ? err.message : 'Ollama service is not reachable.',
    };
  }
}

export async function pullOllamaModel(
  endpoint: string,
  model: string,
  onProgress: (p: OllamaPullProgress) => void,
): Promise<{ ok: boolean; error?: string }> {
  if (!isAllowedLocalAiEndpoint(endpoint)) {
    return { ok: false, error: 'Blocked non-local endpoint.' };
  }
  const clean = endpoint.replace(/\/$/, '');
  const trimmedModel = model.trim();
  if (!trimmedModel || /[^a-zA-Z0-9._:\-/]/.test(trimmedModel)) {
    return { ok: false, error: 'Invalid model identifier.' };
  }

  const controller = new AbortController();
  activeJobs.set(`pull:${trimmedModel}`, controller);

  try {
    const res = await fetch(`${clean}/api/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: trimmedModel, stream: true }),
      signal: controller.signal,
    });

    if (!res.ok || !res.body) {
      return { ok: false, error: `Ollama pull returned HTTP ${res.status}` };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const evt = JSON.parse(line) as {
            status?: string;
            completed?: number;
            total?: number;
            error?: string;
          };
          if (evt.error) {
            onProgress({ model: trimmedModel, status: 'error', error: evt.error, done: true });
            return { ok: false, error: evt.error };
          }
          const percent =
            evt.total && evt.completed ? Math.min(100, Math.round((evt.completed / evt.total) * 100)) : undefined;
          onProgress({
            model: trimmedModel,
            status: evt.status ?? 'downloading',
            completed: evt.completed,
            total: evt.total,
            percent,
          });
        } catch {
          // ignore malformed NDJSON chunk
        }
      }
    }

    onProgress({ model: trimmedModel, status: 'success', percent: 100, done: true });
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Download cancelled or failed.';
    onProgress({ model: trimmedModel, status: 'error', error: message, done: true });
    return { ok: false, error: message };
  } finally {
    activeJobs.delete(`pull:${trimmedModel}`);
  }
}

export async function deleteOllamaModel(endpoint: string, model: string): Promise<{ ok: boolean; error?: string }> {
  if (!isAllowedLocalAiEndpoint(endpoint)) {
    return { ok: false, error: 'Blocked non-local endpoint.' };
  }
  const clean = endpoint.replace(/\/$/, '');
  try {
    const res = await fetch(`${clean}/api/delete`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: model.trim() }),
    });
    if (!res.ok) return { ok: false, error: `Ollama delete HTTP ${res.status}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Delete failed.' };
  }
}

export function cancelActiveJob(jobId: string): boolean {
  const controller = activeJobs.get(jobId);
  if (!controller) return false;
  controller.abort();
  activeJobs.delete(jobId);
  return true;
}

export function cancelAllLocalAiJobs(): number {
  let count = 0;
  for (const [jobId, controller] of Array.from(activeJobs.entries())) {
    try {
      controller.abort();
      count += 1;
    } catch {
      // Ignore abort errors on shutdown
    }
    activeJobs.delete(jobId);
  }
  return count;
}

export async function callLocalInference(payload: {
  jobId?: string;
  endpoint: string;
  model: string;
  prompt: string;
  systemPrompt: string;
  provider: 'ollama' | 'llamacpp';
}): Promise<{ text: string; durationMs: number; error?: string }> {
  if (!isAllowedLocalAiEndpoint(payload.endpoint)) {
    return { text: '', durationMs: 0, error: 'Blocked non-local AI endpoint.' };
  }
  const clean = payload.endpoint.replace(/\/$/, '');
  const start = Date.now();
  const controller = new AbortController();
  const jobId = payload.jobId;
  if (jobId) activeJobs.set(jobId, controller);

  try {
    if (payload.provider === 'ollama') {
      const res = await fetch(`${clean}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: payload.model,
          stream: false,
          options: { temperature: 0.3 },
          messages: [
            { role: 'system', content: payload.systemPrompt },
            { role: 'user', content: payload.prompt },
          ],
        }),
      });
      if (!res.ok) {
        return { text: '', durationMs: Date.now() - start, error: `Ollama HTTP ${res.status}` };
      }
      const data = (await res.json()) as { message?: { content?: string } };
      return { text: data.message?.content?.trim() ?? '', durationMs: Date.now() - start };
    }

    const res = await fetch(`${clean}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: payload.model,
        temperature: 0.3,
        messages: [
          { role: 'system', content: payload.systemPrompt },
          { role: 'user', content: payload.prompt },
        ],
      }),
    });
    if (!res.ok) {
      return { text: '', durationMs: Date.now() - start, error: `llama.cpp HTTP ${res.status}` };
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return { text: data.choices?.[0]?.message?.content?.trim() ?? '', durationMs: Date.now() - start };
  } catch (err) {
    return {
      text: '',
      durationMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Local AI request failed or cancelled.',
    };
  } finally {
    if (jobId) activeJobs.delete(jobId);
  }
}
