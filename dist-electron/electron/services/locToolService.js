import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { getInstalledToolExecutable } from './dependencyManager.js';
function runCli(exePath, args, cwd) {
    return new Promise((resolve) => {
        let stdout = '';
        let stderr = '';
        try {
            const child = spawn(exePath, args, {
                shell: false,
                windowsHide: true,
                cwd: cwd && fs.existsSync(cwd) ? cwd : undefined,
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            const timer = setTimeout(() => {
                try {
                    child.kill('SIGKILL');
                }
                catch {
                    // ignore
                }
                resolve({ ok: false, stdout, stderr, error: `${path.basename(exePath)} timed out after 120 seconds.` });
            }, 120_000);
            child.stdout?.on('data', (chunk) => {
                if (stdout.length < 32_000)
                    stdout += chunk.toString('utf-8');
            });
            child.stderr?.on('data', (chunk) => {
                if (stderr.length < 32_000)
                    stderr += chunk.toString('utf-8');
            });
            child.on('error', (err) => {
                clearTimeout(timer);
                resolve({ ok: false, stdout, stderr, error: err.message });
            });
            child.on('close', (code) => {
                clearTimeout(timer);
                if (code === 0)
                    resolve({ ok: true, stdout, stderr });
                else {
                    resolve({
                        ok: false,
                        stdout,
                        stderr,
                        error: stderr.trim() || `${path.basename(exePath)} exited with code ${code ?? 'unknown'}.`,
                    });
                }
            });
        }
        catch (err) {
            resolve({ ok: false, stdout, stderr, error: err instanceof Error ? err.message : 'Failed to start process.' });
        }
    });
}
export async function runUnrealLocres(params) {
    const exePath = getInstalledToolExecutable(params.toolsDir, 'unreallocres');
    if (!exePath) {
        return {
            ok: false,
            stdout: '',
            stderr: '',
            error: 'UnrealLocres is not installed. Install it from Dependencies or use QartuGame’s built-in .locres parser.',
        };
    }
    const locres = path.resolve(params.locresPath);
    const target = path.resolve(params.targetPath);
    if (!fs.existsSync(locres)) {
        return { ok: false, stdout: '', stderr: '', error: `File not found: ${locres}` };
    }
    const args = params.mode === 'export'
        ? ['export', locres, '-f', target.toLowerCase().endsWith('.pot') || target.toLowerCase().endsWith('.po') ? 'pot' : 'csv', '-o', target]
        : ['import', locres, target, '-o', target.replace(/\.csv$|\.po$|\.pot$/i, '.locres')];
    return runCli(exePath, args, path.dirname(locres));
}
export async function runUAssetLocalize(params) {
    const exePath = getInstalledToolExecutable(params.toolsDir, 'uassetlocalize');
    if (!exePath) {
        return {
            ok: false,
            stdout: '',
            stderr: '',
            error: 'UAssetLocalize is not installed. Install it from Dependencies before processing cooked .uasset/.umap files.',
        };
    }
    const input = path.resolve(params.inputPath);
    const output = path.resolve(params.outputPath);
    if (!fs.existsSync(input)) {
        return { ok: false, stdout: '', stderr: '', error: `Input not found: ${input}` };
    }
    const args = params.mode === 'extract' ? ['export', input, output] : ['import', input, output];
    return runCli(exePath, args, path.dirname(input));
}
export async function runFfmpegConvert(params) {
    const exePath = getInstalledToolExecutable(params.toolsDir, 'ffmpeg');
    if (!exePath) {
        return {
            ok: false,
            stdout: '',
            stderr: '',
            error: 'FFmpeg (LGPL) is not installed. Install FFmpeg from Dependencies only when audio conversion is needed.',
        };
    }
    const input = path.resolve(params.inputPath);
    const output = path.resolve(params.outputPath);
    if (!fs.existsSync(input)) {
        return { ok: false, stdout: '', stderr: '', error: `Audio file not found: ${input}` };
    }
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const codecArgs = params.format === 'wav'
        ? ['-acodec', 'pcm_s16le']
        : params.format === 'ogg'
            ? ['-acodec', 'libvorbis']
            : ['-acodec', 'libmp3lame'];
    return runCli(exePath, ['-y', '-i', input, ...codecArgs, output]);
}
