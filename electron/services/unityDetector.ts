import fs from 'fs';
import path from 'path';
import {
  buildUnityCapabilityReport,
  UNITY_ADAPTER_VERSION,
} from '../../src/shared/parsers/unity/unityCompatibilityMatrix.js';
import {
  extractUnityVersionFromSerializedHeader,
} from '../../src/shared/parsers/unity/unitySerializedFile.js';
import {
  inspectAddressablesCatalogBinHeader,
  parseAddressablesCatalogJson,
  parseAddressablesSettingsJson,
} from '../../src/shared/parsers/unity/unityAddressables.js';
import type {
  UnityBuildType,
  UnityDetectionResult,
  UnityLocalizationStrategyKind,
  UnityResourceLayout,
  UnityRuntimeType,
} from '../../src/shared/parsers/unity/unityTypes.js';

const SKIP_EXE_NAMES = /(crashhandler|unitycrashhandler|unins|setup|redist|vcredist|dxsetup|easyanticheat|battleye|webview2)/i;

function readPeArchitecture(exePath: string): 'x64' | 'x86' | 'unknown' {
  let fd: number | null = null;
  try {
    fd = fs.openSync(exePath, 'r');
    const dos = Buffer.alloc(64);
    const readDos = fs.readSync(fd, dos, 0, 64, 0);
    if (readDos < 64 || dos[0] !== 0x4d || dos[1] !== 0x5a) return 'unknown';
    const peOffset = dos.readUInt32LE(0x3c);
    const peHdr = Buffer.alloc(6);
    const readPe = fs.readSync(fd, peHdr, 0, 6, peOffset);
    if (readPe < 6 || peHdr.toString('ascii', 0, 4) !== 'PE\0\0') return 'unknown';
    const machine = peHdr.readUInt16LE(4);
    if (machine === 0x8664) return 'x64';
    if (machine === 0x014c) return 'x86';
    return 'unknown';
  } catch {
    return 'unknown';
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close failure
      }
    }
  }
}

function parseUnityProjectVersionTxt(content: string): string | null {
  const m = content.match(/^m_EditorVersion:\s*([^\r\n]+)/m);
  return m ? m[1].trim() : null;
}

function parseUnityVersionNumbers(version: string): { year?: number; major?: number } {
  const m = version.match(/^(\d+)\.(\d+)/);
  if (!m) return {};
  const first = Number(m[1]);
  return {
    major: first,
    year: first >= 2017 ? first : undefined,
  };
}

function hasBundleFilesBounded(dir: string, maxFiles = 600): boolean {
  if (!fs.existsSync(dir)) return false;
  const stack = [dir];
  let seen = 0;
  while (stack.length > 0 && seen < maxFiles) {
    const cur = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      seen += 1;
      if (e.isDirectory()) {
        if (e.name.toLowerCase() === 'node_modules') continue;
        stack.push(path.join(cur, e.name));
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (ext === '.bundle' || ext === '.assetbundle' || ext === '.unity3d') {
          return true;
        }
      }
    }
  }
  return false;
}

function readHeaderBounded(filePath: string, maxBytes = 4096): Uint8Array | null {
  let fd: number | null = null;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) return null;
    const len = Math.min(stat.size, maxBytes);
    const buf = Buffer.alloc(len);
    fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buf, 0, len, 0);
    return buf;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Multi-signal Unity Engine detector covering both Unity Editor projects and
 * compiled Windows player installations (Mono, IL2CPP, traditional _Data,
 * AssetBundles, Addressables, Unity Localization package).
 * Never classifies a directory as Unity from a single filename alone.
 */
export function detectUnityDirectory(rawDir: string): UnityDetectionResult {
  const empty = (): UnityDetectionResult => ({
    gameName: rawDir ? path.basename(rawDir) : 'Unknown',
    engine: 'Unknown',
    engineVersion: 'Unknown',
    confidenceScore: 0,
    buildType: 'unknown',
    runtime: 'unknown',
    targetPlatform: 'unknown',
    architecture: 'unknown',
    resourceLayout: 'unknown',
    mainExecutable: '',
    hasUnityPlayerDll: false,
    hasGameAssemblyDll: false,
    hasGlobalGameManagers: false,
    hasGlobalMetadataDat: false,
    hasManagedDir: false,
    hasMonoBleedingEdge: false,
    hasIl2CppData: false,
    hasStreamingAssets: false,
    hasAddressables: false,
    hasAssetBundles: false,
    hasUnityLocalizationPackage: false,
    discoveredLocalizationSystems: [],
    recommendedStrategy: 'loose_localization_files',
    signals: [],
    limitations: ['Folder does not exist or is unreadable.'],
    supportedOperations: [],
    capabilities: buildUnityCapabilityReport({
      engineVersion: 'Unknown',
      runtime: 'unknown',
      confidenceScore: 0,
      hasAddressables: false,
      hasAssetBundles: false,
      hasLocalizationPackage: false,
    }),
  });

  if (!rawDir || !fs.existsSync(rawDir)) return empty();
  let topEntries: fs.Dirent[];
  try {
    if (!fs.statSync(rawDir).isDirectory()) return empty();
    topEntries = fs.readdirSync(rawDir, { withFileTypes: true });
  } catch {
    return empty();
  }

  const signals: string[] = [];
  const locSystems = new Set<string>();
  let score = 0;
  let engineVersion = 'Unknown';
  let mainExecutable = '';
  let architecture: 'x64' | 'x86' | 'unknown' = 'unknown';

  let hasUnityPlayerDll = false;
  let hasGameAssemblyDll = false;
  let hasMonoBleedingEdge = false;
  let hasGlobalGameManagers = false;
  let hasGlobalMetadataDat = false;
  let hasManagedDir = false;
  let hasIl2CppData = false;
  let hasStreamingAssets = false;
  let hasAddressables = false;
  let hasRemoteAddressables = false;
  let hasAssetBundles = false;
  let hasUnityLocalizationPackage = false;
  let hasTraditionalDataFiles = false;
  let isEditorProject = false;
  let dataDirRelative: string | undefined;

  const topNames = new Map<string, fs.Dirent>();
  for (const e of topEntries) topNames.set(e.name.toLowerCase(), e);

  // 1. Unity Editor project markers
  const hasAssetsDir = topNames.get('assets')?.isDirectory() ?? false;
  const hasProjectSettingsDir = topNames.get('projectsettings')?.isDirectory() ?? false;
  const hasPackagesDir = topNames.get('packages')?.isDirectory() ?? false;

  if (hasAssetsDir && hasProjectSettingsDir) {
    isEditorProject = true;
    score += 45;
    signals.push('unity_editor:Assets+ProjectSettings');
    const pvPath = path.join(rawDir, 'ProjectSettings', 'ProjectVersion.txt');
    if (fs.existsSync(pvPath)) {
      try {
        const pv = parseUnityProjectVersionTxt(fs.readFileSync(pvPath, 'utf-8'));
        if (pv) {
          engineVersion = pv;
          score += 25;
          signals.push(`unity_project_version:${pv}`);
        }
      } catch {
        // ignore unreadable ProjectVersion.txt
      }
    }
    if (hasPackagesDir) {
      const manifestPath = path.join(rawDir, 'Packages', 'manifest.json');
      if (fs.existsSync(manifestPath)) {
        score += 15;
        signals.push('unity_packages_manifest');
        try {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as {
            dependencies?: Record<string, string>;
          };
          const deps = manifest.dependencies ?? {};
          if (deps['com.unity.localization']) {
            hasUnityLocalizationPackage = true;
            locSystems.add('Unity Localization Package');
            signals.push('pkg:com.unity.localization');
          }
          if (deps['com.unity.addressables']) {
            hasAddressables = true;
            locSystems.add('Addressables');
            signals.push('pkg:com.unity.addressables');
          }
          if (deps['com.unity.textmeshpro']) {
            signals.push('pkg:com.unity.textmeshpro');
          }
        } catch {
          // ignore malformed manifest
        }
      }
    }
    if (hasBundleFilesBounded(path.join(rawDir, 'Assets'))) {
      hasAssetBundles = true;
      signals.push('assets_dir_bundles');
    }
    const streamingAssetsEditor = path.join(rawDir, 'Assets', 'StreamingAssets');
    if (fs.existsSync(streamingAssetsEditor)) {
      hasStreamingAssets = true;
      if (fs.existsSync(path.join(streamingAssetsEditor, 'aa'))) {
        hasAddressables = true;
        locSystems.add('Addressables');
      }
    }
  }

  // 2. Compiled Unity standalone player markers
  for (const e of topEntries) {
    const lower = e.name.toLowerCase();
    const full = path.join(rawDir, e.name);
    if (e.isFile()) {
      if (lower === 'unityplayer.dll') {
        hasUnityPlayerDll = true;
        score += 35;
        signals.push('dll:UnityPlayer.dll');
        const arch = readPeArchitecture(full);
        if (arch !== 'unknown') architecture = arch;
      } else if (lower === 'gameassembly.dll') {
        hasGameAssemblyDll = true;
        score += 25;
        signals.push('dll:GameAssembly.dll');
        if (architecture === 'unknown') {
          const arch = readPeArchitecture(full);
          if (arch !== 'unknown') architecture = arch;
        }
      } else if (lower === 'unitycrashhandler64.exe' || lower === 'unitycrashhandler32.exe') {
        score += 10;
        signals.push(`crashhandler:${e.name}`);
        if (architecture === 'unknown') {
          architecture = lower.includes('64') ? 'x64' : 'x86';
        }
      } else if (lower.endsWith('.exe') && !SKIP_EXE_NAMES.test(e.name) && !mainExecutable) {
        mainExecutable = e.name;
      }
    } else if (e.isDirectory()) {
      if (lower === 'monobleedingedge' || lower === 'mono') {
        hasMonoBleedingEdge = true;
        score += 15;
        signals.push(`dir:${e.name}`);
      } else if (lower.endsWith('_data')) {
        const subItems = (() => {
          try {
            return fs.readdirSync(full);
          } catch {
            return [];
          }
        })();
        const subLower = new Set(subItems.map((s) => s.toLowerCase()));
        let dataHits = 0;

        if (subLower.has('globalgamemanagers') || subLower.has('globalgamemanagers.assets')) {
          hasGlobalGameManagers = true;
          hasTraditionalDataFiles = true;
          dataHits += 1;
          score += 25;
          signals.push(`data:globalgamemanagers (${e.name})`);
          const ggmPath = fs.existsSync(path.join(full, 'globalgamemanagers'))
            ? path.join(full, 'globalgamemanagers')
            : path.join(full, 'globalgamemanagers.assets');
          const hdr = readHeaderBounded(ggmPath, 4096);
          if (hdr && engineVersion === 'Unknown') {
            const ver = extractUnityVersionFromSerializedHeader(hdr);
            if (ver) {
              engineVersion = ver;
              signals.push(`unity_version_header:${ver}`);
            }
          }
        }
        if (subLower.has('resources.assets') || subItems.some((s) => /^sharedassets\d+\.assets$/i.test(s))) {
          hasTraditionalDataFiles = true;
          dataHits += 1;
          score += 15;
          signals.push(`data:assets (${e.name})`);
        }
        if (subItems.some((s) => /^level\d+$/i.test(s))) {
          hasTraditionalDataFiles = true;
          dataHits += 1;
          signals.push(`data:levels (${e.name})`);
        }
        if (subLower.has('managed')) {
          hasManagedDir = true;
          dataHits += 1;
          score += 15;
          signals.push(`data:Managed (${e.name})`);
          const managedDir = path.join(full, 'Managed');
          try {
            const dlls = fs.readdirSync(managedDir).map((d) => d.toLowerCase());
            if (dlls.some((d) => d.includes('unity.localization'))) {
              hasUnityLocalizationPackage = true;
              locSystems.add('Unity Localization Package');
              signals.push('managed:Unity.Localization');
            }
            if (dlls.some((d) => d.includes('unity.addressables'))) {
              hasAddressables = true;
              locSystems.add('Addressables');
              signals.push('managed:Unity.Addressables');
            }
            if (dlls.some((d) => d.includes('textmeshpro'))) {
              signals.push('managed:TextMeshPro');
            }
          } catch {
            // ignore
          }
        }
        if (subLower.has('il2cpp_data')) {
          hasIl2CppData = true;
          dataHits += 1;
          score += 15;
          signals.push(`data:il2cpp_data (${e.name})`);
          const metaPath = path.join(full, 'il2cpp_data', 'Metadata', 'global-metadata.dat');
          if (fs.existsSync(metaPath)) {
            hasGlobalMetadataDat = true;
            score += 10;
            signals.push('il2cpp:global-metadata.dat');
          }
        }
        if (subLower.has('streamingassets')) {
          hasStreamingAssets = true;
          const saDir = path.join(full, 'StreamingAssets');
          const aaDir = path.join(saDir, 'aa');
          if (fs.existsSync(aaDir)) {
            hasAddressables = true;
            locSystems.add('Addressables');
            signals.push(`data:StreamingAssets/aa (${e.name})`);
            const settingsPath = path.join(aaDir, 'settings.json');
            if (fs.existsSync(settingsPath)) {
              try {
                const st = parseAddressablesSettingsJson(settingsPath, fs.readFileSync(settingsPath, 'utf-8'));
                if (st.catalogLocations.some((c) => c.isRemote)) hasRemoteAddressables = true;
              } catch {
                // ignore malformed settings.json during quick detect
              }
            }
            const catJsonPath = path.join(aaDir, 'catalog.json');
            const catBinPath = path.join(aaDir, 'catalog.bin');
            if (fs.existsSync(catJsonPath)) {
              signals.push('addressables:catalog.json');
              try {
                const cat = parseAddressablesCatalogJson(catJsonPath, fs.readFileSync(catJsonPath, 'utf-8'));
                if (cat.hasRemoteContent) hasRemoteAddressables = true;
                if (cat.localBundles.length > 0) hasAssetBundles = true;
              } catch {
                // ignore
              }
            } else if (fs.existsSync(catBinPath)) {
              signals.push('addressables:catalog.bin');
              try {
                const cat = inspectAddressablesCatalogBinHeader(catBinPath, fs.readFileSync(catBinPath));
                if (cat.hasRemoteContent) hasRemoteAddressables = true;
                if (cat.localBundles.length > 0) hasAssetBundles = true;
              } catch {
                // ignore
              }
            }
          }
          if (hasBundleFilesBounded(saDir)) {
            hasAssetBundles = true;
            locSystems.add('AssetBundles');
            signals.push(`data:StreamingAssets_bundles (${e.name})`);
          }
        }

        if (dataHits > 0) {
          dataDirRelative = e.name;
          // Prefer exe matching <Name>_Data
          const expectedExe = `${e.name.slice(0, -5)}.exe`.toLowerCase();
          const matchedExe = topEntries.find(
            (te) => te.isFile() && te.name.toLowerCase() === expectedExe,
          );
          if (matchedExe) {
            mainExecutable = matchedExe.name;
            const arch = readPeArchitecture(path.join(rawDir, matchedExe.name));
            if (arch !== 'unknown') architecture = arch;
          }
        }
      }
    }
  }

  // Fallback check: try extracting version from resources.assets if globalgamemanagers wasn't matched
  if (engineVersion === 'Unknown' && dataDirRelative) {
    const resPath = path.join(rawDir, dataDirRelative, 'resources.assets');
    const hdr = readHeaderBounded(resPath, 4096);
    if (hdr) {
      const ver = extractUnityVersionFromSerializedHeader(hdr);
      if (ver) {
        engineVersion = ver;
        signals.push(`unity_version_resources:${ver}`);
      }
    }
  }

  // Never classify as Unity from a single weak indicator alone!
  const clampedScore = Math.min(100, score);
  const independentIndicators = signals.length;
  const isUnity = (clampedScore >= 40 && independentIndicators >= 2) || (isEditorProject && clampedScore >= 45);

  const runtime: UnityRuntimeType = isEditorProject
    ? 'editor'
    : hasGameAssemblyDll || hasIl2CppData || hasGlobalMetadataDat
      ? 'il2cpp'
      : hasManagedDir || hasMonoBleedingEdge
        ? 'mono'
        : 'unknown';

  const buildType: UnityBuildType = isEditorProject
    ? 'editor_project'
    : isUnity
      ? architecture === 'x64'
        ? 'standalone_windows_x64'
        : architecture === 'x86'
          ? 'standalone_windows_x86'
          : 'standalone_windows_unknown_arch'
      : 'unknown';

  const layoutParts = [
    hasAddressables ? 'addressables' : '',
    hasAssetBundles ? 'asset_bundles' : '',
    hasTraditionalDataFiles ? 'traditional_data' : '',
    isEditorProject ? 'editor_assets' : '',
  ].filter(Boolean);

  const resourceLayout: UnityResourceLayout =
    layoutParts.length === 0
      ? 'unknown'
      : layoutParts.length === 1
        ? (layoutParts[0] as UnityResourceLayout)
        : 'mixed';

  if (hasTraditionalDataFiles) locSystems.add('Unity Serialized Data Assets');
  if (hasUnityLocalizationPackage) locSystems.add('Unity Localization Package');
  if (hasAddressables) locSystems.add('Addressables');
  if (hasAssetBundles) locSystems.add('AssetBundles');

  const recommendedStrategy: UnityLocalizationStrategyKind = hasUnityLocalizationPackage
    ? 'unity_localization_string_table'
    : hasAddressables
      ? hasRemoteAddressables && !hasAssetBundles
        ? 'extraction_only_il2cpp_or_remote'
        : 'addressables_bundle_patch'
      : hasAssetBundles
        ? 'asset_bundle_patch'
        : hasTraditionalDataFiles
          ? 'serialized_assets_patch'
          : isEditorProject
            ? 'loose_localization_files'
            : 'loose_localization_files';

  const versionNums = parseUnityVersionNumbers(engineVersion);
  const capabilities = buildUnityCapabilityReport({
    engineVersion,
    runtime,
    confidenceScore: clampedScore,
    hasAddressables,
    hasRemoteAddressables,
    hasAssetBundles,
    hasLocalizationPackage: hasUnityLocalizationPackage,
  });

  const gameName = mainExecutable
    ? path.basename(mainExecutable, path.extname(mainExecutable))
    : dataDirRelative
      ? dataDirRelative.slice(0, -5)
      : path.basename(rawDir);

  return {
    gameName,
    engine: isUnity ? 'Unity' : 'Unknown',
    engineVersion,
    unityMajor: versionNums.major,
    unityYear: versionNums.year,
    confidenceScore: clampedScore,
    buildType,
    runtime,
    targetPlatform: isEditorProject
      ? 'Unity Editor'
      : architecture === 'x64'
        ? 'Windows x64'
        : architecture === 'x86'
          ? 'Windows x86'
          : 'Windows',
    architecture,
    resourceLayout,
    mainExecutable,
    dataDirRelative,
    hasUnityPlayerDll,
    hasGameAssemblyDll,
    hasGlobalGameManagers,
    hasGlobalMetadataDat,
    hasManagedDir,
    hasMonoBleedingEdge,
    hasIl2CppData,
    hasStreamingAssets,
    hasAddressables,
    hasAssetBundles,
    hasUnityLocalizationPackage,
    discoveredLocalizationSystems: Array.from(locSystems),
    recommendedStrategy,
    signals,
    limitations: capabilities.limitations,
    supportedOperations: capabilities.supportedOperations,
    capabilities,
  };
}
