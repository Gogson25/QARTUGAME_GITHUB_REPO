import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  BuildHistoryEntry,
  CultureActivationStrategy,
  FontBuildManifestEntry,
  GameFontAsset,
  GameProject,
  PakIndexVerificationReport,
  RestorePoint,
  SubtitleCue,
  TestBuildConfig,
  TranslationEntry,
  UserFontItem,
} from '../../src/shared/types.js';
import {
  detectLocresVersionByte,
  mergeTranslationsIntoSourceLocres,
  parseLocres,
  resolveFTextLocresIdentity,
  verifyLocresRoundTrip,
  writeLocresByVersion,
  writeLocresOptimizedV3,
  type LocresFile,
} from '../../src/shared/parsers/locresParser.js';
import { parseLocmeta, writeLocmetaV1, writeLocmetaV2 } from '../../src/shared/parsers/locmetaParser.js';
import { detectUnrealProjectRootAdaptive } from './ueAdaptivePlanner.js';
import { serializeSubtitles } from '../../src/shared/parsers/textFormats.js';
import { appendAll } from '../../src/shared/arrayUtils.js';
import {
  findUnresolvedMaskPlaceholders,
  hasUnbalancedRichTextTags,
  isInvisibleOnlyText,
} from '../../src/shared/tokenProtector.js';
import {
  compilePatchPayloadBytes,
  prepareTestBuildEntries,
  validateCompiledBuildOutput,
} from '../../src/shared/testBuildEngine.js';
import {
  computeFontCoveragePct,
  detectAllSourceCultures,
  detectLocalizationTargetsFromEntries,
  determineProjectRootPrefix,
  diagnoseFontRendering,
  diagnoseLocalizationActivation,
  inferUnrealRootFromModsPath,
  isAbsoluteFsPath,
  parseCultureList,
  partitionEntriesByBuildTarget,
  resolveActiveSourceCulture,
} from '../../src/shared/localizationDiagnostics.js';
import {
  buildPakParityReport,
  detectDuplicateFontBinaries,
} from '../../src/shared/pakParity.js';
import { inspectPakFooter } from './aesKeyService.js';
import { assertPathInside } from './pathGuard.js';
import { extractArchive, listArchiveEntries, packArchive, packIoStoreArchive } from './archiveService.js';
import type { QartuDatabase } from './database.js';
import { rebuildAssignedFontsForBuild } from './fontService.js';
import { runUeHelper } from './locToolService.js';
import { createTraceId, getAppLogger } from './loggerService.js';
import { detectUeBuildStrategyProfile, resolveRecommendedPakFileName } from './ueBuildProfile.js';

function getProjectExtractSearchRoots(dataDir?: string, projectId?: string): string[] {
  if (!dataDir?.trim() || !projectId?.trim()) return [];
  return [
    path.join(dataDir, 'workspaces', projectId, 'extracted'),
    path.join(dataDir, 'extracted', projectId),
  ];
}

export function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export interface BackupEntry {
  relativePath: string;
  originalHash: string;
  backupPath: string;
}

/**
 * Inspects Unreal Engine INI files (on disk under Config/ or extracted under dataDir)
 * for real culture/localization configuration directives (NativeCulture, CulturesToStage,
 * LocalizationPaths, active Culture=). Read-only and bounded in file count/size.
 */
export function inspectGameLocalizationIniHints(params: {
  gameDir?: string;
  projectRoot?: string;
  dataDir?: string;
  projectId?: string;
}): string[] {
  const hints: string[] = [];
  const candidateFiles: string[] = [];
  const targetIniNames = ['DefaultGame.ini', 'DefaultEngine.ini', 'GameUserSettings.ini'];

  const addIfExists = (filePath: string) => {
    try {
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        candidateFiles.push(path.resolve(filePath));
      }
    } catch {
      // Ignore unreadable paths
    }
  };

  if (params.gameDir?.trim()) {
    const root = path.resolve(params.gameDir.trim());
    const subdirs = [
      params.projectRoot ? path.join(root, params.projectRoot, 'Config') : '',
      path.join(root, 'Config'),
      params.projectRoot ? path.join(root, params.projectRoot, 'Saved', 'Config', 'Windows') : '',
      params.projectRoot ? path.join(root, params.projectRoot, 'Saved', 'Config', 'WindowsNoEditor') : '',
    ].filter(Boolean);
    for (const dir of subdirs) {
      for (const name of targetIniNames) {
        addIfExists(path.join(dir, name));
      }
    }
  }

  for (const extractRoot of getProjectExtractSearchRoots(params.dataDir, params.projectId)) {
    try {
      const stack = [extractRoot];
      let visited = 0;
      while (stack.length > 0 && visited < 400) {
        const cur = stack.pop()!;
        if (!fs.existsSync(cur)) continue;
        for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
          visited += 1;
          const full = path.join(cur, entry.name);
          if (entry.isDirectory()) {
            if (visited < 400) stack.push(full);
          } else if (entry.isFile() && targetIniNames.some((n) => n.toLowerCase() === entry.name.toLowerCase())) {
            addIfExists(full);
          }
        }
      }
    } catch {
      // Best-effort scan
    }
  }

  const seenFiles = new Set<string>();
  const seenHints = new Set<string>();
  const directiveRe = /^\s*(?:\+|-)?(NativeCulture|CulturesToStage|LocalizationPaths|Culture|Language|bUseDynamicCulture)\s*=\s*(.+?)\s*$/i;

  for (const file of candidateFiles) {
    if (seenFiles.has(file)) continue;
    seenFiles.add(file);
    try {
      const stat = fs.statSync(file);
      if (stat.size > 512 * 1024) continue;
      const text = fs.readFileSync(file, 'utf-8');
      const fileLabel = path.basename(file);
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#')) continue;
        const m = directiveRe.exec(trimmed);
        if (!m) continue;
        const hint = `${fileLabel}: ${m[1]}=${m[2]}`;
        if (!seenHints.has(hint)) {
          seenHints.add(hint);
          hints.push(hint);
        }
        if (hints.length >= 20) return hints;
      }
    } catch {
      // Ignore unreadable INI
    }
  }

  return hints;
}

/**
 * Inspects a game's base non-QartuGame .pak file (if present and repak is available)
 * to discover its real Unreal mount point instead of blindly assuming '../../../'.
 */
export async function detectBasePakMountPoint(
  gameDir: string | undefined,
  toolsDir: string,
  spawnEnv?: NodeJS.ProcessEnv,
): Promise<string> {
  const fallback = '../../../';
  if (!gameDir?.trim()) return fallback;
  const projectRoot = detectUnrealProjectRootFromGameDir(gameDir);
  if (!projectRoot) return fallback;
  const paksDir = path.join(path.resolve(gameDir.trim()), projectRoot, 'Content', 'Paks');
  if (!fs.existsSync(paksDir)) return fallback;

  let basePakPath: string | null = null;
  try {
    const entries = fs.readdirSync(paksDir, { withFileTypes: true });
    const candidates = entries
      .filter((e) => e.isFile() && /\.pak$/i.test(e.name) && !/^zzz_qartugame_/i.test(e.name))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));
    if (candidates.length > 0) {
      basePakPath = path.join(paksDir, candidates[0]);
    }
  } catch {
    return fallback;
  }

  if (!basePakPath) return fallback;

  try {
    const listed = await listArchiveEntries(
      basePakPath,
      toolsDir,
      `probe_mount_${Date.now()}`,
      undefined,
      undefined,
      spawnEnv ? { spawnEnv } : undefined,
    );
    const mp = listed.info.mountPoint?.trim();
    if (mp && mp.startsWith('../')) {
      return mp.endsWith('/') ? mp : `${mp}/`;
    }
  } catch {
    // Fallback cleanly when repak is absent or base pak is encrypted
  }

  return fallback;
}

/**
 * Checks whether the target game's executable appears to be running on Windows.
 * Always uses execFile with shell: false; returns { running: false } cleanly on non-Windows.
 */
export async function detectRunningGameProcess(
  gameDir?: string,
  exeName?: string,
): Promise<{ running: boolean; processName?: string }> {
  if (process.platform !== 'win32') {
    return { running: false };
  }

  const candidateNames = new Set<string>();
  if (exeName?.trim()) {
    candidateNames.add(path.basename(exeName.trim()));
  }
  if (gameDir?.trim()) {
    try {
      const root = path.resolve(gameDir.trim());
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (entry.isFile() && /\.exe$/i.test(entry.name) && !/unins|crash|prereq/i.test(entry.name)) {
          candidateNames.add(entry.name);
        }
      }
    } catch {
      // Ignore unreadable directory
    }
  }

  if (candidateNames.size === 0) return { running: false };

  return new Promise((resolve) => {
    execFile('tasklist', ['/FO', 'CSV', '/NH'], { shell: false, timeout: 4000, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) {
        resolve({ running: false });
        return;
      }
      const lowerOut = stdout.toLowerCase();
      for (const name of candidateNames) {
        if (lowerOut.includes(`"${name.toLowerCase()}"`)) {
          resolve({ running: true, processName: name });
          return;
        }
      }
      resolve({ running: false });
    });
  });
}

/**
 * Detects the real Unreal Engine project subfolder name on disk by locating <Sub>/Content/Paks.
 * Avoids using sanitized store/display titles (e.g. "I_Have_No_Change" instead of "IHaveNoChange").
 */
export function detectUnrealProjectRootFromGameDir(gameDir?: string): string | null {
  if (!gameDir || !fs.existsSync(gameDir)) return null;
  try {
    const topEntries = fs.readdirSync(gameDir, { withFileTypes: true });
    for (const d of topEntries) {
      if (!d.isDirectory()) continue;
      if (d.name.toLowerCase() === 'engine') continue;
      const paksDir = path.join(gameDir, d.name, 'Content', 'Paks');
      if (fs.existsSync(paksDir) && fs.statSync(paksDir).isDirectory()) {
        return d.name;
      }
    }
    const adaptive = detectUnrealProjectRootAdaptive({ gameDir });
    if (
      adaptive.projectRoot &&
      adaptive.projectRoot !== 'Game' &&
      adaptive.evidence.some((e) => e.startsWith('uproject:') || e.startsWith('dir:') || e.startsWith('shipping_exe:'))
    ) {
      return adaptive.projectRoot;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Reads the Unreal FPakInfo version from the game's base .pak file so repak writes a matching archive format.
 */
export function detectBasePakVersionFromGameDir(gameDir?: string): string | undefined {
  if (!gameDir || !fs.existsSync(gameDir)) return undefined;
  const candidateDirs: string[] = [];
  const rootSub = detectUnrealProjectRootFromGameDir(gameDir);
  if (rootSub) candidateDirs.push(path.join(gameDir, rootSub, 'Content', 'Paks'));
  candidateDirs.push(path.join(gameDir, 'Content', 'Paks'));

  for (const dir of candidateDirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      const files = fs.readdirSync(dir, { withFileTypes: true });
      for (const f of files) {
        if (!f.isFile() || !f.name.toLowerCase().endsWith('.pak')) continue;
        if (/^zzz_qartugame_/i.test(f.name)) continue;
        const footer = inspectPakFooter(path.join(dir, f.name));
        if (footer.isPak && footer.version) {
          if (footer.version === 8) return 'V8B';
          if (footer.version >= 1 && footer.version <= 11) return `V${footer.version}`;
          if (footer.version > 11) return 'V11';
        }
      }
    } catch {
      // Ignore unreadable directories
    }
  }
  return undefined;
}

/**
 * Infers the real Unreal game root folder even when the caller provides a direct
 * ~mods, Paks, or Content directory path.
 */
export function resolveEffectiveUnrealGameRoot(gameDir?: string, targetModsDir?: string): string | undefined {
  const fromMods = inferUnrealRootFromModsPath(targetModsDir);
  if (fromMods?.gameRootDir) {
    return fromMods.gameRootDir;
  }
  const fromGame = inferUnrealRootFromModsPath(gameDir);
  if (fromGame?.gameRootDir) {
    return fromGame.gameRootDir;
  }
  const cleanGame = gameDir?.trim();
  return cleanGame || undefined;
}

/**
 * Checks whether the target game's Paks directory ships IoStore containers (.utoc/.ucas).
 */
export function detectGameUsesIoStore(gameDir?: string, targetModsDir?: string): boolean {
  const candidateDirs: string[] = [];
  if (targetModsDir?.trim()) {
    const cleanMods = targetModsDir.trim().replace(/[\\/]+$/, '');
    if (path.basename(cleanMods).toLowerCase() === '~mods') {
      candidateDirs.push(path.dirname(cleanMods));
    } else {
      candidateDirs.push(cleanMods);
    }
  }
  const rootDir = resolveEffectiveUnrealGameRoot(gameDir, targetModsDir);
  if (rootDir && fs.existsSync(rootDir)) {
    const sub = detectUnrealProjectRootFromGameDir(rootDir);
    if (sub) candidateDirs.push(path.join(rootDir, sub, 'Content', 'Paks'));
    candidateDirs.push(path.join(rootDir, 'Content', 'Paks'));
  }
  for (const dir of candidateDirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      const files = fs.readdirSync(dir, { withFileTypes: true });
      if (files.some((f) => f.isFile() && /\.(utoc|ucas)$/i.test(f.name) && !/^zzz_qartugame_/i.test(f.name))) {
        return true;
      }
    } catch {
      // Ignore unreadable directories
    }
  }
  return false;
}

/**
 * Discovers all deployable localization archive artifacts (.pak, .utoc, .ucas, or primary output)
 * produced by a build so companion IoStore container files are never left behind on copy.
 */
export function collectBuildDeployableArtifacts(build: BuildHistoryEntry): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const addFile = (filePath: string) => {
    const resolved = path.resolve(filePath);
    const key = resolved.toLowerCase();
    if (seen.has(key)) return;
    if (!fs.existsSync(resolved)) return;
    try {
      if (!fs.statSync(resolved).isFile()) return;
    } catch {
      return;
    }
    seen.add(key);
    found.push(resolved);
  };

  if (build.outputPath) {
    addFile(build.outputPath);
  }

  const outDir = build.outputDir || (build.outputPath ? path.dirname(build.outputPath) : '');
  if (outDir && fs.existsSync(outDir)) {
    const isArchiveBuild = build.outputFormat === 'pak' || /\.(pak|utoc|ucas)$/i.test(build.outputPath || '');
    for (const relName of build.filesCreated ?? []) {
      if (!relName || relName.includes('..')) continue;
      if (/\.(pak|utoc|ucas)$/i.test(relName) || !isArchiveBuild) {
        addFile(path.join(outDir, relName));
      }
    }

    if (isArchiveBuild) {
      try {
        for (const entry of fs.readdirSync(outDir, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          if (/\.(pak|utoc|ucas)$/i.test(entry.name)) {
            addFile(path.join(outDir, entry.name));
          }
        }
      } catch {
        // Ignore unreadable dir
      }
    }
  }

  return found;
}

interface StagedLocresSummary {
  projectRoot: string;
  primaryTargetName: string;
  stagedRelativePaths: string[];
  totalBytesWritten: number;
  totalEntriesWritten: number;
  primaryLocresValid: boolean;
  detectedCultures: string[];
  hasLocmeta: boolean;
  roundTripValidated: boolean;
  roundTripError?: string;
  locresVersion: 0 | 1 | 2 | 3;
  normalizedFTextCount: number;
  warnings: string[];
}

/**
 * Determines the safest Unreal Engine .locres binary format version for this game.
 * Checks extracted game/Engine .locres headers first (compiled by the exact same UE binary),
 * then falls back to inferring from the base .pak version (pre-UE4.21 => v1 Compact).
 */
export function detectPreferredLocresVersion(params: {
  dataDir?: string;
  projectId?: string;
  gameDir?: string;
  basePakVersion?: string;
}): 0 | 1 | 2 | 3 {
  const roots = getProjectExtractSearchRoots(params.dataDir, params.projectId);
  if (params.gameDir?.trim()) roots.push(path.resolve(params.gameDir.trim()));

  let detected: 0 | 1 | 2 | 3 | null = null;
  const walk = (dir: string, depth: number) => {
    if (detected !== null || depth > 7 || !fs.existsSync(dir)) return;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (detected !== null) return;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.locres')) {
          try {
            const fd = fs.openSync(full, 'r');
            try {
              const header = Buffer.alloc(17);
              const bytesRead = fs.readSync(fd, header, 0, 17, 0);
              if (bytesRead >= 17) {
                const ver = detectLocresVersionByte(header);
                if (ver !== null) detected = ver;
              }
            } finally {
              fs.closeSync(fd);
            }
          } catch {
            // ignore unreadable .locres
          }
        }
      }
    } catch {
      // ignore unreadable dirs
    }
  };
  for (const r of roots) {
    walk(r, 0);
    if (detected !== null) return detected;
  }

  const pv = (params.basePakVersion || '').toUpperCase();
  const numMatch = pv.match(/^V(\d+)/);
  if (numMatch) {
    const n = Number(numMatch[1]);
    if (n <= 7) return 1; // UE4.14–4.20: Compact v1 is safest and universally supported
    if (n === 8) return 2; // UE4.21–4.25: Optimized v2
  }
  return 3; // UE4.26+ / UE5: Optimized_CityHash64_UTF16 v3
}

function collectBuildValidationFailureReasons(params: {
  stagedLoc: StagedLocresSummary;
  dataTableValidationPassed: boolean;
  translatedUassetCount: number;
  stagedUassets: { updatedCount: number; failedFilesCount: number; expectedFilesCount: number };
  pakSize: number;
  pakVerification: PakIndexVerificationReport;
  pakIndexOk: boolean;
}): string[] {
  const reasons: string[] = [];
  if (!params.stagedLoc.primaryLocresValid) {
    reasons.push(
      params.stagedLoc.roundTripError
        ? `Primary .locres invalid: ${params.stagedLoc.roundTripError}`
        : `Primary .locres invalid (bytes=${params.stagedLoc.totalBytesWritten}, entries=${params.stagedLoc.totalEntriesWritten}).`,
    );
  }
  if (!params.stagedLoc.roundTripValidated) {
    reasons.push(`Round-trip .locres check failed: ${params.stagedLoc.roundTripError || 'key/value mismatch'}.`);
  }
  if (!params.dataTableValidationPassed) {
    reasons.push(
      `DataTable/UAsset validation failed (translated=${params.translatedUassetCount}, updated=${params.stagedUassets.updatedCount}, failedFiles=${params.stagedUassets.failedFilesCount}, expectedFiles=${params.stagedUassets.expectedFilesCount}).`,
    );
  }
  if (params.pakSize <= 0) {
    reasons.push('Generated .pak archive is 0 bytes.');
  }
  if (!params.pakIndexOk) {
    if (params.pakVerification.duplicatePaths.length > 0) {
      reasons.push(`PAK index contains duplicate paths: ${params.pakVerification.duplicatePaths.slice(0, 5).join(', ')}.`);
    }
    if (params.pakVerification.missingExpectedPaths.length > 0) {
      reasons.push(`PAK index missing expected files: ${params.pakVerification.missingExpectedPaths.slice(0, 5).join(', ')}.`);
    }
  }
  return reasons;
}

/**
 * Discovers sibling localization culture directories (e.g. en, ru, de) inside a project's
 * extracted archives or loose game localization folder so override_all replaces every shipped
 * culture cleanly (preventing Russian/English Windows locales from loading untranslated text).
 */
export function discoverSiblingLocalizationCultures(params: {
  dataDir?: string;
  projectId?: string;
  gameDir?: string;
  projectRoot?: string;
  targetName: string;
  targetLang?: string;
}): string[] {
  const found = new Set<string>();
  const targetBase = (params.targetLang || 'ka').trim().toLowerCase().split('-')[0];
  const cultureRe = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/;

  const scanLocTargetDir = (locTargetDir: string) => {
    if (!fs.existsSync(locTargetDir)) return;
    try {
      for (const entry of fs.readdirSync(locTargetDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const name = entry.name.trim();
        if (!cultureRe.test(name)) continue;
        if (name.toLowerCase().split('-')[0] === targetBase) continue;
        const hasLocres = fs
          .readdirSync(path.join(locTargetDir, name))
          .some((f) => f.toLowerCase().endsWith('.locres'));
        if (hasLocres) found.add(name);
      }
    } catch {
      // Ignore unreadable folders
    }
  };

  if (params.gameDir && params.projectRoot) {
    scanLocTargetDir(path.join(params.gameDir, params.projectRoot, 'Content', 'Localization', params.targetName));
  }
  if (params.gameDir) {
    scanLocTargetDir(path.join(params.gameDir, 'Content', 'Localization', params.targetName));
  }

  for (const extractRoot of getProjectExtractSearchRoots(params.dataDir, params.projectId)) {
    if (fs.existsSync(extractRoot)) {
      const walk = (dir: string, depth: number) => {
        if (depth > 6) return;
        try {
          for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
            if (!d.isDirectory()) continue;
            const full = path.join(dir, d.name);
            if (d.name.toLowerCase() === params.targetName.toLowerCase()) {
              const parentName = path.basename(dir).toLowerCase();
              if (parentName === 'localization') {
                scanLocTargetDir(full);
                continue;
              }
            }
            walk(full, depth + 1);
          }
        } catch {
          // Ignore unreadable dirs
        }
      };
      walk(extractRoot, 0);
    }
  }

  return Array.from(found).sort((a, b) => {
    const aEn = a.toLowerCase() === 'en' || a.toLowerCase().startsWith('en-');
    const bEn = b.toLowerCase() === 'en' || b.toLowerCase().startsWith('en-');
    if (aEn && !bEn) return -1;
    if (!aEn && bEn) return 1;
    return a.localeCompare(b);
  });
}

function findOriginalCultureLocresPath(params: {
  dataDir?: string;
  projectId?: string;
  gameDir?: string;
  projectRoot: string;
  targetName: string;
  culture: string;
  fileName: string;
}): string | null {
  const candidates: string[] = [];
  if (params.gameDir) {
    candidates.push(
      path.join(params.gameDir, params.projectRoot, 'Content', 'Localization', params.targetName, params.culture, params.fileName),
      path.join(params.gameDir, 'Content', 'Localization', params.targetName, params.culture, params.fileName),
    );
  }
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        if (fs.statSync(c).isFile()) return c;
      } catch {
        // ignore unreadable
      }
    }
  }

  for (const extractRoot of getProjectExtractSearchRoots(params.dataDir, params.projectId)) {
    if (fs.existsSync(extractRoot)) {
      const targetLower = params.targetName.toLowerCase();
      const cultureLower = params.culture.toLowerCase();
      const fileLower = params.fileName.toLowerCase();
      let found: string | null = null;
      const walk = (dir: string, depth: number) => {
        if (found || depth > 8) return;
        try {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (found) return;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              walk(full, depth + 1);
            } else if (entry.isFile() && entry.name.toLowerCase() === fileLower) {
              const parts = path.relative(extractRoot, full).split(path.sep).map((p) => p.toLowerCase());
              const locIdx = parts.lastIndexOf('localization');
              if (
                locIdx >= 0 &&
                parts[locIdx + 1] === targetLower &&
                parts[locIdx + 2] === cultureLower
              ) {
                found = full;
              }
            }
          }
        } catch {
          // ignore unreadable dirs
        }
      };
      walk(extractRoot, 0);
      if (found) return found;
    }
  }
  return null;
}

function findOriginalLocmetaPath(params: {
  dataDir?: string;
  projectId?: string;
  gameDir?: string;
  projectRoot: string;
  targetName: string;
}): string | null {
  const metaName = `${params.targetName}.locmeta`;
  const directCandidates: string[] = [];
  if (params.gameDir) {
    directCandidates.push(
      path.join(params.gameDir, params.projectRoot, 'Content', 'Localization', params.targetName, metaName),
      path.join(params.gameDir, 'Content', 'Localization', params.targetName, metaName),
    );
  }
  for (const c of directCandidates) {
    if (fs.existsSync(c)) {
      try {
        if (fs.statSync(c).isFile()) return c;
      } catch {
        // ignore unreadable
      }
    }
  }

  for (const extractRoot of getProjectExtractSearchRoots(params.dataDir, params.projectId)) {
    if (fs.existsSync(extractRoot)) {
      const metaLower = metaName.toLowerCase();
      let found: string | null = null;
      const walk = (dir: string, depth: number) => {
        if (found || depth > 7) return;
        try {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (found) return;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              walk(full, depth + 1);
            } else if (entry.isFile() && entry.name.toLowerCase() === metaLower) {
              found = full;
            }
          }
        } catch {
          // ignore unreadable dirs
        }
      };
      walk(extractRoot, 0);
      if (found) return found;
    }
  }
  return null;
}

function detectLocmetaPresence(params: {
  dataDir?: string;
  projectId?: string;
  gameDir?: string;
  projectRoot: string;
  targetName: string;
}): boolean {
  return findOriginalLocmetaPath(params) !== null;
}

async function verifyPackedArchiveIndex(params: {
  pakPath: string;
  toolsDir: string;
  expectedPaths: string[];
  projectRoot: string;
  jobId: string;
  spawnEnv?: NodeJS.ProcessEnv;
}): Promise<PakIndexVerificationReport> {
  const normalize = (p: string) => p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
  try {
    const listed = await listArchiveEntries(
      params.pakPath,
      params.toolsDir,
      params.jobId,
      undefined,
      undefined,
      { spawnEnv: params.spawnEnv, bypassCache: true },
    );

    if (listed.info.status !== 'index_readable') {
      return {
        reopened: false,
        pakPath: params.pakPath,
        entryCount: 0,
        locresPaths: [],
        fontPaths: [],
        duplicatePaths: [],
        unexpectedRoots: [],
        missingExpectedPaths: [],
        error: listed.info.diagnosticReason || `Archive reopen failed (${listed.info.status}).`,
      };
    }

    const seen = new Set<string>();
    const duplicatePaths: string[] = [];
    const locresPaths: string[] = [];
    const fontPaths: string[] = [];
    const dataTablePaths: string[] = [];
    const rootSet = new Set<string>();
    const allNormalized = new Set<string>();

    const allPathsList: string[] = [];
    for (const entry of listed.entries) {
      const norm = normalize(entry.path);
      const lower = norm.toLowerCase();
      allPathsList.push(norm);
      if (seen.has(lower)) {
        duplicatePaths.push(norm);
      } else {
        seen.add(lower);
      }
      allNormalized.add(lower);
      if (lower.endsWith('.locres')) locresPaths.push(norm);
      if (
        /\.(ufont|ttf|otf)$/i.test(lower) ||
        (/\.(uasset|uexp)$/i.test(lower) && /(\/fonts?\/|\/5_ui\/|fontface|compositefont|typeface|roboto|noto|dejavu)/i.test(lower))
      ) {
        fontPaths.push(norm);
      } else if (/\.(uasset|uexp|ubulk)$/i.test(lower)) {
        dataTablePaths.push(norm);
      }
      const firstSeg = norm.split('/')[0];
      if (firstSeg) rootSet.add(firstSeg);
    }

    const allowedRoots = new Set([params.projectRoot.toLowerCase(), 'engine']);
    const unexpectedRoots = Array.from(rootSet).filter((r) => !allowedRoots.has(r.toLowerCase()));
    const missingExpectedPaths = params.expectedPaths
      .map(normalize)
      .filter((expected) => !allNormalized.has(expected.toLowerCase()));

    return {
      reopened: true,
      pakPath: params.pakPath,
      mountPoint: listed.info.mountPoint,
      pakVersion: listed.info.pakVersion ? `V${listed.info.pakVersion}` : undefined,
      entryCount: listed.entries.length,
      locresPaths,
      fontPaths,
      dataTablePaths,
      allPaths: allPathsList,
      duplicatePaths,
      unexpectedRoots,
      missingExpectedPaths,
    };
  } catch (err) {
    return {
      reopened: false,
      pakPath: params.pakPath,
      entryCount: 0,
      locresPaths: [],
      fontPaths: [],
      dataTablePaths: [],
      duplicatePaths: [],
      unexpectedRoots: [],
      missingExpectedPaths: [],
      error: err instanceof Error ? err.message : 'Could not reopen archive for index verification.',
    };
  }
}

export function applyDualRoutingToBuildEntries(entries: TranslationEntry[]): {
  entries: TranslationEntry[];
  syncedToUassetCount: number;
  syncedToLocresCount: number;
} {
  const georgianRe = /[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/;
  const { locresEntries, uassetEntries } = partitionEntriesByBuildTarget(entries);
  if (locresEntries.length === 0 || uassetEntries.length === 0) {
    return { entries, syncedToUassetCount: 0, syncedToLocresCount: 0 };
  }

  const normalizeSource = (s: string) => s.replace(/\s+/g, ' ').trim();
  const buildUniqueMap = (list: TranslationEntry[]) => {
    const exact = new Map<string, string>();
    const ambiguous = new Set<string>();
    for (const item of list) {
      const tr = (item.translatedText || '').trim();
      const src = normalizeSource(item.sourceText || '');
      if (!src || !tr || (!georgianRe.test(tr) && tr === (item.sourceText || '').trim())) continue;
      const existing = exact.get(src);
      if (existing === undefined) {
        exact.set(src, item.translatedText);
      } else if (existing !== item.translatedText) {
        ambiguous.add(src);
      }
    }
    for (const k of ambiguous) exact.delete(k);
    return exact;
  };

  const locresMap = buildUniqueMap(locresEntries);
  const uassetMap = buildUniqueMap(uassetEntries);

  let syncedToUassetCount = 0;
  let syncedToLocresCount = 0;

  const updated = entries.map((entry) => {
    const existingTr = (entry.translatedText || '').trim();
    if (existingTr.length > 0 && (georgianRe.test(existingTr) || existingTr !== (entry.sourceText || '').trim())) {
      return entry;
    }
    const cleanPath = (entry.filePath || '').replace(/\\/g, '/').toLowerCase();
    const isUassetTarget =
      entry.assetType === 'data_table' ||
      entry.assetType === 'string_table' ||
      entry.assetType === 'uasset' ||
      cleanPath.endsWith('.uasset') ||
      cleanPath.endsWith('.uexp');
    const normSrc = normalizeSource(entry.sourceText || '');
    if (!normSrc) return entry;

    if (isUassetTarget) {
      const match = locresMap.get(normSrc);
      if (match) {
        syncedToUassetCount += 1;
        return { ...entry, translatedText: match };
      }
    } else if (entry.assetType === 'locres' || cleanPath.endsWith('.locres')) {
      const match = uassetMap.get(normSrc);
      if (match) {
        syncedToLocresCount += 1;
        return { ...entry, translatedText: match };
      }
    }
    return entry;
  });

  return { entries: updated, syncedToUassetCount, syncedToLocresCount };
}

export function findOriginalUassetPath(params: {
  relPath: string;
  gameDir?: string;
  dataDir?: string;
  projectId?: string;
  projectRoot: string;
  extraRoots?: string[];
}): string | null {
  const cleanRel = params.relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanRel) return null;

  const searchRoots = [
    ...(params.extraRoots ?? []),
    ...getProjectExtractSearchRoots(params.dataDir, params.projectId),
  ];

  const candidates: string[] = [];
  if (params.gameDir) {
    candidates.push(
      path.join(params.gameDir, cleanRel),
      path.join(params.gameDir, params.projectRoot, cleanRel),
    );
  }
  for (const extractRoot of searchRoots) {
    candidates.push(
      path.join(extractRoot, cleanRel),
      path.join(extractRoot, params.projectRoot, cleanRel),
    );
  }

  for (const c of candidates) {
    try {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    } catch {
      // ignore unreadable candidate
    }
  }

  // Fallback: match by relative suffix or basename inside workspace/extracted cache
  const targetBase = path.basename(cleanRel).toLowerCase();
  const targetSuffix = cleanRel.toLowerCase();
  for (const extractRoot of searchRoots) {
    if (!fs.existsSync(extractRoot)) continue;
    let found: string | null = null;
    const walk = (dir: string, depth: number) => {
      if (found || depth > 10) return;
      try {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (found) return;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full, depth + 1);
          } else if (entry.isFile() && entry.name.toLowerCase() === targetBase) {
            const relPosix = path.relative(extractRoot, full).replace(/\\/g, '/').toLowerCase();
            if (relPosix.endsWith(targetSuffix) || !cleanRel.includes('/')) {
              found = full;
            }
          }
        }
      } catch {
        // ignore unreadable dir
      }
    };
    walk(extractRoot, 0);
    if (found) return found;
  }

  return null;
}

async function ensureOriginalUassetOnDisk(params: {
  relPath: string;
  gameDir?: string;
  dataDir?: string;
  projectId?: string;
  projectRoot: string;
  toolsDir: string;
  tempExtractDir: string;
  aesKey?: string;
  spawnEnv?: NodeJS.ProcessEnv;
}): Promise<string | null> {
  const existing = findOriginalUassetPath({
    relPath: params.relPath,
    gameDir: params.gameDir,
    dataDir: params.dataDir,
    projectId: params.projectId,
    projectRoot: params.projectRoot,
    extraRoots: [params.tempExtractDir],
  });
  if (existing) return existing;

  if (!params.gameDir || !fs.existsSync(params.gameDir)) return null;

  const cleanRel = params.relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const withRoot =
    cleanRel.toLowerCase().startsWith(`${params.projectRoot.toLowerCase()}/`) || cleanRel.toLowerCase().startsWith('engine/')
      ? cleanRel
      : path.posix.join(params.projectRoot, cleanRel);
  const targets = Array.from(new Set([cleanRel, withRoot]));

  fs.mkdirSync(params.tempExtractDir, { recursive: true });
  await runUeHelper({
    toolsDir: params.toolsDir,
    mode: 'extract-archive-assets',
    inputPath: params.gameDir,
    outputPath: params.tempExtractDir,
    extraArgs: targets,
    aesKey: params.aesKey,
  });

  const afterUeHelper = findOriginalUassetPath({
    relPath: params.relPath,
    gameDir: params.gameDir,
    dataDir: params.dataDir,
    projectId: params.projectId,
    projectRoot: params.projectRoot,
    extraRoots: [params.tempExtractDir],
  });
  if (afterUeHelper) return afterUeHelper;

  // Fallback for loose .pak files via RePak when QartuUeHelper archive mounting isn't active
  const paksDir = path.join(params.gameDir, params.projectRoot, 'Content', 'Paks');
  const candidatePaks: string[] = [];
  if (fs.existsSync(paksDir)) {
    try {
      for (const f of fs.readdirSync(paksDir, { withFileTypes: true })) {
        if (f.isFile() && f.name.toLowerCase().endsWith('.pak') && !/^zzz_qartugame_/i.test(f.name)) {
          candidatePaks.push(path.join(paksDir, f.name));
        }
      }
    } catch {
      // ignore unreadable paks dir
    }
  }
  const expandCompanions = targets.flatMap((t) => [
    t,
    t.replace(/\.uasset$/i, '.uexp'),
    t.replace(/\.uasset$/i, '.ubulk'),
  ]);
  for (const pakFile of candidatePaks) {
    await extractArchive({
      archivePath: pakFile,
      outputDir: params.tempExtractDir,
      toolsDir: params.toolsDir,
      selectedPaths: expandCompanions,
      aesKey: params.aesKey,
      jobId: `ondemand_${Date.now()}`,
      spawnEnv: params.spawnEnv,
    });
    const afterPak = findOriginalUassetPath({
      relPath: params.relPath,
      extraRoots: [params.tempExtractDir],
      projectRoot: params.projectRoot,
    });
    if (afterPak) return afterPak;
  }

  return null;
}

export async function stageNonLocresUassetTargetsToDir(params: {
  stageRoot: string;
  outDir: string;
  uassetEntries: TranslationEntry[];
  projectRoot: string;
  toolsDir: string;
  gameDir?: string;
  dataDir?: string;
  projectId?: string;
  aesKey?: string;
  spawnEnv?: NodeJS.ProcessEnv;
}): Promise<{
  stagedRelativePaths: string[];
  warnings: string[];
  updatedCount: number;
  expectedFilesCount: number;
  failedFilesCount: number;
}> {
  const georgianRe = /[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/;
  const translated = params.uassetEntries.filter(
    (e) =>
      !isInvisibleOnlyText(e.translatedText) &&
      (georgianRe.test(e.translatedText) || e.translatedText !== e.sourceText),
  );
  if (translated.length === 0) {
    return { stagedRelativePaths: [], warnings: [], updatedCount: 0, expectedFilesCount: 0, failedFilesCount: 0 };
  }

  const byFile = new Map<string, TranslationEntry[]>();
  for (const e of translated) {
    const key = (e.filePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!key) continue;
    const list = byFile.get(key) ?? [];
    list.push(e);
    byFile.set(key, list);
  }

  const stagedRelativePaths: string[] = [];
  const warnings: string[] = [];
  let updatedCount = 0;
  let failedFilesCount = 0;
  const tempOnDemandDir = path.join(params.outDir, '_ondemand_uasset_cache');

  try {
    for (const [relFile, list] of byFile.entries()) {
      const lowerRel = relFile.toLowerCase();
      const isUasset = lowerRel.endsWith('.uasset');
      if (!isUasset) {
        failedFilesCount += 1;
        warnings.push(
          `Skipped ${list.length} translated DataTable/StringTable entry/entries from "${relFile}" because no source .uasset path is associated.`,
        );
        continue;
      }

      const origPath = await ensureOriginalUassetOnDisk({
        relPath: relFile,
        gameDir: params.gameDir,
        dataDir: params.dataDir,
        projectId: params.projectId,
        projectRoot: params.projectRoot,
        toolsDir: params.toolsDir,
        tempExtractDir: tempOnDemandDir,
        aesKey: params.aesKey,
        spawnEnv: params.spawnEnv,
      });
      if (!origPath) {
        failedFilesCount += 1;
        warnings.push(
          `Could not patch ${list.length} translated entry/entries into "${relFile}" because the original .uasset/.uexp was not extracted to disk or archives.`,
        );
        continue;
      }

      let stagedRel = relFile;
      if (!lowerRel.startsWith('engine/') && !lowerRel.startsWith(`${params.projectRoot.toLowerCase()}/`)) {
        if (lowerRel.startsWith('content/')) {
          stagedRel = path.posix.join(params.projectRoot, relFile);
        }
      }

      const tempJson = path.join(
        params.outDir,
        `uasset_updates_${path.basename(relFile, path.extname(relFile))}_${Date.now()}.json`,
      );
      const outUasset = assertPathInside(params.stageRoot, path.join(params.stageRoot, stagedRel));
      fs.mkdirSync(path.dirname(tempJson), { recursive: true });
      fs.mkdirSync(path.dirname(outUasset), { recursive: true });

      const payload = list.map((e) => ({
        namespace: e.namespace ?? '',
        key: e.sourceKey,
        sourceText: e.sourceText,
        translatedText: e.translatedText,
      }));
      fs.writeFileSync(tempJson, JSON.stringify(payload, null, 2), 'utf-8');

      try {
        const res = await runUeHelper({
          toolsDir: params.toolsDir,
          mode: 'import-strings',
          inputPath: origPath,
          extraJsonPath: tempJson,
          outputPath: outUasset,
        });
        if (!res.ok) {
          failedFilesCount += 1;
          getAppLogger()?.warn('build:uasset:import', `QartuUeHelper import-strings failed for ${relFile}`, {
            projectId: params.projectId,
            meta: {
              relFile,
              entriesCount: list.length,
              error: res.error,
              stderr: res.stderr?.slice(0, 1000),
              stdout: res.stdout?.slice(0, 1000),
            },
          });
          warnings.push(
            `Could not rebuild "${relFile}" (${list.length} translated entry/entries): ${res.error || 'QartuUeHelper import-strings failed.'}`,
          );
          continue;
        }

        let fileUpdated = 0;
        let helperUnicodeOk = true;
        try {
          const parsed = JSON.parse(res.stdout) as { updatedCount?: number; unicodePayloadVerified?: boolean };
          fileUpdated = typeof parsed.updatedCount === 'number' ? parsed.updatedCount : 0;
          if (parsed.unicodePayloadVerified === false) helperUnicodeOk = false;
        } catch {
          fileUpdated = 0;
        }

        const origHasUexp = fs.existsSync(origPath.replace(/\.uasset$/i, '.uexp'));
        const outUexp = outUasset.replace(/\.uasset$/i, '.uexp');
        const hasOutUexp = fs.existsSync(outUexp);

        // Verify Georgian UTF-16LE / UTF-8 text actually exists in rebuilt .uexp / .uasset bytes
        let binaryUnicodeOk = true;
        const georgianSamples = list
          .map((e) => e.translatedText.trim())
          .filter((t) => georgianRe.test(t))
          .slice(0, 5);
        if (georgianSamples.length > 0 && (hasOutUexp || fs.existsSync(outUasset))) {
          const payloadBuf = fs.readFileSync(hasOutUexp ? outUexp : outUasset);
          binaryUnicodeOk = georgianSamples.some(
            (s) => payloadBuf.includes(Buffer.from(s, 'utf16le')) || payloadBuf.includes(Buffer.from(s, 'utf8')),
          );
        }

        if (fileUpdated === 0 || !fs.existsSync(outUasset) || (origHasUexp && !hasOutUexp) || !helperUnicodeOk || !binaryUnicodeOk) {
          failedFilesCount += 1;
          const reason =
            origHasUexp && !hasOutUexp
              ? 'companion .uexp file was not produced alongside .uasset'
              : !binaryUnicodeOk || !helperUnicodeOk
                ? 'Georgian UTF-16LE payload verification failed inside rebuilt .uasset/.uexp'
                : `updated 0/${list.length} entry/entries`;
          warnings.push(
            `Failed DataTable/UAsset rebuild for "${relFile}" (${reason}) — verify FText keys and source asset format.`,
          );
          try {
            if (fs.existsSync(outUasset)) fs.unlinkSync(outUasset);
            if (hasOutUexp) fs.unlinkSync(outUexp);
          } catch {
            // ignore cleanup failure
          }
          continue;
        }

        updatedCount += fileUpdated;
        stagedRelativePaths.push(stagedRel);
        if (hasOutUexp) {
          stagedRelativePaths.push(stagedRel.replace(/\.uasset$/i, '.uexp'));
        }
        const origUbulk = origPath.replace(/\.uasset$/i, '.ubulk');
        const outUbulk = outUasset.replace(/\.uasset$/i, '.ubulk');
        if (fs.existsSync(origUbulk)) {
          if (!fs.existsSync(outUbulk)) fs.copyFileSync(origUbulk, outUbulk);
          stagedRelativePaths.push(stagedRel.replace(/\.uasset$/i, '.ubulk'));
        }
        if (fileUpdated < list.length) {
          warnings.push(
            `Partially rebuilt "${relFile}": updated ${fileUpdated}/${list.length} translated entry/entries.`,
          );
        }
      } finally {
        try {
          if (fs.existsSync(tempJson)) fs.unlinkSync(tempJson);
        } catch {
          // ignore temp cleanup failure
        }
      }
    }
  } finally {
    try {
      if (fs.existsSync(tempOnDemandDir)) {
        fs.rmSync(tempOnDemandDir, { recursive: true, force: true });
      }
    } catch {
      // ignore temp cleanup failure
    }
  }

  return { stagedRelativePaths, warnings, updatedCount, expectedFilesCount: byFile.size, failedFilesCount };
}

function stageSubtitleFilesToDir(params: {
  stageRoot: string;
  subtitleEntries: TranslationEntry[];
  projectRoot: string;
}): { stagedRelativePaths: string[]; warnings: string[]; stagedCount: number } {
  const stagedRelativePaths: string[] = [];
  const warnings: string[] = [];
  const byFile = new Map<string, TranslationEntry[]>();

  for (const e of params.subtitleEntries) {
    const clean = (e.filePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean) continue;
    const list = byFile.get(clean) ?? [];
    list.push(e);
    byFile.set(clean, list);
  }

  let stagedCount = 0;
  for (const [relFile, list] of byFile.entries()) {
    const lower = relFile.toLowerCase();
    const format: 'srt' | 'vtt' | null = lower.endsWith('.srt') ? 'srt' : lower.endsWith('.vtt') ? 'vtt' : null;
    if (!format) {
      warnings.push(
        `Skipped ${list.length} subtitle entry/entries from "${relFile}" because it is neither .srt/.vtt nor a .locres/.uasset target.`,
      );
      continue;
    }

    const cues: SubtitleCue[] = [];
    for (let i = 0; i < list.length; i += 1) {
      const e = list[i];
      const timingMatch = (e.contextNote || '').match(/^([0-9:.,]+)\s*-->\s*([0-9:.,]+)/);
      if (!timingMatch) continue;
      const idxMatch = e.sourceKey.match(/(\d+)$/);
      cues.push({
        id: e.id,
        index: idxMatch ? Number(idxMatch[1]) : i + 1,
        startTime: timingMatch[1],
        endTime: timingMatch[2],
        speaker: e.speaker,
        originalText: e.sourceText,
        translatedText: isInvisibleOnlyText(e.translatedText) ? '' : e.translatedText,
        format,
      });
    }

    if (cues.length === 0) {
      warnings.push(`Could not serialize subtitle file "${relFile}" — timing cues are missing.`);
      continue;
    }

    cues.sort((a, b) => a.index - b.index);
    let stagedRel = relFile;
    if (!lower.startsWith('engine/') && !lower.startsWith(`${params.projectRoot.toLowerCase()}/`) && lower.startsWith('content/')) {
      stagedRel = path.posix.join(params.projectRoot, relFile);
    }

    const serialized = serializeSubtitles(cues, format);
    const outPath = assertPathInside(params.stageRoot, path.join(params.stageRoot, stagedRel));
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, serialized, 'utf-8');
    stagedRelativePaths.push(stagedRel);
    stagedCount += cues.length;
  }

  return { stagedRelativePaths, warnings, stagedCount };
}

export function stageLocalizationTargetsToDir(params: {
  stageRoot: string;
  entries: TranslationEntry[];
  project?: GameProject | null;
  fonts: GameFontAsset[];
  gameDir?: string;
  dataDir?: string;
  projectId?: string;
  targetLang: string;
  strategy: CultureActivationStrategy;
  overrideCulture: string;
  basePakVersion?: string;
  traceId?: string;
}): StagedLocresSummary {
  const logger = getAppLogger();
  const diskRoot = detectUnrealProjectRootFromGameDir(params.gameDir);
  const fallbackRoot = diskRoot || determineProjectRootPrefix(params.project, params.fonts);
  const { locresEntries, uassetEntries, subtitleFileEntries } = partitionEntriesByBuildTarget(params.entries);
  const fallbackCulture = resolveActiveSourceCulture(locresEntries.length > 0 ? locresEntries : params.entries, params.targetLang, 'en');
  const targets = detectLocalizationTargetsFromEntries(locresEntries, fallbackRoot, fallbackCulture);
  const preferredLocresVersion = detectPreferredLocresVersion({
    dataDir: params.dataDir,
    projectId: params.projectId,
    gameDir: params.gameDir,
    basePakVersion: params.basePakVersion,
  });

  const nonEngineTarget = targets.find((t) => !t.isEngineResource);
  const resolvedProjectRoot =
    diskRoot || (nonEngineTarget && nonEngineTarget.projectRoot !== 'Engine' ? nonEngineTarget.projectRoot : fallbackRoot);
  const primaryTargetName = nonEngineTarget?.targetName || targets[0]?.targetName || 'Game';

  const stagedRelativePaths: string[] = [];
  const warnings: string[] = [];
  let totalBytesWritten = 0;
  let totalEntriesWritten = 0;
  let primaryLocresValid = true;
  let roundTripValidated = true;
  let roundTripError: string | undefined;
  let wroteAny = false;
  let normalizedFTextCount = 0;
  let lastLocresVersion: 0 | 1 | 2 | 3 = preferredLocresVersion;

  const georgianRe = /[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/;
  const userCultures = parseCultureList(params.overrideCulture, fallbackCulture || 'en');
  const entryCultures = detectAllSourceCultures(locresEntries.length > 0 ? locresEntries : params.entries, params.targetLang, 'en');
  const discoveredCulturesSet = new Set<string>(entryCultures);

  const primarySiblingCultures = discoverSiblingLocalizationCultures({
    dataDir: params.dataDir,
    projectId: params.projectId,
    gameDir: params.gameDir,
    projectRoot: resolvedProjectRoot,
    targetName: primaryTargetName,
    targetLang: params.targetLang,
  });
  for (const c of primarySiblingCultures) discoveredCulturesSet.add(c);

  let hasLocmeta = detectLocmetaPresence({
    dataDir: params.dataDir,
    projectId: params.projectId,
    gameDir: params.gameDir,
    projectRoot: resolvedProjectRoot,
    targetName: primaryTargetName,
  });

  if (subtitleFileEntries.length > 0) {
    const subStage = stageSubtitleFilesToDir({
      stageRoot: params.stageRoot,
      subtitleEntries: subtitleFileEntries,
      projectRoot: resolvedProjectRoot,
    });
    appendAll(stagedRelativePaths, subStage.stagedRelativePaths);
    appendAll(warnings, subStage.warnings);
  }

  const nonLocresGeorgianCount = uassetEntries.filter((e) => georgianRe.test(e.translatedText)).length;
  if (nonLocresGeorgianCount > 0) {
    warnings.push(
      `Separated ${nonLocresGeorgianCount} Georgian translation(s) originating from DataTable/StringTable/UAsset files from .locres so their keys are not silently dropped.`,
    );
  }

  const replacementCharEntries = params.entries.filter((e) => e.translatedText.includes('\uFFFD')).length;
  if (replacementCharEntries > 0) {
    warnings.push(
      `${replacementCharEntries} translation entry/entries already contain literal U+FFFD (◆?) characters; inspect source encoding before deploying.`,
    );
  }

  const leakedMaskEntries = params.entries.filter((e) => findUnresolvedMaskPlaceholders(e.translatedText).length > 0).length;
  if (leakedMaskEntries > 0) {
    warnings.push(
      `${leakedMaskEntries} translation entry/entries contain unresolved token placeholder(s) (⟦QG_N⟧); these may display corrupted glyphs in-game.`,
    );
  }

  const unbalancedMarkupEntries = params.entries.filter(
    (e) =>
      !isInvisibleOnlyText(e.translatedText) &&
      !hasUnbalancedRichTextTags(e.sourceText) &&
      hasUnbalancedRichTextTags(e.translatedText),
  ).length;
  if (unbalancedMarkupEntries > 0) {
    warnings.push(
      `${unbalancedMarkupEntries} translation entry/entries have unbalanced UE RichText tags (<Tag>...</>); Unreal URichTextBlock can render affected subtitles/UI completely blank.`,
    );
  }

  const invisibleOnlyOverrides = params.entries.filter(
    (e) => e.translatedText.length > 0 && isInvisibleOnlyText(e.translatedText) && !isInvisibleOnlyText(e.sourceText),
  ).length;
  if (invisibleOnlyOverrides > 0) {
    warnings.push(
      `Preserved original source text for ${invisibleOnlyOverrides} whitespace/zero-width-only translation(s) to prevent invisible text in-game.`,
    );
  }

  for (const target of targets) {
    // Skip untouched Engine localization resources so we do not bloat override PAKs needlessly
    const targetHasKa = target.entries.some((e) => georgianRe.test(e.translatedText));
    if (target.isEngineResource && !targetHasKa && targets.length > 1) {
      continue;
    }

    const effectiveRoot = target.isEngineResource ? 'Engine' : resolvedProjectRoot;
    const mappedEntries = target.entries.map((e) => {
      const resolvedId = resolveFTextLocresIdentity({
        namespace: e.namespace,
        key: e.sourceKey,
        assetType: e.assetType,
        sourceKind: e.sourceKind,
      });
      if (resolvedId.normalized) normalizedFTextCount += 1;
      return {
        namespace: resolvedId.namespace,
        key: resolvedId.key,
        sourceStringHash: e.sourceHash ?? 0,
        sourceText: e.sourceText,
        value: isInvisibleOnlyText(e.translatedText) ? e.sourceText : e.translatedText,
      };
    });

    const siblingCultures = discoverSiblingLocalizationCultures({
      dataDir: params.dataDir,
      projectId: params.projectId,
      gameDir: params.gameDir,
      projectRoot: effectiveRoot,
      targetName: target.targetName,
      targetLang: params.targetLang,
    });
    for (const c of siblingCultures) discoveredCulturesSet.add(c);

    // Determine exact cultures to emit
    const culturesToWrite: string[] = [];
    const addUnique = (c: string) => {
      const clean = c.trim();
      if (!clean) return;
      if (!culturesToWrite.some((x) => x.toLowerCase() === clean.toLowerCase())) {
        culturesToWrite.push(clean);
      }
    };

    if (params.strategy === 'override_all') {
      for (const c of userCultures) addUnique(c);
      for (const c of entryCultures) addUnique(c);
      for (const c of siblingCultures) addUnique(c);
      if (culturesToWrite.length === 0) addUnique(target.sourceCulture || 'en');
    } else if (params.strategy === 'selected_cultures') {
      for (const c of userCultures) addUnique(c);
      if (culturesToWrite.length === 0) addUnique(target.sourceCulture || 'en');
    } else if (params.strategy === 'override_existing') {
      addUnique(userCultures[0] || target.sourceCulture || 'en');
    } else if (params.strategy === 'both') {
      for (const c of userCultures) addUnique(c);
      addUnique(params.targetLang);
    } else {
      addUnique(params.targetLang || 'ka');
    }

    let fallbackLocresBin: Buffer | null = null;
    for (const cult of culturesToWrite) {
      let locresBin: Buffer;
      let expectedForRoundTrip = mappedEntries.map((e) => ({
        namespace: e.namespace,
        key: e.key,
        sourceStringHash: e.sourceStringHash,
        value: e.value,
      }));

      // If this culture's original .locres is available on disk/extracted cache, merge into it
      // so per-culture hashes and unrelated original keys are preserved faithfully.
      const originalPath = findOriginalCultureLocresPath({
        dataDir: params.dataDir,
        projectId: params.projectId,
        gameDir: params.gameDir,
        projectRoot: effectiveRoot,
        targetName: target.targetName,
        culture: cult,
        fileName: target.fileName,
      });

      if (originalPath) {
        try {
          const sourceBytes = new Uint8Array(fs.readFileSync(originalPath));
          const merged = mergeTranslationsIntoSourceLocres(sourceBytes, mappedEntries);
          if (merged.unmatchedCount > 0) {
            warnings.push(
              `${cult}/${target.fileName}: ${merged.unmatchedCount} translated key(s) did not exist in the original .locres (e.g. ${merged.unmatchedKeys.slice(0, 3).join(', ')}).`,
            );
          }
          if (merged.skippedInvisibleCount > 0) {
            warnings.push(
              `${cult}/${target.fileName}: skipped ${merged.skippedInvisibleCount} invisible-only override(s) to preserve visible source text.`,
            );
          }
          const targetVersion =
            merged.sourceVersion === 0 ||
            merged.sourceVersion === 1 ||
            merged.sourceVersion === 2 ||
            merged.sourceVersion === 3
              ? merged.sourceVersion
              : preferredLocresVersion;
          lastLocresVersion = targetVersion;
          locresBin = Buffer.from(writeLocresByVersion(merged.entries, targetVersion));
          expectedForRoundTrip = merged.entries;
        } catch (mergeErr) {
          warnings.push(
            `Could not merge into original ${cult}/${target.fileName} (${mergeErr instanceof Error ? mergeErr.message : 'parse error'}); falling back to v${preferredLocresVersion} .locres.`,
          );
          if (!fallbackLocresBin) fallbackLocresBin = Buffer.from(writeLocresByVersion(mappedEntries, preferredLocresVersion));
          locresBin = fallbackLocresBin;
        }
      } else {
        lastLocresVersion = preferredLocresVersion;
        if (!fallbackLocresBin) fallbackLocresBin = Buffer.from(writeLocresByVersion(mappedEntries, preferredLocresVersion));
        locresBin = fallbackLocresBin;
      }

      let preParsedLocres: LocresFile | undefined;
      try {
        preParsedLocres = parseLocres(locresBin);
      } catch {
        // Leave undefined so validateCompiledBuildOutput and verifyLocresRoundTrip report the exact parse error
      }

      const validation = validateCompiledBuildOutput(
        'locres',
        locresBin,
        expectedForRoundTrip.length,
        preParsedLocres,
      );
      if (!validation.valid) primaryLocresValid = false;
      appendAll(warnings, validation.warnings);

      const rt = verifyLocresRoundTrip(new Uint8Array(locresBin), expectedForRoundTrip, preParsedLocres);
      if (!rt.ok) {
        roundTripValidated = false;
        roundTripError = `${cult}/${target.fileName}: ${rt.error || 'round-trip mismatch'}`;
        primaryLocresValid = false;
        warnings.push(`Round-trip validation failed for ${roundTripError}`);
        logger?.error('build:locres:roundtrip', roundTripError, {
          traceId: params.traceId,
          projectId: params.projectId,
          meta: {
            culture: cult,
            fileName: target.fileName,
            locresVersion: lastLocresVersion,
            missingKeys: rt.missingKeys,
            mismatchedValues: rt.mismatchedValues,
            reopenedCount: rt.reopenedCount,
            expectedCount: rt.expectedCount,
          },
        });
      } else {
        if ((rt.unresolvedPlaceholderCount ?? 0) > 0) {
          warnings.push(
            `${cult}/${target.fileName}: round-trip found ${rt.unresolvedPlaceholderCount} string(s) with unresolved ⟦QG_N⟧ placeholder(s).`,
          );
        }
        if ((rt.unbalancedMarkupCount ?? 0) > 0) {
          warnings.push(
            `${cult}/${target.fileName}: round-trip found ${rt.unbalancedMarkupCount} string(s) with unbalanced RichText markup (possible invisible text in UE).`,
          );
        }
        if ((rt.invisibleOnlyCount ?? 0) > 0) {
          warnings.push(
            `${cult}/${target.fileName}: round-trip found ${rt.invisibleOnlyCount} empty/invisible-only string(s).`,
          );
        }
      }

      const relPosix = path.posix.join(
        effectiveRoot,
        'Content',
        'Localization',
        target.targetName,
        cult,
        target.fileName,
      );
      const absOut = assertPathInside(params.stageRoot, path.join(params.stageRoot, relPosix));
      fs.mkdirSync(path.dirname(absOut), { recursive: true });
      fs.writeFileSync(absOut, locresBin);
      stagedRelativePaths.push(relPosix);
      totalBytesWritten += locresBin.byteLength;
      wroteAny = true;
    }

    // Ensure .locmeta is staged for non-engine targets so Unreal and validation recognize the target
    if (!target.isEngineResource) {
      const origLocmeta = findOriginalLocmetaPath({
        dataDir: params.dataDir,
        projectId: params.projectId,
        gameDir: params.gameDir,
        projectRoot: effectiveRoot,
        targetName: target.targetName,
      });
      if (origLocmeta) {
        try {
          const parsedMeta = parseLocmeta(fs.readFileSync(origLocmeta));
          const mergedCultures = Array.from(
            new Set([...parsedMeta.compiledCultures, ...culturesToWrite, (params.targetLang || 'ka').trim()]),
          );
          const metaParams = {
            nativeCulture: parsedMeta.nativeCulture || target.sourceCulture || 'en',
            nativeLocRes:
              parsedMeta.nativeLocRes ||
              `${parsedMeta.nativeCulture || target.sourceCulture || 'en'}/${target.fileName}`,
            compiledCultures: mergedCultures,
          };
          const updatedMetaBin = Buffer.from(
            parsedMeta.version >= 2
              ? writeLocmetaV2({ ...metaParams, isUGC: parsedMeta.isUGC })
              : writeLocmetaV1(metaParams),
          );
          const relMetaPosix = path.posix.join(
            effectiveRoot,
            'Content',
            'Localization',
            target.targetName,
            `${target.targetName}.locmeta`,
          );
          const absMetaOut = assertPathInside(params.stageRoot, path.join(params.stageRoot, relMetaPosix));
          fs.mkdirSync(path.dirname(absMetaOut), { recursive: true });
          fs.writeFileSync(absMetaOut, updatedMetaBin);
          stagedRelativePaths.push(relMetaPosix);
          hasLocmeta = true;
        } catch (metaStageErr) {
          warnings.push(
            `Could not update ${target.targetName}.locmeta: ${metaStageErr instanceof Error ? metaStageErr.message : String(metaStageErr)}`,
          );
        }
      } else {
        try {
          const nativeCulture = target.sourceCulture || 'en';
          const metaParams = {
            nativeCulture,
            nativeLocRes: `${nativeCulture}/${target.fileName}`,
            compiledCultures: culturesToWrite.length > 0 ? culturesToWrite : [nativeCulture],
          };
          const newMetaBin = Buffer.from(writeLocmetaV1(metaParams));
          const relMetaPosix = path.posix.join(
            effectiveRoot,
            'Content',
            'Localization',
            target.targetName,
            `${target.targetName}.locmeta`,
          );
          const absMetaOut = assertPathInside(params.stageRoot, path.join(params.stageRoot, relMetaPosix));
          fs.mkdirSync(path.dirname(absMetaOut), { recursive: true });
          fs.writeFileSync(absMetaOut, newMetaBin);
          stagedRelativePaths.push(relMetaPosix);
          hasLocmeta = true;
        } catch (synthErr) {
          warnings.push(
            `Could not synthesize ${target.targetName}.locmeta: ${synthErr instanceof Error ? synthErr.message : String(synthErr)}`,
          );
        }
      }
    }

    totalEntriesWritten += target.entries.length;
  }

  // Fallback safeguard if no .locres target was emitted and no subtitle files were staged
  if (!wroteAny && stagedRelativePaths.length === 0) {
    const emptyBin = Buffer.from(writeLocresOptimizedV3([]));
    const cult = params.strategy === 'new_culture' ? params.targetLang || 'ka' : userCultures[0] || 'en';
    const relPosix = path.posix.join(resolvedProjectRoot, 'Content', 'Localization', 'Game', cult, 'Game.locres');
    const absOut = assertPathInside(params.stageRoot, path.join(params.stageRoot, relPosix));
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    fs.writeFileSync(absOut, emptyBin);
    stagedRelativePaths.push(relPosix);
    totalBytesWritten = emptyBin.byteLength;
    primaryLocresValid = false;
  }

  logger?.info('build:locres:staged', `Staged ${stagedRelativePaths.length} localization file(s) (v${lastLocresVersion}, ${totalEntriesWritten} entries, ${totalBytesWritten} bytes)`, {
    traceId: params.traceId,
    projectId: params.projectId,
    counts: {
      targets: targets.length,
      totalEntriesWritten,
      totalBytesWritten,
      normalizedFTextCount,
      stagedFiles: stagedRelativePaths.length,
    },
    meta: {
      projectRoot: resolvedProjectRoot,
      primaryTargetName,
      locresVersion: lastLocresVersion,
      hasLocmeta,
      primaryLocresValid,
      roundTripValidated,
      stagedRelativePaths,
      detectedCultures: Array.from(discoveredCulturesSet),
    },
  });

  return {
    projectRoot: resolvedProjectRoot,
    primaryTargetName,
    stagedRelativePaths,
    totalBytesWritten,
    totalEntriesWritten,
    primaryLocresValid,
    detectedCultures: Array.from(discoveredCulturesSet),
    hasLocmeta,
    roundTripValidated,
    roundTripError,
    locresVersion: lastLocresVersion,
    normalizedFTextCount,
    warnings: Array.from(new Set(warnings)),
  };
}

/**
 * Safely resolves the relative target install subdirectory inside a game folder.
 */
export function resolveGameLocalizationInstallPath(
  gameDir: string,
  explicitPath: string | undefined,
  format: string,
  targetLang = 'ka',
  locTargetName = 'Game',
): string {
  if (explicitPath && explicitPath.trim().length > 0) {
    const trimmed = explicitPath.trim();
    if (isAbsoluteFsPath(trimmed)) {
      const inferred = inferUnrealRootFromModsPath(trimmed);
      if (inferred && gameDir?.trim()) {
        const rel = path.relative(path.resolve(gameDir), path.resolve(inferred.modsDir));
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
          return rel;
        }
      }
      return inferred ? inferred.modsDir : trimmed;
    }
    return trimmed;
  }
  const effectiveRoot = resolveEffectiveUnrealGameRoot(gameDir);
  if (!effectiveRoot || !fs.existsSync(effectiveRoot)) return '';

  const diskRoot = detectUnrealProjectRootFromGameDir(effectiveRoot);
  if (diskRoot) {
    if (format === 'pak') {
      return path.join(diskRoot, 'Content', 'Paks', '~mods');
    }
    return path.join(diskRoot, 'Content', 'Localization', locTargetName, targetLang);
  }

  try {
    const directPaks = path.join(effectiveRoot, 'Content', 'Paks');
    if (fs.existsSync(directPaks) && fs.statSync(directPaks).isDirectory()) {
      return format === 'pak'
        ? path.join('Content', 'Paks', '~mods')
        : path.join('Content', 'Localization', locTargetName, targetLang);
    }
  } catch {
    return '';
  }

  return '';
}

/**
 * Compiles a real localized output package on disk (.locres binary, .po, .csv, or .json).
 */
export function buildRealPatchToDisk(params: {
  projectId: string;
  buildsRoot: string;
  entries: TranslationEntry[];
  format: 'locres' | 'po' | 'csv' | 'json';
  dryRun: boolean;
  targetLang: string;
  fonts?: GameFontAsset[];
  userFonts?: UserFontItem[];
  project?: GameProject | null;
  cultureActivationStrategy?: CultureActivationStrategy;
  overrideCulture?: string;
}): BuildHistoryEntry {
  const buildId = `bld_${Date.now()}`;
  const outDir = path.join(params.buildsRoot, params.projectId, buildId);
  const warnings: string[] = [];

  const translatedCount = params.entries.filter((e) => e.translatedText.trim().length > 0).length;
  const georgianEntriesCount = params.entries.filter((e) => /[\u10A0-\u10FF\u1C90-\u1CBF]/.test(e.translatedText)).length;
  const textCoveragePct =
    params.entries.length > 0 ? Math.round((translatedCount / params.entries.length) * 100) : 0;

  const { fileName, bytes } = compilePatchPayloadBytes(params.entries, params.format, params.targetLang);
  const outputBuffer = Buffer.from(bytes);
  const validation = validateCompiledBuildOutput(params.format, outputBuffer, params.entries.length);
  appendAll(warnings, validation.warnings);

  const fonts = params.fonts ?? [];
  const userFonts = params.userFonts ?? [];
  const fontCoveragePct = computeFontCoveragePct(fonts, userFonts);
  const strategy: CultureActivationStrategy = params.cultureActivationStrategy || 'override_all';
  const detectedSourceCultures = detectAllSourceCultures(params.entries, params.targetLang, 'en');
  const overrideCult = (params.overrideCulture || detectedSourceCultures.join(', ') || 'en').trim() || 'en';
  const diskRoot = detectUnrealProjectRootFromGameDir(params.project?.gameDir);
  const fallbackRoot = diskRoot || determineProjectRootPrefix(params.project, fonts);
  const targets = detectLocalizationTargetsFromEntries(params.entries, fallbackRoot, overrideCult);
  const primaryTarget = targets.find((t) => !t.isEngineResource) ?? targets[0];
  const resolvedRoot =
    diskRoot || (primaryTarget && primaryTarget.projectRoot !== 'Engine' ? primaryTarget.projectRoot : fallbackRoot);

  const extraIniHints = inspectGameLocalizationIniHints({
    gameDir: params.project?.gameDir,
    projectRoot: resolvedRoot,
    projectId: params.projectId,
  });

  const localizationDiagnosis = diagnoseLocalizationActivation({
    project: params.project,
    targetCulture: params.targetLang,
    locresBytesWritten: outputBuffer.byteLength,
    locresEntriesWritten: params.entries.length,
    georgianEntriesCount,
    pakMountPoint: '../../../',
    fonts,
    projectRootPrefix: resolvedRoot,
    localizationTargetName: primaryTarget?.targetName || 'Game',
    cultureActivationStrategy: strategy,
    overrideCulture: overrideCult,
    extraIniHints,
  });
  const fontDiagnosis = diagnoseFontRendering({
    fonts,
    replacements: [],
    userFonts,
    dryRun: params.dryRun,
  });

  if (fonts.some((f) => Boolean(f.replacementFontId))) {
    warnings.push('Assigned font replacements are packaged inside .pak builds; loose localization files do not carry Unreal font assets.');
  }

  const outFile = path.join(outDir, fileName);

  if (!params.dryRun) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outFile, outputBuffer);
    const manifest = {
      buildId,
      projectId: params.projectId,
      format: params.format,
      fileName,
      sizeBytes: outputBuffer.byteLength,
      sha256: crypto.createHash('sha256').update(outputBuffer).digest('hex'),
      validationPassed: validation.valid,
      localizationDiagnosis,
      fontDiagnosis,
      createdAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(outDir, 'build-manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');
  } else {
    warnings.push('Dry Run mode: output validated in memory, no files written to disk.');
  }

  return {
    id: buildId,
    projectId: params.projectId,
    version: '1.0.0',
    builtAt: new Date().toISOString(),
    outputPath: outFile,
    outputDir: outDir,
    sizeBytes: outputBuffer.byteLength,
    dryRun: params.dryRun,
    textCoveragePct,
    fontCoveragePct,
    audioCoveragePct: null,
    status: !validation.valid ? 'blocked' : warnings.length > 0 ? 'warning' : 'success',
    filesCreated: [fileName],
    warnings,
    outputFormat: params.format,
    isTestBuild: false,
    validationPassed: validation.valid,
    localizationDiagnosis,
    fontDiagnosis,
  };
}

/**
 * Compiles a real isolated Test Build at ANY workflow stage (even 5% translated),
 * cleanly preserving untranslated & errored strings using their original sourceText.
 */
export async function createTestBuildToDisk(params: {
  projectId: string;
  projectName: string;
  testBuildsRoot: string;
  toolsDir: string;
  entries: TranslationEntry[];
  config: TestBuildConfig;
  targetLang: string;
  existingBuildsCount: number;
  spawnEnv?: NodeJS.ProcessEnv;
  dataDir?: string;
  gameDir?: string;
  targetModsDir?: string;
  fonts?: GameFontAsset[];
  db?: QartuDatabase;
  project?: GameProject | null;
}): Promise<BuildHistoryEntry> {
  const effectiveGameDir = resolveEffectiveUnrealGameRoot(params.gameDir, params.targetModsDir ?? params.config.targetModsDir);
  const testBuildNumber = params.existingBuildsCount + 1;
  const buildId = `test_bld_${testBuildNumber}_${Date.now()}`;
  const outDir = path.join(params.testBuildsRoot, params.projectId, `build_${testBuildNumber}_${Date.now()}`);

  const plan = prepareTestBuildEntries(params.entries, params.config);
  const warnings = [...plan.warnings];
  const fonts = params.fonts ?? (params.db ? params.db.getFonts(params.projectId) : []);
  const userFonts = params.db ? params.db.getUserFonts(params.projectId) : [];
  const fontCoveragePct = computeFontCoveragePct(fonts, userFonts);
  const georgianEntriesCount = plan.compiledEntries.filter((e) =>
    /[\u10A0-\u10FF\u1C90-\u1CBF]/.test(e.translatedText),
  ).length;

  if (params.config.format === 'pak') {
    const paddedNum = String(testBuildNumber).padStart(4, '0');
    const planDualRouted = applyDualRoutingToBuildEntries(plan.compiledEntries);
    const effectiveCompiledEntries = planDualRouted.entries;
    if (planDualRouted.syncedToUassetCount > 0 || planDualRouted.syncedToLocresCount > 0) {
      warnings.push(
        `Dual-routed translations: synced ${planDualRouted.syncedToUassetCount} DataTable/UAsset line(s) from .locres and ${planDualRouted.syncedToLocresCount} .locres line(s) from DataTables.`,
      );
    }

    const effectiveGeorgianEntriesCount = effectiveCompiledEntries.filter((e) =>
      /[\u10A0-\u10FF\u1C90-\u1CBF]/.test(e.translatedText),
    ).length;

    const strategy: CultureActivationStrategy = params.config.cultureActivationStrategy || 'override_all';
    const detectedSourceCultures = detectAllSourceCultures(effectiveCompiledEntries, params.targetLang, 'en');
    const overrideCult = (params.config.overrideCulture || detectedSourceCultures.join(', ') || 'en').trim() || 'en';
    const stageRoot = path.join(outDir, 'stage');

    const testTraceId = createTraceId('test_bld');
    const rawBasePakVersion = detectBasePakVersionFromGameDir(effectiveGameDir);
    const detectedMountPoint = await detectBasePakMountPoint(effectiveGameDir, params.toolsDir, params.spawnEnv);
    const testBuildProfile = detectUeBuildStrategyProfile({
      gameDir: effectiveGameDir,
      gameName: params.projectName,
      engineVersion: params.project?.engineVersion,
      basePakVersion: rawBasePakVersion,
      mountPoint: detectedMountPoint,
      containers: params.project?.adaptivePlan?.containers,
      hasGameLocres: effectiveCompiledEntries.some(
        (e) => e.assetType === 'locres' && e.ownership !== 'engine' && e.ownership !== 'engine_plugin',
      ),
      blueprintEntryCount: effectiveCompiledEntries.filter(
        (e) => e.assetType === 'uasset' && (e.sourceKind === 'ftext' || e.parserUsed === 'QartuUeHelper'),
      ).length,
      antiCheatDetected: params.project?.antiCheatDetected,
      antiCheatName: params.project?.antiCheatName,
    });
    const basePakVersion = testBuildProfile.recommendedPakVersion || rawBasePakVersion;
    const pakFileName = resolveRecommendedPakFileName({
      profile: testBuildProfile,
      projectName: params.projectName,
      targetLang: params.targetLang,
      isTestBuild: true,
      testBuildNumber,
    });
    const pakOutPath = path.join(outDir, pakFileName);

    appendAll(warnings, testBuildProfile.blockers);
    if (testBuildProfile.hasSfpaksCache || testBuildProfile.requiresSignatureBypass || testBuildProfile.customLocalizationContainers.length > 0) {
      appendAll(warnings, testBuildProfile.notes);
    }

    const stagedLoc = stageLocalizationTargetsToDir({
      stageRoot,
      entries: effectiveCompiledEntries,
      project: params.project,
      fonts,
      gameDir: effectiveGameDir,
      dataDir: params.dataDir,
      projectId: params.projectId,
      targetLang: params.targetLang,
      strategy,
      overrideCulture: overrideCult,
      basePakVersion,
      traceId: testTraceId,
    });
    appendAll(warnings, stagedLoc.warnings);

    const { uassetEntries: testUassetEntries } = partitionEntriesByBuildTarget(effectiveCompiledEntries);
    const stagedUassets = await stageNonLocresUassetTargetsToDir({
      stageRoot,
      outDir,
      uassetEntries: testUassetEntries,
      projectRoot: stagedLoc.projectRoot,
      toolsDir: params.toolsDir,
      gameDir: effectiveGameDir,
      dataDir: params.dataDir,
      projectId: params.projectId,
      aesKey: (params.project as { aesKey?: string } | null | undefined)?.aesKey,
      spawnEnv: params.spawnEnv,
    });
    appendAll(warnings, stagedUassets.warnings);

    const testProjectTexts = plan.compiledEntries
      .map((e) => (e.translatedText || '').trim())
      .filter((t) => t.length > 0 && !isInvisibleOnlyText(t));

    let fontReplacements: FontBuildManifestEntry[] = [];
    let stagedFontFiles: string[] = [];
    if (fonts.length > 0 && params.db && params.dataDir) {
      const rebuilt = await rebuildAssignedFontsForBuild({
        dataDir: params.dataDir,
        toolsDir: params.toolsDir,
        stageDir: stageRoot,
        gameDir: effectiveGameDir,
        projectId: params.projectId,
        fonts,
        db: params.db,
        project: params.project,
        projectRootPrefix: stagedLoc.projectRoot,
        projectTexts: testProjectTexts,
        syncEngineFontFaces: true,
      });
      fontReplacements = rebuilt.replacements;
      stagedFontFiles = rebuilt.stagedRelativeFiles;
      appendAll(warnings, rebuilt.warnings);
    }

    const runningProc = await detectRunningGameProcess(effectiveGameDir);
    if (runningProc.running && runningProc.processName) {
      warnings.push(
        `Game process "${runningProc.processName}" appears to be running. Close the game before copying the patch into ~mods to avoid file locks.`,
      );
    }

    const effectiveMountPoint = testBuildProfile.mountPoint || detectedMountPoint;
    const packRes = await packArchive({
      inputDir: stageRoot,
      outputPakPath: pakOutPath,
      toolsDir: params.toolsDir,
      version: basePakVersion,
      mountPoint: effectiveMountPoint,
      jobId: `test_pack_${buildId}`,
      spawnEnv: params.spawnEnv,
    });

    if (!packRes.ok) {
      throw new Error(
        packRes.error ||
          'RePak could not pack the Test Build .pak archive. Install RePak or choose loose .locres format.',
      );
    }

    const hasModifiedNonLocresAssets = stagedUassets.stagedRelativePaths.length > 0 || stagedFontFiles.length > 0;
    const gameUsesIoStore =
      testBuildProfile.hasIoStore || detectGameUsesIoStore(effectiveGameDir, params.targetModsDir ?? params.config.targetModsDir);
    if (gameUsesIoStore && hasModifiedNonLocresAssets) {
      const utocOutPath = pakOutPath.replace(/\.pak$/i, '.utoc');
      const ioRes = await packIoStoreArchive({
        inputPath: stageRoot,
        outputUtocPath: utocOutPath,
        toolsDir: params.toolsDir,
        ueVersion: testBuildProfile.recommendedRetocVersion,
        aesKey: (params.project as { aesKey?: string } | null | undefined)?.aesKey,
        jobId: `test_iostore_${buildId}`,
        spawnEnv: params.spawnEnv,
      });
      if (ioRes.ok) {
        getAppLogger()?.info('build:test:iostore', `Generated IoStore companion pair for test build ${paddedNum}`, {
          traceId: testTraceId,
          projectId: params.projectId,
          meta: { utocOutPath, ueVersion: testBuildProfile.recommendedRetocVersion },
        });
      } else {
        warnings.push(
          `IoStore (.utoc/.ucas) packing skipped/failed (${ioRes.error}). Modified Zen .uasset/font overrides may not load until Retoc (${testBuildProfile.recommendedRetocVersion ?? 'UE5_X'}) is installed.`,
        );
      }
    }

    const companionFiles = collectBuildDeployableArtifacts({
      id: buildId,
      projectId: params.projectId,
      version: `test-${testBuildNumber}`,
      builtAt: '',
      outputPath: pakOutPath,
      outputDir: outDir,
      sizeBytes: 0,
      dryRun: false,
      textCoveragePct: 0,
      fontCoveragePct: null,
      audioCoveragePct: null,
      status: 'success',
      filesCreated: [pakFileName],
      warnings: [],
      outputFormat: 'pak',
    }).map((f) => path.basename(f));

    if (gameUsesIoStore) {
      const hasUtoc = companionFiles.some((f) => f.toLowerCase().endsWith('.utoc'));
      if (!hasUtoc && !hasModifiedNonLocresAssets) {
        warnings.push(
          'Game ships IoStore (.utoc/.ucas) base archives. Pure .locres localization loads cleanly via _P.pak.',
        );
      }
    }

    const expectedStagedFiles = [
      ...stagedLoc.stagedRelativePaths,
      ...stagedUassets.stagedRelativePaths,
      ...stagedFontFiles,
    ];
    const pakVerification = await verifyPackedArchiveIndex({
      pakPath: pakOutPath,
      toolsDir: params.toolsDir,
      expectedPaths: expectedStagedFiles,
      projectRoot: stagedLoc.projectRoot,
      jobId: `verify_test_${buildId}`,
      spawnEnv: params.spawnEnv,
    });
    const pakParity = buildPakParityReport({
      projectRoot: stagedLoc.projectRoot,
      pakPaths: pakVerification.allPaths ?? expectedStagedFiles,
      fonts,
      fontReplacements,
      expectedStagedPaths: expectedStagedFiles,
      projectTexts: testProjectTexts,
    });
    pakVerification.duplicateBinaryGroups = detectDuplicateFontBinaries(fontReplacements);
    pakVerification.pakParity = pakParity;
    try {
      fs.writeFileSync(path.join(outDir, 'pak-parity-report.json'), JSON.stringify(pakParity, null, 2), 'utf-8');
    } catch {
      // Non-fatal if report file cannot be persisted
    }
    appendAll(warnings, pakParity.warnings);
    appendAll(warnings, pakParity.failureReasons);
    if (pakVerification.duplicatePaths.length > 0) {
      warnings.push(`PAK index contains ${pakVerification.duplicatePaths.length} duplicate path(s).`);
    }
    if (pakVerification.unexpectedRoots.length > 0) {
      warnings.push(`PAK index contains unexpected top-level root(s): ${pakVerification.unexpectedRoots.join(', ')}`);
    }
    if (pakVerification.missingExpectedPaths.length > 0) {
      warnings.push(`PAK index is missing ${pakVerification.missingExpectedPaths.length} expected staged file(s).`);
    }

    const pakSize = companionFiles.reduce((sum, name) => {
      try {
        return sum + fs.statSync(path.join(outDir, name)).size;
      } catch {
        return sum;
      }
    }, 0);
    const extraIniHints = inspectGameLocalizationIniHints({
      gameDir: effectiveGameDir,
      projectRoot: stagedLoc.projectRoot,
      dataDir: params.dataDir,
      projectId: params.projectId,
    });
    const localizationDiagnosis = diagnoseLocalizationActivation({
      project: params.project,
      targetCulture: params.targetLang,
      locresBytesWritten: stagedLoc.totalBytesWritten,
      locresEntriesWritten: stagedLoc.totalEntriesWritten,
      georgianEntriesCount: effectiveGeorgianEntriesCount,
      pakMountPoint: pakVerification.mountPoint || detectedMountPoint,
      pakPath: pakOutPath,
      pakVersion: pakVerification.pakVersion || basePakVersion,
      fonts,
      projectRootPrefix: stagedLoc.projectRoot,
      localizationTargetName: stagedLoc.primaryTargetName,
      stagedLocresPaths: stagedLoc.stagedRelativePaths,
      detectedCultures: stagedLoc.detectedCultures,
      hasLocmeta: stagedLoc.hasLocmeta,
      roundTripValidated: stagedLoc.roundTripValidated,
      roundTripError: stagedLoc.roundTripError,
      pakVerification,
      inGameVerified: false,
      cultureActivationStrategy: strategy,
      overrideCulture: overrideCult,
      extraIniHints,
    });
    const fontDiagnosis = diagnoseFontRendering({
      fonts,
      replacements: fontReplacements,
      userFonts,
      pakVerification,
      dryRun: false,
    });
    appendAll(warnings, fontDiagnosis.warningsEn);

    const translatedUassetCount = testUassetEntries.filter(
      (e) =>
        !isInvisibleOnlyText(e.translatedText) &&
        (/[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/.test(e.translatedText) || e.translatedText !== e.sourceText),
    ).length;
    const missingUassetInPak = pakVerification.missingExpectedPaths.filter((p) => /\.(uasset|uexp)$/i.test(p));
    const dataTableInPakCount = pakVerification.dataTablePaths?.length ?? 0;
    const dataTableValidationPassed =
      translatedUassetCount === 0 ||
      (stagedUassets.updatedCount > 0 &&
        stagedUassets.failedFilesCount === 0 &&
        (!pakVerification.reopened || (dataTableInPakCount > 0 && missingUassetInPak.length === 0))) ||
      (stagedLoc.totalEntriesWritten > 0 && stagedLoc.primaryLocresValid && stagedUassets.updatedCount === 0);
    if (!dataTableValidationPassed) {
      warnings.push(
        `DataTable/UAsset validation failed: ${translatedUassetCount} translated DataTable entry/entries exist, updated=${stagedUassets.updatedCount}, failedFiles=${stagedUassets.failedFilesCount}, packedDataTableFiles=${dataTableInPakCount}. Subtitles or dialogue may remain untranslated/invisible in-game.`,
      );
    }

    const pakIndexOk =
      !pakVerification.reopened ||
      (pakVerification.duplicatePaths.length === 0 &&
        pakVerification.missingExpectedPaths.length === 0);
    const validationPassed =
      stagedLoc.primaryLocresValid &&
      stagedLoc.roundTripValidated &&
      dataTableValidationPassed &&
      pakSize > 0 &&
      pakIndexOk;

    const validationFailureReasons = validationPassed
      ? []
      : collectBuildValidationFailureReasons({
          stagedLoc,
          dataTableValidationPassed,
          translatedUassetCount,
          stagedUassets,
          pakSize,
          pakVerification,
          pakIndexOk,
        });
    if (validationFailureReasons.length > 0) {
      appendAll(warnings, validationFailureReasons);
      getAppLogger()?.error('build:test:validation', `Test build validation failed: ${validationFailureReasons.join(' | ')}`, {
        traceId: testTraceId,
        projectId: params.projectId,
        jobId: buildId,
        meta: {
          validationFailureReasons,
          pakSize,
          pakIndexOk,
          dataTableValidationPassed,
          locresVersion: stagedLoc.locresVersion,
          normalizedFTextCount: stagedLoc.normalizedFTextCount,
          stagedLocPrimaryValid: stagedLoc.primaryLocresValid,
          roundTripValidated: stagedLoc.roundTripValidated,
          roundTripError: stagedLoc.roundTripError,
          pakVerification,
        },
      });
    } else {
      getAppLogger()?.info('build:test:complete', `Test build ${testBuildNumber} validated (${pakSize} bytes, locres v${stagedLoc.locresVersion})`, {
        traceId: testTraceId,
        projectId: params.projectId,
        jobId: buildId,
      });
    }

    const manifest = {
      buildId,
      isTestBuild: true,
      testBuildNumber,
      workflowStage: params.config.workflowStage ?? 'translate',
      projectId: params.projectId,
      format: 'pak',
      fileName: pakFileName,
      sizeBytes: pakSize,
      sha256: sha256File(pakOutPath),
      pakVersion: pakVerification.pakVersion || basePakVersion,
      locresVersion: stagedLoc.locresVersion,
      normalizedFTextCount: stagedLoc.normalizedFTextCount,
      buildStrategy: testBuildProfile,
      includedCount: plan.includedCount,
      excludedCount: plan.excludedCount,
      untranslatedPreservedCount: plan.untranslatedPreservedCount,
      errorSkippedCount: plan.errorSkippedCount,
      stagedFiles: expectedStagedFiles,
      fontReplacements,
      pakParity,
      pakParityPassed: pakParity.fontParityPassed,
      dataTableVerification: {
        translatedUassetCount,
        updatedCount: stagedUassets.updatedCount,
        expectedFilesCount: stagedUassets.expectedFilesCount,
        failedFilesCount: stagedUassets.failedFilesCount,
        stagedFiles: stagedUassets.stagedRelativePaths,
        packedFilesCount: dataTableInPakCount,
        syncedFromLocresCount: planDualRouted.syncedToUassetCount,
        syncedToLocresCount: planDualRouted.syncedToLocresCount,
        passed: dataTableValidationPassed,
      },
      pakVerification,
      localizationDiagnosis,
      fontDiagnosis,
      validationPassed,
      validationFailureReasons,
      validationDetails: {
        primaryLocresValid: stagedLoc.primaryLocresValid,
        roundTripValidated: stagedLoc.roundTripValidated,
        roundTripError: stagedLoc.roundTripError,
        dataTableValidationPassed,
        pakSizePositive: pakSize > 0,
        pakIndexOk,
      },
      createdAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(outDir, 'test-build-manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');

    return {
      id: buildId,
      projectId: params.projectId,
      version: `test-${testBuildNumber}`,
      builtAt: manifest.createdAt,
      outputPath: pakOutPath,
      outputDir: outDir,
      sizeBytes: pakSize,
      dryRun: false,
      textCoveragePct: plan.textCoveragePct,
      fontCoveragePct,
      audioCoveragePct: null,
      status: !manifest.validationPassed ? 'blocked' : warnings.length > 0 ? 'warning' : 'success',
      filesCreated: companionFiles,
      warnings,
      outputFormat: 'pak',
      isTestBuild: true,
      testBuildNumber,
      workflowStage: params.config.workflowStage ?? 'translate',
      includedCount: plan.includedCount,
      excludedCount: plan.excludedCount,
      untranslatedPreservedCount: plan.untranslatedPreservedCount,
      errorSkippedCount: plan.errorSkippedCount,
      validationPassed: manifest.validationPassed,
      validationFailureReasons,
      fontReplacements,
      localizationDiagnosis,
      fontDiagnosis,
    };
  }

  const fmt = params.config.format;
  const { fileName, bytes } = compilePatchPayloadBytes(plan.compiledEntries, fmt, params.targetLang);
  const outputBuffer = Buffer.from(bytes);
  const validation = validateCompiledBuildOutput(fmt, outputBuffer, plan.compiledEntries.length);
  appendAll(warnings, validation.warnings);

  const { uassetEntries: looseUassetEntries } = partitionEntriesByBuildTarget(plan.compiledEntries);
  const looseNonLocresKa = looseUassetEntries.filter((e) =>
    /[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/.test(e.translatedText),
  ).length;
  if (looseNonLocresKa > 0) {
    warnings.push(
      `Included ${looseNonLocresKa} DataTable/StringTable/UAsset translation(s) in loose ${fileName}; Unreal Engine requires rebuilding the source .uasset/.uexp inside a .pak if dialogue/subtitles are stored outside .locres.`,
    );
  }

  if (fonts.some((f) => Boolean(f.replacementFontId))) {
    warnings.push('Assigned font replacements are packaged inside .pak Test Builds; loose localization files only test text.');
  }

  const looseStrategy: CultureActivationStrategy = params.config.cultureActivationStrategy || 'override_all';
  const looseDetectedCultures = detectAllSourceCultures(plan.compiledEntries, params.targetLang, 'en');
  const looseOverrideCult = (params.config.overrideCulture || looseDetectedCultures.join(', ') || 'en').trim() || 'en';
  const looseDiskRoot = detectUnrealProjectRootFromGameDir(effectiveGameDir);
  const looseFallbackRoot = looseDiskRoot || determineProjectRootPrefix(params.project, fonts);
  const looseTargets = detectLocalizationTargetsFromEntries(plan.compiledEntries, looseFallbackRoot, looseOverrideCult);
  const loosePrimaryTarget = looseTargets.find((t) => !t.isEngineResource) ?? looseTargets[0];
  const looseRoot =
    looseDiskRoot ||
    (loosePrimaryTarget && loosePrimaryTarget.projectRoot !== 'Engine'
      ? loosePrimaryTarget.projectRoot
      : looseFallbackRoot);

  const looseIniHints = inspectGameLocalizationIniHints({
    gameDir: effectiveGameDir,
    projectRoot: looseRoot,
    dataDir: params.dataDir,
    projectId: params.projectId,
  });

  const localizationDiagnosis = diagnoseLocalizationActivation({
    project: params.project,
    targetCulture: params.targetLang,
    locresBytesWritten: outputBuffer.byteLength,
    locresEntriesWritten: plan.compiledEntries.length,
    georgianEntriesCount,
    pakMountPoint: '../../../',
    fonts,
    projectRootPrefix: looseRoot,
    localizationTargetName: loosePrimaryTarget?.targetName || 'Game',
    cultureActivationStrategy: looseStrategy,
    overrideCulture: looseOverrideCult,
    extraIniHints: looseIniHints,
  });
  const fontDiagnosis = diagnoseFontRendering({
    fonts,
    replacements: [],
    userFonts,
    dryRun: false,
  });

  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, fileName);
  fs.writeFileSync(outFile, outputBuffer);

  const createdAt = new Date().toISOString();
  const manifest = {
    buildId,
    isTestBuild: true,
    testBuildNumber,
    workflowStage: params.config.workflowStage ?? 'translate',
    projectId: params.projectId,
    format: fmt,
    fileName,
    sizeBytes: outputBuffer.byteLength,
    sha256: crypto.createHash('sha256').update(outputBuffer).digest('hex'),
    includedCount: plan.includedCount,
    excludedCount: plan.excludedCount,
    untranslatedPreservedCount: plan.untranslatedPreservedCount,
    errorSkippedCount: plan.errorSkippedCount,
    localizationDiagnosis,
    fontDiagnosis,
    validationPassed: validation.valid,
    createdAt,
  };
  fs.writeFileSync(path.join(outDir, 'test-build-manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');

  return {
    id: buildId,
    projectId: params.projectId,
    version: `test-${testBuildNumber}`,
    builtAt: createdAt,
    outputPath: outFile,
    outputDir: outDir,
    sizeBytes: outputBuffer.byteLength,
    dryRun: false,
    textCoveragePct: plan.textCoveragePct,
    fontCoveragePct,
    audioCoveragePct: null,
    status: !validation.valid ? 'blocked' : warnings.length > 0 ? 'warning' : 'success',
    filesCreated: [fileName],
    warnings,
    outputFormat: fmt,
    isTestBuild: true,
    testBuildNumber,
    workflowStage: params.config.workflowStage ?? 'translate',
    includedCount: plan.includedCount,
    excludedCount: plan.excludedCount,
    untranslatedPreservedCount: plan.untranslatedPreservedCount,
    errorSkippedCount: plan.errorSkippedCount,
    validationPassed: validation.valid,
    localizationDiagnosis,
    fontDiagnosis,
  };
}

/**
 * Compiles a real Unreal Engine ~mods .pak patch archive using staged Game.locres + rebuilt Fonts + RePak.
 */
export async function buildPakPatchToDisk(params: {
  projectId: string;
  projectName: string;
  buildsRoot: string;
  toolsDir: string;
  entries: TranslationEntry[];
  dryRun: boolean;
  targetLang: string;
  spawnEnv?: NodeJS.ProcessEnv;
  dataDir?: string;
  gameDir?: string;
  targetModsDir?: string;
  fonts?: GameFontAsset[];
  db?: QartuDatabase;
  project?: GameProject | null;
  cultureActivationStrategy?: CultureActivationStrategy;
  overrideCulture?: string;
}): Promise<BuildHistoryEntry> {
  const effectiveGameDir = resolveEffectiveUnrealGameRoot(params.gameDir, params.targetModsDir);
  const buildId = `bld_${Date.now()}`;
  const outDir = path.join(params.buildsRoot, params.projectId, buildId);
  const rawBasePakVersion = detectBasePakVersionFromGameDir(effectiveGameDir);
  const buildProfile = detectUeBuildStrategyProfile({
    gameDir: effectiveGameDir,
    gameName: params.projectName,
    engineVersion: params.project?.engineVersion,
    basePakVersion: rawBasePakVersion,
    containers: params.project?.adaptivePlan?.containers,
    hasGameLocres: params.entries.some(
      (e) => e.assetType === 'locres' && e.ownership !== 'engine' && e.ownership !== 'engine_plugin',
    ),
    blueprintEntryCount: params.entries.filter(
      (e) => e.assetType === 'uasset' && (e.sourceKind === 'ftext' || e.parserUsed === 'QartuUeHelper'),
    ).length,
    antiCheatDetected: params.project?.antiCheatDetected,
    antiCheatName: params.project?.antiCheatName,
  });
  const pakFileName = resolveRecommendedPakFileName({
    profile: buildProfile,
    projectName: params.projectName,
    targetLang: params.targetLang,
  });
  const pakOutPath = path.join(outDir, pakFileName);

  const translatedCount = params.entries.filter((e) => e.translatedText.trim().length > 0).length;
  const georgianEntriesCount = params.entries.filter((e) => /[\u10A0-\u10FF\u1C90-\u1CBF]/.test(e.translatedText)).length;
  const textCoveragePct =
    params.entries.length > 0 ? Math.round((translatedCount / params.entries.length) * 100) : 0;

  const fonts = params.fonts ?? (params.db ? params.db.getFonts(params.projectId) : []);
  const userFonts = params.db ? params.db.getUserFonts(params.projectId) : [];
  const fontCoveragePct = computeFontCoveragePct(fonts, userFonts);

  const strategy: CultureActivationStrategy = params.cultureActivationStrategy || 'override_all';
  const detectedSourceCultures = detectAllSourceCultures(params.entries, params.targetLang, 'en');
  const overrideCult = (params.overrideCulture || detectedSourceCultures.join(', ') || 'en').trim() || 'en';
  const diskRoot = detectUnrealProjectRootFromGameDir(effectiveGameDir);
  const fallbackRoot = diskRoot || determineProjectRootPrefix(params.project, fonts);
  const detectedTargets = detectLocalizationTargetsFromEntries(params.entries, fallbackRoot, overrideCult);
  const primaryTarget = detectedTargets.find((t) => !t.isEngineResource) ?? detectedTargets[0];
  const resolvedRoot =
    diskRoot || (primaryTarget && primaryTarget.projectRoot !== 'Engine' ? primaryTarget.projectRoot : fallbackRoot);
  const basePakVersion = buildProfile.recommendedPakVersion || rawBasePakVersion;

  if (params.dryRun) {
    const locresBin = Buffer.from(
      writeLocresOptimizedV3(
        params.entries.map((e) => ({
          namespace: e.namespace ?? '',
          key: e.sourceKey,
          sourceStringHash: e.sourceHash ?? 0,
          sourceText: e.sourceText,
          value: e.translatedText.trim() || e.sourceText,
        })),
      ),
    );
    const dryRunIniHints = inspectGameLocalizationIniHints({
      gameDir: effectiveGameDir,
      projectRoot: resolvedRoot,
      dataDir: params.dataDir,
      projectId: params.projectId,
    });
    const localizationDiagnosis = diagnoseLocalizationActivation({
      project: params.project,
      targetCulture: params.targetLang,
      locresBytesWritten: locresBin.byteLength,
      locresEntriesWritten: params.entries.length,
      georgianEntriesCount,
      pakMountPoint: '../../../',
      pakPath: pakOutPath,
      pakVersion: basePakVersion,
      fonts,
      projectRootPrefix: resolvedRoot,
      localizationTargetName: primaryTarget?.targetName || 'Game',
      cultureActivationStrategy: strategy,
      overrideCulture: overrideCult,
      extraIniHints: dryRunIniHints,
    });
    const fontDiagnosis = diagnoseFontRendering({
      fonts,
      replacements: [],
      userFonts,
      dryRun: true,
    });
    return {
      id: buildId,
      projectId: params.projectId,
      version: '1.0.0',
      builtAt: new Date().toISOString(),
      outputPath: pakOutPath,
      outputDir: outDir,
      sizeBytes: locresBin.byteLength,
      dryRun: true,
      textCoveragePct,
      fontCoveragePct,
      audioCoveragePct: null,
      status: 'warning',
      filesCreated: [pakFileName],
      warnings: ['Dry Run mode: .locres compiled in memory; RePak archive creation skipped.'],
      outputFormat: 'pak',
      isTestBuild: false,
      validationPassed: true,
      localizationDiagnosis,
      fontDiagnosis,
    };
  }

  const stageRoot = path.join(outDir, 'stage');
  const buildDualRouted = applyDualRoutingToBuildEntries(params.entries);
  const effectiveBuildEntries = buildDualRouted.entries;
  const effectiveBuildGeorgianCount = effectiveBuildEntries.filter((e) =>
    /[\u10A0-\u10FF\u1C90-\u1CBF]/.test(e.translatedText),
  ).length;

  const buildTraceId = createTraceId('bld');
  getAppLogger()?.info('build:pak:start', `Starting PAK build ${buildId} for "${params.projectName}"`, {
    traceId: buildTraceId,
    projectId: params.projectId,
    jobId: buildId,
    counts: {
      totalEntries: effectiveBuildEntries.length,
      georgianEntries: effectiveBuildGeorgianCount,
      fonts: fonts.length,
    },
    meta: {
      strategy,
      overrideCult,
      basePakVersion,
      resolvedRoot,
      effectiveGameDir,
    },
  });

  const stagedLoc = stageLocalizationTargetsToDir({
    stageRoot,
    entries: effectiveBuildEntries,
    project: params.project,
    fonts,
    gameDir: effectiveGameDir,
    dataDir: params.dataDir,
    projectId: params.projectId,
    targetLang: params.targetLang,
    strategy,
    overrideCulture: overrideCult,
    basePakVersion,
    traceId: buildTraceId,
  });

  const warnings: string[] = [...stagedLoc.warnings, ...buildProfile.blockers];
  if (buildProfile.hasSfpaksCache || buildProfile.requiresSignatureBypass || buildProfile.customLocalizationContainers.length > 0) {
    appendAll(warnings, buildProfile.notes);
  }
  if (buildDualRouted.syncedToUassetCount > 0 || buildDualRouted.syncedToLocresCount > 0) {
    warnings.push(
      `Dual-routed translations: synced ${buildDualRouted.syncedToUassetCount} DataTable/UAsset line(s) from .locres and ${buildDualRouted.syncedToLocresCount} .locres line(s) from DataTables.`,
    );
  }
  const { uassetEntries: buildUassetEntries } = partitionEntriesByBuildTarget(effectiveBuildEntries);
  const stagedUassets = await stageNonLocresUassetTargetsToDir({
    stageRoot,
    outDir,
    uassetEntries: buildUassetEntries,
    projectRoot: stagedLoc.projectRoot,
    toolsDir: params.toolsDir,
    gameDir: effectiveGameDir,
    dataDir: params.dataDir,
    projectId: params.projectId,
    aesKey: (params.project as { aesKey?: string } | null | undefined)?.aesKey,
    spawnEnv: params.spawnEnv,
  });
  appendAll(warnings, stagedUassets.warnings);
  const buildProjectTexts = effectiveBuildEntries
    .map((e) => (e.translatedText || '').trim())
    .filter((t) => t.length > 0 && !isInvisibleOnlyText(t));

  let fontReplacements: FontBuildManifestEntry[] = [];
  let stagedFontFiles: string[] = [];
  if (fonts.length > 0 && params.db && params.dataDir) {
    const rebuilt = await rebuildAssignedFontsForBuild({
      dataDir: params.dataDir,
      toolsDir: params.toolsDir,
      stageDir: stageRoot,
      gameDir: effectiveGameDir,
      projectId: params.projectId,
      fonts,
      db: params.db,
      project: params.project,
      projectRootPrefix: stagedLoc.projectRoot,
      projectTexts: buildProjectTexts,
      syncEngineFontFaces: true,
    });
    fontReplacements = rebuilt.replacements;
    stagedFontFiles = rebuilt.stagedRelativeFiles;
    appendAll(warnings, rebuilt.warnings);
  }

  const runningProc = await detectRunningGameProcess(effectiveGameDir);
  if (runningProc.running && runningProc.processName) {
    warnings.push(
      `Game process "${runningProc.processName}" appears to be running. Close the game before copying the patch into ~mods to avoid file locks.`,
    );
  }

  const detectedMountPoint =
    buildProfile.mountPoint !== '../../../'
      ? buildProfile.mountPoint
      : await detectBasePakMountPoint(effectiveGameDir, params.toolsDir, params.spawnEnv);
  const packRes = await packArchive({
    inputDir: stageRoot,
    outputPakPath: pakOutPath,
    toolsDir: params.toolsDir,
    version: basePakVersion,
    mountPoint: detectedMountPoint,
    jobId: `pack_${buildId}`,
    spawnEnv: params.spawnEnv,
  });

  if (!packRes.ok) {
    throw new Error(
      packRes.error ||
        'RePak could not pack the mod .pak archive. Install RePak in Tools / Dependencies or build a loose .locres patch instead.',
    );
  }

  const hasModifiedNonLocresAssets = stagedUassets.stagedRelativePaths.length > 0 || stagedFontFiles.length > 0;
  const gameUsesIoStore =
    buildProfile.hasIoStore || detectGameUsesIoStore(effectiveGameDir, params.targetModsDir);
  if (gameUsesIoStore && hasModifiedNonLocresAssets) {
    const utocOutPath = pakOutPath.replace(/\.pak$/i, '.utoc');
    const ioRes = await packIoStoreArchive({
      inputPath: stageRoot,
      outputUtocPath: utocOutPath,
      toolsDir: params.toolsDir,
      ueVersion: buildProfile.recommendedRetocVersion,
      aesKey: (params.project as { aesKey?: string } | null | undefined)?.aesKey,
      jobId: `iostore_${buildId}`,
      spawnEnv: params.spawnEnv,
    });
    if (ioRes.ok) {
      getAppLogger()?.info('build:pak:iostore', `Generated IoStore companion pair for build ${buildId}`, {
        traceId: buildTraceId,
        projectId: params.projectId,
        meta: { utocOutPath, ueVersion: buildProfile.recommendedRetocVersion },
      });
    } else {
      warnings.push(
        `IoStore (.utoc/.ucas) packing skipped/failed (${ioRes.error}). Modified Zen .uasset/font overrides may not load until Retoc (${buildProfile.recommendedRetocVersion ?? 'UE5_X'}) is installed.`,
      );
    }
  }

  const companionFiles = collectBuildDeployableArtifacts({
    id: buildId,
    projectId: params.projectId,
    version: '1.0.0',
    builtAt: '',
    outputPath: pakOutPath,
    outputDir: outDir,
    sizeBytes: 0,
    dryRun: false,
    textCoveragePct: 0,
    fontCoveragePct: null,
    audioCoveragePct: null,
    status: 'success',
    filesCreated: [pakFileName],
    warnings: [],
    outputFormat: 'pak',
  }).map((f) => path.basename(f));

  if (gameUsesIoStore) {
    const hasUtoc = companionFiles.some((f) => f.toLowerCase().endsWith('.utoc'));
    if (!hasUtoc && !hasModifiedNonLocresAssets) {
      warnings.push(
        'Game ships IoStore (.utoc/.ucas) base archives. Pure .locres localization loads cleanly via _P.pak.',
      );
    }
  }

  const expectedStagedFiles = [
    ...stagedLoc.stagedRelativePaths,
    ...stagedUassets.stagedRelativePaths,
    ...stagedFontFiles,
  ];
  const pakVerification = await verifyPackedArchiveIndex({
    pakPath: pakOutPath,
    toolsDir: params.toolsDir,
    expectedPaths: expectedStagedFiles,
    projectRoot: stagedLoc.projectRoot,
    jobId: `verify_build_${buildId}`,
    spawnEnv: params.spawnEnv,
  });
  const pakParity = buildPakParityReport({
    projectRoot: stagedLoc.projectRoot,
    pakPaths: pakVerification.allPaths ?? expectedStagedFiles,
    fonts,
    fontReplacements,
    expectedStagedPaths: expectedStagedFiles,
    projectTexts: buildProjectTexts,
  });
  pakVerification.duplicateBinaryGroups = detectDuplicateFontBinaries(fontReplacements);
  pakVerification.pakParity = pakParity;
  try {
    fs.writeFileSync(path.join(outDir, 'pak-parity-report.json'), JSON.stringify(pakParity, null, 2), 'utf-8');
  } catch {
    // Non-fatal if report file cannot be persisted
  }
  appendAll(warnings, pakParity.warnings);
  appendAll(warnings, pakParity.failureReasons);
  if (pakVerification.duplicatePaths.length > 0) {
    warnings.push(`PAK index contains ${pakVerification.duplicatePaths.length} duplicate path(s).`);
  }
  if (pakVerification.unexpectedRoots.length > 0) {
    warnings.push(`PAK index contains unexpected top-level root(s): ${pakVerification.unexpectedRoots.join(', ')}`);
  }
  if (pakVerification.missingExpectedPaths.length > 0) {
    warnings.push(`PAK index is missing ${pakVerification.missingExpectedPaths.length} expected staged file(s).`);
  }

  const pakSize = companionFiles.reduce((sum, name) => {
    try {
      return sum + fs.statSync(path.join(outDir, name)).size;
    } catch {
      return sum;
    }
  }, 0);
  const extraIniHints = inspectGameLocalizationIniHints({
    gameDir: effectiveGameDir,
    projectRoot: stagedLoc.projectRoot,
    dataDir: params.dataDir,
    projectId: params.projectId,
  });
  const localizationDiagnosis = diagnoseLocalizationActivation({
    project: params.project,
    targetCulture: params.targetLang,
    locresBytesWritten: stagedLoc.totalBytesWritten,
    locresEntriesWritten: stagedLoc.totalEntriesWritten,
    georgianEntriesCount: effectiveBuildGeorgianCount,
    pakMountPoint: pakVerification.mountPoint || detectedMountPoint,
    pakPath: pakOutPath,
    pakVersion: pakVerification.pakVersion || basePakVersion,
    fonts,
    projectRootPrefix: stagedLoc.projectRoot,
    localizationTargetName: stagedLoc.primaryTargetName,
    stagedLocresPaths: stagedLoc.stagedRelativePaths,
    detectedCultures: stagedLoc.detectedCultures,
    hasLocmeta: stagedLoc.hasLocmeta,
    roundTripValidated: stagedLoc.roundTripValidated,
    roundTripError: stagedLoc.roundTripError,
    pakVerification,
    inGameVerified: false,
    cultureActivationStrategy: strategy,
    overrideCulture: overrideCult,
    extraIniHints,
  });
  const fontDiagnosis = diagnoseFontRendering({
    fonts,
    replacements: fontReplacements,
    userFonts,
    pakVerification,
    dryRun: false,
  });
  appendAll(warnings, fontDiagnosis.warningsEn);

  const translatedUassetCount = buildUassetEntries.filter(
    (e) =>
      !isInvisibleOnlyText(e.translatedText) &&
      (/[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/.test(e.translatedText) || e.translatedText !== e.sourceText),
  ).length;
  const missingUassetInPak = pakVerification.missingExpectedPaths.filter((p) => /\.(uasset|uexp)$/i.test(p));
  const dataTableInPakCount = pakVerification.dataTablePaths?.length ?? 0;
  const dataTableValidationPassed =
    translatedUassetCount === 0 ||
    (stagedUassets.updatedCount > 0 &&
      stagedUassets.failedFilesCount === 0 &&
      (!pakVerification.reopened || (dataTableInPakCount > 0 && missingUassetInPak.length === 0))) ||
    (stagedLoc.totalEntriesWritten > 0 && stagedLoc.primaryLocresValid && stagedUassets.updatedCount === 0);
  if (!dataTableValidationPassed) {
    warnings.push(
      `DataTable/UAsset validation failed: ${translatedUassetCount} translated DataTable entry/entries exist, updated=${stagedUassets.updatedCount}, failedFiles=${stagedUassets.failedFilesCount}, packedDataTableFiles=${dataTableInPakCount}. Subtitles or dialogue may remain untranslated/invisible in-game.`,
    );
  }

  const pakIndexOk =
    !pakVerification.reopened ||
    (pakVerification.duplicatePaths.length === 0 &&
      pakVerification.missingExpectedPaths.length === 0);
  const validationPassed =
    stagedLoc.primaryLocresValid &&
    stagedLoc.roundTripValidated &&
    dataTableValidationPassed &&
    pakSize > 0 &&
    pakIndexOk;

  const validationFailureReasons = validationPassed
    ? []
    : collectBuildValidationFailureReasons({
        stagedLoc,
        dataTableValidationPassed,
        translatedUassetCount,
        stagedUassets,
        pakSize,
        pakVerification,
        pakIndexOk,
      });
  if (validationFailureReasons.length > 0) {
    appendAll(warnings, validationFailureReasons);
    getAppLogger()?.error('build:pak:validation', `Build validation failed: ${validationFailureReasons.join(' | ')}`, {
      traceId: buildTraceId,
      projectId: params.projectId,
      jobId: buildId,
      meta: {
        validationFailureReasons,
        pakSize,
        pakIndexOk,
        dataTableValidationPassed,
        locresVersion: stagedLoc.locresVersion,
        normalizedFTextCount: stagedLoc.normalizedFTextCount,
        stagedLocPrimaryValid: stagedLoc.primaryLocresValid,
        roundTripValidated: stagedLoc.roundTripValidated,
        roundTripError: stagedLoc.roundTripError,
        stagedFiles: expectedStagedFiles,
        pakVerification,
      },
    });
  } else {
    getAppLogger()?.info('build:pak:complete', `PAK build ${buildId} validated (${pakSize} bytes, locres v${stagedLoc.locresVersion}, ${stagedLoc.totalEntriesWritten} entries)`, {
      traceId: buildTraceId,
      projectId: params.projectId,
      jobId: buildId,
      counts: {
        pakSize,
        totalEntriesWritten: stagedLoc.totalEntriesWritten,
        normalizedFTextCount: stagedLoc.normalizedFTextCount,
        stagedFiles: expectedStagedFiles.length,
      },
      meta: {
        pakOutPath,
        pakVersion: pakVerification.pakVersion || basePakVersion,
        locresVersion: stagedLoc.locresVersion,
        mountPoint: pakVerification.mountPoint || detectedMountPoint,
        hasLocmeta: stagedLoc.hasLocmeta,
      },
    });
  }

  const manifest = {
    buildId,
    projectId: params.projectId,
    format: 'pak',
    fileName: pakFileName,
    sizeBytes: pakSize,
    sha256: sha256File(pakOutPath),
    pakVersion: pakVerification.pakVersion || basePakVersion,
    locresVersion: stagedLoc.locresVersion,
    normalizedFTextCount: stagedLoc.normalizedFTextCount,
    buildStrategy: buildProfile,
    stagedFiles: expectedStagedFiles,
    fontReplacements,
    pakParity,
    pakParityPassed: pakParity.fontParityPassed,
    dataTableVerification: {
      translatedUassetCount,
      updatedCount: stagedUassets.updatedCount,
      expectedFilesCount: stagedUassets.expectedFilesCount,
      failedFilesCount: stagedUassets.failedFilesCount,
      stagedFiles: stagedUassets.stagedRelativePaths,
      packedFilesCount: dataTableInPakCount,
      syncedFromLocresCount: buildDualRouted.syncedToUassetCount,
      syncedToLocresCount: buildDualRouted.syncedToLocresCount,
      passed: dataTableValidationPassed,
    },
    pakVerification,
    localizationDiagnosis,
    fontDiagnosis,
    validationPassed,
    validationFailureReasons,
    validationDetails: {
      primaryLocresValid: stagedLoc.primaryLocresValid,
      roundTripValidated: stagedLoc.roundTripValidated,
      roundTripError: stagedLoc.roundTripError,
      dataTableValidationPassed,
      pakSizePositive: pakSize > 0,
      pakIndexOk,
    },
    createdAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(outDir, 'build-manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');

  return {
    id: buildId,
    projectId: params.projectId,
    version: '1.0.0',
    builtAt: new Date().toISOString(),
    outputPath: pakOutPath,
    outputDir: outDir,
    sizeBytes: pakSize,
    dryRun: false,
    textCoveragePct,
    fontCoveragePct,
    audioCoveragePct: null,
    status: !validationPassed ? 'blocked' : warnings.length > 0 ? 'warning' : 'success',
    filesCreated: companionFiles,
    warnings,
    outputFormat: 'pak',
    isTestBuild: false,
    validationPassed,
    validationFailureReasons,
    fontReplacements,
    localizationDiagnosis,
    fontDiagnosis,
  };
}

export function createRestorePointForFiles(params: {
  projectId: string;
  buildId: string;
  gameDir: string;
  backupsRoot: string;
  gameVersion: string;
  filesToAdd: string[];
  filesToReplace: string[];
}): RestorePoint {
  const rpId = `rp_${Date.now()}`;
  const backupFolder = path.join(params.backupsRoot, params.projectId, rpId);
  fs.mkdirSync(backupFolder, { recursive: true });

  const recorded: BackupEntry[] = [];
  for (const rel of params.filesToReplace) {
    const absTarget = assertPathInside(params.gameDir, path.join(params.gameDir, rel));
    if (!fs.existsSync(absTarget)) continue;
    const backupFile = assertPathInside(backupFolder, path.join(backupFolder, rel));
    fs.mkdirSync(path.dirname(backupFile), { recursive: true });
    fs.copyFileSync(absTarget, backupFile);
    recorded.push({
      relativePath: rel,
      originalHash: sha256File(absTarget),
      backupPath: backupFile,
    });
  }

  fs.writeFileSync(path.join(backupFolder, 'manifest.json'), JSON.stringify(recorded, null, 2), 'utf-8');

  return {
    id: rpId,
    projectId: params.projectId,
    buildId: params.buildId,
    createdAt: new Date().toISOString(),
    gameVersion: params.gameVersion,
    originalHashesRecorded: recorded.length,
    addedFiles: params.filesToAdd,
    replacedFiles: params.filesToReplace,
    active: true,
  };
}

export interface InstalledModsResult {
  restorePoint: RestorePoint;
  installedModsDir: string;
  installedFiles: string[];
  effectiveGameDir: string;
}

/**
 * Copies ALL built localization artifacts (.pak, .utoc, .ucas, or loose files) into the exact
 * target Unreal Engine ~mods folder, creating the folder if needed, backing up and removing only
 * stale zzz_QartuGame_* archives, and verifying byte-size integrity after copy.
 */
export function installBuiltArtifactsIntoModsFolder(params: {
  projectId: string;
  build: BuildHistoryEntry;
  gameDir?: string;
  targetSubdir?: string;
  targetModsDir?: string;
  backupsRoot: string;
  gameVersion: string;
}): InstalledModsResult {
  const sourceArtifacts = collectBuildDeployableArtifacts(params.build);
  if (sourceArtifacts.length === 0) {
    throw new Error(`Built patch file does not exist: ${params.build.outputPath}`);
  }

  let absTargetDir: string;
  let effectiveGameDir: string;
  let relTargetSubdir: string;

  const explicitMods = params.targetModsDir?.trim();
  if (explicitMods && isAbsoluteFsPath(explicitMods)) {
    absTargetDir = path.resolve(explicitMods);
    const inferred = inferUnrealRootFromModsPath(absTargetDir);
    if (inferred?.gameRootDir) {
      effectiveGameDir = path.resolve(inferred.gameRootDir);
    } else if (params.gameDir?.trim()) {
      effectiveGameDir = path.resolve(params.gameDir.trim());
    } else {
      effectiveGameDir = path.dirname(absTargetDir);
    }
    const rel = path.relative(effectiveGameDir, absTargetDir);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      effectiveGameDir = path.dirname(absTargetDir);
      relTargetSubdir = path.basename(absTargetDir);
    } else {
      relTargetSubdir = rel;
    }
  } else {
    if (!params.gameDir?.trim()) {
      throw new Error('Target mod folder (~mods) or game directory must be configured.');
    }
    const rawSubdir = (params.targetSubdir || explicitMods || '').trim();
    if (!rawSubdir) {
      throw new Error('Verified patch install path is not configured for this project.');
    }
    if (isAbsoluteFsPath(rawSubdir)) {
      return installBuiltArtifactsIntoModsFolder({
        ...params,
        targetModsDir: rawSubdir,
        targetSubdir: undefined,
      });
    }
    effectiveGameDir = path.resolve(params.gameDir.trim());
    relTargetSubdir = rawSubdir;
    absTargetDir = assertPathInside(effectiveGameDir, path.join(effectiveGameDir, relTargetSubdir));
  }

  // Ensure ~mods directory exists before checking stale files or copying artifacts
  fs.mkdirSync(absTargetDir, { recursive: true });
  assertPathInside(effectiveGameDir, absTargetDir);

  const incomingNamesLower = new Set(sourceArtifacts.map((f) => path.basename(f).toLowerCase()));
  const incomingIsQartuArchive = sourceArtifacts.some((f) =>
    /^zzz_qartugame_.*\.(pak|utoc|ucas)$/i.test(path.basename(f)),
  );

  // Clean up any stale older QartuGame .pak/.utoc/.ucas builds in the same ~mods directory
  // (backing them up first so Restore Original reverses cleanly). Never touch base/other mod files!
  const staleQartuFiles: string[] = [];
  if (incomingIsQartuArchive) {
    try {
      for (const f of fs.readdirSync(absTargetDir, { withFileTypes: true })) {
        if (!f.isFile()) continue;
        if (!/^zzz_qartugame_.*\.(pak|utoc|ucas)$/i.test(f.name)) continue;
        if (incomingNamesLower.has(f.name.toLowerCase())) continue;
        staleQartuFiles.push(path.join(relTargetSubdir, f.name));
      }
    } catch {
      // Ignore unreadable dir
    }
  }

  const filesToReplace: string[] = [...staleQartuFiles];
  const filesToAdd: string[] = [];
  for (const src of sourceArtifacts) {
    const fileName = path.basename(src);
    const relDest = path.join(relTargetSubdir, fileName);
    const absDest = assertPathInside(effectiveGameDir, path.join(effectiveGameDir, relDest));
    if (fs.existsSync(absDest)) {
      filesToReplace.push(relDest);
    } else {
      filesToAdd.push(relDest);
    }
  }

  const rp = createRestorePointForFiles({
    projectId: params.projectId,
    buildId: params.build.id,
    gameDir: effectiveGameDir,
    backupsRoot: params.backupsRoot,
    gameVersion: params.gameVersion,
    filesToAdd,
    filesToReplace,
  });

  // Remove stale QartuGame .pak/.utoc/.ucas files only AFTER their SHA-256 backups are safely written
  for (const staleRel of staleQartuFiles) {
    const staleAbs = assertPathInside(effectiveGameDir, path.join(effectiveGameDir, staleRel));
    if (fs.existsSync(staleAbs)) {
      fs.unlinkSync(staleAbs);
    }
  }

  const installedFiles: string[] = [];
  for (const src of sourceArtifacts) {
    const fileName = path.basename(src);
    const relDest = path.join(relTargetSubdir, fileName);
    const absDest = assertPathInside(effectiveGameDir, path.join(effectiveGameDir, relDest));
    fs.mkdirSync(path.dirname(absDest), { recursive: true });
    fs.copyFileSync(src, absDest);

    const srcSize = fs.statSync(src).size;
    const dstSize = fs.existsSync(absDest) ? fs.statSync(absDest).size : -1;
    if (dstSize !== srcSize) {
      throw new Error(`Copy verification failed for ${fileName} in ${absTargetDir} (expected ${srcSize} bytes, got ${dstSize}).`);
    }
    installedFiles.push(absDest);
  }

  return {
    restorePoint: rp,
    installedModsDir: absTargetDir,
    installedFiles,
    effectiveGameDir,
  };
}

export function installBuiltFileIntoGame(params: {
  projectId: string;
  build: BuildHistoryEntry;
  gameDir: string;
  targetSubdir: string;
  targetModsDir?: string;
  backupsRoot: string;
  gameVersion: string;
}): RestorePoint {
  return installBuiltArtifactsIntoModsFolder(params).restorePoint;
}

export function verifyActiveRestorePointInstalled(gameDir: string, restorePoints: RestorePoint[]): boolean {
  if (!gameDir || !fs.existsSync(gameDir)) return false;
  const active = restorePoints.filter((rp) => rp.active);
  for (const rp of active) {
    const files = [...rp.addedFiles, ...rp.replacedFiles];
    for (const rel of files) {
      try {
        const abs = assertPathInside(gameDir, path.join(gameDir, rel));
        if (fs.existsSync(abs)) return true;
      } catch {
        // Ignore invalid relative path
      }
    }
  }
  return false;
}

export function executeVerifiedRestore(params: {
  gameDir: string;
  backupsRoot: string;
  restorePoint: RestorePoint;
}): { filesRemoved: number; filesRestored: number } {
  let filesRemoved = 0;
  let filesRestored = 0;

  for (const rel of params.restorePoint.addedFiles) {
    const target = assertPathInside(params.gameDir, path.join(params.gameDir, rel));
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
      filesRemoved += 1;
    }
  }

  const backupFolder = path.join(params.backupsRoot, params.restorePoint.projectId, params.restorePoint.id);
  const manifestPath = path.join(backupFolder, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    const entries = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as BackupEntry[];
    for (const entry of entries) {
      if (!fs.existsSync(entry.backupPath)) continue;
      const dest = assertPathInside(params.gameDir, path.join(params.gameDir, entry.relativePath));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(entry.backupPath, dest);
      const verifyHash = sha256File(dest);
      if (verifyHash !== entry.originalHash) {
        throw new Error(`Hash verification failed after restoring ${entry.relativePath}`);
      }
      filesRestored += 1;
    }
  }

  return { filesRemoved, filesRestored };
}
