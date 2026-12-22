// electron/preload.ts
var import_electron = require("electron");
var api = {
  isDesktop: true,
  appVersion: "1.0.0",
  selectGameDirectory: () => import_electron.ipcRenderer.invoke("fs:selectGameDirectory"),
  selectFiles: (filters) => import_electron.ipcRenderer.invoke("fs:selectFiles", filters),
  detectInstalledGames: () => import_electron.ipcRenderer.invoke("game:detectInstalled"),
  inspectGameFolder: (gameDir) => import_electron.ipcRenderer.invoke("game:inspectFolder", gameDir),
  scanGameDirectory: (projectId, gameDir, aesKey) => import_electron.ipcRenderer.invoke("game:scanDirectory", projectId, gameDir, aesKey),
  extractAssetsFromGame: (projectId, gameDir, relativePaths) => import_electron.ipcRenderer.invoke("game:extractAssets", projectId, gameDir, relativePaths),
  inspectFontFile: (fontPath, projectTexts) => import_electron.ipcRenderer.invoke("font:inspectFile", fontPath, projectTexts),
  onScanProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    import_electron.ipcRenderer.on("game:scanProgress", listener);
    return () => import_electron.ipcRenderer.removeListener("game:scanProgress", listener);
  },
  getHardwareInfo: () => import_electron.ipcRenderer.invoke("ai:hardwareInfo"),
  checkOllamaStatus: (endpoint) => import_electron.ipcRenderer.invoke("ai:checkOllama", endpoint),
  pullOllamaModel: (endpoint, model) => import_electron.ipcRenderer.invoke("ai:pullOllama", endpoint, model),
  onOllamaPullProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    import_electron.ipcRenderer.on("ai:pullProgress", listener);
    return () => import_electron.ipcRenderer.removeListener("ai:pullProgress", listener);
  },
  deleteOllamaModel: (endpoint, model) => import_electron.ipcRenderer.invoke("ai:deleteOllama", endpoint, model),
  translateWithLocalAI: (payload) => import_electron.ipcRenderer.invoke("ai:translateLocal", payload),
  geminiGetKeyStatus: () => import_electron.ipcRenderer.invoke("gemini:getKeyStatus"),
  geminiSaveKey: (apiKey) => import_electron.ipcRenderer.invoke("gemini:saveKey", apiKey),
  geminiClearKey: () => import_electron.ipcRenderer.invoke("gemini:clearKey"),
  geminiListModels: () => import_electron.ipcRenderer.invoke("gemini:listModels"),
  geminiTestModel: (model) => import_electron.ipcRenderer.invoke("gemini:testModel", model),
  geminiTranslateBatch: (payload) => import_electron.ipcRenderer.invoke("gemini:translateBatch", payload),
  geminiReviewTranslation: (payload) => import_electron.ipcRenderer.invoke("gemini:reviewTranslation", payload),
  geminiCountTokens: (model, text) => import_electron.ipcRenderer.invoke("gemini:countTokens", model, text),
  cancelJob: (jobId) => import_electron.ipcRenderer.invoke("ai:cancelJob", jobId),
  validateAesKey: (archivePath, hexKey) => import_electron.ipcRenderer.invoke("aes:validate", archivePath, hexKey),
  checkToolRegistry: () => import_electron.ipcRenderer.invoke("tools:list"),
  getToolsDirectory: () => import_electron.ipcRenderer.invoke("tools:getDir"),
  checkAllDependencies: () => import_electron.ipcRenderer.invoke("tools:checkAll"),
  checkDependencyUpdates: () => import_electron.ipcRenderer.invoke("tools:checkUpdates"),
  installDependency: (toolId) => import_electron.ipcRenderer.invoke("tools:install", toolId),
  repairDependency: (toolId) => import_electron.ipcRenderer.invoke("tools:repair", toolId),
  verifyDependency: (toolId) => import_electron.ipcRenderer.invoke("tools:verify", toolId),
  cancelDependencyInstall: (toolId) => import_electron.ipcRenderer.invoke("tools:cancelInstall", toolId),
  openToolsDirectory: () => import_electron.ipcRenderer.invoke("tools:openDir"),
  onDependencyProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    import_electron.ipcRenderer.on("tools:progress", listener);
    return () => import_electron.ipcRenderer.removeListener("tools:progress", listener);
  },
  installOllama: () => import_electron.ipcRenderer.invoke("ollama:install"),
  cancelOllamaInstall: () => import_electron.ipcRenderer.invoke("ollama:cancelInstall"),
  onOllamaSetupProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    import_electron.ipcRenderer.on("ollama:progress", listener);
    return () => import_electron.ipcRenderer.removeListener("ollama:progress", listener);
  },
  testOllamaModel: (endpoint, model) => import_electron.ipcRenderer.invoke("ollama:testModel", endpoint, model),
  selectArchiveFile: () => import_electron.ipcRenderer.invoke("archive:selectFile"),
  selectOutputDirectory: () => import_electron.ipcRenderer.invoke("archive:selectOutputDir"),
  getDiskSpace: (targetDir) => import_electron.ipcRenderer.invoke("archive:diskSpace", targetDir),
  inspectArchive: (archivePath, aesKey) => import_electron.ipcRenderer.invoke("archive:inspect", archivePath, aesKey),
  listArchiveEntries: (archivePath, jobId, aesKey) => import_electron.ipcRenderer.invoke("archive:list", archivePath, jobId, aesKey),
  extractArchive: (params) => import_electron.ipcRenderer.invoke("archive:extract", params),
  packArchive: (params) => import_electron.ipcRenderer.invoke("archive:pack", params),
  cancelArchiveJob: (jobId) => import_electron.ipcRenderer.invoke("archive:cancel", jobId),
  onArchiveProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    import_electron.ipcRenderer.on("archive:progress", listener);
    return () => import_electron.ipcRenderer.removeListener("archive:progress", listener);
  },
  runUnrealLocres: (params) => import_electron.ipcRenderer.invoke("tool:unreallocres", params),
  runUAssetLocalize: (params) => import_electron.ipcRenderer.invoke("tool:uassetlocalize", params),
  runFfmpegConvert: (params) => import_electron.ipcRenderer.invoke("tool:ffmpeg", params),
  showItemInFolder: (targetPath) => import_electron.ipcRenderer.invoke("shell:showItemInFolder", targetPath),
  buildPatch: (projectId, entries, format, dryRun) => import_electron.ipcRenderer.invoke("build:patch", projectId, entries, format, dryRun),
  installPatch: (projectId, buildId) => import_electron.ipcRenderer.invoke("build:install", projectId, buildId),
  restoreOriginalGame: (projectId, restorePointId) => import_electron.ipcRenderer.invoke("build:restore", projectId, restorePointId),
  openExternalSafe: (url) => import_electron.ipcRenderer.invoke("shell:openExternalSafe", url),
  exportDiagnosticReport: (projectId) => import_electron.ipcRenderer.invoke("diag:export", projectId),
  dbGetProjects: () => import_electron.ipcRenderer.invoke("db:getProjects"),
  dbSaveProject: (project) => import_electron.ipcRenderer.invoke("db:saveProject", project),
  dbDeleteProject: (projectId) => import_electron.ipcRenderer.invoke("db:deleteProject", projectId),
  dbGetEntries: (projectId) => import_electron.ipcRenderer.invoke("db:getEntries", projectId),
  dbSaveEntries: (projectId, entries) => import_electron.ipcRenderer.invoke("db:saveEntries", projectId, entries),
  dbGetGlossary: (projectId) => import_electron.ipcRenderer.invoke("db:getGlossary", projectId),
  dbSaveGlossary: (projectId, terms) => import_electron.ipcRenderer.invoke("db:saveGlossary", projectId, terms),
  dbGetCharacters: (projectId) => import_electron.ipcRenderer.invoke("db:getCharacters", projectId),
  dbSaveCharacters: (projectId, characters) => import_electron.ipcRenderer.invoke("db:saveCharacters", projectId, characters),
  dbGetTm: () => import_electron.ipcRenderer.invoke("db:getTm"),
  dbSaveTm: (entries) => import_electron.ipcRenderer.invoke("db:saveTm", entries),
  dbGetBuilds: (projectId) => import_electron.ipcRenderer.invoke("db:getBuilds", projectId),
  dbGetRestorePoints: (projectId) => import_electron.ipcRenderer.invoke("db:getRestorePoints", projectId),
  dbGetLogs: (projectId) => import_electron.ipcRenderer.invoke("db:getLogs", projectId),
  dbSaveLog: (log) => import_electron.ipcRenderer.invoke("db:saveLog", log)
};
import_electron.contextBridge.exposeInMainWorld("qartuAPI", api);
