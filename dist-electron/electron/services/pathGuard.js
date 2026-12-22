import path from 'path';
import fs from 'fs';
/**
 * Ensures a target path resolves strictly within an allowed root directory.
 * Prevents path traversal attacks (../, symlink escapes where resolvable).
 */
export function assertPathInside(baseDir, targetPath) {
    const resolvedBase = path.resolve(baseDir);
    const resolvedTarget = path.resolve(targetPath);
    if (resolvedTarget === resolvedBase) {
        return resolvedTarget;
    }
    const normalizedBase = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep;
    if (!resolvedTarget.startsWith(normalizedBase)) {
        throw new Error(`Security error: path "${resolvedTarget}" escapes allowed directory "${resolvedBase}".`);
    }
    return resolvedTarget;
}
export function assertExistingDirectory(dirPath) {
    if (typeof dirPath !== 'string' || !dirPath.trim()) {
        throw new Error('Directory path must be a non-empty string.');
    }
    const resolved = path.resolve(dirPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        throw new Error(`Directory does not exist: ${resolved}`);
    }
    return resolved;
}
const ALLOWED_EXTERNAL_HOSTS = new Set([
    'github.com',
    'tranzio.studio',
    'fonts.google.com',
    'bboxtype.com',
    'dejavu-fonts.github.io',
    'ollama.com',
    'store.steampowered.com',
]);
export function isSafeExternalUrl(rawUrl) {
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'https:')
            return false;
        return ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase());
    }
    catch {
        return false;
    }
}
export function isAllowedLocalAiEndpoint(rawUrl) {
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
            return false;
        const host = parsed.hostname.toLowerCase();
        return host === '127.0.0.1' || host === 'localhost' || host === '::1';
    }
    catch {
        return false;
    }
}
