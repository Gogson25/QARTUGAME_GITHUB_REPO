import { contextBridge, ipcRenderer } from 'electron';
const api = {
    isDesktop: true,
    appVersion: '1.0.0',
    selectGameDirectory: () => ipcRenderer.invoke('fs:selectGameDirectory'),
    selectFiles: (filters) => ipcRenderer.invoke('fs:selectFiles', filters),
    detectInstalledGames: () => ipcRenderer.invoke('game:detectInstalled'),
    inspectGameFolder: (gameDir) => ipcRenderer.invoke('game:inspectFolder', gameDir),
    scanGameDirectory: (projectId, gameDir, aesKey) => ipcRenderer.invoke('game:scanDirectory', projectId, gameDir, aesKey),
    extractAssetsFromGame: (projectId, gameDir, relativePaths) => ipcRenderer.invoke('game:extractAssets', projectId, gameDir, relativePaths),
    inspectFontFile: (fontPath, projectTexts) => ipcRenderer.invoke('font:inspectFile', fontPath, projectTexts),
    onScanProgress: (callback) => {
        const listener = (_event, progress) => callback(progress);
        ipcRenderer.on('game:scanProgress', listener);
        return () => ipcRenderer.removeListener('game:scanProgress', listener);
    },
    getHardwareInfo: () => ipcRenderer.invoke('ai:hardwareInfo'),
    checkOllamaStatus: (endpoint) => ipcRenderer.invoke('ai:checkOllama', endpoint),
    pullOllamaModel: (endpoint, model) => ipcRenderer.invoke('ai:pullOllama', endpoint, model),
    onOllamaPullProgress: (callback) => {
        const listener = (_event, progress) => callback(progress);
        ipcRenderer.on('ai:pullProgress', listener);
        return () => ipcRenderer.removeListener('ai:pullProgress', listener);
    },
    deleteOllamaModel: (endpoint, model) => ipcRenderer.invoke('ai:deleteOllama', endpoint, model),
    translateWithLocalAI: (payload) => ipcRenderer.invoke('ai:translateLocal', payload),
    geminiGetKeyStatus: () => ipcRenderer.invoke('gemini:getKeyStatus'),
    geminiSaveKey: (apiKey) => ipcRenderer.invoke('gemini:saveKey', apiKey),
    geminiClearKey: () => ipcRenderer.invoke('gemini:clearKey'),
    geminiListModels: () => ipcRenderer.invoke('gemini:listModels'),
    geminiTestModel: (model) => ipcRenderer.invoke('gemini:testModel', model),
    geminiTranslateBatch: (payload) => ipcRenderer.invoke('gemini:translateBatch', payload),
    geminiReviewTranslation: (payload) => ipcRenderer.invoke('gemini:reviewTranslation', payload),
    geminiCountTokens: (model, text) => ipcRenderer.invoke('gemini:countTokens', model, text),
    cancelJob: (jobId) => ipcRenderer.invoke('ai:cancelJob', jobId),
    validateAesKey: (archivePath, hexKey) => ipcRenderer.invoke('aes:validate', archivePath, hexKey),
    checkToolRegistry: () => ipcRenderer.invoke('tools:list'),
    getToolsDirectory: () => ipcRenderer.invoke('tools:getDir'),
    checkAllDependencies: () => ipcRenderer.invoke('tools:checkAll'),
    checkDependencyUpdates: () => ipcRenderer.invoke('tools:checkUpdates'),
    installDependency: (toolId) => ipcRenderer.invoke('tools:install', toolId),
    repairDependency: (toolId) => ipcRenderer.invoke('tools:repair', toolId),
    verifyDependency: (toolId) => ipcRenderer.invoke('tools:verify', toolId),
    cancelDependencyInstall: (toolId) => ipcRenderer.invoke('tools:cancelInstall', toolId),
    openToolsDirectory: () => ipcRenderer.invoke('tools:openDir'),
    onDependencyProgress: (callback) => {
        const listener = (_event, payload) => callback(payload);
        ipcRenderer.on('tools:progress', listener);
        return () => ipcRenderer.removeListener('tools:progress', listener);
    },
    installOllama: () => ipcRenderer.invoke('ollama:install'),
    cancelOllamaInstall: () => ipcRenderer.invoke('ollama:cancelInstall'),
    onOllamaSetupProgress: (callback) => {
        const listener = (_event, payload) => callback(payload);
        ipcRenderer.on('ollama:progress', listener);
        return () => ipcRenderer.removeListener('ollama:progress', listener);
    },
    testOllamaModel: (endpoint, model) => ipcRenderer.invoke('ollama:testModel', endpoint, model),
    selectArchiveFile: () => ipcRenderer.invoke('archive:selectFile'),
    selectOutputDirectory: () => ipcRenderer.invoke('archive:selectOutputDir'),
    getDiskSpace: (targetDir) => ipcRenderer.invoke('archive:diskSpace', targetDir),
    inspectArchive: (archivePath, aesKey) => ipcRenderer.invoke('archive:inspect', archivePath, aesKey),
    listArchiveEntries: (archivePath, jobId, aesKey) => ipcRenderer.invoke('archive:list', archivePath, jobId, aesKey),
    extractArchive: (params) => ipcRenderer.invoke('archive:extract', params),
    packArchive: (params) => ipcRenderer.invoke('archive:pack', params),
    cancelArchiveJob: (jobId) => ipcRenderer.invoke('archive:cancel', jobId),
    onArchiveProgress: (callback) => {
        const listener = (_event, payload) => callback(payload);
        ipcRenderer.on('archive:progress', listener);
        return () => ipcRenderer.removeListener('archive:progress', listener);
    },
    runUnrealLocres: (params) => ipcRenderer.invoke('tool:unreallocres', params),
    runUAssetLocalize: (params) => ipcRenderer.invoke('tool:uassetlocalize', params),
    runFfmpegConvert: (params) => ipcRenderer.invoke('tool:ffmpeg', params),
    showItemInFolder: (targetPath) => ipcRenderer.invoke('shell:showItemInFolder', targetPath),
    buildPatch: (projectId, entries, format, dryRun) => ipcRenderer.invoke('build:patch', projectId, entries, format, dryRun),
    installPatch: (projectId, buildId) => ipcRenderer.invoke('build:install', projectId, buildId),
    restoreOriginalGame: (projectId, restorePointId) => ipcRenderer.invoke('build:restore', projectId, restorePointId),
    openExternalSafe: (url) => ipcRenderer.invoke('shell:openExternalSafe', url),
    exportDiagnosticReport: (projectId) => ipcRenderer.invoke('diag:export', projectId),
    dbGetProjects: () => ipcRenderer.invoke('db:getProjects'),
    dbSaveProject: (project) => ipcRenderer.invoke('db:saveProject', project),
    dbDeleteProject: (projectId) => ipcRenderer.invoke('db:deleteProject', projectId),
    dbGetEntries: (projectId) => ipcRenderer.invoke('db:getEntries', projectId),
    dbSaveEntries: (projectId, entries) => ipcRenderer.invoke('db:saveEntries', projectId, entries),
    dbGetGlossary: (projectId) => ipcRenderer.invoke('db:getGlossary', projectId),
    dbSaveGlossary: (projectId, terms) => ipcRenderer.invoke('db:saveGlossary', projectId, terms),
    dbGetCharacters: (projectId) => ipcRenderer.invoke('db:getCharacters', projectId),
    dbSaveCharacters: (projectId, characters) => ipcRenderer.invoke('db:saveCharacters', projectId, characters),
    dbGetTm: () => ipcRenderer.invoke('db:getTm'),
    dbSaveTm: (entries) => ipcRenderer.invoke('db:saveTm', entries),
    dbGetBuilds: (projectId) => ipcRenderer.invoke('db:getBuilds', projectId),
    dbGetRestorePoints: (projectId) => ipcRenderer.invoke('db:getRestorePoints', projectId),
    dbGetLogs: (projectId) => ipcRenderer.invoke('db:getLogs', projectId),
    dbSaveLog: (log) => ipcRenderer.invoke('db:saveLog', log),
};
contextBridge.exposeInMainWorld('qartuAPI', api);
