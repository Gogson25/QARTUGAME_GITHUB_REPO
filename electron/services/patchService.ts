import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { BuildHistoryEntry, RestorePoint, TranslationEntry } from '../../src/shared/types.js';
import { writeLocresCompactV1 } from '../../src/shared/parsers/locresParser.js';
import { assertPathInside } from './pathGuard.js';
import { packArchive } from './archiveService.js';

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
}): BuildHistoryEntry {
  const buildId = `bld_${Date.now()}`;
  const outDir = path.join(params.buildsRoot, params.projectId, buildId);
  const warnings: string[] = [];

  const translatedCount = params.entries.filter((e) => e.translatedText.trim().length > 0).length;
  const textCoveragePct =
    params.entries.length > 0 ? Math.round((translatedCount / params.entries.length) * 100) : 0;

  let fileName = `Game_${params.targetLang}.locres`;
  let outputBuffer: Buffer;

  if (params.format === 'locres') {
    const bin = writeLocresCompactV1(
      params.entries.map((e) => ({
        namespace: e.namespace || 'Default',
        key: e.sourceKey,
        sourceStringHash: e.sourceHash ?? 0,
        value: e.translatedText.trim() || e.sourceText,
      })),
    );
    outputBuffer = Buffer.from(bin);
    fileName = 'Game.locres';
  } else if (params.format === 'po') {
    const lines = [
      'msgid ""',
      'msgstr ""',
      `"Language: ${params.targetLang}\\n"`,
      '"Content-Type: text/plain; charset=UTF-8\\n"',
      '',
    ];
    const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
    for (const e of params.entries) {
      lines.push(`msgctxt "${esc(`${e.namespace}::${e.sourceKey}`)}"`);
      lines.push(`msgid "${esc(e.sourceText)}"`);
      lines.push(`msgstr "${esc(e.translatedText || e.sourceText)}"`);
      lines.push('');
    }
    outputBuffer = Buffer.from(lines.join('\n'), 'utf-8');
    fileName = `Game_${params.targetLang}.po`;
  } else if (params.format === 'csv') {
    const escCsv = (s: string) => `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
    const rows = ['namespace,sourceKey,sourceText,translatedText'];
    for (const e of params.entries) {
      rows.push([e.namespace, e.sourceKey, e.sourceText, e.translatedText].map(escCsv).join(','));
    }
    outputBuffer = Buffer.from(`\uFEFF${rows.join('\n')}`, 'utf-8');
    fileName = `Game_${params.targetLang}.csv`;
  } else {
    outputBuffer = Buffer.from(JSON.stringify(params.entries, null, 2), 'utf-8');
    fileName = `Game_${params.targetLang}.json`;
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
    sizeBytes: outputBuffer.byteLength,
    dryRun: params.dryRun,
    textCoveragePct,
    fontCoveragePct: null,
    audioCoveragePct: null,
    status: warnings.length > 0 ? 'warning' : 'success',
    filesCreated: [fileName],
    warnings,
    outputFormat: params.format,
  };
}

/**
 * Compiles a real Unreal Engine ~mods .pak patch archive using staged Game.locres + RePak.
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
}): Promise<BuildHistoryEntry> {
  const buildId = `bld_${Date.now()}`;
  const outDir = path.join(params.buildsRoot, params.projectId, buildId);
  const safeName = (params.projectName || 'Game').replace(/[^a-zA-Z0-9_-]/g, '_');
  const pakFileName = `zzz_QartuGame_${safeName}_${params.targetLang}_P.pak`;
  const pakOutPath = path.join(outDir, pakFileName);

  const translatedCount = params.entries.filter((e) => e.translatedText.trim().length > 0).length;
  const textCoveragePct =
    params.entries.length > 0 ? Math.round((translatedCount / params.entries.length) * 100) : 0;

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
    return {
      id: buildId,
      projectId: params.projectId,
      version: '1.0.0',
      builtAt: new Date().toISOString(),
      outputPath: pakOutPath,
      sizeBytes: locresBin.byteLength,
      dryRun: true,
      textCoveragePct,
      fontCoveragePct: null,
      audioCoveragePct: null,
      status: 'warning',
      filesCreated: [pakFileName],
      warnings: ['Dry Run mode: .locres compiled in memory; RePak archive creation skipped.'],
      outputFormat: 'pak',
    };
  }

  const stageRoot = path.join(outDir, 'stage');
  const locresStagePath = path.join(stageRoot, 'Content', 'Localization', 'Game', params.targetLang, 'Game.locres');
  fs.mkdirSync(path.dirname(locresStagePath), { recursive: true });
  fs.writeFileSync(locresStagePath, locresBin);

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
  const manifest = {
    buildId,
    projectId: params.projectId,
    format: 'pak',
    fileName: pakFileName,
    sizeBytes: pakSize,
    sha256: sha256File(pakOutPath),
    stagedFiles: [`Content/Localization/Game/${params.targetLang}/Game.locres`],
    createdAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(outDir, 'build-manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');

  return {
    id: buildId,
    projectId: params.projectId,
    version: '1.0.0',
    builtAt: new Date().toISOString(),
    outputPath: pakOutPath,
    sizeBytes: pakSize,
    dryRun: false,
    textCoveragePct,
    fontCoveragePct: null,
    audioCoveragePct: null,
    status: 'success',
    filesCreated: [pakFileName],
    warnings: [],
    outputFormat: 'pak',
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
