import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FolderOpen,
  GitCompare,
  HardDrive,
  KeyRound,
  Loader2,
  PackagePlus,
  Search,
  Square,
  Terminal,
  XCircle,
} from 'lucide-react';
import type {
  ArchiveEntry,
  ArchiveInfo,
  ArchiveInspectionStatus,
  ArchiveProgressEvent,
  DiskSpaceInfo,
  GameFontAsset,
  GameProject,
  InterfaceLang,
  NavSection,
  PakComparisonResult,
  PakDiffEntry,
  SubtitleCue,
  ToolRegistryEntry,
  TranslationEntry,
} from '../shared/types';

export interface ArchiveImportPayload {
  archivePath: string;
  outputDir: string;
  entries: TranslationEntry[];
  fonts: GameFontAsset[];
  subtitles: SubtitleCue[];
  warnings: string[];
}

interface ArchiveExplorerViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  tools: ToolRegistryEntry[];
  activeProject: GameProject | null;
  initialArchivePath?: string | null;
  onInitialArchiveHandled?: () => void;
  onToolsChange?: (tools: ToolRegistryEntry[]) => void;
  onNavigate: (section: NavSection) => void;
  onImportedFromArchive: (payload: ArchiveImportPayload) => void;
}

const ARCHIVE_STATUS_BADGE: Record<ArchiveInspectionStatus, { ka: string; en: string; cls: string }> = {
  ready_to_inspect: { ka: 'მზადაა შესამოწმებლად', en: 'Ready to inspect', cls: 'border-sky-500/30 bg-sky-500/15 text-sky-300' },
  inspecting: { ka: 'მოწმდება…', en: 'Inspecting…', cls: 'border-sky-500/30 bg-sky-500/15 text-sky-300' },
  index_readable: { ka: 'ინდექსი წაკითხვადია', en: 'Index readable', cls: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300' },
  encryption_key_required: { ka: 'საჭიროა AES გასაღები', en: 'AES key required', cls: 'border-amber-500/30 bg-amber-500/15 text-amber-300' },
  unsupported_version: { ka: 'მხარდაუჭერელი ვერსია', en: 'Unsupported version', cls: 'border-red-500/30 bg-red-500/15 text-red-300' },
  missing_compression_dependency: { ka: 'საჭიროა Oodle DLL', en: 'Missing Oodle DLL', cls: 'border-amber-500/30 bg-amber-500/15 text-amber-300' },
  repak_not_installed: { ka: 'CLI არ აყენია', en: 'CLI tool missing', cls: 'border-amber-500/30 bg-amber-500/15 text-amber-300' },
  corrupted_archive: { ka: 'დაზიანებული არქივი', en: 'Corrupted archive', cls: 'border-red-500/30 bg-red-500/15 text-red-300' },
  inspection_failed: { ka: 'შემოწმება ვერ მოხერხდა', en: 'Inspection failed', cls: 'border-red-500/30 bg-red-500/15 text-red-300' },
};

const LOCALIZABLE_EXTENSIONS = new Set([
  '.locres',
  '.po',
  '.pot',
  '.manifest',
  '.csv',
  '.json',
  '.xml',
  '.ini',
  '.srt',
  '.vtt',
  '.ttf',
  '.otf',
]);

const PAGE_SIZE = 100;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx >= 2 ? 2 : 0)} ${units[idx]}`;
}

export function ArchiveExplorerView({
  lang,
  isDesktop,
  tools,
  activeProject,
  initialArchivePath,
  onInitialArchiveHandled,
  onToolsChange,
  onNavigate,
  onImportedFromArchive,
}: ArchiveExplorerViewProps) {
  const isKa = lang === 'ka';
  const repak = tools.find((t) => t.id === 'repak');
  const retoc = tools.find((t) => t.id === 'retoc');
  const unrealLocres = tools.find((t) => t.id === 'unreallocres');
  const ueHelper = tools.find((t) => t.id === 'uehelper');

  const [viewTab, setViewTab] = useState<'browse' | 'compare'>('browse');
  const [archivePath, setArchivePath] = useState('');
  const [aesKey, setAesKey] = useState('');
  const [showAes, setShowAes] = useState(false);
  const [info, setInfo] = useState<ArchiveInfo | null>(null);
  const [entries, setEntries] = useState<ArchiveEntry[]>([]);
  const [extractedSet, setExtractedSet] = useState<Set<string>>(new Set());
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [extFilter, setExtFilter] = useState('all');
  const [dirFilter, setDirFilter] = useState('');
  const [page, setPage] = useState(1);

  const [outputDir, setOutputDir] = useState('');
  const [diskSpace, setDiskSpace] = useState<DiskSpaceInfo | null>(null);

  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ArchiveProgressEvent | null>(null);
  const [busy, setBusy] = useState(false);
  const [installingTool, setInstallingTool] = useState<'repak' | 'retoc' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [stdoutTail, setStdoutTail] = useState('');
  const [stderrTail, setStderrTail] = useState('');
  const [showLogs, setShowLogs] = useState(false);

  // Compare PAK Archives state
  const [comparePathA, setComparePathA] = useState('');
  const [comparePathB, setComparePathB] = useState('');
  const [compareAesA, setCompareAesA] = useState('');
  const [compareAesB, setCompareAesB] = useState('');
  const [compareBusy, setCompareBusy] = useState(false);
  const [compareResult, setCompareResult] = useState<PakComparisonResult | null>(null);
  const [compareFilter, setCompareFilter] = useState<'added' | 'replaced' | 'localization' | 'fonts' | 'base_only'>('added');
  const [compareSearch, setCompareSearch] = useState('');

  // Pack .pak dialog state
  const [packOpen, setPackOpen] = useState(false);
  const [packInputDir, setPackInputDir] = useState('');
  const [packOutputName, setPackOutputName] = useState('QartuGame_P.pak');
  const [packVersion, setPackVersion] = useState('V11');
  const [packMountPoint, setPackMountPoint] = useState('../../../');

  useEffect(() => {
    if (!isDesktop || !window.qartuAPI) return;
    return window.qartuAPI.onArchiveProgress((ev) => {
      setProgress(ev);
      if (ev.done) {
        setActiveJobId(null);
      }
    });
  }, [isDesktop]);

  useEffect(() => {
    if (!isDesktop || !window.qartuAPI || !outputDir) {
      setDiskSpace(null);
      return;
    }
    void window.qartuAPI.getDiskSpace(outputDir).then(setDiskSpace).catch(() => setDiskSpace(null));
  }, [isDesktop, outputDir]);

  useEffect(() => {
    if (!initialArchivePath || !isDesktop || !window.qartuAPI) return;
    const target = initialArchivePath;
    onInitialArchiveHandled?.();
    setArchivePath(target);
    setEntries([]);
    setExtractedSet(new Set());
    setSelectedPaths(new Set());
    setPage(1);
    setDirFilter('');
    setExtFilter('all');
    setStdoutTail('');
    setStderrTail('');
    void handleInspectAndList(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialArchivePath, isDesktop]);

  const extensions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of entries) {
      const k = e.extension || '(none)';
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12);
  }, [entries]);

  const topDirectories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of entries) {
      if (!e.directory) continue;
      const top = e.directory.split('/').slice(0, 2).join('/');
      counts.set(top, (counts.get(top) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 16);
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (extFilter !== 'all' && (e.extension || '(none)') !== extFilter) return false;
      if (dirFilter && !e.directory.startsWith(dirFilter)) return false;
      if (q && !e.path.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [entries, extFilter, dirFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filteredEntries.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleSelectArchive = async () => {
    if (!window.qartuAPI) return;
    setErrorMsg(null);
    setStatusMsg(null);
    const chosen = await window.qartuAPI.selectArchiveFile();
    if (!chosen) return;
    setArchivePath(chosen);
    setEntries([]);
    setExtractedSet(new Set());
    setSelectedPaths(new Set());
    setPage(1);
    setDirFilter('');
    setExtFilter('all');
    setStdoutTail('');
    setStderrTail('');
    await handleInspectAndList(chosen);
  };

  const handleInstallTool = async (toolId: 'repak' | 'retoc') => {
    if (!window.qartuAPI) return;
    setInstallingTool(toolId);
    setErrorMsg(null);
    try {
      const res = await window.qartuAPI.installDependency(toolId);
      const updated = await window.qartuAPI.checkToolRegistry();
      onToolsChange?.(updated);
      if (!res.ok) {
        setErrorMsg(res.error ?? `Failed to install ${toolId}.`);
      } else {
        setStatusMsg(isKa ? `${toolId} დაყენებულია!` : `${toolId} installed successfully!`);
        if (archivePath) {
          await handleInspectAndList(archivePath);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : `Failed to install ${toolId}.`);
    } finally {
      setInstallingTool(null);
    }
  };

  const handleShowInFolder = async (targetPath: string) => {
    if (!window.qartuAPI || !targetPath) return;
    await window.qartuAPI.showItemInFolder(targetPath);
  };

  const handleInspectAndList = async (pathOverride?: string) => {
    const target = pathOverride ?? archivePath;
    if (!window.qartuAPI || !target) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const jobId = `arch_list_${Date.now()}`;
    setActiveJobId(jobId);

    try {
      const res = await window.qartuAPI.listArchiveEntries(target, jobId, aesKey.trim() || undefined);
      setInfo(res.info);
      setEntries(res.entries);
      setStdoutTail(res.stdoutTail || res.info.stdoutTail || '');
      setStderrTail(res.stderrTail || res.info.stderrTail || '');
      if (res.info.status === 'encryption_key_required' || res.info.requiresAesKey) {
        setShowAes(true);
      }
      if (
        (res.info.warnings.length > 0 && res.entries.length === 0) ||
        res.info.status === 'encryption_key_required' ||
        res.info.status === 'missing_compression_dependency'
      ) {
        setErrorMsg(res.info.diagnosticReason ?? res.info.warnings.join(' '));
        setShowLogs(true);
      } else {
        setStatusMsg(
          isKa
            ? `ინდექსი წაკითხულია: ${res.entries.length.toLocaleString()} ფაილი.`
            : `Indexed ${res.entries.length.toLocaleString()} entries.`,
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to read archive.');
    } finally {
      setBusy(false);
      setActiveJobId(null);
    }
  };

  const handleSelectOutputDir = async () => {
    if (!window.qartuAPI) return;
    const dir = await window.qartuAPI.selectOutputDirectory();
    if (dir) setOutputDir(dir);
  };

  const handleExtract = async (selectedOnly: boolean) => {
    if (!window.qartuAPI || !archivePath) return;
    let targetDir = outputDir;
    if (!targetDir) {
      const picked = await window.qartuAPI.selectOutputDirectory();
      if (!picked) return;
      targetDir = picked;
      setOutputDir(picked);
    }
    if (selectedOnly && selectedPaths.size === 0) {
      setErrorMsg(isKa ? 'ჯერ მონიშნეთ ამოსაღები ფაილები.' : 'Select at least one entry to extract.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const jobId = `arch_ext_${Date.now()}`;
    setActiveJobId(jobId);

    try {
      const res = await window.qartuAPI.extractArchive({
        archivePath,
        outputDir: targetDir,
        selectedPaths: selectedOnly ? Array.from(selectedPaths) : undefined,
        aesKey: aesKey.trim() || undefined,
        jobId,
      });
      setStdoutTail(res.stdoutTail);
      setStderrTail(res.stderrTail);
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Extraction failed.');
        setShowLogs(true);
      } else {
        setExtractedSet((prev) => {
          const next = new Set(prev);
          if (selectedOnly) {
            for (const p of selectedPaths) next.add(p);
          } else {
            for (const e of entries) next.add(e.path);
          }
          return next;
        });
        setStatusMsg(
          isKa
            ? `ამოღება დასრულდა (${res.extractedCount.toLocaleString()} ფაილი) -> ${res.outputDir}`
            : `Extracted ${res.extractedCount.toLocaleString()} item(s) to ${res.outputDir}`,
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Extraction failed.');
    } finally {
      setBusy(false);
      setActiveJobId(null);
    }
  };

  const handleCancel = async () => {
    if (!window.qartuAPI || !activeJobId) return;
    await window.qartuAPI.cancelArchiveJob(activeJobId);
    setActiveJobId(null);
    setBusy(false);
    setStatusMsg(isKa ? 'ოპერაცია გაუქმდა.' : 'Operation cancelled.');
  };

  const handlePack = async () => {
    if (!window.qartuAPI || !packInputDir || !packOutputName.trim()) return;
    const targetDir = await window.qartuAPI.selectOutputDirectory();
    if (!targetDir) return;
    const fileName = packOutputName.trim().toLowerCase().endsWith('.pak')
      ? packOutputName.trim()
      : `${packOutputName.trim()}.pak`;
    const sep = targetDir.includes('\\') ? '\\' : '/';
    const outputPakPath = `${targetDir}${targetDir.endsWith(sep) ? '' : sep}${fileName}`;

    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const jobId = `arch_pack_${Date.now()}`;
    setActiveJobId(jobId);

    try {
      const res = await window.qartuAPI.packArchive({
        inputDir: packInputDir,
        outputPakPath,
        version: packVersion,
        mountPoint: packMountPoint,
        jobId,
      });
      setStdoutTail(res.stdoutTail);
      setStderrTail(res.stderrTail);
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Packing failed.');
      } else {
        setPackOpen(false);
        setStatusMsg(isKa ? `არქივი შეიქმნა: ${res.outputPakPath}` : `Created archive: ${res.outputPakPath}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Packing failed.');
    } finally {
      setBusy(false);
      setActiveJobId(null);
    }
  };

  const toggleSelect = (p: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  };

  const toggleSelectPage = () => {
    const allSelected = pageItems.length > 0 && pageItems.every((e) => selectedPaths.has(e.path));
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const e of pageItems) next.delete(e.path);
      } else {
        for (const e of pageItems) next.add(e.path);
      }
      return next;
    });
  };

  const selectLocalizableEntries = () => {
    const matches = entries.filter((e) => LOCALIZABLE_EXTENSIONS.has(e.extension.toLowerCase()));
    if (matches.length === 0) {
      setErrorMsg(
        isKa
          ? 'არქივში პირდაპირ გასახსნელი .locres/.ttf/.otf/.po/.csv/.srt ფაილები ვერ მოიძებნა.'
          : 'No directly importable .locres/.ttf/.otf/.po/.csv/.srt entries were found in this archive.',
      );
      return;
    }
    setErrorMsg(null);
    setSelectedPaths(new Set(matches.map((e) => e.path)));
    setStatusMsg(
      isKa
        ? `მონიშნულია ${matches.length.toLocaleString()} ლოკალიზაციის/ფონტის ფაილი.`
        : `Selected ${matches.length.toLocaleString()} localizable / font entry(ies).`,
    );
  };

  const handleExtractAndImport = async () => {
    if (!window.qartuAPI || !archivePath) return;
    if (selectedPaths.size === 0) {
      setErrorMsg(
        isKa
          ? 'ჯერ მონიშნეთ ფაილები (ან დააჭირეთ „ლოკალიზაციის მონიშვნა“).'
          : 'Select files first (or click Select Localizable).',
      );
      return;
    }

    let targetDir = outputDir;
    if (!targetDir) {
      const picked = await window.qartuAPI.selectOutputDirectory();
      if (!picked) return;
      targetDir = picked;
      setOutputDir(picked);
    }

    const chosenPaths = Array.from(selectedPaths);
    const importablePaths = chosenPaths.filter((p) => {
      const dot = p.lastIndexOf('.');
      const ext = dot >= 0 ? p.slice(dot).toLowerCase() : '';
      return LOCALIZABLE_EXTENSIONS.has(ext);
    });

    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const jobId = `arch_imp_${Date.now()}`;
    setActiveJobId(jobId);

    try {
      const extRes = await window.qartuAPI.extractArchive({
        archivePath,
        outputDir: targetDir,
        selectedPaths: chosenPaths,
        aesKey: aesKey.trim() || undefined,
        jobId,
      });
      setStdoutTail(extRes.stdoutTail);
      setStderrTail(extRes.stderrTail);
      if (!extRes.ok) {
        setErrorMsg(extRes.error ?? 'Extraction failed.');
        return;
      }

      if (importablePaths.length === 0) {
        setStatusMsg(
          isKa
            ? `ფაილები ამოღებულია (${targetDir}). .uasset/.umap ტექსტების ამოსაღებად გამოიყენეთ QartuUeHelper (CUE4Parse + UAssetAPI).`
            : `Extracted to ${targetDir}. Use QartuUeHelper (CUE4Parse + UAssetAPI) to extract cooked .uasset/.umap strings.`,
        );
        return;
      }

      const projectId = activeProject?.id ?? `proj_${Date.now()}`;
      const parsed = await window.qartuAPI.extractAssetsFromGame(projectId, extRes.outputDir, importablePaths);
      onImportedFromArchive({
        archivePath,
        outputDir: extRes.outputDir,
        entries: parsed.entries,
        fonts: parsed.fonts,
        subtitles: parsed.subtitles,
        warnings: parsed.warnings,
      });
      setStatusMsg(
        isKa
          ? `იმპორტირებულია: ${parsed.entries.length.toLocaleString()} სტრიქონი, ${parsed.fonts.length} ფონტი, ${parsed.subtitles.length} სუბტიტრი.`
          : `Imported ${parsed.entries.length.toLocaleString()} strings, ${parsed.fonts.length} fonts, ${parsed.subtitles.length} subtitles.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Extract & Import failed.');
    } finally {
      setBusy(false);
      setActiveJobId(null);
    }
  };

  const handleRunCompare = async () => {
    if (!window.qartuAPI || !comparePathA.trim() || !comparePathB.trim()) return;
    setCompareBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await window.qartuAPI.comparePakArchives({
        archivePathA: comparePathA.trim(),
        archivePathB: comparePathB.trim(),
        aesKeyA: compareAesA.trim() || undefined,
        aesKeyB: compareAesB.trim() || undefined,
      });
      setCompareResult(res);
      setCompareFilter(res.added.length > 0 ? 'added' : res.replaced.length > 0 ? 'replaced' : 'localization');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to compare archives.');
    } finally {
      setCompareBusy(false);
    }
  };

  const compareRows: PakDiffEntry[] = useMemo(() => {
    if (!compareResult) return [];
    const base =
      compareFilter === 'added'
        ? compareResult.added
        : compareFilter === 'replaced'
          ? compareResult.replaced
          : compareFilter === 'localization'
            ? compareResult.localizationFiles
            : compareFilter === 'fonts'
              ? compareResult.fontFiles
              : compareResult.baseOnly;
    const q = compareSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter((row) => row.path.toLowerCase().includes(q));
  }, [compareResult, compareFilter, compareSearch]);

  return (
    <div className="mx-auto max-w-[1380px] space-y-5 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">
            {isKa ? 'არქივების მკვლევარი (.pak / .utoc / .ucas)' : 'Archive Explorer (.pak / .utoc / .ucas)'}
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            {isKa
              ? 'მრავალ-GB Unreal Engine არქივების პირდაპირი წაკითხვა დისკიდან (მეხსიერებაში ჩატვირთვის და ატვირთვის გარეშე).'
              : 'Direct disk-based multi-GB Unreal Engine archive browsing, selective extraction, comparison, and repacking via RePak & Retoc.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] p-0.5 text-xs">
            <button
              onClick={() => setViewTab('browse')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
                viewTab === 'browse' ? 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)]' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Archive className="h-3.5 w-3.5" />
              <span>{isKa ? 'დათვალიერება' : 'Browse Archive'}</span>
            </button>
            <button
              onClick={() => setViewTab('compare')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
                viewTab === 'compare' ? 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)]' : 'text-slate-300 hover:text-white'
              }`}
            >
              <GitCompare className="h-3.5 w-3.5" />
              <span>{isKa ? 'PAK შედარება' : 'Compare PAKs'}</span>
            </button>
          </div>
          {viewTab === 'browse' && (
            <>
              <button
                onClick={() => setPackOpen((v) => !v)}
                disabled={!isDesktop}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-40"
              >
                <PackagePlus className="h-3.5 w-3.5" />
                <span>{isKa ? '.pak შეფუთვა' : 'Pack .pak'}</span>
              </button>
              <button
                onClick={() => void handleSelectArchive()}
                disabled={!isDesktop || busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--qg-accent)] px-3.5 py-2 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-40"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>{isKa ? 'არქივის გახსნა' : 'Open Archive'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {!isDesktop && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-1">
            <div className="font-semibold">
              {isKa ? 'საჭიროა QartuGame Windows დესკტოპ აპლიკაცია' : 'Windows Desktop Application Required'}
            </div>
            <p className="text-amber-100/80">
              {isKa
                ? 'ბრაუზერს არ შეუძლია მრავალ-GB .pak/.utoc/.ucas არქივების დისკზე უსაფრთხოდ წაკითხვა და RePak/Retoc პროცესების გაშვება. ეს ფუნქცია სრულად მუშაობს მხოლოდ Electron Windows აპლიკაციაში.'
                : 'Browsers cannot safely read multi-GB .pak/.utoc/.ucas archives directly from disk or execute RePak/Retoc. Open this project in the QartuGame Windows desktop app to use Archive Explorer.'}
            </p>
          </div>
        </div>
      )}

      {isDesktop && (!repak?.installed || !retoc?.installed) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-4 text-xs">
          <div className="flex items-center gap-2 text-slate-300">
            <Archive className="h-4 w-4 text-[var(--qg-accent)]" />
            <span>
              RePak:{' '}
              <strong className={repak?.installed ? 'text-emerald-400' : 'text-amber-400'}>
                {repak?.installed ? (isKa ? 'დაყენებულია' : 'Installed') : isKa ? 'არ აყენია' : 'Missing'}
              </strong>{' '}
              · Retoc:{' '}
              <strong className={retoc?.installed ? 'text-emerald-400' : 'text-amber-400'}>
                {retoc?.installed ? (isKa ? 'დაყენებულია' : 'Installed') : isKa ? 'არ აყენია' : 'Missing'}
              </strong>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!repak?.installed && (
              <button
                onClick={() => void handleInstallTool('repak')}
                disabled={installingTool !== null}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--qg-accent)] px-3 py-1.5 text-[11px] font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-50"
              >
                {installingTool === 'repak' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                <span>{isKa ? 'RePak-ის დაყენება' : 'Install RePak'}</span>
              </button>
            )}
            {!retoc?.installed && (
              <button
                onClick={() => void handleInstallTool('retoc')}
                disabled={installingTool !== null}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--qg-accent)]/50 bg-[var(--qg-canvas)] px-3 py-1.5 text-[11px] font-semibold text-sky-300 hover:bg-[var(--qg-surface)] disabled:opacity-50"
              >
                {installingTool === 'retoc' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                <span>{isKa ? 'Retoc-ის დაყენება' : 'Install Retoc'}</span>
              </button>
            )}
            <button
              onClick={() => onNavigate('tools')}
              className="text-xs font-medium text-slate-300 hover:text-white hover:underline"
            >
              {isKa ? 'ხელსაწყოები →' : 'Tools →'}
            </button>
          </div>
        </div>
      )}

      {packOpen && isDesktop && (
        <div className="space-y-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">{isKa ? 'ახალი .pak არქივის შექმნა (RePak)' : 'Pack Folder into .pak (RePak)'}</h2>
            <button onClick={() => setPackOpen(false)} className="text-xs text-slate-400 hover:text-white">
              {isKa ? 'დახურვა' : 'Close'}
            </button>
          </div>
          <div className="grid gap-3 md:grid-cols-4">
            <div className="md:col-span-2">
              <label className="mb-1 block text-[11px] text-slate-400">{isKa ? 'საწყისი საქაღალდე' : 'Input Directory'}</label>
              <div className="flex gap-2">
                <input
                  value={packInputDir}
                  onChange={(e) => setPackInputDir(e.target.value)}
                  placeholder="C:\mod_staging"
                  className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-1.5 font-mono text-xs text-white"
                />
                <button
                  onClick={async () => {
                    const dir = await window.qartuAPI?.selectOutputDirectory();
                    if (dir) setPackInputDir(dir);
                  }}
                  className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2.5 text-xs text-slate-200 hover:bg-[var(--qg-elevated)]"
                >
                  ...
                </button>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">{isKa ? 'ფაილის სახელი' : 'Output .pak Name'}</label>
              <input
                value={packOutputName}
                onChange={(e) => setPackOutputName(e.target.value)}
                className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-1.5 font-mono text-xs text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">{isKa ? 'ვერსია' : 'Pak Ver'}</label>
                <select
                  value={packVersion}
                  onChange={(e) => setPackVersion(e.target.value)}
                  className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1.5 text-xs text-white"
                >
                  <option value="V11">V11</option>
                  <option value="V10">V10</option>
                  <option value="V9">V9</option>
                  <option value="V8B">V8B</option>
                  <option value="V4">V4</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Mount</label>
                <input
                  value={packMountPoint}
                  onChange={(e) => setPackMountPoint(e.target.value)}
                  className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1.5 font-mono text-xs text-white"
                />
              </div>
            </div>
          </div>
          <div className="flex justify-end">
            <button
              onClick={() => void handlePack()}
              disabled={busy || !packInputDir}
              className="rounded-lg bg-[var(--qg-accent)] px-4 py-1.5 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-40"
            >
              {isKa ? 'არქივის აწყობა' : 'Choose Destination & Pack'}
            </button>
          </div>
        </div>
      )}

      {/* Optional AES-256 key row */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] px-4 py-3 text-xs">
        <button
          onClick={() => setShowAes((v) => !v)}
          className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white"
        >
          <KeyRound className="h-3.5 w-3.5 text-[var(--qg-accent)]" />
          <span>{isKa ? 'AES-256 გასაღები (მხოლოდ დაშიფრული არქივებისთვის)' : 'AES-256 Key (encrypted archives only)'}</span>
        </button>
        {showAes && (
          <div className="flex min-w-[260px] flex-1 items-center gap-2">
            <input
              type="password"
              value={aesKey}
              onChange={(e) => setAesKey(e.target.value)}
              placeholder="0x... (64 hex chars)"
              className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-1 font-mono text-xs text-white"
            />
            {archivePath && (
              <button
                onClick={() => void handleInspectAndList()}
                disabled={busy || !isDesktop}
                className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] px-3 py-1 text-xs text-white hover:bg-[var(--qg-elevated)] disabled:opacity-40"
              >
                {isKa ? 'თავიდან წაკითხვა' : 'Reload'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Live job status & errors */}
      {(busy || progress) && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--qg-accent)]/30 bg-[var(--qg-accent)]/10 px-4 py-2.5 text-xs text-sky-100">
          <div className="flex items-center gap-2">
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--qg-accent)]" />}
            <span>{progress?.message ?? (isKa ? 'მუშავდება...' : 'Processing...')}</span>
          </div>
          {busy && activeJobId && (
            <button
              onClick={() => void handleCancel()}
              className="inline-flex items-center gap-1 rounded border border-red-400/40 bg-red-500/20 px-2.5 py-1 text-[11px] font-medium text-red-200 hover:bg-red-500/30"
            >
              <XCircle className="h-3 w-3" />
              <span>{isKa ? 'გაუქმება' : 'Cancel'}</span>
            </button>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-200">{errorMsg}</div>
      )}
      {statusMsg && !errorMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
          {statusMsg}
        </div>
      )}

      {/* Archive Metadata & Diagnostics Header */}
      {info && (
        <div className="grid gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-4 text-xs sm:grid-cols-2 lg:grid-cols-5">
          <div className="sm:col-span-2">
            <div className="flex items-center gap-2">
              <div className="text-[10px] uppercase text-slate-500">{isKa ? 'ფაილი' : 'Archive File'}</div>
              {info.status && ARCHIVE_STATUS_BADGE[info.status] && (
                <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${ARCHIVE_STATUS_BADGE[info.status].cls}`}>
                  {isKa ? ARCHIVE_STATUS_BADGE[info.status].ka : ARCHIVE_STATUS_BADGE[info.status].en}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-2">
              <span className="truncate font-mono text-white" title={info.filePath}>
                {info.filePath}
              </span>
              {isDesktop && (
                <button
                  onClick={() => void handleShowInFolder(info.filePath)}
                  className="shrink-0 text-sky-300 hover:text-sky-200"
                  title={isKa ? 'საქაღალდეში გახსნა' : 'Open containing folder'}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">{isKa ? 'ფორმატი / ზომა' : 'Format / Size'}</div>
            <div className="mt-0.5 tabular-nums text-white">
              {info.format.toUpperCase()} {info.pakVersion ? `V${info.pakVersion}` : ''} · {formatBytes(info.fileSizeBytes)}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">{isKa ? 'ჩანაწერები / ბექენდი' : 'Entries / Backend'}</div>
            <div className="mt-0.5 tabular-nums text-white">
              {info.entryCount.toLocaleString()} · <span className="font-mono text-[var(--qg-accent)]">{info.backendTool}</span>
              {info.repakVersion ? <span className="ml-1 text-[10px] text-slate-400">({info.repakVersion})</span> : null}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">{isKa ? 'კომპრესია / დაშიფვრა' : 'Compression / Encrypted'}</div>
            <div className="mt-0.5 text-white">
              {info.compression ?? '—'} · {info.encrypted === undefined ? '—' : info.encrypted ? (isKa ? 'კი' : 'Yes') : isKa ? 'არა' : 'No'}
            </div>
          </div>
          {(info.mountPoint || info.command || info.diagnosticReason || info.requiresOodle || info.requiresAesKey) && (
            <div className="sm:col-span-2 lg:col-span-5 space-y-2 border-t border-[var(--qg-elevated)] pt-2 text-[11px] text-slate-400">
              {info.mountPoint && (
                <div>
                  Mount Point: <span className="font-mono text-slate-200">{info.mountPoint}</span>
                </div>
              )}
              {info.command && (
                <div className="truncate font-mono text-slate-500">
                  CMD: <span className="text-slate-300">{info.command}</span>
                  {info.exitCode !== undefined && info.exitCode !== null ? (
                    <span className={info.exitCode === 0 ? 'ml-2 text-emerald-400' : 'ml-2 text-red-400'}>
                      (exit {info.exitCode})
                    </span>
                  ) : null}
                </div>
              )}
              {info.requiresAesKey && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-500/35 bg-violet-500/10 px-3 py-2 text-xs text-violet-100">
                  <span>
                    {isKa
                      ? 'AES დაშიფვრა: ეს არქივი მოითხოვს 64-სიმბოლოიან AES-256 გასაღებს (Oodle პრობლემა არ არის).'
                      : 'AES Encryption: This archive requires a valid 64-hex AES-256 key (distinct from Oodle compression).'}
                  </span>
                  <button
                    onClick={() => setShowAes(true)}
                    className="rounded border border-violet-400/40 bg-violet-500/20 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-violet-500/30"
                  >
                    {isKa ? 'AES გასაღების შეყვანა' : 'Enter AES Key'}
                  </button>
                </div>
              )}
              {info.requiresOodle && !repak?.oodleState?.configured && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                  <span>
                    {isKa
                      ? 'Oodle კომპრესია: ფაილების ამოღებისთვის დააკონფიგურირეთ oo2core_*.dll დამოკიდებულებების მენეჯერში.'
                      : 'Oodle Compression Detected: Configure your game’s oo2core_*.dll in Dependency Manager to decompress entries.'}
                  </span>
                  <button
                    onClick={() => onNavigate('tools')}
                    className="rounded border border-amber-400/40 bg-amber-500/20 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-500/30"
                  >
                    {isKa ? 'Oodle-ის დაყენება →' : 'Configure Oodle →'}
                  </button>
                </div>
              )}
              {info.diagnosticReason && !info.requiresAesKey && (
                <div className="text-amber-300">{info.diagnosticReason}</div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Extraction & One-Click Import Bar */}
      {entries.length > 0 && (
        <div className="space-y-2.5 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => void handleSelectOutputDir()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-3 py-1.5 text-slate-200 hover:bg-[var(--qg-surface)]"
              >
                <HardDrive className="h-3.5 w-3.5 text-[var(--qg-accent)]" />
                <span className="max-w-[260px] truncate font-mono">
                  {outputDir || (isKa ? 'ამოღების საქაღალდის არჩევა' : 'Select Output Folder')}
                </span>
              </button>
              {outputDir && isDesktop && (
                <button
                  onClick={() => void handleShowInFolder(outputDir)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-2.5 py-1.5 text-[11px] text-slate-300 hover:bg-[var(--qg-surface)]"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>{isKa ? 'საქაღალდე' : 'Open Folder'}</span>
                </button>
              )}
              {diskSpace && diskSpace.totalBytes > 0 && (
                <span className="tabular-nums text-[11px] text-slate-400">
                  {isKa ? 'თავისუფალი ადგილი:' : 'Free space:'}{' '}
                  <strong className="text-slate-200">{formatBytes(diskSpace.freeBytes)}</strong>
                </span>
              )}
              <button
                onClick={selectLocalizableEntries}
                className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-2.5 py-1.5 text-[11px] font-medium text-sky-300 hover:bg-[var(--qg-surface)]"
              >
                {isKa ? 'ლოკალიზაციის მონიშვნა (.locres/.ttf)' : 'Select Localizable (.locres/.ttf)'}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => void handleExtractAndImport()}
                disabled={busy || selectedPaths.size === 0}
                className="rounded-lg bg-emerald-500 px-3 py-1.5 font-semibold text-[#101119] hover:bg-emerald-400 disabled:opacity-40"
              >
                {isKa
                  ? `ამოღება და პროექტში იმპორტი (${selectedPaths.size})`
                  : `Extract & Import (${selectedPaths.size})`}
              </button>
              <button
                onClick={() => void handleExtract(true)}
                disabled={busy || selectedPaths.size === 0}
                className="rounded-lg border border-[var(--qg-accent)]/50 bg-[var(--qg-accent)]/10 px-3 py-1.5 font-medium text-[var(--qg-accent)] hover:bg-[var(--qg-accent)]/20 disabled:opacity-40"
              >
                {isKa ? `მხოლოდ ამოღება (${selectedPaths.size})` : `Extract Only (${selectedPaths.size})`}
              </button>
              <button
                onClick={() => void handleExtract(false)}
                disabled={busy}
                className="rounded-lg bg-[var(--qg-accent)] px-3 py-1.5 font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-40"
              >
                {isKa ? 'სრული ამოღება' : 'Extract All'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--qg-elevated)] pt-2 text-[11px] text-slate-400">
            <span>
              {activeProject
                ? isKa
                  ? `იმპორტის მიზანი: ${activeProject.name}`
                  : `Import target: ${activeProject.name}`
                : isKa
                  ? 'აქტიური პროექტი არ არის — იმპორტისას შეიქმნება ახალი პროექტი არქივის სახელით.'
                  : 'No active project — Extract & Import will create a project from this archive.'}
            </span>
            <span className="text-slate-500">
              CLI: UnrealLocres{' '}
              <strong className={unrealLocres?.installed ? 'text-emerald-400' : 'text-slate-400'}>
                {unrealLocres?.installed ? 'OK' : '—'}
              </strong>{' '}
              · QartuUeHelper (CUE4Parse + UAssetAPI){' '}
              <strong className={ueHelper?.installed ? 'text-emerald-400' : 'text-slate-400'}>
                {ueHelper?.installed ? 'OK' : '—'}
              </strong>
            </span>
          </div>
        </div>
      )}

      {viewTab === 'compare' && (
        <section className="space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5">
          <div>
            <h2 className="text-sm font-semibold text-white">
              {isKa ? 'ორი .pak / .utoc არქივის შედარება (Base vs Mod/Patch)' : 'Compare Two Unreal Archives (Base Game vs Mod / Patch)'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {isKa
                ? 'წაიკითხავს მხოლოდ ინდექსს — არ ცვლის არცერთ ფაილს და არ ტვირთავს მთლიან არქივს მეხსიერებაში.'
                : 'Read-only index comparison between base game .pak and translation patch/mod .pak (never modifies either file).'}
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
              <div className="text-[11px] font-semibold uppercase text-slate-400">
                {isKa ? 'არქივი A (ორიგინალი თამაში)' : 'Archive A (Base Game)'}
              </div>
              <div className="flex gap-2">
                <input
                  value={comparePathA}
                  onChange={(e) => setComparePathA(e.target.value)}
                  placeholder="C:\Games\Game\Content\Paks\Game-Windows.pak"
                  className="w-full rounded border border-[var(--qg-border)] bg-[var(--qg-rail)] px-2.5 py-1.5 font-mono text-xs text-white"
                />
                <button
                  onClick={async () => {
                    const f = await window.qartuAPI?.selectArchiveFile();
                    if (f) setComparePathA(f);
                  }}
                  disabled={!isDesktop}
                  className="rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-3 text-xs text-slate-200 hover:bg-[var(--qg-elevated)] disabled:opacity-40"
                >
                  {isKa ? 'არჩევა' : 'Browse'}
                </button>
              </div>
              <input
                type="password"
                value={compareAesA}
                onChange={(e) => setCompareAesA(e.target.value)}
                placeholder="Optional AES-256 hex key A"
                className="w-full rounded border border-[var(--qg-border)] bg-[var(--qg-rail)] px-2.5 py-1 font-mono text-[11px] text-slate-300"
              />
            </div>

            <div className="space-y-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
              <div className="text-[11px] font-semibold uppercase text-[var(--qg-accent)]">
                {isKa ? 'არქივი B (პატჩი / მოდი / ქართული პაკეტი)' : 'Archive B (Patch / Mod / ~mods PAK)'}
              </div>
              <div className="flex gap-2">
                <input
                  value={comparePathB}
                  onChange={(e) => setComparePathB(e.target.value)}
                  placeholder="C:\Games\Game\Content\Paks\~mods\zzz_ka_P.pak"
                  className="w-full rounded border border-[var(--qg-border)] bg-[var(--qg-rail)] px-2.5 py-1.5 font-mono text-xs text-white"
                />
                <button
                  onClick={async () => {
                    const f = await window.qartuAPI?.selectArchiveFile();
                    if (f) setComparePathB(f);
                  }}
                  disabled={!isDesktop}
                  className="rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-3 text-xs text-slate-200 hover:bg-[var(--qg-elevated)] disabled:opacity-40"
                >
                  {isKa ? 'არჩევა' : 'Browse'}
                </button>
              </div>
              <input
                type="password"
                value={compareAesB}
                onChange={(e) => setCompareAesB(e.target.value)}
                placeholder="Optional AES-256 hex key B"
                className="w-full rounded border border-[var(--qg-border)] bg-[var(--qg-rail)] px-2.5 py-1 font-mono text-[11px] text-slate-300"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              onClick={() => void handleRunCompare()}
              disabled={!isDesktop || compareBusy || !comparePathA.trim() || !comparePathB.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-[var(--qg-accent)] px-4 py-2 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-40"
            >
              {compareBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitCompare className="h-3.5 w-3.5" />}
              <span>{isKa ? 'შედარების გაშვება' : 'Compare Archives'}</span>
            </button>

            {compareResult && (
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
                <span>A: <strong className="tabular-nums text-white">{compareResult.totalEntriesA.toLocaleString()}</strong></span>
                <span>B: <strong className="tabular-nums text-white">{compareResult.totalEntriesB.toLocaleString()}</strong></span>
                <span className="text-emerald-400">+{compareResult.added.length} Added</span>
                <span className="text-amber-300">{compareResult.replaced.length} Replaced</span>
                <span className="text-sky-300">{compareResult.localizationFiles.length} Localization</span>
                <span className="text-violet-300">{compareResult.fontFiles.length} Fonts</span>
              </div>
            )}
          </div>

          {compareResult && (
            <div className="space-y-3 border-t border-[var(--qg-elevated)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {(
                    [
                      ['added', `Added (${compareResult.added.length})`],
                      ['replaced', `Replaced (${compareResult.replaced.length})`],
                      ['localization', `Localization / Text (${compareResult.localizationFiles.length})`],
                      ['fonts', `Fonts (${compareResult.fontFiles.length})`],
                      ['base_only', `Base Only (${compareResult.unchangedCount.toLocaleString()})`],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setCompareFilter(id)}
                      className={`rounded-lg px-3 py-1.5 font-medium ${
                        compareFilter === id
                          ? 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)]'
                          : 'border border-[var(--qg-border)] bg-[var(--qg-canvas)] text-slate-300 hover:bg-[var(--qg-surface)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <input
                  value={compareSearch}
                  onChange={(e) => setCompareSearch(e.target.value)}
                  placeholder={isKa ? 'ფილტრი გზის მიხედვით...' : 'Filter diff paths...'}
                  className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-1.5 text-xs text-white"
                />
              </div>

              <div className="max-h-96 overflow-auto rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-[var(--qg-border)] bg-[var(--qg-rail)] text-[11px] uppercase text-slate-400">
                    <tr>
                      <th className="px-3 py-2">{isKa ? 'სტატუსი' : 'Status'}</th>
                      <th className="px-3 py-2">{isKa ? 'გზა არქივში' : 'Archive Path'}</th>
                      <th className="px-3 py-2">{isKa ? 'კატეგორია' : 'Category'}</th>
                      <th className="px-3 py-2 text-right">{isKa ? 'ზომა A / B' : 'Size A / B'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--qg-elevated)]">
                    {compareRows.slice(0, 400).map((row) => (
                      <tr key={`${row.status}:${row.path}`} className="hover:bg-[var(--qg-rail)]">
                        <td className="px-3 py-1.5">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                              row.status === 'added'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : row.status === 'replaced'
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-slate-700/40 text-slate-300'
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 font-mono text-[11px] text-slate-200">{row.path}</td>
                        <td className="px-3 py-1.5 font-mono text-[10px] text-slate-400">{row.category}</td>
                        <td className="px-3 py-1.5 text-right font-mono text-[11px] tabular-nums text-slate-400">
                          {row.sizeA ? formatBytes(row.sizeA) : '—'} / {row.sizeB ? formatBytes(row.sizeB) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Search, Filters & Paginated List (Browse Tab) */}
      {viewTab === 'browse' && (
      <div className="grid gap-4 lg:grid-cols-12">
        {entries.length > 0 && (
          <aside className="space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-4 lg:col-span-3">
            <div>
              <div className="mb-2 text-[11px] font-semibold uppercase text-slate-400">
                {isKa ? 'ფორმატები' : 'Extensions'}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => {
                    setExtFilter('all');
                    setPage(1);
                  }}
                  className={`rounded px-2 py-1 text-[11px] ${
                    extFilter === 'all' ? 'bg-[var(--qg-accent)] font-semibold text-[var(--qg-accent-contrast)]' : 'bg-[var(--qg-canvas)] text-slate-300 hover:bg-[var(--qg-surface)]'
                  }`}
                >
                  all ({entries.length.toLocaleString()})
                </button>
                {extensions.map(([ext, count]) => (
                  <button
                    key={ext}
                    onClick={() => {
                      setExtFilter(ext);
                      setPage(1);
                    }}
                    className={`rounded px-2 py-1 font-mono text-[11px] ${
                      extFilter === ext ? 'bg-[var(--qg-accent)] font-semibold text-[var(--qg-accent-contrast)]' : 'bg-[var(--qg-canvas)] text-slate-300 hover:bg-[var(--qg-surface)]'
                    }`}
                  >
                    {ext} ({count})
                  </button>
                ))}
              </div>
            </div>

            {topDirectories.length > 0 && (
              <div>
                <div className="mb-2 text-[11px] font-semibold uppercase text-slate-400">
                  {isKa ? 'საქაღალდეები' : 'Directories'}
                </div>
                <div className="max-h-72 space-y-0.5 overflow-y-auto pr-1 text-[11px]">
                  <button
                    onClick={() => {
                      setDirFilter('');
                      setPage(1);
                    }}
                    className={`flex w-full items-center justify-between rounded px-2 py-1 text-left ${
                      dirFilter === '' ? 'bg-[var(--qg-surface)] text-[var(--qg-accent)]' : 'text-slate-400 hover:bg-[var(--qg-rail)] hover:text-white'
                    }`}
                  >
                    <span>/</span>
                    <span className="tabular-nums">{entries.length}</span>
                  </button>
                  {topDirectories.map(([dir, count]) => (
                    <button
                      key={dir}
                      onClick={() => {
                        setDirFilter(dir);
                        setPage(1);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left ${
                        dirFilter === dir ? 'bg-[var(--qg-surface)] text-[var(--qg-accent)]' : 'text-slate-400 hover:bg-[var(--qg-rail)] hover:text-white'
                      }`}
                    >
                      <span className="truncate font-mono" title={dir}>
                        {dir}
                      </span>
                      <span className="shrink-0 tabular-nums text-slate-500">{count}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}

        <div className={entries.length > 0 ? 'lg:col-span-9' : 'lg:col-span-12'}>
          <div className="overflow-hidden rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--qg-border)] bg-[var(--qg-canvas)] px-4 py-2.5">
              <div className="relative min-w-[220px] flex-1">
                <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder={isKa ? 'ძებნა არქივის გზებში (.locres, .uasset, .ttf)...' : 'Search archive paths (.locres, .uasset, .ttf)...'}
                  className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-slate-500"
                />
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-400">
                <span className="tabular-nums">
                  {filteredEntries.length.toLocaleString()} {isKa ? 'შედეგი' : 'matches'}
                </span>
                <button
                  onClick={() => setShowLogs((v) => !v)}
                  className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                >
                  <Terminal className="h-3.5 w-3.5" />
                  <span>{isKa ? 'ლოგები' : 'Logs'}</span>
                </button>
              </div>
            </div>

            {entries.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <Archive className="mb-3 h-8 w-8 text-slate-600" />
                <div className="text-sm font-medium text-slate-200">
                  {isKa ? 'არქივი ჯერ არ არის გახსნილი' : 'No archive opened yet'}
                </div>
                <p className="mt-1 max-w-md text-xs text-slate-400">
                  {isKa
                    ? 'აირჩიეთ .pak, .utoc ან .ucas ფაილი პირდაპირ დისკიდან. QartuGame კითხულობს მხოლოდ ინდექსს და არასოდეს ტვირთავს მთლიან არქივს ოპერატიულ მეხსიერებაში.'
                    : 'Choose a .pak, .utoc, or .ucas archive directly from disk. QartuGame streams only the index and never loads the full archive into RAM.'}
                </p>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[var(--qg-border)] bg-[var(--qg-canvas)]/60 text-[11px] uppercase text-slate-400">
                      <tr>
                        <th className="w-10 px-4 py-2">
                          <button onClick={toggleSelectPage} className="text-slate-400 hover:text-white" aria-label="Select page">
                            {pageItems.length > 0 && pageItems.every((e) => selectedPaths.has(e.path)) ? (
                              <CheckSquare className="h-4 w-4 text-[var(--qg-accent)]" />
                            ) : (
                              <Square className="h-4 w-4" />
                            )}
                          </button>
                        </th>
                        <th className="px-2 py-2">{isKa ? 'ფაილი / შიდა გზა' : 'Filename / Internal Path'}</th>
                        <th className="w-40 px-2 py-2">{isKa ? 'კატეგორია' : 'Type'}</th>
                        <th className="w-24 px-2 py-2 text-right">{isKa ? 'ზომა' : 'Size'}</th>
                        <th className="w-24 px-4 py-2 text-right">{isKa ? 'სტატუსი' : 'Status'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--qg-elevated)]">
                      {pageItems.map((entry) => {
                        const checked = selectedPaths.has(entry.path);
                        const isExtracted = extractedSet.has(entry.path) || Boolean(entry.extracted);
                        const sz = entry.uncompressedSizeBytes ?? entry.sizeBytes;
                        return (
                          <tr
                            key={entry.path}
                            onClick={() => toggleSelect(entry.path)}
                            className={`cursor-pointer transition-colors ${checked ? 'bg-[var(--qg-accent)]/10' : 'hover:bg-[var(--qg-rail)]'}`}
                          >
                            <td className="px-4 py-1.5">
                              {checked ? <CheckSquare className="h-3.5 w-3.5 text-[var(--qg-accent)]" /> : <Square className="h-3.5 w-3.5 text-slate-600" />}
                            </td>
                            <td className="px-2 py-1.5">
                              <div className="font-mono text-[11px] text-white">{entry.name}</div>
                              <div className="truncate font-mono text-[10px] text-slate-500" title={entry.path}>{entry.path}</div>
                            </td>
                            <td className="px-2 py-1.5">
                              <span className="rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                                {(entry.resourceType ?? 'OTHER').replace('_RESOURCE', '')}
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono text-[11px] tabular-nums text-slate-400">
                              {sz ? formatBytes(sz) : entry.extension || '—'}
                            </td>
                            <td className="px-4 py-1.5 text-right text-[11px]">
                              {isExtracted ? (
                                <span className="inline-flex items-center gap-1 text-emerald-400">
                                  <CheckCircle2 className="h-3 w-3" />
                                  <span>{isKa ? 'ამოღებულია' : 'Extracted'}</span>
                                </span>
                              ) : (
                                <span className="text-slate-500">{isKa ? 'ინდექსში' : 'Indexed'}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-between border-t border-[var(--qg-border)] bg-[var(--qg-canvas)] px-4 py-2.5 text-xs text-slate-400">
                  <span className="tabular-nums">
                    {isKa ? 'გვერდი' : 'Page'} {safePage} / {totalPages}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={safePage <= 1}
                      className="rounded border border-[var(--qg-border)] p-1 hover:bg-[var(--qg-surface)] disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      disabled={safePage >= totalPages}
                      className="rounded border border-[var(--qg-border)] p-1 hover:bg-[var(--qg-surface)] disabled:opacity-40"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
      )}

      {showLogs && (
        <div className="grid gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4 font-mono text-[11px] lg:grid-cols-2">
          <div>
            <div className="mb-1 text-[10px] uppercase text-slate-500">stdout (tail)</div>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap text-slate-300">{stdoutTail || '—'}</pre>
          </div>
          <div>
            <div className="mb-1 text-[10px] uppercase text-slate-500">stderr (tail)</div>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap text-amber-300">{stderrTail || '—'}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
