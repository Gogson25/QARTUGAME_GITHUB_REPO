import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FolderOpen,
  Hammer,
  Play,
  RotateCcw,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import type {
  BuildHistoryEntry,
  CultureActivationStrategy,
  GameExecutableCandidate,
  GameFontAsset,
  GameProject,
  InterfaceLang,
  ProjectBackupRecord,
  RestorePoint,
  TestBuildConfig,
  TranslationEntry,
  UserFontItem,
  WorkflowStage,
} from '../shared/types';
import {
  computeFontCoveragePct,
  DEFAULT_UNREAL_MODS_DIR,
  detectAllSourceCultures,
  detectLocalizationTargetsFromEntries,
  diagnoseFontRendering,
  diagnoseLocalizationActivation,
  parseCultureList,
  previewLocalizationOutputPaths,
  resolveTargetUeModsDir,
} from '../shared/localizationDiagnostics';
import {
  compilePatchPayloadBytes,
  prepareTestBuildEntries,
  validateCompiledBuildOutput,
} from '../shared/testBuildEngine';

interface TestBuildModalProps {
  open: boolean;
  lang: InterfaceLang;
  isDesktop: boolean;
  project: GameProject | null;
  entries: TranslationEntry[];
  fonts?: GameFontAsset[];
  userFonts?: UserFontItem[];
  builds: BuildHistoryEntry[];
  restorePoints: RestorePoint[];
  workflowStage: WorkflowStage;
  onClose: () => void;
  onRecordBuild: (
    build: BuildHistoryEntry,
    restorePoint?: RestorePoint,
    backup?: ProjectBackupRecord | null,
  ) => void;
  onRestoreOriginal: (restorePointId: string) => void;
  onUpdateProject: (projectId: string, patch: Partial<GameProject>) => void;
}

function triggerBrowserDownload(filename: string, bytes: Uint8Array, mime: string) {
  const blob = new Blob(
    [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
    { type: mime },
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function TestBuildModal({
  open,
  lang,
  isDesktop,
  project,
  entries,
  fonts = [],
  userFonts = [],
  builds,
  restorePoints,
  workflowStage,
  onClose,
  onRecordBuild,
  onRestoreOriginal,
  onUpdateProject,
}: TestBuildModalProps) {
  const isKa = lang === 'ka';
  const [format, setFormat] = useState<TestBuildConfig['format']>(() =>
    isDesktop && project && (project.engine === 'UE4' || project.engine === 'UE5' || project.archiveFormats.includes('.pak'))
      ? 'pak'
      : 'locres',
  );
  const [cultureStrategy, setCultureStrategy] = useState<CultureActivationStrategy>('override_all');
  const [overrideCulture, setOverrideCulture] = useState<string>('en');
  const [targetModsDir, setTargetModsDir] = useState<string>(() => resolveTargetUeModsDir(project));
  const [includeAiDrafts, setIncludeAiDrafts] = useState(true);
  const [includeNeedsReview, setIncludeNeedsReview] = useState(true);
  const [deployToGame, setDeployToGame] = useState(() => isDesktop && !project?.antiCheatDetected);
  const [busy, setBusy] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [executables, setExecutables] = useState<GameExecutableCandidate[]>([]);
  const [selectedExe, setSelectedExe] = useState<string>('');

  useEffect(() => {
    if (!open || !project) return;
    if (isDesktop && (project.engine === 'UE4' || project.engine === 'UE5' || project.archiveFormats.includes('.pak'))) {
      setFormat('pak');
    }
    const detectedAll = detectAllSourceCultures(entries, project.targetLanguage || 'ka', 'en');
    setOverrideCulture(detectedAll.join(', '));
    setTargetModsDir(resolveTargetUeModsDir(project));
    setDeployToGame(isDesktop && !project.antiCheatDetected);
    setSelectedExe(project.launchExecutablePath || '');
    setStatusMsg(null);
    setErrorMsg(null);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project?.id, isDesktop]);

  const plan = useMemo(
    () => prepareTestBuildEntries(entries, { includeAiDrafts, includeNeedsReview }),
    [entries, includeAiDrafts, includeNeedsReview],
  );

  const testBuilds = useMemo(
    () => builds.filter((b) => b.isTestBuild),
    [builds],
  );

  const activeRestore = useMemo(
    () => (project ? restorePoints.find((rp) => rp.projectId === project.id && rp.active) ?? null : null),
    [project, restorePoints],
  );

  if (!open || !project) return null;

  const resolvedModsTarget = targetModsDir.trim() || resolveTargetUeModsDir(project);
  const canDeployToGame =
    isDesktop &&
    !project.antiCheatDetected &&
    (Boolean(resolvedModsTarget) || Boolean(project.patchInstallPath) || (Boolean(project.gameDir) && (format === 'pak' || format === 'locres')));

  const handleBrowseModsDir = async () => {
    if (!isDesktop || !window.qartuAPI?.selectOutputDirectory) return;
    const chosen = await window.qartuAPI.selectOutputDirectory();
    if (chosen) {
      setTargetModsDir(chosen);
      onUpdateProject(project.id, { patchInstallPath: chosen });
    }
  };

  const handleRunTestBuild = async () => {
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const targetDir = resolvedModsTarget;
      if (isDesktop && targetDir) {
        onUpdateProject(project.id, { patchInstallPath: targetDir });
      }
      const config: TestBuildConfig = {
        projectId: project.id,
        format,
        includeAiDrafts,
        includeNeedsReview,
        deployToGame: deployToGame && canDeployToGame,
        targetModsDir: targetDir || undefined,
        workflowStage,
        cultureActivationStrategy: cultureStrategy,
        overrideCulture: overrideCulture.trim() || 'en',
      };

      if (isDesktop && window.qartuAPI?.createTestBuild) {
        const res = await window.qartuAPI.createTestBuild({
          projectId: project.id,
          entries,
          config,
        });
        onRecordBuild(res.build, res.restorePoint, res.backupCreated);
        if (res.error) {
          setErrorMsg(res.error);
        }
        const copiedList =
          res.build.installedFiles && res.build.installedFiles.length > 0
            ? res.build.installedFiles.map((f) => f.split(/[\\/]/).pop() || f).join(', ')
            : res.build.filesCreated.join(', ');
        const destDir = res.build.installedModsDir || targetDir;
        setStatusMsg(
          isKa
            ? `ტესტ ბილდი #${res.build.testBuildNumber} შეიქმნა (${res.build.includedCount ?? 0} ნათარგმნი, ${res.build.untranslatedPreservedCount ?? 0} ორიგინალი შენარჩუნებულია)${res.installed ? ` · დაკოპირდა (${copiedList}) → ${destDir}` : ''}.`
            : `Test Build #${res.build.testBuildNumber} built (${res.build.includedCount ?? 0} translated, ${res.build.untranslatedPreservedCount ?? 0} original preserved)${res.installed ? ` · Copied (${copiedList}) → ${destDir}` : ''}.`,
        );
      } else {
        const fmt = format === 'pak' ? 'locres' : format;
        const { fileName, bytes } = compilePatchPayloadBytes(
          plan.compiledEntries,
          fmt,
          project.targetLanguage || 'ka',
        );
        const validation = validateCompiledBuildOutput(fmt, bytes, plan.compiledEntries.length);
        const nextNum = testBuilds.length + 1;
        const safeFileName = `TEST_${nextNum}_${fileName}`;
        if (validation.valid) {
          triggerBrowserDownload(safeFileName, bytes, 'application/octet-stream');
        }
        const georgianCount = plan.compiledEntries.filter((e) =>
          /[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/.test(e.translatedText),
        ).length;
        const locDiag = diagnoseLocalizationActivation({
          project,
          targetCulture: project.targetLanguage || 'ka',
          locresBytesWritten: bytes.byteLength,
          locresEntriesWritten: plan.compiledEntries.length,
          georgianEntriesCount: georgianCount,
          fonts,
          cultureActivationStrategy: cultureStrategy,
          overrideCulture: overrideCulture.trim() || 'en',
        });
        const fntDiag = diagnoseFontRendering({
          fonts,
          userFonts,
          dryRun: false,
        });
        const build: BuildHistoryEntry = {
          id: `test_bld_${nextNum}_${Date.now()}`,
          projectId: project.id,
          version: `test-${nextNum}`,
          builtAt: new Date().toISOString(),
          outputPath: `download://${safeFileName}`,
          outputDir: 'browser-downloads',
          sizeBytes: bytes.byteLength,
          dryRun: false,
          textCoveragePct: plan.textCoveragePct,
          fontCoveragePct: computeFontCoveragePct(fonts, userFonts),
          audioCoveragePct: null,
          status: !validation.valid ? 'blocked' : plan.warnings.length > 0 ? 'warning' : 'success',
          filesCreated: [safeFileName],
          warnings: [
            ...plan.warnings,
            ...validation.warnings,
            ...(isKa ? locDiag.issuesKa : locDiag.issuesEn),
            ...(isKa ? fntDiag.warningsKa : fntDiag.warningsEn),
          ],
          outputFormat: fmt,
          isTestBuild: true,
          testBuildNumber: nextNum,
          workflowStage,
          includedCount: plan.includedCount,
          excludedCount: plan.excludedCount,
          untranslatedPreservedCount: plan.untranslatedPreservedCount,
          errorSkippedCount: plan.errorSkippedCount,
          validationPassed: validation.valid,
          localizationDiagnosis: locDiag,
          fontDiagnosis: fntDiag,
        };
        onRecordBuild(build);
        setStatusMsg(
          isKa
            ? `ტესტ ბილდი #${nextNum} (${safeFileName}) დაგენერირდა და ჩამოიტვირთა.`
            : `Test Build #${nextNum} (${safeFileName}) compiled and downloaded.`,
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSelectExe = async () => {
    if (!isDesktop || !window.qartuAPI?.selectGameExecutable) return;
    const chosen = await window.qartuAPI.selectGameExecutable(project.gameDir);
    if (chosen) {
      setSelectedExe(chosen);
      onUpdateProject(project.id, { launchExecutablePath: chosen });
    }
  };

  const handleLaunchGame = async () => {
    if (!isDesktop || !window.qartuAPI?.launchGameExecutable) return;
    setLaunching(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await window.qartuAPI.launchGameExecutable({
        projectId: project.id,
        executablePath: selectedExe || undefined,
      });
      if (res.launched) {
        if (res.executablePath) {
          onUpdateProject(project.id, { launchExecutablePath: res.executablePath });
        }
        setStatusMsg(
          res.warning ||
            (isKa
              ? `თამაში გაეშვა: ${res.executablePath?.split(/[\\/]/).pop()}`
              : `Game launched: ${res.executablePath?.split(/[\\/]/).pop()}`),
        );
      } else {
        setErrorMsg(res.error || (isKa ? 'თამაშის გაშვება ვერ მოხერხდა.' : 'Could not launch game.'));
      }
    } finally {
      setLaunching(false);
    }
  };

  const handleRestoreOriginal = async () => {
    if (!activeRestore) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (isDesktop && window.qartuAPI) {
        const res = await window.qartuAPI.restoreOriginalGame(project.id, activeRestore.id);
        if (res.restored) {
          onRestoreOriginal(activeRestore.id);
          setStatusMsg(
            isKa
              ? `ორიგინალი თამაშის ფაილები აღდგა (წაიშალა: ${res.filesRemoved}, აღდგა: ${res.filesRestored}).`
              : `Original game restored (removed: ${res.filesRemoved}, restored: ${res.filesRestored}).`,
          );
        } else {
          setErrorMsg(res.error || 'Restore failed.');
        }
      } else {
        onRestoreOriginal(activeRestore.id);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--qg-border-strong)] bg-[var(--qg-surface)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--qg-accent)]/35 bg-[var(--qg-accent)]/15 text-[var(--qg-accent-soft)]">
              <Hammer className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[var(--qg-text)]">
                {isKa ? 'ტესტ ბილდის შექმნა და თამაშის გაშვება' : 'Create Test Build & Test in Game'}
              </h2>
              <p className="text-[11px] text-[var(--qg-text-muted)]">
                {project.name} · {isKa ? 'ეტაპი:' : 'Stage:'} {workflowStage.toUpperCase()} · {plan.textCoveragePct}%{' '}
                {isKa ? 'ჩართულია' : 'included'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--qg-text-muted)] hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* Summary counts */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
              <div className="text-[10px] text-[var(--qg-text-muted)]">
                {isKa ? 'ბილდში შედის' : 'Included'}
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-[var(--qg-success)]">
                {plan.includedCount}
              </div>
            </div>
            <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
              <div className="text-[10px] text-[var(--qg-text-muted)]">
                {isKa ? 'ორიგინალი შენარჩუნდა' : 'Original Kept'}
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-[var(--qg-text)]">
                {plan.untranslatedPreservedCount}
              </div>
            </div>
            <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
              <div className="text-[10px] text-[var(--qg-text-muted)]">
                {isKa ? 'შეცდომით გამოტოვ.' : 'Errors Skipped'}
              </div>
              <div
                className={`mt-1 font-mono text-lg font-bold ${
                  plan.errorSkippedCount > 0 ? 'text-[var(--qg-warning)]' : 'text-[var(--qg-text-muted)]'
                }`}
              >
                {plan.errorSkippedCount}
              </div>
            </div>
            <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
              <div className="text-[10px] text-[var(--qg-text-muted)]">
                {isKa ? 'ტესტ ბილდები' : 'Test Builds'}
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-[var(--qg-accent-soft)]">
                #{testBuilds.length}
              </div>
            </div>
          </div>

          <p className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)]/80 px-3.5 py-2.5 text-[11px] text-[var(--qg-text-secondary)]">
            {isKa
              ? 'ტესტ ბილდი მუშაობს ნებისმიერ ეტაპზე (თუნდაც 1% ნათარგმნზე). უთარგმნელი და შეცდომიანი სტრიქონები არ წაიშლება — ისინი ავტომატურად დარჩება ორიგინალ ენაზე.'
              : 'Test Build works at any progress stage (even 1% translated). Untranslated and error-flagged lines are never blanked — their original source text is preserved cleanly.'}
          </p>

          {(() => {
            const targets = detectLocalizationTargetsFromEntries(entries, undefined, overrideCulture || 'en');
            const primary = targets.find((t) => !t.isEngineResource) ?? targets[0];
            const previewPaths = previewLocalizationOutputPaths({
              projectRoot: primary?.projectRoot || 'Game',
              targetName: primary?.targetName || 'Game',
              fileName: primary?.fileName || 'Game.locres',
              targetCulture: project.targetLanguage || 'ka',
              strategy: cultureStrategy,
              overrideCultures: parseCultureList(overrideCulture, 'en'),
            });
            const fntDiag = diagnoseFontRendering({ fonts, userFonts, dryRun: true });
            return (
              <div className="space-y-2 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3.5 py-2.5 text-[11px] text-[var(--qg-text-secondary)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {isKa ? 'ფონტები პაკეტში:' : 'Fonts in build:'}{' '}
                    <strong className="font-mono text-[var(--qg-text)]">
                      {fonts.filter((f) => Boolean(f.replacementFontId)).length}/{fonts.length}
                    </strong>{' '}
                    {isKa ? 'ჩანაცვლებული' : 'assigned'}
                  </span>
                  <span className={`font-mono text-[10px] font-semibold uppercase ${
                    fntDiag.status === 'full' ? 'text-emerald-400' : fntDiag.status === 'unsupported_structure' ? 'text-red-400' : 'text-amber-400'
                  }`}>
                    {fntDiag.status}
                  </span>
                </div>
                <div className="space-y-0.5 font-mono text-[10px] text-[var(--qg-text-muted)]">
                  {previewPaths.map((p) => (
                    <div key={p} className="truncate">{p}</div>
                  ))}
                </div>
                {fntDiag.unreplacedFontNames && fntDiag.unreplacedFontNames.length > 0 && (
                  <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-200">
                    {isKa ? 'ჩანაცვლების გარეშე:' : 'Unreplaced:'} {fntDiag.unreplacedFontNames.slice(0, 6).join(', ')}
                    {fntDiag.uncoveredScreens && fntDiag.uncoveredScreens.length > 0
                      ? ` · ${isKa ? 'ეკრანები:' : 'screens:'} ${fntDiag.uncoveredScreens.join(', ')}`
                      : ''}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Build Config */}
          <div className="space-y-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--qg-text-secondary)]">
                  {isKa ? 'პაჩის ფორმატი' : 'Test Patch Format'}
                </label>
                <select
                  value={format}
                  onChange={(e) => setFormat(e.target.value as TestBuildConfig['format'])}
                  className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] px-3 py-2 text-xs text-[var(--qg-text)] focus:border-[var(--qg-accent)] focus:outline-none"
                >
                  {isDesktop && <option value="pak">Unreal Mod .pak (~mods via RePak)</option>}
                  <option value="locres">Unreal Binary .locres (UE5 v3 CityHash64)</option>
                  <option value="po">Gettext .po</option>
                  <option value="csv">Spreadsheet .csv</option>
                  <option value="json">Structured .json</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--qg-text-secondary)]">
                  {isKa ? 'კულტურის აქტივაცია (UE)' : 'Culture Activation (UE)'}
                </label>
                <select
                  value={cultureStrategy}
                  onChange={(e) => setCultureStrategy(e.target.value as CultureActivationStrategy)}
                  className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] px-3 py-2 text-xs text-[var(--qg-text)] focus:border-[var(--qg-accent)] focus:outline-none"
                >
                  <option value="override_all">
                    {isKa ? `ყველა (${overrideCulture || 'en'}) — რეკომ.` : `Override All (${overrideCulture || 'en'}) — Rec.`}
                  </option>
                  <option value="selected_cultures">
                    {isKa ? `არჩეული (${overrideCulture || 'en'})` : `Selected (${overrideCulture || 'en'})`}
                  </option>
                  <option value="override_existing">
                    {isKa ? `ერთი (${(overrideCulture || 'en').split(/[,;\s]+/)[0]})` : `Single (${(overrideCulture || 'en').split(/[,;\s]+/)[0]})`}
                  </option>
                  <option value="both">
                    {isKa ? `ჩანაცვ. + ${project.targetLanguage || 'ka'}` : `Override + ${project.targetLanguage || 'ka'}`}
                  </option>
                  <option value="new_culture">
                    {isKa ? `ახალი კულტურა (${project.targetLanguage || 'ka'})` : `New Culture (${project.targetLanguage || 'ka'})`}
                  </option>
                </select>
              </div>

              {cultureStrategy !== 'new_culture' && (
                <div className="w-32">
                  <label className="mb-1 block text-[11px] font-medium text-[var(--qg-text-secondary)]">
                    {isKa ? 'კულტურები' : 'Cultures'}
                  </label>
                  <input
                    type="text"
                    value={overrideCulture}
                    onChange={(e) => setOverrideCulture(e.target.value)}
                    placeholder="en, ru"
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2.5 py-2 font-mono text-xs text-[var(--qg-text)] focus:border-[var(--qg-accent)] focus:outline-none"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-4 pt-2">
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--qg-text-secondary)]">
                  <input
                    type="checkbox"
                    checked={includeAiDrafts}
                    onChange={(e) => setIncludeAiDrafts(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                  />
                  <span>{isKa ? 'AI დრაფტების ჩართვა' : 'Include AI Drafts'}</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--qg-text-secondary)]">
                  <input
                    type="checkbox"
                    checked={includeNeedsReview}
                    onChange={(e) => setIncludeNeedsReview(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                  />
                  <span>{isKa ? 'გადასამოწმებლების ჩართვა' : 'Include Needs Review'}</span>
                </label>
                {canDeployToGame && (
                  <label className="flex cursor-pointer items-center gap-2 text-[11px] font-medium text-[var(--qg-accent-soft)]">
                    <input
                      type="checkbox"
                      checked={deployToGame}
                      onChange={(e) => setDeployToGame(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                    />
                    <span>{isKa ? 'პირდაპირ ~mods-ში კოპირება' : 'Copy directly to ~mods'}</span>
                  </label>
                )}
              </div>
            </div>

            {/* Direct Unreal Engine ~mods Folder Target */}
            <div className="space-y-1.5 border-t border-[var(--qg-border)] pt-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-medium text-[var(--qg-text-secondary)]">
                  {isKa ? 'სამიზნე ~mods საქაღალდე (.pak / .utoc)' : 'Target ~mods Folder (.pak / .utoc)'}
                </label>
                {targetModsDir.trim() !== DEFAULT_UNREAL_MODS_DIR && (
                  <button
                    type="button"
                    onClick={() => {
                      setTargetModsDir(DEFAULT_UNREAL_MODS_DIR);
                      onUpdateProject(project.id, { patchInstallPath: DEFAULT_UNREAL_MODS_DIR });
                    }}
                    className="text-[10px] text-[var(--qg-accent-soft)] hover:underline"
                  >
                    {isKa ? 'I Have No Change ~mods ჩასმა' : 'Use I Have No Change ~mods'}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={targetModsDir}
                  onChange={(e) => {
                    setTargetModsDir(e.target.value);
                    onUpdateProject(project.id, { patchInstallPath: e.target.value });
                  }}
                  placeholder={DEFAULT_UNREAL_MODS_DIR}
                  className="min-w-[220px] flex-1 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--qg-text)] focus:border-[var(--qg-accent)] focus:outline-none"
                />
                {isDesktop && window.qartuAPI?.selectOutputDirectory && (
                  <button
                    type="button"
                    onClick={() => void handleBrowseModsDir()}
                    className="qg-btn-ghost inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px]"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>{isKa ? 'არჩევა' : 'Browse'}</span>
                  </button>
                )}
                {isDesktop && window.qartuAPI?.showItemInFolder && resolvedModsTarget && (
                  <button
                    type="button"
                    onClick={() => void window.qartuAPI?.showItemInFolder(resolvedModsTarget)}
                    className="qg-btn-ghost inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px]"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>{isKa ? 'გახსნა' : 'Open'}</span>
                  </button>
                )}
              </div>
            </div>

            {project.antiCheatDetected && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  {isKa
                    ? `აღმოჩენილია ${project.antiCheatName}: ავტომატური დაყენება გამორთულია უსაფრთხოებისთვის.`
                    : `${project.antiCheatName} detected: direct deployment is disabled; isolated test package still compiles cleanly.`}
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => void handleRunTestBuild()}
                disabled={busy || entries.length === 0}
                className="qg-btn-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-45"
              >
                {isDesktop ? <Wrench className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
                <span>
                  {busy
                    ? isKa ? 'იგება ტესტ ბილდი…' : 'Building Test Build…'
                    : isKa ? `ტესტ ბილდის შექმნა (#${testBuilds.length + 1})` : `Build Test Patch (#${testBuilds.length + 1})`}
                </span>
              </button>

              {isDesktop && (
                <button
                  type="button"
                  onClick={() => void handleLaunchGame()}
                  disabled={launching}
                  className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-45"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{launching ? (isKa ? 'ეშვება…' : 'Launching…') : isKa ? 'თამაშის გაშვება' : 'Launch Game'}</span>
                </button>
              )}

              {activeRestore && (
                <button
                  type="button"
                  onClick={() => void handleRestoreOriginal()}
                  disabled={busy}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 px-3 py-2 text-xs font-medium text-red-300 hover:bg-red-500/10"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{isKa ? 'ორიგინალის დაბრუნება' : 'Restore Original Game'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Executable Selector on Desktop */}
          {isDesktop && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--qg-text-muted)]">
                  {isKa ? 'თამაშის გასაშვები (.exe)' : 'Game Executable (.exe)'}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  {executables.length > 0 ? (
                    <select
                      value={selectedExe}
                      onChange={(e) => {
                        setSelectedExe(e.target.value);
                        onUpdateProject(project.id, { launchExecutablePath: e.target.value });
                      }}
                      className="max-w-full flex-1 rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--qg-text)]"
                    >
                      {executables.map((exe) => (
                        <option key={exe.filePath} value={exe.filePath}>
                          {exe.relativePath} {exe.recommended ? '(Recommended)' : ''}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="truncate font-mono text-[11px] text-[var(--qg-text-secondary)]">
                      {selectedExe || (isKa ? 'არ არის არჩეული' : 'Not configured yet')}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleSelectExe()}
                className="qg-btn-ghost inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>{isKa ? '.exe არჩევა' : 'Browse .exe'}</span>
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>{errorMsg}</span>
            </div>
          )}
          {statusMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>{statusMsg}</span>
            </div>
          )}

          {/* Test Build History */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
              {isKa ? 'ტესტ ბილდების ისტორია' : 'Test Build History'}
            </div>
            {testBuilds.length === 0 ? (
              <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4 text-center text-[11px] text-[var(--qg-text-muted)]">
                {isKa ? 'ჯერ ტესტ ბილდი არ შექმნილა.' : 'No test builds created yet.'}
              </div>
            ) : (
              <div className="divide-y divide-[var(--qg-border)] rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
                {testBuilds.slice(0, 8).map((b) => (
                  <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-[11px]">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-[var(--qg-accent-soft)]">
                          Build #{b.testBuildNumber ?? 1}
                        </span>
                        <span className="rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-1.5 py-0.5 font-mono text-[10px] uppercase">
                          {b.outputFormat}
                        </span>
                        <span className={b.validationPassed !== false ? 'text-emerald-400' : 'text-red-400'}>
                          {b.validationPassed !== false ? (isKa ? 'ვალიდურია' : 'Valid') : (isKa ? 'შეცდომა' : 'Invalid')}
                        </span>
                        <span className="text-[var(--qg-text-muted)]">
                          {b.includedCount ?? 0} {isKa ? 'ნათარგ.' : 'incl.'} · {b.untranslatedPreservedCount ?? 0}{' '}
                          {isKa ? 'ორიგინ.' : 'orig.'}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--qg-text-muted)]">
                        {b.installedModsDir ? `${b.installedModsDir}` : b.outputPath}
                      </div>
                    </div>
                    {isDesktop && window.qartuAPI?.showItemInFolder && !b.outputPath.startsWith('download://') && (
                      <button
                        type="button"
                        onClick={() => void window.qartuAPI?.showItemInFolder(b.installedModsDir || b.outputPath)}
                        className="qg-btn-ghost inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[10px]"
                      >
                        <FolderOpen className="h-3 w-3" />
                        <span>{b.installedModsDir ? (isKa ? '~mods' : 'Open ~mods') : isKa ? 'საქაღალდე' : 'Open'}</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
