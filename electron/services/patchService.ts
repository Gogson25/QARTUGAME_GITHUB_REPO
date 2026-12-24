import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  BuildHistoryEntry,
  CultureActivationStrategy,
  FontBuildManifestEntry,
  GameFontAsset,
  GameProject,
  RestorePoint,
  TestBuildConfig,
  TranslationEntry,
  UserFontItem,
} from '../../src/shared/types.js';
import { writeLocresOptimizedV3 } from '../../src/shared/parsers/locresParser.js';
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
  parseCultureList,
  resolveActiveSourceCulture,
} from '../../src/shared/localizationDiagnostics.js';
import { inspectPakFooter } from './aesKeyService.js';
import { assertPathInside } from './pathGuard.js';
import { packArchive } from './archiveService.js';
import type { QartuDatabase } from './database.js';
import { rebuildAssignedFontsForBuild } from './fontService.js';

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

interface StagedLocresSummary {
  projectRoot: string;
  primaryTargetName: string;
  stagedRelativePaths: string[];
  totalBytesWritten: number;
  totalEntriesWritten: number;
  primaryLocresValid: boolean;
  warnings: string[];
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

  if (params.dataDir && params.projectId) {
    const extractRoot = path.join(params.dataDir, 'extracted', params.projectId);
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

function stageLocalizationTargetsToDir(params: {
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
}): StagedLocresSummary {
  const diskRoot = detectUnrealProjectRootFromGameDir(params.gameDir);
  const fallbackRoot = diskRoot || determineProjectRootPrefix(params.project, params.fonts);
  const fallbackCulture = resolveActiveSourceCulture(params.entries, params.targetLang, 'en');
  const targets = detectLocalizationTargetsFromEntries(params.entries, fallbackRoot, fallbackCulture);

  const nonEngineTarget = targets.find((t) => !t.isEngineResource);
  const resolvedProjectRoot =
    diskRoot || (nonEngineTarget && nonEngineTarget.projectRoot !== 'Engine' ? nonEngineTarget.projectRoot : fallbackRoot);
  const primaryTargetName = nonEngineTarget?.targetName || targets[0]?.targetName || 'Game';

  const stagedRelativePaths: string[] = [];
  const warnings: string[] = [];
  let totalBytesWritten = 0;
  let totalEntriesWritten = 0;
  let primaryLocresValid = true;
  let wroteAny = false;

  const georgianRe = /[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/;
  const userCultures = parseCultureList(params.overrideCulture, fallbackCulture || 'en');
  const entryCultures = detectAllSourceCultures(params.entries, params.targetLang, 'en');

  for (const target of targets) {
    // Skip untouched Engine localization resources so we do not bloat override PAKs needlessly
    const targetHasKa = target.entries.some((e) => georgianRe.test(e.translatedText));
    if (target.isEngineResource && !targetHasKa && targets.length > 1) {
      continue;
    }

    const effectiveRoot = target.isEngineResource ? 'Engine' : resolvedProjectRoot;
    const locresBin = Buffer.from(
      writeLocresOptimizedV3(
        target.entries.map((e) => ({
          namespace: e.namespace ?? '',
          key: e.sourceKey,
          sourceStringHash: e.sourceHash ?? 0,
          sourceText: e.sourceText,
          value: e.translatedText.trim() || e.sourceText,
        })),
      ),
    );

    const validation = validateCompiledBuildOutput('locres', locresBin, target.entries.length);
    if (!validation.valid) primaryLocresValid = false;
    warnings.push(...validation.warnings);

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
      const siblingCultures = discoverSiblingLocalizationCultures({
        dataDir: params.dataDir,
        projectId: params.projectId,
        gameDir: params.gameDir,
        projectRoot: effectiveRoot,
        targetName: target.targetName,
        targetLang: params.targetLang,
      });
      for (const c of siblingCultures) addUnique(c);
      if (culturesToWrite.length === 0) addUnique(target.sourceCulture || 'en');
    } else if (params.strategy === 'override_existing') {
      addUnique(userCultures[0] || target.sourceCulture || 'en');
    } else if (params.strategy === 'both') {
      for (const c of userCultures) addUnique(c);
      addUnique(params.targetLang);
    } else {
      addUnique(params.targetLang || 'ka');
    }

    for (const cult of culturesToWrite) {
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
      wroteAny = true;
    }

    totalBytesWritten += locresBin.byteLength;
    totalEntriesWritten += target.entries.length;
  }

  // Fallback safeguard if entries array was completely empty
  if (!wroteAny) {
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

  return {
    projectRoot: resolvedProjectRoot,
    primaryTargetName,
    stagedRelativePaths,
    totalBytesWritten,
    totalEntriesWritten,
    primaryLocresValid,
    warnings,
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
    return explicitPath.trim();
  }
  if (!gameDir || !fs.existsSync(gameDir)) return '';

  const diskRoot = detectUnrealProjectRootFromGameDir(gameDir);
  if (diskRoot) {
    if (format === 'pak') {
      return path.join(diskRoot, 'Content', 'Paks', '~mods');
    }
    return path.join(diskRoot, 'Content', 'Localization', locTargetName, targetLang);
  }

  try {
    const directPaks = path.join(gameDir, 'Content', 'Paks');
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
  warnings.push(...validation.warnings);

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
  fonts?: GameFontAsset[];
  db?: QartuDatabase;
  project?: GameProject | null;
}): Promise<BuildHistoryEntry> {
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
    const safeName = (params.projectName || 'Game').replace(/[^a-zA-Z0-9_-]/g, '_');
    const paddedNum = String(testBuildNumber).padStart(4, '0');
    const pakFileName = `zzz_QartuGame_TEST_${paddedNum}_${safeName}_${params.targetLang}_P.pak`;
    const pakOutPath = path.join(outDir, pakFileName);

    const strategy: CultureActivationStrategy = params.config.cultureActivationStrategy || 'override_all';
    const detectedSourceCultures = detectAllSourceCultures(plan.compiledEntries, params.targetLang, 'en');
    const overrideCult = (params.config.overrideCulture || detectedSourceCultures.join(', ') || 'en').trim() || 'en';
    const stageRoot = path.join(outDir, 'stage');

    const stagedLoc = stageLocalizationTargetsToDir({
      stageRoot,
      entries: plan.compiledEntries,
      project: params.project,
      fonts,
      gameDir: params.gameDir,
      dataDir: params.dataDir,
      projectId: params.projectId,
      targetLang: params.targetLang,
      strategy,
      overrideCulture: overrideCult,
    });
    warnings.push(...stagedLoc.warnings);

    let fontReplacements: FontBuildManifestEntry[] = [];
    let stagedFontFiles: string[] = [];
    if (fonts.some((f) => Boolean(f.replacementFontId)) && params.db && params.dataDir) {
      const rebuilt = await rebuildAssignedFontsForBuild({
        dataDir: params.dataDir,
        toolsDir: params.toolsDir,
        stageDir: stageRoot,
        gameDir: params.gameDir,
        projectId: params.projectId,
        fonts,
        db: params.db,
        project: params.project,
        projectRootPrefix: stagedLoc.projectRoot,
      });
      fontReplacements = rebuilt.replacements;
      stagedFontFiles = rebuilt.stagedRelativeFiles;
      warnings.push(...rebuilt.warnings);
    }

    const basePakVersion = detectBasePakVersionFromGameDir(params.gameDir);
    const packRes = await packArchive({
      inputDir: stageRoot,
      outputPakPath: pakOutPath,
      toolsDir: params.toolsDir,
      version: basePakVersion,
      mountPoint: '../../../',
      jobId: `test_pack_${buildId}`,
      spawnEnv: params.spawnEnv,
    });

    if (!packRes.ok) {
      throw new Error(
        packRes.error ||
          'RePak could not pack the Test Build .pak archive. Install RePak or choose loose .locres format.',
      );
    }

    const pakSize = fs.statSync(pakOutPath).size;
    const localizationDiagnosis = diagnoseLocalizationActivation({
      project: params.project,
      targetCulture: params.targetLang,
      locresBytesWritten: stagedLoc.totalBytesWritten,
      locresEntriesWritten: stagedLoc.totalEntriesWritten,
      georgianEntriesCount,
      pakMountPoint: '../../../',
      pakPath: pakOutPath,
      pakVersion: basePakVersion,
      fonts,
      projectRootPrefix: stagedLoc.projectRoot,
      localizationTargetName: stagedLoc.primaryTargetName,
      stagedLocresPaths: stagedLoc.stagedRelativePaths,
      cultureActivationStrategy: strategy,
      overrideCulture: overrideCult,
    });
    const fontDiagnosis = diagnoseFontRendering({
      fonts,
      replacements: fontReplacements,
      userFonts,
      dryRun: false,
    });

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
      pakVersion: basePakVersion,
      includedCount: plan.includedCount,
      excludedCount: plan.excludedCount,
      untranslatedPreservedCount: plan.untranslatedPreservedCount,
      errorSkippedCount: plan.errorSkippedCount,
      stagedFiles: [...stagedLoc.stagedRelativePaths, ...stagedFontFiles],
      fontReplacements,
      localizationDiagnosis,
      fontDiagnosis,
      validationPassed: stagedLoc.primaryLocresValid && pakSize > 0,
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
      filesCreated: [pakFileName],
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
      fontReplacements,
      localizationDiagnosis,
      fontDiagnosis,
    };
  }

  const fmt = params.config.format;
  const { fileName, bytes } = compilePatchPayloadBytes(plan.compiledEntries, fmt, params.targetLang);
  const outputBuffer = Buffer.from(bytes);
  const validation = validateCompiledBuildOutput(fmt, outputBuffer, plan.compiledEntries.length);
  warnings.push(...validation.warnings);

  if (fonts.some((f) => Boolean(f.replacementFontId))) {
    warnings.push('Assigned font replacements are packaged inside .pak Test Builds; loose localization files only test text.');
  }

  const looseStrategy: CultureActivationStrategy = params.config.cultureActivationStrategy || 'override_all';
  const looseDetectedCultures = detectAllSourceCultures(plan.compiledEntries, params.targetLang, 'en');
  const looseOverrideCult = (params.config.overrideCulture || looseDetectedCultures.join(', ') || 'en').trim() || 'en';
  const looseDiskRoot = detectUnrealProjectRootFromGameDir(params.gameDir);
  const looseFallbackRoot = looseDiskRoot || determineProjectRootPrefix(params.project, fonts);
  const looseTargets = detectLocalizationTargetsFromEntries(plan.compiledEntries, looseFallbackRoot, looseOverrideCult);
  const loosePrimaryTarget = looseTargets.find((t) => !t.isEngineResource) ?? looseTargets[0];
  const looseRoot =
    looseDiskRoot ||
    (loosePrimaryTarget && loosePrimaryTarget.projectRoot !== 'Engine'
      ? loosePrimaryTarget.projectRoot
      : looseFallbackRoot);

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
  fonts?: GameFontAsset[];
  db?: QartuDatabase;
  project?: GameProject | null;
  cultureActivationStrategy?: CultureActivationStrategy;
  overrideCulture?: string;
}): Promise<BuildHistoryEntry> {
  const buildId = `bld_${Date.now()}`;
  const outDir = path.join(params.buildsRoot, params.projectId, buildId);
  const safeName = (params.projectName || 'Game').replace(/[^a-zA-Z0-9_-]/g, '_');
  const pakFileName = `zzz_QartuGame_${safeName}_${params.targetLang}_P.pak`;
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
  const diskRoot = detectUnrealProjectRootFromGameDir(params.gameDir);
  const fallbackRoot = diskRoot || determineProjectRootPrefix(params.project, fonts);
  const detectedTargets = detectLocalizationTargetsFromEntries(params.entries, fallbackRoot, overrideCult);
  const primaryTarget = detectedTargets.find((t) => !t.isEngineResource) ?? detectedTargets[0];
  const resolvedRoot =
    diskRoot || (primaryTarget && primaryTarget.projectRoot !== 'Engine' ? primaryTarget.projectRoot : fallbackRoot);
  const basePakVersion = detectBasePakVersionFromGameDir(params.gameDir);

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
  const stagedLoc = stageLocalizationTargetsToDir({
    stageRoot,
    entries: params.entries,
    project: params.project,
    fonts,
    gameDir: params.gameDir,
    dataDir: params.dataDir,
    projectId: params.projectId,
    targetLang: params.targetLang,
    strategy,
    overrideCulture: overrideCult,
  });

  const warnings: string[] = [...stagedLoc.warnings];
  let fontReplacements: FontBuildManifestEntry[] = [];
  let stagedFontFiles: string[] = [];
  if (fonts.some((f) => Boolean(f.replacementFontId)) && params.db && params.dataDir) {
    const rebuilt = await rebuildAssignedFontsForBuild({
      dataDir: params.dataDir,
      toolsDir: params.toolsDir,
      stageDir: stageRoot,
      gameDir: params.gameDir,
      projectId: params.projectId,
      fonts,
      db: params.db,
      project: params.project,
      projectRootPrefix: stagedLoc.projectRoot,
    });
    fontReplacements = rebuilt.replacements;
    stagedFontFiles = rebuilt.stagedRelativeFiles;
    warnings.push(...rebuilt.warnings);
  }

  const packRes = await packArchive({
    inputDir: stageRoot,
    outputPakPath: pakOutPath,
    toolsDir: params.toolsDir,
    version: basePakVersion,
    mountPoint: '../../../',
    jobId: `pack_${buildId}`,
    spawnEnv: params.spawnEnv,
  });

  if (!packRes.ok) {
    throw new Error(
      packRes.error ||
        'RePak could not pack the mod .pak archive. Install RePak in Tools / Dependencies or build a loose .locres patch instead.',
    );
  }

  const pakSize = fs.statSync(pakOutPath).size;
  const localizationDiagnosis = diagnoseLocalizationActivation({
    project: params.project,
    targetCulture: params.targetLang,
    locresBytesWritten: stagedLoc.totalBytesWritten,
    locresEntriesWritten: stagedLoc.totalEntriesWritten,
    georgianEntriesCount,
    pakMountPoint: '../../../',
    pakPath: pakOutPath,
    pakVersion: basePakVersion,
    fonts,
    projectRootPrefix: stagedLoc.projectRoot,
    localizationTargetName: stagedLoc.primaryTargetName,
    stagedLocresPaths: stagedLoc.stagedRelativePaths,
    cultureActivationStrategy: strategy,
    overrideCulture: overrideCult,
  });
  const fontDiagnosis = diagnoseFontRendering({
    fonts,
    replacements: fontReplacements,
    userFonts,
    dryRun: false,
  });

  const manifest = {
    buildId,
    projectId: params.projectId,
    format: 'pak',
    fileName: pakFileName,
    sizeBytes: pakSize,
    sha256: sha256File(pakOutPath),
    pakVersion: basePakVersion,
    stagedFiles: [...stagedLoc.stagedRelativePaths, ...stagedFontFiles],
    fontReplacements,
    localizationDiagnosis,
    fontDiagnosis,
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
    status: warnings.length > 0 ? 'warning' : 'success',
    filesCreated: [pakFileName],
    warnings,
    outputFormat: 'pak',
    isTestBuild: false,
    validationPassed: pakSize > 0,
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

export function installBuiltFileIntoGame(params: {
  projectId: string;
  build: BuildHistoryEntry;
  gameDir: string;
  targetSubdir: string;
  backupsRoot: string;
  gameVersion: string;
}): RestorePoint {
  const builtFile = params.build.outputPath;
  if (!fs.existsSync(builtFile)) {
    throw new Error(`Built patch file does not exist: ${builtFile}`);
  }
  const fileName = path.basename(builtFile);
  const relDest = path.join(params.targetSubdir, fileName);
  const absDest = assertPathInside(params.gameDir, path.join(params.gameDir, relDest));
  const absTargetDir = assertPathInside(params.gameDir, path.join(params.gameDir, params.targetSubdir));
  const alreadyExists = fs.existsSync(absDest);

  // Clean up any stale older QartuGame _P.pak builds in the same ~mods directory
  // (backing them up first so Restore Original reverses cleanly). Never touch base/other mod .pak files!
  const staleQartuPaks: string[] = [];
  if (
    params.build.outputFormat === 'pak' &&
    /^zzz_qartugame_/i.test(fileName) &&
    fs.existsSync(absTargetDir)
  ) {
    try {
      for (const f of fs.readdirSync(absTargetDir, { withFileTypes: true })) {
        if (!f.isFile()) continue;
        if (!/^zzz_qartugame_.*\.pak$/i.test(f.name)) continue;
        if (f.name.toLowerCase() === fileName.toLowerCase()) continue;
        staleQartuPaks.push(path.join(params.targetSubdir, f.name));
      }
    } catch {
      // Ignore unreadable dir
    }
  }

  const filesToReplace = [...(alreadyExists ? [relDest] : []), ...staleQartuPaks];
  const filesToAdd = alreadyExists ? [] : [relDest];

  const rp = createRestorePointForFiles({
    projectId: params.projectId,
    buildId: params.build.id,
    gameDir: params.gameDir,
    backupsRoot: params.backupsRoot,
    gameVersion: params.gameVersion,
    filesToAdd,
    filesToReplace,
  });

  // Remove stale QartuGame .pak files only AFTER their SHA-256 backups are safely written
  for (const staleRel of staleQartuPaks) {
    const staleAbs = assertPathInside(params.gameDir, path.join(params.gameDir, staleRel));
    if (fs.existsSync(staleAbs)) {
      fs.unlinkSync(staleAbs);
    }
  }

  fs.mkdirSync(path.dirname(absDest), { recursive: true });
  fs.copyFileSync(builtFile, absDest);
  return rp;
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
