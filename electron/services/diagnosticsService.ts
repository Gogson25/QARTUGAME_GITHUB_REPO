import fs from 'fs';
import os from 'os';
import path from 'path';
import type {
  DiagnosticCheckItem,
  DiagnosticReportSummary,
  ToolRegistryEntry,
} from '../../src/shared/types.js';
import { listAvailableGeminiModels, testGeminiModelTranslation } from './geminiService.js';
import type { GeminiCredentialStore } from './credentialStore.js';
import type { QartuDatabase } from './database.js';
import { listDependencyStatuses, repairDependency, verifyDependency } from './dependencyManager.js';
import { getDiskSpace } from './archiveService.js';
import { getOodleConfigState } from './oodleService.js';
import { createProjectBackup, saveProjectRecoveryPoint } from './backupService.js';
import { verifyActiveRestorePointInstalled } from './patchService.js';

export async function runFullSystemDiagnostics(params: {
  db: QartuDatabase;
  toolsDir: string;
  projectBackupsRoot: string;
  geminiCreds: GeminiCredentialStore;
  projectId?: string;
  testLiveGemini?: boolean;
  appVersion: string;
}): Promise<DiagnosticReportSummary> {
  const checks: DiagnosticCheckItem[] = [];
  const projects = params.db.getProjects();
  const activeProject = params.projectId
    ? projects.find((p) => p.id === params.projectId) ?? projects[0]
    : projects[0];
  const entries = activeProject ? params.db.getEntries(activeProject.id) : [];
  const fonts = activeProject ? params.db.getFonts(activeProject.id) : [];
  const settings = params.db.getAppSettings();

  // 1. Runtime & Electron Environment
  checks.push({
    id: 'runtime_env',
    category: 'runtime',
    titleKa: 'აპლიკაციის გარემო და პლატფორმა',
    titleEn: 'Application Runtime & OS Environment',
    status: 'passed',
    explanationKa: `QartuGame v${params.appVersion} მუშაობს ${os.platform()} (${os.arch()}) გარემოში · Node ${process.version}.`,
    explanationEn: `QartuGame v${params.appVersion} running on ${os.platform()} (${os.arch()}) · Node ${process.version}.`,
    impactKa: 'სტუდიის ბირთვი და ლოკალური ფაილური სისტემის API გამართულია.',
    impactEn: 'Core studio engine and local filesystem APIs are active.',
    remediationKa: 'მოქმედება არ არის საჭირო.',
    remediationEn: 'No action needed.',
    technicalDetail: `Platform=${os.platform()}, Arch=${os.arch()}, CPUs=${os.cpus().length}, RAM=${Math.round(os.totalmem() / (1024 ** 3))}GB`,
  });

  // 2. Database Health & Integrity Check
  const dbInfo = params.db.getInfo();
  const integrity = params.db.runIntegrityCheck();
  checks.push({
    id: 'database_health',
    category: 'database',
    titleKa: 'მონაცემთა ბაზის მთლიანობა',
    titleEn: 'Database Health & Integrity Check',
    status: !integrity.ok
      ? 'failed'
      : dbInfo.driver === 'sqlite'
        ? 'passed'
        : 'warning',
    explanationKa: !integrity.ok
      ? 'მონაცემთა ბაზის მთლიანობის შემოწმება ჩავარდა.'
      : dbInfo.driver === 'sqlite'
        ? `SQLite ბაზა (სქემა v${dbInfo.schemaVersion}) სრულად გამართულია.`
        : `აქტიურია JSON ატომური შენახვა (better-sqlite3 ამ გარემოში არ არის ჩატვირთული).`,
    explanationEn: !integrity.ok
      ? 'Database integrity check reported a failure.'
      : dbInfo.driver === 'sqlite'
        ? `SQLite database (schema v${dbInfo.schemaVersion}) passed integrity_check cleanly.`
        : `Running in json-atomic fallback mode (native better-sqlite3 not loaded here).`,
    impactKa: !integrity.ok
      ? 'პროექტების და თარგმანების შენახვა შეიძლება დაზიანდეს.'
      : dbInfo.driver === 'sqlite'
        ? 'სწრაფი ტრანზაქციული შენახვა და გვერდების ძებნა სრულად აქტიურია.'
        : 'მონაცემები ინახება ატომურად, თუმცა ძალიან დიდ პროექტებზე SQLite უფრო სწრაფია.',
    impactEn: !integrity.ok
      ? 'Saving projects or translations may fail until resolved.'
      : dbInfo.driver === 'sqlite'
        ? 'Fast transactional SQLite storage and indexed search are active.'
        : 'Atomic JSON saves remain safe, though native SQLite is faster on 50k+ string games.',
    remediationKa: !integrity.ok
      ? 'შექმენით სარეზერვო ასლი ან აღადგინეთ ბოლო ვალიდური backup.'
      : dbInfo.driver === 'sqlite'
        ? 'მოქმედება არ არის საჭირო.'
        : 'Windows დესკტოპ ბილდში `better-sqlite3` კომპილდება და JSON მონაცემები ავტომატურად მიგრირდება სარეზერვო ასლის შექმნით.',
    remediationEn: !integrity.ok
      ? 'Create or restore from a verified project backup in the Backups view.'
      : dbInfo.driver === 'sqlite'
        ? 'No action needed.'
        : 'Packaged Windows Electron builds rebuild better-sqlite3 automatically and migrate existing JSON data with a backup.',
    technicalDetail: integrity.details,
  });

  // 3. Storage & Write Permissions + Disk Space
  const dataDir = params.db.getDataDir();
  let writable = false;
  try {
    const probe = path.join(dataDir, `.diag_write_${Date.now()}`);
    fs.writeFileSync(probe, 'ok', 'utf-8');
    fs.unlinkSync(probe);
    writable = true;
  } catch {
    writable = false;
  }
  const diskInfo = getDiskSpace(dataDir);
  const freeGb = diskInfo.freeBytes / 1024 ** 3;
  checks.push({
    id: 'storage_permissions',
    category: 'storage',
    titleKa: 'დისკის სივრცე და ჩაწერის უფლებები',
    titleEn: 'Disk Space & Write Permissions',
    status: !writable ? 'failed' : diskInfo.freeBytes > 0 && freeGb < 1 ? 'warning' : 'passed',
    explanationKa: !writable
      ? 'მონაცემთა საქაღალდეში ჩაწერის უფლება დაბლოკილია.'
      : `ჩაწერის უფლება გამართულია · თავისუფალი ადგილი: ${diskInfo.freeBytes > 0 ? `${freeGb.toFixed(1)} GB` : 'უცნობია'}.`,
    explanationEn: !writable
      ? 'Studio data directory is not writable.'
      : `Data directory is writable · Free space: ${diskInfo.freeBytes > 0 ? `${freeGb.toFixed(1)} GB` : 'unknown'}.`,
    impactKa: !writable
      ? 'პაჩები, სარეზერვო ასლები და ცვლილებები ვერ შეინახება.'
      : 'სარეზერვო ასლებისა და ტესტ ბილდების ჩაწერა შესაძლებელია.',
    impactEn: !writable
      ? 'Patches, backups, and project edits cannot be saved.'
      : 'Test builds and project backups can be written safely.',
    remediationKa: !writable
      ? 'შეამოწმეთ საქაღალდის უფლებები ან შეცვალეთ ნაგულისხმევი სამუშაო საქაღალდე.'
      : 'გაათავისუფლეთ მინიმუმ 2 GB დისკის სივრცე დიდი .pak პაჩებისთვის.',
    remediationEn: !writable
      ? 'Check folder permissions or run from a user-writable directory.'
      : 'Keep at least 2 GB free if unpacking/repacking large .pak game archives.',
    technicalDetail: `dataDir=${dataDir}`,
  });

  // 4. External Tools (RePak, Retoc, UnrealLocres, QartuUeHelper, FFmpeg)
  const tools: ToolRegistryEntry[] = listDependencyStatuses(params.toolsDir);
  for (const tool of tools) {
    const isCritical = tool.required;
    let status: DiagnosticCheckItem['status'] = 'not_tested';
    if (tool.installed && tool.integrityStatus === 'verified') {
      status = 'passed';
    } else if (tool.installed) {
      status = 'warning';
    } else {
      status = isCritical ? 'warning' : 'not_tested';
    }

    const isUnityTool = tool.id === 'unityhelper' || tool.id === 'cpp2il';
    checks.push({
      id: `tool_${tool.id}`,
      category: 'tools',
      titleKa: `${tool.name} (${tool.executableName})`,
      titleEn: `${tool.name} (${tool.executableName})`,
      status,
      explanationKa: tool.installed
        ? `დაყენებულია (${tool.installedVersion || tool.version}) · ${tool.detectedPath || ''}`
        : `არ არის დაყენებული (${tool.purposeKa}).`,
      explanationEn: tool.installed
        ? `Installed (${tool.installedVersion || tool.version}) · ${tool.detectedPath || ''}`
        : `Not installed (${tool.purposeEn}).`,
      impactKa: tool.installed
        ? 'ინსტრუმენტი მზადაა გამოსაყენებლად.'
        : isUnityTool
          ? 'Unity სტრიპტ-TypeTree MonoBehaviour-ების, IL2CPP სქემებისა და AssetBundle-ების ღრმა ანალიზი შეზღუდული იქნება.'
          : isCritical
            ? 'თუ თამაში იყენებს .pak არქივებს, RePak-ის გარეშე .pak შეფუთვა/ამოღება არ იმუშავებს (თავისუფალი .locres ბილდი მაინც მუშაობს).'
            : 'სურვილისამებრ ინსტრუმენტი — საჭიროა მხოლოდ სპეციფიკური ფორმატებისთვის.',
      impactEn: tool.installed
        ? 'Executable found and ready.'
        : isUnityTool
          ? 'Deep Unity TypeTree recovery for stripped Mono/IL2CPP MonoBehaviours and helper bundle inspection will be unavailable.'
          : isCritical
            ? '.pak archive extraction/packing requires RePak; loose .locres builds still work cleanly.'
            : 'Optional helper tool required only for specialized formats.',
      remediationKa: tool.installed
        ? 'დააჭირეთ შემოწმებას საჭიროების შემთხვევაში.'
        : isUnityTool
          ? 'გახსენით Dependencies და დააყენეთ ან შეამოწმეთ QartuUnityHelper.'
          : 'გახსენით Dependencies ან დააჭირეთ დაყენებას/აღდგენას.',
      remediationEn: tool.installed
        ? 'Run health verification if you encounter archive errors.'
        : isUnityTool
          ? 'Verify QartuUnityHelper in Dependencies or rebuild tools/QartuUnityHelper in dev mode.'
          : 'Install from Dependencies view when working with Unreal archives.',
      technicalDetail: tool.healthCheckOutput || tool.lastError || tool.compatibilityNote,
      repairActionId: tool.installed ? 'verify_dependencies' : `repair_dependency:${tool.id}`,
      repairLabelKa: tool.installed ? 'ხელახლა შემოწმება' : `${tool.name} შეკეთება/დაყენება`,
      repairLabelEn: tool.installed ? 'Verify Tool' : `Install / Repair ${tool.name}`,
      requiresConfirmation: !tool.installed,
    });
  }

  // 5. Oodle Archive Decompression State
  const oodle = getOodleConfigState(params.toolsDir, params.db);
  checks.push({
    id: 'archives_oodle',
    category: 'archives',
    titleKa: 'Oodle კომპრესიის ბიბლიოთეკა (.pak / .utoc)',
    titleEn: 'Oodle Archive Compression Support',
    status: oodle.configured && oodle.compatible ? 'passed' : 'not_tested',
    explanationKa: oodle.configured
      ? `კონფიგურირებულია: ${oodle.fileName || oodle.dllPath} (${oodle.verificationState})`
      : 'Oodle DLL არ არის მითითებული (საჭიროა მხოლოდ Oodle-ით შეკუმშული არქივებისთვის).',
    explanationEn: oodle.configured
      ? `Configured: ${oodle.fileName || oodle.dllPath} (${oodle.verificationState})`
      : 'No Oodle DLL configured yet (only required if target game uses Oodle-compressed archives).',
    impactKa: oodle.configured ? 'Oodle არქივების ამოღება მზადაა.' : 'Zlib/არაშეკუმშული არქივები მაინც მუშაობს.',
    impactEn: oodle.configured ? 'Oodle decompression ready.' : 'Zlib and uncompressed archives still work.',
    remediationKa: 'თუ თამაში იყენებს Oodle-ს, მიუთითეთ თამაშის oo2core_*.dll არქივების განყოფილებაში.',
    remediationEn: 'Auto-detect oo2core_*_win64.dll from your game folder inside Dependencies or Archive Explorer.',
  });

  // 6. Gemini AI Key & Connectivity
  const keyStatus = params.geminiCreds.getStatus();
  let geminiStatus: DiagnosticCheckItem['status'] = 'not_tested';
  let geminiDetail = '';
  if (!keyStatus.configured) {
    geminiStatus = 'warning';
    geminiDetail = 'No Gemini API key configured in secure store or GEMINI_API_KEY env.';
  } else if (params.testLiveGemini) {
    const modelId = String(settings.geminiModelId || 'gemini-2.5-flash');
    const apiKey = params.geminiCreds.getApiKey();
    try {
      const modelsRes = await listAvailableGeminiModels(apiKey, keyStatus.source);
      const testRes = await testGeminiModelTranslation(apiKey, modelId);
      if (testRes.ok) {
        geminiStatus = 'passed';
        geminiDetail = `Model ${modelId} responded in ${testRes.usage?.durationMs ?? 0}ms · ${modelsRes.models.filter((m) => m.available).length} models listed.`;
      } else {
        geminiStatus = 'failed';
        geminiDetail = testRes.error || 'Live Gemini test request failed.';
      }
    } catch (err) {
      geminiStatus = 'failed';
      geminiDetail = err instanceof Error ? err.message : String(err);
    }
  } else {
    geminiStatus = 'not_tested';
    geminiDetail = `Key configured (${keyStatus.maskedHint || keyStatus.source}); live API test skipped until requested.`;
  }

  checks.push({
    id: 'gemini_ai',
    category: 'ai',
    titleKa: 'Google Gemini API და მოდელები',
    titleEn: 'Google Gemini API & Model Availability',
    status: geminiStatus,
    explanationKa:
      geminiStatus === 'passed'
        ? 'Gemini API გასაღები და არჩეული მოდელი ცოცხლად შემოწმდა და მუშაობს.'
        : geminiStatus === 'failed'
          ? 'Gemini API კავშირი ან მოდელის ტესტი ჩავარდა.'
          : keyStatus.configured
            ? `API გასაღები შენახულია (${keyStatus.maskedHint || keyStatus.source}). დააჭირეთ „სრული ტესტი + Gemini“ კავშირის შესამოწმებლად.`
            : 'Gemini API გასაღები არ არის დაყენებული (AI თარგმნა ვერ გაეშვება).',
    explanationEn:
      geminiStatus === 'passed'
        ? 'Gemini API key and active model verified live.'
        : geminiStatus === 'failed'
          ? 'Gemini API live connectivity check failed.'
          : keyStatus.configured
            ? `API key is configured (${keyStatus.maskedHint || keyStatus.source}). Run Live AI Check to verify quota & latency.`
            : 'Gemini API key not configured yet (required for Gemini translation).',
    impactKa: keyStatus.configured
      ? 'AI თარგმნა და TM-თან ერთობლივი მუშაობა შესაძლებელია.'
      : 'შეგიძლიათ გამოიყენოთ ხელით თარგმნა, TM ან ლოკალური Ollama მოდელი.',
    impactEn: keyStatus.configured
      ? 'Gemini batch translation and AI review are enabled.'
      : 'Manual translation, TM, and local Ollama remain available without a Gemini key.',
    remediationKa: keyStatus.configured
      ? 'შეამოწმეთ მოდელები AI მოდელების გვერდზე.'
      : 'შეიყვანეთ Gemini API გასაღები პარამეტრებში.',
    remediationEn: keyStatus.configured
      ? 'Verify preferred & reserve models in Settings or AI Models.'
      : 'Add a Gemini API key in Settings → Gemini AI.',
    technicalDetail: geminiDetail,
  });

  // 7. Active Project & Files Readiness
  if (activeProject) {
    const dirExists = activeProject.gameDir ? fs.existsSync(activeProject.gameDir) : false;
    const errorCount = entries.filter((e) => e.validationWarnings.some((w) => w.severity === 'error')).length;
    checks.push({
      id: 'active_project',
      category: 'project',
      titleKa: `აქტიური პროექტი: ${activeProject.name}`,
      titleEn: `Active Project: ${activeProject.name}`,
      status: !dirExists && activeProject.platform !== 'file' ? 'warning' : errorCount > 0 ? 'warning' : 'passed',
      explanationKa: `სტრიქონები: ${entries.length} · შეცდომები: ${errorCount} · საქაღალდე: ${dirExists ? 'ნაპოვნია' : 'მხოლოდ ფაილური/არ მოიძებნა'}`,
      explanationEn: `Strings: ${entries.length} · Token errors: ${errorCount} · Folder: ${dirExists ? 'accessible' : 'file-only or missing'}`,
      impactKa: errorCount > 0
        ? 'ტესტ ბილდი ავტომატურად გამოტოვებს შეცდომიან სტრიქონებს და შეინარჩუნებს ორიგინალს, მაგრამ ფინალურ ბილდამდე გაასწორეთ.'
        : 'პროექტის სტრუქტურა ჯანსაღია.',
      impactEn: errorCount > 0
        ? 'Test Build safely skips error-flagged entries while keeping original text, but resolve errors before final build.'
        : 'Active project data is valid and accessible.',
      remediationKa: dirExists ? 'გააგრძელეთ სამუშაო ნაბიჯები.' : 'მიუთითეთ თამაშის საქაღალდე My Games-ში, თუ გსურთ პირდაპირი ინსტალაცია და გაშვება.',
      remediationEn: dirExists ? 'Continue workflow normally.' : 'Reconnect the game folder in My Games if you want direct install and Launch Game.',
      technicalDetail: `gameDir=${activeProject.gameDir || '(none)'}, engine=${activeProject.engine} ${activeProject.engineVersion}`,
    });

    // 8. Georgian Fonts Coverage Check
    const missingGeorgianFonts = fonts.filter((f) => !f.hasGeorgianGlyphs && !f.replacementFontId);
    checks.push({
      id: 'fonts_georgian',
      category: 'fonts',
      titleKa: 'ქართული ფონტების დაფარვა (SFNT)',
      titleEn: 'Georgian Font Glyph Coverage',
      status: fonts.length === 0 ? 'not_tested' : missingGeorgianFonts.length > 0 ? 'warning' : 'passed',
      explanationKa:
        fonts.length === 0
          ? 'პროექტში თამაშის ფონტები ჯერ არ არის სკანირებული.'
          : missingGeorgianFonts.length > 0
            ? `${missingGeorgianFonts.length}/${fonts.length} თამაშის ფონტს აკლია ქართული გლიფები და ჩამნაცვლებელი.`
            : `ყველა (${fonts.length}) ფონტს აქვს ქართული გლიფები ან არჩეული ჩამნაცვლებელი.`,
      explanationEn:
        fonts.length === 0
          ? 'No game font assets inspected in this project yet.'
          : missingGeorgianFonts.length > 0
            ? `${missingGeorgianFonts.length}/${fonts.length} font(s) lack Georgian glyphs and have no assigned replacement.`
            : `All ${fonts.length} font(s) support Georgian or have an assigned replacement font.`,
      impactKa: missingGeorgianFonts.length > 0
        ? 'თამაშში ქართული ტექსტი შეიძლება გამოჩნდეს კვადრატებად (tofu).'
        : 'ქართული ასოების ასახვა უზრუნველყოფილია.',
      impactEn: missingGeorgianFonts.length > 0
        ? 'Georgian letters may render as blank tofu boxes in-game without font replacement.'
        : 'Georgian character rendering readiness verified.',
      remediationKa: 'გახსენით Fonts გვერდი და აირჩიეთ ქართული ფონტი ან შეამოწმეთ .ttf/.otf ფაილი.',
      remediationEn: 'Open Fonts Manager to inspect SFNT cmap tables or assign a Georgian replacement font.',
    });

    // 9. Test Build & Restore Readiness
    const restorePoints = params.db.getRestorePoints(activeProject.id);
    const activePatchInstalled = verifyActiveRestorePointInstalled(activeProject.gameDir, restorePoints);
    const backups = params.db.getProjectBackups(activeProject.id);
    checks.push({
      id: 'backup_recovery_health',
      category: 'build',
      titleKa: 'ტესტ ბილდი, სარეზერვო ასლები და აღდგენა',
      titleEn: 'Test Build, Backup & Restore Point Health',
      status: entries.length === 0 ? 'not_tested' : backups.length > 0 ? 'passed' : 'warning',
      explanationKa: `სარეზერვო ასლები: ${backups.length} · აღდგენის წერტილები: ${params.db.getRecoveryPoints(activeProject.id).length} · თამაშში აქტიური პაჩი: ${activePatchInstalled ? 'კი' : 'არა'}.`,
      explanationEn: `Project backups: ${backups.length} · Recovery points: ${params.db.getRecoveryPoints(activeProject.id).length} · Active game patch on disk: ${activePatchInstalled ? 'yes' : 'no'}.`,
      impactKa: backups.length === 0
        ? 'ჯერ არ შექმნილა პროექტის სრული სარეზერვო ასლი.'
        : 'შეგიძლიათ უსაფრთხოდ აღადგინოთ პროექტი ან დატესტოთ პაჩი ნებისმიერ ეტაპზე.',
      impactEn: backups.length === 0
        ? 'No full project backup snapshot created yet.'
        : 'Verified backup snapshot ready for one-click restore or Test Build.',
      remediationKa: backups.length === 0 ? 'შექმენით სარეზერვო ასლი ერთი ღილაკით.' : 'სისტემა მზადაა.',
      remediationEn: backups.length === 0 ? 'Create an initial project backup snapshot now.' : 'Backup & test pipeline ready.',
      repairActionId: backups.length === 0 ? 'create_backup' : undefined,
      repairLabelKa: backups.length === 0 ? 'სარეზერვო ასლის შექმნა' : undefined,
      repairLabelEn: backups.length === 0 ? 'Create Backup Now' : undefined,
      requiresConfirmation: false,
    });

    // 10. Latest Build Validation Health
    const builds = params.db.getBuilds(activeProject.id);
    const latestBuild = builds[0];
    if (!latestBuild) {
      checks.push({
        id: 'latest_build_validation',
        category: 'build',
        titleKa: 'ბოლო ბილდის ვალიდაცია',
        titleEn: 'Latest Build Validation',
        status: 'not_tested',
        explanationKa: 'ამ პროექტისთვის ჯერ არ შექმნილა პაჩის ან ტესტ ბილდი.',
        explanationEn: 'No patch or test build has been generated for this project yet.',
        impactKa: 'აგების შემდეგ აქ გამოჩნდება .locres, .uasset და .pak ვალიდაციის ზუსტი შედეგი.',
        impactEn: 'Once a build runs, .locres, .uasset, and .pak validation results appear here.',
        remediationKa: 'გახსენით Build გვერდი და გაუშვით პაჩის ან ტესტ ბილდის შექმნა.',
        remediationEn: 'Run a Test Build or Final Patch Build in the Build view to validate output.',
      });
    } else {
      const isBuildFailed = latestBuild.status === 'blocked' || latestBuild.validationPassed === false;
      const isBuildWarning = !isBuildFailed && latestBuild.status === 'warning';
      const reasons = latestBuild.validationFailureReasons ?? [];
      const rec = latestBuild.uassetReconciliation;
      const recSummaryText = rec
        ? `uassetUpdated=${rec.uassetUpdatedCount}, locresCompiled=${rec.locresCompiledCount}, pairs=${rec.succeededPackagePairs}/${rec.expectedPackagePairs}, missingFile=${rec.missingOriginalFileCount}, unmatchedKey=${rec.helperUnmatchedKeyCount}, saveError=${rec.saveErrorCount}`
        : '';
      checks.push({
        id: 'latest_build_validation',
        category: 'build',
        titleKa: 'ბოლო ბილდის ვალიდაცია',
        titleEn: 'Latest Build Validation',
        status: isBuildFailed ? 'failed' : isBuildWarning ? 'warning' : 'passed',
        explanationKa: isBuildFailed
          ? `ბოლო ბილდი (${latestBuild.id}) დაბლოკილია ან ვერ გაიარა ვალიდაცია${reasons.length > 0 ? `: ${reasons[0]}` : '.'}`
          : isBuildWarning
            ? `ბოლო ბილდი (${latestBuild.id}) აიგო გაფრთხილებებით (${latestBuild.warnings.length}).`
            : `ბოლო ბილდი (${latestBuild.id}) სრულად ვალიდურია (${latestBuild.sizeBytes} ბაიტი).`,
        explanationEn: isBuildFailed
          ? `Latest build (${latestBuild.id}) is blocked or failed validation${reasons.length > 0 ? `: ${reasons[0]}` : '.'}`
          : isBuildWarning
            ? `Latest build (${latestBuild.id}) succeeded with ${latestBuild.warnings.length} warning(s).`
            : `Latest build (${latestBuild.id}) passed all validation checks (${latestBuild.sizeBytes} bytes).`,
        impactKa: isBuildFailed
          ? 'პაჩი არასრულია ან დაზიანებულია — თამაშში ტექსტები/ფონტები შეიძლება არ აისახოს სწორად.'
          : isBuildWarning
            ? 'ბილდი დასაშვებია ტესტირებისთვის, მაგრამ შეამოწმეთ გაფრთხილებები.'
            : 'ყველა ექსპორტირებული ლოკალიზაციის ფაილი და .pak ინდექსი დადასტურებულია.',
        impactEn: isBuildFailed
          ? 'Build validation failed; affected subtitles, UI strings, or fonts may fail to load in-game.'
          : isBuildWarning
            ? 'Build completed with non-blocking warnings; inspect warnings before final release.'
            : 'All staged localization payloads and archive indices passed integrity validation.',
        remediationKa: isBuildFailed
          ? 'შეამოწმეთ ვალიდაციის მიზეზები Build ჟურნალში და გამოასწორეთ პრობლემური ასეტები/ფონტები.'
          : isBuildWarning
            ? 'გადახედეთ ბილდის გაფრთხილებებს Build გვერდზე.'
            : 'მოქმედება არ არის საჭირო.',
        remediationEn: isBuildFailed
          ? 'Inspect validationFailureReasons in the Build log and resolve failing UAssets, .locres targets, or fonts before deploying.'
          : isBuildWarning
            ? 'Review build warnings in the Build view before final distribution.'
            : 'No action needed.',
        technicalDetail: [
          `buildId=${latestBuild.id}`,
          `status=${latestBuild.status}`,
          `validationPassed=${String(latestBuild.validationPassed)}`,
          recSummaryText,
          reasons.length > 0 ? `reasons=${reasons.join(' | ')}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      });
    }
  } else {
    checks.push({
      id: 'active_project',
      category: 'project',
      titleKa: 'აქტიური პროექტი',
      titleEn: 'Active Project',
      status: 'not_tested',
      explanationKa: 'აქტიური პროექტი არ არის არჩეული.',
      explanationEn: 'No active game project loaded yet.',
      impactKa: 'პროექტის გარეშე ტესტ ბილდი და სტრიქონების შემოწმება გამოტოვებულია.',
      impactEn: 'Project-specific checks are skipped until a game is added.',
      remediationKa: 'დაამატეთ თამაში My Games-იდან.',
      remediationEn: 'Add or import a game project in My Games.',
    });
  }

  // 10. Windows Packaging Configuration Check
  const isWin = os.platform() === 'win32';
  checks.push({
    id: 'windows_packaging',
    category: 'packaging',
    titleKa: 'Windows ინსტალერის მზადყოფნა',
    titleEn: 'Windows Installer & Packaging Context',
    status: isWin ? 'passed' : 'warning',
    explanationKa: isWin
      ? 'აპლიკაცია გაშვებულია Windows გარემოში — NSIS/Portable და .exe თამაშის გაშვება სრულად ხელმისაწვდომია.'
      : `მიმდინარე გარემოა ${os.platform()} — Windows .exe გაშვება და NSIS ბილდი სრულდება Windows PC-ზე ან GitHub Actions CI-ზე.`,
    explanationEn: isWin
      ? 'Running natively on Windows — game .exe launching and Windows installer packaging are natively supported.'
      : `Running in ${os.platform()} environment — native .exe game launching and NSIS Windows installer build run on Windows or GitHub Actions CI.`,
    impactKa: isWin ? 'ყველა დესკტოპ ფუნქცია ხელმისაწვდომია.' : 'ვებ/Linux რეჟიმში პაჩის .locres/.po/.csv/.json ბილდები მაინც სრულად იქმნება.',
    impactEn: isWin ? 'Full Windows runtime capabilities available.' : '.locres/.po/.csv/.json patch compilation works here; Windows .exe launching requires Windows.',
    remediationKa: isWin ? 'მოქმედება არ არის საჭირო.' : 'Windows რელიზისთვის გამოიყენეთ `.github/workflows/build-windows.yml`.',
    remediationEn: isWin ? 'No action required.' : 'Use GitHub Actions `.github/workflows/build-windows.yml` or Windows runner for .exe packaging.',
  });

  const passedCount = checks.filter((c) => c.status === 'passed').length;
  const warningCount = checks.filter((c) => c.status === 'warning').length;
  const failedCount = checks.filter((c) => c.status === 'failed').length;
  const notTestedCount = checks.filter((c) => c.status === 'not_tested').length;

  return {
    generatedAt: new Date().toISOString(),
    totalChecks: checks.length,
    passedCount,
    warningCount,
    failedCount,
    notTestedCount,
    checks,
  };
}

export async function executeDiagnosticRepairAction(params: {
  actionId: string;
  db: QartuDatabase;
  toolsDir: string;
  projectBackupsRoot: string;
  projectId?: string;
}): Promise<{ ok: boolean; messageKa: string; messageEn: string }> {
  const { actionId, db, toolsDir, projectBackupsRoot, projectId } = params;

  if (actionId === 'create_backup') {
    const targetId = projectId || db.getProjects()[0]?.id;
    if (!targetId) {
      return { ok: false, messageKa: 'პროექტი ვერ მოიძებნა.', messageEn: 'No project available for backup.' };
    }
    const res = createProjectBackup({
      db,
      projectBackupsRoot,
      projectId: targetId,
      trigger: 'manual',
      force: true,
      notes: 'Created via Diagnostics repair',
    });
    return {
      ok: true,
      messageKa: `შეიქმნა სარეზერვო ასლი (${res.backup.entryCount} სტრიქონი).`,
      messageEn: `Created verified backup (${res.backup.entryCount} strings).`,
    };
  }

  if (actionId === 'create_recovery_point') {
    const targetId = projectId || db.getProjects()[0]?.id;
    if (!targetId) {
      return { ok: false, messageKa: 'პროექტი ვერ მოიძებნა.', messageEn: 'No project available.' };
    }
    const point = saveProjectRecoveryPoint({
      db,
      projectId: targetId,
      trigger: 'manual',
      summary: 'Manual recovery snapshot from Diagnostics',
    });
    return {
      ok: Boolean(point),
      messageKa: point ? 'აღდგენის წერტილი შენახულია.' : 'ვერ შეიქმნა აღდგენის წერტილი.',
      messageEn: point ? 'Recovery point saved.' : 'Could not save recovery point.',
    };
  }

  if (actionId === 'verify_dependencies') {
    const list = listDependencyStatuses(toolsDir);
    for (const item of list) {
      if (item.installed) {
        await verifyDependency(toolsDir, item.id);
      }
    }
    return {
      ok: true,
      messageKa: 'დაყენებული ინსტრუმენტების შემოწმება დასრულდა.',
      messageEn: 'Verified all installed dependencies.',
    };
  }

  if (actionId.startsWith('repair_dependency:')) {
    const toolId = actionId.split(':')[1];
    const res = await repairDependency(toolsDir, toolId);
    return {
      ok: res.ok,
      messageKa: res.ok ? `${toolId} წარმატებით შეკეთდა/დაყენდა.` : res.error || 'შეცდომა შეკეთებისას.',
      messageEn: res.ok ? `${toolId} repaired/installed successfully.` : res.error || 'Dependency repair failed.',
    };
  }

  return {
    ok: false,
    messageKa: `უცნობი გამოსწორების ქმედება: ${actionId}`,
    messageEn: `Unknown repair action: ${actionId}`,
  };
}
