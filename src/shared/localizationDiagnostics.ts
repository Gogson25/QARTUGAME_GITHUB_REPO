import type {
  CultureActivationStrategy,
  ExtractionResourceReport,
  FontBuildManifestEntry,
  FontRenderingReport,
  FontVerificationStage,
  GameFontAsset,
  GameFontCompatibilityStatus,
  GameFontWorkflowStatus,
  GameProject,
  IntegrationApplyMode,
  LocalizationActivationReport,
  LocalizationOutputPathPreviewItem,
  LocalizationTargetOwnership,
  LocmetaInspectionRecord,
  PakIndexVerificationReport,
  TranslationEntry,
  UserFontItem,
} from './types.js';
import { detectLocalizationCulture } from './parsers/locEntryValidator.js';
import { resolveFTextLocresIdentity } from './parsers/locresParser.js';
import {
  analyzeEngineFontFaceLinks,
  detectDuplicateFontBinaries,
  isFiveUiFontPath,
} from './pakParity.js';

export const DEFAULT_UNREAL_MODS_DIR = 'C:\\Games\\I Have No Change\\IHaveNoChange\\Content\\Paks\\~mods';

/**
 * Checks whether a path is absolute on either Windows (C:\...) or POSIX (/...).
 */
export function isAbsoluteFsPath(p?: string): boolean {
  if (!p) return false;
  const trimmed = p.trim();
  return /^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.startsWith('\\\\') || trimmed.startsWith('/');
}

/**
 * Walks up from a ~mods, Paks, or Content directory to infer the Unreal game root folder
 * and real project subfolder (e.g. "IHaveNoChange") on both Windows and POSIX path strings.
 */
export function inferUnrealRootFromModsPath(inputPath?: string): {
  gameRootDir: string;
  projectSubfolder: string | null;
  modsDir: string;
} | null {
  if (!inputPath || !inputPath.trim()) return null;
  const trimmed = inputPath.trim().replace(/[\\/]+$/, '');
  const sep = trimmed.includes('\\') && !trimmed.includes('/') ? '\\' : '/';
  const norm = trimmed.replace(/\\/g, '/');
  const parts = norm.split('/').filter((s, idx) => s.length > 0 || (idx === 0 && norm.startsWith('/')));

  const lower = parts.map((p) => p.toLowerCase());
  const joinParts = (slice: string[]): string => {
    if (norm.startsWith('//')) return `\\\\${slice.join('\\')}`;
    if (norm.startsWith('/')) return `/${slice.filter(Boolean).join('/')}`;
    if (/^[A-Za-z]:$/.test(slice[0] || '') && slice.length === 1) return `${slice[0]}${sep}`;
    return slice.join(sep);
  };

  // Match .../<Project>/Content/Paks/~mods (or without <Project>)
  const paksIdx = lower.lastIndexOf('paks');
  if (paksIdx >= 1 && lower[paksIdx - 1] === 'content') {
    const contentIdx = paksIdx - 1;
    const isModsTail = lower[paksIdx + 1] === '~mods';
    const modsSlice = isModsTail ? parts.slice(0, paksIdx + 2) : [...parts.slice(0, paksIdx + 1), '~mods'];
    if (contentIdx >= 2 && !/^[A-Za-z]:$/.test(parts[contentIdx - 1])) {
      return {
        gameRootDir: joinParts(parts.slice(0, contentIdx - 1)),
        projectSubfolder: parts[contentIdx - 1],
        modsDir: joinParts(modsSlice),
      };
    }
    return {
      gameRootDir: joinParts(parts.slice(0, contentIdx)),
      projectSubfolder: null,
      modsDir: joinParts(modsSlice),
    };
  }

  // Match .../<Project>/Content
  if (lower[lower.length - 1] === 'content' && parts.length >= 2) {
    const contentIdx = parts.length - 1;
    const modsSlice = [...parts, 'Paks', '~mods'];
    if (contentIdx >= 2 && !/^[A-Za-z]:$/.test(parts[contentIdx - 1])) {
      return {
        gameRootDir: joinParts(parts.slice(0, contentIdx - 1)),
        projectSubfolder: parts[contentIdx - 1],
        modsDir: joinParts(modsSlice),
      };
    }
    return {
      gameRootDir: joinParts(parts.slice(0, contentIdx)),
      projectSubfolder: null,
      modsDir: joinParts(modsSlice),
    };
  }

  // Match explicit .../~mods path directly
  if (lower[lower.length - 1] === '~mods') {
    return {
      gameRootDir: joinParts(parts.slice(0, parts.length - 1)),
      projectSubfolder: null,
      modsDir: joinParts(parts),
    };
  }

  return null;
}

/**
 * Resolves the exact Unreal Engine ~mods directory to display and target by default in
 * BuildTestView and TestBuildModal. Targets C:\Games\I Have No Change\IHaveNoChange\Content\Paks\~mods
 * when matching the I Have No Change project or when no custom game folder is set yet.
 */
export function isLegacyLocalizationFolderPath(p?: string): boolean {
  if (!p) return false;
  const trimmed = p.trim();
  if (!trimmed) return false;
  if (/(?:^|[\\/])(?:~mods|paks)(?:[\\/]|$)/i.test(trimmed)) return false;
  return /[\\/]content[\\/]localization(?:[\\/]|$)/i.test(trimmed);
}

export function resolveTargetUeModsDir(project?: GameProject | null, explicitOverride?: string): string {
  const override = explicitOverride?.trim();
  if (override) {
    return override;
  }

  if (project) {
    const patchPath = project.patchInstallPath?.trim();
    if (patchPath && !isLegacyLocalizationFolderPath(patchPath)) {
      if (isAbsoluteFsPath(patchPath)) {
        const inferred = inferUnrealRootFromModsPath(patchPath);
        return inferred ? inferred.modsDir : patchPath;
      }
      if (project.gameDir?.trim() && /~mods|paks/i.test(patchPath)) {
        const gameDirClean = project.gameDir.trim().replace(/[\\/]+$/, '');
        const sep = gameDirClean.includes('\\') && !gameDirClean.includes('/') ? '\\' : '/';
        const relClean = patchPath.replace(/^[\\/]+/, '').replace(/[\\/]+/g, sep);
        return `${gameDirClean}${sep}${relClean}`;
      }
    }

    const nameHint = `${project.name || ''} ${project.gameDir || ''}`.toLowerCase();
    if (nameHint.includes('i have no change') || nameHint.includes('ihavenochange')) {
      if (project.gameDir?.trim()) {
        const inferred = inferUnrealRootFromModsPath(project.gameDir);
        if (inferred) return inferred.modsDir;
        const clean = project.gameDir.trim().replace(/[\\/]+$/, '');
        const sep = clean.includes('\\') && !clean.includes('/') ? '\\' : '/';
        return `${clean}${sep}IHaveNoChange${sep}Content${sep}Paks${sep}~mods`;
      }
      return DEFAULT_UNREAL_MODS_DIR;
    }

    const cleanGameDir = project.gameDir?.trim();
    if (cleanGameDir && cleanGameDir.toLowerCase() !== 'imported files') {
      const inferred = inferUnrealRootFromModsPath(cleanGameDir);
      if (inferred) return inferred.modsDir;
      const clean = cleanGameDir.replace(/[\\/]+$/, '');
      const sep = clean.includes('\\') && !clean.includes('/') ? '\\' : '/';
      const rootPrefix = determineProjectRootPrefix(project);
      if (rootPrefix && rootPrefix.toLowerCase() !== 'game' && rootPrefix.toLowerCase() !== 'content') {
        return `${clean}${sep}${rootPrefix}${sep}Content${sep}Paks${sep}~mods`;
      }
      return `${clean}${sep}Content${sep}Paks${sep}~mods`;
    }

    // Named project without a gameDir/patchInstallPath must not fall back to another game's ~mods folder
    return '';
  }

  return DEFAULT_UNREAL_MODS_DIR;
}

export function computeFontCompatibility(font: GameFontAsset): GameFontCompatibilityStatus {
  if (font.isOfflineAtlas || font.storageKind === 'offline_atlas') {
    return 'unsupported';
  }
  if (font.status === 'unsupported' && font.extractionState === 'unsupported') {
    return 'unsupported';
  }
  if (font.storageKind === 'ufont_container' || font.format === 'ufont') {
    // Valid .ufont containers are directly replaceable with validated SFNT bytes
    // even if a preview binary wasn't extracted during a fast scan.
    if (font.extractionState === 'unsupported' || font.extractionState === 'failed') return 'manual_inspection';
    if (font.status === 'unsupported') return 'manual_inspection';
    return 'full';
  }
  if (font.status === 'unsupported' || font.extractionState === 'unsupported') {
    return 'unsupported';
  }
  if (font.format === 'ttf' || font.format === 'otf' || font.storageKind === 'standalone_sfnt') {
    return 'full';
  }
  if (font.format === 'composite' || font.storageKind === 'composite_font' || font.unrealClass === 'CompositeFont') {
    // Assignable when sub-faces exist or package path can be rebuilt/routed
    if ((font.compositeSubFaces?.length ?? 0) > 0 || font.internalPath.trim().length > 0) {
      return 'partial';
    }
    return 'manual_inspection';
  }
  if (font.format === 'uasset' || font.storageKind === 'embedded_fontface' || font.unrealClass === 'FontFace') {
    if (font.hasInlineSfnt || font.extractedPreviewPath || (font.companions?.length ?? 0) > 0) {
      return 'full';
    }
    return 'partial';
  }
  return font.compatibilityStatus ?? 'manual_inspection';
}

export function computeFontWorkflowStatus(
  font: GameFontAsset,
  replacementFontId?: string,
  options?: { isSaved?: boolean; rebuildValidated?: boolean },
): GameFontWorkflowStatus {
  if (font.isStale) return 'stale';
  if (font.lastBuildStatus === 'failed' && replacementFontId === font.replacementFontId) {
    return 'failed';
  }
  if (font.noReplacementNeeded && !replacementFontId) {
    return 'no_replacement_needed';
  }
  if (font.isOfflineAtlas || font.storageKind === 'offline_atlas') {
    return 'offline_atlas';
  }
  const compat = computeFontCompatibility(font);
  if (compat === 'unsupported') return 'unsupported_structure';
  if (compat === 'manual_inspection') return 'manual_inspection';

  if (replacementFontId) {
    if (options?.rebuildValidated || font.rebuildValidated || font.lastBuildStatus === 'validated') {
      return 'ready_for_build';
    }
    if (font.lastBuildStatus === 'skipped' && replacementFontId === font.replacementFontId) {
      return 'rebuild_required';
    }
    if (options?.isSaved) {
      return 'ready_for_build';
    }
    return 'replacement_assigned';
  }

  if (font.hasGeorgianGlyphs && font.georgianCoveragePct >= 95) {
    return 'georgian_supported';
  }

  if (font.format === 'composite' || font.storageKind === 'composite_font' || font.unrealClass === 'CompositeFont') {
    return 'composite_font';
  }

  if (!font.usedInGame && font.assetCategory === 'engine' && !font.referencedByAssets?.length) {
    return font.hasGeorgianGlyphs ? 'no_replacement_needed' : 'needs_georgian';
  }

  return 'needs_georgian';
}

export function isFontReplaceable(font: GameFontAsset): boolean {
  const compat = computeFontCompatibility(font);
  return compat === 'full' || compat === 'partial';
}

export interface FontStyleSignature {
  familyBase: string;
  weight: number;
  isItalic: boolean;
  isCondensed: boolean;
}

function inferWeightFromLabel(label: string): number {
  const lower = label.toLowerCase();
  if (/black|heavy/.test(lower)) return 900;
  if (/extrabold|ultrabold/.test(lower)) return 800;
  if (/semibold|demibold/.test(lower)) return 600;
  if (/bold/.test(lower)) return 700;
  if (/medium/.test(lower)) return 500;
  if (/extralight|ultralight/.test(lower)) return 200;
  if (/light/.test(lower)) return 300;
  if (/thin|hairline/.test(lower)) return 100;
  return 400;
}

function normalizeFontFamilyBase(raw: string): string {
  const cleaned = raw
    .replace(/\.(ttf|otf|ufont|uasset)$/i, '')
    .replace(/^ofont[_-]?ru[_-]?/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ');
  return cleaned
    .replace(
      /\b(?:extra|ultra|semi|demi)?\s*(?:black|heavy|bold|medium|regular|book|light|thin|hairline|italic|oblique|condensed|narrow|mono|sans|serif)\b/gi,
      ' ',
    )
    .replace(/\b(pt\s*sans|ptsans)\b/gi, 'ptsans')
    .replace(/\b(times\s*new\s*roman)\b/gi, 'times')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function inferUserFontStyleSignature(uf: UserFontItem): FontStyleSignature {
  const label = `${uf.name} ${uf.fileName} ${uf.inspection?.subfamilyName ?? ''}`;
  const rawWeight = uf.inspection?.metrics?.weightClass;
  const labelWeight = inferWeightFromLabel(label);
  const weight = rawWeight && rawWeight !== 400 ? rawWeight : labelWeight;
  const isItalic = Boolean(uf.inspection?.metrics?.isItalic) || /italic|oblique/i.test(label);
  const isCondensed = /condensed|narrow/i.test(label);
  const familyRaw = uf.inspection?.familyName && uf.inspection.familyName !== 'Unknown Family'
    ? uf.inspection.familyName
    : uf.name || uf.fileName;
  return {
    familyBase: normalizeFontFamilyBase(familyRaw),
    weight,
    isItalic,
    isCondensed,
  };
}

export function inferGameFontStyleSignature(gf: GameFontAsset): FontStyleSignature {
  const label = `${gf.assetName ?? ''} ${gf.name} ${gf.internalPath} ${gf.subfamilyName ?? ''}`;
  const weight = gf.fontWeight && gf.fontWeight !== 400
    ? gf.fontWeight
    : gf.isBold
      ? 700
      : inferWeightFromLabel(label);
  const isItalic = Boolean(gf.isItalic || gf.fontStyle === 'italic' || /italic|oblique/i.test(label));
  const isCondensed = /condensed|narrow/i.test(label);
  const familyRaw = gf.familyName && gf.familyName !== 'Unknown Family' ? gf.familyName : gf.assetName || gf.name;
  return {
    familyBase: normalizeFontFamilyBase(familyRaw),
    weight,
    isItalic,
    isCondensed,
  };
}

/**
 * Matches each compatible GameFontAsset to the closest weight/style variant inside the same
 * family from My Fonts (e.g. Regular -> Regular, Bold -> Bold, Italic -> Italic, Light -> Light)
 * instead of collapsing all styles onto a single font binary when variants are present.
 */
export function selectStyleMatchedUserFont(
  gameFont: GameFontAsset,
  primaryUserFontId: string,
  userFonts: UserFontItem[],
): UserFontItem | undefined {
  const primary = userFonts.find((u) => u.id === primaryUserFontId);
  if (!primary || userFonts.length <= 1) return primary;

  const primarySig = inferUserFontStyleSignature(primary);
  const requireGeorgian = Boolean(primary.inspection?.mkhedruliComplete);
  const candidates = userFonts.filter((u) => {
    if (u.id === primary.id) return true;
    if (requireGeorgian && !u.inspection?.mkhedruliComplete) return false;
    const sig = inferUserFontStyleSignature(u);
    if (!primarySig.familyBase || !sig.familyBase) return false;
    return sig.familyBase === primarySig.familyBase || sig.familyBase.includes(primarySig.familyBase) || primarySig.familyBase.includes(sig.familyBase);
  });

  if (candidates.length <= 1) return primary;

  const target = inferGameFontStyleSignature(gameFont);
  let best = primary;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    const sig = inferUserFontStyleSignature(cand);
    const weightPenalty = Math.abs(sig.weight - target.weight);
    const italicPenalty = sig.isItalic === target.isItalic ? 0 : 1200;
    const condensedPenalty = sig.isCondensed === target.isCondensed ? 0 : 150;
    const primaryTieBreaker = cand.id === primary.id ? 0 : 1;
    const score = italicPenalty + weightPenalty + condensedPenalty + primaryTieBreaker;
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

export function applyBulkFontIntegration(
  gameFonts: GameFontAsset[],
  replacementFontId: string,
  mode: IntegrationApplyMode,
  selectedGameFontId?: string,
  userFonts?: UserFontItem[],
): {
  updated: GameFontAsset[];
  appliedCount: number;
  skippedUnsupported: string[];
  skippedReasons: Array<{ fontId: string; fontName: string; reason: string }>;
  distinctReplacementIdsUsed: number;
  singleBinaryCollapseWarning: boolean;
} {
  const skippedUnsupported: string[] = [];
  const skippedReasons: Array<{ fontId: string; fontName: string; reason: string }> = [];
  const assignedReplacementIds = new Set<string>();
  const assignedStyleKeys = new Set<string>();
  let appliedCount = 0;

  const updated = gameFonts.map((font) => {
    const compat = computeFontCompatibility(font);
    const replaceable = compat === 'full' || compat === 'partial';
    const matchedReplacementId =
      userFonts && userFonts.length > 1
        ? selectStyleMatchedUserFont(font, replacementFontId, userFonts)?.id ?? replacementFontId
        : replacementFontId;

    if (mode === 'selected') {
      if (font.id !== selectedGameFontId) return font;
      if (!replaceable) {
        skippedUnsupported.push(font.name);
        skippedReasons.push({
          fontId: font.id,
          fontName: font.name,
          reason: font.isOfflineAtlas || font.storageKind === 'offline_atlas' ? 'offline_atlas' : compat,
        });
        return font;
      }
      appliedCount += 1;
      assignedReplacementIds.add(matchedReplacementId);
      const sig = inferGameFontStyleSignature(font);
      assignedStyleKeys.add(`${sig.weight}:${sig.isItalic ? 'i' : 'n'}:${sig.isCondensed ? 'c' : 'r'}`);
      return {
        ...font,
        replacementFontId: matchedReplacementId,
        noReplacementNeeded: false,
        status: 'assigned' as const,
        workflowStatus: 'replacement_assigned' as const,
        rebuildValidated: false,
        lastBuildStatus: 'none' as const,
        lastBuildError: undefined,
      };
    }

    if (font.isStale) {
      skippedReasons.push({ fontId: font.id, fontName: font.name, reason: 'stale' });
      return font;
    }

    if (font.noReplacementNeeded && mode !== 'force_all_compatible') {
      skippedReasons.push({ fontId: font.id, fontName: font.name, reason: 'no_replacement_needed' });
      return font;
    }

    if (!replaceable) {
      if (!font.hasGeorgianGlyphs) {
        skippedUnsupported.push(font.name);
      }
      skippedReasons.push({
        fontId: font.id,
        fontName: font.name,
        reason: font.isOfflineAtlas || font.storageKind === 'offline_atlas' ? 'offline_atlas' : compat,
      });
      return font;
    }

    if (mode === 'needs_georgian') {
      if (font.hasGeorgianGlyphs && font.georgianCoveragePct >= 95) {
        skippedReasons.push({ fontId: font.id, fontName: font.name, reason: 'already_georgian' });
        return font;
      }
      // Preserve existing custom user assignments!
      if (font.replacementFontId) {
        skippedReasons.push({ fontId: font.id, fontName: font.name, reason: 'already_assigned' });
        return font;
      }
    } else if (mode === 'all_compatible') {
      if (font.hasGeorgianGlyphs && font.georgianCoveragePct >= 95 && font.replacementFontId) {
        skippedReasons.push({ fontId: font.id, fontName: font.name, reason: 'already_assigned' });
        return font;
      }
      if (font.replacementFontId) {
        skippedReasons.push({ fontId: font.id, fontName: font.name, reason: 'already_assigned' });
        return font;
      }
    }

    appliedCount += 1;
    assignedReplacementIds.add(matchedReplacementId);
    const sig = inferGameFontStyleSignature(font);
    assignedStyleKeys.add(`${sig.weight}:${sig.isItalic ? 'i' : 'n'}:${sig.isCondensed ? 'c' : 'r'}`);
    return {
      ...font,
      replacementFontId: matchedReplacementId,
      noReplacementNeeded: false,
      status: 'assigned' as const,
      workflowStatus: 'replacement_assigned' as const,
      rebuildValidated: false,
      lastBuildStatus: 'none' as const,
      lastBuildError: undefined,
    };
  });

  const singleBinaryCollapseWarning =
    appliedCount >= 3 && assignedStyleKeys.size >= 2 && assignedReplacementIds.size === 1;

  return {
    updated,
    appliedCount,
    skippedUnsupported,
    skippedReasons,
    distinctReplacementIdsUsed: assignedReplacementIds.size,
    singleBinaryCollapseWarning,
  };
}

/**
 * Assigns a Georgian font (with automatic style/weight variant matching inside the same family)
 * to a targeted group of game fonts (e.g. all 5_UI fonts or all EngineFonts/Faces/*.ufont).
 * By default preserves existing custom user assignments and noReplacementNeeded flags.
 */
export function applyGroupFontIntegration(
  gameFonts: GameFontAsset[],
  groupFilter: ((font: GameFontAsset) => boolean) | string[],
  replacementFontId: string,
  userFonts: UserFontItem[],
  options?: { overrideExisting?: boolean },
): {
  updated: GameFontAsset[];
  appliedCount: number;
  preservedCustomCount: number;
  skippedUnsupported: string[];
  distinctReplacementIdsUsed: number;
  singleBinaryCollapseWarning: boolean;
} {
  const pathSet = Array.isArray(groupFilter)
    ? new Set(groupFilter.map((p) => p.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()))
    : null;
  const matches = (font: GameFontAsset) =>
    pathSet
      ? pathSet.has(font.internalPath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase())
      : (groupFilter as (f: GameFontAsset) => boolean)(font);

  const overrideExisting = Boolean(options?.overrideExisting);
  let appliedCount = 0;
  let preservedCustomCount = 0;
  const skippedUnsupported: string[] = [];
  const assignedReplacementIds = new Set<string>();
  const assignedStyleKeys = new Set<string>();

  const updated = gameFonts.map((font) => {
    if (font.isStale || !matches(font)) return font;
    if (!overrideExisting && (font.replacementFontId || font.noReplacementNeeded)) {
      preservedCustomCount += 1;
      return font;
    }
    const compat = computeFontCompatibility(font);
    if (compat !== 'full' && compat !== 'partial') {
      skippedUnsupported.push(font.name);
      return font;
    }
    const matchedReplacementId =
      userFonts.length > 1
        ? selectStyleMatchedUserFont(font, replacementFontId, userFonts)?.id ?? replacementFontId
        : replacementFontId;

    appliedCount += 1;
    assignedReplacementIds.add(matchedReplacementId);
    const sig = inferGameFontStyleSignature(font);
    assignedStyleKeys.add(`${sig.weight}:${sig.isItalic ? 'i' : 'n'}:${sig.isCondensed ? 'c' : 'r'}`);
    return {
      ...font,
      replacementFontId: matchedReplacementId,
      noReplacementNeeded: false,
      status: 'assigned' as const,
      workflowStatus: 'replacement_assigned' as const,
      rebuildValidated: false,
      lastBuildStatus: 'none' as const,
      lastBuildError: undefined,
    };
  });

  const singleBinaryCollapseWarning =
    appliedCount >= 3 && assignedStyleKeys.size >= 2 && assignedReplacementIds.size === 1;

  return {
    updated,
    appliedCount,
    preservedCustomCount,
    skippedUnsupported,
    distinctReplacementIdsUsed: assignedReplacementIds.size,
    singleBinaryCollapseWarning,
  };
}

export function computeFontCoveragePct(
  fonts: GameFontAsset[],
  userFonts: UserFontItem[] = [],
): number | null {
  if (fonts.length === 0) return null;
  const replaceable = fonts.filter((f) => computeFontCompatibility(f) !== 'unsupported');
  const pool = replaceable.length > 0 ? replaceable : fonts;

  let totalScore = 0;
  for (const font of pool) {
    if (font.replacementFontId) {
      const custom = userFonts.find((u) => u.id === font.replacementFontId);
      if (custom?.inspection?.valid) {
        totalScore += custom.inspection.overallGeorgianPct;
      } else {
        totalScore += 100;
      }
    } else if (font.hasGeorgianGlyphs) {
      totalScore += Math.min(100, Math.max(0, font.georgianCoveragePct));
    } else {
      totalScore += 0;
    }
  }

  return Math.round(totalScore / pool.length);
}

export function determineProjectRootPrefix(project?: GameProject | null, fonts?: GameFontAsset[]): string {
  const skipTop = new Set(['engine', 'content', 'localization', 'paks', 'game', 'plugins', 'binaries']);
  const explicitRoot = project?.detectedProjectRoot?.trim();
  if (explicitRoot && !skipTop.has(explicitRoot.toLowerCase())) {
    return explicitRoot;
  }

  const fromPatchPath = inferUnrealRootFromModsPath(project?.patchInstallPath)?.projectSubfolder;
  if (fromPatchPath && !skipTop.has(fromPatchPath.toLowerCase())) {
    return fromPatchPath;
  }

  if (project?.lastExtractionResources) {
    for (const r of project.lastExtractionResources) {
      if (r.isEngineResource) continue;
      const parts = (r.internalPath || '')
        .replace(/\\/g, '/')
        .replace(/^(?:\.\.\/)+/, '')
        .replace(/^\/+/, '')
        .split('/');
      if (parts.length > 2 && (parts[1].toLowerCase() === 'content' || parts[1].toLowerCase() === 'plugins')) {
        if (!skipTop.has(parts[0].toLowerCase())) {
          return parts[0];
        }
      }
    }
  }

  if (fonts) {
    for (const f of fonts) {
      const parts = (f.internalPath || '')
        .replace(/\\/g, '/')
        .replace(/^(?:\.\.\/)+/, '')
        .replace(/^\/+/, '')
        .split('/');
      if (parts.length > 1) {
        const p0 = parts[0].toLowerCase();
        if (p0 !== 'engine' && p0 !== 'content' && p0 !== 'localization' && p0 !== 'paks') {
          return parts[0];
        }
      }
    }
  }

  if (project?.name) {
    const safe = project.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    if (safe && safe.toLowerCase() !== 'game' && safe.toLowerCase() !== 'content') {
      return safe;
    }
  }
  return 'Game';
}

export interface DetectedLocalizationTarget {
  projectRoot: string;
  targetName: string;
  sourceCulture: string;
  fileName: string;
  isEngineResource: boolean;
  entries: TranslationEntry[];
}

export interface PartitionedBuildEntries {
  locresEntries: TranslationEntry[];
  uassetEntries: TranslationEntry[];
  subtitleFileEntries: TranslationEntry[];
  synthesizedFTextEntries: TranslationEntry[];
}

/**
 * Determines whether a Blueprint/Widget .uasset FText entry carries a real cooked UE
 * FTextLocalizationManager identity (Namespace + Key, not CultureInvariant/DataTable/StringTable)
 * suitable for synthesizing a companion Game.locres lookup table.
 */
export function isCookedFTextLocresEligible(entry: TranslationEntry): boolean {
  const clean = (entry.filePath || '').replace(/\\/g, '/').toLowerCase();
  if (
    entry.assetType === 'data_table' ||
    entry.assetType === 'string_table' ||
    entry.assetType === 'subtitle' ||
    entry.sourceKind === 'data_table' ||
    entry.sourceKind === 'string_table' ||
    entry.sourceKind === 'fstring' ||
    clean.endsWith('.srt') ||
    clean.endsWith('.vtt')
  ) {
    return false;
  }

  const historyLower = (entry.historyType || '').trim().toLowerCase();
  if (
    entry.cultureInvariant === true ||
    historyLower === 'none' ||
    historyLower === 'cultureinvariant'
  ) {
    return false;
  }

  const rawKey = (entry.sourceKey || '').trim();
  if (!rawKey) return false;

  const isExplicitFTextSignal =
    entry.sourceKind === 'ftext' ||
    /\.EX_TextConst\[\d+\]::/i.test(rawKey) ||
    /^BinaryFallback\./i.test(rawKey);
  if (!isExplicitFTextSignal) return false;

  const resolved = resolveFTextLocresIdentity({
    namespace: entry.namespace,
    key: rawKey,
    assetType: entry.assetType,
    sourceKind: entry.sourceKind,
  });
  if (!resolved.key || resolved.key.length < 4) return false;

  const hasBaseHistory = historyLower === 'base' || historyLower === 'binaryfallback_base';
  const hasRealUeKeyFormat =
    /^[0-9a-fA-F]{16,}$/.test(resolved.key) ||
    /^BinaryFallback\.[A-Za-z0-9_-]{6,}$/i.test(rawKey) ||
    /\.EX_TextConst\[\d+\]::[A-Za-z0-9_-]{6,}$/i.test(rawKey);

  return hasBaseHistory || hasRealUeKeyFormat;
}

/**
 * Splits entries by their true Unreal packaging destination so DataTable/StringTable/UAsset
 * rows (e.g. DT_AudioLines.uasset) and standalone .srt/.vtt subtitles are never silently dumped
 * into Game.locres where their keys do not exist.
 */
export function partitionEntriesByBuildTarget(entries: TranslationEntry[]): PartitionedBuildEntries {
  const locresEntries: TranslationEntry[] = [];
  const uassetEntries: TranslationEntry[] = [];
  const subtitleFileEntries: TranslationEntry[] = [];
  const synthesizedFTextEntries: TranslationEntry[] = [];

  for (const entry of entries) {
    const clean = (entry.filePath || '').replace(/\\/g, '/').toLowerCase();
    if (
      entry.assetType === 'data_table' ||
      entry.assetType === 'string_table' ||
      entry.assetType === 'uasset' ||
      clean.endsWith('.uasset') ||
      clean.endsWith('.uexp')
    ) {
      uassetEntries.push(entry);
      if (isCookedFTextLocresEligible(entry)) {
        synthesizedFTextEntries.push(entry);
      }
    } else if (
      entry.assetType === 'subtitle' ||
      clean.endsWith('.srt') ||
      clean.endsWith('.vtt')
    ) {
      subtitleFileEntries.push(entry);
    } else {
      locresEntries.push(entry);
    }
  }

  return { locresEntries, uassetEntries, subtitleFileEntries, synthesizedFTextEntries };
}

/**
 * Extracts real Unreal Engine localization target roots, target names, cultures, and filenames
 * directly from extracted .locres entry file paths so builds mirror the original game layout.
 */
export function detectLocalizationTargetsFromEntries(
  entries: TranslationEntry[],
  fallbackProjectRoot = 'Game',
  fallbackCulture = 'en',
): DetectedLocalizationTarget[] {
  const { locresEntries } = partitionEntriesByBuildTarget(entries);
  const groups = new Map<string, DetectedLocalizationTarget>();

  for (const entry of locresEntries) {
    const clean = (entry.filePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const lower = clean.toLowerCase();
    const isLocres = entry.assetType === 'locres' || lower.endsWith('.locres');
    const segments = clean.split('/').filter(Boolean);
    const contentIdx = segments.findIndex((s) => s.toLowerCase() === 'content');
    const locIdx = segments.findIndex((s) => s.toLowerCase() === 'localization');

    let projectRoot = fallbackProjectRoot;
    let targetName = 'Game';
    let sourceCulture = entry.sourceCulture || entry.sourceLang || fallbackCulture;
    let fileName = 'Game.locres';
    let isEngineResource = false;

    if (isLocres && segments.length >= 2) {
      if (contentIdx > 0) {
        const candidateRoot = segments[contentIdx - 1];
        if (candidateRoot.toLowerCase() === 'engine') {
          projectRoot = 'Engine';
          isEngineResource = true;
        } else if (
          candidateRoot &&
          candidateRoot.toLowerCase() !== 'paks' &&
          candidateRoot.toLowerCase() !== 'localization'
        ) {
          projectRoot = candidateRoot;
        }
      } else if (segments[0].toLowerCase() === 'engine') {
        projectRoot = 'Engine';
        isEngineResource = true;
      }

      const detected = detectLocalizationCulture(clean);
      if (detected.isEngineBuiltIn) {
        isEngineResource = true;
        projectRoot = 'Engine';
      }
      if (detected.localizationTarget) {
        targetName = detected.localizationTarget;
      } else if (locIdx >= 0 && segments.length > locIdx + 2) {
        targetName = segments[locIdx + 1];
      }
      if (detected.culture && detected.culture !== 'unknown') {
        sourceCulture = detected.culture;
      }
      const last = segments[segments.length - 1];
      if (last && last.toLowerCase().endsWith('.locres')) {
        fileName = last;
      } else if (targetName) {
        fileName = `${targetName}.locres`;
      }
    }

    if (!sourceCulture || sourceCulture === 'unknown') {
      sourceCulture = fallbackCulture;
    }

    const groupKey = `${projectRoot}|${targetName}|${fileName}`;
    const existing = groups.get(groupKey);
    if (existing) {
      existing.entries.push(entry);
      // Prefer English or explicit source culture when mixed entries hit same target
      if (existing.sourceCulture === 'unknown' && sourceCulture !== 'unknown') {
        existing.sourceCulture = sourceCulture;
      }
    } else {
      groups.set(groupKey, {
        projectRoot,
        targetName,
        sourceCulture,
        fileName,
        isEngineResource,
        entries: [entry],
      });
    }
  }

  if (groups.size === 0 && locresEntries.length > 0) {
    return [
      {
        projectRoot: fallbackProjectRoot,
        targetName: 'Game',
        sourceCulture: fallbackCulture,
        fileName: 'Game.locres',
        isEngineResource: false,
        entries: locresEntries,
      },
    ];
  }

  return Array.from(groups.values());
}

/**
 * Parses a comma/semicolon/whitespace-separated culture list (e.g. "en, ru") into clean unique tokens.
 */
export function parseCultureList(raw: string | undefined, fallback = 'en'): string[] {
  const cleaned = (raw || '')
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter((s) => /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/.test(s));
  const unique = Array.from(new Set(cleaned));
  return unique.length > 0 ? unique : [fallback];
}

/**
 * Discovers all distinct source cultures present across extracted localization entries
 * (excluding the target language), ordered with English first.
 */
export function detectAllSourceCultures(
  entries: TranslationEntry[],
  targetLang = 'ka',
  fallback = 'en',
): string[] {
  const seen = new Map<string, string>();
  const targetBase = targetLang.trim().toLowerCase().split('-')[0];
  for (const e of entries) {
    const candidates = [e.sourceCulture, e.sourceLang];
    for (const c of candidates) {
      const raw = (c || '').trim();
      if (!raw || raw.toLowerCase() === 'unknown') continue;
      const base = raw.toLowerCase().split('-')[0];
      if (base === targetBase) continue;
      if (!seen.has(raw.toLowerCase())) seen.set(raw.toLowerCase(), raw);
    }
    const cleanPath = (e.filePath || '').replace(/\\/g, '/');
    if (cleanPath.toLowerCase().endsWith('.locres')) {
      const det = detectLocalizationCulture(cleanPath);
      if (det.culture && det.culture !== 'unknown') {
        const base = det.culture.toLowerCase().split('-')[0];
        if (base !== targetBase && !seen.has(det.culture.toLowerCase())) {
          seen.set(det.culture.toLowerCase(), det.culture);
        }
      }
    }
  }
  if (seen.size === 0) return [fallback];
  return Array.from(seen.values()).sort((a, b) => {
    const aEn = a.toLowerCase() === 'en' || a.toLowerCase().startsWith('en-');
    const bEn = b.toLowerCase() === 'en' || b.toLowerCase().startsWith('en-');
    if (aEn && !bEn) return -1;
    if (!aEn && bEn) return 1;
    return a.localeCompare(b);
  });
}

/**
 * Picks the best source culture to override (prefers 'en' / extracted source culture, never targetLang).
 */
export function resolveActiveSourceCulture(
  entries: TranslationEntry[],
  targetLang = 'ka',
  fallback = 'en',
): string {
  const all = detectAllSourceCultures(entries, targetLang, fallback);
  return all[0] || fallback;
}

export function previewLocalizationOutputPaths(params: {
  projectRoot: string;
  targetName: string;
  fileName: string;
  targetCulture: string;
  strategy: CultureActivationStrategy;
  overrideCultures: string[];
}): string[] {
  const root = params.projectRoot || 'Game';
  const target = params.targetName || 'Game';
  const file = params.fileName || `${target}.locres`;
  const targetCult = (params.targetCulture || 'ka').trim() || 'ka';
  const cleanOverrides = params.overrideCultures.length > 0 ? params.overrideCultures : ['en'];

  const cultures: string[] = [];
  const add = (c: string) => {
    const clean = c.trim();
    if (clean && !cultures.some((x) => x.toLowerCase() === clean.toLowerCase())) cultures.push(clean);
  };

  if (params.strategy === 'new_culture') {
    add(targetCult);
  } else if (params.strategy === 'override_existing') {
    add(cleanOverrides[0]);
  } else if (params.strategy === 'selected_cultures' || params.strategy === 'override_all') {
    for (const c of cleanOverrides) add(c);
  } else {
    // 'both': native Georgian + compatibility override slots
    for (const c of cleanOverrides) add(c);
    add(targetCult);
  }

  return cultures.map((c) => `${root}/Content/Localization/${target}/${c}/${file}`);
}

/**
 * Builds structured, provenance-verified per-target localization output previews separating
 * existing source paths, pre-existing translated paths, newly created vs replaced output paths,
 * virtual PAK paths (`../../../...`), and physical loose paths.
 */
export function buildLocalizationOutputPreview(params: {
  entries: TranslationEntry[];
  project?: GameProject | null;
  fonts?: GameFontAsset[];
  targetCulture: string;
  strategy: CultureActivationStrategy;
  overrideCultures: string[];
  locmetaRecords?: LocmetaInspectionRecord[];
  resourceReports?: ExtractionResourceReport[];
  modsPakDir?: string;
}): LocalizationOutputPathPreviewItem[] {
  const targetCulture = (params.targetCulture || params.project?.targetLanguage || 'ka').trim() || 'ka';
  const targetCultureLower = targetCulture.toLowerCase();
  const fallbackRoot = determineProjectRootPrefix(params.project, params.fonts);
  const overrideList = params.overrideCultures.length > 0 ? params.overrideCultures : ['en'];
  const fallbackCulture = overrideList[0] || 'en';

  const locmetaPool =
    params.locmetaRecords ?? params.project?.adaptivePlan?.locmetaAssociations ?? [];
  const reportPool =
    params.resourceReports ?? params.project?.lastExtractionResources ?? [];

  const partitionedPreview = partitionEntriesByBuildTarget(params.entries);
  const hasSynthesizedFText = partitionedPreview.synthesizedFTextEntries.length > 0;
  const detectedTargets = detectLocalizationTargetsFromEntries(
    params.entries,
    fallbackRoot,
    fallbackCulture,
  );
  const nonEngineTargets = detectedTargets.filter((t) => !t.isEngineResource && t.projectRoot !== 'Engine');
  let activeTargets = nonEngineTargets.length > 0 ? nonEngineTargets : detectedTargets;

  if (activeTargets.length === 0) {
    const primaryMeta =
      locmetaPool.find((m) => m.ownership === 'game' || m.ownership === 'third_party_plugin' || m.ownership === 'plugin') ??
      locmetaPool[0];
    const syntheticTargetName = primaryMeta?.targetName || 'Game';
    const syntheticCulture = primaryMeta?.nativeCulture || fallbackCulture;
    activeTargets = [
      {
        projectRoot: fallbackRoot || 'Game',
        targetName: syntheticTargetName,
        sourceCulture: syntheticCulture,
        fileName: `${syntheticTargetName}.locres`,
        isEngineResource: false,
        entries: [],
      },
    ];
  }

  const resolvedModsDir = params.modsPakDir?.trim() || resolveTargetUeModsDir(params.project);
  const rawGameDir = params.project?.gameDir?.trim() || '';
  const hasPhysicalGameDir =
    rawGameDir.length > 0 &&
    rawGameDir.toLowerCase() !== 'imported files' &&
    isAbsoluteFsPath(rawGameDir);
  const gameDirClean = rawGameDir.replace(/[\\/]+$/, '');
  const osSep = gameDirClean.includes('\\') && !gameDirClean.includes('/') ? '\\' : '/';

  const normPath = (p: string) => p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^(\.\.\/)+/, '');

  return activeTargets.map((target) => {
    const root = target.projectRoot === 'Engine' ? 'Engine' : target.projectRoot || fallbackRoot || 'Game';
    const targetName = target.targetName || 'Game';
    const fileName = target.fileName || `${targetName}.locres`;
    const isEngine = target.isEngineResource || root.toLowerCase() === 'engine';

    const matchedMeta = locmetaPool.find((m) => {
      const mNorm = normPath(m.internalPath).toLowerCase();
      const targetMatch = m.targetName.toLowerCase() === targetName.toLowerCase();
      if (!targetMatch) return false;
      if (isEngine) return m.ownership === 'engine' || m.ownership === 'engine_plugin';
      if (root && mNorm.startsWith(`${root.toLowerCase()}/`)) return true;
      return m.ownership !== 'engine' && m.ownership !== 'engine_plugin';
    });

    const ownership: LocalizationTargetOwnership = isEngine
      ? matchedMeta?.ownership || 'engine'
      : matchedMeta?.ownership || 'game';

    const targetLocToken = `/content/localization/${targetName.toLowerCase()}/`;
    const matchingReports = reportPool.filter((r) => {
      const np = normPath(r.internalPath).toLowerCase();
      return np.endsWith('.locres') && (np.includes(targetLocToken) || np.endsWith(`/${fileName.toLowerCase()}`));
    });

    const existingSourceSet = new Map<string, string>();
    const existingTranslatedSet = new Map<string, string>();

    const recordExistingPath = (rawPath: string, opts?: { isMod?: boolean; cultureHint?: string }) => {
      const clean = normPath(rawPath);
      if (!clean || !clean.toLowerCase().endsWith('.locres')) return;
      const key = clean.toLowerCase();
      const det = detectLocalizationCulture(clean);
      const cult = (opts?.cultureHint || det.culture || '').trim().toLowerCase();
      const isTranslated =
        Boolean(opts?.isMod) ||
        (cult !== '' && cult !== 'unknown' && cult === targetCultureLower);
      if (isTranslated) {
        if (!existingTranslatedSet.has(key)) existingTranslatedSet.set(key, clean);
      } else {
        if (!existingSourceSet.has(key)) existingSourceSet.set(key, clean);
      }
    };

    for (const e of target.entries) {
      if ((e.filePath || '').toLowerCase().endsWith('.locres')) {
        recordExistingPath(e.filePath, {
          isMod: Boolean(e.isModResource),
          cultureHint: e.sourceCulture || e.sourceLang,
        });
      }
    }
    for (const rep of matchingReports) {
      recordExistingPath(rep.internalPath, {
        isMod: Boolean(rep.isModResource) || /[/\\]~mods[/\\]/i.test(rep.archivePath || ''),
        cultureHint: rep.detectedLanguage,
      });
    }
    for (const assoc of matchedMeta?.associatedLocresPaths ?? []) {
      recordExistingPath(assoc);
    }

    const existingSourcePaths = Array.from(existingSourceSet.values());
    const existingTranslatedPaths = Array.from(existingTranslatedSet.values());

    const desiredLocresPaths = previewLocalizationOutputPaths({
      projectRoot: root,
      targetName,
      fileName,
      targetCulture,
      strategy: params.strategy,
      overrideCultures: overrideList,
    });

    const desiredOutputPaths = [...desiredLocresPaths];
    if (
      !isEngine &&
      ((matchedMeta && (params.strategy === 'new_culture' || params.strategy === 'both')) ||
        (hasSynthesizedFText && nonEngineTargets.length === 0))
    ) {
      const metaRel = `${root}/Content/Localization/${targetName}/${targetName}.locmeta`;
      if (!desiredOutputPaths.some((p) => p.toLowerCase() === metaRel.toLowerCase())) {
        desiredOutputPaths.push(metaRel);
      }
    }

    const existingAllLower = new Set<string>([
      ...existingSourcePaths.map((p) => p.toLowerCase()),
      ...existingTranslatedPaths.map((p) => p.toLowerCase()),
      ...(matchedMeta ? [normPath(matchedMeta.internalPath).toLowerCase()] : []),
    ]);

    const replacedOutputPaths: string[] = [];
    const newOutputPaths: string[] = [];
    for (const outPath of desiredOutputPaths) {
      if (existingAllLower.has(normPath(outPath).toLowerCase())) {
        replacedOutputPaths.push(outPath);
      } else {
        newOutputPaths.push(outPath);
      }
    }

    const pakVirtualPaths = desiredOutputPaths.map((p) => `../../../${normPath(p)}`);
    const physicalLoosePaths = hasPhysicalGameDir
      ? desiredOutputPaths.map((p) => `${gameDirClean}${osSep}${normPath(p).replace(/\//g, osSep)}`)
      : [];

    let confidence: LocalizationOutputPathPreviewItem['confidence'];
    let confidenceDetail: string;
    if (matchedMeta && matchedMeta.status === 'parsed') {
      confidence = 'verified_locmeta';
      confidenceDetail = `Verified from ${normPath(matchedMeta.internalPath)} (v${matchedMeta.version}, native=${matchedMeta.nativeCulture || target.sourceCulture})`;
    } else if (existingSourcePaths.length > 0 || existingTranslatedPaths.length > 0) {
      confidence = 'verified_source_locres';
      confidenceDetail = `Verified from discovered ${existingSourcePaths[0] || existingTranslatedPaths[0]}`;
    } else {
      confidence = 'inferred_from_project_root';
      confidenceDetail = `Inferred from project root "${root}" (target "${targetName}", no base .locmeta/.locres present)`;
    }

    return {
      targetName,
      projectRoot: root,
      sourceCulture: target.sourceCulture || matchedMeta?.nativeCulture || fallbackCulture,
      ownership,
      existingSourcePaths,
      existingTranslatedPaths,
      newOutputPaths,
      replacedOutputPaths,
      pakVirtualPaths,
      physicalLoosePaths,
      modsPakDir: resolvedModsDir || undefined,
      confidence,
      confidenceDetail,
    };
  });
}

export function diagnoseLocalizationActivation(params: {
  project?: GameProject | null;
  targetCulture: string;
  locresBytesWritten: number;
  locresEntriesWritten: number;
  georgianEntriesCount: number;
  pakMountPoint?: string;
  pakPath?: string;
  pakVersion?: string;
  fonts?: GameFontAsset[];
  projectRootPrefix?: string;
  localizationTargetName?: string;
  stagedLocresPaths?: string[];
  detectedCultures?: string[];
  hasLocmeta?: boolean;
  roundTripValidated?: boolean;
  roundTripError?: string;
  pakVerification?: LocalizationActivationReport['pakVerification'];
  inGameVerified?: boolean;
  runtimeLogHints?: string[];
  cultureActivationStrategy?: CultureActivationStrategy;
  overrideCulture?: string;
  extraIniHints?: string[];
}): LocalizationActivationReport {
  const targetCulture = (params.targetCulture || 'ka').trim() || 'ka';
  const strategy: CultureActivationStrategy = params.cultureActivationStrategy || 'override_all';
  const overrideCults = parseCultureList(params.overrideCulture, 'en');
  const overrideCult = overrideCults[0];
  const overrideDisplay =
    strategy === 'override_all' || strategy === 'selected_cultures' || strategy === 'both'
      ? overrideCults.join(', ')
      : overrideCult;
  const targetName = (params.localizationTargetName || 'Game').trim() || 'Game';
  const activeCultureForPath =
    strategy === 'new_culture' ? targetCulture : overrideCult;
  const projectRoot = params.projectRootPrefix || determineProjectRootPrefix(params.project, params.fonts);
  const stagedLocresPaths =
    params.stagedLocresPaths && params.stagedLocresPaths.length > 0
      ? params.stagedLocresPaths
      : previewLocalizationOutputPaths({
          projectRoot,
          targetName,
          fileName: `${targetName}.locres`,
          targetCulture,
          strategy,
          overrideCultures: overrideCults,
        });
  const expectedLocresPath = stagedLocresPaths[0];
  const pakMountPoint = params.pakVerification?.mountPoint || params.pakMountPoint || '../../../';
  const pakName = (params.pakPath || '').split(/[\\/]/).pop() || '';
  const pakPatchPrioritySuffix = pakName ? /_p\.pak$/i.test(pakName) : true;

  const issuesKa: string[] = [];
  const issuesEn: string[] = [];
  const iniConfigHints = Array.from(
    new Set(
      [
        `[Internationalization]\n+LocalizationPaths=../../../${projectRoot}/Content/Localization/${targetName}`,
        ...(params.extraIniHints ?? []).map((h) => h.trim()).filter(Boolean),
      ],
    ),
  );

  const culturePathValid =
    stagedLocresPaths.length > 0 &&
    stagedLocresPaths.every(
      (p) =>
        p.toLowerCase().endsWith('.locres') &&
        (p.startsWith(`${projectRoot}/Content/`) || p.startsWith('Engine/Content/')),
    );

  if (params.locresBytesWritten <= 0 || params.locresEntriesWritten <= 0) {
    issuesKa.push('Game.locres ფაილი ცარიელია ან სტრიქონები ვერ ჩაიწერა.');
    issuesEn.push('Generated Game.locres is empty or contains 0 localized entries.');
  }
  if (params.georgianEntriesCount <= 0) {
    issuesKa.push('პაჩში ნათარგმნი ქართული სტრიქონები არ არის ჩართული — თამაში ორიგინალ ენას აჩვენებს.');
    issuesEn.push('No Georgian translations were included in this build — the game will still display original text.');
  }
  if (strategy === 'new_culture') {
    issuesKa.push(`გამოყენებულია მხოლოდ ნატიური კულტურა (${targetCulture}) — თუ თამაში ${overrideCult}-ს ტვირთავს, ქართული ტექსტი არ გამოჩნდება. რეკომენდებულია "ყველა კულტურის ჩანაცვლება (${overrideDisplay})" ან "ორივე".`);
    issuesEn.push(`Using native culture (${targetCulture}) only — if the game requests "${overrideCult}", Georgian text will not appear. Prefer "Override all game cultures (${overrideDisplay})" or "Both".`);
  }
  if (params.hasLocmeta === false) {
    issuesKa.push('ორიგინალი .locmeta ფაილი ვერ მოიძებნა — დარწმუნდით, რომ ლოკალიზაციის სამიზნე სწორია.');
    issuesEn.push('No original .locmeta metadata file detected — verify localization target name matches the game.');
    if (strategy === 'override_all' && stagedLocresPaths.length === 1) {
      issuesKa.push(
        `მხოლოდ 1 კულტურა (${activeCultureForPath}) იქნა ჩასმული — თუ თამაში სხვა ენების საქაღალდეებსაც შეიცავს (მაგ. ru), გადაასკანირეთ არქივი ან მიუთითეთ ისინი override cultures-ში.`,
      );
      issuesEn.push(
        `Only 1 culture (${activeCultureForPath}) was staged without .locmeta — if the game ships sibling cultures (e.g., ru), re-scan archives or add them to override cultures.`,
      );
    }
  }
  if (params.roundTripValidated === false) {
    issuesKa.push(`.locres ხელახალი გახსნის ვალიდაცია ჩავარდა: ${params.roundTripError || 'გასაღებები არ ემთხვევა'}.`);
    issuesEn.push(`.locres round-trip validation failed: ${params.roundTripError || 'keys mismatch'}.`);
  }
  if (!pakPatchPrioritySuffix) {
    issuesKa.push('PAK ფაილს არ აქვს _P.pak სუფიქსი — Unreal Engine-მა შეიძლება ბაზის არქივი უპირატესად ჩატვირთოს.');
    issuesEn.push('PAK filename lacks _P.pak override suffix — Unreal Engine may prefer base game localization.');
  }
  if (!pakMountPoint.startsWith('../../../')) {
    issuesKa.push(`PAK mount point (${pakMountPoint}) არ ემთხვევა სტანდარტულ Unreal ../../../ root-ს.`);
    issuesEn.push(`PAK mount point (${pakMountPoint}) differs from standard Unreal ../../../ root.`);
  }
  if (params.pakVerification && !params.pakVerification.reopened && params.pakVerification.error) {
    issuesKa.push(`PAK ინდექსის ხელახალი გადამოწმება ვერ მოხერხდა: ${params.pakVerification.error}`);
    issuesEn.push(`PAK index verification could not reopen archive: ${params.pakVerification.error}`);
  }
  if (params.pakVerification?.duplicatePaths?.length) {
    issuesKa.push(`PAK-ში აღმოჩნდა დუბლირებული მისამართები (${params.pakVerification.duplicatePaths.length}).`);
    issuesEn.push(`PAK contains duplicate internal paths (${params.pakVerification.duplicatePaths.length}).`);
  }
  if (params.pakVerification?.unexpectedRoots?.length) {
    issuesKa.push(`PAK-ში აღმოჩნდა არასტანდარტული საწყისი საქაღალდეები: ${params.pakVerification.unexpectedRoots.join(', ')}.`);
    issuesEn.push(`PAK contains unexpected root folders: ${params.pakVerification.unexpectedRoots.join(', ')}.`);
  }
  if (params.pakVerification?.missingExpectedPaths?.length) {
    issuesKa.push(`PAK-ში აკლია მოსალოდნელი ფაილები: ${params.pakVerification.missingExpectedPaths.slice(0, 3).join(', ')}.`);
    issuesEn.push(`PAK is missing expected files: ${params.pakVerification.missingExpectedPaths.slice(0, 3).join(', ')}.`);
  }
  if (params.pakVerification?.semanticValidationErrors?.length) {
    for (const err of params.pakVerification.semanticValidationErrors.slice(0, 4)) {
      issuesKa.push(`PAK შიგთავსის სემანტიკური შემოწმება ჩავარდა: ${err}`);
      issuesEn.push(`PAK semantic verification failed: ${err}`);
    }
  }

  const detectedCultures = params.detectedCultures ?? overrideCults;
  const uncoveredDetected =
    strategy !== 'new_culture'
      ? detectedCultures.filter(
          (dc) => !stagedLocresPaths.some((p) => p.toLowerCase().includes(`/${dc.toLowerCase()}/`)),
        )
      : [];

  const semanticPakPass =
    !params.pakVerification?.semanticValidationErrors?.length &&
    params.pakVerification?.locresSemanticVerified !== false;
  const pakBuiltPass =
    Boolean(params.pakVerification ? params.pakVerification.reopened : params.locresBytesWritten > 0) &&
    semanticPakPass;
  const locresPresentPass = params.locresBytesWritten > 0 && params.locresEntriesWritten > 0;
  const virtualPathsPass =
    culturePathValid &&
    !(params.pakVerification?.unexpectedRoots?.length) &&
    !(params.pakVerification?.duplicatePaths?.length);
  const mountPriorityPass = pakPatchPrioritySuffix && pakMountPoint.startsWith('../../../');
  const targetMatchPass = Boolean(targetName) && params.hasLocmeta !== false;
  const cultureMatchStatus: 'pass' | 'warning' =
    strategy === 'new_culture' || uncoveredDetected.length > 0 ? 'warning' : 'pass';
  const roundTripStatus: 'pass' | 'fail' | 'pending' =
    params.roundTripValidated === true ? 'pass' : params.roundTripValidated === false ? 'fail' : 'pending';
  const pakSemanticSuffixEn =
    params.pakVerification?.locresSemanticVerified === true
      ? ` · .locres verified (${params.pakVerification.locresParsedEntriesCount ?? 0} entries)`
      : params.pakVerification?.locresSemanticVerified === false
        ? ' · .locres semantic check failed'
        : '';
  const pakSemanticSuffixKa =
    params.pakVerification?.locresSemanticVerified === true
      ? ` · .locres დადასტურებულია (${params.pakVerification.locresParsedEntriesCount ?? 0} ჩანაწერი)`
      : params.pakVerification?.locresSemanticVerified === false
        ? ' · .locres შემოწმება ჩავარდა'
        : '';

  const verificationChecks: NonNullable<LocalizationActivationReport['verificationChecks']> = [
    {
      id: 'pak_built',
      labelKa: 'PAK პაკეტი შეიქმნა და გადაიმოწმა',
      labelEn: 'PAK generated & reopened',
      status: params.pakVerification
        ? params.pakVerification.reopened && semanticPakPass
          ? 'pass'
          : 'fail'
        : locresPresentPass
          ? 'pass'
          : 'fail',
      detailKa: params.pakVerification
        ? `${params.pakVerification.entryCount} ჩანაწერი არქივში${pakSemanticSuffixKa}`
        : 'ლოკალური .locres ვალიდაცია',
      detailEn: params.pakVerification
        ? `${params.pakVerification.entryCount} entry(ies) in archive${pakSemanticSuffixEn}`
        : 'Archive reopen runs on .pak build',
    },
    {
      id: 'locres_present',
      labelKa: 'თარგმნილი .locres ჩართულია',
      labelEn: 'Translated .locres present',
      status: locresPresentPass && params.georgianEntriesCount > 0 ? 'pass' : locresPresentPass ? 'warning' : 'fail',
      detailKa: `${params.georgianEntriesCount}/${params.locresEntriesWritten} ქართული სტრიქონი`,
      detailEn: `${params.georgianEntriesCount}/${params.locresEntriesWritten} Georgian entries`,
    },
    {
      id: 'virtual_paths_match',
      labelKa: 'ვირტუალური მისამართები ემთხვევა ორიგინალს',
      labelEn: 'Virtual paths match game layout',
      status: virtualPathsPass ? 'pass' : 'fail',
      detailKa: stagedLocresPaths.join(', '),
      detailEn: stagedLocresPaths.join(', '),
    },
    {
      id: 'mount_priority_ok',
      labelKa: 'Mount point (../../../) და _P პრიორიტეტი',
      labelEn: 'Mount point & _P priority',
      status: mountPriorityPass ? 'pass' : 'warning',
      detailKa: `${pakMountPoint} · ${pakPatchPrioritySuffix ? '_P.pak' : 'missing _P'}`,
      detailEn: `${pakMountPoint} · ${pakPatchPrioritySuffix ? '_P.pak' : 'missing _P'}`,
    },
    {
      id: 'target_match',
      labelKa: `ლოკალიზაციის სამიზნე (${targetName})`,
      labelEn: `Localization target (${targetName})`,
      status: targetMatchPass ? 'pass' : 'warning',
      detailKa: params.hasLocmeta === false ? '.locmeta ვერ მოიძებნა' : targetName,
      detailEn: params.hasLocmeta === false ? '.locmeta not found' : targetName,
    },
    {
      id: 'culture_match',
      labelKa: 'მოთხოვნილი კულტურების დაფარვა',
      labelEn: 'Requested culture coverage',
      status: cultureMatchStatus,
      detailKa:
        uncoveredDetected.length > 0
          ? `დაუფარავი: ${uncoveredDetected.join(', ')}`
          : strategy === 'new_culture'
            ? `მხოლოდ ${targetCulture}`
            : stagedLocresPaths.map((p) => p.split('/').slice(-2, -1)[0]).join(', '),
      detailEn:
        uncoveredDetected.length > 0
          ? `Uncovered: ${uncoveredDetected.join(', ')}`
          : strategy === 'new_culture'
            ? `Only ${targetCulture} (game may load ${overrideCult})`
            : stagedLocresPaths.map((p) => p.split('/').slice(-2, -1)[0]).join(', '),
    },
    {
      id: 'locres_keys_roundtrip',
      labelKa: '.locres ხელახალი გახსნა და გასაღებები',
      labelEn: '.locres reopen & key integrity',
      status: roundTripStatus,
      detailKa:
        params.roundTripError ||
        (params.roundTripValidated === true
          ? 'გასაღებები დადასტურებულია'
          : params.locresEntriesWritten === 0
            ? '.locres არ შეიქმნა (UAsset-ზე დაფუძნებული ბილდი)'
            : 'გადამოწმება მოლოდინშია'),
      detailEn:
        params.roundTripError ||
        (params.roundTripValidated === true
          ? 'Keys verified'
          : params.locresEntriesWritten === 0
            ? 'Not applicable (no .locres staged)'
            : 'Verification pending'),
    },
    {
      id: 'runtime_verified',
      labelKa: 'თამაშში რეალური შემოწმება',
      labelEn: 'In-game runtime verification',
      status: params.inGameVerified ? 'pass' : 'pending',
      detailKa: params.inGameVerified ? 'დადასტურებულია მომხმარებლის მიერ' : 'ჯერ არ შემოწმებულა თამაშში',
      detailEn: params.inGameVerified ? 'Confirmed in game' : 'Not verified in-game yet',
    },
  ];

  let status: LocalizationActivationReport['status'] = 'validated';
  if (
    params.locresBytesWritten <= 0 ||
    params.locresEntriesWritten <= 0 ||
    params.roundTripValidated === false ||
    (params.pakVerification && !params.pakVerification.reopened) ||
    !pakBuiltPass
  ) {
    status = 'failed';
  } else if (params.georgianEntriesCount <= 0) {
    status = 'not_loaded';
  } else if (issuesKa.length > 0) {
    status = 'warning';
  }

  return {
    status,
    targetCulture,
    expectedLocresPath,
    stagedLocresPaths,
    localizationTargetName: targetName,
    detectedCultures,
    hasLocmeta: params.hasLocmeta,
    pakMountPoint,
    pakPatchPrioritySuffix,
    pakVersion: params.pakVerification?.pakVersion || params.pakVersion,
    locresBytesWritten: params.locresBytesWritten,
    locresEntriesWritten: params.locresEntriesWritten,
    georgianEntriesCount: params.georgianEntriesCount,
    culturePathValid,
    projectRootPrefix: projectRoot,
    cultureActivationStrategy: strategy,
    overrideCulture: strategy !== 'new_culture' ? overrideDisplay : undefined,
    roundTripValidated: params.roundTripValidated,
    roundTripError: params.roundTripError,
    pakVerification: params.pakVerification,
    verificationChecks,
    inGameVerified: Boolean(params.inGameVerified),
    runtimeLogHints: params.runtimeLogHints,
    iniConfigHints,
    issuesKa,
    issuesEn,
  };
}

export function diagnoseFontRendering(params: {
  fonts: GameFontAsset[];
  replacements?: FontBuildManifestEntry[];
  userFonts?: UserFontItem[];
  pakVerification?: PakIndexVerificationReport;
  inGameVerified?: boolean;
  dryRun?: boolean;
}): FontRenderingReport {
  const rawFonts = params.fonts ?? [];
  const validatedRepByFontId = new Map<string, FontBuildManifestEntry>();
  for (const r of params.replacements ?? []) {
    if (r.validated && r.replacementFontId) {
      validatedRepByFontId.set(r.gameFontId, r);
    }
  }
  const fonts =
    validatedRepByFontId.size > 0
      ? rawFonts.map((f) => {
          if (f.replacementFontId) return f;
          const rep = validatedRepByFontId.get(f.id);
          return rep ? { ...f, replacementFontId: rep.replacementFontId } : f;
        })
      : rawFonts;
  const totalGameFonts = fonts.length;
  const unsupportedCount = fonts.filter((f) => computeFontCompatibility(f) === 'unsupported').length;
  const offlineAtlasCount = fonts.filter((f) => f.isOfflineAtlas || f.storageKind === 'offline_atlas').length;
  const replaceableMissing = fonts.filter(
    (f) => !f.hasGeorgianGlyphs && computeFontCompatibility(f) !== 'unsupported',
  );
  const needsReplacementCount = replaceableMissing.length;
  const replacedFonts = fonts.filter((f) => Boolean(f.replacementFontId));
  const replacedCount = replacedFonts.length;
  const replacedFontNames = replacedFonts.map((f) => f.name);
  const unreplacedFonts = replaceableMissing.filter((f) => !f.replacementFontId);
  const unreplacedFontNames = unreplacedFonts.map((f) => f.name);
  const uncoveredScreens = Array.from(
    new Set(
      unreplacedFonts.flatMap((f) =>
        (f.referencedCategories ?? []).filter((c) => c !== 'unknown'),
      ),
    ),
  );
  const validatedRebuiltCount = (params.replacements ?? []).filter((r) => r.validated).length;
  const integratedCount = params.replacements
    ? validatedRebuiltCount
    : fonts.filter((f) => Boolean(f.replacementFontId && f.rebuildValidated)).length;
  const remainingOriginalCount = unreplacedFonts.length + unsupportedCount;
  const fontCoveragePct = computeFontCoveragePct(fonts, params.userFonts);

  const userFontById = new Map((params.userFonts ?? []).map((u) => [u.id, u]));
  const usedUserFonts = Array.from(
    new Set(
      replacedFonts
        .map((f) => (f.replacementFontId ? userFontById.get(f.replacementFontId) : undefined))
        .filter((u): u is UserFontItem => Boolean(u)),
    ),
  );

  // Detect CompositeFont wrappers whose sub-faces lack replacements
  const compositeUnmappedWarnings: string[] = [];
  const assignedIds = new Set(replacedFonts.map((f) => f.id));
  const assignedNamesLower = new Set(replacedFonts.map((f) => (f.assetName || f.name).toLowerCase()));
  for (const gf of fonts) {
    if (gf.format !== 'composite' && gf.storageKind !== 'composite_font') continue;
    const subFaces = (gf.compositeSubFaces ?? []).map((s) => s.name).filter(Boolean);
    if (subFaces.length === 0) continue;
    const mappedSubs = subFaces.filter((s) => {
      const clean = (s.includes(':') ? s.slice(s.indexOf(':') + 1) : s).trim().toLowerCase().replace(/\.(uasset|ufont|ttf|otf)$/i, '');
      return assignedNamesLower.has(clean);
    });
    if (mappedSubs.length < subFaces.length && (assignedIds.has(gf.id) || (gf.referencedByAssets?.length ?? 0) > 0)) {
      const unmapped = subFaces.filter((s) => {
        const clean = (s.includes(':') ? s.slice(s.indexOf(':') + 1) : s).trim().toLowerCase().replace(/\.(uasset|ufont|ttf|otf)$/i, '');
        return !assignedNamesLower.has(clean);
      });
      compositeUnmappedWarnings.push(
        `CompositeFont "${gf.name}" references ${unmapped.slice(0, 4).join(', ')} without Georgian replacements.`,
      );
    }
  }

  const warningsKa: string[] = [];
  const warningsEn: string[] = [];

  if (totalGameFonts === 0) {
    warningsKa.push('თამაშის ფონტები ჯერ არ არის სკანირებული. გაუშვით ფონტების სკანირება Fonts გვერდზე.');
    warningsEn.push('No game fonts scanned yet. Run a Game Font Scan in the Fonts studio to verify glyph support.');
  } else if (needsReplacementCount > 0 && replacedCount === 0) {
    warningsKa.push(
      `${needsReplacementCount} ფონტს არ აქვს ქართული გლიფები და ჩანაცვლება არ აქვს მინიჭებული — ტექსტი შეიძლება კუბიკებად (□□□) გამოჩნდეს.`,
    );
    warningsEn.push(
      `${needsReplacementCount} game font(s) lack Georgian glyphs and have no replacement assigned — text may render as tofu boxes (□□□).`,
    );
  } else if (unreplacedFonts.length > 0) {
    const sampleNames = unreplacedFontNames.slice(0, 4).join(', ');
    const screenSuffix = uncoveredScreens.length > 0 ? ` [${uncoveredScreens.join(', ')}]` : '';
    warningsKa.push(
      `${unreplacedFonts.length} ფონტი კვლავ ორიგინალი რჩება (${sampleNames}${unreplacedFonts.length > 4 ? '…' : ''})${screenSuffix} — Settings ან სხვა მენიუებში შეიძლება ძველი ფონტი დარჩეს.`,
    );
    warningsEn.push(
      `${unreplacedFonts.length} font(s) remain unreplaced (${sampleNames}${unreplacedFonts.length > 4 ? '…' : ''})${screenSuffix} — Settings or secondary menus may still show the original game font.`,
    );
  }

  if (offlineAtlasCount > 0) {
    warningsKa.push(`${offlineAtlasCount} Offline (pre-rendered) bitmap ფონტი ვერ გადაიწყობა ავტომატურად.`);
    warningsEn.push(`${offlineAtlasCount} Offline pre-rendered bitmap font(s) cannot be automatically rebuilt.`);
  }

  const failedRebuilds = (params.replacements ?? []).filter((r) => !r.validated);
  if (failedRebuilds.length > 0) {
    warningsKa.push(`${failedRebuilds.length} ფონტის გადაწყობა გამოტოვებულია ან დამატებით ინსპექციას საჭიროებს.`);
    warningsEn.push(`${failedRebuilds.length} font replacement(s) could not be rebuilt or require manual inspection.`);
  }

  if (compositeUnmappedWarnings.length > 0) {
    warningsKa.push(`${compositeUnmappedWarnings.length} CompositeFont კონტეინერში ქვე-ფონტები ჯერ კიდევ ჩაუნაცვლებელია.`);
    warningsEn.push(...compositeUnmappedWarnings);
  }

  const unreplacedSubtitleFonts = unreplacedFonts.filter((f) =>
    (f.referencedCategories ?? []).some((c) => c === 'subtitle' || c === 'dialogue'),
  );
  if (unreplacedSubtitleFonts.length > 0) {
    const subNames = unreplacedSubtitleFonts.slice(0, 4).map((f) => f.name).join(', ');
    warningsKa.push(
      `სუბტიტრების/დიალოგის ${unreplacedSubtitleFonts.length} ფონტი (${subNames}${unreplacedSubtitleFonts.length > 4 ? '…' : ''}) ჯერ კიდევ ჩაუნაცვლებელია — ქართული სუბტიტრები შეიძლება ცარიელი, X ან □ სიმბოლოებით გამოჩნდეს.`,
    );
    warningsEn.push(
      `${unreplacedSubtitleFonts.length} subtitle/dialogue font(s) (${subNames}${unreplacedSubtitleFonts.length > 4 ? '…' : ''}) still lack Georgian replacements — subtitles may render blank, as X symbols, or as missing-glyph boxes.`,
    );
  }

  const isEngineSlatePath = (p: string) =>
    p.replace(/\\/g, '/').toLowerCase().startsWith('engine/content/slate/fonts/');
  const hasAnyUfontOrGameFont = fonts.some(
    (f) =>
      f.format === 'ufont' ||
      f.storageKind === 'ufont_container' ||
      (f.assetCategory !== 'engine' && !isEngineSlatePath(f.internalPath)),
  );
  const onlyEngineSlateDiscovered = totalGameFonts > 0 && !hasAnyUfontOrGameFont;

  const uniqueProjectMissing = Array.from(
    new Set(usedUserFonts.flatMap((u) => u.inspection.projectMissingChars ?? [])),
  );
  const allMtavruliOk =
    usedUserFonts.length === 0 ? true : usedUserFonts.every((u) => u.inspection.mkhedruliComplete && u.inspection.mtavruliComplete);
  const allMkhedruliOk =
    usedUserFonts.length === 0 ? true : usedUserFonts.every((u) => u.inspection.mkhedruliComplete);
  const fontsMissingMtavruli = usedUserFonts.filter(
    (u) => u.inspection.mkhedruliComplete && !u.inspection.mtavruliComplete,
  );
  const pakFontCount = params.pakVerification?.fontPaths.length ?? 0;
  const pakHasOnlySlateFonts = Boolean(
    params.pakVerification?.reopened &&
      pakFontCount > 0 &&
      params.pakVerification.fontPaths.every((p) => isEngineSlatePath(p)),
  );

  if (onlyEngineSlateDiscovered || pakHasOnlySlateFonts) {
    warningsKa.push(
      'სკანირებაში/PAK-ში ნაპოვნია მხოლოდ Engine Slate (.ttf) ფონტები — თამაშის UI და სუბტიტრების .ufont ფონტები (მაგ. EngineFonts/Faces/*.ufont, Content/*UI*/*.ufont) აკლია. განაახლეთ QartuUeHelper და თავიდან გაუშვით Scan Game Fonts.',
    );
    warningsEn.push(
      'Only Engine/Content/Slate/Fonts/*.ttf assets were found/packed — game UI and subtitle .ufont fonts (e.g., EngineFonts/Faces/*.ufont or UI .ufont assets) are missing. Update QartuUeHelper and re-run Scan Game Fonts.',
    );
  }

  if (fontsMissingMtavruli.length > 0) {
    const names = fontsMissingMtavruli.map((u) => u.name).join(', ');
    warningsKa.push(
      `ფონტს (${names}) აკლია ქართული მთავრული (U+1C90–U+1CBF). Unreal Engine-ის ToUpper() / ზედა რეგისტრის სათაურები და სუბტიტრები შეიძლება უჩინარი, ცარიელი ან X სიმბოლოებით გამოჩნდეს — გამოიყენეთ სრული მხედრული+მთავრული ფონტი (მაგ. Noto Sans Georgian).`,
    );
    warningsEn.push(
      `Assigned font(s) (${names}) lack Georgian Mtavruli uppercase (U+1C90–U+1CBF). Unreal Engine ToUpper() / ALL-CAPS titles and subtitles may render invisible, blank, or as X/fallback symbols — use a full Mkhedruli+Mtavruli font (e.g., Noto Sans Georgian).`,
    );
  }

  if (uniqueProjectMissing.length > 0) {
    const sample = uniqueProjectMissing.slice(0, 12).join(' ');
    warningsKa.push(
      `მინიჭებულ ფონტს აკლია პროექტის თარგმანში გამოყენებული ${uniqueProjectMissing.length} სიმბოლო: ${sample}`,
    );
    warningsEn.push(
      `Assigned font(s) are missing ${uniqueProjectMissing.length} character(s) used in project translations: ${sample}`,
    );
  }

  const variableUserFonts = usedUserFonts.filter((u) => Boolean(u.inspection?.metrics?.isVariableFont));
  if (variableUserFonts.length > 0) {
    const vNames = variableUserFonts.map((u) => u.name).join(', ');
    warningsKa.push(
      `მინიჭებული ცვლადი ფონტი (fvar: ${vNames}) Unreal Engine-ში შეიძლება არასტაბილურად აისახოს — რეკომენდებულია სტატიკური TTF/OTF წონა.`,
    );
    warningsEn.push(
      `Assigned variable font(s) (${vNames}) contain an fvar table; static TTF/OTF weights are recommended for reliable Unreal Engine subtitle/UI rendering.`,
    );
  }

  // Detect single-binary collapse when >= 3 distinct game font weights/styles all receive the exact same payload
  const validatedReplacements = (params.replacements ?? []).filter((r) => r.validated);
  const distinctStyleTargets = new Set(
    replacedFonts.map((gf) => {
      const sig = inferGameFontStyleSignature(gf);
      return `${sig.weight}:${sig.isItalic ? 'i' : 'n'}:${sig.isCondensed ? 'c' : 'r'}`;
    }),
  );
  const replacementBinaryHashes = new Set(
    validatedReplacements.map((r) => r.outputSha256 || r.replacementFontId).filter(Boolean),
  );
  const collapsedByManifest =
    validatedReplacements.length >= 3 && distinctStyleTargets.size >= 2 && replacementBinaryHashes.size === 1;
  const collapsedByAssignment =
    replacedFonts.length >= 3 &&
    distinctStyleTargets.size >= 2 &&
    new Set(replacedFonts.map((f) => f.replacementFontId).filter(Boolean)).size === 1;

  if (collapsedByManifest || collapsedByAssignment) {
    const singleName = usedUserFonts[0]?.name || validatedReplacements[0]?.replacementFontName || 'single font';
    warningsKa.push(
      `${replacedFonts.length} განსხვავებული სტილის ფონტი (Regular/Bold/Italic/Light) ჩანაცვლებულია ერთი და იმავე ფაილით (${singleName}). დაამატეთ შესაბამისი Regular, Bold და Italic ვარიანტები „My Fonts“-ში სწორი ტიპოგრაფიის შესანარჩუნებლად.`,
    );
    warningsEn.push(
      `All ${replacedFonts.length} assigned game font styles (spanning Regular/Bold/Italic/Light) resolve to a single identical binary (${singleName}). Import matching weight/italic variants into My Fonts for distinct in-game typography.`,
    );
  }

  // Evaluate 8-stage font integration pipeline honestly
  const loadedStageOk = totalGameFonts > 0 && (usedUserFonts.length > 0 || (params.userFonts?.length ?? 0) > 0 || needsReplacementCount === 0);
  const projectMissingAny = uniqueProjectMissing;
  const projectCharsOk = usedUserFonts.length > 0 && allMkhedruliOk && projectMissingAny.length === 0;

  const fontVerificationStages: FontVerificationStage[] = [
    {
      id: 'loaded',
      order: 1,
      labelKa: 'ფონტები ჩატვირთულია',
      labelEn: 'Fonts Loaded & Parsed',
      status: totalGameFonts === 0 ? 'pending' : loadedStageOk ? 'pass' : 'warning',
      detailKa: totalGameFonts === 0 ? 'სკანირება ჯერ არ ჩატარებულა' : `${totalGameFonts} თამაშის ფონტი, ${params.userFonts?.length ?? 0} My Fonts`,
      detailEn: totalGameFonts === 0 ? 'Game font scan not run yet' : `${totalGameFonts} game font(s), ${params.userFonts?.length ?? 0} My Fonts`,
    },
    {
      id: 'georgian_coverage',
      order: 2,
      labelKa: 'ქართული დაფარვა (მხედრული + მთავრული)',
      labelEn: 'Georgian Glyph Coverage',
      status:
        usedUserFonts.length === 0
          ? needsReplacementCount === 0 && totalGameFonts > 0
            ? 'pass'
            : 'pending'
          : allMtavruliOk
            ? 'pass'
            : allMkhedruliOk
              ? 'warning'
              : 'fail',
      detailKa:
        usedUserFonts.length === 0
          ? 'ჩანაცვლების ფონტი მინიჭებული არ არის'
          : allMtavruliOk
            ? 'სრული მხედრული + მთავრული (100%)'
            : allMkhedruliOk
              ? 'მხედრული სრულია, მთავრული (ზედა რეგისტრი) არასრულია'
              : 'აკლია ქართული გლიფები',
      detailEn:
        usedUserFonts.length === 0
          ? 'No replacement font evaluated yet'
          : allMtavruliOk
            ? 'Full Mkhedruli + Mtavruli (100%)'
            : allMkhedruliOk
              ? 'Mkhedruli complete, Mtavruli uppercase incomplete'
              : 'Missing Georgian Mkhedruli glyphs',
    },
    {
      id: 'project_chars',
      order: 3,
      labelKa: 'პროექტის სიმბოლოები',
      labelEn: 'Project Characters Verified',
      status:
        usedUserFonts.length === 0
          ? 'pending'
          : projectCharsOk
            ? 'pass'
            : 'warning',
      detailKa:
        usedUserFonts.length === 0
          ? 'გამოყენებული ფონტი არჩეული არ არის'
          : projectCharsOk
            ? 'თარგმნილი ტექსტების ყველა სიმბოლო დაფარულია'
            : `აკლია ${projectMissingAny.slice(0, 6).join(' ')}`,
      detailEn:
        usedUserFonts.length === 0
          ? 'No assigned My Font evaluated against strings'
          : projectCharsOk
            ? 'All unique characters in translations supported'
            : `Missing project chars: ${projectMissingAny.slice(0, 6).join(' ')}`,
    },
    {
      id: 'assigned',
      order: 4,
      labelKa: 'თამაშის ფონტებზე მინიჭება',
      labelEn: 'Assigned to Game Fonts',
      status:
        totalGameFonts === 0
          ? 'pending'
          : replacedCount === 0 && needsReplacementCount > 0
            ? 'fail'
            : unreplacedFonts.length > 0
              ? 'warning'
              : 'pass',
      detailKa: `${replacedCount} ჩანაცვლებული / ${unreplacedFonts.length} ორიგინალი`,
      detailEn: `${replacedCount} replaced / ${unreplacedFonts.length} remaining original`,
    },
    {
      id: 'references_mapped',
      order: 5,
      labelKa: 'UI / Composite კავშირები',
      labelEn: 'UI & Composite References Mapped',
      status:
        totalGameFonts === 0
          ? 'pending'
          : onlyEngineSlateDiscovered || compositeUnmappedWarnings.length > 0 || uncoveredScreens.length > 0
            ? 'warning'
            : 'pass',
      detailKa:
        onlyEngineSlateDiscovered
          ? 'ნაპოვნია მხოლოდ Slate .ttf ფონტები — თამაშის UI/.ufont ფონტები აკლია'
          : compositeUnmappedWarnings.length > 0
            ? compositeUnmappedWarnings[0]
            : uncoveredScreens.length > 0
              ? `დაუფარავი ეკრანები: ${uncoveredScreens.join(', ')}`
              : 'იდენტიფიცირებული UI/Subtitles კავშირები დაფარულია',
      detailEn:
        onlyEngineSlateDiscovered
          ? 'Only Slate .ttf fonts discovered — game UI/.ufont assets missing'
          : compositeUnmappedWarnings.length > 0
            ? compositeUnmappedWarnings[0]
            : uncoveredScreens.length > 0
              ? `Uncovered screens: ${uncoveredScreens.join(', ')}`
              : 'Identified UI/subtitle references covered',
    },
    {
      id: 'packaged',
      order: 6,
      labelKa: 'პაკეტში ჩაშენება',
      labelEn: 'Rebuilt & Staged in Build',
      status: params.dryRun
        ? 'pending'
        : params.replacements === undefined
          ? 'pending'
          : validatedRebuiltCount > 0 && failedRebuilds.length === 0
            ? 'pass'
            : validatedRebuiltCount > 0
              ? 'warning'
              : replacedCount > 0
                ? 'fail'
                : 'warning',
      detailKa:
        params.dryRun || params.replacements === undefined
          ? 'ბილდი ჯერ არ გაშვებულა'
          : `${validatedRebuiltCount} დადასტურებული / ${failedRebuilds.length} გამოტოვებული`,
      detailEn:
        params.dryRun || params.replacements === undefined
          ? 'Not built yet'
          : `${validatedRebuiltCount} validated / ${failedRebuilds.length} skipped`,
    },
    {
      id: 'archive_verified',
      order: 7,
      labelKa: 'PAK არქივში გადამოწმება',
      labelEn: 'Verified Inside Built PAK',
      status: !params.pakVerification
        ? 'pending'
        : params.pakVerification.reopened && pakFontCount > 0 && !pakHasOnlySlateFonts
          ? 'pass'
          : params.pakVerification.reopened && (pakHasOnlySlateFonts || validatedRebuiltCount === 0)
            ? 'warning'
            : 'fail',
      detailKa: !params.pakVerification
        ? 'PAK არქივი ჯერ არ გადამოწმებულა'
        : params.pakVerification.reopened
          ? pakHasOnlySlateFonts
            ? `${pakFontCount} Slate .ttf ფონტი — თამაშის .ufont ფონტები აკლია`
            : `არქივში ნაპოვნია ${pakFontCount} ფონტის ფაილი`
          : 'არქივის გახსნა ვერ მოხერხდა',
      detailEn: !params.pakVerification
        ? 'Not verified against a built .pak archive yet'
        : params.pakVerification.reopened
          ? pakHasOnlySlateFonts
            ? `${pakFontCount} Slate .ttf font(s) only — game .ufont assets missing`
            : `${pakFontCount} font asset(s) confirmed inside built archive`
          : 'Archive reopen verification failed',
    },
    {
      id: 'in_game_verified',
      order: 8,
      labelKa: 'თამაშში ვიზუალური შემოწმება',
      labelEn: 'Verified In-Game',
      status: params.inGameVerified ? 'pass' : 'pending',
      detailKa: params.inGameVerified
        ? 'დადასტურებულია თამაშის ყველა UI ეკრანზე'
        : 'მოლოდინშია — გადაამოწმეთ მენიუ, Settings და სუბტიტრები თამაშში',
      detailEn: params.inGameVerified
        ? 'Confirmed in-game across UI screens'
        : 'Pending — verify Settings, secondary menus, HUD, and subtitles in-game',
    },
  ];

  // Parity metrics for 5_UI inventory, Engine FontFaces, duplicate binaries & Mtavruli
  const fiveUiFonts = fonts.filter((f) => isFiveUiFontPath(f.internalPath) && !f.isStale);
  const fiveUiTotalCount = fiveUiFonts.length;
  const unreplaced5UiCount = fiveUiFonts.filter(
    (f) => !f.replacementFontId && !f.noReplacementNeeded && !(f.hasGeorgianGlyphs && f.georgianCoveragePct >= 95),
  ).length;
  const duplicateBinaryGroups = params.replacements ? detectDuplicateFontBinaries(params.replacements) : [];
  const engineFaceLinks = analyzeEngineFontFaceLinks(fonts, params.replacements);
  const missingEngineFontFaces = engineFaceLinks
    .filter((l) => l.slateAssigned && l.engineFacePresent && !l.engineFaceAssigned)
    .map((l) => l.engineFacePath);
  const missingMtavruliCodePoints = Array.from(
    new Set(
      (params.replacements ?? [])
        .filter((r) => r.validated)
        .flatMap((r) => r.projectMissingMtavruli ?? []),
    ),
  ).sort();
  const hasCollapseGroup = duplicateBinaryGroups.some((g) => g.isCollapse);
  const pakParityStatus: FontRenderingReport['pakParityStatus'] = params.pakVerification?.pakParity
    ? params.pakVerification.pakParity.fontParityPassed
      ? 'pass'
      : 'fail'
    : undefined;

  if (unreplaced5UiCount > 0) {
    warningsKa.push(
      `5_UI ფონტების ${unreplaced5UiCount}/${fiveUiTotalCount} ფაილი ჩაუნაცვლებელია — თამაშის Settings/UI ეკრანებზე შეიძლება კითხვის ნიშნები (?) გამოჩნდეს.`,
    );
    warningsEn.push(
      `${unreplaced5UiCount}/${fiveUiTotalCount} game 5_UI font(s) remain unreplaced — Settings/UI screens may display question marks (?).`,
    );
  }
  if (missingEngineFontFaces.length > 0) {
    warningsKa.push(
      `${missingEngineFontFaces.length} EngineFonts/Faces/*.ufont ფონტი არ არის სინქრონიზებული Slate TTF ჩანაცვლებებთან.`,
    );
    warningsEn.push(
      `${missingEngineFontFaces.length} EngineFonts/Faces/*.ufont companion(s) are not synced with replaced Slate TTF fonts.`,
    );
  }
  if (missingMtavruliCodePoints.length > 0) {
    warningsKa.push(
      `ჩანაცვლებულ ფონტებს აკლია პროექტში გამოყენებული მთავრული სიმბოლო(ები): ${missingMtavruliCodePoints.slice(0, 8).join(', ')}.`,
    );
    warningsEn.push(
      `Rebuilt fonts are missing Mtavruli code point(s) used in project texts: ${missingMtavruliCodePoints.slice(0, 8).join(', ')}.`,
    );
  }

  let status: FontRenderingReport['status'] = 'full';
  if (totalGameFonts === 0) {
    status = 'missing_glyphs';
  } else if (needsReplacementCount > 0 && replacedCount === 0) {
    status = 'not_applied';
  } else if (unsupportedCount === totalGameFonts && totalGameFonts > 0) {
    status = 'unsupported_structure';
  } else if (
    unreplacedFonts.length > 0 ||
    unreplaced5UiCount > 0 ||
    missingEngineFontFaces.length > 0 ||
    hasCollapseGroup ||
    missingMtavruliCodePoints.length > 0 ||
    pakParityStatus === 'fail' ||
    (fontCoveragePct !== null && fontCoveragePct < 90) ||
    failedRebuilds.length > 0 ||
    offlineAtlasCount > 0 ||
    compositeUnmappedWarnings.length > 0 ||
    onlyEngineSlateDiscovered ||
    pakHasOnlySlateFonts ||
    !allMtavruliOk ||
    uniqueProjectMissing.length > 0 ||
    (replacedCount > 0 && !params.dryRun && validatedRebuiltCount === 0)
  ) {
    status = 'partial';
  }

  const buildTotals = {
    discovered: fonts.length,
    alreadyGeorgian: fonts.filter((f) => f.hasGeorgianGlyphs && f.georgianCoveragePct >= 95).length,
    assigned: replacedFonts.length,
    rebuilt: (params.replacements ?? []).filter(
      (r) =>
        r.rebuiltMethod !== 'skipped_unsupported' &&
        r.rebuiltMethod !== 'unassigned' &&
        r.rebuiltMethod !== 'preserved_original' &&
        r.status !== 'failed',
    ).length,
    validated: validatedRebuiltCount,
    manualInspection: fonts.filter((f) => computeFontCompatibility(f) === 'manual_inspection').length,
    noReplacementNeeded: fonts.filter((f) => Boolean(f.noReplacementNeeded)).length,
    skipped: (params.replacements ?? []).filter(
      (r) => r.rebuiltMethod === 'skipped_unsupported' || r.rebuiltMethod === 'unassigned' || r.status === 'skipped',
    ).length,
    failed: (params.replacements ?? []).filter((r) => r.status === 'failed').length,
  };

  return {
    status,
    totalGameFonts,
    needsReplacementCount,
    replacedCount,
    validatedRebuiltCount,
    integratedCount,
    remainingOriginalCount,
    unsupportedCount,
    offlineAtlasCount,
    fontCoveragePct,
    replacedFontNames,
    unreplacedFontNames,
    uncoveredScreens,
    compositeUnmappedWarnings,
    duplicateBinaryGroups,
    missingEngineFontFaces,
    unreplaced5UiCount,
    fiveUiTotalCount,
    missingMtavruliCodePoints,
    pakParityStatus,
    inGameVerified: Boolean(params.inGameVerified),
    fontVerificationStages,
    buildTotals,
    warningsKa,
    warningsEn,
  };
}
