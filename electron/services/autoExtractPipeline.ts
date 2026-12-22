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
import { inspectGameDirectory } from './gameDetector.js';
import { extractStringsWithUeHelper, runUeHelper } from './locToolService.js';
import { assertExistingDirectory, assertPathInside } from './pathGuard.js';
import { UnrealEngineAdapter } from './unrealAdapter.js';
import {
  deduplicateLocEntries,
  detectLocalizationCulture,
  isGenuineLocalizationTextFile,
  selectPrimaryLocresCulture,
  validateExtractedLocEntry,
} from '../../src/shared/parsers/locEntryValidator.js';

const LOCALIZATION_ASSET_NAME_RE =
  /(localization|stringtable|datatable|dialogue|subtit|locres|locmeta|\/fonts\/|st_|dt_|loc_|ui_text)/i;

/**
 * Selects archive localization, font, subtitle, and text targets based on the selected extraction profile.
 * Preserves backwards compatibility with 2-arg calls (returning `.locres`, `.ttf`, `.ufont`, `.srt`, etc.).
 */
export function selectArchiveLocalizationTargets(
  entries: ArchiveEntry[],
  maxFiles = 300,
  profile: ExtractionProfile = 'localization_and_fonts',
): string[] {
  const prioritized: Array<{ path: string; score: number }> = [];

  for (const entry of entries) {
    const cleanPath = entry.path.replace(/\\/g, '/');
    const lower = cleanPath.toLowerCase();
    const ext = entry.extension.toLowerCase();

    // Skip engine boilerplate unless explicitly localization/fonts
    if (lower.startsWith('engine/') && !lower.includes('/localization/') && ext !== '.locres' && ext !== '.ttf') {
      continue;
    }

    if (ext === '.locres' || ext === '.locmeta' || ext === '.po' || ext === '.pot' || ext === '.manifest') {
      prioritized.push({ path: cleanPath, score: 100 });
      continue;
    }

    if (profile !== 'localization_only') {
      if (ext === '.ttf' || ext === '.otf' || ext === '.ufont') {
        prioritized.push({ path: cleanPath, score: 90 });
        continue;
      }
      if (ext === '.srt' || ext === '.vtt') {
        prioritized.push({ path: cleanPath, score: 85 });
        continue;
      }
      if (TEXT_SUBFOLDER_EXTENSIONS.has(ext) && isGenuineLocalizationTextFile(cleanPath)) {
        prioritized.push({ path: cleanPath, score: 75 });
        continue;
      }
    }

    if (profile === 'full_advanced' && (ext === '.uasset' || ext === '.uexp') && LOCALIZATION_ASSET_NAME_RE.test(lower)) {
      prioritized.push({ path: cleanPath, score: 50 });
    }
  }

  prioritized.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return prioritized.slice(0, maxFiles).map((item) => item.path);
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

  // 1. Scan loose files on disk
  const looseSupportedRels = assets
    .filter((a) => {
      if (a.isEngineBuiltIn && profile === 'localization_only') return false;
      const ext = a.format.toLowerCase();
      if (profile === 'localization_only') {
        return ['.locres', '.locmeta', '.po', '.pot', '.manifest', '.srt', '.vtt'].includes(ext) ||
          (TEXT_SUBFOLDER_EXTENSIONS.has(ext) && isGenuineLocalizationTextFile(a.relativePath));
      }
      return a.supported && a.category !== 'archive' && a.supportLevel === 'full';
    })
    .map((a) => a.relativePath);

  const looseAudioRels = assets.filter((a) => a.category === 'audio' && !a.isEngineBuiltIn).map((a) => a.relativePath);

  const looseExtract = extractAssetsFromDisk(params.projectId, safeGameDir, looseSupportedRels, {
    targetLanguage: targetLang,
  });
  warnings.push(...looseExtract.warnings);
  allEntriesRaw.push(...looseExtract.entries);
  fonts.push(...looseExtract.fonts);
  subtitles.push(...looseExtract.subtitles);
  resourceReports.push(...looseExtract.resourceReports);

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

    const targets = selectArchiveLocalizationTargets(listRes.entries, 350, profile);
    if (targets.length === 0) continue;

    const archOutDir = path.join(projectExtractRoot, `arch_${i}_${path.basename(arch.relativePath, arch.format)}`);
    const isPak = arch.format === '.pak';
    let extractionOk = false;

    if (isPak) {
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
    }

    if (!extractionOk) {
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
    }

    if (!extractionOk || !fs.existsSync(archOutDir)) continue;

    const directExts = new Set(['.locres', '.po', '.pot', '.manifest', '.csv', '.json', '.xml', '.ini', '.srt', '.vtt', '.ttf', '.otf']);
    const extractedRels = collectFilesRecursively(archOutDir, directExts);
    if (extractedRels.length > 0) {
      const parsedArch = extractAssetsFromDisk(params.projectId, archOutDir, extractedRels, {
        archivePath: arch.relativePath,
        targetLanguage: targetLang,
      });
      allEntriesRaw.push(...parsedArch.entries);
      fonts.push(...parsedArch.fonts);
      subtitles.push(...parsedArch.subtitles);
      warnings.push(...parsedArch.warnings);
      resourceReports.push(...parsedArch.resourceReports);
    }
  }

  // 3. Culture Selection & Primary Table Filtering
  const detectedCultures = Array.from(
    new Set(
      resourceReports
        .map((r) => r.detectedLanguage)
        .filter((c) => c && c !== 'unknown' && c !== 'font'),
    ),
  );

  const selectedPrimaryCulture = selectPrimaryLocresCulture(resourceReports, sourceLang) ?? sourceLang;

  // Mark includedInMainTable for resources matching primary culture & non-engine (or matching sourceLang)
  let extractedLocalizationFilesCount = 0;
  let validUniqueCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;

  const filteredEntries: TranslationEntry[] = [];
  const globalSig = new Set<string>();

  for (const r of resourceReports) {
    const isPrimary =
      !r.isEngineResource &&
      (r.detectedLanguage === selectedPrimaryCulture ||
        r.detectedLanguage === 'unknown' ||
        r.resourceType !== 'LOCALIZATION_RESOURCE');
    if (isPrimary && r.status === 'parsed' && r.validEntriesCount > 0) {
      r.includedInMainTable = true;
      extractedLocalizationFilesCount += 1;
    } else {
      r.includedInMainTable = false;
    }
  }

  // Filter entries to strictly match primary culture & valid validation status
  for (const entry of allEntriesRaw) {
    const entryCulture = (entry.sourceCulture ?? sourceLang).toLowerCase();
    const isPrimaryMatch =
      !entry.filePath.toLowerCase().startsWith('engine/') &&
      (entryCulture === selectedPrimaryCulture.toLowerCase() ||
        entryCulture === 'unknown' ||
        entry.assetType !== 'locres');

    if (!isPrimaryMatch && profile === 'localization_only') {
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

    const sig = `${entryCulture}::${entry.namespace}::${entry.sourceKey}::${entry.sourceText}`;
    if (globalSig.has(sig)) {
      duplicateCount += 1;
      continue;
    }
    globalSig.add(sig);
    filteredEntries.push(entry);
    validUniqueCount += 1;
  }

  const elapsedSeconds = Math.round((Date.now() - startMs) / 1000);

  const counts: ExtractionScanCounts = {
    archivesInspected: archivesInspectedCount,
    locresDiscovered: resourceReports.filter((r) => r.resourceType === 'LOCALIZATION_RESOURCE').length,
    locresParsed: resourceReports.filter((r) => r.parserUsed === 'parseLocres' && r.status === 'parsed').length,
    rawCandidates: rawCandidatesCount,
    locresEntriesParsed: allEntriesRaw.length,
    validUniqueEntries: filteredEntries.length,
    duplicateEntries: duplicateCount,
    invalidRecords: invalidCount,
    unsupportedResources: resourceReports.filter((r) => r.status === 'unsupported' || r.status === 'error').length,
    fontsDiscovered: fonts.length,
    audioDiscovered: audioAssets.length,
    elapsedSeconds,
  };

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
