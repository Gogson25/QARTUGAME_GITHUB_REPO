import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  AppSettings,
  CharacterProfile,
  DiagnosticLogEntry,
  GameProject,
  GeminiBatchEntryInput,
  GeminiThinkingLevel,
  GlossaryTerm,
  ToolRegistryEntry,
  TranslationEntry,
  TranslationMemoryEntry,
  TranslationMode,
} from '../src/shared/types.js';
import { GeminiCredentialStore } from './services/credentialStore.js';
import {
  cancelGeminiJob,
  countTokensWithGemini,
  listAvailableGeminiModels,
  reviewTranslationWithGemini,
  testGeminiModelTranslation,
  translateBatchWithGemini,
} from './services/geminiService.js';
import { inspectFontBinary } from '../src/shared/parsers/fontInspector.js';
import { inspectPakFooter, validateLocalAesKeyFormat } from './services/aesKeyService.js';
import {
  cancelArchiveJob,
  extractArchive,
  getDiskSpace,
  inspectArchive,
  listArchiveEntries,
  packArchive,
  probeArchiveToolCapabilities,
  testRepakWithArchive,
} from './services/archiveService.js';
import { extractAssetsFromDisk } from './services/assetExtractor.js';
import { QartuDatabase } from './services/database.js';
import {
  cancelDependencyInstall,
  checkDependencyUpdates,
  getDefaultToolsDir,
  installDependency,
  listDependencyStatuses,
  repairDependency,
  verifyDependency,
} from './services/dependencyManager.js';
import {
  buildRepakSpawnEnv,
  clearOodleConfig,
  configureOodleDll,
  detectOodleLibraries,
  getOodleConfigState,
} from './services/oodleService.js';
import { cancelOllamaInstall, installOllamaWindows, verifyOllamaModelResponse } from './services/ollamaSetup.js';
import { detectEpicInstallations, detectSteamInstallations, inspectGameDirectory } from './services/gameDetector.js';
import {
  callLocalInference,
  cancelActiveJob,
  checkOllamaStatus,
  deleteOllamaModel,
  detectSystemHardware,
  pullOllamaModel,
} from './services/localAiService.js';
import { runFfmpegConvert, runUAssetLocalize, runUnrealLocres } from './services/locToolService.js';
import { isSafeExternalUrl } from './services/pathGuard.js';
import { buildRealPatchToDisk, executeVerifiedRestore, installBuiltFileIntoGame } from './services/patchService.js';
import { detectInstalledTools, UnrealEngineAdapter } from './services/unrealAdapter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow: BrowserWindow | null = null;
let db: QartuDatabase;
const ueAdapter = new UnrealEngineAdapter();

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#0B0F17',
    title: 'QartuGame — თამაშების ლოკალიზაციის სტუდია',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers() {
  const dataDir = path.join(app.getPath('userData'), 'QartuGame');
  const toolsDir = getDefaultToolsDir(app.getPath('userData'));
  const backupsDir = path.join(dataDir, 'backups');
  const buildsDir = path.join(dataDir, 'builds');
  const geminiCreds = new GeminiCredentialStore(dataDir, safeStorage);

  ipcMain.handle('fs:selectGameDirectory', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('fs:selectFiles', async (_event, filters: unknown) => {
    const validFilters = Array.isArray(filters)
      ? (filters as Array<{ name: string; extensions: string[] }>)
      : [];
    const result = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters: validFilters,
    });
    if (result.canceled) return [];
    return result.filePaths;
  });

  ipcMain.handle('game:detectInstalled', async () => {
    return [...detectSteamInstallations(), ...detectEpicInstallations()];
  });

  ipcMain.handle('game:inspectFolder', async (_event, gameDir: unknown) => {
    if (typeof gameDir !== 'string') throw new Error('Invalid gameDir');
    return inspectGameDirectory(gameDir);
  });

  ipcMain.handle('game:scanDirectory', async (_event, projectId: unknown, gameDir: unknown) => {
    if (typeof projectId !== 'string' || typeof gameDir !== 'string') {
      throw new Error('Invalid scan arguments');
    }
    return ueAdapter.scan(
      projectId,
      gameDir,
      (progress) => {
        mainWindow?.webContents.send('game:scanProgress', progress);
      },
      toolsDir,
    );
  });

  ipcMain.handle(
    'game:extractAssets',
    async (_event, projectId: unknown, gameDir: unknown, relativePaths: unknown) => {
      if (typeof projectId !== 'string' || typeof gameDir !== 'string' || !Array.isArray(relativePaths)) {
        throw new Error('Invalid extract arguments');
      }
      const validPaths = relativePaths.filter((p): p is string => typeof p === 'string');
      return extractAssetsFromDisk(projectId, gameDir, validPaths);
    },
  );

  ipcMain.handle('font:inspectFile', async (_event, fontPath: unknown, projectTexts: unknown) => {
    if (typeof fontPath !== 'string' || !fs.existsSync(fontPath)) {
      throw new Error('Font file not found');
    }
    const buf = fs.readFileSync(fontPath);
    const texts = Array.isArray(projectTexts) ? projectTexts.filter((s): s is string => typeof s === 'string') : [];
    return inspectFontBinary(buf, texts);
  });

  ipcMain.handle('ai:hardwareInfo', async () => detectSystemHardware());

  ipcMain.handle('ai:checkOllama', async (_event, endpoint: unknown) => {
    if (typeof endpoint !== 'string') throw new Error('Invalid endpoint');
    return checkOllamaStatus(endpoint);
  });

  ipcMain.handle('ai:pullOllama', async (_event, endpoint: unknown, model: unknown) => {
    if (typeof endpoint !== 'string' || typeof model !== 'string') {
      return { ok: false, error: 'Invalid arguments' };
    }
    return pullOllamaModel(endpoint, model, (progress) => {
      mainWindow?.webContents.send('ai:pullProgress', progress);
    });
  });

  ipcMain.handle('ai:deleteOllama', async (_event, endpoint: unknown, model: unknown) => {
    if (typeof endpoint !== 'string' || typeof model !== 'string') {
      return { ok: false, error: 'Invalid arguments' };
    }
    return deleteOllamaModel(endpoint, model);
  });

  ipcMain.handle('ai:translateLocal', async (_event, payload: unknown) => {
    if (!payload || typeof payload !== 'object') throw new Error('Invalid payload');
    const p = payload as {
      jobId?: string;
      endpoint: string;
      model: string;
      prompt: string;
      systemPrompt: string;
      provider: 'ollama' | 'llamacpp';
    };
    return callLocalInference(p);
  });

  /* ---- Google Gemini Primary AI Provider (Windows DPAPI Encrypted) ---- */
  ipcMain.handle('gemini:getKeyStatus', async () => geminiCreds.getStatus());
  ipcMain.handle('gemini:saveKey', async (_event, apiKey: unknown) => {
    if (typeof apiKey !== 'string') {
      return { ok: false, status: geminiCreds.getStatus(), error: 'Invalid API key input.' };
    }
    return geminiCreds.saveKey(apiKey);
  });
  ipcMain.handle('gemini:clearKey', async () => geminiCreds.clearKey());
  ipcMain.handle('gemini:listModels', async () => {
    const status = geminiCreds.getStatus();
    return listAvailableGeminiModels(geminiCreds.getApiKey(), status.source);
  });
  ipcMain.handle('gemini:testModel', async (_event, model: unknown) => {
    const modelId = typeof model === 'string' && model.trim() ? model.trim() : 'gemini-helium';
    return testGeminiModelTranslation(geminiCreds.getApiKey(), modelId);
  });
  ipcMain.handle('gemini:translateBatch', async (_event, payload: unknown) => {
    if (!payload || typeof payload !== 'object') {
      return { ok: false, model: '', results: [], error: 'Invalid payload.' };
    }
    const p = payload as {
      jobId?: string;
      model: string;
      thinkingLevel?: GeminiThinkingLevel;
      gameTitle?: string;
      mode: TranslationMode;
      profile: string;
      gameInstructions: string;
      entries: GeminiBatchEntryInput[];
      characters: CharacterProfile[];
      glossary: GlossaryTerm[];
      approvedExamples: Array<{ sourceText: string; targetText: string; speaker?: string }>;
    };
    return translateBatchWithGemini(geminiCreds.getApiKey(), p);
  });
  ipcMain.handle('gemini:reviewTranslation', async (_event, payload: unknown) => {
    if (!payload || typeof payload !== 'object') {
      return {
        reviewedAt: new Date().toISOString(),
        model: '',
        meaningPreserved: true,
        hasIssue: false,
        warnings: [],
        suggestions: [],
        error: 'Invalid payload.',
      };
    }
    const p = payload as {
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
    };
    return reviewTranslationWithGemini(geminiCreds.getApiKey(), p);
  });
  ipcMain.handle('gemini:countTokens', async (_event, model: unknown, text: unknown) => {
    if (typeof model !== 'string' || typeof text !== 'string') return { tokens: null, exact: false };
    return countTokensWithGemini(geminiCreds.getApiKey(), model, text);
  });

  ipcMain.handle('ai:cancelJob', async (_event, jobId: unknown) => {
    if (typeof jobId !== 'string') return false;
    return cancelGeminiJob(jobId) || cancelActiveJob(jobId);
  });

  ipcMain.handle('aes:validate', async (_event, archivePath: unknown, hexKey: unknown) => {
    if (typeof archivePath !== 'string' || typeof hexKey !== 'string') {
      return { valid: false, reason: 'Invalid arguments' };
    }
    const fmt = validateLocalAesKeyFormat(hexKey);
    if (!fmt.validFormat) return { valid: false, reason: fmt.reason };
    const pak = inspectPakFooter(archivePath);
    if (!pak.isPak) return { valid: false, reason: pak.reason };
    return {
      valid: true,
      reason: 'AES-256 key format validated (64 hex). Unpacking encrypted archives requires RePak/Retoc CLI adapter.',
    };
  });

  const attachOodleState = (entry: ToolRegistryEntry): ToolRegistryEntry => {
    if (entry.id !== 'repak') return entry;
    const oodleState = getOodleConfigState(toolsDir, db);
    return {
      ...entry,
      oodleState,
      archiveVerified: oodleState.verificationState === 'verified_on_archive',
    };
  };

  ipcMain.handle('tools:list', async () => listDependencyStatuses(toolsDir, getOodleConfigState(toolsDir, db)));
  ipcMain.handle('tools:getDir', async () => toolsDir);
  ipcMain.handle('tools:checkAll', async () => listDependencyStatuses(toolsDir, getOodleConfigState(toolsDir, db)));
  ipcMain.handle('tools:checkUpdates', async () => {
    const list = await checkDependencyUpdates(toolsDir, (event) => {
      mainWindow?.webContents.send('tools:progress', event);
    });
    return list.map(attachOodleState);
  });
  ipcMain.handle('tools:install', async (_event, toolId: unknown) => {
    if (typeof toolId !== 'string') throw new Error('Invalid toolId');
    const res = await installDependency(toolsDir, toolId, (event) => {
      mainWindow?.webContents.send('tools:progress', event);
    });
    return { ...res, tool: attachOodleState(res.tool) };
  });
  ipcMain.handle('tools:repair', async (_event, toolId: unknown) => {
    if (typeof toolId !== 'string') throw new Error('Invalid toolId');
    const res = await repairDependency(toolsDir, toolId, (event) => {
      mainWindow?.webContents.send('tools:progress', event);
    });
    return { ...res, tool: attachOodleState(res.tool) };
  });
  ipcMain.handle('tools:verify', async (_event, toolId: unknown) => {
    if (typeof toolId !== 'string') throw new Error('Invalid toolId');
    const res = await verifyDependency(toolsDir, toolId, (event) => {
      mainWindow?.webContents.send('tools:progress', event);
    });
    return attachOodleState(res);
  });
  ipcMain.handle('tools:cancelInstall', async (_event, toolId: unknown) => {
    if (typeof toolId !== 'string') return false;
    return cancelDependencyInstall(toolId);
  });

  /* ---- Oodle Library Detection, Validation, Safe Staging & Real PAK Testing ---- */
  ipcMain.handle('oodle:getState', async () => getOodleConfigState(toolsDir, db));
  ipcMain.handle('oodle:detect', async (_event, gameDir: unknown) => {
    const targetDir =
      typeof gameDir === 'string' && gameDir.trim()
        ? gameDir.trim()
        : db.getProjects()[0]?.gameDir;
    return detectOodleLibraries(targetDir);
  });
  ipcMain.handle('oodle:browseDll', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Oodle Compression Library (oo2core_*.dll)', extensions: ['dll'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return result.filePaths[0];
  });
  ipcMain.handle('oodle:configureDll', async (_event, dllPath: unknown) => {
    if (typeof dllPath !== 'string' || !dllPath.trim()) {
      return {
        ok: false,
        state: getOodleConfigState(toolsDir, db),
        error: 'DLL path must be a non-empty string.',
      };
    }
    return configureOodleDll(toolsDir, dllPath, db);
  });
  ipcMain.handle('oodle:clear', async () => clearOodleConfig(toolsDir, db));
  ipcMain.handle('oodle:testArchive', async (_event, archivePath: unknown, aesKey: unknown) => {
    if (typeof archivePath !== 'string' || !archivePath.trim()) {
      throw new Error('Archive path is required.');
    }
    return testRepakWithArchive({
      archivePath,
      toolsDir,
      db,
      aesKey: typeof aesKey === 'string' ? aesKey : undefined,
    });
  });
  ipcMain.handle('ollama:install', async () =>
    installOllamaWindows(toolsDir, (event) => {
      mainWindow?.webContents.send('ollama:progress', event);
    }),
  );
  ipcMain.handle('ollama:cancelInstall', async () => cancelOllamaInstall());
  ipcMain.handle('ollama:testModel', async (_event, endpoint: unknown, model: unknown) => {
    if (typeof endpoint !== 'string' || typeof model !== 'string') {
      return { ok: false, error: 'Invalid model verification parameters.' };
    }
    return verifyOllamaModelResponse(endpoint, model);
  });
  ipcMain.handle('tools:openDir', async () => {
    fs.mkdirSync(toolsDir, { recursive: true });
    const err = await shell.openPath(toolsDir);
    return err === '';
  });

  /* ---- Disk-based Multi-GB Archive Explorer (.pak / .utoc / .ucas) ---- */
  ipcMain.handle('archive:selectFile', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Unreal Engine Archives', extensions: ['pak', 'utoc', 'ucas'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return result.filePaths[0];
  });
  ipcMain.handle('archive:selectOutputDir', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    return result.filePaths[0];
  });
  ipcMain.handle('archive:diskSpace', async (_event, targetDir: unknown) => {
    if (typeof targetDir !== 'string' || !targetDir.trim()) {
      throw new Error('Invalid target directory');
    }
    return getDiskSpace(targetDir);
  });
  ipcMain.handle('archive:probeTool', async (_event, tool: unknown) => {
    const valid = tool === 'retoc' ? 'retoc' : 'repak';
    return probeArchiveToolCapabilities(toolsDir, valid);
  });
  ipcMain.handle('archive:inspect', async (_event, archivePath: unknown, aesKey: unknown) => {
    if (typeof archivePath !== 'string') throw new Error('Invalid archive path');
    const oodleState = getOodleConfigState(toolsDir, db);
    const spawnEnv = buildRepakSpawnEnv(toolsDir, oodleState);
    return inspectArchive(archivePath, toolsDir, typeof aesKey === 'string' ? aesKey : undefined, {
      spawnEnv,
      oodleState,
    });
  });
  ipcMain.handle('archive:list', async (_event, archivePath: unknown, jobId: unknown, aesKey: unknown) => {
    if (typeof archivePath !== 'string' || typeof jobId !== 'string') {
      throw new Error('Invalid archive list arguments');
    }
    const oodleState = getOodleConfigState(toolsDir, db);
    const spawnEnv = buildRepakSpawnEnv(toolsDir, oodleState);
    return listArchiveEntries(
      archivePath,
      toolsDir,
      jobId,
      (event) => mainWindow?.webContents.send('archive:progress', event),
      typeof aesKey === 'string' ? aesKey : undefined,
      { spawnEnv, oodleState },
    );
  });
  ipcMain.handle('archive:extract', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') throw new Error('Invalid extract params');
    const p = params as {
      archivePath: string;
      outputDir: string;
      selectedPaths?: string[];
      aesKey?: string;
      jobId: string;
    };
    const oodleState = getOodleConfigState(toolsDir, db);
    const spawnEnv = buildRepakSpawnEnv(toolsDir, oodleState);
    return extractArchive({
      ...p,
      toolsDir,
      spawnEnv,
      onProgress: (event) => mainWindow?.webContents.send('archive:progress', event),
    });
  });
  ipcMain.handle('archive:pack', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') throw new Error('Invalid pack params');
    const p = params as {
      inputDir: string;
      outputPakPath: string;
      version?: string;
      mountPoint?: string;
      jobId: string;
    };
    const oodleState = getOodleConfigState(toolsDir, db);
    const spawnEnv = buildRepakSpawnEnv(toolsDir, oodleState);
    return packArchive({
      ...p,
      toolsDir,
      spawnEnv,
      onProgress: (event) => mainWindow?.webContents.send('archive:progress', event),
    });
  });
  ipcMain.handle('archive:cancel', async (_event, jobId: unknown) => {
    if (typeof jobId !== 'string') return false;
    return cancelArchiveJob(jobId);
  });

  /* ---- External Localization CLI Adapters ---- */
  ipcMain.handle('tool:unreallocres', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') return { ok: false, stdout: '', stderr: '', error: 'Invalid params' };
    const p = params as { mode: 'export' | 'import'; locresPath: string; targetPath: string };
    return runUnrealLocres({ toolsDir, mode: p.mode, locresPath: p.locresPath, targetPath: p.targetPath });
  });
  ipcMain.handle('tool:uassetlocalize', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') return { ok: false, stdout: '', stderr: '', error: 'Invalid params' };
    const p = params as { mode: 'extract' | 'import'; inputPath: string; outputPath: string };
    return runUAssetLocalize({ toolsDir, mode: p.mode, inputPath: p.inputPath, outputPath: p.outputPath });
  });
  ipcMain.handle('tool:ffmpeg', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') return { ok: false, stdout: '', stderr: '', error: 'Invalid params' };
    const p = params as { inputPath: string; outputPath: string; format: 'wav' | 'ogg' | 'mp3' };
    return runFfmpegConvert({ toolsDir, inputPath: p.inputPath, outputPath: p.outputPath, format: p.format });
  });
  ipcMain.handle('shell:showItemInFolder', async (_event, targetPath: unknown) => {
    if (typeof targetPath !== 'string' || !fs.existsSync(targetPath)) return false;
    shell.showItemInFolder(targetPath);
    return true;
  });

  ipcMain.handle(
    'build:patch',
    async (_event, projectId: unknown, entries: unknown, format: unknown, dryRun: unknown) => {
      const id = typeof projectId === 'string' ? projectId : '';
      const validEntries = Array.isArray(entries) ? (entries as TranslationEntry[]) : db.getEntries(id);
      const validFormat =
        format === 'locres' || format === 'po' || format === 'csv' || format === 'json' ? format : 'locres';
      const project = db.getProjects().find((p) => p.id === id);
      const build = buildRealPatchToDisk({
        projectId: id,
        buildsRoot: buildsDir,
        entries: validEntries,
        format: validFormat,
        dryRun: Boolean(dryRun),
        targetLang: project?.targetLanguage ?? 'ka',
      });
      db.saveBuild(build);
      return build;
    },
  );

  ipcMain.handle('build:install', async (_event, projectId: unknown, buildId: unknown) => {
    const id = typeof projectId === 'string' ? projectId : '';
    const bId = typeof buildId === 'string' ? buildId : '';
    const project = db.getProjects().find((p) => p.id === id);
    const build = db.getBuildById(bId);
    if (!project) return { installed: false, error: 'Project not found.' };
    if (!build) return { installed: false, error: 'Build record not found.' };
    if (project.antiCheatDetected) {
      return { installed: false, error: `Refusing to install patch: ${project.antiCheatName ?? 'Anti-cheat'} detected.` };
    }
    if (!project.patchInstallPath) {
      return { installed: false, error: 'Verified patch install path is not configured for this project.' };
    }
    try {
      const rp = installBuiltFileIntoGame({
        projectId: id,
        build,
        gameDir: project.gameDir,
        targetSubdir: project.patchInstallPath,
        backupsRoot: backupsDir,
        gameVersion: project.engineVersion,
      });
      db.saveRestorePoint(rp);
      return { installed: true, restorePoint: rp };
    } catch (err) {
      return { installed: false, error: err instanceof Error ? err.message : 'Installation failed.' };
    }
  });

  ipcMain.handle('build:restore', async (_event, projectId: unknown, restorePointId: unknown) => {
    const id = typeof projectId === 'string' ? projectId : '';
    const rpId = typeof restorePointId === 'string' ? restorePointId : '';
    const project = db.getProjects().find((p) => p.id === id);
    const rp = db.getRestorePointById(rpId);
    if (!project || !rp) {
      return { restored: false, filesRemoved: 0, filesRestored: 0, error: 'Project or restore point not found.' };
    }
    try {
      const result = executeVerifiedRestore({
        gameDir: project.gameDir,
        backupsRoot: backupsDir,
        restorePoint: rp,
      });
      db.saveRestorePoint({ ...rp, active: false });
      return { restored: true, ...result };
    } catch (err) {
      return {
        restored: false,
        filesRemoved: 0,
        filesRestored: 0,
        error: err instanceof Error ? err.message : 'Restore failed.',
      };
    }
  });

  ipcMain.handle('shell:openExternalSafe', async (_event, url: unknown) => {
    if (typeof url !== 'string' || !isSafeExternalUrl(url)) return false;
    await shell.openExternal(url);
    return true;
  });

  ipcMain.handle('diag:export', async (_event, projectId: unknown) => {
    const save = await dialog.showSaveDialog({
      defaultPath: 'qartugame-diagnostics.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (save.canceled || !save.filePath) return { filePath: null };
    const report = {
      app: 'QartuGame',
      version: app.getVersion(),
      generatedAt: new Date().toISOString(),
      hardware: detectSystemHardware(),
      tools: detectInstalledTools(toolsDir).map((t) => ({ id: t.id, installed: t.installed, version: t.version })),
      projectsCount: db.getProjects().length,
      logs: db.getLogs(typeof projectId === 'string' ? projectId : undefined),
    };
    fs.writeFileSync(save.filePath, JSON.stringify(report, null, 2), 'utf-8');
    return { filePath: save.filePath };
  });

  /* ---- Full SQLite persistence ---- */
  ipcMain.handle('db:getSettings', async () => {
    const raw = db.getAppSettings();
    const { oodleConfig: _ignored, ...rest } = raw;
    return rest as Partial<AppSettings>;
  });
  ipcMain.handle('db:saveSettings', async (_event, settings: unknown) => {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return false;
    db.saveAppSettings(settings as Record<string, unknown>);
    return true;
  });
  ipcMain.handle('db:getProjects', async () => db.getProjects());
  ipcMain.handle('db:saveProject', async (_event, project: unknown) => {
    if (!project || typeof project !== 'object') return false;
    db.saveProject(project as GameProject);
    return true;
  });
  ipcMain.handle('db:deleteProject', async (_event, projectId: unknown) => {
    if (typeof projectId !== 'string') return false;
    db.deleteProject(projectId);
    return true;
  });
  ipcMain.handle('db:getEntries', async (_event, projectId: unknown) =>
    typeof projectId === 'string' ? db.getEntries(projectId) : [],
  );
  ipcMain.handle('db:saveEntries', async (_event, projectId: unknown, entries: unknown) => {
    if (typeof projectId !== 'string' || !Array.isArray(entries)) return false;
    db.saveEntries(projectId, entries as TranslationEntry[]);
    return true;
  });
  ipcMain.handle('db:getGlossary', async (_event, projectId: unknown) =>
    typeof projectId === 'string' ? db.getGlossary(projectId) : [],
  );
  ipcMain.handle('db:saveGlossary', async (_event, projectId: unknown, terms: unknown) => {
    if (typeof projectId !== 'string' || !Array.isArray(terms)) return false;
    db.saveGlossary(projectId, terms as GlossaryTerm[]);
    return true;
  });
  ipcMain.handle('db:getCharacters', async (_event, projectId: unknown) =>
    typeof projectId === 'string' ? db.getCharacters(projectId) : [],
  );
  ipcMain.handle('db:saveCharacters', async (_event, projectId: unknown, characters: unknown) => {
    if (typeof projectId !== 'string' || !Array.isArray(characters)) return false;
    db.saveCharacters(projectId, characters as CharacterProfile[]);
    return true;
  });
  ipcMain.handle('db:getTm', async () => db.getTm());
  ipcMain.handle('db:saveTm', async (_event, entries: unknown) => {
    if (!Array.isArray(entries)) return false;
    db.saveTm(entries as TranslationMemoryEntry[]);
    return true;
  });
  ipcMain.handle('db:getBuilds', async (_event, projectId: unknown) =>
    typeof projectId === 'string' ? db.getBuilds(projectId) : [],
  );
  ipcMain.handle('db:getRestorePoints', async (_event, projectId: unknown) =>
    typeof projectId === 'string' ? db.getRestorePoints(projectId) : [],
  );
  ipcMain.handle('db:getLogs', async (_event, projectId: unknown) =>
    db.getLogs(typeof projectId === 'string' ? projectId : undefined),
  );
  ipcMain.handle('db:saveLog', async (_event, log: unknown) => {
    if (!log || typeof log !== 'object') return false;
    db.saveLog(log as DiagnosticLogEntry);
    return true;
  });
}

void app.whenReady().then(async () => {
  const dataDir = path.join(app.getPath('userData'), 'QartuGame');
  db = new QartuDatabase(dataDir);
  await db.init();
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
