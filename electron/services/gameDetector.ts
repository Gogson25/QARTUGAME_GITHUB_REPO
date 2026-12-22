import fs from 'fs';
import path from 'path';
import type { GameEngineType, GameProject, PlatformSource } from '../../src/shared/types.js';
import { assertExistingDirectory } from './pathGuard.js';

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

export function detectSteamInstallations(): DetectedGameCandidate[] {
  const candidates: DetectedGameCandidate[] = [];
  const defaultSteamRoots =
    process.platform === 'win32'
      ? ['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary', 'E:\\SteamLibrary']
      : [];

  const libraryPaths = new Set<string>();
  for (const root of defaultSteamRoots) {
    if (fs.existsSync(root)) libraryPaths.add(root);
    const vdf = path.join(root, 'steamapps', 'libraryfolders.vdf');
    if (fs.existsSync(vdf)) {
      const text = fs.readFileSync(vdf, 'utf-8');
      const matches = text.matchAll(/"path"\s+"([^"]+)"/g);
      for (const m of matches) {
        libraryPaths.add(m[1].replace(/\\\\/g, '\\'));
      }
    }
  }

  for (const lib of libraryPaths) {
    const steamapps = path.join(lib, 'steamapps');
    if (!fs.existsSync(steamapps)) continue;
    for (const file of fs.readdirSync(steamapps)) {
      if (!file.startsWith('appmanifest_') || !file.endsWith('.acf')) continue;
      try {
        const content = fs.readFileSync(path.join(steamapps, file), 'utf-8');
        const nameMatch = content.match(/"name"\s+"([^"]+)"/);
        const dirMatch = content.match(/"installdir"\s+"([^"]+)"/);
        const appIdMatch = content.match(/"appid"\s+"(\d+)"/);
        if (nameMatch && dirMatch) {
          const gameDir = path.join(steamapps, 'common', dirMatch[1]);
          if (fs.existsSync(gameDir)) {
            candidates.push({
              name: nameMatch[1],
              gameDir,
              platform: 'steam',
              steamAppId: appIdMatch?.[1],
            });
          }
        }
      } catch {
        // Skip unreadable manifest entries
      }
    }
  }
  return candidates;
}

export function detectEpicInstallations(): DetectedGameCandidate[] {
  const candidates: DetectedGameCandidate[] = [];
  if (process.platform !== 'win32') return candidates;

  const manifestDir = 'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests';
  if (!fs.existsSync(manifestDir)) return candidates;

  for (const file of fs.readdirSync(manifestDir)) {
    if (!file.endsWith('.item')) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(manifestDir, file), 'utf-8')) as {
        DisplayName?: string;
        InstallLocation?: string;
      };
      if (raw.DisplayName && raw.InstallLocation && fs.existsSync(raw.InstallLocation)) {
        candidates.push({
          name: raw.DisplayName,
          gameDir: raw.InstallLocation,
          platform: 'epic',
        });
      }
    } catch {
      // Skip malformed manifest
    }
  }
  return candidates;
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

  return {
    name: path.basename(gameDir),
    executable,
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
