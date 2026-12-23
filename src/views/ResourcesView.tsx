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
  onSaveFontAssignments: (assignments: Record<string, string | null>) => Promise<void> | void;
  onScanGameFonts?: (projectId: string) => Promise<void> | void;
  onImportUserFonts: (
    files?: File[],
  ) => Promise<{ importedCount: number; skippedDuplicates: string[]; rejected: Array<{ fileName: string; reason: string }> }>;
  onRenameUserFont: (fontId: string, newName: string) => Promise<void> | void;
  onUpdateUserFontLicense?: (fontId: string, license: string, redistributable: boolean) => Promise<void> | void;
  onDeleteUserFont: (fontId: string) => Promise<void> | void;
  onUpdateAudio: (id: string, patch: Partial<AudioAsset>) => void;
  onReplaceSubtitles: (next: SubtitleCue[]) => void;
}

const TABS: Array<{ id: ResourceTab; icon: React.ComponentType<{ className?: string }>; ka: string; en: string }> = [
  { id: 'archives', icon: Archive, ka: 'არქივების მკვლევარი', en: 'Archive Explorer' },
  { id: 'fonts', icon: Type, ka: 'ფონტების მენეჯერი', en: 'Font Manager' },
  { id: 'audio', icon: Mic, ka: 'აუდიო და სუბტიტრები', en: 'Audio & Subtitles' },
  { id: 'inspect', icon: FileSearch, ka: 'რესურსების ინსპექცია', en: 'Resource Inspection' },
];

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

  return (
    <div className="flex min-h-full flex-col">
      <div className="border-b border-[var(--qg-border)] bg-[var(--qg-canvas)] px-6">
        <div className="mx-auto flex max-w-[1280px] items-center gap-1 overflow-x-auto py-2">
          {TABS.map(({ id, icon: Icon, ka, en }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                onClick={() => onTabChange(id)}
                className={`flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[var(--qg-surface)] text-[var(--qg-accent)]'
                    : 'text-slate-400 hover:bg-[var(--qg-rail)] hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{isKa ? ka : en}</span>
              </button>
            );
          })}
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
            entries={entries}
            onSaveFontAssignments={props.onSaveFontAssignments}
            onScanGameFonts={props.onScanGameFonts}
            onImportUserFonts={props.onImportUserFonts}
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
            <div>
              <h1 className="text-2xl font-bold text-white">
                {isKa ? 'რესურსების ინსპექცია და ანგარიში' : 'Resource Inspection & Integrity'}
              </h1>
              <p className="mt-1 text-xs text-slate-400">
                {activeProject
                  ? `${activeProject.name} · ${activeProject.engine} ${activeProject.engineVersion}`.trim()
                  : isKa
                    ? 'აირჩიეთ პროექტი ამოღებული რესურსების სანახავად.'
                    : 'Select a project to inspect extracted localization resources and SHA-256 fingerprints.'}
              </p>
            </div>

            {!activeProject ? (
              <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-8 text-center text-xs text-slate-400">
                {isKa ? 'აქტიური პროექტი არ არის არჩეული.' : 'No active project selected.'}
              </div>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-4">
                    <div className="text-[11px] uppercase tracking-wide text-slate-400">
                      {isKa ? 'ამოღებული სტრიქონები' : 'Extracted Strings'}
                    </div>
                    <div className="mt-1.5 font-mono text-2xl font-bold text-white tabular-nums">
                      {entries.length.toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-4">
                    <div className="text-[11px] uppercase tracking-wide text-slate-400">
                      {isKa ? 'ფონტები' : 'Font Assets'}
                    </div>
                    <div className="mt-1.5 font-mono text-2xl font-bold text-white tabular-nums">
                      {fonts.length.toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-4">
                    <div className="text-[11px] uppercase tracking-wide text-slate-400">
                      {isKa ? 'აუდიო რესურსები' : 'Audio Assets'}
                    </div>
                    <div className="mt-1.5 font-mono text-2xl font-bold text-white tabular-nums">
                      {audioAssets.length.toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-4">
                    <div className="text-[11px] uppercase tracking-wide text-slate-400">
                      {isKa ? 'შენახული ჰეშები (SHA-256)' : 'Stored Fingerprints'}
                    </div>
                    <div className="mt-1.5 font-mono text-2xl font-bold text-white tabular-nums">
                      {fingerprints.length.toLocaleString()}
                    </div>
                  </div>
                </div>

                <section className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5 space-y-3">
                  <h2 className="text-sm font-semibold text-white">
                    {isKa ? 'ამოღების ანგარიში და შენიშვნები' : 'Extraction Report & Diagnostics'}
                  </h2>
                  <div className="text-xs text-slate-300 space-y-1">
                    <div>
                      {isKa ? 'ტექსტური რესურსები' : 'Text assets'}: <span className="font-mono text-white tabular-nums">{report?.extractedTextAssets ?? 0}</span>
                      {' · '}
                      {isKa ? 'ფონტები' : 'Fonts'}: <span className="font-mono text-white tabular-nums">{report?.extractedFonts ?? 0}</span>
                      {' · '}
                      {isKa ? 'გამოტოვებული/ამოუღებელი' : 'Not extracted'}: <span className="font-mono text-white tabular-nums">{report?.supportedNotExtracted ?? 0}</span>
                    </div>
                    {report?.encryptedArchives?.length ? (
                      <div className="text-amber-300">
                        {isKa ? 'დაშიფრული არქივები: ' : 'Encrypted archives: '}
                        {report.encryptedArchives.join(', ')}
                      </div>
                    ) : null}
                    {report?.unsupportedFormats?.length ? (
                      <div className="text-slate-400">
                        {isKa ? 'მხარდაჭერის გარეშე ფორმატები: ' : 'Unsupported formats: '}
                        {report.unsupportedFormats.join(', ')}
                      </div>
                    ) : null}
                  </div>
                  {report?.notes && report.notes.length > 0 && (
                    <div className="max-h-60 space-y-1 overflow-y-auto rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 font-mono text-[11px] text-slate-300">
                      {report.notes.map((note, idx) => (
                        <div key={`${idx}-${note.slice(0, 12)}`}>{note}</div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5 space-y-3">
                  <h2 className="text-sm font-semibold text-white">
                    {isKa ? 'რესურსების SHA-256 ანაბეჭდები (განახლების შედარებისთვის)' : 'Resource SHA-256 Fingerprints (Update Diff Baseline)'}
                  </h2>
                  {fingerprints.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {isKa
                        ? 'ანაბეჭდები ჯერ არ არის შენახული. ისინი ავტომატურად გენერირდება დესკტოპ სკანირებისას.'
                        : 'No stored resource fingerprints yet. Generated automatically during desktop archive extraction.'}
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--qg-elevated)] rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
                      {fingerprints.slice(0, 100).map((fp) => (
                        <div key={fp.internalPath} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
                          <div className="min-w-0 flex-1 truncate font-mono text-slate-200">{fp.internalPath}</div>
                          <div className="flex items-center gap-3 font-mono text-[11px] text-slate-400 tabular-nums">
                            <span>{(fp.sizeBytes / 1024).toFixed(1)} KB</span>
                            <span className="text-slate-500">{fp.sha256 ? fp.sha256.slice(0, 12) : 'no-hash'}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
