import { execFileSync, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import type {
  GameEngineType,
  GameExecutableCandidate,
  GameProject,
  LaunchGameResult,
  PlatformSource,
} from '../../src/shared/types.js';
import { assertExistingDirectory, assertPathInside } from './pathGuard.js';

export interface DetectedGameCandidate {
  name: string;
  gameDir: string;
  platform: PlatformSource;
  steamAppId?: string;
}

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
} | null {
  try {
    const raw = JSON.parse(jsonText) as {
      DisplayName?: string;
      InstallLocation?: string;
      AppName?: string;
      CatalogItemId?: string;
      bIsIncompleteInstall?: boolean;
    };
    if (!raw.DisplayName || !raw.InstallLocation) return null;
    if (raw.bIsIncompleteInstall === true) return null;
    return {
      displayName: raw.DisplayName,
      installLocation: raw.InstallLocation,
      appName: raw.AppName,
      catalogItemId: raw.CatalogItemId,
    };
  } catch {
    return null;
  }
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
          const gameDir = path.join(steamapps, 'common', parsed.installDir);
          const normKey = gameDir.toLowerCase();
          if (fs.existsSync(gameDir) && !seenDirs.has(normKey)) {
            seenDirs.add(normKey);
            candidates.push({
              name: parsed.name,
              gameDir,
              platform: 'steam',
              steamAppId: parsed.appId,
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
        if (!parsed?.displayName || !parsed.installLocation) continue;
        const normKey = parsed.installLocation.toLowerCase();
        if (fs.existsSync(parsed.installLocation) && !seenDirs.has(normKey)) {
          seenDirs.add(normKey);
          candidates.push({
            name: parsed.displayName,
            gameDir: parsed.installLocation,
            platform: 'epic',
          });
        }
      } catch {
        // Skip malformed manifest
      }
    }
  }
  return candidates.sort((a, b) => a.name.localeCompare(b.name));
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
  const archiveFormats = new Set<string>();
  let executable = '';
  let engine: GameEngineType = 'Unknown';
  let engineVersion = 'Unknown';
  let antiCheatDetected = false;
  let antiCheatName: string | undefined;
  let hasIoStore = false;
  let hasPak = false;
  let gameSubfolder = '';

  for (const entry of topEntries) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.exe')) {
      const lower = entry.name.toLowerCase();
      if (!lower.includes('crash') && !lower.includes('unins') && !executable) {
        executable = entry.name;
      }
    }
    if (entry.isDirectory() && entry.name !== 'Engine' && entry.name !== '_CommonRedist') {
      const paksPath = path.join(gameDir, entry.name, 'Content', 'Paks');
      if (fs.existsSync(paksPath)) {
        gameSubfolder = entry.name;
        const pakStack: string[] = [paksPath];
        while (pakStack.length > 0) {
          const dir = pakStack.pop()!;
          let dirEntries: fs.Dirent[];
          try {
            dirEntries = fs.readdirSync(dir, { withFileTypes: true });
          } catch {
            continue;
          }
          for (const pf of dirEntries) {
            if (pf.isDirectory()) {
              pakStack.push(path.join(dir, pf.name));
              continue;
            }
            const ext = path.extname(pf.name).toLowerCase();
            if (ext === '.pak') {
              hasPak = true;
              archiveFormats.add('.pak');
            }
            if (ext === '.utoc' || ext === '.ucas') {
              hasIoStore = true;
              archiveFormats.add(ext);
            }
          }
        }
      }
    }

    for (const ac of ANTI_CHEAT_SIGNATURES) {
      if (ac.markers.some((m) => entry.name.toLowerCase() === m.toLowerCase())) {
        antiCheatDetected = true;
        antiCheatName = ac.name;
      }
    }
  }

  // Detect UE4 vs UE5 from container formats & Build.version
  if (hasIoStore) {
    engine = 'UE5';
    engineVersion = '5.x (IoStore detected)';
  } else if (hasPak || fs.existsSync(path.join(gameDir, 'Engine'))) {
    engine = 'UE4';
    engineVersion = '4.x (Pak detected)';
  }

  const buildVersionPath = path.join(gameDir, 'Engine', 'Build', 'Build.version');
  if (fs.existsSync(buildVersionPath)) {
    try {
      const bv = JSON.parse(fs.readFileSync(buildVersionPath, 'utf-8')) as {
        MajorVersion?: number;
        MinorVersion?: number;
        PatchVersion?: number;
      };
      if (bv.MajorVersion !== undefined) {
        engine = bv.MajorVersion >= 5 ? 'UE5' : 'UE4';
        engineVersion = `${bv.MajorVersion}.${bv.MinorVersion ?? 0}.${bv.PatchVersion ?? 0}`;
      }
    } catch {
      // Keep heuristic version
    }
  }

  const patchInstallPath = gameSubfolder
    ? path.join(gameDir, gameSubfolder, 'Content', 'Paks', '~mods')
    : '';

  const exes = detectGameExecutables(gameDir);
  const launchExecutablePath = exes.find((c) => c.recommended)?.filePath ?? exes[0]?.filePath;
  if (!executable && exes[0]) {
    executable = exes[0].fileName;
  }

  return {
    name: path.basename(gameDir),
    executable,
    launchExecutablePath,
    engine,
    engineVersion,
    gameDir,
    archiveFormats: Array.from(archiveFormats),
    antiCheatDetected,
    antiCheatName,
    patchInstallPath,
    patchPathVerified: false,
    platform: 'manual',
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
