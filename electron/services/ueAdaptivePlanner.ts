import fs from 'fs';
import path from 'path';
import type {
  BlueprintExtractionDiagnostics,
  ExtractionResourceReport,
  LocmetaInspectionRecord,
  TranslationEntry,
  UeAdaptiveExtractionPlan,
  UeContainerInspection,
  UeCultureContext,
  UeExtractionStrategy,
} from '../../src/shared/types.js';
import { classifyAssetOwnership, parseLocresTargetPath } from './locresTargetDiscovery.js';

export interface ProjectRootDetectionResult {
  projectRoot: string;
  evidence: string[];
}

const NON_GAME_TOP_SEGMENTS = new Set([
  'engine',
  'content',
  'localization',
  'paks',
  'plugins',
  'binaries',
  'saved',
  'intermediate',
  'config',
  'redists',
  '__macosx',
]);

/**
 * Multi-signal Unreal Engine project root detector.
 * Inspects .uproject files, <Root>/Content/(Paks|Localization), *Win64-Shipping.exe,
 * and normalized virtual archive/resource paths without hardcoding any specific game name.
 */
export function detectUnrealProjectRootAdaptive(params: {
  gameDir?: string;
  gameName?: string;
  archivePaths?: string[];
  assetPaths?: string[];
  resourcePaths?: string[];
}): ProjectRootDetectionResult {
  const scores = new Map<string, number>();
  const evidence: string[] = [];
  const addSignal = (root: string, weight: number, note: string) => {
    const clean = root.trim().replace(/[\\/]+$/, '');
    if (!clean || NON_GAME_TOP_SEGMENTS.has(clean.toLowerCase())) return;
    scores.set(clean, (scores.get(clean) ?? 0) + weight);
    if (!evidence.includes(note)) evidence.push(note);
  };

  const gameDir = params.gameDir?.trim();
  if (gameDir && fs.existsSync(gameDir)) {
    try {
      const topEntries = fs.readdirSync(gameDir, { withFileTypes: true });
      for (const entry of topEntries) {
        if (entry.isFile() && entry.name.toLowerCase().endsWith('.uproject')) {
          const stem = entry.name.slice(0, -'.uproject'.length);
          addSignal(stem, 120, `uproject:${entry.name}`);
        } else if (entry.isDirectory() && !NON_GAME_TOP_SEGMENTS.has(entry.name.toLowerCase())) {
          const subDir = path.join(gameDir, entry.name);
          if (fs.existsSync(path.join(subDir, 'Content', 'Paks'))) {
            addSignal(entry.name, 100, `dir:${entry.name}/Content/Paks`);
          } else if (fs.existsSync(path.join(subDir, 'Content', 'Localization'))) {
            addSignal(entry.name, 90, `dir:${entry.name}/Content/Localization`);
          } else if (fs.existsSync(path.join(subDir, 'Content'))) {
            addSignal(entry.name, 70, `dir:${entry.name}/Content`);
          }
          try {
            for (const subFile of fs.readdirSync(subDir, { withFileTypes: true })) {
              if (subFile.isFile() && subFile.name.toLowerCase().endsWith('.uproject')) {
                const stem = subFile.name.slice(0, -'.uproject'.length);
                addSignal(stem, 120, `uproject:${entry.name}/${subFile.name}`);
              }
            }
          } catch {
            // ignore unreadable subdir
          }
          const win64Dir = path.join(subDir, 'Binaries', 'Win64');
          if (fs.existsSync(win64Dir)) {
            try {
              for (const bin of fs.readdirSync(win64Dir, { withFileTypes: true })) {
                if (!bin.isFile()) continue;
                const m = bin.name.match(/^([^-]+)-Win64-Shipping\.exe$/i);
                if (m?.[1]) {
                  addSignal(m[1], 95, `shipping_exe:${bin.name}`);
                }
              }
            } catch {
              // ignore unreadable Binaries/Win64
            }
          }
        } else if (entry.isFile()) {
          const m = entry.name.match(/^([^-]+)-Win64-Shipping\.exe$/i);
          if (m?.[1]) {
            addSignal(m[1], 85, `root_shipping_exe:${entry.name}`);
          }
        }
      }
    } catch {
      // ignore unreadable gameDir
    }
  }

  const scanVirtualPrefix = (rawPath: string, sourceTag: string, weight: number) => {
    const clean = rawPath
      .replace(/\\/g, '/')
      .replace(/^(?:\.\.\/)+/, '')
      .replace(/^\/+/, '');
    const segs = clean.split('/').filter(Boolean);
    if (segs.length >= 2) {
      const p0 = segs[0];
      const p1Lower = segs[1].toLowerCase();
      if (
        !NON_GAME_TOP_SEGMENTS.has(p0.toLowerCase()) &&
        (p1Lower === 'content' || p1Lower === 'plugins' || p1Lower === 'binaries' || p1Lower === 'config')
      ) {
        addSignal(p0, weight, `${sourceTag}:${p0}`);
      }
    }
  };

  for (const p of params.archivePaths ?? []) scanVirtualPrefix(p, 'archive_prefix', 15);
  for (const p of params.resourcePaths ?? []) scanVirtualPrefix(p, 'resource_prefix', 18);
  for (const p of params.assetPaths ?? []) scanVirtualPrefix(p, 'asset_prefix', 6);

  if (scores.size > 0) {
    const best = Array.from(scores.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    return { projectRoot: best, evidence: evidence.slice(0, 8) };
  }

  if (params.gameName?.trim()) {
    const sanitized = params.gameName.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (sanitized && !NON_GAME_TOP_SEGMENTS.has(sanitized.toLowerCase())) {
      return { projectRoot: sanitized, evidence: [`fallback_sanitized_title:${sanitized}`] };
    }
  }

  return { projectRoot: 'Game', evidence: ['default_fallback:Game'] };
}

function extractProjectRootFromPath(internalPath: string, fallbackRoot: string): string {
  const clean = internalPath
    .replace(/\\/g, '/')
    .replace(/^(?:\.\.\/)+/, '')
    .replace(/^\/+/, '');
  const segs = clean.split('/').filter(Boolean);
  if (segs.length >= 2 && (segs[1].toLowerCase() === 'content' || segs[1].toLowerCase() === 'plugins')) {
    return segs[0];
  }
  return fallbackRoot;
}

/**
 * Links parsed .locmeta header metadata records with discovered companion .locres targets.
 */
export function buildLocmetaAssociations(
  resources: ExtractionResourceReport[],
  fallbackRoot: string,
): LocmetaInspectionRecord[] {
  const locmetaResources = resources.filter(
    (r) =>
      r.resourceType === 'LOCALIZATION_RESOURCE' &&
      (r.parserUsed === 'parseLocmeta' || r.internalPath.toLowerCase().endsWith('.locmeta')),
  );
  const locresResources = resources.filter(
    (r) =>
      r.resourceType === 'LOCALIZATION_RESOURCE' &&
      (r.parserUsed === 'parseLocres' || r.internalPath.toLowerCase().endsWith('.locres')),
  );

  return locmetaResources.map((meta) => {
    const parsedMeta = parseLocresTargetPath(meta.internalPath);
    const ownershipInfo = classifyAssetOwnership({
      internalPath: meta.internalPath,
      archiveOrigin: meta.archivePath,
    });
    const targetName = meta.localizationTarget ?? parsedMeta.targetName;
    const projectRoot = extractProjectRootFromPath(meta.internalPath, fallbackRoot);
    const metaDir = path.posix.dirname(meta.internalPath.replace(/\\/g, '/')).toLowerCase();

    const associatedLocresPaths = locresResources
      .filter((loc) => {
        const locNorm = loc.internalPath.replace(/\\/g, '/').toLowerCase();
        if (locNorm.startsWith(`${metaDir}/`)) return true;
        const parsedLoc = parseLocresTargetPath(loc.internalPath);
        const locTarget = (loc.localizationTarget ?? parsedLoc.targetName).toLowerCase();
        return locTarget === targetName.toLowerCase() && (loc.ownership ?? parsedLoc.ownership) === (meta.ownership ?? ownershipInfo.ownership);
      })
      .map((loc) => loc.internalPath);

    return {
      internalPath: meta.internalPath,
      archivePath: meta.archivePath,
      targetName,
      projectRoot,
      ownership: meta.ownership ?? ownershipInfo.ownership,
      version: meta.locmetaVersion ?? meta.locmetaVersionByte ?? 0,
      nativeCulture: meta.locmetaNativeCulture ?? (meta.detectedLanguage !== 'unknown' ? meta.detectedLanguage : ''),
      nativeLocRes: meta.locmetaNativeLocRes ?? '',
      compiledCultures: meta.locmetaCompiledCultures ?? [],
      ...(meta.locmetaIsUgc !== undefined ? { isUGC: meta.locmetaIsUgc } : {}),
      ...(meta.locmetaHeaderHex ? { headerHex: meta.locmetaHeaderHex } : {}),
      ...(meta.locmetaDetectedGuid ? { detectedGuid: meta.locmetaDetectedGuid } : {}),
      status: meta.status === 'error' ? 'error' : 'parsed',
      ...(meta.errors.length > 0 ? { errors: meta.errors } : {}),
      associatedLocresPaths: Array.from(new Set(associatedLocresPaths)),
      warnings: meta.warnings,
    };
  });
}

/**
 * Computes the adaptive Unreal Engine extraction plan and post-extraction audit.
 */
export function buildUeAdaptiveExtractionPlan(params: {
  gameDir?: string;
  gameName?: string;
  sourceLanguage?: string;
  targetLanguage: string;
  detectedTextScript?: string;
  containers: UeContainerInspection[];
  resourceReports: ExtractionResourceReport[];
  entries: TranslationEntry[];
  assetPaths?: string[];
  blueprintDiagnostics?: BlueprintExtractionDiagnostics;
  exclusionBreakdown: UeAdaptiveExtractionPlan['exclusionBreakdown'];
  adaptiveEscalationTriggered: boolean;
}): UeAdaptiveExtractionPlan {
  const rootDetection = detectUnrealProjectRootAdaptive({
    gameDir: params.gameDir,
    gameName: params.gameName,
    archivePaths: params.containers.map((c) => c.relativePath),
    assetPaths: params.assetPaths,
    resourcePaths: params.resourceReports.map((r) => r.internalPath),
  });

  const locmetaAssociations = buildLocmetaAssociations(params.resourceReports, rootDetection.projectRoot);

  const locresReports = params.resourceReports.filter(
    (r) => r.resourceType === 'LOCALIZATION_RESOURCE' && r.parserUsed === 'parseLocres' && r.status === 'parsed',
  );
  const locresVersionSummary = locresReports.map((r) => {
    const parsed = parseLocresTargetPath(r.internalPath);
    return {
      path: r.internalPath,
      targetName: r.localizationTarget ?? parsed.targetName,
      culture: r.detectedLanguage && r.detectedLanguage !== 'unknown' ? r.detectedLanguage : parsed.culture,
      version: r.locresVersion ?? 0,
      ownership: r.ownership ?? parsed.ownership,
      recordCount: r.rawEntriesFound,
      uniqueValueCount: r.uniqueValueCount ?? r.validEntriesCount,
    };
  });

  const physicalFolderCultures = Array.from(
    new Set(
      locresVersionSummary
        .filter((x) => x.ownership !== 'engine' && x.ownership !== 'engine_plugin')
        .map((x) => x.culture)
        .filter((c) => c && c !== 'unknown'),
    ),
  );
  const locmetaNativeCultures = Array.from(
    new Set(
      locmetaAssociations
        .filter((m) => m.ownership !== 'engine' && m.ownership !== 'engine_plugin')
        .map((m) => m.nativeCulture)
        .filter(Boolean),
    ),
  );
  const compiledCultures = Array.from(
    new Set(
      locmetaAssociations
        .filter((m) => m.ownership !== 'engine' && m.ownership !== 'engine_plugin')
        .flatMap((m) => m.compiledCultures)
        .filter(Boolean),
    ),
  );

  const cultureContext: UeCultureContext = {
    physicalFolderCultures,
    locmetaNativeCultures,
    compiledCultures,
    userSourceLanguage: params.sourceLanguage?.trim() || undefined,
    userTargetLanguage: params.targetLanguage,
    detectedTextScript: params.detectedTextScript,
  };

  // Evaluate container UE generation hint
  const hasIoStore = params.containers.some((c) => c.format === 'iostore' || c.companionUtocUcas);
  const maxPakVer = params.containers.reduce((mx, c) => Math.max(mx, c.pakVersion ?? 0), 0);
  const ueVersionHint = hasIoStore
    ? maxPakVer > 0
      ? `UE4.26+/UE5 (IoStore + PAK v${maxPakVer})`
      : 'UE5 / Modern UE4 (IoStore)'
    : maxPakVer >= 11
      ? `UE4.25+/UE5 (PAK v${maxPakVer})`
      : maxPakVer > 0
        ? `UE4 (PAK v${maxPakVer})`
        : 'UE4/UE5';

  // Count entries by source mechanism
  const gameLocresCount = params.entries.filter(
    (e) => e.assetType === 'locres' && e.ownership !== 'engine' && e.ownership !== 'engine_plugin',
  ).length;
  const pluginLocresCount = params.entries.filter(
    (e) => e.assetType === 'locres' && (e.ownership === 'third_party_plugin' || e.ownership === 'plugin'),
  ).length;
  const tableEntriesCount = params.entries.filter(
    (e) => e.assetType === 'string_table' || e.assetType === 'data_table' || e.assetType === 'csv',
  ).length;
  const blueprintFtextCount = params.entries.filter(
    (e) => e.assetType === 'uasset' && (e.sourceKind === 'ftext' || e.parserUsed === 'QartuUeHelper'),
  ).length;
  const customSourceCount = params.entries.filter(
    (e) => e.assetType === 'po' || e.assetType === 'manifest' || e.assetType === 'json' || e.assetType === 'xml' || e.assetType === 'ini',
  ).length;

  const selectedStrategies: UeExtractionStrategy[] = [];
  const strategyReasons: string[] = [];

  if (gameLocresCount > 0 || locmetaAssociations.some((m) => m.ownership === 'game')) {
    selectedStrategies.push('localization_target_first');
    strategyReasons.push(
      `Found ${gameLocresCount} game-owned .locres entry/entries across ${locresVersionSummary.filter((l) => l.ownership === 'game').length} compiled localization file(s).`,
    );
  }
  if (
    pluginLocresCount > 0 ||
    params.resourceReports.some((r) => r.ownership === 'third_party_plugin' || r.ownership === 'plugin')
  ) {
    selectedStrategies.push('plugin_target_aware');
    strategyReasons.push('Detected third-party or game-local plugin localization resources.');
  }
  if (tableEntriesCount > 0) {
    selectedStrategies.push('string_table_datatable_assisted');
    strategyReasons.push(`Extracted ${tableEntriesCount} StringTable/DataTable entries.`);
  }
  if (blueprintFtextCount > 0 || params.adaptiveEscalationTriggered) {
    selectedStrategies.push('blueprint_umg_assisted');
    strategyReasons.push(
      blueprintFtextCount > 0
        ? `Extracted ${blueprintFtextCount} Blueprint/Widget FText/EX_TextConst entries.`
        : 'Escalated archive scan to inspect Blueprint/UMG packages for cooked FText.',
    );
  }
  if (gameLocresCount === 0 && (blueprintFtextCount > 0 || tableEntriesCount > 0)) {
    selectedStrategies.push('asset_ftext_first');
    strategyReasons.push('No substantial game .locres was present; prioritized cooked .uasset/.uexp FText extraction.');
  }
  if (customSourceCount > 0) {
    selectedStrategies.push('polyglot_custom_source_aware');
    strategyReasons.push(`Discovered ${customSourceCount} structured/polyglot text entries (.po/.manifest/.json/.xml).`);
  }
  if (selectedStrategies.length > 1) {
    selectedStrategies.push('hybrid');
    strategyReasons.push('Combined multiple complementary extraction sources without duplicating keys.');
  }
  if (selectedStrategies.length === 0) {
    selectedStrategies.push('localization_target_first');
    strategyReasons.push('Standard localization-target discovery baseline.');
  }

  const primaryStrategy: UeExtractionStrategy =
    selectedStrategies.includes('hybrid')
      ? 'hybrid'
      : gameLocresCount >= 10
        ? 'localization_target_first'
        : blueprintFtextCount > 0 || tableEntriesCount > 0
          ? 'asset_ftext_first'
          : selectedStrategies[0];

  const uniqueTexts = new Set<string>();
  for (const e of params.entries) {
    uniqueTexts.add(e.sourceText);
  }
  const recordCount = params.entries.length;
  const uniqueTextCount = uniqueTexts.size;

  const hasEncryptedOrErrorContainer = params.containers.some((c) => c.encrypted) ||
    params.resourceReports.some((r) => r.status === 'error' && (r.resourceType === 'PAK_ARCHIVE' || r.resourceType === 'IOSTORE_CONTAINER' || r.resourceType === 'LOCALIZATION_RESOURCE'));
  const bpDiscovered = params.blueprintDiagnostics?.blueprintPackagesDiscovered ?? 0;

  let incompleteCoverageWarning: string | undefined;
  if (recordCount > 0 && recordCount <= 5 && (bpDiscovered >= 5 || hasEncryptedOrErrorContainer || locmetaAssociations.some((m) => m.ownership === 'game'))) {
    incompleteCoverageWarning = `Possible incomplete extraction: only ${recordCount} game string(s) reached the translation queue despite ${bpDiscovered} Blueprint/UI package(s) or unparsed/encrypted containers. Inspect Extraction Report, AES key, and QartuUeHelper status instead of assuming the game has only ${recordCount} lines.`;
  }

  return {
    detectedProjectRoot: rootDetection.projectRoot,
    projectRootEvidence: rootDetection.evidence,
    ueVersionHint,
    containers: params.containers,
    locmetaAssociations,
    locresVersionSummary,
    cultureContext,
    primaryStrategy,
    selectedStrategies,
    strategyReasons,
    incompleteCoverageWarning,
    recordCount,
    uniqueTextCount,
    exclusionBreakdown: params.exclusionBreakdown,
  };
}
