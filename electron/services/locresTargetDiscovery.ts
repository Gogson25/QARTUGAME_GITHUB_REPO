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

export interface DiscoveredLocresTargetSummary {
  items: LocalizationTargetInventoryItem[];
  hasGameOwnedTargets: boolean;
  hasPluginTargets: boolean;
  hasEngineOnlyTargets: boolean;
  uniqueTargetNames: string[];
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
    const ownership: LocalizationTargetOwnership = r.ownership ?? parsed.ownership;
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
      pluginName: parsed.pluginName,
      layoutKind: parsed.layoutKind,
      includedInMainTable: r.includedInMainTable,
      exclusionReason: r.exclusionReason,
      errorDetail: r.errors.length > 0 ? r.errors.join('; ') : undefined,
      warnings: r.warnings,
    };
  });

  const locresFiles = items.filter((i) => i.sourcePath.toLowerCase().endsWith('.locres'));
  const gameOwned = locresFiles.filter((i) => i.ownership === 'game' && i.parseStatus === 'parsed' && i.entryCount > 0);
  const pluginOwned = locresFiles.filter((i) => i.ownership === 'plugin' && i.parseStatus === 'parsed' && i.entryCount > 0);
  const unknownOwned = locresFiles.filter((i) => i.ownership === 'unknown' && i.parseStatus === 'parsed' && i.entryCount > 0);
  const engineOwned = locresFiles.filter((i) => i.ownership === 'engine' && i.parseStatus === 'parsed' && i.entryCount > 0);
  const failedLocres = locresFiles.filter((i) => i.parseStatus === 'error' || i.parseStatus === 'unsupported');

  const uniqueTargetNames = Array.from(new Set(locresFiles.map((i) => i.targetName).filter(Boolean))).sort();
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
    diagnosticWarnings.push(
      `Game.locres not present; discovered non-standard target(s): ${uniqueTargetNames.join(', ')}.`,
    );
  }

  if (hasEngineOnlyTargets) {
    const engineTotal = engineOwned.reduce((sum, item) => sum + item.entryCount, 0);
    diagnosticWarnings.push(
      `Only Engine-owned .locres target(s) were found (${engineTotal} entries across ${engineOwned.length} file(s)). Engine strings are excluded from the primary table by default — game dialogue may live in StringTables, DataTables, custom packages, or an encrypted archive.`,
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
    diagnosticWarnings,
  };
}
