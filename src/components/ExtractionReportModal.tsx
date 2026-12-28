import { useState } from 'react';
import { Archive, CheckCircle2, XCircle } from 'lucide-react';
import type {
  BlueprintExtractionDiagnostics,
  ExtractionOutcome,
  ExtractionOwnershipBreakdown,
  ExtractionResourceReport,
  ExtractionScanCounts,
  InterfaceLang,
  PreexistingTranslationModInfo,
  ScanAvoidanceMetrics,
  ScanFunnelDiagnostics,
  ScanMode,
  ScanStageTimingsMs,
  UeAdaptiveExtractionPlan,
} from '../shared/types';
import { Button, InlineNotice, ModalShell, SearchInput, SegmentedControl, StatusText } from './ui/Primitives';

interface ExtractionReportModalProps {
  lang: InterfaceLang;
  isOpen: boolean;
  gameName: string;
  engine: string;
  profile: string;
  selectedCulture?: string;
  cultureStatus?: 'detected' | 'manual' | 'unknown';
  detectedCultures: string[];
  extractionOutcome?: ExtractionOutcome;
  ownershipBreakdown?: ExtractionOwnershipBreakdown;
  blueprintDiagnostics?: BlueprintExtractionDiagnostics;
  adaptivePlan?: UeAdaptiveExtractionPlan;
  scanMode?: ScanMode;
  detectedMods?: PreexistingTranslationModInfo[];
  stageTimingsMs?: ScanStageTimingsMs;
  avoidanceMetrics?: ScanAvoidanceMetrics;
  funnelDiagnostics?: ScanFunnelDiagnostics;
  nextRecommendedAction?: string;
  counts?: ExtractionScanCounts;
  resources: ExtractionResourceReport[];
  warnings: string[];
  onClose: () => void;
}

export function ExtractionReportModal({
  lang,
  isOpen,
  gameName,
  engine,
  profile,
  selectedCulture,
  cultureStatus,
  detectedCultures,
  extractionOutcome,
  ownershipBreakdown,
  blueprintDiagnostics,
  adaptivePlan,
  scanMode,
  detectedMods,
  stageTimingsMs,
  avoidanceMetrics,
  funnelDiagnostics,
  nextRecommendedAction,
  counts,
  resources,
  warnings,
  onClose,
}: ExtractionReportModalProps) {
  const isKa = lang === 'ka';
  const [filterType, setFilterType] = useState<'all' | 'included' | 'engine' | 'errors'>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');

  const filteredResources = resources.filter((r) => {
    if (filterType === 'included' && !r.includedInMainTable) return false;
    if (filterType === 'errors' && r.status !== 'error' && r.status !== 'unsupported') return false;
    if (filterType === 'engine' && !r.isEngineResource && r.ownership !== 'engine' && r.ownership !== 'engine_plugin') {
      return false;
    }
    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      return (
        r.internalPath.toLowerCase().includes(q) ||
        r.archivePath.toLowerCase().includes(q) ||
        r.detectedLanguage.toLowerCase().includes(q) ||
        (r.ownership ?? '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const includedCount = resources.filter((r) => r.includedInMainTable).length;
  const engineCount = resources.filter(
    (r) => r.isEngineResource || r.ownership === 'engine' || r.ownership === 'engine_plugin',
  ).length;
  const errCount = resources.filter((r) => r.status === 'error' || r.status === 'unsupported').length;

  const derivedOutcome: ExtractionOutcome =
    extractionOutcome ??
    ((counts?.validUniqueEntries ?? 0) > 0
      ? 'game_text_extracted'
      : engineCount > 0
        ? 'engine_only_no_game_text'
        : 'no_localization_found');

  const outcomeTone = derivedOutcome === 'game_text_extracted' ? 'info' : 'warning';
  const outcomeTitle =
    derivedOutcome === 'game_text_extracted'
      ? isKa
        ? 'თამაშის ლოკალიზაცია წარმატებით ამოიღო'
        : 'Game localization extracted successfully'
      : derivedOutcome === 'engine_only_no_game_text'
        ? isKa
          ? 'ნაპოვნია მხოლოდ Engine / plugin რესურსები — თარგმნიდან გამორიცხულია'
          : 'Engine / plugin resources discovered — excluded from translation'
        : isKa
          ? 'ლოკალიზაციის რესურსები ვერ მოიძებნა'
          : 'No localization resources found';

  return (
    <ModalShell
      open={isOpen}
      onClose={onClose}
      maxWidth="max-w-5xl"
      icon={<Archive className="h-4 w-4" />}
      title={isKa ? 'ექსტრაქციისა და რესურსების ანგარიში' : 'Extraction & Resource Report'}
      subtitle={
        <span>
          {gameName} · {engine} · {profile} ·{' '}
          <span className="font-medium text-[var(--qg-accent-soft)]">
            {isKa ? 'კულტურა' : 'Culture'}: {selectedCulture ?? 'unknown'}
            {cultureStatus ? ` (${cultureStatus})` : ''}
          </span>
        </span>
      }
      footer={
        <>
          <div className="text-xs text-[var(--qg-text-muted)]">
            {isKa ? 'აღმოჩენილი კულტურები' : 'Detected Cultures'}:{' '}
            <span className="font-mono font-medium text-[var(--qg-text)]">
              {detectedCultures.join(', ') || (isKa ? 'არცერთი' : 'None')}
            </span>
          </div>
          <Button variant="primary" size="sm" onClick={onClose}>
            {isKa ? 'დახურვა' : 'Close Report'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <InlineNotice tone={outcomeTone} title={outcomeTitle}>
          <div className="text-xs">
            {nextRecommendedAction ??
              (derivedOutcome === 'game_text_extracted'
                ? isKa
                  ? `თამაშის ვალიდური სტრიქონები ჩართულია მთავარ ცხრილში (${(counts?.validUniqueEntries ?? 0).toLocaleString()}). ძრავის რესურსები (${engineCount}) გამორიცხულია.`
                  : `Game-owned strings added to the primary queue (${(counts?.validUniqueEntries ?? 0).toLocaleString()}). Engine/plugin resources (${engineCount}) remain excluded.`
                : isKa
                  ? 'შეამოწმეთ QartuUeHelper, AES გასაღები ან გამოტოვებული არქივის რესურსები.'
                  : 'Check QartuUeHelper availability, AES key configuration, or skipped archive resources.')}
          </div>
          {ownershipBreakdown && (
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[var(--qg-text-secondary)]">
              <span>{isKa ? 'თამაშის ჩართული' : 'Game accepted'}: {ownershipBreakdown.gameAccepted.toLocaleString()}</span>
              <span>{isKa ? 'Engine გამორიცხ.' : 'Engine excluded'}: {ownershipBreakdown.engineExcluded.toLocaleString()}</span>
              <span>{isKa ? 'Engine plugin' : 'Engine plugin excl.'}: {ownershipBreakdown.enginePluginExcluded.toLocaleString()}</span>
              <span>{isKa ? '3rd-party plugin' : 'Plugin accepted/excl.'}: {ownershipBreakdown.thirdPartyPluginAccepted}/{ownershipBreakdown.thirdPartyPluginExcluded}</span>
              <span>{isKa ? 'უცნობი' : 'Unknown'}: {ownershipBreakdown.unknownCount}</span>
            </div>
          )}
        </InlineNotice>

        {counts && (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-9">
            {[
              { label: isKa ? 'არქივები' : 'Archives', value: counts.archivesInspected, tone: 'text-[var(--qg-text)]' },
              { label: isKa ? 'LOCRES' : 'LOCRES', value: counts.locresDiscovered, tone: 'text-[var(--qg-accent-soft)]' },
              { label: isKa ? 'დამუშავებული' : 'Parsed', value: counts.locresParsed, tone: 'text-[var(--qg-success)]' },
              { label: 'FText', value: counts.ftextEntries ?? 0, tone: 'text-[var(--qg-accent-soft)]' },
              { label: isKa ? 'უნიკალური' : 'Unique', value: counts.validUniqueEntries, tone: 'text-[var(--qg-success)]' },
              { label: isKa ? 'დუბლიკატი' : 'Duplicates', value: counts.duplicateEntries, tone: 'text-[var(--qg-warning)]' },
              { label: isKa ? 'არავალიდური' : 'Invalid', value: counts.invalidRecords, tone: 'text-[var(--qg-error)]' },
              { label: isKa ? 'შრიფტები' : 'Fonts', value: counts.fontsDiscovered, tone: 'text-[var(--qg-accent)]' },
              { label: isKa ? 'დრო' : 'Elapsed', value: `${counts.elapsedSeconds}s`, tone: 'text-[var(--qg-text-secondary)]' },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2.5 text-center"
              >
                <div className="text-[10px] text-[var(--qg-text-muted)]">{item.label}</div>
                <div className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${item.tone}`}>{item.value}</div>
              </div>
            ))}
          </div>
        )}

        {adaptivePlan && (
          <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[var(--qg-text)]">
                {isKa ? 'ადაპტური Unreal ექსტრაქციის გეგმა' : 'Adaptive Unreal Discovery & Plan'}
              </div>
              <span className="font-mono text-[10px] text-[var(--qg-accent-soft)]">
                {adaptivePlan.ueVersionHint} · {adaptivePlan.primaryStrategy}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
              <div className="rounded-lg border border-[var(--qg-border)]/70 bg-[var(--qg-rail)]/40 px-2.5 py-2">
                <div className="text-[10px] text-[var(--qg-text-muted)]">
                  {isKa ? 'პროექტის ძირი' : 'Project Root'}
                </div>
                <div className="mt-0.5 truncate font-mono font-semibold text-[var(--qg-text)]" title={adaptivePlan.projectRootEvidence.join(', ')}>
                  {adaptivePlan.detectedProjectRoot}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--qg-border)]/70 bg-[var(--qg-rail)]/40 px-2.5 py-2">
                <div className="text-[10px] text-[var(--qg-text-muted)]">
                  {isKa ? 'ჩანაწერი / უნიკალური' : 'Records / Unique Text'}
                </div>
                <div className="mt-0.5 font-mono font-semibold tabular-nums text-[var(--qg-success)]">
                  {adaptivePlan.recordCount.toLocaleString()} / {adaptivePlan.uniqueTextCount.toLocaleString()}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--qg-border)]/70 bg-[var(--qg-rail)]/40 px-2.5 py-2">
                <div className="text-[10px] text-[var(--qg-text-muted)]">
                  {isKa ? 'საქაღალდე vs LocMeta' : 'Folder / LocMeta'}
                </div>
                <div className="mt-0.5 truncate font-mono text-[var(--qg-text-secondary)]">
                  {adaptivePlan.cultureContext.physicalFolderCultures.join(', ') || 'none'} /{' '}
                  {adaptivePlan.cultureContext.locmetaNativeCultures.join(', ') || 'none'}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--qg-border)]/70 bg-[var(--qg-rail)]/40 px-2.5 py-2">
                <div className="text-[10px] text-[var(--qg-text-muted)]">
                  {isKa ? 'სტრატეგიები' : 'Strategies'}
                </div>
                <div className="mt-0.5 truncate font-mono text-[var(--qg-text-secondary)]" title={adaptivePlan.selectedStrategies.join(', ')}>
                  {adaptivePlan.selectedStrategies.join(', ')}
                </div>
              </div>
            </div>
            {adaptivePlan.locmetaAssociations.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10px] text-[var(--qg-text-secondary)]">
                {adaptivePlan.locmetaAssociations.map((lm) => (
                  <span
                    key={lm.internalPath}
                    className={lm.status === 'error' ? 'text-[var(--qg-error)]' : undefined}
                    title={lm.errors?.[0] || lm.headerHex}
                  >
                    {lm.status === 'error'
                      ? `LocMeta (${lm.targetName}) ERROR: ${lm.errors?.[0] || lm.headerHex || 'Failed to parse'}`
                      : `LocMeta v${lm.version} (${lm.targetName}): native=${lm.nativeCulture || 'none'}, compiled=[${lm.compiledCultures.join(', ')}]${lm.isUGC !== undefined ? `, isUGC=${lm.isUGC}` : ''} → ${lm.associatedLocresPaths.length} .locres`}
                  </span>
                ))}
              </div>
            )}
            {adaptivePlan.incompleteCoverageWarning && (
              <div className="mt-2 rounded-lg border border-[var(--qg-warning)]/40 bg-[var(--qg-warning)]/10 px-2.5 py-1.5 text-[11px] text-[var(--qg-warning)]">
                {adaptivePlan.incompleteCoverageWarning}
              </div>
            )}
          </div>
        )}

        {(scanMode || stageTimingsMs || avoidanceMetrics || funnelDiagnostics) && (
          <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3.5 text-[11px]">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[var(--qg-text)]">
                {isKa ? 'სკანირების ფაზები, აცილება და ძაბრი' : 'Scan Telemetry, Avoidance & 17-Point Funnel'}
              </div>
              {scanMode && (
                <span className="font-mono text-[10px] text-[var(--qg-accent-soft)]">
                  mode={scanMode}
                  {detectedMods && detectedMods.length > 0 ? ` · mods=${detectedMods.length}` : ''}
                </span>
              )}
            </div>
            {detectedMods && detectedMods.length > 0 && (
              <div className="mb-2 rounded-lg border border-[var(--qg-warning)]/35 bg-[var(--qg-warning)]/10 px-2.5 py-1.5 font-mono text-[10px] text-[var(--qg-warning)]">
                {detectedMods.map((m) => `${m.path} (${m.detectedScripts.join(',') || m.kind}, ${m.entryCount} entries)`).join(' · ')}
              </div>
            )}
            {stageTimingsMs && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10px] text-[var(--qg-text-secondary)]">
                <span>Total: {(stageTimingsMs.total / 1000).toFixed(2)}s</span>
                <span>Inventory: {stageTimingsMs.inventory}ms</span>
                <span>Loc: {stageTimingsMs.targetedLoc}ms</span>
                <span>Escalation: {stageTimingsMs.adaptiveEscalation}ms</span>
                <span>Fonts: {stageTimingsMs.fonts}ms</span>
                <span>Filter: {stageTimingsMs.languageAndFilter}ms</span>
              </div>
            )}
            {avoidanceMetrics && (
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10px] text-[var(--qg-success)]">
                <span>Pass1 UAssets skipped in Pass2: {avoidanceMetrics.pass2SkippedPass1Uassets}</span>
                <span>Font scans skipped/cached: {avoidanceMetrics.fontScanSkippedOrCached}</span>
                <span>Duplicate ops avoided: {avoidanceMetrics.duplicateOperationsAvoided}</span>
                <span>Cached reused: {avoidanceMetrics.cachedResourcesReused}</span>
              </div>
            )}
            {funnelDiagnostics && (
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-[var(--qg-text-muted)]">
                <span>Containers: {funnelDiagnostics.discoveredContainers}</span>
                <span>Indexed: {funnelDiagnostics.listedArchiveEntries.toLocaleString()}</span>
                <span>LocPaths: {funnelDiagnostics.targetedLocPaths}</span>
                <span>LocMeta: {funnelDiagnostics.locmetaParsed}/{funnelDiagnostics.locmetaFilesFound}</span>
                <span>LocRes: {funnelDiagnostics.locresParsed}/{funnelDiagnostics.locresFilesFound}</span>
                <span>UAsset: {funnelDiagnostics.uassetPackagesParsed}/{funnelDiagnostics.uassetPackagesFound}</span>
                <span>Final Queue: {funnelDiagnostics.finalPrimaryQueueEntries}</span>
              </div>
            )}
          </div>
        )}

        {blueprintDiagnostics && (
          <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3.5">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[var(--qg-text)]">
                {isKa ? 'Blueprint / UEXP ექსტრაქციის დიაგნოსტიკა' : 'Blueprint / UEXP Extraction Diagnostics'}
              </div>
              {blueprintDiagnostics.kismetTextConstantsFound > 0 && (
                <span className="font-mono text-[10px] text-[var(--qg-accent-soft)]">
                  EX_TextConst: {blueprintDiagnostics.kismetTextConstantsFound.toLocaleString()}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {[
                { label: isKa ? 'BP პაკეტები' : 'BP Packages', value: blueprintDiagnostics.blueprintPackagesDiscovered },
                { label: '.uasset ნაპოვნი', value: blueprintDiagnostics.uassetFilesFound },
                { label: '.uexp ნაპოვნი', value: blueprintDiagnostics.uexpFilesFound },
                { label: isKa ? 'დამუშავებული' : 'Parsed', value: blueprintDiagnostics.packagesParsed },
                { label: isKa ? 'ექსპორტები' : 'Exports', value: blueprintDiagnostics.exportsInspected },
                { label: isKa ? 'FText ნაპოვნი' : 'FText Found', value: blueprintDiagnostics.ftextValuesDiscovered },
                { label: isKa ? 'მიღებული' : 'Accepted', value: blueprintDiagnostics.validGameStringsAccepted },
                { label: isKa ? 'უარყოფილი' : 'Rejected', value: blueprintDiagnostics.rejectedCount },
                { label: isKa ? 'დუბლიკატი' : 'Deduplicated', value: blueprintDiagnostics.deduplicatedCount },
                { label: isKa ? 'ვერ გაიხსნა' : 'Failed', value: blueprintDiagnostics.failedPackages.length },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-lg border border-[var(--qg-border)]/70 bg-[var(--qg-rail)]/50 px-2.5 py-2 text-center"
                >
                  <div className="text-[10px] text-[var(--qg-text-muted)]">{stat.label}</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--qg-text)]">
                    {stat.value.toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
            {Object.keys(blueprintDiagnostics.rejectionReasons).length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-[var(--qg-text-secondary)]">
                <span className="text-[var(--qg-text-muted)]">
                  {isKa ? 'უარყოფის მიზეზები:' : 'Rejection reasons:'}
                </span>
                {Object.entries(blueprintDiagnostics.rejectionReasons).map(([reason, count]) => (
                  <span key={reason}>
                    {reason}: {count.toLocaleString()}
                  </span>
                ))}
              </div>
            )}
            {blueprintDiagnostics.failedPackages.length > 0 && (
              <div className="mt-2.5 rounded-lg border border-[var(--qg-error)]/30 bg-[var(--qg-error)]/5 p-2.5">
                <div className="mb-1 text-[10px] font-medium text-[var(--qg-error)]">
                  {isKa ? 'პაკეტები, რომლებიც ვერ დამუშავდა:' : 'Resources that could not be parsed:'}
                </div>
                <ul className="max-h-32 space-y-0.5 overflow-y-auto font-mono text-[10px] text-[var(--qg-text-secondary)]">
                  {blueprintDiagnostics.failedPackages.slice(0, 50).map((fp) => (
                    <li key={fp.path} className="truncate" title={`${fp.path}: ${fp.reason}`}>
                      {fp.path} — {fp.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl
            value={filterType}
            onChange={setFilterType}
            options={[
              { id: 'all', label: isKa ? 'ყველა' : 'All', count: resources.length },
              { id: 'included', label: isKa ? 'ჩართული' : 'Included', count: includedCount },
              { id: 'engine', label: isKa ? 'ძრავის' : 'Engine / Plugin', count: engineCount },
              { id: 'errors', label: isKa ? 'შეცდომები' : 'Errors', count: errCount },
            ]}
          />
          <SearchInput
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            onClear={() => setSearchTerm('')}
            placeholder={isKa ? 'ძებნა გზით ან არქივით...' : 'Search path or archive...'}
            className="w-full sm:w-64"
          />
        </div>

        {filteredResources.length === 0 ? (
          <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] py-12 text-center text-xs text-[var(--qg-text-muted)]">
            {isKa ? 'რესურსები ვერ მოიძებნა ამ ფილტრით.' : 'No resources match the selected filter.'}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
            <table className="w-full text-left text-xs text-[var(--qg-text-secondary)]">
              <thead className="border-b border-[var(--qg-border)] bg-[var(--qg-rail)] text-[11px] font-medium text-[var(--qg-text-muted)]">
                <tr>
                  <th className="px-4 py-2.5">{isKa ? 'არქივი / წყარო' : 'Archive / Source'}</th>
                  <th className="px-4 py-2.5">{isKa ? 'შიდა გზა' : 'Internal Path'}</th>
                  <th className="px-4 py-2.5">{isKa ? 'კულტურა / ტიპი' : 'Culture / Owner'}</th>
                  <th className="px-4 py-2.5">{isKa ? 'პარსერი' : 'Parser'}</th>
                  <th className="px-3 py-2.5 text-right">{isKa ? 'ნაპოვნია' : 'Raw'}</th>
                  <th className="px-3 py-2.5 text-right">{isKa ? 'ვალიდური' : 'Valid'}</th>
                  <th className="px-3 py-2.5 text-right">{isKa ? 'დუბლ.' : 'Dup'}</th>
                  <th className="px-4 py-2.5 text-right">{isKa ? 'სტატუსი' : 'Status'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--qg-border)]/70">
                {filteredResources.map((res) => (
                  <tr key={res.id} className="transition-colors hover:bg-[var(--qg-surface)]">
                    <td className="max-w-[170px] truncate px-4 py-2.5 font-medium text-[var(--qg-text)]" title={res.archivePath}>
                      {res.archivePath}
                    </td>
                    <td className="max-w-[260px] truncate px-4 py-2.5 font-mono text-[11px]" title={res.internalPath}>
                      {res.internalPath}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] whitespace-nowrap">
                      <span className="text-[var(--qg-accent-soft)]">{res.detectedLanguage}</span>
                      {(res.ownership === 'engine_plugin' || res.ownership === 'engine' || res.isEngineResource) && (
                        <span className="ml-1.5 text-[10px] text-[var(--qg-text-muted)]">
                          · {res.ownership === 'engine_plugin' ? 'Engine Plugin' : 'Engine'}
                        </span>
                      )}
                      {res.ownership === 'third_party_plugin' && (
                        <span className="ml-1.5 text-[10px] text-[var(--qg-accent)]">· Plugin</span>
                      )}
                      {res.isModResource && (
                        <span className="ml-1.5 text-[10px] text-[var(--qg-accent)]">· Mod</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-[var(--qg-text-muted)]">{res.parserUsed}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{res.rawEntriesFound}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[var(--qg-success)]">
                      {res.validEntriesCount}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--qg-warning)]">
                      {res.duplicateCount}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {res.includedInMainTable ? (
                        <StatusText tone="success" icon={<CheckCircle2 className="h-3.5 w-3.5" />} className="justify-end text-[11px]">
                          {isKa ? 'ჩართული' : 'Included'}
                        </StatusText>
                      ) : res.status === 'parsed' ? (
                        <StatusText tone="neutral" className="justify-end text-[11px]">
                          {isKa ? 'გამოტოვებული' : 'Skipped'}
                        </StatusText>
                      ) : (
                        <span title={res.errors[0] || res.warnings[0] || res.status}>
                          <StatusText tone="error" icon={<XCircle className="h-3.5 w-3.5" />} className="justify-end text-[11px]">
                            {res.status}
                          </StatusText>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {warnings.length > 0 && (
          <InlineNotice
            tone="warning"
            title={isKa ? 'ექსტრაქციის გაფრთხილებები' : 'Extraction Warnings & Notes'}
          >
            <ul className="mt-1 list-inside list-disc space-y-0.5 text-[11px]">
              {warnings.slice(0, 15).map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </InlineNotice>
        )}
      </div>
    </ModalShell>
  );
}
