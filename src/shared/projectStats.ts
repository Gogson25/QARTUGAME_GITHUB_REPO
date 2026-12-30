import type {
  AudioAsset,
  GameFontAsset,
  ProjectStats,
  TranslationEntry,
} from './types.js';

const GEORGIAN_SCRIPT_RE = /[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/;

export interface AuthoritativeProjectStats extends ProjectStats {
  uniqueVisibleStrings: number;
  duplicateVisibleStrings: number;
  manualTranslatedStrings: number;
  untranslatedStrings: number;
  georgianValidatedStrings: number;
  uassetTranslatedStrings: number;
  locresTranslatedStrings: number;
}

export function hasGeorgianScript(text: string | null | undefined): boolean {
  return Boolean(text && GEORGIAN_SCRIPT_RE.test(text));
}

export function isEntryStrictlyApproved(
  entry: Pick<TranslationEntry, 'status' | 'translatedText'>,
): boolean {
  const translated = (entry.translatedText || '').trim();
  return (entry.status === 'verified' || entry.status === 'translated') && translated.length > 0;
}

/**
 * Unified truth predicate used across DB stats, Dashboard, Games Library,
 * Overview, Workspace, Build validation, and Diagnostic exports.
 *
 * Counts any entry that already has a usable localized translation:
 * - status === 'verified' or 'translated' (non-empty)
 * - status === 'ai_draft' or 'needs_review' with non-empty localized text
 *   (either differing from sourceText, containing Georgian script, or tagged as AI/TM/manual output)
 * - modified fallback rows whose translatedText differs from sourceText
 */
export function isEntryUsablyTranslated(
  entry: Pick<
    TranslationEntry,
    'status' | 'sourceText' | 'translatedText' | 'aiGenerated' | 'translationSource'
  >,
): boolean {
  if (entry.status === 'skipped' || entry.status === 'error' || entry.status === 'unchanged') {
    return false;
  }
  const translated = (entry.translatedText || '').trim();
  if (!translated) {
    return false;
  }
  if (entry.status === 'verified' || entry.status === 'translated') {
    return true;
  }
  const source = (entry.sourceText || '').trim();
  if (entry.status === 'ai_draft' || entry.status === 'needs_review') {
    return (
      translated !== source ||
      hasGeorgianScript(translated) ||
      Boolean(entry.aiGenerated) ||
      entry.translationSource === 'gemini' ||
      entry.translationSource === 'tm' ||
      entry.translationSource === 'local_ai' ||
      entry.translationSource === 'glossary' ||
      entry.translationSource === 'manual'
    );
  }
  return translated !== source;
}

export function computeAuthoritativeProjectStats(
  entries: TranslationEntry[],
  fonts: GameFontAsset[] = [],
  audioAssets: AudioAsset[] = [],
): AuthoritativeProjectStats {
  const uniqueSourceTexts = new Set<string>();
  let translatedStrings = 0;
  let aiDraftStrings = 0;
  let needsReviewStrings = 0;
  let verifiedStrings = 0;
  let manualTranslatedStrings = 0;
  let untranslatedStrings = 0;
  let skippedStrings = 0;
  let errorStrings = 0;
  let georgianValidatedStrings = 0;
  let uassetTranslatedStrings = 0;
  let locresTranslatedStrings = 0;

  for (const e of entries) {
    uniqueSourceTexts.add((e.sourceText || '').trim());

    if (e.status === 'ai_draft') aiDraftStrings += 1;
    else if (e.status === 'needs_review') needsReviewStrings += 1;
    else if (e.status === 'verified') verifiedStrings += 1;
    else if (e.status === 'translated') manualTranslatedStrings += 1;
    else if (e.status === 'skipped') skippedStrings += 1;
    else if (e.status === 'untranslated') untranslatedStrings += 1;

    if (Array.isArray(e.validationWarnings) && e.validationWarnings.some((w) => w.severity === 'error')) {
      errorStrings += 1;
    }

    if (isEntryUsablyTranslated(e)) {
      translatedStrings += 1;
      if (hasGeorgianScript(e.translatedText)) {
        georgianValidatedStrings += 1;
      }
      const fp = e.filePath || '';
      if (/\.(uasset|uexp)$/i.test(fp)) {
        uassetTranslatedStrings += 1;
      } else if (/\.(locres|locmeta|po|csv|tsv|json|ini|txt)$/i.test(fp)) {
        locresTranslatedStrings += 1;
      }
    }
  }

  const totalStrings = entries.length;
  const uniqueVisibleStrings = uniqueSourceTexts.size;
  const duplicateVisibleStrings = Math.max(0, totalStrings - uniqueVisibleStrings);

  return {
    totalStrings,
    translatedStrings,
    aiDraftStrings,
    needsReviewStrings,
    verifiedStrings,
    manualTranslatedStrings,
    untranslatedStrings,
    skippedStrings,
    errorStrings,
    uniqueVisibleStrings,
    duplicateVisibleStrings,
    georgianValidatedStrings,
    uassetTranslatedStrings,
    locresTranslatedStrings,
    totalFonts: fonts.length,
    replacedFonts: fonts.filter((f) => Boolean(f.replacementFontId) || Boolean(f.hasGeorgianGlyphs)).length,
    totalAudio: audioAssets.length,
    localizedAudio: audioAssets.filter((a) => a.status === 'recorded').length,
  };
}
