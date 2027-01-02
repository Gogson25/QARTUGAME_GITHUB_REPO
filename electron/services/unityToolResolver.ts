/**
 * Centralized resolver for QartuUnityHelper executable and optional `classdata.tpk`.
 * Ensures identical lookup order across main process, analysis worker, Unity adapter,
 * and packaging/dependency checks.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { locateUnityHelperExecutable } from './unityToolchainService.js';

export interface UnityToolingResolution {
  helperExePath: string | null;
  classDataPath: string | null;
  searchDirs: string[];
  searchedLocations: string[];
}

export interface ResolveUnityToolingOptions {
  explicitSearchDirs?: string[];
  toolsDir?: string;
  resourcesPath?: string;
  classDataPath?: string;
  gameDir?: string;
}

function addUniqueDir(list: string[], seen: Set<string>, dir?: string): void {
  if (!dir) return;
  const resolved = path.resolve(dir);
  const key = resolved.toLowerCase();
  if (!seen.has(key)) {
    seen.add(key);
    list.push(resolved);
  }
}

export function resolveUnityHelperTooling(
  options?: ResolveUnityToolingOptions,
): UnityToolingResolution {
  const searchDirs: string[] = [];
  const seen = new Set<string>();

  // 1. Caller-specified explicit overrides (tests, CLI overrides)
  for (const dir of options?.explicitSearchDirs ?? []) {
    addUniqueDir(searchDirs, seen, dir);
  }

  // 2. Managed toolsDir (and default %LOCALAPPDATA%/QartuGame/tools)
  if (options?.toolsDir) {
    addUniqueDir(searchDirs, seen, options.toolsDir);
    addUniqueDir(searchDirs, seen, path.join(options.toolsDir, 'unityhelper'));
  }
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const localTools = path.join(process.env.LOCALAPPDATA, 'QartuGame', 'tools');
    addUniqueDir(searchDirs, seen, localTools);
    addUniqueDir(searchDirs, seen, path.join(localTools, 'unityhelper'));
  } else {
    const homeTools = path.join(os.homedir(), '.qartugame', 'tools');
    addUniqueDir(searchDirs, seen, homeTools);
    addUniqueDir(searchDirs, seen, path.join(homeTools, 'unityhelper'));
  }

  // 3. Packaged Electron extraResources (`process.resourcesPath`)
  const procResourcesPath =
    options?.resourcesPath ?? (process as { resourcesPath?: string }).resourcesPath;
  if (typeof procResourcesPath === 'string' && procResourcesPath.trim()) {
    addUniqueDir(searchDirs, seen, path.join(procResourcesPath, 'tools', 'unityhelper'));
    addUniqueDir(searchDirs, seen, path.join(procResourcesPath, 'tools-bundle', 'unityhelper'));
    addUniqueDir(searchDirs, seen, path.join(procResourcesPath, 'tools'));
  }

  // 4. Local repo / dev / CI staging locations
  addUniqueDir(searchDirs, seen, path.resolve('tools-bundle', 'unityhelper'));
  addUniqueDir(searchDirs, seen, path.resolve('tools-bundle'));

  const ridList = process.platform === 'win32' ? ['win-x64'] : ['linux-x64', 'win-x64'];
  for (const rid of ridList) {
    addUniqueDir(
      searchDirs,
      seen,
      path.resolve('tools', 'QartuUnityHelper', 'bin', 'Release', 'net10.0', rid, 'publish'),
    );
    addUniqueDir(
      searchDirs,
      seen,
      path.resolve('tools', 'QartuUnityHelper', 'bin', 'Release', 'net10.0', rid),
    );
  }
  addUniqueDir(
    searchDirs,
    seen,
    path.resolve('tools', 'QartuUnityHelper', 'bin', 'Release', 'net10.0'),
  );

  const helperExePath = locateUnityHelperExecutable(searchDirs);

  // Locate optional classdata.tpk alongside helper or in tools/project dir
  const classDataCandidates: string[] = [];
  if (options?.classDataPath) {
    classDataCandidates.push(options.classDataPath);
  }
  if (helperExePath) {
    classDataCandidates.push(path.join(path.dirname(helperExePath), 'classdata.tpk'));
  }
  if (options?.gameDir) {
    classDataCandidates.push(path.join(options.gameDir, '.qartugame', 'classdata.tpk'));
  }
  for (const dir of searchDirs) {
    classDataCandidates.push(path.join(dir, 'classdata.tpk'));
  }

  let resolvedClassData: string | null = null;
  for (const cand of classDataCandidates) {
    try {
      if (cand && fs.existsSync(cand) && fs.statSync(cand).isFile()) {
        resolvedClassData = path.resolve(cand);
        break;
      }
    } catch {
      // ignore inaccessible path
    }
  }

  return {
    helperExePath,
    classDataPath: resolvedClassData,
    searchDirs,
    searchedLocations: searchDirs,
  };
}
