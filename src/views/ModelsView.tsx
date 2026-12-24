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
import { fetchAvailableGeminiModels, getGeminiKeyStatus, runGeminiModelTest } from '../shared/geminiClient';
import {
  DEFAULT_GEMINI_FALLBACK_ORDER,
  GEMINI_PRIVACY_NOTICE_EN,
  GEMINI_PRIVACY_NOTICE_KA,
  GEMINI_TEST_SAMPLE,
} from '../shared/geminiPrompts';
import { buildLocalAIPrompt, CYRILLIC_CHAR_REGEX, GEORGIAN_BENCHMARK_CASES, getGeorgianRatio } from '../shared/georgianQuality';
import { protectTokens, restoreTokens, validateTokenPreservation } from '../shared/tokenProtector';
import {
  Button,
  IconButton,
  InlineNotice,
  Input,
  PageHeader,
  Panel,
  ProgressBar,
  SegmentedControl,
  Select,
  StatusText,
} from '../components/ui/Primitives';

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

  const [keyStatus, setKeyStatus] = useState<GeminiKeyStatus | null>(null);
  const [geminiModels, setGeminiModels] = useState<GeminiModelInfo[]>([]);
  const [geminiLoading, setGeminiLoading] = useState(false);
  const [geminiError, setGeminiError] = useState<string | null>(null);
  const [testingModel, setTestingModel] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, GeminiTestResponse>>({});
  const [showAllLiveModels, setShowAllLiveModels] = useState(false);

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
    setBenchmarkResults((prev) => prev.map((r) => (r.caseId === caseId && r.model === model ? { ...r, humanRating: rating } : r)));
  };

  const candidateIds = new Set(['gemini-4-argon', 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-helium']);
  const primaryCandidates = geminiModels.filter((m) => candidateIds.has(m.id));
  const extraLiveModels = geminiModels.filter((m) => !candidateIds.has(m.id) && m.available);
  const selectableBackupModels = geminiModels.filter((m) => m.available);

  const fallbackQueue = settings.geminiFallbackOrder?.length ? settings.geminiFallbackOrder : DEFAULT_GEMINI_FALLBACK_ORDER;

  const movePriority = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= fallbackQueue.length) return;
    const copy = [...fallbackQueue];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, moved);
    onUpdateSettings({ geminiFallbackOrder: copy });
  };

  const togglePriorityEnabled = (index: number) => {
    const copy = fallbackQueue.map((item, idx) => (idx === index ? { ...item, enabled: !item.enabled } : item));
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
      <PageHeader
        title={isKa ? 'AI პროვაიდერი — Google Gemini' : 'AI Provider — Google Gemini'}
        subtitle={
          isKa
            ? 'მთავარი თარგმნის ძრავა ბუნებრივი ქართული ლოკალიზაციისთვის. Ollama რჩება არასავალდებულო ლოკალურ ალტერნატივად.'
            : 'Primary translation engine for natural Georgian localization. Local Ollama remains available as an optional offline fallback.'
        }
        actions={
          <SegmentedControl
            value={activeTab}
            onChange={(next) => {
              setActiveTab(next);
              if (next === 'ollama' && !status && !checking) void checkOllama();
            }}
            options={[
              {
                id: 'gemini',
                label: isKa ? 'Google Gemini (მთავარი)' : 'Google Gemini (Primary)',
                icon: <Sparkles className="h-3.5 w-3.5" />,
              },
              {
                id: 'ollama',
                label: isKa ? 'Local Ollama (არასავალდებულო)' : 'Local Ollama (Optional)',
                icon: <Cpu className="h-3.5 w-3.5" />,
              },
            ]}
          />
        }
      />

      {activeTab === 'gemini' && (
        <div className="space-y-6">
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel className="space-y-3 p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--qg-text)]">
                  {isKa ? 'Gemini კავშირის სტატუსი' : 'Gemini Connection Status'}
                </span>
                <Button
                  variant="secondary"
                  size="xs"
                  leftIcon={<RefreshCw className={`h-3 w-3 ${geminiLoading ? 'animate-spin' : ''}`} />}
                  onClick={() => void refreshGemini()}
                  disabled={geminiLoading}
                >
                  {isKa ? 'მოდელების შემოწმება' : 'Check Live Models'}
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <StatusText
                  tone={keyStatus?.configured ? 'success' : 'warning'}
                  icon={keyStatus?.configured ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
                >
                  {keyStatus?.configured
                    ? isKa
                      ? 'API გასაღები კონფიგურირებულია'
                      : 'API key configured'
                    : isKa
                      ? 'API გასაღები არ არის მითითებული'
                      : 'API key not configured'}
                </StatusText>
                {keyStatus?.maskedHint && (
                  <span className="font-mono text-[11px] text-[var(--qg-text-muted)]">({keyStatus.maskedHint})</span>
                )}
                {keyStatus?.source && keyStatus.source !== 'none' && (
                  <span className="text-[11px] text-[var(--qg-text-muted)]">
                    · {keyStatus.source === 'windows_dpapi' ? 'Windows DPAPI' : isKa ? 'სერვერის გარემო' : 'Server environment'}
                  </span>
                )}
              </div>
              <div className="flex items-start gap-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-[11px] leading-relaxed text-[var(--qg-text-muted)]">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--qg-success)]" />
                <span>{isKa ? GEMINI_PRIVACY_NOTICE_KA : GEMINI_PRIVACY_NOTICE_EN}</span>
              </div>
            </Panel>

            <Panel className="space-y-3 p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--qg-text)]">
                  {isKa ? 'არჩეული მოდელი და უსაფრთხო გადართვა' : 'Active Model & Fallback Policy'}
                </span>
                <span className="font-mono text-[11px] text-[var(--qg-accent-soft)]">
                  {settings.aiProvider === 'gemini' ? settings.geminiModelId : `${settings.aiProvider} active`}
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] text-[var(--qg-text-muted)]">
                    {isKa ? 'შეცდომის შემთხვევაში' : 'Fallback Policy'}
                  </label>
                  <Select
                    value={settings.geminiFallbackPolicy}
                    onChange={(e) => onUpdateSettings({ geminiFallbackPolicy: e.target.value as GeminiFallbackPolicy })}
                    className="w-full"
                  >
                    <option value="ask">{isKa ? 'მკითხე გადართვამდე' : 'Ask before switching'}</option>
                    <option value="stop">{isKa ? 'გაჩერდი შეცდომაზე' : 'Stop on error'}</option>
                    <option value="fallback_to_backup">{isKa ? 'გამოიყენე სარეზერვო მოდელი' : 'Use backup model'}</option>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[var(--qg-text-muted)]">
                    {isKa ? 'სარეზერვო მოდელი' : 'Backup Model'}
                  </label>
                  <Select
                    value={settings.geminiBackupModelId}
                    onChange={(e) => onUpdateSettings({ geminiBackupModelId: e.target.value })}
                    className="w-full"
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
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3">
                <div className="text-[11px] font-medium text-[var(--qg-text-secondary)]">
                  {isKa ? 'ავტომატური გადართვის პრიორიტეტული რიგი' : 'Auto-Fallback Priority Sequence'}
                </div>
                <div className="space-y-1">
                  {fallbackQueue.map((item, idx) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-[var(--qg-border)] bg-[var(--qg-surface)] px-2.5 py-1 text-xs"
                    >
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          onChange={() => togglePriorityEnabled(idx)}
                          className="h-3.5 w-3.5 accent-[var(--qg-accent)]"
                        />
                        <span className="font-mono text-[11px] text-[var(--qg-text-muted)] tabular-nums">#{idx + 1}</span>
                        <span
                          className={`font-mono text-xs ${
                            item.enabled ? 'text-[var(--qg-text)]' : 'text-[var(--qg-text-muted)] line-through'
                          }`}
                        >
                          {item.id}
                        </span>
                      </label>
                      <div className="flex items-center gap-1">
                        <IconButton size="xs" onClick={() => movePriority(idx, -1)} disabled={idx === 0} aria-label={`Move ${item.id} up`}>
                          <ArrowUp className="h-3 w-3" />
                        </IconButton>
                        <IconButton
                          size="xs"
                          onClick={() => movePriority(idx, 1)}
                          disabled={idx === fallbackQueue.length - 1}
                          aria-label={`Move ${item.id} down`}
                        >
                          <ArrowDown className="h-3 w-3" />
                        </IconButton>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <p className="text-[11px] text-[var(--qg-text-muted)]">
                {isKa
                  ? 'ლიმიტის ამოწურვისას აპლიკაცია ავტომატურად გადაერთვება შემდეგ ჩართულ მოდელზე და გაჩვენებთ შეტყობინებას.'
                  : 'When a model hits temporary quota limits, translation switches along enabled priority models and logs the switch.'}
              </p>
            </Panel>
          </div>

          {geminiError && <InlineNotice tone="error">{geminiError}</InlineNotice>}

          <Panel className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-5 py-3">
              <span className="text-xs font-semibold text-[var(--qg-text)]">
                {isKa ? 'რეკომენდებული Gemini მოდელები (რეალური შემოწმება)' : 'Candidate Gemini Models (Live Availability)'}
              </span>
              {geminiLoading && (
                <StatusText tone="accent" icon={<Loader2 className="h-3 w-3 animate-spin" />}>
                  {isKa ? 'მოწმდება…' : 'Probing API…'}
                </StatusText>
              )}
            </div>

            <div className="divide-y divide-[var(--qg-border)]">
              {primaryCandidates.length === 0 && !geminiLoading && (
                <div className="px-5 py-6 text-xs text-[var(--qg-text-muted)]">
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
                          <span className="text-sm font-semibold text-[var(--qg-text)]">{model.displayName}</span>
                          <span className="font-mono text-xs text-[var(--qg-text-muted)]">{model.id}</span>
                          <span className={`text-[11px] font-medium ${model.available ? 'text-[var(--qg-success)]' : 'text-[var(--qg-error)]'}`}>
                            {model.available ? (isKa ? '· ხელმისაწვდომია' : '· Available') : isKa ? '· მიუწვდომელია' : '· Unavailable'}
                          </span>
                          {model.requiresPaidKey && (
                            <span className="text-[11px] text-[var(--qg-warning)]">
                              {isKa ? '· ფასიანი API გასაღები' : '· Paid tier required'}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[var(--qg-text-secondary)]">{isKa ? model.descriptionKa : model.descriptionEn}</p>
                        {(model.inputTokenLimit || model.outputTokenLimit) && (
                          <div className="font-mono text-[11px] text-[var(--qg-text-muted)] tabular-nums">
                            {model.inputTokenLimit ? `In: ${model.inputTokenLimit.toLocaleString()} tok` : ''}
                            {model.inputTokenLimit && model.outputTokenLimit ? ' · ' : ''}
                            {model.outputTokenLimit ? `Out: ${model.outputTokenLimit.toLocaleString()} tok` : ''}
                          </div>
                        )}
                        {model.error && <div className="text-[11px] text-[var(--qg-error)]">{model.error}</div>}
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <Button
                          variant="secondary"
                          size="xs"
                          leftIcon={isTesting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                          onClick={() => void handleTestGeminiModel(model.id)}
                          disabled={!model.available || isTesting}
                        >
                          {isKa ? 'თარგმანის ტესტი' : 'Test Translation'}
                        </Button>
                        <Button
                          variant={isSelected ? 'primary' : 'subtle'}
                          size="xs"
                          onClick={() =>
                            onUpdateSettings({
                              aiProvider: 'gemini',
                              localOnlyMode: false,
                              geminiModelId: model.id,
                            })
                          }
                          disabled={!model.available}
                        >
                          {isSelected ? (isKa ? 'არჩეულია' : 'Selected') : isKa ? 'არჩევა' : 'Select'}
                        </Button>
                      </div>
                    </div>

                    {test && (
                      <div
                        className={`space-y-1.5 rounded-lg border p-3 text-xs ${
                          test.ok ? 'border-[var(--qg-success)]/30 bg-[var(--qg-success)]/8' : 'border-[var(--qg-error)]/30 bg-[var(--qg-error)]/8'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className={test.ok ? 'font-semibold text-[var(--qg-success)]' : 'font-semibold text-[var(--qg-error)]'}>
                            {test.ok ? (isKa ? 'რეალური პასუხი მიღებულია' : 'Live response received') : isKa ? 'ტესტი ვერ შესრულდა' : 'Test failed'}
                          </span>
                          <span className="font-mono text-[var(--qg-text-muted)] tabular-nums">
                            {test.usage?.durationMs !== undefined ? `${test.usage.durationMs} ms` : ''}
                            {test.usage?.inputTokens !== undefined && test.usage?.outputTokens !== undefined
                              ? ` · ${test.usage.inputTokens} in / ${test.usage.outputTokens} out tok`
                              : ''}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--qg-text-muted)]">EN: {test.sampleSource}</div>
                        {test.ok && test.sampleTranslation ? (
                          <div className="text-sm font-medium text-[var(--qg-text)]">KA: {test.sampleTranslation}</div>
                        ) : (
                          <div className="text-xs text-[var(--qg-error)]">{test.error}</div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Panel>

          {extraLiveModels.length > 0 && (
            <Panel className="overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAllLiveModels((v) => !v)}
                className="flex w-full items-center justify-between px-5 py-3 text-left text-xs font-medium text-[var(--qg-text-secondary)] hover:bg-[var(--qg-hover)]"
              >
                <span>
                  {isKa
                    ? `ანგარიშზე ხელმისაწვდომი სხვა Gemini მოდელები (${extraLiveModels.length})`
                    : `Additional Live Gemini Models on This Account (${extraLiveModels.length})`}
                </span>
                <span className="text-[var(--qg-accent-soft)]">{showAllLiveModels ? (isKa ? 'დამალვა' : 'Hide') : isKa ? 'ჩვენება' : 'Show'}</span>
              </button>
              {showAllLiveModels && (
                <div className="divide-y divide-[var(--qg-border)] border-t border-[var(--qg-border)]">
                  {extraLiveModels.map((m) => {
                    const isSelected = settings.aiProvider === 'gemini' && settings.geminiModelId === m.id;
                    return (
                      <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-xs">
                        <div>
                          <span className="font-mono font-medium text-[var(--qg-text)]">{m.id}</span>
                          {m.displayName !== m.id && <span className="ml-2 text-[var(--qg-text-muted)]">{m.displayName}</span>}
                        </div>
                        <Button
                          variant={isSelected ? 'primary' : 'secondary'}
                          size="xs"
                          onClick={() =>
                            onUpdateSettings({
                              aiProvider: 'gemini',
                              localOnlyMode: false,
                              geminiModelId: m.id,
                            })
                          }
                        >
                          {isSelected ? (isKa ? 'არჩეულია' : 'Selected') : isKa ? 'არჩევა' : 'Select'}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>
          )}
        </div>
      )}

      {activeTab === 'ollama' && (
        <div className="space-y-6">
          <Panel className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <p className="text-xs text-[var(--qg-text-secondary)]">
              {isKa
                ? 'Ollama არის არასავალდებულო ლოკალური ოფლაინ ალტერნატივა. მთავარი თარგმნისთვის რეკომენდებულია Google Gemini.'
                : 'Ollama is an optional local offline fallback. Google Gemini is the primary recommended translation engine.'}
            </p>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />}
              onClick={() => void checkOllama()}
              disabled={checking}
            >
              {isKa ? 'Ollama-ს შემოწმება' : 'Check Ollama'}
            </Button>
          </Panel>

          <div className="grid gap-4 md:grid-cols-2">
            <Panel className="space-y-2 p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--qg-text)]">Ollama Service (Optional)</span>
                <StatusText tone={status?.reachable ? 'success' : status === null ? 'neutral' : 'warning'}>
                  {status?.reachable
                    ? isKa
                      ? 'დაკავშირებულია'
                      : 'Connected'
                    : status === null
                      ? isKa
                        ? 'შეუმოწმებელია'
                        : 'Not checked'
                      : isKa
                        ? 'მიუწვდომელია'
                        : 'Offline'}
                </StatusText>
              </div>
              <Input
                value={settings.aiEndpoint}
                onChange={(e) => onUpdateSettings({ aiEndpoint: e.target.value })}
                className="font-mono"
              />
              {status?.cliVersion && <p className="font-mono text-[11px] text-[var(--qg-text-muted)]">CLI: {status.cliVersion}</p>}
              {status?.error && <p className="text-[11px] text-[var(--qg-warning)]">{status.error}</p>}
            </Panel>

            <Panel className="space-y-2 p-5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--qg-text)]">
                <Cpu className="h-4 w-4 text-[var(--qg-accent-soft)]" />
                <span>{isKa ? 'სისტემის რესურსები' : 'Detected Hardware'}</span>
              </div>
              {hardware?.detected ? (
                <div className="space-y-1 font-mono text-xs text-[var(--qg-text-secondary)] tabular-nums">
                  <div>
                    {hardware.cpuModel} ({hardware.cpuCores} cores)
                  </div>
                  <div>
                    RAM: {hardware.totalRamGb} GB ({hardware.freeRamGb} GB free)
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[var(--qg-text-muted)]">
                  {isKa
                    ? 'RAM/CPU/VRAM ანალიზი ხელმისაწვდომია Windows დესკტოპ აპში.'
                    : 'Automatic RAM/CPU/VRAM detection runs in the Windows desktop app.'}
                </p>
              )}
            </Panel>
          </div>

          {statusMsg && <InlineNotice tone="warning">{statusMsg}</InlineNotice>}

          <Panel className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-5 py-3">
              <span className="text-xs font-semibold text-[var(--qg-text)]">{isKa ? 'ლოკალური მოდელები' : 'Local Ollama Models'}</span>
              <div className="flex items-center gap-2">
                <Input
                  value={customModel}
                  onChange={(e) => setCustomModel(e.target.value)}
                  placeholder={isKa ? 'მოდელი (მაგ: gemma3:4b)' : 'Custom tag (e.g. gemma3:4b)'}
                  className="w-48 font-mono"
                />
                <Button
                  variant="subtle"
                  size="xs"
                  leftIcon={<Plus className="h-3.5 w-3.5" />}
                  onClick={() => {
                    if (!customModel.trim()) return;
                    void handlePull(customModel.trim());
                    setCustomModel('');
                  }}
                >
                  Pull
                </Button>
              </div>
            </div>

            <div className="divide-y divide-[var(--qg-border)]">
              {allDisplayOllamaModels.map((model) => {
                const isInstalled = activeModels.includes(model.id);
                const isSelected = settings.aiProvider === 'ollama' && settings.selectedModelId === model.id;
                const prog = pullProgress[model.id];
                return (
                  <div key={model.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-[var(--qg-text)]">{model.id}</span>
                        {model.requiredRamGb > 0 && (
                          <span className="text-[11px] text-[var(--qg-text-muted)] tabular-nums">
                            {model.downloadSizeGb} GB · {model.requiredRamGb} GB RAM · {model.license}
                          </span>
                        )}
                        <span className={`text-[11px] font-medium ${isInstalled ? 'text-[var(--qg-success)]' : 'text-[var(--qg-text-muted)]'}`}>
                          {isInstalled ? (isKa ? '· დაყენებულია' : '· Installed') : isKa ? '· არ არის დაყენებული' : '· Not installed'}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--qg-text-secondary)]">
                        {isKa ? model.georgianQualityNoteKa : model.georgianQualityNoteEn}
                      </p>
                      {prog && !prog.done && (
                        <div className="mt-2 max-w-sm space-y-1">
                          <div className="flex justify-between text-[11px] text-[var(--qg-accent-soft)]">
                            <span>{prog.status}</span>
                            <span className="font-mono tabular-nums">{prog.percent ?? 0}%</span>
                          </div>
                          <ProgressBar value={prog.percent ?? 0} />
                        </div>
                      )}
                      {prog?.error && <p className="text-[11px] text-[var(--qg-error)]">{prog.error}</p>}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {isInstalled ? (
                        <>
                          <Button
                            variant={isSelected ? 'primary' : 'secondary'}
                            size="xs"
                            onClick={() => onUpdateSettings({ aiProvider: 'ollama', selectedModelId: model.id })}
                          >
                            {isSelected ? (isKa ? 'არჩეულია' : 'Active') : isKa ? 'არჩევა' : 'Use Ollama'}
                          </Button>
                          <IconButton size="xs" onClick={() => void handleDelete(model.id)} aria-label={`Delete ${model.id}`}>
                            <Trash2 className="h-3.5 w-3.5 text-[var(--qg-error)]" />
                          </IconButton>
                        </>
                      ) : (
                        <Button
                          variant="secondary"
                          size="xs"
                          leftIcon={<Download className="h-3.5 w-3.5" />}
                          onClick={() => void handlePull(model.id)}
                        >
                          {isKa ? 'ჩამოტვირთვა' : 'Download'}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>

          <Panel className="space-y-4 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[var(--qg-text)]">
                  {isKa ? 'Ollama-ს ლოკალური Benchmark' : 'Local Ollama Benchmark'}
                </h2>
                <p className="text-xs text-[var(--qg-text-muted)]">
                  {isKa ? 'ამოწმებს მხოლოდ რეალურად დაყენებულ Ollama მოდელებს.' : 'Runs live prompts against installed local Ollama models.'}
                </p>
              </div>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Play className="h-3.5 w-3.5" />}
                onClick={() => void handleRunBenchmark()}
                disabled={benchmarkRunning || activeModels.length === 0}
              >
                {benchmarkRunning ? (isKa ? 'მიმდინარეობს…' : 'Running…') : isKa ? 'ტესტის გაშვება' : 'Run Benchmark'}
              </Button>
            </div>

            <div className="space-y-4">
              {GEORGIAN_BENCHMARK_CASES.map((bc) => {
                const caseResults = benchmarkResults.filter((r) => r.caseId === bc.id);
                return (
                  <div key={bc.id} className="space-y-3 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[var(--qg-accent-soft)]">{bc.category}</span>
                      <span className="text-[var(--qg-text-muted)]">{bc.contextNote}</span>
                    </div>
                    <div className="text-sm text-[var(--qg-text)]">{bc.sourceText}</div>

                    {caseResults.length > 0 && (
                      <div className="grid gap-3 pt-2 md:grid-cols-2">
                        {caseResults.map((res) => (
                          <div key={res.model} className="space-y-2 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-surface)] p-3 text-xs">
                            <div className="flex items-center justify-between font-mono text-[11px]">
                              <span className="font-semibold text-[var(--qg-text)]">{res.model}</span>
                              <span className="text-[var(--qg-text-muted)] tabular-nums">{res.durationMs} ms</span>
                            </div>
                            {res.error ? (
                              <div className="text-[var(--qg-error)]">{res.error}</div>
                            ) : (
                              <div className="text-[var(--qg-text)]">{res.outputText}</div>
                            )}
                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--qg-text-muted)]">
                              <StatusText
                                tone={res.tokensValid ? 'success' : 'error'}
                                icon={res.tokensValid ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                              >
                                {res.tokensValid ? 'Tokens OK' : 'Token Issue'}
                              </StatusText>
                              <span className="tabular-nums">KA: {res.georgianRatioPct}%</span>
                              {res.cyrillicLeak && <span className="text-[var(--qg-error)]">Cyrillic detected</span>}
                            </div>
                            <div className="flex items-center gap-1.5 pt-1">
                              <span className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'შეფასება:' : 'Human:'}</span>
                              {(['great', 'ok', 'poor'] as const).map((rating) => (
                                <Button
                                  key={rating}
                                  variant={res.humanRating === rating ? 'primary' : 'ghost'}
                                  size="xs"
                                  onClick={() => rateResult(bc.id, res.model, rating)}
                                  className="capitalize"
                                >
                                  {rating}
                                </Button>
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
          </Panel>
        </div>
      )}
    </div>
  );
}
