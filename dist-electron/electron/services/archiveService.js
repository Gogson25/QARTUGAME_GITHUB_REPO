import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { inspectPakFooter, validateLocalAesKeyFormat } from './aesKeyService.js';
import { getInstalledToolExecutable } from './dependencyManager.js';
import { assertExistingDirectory, assertPathInside } from './pathGuard.js';
const activeArchiveJobs = new Map();
const MAX_TAIL_CHARS = 16_000;
function appendTail(current, chunk) {
    const next = current + chunk;
    return next.length > MAX_TAIL_CHARS ? next.slice(next.length - MAX_TAIL_CHARS) : next;
}
export function cancelArchiveJob(jobId) {
    const proc = activeArchiveJobs.get(jobId);
    if (!proc)
        return false;
    try {
        proc.kill('SIGTERM');
        setTimeout(() => {
            if (!proc.killed) {
                try {
                    proc.kill('SIGKILL');
                }
                catch {
                    // ignore
                }
            }
        }, 1500);
    }
    catch {
        return false;
    }
    activeArchiveJobs.delete(jobId);
    return true;
}
export function getDiskSpace(targetDir) {
    let probeDir = path.resolve(targetDir || process.cwd());
    while (!fs.existsSync(probeDir)) {
        const parent = path.dirname(probeDir);
        if (parent === probeDir)
            break;
        probeDir = parent;
    }
    const statfsFn = fs.statfsSync;
    if (typeof statfsFn === 'function') {
        const s = statfsFn(probeDir);
        return {
            targetDir: path.resolve(targetDir),
            freeBytes: Number(s.bavail) * Number(s.bsize),
            totalBytes: Number(s.blocks) * Number(s.bsize),
        };
    }
    return {
        targetDir: path.resolve(targetDir),
        freeBytes: 0,
        totalBytes: 0,
    };
}
export function validateArchiveEntryPath(baseDir, entryPath) {
    if (!entryPath || entryPath.includes('\0')) {
        throw new Error('Archive entry path is empty or contains null bytes.');
    }
    const normalized = entryPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (/^[a-zA-Z]:/.test(normalized)) {
        throw new Error(`Archive entry contains unsafe drive prefix: "${entryPath}"`);
    }
    const segments = normalized.split('/');
    if (segments.some((s) => s === '..')) {
        throw new Error(`Archive entry escapes target directory: "${entryPath}"`);
    }
    return assertPathInside(baseDir, path.join(baseDir, ...segments));
}
export function toArchiveEntry(rawPath) {
    const cleaned = rawPath.trim().replace(/^"+|"+$/g, '').replace(/\\/g, '/');
    if (!cleaned || cleaned.endsWith('/'))
        return null;
    if (cleaned.startsWith('mount point:') || cleaned.startsWith('version:') || cleaned.startsWith('encrypted')) {
        return null;
    }
    const idx = cleaned.lastIndexOf('/');
    const name = idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
    const directory = idx >= 0 ? cleaned.slice(0, idx) : '';
    const dotIdx = name.lastIndexOf('.');
    const extension = dotIdx >= 0 ? name.slice(dotIdx).toLowerCase() : '';
    return {
        path: cleaned,
        name,
        directory,
        extension,
    };
}
export function parseRepakInfoOutput(stdout) {
    const result = { warnings: [] };
    for (const rawLine of stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line)
            continue;
        const versionMatch = line.match(/version\s*:\s*V?(\d+)/i);
        if (versionMatch)
            result.pakVersion = parseInt(versionMatch[1], 10);
        const mountMatch = line.match(/mount\s*point\s*:\s*(.+)$/i);
        if (mountMatch)
            result.mountPoint = mountMatch[1].trim();
        const encMatch = line.match(/encrypted\s*:\s*(true|false|yes|no)/i);
        if (encMatch)
            result.encrypted = encMatch[1].toLowerCase() === 'true' || encMatch[1].toLowerCase() === 'yes';
        const compMatch = line.match(/compression\s*:\s*(.+)$/i);
        if (compMatch) {
            result.compression = compMatch[1].trim();
            if (/oodle/i.test(result.compression)) {
                result.warnings.push('Oodle compression detected. Ensure a legitimately obtained oo2core_*.dll is present alongside the tool or game.');
            }
        }
        const countMatch = line.match(/(\d+)\s+(?:files|entries)/i);
        if (countMatch)
            result.entryCount = parseInt(countMatch[1], 10);
    }
    return result;
}
export function parseRepakListOutput(stdout) {
    const entries = [];
    for (const line of stdout.split(/\r?\n/)) {
        const entry = toArchiveEntry(line);
        if (entry)
            entries.push(entry);
    }
    return entries;
}
export function parseRetocListOutput(stdout) {
    const entries = [];
    for (const rawLine of stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('---') || line.startsWith('==='))
            continue;
        // retoc list prints paths directly or with leading metadata columns separated by spaces/tabs
        const pathMatch = line.match(/([A-Za-z0-9_./-]+\.[A-Za-z0-9]{2,10})$/);
        const candidate = pathMatch ? pathMatch[1] : line;
        const entry = toArchiveEntry(candidate);
        if (entry)
            entries.push(entry);
    }
    return entries;
}
function normalizeAesKey(aesKey) {
    if (!aesKey || !aesKey.trim())
        return undefined;
    const check = validateLocalAesKeyFormat(aesKey);
    if (!check.validFormat) {
        throw new Error(check.reason ?? 'Invalid AES-256 key format (must be 64 hexadecimal characters).');
    }
    return aesKey.trim().replace(/^0x/i, '');
}
function runSpawnCapture(exePath, args, jobId) {
    return new Promise((resolve, reject) => {
        const child = spawn(exePath, args, {
            shell: false,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        if (jobId)
            activeArchiveJobs.set(jobId, child);
        let stdout = '';
        let stderr = '';
        child.stdout?.on('data', (chunk) => {
            stdout = appendTail(stdout, chunk.toString('utf-8'));
        });
        child.stderr?.on('data', (chunk) => {
            stderr = appendTail(stderr, chunk.toString('utf-8'));
        });
        child.on('error', (err) => {
            if (jobId)
                activeArchiveJobs.delete(jobId);
            reject(err);
        });
        child.on('close', (code) => {
            if (jobId)
                activeArchiveJobs.delete(jobId);
            resolve({ code, stdout, stderr });
        });
    });
}
function assertArchiveFile(archivePath) {
    if (typeof archivePath !== 'string' || !archivePath.trim()) {
        throw new Error('Archive path must be a non-empty string.');
    }
    const resolved = path.resolve(archivePath);
    if (!fs.existsSync(resolved)) {
        throw new Error(`Archive file not found: ${resolved}`);
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
        throw new Error(`Path is not a file: ${resolved}`);
    }
    const ext = path.extname(resolved).toLowerCase();
    if (ext !== '.pak' && ext !== '.utoc' && ext !== '.ucas') {
        throw new Error(`Unsupported archive format "${ext}". Expected .pak, .utoc, or .ucas.`);
    }
    return { resolved, ext, sizeBytes: stat.size };
}
function resolveIoStoreUtocPath(resolvedPath, ext) {
    if (ext === '.ucas') {
        const siblingUtoc = resolvedPath.slice(0, -5) + '.utoc';
        if (fs.existsSync(siblingUtoc))
            return siblingUtoc;
    }
    return resolvedPath;
}
export async function inspectArchive(archivePath, toolsDir, aesKey) {
    const { resolved, ext, sizeBytes } = assertArchiveFile(archivePath);
    const validKey = normalizeAesKey(aesKey);
    if (ext === '.utoc' || ext === '.ucas') {
        const utocPath = resolveIoStoreUtocPath(resolved, ext);
        const retocExe = getInstalledToolExecutable(toolsDir, 'retoc');
        if (!retocExe) {
            return {
                filePath: utocPath,
                format: 'iostore',
                fileSizeBytes: sizeBytes,
                entryCount: 0,
                engineHint: 'UE5 IoStore',
                backendTool: 'retoc',
                warnings: [
                    'Retoc is not installed. Install Retoc from Dependencies to inspect and extract UE5 IoStore (.utoc/.ucas) archives.',
                ],
            };
        }
        const args = validKey ? ['--aes-key', validKey, 'info', utocPath] : ['info', utocPath];
        const res = await runSpawnCapture(retocExe, args);
        const warnings = [];
        if (res.code !== 0) {
            warnings.push(res.stderr.trim() || `retoc info exited with code ${res.code ?? 'unknown'}.`);
        }
        const countMatch = (res.stdout + '\n' + res.stderr).match(/(\d+)\s+(?:chunks|files|entries)/i);
        return {
            filePath: utocPath,
            format: 'iostore',
            fileSizeBytes: sizeBytes,
            entryCount: countMatch ? parseInt(countMatch[1], 10) : 0,
            engineHint: 'UE5 IoStore',
            backendTool: 'retoc',
            warnings,
        };
    }
    // .pak archive
    const repakExe = getInstalledToolExecutable(toolsDir, 'repak');
    if (!repakExe) {
        const footer = inspectPakFooter(resolved);
        const warnings = [
            'RePak is not installed. Install RePak from Dependencies to list, extract, or repack .pak archives.',
        ];
        if (!footer.isPak && footer.reason) {
            warnings.push(`Footer inspection warning: ${footer.reason}`);
        }
        return {
            filePath: resolved,
            format: 'pak',
            fileSizeBytes: sizeBytes,
            pakVersion: footer.version,
            entryCount: 0,
            engineHint: footer.isPak ? 'UE4 / UE5 Pak' : 'Unrecognized Pak footer',
            backendTool: 'footer-only',
            warnings,
        };
    }
    const args = validKey ? ['--aes-key', validKey, 'info', resolved] : ['info', resolved];
    const res = await runSpawnCapture(repakExe, args);
    if (res.code !== 0) {
        const footer = inspectPakFooter(resolved);
        return {
            filePath: resolved,
            format: 'pak',
            fileSizeBytes: sizeBytes,
            pakVersion: footer.version,
            entryCount: 0,
            backendTool: 'repak',
            warnings: [res.stderr.trim() || `repak info failed with exit code ${res.code ?? 'unknown'}.`],
        };
    }
    const parsed = parseRepakInfoOutput(res.stdout);
    return {
        filePath: resolved,
        format: 'pak',
        fileSizeBytes: sizeBytes,
        pakVersion: parsed.pakVersion,
        mountPoint: parsed.mountPoint,
        encrypted: parsed.encrypted,
        compression: parsed.compression,
        entryCount: parsed.entryCount ?? 0,
        engineHint: parsed.pakVersion && parsed.pakVersion >= 11 ? 'UE4.26+ / UE5 Pak' : 'UE4 Pak',
        backendTool: 'repak',
        warnings: parsed.warnings,
    };
}
export async function listArchiveEntries(archivePath, toolsDir, jobId, onProgress, aesKey) {
    const { resolved, ext } = assertArchiveFile(archivePath);
    const validKey = normalizeAesKey(aesKey);
    const info = await inspectArchive(resolved, toolsDir, validKey);
    const isIoStore = ext === '.utoc' || ext === '.ucas';
    const toolId = isIoStore ? 'retoc' : 'repak';
    const exePath = getInstalledToolExecutable(toolsDir, toolId);
    const targetPath = isIoStore ? resolveIoStoreUtocPath(resolved, ext) : resolved;
    if (!exePath) {
        const msg = `${isIoStore ? 'Retoc' : 'RePak'} is not installed. Install it from the Dependencies page to read archive entries.`;
        onProgress?.({ jobId, operation: 'list', message: msg, done: true, error: msg });
        return { info, entries: [], stdoutTail: '', stderrTail: msg };
    }
    const args = isIoStore
        ? validKey
            ? ['--aes-key', validKey, 'list', targetPath]
            : ['list', targetPath]
        : validKey
            ? ['--aes-key', validKey, 'list', targetPath]
            : ['list', targetPath];
    onProgress?.({ jobId, operation: 'list', message: `Streaming index from ${path.basename(targetPath)}...`, entriesFound: 0 });
    return new Promise((resolve, reject) => {
        const child = spawn(exePath, args, {
            shell: false,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        activeArchiveJobs.set(jobId, child);
        const entries = [];
        let stdoutTail = '';
        let stderrTail = '';
        let lastEmit = 0;
        child.stderr?.on('data', (chunk) => {
            stderrTail = appendTail(stderrTail, chunk.toString('utf-8'));
        });
        if (child.stdout) {
            const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
            rl.on('line', (line) => {
                stdoutTail = appendTail(stdoutTail, `${line}\n`);
                const parsed = isIoStore ? parseRetocListOutput(line)[0] : toArchiveEntry(line);
                if (parsed) {
                    entries.push(parsed);
                    const now = Date.now();
                    if (now - lastEmit > 150) {
                        lastEmit = now;
                        onProgress?.({
                            jobId,
                            operation: 'list',
                            message: `Indexed ${entries.length.toLocaleString()} entries...`,
                            entriesFound: entries.length,
                        });
                    }
                }
            });
        }
        child.on('error', (err) => {
            activeArchiveJobs.delete(jobId);
            reject(err);
        });
        child.on('close', (code) => {
            activeArchiveJobs.delete(jobId);
            if (code !== 0) {
                const errMsg = stderrTail.trim() || `${toolId} list exited with code ${code ?? 'unknown'}.`;
                onProgress?.({ jobId, operation: 'list', message: errMsg, entriesFound: entries.length, done: true, error: errMsg });
                resolve({
                    info: { ...info, entryCount: entries.length, warnings: [...info.warnings, errMsg] },
                    entries,
                    stdoutTail,
                    stderrTail,
                });
                return;
            }
            onProgress?.({
                jobId,
                operation: 'list',
                message: `Indexed ${entries.length.toLocaleString()} entries.`,
                entriesFound: entries.length,
                done: true,
            });
            resolve({
                info: { ...info, entryCount: entries.length },
                entries,
                stdoutTail,
                stderrTail,
            });
        });
    });
}
export async function extractArchive(params) {
    const { archivePath, outputDir, toolsDir, selectedPaths, aesKey, jobId, onProgress } = params;
    const { resolved, ext } = assertArchiveFile(archivePath);
    const validKey = normalizeAesKey(aesKey);
    const safeOutputDir = path.resolve(outputDir);
    fs.mkdirSync(safeOutputDir, { recursive: true });
    // Disk space safeguard before extraction
    const space = getDiskSpace(safeOutputDir);
    if (space.totalBytes > 0 && space.freeBytes < 64 * 1024 * 1024) {
        const err = `Insufficient disk space at ${safeOutputDir} (less than 64 MB free).`;
        return { ok: false, extractedCount: 0, outputDir: safeOutputDir, stdoutTail: '', stderrTail: '', error: err };
    }
    // Validate every selected path against traversal before launching CLI
    const safeSelected = (selectedPaths ?? []).map((entryPath) => {
        validateArchiveEntryPath(safeOutputDir, entryPath);
        return entryPath.replace(/\\/g, '/').replace(/^\/+/, '');
    });
    const isIoStore = ext === '.utoc' || ext === '.ucas';
    const toolId = isIoStore ? 'retoc' : 'repak';
    const exePath = getInstalledToolExecutable(toolsDir, toolId);
    if (!exePath) {
        const error = `${isIoStore ? 'Retoc' : 'RePak'} is not installed. Install it from Dependencies first.`;
        return { ok: false, extractedCount: 0, outputDir: safeOutputDir, stdoutTail: '', stderrTail: '', error };
    }
    const targetPath = isIoStore ? resolveIoStoreUtocPath(resolved, ext) : resolved;
    let args;
    if (isIoStore) {
        args = validKey
            ? ['--aes-key', validKey, 'unpack', targetPath, safeOutputDir]
            : ['unpack', targetPath, safeOutputDir];
    }
    else {
        args = validKey ? ['--aes-key', validKey, 'unpack'] : ['unpack'];
        if (safeSelected.length > 0) {
            for (const p of safeSelected) {
                args.push('-i', p);
            }
        }
        args.push('-o', safeOutputDir, targetPath);
    }
    onProgress?.({
        jobId,
        operation: 'extract',
        message: safeSelected.length > 0 && !isIoStore
            ? `Extracting ${safeSelected.length} selected file(s)...`
            : `Extracting archive to ${safeOutputDir}...`,
        filesProcessed: 0,
        totalFiles: safeSelected.length > 0 ? safeSelected.length : undefined,
    });
    return new Promise((resolve) => {
        const child = spawn(exePath, args, {
            shell: false,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        activeArchiveJobs.set(jobId, child);
        let stdoutTail = '';
        let stderrTail = '';
        let processed = 0;
        child.stdout?.on('data', (chunk) => {
            const text = chunk.toString('utf-8');
            stdoutTail = appendTail(stdoutTail, text);
            const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
            processed += lines.length;
            onProgress?.({
                jobId,
                operation: 'extract',
                message: lines[lines.length - 1]?.slice(0, 140) ?? 'Extracting...',
                filesProcessed: processed,
                totalFiles: safeSelected.length > 0 ? safeSelected.length : undefined,
            });
        });
        child.stderr?.on('data', (chunk) => {
            stderrTail = appendTail(stderrTail, chunk.toString('utf-8'));
        });
        child.on('error', (err) => {
            activeArchiveJobs.delete(jobId);
            onProgress?.({ jobId, operation: 'extract', message: err.message, done: true, error: err.message });
            resolve({ ok: false, extractedCount: 0, outputDir: safeOutputDir, stdoutTail, stderrTail, error: err.message });
        });
        child.on('close', (code) => {
            activeArchiveJobs.delete(jobId);
            if (code !== 0) {
                const error = stderrTail.trim() || `${toolId} unpack failed with exit code ${code ?? 'unknown'}.`;
                onProgress?.({ jobId, operation: 'extract', message: error, done: true, error });
                resolve({ ok: false, extractedCount: processed, outputDir: safeOutputDir, stdoutTail, stderrTail, error });
                return;
            }
            onProgress?.({
                jobId,
                operation: 'extract',
                message: `Extraction complete to ${safeOutputDir}`,
                filesProcessed: safeSelected.length > 0 ? safeSelected.length : processed,
                totalFiles: safeSelected.length > 0 ? safeSelected.length : processed,
                done: true,
            });
            resolve({
                ok: true,
                extractedCount: safeSelected.length > 0 ? safeSelected.length : Math.max(1, processed),
                outputDir: safeOutputDir,
                stdoutTail,
                stderrTail,
            });
        });
    });
}
export async function packArchive(params) {
    const { inputDir, outputPakPath, toolsDir, version, mountPoint, jobId, onProgress } = params;
    const safeInputDir = assertExistingDirectory(inputDir);
    const safeOutputPak = path.resolve(outputPakPath);
    if (path.extname(safeOutputPak).toLowerCase() !== '.pak') {
        return {
            ok: false,
            outputPakPath: safeOutputPak,
            stdoutTail: '',
            stderrTail: '',
            error: 'Output file must end with .pak extension.',
        };
    }
    const exePath = getInstalledToolExecutable(toolsDir, 'repak');
    if (!exePath) {
        return {
            ok: false,
            outputPakPath: safeOutputPak,
            stdoutTail: '',
            stderrTail: '',
            error: 'RePak is not installed. Install RePak from Dependencies to pack .pak archives.',
        };
    }
    fs.mkdirSync(path.dirname(safeOutputPak), { recursive: true });
    const args = ['pack'];
    if (version && /^V?\d+$/i.test(version.trim())) {
        args.push('--version', version.trim().toUpperCase().startsWith('V') ? version.trim().toUpperCase() : `V${version.trim()}`);
    }
    if (mountPoint && mountPoint.trim()) {
        args.push('--mount-point', mountPoint.trim());
    }
    args.push(safeInputDir, safeOutputPak);
    onProgress?.({ jobId, operation: 'pack', message: `Packing ${path.basename(safeOutputPak)}...` });
    const res = await runSpawnCapture(exePath, args, jobId);
    if (res.code !== 0 || !fs.existsSync(safeOutputPak) || fs.statSync(safeOutputPak).size === 0) {
        const error = res.stderr.trim() || `repak pack failed (exit ${res.code ?? 'unknown'}).`;
        onProgress?.({ jobId, operation: 'pack', message: error, done: true, error });
        return { ok: false, outputPakPath: safeOutputPak, stdoutTail: res.stdout, stderrTail: res.stderr, error };
    }
    onProgress?.({ jobId, operation: 'pack', message: `Created ${safeOutputPak}`, done: true });
    return { ok: true, outputPakPath: safeOutputPak, stdoutTail: res.stdout, stderrTail: res.stderr };
}
