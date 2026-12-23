import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  BuildHistoryEntry,
  FontBuildManifestEntry,
  GameFontAsset,
  GameProject,
  RestorePoint,
  TestBuildConfig,
  TranslationEntry,
  UserFontItem,
} from '../../src/shared/types.js';
import { writeLocresCompactV1 } from '../../src/shared/parsers/locresParser.js';
import {
  compilePatchPayloadBytes,
  prepareTestBuildEntries,
  validateCompiledBuildOutput,
} from '../../src/shared/testBuildEngine.js';
import {
  computeFontCoveragePct,
  determineProjectRootPrefix,
  diagnoseFontRendering,
  diagnoseLocalizationActivation,
} from '../../src/shared/localizationDiagnostics.js';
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
 * Safely resolves the relative target install subdirectory inside a game folder.
 */
export function resolveGameLocalizationInstallPath(
  gameDir: string,
  explicitPath: string | undefined,
  format: string,
  targetLang = 'ka',
): string {
  if (explicitPath && explicitPath.trim().length > 0) {
    return explicitPath.trim();
  }
  if (!gameDir || !fs.existsSync(gameDir)) return '';

  // Find Unreal <GameName>/Content/Paks directory if present
  try {
    const topEntries = fs.readdirSync(gameDir, { withFileTypes: true });
    for (const d of topEntries) {
      if (!d.isDirectory()) continue;
      const paksDir = path.join(gameDir, d.name, 'Content', 'Paks');
      if (fs.existsSync(paksDir) && fs.statSync(paksDir).isDirectory()) {
        if (format === 'pak') {
          return path.join(d.name, 'Content', 'Paks', '~mods');
        }
        return path.join(d.name, 'Content', 'Localization', 'Game', targetLang);
      }
    }
    const directPaks = path.join(gameDir, 'Content', 'Paks');
    if (fs.existsSync(directPaks) && fs.statSync(directPaks).isDirectory()) {
      return format === 'pak'
        ? path.join('Content', 'Paks', '~mods')
        : path.join('Content', 'Localization', 'Game', targetLang);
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
  const localizationDiagnosis = diagnoseLocalizationActivation({
    project: params.project,
    targetCulture: params.targetLang,
    locresBytesWritten: outputBuffer.byteLength,
    locresEntriesWritten: params.entries.length,
    georgianEntriesCount,
    pakMountPoint: '../../../',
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
    const pakFileName = `zzz_QartuGame_TEST_${testBuildNumber}_${safeName}_${params.targetLang}_P.pak`;
    const pakOutPath = path.join(outDir, pakFileName);

    const locresBin = Buffer.from(
      writeLocresCompactV1(
        plan.compiledEntries.map((e) => ({
          namespace: e.namespace || 'Default',
          key: e.sourceKey,
          sourceStringHash: e.sourceHash ?? 0,
          value: e.translatedText.trim() || e.sourceText,
        })),
      ),
    );

    const locresValidation = validateCompiledBuildOutput('locres', locresBin, plan.compiledEntries.length);
    warnings.push(...locresValidation.warnings);

    const strategy = params.config.cultureActivationStrategy || 'new_culture';
    const overrideCult = params.config.overrideCulture || 'en';
    const activeCultureForPath = strategy === 'override_existing' && overrideCult ? overrideCult : params.targetLang;
    const projectRoot = determineProjectRootPrefix(params.project, fonts);

    const stageRoot = path.join(outDir, 'stage');
    const locresStagePath = path.join(
      stageRoot,
      projectRoot,
      'Content',
      'Localization',
      'Game',
      activeCultureForPath,
      'Game.locres',
    );
    fs.mkdirSync(path.dirname(locresStagePath), { recursive: true });
    fs.writeFileSync(locresStagePath, locresBin);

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
      });
      fontReplacements = rebuilt.replacements;
      stagedFontFiles = rebuilt.stagedRelativeFiles;
      warnings.push(...rebuilt.warnings);
    }

    const packRes = await packArchive({
      inputDir: stageRoot,
      outputPakPath: pakOutPath,
      toolsDir: params.toolsDir,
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
      locresBytesWritten: locresBin.byteLength,
      locresEntriesWritten: plan.compiledEntries.length,
      georgianEntriesCount,
      pakMountPoint: '../../../',
      pakPath: pakOutPath,
      fonts,
      projectRootPrefix: projectRoot,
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
      includedCount: plan.includedCount,
      excludedCount: plan.excludedCount,
      untranslatedPreservedCount: plan.untranslatedPreservedCount,
      errorSkippedCount: plan.errorSkippedCount,
      stagedFiles: [`Content/Localization/Game/${params.targetLang}/Game.locres`, ...stagedFontFiles],
      fontReplacements,
      localizationDiagnosis,
      fontDiagnosis,
      validationPassed: locresValidation.valid && pakSize > 0,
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

  const localizationDiagnosis = diagnoseLocalizationActivation({
    project: params.project,
    targetCulture: params.targetLang,
    locresBytesWritten: outputBuffer.byteLength,
    locresEntriesWritten: plan.compiledEntries.length,
    georgianEntriesCount,
    pakMountPoint: '../../../',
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

  const locresBin = Buffer.from(
    writeLocresCompactV1(
      params.entries.map((e) => ({
        namespace: e.namespace || 'Default',
        key: e.sourceKey,
        sourceStringHash: e.sourceHash ?? 0,
        value: e.translatedText.trim() || e.sourceText,
      })),
    ),
  );

  if (params.dryRun) {
    const localizationDiagnosis = diagnoseLocalizationActivation({
      project: params.project,
      targetCulture: params.targetLang,
      locresBytesWritten: locresBin.byteLength,
      locresEntriesWritten: params.entries.length,
      georgianEntriesCount,
      pakMountPoint: '../../../',
      pakPath: pakOutPath,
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

  const projectRoot = determineProjectRootPrefix(params.project, fonts);
  const activeCultureForPath = params.targetLang;

  const stageRoot = path.join(outDir, 'stage');
  const locresStagePath = path.join(
    stageRoot,
    projectRoot,
    'Content',
    'Localization',
    'Game',
    activeCultureForPath,
    'Game.locres',
  );
  fs.mkdirSync(path.dirname(locresStagePath), { recursive: true });
  fs.writeFileSync(locresStagePath, locresBin);

  const warnings: string[] = [];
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
    });
    fontReplacements = rebuilt.replacements;
    stagedFontFiles = rebuilt.stagedRelativeFiles;
    warnings.push(...rebuilt.warnings);
  }

  const packRes = await packArchive({
    inputDir: stageRoot,
    outputPakPath: pakOutPath,
    toolsDir: params.toolsDir,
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
    locresBytesWritten: locresBin.byteLength,
    locresEntriesWritten: params.entries.length,
    georgianEntriesCount,
    pakMountPoint: '../../../',
    pakPath: pakOutPath,
    fonts,
    projectRootPrefix: projectRoot,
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
    stagedFiles: [`Content/Localization/Game/${params.targetLang}/Game.locres`, ...stagedFontFiles],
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
  const alreadyExists = fs.existsSync(absDest);

  const rp = createRestorePointForFiles({
    projectId: params.projectId,
    buildId: params.build.id,
    gameDir: params.gameDir,
    backupsRoot: params.backupsRoot,
    gameVersion: params.gameVersion,
    filesToAdd: alreadyExists ? [] : [relDest],
    filesToReplace: alreadyExists ? [relDest] : [],
  });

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
