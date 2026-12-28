import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FolderOpen,
  Gamepad2,
  HardDrive,
  Loader2,
  Play,
  Upload,
} from 'lucide-react';
import type {
  ArchiveInspectionStatus,
  ArtworkSource,
  AssetCategory,
  AudioAsset,
  AutoExtractionSummary,
  DetectedGameItem,
  DiscoveredAsset,
  ExtractionReport,
  GameEngineType,
  GameFontAsset,
  GameProject,
  GlossaryTerm,
  InterfaceLang,
  PlatformSource,
  SubtitleCue,
  TranslationEntry,
} from '../shared/types';
import { analyzeAndExtractFileList } from '../shared/browserExtractor';
import { resolveTargetUeModsDir } from '../shared/localizationDiagnostics';
import { LANGUAGE_CATALOG, formatLanguageLabel } from '../shared/languageCatalog';
import { CoverImage } from './CoverImage';
import { Button, InlineNotice, Input, ModalShell, Panel, ProgressBar, Select } from './ui/Primitives';
import { InfoPopover } from './ui/InfoPopover';

export interface ImportCompletePayload {
  project: GameProject;
  assets: DiscoveredAsset[];
  entries: TranslationEntry[];
  fonts: GameFontAsset[];
  audioAssets?: AudioAsset[];
  subtitles: SubtitleCue[];
  glossary?: GlossaryTerm[];
  warnings: string[];
}

interface ImportWizardModalProps {
  open: boolean;
  lang: InterfaceLang;
  isDesktop: boolean;
  onClose: () => void;
  onComplete: (payload: ImportCompletePayload) => void;
  onOpenArchive?: (archivePath: string) => void;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx >= 2 ? 2 : 1)} ${units[idx]}`;
}

function joinFsPath(baseDir: string, relPath: string): string {
  const sep = baseDir.includes('\\') ? '\\' : '/';
  const cleanBase = baseDir.replace(/[\\/]+$/, '');
  const cleanRel = relPath.replace(/^[\\/]+/, '').replace(/[\\/]+/g, sep);
  return `${cleanBase}${sep}${cleanRel}`;
}

function getGameArtworkKey(game: {
  platform?: PlatformSource;
  steamAppId?: string;
  epicCatalogItemId?: string;
  epicAppName?: string;
  gameDir?: string;
  name?: string;
}): string {
  const cleanSteam = game.steamAppId?.trim();
  if (cleanSteam && /^\d+$/.test(cleanSteam)) return `steam_${cleanSteam}`;
  const cleanEpic = game.epicCatalogItemId?.trim() || game.epicAppName?.trim();
  if (cleanEpic) return `epic_${cleanEpic.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}`;
  if (game.gameDir?.trim()) return `dir_${game.gameDir.trim().toLowerCase()}`;
  return `title_${(game.name ?? 'game').trim().toLowerCase()}`;
}

type ArtworkPreviewEntry = {
  status: 'loading' | 'loaded' | 'error';
  dataUrl?: string;
  imageUrl?: string;
  source?: ArtworkSource;
  steamAppId?: string;
};

const ARCHIVE_STATUS_LABELS: Record<ArchiveInspectionStatus, { ka: string; en: string; cls: string }> = {
  ready_to_inspect: { ka: 'მზადაა შესამოწმებლად', en: 'Ready to inspect', cls: 'text-sky-300 border-sky-500/30 bg-sky-500/10' },
  inspecting: { ka: 'მოწმდება…', en: 'Inspecting…', cls: 'text-sky-300 border-sky-500/30 bg-sky-500/10' },
  index_readable: { ka: 'ინდექსი წაკითხვადია', en: 'Index readable', cls: 'text-[var(--qg-success)] border-[var(--qg-success)]/30 bg-[var(--qg-success)]/10' },
  encryption_key_required: { ka: 'საჭიროა AES გასაღები', en: 'AES key required', cls: 'text-[var(--qg-warning)] border-[var(--qg-warning)]/30 bg-[var(--qg-warning)]/10' },
  unsupported_version: { ka: 'მხარდაუჭერელი ვერსია', en: 'Unsupported version', cls: 'text-[var(--qg-error)] border-[var(--qg-error)]/30 bg-[var(--qg-error)]/10' },
  missing_compression_dependency: { ka: 'საჭიროა Oodle DLL', en: 'Missing Oodle DLL', cls: 'text-[var(--qg-warning)] border-[var(--qg-warning)]/30 bg-[var(--qg-warning)]/10' },
  repak_not_installed: { ka: 'RePak/Retoc არ აყენია', en: 'CLI tool missing', cls: 'text-[var(--qg-warning)] border-[var(--qg-warning)]/30 bg-[var(--qg-warning)]/10' },
  corrupted_archive: { ka: 'დაზიანებული არქივი', en: 'Corrupted archive', cls: 'text-[var(--qg-error)] border-[var(--qg-error)]/30 bg-[var(--qg-error)]/10' },
  inspection_failed: { ka: 'შემოწმება ვერ მოხერხდა', en: 'Inspection failed', cls: 'text-[var(--qg-error)] border-[var(--qg-error)]/30 bg-[var(--qg-error)]/10' },
};

const STEPS = [
  { num: 1, ka: 'თამაშის არჩევა', en: 'Select Game' },
  { num: 2, ka: 'სკანირება', en: 'Scan' },
  { num: 3, ka: 'ენები', en: 'Languages' },
  { num: 4, ka: 'რესურსები', en: 'Resources' },
  { num: 5, ka: 'დადასტურება', en: 'Confirm' },
];

const SUPPORTED_FILE_ACCEPT =
  '.locres,.po,.pot,.manifest,.csv,.json,.xml,.ini,.srt,.vtt,.ttf,.otf,.ufont,.qartuproj';

export function ImportWizardModal({ open, lang, isDesktop, onClose, onComplete, onOpenArchive }: ImportWizardModalProps) {
  const [step, setStep] = useState(1);
  const [importMode, setImportMode] = useState<'folder' | 'files'>('folder');
  const [gameDir, setGameDir] = useState('');
  const [gameName, setGameName] = useState('');
  const [executable, setExecutable] = useState('');
  const [engine, setEngine] = useState<GameEngineType>('Unknown');
  const [engineVersion, setEngineVersion] = useState('');
  const [archiveFormats, setArchiveFormats] = useState<string[]>([]);
  const [antiCheatDetected, setAntiCheatDetected] = useState(false);
  const [antiCheatName, setAntiCheatName] = useState<string | undefined>(undefined);
  const [detectedPatchInstallPath, setDetectedPatchInstallPath] = useState('');
  const [sourceLang, setSourceLang] = useState('en');
  const [targetLang, setTargetLang] = useState('ka');
  const [aesKeyInput, setAesKeyInput] = useState('');
  const [showEngineOptions, setShowEngineOptions] = useState(false);

  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanDone, setScanDone] = useState(false);
  const [filesInspected, setFilesInspected] = useState(0);
  const [totalToInspect, setTotalToInspect] = useState(0);
  const [currentFile, setCurrentFile] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [scanError, setScanError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [inspectingAssetId, setInspectingAssetId] = useState<string | null>(null);
  const [installingTool, setInstallingTool] = useState<'repak' | 'retoc' | null>(null);

  const [assets, setAssets] = useState<DiscoveredAsset[]>([]);
  const [extractedEntries, setExtractedEntries] = useState<TranslationEntry[]>([]);
  const [extractedFonts, setExtractedFonts] = useState<GameFontAsset[]>([]);
  const [extractedAudio, setExtractedAudio] = useState<AudioAsset[]>([]);
  const [extractedSubtitles, setExtractedSubtitles] = useState<SubtitleCue[]>([]);
  const [extractedWarnings, setExtractedWarnings] = useState<string[]>([]);
  const [copiedWarnings, setCopiedWarnings] = useState(false);

  const handleCopyWarnings = async () => {
    if (extractedWarnings.length === 0) return;
    try {
      await navigator.clipboard.writeText(extractedWarnings.join('\n\n'));
      setCopiedWarnings(true);
      setTimeout(() => setCopiedWarnings(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleDownloadWarnings = () => {
    if (extractedWarnings.length === 0) return;
    const content = extractedWarnings.join('\n\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `qartugame_scan_warnings_${Date.now()}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };
  const [autoSummary, setAutoSummary] = useState<AutoExtractionSummary | null>(null);
  const [steamAppId, setSteamAppId] = useState<string | undefined>(undefined);
  const [showAdvancedAssets, setShowAdvancedAssets] = useState(false);
  const [report, setReport] = useState<ExtractionReport | null>(null);
  const [totalBytes, setTotalBytes] = useState(0);
  const [launcherShortcuts, setLauncherShortcuts] = useState<DetectedGameItem[]>([]);
  const [launcherFilter, setLauncherFilter] = useState<'all' | 'steam' | 'epic'>('all');
  const [includeUncertainGames, setIncludeUncertainGames] = useState(false);
  const [shortcutsLoading, setShortcutsLoading] = useState(false);
  const [shortcutsSearched, setShortcutsSearched] = useState(false);
  const [shortcutsPanelOpen, setShortcutsPanelOpen] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState<PlatformSource>('manual');
  const [epicAppName, setEpicAppName] = useState<string | undefined>(undefined);
  const [epicCatalogItemId, setEpicCatalogItemId] = useState<string | undefined>(undefined);
  const [artworkByKey, setArtworkByKey] = useState<Record<string, ArtworkPreviewEntry>>({});

  const folderInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cancelledScanRef = useRef(false);
  const artworkRequestedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!open) {
      cancelledScanRef.current = true;
      setStep(1);
      setImportMode('folder');
      setGameDir('');
      setGameName('');
      setExecutable('');
      setEngine('Unknown');
      setEngineVersion('');
      setArchiveFormats([]);
      setAntiCheatDetected(false);
      setAntiCheatName(undefined);
      setDetectedPatchInstallPath('');
      setAesKeyInput('');
      setShowEngineOptions(false);
      setSelectedFiles([]);
      setScanning(false);
      setScanDone(false);
      setFilesInspected(0);
      setTotalToInspect(0);
      setCurrentFile('');
      setElapsedSec(0);
      setScanError(null);
      setAssets([]);
      setExtractedEntries([]);
      setExtractedFonts([]);
      setExtractedAudio([]);
      setExtractedSubtitles([]);
      setExtractedWarnings([]);
      setAutoSummary(null);
      setSteamAppId(undefined);
      setShowAdvancedAssets(false);
      setReport(null);
      setTotalBytes(0);
      setLauncherShortcuts([]);
      setIncludeUncertainGames(false);
      setShortcutsSearched(false);
      setShortcutsPanelOpen(false);
      setSelectedPlatform('manual');
      setEpicAppName(undefined);
      setEpicCatalogItemId(undefined);
      setArtworkByKey({});
      artworkRequestedRef.current.clear();
    }
  }, [open]);

  const requestArtworkPreview = async (
    game: {
      name: string;
      gameDir?: string;
      platform?: PlatformSource;
      steamAppId?: string;
      epicAppName?: string;
      epicCatalogItemId?: string;
    },
    forceRetry = false,
  ) => {
    const cleanTitle = game.name.trim();
    if (!cleanTitle) return;
    const key = getGameArtworkKey(game);
    if (!forceRetry && artworkRequestedRef.current.has(key)) return;
    artworkRequestedRef.current.add(key);

    setArtworkByKey((prev) => ({
      ...prev,
      [key]: prev[key]?.dataUrl ? prev[key] : { status: 'loading' },
    }));

    if (isDesktop && window.qartuAPI?.artworkResolvePreview) {
      try {
        const res = await window.qartuAPI.artworkResolvePreview({
          key,
          gameTitle: cleanTitle,
          platform: game.platform,
          steamAppId: game.steamAppId,
          epicAppName: game.epicAppName,
          epicCatalogItemId: game.epicCatalogItemId,
          gameDir: game.gameDir,
        });
        if (res?.dataUrl || res?.imageUrl) {
          setArtworkByKey((prev) => ({
            ...prev,
            [key]: {
              status: 'loaded',
              dataUrl: res.dataUrl,
              imageUrl: res.imageUrl,
              source: res.source,
              steamAppId: res.steamAppId ?? game.steamAppId,
            },
          }));
          if (res.steamAppId && !steamAppId && key === getGameArtworkKey({ platform: selectedPlatform, steamAppId, epicCatalogItemId, epicAppName, gameDir, name: gameName })) {
            setSteamAppId(res.steamAppId);
          }
          return;
        }
      } catch {
        // Fall through to Steam CDN direct hint or error state
      }
    }

    if (game.steamAppId && /^\d+$/.test(game.steamAppId.trim())) {
      const appId = game.steamAppId.trim();
      setArtworkByKey((prev) => ({
        ...prev,
        [key]: {
          status: 'loaded',
          imageUrl: `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900_2x.jpg`,
          source: 'steam',
          steamAppId: appId,
        },
      }));
      return;
    }

    setArtworkByKey((prev) => ({ ...prev, [key]: { status: 'error' } }));
  };

  const activeArtworkKey = getGameArtworkKey({
    platform: selectedPlatform,
    steamAppId,
    epicCatalogItemId,
    epicAppName,
    gameDir,
    name: gameName,
  });
  const activeArtwork = artworkByKey[activeArtworkKey];
  const activeCoverUrl = activeArtwork?.dataUrl || activeArtwork?.imageUrl;
  const activeCoverSource = activeArtwork?.source;
  const activeCoverLoading = activeArtwork?.status === 'loading';

  const isKa = lang === 'ka';

  const handleProjectBundle = async (file: File) => {
    try {
      const raw = JSON.parse(await file.text()) as {
        project?: GameProject;
        entries?: TranslationEntry[];
        glossary?: GlossaryTerm[];
      };
      if (!raw.project || !Array.isArray(raw.entries)) {
        throw new Error(isKa ? 'ფაილი არ არის ვალიდური .qartuproj.json პროექტი.' : 'Invalid .qartuproj.json project bundle.');
      }
      const newId = `proj_${Date.now()}`;
      const project: GameProject = {
        ...raw.project,
        id: newId,
        lastModified: new Date().toISOString(),
      };
      const remappedEntries = raw.entries.map((e, i) => ({
        ...e,
        id: `${newId}_imp_${i + 1}`,
        projectId: newId,
      }));
      const remappedGlossary = (raw.glossary ?? []).map((g, i) => ({
        ...g,
        id: `${newId}_gl_${i + 1}`,
        projectId: newId,
      }));
      onComplete({
        project,
        assets: [],
        entries: remappedEntries,
        fonts: [],
        subtitles: [],
        glossary: remappedGlossary,
        warnings: [],
      });
      onClose();
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Failed to load project bundle');
    }
  };

  const applyBrowserFiles = (files: File[], mode: 'folder' | 'files') => {
    setScanError(null);
    if (files.length === 0) return;

    const bundle = files.find((f) => f.name.toLowerCase().endsWith('.qartuproj.json'));
    if (bundle) {
      void handleProjectBundle(bundle);
      return;
    }

    setImportMode(mode);
    setSelectedFiles(files);
    const firstRel = (files[0].webkitRelativePath || files[0].name).replace(/\\/g, '/');
    const inferredName = mode === 'folder' && firstRel.includes('/') ? firstRel.split('/')[0] : files[0].name.replace(/\.[^.]+$/, '');
    setGameName(inferredName);
    setGameDir(mode === 'folder' ? `${inferredName}/ (${files.length} files)` : `${files.length} selected file(s)`);
    setScanDone(false);
    setAssets([]);
    setExtractedEntries([]);
    setExtractedFonts([]);
    setExtractedSubtitles([]);
    setExtractedWarnings([]);
  };

  const handleDesktopBrowseFolder = async () => {
    if (!isDesktop || !window.qartuAPI) {
      folderInputRef.current?.click();
      return;
    }
    setScanError(null);
    try {
      const selected = await window.qartuAPI.selectGameDirectory();
      if (!selected) return;
      setImportMode('folder');
      setSelectedPlatform('manual');
      setSteamAppId(undefined);
      setEpicAppName(undefined);
      setEpicCatalogItemId(undefined);
      setGameDir(selected);
      const inspected = await window.qartuAPI.inspectGameFolder(selected);
      const resolvedName = inspected.name || selected.split(/[\\/]/).pop() || '';
      if (inspected.name) setGameName(inspected.name);
      if (inspected.executable) setExecutable(inspected.executable);
      if (inspected.engine) setEngine(inspected.engine);
      if (inspected.engineVersion) setEngineVersion(inspected.engineVersion);
      if (inspected.archiveFormats) setArchiveFormats(inspected.archiveFormats);
      setDetectedPatchInstallPath(inspected.patchInstallPath?.trim() || '');
      if (inspected.antiCheatDetected) {
        setAntiCheatDetected(true);
        setAntiCheatName(inspected.antiCheatName);
      } else {
        setAntiCheatDetected(false);
        setAntiCheatName(undefined);
      }
      setScanDone(false);
      if (resolvedName) {
        void requestArtworkPreview({
          name: resolvedName,
          gameDir: selected,
          platform: 'manual',
        });
      }
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Folder inspection failed');
    }
  };

  const handleLoadLauncherShortcuts = async (platform: 'steam' | 'epic', includeUncertain = includeUncertainGames) => {
    if (!isDesktop || !window.qartuAPI) return;
    setLauncherFilter(platform);
    setShortcutsPanelOpen(true);
    setShortcutsLoading(true);
    setScanError(null);
    try {
      const list = await window.qartuAPI.detectInstalledGames({ includeUncertain });
      setLauncherShortcuts(list);
      setShortcutsSearched(true);
      // Resolve official artwork asynchronously without blocking game listing
      for (const game of list) {
        void requestArtworkPreview(game);
      }
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Failed to detect installed games.');
    } finally {
      setShortcutsLoading(false);
    }
  };

  const handleSelectLauncherGame = async (game: DetectedGameItem) => {
    setScanError(null);
    setImportMode('folder');
    setSelectedPlatform(game.platform);
    setGameDir(game.gameDir);
    setGameName(game.name);
    setSteamAppId(game.steamAppId);
    setEpicAppName(game.epicAppName);
    setEpicCatalogItemId(game.epicCatalogItemId);
    if (game.engine && game.engine !== 'Unknown') setEngine(game.engine);
    if (game.engineVersion) setEngineVersion(game.engineVersion);
    setScanDone(false);
    void requestArtworkPreview(game);
    if (isDesktop && window.qartuAPI) {
      try {
        const inspected = await window.qartuAPI.inspectGameFolder(game.gameDir);
        if (inspected.name && !game.name) setGameName(inspected.name);
        if (inspected.executable) setExecutable(inspected.executable);
        if (inspected.engine && inspected.engine !== 'Unknown') setEngine(inspected.engine);
        if (inspected.engineVersion) setEngineVersion(inspected.engineVersion);
        if (inspected.archiveFormats) setArchiveFormats(inspected.archiveFormats);
        setDetectedPatchInstallPath(inspected.patchInstallPath?.trim() || '');
        setAntiCheatDetected(Boolean(inspected.antiCheatDetected));
        setAntiCheatName(inspected.antiCheatName);
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Selected game folder is no longer accessible.');
      }
    }
  };

  const handleCancelScan = () => {
    cancelledScanRef.current = true;
    setScanning(false);
    setCurrentFile(isKa ? 'სკანირება გაუქმდა მომხმარებლის მიერ.' : 'Scan cancelled by user.');
  };

  const handleStartScan = async () => {
    cancelledScanRef.current = false;
    setScanError(null);
    setFilesInspected(0);
    setElapsedSec(0);
    setScanDone(false);
    setCurrentFile('');
    setScanning(true);
    const startMs = Date.now();
    const projectId = `proj_${startMs}`;

    try {
      if (isDesktop && window.qartuAPI && importMode === 'folder' && gameDir && selectedFiles.length === 0) {
        const off = window.qartuAPI.onScanProgress((prog) => {
          if (cancelledScanRef.current) return;
          setFilesInspected(prog.filesInspected);
          setCurrentFile(prog.currentFile);
          setElapsedSec(prog.elapsedSeconds);
        });
        try {
          setCurrentFile(
            isKa
              ? 'თამაშის ანალიზი და ლოკალიზაციის რესურსების ავტომატური ამოღება…'
              : 'Analyzing game and extracting localization resources…',
          );
          const autoRes = await window.qartuAPI.autoAnalyzeAndExtractGame({
            projectId,
            gameDir,
            aesKey: aesKeyInput.trim() || undefined,
            targetLanguage: targetLang,
          });
          if (cancelledScanRef.current) return;
          setAssets(autoRes.assets);
          setExtractedEntries(autoRes.entries);
          setExtractedFonts(autoRes.fonts);
          setExtractedAudio(autoRes.audioAssets);
          setExtractedSubtitles(autoRes.subtitles);
          setExtractedWarnings(autoRes.summary.warnings);
          setAutoSummary(autoRes.summary);
          if (autoRes.projectPatch.engine) setEngine(autoRes.projectPatch.engine);
          if (autoRes.projectPatch.engineVersion) setEngineVersion(autoRes.projectPatch.engineVersion);
          if (autoRes.projectPatch.steamAppId) {
            setSteamAppId(autoRes.projectPatch.steamAppId);
            void requestArtworkPreview({
              name: autoRes.summary.gameName || gameName,
              gameDir,
              platform: 'steam',
              steamAppId: autoRes.projectPatch.steamAppId,
            });
          } else if (!activeCoverUrl && (autoRes.summary.gameName || gameName)) {
            void requestArtworkPreview({
              name: autoRes.summary.gameName || gameName,
              gameDir,
              platform: selectedPlatform,
              epicAppName,
              epicCatalogItemId,
            });
          }
          if (autoRes.summary.detectedCultures.length > 0 && !autoRes.summary.detectedCultures.includes(sourceLang)) {
            setSourceLang(autoRes.summary.detectedCultures[0]);
          }
          setTotalBytes(autoRes.assets.reduce((sum, a) => sum + a.sizeBytes, 0));
          setFilesInspected(autoRes.assets.length);
          setElapsedSec(Math.round((Date.now() - startMs) / 1000));
          setScanDone(true);
        } finally {
          off();
        }
        return;
      }

      if (selectedFiles.length === 0) {
        setScanError(isKa ? 'ჯერ აირჩიე თამაშის საქაღალდე ან ლოკალიზაციის ფაილი.' : 'Select a game folder or localization file first.');
        return;
      }

      setTotalToInspect(selectedFiles.length);
      const analysis = await analyzeAndExtractFileList(projectId, selectedFiles, (cur, inspected, total) => {
        if (cancelledScanRef.current) return;
        setCurrentFile(cur);
        setFilesInspected(inspected);
        setTotalToInspect(total);
        setElapsedSec(Math.round((Date.now() - startMs) / 1000));
      });
      if (cancelledScanRef.current) return;

      if (!gameName.trim() && analysis.detectedName) setGameName(analysis.detectedName);
      if (analysis.detectedEngine !== 'Unknown') setEngine(analysis.detectedEngine);
      if (analysis.detectedVersion) setEngineVersion(analysis.detectedVersion);
      if (analysis.executable) setExecutable(analysis.executable);
      setArchiveFormats(analysis.archiveFormats);
      setAntiCheatDetected(analysis.antiCheatDetected);
      setAntiCheatName(analysis.antiCheatName);
      setTotalBytes(analysis.totalBytes);
      setAssets(analysis.assets);
      setExtractedEntries(analysis.entries);
      setExtractedFonts(analysis.fonts);
      setExtractedSubtitles(analysis.subtitles);
      setExtractedWarnings(analysis.warnings);
      setReport(analysis.report);
      setElapsedSec(Math.round((Date.now() - startMs) / 1000));
      setScanDone(true);
    } catch (err) {
      if (!cancelledScanRef.current) {
        setScanError(err instanceof Error ? err.message : 'Scan failed');
      }
    } finally {
      setScanning(false);
    }
  };

  const toggleAsset = (id: string) => {
    setAssets((prev) => prev.map((a) => (a.id === id ? { ...a, selected: !a.selected } : a)));
  };

  const handleInspectSingleArchive = async (asset: DiscoveredAsset) => {
    if (!isDesktop || !window.qartuAPI || !gameDir) return;
    setInspectingAssetId(asset.id);
    setAssets((prev) =>
      prev.map((a) => (a.id === asset.id ? { ...a, archiveStatus: 'inspecting' } : a)),
    );
    try {
      const fullPath = joinFsPath(gameDir, asset.relativePath);
      const info = await window.qartuAPI.inspectArchive(fullPath, aesKeyInput.trim() || undefined);
      setAssets((prev) =>
        prev.map((a) =>
          a.id === asset.id
            ? {
                ...a,
                archiveInfo: info,
                archiveStatus: info.status ?? 'inspection_failed',
                encrypted: Boolean(info.encrypted),
                entryCount: info.entryCount || undefined,
                diagnosticReason: info.diagnosticReason ?? info.warnings[0],
                supportLevel: info.status === 'index_readable' ? 'full' : info.status === 'encryption_key_required' ? 'encrypted' : 'partial',
              }
            : a,
        ),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Archive inspection failed.';
      setAssets((prev) =>
        prev.map((a) =>
          a.id === asset.id
            ? { ...a, archiveStatus: 'inspection_failed', diagnosticReason: msg }
            : a,
        ),
      );
    } finally {
      setInspectingAssetId(null);
    }
  };

  const handleInstallArchiveTool = async (toolId: 'repak' | 'retoc') => {
    if (!isDesktop || !window.qartuAPI) return;
    setInstallingTool(toolId);
    setScanError(null);
    try {
      const res = await window.qartuAPI.installDependency(toolId);
      if (!res.ok) {
        setScanError(res.error ?? `Failed to install ${toolId}.`);
        return;
      }
      setAssets((prev) =>
        prev.map((a) => {
          const isMatch =
            (toolId === 'repak' && a.resourceType === 'PAK_ARCHIVE') ||
            (toolId === 'retoc' && a.resourceType === 'IOSTORE_CONTAINER');
          if (!isMatch) return a;
          return {
            ...a,
            supported: true,
            supportLevel: 'full',
            archiveStatus: 'ready_to_inspect',
            diagnosticReason: `${toolId === 'repak' ? 'RePak' : 'Retoc'} installed. Click Inspect or Open Archive Browser.`,
          };
        }),
      );
    } catch (err) {
      setScanError(err instanceof Error ? err.message : `Failed to install ${toolId}.`);
    } finally {
      setInstallingTool(null);
    }
  };

  const selectedAssets = assets.filter((a) => a.selected);
  const selectedPaths = new Set(selectedAssets.map((a) => a.relativePath));
  const finalEntries =
    showAdvancedAssets && selectedPaths.size > 0
      ? extractedEntries.filter((e) => selectedPaths.has(e.filePath) || e.assetType === 'uasset' || e.assetType === 'locres')
      : extractedEntries;
  const finalFonts =
    showAdvancedAssets && selectedPaths.size > 0
      ? extractedFonts.filter((f) => selectedPaths.has(f.internalPath) || f.internalPath.includes('/'))
      : extractedFonts;

  const textAssetsList = assets.filter((a) => a.category === 'text' || a.category === 'subtitle');
  const fontAssetsList = assets.filter((a) => a.category === 'font');
  const audioAssetsList = assets.filter((a) => a.category === 'audio');
  const otherAssetsList = assets.filter((a) => a.category === 'archive' || a.category === 'config' || a.category === 'other');

  const textCount = Math.max(textAssetsList.filter((a) => a.selected).length, autoSummary?.extractedLocalizationFiles ?? 0);
  const audioCount = Math.max(extractedAudio.length, audioAssetsList.length);
  const unsupportedCount = assets.filter((a) => !a.supported && a.supportLevel === 'unsupported').length;

  const handleConfirm = () => {
    const now = new Date().toISOString();
    const projectId = extractedEntries[0]?.projectId ?? extractedFonts[0]?.projectId ?? `proj_${Date.now()}`;
    const safeName = (gameName.trim() || 'ImportedGame').replace(/\s+/g, '');

    const newProject: GameProject = {
      id: projectId,
      name: gameName.trim() || 'Untitled Project',
      executable: executable || `${safeName}.exe`,
      developer: isDesktop ? 'Local Installation' : 'Local Import',
      publisher: '',
      releaseYear: new Date().getFullYear().toString(),
      engine,
      engineVersion: engineVersion || (engine === 'UE5' ? '5.x' : engine === 'UE4' ? '4.x' : 'Generic'),
      gameDir: gameDir || 'Imported files',
      platform: steamAppId ? 'steam' : selectedPlatform !== 'manual' ? selectedPlatform : importMode === 'files' ? 'file' : 'manual',
      steamAppId: steamAppId || activeArtwork?.steamAppId,
      coverUrl: activeCoverUrl,
      installSizeBytes: totalBytes,
      sourceLanguage: sourceLang,
      targetLanguage: targetLang,
      availableLanguages:
        autoSummary?.detectedCultures && autoSummary.detectedCultures.length > 0
          ? autoSummary.detectedCultures
          : [sourceLang],
      archiveFormats,
      encryptionDetected: assets.some((a) => a.encrypted),
      aesKeyConfigured: aesKeyInput.trim().length === 64,
      aesKeyHint: aesKeyInput.trim().length === 64 ? `${aesKeyInput.slice(0, 4)}…${aesKeyInput.slice(-4)}` : undefined,
      antiCheatDetected,
      antiCheatName,
      status: finalEntries.length > 0 ? 'extracted' : 'imported',
      patchInstallPath: isDesktop && importMode === 'folder' && gameDir
        ? detectedPatchInstallPath.trim() ||
          resolveTargetUeModsDir({
            name: gameName.trim() || 'Untitled Project',
            gameDir,
            engine,
            archiveFormats,
            detectedProjectRoot: autoSummary?.adaptivePlan?.detectedProjectRoot,
            lastExtractionResources: autoSummary?.resources,
          } as GameProject)
        : '',
      patchPathVerified: false,
      aiProfile: 'natural_ka',
      aiInstructions: 'თარგმნე ბუნებრივ ქართულ ენაზე, შეინარჩუნე პერსონაჟების ხასიათი და ყველა ტექნიკური ცვლადი.',
      lastModified: now,
      createdAt: now,
      detectedProjectRoot: autoSummary?.adaptivePlan?.detectedProjectRoot,
      adaptivePlan: autoSummary?.adaptivePlan,
      lastExtractionCounts: autoSummary?.counts,
      lastExtractionResources: autoSummary?.resources,
      stats: {
        totalStrings: finalEntries.length,
        translatedStrings: finalEntries.filter((e) => e.status === 'translated' || e.status === 'verified').length,
        aiDraftStrings: finalEntries.filter((e) => e.status === 'ai_draft').length,
        needsReviewStrings: finalEntries.filter((e) => e.status === 'needs_review').length,
        verifiedStrings: finalEntries.filter((e) => e.status === 'verified').length,
        skippedStrings: finalEntries.filter((e) => e.status === 'skipped').length,
        errorStrings: finalEntries.filter((e) => e.validationWarnings.some((w) => w.severity === 'error')).length,
        totalFonts: finalFonts.length,
        replacedFonts: finalFonts.filter((f) => Boolean(f.replacementFontId)).length,
        totalAudio: audioCount,
        localizedAudio: 0,
      },
      extractionReport: report ?? {
        extractedTextAssets: textCount,
        extractedFonts: finalFonts.length,
        extractedAudio: audioCount,
        supportedNotExtracted: assets.filter((a) => a.supportLevel === 'partial').length,
        partiallySupportedFormats: [],
        unsupportedFormats: [],
        encryptedArchives: [],
        requiresGameAdapter: false,
        notes: extractedWarnings.slice(0, 10),
      },
    };

    onComplete({
      project: newProject,
      assets: selectedAssets,
      entries: finalEntries,
      fonts: finalFonts,
      audioAssets: extractedAudio,
      subtitles: extractedSubtitles,
      warnings: extractedWarnings,
    });
    onClose();
  };

  const canProceedFromStep1 = isDesktop
    ? Boolean(gameDir.trim() || selectedFiles.length > 0)
    : selectedFiles.length > 0;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      maxWidth="max-w-4xl"
      icon={<FolderOpen className="h-4 w-4" />}
      title={isKa ? 'თამაშის და რესურსების იმპორტი' : 'Import Game or Localization Files'}
      subtitle={
        isKa
          ? `ნაბიჯი ${step} / 5 — ლოკალური ანალიზი; ორიგინალი ფაილები უცვლელი რჩება`
          : `Step ${step} of 5 — Local analysis; original game files remain untouched`
      }
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => (step === 1 ? onClose() : setStep((s) => s - 1))}
          >
            {step === 1 ? (isKa ? 'გაუქმება' : 'Cancel') : isKa ? 'უკან' : 'Back'}
          </Button>

          <div className="flex items-center gap-2">
            {step === 2 && scanning && (
              <Button variant="danger" size="sm" onClick={handleCancelScan}>
                {isKa ? 'სკანირების გაუქმება' : 'Cancel Scan'}
              </Button>
            )}
            {step < 5 ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  if (step === 1 && !scanDone && !scanning) {
                    setStep(2);
                    void handleStartScan();
                    return;
                  }
                  setStep((s) => s + 1);
                }}
                disabled={(step === 1 && !canProceedFromStep1) || (step === 2 && !scanDone)}
              >
                {isKa ? 'შემდეგი' : 'Next'}
              </Button>
            ) : (
              <Button variant="primary" size="sm" onClick={handleConfirm}>
                {isKa ? 'პროექტის შექმნა' : 'Create Project'}
              </Button>
            )}
          </div>
        </>
      }
    >
      <div className="space-y-5">
        {/* Hidden real file & folder inputs */}
        <input
          ref={folderInputRef}
          type="file"
          multiple
          className="hidden"
          webkitdirectory=""
          onChange={(e) => {
            const list = e.target.files ? Array.from(e.target.files) : [];
            applyBrowserFiles(list, 'folder');
            e.target.value = '';
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={SUPPORTED_FILE_ACCEPT}
          className="hidden"
          onChange={(e) => {
            const list = e.target.files ? Array.from(e.target.files) : [];
            applyBrowserFiles(list, 'files');
            e.target.value = '';
          }}
        />

        {/* 5-Step Guided Header */}
        <div className="grid grid-cols-5 gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2">
          {STEPS.map((s) => {
            const active = s.num === step;
            const done = s.num < step;
            return (
              <button
                key={s.num}
                type="button"
                disabled={s.num > step && !scanDone && s.num > 2}
                onClick={() => s.num <= step && setStep(s.num)}
                className={`flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                  active
                    ? 'bg-[var(--qg-elevated)] font-semibold text-[var(--qg-accent-soft)]'
                    : done
                      ? 'text-[var(--qg-success)]'
                      : 'text-[var(--qg-text-muted)]'
                }`}
              >
                <span className="font-mono text-[11px] tabular-nums">{done ? '✓' : `0${s.num}`}</span>
                <span className="hidden truncate sm:inline">{isKa ? s.ka : s.en}</span>
              </button>
            );
          })}
        </div>

        {/* STEP 1: Select Game + Engine & AES Settings */}
        {step === 1 && (
          <div className="space-y-4">
            {!isDesktop && (
              <InlineNotice tone="info" title={isKa ? 'ლოკალური ბრაუზერის ანალიზი' : 'Local Browser File Parsing'}>
                {isKa
                  ? 'აირჩიე რეალური საქაღალდე ან ცალკეული ფაილები (.locres, .po, .manifest, .csv, .json, .xml, .ini, .srt, .vtt, .ttf, .otf).'
                  : 'Choose a folder or individual files (.locres, .po, .manifest, .csv, .json, .xml, .ini, .srt, .vtt, .ttf, .otf).'}
              </InlineNotice>
            )}

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const dropped = Array.from(e.dataTransfer.files);
                if (dropped.length > 0) applyBrowserFiles(dropped, 'files');
              }}
              className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-8 text-center transition-colors ${
                dragOver
                  ? 'border-[var(--qg-accent)] bg-[var(--qg-accent)]/10'
                  : 'border-[var(--qg-border-strong)] bg-[var(--qg-canvas)]'
              }`}
            >
              <FolderOpen className="mb-2.5 h-8 w-8 text-[var(--qg-accent-soft)]" />
              <p className="text-sm font-medium text-[var(--qg-text)]">
                {isKa ? 'გადმოიტანე ფაილები აქ ან აირჩიე თამაშის საქაღალდე' : 'Drop localization files here or browse a game folder'}
              </p>
              <p className="mt-1 text-[11px] text-[var(--qg-text-muted)]">
                .locres · .po/.pot · .manifest · .csv · .json · .xml · .ini · .srt/.vtt · .ttf/.otf · .qartuproj.json
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                <Button variant="primary" size="sm" leftIcon={<FolderOpen className="h-3.5 w-3.5" />} onClick={() => void handleDesktopBrowseFolder()}>
                  {isKa ? 'საქაღალდის არჩევა' : 'Select Folder'}
                </Button>
                <Button variant="secondary" size="sm" leftIcon={<Upload className="h-3.5 w-3.5" />} onClick={() => fileInputRef.current?.click()}>
                  {isKa ? 'ფაილების არჩევა' : 'Select Files'}
                </Button>
                {isDesktop && (
                  <>
                    <Button
                      variant="subtle"
                      size="sm"
                      leftIcon={<Gamepad2 className="h-3.5 w-3.5" />}
                      onClick={() => void handleLoadLauncherShortcuts('steam')}
                    >
                      {isKa ? 'Steam თამაშები' : 'Steam Games'}
                    </Button>
                    <Button
                      variant="subtle"
                      size="sm"
                      leftIcon={<Gamepad2 className="h-3.5 w-3.5" />}
                      onClick={() => void handleLoadLauncherShortcuts('epic')}
                    >
                      {isKa ? 'Epic თამაშები' : 'Epic Games'}
                    </Button>
                  </>
                )}
              </div>
            </div>

            {isDesktop && shortcutsPanelOpen && (
              <Panel className="bg-[var(--qg-canvas)] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-[var(--qg-text)]">
                    <Gamepad2 className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
                    <span>
                      {launcherFilter === 'steam'
                        ? isKa
                          ? 'აღმოჩენილი Steam თამაშები'
                          : 'Detected Steam Games'
                        : isKa
                          ? 'აღმოჩენილი Epic Games'
                          : 'Detected Epic Games'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="mr-1 inline-flex cursor-pointer items-center gap-1 text-[10.5px] text-[var(--qg-text-muted)]">
                      <input
                        type="checkbox"
                        checked={includeUncertainGames}
                        onChange={(e) => {
                          const nextVal = e.target.checked;
                          setIncludeUncertainGames(nextVal);
                          void handleLoadLauncherShortcuts(launcherFilter === 'epic' ? 'epic' : 'steam', nextVal);
                        }}
                        className="h-3 w-3 rounded accent-[var(--qg-accent)]"
                      />
                      <span>{isKa ? 'სავარაუდო UE' : 'Uncertain'}</span>
                    </label>
                    {(['all', 'steam', 'epic'] as const).map((plat) => (
                      <button
                        key={plat}
                        type="button"
                        onClick={() => setLauncherFilter(plat)}
                        className={`rounded px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                          launcherFilter === plat
                            ? 'bg-[var(--qg-accent)]/20 text-[var(--qg-accent-soft)]'
                            : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)]'
                        }`}
                      >
                        {plat === 'all' ? (isKa ? 'ყველა' : 'All') : plat === 'steam' ? 'Steam' : 'Epic'}
                      </button>
                    ))}
                  </div>
                </div>
                {shortcutsLoading ? (
                  <div className="flex items-center gap-2 py-4 text-xs text-[var(--qg-text-muted)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>{isKa ? 'დამოწმებული UE4/UE5 თამაშების ძებნა…' : 'Scanning verified UE4/UE5 installations…'}</span>
                  </div>
                ) : (() => {
                  const filtered = launcherShortcuts.filter((g) =>
                    launcherFilter === 'all' ? true : g.platform === launcherFilter,
                  );
                  if (filtered.length === 0 && shortcutsSearched) {
                    return (
                      <p className="py-2 text-xs text-[var(--qg-text-muted)]">
                        {isKa
                          ? 'ამ ლაუნჩერში დამოწმებული UE4/UE5 თამაშები ვერ მოიძებნა. გამოიყენეთ „საქაღალდის არჩევა“ ან ჩართეთ „სავარაუდო UE“.'
                          : 'No verified UE4/UE5 games detected for this launcher. Use Select Folder or toggle Uncertain.'}
                      </p>
                    );
                  }
                  return (
                    <div className="max-h-60 divide-y divide-[var(--qg-border)] overflow-y-auto rounded-lg border border-[var(--qg-border)]">
                      {filtered.map((game) => {
                        const artKey = getGameArtworkKey(game);
                        const art = artworkByKey[artKey];
                        const isSelected = gameDir === game.gameDir;
                        return (
                          <button
                            key={`${game.platform}:${game.gameDir}`}
                            type="button"
                            onClick={() => void handleSelectLauncherGame(game)}
                            className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors ${
                              isSelected ? 'bg-[var(--qg-accent)]/12' : 'hover:bg-[var(--qg-surface)]'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <CoverImage
                                src={art?.dataUrl || art?.imageUrl}
                                alt={game.name}
                                title={game.name}
                                source={art?.source}
                                loading={art?.status === 'loading'}
                                compact
                                className="h-12 w-9 shrink-0 rounded-md border border-[var(--qg-border)]"
                              />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate font-medium text-[var(--qg-text)]">{game.name}</span>
                                  <span className="rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-1.5 py-0.5 text-[9.5px] uppercase text-[var(--qg-text-muted)]">
                                    {game.platform}
                                  </span>
                                  {game.engine && game.engine !== 'Unknown' && (
                                    <span className="rounded border border-[var(--qg-accent)]/30 bg-[var(--qg-accent)]/10 px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--qg-accent-soft)]">
                                      {game.engine}
                                    </span>
                                  )}
                                  {game.compatibilityState === 'possible_unreal' && (
                                    <span className="rounded border border-[var(--qg-warning)]/30 bg-[var(--qg-warning)]/10 px-1.5 py-0.5 text-[9.5px] text-[var(--qg-warning)]">
                                      {isKa ? 'გადაამოწმე' : 'Verify'}
                                    </span>
                                  )}
                                </div>
                                <div className="truncate font-mono text-[10.5px] text-[var(--qg-text-muted)]">
                                  {game.gameDir}
                                </div>
                              </div>
                            </div>
                            <span className="shrink-0 text-[10.5px] font-medium text-[var(--qg-accent-soft)]">
                              {isSelected ? (isKa ? 'არჩეულია' : 'Selected') : (isKa ? 'არჩევა' : 'Select')}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}
              </Panel>
            )}

            {selectedFiles.length > 0 && (
              <InlineNotice tone="success">
                {isKa
                  ? `არჩეულია ${selectedFiles.length} ფაილი (${(selectedFiles.reduce((s, f) => s + f.size, 0) / 1024).toFixed(1)} KB).`
                  : `Selected ${selectedFiles.length} file(s) (${(selectedFiles.reduce((s, f) => s + f.size, 0) / 1024).toFixed(1)} KB).`}
              </InlineNotice>
            )}

            {scanError && <InlineNotice tone="error">{scanError}</InlineNotice>}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-[11px] text-[var(--qg-text-muted)]">
                  {isKa ? 'წყაროს მისამართი' : 'Game Folder / Source Path'}
                </label>
                <Input
                  value={gameDir}
                  onChange={(e) => setGameDir(e.target.value)}
                  placeholder={isDesktop ? 'C:\\Games\\MyGame' : isKa ? 'აირჩიე ფაილები ზემოთ' : 'Choose files above'}
                  readOnly={!isDesktop}
                  className="font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] text-[var(--qg-text-muted)]">
                  {isKa ? 'პროექტის სახელი' : 'Project Name'}
                </label>
                <Input
                  value={gameName}
                  onChange={(e) => setGameName(e.target.value)}
                  placeholder={isKa ? 'ავტომატურად შეივსება არჩევისას' : 'Auto-filled on selection'}
                />
              </div>
            </div>

            {/* Engine & AES Configuration */}
            <Panel className="bg-[var(--qg-canvas)] p-3.5 space-y-3">
              <button
                type="button"
                onClick={() => setShowEngineOptions((v) => !v)}
                className="flex w-full items-center justify-between text-xs font-medium text-[var(--qg-text)]"
              >
                <span className="flex items-center gap-2">
                  <HardDrive className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
                  <span>{isKa ? 'ძრავის და დაშიფვრის (AES) პარამეტრები' : 'Engine & Encryption (AES) Options'}</span>
                </span>
                <span className="font-mono text-[11px] text-[var(--qg-text-muted)]">
                  {engine} {engineVersion || 'Auto'} {showEngineOptions ? '▴' : '▾'}
                </span>
              </button>

              {showEngineOptions && (
                <div className="grid gap-3 border-t border-[var(--qg-border)] pt-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <label className="flex items-center gap-1 text-[11px] text-[var(--qg-text-muted)]">
                      <span>{isKa ? 'ძრავი' : 'Engine'}</span>
                      <InfoPopover
                        lang={lang}
                        titleKa="თამაშის ძრავის ამოცნობა"
                        titleEn="Game Engine Detection"
                        whatKa="Auto-detect განსაზღვრავს Unreal Engine 4/5-ს ფაილების სტრუქტურით."
                        whatEn="Auto-detect identifies Unreal Engine 4 or 5 from binaries and container layouts."
                        whyKa="სწორი ძრავი ირჩევს შესაბამის .pak/.utoc ამომღებს და პაჩის საქაღალდეს."
                        whyEn="Choosing the right engine selects the proper archive reader and mod folder structure."
                      />
                    </label>
                    <Select
                      value={engine}
                      onChange={(e) => setEngine(e.target.value as GameEngineType)}
                      className="w-full"
                    >
                      <option value="Unknown">Auto-detect</option>
                      <option value="UE5">Unreal Engine 5 (Pak + IoStore)</option>
                      <option value="UE4">Unreal Engine 4 (Pak)</option>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-[var(--qg-text-muted)]">{isKa ? 'ვერსია' : 'Version'}</label>
                    <Input
                      value={engineVersion}
                      onChange={(e) => setEngineVersion(e.target.value)}
                      placeholder="Auto"
                      className="font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="flex items-center gap-1 text-[11px] text-[var(--qg-text-muted)]">
                      <span>AES-256 (Hex)</span>
                      <InfoPopover
                        lang={lang}
                        titleKa="AES დაშიფვრის გასაღები"
                        titleEn="AES-256 Archive Key"
                        whatKa="64-სიმბოლოიანი Hex გასაღები დაშიფრული .pak/.utoc არქივების გასახსნელად."
                        whatEn="Optional 64-character hex key required only for encrypted Unreal archives."
                        whyKa="თუ თამაში დაშიფრული არ არის, დატოვეთ ცარიელი. გასაღები ჟურნალებში არასოდეს ინახება."
                        whyEn="Leave blank for unencrypted games. Keys are never written to logs or exports."
                      />
                    </label>
                    <Input
                      type="password"
                      value={aesKeyInput}
                      onChange={(e) => setAesKeyInput(e.target.value)}
                      placeholder="Optional 64 hex chars"
                      className="font-mono"
                    />
                  </div>
                </div>
              )}
            </Panel>

            {isDesktop && importMode === 'folder' && gameDir.trim().length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/10 p-4">
                <div className="space-y-0.5 text-xs">
                  <div className="font-semibold text-[var(--qg-text)]">
                    {isKa ? 'ერთი კლიკით ავტომატური ანალიზი და ამოღება' : 'One-Click Automatic Game Analysis'}
                  </div>
                  <div className="text-[var(--qg-text-secondary)]">
                    {isKa
                      ? 'ავტომატურად აღმოაჩენს ძრავს, .pak/.utoc არქივებს და ამოიღებს ტექსტებს, ფონტებსა და აუდიოს.'
                      : 'Detects engine, inspects .pak/.utoc archives selectively, and extracts text, fonts, and audio.'}
                  </div>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Play className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setStep(2);
                    void handleStartScan();
                  }}
                >
                  {isKa ? 'სკანირების დაწყება' : 'Scan & Extract'}
                </Button>
              </div>
            )}
          </div>
        )}

        {/* STEP 2: Scan */}
        {step === 2 && (
          <Panel className="bg-[var(--qg-canvas)] p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 flex-1 items-center gap-3.5">
                <CoverImage
                  src={activeCoverUrl}
                  alt={gameName || 'Selected game'}
                  title={gameName || 'Game Project'}
                  source={activeCoverSource}
                  loading={activeCoverLoading}
                  compact
                  className="h-20 w-14 shrink-0 rounded-lg border border-[var(--qg-border)]"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  {gameName && (
                    <div className="truncate text-[11px] font-medium text-[var(--qg-accent-soft)]">
                      {gameName}
                    </div>
                  )}
                  <h3 className="text-sm font-semibold text-[var(--qg-text)]">
                    {scanning
                      ? isKa
                        ? 'მიმდინარეობს სკანირება და ამოღება…'
                        : 'Scanning & Extracting Localization Resources…'
                      : scanDone
                        ? isKa
                          ? 'სკანირება წარმატებით დასრულდა'
                          : 'Scan & Extraction Complete'
                        : isKa
                          ? 'მზადაა სკანირებისთვის'
                          : 'Ready to Scan'}
                  </h3>
                  <p className="truncate font-mono text-[11px] text-[var(--qg-text-muted)]">
                    {currentFile || (isKa ? 'დააჭირე დაწყებას ფაილების გასაანალიზებლად.' : 'Start scan to inspect files.')}
                  </p>
                </div>
              </div>
              {!scanning && (
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Play className="h-3.5 w-3.5" />}
                  onClick={() => void handleStartScan()}
                >
                  {scanDone ? (isKa ? 'თავიდან გაშვება' : 'Rescan') : isKa ? 'სკანირება' : 'Start Scan'}
                </Button>
              )}
            </div>

            <ProgressBar
              value={
                scanDone
                  ? 100
                  : totalToInspect > 0
                    ? Math.round((filesInspected / totalToInspect) * 100)
                    : scanning
                      ? 45
                      : 0
              }
              tone={scanError ? 'error' : scanDone ? 'success' : 'accent'}
            />

            {scanError && <InlineNotice tone="error">{scanError}</InlineNotice>}

            <div className="grid grid-cols-2 gap-4 border-t border-[var(--qg-border)] pt-4 sm:grid-cols-4">
              <div>
                <div className="text-[11px] text-[var(--qg-text-muted)]">{isKa ? 'ფაილები' : 'Files Inspected'}</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--qg-text)]">
                  {filesInspected}
                  {totalToInspect > 0 ? <span className="text-xs text-[var(--qg-text-muted)]"> / {totalToInspect}</span> : null}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--qg-text-muted)]">{isKa ? 'სტრიქონები' : 'Strings Extracted'}</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--qg-accent-soft)]">
                  {extractedEntries.length.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--qg-text-muted)]">{isKa ? 'ფონტები / აუდიო' : 'Fonts / Audio'}</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--qg-text)]">
                  {extractedFonts.length} / {audioCount}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--qg-text-muted)]">{isKa ? 'დრო' : 'Elapsed'}</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--qg-text)]">{elapsedSec}s</div>
              </div>
            </div>

            {extractedWarnings.length > 0 && (
              <InlineNotice
                tone="warning"
                title={isKa ? `გაფრთხილებები (${extractedWarnings.length})` : `Warnings (${extractedWarnings.length})`}
                action={
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => void handleCopyWarnings()}
                      leftIcon={copiedWarnings ? <Check className="h-3 w-3 text-[var(--qg-success)]" /> : <Copy className="h-3 w-3" />}
                    >
                      {copiedWarnings ? (isKa ? 'დაკოპირდა!' : 'Copied!') : (isKa ? 'კოპირება' : 'Copy All')}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={handleDownloadWarnings}
                      leftIcon={<Download className="h-3 w-3" />}
                    >
                      {isKa ? 'შენახვა (.txt)' : 'Save .txt'}
                    </Button>
                  </div>
                }
              >
                <div className="max-h-56 overflow-y-auto pr-1 space-y-1.5 font-mono text-[11px] leading-relaxed select-text">
                  {extractedWarnings.map((w, i) => (
                    <div
                      key={i}
                      className="rounded bg-[var(--qg-surface-elevated)]/40 p-2 border border-[var(--qg-border)]/50 break-words whitespace-pre-wrap select-text text-[var(--qg-text)]"
                    >
                      {w}
                    </div>
                  ))}
                </div>
              </InlineNotice>
            )}
          </Panel>
        )}

        {/* STEP 3: Languages */}
        {step === 3 && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Panel className="bg-[var(--qg-canvas)] p-4 space-y-2">
                <label className="flex items-center gap-1.5 text-xs font-medium text-[var(--qg-text-secondary)]">
                  <span>{isKa ? 'აღმოჩენილი წყარო ენა' : 'Detected Source Language'}</span>
                  <InfoPopover
                    lang={lang}
                    titleKa="წყარო ენა"
                    titleEn="Source Language"
                    whatKa="თამაშის ორიგინალი ტექსტების ენა (ავტომატურად იკითხება .locres, .locmeta და .ini ფაილებიდან)."
                    whatEn="The original language of game strings, detected from .locres, .locmeta, .ini, and script cues."
                    whyKa="ზუსტი კულტურის კოდი ეხმარება AI თარგმანს და პაჩის ჩანაცვლებას."
                    whyEn="Accurate culture codes improve translation prompts and patch targeting."
                  />
                </label>
                <Select
                  value={sourceLang}
                  onChange={(e) => setSourceLang(e.target.value)}
                  className="w-full"
                >
                  {autoSummary?.detectedCultures && autoSummary.detectedCultures.length > 0 && (
                    <optgroup label={isKa ? 'აღმოჩენილი თამაშში' : 'Detected in Game'}>
                      {autoSummary.detectedCultures.map((code) => (
                        <option key={`det-${code}`} value={code}>
                          {formatLanguageLabel(code, lang)} ★
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label={isKa ? 'ყველა ენა' : 'All Languages'}>
                    {LANGUAGE_CATALOG.filter(
                      (item) => !(autoSummary?.detectedCultures ?? []).includes(item.code),
                    ).map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.nativeName} ({item.code}) — {isKa ? item.georgianName : item.englishName}
                      </option>
                    ))}
                  </optgroup>
                </Select>
                {autoSummary?.detectedCultures && autoSummary.detectedCultures.length > 0 && (
                  <p className="font-mono text-[11px] text-[var(--qg-text-muted)]">
                    {isKa ? 'არქივში ნაპოვნი კულტურები:' : 'Detected in archives:'}{' '}
                    {autoSummary.detectedCultures.join(', ')}
                  </p>
                )}
              </Panel>

              <Panel className="border-[var(--qg-accent)]/40 bg-[var(--qg-canvas)] p-4 space-y-2">
                <label className="flex items-center gap-1.5 text-xs font-medium text-[var(--qg-accent-soft)]">
                  <span>{isKa ? 'სამიზნე თარგმანის ენა' : 'Target Localization Culture'}</span>
                  <InfoPopover
                    lang={lang}
                    titleKa="სამიზნე ენა"
                    titleEn="Target Language"
                    whatKa="ენა, რომელზეც თარგმნით თამაშს (ნაგულისხმევად ქართული · ka)."
                    whatEn="The target culture for your localization (defaults to Georgian · ka, overridable)."
                    whyKa="განსაზღვრავს ფონტების თავსებადობის შემოწმებას და Google Fonts-ის რეკომენდაციებს."
                    whyEn="Drives script validation and Google Fonts compatibility recommendations."
                  />
                </label>
                <Select
                  value={targetLang}
                  onChange={(e) => setTargetLang(e.target.value)}
                  className="w-full border-[var(--qg-accent)]/45"
                >
                  {LANGUAGE_CATALOG.map((item) => (
                    <option key={`tgt-${item.code}`} value={item.code}>
                      {item.nativeName} ({item.code}) — {isKa ? item.georgianName : item.englishName}
                    </option>
                  ))}
                </Select>
                <p className="text-[11px] text-[var(--qg-text-muted)]">
                  {isKa
                    ? 'ბილდის ეტაპზე შეგიძლიათ აირჩიოთ წყარო კულტურის ჩანაცვლება ან კულტურის დამატება.'
                    : 'At build time you can override the game’s active cultures (recommended) or stage a dedicated culture.'}
                </p>
              </Panel>
            </div>

            {autoSummary?.detectedCultures && autoSummary.detectedCultures.length === 0 && (
              <InlineNotice tone="warning">
                {isKa
                  ? 'პირდაპირი კულტურის საქაღალდე ვერ ამოიცნო ავტომატურად — დარწმუნდით რომ წყარო ენა სწორია.'
                  : 'No explicit Unreal culture directory detected automatically — verify the source language above.'}
              </InlineNotice>
            )}
          </div>
        )}

        {/* STEP 4: Resources Categorized Breakdown */}
        {step === 4 && (
          <div className="space-y-4">
            {isDesktop && assets.some((a) => a.category === 'archive' && a.archiveStatus === 'repak_not_installed') && (
              <InlineNotice
                tone="warning"
                action={
                  <div className="flex items-center gap-2">
                    {assets.some((a) => a.resourceType === 'PAK_ARCHIVE' && a.archiveStatus === 'repak_not_installed') && (
                      <Button
                        size="xs"
                        variant="primary"
                        disabled={installingTool !== null}
                        leftIcon={installingTool === 'repak' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                        onClick={() => void handleInstallArchiveTool('repak')}
                      >
                        {isKa ? 'RePak-ის დაყენება' : 'Install RePak'}
                      </Button>
                    )}
                    {assets.some((a) => a.resourceType === 'IOSTORE_CONTAINER' && a.archiveStatus === 'repak_not_installed') && (
                      <Button
                        size="xs"
                        variant="secondary"
                        disabled={installingTool !== null}
                        leftIcon={installingTool === 'retoc' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                        onClick={() => void handleInstallArchiveTool('retoc')}
                      >
                        {isKa ? 'Retoc-ის დაყენება' : 'Install Retoc'}
                      </Button>
                    )}
                  </div>
                }
              >
                {isKa
                  ? 'აღმოჩენილია .pak/.utoc არქივები, თუმცა RePak/Retoc ჯერ არ აყენია.'
                  : 'Unreal archives detected, but RePak/Retoc CLI tool is not installed yet.'}
              </InlineNotice>
            )}

            {scanError && <InlineNotice tone="error">{scanError}</InlineNotice>}

            {autoSummary?.extractionOutcome && (
              <InlineNotice
                tone={autoSummary.extractionOutcome === 'game_text_extracted' ? 'info' : 'warning'}
                title={
                  autoSummary.extractionOutcome === 'game_text_extracted'
                    ? isKa
                      ? 'თამაშის ლოკალიზაცია წარმატებით ამოიღო'
                      : 'Game localization extracted successfully'
                    : autoSummary.extractionOutcome === 'engine_only_no_game_text'
                      ? isKa
                        ? 'ნაპოვნია მხოლოდ Engine / plugin რესურსები — გამორიცხულია თარგმნიდან'
                        : 'Engine / plugin resources discovered — excluded from translation'
                      : isKa
                        ? 'ლოკალიზაციის რესურსები ვერ მოიძებნა'
                        : 'No localization resources found'
                }
              >
                <div className="text-xs">{autoSummary.nextRecommendedAction}</div>
                {autoSummary.ownershipBreakdown && (
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-[var(--qg-text-secondary)]">
                    <span>{isKa ? 'თამაშის' : 'Game'}: {autoSummary.ownershipBreakdown.gameAccepted.toLocaleString()}</span>
                    <span>Engine excl.: {(autoSummary.ownershipBreakdown.engineExcluded + autoSummary.ownershipBreakdown.enginePluginExcluded).toLocaleString()}</span>
                    <span>FText: {(autoSummary.counts.ftextEntries ?? 0).toLocaleString()}</span>
                    {autoSummary.adaptiveEscalationTriggered && (
                      <span>{isKa ? 'ადაპტური UAsset სკანირება ჩაირთო' : 'Adaptive UAsset scan active'}</span>
                    )}
                  </div>
                )}
                {autoSummary.blueprintDiagnostics && (
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] text-[var(--qg-text-secondary)]">
                    <span>BP: {autoSummary.blueprintDiagnostics.blueprintPackagesDiscovered.toLocaleString()}</span>
                    <span>.uasset/.uexp: {autoSummary.blueprintDiagnostics.uassetFilesFound.toLocaleString()}/{autoSummary.blueprintDiagnostics.uexpFilesFound.toLocaleString()}</span>
                    <span>{isKa ? 'ექსპორტები' : 'Exports'}: {autoSummary.blueprintDiagnostics.exportsInspected.toLocaleString()}</span>
                    {autoSummary.blueprintDiagnostics.kismetTextConstantsFound > 0 && (
                      <span>EX_TextConst: {autoSummary.blueprintDiagnostics.kismetTextConstantsFound.toLocaleString()}</span>
                    )}
                    {autoSummary.blueprintDiagnostics.failedPackages.length > 0 && (
                      <span className="text-[var(--qg-error)]">
                        {isKa ? 'ვერ გაიხსნა' : 'Failed'}: {autoSummary.blueprintDiagnostics.failedPackages.length.toLocaleString()}
                      </span>
                    )}
                  </div>
                )}
                {autoSummary.adaptivePlan && (
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] text-[var(--qg-text-secondary)]">
                    <span>Root: {autoSummary.adaptivePlan.detectedProjectRoot}</span>
                    <span>Strategy: {autoSummary.adaptivePlan.primaryStrategy}</span>
                    <span>
                      Records/Unique: {autoSummary.adaptivePlan.recordCount.toLocaleString()}/
                      {autoSummary.adaptivePlan.uniqueTextCount.toLocaleString()}
                    </span>
                    {autoSummary.adaptivePlan.locmetaAssociations.length > 0 && (
                      <span>
                        LocMeta: {autoSummary.adaptivePlan.locmetaAssociations.map((m) => `${m.targetName}(v${m.version}:${m.nativeCulture})`).join(', ')}
                      </span>
                    )}
                  </div>
                )}
                {(autoSummary.scanMode || autoSummary.stageTimingsMs) && (
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] text-[var(--qg-text-muted)]">
                    {autoSummary.scanMode && <span>Mode: {autoSummary.scanMode}</span>}
                    {autoSummary.detectedMods && autoSummary.detectedMods.length > 0 && (
                      <span className="text-[var(--qg-warning)]">
                        Mod isolated: {autoSummary.detectedMods.map((m) => m.path).join(', ')}
                      </span>
                    )}
                    {autoSummary.stageTimingsMs && (
                      <span>Total: {(autoSummary.stageTimingsMs.total / 1000).toFixed(2)}s</span>
                    )}
                    {autoSummary.avoidanceMetrics && autoSummary.avoidanceMetrics.pass2SkippedPass1Uassets > 0 && (
                      <span>Pass1 skipped in Pass2: {autoSummary.avoidanceMetrics.pass2SkippedPass1Uassets}</span>
                    )}
                  </div>
                )}
              </InlineNotice>
            )}

            {/* Grouped Resource Category Summary */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: isKa ? 'ტექსტი / ლოკალიზაცია' : 'Text / Locres', count: finalEntries.length, sub: `${textAssetsList.length} files` },
                { label: isKa ? 'ფონტები' : 'Fonts', count: finalFonts.length, sub: `${fontAssetsList.length} files` },
                { label: isKa ? 'აუდიო / სუბტ.' : 'Audio / Subs', count: audioCount + extractedSubtitles.length, sub: `${audioAssetsList.length} audio` },
                { label: isKa ? 'სხვა / მხარდაუჭ.' : 'Archives / Other', count: otherAssetsList.length, sub: `${unsupportedCount} unsupported` },
              ].map((card) => (
                <Panel key={card.label} className="bg-[var(--qg-canvas)] p-3.5">
                  <div className="text-[11px] text-[var(--qg-text-muted)]">{card.label}</div>
                  <div className="mt-1 font-mono text-xl font-bold tabular-nums text-[var(--qg-text)]">
                    {card.count.toLocaleString()}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-[var(--qg-text-secondary)]">{card.sub}</div>
                </Panel>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs text-[var(--qg-text-secondary)] tabular-nums">
                <span>
                  {isKa
                    ? `არჩეული რესურსები: ${selectedAssets.length} / ${assets.length}`
                    : `Selected resources: ${selectedAssets.length} / ${assets.length}`}
                  {autoSummary ? ` · CUE4Parse: ${autoSummary.ueHelperUsed ? 'Active' : 'Standby'}` : ''}
                </span>
                <InfoPopover
                  lang={lang}
                  titleKa="არქივის ფორმატები (.pak / .utoc)"
                  titleEn="Archive Formats (.pak / .utoc)"
                  whatKa="UE4 იყენებს .pak ფაილებს, ხოლო UE5 — .utoc/.ucas (IoStore) კონტეინერებს."
                  whatEn="UE4 uses .pak archives while UE5 primarily uses IoStore (.utoc/.ucas) containers."
                  whyKa="არქივები იკითხება შერჩევითად, რათა სკანირება დარჩეს სწრაფი და უსაფრთხო."
                  whyEn="Archives are inspected selectively without unpacking huge unrelated game assets."
                />
              </div>
              <Button size="xs" variant="secondary" onClick={() => setShowAdvancedAssets((v) => !v)}>
                {showAdvancedAssets
                  ? isKa
                    ? 'ფაილების სიის დამალვა'
                    : 'Hide Individual File Selection'
                  : isKa
                    ? `ფაილების დეტალური არჩევა (${assets.length})`
                    : `Inspect Individual Files (${assets.length})`}
              </Button>
            </div>

            {showAdvancedAssets && (assets.length === 0 ? (
              <Panel className="p-8 text-center text-xs text-[var(--qg-text-muted)]">
                {isKa ? 'მხარდაჭერილი ფაილები ვერ მოიძებნა.' : 'No supported assets discovered in selection.'}
              </Panel>
            ) : (
              (['text', 'font', 'audio', 'subtitle', 'archive', 'other'] as AssetCategory[]).map((cat) => {
                const list = assets.filter((a) => a.category === cat);
                if (list.length === 0) return null;
                return (
                  <Panel key={cat} className="overflow-hidden bg-[var(--qg-canvas)]">
                    <div className="flex items-center justify-between border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-4 py-2 text-xs">
                      <span className="font-semibold text-[var(--qg-text)] capitalize">{cat}</span>
                      <span className="font-mono tabular-nums text-[var(--qg-text-muted)]">
                        {list.filter((a) => a.selected).length} / {list.length}
                      </span>
                    </div>
                    <div className="max-h-60 divide-y divide-[var(--qg-border)] overflow-y-auto">
                      {list.map((asset) => {
                        const isArchive = asset.category === 'archive';
                        const statusMeta = asset.archiveStatus ? ARCHIVE_STATUS_LABELS[asset.archiveStatus] : null;
                        const canOpenInExplorer = isArchive && isDesktop && Boolean(gameDir) && Boolean(onOpenArchive);
                        return (
                          <div
                            key={asset.id}
                            className="flex flex-wrap items-center gap-3 px-4 py-2 text-xs hover:bg-[var(--qg-surface)]"
                          >
                            <input
                              type="checkbox"
                              checked={asset.selected}
                              disabled={!asset.supported && !isArchive}
                              onChange={() => toggleAsset(asset.id)}
                              className="h-3.5 w-3.5 shrink-0 accent-[var(--qg-accent)]"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="truncate font-mono text-[var(--qg-text)]">{asset.relativePath}</span>
                                {statusMeta && (
                                  <span className={`rounded border px-1.5 py-0.5 text-[10px] ${statusMeta.cls}`}>
                                    {isKa ? statusMeta.ka : statusMeta.en}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--qg-text-muted)]">
                                <span>{asset.format}</span>
                                <span>·</span>
                                <span className="tabular-nums">{formatFileSize(asset.sizeBytes)}</span>
                                {(asset.entryCount ?? asset.itemCount) !== undefined && (
                                  <>
                                    <span>·</span>
                                    <span className="font-mono text-[var(--qg-accent-soft)] tabular-nums">
                                      {(asset.entryCount ?? asset.itemCount)?.toLocaleString()} items
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                            {isArchive && isDesktop && gameDir && (
                              <div className="flex shrink-0 items-center gap-1.5">
                                <Button
                                  size="xs"
                                  variant="secondary"
                                  disabled={inspectingAssetId === asset.id}
                                  onClick={() => void handleInspectSingleArchive(asset)}
                                >
                                  {inspectingAssetId === asset.id ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : isKa ? (
                                    'შემოწმება'
                                  ) : (
                                    'Inspect'
                                  )}
                                </Button>
                                {canOpenInExplorer && (
                                  <Button
                                    size="xs"
                                    variant="subtle"
                                    onClick={() => {
                                      onOpenArchive?.(joinFsPath(gameDir, asset.relativePath));
                                      onClose();
                                    }}
                                  >
                                    {isKa ? 'გახსნა' : 'Open'}
                                  </Button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </Panel>
                );
              })
            ))}
          </div>
        )}

        {/* STEP 5: Confirm */}
        {step === 5 && (
          <div className="flex flex-col gap-5 sm:flex-row">
            <CoverImage
              src={activeCoverUrl}
              alt={gameName}
              title={gameName || 'Game Project'}
              source={activeCoverSource}
              showBadge={Boolean(activeCoverUrl)}
              loading={activeCoverLoading}
              onRetry={() => {
                if (gameName.trim()) {
                  void requestArtworkPreview(
                    {
                      name: gameName,
                      gameDir,
                      platform: selectedPlatform,
                      steamAppId,
                      epicAppName,
                      epicCatalogItemId,
                    },
                    true,
                  );
                }
              }}
              className="h-52 w-40 shrink-0 rounded-xl border border-[var(--qg-border)]"
            />
            <div className="flex-1 space-y-4">
              <div>
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--qg-success)]">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{isKa ? 'მზადაა იმპორტისთვის' : 'Ready to Create Workspace'}</span>
                </div>
                <h3 className="mt-1 text-xl font-semibold text-[var(--qg-text)]">{gameName || 'Untitled Project'}</h3>
                <p className="mt-0.5 break-all font-mono text-xs text-[var(--qg-text-muted)]">{gameDir}</p>
              </div>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-[var(--qg-border)] pt-4 text-xs">
                <div>
                  <dt className="text-[var(--qg-text-muted)]">{isKa ? 'ძრავი' : 'Engine'}</dt>
                  <dd className="font-mono text-[var(--qg-text)]">{engine} {engineVersion}</dd>
                </div>
                <div>
                  <dt className="text-[var(--qg-text-muted)]">{isKa ? 'ენები' : 'Languages'}</dt>
                  <dd className="font-mono text-[var(--qg-text)]">{sourceLang.toUpperCase()} → {targetLang.toUpperCase()}</dd>
                </div>
                <div>
                  <dt className="text-[var(--qg-text-muted)]">{isKa ? 'სტრიქონები' : 'Strings'}</dt>
                  <dd className="font-mono tabular-nums text-[var(--qg-accent-soft)]">{finalEntries.length.toLocaleString()}</dd>
                </div>
                <div>
                  <dt className="text-[var(--qg-text-muted)]">{isKa ? 'ფონტები / აუდიო' : 'Fonts / Audio'}</dt>
                  <dd className="font-mono tabular-nums text-[var(--qg-text)]">{finalFonts.length} / {audioCount}</dd>
                </div>
                <div>
                  <dt className="text-[var(--qg-text-muted)]">{isKa ? 'Anti-cheat' : 'Anti-cheat'}</dt>
                  <dd className={antiCheatDetected ? 'text-[var(--qg-warning)]' : 'text-[var(--qg-text)]'}>
                    {antiCheatDetected ? antiCheatName : (isKa ? 'არ აღმოჩენილა' : 'None detected')}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--qg-text-muted)]">{isKa ? 'ზომა' : 'Size'}</dt>
                  <dd className="font-mono tabular-nums text-[var(--qg-text)]">{formatFileSize(totalBytes)}</dd>
                </div>
              </dl>
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
}
