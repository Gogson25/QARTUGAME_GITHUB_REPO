import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, safeStorage, shell } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  AppSettings,
  ArtworkCandidate,
  ArtworkMetadata,
  AudioAsset,
  BuildHistoryEntry,
  CharacterProfile,
  DiagnosticLogEntry,
  EntriesPageRequest,
  GameFontAsset,
  GameProject,
  GeminiBatchEntryInput,
  GeminiThinkingLevel,
  GeminiUsageRecord,
  GlossaryTerm,
  KnowledgeBaseEntry,
  ProjectBackupRecord,
  RecoveryPoint,
  ResourceFingerprint,
  SubtitleCue,
  TestBuildConfig,
  TmPageRequest,
  TmUsageEvent,
  ToolRegistryEntry,
  TranslationCheckpoint,
  TranslationEntry,
  TranslationMemoryEntry,
  TranslationMode,
  UpdateChannel,
  WorkflowStage,
} from '../src/shared/types.js';
import { confirmPortableUpdateStartup, QartuUpdaterService } from './services/updaterService.js';
import { QartuTrayService, resolveAppIconPath } from './services/trayService.js';
import {
  decideWindowCloseAction,
  decideWindowMinimizeAction,
  resolveCloseToTrayEnabled,
  restoreMainWindowSafe,
  sendTrayNavigationWhenReady,
} from '../src/shared/trayUtils.js';
import { isSafeUpdateUrl, QARTUGAME_RELEASES_HTML_URL } from '../src/shared/updaterUtils.js';
import { compareGameUpdate } from './services/gameUpdateService.js';
import {
  createProjectBackup,
  deleteProjectBackupSafe,
  restoreProjectBackup,
  restoreProjectRecoveryPoint,
  saveProjectRecoveryPoint,
  validateProjectBackup,
} from './services/backupService.js';
import { executeDiagnosticRepairAction, runFullSystemDiagnostics } from './services/diagnosticsService.js';
import { ExternalMetadataCredentialStore, GeminiCredentialStore } from './services/credentialStore.js';
import {
  fetchAndCacheOfficialArtwork,
  resolveGameArtworkPreview,
  searchArtworkCandidates,
  selectArtworkCandidate,
  testExternalArtworkProviders,
  uploadCustomArtworkFile,
} from './services/artworkService.js';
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
import { resolveUnityHelperTooling } from './services/unityToolResolver.js';
import {
  cancelAllArchiveJobs,
  cancelArchiveJob,
  comparePakArchives,
  extractArchive,
  getDiskSpace,
  inspectArchive,
  listArchiveEntries,
  packArchive,
  probeArchiveToolCapabilities,
  testRepakWithArchive,
} from './services/archiveService.js';
import { extractAssetsFromDisk } from './services/assetExtractor.js';
import { autoAnalyzeAndExtractGame } from './services/autoExtractPipeline.js';
import { cancelAnalysisJob, runAutoAnalyzeInWorker } from './services/workerPool.js';
import {
  downloadAndInstallGoogleFont,
  loadCachedGoogleFontsCatalog,
  syncGoogleFontsCatalogFromApi,
} from './services/googleFontsService.js';
import { getAppLogger, initAppLogger } from './services/loggerService.js';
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
import {
  detectEpicInstallations,
  detectGameExecutables,
  detectInstalledGames,
  detectSteamInstallations,
  getLauncherInstallShortcuts,
  inspectGameDirectory,
  launchGameExecutableSafe,
} from './services/gameDetector.js';
import {
  callLocalInference,
  cancelActiveJob,
  cancelAllLocalAiJobs,
  checkOllamaStatus,
  deleteOllamaModel,
  detectSystemHardware,
  pullOllamaModel,
} from './services/localAiService.js';
import { runFfmpegConvert, runUeHelper, runUnrealLocres } from './services/locToolService.js';
import { isSafeExternalUrl } from './services/pathGuard.js';
import {
  extractTranslatedProjectTexts,
} from '../src/shared/fontAnalyzer.js';
import {
  computeFontWorkflowStatus,
  isLegacyLocalizationFolderPath,
} from '../src/shared/localizationDiagnostics.js';
import {
  deleteUserFontSafely,
  getGlobalFontUsage,
  GLOBAL_USER_FONTS_PROJECT_ID,
  importUserFontBuffers,
  importUserFontFilesFromDisk,
  inspectUserFontsForProjectTexts,
  migrateProjectUserFontsToGlobal,
  readSafeFontPreviewBytes,
  runFontDiagnosticsForProject,
  scanAndExtractProjectFonts,
} from './services/fontService.js';
import {
  buildPakPatchToDisk,
  buildRealPatchToDisk,
  createTestBuildToDisk,
  executeVerifiedRestore,
  installBuiltArtifactsIntoModsFolder,
  resolveEffectiveUnrealGameRoot,
  resolveGameLocalizationInstallPath,
  verifyActiveRestorePointInstalled,
} from './services/patchService.js';
import { detectInstalledTools, UnrealEngineAdapter } from './services/unrealAdapter.js';
import { getEngineAdapterForDirectory, getUnityEngineAdapter } from './services/engineRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow: BrowserWindow | null = null;
let db: QartuDatabase;
let updaterService: QartuUpdaterService | null = null;
let trayService: QartuTrayService | null = null;
let isQuitting = false;
let pendingFlushResolve: ((res: { unsavedCount: number; timedOut: boolean }) => void) | null = null;
let lastCustomContextMenuAt = 0;
const ueAdapter = new UnrealEngineAdapter();

function getPersistedInterfaceLang(): 'ka' | 'en' {
  try {
    const raw = db?.getAppSettings();
    return raw?.interfaceLang === 'en' ? 'en' : 'ka';
  } catch {
    return 'ka';
  }
}

function isCloseToTrayEnabled(): boolean {
  try {
    const raw = db?.getAppSettings();
    return resolveCloseToTrayEnabled(raw as Partial<AppSettings> | undefined);
  } catch {
    return true;
  }
}

function restoreMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  restoreMainWindowSafe(mainWindow, {
    onAppFocus: () => {
      try {
        app.focus({ steal: true });
      } catch {
        // Ignore on platforms where steal option is unsupported
      }
    },
    schedulePostFocus: (fn) => {
      setImmediate(fn);
    },
  });
}

function shutdownOwnedResources(): void {
  updaterService?.stopScheduler();
  cancelAllArchiveJobs();
  cancelAllLocalAiJobs();
  trayService?.destroy();
  trayService = null;
  db?.flushAndCheckpoint();
}

function requestFullExit(): void {
  if (isQuitting) return;
  isQuitting = true;
  shutdownOwnedResources();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.close();
    }
  }
  app.quit();
}

function createWindow() {
  const windowIconPath =
    trayService?.getIconPath() ??
    resolveAppIconPath({
      isPackaged: app.isPackaged,
      appPath: app.getAppPath(),
      resourcesPath: process.resourcesPath,
    });

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 640,
    minHeight: 520,
    frame: false,
    thickFrame: true,
    resizable: true,
    backgroundColor: '#0B0F17',
    title: 'QartuGame — თამაშების ლოკალიზაციის სტუდია',
    autoHideMenuBar: true,
    icon: windowIconPath ?? undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const emitMaxState = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:maximizedChanged', mainWindow.isMaximized() || mainWindow.isFullScreen());
    }
  };
  mainWindow.on('maximize', emitMaxState);
  mainWindow.on('unmaximize', emitMaxState);
  mainWindow.on('enter-full-screen', emitMaxState);
  mainWindow.on('leave-full-screen', emitMaxState);

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  mainWindow.webContents.on('context-menu', (_event, params) => {
    try {
      if (Date.now() - lastCustomContextMenuAt < 150) {
        return;
      }
      if (!mainWindow || mainWindow.isDestroyed()) {
        return;
      }
      const { editFlags } = params;
      const hasText = String(clipboard.readText()).trim().length > 0;
      const menuTemplate: MenuItemConstructorOptions[] = [
        { role: 'undo', label: 'დაბრუნება (Undo)', enabled: editFlags.canUndo },
        { role: 'redo', label: 'გამეორება (Redo)', enabled: editFlags.canRedo },
        { type: 'separator' },
        { role: 'cut', label: 'ამოჭრა (Cut)', enabled: editFlags.canCut },
        { role: 'copy', label: 'კოპირება (Copy)', enabled: editFlags.canCopy },
        { role: 'paste', label: 'ჩასმა (Paste)', enabled: editFlags.canPaste && hasText },
        { role: 'delete', label: 'წაშლა (Delete)', enabled: editFlags.canDelete },
        { type: 'separator' },
        { role: 'selectAll', label: 'ყველას მონიშვნა' },
      ];
      const menu = Menu.buildFromTemplate(menuTemplate);
      menu.popup({ window: mainWindow });
    } catch (err) {
      console.error('Context menu error:', err);
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
  }

  mainWindow.on('minimize', () => {
    decideWindowMinimizeAction({
      isQuitting,
      closeToTray: isCloseToTrayEnabled(),
    });
    // Minimize must remain a normal OS taskbar minimize and must never hide to System Tray.
  });

  mainWindow.on('close', (event: Electron.Event) => {
    const action = decideWindowCloseAction({
      isQuitting,
      closeToTray: isCloseToTrayEnabled(),
    });
    if (action === 'hide' && trayService?.isActive()) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers() {
  const dataDir = path.join(app.getPath('userData'), 'QartuGame');
  const toolsDir = getDefaultToolsDir(app.getPath('userData'));
  const backupsDir = path.join(dataDir, 'backups');
  const projectBackupsRoot = path.join(dataDir, 'project-backups');
  const buildsDir = path.join(dataDir, 'builds');
  const testBuildsDir = path.join(dataDir, 'test-builds');
  const artworkCacheRoot = path.join(dataDir, 'artwork-cache');
  const geminiCreds = new GeminiCredentialStore(dataDir, safeStorage);
  const externalCreds = new ExternalMetadataCredentialStore(dataDir, safeStorage);

  ipcMain.on('app:getVersion', (event) => {
    event.returnValue = app.getVersion();
  });

  ipcMain.on('context-menu:claim', (event) => {
    lastCustomContextMenuAt = Date.now();
    event.returnValue = true;
  });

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

  ipcMain.handle('game:detectInstalled', async (_event, options: unknown) => {
    const includeUncertain = Boolean(
      options && typeof options === 'object' && (options as { includeUncertain?: boolean }).includeUncertain,
    );
    return detectInstalledGames({ includeUncertain });
  });

  ipcMain.handle('game:inspectFolder', async (_event, gameDir: unknown) => {
    if (typeof gameDir !== 'string') throw new Error('Invalid gameDir');
    return inspectGameDirectory(gameDir);
  });

  ipcMain.handle('game:scanDirectory', async (_event, projectId: unknown, gameDir: unknown) => {
    if (typeof projectId !== 'string' || typeof gameDir !== 'string') {
      throw new Error('Invalid scan arguments');
    }
    const { adapter } = getEngineAdapterForDirectory(gameDir);
    return adapter.scan(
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

  ipcMain.handle('game:getLauncherShortcuts', async () => {
    return getLauncherInstallShortcuts();
  });

  ipcMain.handle('game:cancelJob', async (_event, jobId: unknown) => {
    if (typeof jobId !== 'string') return false;
    return cancelAnalysisJob(jobId);
  });

  ipcMain.handle('game:autoAnalyzeAndExtract', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') throw new Error('Invalid auto-extract params');
    const p = params as {
      projectId: string;
      gameDir: string;
      aesKey?: string;
      sourceLanguage?: string;
      targetLanguage?: string;
      profile?: 'localization_only' | 'localization_and_fonts' | 'full_advanced';
      jobId?: string;
    };
    if (typeof p.projectId !== 'string' || typeof p.gameDir !== 'string') {
      throw new Error('projectId and gameDir are required.');
    }
    const workspaceRoot = path.join(dataDir, 'workspaces');
    const oodleState = getOodleConfigState(toolsDir, db);
    const spawnEnv = buildRepakSpawnEnv(toolsDir, oodleState);
    return runAutoAnalyzeInWorker({
      jobId: typeof p.jobId === 'string' ? p.jobId : undefined,
      projectId: p.projectId,
      gameDir: p.gameDir,
      toolsDir,
      resourcesPath: (process as { resourcesPath?: string }).resourcesPath,
      workspaceRoot,
      aesKey: typeof p.aesKey === 'string' ? p.aesKey : undefined,
      sourceLanguage: typeof p.sourceLanguage === 'string' ? p.sourceLanguage : undefined,
      targetLanguage: typeof p.targetLanguage === 'string' ? p.targetLanguage : 'ka',
      profile: p.profile,
      spawnEnv,
      oodleState,
      onProgress: (progress) => mainWindow?.webContents.send('game:scanProgress', progress),
    });
  });

  ipcMain.handle('window:minimize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.minimize();
      return true;
    }
    return false;
  });

  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });

  ipcMain.handle('window:close', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.close();
      return true;
    }
    return false;
  });

  ipcMain.handle('window:isMaximized', () => {
    return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized());
  });

  ipcMain.handle('fonts:getGoogleCatalog', async () => {
    return loadCachedGoogleFontsCatalog(dataDir);
  });

  ipcMain.handle('fonts:syncGoogleCatalog', async (_event, apiKey: unknown) => {
    return syncGoogleFontsCatalogFromApi({
      dataDir,
      apiKey: typeof apiKey === 'string' ? apiKey : undefined,
    });
  });

  ipcMain.handle('fonts:downloadGoogleFont', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') throw new Error('Invalid font download params');
    const p = params as { fontId: string; variantIndex?: number; projectTexts?: string[] };
    if (typeof p.fontId !== 'string') throw new Error('fontId is required');
    return downloadAndInstallGoogleFont({
      dataDir,
      db,
      fontId: p.fontId,
      variantIndex: typeof p.variantIndex === 'number' ? p.variantIndex : 0,
      projectTexts: Array.isArray(p.projectTexts)
        ? p.projectTexts.filter((x): x is string => typeof x === 'string')
        : undefined,
    });
  });

  ipcMain.handle('font:inspectFile', async (_event, fontPath: unknown, projectTexts: unknown) => {
    if (typeof fontPath !== 'string' || !fs.existsSync(fontPath)) {
      throw new Error('Font file not found');
    }
    const stat = fs.statSync(fontPath);
    const buf = fs.readFileSync(fontPath);
    const texts = Array.isArray(projectTexts) ? projectTexts.filter((s): s is string => typeof s === 'string') : [];
    const result = inspectFontBinary(buf, texts);
    return { ...result, fileSizeBytes: stat.size };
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
  ipcMain.handle('archive:compare', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') throw new Error('Invalid compare params');
    const p = params as {
      archivePathA: string;
      archivePathB: string;
      aesKeyA?: string;
      aesKeyB?: string;
      jobId?: string;
    };
    const oodleState = getOodleConfigState(toolsDir, db);
    const spawnEnv = buildRepakSpawnEnv(toolsDir, oodleState);
    return comparePakArchives({
      archivePathA: p.archivePathA,
      archivePathB: p.archivePathB,
      toolsDir,
      aesKeyA: p.aesKeyA,
      aesKeyB: p.aesKeyB,
      jobId: p.jobId,
      spawnEnv,
      oodleState,
    });
  });

  /* ---- External Localization CLI Adapters ---- */
  ipcMain.handle('tool:unreallocres', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') return { ok: false, stdout: '', stderr: '', error: 'Invalid params' };
    const p = params as { mode: 'export' | 'import'; locresPath: string; targetPath: string };
    return runUnrealLocres({ toolsDir, mode: p.mode, locresPath: p.locresPath, targetPath: p.targetPath });
  });
  ipcMain.handle('tool:uehelper', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') return { ok: false, stdout: '', stderr: '', error: 'Invalid params' };
    const p = params as {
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
    };
    return runUeHelper({
      toolsDir,
      mode: p.mode,
      inputPath: p.inputPath,
      outputPath: p.outputPath,
      extraJsonPath: p.extraJsonPath,
      aesKey: p.aesKey,
    });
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

  const executeMainBuild = async (params: {
    projectId: string;
    entries: TranslationEntry[];
    format: 'locres' | 'po' | 'csv' | 'json' | 'pak';
    dryRun: boolean;
    options?: {
      deployToGame?: boolean;
      targetModsDir?: string;
      cultureActivationStrategy?: 'override_all' | 'override_existing' | 'selected_cultures' | 'both' | 'new_culture';
      overrideCulture?: string;
    };
  }): Promise<BuildHistoryEntry> => {
    const project = db.getProjects().find((p) => p.id === params.projectId);
    const targetLang = project?.targetLanguage ?? 'ka';
    const projectFonts = db.getFonts(params.projectId);
    const userFonts = db.getUserFonts(params.projectId);
    const strategy = params.options?.cultureActivationStrategy;
    const overrideCulture = params.options?.overrideCulture;
    const targetModsDir = params.options?.targetModsDir?.trim() || undefined;

    let build: BuildHistoryEntry;
    if (params.format === 'pak') {
      const oodleState = getOodleConfigState(toolsDir, db);
      const spawnEnv = buildRepakSpawnEnv(toolsDir, oodleState);
      build = await buildPakPatchToDisk({
        projectId: params.projectId,
        projectName: project?.name ?? 'Game',
        buildsRoot: buildsDir,
        toolsDir,
        entries: params.entries,
        dryRun: params.dryRun,
        targetLang,
        spawnEnv,
        dataDir,
        gameDir: project?.gameDir,
        targetModsDir,
        fonts: projectFonts,
        db,
        project,
        cultureActivationStrategy: strategy,
        overrideCulture,
      });
    } else {
      build = buildRealPatchToDisk({
        projectId: params.projectId,
        buildsRoot: buildsDir,
        entries: params.entries,
        format: params.format,
        dryRun: params.dryRun,
        targetLang,
        fonts: projectFonts,
        userFonts,
        project,
        cultureActivationStrategy: strategy,
        overrideCulture,
      });
    }

    if (!build.dryRun && build.fontReplacements?.length) {
      const updatedFonts = projectFonts.map((f) => {
        const rep = build.fontReplacements?.find((r) => r.gameFontId === f.id);
        if (!rep) return f;
        return {
          ...f,
          rebuildValidated: rep.validated,
          rebuiltOutputPath: rep.validated ? rep.outputRelativePath : f.rebuiltOutputPath,
          status: rep.validated ? ('validated' as const) : f.status,
          workflowStatus: computeFontWorkflowStatus(f, f.replacementFontId, {
            isSaved: true,
            rebuildValidated: rep.validated,
          }),
        };
      });
      db.saveFonts(params.projectId, updatedFonts);
    }
    return build;
  };

  ipcMain.handle(
    'build:patch',
    async (_event, projectId: unknown, entries: unknown, format: unknown, dryRun: unknown, options: unknown) => {
      const id = typeof projectId === 'string' ? projectId : '';
      const validEntries = Array.isArray(entries) ? (entries as TranslationEntry[]) : db.getEntries(id);
      const validFormat =
        format === 'locres' || format === 'po' || format === 'csv' || format === 'json' || format === 'pak'
          ? format
          : 'locres';
      const opts =
        options && typeof options === 'object'
          ? (options as {
              deployToGame?: boolean;
              targetModsDir?: string;
              cultureActivationStrategy?: 'override_all' | 'override_existing' | 'selected_cultures' | 'both' | 'new_culture';
              overrideCulture?: string;
            })
          : undefined;

      const logger = getAppLogger();
      logger?.info('build:patch', `Starting ${validFormat.toUpperCase()} build (dryRun=${Boolean(dryRun)})`, {
        projectId: id,
        counts: { totalEntries: validEntries.length },
      });
      try {
        const build = await executeMainBuild({
          projectId: id,
          entries: validEntries,
          format: validFormat,
          dryRun: Boolean(dryRun),
          options: opts,
        });
        db.saveBuild(build);
        if (build.status === 'blocked' || (build.validationFailureReasons?.length ?? 0) > 0) {
          logger?.warn('build:patch', `Build finished with status=${build.status}`, {
            projectId: id,
            meta: {
              buildId: build.id,
              format: build.outputFormat,
              sizeBytes: build.sizeBytes,
              validationFailureReasons: build.validationFailureReasons ?? [],
              warnings: build.warnings.slice(0, 12),
            },
          });
        } else {
          logger?.info('build:patch', `Build completed (${build.status}, ${build.sizeBytes} bytes)`, {
            projectId: id,
            meta: { buildId: build.id, format: build.outputFormat, outputPath: build.outputPath },
          });
        }
        return build;
      } catch (err) {
        logger?.error('build:patch', err, { projectId: id, meta: { format: validFormat, dryRun: Boolean(dryRun) } });
        throw err;
      }
    },
  );

  ipcMain.handle('build:patchAndInstall', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') {
      throw new Error('Invalid Build & Install parameters.');
    }
    const p = params as {
      projectId: string;
      entries: TranslationEntry[];
      format: 'locres' | 'po' | 'csv' | 'json' | 'pak';
      options?: {
        targetModsDir?: string;
        cultureActivationStrategy?: 'override_all' | 'override_existing' | 'selected_cultures' | 'both' | 'new_culture';
        overrideCulture?: string;
      };
    };
    const project = db.getProjects().find((pr) => pr.id === p.projectId);
    const validEntries = Array.isArray(p.entries) ? p.entries : db.getEntries(p.projectId);
    const validFormat =
      p.format === 'locres' || p.format === 'po' || p.format === 'csv' || p.format === 'json' || p.format === 'pak'
        ? p.format
        : 'pak';
    const requestedModsDir = p.options?.targetModsDir?.trim();
    const safeRequestedModsDir =
      requestedModsDir && !(validFormat === 'pak' && isLegacyLocalizationFolderPath(requestedModsDir))
        ? requestedModsDir
        : undefined;
    const explicitModsDir =
      safeRequestedModsDir ||
      (validFormat === 'pak' && project?.patchInstallPath?.trim() && /~mods|paks/i.test(project.patchInstallPath)
        ? project.patchInstallPath.trim()
        : undefined);

    const logger = getAppLogger();
    logger?.info('build:patchAndInstall', `Starting ${validFormat.toUpperCase()} build & install`, {
      projectId: p.projectId,
      counts: { totalEntries: validEntries.length },
      meta: { explicitModsDir, cultureStrategy: p.options?.cultureActivationStrategy, overrideCulture: p.options?.overrideCulture },
    });

    if (project?.engine === 'Unity') {
      const unityAdapter = getUnityEngineAdapter();
      const buildId = `unity_build_${Date.now()}`;
      const outputDir = path.join(testBuildsDir, p.projectId, buildId);
      const userFonts = db.getUserFonts(p.projectId);
      const userFontPathsById: Record<string, string> = {};
      for (const uf of userFonts) {
        if (uf.storedPath) userFontPathsById[uf.id] = uf.storedPath;
      }
      const unityTooling = resolveUnityHelperTooling({
        toolsDir,
        resourcesPath: (process as { resourcesPath?: string }).resourcesPath,
        gameDir: project.gameDir,
      });
      const unityRes = await unityAdapter.build({
        projectId: p.projectId,
        gameDir: project.gameDir,
        outputDir,
        entries: validEntries,
        fonts: db.getFonts(p.projectId),
        userFontPathsById,
        targetLanguage: project.targetLanguage || 'ka',
        unityToolSearchDirs: unityTooling.searchDirs,
        classDataPath: unityTooling.classDataPath ?? undefined,
      });
      const sizeBytes = unityRes.manifest.files.reduce((acc, f) => acc + f.newSizeBytes, 0);
      const build: BuildHistoryEntry = {
        id: buildId,
        projectId: p.projectId,
        version: project.engineVersion || 'Unity',
        builtAt: unityRes.manifest.builtAt,
        outputPath: path.join(outputDir, 'unity-build-manifest.json'),
        outputDir,
        sizeBytes,
        dryRun: false,
        textCoveragePct:
          validEntries.length > 0
            ? Math.round((unityRes.manifest.totalTranslationsApplied / validEntries.length) * 100)
            : 0,
        fontCoveragePct: null,
        audioCoveragePct: null,
        status: unityRes.validationPassed ? (unityRes.warnings.length > 0 ? 'warning' : 'success') : 'blocked',
        filesCreated: unityRes.filesCreated,
        warnings: unityRes.warnings,
        outputFormat: 'unity',
        validationPassed: unityRes.validationPassed,
        validationFailureReasons: unityRes.errors,
        unityBuildManifest: unityRes.manifest,
        validationLayers: unityRes.manifest.validationLayers,
      };

      let installed = false;
      let restorePoint = undefined;
      let backupCreated: ProjectBackupRecord | null = null;
      let error: string | undefined;

      if (!unityRes.validationPassed) {
        error = `Unity build validation failed: ${unityRes.errors.join(' | ') || 'no valid translated resources produced'}`;
      } else {
        const bkp = createProjectBackup({
          db,
          projectBackupsRoot,
          projectId: project.id,
          trigger: 'pre_patch_install',
          notes: 'Auto backup before deploying validated Unity localization build',
        });
        backupCreated = bkp.backup;
        const inst = unityAdapter.install({
          gameDir: project.gameDir,
          buildResult: unityRes,
          backupsRoot: backupsDir,
          projectId: project.id,
          antiCheatDetected: project.antiCheatDetected,
          antiCheatName: project.antiCheatName,
        });
        installed = inst.installed;
        error = inst.error;
        if (inst.installed) {
          build.installedToGame = true;
          build.installedModsDir = project.gameDir;
          build.installedFiles = inst.installedFiles;
          restorePoint = {
            id: `rp_unity_${Date.now()}`,
            projectId: project.id,
            buildId: build.id,
            createdAt: new Date().toISOString(),
            gameVersion: project.engineVersion || 'Unity',
            originalHashesRecorded: inst.installedFiles.length,
            replacedFiles: inst.installedFiles.map((f) => path.join(project.gameDir, f)),
            addedFiles: [],
            active: true,
            backupDir: inst.backupDir,
            restoreManifestPath: inst.restoreManifestPath,
          };
          db.saveRestorePoint(restorePoint);
        }
      }
      db.saveBuild(build);
      return { build, installed, restorePoint, backupCreated, error };
    }

    let build: BuildHistoryEntry;
    try {
      build = await executeMainBuild({
        projectId: p.projectId,
        entries: validEntries,
        format: validFormat,
        dryRun: false,
        options: { ...p.options, targetModsDir: explicitModsDir, deployToGame: true },
      });
    } catch (err) {
      logger?.error('build:patchAndInstall', err, { projectId: p.projectId, meta: { format: validFormat, explicitModsDir } });
      throw err;
    }

    let installed = false;
    let restorePoint = undefined;
    let backupCreated: ProjectBackupRecord | null = null;
    let error: string | undefined;

    if (!project) {
      error = 'Project not found.';
    } else if (build.status === 'blocked') {
      const reasons = build.validationFailureReasons?.length
        ? build.validationFailureReasons
        : build.warnings.slice(0, 6);
      const detail = reasons.length > 0 ? reasons.join(' | ') : 'unknown validation gate failed';
      error = `Build validation failed; refusing to install into game folder. Reasons: ${detail}`;
      logger?.warn('build:patchAndInstall', error, {
        projectId: p.projectId,
        meta: {
          buildId: build.id,
          sizeBytes: build.sizeBytes,
          validationFailureReasons: build.validationFailureReasons ?? [],
          warnings: build.warnings,
        },
      });
    } else if (project.antiCheatDetected) {
      error = `Refused deployment: ${project.antiCheatName ?? 'Anti-cheat'} detected.`;
    } else {
      const diag = build.localizationDiagnosis;
      const activeCulture =
        diag?.cultureActivationStrategy === 'new_culture'
          ? project.targetLanguage || 'ka'
          : (diag?.overrideCulture || project.targetLanguage || 'ka').split(/[,;\s]+/)[0] || 'en';
      const targetSubdir = resolveGameLocalizationInstallPath(
        project.gameDir,
        explicitModsDir || (validFormat === 'pak' ? undefined : project.patchInstallPath),
        validFormat,
        activeCulture,
        diag?.localizationTargetName || 'Game',
      );
      if (!explicitModsDir && !targetSubdir) {
        error = 'Verified patch install path is not configured for this project. Set the ~mods folder first.';
      } else {
        try {
          const bkp = createProjectBackup({
            db,
            projectBackupsRoot,
            projectId: project.id,
            trigger: 'pre_patch_install',
            notes: `Auto backup before deploying ${build.outputFormat.toUpperCase()} build into ~mods folder`,
          });
          backupCreated = bkp.backup;
          const deployed = installBuiltArtifactsIntoModsFolder({
            projectId: project.id,
            build,
            gameDir: resolveEffectiveUnrealGameRoot(project.gameDir, explicitModsDir),
            targetSubdir,
            targetModsDir: explicitModsDir,
            backupsRoot: backupsDir,
            gameVersion: project.engineVersion,
          });
          restorePoint = deployed.restorePoint;
          db.saveRestorePoint(restorePoint);
          installed = true;
          build.installedToGame = true;
          build.installedModsDir = deployed.installedModsDir;
          build.installedFiles = deployed.installedFiles;
          logger?.info('build:patchAndInstall', `Installed patch into ${deployed.installedModsDir}`, {
            projectId: project.id,
            meta: { buildId: build.id, installedFiles: deployed.installedFiles },
          });
        } catch (err) {
          error = err instanceof Error ? err.message : 'Game folder deployment failed.';
          logger?.error('build:patchAndInstall', err, {
            projectId: project.id,
            meta: { buildId: build.id, explicitModsDir, targetSubdir },
          });
        }
      }
    }

    if (error && build.status !== 'blocked') {
      logger?.warn('build:patchAndInstall', error, { projectId: p.projectId, meta: { buildId: build.id } });
    }

    db.saveBuild(build);
    return { build, installed, restorePoint, backupCreated, error };
  });

  ipcMain.handle('build:createTest', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') {
      throw new Error('Invalid Test Build parameters.');
    }
    const p = params as {
      projectId: string;
      entries: TranslationEntry[];
      config: TestBuildConfig;
    };
    const project = db.getProjects().find((pr) => pr.id === p.projectId);
    const entries = Array.isArray(p.entries) ? p.entries : db.getEntries(p.projectId);
    const existingTestBuilds = db.getBuilds(p.projectId).filter((b) => b.isTestBuild).length;
    const oodleState = getOodleConfigState(toolsDir, db);
    const spawnEnv = buildRepakSpawnEnv(toolsDir, oodleState);
    const projectFonts = db.getFonts(p.projectId);

    const requestedModsDir = p.config.targetModsDir?.trim();
    const safeRequestedModsDir =
      requestedModsDir && !(p.config.format === 'pak' && isLegacyLocalizationFolderPath(requestedModsDir))
        ? requestedModsDir
        : undefined;
    const explicitModsDir =
      safeRequestedModsDir ||
      (p.config.format === 'pak' && project?.patchInstallPath?.trim() && /~mods|paks/i.test(project.patchInstallPath)
        ? project.patchInstallPath.trim()
        : undefined);

    const logger = getAppLogger();
    logger?.info('build:createTest', `Starting Test Build #${existingTestBuilds + 1} (${p.config.format})`, {
      projectId: p.projectId,
      counts: { totalEntries: entries.length },
      meta: { deployToGame: p.config.deployToGame, explicitModsDir },
    });

    if (project?.engine === 'Unity') {
      const unityAdapter = getUnityEngineAdapter();
      const buildId = `unity_test_${Date.now()}`;
      const outputDir = path.join(testBuildsDir, p.projectId, buildId);
      const userFonts = db.getUserFonts(p.projectId);
      const userFontPathsById: Record<string, string> = {};
      for (const uf of userFonts) {
        if (uf.storedPath) userFontPathsById[uf.id] = uf.storedPath;
      }
      const unityTooling = resolveUnityHelperTooling({
        toolsDir,
        resourcesPath: (process as { resourcesPath?: string }).resourcesPath,
        gameDir: project.gameDir,
      });
      const unityRes = await unityAdapter.build({
        projectId: p.projectId,
        gameDir: project.gameDir,
        outputDir,
        entries,
        fonts: projectFonts,
        userFontPathsById,
        targetLanguage: project.targetLanguage ?? 'ka',
        includeAiDrafts: p.config.includeAiDrafts,
        includeNeedsReview: p.config.includeNeedsReview,
        unityToolSearchDirs: unityTooling.searchDirs,
        classDataPath: unityTooling.classDataPath ?? undefined,
      });
      const sizeBytes = unityRes.manifest.files.reduce((acc, f) => acc + f.newSizeBytes, 0);
      const build: BuildHistoryEntry = {
        id: buildId,
        projectId: p.projectId,
        version: `Test #${existingTestBuilds + 1}`,
        builtAt: unityRes.manifest.builtAt,
        outputPath: path.join(outputDir, 'unity-build-manifest.json'),
        outputDir,
        sizeBytes,
        dryRun: false,
        textCoveragePct:
          entries.length > 0
            ? Math.round((unityRes.manifest.totalTranslationsApplied / entries.length) * 100)
            : 0,
        fontCoveragePct: null,
        audioCoveragePct: null,
        status: unityRes.validationPassed ? (unityRes.warnings.length > 0 ? 'warning' : 'success') : 'blocked',
        filesCreated: unityRes.filesCreated,
        warnings: unityRes.warnings,
        outputFormat: 'unity',
        isTestBuild: true,
        testBuildNumber: existingTestBuilds + 1,
        workflowStage: p.config.workflowStage,
        validationPassed: unityRes.validationPassed,
        validationFailureReasons: unityRes.errors,
        unityBuildManifest: unityRes.manifest,
        validationLayers: unityRes.manifest.validationLayers,
      };
      let installed = false;
      let restorePoint = undefined;
      let backupCreated: ProjectBackupRecord | null = null;
      let error: string | undefined;
      if (!unityRes.validationPassed) {
        error = `Unity test build validation failed: ${unityRes.errors.join(' | ') || 'no valid translated resources produced'}`;
      } else if (p.config.deployToGame) {
        const bkp = createProjectBackup({
          db,
          projectBackupsRoot,
          projectId: project.id,
          trigger: 'pre_patch_install',
          notes: `Auto backup before deploying Unity Test Build #${build.testBuildNumber}`,
        });
        backupCreated = bkp.backup;
        const inst = unityAdapter.install({
          gameDir: project.gameDir,
          buildResult: unityRes,
          backupsRoot: backupsDir,
          projectId: project.id,
          antiCheatDetected: project.antiCheatDetected,
          antiCheatName: project.antiCheatName,
        });
        installed = inst.installed;
        error = inst.error;
        if (inst.installed) {
          build.installedToGame = true;
          build.installedModsDir = project.gameDir;
          build.installedFiles = inst.installedFiles;
          restorePoint = {
            id: `rp_unity_test_${Date.now()}`,
            projectId: project.id,
            buildId: build.id,
            createdAt: new Date().toISOString(),
            gameVersion: project.engineVersion || 'Unity',
            originalHashesRecorded: inst.installedFiles.length,
            replacedFiles: inst.installedFiles.map((f) => path.join(project.gameDir, f)),
            addedFiles: [],
            active: true,
            backupDir: inst.backupDir,
            restoreManifestPath: inst.restoreManifestPath,
          };
          db.saveRestorePoint(restorePoint);
        }
      }
      db.saveBuild(build);
      db.saveProject({ ...project, lastTestBuildId: build.id });
      return { build, installed, restorePoint, backupCreated, error };
    }

    let build: BuildHistoryEntry;
    try {
      build = await createTestBuildToDisk({
        projectId: p.projectId,
        projectName: project?.name ?? 'Game',
        testBuildsRoot: testBuildsDir,
        toolsDir,
        entries,
        config: p.config,
        targetLang: project?.targetLanguage ?? 'ka',
        existingBuildsCount: existingTestBuilds,
        spawnEnv,
        dataDir,
        gameDir: project?.gameDir,
        targetModsDir: explicitModsDir,
        fonts: projectFonts,
        db,
        project,
      });
    } catch (err) {
      logger?.error('build:createTest', err, { projectId: p.projectId, meta: { format: p.config.format } });
      throw err;
    }
    if (build.fontReplacements?.length) {
      const updatedFonts = projectFonts.map((f) => {
        const rep = build.fontReplacements?.find((r) => r.gameFontId === f.id);
        if (!rep) return f;
        return {
          ...f,
          rebuildValidated: rep.validated,
          rebuiltOutputPath: rep.validated ? rep.outputRelativePath : f.rebuiltOutputPath,
          status: rep.validated ? ('validated' as const) : f.status,
          workflowStatus: computeFontWorkflowStatus(f, f.replacementFontId, {
            isSaved: true,
            rebuildValidated: rep.validated,
          }),
        };
      });
      db.saveFonts(p.projectId, updatedFonts);
    }

    let installed = false;
    let restorePoint = undefined;
    let backupCreated: ProjectBackupRecord | null = null;
    let error: string | undefined;

    if (build.status === 'blocked') {
      const reasons = build.validationFailureReasons?.length
        ? build.validationFailureReasons
        : build.warnings.slice(0, 6);
      error = `Test build validation failed. Reasons: ${reasons.length > 0 ? reasons.join(' | ') : 'unknown validation gate failed'}`;
      logger?.warn('build:createTest', error, {
        projectId: p.projectId,
        meta: { buildId: build.id, validationFailureReasons: build.validationFailureReasons ?? [], warnings: build.warnings },
      });
    } else if (p.config.deployToGame && project) {
      if (project.antiCheatDetected) {
        error = `Refused deployment: ${project.antiCheatName ?? 'Anti-cheat'} detected.`;
      } else {
        const diag = build.localizationDiagnosis;
        const activeCulture =
          diag?.cultureActivationStrategy === 'new_culture'
            ? project.targetLanguage || 'ka'
            : (diag?.overrideCulture || project.targetLanguage || 'ka').split(/[,;\s]+/)[0] || 'en';
        const targetSubdir = resolveGameLocalizationInstallPath(
          project.gameDir,
          explicitModsDir || (build.outputFormat === 'pak' ? undefined : project.patchInstallPath),
          build.outputFormat,
          activeCulture,
          diag?.localizationTargetName || 'Game',
        );
        if (!explicitModsDir && !targetSubdir) {
          error = 'Verified patch install path is not configured for this project.';
        } else {
          try {
            const bkp = createProjectBackup({
              db,
              projectBackupsRoot,
              projectId: project.id,
              trigger: 'pre_patch_install',
              notes: `Auto backup before deploying Test Build #${build.testBuildNumber}`,
            });
            backupCreated = bkp.backup;
            const deployed = installBuiltArtifactsIntoModsFolder({
              projectId: project.id,
              build,
              gameDir: resolveEffectiveUnrealGameRoot(project.gameDir, explicitModsDir),
              targetSubdir,
              targetModsDir: explicitModsDir,
              backupsRoot: backupsDir,
              gameVersion: project.engineVersion,
            });
            restorePoint = deployed.restorePoint;
            db.saveRestorePoint(restorePoint);
            installed = true;
            build.installedToGame = true;
            build.installedModsDir = deployed.installedModsDir;
            build.installedFiles = deployed.installedFiles;
          } catch (err) {
            error = err instanceof Error ? err.message : 'Test build deployment failed.';
            logger?.error('build:createTest', err, { projectId: project.id, meta: { buildId: build.id, explicitModsDir } });
          }
        }
      }
    }

    db.saveBuild(build);
    if (project) {
      db.saveProject({ ...project, lastTestBuildId: build.id });
    }
    return { build, installed, restorePoint, backupCreated, error };
  });

  ipcMain.handle('game:detectExecutables', async (_event, gameDir: unknown) => {
    if (typeof gameDir !== 'string' || !gameDir.trim()) return [];
    try {
      return detectGameExecutables(gameDir);
    } catch {
      return [];
    }
  });

  ipcMain.handle('game:selectExecutable', async (_event, defaultDir: unknown) => {
    const res = await dialog.showOpenDialog({
      defaultPath: typeof defaultDir === 'string' && fs.existsSync(defaultDir) ? defaultDir : undefined,
      properties: ['openFile'],
      filters: [{ name: 'Game Executable', extensions: ['exe'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('game:launch', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') {
      return { launched: false, patchActive: false, error: 'Invalid launch parameters.' };
    }
    const p = params as { projectId: string; executablePath?: string };
    const project = db.getProjects().find((pr) => pr.id === p.projectId);
    if (!project) {
      return { launched: false, patchActive: false, error: 'Project not found.' };
    }

    const restorePoints = db.getRestorePoints(project.id);
    const effectiveGameRoot =
      resolveEffectiveUnrealGameRoot(project.gameDir, project.patchInstallPath) || project.gameDir;
    const patchActive = verifyActiveRestorePointInstalled(effectiveGameRoot, restorePoints);

    let exePath = p.executablePath || project.launchExecutablePath;
    if (!exePath && effectiveGameRoot) {
      const detected = detectGameExecutables(effectiveGameRoot);
      exePath = detected.find((c) => c.recommended)?.filePath ?? detected[0]?.filePath;
    }
    if (!exePath && effectiveGameRoot && project.executable) {
      exePath = path.join(effectiveGameRoot, project.executable);
    }
    if (!exePath) {
      return {
        launched: false,
        patchActive,
        error: 'No game executable configured. Select the game .exe first.',
      };
    }

    const res = launchGameExecutableSafe({
      executablePath: exePath,
      gameDir: project.gameDir,
      patchActive,
      antiCheatDetected: project.antiCheatDetected,
      antiCheatName: project.antiCheatName,
    });
    if (res.launched && res.executablePath) {
      db.saveProject({
        ...project,
        launchExecutablePath: res.executablePath,
        status: patchActive ? 'tested_in_game' : project.status,
      });
    }
    return res;
  });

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
    const diag = build.localizationDiagnosis;
    const activeCulture =
      diag?.cultureActivationStrategy === 'new_culture'
        ? project.targetLanguage || 'ka'
        : diag?.overrideCulture || project.targetLanguage || 'ka';
    const savedBuildModsDir = build.installedModsDir?.trim();
    const safeSavedBuildModsDir =
      savedBuildModsDir && !(build.outputFormat === 'pak' && isLegacyLocalizationFolderPath(savedBuildModsDir))
        ? savedBuildModsDir
        : undefined;
    const explicitModsDir =
      safeSavedBuildModsDir ||
      (build.outputFormat === 'pak' && project.patchInstallPath?.trim() && /~mods|paks/i.test(project.patchInstallPath)
        ? project.patchInstallPath.trim()
        : undefined);
    const targetSubdir = resolveGameLocalizationInstallPath(
      project.gameDir,
      explicitModsDir || (build.outputFormat === 'pak' ? undefined : project.patchInstallPath),
      build.outputFormat,
      activeCulture,
      diag?.localizationTargetName || 'Game',
    );
    if (!explicitModsDir && !targetSubdir) {
      return { installed: false, error: 'Verified patch install path is not configured for this project.' };
    }
    try {
      const deployed = installBuiltArtifactsIntoModsFolder({
        projectId: id,
        build,
        gameDir: resolveEffectiveUnrealGameRoot(project.gameDir, explicitModsDir),
        targetSubdir,
        targetModsDir: explicitModsDir,
        backupsRoot: backupsDir,
        gameVersion: project.engineVersion,
      });
      const rp = deployed.restorePoint;
      db.saveRestorePoint(rp);
      db.saveBuild({
        ...build,
        installedToGame: true,
        installedModsDir: deployed.installedModsDir,
        installedFiles: deployed.installedFiles,
      });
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
      if (rp.restoreManifestPath && fs.existsSync(rp.restoreManifestPath)) {
        const unityRestore = getUnityEngineAdapter().restore(rp.restoreManifestPath);
        db.saveRestorePoint({ ...rp, active: false });
        return {
          restored: true,
          filesRemoved: unityRestore.removedNewFiles.length,
          filesRestored: unityRestore.restoredFiles.length,
        };
      }
      const linkedBuild = db.getBuildById(rp.buildId);
      const effectiveGameDir =
        resolveEffectiveUnrealGameRoot(project.gameDir, linkedBuild?.installedModsDir || project.patchInstallPath) ||
        project.gameDir;
      const result = executeVerifiedRestore({
        gameDir: effectiveGameDir,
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

  ipcMain.handle('diag:exportZip', async (_event, projectId: unknown) => {
    const logger = getAppLogger();
    if (!logger) return { filePath: null };
    const stamp = new Date().toISOString().slice(0, 10);
    const save = await dialog.showSaveDialog({
      defaultPath: `qartugame-diagnostics-${stamp}.zip`,
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
    });
    if (save.canceled || !save.filePath) return { filePath: null };

    const pid = typeof projectId === 'string' ? projectId : undefined;
    if (pid) db.recomputeAndSyncProjectStats(pid);
    const project = pid ? db.getProjects().find((p) => p.id === pid) ?? null : null;
    const diagReport = await runFullSystemDiagnostics({
      db,
      toolsDir,
      projectBackupsRoot,
      geminiCreds,
      projectId: pid,
      testLiveGemini: false,
      appVersion: app.getVersion(),
    });
    const rawSettings = db.getAppSettings();
    const recentBuilds = pid ? db.getBuilds(pid).slice(0, 6) : [];
    const res = logger.exportDiagnosticReportZip({
      outputPath: save.filePath,
      systemSummary: {
        appVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        hardware: detectSystemHardware(),
        tools: detectInstalledTools(toolsDir).map((t) => ({ id: t.id, installed: t.installed, version: t.version })),
        projectsCount: db.getProjects().length,
      },
      sanitizedSettings: rawSettings as Record<string, unknown>,
      projectMetadata: project
        ? {
            id: project.id,
            name: project.name,
            engine: project.engine,
            engineVersion: project.engineVersion,
            platform: project.platform,
            sourceLanguage: project.sourceLanguage,
            targetLanguage: project.targetLanguage,
            availableLanguages: project.availableLanguages,
            stats: project.stats,
          }
        : null,
      diagnosticReport: diagReport,
      dbDiagnosticLogs: db.getLogs(pid),
      extraArtifactDirs: [
        {
          label: 'artifacts/builds',
          dir: pid ? path.join(buildsDir, pid) : buildsDir,
          fileNames: ['build-manifest.json', 'pak-parity-report.json'],
          maxCount: 12,
        },
        {
          label: 'artifacts/test-builds',
          dir: pid ? path.join(testBuildsDir, pid) : testBuildsDir,
          fileNames: ['test-build-manifest.json', 'pak-parity-report.json'],
          maxCount: 12,
        },
        {
          label: 'artifacts/scans',
          dir: pid ? path.join(dataDir, 'extracted', pid) : path.join(dataDir, 'extracted'),
          fileNames: ['last-scan-summary.json'],
          maxCount: 6,
        },
        {
          label: 'artifacts/workspaces',
          dir: pid ? path.join(dataDir, 'workspaces', pid) : path.join(dataDir, 'workspaces'),
          fileNames: ['last-scan-summary.json'],
          maxCount: 6,
        },
      ],
      extraTextSections: recentBuilds.length
        ? [
            {
              title: `RECENT BUILDS (${recentBuilds.length})`,
              body: JSON.stringify(
                recentBuilds.map((b) => ({
                  id: b.id,
                  version: b.version,
                  isTestBuild: b.isTestBuild,
                  outputFormat: b.outputFormat,
                  status: b.status,
                  sizeBytes: b.sizeBytes,
                  installedToGame: b.installedToGame,
                  validationFailureReasons: b.validationFailureReasons ?? [],
                  warnings: b.warnings.slice(0, 12),
                  builtAt: b.builtAt,
                })),
                null,
                2,
              ),
            },
          ]
        : undefined,
    });
    return res;
  });

  ipcMain.handle('diag:getLogsInfo', async () => {
    return getAppLogger()?.getLogsInfo() ?? null;
  });

  ipcMain.handle('diag:openLogsDir', async () => {
    const info = getAppLogger()?.getLogsInfo();
    if (!info?.logsDir) return false;
    await shell.openPath(info.logsDir);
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

  ipcMain.handle('diag:runFull', async (_event, params: unknown) => {
    const p = params && typeof params === 'object' ? (params as { projectId?: string; testLiveGemini?: boolean }) : {};
    return runFullSystemDiagnostics({
      db,
      toolsDir,
      projectBackupsRoot,
      geminiCreds,
      projectId: typeof p.projectId === 'string' ? p.projectId : undefined,
      testLiveGemini: Boolean(p.testLiveGemini),
      appVersion: app.getVersion(),
    });
  });

  ipcMain.handle('diag:runRepair', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') {
      return { ok: false, messageKa: 'არასწორი პარამეტრები.', messageEn: 'Invalid parameters.' };
    }
    const p = params as { actionId: string; projectId?: string };
    return executeDiagnosticRepairAction({
      actionId: p.actionId,
      db,
      toolsDir,
      projectBackupsRoot,
      projectId: typeof p.projectId === 'string' ? p.projectId : undefined,
    });
  });

  /* ---- Project Backups & Recovery Points ---- */
  ipcMain.handle('backups:list', async (_event, projectId: unknown) =>
    db.getProjectBackups(typeof projectId === 'string' ? projectId : undefined),
  );
  ipcMain.handle('backups:create', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') throw new Error('Invalid backup parameters');
    const p = params as {
      projectId: string;
      trigger: ProjectBackupRecord['trigger'];
      notes?: string;
      force?: boolean;
    };
    const appCfg = db.getAppSettings() as Partial<AppSettings>;
    return createProjectBackup({
      db,
      projectBackupsRoot,
      projectId: p.projectId,
      trigger: p.trigger,
      maxRetention: appCfg.backupSettings?.maxBackupsPerProject ?? 10,
      notes: p.notes,
      force: p.force,
    });
  });
  ipcMain.handle('backups:validate', async (_event, backupId: unknown) => {
    if (typeof backupId !== 'string') return { valid: false, error: 'Invalid backup ID' };
    return validateProjectBackup({ db, backupId });
  });
  ipcMain.handle('backups:restore', async (_event, backupId: unknown) => {
    if (typeof backupId !== 'string') return { ok: false, error: 'Invalid backup ID' };
    return restoreProjectBackup({ db, projectBackupsRoot, dataDir, backupId });
  });
  ipcMain.handle('backups:delete', async (_event, backupId: unknown) => {
    if (typeof backupId !== 'string') return { deleted: false, error: 'Invalid backup ID' };
    return deleteProjectBackupSafe({ db, backupId });
  });

  ipcMain.handle('recovery:list', async (_event, projectId: unknown) =>
    db.getRecoveryPoints(typeof projectId === 'string' ? projectId : undefined),
  );
  ipcMain.handle('recovery:save', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') return null;
    const p = params as {
      projectId: string;
      trigger: RecoveryPoint['trigger'];
      workflowStage?: WorkflowStage;
      activeEntryId?: string;
      dirtyCount?: number;
      summary?: string;
    };
    return saveProjectRecoveryPoint({
      db,
      projectId: p.projectId,
      trigger: p.trigger,
      workflowStage: p.workflowStage,
      activeEntryId: p.activeEntryId,
      dirtyCount: p.dirtyCount,
      summary: p.summary,
    });
  });
  ipcMain.handle('recovery:restore', async (_event, recoveryId: unknown) => {
    if (typeof recoveryId !== 'string') return { ok: false, error: 'Invalid recovery ID' };
    return restoreProjectRecoveryPoint({ db, recoveryId });
  });
  ipcMain.handle('recovery:delete', async (_event, recoveryId: unknown) => {
    if (typeof recoveryId !== 'string') return false;
    db.deleteRecoveryPoint(recoveryId);
    return true;
  });

  /* ---- Full SQLite persistence ---- */
  ipcMain.handle('db:getSettings', async () => {
    const raw = db.getAppSettings();
    const { oodleConfig: _ignored, ...rest } = raw;
    return rest as Partial<AppSettings>;
  });
  ipcMain.handle('db:saveSettings', async (_event, settings: unknown) => {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return false;
    const record = settings as Record<string, unknown>;
    db.saveAppSettings(record);
    if (record.interfaceLang === 'ka' || record.interfaceLang === 'en') {
      trayService?.updateLanguage(record.interfaceLang);
    }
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
  ipcMain.handle('db:upsertEntry', async (_event, projectId: unknown, entry: unknown) => {
    if (typeof projectId !== 'string' || !entry || typeof entry !== 'object') return false;
    db.upsertEntry(projectId, entry as TranslationEntry);
    return true;
  });
  ipcMain.handle('db:upsertEntriesBatch', async (_event, projectId: unknown, entries: unknown) => {
    if (typeof projectId !== 'string' || !Array.isArray(entries)) return false;
    db.upsertEntriesBatch(projectId, entries as TranslationEntry[]);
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
  ipcMain.handle('db:getTmPage', async (_event, req: unknown) =>
    db.getTmPage((req && typeof req === 'object' ? req : {}) as TmPageRequest),
  );
  ipcMain.handle('db:upsertTmRecord', async (_event, entry: unknown) => {
    if (!entry || typeof entry !== 'object') return false;
    db.upsertTmRecord(entry as TranslationMemoryEntry);
    return true;
  });
  ipcMain.handle('db:deleteTmRecord', async (_event, id: unknown) => {
    if (typeof id !== 'string' || !id.trim()) return false;
    db.deleteTmRecord(id);
    return true;
  });
  ipcMain.handle('db:getTmUsageEvents', async (_event, projectId: unknown) =>
    db.getTmUsageEvents(typeof projectId === 'string' ? projectId : undefined),
  );
  ipcMain.handle('db:saveTmUsageEvent', async (_event, event: unknown) => {
    if (!event || typeof event !== 'object') return false;
    db.saveTmUsageEvent(event as TmUsageEvent);
    return true;
  });
  ipcMain.handle('db:getFonts', async (_event, projectId: unknown) =>
    typeof projectId === 'string' ? db.getFonts(projectId) : [],
  );
  ipcMain.handle('db:saveFonts', async (_event, projectId: unknown, fonts: unknown) => {
    if (typeof projectId !== 'string' || !Array.isArray(fonts)) return false;
    db.saveFonts(projectId, fonts as GameFontAsset[]);
    return true;
  });
  ipcMain.handle('fonts:getUserLibrary', async (_event, projectId: unknown) => {
    const requestedPid = typeof projectId === 'string' && projectId.trim() ? projectId.trim() : GLOBAL_USER_FONTS_PROJECT_ID;
    const list = db.getUserFonts(GLOBAL_USER_FONTS_PROJECT_ID);
    const projectTexts =
      requestedPid !== GLOBAL_USER_FONTS_PROJECT_ID ? extractTranslatedProjectTexts(db.getEntries(requestedPid)) : [];
    return inspectUserFontsForProjectTexts(list, projectTexts);
  });
  ipcMain.handle('fonts:getGlobalUsage', async () => getGlobalFontUsage({ db }));
  ipcMain.handle('fonts:importUserFiles', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') {
      return { imported: [], skippedDuplicates: [], rejected: [{ fileName: 'input', reason: 'Invalid parameters.' }] };
    }
    const p = params as { projectId?: string; filePaths?: string[]; projectTexts?: string[] };
    const requestedPid =
      typeof p.projectId === 'string' && p.projectId.trim() ? p.projectId.trim() : GLOBAL_USER_FONTS_PROJECT_ID;
    let paths = Array.isArray(p.filePaths) ? p.filePaths.filter((x): x is string => typeof x === 'string') : [];
    if (paths.length === 0) {
      const res = await dialog.showOpenDialog({
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Fonts (.ttf, .otf)', extensions: ['ttf', 'otf'] }],
      });
      if (res.canceled) return { imported: [], skippedDuplicates: [], rejected: [] };
      paths = res.filePaths;
    }
    const texts = Array.isArray(p.projectTexts)
      ? p.projectTexts
      : requestedPid !== GLOBAL_USER_FONTS_PROJECT_ID
        ? extractTranslatedProjectTexts(db.getEntries(requestedPid))
        : [];
    return importUserFontFilesFromDisk({
      dataDir,
      projectId: GLOBAL_USER_FONTS_PROJECT_ID,
      filePaths: paths,
      projectTexts: texts,
      db,
    });
  });
  ipcMain.handle('fonts:importUserBinary', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') {
      return { ok: false, error: 'Invalid binary import params.' };
    }
    const p = params as { projectId?: string; fileName?: string; bytesBase64?: string; projectTexts?: string[] };
    if (typeof p.fileName !== 'string' || typeof p.bytesBase64 !== 'string') {
      return { ok: false, error: 'fileName and bytesBase64 are required.' };
    }
    const requestedPid =
      typeof p.projectId === 'string' && p.projectId.trim() ? p.projectId.trim() : GLOBAL_USER_FONTS_PROJECT_ID;
    const bytes = Buffer.from(p.bytesBase64, 'base64');
    const texts = Array.isArray(p.projectTexts)
      ? p.projectTexts
      : requestedPid !== GLOBAL_USER_FONTS_PROJECT_ID
        ? extractTranslatedProjectTexts(db.getEntries(requestedPid))
        : [];
    const res = importUserFontBuffers({
      dataDir,
      projectId: GLOBAL_USER_FONTS_PROJECT_ID,
      files: [{ fileName: p.fileName, bytes }],
      projectTexts: texts,
      db,
    });
    if (res.imported[0]) return { ok: true, item: res.imported[0] };
    if (res.skippedDuplicates.length > 0) return { ok: false, duplicate: true, error: 'Font already exists in My Fonts library (SHA-256 match).' };
    return { ok: false, error: res.rejected[0]?.reason || 'Unable to import font file.' };
  });
  ipcMain.handle('fonts:renameUserFont', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') return null;
    const p = params as { fontId?: string; name?: string };
    if (typeof p.fontId !== 'string' || typeof p.name !== 'string' || !p.name.trim()) return null;
    const item = db.getUserFonts().find((u) => u.id === p.fontId);
    if (!item) return null;
    const updated = { ...item, name: p.name.trim() };
    db.saveUserFont(updated);
    return updated;
  });
  ipcMain.handle('fonts:updateUserFontLicense', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') return null;
    const p = params as { fontId?: string; license?: string; redistributable?: boolean };
    if (typeof p.fontId !== 'string') return null;
    const item = db.getUserFonts().find((u) => u.id === p.fontId);
    if (!item) return null;
    const updated = {
      ...item,
      license: typeof p.license === 'string' ? p.license.trim() : item.license,
      redistributable: typeof p.redistributable === 'boolean' ? p.redistributable : item.redistributable,
    };
    db.saveUserFont(updated);
    return updated;
  });
  ipcMain.handle('fonts:deleteUserFont', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') return { deleted: false, clearedAssignments: 0 };
    const p = params as { fontId?: string; projectId?: string };
    if (typeof p.fontId !== 'string') {
      return { deleted: false, clearedAssignments: 0 };
    }
    return deleteUserFontSafely({
      dataDir,
      projectId: typeof p.projectId === 'string' && p.projectId ? p.projectId : GLOBAL_USER_FONTS_PROJECT_ID,
      fontId: p.fontId,
      db,
    });
  });
  ipcMain.handle('fonts:scanGame', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') {
      throw new Error('Invalid font scan parameters.');
    }
    const p = params as { projectId?: string; gameDir?: string; aesKey?: string };
    if (typeof p.projectId !== 'string' || typeof p.gameDir !== 'string' || !p.gameDir.trim()) {
      throw new Error('projectId and gameDir are required for Game Font Scan.');
    }
    const texts = extractTranslatedProjectTexts(db.getEntries(p.projectId));
    return scanAndExtractProjectFonts({
      dataDir,
      toolsDir,
      projectId: p.projectId,
      gameDir: p.gameDir,
      aesKey: typeof p.aesKey === 'string' ? p.aesKey : undefined,
      projectTexts: texts,
      db,
    });
  });
  ipcMain.handle('fonts:saveAssignments', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') return [];
    const p = params as {
      projectId?: string;
      assignments?: Array<{
        gameFontId: string;
        replacementFontId?: string | null;
        noReplacementNeeded?: boolean | null;
      }>;
    };
    if (typeof p.projectId !== 'string' || !Array.isArray(p.assignments)) return [];
    const existing = db.getFonts(p.projectId);
    const assignMap = new Map(p.assignments.map((a) => [a.gameFontId, a]));
    const updated = existing.map((f) => {
      const entry = assignMap.get(f.id);
      if (!entry) return f;
      const hasRepKey = Object.prototype.hasOwnProperty.call(entry, 'replacementFontId');
      const repId = hasRepKey ? (entry.replacementFontId ?? undefined) : f.replacementFontId;
      const hasNoRepKey =
        Object.prototype.hasOwnProperty.call(entry, 'noReplacementNeeded') && entry.noReplacementNeeded !== undefined;
      const noRep = hasNoRepKey
        ? Boolean(entry.noReplacementNeeded)
        : repId
          ? false
          : f.noReplacementNeeded;
      if (hasRepKey) {
        db.setFontAssignment(p.projectId!, f.id, repId ?? null);
      }
      const next: GameFontAsset = {
        ...f,
        replacementFontId: repId,
        noReplacementNeeded: noRep,
        rebuildValidated: repId === f.replacementFontId ? f.rebuildValidated : false,
        lastBuildStatus: repId === f.replacementFontId ? f.lastBuildStatus : 'none',
        lastBuildError: repId === f.replacementFontId ? f.lastBuildError : undefined,
      };
      const wf = computeFontWorkflowStatus(next, repId, { isSaved: Boolean(repId) });
      return {
        ...next,
        workflowStatus: wf,
        status:
          wf === 'unsupported_structure' || wf === 'offline_atlas'
            ? ('unsupported' as const)
            : repId
              ? ('assigned' as const)
              : next.hasGeorgianGlyphs || noRep
                ? ('validated' as const)
                : ('needs_replacement' as const),
      };
    });
    db.saveFonts(p.projectId, updated);
    return updated;
  });
  ipcMain.handle('fonts:runDiagnostics', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') {
      throw new Error('Invalid diagnostics parameters.');
    }
    const p = params as { projectId?: string };
    if (typeof p.projectId !== 'string' || !p.projectId.trim()) {
      throw new Error('projectId is required for font diagnostics.');
    }
    return runFontDiagnosticsForProject({ projectId: p.projectId, db });
  });
  ipcMain.handle('fonts:readPreviewBytes', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') return null;
    const p = params as { storedPath?: string; projectId?: string };
    if (typeof p.storedPath !== 'string' || !p.storedPath.trim()) return null;
    const projectId = typeof p.projectId === 'string' && p.projectId.trim() ? p.projectId : undefined;
    const project = projectId ? db.getProjects().find((pr) => pr.id === projectId) ?? null : null;
    const projectFonts = projectId ? db.getFonts(projectId) : [];
    const allowedExtraPaths = projectFonts
      .map((f) => f.extractedPreviewPath)
      .filter((ep): ep is string => typeof ep === 'string' && ep.length > 0);
    return readSafeFontPreviewBytes({
      dataDir,
      storedPath: p.storedPath,
      projectId,
      allowedExtraPaths,
      gameDir: project?.gameDir,
    });
  });
  ipcMain.handle('db:getAudioAssets', async (_event, projectId: unknown) =>
    typeof projectId === 'string' ? db.getAudioAssets(projectId) : [],
  );
  ipcMain.handle('db:saveAudioAssets', async (_event, projectId: unknown, assets: unknown) => {
    if (typeof projectId !== 'string' || !Array.isArray(assets)) return false;
    db.saveAudioAssets(projectId, assets as AudioAsset[]);
    return true;
  });
  ipcMain.handle('db:getSubtitles', async (_event, projectId: unknown) =>
    typeof projectId === 'string' ? db.getSubtitles(projectId) : [],
  );
  ipcMain.handle('db:saveSubtitles', async (_event, projectId: unknown, subtitles: unknown) => {
    if (typeof projectId !== 'string' || !Array.isArray(subtitles)) return false;
    db.saveSubtitles(projectId, subtitles as SubtitleCue[]);
    return true;
  });
  ipcMain.handle('db:getCheckpoint', async (_event, projectId: unknown) =>
    typeof projectId === 'string' ? db.getCheckpoint(projectId) : null,
  );
  ipcMain.handle('db:saveCheckpoint', async (_event, projectId: unknown, checkpoint: unknown) => {
    if (typeof projectId !== 'string' || !checkpoint || typeof checkpoint !== 'object') return false;
    db.saveCheckpoint(projectId, checkpoint as TranslationCheckpoint);
    return true;
  });
  ipcMain.handle('db:clearCheckpoint', async (_event, projectId: unknown) => {
    if (typeof projectId !== 'string') return false;
    db.clearCheckpoint(projectId);
    return true;
  });
  ipcMain.handle('db:getArtworkCache', async (_event, projectId: unknown) =>
    typeof projectId === 'string' ? db.getArtworkCache(projectId) : null,
  );
  ipcMain.handle('db:saveArtworkCache', async (_event, projectId: unknown, metadata: unknown) => {
    if (typeof projectId !== 'string' || !metadata || typeof metadata !== 'object') return false;
    db.saveArtworkCache(projectId, metadata as ArtworkMetadata);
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
  ipcMain.handle('db:getInfo', async () => db.getInfo());
  ipcMain.handle('db:createBackup', async () => db.createDatabaseBackup());
  ipcMain.handle('db:getEntriesPage', async (_event, projectId: unknown, req: unknown) => {
    if (typeof projectId !== 'string' || !req || typeof req !== 'object') {
      return { items: [], total: 0, page: 1, pageSize: 50 };
    }
    return db.getEntriesPage(projectId, req as EntriesPageRequest);
  });
  ipcMain.handle('db:getEntryCounts', async (_event, projectId: unknown) =>
    typeof projectId === 'string' ? db.getEntryCounts(projectId) : { total: 0 },
  );
  ipcMain.handle('db:getUsageHistory', async (_event, projectId: unknown) =>
    db.getUsageHistory(typeof projectId === 'string' ? projectId : undefined),
  );
  ipcMain.handle('db:saveUsageRecord', async (_event, record: unknown) => {
    if (!record || typeof record !== 'object') return false;
    db.saveUsageRecord(record as GeminiUsageRecord);
    return true;
  });
  ipcMain.handle('db:getKnowledgeBase', async () => db.getKnowledgeBase());
  ipcMain.handle('db:saveKnowledgeBaseEntry', async (_event, entry: unknown) => {
    if (!entry || typeof entry !== 'object') return false;
    db.saveKnowledgeBaseEntry(entry as KnowledgeBaseEntry);
    return true;
  });
  ipcMain.handle('db:deleteKnowledgeBaseEntry', async (_event, id: unknown) => {
    if (typeof id !== 'string') return false;
    db.deleteKnowledgeBaseEntry(id);
    return true;
  });
  ipcMain.handle('db:getResourceFingerprints', async (_event, projectId: unknown) =>
    typeof projectId === 'string' ? db.getResourceFingerprints(projectId) : [],
  );
  ipcMain.handle('db:saveResourceFingerprints', async (_event, projectId: unknown, fps: unknown) => {
    if (typeof projectId !== 'string' || !Array.isArray(fps)) return false;
    db.saveResourceFingerprints(projectId, fps as ResourceFingerprint[]);
    return true;
  });
  ipcMain.handle('game:compareUpdate', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') {
      throw new Error('Invalid compareUpdate parameters');
    }
    const p = params as {
      projectId: string;
      oldEntries: TranslationEntry[];
      newEntries: TranslationEntry[];
      oldFingerprints?: ResourceFingerprint[];
      newFingerprints?: ResourceFingerprint[];
    };
    return compareGameUpdate(p);
  });
  ipcMain.handle('clipboard:readText', async () => clipboard.readText());
  ipcMain.handle('clipboard:writeText', async (_event, text: unknown) => {
    if (typeof text !== 'string') return false;
    clipboard.writeText(text);
    return true;
  });

  /* ---- Official Game Artwork & Encrypted IGDB/RAWG Credentials ---- */
  ipcMain.handle('externalCreds:getStatus', async () => externalCreds.getStatus());
  ipcMain.handle('externalCreds:saveTwitch', async (_event, clientId: unknown, clientSecret: unknown) => {
    if (typeof clientId !== 'string' || typeof clientSecret !== 'string') {
      return { ok: false, status: externalCreds.getStatus(), error: 'Invalid Twitch credentials.' };
    }
    return externalCreds.saveTwitchCredentials(clientId, clientSecret);
  });
  ipcMain.handle('externalCreds:saveRawg', async (_event, apiKey: unknown) => {
    if (typeof apiKey !== 'string') {
      return { ok: false, status: externalCreds.getStatus(), error: 'Invalid RAWG API key.' };
    }
    return externalCreds.saveRawgKey(apiKey);
  });
  ipcMain.handle('externalCreds:clear', async () => externalCreds.clearExternalCredentials());
  ipcMain.handle('externalCreds:test', async () => {
    const creds = externalCreds.getCredentials();
    return testExternalArtworkProviders(creds);
  });

  ipcMain.handle('artwork:getCached', async (_event, projectId: unknown) =>
    typeof projectId === 'string' ? db.getArtworkCache(projectId) : null,
  );
  ipcMain.handle('artwork:resolvePreview', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') {
      return { key: '', source: 'placeholder', cached: false, error: 'Invalid preview request' };
    }
    const p = params as {
      key: string;
      gameTitle: string;
      platform?: 'steam' | 'epic' | 'manual' | 'file';
      steamAppId?: string;
      epicAppName?: string;
      epicCatalogItemId?: string;
      gameDir?: string;
    };
    if (typeof p.gameTitle !== 'string' || !p.gameTitle.trim()) {
      return { key: p.key || '', source: 'placeholder', cached: false, error: 'gameTitle required' };
    }
    const creds = externalCreds.getCredentials();
    return resolveGameArtworkPreview({
      key: typeof p.key === 'string' ? p.key : undefined,
      gameTitle: p.gameTitle,
      platform: p.platform,
      steamAppId: typeof p.steamAppId === 'string' ? p.steamAppId : undefined,
      epicAppName: typeof p.epicAppName === 'string' ? p.epicAppName : undefined,
      epicCatalogItemId: typeof p.epicCatalogItemId === 'string' ? p.epicCatalogItemId : undefined,
      gameDir: typeof p.gameDir === 'string' ? p.gameDir : undefined,
      cacheRoot: artworkCacheRoot,
      ...creds,
    });
  });
  ipcMain.handle('artwork:searchCandidates', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') return [];
    const p = params as { gameTitle: string; steamAppId?: string; gameDir?: string };
    if (typeof p.gameTitle !== 'string' || !p.gameTitle.trim()) return [];
    const creds = externalCreds.getCredentials();
    return searchArtworkCandidates({
      gameTitle: p.gameTitle,
      steamAppId: typeof p.steamAppId === 'string' ? p.steamAppId : undefined,
      gameDir: typeof p.gameDir === 'string' ? p.gameDir : undefined,
      ...creds,
    });
  });
  ipcMain.handle('artwork:fetchAuto', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') throw new Error('Invalid artwork fetch params');
    const p = params as { projectId: string; gameTitle: string; steamAppId?: string; gameDir?: string };
    const creds = externalCreds.getCredentials();
    const meta = await fetchAndCacheOfficialArtwork({
      projectId: p.projectId,
      gameTitle: p.gameTitle,
      steamAppId: p.steamAppId,
      gameDir: p.gameDir,
      cacheRoot: artworkCacheRoot,
      db,
      ...creds,
    });
    if (meta.dataUrl) {
      const existing = db.getProjects().find((pr) => pr.id === p.projectId);
      if (existing) {
        db.saveProject({
          ...existing,
          coverUrl: meta.dataUrl,
          steamAppId: meta.steamAppId || existing.steamAppId,
        });
      }
    }
    return meta;
  });
  ipcMain.handle('artwork:selectCandidate', async (_event, params: unknown) => {
    if (!params || typeof params !== 'object') throw new Error('Invalid artwork candidate params');
    const p = params as { projectId: string; candidate: ArtworkCandidate };
    const meta = await selectArtworkCandidate({
      projectId: p.projectId,
      candidate: p.candidate,
      cacheRoot: artworkCacheRoot,
      db,
    });
    if (meta.dataUrl) {
      const existing = db.getProjects().find((pr) => pr.id === p.projectId);
      if (existing) {
        db.saveProject({
          ...existing,
          coverUrl: meta.dataUrl,
          steamAppId: meta.steamAppId || existing.steamAppId,
        });
      }
    }
    return meta;
  });
  ipcMain.handle('artwork:uploadCustom', async (_event, projectId: unknown) => {
    if (typeof projectId !== 'string' || !projectId) return null;
    const res = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Cover Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const meta = uploadCustomArtworkFile({
      projectId,
      sourceFilePath: res.filePaths[0],
      cacheRoot: artworkCacheRoot,
      db,
    });
    if (meta.dataUrl) {
      const existing = db.getProjects().find((pr) => pr.id === projectId);
      if (existing) {
        db.saveProject({ ...existing, coverUrl: meta.dataUrl });
      }
    }
    return meta;
  });
  /* ---- Automatic In-App Updater ---- */
  ipcMain.handle('updater:getState', async () => updaterService?.getState() ?? null);
  ipcMain.handle('updater:checkNow', async (_event, opts: unknown) => {
    const o = opts && typeof opts === 'object' ? (opts as { manual?: boolean; isStartup?: boolean }) : {};
    return updaterService?.checkForUpdates({ manual: Boolean(o.manual), isStartup: Boolean(o.isStartup) }) ?? null;
  });
  ipcMain.handle('updater:download', async () => updaterService?.downloadAvailableUpdate() ?? { ok: false, error: 'Updater unavailable.' });
  ipcMain.handle('updater:installAndRestart', async () =>
    updaterService?.installAndRestart() ?? { ok: false, error: 'Updater unavailable.' },
  );
  ipcMain.handle('updater:defer', async () => updaterService?.deferUpdate() ?? null);
  ipcMain.handle('updater:skipVersion', async (_event, version: unknown) =>
    updaterService?.skipVersion(typeof version === 'string' ? version : undefined) ?? null,
  );
  ipcMain.handle('updater:setChannel', async (_event, channel: unknown) => {
    const ch: UpdateChannel = channel === 'beta' || channel === 'dev' || channel === 'stable' ? channel : 'stable';
    return updaterService?.setChannel(ch) ?? null;
  });
  ipcMain.handle('updater:openReleasePage', async (_event, url: unknown) => {
    const target = typeof url === 'string' && isSafeUpdateUrl(url) ? url : QARTUGAME_RELEASES_HTML_URL;
    await shell.openExternal(target);
    return true;
  });
  ipcMain.handle('updater:downloadPortable', async () =>
    updaterService?.downloadPortableUpdate() ?? { ok: false, error: 'Updater unavailable.' },
  );
  ipcMain.handle('updater:applyPortableAndRestart', async () =>
    updaterService?.applyPortableAndRestart() ?? { ok: false, error: 'Updater unavailable.' },
  );
  ipcMain.handle('updater:confirmFlushComplete', async (_event, payload: unknown) => {
    const unsavedCount =
      payload && typeof payload === 'object' && typeof (payload as { unsavedCount?: unknown }).unsavedCount === 'number'
        ? (payload as { unsavedCount: number }).unsavedCount
        : 0;
    if (pendingFlushResolve) {
      const done = pendingFlushResolve;
      pendingFlushResolve = null;
      done({ unsavedCount, timedOut: false });
    }
    return true;
  });
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  isQuitting = true;
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!app.isReady()) return;
    restoreMainWindow();
  });

  void app.whenReady().then(async () => {
    const dataDir = path.join(app.getPath('userData'), 'QartuGame');
    db = new QartuDatabase(dataDir);
    await db.init();
    migrateProjectUserFontsToGlobal({ dataDir, db });
    confirmPortableUpdateStartup(dataDir, process.env, app.getVersion());

    updaterService = new QartuUpdaterService({
      appVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      dataDir,
      db,
      onStateChange: (state) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('updater:state', state);
        }
      },
      requestBeforeQuitFlush: () =>
        new Promise((resolve) => {
          if (!mainWindow || mainWindow.isDestroyed()) {
            resolve({ unsavedCount: 0, timedOut: false });
            return;
          }
          pendingFlushResolve = resolve;
          mainWindow.webContents.send('updater:beforeQuitFlush');
          setTimeout(() => {
            if (pendingFlushResolve === resolve) {
              pendingFlushResolve = null;
              resolve({ unsavedCount: 0, timedOut: true });
            }
          }, 5000);
        }),
      quitApp: () => {
        isQuitting = true;
        shutdownOwnedResources();
        app.quit();
      },
    });

    trayService = new QartuTrayService({
      isPackaged: app.isPackaged,
      appPath: app.getAppPath(),
      resourcesPath: process.resourcesPath,
      initialLang: getPersistedInterfaceLang(),
      onRestore: () => {
        restoreMainWindow();
      },
      onCheckUpdates: () => {
        restoreMainWindow();
        sendTrayNavigationWhenReady(mainWindow, 'updates');
        void updaterService?.checkForUpdates({ manual: true, isStartup: false });
      },
      onOpenSettings: () => {
        restoreMainWindow();
        sendTrayNavigationWhenReady(mainWindow, 'settings');
      },
      onExit: () => {
        requestFullExit();
      },
    });

    initAppLogger({
      logsDir: path.join(dataDir, 'logs'),
      appVersion: app.getVersion(),
    });
    getAppLogger()?.info('app:startup', `QartuGame v${app.getVersion()} initialized`, {
      meta: { isPackaged: app.isPackaged, platform: process.platform, arch: process.arch },
    });

    process.on('uncaughtException', (err) => {
      getAppLogger()?.error('process:uncaughtException', err, { level: 'fatal' });
    });
    process.on('unhandledRejection', (reason) => {
      getAppLogger()?.error('process:unhandledRejection', reason, { level: 'error' });
    });

    registerIpcHandlers();
    createWindow();
    trayService.create();
    updaterService.startScheduler();

    app.on('activate', () => {
      restoreMainWindow();
    });
  });
}

app.on('before-quit', () => {
  isQuitting = true;
  shutdownOwnedResources();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && (isQuitting || !isCloseToTrayEnabled() || !trayService?.isActive())) {
    app.quit();
  }
});
