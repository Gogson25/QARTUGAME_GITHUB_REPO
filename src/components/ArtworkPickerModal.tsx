import React, { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Loader2, RefreshCw, Search, Upload, X } from 'lucide-react';
import type { ArtworkCandidate, GameProject, InterfaceLang } from '../shared/types';
import { CoverImage } from './CoverImage';

interface ArtworkPickerModalProps {
  open: boolean;
  lang: InterfaceLang;
  isDesktop: boolean;
  project: GameProject | null;
  onClose: () => void;
  onApplyCover: (projectId: string, coverUrl: string, steamAppId?: string) => void;
}

export function ArtworkPickerModal({
  open,
  lang,
  isDesktop,
  project,
  onClose,
  onApplyCover,
}: ArtworkPickerModalProps) {
  const isKa = lang === 'ka';
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<ArtworkCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const runSearch = async (searchTitle: string) => {
    if (!project || !searchTitle.trim()) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      if (isDesktop && window.qartuAPI?.artworkSearchCandidates) {
        const res = await window.qartuAPI.artworkSearchCandidates({
          gameTitle: searchTitle.trim(),
          steamAppId: project.steamAppId,
          gameDir: project.gameDir,
        });
        setCandidates(res);
      } else {
        setErrorMsg(
          isKa
            ? 'ონლაინ ქავერების ძიება (Steam/IGDB/RAWG) მუშაობს Windows დესკტოპ აპში. აქ შეგიძლიათ ატვირთოთ საკუთარი სურათი.'
            : 'Online cover lookup runs in the Windows desktop app. You can still upload a custom cover image here.',
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Cover search failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && project) {
      setQuery(project.name);
      setCandidates([]);
      setErrorMsg(null);
      if (isDesktop) {
        void runSearch(project.name);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project?.id]);

  if (!open || !project) return null;

  const handleSelectCandidate = async (candidate: ArtworkCandidate) => {
    if (!isDesktop || !window.qartuAPI?.artworkSelectCandidate) return;
    setApplyingId(candidate.id);
    setErrorMsg(null);
    try {
      const meta = await window.qartuAPI.artworkSelectCandidate({
        projectId: project.id,
        candidate,
      });
      if (meta.dataUrl) {
        onApplyCover(project.id, meta.dataUrl, meta.steamAppId);
        onClose();
      } else {
        setErrorMsg(isKa ? 'ქავერის შენახვა ვერ მოხერხდა.' : 'Could not cache selected cover.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to apply candidate.');
    } finally {
      setApplyingId(null);
    }
  };

  const handleDesktopUpload = async () => {
    if (isDesktop && window.qartuAPI?.artworkUploadCustom) {
      setErrorMsg(null);
      try {
        const meta = await window.qartuAPI.artworkUploadCustom(project.id);
        if (meta?.dataUrl) {
          onApplyCover(project.id, meta.dataUrl, meta.steamAppId);
          onClose();
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Upload failed.');
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleBrowserFileUpload = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setErrorMsg(isKa ? 'სურათი აღემატება 10 MB ლიმიტს.' : 'Image exceeds 10 MB limit.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onApplyCover(project.id, reader.result);
        onClose();
      }
    };
    reader.readAsDataURL(file);
    ev.target.value = '';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--qg-border)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ImageIcon className="h-4 w-4 text-[var(--qg-accent)]" />
            <h2 className="text-sm font-semibold text-white">
              {isKa ? `ქავერის არჩევა · ${project.name}` : `Choose Official Game Cover · ${project.name}`}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-[var(--qg-surface)] hover:text-white"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void runSearch(query);
                }}
                placeholder={isKa ? 'თამაშის ზუსტი სახელი…' : 'Exact game title…'}
                className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] py-1.5 pl-9 pr-3 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => void runSearch(query)}
              disabled={loading || !query.trim()}
              className="flex items-center gap-1.5 rounded-lg bg-[var(--qg-accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-40"
            >
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              <span>{isKa ? 'ძებნა' : 'Search'}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={handleBrowserFileUpload}
            />
            <button
              type="button"
              onClick={() => void handleDesktopUpload()}
              className="flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-[var(--qg-surface)]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{isKa ? 'საკუთარი სურათი' : 'Upload Custom Cover'}</span>
            </button>
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              {errorMsg}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-12 text-xs text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--qg-accent)]" />
              <span>{isKa ? 'იძებნება Steam / IGDB / RAWG ბაზებში…' : 'Searching Steam, IGDB, RAWG & local assets…'}</span>
            </div>
          ) : candidates.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--qg-border)] bg-[var(--qg-canvas)] p-8 text-center text-xs text-slate-400">
              {isKa
                ? 'ავტომატური კანდიდატები ვერ მოიძებნა. სცადე ზუსტი ინგლისური სათაური ან ატვირთე სურათი.'
                : 'No candidates found yet. Try adjusting the search title or upload a custom cover image.'}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
              {candidates.map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  disabled={applyingId !== null}
                  onClick={() => void handleSelectCandidate(cand)}
                  className="group flex flex-col overflow-hidden rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] text-left transition-colors hover:border-[var(--qg-accent)] disabled:opacity-50"
                >
                  <div className="relative h-40 w-full bg-[var(--qg-rail)]">
                    <CoverImage
                      src={cand.thumbnailUrl || cand.imageUrl}
                      alt={cand.title}
                      title={cand.title}
                      source={cand.source}
                      showBadge
                      className="h-full w-full"
                    />
                    {applyingId === cand.id && (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/60">
                        <Loader2 className="h-5 w-5 animate-spin text-[var(--qg-accent)]" />
                      </div>
                    )}
                  </div>
                  <div className="space-y-0.5 p-2.5">
                    <div className="truncate text-xs font-semibold text-white group-hover:text-[var(--qg-accent)]">
                      {cand.title}
                    </div>
                    <div className="truncate text-[10px] text-slate-400">
                      {[cand.releaseYear, cand.developer, cand.attribution].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
