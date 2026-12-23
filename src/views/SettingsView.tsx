import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AppSettings,
  DatabaseInfo,
  DiagnosticLogEntry,
  ExternalMetadataProviderStatus,
  GeminiFallbackPolicy,
  GeminiKeyStatus,
  GeminiTestResponse,
  GeminiThinkingLevel,
  HardwareInfo,
  InterfaceLang,
  KnowledgeBaseEntry,
  NavSection,
  ProcessingMode,
  TranslationMode,
} from '../shared/types';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Database,
  HelpCircle,
  Palette,
  Plus,
  Settings2,
  Wrench,
  Zap,
} from 'lucide-react';
import { MODE_LABELS } from '../shared/i18n';
import { triggerFileDownload } from '../shared/fileFormats';
import { fetchAvailableGeminiModels, getGeminiKeyStatus, runGeminiModelTest } from '../shared/geminiClient';
import {
  DEFAULT_GEMINI_FALLBACK_ORDER,
  GEMINI_CANDIDATE_MODELS,
  GEMINI_PRIVACY_NOTICE_EN,
  GEMINI_PRIVACY_NOTICE_KA,
} from '../shared/geminiPrompts';
import type { GeminiModelInfo } from '../shared/types';
import { ThemeStudioPanel } from '../components/ThemeStudioPanel';

export type SettingsTab = 'ai' | 'theme' | 'models' | 'general' | 'storage' | 'dependencies' | 'about';

interface SettingsViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  settings: AppSettings;
  hardware: HardwareInfo | null;
  logs: DiagnosticLogEntry[];
  activeTab?: SettingsTab;
  onTabChange?: (tab: SettingsTab) => void;
  renderModelsTab?: () => React.ReactNode;
  renderDependenciesTab?: () => React.ReactNode;
  renderAboutTab?: () => React.ReactNode;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onNavigate: (section: NavSection) => void;
  onClearBrowserData: () => void;
}

const SETTINGS_TABS: Array<{ id: SettingsTab; icon: React.ComponentType<{ className?: string }>; ka: string; en: string }> = [
  { id: 'ai', icon: Sparkles, ka: 'AI / Gemini', en: 'AI / Gemini' },
  { id: 'theme', icon: Palette, ka: 'თემების სტუდია', en: 'Theme Studio' },
  { id: 'models', icon: Cpu, ka: 'მოდელები', en: 'Models' },
  { id: 'general', icon: Settings2, ka: 'ზოგადი და წარმადობა', en: 'General & Performance' },
  { id: 'storage', icon: Database, ka: 'ბაზა და Knowledge Base', en: 'Storage & DB' },
  { id: 'dependencies', icon: Wrench, ka: 'დამოკიდებულებები', en: 'Dependencies' },
  { id: 'about', icon: HelpCircle, ka: 'დახმარება და შესახებ', en: 'Help & About' },
];

export function SettingsView({
  lang,
  isDesktop,
  settings,
  hardware,
  logs,
  activeTab: controlledTab,
  onTabChange,
  renderModelsTab,
  renderDependenciesTab,
  renderAboutTab,
  onUpdateSettings,
  onNavigate,
  onClearBrowserData,
}: SettingsViewProps) {
  const isKa = lang === 'ka';
  const [internalTab, setInternalTab] = useState<SettingsTab>('ai');
  const activeTab = controlledTab ?? internalTab;
  const setActiveTab = (tab: SettingsTab) => {
    setInternalTab(tab);
    onTabChange?.(tab);
  };
  const [dbInfo, setDbInfo] = useState<DatabaseInfo | null>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [kbEntries, setKbEntries] = useState<KnowledgeBaseEntry[]>([]);
  const [kbTitle, setKbTitle] = useState('');
  const [kbContent, setKbContent] = useState('');
  const [keyStatus, setKeyStatus] = useState<GeminiKeyStatus | null>(null);
  const [desktopKeyInput, setDesktopKeyInput] = useState('');
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyMsg, setKeyMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [testingGemini, setTestingGemini] = useState(false);
  const [geminiTestResult, setGeminiTestResult] = useState<GeminiTestResponse | null>(null);
  const [geminiModels, setGeminiModels] = useState<GeminiModelInfo[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsCheckedAt, setModelsCheckedAt] = useState<string | null>(null);
  const [customPrimaryMode, setCustomPrimaryMode] = useState(false);
  const [customBackupMode, setCustomBackupMode] = useState(false);
  const [addReserveModelId, setAddReserveModelId] = useState('');

  const [ollamaResult, setOllamaResult] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const [extStatus, setExtStatus] = useState<ExternalMetadataProviderStatus | null>(null);
  const [twitchIdInput, setTwitchIdInput] = useState('');
  const [twitchSecretInput, setTwitchSecretInput] = useState('');
  const [rawgKeyInput, setRawgKeyInput] = useState('');
  const [showExtSecrets, setShowExtSecrets] = useState(false);
  const [extMsg, setExtMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingExt, setTestingExt] = useState(false);

  const refreshGeminiModelsList = async () => {
    setModelsLoading(true);
    try {
      const res = await fetchAvailableGeminiModels();
      setGeminiModels(res.models ?? []);
      setModelsCheckedAt(res.checkedAt ?? new Date().toISOString());
    } catch {
      setGeminiModels([]);
    } finally {
      setModelsLoading(false);
    }
  };

  const refreshKeyStatus = async () => {
    const ks = await getGeminiKeyStatus();
    setKeyStatus(ks);
    if (isDesktop && window.qartuAPI?.externalCredsGetStatus) {
      const es = await window.qartuAPI.externalCredsGetStatus();
      setExtStatus(es);
    }
  };

  const refreshDbInfo = async () => {
    if (!isDesktop || !window.qartuAPI) return;
    try {
      if (window.qartuAPI.dbGetInfo) {
        setDbInfo(await window.qartuAPI.dbGetInfo());
      }
      if (window.qartuAPI.dbGetKnowledgeBase) {
        setKbEntries(await window.qartuAPI.dbGetKnowledgeBase());
      }
    } catch {
      // ignore if IPC unavailable
    }
  };

  useEffect(() => {
    void refreshKeyStatus();
    void refreshGeminiModelsList();
    void refreshDbInfo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreateBackup = async () => {
    if (!isDesktop || !window.qartuAPI?.dbCreateBackup) return;
    const path = await window.qartuAPI.dbCreateBackup();
    setBackupMsg(
      path
        ? isKa ? `სარეზერვო ასლი შენახულია: ${path}` : `Backup saved: ${path}`
        : isKa ? 'სარეზერვო ასლის შექმნა ვერ მოხერხდა.' : 'Backup creation failed.',
    );
  };

  const handleAddKbEntry = async () => {
    if (!kbTitle.trim() || !kbContent.trim()) return;
    const item: KnowledgeBaseEntry = {
      id: `kb_${Date.now()}`,
      category: 'troubleshooting',
      title: kbTitle.trim(),
      content: kbContent.trim(),
      tags: ['custom', 'ue'],
      updatedAt: new Date().toISOString(),
    };
    setKbEntries((prev) => [item, ...prev]);
    setKbTitle('');
    setKbContent('');
    if (isDesktop && window.qartuAPI?.dbSaveKnowledgeBaseEntry) {
      await window.qartuAPI.dbSaveKnowledgeBaseEntry(item);
      await refreshDbInfo();
    }
  };

  const handleDeleteKbEntry = async (id: string) => {
    setKbEntries((prev) => prev.filter((k) => k.id !== id));
    if (isDesktop && window.qartuAPI?.dbDeleteKnowledgeBaseEntry) {
      await window.qartuAPI.dbDeleteKnowledgeBaseEntry(id);
      await refreshDbInfo();
    }
  };

  const handleSaveDesktopKey = async () => {
    if (!isDesktop || !window.qartuAPI) return;
    if (!desktopKeyInput.trim()) return;
    setKeyBusy(true);
    setKeyMsg(null);
    const res = await window.qartuAPI.geminiSaveKey(desktopKeyInput.trim());
    setKeyBusy(false);
    if (res.ok) {
      setDesktopKeyInput('');
      setShowGeminiKey(false);
      setKeyMsg({
        ok: true,
        text: isKa
          ? 'API გასაღები დაშიფრულად შეინახა Windows DPAPI-ით.'
          : 'API key encrypted and saved with Windows DPAPI.',
      });
      await refreshKeyStatus();
    } else {
      setKeyMsg({ ok: false, text: res.error ?? 'Failed to save API key.' });
    }
  };

  const handleClearDesktopKey = async () => {
    if (!isDesktop || !window.qartuAPI) return;
    setKeyBusy(true);
    setKeyMsg(null);
    const res = await window.qartuAPI.geminiClearKey();
    setKeyBusy(false);
    if (res.ok) {
      setKeyMsg({
        ok: true,
        text: isKa ? 'შენახული API გასაღები წაიშალა.' : 'Stored API key cleared.',
      });
      await refreshKeyStatus();
    } else {
      setKeyMsg({ ok: false, text: isKa ? 'გასაღების წაშლა ვერ მოხერხდა.' : 'Failed to clear API key.' });
    }
  };

  const handleTestGemini = async () => {
    setTestingGemini(true);
    setGeminiTestResult(null);
    try {
      const targetModel = settings.geminiModelId || 'gemini-3.8-flash';
      const res = await runGeminiModelTest(targetModel);
      setGeminiTestResult(res);
      if (res.ok) {
        onUpdateSettings({
          geminiLastTestedAt: new Date().toISOString(),
          geminiLastTestedModel: res.model || targetModel,
        });
      }
    } catch (e) {
      setGeminiTestResult({
        ok: false,
        model: settings.geminiModelId,
        sampleSource: '',
        error: e instanceof Error ? e.message : 'Connection test failed.',
      });
    } finally {
      setTestingGemini(false);
    }
  };

  const handleCheckOllama = async () => {
    if (isDesktop && window.qartuAPI) {
      const res = await window.qartuAPI.checkOllamaStatus(settings.aiEndpoint);
      setOllamaResult(
        res.reachable
          ? isKa
            ? `Ollama დაკავშირებულია (${res.models.length} მოდელი).`
            : `Ollama connected (${res.models.length} models).`
          : isKa
            ? `Ollama მიუწვდომელია: ${res.error ?? ''}`
            : `Ollama unreachable: ${res.error ?? ''}`,
      );
      return;
    }
    try {
      const res = await fetch(`${settings.aiEndpoint.replace(/\/$/, '')}/api/tags`);
      if (res.ok) {
        const data = (await res.json()) as { models?: unknown[] };
        setOllamaResult(
          isKa
            ? `Ollama ხელმისაწვდომია (${data.models?.length ?? 0} მოდელი).`
            : `Ollama reachable (${data.models?.length ?? 0} models).`,
        );
        return;
      }
    } catch {
      // fall through
    }
    setOllamaResult(
      isKa
        ? 'ბრაუზერიდან localhost Ollama მიუწვდომელია. Google Gemini-სთვის ეს არ არის საჭირო.'
        : 'Cannot reach local Ollama from browser preview. Not required when using Google Gemini.',
    );
  };

  const handleSaveExternalArtworkCreds = async () => {
    if (!isDesktop || !window.qartuAPI) return;
    setExtMsg(null);
    let lastStatus = extStatus;
    if (twitchIdInput.trim() || twitchSecretInput.trim()) {
      const res = await window.qartuAPI.externalCredsSaveTwitch(twitchIdInput.trim(), twitchSecretInput.trim());
      if (!res.ok) {
        setExtMsg({ ok: false, text: res.error ?? 'Failed to save Twitch/IGDB credentials.' });
        return;
      }
      lastStatus = res.status;
      setTwitchIdInput('');
      setTwitchSecretInput('');
    }
    if (rawgKeyInput.trim()) {
      const res = await window.qartuAPI.externalCredsSaveRawg(rawgKeyInput.trim());
      if (!res.ok) {
        setExtMsg({ ok: false, text: res.error ?? 'Failed to save RAWG API key.' });
        return;
      }
      lastStatus = res.status;
      setRawgKeyInput('');
    }
    if (lastStatus) setExtStatus(lastStatus);
    setExtMsg({
      ok: true,
      text: isKa ? 'გარე მეტადატა გასაღებები დაშიფრულად შეინახა.' : 'Metadata provider credentials encrypted and saved.',
    });
  };

  const handleTestExternalArtworkCreds = async () => {
    if (!isDesktop || !window.qartuAPI?.externalCredsTest) return;
    setTestingExt(true);
    setExtMsg(null);
    try {
      const res = await window.qartuAPI.externalCredsTest();
      const allOk = res.steamOk && res.igdbOk !== false && res.rawgOk !== false;
      setExtMsg({ ok: allOk, text: res.details.join(' · ') });
    } catch (err) {
      setExtMsg({ ok: false, text: err instanceof Error ? err.message : 'Test failed.' });
    } finally {
      setTestingExt(false);
    }
  };

  return (
    <div className="flex min-h-full flex-col">
      <div className="border-b border-[var(--qg-border)] bg-[var(--qg-canvas)] px-6">
        <div className="mx-auto flex max-w-[1180px] items-center gap-1 overflow-x-auto py-2">
          {SETTINGS_TABS.map(({ id, icon: Icon, ka, en }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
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

      {activeTab === 'models' && renderModelsTab ? (
        <div className="flex-1">{renderModelsTab()}</div>
      ) : activeTab === 'dependencies' && renderDependenciesTab ? (
        <div className="flex-1">{renderDependenciesTab()}</div>
      ) : activeTab === 'about' && renderAboutTab ? (
        <div className="flex-1">{renderAboutTab()}</div>
      ) : activeTab === 'theme' ? (
        <div className="mx-auto w-full max-w-[1100px] p-6 lg:p-8">
          <ThemeStudioPanel
            lang={lang}
            theme={settings.theme}
            onSaveTheme={(next) => onUpdateSettings({ theme: next })}
          />
        </div>
      ) : (
        <div className="mx-auto w-full max-w-[1100px] space-y-6 p-6 lg:p-8">
          <div>
            <h1 className="text-2xl font-bold text-white">{isKa ? 'პარამეტრები' : 'Settings'}</h1>
            <p className="mt-1 text-xs text-slate-400">
              {isKa
                ? 'ინტერფეისის ენა, Google Gemini AI კონფიგურაცია, არასავალდებულო Ollama, სარეზერვო ასლები და დიაგნოსტიკა.'
                : 'Interface language, Google Gemini AI configuration, optional local Ollama, backups, and diagnostics.'}
            </p>
          </div>

          {/* Primary AI Provider: Google Gemini */}
          {activeTab === 'ai' && (
          <section className="space-y-5 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[var(--qg-accent)]" />
            <h2 className="text-sm font-semibold text-white">
              {isKa ? 'AI პროვაიდერი → Google Gemini (მთავარი)' : 'AI Provider → Google Gemini (Primary)'}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onNavigate('models')}
              className="rounded-lg border border-[var(--qg-border)] px-3 py-1.5 text-xs text-[var(--qg-accent)] hover:bg-[var(--qg-surface)]"
            >
              {isKa ? 'მოდელების მართვა' : 'Compare Live Models'}
            </button>
            <button
              onClick={() => void handleTestGemini()}
              disabled={testingGemini}
              className="flex items-center gap-1.5 rounded-lg bg-[var(--qg-accent)] px-3 py-1.5 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-50"
            >
              {testingGemini ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              <span>{isKa ? 'კავშირის ტესტი' : 'Test Connection'}</span>
            </button>
          </div>
        </div>

        {/* Key Management: Server-managed in browser preview; DPAPI encrypted input ONLY in Electron desktop */}
        <div className="space-y-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-white">
              <KeyRound className="h-3.5 w-3.5 text-[var(--qg-accent)]" />
              <span>{isKa ? 'Gemini API გასაღების სტატუსი' : 'Gemini API Key Status'}</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {settings.geminiLastTestedAt && (
                <span className="text-[11px] text-slate-400">
                  {isKa ? 'ბოლო ტესტი:' : 'Last connected:'}{' '}
                  {new Date(settings.geminiLastTestedAt).toLocaleString()}
                  {settings.geminiLastTestedModel ? ` (${settings.geminiLastTestedModel})` : ''}
                </span>
              )}
              <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${keyStatus?.configured ? 'text-emerald-400' : 'text-amber-400'}`}>
                {keyStatus?.configured ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                {keyStatus?.configured
                  ? isKa ? `კონფიგურირებულია ${keyStatus.maskedHint ? `(${keyStatus.maskedHint})` : ''}` : `Configured ${keyStatus.maskedHint ? `(${keyStatus.maskedHint})` : ''}`
                  : isKa ? 'არ არის კონფიგურირებული' : 'Not configured'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--qg-elevated)] bg-[var(--qg-rail)] px-3 py-2">
            <span className="text-xs text-slate-200">
              {isKa
                ? 'შექმენი ან აიღე შენი Gemini API Key, დააკოპირე და ჩასვი აქ.'
                : 'Create or obtain your Gemini API Key, copy it, and paste it here.'}
            </span>
            {isDesktop && window.qartuAPI ? (
              <button
                type="button"
                onClick={() => void window.qartuAPI?.openExternalSafe('https://aistudio.google.com/app/apikey')}
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--qg-accent)]/40 bg-[var(--qg-accent)]/10 px-2.5 py-1 text-[11px] font-medium text-[var(--qg-accent)] hover:bg-[var(--qg-accent)]/20"
              >
                <ExternalLink className="h-3 w-3" />
                <span>{isKa ? 'Gemini API Key-ს მიღება' : 'Get Gemini API Key'}</span>
              </button>
            ) : (
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--qg-accent)]/40 bg-[var(--qg-accent)]/10 px-2.5 py-1 text-[11px] font-medium text-[var(--qg-accent)] hover:bg-[var(--qg-accent)]/20"
              >
                <ExternalLink className="h-3 w-3" />
                <span>{isKa ? 'Gemini API Key-ს მიღება' : 'Get Gemini API Key'}</span>
              </a>
            )}
          </div>

          {isDesktop ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                <div className="relative flex min-w-[260px] flex-1">
                  <input
                    type={showGeminiKey ? 'text' : 'password'}
                    value={desktopKeyInput}
                    onChange={(e) => setDesktopKeyInput(e.target.value)}
                    placeholder={isKa ? 'ჩასვი Gemini API Key…' : 'Paste Gemini API key (encrypted via Windows DPAPI)'}
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] py-1.5 pl-3 pr-9 font-mono text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowGeminiKey((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-white"
                    aria-label={showGeminiKey ? 'Hide API key' : 'Show API key'}
                    title={showGeminiKey ? (isKa ? 'დამალვა' : 'Hide key') : (isKa ? 'ჩვენება' : 'Show key')}
                  >
                    {showGeminiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
                <button
                  onClick={() => void handleSaveDesktopKey()}
                  disabled={keyBusy || !desktopKeyInput.trim()}
                  className="rounded-lg bg-[var(--qg-accent)] px-3 py-1.5 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-40"
                >
                  {isKa ? 'შენახვა' : 'Save'}
                </button>
                {keyStatus?.source === 'windows_dpapi' && (
                  <button
                    onClick={() => void handleClearDesktopKey()}
                    disabled={keyBusy}
                    className="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs text-red-300 hover:bg-red-500/10"
                  >
                    {isKa ? 'წაშლა' : 'Remove'}
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                {keyStatus?.encryptionAvailable
                  ? isKa
                    ? 'გასაღები ინახება დაშიფრულად OS-ის დაცულ საცავში (Windows DPAPI) და არასოდეს ეგზავნება ბრაუზერს/ლოგებს.'
                    : 'Key is encrypted at rest using OS-protected storage (Windows DPAPI) and never exposed to renderer JS or logs.'
                  : isKa
                    ? 'ამ გარემოში OS დაშიფვრა მიუწვდომელია — გამოიყენება GEMINI_API_KEY გარემოს ცვლადი.'
                    : 'OS encryption unavailable in this runtime — falling back to GEMINI_API_KEY environment variable.'}
              </p>
              {keyMsg && (
                <p className={`text-[11px] ${keyMsg.ok ? 'text-emerald-300' : 'text-red-300'}`}>{keyMsg.text}</p>
              )}
            </div>
          ) : (
            <p className="text-[11px] leading-relaxed text-slate-400">
              {isKa
                ? 'ვებ-წინასწარი ნახვის რეჟიმში Gemini API გასაღები იმართება მხოლოდ სერვერის მხარეს (GEMINI_API_KEY საიდუმლო პარამეტრით). Windows დესკტოპ აპში გასაღები ინახება დაშიფრულად Windows DPAPI-ით.'
                : 'In web preview mode, the Gemini API key is managed strictly on the server via the GEMINI_API_KEY environment secret. In the packaged Windows desktop app, personal keys are stored encrypted using Windows DPAPI.'}
            </p>
          )}
        </div>

        {/* Provider & Model Settings */}
        {(() => {
          const liveAvailable = geminiModels.filter((m) => m.available);
          const catalogFallbacks: GeminiModelInfo[] =
            geminiModels.length > 0
              ? geminiModels.filter((m) => !m.available)
              : GEMINI_CANDIDATE_MODELS.map((c) => ({
                  ...c,
                  available: false,
                  status: 'unchecked',
                }));
          const allKnownIds = new Set([
            ...liveAvailable.map((m) => m.id),
            ...catalogFallbacks.map((m) => m.id),
          ]);
          const fallbackOrder = settings.geminiFallbackOrder?.length
            ? settings.geminiFallbackOrder
            : DEFAULT_GEMINI_FALLBACK_ORDER;
          const addableReserveModels = [...liveAvailable, ...catalogFallbacks].filter(
            (m) => !fallbackOrder.some((f) => f.id === m.id),
          );
          const formatOptionLabel = (m: GeminiModelInfo) =>
            `${m.displayName || m.id} (${m.id})${m.role && m.role !== 'other' ? ` · ${m.role}` : ''}`;
          const moveFallback = (idx: number, delta: -1 | 1) => {
            const target = idx + delta;
            if (target < 0 || target >= fallbackOrder.length) return;
            const copy = [...fallbackOrder];
            const [item] = copy.splice(idx, 1);
            copy.splice(target, 0, item);
            onUpdateSettings({ geminiFallbackOrder: copy });
          };
          const toggleFallback = (idx: number) => {
            const copy = fallbackOrder.map((item, i) =>
              i === idx ? { ...item, enabled: !item.enabled } : item,
            );
            onUpdateSettings({ geminiFallbackOrder: copy });
          };
          const removeFallback = (idx: number) => {
            if (fallbackOrder.length <= 1) return;
            onUpdateSettings({ geminiFallbackOrder: fallbackOrder.filter((_, i) => i !== idx) });
          };
          const addReserveModel = () => {
            const id = addReserveModelId.trim();
            if (!id || fallbackOrder.some((f) => f.id === id)) return;
            onUpdateSettings({ geminiFallbackOrder: [...fallbackOrder, { id, enabled: true }] });
            setAddReserveModelId('');
          };
          const primaryInList = allKnownIds.has(settings.geminiModelId);
          const backupInList = allKnownIds.has(settings.geminiBackupModelId);
          const activePreset =
            settings.aiBatchSize === 80 && settings.aiConcurrency === 8 && settings.geminiThinkingLevel === 'minimal'
              ? 'turbo'
              : settings.aiBatchSize === 50 && settings.aiConcurrency === 6 && settings.geminiThinkingLevel === 'minimal'
                ? 'balanced'
                : settings.aiBatchSize === 25 && settings.aiConcurrency === 4 && settings.geminiThinkingLevel === 'low'
                  ? 'quality'
                  : 'custom';

          return (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <span>
                  {liveAvailable.length > 0
                    ? isKa
                      ? `აღმოჩენილია ${liveAvailable.length} ხელმისაწვდომი Gemini მოდელი თქვენს API გასაღებზე.`
                      : `${liveAvailable.length} live Gemini models detected on your API key.`
                    : isKa
                      ? 'ნაჩვენებია კატალოგის მოდელები. დააკავშირეთ API გასაღები სრული ცოცხალი სიისთვის.'
                      : 'Showing catalog models. Connect an API key to load your full live model list.'}
                  {modelsCheckedAt ? ` · ${new Date(modelsCheckedAt).toLocaleTimeString()}` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => void refreshGeminiModelsList()}
                  disabled={modelsLoading}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--qg-border)] px-2.5 py-1 text-[11px] text-[var(--qg-accent)] hover:bg-[var(--qg-surface)] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${modelsLoading ? 'animate-spin' : ''}`} />
                  <span>{isKa ? 'მოდელების განახლება' : 'Refresh Models'}</span>
                </button>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'აქტიური პროვაიდერი' : 'Active AI Provider'}</label>
                  <select
                    value={settings.aiProvider}
                    onChange={(e) => {
                      const next = e.target.value as AppSettings['aiProvider'];
                      onUpdateSettings({ aiProvider: next, localOnlyMode: next === 'ollama' || next === 'llamacpp' });
                    }}
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                  >
                    <option value="gemini">Google Gemini (Primary)</option>
                    <option value="ollama">Ollama (Optional Local)</option>
                    <option value="llamacpp">llama.cpp (Optional Local)</option>
                    <option value="none">{isKa ? 'გამორთული (მხოლოდ ხელით)' : 'Disabled (manual only)'}</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'მთავარი Gemini მოდელი' : 'Primary Gemini Model'}</label>
                  <select
                    value={customPrimaryMode || !primaryInList ? '__custom__' : settings.geminiModelId}
                    onChange={(e) => {
                      if (e.target.value === '__custom__') {
                        setCustomPrimaryMode(true);
                      } else {
                        setCustomPrimaryMode(false);
                        onUpdateSettings({ geminiModelId: e.target.value });
                      }
                    }}
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                  >
                    {liveAvailable.length > 0 && (
                      <optgroup label={isKa ? 'ხელმისაწვდომია თქვენს API გასაღებზე' : 'Available on your API key'}>
                        {liveAvailable.map((m) => (
                          <option key={m.id} value={m.id}>
                            {formatOptionLabel(m)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {catalogFallbacks.length > 0 && (
                      <optgroup label={isKa ? 'კატალოგის მოდელები' : 'Catalog / Other models'}>
                        {catalogFallbacks.map((m) => (
                          <option key={m.id} value={m.id}>
                            {formatOptionLabel(m)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <option value="__custom__">{isKa ? 'სხვა (ხელით შეყვანა)…' : 'Custom model ID…'}</option>
                  </select>
                  {(customPrimaryMode || !primaryInList) && (
                    <input
                      value={settings.geminiModelId}
                      onChange={(e) => onUpdateSettings({ geminiModelId: e.target.value })}
                      placeholder="gemini-3.8-flash"
                      className="mt-1.5 w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-1.5 font-mono text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                    />
                  )}
                </div>

                <div>
                  <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'სარეზერვო მოდელი' : 'Reserve / Backup Model'}</label>
                  <select
                    value={customBackupMode || !backupInList ? '__custom__' : settings.geminiBackupModelId}
                    onChange={(e) => {
                      if (e.target.value === '__custom__') {
                        setCustomBackupMode(true);
                      } else {
                        setCustomBackupMode(false);
                        onUpdateSettings({ geminiBackupModelId: e.target.value });
                      }
                    }}
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                  >
                    {liveAvailable.length > 0 && (
                      <optgroup label={isKa ? 'ხელმისაწვდომია თქვენს API გასაღებზე' : 'Available on your API key'}>
                        {liveAvailable.map((m) => (
                          <option key={m.id} value={m.id}>
                            {formatOptionLabel(m)}
                            {m.id === settings.geminiModelId ? (isKa ? ' [მთავარი]' : ' [primary]') : ''}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {catalogFallbacks.length > 0 && (
                      <optgroup label={isKa ? 'კატალოგის მოდელები' : 'Catalog / Other models'}>
                        {catalogFallbacks.map((m) => (
                          <option key={m.id} value={m.id}>
                            {formatOptionLabel(m)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <option value="__custom__">{isKa ? 'სხვა (ხელით შეყვანა)…' : 'Custom model ID…'}</option>
                  </select>
                  {(customBackupMode || !backupInList) && (
                    <input
                      value={settings.geminiBackupModelId}
                      onChange={(e) => onUpdateSettings({ geminiBackupModelId: e.target.value })}
                      placeholder="gemini-3.5-flash-lite"
                      className="mt-1.5 w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-1.5 font-mono text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                    />
                  )}
                </div>

                <div>
                  <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'შეცდომაზე რეაგირება' : 'Fallback Policy'}</label>
                  <select
                    value={settings.geminiFallbackPolicy}
                    onChange={(e) => onUpdateSettings({ geminiFallbackPolicy: e.target.value as GeminiFallbackPolicy })}
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                  >
                    <option value="fallback_to_backup">{isKa ? 'ავტომატურად სარეზერვო მოდელზე (რეკომენდებული)' : 'Auto-switch to reserve model (recommended)'}</option>
                    <option value="ask">{isKa ? 'მკითხე გადართვამდე' : 'Ask before switching'}</option>
                    <option value="stop">{isKa ? 'გაჩერდი შეცდომაზე' : 'Stop on error'}</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'ფიქრის სიღრმე' : 'Thinking Level'}</label>
                  <select
                    value={settings.geminiThinkingLevel}
                    onChange={(e) => onUpdateSettings({ geminiThinkingLevel: e.target.value as GeminiThinkingLevel })}
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                  >
                    <option value="minimal">{isKa ? 'minimal (ყველაზე სწრაფი)' : 'minimal (fastest)'}</option>
                    <option value="low">{isKa ? 'low (სწრაფი და ბუნებრივი — რეკომენდებული)' : 'low (fast & natural — recommended)'}</option>
                    <option value="medium">{isKa ? 'medium (ღრმა კონტექსტი)' : 'medium (deeper context)'}</option>
                    <option value="high">{isKa ? 'high (მაქსიმალური ანალიზი, ნელი)' : 'high (max reasoning, slowest)'}</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'პარტიის ზომა' : 'Batch Size'}</label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={settings.aiBatchSize}
                      onChange={(e) => onUpdateSettings({ aiBatchSize: Math.max(1, Math.min(100, Number(e.target.value) || 50)) })}
                      className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 font-mono text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'პარალელურობა' : 'Concurrency'}</label>
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={settings.aiConcurrency}
                      onChange={(e) => onUpdateSettings({ aiConcurrency: Math.max(1, Math.min(12, Number(e.target.value) || 6)) })}
                      className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 font-mono text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Speed Presets */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <Zap className="h-3.5 w-3.5 text-[var(--qg-accent)]" />
                  <span>{isKa ? 'სიჩქარის პროფილები:' : 'Speed Presets:'}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {[
                    {
                      id: 'turbo',
                      ka: 'ტურბო (80 · 8× · minimal)',
                      en: 'Turbo (80 · 8× · minimal)',
                      patch: { aiBatchSize: 80, aiConcurrency: 8, geminiThinkingLevel: 'minimal' as GeminiThinkingLevel, geminiFallbackPolicy: 'fallback_to_backup' as GeminiFallbackPolicy },
                    },
                    {
                      id: 'balanced',
                      ka: 'სწრაფი ბალანსი (50 · 6× · minimal)',
                      en: 'Fast Balanced (50 · 6× · minimal)',
                      patch: { aiBatchSize: 50, aiConcurrency: 6, geminiThinkingLevel: 'minimal' as GeminiThinkingLevel, geminiFallbackPolicy: 'fallback_to_backup' as GeminiFallbackPolicy },
                    },
                    {
                      id: 'quality',
                      ka: 'მაქს. კონტექსტი (25 · 4× · low)',
                      en: 'Max Context (25 · 4× · low)',
                      patch: { aiBatchSize: 25, aiConcurrency: 4, geminiThinkingLevel: 'low' as GeminiThinkingLevel },
                    },
                  ].map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onUpdateSettings(preset.patch)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        activePreset === preset.id
                          ? 'border-[var(--qg-accent)] bg-[var(--qg-accent)]/15 text-[var(--qg-accent)]'
                          : 'border-[var(--qg-border)] text-slate-300 hover:bg-[var(--qg-surface)]'
                      }`}
                    >
                      {isKa ? preset.ka : preset.en}
                    </button>
                  ))}
                </div>
              </div>

              {/* Reserve / Fallback Priority Chain */}
              <div className="space-y-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-white">
                    {isKa ? 'სარეზერვო მოდელების პრიორიტეტული რიგი' : 'Reserve / Fallback Priority Order'}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="hidden text-[11px] text-slate-400 sm:inline">
                      {isKa
                        ? 'ლიმიტის დროს გადადის შემდეგ ჯანმრთელ მოდელზე'
                        : 'Routes to next healthy model on limits'}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          geminiFallbackOrder: DEFAULT_GEMINI_FALLBACK_ORDER.map((m) => ({ ...m })),
                        })
                      }
                      className="rounded border border-[var(--qg-border)] px-2 py-0.5 text-[10px] font-medium text-[var(--qg-accent)] hover:bg-[var(--qg-surface)]"
                    >
                      {isKa ? 'სწრაფ რიგზე დაბრუნება' : 'Reset to fastest'}
                    </button>
                  </div>
                </div>
                <div className="space-y-1.5">
                  {fallbackOrder.map((item, idx) => {
                    const meta = [...liveAvailable, ...catalogFallbacks].find((m) => m.id === item.id);
                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-md border border-[var(--qg-elevated)] bg-[var(--qg-rail)] px-3 py-1.5 text-xs"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={item.enabled}
                            onChange={() => toggleFallback(idx)}
                            className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                          />
                          <span className="font-mono text-[11px] text-slate-500">#{idx + 1}</span>
                          <span className={`truncate font-mono ${item.enabled ? 'text-white' : 'text-slate-500 line-through'}`}>
                            {item.id}
                          </span>
                          {meta?.available && (
                            <span className="shrink-0 text-[10px] text-emerald-400">
                              {isKa ? 'ხელმისაწვდომია' : 'live'}
                            </span>
                          )}
                        </label>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => moveFallback(idx, -1)}
                            disabled={idx === 0}
                            className="rounded p-1 text-slate-400 hover:bg-[var(--qg-surface)] hover:text-white disabled:opacity-30"
                            title="Move up"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveFallback(idx, 1)}
                            disabled={idx === fallbackOrder.length - 1}
                            className="rounded p-1 text-slate-400 hover:bg-[var(--qg-surface)] hover:text-white disabled:opacity-30"
                            title="Move down"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeFallback(idx)}
                            disabled={fallbackOrder.length <= 1}
                            className="rounded p-1 text-slate-400 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-30"
                            title="Remove"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {addableReserveModels.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <select
                      value={addReserveModelId}
                      onChange={(e) => setAddReserveModelId(e.target.value)}
                      className="min-w-[220px] flex-1 rounded-md border border-[var(--qg-border)] bg-[var(--qg-rail)] px-2.5 py-1.5 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                    >
                      <option value="">{isKa ? 'აირჩიე სარეზერვო მოდელი დასამატებლად…' : 'Select a reserve model to add…'}</option>
                      {addableReserveModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {formatOptionLabel(m)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={addReserveModel}
                      disabled={!addReserveModelId}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--qg-border)] px-3 py-1.5 text-xs text-[var(--qg-accent)] hover:bg-[var(--qg-surface)] disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{isKa ? 'დამატება' : 'Add'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        <label className="flex cursor-pointer items-center gap-3 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={settings.geminiAutoReview}
            onChange={(e) => onUpdateSettings({ geminiAutoReview: e.target.checked })}
            className="h-4 w-4 accent-[var(--qg-accent)]"
          />
          <span>
            {isKa
              ? 'დიალოგის თარგმნის შემდეგ ავტომატურად გაუშვი მეორადი ხარისხის შემოწმება (არ ჩაანაცვლებს ტექსტს ნებართვის გარეშე)'
              : 'Auto-run second-pass quality review after dialogue translation (never overwrites without approval)'}
          </span>
        </label>

        {geminiTestResult && (
          <div
            className={`rounded-lg border p-3.5 text-xs space-y-1 ${
              geminiTestResult.ok
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-100'
                : 'border-red-500/35 bg-red-500/10 text-red-100'
            }`}
          >
            <div className="flex items-center justify-between font-mono text-[11px]">
              <span>{geminiTestResult.model}</span>
              <span>
                {geminiTestResult.usage?.durationMs !== undefined ? `${geminiTestResult.usage.durationMs} ms` : ''}
                {geminiTestResult.usage?.inputTokens !== undefined && geminiTestResult.usage?.outputTokens !== undefined
                  ? ` · ${geminiTestResult.usage.inputTokens} in / ${geminiTestResult.usage.outputTokens} out tok`
                  : ''}
              </span>
            </div>
            {geminiTestResult.ok ? (
              <div className="text-sm font-medium text-white">{geminiTestResult.sampleTranslation}</div>
            ) : (
              <div>{geminiTestResult.error}</div>
            )}
          </div>
        )}

        <div className="flex items-start gap-2 text-[11px] text-slate-400">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span>{isKa ? GEMINI_PRIVACY_NOTICE_KA : GEMINI_PRIVACY_NOTICE_EN}</span>
        </div>
      </section>
      )}

      {/* General & Performance */}
      {activeTab === 'general' && (
      <section className="space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-6">
        <h2 className="text-sm font-semibold text-white">{isKa ? 'ზოგადი და წარმადობა' : 'General & Performance'}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'ინტერფეისის ენა' : 'Interface Language'}</label>
            <select
              value={settings.interfaceLang}
              onChange={(e) => onUpdateSettings({ interfaceLang: e.target.value as InterfaceLang })}
              className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
            >
              <option value="ka">ქართული (Georgian)</option>
              <option value="en">English</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'ნაგულისხმევი თარგმნის რეჟიმი' : 'Default Translation Mode'}</label>
            <select
              value={settings.defaultTranslationMode}
              onChange={(e) => onUpdateSettings({ defaultTranslationMode: e.target.value as TranslationMode })}
              className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
            >
              {(Object.keys(MODE_LABELS) as TranslationMode[]).map((m) => (
                <option key={m} value={m}>{MODE_LABELS[m][lang]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'დამუშავების რეჟიმი' : 'Processing Mode'}</label>
            <select
              value={settings.processingMode ?? 'balanced'}
              onChange={(e) => onUpdateSettings({ processingMode: e.target.value as ProcessingMode })}
              className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
            >
              <option value="balanced">{isKa ? 'ბალანსირებული (რეკომენდებული)' : 'Balanced (recommended)'}</option>
              <option value="performance">{isKa ? 'მაღალი წარმადობა' : 'Performance'}</option>
              <option value="conservative">{isKa ? 'ეკონომიური / უსაფრთხო' : 'Conservative'}</option>
            </select>
          </div>
          <label className="flex cursor-pointer items-center gap-3 text-xs text-slate-200">
            <input
              type="checkbox"
              checked={settings.requireInstallConfirmation}
              onChange={(e) => onUpdateSettings({ requireInstallConfirmation: e.target.checked })}
              className="h-4 w-4 accent-[var(--qg-accent)]"
            />
            <span>{isKa ? 'თამაშში დაყენებამდე დადასტურების მოთხოვნა' : 'Confirm before installing patches'}</span>
          </label>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-4 py-3 text-xs">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="font-medium text-slate-200">
              {isKa ? 'შენახული Oodle ბიბლიოთეკა (oo2core_*.dll)' : 'Configured Oodle Compression Library (oo2core_*.dll)'}
            </div>
            <div className="truncate font-mono text-[11px] text-slate-400" title={settings.oodleDllPath || ''}>
              {settings.oodleDllPath
                ? settings.oodleDllPath
                : isKa
                  ? 'არ არის არჩეული (საჭიროა მხოლოდ Oodle-კომპრესირებული .pak არქივებისთვის)'
                  : 'Not configured (optional; only needed for Oodle-compressed .pak files)'}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {settings.oodleDllPath && isDesktop && (
              <button
                onClick={() => {
                  void window.qartuAPI?.oodleClearConfig();
                  onUpdateSettings({ oodleDllPath: undefined });
                }}
                className="rounded-lg border border-red-500/35 px-2.5 py-1 text-[11px] text-red-300 hover:bg-red-500/10"
              >
                {isKa ? 'გასუფთავება' : 'Clear'}
              </button>
            )}
            <button
              onClick={() => onNavigate('tools')}
              className="rounded-lg border border-[var(--qg-border)] px-3 py-1 text-[11px] text-[var(--qg-accent)] hover:bg-[var(--qg-surface)]"
            >
              {isKa ? 'მართვა და ტესტი →' : 'Configure / Test →'}
            </button>
          </div>
        </div>
      </section>
      )}

      {/* Optional Local AI (Ollama) */}
      {activeTab === 'ai' && (
      <section className="space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-slate-400" />
            <h2 className="text-sm font-semibold text-white">
              {isKa ? 'არასავალდებულო ლოკალური AI (Ollama / llama.cpp)' : 'Optional Local AI Fallback (Ollama / llama.cpp)'}
            </h2>
          </div>
          <button
            onClick={() => void handleCheckOllama()}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] px-3 py-1.5 text-xs text-slate-200 hover:bg-[var(--qg-surface)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{isKa ? 'შემოწმება' : 'Check Connection'}</span>
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'ლოკალური სერვერი' : 'Local Endpoint'}</label>
            <input
              value={settings.aiEndpoint}
              onChange={(e) => onUpdateSettings({ aiEndpoint: e.target.value })}
              className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 font-mono text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'Ollama მოდელი' : 'Ollama Model'}</label>
            <input
              value={settings.selectedModelId}
              onChange={(e) => onUpdateSettings({ selectedModelId: e.target.value })}
              placeholder="translategemma:12b"
              className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 font-mono text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
            />
          </div>
        </div>

        {ollamaResult && <p className="text-xs text-amber-300">{ollamaResult}</p>}
        {hardware?.detected && (
          <p className="font-mono text-xs text-slate-400">
            Hardware: {hardware.cpuModel} ({hardware.cpuCores} cores) · {hardware.totalRamGb} GB RAM ({hardware.freeRamGb} GB free)
          </p>
        )}
      </section>
      )}

      {/* Official Game Cover Providers (Steam automatic + optional IGDB / RAWG) */}
      {activeTab === 'general' && (
      <section className="space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ImageIcon className="h-4 w-4 text-[var(--qg-accent)]" />
            <h2 className="text-sm font-semibold text-white">
              {isKa ? 'თამაშის ოფიციალური ქავერები (Steam · IGDB · RAWG)' : 'Official Game Cover Providers (Steam · IGDB · RAWG)'}
            </h2>
          </div>
          {isDesktop && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleTestExternalArtworkCreds()}
                disabled={testingExt}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] px-3 py-1.5 text-xs text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-40"
              >
                {testingExt ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                <span>{isKa ? 'პროვაიდერების ტესტი' : 'Test Cover APIs'}</span>
              </button>
              {(extStatus?.twitchConfigured || extStatus?.rawgConfigured) && (
                <button
                  type="button"
                  onClick={async () => {
                    const cleared = await window.qartuAPI?.externalCredsClear();
                    if (cleared) setExtStatus(cleared.status);
                    setExtMsg({ ok: true, text: isKa ? 'გასაღებები გასუფთავდა.' : 'Metadata credentials cleared.' });
                  }}
                  className="rounded-lg border border-red-500/35 px-3 py-1.5 text-xs text-red-300 hover:bg-red-500/10"
                >
                  {isKa ? 'წაშლა' : 'Clear'}
                </button>
              )}
            </div>
          )}
        </div>

        <p className="text-xs text-slate-400">
          {isKa
            ? 'Steam Store ქავერები მუშაობს ავტომატურად API გასაღების გარეშე. Non-Steam თამაშებისთვის სურვილისამებრ შეგიძლიათ დაამატოთ IGDB (Twitch) ან RAWG გასაღებები.'
            : 'Steam Store official covers work automatically with zero API keys. For non-Steam / Epic games, you may optionally configure IGDB (Twitch) or RAWG credentials below.'}
        </p>

        {isDesktop && (
          <div className="space-y-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className={extStatus?.twitchConfigured ? 'text-emerald-400' : 'text-slate-400'}>
                IGDB: {extStatus?.twitchConfigured ? `Configured (${extStatus.twitchClientIdHint})` : 'Optional / not set'}
              </span>
              <span className={extStatus?.rawgConfigured ? 'text-emerald-400' : 'text-slate-400'}>
                RAWG: {extStatus?.rawgConfigured ? `Configured (${extStatus.rawgKeyHint})` : 'Optional / not set'}
              </span>
              <button
                type="button"
                onClick={() => setShowExtSecrets((v) => !v)}
                className="flex items-center gap-1 text-slate-400 hover:text-white"
              >
                {showExtSecrets ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                <span>{showExtSecrets ? (isKa ? 'დამალვა' : 'Hide') : (isKa ? 'ჩვენება' : 'Show')}</span>
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <input
                type={showExtSecrets ? 'text' : 'password'}
                value={twitchIdInput}
                onChange={(e) => setTwitchIdInput(e.target.value)}
                placeholder="Twitch Client ID (IGDB)"
                className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-3 py-1.5 font-mono text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
              />
              <input
                type={showExtSecrets ? 'text' : 'password'}
                value={twitchSecretInput}
                onChange={(e) => setTwitchSecretInput(e.target.value)}
                placeholder="Twitch Client Secret (IGDB)"
                className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-3 py-1.5 font-mono text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
              />
              <input
                type={showExtSecrets ? 'text' : 'password'}
                value={rawgKeyInput}
                onChange={(e) => setRawgKeyInput(e.target.value)}
                placeholder="RAWG API Key"
                className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-3 py-1.5 font-mono text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                {isKa
                  ? 'გასაღებები ინახება დაშიფრულად Windows DPAPI-ით.'
                  : 'Stored encrypted via Windows DPAPI.'}
              </span>
              <button
                type="button"
                disabled={!twitchIdInput.trim() && !twitchSecretInput.trim() && !rawgKeyInput.trim()}
                onClick={() => void handleSaveExternalArtworkCreds()}
                className="rounded-lg bg-[var(--qg-accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-40"
              >
                {isKa ? 'გასაღებების შენახვა' : 'Save Cover Keys'}
              </button>
            </div>

            {extMsg && (
              <p className={`text-[11px] ${extMsg.ok ? 'text-emerald-300' : 'text-red-300'}`}>{extMsg.text}</p>
            )}
          </div>
        )}
      </section>
      )}

      {/* Diagnostics, Database Info & Local Unreal Knowledge Base */}
      {activeTab === 'storage' && (
      <>
      <section className="space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-[var(--qg-accent)]" />
            <h2 className="text-sm font-semibold text-white">{isKa ? 'მონაცემთა ბაზის სტატუსი და სარეზერვო ასლი' : 'Database Engine & Backup'}</h2>
          </div>
          {isDesktop && (
            <button
              onClick={() => void handleCreateBackup()}
              className="rounded-lg border border-[var(--qg-border)] px-3 py-1.5 text-xs font-medium text-[var(--qg-accent)] hover:bg-[var(--qg-surface)]"
            >
              {isKa ? 'სარეზერვო ასლის შექმნა' : 'Create Backup'}
            </button>
          )}
        </div>
        {dbInfo ? (
          <div className="space-y-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4 text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                Driver: <strong className={dbInfo.driver === 'sqlite' ? 'text-emerald-400' : 'text-amber-300'}>{dbInfo.driver}</strong>
              </span>
              <span>·</span>
              <span className="font-mono tabular-nums">Schema v{dbInfo.schemaVersion}</span>
              <span>·</span>
              <span className="font-mono tabular-nums">{(dbInfo.fileSizeBytes / 1024).toFixed(1)} KB</span>
              <span>·</span>
              <span className="tabular-nums">{dbInfo.projectCount} projects · {dbInfo.entryCount} entries</span>
            </div>
            <div className="truncate font-mono text-[11px] text-slate-400">{dbInfo.dbPath}</div>
            {dbInfo.driverError && (
              <div className="text-[11px] text-amber-300">
                {isKa ? 'SQLite დრაივერი მიუწვდომელია — გამოიყენება ატომური JSON საცავი: ' : 'SQLite driver unavailable — using atomic JSON store: '}
                {dbInfo.driverError}
              </div>
            )}
          </div>
        ) : (
          <div className="text-xs text-slate-400">
            {isKa
              ? 'ბრაუზერის რეჟიმში მონაცემები ინახება localStorage-ში. Windows აპში გამოიყენება ლოკალური ბაზა.'
              : 'Browser preview uses localStorage. The Windows desktop build stores data in the local database.'}
          </div>
        )}
        {backupMsg && <p className="font-mono text-[11px] text-emerald-300">{backupMsg}</p>}
      </section>

      <section className="space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-6">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-[var(--qg-accent)]" />
          <h2 className="text-sm font-semibold text-white">
            {isKa ? 'Unreal Engine ტექნიკური ცოდნის ბაზა' : 'Local Unreal Engine Knowledge Base'}
          </h2>
        </div>
        <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
          <input
            value={kbTitle}
            onChange={(e) => setKbTitle(e.target.value)}
            placeholder={isKa ? 'სათაური…' : 'Title…'}
            className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-1.5 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
          />
          <input
            value={kbContent}
            onChange={(e) => setKbContent(e.target.value)}
            placeholder={isKa ? 'ტექნიკური ჩანაწერი (UE4/UE5, ფონტები, AES…)': 'Technical note (UE4/UE5, fonts, AES…)'}
            className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-1.5 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
          />
          <button
            onClick={() => void handleAddKbEntry()}
            disabled={!kbTitle.trim() || !kbContent.trim()}
            className="rounded-lg bg-[var(--qg-accent)] px-3 py-1.5 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-40"
          >
            {isKa ? 'დამატება' : 'Add'}
          </button>
        </div>
        <div className="divide-y divide-[var(--qg-elevated)] rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
          {kbEntries.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-500">
              {isKa ? 'ჩანაწერები იტვირთება დესკტოპ ბაზიდან.' : 'Knowledge base notes load from the desktop database.'}
            </div>
          ) : (
            kbEntries.map((item) => (
              <div key={item.id} className="space-y-1 p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">{item.title}</span>
                  <div className="flex items-center gap-2 text-[11px] text-slate-500">
                    <span>{item.category}</span>
                    <button onClick={() => void handleDeleteKbEntry(item.id)} className="text-red-300 hover:text-red-200">
                      {isKa ? 'წაშლა' : 'Delete'}
                    </button>
                  </div>
                </div>
                <p className="leading-relaxed text-slate-300">{item.content}</p>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">{isKa ? 'დიაგნოსტიკა და მონაცემები' : 'Diagnostics & Storage'}</h2>
          <div className="flex items-center gap-2">
            <button
              onClick={() =>
                triggerFileDownload(
                  'qartugame-diagnostics.json',
                  JSON.stringify({ exportedAt: new Date().toISOString(), logs }, null, 2),
                  'application/json',
                )
              }
              className="flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] px-3 py-1.5 text-xs text-slate-200 hover:bg-[var(--qg-surface)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{isKa ? 'ლოგების ექსპორტი' : 'Export Logs'}</span>
            </button>
            <button
              onClick={() => setConfirmClear(true)}
              className="flex items-center gap-1.5 rounded-lg border border-red-500/40 px-3 py-1.5 text-xs text-red-300 hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{isKa ? 'ლოკალური კეშის გასუფთავება' : 'Clear Local Cache'}</span>
            </button>
          </div>
        </div>

        {confirmClear && (
          <div className="flex items-center justify-between rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-200">
            <span>{isKa ? 'დარწმუნებული ხართ, რომ გსურთ ლოკალური მონაცემების გასუფთავება?' : 'Clear all cached local projects and translations?'}</span>
            <div className="flex items-center gap-2">
              <button onClick={() => setConfirmClear(false)} className="rounded border border-[var(--qg-border)] px-2.5 py-1 text-slate-200">
                {isKa ? 'არა' : 'Cancel'}
              </button>
              <button
                onClick={() => {
                  onClearBrowserData();
                  setConfirmClear(false);
                }}
                className="rounded bg-red-500 px-2.5 py-1 font-semibold text-white"
              >
                {isKa ? 'დიახ' : 'Clear'}
              </button>
            </div>
          </div>
        )}

        <div className="divide-y divide-[var(--qg-elevated)] rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
          {logs.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              {isKa ? 'დიაგნოსტიკური ჩანაწერები ჯერ არ არის.' : 'No diagnostic events recorded yet.'}
            </div>
          ) : (
            logs.slice(0, 40).map((log) => (
              <div key={log.id} className="space-y-1 p-3.5 text-xs">
                <div className="flex items-center justify-between text-[11px]">
                  <span className={log.level === 'error' ? 'font-semibold text-red-400' : log.level === 'warn' ? 'text-amber-400' : 'text-slate-400'}>
                    {log.operation} {log.fileOrArchive ? `· ${log.fileOrArchive}` : ''}
                  </span>
                  <span className="font-mono text-slate-500">{new Date(log.timestamp).toLocaleString()}</span>
                </div>
                <div className="text-slate-200">{isKa ? log.messageKa : log.messageEn}</div>
                {(log.recoveryHintKa || log.recoveryHintEn) && (
                  <div className="text-[11px] text-[var(--qg-accent)]">{isKa ? log.recoveryHintKa : log.recoveryHintEn}</div>
                )}
              </div>
            ))
          )}
        </div>
      </section>
      </>
      )}
    </div>
      )}
    </div>
  );
}
