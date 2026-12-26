import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Edit3,
  Eye,
  FileWarning,
  FolderSearch,
  GripVertical,
  Info,
  Layers,
  MapPin,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  InlineNotice,
  ModalShell,
  PageHeader,
  Panel,
  SearchInput,
  SegmentedControl,
  Select,
} from '../components/ui/Primitives';
import type {
  FontInspectionResult,
  GameFontAsset,
  GameFontWorkflowStatus,
  GameProject,
  IntegrationApplyMode,
  InterfaceLang,
  TranslationEntry,
  UserFontItem,
} from '../shared/types';
import {
  CURATED_GEORGIAN_FONTS,
  evaluateLiveProjectCharCoverage,
} from '../shared/fontAnalyzer';
import { compareFontMetrics, type FontMetricComparison } from '../shared/parsers/fontInspector';
import {
  applyBulkFontIntegration,
  applyGroupFontIntegration,
  computeFontCompatibility,
  computeFontWorkflowStatus,
  diagnoseFontRendering,
  isFontReplaceable,
} from '../shared/localizationDiagnostics';
import { classifyPakResourceCategory, isFiveUiFontPath } from '../shared/pakParity';
import {
  buildFontReferenceGraph,
  diagnoseFontInventory,
  isFontComposite,
  isFontEmbedded,
  isFontOfflineAtlas,
} from '../shared/fontDiagnostics';
import { readBrowserFontBinary, registerFontFaceFromBytes } from '../shared/browserFontStore';
import { FontDiagnosticsModal } from '../components/FontDiagnosticsModal';
import { FontPickerModal } from '../components/FontPickerModal';
import { FontComparisonModal } from '../components/FontComparisonModal';

export interface GlobalUserFontUsageEntry {
  totalAssignments: number;
  projects: Array<{ projectId: string; projectName: string; count: number }>;
}

export interface FontsViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  project: GameProject | null;
  fonts: GameFontAsset[];
  userFonts: UserFontItem[];
  globalFontUsage?: Record<string, GlobalUserFontUsageEntry>;
  entries: TranslationEntry[];
  onSaveFontAssignments: (
    assignments: Record<string, string | null>,
    noReplacementNeededOverrides?: Record<string, boolean>,
  ) => Promise<void> | void;
  onScanGameFonts?: (projectId: string) => Promise<void> | void;
  onImportUserFonts: (
    files?: File[],
  ) => Promise<{ importedCount: number; skippedDuplicates: string[]; rejected: Array<{ fileName: string; reason: string }> }>;
  onRenameUserFont: (fontId: string, newName: string) => Promise<void> | void;
  onUpdateUserFontLicense?: (fontId: string, license: string, redistributable: boolean) => Promise<void> | void;
  onDeleteUserFont: (fontId: string) => Promise<void> | void;
}

const DEFAULT_SPECIMEN = 'ქართული ტექსტი • Georgian Test • 0123456789 • „ტესტი“';
const DEFAULT_ENGLISH_SPECIMEN = 'The quick brown fox jumps over the lazy dog';
const PARAGRAPH_SPECIMEN =
  'თამაშის მენიუ და დიალოგები ქართულ ენაზე: „ახალი თავგადასავალი იწყება აქ — დააჭირეთ Enter გასაგრძელებლად (100% / 2,450 XP).“ ᲐᲑᲒᲓᲔᲕᲖᲗᲘᲙᲚᲛᲜᲝᲞᲟᲠᲡᲢᲣᲤᲥᲦᲧᲨᲩᲪᲫᲬᲭᲮᲯᲰ';

type GameFilter =
  | 'all'
  | 'game'
  | '5_ui'
  | 'engine'
  | 'engine_faces'
  | 'needs_georgian'
  | 'assigned'
  | 'composite'
  | 'embedded'
  | 'offline'
  | 'unsupported'
  | 'validated';
type UserFilter = 'all' | 'full_georgian' | 'partial';

function workflowLabel(status: GameFontWorkflowStatus, isKa: boolean): string {
  switch (status) {
    case 'ready_for_build':
      return isKa ? 'მზადაა ბილდისთვის' : 'Ready for Build';
    case 'replacement_assigned':
      return isKa ? 'ჩანაცვლება მინიჭებულია' : 'Replacement Assigned';
    case 'georgian_supported':
      return isKa ? 'აქვს ქართული' : 'Georgian Supported';
    case 'needs_georgian':
      return isKa ? 'საჭიროებს ქართულს' : 'Needs Georgian';
    case 'rebuild_required':
      return isKa ? 'საჭიროა ხელახალი აგება' : 'Rebuild Required';
    case 'composite_font':
      return isKa ? 'Composite ფონტი' : 'Composite Font';
    case 'offline_atlas':
      return isKa ? 'Offline ატლასი' : 'Offline Atlas';
    case 'stale':
      return isKa ? 'მოძველებული' : 'Stale';
    case 'failed':
      return isKa ? 'შეცდომა ბილდში' : 'Build Failed';
    case 'unsupported_structure':
      return isKa ? 'ავტო-ჩანაცვლება შეუძლებელია' : 'Unsupported Structure';
    case 'manual_inspection':
      return isKa ? 'ხელით შემოწმება' : 'Manual Inspection';
    case 'no_replacement_needed':
      return isKa ? 'ჩანაცვლება არ სჭირდება' : 'No Replacement Needed';
  }
}

function workflowTextClass(status: GameFontWorkflowStatus): string {
  switch (status) {
    case 'ready_for_build':
    case 'georgian_supported':
      return 'text-emerald-400';
    case 'replacement_assigned':
    case 'composite_font':
      return 'text-[var(--qg-accent-soft)]';
    case 'needs_georgian':
    case 'manual_inspection':
    case 'rebuild_required':
      return 'text-amber-400';
    case 'unsupported_structure':
    case 'offline_atlas':
    case 'failed':
      return 'text-red-400';
    case 'no_replacement_needed':
    case 'stale':
      return 'text-[var(--qg-text-muted)]';
  }
}

function hasGlyphForChar(inspection: FontInspectionResult | undefined, ch: string): boolean | null {
  if (!inspection || !inspection.valid) return null;
  if (!ch.trim()) return true;
  if (inspection.projectMissingChars?.includes(ch)) return false;
  if (inspection.missingPunctuation?.includes(ch)) return false;
  if (inspection.missingDigits?.includes(ch)) return false;
  if (inspection.missingLatin?.includes(ch)) return false;
  for (const r of inspection.ranges ?? []) {
    if (r.missingChars?.includes(ch)) return false;
  }
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 0x10a0 && code <= 0x10ff) {
    const basic = inspection.ranges?.find((r) => r.id === 'basic');
    if (basic) return !basic.missingChars.includes(ch);
  }
  if (code >= 0x1c90 && code <= 0x1cbf) {
    const ext = inspection.ranges?.find((r) => r.id === 'extended');
    if (ext) return !ext.missingChars.includes(ch);
  }
  return true;
}

export function FontsView({
  lang,
  isDesktop,
  project,
  fonts,
  userFonts,
  globalFontUsage,
  entries,
  onSaveFontAssignments,
  onScanGameFonts,
  onImportUserFonts,
  onRenameUserFont,
  onUpdateUserFontLicense,
  onDeleteUserFont,
}: FontsViewProps) {
  const isKa = lang === 'ka';
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const gameSearchRef = useRef<HTMLInputElement | null>(null);

  // Selection & Filters
  const [selectedGameFontId, setSelectedGameFontId] = useState<string>(fonts[0]?.id ?? '');
  const [selectedUserFontId, setSelectedUserFontId] = useState<string>(userFonts[0]?.id ?? '');
  const [gameSearch, setGameSearch] = useState('');
  const [gameFilter, setGameFilter] = useState<GameFilter>('all');
  const [userSearch, setUserSearch] = useState('');
  const [userFilter, setUserFilter] = useState<UserFilter>('all');

  // Staged overrides (gameFontId -> replacementFontId | null) and noReplacementNeeded toggles
  const [stagedOverrides, setStagedOverrides] = useState<Record<string, string | null>>({});
  const [stagedNoRepOverrides, setStagedNoRepOverrides] = useState<Record<string, boolean>>({});
  const [integrationMode, setIntegrationMode] = useState<IntegrationApplyMode>('needs_georgian');
  const [confirmForceModal, setConfirmForceModal] = useState(false);
  const [confirmClearAllModal, setConfirmClearAllModal] = useState(false);
  const [pickerTargetFont, setPickerTargetFont] = useState<GameFontAsset | null>(null);
  const [comparisonModalFontId, setComparisonModalFontId] = useState<string | null>(null);
  const [diagnosticsModalOpen, setDiagnosticsModalOpen] = useState(false);
  const [diagnosticsInitialTab, setDiagnosticsInitialTab] = useState<'issues' | 'screens' | 'subtitle'>('issues');

  // Live Preview Controls
  const [specimenText, setSpecimenText] = useState(DEFAULT_SPECIMEN);
  const [paragraphMode, setParagraphMode] = useState(false);
  const [previewSize, setPreviewSize] = useState<14 | 18 | 24 | 36>(24);
  const [previewBold, setPreviewBold] = useState(false);
  const [previewItalic, setPreviewItalic] = useState(false);
  const loadedFaceEntriesRef = useRef<Record<string, { cacheKey: string; css: string }>>({});
  const failedPreviewKeysRef = useRef<Record<string, string>>({});
  const [loadedFaceEntries, setLoadedFaceEntries] = useState<Record<string, { cacheKey: string; css: string }>>({});
  const [expandedLicenseId, setExpandedLicenseId] = useState<string | null>(null);

  // Operations & Messages
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dragOverRight, setDragOverRight] = useState(false);
  const [dropTargetGameId, setDropTargetGameId] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteUserFont, setConfirmDeleteUserFont] = useState<{
    font: UserFontItem;
    count: number;
    projects: Array<{ projectId: string; projectName: string; count: number }>;
  } | null>(null);
  const [editingLicenseId, setEditingLicenseId] = useState<string | null>(null);
  const [licenseDraft, setLicenseDraft] = useState('');
  const [redistDraft, setRedistDraft] = useState(true);

  // Keep selected IDs valid when lists update
  useEffect(() => {
    if (fonts.length > 0 && !fonts.some((f) => f.id === selectedGameFontId)) {
      setSelectedGameFontId(fonts[0].id);
    }
  }, [fonts, selectedGameFontId]);

  useEffect(() => {
    if (userFonts.length > 0 && !userFonts.some((u) => u.id === selectedUserFontId)) {
      setSelectedUserFontId(userFonts[0].id);
    }
  }, [userFonts, selectedUserFontId]);

  // Reset staged overrides cleanly when switching projects
  useEffect(() => {
    setStagedOverrides({});
    setStagedNoRepOverrides({});
    setBannerMsg(null);
  }, [project?.id]);

  // Effective list combining committed fonts + staged overrides
  const effectiveFonts = useMemo<GameFontAsset[]>(() => {
    return fonts.map((f) => {
      const hasRepOverride = Object.prototype.hasOwnProperty.call(stagedOverrides, f.id);
      const hasNoRepOverride = Object.prototype.hasOwnProperty.call(stagedNoRepOverrides, f.id);
      if (hasRepOverride || hasNoRepOverride) {
        const repId = hasRepOverride ? (stagedOverrides[f.id] ?? undefined) : f.replacementFontId;
        const noRep = hasNoRepOverride ? stagedNoRepOverrides[f.id] : repId ? false : f.noReplacementNeeded;
        const nextBase: GameFontAsset = {
          ...f,
          replacementFontId: repId,
          noReplacementNeeded: noRep,
          rebuildValidated: repId === f.replacementFontId ? f.rebuildValidated : false,
        };
        const wf = computeFontWorkflowStatus(nextBase, repId, { isSaved: false, rebuildValidated: false });
        return {
          ...nextBase,
          status: repId
            ? 'assigned'
            : f.hasGeorgianGlyphs || noRep
              ? 'validated'
              : computeFontCompatibility(f) === 'unsupported'
                ? 'unsupported'
                : 'needs_replacement',
          workflowStatus: wf,
        };
      }
      const wf = computeFontWorkflowStatus(f, f.replacementFontId, {
        isSaved: Boolean(f.replacementFontId),
        rebuildValidated: f.rebuildValidated,
      });
      return { ...f, workflowStatus: wf };
    });
  }, [fonts, stagedOverrides, stagedNoRepOverrides]);

  const pendingChangesCount = useMemo(() => {
    let count = 0;
    for (const f of fonts) {
      let changed = false;
      if (Object.prototype.hasOwnProperty.call(stagedOverrides, f.id)) {
        if ((stagedOverrides[f.id] ?? null) !== (f.replacementFontId ?? null)) changed = true;
      }
      if (Object.prototype.hasOwnProperty.call(stagedNoRepOverrides, f.id)) {
        if (Boolean(stagedNoRepOverrides[f.id]) !== Boolean(f.noReplacementNeeded)) changed = true;
      }
      if (changed) count++;
    }
    return count;
  }, [fonts, stagedOverrides, stagedNoRepOverrides]);

  const loadedFamilyMap = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [id, entry] of Object.entries(loadedFaceEntries)) {
      out[id] = entry.css;
    }
    // Allow CompositeFont rows without their own SFNT binary to preview via their primary sub-face
    if (fonts.length > 0) {
      const byBaseName = new Map<string, GameFontAsset[]>();
      for (const f of fonts) {
        const key = (f.assetName || f.name.replace(/\.[^.]+$/, '')).toLowerCase();
        const arr = byBaseName.get(key) ?? [];
        arr.push(f);
        byBaseName.set(key, arr);
      }
      for (const gf of fonts) {
        if (out[gf.id]) continue;
        if (!isFontComposite(gf) || !gf.compositeSubFaces?.length) continue;
        for (const sub of gf.compositeSubFaces) {
          const clean = (sub.name.includes(':') ? sub.name.slice(sub.name.indexOf(':') + 1) : sub.name).trim();
          const base = clean.split('/').pop()?.replace(/\.[^.]+$/, '').toLowerCase() ?? '';
          const match = byBaseName.get(base)?.find((c) => Boolean(out[c.id]));
          if (match && out[match.id]) {
            out[gf.id] = out[match.id];
            break;
          }
        }
      }
    }
    return out;
  }, [loadedFaceEntries, fonts]);

  // Register Chromium FontFace for extracted game font previews + imported user fonts, keyed by binary hash
  useEffect(() => {
    let cancelled = false;
    loadedFaceEntriesRef.current = loadedFaceEntries;

    const loadMissingFaces = async () => {
      const readPreviewBytesApi = isDesktop ? window.qartuAPI?.fontsReadPreviewBytes : undefined;
      type PreviewJob = {
        id: string;
        cacheKey: string;
        fam: string;
        descriptors: FontFaceDescriptors;
        readBytes: () => Promise<Uint8Array | null>;
      };
      const jobs: PreviewJob[] = [];

      for (const uf of userFonts) {
        const hashSlice = (uf.sha256 || `${uf.sizeBytes}`).slice(0, 12);
        const cacheKey = `${uf.id}::${hashSlice}`;
        if (loadedFaceEntriesRef.current[uf.id]?.cacheKey === cacheKey) continue;
        if (failedPreviewKeysRef.current[uf.id] === cacheKey) continue;
        if (isDesktop && (!uf.storedPath || !readPreviewBytesApi)) continue;

        jobs.push({
          id: uf.id,
          cacheKey,
          fam: `QartuUserFont_${uf.id}_${hashSlice}`,
          descriptors: {
            weight: String(uf.inspection?.metrics?.weightClass ?? 400),
            style: uf.inspection?.metrics?.isItalic ? 'italic' : 'normal',
          },
          readBytes: async () =>
            readPreviewBytesApi && uf.storedPath
              ? readPreviewBytesApi({ storedPath: uf.storedPath, projectId: uf.projectId })
              : readBrowserFontBinary(uf.id),
        });
      }

      if (readPreviewBytesApi) {
        for (const gf of fonts) {
          if (!gf.extractedPreviewPath) continue;
          const previewPath = gf.extractedPreviewPath;
          const hashSlice = (gf.sourceHash || `${gf.sizeBytes}`).slice(0, 12);
          const cacheKey = `${gf.id}::${hashSlice}::${previewPath}`;
          if (loadedFaceEntriesRef.current[gf.id]?.cacheKey === cacheKey) continue;
          if (failedPreviewKeysRef.current[gf.id] === cacheKey) continue;

          jobs.push({
            id: gf.id,
            cacheKey,
            fam: `QartuGameFont_${gf.id}_${hashSlice}`,
            descriptors: {
              weight: String(gf.fontWeight ?? gf.inspection?.metrics?.weightClass ?? 400),
              style: gf.fontStyle ?? (gf.isItalic ? 'italic' : 'normal'),
            },
            readBytes: async () =>
              readPreviewBytesApi({
                storedPath: previewPath,
                projectId: gf.projectId,
              }),
          });
        }
      }

      if (jobs.length === 0) return;

      const updates: Record<string, { cacheKey: string; css: string }> = {};
      const CONCURRENCY = 6;
      for (let i = 0; i < jobs.length; i += CONCURRENCY) {
        if (cancelled) return;
        const slice = jobs.slice(i, i + CONCURRENCY);
        await Promise.all(
          slice.map(async (job) => {
            try {
              const bytes = await job.readBytes();
              if (cancelled || !bytes || bytes.byteLength === 0) {
                if (!cancelled) failedPreviewKeysRef.current[job.id] = job.cacheKey;
                return;
              }
              const ok = await registerFontFaceFromBytes(job.fam, bytes, job.descriptors);
              if (ok && !cancelled) {
                delete failedPreviewKeysRef.current[job.id];
                updates[job.id] = { cacheKey: job.cacheKey, css: `"${job.fam}", sans-serif` };
              } else if (!cancelled) {
                failedPreviewKeysRef.current[job.id] = job.cacheKey;
              }
            } catch {
              if (!cancelled) failedPreviewKeysRef.current[job.id] = job.cacheKey;
            }
          }),
        );
      }

      if (!cancelled && Object.keys(updates).length > 0) {
        setLoadedFaceEntries((prev) => {
          const next = { ...prev, ...updates };
          loadedFaceEntriesRef.current = next;
          return next;
        });
      }
    };

    void loadMissingFaces();
    return () => {
      cancelled = true;
    };
  }, [userFonts, fonts, isDesktop]);

  const selectedGameFont = useMemo(
    () => effectiveFonts.find((f) => f.id === selectedGameFontId) ?? effectiveFonts[0] ?? null,
    [effectiveFonts, selectedGameFontId],
  );

  const selectedUserFont = useMemo(
    () => userFonts.find((u) => u.id === selectedUserFontId) ?? userFonts[0] ?? null,
    [userFonts, selectedUserFontId],
  );

  const activeReplacementForSelected = useMemo(() => {
    const repId = selectedGameFont?.replacementFontId || selectedUserFont?.id;
    if (!repId) return null;
    const uf = userFonts.find((u) => u.id === repId);
    if (uf) {
      return {
        id: uf.id,
        name: uf.name,
        isUserFont: true,
        familyCss: loadedFamilyMap[uf.id] ?? `"QartuUserFont_${uf.id}", "Noto Sans Georgian", sans-serif`,
        inspection: uf.inspection,
        license: uf.license,
        redistributable: uf.redistributable,
      };
    }
    const curated = CURATED_GEORGIAN_FONTS.find((c) => c.id === repId);
    if (curated) {
      return {
        id: curated.id,
        name: curated.name,
        isUserFont: false,
        familyCss: curated.familyCss,
        inspection: curated.inspection,
        license: curated.license,
        redistributable: curated.redistributable,
      };
    }
    return null;
  }, [selectedGameFont, selectedUserFont, userFonts, loadedFamilyMap]);

  const metricDelta: FontMetricComparison | null = useMemo(() => {
    return compareFontMetrics(selectedGameFont?.inspection, activeReplacementForSelected?.inspection);
  }, [selectedGameFont, activeReplacementForSelected]);

  const referenceGraph = useMemo(
    () => buildFontReferenceGraph(effectiveFonts, userFonts),
    [effectiveFonts, userFonts],
  );

  const diagnosticsReport = useMemo(
    () => diagnoseFontInventory({ fonts: effectiveFonts, userFonts, entries }),
    [effectiveFonts, userFonts, entries],
  );

  const filteredGameFonts = useMemo(() => {
    const q = gameSearch.trim().toLowerCase();
    return effectiveFonts.filter((f) => {
      if (q) {
        const hay = `${f.assetName ?? f.name} ${f.internalPath} ${f.unrealClass ?? ''} ${f.familyName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const wf = computeFontWorkflowStatus(f, f.replacementFontId);
      if (gameFilter === 'game') return (f.assetCategory ?? 'game') === 'game';
      if (gameFilter === '5_ui') return isFiveUiFontPath(f.internalPath);
      if (gameFilter === 'engine') return f.assetCategory === 'engine';
      if (gameFilter === 'engine_faces') return classifyPakResourceCategory(f.internalPath) === 'engine_fontface';
      if (gameFilter === 'needs_georgian') {
        return !f.hasGeorgianGlyphs && !f.replacementFontId && !f.noReplacementNeeded && computeFontCompatibility(f) !== 'unsupported';
      }
      if (gameFilter === 'assigned') return Boolean(f.replacementFontId);
      if (gameFilter === 'composite') return isFontComposite(f);
      if (gameFilter === 'embedded') return isFontEmbedded(f);
      if (gameFilter === 'offline') return isFontOfflineAtlas(f);
      if (gameFilter === 'unsupported') return wf === 'unsupported_structure' || wf === 'manual_inspection' || wf === 'offline_atlas';
      if (gameFilter === 'validated') return Boolean(f.rebuildValidated || f.lastBuildStatus === 'validated' || wf === 'georgian_supported');
      return true;
    });
  }, [effectiveFonts, gameSearch, gameFilter]);

  const filteredUserFonts = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return userFonts.filter((u) => {
      if (q) {
        const hay = `${u.name} ${u.fileName} ${u.license}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (userFilter === 'full_georgian') return Boolean(u.inspection?.mkhedruliComplete);
      if (userFilter === 'partial') return !u.inspection?.mkhedruliComplete;
      return true;
    });
  }, [userFonts, userSearch, userFilter]);

  const stats = useMemo(() => {
    const bd = diagnosticsReport.breakdown;
    return {
      total: bd.total,
      gameOwned: bd.gameFonts,
      needsGeo: bd.needsGeorgian,
      assigned: bd.assigned,
      unsupported: bd.offlineAtlas + bd.manualInspection,
    };
  }, [diagnosticsReport.breakdown]);

  const unassignedNeedingGeorgianCount = useMemo(
    () =>
      effectiveFonts.filter(
        (f) => !f.isStale && !f.noReplacementNeeded && !f.replacementFontId && !f.hasGeorgianGlyphs && isFontReplaceable(f),
      ).length,
    [effectiveFonts],
  );

  const stageSingleAssignment = useCallback(
    (gameFontId: string, replacementId: string | null, autoAdvance = false) => {
      const target = fonts.find((f) => f.id === gameFontId);
      if (!target) return;
      if (replacementId !== null && !isFontReplaceable(target)) {
        setBannerMsg({
          kind: 'warn',
          text: isKa
            ? `${target.name} არის Offline/დაუჭერელი სტრუქტურა და ავტომატურად ვერ ჩანაცვლდება.`
            : `${target.name} is an unsupported or Offline pre-rendered atlas structure and cannot be automatically replaced.`,
        });
        return;
      }
      setStagedOverrides((prev) => {
        const next = { ...prev };
        const orig = target.replacementFontId ?? null;
        if (replacementId === orig) {
          delete next[gameFontId];
        } else {
          next[gameFontId] = replacementId;
        }
        return next;
      });
      if (replacementId !== null) {
        setStagedNoRepOverrides((prev) => {
          const next = { ...prev };
          if (!target.noReplacementNeeded) {
            delete next[gameFontId];
          } else {
            next[gameFontId] = false;
          }
          return next;
        });
        if (autoAdvance) {
          const curIdx = effectiveFonts.findIndex((f) => f.id === gameFontId);
          const nextFont =
            effectiveFonts.slice(curIdx + 1).find((f) => !f.hasGeorgianGlyphs && !f.replacementFontId && !f.noReplacementNeeded && isFontReplaceable(f)) ??
            effectiveFonts.find((f) => f.id !== gameFontId && !f.hasGeorgianGlyphs && !f.replacementFontId && !f.noReplacementNeeded && isFontReplaceable(f));
          if (nextFont) setSelectedGameFontId(nextFont.id);
        }
      }
    },
    [fonts, effectiveFonts, isKa],
  );

  const toggleNoReplacementNeeded = useCallback(
    (gameFontId: string) => {
      const orig = fonts.find((f) => f.id === gameFontId);
      const eff = effectiveFonts.find((f) => f.id === gameFontId);
      if (!orig || !eff) return;
      const nextFlag = !eff.noReplacementNeeded;
      setStagedNoRepOverrides((prev) => {
        const next = { ...prev };
        if (nextFlag === Boolean(orig.noReplacementNeeded)) delete next[gameFontId];
        else next[gameFontId] = nextFlag;
        return next;
      });
      if (nextFlag && eff.replacementFontId) {
        setStagedOverrides((prev) => {
          const next = { ...prev };
          if (orig.replacementFontId === undefined) delete next[gameFontId];
          else next[gameFontId] = null;
          return next;
        });
      }
    },
    [fonts, effectiveFonts],
  );

  const runIntegration = (mode: IntegrationApplyMode) => {
    const targetUser = selectedUserFont;
    if (!targetUser) {
      setBannerMsg({
        kind: 'warn',
        text: isKa
          ? 'ჯერ ატვირთეთ და მონიშნეთ ქართული .ttf/.otf ფონტი მარჯვენა პანელში („My Fonts“).'
          : 'First import and select a Georgian .ttf/.otf font in the Right Panel (My Fonts).',
      });
      return;
    }

    if (mode === 'force_all_compatible' && !confirmForceModal) {
      setConfirmForceModal(true);
      return;
    }
    setConfirmForceModal(false);

    const res = applyBulkFontIntegration(
      effectiveFonts,
      targetUser.id,
      mode,
      selectedGameFont?.id,
      userFonts,
    );

    const preservedCustomCount = res.skippedReasons.filter((s) => s.reason === 'already_assigned').length;
    const skippedNoRepCount = res.skippedReasons.filter((s) => s.reason === 'no_replacement_needed').length;

    if (res.appliedCount === 0) {
      const reasonParts: string[] = [];
      if (preservedCustomCount > 0) reasonParts.push(isKa ? `${preservedCustomCount} უკვე მინიჭებული` : `${preservedCustomCount} custom assignment(s) preserved`);
      if (skippedNoRepCount > 0) reasonParts.push(isKa ? `${skippedNoRepCount} „არ სჭირდება“` : `${skippedNoRepCount} marked No Replacement Needed`);
      if (res.skippedUnsupported.length > 0) reasonParts.push(isKa ? `${res.skippedUnsupported.length} Offline/დაუჭერელი` : `${res.skippedUnsupported.length} unsupported/offline`);
      setBannerMsg({
        kind: 'warn',
        text:
          reasonParts.length > 0
            ? isKa
              ? `ჩანაცვლება არ დამატებულა (${reasonParts.join(', ')}).`
              : `No new fonts assigned (${reasonParts.join(', ')}).`
            : isKa
              ? 'არჩეული რეჟიმისთვის შესაფერისი ფონტი არ მოიძებნა.'
              : 'No matching replaceable game fonts found for this integration mode.',
      });
      return;
    }

    setStagedOverrides((prev) => {
      const next = { ...prev };
      for (const updatedFont of res.updated) {
        const origFont = fonts.find((f) => f.id === updatedFont.id);
        const origVal = origFont?.replacementFontId ?? null;
        const nextVal = updatedFont.replacementFontId ?? null;
        if (nextVal === origVal) {
          delete next[updatedFont.id];
        } else {
          next[updatedFont.id] = nextVal;
        }
      }
      return next;
    });

    const notes: string[] = [];
    if (res.distinctReplacementIdsUsed > 1) {
      notes.push(
        isKa
          ? `${res.distinctReplacementIdsUsed} წონის/სტილის ვარიანტი ავტომატურად შეესაბამა`
          : `${res.distinctReplacementIdsUsed} weight/style variants auto-matched`,
      );
    } else if (res.singleBinaryCollapseWarning) {
      notes.push(
        isKa
          ? 'ყველა წონა ერთ ფაილზე დაჯდა (დაამატეთ Bold/Italic ვარიანტები My Fonts-ში)'
          : 'all weights share one binary (import Bold/Italic variants to My Fonts for distinct styles)',
      );
    }
    if (preservedCustomCount > 0) notes.push(isKa ? `${preservedCustomCount} არსებული შენარჩუნდა` : `${preservedCustomCount} custom preserved`);
    if (skippedNoRepCount > 0) notes.push(isKa ? `${skippedNoRepCount} „არ სჭირდება“ გამოტოვებულია` : `${skippedNoRepCount} skipped (no replacement needed)`);
    if (res.skippedUnsupported.length > 0) notes.push(isKa ? `${res.skippedUnsupported.length} დაუჭერელი გამოტოვებულია` : `${res.skippedUnsupported.length} unsupported skipped`);

    setBannerMsg({
      kind: res.singleBinaryCollapseWarning ? 'warn' : 'ok',
      text: isKa
        ? `${targetUser.name} მომზადდა ${res.appliedCount} ფონტისთვის${notes.length > 0 ? ` (${notes.join(' · ')})` : ''}. დააჭირეთ „ცვლილებების შენახვა“ (Ctrl+S).`
        : `Staged ${targetUser.name} across ${res.appliedCount} game font(s)${notes.length > 0 ? ` (${notes.join(' · ')})` : ''}. Click Save Changes (Ctrl+S) to persist.`,
    });
  };

  const handleGroupIntegrate = (group: '5_ui' | 'engine_faces') => {
    const targetUser = selectedUserFont;
    if (!targetUser) {
      setBannerMsg({
        kind: 'warn',
        text: isKa
          ? 'ჯერ მარჯვენა პანელიდან აირჩიეთ ქართული .ttf/.otf ფონტი (My Fonts).'
          : 'First select a Georgian .ttf/.otf font in My Fonts.',
      });
      return;
    }
    const res = applyGroupFontIntegration(
      effectiveFonts,
      group === '5_ui'
        ? (f) => isFiveUiFontPath(f.internalPath)
        : (f) => classifyPakResourceCategory(f.internalPath) === 'engine_fontface',
      targetUser.id,
      userFonts,
      { overrideExisting: false },
    );
    const label = group === '5_ui' ? '5_UI' : 'EngineFonts/Faces';
    if (res.appliedCount === 0) {
      setBannerMsg({
        kind: 'warn',
        text: isKa
          ? `${label} ჯგუფში დასამატებელი ჩაუნაცვლებელი ფონტი არ დარჩა (${res.preservedCustomCount} არსებული შენარჩუნდა).`
          : `No unassigned fonts left in ${label} (${res.preservedCustomCount} custom preserved).`,
      });
      return;
    }
    setStagedOverrides((prev) => {
      const next = { ...prev };
      for (const updatedFont of res.updated) {
        const origFont = fonts.find((f) => f.id === updatedFont.id);
        const origVal = origFont?.replacementFontId ?? null;
        const nextVal = updatedFont.replacementFontId ?? null;
        if (nextVal === origVal) delete next[updatedFont.id];
        else next[updatedFont.id] = nextVal;
      }
      return next;
    });
    setBannerMsg({
      kind: res.singleBinaryCollapseWarning ? 'warn' : 'ok',
      text: isKa
        ? `${label}: ${targetUser.name} მომზადდა ${res.appliedCount} ფონტისთვის (${res.preservedCustomCount} არსებული შენარჩუნდა · ${res.distinctReplacementIdsUsed} სტილი). დააჭირეთ „ცვლილებების შენახვა“.`
        : `${label}: Staged ${targetUser.name} across ${res.appliedCount} font(s) (${res.preservedCustomCount} custom preserved · ${res.distinctReplacementIdsUsed} variant(s)). Click Save Changes.`,
    });
  };

  const handleConfirmClearAllAssignments = () => {
    setConfirmClearAllModal(false);
    setStagedOverrides((prev) => {
      const next = { ...prev };
      for (const f of fonts) {
        if (f.replacementFontId) next[f.id] = null;
        else delete next[f.id];
      }
      return next;
    });
    setBannerMsg({
      kind: 'warn',
      text: isKa
        ? 'ყველა მინიჭება მოინიშნა გასასუფთავებლად (ფონტების სია და My Fonts არ იშლება). დააჭირეთ „ცვლილებების შენახვა“.'
        : 'All assignments staged to clear (inventory and My Fonts are preserved). Click Save Changes to persist.',
    });
  };

  const handleSaveChanges = useCallback(async () => {
    if (pendingChangesCount === 0) return;
    setSaving(true);
    try {
      await onSaveFontAssignments(stagedOverrides, stagedNoRepOverrides);
      setStagedOverrides({});
      setStagedNoRepOverrides({});
      setBannerMsg({
        kind: 'ok',
        text: isKa
          ? 'ფონტების ჩანაცვლებები შენახულია და ჩაერთვება შემდეგ Test Build / .pak ბილდში.'
          : 'Font assignments saved persistently and will be rebuilt into the next Test Build / .pak package.',
      });
    } catch (err) {
      setBannerMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to save font assignments.',
      });
    } finally {
      setSaving(false);
    }
  }, [pendingChangesCount, onSaveFontAssignments, stagedOverrides, stagedNoRepOverrides, isKa]);

  const handleDiscardChanges = () => {
    setStagedOverrides({});
    setStagedNoRepOverrides({});
    setBannerMsg({
      kind: 'warn',
      text: isKa ? 'შეუნახავი ცვლილებები გაუქმდა.' : 'Discarded pending font override changes.',
    });
  };

  // Keyboard shortcuts: Ctrl+S (Save) & Ctrl+F (focus game font search)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (pendingChangesCount > 0) {
          e.preventDefault();
          void handleSaveChanges();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        gameSearchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingChangesCount, handleSaveChanges]);

  const handleScan = async () => {
    if (!project || !onScanGameFonts) return;
    setScanning(true);
    setBannerMsg(null);
    try {
      await onScanGameFonts(project.id);
      setBannerMsg({
        kind: 'ok',
        text: isKa ? 'თამაშის ფონტების სკანირება დასრულდა.' : 'Game font scan finished.',
      });
    } catch (err) {
      setBannerMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Font scan failed.',
      });
    } finally {
      setScanning(false);
    }
  };

  const processUserFontUpload = async (files?: File[]) => {
    setImporting(true);
    setBannerMsg(null);
    try {
      const res = await onImportUserFonts(files);
      const parts: string[] = [];
      if (res.importedCount > 0) {
        parts.push(isKa ? `დაემატა ${res.importedCount} ფონტი` : `Imported ${res.importedCount} font(s)`);
      }
      if (res.skippedDuplicates.length > 0) {
        parts.push(
          isKa
            ? `დუბლიკატი გამოტოვებულია: ${res.skippedDuplicates.join(', ')}`
            : `Skipped duplicate(s): ${res.skippedDuplicates.join(', ')}`,
        );
      }
      if (res.rejected.length > 0) {
        const rejMsg = res.rejected.map((r) => `${r.fileName}: ${r.reason}`).join(' | ');
        parts.push(isKa ? `უარყოფილია: ${rejMsg}` : `Rejected: ${rejMsg}`);
      }
      if (parts.length > 0) {
        setBannerMsg({
          kind: res.rejected.length > 0 && res.importedCount === 0 ? 'err' : res.rejected.length > 0 ? 'warn' : 'ok',
          text: parts.join(' · '),
        });
      }
    } catch (err) {
      setBannerMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Font import failed.',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleRequestDeleteUserFont = (uf: UserFontItem) => {
    const localCount = effectiveFonts.filter((f) => f.replacementFontId === uf.id).length;
    const globalEntry = globalFontUsage?.[uf.id];
    const totalCount = Math.max(localCount, globalEntry?.totalAssignments ?? 0);
    const projects =
      globalEntry && globalEntry.projects.length > 0
        ? globalEntry.projects
        : localCount > 0 && project
          ? [{ projectId: project.id, projectName: project.name || project.id, count: localCount }]
          : [];
    setConfirmDeleteUserFont({ font: uf, count: totalCount, projects });
  };

  const confirmDelete = async () => {
    if (!confirmDeleteUserFont) return;
    const targetId = confirmDeleteUserFont.font.id;
    setConfirmDeleteUserFont(null);
    // Also clear staged references to this user font
    setStagedOverrides((prev) => {
      const next = { ...prev };
      for (const [k, v] of Object.entries(next)) {
        if (v === targetId) delete next[k];
      }
      return next;
    });
    await onDeleteUserFont(targetId);
    setBannerMsg({
      kind: 'ok',
      text: isKa ? 'ფონტი წაიშალა ბიბლიოთეკიდან.' : 'Font removed from My Fonts library.',
    });
  };

  const displaySpecimen = paragraphMode ? PARAGRAPH_SPECIMEN : specimenText;

  const projectSampleCharsNotice = useMemo(() => {
    const activeEntriesCount = entries.filter((e) => e.translatedText.trim().length > 0).length;
    return activeEntriesCount;
  }, [entries]);

  const liveProjectCharReport = useMemo(
    () => evaluateLiveProjectCharCoverage(entries, activeReplacementForSelected?.inspection),
    [entries, activeReplacementForSelected?.inspection],
  );

  const fontPipelineReport = useMemo(
    () =>
      diagnoseFontRendering({
        fonts: effectiveFonts,
        userFonts,
        dryRun: true,
      }),
    [effectiveFonts, userFonts],
  );

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col space-y-5 p-6 pb-24 lg:p-8 lg:pb-24">
      {/* Header */}
      <PageHeader
        title={isKa ? 'ფონტების სტუდია და Unreal ჩანაცვლება' : 'Font Management & Unreal Replacement Studio'}
        subtitle={
          <div className="flex flex-wrap items-center gap-2 tabular-nums">
            <span>{project?.name ?? (isKa ? 'პროექტი არ არის არჩეული' : 'No Project Selected')}</span>
            <span aria-hidden="true">·</span>
            <span>{stats.total} {isKa ? 'თამაშის ფონტი' : 'game fonts'}</span>
            <span aria-hidden="true">·</span>
            <span>{stats.needsGeo} {isKa ? 'საჭიროებს ქართულს' : 'need Georgian'}</span>
            <span aria-hidden="true">·</span>
            <span>{stats.assigned} {isKa ? 'ჩანაცვლებული' : 'assigned'}</span>
            <span aria-hidden="true">·</span>
            <span>{userFonts.length} {isKa ? 'ჩემი ფონტი' : 'My Fonts'}</span>
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={<MapPin className="h-3.5 w-3.5" />}
              onClick={() => {
                setDiagnosticsInitialTab('screens');
                setDiagnosticsModalOpen(true);
              }}
            >
              {isKa ? 'ეკრანების რუკა' : 'Screen Map'}
            </Button>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={<ShieldAlert className="h-3.5 w-3.5" />}
              onClick={() => {
                setDiagnosticsInitialTab('issues');
                setDiagnosticsModalOpen(true);
              }}
            >
              {isKa ? `დიაგნოსტიკა (${diagnosticsReport.errorCount + diagnosticsReport.warningCount})` : `Diagnostics (${diagnosticsReport.errorCount + diagnosticsReport.warningCount})`}
            </Button>

            <Select
              value={integrationMode}
              onChange={(e) => setIntegrationMode(e.target.value as IntegrationApplyMode)}
              aria-label={isKa ? 'ინტეგრაციის რეჟიმი' : 'Integration mode'}
            >
              <option value="selected">
                {isKa ? 'მხოლოდ არჩეულ თამაშის ფონტზე' : 'Selected Game Font Only'}
              </option>
              <option value="needs_georgian">
                {isKa ? `ყველა ${unassignedNeedingGeorgianCount} ფონტზე, რომელსაც აკლია ქართული` : `All ${unassignedNeedingGeorgianCount} Needing Georgian (preserve custom)`}
              </option>
              <option value="all_compatible">
                {isKa ? 'ყველა თავსებად ჩანაცვლებად ფონტზე' : 'All Compatible Replaceable Fonts'}
              </option>
              <option value="force_all_compatible">
                {isKa ? 'იძულებით ყველა თავსებადზე (დადასტურებით)' : 'Force Replace All Compatible'}
              </option>
            </Select>

            <Button
              type="button"
              variant="primary"
              size="sm"
              leftIcon={<Layers className="h-3.5 w-3.5" />}
              onClick={() => runIntegration(integrationMode)}
              disabled={!selectedUserFont || fonts.length === 0}
            >
              {integrationMode === 'needs_georgian' && unassignedNeedingGeorgianCount > 0
                ? isKa
                  ? `გამოიყენე ყველა ${unassignedNeedingGeorgianCount}-ზე`
                  : `Use on All ${unassignedNeedingGeorgianCount}`
                : isKa
                  ? 'ფონტის ინტეგრაცია თამაშში'
                  : 'Integrate Font'}
            </Button>
          </div>
        }
      />

      {/* Exact Inventory Breakdown Strip */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-4 py-2 text-[11px] tabular-nums">
        <span className="text-[var(--qg-text-muted)]">
          {isKa ? 'სულ:' : 'Total:'} <strong className="text-[var(--qg-text)]">{diagnosticsReport.breakdown.total}</strong>
        </span>
        <span className="text-[var(--qg-text-muted)]">
          {isKa ? 'თამაშის:' : 'Game:'} <strong className="text-[var(--qg-text)]">{diagnosticsReport.breakdown.gameFonts}</strong>
        </span>
        <span className="text-[var(--qg-text-muted)]">
          {isKa ? 'ძრავის:' : 'Engine:'} <strong className="text-[var(--qg-text)]">{diagnosticsReport.breakdown.engineFonts}</strong>
        </span>
        <span className="text-[var(--qg-text-muted)]">
          FontFace: <strong className="text-[var(--qg-text)]">{diagnosticsReport.breakdown.fontFace}</strong>
        </span>
        <span className="text-[var(--qg-text-muted)]">
          Composite: <strong className="text-[var(--qg-accent-soft)]">{diagnosticsReport.breakdown.compositeFont}</strong>
        </span>
        <span className="text-[var(--qg-text-muted)]">
          UFont: <strong className="text-[var(--qg-text)]">{diagnosticsReport.breakdown.ufont}</strong>
        </span>
        <span className="text-[var(--qg-text-muted)]">
          Offline: <strong className={diagnosticsReport.breakdown.offlineAtlas > 0 ? 'text-red-400' : 'text-[var(--qg-text)]'}>{diagnosticsReport.breakdown.offlineAtlas}</strong>
        </span>
        <span className="text-[var(--qg-text-muted)]">
          {isKa ? 'აკლია KA:' : 'Needs KA:'} <strong className={diagnosticsReport.breakdown.needsGeorgian > 0 ? 'text-amber-300' : 'text-emerald-400'}>{diagnosticsReport.breakdown.needsGeorgian}</strong>
        </span>
        <span className="text-[var(--qg-text-muted)]">
          {isKa ? 'მინიჭებული:' : 'Assigned:'} <strong className="text-emerald-400">{diagnosticsReport.breakdown.assigned}</strong>
        </span>
        <span className="text-[var(--qg-text-muted)]">
          {isKa ? 'დადასტ.:' : 'Validated:'} <strong className="text-emerald-400">{diagnosticsReport.breakdown.validated}</strong>
        </span>
        {diagnosticsReport.breakdown.noReplacementNeeded > 0 && (
          <span className="text-[var(--qg-text-muted)]">
            {isKa ? 'არ სჭირდება:' : 'No Replace:'} <strong>{diagnosticsReport.breakdown.noReplacementNeeded}</strong>
          </span>
        )}
        {diagnosticsReport.breakdown.failed > 0 && (
          <span className="text-red-400">
            {isKa ? 'შეცდომა:' : 'Failed:'} <strong>{diagnosticsReport.breakdown.failed}</strong>
          </span>
        )}
        {diagnosticsReport.breakdown.stale > 0 && (
          <span className="text-[var(--qg-text-muted)]">
            {isKa ? 'მოძვ.:' : 'Stale:'} <strong>{diagnosticsReport.breakdown.stale}</strong>
          </span>
        )}
      </div>

      {/* Modals: Diagnostics / Screen Map / Subtitle Audit, Font Picker, Clear All */}
      <FontDiagnosticsModal
        open={diagnosticsModalOpen}
        onClose={() => setDiagnosticsModalOpen(false)}
        lang={lang}
        report={diagnosticsReport}
        initialTab={diagnosticsInitialTab}
        onJumpToFont={(fontId) => {
          setSelectedGameFontId(fontId);
          setGameFilter('all');
        }}
      />

      <FontPickerModal
        open={Boolean(pickerTargetFont)}
        onClose={() => setPickerTargetFont(null)}
        lang={lang}
        targetFont={pickerTargetFont}
        userFonts={userFonts}
        loadedFamilyMap={loadedFamilyMap}
        onAssign={(gfId, ufId, autoAdv) => stageSingleAssignment(gfId, ufId, autoAdv)}
      />

      <FontComparisonModal
        open={Boolean(comparisonModalFontId)}
        onClose={() => setComparisonModalFontId(null)}
        lang={lang}
        gameFont={effectiveFonts.find((f) => f.id === comparisonModalFontId) ?? null}
        userFonts={userFonts}
        loadedFamilyMap={loadedFamilyMap}
        defaultGeorgianText={specimenText}
        defaultEnglishText={DEFAULT_ENGLISH_SPECIMEN}
        onChooseFont={(font) => setPickerTargetFont(font)}
        onClearAssignment={(fontId) => stageSingleAssignment(fontId, null)}
      />

      <ModalShell
        open={confirmClearAllModal}
        onClose={() => setConfirmClearAllModal(false)}
        title={isKa ? 'ყველა მინიჭების გასუფთავება' : 'Clear All Font Assignments'}
        icon={<RotateCcw className="h-4 w-4 text-[var(--qg-warning)]" />}
        maxWidth="max-w-md"
        footer={
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setConfirmClearAllModal(false)}>
              {isKa ? 'გაუქმება' : 'Cancel'}
            </Button>
            <Button variant="danger" size="sm" onClick={handleConfirmClearAllAssignments}>
              {isKa ? 'გასუფთავება' : 'Clear Assignments'}
            </Button>
          </div>
        }
      >
        <p className="text-xs leading-relaxed text-[var(--qg-text-secondary)]">
          {isKa
            ? 'ყველა თამაშის ფონტზე მოიხსნება მინიჭებული ჩანაცვლება. აღმოჩენილი ფონტების სია და „My Fonts“ ბიბლიოთეკა სრულად შენარჩუნდება.'
            : 'This clears replacement assignments across all game fonts. Discovered game font records and your My Fonts library are never deleted.'}
        </p>
      </ModalShell>

      {/* Explicit confirmation modal for Force Replace All */}
      <ModalShell
        open={confirmForceModal}
        onClose={() => setConfirmForceModal(false)}
        title={isKa ? 'ყველა თავსებადი ფონტის გადაწერა' : 'Confirm Force Replace All'}
        subtitle={selectedUserFont?.name}
        icon={<AlertTriangle className="h-4 w-4 text-[var(--qg-warning)]" />}
        maxWidth="max-w-lg"
        footer={
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setConfirmForceModal(false)}>
              {isKa ? 'გაუქმება' : 'Cancel'}
            </Button>
            <Button variant="primary" size="sm" onClick={() => runIntegration('force_all_compatible')}>
              {isKa ? 'დადასტურება' : 'Confirm Force Replace'}
            </Button>
          </div>
        }
      >
        <p className="text-xs leading-relaxed text-[var(--qg-text-secondary)]">
          {isKa
            ? `„${selectedUserFont?.name}“ გადაეწერება ყველა თავსებად თამაშის და ძრავის ფონტს (Offline ატლასების გარდა). არსებული მინიჭებები შეიცვლება staged სიაში.`
            : `"${selectedUserFont?.name}" will override every compatible game and engine font (excluding unsupported Offline atlases). Existing assignments will be updated in staged changes.`}
        </p>
      </ModalShell>

      {bannerMsg && (
        <InlineNotice
          tone={bannerMsg.kind === 'err' ? 'error' : bannerMsg.kind === 'warn' ? 'warning' : 'success'}
          action={
            <Button size="xs" variant="ghost" onClick={() => setBannerMsg(null)}>
              {isKa ? 'დახურვა' : 'Dismiss'}
            </Button>
          }
        >
          {bannerMsg.text}
        </InlineNotice>
      )}

      {/* 8-Stage Font Integration Verification Pipeline & Active Replacement Split */}
      <Panel className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--qg-border)] pb-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--qg-text)]">
            <Layers className="h-4 w-4 text-[var(--qg-accent-soft)]" />
            <span>
              {isKa ? 'ფონტების 8-საფეხურიანი ინტეგრაცია და დიაგნოსტიკა' : '8-Stage Font Integration Pipeline & Diagnostics'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums">
            <span className="text-emerald-400">
              {isKa ? 'ჩანაცვლებული:' : 'Replaced:'} {fontPipelineReport.replacedCount}
            </span>
            <span className={fontPipelineReport.remainingOriginalCount ? 'text-amber-300' : 'text-[var(--qg-text-muted)]'}>
              {isKa ? 'დარჩენილი ორიგინალი:' : 'Remaining Original:'} {fontPipelineReport.remainingOriginalCount ?? 0}
            </span>
            {liveProjectCharReport.replacementCharEntriesCount > 0 && (
              <span className="text-red-400">
                U+FFFD (◆?): {liveProjectCharReport.replacementCharEntriesCount}
              </span>
            )}
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {(fontPipelineReport.fontVerificationStages ?? []).map((st) => (
            <div
              key={st.id}
              className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-[var(--qg-text)]">
                  {st.order}. {isKa ? st.labelKa : st.labelEn}
                </span>
                <span
                  className={`font-mono text-[10px] font-semibold uppercase ${
                    st.status === 'pass'
                      ? 'text-emerald-400'
                      : st.status === 'fail'
                        ? 'text-red-400'
                        : st.status === 'warning'
                          ? 'text-amber-300'
                          : 'text-[var(--qg-text-muted)]'
                  }`}
                >
                  {st.status}
                </span>
              </div>
              <div className="mt-0.5 truncate text-[10px] text-[var(--qg-text-muted)]" title={isKa ? st.detailKa : st.detailEn}>
                {isKa ? st.detailKa : st.detailEn}
              </div>
            </div>
          ))}
        </div>

        {(fontPipelineReport.unreplacedFontNames?.length ?? 0) > 0 && (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
            {isKa
              ? `ყურადღება: ${fontPipelineReport.unreplacedFontNames?.length} ფონტი კვლავ ორიგინალი რჩება (${fontPipelineReport.unreplacedFontNames?.slice(0, 5).join(', ')}) — მეორეულ ეკრანებზე (Settings/HUD) შესაძლოა გამოჩნდეს კითხვის ნიშნები (◆?), თუ მათ ქართული გლიფები არ აქვთ.`
              : `Warning: ${fontPipelineReport.unreplacedFontNames?.length} game font(s) still use original assets (${fontPipelineReport.unreplacedFontNames?.slice(0, 5).join(', ')}) — secondary UI screens (e.g. Settings/HUD) may render ◆? or boxes until replaced.`}
          </div>
        )}
      </Panel>

      {/* Side-by-Side Live Preview & Metric Comparison Workspace */}
      <Panel className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--qg-border)] pb-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--qg-text)]">
            <Type className="h-4 w-4 text-[var(--qg-accent-soft)]" />
            <span>
              {isKa ? 'გვერდიგვერდ ნიმუში და მეტრიკის შედარება' : 'Live Specimen Preview & SFNT Metric Comparison'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <SegmentedControl
              value={String(previewSize) as '14' | '18' | '24' | '36'}
              onChange={(sz) => setPreviewSize(Number(sz) as 14 | 18 | 24 | 36)}
              options={[
                { id: '14', label: '14px' },
                { id: '18', label: '18px' },
                { id: '24', label: '24px' },
                { id: '36', label: '36px' },
              ]}
            />

            <Button
              size="xs"
              variant={previewBold ? 'subtle' : 'secondary'}
              onClick={() => setPreviewBold((b) => !b)}
            >
              Bold
            </Button>
            <Button
              size="xs"
              variant={previewItalic ? 'subtle' : 'secondary'}
              onClick={() => setPreviewItalic((i) => !i)}
            >
              Italic
            </Button>
            <Button
              size="xs"
              variant={paragraphMode ? 'subtle' : 'secondary'}
              onClick={() => setParagraphMode((p) => !p)}
            >
              {isKa ? 'აბზაცი' : 'Paragraph'}
            </Button>
          </div>
        </div>

        {/* Editable Specimen Input */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={specimenText}
            onChange={(e) => {
              setParagraphMode(false);
              setSpecimenText(e.target.value);
            }}
            placeholder={DEFAULT_SPECIMEN}
            className="h-8 flex-1 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 text-xs text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:border-[var(--qg-accent)] focus:outline-none"
          />
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setParagraphMode(false);
              setSpecimenText(DEFAULT_SPECIMEN);
            }}
          >
            {isKa ? 'სტანდარტული ტექსტი' : 'Reset Sample'}
          </Button>
        </div>

        {/* Side by Side Rendering */}
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Original Game Font Preview */}
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-[var(--qg-text-secondary)]">
                {isKa ? 'ორიგინალი თამაშის ფონტი:' : 'Original Game Font:'}{' '}
                <span className="text-[var(--qg-text)]">{selectedGameFont?.assetName ?? selectedGameFont?.name ?? '—'}</span>
              </span>
              <span className="font-mono text-[var(--qg-text-muted)]">
                {selectedGameFont?.unrealClass ?? selectedGameFont?.format?.toUpperCase() ?? ''}
              </span>
            </div>

            {selectedGameFont?.isOfflineAtlas ? (
              <div className="rounded-md border border-red-500/35 bg-red-500/10 p-3 text-[11px] text-red-200">
                {isKa
                  ? 'Offline pre-rendered bitmap ატლასი — SFNT ვექტორული გლიფები არ არსებობს, ამიტომ ავტომატური ჩანაცვლება შეუძლებელია.'
                  : 'Offline pre-rendered bitmap atlas — no runtime SFNT vector font exists to preview or rebuild automatically.'}
              </div>
            ) : selectedGameFont && loadedFamilyMap[selectedGameFont.id] ? (
              <div
                className="min-h-[68px] break-words text-white"
                style={{
                  fontFamily: loadedFamilyMap[selectedGameFont.id],
                  fontSize: `${previewSize}px`,
                  fontWeight: previewBold ? 700 : 400,
                  fontStyle: previewItalic ? 'italic' : 'normal',
                  lineHeight: 1.45,
                }}
              >
                {Array.from(displaySpecimen).map((ch, idx) => {
                  const ok = hasGlyphForChar(selectedGameFont.inspection, ch);
                  return (
                    <span
                      key={idx}
                      className={ok === false ? 'bg-red-500/25 text-red-300 underline decoration-red-400' : undefined}
                      title={ok === false ? (isKa ? `აკლია გლიფი: ${ch}` : `Missing glyph: ${ch}`) : undefined}
                    >
                      {ch}
                    </span>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-md border border-[var(--qg-border)] bg-[var(--qg-rail)] p-3 text-[11px] text-[var(--qg-text-muted)]">
                {selectedGameFont
                  ? isKa
                    ? 'ამოღებული SFNT პრევიუ ჯერ არ არის ჩატვირთული (გაუშვით Scan Game Fonts Windows დესკტოპ აპში .pak/.ufont-იდან ამოსაღებად).'
                    : 'No extracted SFNT binary preview loaded for this game asset yet (run Scan Game Fonts on Windows to extract from .pak/.ufont).'
                  : isKa
                    ? 'აირჩიეთ თამაშის ფონტი მარცხენა პანელიდან.'
                    : 'Select a game font on the left to inspect.'}
              </div>
            )}

            {selectedGameFont && (
              <div className="space-y-1.5 border-t border-[var(--qg-border)] pt-2 text-[11px] text-[var(--qg-text-muted)]">
                <div className="truncate font-mono text-[10px] text-[var(--qg-text-muted)]">{selectedGameFont.internalPath}</div>
                {selectedGameFont.compositeSubFaces && selectedGameFont.compositeSubFaces.length > 0 && (
                  <div className="rounded bg-[var(--qg-rail)] px-2.5 py-1.5 text-[10px] text-[var(--qg-text-secondary)]">
                    <span className="font-semibold text-[var(--qg-accent-soft)]">Composite sub-faces: </span>
                    {selectedGameFont.compositeSubFaces
                      .map((s) => (s.characterRanges?.length ? `${s.name} [${s.characterRanges.join(', ')}]` : s.name))
                      .join(' · ')}
                  </div>
                )}
                {selectedGameFont.companions && selectedGameFont.companions.length > 0 && (
                  <div className="truncate font-mono text-[10px]">
                    {isKa ? 'თანმხლები ფაილები:' : 'Companions:'} {selectedGameFont.companions.join(', ')}
                  </div>
                )}
                {(() => {
                  const edges = referenceGraph.edgesByFontId.get(selectedGameFont.id) ?? [];
                  if (edges.length === 0) return null;
                  return (
                    <div className="space-y-0.5 rounded bg-[var(--qg-rail)] px-2.5 py-1.5 text-[10px]">
                      <div className="font-semibold text-[var(--qg-text-secondary)]">
                        {isKa ? `კავშირების გრაფი (${edges.length}):` : `Reference Graph (${edges.length}):`}
                      </div>
                      <div className="max-h-[76px] space-y-0.5 overflow-y-auto font-mono">
                        {edges.slice(0, 8).map((edge, i) => (
                          <div key={`${edge.assetPath}-${i}`} className="flex items-center justify-between gap-2 truncate">
                            <span className="truncate">{edge.assetPath}</span>
                            <span className="shrink-0 text-[var(--qg-accent-soft)]">
                              {edge.category} · {edge.relation}
                            </span>
                          </div>
                        ))}
                        {edges.length > 8 && (
                          <div className="text-[var(--qg-text-muted)]">+{edges.length - 8} more</div>
                        )}
                      </div>
                    </div>
                  );
                })()}
                {selectedGameFont.lastBuildError && (
                  <div className="rounded border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[10px] text-red-200">
                    {isKa ? 'ბოლო ბილდის შეცდომა:' : 'Last build note:'} {selectedGameFont.lastBuildError}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Assigned or Selected Replacement Font Preview */}
          <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-[var(--qg-text-secondary)]">
                {selectedGameFont?.replacementFontId
                  ? isKa ? 'მინიჭებული ჩანაცვლება:' : 'Assigned Replacement:'
                  : isKa ? 'არჩეული ჩემი ფონტი:' : 'Selected Replacement:'}{' '}
                <span className="text-[var(--qg-accent-soft)]">
                  {activeReplacementForSelected?.name ?? '—'}
                </span>
              </span>
              {activeReplacementForSelected?.inspection && (
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    activeReplacementForSelected.inspection.mkhedruliComplete ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {activeReplacementForSelected.inspection.overallGeorgianPct}% KA
                </span>
              )}
            </div>

            {activeReplacementForSelected ? (
              <>
                <div
                  className="min-h-[68px] break-words text-white"
                  style={{
                    fontFamily: activeReplacementForSelected.familyCss,
                    fontSize: `${previewSize}px`,
                    fontWeight: previewBold ? 700 : 400,
                    fontStyle: previewItalic ? 'italic' : 'normal',
                    lineHeight: 1.45,
                  }}
                >
                  {Array.from(displaySpecimen).map((ch, idx) => {
                    const ok = hasGlyphForChar(activeReplacementForSelected.inspection, ch);
                    return (
                      <span
                        key={idx}
                        className={ok === false ? 'bg-red-500/25 text-red-300 underline decoration-red-400' : undefined}
                        title={ok === false ? (isKa ? `აკლია გლიფი: ${ch}` : `Missing glyph: ${ch}`) : undefined}
                      >
                        {ch}
                      </span>
                    );
                  })}
                </div>

                <div className="space-y-1 border-t border-[var(--qg-border)] pt-2 text-[11px] text-[var(--qg-text-muted)]">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                    <span>
                      {isKa ? 'მხედრული:' : 'Mkhedruli:'}{' '}
                      <span className={activeReplacementForSelected.inspection?.mkhedruliComplete ? 'text-emerald-400' : 'text-amber-400'}>
                        {activeReplacementForSelected.inspection?.mkhedruliCount !== undefined
                          ? `${activeReplacementForSelected.inspection.mkhedruliCount}/33`
                          : activeReplacementForSelected.inspection?.mkhedruliComplete ? '100%' : (isKa ? 'არასრული' : 'Partial')}
                      </span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {isKa ? 'მთავრული:' : 'Mtavruli:'}{' '}
                      <span className={activeReplacementForSelected.inspection?.mtavruliComplete ? 'text-emerald-400' : 'text-amber-400'}>
                        {activeReplacementForSelected.inspection?.mtavruliCount !== undefined
                          ? `${activeReplacementForSelected.inspection.mtavruliCount}/46`
                          : activeReplacementForSelected.inspection?.mtavruliComplete ? '100%' : (isKa ? 'არასრული' : 'Partial')}
                      </span>
                    </span>
                    {activeReplacementForSelected.inspection?.asomtavruliCount !== undefined && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {isKa ? 'ასომთავრული:' : 'Asomtavruli:'}{' '}
                          <span className="text-[var(--qg-text-secondary)]">
                            {activeReplacementForSelected.inspection.asomtavruliCount}/38
                          </span>
                        </span>
                      </>
                    )}
                    {activeReplacementForSelected.inspection?.nuskhuriCount !== undefined && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {isKa ? 'ნუსხური:' : 'Nuskhuri:'}{' '}
                          <span className="text-[var(--qg-text-secondary)]">
                            {activeReplacementForSelected.inspection.nuskhuriCount}/38
                          </span>
                        </span>
                      </>
                    )}
                    {projectSampleCharsNotice > 0 && activeReplacementForSelected.inspection && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {isKa ? 'პროექტის სიმბოლოები:' : 'Project chars:'}{' '}
                          <span
                            className={
                              liveProjectCharReport.coveragePct === 100
                                ? 'text-emerald-400'
                                : 'text-amber-400'
                            }
                          >
                            {liveProjectCharReport.coveragePct ?? activeReplacementForSelected.inspection.projectCoveragePct}%
                          </span>
                          {liveProjectCharReport.totalUniqueChars > 0 && (
                            <span className="ml-1 text-[10px] text-[var(--qg-text-muted)]">
                              ({liveProjectCharReport.supportedCharsCount}/{liveProjectCharReport.totalUniqueChars})
                            </span>
                          )}
                        </span>
                      </>
                    )}
                  </div>
                  {liveProjectCharReport.hasMtavruliCharsInProject && !liveProjectCharReport.mtavruliSupported && (
                    <div className="font-mono text-[10px] text-amber-300">
                      {isKa
                        ? 'გაფრთხილება: თარგმანებში არის მთავრული (Ა–Ჰ), მაგრამ ფონტში არასრულია.'
                        : 'Warning: Translated text uses Georgian Mtavruli uppercase (U+1C90–U+1CBF), which is incomplete in this font.'}
                    </div>
                  )}
                  {liveProjectCharReport.missingChars.length > 0 ? (
                    <div className="font-mono text-[10px] text-red-300">
                      {isKa ? 'პროექტის ნაკლული სიმბოლოები:' : 'Missing project chars:'}{' '}
                      {liveProjectCharReport.missingChars.slice(0, 20).join(' ')}
                      {liveProjectCharReport.affectedEntriesCount > 0
                        ? ` (${liveProjectCharReport.affectedEntriesCount} ${isKa ? 'სტრიქონი' : 'entries'})`
                        : ''}
                    </div>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="rounded-md border border-[var(--qg-border)] bg-[var(--qg-rail)] p-3 text-[11px] text-[var(--qg-text-muted)]">
                {isKa
                  ? 'აირჩიეთ ან ატვირთეთ ფონტი მარჯვენა „My Fonts“ პანელიდან ცოცხალი შედარებისთვის.'
                  : 'Import or select a font in the Right Panel (My Fonts) to preview it side-by-side.'}
              </div>
            )}
          </div>
        </div>

        {/* SFNT Metric & Layout Risk Delta */}
        {metricDelta && metricDelta.warnings.length > 0 && (
          <InlineNotice tone="warning" className="py-2.5 tabular-nums">
            <span>
              {isKa ? 'მეტრიკის ცვლილება:' : 'Metric delta:'}{' '}
              {metricDelta.lineHeightChangePct > 0 ? `+${metricDelta.lineHeightChangePct}%` : `${metricDelta.lineHeightChangePct}%`} line height
              {' · '}
              {metricDelta.avgWidthChangePct > 0 ? `+${metricDelta.avgWidthChangePct}%` : `${metricDelta.avgWidthChangePct}%`} width
              {' · '}
              {isKa ? metricDelta.warnings[0].messageKa : metricDelta.warnings[0].messageEn}
            </span>
          </InlineNotice>
        )}
      </Panel>

      {/* MANDATORY TWO-PANEL STUDIO */}
      <div className="grid items-stretch gap-5 lg:grid-cols-2">
        {/* LEFT PANEL — ORIGINAL GAME FONTS (Read-only Game Inventory, Drop Targets, NO Manual Uploads) */}
        <section className="flex flex-col overflow-hidden rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-4 py-3">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--qg-text)]">
                {isKa ? 'თამაშის ორიგინალი ფონტები' : 'Original Game Fonts'}
              </h2>
              <p className="text-[11px] text-[var(--qg-text-muted)]">
                {isKa
                  ? 'სკანირებული UE ფონტები (ჩააგდეთ „My Fonts“ ბარათი სასურველ ხაზზე)'
                  : 'Scanned UE/game font assets (drag a My Fonts card onto any row)'}
              </p>
            </div>
            {onScanGameFonts && project && (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                leftIcon={<RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />}
                onClick={() => void handleScan()}
                disabled={scanning}
              >
                {scanning ? (isKa ? 'სკანირდება…' : 'Scanning…') : isKa ? 'თამაშის სკანირება' : 'Scan Game Fonts'}
              </Button>
            )}
          </div>

          {/* Left Search & 10 Filters */}
          <div className="space-y-2 border-b border-[var(--qg-border)] px-4 py-2.5">
            <SearchInput
              ref={gameSearchRef}
              value={gameSearch}
              onChange={(e) => setGameSearch(e.target.value)}
              onClear={() => setGameSearch('')}
              placeholder={isKa ? 'ძებნა (Ctrl+F) სახელით ან მისამართით…' : 'Search (Ctrl+F) by name, path, UE class…'}
            />
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ['all', isKa ? 'ყველა' : 'All'],
                  ['game', isKa ? 'თამაშის' : 'Game'],
                  ['5_ui', '5_UI'],
                  ['engine', isKa ? 'ძრავის' : 'Engine'],
                  ['engine_faces', 'EngineFaces'],
                  ['needs_georgian', isKa ? 'აკლია KA' : 'Needs KA'],
                  ['assigned', isKa ? 'მინიჭებ.' : 'Assigned'],
                  ['composite', 'Composite'],
                  ['embedded', isKa ? 'ჩაშენებ.' : 'Embedded'],
                  ['offline', 'Offline'],
                  ['unsupported', isKa ? 'ხელით/დაუჭ.' : 'Manual/Unsup.'],
                  ['validated', isKa ? 'დადასტ.' : 'Validated'],
                ] as Array<[GameFilter, string]>
              ).map(([fid, label]) => (
                <button
                  key={fid}
                  type="button"
                  onClick={() => setGameFilter(fid)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                    gameFilter === fid
                      ? 'bg-[var(--qg-elevated)] text-[var(--qg-text)]'
                      : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-canvas)] hover:text-[var(--qg-text)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {(gameFilter === '5_ui' || gameFilter === 'engine_faces') && (
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-[var(--qg-text-muted)]">
                  {gameFilter === '5_ui'
                    ? isKa
                      ? 'მინიჭება ყველა თავისუფალ 5_UI ფონტზე (ინდივიდუალური შენარჩუნდება)'
                      : 'Assign selected font to unassigned 5_UI fonts (preserves custom)'
                    : isKa
                      ? 'მინიჭება ყველა თავისუფალ EngineFonts/Faces ფონტზე'
                      : 'Assign selected font to unassigned EngineFonts/Faces'}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!selectedUserFont}
                  onClick={() => handleGroupIntegrate(gameFilter)}
                >
                  {isKa ? 'ჯგუფზე მინიჭება' : 'Assign Group'}
                </Button>
              </div>
            )}
          </div>

          {/* Left Font Rows */}
          <div className="max-h-[600px] flex-1 divide-y divide-[var(--qg-border)]/70 overflow-y-auto">
            {filteredGameFonts.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  icon={<FolderSearch className="h-5 w-5" />}
                  title={fonts.length === 0 ? (isKa ? 'თამაშის ფონტები არ არის სკანირებული' : 'No game fonts scanned yet') : isKa ? 'ფონტები ვერ მოიძებნა' : 'No matching game fonts'}
                  description={
                    fonts.length === 0
                      ? isKa
                        ? 'დააჭირეთ „თამაშის სკანირება“-ს .uasset/.ufont/.ttf ფონტების აღმოსაჩენად.'
                        : 'Click Scan Game Fonts above to discover .uasset/.ufont/.ttf assets in the game directory.'
                      : isKa
                        ? 'სცადეთ ძებნის ან ფილტრის შეცვლა.'
                        : 'No game fonts match the current search or filter.'
                  }
                  className="py-10"
                />
              </div>
            ) : (
              filteredGameFonts.map((font) => {
                const selected = selectedGameFont?.id === font.id;
                const wf = font.workflowStatus ?? computeFontWorkflowStatus(font, font.replacementFontId);
                const repUser = userFonts.find((u) => u.id === font.replacementFontId);
                const repCurated = CURATED_GEORGIAN_FONTS.find((c) => c.id === font.replacementFontId);
                const repName = repUser?.name ?? repCurated?.name ?? null;
                const repInspection = repUser?.inspection ?? repCurated?.inspection;
                const repFamilyCss = repUser
                  ? loadedFamilyMap[repUser.id] ?? `"QartuUserFont_${repUser.id}", sans-serif`
                  : repCurated?.familyCss;
                const replaceable = isFontReplaceable(font);
                const isDropTarget = dropTargetGameId === font.id;
                const hasStaged = Object.prototype.hasOwnProperty.call(stagedOverrides, font.id);
                const sfntWeight = font.fontWeight ?? font.inspection?.metrics?.weightClass ?? 400;
                const sfntStyle = font.fontStyle ?? (font.isItalic ? 'italic' : 'normal');

                return (
                  <div
                    key={font.id}
                    onClick={() => setSelectedGameFontId(font.id)}
                    onDragOver={(e) => {
                      if (e.dataTransfer.types.includes('text/x-qartu-userfont')) {
                        e.preventDefault();
                        setDropTargetGameId(font.id);
                      }
                    }}
                    onDragLeave={() => {
                      if (dropTargetGameId === font.id) setDropTargetGameId(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDropTargetGameId(null);
                      const uid = e.dataTransfer.getData('text/x-qartu-userfont');
                      if (uid) {
                        setSelectedGameFontId(font.id);
                        stageSingleAssignment(font.id, uid);
                      }
                    }}
                    className={`cursor-pointer px-4 py-3.5 transition-colors ${
                      isDropTarget
                        ? 'bg-[var(--qg-accent)]/20 ring-1 ring-inset ring-[var(--qg-accent)]'
                        : selected
                          ? 'bg-[var(--qg-surface)]'
                          : 'hover:bg-[var(--qg-canvas)]/60'
                    }`}
                  >
                    {/* Header Row: Asset Title, Path & Primary Card Actions */}
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-semibold text-white">
                            {font.assetName || font.name}
                          </span>
                          {hasStaged && (
                            <span className="font-mono text-[10px] text-amber-300">
                              {isKa ? '(შეუნახავი)' : '(unsaved)'}
                            </span>
                          )}
                          <span className={`text-[11px] font-medium whitespace-nowrap ${workflowTextClass(wf)}`}>
                            {workflowLabel(wf, isKa)}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--qg-text-muted)]" title={font.internalPath}>
                          {font.internalPath}
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedGameFontId(font.id);
                            setComparisonModalFontId(font.id);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-0.5 text-[10px] font-medium text-[var(--qg-text-secondary)] hover:border-[var(--qg-accent)] hover:text-[var(--qg-text)]"
                        >
                          <Eye className="h-3 w-3" />
                          <span>{isKa ? 'ნახვა' : 'Preview'}</span>
                        </button>
                        {replaceable && !font.isStale && (
                          <button
                            type="button"
                            onClick={() => setPickerTargetFont(font)}
                            className="rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-0.5 text-[10px] font-medium text-[var(--qg-text-secondary)] hover:border-[var(--qg-accent)] hover:text-[var(--qg-text)]"
                          >
                            {repName ? (isKa ? 'შეცვლა' : 'Change Font') : isKa ? 'არჩევა' : 'Choose'}
                          </button>
                        )}
                        {!font.isStale && (
                          <button
                            type="button"
                            onClick={() => toggleNoReplacementNeeded(font.id)}
                            title={isKa ? 'ჩანაცვლება არ სჭირდება' : 'Mark as No Replacement Needed'}
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                              font.noReplacementNeeded
                                ? 'bg-[var(--qg-elevated)] text-[var(--qg-text)]'
                                : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-canvas)] hover:text-[var(--qg-text)]'
                            }`}
                          >
                            {font.noReplacementNeeded ? (isKa ? 'არ სჭირდ.' : 'No Replacement Needed') : isKa ? 'არ სჭირდ.' : 'No Replace'}
                          </button>
                        )}
                        {font.replacementFontId && (
                          <button
                            type="button"
                            onClick={() => stageSingleAssignment(font.id, null)}
                            title={isKa ? 'მინიჭების მოხსნა' : 'Remove Assignment'}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--qg-text-muted)] hover:bg-[var(--qg-canvas)] hover:text-red-300"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span className="hidden sm:inline">{isKa ? 'მოხსნა' : 'Remove'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Authentic SFNT & Unreal Metadata */}
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--qg-text-muted)] tabular-nums">
                      <span className="font-mono text-[var(--qg-text-secondary)]">{font.unrealClass ?? font.format.toUpperCase()}</span>
                      {font.familyName && font.familyName !== 'Unknown Family' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{font.familyName}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>
                        {sfntWeight} {sfntStyle}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{(font.assetCategory ?? 'game') === 'engine' ? 'Engine' : 'Game'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{font.georgianCoveragePct}% KA</span>
                      {font.referencedCategories && font.referencedCategories.filter((c) => c !== 'unknown').length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[10px] text-[var(--qg-accent-soft)]">
                            {font.referencedCategories.filter((c) => c !== 'unknown').slice(0, 3).join(', ')}
                          </span>
                        </>
                      )}
                      {font.referencedByAssets && font.referencedByAssets.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            {font.referencedByAssets.length} {isKa ? 'UI ბმული' : 'UI refs'}
                          </span>
                        </>
                      )}
                    </div>

                    {/* Dual Original English + Assigned Georgian Specimen Strip */}
                    <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                      {/* Original Game Font Specimen */}
                      <div className="rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)]/75 px-2.5 py-2">
                        <div className="mb-1 flex items-center justify-between text-[10px] text-[var(--qg-text-muted)]">
                          <span>{isKa ? 'ორიგინალი ნიმუში' : 'Original Specimen'}</span>
                          <span className="font-mono">{font.format.toUpperCase()}</span>
                        </div>
                        {font.isOfflineAtlas ? (
                          <div className="flex items-center gap-1.5 text-[11px] text-red-300/90">
                            <FileWarning className="h-3 w-3 shrink-0" />
                            <span className="truncate">
                              {isKa ? 'Offline ატლასი' : 'Offline bitmap atlas'}
                            </span>
                          </div>
                        ) : loadedFamilyMap[font.id] ? (
                          <div
                            className="truncate text-sm text-[var(--qg-text)]"
                            style={{
                              fontFamily: loadedFamilyMap[font.id],
                              fontWeight: sfntWeight,
                              fontStyle: sfntStyle,
                            }}
                          >
                            {DEFAULT_ENGLISH_SPECIMEN}
                          </div>
                        ) : (
                          <div className="truncate text-[11px] text-[var(--qg-text-muted)]">
                            {DEFAULT_ENGLISH_SPECIMEN}
                          </div>
                        )}
                      </div>

                      {/* Replacement Arrow & Live Georgian Specimen */}
                      <div
                        className={`rounded border px-2.5 py-2 ${
                          repName
                            ? 'border-emerald-500/35 bg-emerald-500/5'
                            : 'border-[var(--qg-border)] bg-[var(--qg-canvas)]/50'
                        }`}
                      >
                        {repName ? (
                          <>
                            <div className="mb-1 flex items-center justify-between gap-1 text-[10px]">
                              <span className="flex min-w-0 items-center gap-1 font-medium text-emerald-300">
                                <ArrowRight className="h-3 w-3 shrink-0" />
                                <span className="truncate">{repName}</span>
                              </span>
                              {repInspection && (
                                <span className="shrink-0 font-mono text-[var(--qg-text-muted)] tabular-nums">
                                  {repInspection.overallGeorgianPct}% KA
                                </span>
                              )}
                            </div>
                            <div
                              className="truncate text-sm text-white"
                              style={{ fontFamily: repFamilyCss }}
                            >
                              {Array.from('ქართული ტექსტი · ᲐᲑᲒ · 0123456789').map((ch, idx) => {
                                const ok = hasGlyphForChar(repInspection, ch);
                                return (
                                  <span
                                    key={idx}
                                    className={ok === false ? 'bg-red-500/25 text-red-300 underline decoration-red-400' : undefined}
                                  >
                                    {ch}
                                  </span>
                                );
                              })}
                            </div>
                          </>
                        ) : !replaceable ? (
                          <div className="flex h-full items-center gap-1.5 text-[11px] text-red-300/90">
                            <FileWarning className="h-3 w-3 shrink-0" />
                            <span className="truncate">
                              {font.adapterNote ||
                                (isKa
                                  ? 'ავტო-ჩანაცვლება დაბლოკილია'
                                  : 'Auto-replacement unavailable')}
                            </span>
                          </div>
                        ) : font.noReplacementNeeded ? (
                          <div className="flex h-full items-center text-[11px] text-[var(--qg-text-muted)]">
                            {isKa ? 'მონიშნულია: ჩანაცვლება არ სჭირდება' : 'Marked: No Replacement Needed'}
                          </div>
                        ) : !font.hasGeorgianGlyphs ? (
                          <div className="flex h-full items-center gap-1.5 text-[11px] text-amber-300/90">
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            <span className="truncate">
                              {isKa
                                ? 'აკლია ქართული გლიფები — აირჩიეთ ჩანაცვლება'
                                : 'Missing Georgian glyphs — choose replacement'}
                            </span>
                          </div>
                        ) : (
                          <div className="flex h-full items-center gap-1.5 text-[11px] text-emerald-400">
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            <span>{isKa ? 'მხარდაჭერილია ორიგინალში' : 'Georgian glyphs present'}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* RIGHT PANEL — MY FONTS (Explorer Drag & Drop, Browse, Live Preview, Rename, Delete, Drag to Left) */}
        <section
          onDragOver={(e) => {
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              e.preventDefault();
              setDragOverRight(true);
            }
          }}
          onDragLeave={() => setDragOverRight(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOverRight(false);
            const files = Array.from(e.dataTransfer.files ?? []);
            if (files.length > 0) {
              void processUserFontUpload(files);
            }
          }}
          className={`flex flex-col overflow-hidden rounded-xl border bg-[var(--qg-surface)] transition-colors ${
            dragOverRight ? 'border-[var(--qg-accent)] ring-1 ring-[var(--qg-accent)]' : 'border-[var(--qg-border)]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-4 py-3">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--qg-text)]">
                {isKa ? 'ჩემი ფონტები (გლობალური ბიბლიოთეკა)' : 'My Fonts (Global Library)'}
              </h2>
              <p className="text-[11px] text-[var(--qg-text-muted)]">
                {isKa
                  ? 'მუდმივი .ttf/.otf ბიბლიოთეკა — ხელმისაწვდომია ყველა თამაშის პროექტში'
                  : 'Permanent .ttf/.otf library — shared across every project without re-uploading'}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="xs"
                variant="primary"
                leftIcon={<Upload className="h-3.5 w-3.5" />}
                disabled={importing}
                onClick={() => {
                  if (isDesktop) {
                    void processUserFontUpload(undefined);
                  } else {
                    fileInputRef.current?.click();
                  }
                }}
              >
                {importing ? (isKa ? 'იმპორტი…' : 'Importing…') : isKa ? 'Browse (.ttf/.otf)' : 'Browse Fonts'}
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".ttf,.otf"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  if (files.length > 0) void processUserFontUpload(files);
                }}
              />
            </div>
          </div>

          {/* Right Search & Filter */}
          <div className="space-y-2 border-b border-[var(--qg-border)] px-4 py-2.5">
            <SearchInput
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              onClear={() => setUserSearch('')}
              placeholder={isKa ? 'ძებნა ჩემს ფონტებში…' : 'Search My Fonts…'}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {(
                  [
                    ['all', isKa ? 'ყველა' : 'All'],
                    ['full_georgian', isKa ? '100% ქართული' : '100% Georgian'],
                    ['partial', isKa ? 'ნაწილობრივი' : 'Partial'],
                  ] as Array<[UserFilter, string]>
                ).map(([fid, label]) => (
                  <button
                    key={fid}
                    type="button"
                    onClick={() => setUserFilter(fid)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      userFilter === fid
                        ? 'bg-[var(--qg-elevated)] text-[var(--qg-text)]'
                        : 'text-[var(--qg-text-muted)] hover:bg-[var(--qg-canvas)] hover:text-[var(--qg-text)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {dragOverRight && (
                <span className="text-[11px] font-semibold text-[var(--qg-accent-soft)]">
                  {isKa ? 'ჩააგდეთ .ttf / .otf ფაილები აქ' : 'Drop .ttf / .otf files here'}
                </span>
              )}
            </div>
          </div>

          {/* Delete Safe Confirmation Modal */}
          <ModalShell
            open={Boolean(confirmDeleteUserFont)}
            onClose={() => setConfirmDeleteUserFont(null)}
            title={
              confirmDeleteUserFont
                ? isKa
                  ? `წაიშალოს „${confirmDeleteUserFont.font.name}“?`
                  : `Delete "${confirmDeleteUserFont.font.name}"?`
                : ''
            }
            icon={<Trash2 className="h-4 w-4 text-[var(--qg-error)]" />}
            maxWidth="max-w-md"
            footer={
              <div className="ml-auto flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => setConfirmDeleteUserFont(null)}>
                  {isKa ? 'გაუქმება' : 'Cancel'}
                </Button>
                <Button variant="danger" size="sm" onClick={() => void confirmDelete()}>
                  {isKa ? 'გლობალური წაშლა' : 'Delete Globally'}
                </Button>
              </div>
            }
          >
            {confirmDeleteUserFont && (
              <div className="space-y-2.5 text-xs leading-relaxed text-[var(--qg-text-secondary)]">
                {confirmDeleteUserFont.count > 0 ? (
                  <>
                    <p className="text-amber-300">
                      {isKa
                        ? `ეს გლობალური ფონტი გამოიყენება ${confirmDeleteUserFont.count} თამაშის ფონტზე — წაშლა გაასუფთავებს ყველა მინიჭებას ყველა ჩამოთვლილ პროექტში:`
                        : `This global font is currently assigned to ${confirmDeleteUserFont.count} game font(s) across projects. Deleting it will clear assignments across all affected projects:`}
                    </p>
                    {confirmDeleteUserFont.projects.length > 0 && (
                      <ul className="space-y-1 rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 font-mono text-[11px] text-[var(--qg-text)]">
                        {confirmDeleteUserFont.projects.map((pr) => (
                          <li key={pr.projectId} className="flex items-center justify-between gap-2">
                            <span className="truncate">{pr.projectName}</span>
                            <span className="text-[var(--qg-text-muted)] tabular-nums">
                              {pr.count} {isKa ? 'ფონტი' : 'font(s)'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : (
                  <p>
                    {isKa
                      ? 'ფონტი ამჟამად არცერთ პროექტში არ არის მინიჭებული. წაიშლება მხოლოდ გლობალური ბიბლიოთეკის ასლი; ორიგინალი ფაილი დისკზე უცვლელი რჩება.'
                      : 'No project currently assigns this font. Only QartuGame’s managed global copy will be removed; your original file on disk is untouched.'}
                  </p>
                )}
              </div>
            )}
          </ModalShell>

          {/* User Font Cards */}
          <div className="max-h-[600px] flex-1 divide-y divide-[var(--qg-border)]/70 overflow-y-auto">
            {filteredUserFonts.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  icon={<Upload className="h-5 w-5" />}
                  title={userFonts.length === 0 ? (isKa ? 'ბიბლიოთეკა ცარიელია' : 'My Fonts library is empty') : isKa ? 'ფონტები ვერ მოიძებნა' : 'No matching fonts'}
                  description={
                    userFonts.length === 0
                      ? isKa
                        ? 'ჩააგდეთ .ttf ან .otf ქართული ფონტები Explorer-იდან აქ (მაგ. Noto Sans Georgian, BPG Arial) ან დააჭირეთ Browse Fonts.'
                        : 'Drag & drop .ttf or .otf fonts from Explorer here (or click Browse Fonts). Originals are never modified.'
                      : isKa
                        ? 'ამ ფილტრით ფონტები ვერ მოიძებნა.'
                        : 'No fonts match your filter.'
                  }
                  className="py-10"
                />
              </div>
            ) : (
              filteredUserFonts.map((uf) => {
                const isSelected = selectedUserFont?.id === uf.id;
                const isAssignedToActive = selectedGameFont?.replacementFontId === uf.id;
                const familyCss = loadedFamilyMap[uf.id] ?? `"QartuUserFont_${uf.id}", sans-serif`;
                const usageInfo = globalFontUsage?.[uf.id];
                const localUsage = effectiveFonts.filter((f) => f.replacementFontId === uf.id).length;
                const usedProjectsCount = usageInfo?.projects.length ?? (localUsage > 0 ? 1 : 0);
                const usedAssignmentsCount = usageInfo?.totalAssignments ?? localUsage;

                return (
                  <div
                    key={uf.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/x-qartu-userfont', uf.id);
                      e.dataTransfer.effectAllowed = 'copy';
                      setSelectedUserFontId(uf.id);
                    }}
                    onClick={() => setSelectedUserFontId(uf.id)}
                    className={`cursor-pointer px-4 py-3.5 transition-colors ${
                      isSelected ? 'bg-[var(--qg-surface)]' : 'hover:bg-[var(--qg-canvas)]/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-start gap-2">
                        <GripVertical
                          className="mt-0.5 h-4 w-4 shrink-0 cursor-grab text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
                          aria-label="Drag to assign"
                        />
                        <div className="min-w-0 flex-1">
                          {renamingId === uf.id ? (
                            <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="text"
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && renameDraft.trim()) {
                                    void onRenameUserFont(uf.id, renameDraft.trim());
                                    setRenamingId(null);
                                  } else if (e.key === 'Escape') {
                                    setRenamingId(null);
                                  }
                                }}
                                autoFocus
                                className="flex-1 rounded border border-[var(--qg-accent)] bg-[var(--qg-canvas)] px-2 py-0.5 text-xs text-white focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  if (renameDraft.trim()) void onRenameUserFont(uf.id, renameDraft.trim());
                                  setRenamingId(null);
                                }}
                                className="rounded p-1 text-emerald-400 hover:bg-[var(--qg-canvas)]"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-semibold text-white">{uf.name}</span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setRenamingId(uf.id);
                                    setRenameDraft(uf.name);
                                  }}
                                  title={isKa ? 'გადარქმევა' : 'Rename'}
                                  className="rounded p-0.5 text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                              </div>
                            )}

                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--qg-text-muted)] tabular-nums">
                            <span className="font-mono uppercase">{uf.format}</span>
                            <span aria-hidden="true">·</span>
                            <span>{(uf.sizeBytes / 1024).toFixed(1)} KB</span>
                            <span aria-hidden="true">·</span>
                            <span className={uf.inspection?.mkhedruliComplete ? 'text-emerald-400' : 'text-amber-400'}>
                              {uf.inspection?.overallGeorgianPct ?? 0}% KA
                            </span>
                            {uf.inspection && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {isKa ? 'მთავრული' : 'Mtavruli'}:{' '}
                                  {uf.inspection.mtavruliComplete ? '100%' : 'Partial'}
                                </span>
                              </>
                            )}
                            {usedAssignmentsCount > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[var(--qg-accent-soft)]">
                                  {isKa
                                    ? `გამოიყენება: ${usedProjectsCount} პროექტი (${usedAssignmentsCount})`
                                    : `Used in ${usedProjectsCount} project(s) (${usedAssignmentsCount})`}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          disabled={!selectedGameFont || !isFontReplaceable(selectedGameFont)}
                          onClick={() => {
                            if (selectedGameFont) stageSingleAssignment(selectedGameFont.id, uf.id);
                          }}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-35 ${
                            isAssignedToActive
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-[var(--qg-canvas)] text-[var(--qg-text-secondary)] hover:bg-[var(--qg-accent)] hover:text-[var(--qg-accent-contrast)]'
                          }`}
                        >
                          {isAssignedToActive
                            ? isKa ? 'მინიჭებულია' : 'Assigned'
                            : isKa ? 'მინიჭება' : 'Assign'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRequestDeleteUserFont(uf)}
                          title={isKa ? 'წაშლა' : 'Remove from library'}
                          className="rounded p-1.5 text-[var(--qg-text-muted)] hover:bg-[var(--qg-canvas)] hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Live Font Preview Line */}
                    <div
                      className="mt-2 truncate rounded bg-[var(--qg-canvas)]/70 px-2.5 py-1.5 text-sm text-white"
                      style={{ fontFamily: familyCss }}
                    >
                      ქართული ტექსტი · ᲐᲑᲒ · 0123456789
                    </div>

                    {/* Compact License Button & Collapsible Details */}
                    <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-[var(--qg-text-muted)]">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const opening = expandedLicenseId !== uf.id;
                            setExpandedLicenseId(opening ? uf.id : null);
                            if (!opening && editingLicenseId === uf.id) {
                              setEditingLicenseId(null);
                            }
                          }}
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                            expandedLicenseId === uf.id
                              ? 'border-[var(--qg-accent)] bg-[var(--qg-accent)]/15 text-[var(--qg-text)]'
                              : !uf.redistributable
                                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:border-amber-400'
                                : 'border-[var(--qg-border)] bg-[var(--qg-canvas)] text-[var(--qg-text-secondary)] hover:border-[var(--qg-accent)] hover:text-[var(--qg-text)]'
                          }`}
                        >
                          {!uf.redistributable ? (
                            <AlertTriangle className="h-2.5 w-2.5 text-amber-300" />
                          ) : (
                            <Info className="h-2.5 w-2.5" />
                          )}
                          <span>{isKa ? 'ლიცენზია' : 'License'}</span>
                        </button>
                        {!uf.redistributable && (
                          <span className="text-amber-300/90">
                            {isKa ? 'შეზღუდული გავრცელება' : 'Restricted'}
                          </span>
                        )}
                      </div>
                      {onUpdateUserFontLicense && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedLicenseId(uf.id);
                            if (editingLicenseId === uf.id) {
                              setEditingLicenseId(null);
                            } else {
                              setEditingLicenseId(uf.id);
                              setLicenseDraft(uf.license);
                              setRedistDraft(uf.redistributable);
                            }
                          }}
                          className="inline-flex items-center gap-1 text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
                        >
                          <Edit3 className="h-2.5 w-2.5" />
                          <span>{isKa ? 'რედაქტირება' : 'Edit'}</span>
                        </button>
                      )}
                    </div>

                    {expandedLicenseId === uf.id && (
                      <div
                        className="mt-2 space-y-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2.5 text-[11px]"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words text-[10px] leading-relaxed text-[var(--qg-text-secondary)]">
                          {!uf.redistributable && '⚠ '}
                          {uf.license}
                        </div>

                        {editingLicenseId === uf.id && onUpdateUserFontLicense && (
                          <div className="space-y-2 border-t border-[var(--qg-border)] pt-2">
                            <input
                              type="text"
                              value={licenseDraft}
                              onChange={(e) => setLicenseDraft(e.target.value)}
                              placeholder="e.g. SIL OFL 1.1"
                              className="w-full rounded border border-[var(--qg-border)] bg-[var(--qg-rail)] px-2 py-1 text-[var(--qg-text)]"
                            />
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex items-center gap-1.5 text-[var(--qg-text-secondary)]">
                                <input
                                  type="checkbox"
                                  checked={redistDraft}
                                  onChange={(e) => setRedistDraft(e.target.checked)}
                                  className="accent-[var(--qg-accent)]"
                                />
                                <span>{isKa ? 'გავრცელება ნებადართულია' : 'Redistributable in patch'}</span>
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  void onUpdateUserFontLicense(uf.id, licenseDraft.trim() || uf.license, redistDraft);
                                  setEditingLicenseId(null);
                                }}
                                className="rounded bg-[var(--qg-accent)] px-2.5 py-1 text-[11px] font-semibold text-[var(--qg-accent-contrast)]"
                              >
                                {isKa ? 'შენახვა' : 'Save'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="border-t border-[var(--qg-border)] bg-[var(--qg-canvas)]/70 px-4 py-2 text-[10px] text-[var(--qg-text-muted)]">
            <Info className="mr-1 inline h-3 w-3 text-[var(--qg-text-muted)]" />
            {isKa
              ? 'მხოლოდ .ttf / .otf ფაილები იტვირთება Unreal ბილდებში. .woff/.woff2 და ონლაინ ვებ-ფონტები პაჩში არ ჩაშენდება.'
              : 'Only genuine .ttf / .otf binaries in My Fonts are packaged into Unreal Engine builds (.woff/.woff2 rejected).'}
          </div>
        </section>
      </div>

      {/* Bottom Action Bar: Save/Discard + Clear All Assignments */}
      <div className="sticky bottom-3 z-30 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)]/95 px-5 py-3 shadow-[var(--qg-shadow-elevated)] backdrop-blur-sm">
        <div className="flex items-center gap-2.5 text-xs text-[var(--qg-text)]">
          <CheckCircle2 className={`h-4 w-4 ${pendingChangesCount > 0 ? 'text-[var(--qg-accent-soft)]' : 'text-emerald-400'}`} />
          <span className="font-semibold tabular-nums">
            {pendingChangesCount > 0
              ? isKa
                ? `${pendingChangesCount} შეუნახავი ფონტის ცვლილება (Ctrl+S)`
                : `${pendingChangesCount} unsaved font change(s) (Ctrl+S)`
              : isKa
                ? 'ყველა მინიჭება შენახულია'
                : 'All font assignments saved'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {effectiveFonts.some((f) => Boolean(f.replacementFontId)) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setConfirmClearAllModal(true)}
              disabled={saving}
            >
              {isKa ? 'მინიჭებების გასუფთავება' : 'Clear All Assignments'}
            </Button>
          )}
          {pendingChangesCount > 0 && (
            <>
              <Button variant="secondary" size="sm" onClick={handleDiscardChanges} disabled={saving}>
                {isKa ? 'გაუქმება' : 'Discard'}
              </Button>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Save className="h-3.5 w-3.5" />}
                onClick={() => void handleSaveChanges()}
                disabled={saving}
              >
                {saving ? (isKa ? 'ინახება…' : 'Saving…') : isKa ? 'ცვლილებების შენახვა' : 'Save Changes'}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
