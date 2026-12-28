import fs from 'fs';
import path from 'path';
import type {
  ArchiveEntry,
  AudioAsset,
  AutoExtractionSummary,
  DiscoveredAsset,
  ExtractionProfile,
  ExtractionResourceReport,
  ExtractionScanCounts,
  GameFontAsset,
  GameProject,
  OodleConfigState,
  ScanProgressEvent,
  SubtitleCue,
  TranslationEntry,
} from '../../src/shared/types.js';
import { extractArchive, listArchiveEntries } from './archiveService.js';
import { extractAssetsFromDisk } from './assetExtractor.js';
import { extractSfntSliceNode, inspectDiscoveredFontDtoToAsset, makeFontAssetId } from './fontService.js';
import { inspectGameDirectory } from './gameDetector.js';
import { extractStringsWithUeHelper, runUeHelper } from './locToolService.js';
import { assertExistingDirectory, assertPathInside } from './pathGuard.js';
import { UnrealEngineAdapter } from './unrealAdapter.js';
import {
  deduplicateLocEntries,
  isGenuineLocalizationTextFile,
  isSameCultureFamily,
  selectPrimaryLocresCulture,
  shouldIncludeEntryInPrimaryQueue,
  validateExtractedLocEntry,
} from '../../src/shared/parsers/locEntryValidator.js';
import type { ResourceFingerprint } from '../../src/shared/types.js';
import { appendAll } from '../../src/shared/arrayUtils.js';
import { detectGameLanguages } from './languageDetector.js';
import { createTraceId, getAppLogger } from './loggerService.js';
import { buildLocalizationTargetInventory } from './locresTargetDiscovery.js';

const LOCALIZATION_ASSET_NAME_RE =
  /(localization|stringtable|datatable|dialogue|dialoguewave|voiceline|voice_line|audioline|audio_line|subtit|locres|locmeta|\/fonts\/|\/font\/|fontface|compositefont|typeface|fontstyle|textstyle|st_|dt_|loc_|ui_text)/i;

const DIALOGUE_TABLE_RE =
  /(datatable|stringtable|dialogue|dialoguewave|voiceline|voice_line|audioline|audio_line|subtit|dt_|st_)/i;

const FONT_COMPANION_ASSET_RE =
  /(\/fonts\/|\/font\/|fontface|compositefont|typeface|fontstyle|textstyle)/i;

const ADVANCED_UI_FOLDER_RE = /(\/5_ui\/|\/ui\/|_ui\/|\/2_gameplay\/)/i;
const SKIP_HEAVY_NON_TEXT_UASSET_RE = /(?:^|\/)(?:t_|m_|mi_|sm_|sk_|a_|am_|s_|sfx_|cue_|vfx_|ns_|p_|ps_)/i;

export interface ArchiveTargetSelectionResult {
  selected: string[];
  skipped: string[];
  totalMatched: number;
}

/**
 * Selects archive localization, font, subtitle, dialogue DataTable, and text targets without silent truncation.
 * Returns both selected targets and any matched targets skipped due to maxFiles limit.
 */
export function selectArchiveLocalizationTargetsDetailed(
  entries: ArchiveEntry[],
  maxFiles = 500,
  profile: ExtractionProfile = 'localization_and_fonts',
): ArchiveTargetSelectionResult {
  const prioritized: Array<{ path: string; score: number }> = [];
  const ufontBases = new Set<string>();
  const matchedUassetBases = new Set<string>();

  if (profile !== 'localization_only') {
    for (const entry of entries) {
      const cleanPath = entry.path.replace(/\\/g, '/');
      const lower = cleanPath.toLowerCase();
      const ext = entry.extension.toLowerCase();
      if (ext === '.ufont') {
        ufontBases.add(lower.slice(0, -6));
      } else if (ext === '.uasset') {
        const base = lower.slice(0, -7);
        const matchesLocOrFont = LOCALIZATION_ASSET_NAME_RE.test(lower);
        const matchesAdvancedFolder =
          profile === 'full_advanced' &&
          ADVANCED_UI_FOLDER_RE.test(lower) &&
          !SKIP_HEAVY_NON_TEXT_UASSET_RE.test(lower);
        if (matchesLocOrFont || matchesAdvancedFolder) {
          matchedUassetBases.add(base);
        }
      }
    }
  }

  for (const entry of entries) {
    const cleanPath = entry.path.replace(/\\/g, '/');
    const lower = cleanPath.toLowerCase();
    const ext = entry.extension.toLowerCase();

    // Skip engine boilerplate unless explicitly localization or font assets (Slate/Settings UI relies on Engine fonts)
    const isEngineFont =
      profile !== 'localization_only' &&
      (ext === '.ttf' || ext === '.otf' || ext === '.ufont' || lower.includes('/fonts/'));
    if (lower.startsWith('engine/') && !lower.includes('/localization/') && ext !== '.locres' && !isEngineFont) {
      continue;
    }

    if (ext === '.locres' || ext === '.locmeta' || ext === '.po' || ext === '.pot' || ext === '.manifest') {
      prioritized.push({ path: cleanPath, score: 100 });
      continue;
    }

    if (profile !== 'localization_only') {
      if (ext === '.ttf' || ext === '.otf' || ext === '.ufont') {
        prioritized.push({ path: cleanPath, score: 95 });
        continue;
      }
      if (ext === '.srt' || ext === '.vtt') {
        prioritized.push({ path: cleanPath, score: 90 });
        continue;
      }
      if (TEXT_SUBFOLDER_EXTENSIONS.has(ext) && isGenuineLocalizationTextFile(cleanPath)) {
        prioritized.push({ path: cleanPath, score: 75 });
        continue;
      }
      if (ext === '.uasset' || ext === '.uexp' || ext === '.ubulk' || ext === '.uptnl') {
        const baseNoExt = lower.slice(0, lower.length - ext.length);
        const isFontCompanion = ufontBases.has(baseNoExt);
        if (ext === '.ubulk' || ext === '.uptnl') {
          if (isFontCompanion || FONT_COMPANION_ASSET_RE.test(lower)) {
            prioritized.push({ path: cleanPath, score: isFontCompanion ? 92 : 70 });
          }
          continue;
        }
        const matchesLocOrFont =
          isFontCompanion ||
          LOCALIZATION_ASSET_NAME_RE.test(lower) ||
          matchedUassetBases.has(baseNoExt);
        if (matchesLocOrFont) {
          const isDialogueOrTable = DIALOGUE_TABLE_RE.test(lower);
          prioritized.push({
            path: cleanPath,
            score: isFontCompanion ? 92 : isDialogueOrTable ? 85 : profile === 'full_advanced' ? 65 : 60,
          });
        }
      }
    }
  }

  prioritized.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  const limit = maxFiles > 0 ? maxFiles : prioritized.length;
  const selected = prioritized.slice(0, limit).map((item) => item.path);
  const skipped = prioritized.slice(limit).map((item) => item.path);
  return { selected, skipped, totalMatched: prioritized.length };
}

/**
 * Backwards-compatible wrapper returning selected archive targets.
 */
export function selectArchiveLocalizationTargets(
  entries: ArchiveEntry[],
  maxFiles = 300,
  profile: ExtractionProfile = 'localization_and_fonts',
): string[] {
  return selectArchiveLocalizationTargetsDetailed(entries, maxFiles, profile).selected;
}

const TEXT_SUBFOLDER_EXTENSIONS = new Set(['.csv', '.json', '.xml', '.ini']);

function collectFilesRecursively(dir: string, exts: Set<string>): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  const stack: string[] = [dir];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && exts.has(path.extname(entry.name).toLowerCase())) {
        results.push(path.relative(dir, full).replace(/\\/g, '/'));
      }
    }
  }
  return results;
}

export function detectSteamAppIdFromGameDir(gameDir: string): string | undefined {
  const direct = path.join(gameDir, 'steam_appid.txt');
  if (fs.existsSync(direct)) {
    const txt = fs.readFileSync(direct, 'utf-8').trim();
    if (/^\d{3,10}$/.test(txt)) return txt;
  }

  const normalizedGame = path.resolve(gameDir);
  const parentCommon = path.dirname(normalizedGame);
  const steamapps = path.dirname(parentCommon);
  if (path.basename(parentCommon).toLowerCase() === 'common' && fs.existsSync(steamapps)) {
    const folderName = path.basename(normalizedGame).toLowerCase();
    try {
      for (const file of fs.readdirSync(steamapps)) {
        if (!file.startsWith('appmanifest_') || !file.endsWith('.acf')) continue;
        const content = fs.readFileSync(path.join(steamapps, file), 'utf-8');
        const installDir = content.match(/"installdir"\s+"([^"]+)"/i)?.[1]?.toLowerCase();
        const appId = content.match(/"appid"\s+"(\d+)"/i)?.[1];
        if (installDir === folderName && appId) {
          return appId;
        }
      }
    } catch {
      // ignore unreadable acf
    }
  }
  return undefined;
}

export async function autoAnalyzeAndExtractGame(params: {
  projectId: string;
  gameDir: string;
  toolsDir: string;
  workspaceRoot: string;
  aesKey?: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  profile?: ExtractionProfile;
  spawnEnv?: NodeJS.ProcessEnv;
  oodleState?: OodleConfigState;
  onProgress?: (event: ScanProgressEvent) => void;
}): Promise<{
  projectPatch: Partial<GameProject>;
  assets: DiscoveredAsset[];
  entries: TranslationEntry[];
  advancedCandidates?: TranslationEntry[];
  fonts: GameFontAsset[];
  audioAssets: AudioAsset[];
  subtitles: SubtitleCue[];
  summary: AutoExtractionSummary;
}> {
  const safeGameDir = assertExistingDirectory(params.gameDir);
  const startMs = Date.now();
  const warnings: string[] = [];
  const profile: ExtractionProfile = params.profile ?? 'localization_and_fonts';
  const sourceLang = params.sourceLanguage ?? 'en';
  const targetLang = params.targetLanguage ?? 'ka';
  const adapter = new UnrealEngineAdapter();

  const inspected = inspectGameDirectory(safeGameDir);
  const steamAppId = detectSteamAppIdFromGameDir(safeGameDir);
  const { assets, report } = await adapter.scan(params.projectId, safeGameDir, params.onProgress, params.toolsDir);

  const resourceReports: ExtractionResourceReport[] = [];
  const allEntriesRaw: TranslationEntry[] = [];
  const fonts: GameFontAsset[] = [];
  const subtitles: SubtitleCue[] = [];
  const audioAssets: AudioAsset[] = [];
  const advancedCandidates: TranslationEntry[] = [];

  // 1. Scan loose files on disk (always filter out non-localization JSON/INI/CSV/XML)
  const looseSupportedRels = assets
    .filter((a) => {
      if (a.isEngineBuiltIn && profile !== 'full_advanced') return false;
      const ext = a.format.toLowerCase();
      if (['.locres', '.locmeta', '.po', '.pot', '.manifest', '.srt', '.vtt'].includes(ext)) {
        return true;
      }
      if (profile !== 'localization_only' && (ext === '.ttf' || ext === '.otf' || ext === '.ufont')) {
        return true;
      }
      if (TEXT_SUBFOLDER_EXTENSIONS.has(ext)) {
        return isGenuineLocalizationTextFile(a.relativePath);
      }
      return false;
    })
    .map((a) => a.relativePath);

  const looseAudioRels = assets.filter((a) => a.category === 'audio' && !a.isEngineBuiltIn).map((a) => a.relativePath);

  const looseExtract = extractAssetsFromDisk(params.projectId, safeGameDir, looseSupportedRels, {
    targetLanguage: targetLang,
  });
  appendAll(warnings, looseExtract.warnings);
  appendAll(allEntriesRaw, looseExtract.entries);
  for (const f of looseExtract.fonts) {
    fonts.push({
      ...f,
      id: makeFontAssetId(params.projectId, f.internalPath),
    });
  }
  appendAll(subtitles, looseExtract.subtitles);
  appendAll(resourceReports, looseExtract.resourceReports);

  // Audio assets scan
  const audioExts = new Set(['.wav', '.ogg', '.mp3', '.flac', '.bnk', '.wem']);
  for (const rel of looseAudioRels) {
    const ext = path.extname(rel).toLowerCase();
    if (!audioExts.has(ext)) continue;
    const isProprietary = ext === '.bnk' || ext === '.wem';
    audioAssets.push({
      id: `${params.projectId}_aud_${audioAssets.length + 1}`,
      projectId: params.projectId,
      fileName: path.basename(rel),
      internalPath: rel.replace(/\\/g, '/'),
      system: isProprietary ? 'Wwise' : 'UnrealAudio',
      durationSec: 0,
      matchConfidence: 0,
      originalTranscript: '',
      georgianScript: '',
      status: isProprietary ? 'reimport_unsupported' : 'original',
      canExtract: !isProprietary,
      canReimport: !isProprietary,
      takesCount: 0,
    });
  }

  const projectExtractRoot = assertPathInside(
    params.workspaceRoot,
    path.join(params.workspaceRoot, params.projectId, 'extracted'),
  );
  fs.mkdirSync(projectExtractRoot, { recursive: true });

  let ueHelperUsed = false;
  let rawCandidatesCount = 0;

  // 2. Selective archive inspection & extraction
  const archiveAssets = assets
    .filter((a) => a.category === 'archive' && !a.isEngineBuiltIn)
    .sort((a, b) => {
      const aMod = a.relativePath.toLowerCase().includes('~mods') ? 0 : 1;
      const bMod = b.relativePath.toLowerCase().includes('~mods') ? 0 : 1;
      return aMod - bMod || a.sizeBytes - b.sizeBytes;
    });

  let archivesInspectedCount = 0;
  const allSkippedTargets: string[] = [];

  for (let i = 0; i < archiveAssets.length; i += 1) {
    const arch = archiveAssets[i];
    archivesInspectedCount += 1;
    const absArch = assertPathInside(safeGameDir, path.join(safeGameDir, arch.relativePath));

    params.onProgress?.({
      projectId: params.projectId,
      stage: 'archives',
      currentFile: arch.relativePath,
      filesInspected: assets.length,
      assetsDiscovered: assets.length,
      textStringsDiscovered: allEntriesRaw.length,
      fontsDiscovered: fonts.length,
      audioClipsDiscovered: audioAssets.length,
      encryptedContainers: 0,
      warnings: warnings.length,
      errors: 0,
      elapsedSeconds: Math.round((Date.now() - startMs) / 1000),
      etaSeconds: null,
      archivesInspected: archivesInspectedCount,
    });

    const listRes = await listArchiveEntries(
      absArch,
      params.toolsDir,
      `auto_list_${params.projectId}_${i}`,
      undefined,
      params.aesKey,
      { spawnEnv: params.spawnEnv, oodleState: params.oodleState },
    );

    if (listRes.info.warnings.length > 0 && listRes.entries.length === 0) {
      warnings.push(`${arch.relativePath}: ${listRes.info.diagnosticReason ?? listRes.info.warnings[0]}`);
      resourceReports.push({
        id: `res_arch_${i}`,
        archivePath: arch.relativePath,
        internalPath: '/',
        detectedLanguage: 'unknown',
        isEngineResource: false,
        resourceType: arch.format === '.pak' ? 'PAK_ARCHIVE' : 'IOSTORE_CONTAINER',
        parserUsed: 'none',
        rawEntriesFound: 0,
        validEntriesCount: 0,
        duplicateCount: 0,
        invalidCount: 0,
        status: 'error',
        includedInMainTable: false,
        warnings: listRes.info.warnings,
        errors: [listRes.info.diagnosticReason ?? 'Failed to list archive entries.'],
      });
      continue;
    }

    const targetSelection = selectArchiveLocalizationTargetsDetailed(listRes.entries, 2500, profile);
    const targets = targetSelection.selected;
    if (targetSelection.skipped.length > 0) {
      appendAll(allSkippedTargets, targetSelection.skipped.map((p) => `${arch.relativePath}::${p}`));
      warnings.push(
        `${arch.relativePath}: ${targetSelection.skipped.length} matched resource(s) exceeded the batch extraction cap (2500) and were explicitly marked as skipped — inspect Extraction Report to review.`,
      );
      for (const skippedPath of targetSelection.skipped) {
        resourceReports.push({
          id: `res_skip_${i}_${resourceReports.length}`,
          archivePath: arch.relativePath,
          internalPath: skippedPath,
          detectedLanguage: 'unknown',
          isEngineResource: skippedPath.toLowerCase().startsWith('engine/'),
          resourceType: 'OTHER',
          parserUsed: 'none',
          rawEntriesFound: 0,
          validEntriesCount: 0,
          duplicateCount: 0,
          invalidCount: 0,
          exclusionReason: 'exceeded_batch_extraction_cap',
          status: 'skipped',
          includedInMainTable: false,
          warnings: ['Skipped because archive exceeded the 500-file selective extraction cap.'],
          errors: [],
        });
      }
    }
    if (targets.length === 0) continue;

    const archOutDir = path.join(projectExtractRoot, `arch_${i}_${path.basename(arch.relativePath, arch.format)}`);
    const isPak = arch.format === '.pak';
    let extractionOk = false;

    if (isPak) {
      try {
        const extRes = await extractArchive({
          archivePath: absArch,
          outputDir: archOutDir,
          toolsDir: params.toolsDir,
          selectedPaths: targets,
          aesKey: params.aesKey,
          jobId: `auto_ext_${params.projectId}_${i}`,
          spawnEnv: params.spawnEnv,
        });
        extractionOk = extRes.ok;
        if (!extRes.ok && extRes.error) {
          warnings.push(`${arch.relativePath}: ${extRes.error}`);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`${arch.relativePath} extraction failed: ${msg}`);
      }
    }

    if (!extractionOk) {
      try {
        const cueRes = await runUeHelper({
          toolsDir: params.toolsDir,
          mode: 'extract-pak-loc',
          inputPath: path.dirname(absArch),
          outputPath: archOutDir,
          aesKey: params.aesKey,
        });
        if (cueRes.ok) {
          ueHelperUsed = true;
          extractionOk = true;
        } else if (!isPak && cueRes.error) {
          warnings.push(`${arch.relativePath}: ${cueRes.error}`);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`${arch.relativePath} fallback extraction failed: ${msg}`);
      }
    }

    if (!extractionOk || !fs.existsSync(archOutDir)) continue;

    const directExts = new Set(['.locres', '.po', '.pot', '.manifest', '.csv', '.json', '.xml', '.ini', '.srt', '.vtt', '.ttf', '.otf']);
    const extractedRels = collectFilesRecursively(archOutDir, directExts).filter((rel) => {
      const ext = path.extname(rel).toLowerCase();
      if (TEXT_SUBFOLDER_EXTENSIONS.has(ext)) return isGenuineLocalizationTextFile(rel);
      return true;
    });
    if (extractedRels.length > 0) {
      const parsedArch = extractAssetsFromDisk(params.projectId, archOutDir, extractedRels, {
        archivePath: arch.relativePath,
        targetLanguage: targetLang,
      });
      appendAll(allEntriesRaw, parsedArch.entries);
      for (const f of parsedArch.fonts) {
        fonts.push({
          ...f,
          id: makeFontAssetId(params.projectId, f.internalPath),
        });
      }
      appendAll(subtitles, parsedArch.subtitles);
      appendAll(warnings, parsedArch.warnings);
      appendAll(resourceReports, parsedArch.resourceReports);
    }
    // Extract embedded font binaries (.ufont) if profile includes fonts
    if (profile !== 'localization_only') {
      const ufontRels = collectFilesRecursively(archOutDir, new Set(['.ufont']));
      for (const urel of ufontRels) {
        const absUfont = path.join(archOutDir, urel);
        const outTtf = path.join(archOutDir, urel.replace(/\.ufont$/i, '.extracted.ttf'));
        let previewExtracted = false;
        let fallbackNote: string | undefined;
        let fontResError: string | undefined;

        try {
          const rawUfont = fs.readFileSync(absUfont);
          const sfntSlice = extractSfntSliceNode(rawUfont);
          if (sfntSlice) {
            fs.writeFileSync(outTtf, sfntSlice);
            previewExtracted = true;
          }
        } catch {
          // Fall back to QartuUeHelper extract-font below
        }

        if (!previewExtracted) {
          const fontRes = await runUeHelper({
            toolsDir: params.toolsDir,
            mode: 'extract-font',
            inputPath: absUfont,
            outputPath: outTtf,
          });
          previewExtracted = fontRes.ok && fs.existsSync(outTtf);
          fontResError = fontRes.error;
        }

        if (previewExtracted) {
          const parsedFont = extractAssetsFromDisk(
            params.projectId,
            archOutDir,
            [path.relative(archOutDir, outTtf).replace(/\\/g, '/')],
            { archivePath: arch.relativePath, targetLanguage: targetLang },
          );
          for (const pf of parsedFont.fonts) {
            const normUrel = urel.replace(/\\/g, '/').replace(/^\/+/, '');
            fonts.push({
              ...pf,
              id: makeFontAssetId(params.projectId, normUrel),
              name: path.basename(normUrel),
              assetName: path.basename(normUrel, path.extname(normUrel)),
              internalPath: normUrel,
              format: 'ufont',
              unrealClass: 'FontFace',
              storageKind: 'ufont_container',
              assetCategory: normUrel.toLowerCase().startsWith('engine/') || normUrel.toLowerCase().includes('/engine/') ? 'engine' : 'game',
              archivePath: arch.relativePath,
              extractedPreviewPath: outTtf,
              extractionState: 'complete',
              compatibilityStatus: 'full',
              adapterNote: fallbackNote ?? pf.adapterNote,
            });
          }
          appendAll(resourceReports, parsedFont.resourceReports);
        } else {
          let uSize = 0;
          try {
            uSize = fs.statSync(absUfont).size;
          } catch {
            uSize = 0;
          }
          const normUrel = urel.replace(/\\/g, '/').replace(/^\/+/, '');
          fonts.push({
            id: makeFontAssetId(params.projectId, normUrel),
            projectId: params.projectId,
            name: path.basename(normUrel),
            assetName: path.basename(normUrel, path.extname(normUrel)),
            internalPath: normUrel,
            format: 'ufont',
            unrealClass: 'FontFace',
            storageKind: 'ufont_container',
            assetCategory: normUrel.toLowerCase().startsWith('engine/') || normUrel.toLowerCase().includes('/engine/') ? 'engine' : 'game',
            archivePath: arch.relativePath,
            sizeBytes: uSize,
            usedInGame: true,
            hasGeorgianGlyphs: false,
            georgianCoveragePct: 0,
            missingCharsSample: [],
            status: 'needs_replacement',
            extractionState: 'partial',
            compatibilityStatus: 'manual_inspection',
            adapterNote: fontResError || 'Embedded SFNT preview could not be parsed automatically, but the .ufont container can still be replaced directly during build.',
          });
        }
      }
    }
    // Extract structured DataTable / StringTable strings (e.g. DT_AudioLines subtitles & dialogue tables)
    if (profile !== 'localization_only') {
      const extractedUassets = collectFilesRecursively(archOutDir, new Set(['.uasset']));
      if (extractedUassets.length > 0) {
        const ueJson = path.join(archOutDir, '_qartu_uasset_strings.json');
        const ueRes = await extractStringsWithUeHelper({
          toolsDir: params.toolsDir,
          inputPath: archOutDir,
          outputJsonPath: ueJson,
          includeNormalExports: profile === 'full_advanced',
        });
      if (ueRes.ok && ueRes.entries.length > 0) {
        ueHelperUsed = true;
        rawCandidatesCount += ueRes.entries.length;
        const tableCounts = new Map<string, { assetClass: string; count: number }>();

        for (const ue of ueRes.entries) {
          const cleanUassetPath = ue.filePath.replace(/\\/g, '/').replace(/^\/+/, '');
          const isStructuredTable = ue.assetClass === 'StringTable' || ue.assetClass === 'DataTable';
          const isDialogue = /(voice|audio.?line|dialog|subtit|caption|convo|dt_audio)/i.test(
            `${cleanUassetPath} ${ue.key} ${ue.namespace}`,
          );
          const mappedEntry: TranslationEntry = {
            id: `${params.projectId}_${isStructuredTable ? 'ue' : 'adv'}_${allEntriesRaw.length + advancedCandidates.length + 1}`,
            projectId: params.projectId,
            sourceKey: ue.key,
            namespace: ue.namespace || ue.assetClass,
            sourceText: ue.sourceText,
            translatedText: '',
            sourceLang,
            targetLang,
            filePath: cleanUassetPath,
            assetType: ue.assetClass === 'StringTable' ? 'string_table' : ue.assetClass === 'DataTable' ? 'data_table' : 'uasset',
            category: isDialogue ? 'dialogue' : 'ui',
            contextNote: `[${ue.assetClass}] Extracted via QartuUeHelper.`,
            status: 'untranslated',
            translationSource: 'none',
            aiGenerated: false,
            bookmarked: false,
            tags: isStructuredTable ? [ue.assetClass.toLowerCase(), isDialogue ? 'subtitle_datatable' : 'datatable'] : ['advanced_candidate', ue.assetClass.toLowerCase()],
            notes: '',
            validationWarnings: [],
            lastModified: new Date().toISOString(),
            parserUsed: 'QartuUeHelper',
            archivePath: arch.relativePath,
          };

          if (isStructuredTable) {
            allEntriesRaw.push(mappedEntry);
            const prev = tableCounts.get(cleanUassetPath);
            tableCounts.set(cleanUassetPath, {
              assetClass: ue.assetClass,
              count: (prev?.count ?? 0) + 1,
            });
          } else {
            advancedCandidates.push(mappedEntry);
          }
        }

        for (const [tablePath, info] of tableCounts.entries()) {
          resourceReports.push({
            id: `res_dt_${i}_${resourceReports.length}`,
            archivePath: arch.relativePath,
            internalPath: tablePath,
            detectedLanguage: sourceLang,
            isEngineResource: tablePath.toLowerCase().startsWith('engine/'),
            resourceType: 'UNREAL_ASSET',
            parserUsed: 'QartuUeHelper',
            rawEntriesFound: info.count,
            validEntriesCount: info.count,
            duplicateCount: 0,
            invalidCount: 0,
            status: 'parsed',
            includedInMainTable: true,
            warnings: [],
            errors: [],
          });
        }
      }
      }
    }
  }

  // 2b. Discover game-specific UI & FontFace/CompositeFont .uasset fonts on initial import
  if (profile !== 'localization_only') {
    const fontScanCache = path.join(projectExtractRoot, '_font_scan_cache');
    fs.mkdirSync(fontScanCache, { recursive: true });
    const archiveFontScanJson = path.join(fontScanCache, 'archive-fonts.json');
    const fontIndexByNormPath = new Map<string, number>();
    for (let idx = 0; idx < fonts.length; idx += 1) {
      const norm = fonts[idx].internalPath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
      if (norm && !fontIndexByNormPath.has(norm)) {
        fontIndexByNormPath.set(norm, idx);
      }
    }

    const registerDiscoveredFontDtos = (dtos: Array<Parameters<typeof inspectDiscoveredFontDtoToAsset>[0]['dto']>, archiveLabel?: string) => {
      for (const dto of dtos) {
        const norm = (dto.path || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
        if (!norm) continue;
        const existingIdx = fontIndexByNormPath.get(norm);
        const mapped = inspectDiscoveredFontDtoToAsset({
          projectId: params.projectId,
          dto,
          archivePath: archiveLabel,
          existing: existingIdx !== undefined ? fonts[existingIdx] : undefined,
          scannedAt: new Date().toISOString(),
        });
        if (existingIdx !== undefined) {
          const prev = fonts[existingIdx];
          fonts[existingIdx] = {
            ...prev,
            id: makeFontAssetId(params.projectId, prev.internalPath),
            unrealClass: mapped.unrealClass || prev.unrealClass,
            storageKind: mapped.storageKind || prev.storageKind,
            companions: Array.from(new Set([...(prev.companions ?? []), ...(mapped.companions ?? [])])),
            referencedByAssets: Array.from(new Set([...(prev.referencedByAssets ?? []), ...(mapped.referencedByAssets ?? [])])),
            referencedCategories: Array.from(new Set([...(prev.referencedCategories ?? []), ...(mapped.referencedCategories ?? [])])),
            compositeSubFaces: mapped.compositeSubFaces?.length ? mapped.compositeSubFaces : prev.compositeSubFaces,
            extractedPreviewPath: prev.extractedPreviewPath || mapped.extractedPreviewPath,
            familyName: prev.familyName || mapped.familyName,
            subfamilyName: prev.subfamilyName || mapped.subfamilyName,
            inspection: prev.inspection?.valid ? prev.inspection : mapped.inspection,
            hasGeorgianGlyphs: prev.inspection?.valid ? prev.hasGeorgianGlyphs : mapped.hasGeorgianGlyphs,
            georgianCoveragePct: prev.inspection?.valid ? prev.georgianCoveragePct : mapped.georgianCoveragePct,
            sizeBytes: prev.sizeBytes > 0 ? prev.sizeBytes : mapped.sizeBytes,
          };
        } else {
          fontIndexByNormPath.set(norm, fonts.length);
          fonts.push(mapped);
        }
      }
    };

    const archFontScanRes = await runUeHelper({
      toolsDir: params.toolsDir,
      mode: 'scan-archive-fonts',
      inputPath: safeGameDir,
      outputPath: fontScanCache,
      extraJsonPath: archiveFontScanJson,
      aesKey: params.aesKey,
    });
    if (archFontScanRes.ok && fs.existsSync(archiveFontScanJson)) {
      ueHelperUsed = true;
      try {
        const parsed = JSON.parse(fs.readFileSync(archiveFontScanJson, 'utf-8')) as {
          fonts?: Array<Parameters<typeof inspectDiscoveredFontDtoToAsset>[0]['dto']>;
        };
        if (Array.isArray(parsed.fonts)) {
          registerDiscoveredFontDtos(parsed.fonts, 'CUE4Parse');
        }
      } catch {
        // Non-fatal: fallback inspect-fonts below still covers extracted assets
      }
    } else {
      const inspectRes = await runUeHelper({
        toolsDir: params.toolsDir,
        mode: 'inspect-fonts',
        inputPath: projectExtractRoot,
        outputPath: fontScanCache,
      });
      if (inspectRes.ok && inspectRes.stdout.trim()) {
        ueHelperUsed = true;
        try {
          const parsed = JSON.parse(inspectRes.stdout) as {
            fonts?: Array<Parameters<typeof inspectDiscoveredFontDtoToAsset>[0]['dto']>;
          };
          if (Array.isArray(parsed.fonts)) {
            registerDiscoveredFontDtos(parsed.fonts);
          }
        } catch {
          // ignore unparseable inspect-fonts stdout
        }
      }
    }
  }

  // 3. Automatic Multi-Signal Language Detection & Strict Primary Table Filtering
  const langDetection = detectGameLanguages({
    resourceReports,
    entries: allEntriesRaw,
    gameDir: safeGameDir,
  });
  const detectedCultures = Array.from(
    new Set([
      ...langDetection.detectedLanguages.map((l) => l.code),
      ...resourceReports
        .map((r) => r.detectedLanguage)
        .filter((c) => c && c !== 'unknown' && c !== 'font'),
    ]),
  );
  if (langDetection.warnings.length > 0) {
    appendAll(warnings, langDetection.warnings);
  }

  const preferredSource = params.sourceLanguage ?? langDetection.suggestedSourceLanguage ?? sourceLang;
  const selectedPrimaryCulture = selectPrimaryLocresCulture(resourceReports, preferredSource) ?? preferredSource;

  const logger = getAppLogger();
  logger?.info('autoExtract:languages', `Detected ${detectedCultures.length} language(s); primary=${selectedPrimaryCulture}`, {
    projectId: params.projectId,
    traceId: createTraceId('lang'),
    meta: {
      detectedCultures,
      suggestedSourceLanguage: langDetection.suggestedSourceLanguage,
      confidence: langDetection.confidence,
      uncertain: langDetection.uncertain,
    },
  });

  let extractedLocalizationFilesCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;
  let excludedEntriesCount = 0;

  // Independent source-type counters (never lump everything into locresEntriesParsed!)
  let locresEntriesCount = 0;
  let stringTableEntriesCount = 0;
  let dataTableEntriesCount = 0;
  let otherStructuredEntriesCount = 0;

  const filteredEntries: TranslationEntry[] = [];
  const globalSig = new Set<string>();
  const resourceFingerprints: ResourceFingerprint[] = [];
  const nowIso = new Date().toISOString();

  for (const r of resourceReports) {
    const cultureMatches =
      r.detectedLanguage === 'unknown' || isSameCultureFamily(r.detectedLanguage, selectedPrimaryCulture);
    const isPrimary = !r.isEngineResource && cultureMatches;
    if (isPrimary && r.status === 'parsed' && r.validEntriesCount > 0 && r.resourceType !== 'FONT_RESOURCE') {
      r.includedInMainTable = true;
      extractedLocalizationFilesCount += 1;
    } else {
      r.includedInMainTable = false;
      if (r.status === 'parsed' && !cultureMatches && r.resourceType !== 'FONT_RESOURCE') {
        r.exclusionReason = `secondary_culture_${r.detectedLanguage}`;
      } else if (r.status === 'parsed' && r.isEngineResource) {
        r.exclusionReason = 'engine_builtin_resource';
      }
    }
    if (r.excludedCount) {
      excludedEntriesCount += r.excludedCount;
    }
    if (r.sha256 && r.status === 'parsed' && r.resourceType === 'LOCALIZATION_RESOURCE') {
      resourceFingerprints.push({
        archivePath: r.archivePath,
        internalPath: r.internalPath,
        sizeBytes: r.fileSizeBytes ?? 0,
        sha256: r.sha256,
        entryCount: r.validEntriesCount,
        detectedLanguage: r.detectedLanguage,
        capturedAt: nowIso,
      });
    }
  }

  for (const entry of allEntriesRaw) {
    if (entry.assetType === 'locres') locresEntriesCount += 1;
    else if (entry.assetType === 'string_table') stringTableEntriesCount += 1;
    else if (entry.assetType === 'data_table') dataTableEntriesCount += 1;
    else otherStructuredEntriesCount += 1;

    const inclusion = shouldIncludeEntryInPrimaryQueue(entry, selectedPrimaryCulture, profile);
    if (!inclusion.include) {
      excludedEntriesCount += 1;
      continue;
    }

    const check = validateExtractedLocEntry({
      namespace: entry.namespace,
      key: entry.sourceKey,
      sourceText: entry.sourceText,
      assetType: entry.assetType,
    });

    if (!check.valid) {
      invalidCount += 1;
      continue;
    }

    const entryCulture = (entry.sourceCulture ?? sourceLang).toLowerCase();
    // Preserve identical source text under distinct keys!
    const sig = `${entryCulture}::${entry.namespace}::${entry.sourceKey}::${entry.sourceText}`;
    if (globalSig.has(sig)) {
      duplicateCount += 1;
      continue;
    }
    globalSig.add(sig);
    filteredEntries.push(entry);
  }

  for (const cand of advancedCandidates) {
    if (cand.assetType === 'string_table') stringTableEntriesCount += 1;
    else if (cand.assetType === 'data_table') dataTableEntriesCount += 1;
  }

  const elapsedSeconds = Math.round((Date.now() - startMs) / 1000);

  const counts: ExtractionScanCounts = {
    archivesInspected: archivesInspectedCount,
    locresDiscovered: resourceReports.filter((r) => r.resourceType === 'LOCALIZATION_RESOURCE').length,
    locresParsed: resourceReports.filter((r) => r.parserUsed === 'parseLocres' && r.status === 'parsed').length,
    locresEntries: locresEntriesCount,
    stringTableEntries: stringTableEntriesCount,
    dataTableEntries: dataTableEntriesCount,
    ftextEntries: 0,
    fstringEntries: 0,
    otherStructuredEntries: otherStructuredEntriesCount,
    rawCandidates: rawCandidatesCount,
    rawDiagnosticCandidates: advancedCandidates.length,
    locresEntriesParsed: locresEntriesCount, // STRICTLY .locres entries only
    validUniqueEntries: filteredEntries.length,
    duplicateEntries: duplicateCount,
    invalidRecords: invalidCount,
    excludedEntries: excludedEntriesCount,
    skippedResources: allSkippedTargets.length,
    unsupportedResources: resourceReports.filter((r) => r.status === 'unsupported' || r.status === 'error').length,
    fontsDiscovered: fonts.length,
    audioDiscovered: audioAssets.length,
    elapsedSeconds,
  };

  const targetInventory = buildLocalizationTargetInventory(resourceReports);
  if (targetInventory.diagnosticWarnings.length > 0) {
    appendAll(warnings, targetInventory.diagnosticWarnings);
  }

  const summary: AutoExtractionSummary = {
    gameName: inspected.name ?? path.basename(safeGameDir),
    engine: inspected.engine ?? 'Unknown',
    steamAppId,
    profile,
    totalArchivesScanned: archivesInspectedCount,
    extractedLocalizationFiles: extractedLocalizationFilesCount,
    extractedFontFiles: fonts.length,
    extractedAudioFiles: audioAssets.length,
    extractedTextStrings: filteredEntries.length,
    unstructuredCandidateStrings: rawCandidatesCount,
    ueHelperUsed,
    selectedPrimaryCulture,
    detectedCultures,
    advancedCandidatesCount: advancedCandidates.length,
    counts,
    resources: resourceReports,
    localizationTargets: targetInventory.items,
    skippedTargets: allSkippedTargets.length > 0 ? allSkippedTargets : undefined,
    resourceFingerprints: resourceFingerprints.length > 0 ? resourceFingerprints : undefined,
    warnings: Array.from(new Set(warnings)),
  };

  params.onProgress?.({
    projectId: params.projectId,
    stage: 'done',
    currentFile: '',
    filesInspected: assets.length,
    assetsDiscovered: assets.length,
    textStringsDiscovered: filteredEntries.length,
    fontsDiscovered: fonts.length,
    audioClipsDiscovered: audioAssets.length,
    encryptedContainers: report.encryptedArchives.length,
    warnings: warnings.length,
    errors: 0,
    elapsedSeconds,
    etaSeconds: 0,
    archivesInspected: archivesInspectedCount,
    locresDiscovered: counts.locresDiscovered,
    locresParsed: counts.locresParsed,
    rawCandidates: rawCandidatesCount,
    duplicateStrings: duplicateCount,
    invalidStrings: invalidCount,
    unsupportedResources: counts.unsupportedResources,
  });

  return {
    projectPatch: {
      ...inspected,
      steamAppId,
      platform: steamAppId ? 'steam' : inspected.platform,
      extractionProfile: profile,
      lastExtractionCounts: counts,
      lastExtractionResources: resourceReports,
    },
    assets,
    entries: filteredEntries,
    advancedCandidates: profile === 'full_advanced' ? advancedCandidates : undefined,
    fonts,
    audioAssets,
    subtitles,
    summary,
  };
}

export function extractAudioAssetsFromPaths(
  projectId: string,
  rootDir: string,
  relativePaths: string[],
): AudioAsset[] {
  const audioExts = new Set(['.wav', '.ogg', '.mp3', '.flac', '.bnk', '.wem']);
  const results: AudioAsset[] = [];

  for (const rel of relativePaths) {
    const ext = path.extname(rel).toLowerCase();
    if (!audioExts.has(ext)) continue;
    let absPath: string;
    try {
      absPath = assertPathInside(rootDir, path.join(rootDir, rel));
    } catch {
      continue;
    }
    if (!fs.existsSync(absPath)) continue;

    const isProprietaryBank = ext === '.bnk' || ext === '.wem';
    const system: AudioAsset['system'] =
      ext === '.bnk' || ext === '.wem'
        ? 'Wwise'
        : ext === '.wav'
          ? 'WAV'
          : ext === '.ogg'
            ? 'OGG'
            : 'UnrealAudio';

    results.push({
      id: `${projectId}_aud_${results.length + 1}`,
      projectId,
      fileName: path.basename(rel),
      internalPath: rel.replace(/\\/g, '/'),
      system,
      durationSec: 0,
      matchConfidence: 0,
      originalTranscript: '',
      georgianScript: '',
      status: isProprietaryBank ? 'reimport_unsupported' : 'original',
      canExtract: !isProprietaryBank,
      canReimport: !isProprietaryBank,
      takesCount: 0,
    });
  }

  return results;
}

export function scanUnstructuredUassetStrings(
  buffer: Buffer,
  projectId: string,
  relPath: string,
  maxEntries = 120,
): TranslationEntry[] {
  const results: TranslationEntry[] = [];
  const seen = new Set<string>();
  const now = new Date().toISOString();

  const utf16Text = buffer.toString('utf16le');
  const utf16Matches = utf16Text.matchAll(/([A-Za-z][A-Za-z0-9 ,.!?'":;\-()]{5,180})/g);
  for (const m of utf16Matches) {
    const val = m[1].trim();
    if (val.includes('/Game/') || val.includes('/Script/') || val.includes('/Engine/') || !/\s/.test(val)) {
      continue;
    }
    if (seen.has(val)) continue;
    seen.add(val);
    results.push({
      id: `${projectId}_cand_${results.length + 1}`,
      projectId,
      sourceKey: `CAND_${results.length + 1}`,
      namespace: path.basename(relPath, path.extname(relPath)),
      sourceText: val,
      translatedText: '',
      sourceLang: 'en',
      targetLang: 'ka',
      filePath: relPath,
      assetType: 'uasset',
      category: 'ui',
      contextNote: '[unstructured_candidate] Verify context before translating.',
      status: 'untranslated',
      translationSource: 'none',
      aiGenerated: false,
      bookmarked: false,
      tags: ['unstructured_candidate'],
      notes: '',
      validationWarnings: [],
      lastModified: now,
    });
    if (results.length >= maxEntries) break;
  }

  return results;
}
