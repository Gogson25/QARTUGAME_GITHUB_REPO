import fs from 'fs';
import path from 'path';
import type {
  ArchiveEntry,
  AudioAsset,
  AutoExtractionSummary,
  DiscoveredAsset,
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

const LOCALIZATION_ASSET_NAME_RE =
  /(localization|stringtable|datatable|dialogue|subtit|locres|locmeta|\/fonts\/|st_|dt_|loc_|ui_text)/i;

const DIRECT_EXTRACT_EXTENSIONS = new Set([
  '.locres',
  '.locmeta',
  '.po',
  '.pot',
  '.manifest',
  '.srt',
  '.vtt',
  '.ttf',
  '.otf',
  '.ufont',
]);

const TEXT_SUBFOLDER_EXTENSIONS = new Set(['.csv', '.json', '.xml', '.ini']);

/**
 * Selects only localization, text, subtitle, font, and relevant audio-metadata paths
 * from a multi-GB archive index so massive textures/meshes are never unnecessarily unpacked.
 */
export function selectArchiveLocalizationTargets(entries: ArchiveEntry[], maxFiles = 300): string[] {
  const prioritized: Array<{ path: string; score: number }> = [];

  for (const entry of entries) {
    const cleanPath = entry.path.replace(/\\/g, '/');
    const lower = cleanPath.toLowerCase();
    const ext = entry.extension.toLowerCase();

    // Skip engine boilerplate unless explicitly localization/fonts
    if (lower.startsWith('engine/') && !lower.includes('/localization/') && ext !== '.locres' && ext !== '.ttf') {
      continue;
    }

    if (ext === '.locres' || ext === '.locmeta' || ext === '.po' || ext === '.pot') {
      prioritized.push({ path: cleanPath, score: 100 });
      continue;
    }
    if (ext === '.ttf' || ext === '.otf' || ext === '.ufont') {
      prioritized.push({ path: cleanPath, score: 90 });
      continue;
    }
    if (ext === '.srt' || ext === '.vtt') {
      prioritized.push({ path: cleanPath, score: 85 });
      continue;
    }
    if (TEXT_SUBFOLDER_EXTENSIONS.has(ext) && LOCALIZATION_ASSET_NAME_RE.test(lower)) {
      prioritized.push({ path: cleanPath, score: 75 });
      continue;
    }
    if ((ext === '.uasset' || ext === '.uexp') && LOCALIZATION_ASSET_NAME_RE.test(lower)) {
      prioritized.push({ path: cleanPath, score: 65 });
      continue;
    }
    if (DIRECT_EXTRACT_EXTENSIONS.has(ext)) {
      prioritized.push({ path: cleanPath, score: 60 });
    }
  }

  prioritized.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return prioritized.slice(0, maxFiles).map((item) => item.path);
}

/**
 * Fallback scanner for unstructured readable strings inside cooked .uasset files ONLY when
 * CUE4Parse/UAssetAPI mappings cannot decode a custom game schema. Every result is explicitly
 * tagged as `unstructured_candidate` so translators know it came from binary string scanning.
 */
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

export async function autoAnalyzeAndExtractGame(params: {
  projectId: string;
  gameDir: string;
  toolsDir: string;
  workspaceRoot: string;
  aesKey?: string;
  targetLanguage?: string;
  spawnEnv?: NodeJS.ProcessEnv;
  oodleState?: OodleConfigState;
  onProgress?: (event: ScanProgressEvent) => void;
}): Promise<{
  projectPatch: Partial<GameProject>;
  assets: DiscoveredAsset[];
  entries: TranslationEntry[];
  fonts: GameFontAsset[];
  audioAssets: AudioAsset[];
  subtitles: SubtitleCue[];
  summary: AutoExtractionSummary;
}> {
  const safeGameDir = assertExistingDirectory(params.gameDir);
  const startMs = Date.now();
  const warnings: string[] = [];
  const adapter = new UnrealEngineAdapter();

  const inspected = inspectGameDirectory(safeGameDir);
  const steamAppId = detectSteamAppIdFromGameDir(safeGameDir);
  const { assets, report } = await adapter.scan(params.projectId, safeGameDir, params.onProgress, params.toolsDir);

  const looseSupportedRels = assets
    .filter((a) => a.supported && a.category !== 'archive' && !a.isEngineBuiltIn && a.supportLevel === 'full')
    .map((a) => a.relativePath);
  const looseAudioRels = assets.filter((a) => a.category === 'audio' && !a.isEngineBuiltIn).map((a) => a.relativePath);

  const looseExtract = extractAssetsFromDisk(params.projectId, safeGameDir, looseSupportedRels);
  warnings.push(...looseExtract.warnings);

  const entries: TranslationEntry[] = [...looseExtract.entries];
  const fonts: GameFontAsset[] = [...looseExtract.fonts];
  const subtitles: SubtitleCue[] = [...looseExtract.subtitles];
  const audioAssets: AudioAsset[] = extractAudioAssetsFromPaths(params.projectId, safeGameDir, looseAudioRels);

  const projectExtractRoot = assertPathInside(
    params.workspaceRoot,
    path.join(params.workspaceRoot, params.projectId, 'extracted'),
  );
  fs.mkdirSync(projectExtractRoot, { recursive: true });

  // Process loose localization .uasset / .ufont files with QartuUeHelper when available
  let ueHelperUsed = false;
  let unstructuredCandidateStrings = 0;

  const looseLocUassets = assets.filter(
    (a) =>
      !a.isEngineBuiltIn &&
      a.format === '.uasset' &&
      LOCALIZATION_ASSET_NAME_RE.test(a.relativePath),
  );
  for (const ua of looseLocUassets.slice(0, 40)) {
    const absUa = assertPathInside(safeGameDir, path.join(safeGameDir, ua.relativePath));
    const jsonOut = path.join(projectExtractRoot, `ue_loose_${ua.id}.json`);
    const ueRes = await extractStringsWithUeHelper({
      toolsDir: params.toolsDir,
      inputPath: absUa,
      outputJsonPath: jsonOut,
    });
    if (ueRes.ok) {
      ueHelperUsed = true;
      for (const item of ueRes.entries) {
        entries.push({
          id: `${params.projectId}_ue_${entries.length + 1}`,
          projectId: params.projectId,
          sourceKey: item.key,
          namespace: item.namespace,
          sourceText: item.sourceText,
          translatedText: '',
          sourceLang: 'en',
          targetLang: params.targetLanguage ?? 'ka',
          filePath: ua.relativePath,
          assetType: 'uasset',
          category: item.assetClass === 'StringTable' ? 'ui' : 'dialogue',
          contextNote: `${item.assetClass} (UAssetAPI)`,
          status: 'untranslated',
          translationSource: 'none',
          aiGenerated: false,
          bookmarked: false,
          tags: [item.assetClass],
          notes: '',
          validationWarnings: [],
          lastModified: new Date().toISOString(),
        });
      }
      warnings.push(...ueRes.warnings);
    } else if (fs.existsSync(absUa)) {
      const cands = scanUnstructuredUassetStrings(fs.readFileSync(absUa), params.projectId, ua.relativePath, 60);
      unstructuredCandidateStrings += cands.length;
      entries.push(...cands);
    }
  }

  // Selective archive inspection & extraction (mods first, then base game archives)
  const archiveAssets = assets
    .filter((a) => a.category === 'archive' && !a.isEngineBuiltIn)
    .sort((a, b) => {
      const aMod = a.relativePath.toLowerCase().includes('~mods') ? 0 : 1;
      const bMod = b.relativePath.toLowerCase().includes('~mods') ? 0 : 1;
      return aMod - bMod || a.sizeBytes - b.sizeBytes;
    });

  let extractedLocalizationFiles = looseSupportedRels.filter((r) => !r.endsWith('.ttf') && !r.endsWith('.otf')).length;
  let extractedFontFiles = fonts.length;

  for (let i = 0; i < archiveAssets.length; i += 1) {
    const arch = archiveAssets[i];
    const absArch = assertPathInside(safeGameDir, path.join(safeGameDir, arch.relativePath));
    params.onProgress?.({
      projectId: params.projectId,
      stage: 'archives',
      currentFile: arch.relativePath,
      filesInspected: assets.length,
      assetsDiscovered: assets.length,
      textStringsDiscovered: entries.length,
      fontsDiscovered: fonts.length,
      audioClipsDiscovered: audioAssets.length,
      encryptedContainers: 0,
      warnings: warnings.length,
      errors: 0,
      elapsedSeconds: Math.round((Date.now() - startMs) / 1000),
      etaSeconds: null,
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
      continue;
    }

    const targets = selectArchiveLocalizationTargets(listRes.entries, 250);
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

    // Fallback or IoStore enrichment via CUE4Parse QartuUeHelper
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
      const parsedArch = extractAssetsFromDisk(params.projectId, archOutDir, extractedRels);
      entries.push(...parsedArch.entries);
      fonts.push(...parsedArch.fonts);
      subtitles.push(...parsedArch.subtitles);
      warnings.push(...parsedArch.warnings);
      extractedLocalizationFiles += parsedArch.entries.length > 0 ? extractedRels.length : 0;
      extractedFontFiles += parsedArch.fonts.length;
    }

    const extractedAudioRels = collectFilesRecursively(archOutDir, new Set(['.wav', '.ogg', '.mp3', '.flac']));
    audioAssets.push(...extractAudioAssetsFromPaths(params.projectId, archOutDir, extractedAudioRels));

    // Extract .ufont SFNT payloads & StringTable/DataTable .uasset files with QartuUeHelper
    const ufonts = collectFilesRecursively(archOutDir, new Set(['.ufont']));
    for (const uf of ufonts.slice(0, 20)) {
      const outTtf = path.join(archOutDir, `${uf}.ttf`);
      const fontRes = await runUeHelper({
        toolsDir: params.toolsDir,
        mode: 'extract-font',
        inputPath: path.join(archOutDir, uf),
        outputPath: outTtf,
      });
      if (fontRes.ok && fs.existsSync(outTtf)) {
        ueHelperUsed = true;
        const parsedFont = extractAssetsFromDisk(params.projectId, archOutDir, [`${uf}.ttf`]);
        fonts.push(...parsedFont.fonts);
        extractedFontFiles += parsedFont.fonts.length;
      }
    }

    const uassets = collectFilesRecursively(archOutDir, new Set(['.uasset']));
    if (uassets.length > 0) {
      const ueJson = path.join(projectExtractRoot, `ue_arch_${i}.json`);
      const ueRes = await extractStringsWithUeHelper({
        toolsDir: params.toolsDir,
        inputPath: archOutDir,
        outputJsonPath: ueJson,
      });
      if (ueRes.ok) {
        ueHelperUsed = true;
        for (const item of ueRes.entries) {
          entries.push({
            id: `${params.projectId}_ue_${entries.length + 1}`,
            projectId: params.projectId,
            sourceKey: item.key,
            namespace: item.namespace,
            sourceText: item.sourceText,
            translatedText: '',
            sourceLang: 'en',
            targetLang: params.targetLanguage ?? 'ka',
            filePath: item.filePath,
            assetType: 'uasset',
            category: item.assetClass === 'StringTable' ? 'ui' : 'dialogue',
            contextNote: `${item.assetClass} (CUE4Parse/UAssetAPI)`,
            status: 'untranslated',
            translationSource: 'none',
            aiGenerated: false,
            bookmarked: false,
            tags: [item.assetClass],
            notes: '',
            validationWarnings: [],
            lastModified: new Date().toISOString(),
          });
        }
        warnings.push(...ueRes.warnings);
      }
    }
  }

  // Deduplicate entries by (filePath, namespace, sourceKey, sourceText)
  const dedupedMap = new Map<string, TranslationEntry>();
  for (const e of entries) {
    const key = `${e.filePath}::${e.namespace}::${e.sourceKey}::${e.sourceText}`;
    if (!dedupedMap.has(key)) dedupedMap.set(key, e);
  }
  const finalEntries = Array.from(dedupedMap.values());

  params.onProgress?.({
    projectId: params.projectId,
    stage: 'done',
    currentFile: '',
    filesInspected: assets.length,
    assetsDiscovered: assets.length,
    textStringsDiscovered: finalEntries.length,
    fontsDiscovered: fonts.length,
    audioClipsDiscovered: audioAssets.length,
    encryptedContainers: report.encryptedArchives.length,
    warnings: warnings.length,
    errors: 0,
    elapsedSeconds: Math.round((Date.now() - startMs) / 1000),
    etaSeconds: 0,
  });

  const summary: AutoExtractionSummary = {
    gameName: inspected.name ?? path.basename(safeGameDir),
    engine: inspected.engine ?? 'Unknown',
    steamAppId,
    totalArchivesScanned: archiveAssets.length,
    extractedLocalizationFiles,
    extractedFontFiles,
    extractedAudioFiles: audioAssets.length,
    extractedTextStrings: finalEntries.length,
    unstructuredCandidateStrings,
    ueHelperUsed,
    warnings: Array.from(new Set(warnings)),
  };

  return {
    projectPatch: {
      ...inspected,
      steamAppId,
      platform: steamAppId ? 'steam' : inspected.platform,
    },
    assets,
    entries: finalEntries,
    fonts,
    audioAssets,
    subtitles,
    summary,
  };
}
