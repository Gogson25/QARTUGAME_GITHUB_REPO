import { execFileSync, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import type {
  DetectedGameItem,
  GameEngineType,
  GameExecutableCandidate,
  GameProject,
  LaunchGameResult,
  PlatformSource,
  UnrealCompatibilityState,
  UnrealPackagingProfile,
} from '../../src/shared/types.js';
import { assertExistingDirectory, assertPathInside } from './pathGuard.js';
import { detectUnityDirectory } from './unityDetector.js';
import { UnityEngineAdapter } from './unityAdapter.js';

export type DetectedGameCandidate = DetectedGameItem;

export interface UnrealEngineFingerprint {
  compatibilityState: UnrealCompatibilityState;
  engine: GameEngineType;
  engineVersion: string;
  packagingProfile: UnrealPackagingProfile;
  confidenceScore: number;
  signals: string[];
  hasIoStore: boolean;
  hasPak: boolean;
  gameSubfolder: string;
  archiveFormats: string[];
  nonUnrealEngine?: string;
  exclusionReason?: string;
}

const STEAM_NON_GAME_APP_IDS = new Set([
  '228980', // Steamworks Common Redistributables
  '1070560', // Steam Linux Runtime - Soldier parent
  '1391110', // Steam Linux Runtime 2.0 (Soldier)
  '1628350', // Steam Linux Runtime 3.0 (Sniper)
  '1493710', // Proton Experimental
  '1580130', // Proton 6.3
  '1887720', // Proton 7.0
  '2180100', // Proton Hotfix
  '2348590', // Proton 8.0
  '2805730', // Proton 9.0
  '1161040', // Proton BattlEye Runtime
  '1826330', // Proton EasyAntiCheat Runtime
  '1245040', // Proton 5.0
]);

const NON_GAME_NAME_RE =
  /\b(soundtrack|original\s+ost|digital\s+artbook|dedicated\s+server|mod\s*sdk|dev\s*kit|redistributable|steam\s+linux\s+runtime|proton\s+\d|proton\s+experimental|proton\s+hotfix|wallpaper\s+engine|steamvr|lossless\s+scaling|benchmark\s+tool|authoring\s+tools)\b/i;

const EPIC_NON_GAME_CATEGORIES = new Set([
  'engines',
  'plugins',
  'tools',
  'software',
  'asset',
  'soundtrack',
  'dlc',
  'addons',
  'mods',
]);

const UE_PAK_NAME_RE = /(pakchunk\d+|windowsnoeditor|windowsclient|windowsserver|-windows\.pak$)/i;

const ANTI_CHEAT_SIGNATURES: Array<{ name: string; markers: string[] }> = [
  { name: 'Easy Anti-Cheat', markers: ['EasyAntiCheat', 'start_protected_game.exe'] },
  { name: 'BattlEye', markers: ['BattlEye', 'BEService.exe'] },
  { name: 'Riot Vanguard', markers: ['vgk.sys', 'vgc.exe'] },
];

export interface LauncherInstallShortcuts {
  steamRoots: string[];
  steamLibraries: string[];
  epicManifestDirs: string[];
  epicGameCount: number;
  steamGameCount: number;
}

function queryWindowsRegistryValue(keyPath: string, valueName: string): string | null {
  if (process.platform !== 'win32') return null;
  try {
    const output = execFileSync('reg', ['query', keyPath, '/v', valueName], {
      encoding: 'utf-8',
      shell: false,
      timeout: 4000,
      windowsHide: true,
    });
    const re = new RegExp(`^\\s*${valueName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+REG_\\w+\\s+(.+)$`, 'im');
    const match = re.exec(output);
    return match ? match[1].trim() : null;
  } catch {
    return null;
  }
}

export function parseSteamLibraryFoldersVdf(vdfText: string): string[] {
  const libs = new Set<string>();
  // New VDF format ("path" "D:\\SteamLibrary")
  for (const m of vdfText.matchAll(/"path"\s+"([^"]+)"/gi)) {
    const normalized = m[1].replace(/\\\\/g, '\\').trim();
    if (normalized) libs.add(normalized);
  }
  // Legacy VDF format ("1" "D:\\SteamLibrary")
  for (const m of vdfText.matchAll(/"\d+"\s+"([A-Za-z]:\\[^"]+)"/g)) {
    const normalized = m[1].replace(/\\\\/g, '\\').trim();
    if (normalized) libs.add(normalized);
  }
  return Array.from(libs);
}

export function parseSteamAppManifestAcf(acfText: string): {
  appId?: string;
  name?: string;
  installDir?: string;
} {
  const appId = acfText.match(/"appid"\s+"(\d+)"/i)?.[1];
  const name = acfText.match(/"name"\s+"([^"]+)"/i)?.[1];
  const installDir = acfText.match(/"installdir"\s+"([^"]+)"/i)?.[1];
  return { appId, name, installDir };
}

export function parseEpicManifestItem(jsonText: string): {
  displayName?: string;
  installLocation?: string;
  appName?: string;
  catalogItemId?: string;
  appCategories?: string[];
  launchExecutable?: string;
  isNonGame?: boolean;
} | null {
  try {
    const raw = JSON.parse(jsonText) as {
      DisplayName?: string;
      InstallLocation?: string;
      AppName?: string;
      CatalogItemId?: string;
      AppCategories?: string[];
      LaunchExecutable?: string;
      bIsIncompleteInstall?: boolean;
      bIsApplication?: boolean;
      bIsManaged?: boolean;
    };
    if (!raw.DisplayName || !raw.InstallLocation) return null;
    if (raw.bIsIncompleteInstall === true) return null;
    const cats = Array.isArray(raw.AppCategories)
      ? raw.AppCategories.map((c) => String(c).toLowerCase())
      : [];
    const hasGameCategory = cats.includes('games') || cats.includes('game');
    const isOnlyNonGameCat =
      cats.length > 0 && !hasGameCategory && cats.every((c) => EPIC_NON_GAME_CATEGORIES.has(c));
    const isNonGame =
      isOnlyNonGameCat ||
      NON_GAME_NAME_RE.test(raw.DisplayName) ||
      (raw.AppName?.toLowerCase().startsWith('ue_') ?? false);
    return {
      displayName: raw.DisplayName,
      installLocation: raw.InstallLocation,
      appName: raw.AppName,
      catalogItemId: raw.CatalogItemId,
      appCategories: cats,
      launchExecutable: raw.LaunchExecutable,
      isNonGame,
    };
  } catch {
    return null;
  }
}

export function isSteamNonGameEntry(appId?: string, name?: string): boolean {
  if (appId && STEAM_NON_GAME_APP_IDS.has(appId.trim())) return true;
  if (name && NON_GAME_NAME_RE.test(name)) return true;
  return false;
}

/**
 * Multi-signal Unreal Engine 4/5 directory fingerprinter.
 * Never classifies a game as Unreal solely because a `.pak` file is present.
 */
export function fingerprintGameDirectory(rawDir: string): UnrealEngineFingerprint {
  const empty = (
    compatibilityState: UnrealCompatibilityState,
    exclusionReason: string,
    nonUnrealEngine?: string,
    signals: string[] = [],
  ): UnrealEngineFingerprint => ({
    compatibilityState,
    engine: 'Unknown',
    engineVersion: 'Unknown',
    packagingProfile: 'unknown',
    confidenceScore: 0,
    signals,
    hasIoStore: false,
    hasPak: false,
    gameSubfolder: '',
    archiveFormats: [],
    nonUnrealEngine,
    exclusionReason,
  });

  if (!rawDir || !fs.existsSync(rawDir)) {
    return empty('inaccessible', 'Installation folder does not exist or is inaccessible.');
  }

  let topEntries: fs.Dirent[];
  try {
    const stat = fs.statSync(rawDir);
    if (!stat.isDirectory()) {
      return empty('inaccessible', 'Path is not a directory.');
    }
    topEntries = fs.readdirSync(rawDir, { withFileTypes: true });
  } catch {
    return empty('inaccessible', 'Permission denied or folder unreadable.');
  }

  const signals: string[] = [];
  const archiveFormats = new Set<string>();
  let score = 0;
  let hasIoStore = false;
  let hasPak = false;
  let hasUeNamedPak = false;
  let hasLooseLoc = false;
  let gameSubfolder = '';
  let buildMajorVersion: number | undefined;
  let buildVersionText: string | undefined;
  let hasUnitySignal = false;
  let hasGodotSignal = false;
  let hasSourceSignal = false;
  let hasBarePakOutsideContent = false;

  const hasEngineDir = topEntries.some((e) => e.isDirectory() && e.name.toLowerCase() === 'engine');

  for (const entry of topEntries) {
    const lower = entry.name.toLowerCase();
    const full = path.join(rawDir, entry.name);

    if (entry.isFile()) {
      if (lower.endsWith('.uproject')) {
        score += 40;
        signals.push(`uproject:${entry.name}`);
      } else if (lower === 'unityplayer.dll' || lower === 'unitycrashhandler64.exe') {
        hasUnitySignal = true;
      } else if (lower === 'project.godot' || lower.endsWith('.pck')) {
        hasGodotSignal = true;
      } else if (lower === 'gameinfo.txt') {
        hasSourceSignal = true;
      } else if (lower.endsWith('.pak')) {
        hasBarePakOutsideContent = true;
      } else if (/-win64-shipping\.exe$/i.test(entry.name)) {
        score += 45;
        signals.push(`shipping_exe:${entry.name}`);
      }
      continue;
    }

    if (!entry.isDirectory()) continue;

    if (lower.endsWith('_data')) {
      if (
        fs.existsSync(path.join(full, 'Managed')) ||
        fs.existsSync(path.join(full, 'globalgamemanagers')) ||
        fs.existsSync(path.join(full, 'il2cpp_data'))
      ) {
        hasUnitySignal = true;
      }
    }

    if (lower === 'engine') {
      const engineBinThirdParty = path.join(full, 'Binaries', 'ThirdParty');
      const engineConfig = path.join(full, 'Config');
      const enginePrograms = path.join(full, 'Programs');
      const buildVersionPath = path.join(full, 'Build', 'Build.version');

      if (fs.existsSync(buildVersionPath)) {
        try {
          const bv = JSON.parse(fs.readFileSync(buildVersionPath, 'utf-8')) as {
            MajorVersion?: number;
            MinorVersion?: number;
            PatchVersion?: number;
          };
          if (typeof bv.MajorVersion === 'number') {
            buildMajorVersion = bv.MajorVersion;
            buildVersionText = `${bv.MajorVersion}.${bv.MinorVersion ?? 0}.${bv.PatchVersion ?? 0}`;
            score += 50;
            signals.push(`build_version:${buildVersionText}`);
          }
        } catch {
          // ignore malformed Build.version
        }
      }
      if (fs.existsSync(engineBinThirdParty) || fs.existsSync(engineConfig) || fs.existsSync(enginePrograms)) {
        score += 25;
        signals.push('engine_layout');
      }
      continue;
    }

    if (lower === '_commonredist' || lower === 'redist' || lower === 'directx') continue;

    // Inspect potential <Game>/ subtree for UE structure
    const contentDir = path.join(full, 'Content');
    const binariesWin64 = path.join(full, 'Binaries', 'Win64');
    const paksPath = path.join(contentDir, 'Paks');
    const locPath = path.join(contentDir, 'Localization');

    if (fs.existsSync(binariesWin64)) {
      if (hasEngineDir) {
        score += 35;
        signals.push(`ue_binaries:${entry.name}/Binaries/Win64`);
        if (!gameSubfolder) gameSubfolder = entry.name;
      }
      try {
        const binItems = fs.readdirSync(binariesWin64);
        const ship = binItems.find((b) => /-win64-shipping\.exe$/i.test(b));
        if (ship) {
          score += 45;
          signals.push(`shipping_exe:${entry.name}/Binaries/Win64/${ship}`);
          if (!gameSubfolder) gameSubfolder = entry.name;
        }
      } catch {
        // ignore unreadable binaries dir
      }
    }

    if (fs.existsSync(locPath)) {
      hasLooseLoc = true;
      if (hasEngineDir) {
        score += 15;
        signals.push(`loose_localization:${entry.name}/Content/Localization`);
      }
    }

    if (fs.existsSync(paksPath)) {
      if (!gameSubfolder) gameSubfolder = entry.name;
      const pakStack: string[] = [paksPath];
      let inspected = 0;
      while (pakStack.length > 0 && inspected < 400) {
        const dir = pakStack.pop()!;
        let dirEntries: fs.Dirent[];
        try {
          dirEntries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const pf of dirEntries) {
          inspected += 1;
          if (pf.isDirectory()) {
            pakStack.push(path.join(dir, pf.name));
            continue;
          }
          const ext = path.extname(pf.name).toLowerCase();
          if (ext === '.pak') {
            hasPak = true;
            archiveFormats.add('.pak');
            if (UE_PAK_NAME_RE.test(pf.name)) {
              hasUeNamedPak = true;
            }
          } else if (ext === '.utoc' || ext === '.ucas') {
            hasIoStore = true;
            archiveFormats.add(ext);
          }
        }
      }
      if (fs.existsSync(path.join(paksPath, '~mods'))) {
        score += 15;
        signals.push(`ue_mods_dir:${entry.name}/Content/Paks/~mods`);
      }
      if (hasIoStore) {
        score += 35;
        signals.push(`iostore:${entry.name}/Content/Paks`);
      }
      if (hasUeNamedPak) {
        score += 30;
        signals.push(`ue_pak:${entry.name}/Content/Paks`);
      } else if (hasPak && hasEngineDir) {
        score += 20;
        signals.push(`content_pak_with_engine:${entry.name}/Content/Paks`);
      }
    }

    if (fs.existsSync(contentDir)) {
      try {
        const contentItems = fs.readdirSync(contentDir);
        if (contentItems.some((ci) => /^globalshadercache.*\.bin$/i.test(ci))) {
          score += 25;
          signals.push('global_shader_cache');
        }
        if (contentItems.some((ci) => ci.toLowerCase() === 'assetregistry.bin')) {
          score += 25;
          signals.push('asset_registry');
        }
      } catch {
        // ignore
      }
    }
  }

  // Also check root-level subdirectories for Source engine or bare .pak
  if (hasBarePakOutsideContent && score === 0) {
    signals.push('bare_pak_without_ue_layout');
  }
  if (hasUnitySignal) signals.push('unity_markers');
  if (hasGodotSignal) signals.push('godot_markers');
  if (hasSourceSignal) signals.push('source_markers');

  const packagingProfile: UnrealPackagingProfile =
    hasIoStore && hasPak
      ? 'mixed_pak_iostore'
      : hasIoStore
        ? 'iostore'
        : hasPak
          ? 'pak'
          : hasLooseLoc
            ? 'loose'
            : 'unknown';

  const clampedScore = Math.min(100, score);

  if ((hasUnitySignal || hasGodotSignal || hasSourceSignal) && clampedScore < 45) {
    const detectedOther = hasUnitySignal ? 'Unity' : hasGodotSignal ? 'Godot' : 'Source';
    return {
      compatibilityState: 'unsupported_engine',
      engine: 'Unknown',
      engineVersion: detectedOther,
      packagingProfile: 'unknown',
      confidenceScore: 0,
      signals,
      hasIoStore: false,
      hasPak: false,
      gameSubfolder: '',
      archiveFormats: [],
      nonUnrealEngine: detectedOther,
      exclusionReason: `Detected non-Unreal engine (${detectedOther}).`,
    };
  }

  if (clampedScore >= 45) {
    const isUe5 = (buildMajorVersion !== undefined && buildMajorVersion >= 5) || hasIoStore;
    return {
      compatibilityState: isUe5 ? 'verified_ue5' : 'verified_ue4',
      engine: isUe5 ? 'UE5' : 'UE4',
      engineVersion: buildVersionText ?? (isUe5 ? '5.x (IoStore detected)' : '4.x (verified UE layout)'),
      packagingProfile,
      confidenceScore: clampedScore,
      signals,
      hasIoStore,
      hasPak,
      gameSubfolder,
      archiveFormats: Array.from(archiveFormats),
    };
  }

  if (clampedScore >= 20 || (hasEngineDir && hasPak)) {
    return {
      compatibilityState: 'possible_unreal',
      engine: hasIoStore ? 'UE5' : 'Unknown',
      engineVersion: buildVersionText ?? 'Possible Unreal (manual verification)',
      packagingProfile,
      confidenceScore: clampedScore,
      signals,
      hasIoStore,
      hasPak,
      gameSubfolder,
      archiveFormats: Array.from(archiveFormats),
      exclusionReason: 'Insufficient Unreal Engine markers for automatic verification.',
    };
  }

  return {
    compatibilityState: 'unsupported_engine',
    engine: 'Unknown',
    engineVersion: 'Unknown',
    packagingProfile: 'unknown',
    confidenceScore: clampedScore,
    signals,
    hasIoStore: false,
    hasPak: false,
    gameSubfolder: '',
    archiveFormats: Array.from(archiveFormats),
    exclusionReason: hasBarePakOutsideContent
      ? 'Contains a .pak file but no Unreal Engine layout markers.'
      : 'No Unreal Engine 4/5 markers detected.',
  };
}

export function discoverSteamRoots(): string[] {
  const roots = new Set<string>();
  if (process.platform === 'win32') {
    const regPaths = [
      queryWindowsRegistryValue('HKCU\\Software\\Valve\\Steam', 'SteamPath'),
      queryWindowsRegistryValue('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'),
      queryWindowsRegistryValue('HKLM\\SOFTWARE\\Valve\\Steam', 'InstallPath'),
    ];
    for (const rp of regPaths) {
      if (rp) {
        const norm = rp.replace(/\//g, '\\').trim();
        if (norm) roots.add(norm);
      }
    }
    const defaults = [
      'C:\\Program Files (x86)\\Steam',
      'C:\\Program Files\\Steam',
      'D:\\Steam',
      'D:\\SteamLibrary',
      'E:\\SteamLibrary',
      'F:\\SteamLibrary',
    ];
    for (const d of defaults) {
      if (fs.existsSync(d)) roots.add(d);
    }
  }
  return Array.from(roots);
}

export function discoverEpicManifestDirs(): string[] {
  const dirs = new Set<string>();
  if (process.platform === 'win32') {
    const programData = process.env.PROGRAMDATA || 'C:\\ProgramData';
    const candidates = [
      path.join(programData, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests'),
      'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests',
    ];
    const regAppData = queryWindowsRegistryValue(
      'HKLM\\SOFTWARE\\WOW6432Node\\Epic Games\\EpicGamesLauncher',
      'AppDataPath',
    );
    if (regAppData) {
      candidates.push(path.join(regAppData, 'Manifests'));
    }
    for (const c of candidates) {
      if (fs.existsSync(c)) dirs.add(c);
    }
  }
  return Array.from(dirs);
}

export function detectSteamInstallations(): DetectedGameCandidate[] {
  const candidates: DetectedGameCandidate[] = [];
  const seenDirs = new Set<string>();
  const roots = discoverSteamRoots();
  const libraryPaths = new Set<string>();

  for (const root of roots) {
    if (fs.existsSync(root)) libraryPaths.add(root);
    const vdfCandidates = [
      path.join(root, 'steamapps', 'libraryfolders.vdf'),
      path.join(root, 'config', 'libraryfolders.vdf'),
    ];
    for (const vdf of vdfCandidates) {
      if (!fs.existsSync(vdf)) continue;
      try {
        const parsedLibs = parseSteamLibraryFoldersVdf(fs.readFileSync(vdf, 'utf-8'));
        for (const lib of parsedLibs) libraryPaths.add(lib);
      } catch {
        // Skip unreadable VDF
      }
    }
  }

  for (const lib of libraryPaths) {
    const steamapps = path.join(lib, 'steamapps');
    if (!fs.existsSync(steamapps)) continue;
    let files: string[];
    try {
      files = fs.readdirSync(steamapps);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.startsWith('appmanifest_') || !file.endsWith('.acf')) continue;
      try {
        const content = fs.readFileSync(path.join(steamapps, file), 'utf-8');
        const parsed = parseSteamAppManifestAcf(content);
        if (parsed.name && parsed.installDir) {
          if (isSteamNonGameEntry(parsed.appId, parsed.name)) continue;
          const gameDir = path.join(steamapps, 'common', parsed.installDir);
          const normKey = gameDir.toLowerCase();
          if (fs.existsSync(gameDir) && !seenDirs.has(normKey)) {
            seenDirs.add(normKey);
            const fp = fingerprintGameDirectory(gameDir);
            let itemEngine = fp.engine;
            let itemVersion = fp.engineVersion;
            let itemState = fp.compatibilityState;
            let itemScore = fp.confidenceScore;
            let itemSignals = fp.signals;
            let itemReason = fp.exclusionReason;
            if (fp.nonUnrealEngine === 'Unity' || fp.compatibilityState === 'unsupported_engine') {
              const u = detectUnityDirectory(gameDir);
              if (u.engine === 'Unity' && u.confidenceScore >= 40) {
                itemEngine = 'Unity';
                itemVersion = u.engineVersion;
                itemState = 'verified_unity';
                itemScore = u.confidenceScore;
                itemSignals = u.signals;
                itemReason = undefined;
              } else if (u.confidenceScore >= 20) {
                itemEngine = 'Unity';
                itemVersion = u.engineVersion;
                itemState = 'possible_unity';
                itemScore = u.confidenceScore;
                itemSignals = u.signals;
                itemReason = 'Insufficient Unity markers for automatic verification.';
              }
            }
            candidates.push({
              name: parsed.name,
              gameDir,
              platform: 'steam',
              steamAppId: parsed.appId,
              engine: itemEngine,
              engineVersion: itemVersion,
              compatibilityState: itemState,
              packagingProfile: fp.packagingProfile,
              confidenceScore: itemScore,
              detectionSignals: itemSignals,
              exclusionReason: itemReason,
            });
          }
        }
      } catch {
        // Skip unreadable manifest entries
      }
    }
  }
  return candidates.sort((a, b) => a.name.localeCompare(b.name));
}

export function detectEpicInstallations(): DetectedGameCandidate[] {
  const candidates: DetectedGameCandidate[] = [];
  const seenDirs = new Set<string>();
  const manifestDirs = discoverEpicManifestDirs();

  for (const manifestDir of manifestDirs) {
    let files: string[];
    try {
      files = fs.readdirSync(manifestDir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith('.item')) continue;
      try {
        const parsed = parseEpicManifestItem(
          fs.readFileSync(path.join(manifestDir, file), 'utf-8'),
        );
        if (!parsed?.displayName || !parsed.installLocation || parsed.isNonGame) continue;
        const normKey = parsed.installLocation.toLowerCase();
        if (fs.existsSync(parsed.installLocation) && !seenDirs.has(normKey)) {
          seenDirs.add(normKey);
          const fp = fingerprintGameDirectory(parsed.installLocation);
          let itemEngine = fp.engine;
          let itemVersion = fp.engineVersion;
          let itemState = fp.compatibilityState;
          let itemScore = fp.confidenceScore;
          let itemSignals = fp.signals;
          let itemReason = fp.exclusionReason;
          if (fp.nonUnrealEngine === 'Unity' || fp.compatibilityState === 'unsupported_engine') {
            const u = detectUnityDirectory(parsed.installLocation);
            if (u.engine === 'Unity' && u.confidenceScore >= 40) {
              itemEngine = 'Unity';
              itemVersion = u.engineVersion;
              itemState = 'verified_unity';
              itemScore = u.confidenceScore;
              itemSignals = u.signals;
              itemReason = undefined;
            } else if (u.confidenceScore >= 20) {
              itemEngine = 'Unity';
              itemVersion = u.engineVersion;
              itemState = 'possible_unity';
              itemScore = u.confidenceScore;
              itemSignals = u.signals;
              itemReason = 'Insufficient Unity markers for automatic verification.';
            }
          }
          candidates.push({
            name: parsed.displayName,
            gameDir: parsed.installLocation,
            platform: 'epic',
            epicAppName: parsed.appName,
            epicCatalogItemId: parsed.catalogItemId,
            engine: itemEngine,
            engineVersion: itemVersion,
            compatibilityState: itemState,
            packagingProfile: fp.packagingProfile,
            confidenceScore: itemScore,
            detectionSignals: itemSignals,
            exclusionReason: itemReason,
          });
        }
      } catch {
        // Skip malformed manifest
      }
    }
  }
  return candidates.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Filters detected launcher candidates to verified UE4/UE5 installations by default.
 * Uncertain installations (`possible_unreal`) can be opted in explicitly for manual review.
 */
export function filterDetectedUnrealGames(
  candidates: DetectedGameCandidate[],
  options?: { includeUncertain?: boolean },
): DetectedGameCandidate[] {
  return candidates.filter((item) => {
    const state = item.compatibilityState;
    if (state === 'verified_ue4' || state === 'verified_ue5') return true;
    if (options?.includeUncertain && state === 'possible_unreal') return true;
    return false;
  });
}

export function filterDetectedSupportedGames(
  candidates: DetectedGameCandidate[],
  options?: { includeUncertain?: boolean },
): DetectedGameCandidate[] {
  return candidates.filter((item) => {
    const state = item.compatibilityState;
    if (state === 'verified_ue4' || state === 'verified_ue5' || state === 'verified_unity') return true;
    if (options?.includeUncertain && (state === 'possible_unreal' || state === 'possible_unity')) return true;
    return false;
  });
}

export function detectInstalledGames(options?: { includeUncertain?: boolean }): DetectedGameCandidate[] {
  const all = [...detectSteamInstallations(), ...detectEpicInstallations()];
  return filterDetectedSupportedGames(all, options);
}

export function getLauncherInstallShortcuts(): LauncherInstallShortcuts {
  const steamRoots = discoverSteamRoots();
  const steamLibs = new Set<string>();
  for (const root of steamRoots) {
    if (fs.existsSync(path.join(root, 'steamapps', 'common'))) {
      steamLibs.add(path.join(root, 'steamapps', 'common'));
    }
    const vdf = path.join(root, 'steamapps', 'libraryfolders.vdf');
    if (fs.existsSync(vdf)) {
      try {
        for (const lib of parseSteamLibraryFoldersVdf(fs.readFileSync(vdf, 'utf-8'))) {
          const commonDir = path.join(lib, 'steamapps', 'common');
          if (fs.existsSync(commonDir)) steamLibs.add(commonDir);
        }
      } catch {
        // ignore
      }
    }
  }
  const epicManifestDirs = discoverEpicManifestDirs();
  const steamGames = detectSteamInstallations();
  const epicGames = detectEpicInstallations();
  return {
    steamRoots,
    steamLibraries: Array.from(steamLibs),
    epicManifestDirs,
    steamGameCount: steamGames.length,
    epicGameCount: epicGames.length,
  };
}

export function inspectGameDirectory(rawDir: string): Partial<GameProject> {
  const gameDir = assertExistingDirectory(rawDir);
  const topEntries = fs.readdirSync(gameDir, { withFileTypes: true });
  const fp = fingerprintGameDirectory(gameDir);
  let executable = '';
  let antiCheatDetected = false;
  let antiCheatName: string | undefined;

  for (const entry of topEntries) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.exe')) {
      const lower = entry.name.toLowerCase();
      if (!lower.includes('crash') && !lower.includes('unins') && !executable) {
        executable = entry.name;
      }
    }
    for (const ac of ANTI_CHEAT_SIGNATURES) {
      if (ac.markers.some((m) => entry.name.toLowerCase() === m.toLowerCase())) {
        antiCheatDetected = true;
        antiCheatName = ac.name;
      }
    }
  }

  const patchInstallPath = fp.gameSubfolder
    ? path.join(gameDir, fp.gameSubfolder, 'Content', 'Paks', '~mods')
    : '';

  const exes = detectGameExecutables(gameDir);
  const launchExecutablePath = exes.find((c) => c.recommended)?.filePath ?? exes[0]?.filePath;
  if (!executable && exes[0]) {
    executable = exes[0].fileName;
  }

  // Check Unity Engine automatically when folder is not verified Unreal Engine 4/5
  if (fp.compatibilityState !== 'verified_ue4' && fp.compatibilityState !== 'verified_ue5') {
    const unityDet = detectUnityDirectory(gameDir);
    if (unityDet.engine === 'Unity' && unityDet.confidenceScore >= 40) {
      const unityAdapter = new UnityEngineAdapter();
      const unityInspect = unityAdapter.inspect(gameDir);
      return {
        ...unityInspect,
        executable: unityInspect.executable || executable,
        launchExecutablePath: unityInspect.launchExecutablePath ?? launchExecutablePath,
        antiCheatDetected,
        antiCheatName,
        platform: 'manual',
      };
    }
  }

  return {
    name: path.basename(gameDir),
    executable,
    launchExecutablePath,
    engine: fp.engine,
    engineVersion: fp.engineVersion,
    gameDir,
    archiveFormats: fp.archiveFormats,
    antiCheatDetected,
    antiCheatName,
    patchInstallPath,
    patchPathVerified: false,
    platform: 'manual',
    adapterId: 'unreal-engine-4-5',
  };
}

const SKIP_EXE_NAMES = /(crashreport|prereq|ueprereq|vcredist|dxsetup|unins|setup|redist|webview2|dotnet|easyanticheat|battleye)/i;

export function detectGameExecutables(rawDir: string): GameExecutableCandidate[] {
  if (!rawDir || !fs.existsSync(rawDir)) return [];
  const gameDir = assertExistingDirectory(rawDir);
  const found: GameExecutableCandidate[] = [];

  const stack: Array<{ dir: string; depth: number }> = [{ dir: gameDir, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop()!;
    if (depth > 4) continue;
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const item of items) {
      const fullPath = path.join(dir, item.name);
      if (item.isDirectory()) {
        if (item.name === 'Engine' || item.name === '_CommonRedist' || item.name === 'Content') continue;
        stack.push({ dir: fullPath, depth: depth + 1 });
        continue;
      }
      if (!item.isFile() || !item.name.toLowerCase().endsWith('.exe')) continue;
      if (SKIP_EXE_NAMES.test(item.name)) continue;

      const relativePath = path.relative(gameDir, fullPath).replace(/\\/g, '/');
      const isShipping = /-win64-shipping\.exe$/i.test(item.name);
      const isTopLevel = !relativePath.includes('/');
      found.push({
        filePath: fullPath,
        fileName: item.name,
        relativePath,
        recommended: isShipping || isTopLevel,
        reason: isShipping
          ? 'Unreal Engine Win64-Shipping executable'
          : isTopLevel
            ? 'Top-level game launcher executable'
            : 'Discovered binary executable',
      });
    }
  }

  return found.sort((a, b) => {
    if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
    if (a.relativePath.includes('Win64-Shipping') !== b.relativePath.includes('Win64-Shipping')) {
      return a.relativePath.includes('Win64-Shipping') ? -1 : 1;
    }
    return a.relativePath.length - b.relativePath.length;
  });
}

export function launchGameExecutableSafe(params: {
  executablePath: string;
  gameDir?: string;
  patchActive: boolean;
  antiCheatDetected?: boolean;
  antiCheatName?: string;
}): LaunchGameResult {
  const exePath = path.resolve(params.executablePath);
  if (!fs.existsSync(exePath)) {
    return {
      launched: false,
      patchActive: params.patchActive,
      error: `Game executable not found: ${exePath}`,
    };
  }
  if (!fs.statSync(exePath).isFile()) {
    return {
      launched: false,
      patchActive: params.patchActive,
      error: `Selected path is not a file: ${exePath}`,
    };
  }
  if (!exePath.toLowerCase().endsWith('.exe')) {
    return {
      launched: false,
      patchActive: params.patchActive,
      error: 'Only Windows .exe game executables can be launched.',
    };
  }
  if (params.gameDir && fs.existsSync(params.gameDir)) {
    try {
      assertPathInside(params.gameDir, exePath);
    } catch {
      return {
        launched: false,
        patchActive: params.patchActive,
        error: 'Selected executable must reside inside the active game folder.',
      };
    }
  }

  let warning: string | undefined;
  if (!params.patchActive) {
    warning = 'No active patch files detected in the game folder — launching base game.';
  } else if (params.antiCheatDetected) {
    warning = `${params.antiCheatName || 'Anti-Cheat'} was detected; external unsigned patches may be ignored unless launched offline/unprotected.`;
  }

  try {
    const child = spawn(exePath, [], {
      cwd: path.dirname(exePath),
      shell: false,
      detached: true,
      stdio: 'ignore',
    });
    child.on('error', () => {
      // Prevent unhandled async spawn error events from crashing main process
    });
    child.unref();
    return {
      launched: true,
      executablePath: exePath,
      patchActive: params.patchActive,
      warning,
    };
  } catch (err) {
    return {
      launched: false,
      executablePath: exePath,
      patchActive: params.patchActive,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
