import { useEffect, useState } from 'react';
import { Archive, FileSearch, Mic, Type } from 'lucide-react';
import type {
  AudioAsset,
  GameFontAsset,
  GameProject,
  InterfaceLang,
  NavSection,
  ResourceFingerprint,
  SubtitleCue,
  ToolRegistryEntry,
  TranslationEntry,
  UserFontItem,
} from '../shared/types';
import { ArchiveExplorerView, type ArchiveImportPayload } from './ArchiveExplorerView';
import { FontsView } from './FontsView';
import { AudioView } from './AudioView';
import { EmptyState, InlineNotice, PageHeader, Panel, SegmentedControl } from '../components/ui/Primitives';

export type ResourceTab = 'archives' | 'fonts' | 'audio' | 'inspect';

interface ResourcesViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  activeTab: ResourceTab;
  onTabChange: (tab: ResourceTab) => void;
  tools: ToolRegistryEntry[];
  activeProject: GameProject | null;
  entries: TranslationEntry[];
  fonts: GameFontAsset[];
  userFonts: UserFontItem[];
  audioAssets: AudioAsset[];
  subtitles: SubtitleCue[];
  initialArchivePath: string | null;
  onInitialArchiveHandled: () => void;
  onToolsChange: (tools: ToolRegistryEntry[]) => void;
  onNavigate: (section: NavSection) => void;
  onImportedFromArchive: (payload: ArchiveImportPayload) => void;
  onSaveFontAssignments: (
    assignments: Record<string, string | null>,
    noReplacementNeededOverrides?: Record<string, boolean>,
  ) => Promise<void> | void;
  onScanGameFonts?: (projectId: string) => Promise<void> | void;
  onImportUserFonts: (
    files?: File[],
  ) => Promise<{ importedCount: number; skippedDuplicates: string[]; rejected: Array<{ fileName: string; reason: string }> }>;
  onUserFontInstalled?: (font: UserFontItem) => void;
  onRenameUserFont: (fontId: string, newName: string) => Promise<void> | void;
  onUpdateUserFontLicense?: (fontId: string, license: string, redistributable: boolean) => Promise<void> | void;
  onDeleteUserFont: (fontId: string) => Promise<void> | void;
  globalFontUsage?: Record<string, { totalAssignments: number; projects: Array<{ projectId: string; projectName: string; count: number }> }>;
  onUpdateAudio: (id: string, patch: Partial<AudioAsset>) => void;
  onReplaceSubtitles: (next: SubtitleCue[]) => void;
}

export function ResourcesView(props: ResourcesViewProps) {
  const { lang, isDesktop, activeTab, onTabChange, activeProject, entries, fonts, audioAssets } = props;
  const isKa = lang === 'ka';
  const [fingerprints, setFingerprints] = useState<ResourceFingerprint[]>([]);

  useEffect(() => {
    let cancelled = false;
    if (!isDesktop || !window.qartuAPI?.dbGetResourceFingerprints || !activeProject?.id) {
      setFingerprints([]);
      return;
    }
    void window.qartuAPI.dbGetResourceFingerprints(activeProject.id).then((list) => {
      if (!cancelled) setFingerprints(list);
    });
    return () => {
      cancelled = true;
    };
  }, [isDesktop, activeProject?.id]);

  const report = activeProject?.extractionReport;

  const tabOptions = [
    {
      id: 'archives' as const,
      label: isKa ? 'არქივების მკვლევარი' : 'Archive Explorer',
      icon: <Archive className="h-3.5 w-3.5" />,
    },
    {
      id: 'fonts' as const,
      label: isKa ? 'ფონტების მენეჯერი' : 'Font Manager',
      icon: <Type className="h-3.5 w-3.5" />,
    },
    {
      id: 'audio' as const,
      label: isKa ? 'აუდიო და სუბტიტრები' : 'Audio & Subtitles',
      icon: <Mic className="h-3.5 w-3.5" />,
    },
    {
      id: 'inspect' as const,
      label: isKa ? 'რესურსების ინსპექცია' : 'Resource Inspection',
      icon: <FileSearch className="h-3.5 w-3.5" />,
    },
  ];

  return (
    <div className="flex min-h-full flex-col">
      <div className="border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-6 py-2.5">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-4 overflow-x-auto">
          <SegmentedControl options={tabOptions} value={activeTab} onChange={onTabChange} />
        </div>
      </div>

      <div className="flex-1">
        {activeTab === 'archives' && (
          <ArchiveExplorerView
            lang={lang}
            isDesktop={isDesktop}
            tools={props.tools}
            activeProject={activeProject}
            initialArchivePath={props.initialArchivePath}
            onInitialArchiveHandled={props.onInitialArchiveHandled}
            onToolsChange={props.onToolsChange}
            onNavigate={props.onNavigate}
            onImportedFromArchive={props.onImportedFromArchive}
          />
        )}
        {activeTab === 'fonts' && (
          <FontsView
            lang={lang}
            isDesktop={isDesktop}
            project={activeProject}
            fonts={fonts}
            userFonts={props.userFonts}
            globalFontUsage={props.globalFontUsage}
            entries={entries}
            onSaveFontAssignments={props.onSaveFontAssignments}
            onScanGameFonts={props.onScanGameFonts}
            onImportUserFonts={props.onImportUserFonts}
            onUserFontInstalled={props.onUserFontInstalled}
            onRenameUserFont={props.onRenameUserFont}
            onUpdateUserFontLicense={props.onUpdateUserFontLicense}
            onDeleteUserFont={props.onDeleteUserFont}
          />
        )}
        {activeTab === 'audio' && (
          <AudioView
            lang={lang}
            isDesktop={isDesktop}
            project={activeProject}
            audioAssets={audioAssets}
            subtitles={props.subtitles}
            onUpdateAudio={props.onUpdateAudio}
            onReplaceSubtitles={props.onReplaceSubtitles}
          />
        )}
        {activeTab === 'inspect' && (
          <div className="mx-auto max-w-[1280px] space-y-6 p-6 lg:p-8">
            <PageHeader
              title={isKa ? 'რესურსების ინსპექცია და ანგარიში' : 'Resource Inspection & Integrity'}
              subtitle={
                activeProject
                  ? `${activeProject.name} · ${activeProject.engine} ${activeProject.engineVersion}`.trim()
                  : isKa
                    ? 'აირჩიეთ პროექტი ამოღებული რესურსების სანახავად.'
                    : 'Select a project to inspect extracted localization resources and SHA-256 fingerprints.'
              }
            />

            {!activeProject ? (
              <EmptyState
                icon={<FileSearch className="h-5 w-5" />}
                title={isKa ? 'აქტიური პროექტი არ არის არჩეული' : 'No active project selected'}
                description={
                  isKa
                    ? 'გახსენით პროექტი ბიბლიოთეკიდან ამოღების ანგარიშისა და SHA-256 ჰეშების სანახავად.'
                    : 'Open a project from the library to inspect extraction diagnostics and SHA-256 resource fingerprints.'
                }
              />
            ) : (
              <>
                <Panel className="overflow-hidden">
                  <div className="grid divide-y divide-[var(--qg-border)] sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
                    <div className="p-4">
                      <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--qg-text-muted)]">
                        {isKa ? 'ამოღებული სტრიქონები' : 'Extracted Strings'}
                      </div>
                      <div className="mt-1 font-mono text-2xl font-semibold text-[var(--qg-text)] tabular-nums">
                        {entries.length.toLocaleString()}
                      </div>
                    </div>
                    <div className="p-4">
                      <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--qg-text-muted)]">
                        {isKa ? 'ფონტები' : 'Font Assets'}
                      </div>
                      <div className="mt-1 font-mono text-2xl font-semibold text-[var(--qg-text)] tabular-nums">
                        {fonts.length.toLocaleString()}
                      </div>
                    </div>
                    <div className="p-4">
                      <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--qg-text-muted)]">
                        {isKa ? 'აუდიო რესურსები' : 'Audio Assets'}
                      </div>
                      <div className="mt-1 font-mono text-2xl font-semibold text-[var(--qg-text)] tabular-nums">
                        {audioAssets.length.toLocaleString()}
                      </div>
                    </div>
                    <div className="p-4">
                      <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--qg-text-muted)]">
                        {isKa ? 'შენახული ჰეშები (SHA-256)' : 'Stored Fingerprints'}
                      </div>
                      <div className="mt-1 font-mono text-2xl font-semibold text-[var(--qg-text)] tabular-nums">
                        {fingerprints.length.toLocaleString()}
                      </div>
                    </div>
                  </div>
                </Panel>

                <Panel className="space-y-4 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-[var(--qg-text)]">
                      {isKa ? 'ამოღების ანგარიში და შენიშვნები' : 'Extraction Report & Diagnostics'}
                    </h2>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--qg-text-secondary)]">
                      <span>
                        {isKa ? 'ტექსტური რესურსები' : 'Text assets'}:{' '}
                        <span className="font-mono font-semibold text-[var(--qg-text)] tabular-nums">
                          {report?.extractedTextAssets ?? 0}
                        </span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {isKa ? 'ფონტები' : 'Fonts'}:{' '}
                        <span className="font-mono font-semibold text-[var(--qg-text)] tabular-nums">
                          {report?.extractedFonts ?? 0}
                        </span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {isKa ? 'ამოუღებელი' : 'Skipped'}:{' '}
                        <span className="font-mono font-semibold text-[var(--qg-text)] tabular-nums">
                          {report?.supportedNotExtracted ?? 0}
                        </span>
                      </span>
                    </div>
                  </div>

                  {report?.encryptedArchives?.length ? (
                    <InlineNotice tone="warning">
                      {isKa ? 'დაშიფრული არქივები: ' : 'Encrypted archives: '}
                      {report.encryptedArchives.join(', ')}
                    </InlineNotice>
                  ) : null}

                  {report?.unsupportedFormats?.length ? (
                    <div className="text-xs text-[var(--qg-text-muted)]">
                      {isKa ? 'მხარდაჭერის გარეშე ფორმატები: ' : 'Unsupported formats: '}
                      <span className="text-[var(--qg-text-secondary)]">{report.unsupportedFormats.join(', ')}</span>
                    </div>
                  ) : null}

                  {report?.notes && report.notes.length > 0 && (
                    <div className="max-h-60 space-y-1 overflow-y-auto rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 font-mono text-[11px] text-[var(--qg-text-secondary)]">
                      {report.notes.map((note, idx) => (
                        <div key={`${idx}-${note.slice(0, 12)}`}>{note}</div>
                      ))}
                    </div>
                  )}
                </Panel>

                <Panel className="space-y-3 p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-[var(--qg-text)]">
                      {isKa ? 'რესურსების SHA-256 ანაბეჭდები (განახლების შედარებისთვის)' : 'Resource SHA-256 Fingerprints (Update Diff Baseline)'}
                    </h2>
                    <span className="font-mono text-xs text-[var(--qg-text-muted)] tabular-nums">
                      {fingerprints.length.toLocaleString()}
                    </span>
                  </div>
                  {fingerprints.length === 0 ? (
                    <p className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4 text-xs text-[var(--qg-text-muted)]">
                      {isKa
                        ? 'ანაბეჭდები ჯერ არ არის შენახული. ისინი ავტომატურად გენერირდება დესკტოპ სკანირებისას.'
                        : 'No stored resource fingerprints yet. Generated automatically during desktop archive extraction.'}
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--qg-border)] rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
                      {fingerprints.slice(0, 100).map((fp) => (
                        <div key={fp.internalPath} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
                          <div className="min-w-0 flex-1 truncate font-mono text-[var(--qg-text)]">{fp.internalPath}</div>
                          <div className="flex items-center gap-3 font-mono text-[11px] text-[var(--qg-text-muted)] tabular-nums">
                            <span>{(fp.sizeBytes / 1024).toFixed(1)} KB</span>
                            <span>{fp.sha256 ? fp.sha256.slice(0, 12) : 'no-hash'}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Panel>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
