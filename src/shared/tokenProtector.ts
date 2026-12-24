import type { ValidationIssue } from './types.js';

export interface ProtectedToken {
  placeholder: string;
  original: string;
  kind: 'curly' | 'bracket' | 'printf' | 'markup' | 'escape' | 'dollar';
}

export interface TokenProtectionResult {
  maskedText: string;
  tokens: ProtectedToken[];
}

export interface TokenRestoreResult {
  restoredText: string;
  missingTokens: string[];
  extraTokens: string[];
}

export interface TokenValidationResult {
  valid: boolean;
  sourceTokens: string[];
  targetTokens: string[];
  missing: string[];
  added: string[];
  duplicated: string[];
  issues: ValidationIssue[];
}

/**
 * Matches machine-readable tokens that must never be translated, altered, duplicated, or removed:
 * - Escapes: \n, \r, \t, \\, \uXXXX
 * - Rich-text / HTML / XML / UE Slate tags: <b>, </b>, <color=red>, <img id="x"/>, </>
 * - Curly-brace placeholders: {PlayerName}, {0}, {0:N2}, {count}
 * - Square-bracket game tokens: [KEY], [PLAYER], [KEY_E], [ITEM_NAME]
 * - Dollar-prefixed variables: $VARIABLE, $PLAYER_NAME, ${VAR}
 * - printf placeholders: %s, %d, %f, %02d, %.2f, %1$s, %%
 *
 * Intentionally excludes ordinary parenthetical prose like "(quietly)" or "(laughing)".
 */
const TOKEN_REGEX =
  /(\\u[0-9a-fA-F]{4}|\\[nrt\\])|(<\/?[a-zA-Z][a-zA-Z0-9_.:=-]*(?:\s+[^<>]*)?\/?>|<\/>)|(\$\{[a-zA-Z0-9_.]+\})|(\$[A-Z][A-Z0-9_]{1,})|(\{[a-zA-Z0-9_.:,\-\s]+\})|(\[[A-Z0-9_]{2,}(?::[A-Za-z0-9_]+)?\])|(%[0-9]+\$[+#0\- ]*[0-9]*(?:\.[0-9]+)?[sdifuxXeEgG]|%[+#0\- ]*[0-9]*(?:\.[0-9]+)?[sdifuxXeEgG]|%%)/g;

export function extractProtectedTokens(text: string): string[] {
  const matches: string[] = [];
  if (!text) return matches;
  TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_REGEX.exec(text)) !== null) {
    matches.push(match[0]);
  }
  return matches;
}

function classifyToken(token: string): ProtectedToken['kind'] {
  if (token.startsWith('\\')) return 'escape';
  if (token.startsWith('<')) return 'markup';
  if (token.startsWith('$')) return 'dollar';
  if (token.startsWith('{')) return 'curly';
  if (token.startsWith('[')) return 'bracket';
  return 'printf';
}

export function protectTokens(source: string): TokenProtectionResult {
  const tokens: ProtectedToken[] = [];
  let index = 0;

  TOKEN_REGEX.lastIndex = 0;
  const maskedText = source.replace(TOKEN_REGEX, (match) => {
    const placeholder = `⟦QG_${index}⟧`;
    tokens.push({
      placeholder,
      original: match,
      kind: classifyToken(match),
    });
    index += 1;
    return placeholder;
  });

  return { maskedText, tokens };
}

export function restoreTokens(translatedMasked: string, tokens: ProtectedToken[]): TokenRestoreResult {
  let restoredText = translatedMasked;
  const missingTokens: string[] = [];

  for (const token of tokens) {
    if (restoredText.includes(token.placeholder)) {
      restoredText = restoredText.split(token.placeholder).join(token.original);
    } else {
      missingTokens.push(token.original);
    }
  }

  const extraMatches = restoredText.match(/⟦QG_\d+⟧/g) ?? [];
  return {
    restoredText,
    missingTokens,
    extraTokens: extraMatches,
  };
}

function countOccurrences(list: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const item of list) {
    map.set(item, (map.get(item) ?? 0) + 1);
  }
  return map;
}

export function validateTokenPreservation(source: string, target: string): TokenValidationResult {
  const sourceTokens = extractProtectedTokens(source);
  const targetTokens = extractProtectedTokens(target);

  if (!target.trim()) {
    return {
      valid: false,
      sourceTokens,
      targetTokens,
      missing: sourceTokens,
      added: [],
      duplicated: [],
      issues: [],
    };
  }

  const sourceCounts = countOccurrences(sourceTokens);
  const targetCounts = countOccurrences(targetTokens);

  const missing: string[] = [];
  const added: string[] = [];
  const duplicated: string[] = [];

  for (const [token, count] of sourceCounts.entries()) {
    const targetCount = targetCounts.get(token) ?? 0;
    if (targetCount < count) {
      for (let i = 0; i < count - targetCount; i += 1) {
        missing.push(token);
      }
    } else if (targetCount > count) {
      for (let i = 0; i < targetCount - count; i += 1) {
        duplicated.push(token);
      }
    }
  }

  for (const [token, count] of targetCounts.entries()) {
    if (!sourceCounts.has(token)) {
      for (let i = 0; i < count; i += 1) {
        added.push(token);
      }
    }
  }

  const issues: ValidationIssue[] = [];

  if (missing.length > 0) {
    issues.push({
      code: 'missing_token',
      severity: 'error',
      messageKa: `დაკარგულია დაცული ცვლადი ან ტეგი: ${missing.join(', ')}`,
      messageEn: `Missing protected variable or tag: ${missing.join(', ')}`,
      detail: missing.join(', '),
    });
  }

  if (duplicated.length > 0) {
    issues.push({
      code: 'duplicate_token',
      severity: 'error',
      messageKa: `დუბლირებულია დაცული ცვლადი ან ტეგი: ${duplicated.join(', ')}`,
      messageEn: `Duplicated protected variable or tag: ${duplicated.join(', ')}`,
      detail: duplicated.join(', '),
    });
  }

  if (added.length > 0) {
    issues.push({
      code: 'added_token',
      severity: 'error',
      messageKa: `დამატებულია უცნობი ცვლადი ან ტეგი: ${added.join(', ')}`,
      messageEn: `Unexpected added variable or tag: ${added.join(', ')}`,
      detail: added.join(', '),
    });
  }

  const openTagCount = (str: string) => (str.match(/<[a-zA-Z][a-zA-Z0-9_]*(\s+[^<>]*)?(?<!\/)>/g) ?? []).length;
  const closeTagCount = (str: string) => (str.match(/<\/[a-zA-Z][a-zA-Z0-9_]*>|<\/>/g) ?? []).length;

  if (openTagCount(source) === closeTagCount(source) && openTagCount(target) !== closeTagCount(target)) {
    issues.push({
      code: 'broken_markup',
      severity: 'error',
      messageKa: 'ფორმატირების ტეგები არ არის დაბალანსებული (გახსნილი/დახურული).',
      messageEn: 'Rich-text markup tags are unbalanced.',
    });
  }

  // ICU plural / select / selectordinal validation: headers like `{count, plural,` must survive unchanged
  const icuHeaders = (str: string): string[] => {
    const out: string[] = [];
    const re = /\{([a-zA-Z0-9_]+)\s*,\s*(plural|select|selectordinal)\s*,/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(str)) !== null) {
      out.push(`{${m[1]}, ${m[2].toLowerCase()},`);
    }
    return out;
  };
  const srcIcu = icuHeaders(source);
  if (srcIcu.length > 0) {
    const dstIcu = icuHeaders(target);
    const missingIcu = srcIcu.filter((h) => !dstIcu.includes(h));
    if (missingIcu.length > 0) {
      issues.push({
        code: 'missing_token',
        severity: 'error',
        messageKa: `დაკარგულია ICU plural/select კონსტრუქცია: ${missingIcu.join(', ')}`,
        messageEn: `Missing ICU plural/select construct: ${missingIcu.join(', ')}`,
        detail: missingIcu.join(', '),
      });
    }
    const braceBalance = (str: string) => {
      let depth = 0;
      for (const ch of str) {
        if (ch === '{') depth += 1;
        else if (ch === '}') depth -= 1;
      }
      return depth;
    };
    if (braceBalance(source) === 0 && braceBalance(target) !== 0) {
      issues.push({
        code: 'broken_markup',
        severity: 'error',
        messageKa: 'ICU plural/select ფიგურული ფრჩხილები არ არის დაბალანსებული.',
        messageEn: 'ICU plural/select curly braces are unbalanced.',
      });
    }
  }

  // Check actual newline count parity (in addition to literal \n escape tokens checked above)
  const srcRealNewlines = (source.match(/\r?\n/g) ?? []).length;
  const dstRealNewlines = (target.match(/\r?\n/g) ?? []).length;
  if (srcRealNewlines !== dstRealNewlines) {
    issues.push({
      code: 'altered_token',
      severity: 'warning',
      messageKa: `ხაზის გადატანების რაოდენობა შეიცვალა (${srcRealNewlines} → ${dstRealNewlines}).`,
      messageEn: `Line break count changed (${srcRealNewlines} → ${dstRealNewlines}).`,
      detail: `${srcRealNewlines} -> ${dstRealNewlines}`,
    });
  }

  return {
    valid: !issues.some((i) => i.severity === 'error'),
    sourceTokens,
    targetTokens,
    missing,
    added,
    duplicated,
    issues,
  };
}
