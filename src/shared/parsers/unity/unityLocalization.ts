import type { UnityLocalizationTable, UnityStringTableEntry } from './unityTypes.js';

const TECHNICAL_IDENTIFIER_RE =
  /^(?:[A-Z0-9_]{3,}|(?:Assets|Packages|Prefabs|Resources|Scenes)\/\S+|https?:\/\/\S+|#[0-9a-fA-F]{3,8}|[0-9a-fA-F]{32}|[0-9a-fA-F-]{36}|[a-z]+\.[a-zA-Z0-9_.]+)$/;

const UNITY_PLACEHOLDER_RE =
  /(\{[0-9]+(?::[^}]+)?\}|\{[a-zA-Z_][a-zA-Z0-9_.]*(?::[^}]+)?\}|%(?:\d+\$)?[sdifuxXeEgGc%]|<\/?(?:b|i|u|s|sup|sub|color|size|alpha|align|cspace|font|indent|line-height|line-indent|link|lowercase|uppercase|smallcaps|margin|mark|mspace|nobr|noparse|page|pos|rotate|space|sprite|style|voffset|width|quad|material)(?:=[^>]*|\s+[^>]*)?>|\\n|\\r|\\t)/gi;

export interface UnityPlaceholderValidationResult {
  valid: boolean;
  missingTokens: string[];
  addedTokens: string[];
  warnings: string[];
}

/**
 * Extracts Unity Smart String placeholders, format specifiers, TMP rich-text tags,
 * and escape sequences so translation preserves runtime behavior strictly.
 */
export function extractUnityTokens(text: string): string[] {
  const matches = text.match(UNITY_PLACEHOLDER_RE);
  return matches ? matches : [];
}

/**
 * Validates that every required placeholder, Smart String variable, and TMP markup tag
 * present in `sourceText` remains intact in `translatedText`.
 */
export function validateUnityTranslationTokens(
  sourceText: string,
  translatedText: string,
): UnityPlaceholderValidationResult {
  const srcTokens = extractUnityTokens(sourceText);
  const dstTokens = extractUnityTokens(translatedText);
  const countMap = (tokens: string[]) => {
    const m = new Map<string, number>();
    for (const t of tokens) {
      const k = t;
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  };
  const srcCounts = countMap(srcTokens);
  const dstCounts = countMap(dstTokens);
  const missingTokens: string[] = [];
  const addedTokens: string[] = [];
  const warnings: string[] = [];

  for (const [tok, count] of srcCounts) {
    const actual = dstCounts.get(tok) ?? 0;
    if (actual < count) {
      for (let i = 0; i < count - actual; i += 1) missingTokens.push(tok);
    }
  }
  for (const [tok, count] of dstCounts) {
    const expected = srcCounts.get(tok) ?? 0;
    if (count > expected) {
      for (let i = 0; i < count - expected; i += 1) addedTokens.push(tok);
    }
  }

  if (missingTokens.length > 0) {
    warnings.push(`Missing required Unity placeholder/markup token(s): ${missingTokens.join(', ')}`);
  }
  if (addedTokens.length > 0) {
    warnings.push(`Unexpected added Unity placeholder/markup token(s): ${addedTokens.join(', ')}`);
  }

  return {
    valid: missingTokens.length === 0,
    missingTokens,
    addedTokens,
    warnings,
  };
}

export interface UnityTextQualityResult {
  usable: boolean;
  reason?: string;
}

const UNICODE_LETTER_RE = /\p{L}/gu;

/**
 * Checks whether a decoded Unity string is genuinely readable natural text rather than
 * binary fragments, U+FFFD replacement garbage, excessive question marks (lossy decoding),
 * control-character noise, or base64/hex blobs. Preserves genuine long multi-paragraph
 * dialogue and Georgian (Mkhedruli/Mtavruli) text.
 */
export function inspectUnityTextQuality(text: string): UnityTextQualityResult {
  const trimmed = text.trim();
  if (!trimmed) return { usable: false, reason: 'Empty string.' };

  if (trimmed.includes('\uFFFD')) {
    return { usable: false, reason: 'Contains U+FFFD replacement characters (corrupt/binary text decoding).' };
  }

  let controlCount = 0;
  let questionMarkCount = 0;
  let nonAsciiCount = 0;
  let symbolNoiseCount = 0;
  const sampleLen = Math.min(trimmed.length, 8192);
  for (let i = 0; i < sampleLen; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code === 0) {
      return { usable: false, reason: 'Contains embedded NUL byte (binary data).' };
    }
    if (code < 0x09 || (code > 0x0d && code < 0x20) || code === 0x7f) {
      controlCount += 1;
    } else if (code === 0x3f) {
      questionMarkCount += 1;
    }
    if (code > 0x7f) {
      nonAsciiCount += 1;
    } else if (
      (code >= 0x21 && code <= 0x2f) ||
      (code >= 0x3a && code <= 0x40) ||
      (code >= 0x5b && code <= 0x60) ||
      (code >= 0x7b && code <= 0x7e)
    ) {
      symbolNoiseCount += 1;
    }
  }

  if (controlCount / sampleLen >= 0.01) {
    return { usable: false, reason: 'Excessive control characters (likely binary payload).' };
  }
  if (sampleLen >= 6 && questionMarkCount / sampleLen >= 0.3) {
    return { usable: false, reason: 'Dominated by "?" characters (lossy/corrupt decoding).' };
  }

  // Must contain at least one real letter when length >= 4
  const letters = trimmed.slice(0, sampleLen).match(UNICODE_LETTER_RE);
  const letterCount = letters ? letters.length : 0;
  if (sampleLen >= 4 && letterCount === 0) {
    return { usable: false, reason: 'Contains no alphabetic letters.' };
  }

  // Reject single-token long base64 / encoded binary blobs (no whitespace)
  const hasWhitespace = /\s/.test(trimmed);
  if (!hasWhitespace && trimmed.length >= 64) {
    return { usable: false, reason: 'Long unbroken token without whitespace (likely encoded blob, hash, or serialized data).' };
  }

  // Reject symbol-heavy non-prose payloads (e.g., corrupted text or raw shader/code dumps)
  if (sampleLen >= 40 && !hasWhitespace && letterCount / sampleLen < 0.3) {
    return { usable: false, reason: 'Low letter ratio without whitespace (likely technical/binary blob).' };
  }
  if (sampleLen >= 80 && nonAsciiCount === 0 && symbolNoiseCount / sampleLen > 0.45 && letterCount / sampleLen < 0.4) {
    return { usable: false, reason: 'Excessive punctuation/symbol density (likely raw code or serialized data).' };
  }

  // Reject suspicious high-replacement C1 control range chars (0x80..0x9F) from Latin-1 misreads
  let c1Count = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code >= 0x80 && code <= 0x9f) c1Count += 1;
  }
  if (c1Count >= 2 || (sampleLen >= 8 && c1Count / sampleLen >= 0.05)) {
    return { usable: false, reason: 'Contains C1 control characters (likely misdecoded binary data).' };
  }

  return { usable: true };
}

export function isLikelyPlayerFacingUnityText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.length === 1 && !/[a-zA-Z0-9\u10A0-\u10FF]/.test(trimmed)) return false;
  if (/^\d+(?:[.,:/-]\d+)*$/.test(trimmed)) return false;
  if (TECHNICAL_IDENTIFIER_RE.test(trimmed)) return false;
  if (/^[a-z0-9_]+\/[a-z0-9_./-]+$/i.test(trimmed)) return false;
  if (!inspectUnityTextQuality(trimmed).usable) return false;
  return true;
}

/**
 * Resolves the appropriate Georgian locale folder/code matching the game's existing locale style
 * (e.g., "en" -> "ka", "en-US" -> "ka-GE", "en_US" -> "ka_GE").
 */
export function resolveUnityTargetLocale(existingLocales: string[], requestedTarget = 'ka'): string {
  const baseTarget = requestedTarget.toLowerCase().split(/[-_]/)[0] || 'ka';
  if (existingLocales.some((l) => l.toLowerCase() === requestedTarget.toLowerCase())) {
    return existingLocales.find((l) => l.toLowerCase() === requestedTarget.toLowerCase())!;
  }
  const hasHyphenRegion = existingLocales.some((l) => /^[a-z]{2}-[A-Z]{2}$/.test(l));
  const hasUnderscoreRegion = existingLocales.some((l) => /^[a-z]{2}_[A-Z]{2}$/.test(l));
  if (baseTarget === 'ka') {
    if (hasHyphenRegion) return 'ka-GE';
    if (hasUnderscoreRegion) return 'ka_GE';
    return 'ka';
  }
  return requestedTarget;
}

/* ---------- Unity Localization SharedTableData + StringTable (JSON & YAML) ---------- */

export interface UnitySharedTableData {
  tableCollectionName: string;
  collectionGuid?: string;
  entriesById: Record<string, { key: string; comment?: string }>;
}

/**
 * Parses a Unity SharedTableData object represented as JSON or Unity YAML `.asset`.
 */
export function parseUnitySharedTableData(
  content: string,
  fallbackName = 'SharedTable',
): UnitySharedTableData {
  const trimmed = content.trim();
  if (trimmed.startsWith('{')) {
    const raw = JSON.parse(trimmed) as {
      m_TableCollectionName?: string;
      m_TableCollectionNameGuidString?: string;
      m_Entries?: Array<{ m_Id?: string | number; m_Key?: string; m_Comment?: string }>;
    };
    const entriesById: UnitySharedTableData['entriesById'] = {};
    for (const e of raw.m_Entries ?? []) {
      if (e.m_Id === undefined || !e.m_Key) continue;
      entriesById[String(e.m_Id)] = {
        key: String(e.m_Key),
        comment: e.m_Comment ? String(e.m_Comment) : undefined,
      };
    }
    return {
      tableCollectionName: raw.m_TableCollectionName || fallbackName,
      collectionGuid: raw.m_TableCollectionNameGuidString,
      entriesById,
    };
  }

  // Unity YAML format (%YAML 1.1)
  const nameMatch = content.match(/m_TableCollectionName:\s*(.+)/);
  const guidMatch = content.match(/m_TableCollectionNameGuidString:\s*([0-9a-fA-F-]+)/);
  const entriesById: UnitySharedTableData['entriesById'] = {};
  const blocks = content.split(/^\s*-\s+m_Id:\s*/m).slice(1);
  for (const blk of blocks) {
    const idMatch = blk.match(/^(-?\d+)/);
    const keyMatch = blk.match(/m_Key:\s*(.+)/);
    const commentMatch = blk.match(/m_Comment:\s*(.+)/);
    if (idMatch && keyMatch) {
      entriesById[idMatch[1]] = {
        key: unquoteYamlScalar(keyMatch[1]),
        comment: commentMatch ? unquoteYamlScalar(commentMatch[1]) : undefined,
      };
    }
  }
  return {
    tableCollectionName: nameMatch ? unquoteYamlScalar(nameMatch[1]) : fallbackName,
    collectionGuid: guidMatch ? guidMatch[1].trim() : undefined,
    entriesById,
  };
}

/**
 * Parses a Unity Localization StringTable (JSON or Unity YAML `.asset`), linking entries
 * back to `SharedTableData` IDs while preserving Smart String metadata.
 */
export function parseUnityStringTable(
  content: string,
  tablePath: string,
  shared?: UnitySharedTableData,
): UnityLocalizationTable {
  const warnings: string[] = [];
  const trimmed = content.trim();
  const entries: UnityStringTableEntry[] = [];
  let locale = 'en';
  let collectionName = shared?.tableCollectionName || tablePath;
  let collectionGuid = shared?.collectionGuid;

  if (trimmed.startsWith('{')) {
    const raw = JSON.parse(trimmed) as {
      m_LocaleId?: { m_Code?: string } | string;
      m_TableCollectionName?: string;
      m_TableCollectionNameGuidString?: string;
      m_TableData?: Array<{
        m_Id?: string | number;
        m_Localized?: string;
        m_Metadata?: { m_Items?: Array<{ rid?: number; m_IsSmart?: boolean; isSmart?: boolean }> };
      }>;
      references?: { RefIds?: Array<{ rid?: number; type?: { class?: string } }> };
    };
    if (typeof raw.m_LocaleId === 'string') locale = raw.m_LocaleId;
    else if (raw.m_LocaleId?.m_Code) locale = raw.m_LocaleId.m_Code;
    if (raw.m_TableCollectionName) collectionName = raw.m_TableCollectionName;
    if (raw.m_TableCollectionNameGuidString) collectionGuid = raw.m_TableCollectionNameGuidString;

    const smartRidSet = new Set<number>();
    for (const ref of raw.references?.RefIds ?? []) {
      if (ref.rid !== undefined && ref.type?.class && /smartformat|smartstring/i.test(ref.type.class)) {
        smartRidSet.add(ref.rid);
      }
    }

    for (const row of raw.m_TableData ?? []) {
      if (row.m_Id === undefined) continue;
      const sharedId = String(row.m_Id);
      const sharedMeta = shared?.entriesById[sharedId];
      const key = sharedMeta?.key ?? `ID_${sharedId}`;
      const isSmart = Boolean(
        row.m_Metadata?.m_Items?.some(
          (it) => it.m_IsSmart || it.isSmart || (it.rid !== undefined && smartRidSet.has(it.rid)),
        ),
      );
      if (!sharedMeta && shared) {
        warnings.push(`StringTable entry m_Id=${sharedId} has no matching SharedTableData key.`);
      }
      entries.push({
        sharedId,
        key,
        value: String(row.m_Localized ?? ''),
        isSmart,
        comment: sharedMeta?.comment,
        locale,
        tableCollectionName: collectionName,
        collectionGuid,
      });
    }
  } else {
    // Unity YAML StringTable
    const localeMatch = content.match(/m_Code:\s*([a-zA-Z0-9_-]+)/);
    if (localeMatch) locale = localeMatch[1].trim();
    const guidMatch = content.match(/m_TableCollectionNameGuidString:\s*([0-9a-fA-F-]+)/);
    if (guidMatch) collectionGuid = guidMatch[1].trim();
    const blocks = content.split(/^\s*-\s+m_Id:\s*/m).slice(1);
    for (const blk of blocks) {
      const idMatch = blk.match(/^(-?\d+)/);
      const locMatch = blk.match(/m_Localized:\s*(.+)/);
      if (!idMatch || !locMatch) continue;
      const sharedId = idMatch[1];
      const sharedMeta = shared?.entriesById[sharedId];
      const isSmart = /m_IsSmart:\s*1|SmartFormatTag/i.test(blk);
      entries.push({
        sharedId,
        key: sharedMeta?.key ?? `ID_${sharedId}`,
        value: unquoteYamlScalar(locMatch[1]),
        isSmart,
        comment: sharedMeta?.comment,
        locale,
        tableCollectionName: collectionName,
        collectionGuid,
      });
    }
  }

  return {
    collectionName,
    collectionGuid,
    locale,
    tablePath,
    entries,
    warnings,
  };
}

/**
 * Surgically updates translated values inside a JSON Unity StringTable while preserving
 * all SharedTableData IDs, Smart String metadata, GUIDs, and table relationships.
 */
export function updateUnityStringTableJson(
  originalJson: string,
  translationsBySharedId: Record<string, string>,
  targetLocale?: string,
): { updatedJson: string; updatedCount: number } {
  const parsed = JSON.parse(originalJson) as {
    m_LocaleId?: { m_Code?: string } | string;
    m_TableData?: Array<{ m_Id?: string | number; m_Localized?: string }>;
  };
  let updatedCount = 0;

  if (targetLocale) {
    if (typeof parsed.m_LocaleId === 'string') {
      parsed.m_LocaleId = targetLocale;
    } else {
      parsed.m_LocaleId = { ...(parsed.m_LocaleId ?? {}), m_Code: targetLocale };
    }
  }

  for (const row of parsed.m_TableData ?? []) {
    if (row.m_Id === undefined) continue;
    const idStr = String(row.m_Id);
    if (idStr in translationsBySharedId) {
      row.m_Localized = translationsBySharedId[idStr];
      updatedCount += 1;
    }
  }

  return {
    updatedJson: JSON.stringify(parsed, null, 2),
    updatedCount,
  };
}

/* ---------- XLIFF 1.2 / 2.0 Parser & Writer ---------- */

export interface XliffUnit {
  id: string;
  resname?: string;
  source: string;
  target: string;
  note?: string;
}

function unescapeXml(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function parseUnityXliff(xmlContent: string): {
  sourceLang?: string;
  targetLang?: string;
  units: XliffUnit[];
} {
  const fileTag = xmlContent.match(/<file\b[^>]*>/i)?.[0] ?? '';
  const sourceLang = fileTag.match(/source-language="([^"]+)"/i)?.[1];
  const targetLang = fileTag.match(/target-language="([^"]+)"/i)?.[1];

  const units: XliffUnit[] = [];
  const unitRe = /<(trans-unit|unit)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = unitRe.exec(xmlContent)) !== null) {
    const attrs = m[2];
    const body = m[3];
    const id = attrs.match(/\bid="([^"]+)"/i)?.[1];
    if (!id) continue;
    const resname = attrs.match(/\bresname="([^"]+)"/i)?.[1];
    const srcMatch = body.match(/<source\b[^>]*>([\s\S]*?)<\/source>/i);
    const dstMatch = body.match(/<target\b[^>]*>([\s\S]*?)<\/target>/i);
    const noteMatch = body.match(/<note\b[^>]*>([\s\S]*?)<\/note>/i);
    if (!srcMatch) continue;
    units.push({
      id,
      resname,
      source: unescapeXml(srcMatch[1]),
      target: dstMatch ? unescapeXml(dstMatch[1]) : '',
      note: noteMatch ? unescapeXml(noteMatch[1]) : undefined,
    });
  }

  return { sourceLang, targetLang, units };
}

export function updateUnityXliff(
  xmlContent: string,
  translationsById: Record<string, string>,
  targetLang?: string,
): { updatedXml: string; updatedCount: number } {
  let updatedCount = 0;
  let out = xmlContent;
  if (targetLang) {
    if (/target-language="[^"]*"/i.test(out)) {
      out = out.replace(/target-language="[^"]*"/i, `target-language="${escapeXml(targetLang)}"`);
    } else {
      out = out.replace(/<file\b/i, `<file target-language="${escapeXml(targetLang)}"`);
    }
  }

  out = out.replace(/<(trans-unit|unit)\b([^>]*)>([\s\S]*?)<\/\1>/gi, (full, tag, attrs, body) => {
    const id = String(attrs).match(/\bid="([^"]+)"/i)?.[1];
    if (!id || !(id in translationsById)) return full;
    const escaped = escapeXml(translationsById[id]);
    updatedCount += 1;
    if (/<target\b[^>]*>[\s\S]*?<\/target>/i.test(body)) {
      const nextBody = body.replace(
        /<target\b([^>]*)>[\s\S]*?<\/target>/i,
        `<target$1>${escaped}</target>`,
      );
      return `<${tag}${attrs}>${nextBody}</${tag}>`;
    }
    const nextBody = body.replace(
      /(<source\b[^>]*>[\s\S]*?<\/source>)/i,
      `$1\n        <target>${escaped}</target>`,
    );
    return `<${tag}${attrs}>${nextBody}</${tag}>`;
  });

  return { updatedXml: out, updatedCount };
}

/* ---------- TSV, .strings, UXML, and Unity YAML Scene/Prefab Text ---------- */

export function parseTsvLocalization(content: string): Array<{ key: string; sourceText: string; translatedText: string }> {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const header = lines[0].split('\t').map((h) => h.trim().toLowerCase());
  const keyIdx = header.findIndex((h) => h === 'key' || h === 'id' || h === 'name');
  const srcIdx = header.findIndex((h) => h === 'source' || h === 'en' || h === 'text' || h === 'english');
  const dstIdx = header.findIndex((h) => h === 'target' || h === 'ka' || h === 'translation' || h === 'georgian');
  const effKey = keyIdx >= 0 ? keyIdx : 0;
  const effSrc = srcIdx >= 0 ? srcIdx : 1;

  const out: Array<{ key: string; sourceText: string; translatedText: string }> = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split('\t');
    const key = (cols[effKey] ?? '').trim();
    const src = (cols[effSrc] ?? '').trim();
    if (!key || !src) continue;
    out.push({
      key,
      sourceText: src,
      translatedText: dstIdx >= 0 ? (cols[dstIdx] ?? '').trim() : '',
    });
  }
  return out;
}

export function parseDotStringsFile(content: string): Array<{ key: string; value: string; comment?: string }> {
  const out: Array<{ key: string; value: string; comment?: string }> = [];
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  let pendingComment: string | undefined;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cMatch = trimmed.match(/^\/\*\s*(.*?)\s*\*\/$/);
    if (cMatch) {
      pendingComment = cMatch[1];
      continue;
    }
    const kv = trimmed.match(/^"((?:\\.|[^"\\])*)"\s*=\s*"((?:\\.|[^"\\])*)"\s*;$/);
    if (kv) {
      out.push({
        key: unescapeQuotedString(kv[1]),
        value: unescapeQuotedString(kv[2]),
        comment: pendingComment,
      });
      pendingComment = undefined;
    }
  }
  return out;
}

export function updateDotStringsFile(
  content: string,
  translationsByKey: Record<string, string>,
): { updatedContent: string; updatedCount: number } {
  let updatedCount = 0;
  const updatedContent = content.replace(
    /^(\s*)"((?:\\.|[^"\\])*)"(\s*=\s*)"((?:\\.|[^"\\])*)"(\s*;)$/gm,
    (full, indent, rawKey, eq, _rawVal, semi) => {
      const key = unescapeQuotedString(rawKey);
      if (!(key in translationsByKey)) return full;
      updatedCount += 1;
      return `${indent}"${rawKey}"${eq}"${escapeQuotedString(translationsByKey[key])}"${semi}`;
    },
  );
  return { updatedContent, updatedCount };
}

export function parseUnityUxmlTexts(content: string): Array<{ key: string; attr: string; value: string }> {
  const out: Array<{ key: string; attr: string; value: string }> = [];
  const tagRe = /<([a-zA-Z0-9_:.-]+)\b([^>]*?)\/?\s*>/g;
  let tagMatch: RegExpExecArray | null;
  let idx = 0;
  while ((tagMatch = tagRe.exec(content)) !== null) {
    idx += 1;
    const tag = tagMatch[1];
    const attrs = tagMatch[2];
    const elemName = attrs.match(/\bname="([^"]+)"/)?.[1] ?? `${tag}_${idx}`;
    for (const attrName of ['text', 'label', 'tooltip', 'title', 'placeholder-text']) {
      const attrMatch = attrs.match(new RegExp(`\\b${attrName}="([^"]*)"`));
      if (attrMatch && isLikelyPlayerFacingUnityText(unescapeXml(attrMatch[1]))) {
        out.push({
          key: `${elemName}.${attrName}`,
          attr: attrName,
          value: unescapeXml(attrMatch[1]),
        });
      }
    }
  }
  return out;
}

export function updateUnityUxmlTexts(
  content: string,
  translationsByKey: Record<string, string>,
): { updatedContent: string; updatedCount: number } {
  let updatedCount = 0;
  let idx = 0;
  const updatedContent = content.replace(/<([a-zA-Z0-9_:.-]+)\b([^>]*?)(\/?\s*)>/g, (full, tag, attrs, close) => {
    idx += 1;
    const elemName = String(attrs).match(/\bname="([^"]+)"/)?.[1] ?? `${tag}_${idx}`;
    let nextAttrs = String(attrs);
    let touched = false;
    for (const attrName of ['text', 'label', 'tooltip', 'title', 'placeholder-text']) {
      const key = `${elemName}.${attrName}`;
      if (!(key in translationsByKey)) continue;
      const re = new RegExp(`(\\b${attrName}=")([^"]*)(")`);
      if (re.test(nextAttrs)) {
        nextAttrs = nextAttrs.replace(re, `$1${escapeXml(translationsByKey[key])}$3`);
        updatedCount += 1;
        touched = true;
      }
    }
    return touched ? `<${tag}${nextAttrs}${close}>` : full;
  });
  return { updatedContent, updatedCount };
}

/**
 * Extracts TMP (`m_text`), Legacy UI (`m_Text`), and localization (`m_Localized`) fields
 * from Unity YAML scene/prefab/ScriptableObject files.
 */
export function parseUnityYamlTextFields(
  content: string,
): Array<{ key: string; field: string; value: string; kind: 'unity_tmp' | 'unity_ui_text' | 'unity_string_table' }> {
  const out: Array<{ key: string; field: string; value: string; kind: 'unity_tmp' | 'unity_ui_text' | 'unity_string_table' }> = [];
  const docRe = /^--- !u!(\d+) &(-?\d+)/gm;
  const docs: Array<{ classId: string; fileId: string; start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = docRe.exec(content)) !== null) {
    if (docs.length > 0) docs[docs.length - 1].end = m.index;
    docs.push({ classId: m[1], fileId: m[2], start: m.index, end: content.length });
  }

  for (const doc of docs) {
    const slice = content.slice(doc.start, doc.end);
    for (const fieldSpec of [
      { name: 'm_text', kind: 'unity_tmp' as const },
      { name: 'm_Text', kind: 'unity_ui_text' as const },
      { name: 'm_Localized', kind: 'unity_string_table' as const },
    ]) {
      const re = new RegExp(`^\\s*${fieldSpec.name}:\\s*(.+)$`, 'gm');
      let fm: RegExpExecArray | null;
      let occ = 0;
      while ((fm = re.exec(slice)) !== null) {
        const val = unquoteYamlScalar(fm[1]);
        if (!isLikelyPlayerFacingUnityText(val)) continue;
        occ += 1;
        out.push({
          key: `fileId:${doc.fileId}:${fieldSpec.name}:${occ}`,
          field: fieldSpec.name,
          value: val,
          kind: fieldSpec.kind,
        });
      }
    }
  }
  return out;
}

export function updateUnityYamlTextFields(
  content: string,
  translationsByKey: Record<string, string>,
): { updatedContent: string; updatedCount: number } {
  let updatedCount = 0;
  const docRe = /^--- !u!(\d+) &(-?\d+)/gm;
  const matches: Array<{ fileId: string; start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = docRe.exec(content)) !== null) {
    if (matches.length > 0) matches[matches.length - 1].end = m.index;
    matches.push({ fileId: m[2], start: m.index, end: content.length });
  }
  if (matches.length === 0) return { updatedContent: content, updatedCount: 0 };

  let out = content.slice(0, matches[0].start);
  for (const doc of matches) {
    let slice = content.slice(doc.start, doc.end);
    for (const fieldName of ['m_text', 'm_Text', 'm_Localized']) {
      let occ = 0;
      const re = new RegExp(`^(\\s*${fieldName}:\\s*)(.+)$`, 'gm');
      slice = slice.replace(re, (full, prefix, rawVal) => {
        const val = unquoteYamlScalar(rawVal);
        if (!isLikelyPlayerFacingUnityText(val)) return full;
        occ += 1;
        const key = `fileId:${doc.fileId}:${fieldName}:${occ}`;
        if (!(key in translationsByKey)) return full;
        updatedCount += 1;
        return `${prefix}"${escapeQuotedString(translationsByKey[key])}"`;
      });
    }
    out += slice;
  }
  return { updatedContent: out, updatedCount };
}

function unquoteYamlScalar(raw: string): string {
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return unescapeQuotedString(s.slice(1, -1));
  }
  return s;
}

function unescapeQuotedString(s: string): string {
  return s
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

function escapeQuotedString(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

/**
 * Flattens nested JSON objects into dotted key paths (preserving context & hierarchy).
 */
export function flattenUnityNestedJson(
  rawJson: unknown,
  prefix = '',
  out: Array<{ key: string; value: string }> = [],
): Array<{ key: string; value: string }> {
  if (typeof rawJson === 'string') {
    if (prefix && isLikelyPlayerFacingUnityText(rawJson)) {
      out.push({ key: prefix, value: rawJson });
    }
    return out;
  }
  if (Array.isArray(rawJson)) {
    rawJson.forEach((item, idx) => {
      flattenUnityNestedJson(item, prefix ? `${prefix}[${idx}]` : `[${idx}]`, out);
    });
    return out;
  }
  if (rawJson && typeof rawJson === 'object') {
    for (const [k, v] of Object.entries(rawJson as Record<string, unknown>)) {
      const nextKey = prefix ? `${prefix}.${k}` : k;
      flattenUnityNestedJson(v, nextKey, out);
    }
  }
  return out;
}

/**
 * Applies dotted-key-path translations back into nested JSON preserving original structure.
 */
export function updateUnityNestedJson(
  jsonText: string,
  translationsByKey: Record<string, string>,
): { updatedJson: string; updatedCount: number } {
  const root = JSON.parse(jsonText) as unknown;
  let updatedCount = 0;

  const walk = (node: unknown, prefix: string): unknown => {
    if (typeof node === 'string') {
      if (prefix && prefix in translationsByKey) {
        updatedCount += 1;
        return translationsByKey[prefix];
      }
      return node;
    }
    if (Array.isArray(node)) {
      return node.map((item, idx) => walk(item, prefix ? `${prefix}[${idx}]` : `[${idx}]`));
    }
    if (node && typeof node === 'object') {
      const copy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        copy[k] = walk(v, prefix ? `${prefix}.${k}` : k);
      }
      return copy;
    }
    return node;
  };

  const next = walk(root, '');
  return { updatedJson: JSON.stringify(next, null, 2), updatedCount };
}
