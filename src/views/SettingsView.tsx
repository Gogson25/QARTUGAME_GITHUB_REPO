import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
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
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyMsg, setKeyMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [testingGemini, setTestingGemini] = useState(false);
  const [geminiTestResult, setGeminiTestResult] = useState<GeminiTestResponse | null>(null);

  const [ollamaResult, setOllamaResult] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const refreshKeyStatus = async () => {
    const ks = await getGeminiKeyStatus();
    setKeyStatus(ks);
  };

  useEffect(() => {
    void refreshKeyStatus();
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
      const res = await runGeminiModelTest(settings.geminiModelId || 'gemini-helium');
      setGeminiTestResult(res);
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
            <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${keyStatus?.configured ? 'text-emerald-400' : 'text-amber-400'}`}>
              {keyStatus?.configured ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
              {keyStatus?.configured
                ? isKa ? `კონფიგურირებულია ${keyStatus.maskedHint ? `(${keyStatus.maskedHint})` : ''}` : `Configured ${keyStatus.maskedHint ? `(${keyStatus.maskedHint})` : ''}`
                : isKa ? 'არ არის კონფიგურირებული' : 'Not configured'}
            </span>
          </div>

          {isDesktop ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                <input
                  type="password"
                  value={desktopKeyInput}
                  onChange={(e) => setDesktopKeyInput(e.target.value)}
                  placeholder={isKa ? 'ჩასვი Gemini API გასაღები (დაიშიფრება DPAPI-ით)' : 'Enter Gemini API key (encrypted via Windows DPAPI)'}
                  className="min-w-[260px] flex-1 rounded-lg border border-[#232F46] bg-[#111724] px-3 py-1.5 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                />
                <button
                  onClick={() => void handleSaveDesktopKey()}
                  disabled={keyBusy || !desktopKeyInput.trim()}
                  className="rounded-lg bg-[#38BDF8] px-3 py-1.5 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] disabled:opacity-40"
                >
                  {isKa ? 'დაშიფრულად შენახვა' : 'Save Encrypted'}
                </button>
                {keyStatus?.source === 'windows_dpapi' && (
                  <button
                    onClick={() => void handleClearDesktopKey()}
                    disabled={keyBusy}
                    className="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs text-red-300 hover:bg-red-500/10"
                  >
                    {isKa ? 'წაშლა' : 'Clear'}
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
