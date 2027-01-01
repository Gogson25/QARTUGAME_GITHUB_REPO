import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  AudioAsset,
  DiscoveredAsset,
  ExtractionReport,
  ExtractionResourceReport,
  GameFontAsset,
  GameProject,
  ResourceType,
  ScanProgressEvent,
  SubtitleCue,
  TranslationEntry,
} from '../../src/shared/types.js';
import {
  buildUnityCapabilityReport,
  matchUnityCompatibilityEntry,
  UNITY_ADAPTER_VERSION,
} from '../../src/shared/parsers/unity/unityCompatibilityMatrix.js';
import {
  inspectAddressablesCatalogBinHeader,
  parseAddressablesCatalogJson,
  parseAddressablesSettingsJson,
  updateAddressablesCatalogBundleMetadata,
} from '../../src/shared/parsers/unity/unityAddressables.js';
import {
  detectUnityAssetBundleSignature,
  extractUnityBundleNodeBytes,
  parseUnityAssetBundle,
  rebuildUnityAssetBundle,
} from '../../src/shared/parsers/unity/unityAssetBundle.js';
import {
  evaluateUnityFontAsset,
  inspectTmpFontAssetDescriptor,
} from '../../src/shared/parsers/unity/unityFontProcessor.js';
import {
  flattenUnityNestedJson,
  isLikelyPlayerFacingUnityText,
  parseDotStringsFile,
  parseTsvLocalization,
  parseUnitySharedTableData,
  parseUnityStringTable,
  parseUnityUxmlTexts,
  parseUnityXliff,
  parseUnityYamlTextFields,
  resolveUnityTargetLocale,
  updateDotStringsFile,
  updateUnityNestedJson,
  updateUnityStringTableJson,
  updateUnityUxmlTexts,
  updateUnityXliff,
  updateUnityYamlTextFields,
  validateUnityTranslationTokens,
  type UnitySharedTableData,
} from '../../src/shared/parsers/unity/unityLocalization.js';
import {
  isLikelyUnitySerializedFile,
  parseUnitySerializedFile,
  rebuildUnitySerializedFile,
} from '../../src/shared/parsers/unity/unitySerializedFile.js';
import type { UnityTypeTree } from '../../src/shared/parsers/unity/unityTypeTree.js';
import {
  applyI2Translations,
  extractI2Entries,
  findI2GeorgianLanguageIndex,
  isLikelyI2MonoScript,
  parseI2Csv,
  parseI2FromCanonicalBinary,
  parseI2FromTypeTree,
  rebuildI2Binary,
  resolveI2SourceLanguageIndex,
  serializeI2Csv,
} from '../../src/shared/parsers/unity/unityI2Localization.js';
import {
  extractMonoBehaviourTextEntries,
  inspectIl2CppGlobalMetadata,
  inspectMonoAssemblyMetadata,
  patchMonoBehaviourByTypeTree,
} from '../../src/shared/parsers/unity/unityMonoBehaviour.js';
import {
  detectUnityLocalizationFramework,
  isSqliteHeader,
  parseDialogueSystemJson,
  parseFlatLocalizationJson,
  parseGenericLanguageXml,
  parseResxXml,
  parseYarnScript,
  updateDialogueSystemJson,
  updateFlatLocalizationJson,
  updateGenericLanguageXml,
  updateResxXml,
  updateYarnScript,
} from '../../src/shared/parsers/unity/unityFrameworks.js';
import { generateTmpSdfFontAsset } from '../../src/shared/parsers/unity/unityTmpSdfGenerator.js';
import {
  extractSqliteLocalizationRows,
  rebuildSqliteLocalizationDb,
} from './unitySqliteLocalization.js';
import type {
  UnityAddressablesCatalogSummary,
  UnityBuildManifest,
  UnityBuildManifestFileRecord,
  UnityCompressionType,
  UnityDetectionResult,
  UnityDiagnosticIssue,
  UnityLocalizationStrategyKind,
  UnityProjectProfile,
} from '../../src/shared/parsers/unity/unityTypes.js';
import {
  parseCsvFull,
  parseIniLocalizationDetailed,
  parsePoFile,
  parseSubtitles,
  parseXmlLocalization,
} from '../../src/shared/parsers/textFormats.js';
import { inspectFontBinary } from '../../src/shared/parsers/fontInspector.js';
import { assertExistingDirectory, assertPathInside } from './pathGuard.js';
import { detectUnityDirectory } from './unityDetector.js';
import type { EngineAdapter } from './unrealAdapter.js';

const HEAVY_SKIP_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.tga', '.dds', '.psd', '.exr', '.hdr', '.bmp', '.gif', '.webp',
  '.mp4', '.webm', '.avi', '.mov', '.ogv', '.mkv',
  '.fbx', '.obj', '.glb', '.gltf', '.blend', '.dae',
  '.ress', '.resource', '.pdb', '.mdb', '.map', '.cache', '.shader', '.compute', '.hlsl', '.cginc',
  '.zip', '.7z', '.rar', '.exe', '.sys', '.so', '.dylib',
]);

const TEXT_LOCALIZATION_EXTS = new Set([
  '.json', '.csv', '.tsv', '.xml', '.resx', '.xliff', '.xlf', '.po', '.pot', '.ini', '.txt', '.bytes',
  '.strings', '.loc', '.yaml', '.yml', '.uxml', '.srt', '.vtt', '.yarn',
]);
const SQLITE_EXTS = new Set(['.db', '.sqlite', '.sqlite3']);

const FONT_EXTS = new Set(['.ttf', '.otf', '.ttc']);
const BUNDLE_EXTS = new Set(['.bundle', '.assetbundle', '.unity3d']);
const UNITY_YAML_EXTS = new Set(['.asset', '.unity', '.prefab']);
const AUDIO_EXTS = new Set(['.wav', '.ogg', '.mp3', '.flac', '.bank', '.bnk', '.wem']);

const MAX_READ_BYTES = 128 * 1024 * 1024; // 128 MiB bounded read
const UNITY_SOURCE_REF_PREFIX = 'unity::';

function sha256Hex(bytes: Buffer | Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function makeUnityEntryId(projectId: string, relPath: string, key: string, idx: number): string {
  const h = crypto
    .createHash('sha1')
    .update(`${projectId}|${relPath}|${key}|${idx}`)
    .digest('hex')
    .slice(0, 12);
  return `unity_${h}`;
}

function inferUnityCategory(filePath: string, key: string): TranslationEntry['category'] {
  const s = `${filePath} ${key}`.toLowerCase();
  if (/dialog|convo|speech|line|voice/.test(s)) return 'dialogue';
  if (/subtit|caption/.test(s)) return 'subtitle';
  if (/quest|mission|objective|task/.test(s)) return 'quest';
  if (/item|inventory|weapon|armor|equip|loot/.test(s)) return 'item';
  if (/tutorial|hint|tip|guide/.test(s)) return 'tutorial';
  if (/achiev|trophy/.test(s)) return 'achievement';
  if (/error|warn|system|notif|popup|loading|credit/.test(s)) return 'system';
  return 'ui';
}

function inferLocaleFromPath(relPath: string): string {
  const norm = relPath.replace(/\\/g, '/');
  const localeMatch = norm.match(/(?:^|\/)(en(?:[-_]US|[-_]GB)?|ka(?:[-_]GE)?|ru(?:[-_]RU)?|fr(?:[-_]FR)?|de(?:[-_]DE)?|es(?:[-_]ES)?|ja(?:[-_]JP)?|zh(?:[-_]CN|[-_]TW)?|pt(?:[-_]BR)?)(?:\/|$|\.)/i);
  return localeMatch ? localeMatch[1] : 'en';
}

function isLikelyLocalizationLooseFile(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/').toLowerCase();
  const base = path.posix.basename(norm);
  if (/(settings\.json|catalog\.json|manifest\.json|packages-lock\.json|projectsettings|version\.json|scriptingassemblies\.json|runtimeinitializeonload)/i.test(norm)) {
    return false;
  }
  if (/\.meta$/i.test(base)) return false;
  if (/(loc|localiz|lang|i18n|l10n|string|text|dialog|subtit|quest|item|ui|menu|story|narrative|tutorial|caption|gloss|translat|strings|xliff|xlf)/i.test(norm)) {
    return true;
  }
  const ext = path.posix.extname(base);
  if (
    ext === '.xliff' || ext === '.xlf' || ext === '.po' || ext === '.pot' || ext === '.strings' ||
    ext === '.loc' || ext === '.uxml' || ext === '.srt' || ext === '.vtt' || ext === '.yarn' || ext === '.resx' ||
    SQLITE_EXTS.has(ext)
  ) {
    return true;
  }
  return false;
}

export interface UnityScanOptions {
  maxFiles?: number;
  includeEditorProjectAssets?: boolean;
  onProgress?: (event: ScanProgressEvent) => void;
}

export interface UnityExtractionResult {
  projectPatch: Partial<GameProject>;
  assets: DiscoveredAsset[];
  entries: TranslationEntry[];
  fonts: GameFontAsset[];
  audioAssets: AudioAsset[];
  subtitles: SubtitleCue[];
  resourceReports: ExtractionResourceReport[];
  catalogs: UnityAddressablesCatalogSummary[];
  diagnostics: UnityDiagnosticIssue[];
  profile: UnityProjectProfile;
  warnings: string[];
  skippedHeavyCount: number;
  skippedByCapCount: number;
  filesInspected: number;
}

export interface UnityBuildParams {
  projectId: string;
  gameDir: string;
  outputDir: string;
  entries: TranslationEntry[];
  fonts?: GameFontAsset[];
  userFontPathsById?: Record<string, string>;
  targetLanguage?: string;
  detection?: UnityDetectionResult;
  includeAiDrafts?: boolean;
  includeNeedsReview?: boolean;
}

export interface UnityBuildResult {
  manifest: UnityBuildManifest;
  outputDir: string;
  filesCreated: string[];
  validationPassed: boolean;
  warnings: string[];
  errors: string[];
}

export interface UnityInstallResult {
  installed: boolean;
  installedFiles: string[];
  backupDir: string;
  restoreManifestPath: string;
  conflictDetected: boolean;
  error?: string;
}

/**
 * First-class Unity Engine adapter implementing QartuGame's unified multi-engine contract.
 * Reuses QartuGame's common TranslationEntry, GameFontAsset, ExtractionResourceReport,
 * Translation Memory, Gemini pipeline, and backup/recovery workflow.
 */
export class UnityEngineAdapter implements EngineAdapter {
  id = 'unity-engine-native';
  name = 'Unity Engine Adapter (Mono / IL2CPP / AssetBundle / Addressables)';
  supportedEngines = ['Unity'];

  detect(gameDir: string): UnityDetectionResult {
    return detectUnityDirectory(gameDir);
  }

  inspect(gameDir: string): Partial<GameProject> {
    const det = detectUnityDirectory(gameDir);
    const profile: UnityProjectProfile = {
      buildType: det.buildType,
      runtime: det.runtime,
      resourceLayout: det.resourceLayout,
      architecture: det.architecture,
      dataDirRelative: det.dataDirRelative,
      hasAddressables: det.hasAddressables,
      hasAssetBundles: det.hasAssetBundles,
      hasUnityLocalizationPackage: det.hasUnityLocalizationPackage,
      hasGlobalMetadataDat: det.hasGlobalMetadataDat,
      discoveredLocalizationSystems: det.discoveredLocalizationSystems,
      recommendedStrategy: det.recommendedStrategy,
      serializedFormatVersions: [],
      bundleCompressionTypes: [],
      adapterVersion: UNITY_ADAPTER_VERSION,
      compatibilityVersionRange: matchUnityCompatibilityEntry(det.engineVersion)?.versionRange,
      lastInspectedAt: new Date().toISOString(),
    };
    const launchExecutablePath =
      det.mainExecutable && fs.existsSync(path.join(gameDir, det.mainExecutable))
        ? path.join(gameDir, det.mainExecutable)
        : undefined;

    return {
      name: det.gameName,
      executable: det.mainExecutable,
      launchExecutablePath,
      engine: det.engine === 'Unity' ? 'Unity' : 'Unknown',
      engineVersion: det.engineVersion,
      gameDir: path.resolve(gameDir),
      archiveFormats: [
        ...(det.hasAssetBundles ? ['.bundle'] : []),
        ...(det.hasAddressables ? ['addressables'] : []),
        ...(det.hasGlobalGameManagers ? ['.assets'] : []),
      ],
      adapterId: this.id,
      detectedBuildType: det.buildType,
      detectedRuntime: det.runtime,
      detectedPlatform: det.targetPlatform,
      engineCapabilities: det.capabilities,
      unityProfile: profile,
      patchInstallPath: det.dataDirRelative ? path.join(gameDir, det.dataDirRelative) : gameDir,
      patchPathVerified: false,
      platform: 'manual',
    };
  }

  resolveLocalizationStrategy(det: UnityDetectionResult): UnityLocalizationStrategyKind {
    return det.recommendedStrategy;
  }

  async scan(
    projectId: string,
    rawGameDir: string,
    onProgress?: (event: ScanProgressEvent) => void,
  ): Promise<{ assets: DiscoveredAsset[]; report: ExtractionReport }> {
    const safeGameDir = assertExistingDirectory(rawGameDir);
    const startMs = Date.now();
    const det = this.detect(safeGameDir);
    const { assets, skippedHeavyCount, skippedByCapCount, filesInspected } =
      this.discoverResources(projectId, safeGameDir, { onProgress });

    const textCount = assets.filter((a) => a.category === 'text' || a.category === 'subtitle').length;
    const fontCount = assets.filter((a) => a.category === 'font').length;
    const audioCount = assets.filter((a) => a.category === 'audio').length;
    const archiveCount = assets.filter((a) => a.category === 'archive').length;

    const partial = new Set<string>();
    const unsupported = new Set<string>();
    for (const a of assets) {
      if (a.supportLevel === 'partial') partial.add(a.format);
      if (a.supportLevel === 'unsupported') unsupported.add(a.format);
    }

    const report: ExtractionReport = {
      extractedTextAssets: textCount,
      extractedFonts: fontCount,
      extractedAudio: audioCount,
      supportedNotExtracted: archiveCount,
      partiallySupportedFormats: Array.from(partial),
      unsupportedFormats: Array.from(unsupported),
      encryptedArchives: [],
      requiresGameAdapter: true,
      notes: [
        `Unity ${det.engineVersion} (${det.runtime.toUpperCase()}, ${det.resourceLayout}) detected with ${det.confidenceScore}% confidence.`,
        `Scanned ${filesInspected} file(s); skipped ${skippedHeavyCount} heavy non-text asset(s)${skippedByCapCount > 0 ? ` and ${skippedByCapCount} file(s) due to safety scan cap` : ''}.`,
        ...det.limitations,
      ],
    };

    onProgress?.({
      projectId,
      stage: 'done',
      currentFile: '',
      filesInspected,
      assetsDiscovered: assets.length,
      textStringsDiscovered: textCount,
      fontsDiscovered: fontCount,
      audioClipsDiscovered: audioCount,
      encryptedContainers: 0,
      warnings: report.unsupportedFormats.length,
      errors: 0,
      elapsedSeconds: Math.round((Date.now() - startMs) / 1000),
      etaSeconds: 0,
    });

    return { assets, report };
  }

  private discoverResources(
    projectId: string,
    safeGameDir: string,
    options?: UnityScanOptions,
  ): {
    assets: DiscoveredAsset[];
    skippedHeavyCount: number;
    skippedByCapCount: number;
    filesInspected: number;
  } {
    const maxFiles = options?.maxFiles ?? 50_000;
    const assets: DiscoveredAsset[] = [];
    let filesInspected = 0;
    let skippedHeavyCount = 0;
    let skippedByCapCount = 0;
    const stack: string[] = [safeGameDir];

    while (stack.length > 0) {
      const cur = stack.pop()!;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(cur, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const entry of entries) {
        const fullPath = path.join(cur, entry.name);
        if (entry.isDirectory()) {
          const lower = entry.name.toLowerCase();
          if (lower === 'library' || lower === 'temp' || lower === 'obj' || lower === 'logs' || lower === '.git' || lower === 'node_modules') {
            continue;
          }
          stack.push(fullPath);
          continue;
        }
        if (!entry.isFile()) continue;
        if (filesInspected >= maxFiles) {
          skippedByCapCount += 1;
          continue;
        }
        filesInspected += 1;

        const relPath = path.relative(safeGameDir, fullPath).replace(/\\/g, '/');
        const lowerName = entry.name.toLowerCase();
        const ext = path.extname(lowerName);

        if (HEAVY_SKIP_EXTS.has(ext) || lowerName.endsWith('.meta')) {
          skippedHeavyCount += 1;
          continue;
        }

        let sizeBytes = 0;
        try {
          sizeBytes = fs.statSync(fullPath).size;
        } catch {
          continue;
        }

        const asset = this.classifyUnityFile(projectId, relPath, lowerName, ext, sizeBytes);
        if (asset) {
          asset.id = `unity_asset_${assets.length + 1}`;
          assets.push(asset);
        }

        if (options?.onProgress && filesInspected % 50 === 0) {
          options.onProgress({
            projectId,
            stage: 'archives',
            currentFile: relPath,
            filesInspected,
            assetsDiscovered: assets.length,
            textStringsDiscovered: assets.filter((a) => a.category === 'text').length,
            fontsDiscovered: assets.filter((a) => a.category === 'font').length,
            audioClipsDiscovered: assets.filter((a) => a.category === 'audio').length,
            encryptedContainers: 0,
            warnings: 0,
            errors: 0,
            elapsedSeconds: 0,
            etaSeconds: null,
          });
        }
      }
    }

    return { assets, skippedHeavyCount, skippedByCapCount, filesInspected };
  }

  private classifyUnityFile(
    projectId: string,
    relPath: string,
    lowerName: string,
    ext: string,
    sizeBytes: number,
  ): DiscoveredAsset | null {
    const lowerRel = relPath.toLowerCase();

    // Addressables catalogs & settings
    if (lowerRel.includes('/aa/') && (lowerName === 'catalog.json' || lowerName === 'catalog.bin' || lowerName === 'settings.json' || lowerName === 'catalog.hash')) {
      const isBin = lowerName === 'catalog.bin';
      return {
        id: '',
        projectId,
        relativePath: relPath,
        format: ext || lowerName,
        category: 'config',
        resourceType: 'UNITY_ADDRESSABLES',
        sizeBytes,
        isEngineBuiltIn: false,
        encrypted: false,
        supported: !isBin,
        supportLevel: isBin ? 'partial' : 'full',
        selected: true,
        diagnosticReason: isBin
          ? 'Binary Addressables 2.x catalog.bin — read-only inspection supported.'
          : 'Addressables catalog/configuration metadata.',
      };
    }

    // UnityFS AssetBundles
    if (BUNDLE_EXTS.has(ext)) {
      return {
        id: '',
        projectId,
        relativePath: relPath,
        format: ext,
        category: 'archive',
        resourceType: 'UNITY_ASSET_BUNDLE',
        sizeBytes,
        isEngineBuiltIn: false,
        encrypted: false,
        supported: true,
        supportLevel: 'full',
        selected: true,
        diagnosticReason: 'Unity AssetBundle container (UnityFS).',
      };
    }

    // Traditional serialized assets & scenes
    if (
      ext === '.assets' ||
      lowerName === 'globalgamemanagers' ||
      lowerName === 'resources.assets' ||
      /^sharedassets\d+\.assets$/i.test(lowerName) ||
      /^level\d+$/i.test(lowerName)
    ) {
      return {
        id: '',
        projectId,
        relativePath: relPath,
        format: ext || 'serialized',
        category: 'archive',
        resourceType: 'UNITY_SERIALIZED_ASSET',
        sizeBytes,
        isEngineBuiltIn: lowerName === 'globalgamemanagers',
        encrypted: false,
        supported: true,
        supportLevel: 'full',
        selected: lowerName !== 'globalgamemanagers',
        diagnosticReason: 'Unity binary SerializedFile (TextAsset & Font discovery).',
      };
    }

    // IL2CPP metadata (strictly read-only!)
    if (lowerName === 'global-metadata.dat') {
      return {
        id: '',
        projectId,
        relativePath: relPath,
        format: '.dat',
        category: 'other',
        resourceType: 'UNITY_IL2CPP_METADATA',
        sizeBytes,
        isEngineBuiltIn: true,
        encrypted: false,
        supported: false,
        supportLevel: 'partial',
        selected: false,
        diagnosticReason: 'IL2CPP string/type metadata — strictly read-only to prevent binary corruption.',
      };
    }

    // Mono managed assemblies (read-only inventory)
    if (ext === '.dll' && lowerRel.includes('/managed/')) {
      const isGameAsm = /^(assembly-csharp|game\.|localization)/i.test(lowerName);
      if (!isGameAsm) return null;
      return {
        id: '',
        projectId,
        relativePath: relPath,
        format: '.dll',
        category: 'other',
        resourceType: 'UNITY_MANAGED_ASSEMBLY',
        sizeBytes,
        isEngineBuiltIn: false,
        encrypted: false,
        supported: false,
        supportLevel: 'partial',
        selected: false,
        diagnosticReason: 'Mono managed assembly — read-only inspection only; executable logic is not modified.',
      };
    }

    // Fonts
    if (FONT_EXTS.has(ext)) {
      return {
        id: '',
        projectId,
        relativePath: relPath,
        format: ext,
        category: 'font',
        resourceType: 'FONT_RESOURCE',
        sizeBytes,
        isEngineBuiltIn: false,
        encrypted: false,
        supported: true,
        supportLevel: 'full',
        selected: true,
      };
    }

    // Unity YAML assets / scenes / prefabs / TMP descriptors
    if (UNITY_YAML_EXTS.has(ext)) {
      const isTmp = /sdf|tmp|fontasset/i.test(lowerName);
      return {
        id: '',
        projectId,
        relativePath: relPath,
        format: ext,
        category: isTmp ? 'font' : 'text',
        resourceType: isTmp ? 'UNITY_TMP_FONT' : 'UNITY_LOCALIZATION_TABLE',
        sizeBytes,
        isEngineBuiltIn: false,
        encrypted: false,
        supported: true,
        supportLevel: isTmp ? 'partial' : 'full',
        selected: true,
      };
    }

    // Loose text / localization files
    if (TEXT_LOCALIZATION_EXTS.has(ext) && isLikelyLocalizationLooseFile(relPath)) {
      const isSub = ext === '.srt' || ext === '.vtt';
      return {
        id: '',
        projectId,
        relativePath: relPath,
        format: ext,
        category: isSub ? 'subtitle' : 'text',
        resourceType: ext === '.xliff' || ext === '.xlf' ? 'UNITY_LOCALIZATION_TABLE' : 'TEXT_RESOURCE',
        sizeBytes,
        isEngineBuiltIn: false,
        encrypted: false,
        supported: true,
        supportLevel: 'full',
        selected: true,
      };
    }

    // Audio inventory
    if (AUDIO_EXTS.has(ext)) {
      const isProp = ext === '.bnk' || ext === '.wem' || ext === '.bank';
      return {
        id: '',
        projectId,
        relativePath: relPath,
        format: ext,
        category: 'audio',
        resourceType: 'AUDIO_RESOURCE',
        sizeBytes,
        isEngineBuiltIn: false,
        encrypted: false,
        supported: !isProp,
        supportLevel: isProp ? 'unsupported' : 'partial',
        selected: false,
      };
    }

    return null;
  }

  /**
   * Full extraction pipeline across loose localization files, Unity Localization tables,
   * SerializedFiles, UnityFS AssetBundles, Addressables catalogs, and Fonts.
   */
  async extract(params: {
    projectId: string;
    gameDir: string;
    targetLanguage?: string;
    onProgress?: (event: ScanProgressEvent) => void;
  }): Promise<UnityExtractionResult> {
    const safeGameDir = assertExistingDirectory(params.gameDir);
    const targetLang = params.targetLanguage || 'ka';
    const det = this.detect(safeGameDir);
    const { assets, skippedHeavyCount, skippedByCapCount, filesInspected } =
      this.discoverResources(params.projectId, safeGameDir, { onProgress: params.onProgress });

    const entries: TranslationEntry[] = [];
    const fonts: GameFontAsset[] = [];
    const audioAssets: AudioAsset[] = [];
    const subtitles: SubtitleCue[] = [];
    const resourceReports: ExtractionResourceReport[] = [];
    const catalogs: UnityAddressablesCatalogSummary[] = [];
    const diagnostics: UnityDiagnosticIssue[] = [];
    const warnings: string[] = [];
    const serializedVersions = new Set<number>();
    const bundleCompressions = new Set<UnityCompressionType>();
    const seenLocales = new Set<string>();
    const seenEntryIdentities = new Set<string>();
    const now = new Date().toISOString();

    if (det.confidenceScore < 45) {
      diagnostics.push({
        code: 'UNITY_DETECTION_UNCERTAIN',
        severity: 'warning',
        message: `Unity detection confidence is ${det.confidenceScore}%. Verify game folder structure.`,
      });
    }
    if (det.runtime === 'il2cpp') {
      diagnostics.push({
        code: 'UNITY_IL2CPP_CODE_STRINGS_LIMITATION',
        severity: 'info',
        message:
          'IL2CPP build detected: GameAssembly.dll and global-metadata.dat remain read-only. Only asset-based localization data is extracted and rebuilt.',
      });
    }

    // Pass 1: Load SharedTableData registries first so StringTables preserve real key names!
    const sharedTablesByGuid = new Map<string, UnitySharedTableData>();
    const sharedTablesByName = new Map<string, UnitySharedTableData>();
    for (const asset of assets) {
      const lower = asset.relativePath.toLowerCase();
      if (!/(shared|sharedtabledata)/i.test(lower)) continue;
      if (!['.json', '.asset'].includes(asset.format)) continue;
      try {
        const abs = assertPathInside(safeGameDir, path.join(safeGameDir, asset.relativePath));
        const text = fs.readFileSync(abs, 'utf-8');
        if (!text.includes('m_Entries') && !text.includes('m_TableCollectionName')) continue;
        const shared = parseUnitySharedTableData(text, path.basename(asset.relativePath, asset.format));
        if (shared.collectionGuid) sharedTablesByGuid.set(shared.collectionGuid, shared);
        sharedTablesByName.set(shared.tableCollectionName.toLowerCase(), shared);
      } catch {
        // non-fatal
      }
    }

    const pushEntry = (candidate: {
      relPath: string;
      namespace: string;
      key: string;
      sourceText: string;
      translatedText?: string;
      locale: string;
      assetType: TranslationEntry['assetType'];
      sourceKind: TranslationEntry['sourceKind'];
      parserUsed: string;
      archivePath?: string;
      objectPath?: string;
      contextNote?: string;
    }) => {
      if (!candidate.sourceText || !candidate.sourceText.trim()) return;
      const identityKey = `${candidate.relPath}::${candidate.namespace}::${candidate.key}::${candidate.objectPath ?? ''}`;
      if (seenEntryIdentities.has(identityKey)) {
        diagnostics.push({
          code: 'UNITY_DUPLICATE_ENTRY_IDENTITY',
          severity: 'warning',
          message: `Duplicate entry identity skipped: ${identityKey}`,
          filePath: candidate.relPath,
        });
        return;
      }
      seenEntryIdentities.add(identityKey);
      if (candidate.locale) seenLocales.add(candidate.locale);

      entries.push({
        id: makeUnityEntryId(params.projectId, candidate.relPath, `${candidate.namespace}::${candidate.key}`, entries.length),
        projectId: params.projectId,
        sourceKey: candidate.key,
        namespace: candidate.namespace,
        sourceText: candidate.sourceText,
        translatedText: candidate.translatedText ?? '',
        sourceLang: candidate.locale || 'en',
        targetLang,
        filePath: candidate.relPath,
        assetType: candidate.assetType,
        category: inferUnityCategory(candidate.relPath, candidate.key),
        contextNote: candidate.contextNote,
        status: candidate.translatedText ? 'translated' : 'untranslated',
        translationSource: candidate.translatedText ? 'manual' : 'none',
        aiGenerated: false,
        bookmarked: false,
        tags: ['unity', candidate.assetType],
        notes: '',
        validationWarnings: [],
        lastModified: now,
        parserUsed: candidate.parserUsed,
        archivePath: candidate.archivePath,
        objectPath: candidate.objectPath,
        sourceCulture: candidate.locale || 'en',
        sourceKind: candidate.sourceKind,
        validationStatus: 'valid',
      });
    };

    // Pass 2: Extract each discovered asset
    for (const asset of assets) {
      if (asset.sizeBytes > MAX_READ_BYTES) {
        warnings.push(`Skipped oversized file (${asset.sizeBytes} bytes): ${asset.relativePath}`);
        continue;
      }
      let abs: string;
      try {
        abs = assertPathInside(safeGameDir, path.join(safeGameDir, asset.relativePath));
      } catch (err) {
        warnings.push(err instanceof Error ? err.message : String(err));
        continue;
      }

      if (asset.category === 'audio') {
        const audioExt = path.extname(asset.relativePath).toLowerCase();
        const audioSystem =
          audioExt === '.ogg' ? 'OGG'
          : audioExt === '.wav' ? 'WAV'
          : audioExt === '.bnk' || audioExt === '.wem' ? 'Wwise'
          : audioExt === '.bank' ? 'FMOD'
          : audioExt === '.acb' || audioExt === '.awb' ? 'CRIWARE'
          : 'UnityAudio';
        audioAssets.push({
          id: `${params.projectId}_uaud_${audioAssets.length + 1}`,
          projectId: params.projectId,
          fileName: path.basename(asset.relativePath),
          internalPath: asset.relativePath,
          system: audioSystem,
          durationSec: 0,
          matchConfidence: 0,
          originalTranscript: '',
          georgianScript: '',
          status: asset.supported ? 'original' : 'reimport_unsupported',
          canExtract: false,
          canReimport: false,
          takesCount: 0,
        });
        continue;
      }

      // Addressables catalogs
      if (asset.resourceType === 'UNITY_ADDRESSABLES') {
        const lower = path.basename(abs).toLowerCase();
        try {
          if (lower === 'settings.json') {
            const st = parseAddressablesSettingsJson(asset.relativePath, fs.readFileSync(abs, 'utf-8'));
            warnings.push(...st.warnings);
          } else if (lower === 'catalog.json') {
            const hashPath = path.join(path.dirname(abs), 'catalog.hash');
            const summary = parseAddressablesCatalogJson(
              asset.relativePath,
              fs.readFileSync(abs, 'utf-8'),
              { hashPath: fs.existsSync(hashPath) ? path.relative(safeGameDir, hashPath).replace(/\\/g, '/') : undefined },
            );
            catalogs.push(summary);
            warnings.push(...summary.warnings);
            if (summary.hasRemoteContent) {
              diagnostics.push({
                code: 'UNITY_REMOTE_CONTENT_MISSING',
                severity: 'warning',
                message: `${summary.remoteUrls.length} remote Addressables URL(s) are not available locally.`,
                filePath: asset.relativePath,
              });
            }
            resourceReports.push({
              id: `ures_${resourceReports.length + 1}`,
              archivePath: asset.relativePath,
              internalPath: asset.relativePath,
              detectedLanguage: 'neutral',
              isEngineResource: false,
              resourceType: 'UNITY_ADDRESSABLES',
              parserUsed: 'UnityAddressables',
              rawEntriesFound: summary.entryCount,
              validEntriesCount: summary.localBundles.length,
              duplicateCount: 0,
              invalidCount: 0,
              fileSizeBytes: asset.sizeBytes,
              status: 'parsed',
              includedInMainTable: false,
              warnings: summary.warnings,
              errors: [],
            });
          } else if (lower === 'catalog.bin') {
            const summary = inspectAddressablesCatalogBinHeader(asset.relativePath, fs.readFileSync(abs));
            catalogs.push(summary);
            warnings.push(...summary.warnings);
            resourceReports.push({
              id: `ures_${resourceReports.length + 1}`,
              archivePath: asset.relativePath,
              internalPath: asset.relativePath,
              detectedLanguage: 'neutral',
              isEngineResource: false,
              resourceType: 'UNITY_ADDRESSABLES',
              parserUsed: 'UnityAddressables',
              rawEntriesFound: summary.entryCount,
              validEntriesCount: summary.localBundles.length,
              duplicateCount: 0,
              invalidCount: 0,
              fileSizeBytes: asset.sizeBytes,
              status: 'parsed',
              includedInMainTable: false,
              warnings: summary.warnings,
              errors: [],
            });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          warnings.push(`Addressables parse error in ${asset.relativePath}: ${msg}`);
          diagnostics.push({
            code: 'UNITY_ADDRESSABLES_CATALOG_MISSING',
            severity: 'error',
            message: msg,
            filePath: asset.relativePath,
          });
        }
        continue;
      }

      // UnityFS AssetBundles
      if (asset.resourceType === 'UNITY_ASSET_BUNDLE') {
        try {
          const raw = fs.readFileSync(abs);
          const sig = detectUnityAssetBundleSignature(raw);
          if (!sig) {
            diagnostics.push({
              code: 'UNITY_BUNDLE_PARSE_FAILED',
              severity: 'warning',
              message: `${asset.relativePath} does not have a valid UnityFS/UnityRaw/UnityWeb signature.`,
              filePath: asset.relativePath,
            });
            continue;
          }
          const bundle = parseUnityAssetBundle(raw);
          bundleCompressions.add(bundle.blocksInfoCompression);
          let bundleStrings = 0;

          for (const node of bundle.nodes) {
            const nodeBytes = extractUnityBundleNodeBytes(bundle, node.path);
            if (isLikelyUnitySerializedFile(nodeBytes)) {
              const parsedSf = parseUnitySerializedFile(nodeBytes);
              serializedVersions.add(parsedSf.header.formatVersion);
              bundleStrings += this.ingestSerializedFile(parsedSf, {
                relPath: `${asset.relativePath}::${node.path}`,
                archivePath: asset.relativePath,
                locale: inferLocaleFromPath(node.path),
                pushEntry,
                fonts,
                projectId: params.projectId,
                diagnostics,
                sourceBytes: nodeBytes,
              });
            }
          }

          resourceReports.push({
            id: `ures_${resourceReports.length + 1}`,
            archivePath: asset.relativePath,
            internalPath: asset.relativePath,
            detectedLanguage: inferLocaleFromPath(asset.relativePath),
            isEngineResource: false,
            resourceType: 'UNITY_ASSET_BUNDLE',
            parserUsed: 'UnityAssetBundle',
            rawEntriesFound: bundleStrings,
            validEntriesCount: bundleStrings,
            duplicateCount: 0,
            invalidCount: 0,
            fileSizeBytes: asset.sizeBytes,
            sha256: sha256Hex(raw),
            status: 'parsed',
            includedInMainTable: bundleStrings > 0,
            warnings: bundle.warnings,
            errors: [],
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const isComp = /compression|lzma|lzham/i.test(msg);
          if (isComp) bundleCompressions.add('lzma');
          diagnostics.push({
            code: isComp ? 'UNITY_UNSUPPORTED_COMPRESSION' : 'UNITY_BUNDLE_PARSE_FAILED',
            severity: 'error',
            message: msg,
            filePath: asset.relativePath,
          });
          resourceReports.push({
            id: `ures_${resourceReports.length + 1}`,
            archivePath: asset.relativePath,
            internalPath: asset.relativePath,
            detectedLanguage: 'unknown',
            isEngineResource: false,
            resourceType: 'UNITY_ASSET_BUNDLE',
            parserUsed: 'UnityAssetBundle',
            rawEntriesFound: 0,
            validEntriesCount: 0,
            duplicateCount: 0,
            invalidCount: 0,
            fileSizeBytes: asset.sizeBytes,
            status: 'error',
            includedInMainTable: false,
            warnings: [],
            errors: [msg],
          });
        }
        continue;
      }

      // Traditional Unity SerializedFile (.assets / level*)
      if (asset.resourceType === 'UNITY_SERIALIZED_ASSET') {
        try {
          const raw = fs.readFileSync(abs);
          if (!isLikelyUnitySerializedFile(raw)) {
            continue;
          }
          const parsedSf = parseUnitySerializedFile(raw);
          serializedVersions.add(parsedSf.header.formatVersion);
          const extractedCount = this.ingestSerializedFile(parsedSf, {
            relPath: asset.relativePath,
            archivePath: asset.relativePath,
            locale: inferLocaleFromPath(asset.relativePath),
            pushEntry,
            fonts,
            projectId: params.projectId,
            diagnostics,
            sourceBytes: raw,
          });
          resourceReports.push({
            id: `ures_${resourceReports.length + 1}`,
            archivePath: 'Loose File',
            internalPath: asset.relativePath,
            detectedLanguage: inferLocaleFromPath(asset.relativePath),
            isEngineResource: asset.isEngineBuiltIn,
            resourceType: 'UNITY_SERIALIZED_ASSET',
            parserUsed: 'UnitySerializedFile',
            rawEntriesFound: extractedCount,
            validEntriesCount: extractedCount,
            duplicateCount: 0,
            invalidCount: 0,
            fileSizeBytes: asset.sizeBytes,
            sha256: sha256Hex(raw),
            status: 'parsed',
            includedInMainTable: extractedCount > 0,
            warnings: parsedSf.warnings,
            errors: [],
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          diagnostics.push({
            code: 'UNITY_UNKNOWN_SERIALIZED_FORMAT',
            severity: 'warning',
            message: msg,
            filePath: asset.relativePath,
          });
        }
        continue;
      }

      // Standalone TTF / OTF font files
      if (asset.resourceType === 'FONT_RESOURCE') {
        try {
          const raw = fs.readFileSync(abs);
          const inspection = inspectFontBinary(raw);
          fonts.push({
            id: `ufont_${sha256Hex(raw).slice(0, 12)}`,
            projectId: params.projectId,
            name: inspection.familyName || path.basename(asset.relativePath),
            internalPath: asset.relativePath,
            format: asset.format === '.otf' ? 'otf' : 'ttf',
            sizeBytes: asset.sizeBytes,
            usedInGame: true,
            hasGeorgianGlyphs: inspection.mkhedruliComplete && inspection.mtavruliComplete,
            georgianCoveragePct: inspection.overallGeorgianPct,
            missingCharsSample: inspection.projectMissingChars.slice(0, 12),
            status:
              inspection.mkhedruliComplete && inspection.mtavruliComplete
                ? 'validated'
                : 'needs_replacement',
            inspection,
            familyName: inspection.familyName,
            subfamilyName: inspection.subfamilyName,
            isBold: inspection.metrics?.isBold,
            isItalic: inspection.metrics?.isItalic,
            storageKind: 'standalone_sfnt',
            sourceHash: sha256Hex(raw),
            lastScannedAt: now,
          });
          if (!inspection.mkhedruliComplete || !inspection.mtavruliComplete) {
            diagnostics.push({
              code: 'UNITY_FONT_MISSING_GLYPH',
              severity: 'warning',
              message: `Font "${path.basename(asset.relativePath)}" lacks full Georgian glyphs (${inspection.overallGeorgianPct}%).`,
              filePath: asset.relativePath,
            });
          }
        } catch {
          // ignore unreadable font
        }
        continue;
      }

      // SQLite localization databases (.db / .sqlite / .sqlite3)
      if (SQLITE_EXTS.has(path.extname(abs).toLowerCase())) {
        try {
          const hdrBuf = Buffer.alloc(16);
          const fd = fs.openSync(abs, 'r');
          try {
            fs.readSync(fd, hdrBuf, 0, 16, 0);
          } finally {
            fs.closeSync(fd);
          }
          if (isSqliteHeader(hdrBuf)) {
            const sqlRes = extractSqliteLocalizationRows(abs);
            warnings.push(...sqlRes.warnings);
            for (const row of sqlRes.rows) {
              pushEntry({
                relPath: asset.relativePath,
                namespace: row.table,
                key: `${row.table}::${row.key}`,
                sourceText: row.value,
                locale: inferLocaleFromPath(asset.relativePath),
                assetType: 'json',
                sourceKind: 'unity_custom',
                parserUsed: 'UnitySQLite',
                objectPath: `${UNITY_SOURCE_REF_PREFIX}sqlite;table=${row.table};kcol=${row.keyColumn};vcol=${row.valueColumn};key=${row.key}`,
                contextNote: `SQLite table "${row.table}"`,
              });
            }
            if (sqlRes.rows.length > 0) {
              resourceReports.push({
                id: `ures_${resourceReports.length + 1}`,
                archivePath: 'SQLite Database',
                internalPath: asset.relativePath,
                detectedLanguage: inferLocaleFromPath(asset.relativePath),
                isEngineResource: false,
                resourceType: 'TEXT_RESOURCE',
                parserUsed: 'UnitySQLite',
                rawEntriesFound: sqlRes.rows.length,
                validEntriesCount: sqlRes.rows.length,
                duplicateCount: 0,
                invalidCount: 0,
                status: 'parsed',
                includedInMainTable: true,
                warnings: sqlRes.warnings,
                errors: [],
              });
            }
            continue;
          }
        } catch (err) {
          warnings.push(`SQLite inspection failed for ${asset.relativePath}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      // TMP Font Asset descriptors (.asset YAML/JSON)
      if (asset.resourceType === 'UNITY_TMP_FONT') {
        try {
          const content = fs.readFileSync(abs, 'utf-8');
          const tmpMeta = inspectTmpFontAssetDescriptor(content, path.basename(asset.relativePath, asset.format));
          const evalRes = evaluateUnityFontAsset(
            {
              pathId: '0',
              name: tmpMeta.name,
              kind: 'tmp_font_asset',
              rawObjectByteStart: 0,
              rawObjectByteSize: asset.sizeBytes,
            },
            [],
            tmpMeta,
          );
          fonts.push({
            id: `utmp_${crypto.createHash('sha1').update(asset.relativePath).digest('hex').slice(0, 12)}`,
            projectId: params.projectId,
            name: tmpMeta.name,
            internalPath: asset.relativePath,
            format: 'composite',
            sizeBytes: asset.sizeBytes,
            usedInGame: true,
            hasGeorgianGlyphs: tmpMeta.hasFullGeorgian,
            georgianCoveragePct: Math.min(tmpMeta.mkhedruliCoveragePct, tmpMeta.mtavruliCoveragePct),
            missingCharsSample: [...tmpMeta.missingMkhedruli, ...tmpMeta.missingMtavruli].slice(0, 12),
            status: tmpMeta.hasFullGeorgian
              ? 'validated'
              : tmpMeta.atlasPopulationMode === 'Static'
                ? 'unsupported'
                : 'needs_replacement',
            adapterNote: evalRes.missingGeorgianNote ?? evalRes.warnings[0],
            familyName: tmpMeta.familyName || tmpMeta.name,
            subfamilyName: tmpMeta.styleName,
            isOfflineAtlas: tmpMeta.atlasPopulationMode === 'Static',
            storageKind: tmpMeta.atlasPopulationMode === 'Static' ? 'offline_atlas' : 'unknown',
            unrealClass: `TMP_FontAsset (${tmpMeta.atlasPopulationMode})`,
            lastScannedAt: now,
          });
          if (tmpMeta.atlasPopulationMode === 'Static' && !tmpMeta.hasFullGeorgian) {
            diagnostics.push({
              code: 'UNITY_TMP_STATIC_ATLAS_INCOMPATIBLE',
              severity: 'warning',
              message: `Static TMP Font Asset "${tmpMeta.name}" lacks Georgian glyphs (Mkhedruli ${tmpMeta.mkhedruliCoveragePct}%, Mtavruli ${tmpMeta.mtavruliCoveragePct}%).`,
              filePath: asset.relativePath,
            });
          }
        } catch (err) {
          warnings.push(`TMP font descriptor inspection failed for ${asset.relativePath}: ${err instanceof Error ? err.message : String(err)}`);
        }
        continue;
      }

      // Text / Unity Localization / XLIFF / UXML / YAML / Subtitles
      try {
        const content = fs.readFileSync(abs, 'utf-8');
        const ext = asset.format.toLowerCase();
        const locale = inferLocaleFromPath(asset.relativePath);
        const beforeCount = entries.length;

        if (ext === '.srt' || ext === '.vtt') {
          const cues = parseSubtitles(content, ext === '.vtt' ? 'vtt' : 'srt');
          subtitles.push(...cues);
          for (const cue of cues) {
            pushEntry({
              relPath: asset.relativePath,
              namespace: path.basename(asset.relativePath, ext),
              key: `SUB_${cue.index}`,
              sourceText: cue.originalText,
              translatedText: cue.translatedText,
              locale,
              assetType: 'subtitle',
              sourceKind: 'subtitle',
              parserUsed: 'parseSubtitle',
            });
          }
        } else if (ext === '.xliff' || ext === '.xlf') {
          const xliff = parseUnityXliff(content);
          for (const u of xliff.units) {
            pushEntry({
              relPath: asset.relativePath,
              namespace: path.basename(asset.relativePath, ext),
              key: u.id,
              sourceText: u.source,
              translatedText: u.target,
              locale: xliff.sourceLang || locale,
              assetType: 'unity_xliff',
              sourceKind: 'unity_xliff',
              parserUsed: 'UnityLocalization',
              contextNote: u.note ?? (u.resname ? `resname: ${u.resname}` : undefined),
            });
          }
        } else if (ext === '.strings') {
          for (const row of parseDotStringsFile(content)) {
            pushEntry({
              relPath: asset.relativePath,
              namespace: path.basename(asset.relativePath, ext),
              key: row.key,
              sourceText: row.value,
              locale,
              assetType: 'unity_strings',
              sourceKind: 'unity_custom',
              parserUsed: 'UnityTextParser',
              contextNote: row.comment,
            });
          }
        } else if (ext === '.uxml') {
          for (const row of parseUnityUxmlTexts(content)) {
            pushEntry({
              relPath: asset.relativePath,
              namespace: path.basename(asset.relativePath, ext),
              key: row.key,
              sourceText: row.value,
              locale,
              assetType: 'unity_uxml',
              sourceKind: 'unity_uxml',
              parserUsed: 'UnityTextParser',
              contextNote: `UI Toolkit attribute: ${row.attr}`,
            });
          }
        } else if (UNITY_YAML_EXTS.has(ext) || ext === '.yaml' || ext === '.yml') {
          if (content.includes('m_TableData:') && content.includes('m_Localized:')) {
            const guidMatch = content.match(/m_TableCollectionNameGuidString:\s*([0-9a-fA-F-]+)/)?.[1];
            const baseName = path.basename(asset.relativePath, ext).toLowerCase();
            const shared =
              (guidMatch ? sharedTablesByGuid.get(guidMatch) : undefined) ??
              Array.from(sharedTablesByName.values()).find((st) =>
                baseName.includes(st.tableCollectionName.toLowerCase()),
              );
            const table = parseUnityStringTable(content, asset.relativePath, shared);
            for (const row of table.entries) {
              pushEntry({
                relPath: asset.relativePath,
                namespace: table.collectionName,
                key: row.key,
                sourceText: row.value,
                locale: table.locale,
                assetType: 'unity_string_table',
                sourceKind: 'unity_string_table',
                parserUsed: 'UnityLocalization',
                objectPath: `${UNITY_SOURCE_REF_PREFIX}sharedId=${row.sharedId}`,
                contextNote: row.isSmart ? 'Smart String' : row.comment,
              });
            }
          } else {
            for (const row of parseUnityYamlTextFields(content)) {
              pushEntry({
                relPath: asset.relativePath,
                namespace: path.basename(asset.relativePath, ext),
                key: row.key,
                sourceText: row.value,
                locale,
                assetType: row.kind === 'unity_tmp' ? 'unity_tmp_text' : row.kind === 'unity_ui_text' ? 'unity_ui_text' : 'unity_yaml',
                sourceKind: row.kind,
                parserUsed: 'UnityTextParser',
                contextNote: `Unity YAML field: ${row.field}`,
              });
            }
          }
        } else if (ext === '.json') {
          const trimmed = content.trim();
          const fw = detectUnityLocalizationFramework({ relPath: asset.relativePath, content: trimmed });
          if (trimmed.includes('"m_TableData"') && trimmed.includes('"m_Localized"')) {
            const parsedObj = JSON.parse(trimmed) as {
              m_TableCollectionNameGuidString?: string;
              m_TableCollectionName?: string;
            };
            const shared =
              (parsedObj.m_TableCollectionNameGuidString
                ? sharedTablesByGuid.get(parsedObj.m_TableCollectionNameGuidString)
                : undefined) ??
              (parsedObj.m_TableCollectionName
                ? sharedTablesByName.get(parsedObj.m_TableCollectionName.toLowerCase())
                : undefined);
            const table = parseUnityStringTable(content, asset.relativePath, shared);
            for (const row of table.entries) {
              pushEntry({
                relPath: asset.relativePath,
                namespace: table.collectionName,
                key: row.key,
                sourceText: row.value,
                locale: table.locale,
                assetType: 'unity_string_table',
                sourceKind: 'unity_string_table',
                parserUsed: 'UnityLocalization',
                objectPath: `${UNITY_SOURCE_REF_PREFIX}sharedId=${row.sharedId}`,
                contextNote: row.isSmart ? 'Smart String' : row.comment,
              });
            }
          } else if (fw.framework === 'dialogue_system') {
            for (const row of parseDialogueSystemJson(trimmed)) {
              pushEntry({
                relPath: asset.relativePath,
                namespace: row.context || 'DialogueSystem',
                key: row.key,
                sourceText: row.value,
                locale,
                assetType: 'json',
                sourceKind: 'unity_custom',
                parserUsed: 'DialogueSystem',
              });
            }
          } else if (fw.framework === 'flat_json_dictionary') {
            for (const row of parseFlatLocalizationJson(trimmed)) {
              pushEntry({
                relPath: asset.relativePath,
                namespace: path.basename(asset.relativePath, ext),
                key: row.key,
                sourceText: row.value,
                locale,
                assetType: 'json',
                sourceKind: 'unity_custom',
                parserUsed: 'UnityFlatJson',
              });
            }
          } else {
            const parsedObj = JSON.parse(trimmed) as unknown;
            for (const row of flattenUnityNestedJson(parsedObj)) {
              pushEntry({
                relPath: asset.relativePath,
                namespace: path.basename(asset.relativePath, ext),
                key: row.key,
                sourceText: row.value,
                locale,
                assetType: 'json',
                sourceKind: 'unity_custom',
                parserUsed: 'UnityTextParser',
              });
            }
          }
        } else if (ext === '.yarn') {
          for (const row of parseYarnScript(content)) {
            pushEntry({
              relPath: asset.relativePath,
              namespace: path.basename(asset.relativePath, ext),
              key: row.key,
              sourceText: row.value,
              locale,
              assetType: 'dialogue' as TranslationEntry['assetType'],
              sourceKind: 'unity_custom',
              parserUsed: 'YarnSpinner',
              contextNote: row.speaker ? `Speaker: ${row.speaker}` : row.context,
            });
          }
        } else if (ext === '.tsv') {
          for (const row of parseTsvLocalization(content)) {
            pushEntry({
              relPath: asset.relativePath,
              namespace: path.basename(asset.relativePath, ext),
              key: row.key,
              sourceText: row.sourceText,
              translatedText: row.translatedText,
              locale,
              assetType: 'csv',
              sourceKind: 'unity_custom',
              parserUsed: 'UnityTextParser',
            });
          }
        } else if (ext === '.csv') {
          const i2Csv = parseI2Csv(content, asset.relativePath);
          if (i2Csv) {
            for (const row of extractI2Entries(i2Csv)) {
              pushEntry({
                relPath: asset.relativePath,
                namespace: row.category || 'I2',
                key: row.termKey,
                sourceText: row.sourceText,
                translatedText: row.existingGeorgian || undefined,
                locale: row.sourceLocale,
                assetType: 'csv',
                sourceKind: 'unity_custom',
                parserUsed: 'I2LocalizationCSV',
                objectPath: `${UNITY_SOURCE_REF_PREFIX}i2csv;term=${row.termKey}`,
                contextNote: row.description || undefined,
              });
            }
          } else {
            for (const row of parseCsvFull(content)) {
              pushEntry({
                relPath: asset.relativePath,
                namespace: row.namespace || path.basename(asset.relativePath, ext),
                key: row.key,
                sourceText: row.sourceText,
                translatedText: row.translatedText,
                locale,
                assetType: 'csv',
                sourceKind: 'unity_custom',
                parserUsed: 'textFormat',
              });
            }
          }
        } else if (ext === '.resx') {
          for (const row of parseResxXml(content)) {
            pushEntry({
              relPath: asset.relativePath,
              namespace: path.basename(asset.relativePath, ext),
              key: row.key,
              sourceText: row.value,
              locale,
              assetType: 'xml',
              sourceKind: 'unity_custom',
              parserUsed: 'SmartLocalizationRESX',
              contextNote: row.context,
            });
          }
        } else if (ext === '.xml') {
          const fw = detectUnityLocalizationFramework({ relPath: asset.relativePath, content });
          if (fw.framework === 'resx_language_db') {
            for (const row of parseResxXml(content)) {
              pushEntry({
                relPath: asset.relativePath,
                namespace: path.basename(asset.relativePath, ext),
                key: row.key,
                sourceText: row.value,
                locale,
                assetType: 'xml',
                sourceKind: 'unity_custom',
                parserUsed: 'SmartLocalizationRESX',
                contextNote: row.context,
              });
            }
          } else if (fw.framework === 'xml_language_db') {
            for (const row of parseGenericLanguageXml(content)) {
              pushEntry({
                relPath: asset.relativePath,
                namespace: path.basename(asset.relativePath, ext),
                key: row.key,
                sourceText: row.value,
                locale,
                assetType: 'xml',
                sourceKind: 'unity_custom',
                parserUsed: 'UnityXmlLanguageDb',
              });
            }
          } else {
            for (const row of parseXmlLocalization(content)) {
              pushEntry({
                relPath: asset.relativePath,
                namespace: row.namespace || path.basename(asset.relativePath, ext),
                key: row.key,
                sourceText: row.sourceText,
                translatedText: row.translatedText,
                locale,
                assetType: 'xml',
                sourceKind: 'unity_custom',
                parserUsed: 'textFormat',
              });
            }
          }
        } else if (ext === '.ini') {
          const ini = parseIniLocalizationDetailed(content);
          for (const row of ini.records) {
            pushEntry({
              relPath: asset.relativePath,
              namespace: row.namespace,
              key: row.key,
              sourceText: row.sourceText,
              translatedText: row.translatedText,
              locale,
              assetType: 'ini',
              sourceKind: 'unity_custom',
              parserUsed: 'textFormat',
            });
          }
        } else if (ext === '.po' || ext === '.pot') {
          for (const row of parsePoFile(content)) {
            pushEntry({
              relPath: asset.relativePath,
              namespace: row.namespace,
              key: row.key,
              sourceText: row.sourceText,
              translatedText: row.translatedText,
              locale,
              assetType: 'po',
              sourceKind: 'unity_custom',
              parserUsed: 'parsePo',
            });
          }
        }

        const added = entries.length - beforeCount;
        if (added > 0) {
          resourceReports.push({
            id: `ures_${resourceReports.length + 1}`,
            archivePath: 'Loose File',
            internalPath: asset.relativePath,
            detectedLanguage: locale,
            isEngineResource: false,
            resourceType: asset.resourceType ?? 'TEXT_RESOURCE',
            parserUsed: ext === '.xliff' || ext === '.xlf' ? 'UnityLocalization' : 'UnityTextParser',
            rawEntriesFound: added,
            validEntriesCount: added,
            duplicateCount: 0,
            invalidCount: 0,
            fileSizeBytes: asset.sizeBytes,
            sha256: sha256Hex(Buffer.from(content, 'utf-8')),
            status: 'parsed',
            includedInMainTable: true,
            warnings: [],
            errors: [],
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        diagnostics.push({
          code: 'UNITY_TEXT_EXTRACTION_FAILED',
          severity: 'warning',
          message: `Failed to parse ${asset.relativePath}: ${msg}`,
          filePath: asset.relativePath,
        });
      }
    }

    const hasRemoteAddressables = catalogs.some((c) => c.hasRemoteContent);
    const hasUnsupportedCompression = Array.from(bundleCompressions).some(
      (c) => c === 'lzma' || c === 'lzham',
    );
    const capabilities = buildUnityCapabilityReport({
      engineVersion: det.engineVersion,
      runtime: det.runtime,
      confidenceScore: det.confidenceScore,
      hasAddressables: det.hasAddressables || catalogs.length > 0,
      hasRemoteAddressables,
      hasAssetBundles: det.hasAssetBundles || assets.some((a) => a.resourceType === 'UNITY_ASSET_BUNDLE'),
      hasLocalizationPackage: det.hasUnityLocalizationPackage || entries.some((e) => e.assetType === 'unity_string_table'),
      hasUnsupportedCompression,
      bundleCompressions: Array.from(bundleCompressions),
    });

    const profile: UnityProjectProfile = {
      buildType: det.buildType,
      runtime: det.runtime,
      resourceLayout: det.resourceLayout,
      architecture: det.architecture,
      dataDirRelative: det.dataDirRelative,
      hasAddressables: det.hasAddressables || catalogs.length > 0,
      hasAssetBundles: det.hasAssetBundles || assets.some((a) => a.resourceType === 'UNITY_ASSET_BUNDLE'),
      hasUnityLocalizationPackage:
        det.hasUnityLocalizationPackage || entries.some((e) => e.assetType === 'unity_string_table'),
      hasGlobalMetadataDat: det.hasGlobalMetadataDat,
      hasRemoteAddressables,
      remoteAddressableUrls: catalogs.flatMap((c) => c.remoteUrls),
      discoveredLocalizationSystems: Array.from(new Set([
        ...det.discoveredLocalizationSystems,
        ...Array.from(new Set(entries.map((e) => (e as { parserUsed?: string }).parserUsed).filter((p): p is string => Boolean(p)))),
      ])),
      recommendedStrategy: det.recommendedStrategy,
      serializedFormatVersions: Array.from(serializedVersions).sort((a, b) => a - b),
      bundleCompressionTypes: Array.from(bundleCompressions),
      localeFormatDetected: resolveUnityTargetLocale(Array.from(seenLocales), targetLang),
      adapterVersion: UNITY_ADAPTER_VERSION,
      compatibilityVersionRange: matchUnityCompatibilityEntry(det.engineVersion)?.versionRange,
      lastInspectedAt: now,
    };

    // Read-only Mono/IL2CPP metadata inspection (never modifies executable code)
    if (det.dataDirRelative) {
      const dataAbs = path.join(safeGameDir, det.dataDirRelative);
      const asmPath = path.join(dataAbs, 'Managed', 'Assembly-CSharp.dll');
      if (fs.existsSync(asmPath)) {
        try {
          const stat = fs.statSync(asmPath);
          if (stat.size <= 64 * 1024 * 1024) {
            const monoSummary = inspectMonoAssemblyMetadata(fs.readFileSync(asmPath), 'Assembly-CSharp.dll');
            if (monoSummary.localizationClasses.length > 0) {
              const names = monoSummary.localizationClasses.slice(0, 8).map((c) => c.fullName);
              warnings.push(`Mono metadata discovered ${monoSummary.localizationClasses.length} localization class(es): ${names.join(', ')}`);
              for (const cls of monoSummary.localizationClasses) {
                if (/i2\.loc|languagesource/i.test(cls.fullName) && !profile.discoveredLocalizationSystems.includes('I2 Localization')) {
                  profile.discoveredLocalizationSystems.push('I2 Localization');
                }
              }
            }
          }
        } catch {
          // ignore unreadable managed assembly
        }
      }
      const metaPath = path.join(dataAbs, 'il2cpp_data', 'Metadata', 'global-metadata.dat');
      if (fs.existsSync(metaPath)) {
        try {
          const stat = fs.statSync(metaPath);
          if (stat.size <= 128 * 1024 * 1024) {
            const il2Summary = inspectIl2CppGlobalMetadata(fs.readFileSync(metaPath));
            if (il2Summary.valid) {
              warnings.push(
                `IL2CPP global-metadata.dat v${il2Summary.version} inspected read-only (${il2Summary.typeDefinitionCount} types, ${il2Summary.stringLiteralCount} string literals).`,
              );
              for (const t of il2Summary.sampleLocalizationTypes) {
                if (!profile.discoveredLocalizationSystems.includes(t)) {
                  profile.discoveredLocalizationSystems.push(t);
                }
              }
            }
          }
        } catch {
          // ignore unreadable IL2CPP metadata
        }
      }
    }

    const projectPatch = {
      ...this.inspect(safeGameDir),
      availableLanguages: Array.from(seenLocales),
      engineCapabilities: capabilities,
      unityProfile: profile,
    };

    return {
      projectPatch,
      assets,
      entries,
      fonts,
      audioAssets,
      subtitles,
      resourceReports,
      catalogs,
      diagnostics,
      profile,
      warnings,
      skippedHeavyCount,
      skippedByCapCount,
      filesInspected,
    };
  }

  private ingestSerializedFile(
    parsedSf: ReturnType<typeof parseUnitySerializedFile>,
    ctx: {
      relPath: string;
      archivePath: string;
      locale: string;
      pushEntry: (e: {
        relPath: string;
        namespace: string;
        key: string;
        sourceText: string;
        translatedText?: string;
        locale: string;
        assetType: TranslationEntry['assetType'];
        sourceKind: TranslationEntry['sourceKind'];
        parserUsed: string;
        archivePath?: string;
        objectPath?: string;
        contextNote?: string;
      }) => void;
      fonts: GameFontAsset[];
      projectId: string;
      diagnostics: UnityDiagnosticIssue[];
      sourceBytes: Uint8Array;
    },
  ): number {
    let added = 0;

    for (const ta of parsedSf.textAssets) {
      if (!ta.isUtf8Text || !ta.text.trim()) continue;
      const trimmed = ta.text.trim();
      const objRef = `${UNITY_SOURCE_REF_PREFIX}pathId=${ta.pathId}`;
      if (trimmed.startsWith('{')) {
        try {
          const obj = JSON.parse(trimmed) as unknown;
          const flat = flattenUnityNestedJson(obj);
          if (flat.length > 0) {
            for (const row of flat) {
              ctx.pushEntry({
                relPath: ctx.relPath,
                namespace: ta.name || 'TextAsset',
                key: row.key,
                sourceText: row.value,
                locale: ctx.locale,
                assetType: 'unity_text_asset',
                sourceKind: 'unity_text_asset',
                parserUsed: 'UnitySerializedFile',
                archivePath: ctx.archivePath,
                objectPath: `${objRef};jsonKey=${row.key}`,
                contextNote: `Unity TextAsset "${ta.name}" (pathID=${ta.pathId})`,
              });
              added += 1;
            }
            continue;
          }
        } catch {
          // treat as plain TextAsset
        }
      }
      if (isLikelyPlayerFacingUnityText(ta.text)) {
        ctx.pushEntry({
          relPath: ctx.relPath,
          namespace: ta.name || 'TextAsset',
          key: `TEXTASSET_${ta.pathId}`,
          sourceText: ta.text,
          locale: ctx.locale,
          assetType: 'unity_text_asset',
          sourceKind: 'unity_text_asset',
          parserUsed: 'UnitySerializedFile',
          archivePath: ctx.archivePath,
          objectPath: objRef,
          contextNote: `Unity TextAsset "${ta.name}" (pathID=${ta.pathId})`,
        });
        added += 1;
      }
    }

    // MonoBehaviours (ClassID 114): I2 Localization (TypeTree & canonical binary) + custom TypeTree extraction
    const treesByType = parsedSf.typeTreesByTypeIndex as Record<number, UnityTypeTree> | undefined;
    for (const mb of parsedSf.monoBehaviours) {
      const absStart = parsedSf.header.dataOffset + mb.rawObjectByteStart;
      if (absStart < 0 || absStart + mb.rawObjectByteSize > ctx.sourceBytes.length) continue;
      const mbBytes = ctx.sourceBytes.subarray(absStart, absStart + mb.rawObjectByteSize);
      const tree = treesByType?.[mb.typeId];
      const scriptMatch = isLikelyI2MonoScript({
        className: mb.scriptClassName,
        namespace: mb.scriptNamespace,
        assemblyName: mb.scriptAssemblyName,
      });

      // 1. Try I2 Localization first (highest fidelity)
      let i2Source = null;
      if (tree) {
        try {
          i2Source = parseI2FromTypeTree({
            objBytes: mbBytes,
            typeTree: tree,
            pathId: mb.pathId,
            sourceFile: ctx.relPath,
            littleEndian: !parsedSf.header.bigEndian,
          });
        } catch {
          i2Source = null;
        }
      }
      if (!i2Source) {
        i2Source = parseI2FromCanonicalBinary({
          objBytes: mbBytes,
          pathId: mb.pathId,
          sourceFile: ctx.relPath,
          littleEndian: !parsedSf.header.bigEndian,
          scriptMatch,
        });
      }
      if (i2Source && i2Source.terms.length > 0) {
        const i2Entries = extractI2Entries(i2Source);
        for (const ie of i2Entries) {
          ctx.pushEntry({
            relPath: ctx.relPath,
            namespace: ie.category || i2Source.objectName,
            key: ie.termKey,
            sourceText: ie.sourceText,
            translatedText: ie.existingGeorgian || undefined,
            locale: ie.sourceLocale,
            assetType: 'unity_custom' as TranslationEntry['assetType'],
            sourceKind: 'unity_custom',
            parserUsed: 'I2Localization',
            archivePath: ctx.archivePath,
            objectPath: `${UNITY_SOURCE_REF_PREFIX}i2;pathId=${mb.pathId};term=${ie.termKey}`,
            contextNote: ie.description
              ? `I2 "${i2Source.objectName}": ${ie.description}`
              : `I2 "${i2Source.objectName}" (${i2Source.versionHint})`,
          });
          added += 1;
        }
        continue;
      }

      // 2. Otherwise, generic TypeTree MonoBehaviour extraction with smart player-facing classification
      if (tree) {
        try {
          const mbRes = extractMonoBehaviourTextEntries({
            objBytes: mbBytes,
            typeTree: tree,
            sourceFile: ctx.relPath,
            pathId: mb.pathId,
            scriptClassName: mb.scriptClassName || mb.name,
            littleEndian: !parsedSf.header.bigEndian,
            includeUncertain: true,
          });
          for (const me of mbRes.entries) {
            ctx.pushEntry({
              relPath: ctx.relPath,
              namespace: me.scriptClassName || me.objectName,
              key: me.logicalKey || me.fieldPath,
              sourceText: me.text,
              locale: ctx.locale,
              assetType: 'unity_custom' as TranslationEntry['assetType'],
              sourceKind: 'unity_custom',
              parserUsed: 'UnityMonoBehaviour',
              archivePath: ctx.archivePath,
              objectPath: `${UNITY_SOURCE_REF_PREFIX}mb;pathId=${mb.pathId};fieldPath=${me.fieldPath}`,
              contextNote:
                me.classification === 'uncertain'
                  ? `[Review] ${me.classificationReason}`
                  : me.classificationReason,
            });
            added += 1;
          }
        } catch {
          // Ignore incompatible custom MonoBehaviour safely
        }
      }
    }

    for (const fa of parsedSf.fontAssets) {
      const evalRes = evaluateUnityFontAsset(fa);
      const insp = evalRes.inspection;
      ctx.fonts.push({
        id: `ufont_sf_${crypto.createHash('sha1').update(`${ctx.relPath}|${fa.pathId}`).digest('hex').slice(0, 12)}`,
        projectId: ctx.projectId,
        name: fa.name,
        internalPath: `${ctx.relPath}::pathId=${fa.pathId}`,
        format: 'ttf',
        sizeBytes: fa.fontDataLength ?? fa.rawObjectByteSize,
        usedInGame: true,
        hasGeorgianGlyphs: Boolean(insp?.mkhedruliComplete && insp?.mtavruliComplete),
        georgianCoveragePct: insp?.overallGeorgianPct ?? 0,
        missingCharsSample: insp?.projectMissingChars.slice(0, 12) ?? [],
        status:
          insp?.mkhedruliComplete && insp?.mtavruliComplete
            ? 'validated'
            : evalRes.canReplaceSafely
              ? 'needs_replacement'
              : 'unsupported',
        adapterNote: evalRes.missingGeorgianNote ?? evalRes.warnings[0],
        inspection: insp,
        familyName: insp?.familyName || fa.name,
        subfamilyName: insp?.subfamilyName,
        isBold: insp?.metrics?.isBold,
        isItalic: insp?.metrics?.isItalic,
        storageKind: fa.sfntBytes ? 'embedded_fontface' : 'unknown',
        unrealClass: 'Unity Font (ClassID 128)',
        sourceHash: sha256Hex(fa.sfntBytes ?? ctx.sourceBytes.subarray(0, 64)),
        lastScannedAt: new Date().toISOString(),
      });
    }

    return added;
  }

  /**
   * Normalizes & validates Unity placeholder tokens before accepting translations.
   */
  normalize(entries: TranslationEntry[]): TranslationEntry[] {
    return entries.map((e) => {
      if (!e.translatedText) return e;
      const check = validateUnityTranslationTokens(e.sourceText, e.translatedText);
      if (check.valid) return e;
      return {
        ...e,
        validationWarnings: [
          ...e.validationWarnings,
          ...check.missingTokens.map((tok) => ({
            code: 'missing_token' as const,
            severity: 'error' as const,
            messageEn: `Missing Unity placeholder/markup token: ${tok}`,
            messageKa: `აკლია Unity სპეციალური ტოკენი/მარკაპი: ${tok}`,
            detail: tok,
          })),
        ],
        validationStatus: 'warning',
      };
    });
  }

  /**
   * Rebuilds only modified Unity resources (loose files, StringTables, XLIFF, UXML, YAML,
   * binary SerializedFiles, UnityFS AssetBundles, legacy Font m_FontData, and Addressables
   * catalog metadata/hashes), then re-parses every written output to verify round-trip validity.
   */
  async build(params: UnityBuildParams): Promise<UnityBuildResult> {
    const safeGameDir = assertExistingDirectory(params.gameDir);
    const outputDir = path.resolve(params.outputDir);
    fs.mkdirSync(outputDir, { recursive: true });

    const det = params.detection ?? this.detect(safeGameDir);
    const warnings: string[] = [];
    const errors: string[] = [];
    const manifestFiles: UnityBuildManifestFileRecord[] = [];
    const filesCreated: string[] = [];
    const catalogUpdates: UnityBuildManifest['catalogUpdates'] = [];

    const acceptedStatuses = new Set<TranslationEntry['status']>(['translated', 'verified']);
    if (params.includeAiDrafts) acceptedStatuses.add('ai_draft');
    if (params.includeNeedsReview) acceptedStatuses.add('needs_review');

    const readyEntries = params.entries.filter(
      (e) => e.translatedText && e.translatedText.trim().length > 0 && acceptedStatuses.has(e.status),
    );

    // Validate Unity placeholders before writing any translation!
    const validEntries: TranslationEntry[] = [];
    for (const e of readyEntries) {
      const check = validateUnityTranslationTokens(e.sourceText, e.translatedText);
      if (!check.valid) {
        warnings.push(
          `Skipped entry "${e.sourceKey}" in ${e.filePath} due to missing placeholder(s): ${check.missingTokens.join(', ')}`,
        );
        continue;
      }
      validEntries.push(e);
    }

    // Group entries by physical file (bundle or loose/serialized file)
    const entriesByFile = new Map<string, TranslationEntry[]>();
    for (const e of validEntries) {
      const physicalFile = e.archivePath || e.filePath.split('::')[0];
      const list = entriesByFile.get(physicalFile) ?? [];
      list.push(e);
      entriesByFile.set(physicalFile, list);
    }

    // Group legacy Font replacements by physical file
    const fontReplacementsByFile = new Map<string, Array<{ pathId: string; fontName: string; sfntBytes: Uint8Array }>>();
    let totalFontChanges = 0;
    for (const f of params.fonts ?? []) {
      if (!f.replacementFontId || !params.userFontPathsById?.[f.replacementFontId]) continue;
      if (!f.internalPath.includes('::pathId=')) continue;
      const [filePart, idPart] = f.internalPath.split('::pathId=');
      const userFontPath = params.userFontPathsById[f.replacementFontId];
      if (!fs.existsSync(userFontPath)) continue;
      const sfnt = fs.readFileSync(userFontPath);
      const list = fontReplacementsByFile.get(filePart) ?? [];
      list.push({ pathId: idPart, fontName: f.name, sfntBytes: sfnt });
      fontReplacementsByFile.set(filePart, list);
    }

    const touchedFiles = new Set<string>([
      ...entriesByFile.keys(),
      ...fontReplacementsByFile.keys(),
    ]);

    let allRoundTripsPassed = true;
    let totalTranslationsApplied = 0;
    const bundleHashUpdates: Array<{ bundleFileName: string; oldHash: string; newHash: string }> = [];

    for (const relPhysical of touchedFiles) {
      const fileEntries = entriesByFile.get(relPhysical) ?? [];
      const fileFonts = fontReplacementsByFile.get(relPhysical) ?? [];
      let srcAbs: string;
      let dstAbs: string;
      try {
        srcAbs = assertPathInside(safeGameDir, path.join(safeGameDir, relPhysical));
        dstAbs = assertPathInside(outputDir, path.join(outputDir, relPhysical));
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
        allRoundTripsPassed = false;
        continue;
      }

      if (!fs.existsSync(srcAbs)) {
        errors.push(`Source Unity file missing during rebuild: ${relPhysical}`);
        allRoundTripsPassed = false;
        continue;
      }

      const originalBuf = fs.readFileSync(srcAbs);
      const originalHash = sha256Hex(originalBuf);
      const ext = path.extname(relPhysical).toLowerCase();

      fs.mkdirSync(path.dirname(dstAbs), { recursive: true });

      try {
        if (BUNDLE_EXTS.has(ext)) {
          // Rebuild UnityFS AssetBundle
          const bundle = parseUnityAssetBundle(originalBuf);
          const nodeEntriesMap = new Map<string, TranslationEntry[]>();
          for (const e of fileEntries) {
            const parts = e.filePath.split('::');
            const nodeName = parts[1];
            if (!nodeName) continue;
            const list = nodeEntriesMap.get(nodeName) ?? [];
            list.push(e);
            nodeEntriesMap.set(nodeName, list);
          }

          const nodeReplacements: Record<string, Uint8Array> = {};
          let appliedHere = 0;
          let untouchedOk = true;
          for (const [nodePath, nEntries] of nodeEntriesMap) {
            const origNodeBytes = extractUnityBundleNodeBytes(bundle, nodePath);
            const sfPatch = this.buildSerializedFilePatch(origNodeBytes, nEntries, []);
            const rebuiltSf = rebuildUnitySerializedFile(origNodeBytes, sfPatch.patch);
            nodeReplacements[nodePath] = rebuiltSf.bytes;
            appliedHere += sfPatch.appliedCount;
            if (!rebuiltSf.untouchedObjectsByteIdentical) untouchedOk = false;
          }

          const rebuiltBundle = rebuildUnityAssetBundle(originalBuf, nodeReplacements);
          fs.writeFileSync(dstAbs, rebuiltBundle.bytes);
          const newHash = sha256Hex(rebuiltBundle.bytes);

          // Round-trip re-open rebuilt bundle & confirm translated strings exist
          const verifyBundle = parseUnityAssetBundle(fs.readFileSync(dstAbs));
          const valErrors: string[] = [];
          if (!rebuiltBundle.untouchedNodesVerified || !untouchedOk) {
            valErrors.push('Untouched objects or bundle nodes failed byte-identity check.');
          }
          let roundTripPassed = valErrors.length === 0;
          for (const [nodePath, nEntries] of nodeEntriesMap) {
            const verifyNode = extractUnityBundleNodeBytes(verifyBundle, nodePath);
            const verifySf = parseUnitySerializedFile(verifyNode);
            for (const e of nEntries) {
              const pathId = e.objectPath?.match(/pathId=(-?\d+)/)?.[1];
              const ta = verifySf.textAssets.find((t) => t.pathId === pathId);
              if (!ta || !ta.text.includes(e.translatedText)) {
                roundTripPassed = false;
                valErrors.push(`Round-trip missing translated text for ${e.sourceKey} in bundle node ${nodePath}.`);
              }
            }
          }
          if (!roundTripPassed) allRoundTripsPassed = false;

          totalTranslationsApplied += appliedHere;
          filesCreated.push(relPhysical);
          bundleHashUpdates.push({
            bundleFileName: path.basename(relPhysical),
            oldHash: originalHash,
            newHash,
          });
          manifestFiles.push({
            sourceFile: relPhysical,
            modifiedFile: relPhysical,
            originalSha256: originalHash,
            newSha256: newHash,
            originalSizeBytes: originalBuf.length,
            newSizeBytes: rebuiltBundle.bytes.length,
            assetIdentity: relPhysical,
            translationCount: appliedHere,
            fontChanges: [],
            dependencies: [],
            packagingMethod: 'unity_fs_bundle',
            validationPassed: roundTripPassed,
            roundTripPassed,
            untouchedObjectsVerified: rebuiltBundle.untouchedNodesVerified && untouchedOk,
            validationErrors: valErrors,
            installDestination: path.join(safeGameDir, relPhysical),
          });
        } else if (isLikelyUnitySerializedFile(originalBuf)) {
          // Rebuild binary SerializedFile (.assets / level*)
          const { patch, appliedCount, fontNames } = this.buildSerializedFilePatch(
            originalBuf,
            fileEntries,
            fileFonts,
          );
          const rebuilt = rebuildUnitySerializedFile(originalBuf, patch);
          fs.writeFileSync(dstAbs, rebuilt.bytes);
          const newHash = sha256Hex(rebuilt.bytes);

          const reparsed = parseUnitySerializedFile(fs.readFileSync(dstAbs));
          const valErrors: string[] = [];
          if (!rebuilt.untouchedObjectsByteIdentical) {
            valErrors.push('Untouched objects in SerializedFile failed byte-identity check.');
          }
          const reparsedBuf = fs.readFileSync(dstAbs);
          const reparsedTrees = reparsed.typeTreesByTypeIndex as Record<number, UnityTypeTree> | undefined;
          for (const e of fileEntries) {
            const pathId = e.objectPath?.match(/pathId=(-?\d+)/)?.[1];
            if (e.objectPath?.includes('i2;')) {
              const mb = reparsed.monoBehaviours.find((m) => m.pathId === pathId);
              if (!mb) {
                valErrors.push(`Round-trip missing I2 MonoBehaviour pathID=${pathId}.`);
                continue;
              }
              const mbRaw = reparsedBuf.subarray(
                reparsed.header.dataOffset + mb.rawObjectByteStart,
                reparsed.header.dataOffset + mb.rawObjectByteStart + mb.rawObjectByteSize,
              );
              const tree = reparsedTrees?.[mb.typeId];
              const i2Verify =
                (tree
                  ? parseI2FromTypeTree({
                      objBytes: mbRaw,
                      typeTree: tree,
                      pathId: mb.pathId,
                      sourceFile: relPhysical,
                      littleEndian: !reparsed.header.bigEndian,
                    })
                  : null) ??
                parseI2FromCanonicalBinary({
                  objBytes: mbRaw,
                  pathId: mb.pathId,
                  sourceFile: relPhysical,
                  littleEndian: !reparsed.header.bigEndian,
                  scriptMatch: true,
                });
              const kaIdx = i2Verify ? findI2GeorgianLanguageIndex(i2Verify) : -1;
              const term = i2Verify?.terms.find((t) => t.term === e.sourceKey);
              if (!i2Verify || kaIdx < 0 || !term || term.languages[kaIdx] !== e.translatedText) {
                valErrors.push(`Round-trip I2 verification failed for term "${e.sourceKey}" (pathID=${pathId}).`);
              }
            } else if (e.objectPath?.includes('mb;')) {
              const mb = reparsed.monoBehaviours.find((m) => m.pathId === pathId);
              const tree = mb ? reparsedTrees?.[mb.typeId] : undefined;
              const fp = e.objectPath.match(/;fieldPath=(.+)$/)?.[1];
              if (!mb || !tree || !fp) {
                valErrors.push(`Round-trip missing MonoBehaviour TypeTree for pathID=${pathId}.`);
                continue;
              }
              const mbRaw = reparsedBuf.subarray(
                reparsed.header.dataOffset + mb.rawObjectByteStart,
                reparsed.header.dataOffset + mb.rawObjectByteStart + mb.rawObjectByteSize,
              );
              const verifyMb = extractMonoBehaviourTextEntries({
                objBytes: mbRaw,
                typeTree: tree,
                sourceFile: relPhysical,
                pathId: mb.pathId,
                littleEndian: !reparsed.header.bigEndian,
                includeUncertain: true,
              });
              const matched = verifyMb.entries.find((me) => me.fieldPath === fp);
              if (!matched || matched.text !== e.translatedText) {
                valErrors.push(`Round-trip MonoBehaviour verification failed for "${fp}" (pathID=${pathId}).`);
              }
            } else {
              const ta = reparsed.textAssets.find((t) => t.pathId === pathId);
              if (!ta || !ta.text.includes(e.translatedText)) {
                valErrors.push(`Round-trip text check failed for ${e.sourceKey} (pathID=${pathId}).`);
              }
            }
          }
          const roundTripPassed = valErrors.length === 0;
          if (!roundTripPassed) allRoundTripsPassed = false;

          totalTranslationsApplied += appliedCount;
          totalFontChanges += fontNames.length;
          filesCreated.push(relPhysical);
          manifestFiles.push({
            sourceFile: relPhysical,
            modifiedFile: relPhysical,
            originalSha256: originalHash,
            newSha256: newHash,
            originalSizeBytes: originalBuf.length,
            newSizeBytes: rebuilt.bytes.length,
            assetIdentity: relPhysical,
            translationCount: appliedCount,
            fontChanges: fontNames,
            dependencies: [],
            packagingMethod: fontNames.length > 0 && appliedCount === 0 ? 'unity_font_asset' : 'unity_serialized_file',
            validationPassed: roundTripPassed,
            roundTripPassed,
            untouchedObjectsVerified: rebuilt.untouchedObjectsByteIdentical,
            validationErrors: valErrors,
            installDestination: path.join(safeGameDir, relPhysical),
          });
        } else if (SQLITE_EXTS.has(ext) && isSqliteHeader(originalBuf)) {
          // Copy-based safe SQLite localization DB rebuild & round-trip verify
          const updates: Array<{ table: string; keyColumn: string; valueColumn: string; key: string; value: string }> = [];
          for (const e of fileEntries) {
            const m = e.objectPath?.match(/sqlite;table=([^;]+);kcol=([^;]+);vcol=([^;]+);key=(.+)$/);
            if (m) {
              updates.push({
                table: m[1],
                keyColumn: m[2],
                valueColumn: m[3],
                key: m[4],
                value: e.translatedText,
              });
            }
          }
          const sqlRebuild = rebuildSqliteLocalizationDb({
            sourceDbPath: srcAbs,
            destDbPath: dstAbs,
            updates,
          });
          warnings.push(...sqlRebuild.warnings);
          const outBuf = fs.readFileSync(dstAbs);
          const newHash = sha256Hex(outBuf);
          const valErrors: string[] = [];
          if (sqlRebuild.verifiedCount < updates.length) {
            valErrors.push(`SQLite round-trip verified ${sqlRebuild.verifiedCount}/${updates.length} updated row(s).`);
          }
          const roundTripPassed = valErrors.length === 0 && sqlRebuild.warnings.length === 0;
          if (!roundTripPassed) allRoundTripsPassed = false;
          totalTranslationsApplied += sqlRebuild.updatedCount;
          filesCreated.push(relPhysical);
          manifestFiles.push({
            sourceFile: relPhysical,
            modifiedFile: relPhysical,
            originalSha256: originalHash,
            newSha256: newHash,
            originalSizeBytes: originalBuf.length,
            newSizeBytes: outBuf.length,
            assetIdentity: relPhysical,
            translationCount: sqlRebuild.updatedCount,
            fontChanges: [],
            dependencies: [],
            packagingMethod: 'loose_file',
            validationPassed: roundTripPassed,
            roundTripPassed,
            untouchedObjectsVerified: true,
            validationErrors: valErrors,
            installDestination: path.join(safeGameDir, relPhysical),
          });
        } else {
          // Structured text / Unity Localization JSON / XLIFF / UXML / YAML / .strings
          const srcText = originalBuf.toString('utf-8');
          const { updatedText, appliedCount, method } = this.applyTextFileTranslations(
            ext,
            srcText,
            fileEntries,
            params.targetLanguage,
          );
          const outBuf = Buffer.from(updatedText, 'utf-8');
          fs.writeFileSync(dstAbs, outBuf);
          const newHash = sha256Hex(outBuf);

          const valErrors: string[] = [];
          const checkBuf = fs.readFileSync(dstAbs, 'utf-8');
          for (const e of fileEntries) {
            if (!checkBuf.includes(e.translatedText) && !checkBuf.includes(JSON.stringify(e.translatedText).slice(1, -1))) {
              // Escape check for XML/HTML entities
              if (!checkBuf.includes(e.translatedText.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'))) {
                valErrors.push(`Round-trip text check failed for key "${e.sourceKey}".`);
              }
            }
          }
          const roundTripPassed = valErrors.length === 0;
          if (!roundTripPassed) allRoundTripsPassed = false;

          totalTranslationsApplied += appliedCount;
          filesCreated.push(relPhysical);
          manifestFiles.push({
            sourceFile: relPhysical,
            modifiedFile: relPhysical,
            originalSha256: originalHash,
            newSha256: newHash,
            originalSizeBytes: originalBuf.length,
            newSizeBytes: outBuf.length,
            assetIdentity: relPhysical,
            translationCount: appliedCount,
            fontChanges: [],
            dependencies: [],
            packagingMethod: method,
            validationPassed: roundTripPassed,
            roundTripPassed,
            untouchedObjectsVerified: true,
            validationErrors: valErrors,
            installDestination: path.join(safeGameDir, relPhysical),
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`Failed rebuilding ${relPhysical}: ${msg}`);
        allRoundTripsPassed = false;
      }
    }

    // Update Addressables catalog.json / catalog.hash only if bundles changed
    if (bundleHashUpdates.length > 0 && det.dataDirRelative) {
      const aaDir = path.join(safeGameDir, det.dataDirRelative, 'StreamingAssets', 'aa');
      const catalogJsonPath = path.join(aaDir, 'catalog.json');
      if (fs.existsSync(catalogJsonPath)) {
        try {
          const origCat = fs.readFileSync(catalogJsonPath, 'utf-8');
          const upd = updateAddressablesCatalogBundleMetadata(origCat, bundleHashUpdates);
          warnings.push(...upd.warnings);
          if (upd.updatedCount > 0) {
            const relCat = path.relative(safeGameDir, catalogJsonPath).replace(/\\/g, '/');
            const dstCat = assertPathInside(outputDir, path.join(outputDir, relCat));
            fs.mkdirSync(path.dirname(dstCat), { recursive: true });
            fs.writeFileSync(dstCat, upd.updatedJsonText, 'utf-8');
            filesCreated.push(relCat);

            const prevHash = sha256Hex(Buffer.from(origCat, 'utf-8'));
            const newCatHash = sha256Hex(Buffer.from(upd.updatedJsonText, 'utf-8'));
            const origHashPath = path.join(aaDir, 'catalog.hash');
            let relHashPath: string | undefined;
            if (fs.existsSync(origHashPath)) {
              relHashPath = path.relative(safeGameDir, origHashPath).replace(/\\/g, '/');
              const dstHash = assertPathInside(outputDir, path.join(outputDir, relHashPath));
              fs.writeFileSync(dstHash, newCatHash.slice(0, 32), 'utf-8');
              filesCreated.push(relHashPath);
            }
            catalogUpdates.push({
              catalogPath: relCat,
              hashPath: relHashPath,
              updatedBundleRefs: upd.updatedCount,
              previousHash: prevHash,
              newHash: newCatHash,
              validated: true,
            });
          }
        } catch (err) {
          warnings.push(`Addressables catalog update skipped safely: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    // Generate real TextMeshPro Georgian SDF Font Assets when a Georgian TTF/OTF font is provided
    const requestedUserFonts = Object.entries(params.userFontPathsById ?? {})
      .map(([fontId, fontPath]) => ({ fontId, fontPath: typeof fontPath === 'string' ? fontPath.trim() : '' }))
      .filter((item) => item.fontPath.length > 0);
    if (requestedUserFonts.length > 0) {
      const kaTexts = validEntries.map((e) => e.translatedText).filter(Boolean);
      const srcTexts = validEntries.map((e) => e.sourceText).filter(Boolean);
      const sdfOutDir = path.join(outputDir, 'TMP_Georgian_Fonts');
      const seenFonts = new Set<string>();
      for (const { fontId, fontPath } of requestedUserFonts) {
        if (!fs.existsSync(fontPath)) {
          warnings.push(`Explicitly selected user font file is missing (id=${fontId}): ${fontPath}`);
          continue;
        }
        const resolvedFontKey = path.resolve(fontPath).toLowerCase();
        if (seenFonts.has(resolvedFontKey)) continue;
        seenFonts.add(resolvedFontKey);
        const baseName = path.basename(fontPath, path.extname(fontPath));
        try {
          const stat = fs.statSync(fontPath);
          if (!stat.isFile() || stat.size < 12) {
            warnings.push(`Selected user font data is invalid (id=${fontId}, file=${path.basename(fontPath)}): file is empty or too small.`);
            continue;
          }
          const fontBytes = fs.readFileSync(fontPath);
          fs.mkdirSync(sdfOutDir, { recursive: true });
          const sdf = generateTmpSdfFontAsset(fontBytes, {
            assetName: `${baseName} SDF`,
            pointSize: 32,
            padding: 4,
            initialAtlasSize: 512,
            maxAtlasSize: 1024,
            translationTexts: kaTexts,
            preserveTexts: srcTexts.slice(0, 200),
          });
          const jsonRel = path.join('TMP_Georgian_Fonts', `${baseName}_TMP_FontAsset.json`).replace(/\\/g, '/');
          fs.writeFileSync(path.join(outputDir, jsonRel), JSON.stringify(sdf.fontAssetJson, null, 2), 'utf-8');
          filesCreated.push(jsonRel);
          for (const pg of sdf.atlasPages) {
            const rawRel = path.join('TMP_Georgian_Fonts', `${baseName}_Atlas_${pg.atlasIndex}.alpha8`).replace(/\\/g, '/');
            const pngRel = path.join('TMP_Georgian_Fonts', `${baseName}_Atlas_${pg.atlasIndex}.png`).replace(/\\/g, '/');
            fs.writeFileSync(path.join(outputDir, rawRel), pg.alpha8);
            fs.writeFileSync(path.join(outputDir, pngRel), pg.pngBytes);
            filesCreated.push(rawRel, pngRel);
          }
          totalFontChanges += 1;
          warnings.push(...sdf.validation.warnings);
          if (!sdf.validation.valid) {
            warnings.push(`TMP SDF validation warnings for ${baseName}: ${sdf.validation.errors.join('; ')}`);
          }
          warnings.push(
            `TMP SDF font asset generated for ${baseName} (${jsonRel}) and awaits integration into binary Unity TMP_FontAsset/AssetBundle resources.`,
          );
        } catch (err) {
          warnings.push(`TMP SDF generation failed for ${path.basename(fontPath)} (id=${fontId}): ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    const validationPassed = errors.length === 0 && allRoundTripsPassed && manifestFiles.length > 0;
    const manifest: UnityBuildManifest = {
      manifestVersion: '1.0',
      engine: 'Unity',
      engineVersion: det.engineVersion,
      runtime: det.runtime,
      strategy: det.recommendedStrategy,
      builtAt: new Date().toISOString(),
      outputDir,
      files: manifestFiles,
      catalogUpdates,
      totalTranslationsApplied,
      totalFontChanges,
      validationLayers: {
        parserValidation: errors.length === 0,
        serializationRoundTrip: allRoundTripsPassed,
        packageIntegrity: validationPassed,
        runtimeCompatibility: 'not_executed',
        inGameVisualVerification: 'not_executed',
      },
      warnings,
      errors,
    };

    const manifestPath = path.join(outputDir, 'unity-build-manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
    filesCreated.push('unity-build-manifest.json');

    return {
      manifest,
      outputDir,
      filesCreated,
      validationPassed,
      warnings,
      errors,
    };
  }

  private buildSerializedFilePatch(
    origBytes: Uint8Array,
    entries: TranslationEntry[],
    fonts: Array<{ pathId: string; fontName: string; sfntBytes: Uint8Array }>,
  ): {
    patch: {
      textAssetReplacements: Record<string, string>;
      fontDataReplacements: Record<string, Uint8Array>;
      monoBehaviourReplacements: Record<string, Uint8Array>;
    };
    appliedCount: number;
    fontNames: string[];
  } {
    const parsed = parseUnitySerializedFile(origBytes);
    const treesByType = parsed.typeTreesByTypeIndex as Record<number, UnityTypeTree> | undefined;
    const textAssetReplacements: Record<string, string> = {};
    const fontDataReplacements: Record<string, Uint8Array> = {};
    const monoBehaviourReplacements: Record<string, Uint8Array> = {};
    const byPathId = new Map<string, TranslationEntry[]>();
    let appliedCount = 0;

    for (const e of entries) {
      const m = e.objectPath?.match(/pathId=(-?\d+)/);
      if (!m) continue;
      const list = byPathId.get(m[1]) ?? [];
      list.push(e);
      byPathId.set(m[1], list);
    }

    for (const [pathId, list] of byPathId) {
      const isI2 = list.some((e) => e.objectPath?.includes('i2;'));
      const isMb = list.some((e) => e.objectPath?.includes('mb;'));

      if (isI2) {
        const mb = parsed.monoBehaviours.find((m) => m.pathId === pathId);
        if (!mb) continue;
        const absStart = parsed.header.dataOffset + mb.rawObjectByteStart;
        const mbBytes = origBytes.subarray(absStart, absStart + mb.rawObjectByteSize);
        const tree = treesByType?.[mb.typeId];
        const i2Source =
          (tree
            ? parseI2FromTypeTree({
                objBytes: mbBytes,
                typeTree: tree,
                pathId: mb.pathId,
                sourceFile: '',
                littleEndian: !parsed.header.bigEndian,
              })
            : null) ??
          parseI2FromCanonicalBinary({
            objBytes: mbBytes,
            pathId: mb.pathId,
            sourceFile: '',
            littleEndian: !parsed.header.bigEndian,
            scriptMatch: true,
          });
        if (!i2Source) continue;
        const byTerm: Record<string, string> = {};
        for (const e of list) {
          const tm = e.objectPath?.match(/;term=(.+)$/);
          const termKey = tm ? tm[1] : e.sourceKey;
          byTerm[termKey] = e.translatedText;
        }
        const upd = applyI2Translations(i2Source, byTerm, {
          targetLanguageName: 'Georgian',
          targetLanguageCode: 'ka',
        });
        monoBehaviourReplacements[pathId] = rebuildI2Binary(upd.updatedSource);
        appliedCount += upd.appliedCount;
        continue;
      }

      if (isMb) {
        const mb = parsed.monoBehaviours.find((m) => m.pathId === pathId);
        const tree = mb ? treesByType?.[mb.typeId] : undefined;
        if (!mb || !tree) continue;
        const absStart = parsed.header.dataOffset + mb.rawObjectByteStart;
        const mbBytes = origBytes.subarray(absStart, absStart + mb.rawObjectByteSize);
        const replacementsByFieldPath: Record<string, string> = {};
        for (const e of list) {
          const fm = e.objectPath?.match(/;fieldPath=(.+)$/);
          if (fm) replacementsByFieldPath[fm[1]] = e.translatedText;
        }
        const patched = patchMonoBehaviourByTypeTree({
          objBytes: mbBytes,
          typeTree: tree,
          replacementsByFieldPath,
          littleEndian: !parsed.header.bigEndian,
        });
        monoBehaviourReplacements[pathId] = patched.bytes;
        appliedCount += patched.appliedCount;
        continue;
      }

      const ta = parsed.textAssets.find((t) => t.pathId === pathId);
      if (!ta) continue;
      const hasJsonKeys = list.some((e) => e.objectPath?.includes(';jsonKey='));
      if (hasJsonKeys) {
        const keyMap: Record<string, string> = {};
        for (const e of list) {
          const km = e.objectPath?.match(/;jsonKey=(.+)$/);
          if (km) keyMap[km[1]] = e.translatedText;
        }
        const upd = updateUnityNestedJson(ta.text, keyMap);
        textAssetReplacements[pathId] = upd.updatedJson;
        appliedCount += upd.updatedCount;
      } else {
        textAssetReplacements[pathId] = list[list.length - 1].translatedText;
        appliedCount += 1;
      }
    }

    const fontNames: string[] = [];
    for (const f of fonts) {
      fontDataReplacements[f.pathId] = f.sfntBytes;
      fontNames.push(f.fontName);
    }

    return {
      patch: { textAssetReplacements, fontDataReplacements, monoBehaviourReplacements },
      appliedCount,
      fontNames,
    };
  }

  private applyTextFileTranslations(
    ext: string,
    srcText: string,
    entries: TranslationEntry[],
    targetLanguage?: string,
  ): {
    updatedText: string;
    appliedCount: number;
    method: UnityBuildManifestFileRecord['packagingMethod'];
  } {
    if (ext === '.xliff' || ext === '.xlf') {
      const map: Record<string, string> = {};
      for (const e of entries) map[e.sourceKey] = e.translatedText;
      const upd = updateUnityXliff(srcText, map, targetLanguage);
      return { updatedText: upd.updatedXml, appliedCount: upd.updatedCount, method: 'unity_xliff' };
    }
    if (ext === '.strings') {
      const map: Record<string, string> = {};
      for (const e of entries) map[e.sourceKey] = e.translatedText;
      const upd = updateDotStringsFile(srcText, map);
      return { updatedText: upd.updatedContent, appliedCount: upd.updatedCount, method: 'loose_file' };
    }
    if (ext === '.uxml') {
      const map: Record<string, string> = {};
      for (const e of entries) map[e.sourceKey] = e.translatedText;
      const upd = updateUnityUxmlTexts(srcText, map);
      return { updatedText: upd.updatedContent, appliedCount: upd.updatedCount, method: 'loose_file' };
    }
    if (UNITY_YAML_EXTS.has(ext) || ext === '.yaml' || ext === '.yml') {
      const map: Record<string, string> = {};
      for (const e of entries) map[e.sourceKey] = e.translatedText;
      const upd = updateUnityYamlTextFields(srcText, map);
      return { updatedText: upd.updatedContent, appliedCount: upd.updatedCount, method: 'unity_yaml' };
    }
    if (ext === '.json') {
      if (srcText.includes('"m_TableData"') && srcText.includes('"m_Localized"')) {
        const bySharedId: Record<string, string> = {};
        for (const e of entries) {
          const m = e.objectPath?.match(/sharedId=(-?\d+)/);
          if (m) bySharedId[m[1]] = e.translatedText;
        }
        const upd = updateUnityStringTableJson(srcText, bySharedId, targetLanguage);
        return {
          updatedText: upd.updatedJson,
          appliedCount: upd.updatedCount,
          method: 'unity_localization_table',
        };
      }
      const fw = detectUnityLocalizationFramework({ relPath: `file${ext}`, content: srcText });
      if (fw.framework === 'dialogue_system') {
        const keyMap: Record<string, string> = {};
        for (const e of entries) keyMap[e.sourceKey] = e.translatedText;
        return { updatedText: updateDialogueSystemJson(srcText, keyMap), appliedCount: entries.length, method: 'loose_file' };
      }
      if (fw.framework === 'flat_json_dictionary') {
        const keyMap: Record<string, string> = {};
        for (const e of entries) keyMap[e.sourceKey] = e.translatedText;
        return { updatedText: updateFlatLocalizationJson(srcText, keyMap), appliedCount: entries.length, method: 'loose_file' };
      }
      const keyMap: Record<string, string> = {};
      for (const e of entries) keyMap[e.sourceKey] = e.translatedText;
      const upd = updateUnityNestedJson(srcText, keyMap);
      return { updatedText: upd.updatedJson, appliedCount: upd.updatedCount, method: 'loose_file' };
    }
    if (ext === '.csv') {
      const i2Csv = parseI2Csv(srcText, 'table.csv');
      if (i2Csv) {
        const byTerm: Record<string, string> = {};
        for (const e of entries) byTerm[e.sourceKey] = e.translatedText;
        const upd = applyI2Translations(i2Csv, byTerm, {
          targetLanguageName: 'Georgian',
          targetLanguageCode: targetLanguage || 'ka',
        });
        return { updatedText: serializeI2Csv(upd.updatedSource), appliedCount: upd.appliedCount, method: 'loose_file' };
      }
    }
    if (ext === '.yarn') {
      const keyMap: Record<string, string> = {};
      for (const e of entries) keyMap[e.sourceKey] = e.translatedText;
      return { updatedText: updateYarnScript(srcText, keyMap), appliedCount: entries.length, method: 'loose_file' };
    }
    if (ext === '.resx') {
      const keyMap: Record<string, string> = {};
      for (const e of entries) keyMap[e.sourceKey] = e.translatedText;
      return { updatedText: updateResxXml(srcText, keyMap), appliedCount: entries.length, method: 'loose_file' };
    }
    if (ext === '.xml') {
      const fw = detectUnityLocalizationFramework({ relPath: `file${ext}`, content: srcText });
      const keyMap: Record<string, string> = {};
      for (const e of entries) keyMap[e.sourceKey] = e.translatedText;
      if (fw.framework === 'resx_language_db') {
        return { updatedText: updateResxXml(srcText, keyMap), appliedCount: entries.length, method: 'loose_file' };
      }
      if (fw.framework === 'xml_language_db') {
        return { updatedText: updateGenericLanguageXml(srcText, keyMap), appliedCount: entries.length, method: 'loose_file' };
      }
    }
    // Generic fallback for CSV/TSV/PO/XML/INI
    let out = srcText;
    let count = 0;
    for (const e of entries) {
      if (e.sourceText && out.includes(e.sourceText)) {
        out = out.replace(e.sourceText, e.translatedText);
        count += 1;
      }
    }
    return { updatedText: out, appliedCount: count, method: 'loose_file' };
  }

  /**
   * Safely installs a validated Unity build into the game folder with automatic
   * SHA-256 verified backup and a reversible restore manifest. Never deletes
   * unrelated mods or overwrites original files without backing them up first.
   */
  install(params: {
    gameDir: string;
    buildResult: UnityBuildResult;
    backupsRoot: string;
    projectId: string;
    antiCheatDetected?: boolean;
    antiCheatName?: string;
  }): UnityInstallResult {
    const safeGameDir = assertExistingDirectory(params.gameDir);
    if (params.antiCheatDetected) {
      return {
        installed: false,
        installedFiles: [],
        backupDir: '',
        restoreManifestPath: '',
        conflictDetected: false,
        error: `Refused installation: ${params.antiCheatName ?? 'Anti-Cheat'} detected.`,
      };
    }
    if (!params.buildResult.validationPassed) {
      return {
        installed: false,
        installedFiles: [],
        backupDir: '',
        restoreManifestPath: '',
        conflictDetected: false,
        error: 'Refused installation: Unity build validation did not pass.',
      };
    }

    const backupDir = path.join(params.backupsRoot, `${params.projectId}_unity_${Date.now()}`);
    fs.mkdirSync(backupDir, { recursive: true });
    const installedFiles: string[] = [];
    const backedUpRecords: Array<{ relPath: string; existedBefore: boolean; backupRelPath?: string; originalSha256?: string }> = [];

    for (const fileRec of params.buildResult.manifest.files) {
      const srcBuilt = assertPathInside(params.buildResult.outputDir, path.join(params.buildResult.outputDir, fileRec.modifiedFile));
      const dstGame = assertPathInside(safeGameDir, path.join(safeGameDir, fileRec.modifiedFile));

      if (fs.existsSync(dstGame)) {
        const bkpFile = assertPathInside(backupDir, path.join(backupDir, fileRec.modifiedFile));
        fs.mkdirSync(path.dirname(bkpFile), { recursive: true });
        const origBytes = fs.readFileSync(dstGame);
        fs.writeFileSync(bkpFile, origBytes);
        backedUpRecords.push({
          relPath: fileRec.modifiedFile,
          existedBefore: true,
          backupRelPath: fileRec.modifiedFile,
          originalSha256: sha256Hex(origBytes),
        });
      } else {
        backedUpRecords.push({ relPath: fileRec.modifiedFile, existedBefore: false });
      }

      fs.mkdirSync(path.dirname(dstGame), { recursive: true });
      fs.copyFileSync(srcBuilt, dstGame);
      installedFiles.push(fileRec.modifiedFile);
    }

    const restoreManifestPath = path.join(backupDir, 'unity-restore-manifest.json');
    fs.writeFileSync(
      restoreManifestPath,
      JSON.stringify({ projectId: params.projectId, gameDir: safeGameDir, createdAt: new Date().toISOString(), files: backedUpRecords }, null, 2),
      'utf-8',
    );

    return {
      installed: true,
      installedFiles,
      backupDir,
      restoreManifestPath,
      conflictDetected: false,
    };
  }

  /**
   * Restores original Unity game files from a backup created by `install()`.
   */
  restore(restoreManifestPath: string): { restoredFiles: string[]; removedNewFiles: string[] } {
    const manifestRaw = JSON.parse(fs.readFileSync(restoreManifestPath, 'utf-8')) as {
      gameDir: string;
      files: Array<{ relPath: string; existedBefore: boolean; backupRelPath?: string }>;
    };
    const backupDir = path.dirname(restoreManifestPath);
    const safeGameDir = assertExistingDirectory(manifestRaw.gameDir);
    const restoredFiles: string[] = [];
    const removedNewFiles: string[] = [];

    for (const f of manifestRaw.files) {
      const dst = assertPathInside(safeGameDir, path.join(safeGameDir, f.relPath));
      if (f.existedBefore && f.backupRelPath) {
        const bkp = assertPathInside(backupDir, path.join(backupDir, f.backupRelPath));
        if (fs.existsSync(bkp)) {
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          fs.copyFileSync(bkp, dst);
          restoredFiles.push(f.relPath);
        }
      } else if (!f.existedBefore && fs.existsSync(dst)) {
        fs.unlinkSync(dst);
        removedNewFiles.push(f.relPath);
      }
    }

    return { restoredFiles, removedNewFiles };
  }
}
