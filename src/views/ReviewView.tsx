import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  GitCompare,
  PackageCheck,
  ShieldCheck,
  Type,
} from 'lucide-react';
import type {
  BuildHistoryEntry,
  GameFontAsset,
  GameProject,
  GlossaryTerm,
  InterfaceLang,
  NavSection,
  TranslationEntry,
} from '../shared/types';
import { detectConflictingTranslations } from '../shared/georgianQuality';
import {
  Button,
  EmptyState,
  PageHeader,
  Panel,
  SearchInput,
  SegmentedControl,
  StatusText,
} from '../components/ui/Primitives';

interface ReviewViewProps {
  lang: InterfaceLang;
  project: GameProject | null;
  entries: TranslationEntry[];
  fonts: GameFontAsset[];
  glossary: GlossaryTerm[];
  builds: BuildHistoryEntry[];
  onJumpToEntry: (entryId: string) => void;
  onNavigate: (section: NavSection) => void;
  onOpenWizard: () => void;
}

type IssueBucket = 'all' | 'errors' | 'warnings' | 'missing' | 'glossary' | 'conflicts' | 'review';

interface ReviewIssueRow {
  id: string;
  entryId?: string;
  bucket: Exclude<IssueBucket, 'all'>;
  severity: 'error' | 'warning' | 'info';
  keyLabel: string;
  filePath: string;
  categoryLabel: string;
  sourceText: string;
  translatedText: string;
  message: string;
  actionTarget: 'editor' | 'fonts' | 'build';
}

export function ReviewView({
  lang,
  project,
  entries,
  fonts,
  glossary,
  builds,
  onJumpToEntry,
  onNavigate,
  onOpenWizard,
}: ReviewViewProps) {
  const isKa = lang === 'ka';
  const [bucket, setBucket] = useState<IssueBucket>('all');
  const [query, setQuery] = useState('');

  const { issues, counts } = useMemo(() => {
    const list: ReviewIssueRow[] = [];
    const conflicts = detectConflictingTranslations(entries);
    const conflictSources = new Set(conflicts.map((c) => c.normalizedSource));

    for (const entry of entries) {
      const hasError = entry.validationWarnings.some((w) => w.severity === 'error');
      const hasGlossary = entry.validationWarnings.some((w) => w.code === 'glossary_mismatch');
      const hasWarning = entry.validationWarnings.some((w) => w.severity === 'warning');
      const isConflict =
        entry.translatedText.trim().length > 0 && conflictSources.has(entry.sourceText.trim().toLowerCase());

      if (hasError) {
        const firstErr = entry.validationWarnings.find((w) => w.severity === 'error')!;
        list.push({
          id: `err_${entry.id}`,
          entryId: entry.id,
          bucket: 'errors',
          severity: 'error',
          keyLabel: entry.sourceKey || entry.id,
          filePath: entry.filePath,
          categoryLabel: isKa ? 'ცვლადი / ფორმატი' : 'Placeholder / Format',
          sourceText: entry.sourceText,
          translatedText: entry.translatedText,
          message: isKa ? firstErr.messageKa : firstErr.messageEn,
          actionTarget: 'editor',
        });
      }

      if (hasGlossary) {
        const gl = entry.validationWarnings.find((w) => w.code === 'glossary_mismatch')!;
        list.push({
          id: `gl_${entry.id}`,
          entryId: entry.id,
          bucket: 'glossary',
          severity: 'warning',
          keyLabel: entry.sourceKey || entry.id,
          filePath: entry.filePath,
          categoryLabel: isKa ? 'გლოსარიუმი' : 'Glossary Mismatch',
          sourceText: entry.sourceText,
          translatedText: entry.translatedText,
          message: isKa ? gl.messageKa : gl.messageEn,
          actionTarget: 'editor',
        });
      } else if (hasWarning) {
        const warn = entry.validationWarnings.find((w) => w.severity === 'warning')!;
        list.push({
          id: `warn_${entry.id}`,
          entryId: entry.id,
          bucket: 'warnings',
          severity: 'warning',
          keyLabel: entry.sourceKey || entry.id,
          filePath: entry.filePath,
          categoryLabel: isKa ? 'ხარისხის გაფრთხილება' : 'Quality Warning',
          sourceText: entry.sourceText,
          translatedText: entry.translatedText,
          message: isKa ? warn.messageKa : warn.messageEn,
          actionTarget: 'editor',
        });
      }

      if (isConflict) {
        const conflictRec = conflicts.find((c) => c.normalizedSource === entry.sourceText.trim().toLowerCase());
        list.push({
          id: `conf_${entry.id}`,
          entryId: entry.id,
          bucket: 'conflicts',
          severity: 'warning',
          keyLabel: entry.sourceKey || entry.id,
          filePath: entry.filePath,
          categoryLabel: isKa ? 'განსხვავებული თარგმანი' : 'Inconsistent Translation',
          sourceText: entry.sourceText,
          translatedText: entry.translatedText,
          message: isKa
            ? `${conflictRec?.variants.length ?? 2} განსხვავებული თარგმანი ერთსა და იმავე წყაროზე.`
            : `${conflictRec?.variants.length ?? 2} differing translations exist for this identical source line.`,
          actionTarget: 'editor',
        });
      }

      if (entry.status === 'untranslated' || !entry.translatedText.trim()) {
        list.push({
          id: `miss_${entry.id}`,
          entryId: entry.id,
          bucket: 'missing',
          severity: 'info',
          keyLabel: entry.sourceKey || entry.id,
          filePath: entry.filePath,
          categoryLabel: isKa ? 'უთარგმნელი' : 'Untranslated',
          sourceText: entry.sourceText,
          translatedText: '',
          message: isKa ? 'თარგმანი ჯერ არ არის შეყვანილი.' : 'No Georgian translation entered yet.',
          actionTarget: 'editor',
        });
      } else if (entry.status === 'needs_review' || entry.status === 'ai_draft' || entry.reviewSuggestion?.hasIssue) {
        list.push({
          id: `rev_${entry.id}`,
          entryId: entry.id,
          bucket: 'review',
          severity: 'info',
          keyLabel: entry.sourceKey || entry.id,
          filePath: entry.filePath,
          categoryLabel: isKa ? 'გადასამოწმებელი' : 'Needs Review',
          sourceText: entry.sourceText,
          translatedText: entry.translatedText,
          message:
            entry.reviewSuggestion?.warnings?.[0] ||
            (isKa ? 'მონიშნულია საბოლოო რედაქტირებისთვის.' : 'Flagged for human verification before build.'),
          actionTarget: 'editor',
        });
      }
    }

    const bucketCounts: Record<IssueBucket, number> = {
      all: list.length,
      errors: list.filter((i) => i.bucket === 'errors').length,
      warnings: list.filter((i) => i.bucket === 'warnings').length,
      glossary: list.filter((i) => i.bucket === 'glossary').length,
      conflicts: list.filter((i) => i.bucket === 'conflicts').length,
      missing: list.filter((i) => i.bucket === 'missing').length,
      review: list.filter((i) => i.bucket === 'review').length,
    };

    return { issues: list, counts: bucketCounts };
  }, [entries, isKa]);

  const unreplacedFonts = fonts.filter((f) => !f.hasGeorgianGlyphs && !f.replacementFontId);
  const latestBuild = builds[0] ?? null;

  const filteredIssues = useMemo(() => {
    const q = query.trim().toLowerCase();
    return issues
      .filter((item) => {
        if (bucket !== 'all' && item.bucket !== bucket) return false;
        if (!q) return true;
        return (
          item.keyLabel.toLowerCase().includes(q) ||
          item.sourceText.toLowerCase().includes(q) ||
          item.translatedText.toLowerCase().includes(q) ||
          item.message.toLowerCase().includes(q)
        );
      })
      .slice(0, 250);
  }, [issues, bucket, query]);

  if (!project) {
    return (
      <div className="mx-auto max-w-[1200px] p-6 lg:p-8">
        <EmptyState
          icon={<ShieldCheck className="h-6 w-6" />}
          title={isKa ? 'შემოწმებისთვის აირჩიეთ პროექტი' : 'Select a Game Project to Run QA Review'}
          description={
            isKa
              ? 'ხარისხის შემოწმება აანალიზებს ტექსტურ ცვლადებს, გლოსარიუმს, კონფლიქტებს, ფონტებს და პაჩის მზადყოფნას.'
              : 'Review QA audits placeholders, ICU variables, glossary consistency, conflicts, fonts, and patch culture readiness.'
          }
          action={
            <Button variant="primary" onClick={onOpenWizard}>
              {isKa ? 'თამაშის დამატება' : 'Add Game'}
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="qg-fade-in mx-auto max-w-[1360px] space-y-5 p-6 lg:p-8">
      <PageHeader
        title={isKa ? 'ხარისხის შემოწმება და მზადყოფნა' : 'Review & Quality Assurance'}
        subtitle={
          isKa
            ? `${project.name} · ბილდამდე ცვლადების, გლოსარიუმის, დუბლიკატ-კონფლიქტებისა და ფონტების სრული შემოწმება.`
            : `${project.name} · Pre-build audit of placeholders, glossary terms, translation conflicts, and font readiness.`
        }
        actions={
          <Button
            variant="primary"
            size="sm"
            leftIcon={<PackageCheck className="h-3.5 w-3.5" />}
            onClick={() => onNavigate('build')}
          >
            {isKa ? 'ბილდის ცენტრი' : 'Go to Build'}
          </Button>
        }
      />

      {/* Top Readiness Strip */}
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <Panel className="p-4">
          <div className="text-[11px] font-medium text-[var(--qg-text-muted)]">
            {isKa ? 'კრიტიკული შეცდომები' : 'Blocking Token Errors'}
          </div>
          <div
            className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
              counts.errors > 0 ? 'text-[var(--qg-error)]' : 'text-[var(--qg-success)]'
            }`}
          >
            {counts.errors}
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="text-[11px] font-medium text-[var(--qg-text-muted)]">
            {isKa ? 'კონფლიქტები და გლოსარიუმი' : 'Conflicts & Glossary'}
          </div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[var(--qg-warning)]">
            {counts.conflicts + counts.glossary}
          </div>
        </Panel>

        <Panel className="flex items-center justify-between gap-3 p-4">
          <div>
            <div className="text-[11px] font-medium text-[var(--qg-text-muted)]">
              {isKa ? 'ფონტების სტატუსი' : 'Font Readiness'}
            </div>
            <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-[var(--qg-text)]">
              {unreplacedFonts.length === 0
                ? isKa
                  ? 'ყველა მზადაა'
                  : 'All Ready'
                : isKa
                  ? `${unreplacedFonts.length} ჩასანაცვლებელი`
                  : `${unreplacedFonts.length} unreplaced`}
            </div>
          </div>
          <Button variant="secondary" size="xs" leftIcon={<Type className="h-3 w-3" />} onClick={() => onNavigate('fonts')}>
            {isKa ? 'ფონტები' : 'Fonts'}
          </Button>
        </Panel>

        <Panel className="flex items-center justify-between gap-3 p-4">
          <div>
            <div className="text-[11px] font-medium text-[var(--qg-text-muted)]">
              {isKa ? 'კულტურის და პაჩის შემოწმება' : 'Culture & Build Check'}
            </div>
            <div className="mt-1 font-mono text-sm font-semibold text-[var(--qg-text)]">
              {latestBuild?.localizationDiagnosis?.status === 'validated'
                ? isKa
                  ? 'დადასტურებულია'
                  : 'Validated'
                : latestBuild
                  ? latestBuild.status
                  : isKa
                    ? 'ჯერ არ აგებულა'
                    : 'No build yet'}
            </div>
          </div>
          <Button variant="secondary" size="xs" onClick={() => onNavigate('build')}>
            {isKa ? 'შემოწმება' : 'Inspect'}
          </Button>
        </Panel>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          value={bucket}
          onChange={setBucket}
          options={[
            { id: 'all', label: isKa ? 'ყველა' : 'All', count: counts.all },
            { id: 'errors', label: isKa ? 'შეცდომები' : 'Errors', count: counts.errors },
            { id: 'warnings', label: isKa ? 'გაფრთხ.' : 'Warnings', count: counts.warnings },
            { id: 'glossary', label: isKa ? 'გლოსარიუმი' : 'Glossary', count: counts.glossary },
            { id: 'conflicts', label: isKa ? 'კონფლიქტები' : 'Conflicts', count: counts.conflicts },
            { id: 'review', label: isKa ? 'გადასამოწმ.' : 'Review', count: counts.review },
            { id: 'missing', label: isKa ? 'უთარგმნელი' : 'Missing', count: counts.missing },
          ]}
        />

        <SearchInput
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onClear={() => setQuery('')}
          placeholder={isKa ? 'ძებნა გასაღებით ან ტექსტით…' : 'Filter issues by key or text…'}
          className="w-64"
        />
      </div>

      {/* Issue Queue Table */}
      {filteredIssues.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="h-6 w-6 text-[var(--qg-success)]" />}
          title={
            issues.length === 0
              ? isKa
                ? 'ყველა შემოწმება სუფთაა!'
                : 'No QA Issues Found'
              : isKa
                ? 'ამ კატეგორიაში პრობლემა არ მოიძებნა'
                : 'No Issues in Selected Category'
          }
          description={
            isKa
              ? `შემოწმდა ${entries.length.toLocaleString()} სტრიქონი და ${glossary.length} გლოსარიუმის ტერმინი.`
              : `Audited ${entries.length.toLocaleString()} localization entries and ${glossary.length} glossary terms.`
          }
        />
      ) : (
        <Panel className="overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--qg-border)] bg-[var(--qg-rail)] text-[11px] font-medium text-[var(--qg-text-muted)]">
              <tr>
                <th className="w-36 px-4 py-2.5">{isKa ? 'კატეგორია' : 'Category'}</th>
                <th className="w-44 px-4 py-2.5">{isKa ? 'გასაღები / ფაილი' : 'Key / Source'}</th>
                <th className="px-4 py-2.5">{isKa ? 'ორიგინალი და თარგმანი' : 'Source & Translation'}</th>
                <th className="px-4 py-2.5">{isKa ? 'შენიშვნა' : 'Diagnostic'}</th>
                <th className="w-28 px-4 py-2.5 text-right">{isKa ? 'მოქმ.' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--qg-border)]">
              {filteredIssues.map((item) => (
                <tr key={item.id} className="align-top hover:bg-[var(--qg-elevated)]/60">
                  <td className="px-4 py-3">
                    <StatusText
                      tone={item.severity === 'error' ? 'error' : item.severity === 'warning' ? 'warning' : 'neutral'}
                      icon={
                        item.severity === 'error' ? (
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        ) : item.bucket === 'conflicts' ? (
                          <GitCompare className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        )
                      }
                    >
                      {item.categoryLabel}
                    </StatusText>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px]">
                    <div className="max-w-[170px] truncate text-[var(--qg-text)]" title={item.keyLabel}>
                      {item.keyLabel}
                    </div>
                    <div className="max-w-[170px] truncate text-[10px] text-[var(--qg-text-muted)]" title={item.filePath}>
                      {item.filePath}
                    </div>
                  </td>
                  <td className="max-w-md px-4 py-3 space-y-1">
                    <div className="line-clamp-2 text-[var(--qg-text-secondary)]">{item.sourceText}</div>
                    {item.translatedText && (
                      <div className="line-clamp-2 text-[var(--qg-text)]">{item.translatedText}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[var(--qg-text-secondary)]">{item.message}</td>
                  <td className="px-4 py-3 text-right">
                    {item.entryId && (
                      <Button
                        size="xs"
                        variant="secondary"
                        rightIcon={<ArrowUpRight className="h-3 w-3" />}
                        onClick={() => onJumpToEntry(item.entryId!)}
                      >
                        {isKa ? 'გახსნა' : 'Fix'}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {issues.length > 250 && (
            <div className="border-t border-[var(--qg-border)] bg-[var(--qg-rail)] px-4 py-2 text-[11px] text-[var(--qg-text-muted)]">
              {isKa
                ? `ნაჩვენებია პირველი 250 ჩანაწერი (სულ ${issues.length.toLocaleString()}). გამოიყენეთ ძებნა ან ფილტრი.`
                : `Showing top 250 issues of ${issues.length.toLocaleString()}. Use filter or search to narrow results.`}
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
