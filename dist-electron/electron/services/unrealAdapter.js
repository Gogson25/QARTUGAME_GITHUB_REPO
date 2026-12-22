import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { assertExistingDirectory } from './pathGuard.js';
import { listDependencyStatuses } from './dependencyManager.js';
export function detectInstalledTools(toolsDir) {
    return listDependencyStatuses(toolsDir);
}
/**
 * Safely invokes a verified local CLI tool using execFile (argument array only, shell disabled).
 */
export function runVerifiedTool(executablePath, args, cwd) {
    return new Promise((resolve, reject) => {
        execFile(executablePath, args, { cwd, shell: false, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
            if (err) {
                reject(new Error(`${path.basename(executablePath)} failed: ${stderr || err.message}`));
                return;
            }
            resolve({ stdout: String(stdout), stderr: String(stderr) });
        });
    });
}
function classifyExtension(ext) {
    switch (ext) {
        case '.locres':
        case '.po':
        case '.pot':
        case '.manifest':
        case '.csv':
        case '.json':
        case '.xml':
        case '.ini':
        case '.txt':
            return { category: 'text', supported: true, supportLevel: 'full' };
        case '.locmeta':
            return { category: 'text', supported: true, supportLevel: 'partial' };
        case '.srt':
        case '.vtt':
            return { category: 'subtitle', supported: true, supportLevel: 'full' };
        case '.ttf':
        case '.otf':
            return { category: 'font', supported: true, supportLevel: 'full' };
        case '.ufont':
            return { category: 'font', supported: true, supportLevel: 'partial' };
        case '.uasset':
        case '.uexp':
        case '.umap':
            return { category: 'text', supported: false, supportLevel: 'partial' };
        case '.wav':
        case '.ogg':
            return { category: 'audio', supported: true, supportLevel: 'partial' };
        case '.bnk':
        case '.wem':
            return { category: 'audio', supported: false, supportLevel: 'unsupported' };
        case '.pak':
        case '.utoc':
        case '.ucas':
            return { category: 'other', supported: false, supportLevel: 'partial' };
        default:
            return { category: 'other', supported: false, supportLevel: 'unsupported' };
    }
}
export class UnrealEngineAdapter {
    id = 'unreal-engine-4-5';
    name = 'Unreal Engine 4 / 5 Adapter';
    supportedEngines = ['UE4', 'UE5'];
    async scan(projectId, rawGameDir, onProgress) {
        const gameDir = assertExistingDirectory(rawGameDir);
        const startTime = Date.now();
        const assets = [];
        const partial = new Set();
        const unsupported = new Set();
        const encryptedArchives = [];
        let filesInspected = 0;
        let fontsDiscovered = 0;
        let audioDiscovered = 0;
        let textDiscovered = 0;
        const stack = [gameDir];
        while (stack.length > 0) {
            const current = stack.pop();
            let entries;
            try {
                entries = fs.readdirSync(current, { withFileTypes: true });
            }
            catch {
                continue;
            }
            for (const entry of entries) {
                const fullPath = path.join(current, entry.name);
                if (entry.isDirectory()) {
                    stack.push(fullPath);
                    continue;
                }
                filesInspected += 1;
                const ext = path.extname(entry.name).toLowerCase();
                if (!ext)
                    continue;
                const relevantExts = new Set([
                    '.pak', '.utoc', '.ucas', '.locres', '.locmeta', '.po', '.pot', '.manifest', '.csv', '.json', '.xml', '.ini',
                    '.srt', '.vtt', '.uasset', '.uexp', '.umap', '.ttf', '.otf', '.ufont', '.wav', '.ogg', '.bnk', '.wem',
                ]);
                if (!relevantExts.has(ext))
                    continue;
                let sizeBytes = 0;
                try {
                    sizeBytes = fs.statSync(fullPath).size;
                }
                catch {
                    continue;
                }
                const relPath = path.relative(gameDir, fullPath).replace(/\\/g, '/');
                const isEngineBuiltIn = relPath.startsWith('Engine/');
                const { category, supported, supportLevel } = classifyExtension(ext);
                if (category === 'text' || category === 'subtitle')
                    textDiscovered += 1;
                if (category === 'font')
                    fontsDiscovered += 1;
                if (category === 'audio')
                    audioDiscovered += 1;
                if (supportLevel === 'partial')
                    partial.add(ext);
                if (supportLevel === 'unsupported')
                    unsupported.add(ext);
                assets.push({
                    id: `asset_${assets.length + 1}`,
                    projectId,
                    relativePath: relPath,
                    format: ext,
                    category,
                    sizeBytes,
                    isEngineBuiltIn,
                    encrypted: false,
                    supported,
                    supportLevel,
                    selected: !isEngineBuiltIn && supported,
                });
                if (onProgress && filesInspected % 25 === 0) {
                    onProgress({
                        projectId,
                        stage: 'archives',
                        currentFile: relPath,
                        filesInspected,
                        assetsDiscovered: assets.length,
                        textStringsDiscovered: textDiscovered,
                        fontsDiscovered,
                        audioClipsDiscovered: audioDiscovered,
                        encryptedContainers: encryptedArchives.length,
                        warnings: partial.size + unsupported.size,
                        errors: 0,
                        elapsedSeconds: Math.round((Date.now() - startTime) / 1000),
                        etaSeconds: null,
                    });
                }
            }
        }
        const report = {
            extractedTextAssets: textDiscovered,
            extractedFonts: fontsDiscovered,
            extractedAudio: audioDiscovered,
            supportedNotExtracted: 0,
            partiallySupportedFormats: Array.from(partial),
            unsupportedFormats: Array.from(unsupported),
            encryptedArchives,
            requiresGameAdapter: partial.has('.uasset') || partial.has('.utoc'),
            notes: [
                'Direct parsing supported for .locres, .po, .manifest, .csv, .json, .xml, .ini, .srt, .vtt, .ttf, and .otf.',
                'Binary containers (.pak/.utoc/.uasset) require verified external CLI adapters in Tools.',
            ],
        };
        onProgress?.({
            projectId,
            stage: 'done',
            currentFile: '',
            filesInspected,
            assetsDiscovered: assets.length,
            textStringsDiscovered: textDiscovered,
            fontsDiscovered,
            audioClipsDiscovered: audioDiscovered,
            encryptedContainers: encryptedArchives.length,
            warnings: report.unsupportedFormats.length,
            errors: 0,
            elapsedSeconds: Math.round((Date.now() - startTime) / 1000),
            etaSeconds: 0,
        });
        return { assets, report };
    }
}
