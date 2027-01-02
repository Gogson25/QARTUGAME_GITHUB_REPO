/**
 * Generic Unity MonoBehaviour extractor, lossless field patcher, Mono ECMA-335
 * assembly metadata reader, and IL2CPP `global-metadata.dat` read-only inspector.
 *
 * Security & Integrity:
 * - Never executes game DLLs or scripts.
 * - Never modifies Mono DLLs, IL2CPP GameAssembly.dll, or global-metadata.dat.
 * - Bounds all table counts, section offsets, and string lengths against malformed input.
 * - Preserves all unknown fields, booleans, floats, enums, PPtrs, and arrays losslessly
 *   during TypeTree-backed MonoBehaviour string updates.
 */

import {
  readObjectByTypeTree,
  type UnityTypeTree,
  type UnityValue,
  writeObjectByTypeTree,
} from './unityTypeTree.js';
import { inspectUnityTextQuality } from './unityLocalization.js';

const textDecoder = new TextDecoder('utf-8', { fatal: false });

export interface MonoAssemblyClassInfo {
  namespace: string;
  name: string;
  fullName: string;
  fields: string[];
  looksLikeLocalization: boolean;
}

export interface MonoAssemblyMetadataSummary {
  assemblyName: string;
  valid: boolean;
  runtimeVersion?: string;
  typeCount: number;
  localizationClasses: MonoAssemblyClassInfo[];
  compilerGeneratedSkipped?: number;
  warnings: string[];
}

export interface Il2CppMetadataSummary {
  valid: boolean;
  version: number;
  stringLiteralCount: number;
  typeDefinitionCount: number;
  fieldCount: number;
  sampleLocalizationTypes: string[];
  warnings: string[];
}

export type UnityTextCandidateClassification = 'player_facing' | 'uncertain' | 'technical';

export interface MonoBehaviourTextEntry {
  stableId: string;
  sourceFile: string;
  pathId: string;
  objectName: string;
  scriptClassName: string;
  /** JSON-pointer-like path inside decoded object (e.g. `m_Entries[0].value`, `m_Subtitle`) */
  fieldPath: string;
  /** Logical key when found inside a key/value pair or dictionary entry */
  logicalKey?: string;
  /** Optional speaker/character context linked from sibling fields in dialogue structs */
  speaker?: string;
  text: string;
  classification: UnityTextCandidateClassification;
  classificationReason: string;
}

// ============================================================================
// 1. PURE-TS ECMA-335 PE/CLI METADATA READER (Mono Managed Assemblies)
// ============================================================================

interface PeSection {
  virtualAddress: number;
  virtualSize: number;
  rawOffset: number;
  rawSize: number;
}

function rvaToOffset(rva: number, sections: PeSection[]): number {
  for (const s of sections) {
    if (rva >= s.virtualAddress && rva < s.virtualAddress + Math.max(s.virtualSize, s.rawSize)) {
      return s.rawOffset + (rva - s.virtualAddress);
    }
  }
  return -1;
}

function readCStringHeap(bytes: Uint8Array, heapStart: number, heapSize: number, offset: number): string {
  if (offset < 0 || offset >= heapSize || heapStart + offset >= bytes.length) return '';
  const start = heapStart + offset;
  let end = start;
  const maxEnd = Math.min(bytes.length, heapStart + heapSize, start + 512);
  while (end < maxEnd && bytes[end] !== 0) end += 1;
  return textDecoder.decode(bytes.subarray(start, end));
}

/**
 * Inspects a compiled Mono .NET assembly (.dll) read-only to extract TypeDef names,
 * namespaces, and Field lists — highlighting localization-related classes (I2, Lean,
 * Dialogue System, Fungus, Polyglot, custom *Localization* / *Language* / *Dialogue* types).
 */
export function inspectMonoAssemblyMetadata(
  bytes: Uint8Array,
  assemblyName = 'Assembly-CSharp.dll',
): MonoAssemblyMetadataSummary {
  const warnings: string[] = [];
  if (bytes.length < 128 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) {
    return { assemblyName, valid: false, typeCount: 0, localizationClasses: [], warnings: ['Not a valid PE/CLI DLL (missing MZ header).'] };
  }

  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const peOffset = view.getUint32(0x3c, true);
    if (peOffset + 24 > bytes.length || view.getUint32(peOffset, true) !== 0x00004550) {
      return { assemblyName, valid: false, typeCount: 0, localizationClasses: [], warnings: ['Invalid PE signature.'] };
    }

    const numSections = view.getUint16(peOffset + 6, true);
    const optHeaderSize = view.getUint16(peOffset + 20, true);
    const optStart = peOffset + 24;
    if (optStart + optHeaderSize > bytes.length) {
      return { assemblyName, valid: false, typeCount: 0, localizationClasses: [], warnings: ['Truncated PE optional header.'] };
    }
    const peMagic = view.getUint16(optStart, true);
    const clrDirOffset = optStart + (peMagic === 0x20b ? 112 + 14 * 8 : 96 + 14 * 8);
    if (clrDirOffset + 8 > bytes.length) {
      return { assemblyName, valid: false, typeCount: 0, localizationClasses: [], warnings: ['No CLR data directory present.'] };
    }
    const clrRva = view.getUint32(clrDirOffset, true);
    if (clrRva === 0) {
      return { assemblyName, valid: false, typeCount: 0, localizationClasses: [], warnings: ['PE file is native (no CLR metadata).'] };
    }

    const secStart = optStart + optHeaderSize;
    const sections: PeSection[] = [];
    for (let i = 0; i < numSections; i += 1) {
      const o = secStart + i * 40;
      if (o + 40 > bytes.length) break;
      sections.push({
        virtualSize: view.getUint32(o + 8, true),
        virtualAddress: view.getUint32(o + 12, true),
        rawSize: view.getUint32(o + 16, true),
        rawOffset: view.getUint32(o + 20, true),
      });
    }

    const clrOff = rvaToOffset(clrRva, sections);
    if (clrOff < 0 || clrOff + 16 > bytes.length) {
      return { assemblyName, valid: false, typeCount: 0, localizationClasses: [], warnings: ['Invalid CLR header RVA.'] };
    }
    const metaRva = view.getUint32(clrOff + 8, true);
    const metaOff = rvaToOffset(metaRva, sections);
    if (metaOff < 0 || metaOff + 16 > bytes.length || view.getUint32(metaOff, true) !== 0x424a5342) {
      return { assemblyName, valid: false, typeCount: 0, localizationClasses: [], warnings: ['Missing BSJB CLR metadata signature.'] };
    }

    const verLen = view.getUint32(metaOff + 12, true);
    const runtimeVersion = textDecoder.decode(bytes.subarray(metaOff + 16, Math.min(bytes.length, metaOff + 16 + verLen))).replace(/\0+$/, '');
    const streamsHeaderOff = metaOff + 16 + ((verLen + 3) & ~3);
    const numStreams = view.getUint16(streamsHeaderOff + 2, true);

    let pos = streamsHeaderOff + 4;
    let tablesOff = -1;
    let stringsOff = -1;
    let stringsSize = 0;
    for (let i = 0; i < numStreams; i += 1) {
      if (pos + 8 > bytes.length) break;
      const sOff = view.getUint32(pos, true);
      const sSize = view.getUint32(pos + 4, true);
      pos += 8;
      let nameEnd = pos;
      while (nameEnd < bytes.length && bytes[nameEnd] !== 0) nameEnd += 1;
      const sName = textDecoder.decode(bytes.subarray(pos, nameEnd));
      pos = metaOff + 0 + (((nameEnd - metaOff + 1) + 3) & ~3);
      if (sName === '#~' || sName === '#-') {
        tablesOff = metaOff + sOff;
      } else if (sName === '#Strings') {
        stringsOff = metaOff + sOff;
        stringsSize = sSize;
      }
    }

    if (tablesOff < 0 || stringsOff < 0 || tablesOff + 24 > bytes.length) {
      return { assemblyName, valid: true, runtimeVersion, typeCount: 0, localizationClasses: [], warnings: ['CLR metadata streams #~ or #Strings missing.'] };
    }

    const heapSizes = bytes[tablesOff + 6];
    const strIdxSize = (heapSizes & 0x01) !== 0 ? 4 : 2;
    const guidIdxSize = (heapSizes & 0x02) !== 0 ? 4 : 2;
    const blobIdxSize = (heapSizes & 0x04) !== 0 ? 4 : 2;
    const validMask = view.getBigUint64(tablesOff + 8, true);

    let tPos = tablesOff + 24;
    const rowCounts = new Array<number>(64).fill(0);
    for (let bit = 0; bit < 64; bit += 1) {
      if ((validMask & (1n << BigInt(bit))) !== 0n) {
        if (tPos + 4 > bytes.length) break;
        rowCounts[bit] = view.getUint32(tPos, true);
        tPos += 4;
      }
    }

    const idxSize = (tableBit: number): number => (rowCounts[tableBit] >= 65536 ? 4 : 2);
    const codedIdxSize = (tables: number[], tagBits: number): number => {
      const maxRows = Math.max(...tables.map((t) => rowCounts[t] ?? 0));
      return maxRows < (1 << (16 - tagBits)) ? 2 : 4;
    };

    const readIdx = (off: number, sz: number): number =>
      sz === 4 ? view.getUint32(off, true) : view.getUint16(off, true);

    // Table 0: Module, Table 1: TypeRef, Table 2: TypeDef, Table 4: Field
    const modRowSize = 2 + strIdxSize + guidIdxSize * 3;
    const resolutionScopeSz = codedIdxSize([0, 0x1a, 0x23, 1], 2);
    const typeRefRowSize = resolutionScopeSz + strIdxSize * 2;
    const typeDefOrRefSz = codedIdxSize([2, 1, 0x1b], 2);
    const fieldIdxSz = idxSize(4);
    const methodIdxSz = idxSize(6);
    const typeDefRowSize = 4 + strIdxSize * 2 + typeDefOrRefSz + fieldIdxSz + methodIdxSz;
    const fieldRowSize = 2 + strIdxSize + blobIdxSize;

    const typeDefStart = tPos + rowCounts[0] * modRowSize + rowCounts[1] * typeRefRowSize;
    const typeDefCount = rowCounts[2];
    const fieldStart = typeDefStart + typeDefCount * typeDefRowSize;
    const fieldCount = rowCounts[4];

    const safeTypeCount = Math.min(typeDefCount, 100_000);
    const localizationClasses: MonoAssemblyClassInfo[] = [];
    let compilerGeneratedSkipped = 0;

    for (let i = 0; i < safeTypeCount; i += 1) {
      const rOff = typeDefStart + i * typeDefRowSize;
      if (rOff + typeDefRowSize > bytes.length) break;
      const nameIdx = readIdx(rOff + 4, strIdxSize);
      const nsIdx = readIdx(rOff + 4 + strIdxSize, strIdxSize);
      const fieldList = readIdx(rOff + 4 + strIdxSize * 2 + typeDefOrRefSz, fieldIdxSz);
      const nextFieldList =
        i + 1 < safeTypeCount
          ? readIdx(rOff + typeDefRowSize + 4 + strIdxSize * 2 + typeDefOrRefSz, fieldIdxSz)
          : fieldCount + 1;

      const name = readCStringHeap(bytes, stringsOff, stringsSize, nameIdx);
      const namespace = readCStringHeap(bytes, stringsOff, stringsSize, nsIdx);
      const fullName = namespace ? `${namespace}.${name}` : name;

      const isCompilerGenerated = isCompilerGeneratedClrTypeName(name);
      const looksLikeLocalization =
        /(i2\.loc|languagesource|localiz|translation|languagedb|languagemanager|languagedata|stringtable|dialogue|subtitle|caption|smartlocalization|lean\.localization|polyglot|fungus|pixelcrushers|yarn)/i.test(
          fullName,
        );

      if (looksLikeLocalization) {
        if (isCompilerGenerated) {
          compilerGeneratedSkipped += 1;
          continue;
        }
        const fields: string[] = [];
        const fStart = Math.max(1, fieldList);
        const fEnd = Math.min(fieldCount + 1, nextFieldList);
        for (let f = fStart; f < fEnd && fields.length < 128; f += 1) {
          const fOff = fieldStart + (f - 1) * fieldRowSize;
          if (fOff + fieldRowSize > bytes.length) break;
          const fNameIdx = readIdx(fOff + 2, strIdxSize);
          const fName = readCStringHeap(bytes, stringsOff, stringsSize, fNameIdx);
          if (fName) fields.push(fName);
        }
        localizationClasses.push({ namespace, name, fullName, fields, looksLikeLocalization: true });
      }
    }

    return {
      assemblyName,
      valid: true,
      runtimeVersion,
      typeCount: typeDefCount,
      localizationClasses,
      compilerGeneratedSkipped,
      warnings,
    };
  } catch (err) {
    warnings.push(`Failed parsing Mono assembly metadata: ${err instanceof Error ? err.message : String(err)}`);
    return { assemblyName, valid: false, typeCount: 0, localizationClasses: [], warnings };
  }
}

function isCompilerGeneratedClrTypeName(name: string): boolean {
  if (!name) return true;
  if (name.startsWith('<')) return true;
  if (name.includes('<>')) return true;
  if (name.includes('__DisplayClass')) return true;
  if (name.includes('__AnonymousType')) return true;
  if (/\bd__\d+$/.test(name)) return true;
  if (name.startsWith('__StaticArrayInitTypeSize')) return true;
  return false;
}

// ============================================================================
// 2. PURE-TS IL2CPP global-metadata.dat READ-ONLY INSPECTOR (v24–v31+)
// ============================================================================

const IL2CPP_METADATA_MAGIC = 0xfab11baf;

/**
 * Inspects Unity IL2CPP `global-metadata.dat` header and string table strictly read-only
 * to confirm version, type count, and discovered localization type names.
 */
export function inspectIl2CppGlobalMetadata(bytes: Uint8Array): Il2CppMetadataSummary {
  const warnings: string[] = [];
  if (bytes.length < 256) {
    return {
      valid: false,
      version: 0,
      stringLiteralCount: 0,
      typeDefinitionCount: 0,
      fieldCount: 0,
      sampleLocalizationTypes: [],
      warnings: ['global-metadata.dat is too small to contain a valid header.'],
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== IL2CPP_METADATA_MAGIC) {
    return {
      valid: false,
      version: 0,
      stringLiteralCount: 0,
      typeDefinitionCount: 0,
      fieldCount: 0,
      sampleLocalizationTypes: [],
      warnings: [`Unrecognized IL2CPP metadata magic (0x${magic.toString(16)}) — file may be encrypted or obfuscated.`],
    };
  }

  const version = view.getInt32(4, true);
  const stringLiteralOffset = view.getInt32(8, true);
  const stringLiteralCountBytes = view.getInt32(12, true);
  const stringOffset = view.getInt32(24, true);
  const stringCountBytes = view.getInt32(28, true);

  // Bounded header scan for localization framework identifiers in the IL2CPP string heap
  const sampleLocalizationTypes: string[] = [];
  if (stringOffset >= 0 && stringCountBytes > 0 && stringOffset + stringCountBytes <= bytes.length) {
    const scanLimit = Math.min(stringCountBytes, 8 * 1024 * 1024);
    const heapText = textDecoder.decode(bytes.subarray(stringOffset, stringOffset + scanLimit));
    const patterns = [
      'I2.Loc',
      'LanguageSourceAsset',
      'LanguageSourceData',
      'UnityEngine.Localization',
      'StringTable',
      'SharedTableData',
      'Lean.Localization',
      'SmartLocalization',
      'Polyglot',
      'PixelCrushers.DialogueSystem',
      'Fungus',
      'Yarn',
      'TMP_FontAsset',
      'TextMeshProUGUI',
    ];
    for (const pat of patterns) {
      if (heapText.includes(pat)) sampleLocalizationTypes.push(pat);
    }
  } else {
    warnings.push('IL2CPP string heap offsets exceed file bounds.');
  }

  // Approximate entry counts cleanly using version-standard header slots
  // In v24–v31+, header starts with magic(4), version(4), stringLiteralOffset(4), stringLiteralSize(4),
  // stringLiteralDataOffset(4), stringLiteralDataSize(4), stringOffset(4), stringSize(4), ...
  const stringLiteralCount =
    stringLiteralOffset >= 0 && stringLiteralCountBytes > 0 && stringLiteralOffset + stringLiteralCountBytes <= bytes.length
      ? Math.floor(stringLiteralCountBytes / 8)
      : 0;
  let typeDefinitionCount = 0;
  let fieldCount = 0;
  if (bytes.length >= 176) {
    // Field definitions size sits at 0x84, typeDefinitions size at 0xa4 across v24–v31.
    // Struct sizes: field=12 bytes, typeDefinition=88 bytes (v27+) / 92 bytes (v24–v26).
    const fieldOff = view.getInt32(0x80, true);
    const fieldSize = view.getInt32(0x84, true);
    const typeOff = view.getInt32(0xa0, true);
    const typeSize = view.getInt32(0xa4, true);
    if (fieldOff >= 0 && fieldSize > 0 && fieldOff + fieldSize <= bytes.length) {
      fieldCount = Math.floor(fieldSize / 12);
    }
    if (typeOff >= 0 && typeSize > 0 && typeOff + typeSize <= bytes.length) {
      const structSize = version >= 27 ? 88 : 92;
      typeDefinitionCount = Math.floor(typeSize / structSize);
    }
  }

  warnings.push(
    'IL2CPP metadata inspected read-only (structural discovery only — not extracted player-facing text; GameAssembly.dll is never modified).',
  );

  return {
    valid: true,
    version,
    stringLiteralCount,
    typeDefinitionCount,
    fieldCount,
    sampleLocalizationTypes,
    warnings,
  };
}

// ============================================================================
// 3. SMART PLAYER-FACING TEXT CANDIDATE CLASSIFIER
// ============================================================================

const TECHNICAL_FIELD_NAMES = /^(m_name|m_script|m_gameobject|m_editorclassidentifier|guid|uuid|hash|checksum|url|uri|path|filepath|assetpath|shader|material|texture|sprite|prefab|scene|layer|tag|sortinglayer|animator|clip|sound|audio|bank|event|id|key|term|code|locale|languagecode|fontname|familyname|stylename|version|format|encoding|regex|pattern|class|namespace|assembly)$/i;
const PLAYER_FIELD_NAMES = /(text|title|label|caption|subtitle|dialogue|dialog|message|desc|description|tooltip|hint|tip|prompt|objective|quest|name|display|body|content|summary|header|button|option|choice|line|speech|notification|alert|warning|error|translation|localized|value)/i;

export function classifyMonoBehaviourTextCandidate(
  fieldPath: string,
  text: string,
  scriptClassName = '',
): { classification: UnityTextCandidateClassification; reason: string } {
  const trimmed = text.trim();
  if (!trimmed) return { classification: 'technical', reason: 'Empty string.' };

  const lastSegment = fieldPath.split(/[.[\]]+/).filter(Boolean).pop() ?? '';
  if (TECHNICAL_FIELD_NAMES.test(lastSegment)) {
    return { classification: 'technical', reason: `Field "${lastSegment}" is a technical identifier.` };
  }
  const quality = inspectUnityTextQuality(trimmed);
  if (!quality.usable) {
    return { classification: 'technical', reason: quality.reason ?? 'Rejected by text-quality check.' };
  }
  // Reject raw embedded JSON/XML document blobs stored in a generic string field
  if (
    trimmed.length >= 120 &&
    ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']')))
  ) {
    return { classification: 'technical', reason: 'Looks like a raw serialized JSON blob rather than plain dialogue.' };
  }
  // File paths, URLs, GUIDs, hex hashes, Unity asset paths
  if (/^(https?:\/\/|Assets\/|Packages\/|Resources\/|StreamingAssets\/)/i.test(trimmed)) {
    return { classification: 'technical', reason: 'Looks like a resource path or URL.' };
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return { classification: 'technical', reason: 'Looks like a GUID.' };
  }
  if (/^[0-9a-f]{16,}$/i.test(trimmed)) {
    return { classification: 'technical', reason: 'Looks like a hex hash.' };
  }
  if (/^[\w./\\-]+\.(prefab|asset|unity|png|jpg|dds|wav|ogg|mp3|json|xml|csv|bytes|bundle|shader|mat|ttf|otf)$/i.test(trimmed)) {
    return { classification: 'technical', reason: 'Looks like a filename.' };
  }
  if (/^[A-Z0-9_]{3,}$/.test(trimmed) && !/\s/.test(trimmed)) {
    return { classification: 'technical', reason: 'All-caps constant/key identifier.' };
  }
  if (/^[a-z][a-zA-Z0-9]*([._/][a-zA-Z0-9]+)+$/.test(trimmed) && !/\s/.test(trimmed)) {
    return { classification: 'technical', reason: 'Dot/slash-separated internal identifier.' };
  }

  const isPlayerField = PLAYER_FIELD_NAMES.test(lastSegment) || PLAYER_FIELD_NAMES.test(fieldPath);
  const isLocalizationScript = /(localiz|dialog|subtit|caption|quest|item|ui|menu|story|textmeshpro|tmp_text)/i.test(scriptClassName);
  const hasSentenceSignal = /\s/.test(trimmed) && /[a-zA-Z\u10A0-\u10FF]/.test(trimmed);
  const hasPunctuation = /[.!?…,:;]/.test(trimmed);

  if (isLocalizationScript && (hasSentenceSignal || isPlayerField)) {
    return { classification: 'player_facing', reason: `Localization/UI script "${scriptClassName}" field "${lastSegment}".` };
  }
  if (isPlayerField && (hasSentenceSignal || trimmed.length >= 2)) {
    return { classification: 'player_facing', reason: `Text-bearing field "${lastSegment}".` };
  }
  if (hasSentenceSignal && hasPunctuation && trimmed.length >= 8) {
    return { classification: 'player_facing', reason: 'Natural language sentence detected.' };
  }
  if (hasSentenceSignal) {
    return { classification: 'uncertain', reason: 'Contains spaces/letters but field context is ambiguous; review before translating.' };
  }
  return { classification: 'technical', reason: 'Short token without player-facing field context.' };
}

// ============================================================================
// 4. GENERIC MONOBEHAVIOUR EXTRACTION & LOSSLESS FIELD PATCHING
// ============================================================================

/**
 * Extracts text-bearing candidates (nested objects, lists, arrays, key/value dictionaries)
 * from a TypeTree-decoded Unity MonoBehaviour with stable path-based identities.
 */
export function extractMonoBehaviourTextEntries(params: {
  objBytes: Uint8Array;
  typeTree: UnityTypeTree;
  sourceFile: string;
  pathId: string;
  scriptClassName?: string;
  littleEndian?: boolean;
  includeUncertain?: boolean;
}): { entries: MonoBehaviourTextEntry[]; decoded: { [key: string]: UnityValue }; trailingBytes: Uint8Array } {
  const decodedRes = readObjectByTypeTree(params.objBytes, params.typeTree, params.littleEndian ?? true);
  const root = decodedRes.value;
  const objectName = typeof root.m_Name === 'string' && root.m_Name ? root.m_Name : `MonoBehaviour_${params.pathId}`;
  const scriptClassName = params.scriptClassName || objectName;
  const entries: MonoBehaviourTextEntry[] = [];

  const visit = (val: UnityValue, fieldPath: string, logicalKey?: string, speaker?: string): void => {
    if (typeof val === 'string') {
      const cls = classifyMonoBehaviourTextCandidate(fieldPath, val, scriptClassName);
      if (cls.classification === 'technical') return;
      if (cls.classification === 'uncertain' && params.includeUncertain === false) return;
      entries.push({
        stableId: `${params.sourceFile}::pathId=${params.pathId}::mb::${fieldPath}`,
        sourceFile: params.sourceFile,
        pathId: params.pathId,
        objectName,
        scriptClassName,
        fieldPath,
        logicalKey,
        speaker,
        text: val,
        classification: cls.classification,
        classificationReason: cls.reason,
      });
      return;
    }

    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i += 1) {
        visit(val[i], `${fieldPath}[${i}]`, logicalKey ? `${logicalKey}[${i}]` : undefined, speaker);
      }
      return;
    }

    if (val && typeof val === 'object' && !(val instanceof Uint8Array)) {
      const obj = val as Record<string, UnityValue>;
      // Handle Unity parallel dictionary pattern: { m_Keys: [...], m_Values: [...] } or { keys: [...], values: [...] }
      const skipKeys = new Set<string>();
      const keysArr = Array.isArray(obj.m_Keys) ? obj.m_Keys : Array.isArray(obj.keys) ? obj.keys : null;
      const valsArr = Array.isArray(obj.m_Values) ? obj.m_Values : Array.isArray(obj.values) ? obj.values : null;
      const keysFieldName = Array.isArray(obj.m_Keys) ? 'm_Keys' : 'keys';
      const valsFieldName = Array.isArray(obj.m_Values) ? 'm_Values' : 'values';
      if (keysArr && valsArr && keysArr.length === valsArr.length) {
        skipKeys.add(keysFieldName);
        skipKeys.add(valsFieldName);
        for (let i = 0; i < valsArr.length; i += 1) {
          const k = typeof keysArr[i] === 'string' ? (keysArr[i] as string) : String(keysArr[i] ?? i);
          visit(valsArr[i], `${fieldPath ? `${fieldPath}.` : ''}${valsFieldName}[${i}]`, k, speaker);
        }
      }

      // Handle entry struct with explicit key/id/term + text/value/translation
      const localKey =
        typeof obj.key === 'string' ? obj.key
        : typeof obj.Key === 'string' ? obj.Key
        : typeof obj.id === 'string' ? obj.id
        : typeof obj.term === 'string' ? obj.term
        : typeof obj.Term === 'string' ? obj.Term
        : logicalKey;

      // Capture dialogue speaker / character / actor context for sibling narrative lines
      const speakerRaw =
        typeof obj.speaker === 'string' && obj.speaker.trim() ? obj.speaker.trim()
        : typeof obj.Speaker === 'string' && obj.Speaker.trim() ? obj.Speaker.trim()
        : typeof obj.character === 'string' && obj.character.trim() ? obj.character.trim()
        : typeof obj.actor === 'string' && obj.actor.trim() ? obj.actor.trim()
        : typeof obj.npc === 'string' && obj.npc.trim() ? obj.npc.trim()
        : undefined;
      const localSpeaker = speakerRaw ?? speaker;
      const hasSiblingDialogueText =
        typeof obj.text === 'string' ||
        typeof obj.Text === 'string' ||
        typeof obj.line === 'string' ||
        typeof obj.Line === 'string' ||
        typeof obj.dialogue === 'string' ||
        typeof obj.subtitle === 'string' ||
        typeof obj.caption === 'string' ||
        typeof obj.value === 'string' ||
        typeof obj.Value === 'string';

      for (const [k, v] of Object.entries(obj)) {
        if (skipKeys.has(k)) continue;
        if (k === 'm_GameObject' || k === 'm_Script' || k === 'm_Enabled' || k === 'm_ObjectHideFlags') continue;
        if ((k === 'key' || k === 'Key' || k === 'term' || k === 'Term') && hasSiblingDialogueText) {
          continue; // Keep key untouched; extract only value/text!
        }
        if ((k === 'speaker' || k === 'Speaker' || k === 'character' || k === 'actor' || k === 'npc') && hasSiblingDialogueText) {
          continue; // Preserve speaker as context metadata instead of emitting an isolated identifier row
        }
        const nextPath = fieldPath ? `${fieldPath}.${k}` : k;
        visit(v, nextPath, localKey, localSpeaker);
      }
    }
  };

  visit(root, '');
  return { entries, decoded: root, trailingBytes: decodedRes.trailingBytes };
}

/**
 * Losslessly applies string replacements keyed by `fieldPath` inside a TypeTree-backed
 * MonoBehaviour binary object, leaving every other field (booleans, floats, enums, PPtrs,
 * arrays, unknown fields) completely intact.
 */
export function patchMonoBehaviourByTypeTree(params: {
  objBytes: Uint8Array;
  typeTree: UnityTypeTree;
  replacementsByFieldPath: Record<string, string>;
  littleEndian?: boolean;
}): { bytes: Uint8Array; appliedCount: number } {
  const littleEndian = params.littleEndian ?? true;
  const decoded = readObjectByTypeTree(params.objBytes, params.typeTree, littleEndian);
  const root = decoded.value;
  let appliedCount = 0;

  for (const [fieldPath, newText] of Object.entries(params.replacementsByFieldPath)) {
    const tokens = parseFieldPath(fieldPath);
    if (tokens.length === 0) continue;
    let cur: unknown = root;
    for (let i = 0; i < tokens.length - 1; i += 1) {
      if (cur == null || typeof cur !== 'object') {
        cur = null;
        break;
      }
      cur = (cur as Record<string | number, unknown>)[tokens[i]];
    }
    const last = tokens[tokens.length - 1];
    if (cur != null && typeof cur === 'object' && typeof (cur as Record<string | number, unknown>)[last] === 'string') {
      (cur as Record<string | number, unknown>)[last] = newText;
      appliedCount += 1;
    }
  }

  return {
    bytes: writeObjectByTypeTree(root, params.typeTree, littleEndian, decoded.trailingBytes),
    appliedCount,
  };
}

function parseFieldPath(pathStr: string): Array<string | number> {
  const out: Array<string | number> = [];
  const re = /([^.[\]]+)|\[(\d+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(pathStr)) !== null) {
    if (m[1] !== undefined) out.push(m[1]);
    else if (m[2] !== undefined) out.push(Number(m[2]));
  }
  return out;
}
