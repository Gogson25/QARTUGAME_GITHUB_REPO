import fs from 'fs';
import path from 'path';
import type {
  BlueprintExtractionDiagnostics,
  UeBuildStrategyProfile,
  UeContainerInspection,
  UeCustomLocContainerInfo,
  UeGameArchetype,
} from '../../src/shared/types.js';
import { detectUnrealProjectRootAdaptive } from './ueAdaptivePlanner.js';

export interface PaksDirCharacteristics {
  paksDir?: string;
  pakFiles: string[];
  ioStoreFiles: string[];
  sigFiles: string[];
  hasModsSubdir: boolean;
  hasLogicModsSubdir: boolean;
  hasSfpaksCache: boolean;
  sfpaksPath?: string;
  hasStartupPackagesPak: boolean;
  detectedPlatformSuffix: string;
  usesPakchunkNaming: boolean;
  highestPakchunkNumber: number;
  hasExistingLooseLocalization: boolean;
  customLocalizationContainers: UeCustomLocContainerInfo[];
}

const KNOWN_PLATFORM_SUFFIXES = ['WindowsNoEditor', 'WindowsClient', 'WindowsServer', 'Windows'];

function safeReadDirEntries(dir: string): fs.Dirent[] {
  try {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/**
 * Inspects a game directory on disk for Unreal Engine container, cache, signature,
 * and proprietary localization layout signals without hardcoding any game title.
 */
export function inspectPaksAndLocalizationCharacteristics(
  gameDir: string | undefined,
  projectRoot: string,
  extraVirtualPaths: string[] = [],
): PaksDirCharacteristics {
  const result: PaksDirCharacteristics = {
    pakFiles: [],
    ioStoreFiles: [],
    sigFiles: [],
    hasModsSubdir: false,
    hasLogicModsSubdir: false,
    hasSfpaksCache: false,
    hasStartupPackagesPak: false,
    detectedPlatformSuffix: '',
    usesPakchunkNaming: false,
    highestPakchunkNumber: 0,
    hasExistingLooseLocalization: false,
    customLocalizationContainers: [],
  };

  const seenCustom = new Set<string>();
  const addCustom = (info: UeCustomLocContainerInfo) => {
    const key = `${info.kind}|${info.path.toLowerCase()}`;
    if (seenCustom.has(key)) return;
    seenCustom.add(key);
    result.customLocalizationContainers.push(info);
  };

  const checkVirtualPathForCustomLoc = (rawPath: string) => {
    const norm = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const lower = norm.toLowerCase();
    // Proprietary WIN64/WIN32 localization .bin containers (e.g. MAIN-enUS.bin)
    if (/\/content\/localization\/(?:win64|win32|shipping|linux|ps4|ps5|xbox)\/[^/]+\.bin$/i.test(lower)) {
      addCustom({
        path: norm,
        kind: 'win64_bin',
        detail: 'Proprietary platform binary localization database (.bin) — requires dedicated .bin pack/unpack adapter rather than .locres.',
      });
    } else if (/\/content\/sqlitedb\/[^/]+\.(sqlite|sqlite3|db)$/i.test(lower)) {
      addCustom({
        path: norm,
        kind: 'sqlite_db',
        detail: 'SQLite game database (.sqlite) detected — multiple mods touching this DB must be merged into a single package.',
      });
    } else if (/\/content\/sfpaks\/startuppackages\.pak$/i.test(lower)) {
      result.hasSfpaksCache = true;
      result.hasStartupPackagesPak = true;
    } else if (/\/content\/sfpaks\//i.test(lower)) {
      result.hasSfpaksCache = true;
    }
  };

  for (const vp of extraVirtualPaths) {
    checkVirtualPathForCustomLoc(vp);
  }

  if (!gameDir?.trim()) return result;
  const rootAbs = path.resolve(gameDir.trim());
  if (!fs.existsSync(rootAbs)) return result;

  const contentCandidates = [
    projectRoot ? path.join(rootAbs, projectRoot, 'Content') : '',
    path.join(rootAbs, 'Content'),
  ].filter(Boolean);

  for (const contentDir of contentCandidates) {
    if (!fs.existsSync(contentDir)) continue;

    // 1. Paks directory inspection
    const paksDir = path.join(contentDir, 'Paks');
    if (fs.existsSync(paksDir)) {
      result.paksDir = paksDir;
      for (const ent of safeReadDirEntries(paksDir)) {
        const lower = ent.name.toLowerCase();
        if (ent.isDirectory()) {
          if (lower === '~mods' || lower === 'mods') result.hasModsSubdir = true;
          if (lower === 'logicmods') result.hasLogicModsSubdir = true;
          continue;
        }
        if (/^zzz_qartugame_/i.test(ent.name)) continue;
        if (lower.endsWith('.pak')) {
          result.pakFiles.push(ent.name);
        } else if (lower.endsWith('.utoc') || lower.endsWith('.ucas')) {
          result.ioStoreFiles.push(ent.name);
        } else if (lower.endsWith('.sig')) {
          result.sigFiles.push(ent.name);
        }

        const chunkMatch = ent.name.match(/^pakchunk(\d+)(?:-([A-Za-z0-9_]+))?/i);
        if (chunkMatch) {
          result.usesPakchunkNaming = true;
          const num = parseInt(chunkMatch[1], 10);
          if (Number.isFinite(num) && num > result.highestPakchunkNumber) {
            result.highestPakchunkNumber = num;
          }
          if (chunkMatch[2] && !result.detectedPlatformSuffix) {
            result.detectedPlatformSuffix = chunkMatch[2];
          }
        }
        if (!result.detectedPlatformSuffix) {
          for (const suffix of KNOWN_PLATFORM_SUFFIXES) {
            if (lower.includes(`-${suffix.toLowerCase()}`)) {
              result.detectedPlatformSuffix = suffix;
              break;
            }
          }
        }
      }
    }

    // 2. sfpaks cache directory detection (e.g. BendGame / Days Gone-style shipping cache)
    const sfpaksDir = path.join(contentDir, 'sfpaks');
    if (fs.existsSync(sfpaksDir)) {
      result.hasSfpaksCache = true;
      result.sfpaksPath = sfpaksDir;
      for (const ent of safeReadDirEntries(sfpaksDir)) {
        if (ent.isFile() && ent.name.toLowerCase() === 'startuppackages.pak') {
          result.hasStartupPackagesPak = true;
        }
      }
    }

    // 3. Content/Localization loose & proprietary binary detection (bounded depth 3)
    const locDir = path.join(contentDir, 'Localization');
    if (fs.existsSync(locDir)) {
      const walkLoc = (cur: string, depth: number) => {
        if (depth > 3) return;
        for (const ent of safeReadDirEntries(cur)) {
          const full = path.join(cur, ent.name);
          const rel = path.relative(rootAbs, full).replace(/\\/g, '/');
          if (ent.isDirectory()) {
            walkLoc(full, depth + 1);
          } else if (ent.isFile()) {
            const lower = ent.name.toLowerCase();
            if (lower.endsWith('.locres') || lower.endsWith('.locmeta')) {
              result.hasExistingLooseLocalization = true;
            } else if (lower.endsWith('.bin')) {
              addCustom({
                path: rel,
                kind: 'win64_bin',
                detail: 'Proprietary binary localization container (.bin) detected on disk.',
              });
            } else if (lower.endsWith('.manifest')) {
              addCustom({
                path: rel,
                kind: 'custom_manifest',
                detail: 'Unreal .manifest localization metadata file found on disk.',
              });
            }
          }
        }
      };
      walkLoc(locDir, 0);
    }

    // 4. Content/SQLiteDB detection (e.g. Hogwarts Legacy-style DB assets)
    const sqliteDir = path.join(contentDir, 'SQLiteDB');
    if (fs.existsSync(sqliteDir)) {
      for (const ent of safeReadDirEntries(sqliteDir)) {
        if (ent.isFile() && /\.(sqlite|sqlite3|db)$/i.test(ent.name)) {
          const rel = path.relative(rootAbs, path.join(sqliteDir, ent.name)).replace(/\\/g, '/');
          addCustom({
            path: rel,
            kind: 'sqlite_db',
            detail: 'Game SQLite database detected — edits require single-DB merging to prevent mod conflicts.',
          });
        }
      }
    }
  }

  return result;
}

/**
 * Infers the exact `retoc --version` identifier from Unreal version hints, base .pak version,
 * and optional container inspection metadata.
 */
export function inferRetocVersionFromHints(params: {
  engineVersion?: string;
  ueVersionHint?: string;
  basePakVersion?: string;
}): string {
  const combined = `${params.engineVersion ?? ''} ${params.ueVersionHint ?? ''}`;
  const ue5Match = combined.match(/UE\s*5[._ ](\d)/i) ?? combined.match(/\b5\.(\d)\b/);
  if (ue5Match) {
    const minor = Number(ue5Match[1]);
    if (minor >= 5) return 'UE5_5';
    if (minor === 4) return 'UE5_4';
    if (minor === 3) return 'UE5_3';
    if (minor === 2) return 'UE5_2';
    if (minor === 1) return 'UE5_1';
    return 'UE5_0';
  }
  const ue4Match = combined.match(/UE\s*4[._ ](\d{2})/i) ?? combined.match(/\b4\.(\d{2})\b/);
  if (ue4Match) {
    const minor = Number(ue4Match[1]);
    if (minor >= 27) return 'UE4_27';
    return 'UE4_26';
  }
  const pv = (params.basePakVersion || '').toUpperCase();
  const num = Number((pv.match(/^V(\d+)/) ?? [])[1] ?? 0);
  if (num >= 11) return 'UE5_3';
  if (num === 10) return 'UE4_27';
  return 'UE5_1';
}

function inferEngineRangeAndVersions(
  basePakVersion: string | undefined,
  hasIoStore: boolean,
  engineVersion: string | undefined,
  extractedLocresVersion: 0 | 1 | 2 | 3 | undefined,
): {
  engineRange: string;
  recommendedPakVersion: string;
  recommendedLocresVersion: 0 | 1 | 2 | 3;
} {
  const pvUpper = (basePakVersion || '').trim().toUpperCase();
  const pvNum = Number((pvUpper.match(/^V(\d+)/) ?? [])[1] ?? 0);
  const ev = (engineVersion || '').toUpperCase();

  let engineRange = 'UE 4.26+ / UE 5.x';
  let recommendedPakVersion = pvUpper || 'V11';
  let inferredLocres: 0 | 1 | 2 | 3 = 3;

  if (pvNum > 0 && pvNum <= 4) {
    engineRange = 'UE 4.0–4.15';
    inferredLocres = pvNum <= 3 ? 0 : 1;
  } else if (pvNum >= 5 && pvNum <= 7) {
    engineRange = 'UE 4.16–4.20';
    inferredLocres = 1;
  } else if (pvNum === 8 || pvNum === 9) {
    engineRange = 'UE 4.21–4.25';
    inferredLocres = 2;
  } else if (pvNum >= 10 && hasIoStore) {
    engineRange = ev.includes('5.') ? `UE ${ev}` : 'UE 4.27 / UE 5.x (IoStore)';
    inferredLocres = 3;
  } else if (pvNum >= 10) {
    engineRange = 'UE 4.26–4.27 / UE 5.x';
    inferredLocres = 3;
  } else if (hasIoStore) {
    engineRange = ev.includes('5.') ? `UE ${ev}` : 'UE 5.x (IoStore)';
    recommendedPakVersion = 'V11';
    inferredLocres = 3;
  } else if (/\b4\.(1[0-9]|20)\b/.test(ev)) {
    engineRange = `UE ${ev}`;
    recommendedPakVersion = 'V4';
    inferredLocres = 1;
  } else if (/\b4\.(2[1-5])\b/.test(ev)) {
    engineRange = `UE ${ev}`;
    recommendedPakVersion = 'V8';
    inferredLocres = 2;
  }

  return {
    engineRange,
    recommendedPakVersion,
    recommendedLocresVersion: extractedLocresVersion ?? inferredLocres,
  };
}

/**
 * Resolves the best output .pak file name for the detected Unreal Engine packaging profile.
 */
export function resolveRecommendedPakFileName(params: {
  profile?: UeBuildStrategyProfile;
  projectName: string;
  targetLang: string;
  isTestBuild?: boolean;
  testBuildNumber?: number;
}): string {
  const safeName = (params.projectName || 'Game').replace(/[^a-zA-Z0-9_-]/g, '_');
  const lang = (params.targetLang || 'ka').replace(/[^a-zA-Z0-9_-]/g, '');
  const testTag = params.isTestBuild
    ? `TEST_${String(params.testBuildNumber ?? 1).padStart(4, '0')}_`
    : '';

  if (params.profile?.pakNamingMode === 'pakchunk_p') {
    const suffix = params.profile.detectedPlatformSuffix || 'WindowsNoEditor';
    const chunkNum = params.isTestBuild ? 98 : 99;
    return `pakchunk${chunkNum}-${suffix}_${testTag}QartuGame_${lang}_P.pak`;
  }
  return `zzz_QartuGame_${testTag}${safeName}_${lang}_P.pak`;
}

/**
 * Extracts best available pakVersion and mountPoint from already-inspected archive containers
 * (useful when the first alphabetical .pak on disk is encrypted or fails to list).
 */
export function resolvePakParamsFromContainers(
  containers: UeContainerInspection[] | undefined,
): { pakVersion?: string; mountPoint?: string } {
  if (!containers?.length) return {};
  let maxVer = 0;
  let mountPoint: string | undefined;
  for (const c of containers) {
    if (c.pakVersion && c.pakVersion > maxVer) maxVer = c.pakVersion;
    if (!mountPoint && c.mountPoint?.trim().startsWith('../')) {
      const mp = c.mountPoint.trim();
      mountPoint = mp.endsWith('/') ? mp : `${mp}/`;
    }
  }
  return {
    pakVersion: maxVer > 0 ? `V${maxVer}` : undefined,
    mountPoint,
  };
}

/**
 * Automatically analyzes a game's disk layout, archive containers, .locres/.locmeta headers,
 * Blueprint diagnostics, INI directives, and anti-cheat signals to pick the exact universal
 * extraction and build strategy for that Unreal Engine game.
 */
export function detectUeBuildStrategyProfile(params: {
  gameDir?: string;
  gameName?: string;
  projectRoot?: string;
  engineVersion?: string;
  basePakVersion?: string;
  mountPoint?: string;
  extractedLocresVersion?: 0 | 1 | 2 | 3;
  containers?: UeContainerInspection[];
  virtualPaths?: string[];
  iniCultureHints?: string[];
  blueprintDiagnostics?: BlueprintExtractionDiagnostics;
  hasGameLocres?: boolean;
  blueprintEntryCount?: number;
  tableEntryCount?: number;
  antiCheatDetected?: boolean;
  antiCheatName?: string;
}): UeBuildStrategyProfile {
  const evidence: string[] = [];
  const notes: string[] = [];
  const blockers: string[] = [];

  const rootDetection = params.projectRoot?.trim()
    ? { projectRoot: params.projectRoot.trim(), evidence: [`explicit:${params.projectRoot.trim()}`] }
    : detectUnrealProjectRootAdaptive({
        gameDir: params.gameDir,
        gameName: params.gameName,
        archivePaths: params.containers?.map((c) => c.relativePath),
        assetPaths: params.virtualPaths,
      });
  const detectedProjectRoot = rootDetection.projectRoot;
  evidence.push(...rootDetection.evidence);

  const containerParams = resolvePakParamsFromContainers(params.containers);
  const effectiveBasePakVersion = params.basePakVersion || containerParams.pakVersion;
  const effectiveMountPoint = params.mountPoint || containerParams.mountPoint || '../../../';

  const chars = inspectPaksAndLocalizationCharacteristics(
    params.gameDir,
    detectedProjectRoot,
    params.virtualPaths,
  );

  const hasIoStore =
    chars.ioStoreFiles.length > 0 ||
    Boolean(params.containers?.some((c) => c.format === 'iostore' || c.companionUtocUcas));
  const ioStoreCount = Math.max(
    chars.ioStoreFiles.length,
    params.containers?.filter((c) => c.format === 'iostore' || c.companionUtocUcas).length ?? 0,
  );

  const hasCustomBin = chars.customLocalizationContainers.some((c) => c.kind === 'win64_bin');
  const hasSqliteDb = chars.customLocalizationContainers.some((c) => c.kind === 'sqlite_db');
  const hasBlueprintText =
    !params.hasGameLocres &&
    ((params.blueprintEntryCount ?? 0) > 0 || (params.blueprintDiagnostics?.validGameStringsAccepted ?? 0) > 0);
  const requiresSignatureBypass = chars.sigFiles.length > 0;

  const { engineRange, recommendedPakVersion, recommendedLocresVersion } = inferEngineRangeAndVersions(
    effectiveBasePakVersion,
    hasIoStore,
    params.engineVersion,
    params.extractedLocresVersion,
  );

  const recommendedRetocVersion = hasIoStore
    ? inferRetocVersionFromHints({
        engineVersion: params.engineVersion,
        basePakVersion: effectiveBasePakVersion,
      })
    : undefined;

  // Choose archetype cleanly from highest-specificity structural signal
  let archetype: UeGameArchetype;
  let containerMode: UeBuildStrategyProfile['containerMode'] = 'pak_only';
  let confidence: UeBuildStrategyProfile['confidence'] = 'inferred';

  if (hasCustomBin && !params.hasGameLocres) {
    archetype = 'ue_custom_binary_loc';
    containerMode = 'custom_binary_required';
    confidence = 'verified';
    evidence.push(`custom_bin:${chars.customLocalizationContainers.filter((c) => c.kind === 'win64_bin').length}`);
    blockers.push(
      'This game stores localization in proprietary binary .bin files instead of standard .locres. Packing a .locres file alone will not translate in-game text; use the dedicated binary adapter or merge changes into the .bin container.',
    );
  } else if (chars.hasSfpaksCache) {
    archetype = 'ue4_sfpaks_override';
    containerMode = hasIoStore ? 'pak_plus_iostore' : 'pak_only';
    confidence = 'verified';
    evidence.push(chars.hasStartupPackagesPak ? 'sfpaks:startuppackages.pak' : 'sfpaks:dir');
    notes.push(
      'Detected Content/sfpaks shipping cache (Days Gone / BendGame style). To load custom .pak overrides from Content/Paks or %localappdata%/<Root>/Saved/Paks, the stock sfpaks folder may need to be renamed (e.g. sfpaks -> sfpakss) or bypassed.',
    );
  } else if (hasIoStore) {
    archetype = 'ue_iostore_zen';
    containerMode = 'pak_plus_iostore';
    confidence = 'verified';
    evidence.push(`iostore_files:${ioStoreCount}`);
    notes.push(
      `IoStore Zen containers (.utoc/.ucas) detected. Localization .locres loads via _P.pak; modified Zen .uasset/font packages require companion _P.utoc/.ucas built with retoc (${recommendedRetocVersion}).`,
    );
  } else if (hasBlueprintText) {
    archetype = 'ue_blueprint_ftext';
    containerMode = 'pak_only';
    confidence = 'verified';
    evidence.push('blueprint_ftext_no_game_locres');
    notes.push(
      'No base Game.locres exists; extracted game text lives in Blueprint/Widget .uasset/.uexp packages. QartuGame automatically normalizes FText (namespace, key) pairs and synthesizes Game.locres + Game.locmeta.',
    );
  } else if (chars.pakFiles.length === 0 && chars.hasExistingLooseLocalization) {
    archetype = 'ue_loose_localization';
    containerMode = 'loose_only';
    confidence = 'verified';
    evidence.push('loose_localization_only');
    notes.push('Game uses unpacked loose Content/Localization files with no base .pak archives.');
  } else {
    const pvNum = Number(((effectiveBasePakVersion || '').match(/^V(\d+)/i) ?? [])[1] ?? 0);
    if (pvNum > 0 && pvNum <= 7) {
      archetype = 'ue4_legacy_pak';
      confidence = 'verified';
    } else if (pvNum === 8 || pvNum === 9) {
      archetype = 'ue4_optimized_pak';
      confidence = 'verified';
    } else if (pvNum >= 10) {
      archetype = 'ue4_modern_pak';
      confidence = 'verified';
    } else {
      archetype = 'ue4_modern_pak';
      confidence = 'fallback';
    }
  }

  if (hasSqliteDb) {
    evidence.push('sqlite_db_detected');
    notes.push(
      'Game ships Content/SQLiteDB/*.sqlite database files. Only one mod can replace a global SQLite DB at a time; merge database edits into one unified package if combining mods.',
    );
  }

  if (requiresSignatureBypass) {
    evidence.push(`sig_files:${chars.sigFiles.length}`);
    notes.push(
      `Detected ${chars.sigFiles.length} cryptographic .sig file(s) alongside base archives. Unsigned .pak/~mods patches may be ignored unless a matching signature bypass loader is installed (offline mode only).`,
    );
  }

  const antiCheatWarning = params.antiCheatDetected
    ? `Anti-cheat detected (${params.antiCheatName ?? 'Unknown'}). Unsigned mods, DLL signature bypasses, and direct game-folder patching are unsafe and disabled for online play.`
    : undefined;
  if (antiCheatWarning) {
    blockers.push(antiCheatWarning);
  }

  // Naming & install directory recommendations
  const pakNamingMode: UeBuildStrategyProfile['pakNamingMode'] =
    hasIoStore && chars.usesPakchunkNaming ? 'pakchunk_p' : 'zzz_patch_p';
  const recommendedPakFileNamePattern =
    pakNamingMode === 'pakchunk_p'
      ? `pakchunk99-${chars.detectedPlatformSuffix || 'WindowsNoEditor'}_QartuGame_<lang>_P.pak`
      : 'zzz_QartuGame_<Game>_<lang>_P.pak';

  let recommendedInstallSubdir: string;
  const alternativeInstallSubdirs: string[] = [];

  if (containerMode === 'loose_only') {
    recommendedInstallSubdir = `${detectedProjectRoot}/Content/Localization/Game/<culture>`;
  } else if (chars.hasSfpaksCache) {
    recommendedInstallSubdir = `${detectedProjectRoot}/Content/Paks`;
    alternativeInstallSubdirs.push(`%localappdata%\\${detectedProjectRoot}\\Saved\\Paks`);
    alternativeInstallSubdirs.push(`${detectedProjectRoot}/Content/Paks/~mods`);
  } else {
    recommendedInstallSubdir = `${detectedProjectRoot}/Content/Paks/~mods`;
    alternativeInstallSubdirs.push(`${detectedProjectRoot}/Content/Paks`);
    if (chars.hasLogicModsSubdir) {
      alternativeInstallSubdirs.push(`${detectedProjectRoot}/Content/Paks/LogicMods`);
    }
  }

  // Universal extraction priority order adapted to the detected architecture
  const extractionPriority: UeBuildStrategyProfile['extractionPriority'] =
    archetype === 'ue_custom_binary_loc'
      ? ['custom_binary', 'locres', 'locmeta', 'string_table', 'data_table', 'json_xml_ini', 'po_manifest', 'blueprint_ftext']
      : archetype === 'ue_blueprint_ftext'
        ? ['blueprint_ftext', 'string_table', 'data_table', 'locres', 'locmeta', 'po_manifest', 'json_xml_ini', 'custom_binary']
        : ['locres', 'locmeta', 'string_table', 'data_table', 'po_manifest', 'blueprint_ftext', 'json_xml_ini', 'custom_binary'];

  if (effectiveBasePakVersion) evidence.push(`base_pak:${effectiveBasePakVersion}`);
  evidence.push(`locres_ver:v${recommendedLocresVersion}`);
  evidence.push(`mount:${effectiveMountPoint}`);
  if (chars.detectedPlatformSuffix) evidence.push(`platform:${chars.detectedPlatformSuffix}`);
  if ((params.tableEntryCount ?? 0) > 0) evidence.push(`tables:${params.tableEntryCount}`);

  return {
    archetype,
    confidence,
    detectedProjectRoot,
    detectedEngineRange: engineRange,
    basePakVersion: effectiveBasePakVersion,
    recommendedPakVersion,
    recommendedLocresVersion,
    recommendedRetocVersion,
    mountPoint: effectiveMountPoint,
    containerMode,
    pakNamingMode,
    recommendedPakFileNamePattern,
    recommendedInstallSubdir,
    alternativeInstallSubdirs,
    requiresSignatureBypass,
    signatureFilesFound: chars.sigFiles.length,
    hasSfpaksCache: chars.hasSfpaksCache,
    sfpaksPath: chars.sfpaksPath,
    hasStartupPackagesPak: chars.hasStartupPackagesPak,
    hasIoStore,
    ioStoreCount,
    customLocalizationContainers: chars.customLocalizationContainers,
    extractionPriority,
    iniCultureHints: params.iniCultureHints ?? [],
    detectedPlatformSuffix: chars.detectedPlatformSuffix,
    antiCheatWarning,
    notes,
    blockers,
    evidence: Array.from(new Set(evidence)),
  };
}
