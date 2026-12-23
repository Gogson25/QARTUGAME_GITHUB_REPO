import { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  History,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  AppSettings,
  BackupSettings,
  GameProject,
  InterfaceLang,
  ProjectBackupRecord,
  RecoveryPoint,
} from '../shared/types';

interface BackupsViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  project: GameProject | null;
  settings: AppSettings;
  backups: ProjectBackupRecord[];
  recoveryPoints: RecoveryPoint[];
  onCreateBackup: (projectId: string) => Promise<{ created: boolean; deduplicated: boolean; backup?: ProjectBackupRecord }>;
  onValidateBackup: (backupId: string) => Promise<{ valid: boolean; error?: string; entryCount?: number }>;
  onRestoreBackup: (backupId: string) => Promise<{ ok: boolean; error?: string }>;
  onDeleteBackup: (backupId: string) => Promise<{ deleted: boolean; error?: string }>;
  onSaveRecoveryNow: (projectId: string) => Promise<RecoveryPoint | null>;
  onRestoreRecovery: (recoveryId: string) => Promise<{ ok: boolean; error?: string }>;
  onDeleteRecovery: (recoveryId: string) => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}

const DEFAULT_BACKUP_SETTINGS: BackupSettings = {
  autoBackupEnabled: true,
  autoBackupIntervalMinutes: 15,
  backupBeforeRiskOps: true,
  maxBackupsPerProject: 10,
};

export function BackupsView({
  lang,
  project,
  settings,
  backups,
  recoveryPoints,
  onCreateBackup,
  onValidateBackup,
  onRestoreBackup,
  onDeleteBackup,
  onSaveRecoveryNow,
  onRestoreRecovery,
  onDeleteRecovery,
  onUpdateSettings,
}: BackupsViewProps) {
  const isKa = lang === 'ka';
  const backupCfg: BackupSettings = { ...DEFAULT_BACKUP_SETTINGS, ...(settings.backupSettings ?? {}) };
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmRestoreBackupId, setConfirmRestoreBackupId] = useState<string | null>(null);
  const [confirmRestoreRecoveryId, setConfirmRestoreRecoveryId] = useState<string | null>(null);

  const updateBackupCfg = (patch: Partial<BackupSettings>) => {
    onUpdateSettings({
      backupSettings: {
        ...backupCfg,
        ...patch,
      },
    });
  };

  const handleManualBackup = async () => {
    if (!project) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await onCreateBackup(project.id);
      if (res.deduplicated) {
        setMsg({
          ok: true,
          text: isKa
            ? 'ცვლილება არ დაფიქსირდა — ბოლო სარეზერვო ასლი უკვე იდენტურია (SHA-256 დედუპლიკაცია).'
            : 'No changes since last snapshot — identical backup deduplicated by SHA-256.',
        });
      } else {
        setMsg({
          ok: true,
          text: isKa ? 'სარეზერვო ასლი შეიქმნა და შემოწმდა.' : 'Verified project backup created.',
        });
      }
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleValidate = async (id: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await onValidateBackup(id);
      setMsg({
        ok: res.valid,
        text: res.valid
          ? isKa
            ? `ასლი ვალიდურია (${res.entryCount ?? 0} სტრიქონი · SHA-256 დადასტურებულია).`
            : `Backup verified intact (${res.entryCount ?? 0} strings · SHA-256 match).`
          : res.error || (isKa ? 'ასლი დაზიანებულია.' : 'Backup integrity validation failed.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRestoreBackup = async (id: string) => {
    setBusy(true);
    setConfirmRestoreBackupId(null);
    setMsg(null);
    try {
      const res = await onRestoreBackup(id);
      setMsg({
        ok: res.ok,
        text: res.ok
          ? isKa
            ? 'პროექტი წარმატებით აღდგა არჩეული სარეზერვო ასლიდან (წინასწარ შეიქმნა უსაფრთხოების ასლი).'
            : 'Project restored from backup (pre-restore safety snapshot created).'
          : res.error || (isKa ? 'აღდგენა ვერ მოხერხდა.' : 'Restore failed.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await onDeleteBackup(id);
      if (!res.deleted) {
        setMsg({
          ok: false,
          text:
            res.error ||
            (isKa ? 'ერთადერთი ვალიდური სარეზერვო ასლის წაშლა დაბლოკილია.' : 'Cannot delete the sole valid backup.'),
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRecovery = async () => {
    if (!project) return;
    setBusy(true);
    setMsg(null);
    try {
      const pt = await onSaveRecoveryNow(project.id);
      setMsg({
        ok: Boolean(pt),
        text: pt
          ? isKa ? 'აღდგენის წერტილი შენახულია.' : 'Recovery point saved cleanly.'
          : isKa ? 'აღდგენის წერტილის შენახვა ვერ მოხერხდა.' : 'Could not save recovery point.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRestoreRecovery = async (id: string) => {
    setBusy(true);
    setConfirmRestoreRecoveryId(null);
    setMsg(null);
    try {
      const res = await onRestoreRecovery(id);
      setMsg({
        ok: res.ok,
        text: res.ok
          ? isKa ? 'აღდგენის წერტილი დაბრუნებულია სამუშაო სივრცეში.' : 'Recovery point restored to active workspace.'
          : res.error || 'Recovery restore failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const projectBackups = project ? backups.filter((b) => b.projectId === project.id) : backups;
  const projectRecovery = project ? recoveryPoints.filter((r) => r.projectId === project.id) : recoveryPoints;

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[var(--qg-text)]">
            {isKa ? 'სარეზერვო ასლები და აღდგენის ცენტრი' : 'Project Backups & Recovery Center'}
          </h1>
          <p className="mt-1 text-xs text-[var(--qg-text-muted)]">
            {project
              ? `${project.name} · ${isKa ? 'ავტომატური დაცვა რისკიანი ოპერაციების წინ' : 'Automatic snapshots before risky operations & SHA-256 verification'}`
              : isKa ? 'აირჩიეთ პროექტი სარეზერვო ასლების მართვისთვის' : 'Select a project to manage backups and recovery points'}
          </p>
        </div>
        {project && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleSaveRecovery()}
              disabled={busy}
              className="qg-btn-ghost inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium"
            >
              <History className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
              <span>{isKa ? 'აღდგენის წერტილი' : 'Save Recovery Point'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleManualBackup()}
              disabled={busy}
              className="qg-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isKa ? 'სარეზერვო ასლის შექმნა' : 'Create Project Backup'}</span>
            </button>
          </div>
        )}
      </div>

      {msg && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs ${
            msg.ok
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
              : 'border-red-500/40 bg-red-500/10 text-red-200'
          }`}
        >
          {msg.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
          <span>{msg.text}</span>
        </div>
      )}

      {/* Automatic Backup Policy */}
      <section className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[var(--qg-text)]">
          <ShieldCheck className="h-4 w-4 text-[var(--qg-accent-soft)]" />
          <span>{isKa ? 'ავტომატური დაცვის პოლიტიკა' : 'Automatic Backup Policy'}</span>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3.5 py-2.5 text-xs">
            <input
              type="checkbox"
              checked={backupCfg.autoBackupEnabled}
              onChange={(e) => updateBackupCfg({ autoBackupEnabled: e.target.checked })}
              className="h-4 w-4 accent-[var(--qg-accent)]"
            />
            <span>{isKa ? 'ავტომატური პერიოდული ასლი' : 'Periodic Auto-Backups'}</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3.5 py-2.5 text-xs">
            <input
              type="checkbox"
              checked={backupCfg.backupBeforeRiskOps}
              onChange={(e) => updateBackupCfg({ backupBeforeRiskOps: e.target.checked })}
              className="h-4 w-4 accent-[var(--qg-accent)]"
            />
            <span>{isKa ? 'ასლი რისკიან ოპერაციამდე' : 'Pre-Patch / Batch Snapshot'}</span>
          </label>
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3.5 py-2 text-xs">
            <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'ინტერვალი (წთ)' : 'Interval (min)'}</div>
            <select
              value={backupCfg.autoBackupIntervalMinutes}
              onChange={(e) => updateBackupCfg({ autoBackupIntervalMinutes: Number(e.target.value) })}
              className="mt-0.5 w-full bg-transparent text-xs font-medium text-[var(--qg-text)] focus:outline-none"
            >
              <option value={5}>5 min</option>
              <option value={15}>15 min</option>
              <option value={30}>30 min</option>
              <option value={60}>60 min</option>
            </select>
          </div>
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3.5 py-2 text-xs">
            <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'შენახვის ლიმიტი' : 'Max Backups Retained'}</div>
            <select
              value={backupCfg.maxBackupsPerProject}
              onChange={(e) => updateBackupCfg({ maxBackupsPerProject: Number(e.target.value) })}
              className="mt-0.5 w-full bg-transparent text-xs font-medium text-[var(--qg-text)] focus:outline-none"
            >
              <option value={5}>5 backups</option>
              <option value={10}>10 backups</option>
              <option value={20}>20 backups</option>
              <option value={50}>50 backups</option>
            </select>
          </div>
        </div>
      </section>

      {/* Recovery Points */}
      <section className="space-y-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--qg-text)]">
            <History className="h-4 w-4 text-[var(--qg-accent-soft)]" />
            <span>{isKa ? 'ავარიული აღდგენის წერტილები (Recovery Center)' : 'Crash Recovery Center'}</span>
          </div>
          <span className="font-mono text-xs text-[var(--qg-text-muted)]">{projectRecovery.length}</span>
        </div>

        {projectRecovery.length === 0 ? (
          <p className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4 text-xs text-[var(--qg-text-muted)]">
            {isKa
              ? 'აღდგენის წერტილები იქმნება ავტომატურად ავტოშენახვის და AI პაკეტების წინ.'
              : 'Recovery points are captured automatically during editing and before batch AI translations.'}
          </p>
        ) : (
          <div className="divide-y divide-[var(--qg-border)] rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
            {projectRecovery.map((rp) => (
              <div key={rp.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-[var(--qg-text)]">{rp.projectName}</span>
                    <span className="rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--qg-accent-soft)]">
                      {rp.trigger}
                    </span>
                    {rp.workflowStage && (
                      <span className="rounded border border-[var(--qg-border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--qg-text-muted)]">
                        {rp.workflowStage.toUpperCase()}
                      </span>
                    )}
                    <span className="text-[var(--qg-text-muted)]">
                      {new Date(rp.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--qg-text-secondary)]">
                    {rp.summary} · {rp.translatedCount}/{rp.totalEntries} {isKa ? 'ნათარგმნი' : 'translated'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {confirmRestoreRecoveryId === rp.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleConfirmRestoreRecovery(rp.id)}
                        className="rounded bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-[#101119]"
                      >
                        {isKa ? 'დადასტურება' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRestoreRecoveryId(null)}
                        className="qg-btn-ghost rounded px-2.5 py-1 text-[11px]"
                      >
                        {isKa ? 'გაუქმება' : 'Cancel'}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setConfirmRestoreRecoveryId(rp.id)}
                        disabled={busy}
                        className="qg-btn-ghost inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] text-[var(--qg-accent-soft)]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>{isKa ? 'აღდგენა' : 'Restore'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteRecovery(rp.id)}
                        disabled={busy}
                        className="rounded-md p-1.5 text-[var(--qg-text-muted)] hover:bg-red-500/15 hover:text-red-300"
                        title={isKa ? 'წაშლა' : 'Discard'}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Full Verified Backups List */}
      <section className="space-y-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--qg-text)]">
            <Archive className="h-4 w-4 text-[var(--qg-accent-soft)]" />
            <span>{isKa ? 'პროექტის სრული სარეზერვო ასლები' : 'Verified Project Backups'}</span>
          </div>
          <span className="font-mono text-xs text-[var(--qg-text-muted)]">{projectBackups.length}</span>
        </div>

        {projectBackups.length === 0 ? (
          <p className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4 text-xs text-[var(--qg-text-muted)]">
            {isKa
              ? 'სარეზერვო ასლი ჯერ არ არის შექმნილი. დააჭირეთ „სარეზერვო ასლის შექმნა“-ს.'
              : 'No project backups created yet. Click Create Project Backup above.'}
          </p>
        ) : (
          <div className="divide-y divide-[var(--qg-border)] rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
            {projectBackups.map((b) => (
              <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--qg-text)]">{b.projectName}</span>
                    <span className="rounded border border-[var(--qg-border)] bg-[var(--qg-surface)] px-1.5 py-0.5 font-mono text-[10px]">
                      {b.trigger}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                        b.integrityVerified
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                          : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                      }`}
                    >
                      {b.integrityVerified ? 'SHA-256 OK' : 'Unverified'}
                    </span>
                    <span className="font-mono text-[10px] text-[var(--qg-text-muted)]">
                      {b.contentHash.slice(0, 10)}
                    </span>
                    <span className="text-[var(--qg-text-muted)]">{new Date(b.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--qg-text-muted)]">
                    {b.translatedCount}/{b.entryCount} {isKa ? 'ნათარგმნი' : 'translated'} ·{' '}
                    {(b.sizeBytes / 1024).toFixed(1)} KB
                    {b.notes ? ` · ${b.notes}` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {confirmRestoreBackupId === b.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleConfirmRestoreBackup(b.id)}
                        className="rounded bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-[#101119]"
                      >
                        {isKa ? 'აღდგენის დადასტურება' : 'Confirm Restore'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRestoreBackupId(null)}
                        className="qg-btn-ghost rounded px-2.5 py-1 text-[11px]"
                      >
                        {isKa ? 'გაუქმება' : 'Cancel'}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleValidate(b.id)}
                        disabled={busy}
                        className="qg-btn-ghost rounded-md px-2.5 py-1 text-[11px]"
                      >
                        {isKa ? 'შემოწმება' : 'Verify'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRestoreBackupId(b.id)}
                        disabled={busy}
                        className="qg-btn-ghost inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] text-[var(--qg-accent-soft)]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>{isKa ? 'აღდგენა' : 'Restore'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(b.id)}
                        disabled={busy}
                        className="rounded-md p-1.5 text-[var(--qg-text-muted)] hover:bg-red-500/15 hover:text-red-300"
                        title={isKa ? 'წაშლა' : 'Delete backup'}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
