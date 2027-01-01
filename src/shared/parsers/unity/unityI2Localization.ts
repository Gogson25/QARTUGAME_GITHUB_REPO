/**
 * First-class I2 Localization parser, extractor, Georgian language injector,
 * binary MonoBehaviour serializer/rebuilder, and CSV/TSV adapter.
 *
 * Supports:
 * - LanguageSourceAsset (with nested `mSource: LanguageSourceData`)
 * - Legacy LanguageSource MonoBehaviour (root-level `mTerms` / `mLanguages`)
 * - Both TypeTree-decoded objects AND stripped TypeTree-free binary layouts
 *   (I2 v2.7 / v2.8.x canonical field order)
 * - I2 exported CSV/TSV tables (`Key,Type,Desc,English,...`)
 * - Unknown prefix/suffix field preservation for lossless round-tripping
 * - Multiple I2 Language Sources across resources.assets, sharedassets*, scenes, and bundles
 * - Stable term identities (`file::pathId::i2::termKey::termType`) — never deduplicating distinct keys
 * - Georgian (`ka`, name `Georgian`) language slot creation/updating without harming existing locales
 */

import {
  readObjectByTypeTree,
  type UnityTypeTree,
  type UnityValue,
  writeObjectByTypeTree,
} from './unityTypeTree.js';

const textDecoder = new TextDecoder('utf-8', { fatal: false });
const textEncoder = new TextEncoder();

const MAX_TERMS = 500_000;
const MAX_LANGUAGES = 256;
const MAX_STR_LEN = 4 * 1024 * 1024;

export interface I2LanguageData {
  name: string;
  code: string;
  flags: number;
  /** Preserves any extra/unknown fields on this language entry */
  extraFields?: Record<string, UnityValue>;
}

export interface I2TermData {
  term: string;
  termType: number;
  description: string;
  languages: string[];
  flags: number[];
  languagesTouch: string[];
  /** Preserves any extra/unknown fields on this term entry */
  extraFields?: Record<string, UnityValue>;
}

export interface I2LanguageSource {
  objectName: string;
  pathId: string;
  sourceFile: string;
  /** 'type_tree' | 'canonical_binary' | 'csv' */
  parseMode: 'type_tree' | 'canonical_binary' | 'csv';
  schemaVariant: 'language_source_asset_nested' | 'language_source_root' | 'i2_csv';
  versionHint: string;
  hasTouchArray: boolean;
  terms: I2TermData[];
  languages: I2LanguageData[];
  /** Original header bytes (m_GameObject + m_Enabled + m_Script + m_Name) + pre-mTerms bytes */
  rawHeaderBytes?: Uint8Array;
  /** Original trailing bytes after mLanguages (CaseInsensitiveTerms, OnMissingTranslation, Assets[], etc.) */
  rawSuffixBytes?: Uint8Array;
  /** Original TypeTree & full decoded root object when parsed via TypeTree */
  typeTree?: UnityTypeTree;
  decodedRoot?: { [key: string]: UnityValue };
  trailingBytes?: Uint8Array;
  littleEndian?: boolean;
  /** Extra metadata preserved from root/source object */
  caseInsensitiveTerms?: boolean;
  onMissingTranslation?: number;
  mTermAppName?: string;
  hasAssetsReferences: boolean;
  warnings: string[];
}

export interface I2ExtractedEntry {
  stableId: string;
  sourceFile: string;
  pathId: string;
  objectName: string;
  termKey: string;
  termType: number;
  description: string;
  sourceLocale: string;
  sourceText: string;
  existingGeorgian: string;
  category: string;
}

class BinaryCursor {
  private view: DataView;
  public pos = 0;

  constructor(private bytes: Uint8Array, private littleEndian: boolean) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return this.bytes.length - this.pos;
  }

  ensure(n: number): void {
    if (n < 0 || this.pos + n > this.bytes.length) {
      throw new Error(`EOF at ${this.pos} (need ${n}, len ${this.bytes.length})`);
    }
  }

  align(boundary = 4): void {
    const rem = this.pos % boundary;
    if (rem !== 0) {
      const pad = boundary - rem;
      this.ensure(pad);
      this.pos += pad;
    }
  }

  readI32(): number {
    this.ensure(4);
    const v = this.view.getInt32(this.pos, this.littleEndian);
    this.pos += 4;
    return v;
  }

  readU8(): number {
    this.ensure(1);
    return this.bytes[this.pos++];
  }

  readI64(): bigint {
    this.ensure(8);
    const v = this.view.getBigInt64(this.pos, this.littleEndian);
    this.pos += 8;
    return v;
  }

  readAlignedString(): string {
    const len = this.readI32();
    if (len < 0 || len > MAX_STR_LEN || this.pos + len > this.bytes.length) {
      throw new Error(`Invalid aligned string length: ${len}`);
    }
    const s = textDecoder.decode(this.bytes.subarray(this.pos, this.pos + len));
    this.pos += len;
    this.align(4);
    return s;
  }

  readByteArray(): number[] {
    const len = this.readI32();
    if (len < 0 || len > MAX_LANGUAGES) {
      throw new Error(`Invalid byte array length: ${len}`);
    }
    this.ensure(len);
    const out: number[] = [];
    for (let i = 0; i < len; i += 1) {
      out.push(this.bytes[this.pos + i]);
    }
    this.pos += len;
    this.align(4);
    return out;
  }
}

class BinaryBuilder {
  private chunks: Uint8Array[] = [];
  private len = 0;

  constructor(private littleEndian: boolean) {}

  private push(b: Uint8Array): void {
    this.chunks.push(b);
    this.len += b.length;
  }

  align(boundary = 4): void {
    const rem = this.len % boundary;
    if (rem !== 0) this.push(new Uint8Array(boundary - rem));
  }

  writeBytes(b: Uint8Array): void {
    this.push(b);
  }

  writeI32(v: number): void {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v, this.littleEndian);
    this.push(b);
  }

  writeU8(v: number): void {
    this.push(Uint8Array.of(v & 0xff));
  }

  writeAlignedString(s: string): void {
    const enc = textEncoder.encode(s);
    this.writeI32(enc.length);
    this.push(enc);
    this.align(4);
  }

  writeByteArray(arr: number[]): void {
    this.writeI32(arr.length);
    this.push(Uint8Array.from(arr.map((n) => n & 0xff)));
    this.align(4);
  }

  toUint8Array(): Uint8Array {
    const out = new Uint8Array(this.len);
    let off = 0;
    for (const c of this.chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  }
}

/**
 * Checks strong script/name fingerprints indicating an object is an I2 Localization source.
 */
export function isLikelyI2MonoScript(script?: {
  className?: string;
  namespace?: string;
  assemblyName?: string;
}): boolean {
  if (!script) return false;
  const cls = (script.className ?? '').toLowerCase();
  const ns = (script.namespace ?? '').toLowerCase();
  if (ns === 'i2.loc' && (cls === 'languagesourceasset' || cls === 'languagesource')) {
    return true;
  }
  return cls === 'languagesourceasset' || cls === 'languagesourcedata';
}

/**
 * Converts a decoded TypeTree object into an `I2LanguageSource` if it matches
 * either `LanguageSourceAsset` (nested `mSource`) or root `LanguageSource` schema.
 */
export function parseI2FromTypeTree(params: {
  objBytes: Uint8Array;
  typeTree: UnityTypeTree;
  pathId: string;
  sourceFile: string;
  littleEndian?: boolean;
}): I2LanguageSource | null {
  const littleEndian = params.littleEndian ?? true;
  const decoded = readObjectByTypeTree(params.objBytes, params.typeTree, littleEndian);
  const root = decoded.value;

  const nested = root.mSource;
  const hasNested =
    nested && typeof nested === 'object' && !Array.isArray(nested) && !(nested instanceof Uint8Array);
  const sourceObj = hasNested ? (nested as { [key: string]: UnityValue }) : root;

  const rawTerms = sourceObj.mTerms;
  const rawLangs = sourceObj.mLanguages;
  if (!Array.isArray(rawTerms) || !Array.isArray(rawLangs)) {
    return null;
  }

  const languages: I2LanguageData[] = [];
  for (const langVal of rawLangs) {
    if (!langVal || typeof langVal !== 'object' || Array.isArray(langVal) || langVal instanceof Uint8Array) {
      return null;
    }
    const l = langVal as Record<string, UnityValue>;
    if (typeof l.Name !== 'string' || typeof l.Code !== 'string') return null;
    const extraFields: Record<string, UnityValue> = {};
    for (const [k, v] of Object.entries(l)) {
      if (k !== 'Name' && k !== 'Code' && k !== 'Flags') extraFields[k] = v;
    }
    languages.push({
      name: l.Name,
      code: l.Code,
      flags: typeof l.Flags === 'number' ? l.Flags : 0,
      extraFields: Object.keys(extraFields).length > 0 ? extraFields : undefined,
    });
  }

  let hasTouchArray = false;
  const terms: I2TermData[] = [];
  for (const termVal of rawTerms) {
    if (!termVal || typeof termVal !== 'object' || Array.isArray(termVal) || termVal instanceof Uint8Array) {
      return null;
    }
    const t = termVal as Record<string, UnityValue>;
    if (typeof t.Term !== 'string' || !Array.isArray(t.Languages)) return null;
    const flagsRaw = t.Flags;
    const flags =
      flagsRaw instanceof Uint8Array
        ? Array.from(flagsRaw)
        : Array.isArray(flagsRaw)
          ? flagsRaw.map((n) => Number(n ?? 0))
          : [];
    const languagesTouch = Array.isArray(t.Languages_Touch)
      ? t.Languages_Touch.map((s) => (typeof s === 'string' ? s : String(s ?? '')))
      : [];
    if (Array.isArray(t.Languages_Touch)) hasTouchArray = true;

    const extraFields: Record<string, UnityValue> = {};
    for (const [k, v] of Object.entries(t)) {
      if (
        k !== 'Term' &&
        k !== 'TermType' &&
        k !== 'Description' &&
        k !== 'Languages' &&
        k !== 'Flags' &&
        k !== 'Languages_Touch'
      ) {
        extraFields[k] = v;
      }
    }

    terms.push({
      term: t.Term,
      termType: typeof t.TermType === 'number' ? t.TermType : 0,
      description: typeof t.Description === 'string' ? t.Description : '',
      languages: t.Languages.map((s) => (typeof s === 'string' ? s : String(s ?? ''))),
      flags,
      languagesTouch,
      extraFields: Object.keys(extraFields).length > 0 ? extraFields : undefined,
    });
  }

  const assetsVal = sourceObj.Assets;
  const hasAssetsReferences = Array.isArray(assetsVal) && assetsVal.length > 0;

  return {
    objectName: typeof root.m_Name === 'string' && root.m_Name ? root.m_Name : 'I2Languages',
    pathId: params.pathId,
    sourceFile: params.sourceFile,
    parseMode: 'type_tree',
    schemaVariant: hasNested ? 'language_source_asset_nested' : 'language_source_root',
    versionHint: hasTouchArray ? 'I2.Loc v2.8.x (TypeTree)' : 'I2.Loc v2.8+ / stripped Touch (TypeTree)',
    hasTouchArray,
    terms,
    languages,
    typeTree: params.typeTree,
    decodedRoot: root,
    trailingBytes: decoded.trailingBytes,
    littleEndian,
    caseInsensitiveTerms: typeof sourceObj.CaseInsensitiveTerms === 'boolean' ? sourceObj.CaseInsensitiveTerms : undefined,
    onMissingTranslation: typeof sourceObj.OnMissingTranslation === 'number' ? sourceObj.OnMissingTranslation : undefined,
    mTermAppName: typeof sourceObj.mTerm_AppName === 'string' ? sourceObj.mTerm_AppName : undefined,
    hasAssetsReferences,
    warnings: [],
  };
}

function tryReadCanonicalI2TermsAndLanguages(
  bytes: Uint8Array,
  termsStartOffset: number,
  littleEndian: boolean,
  withTouchArray: boolean,
): { terms: I2TermData[]; languages: I2LanguageData[]; endOffset: number } | null {
  try {
    const cur = new BinaryCursor(bytes, littleEndian);
    cur.pos = termsStartOffset;

    const termCount = cur.readI32();
    if (termCount < 0 || termCount > MAX_TERMS) return null;

    const terms: I2TermData[] = [];
    for (let i = 0; i < termCount; i += 1) {
      const term = cur.readAlignedString();
      if (term.length === 0 && termCount > 1) return null;
      const termType = cur.readI32();
      if (termType < 0 || termType > 32) return null;
      const description = cur.readAlignedString();

      const langArrCount = cur.readI32();
      if (langArrCount < 0 || langArrCount > MAX_LANGUAGES) return null;
      const languages: string[] = [];
      for (let j = 0; j < langArrCount; j += 1) {
        languages.push(cur.readAlignedString());
      }
      const flags = cur.readByteArray();
      let languagesTouch: string[] = [];
      if (withTouchArray) {
        const touchCount = cur.readI32();
        if (touchCount < 0 || touchCount > MAX_LANGUAGES) return null;
        if (touchCount !== 0 && touchCount !== langArrCount) return null;
        for (let j = 0; j < touchCount; j += 1) {
          languagesTouch.push(cur.readAlignedString());
        }
      }
      terms.push({ term, termType, description, languages, flags, languagesTouch });
    }

    const langCount = cur.readI32();
    if (langCount < 0 || langCount > MAX_LANGUAGES) return null;
    if (langCount === 0 && termCount === 0) return null;
    if (termCount > 0 && langCount === 0) return null;

    const languages: I2LanguageData[] = [];
    for (let i = 0; i < langCount; i += 1) {
      const name = cur.readAlignedString();
      const code = cur.readAlignedString();
      const flags = cur.readI32();
      if (!name || name.length > 128 || code.length > 32 || flags < 0 || flags > 1024) {
        return null;
      }
      if (!/^[\p{L}\p{N}\s()\-_.,/']+$/u.test(name)) return null;
      if (code && !/^[a-zA-Z0-9\-_]+$/.test(code)) return null;
      languages.push({ name, code, flags });
    }

    // Consistency check: when terms exist, language count must exactly match term slot count
    if (termCount > 0 && langCount > 0) {
      const mismatched = terms.filter((t) => t.languages.length !== langCount && t.languages.length !== 0).length;
      if (mismatched > 0) return null;
    }

    return { terms, languages, endOffset: cur.pos };
  } catch {
    return null;
  }
}

/**
 * Parses a stripped binary MonoBehaviour payload (when TypeTree is absent) looking
 * for the canonical Unity I2 Localization `mTerms[]` + `mLanguages[]` layout.
 *
 * Standard MonoBehaviour prefix layout (Unity 5–6):
 * - PPtr<GameObject> m_GameObject (12 bytes: int32 fileID + int64 pathID)
 * - uint8 m_Enabled + 3-byte align (4 bytes)
 * - PPtr<MonoScript> m_Script (12 bytes: int32 fileID + int64 pathID)
 * - aligned string m_Name
 * Followed by LanguageSourceData fields (`mTerms`, `mLanguages`, and trailing metadata).
 */
export function parseI2FromCanonicalBinary(params: {
  objBytes: Uint8Array;
  pathId: string;
  sourceFile: string;
  littleEndian?: boolean;
  scriptMatch?: boolean;
}): I2LanguageSource | null {
  const littleEndian = params.littleEndian ?? true;
  const bytes = params.objBytes;
  if (bytes.length < 36) return null;

  let objectName = 'I2Languages';
  let afterNameOffset = 28;
  try {
    const cur = new BinaryCursor(bytes, littleEndian);
    cur.readI32(); // m_GameObject.fileID
    cur.readI64(); // m_GameObject.pathID
    cur.readU8(); // m_Enabled
    cur.align(4);
    cur.readI32(); // m_Script.fileID
    cur.readI64(); // m_Script.pathID
    objectName = cur.readAlignedString() || 'I2Languages';
    afterNameOffset = cur.pos;
  } catch {
    return null;
  }

  // Only perform structural scan if script matched or object looks like I2Languages
  const nameLooksI2 = /i2|languagesource|localization/i.test(objectName);
  if (!params.scriptMatch && !nameLooksI2) {
    return null;
  }

  // Try direct offset after m_Name first, then bounded scan across small header fields
  // (e.g. UserAgreements, GoogleUpdateFrequency, GoogleInApps, etc.) up to +256 bytes.
  const maxProbeOffset = Math.min(bytes.length - 8, afterNameOffset + 256);
  for (let probe = afterNameOffset; probe <= maxProbeOffset; probe += 4) {
    for (const withTouch of [true, false]) {
      const parsed = tryReadCanonicalI2TermsAndLanguages(bytes, probe, littleEndian, withTouch);
      if (parsed && (parsed.terms.length > 0 || parsed.languages.length > 0)) {
        const rawHeaderBytes = bytes.slice(0, probe);
        const rawSuffixBytes = bytes.slice(parsed.endOffset);
        return {
          objectName,
          pathId: params.pathId,
          sourceFile: params.sourceFile,
          parseMode: 'canonical_binary',
          schemaVariant: probe > afterNameOffset ? 'language_source_asset_nested' : 'language_source_root',
          versionHint: withTouch
            ? 'I2.Loc v2.8.x (canonical binary with Languages_Touch)'
            : 'I2.Loc v2.7/v2.8+ (canonical binary without Languages_Touch)',
          hasTouchArray: withTouch,
          terms: parsed.terms,
          languages: parsed.languages,
          rawHeaderBytes,
          rawSuffixBytes,
          littleEndian,
          hasAssetsReferences: rawSuffixBytes.length >= 16,
          warnings: [],
        };
      }
    }
  }

  return null;
}

/**
 * Parses an I2 Localization exported CSV table (`Key,Type,Desc,English,...`).
 */
export function parseI2Csv(content: string, sourceFile: string): I2LanguageSource | null {
  const rows = parseCsvRows(content);
  if (rows.length < 2) return null;
  const header = rows[0].map((h) => h.trim());
  const keyIdx = header.findIndex((h) => h.toLowerCase() === 'key');
  const typeIdx = header.findIndex((h) => h.toLowerCase() === 'type');
  const descIdx = header.findIndex((h) => h.toLowerCase() === 'desc' || h.toLowerCase() === 'description');
  if (keyIdx !== 0 || typeIdx !== 1) return null;

  const langStartIdx = descIdx === 2 ? 3 : 2;
  const langHeaders = header.slice(langStartIdx).filter(Boolean);
  if (langHeaders.length === 0) return null;

  const languages: I2LanguageData[] = langHeaders.map((h) => {
    const m = h.match(/^(.+?)\s*\[([^\]]+)\]$/);
    if (m) return { name: m[1].trim(), code: m[2].trim(), flags: 0 };
    const lower = h.toLowerCase();
    const code =
      lower === 'english' ? 'en'
      : lower === 'georgian' ? 'ka'
      : lower === 'russian' ? 'ru'
      : lower === 'french' ? 'fr'
      : lower === 'german' ? 'de'
      : lower === 'spanish' ? 'es'
      : '';
    return { name: h, code, flags: 0 };
  });

  const terms: I2TermData[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const termKey = (r[keyIdx] ?? '').trim();
    if (!termKey) continue;
    const typeStr = (r[typeIdx] ?? 'Text').trim().toLowerCase();
    const termType = typeStr === 'text' ? 0 : typeStr === 'font' ? 1 : typeStr === 'texture' ? 2 : typeStr === 'audioclip' ? 3 : typeStr === 'gameobject' ? 4 : typeStr === 'sprite' ? 5 : 0;
    const description = descIdx >= 0 ? (r[descIdx] ?? '') : '';
    const langVals = langHeaders.map((_, idx) => r[langStartIdx + idx] ?? '');
    terms.push({
      term: termKey,
      termType,
      description,
      languages: langVals,
      flags: new Array(langVals.length).fill(0),
      languagesTouch: [],
    });
  }

  return {
    objectName: sourceFile,
    pathId: '0',
    sourceFile,
    parseMode: 'csv',
    schemaVariant: 'i2_csv',
    versionHint: 'I2.Loc CSV export',
    hasTouchArray: false,
    terms,
    languages,
    hasAssetsReferences: false,
    warnings: [],
  };
}

/**
 * Finds the best source language column index (prefers English, then index 0).
 */
export function resolveI2SourceLanguageIndex(source: I2LanguageSource): number {
  const byCode = source.languages.findIndex((l) => /^en([-_]|$)/i.test(l.code));
  if (byCode >= 0) return byCode;
  const byName = source.languages.findIndex((l) => /^english/i.test(l.name));
  if (byName >= 0) return byName;
  return source.languages.length > 0 ? 0 : -1;
}

/**
 * Finds an existing Georgian language index if already present.
 */
export function findI2GeorgianLanguageIndex(source: I2LanguageSource): number {
  return source.languages.findIndex(
    (l) => /^ka([-_]|$)/i.test(l.code) || /georgian|ქართულ/i.test(l.name),
  );
}

/**
 * Extracts all text-bearing terms with stable identities preserving duplicate visible text.
 */
export function extractI2Entries(source: I2LanguageSource): I2ExtractedEntry[] {
  const srcIdx = resolveI2SourceLanguageIndex(source);
  if (srcIdx < 0) return [];
  const srcLocale = source.languages[srcIdx]?.code || source.languages[srcIdx]?.name || 'en';
  const kaIdx = findI2GeorgianLanguageIndex(source);

  const out: I2ExtractedEntry[] = [];
  for (const t of source.terms) {
    // TermType 0 = Text; skip Font/Texture/AudioClip/GameObject/Sprite asset references
    if (t.termType !== 0) continue;
    const sourceText = t.languages[srcIdx] ?? '';
    if (!sourceText.trim()) continue;
    const existingGeorgian = kaIdx >= 0 ? (t.languages[kaIdx] ?? '') : '';
    const slashIdx = t.term.indexOf('/');
    const category = slashIdx > 0 ? t.term.slice(0, slashIdx) : 'General';
    out.push({
      stableId: `${source.sourceFile}::pathId=${source.pathId}::i2::${t.term}::${t.termType}`,
      sourceFile: source.sourceFile,
      pathId: source.pathId,
      objectName: source.objectName,
      termKey: t.term,
      termType: t.termType,
      description: t.description,
      sourceLocale: srcLocale,
      sourceText,
      existingGeorgian,
      category,
    });
  }
  return out;
}

/**
 * Applies Georgian translations keyed by `termKey` (or `stableId`) into an `I2LanguageSource`
 * without altering any existing language text, term keys, flags, or unknown fields.
 * Adds a Georgian (`Name: "Georgian"`, `Code: "ka"`) language slot if not already present.
 */
export function applyI2Translations(
  source: I2LanguageSource,
  translationsByTermKey: Record<string, string>,
  options?: { targetLanguageName?: string; targetLanguageCode?: string },
): { updatedSource: I2LanguageSource; appliedCount: number; targetIndex: number } {
  const targetName = options?.targetLanguageName ?? 'Georgian';
  const targetCode = options?.targetLanguageCode ?? 'ka';

  const nextLanguages: I2LanguageData[] = source.languages.map((l) => ({
    ...l,
    extraFields: l.extraFields ? { ...l.extraFields } : undefined,
  }));

  let targetIndex = findI2GeorgianLanguageIndex(source);
  if (targetIndex < 0) {
    targetIndex = nextLanguages.length;
    nextLanguages.push({ name: targetName, code: targetCode, flags: 0 });
  }

  let appliedCount = 0;
  const nextTerms: I2TermData[] = source.terms.map((t) => {
    const langs = [...t.languages];
    const flags = [...t.flags];
    const touch = [...t.languagesTouch];
    while (langs.length < nextLanguages.length) langs.push('');
    while (flags.length < nextLanguages.length) flags.push(0);
    if (source.hasTouchArray) {
      while (touch.length < nextLanguages.length) touch.push('');
    }

    const stableId = `${source.sourceFile}::pathId=${source.pathId}::i2::${t.term}::${t.termType}`;
    const candidate = translationsByTermKey[stableId] ?? translationsByTermKey[t.term];
    if (candidate !== undefined && candidate.length > 0 && t.termType === 0) {
      langs[targetIndex] = candidate;
      appliedCount += 1;
    }

    return {
      ...t,
      languages: langs,
      flags,
      languagesTouch: touch,
      extraFields: t.extraFields ? { ...t.extraFields } : undefined,
    };
  });

  // Also mirror updated terms/languages back into decodedRoot if TypeTree mode
  let nextDecodedRoot = source.decodedRoot;
  if (source.parseMode === 'type_tree' && source.decodedRoot) {
    nextDecodedRoot = structuredCloneUnityObject(source.decodedRoot);
    const nested = nextDecodedRoot.mSource;
    const targetObj =
      nested && typeof nested === 'object' && !Array.isArray(nested) && !(nested instanceof Uint8Array)
        ? (nested as { [key: string]: UnityValue })
        : nextDecodedRoot;

    targetObj.mLanguages = nextLanguages.map((l) => ({
      ...(l.extraFields ?? {}),
      Name: l.name,
      Code: l.code,
      Flags: l.flags,
    }));
    targetObj.mTerms = nextTerms.map((t) => {
      const obj: { [key: string]: UnityValue } = {
        ...(t.extraFields ?? {}),
        Term: t.term,
        TermType: t.termType,
        Description: t.description,
        Languages: t.languages,
        Flags: Uint8Array.from(t.flags.map((f) => f & 0xff)),
      };
      if (source.hasTouchArray) {
        obj.Languages_Touch = t.languagesTouch;
      }
      return obj;
    });
  }

  return {
    updatedSource: {
      ...source,
      languages: nextLanguages,
      terms: nextTerms,
      decodedRoot: nextDecodedRoot,
    },
    appliedCount,
    targetIndex,
  };
}

/**
 * Rebuilds an `I2LanguageSource` back to binary MonoBehaviour bytes (preserving header,
 * script reference, TypeTree structure, unknown fields, and trailing metadata).
 */
export function rebuildI2Binary(source: I2LanguageSource): Uint8Array {
  if (source.parseMode === 'type_tree' && source.typeTree && source.decodedRoot) {
    return writeObjectByTypeTree(
      source.decodedRoot,
      source.typeTree,
      source.littleEndian ?? true,
      source.trailingBytes,
    );
  }
  if (source.parseMode === 'canonical_binary' && source.rawHeaderBytes) {
    const b = new BinaryBuilder(source.littleEndian ?? true);
    b.writeBytes(source.rawHeaderBytes);
    b.writeI32(source.terms.length);
    for (const t of source.terms) {
      b.writeAlignedString(t.term);
      b.writeI32(t.termType);
      b.writeAlignedString(t.description);
      b.writeI32(t.languages.length);
      for (const l of t.languages) b.writeAlignedString(l);
      b.writeByteArray(t.flags);
      if (source.hasTouchArray) {
        b.writeI32(t.languagesTouch.length);
        for (const lt of t.languagesTouch) b.writeAlignedString(lt);
      }
    }
    b.writeI32(source.languages.length);
    for (const l of source.languages) {
      b.writeAlignedString(l.name);
      b.writeAlignedString(l.code);
      b.writeI32(l.flags);
    }
    if (source.rawSuffixBytes && source.rawSuffixBytes.length > 0) {
      b.writeBytes(source.rawSuffixBytes);
    }
    return b.toUint8Array();
  }
  throw new Error(`Cannot rebuild I2 source "${source.objectName}" in parseMode="${source.parseMode}" as binary.`);
}

/**
 * Serializes an `I2LanguageSource` back to I2-compatible UTF-8 CSV format.
 */
export function serializeI2Csv(source: I2LanguageSource): string {
  const esc = (v: string): string =>
    /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  const typeLabel = (t: number): string =>
    t === 0 ? 'Text' : t === 1 ? 'Font' : t === 2 ? 'Texture' : t === 3 ? 'AudioClip' : t === 4 ? 'GameObject' : t === 5 ? 'Sprite' : 'Text';

  const header = [
    'Key',
    'Type',
    'Desc',
    ...source.languages.map((l) => (l.code ? `${l.name} [${l.code}]` : l.name)),
  ];
  const lines = [header.map(esc).join(',')];
  for (const t of source.terms) {
    const row = [
      t.term,
      typeLabel(t.termType),
      t.description,
      ...source.languages.map((_, idx) => t.languages[idx] ?? ''),
    ];
    lines.push(row.map(esc).join(','));
  }
  return lines.join('\n') + '\n';
}

/**
 * Helper to build a synthetic canonical binary I2 MonoBehaviour payload for tests.
 */
export function buildSyntheticI2Binary(params: {
  objectName?: string;
  languages: I2LanguageData[];
  terms: I2TermData[];
  withTouchArray?: boolean;
  nestedPrefixStub?: boolean;
  suffixBytes?: Uint8Array;
  littleEndian?: boolean;
}): Uint8Array {
  const b = new BinaryBuilder(params.littleEndian ?? true);
  // PPtr<GameObject> (fileID=0, pathID=0)
  b.writeI32(0);
  b.writeI32(0);
  b.writeI32(0);
  // m_Enabled = 1 + align
  b.writeU8(1);
  b.align(4);
  // PPtr<MonoScript> (fileID=1, pathID=999)
  b.writeI32(1);
  b.writeI32(999);
  b.writeI32(0);
  // m_Name
  b.writeAlignedString(params.objectName ?? 'I2Languages');
  if (params.nestedPrefixStub) {
    // UserAgreements = false + align, GoogleUpdateFrequency = 0, GoogleInApps = 0
    b.writeI32(0);
    b.writeI32(0);
  }
  b.writeI32(params.terms.length);
  for (const t of params.terms) {
    b.writeAlignedString(t.term);
    b.writeI32(t.termType);
    b.writeAlignedString(t.description);
    b.writeI32(t.languages.length);
    for (const l of t.languages) b.writeAlignedString(l);
    b.writeByteArray(t.flags);
    if (params.withTouchArray) {
      b.writeI32(t.languagesTouch.length);
      for (const lt of t.languagesTouch) b.writeAlignedString(lt);
    }
  }
  b.writeI32(params.languages.length);
  for (const l of params.languages) {
    b.writeAlignedString(l.name);
    b.writeAlignedString(l.code);
    b.writeI32(l.flags);
  }
  if (params.suffixBytes && params.suffixBytes.length > 0) {
    b.writeBytes(params.suffixBytes);
  } else {
    // CaseInsensitiveTerms = 0, OnMissingTranslation = 1, mTerm_AppName = ""
    b.writeI32(0);
    b.writeI32(1);
    b.writeAlignedString('');
  }
  return b.toUint8Array();
}

function structuredCloneUnityObject(obj: { [key: string]: UnityValue }): { [key: string]: UnityValue } {
  const cloneVal = (v: UnityValue): UnityValue => {
    if (v instanceof Uint8Array) return v.slice();
    if (Array.isArray(v)) return v.map(cloneVal);
    if (v && typeof v === 'object') {
      const out: { [key: string]: UnityValue } = {};
      for (const [k, val] of Object.entries(v)) out[k] = cloneVal(val);
      return out;
    }
    return v;
  };
  return cloneVal(obj) as { [key: string]: UnityValue };
}

function parseCsvRows(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
