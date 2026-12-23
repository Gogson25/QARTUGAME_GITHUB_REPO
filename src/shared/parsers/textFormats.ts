/**
 * Real parsers & serializers for text localization and subtitle formats:
 *  - .po / .pot (Gettext)
 *  - .manifest (Unreal Localization JSON Manifest)
 *  - .json (Flat & nested key-value JSON / Unreal StringTable exports)
 *  - .xml (Key/value & basic localized string XML nodes)
 *  - .ini (Unreal section key=value)
 *  - .srt & .vtt (Real subtitle cues with timestamp preservation)
 *  - .csv (Multi-line RFC-4180 parser & formula-safe writer)
 */

export interface ParsedTextRecord {
  namespace: string;
  key: string;
  sourceText: string;
  translatedText: string;
  contextNote?: string;
  speaker?: string;
}

export interface SubtitleCue {
  id: string;
  index: number;
  startTime: string;
  endTime: string;
  speaker?: string;
  originalText: string;
  translatedText: string;
  format: 'srt' | 'vtt';
}

/* ---------- PO / POT ---------- */

function unescapePo(str: string): string {
  return str
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

export function parsePoFile(content: string): ParsedTextRecord[] {
  const blocks = content.replace(/\r\n/g, '\n').split(/\n{2,}/);
  const records: ParsedTextRecord[] = [];

  for (const block of blocks) {
    const lines = block.split('\n');
    let msgctxt = '';
    let msgid = '';
    let msgstr = '';
    let contextNote = '';
    let speaker: string | undefined;
    let mode: 'none' | 'ctxt' | 'id' | 'str' = 'none';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('#.')) {
        const note = line.slice(2).trim();
        if (note.toLowerCase().startsWith('speaker:')) {
          speaker = note.slice(8).trim();
        } else {
          contextNote = contextNote ? `${contextNote} | ${note}` : note;
        }
      } else if (line.startsWith('#')) {
        continue;
      } else if (line.startsWith('msgctxt ')) {
        mode = 'ctxt';
        const m = line.match(/^msgctxt\s+"(.*)"$/);
        if (m) msgctxt = unescapePo(m[1]);
      } else if (line.startsWith('msgid ')) {
        mode = 'id';
        const m = line.match(/^msgid\s+"(.*)"$/);
        if (m) msgid = unescapePo(m[1]);
      } else if (line.startsWith('msgstr ')) {
        mode = 'str';
        const m = line.match(/^msgstr\s+"(.*)"$/);
        if (m) msgstr = unescapePo(m[1]);
      } else if (line.startsWith('"') && line.endsWith('"')) {
        const chunk = unescapePo(line.slice(1, -1));
        if (mode === 'ctxt') msgctxt += chunk;
        else if (mode === 'id') msgid += chunk;
        else if (mode === 'str') msgstr += chunk;
      }
    }

    if (!msgid) continue; // skip header entry
    const [ns, ...keyParts] = msgctxt.includes('::') ? msgctxt.split('::') : ['Default', msgctxt || msgid.slice(0, 32)];
    records.push({
      namespace: ns || 'Default',
      key: keyParts.join('::') || `PO_${records.length + 1}`,
      sourceText: msgid,
      translatedText: msgstr,
      contextNote: contextNote || undefined,
      speaker,
    });
  }

  return records;
}

/* ---------- Unreal .manifest ---------- */

export function parseUnrealManifest(content: string): ParsedTextRecord[] {
  const parsed = JSON.parse(content) as {
    Namespace?: string;
    Children?: Array<{
      Source?: { Text?: string };
      Keys?: Array<{ Key?: string; Path?: string }>;
    }>;
    Subnamespaces?: Array<{
      Namespace?: string;
      Children?: Array<{
        Source?: { Text?: string };
        Keys?: Array<{ Key?: string; Path?: string }>;
      }>;
    }>;
  };
  const records: ParsedTextRecord[] = [];
  const collect = (ns: string, children?: typeof parsed.Children) => {
    if (!Array.isArray(children)) return;
    for (const child of children) {
      const sourceText = child.Source?.Text ?? '';
      if (!sourceText) continue;
      const firstKey = child.Keys?.[0]?.Key ?? `MAN_${records.length + 1}`;
      records.push({
        namespace: ns || 'Default',
        key: firstKey,
        sourceText,
        translatedText: '',
        contextNote: child.Keys?.[0]?.Path,
      });
    }
  };

  collect(parsed.Namespace ?? 'Default', parsed.Children);
  if (Array.isArray(parsed.Subnamespaces)) {
    for (const sub of parsed.Subnamespaces) {
      collect(sub.Namespace ?? 'Default', sub.Children);
    }
  }
  return records;
}

/* ---------- JSON (flat or nested with semantic localization filtering) ---------- */

const NON_LOC_JSON_KEY_RE =
  /^(?:id|guid|uuid|hash|checksum|sha256|md5|version|build|timestamp|createdat|updatedat|path|filepath|relativepath|archivepath|url|uri|href|src|icon|texture|mesh|material|blueprint|class|classpath|asset|assetpath|package|module|plugin|exe|executable|steamappid|appid|checksum|keybinding|input|color|hex|format|encoding|mime|mimetype|extension|platform|arch|os)$/i;
const TECH_VALUE_RE =
  /^(?:https?:\/\/|file:\/\/|\/(?:Game|Script|Engine|Temp|Content)\/|\\|[A-Za-z]:\\|\{[0-9a-fA-F-]{32,36}\}|[0-9a-fA-F]{32}|true|false|null|none|undefined|-?\d+(?:\.\d+)?$)/i;
const ASSET_EXT_VALUE_RE = /\.(?:uasset|uexp|umap|ubulk|uptnl|pak|utoc|ucas|dll|exe|png|jpg|jpeg|webp|tga|dds|wav|ogg|mp3|bnk|wem|ttf|otf|ufont)$/i;

export function isLikelyLocalizableString(key: string, value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (NON_LOC_JSON_KEY_RE.test(key.trim())) return false;
  if (TECH_VALUE_RE.test(trimmed)) return false;
  if (ASSET_EXT_VALUE_RE.test(trimmed)) return false;
  // Require at least one letter (any Unicode script)
  if (!/\p{L}/u.test(trimmed)) return false;
  // Reject bare snake/kebab/dotted identifiers with no spaces when key looks technical
  if (!/\s/.test(trimmed) && /^[a-z0-9_.:/-]+$/.test(trimmed) && (trimmed.includes('/') || trimmed.includes('::') || trimmed.includes('_'))) {
    return false;
  }
  return true;
}

export function parseJsonLocalizationDetailed(content: string): {
  records: ParsedTextRecord[];
  excludedCount: number;
} {
  const data = JSON.parse(content) as unknown;
  const records: ParsedTextRecord[] = [];
  let excludedCount = 0;

  const walk = (node: unknown, prefix: string[]) => {
    if (typeof node === 'string') {
      const ns = prefix.length > 1 ? prefix.slice(0, -1).join('.') : 'Default';
      const key = prefix[prefix.length - 1] ?? `JSON_${records.length + 1}`;
      if (!isLikelyLocalizableString(key, node)) {
        excludedCount += 1;
        return;
      }
      records.push({ namespace: ns, key, sourceText: node, translatedText: '' });
      return;
    }
    if (typeof node === 'boolean' || typeof node === 'number' || node === null) {
      excludedCount += 1;
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, [...prefix, String(i)]));
      return;
    }
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (NON_LOC_JSON_KEY_RE.test(k.trim()) && (typeof v !== 'object' || v === null)) {
          excludedCount += 1;
          continue;
        }
        walk(v, [...prefix, k]);
      }
    }
  };

  walk(data, []);
  return { records, excludedCount };
}

export function parseJsonLocalization(content: string): ParsedTextRecord[] {
  return parseJsonLocalizationDetailed(content).records;
}

/* ---------- XML (safe string extraction without executing entities) ---------- */

export function parseXmlLocalization(content: string): ParsedTextRecord[] {
  const records: ParsedTextRecord[] = [];
  // Matches <string name="key">value</string> or <Entry Key="key">value</Entry> or <data name="key"><value>...</value></data>
  const attrPattern = /<(?:string|text|entry|item)\b[^>]*?(?:name|key|id)=["']([^"']+)["'][^>]*>([\s\S]*?)<\/(?:string|text|entry|item)>/gi;
  let match: RegExpExecArray | null;
  while ((match = attrPattern.exec(content)) !== null) {
    const key = match[1];
    const value = match[2]
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&')
      .trim();
    if (value) {
      records.push({ namespace: 'XML', key, sourceText: value, translatedText: '' });
    }
  }
  return records;
}

/* ---------- INI (with semantic localization filtering) ---------- */

const NON_LOC_INI_SECTION_RE =
  /^(?:\/script\/|core\.system|systemsettings|engine\.engine|url|paths|internationalization|consolevariables|shadercompiling|rendering|scalability|audio|networking|online|windows|linux|mac|android|ios|packaging)/i;

export function parseIniLocalizationDetailed(content: string): {
  records: ParsedTextRecord[];
  excludedCount: number;
} {
  const records: ParsedTextRecord[] = [];
  let excludedCount = 0;
  let section = 'Default';

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      section = secMatch[1].trim();
      continue;
    }
    const eqIdx = line.indexOf('=');
    if (eqIdx > 0) {
      const key = line.slice(0, eqIdx).trim();
      const val = line.slice(eqIdx + 1).trim();
      if (!val) continue;
      if (NON_LOC_INI_SECTION_RE.test(section) || !isLikelyLocalizableString(key, val)) {
        excludedCount += 1;
        continue;
      }
      records.push({ namespace: section, key, sourceText: val, translatedText: '' });
    }
  }
  return { records, excludedCount };
}

export function parseIniLocalization(content: string): ParsedTextRecord[] {
  return parseIniLocalizationDetailed(content).records;
}

/* ---------- Subtitles: SRT & VTT ---------- */

export function parseSubtitles(content: string, format: 'srt' | 'vtt'): SubtitleCue[] {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const withoutHeader = format === 'vtt' ? normalized.replace(/^WEBVTT[^\n]*\n+/, '') : normalized;
  const blocks = withoutHeader.split(/\n{2,}/).filter((b) => b.trim().length > 0);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd());
    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx === -1) continue;

    const timingMatch = lines[timingIdx].match(/^([0-9:.,]+)\s*-->\s*([0-9:.,]+)/);
    if (!timingMatch) continue;

    const textLines = lines.slice(timingIdx + 1).join('\n').trim();
    const speakerMatch = textLines.match(/^\[([^\]]+)\]:?\s*([\s\S]*)$/);

    cues.push({
      id: `cue_${cues.length + 1}`,
      index: cues.length + 1,
      startTime: timingMatch[1].trim(),
      endTime: timingMatch[2].trim(),
      speaker: speakerMatch ? speakerMatch[1].trim() : undefined,
      originalText: speakerMatch ? speakerMatch[2].trim() : textLines,
      translatedText: '',
      format,
    });
  }

  return cues;
}

export function serializeSubtitles(cues: SubtitleCue[], format: 'srt' | 'vtt'): string {
  const normalizeTime = (ts: string) =>
    format === 'srt' ? ts.replace('.', ',') : ts.replace(',', '.');

  const body = cues
    .map((cue, idx) => {
      const text = (cue.translatedText.trim() || cue.originalText).trim();
      const fullText = cue.speaker ? `[${cue.speaker}] ${text}` : text;
      const timing = `${normalizeTime(cue.startTime)} --> ${normalizeTime(cue.endTime)}`;
      return format === 'srt' ? `${idx + 1}\n${timing}\n${fullText}` : `${timing}\n${fullText}`;
    })
    .join('\n\n');

  return format === 'vtt' ? `WEBVTT\n\n${body}\n` : `${body}\n`;
}

export function parseCsvFull(content: string): ParsedTextRecord[] {
  const cleaned = content.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];
    if (ch === '"' && inQuotes && next === '"') {
      cell += '"';
      i += 1;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      row.push(cell);
      cell = '';
    } else if ((ch === '\n' || (ch === '\r' && next === '\n')) && !inQuotes) {
      row.push(cell);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      cell = '';
      if (ch === '\r') i += 1;
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim().length > 0)) rows.push(row);
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const keyIdx = headers.findIndex((h) => ['key', 'sourcekey', 'id'].includes(h));
  const nsIdx = headers.findIndex((h) => ['namespace', 'ns', 'table'].includes(h));
  const srcIdx = headers.findIndex((h) => ['sourcetext', 'source', 'original', 'text', 'en'].includes(h));
  const trIdx = headers.findIndex((h) => ['translatedtext', 'translation', 'target', 'ka'].includes(h));
  const noteIdx = headers.findIndex((h) => ['notes', 'comment', 'context'].includes(h));

  const effectiveSrc = srcIdx >= 0 ? srcIdx : headers.length > 1 ? 1 : 0;
  const effectiveKey = keyIdx >= 0 ? keyIdx : 0;

  return rows.slice(1).map((r, i) => ({
    namespace: nsIdx >= 0 ? (r[nsIdx] || 'CSV') : 'CSV',
    key: r[effectiveKey] || `CSV_${i + 1}`,
    sourceText: r[effectiveSrc] ?? '',
    translatedText: trIdx >= 0 ? (r[trIdx] ?? '') : '',
    contextNote: noteIdx >= 0 ? (r[noteIdx] || undefined) : undefined,
  })).filter((r) => r.sourceText.trim().length > 0);
}
