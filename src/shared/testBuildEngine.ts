import type { TestBuildConfig, TranslationEntry } from './types.js';
import { parseLocres, writeLocresOptimizedV3 } from './parsers/locresParser.js';

export interface TestBuildPlan {
  totalEntries: number;
  includedCount: number;
  excludedCount: number;
  untranslatedPreservedCount: number;
  errorSkippedCount: number;
  textCoveragePct: number;
  compiledEntries: TranslationEntry[];
  warnings: string[];
}

/**
 * Prepares entries for a Test Build at ANY workflow stage without failing on untranslated lines
 * and without blanking out untranslated or error-flagged strings (preserves sourceText cleanly).
 */
export function prepareTestBuildEntries(
  entries: TranslationEntry[],
  config: Pick<TestBuildConfig, 'includeAiDrafts' | 'includeNeedsReview'>,
): TestBuildPlan {
  const allowedStatuses = new Set<string>(['translated', 'verified']);
  if (config.includeAiDrafts) allowedStatuses.add('ai_draft');
  if (config.includeNeedsReview) allowedStatuses.add('needs_review');

  let includedCount = 0;
  let excludedCount = 0;
  let untranslatedPreservedCount = 0;
  let errorSkippedCount = 0;
  const warnings: string[] = [];

  const compiledEntries = entries.map((entry) => {
    const hasBlockingError =
      entry.status === 'error' || entry.validationWarnings.some((w) => w.severity === 'error');
    const hasText = entry.translatedText.trim().length > 0;

    if (hasBlockingError) {
      errorSkippedCount += 1;
      excludedCount += 1;
      return {
        ...entry,
        translatedText: entry.sourceText,
      };
    }

    if (!hasText || entry.status === 'untranslated' || entry.status === 'skipped' || entry.status === 'unchanged') {
      untranslatedPreservedCount += 1;
      excludedCount += 1;
      return {
        ...entry,
        translatedText: entry.sourceText,
      };
    }

    if (!allowedStatuses.has(entry.status)) {
      excludedCount += 1;
      return {
        ...entry,
        translatedText: entry.sourceText,
      };
    }

    includedCount += 1;
    return entry;
  });

  if (includedCount === 0) {
    warnings.push('No translated strings matched the selected Test Build filter; output preserves original text.');
  }
  if (errorSkippedCount > 0) {
    warnings.push(
      `Skipped ${errorSkippedCount} string(s) with validation errors and preserved their original source text safely.`,
    );
  }
  if (untranslatedPreservedCount > 0) {
    warnings.push(
      `Preserved original source text for ${untranslatedPreservedCount} untranslated string(s).`,
    );
  }

  const totalEntries = entries.length;
  const textCoveragePct = totalEntries > 0 ? Math.round((includedCount / totalEntries) * 100) : 0;

  return {
    totalEntries,
    includedCount,
    excludedCount,
    untranslatedPreservedCount,
    errorSkippedCount,
    textCoveragePct,
    compiledEntries,
    warnings,
  };
}

/**
 * Validates generated binary or text patch buffer to guarantee integrity before finishing a build.
 */
export function validateCompiledBuildOutput(
  format: 'locres' | 'po' | 'csv' | 'json' | 'pak',
  bytes: Uint8Array,
  expectedCount: number,
): { valid: boolean; warnings: string[]; parsedCount?: number; replacementCharCount?: number } {
  const warnings: string[] = [];
  if (!bytes || bytes.byteLength === 0) {
    return { valid: false, warnings: ['Compiled output file is empty (0 bytes).'] };
  }

  if (format === 'locres') {
    try {
      const reparsed = parseLocres(bytes);
      if (expectedCount > 0 && reparsed.entries.length === 0) {
        return {
          valid: false,
          warnings: ['Generated .locres binary parsed 0 entries despite non-empty input.'],
          parsedCount: 0,
        };
      }
      if (reparsed.entries.length !== expectedCount) {
        warnings.push(
          `.locres entry count (${reparsed.entries.length}) differs from source entries (${expectedCount}).`,
        );
      }
      const corruptedEntries = reparsed.entries.filter((e) => e.value.includes('\uFFFD'));
      if (corruptedEntries.length > 0) {
        warnings.push(
          `Detected U+FFFD replacement character (◆?) inside ${corruptedEntries.length} compiled .locres string(s) (e.g. ${corruptedEntries[0].namespace}::${corruptedEntries[0].key}). Check ANSI/UTF-8 source decoding.`,
        );
      }
      return {
        valid: true,
        warnings,
        parsedCount: reparsed.entries.length,
        replacementCharCount: corruptedEntries.length,
      };
    } catch (err) {
      return {
        valid: false,
        warnings: [
          `Generated .locres failed round-trip integrity validation: ${err instanceof Error ? err.message : String(err)}`,
        ],
      };
    }
  }

  if (format === 'json') {
    try {
      const decoded = new TextDecoder().decode(bytes);
      const parsed = JSON.parse(decoded) as unknown;
      if (!Array.isArray(parsed)) {
        return { valid: false, warnings: ['Generated JSON patch is not a valid entry array.'] };
      }
      return { valid: true, warnings, parsedCount: parsed.length };
    } catch (err) {
      return {
        valid: false,
        warnings: [`Generated JSON failed validation: ${err instanceof Error ? err.message : String(err)}`],
      };
    }
  }

  return { valid: true, warnings, parsedCount: expectedCount };
}

/**
 * Generates an in-memory patch payload for browser export / testing.
 */
export function compilePatchPayloadBytes(
  entries: TranslationEntry[],
  format: 'locres' | 'po' | 'csv' | 'json',
  targetLang = 'ka',
): { fileName: string; bytes: Uint8Array } {
  if (format === 'locres') {
    const bin = writeLocresOptimizedV3(
      entries.map((e) => ({
        namespace: e.namespace ?? '',
        key: e.sourceKey,
        sourceStringHash: e.sourceHash ?? 0,
        sourceText: e.sourceText,
        value: e.translatedText.trim() || e.sourceText,
      })),
    );
    return { fileName: 'Game.locres', bytes: bin };
  }

  if (format === 'po') {
    const lines = [
      'msgid ""',
      'msgstr ""',
      `"Language: ${targetLang}\\n"`,
      '"Content-Type: text/plain; charset=UTF-8\\n"',
      '',
    ];
    const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
    for (const e of entries) {
      lines.push(`msgctxt "${esc(`${e.namespace}::${e.sourceKey}`)}"`);
      lines.push(`msgid "${esc(e.sourceText)}"`);
      lines.push(`msgstr "${esc(e.translatedText.trim() || e.sourceText)}"`);
      lines.push('');
    }
    return {
      fileName: `Game_${targetLang}.po`,
      bytes: new TextEncoder().encode(lines.join('\n')),
    };
  }

  if (format === 'csv') {
    const escCsv = (s: string) => `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
    const rows = ['namespace,sourceKey,sourceText,translatedText'];
    for (const e of entries) {
      rows.push(
        [e.namespace, e.sourceKey, e.sourceText, e.translatedText.trim() || e.sourceText]
          .map(escCsv)
          .join(','),
      );
    }
    return {
      fileName: `Game_${targetLang}.csv`,
      bytes: new TextEncoder().encode(`\uFEFF${rows.join('\n')}`),
    };
  }

  return {
    fileName: `Game_${targetLang}.json`,
    bytes: new TextEncoder().encode(JSON.stringify(entries, null, 2)),
  };
}
