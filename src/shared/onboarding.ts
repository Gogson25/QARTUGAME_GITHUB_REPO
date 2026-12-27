import type {
  AppSettings,
  NavSection,
  OnboardingState,
  TourState,
} from './types.js';

export const ONBOARDING_SCHEMA_VERSION = 1;
export const ONBOARDING_TOTAL_STEPS = 4;

export interface GuidedTourStep {
  id: string;
  /** CSS selector pointing at the real UI anchor (`[data-tour="..."]`) */
  targetSelector: string;
  /** Optional navigation section to ensure the anchor is visible */
  navigateTo?: NavSection;
  /** Optional Settings tab when navigating to settings */
  settingsTab?: 'ai' | 'theme' | 'models' | 'general' | 'storage' | 'dependencies' | 'about';
  titleKa: string;
  titleEn: string;
  bodyKa: string;
  bodyEn: string;
  tipKa?: string;
  tipEn?: string;
}

export const GUIDED_TOUR_STEPS: GuidedTourStep[] = [
  {
    id: 'sidebar_brand',
    targetSelector: '[data-tour="sidebar-nav"]',
    navigateTo: 'dashboard',
    titleKa: 'ნავიგაციის პანელი',
    titleEn: 'Navigation Sidebar',
    bodyKa:
      'აქედან გადახვალ ყველა სექციაზე: მთავარი გვერდი, თამაშების ბიბლიოთეკა, თარგმანის სამუშაო სივრცე, ფონტები, აუდიო და ბილდერი.',
    bodyEn:
      'Jump between Home, Games Library, Translation Workspace, Fonts, Audio, Review, and Patch Builder from the main rail.',
    tipKa: 'შეგიძლია პანელი დაკეცო უფრო დიდი სამუშაო არისთვის.',
    tipEn: 'You can collapse the rail anytime for a wider editing workspace.',
  },
  {
    id: 'add_game',
    targetSelector: '[data-tour="nav-add-game"]',
    navigateTo: 'dashboard',
    titleKa: 'თამაშის ან ფაილის დამატება',
    titleEn: 'Add Game or Localization File',
    bodyKa:
      'დააჭირე „თამაშის დამატება“-ს, რომ აირჩიო Unreal Engine 4/5 საქაღალდე ან ცალკეული .locres, .po, .csv, .json, .srt/.vtt ფაილები.',
    bodyEn:
      'Click Add Game to scan an Unreal Engine 4/5 folder or import standalone .locres, .po, .csv, .json, or .srt/.vtt files.',
    tipKa: 'ორიგინალი თამაშის ფაილები არასდროს იცვლება — იქმნება მხოლოდ უსაფრთხო პატჩი.',
    tipEn: 'Original game files are never modified — QartuGame always builds safe separate patches.',
  },
  {
    id: 'global_search',
    targetSelector: '[data-tour="global-search"]',
    titleKa: 'სწრაფი ძებნა და ბრძანებები',
    titleEn: 'Quick Search & Command Palette',
    bodyKa:
      'გამოიყენე Ctrl + K ნებისმიერი თამაშის, განყოფილების, თემების სტუდიის, დიაგნოსტიკის ან ამ ტურის მყისიერად გასახსნელად.',
    bodyEn:
      'Press Ctrl + K anytime to jump to projects, sections, Theme Studio, diagnostics, or replay this interactive tour.',
  },
  {
    id: 'translation_section',
    targetSelector: '[data-tour="nav-translation"]',
    titleKa: 'თარგმანის სამუშაო სივრცე',
    titleEn: 'Translation Workspace',
    bodyKa:
      'ორენოვანი რედაქტორი იცავს ცვლადებს ({PlayerName}, %s, <tags>) და იყენებს Google Gemini AI-ს, გლოსარიუმსა და Translation Memory-ს.',
    bodyEn:
      'The side-by-side editor protects placeholders ({PlayerName}, %s, <tags>) and connects directly to Google Gemini AI, Glossary, and Translation Memory.',
    tipKa: 'შეგიძლია იმუშაო Workspace ან Focus რეჟიმში.',
    tipEn: 'Switch between full Workspace and distraction-free Focus mode inside the editor.',
  },
  {
    id: 'fonts_section',
    targetSelector: '[data-tour="nav-fonts"]',
    titleKa: 'ქართული ფონტების სტუდია',
    titleEn: 'Georgian Fonts Studio',
    bodyKa:
      'შეამოწმე თამაშის ფონტების ქართული სიმბოლოების დაფარვა (SFNT cmap), ნახე live preview და შეარჩიე საუკეთესო .ttf / .otf ჩანაცვლება.',
    bodyEn:
      'Audit real Georgian glyph coverage via SFNT cmap tables, compare live previews, and replace missing fonts cleanly.',
  },
  {
    id: 'build_section',
    targetSelector: '[data-tour="nav-build"]',
    titleKa: 'ვალიდაცია და პატჩის შექმნა',
    titleEn: 'Validation & Patch Builder',
    bodyKa:
      'აქ შეგიძლია გააკეთო QA შემოწმება, სარეზერვო ასლი, ტესტ ბილდი და საბოლოო .pak პატჩის ექსპორტი სრული ინსტრუქციით.',
    bodyEn:
      'Run automated QA checks, create restore points, generate quick test builds, and export final .pak patches safely.',
  },
  {
    id: 'theme_studio',
    targetSelector: '[data-tour="dock-theme"]',
    navigateTo: 'settings',
    settingsTab: 'theme',
    titleKa: 'თემების სტუდია 2.0',
    titleEn: 'Theme Studio 2.0',
    bodyKa:
      'აირჩიე 29 სეზონური, საფირმო და ატმოსფერული თემიდან, მართე ფერები, ვარსკვლავები, თოვა, ავრორა და შეინახე შენი პალიტრები.',
    bodyEn:
      'Explore 29 seasonal, signature, and atmospheric presets, customize all 18 color tokens, layer calm ambient motion, and save custom themes.',
  },
  {
    id: 'ai_settings',
    targetSelector: '[data-tour="nav-settings"]',
    navigateTo: 'settings',
    settingsTab: 'ai',
    titleKa: 'Gemini API და პარამეტრები',
    titleEn: 'Gemini API & Settings',
    bodyKa:
      'მართე Google Gemini API გასაღები (დაშიფრული Windows DPAPI-ით), აირჩიე მოდელი, ან სურვილისამებრ ჩართე ლოკალური Ollama.',
    bodyEn:
      'Configure your Google Gemini API key (encrypted via Windows DPAPI), choose preferred models, or opt into local Ollama.',
  },
  {
    id: 'help_replay',
    targetSelector: '[data-tour="dock-help"]',
    navigateTo: 'settings',
    settingsTab: 'about',
    titleKa: 'დახმარება და ტურის გამეორება',
    titleEn: 'Help Center & Replay Tour',
    bodyKa:
      'როცა დაგჭირდება, ამ ღილაკიდან (ან Ctrl + K მენიუდან) ნებისმიერ დროს შეძლებ ამ გზამკვლევი ტურის თავიდან გაშვებას.',
    bodyEn:
      'You can replay this interactive walkthrough or re-open the Welcome Guide anytime from Help & About or Ctrl + K.',
  },
];

export function createDefaultOnboardingState(overrides?: Partial<OnboardingState>): OnboardingState {
  return {
    schemaVersion: ONBOARDING_SCHEMA_VERSION,
    status: 'not_started',
    currentStep: 0,
    completedSteps: [],
    skipped: false,
    geminiSkipped: false,
    geminiConfiguredAtOnboarding: false,
    installDetectedAsExisting: false,
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

export function createDefaultTourState(overrides?: Partial<TourState>): TourState {
  return {
    status: 'not_started',
    currentStepIndex: 0,
    completedStepIds: [],
    skipped: false,
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

export function sanitizeOnboardingState(raw?: Partial<OnboardingState> | null): OnboardingState | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const status =
    raw.status === 'not_started' ||
    raw.status === 'in_progress' ||
    raw.status === 'completed' ||
    raw.status === 'skipped'
      ? raw.status
      : 'not_started';
  const currentStep =
    typeof raw.currentStep === 'number' && Number.isFinite(raw.currentStep)
      ? Math.max(0, Math.min(ONBOARDING_TOTAL_STEPS - 1, Math.round(raw.currentStep)))
      : 0;
  const completedSteps = Array.isArray(raw.completedSteps)
    ? Array.from(
        new Set(
          raw.completedSteps.filter(
            (n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < ONBOARDING_TOTAL_STEPS,
          ),
        ),
      ).sort((a, b) => a - b)
    : [];
  return {
    schemaVersion: typeof raw.schemaVersion === 'number' ? raw.schemaVersion : ONBOARDING_SCHEMA_VERSION,
    status,
    currentStep,
    completedSteps,
    skipped: Boolean(raw.skipped),
    geminiSkipped: Boolean(raw.geminiSkipped),
    geminiConfiguredAtOnboarding: Boolean(raw.geminiConfiguredAtOnboarding),
    installDetectedAsExisting: Boolean(raw.installDetectedAsExisting),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    completedAt: typeof raw.completedAt === 'string' ? raw.completedAt : undefined,
  };
}

export function sanitizeTourState(raw?: Partial<TourState> | null): TourState | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const status =
    raw.status === 'not_started' ||
    raw.status === 'in_progress' ||
    raw.status === 'completed' ||
    raw.status === 'skipped'
      ? raw.status
      : 'not_started';
  const maxIdx = Math.max(0, GUIDED_TOUR_STEPS.length - 1);
  const currentStepIndex =
    typeof raw.currentStepIndex === 'number' && Number.isFinite(raw.currentStepIndex)
      ? Math.max(0, Math.min(maxIdx, Math.round(raw.currentStepIndex)))
      : 0;
  const validIds = new Set(GUIDED_TOUR_STEPS.map((s) => s.id));
  const completedStepIds = Array.isArray(raw.completedStepIds)
    ? Array.from(new Set(raw.completedStepIds.filter((id): id is string => typeof id === 'string' && validIds.has(id))))
    : [];
  return {
    status,
    currentStepIndex,
    completedStepIds,
    skipped: Boolean(raw.skipped),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    completedAt: typeof raw.completedAt === 'string' ? raw.completedAt : undefined,
  };
}

/**
 * Determines whether the first-run Welcome Experience should appear.
 * Strictly returns FALSE for existing installations (saved projects or prior persisted settings without onboarding metadata)
 * so existing users are never interrupted or have their preferences reset.
 */
export function evaluateFirstRunOnboarding(params: {
  hasPersistedSettings: boolean;
  existingProjectsCount: number;
  onboarding?: OnboardingState | null;
}): { shouldShow: boolean; markExistingSilent: boolean } {
  const { hasPersistedSettings, existingProjectsCount, onboarding } = params;

  if (onboarding) {
    if (onboarding.status === 'completed' || onboarding.status === 'skipped') {
      return { shouldShow: false, markExistingSilent: false };
    }
    return { shouldShow: true, markExistingSilent: false };
  }

  // No onboarding record yet: if user already has projects or prior persisted settings, treat as existing user.
  if (existingProjectsCount > 0 || hasPersistedSettings) {
    return { shouldShow: false, markExistingSilent: true };
  }

  return { shouldShow: true, markExistingSilent: false };
}

export function advanceOnboardingStep(state: OnboardingState, nextStep: number): OnboardingState {
  const clamped = Math.max(0, Math.min(ONBOARDING_TOTAL_STEPS - 1, Math.round(nextStep)));
  const completed = new Set(state.completedSteps);
  if (state.currentStep >= 0 && state.currentStep < ONBOARDING_TOTAL_STEPS && clamped > state.currentStep) {
    completed.add(state.currentStep);
  }
  return {
    ...state,
    status: 'in_progress',
    currentStep: clamped,
    completedSteps: Array.from(completed).sort((a, b) => a - b),
    updatedAt: new Date().toISOString(),
  };
}

export function completeOnboardingState(
  state: OnboardingState,
  extras?: Partial<Pick<OnboardingState, 'geminiSkipped' | 'geminiConfiguredAtOnboarding'>>,
): OnboardingState {
  const now = new Date().toISOString();
  const completed = Array.from({ length: ONBOARDING_TOTAL_STEPS }, (_, i) => i);
  return {
    ...state,
    ...extras,
    status: 'completed',
    currentStep: ONBOARDING_TOTAL_STEPS - 1,
    completedSteps: completed,
    skipped: false,
    updatedAt: now,
    completedAt: now,
  };
}

export function skipOnboardingState(state: OnboardingState): OnboardingState {
  const now = new Date().toISOString();
  return {
    ...state,
    status: 'skipped',
    skipped: true,
    updatedAt: now,
    completedAt: now,
  };
}

export function startOrRestartTourState(fromIndex = 0): TourState {
  const maxIdx = Math.max(0, GUIDED_TOUR_STEPS.length - 1);
  return {
    status: 'in_progress',
    currentStepIndex: Math.max(0, Math.min(maxIdx, fromIndex)),
    completedStepIds: [],
    skipped: false,
    updatedAt: new Date().toISOString(),
  };
}

export function advanceTourStep(state: TourState): TourState {
  const currentStep = GUIDED_TOUR_STEPS[state.currentStepIndex];
  const completed = new Set(state.completedStepIds);
  if (currentStep) completed.add(currentStep.id);

  if (state.currentStepIndex >= GUIDED_TOUR_STEPS.length - 1) {
    const now = new Date().toISOString();
    return {
      ...state,
      status: 'completed',
      completedStepIds: Array.from(completed),
      skipped: false,
      updatedAt: now,
      completedAt: now,
    };
  }
  return {
    ...state,
    status: 'in_progress',
    currentStepIndex: state.currentStepIndex + 1,
    completedStepIds: Array.from(completed),
    updatedAt: new Date().toISOString(),
  };
}

export function previousTourStep(state: TourState): TourState {
  return {
    ...state,
    status: 'in_progress',
    currentStepIndex: Math.max(0, state.currentStepIndex - 1),
    updatedAt: new Date().toISOString(),
  };
}

export function skipTourState(state: TourState): TourState {
  const now = new Date().toISOString();
  return {
    ...state,
    status: 'skipped',
    skipped: true,
    updatedAt: now,
    completedAt: now,
  };
}

export function extractSafeSettingsForOnboarding(settings: AppSettings): Pick<
  AppSettings,
  'interfaceLang' | 'theme' | 'onboarding' | 'tour'
> {
  return {
    interfaceLang: settings.interfaceLang,
    theme: settings.theme,
    onboarding: settings.onboarding,
    tour: settings.tour,
  };
}
