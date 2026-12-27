import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Compass,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  Palette,
  Play,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type {
  GeminiKeyStatus,
  GeminiTestResponse,
  InterfaceLang,
  OnboardingState,
  ThemePresetId,
  ThemeSettings,
} from '../shared/types';
import {
  AMBIENT_EFFECT_OPTIONS,
  getPresetById,
  getSeasonalFeaturedPresetIds,
  migrateThemeSettings,
  recordRecentPreset,
  resolveFullThemeTokens,
  THEME_PRESETS,
} from '../shared/themes';
import { ONBOARDING_TOTAL_STEPS } from '../shared/onboarding';
import { runGeminiModelTest } from '../shared/geminiClient';
import { QartuLogo } from './QartuLogo';
import { ThemeEnvironment, ThemePreviewCard } from './themes/ThemeEnvironment';
import { Button } from './ui/Primitives';

interface WelcomeOnboardingModalProps {
  open: boolean;
  lang: InterfaceLang;
  isDesktop: boolean;
  theme?: ThemeSettings;
  geminiModelId: string;
  onboarding: OnboardingState;
  onChangeLang: (lang: InterfaceLang) => void;
  onApplyTheme: (next: ThemeSettings) => void;
  onPreviewThemeChange?: (draft: ThemeSettings | null) => void;
  onStepChange: (nextStep: number) => void;
  onSkip: () => void;
  onComplete: (opts: {
    startTour: boolean;
    geminiSkipped: boolean;
    geminiConfiguredAtOnboarding: boolean;
  }) => void;
}

const CURATED_BASE_IDS: Array<Exclude<ThemePresetId, 'custom'>> = [
  'georgian_highlands',
  'christmas_eve',
  'aurora_borealis',
  'halloween_night',
  'sakura_evening',
  'midnight_space',
];

export function WelcomeOnboardingModal({
  open,
  lang,
  isDesktop,
  theme,
  geminiModelId,
  onboarding,
  onChangeLang,
  onApplyTheme,
  onPreviewThemeChange,
  onStepChange,
  onSkip,
  onComplete,
}: WelcomeOnboardingModalProps) {
  const isKa = lang === 'ka';
  const step = Math.max(0, Math.min(ONBOARDING_TOTAL_STEPS - 1, onboarding.currentStep));
  const currentTheme = useMemo(() => migrateThemeSettings(theme), [theme]);

  const [keyStatus, setKeyStatus] = useState<GeminiKeyStatus | null>(null);
  const [keyInput, setKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyFeedback, setKeyFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingKey, setTestingKey] = useState(false);
  const [testResult, setTestResult] = useState<GeminiTestResponse | null>(null);
  const [geminiSkipped, setGeminiSkipped] = useState(Boolean(onboarding.geminiSkipped));
  const [geminiConfiguredNow, setGeminiConfiguredNow] = useState(Boolean(onboarding.geminiConfiguredAtOnboarding));

  // Build curated theme showcase putting current month's featured seasonal presets first (up to 9 total)
  const showcasePresets = useMemo(() => {
    const seasonal = getSeasonalFeaturedPresetIds();
    const orderedIds = Array.from(new Set([...seasonal, ...CURATED_BASE_IDS])).slice(0, 9);
    return orderedIds
      .map((id) => THEME_PRESETS.find((p) => p.id === id))
      .filter((p): p is (typeof THEME_PRESETS)[number] => Boolean(p));
  }, []);

  useEffect(() => {
    if (!open || !isDesktop || !window.qartuAPI?.geminiGetKeyStatus) return;
    void window.qartuAPI
      .geminiGetKeyStatus()
      .then((status) => {
        setKeyStatus(status);
        if (status?.configured) setGeminiConfiguredNow(true);
      })
      .catch(() => {});
  }, [open, isDesktop]);

  useEffect(() => {
    if (!open) {
      onPreviewThemeChange?.(null);
    }
  }, [open, onPreviewThemeChange]);

  if (!open) return null;

  const handleSelectTheme = (presetId: Exclude<ThemePresetId, 'custom'>) => {
    const preset = getPresetById(presetId);
    const next = migrateThemeSettings({
      ...currentTheme,
      presetId,
      customHex: preset.palette.accent,
      paletteMode: 'auto',
      customPalette: {},
      backgroundStyle: preset.backgroundStyle,
      gradientColorA: preset.gradientColorA,
      gradientColorB: preset.gradientColorB,
      ambient: {
        ...currentTheme.ambient,
        primary: preset.defaultAmbient,
        secondary: preset.defaultSecondaryAmbient,
        enabled: preset.defaultAmbient !== 'none',
      },
      recentPresetIds: recordRecentPreset(currentTheme.recentPresetIds, presetId),
    });
    onApplyTheme(next);
  };

  const handleToggleAmbient = () => {
    const next = migrateThemeSettings({
      ...currentTheme,
      ambient: {
        ...currentTheme.ambient,
        enabled: !currentTheme.ambient.enabled,
      },
    });
    onApplyTheme(next);
  };

  const handleSaveKey = async () => {
    if (!isDesktop || !window.qartuAPI?.geminiSaveKey || !keyInput.trim()) return;
    setKeyBusy(true);
    setKeyFeedback(null);
    try {
      const res = await window.qartuAPI.geminiSaveKey(keyInput.trim());
      if (res.ok) {
        setKeyInput('');
        setShowKey(false);
        setKeyStatus(res.status);
        setGeminiConfiguredNow(true);
        setGeminiSkipped(false);
        setKeyFeedback({
          ok: true,
          text: isKa
            ? 'API გასაღები დაშიფრულად შეინახა Windows DPAPI-ით.'
            : 'API key encrypted and saved with Windows DPAPI.',
        });
      } else {
        setKeyFeedback({ ok: false, text: res.error ?? (isKa ? 'შენახვა ვერ მოხერხდა.' : 'Failed to save API key.') });
      }
    } catch (err) {
      setKeyFeedback({
        ok: false,
        text: err instanceof Error ? err.message : isKa ? 'შენახვის შეცდომა.' : 'Save error.',
      });
    } finally {
      setKeyBusy(false);
    }
  };

  const handleTestKey = async () => {
    setTestingKey(true);
    setTestResult(null);
    try {
      const res = await runGeminiModelTest(geminiModelId || 'gemini-2.5-flash');
      setTestResult(res);
      if (res.ok) {
        setGeminiConfiguredNow(true);
        setGeminiSkipped(false);
      }
    } catch (err) {
      setTestResult({
        ok: false,
        model: geminiModelId,
        sampleSource: '',
        sampleTranslation: '',
        error: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setTestingKey(false);
    }
  };

  const resolvedTheme = resolveFullThemeTokens(currentTheme);
  const activePresetMeta = getPresetById(currentTheme.presetId);
  const stepLabels = isKa
    ? ['მისალმება', 'იერსახე', 'Gemini AI', 'დაწყება']
    : ['Welcome', 'Appearance', 'Gemini AI', 'Ready'];

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/72 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={isKa ? 'QartuGame საწყისი კონფიგურაცია' : 'QartuGame Welcome Setup'}
    >
      <div className="qg-slide-up relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--qg-border-strong)] bg-[var(--qg-canvas)] shadow-[var(--qg-shadow-elevated)]">
        {/* Live illustrated theme environment backdrop inside modal */}
        <ThemeEnvironment theme={currentTheme} variant="preview" className="opacity-65" />

        {/* Header */}
        <div className="relative z-10 flex items-center justify-between gap-3 border-b border-[var(--qg-border)] bg-[var(--qg-rail)]/88 px-5 py-3.5 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <QartuLogo size={26} />
            <div>
              <div className="text-sm font-bold text-[var(--qg-text)]">QartuGame</div>
              <div className="text-[10.5px] text-[var(--qg-text-muted)]">
                {isKa ? 'საწყისი კონფიგურაცია' : 'First-Time Setup'} · {step + 1}/{ONBOARDING_TOTAL_STEPS}
              </div>
            </div>
          </div>

          <div className="hidden items-center gap-1.5 sm:flex">
            {stepLabels.map((label, idx) => (
              <button
                key={label}
                type="button"
                onClick={() => onStepChange(idx)}
                className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  idx === step
                    ? 'bg-[var(--qg-accent)]/18 text-[var(--qg-accent-soft)]'
                    : idx < step
                      ? 'text-[var(--qg-success)]'
                      : 'text-[var(--qg-text-muted)] hover:text-[var(--qg-text-secondary)]'
                }`}
              >
                <span
                  className={`flex h-4 w-4 items-center justify-center rounded-full text-[9.5px] font-bold ${
                    idx === step
                      ? 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)]'
                      : idx < step
                        ? 'bg-[var(--qg-success)]/20 text-[var(--qg-success)]'
                        : 'bg-[var(--qg-surface)] text-[var(--qg-text-muted)]'
                  }`}
                >
                  {idx < step ? <Check className="h-2.5 w-2.5" /> : idx + 1}
                </span>
                <span>{label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onSkip}
            title={isKa ? 'გამოტოვება' : 'Skip setup'}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--qg-text-muted)] hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)]"
          >
            <span>{isKa ? 'გამოტოვება' : 'Skip'}</span>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="relative z-10 flex-1 overflow-y-auto px-6 py-6">
          {/* STEP 0: Welcome & Language */}
          {step === 0 && (
            <div className="mx-auto max-w-xl space-y-6 text-center">
              <div className="flex justify-center">
                <div className="rounded-2xl border border-[var(--qg-border-strong)] bg-[var(--qg-surface)]/80 p-3 shadow-lg">
                  <QartuLogo size={54} />
                </div>
              </div>
              <div className="space-y-2">
                <h2 className="font-[var(--font-display)] text-2xl font-bold tracking-tight text-[var(--qg-text)]">
                  {isKa ? 'მოგესალმები QartuGame-ში' : 'Welcome to QartuGame'}
                </h2>
                <p className="text-xs leading-relaxed text-[var(--qg-text-secondary)]">
                  {isKa
                    ? 'ლოკალური სტუდია Unreal Engine 4 და 5 თამაშების ქართულად სრული, ბუნებრივი ლოკალიზაციისთვის — ფონტების აუდიტით, AI თარგმნით და უსაფრთხო .pak პატჩებით.'
                    : 'Your local-first studio for natural Georgian localization of Unreal Engine 4 & 5 games — with font auditing, Gemini AI assistance, and safe .pak patch building.'}
                </p>
              </div>

              {/* Language selector */}
              <div className="space-y-2.5 text-left">
                <div className="flex items-center justify-center gap-1.5 text-xs font-medium text-[var(--qg-text-secondary)]">
                  <Globe className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
                  <span>{isKa ? 'აირჩიე ინტერფეისის ენა' : 'Choose your interface language'}</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => onChangeLang('ka')}
                    className={`rounded-xl border p-4 text-left transition-all ${
                      lang === 'ka'
                        ? 'border-[var(--qg-accent)] bg-[var(--qg-surface)]/95 shadow-[0_0_0_1px_rgba(var(--qg-accent-rgb),0.28)]'
                        : 'border-[var(--qg-border)] bg-[var(--qg-surface)]/60 hover:border-[var(--qg-border-strong)]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-[var(--qg-text)]">ქართული</span>
                      {lang === 'ka' && <Check className="h-4 w-4 text-[var(--qg-accent-soft)]" />}
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--qg-text-muted)]">KA · ნაგულისხმევი ინტერფეისი</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeLang('en')}
                    className={`rounded-xl border p-4 text-left transition-all ${
                      lang === 'en'
                        ? 'border-[var(--qg-accent)] bg-[var(--qg-surface)]/95 shadow-[0_0_0_1px_rgba(var(--qg-accent-rgb),0.28)]'
                        : 'border-[var(--qg-border)] bg-[var(--qg-surface)]/60 hover:border-[var(--qg-border-strong)]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-[var(--qg-text)]">English</span>
                      {lang === 'en' && <Check className="h-4 w-4 text-[var(--qg-accent-soft)]" />}
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--qg-text-muted)]">EN · English interface</p>
                  </button>
                </div>
              </div>

              <div className="inline-flex items-center gap-2 rounded-lg border border-[var(--qg-success)]/25 bg-[var(--qg-success)]/10 px-3.5 py-2 text-[11px] text-[var(--qg-success)]">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {isKa
                    ? 'ორიგინალი თამაშის ფაილები არასდროს იცვლება — ყველაფერი უსაფრთხოდ ინახება ლოკალურად.'
                    : 'Original game files are never modified — everything stays safe and local-first.'}
                </span>
              </div>
            </div>
          )}

          {/* STEP 1: Theme & Atmosphere */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--qg-text)]">
                    <Palette className="h-4.5 w-4.5 text-[var(--qg-accent-soft)]" />
                    <span>{isKa ? 'აირჩიე ატმოსფერული თემა' : 'Pick Your Atmosphere'}</span>
                  </h2>
                  <p className="mt-1 text-xs text-[var(--qg-text-secondary)]">
                    {isKa
                      ? 'ცვლილება მყისიერად ჩანს. მოგვიანებით შეგიძლია 29 თემისა და 18 ფერის მართვა თემების სტუდიაში.'
                      : 'Previews apply instantly. You can explore all 29 presets and 18 color tokens anytime in Theme Studio.'}
                  </p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)]/85 px-3 py-1.5 text-xs text-[var(--qg-text-secondary)]">
                  <input
                    type="checkbox"
                    checked={currentTheme.ambient.enabled}
                    onChange={handleToggleAmbient}
                    className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                  />
                  <span>{isKa ? 'ფონის ეფექტები' : 'Ambient effects'}</span>
                </label>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-3">
                {showcasePresets.map((preset) => {
                  const active = currentTheme.presetId === preset.id;
                  const eff = AMBIENT_EFFECT_OPTIONS.find((o) => o.id === preset.defaultAmbient);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectTheme(preset.id)}
                      className={`overflow-hidden rounded-xl border text-left transition-all ${
                        active
                          ? 'border-[var(--qg-accent)] bg-[var(--qg-elevated)] shadow-[0_0_0_1px_rgba(var(--qg-accent-rgb),0.3)]'
                          : 'border-[var(--qg-border)] bg-[var(--qg-surface)]/85 hover:border-[var(--qg-border-strong)]'
                      }`}
                    >
                      <ThemePreviewCard
                        preset={preset}
                        lang={lang}
                        className="h-20"
                        animated={active}
                      />
                      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-[var(--qg-text)]">
                            {isKa ? preset.nameKa : preset.nameEn}
                          </div>
                          <div className="truncate text-[10px] text-[var(--qg-text-muted)]">
                            {isKa ? eff?.labelKa : eff?.labelEn}
                          </div>
                        </div>
                        {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--qg-accent-soft)]" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 2: Secure Gemini API Key Setup */}
          {step === 2 && (
            <div className="mx-auto max-w-xl space-y-4">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--qg-text)]">
                  <Sparkles className="h-4.5 w-4.5 text-[var(--qg-accent-soft)]" />
                  <span>{isKa ? 'Google Gemini AI (სურვილისამებრ)' : 'Google Gemini AI (Optional)'}</span>
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[var(--qg-text-secondary)]">
                  {isKa
                    ? 'სწრაფი და ბუნებრივი ქართული თარგმნისთვის დააკავშირე შენი Gemini API გასაღები. შეგიძლია ეს ნაბიჯი გამოტოვო და მოგვიანებით დააყენო პარამეტრებში ან გამოიყენო ოფლაინ Ollama.'
                    : 'Connect your Gemini API key for fast, natural Georgian translations. You can safely skip this now and configure it later in Settings — or use local Ollama offline.'}
                </p>
              </div>

              <div className="space-y-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)]/90 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--qg-text)]">
                    <KeyRound className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
                    <span>{isKa ? 'სტატუსი:' : 'Status:'}</span>
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                      keyStatus?.configured || geminiConfiguredNow
                        ? 'text-[var(--qg-success)]'
                        : 'text-[var(--qg-text-muted)]'
                    }`}
                  >
                    {keyStatus?.configured || geminiConfiguredNow ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>
                          {isKa ? 'კონფიგურირებულია' : 'Configured'}
                          {keyStatus?.maskedHint ? ` (${keyStatus.maskedHint})` : ''}
                        </span>
                      </>
                    ) : (
                      <span>{isKa ? 'ჯერ არ არის მითითებული' : 'Not configured yet'}</span>
                    )}
                  </span>
                </div>

                {isDesktop ? (
                  <div className="space-y-3">
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <input
                          type={showKey ? 'text' : 'password'}
                          value={keyInput}
                          onChange={(e) => setKeyInput(e.target.value)}
                          placeholder={isKa ? 'ჩასვი Gemini API გასაღები…' : 'Paste Gemini API key…'}
                          className="h-9 w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-input)] pl-3 pr-9 font-mono text-xs text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:border-[var(--qg-accent)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowKey((v) => !v)}
                          aria-label={showKey ? 'Hide key' : 'Show key'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
                        >
                          {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void handleSaveKey()}
                        disabled={keyBusy || !keyInput.trim()}
                      >
                        {keyBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : isKa ? 'შენახვა' : 'Save'}
                      </Button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Button
                        variant="ghost"
                        size="xs"
                        leftIcon={<ExternalLink className="h-3 w-3" />}
                        onClick={() => void window.qartuAPI?.openExternalSafe('https://aistudio.google.com/app/apikey')}
                      >
                        {isKa ? 'API გასაღების მიღება' : 'Get API key'}
                      </Button>
                      {(keyStatus?.configured || geminiConfiguredNow) && (
                        <Button
                          variant="secondary"
                          size="xs"
                          leftIcon={testingKey ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                          onClick={() => void handleTestKey()}
                          disabled={testingKey}
                        >
                          {isKa ? 'კავშირის შემოწმება' : 'Test connection'}
                        </Button>
                      )}
                    </div>

                    <p className="text-[11px] leading-relaxed text-[var(--qg-text-muted)]">
                      {isKa
                        ? 'გასაღები ინახება დაშიფრულად Windows DPAPI-ით და არასდროს ინახება ბრაუზერის საცავში ან ლოგებში.'
                        : 'Encrypted at rest via Windows DPAPI. Your key is never written to browser storage or logs.'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)]/70 p-3.5 text-xs text-[var(--qg-text-secondary)]">
                    <p className="leading-relaxed">
                      {isKa
                        ? 'ვებ-პრევიუს რეჟიმში API გასაღები უსაფრთხოდ არ ინახება ბრაუზერში. Windows დესკტოპ აპლიკაციაში შენი გასაღები დაშიფვრით შეინახება Windows DPAPI-ით (პარამეტრები → AI / Gemini).'
                        : 'In web preview mode, API keys are never stored in the browser for security. In the Windows desktop app, your key is encrypted safely via Windows DPAPI (Settings → AI / Gemini).'}
                    </p>
                    <a
                      href="https://aistudio.google.com/app/apikey"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--qg-accent-soft)] hover:underline"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>{isKa ? 'Google AI Studio — API Key-ს გვერდი' : 'Open Google AI Studio API Keys'}</span>
                    </a>
                  </div>
                )}

                {keyFeedback && (
                  <p className={`flex items-center gap-1.5 text-xs ${keyFeedback.ok ? 'text-[var(--qg-success)]' : 'text-[var(--qg-error)]'}`}>
                    {keyFeedback.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                    <span>{keyFeedback.text}</span>
                  </p>
                )}

                {testResult && (
                  <p className={`flex items-center gap-1.5 text-xs ${testResult.ok ? 'text-[var(--qg-success)]' : 'text-[var(--qg-error)]'}`}>
                    {testResult.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                    <span>
                      {testResult.ok
                        ? isKa
                          ? `კავშირი წარმატებულია (${testResult.model})`
                          : `Connected successfully (${testResult.model})`
                        : testResult.error || (isKa ? 'კავშირის შეცდომა.' : 'Connection failed.')}
                    </span>
                  </p>
                )}
              </div>
            </div>
          )}

          {/* STEP 3: Ready to Launch */}
          {step === 3 && (
            <div className="mx-auto max-w-lg space-y-5 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--qg-success)]/35 bg-[var(--qg-success)]/12 text-[var(--qg-success)]">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="font-[var(--font-display)] text-2xl font-bold text-[var(--qg-text)]">
                  {isKa ? 'სტუდია მზადაა' : 'You Are All Set'}
                </h2>
                <p className="text-xs leading-relaxed text-[var(--qg-text-secondary)]">
                  {isKa
                    ? 'გსურს გაიარო მოკლე ინტერაქტიული ტური, რომ სწრაფად გაიცნო სამუშაო სივრცე, ფონტები და ბილდერი?'
                    : 'Would you like a quick interactive walkthrough of the workspace, Georgian font studio, and patch builder?'}
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2.5 text-left">
                <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)]/85 p-3">
                  <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'ენა' : 'Language'}</div>
                  <div className="mt-0.5 text-xs font-semibold text-[var(--qg-text)]">
                    {lang === 'ka' ? 'ქართული' : 'English'}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)]/85 p-3">
                  <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'თემა' : 'Theme'}</div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--qg-text)]">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: resolvedTheme.accent }}
                    />
                    <span className="truncate">{isKa ? activePresetMeta.nameKa : activePresetMeta.nameEn}</span>
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-surface)]/85 p-3">
                  <div className="text-[10px] text-[var(--qg-text-muted)]">AI</div>
                  <div className="mt-0.5 truncate text-xs font-semibold text-[var(--qg-text)]">
                    {keyStatus?.configured || geminiConfiguredNow
                      ? isKa
                        ? 'მზადაა'
                        : 'Connected'
                      : isKa
                        ? 'მოგვიანებით'
                        : 'Later'}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Controls */}
        <div className="relative z-10 flex items-center justify-between gap-3 border-t border-[var(--qg-border)] bg-[var(--qg-rail)]/92 px-6 py-3.5 backdrop-blur-md">
          <div>
            {step > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                leftIcon={<ArrowLeft className="h-3.5 w-3.5" />}
                onClick={() => onStepChange(step - 1)}
              >
                {isKa ? 'უკან' : 'Back'}
              </Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={onSkip}>
                {isKa ? 'გამოტოვება' : 'Skip Setup'}
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {step === 2 && !(keyStatus?.configured || geminiConfiguredNow) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setGeminiSkipped(true);
                  onStepChange(3);
                }}
              >
                {isKa ? 'მოგვიანებით' : 'Skip for now'}
              </Button>
            )}

            {step < ONBOARDING_TOTAL_STEPS - 1 ? (
              <Button
                variant="primary"
                size="sm"
                rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
                onClick={() => onStepChange(step + 1)}
              >
                {isKa ? 'შემდეგი' : 'Next'}
              </Button>
            ) : (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    onComplete({
                      startTour: false,
                      geminiSkipped: geminiSkipped && !geminiConfiguredNow,
                      geminiConfiguredAtOnboarding: geminiConfiguredNow,
                    })
                  }
                >
                  {isKa ? 'სტუდიაში შესვლა' : 'Enter Studio'}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Compass className="h-3.5 w-3.5" />}
                  onClick={() =>
                    onComplete({
                      startTour: true,
                      geminiSkipped: geminiSkipped && !geminiConfiguredNow,
                      geminiConfiguredAtOnboarding: geminiConfiguredNow,
                    })
                  }
                >
                  {isKa ? 'ტურის დაწყება' : 'Start Guided Tour'}
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
