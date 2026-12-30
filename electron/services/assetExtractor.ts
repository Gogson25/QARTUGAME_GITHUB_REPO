import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  ExtractionResourceReport,
  GameFontAsset,
  ResourceType,
  SubtitleCue,
  TranslationEntry,
} from '../../src/shared/types.js';
import { LocresParseError, parseLocres } from '../../src/shared/parsers/locresParser.js';
import {
  inspectLocmetaHeader,
  LocmetaParseError,
  parseLocmeta,
} from '../../src/shared/parsers/locmetaParser.js';
import { inspectFontBinary } from '../../src/shared/parsers/fontInspector.js';
import {
  classifyExtractionCategory,
  deduplicateLocEntries,
  detectLocalizationCulture,
  validateExtractedLocEntry,
} from '../../src/shared/parsers/locEntryValidator.js';
import {
  parseCsvFull,
  parseIniLocalizationDetailed,
  parseJsonLocalizationDetailed,
  parsePoFile,
  parseSubtitles,
  parseUnrealManifest,
  parseXmlLocalization,
} from '../../src/shared/parsers/textFormats.js';
import { assertExistingDirectory, assertPathInside } from './pathGuard.js';
import { appendAll } from '../../src/shared/arrayUtils.js';
import { classifyAssetOwnership, parseLocresTargetPath } from './locresTargetDiscovery.js';
import { getAppLogger } from './loggerService.js';

export function extractAssetsFromDisk(
  projectId: string,
  rawGameDir: string,
  relativePaths: string[],
  options?: {
    archivePath?: string;
    mountPoint?: string;
    targetLanguage?: string;
    precomputedSha256?: Record<string, string>;
  },
): {
  entries: TranslationEntry[];
  fonts: GameFontAsset[];
  subtitles: SubtitleCue[];
  warnings: string[];
  resourceReports: ExtractionResourceReport[];
} {
  const gameDir = assertExistingDirectory(rawGameDir);
  const entries: TranslationEntry[] = [];
  const fonts: GameFontAsset[] = [];
  const subtitles: SubtitleCue[] = [];
  const warnings: string[] = [];
  const resourceReports: ExtractionResourceReport[] = [];
  const archiveLabel = options?.archivePath || 'Loose File';
  const targetLang = options?.targetLanguage || 'ka';
  const now = new Date().toISOString();

  for (let pathIdx = 0; pathIdx < relativePaths.length; pathIdx += 1) {
    const relPath = relativePaths[pathIdx];
    const cleanRel = relPath.replace(/\\/g, '/');
    const cultureInfo = detectLocalizationCulture(cleanRel);
    const targetInfo = parseLocresTargetPath(cleanRel);
    const ownershipInfo = classifyAssetOwnership({
      internalPath: cleanRel,
      mountPoint: options?.mountPoint,
      archiveOrigin: archiveLabel,
    });
    const isMod = cultureInfo.isModResource || archiveLabel.toLowerCase().includes('~mods');
    const isEngine = cultureInfo.isEngineBuiltIn || ownershipInfo.isEngineFamily;

    let absPath: string;
    try {
      absPath = assertPathInside(gameDir, path.join(gameDir, relPath));
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Blocked invalid path: ${relPath}`;
      warnings.push(msg);
      resourceReports.push({
        id: `res_${pathIdx}_${Date.now()}`,
        archivePath: archiveLabel,
        internalPath: cleanRel,
        detectedLanguage: cultureInfo.culture,
        isEngineResource: isEngine,
        isModResource: isMod,
        resourceType: 'OTHER',
        parserUsed: 'none',
        rawEntriesFound: 0,
        validEntriesCount: 0,
        duplicateCount: 0,
        invalidCount: 0,
        status: 'error',
        includedInMainTable: false,
        warnings: [],
        errors: [msg],
      });
      continue;
    }

    if (!fs.existsSync(absPath)) {
      const msg = `File missing: ${relPath}`;
      warnings.push(msg);
      continue;
    }

    const ext = path.extname(absPath).toLowerCase();
    const fileName = path.basename(absPath);
    const fileEntries: TranslationEntry[] = [];
    const fileWarnings: string[] = [];
    let rawCount = 0;
    let invalidCount = 0;
    let excludedCount = 0;
    let fileSizeBytes = 0;
    let sha256: string | undefined;
    let locresVersion: number | undefined;
    let uniqueValueCount: number | undefined;
    let parserUsed: ExtractionResourceReport['parserUsed'] = 'none';
    let resourceType: ResourceType = 'TEXT_RESOURCE';

    let cachedBuf: Buffer | null = null;
    try {
      const stat = fs.statSync(absPath);
      fileSizeBytes = stat.size;
      const presetHash = options?.precomputedSha256?.[cleanRel] ?? options?.precomputedSha256?.[relPath];
      if (presetHash) {
        sha256 = presetHash;
      } else if (stat.size <= 50 * 1024 * 1024) {
        cachedBuf = fs.readFileSync(absPath);
        sha256 = crypto.createHash('sha256').update(cachedBuf).digest('hex');
      }
    } catch {
      // non-fatal fingerprint read failure
    }

    const pushValidated = (candidate: Omit<TranslationEntry, 'validationWarnings' | 'lastModified'>) => {
      rawCount += 1;
      const check = validateExtractedLocEntry({
        namespace: candidate.namespace,
        key: candidate.sourceKey,
        sourceText: candidate.sourceText,
        assetType: candidate.assetType,
      });
      if (!check.valid) {
        invalidCount += 1;
        return;
      }
      fileEntries.push({
        ...candidate,
        validationWarnings: [],
        lastModified: now,
        parserUsed,
        archivePath: archiveLabel,
        validationStatus: 'valid',
        sourceCulture: cultureInfo.culture !== 'unknown' ? cultureInfo.culture : 'unknown',
        ownership: ownershipInfo.ownership,
      });
    };

    try {
      if (ext === '.locres') {
        parserUsed = 'parseLocres';
        resourceType = 'LOCALIZATION_RESOURCE';
        const buf = cachedBuf ?? fs.readFileSync(absPath);
        const parsed = parseLocres(buf);
        locresVersion = parsed.version;
        uniqueValueCount = parsed.uniqueValueCount;
        if (parsed.anomalies?.length) {
          getAppLogger()?.recordAnomalyBatch(
            parsed.anomalies.map((a) => ({ ...a, filePath: a.filePath ?? cleanRel })),
            {
              stage: 'parser:locres',
              projectId,
              meta: { filePath: cleanRel, archivePath: archiveLabel, locresVersion: parsed.version },
            },
          );
        }
        const pw = parsed.warnings.map((w) => `${fileName}: ${w}`);
        appendAll(warnings, pw);
        appendAll(fileWarnings, pw);
        const detectedSourceLang = cultureInfo.culture !== 'unknown' ? cultureInfo.culture : 'en';
        const targetTag = targetInfo.targetName ? `target:${targetInfo.targetName}` : undefined;
        for (const item of parsed.entries) {
          pushValidated({
            id: `${projectId}_loc_${entries.length + fileEntries.length + 1}`,
            projectId,
            sourceKey: item.key,
            namespace: item.namespace ?? '',
            sourceHash: item.sourceStringHash,
            sourceText: item.value,
            translatedText: '',
            sourceLang: detectedSourceLang,
            targetLang,
            filePath: cleanRel,
            assetType: 'locres',
            category: 'ui',
            status: 'untranslated',
            translationSource: 'none',
            aiGenerated: false,
            bookmarked: false,
            tags: targetTag ? [targetTag] : [],
            notes: '',
          });
        }
      } else if (ext === '.locmeta') {
        parserUsed = 'parseLocmeta';
        resourceType = 'LOCALIZATION_RESOURCE';
        const metaBuf = cachedBuf ?? fs.readFileSync(absPath);
        const headerDiag = inspectLocmetaHeader(metaBuf);
        try {
          const parsedMeta = parseLocmeta(metaBuf);
          if (parsedMeta.anomalies?.length) {
            getAppLogger()?.recordAnomalyBatch(
              parsedMeta.anomalies.map((a) => ({ ...a, filePath: a.filePath ?? cleanRel })),
              {
                stage: 'parser:locmeta',
                projectId,
                meta: { filePath: cleanRel, archivePath: archiveLabel, locmetaVersion: parsedMeta.version },
              },
            );
          }
          const resolvedLang = parsedMeta.nativeCulture || (cultureInfo.culture !== 'unknown' ? cultureInfo.culture : 'unknown');
          const ugcSuffix = parsedMeta.isUGC !== undefined ? `, IsUGC=${parsedMeta.isUGC}` : '';
          resourceReports.push({
            id: `res_${pathIdx}_${entries.length}`,
            archivePath: archiveLabel,
            internalPath: cleanRel,
            detectedLanguage: resolvedLang,
            isEngineResource: isEngine,
            isModResource: isMod,
            localizationTarget: cultureInfo.localizationTarget ?? targetInfo.targetName,
            locmetaVersion: parsedMeta.version,
            locmetaNativeCulture: parsedMeta.nativeCulture,
            locmetaNativeLocRes: parsedMeta.nativeLocRes,
            locmetaCompiledCultures: parsedMeta.compiledCultures,
            locmetaIsUgc: parsedMeta.isUGC,
            locmetaHeaderHex: parsedMeta.diagnostics.first16BytesHex,
            locmetaDetectedGuid: parsedMeta.diagnostics.detectedGuidHex ?? undefined,
            locmetaVersionByte: parsedMeta.diagnostics.versionByte ?? undefined,
            ownership: ownershipInfo.ownership,
            ownershipReason: ownershipInfo.reason,
            pluginName: ownershipInfo.pluginName ?? targetInfo.pluginName,
            resourceType,
            parserUsed,
            rawEntriesFound: 0,
            validEntriesCount: 0,
            duplicateCount: 0,
            invalidCount: 0,
            fileSizeBytes,
            sha256,
            status: 'parsed',
            includedInMainTable: false,
            warnings: [
              `LocMeta v${parsedMeta.version}: NativeCulture=${parsedMeta.nativeCulture || 'none'}, NativeLocRes=${parsedMeta.nativeLocRes || 'none'}, CompiledCultures=[${parsedMeta.compiledCultures.join(', ')}]${ugcSuffix}`,
              ...parsedMeta.warnings,
            ],
            errors: [],
          });
        } catch (metaErr) {
          const metaDiag = metaErr instanceof LocmetaParseError ? metaErr.diagnostics : headerDiag;
          if (metaErr instanceof LocmetaParseError && metaErr.anomaly) {
            getAppLogger()?.recordAnomaly(
              { ...metaErr.anomaly, filePath: metaErr.anomaly.filePath ?? cleanRel },
              {
                stage: 'parser:locmeta',
                projectId,
                meta: { filePath: cleanRel, archivePath: archiveLabel, fileSizeBytes },
              },
            );
          }
          const rawMsg = metaErr instanceof Error ? metaErr.message : String(metaErr);
          const fullDiagMsg = `${fileName}: ${rawMsg} [source=${archiveLabel}, size=${metaDiag.fileSizeBytes}B, offset=${metaDiag.readerOffsetBeforeParse}, first16=${metaDiag.first16BytesHex || 'empty'}]`;
          warnings.push(fullDiagMsg);
          resourceReports.push({
            id: `res_${pathIdx}_${entries.length}`,
            archivePath: archiveLabel,
            internalPath: cleanRel,
            detectedLanguage: cultureInfo.culture,
            isEngineResource: isEngine,
            isModResource: isMod,
            localizationTarget: cultureInfo.localizationTarget ?? targetInfo.targetName,
            locmetaHeaderHex: metaDiag.first16BytesHex,
            locmetaDetectedGuid: metaDiag.detectedGuidHex ?? undefined,
            locmetaVersionByte: metaDiag.versionByte ?? undefined,
            ownership: ownershipInfo.ownership,
            ownershipReason: ownershipInfo.reason,
            pluginName: ownershipInfo.pluginName ?? targetInfo.pluginName,
            resourceType,
            parserUsed,
            rawEntriesFound: 0,
            validEntriesCount: 0,
            duplicateCount: 0,
            invalidCount: 0,
            fileSizeBytes,
            sha256,
            status: 'error',
            includedInMainTable: false,
            warnings: [],
            errors: [fullDiagMsg],
          });
        }
        continue;
      } else if (ext === '.po' || ext === '.pot') {
        parserUsed = 'parsePo';
        resourceType = 'LOCALIZATION_RESOURCE';
        const text = fs.readFileSync(absPath, 'utf-8');
        for (const r of parsePoFile(text)) {
          pushValidated({
            id: `${projectId}_po_${entries.length + fileEntries.length + 1}`,
            projectId,
            sourceKey: r.key,
            namespace: r.namespace,
            sourceText: r.sourceText,
            translatedText: r.translatedText,
            sourceLang: cultureInfo.culture !== 'unknown' ? cultureInfo.culture : 'en',
            targetLang,
            filePath: cleanRel,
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
          });
        }
      } else if (ext === '.manifest') {
        parserUsed = 'parseManifest';
        resourceType = 'LOCALIZATION_RESOURCE';
        const text = fs.readFileSync(absPath, 'utf-8');
        for (const r of parseUnrealManifest(text)) {
          pushValidated({
            id: `${projectId}_man_${entries.length + fileEntries.length + 1}`,
            projectId,
            sourceKey: r.key,
            namespace: r.namespace,
            sourceText: r.sourceText,
            translatedText: '',
            sourceLang: cultureInfo.culture !== 'unknown' ? cultureInfo.culture : 'en',
            targetLang,
            filePath: cleanRel,
            assetType: 'manifest',
            category: 'ui',
            contextNote: r.contextNote,
            status: 'untranslated',
            translationSource: 'none',
            aiGenerated: false,
            bookmarked: false,
            tags: [],
            notes: '',
          });
        }
      } else if (ext === '.csv') {
        parserUsed = 'textFormat';
        const text = fs.readFileSync(absPath, 'utf-8');
        for (const r of parseCsvFull(text)) {
          pushValidated({
            id: `${projectId}_csv_${entries.length + fileEntries.length + 1}`,
            projectId,
            sourceKey: r.key,
            namespace: r.namespace,
            sourceText: r.sourceText,
            translatedText: r.translatedText,
            sourceLang: 'en',
            targetLang,
            filePath: cleanRel,
            assetType: 'csv',
            category: 'ui',
            contextNote: r.contextNote,
            status: r.translatedText.trim() ? 'needs_review' : 'untranslated',
            translationSource: r.translatedText.trim() ? 'manual' : 'none',
            aiGenerated: false,
            bookmarked: false,
            tags: [],
            notes: '',
          });
        }
      } else if (ext === '.json') {
        parserUsed = 'textFormat';
        const text = fs.readFileSync(absPath, 'utf-8');
        const detailed = parseJsonLocalizationDetailed(text);
        excludedCount += detailed.excludedCount;
        for (const r of detailed.records) {
          pushValidated({
            id: `${projectId}_json_${entries.length + fileEntries.length + 1}`,
            projectId,
            sourceKey: r.key,
            namespace: r.namespace,
            sourceText: r.sourceText,
            translatedText: '',
            sourceLang: 'en',
            targetLang,
            filePath: cleanRel,
            assetType: 'json',
            category: 'ui',
            status: 'untranslated',
            translationSource: 'none',
            aiGenerated: false,
            bookmarked: false,
            tags: [],
            notes: '',
          });
        }
      } else if (ext === '.xml') {
        parserUsed = 'textFormat';
        const text = fs.readFileSync(absPath, 'utf-8');
        for (const r of parseXmlLocalization(text)) {
          pushValidated({
            id: `${projectId}_xml_${entries.length + fileEntries.length + 1}`,
            projectId,
            sourceKey: r.key,
            namespace: r.namespace,
            sourceText: r.sourceText,
            translatedText: '',
            sourceLang: 'en',
            targetLang,
            filePath: cleanRel,
            assetType: 'xml',
            category: 'ui',
            status: 'untranslated',
            translationSource: 'none',
            aiGenerated: false,
            bookmarked: false,
            tags: [],
            notes: '',
          });
        }
      } else if (ext === '.ini') {
        parserUsed = 'textFormat';
        const text = fs.readFileSync(absPath, 'utf-8');
        const detailed = parseIniLocalizationDetailed(text);
        excludedCount += detailed.excludedCount;
        for (const r of detailed.records) {
          pushValidated({
            id: `${projectId}_ini_${entries.length + fileEntries.length + 1}`,
            projectId,
            sourceKey: r.key,
            namespace: r.namespace,
            sourceText: r.sourceText,
            translatedText: '',
            sourceLang: 'en',
            targetLang,
            filePath: cleanRel,
            assetType: 'ini',
            category: 'system',
            status: 'untranslated',
            translationSource: 'none',
            aiGenerated: false,
            bookmarked: false,
            tags: [],
            notes: '',
          });
        }
      } else if (ext === '.srt' || ext === '.vtt') {
        parserUsed = 'parseSubtitle';
        const text = fs.readFileSync(absPath, 'utf-8');
        const parsedCues = parseSubtitles(text, ext === '.srt' ? 'srt' : 'vtt');
        appendAll(subtitles, parsedCues);
        for (const cue of parsedCues) {
          pushValidated({
            id: `${projectId}_sub_${entries.length + fileEntries.length + 1}`,
            projectId,
            sourceKey: `SUB_${cue.index}`,
            namespace: fileName,
            sourceText: cue.originalText,
            translatedText: '',
            sourceLang: 'en',
            targetLang,
            filePath: cleanRel,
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
          });
        }
      } else if (ext === '.ttf' || ext === '.otf') {
        parserUsed = 'fontInspector';
        resourceType = 'FONT_RESOURCE';
        const buf = cachedBuf ?? fs.readFileSync(absPath);
        const inspection = inspectFontBinary(buf);
        const basic = inspection.ranges.find((r) => r.id === 'basic');
        fonts.push({
          id: `${projectId}_fnt_${fonts.length + 1}`,
          projectId,
          name: fileName,
          assetName: path.basename(fileName, ext),
          internalPath: cleanRel,
          format: ext === '.ttf' ? 'ttf' : 'otf',
          sizeBytes: buf.byteLength,
          usedInGame: !isEngine,
          hasGeorgianGlyphs: inspection.mkhedruliComplete,
          georgianCoveragePct: inspection.overallGeorgianPct,
          missingCharsSample: basic ? basic.missingChars.slice(0, 16) : [],
          status: inspection.valid ? (inspection.mkhedruliComplete ? 'validated' : 'needs_replacement') : 'unsupported',
          inspection,
          assetCategory: isEngine ? 'engine' : 'game',
          unrealClass: 'SFNT',
          storageKind: 'standalone_sfnt',
          familyName: inspection.valid ? inspection.familyName : undefined,
          subfamilyName: inspection.valid ? inspection.subfamilyName : undefined,
          fontWeight: inspection.metrics?.weightClass ?? 400,
          fontStyle: inspection.metrics?.isItalic ? 'italic' : 'normal',
          isBold: inspection.metrics?.isBold ?? false,
          isItalic: inspection.metrics?.isItalic ?? false,
          isVariableFont: inspection.metrics?.isVariableFont ?? false,
          extractionState: inspection.valid ? 'complete' : 'failed',
          compatibilityStatus: inspection.valid ? 'full' : 'unsupported',
          workflowStatus: !inspection.valid
            ? 'unsupported_structure'
            : inspection.mkhedruliComplete
              ? 'georgian_supported'
              : 'needs_georgian',
          extractedPreviewPath: absPath,
        });
        resourceReports.push({
          id: `res_${pathIdx}_fnt_${fonts.length}`,
          archivePath: archiveLabel,
          internalPath: cleanRel,
          detectedLanguage: 'font',
          isEngineResource: isEngine,
          isModResource: isMod,
          resourceType,
          parserUsed,
          rawEntriesFound: inspection.totalGlyphCount,
          validEntriesCount: inspection.valid ? 1 : 0,
          duplicateCount: 0,
          invalidCount: inspection.valid ? 0 : 1,
          status: inspection.valid ? 'parsed' : 'unsupported',
          includedInMainTable: false,
          warnings: [],
          errors: [],
        });
        continue;
      } else if (ext === '.pak' || ext === '.utoc' || ext === '.ucas' || ext === '.uasset' || ext === '.uexp' || ext === '.umap') {
        const msg = `${fileName}: binary container requires RePak/Retoc or QartuUeHelper (CUE4Parse + UAssetAPI) to extract localization strings.`;
        warnings.push(msg);
        resourceReports.push({
          id: `res_${pathIdx}_bin`,
          archivePath: archiveLabel,
          internalPath: cleanRel,
          detectedLanguage: 'unknown',
          isEngineResource: isEngine,
          isModResource: isMod,
          resourceType: ext === '.pak' ? 'PAK_ARCHIVE' : ext === '.utoc' || ext === '.ucas' ? 'IOSTORE_CONTAINER' : 'UNREAL_ASSET',
          parserUsed: 'none',
          rawEntriesFound: 0,
          validEntriesCount: 0,
          duplicateCount: 0,
          invalidCount: 0,
          status: 'unsupported',
          includedInMainTable: false,
          warnings: [msg],
          errors: [],
        });
        continue;
      }

      if (parserUsed !== 'none') {
        const { unique, duplicateCount } = deduplicateLocEntries(fileEntries);
        appendAll(entries, unique);
        const category = unique[0]
          ? classifyExtractionCategory(unique[0].assetType, unique[0].tags)
          : resourceType === 'LOCALIZATION_RESOURCE'
            ? 'primary_localization'
            : 'structured_text';
        resourceReports.push({
          id: `res_${pathIdx}_${entries.length}`,
          archivePath: archiveLabel,
          internalPath: cleanRel,
          detectedLanguage: cultureInfo.culture,
          isEngineResource: isEngine,
          isModResource: isMod,
          localizationTarget: cultureInfo.localizationTarget ?? targetInfo.targetName,
          locresVersion,
          uniqueValueCount,
          ownership: ownershipInfo.ownership,
          ownershipReason: ownershipInfo.reason,
          pluginName: ownershipInfo.pluginName ?? targetInfo.pluginName,
          resourceType,
          extractionCategory: category,
          parserUsed,
          rawEntriesFound: rawCount + excludedCount,
          validEntriesCount: unique.length,
          duplicateCount,
          invalidCount,
          excludedCount,
          fileSizeBytes,
          sha256,
          status: 'parsed',
          includedInMainTable: false, // decided at pipeline/culture selection stage
          warnings: fileWarnings,
          errors: [],
        });
      }
    } catch (err) {
      if (err instanceof LocresParseError && err.anomaly) {
        getAppLogger()?.recordAnomaly(
          { ...err.anomaly, filePath: err.anomaly.filePath ?? cleanRel },
          {
            stage: 'parser:locres',
            projectId,
            meta: { filePath: cleanRel, archivePath: archiveLabel, fileSizeBytes },
          },
        );
      }
      const msg = `${fileName}: ${err instanceof Error ? err.message : 'Failed to parse file.'}`;
      warnings.push(msg);
      resourceReports.push({
        id: `res_${pathIdx}_err`,
        archivePath: archiveLabel,
        internalPath: cleanRel,
        detectedLanguage: cultureInfo.culture,
        isEngineResource: isEngine,
        isModResource: isMod,
        localizationTarget: cultureInfo.localizationTarget ?? targetInfo.targetName,
        locresVersion,
        ownership: ownershipInfo.ownership,
        ownershipReason: ownershipInfo.reason,
        pluginName: ownershipInfo.pluginName ?? targetInfo.pluginName,
        resourceType,
        parserUsed,
        rawEntriesFound: rawCount,
        validEntriesCount: 0,
        duplicateCount: 0,
        invalidCount,
        status: 'error',
        includedInMainTable: false,
        warnings: fileWarnings,
        errors: [msg],
      });
    }
  }

  return { entries, fonts, subtitles, warnings, resourceReports };
}

