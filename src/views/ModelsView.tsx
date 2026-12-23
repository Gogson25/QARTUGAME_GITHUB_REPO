import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Cpu,
  Download,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AppSettings,
  BenchmarkOutput,
  GeminiFallbackPolicy,
  GeminiKeyStatus,
  GeminiModelInfo,
  GeminiTestResponse,
  HardwareInfo,
  InterfaceLang,
  LocalAIModel,
  OllamaPullProgress,
  OllamaStatusResult,
} from '../shared/types';
import {
  fetchAvailableGeminiModels,
  getGeminiKeyStatus,
  runGeminiModelTest,
} from '../shared/geminiClient';
import {
  DEFAULT_GEMINI_FALLBACK_ORDER,
  GEMINI_PRIVACY_NOTICE_EN,
  GEMINI_PRIVACY_NOTICE_KA,
  GEMINI_TEST_SAMPLE,
} from '../shared/geminiPrompts';
import {
  buildLocalAIPrompt,
  CYRILLIC_CHAR_REGEX,
  GEORGIAN_BENCHMARK_CASES,
  getGeorgianRatio,
} from '../shared/georgianQuality';
import { protectTokens, restoreTokens, validateTokenPreservation } from '../shared/tokenProtector';

interface ModelsViewProps {
  lang: InterfaceLang;
  isDesktop: boolean;
  settings: AppSettings;
  candidates: LocalAIModel[];
  hardware: HardwareInfo | null;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}

export function ModelsView({
  lang,
  isDesktop,
  settings,
  candidates,
  hardware,
  onUpdateSettings,
}: ModelsViewProps) {
  const isKa = lang === 'ka';
  const [activeTab, setActiveTab] = useState<'gemini' | 'ollama'>('gemini');

  // --- Google Gemini State (Primary) ---
  const [keyStatus, setKeyStatus] = useState<GeminiKeyStatus | null>(null);
  const [geminiModels, setGeminiModels] = useState<GeminiModelInfo[]>([]);
  const [geminiLoading, setGeminiLoading] = useState(false);
  const [geminiError, setGeminiError] = useState<string | null>(null);
  const [testingModel, setTestingModel] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, GeminiTestResponse>>({});
  const [showAllLiveModels, setShowAllLiveModels] = useState(false);

  // --- Optional Local Ollama State ---
  const [status, setStatus] = useState<OllamaStatusResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [customModel, setCustomModel] = useState('');
  const [pullProgress, setPullProgress] = useState<Record<string, OllamaPullProgress>>({});
  const [activeModels, setActiveModels] = useState<string[]>([]);
  const [benchmarkRunning, setBenchmarkRunning] = useState(false);
  const [benchmarkResults, setBenchmarkResults] = useState<BenchmarkOutput[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const refreshGemini = async () => {
    setGeminiLoading(true);
    setGeminiError(null);
    try {
      const [ks, ms] = await Promise.all([getGeminiKeyStatus(), fetchAvailableGeminiModels()]);
      setKeyStatus(ks);
      setGeminiModels(ms.models ?? []);
      if (ms.error) {
        setGeminiError(ms.error);
      }
    } catch (e) {
      setGeminiError(e instanceof Error ? e.message : 'Failed to check Google Gemini models.');
    } finally {
      setGeminiLoading(false);
    }
  };

  useEffect(() => {
    void refreshGemini();
  }, []);

  useEffect(() => {
    if (!isDesktop || !window.qartuAPI) return;
    const off = window.qartuAPI.onOllamaPullProgress((p) => {
      setPullProgress((prev) => ({ ...prev, [p.model]: p }));
      if (p.done && !p.error) {
        void checkOllama();
      }
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDesktop]);

  const handleTestGeminiModel = async (modelId: string) => {
    setTestingModel(modelId);
    setGeminiError(null);
    try {
      const res = await runGeminiModelTest(modelId);
      setTestResults((prev) => ({ ...prev, [modelId]: res }));
      if (res.ok) {
        onUpdateSettings({
          geminiLastTestedAt: new Date().toISOString(),
          geminiLastTestedModel: res.model || modelId,
        });
      }
    } catch (e) {
      setTestResults((prev) => ({
        ...prev,
        [modelId]: {
          ok: false,
          model: modelId,
          sampleSource: GEMINI_TEST_SAMPLE,
          error: e instanceof Error ? e.message : 'Test request failed.',
        },
      }));
    } finally {
      setTestingModel(null);
    }
  };

  const checkOllama = async () => {
    setChecking(true);
    setStatusMsg(null);
    if (isDesktop && window.qartuAPI) {
      const res = await window.qartuAPI.checkOllamaStatus(settings.aiEndpoint);
      setStatus(res);
      setActiveModels(res.models.map((m) => m.name));
      setChecking(false);
      return;
    }
    try {
      const clean = settings.aiEndpoint.replace(/\/$/, '');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const res = await fetch(`${clean}/api/tags`, { signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as { models?: Array<{ name: string; size?: number }> };
        setStatus({
          cliInstalled: false,
          reachable: true,
          endpoint: clean,
          models: (data.models ?? []).map((m) => ({ name: m.name, sizeBytes: m.size ?? 0 })),
        });
        setActiveModels((data.models ?? []).map((m) => m.name));
      } else {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch {
      setStatus({
        cliInstalled: false,
        reachable: false,
        endpoint: settings.aiEndpoint,
        models: [],
        error: isKa
          ? 'ბრაუზერიდან localhost Ollama მიუწვდომელია. Google Gemini-სთვის ეს არ არის საჭირო.'
          : 'Cannot reach local Ollama from browser preview. Not required when using Google Gemini.',
      });
    } finally {
      setChecking(false);
    }
  };

  const handlePull = async (modelId: string) => {
    if (!isDesktop || !window.qartuAPI) {
      setStatusMsg(
        isKa
          ? `მოდელის ჩამოტვირთვა ხელმისაწვდომია Windows დესკტოპ აპში (ან ტერმინალში: ollama pull ${modelId}).`
          : `Model download runs in the Windows desktop app (or run: ollama pull ${modelId}).`,
      );
      return;
    }
    setStatusMsg(null);
    const res = await window.qartuAPI.pullOllamaModel(settings.aiEndpoint, modelId);
    if (!res.ok) setStatusMsg(res.error ?? 'Download failed.');
  };

  const handleDelete = async (modelId: string) => {
    if (!isDesktop || !window.qartuAPI) return;
    const res = await window.qartuAPI.deleteOllamaModel(settings.aiEndpoint, modelId);
    if (!res.ok) {
      setStatusMsg(res.error ?? 'Delete failed.');
      return;
    }
    await checkOllama();
  };

  const handleRunBenchmark = async () => {
    const installedNames = status?.models.map((m) => m.name) ?? [];
    if (installedNames.length === 0) {
      setStatusMsg(
        isKa
          ? 'ჯერ დააკავშირე Ollama და დააყენე მინიმუმ ერთი მოდელი.'
          : 'Connect Ollama and install at least one model before running the benchmark.',
      );
      return;
    }

    setBenchmarkRunning(true);
    setBenchmarkResults([]);
    setStatusMsg(null);

    const out: BenchmarkOutput[] = [];
    for (const modelName of installedNames.slice(0, 3)) {
      for (const bCase of GEORGIAN_BENCHMARK_CASES) {
        const protectedRes = protectTokens(bCase.sourceText);
        const { systemPrompt, userPrompt } = buildLocalAIPrompt({
          sourceText: bCase.sourceText,
          maskedText: protectedRes.maskedText,
          mode: bCase.category === 'Concise UI' ? 'ui' : 'literary',
          profile: 'Natural Georgian',
          gameInstructions: 'Translate naturally into idiomatic Georgian.',
          speaker: bCase.speaker,
          contextNote: bCase.contextNote,
          glossary: [],
        });

        let rawText = '';
        let durationMs = 0;
        let errText: string | undefined;

        const start = Date.now();
        if (isDesktop && window.qartuAPI) {
          const res = await window.qartuAPI.translateWithLocalAI({
            jobId: `bench_${modelName}_${bCase.id}`,
            endpoint: settings.aiEndpoint,
            model: modelName,
            prompt: userPrompt,
            systemPrompt,
            provider: 'ollama',
          });
          rawText = res.text;
          durationMs = res.durationMs;
          errText = res.error;
        } else {
          try {
            const res = await fetch(`${settings.aiEndpoint.replace(/\/$/, '')}/api/chat`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                model: modelName,
                stream: false,
                options: { temperature: 0.3 },
                messages: [
                  { role: 'system', content: systemPrompt },
                  { role: 'user', content: userPrompt },
                ],
              }),
            });
            durationMs = Date.now() - start;
            if (res.ok) {
              const data = (await res.json()) as { message?: { content?: string } };
              rawText = data.message?.content?.trim() ?? '';
            } else {
              errText = `HTTP ${res.status}`;
            }
          } catch (e) {
            durationMs = Date.now() - start;
            errText = e instanceof Error ? e.message : 'Request failed';
          }
        }

        const restored = restoreTokens(rawText, protectedRes.tokens);
        const tokenCheck = validateTokenPreservation(bCase.sourceText, restored.restoredText);
        out.push({
          caseId: bCase.id,
          model: modelName,
          outputText: restored.restoredText,
          durationMs,
          tokensValid: tokenCheck.valid && !errText,
          tokenIssues: tokenCheck.issues.map((i) => (isKa ? i.messageKa : i.messageEn)),
          georgianRatioPct: Math.round(getGeorgianRatio(restored.restoredText) * 100),
          cyrillicLeak: CYRILLIC_CHAR_REGEX.test(restored.restoredText),
          error: errText,
        });
        setBenchmarkResults([...out]);
      }
    }

    setBenchmarkRunning(false);
  };

  const rateResult = (caseId: string, model: string, rating: BenchmarkOutput['humanRating']) => {
    setBenchmarkResults((prev) =>
      prev.map((r) => (r.caseId === caseId && r.model === model ? { ...r, humanRating: rating } : r)),
    );
  };

  const candidateIds = new Set(['gemini-4-argon', 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-helium']);
  const primaryCandidates = geminiModels.filter((m) => candidateIds.has(m.id));
  const extraLiveModels = geminiModels.filter((m) => !candidateIds.has(m.id) && m.available);
  const selectableBackupModels = geminiModels.filter((m) => m.available);

  const fallbackQueue = settings.geminiFallbackOrder?.length
    ? settings.geminiFallbackOrder
    : DEFAULT_GEMINI_FALLBACK_ORDER;

  const movePriority = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= fallbackQueue.length) return;
    const copy = [...fallbackQueue];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, moved);
    onUpdateSettings({ geminiFallbackOrder: copy });
  };

  const togglePriorityEnabled = (index: number) => {
    const copy = fallbackQueue.map((item, idx) =>
      idx === index ? { ...item, enabled: !item.enabled } : item,
    );
    onUpdateSettings({ geminiFallbackOrder: copy });
  };

  const allDisplayOllamaModels = [
    ...candidates,
    ...activeModels
      .filter((name) => !candidates.some((c) => c.id === name))
      .map((name): LocalAIModel => ({
        id: name,
        name,
        provider: 'ollama',
        parameterSize: 'Custom',
        quantization: 'Local',
        downloadSizeGb: 0,
        requiredRamGb: 0,
        recommendedTier: 'balanced',
        license: 'Local Ollama Model',
        georgianQualityNoteKa: 'დაყენებულია Ollama-ში.',
        georgianQualityNoteEn: 'Installed in local Ollama.',
        installed: true,
      })),
  ];

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">
            {isKa ? 'AI პროვაიდერი — Google Gemini' : 'AI Provider — Google Gemini'}
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            {isKa
              ? 'მთავარი თარგმნის ძრავა ბუნებრივი ქართული ლოკალიზაციისთვის. Ollama რჩება არასავალდებულო ლოკალურ ალტერნატივად.'
              : 'Primary translation engine for natural Georgian localization. Local Ollama remains available as an optional offline fallback.'}
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-1">
          <button
            onClick={() => setActiveTab('gemini')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'gemini'
                ? 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isKa ? 'Google Gemini (მთავარი)' : 'Google Gemini (Primary)'}</span>
          </button>
          <button
            onClick={() => {
              setActiveTab('ollama');
              if (!status && !checking) void checkOllama();
            }}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'ollama'
                ? 'bg-[var(--qg-surface)] text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>{isKa ? 'Local Ollama (არასავალდებულო)' : 'Local Ollama (Optional)'}</span>
          </button>
        </div>
      </div>

      {activeTab === 'gemini' && (
        <div className="space-y-6">
          {/* Connection Status & Active Policy */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">
                  {isKa ? 'Gemini კავშირის სტატუსი' : 'Gemini Connection Status'}
                </span>
                <button
                  onClick={() => void refreshGemini()}
                  disabled={geminiLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] px-3 py-1 text-[11px] text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${geminiLoading ? 'animate-spin' : ''}`} />
                  <span>{isKa ? 'მოდელების შემოწმება' : 'Check Live Models'}</span>
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {keyStatus?.configured ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    {isKa ? 'API გასაღები კონფიგურირებულია' : 'API key configured'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-medium text-amber-400">
                    <AlertTriangle className="h-4 w-4" />
                    {isKa ? 'API გასაღები არ არის მითითებული' : 'API key not configured'}
                  </span>
                )}
                {keyStatus?.maskedHint && (
                  <span className="font-mono text-[11px] text-slate-400">({keyStatus.maskedHint})</span>
                )}
                {keyStatus?.source && keyStatus.source !== 'none' && (
                  <span className="text-[11px] text-slate-500">
                    · {keyStatus.source === 'windows_dpapi' ? 'Windows DPAPI' : isKa ? 'სერვერის გარემო' : 'Server environment'}
                  </span>
                )}
              </div>
              <div className="flex items-start gap-2 rounded-lg border border-[var(--qg-elevated)] bg-[var(--qg-canvas)] p-3 text-[11px] leading-relaxed text-slate-400">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>{isKa ? GEMINI_PRIVACY_NOTICE_KA : GEMINI_PRIVACY_NOTICE_EN}</span>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">
                  {isKa ? 'არჩეული მოდელი და უსაფრთხო გადართვა' : 'Active Model & Fallback Policy'}
                </span>
                <span className="font-mono text-[11px] text-[var(--qg-accent)]">
                  {settings.aiProvider === 'gemini' ? settings.geminiModelId : `${settings.aiProvider} active`}
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    {isKa ? 'შეცდომის შემთხვევაში' : 'Fallback Policy'}
                  </label>
                  <select
                    value={settings.geminiFallbackPolicy}
                    onChange={(e) =>
                      onUpdateSettings({ geminiFallbackPolicy: e.target.value as GeminiFallbackPolicy })
                    }
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-1.5 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                  >
                    <option value="ask">{isKa ? 'მკითხე გადართვამდე' : 'Ask before switching'}</option>
                    <option value="stop">{isKa ? 'გაჩერდი შეცდომაზე' : 'Stop on error'}</option>
                    <option value="fallback_to_backup">
                      {isKa ? 'გამოიყენე სარეზერვო მოდელი' : 'Use backup model'}
                    </option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    {isKa ? 'სარეზერვო მოდელი' : 'Backup Model'}
                  </label>
                  <select
                    value={settings.geminiBackupModelId}
                    onChange={(e) => onUpdateSettings({ geminiBackupModelId: e.target.value })}
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-1.5 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                  >
                    {selectableBackupModels.length > 0 && (
                      <optgroup label={isKa ? 'ხელმისაწვდომი მოდელები' : 'Available on your API key'}>
                        {selectableBackupModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.displayName || m.id} ({m.id})
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label={isKa ? 'კატალოგი' : 'Catalog'}>
                      {primaryCandidates
                        .filter((m) => !selectableBackupModels.some((s) => s.id === m.id))
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.displayName || m.id} ({m.id})
                          </option>
                        ))}
                      {primaryCandidates.length === 0 && (
                        <>
                          <option value="gemini-3.8-flash">Gemini 3.8 Flash (gemini-3.8-flash)</option>
                          <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash Lite (gemini-3.5-flash-lite)</option>
                          <option value="gemini-helium">Gemini Helium (gemini-helium)</option>
                          <option value="gemini-4-argon">Gemini 4 Argon (gemini-4-argon)</option>
                        </>
                      )}
                    </optgroup>
                  </select>
                </div>
              </div>

              {/* Ordered Auto-Fallback Priority List */}
              <div className="space-y-1.5 rounded-lg border border-[var(--qg-elevated)] bg-[var(--qg-canvas)] p-3">
                <div className="text-[11px] font-medium text-slate-300">
                  {isKa ? 'ავტომატური გადართვის პრიორიტეტული რიგი' : 'Auto-Fallback Priority Sequence'}
                </div>
                <div className="space-y-1">
                  {fallbackQueue.map((item, idx) => (
                    <div key={item.id} className="flex items-center justify-between gap-2 rounded bg-[var(--qg-rail)] px-2.5 py-1 text-xs">
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          onChange={() => togglePriorityEnabled(idx)}
                          className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                        />
                        <span className="font-mono text-[11px] text-slate-500">#{idx + 1}</span>
                        <span className={`font-mono text-xs ${item.enabled ? 'text-white' : 'text-slate-500 line-through'}`}>
                          {item.id}
                        </span>
                      </label>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => movePriority(idx, -1)}
                          disabled={idx === 0}
                          className="rounded border border-[var(--qg-border)] p-1 text-slate-300 hover:bg-[var(--qg-surface)] disabled:opacity-30"
                          aria-label={`Move ${item.id} up`}
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => movePriority(idx, 1)}
                          disabled={idx === fallbackQueue.length - 1}
                          className="rounded border border-[var(--qg-border)] p-1 text-slate-300 hover:bg-[var(--qg-surface)] disabled:opacity-30"
                          aria-label={`Move ${item.id} down`}
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                {isKa
                  ? 'ლიმიტის ამოწურვისას აპლიკაცია ავტომატურად გადაერთვება შემდეგ ჩართულ მოდელზე და გაჩვენებთ შეტყობინებას.'
                  : 'When a model hits temporary quota limits, translation switches along enabled priority models and logs the switch.'}
              </p>
            </div>
          </div>

          {geminiError && (
            <div className="flex items-start gap-2.5 rounded-lg border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>{geminiError}</span>
            </div>
          )}

          {/* Candidate Gemini Models */}
          <div className="overflow-hidden rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--qg-border)] bg-[var(--qg-canvas)] px-5 py-3">
              <span className="text-xs font-semibold text-slate-200">
                {isKa ? 'რეკომენდებული Gemini მოდელები (რეალური შემოწმება)' : 'Candidate Gemini Models (Live Availability)'}
              </span>
              {geminiLoading && (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--qg-accent)]">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>{isKa ? 'მოწმდება…' : 'Probing API…'}</span>
                </span>
              )}
            </div>

            <div className="divide-y divide-[var(--qg-elevated)]">
              {primaryCandidates.length === 0 && !geminiLoading && (
                <div className="px-5 py-6 text-xs text-slate-400">
                  {isKa
                    ? 'მოდელების სია ჯერ არ ჩამოტვირთულა. შეამოწმე API გასაღები და დააჭირე „მოდელების შემოწმება“.'
                    : 'No live model metadata returned yet. Verify your API key and click "Check Live Models".'}
                </div>
              )}

              {primaryCandidates.map((model) => {
                const isSelected = settings.aiProvider === 'gemini' && settings.geminiModelId === model.id;
                const test = testResults[model.id];
                const isTesting = testingModel === model.id;

                return (
                  <div key={model.id} className="space-y-3 px-5 py-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-white">{model.displayName}</span>
                          <span className="font-mono text-xs text-slate-400">{model.id}</span>
                          <span
                            className={`text-[11px] font-medium ${
                              model.available ? 'text-emerald-400' : 'text-red-400'
                            }`}
                          >
                            {model.available
                              ? isKa ? '· ხელმისაწვდომია' : '· Available'
                              : isKa ? '· მიუწვდომელია' : '· Unavailable'}
                          </span>
                          {model.requiresPaidKey && (
                            <span className="text-[11px] text-amber-300">
                              {isKa ? '· ფასიანი API გასაღები' : '· Paid tier required'}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-400">
                          {isKa ? model.descriptionKa : model.descriptionEn}
                        </p>
                        {(model.inputTokenLimit || model.outputTokenLimit) && (
                          <div className="font-mono text-[11px] text-slate-500">
                            {model.inputTokenLimit ? `In: ${model.inputTokenLimit.toLocaleString()} tok` : ''}
                            {model.inputTokenLimit && model.outputTokenLimit ? ' · ' : ''}
                            {model.outputTokenLimit ? `Out: ${model.outputTokenLimit.toLocaleString()} tok` : ''}
                          </div>
                        )}
                        {model.error && (
                          <div className="text-[11px] text-red-300">{model.error}</div>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          onClick={() => void handleTestGeminiModel(model.id)}
                          disabled={!model.available || isTesting}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-40"
                        >
                          {isTesting ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Play className="h-3.5 w-3.5" />
                          )}
                          <span>{isKa ? 'თარგმანის ტესტი' : 'Test Translation'}</span>
                        </button>
                        <button
                          onClick={() =>
                            onUpdateSettings({
                              aiProvider: 'gemini',
                              localOnlyMode: false,
                              geminiModelId: model.id,
                            })
                          }
                          disabled={!model.available}
                          className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40 ${
                            isSelected
                              ? 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)]'
                              : 'bg-[var(--qg-surface)] text-slate-200 hover:bg-[var(--qg-accent)] hover:text-[var(--qg-accent-contrast)]'
                          }`}
                        >
                          {isSelected ? (isKa ? 'არჩეულია' : 'Selected') : (isKa ? 'არჩევა' : 'Select')}
                        </button>
                      </div>
                    </div>

                    {test && (
                      <div
                        className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                          test.ok
                            ? 'border-emerald-500/30 bg-emerald-500/10'
                            : 'border-red-500/30 bg-red-500/10'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className={test.ok ? 'font-semibold text-emerald-300' : 'font-semibold text-red-300'}>
                            {test.ok
                              ? isKa ? 'რეალური პასუხი მიღებულია' : 'Live response received'
                              : isKa ? 'ტესტი ვერ შესრულდა' : 'Test failed'}
                          </span>
                          <span className="font-mono text-slate-400">
                            {test.usage?.durationMs !== undefined ? `${test.usage.durationMs} ms` : ''}
                            {test.usage?.inputTokens !== undefined && test.usage?.outputTokens !== undefined
                              ? ` · ${test.usage.inputTokens} in / ${test.usage.outputTokens} out tok`
                              : ''}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400">EN: {test.sampleSource}</div>
                        {test.ok && test.sampleTranslation ? (
                          <div className="text-sm font-medium text-white">KA: {test.sampleTranslation}</div>
                        ) : (
                          <div className="text-xs text-red-200">{test.error}</div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Extra live models returned by the API */}
          {extraLiveModels.length > 0 && (
            <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)]">
              <button
                onClick={() => setShowAllLiveModels((v) => !v)}
                className="flex w-full items-center justify-between px-5 py-3 text-left text-xs font-medium text-slate-300 hover:bg-[var(--qg-surface)]/50"
              >
                <span>
                  {isKa
                    ? `ანგარიშზე ხელმისაწვდომი სხვა Gemini მოდელები (${extraLiveModels.length})`
                    : `Additional Live Gemini Models on This Account (${extraLiveModels.length})`}
                </span>
                <span className="text-[var(--qg-accent)]">{showAllLiveModels ? (isKa ? 'დამალვა' : 'Hide') : (isKa ? 'ჩვენება' : 'Show')}</span>
              </button>
              {showAllLiveModels && (
                <div className="divide-y divide-[var(--qg-elevated)] border-t border-[var(--qg-border)]">
                  {extraLiveModels.map((m) => {
                    const isSelected = settings.aiProvider === 'gemini' && settings.geminiModelId === m.id;
                    return (
                      <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-xs">
                        <div>
                          <span className="font-mono font-medium text-white">{m.id}</span>
                          {m.displayName !== m.id && <span className="ml-2 text-slate-400">{m.displayName}</span>}
                        </div>
                        <button
                          onClick={() =>
                            onUpdateSettings({
                              aiProvider: 'gemini',
                              localOnlyMode: false,
                              geminiModelId: m.id,
                            })
                          }
                          className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                            isSelected ? 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)]' : 'border border-[var(--qg-border)] text-slate-200 hover:bg-[var(--qg-surface)]'
                          }`}
                        >
                          {isSelected ? (isKa ? 'არჩეულია' : 'Selected') : (isKa ? 'არჩევა' : 'Select')}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === 'ollama' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] px-5 py-4">
            <p className="text-xs text-slate-400">
              {isKa
                ? 'Ollama არის არასავალდებულო ლოკალური ოფლაინ ალტერნატივა. მთავარი თარგმნისთვის რეკომენდებულია Google Gemini.'
                : 'Ollama is an optional local offline fallback. Google Gemini is the primary recommended translation engine.'}
            </p>
            <button
              onClick={() => void checkOllama()}
              disabled={checking}
              className="flex items-center gap-2 rounded-lg border border-[var(--qg-border)] px-4 py-2 text-xs font-medium text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
              <span>{isKa ? 'Ollama-ს შემოწმება' : 'Check Ollama'}</span>
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">Ollama Service (Optional)</span>
                <span className={`text-xs font-medium ${status?.reachable ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {status?.reachable
                    ? isKa ? 'დაკავშირებულია' : 'Connected'
                    : status === null
                      ? isKa ? 'შეუმოწმებელია' : 'Not checked'
                      : isKa ? 'მიუწვდომელია' : 'Offline'}
                </span>
              </div>
              <input
                value={settings.aiEndpoint}
                onChange={(e) => onUpdateSettings({ aiEndpoint: e.target.value })}
                className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-1.5 font-mono text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
              />
              {status?.cliVersion && (
                <p className="font-mono text-[11px] text-slate-400">CLI: {status.cliVersion}</p>
              )}
              {status?.error && <p className="text-[11px] text-amber-300">{status.error}</p>}
            </div>

            <div className="space-y-2 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-5">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Cpu className="h-4 w-4 text-[var(--qg-accent)]" />
                <span>{isKa ? 'სისტემის რესურსები' : 'Detected Hardware'}</span>
              </div>
              {hardware?.detected ? (
                <div className="space-y-1 font-mono text-xs text-slate-300">
                  <div>{hardware.cpuModel} ({hardware.cpuCores} cores)</div>
                  <div>RAM: {hardware.totalRamGb} GB ({hardware.freeRamGb} GB free)</div>
                </div>
              ) : (
                <p className="text-xs text-slate-400">
                  {isKa
                    ? 'RAM/CPU/VRAM ანალიზი ხელმისაწვდომია Windows დესკტოპ აპში.'
                    : 'Automatic RAM/CPU/VRAM detection runs in the Windows desktop app.'}
                </p>
              )}
            </div>
          </div>

          {statusMsg && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              {statusMsg}
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--qg-border)] bg-[var(--qg-canvas)] px-5 py-3">
              <span className="text-xs font-semibold text-slate-200">
                {isKa ? 'ლოკალური მოდელები' : 'Local Ollama Models'}
              </span>
              <div className="flex items-center gap-2">
                <input
                  value={customModel}
                  onChange={(e) => setCustomModel(e.target.value)}
                  placeholder={isKa ? 'მოდელი (მაგ: gemma3:4b)' : 'Custom tag (e.g. gemma3:4b)'}
                  className="rounded-md border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-1 font-mono text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                />
                <button
                  onClick={() => {
                    if (!customModel.trim()) return;
                    void handlePull(customModel.trim());
                    setCustomModel('');
                  }}
                  className="flex items-center gap-1 rounded-md bg-[var(--qg-surface)] px-2.5 py-1 text-xs text-[var(--qg-accent)] hover:bg-[var(--qg-elevated)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Pull</span>
                </button>
              </div>
            </div>

            <div className="divide-y divide-[var(--qg-elevated)]">
              {allDisplayOllamaModels.map((model) => {
                const isInstalled = activeModels.includes(model.id);
                const isSelected = settings.aiProvider === 'ollama' && settings.selectedModelId === model.id;
                const prog = pullProgress[model.id];
                return (
                  <div key={model.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-white">{model.id}</span>
                        {model.requiredRamGb > 0 && (
                          <span className="text-[11px] text-slate-400">
                            {model.downloadSizeGb} GB · {model.requiredRamGb} GB RAM · {model.license}
                          </span>
                        )}
                        <span className={`text-[11px] font-medium ${isInstalled ? 'text-emerald-400' : 'text-slate-500'}`}>
                          {isInstalled ? (isKa ? '· დაყენებულია' : '· Installed') : (isKa ? '· არ არის დაყენებული' : '· Not installed')}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400">
                        {isKa ? model.georgianQualityNoteKa : model.georgianQualityNoteEn}
                      </p>
                      {prog && !prog.done && (
                        <div className="mt-2 max-w-sm space-y-1">
                          <div className="flex justify-between text-[11px] text-[var(--qg-accent)]">
                            <span>{prog.status}</span>
                            <span className="font-mono tabular-nums">{prog.percent ?? 0}%</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--qg-elevated)]">
                            <div className="h-full bg-[var(--qg-accent)]" style={{ width: `${prog.percent ?? 0}%` }} />
                          </div>
                        </div>
                      )}
                      {prog?.error && <p className="text-[11px] text-red-400">{prog.error}</p>}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {isInstalled ? (
                        <>
                          <button
                            onClick={() =>
                              onUpdateSettings({ aiProvider: 'ollama', selectedModelId: model.id })
                            }
                            className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                              isSelected
                                ? 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)]'
                                : 'border border-[var(--qg-border)] text-slate-200 hover:bg-[var(--qg-surface)]'
                            }`}
                          >
                            {isSelected ? (isKa ? 'არჩეულია' : 'Active') : (isKa ? 'არჩევა' : 'Use Ollama')}
                          </button>
                          <button
                            onClick={() => void handleDelete(model.id)}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-red-500/10 hover:text-red-400"
                            aria-label={`Delete ${model.id}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={() => void handlePull(model.id)}
                          className="flex items-center gap-1.5 rounded-lg bg-[var(--qg-surface)] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[var(--qg-accent)] hover:text-[var(--qg-accent-contrast)]"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>{isKa ? 'ჩამოტვირთვა' : 'Download'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">
                  {isKa ? 'Ollama-ს ლოკალური Benchmark' : 'Local Ollama Benchmark'}
                </h2>
                <p className="text-xs text-slate-400">
                  {isKa
                    ? 'ამოწმებს მხოლოდ რეალურად დაყენებულ Ollama მოდელებს.'
                    : 'Runs live prompts against installed local Ollama models.'}
                </p>
              </div>
              <button
                onClick={() => void handleRunBenchmark()}
                disabled={benchmarkRunning || activeModels.length === 0}
                className="flex items-center gap-2 rounded-lg bg-[var(--qg-accent)] px-4 py-2 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{benchmarkRunning ? (isKa ? 'მიმდინარეობს…' : 'Running…') : (isKa ? 'ტესტის გაშვება' : 'Run Benchmark')}</span>
              </button>
            </div>

            <div className="space-y-4">
              {GEORGIAN_BENCHMARK_CASES.map((bc) => {
                const caseResults = benchmarkResults.filter((r) => r.caseId === bc.id);
                return (
                  <div key={bc.id} className="space-y-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[var(--qg-accent)]">{bc.category}</span>
                      <span className="text-slate-500">{bc.contextNote}</span>
                    </div>
                    <div className="text-sm text-slate-200">{bc.sourceText}</div>

                    {caseResults.length > 0 && (
                      <div className="grid gap-3 pt-2 md:grid-cols-2">
                        {caseResults.map((res) => (
                          <div key={res.model} className="space-y-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] p-3 text-xs">
                            <div className="flex items-center justify-between font-mono text-[11px]">
                              <span className="font-semibold text-white">{res.model}</span>
                              <span className="tabular-nums text-slate-400">{res.durationMs} ms</span>
                            </div>
                            {res.error ? (
                              <div className="text-red-400">{res.error}</div>
                            ) : (
                              <div className="text-slate-100">{res.outputText}</div>
                            )}
                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                              <span className={res.tokensValid ? 'flex items-center gap-1 text-emerald-400' : 'flex items-center gap-1 text-red-400'}>
                                {res.tokensValid ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                                {res.tokensValid ? 'Tokens OK' : 'Token Issue'}
                              </span>
                              <span>KA: {res.georgianRatioPct}%</span>
                              {res.cyrillicLeak && <span className="text-red-400">Cyrillic detected</span>}
                            </div>
                            <div className="flex items-center gap-1.5 pt-1">
                              <span className="text-[10px] text-slate-500">{isKa ? 'შეფასება:' : 'Human:'}</span>
                              {(['great', 'ok', 'poor'] as const).map((rating) => (
                                <button
                                  key={rating}
                                  onClick={() => rateResult(bc.id, res.model, rating)}
                                  className={`rounded px-2 py-0.5 text-[10px] capitalize ${
                                    res.humanRating === rating
                                      ? 'bg-[var(--qg-accent)] font-semibold text-[var(--qg-accent-contrast)]'
                                      : 'bg-[var(--qg-surface)] text-slate-400 hover:text-white'
                                  }`}
                                >
                                  {rating}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
