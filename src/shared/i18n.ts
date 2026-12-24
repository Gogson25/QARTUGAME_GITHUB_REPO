import type {
  InterfaceLang,
  ProjectStatus,
  SaveStateStatus,
  TranslationMode,
  TranslationProfileId,
  TranslationStatus,
  WorkflowStage,
} from './types';

export const STATUS_LABELS: Record<TranslationStatus, { ka: string; en: string }> = {
  untranslated: { ka: 'უთარგმნელი', en: 'Not Translated' },
  ai_draft: { ka: 'AI ნათარგმნი', en: 'AI Translated' },
  needs_review: { ka: 'გადასამოწმებელი', en: 'Needs Review' },
  translated: { ka: 'ხელით ნათარგმნი', en: 'Manually Edited' },
  verified: { ka: 'დამტკიცებული', en: 'Approved' },
  unchanged: { ka: 'უცვლელი', en: 'Unchanged' },
  skipped: { ka: 'გამოტოვებული', en: 'Skipped' },
  error: { ka: 'ვალიდაციის შეცდომა', en: 'Failed Validation' },
};

export const MODE_LABELS: Record<TranslationMode, { ka: string; en: string }> = {
  natural: { ka: 'ბუნებრივი თამაშის ლოკალიზაცია', en: 'Natural Game Localization' },
  cinematic: { ka: 'კინემატოგრაფიული ლოკალიზაცია', en: 'Cinematic Localization' },
  contextual: { ka: 'კონტექსტური დიალოგი', en: 'Contextual Dialogue' },
  literary: { ka: 'მხატვრული ლოკალიზაცია', en: 'Literary Localization' },
  ui: { ka: 'UI ლოკალიზაცია (მოკლე)', en: 'UI Localization' },
  manual: { ka: 'ხელით თარგმნა (AI გარეშე)', en: 'Manual Translation' },
};

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, { ka: string; en: string }> = {
  imported: { ka: 'იმპორტირებული', en: 'Imported' },
  scanning: { ka: 'სკანირდება', en: 'Scanning' },
  extracted: { ka: 'ამოღებული', en: 'Extracted' },
  translating: { ka: 'ითარგმნება', en: 'Translating' },
  validated: { ka: 'შემოწმებული', en: 'Validated' },
  built: { ka: 'აგებული', en: 'Built' },
  installed: { ka: 'დაყენებული', en: 'Installed' },
  tested_in_game: { ka: 'თამაშში შემოწმებული', en: 'Tested in Game' },
};

export const WORKFLOW_STAGE_LABELS: Record<WorkflowStage, { code: string; ka: string; en: string }> = {
  scan: { code: 'SCAN', ka: 'სკანირება', en: 'Scan' },
  extract: { code: 'EXTRACT', ka: 'ამოღება', en: 'Extract' },
  translate: { code: 'TRANSLATE', ka: 'თარგმნა', en: 'Translate' },
  review: { code: 'REVIEW', ka: 'გადამოწმება', en: 'Review' },
  build: { code: 'BUILD', ka: 'აგება', en: 'Build' },
};

export const SAVE_STATE_LABELS: Record<SaveStateStatus, { ka: string; en: string }> = {
  saved: { ka: 'შენახულია', en: 'Saved' },
  saving: { ka: 'ინახება…', en: 'Saving…' },
  unsaved: { ka: 'შეუნახავი ცვლილებები', en: 'Unsaved changes' },
  recovery_available: { ka: 'აღდგენის წერტილი ხელმისაწვდომია', en: 'Recovery available' },
  error: { ka: 'შენახვის შეცდომა', en: 'Save failed' },
};

export const PROFILE_LABELS: Record<TranslationProfileId, { ka: string; en: string }> = {
  natural_ka: { ka: 'ბუნებრივი ქართული', en: 'Natural Georgian' },
  cinematic: { ka: 'კინემატოგრაფიული', en: 'Cinematic' },
  casual: { ka: 'არაფორმალური', en: 'Casual' },
  formal: { ka: 'ოფიციალური', en: 'Formal' },
  humorous: { ka: 'იუმორისტული', en: 'Humorous' },
  dark_serious: { ka: 'მძიმე / სერიოზული', en: 'Dark & Serious' },
  historical: { ka: 'ისტორიული', en: 'Historical' },
  fantasy: { ka: 'ფენტეზი', en: 'Fantasy' },
  military: { ka: 'სამხედრო', en: 'Military' },
  scifi: { ka: 'სამეცნიერო ფანტასტიკა', en: 'Sci-Fi' },
  street: { ka: 'სასაუბრო / ქუჩის', en: 'Street / Informal' },
  minimal_ui: { ka: 'ლაკონიური UI', en: 'Minimalist UI' },
};

export const NAV_LABELS: Record<string, { ka: string; en: string }> = {
  dashboard: { ka: 'მთავარი', en: 'Dashboard' },
  setup: { ka: 'ინსტალაციის ცენტრი', en: 'Setup Center' },
  games: { ka: 'თამაშების ბიბლიოთეკა', en: 'Games Library' },
  overview: { ka: 'მიმოხილვა', en: 'Overview' },
  resources: { ka: 'რესურსები', en: 'Resources' },
  archives: { ka: 'არქივები (.pak / .utoc)', en: 'Archive Explorer' },
  translation: { ka: 'თარგმნა', en: 'Translation' },
  glossary: { ka: 'გლოსარიუმი', en: 'Glossary' },
  tm: { ka: 'თარგმანის მეხსიერება', en: 'Translation Memory' },
  models: { ka: 'AI მოდელები', en: 'AI Models' },
  fonts: { ka: 'ფონტები', en: 'Fonts' },
  audio: { ka: 'აუდიო და სუბტიტრები', en: 'Audio & Subtitles' },
  review: { ka: 'ხარისხის შემოწმება', en: 'Review' },
  build: { ka: 'აგება და ტესტი', en: 'Build' },
  backups: { ka: 'სარეზერვო ასლები', en: 'Backups' },
  diagnostics: { ka: 'დიაგნოსტიკა', en: 'Diagnostics' },
  tools: { ka: 'ინსტრუმენტები', en: 'Dependencies' },
  settings: { ka: 'პარამეტრები', en: 'Settings' },
  help: { ka: 'დახმარება', en: 'Help' },
  about: { ka: 'შესახებ', en: 'About' },
};

export const UI_TEXT = {
  heroTitle: { ka: 'თამაშები ქართულად იწყება აქ.', en: 'Games in Georgian start here.' },
  heroSubtitle: {
    ka: 'შემოიტანე რეალური თამაშის საქაღალდე ან ლოკალიზაციის ფაილი, თარგმნე ბუნებრივ ქართულად Google Gemini-ით და ააგე ქართული პაჩი.',
    en: 'Import a real game folder or localization file, translate into natural Georgian with Google Gemini, and build a Georgian patch.',
  },
  addGame: { ka: 'თამაშის დამატება', en: 'Add Game' },
  emptyLibraryTitle: { ka: 'ბიბლიოთეკა ცარიელია', en: 'No games imported yet' },
  emptyLibrarySubtitle: {
    ka: 'გადმოიტანე თამაშის საქაღალდე ან აირჩიე რეალური ფაილი (.locres, .po, .csv, .json, .xml, .ini, .manifest, .srt, .vtt, .ttf, .otf).',
    en: 'Drop a game folder or select real files (.locres, .po, .csv, .json, .xml, .ini, .manifest, .srt, .vtt, .ttf, .otf).',
  },
  browserModeNotice: {
    ka: 'ბრაუზერის რეჟიმი: Google Gemini თარგმნა, ფაილების იმპორტი, ბინარული .locres/.ttf ანალიზი და პაჩის ჩამოტვირთვა მუშაობს აქ. SQLite, მრავალ-GB .pak არქივები და თამაშში დაყენება მუშაობს Windows დესკტოპ აპში.',
    en: 'Browser mode: Google Gemini translation, file import, binary .locres/.ttf parsing, and patch export work here. SQLite, multi-GB .pak archives, and direct game install run in the Windows desktop app.',
  },
  restoreOriginal: {
    ka: 'თარგმანის წაშლა და ორიგინალის აღდგენა',
    en: 'Remove patch & restore original',
  },
  buildAndInstall: { ka: 'აგება და დაყენება', en: 'Build & Install' },
  createTestBuild: { ka: 'ტესტ ბილდის შექმნა', en: 'Create Test Build' },
  zeroCostLocal: {
    ka: 'Google Gemini · ბუნებრივი ქართული · პროექტები ინახება ლოკალურად',
    en: 'Google Gemini · Natural Georgian · Projects stay local',
  },
  creatorLine: {
    ka: 'Created by Gogson25 — Goga Otarashvili',
    en: 'Created by Gogson25 — Goga Otarashvili',
  },
  founderLine: {
    ka: 'Founder & Developer: Gogson25 (გოგა ოთარაშვილი)',
    en: 'Founder & Developer: Gogson25 (Goga Otarashvili)',
  },
};

export function t(key: keyof typeof UI_TEXT, lang: InterfaceLang): string {
  return UI_TEXT[key][lang];
}
