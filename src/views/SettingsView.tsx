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
  DiagnosticLogEntry,
  ExternalMetadataProviderStatus,
  GeminiFallbackPolicy,
  GeminiKeyStatus,
  GeminiTestResponse,
  GeminiThinkingLevel,
  HardwareInfo,
  InterfaceLang,
  NavSection,
  TranslationMode,
} from '../shared/types';
import { MODE_LABELS } from '../shared/i18n';
import { triggerFileDownload } from '../shared/fileFormats';
import { getGeminiKeyStatus, runGeminiModelTest } from '../shared/geminiClient';
import { GEMINI_PRIVACY_NOTICE_EN, GEMINI_PRIVACY_NOTICE_KA } from '../shared/geminiPrompts';

interface SettingsViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  settings: AppSettings;
  hardware: HardwareInfo | null;
  logs: DiagnosticLogEntry[];
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onNavigate: (section: NavSection) => void;
  onClearBrowserData: () => void;
}

export function SettingsView({
  lang,
  isDesktop,
  settings,
  hardware,
  logs,
  onUpdateSettings,
  onNavigate,
  onClearBrowserData,
}: SettingsViewProps) {
  const isKa = lang === 'ka';
  const [keyStatus, setKeyStatus] = useState<GeminiKeyStatus | null>(null);
  const [desktopKeyInput, setDesktopKeyInput] = useState('');
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyMsg, setKeyMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [testingGemini, setTestingGemini] = useState(false);
  const [geminiTestResult, setGeminiTestResult] = useState<GeminiTestResponse | null>(null);

  const [ollamaResult, setOllamaResult] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const [extStatus, setExtStatus] = useState<ExternalMetadataProviderStatus | null>(null);
  const [twitchIdInput, setTwitchIdInput] = useState('');
  const [twitchSecretInput, setTwitchSecretInput] = useState('');
  const [rawgKeyInput, setRawgKeyInput] = useState('');
  const [showExtSecrets, setShowExtSecrets] = useState(false);
  const [extMsg, setExtMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingExt, setTestingExt] = useState(false);

  const refreshKeyStatus = async () => {
    const ks = await getGeminiKeyStatus();
    setKeyStatus(ks);
    if (isDesktop && window.qartuAPI?.externalCredsGetStatus) {
      const es = await window.qartuAPI.externalCredsGetStatus();
      setExtStatus(es);
    }
  };

  useEffect(() => {
    void refreshKeyStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    <div className="mx-auto max-w-[1100px] space-y-6 p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-bold text-white">{isKa ? 'პარამეტრები' : 'Settings'}</h1>
        <p className="mt-1 text-xs text-slate-400">
          {isKa
            ? 'ინტერფეისის ენა, Google Gemini AI კონფიგურაცია, არასავალდებულო Ollama, სარეზერვო ასლები და დიაგნოსტიკა.'
            : 'Interface language, Google Gemini AI configuration, optional local Ollama, backups, and diagnostics.'}
        </p>
      </div>

      {/* Primary AI Provider: Google Gemini */}
      <section className="space-y-5 rounded-xl border border-[#2B3D5E] bg-[#111724] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#38BDF8]" />
            <h2 className="text-sm font-semibold text-white">
              {isKa ? 'AI პროვაიდერი → Google Gemini (მთავარი)' : 'AI Provider → Google Gemini (Primary)'}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onNavigate('models')}
              className="rounded-lg border border-[#2E3D5A] px-3 py-1.5 text-xs text-[#38BDF8] hover:bg-[#172033]"
            >
              {isKa ? 'მოდელების მართვა' : 'Compare Live Models'}
            </button>
            <button
              onClick={() => void handleTestGemini()}
              disabled={testingGemini}
              className="flex items-center gap-1.5 rounded-lg bg-[#38BDF8] px-3 py-1.5 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] disabled:opacity-50"
            >
              {testingGemini ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              <span>{isKa ? 'კავშირის ტესტი' : 'Test Connection'}</span>
            </button>
          </div>
        </div>

        {/* Key Management: Server-managed in browser preview; DPAPI encrypted input ONLY in Electron desktop */}
        <div className="space-y-3 rounded-lg border border-[#212C42] bg-[#0B0F17] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-white">
              <KeyRound className="h-3.5 w-3.5 text-[#38BDF8]" />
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

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#1E2A42] bg-[#111724] px-3 py-2">
            <span className="text-xs text-slate-200">
              {isKa
                ? 'შექმენი ან აიღე შენი Gemini API Key, დააკოპირე და ჩასვი აქ.'
                : 'Create or obtain your Gemini API Key, copy it, and paste it here.'}
            </span>
            {isDesktop && window.qartuAPI ? (
              <button
                type="button"
                onClick={() => void window.qartuAPI?.openExternalSafe('https://aistudio.google.com/app/apikey')}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-2.5 py-1 text-[11px] font-medium text-[#38BDF8] hover:bg-[#38BDF8]/20"
              >
                <ExternalLink className="h-3 w-3" />
                <span>{isKa ? 'Gemini API Key-ს მიღება' : 'Get Gemini API Key'}</span>
              </button>
            ) : (
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-2.5 py-1 text-[11px] font-medium text-[#38BDF8] hover:bg-[#38BDF8]/20"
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
                    className="w-full rounded-lg border border-[#232F46] bg-[#111724] py-1.5 pl-3 pr-9 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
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
                  className="rounded-lg bg-[#38BDF8] px-3 py-1.5 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] disabled:opacity-40"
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
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'აქტიური პროვაიდერი' : 'Active AI Provider'}</label>
            <select
              value={settings.aiProvider}
              onChange={(e) => {
                const next = e.target.value as AppSettings['aiProvider'];
                onUpdateSettings({ aiProvider: next, localOnlyMode: next === 'ollama' || next === 'llamacpp' });
              }}
              className="w-full rounded-lg border border-[#232F46] bg-[#0B0F17] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
            >
              <option value="gemini">Google Gemini (Primary)</option>
              <option value="ollama">Ollama (Optional Local)</option>
              <option value="llamacpp">llama.cpp (Optional Local)</option>
              <option value="none">{isKa ? 'გამორთული (მხოლოდ ხელით)' : 'Disabled (manual only)'}</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'მთავარი Gemini მოდელი' : 'Primary Gemini Model'}</label>
            <input
              value={settings.geminiModelId}
              onChange={(e) => onUpdateSettings({ geminiModelId: e.target.value })}
              placeholder="gemini-helium"
              className="w-full rounded-lg border border-[#232F46] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'სარეზერვო მოდელი' : 'Backup Model'}</label>
            <input
              value={settings.geminiBackupModelId}
              onChange={(e) => onUpdateSettings({ geminiBackupModelId: e.target.value })}
              placeholder="gemini-3.8-flash"
              className="w-full rounded-lg border border-[#232F46] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'შეცდომაზე რეაგირება' : 'Fallback Policy'}</label>
            <select
              value={settings.geminiFallbackPolicy}
              onChange={(e) => onUpdateSettings({ geminiFallbackPolicy: e.target.value as GeminiFallbackPolicy })}
              className="w-full rounded-lg border border-[#232F46] bg-[#0B0F17] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
            >
              <option value="ask">{isKa ? 'მკითხე გადართვამდე' : 'Ask before switching'}</option>
              <option value="stop">{isKa ? 'გაჩერდი შეცდომაზე' : 'Stop on error'}</option>
              <option value="fallback_to_backup">{isKa ? 'სარეზერვო მოდელზე გადართვა' : 'Use backup model'}</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'ფიქრის სიღრმე' : 'Thinking Level'}</label>
            <select
              value={settings.geminiThinkingLevel}
              onChange={(e) => onUpdateSettings({ geminiThinkingLevel: e.target.value as GeminiThinkingLevel })}
              className="w-full rounded-lg border border-[#232F46] bg-[#0B0F17] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
            >
              <option value="minimal">minimal</option>
              <option value="low">low</option>
              <option value="medium">medium</option>
              <option value="high">high</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'პარტიის ზომა' : 'Batch Size'}</label>
              <input
                type="number"
                min={1}
                max={40}
                value={settings.aiBatchSize}
                onChange={(e) => onUpdateSettings({ aiBatchSize: Math.max(1, Math.min(40, Number(e.target.value) || 12)) })}
                className="w-full rounded-lg border border-[#232F46] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'პარალელურობა' : 'Concurrency'}</label>
              <input
                type="number"
                min={1}
                max={4}
                value={settings.aiConcurrency}
                onChange={(e) => onUpdateSettings({ aiConcurrency: Math.max(1, Math.min(4, Number(e.target.value) || 1)) })}
                className="w-full rounded-lg border border-[#232F46] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-3 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={settings.geminiAutoReview}
            onChange={(e) => onUpdateSettings({ geminiAutoReview: e.target.checked })}
            className="h-4 w-4 accent-[#38BDF8]"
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

      {/* General */}
      <section className="space-y-4 rounded-xl border border-[#212C42] bg-[#111724] p-6">
        <h2 className="text-sm font-semibold text-white">{isKa ? 'ზოგადი' : 'General'}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'ინტერფეისის ენა' : 'Interface Language'}</label>
            <select
              value={settings.interfaceLang}
              onChange={(e) => onUpdateSettings({ interfaceLang: e.target.value as InterfaceLang })}
              className="w-full rounded-lg border border-[#232F46] bg-[#0B0F17] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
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
              className="w-full rounded-lg border border-[#232F46] bg-[#0B0F17] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
            >
              {(Object.keys(MODE_LABELS) as TranslationMode[]).map((m) => (
                <option key={m} value={m}>{MODE_LABELS[m][lang]}</option>
              ))}
            </select>
          </div>
          <label className="flex cursor-pointer items-center gap-3 text-xs text-slate-200">
            <input
              type="checkbox"
              checked={settings.requireInstallConfirmation}
              onChange={(e) => onUpdateSettings({ requireInstallConfirmation: e.target.checked })}
              className="h-4 w-4 accent-[#38BDF8]"
            />
            <span>{isKa ? 'თამაშში დაყენებამდე დადასტურების მოთხოვნა' : 'Confirm before installing patches'}</span>
          </label>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#212C42] bg-[#0B0F17] px-4 py-3 text-xs">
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
              className="rounded-lg border border-[#2E3D5A] px-3 py-1 text-[11px] text-[#38BDF8] hover:bg-[#172033]"
            >
              {isKa ? 'მართვა და ტესტი →' : 'Configure / Test →'}
            </button>
          </div>
        </div>
      </section>

      {/* Optional Local AI (Ollama) */}
      <section className="space-y-4 rounded-xl border border-[#212C42] bg-[#111724] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-slate-400" />
            <h2 className="text-sm font-semibold text-white">
              {isKa ? 'არასავალდებულო ლოკალური AI (Ollama / llama.cpp)' : 'Optional Local AI Fallback (Ollama / llama.cpp)'}
            </h2>
          </div>
          <button
            onClick={() => void handleCheckOllama()}
            className="flex items-center gap-1.5 rounded-lg border border-[#2E3D5A] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#172033]"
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
              className="w-full rounded-lg border border-[#232F46] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-slate-400">{isKa ? 'Ollama მოდელი' : 'Ollama Model'}</label>
            <input
              value={settings.selectedModelId}
              onChange={(e) => onUpdateSettings({ selectedModelId: e.target.value })}
              placeholder="translategemma:12b"
              className="w-full rounded-lg border border-[#232F46] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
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

      {/* Official Game Cover Providers (Steam automatic + optional IGDB / RAWG) */}
      <section className="space-y-4 rounded-xl border border-[#212C42] bg-[#111724] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ImageIcon className="h-4 w-4 text-[#38BDF8]" />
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
                className="flex items-center gap-1.5 rounded-lg border border-[#2E3D5A] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#172033] disabled:opacity-40"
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
          <div className="space-y-3 rounded-lg border border-[#212C42] bg-[#0B0F17] p-4">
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
                className="rounded-lg border border-[#232F46] bg-[#111724] px-3 py-1.5 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
              />
              <input
                type={showExtSecrets ? 'text' : 'password'}
                value={twitchSecretInput}
                onChange={(e) => setTwitchSecretInput(e.target.value)}
                placeholder="Twitch Client Secret (IGDB)"
                className="rounded-lg border border-[#232F46] bg-[#111724] px-3 py-1.5 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
              />
              <input
                type={showExtSecrets ? 'text' : 'password'}
                value={rawgKeyInput}
                onChange={(e) => setRawgKeyInput(e.target.value)}
                placeholder="RAWG API Key"
                className="rounded-lg border border-[#232F46] bg-[#111724] px-3 py-1.5 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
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
                className="rounded-lg bg-[#38BDF8] px-3.5 py-1.5 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] disabled:opacity-40"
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

      {/* Diagnostics & Data Management */}
      <section className="space-y-4 rounded-xl border border-[#212C42] bg-[#111724] p-6">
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
              className="flex items-center gap-1.5 rounded-lg border border-[#2E3D5A] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#172033]"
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
              <button onClick={() => setConfirmClear(false)} className="rounded border border-[#2E3D5A] px-2.5 py-1 text-slate-200">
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

        <div className="divide-y divide-[#1A2336] rounded-lg border border-[#212C42] bg-[#0B0F17]">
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
                  <div className="text-[11px] text-[#38BDF8]">{isKa ? log.recoveryHintKa : log.recoveryHintEn}</div>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
