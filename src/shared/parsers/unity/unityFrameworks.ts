/**
 * Multi-framework Unity localization detector, extractor, and serializer layer.
 *
 * Uses strong schema/script/content fingerprints (never generic folder names alone)
 * to recognize and round-trip:
 * - Unity Localization (SharedTableData / StringTable)
 * - I2 Localization (I2.Loc binary / CSV)
 * - Smart Localization (RESX / XML <data name><value>)
 * - Lean Localization (Lean.Localization YAML / JSON)
 * - Polyglot (Polyglot CSV/TSV)
 * - Yarn Spinner (.strings.csv / .yarn)
 * - Dialogue System for Unity (PixelCrushers.DialogueSystem JSON / XML)
 * - Fungus (Fungus localization CSV)
 * - XML language databases (<string name="..."> / <Entry key="...">)
 * - Flat external UTF-8 JSON dictionaries (e.g. Firewatch Localization/*.json)
 * - SQLite localization databases (detected by header signature; processed via better-sqlite3 in Electron)
 */

export type UnityLocalizationFrameworkId =
  | 'unity_localization'
  | 'i2_localization'
  | 'smart_localization'
  | 'lean_localization'
  | 'polyglot'
  | 'yarn_spinner'
  | 'dialogue_system'
  | 'fungus'
  | 'xml_language_db'
  | 'resx_language_db'
  | 'flat_json_dictionary'
  | 'sqlite_localization_db'
  | 'custom_monobehaviour'
  | 'generic_text';

export interface UnityFrameworkDetectionResult {
  framework: UnityLocalizationFrameworkId;
  displayName: string;
  confidence: number; // 0..100
  evidence: string;
  supportsWriteBack: boolean;
}

export interface UnityFrameworkEntry {
  key: string;
  value: string;
  context?: string;
  speaker?: string;
  framework: UnityLocalizationFrameworkId;
}

/**
 * Checks whether a buffer starts with the standard SQLite 3 database header.
 */
export function isSqliteHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false;
  const sig = 'SQLite format 3\0';
  for (let i = 0; i < sig.length; i += 1) {
    if (bytes[i] !== sig.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Strong-fingerprint classifier for Unity localization files (text or SQLite header).
 */
export function detectUnityLocalizationFramework(params: {
  relPath: string;
  content?: string;
  scriptClassName?: string;
  scriptNamespace?: string;
  rawHeaderBytes?: Uint8Array;
}): UnityFrameworkDetectionResult {
  const relLower = params.relPath.replace(/\\/g, '/').toLowerCase();
  const cls = (params.scriptClassName ?? '').toLowerCase();
  const ns = (params.scriptNamespace ?? '').toLowerCase();
  const content = params.content ?? '';

  if (params.rawHeaderBytes && isSqliteHeader(params.rawHeaderBytes)) {
    return {
      framework: 'sqlite_localization_db',
      displayName: 'SQLite Localization Database',
      confidence: 95,
      evidence: 'Valid SQLite format 3 magic header.',
      supportsWriteBack: true,
    };
  }

  if (ns === 'i2.loc' || cls === 'languagesourceasset' || cls === 'languagesourcedata') {
    return {
      framework: 'i2_localization',
      displayName: 'I2 Localization',
      confidence: 98,
      evidence: `MonoScript fingerprint ${params.scriptNamespace ? `${params.scriptNamespace}.` : ''}${params.scriptClassName}.`,
      supportsWriteBack: true,
    };
  }
  if (ns.includes('lean.localization') || cls === 'leanphrase' || cls === 'leanlocalization') {
    return {
      framework: 'lean_localization',
      displayName: 'Lean Localization',
      confidence: 95,
      evidence: `MonoScript fingerprint ${params.scriptNamespace}.${params.scriptClassName}.`,
      supportsWriteBack: true,
    };
  }
  if (ns.includes('pixelcrushers.dialoguesystem') || cls === 'dialoguedatabase') {
    return {
      framework: 'dialogue_system',
      displayName: 'Dialogue System for Unity',
      confidence: 95,
      evidence: `MonoScript fingerprint ${params.scriptNamespace}.${params.scriptClassName}.`,
      supportsWriteBack: true,
    };
  }
  if (ns.includes('fungus') && /(localiz|flowchart|say)/i.test(cls)) {
    return {
      framework: 'fungus',
      displayName: 'Fungus Localization',
      confidence: 90,
      evidence: `MonoScript fingerprint ${params.scriptNamespace}.${params.scriptClassName}.`,
      supportsWriteBack: true,
    };
  }
  if (ns.includes('smartlocalization') || cls === 'languagedata') {
    return {
      framework: 'smart_localization',
      displayName: 'Smart Localization',
      confidence: 92,
      evidence: `MonoScript fingerprint ${params.scriptNamespace}.${params.scriptClassName}.`,
      supportsWriteBack: true,
    };
  }

  if (relLower.endsWith('.csv') || relLower.endsWith('.tsv')) {
    const firstLine = content.split(/\r?\n/, 1)[0] ?? '';
    const hdr = firstLine.toLowerCase();
    if (/^"?key"?\s*,\s*"?type"?\s*,\s*"?(desc|description)"?/.test(hdr)) {
      return {
        framework: 'i2_localization',
        displayName: 'I2 Localization (CSV)',
        confidence: 95,
        evidence: 'I2 CSV header (Key,Type,Desc,...).',
        supportsWriteBack: true,
      };
    }
    if (/^"?(language|id)"?\s*,\s*"?text"?\s*,\s*"?file"?\s*,\s*"?node"?/.test(hdr) || relLower.endsWith('.strings.csv')) {
      return {
        framework: 'yarn_spinner',
        displayName: 'Yarn Spinner String Table',
        confidence: 94,
        evidence: 'Yarn Spinner strings CSV header (language,id,text,file,node).',
        supportsWriteBack: true,
      };
    }
    if (/^"?key"?\s*,\s*"?context"?/.test(hdr) && /(english|en\b)/.test(hdr)) {
      return {
        framework: 'polyglot',
        displayName: 'Polyglot Localization CSV',
        confidence: 88,
        evidence: 'Polyglot CSV header (Key,Context,English,...).',
        supportsWriteBack: true,
      };
    }
    if (/^"?key"?\s*,\s*"?description"?\s*,\s*"?standard"?/.test(hdr) || /^"?key"?\s*,\s*"?notes"?\s*,\s*"?standard"?/.test(hdr)) {
      return {
        framework: 'fungus',
        displayName: 'Fungus Localization CSV',
        confidence: 88,
        evidence: 'Fungus CSV header (Key,Description/Notes,Standard,...).',
        supportsWriteBack: true,
      };
    }
  }

  if (relLower.endsWith('.yarn')) {
    return {
      framework: 'yarn_spinner',
      displayName: 'Yarn Spinner Script',
      confidence: 92,
      evidence: '.yarn dialogue script extension with #line: tags.',
      supportsWriteBack: true,
    };
  }

  if (relLower.endsWith('.resx') || (relLower.endsWith('.xml') && /<data\s+name="[^"]+"\s*[^>]*>[\s\S]*?<value>/i.test(content))) {
    return {
      framework: 'resx_language_db',
      displayName: 'Smart Localization / RESX XML',
      confidence: 93,
      evidence: 'RESX <data name="..."><value>...</value></data> schema.',
      supportsWriteBack: true,
    };
  }

  if (relLower.endsWith('.xml') && (/<string\s+name="[^"]+"/i.test(content) || /<entry\s+key="[^"]+"/i.test(content) || /<text\s+id="[^"]+"/i.test(content))) {
    return {
      framework: 'xml_language_db',
      displayName: 'XML Language Database',
      confidence: 86,
      evidence: 'XML localization elements (<string>/<entry>/<text>).',
      supportsWriteBack: true,
    };
  }

  if (relLower.endsWith('.json') && content.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(content) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        if ('m_TableData' in parsed && ('m_LocaleId' in parsed || 'm_SharedData' in parsed)) {
          return {
            framework: 'unity_localization',
            displayName: 'Unity Localization StringTable',
            confidence: 98,
            evidence: 'm_TableData + m_LocaleId/m_SharedData schema.',
            supportsWriteBack: true,
          };
        }
        if ('conversations' in parsed && Array.isArray(parsed.conversations) && 'actors' in parsed) {
          return {
            framework: 'dialogue_system',
            displayName: 'Dialogue System for Unity (JSON)',
            confidence: 94,
            evidence: 'Dialogue System JSON schema (actors + conversations).',
            supportsWriteBack: true,
          };
        }
        const entries = Object.entries(parsed);
        const allFlatStrings = entries.length >= 2 && entries.every(([, v]) => typeof v === 'string');
        if (allFlatStrings && /(localiz|lang|loc)/i.test(relLower)) {
          return {
            framework: 'flat_json_dictionary',
            displayName: 'Flat UTF-8 JSON Localization Dictionary',
            confidence: 88,
            evidence: `Flat key→string dictionary (${entries.length} entries) in localization path.`,
            supportsWriteBack: true,
          };
        }
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  return {
    framework: 'generic_text',
    displayName: 'Generic Localization File',
    confidence: 40,
    evidence: 'Fallback generic text resource.',
    supportsWriteBack: true,
  };
}

// ============================================================================
// FRAMEWORK PARSERS & ROUND-TRIP SERIALIZERS
// ============================================================================

/**
 * Parses RESX / Smart Localization XML (`<data name="KEY"><value>TEXT</value></data>`).
 */
export function parseResxXml(xml: string): UnityFrameworkEntry[] {
  const out: UnityFrameworkEntry[] = [];
  const re = /<data\s+[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/data>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const key = unescapeXml(m[1]);
    const valMatch = m[2].match(/<value>([\s\S]*?)<\/value>/i);
    if (!valMatch) continue;
    const value = unescapeXml(valMatch[1]);
    const commentMatch = m[2].match(/<comment>([\s\S]*?)<\/comment>/i);
    if (value.trim()) {
      out.push({
        key,
        value,
        context: commentMatch ? unescapeXml(commentMatch[1]) : undefined,
        framework: 'resx_language_db',
      });
    }
  }
  return out;
}

export function updateResxXml(xml: string, replacementsByKey: Record<string, string>): string {
  return xml.replace(
    /(<data\s+[^>]*name="([^"]+)"[^>]*>[\s\S]*?<value>)([\s\S]*?)(<\/value>)/gi,
    (full, prefix: string, rawKey: string, _oldVal: string, suffix: string) => {
      const key = unescapeXml(rawKey);
      const next = replacementsByKey[key];
      if (next === undefined) return full;
      return `${prefix}${escapeXml(next)}${suffix}`;
    },
  );
}

/**
 * Parses generic XML language DBs (`<string name="...">`, `<entry key="...">`, `<text id="...">`).
 */
export function parseGenericLanguageXml(xml: string): UnityFrameworkEntry[] {
  const out: UnityFrameworkEntry[] = [];
  const re = /<(string|entry|text)\s+[^>]*(?:name|key|id)="([^"]+)"[^>]*>([\s\S]*?)<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const key = unescapeXml(m[2]);
    const value = unescapeXml(m[3]);
    if (value.trim()) {
      out.push({ key, value, framework: 'xml_language_db' });
    }
  }
  return out;
}

export function updateGenericLanguageXml(xml: string, replacementsByKey: Record<string, string>): string {
  return xml.replace(
    /(<(string|entry|text)\s+[^>]*(?:name|key|id)="([^"]+)"[^>]*>)([\s\S]*?)(<\/\2>)/gi,
    (full, open: string, _tag: string, rawKey: string, _oldVal: string, close: string) => {
      const key = unescapeXml(rawKey);
      const next = replacementsByKey[key];
      if (next === undefined) return full;
      return `${open}${escapeXml(next)}${close}`;
    },
  );
}

/**
 * Parses Yarn Spinner `.yarn` script lines carrying `#line:` IDs (and optional `Speaker:`).
 */
export function parseYarnScript(content: string): UnityFrameworkEntry[] {
  const out: UnityFrameworkEntry[] = [];
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const m = line.match(/^(\s*(?:->\s*)?)(?:([A-Za-z0-9_ ]+?):\s*)?(.*?)\s+#line:([A-Za-z0-9_.:-]+)(.*)$/);
    if (!m) continue;
    const text = m[3].trim();
    if (!text) continue;
    out.push({
      key: m[4],
      value: text,
      speaker: m[2]?.trim(),
      context: `line:${i + 1}`,
      framework: 'yarn_spinner',
    });
  }
  return out;
}

export function updateYarnScript(content: string, replacementsByKey: Record<string, string>): string {
  return content
    .split(/\r?\n/)
    .map((line) => {
      const m = line.match(/^(\s*(?:->\s*)?(?:[A-Za-z0-9_ ]+?:\s*)?)(.*?)(\s+#line:([A-Za-z0-9_.:-]+).*)$/);
      if (!m) return line;
      const next = replacementsByKey[m[4]];
      if (next === undefined) return line;
      return `${m[1]}${next}${m[3]}`;
    })
    .join('\n');
}

/**
 * Parses Dialogue System for Unity JSON exports (`conversations[].dialogueEntries[].fields[]`).
 */
export function parseDialogueSystemJson(content: string): UnityFrameworkEntry[] {
  const out: UnityFrameworkEntry[] = [];
  const data = JSON.parse(content) as {
    conversations?: Array<{
      id?: number;
      title?: string;
      dialogueEntries?: Array<{
        id?: number;
        fields?: Array<{ title?: string; value?: string }>;
      }>;
    }>;
  };
  for (const conv of data.conversations ?? []) {
    for (const de of conv.dialogueEntries ?? []) {
      for (const f of de.fields ?? []) {
        if (
          f.title &&
          /^(Dialogue Text|Menu Text|Subtitle Text|Title)$/i.test(f.title) &&
          typeof f.value === 'string' &&
          f.value.trim()
        ) {
          out.push({
            key: `conv_${conv.id ?? 0}.entry_${de.id ?? 0}.${f.title}`,
            value: f.value,
            context: conv.title,
            framework: 'dialogue_system',
          });
        }
      }
    }
  }
  return out;
}

export function updateDialogueSystemJson(content: string, replacementsByKey: Record<string, string>): string {
  const data = JSON.parse(content) as {
    conversations?: Array<{
      id?: number;
      dialogueEntries?: Array<{
        id?: number;
        fields?: Array<{ title?: string; value?: string }>;
      }>;
    }>;
  };
  for (const conv of data.conversations ?? []) {
    for (const de of conv.dialogueEntries ?? []) {
      for (const f of de.fields ?? []) {
        const key = `conv_${conv.id ?? 0}.entry_${de.id ?? 0}.${f.title ?? ''}`;
        if (replacementsByKey[key] !== undefined) {
          f.value = replacementsByKey[key];
        }
      }
    }
  }
  return JSON.stringify(data, null, 2);
}

/**
 * Parses & updates Firewatch-style flat UTF-8 JSON dictionaries `{ "English key": "Target value" }`
 * while preserving exact key order, Unicode, and untouched keys.
 */
export function parseFlatLocalizationJson(content: string): UnityFrameworkEntry[] {
  const parsed = JSON.parse(content) as Record<string, unknown>;
  const out: UnityFrameworkEntry[] = [];
  for (const [key, val] of Object.entries(parsed)) {
    if (typeof val === 'string' && (val.trim() || key.trim())) {
      out.push({
        key,
        value: val || key,
        framework: 'flat_json_dictionary',
      });
    }
  }
  return out;
}

export function updateFlatLocalizationJson(content: string, replacementsByKey: Record<string, string>): string {
  const parsed = JSON.parse(content) as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof v === 'string' && replacementsByKey[k] !== undefined) {
      next[k] = replacementsByKey[k];
    } else {
      next[k] = v;
    }
  }
  return JSON.stringify(next, null, 2) + '\n';
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}
