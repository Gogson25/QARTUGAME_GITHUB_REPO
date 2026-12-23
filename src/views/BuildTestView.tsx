import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FolderOpen,
  FolderPlus,
  Hammer,
  PackageCheck,
  Play,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import type {
  AudioAsset,
  BuildHistoryEntry,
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
  computeFontCompatibility,
  computeFontCoveragePct,
  diagnoseFontRendering,
  diagnoseLocalizationActivation,
} from '../shared/localizationDiagnostics';
import { writeLocresCompactV1 } from '../shared/parsers/locresParser';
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

type BuildFormat = 'locres' | 'po' | 'csv' | 'json' | 'pak';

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
  const [format, setFormat] = useState<BuildFormat>('locres');
  const [buildMsg, setBuildMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [confirmInstallBuildId, setConfirmInstallBuildId] = useState<string | null>(null);
  const [executables, setExecutables] = useState<GameExecutableCandidate[]>([]);
  const [selectedExe, setSelectedExe] = useState<string>('');

  useEffect(() => {
    if (!project) return;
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
  }, [project, isDesktop]);

  if (!project) {
    return (
      <div className="mx-auto flex max-w-[960px] flex-col items-center justify-center p-16 text-center">
        <FolderPlus className="mb-4 h-12 w-12 text-[var(--qg-accent)]/80" />
        <h2 className="text-base font-semibold text-white">
          {isKa ? 'პაჩის ასაგებად აირჩიეთ პროექტი' : 'Select or import a project to build a patch'}
        </h2>
        <button
          onClick={onOpenWizard}
          className="mt-5 rounded-lg bg-[var(--qg-accent)] px-5 py-2.5 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)]"
        >
          {isKa ? 'თამაშის / ფაილის დამატება' : 'Add Game / File'}
        </button>
      </div>
    );
  }

  const totalStrings = entries.length;
  const translatedStrings = entries.filter((e) => e.status === 'translated' || e.status === 'verified').length;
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

  const georgianCount = entries.filter((e) => /[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/.test(e.translatedText)).length;
  const latestBuild = builds[0] ?? null;
  const liveLocalizationDiag =
    latestBuild?.localizationDiagnosis ??
    diagnoseLocalizationActivation({
      project,
      targetCulture: project.targetLanguage || 'ka',
      locresBytesWritten: entries.length > 0 ? 128 : 0,
      locresEntriesWritten: entries.length,
      georgianEntriesCount: georgianCount,
    });
  const liveFontDiag =
    latestBuild?.fontDiagnosis ??
    diagnoseFontRendering({
      fonts,
      userFonts,
      dryRun: true,
    });

  const buildFileInBrowser = (dryRun: boolean) => {
    const safeName = project.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    const now = new Date().toISOString();
    let sizeBytes = 0;
    let fileName = '';

    if (format === 'locres') {
      const bytes = writeLocresCompactV1(
        entries.map((e) => ({
          namespace: e.namespace,
          key: e.sourceKey,
          value: e.translatedText.trim() || e.sourceText,
          sourceStringHash: e.sourceHash ?? 0,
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
        const entry = await window.qartuAPI.buildPatch(project.id, entries, format, dryRun);
        onRecordBuild(entry);
        setBuildMsg(
          dryRun
            ? isKa ? `Dry Run დასრულდა: ${entry.outputPath}` : `Dry Run complete: ${entry.outputPath}`
            : isKa ? `პაჩი აგებულია დისკზე: ${entry.outputPath}` : `Patch built on disk: ${entry.outputPath}`,
        );
      } else {
        buildFileInBrowser(dryRun);
      }
    } catch (err) {
      setBuildMsg(err instanceof Error ? err.message : 'Build failed');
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
    <div className="mx-auto max-w-[1280px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white">{isKa ? 'პაჩის აგება, ტესტი და გაშვება' : 'Build, Test & Game Launch'}</h1>
          <p className="mt-1 text-xs text-slate-400">
            {project.name} · {project.engine} {project.engineVersion}
            {project.patchInstallPath ? ` · ${project.patchInstallPath}` : ''}
          </p>
        </div>
        {onOpenTestBuild && (
          <button
            type="button"
            onClick={onOpenTestBuild}
            className="inline-flex items-center gap-2 rounded-lg border border-[var(--qg-accent)]/45 bg-[var(--qg-accent)]/15 px-4 py-2 text-xs font-semibold text-[var(--qg-accent-soft)] hover:bg-[var(--qg-accent)]/25"
          >
            <Hammer className="h-4 w-4" />
            <span>{isKa ? 'ტესტ ბილდის შექმნა (ნებისმიერ ეტაპზე)' : 'Create Test Build (Any Stage)'}</span>
          </button>
        )}
      </div>

      {/* Coverage Strip */}
      <div className="grid grid-cols-1 divide-y divide-[var(--qg-border)] rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="p-5">
          <div className="text-xs text-slate-400">TEXT COVERAGE</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[var(--qg-accent)]">{textCoveragePct}%</div>
          <div className="mt-1 text-[11px] text-slate-500">{translatedStrings} / {totalStrings} strings</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-400">FONT COVERAGE</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-white">
            {fontCoveragePct === null ? 'N/A' : `${fontCoveragePct}%`}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {fontCoveragePct === null ? (isKa ? 'არ არის იმპორტირებული' : 'None imported') : `${fonts.length} font(s)`}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-400">AUDIO COVERAGE</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-white">
            {audioCoveragePct === null ? 'N/A' : `${audioCoveragePct}%`}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {audioCoveragePct === null ? (isKa ? 'ტექსტური პაჩი' : 'Text-only patch') : `${audioAssets.length} clip(s)`}
          </div>
        </div>
      </div>

      {/* Strict Pre-Build Validation Gate */}
      <div
        className={`rounded-xl border p-4 text-xs ${
          blockingEntries.length > 0
            ? 'border-red-500/40 bg-red-500/10 text-red-100'
            : warningEntries.length > 0 || missingGlyphFonts.length > 0
              ? 'border-amber-500/35 bg-amber-500/10 text-amber-100'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold">
            {blockingEntries.length > 0 ? (
              <AlertTriangle className="h-4 w-4 text-red-400" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            )}
            <span>
              {blockingEntries.length > 0
                ? isKa
                  ? `პრე-აგების ვალიდაცია ჩავარდა — ${blockingEntries.length} ბლოკირების შეცდომა`
                  : `Pre-Build Validation Failed — ${blockingEntries.length} Blocking Error(s)`
                : entries.length === 0
                  ? isKa
                    ? 'სტრიქონები ჯერ არ არის იმპორტირებული'
                    : 'No entries imported yet'
                  : isKa
                    ? 'პრე-აგების ვალიდაცია გავლილია (კრიტიკული შეცდომები არ არის)'
                    : 'Pre-Build Validation Passed (0 blocking errors)'}
            </span>
          </div>
          {blockingEntries.length > 0 && (
            <button
              onClick={onShowErrors}
              className="rounded border border-red-400/40 bg-red-500/20 px-2.5 py-1 text-[11px] font-medium text-red-100 hover:bg-red-500/30"
            >
              {isKa ? 'ყველა შეცდომის ჩვენება →' : 'Show All Errors →'}
            </button>
          )}
        </div>

        {blockingEntries.length > 0 && (
          <div className="mt-3 divide-y divide-red-500/20 rounded-lg border border-red-500/25 bg-[var(--qg-canvas)]/60">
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
                      <span className="font-mono text-[11px] text-white">{entry.sourceKey}</span>
                      <span className="text-[10px] text-slate-400">{entry.namespace}</span>
                    </div>
                    <div className="truncate text-[11px] text-red-200/90">{reason}</div>
                  </div>
                  <button
                    onClick={() => onJumpToEntry(entry.id)}
                    className="shrink-0 rounded border border-red-400/40 px-2.5 py-1 text-[11px] font-medium text-red-100 hover:bg-red-500/25"
                  >
                    {isKa ? 'გასწორება →' : 'Fix →'}
                  </button>
                </div>
              );
            })}
            {blockingEntries.length > 12 && (
              <div className="px-3 py-1.5 text-[11px] text-red-200/80">
                {isKa
                  ? `...და კიდევ ${blockingEntries.length - 12} შეცდომა.`
                  : `...and ${blockingEntries.length - 12} more blocking error(s).`}
              </div>
            )}
          </div>
        )}

        {(warningEntries.length > 0 || missingGlyphFonts.length > 0) && (
          <div className="mt-2.5 flex flex-wrap items-center gap-4 text-[11px] opacity-90">
            {warningEntries.length > 0 && (
              <span>
                {isKa
                  ? `${warningEntries.length} გაფრთხილება (არ ბლოკავს აგებას)`
                  : `${warningEntries.length} warning(s) (non-blocking)`}
              </span>
            )}
            {missingGlyphFonts.length > 0 && (
              <button onClick={onNavigateToFonts} className="font-medium text-amber-200 underline underline-offset-2 hover:text-white">
                {isKa
                  ? `${missingGlyphFonts.length} ფონტს აკლია ქართული სიმბოლოები — გახსენით ფონტები →`
                  : `${missingGlyphFonts.length} font(s) missing Georgian glyphs — Review Fonts →`}
              </button>
            )}
          </div>
        )}
      </div>

      {project.antiCheatDetected && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <div className="font-semibold">
              {isKa ? `აღმოჩენილია ${project.antiCheatName}` : `${project.antiCheatName} Detected`}
            </div>
            <p className="mt-1">
              {isKa
                ? 'თამაშში ავტომატური დაყენება გამორთულია. QartuGame არ უვლის გვერდს anti-cheat ან DRM სისტემებს.'
                : 'Automatic installation is disabled to respect game integrity. QartuGame never bypasses anti-cheat or DRM.'}
            </p>
          </div>
        </div>
      )}

      {/* Format Selector & Real Actions */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5">
        <select
          value={format}
          onChange={(e) => setFormat(e.target.value as BuildFormat)}
          className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2.5 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
        >
          <option value="locres">Unreal Binary .locres (Compact v1 UTF-16LE)</option>
          {isDesktop && <option value="pak">Unreal Mod .pak (~mods via RePak)</option>}
          <option value="po">Gettext .po (UTF-8)</option>
          <option value="csv">Spreadsheet .csv (Formula-safe)</option>
          <option value="json">Structured .json</option>
        </select>

        <button
          onClick={() => void handleRunBuild(true)}
          disabled={entries.length === 0 || busy}
          className="rounded-lg border border-[var(--qg-border)] px-4 py-2.5 text-xs font-medium text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-40"
        >
          {isKa ? 'სატესტო აგება (Dry Run)' : 'Dry Run'}
        </button>

        <button
          onClick={() => void handleRunBuild(false)}
          disabled={buildBlocked || busy}
          className="flex items-center gap-2 rounded-lg bg-[var(--qg-accent)] px-5 py-2.5 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-40"
        >
          {isDesktop ? <PackageCheck className="h-4 w-4" /> : <Download className="h-4 w-4" />}
          <span>
            {isDesktop
              ? isKa ? 'პაჩის აგება დისკზე' : 'Build Patch to Disk'
              : isKa ? 'რეალური ფაილის აგება და ჩამოტვირთვა' : 'Compile & Download Patch'}
          </span>
        </button>

        {activeRestore && (
          <button
            onClick={() => void handleRestore()}
            disabled={busy}
            className="ml-auto flex items-center gap-2 rounded-lg border border-red-500/40 px-4 py-2.5 text-xs font-medium text-red-300 hover:bg-red-500/10"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{isKa ? 'ორიგინალის აღდგენა (SHA-256)' : 'Restore Original (SHA-256)'}</span>
          </button>
        )}
      </div>

      {confirmInstallBuildId && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-100">
          <span>
            {isKa
              ? `დაადასტურეთ პაჩის ჩაწერა მისამართზე: ${project.patchInstallPath} (შეიქმნება SHA-256 სარეზერვო ასლი).`
              : `Confirm installing patch into: ${project.patchInstallPath} (a SHA-256 backup will be created first).`}
          </span>
          <div className="flex items-center gap-2">
            <button onClick={() => setConfirmInstallBuildId(null)} className="rounded border border-[var(--qg-border)] px-3 py-1.5 text-slate-200">
              {isKa ? 'გაუქმება' : 'Cancel'}
            </button>
            <button
              onClick={() => void handleInstallBuild(confirmInstallBuildId)}
              className="rounded bg-amber-500 px-3 py-1.5 font-semibold text-[#101119]"
            >
              {isKa ? 'დადასტურება' : 'Confirm Install'}
            </button>
          </div>
        </div>
      )}

      {buildMsg && (
        <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-4 py-3 text-xs text-slate-200">
          {buildMsg}
        </div>
      )}

      {/* Independent Localization Activation vs Font Rendering Diagnosis */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5 text-xs">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--qg-border)] pb-2.5">
            <h2 className="text-sm font-semibold text-white">
              {isKa ? 'ლოკალიზაციის აქტივაცია (UE .locres / PAK)' : 'Localization Activation (UE .locres / PAK)'}
            </h2>
            <span
              className={`font-mono text-[11px] font-semibold ${
                liveLocalizationDiag.status === 'validated'
                  ? 'text-emerald-400'
                  : liveLocalizationDiag.status === 'failed'
                    ? 'text-red-400'
                    : 'text-amber-400'
              }`}
            >
              {liveLocalizationDiag.status.toUpperCase()}
            </span>
          </div>
          <div className="mt-3 space-y-1.5 text-[11px] text-slate-300">
            <div className="flex justify-between gap-3">
              <span className="text-slate-400">{isKa ? 'მოსალოდნელი მისამართი:' : 'Expected path:'}</span>
              <span className="truncate font-mono text-white">{liveLocalizationDiag.expectedLocresPath}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-400">PAK Mount / Priority:</span>
              <span className="font-mono text-slate-200">
                {liveLocalizationDiag.pakMountPoint} · {liveLocalizationDiag.pakPatchPrioritySuffix ? '_P.pak' : 'base pak'}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-400">{isKa ? 'ქართული სტრიქონები:' : 'Georgian entries:'}</span>
              <span className="font-mono tabular-nums text-white">
                {liveLocalizationDiag.georgianEntriesCount} / {liveLocalizationDiag.locresEntriesWritten}
              </span>
            </div>
            <p className="pt-1 text-[11px] text-slate-400">
              {isKa
                ? 'თუ თამაშში კვლავ ინგლისური ტექსტია, ეს არის ლოკალიზაციის აქტივაციის პრობლემა (კულტურა, მისამართი ან _P.pak პრიორიტეტი), არა ფონტების.'
                : 'If the game still displays English text, the cause is Localization Activation (culture/path/_P.pak priority), not fonts.'}
            </p>
            {(isKa ? liveLocalizationDiag.issuesKa : liveLocalizationDiag.issuesEn).map((issue, idx) => (
              <div key={idx} className="text-[11px] text-amber-300">• {issue}</div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5 text-xs">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--qg-border)] pb-2.5">
            <h2 className="text-sm font-semibold text-white">
              {isKa ? 'ფონტების რენდერინგი და ჩანაცვლება' : 'Font Rendering & Build Replacements'}
            </h2>
            <span
              className={`font-mono text-[11px] font-semibold ${
                liveFontDiag.status === 'full'
                  ? 'text-emerald-400'
                  : liveFontDiag.status === 'unsupported_structure'
                    ? 'text-red-400'
                    : 'text-amber-400'
              }`}
            >
              {liveFontDiag.status.toUpperCase()}
            </span>
          </div>
          <div className="mt-3 space-y-1.5 text-[11px] text-slate-300">
            <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono tabular-nums">
              <span>{isKa ? 'სულ:' : 'Total:'} {liveFontDiag.totalGameFonts}</span>
              <span>{isKa ? 'მინიჭებული:' : 'Assigned:'} {liveFontDiag.replacedCount}</span>
              <span>{isKa ? 'გადაწყობილი:' : 'Rebuilt:'} {liveFontDiag.validatedRebuiltCount}</span>
              {liveFontDiag.offlineAtlasCount > 0 && (
                <span className="text-amber-300">Offline: {liveFontDiag.offlineAtlasCount}</span>
              )}
            </div>
            <p className="pt-1 text-[11px] text-slate-400">
              {isKa
                ? 'თუ ქართული ასოები კუბიკებად (□□□) ჩანს, ფონტებს აკლია ქართული გლიფები — მიანიჭეთ ჩანაცვლება Fonts სტუდიაში.'
                : 'If characters render as tofu squares (□□□), the game font lacks Georgian glyphs — assign a replacement in the Fonts studio.'}
            </p>
            {(isKa ? liveFontDiag.warningsKa : liveFontDiag.warningsEn).map((w, idx) => (
              <div key={idx} className="text-[11px] text-amber-300">• {w}</div>
            ))}
            {latestBuild?.fontReplacements && latestBuild.fontReplacements.length > 0 && (
              <div className="mt-2 max-h-28 space-y-1 overflow-y-auto rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2 font-mono text-[10px]">
                {latestBuild.fontReplacements.map((fr, idx) => (
                  <div key={`${fr.gameFontId}-${idx}`} className="flex items-center justify-between gap-2">
                    <span className="truncate text-slate-200">{fr.gameFontName} → {fr.replacementFontName}</span>
                    <span className={fr.validated ? 'text-emerald-400' : 'text-amber-400'}>
                      {fr.rebuiltMethod} {fr.validated ? '✓' : '!'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Game Launcher & Restore Original Game */}
      <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">
              {isKa ? 'თამაშის გაშვება და ტესტირება' : 'Game Executable & In-Game Testing'}
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-400">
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
                  <select
                    value={selectedExe}
                    onChange={(e) => {
                      setSelectedExe(e.target.value);
                      onUpdateProject?.(project.id, { launchExecutablePath: e.target.value });
                    }}
                    className="max-w-[260px] rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-2 text-xs text-white"
                  >
                    {executables.map((exe) => (
                      <option key={exe.filePath} value={exe.filePath}>
                        {exe.recommended ? `★ ${exe.relativePath}` : exe.relativePath}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={selectedExe}
                    onChange={(e) => setSelectedExe(e.target.value)}
                    placeholder={isKa ? 'აირჩიეთ .exe ფაილი…' : 'Select game .exe…'}
                    className="w-56 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-2 text-xs text-white"
                  />
                )}
                <button
                  type="button"
                  onClick={() => void handleBrowseExe()}
                  className="rounded-lg border border-[var(--qg-border)] px-3 py-2 text-xs text-slate-200 hover:bg-[var(--qg-surface)]"
                >
                  {isKa ? 'არჩევა (.exe)' : 'Browse .exe'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleLaunchGame()}
                  disabled={launching || project.antiCheatDetected}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-[#0b1312] hover:bg-emerald-400 disabled:opacity-40"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{launching ? (isKa ? 'ეშვება…' : 'Launching…') : isKa ? 'თამაშის გაშვება' : 'Launch Game'}</span>
                </button>
              </>
            ) : (
              <span className="text-[11px] text-slate-400">
                {isKa
                  ? 'თამაშის .exe გაშვება ხელმისაწვდომია Windows დესკტოპ ვერსიაში.'
                  : 'Game .exe launching is available in the Windows Desktop build.'}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Checklist + History */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5">
          <h2 className="mb-3 text-sm font-semibold text-white">
            {isKa ? 'თამაშში შემოწმების სია' : 'In-Game Testing Checklist'}
          </h2>
          <div className="space-y-2">
            {checklist.map((item) => (
              <label key={item.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-xs hover:bg-[var(--qg-surface)]">
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={() => onToggleChecklist(item.id)}
                  className="h-4 w-4 accent-emerald-500"
                />
                <span className={item.checked ? 'text-slate-400 line-through' : 'text-slate-200'}>
                  {isKa ? item.labelKa : item.labelEn}
                </span>
              </label>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5">
          <h2 className="mb-3 text-sm font-semibold text-white">{isKa ? 'აგების ისტორია' : 'Build History'}</h2>
          {builds.length === 0 ? (
            <p className="text-xs text-slate-500">{isKa ? 'აგება ჯერ არ შესრულებულა.' : 'No builds executed yet.'}</p>
          ) : (
            <div className="divide-y divide-[var(--qg-elevated)]">
              {builds.map((b) => (
                <div key={b.id} className="space-y-1.5 py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-1.5 font-mono text-white">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      {b.isTestBuild && (
                        <span className="rounded bg-[var(--qg-accent)]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--qg-accent-soft)]">
                          TEST #{b.testBuildNumber ?? '?'}
                        </span>
                      )}
                      <span>
                        v{b.version} · {b.outputFormat.toUpperCase()} {b.dryRun ? '(Dry Run)' : ''}
                      </span>
                      {b.installedToGame && (
                        <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                          {isKa ? 'დაყენებული' : 'Installed'}
                        </span>
                      )}
                    </span>
                    <span className="text-[11px] text-slate-500">{(b.sizeBytes / 1024).toFixed(1)} KB</span>
                  </div>
                  <div className="truncate font-mono text-[11px] text-slate-400">{b.outputPath}</div>
                  {b.isTestBuild && (
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                      <span>
                        {isKa ? 'ჩართული:' : 'Included:'} {b.includedCount ?? 0}
                      </span>
                      <span>
                        {isKa ? 'შენარჩუნ. ორიგ.:' : 'Original fallback:'} {b.untranslatedPreservedCount ?? 0}
                      </span>
                      {(b.errorSkippedCount ?? 0) > 0 && (
                        <span className="text-amber-300">
                          {isKa ? 'გამოტოვ. შეცდ.:' : 'Errors skipped:'} {b.errorSkippedCount}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {isDesktop &&
                      !b.dryRun &&
                      !project.antiCheatDetected &&
                      (Boolean(project.patchInstallPath) || (Boolean(project.gameDir) && b.outputFormat === 'pak')) && (
                      <button
                        onClick={() =>
                          requireInstallConfirmation
                            ? setConfirmInstallBuildId(b.id)
                            : void handleInstallBuild(b.id)
                        }
                        className="rounded bg-[var(--qg-surface)] px-2.5 py-1 text-[11px] text-[var(--qg-accent)] hover:bg-[var(--qg-elevated)]"
                      >
                        {isKa ? 'თამაშში დაყენება' : 'Install into Game'}
                      </button>
                    )}
                    {isDesktop && !b.dryRun && (
                      <button
                        type="button"
                        onClick={() => void window.qartuAPI?.showItemInFolder(b.outputDir || b.outputPath)}
                        className="inline-flex items-center gap-1 rounded border border-[var(--qg-border)] px-2 py-1 text-[11px] text-slate-300 hover:bg-[var(--qg-surface)]"
                      >
                        <FolderOpen className="h-3 w-3" />
                        <span>{isKa ? 'საქაღალდე' : 'Open Folder'}</span>
                      </button>
                    )}
                  </div>
                  {b.warnings.map((w, i) => (
                    <div key={i} className="text-[11px] text-amber-300">{w}</div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
