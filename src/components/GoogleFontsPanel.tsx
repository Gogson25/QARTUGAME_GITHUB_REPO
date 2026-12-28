import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Globe,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  CURATED_GOOGLE_FONTS_CATALOG,
  filterGoogleFontsCatalog,
  type GoogleFontCatalogItem,
} from '../shared/googleFontsCatalog';
import {
  getPrimaryScriptForLanguage,
  SCRIPT_LABELS,
  type WritingScript,
} from '../shared/languageCatalog';
import type { InterfaceLang, UserFontItem } from '../shared/types';
import { Button, InlineNotice, Input, Panel, SearchInput, Select } from './ui/Primitives';
import { InfoPopover } from './ui/InfoPopover';

interface GoogleFontsPanelProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  targetLanguage?: string;
  sampleGameLine?: string;
  userFonts: UserFontItem[];
  onFontInstalled?: (font: UserFontItem) => void;
}

const SCRIPT_FILTER_OPTIONS: Array<WritingScript | 'all'> = [
  'all',
  'georgian',
  'latin',
  'cyrillic',
  'greek',
  'arabic',
  'hebrew',
  'japanese',
  'korean',
  'chinese-simplified',
  'chinese-traditional',
  'devanagari',
  'thai',
];

export function GoogleFontsPanel({
  lang,
  isDesktop,
  targetLanguage = 'ka',
  sampleGameLine,
  userFonts,
  onFontInstalled,
}: GoogleFontsPanelProps) {
  const isKa = lang === 'ka';
  const targetScript = getPrimaryScriptForLanguage(targetLanguage);
  const [catalog, setCatalog] = useState<GoogleFontCatalogItem[]>(CURATED_GOOGLE_FONTS_CATALOG);
  const [query, setQuery] = useState('');
  const [scriptFilter, setScriptFilter] = useState<WritingScript | 'all'>(
    targetScript === 'georgian' ? 'georgian' : 'all',
  );
  const [customPreview, setCustomPreview] = useState(
    sampleGameLine?.trim() || 'ქართული ტექსტი · Play Game · Настройки 0123456789',
  );
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [showApiSync, setShowApiSync] = useState(false);
  const [optionalApiKey, setOptionalApiKey] = useState('');

  // Load cached desktop catalog if available
  useEffect(() => {
    if (!isDesktop || !window.qartuAPI?.fontsGetGoogleCatalog) return;
    let active = true;
    void window.qartuAPI.fontsGetGoogleCatalog().then((res) => {
      if (active && res?.items?.length) {
        setCatalog(res.items as GoogleFontCatalogItem[]);
      }
    });
    return () => {
      active = false;
    };
  }, [isDesktop]);

  // Inject Google Fonts stylesheet link lazily for live specimen preview
  useEffect(() => {
    const linkId = 'qg-google-fonts-preview-css';
    if (document.getElementById(linkId)) return;
    const link = document.createElement('link');
    link.id = linkId;
    link.rel = 'stylesheet';
    link.href =
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;700&family=JetBrains+Mono:wght@400;700&family=Noto+Sans+Arabic:wght@400;700&family=Noto+Sans+Devanagari:wght@400&family=Noto+Sans+Georgian:wght@400;700&family=Noto+Sans+Hebrew:wght@400&family=Noto+Sans+JP:wght@400&family=Noto+Sans+KR:wght@400&family=Noto+Sans+SC:wght@400&family=Noto+Sans+TC:wght@400&family=Noto+Sans+Thai:wght@400&family=Noto+Sans:wght@400;700&family=Noto+Serif+Georgian:wght@400;700&family=Roboto:wght@400;700&display=swap';
    document.head.appendChild(link);
  }, []);

  const filtered = useMemo(
    () =>
      filterGoogleFontsCatalog({
        query,
        script: scriptFilter,
        items: catalog,
      }),
    [query, scriptFilter, catalog],
  );

  const installedFamilySet = useMemo(() => {
    const s = new Set<string>();
    for (const u of userFonts) {
      s.add((u.inspection?.familyName || u.name).toLowerCase());
      s.add(u.name.toLowerCase());
    }
    return s;
  }, [userFonts]);

  const handleDownload = async (item: GoogleFontCatalogItem) => {
    if (!isDesktop || !window.qartuAPI?.fontsDownloadGoogleFont) {
      setStatusMsg({
        tone: 'warning',
        text: isKa
          ? 'TTF/OTF ფონტების ლოკალურად გადმოწერა და ბიბლიოთეკაში შენახვა მუშაობს Windows დესკტოპ აპში.'
          : 'Downloading TTF/OTF fonts into your local offline library runs in the Windows desktop app.',
      });
      return;
    }

    setDownloadingId(item.id);
    setStatusMsg(null);
    try {
      const res = await window.qartuAPI.fontsDownloadGoogleFont({
        fontId: item.id,
        variantIndex: 0,
        projectTexts: sampleGameLine ? [sampleGameLine] : [],
      });
      if (!res.ok) {
        setStatusMsg({
          tone: 'error',
          text: res.error || (isKa ? 'ფონტის ჩამოტვირთვა ვერ მოხერხდა.' : 'Font download failed.'),
        });
        return;
      }
      if (res.imported) {
        onFontInstalled?.(res.imported);
      }
      setStatusMsg({
        tone: 'success',
        text: res.alreadyInstalled
          ? isKa
            ? `„${item.family}“ უკვე შენახულია თქვენს ბიბლიოთეკაში.`
            : `"${item.family}" is already in your local font library.`
          : isKa
            ? `„${item.family}“ ჩამოიტვირთა და შეინახა ოფლაინ ბიბლიოთეკაში.`
            : `Downloaded and saved "${item.family}" to your offline font library.`,
      });
    } catch (err) {
      setStatusMsg({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Download failed',
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const handleSyncApi = async () => {
    if (!isDesktop || !window.qartuAPI?.fontsSyncGoogleCatalog) return;
    setSyncing(true);
    setStatusMsg(null);
    try {
      const res = await window.qartuAPI.fontsSyncGoogleCatalog(optionalApiKey.trim() || undefined);
      if (res.ok) {
        const refreshed = await window.qartuAPI.fontsGetGoogleCatalog?.();
        if (refreshed?.items?.length) setCatalog(refreshed.items as GoogleFontCatalogItem[]);
        setStatusMsg({
          tone: 'success',
          text: isKa
            ? `კატალოგი განახლდა (${res.count} ფონტი).`
            : `Catalog synced (${res.count} fonts available).`,
        });
      } else {
        setStatusMsg({
          tone: 'warning',
          text: res.error || (isKa ? 'Google Fonts API მიუწვდომელია — გამოიყენება ჩაშენებული კატალოგი.' : 'API unavailable — keeping curated offline catalog.'),
        });
      }
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-4">
      <Panel className="bg-[var(--qg-canvas)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-[var(--qg-accent-soft)]" />
            <h3 className="text-sm font-semibold text-[var(--qg-text)]">
              {isKa ? 'Google Fonts ბიბლიოთეკა' : 'Google Fonts Library'}
            </h3>
            <InfoPopover
              lang={lang}
              titleKa="Google Fonts ინტეგრაცია"
              titleEn="Google Fonts Integration"
              whatKa="უფასო, ღია ლიცენზიის (OFL/Apache) ფონტების კატალოგი ქართული და სხვა დამწერლობებისთვის. API გასაღები სავალდებულო არ არის."
              whatEn="Curated open-source (OFL/Apache) font catalog covering Georgian and global scripts. No API key required."
              whyKa="Unreal Engine-ს სჭირდება რეალური .ttf/.otf ფაილი და ქართული გლიფები (მხედრული/მთავრული)."
              whyEn="Unreal Engine requires valid .ttf/.otf binaries with real glyph coverage for the target language."
            />
          </div>

          <Button
            variant="ghost"
            size="xs"
            leftIcon={<RefreshCw className="h-3 w-3" />}
            onClick={() => setShowApiSync((v) => !v)}
          >
            {isKa ? 'API სინქრონი (არასავალდებულო)' : 'Optional API Sync'}
          </Button>
        </div>

        {showApiSync && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)]/50 p-2.5">
            <Input
              type="password"
              value={optionalApiKey}
              onChange={(e) => setOptionalApiKey(e.target.value)}
              placeholder={isKa ? 'Google Fonts Developer API გასაღები (არ ინახება)' : 'Optional Google Fonts API key (never stored)'}
              className="min-w-[240px] flex-1 font-mono text-xs"
            />
            <Button
              variant="secondary"
              size="xs"
              disabled={syncing || !isDesktop}
              onClick={() => void handleSyncApi()}
              leftIcon={syncing ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
            >
              {isKa ? 'განახლება' : 'Sync Catalog'}
            </Button>
          </div>
        )}

        <div className="grid gap-2.5 md:grid-cols-3">
          <SearchInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onClear={() => setQuery('')}
            placeholder={isKa ? 'ფონტის ძებნა…' : 'Search font family…'}
          />
          <Select
            value={scriptFilter}
            onChange={(e) => setScriptFilter(e.target.value as WritingScript | 'all')}
            className="w-full"
          >
            {SCRIPT_FILTER_OPTIONS.map((sc) => (
              <option key={sc} value={sc}>
                {sc === 'all'
                  ? isKa
                    ? 'ყველა დამწერლობა'
                    : 'All Scripts'
                  : SCRIPT_LABELS[sc][isKa ? 'ka' : 'en']}
              </option>
            ))}
          </Select>
          <Input
            value={customPreview}
            onChange={(e) => setCustomPreview(e.target.value)}
            placeholder={isKa ? 'სატესტო ტექსტი…' : 'Live preview text…'}
          />
        </div>
      </Panel>

      {statusMsg && <InlineNotice tone={statusMsg.tone}>{statusMsg.text}</InlineNotice>}

      <div className="grid gap-3 md:grid-cols-2">
        {filtered.map((item) => {
          const isInstalled =
            installedFamilySet.has(item.family.toLowerCase()) ||
            installedFamilySet.has(`${item.family} regular`.toLowerCase());
          const lacksTargetGeorgian = targetScript === 'georgian' && !item.georgianSupported;
          const isDownloading = downloadingId === item.id;

          return (
            <Panel key={item.id} className="flex flex-col justify-between gap-3 bg-[var(--qg-canvas)] p-4">
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-[var(--qg-text)]">
                        {item.family}
                      </span>
                      {item.georgianSupported && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                          <CheckCircle2 className="h-2.5 w-2.5" />
                          {isKa ? 'ქართული' : 'Georgian'}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--qg-text-muted)]">
                      {item.category} · {item.license} · {item.weights.join('/')}
                    </div>
                  </div>
                </div>

                <div
                  className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)]/45 px-3 py-2.5 text-base leading-relaxed text-[var(--qg-text)]"
                  style={{ fontFamily: `"${item.family}", "Noto Sans Georgian", sans-serif` }}
                >
                  {customPreview || item.previewText || item.family}
                </div>

                <p className="text-[11px] text-[var(--qg-text-secondary)]">
                  {isKa ? item.descriptionKa : item.descriptionEn}
                </p>

                {lacksTargetGeorgian && (
                  <div className="flex items-center gap-1.5 text-[11px] text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {isKa
                        ? 'გაფრთხილება: ეს ფონტი სავარაუდოდ არ შეიცავს ქართულ გლიფებს (სამიზნე: ka).'
                        : 'Warning: This font does not advertise Georgian glyphs (target: ka).'}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-[var(--qg-border)] pt-2.5">
                <span className="text-[10px] text-[var(--qg-text-muted)]">
                  {item.scripts.map((s) => SCRIPT_LABELS[s]?.[isKa ? 'ka' : 'en'] ?? s).join(' · ')}
                </span>
                <Button
                  variant={isInstalled ? 'secondary' : 'primary'}
                  size="xs"
                  disabled={isDownloading}
                  leftIcon={
                    isDownloading ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : isInstalled ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : (
                      <Download className="h-3 w-3" />
                    )
                  }
                  onClick={() => void handleDownload(item)}
                >
                  {isDownloading
                    ? isKa
                      ? 'ჩამოტვირთვა…'
                      : 'Downloading…'
                    : isInstalled
                      ? isKa
                        ? 'დაყენებულია'
                        : 'In Library'
                      : isKa
                        ? 'ჩამოტვირთვა (TTF)'
                        : 'Add to Library'}
                </Button>
              </div>
            </Panel>
          );
        })}
      </div>
    </div>
  );
}
