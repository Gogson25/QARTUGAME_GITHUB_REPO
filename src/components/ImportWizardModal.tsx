import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  FileText,
  FolderOpen,
  HardDrive,
  Loader2,
  Play,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import type {
  ArchiveInspectionStatus,
  AssetCategory,
  AudioAsset,
  AutoExtractionSummary,
  DiscoveredAsset,
  ExtractionReport,
  GameEngineType,
  GameFontAsset,
  GameProject,
  GlossaryTerm,
  InterfaceLang,
  SubtitleCue,
  TranslationEntry,
} from '../shared/types';
import { analyzeAndExtractFileList } from '../shared/browserExtractor';
import { CoverImage } from './CoverImage';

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

const ARCHIVE_STATUS_LABELS: Record<ArchiveInspectionStatus, { ka: string; en: string; cls: string }> = {
  ready_to_inspect: { ka: 'მზადაა შესამოწმებლად', en: 'Ready to inspect', cls: 'text-sky-300 bg-sky-500/15 border-sky-500/30' },
  inspecting: { ka: 'მოწმდება…', en: 'Inspecting…', cls: 'text-sky-300 bg-sky-500/15 border-sky-500/30' },
  index_readable: { ka: 'ინდექსი წაკითხვადია', en: 'Index readable', cls: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30' },
  encryption_key_required: { ka: 'საჭიროა AES გასაღები', en: 'AES key required', cls: 'text-amber-300 bg-amber-500/15 border-amber-500/30' },
  unsupported_version: { ka: 'მხარდაუჭერელი ვერსია', en: 'Unsupported version', cls: 'text-red-300 bg-red-500/15 border-red-500/30' },
  missing_compression_dependency: { ka: 'საჭიროა Oodle DLL', en: 'Missing Oodle DLL', cls: 'text-amber-300 bg-amber-500/15 border-amber-500/30' },
  repak_not_installed: { ka: 'RePak/Retoc არ აყენია', en: 'CLI tool missing', cls: 'text-amber-300 bg-amber-500/15 border-amber-500/30' },
  corrupted_archive: { ka: 'დაზიანებული არქივი', en: 'Corrupted archive', cls: 'text-red-300 bg-red-500/15 border-red-500/30' },
  inspection_failed: { ka: 'შემოწმება ვერ მოხერხდა', en: 'Inspection failed', cls: 'text-red-300 bg-red-500/15 border-red-500/30' },
};

const STEPS = [
  { num: 1, ka: 'თამაშის / ფაილის არჩევა', en: 'Select Source' },
  { num: 2, ka: 'ძრავი', en: 'Engine' },
  { num: 3, ka: 'სკანირება და ამოღება', en: 'Scan & Extract' },
  { num: 4, ka: 'ენები', en: 'Languages' },
  { num: 5, ka: 'რესურსები', en: 'Assets' },
  { num: 6, ka: 'დადასტურება', en: 'Confirm' },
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
  const [sourceLang, setSourceLang] = useState('en');
  const [targetLang, setTargetLang] = useState('ka');
  const [aesKeyInput, setAesKeyInput] = useState('');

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
  const [autoSummary, setAutoSummary] = useState<AutoExtractionSummary | null>(null);
  const [steamAppId, setSteamAppId] = useState<string | undefined>(undefined);
  const [showAdvancedAssets, setShowAdvancedAssets] = useState(false);
  const [report, setReport] = useState<ExtractionReport | null>(null);
  const [totalBytes, setTotalBytes] = useState(0);

  const folderInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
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
      setAesKeyInput('');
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
    }
  }, [open]);

  if (!open) return null;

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
      setGameDir(selected);
      const inspected = await window.qartuAPI.inspectGameFolder(selected);
      if (inspected.name) setGameName(inspected.name);
      if (inspected.executable) setExecutable(inspected.executable);
      if (inspected.engine) setEngine(inspected.engine);
      if (inspected.engineVersion) setEngineVersion(inspected.engineVersion);
      if (inspected.archiveFormats) setArchiveFormats(inspected.archiveFormats);
      if (inspected.antiCheatDetected) {
        setAntiCheatDetected(true);
        setAntiCheatName(inspected.antiCheatName);
      } else {
        setAntiCheatDetected(false);
        setAntiCheatName(undefined);
      }
      setScanDone(false);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Folder inspection failed');
    }
  };

  const handleStartScan = async () => {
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
          setAssets(autoRes.assets);
          setExtractedEntries(autoRes.entries);
          setExtractedFonts(autoRes.fonts);
          setExtractedAudio(autoRes.audioAssets);
          setExtractedSubtitles(autoRes.subtitles);
          setExtractedWarnings(autoRes.summary.warnings);
          setAutoSummary(autoRes.summary);
          if (autoRes.projectPatch.engine) setEngine(autoRes.projectPatch.engine);
          if (autoRes.projectPatch.engineVersion) setEngineVersion(autoRes.projectPatch.engineVersion);
          if (autoRes.projectPatch.steamAppId) setSteamAppId(autoRes.projectPatch.steamAppId);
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
        setCurrentFile(cur);
        setFilesInspected(inspected);
        setTotalToInspect(total);
        setElapsedSec(Math.round((Date.now() - startMs) / 1000));
      });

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
      setScanError(err instanceof Error ? err.message : 'Scan failed');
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

  const textCount = Math.max(
    selectedAssets.filter((a) => a.category === 'text' || a.category === 'subtitle').length,
    autoSummary?.extractedLocalizationFiles ?? 0,
  );
  const fontCount = finalFonts.length;
  const audioCount = Math.max(
    extractedAudio.length,
    selectedAssets.filter((a) => a.category === 'audio').length,
  );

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
      platform: steamAppId ? 'steam' : importMode === 'files' ? 'file' : 'manual',
      steamAppId,
      installSizeBytes: totalBytes,
      sourceLanguage: sourceLang,
      targetLanguage: targetLang,
      availableLanguages: [sourceLang],
      archiveFormats,
      encryptionDetected: assets.some((a) => a.encrypted),
      aesKeyConfigured: aesKeyInput.trim().length === 64,
      aesKeyHint: aesKeyInput.trim().length === 64 ? `${aesKeyInput.slice(0, 4)}…${aesKeyInput.slice(-4)}` : undefined,
      antiCheatDetected,
      antiCheatName,
      status: finalEntries.length > 0 ? 'extracted' : 'imported',
      patchInstallPath: isDesktop && importMode === 'folder' && gameDir
        ? `${gameDir}/Content/Localization/Game/${targetLang}`
        : '',
      patchPathVerified: false,
      aiProfile: 'natural_ka',
      aiInstructions: 'თარგმნე ბუნებრივ ქართულ ენაზე, შეინარჩუნე პერსონაჟების ხასიათი და ყველა ტექნიკური ცვლადი.',
      lastModified: now,
      createdAt: now,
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] shadow-2xl">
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

        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--qg-border)] px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-white">
              {isKa ? 'თამაშის / ფაილების იმპორტი' : 'Import Game or Localization Files'}
            </h2>
            <p className="text-xs text-slate-400">
              {isKa
                ? `ნაბიჯი ${step} / 6 — რეალური ფაილების ანალიზი; ორიგინალი ფაილები უცვლელი რჩება`
                : `Step ${step} of 6 — Real file parsing; original files remain untouched`}
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-[var(--qg-elevated)] hover:text-white"
            aria-label="Close wizard"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Stepper */}
        <div className="grid grid-cols-6 border-b border-[var(--qg-border)] bg-[var(--qg-canvas)] px-6 py-3">
          {STEPS.map((s) => {
            const active = s.num === step;
            const done = s.num < step;
            return (
              <button
                key={s.num}
                disabled={s.num > step && !scanDone && s.num > 3}
                onClick={() => s.num <= step && setStep(s.num)}
                className={`flex items-center gap-2 text-left text-xs transition-colors ${
                  active ? 'text-[var(--qg-accent)] font-semibold' : done ? 'text-emerald-400' : 'text-slate-500'
                }`}
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] tabular-nums ${
                    active
                      ? 'bg-[var(--qg-accent)]/20 text-[var(--qg-accent)]'
                      : done
                        ? 'bg-emerald-500/20 text-emerald-400'
                        : 'bg-[var(--qg-surface)] text-slate-500'
                  }`}
                >
                  {done ? '✓' : s.num}
                </span>
                <span className="hidden truncate sm:inline">{isKa ? s.ka : s.en}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {step === 1 && (
            <div className="space-y-5">
              {!isDesktop && (
                <div className="flex items-start gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3.5 text-xs text-slate-300">
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--qg-accent)]" />
                  <span>
                    {isKa
                      ? 'აირჩიე რეალური საქაღალდე ან ცალკეული ფაილები (.locres, .po, .manifest, .csv, .json, .xml, .ini, .srt, .vtt, .ttf, .otf, .qartuproj.json). ბრაუზერი აანალიზებს ფაილების რეალურ ბაიტებს ლოკალურად.'
                      : 'Choose a real folder or individual files (.locres, .po, .manifest, .csv, .json, .xml, .ini, .srt, .vtt, .ttf, .otf, .qartuproj.json). Bytes are parsed locally in your browser.'}
                  </span>
                </div>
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
                className={`flex flex-col items-center justify-center rounded-xl border border-dashed p-10 text-center transition-colors ${
                  dragOver ? 'border-[var(--qg-accent)] bg-[var(--qg-accent)]/10' : 'border-[var(--qg-border)] bg-[var(--qg-canvas)]/60'
                }`}
              >
                <FolderOpen className="mb-3 h-10 w-10 text-[var(--qg-accent)]" />
                <p className="text-sm font-medium text-white">
                  {isKa ? 'გადმოიტანე ფაილები აქ ან აირჩიე საქაღალდე' : 'Drop localization files here or browse a folder'}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  .locres · .po/.pot · .manifest · .csv · .json · .xml · .ini · .srt/.vtt · .ttf/.otf · .qartuproj.json
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                  <button
                    onClick={() => void handleDesktopBrowseFolder()}
                    className="flex items-center gap-2 rounded-lg bg-[var(--qg-accent)] px-4 py-2 text-xs font-semibold text-[var(--qg-accent-contrast)] transition-colors hover:bg-[var(--qg-accent-hover)]"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>{isKa ? 'საქაღალდის არჩევა' : 'Select Folder'}</span>
                  </button>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-2 rounded-lg border border-[var(--qg-border)] px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-[var(--qg-surface)]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{isKa ? 'ფაილების არჩევა' : 'Select Files'}</span>
                  </button>
                </div>
              </div>

              {selectedFiles.length > 0 && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
                  {isKa
                    ? `არჩეულია ${selectedFiles.length} რეალური ფაილი (${(selectedFiles.reduce((s, f) => s + f.size, 0) / 1024).toFixed(1)} KB).`
                    : `Selected ${selectedFiles.length} real file(s) (${(selectedFiles.reduce((s, f) => s + f.size, 0) / 1024).toFixed(1)} KB).`}
                </div>
              )}

              {scanError && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
                  {scanError}
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs text-slate-400">
                    {isKa ? 'წყაროს მისამართი' : 'Source Path'}
                  </label>
                  <input
                    value={gameDir}
                    onChange={(e) => setGameDir(e.target.value)}
                    placeholder={isDesktop ? 'C:\\Games\\MyGame' : isKa ? 'აირჩიე ფაილები ზემოთ' : 'Choose files above'}
                    readOnly={!isDesktop}
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 font-mono text-xs text-slate-200 focus:border-[var(--qg-accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs text-slate-400">
                    {isKa ? 'პროექტის სახელი' : 'Project Name'}
                  </label>
                  <input
                    value={gameName}
                    onChange={(e) => setGameName(e.target.value)}
                    placeholder={isKa ? 'ავტომატურად შეივსება არჩევისას' : 'Auto-filled on selection'}
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs text-slate-200 focus:border-[var(--qg-accent)] focus:outline-none"
                  />
                </div>
              </div>

              {isDesktop && importMode === 'folder' && gameDir.trim().length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/10 p-4">
                  <div className="space-y-0.5 text-xs">
                    <div className="font-semibold text-white">
                      {isKa ? 'ერთი კლიკით ავტომატური ანალიზი და ამოღება' : 'One-Click Automatic Localization Extraction'}
                    </div>
                    <div className="text-slate-300">
                      {isKa
                        ? 'ავტომატურად აღმოაჩენს ძრავს, .pak/.utoc არქივებს და ამოიღებს ტექსტებს, ფონტებსა და აუდიოს.'
                        : 'Automatically detects engine, inspects .pak/.utoc archives selectively, and extracts strings, fonts, and audio.'}
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      setStep(3);
                      void handleStartScan();
                    }}
                    className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-[var(--qg-accent)] px-4 py-2 text-xs font-bold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)]"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>{isKa ? 'თამაშის ანალიზი და რესურსების ამოღება' : 'Analyze Game & Extract Localization Resources'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-5">
                <div className="flex items-center gap-3">
                  <HardDrive className="h-6 w-6 text-[var(--qg-accent)]" />
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      {isKa ? 'ძრავის და ფორმატების იდენტიფიკაცია' : 'Engine & Container Settings'}
                    </h3>
                    <p className="text-xs text-slate-400">
                      {isKa
                        ? 'შეგიძლიათ დააზუსტოთ ძრავის ტიპი და ვერსია სკანირების წინ.'
                        : 'Confirm or adjust the engine type and version before scanning.'}
                    </p>
                  </div>
                </div>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'ძრავი' : 'Engine'}</label>
                    <select
                      value={engine}
                      onChange={(e) => setEngine(e.target.value as GameEngineType)}
                      className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-3 py-2 text-sm text-white focus:border-[var(--qg-accent)] focus:outline-none"
                    >
                      <option value="Unknown">Auto-detect / Generic</option>
                      <option value="UE5">Unreal Engine 5 (Pak + IoStore)</option>
                      <option value="UE4">Unreal Engine 4 (Pak)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'ვერსია' : 'Version'}</label>
                    <input
                      value={engineVersion}
                      onChange={(e) => setEngineVersion(e.target.value)}
                      placeholder="Auto"
                      className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-3 py-2 font-mono text-sm text-white focus:border-[var(--qg-accent)] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-5">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
                  <ShieldAlert className="h-4 w-4 text-amber-400" />
                  <span>
                    {isKa
                      ? 'არასავალდებულო ავტორიზებული AES-256 გასაღები (მხოლოდ დაშიფრული .pak ფაილებისთვის)'
                      : 'Optional authorized AES-256 key (for encrypted .pak archives)'}
                  </span>
                </div>
                <input
                  type="password"
                  value={aesKeyInput}
                  onChange={(e) => setAesKeyInput(e.target.value)}
                  placeholder="64 hex chars (local only, never uploaded)"
                  className="mt-3 w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-3 py-2 font-mono text-xs text-slate-200 focus:border-[var(--qg-accent)] focus:outline-none"
                />
                <p className="mt-2 text-[11px] text-slate-500">
                  {isKa
                    ? 'QartuGame არ ტეხავს დაშიფვრას, არ უვლის გვერდს DRM-ს და არ აგზავნის გასაღებებს ინტერნეტში.'
                    : 'QartuGame never brute-forces keys, bypasses DRM, or uploads keys.'}
                </p>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-semibold text-white">
                      {isKa ? 'რეალური სკანირება და ამოღება' : 'Real Scan & Extraction'}
                    </h3>
                    <p className="truncate text-xs text-slate-400">
                      {scanDone
                        ? isKa ? 'სკანირება და ამოღება დასრულდა.' : 'Scan and extraction finished.'
                        : scanning
                          ? currentFile || (isKa ? 'მიმდინარეობს ფაილების წაკითხვა…' : 'Reading files…')
                          : isKa ? 'დააჭირე დაწყებას რეალური ფაილების დასამუშავებლად.' : 'Click start to parse the selected files.'}
                    </p>
                  </div>
                  {!scanning && (
                    <button
                      onClick={() => void handleStartScan()}
                      className="flex items-center gap-1.5 rounded-lg bg-[var(--qg-accent)] px-3.5 py-2 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)]"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>{scanDone ? (isKa ? 'თავიდან გაშვება' : 'Rescan') : (isKa ? 'დაწყება' : 'Start Scan')}</span>
                    </button>
                  )}
                </div>

                {scanError && (
                  <p className="mt-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                    {scanError}
                  </p>
                )}

                <div className="mt-5 grid grid-cols-2 gap-4 border-t border-[var(--qg-border)] pt-4 sm:grid-cols-4">
                  <div>
                    <div className="text-[11px] text-slate-500">{isKa ? 'შემოწმებული ფაილები' : 'Files Inspected'}</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-white">
                      {filesInspected}
                      {totalToInspect > 0 ? <span className="text-xs text-slate-500"> / {totalToInspect}</span> : null}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">{isKa ? 'ამოღებული სტრიქონები' : 'Strings Extracted'}</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--qg-accent)]">
                      {extractedEntries.length}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">{isKa ? 'ფონტები / სუბტიტრები' : 'Fonts / Subtitles'}</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-white">
                      {extractedFonts.length} / {extractedSubtitles.length}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">{isKa ? 'გასული დრო' : 'Elapsed'}</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-white">{elapsedSec}s</div>
                  </div>
                </div>

                {extractedWarnings.length > 0 && (
                  <div className="mt-4 space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span>{isKa ? `გაფრთხილებები (${extractedWarnings.length})` : `Warnings (${extractedWarnings.length})`}</span>
                    </div>
                    {extractedWarnings.slice(0, 6).map((w, i) => (
                      <div key={i} className="truncate font-mono">{w}</div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="grid gap-5 sm:grid-cols-2">
              <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-5">
                <label className="mb-2 block text-xs text-slate-400">{isKa ? 'წყარო ენა' : 'Source Language'}</label>
                <select
                  value={sourceLang}
                  onChange={(e) => setSourceLang(e.target.value)}
                  className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-3 py-2.5 text-sm text-white focus:border-[var(--qg-accent)] focus:outline-none"
                >
                  <option value="en">English (en)</option>
                  <option value="de">Deutsch (de)</option>
                  <option value="fr">Français (fr)</option>
                  <option value="es">Español (es)</option>
                  <option value="ja">日本語 (ja)</option>
                  <option value="ru">Русский (ru)</option>
                </select>
              </div>
              <div className="rounded-xl border border-[var(--qg-accent)]/40 bg-[var(--qg-canvas)] p-5">
                <label className="mb-2 block text-xs text-[var(--qg-accent)]">{isKa ? 'სამიზნე ენა' : 'Target Language'}</label>
                <select
                  value={targetLang}
                  onChange={(e) => setTargetLang(e.target.value)}
                  className="w-full rounded-lg border border-[var(--qg-accent)]/50 bg-[var(--qg-rail)] px-3 py-2.5 text-sm text-white focus:border-[var(--qg-accent)] focus:outline-none"
                >
                  <option value="ka">ქართული (Georgian · ka)</option>
                  <option value="en">English (en)</option>
                </select>
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              {isDesktop && assets.some((a) => a.category === 'archive' && a.archiveStatus === 'repak_not_installed') && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
                  <div className="flex items-center gap-2">
                    <Archive className="h-4 w-4 shrink-0 text-amber-400" />
                    <span>
                      {isKa
                        ? 'აღმოჩენილია .pak/.utoc არქივები, თუმცა RePak/Retoc ჯერ არ აყენია.'
                        : 'Unreal archives detected, but RePak/Retoc is not installed yet.'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {assets.some((a) => a.resourceType === 'PAK_ARCHIVE' && a.archiveStatus === 'repak_not_installed') && (
                      <button
                        onClick={() => void handleInstallArchiveTool('repak')}
                        disabled={installingTool !== null}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--qg-accent)] px-3 py-1.5 text-[11px] font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-50"
                      >
                        {installingTool === 'repak' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                        <span>{isKa ? 'RePak-ის დაყენება' : 'Install RePak'}</span>
                      </button>
                    )}
                    {assets.some((a) => a.resourceType === 'IOSTORE_CONTAINER' && a.archiveStatus === 'repak_not_installed') && (
                      <button
                        onClick={() => void handleInstallArchiveTool('retoc')}
                        disabled={installingTool !== null}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--qg-accent)]/50 bg-[var(--qg-canvas)] px-3 py-1.5 text-[11px] font-semibold text-sky-300 hover:bg-[var(--qg-surface)] disabled:opacity-50"
                      >
                        {installingTool === 'retoc' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                        <span>{isKa ? 'Retoc-ის დაყენება' : 'Install Retoc'}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {scanError && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
                  {scanError}
                </div>
              )}

              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-100">
                <div className="font-semibold text-white">
                  {isKa ? 'ავტომატური შედეგები მზადაა' : 'Automatic Extraction Summary Ready'}
                </div>
                <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono">
                  <div>Strings: <strong className="text-[var(--qg-accent)]">{finalEntries.length.toLocaleString()}</strong></div>
                  <div>Fonts: <strong className="text-white">{finalFonts.length}</strong></div>
                  <div>Audio: <strong className="text-white">{audioCount}</strong></div>
                  <div>Subtitles: <strong className="text-white">{extractedSubtitles.length}</strong></div>
                </div>
                {autoSummary && (
                  <div className="mt-2 text-[11px] text-emerald-200/80">
                    {isKa
                      ? `არქივები: ${autoSummary.totalArchivesScanned} · CUE4Parse/UAssetAPI: ${autoSummary.ueHelperUsed ? 'გამოყენებულია' : 'ლოდინში'}`
                      : `Archives inspected: ${autoSummary.totalArchivesScanned} · QartuUeHelper (CUE4Parse/UAssetAPI): ${autoSummary.ueHelperUsed ? 'Used' : 'Standby'}`}
                  </div>
                )}
              </div>

              <button
                onClick={() => setShowAdvancedAssets((v) => !v)}
                className="inline-flex items-center gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs text-slate-300 hover:bg-[var(--qg-surface)]"
              >
                <span>
                  {showAdvancedAssets
                    ? isKa
                      ? 'დეტალური ფაილების სიის დამალვა'
                      : 'Hide Optional Advanced File Selection'
                    : isKa
                      ? `არასავალდებულო დეტალური არჩევა (${assets.length} ფაილი)`
                      : `Optional Advanced Mode: Inspect Individual Files (${assets.length})`}
                </span>
              </button>

              {showAdvancedAssets && (assets.length === 0 ? (
                <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-8 text-center text-xs text-slate-400">
                  {isKa ? 'მხარდაჭერილი ფაილები ვერ მოიძებნა.' : 'No supported assets discovered in selection.'}
                </div>
              ) : (
                (['archive', 'text', 'subtitle', 'font', 'audio', 'other'] as AssetCategory[]).map((cat) => {
                  const list = assets.filter((a) => a.category === cat);
                  if (list.length === 0) return null;
                  const catTitle =
                    cat === 'archive'
                      ? isKa
                        ? 'არქივები (.pak / .utoc / .ucas)'
                        : 'Archives (.pak / .utoc / .ucas)'
                      : cat;
                  return (
                    <div key={cat} className="overflow-hidden rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
                      <div className="flex items-center justify-between border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-4 py-2.5">
                        <span className="text-xs font-semibold uppercase tracking-wide text-slate-200">{catTitle}</span>
                        <span className="text-xs tabular-nums text-slate-400">
                          {list.filter((a) => a.selected).length} / {list.length}
                        </span>
                      </div>
                      <div className="max-h-72 divide-y divide-[var(--qg-elevated)] overflow-y-auto">
                        {list.map((asset) => {
                          const isArchive = asset.category === 'archive';
                          const statusMeta = asset.archiveStatus ? ARCHIVE_STATUS_LABELS[asset.archiveStatus] : null;
                          const canOpenInExplorer = isArchive && isDesktop && Boolean(gameDir) && Boolean(onOpenArchive);
                          return (
                            <div
                              key={asset.id}
                              className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-xs transition-colors hover:bg-[var(--qg-rail)]"
                            >
                              <input
                                type="checkbox"
                                checked={asset.selected}
                                disabled={!asset.supported && !isArchive}
                                onChange={() => toggleAsset(asset.id)}
                                className="h-4 w-4 shrink-0 rounded border-[var(--qg-border)] accent-[var(--qg-accent)]"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="truncate font-mono text-slate-200">{asset.relativePath}</span>
                                  {asset.resourceType && asset.resourceType !== 'OTHER' && (
                                    <span className="rounded border border-[var(--qg-border)] bg-[var(--qg-rail)] px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                                      {asset.resourceType}
                                    </span>
                                  )}
                                  {statusMeta && (
                                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${statusMeta.cls}`}>
                                      {isKa ? statusMeta.ka : statusMeta.en}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                                  <span>{asset.format}</span>
                                  <span>·</span>
                                  <span className="tabular-nums">{formatFileSize(asset.sizeBytes)}</span>
                                  {(asset.entryCount ?? asset.itemCount) !== undefined && (
                                    <>
                                      <span>·</span>
                                      <span className="text-[var(--qg-accent)] tabular-nums">
                                        {(asset.entryCount ?? asset.itemCount)?.toLocaleString()} items
                                      </span>
                                    </>
                                  )}
                                  {!statusMeta && (
                                    <span
                                      className={
                                        asset.supportLevel === 'full'
                                          ? 'text-emerald-400'
                                          : asset.supportLevel === 'partial'
                                            ? 'text-amber-400'
                                            : asset.supportLevel === 'encrypted'
                                              ? 'text-amber-300'
                                              : 'text-red-400'
                                      }
                                    >
                                      {asset.supportLevel}
                                    </span>
                                  )}
                                </div>
                                {(asset.diagnosticReason || asset.notes) && (asset.supportLevel !== 'full' || isArchive) && (
                                  <div className="mt-1 text-[11px] leading-snug text-slate-400">
                                    {asset.diagnosticReason || asset.notes}
                                  </div>
                                )}
                              </div>
                              {isArchive && isDesktop && gameDir && (
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <button
                                    onClick={() => void handleInspectSingleArchive(asset)}
                                    disabled={inspectingAssetId === asset.id}
                                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-50"
                                  >
                                    {inspectingAssetId === asset.id && <Loader2 className="h-3 w-3 animate-spin" />}
                                    <span>{isKa ? 'შემოწმება' : 'Inspect'}</span>
                                  </button>
                                  {canOpenInExplorer && (
                                    <button
                                      onClick={() => {
                                        onOpenArchive?.(joinFsPath(gameDir, asset.relativePath));
                                        onClose();
                                      }}
                                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--qg-accent)]/15 px-2.5 py-1.5 text-[11px] font-semibold text-[var(--qg-accent)] hover:bg-[var(--qg-accent)]/25"
                                    >
                                      <FolderOpen className="h-3 w-3" />
                                      <span>{isKa ? 'გახსნა' : 'Open Archive'}</span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              ))}
            </div>
          )}

          {step === 6 && (
            <div className="flex flex-col gap-5 sm:flex-row">
              <CoverImage
                alt={gameName}
                title={gameName || 'Game Project'}
                className="h-56 w-44 shrink-0 rounded-xl border border-[var(--qg-border)]"
              />
              <div className="flex-1 space-y-4">
                <div>
                  <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{isKa ? 'მზადაა იმპორტისთვის' : 'Ready to import'}</span>
                  </div>
                  <h3 className="mt-1 text-xl font-semibold text-white">{gameName || 'Untitled Project'}</h3>
                  <p className="mt-0.5 break-all font-mono text-xs text-slate-400">{gameDir}</p>
                </div>
                <div className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-[var(--qg-border)] pt-4 text-xs">
                  <div>
                    <span className="text-slate-500">{isKa ? 'ძრავი' : 'Engine'}:</span>{' '}
                    <span className="text-slate-200">{engine} {engineVersion}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isKa ? 'ენები' : 'Languages'}:</span>{' '}
                    <span className="text-slate-200">{sourceLang.toUpperCase()} → {targetLang.toUpperCase()}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isKa ? 'სტრიქონები' : 'Strings'}:</span>{' '}
                    <span className="tabular-nums text-[var(--qg-accent)] font-mono">{finalEntries.length}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isKa ? 'ფონტები / სუბტიტრები' : 'Fonts / Subtitles'}:</span>{' '}
                    <span className="tabular-nums text-slate-200 font-mono">{finalFonts.length} / {extractedSubtitles.length}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isKa ? 'Anti-cheat' : 'Anti-cheat'}:</span>{' '}
                    <span className={antiCheatDetected ? 'text-amber-400' : 'text-slate-200'}>
                      {antiCheatDetected ? antiCheatName : (isKa ? 'არ აღმოჩენილა' : 'None detected')}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isKa ? 'ზომა' : 'Size'}:</span>{' '}
                    <span className="tabular-nums text-slate-200 font-mono">{formatFileSize(totalBytes)}</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--qg-border)] bg-[var(--qg-canvas)] px-6 py-4">
          <button
            onClick={() => (step === 1 ? onClose() : setStep((s) => s - 1))}
            className="rounded-lg border border-[var(--qg-border)] px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-[var(--qg-surface)]"
          >
            {step === 1 ? (isKa ? 'გაუქმება' : 'Cancel') : (isKa ? 'უკან' : 'Back')}
          </button>

          {step < 6 ? (
            <button
              onClick={() => {
                if (step === 2 && !scanDone && !scanning) {
                  setStep(3);
                  void handleStartScan();
                  return;
                }
                setStep((s) => s + 1);
              }}
              disabled={(step === 1 && !canProceedFromStep1) || (step === 3 && !scanDone)}
              className="rounded-lg bg-[var(--qg-accent)] px-5 py-2 text-xs font-semibold text-[var(--qg-accent-contrast)] transition-colors hover:bg-[var(--qg-accent-hover)] disabled:opacity-40"
            >
              {isKa ? 'შემდეგი' : 'Next'}
            </button>
          ) : (
            <button
              onClick={handleConfirm}
              className="rounded-lg bg-emerald-500 px-5 py-2 text-xs font-semibold text-[#101119] transition-colors hover:bg-emerald-400"
            >
              {isKa ? 'პროექტის შექმნა' : 'Create Project'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
