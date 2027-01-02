import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  ArchiveEntry,
  AudioAsset,
  AutoExtractionSummary,
  BlueprintExtractionDiagnostics,
  BlueprintFailedPackage,
  DiscoveredAsset,
  ExtractionProfile,
  ExtractionResourceReport,
  ExtractionScanCounts,
  GameFontAsset,
  GameProject,
  OodleConfigState,
  PreexistingTranslationModInfo,
  ScanAvoidanceMetrics,
  ScanFunnelDiagnostics,
  ScanMode,
  ScanProgressEvent,
  ScanStageTimingsMs,
  SubtitleCue,
  TranslationEntry,
} from '../../src/shared/types.js';
import { extractArchive, listArchiveEntries } from './archiveService.js';
import { extractAssetsFromDisk } from './assetExtractor.js';
import { extractSfntSliceNode, inspectDiscoveredFontDtoToAsset, makeFontAssetId } from './fontService.js';
import { fingerprintGameDirectory, inspectGameDirectory } from './gameDetector.js';
import { extractStringsWithUeHelper, runUeHelper } from './locToolService.js';
import { assertExistingDirectory, assertPathInside } from './pathGuard.js';
import { UnrealEngineAdapter } from './unrealAdapter.js';
import { detectUnityDirectory } from './unityDetector.js';
import { UnityEngineAdapter } from './unityAdapter.js';
import { resolveUnityHelperTooling } from './unityToolResolver.js';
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
import {
  buildLocalizationTargetInventory,
  classifyAssetOwnership,
  isEngineOwnedOwnership,
} from './locresTargetDiscovery.js';
import type { UeHelperStringEntry } from './locToolService.js';
import { inspectPakFooter } from './aesKeyService.js';
import { buildUeAdaptiveExtractionPlan } from './ueAdaptivePlanner.js';
import { detectUeBuildStrategyProfile } from './ueBuildProfile.js';
import { detectScriptFromTextSample } from '../../src/shared/languageCatalog.js';
import type { UeContainerInspection } from '../../src/shared/types.js';

const LOCALIZATION_ASSET_NAME_RE =
  /(localization|stringtable|datatable|dialogue|dialoguewave|voiceline|voice_line|audioline|audio_line|subtit|locres|locmeta|\/fonts\/|\/font\/|fontface|compositefont|typeface|fontstyle|textstyle|st_|dt_|loc_|ui_text)/i;

const DIALOGUE_TABLE_RE =
  /(datatable|stringtable|dialogue|dialoguewave|voiceline|voice_line|audioline|audio_line|subtit|dt_|st_)/i;

const FONT_COMPANION_ASSET_RE =
  /(\/fonts\/|\/font\/|fontface|compositefont|typeface|fontstyle|textstyle)/i;

const ADVANCED_UI_FOLDER_RE = /(\/5_ui\/|\/ui\/|_ui\/|\/2_gameplay\/)/i;
const BROAD_GAME_TEXT_FOLDER_RE =
  /((?:^|\/)(?:blueprints?|bp|widgets?|umg|hud|menus?|ui|5_ui|2_gameplay|story|narrative|notes?|diary|journal|letters?|items?|interact(?:ables?)?|quests?|objectives?|tutorials?|credits?|subtitles?|dialogue|conversations?|cutscenes?|levels?|maps?|data|gameplay|core|game)\/)/i;
const BLUEPRINT_PACKAGE_FOLDER_RE = /(?:^|\/)(?:blueprints?|bp|widgets?|umg|hud|menus?)\//i;
const BLUEPRINT_PACKAGE_NAME_RE = /(?:^|\/)(?:wbp_|w_|bp_)/i;
const BROAD_GAME_TEXT_NAME_RE = /(?:^|\/)(?:wbp_|w_|bp_|da_|dlg_|sub_|ui_|hud_|menu_|note_|diary_|item_|quest_|obj_|tut_|chr_|npc_)/i;
const SKIP_UNAMBIGUOUS_BINARY_UASSET_RE =
  /(?:^|\/)(?:mi_|sm_|sk_|am_|sfx_|cue_|vfx_|ns_|ps_|tex_|mat_|mesh_|anim_|snd_|wav_|mp_)/i;
const SKIP_SINGLE_LETTER_PREFIX_RE = /(?:^|\/)(?:t_|m_|a_|s_|p_)/i;
const SKIP_HEAVY_NON_TEXT_UASSET_RE =
  /(?:^|\/)(?:t_|m_|mi_|sm_|sk_|a_|am_|s_|sfx_|cue_|vfx_|ns_|p_|ps_|tex_|mat_|mesh_|anim_|snd_|wav_|mp_)/i;
const SKIP_HEAVY_NON_TEXT_FOLDER_RE =
  /(?:^|\/)(?:textures?|materials?|materialinstances?|meshes?|staticmeshes?|skeletalmeshes?|animations?|animsequences?|montages?|sounds?|soundwaves?|soundcues?|audio\/waves|vfx|particles?|niagara|shaders?|lighting|cubemaps?|hdri|movies?|videos?)\//i;

/**
 * Normalizes virtual archive paths and mount points before classification or .uasset/.uexp pairing.
 * Strips backslashes, leading ../ mount prefixes, and duplicate slashes without losing ownership info.
 */
export function normalizeVirtualArchivePath(rawPath: string, mountPoint?: string): string {
  const cleanRaw = (rawPath ?? '').replace(/\\/g, '/').trim();
  const cleanMount = (mountPoint ?? '').replace(/\\/g, '/').trim();
  let combined = cleanRaw;
  if (
    cleanMount &&
    !cleanRaw.startsWith('/') &&
    !cleanRaw.startsWith('../') &&
    !/^engine\//i.test(cleanRaw)
  ) {
    const trimmedMount = cleanMount.replace(/^(?:\.\.\/)+/, '').replace(/^\/+/, '').replace(/\/+$/, '');
    const lowerRaw = cleanRaw.replace(/^\/+/, '').toLowerCase();
    const lowerMount = trimmedMount.toLowerCase();
    if (trimmedMount && !lowerRaw.startsWith(`${lowerMount}/`) && lowerRaw !== lowerMount) {
      combined = `${trimmedMount}/${cleanRaw.replace(/^\/+/, '')}`;
    }
  }
  return combined
    .replace(/^(?:\.\.\/)+/, '')
    .replace(/^\/+/, '')
    .replace(/\/{2,}/g, '/');
}

const UNREAL_PACKAGE_EXTENSIONS = new Set(['.uasset', '.uexp', '.umap']);

export function isBlueprintPackagePath(rawPath: string, mountPoint?: string): boolean {
  const norm = normalizeVirtualArchivePath(rawPath, mountPoint).toLowerCase();
  const ext = path.posix.extname(norm);
  // Font assets (.ufont/.ttf/.otf) or media/loc files sitting under Blueprints/UI/... are NOT Blueprint packages!
  if (ext && !UNREAL_PACKAGE_EXTENSIONS.has(ext)) {
    return false;
  }
  return BLUEPRINT_PACKAGE_FOLDER_RE.test(norm) || BLUEPRINT_PACKAGE_NAME_RE.test(norm);
}

function isHeavyNonTextAsset(lowerNormPath: string): boolean {
  if (SKIP_HEAVY_NON_TEXT_FOLDER_RE.test(lowerNormPath)) return true;
  if (SKIP_UNAMBIGUOUS_BINARY_UASSET_RE.test(lowerNormPath)) return true;
  // Never reject single-letter prefixes (t_, m_, a_, s_, p_) inside Blueprint/UI/Story/Data folders
  if (BROAD_GAME_TEXT_FOLDER_RE.test(lowerNormPath) || LOCALIZATION_ASSET_NAME_RE.test(lowerNormPath)) {
    return false;
  }
  return SKIP_SINGLE_LETTER_PREFIX_RE.test(lowerNormPath);
}

export interface ArchiveTargetSelectionResult {
  selected: string[];
  skipped: string[];
  totalMatched: number;
}

export interface ArchiveTargetSelectionOptions {
  /**
   * When true, expands archive selection beyond Blueprint/UI/Localization folders to include
   * generic game-owned .uasset/.uexp files while excluding heavy binary non-text assets and Engine/.
   */
  includeGameAssets?: boolean;
  /** Optional archive mount point retained for accurate ownership classification & path normalization. */
  mountPoint?: string;
}

export interface ArchiveEntryClassification {
  include: boolean;
  score: number;
  reason: string;
}

/**
 * Classifies a single archive entry for localization extraction without relying solely
 * on narrow filename keywords (Localization/Dialogue/Subtitle/Text).
 */
export function classifyArchiveEntryForExtraction(
  entry: ArchiveEntry,
  profile: ExtractionProfile,
  ufontBases: Set<string>,
  matchedUassetBases: Set<string>,
  options?: ArchiveTargetSelectionOptions,
): ArchiveEntryClassification {
  const rawClean = entry.path.replace(/\\/g, '/');
  const normalizedPath = normalizeVirtualArchivePath(rawClean, options?.mountPoint);
  const lower = normalizedPath.toLowerCase();
  const ext = entry.extension.toLowerCase();

  // Skip engine boilerplate unless explicitly localization or font assets (Slate/Settings UI relies on Engine fonts)
  const isEngineFont =
    profile !== 'localization_only' &&
    (ext === '.ttf' || ext === '.otf' || ext === '.ufont' || lower.includes('/fonts/'));
  const ownership = classifyAssetOwnership({
    internalPath: normalizedPath,
    mountPoint: options?.mountPoint,
  });
  const isEnginePath = lower.startsWith('engine/') || ownership.ownership === 'engine' || ownership.ownership === 'engine_plugin';
  if (isEnginePath && !lower.includes('/localization/') && ext !== '.locres' && !isEngineFont) {
    return { include: false, score: 0, reason: 'engine_non_localization_asset' };
  }

  if (ext === '.locres' || ext === '.locmeta' || ext === '.po' || ext === '.pot' || ext === '.manifest') {
    return { include: true, score: 100, reason: 'primary_localization_resource' };
  }

  if (profile === 'localization_only') {
    return { include: false, score: 0, reason: 'excluded_by_localization_only_profile' };
  }

  if (ext === '.ttf' || ext === '.otf' || ext === '.ufont') {
    return { include: true, score: 95, reason: 'font_resource' };
  }
  if (ext === '.srt' || ext === '.vtt') {
    return { include: true, score: 90, reason: 'subtitle_resource' };
  }
  if (TEXT_SUBFOLDER_EXTENSIONS.has(ext) && isGenuineLocalizationTextFile(normalizedPath)) {
    return { include: true, score: 75, reason: 'structured_text_file' };
  }
  if (ext === '.uasset' || ext === '.uexp' || ext === '.ubulk' || ext === '.uptnl') {
    const baseNoExt = lower.slice(0, lower.length - ext.length);
    const isFontCompanion = ufontBases.has(baseNoExt);
    if (ext === '.ubulk' || ext === '.uptnl') {
      if (isFontCompanion || FONT_COMPANION_ASSET_RE.test(lower)) {
        return { include: true, score: isFontCompanion ? 92 : 70, reason: 'font_companion_bulk' };
      }
      return { include: false, score: 0, reason: 'non_font_bulk_payload' };
    }

    const matchesLocOrFont =
      isFontCompanion ||
      LOCALIZATION_ASSET_NAME_RE.test(lower) ||
      matchedUassetBases.has(baseNoExt);
    if (matchesLocOrFont) {
      const isDialogueOrTable = DIALOGUE_TABLE_RE.test(lower);
      return {
        include: true,
        score: isFontCompanion ? 92 : isDialogueOrTable ? 85 : profile === 'full_advanced' ? 65 : 62,
        reason: isFontCompanion ? 'font_companion_uasset' : isDialogueOrTable ? 'table_or_dialogue_uasset' : 'loc_or_ui_uasset',
      };
    }

    if (options?.includeGameAssets && !ownership.isEngineFamily) {
      if (isHeavyNonTextAsset(lower)) {
        return { include: false, score: 0, reason: 'heavy_non_text_binary_asset' };
      }
      // In adaptive localization_and_fonts Pass 2 (triggered whenever game .locres < 50 entries),
      // include Blueprint/Widget/UI/Story/Narrative/Data packages directly — never require filenames
      // to contain Localization/Dialogue/Subtitle/Text, and never require full_advanced!
      if (BLUEPRINT_PACKAGE_FOLDER_RE.test(lower) || BLUEPRINT_PACKAGE_NAME_RE.test(lower)) {
        return { include: true, score: 58, reason: 'blueprint_package_uasset' };
      }
      if (BROAD_GAME_TEXT_FOLDER_RE.test(lower) || BROAD_GAME_TEXT_NAME_RE.test(lower)) {
        return { include: true, score: 52, reason: 'game_text_candidate_uasset' };
      }
    }
  }

  return { include: false, score: 0, reason: 'not_localization_relevant' };
}

/**
 * Selects archive localization, font, subtitle, dialogue DataTable, Blueprint, and text targets
 * without silent truncation and keeping .uasset/.uexp package pairs atomically together.
 */
export function selectArchiveLocalizationTargetsDetailed(
  entries: ArchiveEntry[],
  maxFiles = 500,
  profile: ExtractionProfile = 'localization_and_fonts',
  options?: ArchiveTargetSelectionOptions,
): ArchiveTargetSelectionResult {
  const ufontBases = new Set<string>();
  const matchedUassetBases = new Set<string>();

  if (profile !== 'localization_only') {
    for (const entry of entries) {
      const normalized = normalizeVirtualArchivePath(entry.path, options?.mountPoint).toLowerCase();
      const ext = entry.extension.toLowerCase();
      if (ext === '.ufont') {
        ufontBases.add(normalized.slice(0, -6));
      } else if (ext === '.uasset') {
        const base = normalized.slice(0, -7);
        const matchesLocOrFont = LOCALIZATION_ASSET_NAME_RE.test(normalized);
        const matchesAdvancedFolder =
          profile === 'full_advanced' &&
          ADVANCED_UI_FOLDER_RE.test(normalized) &&
          !isHeavyNonTextAsset(normalized);
        if (matchesLocOrFont || matchesAdvancedFolder) {
          matchedUassetBases.add(base);
        }
      }
    }
  }

  // Group .uasset/.uexp pairs atomically by normalized base path so limits never split a package pair
  const groups = new Map<string, { score: number; paths: string[] }>();
  for (const entry of entries) {
    const rawClean = entry.path.replace(/\\/g, '/');
    const normalized = normalizeVirtualArchivePath(rawClean, options?.mountPoint).toLowerCase();
    const ext = entry.extension.toLowerCase();
    const cls = classifyArchiveEntryForExtraction(entry, profile, ufontBases, matchedUassetBases, options);
    if (!cls.include) continue;

    const groupKey =
      ext === '.uasset' || ext === '.uexp'
        ? `pkg::${normalized.slice(0, normalized.length - ext.length)}`
        : `file::${normalized}`;
    const existing = groups.get(groupKey);
    if (existing) {
      if (cls.score > existing.score) existing.score = cls.score;
      existing.paths.push(rawClean);
    } else {
      groups.set(groupKey, { score: cls.score, paths: [rawClean] });
    }
  }

  const sortedGroups = Array.from(groups.values()).sort(
    (a, b) => b.score - a.score || a.paths[0].localeCompare(b.paths[0]),
  );

  const selected: string[] = [];
  const skipped: string[] = [];
  let totalMatched = 0;
  const limit = maxFiles > 0 ? maxFiles : Number.POSITIVE_INFINITY;

  for (const group of sortedGroups) {
    // Keep .uasset before .uexp inside each atomic package group
    group.paths.sort((a, b) => a.localeCompare(b));
    totalMatched += group.paths.length;
    if (selected.length + group.paths.length <= limit) {
      appendAll(selected, group.paths);
    } else {
      appendAll(skipped, group.paths);
    }
  }

  return { selected, skipped, totalMatched };
}

/**
 * Backwards-compatible wrapper returning selected archive targets.
 */
export function selectArchiveLocalizationTargets(
  entries: ArchiveEntry[],
  maxFiles = 300,
  profile: ExtractionProfile = 'localization_and_fonts',
  options?: ArchiveTargetSelectionOptions,
): string[] {
  return selectArchiveLocalizationTargetsDetailed(entries, maxFiles, profile, options).selected;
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
  resourcesPath?: string;
  workspaceRoot: string;
  aesKey?: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  profile?: ExtractionProfile;
  spawnEnv?: NodeJS.ProcessEnv;
  oodleState?: OodleConfigState;
  onProgress?: (event: ScanProgressEvent) => void;
  extractStringsOverride?: typeof extractStringsWithUeHelper;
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
  let tInventoryEnd = startMs;
  let tTargetedLocEnd = startMs;
  let tCoverageEvalEnd = startMs;
  let tAdaptiveEscalationEnd = startMs;
  let tFontsEnd = startMs;

  const warnings: string[] = [];
  const profile: ExtractionProfile = params.profile ?? 'localization_and_fonts';
  const hasExplicitSourceLang = Boolean(params.sourceLanguage && params.sourceLanguage.trim() && params.sourceLanguage !== 'unknown');
  const sourceLang = hasExplicitSourceLang ? params.sourceLanguage!.trim() : 'en';
  const targetLang = params.targetLanguage ?? 'ka';
  const ueFingerprint = fingerprintGameDirectory(safeGameDir);
  const isVerifiedUe =
    ueFingerprint.compatibilityState === 'verified_ue4' ||
    ueFingerprint.compatibilityState === 'verified_ue5';
  if (!isVerifiedUe) {
    const unityDet = detectUnityDirectory(safeGameDir);
    if (unityDet.engine === 'Unity' && unityDet.confidenceScore >= 40) {
      const unityAdapter = new UnityEngineAdapter();
      const unityTooling = resolveUnityHelperTooling({
        toolsDir: params.toolsDir,
        resourcesPath: params.resourcesPath,
        gameDir: safeGameDir,
      });
      const unityResult = await unityAdapter.extract({
        projectId: params.projectId,
        gameDir: safeGameDir,
        targetLanguage: targetLang,
        onProgress: params.onProgress,
        unityToolSearchDirs: unityTooling.searchDirs,
        classDataPath: unityTooling.classDataPath ?? undefined,
      });
      const steamAppIdUnity = detectSteamAppIdFromGameDir(safeGameDir);
      const elapsedSeconds = Math.max(1, Math.round((Date.now() - startMs) / 1000));
      const detectedCultures = Array.from(
        new Set(unityResult.entries.map((e) => e.sourceCulture || e.sourceLang).filter(Boolean)),
      );
      const summary: AutoExtractionSummary = {
        gameName: unityDet.gameName,
        engine: 'Unity',
        steamAppId: steamAppIdUnity,
        profile,
        totalArchivesScanned: unityResult.assets.filter((a) => a.category === 'archive').length,
        extractedLocalizationFiles: unityResult.resourceReports.filter((r) => r.includedInMainTable).length,
        extractedFontFiles: unityResult.fonts.length,
        extractedAudioFiles: unityResult.audioAssets.length,
        extractedTextStrings: unityResult.entries.length,
        recordCount: unityResult.entries.length,
        uniqueTextCount: new Set(unityResult.entries.map((e) => e.sourceText)).size,
        unstructuredCandidateStrings: 0,
        ueHelperUsed: false,
        selectedPrimaryCulture: detectedCultures[0] ?? 'en',
        cultureStatus: detectedCultures.length > 0 ? 'detected' : 'unknown',
        detectedCultures,
        advancedCandidatesCount: 0,
        extractionOutcome: unityResult.entries.length > 0 ? 'game_text_extracted' : 'no_localization_found',
        counts: {
          archivesInspected: unityResult.assets.filter((a) => a.category === 'archive').length,
          locresDiscovered: unityResult.resourceReports.filter((r) => r.resourceType === 'UNITY_LOCALIZATION_TABLE').length,
          locresParsed: unityResult.resourceReports.filter((r) => r.resourceType === 'UNITY_LOCALIZATION_TABLE' && r.status === 'parsed').length,
          rawCandidates: unityResult.entries.length,
          locresEntriesParsed: unityResult.entries.length,
          validUniqueEntries: unityResult.entries.length,
          duplicateEntries: 0,
          invalidRecords: 0,
          unsupportedResources: unityResult.assets.filter((a) => !a.supported).length,
          fontsDiscovered: unityResult.fonts.length,
          audioDiscovered: unityResult.audioAssets.length,
          elapsedSeconds,
        },
        resources: unityResult.resourceReports,
        warnings: [
          ...unityResult.warnings,
          ...unityResult.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message),
        ],
        adapterId: unityAdapter.id,
        engineCapabilities: unityDet.capabilities,
        unityProfile: unityResult.profile,
        unityDiagnostics: unityResult.diagnostics,
      };
      return {
        projectPatch: {
          ...unityResult.projectPatch,
          steamAppId: steamAppIdUnity,
        },
        assets: unityResult.assets,
        entries: unityResult.entries,
        fonts: unityResult.fonts,
        audioAssets: unityResult.audioAssets,
        subtitles: unityResult.subtitles,
        summary,
      };
    }
  }

  const adapter = new UnrealEngineAdapter();
  const runExtractStrings = params.extractStringsOverride ?? extractStringsWithUeHelper;

  const inspected = inspectGameDirectory(safeGameDir);
  const steamAppId = detectSteamAppIdFromGameDir(safeGameDir);
  const { assets, report } = await adapter.scan(params.projectId, safeGameDir, params.onProgress, params.toolsDir);

  const resourceReports: ExtractionResourceReport[] = [];
  const allEntriesRaw: TranslationEntry[] = [];
  const fonts: GameFontAsset[] = [];
  const subtitles: SubtitleCue[] = [];
  const audioAssets: AudioAsset[] = [];
  const advancedCandidates: TranslationEntry[] = [];

  // Avoidance & funnel tracking accumulators
  let cachedResourcesReused = 0;
  let duplicateOperationsAvoided = 0;
  let pass2SkippedPass1Uassets = 0;
  let fontScanSkippedOrCached = 0;
  let escalatedResources = 0;
  let totalListedArchiveEntries = 0;
  let totalTargetedLocPaths = 0;
  let totalExtractedLocFiles = 0;

  // Track parsed localization resource hashes by normalized path + sha256 to avoid duplicate parsing
  const parsedLocContentCache = new Set<string>();
  const GEORGIAN_CHAR_RE = /[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/;
  const detectedModsList: PreexistingTranslationModInfo[] = [];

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
  tInventoryEnd = Date.now();
  const tTargetedLocStart = tInventoryEnd;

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

  for (const r of looseExtract.resourceReports) {
    if ((r.resourceType === 'LOCALIZATION_RESOURCE' || r.resourceType === 'TEXT_RESOURCE') && r.status === 'parsed' && r.sha256) {
      const norm = normalizeVirtualArchivePath(r.internalPath).toLowerCase();
      parsedLocContentCache.add(`${norm}::${r.sha256}`);
      const matchingEntries = looseExtract.entries.filter(
        (e) => normalizeVirtualArchivePath(e.filePath).toLowerCase() === norm,
      );
      const hasGeorgianInNonKaFolder =
        targetLang.toLowerCase().split('-')[0] === 'ka' &&
        !isSameCultureFamily(r.detectedLanguage, 'ka') &&
        matchingEntries.some((e) => GEORGIAN_CHAR_RE.test(e.sourceText));
      if (hasGeorgianInNonKaFolder || r.isModResource) {
        detectedModsList.push({
          path: r.internalPath,
          kind: 'loose',
          cultures: [r.detectedLanguage || 'unknown'],
          entryCount: matchingEntries.length,
          detectedScripts: hasGeorgianInNonKaFolder ? ['georgian'] : [],
        });
      }
    }
  }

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
  let examinedAssetsCount = 0;
  let ftextEntriesCount = 0;
  let normalExportFtextEntriesCount = 0;
  let fstringEntriesCount = 0;
  let adaptiveEscalationTriggered = false;

  // Blueprint / .uexp extraction diagnostic accumulators
  let bpPackagesDiscovered = 0;
  let bpUassetFilesFound = 0;
  let bpUexpFilesFound = 0;
  let bpPackagesParsed = 0;
  let bpExportsInspected = 0;
  let bpFtextValuesDiscovered = 0;
  let bpKismetTextConstantsFound = 0;
  const bpFailedPackages: BlueprintFailedPackage[] = [];
  const bpFailedPathSet = new Set<string>();
  const bpDiscoveredPackageBases = new Set<string>();
  const bpDiscoveredUexpBases = new Set<string>();

  const recordUeHelperDiagnostics = (
    ueRes: Awaited<ReturnType<typeof extractStringsWithUeHelper>>,
    archiveLabel: string,
    reportPrefix: string,
  ) => {
    if (typeof ueRes.exportsInspected === 'number') bpExportsInspected += ueRes.exportsInspected;
    if (typeof ueRes.ftextValuesDiscovered === 'number') bpFtextValuesDiscovered += ueRes.ftextValuesDiscovered;
    if (typeof ueRes.kismetTextConstantsFound === 'number') bpKismetTextConstantsFound += ueRes.kismetTextConstantsFound;
    if (typeof ueRes.blueprintPackagesDiscovered === 'number') bpPackagesDiscovered = Math.max(bpPackagesDiscovered, ueRes.blueprintPackagesDiscovered);
    if (typeof ueRes.blueprintPackagesParsed === 'number') bpPackagesParsed += ueRes.blueprintPackagesParsed;
    if (typeof ueRes.uexpFilesFound === 'number') bpUexpFilesFound = Math.max(bpUexpFilesFound, ueRes.uexpFilesFound);

    if (Array.isArray(ueRes.warnings) && ueRes.warnings.length > 0) {
      for (const w of ueRes.warnings) {
        if (w && w.trim()) warnings.push(`${archiveLabel} (QartuUeHelper): ${w.trim()}`);
      }
    }
    if (Array.isArray(ueRes.failedPackages)) {
      for (const fp of ueRes.failedPackages) {
        if (!fp?.path) continue;
        const cleanFp = fp.path.replace(/\\/g, '/');
        const key = `${archiveLabel}::${cleanFp}`.toLowerCase();
        if (bpFailedPathSet.has(key)) continue;
        bpFailedPathSet.add(key);
        bpFailedPackages.push({ path: cleanFp, reason: fp.reason || 'Failed to parse package' });
        resourceReports.push({
          id: `${reportPrefix}_err_${resourceReports.length}`,
          archivePath: archiveLabel,
          internalPath: cleanFp,
          detectedLanguage: 'unknown',
          isEngineResource: cleanFp.toLowerCase().startsWith('engine/'),
          resourceType: 'UNREAL_ASSET',
          extractionCategory: 'unreal_asset_text',
          parserUsed: 'QartuUeHelper',
          rawEntriesFound: 0,
          validEntriesCount: 0,
          duplicateCount: 0,
          invalidCount: 0,
          status: 'error',
          includedInMainTable: false,
          warnings: [],
          errors: [fp.reason || 'Failed to parse package'],
        });
      }
    }
  };

  const ingestUeHelperEntries = (
    ueEntries: UeHelperStringEntry[],
    archiveLabel: string,
    mountPoint: string | undefined,
    reportPrefix: string,
  ) => {
    rawCandidatesCount += ueEntries.length;
    const assetCounts = new Map<string, { assetClass: string; count: number; ftextCount: number; fstringCount: number; ownership: ReturnType<typeof classifyAssetOwnership> }>();

    for (const ue of ueEntries) {
      const cleanUassetPath = ue.filePath.replace(/\\/g, '/').replace(/^\/+/, '');
      const ownershipInfo = classifyAssetOwnership({
        internalPath: cleanUassetPath,
        mountPoint,
        archiveOrigin: archiveLabel,
        namespace: ue.namespace,
        packageClass: ue.exportClass ?? ue.assetClass,
      });
      const isStringTable = ue.assetClass === 'StringTable';
      const isDataTable = ue.assetClass === 'DataTable';
      const isStructuredTable = isStringTable || isDataTable;
      const effectiveSourceKind: TranslationEntry['sourceKind'] = ue.sourceKind
        ? ue.sourceKind
        : isStringTable
          ? 'string_table'
          : isDataTable
            ? 'data_table'
            : 'ftext';
      const isVerifiedFtext = !isStructuredTable && effectiveSourceKind === 'ftext';
      const isSpeculativeFstring = !isStructuredTable && effectiveSourceKind === 'fstring';
      const isGameOrAllowedPlugin = !ownershipInfo.isEngineFamily;

      if (effectiveSourceKind === 'ftext') ftextEntriesCount += 1;
      if (isVerifiedFtext && isGameOrAllowedPlugin) normalExportFtextEntriesCount += 1;
      if (effectiveSourceKind === 'fstring') fstringEntriesCount += 1;

      const isDialogue = /(voice|audio.?line|dialog|subtit|caption|convo|dt_audio|story|narrative|note|diary)/i.test(
        `${cleanUassetPath} ${ue.key} ${ue.namespace}`,
      );
      const shouldPromoteToPrimary = (isStructuredTable || isVerifiedFtext) && isGameOrAllowedPlugin;

      const mappedEntry: TranslationEntry = {
        id: `${params.projectId}_${shouldPromoteToPrimary ? 'ue' : 'adv'}_${allEntriesRaw.length + advancedCandidates.length + 1}`,
        projectId: params.projectId,
        sourceKey: ue.key,
        namespace: ue.namespace || ue.assetClass,
        sourceText: ue.sourceText,
        translatedText: '',
        sourceLang: hasExplicitSourceLang ? sourceLang : 'en',
        sourceCulture: hasExplicitSourceLang ? sourceLang : 'unknown',
        targetLang,
        filePath: cleanUassetPath,
        assetType: isStringTable ? 'string_table' : isDataTable ? 'data_table' : 'uasset',
        category: isDialogue ? 'dialogue' : 'ui',
        contextNote: `[${ue.exportClass ?? ue.assetClass}${ue.historyType ? ` / ${ue.historyType}` : ''}] Extracted via QartuUeHelper.`,
        status: 'untranslated',
        translationSource: 'none',
        aiGenerated: false,
        bookmarked: false,
        tags: shouldPromoteToPrimary
          ? isStructuredTable
            ? [ue.assetClass.toLowerCase(), isDialogue ? 'subtitle_datatable' : 'datatable']
            : ['ftext_normal_export', ue.assetClass.toLowerCase()]
          : ['advanced_candidate', ue.assetClass.toLowerCase(), ...(isSpeculativeFstring ? ['fstring'] : [])],
        notes: '',
        validationWarnings: [],
        lastModified: new Date().toISOString(),
        parserUsed: 'QartuUeHelper',
        archivePath: archiveLabel,
        sourceKind: effectiveSourceKind,
        historyType: ue.historyType,
        exportClass: ue.exportClass,
        objectPath: ue.objectPath,
        owningPackage: ue.owningPackage ?? cleanUassetPath,
        ownership: ownershipInfo.ownership,
        isModResource: /~mods|[\\/].*_p\.pak$/i.test(archiveLabel),
      };

      const prev = assetCounts.get(cleanUassetPath);
      assetCounts.set(cleanUassetPath, {
        assetClass: ue.assetClass,
        count: (prev?.count ?? 0) + 1,
        ftextCount: (prev?.ftextCount ?? 0) + (effectiveSourceKind === 'ftext' ? 1 : 0),
        fstringCount: (prev?.fstringCount ?? 0) + (effectiveSourceKind === 'fstring' ? 1 : 0),
        ownership: ownershipInfo,
      });

      if (shouldPromoteToPrimary) {
        allEntriesRaw.push(mappedEntry);
      } else {
        advancedCandidates.push(mappedEntry);
      }
    }

    for (const [assetPath, info] of assetCounts.entries()) {
      const hasPromotedEntries = !info.ownership.isEngineFamily && (info.assetClass === 'StringTable' || info.assetClass === 'DataTable' || info.ftextCount > 0);
      resourceReports.push({
        id: `${reportPrefix}_${resourceReports.length}`,
        archivePath: archiveLabel,
        internalPath: assetPath,
        detectedLanguage: hasExplicitSourceLang ? sourceLang : 'unknown',
        isEngineResource: info.ownership.isEngineFamily,
        isModResource: /~mods|[\\/].*_p\.pak$/i.test(archiveLabel),
        ownership: info.ownership.ownership,
        ownershipReason: info.ownership.reason,
        pluginName: info.ownership.pluginName,
        resourceType: 'UNREAL_ASSET',
        extractionCategory:
          info.assetClass === 'StringTable' || info.assetClass === 'DataTable'
            ? 'structured_text'
            : 'unreal_asset_text',
        parserUsed: 'QartuUeHelper',
        rawEntriesFound: info.count,
        validEntriesCount: hasPromotedEntries ? info.count - info.fstringCount : 0,
        duplicateCount: 0,
        invalidCount: 0,
        excludedCount: info.ownership.isEngineFamily ? info.count : info.fstringCount,
        exclusionReason: info.ownership.isEngineFamily
          ? info.ownership.ownership === 'engine_plugin'
            ? 'engine_plugin_resource'
            : 'engine_builtin_resource'
          : undefined,
        status: 'parsed',
        includedInMainTable: hasPromotedEntries,
        warnings: [],
        errors: [],
      });
    }
  };

  // 1b. Also inspect loose game-owned .uasset/.uexp files on disk (pass explicit file list so helper never walks all directories blindly)
  if (profile !== 'localization_only') {
    const looseUassetRels = assets
      .filter((a) => {
        if (a.isEngineBuiltIn || a.format.toLowerCase() !== '.uasset') return false;
        const lower = normalizeVirtualArchivePath(a.relativePath).toLowerCase();
        if (lower.startsWith('engine/')) return false;
        return !isHeavyNonTextAsset(lower);
      })
      .map((a) => a.relativePath);
    for (const rel of looseUassetRels) {
      const normLower = normalizeVirtualArchivePath(rel).toLowerCase();
      const base = normLower.slice(0, -7);
      bpDiscoveredPackageBases.add(base);
      const absUexp = path.join(safeGameDir, rel.replace(/\.uasset$/i, '.uexp'));
      if (fs.existsSync(absUexp)) bpDiscoveredUexpBases.add(base);
    }
    if (looseUassetRels.length > 0) {
      const looseUeJson = path.join(projectExtractRoot, '_qartu_loose_uasset_strings.json');
      const looseListJson = path.join(projectExtractRoot, '_qartu_loose_uasset_filelist.json');
      fs.writeFileSync(looseListJson, JSON.stringify(looseUassetRels), 'utf-8');
      const looseUeRes = await runExtractStrings({
        toolsDir: params.toolsDir,
        inputPath: safeGameDir,
        outputJsonPath: looseUeJson,
        includeNormalExports: true,
        fileListPath: looseListJson,
      });
      if (looseUeRes.ok) {
        ueHelperUsed = true;
        examinedAssetsCount += looseUeRes.examinedAssets ?? looseUeRes.parsedAssets ?? looseUassetRels.length;
        recordUeHelperDiagnostics(looseUeRes, 'Loose File', 'res_loose_ue');
        if (looseUeRes.entries.length > 0) {
          ingestUeHelperEntries(looseUeRes.entries, 'Loose File', undefined, 'res_loose_ue');
        }
      } else if (looseUeRes.error) {
        warnings.push(`Loose .uasset extraction failed: ${looseUeRes.error}`);
      }
    }
  }

  // 2. Selective archive inspection & extraction — base game archives FIRST, ~mods/*_P.pak separated & evaluated cleanly
  const seenArchiveAbs = new Set<string>();
  const archiveAssets = assets
    .filter((a) => a.category === 'archive' && !a.isEngineBuiltIn)
    .filter((a) => {
      const resolved = path.resolve(safeGameDir, a.relativePath).toLowerCase();
      if (seenArchiveAbs.has(resolved)) {
        duplicateOperationsAvoided += 1;
        return false;
      }
      seenArchiveAbs.add(resolved);
      return true;
    })
    .sort((a, b) => {
      const aMod = /~mods/i.test(a.relativePath) ? 1 : 0;
      const bMod = /~mods/i.test(b.relativePath) ? 1 : 0;
      return aMod - bMod || a.sizeBytes - b.sizeBytes;
    });

  let archivesInspectedCount = 0;
  let skippedByCapCount = 0;
  const allSkippedTargets: string[] = [];
  const cueFallbackRanForDirs = new Set<string>();
  const containerInspections: UeContainerInspection[] = [];
  const archiveListings: Array<{
    index: number;
    arch: DiscoveredAsset;
    absArch: string;
    archOutDir: string;
    isModArchive: boolean;
    mountPoint?: string;
    entries: ArchiveEntry[];
    extractedPaths: Set<string>;
    pass1UassetRels: Set<string>;
  }> = [];

  for (let i = 0; i < archiveAssets.length; i += 1) {
    const arch = archiveAssets[i];
    archivesInspectedCount += 1;
    const isModArchive = /~mods/i.test(arch.relativePath);
    const absArch = assertPathInside(safeGameDir, path.join(safeGameDir, arch.relativePath));
    const footerInfo = arch.format === '.pak' ? inspectPakFooter(absArch) : null;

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
    totalListedArchiveEntries += listRes.entries.length;

    const hasSiblingIoStore =
      arch.format === '.utoc' ||
      arch.format === '.ucas' ||
      fs.existsSync(absArch.replace(/\.(pak|utoc|ucas)$/i, '.utoc')) ||
      fs.existsSync(absArch.replace(/\.(pak|utoc|ucas)$/i, '.ucas'));
    containerInspections.push({
      relativePath: arch.relativePath,
      format: arch.format === '.pak' ? 'pak' : 'iostore',
      pakVersion: listRes.info.pakVersion ?? footerInfo?.version,
      encrypted: Boolean(listRes.info.encrypted || footerInfo?.hasEncryptionFlag || listRes.info.requiresAesKey),
      encryptionKeyGuid: footerInfo?.encryptionKeyGuid,
      compressionMethods:
        footerInfo?.compressionMethods ??
        (listRes.info.compression ? [listRes.info.compression] : undefined),
      mountPoint: listRes.info.mountPoint,
      companionUtocUcas: hasSiblingIoStore,
      entryCount: listRes.entries.length > 0 ? listRes.entries.length : listRes.info.entryCount,
    });

    if (listRes.info.warnings.length > 0 && listRes.entries.length === 0) {
      warnings.push(`${arch.relativePath}: ${listRes.info.diagnosticReason ?? listRes.info.warnings[0]}`);
      resourceReports.push({
        id: `res_arch_${i}`,
        archivePath: arch.relativePath,
        internalPath: '/',
        detectedLanguage: 'unknown',
        isEngineResource: false,
        isModResource: isModArchive,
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

    // Track Blueprint/.uasset/.uexp package inventory across the complete virtual archive tree
    for (const entry of listRes.entries) {
      const ext = entry.extension.toLowerCase();
      if (ext !== '.uasset' && ext !== '.uexp') continue;
      const normLower = normalizeVirtualArchivePath(entry.path, listRes.info.mountPoint).toLowerCase();
      if (normLower.startsWith('engine/')) continue;
      const base = normLower.slice(0, normLower.length - ext.length);
      if (ext === '.uasset') bpDiscoveredPackageBases.add(base);
      else bpDiscoveredUexpBases.add(base);
    }

    const primaryCap = 4000;
    const targetSelection = selectArchiveLocalizationTargetsDetailed(listRes.entries, primaryCap, profile, {
      mountPoint: listRes.info.mountPoint,
    });
    const targets = targetSelection.selected;
    totalTargetedLocPaths += targets.length;
    if (targetSelection.skipped.length > 0) {
      skippedByCapCount += targetSelection.skipped.length;
      appendAll(allSkippedTargets, targetSelection.skipped.map((p) => `${arch.relativePath}::${p}`));
      warnings.push(
        `${arch.relativePath}: ${targetSelection.skipped.length} matched resource(s) exceeded the batch extraction cap (${primaryCap}) and were explicitly marked as skipped — inspect Extraction Report to review.`,
      );
      for (const skippedPath of targetSelection.skipped) {
        const skipOwnership = classifyAssetOwnership({
          internalPath: skippedPath,
          mountPoint: listRes.info.mountPoint,
          archiveOrigin: arch.relativePath,
        });
        resourceReports.push({
          id: `res_skip_${i}_${resourceReports.length}`,
          archivePath: arch.relativePath,
          internalPath: skippedPath,
          detectedLanguage: 'unknown',
          isEngineResource: skipOwnership.isEngineFamily,
          isModResource: isModArchive,
          ownership: skipOwnership.ownership,
          ownershipReason: skipOwnership.reason,
          pluginName: skipOwnership.pluginName,
          resourceType: 'OTHER',
          parserUsed: 'none',
          rawEntriesFound: 0,
          validEntriesCount: 0,
          duplicateCount: 0,
          invalidCount: 0,
          exclusionReason: 'exceeded_batch_extraction_cap',
          status: 'skipped',
          includedInMainTable: false,
          warnings: [`Skipped because archive exceeded the ${primaryCap}-file selective extraction cap.`],
          errors: [],
        });
      }
    }

    const archOutDir = path.join(projectExtractRoot, `arch_${i}_${path.basename(arch.relativePath, arch.format)}`);
    const listingObj = {
      index: i,
      arch,
      absArch,
      archOutDir,
      isModArchive,
      mountPoint: listRes.info.mountPoint,
      entries: listRes.entries,
      extractedPaths: new Set(targets.map((p) => p.replace(/\\/g, '/').toLowerCase())),
      pass1UassetRels: new Set<string>(),
    };
    archiveListings.push(listingObj);

    if (targets.length === 0) continue;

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
      const archDirKey = path.dirname(absArch).toLowerCase();
      if (!cueFallbackRanForDirs.has(archDirKey)) {
        cueFallbackRanForDirs.add(archDirKey);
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
    }

    if (!extractionOk || !fs.existsSync(archOutDir)) continue;

    const directExts = new Set(['.locres', '.locmeta', '.po', '.pot', '.manifest', '.csv', '.json', '.xml', '.ini', '.srt', '.vtt', '.ttf', '.otf']);
    const collectDirectExtracted = () =>
      collectFilesRecursively(archOutDir, directExts).filter((rel) => {
        const ext = path.extname(rel).toLowerCase();
        if (TEXT_SUBFOLDER_EXTENSIONS.has(ext)) return isGenuineLocalizationTextFile(rel);
        return true;
      });
    let extractedRels = collectDirectExtracted();

    // Guard against repak exiting 0 without matching any files (e.g. mount-point path discrepancy)
    if (isPak && targets.length > 0 && extractedRels.length === 0) {
      const archDirKey = path.dirname(absArch).toLowerCase();
      if (!cueFallbackRanForDirs.has(archDirKey)) {
        cueFallbackRanForDirs.add(archDirKey);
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
            extractedRels = collectDirectExtracted();
          }
        } catch {
          // Non-fatal; proceed with whatever exists on disk
        }
      }
    }

    totalExtractedLocFiles += extractedRels.length;
    if (extractedRels.length > 0) {
      // Deduplicate identical extracted localization resources (same normalized virtual path + SHA-256)
      const relsToParse: string[] = [];
      const precomputedSha256: Record<string, string> = {};
      for (const rel of extractedRels) {
        const ext = path.extname(rel).toLowerCase();
        if (ext === '.locres' || ext === '.locmeta' || ext === '.po' || ext === '.pot' || ext === '.manifest') {
          try {
            const absF = path.join(archOutDir, rel);
            const h = crypto.createHash('sha256').update(fs.readFileSync(absF)).digest('hex');
            const cleanRelKey = rel.replace(/\\/g, '/');
            precomputedSha256[cleanRelKey] = h;
            const norm = normalizeVirtualArchivePath(rel, listRes.info.mountPoint).toLowerCase();
            const cacheKey = `${norm}::${h}`;
            if (!isModArchive && parsedLocContentCache.has(cacheKey)) {
              cachedResourcesReused += 1;
              duplicateOperationsAvoided += 1;
              continue;
            }
            parsedLocContentCache.add(cacheKey);
          } catch {
            // Fall through to normal parse on read error
          }
        }
        relsToParse.push(rel);
      }

      if (relsToParse.length > 0) {
        const parsedArch = extractAssetsFromDisk(params.projectId, archOutDir, relsToParse, {
          archivePath: arch.relativePath,
          mountPoint: listRes.info.mountPoint,
          targetLanguage: targetLang,
          precomputedSha256,
        });
        for (const e of parsedArch.entries) {
          allEntriesRaw.push(isModArchive ? { ...e, isModResource: true } : e);
        }
        for (const f of parsedArch.fonts) {
          fonts.push({
            ...f,
            id: makeFontAssetId(params.projectId, f.internalPath),
          });
        }
        appendAll(subtitles, parsedArch.subtitles);
        appendAll(warnings, parsedArch.warnings);
        for (const r of parsedArch.resourceReports) {
          resourceReports.push(isModArchive ? { ...r, isModResource: true } : r);
        }

        // Record pre-existing mod or target-script-in-source-culture resources
        const archModScripts = new Set<string>();
        const archModCultures = new Set<string>();
        let archGeorgianCount = 0;
        for (const e of parsedArch.entries) {
          if (targetLang.toLowerCase().split('-')[0] === 'ka' && GEORGIAN_CHAR_RE.test(e.sourceText)) {
            archModScripts.add('georgian');
            archGeorgianCount += 1;
          }
          if (e.sourceCulture && e.sourceCulture !== 'unknown') archModCultures.add(e.sourceCulture);
        }
        if (isModArchive || (archGeorgianCount > 0 && !isSameCultureFamily(Array.from(archModCultures)[0] || '', 'ka'))) {
          detectedModsList.push({
            path: arch.relativePath,
            kind: 'pak',
            cultures: Array.from(archModCultures),
            entryCount: parsedArch.entries.length,
            detectedScripts: Array.from(archModScripts),
          });
        }
      }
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
    // Extract structured DataTable / StringTable, NormalExport FText, AND Blueprint FunctionExport EX_TextConst strings
    if (profile !== 'localization_only') {
      const extractedUassets = collectFilesRecursively(archOutDir, new Set(['.uasset']));
      const extractedUexps = collectFilesRecursively(archOutDir, new Set(['.uexp']));
      for (const urel of extractedUassets) {
        listingObj.pass1UassetRels.add(urel.replace(/\\/g, '/').toLowerCase());
      }
      bpUassetFilesFound += extractedUassets.length;
      bpUexpFilesFound += extractedUexps.length;
      if (extractedUassets.length > 0) {
        const ueJson = path.join(archOutDir, '_qartu_uasset_strings.json');
        const ueRes = await runExtractStrings({
          toolsDir: params.toolsDir,
          inputPath: archOutDir,
          outputJsonPath: ueJson,
          includeNormalExports: true,
        });
        if (ueRes.ok) {
          ueHelperUsed = true;
          examinedAssetsCount += ueRes.examinedAssets ?? ueRes.parsedAssets ?? extractedUassets.length;
          recordUeHelperDiagnostics(ueRes, arch.relativePath, `res_ue_${i}`);
          if (ueRes.entries.length > 0) {
            ingestUeHelperEntries(ueRes.entries, arch.relativePath, listRes.info.mountPoint, `res_ue_${i}`);
          }
        } else if (ueRes.error) {
          warnings.push(`${arch.relativePath} (QartuUeHelper): ${ueRes.error}`);
        }
      }
    }
  }
  tTargetedLocEnd = Date.now();
  const tCoverageEvalStart = tTargetedLocEnd;

  // 2a. Adaptive Pass 2: if no substantial BASE game-owned .locres (50+ entries) was found, automatically expand
  // to ALL non-heavy game-owned .uasset/.uexp files (never skip just because Pass 1 found 3 stray strings!)
  const gameLocresEntryCount = allEntriesRaw.filter(
    (e) =>
      e.assetType === 'locres' &&
      !e.isModResource &&
      !isEngineOwnedOwnership(e.ownership) &&
      !e.filePath.toLowerCase().startsWith('engine/'),
  ).length;
  tCoverageEvalEnd = Date.now();
  const tAdaptiveEscalationStart = tCoverageEvalEnd;
  const shouldRunAdaptivePass2 = profile !== 'localization_only' && gameLocresEntryCount < 50 && archiveListings.length > 0;
  if (shouldRunAdaptivePass2) {
    const adaptiveCap = 1200;
    for (const listing of archiveListings) {
      const expanded = selectArchiveLocalizationTargetsDetailed(listing.entries, adaptiveCap, profile, {
        includeGameAssets: true,
        mountPoint: listing.mountPoint,
      });
      const additionalTargets = expanded.selected.filter(
        (p) => !listing.extractedPaths.has(p.replace(/\\/g, '/').toLowerCase()),
      );
      if (additionalTargets.length === 0) continue;

      adaptiveEscalationTriggered = true;
      escalatedResources += additionalTargets.length;
      const isPak = listing.arch.format === '.pak';
      let extraOk = false;
      if (isPak) {
        try {
          const extRes = await extractArchive({
            archivePath: listing.absArch,
            outputDir: listing.archOutDir,
            toolsDir: params.toolsDir,
            selectedPaths: additionalTargets,
            aesKey: params.aesKey,
            jobId: `auto_ext_p2_${params.projectId}_${listing.index}`,
            spawnEnv: params.spawnEnv,
          });
          extraOk = extRes.ok;
          if (!extRes.ok && extRes.error) {
            warnings.push(`${listing.arch.relativePath} (adaptive FText scan): ${extRes.error}`);
          }
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          warnings.push(`${listing.arch.relativePath} (adaptive FText scan) failed: ${msg}`);
        }
      }

      if (!extraOk) {
        const archDirKey = path.dirname(listing.absArch).toLowerCase();
        if (!cueFallbackRanForDirs.has(`${archDirKey}::p2`)) {
          cueFallbackRanForDirs.add(`${archDirKey}::p2`);
          try {
            const cueRes = await runUeHelper({
              toolsDir: params.toolsDir,
              mode: 'extract-pak-loc',
              inputPath: path.dirname(listing.absArch),
              outputPath: listing.archOutDir,
              aesKey: params.aesKey,
            });
            if (cueRes.ok) {
              ueHelperUsed = true;
              extraOk = true;
            }
          } catch {
            // Non-fatal
          }
        }
      }

      if (extraOk && fs.existsSync(listing.archOutDir)) {
        const allArchUassets = collectFilesRecursively(listing.archOutDir, new Set(['.uasset']));
        const allArchUexps = collectFilesRecursively(listing.archOutDir, new Set(['.uexp']));
        bpUassetFilesFound = Math.max(bpUassetFilesFound, allArchUassets.length);
        bpUexpFilesFound = Math.max(bpUexpFilesFound, allArchUexps.length);

        // Incremental Pass 2: ONLY parse .uasset files newly unpacked in Pass 2 — NEVER re-parse Pass 1 .uasset files!
        const newPass2Uassets = allArchUassets.filter(
          (urel) => !listing.pass1UassetRels.has(urel.replace(/\\/g, '/').toLowerCase()),
        );
        const skippedPass1Here = allArchUassets.length - newPass2Uassets.length;
        pass2SkippedPass1Uassets += skippedPass1Here;
        duplicateOperationsAvoided += skippedPass1Here;

        if (newPass2Uassets.length > 0) {
          const pass2ListJson = path.join(listing.archOutDir, '_qartu_uasset_pass2_filelist.json');
          fs.writeFileSync(pass2ListJson, JSON.stringify(newPass2Uassets), 'utf-8');
          const extraUeJson = path.join(listing.archOutDir, '_qartu_uasset_strings_pass2.json');
          const extraUeRes = await runExtractStrings({
            toolsDir: params.toolsDir,
            inputPath: listing.archOutDir,
            outputJsonPath: extraUeJson,
            includeNormalExports: true,
            fileListPath: pass2ListJson,
          });
          if (extraUeRes.ok) {
            ueHelperUsed = true;
            examinedAssetsCount += extraUeRes.examinedAssets ?? extraUeRes.parsedAssets ?? newPass2Uassets.length;
            recordUeHelperDiagnostics(extraUeRes, listing.arch.relativePath, `res_ue_p2_${listing.index}`);
            if (extraUeRes.entries.length > 0) {
              ingestUeHelperEntries(
                extraUeRes.entries,
                listing.arch.relativePath,
                listing.mountPoint,
                `res_ue_p2_${listing.index}`,
              );
            }
          } else if (extraUeRes.error) {
            warnings.push(`${listing.arch.relativePath} (adaptive QartuUeHelper): ${extraUeRes.error}`);
          }
        }
      }
      if (expanded.skipped.length > 0) {
        skippedByCapCount += expanded.skipped.length;
        warnings.push(
          `${listing.arch.relativePath}: adaptive game-asset scan reached cap (${adaptiveCap}); ${expanded.skipped.length} lower-priority asset(s) were skipped.`,
        );
      }
    }
    if (adaptiveEscalationTriggered) {
      warnings.push(
        gameLocresEntryCount === 0
          ? 'No game-owned .locres entries were found in Pass 1; automatically escalated to scan game-owned Blueprint/Widget/Data/Story .uasset/.uexp packages for FText and EX_TextConst strings.'
          : `Only ${gameLocresEntryCount} game-owned .locres entries were found; automatically escalated to scan remaining game-owned Blueprint/Widget/Data/Story .uasset/.uexp packages.`,
      );
    }
  }
  tAdaptiveEscalationEnd = Date.now();
  const tFontsStart = tAdaptiveEscalationEnd;

  // 2b. Discover game-specific UI & FontFace/CompositeFont .uasset fonts on initial import (cached & skipped when no archives exist)
  if (profile !== 'localization_only') {
    const fontScanCache = path.join(projectExtractRoot, '_font_scan_cache');
    fs.mkdirSync(fontScanCache, { recursive: true });
    const archiveFontScanJson = path.join(fontScanCache, 'archive-fonts.json');
    const archiveFontSigJson = path.join(fontScanCache, 'archive-fonts-sig.json');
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

    if (archiveAssets.length === 0) {
      // No .pak/.utoc containers on disk — skip CUE4Parse archive font mount completely!
      fontScanSkippedOrCached += 1;
      duplicateOperationsAvoided += 1;
    } else {
      // Check persistent mtime+size signature cache before spawning heavy CUE4Parse mount
      const archSignature = archiveAssets.map((a) => {
        try {
          const abs = path.join(safeGameDir, a.relativePath);
          const st = fs.statSync(abs);
          return `${a.relativePath}|${st.size}|${st.mtimeMs}`;
        } catch {
          return `${a.relativePath}|${a.sizeBytes}|0`;
        }
      }).join(';');

      let servedFromCache = false;
      if (fs.existsSync(archiveFontScanJson) && fs.existsSync(archiveFontSigJson)) {
        try {
          const sigObj = JSON.parse(fs.readFileSync(archiveFontSigJson, 'utf-8')) as { signature?: string };
          if (sigObj.signature === archSignature) {
            const parsed = JSON.parse(fs.readFileSync(archiveFontScanJson, 'utf-8')) as {
              fonts?: Array<Parameters<typeof inspectDiscoveredFontDtoToAsset>[0]['dto']>;
            };
            if (Array.isArray(parsed.fonts)) {
              registerDiscoveredFontDtos(parsed.fonts, 'CUE4Parse (cached)');
              servedFromCache = true;
              fontScanSkippedOrCached += 1;
              cachedResourcesReused += 1;
              duplicateOperationsAvoided += 1;
            }
          }
        } catch {
          // Cache invalid — regenerate below
        }
      }

      if (!servedFromCache) {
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
              fs.writeFileSync(archiveFontSigJson, JSON.stringify({ signature: archSignature }), 'utf-8');
            }
          } catch {
            // Non-fatal
          }
        } else if (collectFilesRecursively(projectExtractRoot, new Set(['.uasset', '.ufont', '.ttf', '.otf'])).length > 0) {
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
        } else {
          fontScanSkippedOrCached += 1;
          duplicateOperationsAvoided += 1;
        }
      }
    }
  }
  tFontsEnd = Date.now();
  const tLangFilterStart = tFontsEnd;

  // Separate pre-existing translated ~mods entries from base game entries so existing mods do not mask/corrupt base extraction
  const baseEntriesRaw = allEntriesRaw.filter((e) => !e.isModResource);
  const modEntriesRaw = allEntriesRaw.filter((e) => Boolean(e.isModResource));
  const effectiveEntriesRaw =
    baseEntriesRaw.length > 0
      ? baseEntriesRaw
      : modEntriesRaw;
  if (baseEntriesRaw.length > 0 && modEntriesRaw.length > 0) {
    warnings.push(
      `Isolated ${modEntriesRaw.length} entry/entries from pre-existing mod archive(s) (~mods/*_P.pak) so base game source strings (${baseEntriesRaw.length}) remain intact.`,
    );
  }

  let scanMode: ScanMode = 'original_game';
  if (baseEntriesRaw.length > 0 && modEntriesRaw.length > 0) {
    scanMode = 'mixed';
  } else if (baseEntriesRaw.length === 0 && modEntriesRaw.length > 0) {
    scanMode = 'preexisting_translation_pak';
  } else if (detectedModsList.some((m) => m.kind === 'pak')) {
    scanMode = 'preexisting_translation_pak';
  } else if (detectedModsList.some((m) => m.kind === 'loose')) {
    scanMode = 'preexisting_loose_translations';
  }

  // 3. Automatic Multi-Signal Language Detection & Strict Primary Table Filtering
  const langDetection = detectGameLanguages({
    resourceReports:
      baseEntriesRaw.length > 0
        ? resourceReports.filter((r) => !r.isModResource)
        : resourceReports,
    entries: effectiveEntriesRaw,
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

  const cultureStatus: 'detected' | 'manual' | 'unknown' = hasExplicitSourceLang
    ? 'manual'
    : detectedCultures.length > 0
      ? 'detected'
      : 'unknown';
  const preferredSource = hasExplicitSourceLang
    ? params.sourceLanguage!.trim()
    : langDetection.suggestedSourceLanguage ?? (detectedCultures[0] ?? 'unknown');
  const selectedPrimaryCulture =
    selectPrimaryLocresCulture(resourceReports, preferredSource === 'unknown' ? 'en' : preferredSource) ??
    preferredSource;

  const logger = getAppLogger();
  logger?.info('autoExtract:languages', `Detected ${detectedCultures.length} language(s); primary=${selectedPrimaryCulture} (${cultureStatus})`, {
    projectId: params.projectId,
    traceId: createTraceId('lang'),
    meta: {
      detectedCultures,
      suggestedSourceLanguage: langDetection.suggestedSourceLanguage,
      cultureStatus,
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

  const ownershipBreakdown = {
    gameAccepted: 0,
    engineExcluded: 0,
    enginePluginExcluded: 0,
    thirdPartyPluginAccepted: 0,
    thirdPartyPluginExcluded: 0,
    unknownCount: 0,
  };

  const filteredEntries: TranslationEntry[] = [];
  const globalSig = new Set<string>();
  const resourceFingerprints: ResourceFingerprint[] = [];
  const nowIso = new Date().toISOString();

  for (const r of resourceReports) {
    const isEngineOwned = r.isEngineResource || isEngineOwnedOwnership(r.ownership);
    const cultureMatches =
      selectedPrimaryCulture === 'unknown' ||
      r.detectedLanguage === 'unknown' ||
      isSameCultureFamily(r.detectedLanguage, selectedPrimaryCulture);
    const isPrimary = !isEngineOwned && cultureMatches;
    if (isPrimary && r.status === 'parsed' && r.validEntriesCount > 0 && r.resourceType !== 'FONT_RESOURCE') {
      r.includedInMainTable = true;
      extractedLocalizationFilesCount += 1;
    } else {
      r.includedInMainTable = false;
      if (r.status === 'parsed' && !cultureMatches && r.resourceType !== 'FONT_RESOURCE') {
        r.exclusionReason = `secondary_culture_${r.detectedLanguage}`;
      } else if (r.status === 'parsed' && isEngineOwned) {
        r.exclusionReason =
          r.ownership === 'engine_plugin' ? 'engine_plugin_resource' : 'engine_builtin_resource';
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

  const bpDropReasons: Record<string, number> = {};
  const bpRejectionReasons: Record<string, number> = {};
  let bpRejectedCount = 0;
  let bpDeduplicatedCount = 0;
  let bpValidGameStringsAccepted = 0;
  let secondaryCultureExcludedCount = 0;
  let nonTextExcludedCount = 0;
  const bumpBpRejection = (reason: string) => {
    bpRejectedCount += 1;
    bpRejectionReasons[reason] = (bpRejectionReasons[reason] ?? 0) + 1;
  };
  const bumpFunnelDrop = (reason: string) => {
    bpDropReasons[reason] = (bpDropReasons[reason] ?? 0) + 1;
  };

  for (const entry of effectiveEntriesRaw) {
    const isUePackageEntry = entry.parserUsed === 'QartuUeHelper' || entry.assetType === 'uasset';
    if (entry.assetType === 'locres') locresEntriesCount += 1;
    else if (entry.assetType === 'string_table') stringTableEntriesCount += 1;
    else if (entry.assetType === 'data_table') dataTableEntriesCount += 1;
    else if (entry.sourceKind !== 'ftext') otherStructuredEntriesCount += 1;

    const inclusion = shouldIncludeEntryInPrimaryQueue(entry, selectedPrimaryCulture, profile);
    if (!inclusion.include) {
      excludedEntriesCount += 1;
      bumpFunnelDrop(inclusion.reason ?? 'excluded');
      if (isUePackageEntry) bumpBpRejection(inclusion.reason ?? 'excluded');
      if (inclusion.reason === 'engine_plugin_resource') ownershipBreakdown.enginePluginExcluded += 1;
      else if (inclusion.reason === 'engine_builtin_resource') ownershipBreakdown.engineExcluded += 1;
      else if (inclusion.reason?.startsWith('secondary_culture_')) secondaryCultureExcludedCount += 1;
      else if (inclusion.reason === 'unverified_uasset_fstring' || inclusion.reason === 'raw_diagnostic_candidate') {
        nonTextExcludedCount += 1;
      } else if (entry.ownership === 'third_party_plugin' || entry.ownership === 'plugin') {
        ownershipBreakdown.thirdPartyPluginExcluded += 1;
      } else if (entry.ownership === 'unknown') {
        ownershipBreakdown.unknownCount += 1;
      }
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
      bumpFunnelDrop(`invalid:${check.reason ?? 'unknown'}`);
      if (isUePackageEntry) bumpBpRejection(`invalid:${check.reason ?? 'unknown'}`);
      continue;
    }

    const entryCulture = (entry.sourceCulture ?? 'unknown').toLowerCase();
    // Preserve identical source text under distinct keys!
    const sig = `${entryCulture}::${entry.namespace}::${entry.sourceKey}::${entry.sourceText}`;
    if (globalSig.has(sig)) {
      duplicateCount += 1;
      bumpFunnelDrop('duplicate_entry');
      if (isUePackageEntry) bpDeduplicatedCount += 1;
      continue;
    }
    globalSig.add(sig);
    filteredEntries.push(entry);

    if (isUePackageEntry && !isEngineOwnedOwnership(entry.ownership)) {
      bpValidGameStringsAccepted += 1;
    }

    if (entry.ownership === 'third_party_plugin' || entry.ownership === 'plugin') {
      ownershipBreakdown.thirdPartyPluginAccepted += 1;
    } else if (entry.ownership === 'unknown') {
      ownershipBreakdown.unknownCount += 1;
    } else {
      ownershipBreakdown.gameAccepted += 1;
    }
  }

  for (const cand of advancedCandidates) {
    if (cand.assetType === 'string_table') stringTableEntriesCount += 1;
    else if (cand.assetType === 'data_table') dataTableEntriesCount += 1;
    const reason =
      cand.ownership === 'engine_plugin'
        ? 'engine_plugin_resource'
        : cand.ownership === 'engine'
          ? 'engine_builtin_resource'
          : cand.sourceKind === 'fstring'
            ? 'unverified_uasset_fstring'
            : 'advanced_candidate_excluded';
    bumpFunnelDrop(reason);
    if (cand.parserUsed === 'QartuUeHelper' || cand.assetType === 'uasset') {
      bumpBpRejection(reason);
    }
    if (cand.ownership === 'engine_plugin') ownershipBreakdown.enginePluginExcluded += 1;
    else if (cand.ownership === 'engine') ownershipBreakdown.engineExcluded += 1;
    else if (cand.ownership === 'third_party_plugin' || cand.ownership === 'plugin') {
      ownershipBreakdown.thirdPartyPluginExcluded += 1;
    }
    if (cand.sourceKind === 'fstring' || cand.tags?.includes('unstructured_candidate')) {
      nonTextExcludedCount += 1;
    }
  }

  let bpDiscoveredCount = 0;
  for (const base of bpDiscoveredPackageBases) {
    if (isBlueprintPackagePath(`${base}.uasset`)) bpDiscoveredCount += 1;
  }
  const blueprintDiagnostics: BlueprintExtractionDiagnostics = {
    blueprintPackagesDiscovered: Math.max(bpPackagesDiscovered, bpDiscoveredCount),
    uassetFilesFound: Math.max(bpUassetFilesFound, bpDiscoveredPackageBases.size),
    uexpFilesFound: Math.max(bpUexpFilesFound, bpDiscoveredUexpBases.size),
    packagesParsed: bpPackagesParsed > 0 ? bpPackagesParsed : examinedAssetsCount,
    exportsInspected: bpExportsInspected,
    ftextValuesDiscovered: Math.max(bpFtextValuesDiscovered, ftextEntriesCount),
    kismetTextConstantsFound: bpKismetTextConstantsFound,
    validGameStringsAccepted: bpValidGameStringsAccepted,
    rejectedCount: bpRejectedCount,
    rejectionReasons: bpRejectionReasons,
    deduplicatedCount: bpDeduplicatedCount,
    failedPackages: bpFailedPackages,
    failedPaths: bpFailedPackages.map((fp) => fp.path),
  };

  const nowMs = Date.now();
  const elapsedSeconds = Math.round((nowMs - startMs) / 1000);
  const stageTimingsMs: ScanStageTimingsMs = {
    inventory: Math.max(0, tInventoryEnd - startMs),
    targetedLoc: Math.max(0, tTargetedLocEnd - tTargetedLocStart),
    coverageEval: Math.max(0, tCoverageEvalEnd - tCoverageEvalStart),
    adaptiveEscalation: Math.max(0, tAdaptiveEscalationEnd - tAdaptiveEscalationStart),
    fonts: Math.max(0, tFontsEnd - tFontsStart),
    languageAndFilter: Math.max(0, nowMs - tLangFilterStart),
    total: Math.max(0, nowMs - startMs),
  };

  const skippedByOwnership = ownershipBreakdown.engineExcluded + ownershipBreakdown.enginePluginExcluded;
  const avoidanceMetrics: ScanAvoidanceMetrics = {
    totalScannedResources: assets.length + totalListedArchiveEntries,
    totalParsedResources: resourceReports.filter((r) => r.status === 'parsed').length,
    cachedResourcesReused,
    duplicateOperationsAvoided,
    skippedByOwnership,
    escalatedResources,
    pass2SkippedPass1Uassets,
    fontScanSkippedOrCached,
  };

  const locmetaDiscoveredReports = resourceReports.filter(
    (r) => r.resourceType === 'LOCALIZATION_RESOURCE' && r.internalPath.toLowerCase().endsWith('.locmeta'),
  );
  const locresDiscoveredReports = resourceReports.filter(
    (r) => r.resourceType === 'LOCALIZATION_RESOURCE' && r.internalPath.toLowerCase().endsWith('.locres'),
  );
  const funnelDiagnostics: ScanFunnelDiagnostics = {
    discoveredContainers: archiveAssets.length,
    listedArchiveEntries: totalListedArchiveEntries,
    targetedLocPaths: totalTargetedLocPaths,
    extractedLocFiles: totalExtractedLocFiles + looseSupportedRels.length,
    locmetaFilesFound: locmetaDiscoveredReports.length,
    locmetaParsed: locmetaDiscoveredReports.filter((r) => r.status === 'parsed').length,
    locresFilesFound: locresDiscoveredReports.length,
    locresParsed: locresDiscoveredReports.filter((r) => r.status === 'parsed').length,
    uassetPackagesFound: blueprintDiagnostics.uassetFilesFound,
    uassetPackagesParsed: blueprintDiagnostics.packagesParsed,
    uassetExportsInspected: blueprintDiagnostics.exportsInspected,
    ftextCandidatesFound: blueprintDiagnostics.ftextValuesDiscovered,
    kismetTextConstFound: blueprintDiagnostics.kismetTextConstantsFound,
    rawExtractedEntries: effectiveEntriesRaw.length,
    entriesValidated: filteredEntries.length + duplicateCount,
    entriesDeduplicated: duplicateCount,
    finalPrimaryQueueEntries: filteredEntries.length,
    droppedReasons: bpDropReasons,
  };

  const counts: ExtractionScanCounts = {
    archivesInspected: archivesInspectedCount,
    locresDiscovered: resourceReports.filter((r) => r.resourceType === 'LOCALIZATION_RESOURCE').length,
    locresParsed: resourceReports.filter((r) => r.parserUsed === 'parseLocres' && r.status === 'parsed').length,
    locresEntries: locresEntriesCount,
    stringTableEntries: stringTableEntriesCount,
    dataTableEntries: dataTableEntriesCount,
    ftextEntries: ftextEntriesCount,
    normalExportFtextEntries: normalExportFtextEntriesCount,
    fstringEntries: fstringEntriesCount,
    otherStructuredEntries: otherStructuredEntriesCount,
    examinedAssetsCount,
    rawCandidates: rawCandidatesCount,
    rawDiagnosticCandidates: advancedCandidates.length,
    locresEntriesParsed: locresEntriesCount, // STRICTLY .locres entries only
    validUniqueEntries: filteredEntries.length,
    duplicateEntries: duplicateCount,
    invalidRecords: invalidCount,
    excludedEntries: excludedEntriesCount,
    skippedResources: allSkippedTargets.length,
    skippedByCapCount,
    unsupportedResources: resourceReports.filter((r) => r.status === 'unsupported' || r.status === 'error').length,
    fontsDiscovered: fonts.length,
    audioDiscovered: audioAssets.length,
    elapsedSeconds,
  };

  const targetInventory = buildLocalizationTargetInventory(resourceReports);
  if (targetInventory.diagnosticWarnings.length > 0) {
    appendAll(warnings, targetInventory.diagnosticWarnings);
  }

  const sampleForScript = filteredEntries
    .slice(0, 80)
    .map((e) => e.sourceText)
    .join(' ');
  const detectedScriptInfo = sampleForScript.trim() ? detectScriptFromTextSample(sampleForScript) : null;

  const adaptivePlan = buildUeAdaptiveExtractionPlan({
    gameDir: safeGameDir,
    gameName: inspected.name ?? path.basename(safeGameDir),
    sourceLanguage: selectedPrimaryCulture !== 'unknown' ? selectedPrimaryCulture : undefined,
    targetLanguage: targetLang,
    detectedTextScript: detectedScriptInfo?.script,
    containers: containerInspections,
    resourceReports,
    entries: filteredEntries,
    assetPaths: assets.map((a) => a.relativePath),
    blueprintDiagnostics,
    exclusionBreakdown: {
      engineExcluded: ownershipBreakdown.engineExcluded,
      enginePluginExcluded: ownershipBreakdown.enginePluginExcluded,
      secondaryCultureExcluded: secondaryCultureExcludedCount,
      nonTextExcluded: nonTextExcludedCount,
      invalidExcluded: invalidCount,
      duplicateExcluded: duplicateCount,
    },
    adaptiveEscalationTriggered,
  });

  const detectedLocresVer = adaptivePlan.locresVersionSummary
    .map((l) => l.version)
    .find((v): v is 0 | 1 | 2 | 3 => v === 0 || v === 1 || v === 2 || v === 3);
  const blueprintEntryCount = filteredEntries.filter(
    (e) => e.assetType === 'uasset' && (e.sourceKind === 'ftext' || e.parserUsed === 'QartuUeHelper'),
  ).length;
  const tableEntryCount = filteredEntries.filter(
    (e) => e.assetType === 'string_table' || e.assetType === 'data_table' || e.assetType === 'csv',
  ).length;
  const hasGameLocresEntries = filteredEntries.some(
    (e) => e.assetType === 'locres' && e.ownership !== 'engine' && e.ownership !== 'engine_plugin',
  );
  const buildStrategy = detectUeBuildStrategyProfile({
    gameDir: safeGameDir,
    gameName: inspected.name ?? path.basename(safeGameDir),
    projectRoot: adaptivePlan.detectedProjectRoot,
    engineVersion: inspected.engineVersion,
    extractedLocresVersion: detectedLocresVer,
    containers: containerInspections,
    virtualPaths: assets.map((a) => a.relativePath),
    blueprintDiagnostics,
    hasGameLocres: hasGameLocresEntries,
    blueprintEntryCount,
    tableEntryCount,
    antiCheatDetected: inspected.antiCheatDetected,
    antiCheatName: inspected.antiCheatName,
  });
  adaptivePlan.buildStrategy = buildStrategy;

  for (const blocker of buildStrategy.blockers) {
    warnings.push(blocker);
  }
  for (const note of buildStrategy.notes) {
    if (
      buildStrategy.requiresSignatureBypass ||
      buildStrategy.hasSfpaksCache ||
      buildStrategy.customLocalizationContainers.length > 0
    ) {
      warnings.push(note);
    }
  }

  if (adaptivePlan.incompleteCoverageWarning) {
    warnings.push(adaptivePlan.incompleteCoverageWarning);
  }

  const totalEngineExcluded = ownershipBreakdown.engineExcluded + ownershipBreakdown.enginePluginExcluded;
  const extractionOutcome: AutoExtractionSummary['extractionOutcome'] =
    filteredEntries.length > 0
      ? 'game_text_extracted'
      : totalEngineExcluded > 0 || targetInventory.hasEngineOnlyTargets
        ? 'engine_only_no_game_text'
        : 'no_localization_found';

  let nextRecommendedAction: string;
  if (adaptivePlan.incompleteCoverageWarning) {
    nextRecommendedAction = adaptivePlan.incompleteCoverageWarning;
  } else if (extractionOutcome === 'game_text_extracted') {
    nextRecommendedAction =
      totalEngineExcluded > 0
        ? `Game localization extracted successfully (${filteredEntries.length} records / ${adaptivePlan.uniqueTextCount} unique texts; ${adaptivePlan.primaryStrategy}). ${totalEngineExcluded} Engine/plugin entries remain excluded from the translation queue.`
        : `Game localization extracted successfully (${filteredEntries.length} records / ${adaptivePlan.uniqueTextCount} unique texts; ${adaptivePlan.primaryStrategy}).`;
  } else if (extractionOutcome === 'engine_only_no_game_text') {
    nextRecommendedAction = !ueHelperUsed
      ? 'Only Engine/plugin .locres resources were found and QartuUeHelper is unavailable. Install QartuUeHelper (or verify AES key / archive access) to extract game-owned FText properties from .uasset Blueprints, Widgets, StringTables, and DataTables.'
      : 'Only Engine/plugin .locres resources were found and no game-owned FText entries were extracted. Check Extraction Report for skipped/encrypted archives, confirm AES key if encrypted, or inspect third-party plugin targets.';
  } else {
    nextRecommendedAction =
      'No localization resources or game-owned FText strings were discovered. Confirm archive extraction tools (RePak/Retoc/QartuUeHelper) and AES key if the game archives are encrypted.';
  }

  const summary: AutoExtractionSummary = {
    gameName: inspected.name ?? path.basename(safeGameDir),
    engine: inspected.engine ?? 'Unknown',
    steamAppId,
    profile,
    scanMode,
    detectedMods: detectedModsList.length > 0 ? detectedModsList : undefined,
    totalArchivesScanned: archivesInspectedCount,
    extractedLocalizationFiles: extractedLocalizationFilesCount,
    extractedFontFiles: fonts.length,
    extractedAudioFiles: audioAssets.length,
    extractedTextStrings: filteredEntries.length,
    recordCount: adaptivePlan.recordCount,
    uniqueTextCount: adaptivePlan.uniqueTextCount,
    unstructuredCandidateStrings: rawCandidatesCount,
    ueHelperUsed,
    selectedPrimaryCulture,
    cultureStatus,
    detectedCultures,
    advancedCandidatesCount: advancedCandidates.length,
    extractionOutcome,
    ownershipBreakdown,
    blueprintDiagnostics,
    adaptivePlan,
    locmetaFiles: adaptivePlan.locmetaAssociations.length > 0 ? adaptivePlan.locmetaAssociations : undefined,
    stageTimingsMs,
    avoidanceMetrics,
    funnelDiagnostics,
    nextRecommendedAction,
    adaptiveEscalationTriggered,
    counts,
    resources: resourceReports,
    localizationTargets: targetInventory.items,
    skippedTargets: allSkippedTargets.length > 0 ? allSkippedTargets : undefined,
    resourceFingerprints: resourceFingerprints.length > 0 ? resourceFingerprints : undefined,
    warnings: Array.from(new Set(warnings)),
  };

  // Refine misleading Engine-only warning text when Blueprint/Widget FText game strings were successfully extracted in Pass 2
  if (filteredEntries.length > 0 && targetInventory.hasEngineOnlyTargets) {
    const refined = summary.warnings.map((w) =>
      w.startsWith('Only Engine-owned .locres target(s) were found')
        ? `Only Engine-owned .locres target(s) exist on disk, but ${filteredEntries.length} game-owned string(s) were extracted from Blueprint/Widget/Data packages and will compile into Game.locres + Game.locmeta.`
        : w,
    );
    summary.warnings = Array.from(new Set(refined));
  }

  // Persist deep scan summary JSON for diagnostic ZIP export and post-mortem debugging
  try {
    const scanSummaryPath = path.join(projectExtractRoot, 'last-scan-summary.json');
    fs.writeFileSync(
      scanSummaryPath,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          projectId: params.projectId,
          gameName: summary.gameName,
          engine: summary.engine,
          scanMode: summary.scanMode,
          profile: summary.profile,
          extractionOutcome: summary.extractionOutcome,
          selectedPrimaryCulture: summary.selectedPrimaryCulture,
          cultureStatus: summary.cultureStatus,
          detectedCultures: summary.detectedCultures,
          ueHelperUsed: summary.ueHelperUsed,
          adaptiveEscalationTriggered: summary.adaptiveEscalationTriggered,
          stageTimingsMs: summary.stageTimingsMs,
          counts: summary.counts,
          ownershipBreakdown: summary.ownershipBreakdown,
          blueprintDiagnostics: summary.blueprintDiagnostics,
          adaptivePlan: summary.adaptivePlan,
          buildStrategy,
          locresTargetInventory: summary.localizationTargets,
          archiveContainers: containerInspections.slice(0, 60),
          warnings: summary.warnings,
          skippedTargets: summary.skippedTargets?.slice(0, 50),
        },
        null,
        2,
      ),
      'utf-8',
    );
    logger?.info('autoExtract:summary', `Scan complete (${summary.extractionOutcome}): ${filteredEntries.length} entries`, {
      projectId: params.projectId,
      counts: {
        totalEntries: filteredEntries.length,
        locresEntries: counts.locresEntriesParsed,
        ftextEntries: counts.ftextEntries ?? 0,
        warnings: summary.warnings.length,
      },
      meta: {
        scanSummaryPath,
        stageTimingsMs: summary.stageTimingsMs,
        ueHelperUsed: summary.ueHelperUsed,
        adaptiveEscalationTriggered: summary.adaptiveEscalationTriggered,
      },
    });
  } catch (err) {
    logger?.warn('autoExtract:summary', `Failed to persist last-scan-summary.json: ${err instanceof Error ? err.message : String(err)}`, {
      projectId: params.projectId,
    });
  }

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
      detectedProjectRoot: adaptivePlan.detectedProjectRoot,
      adaptivePlan,
      buildStrategy,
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
