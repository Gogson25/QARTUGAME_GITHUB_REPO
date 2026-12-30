import path from 'path';
import type {
  ExtractionResourceReport,
  LocalizationTargetInventoryItem,
  LocalizationTargetOwnership,
} from '../../src/shared/types.js';

const CULTURE_SEGMENT_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/;

export interface ParsedLocresPathInfo {
  targetName: string;
  culture: string;
  ownership: LocalizationTargetOwnership;
  pluginName?: string;
  layoutKind: 'standard' | 'plugin' | 'l10n' | 'flattened' | 'filename_suffix' | 'custom';
}

function stripLocExtension(fileName: string): string {
  return fileName.replace(/\.(?:locres|locmeta|po|pot|manifest)$/i, '');
}

/**
 * Classifies ownership of a localization resource purely from its normalized path.
 * Never hardcodes game-specific paths or target filenames.
 */
export function classifyLocresOwnership(internalPath: string): {
  ownership: LocalizationTargetOwnership;
  pluginName?: string;
} {
  const clean = internalPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const lower = clean.toLowerCase();
  const segments = clean.split('/').filter(Boolean);

  // Plugin-owned localization: Plugins/<PluginName>/Content/Localization/...
  // or Engine/Plugins/<PluginName>/Content/Localization/...
  const pluginsIdx = segments.findIndex((s) => s.toLowerCase() === 'plugins');
  if (pluginsIdx >= 0 && pluginsIdx + 1 < segments.length) {
    const isEnginePlugin = lower.startsWith('engine/plugins/') || lower.includes('/engine/plugins/');
    return {
      ownership: isEnginePlugin ? 'engine' : 'plugin',
      pluginName: segments[pluginsIdx + 1],
    };
  }

  // Engine built-in localization: Engine/Content/Localization/... or Engine/...
  if (lower.startsWith('engine/') || lower.includes('/engine/content/localization/')) {
    return { ownership: 'engine' };
  }

  // Standard game localization: <Game>/Content/Localization/... or Content/Localization/... or L10N/...
  if (
    lower.includes('/content/localization/') ||
    lower.startsWith('content/localization/') ||
    lower.includes('/content/l10n/') ||
    lower.startsWith('content/l10n/') ||
    lower.includes('/localization/') ||
    lower.startsWith('localization/')
  ) {
    return { ownership: 'game' };
  }

  // Non-standard loose/archived .locres files outside Engine/
  const baseName = (segments[segments.length - 1] ?? '').toLowerCase();
  if (baseName === 'engine.locres' || baseName === 'editor.locres') {
    return { ownership: 'engine' };
  }
  if (/\.(?:locres|locmeta)$/i.test(baseName)) {
    return { ownership: 'unknown' };
  }
  return { ownership: 'unknown' };
}

/**
 * Parses target name, culture, ownership, and layout kind from any Unreal Engine 4/5
 * localization path (standard, plugin, L10N, flattened, suffix-named, or custom).
 */
export function parseLocresTargetPath(internalPath: string): ParsedLocresPathInfo {
  const clean = internalPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = clean.split('/').filter(Boolean);
  const fileName = segments[segments.length - 1] ?? clean;
  const stem = stripLocExtension(fileName);
  const { ownership, pluginName } = classifyLocresOwnership(clean);

  // Check standard / plugin Content/Localization/<Target>/<Culture>/<File>.locres
  const locIdx = segments.findIndex((s) => s.toLowerCase() === 'localization');
  if (locIdx >= 0) {
    const afterLoc = segments.slice(locIdx + 1, -1); // exclude filename
    if (afterLoc.length >= 2) {
      const lastSeg = afterLoc[afterLoc.length - 1];
      if (CULTURE_SEGMENT_RE.test(lastSeg)) {
        return {
          targetName: afterLoc[0] || stem,
          culture: lastSeg,
          ownership,
          pluginName,
          layoutKind: ownership === 'plugin' ? 'plugin' : 'standard',
        };
      }
      // Nested variant like Content/Localization/<Target>/<Platform>/<Culture>/<File>.locres
      const cultureSeg = afterLoc.find((s) => CULTURE_SEGMENT_RE.test(s));
      if (cultureSeg) {
        return {
          targetName: afterLoc[0] || stem,
          culture: cultureSeg,
          ownership,
          pluginName,
          layoutKind: ownership === 'plugin' ? 'plugin' : 'standard',
        };
      }
      return {
        targetName: afterLoc[0] || stem,
        culture: 'unknown',
        ownership,
        pluginName,
        layoutKind: 'custom',
      };
    }
    if (afterLoc.length === 1) {
      // Flattened: Localization/<Culture>/<Target>.locres
      if (CULTURE_SEGMENT_RE.test(afterLoc[0])) {
        return {
          targetName: stem || 'unknown',
          culture: afterLoc[0],
          ownership,
          pluginName,
          layoutKind: 'flattened',
        };
      }
      // Target without culture dir: Localization/<Target>/<File>.locres
      return {
        targetName: afterLoc[0] || stem,
        culture: 'unknown',
        ownership,
        pluginName,
        layoutKind: 'custom',
      };
    }
  }

  // Check UE L10N override layout: Content/L10N/<Culture>/.../<Target>.locres
  const l10nIdx = segments.findIndex((s) => s.toLowerCase() === 'l10n');
  if (l10nIdx >= 0 && l10nIdx + 1 < segments.length - 1) {
    const cultureCand = segments[l10nIdx + 1];
    if (CULTURE_SEGMENT_RE.test(cultureCand)) {
      return {
        targetName: stem || 'unknown',
        culture: cultureCand,
        ownership,
        pluginName,
        layoutKind: 'l10n',
      };
    }
  }

  // Check filename suffix pattern: Dialogue_en.locres, UI-pt-BR.locres
  const suffixMatch = fileName.match(/^(.+?)[_.-]([a-z]{2,3}(?:-[A-Za-z0-9]{2,4})?)\.(?:locres|locmeta|po|pot|manifest)$/i);
  if (suffixMatch && CULTURE_SEGMENT_RE.test(suffixMatch[2])) {
    return {
      targetName: suffixMatch[1] || stem,
      culture: suffixMatch[2],
      ownership,
      pluginName,
      layoutKind: 'filename_suffix',
    };
  }

  // Check bare parent culture folder: .../<culture>/<Target>.locres
  if (segments.length >= 2) {
    const parent = segments[segments.length - 2];
    if (CULTURE_SEGMENT_RE.test(parent)) {
      return {
        targetName: stem || 'unknown',
        culture: parent,
        ownership,
        pluginName,
        layoutKind: 'custom',
      };
    }
  }

  return {
    targetName: path.basename(fileName, path.extname(fileName)) || 'unknown',
    culture: 'unknown',
    ownership,
    pluginName,
    layoutKind: 'custom',
  };
}

/**
 * Standard Unreal Engine built-in & Epic-distributed engine plugins whose localization
 * strings belong to the engine layer rather than game narrative/UI.
 * NOTE: A plugin is only treated as engine_plugin when placed under Engine/Plugins/ OR
 * matching a known UE engine plugin AND NOT explicitly referenced by game assets.
 */
const KNOWN_ENGINE_PLUGIN_NAMES = new Set([
  'onlinesubsystem',
  'onlinesubsystemsteam',
  'onlinesubsystemutils',
  'onlinesubsystemeos',
  'onlinesubsystemnull',
  'onlinesubsystemgoogleplay',
  'onlinesubsystemios',
  'onlinebase',
  'onlineframework',
  'paper2d',
  'niagara',
  'chaos',
  'chaoscloth',
  'chaosvehicles',
  'controlrig',
  'sequencer',
  'moviescene',
  'mediaframework',
  'mediaplayer',
  'electra',
  'avfmedia',
  'wmfmedia',
  'slate',
  'umg',
  'enhancedinput',
  'commonui',
  'metahuman',
  'metasound',
  'audiocapture',
  'audiosynesthesia',
  'resonanceaudio',
  'synthesis',
  'gameplayabilities',
  'gameplaytags',
  'datasmith',
  'interchange',
  'pythonscriptplugin',
  'editor',
  'fab',
  'quixel',
  'bridge',
  'modelingtools',
  'landscape',
  'foliage',
  'pcg',
  'nativization',
  'tcp',
  'udp',
  'webbrowser',
  'cef3',
  'steamvr',
  'openxr',
  'oculus',
  'xrbase',
]);

export interface AssetOwnershipClassification {
  ownership: 'game' | 'engine' | 'engine_plugin' | 'third_party_plugin' | 'unknown';
  pluginName?: string;
  isEngineFamily: boolean;
  reason: string;
}

/**
 * Multi-signal ownership classifier for Unreal Engine assets and localization resources.
 * Considers virtual/internal path hierarchy, mount point, plugin provenance, archive origin,
 * package class/namespace, and whether game assets explicitly reference the plugin.
 * Never classifies solely by filename when path context contradicts it.
 */
export function classifyAssetOwnership(params: {
  internalPath: string;
  mountPoint?: string;
  archiveOrigin?: string;
  namespace?: string;
  packageClass?: string;
  referencedByGameAssets?: boolean;
}): AssetOwnershipClassification {
  const raw = params.internalPath.replace(/\\/g, '/').trim();
  const mount = (params.mountPoint ?? '').replace(/\\/g, '/').trim();
  const combined = mount && !raw.startsWith('/') && !raw.toLowerCase().startsWith('engine/')
    ? `${mount.replace(/\/+$/, '')}/${raw}`
    : raw;
  const clean = combined.replace(/^(?:\.\.\/)+/, '').replace(/^\/+/, '');
  const lower = clean.toLowerCase();
  const segments = clean.split('/').filter(Boolean);
  const baseName = (segments[segments.length - 1] ?? '').toLowerCase();
  const archiveLower = (params.archiveOrigin ?? '').toLowerCase();

  // 1. Explicit Engine/Plugins/<Plugin>/...
  const pluginsIdx = segments.findIndex((s) => s.toLowerCase() === 'plugins');
  if (pluginsIdx >= 0 && pluginsIdx + 1 < segments.length) {
    const pluginName = segments[pluginsIdx + 1];
    const pluginLower = pluginName.toLowerCase();
    const underEnginePlugins =
      lower.startsWith('engine/plugins/') || lower.includes('/engine/plugins/');
    if (underEnginePlugins) {
      if (params.referencedByGameAssets) {
        return {
          ownership: 'third_party_plugin',
          pluginName,
          isEngineFamily: false,
          reason: `plugin_under_engine_but_referenced_by_game:${pluginName}`,
        };
      }
      return {
        ownership: 'engine_plugin',
        pluginName,
        isEngineFamily: true,
        reason: `engine_plugins_path:${pluginName}`,
      };
    }

    // Game-local Plugins/<PluginName>/...
    if (params.referencedByGameAssets) {
      return {
        ownership: 'third_party_plugin',
        pluginName,
        isEngineFamily: false,
        reason: `game_referenced_plugin:${pluginName}`,
      };
    }

    if (KNOWN_ENGINE_PLUGIN_NAMES.has(pluginLower)) {
      return {
        ownership: 'engine_plugin',
        pluginName,
        isEngineFamily: true,
        reason: `known_engine_plugin:${pluginName}`,
      };
    }

    return {
      ownership: 'third_party_plugin',
      pluginName,
      isEngineFamily: false,
      reason: `game_local_plugin:${pluginName}`,
    };
  }

  // 2. Explicit Engine/... or /Engine/... paths
  if (
    lower.startsWith('engine/') ||
    lower.includes('/engine/content/') ||
    lower.includes('/engine/localization/')
  ) {
    return {
      ownership: 'engine',
      isEngineFamily: true,
      reason: 'engine_content_path',
    };
  }

  // 3. Explicit game content paths (<Project>/Content/..., Content/..., /Game/...)
  const hasGameContentRoot =
    lower.startsWith('game/') ||
    lower.startsWith('content/') ||
    lower.includes('/content/') ||
    raw.toLowerCase().startsWith('/game/');

  if (hasGameContentRoot) {
    // Check if an Engine.locres filename sits inside a game localization folder (ambiguous!)
    if (
      (baseName === 'engine.locres' || baseName === 'editor.locres') &&
      !lower.includes('/localization/game/')
    ) {
      return {
        ownership: 'unknown',
        isEngineFamily: false,
        reason: 'ambiguous_engine_filename_under_game_content',
      };
    }
    return {
      ownership: 'game',
      isEngineFamily: false,
      reason: raw.toLowerCase().startsWith('/game/') ? 'game_virtual_mount_root' : 'game_content_path',
    };
  }

  // 4. Explicit standalone archive/folder localization paths (e.g. Localization/...)
  if (lower.startsWith('localization/') || lower.includes('/localization/')) {
    if (baseName === 'engine.locres' || baseName === 'editor.locres') {
      return {
        ownership: 'engine',
        isEngineFamily: true,
        reason: 'engine_locres_target',
      };
    }
    return {
      ownership: 'game',
      isEngineFamily: false,
      reason: 'localization_directory_path',
    };
  }

  // 5. Fallback when mount point is absent and only bare filename is known
  const stem = stripLocExtension(baseName).toLowerCase();
  if (baseName === 'engine.locres' || baseName === 'editor.locres') {
    return {
      ownership: 'engine',
      isEngineFamily: true,
      reason: 'bare_engine_locres_filename',
    };
  }
  if (KNOWN_ENGINE_PLUGIN_NAMES.has(stem) && (archiveLower.includes('engine') || !params.referencedByGameAssets)) {
    return {
      ownership: 'engine_plugin',
      pluginName: stem,
      isEngineFamily: true,
      reason: `known_engine_plugin_target:${stem}`,
    };
  }

  // Ambiguous / custom root without clear Content/ or Engine/ signal — retain in inventory
  return {
    ownership: 'unknown',
    isEngineFamily: false,
    reason: 'no_definitive_ownership_path_signal',
  };
}

export function isEngineOwnedOwnership(ownership?: LocalizationTargetOwnership): boolean {
  return ownership === 'engine' || ownership === 'engine_plugin';
}

export interface DiscoveredLocresTargetSummary {
  items: LocalizationTargetInventoryItem[];
  hasGameOwnedTargets: boolean;
  hasPluginTargets: boolean;
  hasEngineOnlyTargets: boolean;
  uniqueTargetNames: string[];
  enginePluginTargets: string[];
  thirdPartyPluginTargets: string[];
  diagnosticWarnings: string[];
}

/**
 * Builds a complete, honest inventory of EVERY discovered .locres / .locmeta target across
 * loose files and archives, regardless of target filename or folder layout.
 */
export function buildLocalizationTargetInventory(
  resources: ExtractionResourceReport[],
): DiscoveredLocresTargetSummary {
  const locResources = resources.filter(
    (r) =>
      r.resourceType === 'LOCALIZATION_RESOURCE' &&
      (r.parserUsed === 'parseLocres' ||
        r.parserUsed === 'parseLocmeta' ||
        r.internalPath.toLowerCase().endsWith('.locres') ||
        r.internalPath.toLowerCase().endsWith('.locmeta')),
  );

  const items: LocalizationTargetInventoryItem[] = locResources.map((r) => {
    const parsed = parseLocresTargetPath(r.internalPath);
    const classified = classifyAssetOwnership({
      internalPath: r.internalPath,
      archiveOrigin: r.archivePath,
    });
    const ownership: LocalizationTargetOwnership =
      r.ownership ??
      (classified.ownership === 'engine_plugin' || classified.ownership === 'third_party_plugin'
        ? classified.ownership
        : parsed.ownership);
    const targetName = r.localizationTarget ?? parsed.targetName;
    const culture = r.detectedLanguage && r.detectedLanguage !== 'unknown' ? r.detectedLanguage : parsed.culture;

    return {
      targetName,
      culture,
      sourcePath: r.internalPath,
      archiveOrigin: r.archivePath,
      locresVersion: r.locresVersion,
      entryCount: r.validEntriesCount,
      rawEntryCount: r.rawEntriesFound,
      parseStatus: r.status,
      ownership,
      pluginName: r.pluginName ?? classified.pluginName ?? parsed.pluginName,
      layoutKind: parsed.layoutKind,
      includedInMainTable: r.includedInMainTable,
      exclusionReason: r.exclusionReason,
      errorDetail: r.errors.length > 0 ? r.errors.join('; ') : undefined,
      warnings: r.warnings,
    };
  });

  const locresFiles = items.filter((i) => i.sourcePath.toLowerCase().endsWith('.locres'));
  const gameOwned = locresFiles.filter((i) => i.ownership === 'game' && i.parseStatus === 'parsed' && i.entryCount > 0);
  const pluginOwned = locresFiles.filter(
    (i) => (i.ownership === 'plugin' || i.ownership === 'third_party_plugin') && i.parseStatus === 'parsed' && i.entryCount > 0,
  );
  const unknownOwned = locresFiles.filter((i) => i.ownership === 'unknown' && i.parseStatus === 'parsed' && i.entryCount > 0);
  const engineOwned = locresFiles.filter(
    (i) => (i.ownership === 'engine' || i.ownership === 'engine_plugin') && i.parseStatus === 'parsed' && i.entryCount > 0,
  );
  const failedLocres = locresFiles.filter((i) => i.parseStatus === 'error' || i.parseStatus === 'unsupported');

  const uniqueTargetNames = Array.from(new Set(locresFiles.map((i) => i.targetName).filter(Boolean))).sort();
  const enginePluginTargets = Array.from(
    new Set(locresFiles.filter((i) => i.ownership === 'engine_plugin').map((i) => i.targetName).filter(Boolean)),
  ).sort();
  const thirdPartyPluginTargets = Array.from(
    new Set(
      locresFiles
        .filter((i) => i.ownership === 'third_party_plugin' || i.ownership === 'plugin')
        .map((i) => i.targetName)
        .filter(Boolean),
    ),
  ).sort();
  const hasGameOwnedTargets = gameOwned.length > 0;
  const hasPluginTargets = pluginOwned.length > 0;
  const hasEngineOnlyTargets = !hasGameOwnedTargets && !hasPluginTargets && !unknownOwned.length && engineOwned.length > 0;

  const diagnosticWarnings: string[] = [];

  if (failedLocres.length > 0) {
    diagnosticWarnings.push(
      `${failedLocres.length} .locres target(s) could not be parsed (${failedLocres
        .slice(0, 4)
        .map((f) => `${f.targetName}/${f.culture}: ${f.errorDetail ?? f.parseStatus}`)
        .join(', ')}).`,
    );
  }

  if (locresFiles.length > 0 && !uniqueTargetNames.some((t) => t.toLowerCase() === 'game')) {
    const engineTargetSet = new Set(
      locresFiles
        .filter((i) => i.ownership === 'engine' || i.ownership === 'engine_plugin')
        .map((i) => i.targetName)
        .filter(Boolean),
    );
    const customTargets = uniqueTargetNames.filter((t) => !engineTargetSet.has(t));
    if (customTargets.length > 0) {
      diagnosticWarnings.push(
        `Game.locres not present; discovered custom/plugin target(s): ${customTargets.join(', ')}.`,
      );
    } else if (uniqueTargetNames.length > 0) {
      diagnosticWarnings.push(
        `Game.locres not present; only standard UE Engine/plugin target(s) were found: ${uniqueTargetNames.join(', ')}.`,
      );
    }
  }

  if (hasEngineOnlyTargets) {
    const engineTotal = engineOwned.reduce((sum, item) => sum + item.entryCount, 0);
    diagnosticWarnings.push(
      `Only Engine-owned .locres target(s) were found (${engineTotal} entries across ${engineOwned.length} file(s)). Engine strings are excluded from the primary table by default — game dialogue may live in StringTables, DataTables, custom packages, Blueprint/Widget FText exports, or an encrypted archive.`,
    );
  } else if (locresFiles.length > 0 && gameOwned.length === 0 && (pluginOwned.length > 0 || unknownOwned.length > 0)) {
    const count = [...pluginOwned, ...unknownOwned].length;
    diagnosticWarnings.push(
      `No standard Game-owned Content/Localization target was found; ${count} plugin/custom .locres target(s) were discovered and inventoried.`,
    );
  }

  return {
    items,
    hasGameOwnedTargets,
    hasPluginTargets,
    hasEngineOnlyTargets,
    uniqueTargetNames,
    enginePluginTargets,
    thirdPartyPluginTargets,
    diagnosticWarnings,
  };
}
