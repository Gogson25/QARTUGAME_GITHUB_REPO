import type { FontInspectionResult } from './parsers/fontInspector.js';
import type { SubtitleCue } from './parsers/textFormats.js';
import type {
  EngineCapabilityReport,
  EngineValidationLayers,
  UnityBuildManifest,
  UnityDiagnosticIssue,
  UnityProjectProfile,
} from './parsers/unity/unityTypes.js';

export type InterfaceLang = 'ka' | 'en';

export type NavSection =
  | 'dashboard'
  | 'setup'
  | 'games'
  | 'overview'
  | 'archives'
  | 'translation'
  | 'glossary'
  | 'tm'
  | 'models'
  | 'fonts'
  | 'audio'
  | 'review'
  | 'resources'
  | 'build'
  | 'backups'
  | 'diagnostics'
  | 'tools'
  | 'settings'
  | 'help'
  | 'about';

export type WorkflowStage = 'scan' | 'extract' | 'translate' | 'review' | 'build';

export type SaveStateStatus =
  | 'saved'
  | 'saving'
  | 'unsaved'
  | 'recovery_available'
  | 'error';

export interface SaveStateInfo {
  status: SaveStateStatus;
  lastSavedAt?: string;
  dirtyCount: number;
  error?: string;
}

export type ProcessingMode = 'balanced' | 'performance' | 'conservative';

export type ExtractionCategory =
  | 'primary_localization'
  | 'structured_text'
  | 'unreal_asset_text'
  | 'raw_diagnostic';

export type GameEngineType = 'UE4' | 'UE5' | 'Unity' | 'Unknown';

export type PlatformSource = 'steam' | 'epic' | 'manual' | 'file';

export type ProjectStatus =
  | 'imported'
  | 'scanning'
  | 'extracted'
  | 'translating'
  | 'validated'
  | 'built'
  | 'installed'
  | 'tested_in_game';

export type TranslationStatus =
  | 'untranslated'
  | 'ai_draft'
  | 'needs_review'
  | 'translated'
  | 'verified'
  | 'unchanged'
  | 'skipped'
  | 'error';

export type TranslationMode = 'natural' | 'cinematic' | 'contextual' | 'literary' | 'ui' | 'manual';

export type AssetCategory = 'archive' | 'text' | 'font' | 'audio' | 'subtitle' | 'config' | 'other';

export type ResourceType =
  | 'PAK_ARCHIVE'
  | 'IOSTORE_CONTAINER'
  | 'LOCALIZATION_RESOURCE'
  | 'FONT_RESOURCE'
  | 'AUDIO_RESOURCE'
  | 'TEXT_RESOURCE'
  | 'UNREAL_ASSET'
  | 'UNITY_SERIALIZED_ASSET'
  | 'UNITY_ASSET_BUNDLE'
  | 'UNITY_ADDRESSABLES'
  | 'UNITY_LOCALIZATION_TABLE'
  | 'UNITY_TMP_FONT'
  | 'UNITY_MANAGED_ASSEMBLY'
  | 'UNITY_IL2CPP_METADATA'
  | 'OTHER';

export type ArchiveInspectionStatus =
  | 'ready_to_inspect'
  | 'inspecting'
  | 'index_readable'
  | 'encryption_key_required'
  | 'unsupported_version'
  | 'missing_compression_dependency'
  | 'repak_not_installed'
  | 'corrupted_archive'
  | 'inspection_failed';

export type TranslationProfileId =
  | 'natural_ka'
  | 'cinematic'
  | 'casual'
  | 'formal'
  | 'humorous'
  | 'dark_serious'
  | 'historical'
  | 'fantasy'
  | 'military'
  | 'scifi'
  | 'street'
  | 'minimal_ui';

export interface GameProject {
  id: string;
  name: string;
  executable: string;
  developer: string;
  publisher: string;
  releaseYear: string;
  engine: GameEngineType;
  engineVersion: string;
  gameDir: string;
  platform: PlatformSource;
  steamAppId?: string;
  coverUrl?: string;
  installSizeBytes: number;
  sourceLanguage: string;
  targetLanguage: string;
  availableLanguages: string[];
  archiveFormats: string[];
  encryptionDetected: boolean;
  aesKeyConfigured: boolean;
  aesKeyHint?: string;
  antiCheatDetected: boolean;
  antiCheatName?: string;
  status: ProjectStatus;
  patchInstallPath: string;
  patchPathVerified: boolean;
  launchExecutablePath?: string;
  lastWorkflowStage?: WorkflowStage;
  lastTestBuildId?: string;
  aiProfile: TranslationProfileId;
  aiInstructions: string;
  lastModified: string;
  createdAt: string;
  stats: ProjectStats;
  extractionReport: ExtractionReport;
  extractionProfile?: ExtractionProfile;
  lastExtractionCounts?: ExtractionScanCounts;
  lastExtractionResources?: ExtractionResourceReport[];
  extractionHistory?: ExtractionRunHistoryEntry[];
  detectedProjectRoot?: string;
  adaptivePlan?: UeAdaptiveExtractionPlan;
  buildStrategy?: UeBuildStrategyProfile;
  // Unified multi-engine metadata (backward-compatible optional fields)
  adapterId?: string;
  detectedBuildType?: string;
  detectedRuntime?: string;
  detectedPlatform?: string;
  engineCapabilities?: EngineCapabilityReport;
  unityProfile?: UnityProjectProfile;
}

export interface ProjectStats {
  totalStrings: number;
  translatedStrings: number;
  aiDraftStrings: number;
  needsReviewStrings: number;
  verifiedStrings: number;
  skippedStrings: number;
  errorStrings: number;
  totalFonts: number;
  replacedFonts: number;
  totalAudio: number;
  localizedAudio: number;
  uniqueVisibleStrings?: number;
  duplicateVisibleStrings?: number;
  manualTranslatedStrings?: number;
  untranslatedStrings?: number;
  georgianValidatedStrings?: number;
  uassetTranslatedStrings?: number;
  locresTranslatedStrings?: number;
}

export type ExtractionProfile = 'localization_only' | 'localization_and_fonts' | 'full_advanced';

export type LocalizationTargetOwnership =
  | 'game'
  | 'engine'
  | 'engine_plugin'
  | 'third_party_plugin'
  | 'plugin'
  | 'unknown';

export interface LocalizationTargetInventoryItem {
  targetName: string;
  culture: string;
  sourcePath: string;
  archiveOrigin: string;
  locresVersion?: number;
  entryCount: number;
  rawEntryCount: number;
  parseStatus: 'parsed' | 'skipped' | 'unsupported' | 'error';
  ownership: LocalizationTargetOwnership;
  pluginName?: string;
  layoutKind: 'standard' | 'plugin' | 'l10n' | 'flattened' | 'filename_suffix' | 'custom';
  includedInMainTable: boolean;
  exclusionReason?: string;
  errorDetail?: string;
  warnings: string[];
}

export type UnrealCompatibilityState =
  | 'verified_ue4'
  | 'verified_ue5'
  | 'verified_unity'
  | 'possible_unreal'
  | 'possible_unity'
  | 'unsupported_engine'
  | 'inaccessible';

export type UnrealPackagingProfile =
  | 'pak'
  | 'iostore'
  | 'mixed_pak_iostore'
  | 'loose'
  | 'unknown';

export interface DetectedGameItem {
  name: string;
  gameDir: string;
  platform: PlatformSource;
  steamAppId?: string;
  epicAppName?: string;
  epicCatalogItemId?: string;
  engine?: GameEngineType;
  engineVersion?: string;
  compatibilityState?: UnrealCompatibilityState;
  packagingProfile?: UnrealPackagingProfile;
  confidenceScore?: number;
  detectionSignals?: string[];
  exclusionReason?: string;
}

export interface ArtworkPreviewResult {
  key: string;
  dataUrl?: string;
  imageUrl?: string;
  source: ArtworkSource;
  steamAppId?: string;
  externalId?: string;
  titleMatched?: string;
  cached: boolean;
  error?: string;
}

export interface ExtractionResourceReport {
  id: string;
  archivePath: string;
  internalPath: string;
  detectedLanguage: string;
  isEngineResource: boolean;
  isModResource?: boolean;
  localizationTarget?: string;
  locresVersion?: number;
  uniqueValueCount?: number;
  locmetaVersion?: number;
  locmetaNativeCulture?: string;
  locmetaNativeLocRes?: string;
  locmetaCompiledCultures?: string[];
  locmetaIsUgc?: boolean;
  locmetaHeaderHex?: string;
  locmetaDetectedGuid?: string;
  locmetaVersionByte?: number;
  ownership?: LocalizationTargetOwnership;
  ownershipReason?: string;
  pluginName?: string;
  resourceType: ResourceType;
  extractionCategory?: ExtractionCategory;
  parserUsed:
    | 'parseLocres'
    | 'parseLocmeta'
    | 'parsePo'
    | 'parseManifest'
    | 'parseSubtitle'
    | 'QartuUeHelper'
    | 'textFormat'
    | 'fontInspector'
    | 'UnitySerializedFile'
    | 'I2Localization'
    | 'UnityMonoBehaviour'
    | 'UnitySQLite'
    | 'UnityAssetBundle'
    | 'UnityAddressables'
    | 'UnityLocalization'
    | 'UnityFontProcessor'
    | 'UnityTextParser'
    | 'none';
  rawEntriesFound: number;
  validEntriesCount: number;
  duplicateCount: number;
  invalidCount: number;
  excludedCount?: number;
  exclusionReason?: string;
  fileSizeBytes?: number;
  sha256?: string;
  status: 'parsed' | 'skipped' | 'unsupported' | 'error';
  includedInMainTable: boolean;
  warnings: string[];
  errors: string[];
}

export interface ResourceFingerprint {
  archivePath: string;
  internalPath: string;
  sizeBytes: number;
  sha256: string;
  entryCount: number;
  detectedLanguage: string;
  capturedAt: string;
}

export interface ExtractionScanCounts {
  archivesInspected: number;
  locresDiscovered: number;
  locresParsed: number;
  locresEntries?: number;
  stringTableEntries?: number;
  dataTableEntries?: number;
  ftextEntries?: number;
  normalExportFtextEntries?: number;
  fstringEntries?: number;
  otherStructuredEntries?: number;
  examinedAssetsCount?: number;
  rawCandidates: number;
  rawDiagnosticCandidates?: number;
  locresEntriesParsed: number;
  validUniqueEntries: number;
  duplicateEntries: number;
  invalidRecords: number;
  excludedEntries?: number;
  skippedResources?: number;
  skippedByCapCount?: number;
  unsupportedResources: number;
  fontsDiscovered: number;
  audioDiscovered: number;
  elapsedSeconds: number;
}

export interface ExtractionRunHistoryEntry {
  id: string;
  timestamp: string;
  profile: ExtractionProfile;
  counts: ExtractionScanCounts;
  resources: ExtractionResourceReport[];
  warnings: string[];
}

export interface ExtractionReport {
  extractedTextAssets: number;
  extractedFonts: number;
  extractedAudio: number;
  supportedNotExtracted: number;
  partiallySupportedFormats: string[];
  unsupportedFormats: string[];
  encryptedArchives: string[];
  requiresGameAdapter: boolean;
  notes: string[];
}

export interface DiscoveredAsset {
  id: string;
  projectId: string;
  relativePath: string;
  format: string;
  category: AssetCategory;
  resourceType?: ResourceType;
  sizeBytes: number;
  isEngineBuiltIn: boolean;
  encrypted: boolean;
  supported: boolean;
  supportLevel: 'full' | 'partial' | 'unsupported' | 'encrypted';
  selected: boolean;
  itemCount?: number;
  entryCount?: number;
  archiveStatus?: ArchiveInspectionStatus;
  diagnosticReason?: string;
  archiveInfo?: ArchiveInfo;
  notes?: string;
}

export interface TranslationHistoryRevision {
  text: string;
  status: TranslationStatus;
  source: TranslationEntry['translationSource'];
  timestamp: string;
}

export interface TranslationEntry {
  id: string;
  projectId: string;
  sourceKey: string;
  namespace: string;
  sourceHash?: number;
  sourceText: string;
  translatedText: string;
  sourceLang: string;
  targetLang: string;
  filePath: string;
  assetType:
    | 'locres'
    | 'string_table'
    | 'data_table'
    | 'dialogue'
    | 'ui'
    | 'subtitle'
    | 'uasset'
    | 'po'
    | 'csv'
    | 'json'
    | 'xml'
    | 'ini'
    | 'manifest'
    | 'unity_string_table'
    | 'unity_text_asset'
    | 'unity_serialized'
    | 'unity_tmp_text'
    | 'unity_ui_text'
    | 'unity_uxml'
    | 'unity_xliff'
    | 'unity_yaml'
    | 'unity_bundle'
    | 'unity_addressable'
    | 'unity_strings';
  category: 'dialogue' | 'ui' | 'quest' | 'item' | 'tutorial' | 'subtitle' | 'system' | 'achievement';
  speaker?: string;
  contextNote?: string;
  previousLine?: string;
  nextLine?: string;
  status: TranslationStatus;
  translationSource: 'manual' | 'gemini' | 'local_ai' | 'tm' | 'glossary' | 'none';
  aiGenerated: boolean;
  aiModel?: string;
  bookmarked: boolean;
  tags: string[];
  notes: string;
  sceneId?: string;
  screenshotId?: string;
  audioClipId?: string;
  validationWarnings: ValidationIssue[];
  reviewSuggestion?: GeminiReviewResult;
  history?: TranslationHistoryRevision[];
  lastModified: string;
  maxLength?: number;
  parserUsed?: string;
  archivePath?: string;
  validationStatus?: 'valid' | 'warning' | 'rejected';
  sourceCulture?: string;
  sourceKind?:
    | 'locres'
    | 'string_table'
    | 'data_table'
    | 'ftext'
    | 'fstring'
    | 'subtitle'
    | 'unity_string_table'
    | 'unity_text_asset'
    | 'unity_tmp'
    | 'unity_ui_text'
    | 'unity_uxml'
    | 'unity_xliff'
    | 'unity_custom'
    | 'other';
  historyType?: string;
  cultureInvariant?: boolean;
  exportClass?: string;
  objectPath?: string;
  owningPackage?: string;
  ownership?: LocalizationTargetOwnership;
  isModResource?: boolean;
}

export interface ValidationIssue {
  code:
    | 'missing_token'
    | 'added_token'
    | 'duplicate_token'
    | 'altered_token'
    | 'untranslated_same'
    | 'low_georgian_ratio'
    | 'cyrillic_leak'
    | 'glossary_mismatch'
    | 'length_overflow'
    | 'empty_translation'
    | 'broken_markup';
  severity: 'error' | 'warning' | 'info';
  messageKa: string;
  messageEn: string;
  detail?: string;
}

export interface GlossaryTerm {
  id: string;
  projectId: string;
  sourceTerm: string;
  targetTerm: string;
  context?: string;
  alternatives: string[];
  locked: boolean;
  category: string;
}

export interface CharacterProfile {
  id: string;
  projectId: string;
  name: string;
  gender: 'male' | 'female' | 'neutral' | 'unknown';
  role: string;
  personality: string;
  formality: 'formal' | 'casual' | 'mixed' | 'archaic';
  speechStyle: string;
  commonExpressions: string[];
  relationships: string;
}

export type TmApprovalStatus = 'approved' | 'unreviewed' | 'needs_review' | 'rejected' | 'outdated';

export type TmScope = 'global' | 'project';

export type TmMatchType = 'exact' | 'normalized' | 'fuzzy' | 'contextual';

export type TmConfidenceBand = 'exact' | 'extremely_similar' | 'high' | 'possible' | 'weak';

export interface TmVersionRecord {
  previousText: string;
  updatedText: string;
  changedAt: string;
  changeSource: 'manual' | 'ai_edit' | 'import' | 'merge' | 'review';
  reason?: string;
}

export interface TranslationMemoryEntry {
  id: string;
  sourceText: string;
  targetText: string;
  sourceLang: string;
  targetLang: string;
  projectId?: string;
  projectName: string;
  contextCategory: string;
  approved: boolean;
  updatedAt: string;
  // Translation Memory 2.0 extended context & lifecycle fields (all optional for safe migration)
  approvalStatus?: TmApprovalStatus;
  scope?: TmScope;
  speaker?: string;
  filePath?: string;
  namespace?: string;
  sourceKey?: string;
  sceneId?: string;
  genre?: string;
  formality?: 'formal' | 'casual' | 'mixed' | 'archaic';
  personality?: string;
  contextNote?: string;
  glossaryTerms?: string[];
  translationSource?: TranslationEntry['translationSource'];
  aiModel?: string;
  createdAt?: string;
  reuseCount?: number;
  exactMatchCount?: number;
  fuzzyMatchCount?: number;
  contextualMatchCount?: number;
  lastReusedAt?: string;
  inappropriate?: boolean;
  versionHistory?: TmVersionRecord[];
}

export interface TmSettings {
  enabled: boolean;
  enableGlobal: boolean;
  enableProject: boolean;
  priority: 'project_first' | 'global_first';
  autoApplyExactApproved: boolean;
  autoApplyNormalizedApproved: boolean;
  minFuzzyPct: number;
  extremelySimilarPct: number;
  highSimilarityPct: number;
  excludedProjectIds: string[];
  preserveCaseInExact: boolean;
  preservePunctuationInExact: boolean;
  maxExamplesForAi: number;
}

export interface TmMatchResult {
  entry: TranslationMemoryEntry;
  similarityPct: number;
  baseSimilarityPct: number;
  contextScore: number;
  matchType: TmMatchType;
  confidenceBand: TmConfidenceBand;
  exact: boolean;
  placeholderCompatible: boolean;
  reasons: string[];
  glossaryConflicts: Array<{ sourceTerm: string; expectedTarget: string }>;
}

export interface TmUsageEvent {
  id: string;
  tmId: string;
  projectId?: string;
  matchType: TmMatchType;
  reused: boolean;
  avoidedGeminiRequest: boolean;
  estimatedTokensSaved?: number;
  timestamp: string;
}

export interface TmAnalytics {
  totalRecords: number;
  approvedRecords: number;
  unreviewedRecords: number;
  needsReviewRecords: number;
  rejectedRecords: number;
  outdatedRecords: number;
  globalRecords: number;
  projectRecords: number;
  exactMatches: number;
  fuzzyMatches: number;
  contextualMatches: number;
  totalReuses: number;
  avoidedGeminiRequests: number;
  estimatedTokensSaved: number | null;
  avgTokensPerEntryMeasured: number | null;
  topReused: Array<{ id: string; sourceText: string; targetText: string; reuseCount: number; projectName: string }>;
  topRepeatedSources: Array<{ sourceText: string; count: number }>;
  growthByDay: Array<{ date: string; count: number }>;
}

export interface TmImportPreview {
  totalParsed: number;
  newRecords: TranslationMemoryEntry[];
  duplicates: Array<{ incoming: TranslationMemoryEntry; existing: TranslationMemoryEntry }>;
  conflicts: Array<{ incoming: TranslationMemoryEntry; existing: TranslationMemoryEntry }>;
  invalid: Array<{ index: number; reason: string; raw?: string }>;
}

export interface TmPageRequest {
  offset?: number;
  limit?: number;
  search?: string;
  scope?: 'all' | TmScope;
  approvalStatus?: 'all' | TmApprovalStatus;
  projectId?: string;
  category?: string;
}

export interface TmPageResult {
  entries: TranslationMemoryEntry[];
  total: number;
  offset: number;
  limit: number;
}

export type GameFontWorkflowStatus =
  | 'needs_georgian'
  | 'georgian_supported'
  | 'replacement_assigned'
  | 'ready_for_build'
  | 'rebuild_required'
  | 'composite_font'
  | 'offline_atlas'
  | 'stale'
  | 'failed'
  | 'unsupported_structure'
  | 'manual_inspection'
  | 'no_replacement_needed';

export type GameFontCompatibilityStatus = 'full' | 'partial' | 'unsupported' | 'manual_inspection';

export type FontReferenceCategory =
  | 'ui'
  | 'menu'
  | 'settings'
  | 'pause'
  | 'inventory'
  | 'subtitle'
  | 'dialogue'
  | 'hud'
  | 'loading'
  | 'notification'
  | 'credits'
  | 'unknown';

export interface FontReferenceEdge {
  assetPath: string;
  assetName?: string;
  assetClass?: string;
  category: FontReferenceCategory;
  relation: 'direct' | 'transitive';
  viaAssetPath?: string;
}

export interface CompositeSubTypefaceInfo {
  name: string;
  styleName?: string;
  fontAssetPath?: string;
  resolvedGameFontId?: string;
  characterRanges?: string[];
  codePointRanges?: Array<{ from: number; to: number }>;
  hasUnicodeRange?: boolean;
  isPrimary?: boolean;
}

export interface GameFontAsset {
  id: string;
  projectId: string;
  name: string;
  internalPath: string;
  format: 'ttf' | 'otf' | 'uasset' | 'ufont' | 'composite';
  sizeBytes: number;
  usedInGame: boolean;
  hasGeorgianGlyphs: boolean;
  georgianCoveragePct: number;
  missingCharsSample: string[];
  replacementFontId?: string;
  status: 'needs_replacement' | 'assigned' | 'validated' | 'unsupported';
  adapterNote?: string;
  inspection?: FontInspectionResult;
  // Extended real Unreal discovery & font replacement fields
  assetCategory?: 'game' | 'engine';
  assetName?: string;
  unrealClass?: 'UFont' | 'FontFace' | 'CompositeFont' | 'Texture2D' | 'SFNT' | string;
  storageKind?: 'standalone_sfnt' | 'ufont_container' | 'embedded_fontface' | 'composite_font' | 'offline_atlas' | 'unknown';
  familyName?: string;
  subfamilyName?: string;
  fontWeight?: number;
  fontStyle?: 'normal' | 'italic';
  isBold?: boolean;
  isItalic?: boolean;
  extractionState?: 'complete' | 'partial' | 'unsupported' | 'failed';
  compatibilityStatus?: GameFontCompatibilityStatus;
  workflowStatus?: GameFontWorkflowStatus;
  isOfflineAtlas?: boolean;
  isVariableFont?: boolean;
  hasInlineSfnt?: boolean;
  isSharedFont?: boolean;
  referencedByAssets?: string[];
  referencedCategories?: FontReferenceCategory[];
  referenceEdges?: FontReferenceEdge[];
  compositeSubFaces?: CompositeSubTypefaceInfo[];
  companions?: string[];
  extractedPreviewPath?: string;
  archivePath?: string;
  sourceHash?: string;
  rebuiltOutputPath?: string;
  rebuildValidated?: boolean;
  lastBuildStatus?: 'rebuilt' | 'validated' | 'skipped' | 'failed' | 'none';
  lastBuildError?: string;
  lastBuildMethod?: FontBuildManifestEntry['rebuiltMethod'];
  lastScannedAt?: string;
  noReplacementNeeded?: boolean;
  isStale?: boolean;
}

export interface UserFontItem {
  id: string;
  projectId: string; // Project ID or 'global'
  name: string;
  fileName: string;
  storedPath: string; // App-managed copy path (or browser idb key)
  format: 'ttf' | 'otf';
  sha256: string;
  sizeBytes: number;
  license: string;
  redistributable: boolean;
  addedAt: string;
  inspection: FontInspectionResult;
}

export type IntegrationApplyMode = 'selected' | 'needs_georgian' | 'all_compatible' | 'force_all_compatible';

export interface FontBuildTotals {
  discovered: number;
  alreadyGeorgian: number;
  assigned: number;
  rebuilt: number;
  validated: number;
  manualInspection: number;
  noReplacementNeeded: number;
  skipped: number;
  failed: number;
}

export type FontPipelineState =
  | 'discovered'
  | 'extracted'
  | 'already_georgian'
  | 'no_replacement_needed'
  | 'assigned'
  | 'rebuilt'
  | 'validated'
  | 'staged'
  | 'packaged'
  | 'skipped'
  | 'failed';

export interface DuplicateBinaryGroup {
  sha256: string;
  sizeBytes?: number;
  familyName?: string;
  subfamilyName?: string;
  paths: string[];
  distinctStyleCount: number;
  isCollapse: boolean;
}

export interface EngineFontDependencyLink {
  slatePath: string;
  engineFacePath: string;
  slatePresent: boolean;
  engineFacePresent: boolean;
  slateAssigned: boolean;
  engineFaceAssigned: boolean;
  synced: boolean;
}

export type PakParityResourceStatus =
  | 'present_validated'
  | 'base_game_valid'
  | 'intentionally_omitted'
  | 'missing_required';

export interface PakParityResourceEntry {
  internalPath: string;
  category: '5_ui_font' | 'engine_fontface' | 'slate_font' | 'legacy_slate_font' | 'datatable' | 'locres' | 'other';
  presentInPak: boolean;
  sizeBytes?: number;
  sha256?: string;
  familyName?: string;
  subfamilyName?: string;
  mkhedruliCount?: number;
  mtavruliCount?: number;
  asomtavruliCount?: number;
  nuskhuriCount?: number;
  projectMissingMtavruli?: string[];
  assigned?: boolean;
  replacementFontName?: string;
  pipelineState?: FontPipelineState;
  parityStatus: PakParityResourceStatus;
  reason: string;
  stageLost?: 'scan' | 'extraction' | 'assignment' | 'rebuild' | 'staging' | 'packaging' | null;
}

export interface PakParityReport {
  generatedAt: string;
  referenceProfile?: string;
  totalPakEntries: number;
  fontEntriesCount: number;
  fiveUiDiscoveredCount: number;
  fiveUiAssignedCount: number;
  fiveUiPackagedCount: number;
  fiveUiExpectedCount: number;
  fiveUiParityPassed: boolean;
  engineFontFacesDiscoveredCount: number;
  engineFontFacesPackagedCount: number;
  engineStyleCollapseDetected: boolean;
  duplicateBinaryGroups: DuplicateBinaryGroup[];
  engineFontFaceLinks: EngineFontDependencyLink[];
  locresCount: number;
  dataTableCount: number;
  projectMissingMtavruli: string[];
  missingExpectedPaths: string[];
  unexpectedPaths: string[];
  referenceAudit: PakParityResourceEntry[];
  allResources: PakParityResourceEntry[];
  fontParityPassed: boolean;
  failureReasons: string[];
  warnings: string[];
}

export interface FontBuildManifestEntry {
  gameFontId: string;
  gameFontName: string;
  originalInternalPath: string;
  originalFormat: GameFontAsset['format'];
  unrealClass?: string;
  storageKind?: GameFontAsset['storageKind'];
  replacementFontId: string;
  replacementFontName: string;
  replacementFormat: 'ttf' | 'otf' | 'curated';
  outputRelativePath: string;
  rebuiltMethod:
    | 'sfnt_direct'
    | 'ufont_sfnt_replace'
    | 'uasset_fontface_rebuild'
    | 'uasset_inline_sfnt_replace'
    | 'composite_subface_rebuild'
    | 'skipped_unsupported'
    | 'unassigned'
    | 'preserved_original';
  dependencyPaths?: string[];
  outputSha256?: string;
  sizeBytes?: number;
  familyName?: string;
  subfamilyName?: string;
  weightClass?: number;
  isBold?: boolean;
  isItalic?: boolean;
  mkhedruliCount?: number;
  asomtavruliCount?: number;
  mtavruliCount?: number;
  nuskhuriCount?: number;
  projectMissingMtavruli?: string[];
  sourceCategory?: '5_ui_font' | 'engine_fontface' | 'slate_font' | 'legacy_slate_font' | 'game_font' | 'engine_font';
  pipelineState?: FontPipelineState;
  omissionReason?: string;
  stageLost?: 'scan' | 'extraction' | 'assignment' | 'rebuild' | 'staging' | 'packaging';
  status?: 'rebuilt' | 'validated' | 'skipped' | 'failed';
  validated: boolean;
  warning?: string;
}

export interface FontDiagnosticIssue {
  id: string;
  fontId?: string;
  fontName: string;
  assetPath: string;
  severity: 'error' | 'warning' | 'info';
  category:
    | 'missing_georgian'
    | 'missing_mtavruli'
    | 'missing_project_chars'
    | 'unreplaced_subtitle'
    | 'unreplaced_screen'
    | 'composite_unmapped'
    | 'composite_missing_range'
    | 'offline_atlas'
    | 'embedded_unextracted'
    | 'variable_font'
    | 'duplicate_binary_collapse'
    | 'build_failed'
    | 'build_skipped'
    | 'stale_asset'
    | 'subtitle_text'
    | 'shared_font'
    | 'engine_only_scan'
    | 'manual_inspection';
  problemKa: string;
  problemEn: string;
  evidence: string;
  recommendationKa: string;
  recommendationEn: string;
  autoFixable: boolean;
}

export interface FontScreenUsageEntry {
  category: FontReferenceCategory;
  labelKa: string;
  labelEn: string;
  fonts: Array<{
    fontId: string;
    fontName: string;
    internalPath: string;
    relation: 'direct' | 'transitive';
    replaced: boolean;
    replacementFontName?: string;
    workflowStatus: GameFontWorkflowStatus;
  }>;
  coveredCount: number;
  unreplacedCount: number;
  status: 'covered' | 'partial' | 'unreplaced' | 'none';
}

export interface SubtitleFontAuditReport {
  status: 'ok' | 'warning' | 'error';
  subtitleFontCount: number;
  unreplacedSubtitleFontCount: number;
  subtitleFontNames: string[];
  unreplacedSubtitleFontNames: string[];
  subtitleWidgetRefs: string[];
  dialogueWaveRefs: string[];
  emptyOrInvisibleEntries: number;
  unbalancedRichTextEntries: number;
  unresolvedMaskEntries: number;
  fontsMissingMtavruli: string[];
  findings: FontDiagnosticIssue[];
  summaryKa: string;
  summaryEn: string;
}

export interface FontInventoryBreakdown {
  total: number;
  gameFonts: number;
  engineFonts: number;
  fontFace: number;
  compositeFont: number;
  ufont: number;
  standaloneSfnt: number;
  embeddedFontFace: number;
  offlineAtlas: number;
  alreadyGeorgian: number;
  needsGeorgian: number;
  assigned: number;
  validated: number;
  manualInspection: number;
  noReplacementNeeded: number;
  stale: number;
  failed: number;
}

export interface FontDiagnosticsReport {
  generatedAt: string;
  breakdown: FontInventoryBreakdown;
  issues: FontDiagnosticIssue[];
  screenUsage: FontScreenUsageEntry[];
  subtitleAudit: SubtitleFontAuditReport;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  autoFixableCount: number;
}

export type CultureActivationStrategy =
  | 'override_all'
  | 'override_existing'
  | 'selected_cultures'
  | 'both'
  | 'new_culture';

export interface LocalizationVerificationCheck {
  id:
    | 'pak_built'
    | 'locres_present'
    | 'virtual_paths_match'
    | 'mount_priority_ok'
    | 'target_match'
    | 'culture_match'
    | 'locres_keys_roundtrip'
    | 'runtime_verified';
  labelKa: string;
  labelEn: string;
  status: 'pass' | 'warning' | 'fail' | 'pending';
  detailKa?: string;
  detailEn?: string;
}

export interface PakIndexVerificationReport {
  reopened: boolean;
  pakPath: string;
  mountPoint?: string;
  pakVersion?: string;
  entryCount: number;
  locresPaths: string[];
  locmetaPaths?: string[];
  fontPaths: string[];
  dataTablePaths?: string[];
  allPaths?: string[];
  duplicatePaths: string[];
  duplicateBinaryGroups?: DuplicateBinaryGroup[];
  unexpectedRoots: string[];
  missingExpectedPaths: string[];
  locresSemanticVerified?: boolean;
  locresParsedEntriesCount?: number;
  locmetaSemanticVerified?: boolean;
  semanticValidationErrors?: string[];
  pakParity?: PakParityReport;
  error?: string;
}

export interface LocalizationActivationReport {
  status: 'validated' | 'warning' | 'not_loaded' | 'unsupported' | 'failed';
  targetCulture: string;
  expectedLocresPath: string;
  stagedLocresPaths?: string[];
  localizationTargetName?: string;
  detectedCultures?: string[];
  hasLocmeta?: boolean;
  pakMountPoint: string;
  pakPatchPrioritySuffix: boolean;
  pakVersion?: string;
  locresBytesWritten: number;
  locresEntriesWritten: number;
  georgianEntriesCount: number;
  culturePathValid: boolean;
  projectRootPrefix: string;
  cultureActivationStrategy: CultureActivationStrategy;
  overrideCulture?: string;
  roundTripValidated?: boolean;
  roundTripError?: string;
  pakVerification?: PakIndexVerificationReport;
  verificationChecks?: LocalizationVerificationCheck[];
  inGameVerified?: boolean;
  runtimeLogHints?: string[];
  iniConfigHints: string[];
  issuesKa: string[];
  issuesEn: string[];
}

export interface FontVerificationStage {
  id:
    | 'loaded'
    | 'georgian_coverage'
    | 'project_chars'
    | 'assigned'
    | 'references_mapped'
    | 'packaged'
    | 'archive_verified'
    | 'in_game_verified';
  order: number;
  labelKa: string;
  labelEn: string;
  status: 'pass' | 'warning' | 'fail' | 'pending';
  detailKa: string;
  detailEn: string;
}

export interface FontRenderingReport {
  status: 'full' | 'partial' | 'missing_glyphs' | 'not_applied' | 'unsupported_structure';
  totalGameFonts: number;
  needsReplacementCount: number;
  replacedCount: number;
  validatedRebuiltCount: number;
  integratedCount?: number;
  remainingOriginalCount?: number;
  unsupportedCount: number;
  offlineAtlasCount: number;
  fontCoveragePct: number | null;
  replacedFontNames?: string[];
  unreplacedFontNames?: string[];
  uncoveredScreens?: string[];
  compositeUnmappedWarnings?: string[];
  inGameVerified?: boolean;
  fontVerificationStages?: FontVerificationStage[];
  buildTotals?: FontBuildTotals;
  duplicateBinaryGroups?: DuplicateBinaryGroup[];
  missingEngineFontFaces?: string[];
  unreplaced5UiCount?: number;
  fiveUiTotalCount?: number;
  missingMtavruliCodePoints?: string[];
  pakParityStatus?: 'pass' | 'fail' | 'warning';
  warningsKa: string[];
  warningsEn: string[];
}

export interface GameFontScanResult {
  fonts: GameFontAsset[];
  scannedAt: string;
  sourceMode: 'game_dir' | 'archives' | 'mixed';
  cue4ParseUsed: boolean;
  warnings: string[];
}

export interface ReplacementFont {
  id: string;
  name: string;
  familyCss: string;
  weightRange: string;
  styleType: 'sans' | 'serif' | 'display' | 'mono';
  license: string;
  redistributable: boolean;
  bundled: boolean;
  supportedRanges: string[];
  georgianCoveragePct: number;
  sourceUrl: string;
  notesKa: string;
  notesEn: string;
  inspection?: FontInspectionResult;
}

export interface AudioAsset {
  id: string;
  projectId: string;
  fileName: string;
  internalPath: string;
  system: 'UnrealAudio' | 'UnityAudio' | 'Wwise' | 'FMOD' | 'CRIWARE' | 'WAV' | 'OGG';
  durationSec: number;
  speaker?: string;
  linkedStringId?: string;
  matchConfidence: number;
  originalTranscript: string;
  georgianScript: string;
  status: 'original' | 'script_ready' | 'recorded' | 'reimport_unsupported';
  canExtract: boolean;
  canReimport: boolean;
  takesCount: number;
}

export interface ScreenshotRef {
  id: string;
  projectId: string;
  title: string;
  caption: string;
  imageUrl: string;
  linkedStringIds: string[];
  characterName?: string;
  sceneName?: string;
}

export type DependencyStatus =
  | 'not_installed'
  | 'checking'
  | 'downloading'
  | 'installing'
  | 'verifying'
  | 'installed'
  | 'update_available'
  | 'failed';

export interface DependencyProgressEvent {
  toolId: string;
  status: DependencyStatus;
  message: string;
  downloadedBytes?: number;
  totalBytes?: number;
  percent?: number;
  version?: string;
  error?: string;
}

export type OodleArchitecture = 'x64' | 'x86' | 'arm64' | 'unknown';

export type OodleVerificationState =
  | 'not_configured'
  | 'dll_configured_untested'
  | 'verified_on_archive'
  | 'not_required_for_archive'
  | 'validation_failed';

export interface OodleDllCandidate {
  filePath: string;
  fileName: string;
  source: 'game_dir' | 'unreal_engine' | 'app_runtime' | 'user_selected';
  sourceLabel: string;
  architecture: OodleArchitecture;
  isPE64: boolean;
  compatible: boolean;
  incompatibilityReason?: string;
  fileVersion?: string;
  oodleMajorVersion?: string;
  sizeBytes: number;
  sha256?: string;
  valid: boolean;
  validationError?: string;
}

export interface OodleConfigState {
  configured: boolean;
  dllPath?: string;
  stagedPath?: string;
  fileName?: string;
  architecture?: OodleArchitecture;
  fileVersion?: string;
  oodleMajorVersion?: string;
  sha256?: string;
  compatible: boolean;
  verificationState: OodleVerificationState;
  lastTestedArchive?: string;
  lastTestedAt?: string;
  lastTestError?: string;
}

export interface RepakArchiveTestResult {
  ok: boolean;
  archivePath: string;
  repakInstalled: boolean;
  requiresOodle: boolean;
  requiresAesKey: boolean;
  compression?: string;
  encrypted?: boolean;
  entryCount: number;
  testedEntryPath?: string;
  decompressionTested: boolean;
  stepFailed?: 'repak_missing' | 'info' | 'list' | 'unpack_sample';
  diagnosticReason: string;
  oodleState: OodleConfigState;
  exitCode?: number | null;
  command?: string;
  stdoutTail: string;
  stderrTail: string;
}

export interface ToolRegistryEntry {
  id: string;
  name: string;
  version: string;
  installedVersion?: string;
  latestVersion?: string;
  executableName: string;
  purposeKa: string;
  purposeEn: string;
  required: boolean;
  installed: boolean;
  dependencyStatus: DependencyStatus;
  detectedPath?: string;
  supportedFormats: string[];
  compatibilityNote: string;
  updateStatus: 'up_to_date' | 'update_available' | 'not_installed';
  sourceUrl: string;
  releaseApiUrl?: string;
  license: string;
  licenseUrl?: string;
  integrityStatus: 'verified' | 'unverified' | 'pending';
  checksumSha256?: string;
  lastCheckedAt?: string;
  lastError?: string;
  healthCheckOutput?: string;
  oodleNote?: string;
  archiveVerified?: boolean;
  oodleState?: OodleConfigState;
}

export interface ArchiveEntry {
  path: string;
  name: string;
  directory: string;
  sizeBytes?: number;
  uncompressedSizeBytes?: number;
  compressedSizeBytes?: number;
  compressed?: boolean;
  extension: string;
  resourceType?: ResourceType;
  extracted?: boolean;
}

export interface ArchiveInfo {
  filePath: string;
  format: 'pak' | 'iostore';
  fileSizeBytes: number;
  pakVersion?: number;
  mountPoint?: string;
  encrypted?: boolean;
  compression?: string;
  entryCount: number;
  engineHint?: string;
  backendTool: 'repak' | 'retoc' | 'footer-only';
  status?: ArchiveInspectionStatus;
  requiresOodle?: boolean;
  requiresAesKey?: boolean;
  diagnosticReason?: string;
  exitCode?: number | null;
  command?: string;
  stdoutTail?: string;
  stderrTail?: string;
  repakVersion?: string;
  supportedFlags?: string[];
  warnings: string[];
}

export interface ArchiveToolCapabilities {
  tool: 'repak' | 'retoc';
  installed: boolean;
  executablePath?: string;
  version?: string;
  supportsIncludeFlag: boolean;
  supportsOutputFlag: boolean;
  supportsAesKeyFlag: boolean;
  rawHelp?: string;
  error?: string;
}

export interface ArchiveProgressEvent {
  jobId: string;
  operation: 'info' | 'list' | 'extract' | 'pack' | 'verify';
  message: string;
  entriesFound?: number;
  filesProcessed?: number;
  totalFiles?: number;
  done?: boolean;
  error?: string;
}

export interface DiskSpaceInfo {
  targetDir: string;
  freeBytes: number;
  totalBytes: number;
}

export interface LocalAIModel {
  id: string;
  name: string;
  provider: 'ollama' | 'llamacpp';
  parameterSize: string;
  quantization: string;
  downloadSizeGb: number;
  requiredRamGb: number;
  recommendedTier: 'fast' | 'balanced' | 'best';
  license: string;
  georgianQualityNoteKa: string;
  georgianQualityNoteEn: string;
  installed: boolean;
  installedSizeBytes?: number;
}

export interface OllamaPullProgress {
  model: string;
  status: string;
  completed?: number;
  total?: number;
  percent?: number;
  done?: boolean;
  error?: string;
}

export interface OllamaStatusResult {
  cliInstalled: boolean;
  cliVersion?: string;
  reachable: boolean;
  endpoint: string;
  models: Array<{ name: string; sizeBytes: number; modifiedAt?: string }>;
  error?: string;
}

export interface OllamaSetupProgressEvent {
  status: DependencyStatus;
  message: string;
  downloadedBytes?: number;
  totalBytes?: number;
  percent?: number;
  error?: string;
}

export type GeminiFallbackPolicy = 'ask' | 'stop' | 'fallback_to_backup';

export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface GeminiUsageStats {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cachedTokens?: number;
  durationMs: number;
}

export interface GeminiKeyStatus {
  configured: boolean;
  source: 'server_env' | 'windows_dpapi' | 'desktop_env' | 'none';
  maskedHint?: string;
  encryptionAvailable?: boolean;
  privacyNoticeEn: string;
  privacyNoticeKa: string;
}

export interface GeminiModelInfo {
  id: string;
  displayName: string;
  role: 'narrative' | 'balanced' | 'fast' | 'other';
  descriptionEn: string;
  descriptionKa: string;
  requiresPaidKey: boolean;
  available: boolean;
  status: 'available' | 'unavailable' | 'requires_paid_key' | 'unchecked' | 'error';
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  error?: string;
  recommended: boolean;
}

export interface GeminiModelsResponse {
  configured: boolean;
  source: GeminiKeyStatus['source'];
  checkedAt: string;
  models: GeminiModelInfo[];
  error?: string;
}

export interface GeminiTestResponse {
  ok: boolean;
  model: string;
  sampleSource: string;
  sampleTranslation?: string;
  usage?: GeminiUsageStats;
  error?: string;
  errorCode?: string;
}

export interface GeminiBatchEntryInput {
  id: string;
  sourceKey: string;
  sourceText: string;
  speaker?: string;
  sceneId?: string;
  category: TranslationEntry['category'];
  previousLine?: string;
  nextLine?: string;
  contextNote?: string;
}

export interface GeminiBatchEntryResult {
  id: string;
  translatedText: string;
  missingTokens: string[];
  extraTokens: string[];
  valid: boolean;
  error?: string;
}

export type GeminiErrorKind =
  | 'model_quota_or_rate_limit'
  | 'daily_quota_exhausted'
  | 'project_quota_exhausted'
  | 'api_key_invalid'
  | 'permission_denied'
  | 'model_not_found'
  | 'network_error'
  | 'invalid_json_response'
  | 'cancelled'
  | 'other';

export interface GeminiFallbackModelPriority {
  id: string;
  enabled: boolean;
}

export interface GeminiFallbackEvent {
  fromModel: string;
  toModel: string;
  reasonKa: string;
  reasonEn: string;
  timestamp: string;
}

export interface TranslationCheckpoint {
  projectId: string;
  jobId: string;
  sourceFingerprint?: string;
  queueIds: string[];
  completedIds: string[];
  failedIds: string[];
  activeModel: string;
  paused: boolean;
  updatedAt: string;
}

export interface GeminiUsageRecord {
  id: string;
  projectId?: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  entriesTranslated: number;
  durationMs: number;
  retries: number;
  fallbackUsed: boolean;
  measured: boolean;
  timestamp: string;
}

export interface KnowledgeBaseEntry {
  id: string;
  title: string;
  category: 'engine' | 'archives' | 'fonts' | 'translation' | 'audio' | 'troubleshooting';
  tags: string[];
  content: string;
  updatedAt: string;
}

export interface GameUpdateDiffEntry {
  key: string;
  namespace: string;
  filePath: string;
  status: 'new' | 'removed' | 'changed' | 'unchanged';
  oldSourceText?: string;
  newSourceText?: string;
  preservedApprovedTranslation?: boolean;
  existingTranslation?: string;
}

export interface GameUpdateDiffResult {
  projectId: string;
  comparedAt: string;
  newEntries: GameUpdateDiffEntry[];
  removedEntries: GameUpdateDiffEntry[];
  changedEntries: GameUpdateDiffEntry[];
  unchangedCount: number;
  preservedApprovedCount: number;
  changedResources: string[];
  addedResources: string[];
  removedResources: string[];
}

export interface DatabaseInfo {
  driver: 'sqlite' | 'json-atomic';
  dbPath: string;
  driverError?: string;
  schemaVersion: number;
  fileSizeBytes: number;
  projectCount: number;
  entryCount: number;
}

export interface EntriesPageRequest {
  offset: number;
  limit: number;
  status?: TranslationStatus | 'all' | 'errors';
  category?: TranslationEntry['category'] | 'all';
  search?: string;
}

export interface EntriesPageResult {
  entries: TranslationEntry[];
  total: number;
  offset: number;
  limit: number;
}

export type PakDiffStatus = 'added' | 'replaced' | 'removed' | 'unchanged';

export interface PakDiffEntry {
  path: string;
  name: string;
  directory: string;
  status: PakDiffStatus;
  category: AssetCategory;
  resourceType?: ResourceType;
  sizeA?: number;
  sizeB?: number;
  compressedA?: boolean;
  compressedB?: boolean;
}

export interface PakComparisonResult {
  archiveA: ArchiveInfo;
  archiveB: ArchiveInfo;
  totalEntriesA: number;
  totalEntriesB: number;
  added: PakDiffEntry[];
  replaced: PakDiffEntry[];
  baseOnly: PakDiffEntry[];
  unchangedCount: number;
  localizationFiles: PakDiffEntry[];
  fontFiles: PakDiffEntry[];
  audioFiles: PakDiffEntry[];
  warnings: string[];
}

export type ExtractionOutcome =
  | 'game_text_extracted'
  | 'engine_only_no_game_text'
  | 'no_localization_found';

export interface ExtractionOwnershipBreakdown {
  gameAccepted: number;
  engineExcluded: number;
  enginePluginExcluded: number;
  thirdPartyPluginAccepted: number;
  thirdPartyPluginExcluded: number;
  unknownCount: number;
}

export interface BlueprintFailedPackage {
  path: string;
  reason: string;
}

export interface BlueprintExtractionDiagnostics {
  blueprintPackagesDiscovered: number;
  uassetFilesFound: number;
  uexpFilesFound: number;
  packagesParsed: number;
  exportsInspected: number;
  ftextValuesDiscovered: number;
  kismetTextConstantsFound: number;
  validGameStringsAccepted: number;
  rejectedCount: number;
  rejectionReasons: Record<string, number>;
  deduplicatedCount: number;
  failedPackages: BlueprintFailedPackage[];
  /** Unparsed/failed resource paths for quick diagnostic inspection. */
  failedPaths: string[];
}

export type UeExtractionStrategy =
  | 'localization_target_first'
  | 'asset_ftext_first'
  | 'string_table_datatable_assisted'
  | 'blueprint_umg_assisted'
  | 'plugin_target_aware'
  | 'polyglot_custom_source_aware'
  | 'hybrid';

export interface UeContainerInspection {
  relativePath: string;
  format: 'pak' | 'iostore' | 'loose';
  pakVersion?: number;
  encrypted: boolean;
  encryptionKeyGuid?: string;
  compressionMethods?: string[];
  mountPoint?: string;
  companionUtocUcas?: boolean;
  entryCount?: number;
}

export interface LocmetaInspectionRecord {
  internalPath: string;
  archivePath: string;
  targetName: string;
  projectRoot: string;
  ownership: LocalizationTargetOwnership;
  version: number;
  nativeCulture: string;
  nativeLocRes: string;
  compiledCultures: string[];
  isUGC?: boolean;
  headerHex?: string;
  detectedGuid?: string;
  status?: 'parsed' | 'error';
  errors?: string[];
  associatedLocresPaths: string[];
  warnings: string[];
}

export interface UeCultureContext {
  physicalFolderCultures: string[];
  locmetaNativeCultures: string[];
  compiledCultures: string[];
  userSourceLanguage?: string;
  userTargetLanguage: string;
  detectedTextScript?: string;
}

export interface UeAdaptiveExtractionPlan {
  detectedProjectRoot: string;
  projectRootEvidence: string[];
  ueVersionHint: string;
  containers: UeContainerInspection[];
  locmetaAssociations: LocmetaInspectionRecord[];
  locresVersionSummary: Array<{
    path: string;
    targetName: string;
    culture: string;
    version: number;
    ownership: LocalizationTargetOwnership;
    recordCount: number;
    uniqueValueCount: number;
  }>;
  cultureContext: UeCultureContext;
  primaryStrategy: UeExtractionStrategy;
  selectedStrategies: UeExtractionStrategy[];
  strategyReasons: string[];
  incompleteCoverageWarning?: string;
  recordCount: number;
  uniqueTextCount: number;
  exclusionBreakdown: {
    engineExcluded: number;
    enginePluginExcluded: number;
    secondaryCultureExcluded: number;
    nonTextExcluded: number;
    invalidExcluded: number;
    duplicateExcluded: number;
  };
  buildStrategy?: UeBuildStrategyProfile;
}

export type UeGameArchetype =
  | 'ue4_legacy_pak'
  | 'ue4_optimized_pak'
  | 'ue4_modern_pak'
  | 'ue4_sfpaks_override'
  | 'ue_iostore_zen'
  | 'ue_blueprint_ftext'
  | 'ue_custom_binary_loc'
  | 'ue_loose_localization';

export interface UeCustomLocContainerInfo {
  path: string;
  kind: 'win64_bin' | 'sqlite_db' | 'custom_manifest' | 'custom_json_xml' | 'unknown_binary';
  detail: string;
}

export interface UeBuildStrategyProfile {
  archetype: UeGameArchetype;
  confidence: 'verified' | 'inferred' | 'fallback';
  detectedProjectRoot: string;
  detectedEngineRange: string;
  basePakVersion?: string;
  recommendedPakVersion: string;
  recommendedLocresVersion: 0 | 1 | 2 | 3;
  recommendedRetocVersion?: string;
  mountPoint: string;
  containerMode: 'pak_only' | 'pak_plus_iostore' | 'loose_only' | 'custom_binary_required';
  pakNamingMode: 'zzz_patch_p' | 'pakchunk_p' | 'numeric_prefix';
  recommendedPakFileNamePattern: string;
  recommendedInstallSubdir: string;
  alternativeInstallSubdirs: string[];
  requiresSignatureBypass: boolean;
  signatureFilesFound: number;
  hasSfpaksCache: boolean;
  sfpaksPath?: string;
  hasStartupPackagesPak: boolean;
  hasIoStore: boolean;
  ioStoreCount: number;
  customLocalizationContainers: UeCustomLocContainerInfo[];
  extractionPriority: Array<
    'locres' | 'locmeta' | 'string_table' | 'data_table' | 'blueprint_ftext' | 'custom_binary' | 'po_manifest' | 'json_xml_ini'
  >;
  iniCultureHints: string[];
  detectedPlatformSuffix: string;
  antiCheatWarning?: string;
  notes: string[];
  blockers: string[];
  evidence: string[];
}

export type ScanMode =
  | 'original_game'
  | 'preexisting_loose_translations'
  | 'preexisting_translation_pak'
  | 'mixed';

export interface PreexistingTranslationModInfo {
  path: string;
  kind: 'pak' | 'loose';
  cultures: string[];
  entryCount: number;
  detectedScripts: string[];
}

export interface ScanStageTimingsMs {
  inventory: number;
  targetedLoc: number;
  coverageEval: number;
  adaptiveEscalation: number;
  fonts: number;
  languageAndFilter: number;
  total: number;
}

export interface ScanAvoidanceMetrics {
  totalScannedResources: number;
  totalParsedResources: number;
  cachedResourcesReused: number;
  duplicateOperationsAvoided: number;
  skippedByOwnership: number;
  escalatedResources: number;
  pass2SkippedPass1Uassets: number;
  fontScanSkippedOrCached: number;
}

export interface ScanFunnelDiagnostics {
  discoveredContainers: number;
  listedArchiveEntries: number;
  targetedLocPaths: number;
  extractedLocFiles: number;
  locmetaFilesFound: number;
  locmetaParsed: number;
  locresFilesFound: number;
  locresParsed: number;
  uassetPackagesFound: number;
  uassetPackagesParsed: number;
  uassetExportsInspected: number;
  ftextCandidatesFound: number;
  kismetTextConstFound: number;
  rawExtractedEntries: number;
  entriesValidated: number;
  entriesDeduplicated: number;
  finalPrimaryQueueEntries: number;
  droppedReasons: Record<string, number>;
}

export interface LocalizationOutputPathPreviewItem {
  targetName: string;
  projectRoot: string;
  sourceCulture: string;
  ownership: LocalizationTargetOwnership;
  existingSourcePaths: string[];
  existingTranslatedPaths: string[];
  newOutputPaths: string[];
  replacedOutputPaths: string[];
  pakVirtualPaths: string[];
  physicalLoosePaths: string[];
  modsPakDir?: string;
  confidence: 'verified_locmeta' | 'verified_source_locres' | 'inferred_from_project_root';
  confidenceDetail: string;
}

export interface AutoExtractionSummary {
  gameName: string;
  engine: GameEngineType;
  steamAppId?: string;
  profile: ExtractionProfile;
  scanMode?: ScanMode;
  detectedMods?: PreexistingTranslationModInfo[];
  totalArchivesScanned: number;
  extractedLocalizationFiles: number;
  extractedFontFiles: number;
  extractedAudioFiles: number;
  extractedTextStrings: number;
  recordCount?: number;
  uniqueTextCount?: number;
  unstructuredCandidateStrings: number;
  ueHelperUsed: boolean;
  selectedPrimaryCulture?: string;
  cultureStatus?: 'detected' | 'manual' | 'unknown';
  detectedCultures: string[];
  advancedCandidatesCount: number;
  extractionOutcome?: ExtractionOutcome;
  ownershipBreakdown?: ExtractionOwnershipBreakdown;
  blueprintDiagnostics?: BlueprintExtractionDiagnostics;
  adaptivePlan?: UeAdaptiveExtractionPlan;
  locmetaFiles?: LocmetaInspectionRecord[];
  stageTimingsMs?: ScanStageTimingsMs;
  avoidanceMetrics?: ScanAvoidanceMetrics;
  funnelDiagnostics?: ScanFunnelDiagnostics;
  nextRecommendedAction?: string;
  adaptiveEscalationTriggered?: boolean;
  counts: ExtractionScanCounts;
  resources: ExtractionResourceReport[];
  localizationTargets?: LocalizationTargetInventoryItem[];
  skippedTargets?: string[];
  resourceFingerprints?: ResourceFingerprint[];
  warnings: string[];
  adapterId?: string;
  engineCapabilities?: EngineCapabilityReport;
  unityProfile?: UnityProjectProfile;
  unityDiagnostics?: UnityDiagnosticIssue[];
}

export type ArtworkSource =
  | 'steam'
  | 'igdb'
  | 'rawg'
  | 'official_site'
  | 'local_asset'
  | 'custom_upload'
  | 'placeholder';

export interface ArtworkCandidate {
  id: string;
  title: string;
  source: ArtworkSource;
  imageUrl: string;
  thumbnailUrl?: string;
  releaseYear?: string;
  developer?: string;
  publisher?: string;
  steamAppId?: string;
  externalId?: string;
  confidence: number;
  attribution: string;
}

export interface ArtworkMetadata {
  projectId: string;
  source: ArtworkSource;
  localPath?: string;
  remoteUrl?: string;
  dataUrl?: string;
  titleMatched?: string;
  steamAppId?: string;
  attribution?: string;
  verified: boolean;
  updatedAt: string;
}

export interface ExternalMetadataProviderStatus {
  twitchConfigured: boolean;
  twitchClientIdHint?: string;
  rawgConfigured: boolean;
  rawgKeyHint?: string;
  encryptionAvailable: boolean;
}

export interface GeminiBatchTranslateResponse {
  ok: boolean;
  model: string;
  results: GeminiBatchEntryResult[];
  usage?: GeminiUsageStats;
  error?: string;
  errorCode?: string;
  rateLimited?: boolean;
  rateLimitType?: GeminiErrorKind;
  fallbackUsed?: boolean;
  fallbackLog?: GeminiFallbackEvent[];
}

export interface GeminiReviewResult {
  reviewedAt: string;
  model: string;
  meaningPreserved: boolean;
  hasIssue: boolean;
  warnings: string[];
  suggestions: string[];
  suggestedTranslation?: string;
  usage?: GeminiUsageStats;
  error?: string;
}

export interface BenchmarkCase {
  id: string;
  category: string;
  sourceText: string;
  speaker?: string;
  contextNote: string;
  expectedTokens: string[];
}

export interface BenchmarkOutput {
  caseId: string;
  model: string;
  outputText: string;
  durationMs: number;
  tokensValid: boolean;
  tokenIssues: string[];
  georgianRatioPct: number;
  cyrillicLeak: boolean;
  humanRating?: 'great' | 'ok' | 'poor';
  error?: string;
}

export interface HardwareInfo {
  platform: string;
  cpuModel: string;
  cpuCores: number;
  totalRamGb: number;
  freeRamGb: number;
  gpuName: string;
  vramGb: number;
  freeDiskGb: number;
  detected: boolean;
}

export type UassetEntryReconciliationStatus =
  | 'locres_compiled'
  | 'uasset_updated'
  | 'unchanged_source_only'
  | 'missing_original_file'
  | 'helper_unmatched_key'
  | 'save_error';

export interface UassetEntryReconciliationItem {
  entryId: string;
  filePath: string;
  sourceKey: string;
  status: UassetEntryReconciliationStatus;
  reason?: string;
}

export interface UassetReconciliationSummary {
  totalUassetEntries: number;
  locresCompiledCount: number;
  uassetUpdatedCount: number;
  unchangedSourceOnlyCount: number;
  missingOriginalFileCount: number;
  helperUnmatchedKeyCount: number;
  saveErrorCount: number;
  expectedPackagePairs: number;
  succeededPackagePairs: number;
  failedPackagePairs: number;
  stagedPackageFiles: number;
  packedPackageFiles?: number;
  reconciledTotal: number;
  entries: UassetEntryReconciliationItem[];
}

export interface BuildStageTimingsMs {
  dualRoutingMs?: number;
  locresStageMs?: number;
  uassetStageMs?: number;
  fontsRebuildMs?: number;
  archivePackMs?: number;
  ioStorePackMs?: number;
  verificationMs?: number;
  diagnosticsMs?: number;
  totalMs: number;
}

export interface BuildHistoryEntry {
  id: string;
  projectId: string;
  version: string;
  builtAt: string;
  outputPath: string;
  outputDir?: string;
  sizeBytes: number;
  dryRun: boolean;
  textCoveragePct: number;
  fontCoveragePct: number | null;
  audioCoveragePct: number | null;
  status: 'success' | 'blocked' | 'warning';
  filesCreated: string[];
  warnings: string[];
  outputFormat: string;
  isTestBuild?: boolean;
  testBuildNumber?: number;
  workflowStage?: WorkflowStage;
  includedCount?: number;
  excludedCount?: number;
  untranslatedPreservedCount?: number;
  errorSkippedCount?: number;
  validationPassed?: boolean;
  validationFailureReasons?: string[];
  installedToGame?: boolean;
  installedModsDir?: string;
  installedFiles?: string[];
  fontReplacements?: FontBuildManifestEntry[];
  localizationDiagnosis?: LocalizationActivationReport;
  fontDiagnosis?: FontRenderingReport;
  uassetReconciliation?: UassetReconciliationSummary;
  stageTimingsMs?: BuildStageTimingsMs;
  unityBuildManifest?: UnityBuildManifest;
  validationLayers?: EngineValidationLayers;
}

export interface BuildPatchOptions {
  deployToGame?: boolean;
  targetModsDir?: string;
  cultureActivationStrategy?: CultureActivationStrategy;
  overrideCulture?: string;
}

export interface TestBuildConfig {
  projectId: string;
  format: 'locres' | 'po' | 'csv' | 'json' | 'pak' | 'unity';
  includeAiDrafts: boolean;
  includeNeedsReview: boolean;
  deployToGame?: boolean;
  targetModsDir?: string;
  workflowStage?: WorkflowStage;
  cultureActivationStrategy?: CultureActivationStrategy;
  overrideCulture?: string;
}

export interface GameExecutableCandidate {
  filePath: string;
  fileName: string;
  relativePath: string;
  recommended: boolean;
  reason: string;
}

export interface LaunchGameResult {
  launched: boolean;
  executablePath?: string;
  patchActive: boolean;
  error?: string;
  warning?: string;
}

export interface RecoveryPoint {
  id: string;
  projectId: string;
  projectName: string;
  createdAt: string;
  trigger: 'autosave' | 'crash_guard' | 'pre_batch' | 'manual' | 'recovery_snapshot';
  workflowStage?: WorkflowStage;
  activeEntryId?: string;
  totalEntries: number;
  translatedCount: number;
  dirtyCount: number;
  checkpoint?: TranslationCheckpoint | null;
  summary: string;
  payloadJson?: string;
}

export interface BackupSettings {
  autoBackupEnabled: boolean;
  autoBackupIntervalMinutes: number;
  backupBeforeRiskOps: boolean;
  maxBackupsPerProject: number;
}

export interface ProjectBackupRecord {
  id: string;
  projectId: string;
  projectName: string;
  createdAt: string;
  trigger: 'manual' | 'auto_interval' | 'pre_patch_install' | 'pre_restore' | 'pre_batch_ai' | 'pre_import';
  contentHash: string;
  sizeBytes: number;
  entryCount: number;
  translatedCount: number;
  filePath?: string;
  integrityVerified: boolean;
  notes?: string;
}

export type DiagnosticCheckStatus = 'passed' | 'warning' | 'failed' | 'not_tested';

export interface DiagnosticCheckItem {
  id: string;
  category: 'runtime' | 'database' | 'project' | 'tools' | 'ai' | 'fonts' | 'archives' | 'build' | 'storage' | 'packaging';
  titleKa: string;
  titleEn: string;
  status: DiagnosticCheckStatus;
  explanationKa: string;
  explanationEn: string;
  impactKa: string;
  impactEn: string;
  remediationKa: string;
  remediationEn: string;
  technicalDetail?: string;
  repairActionId?: string;
  repairLabelKa?: string;
  repairLabelEn?: string;
  requiresConfirmation?: boolean;
}

export interface DiagnosticReportSummary {
  generatedAt: string;
  totalChecks: number;
  passedCount: number;
  warningCount: number;
  failedCount: number;
  notTestedCount: number;
  checks: DiagnosticCheckItem[];
}

export interface RestorePoint {
  id: string;
  projectId: string;
  buildId: string;
  createdAt: string;
  gameVersion: string;
  originalHashesRecorded: number;
  addedFiles: string[];
  replacedFiles: string[];
  active: boolean;
  backupDir?: string;
  restoreManifestPath?: string;
}

export interface DiagnosticLogEntry {
  id: string;
  timestamp: string;
  projectId?: string;
  level: 'info' | 'warn' | 'error';
  operation: string;
  fileOrArchive?: string;
  tool?: string;
  messageKa: string;
  messageEn: string;
  recoveryHintKa?: string;
  recoveryHintEn?: string;
  sourceSafe: boolean;
}

export interface InGameChecklistItem {
  id: string;
  labelKa: string;
  labelEn: string;
  checked: boolean;
  note: string;
}

export type ThemePresetId =
  | 'midnight_space'
  | 'emerald_nebula'
  | 'violet_galaxy'
  | 'arctic_night'
  | 'rose_dusk'
  | 'solar_amber'
  | 'deep_ocean'
  | 'forest_twilight'
  | 'crimson_eclipse'
  | 'emerald'
  | 'royal_violet'
  | 'crimson'
  | 'rose'
  | 'amber'
  | 'arctic'
  // Theme Presets 2.0 — Seasonal (7)
  | 'christmas_eve'
  | 'new_year_celebration'
  | 'winter_frost'
  | 'autumn_ember'
  | 'halloween_night'
  | 'spring_blossom'
  | 'summer_coast'
  // Theme Presets 2.0 — Atmospheric (4 new)
  | 'aurora_borealis'
  | 'midnight_amethyst'
  | 'sakura_evening'
  | 'cyberpunk_neon'
  // Theme Presets 2.0 — Signature (3)
  | 'georgian_highlands'
  | 'obsidian'
  | 'velvet_dusk'
  | 'custom';

export interface ThemeColorPalette {
  canvas: string;
  rail: string;
  workspace: string;
  surface: string;
  elevated: string;
  input: string;
  hover: string;
  border: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentHover: string;
  accentSoft: string;
  success: string;
  warning: string;
  error: string;
  ai: string;
}

export type ThemeBackgroundStyle =
  | 'solid'
  | 'soft_gradient'
  | 'radial_ambient'
  | 'layered_gradient'
  | 'starfield'
  | 'aurora'
  | 'custom_atmosphere';

export type AmbientEffectId =
  | 'none'
  | 'starfield'
  | 'snowfall'
  | 'fireflies'
  | 'aurora'
  | 'floating_dust'
  | 'gentle_rain'
  | 'falling_leaves'
  | 'celebration_shimmer'
  | 'static_constellations';

export type AmbientIntensityPreset = 'minimal' | 'subtle' | 'balanced' | 'expressive';

export interface ThemeAmbientSettings {
  enabled: boolean;
  primary: AmbientEffectId;
  secondary: AmbientEffectId;
  intensityPreset: AmbientIntensityPreset;
  /** 0.2 – 2.0 multiplier */
  density: number;
  /** 0.1 – 1.0 */
  opacity: number;
  /** 0.2 – 2.0 */
  speed: number;
  /** 0.5 – 1.8 */
  size: number;
  /** 0 – 1.0 */
  glow: number;
  /** 0 – 1.0 */
  illumination: number;
  reducedMotion: boolean;
}

export interface ThemeAdvancedSettings {
  /** 4 – 16 px */
  radiusPx: number;
  /** 0.72 – 1.0 */
  panelOpacity: number;
  /** 0.3 – 1.5 */
  borderVisibility: number;
  /** 0 – 1.5 */
  shadowIntensity: number;
  /** 0 – 1.5 */
  glowIntensity: number;
  /** 0 – 1.0 */
  gradientIntensity: number;
  /** 90 – 110 % */
  scalePct: number;
  /** 12 – 15 px */
  fontSizePx: number;
  /** 0 – 2.0 (0 = instant) */
  transitionSpeed: number;
  ornamentsVisible: boolean;
  /** 0 – 1.5 */
  cardSeparation: number;
}

export type ThemeSnapshot = Omit<ThemeSettings, 'savedThemes' | 'favorites' | 'recentPresetIds' | 'previousTheme'>;

export interface SavedCustomTheme {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  settings: ThemeSnapshot;
}

export interface ThemeSettings {
  schemaVersion?: number;
  presetId: ThemePresetId;
  customHex?: string;
  compactDensity?: boolean;
  paletteMode?: 'auto' | 'manual';
  customPalette?: Partial<ThemeColorPalette>;
  backgroundStyle?: ThemeBackgroundStyle;
  gradientColorA?: string;
  gradientColorB?: string;
  ambient?: Partial<ThemeAmbientSettings>;
  advanced?: Partial<ThemeAdvancedSettings>;
  savedThemes?: SavedCustomTheme[];
  /** Favorited built-in preset IDs or saved custom theme IDs */
  favorites?: string[];
  /** Recently applied preset IDs (most recent first, bounded) */
  recentPresetIds?: string[];
  /** Snapshot before the most recent preset/theme apply for instant undo */
  previousTheme?: ThemeSnapshot | null;
}

export type OnboardingStatus = 'not_started' | 'in_progress' | 'completed' | 'skipped';

export interface OnboardingState {
  schemaVersion: number;
  status: OnboardingStatus;
  currentStep: number;
  completedSteps: number[];
  skipped?: boolean;
  geminiSkipped?: boolean;
  geminiConfiguredAtOnboarding?: boolean;
  installDetectedAsExisting?: boolean;
  updatedAt: string;
  completedAt?: string;
}

export type TourStatus = 'not_started' | 'in_progress' | 'completed' | 'skipped';

export interface TourState {
  status: TourStatus;
  currentStepIndex: number;
  completedStepIds: string[];
  skipped?: boolean;
  updatedAt: string;
  completedAt?: string;
}

export type UpdateChannel = 'stable' | 'beta' | 'dev';
export type UpdateEdition = 'nsis' | 'portable' | 'dev' | 'browser';
export type UpdateStage =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'downloaded'
  | 'installing'
  | 'restarting'
  | 'error'
  | 'unsupported';

export type UpdateErrorCode =
  | 'UPDATE_SOURCE_NOT_FOUND'
  | 'UPDATE_SOURCE_UNAVAILABLE'
  | 'UPDATE_ACCESS_DENIED'
  | 'UPDATE_RATE_LIMITED'
  | 'UPDATE_NETWORK_ERROR'
  | 'UPDATE_TIMEOUT'
  | 'NO_PUBLISHED_RELEASES'
  | 'NO_NEWER_VERSION'
  | 'INVALID_RELEASE_METADATA'
  | 'MISSING_UPDATE_ASSETS'
  | 'DOWNGRADE_BLOCKED'
  | 'DOWNLOAD_FAILED'
  | 'PORTABLE_DOWNLOAD_FAILED'
  | 'CHECKSUM_MISMATCH'
  | 'CHECKSUM_MISSING'
  | 'INSTALL_FAILED'
  | 'UPDATER_ERROR';

export type UpdateStatusCode = UpdateErrorCode | 'UP_TO_DATE' | 'UPDATE_AVAILABLE';

export interface UpdateSettings {
  channel: UpdateChannel;
  autoCheckOnStartup: boolean;
  autoDownload: boolean;
  periodicCheckHours: number;
  skippedVersion?: string;
}

export interface UpdateProgress {
  percent: number;
  bytesPerSecond: number;
  transferred: number;
  total: number;
}

export interface UpdateReleaseAsset {
  name: string;
  url: string;
  sizeBytes: number;
  sha256?: string;
}

export interface UpdateReleaseMetadata {
  version: string;
  tagName: string;
  title: string;
  channel: UpdateChannel;
  publishedAt?: string;
  releaseNotes: string;
  releaseUrl?: string;
  nsisAsset?: UpdateReleaseAsset;
  portableAsset?: UpdateReleaseAsset;
  checksumsUrl?: string;
  latestYmlUrl?: string;
  latestYmlAssetName?: string;
  latestYmlPresent: boolean;
  blockmapPresent: boolean;
  checksumsPresent?: boolean;
  missingNsisAssets?: string[];
  missingPortableAssets?: string[];
  nsisAutoUpdateComplete: boolean;
}

export interface UpdaterState {
  stage: UpdateStage;
  edition: UpdateEdition;
  currentVersion: string;
  channel: UpdateChannel;
  isStartupCheck: boolean;
  lastCheckedAt?: string;
  lastSuccessfulCheckAt?: string;
  availableRelease?: UpdateReleaseMetadata | null;
  latestKnownRelease?: UpdateReleaseMetadata | null;
  metadataVerified?: boolean | null;
  requiredAssetsAvailable?: boolean | null;
  latestYmlVersion?: string | null;
  progress?: UpdateProgress | null;
  error?: string | null;
  errorCode?: UpdateErrorCode | string | null;
  statusCode?: UpdateStatusCode | null;
  diagnosticDetails?: string | null;
  portableUpdateReadyPath?: string | null;
  supportsAutoInstall: boolean;
  updateSource: string;
  checkInProgress: boolean;
  deferredByUser: boolean;
  lastCheckMessage?: string;
  lastCheckMessageKa?: string;
}

export interface AppSettings {
  interfaceLang: InterfaceLang;
  defaultProjectDir: string;
  defaultOutputDir: string;
  autoSaveDebounceMs: number;
  localOnlyMode: boolean;
  aiProvider: 'gemini' | 'ollama' | 'llamacpp' | 'none';
  aiEndpoint: string;
  selectedModelId: string;
  geminiModelId: string;
  geminiBackupModelId: string;
  geminiFallbackPolicy: GeminiFallbackPolicy;
  geminiFallbackOrder: GeminiFallbackModelPriority[];
  geminiLastTestedAt?: string;
  geminiLastTestedModel?: string;
  geminiAutoReview: boolean;
  geminiThinkingLevel: GeminiThinkingLevel;
  aiBatchSize: number;
  aiConcurrency: number;
  aiContextWindow: number;
  defaultProfile: TranslationProfileId;
  defaultTranslationMode: TranslationMode;
  defaultGeorgianFontId: string;
  autoBackupBeforeInstall: boolean;
  requireInstallConfirmation: boolean;
  restorePointRetention: number;
  advancedMode: boolean;
  autosaveIntervalSec?: number;
  editorFontSize?: number;
  backupSettings?: BackupSettings;
  processingMode?: ProcessingMode;
  oodleDllPath?: string;
  tmSettings?: TmSettings;
  theme?: ThemeSettings;
  updateSettings?: UpdateSettings;
  onboarding?: OnboardingState;
  tour?: TourState;
  closeToTray?: boolean;
  minimizeToTray?: boolean;
}

export interface ScanProgressEvent {
  projectId: string;
  stage: 'idle' | 'inspecting' | 'archives' | 'text' | 'fonts' | 'audio' | 'done' | 'paused' | 'cancelled' | 'error';
  currentFile: string;
  filesInspected: number;
  assetsDiscovered: number;
  textStringsDiscovered: number;
  fontsDiscovered: number;
  audioClipsDiscovered: number;
  encryptedContainers: number;
  warnings: number;
  errors: number;
  elapsedSeconds: number;
  etaSeconds: number | null;
  archivesInspected?: number;
  locresDiscovered?: number;
  locresParsed?: number;
  rawCandidates?: number;
  duplicateStrings?: number;
  invalidStrings?: number;
  unsupportedResources?: number;
}

export type { FontInspectionResult, SubtitleCue };

export interface ElectronQartuAPI {
  isDesktop: true;
  appVersion: string;
  selectGameDirectory: () => Promise<string | null>;
  selectFiles: (filters: { name: string; extensions: string[] }[]) => Promise<string[]>;
  detectInstalledGames: (options?: { includeUncertain?: boolean }) => Promise<DetectedGameItem[]>;
  inspectGameFolder: (gameDir: string) => Promise<Partial<GameProject>>;
  scanGameDirectory: (projectId: string, gameDir: string, aesKey?: string) => Promise<{ assets: DiscoveredAsset[]; report: ExtractionReport }>;
  extractAssetsFromGame: (projectId: string, gameDir: string, relativePaths: string[]) => Promise<{
    entries: TranslationEntry[];
    fonts: GameFontAsset[];
    subtitles: SubtitleCue[];
    warnings: string[];
  }>;
  autoAnalyzeAndExtractGame: (params: {
    projectId: string;
    gameDir: string;
    aesKey?: string;
    sourceLanguage?: string;
    targetLanguage?: string;
    profile?: ExtractionProfile;
  }) => Promise<{
    projectPatch: Partial<GameProject>;
    assets: DiscoveredAsset[];
    entries: TranslationEntry[];
    advancedCandidates?: TranslationEntry[];
    fonts: GameFontAsset[];
    audioAssets: AudioAsset[];
    subtitles: SubtitleCue[];
    summary: AutoExtractionSummary;
  }>;
  inspectFontFile: (fontPath: string, projectTexts?: string[]) => Promise<FontInspectionResult>;
  onScanProgress: (callback: (progress: ScanProgressEvent) => void) => () => void;
  getHardwareInfo: () => Promise<HardwareInfo>;
  checkOllamaStatus: (endpoint: string) => Promise<OllamaStatusResult>;
  pullOllamaModel: (endpoint: string, model: string) => Promise<{ ok: boolean; error?: string }>;
  onOllamaPullProgress: (callback: (progress: OllamaPullProgress) => void) => () => void;
  deleteOllamaModel: (endpoint: string, model: string) => Promise<{ ok: boolean; error?: string }>;
  translateWithLocalAI: (payload: {
    jobId?: string;
    endpoint: string;
    model: string;
    prompt: string;
    systemPrompt: string;
    provider: 'ollama' | 'llamacpp';
  }) => Promise<{ text: string; durationMs: number; error?: string }>;
  geminiGetKeyStatus: () => Promise<GeminiKeyStatus>;
  geminiSaveKey: (apiKey: string) => Promise<{ ok: boolean; status: GeminiKeyStatus; error?: string }>;
  geminiClearKey: () => Promise<{ ok: boolean; status: GeminiKeyStatus }>;
  geminiListModels: () => Promise<GeminiModelsResponse>;
  geminiTestModel: (model: string) => Promise<GeminiTestResponse>;
  geminiTranslateBatch: (payload: {
    jobId?: string;
    parentJobId?: string;
    model: string;
    fallbackModels?: string[];
    thinkingLevel?: GeminiThinkingLevel;
    gameTitle?: string;
    mode: TranslationMode;
    profile: string;
    gameInstructions: string;
    entries: GeminiBatchEntryInput[];
    characters: CharacterProfile[];
    glossary: GlossaryTerm[];
    approvedExamples: Array<{ sourceText: string; targetText: string; speaker?: string }>;
  }) => Promise<GeminiBatchTranslateResponse>;
  geminiReviewTranslation: (payload: {
    jobId?: string;
    model: string;
    thinkingLevel?: GeminiThinkingLevel;
    gameTitle?: string;
    sourceText: string;
    translatedText: string;
    speaker?: string;
    characterProfile?: CharacterProfile;
    previousLine?: string;
    nextLine?: string;
    contextNote?: string;
    glossary: GlossaryTerm[];
    profile: string;
  }) => Promise<GeminiReviewResult>;
  geminiCountTokens: (model: string, text: string) => Promise<{ tokens: number | null; exact: boolean }>;
  cancelJob: (jobId: string) => Promise<boolean>;
  validateAesKey: (archivePath: string, hexKey: string) => Promise<{ valid: boolean; reason?: string }>;
  checkToolRegistry: () => Promise<ToolRegistryEntry[]>;
  getToolsDirectory: () => Promise<string>;
  checkAllDependencies: () => Promise<ToolRegistryEntry[]>;
  checkDependencyUpdates: () => Promise<ToolRegistryEntry[]>;
  installDependency: (toolId: string) => Promise<{ ok: boolean; tool: ToolRegistryEntry; error?: string }>;
  repairDependency: (toolId: string) => Promise<{ ok: boolean; tool: ToolRegistryEntry; error?: string }>;
  verifyDependency: (toolId: string) => Promise<ToolRegistryEntry>;
  cancelDependencyInstall: (toolId: string) => Promise<boolean>;
  openToolsDirectory: () => Promise<boolean>;
  onDependencyProgress: (callback: (event: DependencyProgressEvent) => void) => () => void;
  installOllama: () => Promise<{ ok: boolean; error?: string }>;
  cancelOllamaInstall: () => Promise<boolean>;
  onOllamaSetupProgress: (callback: (event: OllamaSetupProgressEvent) => void) => () => void;
  testOllamaModel: (endpoint: string, model: string) => Promise<{ ok: boolean; sample?: string; durationMs?: number; error?: string }>;
  selectArchiveFile: () => Promise<string | null>;
  selectOutputDirectory: () => Promise<string | null>;
  getDiskSpace: (targetDir: string) => Promise<DiskSpaceInfo>;
  probeArchiveTool: (tool: 'repak' | 'retoc') => Promise<ArchiveToolCapabilities>;
  inspectArchive: (archivePath: string, aesKey?: string) => Promise<ArchiveInfo>;
  listArchiveEntries: (
    archivePath: string,
    jobId: string,
    aesKey?: string,
  ) => Promise<{ info: ArchiveInfo; entries: ArchiveEntry[]; stdoutTail: string; stderrTail: string }>;
  extractArchive: (params: {
    archivePath: string;
    outputDir: string;
    selectedPaths?: string[];
    aesKey?: string;
    jobId: string;
  }) => Promise<{ ok: boolean; extractedCount: number; outputDir: string; stdoutTail: string; stderrTail: string; error?: string }>;
  packArchive: (params: {
    inputDir: string;
    outputPakPath: string;
    version?: string;
    mountPoint?: string;
    jobId: string;
  }) => Promise<{ ok: boolean; outputPakPath: string; stdoutTail: string; stderrTail: string; error?: string }>;
  cancelArchiveJob: (jobId: string) => Promise<boolean>;
  comparePakArchives: (params: {
    archivePathA: string;
    archivePathB: string;
    aesKeyA?: string;
    aesKeyB?: string;
    jobId?: string;
  }) => Promise<PakComparisonResult>;
  onArchiveProgress: (callback: (event: ArchiveProgressEvent) => void) => () => void;
  oodleGetState: () => Promise<OodleConfigState>;
  oodleDetectLibraries: (gameDir?: string) => Promise<{ candidates: OodleDllCandidate[]; searchedDirs: string[] }>;
  oodleBrowseDll: () => Promise<string | null>;
  oodleConfigureDll: (dllPath: string) => Promise<{ ok: boolean; state: OodleConfigState; candidate?: OodleDllCandidate; error?: string }>;
  oodleClearConfig: () => Promise<OodleConfigState>;
  oodleTestArchive: (archivePath: string, aesKey?: string) => Promise<RepakArchiveTestResult>;
  runUnrealLocres: (params: {
    mode: 'export' | 'import';
    locresPath: string;
    targetPath: string;
    jobId: string;
  }) => Promise<{ ok: boolean; stdout: string; stderr: string; error?: string }>;
  runUeHelper: (params: {
    mode:
      | 'version'
      | 'inspect-dir'
      | 'extract-strings'
      | 'import-strings'
      | 'extract-pak-loc'
      | 'extract-font'
      | 'inspect-fonts'
      | 'scan-archive-fonts'
      | 'rebuild-font';
    inputPath: string;
    outputPath?: string;
    extraJsonPath?: string;
    aesKey?: string;
    jobId?: string;
  }) => Promise<{ ok: boolean; stdout: string; stderr: string; error?: string }>;
  runFfmpegConvert: (params: {
    inputPath: string;
    outputPath: string;
    format: 'wav' | 'ogg' | 'mp3';
    jobId: string;
  }) => Promise<{ ok: boolean; stdout: string; stderr: string; error?: string }>;
  showItemInFolder: (targetPath: string) => Promise<boolean>;
  buildPatch: (
    projectId: string,
    entries: TranslationEntry[],
    format: 'locres' | 'po' | 'csv' | 'json' | 'pak' | 'unity',
    dryRun: boolean,
    options?: BuildPatchOptions,
  ) => Promise<BuildHistoryEntry>;
  buildAndInstallPatch?: (params: {
    projectId: string;
    entries: TranslationEntry[];
    format: 'locres' | 'po' | 'csv' | 'json' | 'pak' | 'unity';
    options?: BuildPatchOptions;
  }) => Promise<{
    build: BuildHistoryEntry;
    installed: boolean;
    restorePoint?: RestorePoint;
    backupCreated?: ProjectBackupRecord | null;
    error?: string;
  }>;
  createTestBuild?: (params: {
    projectId: string;
    entries: TranslationEntry[];
    config: TestBuildConfig;
  }) => Promise<{
    build: BuildHistoryEntry;
    installed: boolean;
    restorePoint?: RestorePoint;
    backupCreated?: ProjectBackupRecord | null;
    error?: string;
  }>;
  detectGameExecutables?: (gameDir: string) => Promise<GameExecutableCandidate[]>;
  selectGameExecutable?: (defaultDir?: string) => Promise<string | null>;
  launchGameExecutable?: (params: {
    projectId: string;
    executablePath?: string;
  }) => Promise<LaunchGameResult>;
  installPatch: (projectId: string, buildId: string) => Promise<{ installed: boolean; restorePoint?: RestorePoint; error?: string }>;
  restoreOriginalGame: (projectId: string, restorePointId: string) => Promise<{ restored: boolean; filesRemoved: number; filesRestored: number; error?: string }>;
  openExternalSafe: (url: string) => Promise<boolean>;
  exportDiagnosticReport: (projectId?: string) => Promise<{ filePath: string | null }>;
  dbGetSettings: () => Promise<Partial<AppSettings>>;
  dbSaveSettings: (settings: Partial<AppSettings>) => Promise<boolean>;
  dbGetProjects: () => Promise<GameProject[]>;
  dbSaveProject: (project: GameProject) => Promise<boolean>;
  dbDeleteProject: (projectId: string) => Promise<boolean>;
  dbGetEntries: (projectId: string) => Promise<TranslationEntry[]>;
  dbSaveEntries: (projectId: string, entries: TranslationEntry[]) => Promise<boolean>;
  dbUpsertEntry: (projectId: string, entry: TranslationEntry) => Promise<boolean>;
  dbUpsertEntriesBatch: (projectId: string, entries: TranslationEntry[]) => Promise<boolean>;
  dbGetGlossary: (projectId: string) => Promise<GlossaryTerm[]>;
  dbSaveGlossary: (projectId: string, terms: GlossaryTerm[]) => Promise<boolean>;
  dbGetCharacters: (projectId: string) => Promise<CharacterProfile[]>;
  dbSaveCharacters: (projectId: string, characters: CharacterProfile[]) => Promise<boolean>;
  dbGetTm: () => Promise<TranslationMemoryEntry[]>;
  dbSaveTm: (entries: TranslationMemoryEntry[]) => Promise<boolean>;
  dbGetTmPage?: (req: TmPageRequest) => Promise<TmPageResult>;
  dbUpsertTmRecord?: (entry: TranslationMemoryEntry) => Promise<boolean>;
  dbDeleteTmRecord?: (id: string) => Promise<boolean>;
  dbGetTmUsageEvents?: (projectId?: string) => Promise<TmUsageEvent[]>;
  dbSaveTmUsageEvent?: (event: TmUsageEvent) => Promise<boolean>;
  dbGetFonts: (projectId: string) => Promise<GameFontAsset[]>;
  dbSaveFonts: (projectId: string, fonts: GameFontAsset[]) => Promise<boolean>;
  fontsGetUserLibrary?: (projectId?: string) => Promise<UserFontItem[]>;
  fontsGetGlobalUsage?: () => Promise<Record<string, { totalAssignments: number; projects: Array<{ projectId: string; projectName: string; count: number }> }>>;
  fontsImportUserFiles?: (params: {
    projectId: string;
    filePaths?: string[];
    projectTexts?: string[];
  }) => Promise<{ imported: UserFontItem[]; skippedDuplicates: string[]; rejected: Array<{ fileName: string; reason: string }> }>;
  fontsImportUserBinary?: (params: {
    projectId: string;
    fileName: string;
    bytesBase64: string;
    projectTexts?: string[];
  }) => Promise<{ ok: boolean; item?: UserFontItem; duplicate?: boolean; error?: string }>;
  fontsRenameUserFont?: (params: { fontId: string; name: string }) => Promise<UserFontItem | null>;
  fontsUpdateUserFontLicense?: (params: { fontId: string; license: string; redistributable: boolean }) => Promise<UserFontItem | null>;
  fontsDeleteUserFont?: (params: { fontId: string; projectId: string }) => Promise<{ deleted: boolean; clearedAssignments: number }>;
  fontsScanGame?: (params: { projectId: string; gameDir: string; aesKey?: string }) => Promise<GameFontScanResult>;
  fontsSaveAssignments?: (params: {
    projectId: string;
    assignments: Array<{
      gameFontId: string;
      replacementFontId?: string | null;
      noReplacementNeeded?: boolean | null;
    }>;
  }) => Promise<GameFontAsset[]>;
  fontsRunDiagnostics?: (params: {
    projectId: string;
  }) => Promise<FontDiagnosticsReport>;
  fontsReadPreviewBytes?: (params: { storedPath: string; projectId?: string }) => Promise<Uint8Array | null>;
  dbGetAudioAssets: (projectId: string) => Promise<AudioAsset[]>;
  dbSaveAudioAssets: (projectId: string, assets: AudioAsset[]) => Promise<boolean>;
  dbGetSubtitles: (projectId: string) => Promise<SubtitleCue[]>;
  dbSaveSubtitles: (projectId: string, subtitles: SubtitleCue[]) => Promise<boolean>;
  dbGetCheckpoint: (projectId: string) => Promise<TranslationCheckpoint | null>;
  dbSaveCheckpoint: (projectId: string, checkpoint: TranslationCheckpoint) => Promise<boolean>;
  dbClearCheckpoint: (projectId: string) => Promise<boolean>;
  dbGetArtworkCache: (projectId: string) => Promise<ArtworkMetadata | null>;
  dbSaveArtworkCache: (projectId: string, metadata: ArtworkMetadata) => Promise<boolean>;
  artworkFetchAuto: (params: {
    projectId: string;
    gameTitle: string;
    steamAppId?: string;
    gameDir?: string;
  }) => Promise<ArtworkMetadata>;
  artworkSearchCandidates: (params: {
    gameTitle: string;
    steamAppId?: string;
    gameDir?: string;
  }) => Promise<ArtworkCandidate[]>;
  artworkSelectCandidate: (params: {
    projectId: string;
    candidate: ArtworkCandidate;
  }) => Promise<ArtworkMetadata>;
  artworkUploadCustom: (projectId: string) => Promise<ArtworkMetadata | null>;
  artworkGetCached: (projectId: string) => Promise<ArtworkMetadata | null>;
  artworkResolvePreview?: (params: {
    key: string;
    gameTitle: string;
    platform?: PlatformSource;
    steamAppId?: string;
    epicAppName?: string;
    epicCatalogItemId?: string;
    gameDir?: string;
  }) => Promise<ArtworkPreviewResult>;
  externalCredsGetStatus: () => Promise<ExternalMetadataProviderStatus>;
  externalCredsSaveTwitch: (clientId: string, clientSecret: string) => Promise<{
    ok: boolean;
    status: ExternalMetadataProviderStatus;
    error?: string;
  }>;
  externalCredsSaveRawg: (apiKey: string) => Promise<{
    ok: boolean;
    status: ExternalMetadataProviderStatus;
    error?: string;
  }>;
  externalCredsClear: () => Promise<{ ok: boolean; status: ExternalMetadataProviderStatus }>;
  externalCredsTest: () => Promise<{
    steamOk: boolean;
    igdbOk: boolean | null;
    rawgOk: boolean | null;
    details: string[];
  }>;
  dbGetBuilds: (projectId: string) => Promise<BuildHistoryEntry[]>;
  dbGetRestorePoints: (projectId: string) => Promise<RestorePoint[]>;
  dbGetLogs: (projectId?: string) => Promise<DiagnosticLogEntry[]>;
  dbSaveLog: (log: DiagnosticLogEntry) => Promise<boolean>;
  dbGetInfo?: () => Promise<DatabaseInfo>;
  dbCreateBackup?: () => Promise<string | null>;
  dbGetEntriesPage?: (projectId: string, req: EntriesPageRequest) => Promise<EntriesPageResult>;
  dbGetEntryCounts?: (projectId: string) => Promise<Record<string, number>>;
  dbGetUsageHistory?: (projectId?: string) => Promise<GeminiUsageRecord[]>;
  dbSaveUsageRecord?: (record: GeminiUsageRecord) => Promise<boolean>;
  dbGetKnowledgeBase?: () => Promise<KnowledgeBaseEntry[]>;
  dbSaveKnowledgeBaseEntry?: (entry: KnowledgeBaseEntry) => Promise<boolean>;
  dbDeleteKnowledgeBaseEntry?: (id: string) => Promise<boolean>;
  dbGetResourceFingerprints?: (projectId: string) => Promise<ResourceFingerprint[]>;
  dbSaveResourceFingerprints?: (projectId: string, fps: ResourceFingerprint[]) => Promise<boolean>;
  backupsList?: (projectId?: string) => Promise<ProjectBackupRecord[]>;
  backupsCreate?: (params: {
    projectId: string;
    trigger: ProjectBackupRecord['trigger'];
    notes?: string;
    force?: boolean;
  }) => Promise<{ created: boolean; deduplicated: boolean; backup: ProjectBackupRecord }>;
  backupsValidate?: (backupId: string) => Promise<{ valid: boolean; error?: string; entryCount?: number }>;
  backupsRestore?: (backupId: string) => Promise<{
    ok: boolean;
    project?: GameProject;
    entries?: TranslationEntry[];
    glossary?: GlossaryTerm[];
    characters?: CharacterProfile[];
    fonts?: GameFontAsset[];
    safetyBackup?: ProjectBackupRecord | null;
    error?: string;
  }>;
  backupsDelete?: (backupId: string) => Promise<{ deleted: boolean; error?: string }>;
  recoveryList?: (projectId?: string) => Promise<RecoveryPoint[]>;
  recoverySave?: (params: {
    projectId: string;
    trigger: RecoveryPoint['trigger'];
    workflowStage?: WorkflowStage;
    activeEntryId?: string;
    dirtyCount?: number;
    summary?: string;
  }) => Promise<RecoveryPoint | null>;
  recoveryRestore?: (recoveryId: string) => Promise<{
    ok: boolean;
    entries?: TranslationEntry[];
    checkpoint?: TranslationCheckpoint | null;
    workflowStage?: WorkflowStage;
    activeEntryId?: string;
    error?: string;
  }>;
  recoveryDelete?: (recoveryId: string) => Promise<boolean>;
  diagnosticsRunFull?: (params?: { projectId?: string; testLiveGemini?: boolean }) => Promise<DiagnosticReportSummary>;
  diagnosticsRunRepair?: (params: {
    actionId: string;
    projectId?: string;
  }) => Promise<{ ok: boolean; messageKa: string; messageEn: string }>;
  gameCompareUpdate?: (params: {
    projectId: string;
    newEntries: TranslationEntry[];
    newFingerprints?: ResourceFingerprint[];
  }) => Promise<GameUpdateDiffResult>;
  updaterGetState?: () => Promise<UpdaterState>;
  updaterCheckNow?: (opts?: { manual?: boolean; isStartup?: boolean }) => Promise<UpdaterState>;
  updaterDownload?: () => Promise<{ ok: boolean; error?: string }>;
  updaterInstallAndRestart?: () => Promise<{ ok: boolean; error?: string }>;
  updaterDefer?: () => Promise<UpdaterState>;
  updaterSkipVersion?: (version?: string) => Promise<UpdaterState>;
  updaterSetChannel?: (channel: UpdateChannel) => Promise<UpdaterState>;
  updaterOpenReleasePage?: (url?: string) => Promise<boolean>;
  updaterDownloadPortable?: () => Promise<{ ok: boolean; filePath?: string; error?: string }>;
  updaterApplyPortableAndRestart?: () => Promise<{ ok: boolean; error?: string }>;
  onUpdaterState?: (callback: (state: UpdaterState) => void) => () => void;
  onUpdaterBeforeQuitFlush?: (callback: () => void) => () => void;
  updaterConfirmFlushComplete?: (payload: { unsavedCount: number }) => Promise<boolean>;
  onTrayNavigate?: (callback: (target: 'settings' | 'updates') => void) => () => void;
  clipboardReadText: () => Promise<string>;
  clipboardWriteText: (text: string) => Promise<boolean>;
  contextMenuClaimCustom?: () => boolean;
  cancelAnalysisJob?: (jobId: string) => Promise<boolean>;
  getLauncherInstallShortcuts?: () => Promise<{
    steamRoots: string[];
    steamLibraries: string[];
    epicManifestDirs: string[];
    steamGameCount: number;
    epicGameCount: number;
  }>;
  fontsGetGoogleCatalog?: () => Promise<{
    items: Array<{
      id: string;
      family: string;
      category: 'sans-serif' | 'serif' | 'display' | 'monospace';
      scripts: string[];
      georgianSupported: boolean;
      weights: number[];
      styles: Array<'normal' | 'italic'>;
      license: string;
      redistributable: boolean;
      designer: string;
      descriptionKa: string;
      descriptionEn: string;
      downloadVariants: Array<{
        weight: number;
        style: 'normal' | 'italic';
        fileName: string;
        url: string;
        format: 'ttf' | 'otf';
      }>;
      previewText?: string;
    }>;
    source: 'curated' | 'cache';
    updatedAt?: string;
  }>;
  fontsSyncGoogleCatalog?: (apiKey?: string) => Promise<{
    ok: boolean;
    count: number;
    source: 'api' | 'curated';
    error?: string;
  }>;
  fontsDownloadGoogleFont?: (params: {
    fontId: string;
    variantIndex?: number;
    projectTexts?: string[];
  }) => Promise<{
    ok: boolean;
    imported?: UserFontItem;
    alreadyInstalled?: boolean;
    error?: string;
  }>;
  diagExportZip?: (projectId?: string) => Promise<{
    filePath: string | null;
    sizeBytes?: number;
    includedFiles?: string[];
  }>;
  diagGetLogsInfo?: () => Promise<{
    logsDir: string;
    fileCount: number;
    totalBytes: number;
    currentSessionFile: string;
    latestErrorSummary?: string;
  } | null>;
  diagOpenLogsDir?: () => Promise<boolean>;
  windowMinimize?: () => Promise<boolean>;
  windowToggleMaximize?: () => Promise<boolean>;
  windowClose?: () => Promise<boolean>;
  windowIsMaximized?: () => Promise<boolean>;
  onWindowMaximizedChanged?: (callback: (isMaximized: boolean) => void) => () => void;
}

declare global {
  interface Window {
    qartuAPI?: ElectronQartuAPI;
  }
}
