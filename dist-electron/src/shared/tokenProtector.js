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
const TOKEN_REGEX = /(\\u[0-9a-fA-F]{4}|\\[nrt\\])|(<\/?[a-zA-Z][a-zA-Z0-9_.:=-]*(?:\s+[^<>]*)?\/?>|<\/>)|(\$\{[a-zA-Z0-9_.]+\})|(\$[A-Z][A-Z0-9_]{1,})|(\{[a-zA-Z0-9_.:,\-\s]+\})|(\[[A-Z0-9_]{2,}(?::[A-Za-z0-9_]+)?\])|(%[0-9]+\$[+#0\- ]*[0-9]*(?:\.[0-9]+)?[sdifuxXeEgG]|%[+#0\- ]*[0-9]*(?:\.[0-9]+)?[sdifuxXeEgG]|%%)/g;
export function extractProtectedTokens(text) {
    const matches = [];
    if (!text)
        return matches;
    TOKEN_REGEX.lastIndex = 0;
    let match;
    while ((match = TOKEN_REGEX.exec(text)) !== null) {
        matches.push(match[0]);
    }
    return matches;
}
function classifyToken(token) {
    if (token.startsWith('\\'))
        return 'escape';
    if (token.startsWith('<'))
        return 'markup';
    if (token.startsWith('$'))
        return 'dollar';
    if (token.startsWith('{'))
        return 'curly';
    if (token.startsWith('['))
        return 'bracket';
    return 'printf';
}
export function protectTokens(source) {
    const tokens = [];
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
export function restoreTokens(translatedMasked, tokens) {
    let restoredText = translatedMasked;
    const missingTokens = [];
    for (const token of tokens) {
        if (restoredText.includes(token.placeholder)) {
            restoredText = restoredText.split(token.placeholder).join(token.original);
        }
        else {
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
function countOccurrences(list) {
    const map = new Map();
    for (const item of list) {
        map.set(item, (map.get(item) ?? 0) + 1);
    }
    return map;
}
export function validateTokenPreservation(source, target) {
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
    const missing = [];
    const added = [];
    const duplicated = [];
    for (const [token, count] of sourceCounts.entries()) {
        const targetCount = targetCounts.get(token) ?? 0;
        if (targetCount < count) {
            for (let i = 0; i < count - targetCount; i += 1) {
                missing.push(token);
            }
        }
        else if (targetCount > count) {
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
    const issues = [];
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
    const openTagCount = (str) => (str.match(/<[a-zA-Z][a-zA-Z0-9_]*(\s+[^<>]*)?(?<!\/)>/g) ?? []).length;
    const closeTagCount = (str) => (str.match(/<\/[a-zA-Z][a-zA-Z0-9_]*>|<\/>/g) ?? []).length;
    if (openTagCount(source) === closeTagCount(source) && openTagCount(target) !== closeTagCount(target)) {
        issues.push({
            code: 'broken_markup',
            severity: 'error',
            messageKa: 'ფორმატირების ტეგები არ არის დაბალანსებული (გახსნილი/დახურული).',
            messageEn: 'Rich-text markup tags are unbalanced.',
        });
    }
    return {
        valid: issues.length === 0,
        sourceTokens,
        targetTokens,
        missing,
        added,
        duplicated,
        issues,
    };
}
