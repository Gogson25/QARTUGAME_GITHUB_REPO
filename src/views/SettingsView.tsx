import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  HelpCircle,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Palette,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  AppSettings,
  DatabaseInfo,
  DiagnosticLogEntry,
  ExternalMetadataProviderStatus,
  GeminiFallbackPolicy,
  GeminiKeyStatus,
  GeminiModelInfo,
  GeminiTestResponse,
  GeminiThinkingLevel,
  HardwareInfo,
  InterfaceLang,
  KnowledgeBaseEntry,
  NavSection,
  ProcessingMode,
  ThemeSettings,
  TranslationMode,
} from '../shared/types';
import { MODE_LABELS } from '../shared/i18n';
import { triggerFileDownload } from '../shared/fileFormats';
import { fetchAvailableGeminiModels, getGeminiKeyStatus, runGeminiModelTest } from '../shared/geminiClient';
import {
  DEFAULT_GEMINI_FALLBACK_ORDER,
  GEMINI_CANDIDATE_MODELS,
  GEMINI_PRIVACY_NOTICE_EN,
  GEMINI_PRIVACY_NOTICE_KA,
} from '../shared/geminiPrompts';
import { ThemeStudioPanel } from '../components/ThemeStudioPanel';
import {
  Button,
  IconButton,
  InlineNotice,
  Input,
  PageHeader,
  Panel,
  SegmentedControl,
  Select,
  StatusText,
} from '../components/ui/Primitives';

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
  onPreviewThemeChange?: (draft: ThemeSettings | null) => void;
  onNavigate: (section: NavSection) => void;
  onClearBrowserData: () => void;
}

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
  onPreviewThemeChange,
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
        ? isKa
          ? `სარეზერვო ასლი შენახულია: ${path}`
          : `Backup saved: ${path}`
        : isKa
          ? 'სარეზერვო ასლის შექმნა ვერ მოხერხდა.'
          : 'Backup creation failed.',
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
        text: isKa ? 'API გასაღები დაშიფრულად შეინახა Windows DPAPI-ით.' : 'API key encrypted and saved with Windows DPAPI.',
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
          isKa ? `Ollama ხელმისაწვდომია (${data.models?.length ?? 0} მოდელი).` : `Ollama reachable (${data.models?.length ?? 0} models).`,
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

  const tabOptions = [
    { id: 'ai' as const, label: 'AI / Gemini', icon: <Sparkles className="h-3.5 w-3.5" /> },
    { id: 'theme' as const, label: isKa ? 'თემების სტუდია' : 'Theme Studio', icon: <Palette className="h-3.5 w-3.5" /> },
    { id: 'models' as const, label: isKa ? 'მოდელები' : 'Models', icon: <Cpu className="h-3.5 w-3.5" /> },
    { id: 'general' as const, label: isKa ? 'ზოგადი და წარმადობა' : 'General & Performance', icon: <Settings2 className="h-3.5 w-3.5" /> },
    { id: 'storage' as const, label: isKa ? 'ბაზა და Knowledge Base' : 'Storage & DB', icon: <Database className="h-3.5 w-3.5" /> },
    { id: 'dependencies' as const, label: isKa ? 'დამოკიდებულებები' : 'Dependencies', icon: <Wrench className="h-3.5 w-3.5" /> },
    { id: 'about' as const, label: isKa ? 'დახმარება და შესახებ' : 'Help & About', icon: <HelpCircle className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="flex min-h-full flex-col">
      <div className="border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-6 py-2.5">
        <div className="mx-auto flex max-w-[1180px] items-center overflow-x-auto">
          <SegmentedControl options={tabOptions} value={activeTab} onChange={setActiveTab} />
        </div>
      </div>

      {activeTab === 'models' && renderModelsTab ? (
        <div className="flex-1">{renderModelsTab()}</div>
      ) : activeTab === 'dependencies' && renderDependenciesTab ? (
        <div className="flex-1">{renderDependenciesTab()}</div>
      ) : activeTab === 'about' && renderAboutTab ? (
        <div className="flex-1">{renderAboutTab()}</div>
      ) : activeTab === 'theme' ? (
        <div className="mx-auto w-full max-w-[1260px] p-5 lg:p-7">
          <ThemeStudioPanel
            lang={lang}
            theme={settings.theme}
            onSaveTheme={(next) => onUpdateSettings({ theme: next })}
            onPreviewThemeChange={onPreviewThemeChange}
          />
        </div>
      ) : (
        <div className="mx-auto w-full max-w-[1100px] space-y-6 p-6 lg:p-8">
          <PageHeader
            title={isKa ? 'პარამეტრები' : 'Settings'}
            subtitle={
              isKa
                ? 'ინტერფეისის ენა, Google Gemini AI კონფიგურაცია, არასავალდებულო Ollama, სარეზერვო ასლები და დიაგნოსტიკა.'
                : 'Interface language, Google Gemini AI configuration, optional local Ollama, backups, and diagnostics.'
            }
          />

          {activeTab === 'ai' && (
            <Panel className="space-y-5 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[var(--qg-accent-soft)]" />
                  <h2 className="text-sm font-semibold text-[var(--qg-text)]">
                    {isKa ? 'AI პროვაიდერი → Google Gemini (მთავარი)' : 'AI Provider → Google Gemini (Primary)'}
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="xs" onClick={() => onNavigate('models')}>
                    {isKa ? 'მოდელების მართვა' : 'Compare Live Models'}
                  </Button>
                  <Button
                    variant="primary"
                    size="xs"
                    leftIcon={testingGemini ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                    onClick={() => void handleTestGemini()}
                    disabled={testingGemini}
                  >
                    {isKa ? 'კავშირის ტესტი' : 'Test Connection'}
                  </Button>
                </div>
              </div>

              <div className="space-y-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-[var(--qg-text)]">
                    <KeyRound className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
                    <span>{isKa ? 'Gemini API გასაღების სტატუსი' : 'Gemini API Key Status'}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {settings.geminiLastTestedAt && (
                      <span className="text-[11px] text-[var(--qg-text-muted)] tabular-nums">
                        {isKa ? 'ბოლო ტესტი:' : 'Last connected:'} {new Date(settings.geminiLastTestedAt).toLocaleString()}
                        {settings.geminiLastTestedModel ? ` (${settings.geminiLastTestedModel})` : ''}
                      </span>
                    )}
                    <StatusText
                      tone={keyStatus?.configured ? 'success' : 'warning'}
                      icon={keyStatus?.configured ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                    >
                      {keyStatus?.configured
                        ? isKa
                          ? `კონფიგურირებულია ${keyStatus.maskedHint ? `(${keyStatus.maskedHint})` : ''}`
                          : `Configured ${keyStatus.maskedHint ? `(${keyStatus.maskedHint})` : ''}`
                        : isKa
                          ? 'არ არის კონფიგურირებული'
                          : 'Not configured'}
                    </StatusText>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] px-3 py-2">
                  <span className="text-xs text-[var(--qg-text-secondary)]">
                    {isKa
                      ? 'შექმენი ან აიღე შენი Gemini API Key, დააკოპირე და ჩასვი აქ.'
                      : 'Create or obtain your Gemini API Key, copy it, and paste it here.'}
                  </span>
                  {isDesktop && window.qartuAPI ? (
                    <Button
                      variant="subtle"
                      size="xs"
                      leftIcon={<ExternalLink className="h-3 w-3" />}
                      onClick={() => void window.qartuAPI?.openExternalSafe('https://aistudio.google.com/app/apikey')}
                    >
                      {isKa ? 'Gemini API Key-ს მიღება' : 'Get Gemini API Key'}
                    </Button>
                  ) : (
                    <a
                      href="https://aistudio.google.com/app/apikey"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--qg-accent)]/30 bg-[var(--qg-accent)]/12 px-2.5 text-[11px] font-medium text-[var(--qg-accent-soft)] hover:bg-[var(--qg-accent)]/20"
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
                          className="h-8 w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] pl-3 pr-9 font-mono text-xs text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:border-[var(--qg-accent)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowGeminiKey((v) => !v)}
                          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
                          aria-label={showGeminiKey ? 'Hide API key' : 'Show API key'}
                          title={showGeminiKey ? (isKa ? 'დამალვა' : 'Hide key') : isKa ? 'ჩვენება' : 'Show key'}
                        >
                          {showGeminiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void handleSaveDesktopKey()}
                        disabled={keyBusy || !desktopKeyInput.trim()}
                      >
                        {isKa ? 'შენახვა' : 'Save'}
                      </Button>
                      {keyStatus?.source === 'windows_dpapi' && (
                        <Button variant="danger" size="sm" onClick={() => void handleClearDesktopKey()} disabled={keyBusy}>
                          {isKa ? 'წაშლა' : 'Remove'}
                        </Button>
                      )}
                    </div>
                    <p className="text-[11px] text-[var(--qg-text-muted)]">
                      {keyStatus?.encryptionAvailable
                        ? isKa
                          ? 'გასაღები ინახება დაშიფრულად OS-ის დაცულ საცავში (Windows DPAPI) და არასოდეს ეგზავნება ბრაუზერს/ლოგებს.'
                          : 'Key is encrypted at rest using OS-protected storage (Windows DPAPI) and never exposed to renderer JS or logs.'
                        : isKa
                          ? 'ამ გარემოში OS დაშიფვრა მიუწვდომელია — გამოიყენება GEMINI_API_KEY გარემოს ცვლადი.'
                          : 'OS encryption unavailable in this runtime — falling back to GEMINI_API_KEY environment variable.'}
                    </p>
                    {keyMsg && (
                      <p className={`text-[11px] ${keyMsg.ok ? 'text-[var(--qg-success)]' : 'text-[var(--qg-error)]'}`}>
                        {keyMsg.text}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-[11px] leading-relaxed text-[var(--qg-text-muted)]">
                    {isKa
                      ? 'ვებ-წინასწარი ნახვის რეჟიმში Gemini API გასაღები იმართება მხოლოდ სერვერის მხარეს (GEMINI_API_KEY საიდუმლო პარამეტრით). Windows დესკტოპ აპში გასაღები ინახება დაშიფრულად Windows DPAPI-ით.'
                      : 'In web preview mode, the Gemini API key is managed strictly on the server via the GEMINI_API_KEY environment secret. In the packaged Windows desktop app, personal keys are stored encrypted using Windows DPAPI.'}
                  </p>
                )}
              </div>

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
                const allKnownIds = new Set([...liveAvailable.map((m) => m.id), ...catalogFallbacks.map((m) => m.id)]);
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
                  const copy = fallbackOrder.map((item, i) => (i === idx ? { ...item, enabled: !item.enabled } : item));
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
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--qg-text-muted)]">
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
                      <Button
                        variant="subtle"
                        size="xs"
                        leftIcon={<RefreshCw className={`h-3 w-3 ${modelsLoading ? 'animate-spin' : ''}`} />}
                        onClick={() => void refreshGeminiModelsList()}
                        disabled={modelsLoading}
                      >
                        {isKa ? 'მოდელების განახლება' : 'Refresh Models'}
                      </Button>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      <div>
                        <label className="mb-1.5 block text-xs text-[var(--qg-text-muted)]">
                          {isKa ? 'აქტიური პროვაიდერი' : 'Active AI Provider'}
                        </label>
                        <Select
                          value={settings.aiProvider}
                          onChange={(e) => {
                            const next = e.target.value as AppSettings['aiProvider'];
                            onUpdateSettings({ aiProvider: next, localOnlyMode: next === 'ollama' || next === 'llamacpp' });
                          }}
                          className="w-full"
                        >
                          <option value="gemini">Google Gemini (Primary)</option>
                          <option value="ollama">Ollama (Optional Local)</option>
                          <option value="llamacpp">llama.cpp (Optional Local)</option>
                          <option value="none">{isKa ? 'გამორთული (მხოლოდ ხელით)' : 'Disabled (manual only)'}</option>
                        </Select>
                      </div>

                      <div>
                        <label className="mb-1.5 block text-xs text-[var(--qg-text-muted)]">
                          {isKa ? 'მთავარი Gemini მოდელი' : 'Primary Gemini Model'}
                        </label>
                        <Select
                          value={customPrimaryMode || !primaryInList ? '__custom__' : settings.geminiModelId}
                          onChange={(e) => {
                            if (e.target.value === '__custom__') {
                              setCustomPrimaryMode(true);
                            } else {
                              setCustomPrimaryMode(false);
                              onUpdateSettings({ geminiModelId: e.target.value });
                            }
                          }}
                          className="w-full"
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
                        </Select>
                        {(customPrimaryMode || !primaryInList) && (
                          <Input
                            value={settings.geminiModelId}
                            onChange={(e) => onUpdateSettings({ geminiModelId: e.target.value })}
                            placeholder="gemini-3.8-flash"
                            className="mt-1.5 font-mono"
                          />
                        )}
                      </div>

                      <div>
                        <label className="mb-1.5 block text-xs text-[var(--qg-text-muted)]">
                          {isKa ? 'სარეზერვო მოდელი' : 'Reserve / Backup Model'}
                        </label>
                        <Select
                          value={customBackupMode || !backupInList ? '__custom__' : settings.geminiBackupModelId}
                          onChange={(e) => {
                            if (e.target.value === '__custom__') {
                              setCustomBackupMode(true);
                            } else {
                              setCustomBackupMode(false);
                              onUpdateSettings({ geminiBackupModelId: e.target.value });
                            }
                          }}
                          className="w-full"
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
                        </Select>
                        {(customBackupMode || !backupInList) && (
                          <Input
                            value={settings.geminiBackupModelId}
                            onChange={(e) => onUpdateSettings({ geminiBackupModelId: e.target.value })}
                            placeholder="gemini-3.5-flash-lite"
                            className="mt-1.5 font-mono"
                          />
                        )}
                      </div>

                      <div>
                        <label className="mb-1.5 block text-xs text-[var(--qg-text-muted)]">
                          {isKa ? 'შეცდომაზე რეაგირება' : 'Fallback Policy'}
                        </label>
                        <Select
                          value={settings.geminiFallbackPolicy}
                          onChange={(e) => onUpdateSettings({ geminiFallbackPolicy: e.target.value as GeminiFallbackPolicy })}
                          className="w-full"
                        >
                          <option value="fallback_to_backup">
                            {isKa ? 'ავტომატურად სარეზერვო მოდელზე (რეკომენდებული)' : 'Auto-switch to reserve model (recommended)'}
                          </option>
                          <option value="ask">{isKa ? 'მკითხე გადართვამდე' : 'Ask before switching'}</option>
                          <option value="stop">{isKa ? 'გაჩერდი შეცდომაზე' : 'Stop on error'}</option>
                        </Select>
                      </div>

                      <div>
                        <label className="mb-1.5 block text-xs text-[var(--qg-text-muted)]">
                          {isKa ? 'ფიქრის სიღრმე' : 'Thinking Level'}
                        </label>
                        <Select
                          value={settings.geminiThinkingLevel}
                          onChange={(e) => onUpdateSettings({ geminiThinkingLevel: e.target.value as GeminiThinkingLevel })}
                          className="w-full"
                        >
                          <option value="minimal">{isKa ? 'minimal (ყველაზე სწრაფი)' : 'minimal (fastest)'}</option>
                          <option value="low">{isKa ? 'low (სწრაფი და ბუნებრივი — რეკომენდებული)' : 'low (fast & natural — recommended)'}</option>
                          <option value="medium">{isKa ? 'medium (ღრმა კონტექსტი)' : 'medium (deeper context)'}</option>
                          <option value="high">{isKa ? 'high (მაქსიმალური ანალიზი, ნელი)' : 'high (max reasoning, slowest)'}</option>
                        </Select>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="mb-1.5 block text-xs text-[var(--qg-text-muted)]">
                            {isKa ? 'პარტიის ზომა' : 'Batch Size'}
                          </label>
                          <Input
                            type="number"
                            min={1}
                            max={100}
                            value={settings.aiBatchSize}
                            onChange={(e) =>
                              onUpdateSettings({ aiBatchSize: Math.max(1, Math.min(100, Number(e.target.value) || 50)) })
                            }
                            className="font-mono"
                          />
                        </div>
                        <div>
                          <label className="mb-1.5 block text-xs text-[var(--qg-text-muted)]">
                            {isKa ? 'პარალელურობა' : 'Concurrency'}
                          </label>
                          <Input
                            type="number"
                            min={1}
                            max={12}
                            value={settings.aiConcurrency}
                            onChange={(e) =>
                              onUpdateSettings({ aiConcurrency: Math.max(1, Math.min(12, Number(e.target.value) || 6)) })
                            }
                            className="font-mono"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
                      <div className="flex items-center gap-2 text-xs text-[var(--qg-text-secondary)]">
                        <Zap className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
                        <span>{isKa ? 'სიჩქარის პროფილები:' : 'Speed Presets:'}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {[
                          {
                            id: 'turbo',
                            ka: 'ტურბო (80 · 8× · minimal)',
                            en: 'Turbo (80 · 8× · minimal)',
                            patch: {
                              aiBatchSize: 80,
                              aiConcurrency: 8,
                              geminiThinkingLevel: 'minimal' as GeminiThinkingLevel,
                              geminiFallbackPolicy: 'fallback_to_backup' as GeminiFallbackPolicy,
                            },
                          },
                          {
                            id: 'balanced',
                            ka: 'სწრაფი ბალანსი (50 · 6× · minimal)',
                            en: 'Fast Balanced (50 · 6× · minimal)',
                            patch: {
                              aiBatchSize: 50,
                              aiConcurrency: 6,
                              geminiThinkingLevel: 'minimal' as GeminiThinkingLevel,
                              geminiFallbackPolicy: 'fallback_to_backup' as GeminiFallbackPolicy,
                            },
                          },
                          {
                            id: 'quality',
                            ka: 'მაქს. კონტექსტი (25 · 4× · low)',
                            en: 'Max Context (25 · 4× · low)',
                            patch: { aiBatchSize: 25, aiConcurrency: 4, geminiThinkingLevel: 'low' as GeminiThinkingLevel },
                          },
                        ].map((preset) => (
                          <Button
                            key={preset.id}
                            variant={activePreset === preset.id ? 'subtle' : 'secondary'}
                            size="xs"
                            onClick={() => onUpdateSettings(preset.patch)}
                          >
                            {isKa ? preset.ka : preset.en}
                          </Button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--qg-text)]">
                          {isKa ? 'სარეზერვო მოდელების პრიორიტეტული რიგი' : 'Reserve / Fallback Priority Order'}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="hidden text-[11px] text-[var(--qg-text-muted)] sm:inline">
                            {isKa ? 'ლიმიტის დროს გადადის შემდეგ ჯანმრთელ მოდელზე' : 'Routes to next healthy model on limits'}
                          </span>
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() =>
                              onUpdateSettings({
                                geminiFallbackOrder: DEFAULT_GEMINI_FALLBACK_ORDER.map((m) => ({ ...m })),
                              })
                            }
                          >
                            {isKa ? 'სწრაფ რიგზე დაბრუნება' : 'Reset to fastest'}
                          </Button>
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        {fallbackOrder.map((item, idx) => {
                          const meta = [...liveAvailable, ...catalogFallbacks].find((m) => m.id === item.id);
                          return (
                            <div
                              key={item.id}
                              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] px-3 py-1.5 text-xs"
                            >
                              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={item.enabled}
                                  onChange={() => toggleFallback(idx)}
                                  className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                                />
                                <span className="font-mono text-[11px] text-[var(--qg-text-muted)] tabular-nums">#{idx + 1}</span>
                                <span
                                  className={`truncate font-mono ${
                                    item.enabled ? 'text-[var(--qg-text)]' : 'text-[var(--qg-text-muted)] line-through'
                                  }`}
                                >
                                  {item.id}
                                </span>
                                {meta?.available && (
                                  <span className="shrink-0 text-[10px] text-[var(--qg-success)]">
                                    {isKa ? 'ხელმისაწვდომია' : 'live'}
                                  </span>
                                )}
                              </label>
                              <div className="flex items-center gap-1">
                                <IconButton size="xs" onClick={() => moveFallback(idx, -1)} disabled={idx === 0} title="Move up">
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </IconButton>
                                <IconButton
                                  size="xs"
                                  onClick={() => moveFallback(idx, 1)}
                                  disabled={idx === fallbackOrder.length - 1}
                                  title="Move down"
                                >
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </IconButton>
                                <IconButton
                                  size="xs"
                                  onClick={() => removeFallback(idx)}
                                  disabled={fallbackOrder.length <= 1}
                                  title="Remove"
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-[var(--qg-error)]" />
                                </IconButton>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      {addableReserveModels.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <Select
                            value={addReserveModelId}
                            onChange={(e) => setAddReserveModelId(e.target.value)}
                            className="min-w-[220px] flex-1"
                          >
                            <option value="">
                              {isKa ? 'აირჩიე სარეზერვო მოდელი დასამატებლად…' : 'Select a reserve model to add…'}
                            </option>
                            {addableReserveModels.map((m) => (
                              <option key={m.id} value={m.id}>
                                {formatOptionLabel(m)}
                              </option>
                            ))}
                          </Select>
                          <Button
                            variant="subtle"
                            size="sm"
                            leftIcon={<Plus className="h-3.5 w-3.5" />}
                            onClick={addReserveModel}
                            disabled={!addReserveModelId}
                          >
                            {isKa ? 'დამატება' : 'Add'}
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              <label className="flex cursor-pointer items-center gap-3 text-xs text-[var(--qg-text-secondary)]">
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
                  className={`space-y-1 rounded-lg border p-3.5 text-xs ${
                    geminiTestResult.ok
                      ? 'border-[var(--qg-success)]/35 bg-[var(--qg-success)]/8 text-[var(--qg-text)]'
                      : 'border-[var(--qg-error)]/35 bg-[var(--qg-error)]/8 text-[var(--qg-text)]'
                  }`}
                >
                  <div className="flex items-center justify-between font-mono text-[11px] text-[var(--qg-text-muted)]">
                    <span>{geminiTestResult.model}</span>
                    <span className="tabular-nums">
                      {geminiTestResult.usage?.durationMs !== undefined ? `${geminiTestResult.usage.durationMs} ms` : ''}
                      {geminiTestResult.usage?.inputTokens !== undefined && geminiTestResult.usage?.outputTokens !== undefined
                        ? ` · ${geminiTestResult.usage.inputTokens} in / ${geminiTestResult.usage.outputTokens} out tok`
                        : ''}
                    </span>
                  </div>
                  {geminiTestResult.ok ? (
                    <div className="text-sm font-medium text-[var(--qg-text)]">{geminiTestResult.sampleTranslation}</div>
                  ) : (
                    <div className="text-[var(--qg-error)]">{geminiTestResult.error}</div>
                  )}
                </div>
              )}

              <div className="flex items-start gap-2 text-[11px] text-[var(--qg-text-muted)]">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--qg-success)]" />
                <span>{isKa ? GEMINI_PRIVACY_NOTICE_KA : GEMINI_PRIVACY_NOTICE_EN}</span>
              </div>
            </Panel>
          )}

          {activeTab === 'general' && (
            <Panel className="space-y-4 p-6">
              <h2 className="text-sm font-semibold text-[var(--qg-text)]">
                {isKa ? 'ზოგადი და წარმადობა' : 'General & Performance'}
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs text-[var(--qg-text-muted)]">
                    {isKa ? 'ინტერფეისის ენა' : 'Interface Language'}
                  </label>
                  <Select
                    value={settings.interfaceLang}
                    onChange={(e) => onUpdateSettings({ interfaceLang: e.target.value as InterfaceLang })}
                    className="w-full"
                  >
                    <option value="ka">ქართული (Georgian)</option>
                    <option value="en">English</option>
                  </Select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs text-[var(--qg-text-muted)]">
                    {isKa ? 'ნაგულისხმევი თარგმნის რეჟიმი' : 'Default Translation Mode'}
                  </label>
                  <Select
                    value={settings.defaultTranslationMode}
                    onChange={(e) => onUpdateSettings({ defaultTranslationMode: e.target.value as TranslationMode })}
                    className="w-full"
                  >
                    {(Object.keys(MODE_LABELS) as TranslationMode[]).map((m) => (
                      <option key={m} value={m}>
                        {MODE_LABELS[m][lang]}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs text-[var(--qg-text-muted)]">
                    {isKa ? 'დამუშავების რეჟიმი' : 'Processing Mode'}
                  </label>
                  <Select
                    value={settings.processingMode ?? 'balanced'}
                    onChange={(e) => onUpdateSettings({ processingMode: e.target.value as ProcessingMode })}
                    className="w-full"
                  >
                    <option value="balanced">{isKa ? 'ბალანსირებული (რეკომენდებული)' : 'Balanced (recommended)'}</option>
                    <option value="performance">{isKa ? 'მაღალი წარმადობა' : 'Performance'}</option>
                    <option value="conservative">{isKa ? 'ეკონომიური / უსაფრთხო' : 'Conservative'}</option>
                  </Select>
                </div>
                <label className="flex cursor-pointer items-center gap-3 pt-4 text-xs text-[var(--qg-text-secondary)]">
                  <input
                    type="checkbox"
                    checked={settings.requireInstallConfirmation}
                    onChange={(e) => onUpdateSettings({ requireInstallConfirmation: e.target.checked })}
                    className="h-4 w-4 accent-[var(--qg-accent)]"
                  />
                  <span>{isKa ? 'თამაშში დაყენებამდე დადასტურების მოთხოვნა' : 'Confirm before installing patches'}</span>
                </label>
                {isDesktop && (
                  <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-4 py-3 text-xs text-[var(--qg-text-secondary)] sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={(settings.closeToTray ?? settings.minimizeToTray) !== false}
                      onChange={(e) =>
                        onUpdateSettings({ closeToTray: e.target.checked, minimizeToTray: e.target.checked })
                      }
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--qg-accent)]"
                    />
                    <span className="space-y-0.5">
                      <span className="block font-medium text-[var(--qg-text)]">
                        {isKa ? 'დახურვისას სისტემურ თრეიში დამალვა' : 'Close to System Tray'}
                      </span>
                      <span className="block text-[11px] text-[var(--qg-text-muted)]">
                        {isKa
                          ? 'ჩართვისას X ღილაკით დახურვისას QartuGame დაიმალება Windows System Tray-ში და გააგრძელებს ფონურ მუშაობას (ჩაკეცვა ჩვეულებრივ ტოვებს ფანჯარას Taskbar-ში). სრულად გამოსვლა ხდება თრეის მენიუდან („გასვლა“).'
                          : 'When enabled, clicking the close (X) button hides QartuGame to the Windows System Tray so background tasks keep running (Minimize keeps the window in the Taskbar normally). Use Exit in the tray menu to quit fully.'}
                      </span>
                    </span>
                  </label>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-4 py-3 text-xs">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="font-medium text-[var(--qg-text)]">
                    {isKa ? 'შენახული Oodle ბიბლიოთეკა (oo2core_*.dll)' : 'Configured Oodle Compression Library (oo2core_*.dll)'}
                  </div>
                  <div className="truncate font-mono text-[11px] text-[var(--qg-text-muted)]" title={settings.oodleDllPath || ''}>
                    {settings.oodleDllPath
                      ? settings.oodleDllPath
                      : isKa
                        ? 'არ არის არჩეული (საჭიროა მხოლოდ Oodle-კომპრესირებული .pak არქივებისთვის)'
                        : 'Not configured (optional; only needed for Oodle-compressed .pak files)'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {settings.oodleDllPath && isDesktop && (
                    <Button
                      variant="danger"
                      size="xs"
                      onClick={() => {
                        void window.qartuAPI?.oodleClearConfig();
                        onUpdateSettings({ oodleDllPath: undefined });
                      }}
                    >
                      {isKa ? 'გასუფთავება' : 'Clear'}
                    </Button>
                  )}
                  <Button variant="subtle" size="xs" onClick={() => onNavigate('tools')}>
                    {isKa ? 'მართვა და ტესტი →' : 'Configure / Test →'}
                  </Button>
                </div>
              </div>
            </Panel>
          )}

          {activeTab === 'ai' && (
            <Panel className="space-y-4 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-[var(--qg-text-muted)]" />
                  <h2 className="text-sm font-semibold text-[var(--qg-text)]">
                    {isKa ? 'არასავალდებულო ლოკალური AI (Ollama / llama.cpp)' : 'Optional Local AI Fallback (Ollama / llama.cpp)'}
                  </h2>
                </div>
                <Button variant="secondary" size="xs" leftIcon={<RefreshCw className="h-3.5 w-3.5" />} onClick={() => void handleCheckOllama()}>
                  {isKa ? 'შემოწმება' : 'Check Connection'}
                </Button>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs text-[var(--qg-text-muted)]">{isKa ? 'ლოკალური სერვერი' : 'Local Endpoint'}</label>
                  <Input
                    value={settings.aiEndpoint}
                    onChange={(e) => onUpdateSettings({ aiEndpoint: e.target.value })}
                    className="font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs text-[var(--qg-text-muted)]">{isKa ? 'Ollama მოდელი' : 'Ollama Model'}</label>
                  <Input
                    value={settings.selectedModelId}
                    onChange={(e) => onUpdateSettings({ selectedModelId: e.target.value })}
                    placeholder="translategemma:12b"
                    className="font-mono"
                  />
                </div>
              </div>

              {ollamaResult && <p className="text-xs text-[var(--qg-warning)]">{ollamaResult}</p>}
              {hardware?.detected && (
                <p className="font-mono text-xs text-[var(--qg-text-muted)] tabular-nums">
                  Hardware: {hardware.cpuModel} ({hardware.cpuCores} cores) · {hardware.totalRamGb} GB RAM ({hardware.freeRamGb} GB free)
                </p>
              )}
            </Panel>
          )}

          {activeTab === 'general' && (
            <Panel className="space-y-4 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <ImageIcon className="h-4 w-4 text-[var(--qg-accent-soft)]" />
                  <h2 className="text-sm font-semibold text-[var(--qg-text)]">
                    {isKa ? 'თამაშის ოფიციალური ქავერები (Steam · IGDB · RAWG)' : 'Official Game Cover Providers (Steam · IGDB · RAWG)'}
                  </h2>
                </div>
                {isDesktop && (
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="xs"
                      leftIcon={testingExt ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                      onClick={() => void handleTestExternalArtworkCreds()}
                      disabled={testingExt}
                    >
                      {isKa ? 'პროვაიდერების ტესტი' : 'Test Cover APIs'}
                    </Button>
                    {(extStatus?.twitchConfigured || extStatus?.rawgConfigured) && (
                      <Button
                        variant="danger"
                        size="xs"
                        onClick={async () => {
                          const cleared = await window.qartuAPI?.externalCredsClear();
                          if (cleared) setExtStatus(cleared.status);
                          setExtMsg({ ok: true, text: isKa ? 'გასაღებები გასუფთავდა.' : 'Metadata credentials cleared.' });
                        }}
                      >
                        {isKa ? 'წაშლა' : 'Clear'}
                      </Button>
                    )}
                  </div>
                )}
              </div>

              <p className="text-xs text-[var(--qg-text-secondary)]">
                {isKa
                  ? 'Steam Store ქავერები მუშაობს ავტომატურად API გასაღების გარეშე. Non-Steam თამაშებისთვის სურვილისამებრ შეგიძლიათ დაამატოთ IGDB (Twitch) ან RAWG გასაღებები.'
                  : 'Steam Store official covers work automatically with zero API keys. For non-Steam / Epic games, you may optionally configure IGDB (Twitch) or RAWG credentials below.'}
              </p>

              {isDesktop && (
                <div className="space-y-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <StatusText tone={extStatus?.twitchConfigured ? 'success' : 'neutral'}>
                      IGDB: {extStatus?.twitchConfigured ? `Configured (${extStatus.twitchClientIdHint})` : 'Optional / not set'}
                    </StatusText>
                    <StatusText tone={extStatus?.rawgConfigured ? 'success' : 'neutral'}>
                      RAWG: {extStatus?.rawgConfigured ? `Configured (${extStatus.rawgKeyHint})` : 'Optional / not set'}
                    </StatusText>
                    <button
                      type="button"
                      onClick={() => setShowExtSecrets((v) => !v)}
                      className="flex items-center gap-1 text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
                    >
                      {showExtSecrets ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      <span>{showExtSecrets ? (isKa ? 'დამალვა' : 'Hide') : isKa ? 'ჩვენება' : 'Show'}</span>
                    </button>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <Input
                      type={showExtSecrets ? 'text' : 'password'}
                      value={twitchIdInput}
                      onChange={(e) => setTwitchIdInput(e.target.value)}
                      placeholder="Twitch Client ID (IGDB)"
                      className="font-mono"
                    />
                    <Input
                      type={showExtSecrets ? 'text' : 'password'}
                      value={twitchSecretInput}
                      onChange={(e) => setTwitchSecretInput(e.target.value)}
                      placeholder="Twitch Client Secret (IGDB)"
                      className="font-mono"
                    />
                    <Input
                      type={showExtSecrets ? 'text' : 'password'}
                      value={rawgKeyInput}
                      onChange={(e) => setRawgKeyInput(e.target.value)}
                      placeholder="RAWG API Key"
                      className="font-mono"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--qg-text-muted)]">
                      {isKa ? 'გასაღებები ინახება დაშიფრულად Windows DPAPI-ით.' : 'Stored encrypted via Windows DPAPI.'}
                    </span>
                    <Button
                      variant="primary"
                      size="xs"
                      disabled={!twitchIdInput.trim() && !twitchSecretInput.trim() && !rawgKeyInput.trim()}
                      onClick={() => void handleSaveExternalArtworkCreds()}
                    >
                      {isKa ? 'გასაღებების შენახვა' : 'Save Cover Keys'}
                    </Button>
                  </div>

                  {extMsg && (
                    <p className={`text-[11px] ${extMsg.ok ? 'text-[var(--qg-success)]' : 'text-[var(--qg-error)]'}`}>
                      {extMsg.text}
                    </p>
                  )}
                </div>
              )}
            </Panel>
          )}

          {activeTab === 'storage' && (
            <>
              <Panel className="space-y-4 p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Database className="h-4 w-4 text-[var(--qg-accent-soft)]" />
                    <h2 className="text-sm font-semibold text-[var(--qg-text)]">
                      {isKa ? 'მონაცემთა ბაზის სტატუსი და სარეზერვო ასლი' : 'Database Engine & Backup'}
                    </h2>
                  </div>
                  {isDesktop && (
                    <Button variant="subtle" size="xs" onClick={() => void handleCreateBackup()}>
                      {isKa ? 'სარეზერვო ასლის შექმნა' : 'Create Backup'}
                    </Button>
                  )}
                </div>
                {dbInfo ? (
                  <div className="space-y-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4 text-xs">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--qg-text-secondary)]">
                      <span>
                        Driver:{' '}
                        <strong className={dbInfo.driver === 'sqlite' ? 'text-[var(--qg-success)]' : 'text-[var(--qg-warning)]'}>
                          {dbInfo.driver}
                        </strong>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">Schema v{dbInfo.schemaVersion}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{(dbInfo.fileSizeBytes / 1024).toFixed(1)} KB</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {dbInfo.projectCount} projects · {dbInfo.entryCount} entries
                      </span>
                    </div>
                    <div className="truncate font-mono text-[11px] text-[var(--qg-text-muted)]">{dbInfo.dbPath}</div>
                    {dbInfo.driverError && (
                      <div className="text-[11px] text-[var(--qg-warning)]">
                        {isKa
                          ? 'SQLite დრაივერი მიუწვდომელია — გამოიყენება ატომური JSON საცავი: '
                          : 'SQLite driver unavailable — using atomic JSON store: '}
                        {dbInfo.driverError}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-[var(--qg-text-muted)]">
                    {isKa
                      ? 'ბრაუზერის რეჟიმში მონაცემები ინახება localStorage-ში. Windows აპში გამოიყენება ლოკალური ბაზა.'
                      : 'Browser preview uses localStorage. The Windows desktop build stores data in the local database.'}
                  </div>
                )}
                {backupMsg && <p className="font-mono text-[11px] text-[var(--qg-success)]">{backupMsg}</p>}
              </Panel>

              <Panel className="space-y-4 p-6">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-[var(--qg-accent-soft)]" />
                  <h2 className="text-sm font-semibold text-[var(--qg-text)]">
                    {isKa ? 'Unreal Engine ტექნიკური ცოდნის ბაზა' : 'Local Unreal Engine Knowledge Base'}
                  </h2>
                </div>
                <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
                  <Input
                    value={kbTitle}
                    onChange={(e) => setKbTitle(e.target.value)}
                    placeholder={isKa ? 'სათაური…' : 'Title…'}
                  />
                  <Input
                    value={kbContent}
                    onChange={(e) => setKbContent(e.target.value)}
                    placeholder={isKa ? 'ტექნიკური ჩანაწერი (UE4/UE5, ფონტები, AES…)' : 'Technical note (UE4/UE5, fonts, AES…)'}
                  />
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => void handleAddKbEntry()}
                    disabled={!kbTitle.trim() || !kbContent.trim()}
                  >
                    {isKa ? 'დამატება' : 'Add'}
                  </Button>
                </div>
                <div className="divide-y divide-[var(--qg-border)] rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
                  {kbEntries.length === 0 ? (
                    <div className="p-4 text-center text-xs text-[var(--qg-text-muted)]">
                      {isKa ? 'ჩანაწერები იტვირთება დესკტოპ ბაზიდან.' : 'Knowledge base notes load from the desktop database.'}
                    </div>
                  ) : (
                    kbEntries.map((item) => (
                      <div key={item.id} className="space-y-1 p-4 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--qg-text)]">{item.title}</span>
                          <div className="flex items-center gap-2 text-[11px] text-[var(--qg-text-muted)]">
                            <span>{item.category}</span>
                            <button
                              type="button"
                              onClick={() => void handleDeleteKbEntry(item.id)}
                              className="text-[var(--qg-error)] hover:underline"
                            >
                              {isKa ? 'წაშლა' : 'Delete'}
                            </button>
                          </div>
                        </div>
                        <p className="leading-relaxed text-[var(--qg-text-secondary)]">{item.content}</p>
                      </div>
                    ))
                  )}
                </div>
              </Panel>

              <Panel className="space-y-4 p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[var(--qg-text)]">
                    {isKa ? 'დიაგნოსტიკა და მონაცემები' : 'Diagnostics & Storage'}
                  </h2>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="xs"
                      leftIcon={<Download className="h-3.5 w-3.5" />}
                      onClick={() =>
                        triggerFileDownload(
                          'qartugame-diagnostics.json',
                          JSON.stringify({ exportedAt: new Date().toISOString(), logs }, null, 2),
                          'application/json',
                        )
                      }
                    >
                      {isKa ? 'ლოგების ექსპორტი' : 'Export Logs'}
                    </Button>
                    <Button
                      variant="danger"
                      size="xs"
                      leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() => setConfirmClear(true)}
                    >
                      {isKa ? 'ლოკალური კეშის გასუფთავება' : 'Clear Local Cache'}
                    </Button>
                  </div>
                </div>

                {confirmClear && (
                  <InlineNotice
                    tone="error"
                    action={
                      <div className="flex items-center gap-2">
                        <Button variant="ghost" size="xs" onClick={() => setConfirmClear(false)}>
                          {isKa ? 'არა' : 'Cancel'}
                        </Button>
                        <Button
                          variant="danger"
                          size="xs"
                          onClick={() => {
                            onClearBrowserData();
                            setConfirmClear(false);
                          }}
                        >
                          {isKa ? 'დიახ' : 'Clear'}
                        </Button>
                      </div>
                    }
                  >
                    {isKa ? 'დარწმუნებული ხართ, რომ გსურთ ლოკალური მონაცემების გასუფთავება?' : 'Clear all cached local projects and translations?'}
                  </InlineNotice>
                )}

                <div className="divide-y divide-[var(--qg-border)] rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]">
                  {logs.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[var(--qg-text-muted)]">
                      {isKa ? 'დიაგნოსტიკური ჩანაწერები ჯერ არ არის.' : 'No diagnostic events recorded yet.'}
                    </div>
                  ) : (
                    logs.slice(0, 40).map((log) => (
                      <div key={log.id} className="space-y-1 p-3.5 text-xs">
                        <div className="flex items-center justify-between text-[11px]">
                          <span
                            className={
                              log.level === 'error'
                                ? 'font-semibold text-[var(--qg-error)]'
                                : log.level === 'warn'
                                  ? 'text-[var(--qg-warning)]'
                                  : 'text-[var(--qg-text-muted)]'
                            }
                          >
                            {log.operation} {log.fileOrArchive ? `· ${log.fileOrArchive}` : ''}
                          </span>
                          <span className="font-mono text-[var(--qg-text-muted)] tabular-nums">
                            {new Date(log.timestamp).toLocaleString()}
                          </span>
                        </div>
                        <div className="text-[var(--qg-text)]">{isKa ? log.messageKa : log.messageEn}</div>
                        {(log.recoveryHintKa || log.recoveryHintEn) && (
                          <div className="text-[11px] text-[var(--qg-accent-soft)]">
                            {isKa ? log.recoveryHintKa : log.recoveryHintEn}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </Panel>
            </>
          )}
        </div>
      )}
    </div>
  );
}
