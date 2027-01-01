import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileArchive,
  FolderOpen,
  FolderPlus,
  Hammer,
  PackageCheck,
  Play,
  RotateCcw,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  InlineNotice,
  Input,
  ModalShell,
  PageHeader,
  Panel,
  ProgressBar,
  Select,
  StatusText,
} from '../components/ui/Primitives';
import type {
  AudioAsset,
  BuildHistoryEntry,
  CultureActivationStrategy,
  GameExecutableCandidate,
  GameFontAsset,
  GameProject,
  InGameChecklistItem,
  InterfaceLang,
  ProjectBackupRecord,
  RestorePoint,
  TranslationEntry,
  UserFontItem,
} from '../shared/types';
import {
  buildLocalizationOutputPreview,
  computeFontCompatibility,
  computeFontCoveragePct,
  detectAllSourceCultures,
  detectLocalizationTargetsFromEntries,
  diagnoseFontRendering,
  diagnoseLocalizationActivation,
  parseCultureList,
  resolveTargetUeModsDir,
} from '../shared/localizationDiagnostics';
import { writeLocresOptimizedV3 } from '../shared/parsers/locresParser';
import { computeAuthoritativeProjectStats } from '../shared/projectStats';
import { exportTranslationsToCsv, exportTranslationsToPo, triggerFileDownload } from '../shared/fileFormats';

interface BuildTestViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  project: GameProject | null;
  entries: TranslationEntry[];
  fonts: GameFontAsset[];
  userFonts?: UserFontItem[];
  audioAssets: AudioAsset[];
  builds: BuildHistoryEntry[];
  restorePoints: RestorePoint[];
  checklist: InGameChecklistItem[];
  requireInstallConfirmation: boolean;
  onRecordBuild: (
    build: BuildHistoryEntry,
    restorePoint?: RestorePoint,
    backup?: ProjectBackupRecord | null,
  ) => void;
  onRestoreOriginal: (restorePointId: string) => void;
  onUpdateProject?: (projectId: string, patch: Partial<GameProject>) => void;
  onOpenTestBuild?: () => void;
  onToggleChecklist: (id: string) => void;
  onOpenWizard: () => void;
  onJumpToEntry: (entryId: string) => void;
  onShowErrors: () => void;
  onNavigateToFonts: () => void;
}

type BuildFormat = 'locres' | 'po' | 'csv' | 'json' | 'pak' | 'unity';

function downloadBytes(filename: string, bytes: Uint8Array, mime: string) {
  const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function BuildTestView({
  lang,
  isDesktop,
  project,
  entries,
  fonts,
  userFonts = [],
  audioAssets,
  builds,
  restorePoints,
  checklist,
  requireInstallConfirmation,
  onRecordBuild,
  onRestoreOriginal,
  onUpdateProject,
  onOpenTestBuild,
  onToggleChecklist,
  onOpenWizard,
  onJumpToEntry,
  onShowErrors,
  onNavigateToFonts,
}: BuildTestViewProps) {
  const isKa = lang === 'ka';
  const [format, setFormat] = useState<BuildFormat>(() =>
    project?.engine === 'Unity'
      ? 'unity'
      : isDesktop && project && (project.engine === 'UE4' || project.engine === 'UE5' || project.archiveFormats.includes('.pak'))
        ? 'pak'
        : 'locres',
  );
  const [cultureStrategy, setCultureStrategy] = useState<CultureActivationStrategy>('override_all');
  const [overrideCulture, setOverrideCulture] = useState<string>('en');
  const [targetModsDir, setTargetModsDir] = useState<string>(() => resolveTargetUeModsDir(project));
  const [buildMsg, setBuildMsg] = useState<string | null>(null);
  const [buildMsgTone, setBuildMsgTone] = useState<'info' | 'warning' | 'error'>('info');
  const [exportingDiag, setExportingDiag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [confirmInstallBuildId, setConfirmInstallBuildId] = useState<string | null>(null);
  const [confirmBuildInGame, setConfirmBuildInGame] = useState(false);
  const [executables, setExecutables] = useState<GameExecutableCandidate[]>([]);
  const [selectedExe, setSelectedExe] = useState<string>('');

  useEffect(() => {
    if (!project) return;
    if (project.engine === 'Unity') {
      setFormat('unity');
    } else if (isDesktop && (project.engine === 'UE4' || project.engine === 'UE5' || project.archiveFormats.includes('.pak'))) {
      setFormat('pak');
    }
    const detectedAll = detectAllSourceCultures(entries, project.targetLanguage || 'ka', 'en');
    setOverrideCulture(detectedAll.join(', '));
    setTargetModsDir(resolveTargetUeModsDir(project));
    setSelectedExe(project.launchExecutablePath || '');
    if (isDesktop && window.qartuAPI?.detectGameExecutables && project.gameDir) {
      void window.qartuAPI
        .detectGameExecutables(project.gameDir)
        .then((list) => {
          setExecutables(list);
          if (!project.launchExecutablePath && list[0]) {
            setSelectedExe(list[0].filePath);
          }
        })
        .catch(() => setExecutables([]));
    }
    // Only reset format/culture defaults when switching project
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, isDesktop]);

  if (!project) {
    return (
      <div className="mx-auto max-w-[960px] p-8">
        <EmptyState
          icon={<FolderPlus className="h-5 w-5" />}
          title={isKa ? 'პაჩის ასაგებად აირჩიეთ პროექტი' : 'Select or import a project to build a patch'}
          description={
            isKa
              ? 'დაამატეთ ან აირჩიეთ თამაშის პროექტი .pak / .locres პაჩების აგებისა და თამაშში ტესტირებისთვის.'
              : 'Import or select a game project to compile Unreal Engine localization packages and test them in-game.'
          }
          action={
            <Button variant="primary" onClick={onOpenWizard}>
              {isKa ? 'თამაშის / ფაილის დამატება' : 'Add Game / File'}
            </Button>
          }
        />
      </div>
    );
  }

  const authoritativeStats = computeAuthoritativeProjectStats(entries, fonts, audioAssets);
  const totalStrings = authoritativeStats.totalStrings;
  const translatedStrings = authoritativeStats.translatedStrings;
  const textCoveragePct = totalStrings > 0 ? Math.round((translatedStrings / totalStrings) * 100) : 0;

  const fontCoveragePct = computeFontCoveragePct(fonts, userFonts);

  const audioCoveragePct =
    audioAssets.length > 0
      ? Math.round((audioAssets.filter((a) => a.status === 'recorded').length / audioAssets.length) * 100)
      : null;

  const blockingEntries = entries.filter((e) => {
    const hasErrorIssue = e.validationWarnings.some((w) => w.severity === 'error');
    const markedTranslatedEmpty =
      (e.status === 'translated' || e.status === 'verified') && !e.translatedText.trim();
    return hasErrorIssue || markedTranslatedEmpty;
  });
  const warningEntries = entries.filter(
    (e) =>
      !e.validationWarnings.some((w) => w.severity === 'error') &&
      e.validationWarnings.some((w) => w.severity === 'warning'),
  );
  const missingGlyphFonts = fonts.filter(
    (f) => !f.hasGeorgianGlyphs && !f.replacementFontId && computeFontCompatibility(f) !== 'unsupported',
  );
  const buildBlocked = blockingEntries.length > 0 || entries.length === 0;
  const activeRestore = restorePoints.find((rp) => rp.projectId === project.id && rp.active) ?? null;

  const georgianCount = authoritativeStats.georgianValidatedStrings;
  const detectedTargets = detectLocalizationTargetsFromEntries(
    entries,
    undefined,
    overrideCulture || 'en',
  );
  const primaryDetectedTarget = detectedTargets.find((t) => !t.isEngineResource) ?? detectedTargets[0];
  const latestBuild = builds[0] ?? null;
  const liveLocalizationDiag =
    latestBuild?.localizationDiagnosis ??
    diagnoseLocalizationActivation({
      project,
      targetCulture: project.targetLanguage || 'ka',
      locresBytesWritten: entries.length > 0 ? 128 : 0,
      locresEntriesWritten: entries.length,
      georgianEntriesCount: georgianCount,
      fonts,
      projectRootPrefix:
        primaryDetectedTarget && primaryDetectedTarget.projectRoot !== 'Engine'
          ? primaryDetectedTarget.projectRoot
          : undefined,
      localizationTargetName: primaryDetectedTarget?.targetName || 'Game',
      cultureActivationStrategy: cultureStrategy,
      overrideCulture: overrideCulture || 'en',
    });
  const liveFontDiag =
    latestBuild?.fontDiagnosis ??
    diagnoseFontRendering({
      fonts,
      userFonts,
      dryRun: true,
    });
  const resolvedModsTarget = targetModsDir.trim() || resolveTargetUeModsDir(project);
  const canBuildInGameFolder =
    isDesktop &&
    !project.antiCheatDetected &&
    Boolean(window.qartuAPI?.buildAndInstallPatch) &&
    (Boolean(resolvedModsTarget) || Boolean(project.patchInstallPath) || (Boolean(project.gameDir) && (format === 'pak' || format === 'locres')));

  const handleBrowseModsDir = async () => {
    if (!isDesktop || !window.qartuAPI?.selectOutputDirectory) return;
    const chosen = await window.qartuAPI.selectOutputDirectory();
    if (chosen) {
      setTargetModsDir(chosen);
      onUpdateProject?.(project.id, { patchInstallPath: chosen });
    }
  };

  const buildFileInBrowser = (dryRun: boolean) => {
    const safeName = project.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    const now = new Date().toISOString();
    let sizeBytes = 0;
    let fileName = '';

    if (format === 'locres') {
      const bytes = writeLocresOptimizedV3(
        entries.map((e) => ({
          namespace: e.namespace ?? '',
          key: e.sourceKey,
          value: e.translatedText.trim() || e.sourceText,
          sourceStringHash: e.sourceHash ?? 0,
          sourceText: e.sourceText,
        })),
      );
      sizeBytes = bytes.byteLength;
      fileName = `${safeName}_${project.targetLanguage}.locres`;
      if (!dryRun) downloadBytes(fileName, bytes, 'application/octet-stream');
    } else if (format === 'po') {
      const text = exportTranslationsToPo(entries, project.name);
      sizeBytes = new TextEncoder().encode(text).byteLength;
      fileName = `${safeName}_${project.targetLanguage}.po`;
      if (!dryRun) triggerFileDownload(fileName, text, 'text/x-gettext-translation;charset=utf-8');
    } else if (format === 'csv') {
      const text = exportTranslationsToCsv(entries);
      sizeBytes = new TextEncoder().encode(text).byteLength;
      fileName = `${safeName}_${project.targetLanguage}.csv`;
      if (!dryRun) triggerFileDownload(fileName, text, 'text/csv;charset=utf-8');
    } else {
      const payload = JSON.stringify(
        {
          project: project.name,
          targetLanguage: project.targetLanguage,
          generatedAt: now,
          entries: entries.map((e) => ({
            namespace: e.namespace,
            key: e.sourceKey,
            sourceText: e.sourceText,
            translatedText: e.translatedText || e.sourceText,
          })),
        },
        null,
        2,
      );
      sizeBytes = new TextEncoder().encode(payload).byteLength;
      fileName = `${safeName}_${project.targetLanguage}.json`;
      if (!dryRun) triggerFileDownload(fileName, payload, 'application/json');
    }

    const locDiag = diagnoseLocalizationActivation({
      project,
      targetCulture: project.targetLanguage || 'ka',
      locresBytesWritten: sizeBytes,
      locresEntriesWritten: entries.length,
      georgianEntriesCount: georgianCount,
      fonts,
      projectRootPrefix:
        primaryDetectedTarget && primaryDetectedTarget.projectRoot !== 'Engine'
          ? primaryDetectedTarget.projectRoot
          : undefined,
      localizationTargetName: primaryDetectedTarget?.targetName || 'Game',
      cultureActivationStrategy: cultureStrategy,
      overrideCulture: overrideCulture || 'en',
    });
    const fntDiag = diagnoseFontRendering({
      fonts,
      userFonts,
      dryRun,
    });

    const newBuild: BuildHistoryEntry = {
      id: `bld_${Date.now()}`,
      projectId: project.id,
      version: `1.0.${builds.length + 1}`,
      builtAt: now,
      outputPath: dryRun ? `dry-run://${fileName}` : `download://${fileName}`,
      sizeBytes,
      dryRun,
      textCoveragePct,
      fontCoveragePct,
      audioCoveragePct,
      status: 'success',
      filesCreated: [fileName],
      warnings: [
        ...(isDesktop
          ? []
          : [
              isKa
                ? 'ბრაუზერის რეჟიმი: ფაილი რეალურად დაგენერირდა და ჩამოიტვირთა. ფონტების .pak ჩაშენება და SHA-256 აღდგენის წერტილი სრულდება Windows დესკტოპ აპში.'
                : 'Browser mode: real file compiled and downloaded. Font .pak embedding and SHA-256 backup run in the Windows desktop app.',
            ]),
        ...(isKa ? locDiag.issuesKa : locDiag.issuesEn),
        ...(isKa ? fntDiag.warningsKa : fntDiag.warningsEn),
      ],
      outputFormat: format,
      localizationDiagnosis: locDiag,
      fontDiagnosis: fntDiag,
    };
    onRecordBuild(newBuild);
    setBuildMsg(
      dryRun
        ? isKa
          ? `ვალიდაცია (Dry Run) წარმატებით დასრულდა: ${fileName} (${(sizeBytes / 1024).toFixed(1)} KB).`
          : `Dry Run validated: ${fileName} (${(sizeBytes / 1024).toFixed(1)} KB).`
        : isKa
          ? `რეალური ფაილი აიგო და ჩამოიტვირთა: ${fileName} (${(sizeBytes / 1024).toFixed(1)} KB).`
          : `Real patch file built and downloaded: ${fileName} (${(sizeBytes / 1024).toFixed(1)} KB).`,
    );
  };

  const handleRunBuild = async (dryRun: boolean) => {
    if (entries.length === 0) {
      setBuildMsg(isKa ? 'პროექტში არ არის სტრიქონები ასაგებად.' : 'No strings available to build.');
      return;
    }
    if (!dryRun && blockingEntries.length > 0) {
      setBuildMsg(
        isKa
          ? `აგება დაბლოკილია: ${blockingEntries.length} სტრიქონშია კრიტიკული შეცდომა. გამოიყენეთ „გასწორება →“ ბმულები ქვემოთ.`
          : `Build blocked: ${blockingEntries.length} entry(ies) have blocking errors. Use the Fix links below first.`,
      );
      return;
    }

    setBusy(true);
    setBuildMsg(null);
    try {
      if (isDesktop && window.qartuAPI) {
        const entry = await window.qartuAPI.buildPatch(project.id, entries, format, dryRun, {
          targetModsDir: resolvedModsTarget,
          cultureActivationStrategy: cultureStrategy,
          overrideCulture: overrideCulture.trim() || 'en',
        });
        onRecordBuild(entry);
        const failed = entry.status === 'blocked' || (entry.validationFailureReasons?.length ?? 0) > 0;
        setBuildMsgTone(failed ? 'error' : 'info');
        setBuildMsg(
          failed
            ? isKa
              ? `აგების ვალიდაცია ვერ გავიდა: ${(entry.validationFailureReasons?.length ? entry.validationFailureReasons : entry.warnings.slice(0, 6)).join(' | ')}`
              : `Build validation failed: ${(entry.validationFailureReasons?.length ? entry.validationFailureReasons : entry.warnings.slice(0, 6)).join(' | ')}`
            : dryRun
              ? isKa ? `Dry Run დასრულდა: ${entry.outputPath}` : `Dry Run complete: ${entry.outputPath}`
              : isKa ? `პაჩი აგებულია დისკზე: ${entry.outputPath}` : `Patch built on disk: ${entry.outputPath}`,
        );
      } else {
        buildFileInBrowser(dryRun);
      }
    } catch (err) {
      setBuildMsgTone('error');
      setBuildMsg(err instanceof Error ? err.message : 'Build failed');
    } finally {
      setBusy(false);
    }
  };

  const formatBuildLogText = (target?: BuildHistoryEntry): string => {
    const lines: string[] = [
      `QartuGame Build Diagnostic Log`,
      `Project: ${project.name} (${project.id})`,
      `Engine: ${project.engine} ${project.engineVersion ?? ''}`.trim(),
      `Timestamp: ${new Date().toISOString()}`,
    ];
    if (buildMsg) lines.push(`Message: ${buildMsg}`);
    if (target) {
      lines.push(`Build ID: ${target.id}`);
      lines.push(`Status: ${target.status}`);
      lines.push(`Format: ${target.outputFormat}`);
      lines.push(`Size: ${target.sizeBytes} bytes`);
      lines.push(`Output: ${target.outputPath}`);
      if (target.validationFailureReasons?.length) {
        lines.push('Validation Failure Reasons:');
        for (const r of target.validationFailureReasons) lines.push(`  - ${r}`);
      }
      if (target.warnings.length) {
        lines.push('Warnings:');
        for (const w of target.warnings) lines.push(`  - ${w}`);
      }
    }
    return lines.join('\n');
  };

  const handleCopyBuildLog = async (target?: BuildHistoryEntry) => {
    try {
      await navigator.clipboard.writeText(formatBuildLogText(target));
      setBuildMsgTone('info');
      setBuildMsg(isKa ? 'აგების ლოგი დაკოპირდა.' : 'Build log copied to clipboard.');
    } catch {
      // Clipboard API unavailable in restricted context
    }
  };

  const handleSaveBuildLog = (target?: BuildHistoryEntry) => {
    const safeName = (project.name || 'game').replace(/[^a-zA-Z0-9_-]+/g, '_');
    triggerFileDownload(`qartugame_build_log_${safeName}_${Date.now()}.txt`, formatBuildLogText(target), 'text/plain;charset=utf-8');
  };

  const handleExportDiagZip = async () => {
    if (!isDesktop || !window.qartuAPI?.diagExportZip) return;
    setExportingDiag(true);
    try {
      const res = await window.qartuAPI.diagExportZip(project.id);
      if (res?.filePath) {
        setBuildMsgTone('info');
        setBuildMsg(
          isKa
            ? `სრული დიაგნოსტიკური ZIP შეინახა: ${res.filePath}`
            : `Full diagnostic ZIP saved: ${res.filePath}`,
        );
      }
    } catch (err) {
      setBuildMsgTone('error');
      setBuildMsg(err instanceof Error ? err.message : 'Diagnostic export failed.');
    } finally {
      setExportingDiag(false);
    }
  };

  const handleBuildInGameFolder = async () => {
    if (!isDesktop || !window.qartuAPI?.buildAndInstallPatch) return;
    if (entries.length === 0) {
      setBuildMsgTone('warning');
      setBuildMsg(isKa ? 'პროექტში არ არის სტრიქონები ასაგებად.' : 'No strings available to build.');
      return;
    }
    if (blockingEntries.length > 0) {
      setBuildMsgTone('error');
      setBuildMsg(
        isKa
          ? `აგება დაბლოკილია: ${blockingEntries.length} სტრიქონშია კრიტიკული შეცდომა.`
          : `Build blocked: ${blockingEntries.length} entry(ies) have blocking errors.`,
      );
      return;
    }
    setBusy(true);
    setConfirmBuildInGame(false);
    setBuildMsg(null);
    setBuildMsgTone('info');
    try {
      const targetDir = resolvedModsTarget;
      onUpdateProject?.(project.id, { patchInstallPath: targetDir });
      const res = await window.qartuAPI.buildAndInstallPatch({
        projectId: project.id,
        entries,
        format,
        options: {
          deployToGame: true,
          targetModsDir: targetDir,
          cultureActivationStrategy: cultureStrategy,
          overrideCulture: overrideCulture.trim() || 'en',
        },
      });
      onRecordBuild(res.build, res.restorePoint, res.backupCreated);
      if (res.installed) {
        const copiedList =
          res.build.installedFiles && res.build.installedFiles.length > 0
            ? res.build.installedFiles.map((f) => f.split(/[\\/]/).pop() || f).join(', ')
            : res.build.filesCreated.join(', ');
        const destDir = res.build.installedModsDir || targetDir;
        setBuildMsgTone('info');
        setBuildMsg(
          isKa
            ? `პაჩი აიგო და დაკოპირდა (${copiedList}) → ${destDir} (SHA-256 აღდგენის წერტილით).`
            : `Built & copied (${copiedList}) → ${destDir} with SHA-256 restore point.`,
        );
      } else {
        setBuildMsgTone(res.build.status === 'blocked' ? 'error' : 'warning');
        setBuildMsg(
          res.error ??
            (isKa ? 'პაჩი აიგო, მაგრამ ~mods საქაღალდეში ვერ ჩაიწერა.' : 'Built patch, but deployment to ~mods folder failed.'),
        );
      }
    } catch (err) {
      setBuildMsgTone('error');
      setBuildMsg(err instanceof Error ? err.message : 'Build & Install failed');
    } finally {
      setBusy(false);
    }
  };

  const handleInstallBuild = async (buildId: string) => {
    if (!isDesktop || !window.qartuAPI) return;
    setBusy(true);
    setConfirmInstallBuildId(null);
    try {
      const res = await window.qartuAPI.installPatch(project.id, buildId);
      if (res.installed && res.restorePoint) {
        const matching = builds.find((b) => b.id === buildId);
        if (matching) onRecordBuild(matching, res.restorePoint);
        setBuildMsg(
          isKa ? 'პაჩი უსაფრთხოდ დაყენდა SHA-256 აღდგენის წერტილით.' : 'Patch installed safely with SHA-256 restore point.',
        );
      } else {
        setBuildMsg(res.error ?? (isKa ? 'დაყენება ვერ მოხერხდა.' : 'Installation failed.'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    if (!activeRestore) return;
    if (isDesktop && window.qartuAPI) {
      setBusy(true);
      try {
        const res = await window.qartuAPI.restoreOriginalGame(project.id, activeRestore.id);
        if (res.restored) {
          onRestoreOriginal(activeRestore.id);
          setBuildMsg(
            isKa
              ? `აღდგენა დასრულდა (წაიშალა: ${res.filesRemoved}, აღდგა: ${res.filesRestored}).`
              : `Restore complete (removed: ${res.filesRemoved}, restored: ${res.filesRestored}).`,
          );
        } else {
          setBuildMsg(res.error ?? 'Restore failed.');
        }
      } finally {
        setBusy(false);
      }
      return;
    }
    onRestoreOriginal(activeRestore.id);
  };

  const handleBrowseExe = async () => {
    if (!isDesktop || !window.qartuAPI?.selectGameExecutable || !project) return;
    const chosen = await window.qartuAPI.selectGameExecutable(project.gameDir);
    if (chosen) {
      setSelectedExe(chosen);
      onUpdateProject?.(project.id, { launchExecutablePath: chosen });
    }
  };

  const handleLaunchGame = async () => {
    if (!isDesktop || !window.qartuAPI?.launchGameExecutable || !project) return;
    setLaunching(true);
    setBuildMsg(null);
    try {
      const res = await window.qartuAPI.launchGameExecutable({
        projectId: project.id,
        executablePath: selectedExe || undefined,
      });
      if (res.launched) {
        if (res.executablePath) {
          onUpdateProject?.(project.id, { launchExecutablePath: res.executablePath });
        }
        setBuildMsg(
          res.patchActive
            ? isKa
              ? `თამაში გაეშვა (${res.executablePath}) · ქართული პაჩი დადასტურებულია.`
              : `Game launched (${res.executablePath}) · Active Georgian patch verified.`
            : isKa
              ? `თამაში გაეშვა (${res.executablePath}) · გაითვალისწინეთ: პაჩი ჯერ არ არის დაყენებული თამაშის საქაღალდეში.`
              : `Game launched (${res.executablePath}) · Note: no active patch detected in game directory yet.`,
        );
      } else {
        setBuildMsg(res.error ?? (isKa ? 'თამაშის გაშვება ვერ მოხერხდა.' : 'Could not launch game executable.'));
      }
    } finally {
      setLaunching(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-6 lg:p-8">
      <PageHeader
        title={isKa ? 'პაჩის აგება, ტესტი და გაშვება' : 'Build Center & Game Launch'}
        subtitle={`${project.name} · ${project.engine} ${project.engineVersion}${
          project.patchInstallPath ? ` · ${project.patchInstallPath}` : ''
        }`}
        actions={
          onOpenTestBuild && (
            <Button
              type="button"
              variant="subtle"
              size="sm"
              leftIcon={<Hammer className="h-3.5 w-3.5" />}
              onClick={onOpenTestBuild}
            >
              {isKa ? 'ტესტ ბილდის შექმნა (ნებისმიერ ეტაპზე)' : 'Create Test Build (Any Stage)'}
            </Button>
          )
        }
      />

      {/* Coverage Strip */}
      <Panel className="grid grid-cols-1 divide-y divide-[var(--qg-border)] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="space-y-2 p-5">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
            <span>{isKa ? 'ტექსტის დაფარვა' : 'Text Coverage'}</span>
            <span className="font-mono text-xs tabular-nums text-[var(--qg-accent-soft)]">{textCoveragePct}%</span>
          </div>
          <ProgressBar value={textCoveragePct} tone="accent" />
          <div className="text-[11px] tabular-nums text-[var(--qg-text-secondary)]">
            {translatedStrings} / {totalStrings} {isKa ? 'სტრიქონი' : 'strings'}
          </div>
        </div>
        <div className="space-y-2 p-5">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
            <span>{isKa ? 'ფონტების დაფარვა' : 'Font Coverage'}</span>
            <span className="font-mono text-xs tabular-nums text-[var(--qg-text)]">
              {fontCoveragePct === null ? 'N/A' : `${fontCoveragePct}%`}
            </span>
          </div>
          <ProgressBar value={fontCoveragePct ?? 0} tone={fontCoveragePct === 100 ? 'success' : 'warning'} />
          <div className="text-[11px] tabular-nums text-[var(--qg-text-secondary)]">
            {fontCoveragePct === null
              ? isKa ? 'არ არის იმპორტირებული' : 'None imported'
              : `${fonts.length} ${isKa ? 'ფონტი' : 'font(s)'}`}
          </div>
        </div>
        <div className="space-y-2 p-5">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
            <span>{isKa ? 'აუდიოს დაფარვა' : 'Audio Coverage'}</span>
            <span className="font-mono text-xs tabular-nums text-[var(--qg-text)]">
              {audioCoveragePct === null ? 'N/A' : `${audioCoveragePct}%`}
            </span>
          </div>
          <ProgressBar value={audioCoveragePct ?? 0} tone={audioCoveragePct === 100 ? 'success' : 'accent'} />
          <div className="text-[11px] tabular-nums text-[var(--qg-text-secondary)]">
            {audioCoveragePct === null
              ? isKa ? 'ტექსტური პაჩი' : 'Text-only patch'
              : `${audioAssets.length} ${isKa ? 'კლიპი' : 'clip(s)'}`}
          </div>
        </div>
      </Panel>

      {/* Strict Pre-Build Validation Gate */}
      <InlineNotice
        tone={
          blockingEntries.length > 0
            ? 'error'
            : warningEntries.length > 0 || missingGlyphFonts.length > 0 || entries.length === 0
              ? 'warning'
              : 'success'
        }
        title={
          blockingEntries.length > 0
            ? isKa
              ? `პრე-აგების ვალიდაცია ჩავარდა — ${blockingEntries.length} ბლოკირების შეცდომა`
              : `Pre-Build Validation Failed — ${blockingEntries.length} Blocking Error(s)`
            : entries.length === 0
              ? isKa
                ? 'სტრიქონები ჯერ არ არის იმპორტირებული'
                : 'No entries imported yet'
              : isKa
                ? 'პრე-აგების ვალიდაცია გავლილია (კრიტიკული შეცდომები არ არის)'
                : 'Pre-Build Validation Passed (0 blocking errors)'
        }
        action={
          blockingEntries.length > 0 ? (
            <Button size="xs" variant="danger" onClick={onShowErrors}>
              {isKa ? 'ყველა შეცდომის ჩვენება →' : 'Show All Errors →'}
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-2.5">
          {blockingEntries.length > 0 && (
            <div className="mt-1 divide-y divide-[var(--qg-error)]/20 rounded-lg border border-[var(--qg-error)]/25 bg-[var(--qg-canvas)]">
              {blockingEntries.slice(0, 12).map((entry) => {
                const firstErr = entry.validationWarnings.find((w) => w.severity === 'error');
                const reason = firstErr
                  ? isKa
                    ? firstErr.messageKa
                    : firstErr.messageEn
                  : isKa
                    ? 'მონიშნულია ნათარგმნად, მაგრამ ტექსტი ცარიელია.'
                    : 'Marked translated/verified with empty translation text.';
                return (
                  <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-[var(--qg-text)]">{entry.sourceKey}</span>
                        <span className="text-[10px] text-[var(--qg-text-muted)]">{entry.namespace}</span>
                      </div>
                      <div className="truncate text-[11px] text-[var(--qg-error)]">{reason}</div>
                    </div>
                    <Button size="xs" variant="danger" onClick={() => onJumpToEntry(entry.id)}>
                      {isKa ? 'გასწორება →' : 'Fix →'}
                    </Button>
                  </div>
                );
              })}
              {blockingEntries.length > 12 && (
                <div className="px-3 py-1.5 text-[11px] text-[var(--qg-error)]">
                  {isKa
                    ? `...და კიდევ ${blockingEntries.length - 12} შეცდომა.`
                    : `...and ${blockingEntries.length - 12} more blocking error(s).`}
                </div>
              )}
            </div>
          )}

          {(warningEntries.length > 0 || missingGlyphFonts.length > 0) && (
            <div className="flex flex-wrap items-center gap-4 text-[11px]">
              {warningEntries.length > 0 && (
                <span>
                  {isKa
                    ? `${warningEntries.length} გაფრთხილება (არ ბლოკავს აგებას)`
                    : `${warningEntries.length} warning(s) (non-blocking)`}
                </span>
              )}
              {missingGlyphFonts.length > 0 && (
                <button
                  type="button"
                  onClick={onNavigateToFonts}
                  className="font-medium text-[var(--qg-warning)] underline underline-offset-2 hover:text-[var(--qg-text)]"
                >
                  {isKa
                    ? `${missingGlyphFonts.length} ფონტს აკლია ქართული სიმბოლოები — გახსენით ფონტები →`
                    : `${missingGlyphFonts.length} font(s) missing Georgian glyphs — Review Fonts →`}
                </button>
              )}
            </div>
          )}
        </div>
      </InlineNotice>

      {project.antiCheatDetected && (
        <InlineNotice
          tone="warning"
          title={isKa ? `აღმოჩენილია ${project.antiCheatName}` : `${project.antiCheatName} Detected`}
        >
          {isKa
            ? 'თამაშში ავტომატური დაყენება გამორთულია. QartuGame არ უვლის გვერდს anti-cheat ან DRM სისტემებს.'
            : 'Automatic installation is disabled to respect game integrity. QartuGame never bypasses anti-cheat or DRM.'}
        </InlineNotice>
      )}

      {(project.buildStrategy || project.adaptivePlan?.buildStrategy) && (() => {
        const bs = project.buildStrategy ?? project.adaptivePlan!.buildStrategy!;
        return (
          <Panel className="space-y-2.5 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--qg-border)] pb-2">
              <div className="font-semibold text-[var(--qg-text)]">
                {isKa
                  ? 'ავტომატურად ამოცნობილი Unreal Engine სტრატეგია'
                  : 'Auto-Detected Unreal Engine Strategy'}
              </div>
              <span className="font-mono text-[10px] uppercase text-[var(--qg-accent-soft)]">
                {bs.archetype} · {bs.detectedEngineRange}
              </span>
            </div>
            <div className="grid gap-2 text-[11px] sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'კონტეინერი' : 'Container'}</div>
                <div className="font-mono text-[var(--qg-text)]">
                  {bs.containerMode}
                  {bs.hasIoStore ? ` (retoc ${bs.recommendedRetocVersion ?? 'UE5'})` : ''}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'ვერსიები' : 'Versions'}</div>
                <div className="font-mono text-[var(--qg-text)]">
                  PAK {bs.recommendedPakVersion} · LocRes v{bs.recommendedLocresVersion}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--qg-text-muted)]">Mount / Naming</div>
                <div className="truncate font-mono text-[var(--qg-text)]" title={bs.recommendedPakFileNamePattern}>
                  {bs.mountPoint} · {bs.pakNamingMode}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'სამიზნე საქაღალდე' : 'Install Path'}</div>
                <div className="truncate font-mono text-[var(--qg-text)]" title={bs.recommendedInstallSubdir}>
                  {bs.recommendedInstallSubdir}
                </div>
              </div>
            </div>
            {bs.alternativeInstallSubdirs.length > 0 && (
              <div className="text-[10px] text-[var(--qg-text-muted)]">
                {isKa ? 'ალტერნატიული გზები:' : 'Alternative paths:'}{' '}
                <span className="font-mono">{bs.alternativeInstallSubdirs.join(' · ')}</span>
              </div>
            )}
            {bs.blockers.map((b, i) => (
              <div key={`b-${i}`} className="rounded border border-[var(--qg-error)]/40 bg-[var(--qg-error)]/10 px-2.5 py-1.5 text-[11px] text-[var(--qg-error)]">
                • {b}
              </div>
            ))}
            {bs.notes.map((n, i) => (
              <div key={`n-${i}`} className="text-[11px] text-[var(--qg-warning)]">
                • {n}
              </div>
            ))}
          </Panel>
        );
      })()}

      {/* Format Selector, Culture Activation & Real Actions */}
      <Panel className="space-y-4 p-5">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--qg-text-secondary)]">
              {isKa ? 'პაჩის ფორმატი' : 'Patch Format'}
            </label>
            <Select value={format} onChange={(e) => setFormat(e.target.value as BuildFormat)}>
              {project?.engine === 'Unity' && <option value="unity">Unity Native Package (Assets / Bundle / Tables)</option>}
              {isDesktop && project?.engine !== 'Unity' && <option value="pak">Unreal Mod .pak (~mods via RePak)</option>}
              <option value="locres">Unreal Binary .locres (UE5 v3 CityHash64)</option>
              <option value="po">Gettext .po (UTF-8)</option>
              <option value="csv">Spreadsheet .csv (Formula-safe)</option>
              <option value="json">Structured .json</option>
            </Select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--qg-text-secondary)]">
              {isKa ? 'კულტურის აქტივაცია (UE)' : 'Culture Activation (UE)'}
            </label>
            <Select
              value={cultureStrategy}
              onChange={(e) => setCultureStrategy(e.target.value as CultureActivationStrategy)}
            >
              <option value="override_all">
                {isKa
                  ? `ყველა არსებული ენის ჩანაცვლება (${overrideCulture || 'en'}) — რეკომენდებული`
                  : `Override All Game Cultures (${overrideCulture || 'en'}) — Recommended`}
              </option>
              <option value="selected_cultures">
                {isKa ? `არჩეული კულტურები (${overrideCulture || 'en'})` : `Select Culture Slots (${overrideCulture || 'en'})`}
              </option>
              <option value="override_existing">
                {isKa
                  ? `ერთი ენის ჩანაცვლება (${(overrideCulture || 'en').split(/[,;\s]+/)[0]})`
                  : `Override Single Culture (${(overrideCulture || 'en').split(/[,;\s]+/)[0]})`}
              </option>
              <option value="both">
                {isKa ? `ჩანაცვლება + ${project.targetLanguage || 'ka'}` : `Override + ${project.targetLanguage || 'ka'}`}
              </option>
              <option value="new_culture">
                {isKa ? `ახალი კულტურა (${project.targetLanguage || 'ka'})` : `New Culture (${project.targetLanguage || 'ka'})`}
              </option>
            </Select>
          </div>

          {cultureStrategy !== 'new_culture' && (
            <div className="w-40">
              <label className="mb-1 block text-[11px] font-medium text-[var(--qg-text-secondary)]">
                {isKa ? 'კულტურები (მძიმით)' : 'Cultures (comma)'}
              </label>
              <Input
                type="text"
                value={overrideCulture}
                onChange={(e) => setOverrideCulture(e.target.value)}
                placeholder="en, ru"
                className="font-mono"
              />
            </div>
          )}
        </div>

        {/* Live Pre-Build Output Path Preview */}
        {(() => {
          const previewItems = buildLocalizationOutputPreview({
            entries,
            project,
            fonts,
            targetCulture: project.targetLanguage || 'ka',
            strategy: cultureStrategy,
            overrideCultures: parseCultureList(overrideCulture, 'en'),
            modsPakDir: resolvedModsTarget,
          });
          return (
            <div className="space-y-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3.5 py-2.5 text-[10px]">
              <div className="font-medium text-[var(--qg-text-muted)]">
                {isKa
                  ? 'აგებისას დასამზადებელი ლოკალიზაციის გზები (სამიზნეების მიხედვით):'
                  : 'Localization Output Preview by Target & Provenance:'}
              </div>
              {previewItems.map((item) => (
                <div
                  key={`${item.projectRoot}|${item.targetName}`}
                  className="space-y-1 rounded border border-[var(--qg-border)]/70 bg-[var(--qg-rail)]/35 px-2.5 py-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[var(--qg-text)]">
                      {item.projectRoot}/{item.targetName} · {item.ownership}
                    </span>
                    <span
                      className={`font-mono text-[9px] uppercase ${
                        item.confidence === 'verified_locmeta'
                          ? 'text-[var(--qg-success)]'
                          : item.confidence === 'verified_source_locres'
                            ? 'text-[var(--qg-accent-soft)]'
                            : 'text-[var(--qg-warning)]'
                      }`}
                    >
                      {item.confidence}
                    </span>
                  </div>
                  <div className="text-[10px] text-[var(--qg-text-muted)]">{item.confidenceDetail}</div>
                  <div className="space-y-0.5 font-mono text-[var(--qg-text-secondary)]">
                    {item.existingSourcePaths.length > 0 && (
                      <div className="truncate">
                        <span className="text-[var(--qg-text-muted)]">{isKa ? 'წყარო:' : 'Existing source:'} </span>
                        {item.existingSourcePaths.join(', ')}
                      </div>
                    )}
                    {item.existingTranslatedPaths.length > 0 && (
                      <div className="truncate">
                        <span className="text-[var(--qg-text-muted)]">{isKa ? 'არსებული თარგმანი:' : 'Existing translated:'} </span>
                        {item.existingTranslatedPaths.join(', ')}
                      </div>
                    )}
                    {item.replacedOutputPaths.length > 0 && (
                      <div className="truncate">
                        <span className="text-[var(--qg-accent-soft)]">{isKa ? 'ჩანაცვლდება:' : 'Replaced output:'} </span>
                        {item.replacedOutputPaths.join(', ')}
                      </div>
                    )}
                    {item.newOutputPaths.length > 0 && (
                      <div className="truncate">
                        <span className="text-[var(--qg-success)]">{isKa ? 'ახალი:' : 'New output:'} </span>
                        {item.newOutputPaths.join(', ')}
                      </div>
                    )}
                    <div className="truncate">
                      <span className="text-[var(--qg-text-muted)]">{isKa ? 'PAK ვირტ.:' : 'PAK virtual:'} </span>
                      {item.pakVirtualPaths.join(', ')}
                    </div>
                    {item.physicalLoosePaths.length > 0 && (
                      <div className="truncate">
                        <span className="text-[var(--qg-text-muted)]">{isKa ? 'დისკზე (loose):' : 'Physical loose:'} </span>
                        {item.physicalLoosePaths.join(', ')}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          );
        })()}

        {/* Direct Unreal Engine ~mods Folder Target */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[11px] font-medium text-[var(--qg-text-secondary)]">
              {isKa ? 'სამიზნე ~mods საქაღალდე (.pak / .utoc)' : 'Target ~mods Folder (.pak / .utoc)'}
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="text"
              value={targetModsDir}
              onChange={(e) => {
                setTargetModsDir(e.target.value);
                onUpdateProject?.(project.id, { patchInstallPath: e.target.value });
              }}
              placeholder={resolveTargetUeModsDir(project) || 'C:\\Games\\<Game>\\<ProjectRoot>\\Content\\Paks\\~mods'}
              className="min-w-[260px] flex-1 font-mono text-[11px]"
            />
            {isDesktop && window.qartuAPI?.selectOutputDirectory && (
              <Button size="sm" variant="secondary" leftIcon={<FolderOpen className="h-3.5 w-3.5" />} onClick={() => void handleBrowseModsDir()}>
                {isKa ? 'არჩევა' : 'Browse'}
              </Button>
            )}
            {isDesktop && window.qartuAPI?.showItemInFolder && resolvedModsTarget && (
              <Button
                size="sm"
                variant="ghost"
                leftIcon={<FolderOpen className="h-3.5 w-3.5" />}
                onClick={() => void window.qartuAPI?.showItemInFolder(resolvedModsTarget)}
              >
                {isKa ? '~mods გახსნა' : 'Open ~mods'}
              </Button>
            )}
          </div>
          <p className="text-[10px] text-[var(--qg-text-muted)]">
            {isKa
              ? 'ყველა .pak, .utoc და .ucas ლოკალიზაციის ფაილი შეიფუთება და დაკოპირდება პირდაპირ ამ საქაღალდეში (ძველი QartuGame მოდები SHA-256 ასლით გასუფთავდება).'
              : 'All .pak, .utoc, and .ucas localization files are packaged and copied directly here (stale QartuGame mods are backed up and replaced safely).'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <Button variant="secondary" size="sm" onClick={() => void handleRunBuild(true)} disabled={entries.length === 0 || busy}>
            {isKa ? 'სატესტო აგება (Dry Run)' : 'Dry Run'}
          </Button>

          <Button
            variant="subtle"
            size="sm"
            leftIcon={isDesktop ? <PackageCheck className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
            onClick={() => void handleRunBuild(false)}
            disabled={buildBlocked || busy}
          >
            {isDesktop
              ? isKa ? 'პაჩის აგება დისკზე' : 'Build Patch to Disk'
              : isKa ? 'რეალური ფაილის აგება და ჩამოტვირთვა' : 'Compile & Download Patch'}
          </Button>

          {isDesktop && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              leftIcon={<Hammer className="h-3.5 w-3.5" />}
              onClick={() => (requireInstallConfirmation ? setConfirmBuildInGame(true) : void handleBuildInGameFolder())}
              disabled={buildBlocked || busy || !canBuildInGameFolder}
              title={
                project.antiCheatDetected
                  ? isKa ? 'Anti-cheat აღმოჩენილია — დაყენება გამორთულია' : 'Anti-cheat detected — direct deploy disabled'
                  : !project.gameDir
                    ? isKa ? 'ჯერ აირჩიეთ თამაშის საქაღალდე' : 'Configure game folder first'
                    : undefined
              }
            >
              {busy ? (isKa ? 'იგება და ყენდება…' : 'Building & Deploying…') : isKa ? 'თამაშის საქაღალდეში აგება' : 'Build in Game Folder'}
            </Button>
          )}

          {activeRestore && (
            <Button
              variant="danger"
              size="sm"
              className="ml-auto"
              leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={() => void handleRestore()}
              disabled={busy}
            >
              {isKa ? 'ორიგინალის აღდგენა (SHA-256)' : 'Restore Original (SHA-256)'}
            </Button>
          )}
        </div>
      </Panel>

      <ModalShell
        open={confirmBuildInGame}
        onClose={() => setConfirmBuildInGame(false)}
        title={isKa ? 'თამაშის საქაღალდეში აგების დადასტურება' : 'Confirm Build & Deploy to ~mods'}
        subtitle={resolvedModsTarget}
        icon={<Hammer className="h-4 w-4" />}
        maxWidth="max-w-lg"
        footer={
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setConfirmBuildInGame(false)}>
              {isKa ? 'გაუქმება' : 'Cancel'}
            </Button>
            <Button variant="primary" size="sm" onClick={() => void handleBuildInGameFolder()}>
              {isKa ? 'დადასტურება და აგება' : 'Confirm Build & Deploy'}
            </Button>
          </div>
        }
      >
        <p className="text-xs leading-relaxed text-[var(--qg-text-secondary)]">
          {isKa
            ? `პაჩის ყველა .pak/.utoc ფაილი აიგება და დაკოპირდება მისამართზე (${resolvedModsTarget}). წინასწარ შეიქმნება SHA-256 აღდგენის წერტილი.`
            : `All localization .pak/.utoc files will be compiled and copied directly to (${resolvedModsTarget}). A SHA-256 restore point will be created first.`}
        </p>
      </ModalShell>

      <ModalShell
        open={Boolean(confirmInstallBuildId)}
        onClose={() => setConfirmInstallBuildId(null)}
        title={isKa ? 'პაჩის დაყენების დადასტურება' : 'Confirm Patch Install'}
        subtitle={resolvedModsTarget}
        icon={<PackageCheck className="h-4 w-4" />}
        maxWidth="max-w-lg"
        footer={
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setConfirmInstallBuildId(null)}>
              {isKa ? 'გაუქმება' : 'Cancel'}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => confirmInstallBuildId && void handleInstallBuild(confirmInstallBuildId)}
            >
              {isKa ? 'დადასტურება' : 'Confirm Install'}
            </Button>
          </div>
        }
      >
        <p className="text-xs leading-relaxed text-[var(--qg-text-secondary)]">
          {isKa
            ? `პაჩი ჩაიწერება მისამართზე: ${resolvedModsTarget} (შეიქმნება SHA-256 სარეზერვო ასლი).`
            : `Confirm installing patch into: ${resolvedModsTarget} (a SHA-256 backup will be created first).`}
        </p>
      </ModalShell>

      {buildMsg && (
        <InlineNotice tone={buildMsgTone === 'error' ? 'error' : buildMsgTone === 'warning' ? 'warning' : 'info'}>
          <div className="flex flex-col gap-2">
            <div className="max-h-36 select-text overflow-y-auto whitespace-pre-wrap break-words font-mono text-[11px]">
              {buildMsg}
            </div>
            {(buildMsgTone === 'error' || buildMsgTone === 'warning') && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <Button size="xs" variant="secondary" leftIcon={<Copy className="h-3 w-3" />} onClick={() => void handleCopyBuildLog(latestBuild)}>
                  {isKa ? 'ლოგის კოპირება' : 'Copy Log'}
                </Button>
                <Button size="xs" variant="secondary" leftIcon={<Download className="h-3 w-3" />} onClick={() => handleSaveBuildLog(latestBuild)}>
                  {isKa ? 'შენახვა (.txt)' : 'Save Log (.txt)'}
                </Button>
                {isDesktop && window.qartuAPI?.diagExportZip && (
                  <Button
                    size="xs"
                    variant="secondary"
                    leftIcon={<FileArchive className="h-3 w-3" />}
                    onClick={() => void handleExportDiagZip()}
                    disabled={exportingDiag}
                  >
                    {exportingDiag ? (isKa ? 'ინახება…' : 'Exporting…') : isKa ? 'სრული დიაგნოსტიკის ZIP' : 'Export Diagnostic ZIP'}
                  </Button>
                )}
              </div>
            )}
          </div>
        </InlineNotice>
      )}

      {/* Independent Localization Activation vs Font Rendering Diagnosis */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel className="p-5 text-xs">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--qg-border)] pb-2.5">
            <h2 className="text-sm font-semibold text-[var(--qg-text)]">
              {isKa ? 'ლოკალიზაციის აქტივაცია (UE .locres / PAK)' : 'Localization Activation (UE .locres / PAK)'}
            </h2>
            <StatusText
              tone={
                liveLocalizationDiag.status === 'validated'
                  ? 'success'
                  : liveLocalizationDiag.status === 'failed'
                    ? 'error'
                    : 'warning'
              }
              className="font-mono text-[11px] uppercase"
            >
              {liveLocalizationDiag.status}
            </StatusText>
          </div>
          <div className="mt-3 space-y-1.5 text-[11px] text-[var(--qg-text-secondary)]">
            <div className="flex justify-between gap-3">
              <span className="text-[var(--qg-text-muted)]">{isKa ? 'აქტივაციის რეჟიმი:' : 'Strategy:'}</span>
              <span className="font-mono text-[var(--qg-success)]">
                {liveLocalizationDiag.cultureActivationStrategy.toUpperCase()}
                {liveLocalizationDiag.overrideCulture ? ` (${liveLocalizationDiag.overrideCulture})` : ''}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-[var(--qg-text-muted)]">{isKa ? 'მოსალოდნელი მისამართი:' : 'Staged path:'}</span>
              <span
                className="truncate font-mono text-[var(--qg-text)]"
                title={(liveLocalizationDiag.stagedLocresPaths ?? [liveLocalizationDiag.expectedLocresPath]).join('\n')}
              >
                {liveLocalizationDiag.expectedLocresPath}
              </span>
            </div>
            {liveLocalizationDiag.stagedLocresPaths && liveLocalizationDiag.stagedLocresPaths.length > 1 && (
              <div className="rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2 font-mono text-[10px] text-[var(--qg-text-secondary)]">
                {liveLocalizationDiag.stagedLocresPaths.map((p) => (
                  <div key={p} className="truncate">{p}</div>
                ))}
              </div>
            )}
            <div className="flex justify-between gap-3">
              <span className="text-[var(--qg-text-muted)]">PAK Mount / Priority:</span>
              <span className="font-mono text-[var(--qg-text)]">
                {liveLocalizationDiag.pakMountPoint} · {liveLocalizationDiag.pakPatchPrioritySuffix ? '_P.pak' : 'base pak'}
                {liveLocalizationDiag.pakVersion ? ` · ${liveLocalizationDiag.pakVersion}` : ''}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-[var(--qg-text-muted)]">{isKa ? 'ქართული სტრიქონები:' : 'Georgian entries:'}</span>
              <span className="font-mono tabular-nums text-[var(--qg-text)]">
                {liveLocalizationDiag.georgianEntriesCount} / {liveLocalizationDiag.locresEntriesWritten}
              </span>
            </div>
            <p className="pt-1 text-[11px] text-[var(--qg-text-muted)]">
              {isKa
                ? 'თუ თამაშში კვლავ ინგლისური ტექსტია, ეს არის ლოკალიზაციის აქტივაციის პრობლემა (კულტურა, მისამართი ან _P.pak პრიორიტეტი), არა ფონტების.'
                : 'If the game still displays English text, the cause is Localization Activation (culture/path/_P.pak priority), not fonts.'}
            </p>
            {(isKa ? liveLocalizationDiag.issuesKa : liveLocalizationDiag.issuesEn).map((issue, idx) => (
              <div key={idx} className="text-[11px] text-[var(--qg-warning)]">• {issue}</div>
            ))}
            {liveLocalizationDiag.verificationChecks && liveLocalizationDiag.verificationChecks.length > 0 && (
              <div className="mt-2.5 space-y-1 rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2.5">
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
                  {isKa ? '8-საფეხურიანი ვერიფიკაციის მატრიცა' : '8-Step Verification Matrix'}
                </div>
                {liveLocalizationDiag.verificationChecks.map((chk) => (
                  <div key={chk.id} className="flex items-start justify-between gap-2 text-[10px]">
                    <span className="text-[var(--qg-text-secondary)]">
                      {isKa ? chk.labelKa : chk.labelEn}
                      {(isKa ? chk.detailKa : chk.detailEn) ? (
                        <span className="ml-1.5 font-mono text-[var(--qg-text-muted)]">
                          ({isKa ? chk.detailKa : chk.detailEn})
                        </span>
                      ) : null}
                    </span>
                    <span
                      className={`shrink-0 font-mono font-semibold uppercase ${
                        chk.status === 'pass'
                          ? 'text-[var(--qg-success)]'
                          : chk.status === 'fail'
                            ? 'text-[var(--qg-error)]'
                            : chk.status === 'warning'
                              ? 'text-[var(--qg-warning)]'
                              : 'text-[var(--qg-text-muted)]'
                      }`}
                    >
                      {chk.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Panel>

        <Panel className="p-5 text-xs">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--qg-border)] pb-2.5">
            <h2 className="text-sm font-semibold text-[var(--qg-text)]">
              {isKa ? 'ფონტების რენდერინგი და ჩანაცვლება' : 'Font Rendering & Build Replacements'}
            </h2>
            <StatusText
              tone={
                liveFontDiag.status === 'full'
                  ? 'success'
                  : liveFontDiag.status === 'unsupported_structure'
                    ? 'error'
                    : 'warning'
              }
              className="font-mono text-[11px] uppercase"
            >
              {liveFontDiag.status}
            </StatusText>
          </div>
          <div className="mt-3 space-y-1.5 text-[11px] text-[var(--qg-text-secondary)]">
            <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono tabular-nums text-[var(--qg-text)]">
              <span>{isKa ? 'სულ:' : 'Total:'} {liveFontDiag.totalGameFonts}</span>
              <span>{isKa ? 'მინიჭებული:' : 'Assigned:'} {liveFontDiag.replacedCount}</span>
              <span>{isKa ? 'გადაწყობილი:' : 'Rebuilt:'} {liveFontDiag.validatedRebuiltCount}</span>
              <span>{isKa ? 'დარჩ. ორიგინალი:' : 'Original left:'} {liveFontDiag.remainingOriginalCount ?? 0}</span>
              {liveFontDiag.offlineAtlasCount > 0 && (
                <span className="text-[var(--qg-warning)]">Offline: {liveFontDiag.offlineAtlasCount}</span>
              )}
            </div>
            <p className="pt-1 text-[11px] text-[var(--qg-text-muted)]">
              {isKa
                ? 'თუ მეორეულ ეკრანებში კითხვის ნიშნები (◆?) ან კუბიკები ჩანს, შეამოწმეთ დარჩენილი ორიგინალი ან CompositeFont ფონტები.'
                : 'If secondary screens show diamond ? (◆?) or boxes, check remaining original game/Engine fonts or CompositeFont sub-faces.'}
            </p>
            {(isKa ? liveFontDiag.warningsKa : liveFontDiag.warningsEn).map((w, idx) => (
              <div key={idx} className="text-[11px] text-[var(--qg-warning)]">• {w}</div>
            ))}
            {liveFontDiag.unreplacedFontNames && liveFontDiag.unreplacedFontNames.length > 0 && (
              <div className="rounded border border-[var(--qg-warning)]/30 bg-[var(--qg-warning)]/10 p-2 text-[10px] text-[var(--qg-warning)]">
                <div className="font-semibold">
                  {isKa ? 'ჩანაცვლების გარეშე დარჩენილი ფონტები:' : 'Unreplaced game fonts:'}
                </div>
                <div className="mt-0.5 font-mono">{liveFontDiag.unreplacedFontNames.join(', ')}</div>
                {liveFontDiag.uncoveredScreens && liveFontDiag.uncoveredScreens.length > 0 && (
                  <div className="mt-1">
                    {isKa ? 'დაუფარავი ეკრანები:' : 'Potentially uncovered screens:'}{' '}
                    <span className="font-mono">{liveFontDiag.uncoveredScreens.join(', ')}</span>
                  </div>
                )}
              </div>
            )}
            {liveFontDiag.fontVerificationStages && liveFontDiag.fontVerificationStages.length > 0 && (
              <div className="mt-2.5 space-y-1 rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2.5">
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
                  {isKa ? 'ფონტების 8-საფეხურიანი ვერიფიკაცია' : '8-Stage Font Verification'}
                </div>
                {liveFontDiag.fontVerificationStages.map((st) => (
                  <div key={st.id} className="flex items-start justify-between gap-2 text-[10px]">
                    <span className="text-[var(--qg-text-secondary)]">
                      {st.order}. {isKa ? st.labelKa : st.labelEn}
                      <span className="ml-1.5 font-mono text-[var(--qg-text-muted)]">
                        ({isKa ? st.detailKa : st.detailEn})
                      </span>
                    </span>
                    <span
                      className={`shrink-0 font-mono font-semibold uppercase ${
                        st.status === 'pass'
                          ? 'text-[var(--qg-success)]'
                          : st.status === 'fail'
                            ? 'text-[var(--qg-error)]'
                            : st.status === 'warning'
                              ? 'text-[var(--qg-warning)]'
                              : 'text-[var(--qg-text-muted)]'
                      }`}
                    >
                      {st.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {latestBuild?.fontReplacements && latestBuild.fontReplacements.length > 0 && (
              <div className="mt-2 max-h-28 space-y-1 overflow-y-auto rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2 font-mono text-[10px]">
                {latestBuild.fontReplacements.map((fr, idx) => (
                  <div key={`${fr.gameFontId}-${idx}`} className="flex items-center justify-between gap-2">
                    <span className="truncate text-[var(--qg-text)]">{fr.gameFontName} → {fr.replacementFontName}</span>
                    <span className={fr.validated ? 'text-[var(--qg-success)]' : 'text-[var(--qg-warning)]'}>
                      {fr.rebuiltMethod} {fr.validated ? '✓' : '!'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Panel>
      </div>

      {/* Game Launcher & Restore Original Game */}
      <Panel className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--qg-text)]">
              {isKa ? 'თამაშის გაშვება და ტესტირება' : 'Game Executable & In-Game Testing'}
            </h2>
            <p className="mt-0.5 text-[11px] text-[var(--qg-text-muted)]">
              {activeRestore
                ? isKa
                  ? 'აქტიური ქართული პაჩი დაყენებულია თამაშის საქაღალდეში.'
                  : 'Active Georgian patch installed with SHA-256 restore point.'
                : isKa
                  ? 'თამაში გაეშვება უსაფრთხოდ (shell: false) პაჩის სტატუსის შემოწმებით.'
                  : 'Launches the game executable safely while checking active patch deployment.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isDesktop ? (
              <>
                {executables.length > 0 ? (
                  <Select
                    value={selectedExe}
                    onChange={(e) => {
                      setSelectedExe(e.target.value);
                      onUpdateProject?.(project.id, { launchExecutablePath: e.target.value });
                    }}
                    className="max-w-[260px]"
                  >
                    {executables.map((exe) => (
                      <option key={exe.filePath} value={exe.filePath}>
                        {exe.recommended ? `★ ${exe.relativePath}` : exe.relativePath}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Input
                    value={selectedExe}
                    onChange={(e) => setSelectedExe(e.target.value)}
                    placeholder={isKa ? 'აირჩიეთ .exe ფაილი…' : 'Select game .exe…'}
                    className="w-56"
                  />
                )}
                <Button size="sm" variant="secondary" onClick={() => void handleBrowseExe()}>
                  {isKa ? 'არჩევა (.exe)' : 'Browse .exe'}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  leftIcon={<Play className="h-3.5 w-3.5" />}
                  onClick={() => void handleLaunchGame()}
                  disabled={launching || project.antiCheatDetected}
                >
                  {launching ? (isKa ? 'ეშვება…' : 'Launching…') : isKa ? 'თამაშის გაშვება' : 'Launch Game'}
                </Button>
              </>
            ) : (
              <span className="text-[11px] text-[var(--qg-text-muted)]">
                {isKa
                  ? 'თამაშის .exe გაშვება ხელმისაწვდომია Windows დესკტოპ ვერსიაში.'
                  : 'Game .exe launching is available in the Windows Desktop build.'}
              </span>
            )}
          </div>
        </div>
      </Panel>

      {/* Checklist + History */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel className="p-5">
          <h2 className="mb-3 text-sm font-semibold text-[var(--qg-text)]">
            {isKa ? 'თამაშში შემოწმების სია' : 'In-Game Testing Checklist'}
          </h2>
          <div className="space-y-1.5">
            {checklist.map((item) => (
              <label key={item.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-xs hover:bg-[var(--qg-elevated)]">
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={() => onToggleChecklist(item.id)}
                  className="h-4 w-4 accent-[var(--qg-success)]"
                />
                <span className={item.checked ? 'text-[var(--qg-text-muted)] line-through' : 'text-[var(--qg-text)]'}>
                  {isKa ? item.labelKa : item.labelEn}
                </span>
              </label>
            ))}
          </div>
        </Panel>

        <Panel className="p-5">
          <h2 className="mb-3 text-sm font-semibold text-[var(--qg-text)]">{isKa ? 'აგების ისტორია' : 'Build History'}</h2>
          {builds.length === 0 ? (
            <p className="text-xs text-[var(--qg-text-muted)]">{isKa ? 'აგება ჯერ არ შესრულებულა.' : 'No builds executed yet.'}</p>
          ) : (
            <div className="divide-y divide-[var(--qg-border)]/70">
              {builds.map((b) => {
                const isBlocked = b.status === 'blocked' || (b.validationFailureReasons?.length ?? 0) > 0;
                return (
                <div key={b.id} className="space-y-1.5 py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-1.5 font-mono text-[var(--qg-text)]">
                      {isBlocked ? (
                        <AlertTriangle className="h-3.5 w-3.5 text-[var(--qg-error)]" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--qg-success)]" />
                      )}
                      {b.isTestBuild && (
                        <span className="font-semibold text-[var(--qg-accent-soft)]">
                          TEST #{b.testBuildNumber ?? '?'}
                        </span>
                      )}
                      <span>
                        v{b.version} · {b.outputFormat.toUpperCase()} {b.dryRun ? '(Dry Run)' : ''}
                      </span>
                      {isBlocked && (
                        <span className="text-[10px] font-semibold uppercase text-[var(--qg-error)]">
                          {isKa ? '· დაბლოკილია' : '· Blocked'}
                        </span>
                      )}
                      {b.installedToGame && (
                        <span className="text-[10px] font-medium text-[var(--qg-success)]">
                          {isKa ? '· დაყენებული' : '· Installed'}
                        </span>
                      )}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[var(--qg-text-muted)]">
                      {(b.sizeBytes / 1024).toFixed(1)} KB
                    </span>
                  </div>
                  <div className="truncate font-mono text-[11px] text-[var(--qg-text-muted)]">{b.outputPath}</div>
                  {b.isTestBuild && (
                    <div className="flex flex-wrap items-center gap-3 text-[11px] tabular-nums text-[var(--qg-text-muted)]">
                      <span>{isKa ? 'ჩართული:' : 'Included:'} {b.includedCount ?? 0}</span>
                      <span>{isKa ? 'შენარჩუნ. ორიგ.:' : 'Original fallback:'} {b.untranslatedPreservedCount ?? 0}</span>
                      {(b.errorSkippedCount ?? 0) > 0 && (
                        <span className="text-[var(--qg-warning)]">
                          {isKa ? 'გამოტოვ. შეცდ.:' : 'Errors skipped:'} {b.errorSkippedCount}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {isDesktop &&
                      !b.dryRun &&
                      !isBlocked &&
                      !project.antiCheatDetected &&
                      (Boolean(project.patchInstallPath) || (Boolean(project.gameDir) && b.outputFormat === 'pak')) && (
                      <Button
                        size="xs"
                        variant="subtle"
                        onClick={() =>
                          requireInstallConfirmation
                            ? setConfirmInstallBuildId(b.id)
                            : void handleInstallBuild(b.id)
                        }
                      >
                        {isKa ? 'თამაშში დაყენება' : 'Install into Game'}
                      </Button>
                    )}
                    {isDesktop && !b.dryRun && (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        leftIcon={<FolderOpen className="h-3 w-3" />}
                        onClick={() => void window.qartuAPI?.showItemInFolder(b.installedModsDir || b.outputDir || b.outputPath)}
                      >
                        {b.installedModsDir ? (isKa ? '~mods გახსნა' : 'Open ~mods') : isKa ? 'საქაღალდე' : 'Open Folder'}
                      </Button>
                    )}
                    {(isBlocked || b.warnings.length > 0) && (
                      <>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          leftIcon={<Copy className="h-3 w-3" />}
                          onClick={() => void handleCopyBuildLog(b)}
                        >
                          {isKa ? 'კოპირება' : 'Copy Log'}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          leftIcon={<Download className="h-3 w-3" />}
                          onClick={() => handleSaveBuildLog(b)}
                        >
                          .txt
                        </Button>
                      </>
                    )}
                  </div>
                  {b.validationFailureReasons && b.validationFailureReasons.length > 0 && (
                    <div className="max-h-32 select-text space-y-0.5 overflow-y-auto rounded border border-[var(--qg-error)]/40 bg-[var(--qg-error)]/10 p-2 font-mono text-[10px] text-[var(--qg-error)]">
                      {b.validationFailureReasons.map((r, i) => (
                        <div key={i}>• {r}</div>
                      ))}
                    </div>
                  )}
                  {b.warnings.length > 0 && (
                    <div className="max-h-36 select-text space-y-0.5 overflow-y-auto rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2 text-[11px] text-[var(--qg-warning)]">
                      {b.warnings.map((w, i) => (
                        <div key={i}>{w}</div>
                      ))}
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
