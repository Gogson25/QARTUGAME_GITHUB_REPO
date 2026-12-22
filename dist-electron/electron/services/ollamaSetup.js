import { spawn } from 'child_process';
import fs from 'fs';
import https from 'https';
import path from 'path';
import { callLocalInference, checkOllamaStatus } from './localAiService.js';
const OFFICIAL_OLLAMA_WINDOWS_URL = 'https://ollama.com/download/OllamaSetup.exe';
const ALLOWED_OLLAMA_HOSTS = new Set([
    'ollama.com',
    'github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com',
    'github-releases.githubusercontent.com',
]);
let activeOllamaAbort = null;
export function isAllowedOllamaDownloadUrl(rawUrl) {
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'https:')
            return false;
        return ALLOWED_OLLAMA_HOSTS.has(parsed.hostname.toLowerCase());
    }
    catch {
        return false;
    }
}
export function cancelOllamaInstall() {
    if (!activeOllamaAbort)
        return false;
    activeOllamaAbort.abort();
    activeOllamaAbort = null;
    return true;
}
function downloadOllamaInstaller(url, destPath, signal, onProgress, maxRedirects = 6) {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(new Error('Ollama installation cancelled.'));
            return;
        }
        if (!isAllowedOllamaDownloadUrl(url)) {
            reject(new Error(`Blocked non-allowlisted Ollama download host: ${url}`));
            return;
        }
        const req = https.get(url, { headers: { 'User-Agent': 'QartuGame-Desktop/1.0' }, timeout: 90_000 }, (res) => {
            const code = res.statusCode ?? 0;
            if (code >= 300 && code < 400 && res.headers.location) {
                res.resume();
                if (maxRedirects <= 0) {
                    reject(new Error('Too many redirects while downloading Ollama.'));
                    return;
                }
                const nextUrl = new URL(res.headers.location, url).toString();
                downloadOllamaInstaller(nextUrl, destPath, signal, onProgress, maxRedirects - 1).then(resolve, reject);
                return;
            }
            if (code < 200 || code >= 300) {
                res.resume();
                reject(new Error(`Ollama download failed with HTTP ${code}.`));
                return;
            }
            const totalBytes = res.headers['content-length'] ? parseInt(res.headers['content-length'], 10) : undefined;
            let downloaded = 0;
            let lastEmit = 0;
            fs.mkdirSync(path.dirname(destPath), { recursive: true });
            const out = fs.createWriteStream(destPath);
            const cleanup = (err) => {
                out.destroy();
                try {
                    if (fs.existsSync(destPath))
                        fs.unlinkSync(destPath);
                }
                catch {
                    // ignore
                }
                reject(err);
            };
            const onAbort = () => {
                req.destroy(new Error('Ollama installation cancelled.'));
                cleanup(new Error('Ollama installation cancelled.'));
            };
            signal.addEventListener('abort', onAbort, { once: true });
            res.on('data', (chunk) => {
                downloaded += chunk.length;
                const now = Date.now();
                if (now - lastEmit > 150 || (totalBytes && downloaded >= totalBytes)) {
                    lastEmit = now;
                    onProgress(downloaded, totalBytes);
                }
            });
            res.pipe(out);
            out.on('finish', () => {
                signal.removeEventListener('abort', onAbort);
                out.close(() => {
                    onProgress(downloaded, totalBytes);
                    resolve();
                });
            });
            out.on('error', (err) => {
                signal.removeEventListener('abort', onAbort);
                cleanup(err);
            });
            res.on('error', (err) => {
                signal.removeEventListener('abort', onAbort);
                cleanup(err);
            });
        });
        req.on('timeout', () => req.destroy(new Error('Ollama download timed out.')));
        req.on('error', reject);
    });
}
function runSilentInstaller(installerPath) {
    return new Promise((resolve, reject) => {
        const child = spawn(installerPath, ['/VERYSILENT', '/NORESTART'], {
            shell: false,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stderr = '';
        child.stderr?.on('data', (chunk) => {
            if (stderr.length < 2048)
                stderr += chunk.toString('utf-8');
        });
        child.on('error', (err) => reject(new Error(`Could not start Ollama installer: ${err.message}`)));
        child.on('close', (code) => {
            if (code === 0)
                resolve();
            else
                reject(new Error(`Ollama installer exited with code ${code ?? 'unknown'}: ${stderr.trim() || 'installation failed'}`));
        });
    });
}
async function waitForOllamaService(endpoint, maxAttempts = 12) {
    for (let i = 0; i < maxAttempts; i += 1) {
        const status = await checkOllamaStatus(endpoint);
        if (status.reachable)
            return true;
        await new Promise((r) => setTimeout(r, 1500));
    }
    return false;
}
export async function installOllamaWindows(toolsDir, onProgress) {
    const existing = await checkOllamaStatus('http://127.0.0.1:11434');
    if (existing.cliInstalled && existing.reachable) {
        onProgress({ status: 'installed', message: `Ollama is already installed (${existing.cliVersion ?? 'ready'}).`, percent: 100 });
        return { ok: true };
    }
    if (process.platform !== 'win32') {
        const error = 'Automatic Ollama Windows installer runs only on Windows x64 desktop.';
        onProgress({ status: 'failed', message: error, error });
        return { ok: false, error };
    }
    if (activeOllamaAbort) {
        return { ok: false, error: 'Ollama installation is already in progress.' };
    }
    const controller = new AbortController();
    activeOllamaAbort = controller;
    const downloadsDir = path.join(toolsDir, '.downloads');
    const installerPath = path.join(downloadsDir, 'OllamaSetup.exe');
    try {
        onProgress({ status: 'downloading', message: 'Downloading official Ollama Windows installer...', percent: 0 });
        await downloadOllamaInstaller(OFFICIAL_OLLAMA_WINDOWS_URL, installerPath, controller.signal, (downloadedBytes, totalBytes) => {
            const percent = totalBytes && totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : undefined;
            onProgress({
                status: 'downloading',
                message: 'Downloading official Ollama Windows installer...',
                downloadedBytes,
                totalBytes,
                percent,
            });
        });
        onProgress({ status: 'installing', message: 'Installing Ollama silently...', percent: 100 });
        await runSilentInstaller(installerPath);
        onProgress({ status: 'verifying', message: 'Waiting for local Ollama service...' });
        const ready = await waitForOllamaService('http://127.0.0.1:11434');
        if (!ready) {
            const msg = 'Ollama installed, but the local service did not respond yet. Launch Ollama from the Start menu and click Verify.';
            onProgress({ status: 'failed', message: msg, error: msg });
            return { ok: false, error: msg };
        }
        onProgress({ status: 'installed', message: 'Ollama installed and local service is running.', percent: 100 });
        return { ok: true };
    }
    catch (err) {
        const error = err instanceof Error ? err.message : 'Ollama installation failed.';
        onProgress({ status: 'failed', message: error, error });
        return { ok: false, error };
    }
    finally {
        activeOllamaAbort = null;
        if (fs.existsSync(installerPath)) {
            try {
                fs.unlinkSync(installerPath);
            }
            catch {
                // ignore
            }
        }
    }
}
export async function verifyOllamaModelResponse(endpoint, model) {
    const res = await callLocalInference({
        endpoint,
        model,
        provider: 'ollama',
        systemPrompt: 'Translate briefly into natural Georgian. Output only the translation.',
        prompt: 'Start Game',
    });
    if (res.error) {
        return { ok: false, durationMs: res.durationMs, error: res.error };
    }
    if (!res.text.trim()) {
        return { ok: false, durationMs: res.durationMs, error: 'Model returned an empty response.' };
    }
    return { ok: true, sample: res.text.trim(), durationMs: res.durationMs };
}
