import fs from 'fs';
import path from 'path';
import { parseLocres } from '../../src/shared/parsers/locresParser.js';
import { inspectFontBinary } from '../../src/shared/parsers/fontInspector.js';
import { parseCsvFull, parseIniLocalization, parseJsonLocalization, parsePoFile, parseSubtitles, parseUnrealManifest, parseXmlLocalization, } from '../../src/shared/parsers/textFormats.js';
import { assertExistingDirectory, assertPathInside } from './pathGuard.js';
export function extractAssetsFromDisk(projectId, rawGameDir, relativePaths) {
    const gameDir = assertExistingDirectory(rawGameDir);
    const entries = [];
    const fonts = [];
    const subtitles = [];
    const warnings = [];
    const now = new Date().toISOString();
    for (const relPath of relativePaths) {
        let absPath;
        try {
            absPath = assertPathInside(gameDir, path.join(gameDir, relPath));
        }
        catch (err) {
            warnings.push(err instanceof Error ? err.message : `Blocked invalid path: ${relPath}`);
            continue;
        }
        if (!fs.existsSync(absPath)) {
            warnings.push(`File missing: ${relPath}`);
            continue;
        }
        const ext = path.extname(absPath).toLowerCase();
        const fileName = path.basename(absPath);
        try {
            if (ext === '.locres') {
                const buf = fs.readFileSync(absPath);
                const parsed = parseLocres(buf);
                warnings.push(...parsed.warnings.map((w) => `${fileName}: ${w}`));
                for (const item of parsed.entries) {
                    entries.push({
                        id: `${projectId}_loc_${entries.length + 1}`,
                        projectId,
                        sourceKey: item.key,
                        namespace: item.namespace || 'Default',
                        sourceHash: item.sourceStringHash,
                        sourceText: item.value,
                        translatedText: '',
                        sourceLang: 'en',
                        targetLang: 'ka',
                        filePath: relPath,
                        assetType: 'locres',
                        category: 'ui',
                        status: 'untranslated',
                        translationSource: 'none',
                        aiGenerated: false,
                        bookmarked: false,
                        tags: [],
                        notes: '',
                        validationWarnings: [],
                        lastModified: now,
                    });
                }
            }
            else if (ext === '.po' || ext === '.pot') {
                const text = fs.readFileSync(absPath, 'utf-8');
                for (const r of parsePoFile(text)) {
                    entries.push({
                        id: `${projectId}_po_${entries.length + 1}`,
                        projectId,
                        sourceKey: r.key,
                        namespace: r.namespace,
                        sourceText: r.sourceText,
                        translatedText: r.translatedText,
                        sourceLang: 'en',
                        targetLang: 'ka',
                        filePath: relPath,
                        assetType: 'po',
                        category: r.speaker ? 'dialogue' : 'ui',
                        speaker: r.speaker,
                        contextNote: r.contextNote,
                        status: r.translatedText.trim() ? 'needs_review' : 'untranslated',
                        translationSource: r.translatedText.trim() ? 'manual' : 'none',
                        aiGenerated: false,
                        bookmarked: false,
                        tags: [],
                        notes: '',
                        validationWarnings: [],
                        lastModified: now,
                    });
                }
            }
            else if (ext === '.manifest') {
                const text = fs.readFileSync(absPath, 'utf-8');
                for (const r of parseUnrealManifest(text)) {
                    entries.push({
                        id: `${projectId}_man_${entries.length + 1}`,
                        projectId,
                        sourceKey: r.key,
                        namespace: r.namespace,
                        sourceText: r.sourceText,
                        translatedText: '',
                        sourceLang: 'en',
                        targetLang: 'ka',
                        filePath: relPath,
                        assetType: 'manifest',
                        category: 'ui',
                        contextNote: r.contextNote,
                        status: 'untranslated',
                        translationSource: 'none',
                        aiGenerated: false,
                        bookmarked: false,
                        tags: [],
                        notes: '',
                        validationWarnings: [],
                        lastModified: now,
                    });
                }
            }
            else if (ext === '.csv') {
                const text = fs.readFileSync(absPath, 'utf-8');
                for (const r of parseCsvFull(text)) {
                    entries.push({
                        id: `${projectId}_csv_${entries.length + 1}`,
                        projectId,
                        sourceKey: r.key,
                        namespace: r.namespace,
                        sourceText: r.sourceText,
                        translatedText: r.translatedText,
                        sourceLang: 'en',
                        targetLang: 'ka',
                        filePath: relPath,
                        assetType: 'csv',
                        category: 'ui',
                        contextNote: r.contextNote,
                        status: r.translatedText.trim() ? 'needs_review' : 'untranslated',
                        translationSource: r.translatedText.trim() ? 'manual' : 'none',
                        aiGenerated: false,
                        bookmarked: false,
                        tags: [],
                        notes: '',
                        validationWarnings: [],
                        lastModified: now,
                    });
                }
            }
            else if (ext === '.json') {
                const text = fs.readFileSync(absPath, 'utf-8');
                for (const r of parseJsonLocalization(text)) {
                    entries.push({
                        id: `${projectId}_json_${entries.length + 1}`,
                        projectId,
                        sourceKey: r.key,
                        namespace: r.namespace,
                        sourceText: r.sourceText,
                        translatedText: '',
                        sourceLang: 'en',
                        targetLang: 'ka',
                        filePath: relPath,
                        assetType: 'json',
                        category: 'ui',
                        status: 'untranslated',
                        translationSource: 'none',
                        aiGenerated: false,
                        bookmarked: false,
                        tags: [],
                        notes: '',
                        validationWarnings: [],
                        lastModified: now,
                    });
                }
            }
            else if (ext === '.xml') {
                const text = fs.readFileSync(absPath, 'utf-8');
                for (const r of parseXmlLocalization(text)) {
                    entries.push({
                        id: `${projectId}_xml_${entries.length + 1}`,
                        projectId,
                        sourceKey: r.key,
                        namespace: r.namespace,
                        sourceText: r.sourceText,
                        translatedText: '',
                        sourceLang: 'en',
                        targetLang: 'ka',
                        filePath: relPath,
                        assetType: 'xml',
                        category: 'ui',
                        status: 'untranslated',
                        translationSource: 'none',
                        aiGenerated: false,
                        bookmarked: false,
                        tags: [],
                        notes: '',
                        validationWarnings: [],
                        lastModified: now,
                    });
                }
            }
            else if (ext === '.ini') {
                const text = fs.readFileSync(absPath, 'utf-8');
                for (const r of parseIniLocalization(text)) {
                    entries.push({
                        id: `${projectId}_ini_${entries.length + 1}`,
                        projectId,
                        sourceKey: r.key,
                        namespace: r.namespace,
                        sourceText: r.sourceText,
                        translatedText: '',
                        sourceLang: 'en',
                        targetLang: 'ka',
                        filePath: relPath,
                        assetType: 'ini',
                        category: 'system',
                        status: 'untranslated',
                        translationSource: 'none',
                        aiGenerated: false,
                        bookmarked: false,
                        tags: [],
                        notes: '',
                        validationWarnings: [],
                        lastModified: now,
                    });
                }
            }
            else if (ext === '.srt' || ext === '.vtt') {
                const text = fs.readFileSync(absPath, 'utf-8');
                const parsedCues = parseSubtitles(text, ext === '.srt' ? 'srt' : 'vtt');
                subtitles.push(...parsedCues);
                for (const cue of parsedCues) {
                    entries.push({
                        id: `${projectId}_sub_${entries.length + 1}`,
                        projectId,
                        sourceKey: `SUB_${cue.index}`,
                        namespace: fileName,
                        sourceText: cue.originalText,
                        translatedText: '',
                        sourceLang: 'en',
                        targetLang: 'ka',
                        filePath: relPath,
                        assetType: 'subtitle',
                        category: 'subtitle',
                        speaker: cue.speaker,
                        contextNote: `${cue.startTime} --> ${cue.endTime}`,
                        status: 'untranslated',
                        translationSource: 'none',
                        aiGenerated: false,
                        bookmarked: false,
                        tags: ['subtitle'],
                        notes: '',
                        validationWarnings: [],
                        lastModified: now,
                    });
                }
            }
            else if (ext === '.ttf' || ext === '.otf') {
                const buf = fs.readFileSync(absPath);
                const inspection = inspectFontBinary(buf);
                const basic = inspection.ranges.find((r) => r.id === 'basic');
                fonts.push({
                    id: `${projectId}_fnt_${fonts.length + 1}`,
                    projectId,
                    name: fileName,
                    internalPath: relPath,
                    format: ext === '.ttf' ? 'ttf' : 'otf',
                    sizeBytes: buf.byteLength,
                    usedInGame: true,
                    hasGeorgianGlyphs: inspection.mkhedruliComplete,
                    georgianCoveragePct: inspection.overallGeorgianPct,
                    missingCharsSample: basic ? basic.missingChars.slice(0, 16) : [],
                    status: inspection.valid ? (inspection.mkhedruliComplete ? 'validated' : 'needs_replacement') : 'unsupported',
                    inspection,
                });
            }
            else if (ext === '.pak' || ext === '.utoc' || ext === '.ucas' || ext === '.uasset' || ext === '.uexp' || ext === '.umap') {
                warnings.push(`${fileName}: binary container requires verified RePak/Retoc/UAssetLocalize CLI adapter in Tools to unpack.`);
            }
        }
        catch (err) {
            warnings.push(`${fileName}: ${err instanceof Error ? err.message : 'Failed to parse file.'}`);
        }
    }
    return { entries, fonts, subtitles, warnings };
}
