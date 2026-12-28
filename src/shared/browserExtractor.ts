import type {
  DiscoveredAsset,
  ExtractionProfile,
  ExtractionReport,
  ExtractionResourceReport,
  ExtractionScanCounts,
  GameEngineType,
  GameFontAsset,
  SubtitleCue,
  TranslationEntry,
} from './types';
import { appendAll } from './arrayUtils';
import { parseLocres } from './parsers/locresParser';
import { inspectFontBinary } from './parsers/fontInspector';
import {
  detectLocalizationCulture,
  isGenuineLocalizationTextFile,
  validateExtractedLocEntry,
  deduplicateLocEntries,
} from './parsers/locEntryValidator';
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
  resourceReports: ExtractionResourceReport[];
  counts: ExtractionScanCounts;
  warnings: string[];
}

export async function analyzeAndExtractFileList(
  projectId: string,
  files: File[],
  onProgressOrOptions?:
    | ((currentFile: string, inspected: number, total: number) => void)
    | {
        profile?: ExtractionProfile;
        sourceLanguage?: string;
        targetLanguage?: string;
        onProgress?: (currentFile: string, inspected: number, total: number) => void;
      },
): Promise<BrowserImportAnalysis> {
  const startTime = Date.now();
  const opts = typeof onProgressOrOptions === 'function' ? { onProgress: onProgressOrOptions } : onProgressOrOptions;
  const profile = opts?.profile ?? 'localization_only';
  const targetLang = opts?.targetLanguage ?? 'ka';
  const options = opts;
  const progressCb = opts?.onProgress;
  const assets: DiscoveredAsset[] = [];
  const entriesRaw: TranslationEntry[] = [];
  const fonts: GameFontAsset[] = [];
  const subtitles: SubtitleCue[] = [];
  const warnings: string[] = [];
  const resourceReports: ExtractionResourceReport[] = [];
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
  let locresDiscovered = 0;
  let locresParsed = 0;
  let invalidCount = 0;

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
    const cultureInfo = detectLocalizationCulture(relPath);

    if (profile === 'localization_only' && isEngineBuiltIn) {
      continue;
    }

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
        locresDiscovered += 1;
        const buf = await file.arrayBuffer();
        const parsed = parseLocres(buf);
        locresParsed += 1;
        const pw = parsed.warnings.map((w) => `${file.name}: ${w}`);
        appendAll(warnings, pw);
        pushAsset('text', true, 'full', parsed.entries.length, `Unreal .locres v${parsed.version}`, {
          resourceType: 'LOCALIZATION_RESOURCE',
        });

        let validCount = 0;
        let fileInvalid = 0;
        for (const item of parsed.entries) {
          const check = validateExtractedLocEntry({
            namespace: item.namespace,
            key: item.key,
            sourceText: item.value,
            assetType: 'locres',
          });
          if (!check.valid) {
            fileInvalid += 1;
            invalidCount += 1;
            continue;
          }
          validCount += 1;
          entriesRaw.push({
            id: `${projectId}_loc_${entriesRaw.length + 1}`,
            projectId,
            sourceKey: item.key,
            namespace: item.namespace ?? '',
            sourceHash: item.sourceStringHash,
            sourceText: item.value,
            translatedText: '',
            sourceLang: cultureInfo.culture !== 'unknown' ? cultureInfo.culture : 'en',
            targetLang,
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
            parserUsed: 'parseLocres',
            archivePath: 'Browser Upload',
            validationStatus: 'valid',
            sourceCulture: cultureInfo.culture,
          });
        }
        resourceReports.push({
          id: `res_brow_${resourceReports.length + 1}`,
          archivePath: 'Browser Upload',
          internalPath: relPath,
          detectedLanguage: cultureInfo.culture,
          isEngineResource: isEngineBuiltIn,
          resourceType: 'LOCALIZATION_RESOURCE',
          parserUsed: 'parseLocres',
          rawEntriesFound: parsed.entries.length,
          validEntriesCount: validCount,
          duplicateCount: 0,
          invalidCount: fileInvalid,
          status: 'parsed',
          includedInMainTable: true,
          warnings: pw,
          errors: [],
        });
      } else if (ext === '.po' || ext === '.pot') {
        const text = await file.text();
        const records = parsePoFile(text);
        pushAsset('text', true, 'full', records.length, undefined, { resourceType: 'LOCALIZATION_RESOURCE' });
        let validCount = 0;
        let fileInvalid = 0;
        for (const r of records) {
          const check = validateExtractedLocEntry({ namespace: r.namespace, key: r.key, sourceText: r.sourceText, assetType: 'po' });
          if (!check.valid) {
            fileInvalid += 1;
            invalidCount += 1;
            continue;
          }
          validCount += 1;
          entriesRaw.push({
            id: `${projectId}_po_${entriesRaw.length + 1}`,
            projectId,
            sourceKey: r.key,
            namespace: r.namespace,
            sourceText: r.sourceText,
            translatedText: r.translatedText,
            sourceLang: cultureInfo.culture !== 'unknown' ? cultureInfo.culture : 'en',
            targetLang,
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
            parserUsed: 'parsePo',
            archivePath: 'Browser Upload',
            validationStatus: 'valid',
            sourceCulture: cultureInfo.culture,
          });
        }
        resourceReports.push({
          id: `res_brow_${resourceReports.length + 1}`,
          archivePath: 'Browser Upload',
          internalPath: relPath,
          detectedLanguage: cultureInfo.culture,
          isEngineResource: isEngineBuiltIn,
          resourceType: 'LOCALIZATION_RESOURCE',
          parserUsed: 'parsePo',
          rawEntriesFound: records.length,
          validEntriesCount: validCount,
          duplicateCount: 0,
          invalidCount: fileInvalid,
          status: 'parsed',
          includedInMainTable: true,
          warnings: [],
          errors: [],
        });
      } else if (ext === '.manifest') {
        const records = parseUnrealManifest(await file.text());
        pushAsset('text', true, 'full', records.length, undefined, { resourceType: 'LOCALIZATION_RESOURCE' });
        for (const r of records) {
          entriesRaw.push({
            id: `${projectId}_man_${entriesRaw.length + 1}`,
            projectId,
            sourceKey: r.key,
            namespace: r.namespace,
            sourceText: r.sourceText,
            translatedText: '',
            sourceLang: 'en',
            targetLang,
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
            parserUsed: 'parseManifest',
            archivePath: 'Browser Upload',
            validationStatus: 'valid',
          });
        }
      } else if (ext === '.csv' && (profile !== 'localization_only' || isGenuineLocalizationTextFile(relPath))) {
        const records = parseCsvFull(await file.text());
        pushAsset('text', true, 'full', records.length, undefined, { resourceType: 'TEXT_RESOURCE' });
        for (const r of records) {
          entriesRaw.push({
            id: `${projectId}_csv_${entriesRaw.length + 1}`,
            projectId,
            sourceKey: r.key,
            namespace: r.namespace,
            sourceText: r.sourceText,
            translatedText: r.translatedText,
            sourceLang: 'en',
            targetLang,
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
            parserUsed: 'textFormat',
            archivePath: 'Browser Upload',
            validationStatus: 'valid',
          });
        }
      } else if (ext === '.json' && (profile !== 'localization_only' || isGenuineLocalizationTextFile(relPath))) {
        const records = parseJsonLocalization(await file.text());
        if (records.length > 0) {
          pushAsset('text', true, 'full', records.length, undefined, { resourceType: 'TEXT_RESOURCE' });
          for (const r of records) {
            entriesRaw.push({
              id: `${projectId}_json_${entriesRaw.length + 1}`,
              projectId,
              sourceKey: r.key,
              namespace: r.namespace,
              sourceText: r.sourceText,
              translatedText: '',
              sourceLang: 'en',
              targetLang,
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
              parserUsed: 'textFormat',
              archivePath: 'Browser Upload',
              validationStatus: 'valid',
            });
          }
        }
      } else if (ext === '.xml' && (profile !== 'localization_only' || isGenuineLocalizationTextFile(relPath))) {
        const records = parseXmlLocalization(await file.text());
        if (records.length > 0) {
          pushAsset('text', true, 'full', records.length, undefined, { resourceType: 'TEXT_RESOURCE' });
          for (const r of records) {
            entriesRaw.push({
              id: `${projectId}_xml_${entriesRaw.length + 1}`,
              projectId,
              sourceKey: r.key,
              namespace: r.namespace,
              sourceText: r.sourceText,
              translatedText: '',
              sourceLang: 'en',
              targetLang,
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
              parserUsed: 'textFormat',
              archivePath: 'Browser Upload',
              validationStatus: 'valid',
            });
          }
        }
      } else if (ext === '.ini' && (profile !== 'localization_only' || isGenuineLocalizationTextFile(relPath))) {
        const records = parseIniLocalization(await file.text());
        if (records.length > 0) {
          pushAsset('text', true, 'full', records.length, undefined, { resourceType: 'TEXT_RESOURCE' });
          for (const r of records) {
            entriesRaw.push({
              id: `${projectId}_ini_${entriesRaw.length + 1}`,
              projectId,
              sourceKey: r.key,
              namespace: r.namespace,
              sourceText: r.sourceText,
              translatedText: '',
              sourceLang: 'en',
              targetLang,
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
              parserUsed: 'textFormat',
              archivePath: 'Browser Upload',
              validationStatus: 'valid',
            });
          }
        }
      } else if (ext === '.srt' || ext === '.vtt') {
        const cues = parseSubtitles(await file.text(), ext === '.srt' ? 'srt' : 'vtt');
        pushAsset('subtitle', true, 'full', cues.length, undefined, { resourceType: 'TEXT_RESOURCE' });
        appendAll(subtitles, cues);
        for (const cue of cues) {
          entriesRaw.push({
            id: `${projectId}_sub_${entriesRaw.length + 1}`,
            projectId,
            sourceKey: `SUB_${cue.index}`,
            namespace: file.name,
            sourceText: cue.originalText,
            translatedText: '',
            sourceLang: 'en',
            targetLang,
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
            parserUsed: 'parseSubtitle',
            archivePath: 'Browser Upload',
            validationStatus: 'valid',
          });
        }
      } else if (ext === '.ttf' || ext === '.otf') {
        const buf = await file.arrayBuffer();
        const inspection = inspectFontBinary(buf);
        const basic = inspection.ranges.find((r) => r.id === 'basic');
        pushAsset('font', inspection.valid, inspection.valid ? 'full' : 'partial', inspection.totalGlyphCount, undefined, {
          resourceType: 'FONT_RESOURCE',
        });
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
      } else if (ext === '.pak' || ext === '.utoc' || ext === '.ucas') {
        pushAsset(
          'archive',
          false,
          'partial',
          undefined,
          'Unreal Archive container — requires desktop app for full RePak/Retoc streaming.',
          {
            resourceType: ext === '.pak' ? 'PAK_ARCHIVE' : 'IOSTORE_CONTAINER',
            archiveStatus: 'repak_not_installed',
            diagnosticReason: 'Browser mode cannot execute native CLI adapters for multi-GB archives.',
          },
        );
      } else if (ext === '.uasset' || ext === '.uexp' || ext === '.umap') {
        pushAsset(
          'text',
          false,
          'partial',
          undefined,
          'Cooked Unreal binary asset — extract with QartuUeHelper in the desktop app.',
          {
            resourceType: 'UNREAL_ASSET',
            diagnosticReason: 'Cooked Unreal binary asset. Requires desktop app runtime.',
          },
        );
      }
    } catch (err) {
      warnings.push(`${file.name}: ${err instanceof Error ? err.message : 'Failed to parse file'}`);
    }

    options?.onProgress?.(relPath, i + 1, files.length);
  }

  const { unique, duplicateCount } = deduplicateLocEntries(entriesRaw);
  const elapsedSeconds = Math.round((Date.now() - startTime) / 1000);

  const counts: ExtractionScanCounts = {
    archivesInspected: archiveFormats.size,
    locresDiscovered,
    locresParsed,
    rawCandidates: 0,
    locresEntriesParsed: entriesRaw.length,
    validUniqueEntries: unique.length,
    duplicateEntries: duplicateCount,
    invalidRecords: invalidCount,
    unsupportedResources: partialFormats.size + unsupportedFormats.size,
    fontsDiscovered: fonts.length,
    audioDiscovered: assets.filter((a) => a.category === 'audio').length,
    elapsedSeconds,
  };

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
    entries: unique,
    fonts,
    subtitles,
    resourceReports,
    counts,
    warnings,
    report: {
      extractedTextAssets: unique.length,
      extractedFonts: fonts.length,
      extractedAudio: assets.filter((a) => a.category === 'audio').length,
      supportedNotExtracted: assets.filter((a) => a.supportLevel === 'partial').length,
      partiallySupportedFormats: Array.from(partialFormats),
      unsupportedFormats: Array.from(unsupportedFormats),
      encryptedArchives: [],
      requiresGameAdapter: partialFormats.size > 0,
      notes: warnings.slice(0, 10),
    },
  };
}
