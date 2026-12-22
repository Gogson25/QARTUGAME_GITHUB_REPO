import type {
  DiscoveredAsset,
  ExtractionReport,
  GameEngineType,
  GameFontAsset,
  SubtitleCue,
  TranslationEntry,
} from './types';
import { parseLocres } from './parsers/locresParser';
import { inspectFontBinary } from './parsers/fontInspector';
import {
  parseCsvFull,
  parseIniLocalization,
  parseJsonLocalization,
  parsePoFile,
  parseSubtitles,
  parseUnrealManifest,
  parseXmlLocalization,
} from './parsers/textFormats';

function getExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

export interface BrowserImportAnalysis {
  detectedName: string;
  detectedEngine: GameEngineType;
  detectedVersion: string;
  executable: string;
  archiveFormats: string[];
  antiCheatDetected: boolean;
  antiCheatName?: string;
  totalBytes: number;
  assets: DiscoveredAsset[];
  entries: TranslationEntry[];
  fonts: GameFontAsset[];
  subtitles: SubtitleCue[];
  report: ExtractionReport;
  warnings: string[];
}

export async function analyzeAndExtractFileList(
  projectId: string,
  files: File[],
  onProgress?: (currentFile: string, inspected: number, total: number) => void,
): Promise<BrowserImportAnalysis> {
  const assets: DiscoveredAsset[] = [];
  const entries: TranslationEntry[] = [];
  const fonts: GameFontAsset[] = [];
  const subtitles: SubtitleCue[] = [];
  const warnings: string[] = [];
  const archiveFormats = new Set<string>();
  const partialFormats = new Set<string>();
  const unsupportedFormats = new Set<string>();

  let detectedEngine: GameEngineType = 'Unknown';
  let detectedVersion = '';
  let detectedName = '';
  let executable = '';
  let antiCheatDetected = false;
  let antiCheatName: string | undefined;
  let totalBytes = 0;

  const now = new Date().toISOString();

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const relPath = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
    const ext = getExt(file.name);
    totalBytes += file.size;

    if (!detectedName && relPath.includes('/')) {
      detectedName = relPath.split('/')[0];
    }
    if (!executable && ext === '.exe' && !file.name.toLowerCase().includes('crash') && !file.name.toLowerCase().includes('unins')) {
      executable = file.name;
    }

    const lowerPath = relPath.toLowerCase();
    if (lowerPath.includes('easyanticheat') || lowerPath.includes('start_protected_game.exe')) {
      antiCheatDetected = true;
      antiCheatName = 'Easy Anti-Cheat';
    } else if (lowerPath.includes('battleye') || lowerPath.includes('beservice.exe')) {
      antiCheatDetected = true;
      antiCheatName = 'BattlEye';
    }

    if (ext === '.utoc' || ext === '.ucas') {
      detectedEngine = 'UE5';
      archiveFormats.add(ext);
    } else if (ext === '.pak') {
      if (detectedEngine === 'Unknown') detectedEngine = 'UE4';
      archiveFormats.add(ext);
    }

    if (file.name.toLowerCase() === 'build.version') {
      try {
        const bv = JSON.parse(await file.text()) as { MajorVersion?: number; MinorVersion?: number; PatchVersion?: number };
        if (bv.MajorVersion !== undefined) {
          detectedEngine = bv.MajorVersion >= 5 ? 'UE5' : 'UE4';
          detectedVersion = `${bv.MajorVersion}.${bv.MinorVersion ?? 0}.${bv.PatchVersion ?? 0}`;
        }
      } catch {
        // ignore invalid Build.version
      }
    }

    const isEngineBuiltIn = relPath.includes('/Engine/') || relPath.startsWith('Engine/');

    const pushAsset = (
      category: DiscoveredAsset['category'],
      supported: boolean,
      supportLevel: DiscoveredAsset['supportLevel'],
      itemCount?: number,
      notes?: string,
      extra?: Partial<Pick<DiscoveredAsset, 'resourceType' | 'archiveStatus' | 'diagnosticReason'>>,
    ) => {
      if (supportLevel === 'partial') partialFormats.add(ext);
      if (supportLevel === 'unsupported') unsupportedFormats.add(ext);
      assets.push({
        id: `ast_${assets.length + 1}`,
        projectId,
        relativePath: relPath,
        format: ext || '(no ext)',
        category,
        resourceType: extra?.resourceType,
        sizeBytes: file.size,
        isEngineBuiltIn,
        encrypted: false,
        supported,
        supportLevel,
        archiveStatus: extra?.archiveStatus,
        diagnosticReason: extra?.diagnosticReason ?? notes,
        selected: !isEngineBuiltIn && supported,
        itemCount,
        notes,
      });
    };

    try {
      if (ext === '.locres') {
        const buf = await file.arrayBuffer();
        const parsed = parseLocres(buf);
        warnings.push(...parsed.warnings.map((w) => `${file.name}: ${w}`));
        pushAsset('text', true, 'full', parsed.entries.length, `Unreal .locres v${parsed.version}`);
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
      } else if (ext === '.po' || ext === '.pot') {
        const records = parsePoFile(await file.text());
        pushAsset('text', true, 'full', records.length);
        for (const r of records) {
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
      } else if (ext === '.manifest') {
        const records = parseUnrealManifest(await file.text());
        pushAsset('text', true, 'full', records.length);
        for (const r of records) {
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
      } else if (ext === '.csv') {
        const records = parseCsvFull(await file.text());
        pushAsset('text', true, 'full', records.length);
        for (const r of records) {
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
      } else if (ext === '.json') {
        const records = parseJsonLocalization(await file.text());
        if (records.length > 0) {
          pushAsset('text', true, 'full', records.length);
          for (const r of records) {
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
      } else if (ext === '.xml') {
        const records = parseXmlLocalization(await file.text());
        if (records.length > 0) {
          pushAsset('text', true, 'full', records.length);
          for (const r of records) {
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
      } else if (ext === '.ini') {
        const records = parseIniLocalization(await file.text());
        if (records.length > 0) {
          pushAsset('text', true, 'full', records.length);
          for (const r of records) {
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
      } else if (ext === '.srt' || ext === '.vtt') {
        const cues = parseSubtitles(await file.text(), ext === '.srt' ? 'srt' : 'vtt');
        pushAsset('subtitle', true, 'full', cues.length);
        subtitles.push(...cues);
        for (const cue of cues) {
          entries.push({
            id: `${projectId}_sub_${entries.length + 1}`,
            projectId,
            sourceKey: `SUB_${cue.index}`,
            namespace: file.name,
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
      } else if (ext === '.ttf' || ext === '.otf') {
        const buf = await file.arrayBuffer();
        const inspection = inspectFontBinary(buf);
        const basic = inspection.ranges.find((r) => r.id === 'basic');
        pushAsset('font', inspection.valid, inspection.valid ? 'full' : 'partial', inspection.totalGlyphCount);
        fonts.push({
          id: `${projectId}_fnt_${fonts.length + 1}`,
          projectId,
          name: file.name,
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
      } else if (ext === '.ufont') {
        pushAsset('font', false, 'partial', undefined, 'Wrapped Unreal font asset (.ufont)');
        fonts.push({
          id: `${projectId}_uf_${fonts.length + 1}`,
          projectId,
          name: file.name,
          internalPath: relPath,
          format: 'ufont',
          sizeBytes: file.size,
          usedInGame: true,
          hasGeorgianGlyphs: false,
          georgianCoveragePct: 0,
          missingCharsSample: [],
          status: 'unsupported',
          adapterNote: 'Raw .ufont container requires desktop extraction via UAssetAPI/RePak.',
        });
      } else if (ext === '.pak') {
        pushAsset(
          'archive',
          false,
          'partial',
          undefined,
          'Unreal Engine .pak archive — open in the QartuGame Windows desktop app (RePak) to stream its index without loading into RAM.',
          {
            resourceType: 'PAK_ARCHIVE',
            archiveStatus: 'repak_not_installed',
            diagnosticReason:
              'Browser mode cannot execute RePak or read multi-GB .pak archives safely from disk. Open this game in the Windows desktop app.',
          },
        );
      } else if (ext === '.utoc' || ext === '.ucas') {
        pushAsset(
          'archive',
          false,
          'partial',
          undefined,
          'Unreal Engine 5 IoStore container — open in the QartuGame Windows desktop app (Retoc) to browse and extract.',
          {
            resourceType: 'IOSTORE_CONTAINER',
            archiveStatus: 'repak_not_installed',
            diagnosticReason:
              'Browser mode cannot execute Retoc for IoStore containers. Open this game in the Windows desktop app.',
          },
        );
      } else if (ext === '.uasset' || ext === '.uexp' || ext === '.umap') {
        pushAsset(
          'text',
          false,
          'partial',
          undefined,
          'Cooked Unreal binary asset — extract strings with QartuUeHelper (CUE4Parse + UAssetAPI, never sent raw to Gemini).',
          {
            resourceType: 'UNREAL_ASSET',
            diagnosticReason:
              'Cooked Unreal binary asset (.uasset/.uexp/.umap). Requires QartuUeHelper (CUE4Parse + UAssetAPI) in the desktop app.',
          },
        );
      } else if (ext === '.wav' || ext === '.ogg') {
        pushAsset('audio', false, 'partial', undefined, 'Audio clip indexed', {
          resourceType: 'AUDIO_RESOURCE',
        });
      } else if (ext === '.bnk' || ext === '.wem') {
        pushAsset('audio', false, 'unsupported', undefined, 'Proprietary Wwise container', {
          resourceType: 'AUDIO_RESOURCE',
        });
      }
    } catch (err) {
      warnings.push(`${file.name}: ${err instanceof Error ? err.message : 'Failed to parse file'}`);
    }

    onProgress?.(relPath, i + 1, files.length);
  }

  return {
    detectedName: detectedName || (files[0]?.name.replace(/\.[^.]+$/, '') ?? 'Imported Project'),
    detectedEngine,
    detectedVersion: detectedVersion || (detectedEngine === 'UE5' ? '5.x (inferred)' : detectedEngine === 'UE4' ? '4.x (inferred)' : 'Generic'),
    executable,
    archiveFormats: Array.from(archiveFormats),
    antiCheatDetected,
    antiCheatName,
    totalBytes,
    assets,
    entries,
    fonts,
    subtitles,
    warnings,
    report: {
      extractedTextAssets: assets.filter((a) => (a.category === 'text' || a.category === 'subtitle') && a.supportLevel === 'full').length,
      extractedFonts: fonts.length,
      extractedAudio: assets.filter((a) => a.category === 'audio').length,
      supportedNotExtracted: assets.filter((a) => a.supportLevel === 'partial').length,
      partiallySupportedFormats: Array.from(partialFormats),
      unsupportedFormats: Array.from(unsupportedFormats),
      encryptedArchives: [],
      requiresGameAdapter: partialFormats.has('.uasset') || partialFormats.has('.utoc') || partialFormats.has('.pak'),
      notes: warnings.slice(0, 10),
    },
  };
}
