import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  ArchiveProgressEvent,
  CharacterProfile,
  DependencyProgressEvent,
  DiagnosticLogEntry,
  ElectronQartuAPI,
  GameProject,
  GlossaryTerm,
  OllamaPullProgress,
  OllamaSetupProgressEvent,
  ScanProgressEvent,
  TranslationEntry,
  TranslationMemoryEntry,
  UpdateChannel,
  UpdaterState,
} from '../src/shared/types.js';

const api: ElectronQartuAPI = {
  isDesktop: true,
  appVersion: (ipcRenderer.sendSync('app:getVersion') as string) || '1.0.1',
  selectGameDirectory: () => ipcRenderer.invoke('fs:selectGameDirectory') as Promise<string | null>,
  selectFiles: (filters) => ipcRenderer.invoke('fs:selectFiles', filters) as Promise<string[]>,
  detectInstalledGames: (options) =>
    ipcRenderer.invoke('game:detectInstalled', options) as ReturnType<ElectronQartuAPI['detectInstalledGames']>,
  inspectGameFolder: (gameDir) => ipcRenderer.invoke('game:inspectFolder', gameDir) as Promise<Partial<GameProject>>,
  scanGameDirectory: (projectId, gameDir, aesKey) =>
    ipcRenderer.invoke('game:scanDirectory', projectId, gameDir, aesKey) as ReturnType<ElectronQartuAPI['scanGameDirectory']>,
  extractAssetsFromGame: (projectId, gameDir, relativePaths) =>
    ipcRenderer.invoke('game:extractAssets', projectId, gameDir, relativePaths) as ReturnType<ElectronQartuAPI['extractAssetsFromGame']>,
  autoAnalyzeAndExtractGame: (params) =>
    ipcRenderer.invoke('game:autoAnalyzeAndExtract', params) as ReturnType<ElectronQartuAPI['autoAnalyzeAndExtractGame']>,
  inspectFontFile: (fontPath, projectTexts) =>
    ipcRenderer.invoke('font:inspectFile', fontPath, projectTexts) as ReturnType<ElectronQartuAPI['inspectFontFile']>,
  onScanProgress: (callback: (progress: ScanProgressEvent) => void) => {
    const listener = (_event: unknown, progress: unknown) => callback(progress as ScanProgressEvent);
    ipcRenderer.on('game:scanProgress', listener);
    return () => ipcRenderer.removeListener('game:scanProgress', listener);
  },
  getHardwareInfo: () => ipcRenderer.invoke('ai:hardwareInfo') as ReturnType<ElectronQartuAPI['getHardwareInfo']>,
  checkOllamaStatus: (endpoint) =>
    ipcRenderer.invoke('ai:checkOllama', endpoint) as ReturnType<ElectronQartuAPI['checkOllamaStatus']>,
  pullOllamaModel: (endpoint, model) =>
    ipcRenderer.invoke('ai:pullOllama', endpoint, model) as ReturnType<ElectronQartuAPI['pullOllamaModel']>,
  onOllamaPullProgress: (callback: (progress: OllamaPullProgress) => void) => {
    const listener = (_event: unknown, progress: unknown) => callback(progress as OllamaPullProgress);
    ipcRenderer.on('ai:pullProgress', listener);
    return () => ipcRenderer.removeListener('ai:pullProgress', listener);
  },
  deleteOllamaModel: (endpoint, model) =>
    ipcRenderer.invoke('ai:deleteOllama', endpoint, model) as ReturnType<ElectronQartuAPI['deleteOllamaModel']>,
  translateWithLocalAI: (payload) =>
    ipcRenderer.invoke('ai:translateLocal', payload) as ReturnType<ElectronQartuAPI['translateWithLocalAI']>,
  geminiGetKeyStatus: () =>
    ipcRenderer.invoke('gemini:getKeyStatus') as ReturnType<ElectronQartuAPI['geminiGetKeyStatus']>,
  geminiSaveKey: (apiKey) =>
    ipcRenderer.invoke('gemini:saveKey', apiKey) as ReturnType<ElectronQartuAPI['geminiSaveKey']>,
  geminiClearKey: () =>
    ipcRenderer.invoke('gemini:clearKey') as ReturnType<ElectronQartuAPI['geminiClearKey']>,
  geminiListModels: () =>
    ipcRenderer.invoke('gemini:listModels') as ReturnType<ElectronQartuAPI['geminiListModels']>,
  geminiTestModel: (model) =>
    ipcRenderer.invoke('gemini:testModel', model) as ReturnType<ElectronQartuAPI['geminiTestModel']>,
  geminiTranslateBatch: (payload) =>
    ipcRenderer.invoke('gemini:translateBatch', payload) as ReturnType<ElectronQartuAPI['geminiTranslateBatch']>,
  geminiReviewTranslation: (payload) =>
    ipcRenderer.invoke('gemini:reviewTranslation', payload) as ReturnType<ElectronQartuAPI['geminiReviewTranslation']>,
  geminiCountTokens: (model, text) =>
    ipcRenderer.invoke('gemini:countTokens', model, text) as ReturnType<ElectronQartuAPI['geminiCountTokens']>,
  cancelJob: (jobId) => ipcRenderer.invoke('ai:cancelJob', jobId) as Promise<boolean>,
  validateAesKey: (archivePath, hexKey) =>
    ipcRenderer.invoke('aes:validate', archivePath, hexKey) as ReturnType<ElectronQartuAPI['validateAesKey']>,
  checkToolRegistry: () => ipcRenderer.invoke('tools:list') as ReturnType<ElectronQartuAPI['checkToolRegistry']>,
  getToolsDirectory: () => ipcRenderer.invoke('tools:getDir') as Promise<string>,
  checkAllDependencies: () => ipcRenderer.invoke('tools:checkAll') as ReturnType<ElectronQartuAPI['checkAllDependencies']>,
  checkDependencyUpdates: () => ipcRenderer.invoke('tools:checkUpdates') as ReturnType<ElectronQartuAPI['checkDependencyUpdates']>,
  installDependency: (toolId) => ipcRenderer.invoke('tools:install', toolId) as ReturnType<ElectronQartuAPI['installDependency']>,
  repairDependency: (toolId) => ipcRenderer.invoke('tools:repair', toolId) as ReturnType<ElectronQartuAPI['repairDependency']>,
  verifyDependency: (toolId) => ipcRenderer.invoke('tools:verify', toolId) as ReturnType<ElectronQartuAPI['verifyDependency']>,
  cancelDependencyInstall: (toolId) => ipcRenderer.invoke('tools:cancelInstall', toolId) as Promise<boolean>,
  openToolsDirectory: () => ipcRenderer.invoke('tools:openDir') as Promise<boolean>,
  onDependencyProgress: (callback: (event: DependencyProgressEvent) => void) => {
    const listener = (_event: unknown, payload: unknown) => callback(payload as DependencyProgressEvent);
    ipcRenderer.on('tools:progress', listener);
    return () => ipcRenderer.removeListener('tools:progress', listener);
  },
  installOllama: () => ipcRenderer.invoke('ollama:install') as ReturnType<ElectronQartuAPI['installOllama']>,
  cancelOllamaInstall: () => ipcRenderer.invoke('ollama:cancelInstall') as Promise<boolean>,
  onOllamaSetupProgress: (callback: (event: OllamaSetupProgressEvent) => void) => {
    const listener = (_event: unknown, payload: unknown) => callback(payload as OllamaSetupProgressEvent);
    ipcRenderer.on('ollama:progress', listener);
    return () => ipcRenderer.removeListener('ollama:progress', listener);
  },
  testOllamaModel: (endpoint, model) =>
    ipcRenderer.invoke('ollama:testModel', endpoint, model) as ReturnType<ElectronQartuAPI['testOllamaModel']>,
  selectArchiveFile: () => ipcRenderer.invoke('archive:selectFile') as Promise<string | null>,
  selectOutputDirectory: () => ipcRenderer.invoke('archive:selectOutputDir') as Promise<string | null>,
  getDiskSpace: (targetDir) => ipcRenderer.invoke('archive:diskSpace', targetDir) as ReturnType<ElectronQartuAPI['getDiskSpace']>,
  probeArchiveTool: (tool) =>
    ipcRenderer.invoke('archive:probeTool', tool) as ReturnType<ElectronQartuAPI['probeArchiveTool']>,
  inspectArchive: (archivePath, aesKey) =>
    ipcRenderer.invoke('archive:inspect', archivePath, aesKey) as ReturnType<ElectronQartuAPI['inspectArchive']>,
  listArchiveEntries: (archivePath, jobId, aesKey) =>
    ipcRenderer.invoke('archive:list', archivePath, jobId, aesKey) as ReturnType<ElectronQartuAPI['listArchiveEntries']>,
  extractArchive: (params) =>
    ipcRenderer.invoke('archive:extract', params) as ReturnType<ElectronQartuAPI['extractArchive']>,
  packArchive: (params) =>
    ipcRenderer.invoke('archive:pack', params) as ReturnType<ElectronQartuAPI['packArchive']>,
  cancelArchiveJob: (jobId) => ipcRenderer.invoke('archive:cancel', jobId) as Promise<boolean>,
  comparePakArchives: (params) =>
    ipcRenderer.invoke('archive:compare', params) as ReturnType<ElectronQartuAPI['comparePakArchives']>,
  onArchiveProgress: (callback: (event: ArchiveProgressEvent) => void) => {
    const listener = (_event: unknown, payload: unknown) => callback(payload as ArchiveProgressEvent);
    ipcRenderer.on('archive:progress', listener);
    return () => ipcRenderer.removeListener('archive:progress', listener);
  },
  oodleGetState: () => ipcRenderer.invoke('oodle:getState') as ReturnType<ElectronQartuAPI['oodleGetState']>,
  oodleDetectLibraries: (gameDir) =>
    ipcRenderer.invoke('oodle:detect', gameDir) as ReturnType<ElectronQartuAPI['oodleDetectLibraries']>,
  oodleBrowseDll: () => ipcRenderer.invoke('oodle:browseDll') as Promise<string | null>,
  oodleConfigureDll: (dllPath) =>
    ipcRenderer.invoke('oodle:configureDll', dllPath) as ReturnType<ElectronQartuAPI['oodleConfigureDll']>,
  oodleClearConfig: () => ipcRenderer.invoke('oodle:clear') as ReturnType<ElectronQartuAPI['oodleClearConfig']>,
  oodleTestArchive: (archivePath, aesKey) =>
    ipcRenderer.invoke('oodle:testArchive', archivePath, aesKey) as ReturnType<ElectronQartuAPI['oodleTestArchive']>,
  runUnrealLocres: (params) =>
    ipcRenderer.invoke('tool:unreallocres', params) as ReturnType<ElectronQartuAPI['runUnrealLocres']>,
  runUeHelper: (params) =>
    ipcRenderer.invoke('tool:uehelper', params) as ReturnType<ElectronQartuAPI['runUeHelper']>,
  runFfmpegConvert: (params) =>
    ipcRenderer.invoke('tool:ffmpeg', params) as ReturnType<ElectronQartuAPI['runFfmpegConvert']>,
  showItemInFolder: (targetPath) => ipcRenderer.invoke('shell:showItemInFolder', targetPath) as Promise<boolean>,
  buildPatch: (projectId, entries, format, dryRun, options) =>
    ipcRenderer.invoke('build:patch', projectId, entries, format, dryRun, options) as ReturnType<ElectronQartuAPI['buildPatch']>,
  buildAndInstallPatch: (params) =>
    ipcRenderer.invoke('build:patchAndInstall', params) as ReturnType<NonNullable<ElectronQartuAPI['buildAndInstallPatch']>>,
  createTestBuild: (params) =>
    ipcRenderer.invoke('build:createTest', params) as ReturnType<NonNullable<ElectronQartuAPI['createTestBuild']>>,
  detectGameExecutables: (gameDir) =>
    ipcRenderer.invoke('game:detectExecutables', gameDir) as ReturnType<NonNullable<ElectronQartuAPI['detectGameExecutables']>>,
  selectGameExecutable: (defaultDir) =>
    ipcRenderer.invoke('game:selectExecutable', defaultDir) as ReturnType<NonNullable<ElectronQartuAPI['selectGameExecutable']>>,
  launchGameExecutable: (params) =>
    ipcRenderer.invoke('game:launch', params) as ReturnType<NonNullable<ElectronQartuAPI['launchGameExecutable']>>,
  installPatch: (projectId, buildId) =>
    ipcRenderer.invoke('build:install', projectId, buildId) as ReturnType<ElectronQartuAPI['installPatch']>,
  restoreOriginalGame: (projectId, restorePointId) =>
    ipcRenderer.invoke('build:restore', projectId, restorePointId) as ReturnType<ElectronQartuAPI['restoreOriginalGame']>,
  openExternalSafe: (url) => ipcRenderer.invoke('shell:openExternalSafe', url) as Promise<boolean>,
  exportDiagnosticReport: (projectId) =>
    ipcRenderer.invoke('diag:export', projectId) as ReturnType<ElectronQartuAPI['exportDiagnosticReport']>,
  dbGetSettings: () => ipcRenderer.invoke('db:getSettings') as Promise<Partial<AppSettings>>,
  dbSaveSettings: (settings) => ipcRenderer.invoke('db:saveSettings', settings) as Promise<boolean>,
  dbGetProjects: () => ipcRenderer.invoke('db:getProjects') as Promise<GameProject[]>,
  dbSaveProject: (project) => ipcRenderer.invoke('db:saveProject', project) as Promise<boolean>,
  dbDeleteProject: (projectId) => ipcRenderer.invoke('db:deleteProject', projectId) as Promise<boolean>,
  dbGetEntries: (projectId) => ipcRenderer.invoke('db:getEntries', projectId) as Promise<TranslationEntry[]>,
  dbSaveEntries: (projectId, entries) => ipcRenderer.invoke('db:saveEntries', projectId, entries) as Promise<boolean>,
  dbUpsertEntry: (projectId, entry) => ipcRenderer.invoke('db:upsertEntry', projectId, entry) as Promise<boolean>,
  dbUpsertEntriesBatch: (projectId, entries) =>
    ipcRenderer.invoke('db:upsertEntriesBatch', projectId, entries) as Promise<boolean>,
  dbGetGlossary: (projectId) => ipcRenderer.invoke('db:getGlossary', projectId) as Promise<GlossaryTerm[]>,
  dbSaveGlossary: (projectId, terms) => ipcRenderer.invoke('db:saveGlossary', projectId, terms) as Promise<boolean>,
  dbGetCharacters: (projectId) => ipcRenderer.invoke('db:getCharacters', projectId) as Promise<CharacterProfile[]>,
  dbSaveCharacters: (projectId, characters) => ipcRenderer.invoke('db:saveCharacters', projectId, characters) as Promise<boolean>,
  dbGetTm: () => ipcRenderer.invoke('db:getTm') as Promise<TranslationMemoryEntry[]>,
  dbSaveTm: (entries) => ipcRenderer.invoke('db:saveTm', entries) as Promise<boolean>,
  dbGetTmPage: (req) => ipcRenderer.invoke('db:getTmPage', req) as ReturnType<NonNullable<ElectronQartuAPI['dbGetTmPage']>>,
  dbUpsertTmRecord: (entry) => ipcRenderer.invoke('db:upsertTmRecord', entry) as Promise<boolean>,
  dbDeleteTmRecord: (id) => ipcRenderer.invoke('db:deleteTmRecord', id) as Promise<boolean>,
  dbGetTmUsageEvents: (projectId) =>
    ipcRenderer.invoke('db:getTmUsageEvents', projectId) as ReturnType<NonNullable<ElectronQartuAPI['dbGetTmUsageEvents']>>,
  dbSaveTmUsageEvent: (event) => ipcRenderer.invoke('db:saveTmUsageEvent', event) as Promise<boolean>,
  dbGetFonts: (projectId) => ipcRenderer.invoke('db:getFonts', projectId) as ReturnType<ElectronQartuAPI['dbGetFonts']>,
  dbSaveFonts: (projectId, fonts) => ipcRenderer.invoke('db:saveFonts', projectId, fonts) as Promise<boolean>,
  fontsGetUserLibrary: (projectId) =>
    ipcRenderer.invoke('fonts:getUserLibrary', projectId) as ReturnType<NonNullable<ElectronQartuAPI['fontsGetUserLibrary']>>,
  fontsGetGlobalUsage: () =>
    ipcRenderer.invoke('fonts:getGlobalUsage') as ReturnType<NonNullable<ElectronQartuAPI['fontsGetGlobalUsage']>>,
  fontsImportUserFiles: (params) =>
    ipcRenderer.invoke('fonts:importUserFiles', params) as ReturnType<NonNullable<ElectronQartuAPI['fontsImportUserFiles']>>,
  fontsImportUserBinary: (params) =>
    ipcRenderer.invoke('fonts:importUserBinary', params) as ReturnType<NonNullable<ElectronQartuAPI['fontsImportUserBinary']>>,
  fontsRenameUserFont: (params) =>
    ipcRenderer.invoke('fonts:renameUserFont', params) as ReturnType<NonNullable<ElectronQartuAPI['fontsRenameUserFont']>>,
  fontsUpdateUserFontLicense: (params) =>
    ipcRenderer.invoke('fonts:updateUserFontLicense', params) as ReturnType<NonNullable<ElectronQartuAPI['fontsUpdateUserFontLicense']>>,
  fontsDeleteUserFont: (params) =>
    ipcRenderer.invoke('fonts:deleteUserFont', params) as ReturnType<NonNullable<ElectronQartuAPI['fontsDeleteUserFont']>>,
  fontsScanGame: (params) =>
    ipcRenderer.invoke('fonts:scanGame', params) as ReturnType<NonNullable<ElectronQartuAPI['fontsScanGame']>>,
  fontsSaveAssignments: (params) =>
    ipcRenderer.invoke('fonts:saveAssignments', params) as ReturnType<NonNullable<ElectronQartuAPI['fontsSaveAssignments']>>,
  fontsRunDiagnostics: (params) =>
    ipcRenderer.invoke('fonts:runDiagnostics', params) as ReturnType<NonNullable<ElectronQartuAPI['fontsRunDiagnostics']>>,
  fontsReadPreviewBytes: (params) =>
    ipcRenderer.invoke('fonts:readPreviewBytes', params) as ReturnType<NonNullable<ElectronQartuAPI['fontsReadPreviewBytes']>>,
  dbGetAudioAssets: (projectId) =>
    ipcRenderer.invoke('db:getAudioAssets', projectId) as ReturnType<ElectronQartuAPI['dbGetAudioAssets']>,
  dbSaveAudioAssets: (projectId, assets) => ipcRenderer.invoke('db:saveAudioAssets', projectId, assets) as Promise<boolean>,
  dbGetSubtitles: (projectId) =>
    ipcRenderer.invoke('db:getSubtitles', projectId) as ReturnType<ElectronQartuAPI['dbGetSubtitles']>,
  dbSaveSubtitles: (projectId, subtitles) => ipcRenderer.invoke('db:saveSubtitles', projectId, subtitles) as Promise<boolean>,
  dbGetCheckpoint: (projectId) =>
    ipcRenderer.invoke('db:getCheckpoint', projectId) as ReturnType<ElectronQartuAPI['dbGetCheckpoint']>,
  dbSaveCheckpoint: (projectId, checkpoint) =>
    ipcRenderer.invoke('db:saveCheckpoint', projectId, checkpoint) as Promise<boolean>,
  dbClearCheckpoint: (projectId) => ipcRenderer.invoke('db:clearCheckpoint', projectId) as Promise<boolean>,
  dbGetArtworkCache: (projectId) =>
    ipcRenderer.invoke('db:getArtworkCache', projectId) as ReturnType<ElectronQartuAPI['dbGetArtworkCache']>,
  dbSaveArtworkCache: (projectId, metadata) =>
    ipcRenderer.invoke('db:saveArtworkCache', projectId, metadata) as Promise<boolean>,
  artworkFetchAuto: (params) =>
    ipcRenderer.invoke('artwork:fetchAuto', params) as ReturnType<ElectronQartuAPI['artworkFetchAuto']>,
  artworkSearchCandidates: (params) =>
    ipcRenderer.invoke('artwork:searchCandidates', params) as ReturnType<ElectronQartuAPI['artworkSearchCandidates']>,
  artworkSelectCandidate: (params) =>
    ipcRenderer.invoke('artwork:selectCandidate', params) as ReturnType<ElectronQartuAPI['artworkSelectCandidate']>,
  artworkUploadCustom: (projectId) =>
    ipcRenderer.invoke('artwork:uploadCustom', projectId) as ReturnType<ElectronQartuAPI['artworkUploadCustom']>,
  artworkGetCached: (projectId) =>
    ipcRenderer.invoke('artwork:getCached', projectId) as ReturnType<ElectronQartuAPI['artworkGetCached']>,
  artworkResolvePreview: (params) =>
    ipcRenderer.invoke('artwork:resolvePreview', params) as ReturnType<NonNullable<ElectronQartuAPI['artworkResolvePreview']>>,
  externalCredsGetStatus: () =>
    ipcRenderer.invoke('externalCreds:getStatus') as ReturnType<ElectronQartuAPI['externalCredsGetStatus']>,
  externalCredsSaveTwitch: (clientId, clientSecret) =>
    ipcRenderer.invoke('externalCreds:saveTwitch', clientId, clientSecret) as ReturnType<
      ElectronQartuAPI['externalCredsSaveTwitch']
    >,
  externalCredsSaveRawg: (apiKey) =>
    ipcRenderer.invoke('externalCreds:saveRawg', apiKey) as ReturnType<ElectronQartuAPI['externalCredsSaveRawg']>,
  externalCredsClear: () =>
    ipcRenderer.invoke('externalCreds:clear') as ReturnType<ElectronQartuAPI['externalCredsClear']>,
  externalCredsTest: () =>
    ipcRenderer.invoke('externalCreds:test') as ReturnType<ElectronQartuAPI['externalCredsTest']>,
  dbGetBuilds: (projectId) => ipcRenderer.invoke('db:getBuilds', projectId) as ReturnType<ElectronQartuAPI['dbGetBuilds']>,
  dbGetRestorePoints: (projectId) => ipcRenderer.invoke('db:getRestorePoints', projectId) as ReturnType<ElectronQartuAPI['dbGetRestorePoints']>,
  dbGetLogs: (projectId) => ipcRenderer.invoke('db:getLogs', projectId) as ReturnType<ElectronQartuAPI['dbGetLogs']>,
  dbSaveLog: (log) => ipcRenderer.invoke('db:saveLog', log) as Promise<boolean>,
  dbGetInfo: () => ipcRenderer.invoke('db:getInfo') as ReturnType<NonNullable<ElectronQartuAPI['dbGetInfo']>>,
  dbCreateBackup: () => ipcRenderer.invoke('db:createBackup') as Promise<string | null>,
  dbGetEntriesPage: (projectId, req) =>
    ipcRenderer.invoke('db:getEntriesPage', projectId, req) as ReturnType<NonNullable<ElectronQartuAPI['dbGetEntriesPage']>>,
  dbGetEntryCounts: (projectId) =>
    ipcRenderer.invoke('db:getEntryCounts', projectId) as ReturnType<NonNullable<ElectronQartuAPI['dbGetEntryCounts']>>,
  dbGetUsageHistory: (projectId) =>
    ipcRenderer.invoke('db:getUsageHistory', projectId) as ReturnType<NonNullable<ElectronQartuAPI['dbGetUsageHistory']>>,
  dbSaveUsageRecord: (record) => ipcRenderer.invoke('db:saveUsageRecord', record) as Promise<boolean>,
  dbGetKnowledgeBase: () =>
    ipcRenderer.invoke('db:getKnowledgeBase') as ReturnType<NonNullable<ElectronQartuAPI['dbGetKnowledgeBase']>>,
  dbSaveKnowledgeBaseEntry: (entry) => ipcRenderer.invoke('db:saveKnowledgeBaseEntry', entry) as Promise<boolean>,
  dbDeleteKnowledgeBaseEntry: (id) => ipcRenderer.invoke('db:deleteKnowledgeBaseEntry', id) as Promise<boolean>,
  dbGetResourceFingerprints: (projectId) =>
    ipcRenderer.invoke('db:getResourceFingerprints', projectId) as ReturnType<
      NonNullable<ElectronQartuAPI['dbGetResourceFingerprints']>
    >,
  dbSaveResourceFingerprints: (projectId, fps) =>
    ipcRenderer.invoke('db:saveResourceFingerprints', projectId, fps) as Promise<boolean>,
  backupsList: (projectId) =>
    ipcRenderer.invoke('backups:list', projectId) as ReturnType<NonNullable<ElectronQartuAPI['backupsList']>>,
  backupsCreate: (params) =>
    ipcRenderer.invoke('backups:create', params) as ReturnType<NonNullable<ElectronQartuAPI['backupsCreate']>>,
  backupsValidate: (backupId) =>
    ipcRenderer.invoke('backups:validate', backupId) as ReturnType<NonNullable<ElectronQartuAPI['backupsValidate']>>,
  backupsRestore: (backupId) =>
    ipcRenderer.invoke('backups:restore', backupId) as ReturnType<NonNullable<ElectronQartuAPI['backupsRestore']>>,
  backupsDelete: (backupId) =>
    ipcRenderer.invoke('backups:delete', backupId) as ReturnType<NonNullable<ElectronQartuAPI['backupsDelete']>>,
  recoveryList: (projectId) =>
    ipcRenderer.invoke('recovery:list', projectId) as ReturnType<NonNullable<ElectronQartuAPI['recoveryList']>>,
  recoverySave: (params) =>
    ipcRenderer.invoke('recovery:save', params) as ReturnType<NonNullable<ElectronQartuAPI['recoverySave']>>,
  recoveryRestore: (recoveryId) =>
    ipcRenderer.invoke('recovery:restore', recoveryId) as ReturnType<NonNullable<ElectronQartuAPI['recoveryRestore']>>,
  recoveryDelete: (recoveryId) =>
    ipcRenderer.invoke('recovery:delete', recoveryId) as Promise<boolean>,
  diagnosticsRunFull: (params) =>
    ipcRenderer.invoke('diag:runFull', params) as ReturnType<NonNullable<ElectronQartuAPI['diagnosticsRunFull']>>,
  diagnosticsRunRepair: (params) =>
    ipcRenderer.invoke('diag:runRepair', params) as ReturnType<NonNullable<ElectronQartuAPI['diagnosticsRunRepair']>>,
  gameCompareUpdate: (params) =>
    ipcRenderer.invoke('game:compareUpdate', params) as ReturnType<NonNullable<ElectronQartuAPI['gameCompareUpdate']>>,
  updaterGetState: () =>
    ipcRenderer.invoke('updater:getState') as ReturnType<NonNullable<ElectronQartuAPI['updaterGetState']>>,
  updaterCheckNow: (opts) =>
    ipcRenderer.invoke('updater:checkNow', opts) as ReturnType<NonNullable<ElectronQartuAPI['updaterCheckNow']>>,
  updaterDownload: () =>
    ipcRenderer.invoke('updater:download') as ReturnType<NonNullable<ElectronQartuAPI['updaterDownload']>>,
  updaterInstallAndRestart: () =>
    ipcRenderer.invoke('updater:installAndRestart') as ReturnType<NonNullable<ElectronQartuAPI['updaterInstallAndRestart']>>,
  updaterDefer: () =>
    ipcRenderer.invoke('updater:defer') as ReturnType<NonNullable<ElectronQartuAPI['updaterDefer']>>,
  updaterSkipVersion: (version) =>
    ipcRenderer.invoke('updater:skipVersion', version) as ReturnType<NonNullable<ElectronQartuAPI['updaterSkipVersion']>>,
  updaterSetChannel: (channel: UpdateChannel) =>
    ipcRenderer.invoke('updater:setChannel', channel) as ReturnType<NonNullable<ElectronQartuAPI['updaterSetChannel']>>,
  updaterOpenReleasePage: (url) =>
    ipcRenderer.invoke('updater:openReleasePage', url) as Promise<boolean>,
  updaterDownloadPortable: () =>
    ipcRenderer.invoke('updater:downloadPortable') as ReturnType<NonNullable<ElectronQartuAPI['updaterDownloadPortable']>>,
  updaterApplyPortableAndRestart: () =>
    ipcRenderer.invoke('updater:applyPortableAndRestart') as ReturnType<NonNullable<ElectronQartuAPI['updaterApplyPortableAndRestart']>>,
  onUpdaterState: (callback: (state: UpdaterState) => void) => {
    const listener = (_event: unknown, payload: unknown) => callback(payload as UpdaterState);
    ipcRenderer.on('updater:state', listener);
    return () => ipcRenderer.removeListener('updater:state', listener);
  },
  onUpdaterBeforeQuitFlush: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('updater:beforeQuitFlush', listener);
    return () => ipcRenderer.removeListener('updater:beforeQuitFlush', listener);
  },
  updaterConfirmFlushComplete: (payload) =>
    ipcRenderer.invoke('updater:confirmFlushComplete', payload) as Promise<boolean>,
  onTrayNavigate: (callback: (target: 'settings' | 'updates') => void) => {
    const listener = (_event: unknown, payload: unknown) => {
      if (payload === 'settings' || payload === 'updates') {
        callback(payload);
      }
    };
    ipcRenderer.on('tray:navigate', listener);
    return () => ipcRenderer.removeListener('tray:navigate', listener);
  },
  clipboardReadText: () => ipcRenderer.invoke('clipboard:readText') as Promise<string>,
  clipboardWriteText: (text) => ipcRenderer.invoke('clipboard:writeText', text) as Promise<boolean>,
  contextMenuClaimCustom: () => ipcRenderer.sendSync('context-menu:claim') as boolean,
  cancelAnalysisJob: (jobId) => ipcRenderer.invoke('game:cancelJob', jobId) as Promise<boolean>,
  getLauncherInstallShortcuts: () =>
    ipcRenderer.invoke('game:getLauncherShortcuts') as ReturnType<NonNullable<ElectronQartuAPI['getLauncherInstallShortcuts']>>,
  fontsGetGoogleCatalog: () =>
    ipcRenderer.invoke('fonts:getGoogleCatalog') as ReturnType<NonNullable<ElectronQartuAPI['fontsGetGoogleCatalog']>>,
  fontsSyncGoogleCatalog: (apiKey) =>
    ipcRenderer.invoke('fonts:syncGoogleCatalog', apiKey) as ReturnType<NonNullable<ElectronQartuAPI['fontsSyncGoogleCatalog']>>,
  fontsDownloadGoogleFont: (params) =>
    ipcRenderer.invoke('fonts:downloadGoogleFont', params) as ReturnType<NonNullable<ElectronQartuAPI['fontsDownloadGoogleFont']>>,
  diagExportZip: (projectId) =>
    ipcRenderer.invoke('diag:exportZip', projectId) as ReturnType<NonNullable<ElectronQartuAPI['diagExportZip']>>,
  diagGetLogsInfo: () =>
    ipcRenderer.invoke('diag:getLogsInfo') as ReturnType<NonNullable<ElectronQartuAPI['diagGetLogsInfo']>>,
  diagOpenLogsDir: () => ipcRenderer.invoke('diag:openLogsDir') as Promise<boolean>,
  windowMinimize: () => ipcRenderer.invoke('window:minimize') as Promise<boolean>,
  windowToggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize') as Promise<boolean>,
  windowClose: () => ipcRenderer.invoke('window:close') as Promise<boolean>,
  windowIsMaximized: () => ipcRenderer.invoke('window:isMaximized') as Promise<boolean>,
  onWindowMaximizedChanged: (callback: (isMaximized: boolean) => void) => {
    const listener = (_event: unknown, payload: unknown) => callback(Boolean(payload));
    ipcRenderer.on('window:maximizedChanged', listener);
    return () => ipcRenderer.removeListener('window:maximizedChanged', listener);
  },
};

contextBridge.exposeInMainWorld('qartuAPI', api);
