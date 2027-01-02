/**
 * Shared types for QartuGame's native Unity Engine integration.
 * Used across pure-TypeScript binary parsers, Electron services, IPC contracts,
 * diagnostics, knowledge base, and backward-compatible project metadata.
 */

export type UnityRuntimeType = 'mono' | 'il2cpp' | 'editor' | 'unknown';

export type UnityBuildType =
  | 'editor_project'
  | 'standalone_windows_x64'
  | 'standalone_windows_x86'
  | 'standalone_windows_unknown_arch'
  | 'unknown';

export type UnityResourceLayout =
  | 'addressables'
  | 'asset_bundles'
  | 'traditional_data'
  | 'editor_assets'
  | 'mixed'
  | 'unknown';

export type UnitySupportLevel =
  | 'fully_supported'
  | 'supported_with_limitations'
  | 'extraction_only'
  | 'read_only_inspection'
  | 'unsupported_format'
  | 'failed_verification';

export type UnityCompressionType = 'none' | 'lzma' | 'lz4' | 'lz4hc' | 'lzham' | 'unknown';

export type UnityLocalizationStrategyKind =
  | 'unity_localization_string_table'
  | 'addressables_bundle_patch'
  | 'asset_bundle_patch'
  | 'serialized_assets_patch'
  | 'loose_localization_files'
  | 'xliff_patch'
  | 'mixed_unity_patch'
  | 'extraction_only_il2cpp_or_remote';

export interface EngineCapabilityMatrixEntry {
  detection: UnitySupportLevel;
  extraction: UnitySupportLevel;
  translation: UnitySupportLevel;
  fontModification: UnitySupportLevel;
  assetRebuilding: UnitySupportLevel;
  packaging: UnitySupportLevel;
  runtimeVerification: UnitySupportLevel;
}

export interface EngineCapabilityReport {
  overall: UnitySupportLevel;
  capabilities: EngineCapabilityMatrixEntry;
  supportedOperations: string[];
  limitations: string[];
  notes: string[];
}

export interface UnityDetectionResult {
  gameName: string;
  engine: 'Unity' | 'Unknown';
  engineVersion: string;
  unityMajor?: number;
  unityYear?: number;
  confidenceScore: number;
  buildType: UnityBuildType;
  runtime: UnityRuntimeType;
  targetPlatform: string;
  architecture: 'x64' | 'x86' | 'unknown';
  resourceLayout: UnityResourceLayout;
  mainExecutable: string;
  dataDirRelative?: string;
  hasUnityPlayerDll: boolean;
  hasGameAssemblyDll: boolean;
  hasGlobalGameManagers: boolean;
  hasGlobalMetadataDat: boolean;
  hasManagedDir: boolean;
  hasMonoBleedingEdge: boolean;
  hasIl2CppData: boolean;
  hasStreamingAssets: boolean;
  hasAddressables: boolean;
  hasAssetBundles: boolean;
  hasUnityLocalizationPackage: boolean;
  discoveredLocalizationSystems: string[];
  recommendedStrategy: UnityLocalizationStrategyKind;
  signals: string[];
  limitations: string[];
  supportedOperations: string[];
  capabilities: EngineCapabilityReport;
}

export interface UnityProjectProfile {
  buildType: UnityBuildType;
  runtime: UnityRuntimeType;
  resourceLayout: UnityResourceLayout;
  architecture: 'x64' | 'x86' | 'unknown';
  dataDirRelative?: string;
  hasAddressables: boolean;
  hasAssetBundles: boolean;
  hasUnityLocalizationPackage: boolean;
  hasGlobalMetadataDat: boolean;
  hasRemoteAddressables?: boolean;
  remoteAddressableUrls?: string[];
  discoveredLocalizationSystems: string[];
  recommendedStrategy: UnityLocalizationStrategyKind;
  serializedFormatVersions: number[];
  bundleCompressionTypes: UnityCompressionType[];
  localeFormatDetected?: string;
  adapterVersion: string;
  compatibilityVersionRange?: string;
  lastInspectedAt: string;
}

export interface UnityCompatibilityMatrixEntry {
  id: string;
  label: string;
  versionRange: string;
  serializedFormats: string;
  extraction: UnitySupportLevel;
  modification: UnitySupportLevel;
  rebuild: UnitySupportLevel;
  compressionSupport: UnityCompressionType[];
  platformRestrictions: string[];
  knownLimitations: string[];
  toolName: string;
  toolVersion: string;
  license: string;
  testCoverage: 'tested_synthetic' | 'partial_synthetic' | 'untested';
  knownFailures: string[];
}

export interface UnitySerializedObjectInfo {
  pathId: string;
  byteStart: number;
  byteSize: number;
  typeId: number;
  classId: number;
  className: string;
  stripped?: boolean;
}

export interface UnitySerializedFileExternal {
  tempEmpty: string;
  guidHex: string;
  type: number;
  pathName: string;
}

export interface UnitySerializedTypeInfo {
  classId: number;
  isStrippedType: boolean;
  scriptTypeIndex: number;
  scriptIdHex?: string;
  oldTypeHashHex?: string;
  /** Original raw TypeTree bytes (when enableTypeTree === true) for lossless write-back */
  rawTypeTreeBytes?: Uint8Array;
}

export interface UnitySerializedScriptRef {
  localSerializedFileIndex: number;
  localIdentifierInFile: string;
}

export interface UnityMonoScriptRecord {
  pathId: string;
  name: string;
  className: string;
  namespace: string;
  assemblyName: string;
}

export interface UnityMonoBehaviourRecord {
  pathId: string;
  typeId: number;
  name: string;
  gameObjectFileId: number;
  gameObjectPathId: string;
  enabled: boolean;
  scriptFileId: number;
  scriptPathId: string;
  scriptClassName?: string;
  scriptNamespace?: string;
  scriptAssemblyName?: string;
  externalScriptFile?: string;
  hasTypeTree: boolean;
  rawObjectByteStart: number;
  rawObjectByteSize: number;
}

export interface UnitySerializedFileHeader {
  metadataSize: number;
  fileSize: number;
  formatVersion: number;
  dataOffset: number;
  bigEndian: boolean;
  unityVersion: string;
  targetPlatform: number;
  enableTypeTree: boolean;
}

export interface UnityTextAssetRecord {
  pathId: string;
  name: string;
  scriptBytesOffset: number;
  scriptByteLength: number;
  text: string;
  isUtf8Text: boolean;
  textEncoding?: 'utf-8' | 'utf-16le' | 'utf-16be' | 'binary';
  hadBom?: boolean;
  dataOffsetInFile: number;
  rawObjectByteStart: number;
  rawObjectByteSize: number;
}

export interface UnityFontAssetRecord {
  pathId: string;
  name: string;
  kind: 'legacy_font' | 'tmp_font_asset';
  fontDataOffsetInObject?: number;
  fontDataLength?: number;
  sfntBytes?: Uint8Array;
  familyName?: string;
  styleName?: string;
  isDynamic?: boolean;
  atlasWidth?: number;
  atlasHeight?: number;
  glyphCount?: number;
  characterCodePoints?: number[];
  hasFallbackChain?: boolean;
  fallbackRefs?: string[];
  materialRef?: string;
  metrics?: {
    pointSize?: number;
    ascentLine?: number;
    descentLine?: number;
    lineHeight?: number;
    baseline?: number;
  };
  rawObjectByteStart: number;
  rawObjectByteSize: number;
}

export interface UnitySerializedFileStats {
  totalObjects: number;
  textAssetsTotal: number;
  textAssetsDecoded: number;
  textAssetsBinarySkipped: number;
  monoBehavioursTotal: number;
  monoBehavioursWithTypeTree: number;
  monoBehavioursWithoutTypeTree: number;
  monoScriptsTotal: number;
  fontAssetsTotal: number;
  externalFileCount: number;
  metadataSizeBytes: number;
  metadataEndOffset: number;
}

export interface UnityParsedSerializedFile {
  header: UnitySerializedFileHeader;
  types: UnitySerializedTypeInfo[];
  objects: UnitySerializedObjectInfo[];
  scriptTypes: UnitySerializedScriptRef[];
  externals: UnitySerializedFileExternal[];
  textAssets: UnityTextAssetRecord[];
  fontAssets: UnityFontAssetRecord[];
  monoScripts: UnityMonoScriptRecord[];
  monoBehaviours: UnityMonoBehaviourRecord[];
  /** TypeTree ASTs keyed by type index when enableTypeTree === true */
  typeTreesByTypeIndex?: Record<number, unknown>;
  stats?: UnitySerializedFileStats;
  warnings: string[];
}

export interface UnityBundleBlockInfo {
  uncompressedSize: number;
  compressedSize: number;
  flags: number;
  compression: UnityCompressionType;
}

export interface UnityBundleNode {
  offset: number;
  size: number;
  flags: number;
  path: string;
}

export interface UnityParsedAssetBundle {
  signature: 'UnityFS' | 'UnityRaw' | 'UnityWeb';
  formatVersion: number;
  playerVersion: string;
  engineVersion: string;
  totalFileSize: number;
  compressedBlocksInfoSize: number;
  uncompressedBlocksInfoSize: number;
  flags: number;
  blocksInfoCompression: UnityCompressionType;
  blocksInfoAtEnd: boolean;
  blocks: UnityBundleBlockInfo[];
  nodes: UnityBundleNode[];
  dataSectionOffset: number;
  decompressedData: Uint8Array;
  warnings: string[];
}

export interface UnityAddressablesCatalogSummary {
  catalogPath: string;
  catalogFormat: 'json' | 'bin';
  hashPath?: string;
  settingsPath?: string;
  locatorId?: string;
  internalIds: string[];
  localBundles: string[];
  remoteUrls: string[];
  providerIds: string[];
  hasRemoteContent: boolean;
  bundleDependencies: Record<string, string[]>;
  entryCount: number;
  warnings: string[];
}

export interface UnityStringTableEntry {
  sharedId: string;
  key: string;
  value: string;
  isSmart: boolean;
  comment?: string;
  locale: string;
  tableCollectionName: string;
  collectionGuid?: string;
}

export interface UnityLocalizationTable {
  collectionName: string;
  collectionGuid?: string;
  locale: string;
  fallbackLocale?: string;
  sharedTablePath?: string;
  tablePath: string;
  entries: UnityStringTableEntry[];
  isAddressable?: boolean;
  warnings: string[];
}

export interface UnityBuildManifestFileRecord {
  sourceFile: string;
  modifiedFile: string;
  originalSha256: string;
  newSha256: string;
  originalSizeBytes: number;
  newSizeBytes: number;
  assetIdentity: string;
  translationCount: number;
  fontChanges: string[];
  dependencies: string[];
  packagingMethod:
    | 'loose_file'
    | 'unity_serialized_file'
    | 'unity_fs_bundle'
    | 'unity_addressables'
    | 'unity_localization_table'
    | 'unity_xliff'
    | 'unity_yaml'
    | 'unity_font_asset';
  validationPassed: boolean;
  roundTripPassed: boolean;
  untouchedObjectsVerified: boolean;
  validationErrors: string[];
  installDestination?: string;
}

export interface EngineValidationLayers {
  parserValidation: boolean;
  serializationRoundTrip: boolean;
  packageIntegrity: boolean;
  runtimeCompatibility: 'verified' | 'not_executed' | 'unsupported';
  inGameVisualVerification: 'verified' | 'not_executed';
}

export interface UnityBuildManifest {
  manifestVersion: '1.0';
  engine: 'Unity';
  engineVersion: string;
  runtime: UnityRuntimeType;
  strategy: UnityLocalizationStrategyKind;
  builtAt: string;
  outputDir: string;
  files: UnityBuildManifestFileRecord[];
  catalogUpdates: Array<{
    catalogPath: string;
    hashPath?: string;
    updatedBundleRefs: number;
    previousHash?: string;
    newHash?: string;
    validated: boolean;
  }>;
  totalTranslationsApplied: number;
  totalFontChanges: number;
  validationLayers: EngineValidationLayers;
  warnings: string[];
  errors: string[];
}

export interface UnityDiagnosticIssue {
  code:
    | 'UNITY_DETECTION_UNCERTAIN'
    | 'UNITY_UNSUPPORTED_VERSION'
    | 'UNITY_UNKNOWN_SERIALIZED_FORMAT'
    | 'UNITY_BUNDLE_PARSE_FAILED'
    | 'UNITY_ADDRESSABLES_CATALOG_MISSING'
    | 'UNITY_REMOTE_CONTENT_MISSING'
    | 'UNITY_BROKEN_ASSET_REFERENCE'
    | 'UNITY_MISSING_DEPENDENCY'
    | 'UNITY_UNSUPPORTED_COMPRESSION'
    | 'UNITY_TEXT_EXTRACTION_FAILED'
    | 'UNITY_DUPLICATE_ENTRY_IDENTITY'
    | 'UNITY_FONT_MISSING_GLYPH'
    | 'UNITY_TMP_STATIC_ATLAS_INCOMPATIBLE'
    | 'UNITY_SERIALIZATION_FAILED'
    | 'UNITY_INVALID_REBUILT_RESOURCE'
    | 'UNITY_IL2CPP_CODE_STRINGS_LIMITATION'
    | 'UNITY_RUNTIME_LOCALIZATION_UNCERTAIN'
    | 'UNITY_INSTALL_CONFLICT';
  severity: 'error' | 'warning' | 'info';
  message: string;
  filePath?: string;
  detail?: string;
}
