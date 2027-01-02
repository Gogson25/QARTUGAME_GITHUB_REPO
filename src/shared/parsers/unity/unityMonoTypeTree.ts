/**
 * Pure-TypeScript ECMA-335 Mono assembly field-signature decoder and Unity TypeTree
 * synthesizer for stripped-TypeTree MonoBehaviours.
 *
 * Security & Correctness:
 * - Strictly read-only: never executes, loads, or modifies game DLLs.
 * - Strictly bounded: guards all PE offsets, heap indices, row counts, recursion depth,
 *   and blob lengths against malformed/obfuscated assemblies.
 * - Never fabricates layouts: if any serialized field uses an unsupported or unresolved
 *   type (external custom class, generic parameter, delegate, etc.), marks the schema
 *   `complete: false` with exact `unresolvedFields` so QartuGame falls back safely.
 */

import {
  ALIGN_BYTES_FLAG,
  type UnityTypeTree,
  type UnityTypeTreeNode,
} from './unityTypeTree.js';

const textDecoder = new TextDecoder('utf-8', { fatal: false });
const textEncoder = new TextEncoder();

const MAX_TYPE_ROWS = 100_000;
const MAX_FIELD_ROWS = 500_000;
const MAX_RECURSION_DEPTH = 12;
const MAX_NODES_PER_TREE = 4096;

// ECMA-335 Element Types
const ELEMENT_TYPE_BOOLEAN = 0x02;
const ELEMENT_TYPE_CHAR = 0x03;
const ELEMENT_TYPE_I1 = 0x04;
const ELEMENT_TYPE_U1 = 0x05;
const ELEMENT_TYPE_I2 = 0x06;
const ELEMENT_TYPE_U2 = 0x07;
const ELEMENT_TYPE_I4 = 0x08;
const ELEMENT_TYPE_U4 = 0x09;
const ELEMENT_TYPE_I8 = 0x0a;
const ELEMENT_TYPE_U8 = 0x0b;
const ELEMENT_TYPE_R4 = 0x0c;
const ELEMENT_TYPE_R8 = 0x0d;
const ELEMENT_TYPE_STRING = 0x0e;
const ELEMENT_TYPE_VALUETYPE = 0x11;
const ELEMENT_TYPE_CLASS = 0x12;
const ELEMENT_TYPE_VAR = 0x13;
const ELEMENT_TYPE_ARRAY = 0x14;
const ELEMENT_TYPE_GENERICINST = 0x15;
const ELEMENT_TYPE_OBJECT = 0x1c;
const ELEMENT_TYPE_SZARRAY = 0x1d;
const ELEMENT_TYPE_MVAR = 0x1e;
const ELEMENT_TYPE_CMOD_REQD = 0x1f;
const ELEMENT_TYPE_CMOD_OPT = 0x20;

// ECMA-335 Field attributes
const FIELD_ACCESS_MASK = 0x0007;
const FIELD_PUBLIC = 0x0006;
const FIELD_STATIC = 0x0010;
const FIELD_INIT_ONLY = 0x0020;
const FIELD_LITERAL = 0x0040;
const FIELD_NOT_SERIALIZED = 0x0080;

// ECMA-335 Type attributes
const TYPE_SERIALIZABLE = 0x00002000;

export interface TypeTreeSchemaNodeInput {
  level: number;
  type: string;
  name: string;
  byteSize?: number;
  metaFlag?: number;
  typeFlags?: number;
  version?: number;
  index?: number;
  refTypeHash?: string;
}

export interface ReconstructedMonoTypeTree {
  assemblyName: string;
  namespace: string;
  name: string;
  fullName: string;
  complete: boolean;
  typeTree: UnityTypeTree | null;
  unresolvedFields: string[];
  serializedFields: Array<{ name: string; typeLabel: string }>;
  warnings: string[];
}

interface PeSection {
  virtualAddress: number;
  virtualSize: number;
  rawOffset: number;
  rawSize: number;
}

interface ParsedTypeRef {
  namespace: string;
  name: string;
  fullName: string;
}

interface ParsedField {
  flags: number;
  name: string;
  sigBlobIdx: number;
  hasSerializeFieldAttr: boolean;
  hasNonSerializedAttr: boolean;
}

interface ParsedTypeDef {
  index: number; // 1-based ECMA-335 RID
  flags: number;
  namespace: string;
  name: string;
  fullName: string;
  extendsCoded: number;
  fieldStart: number;
  fieldEnd: number;
  methodStart: number;
  methodEnd: number;
  hasSerializableAttr: boolean;
}

interface CliMetadataContext {
  bytes: Uint8Array;
  view: DataView;
  stringsOff: number;
  stringsSize: number;
  blobOff: number;
  blobSize: number;
  typeRefs: ParsedTypeRef[];
  typeDefs: ParsedTypeDef[];
  typeDefsByFullName: Map<string, ParsedTypeDef>;
  fields: ParsedField[];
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

function readBlobSlice(ctx: CliMetadataContext, blobIdx: number): Uint8Array | null {
  if (blobIdx <= 0 || blobIdx >= ctx.blobSize || ctx.blobOff + blobIdx >= ctx.bytes.length) return null;
  let pos = ctx.blobOff + blobIdx;
  const maxEnd = Math.min(ctx.bytes.length, ctx.blobOff + ctx.blobSize);
  const { value: len, nextPos } = readCompressedUInt(ctx.bytes, pos, maxEnd);
  if (len < 0 || nextPos + len > maxEnd) return null;
  pos = nextPos;
  return ctx.bytes.subarray(pos, pos + len);
}

function readCompressedUInt(
  bytes: Uint8Array,
  pos: number,
  end: number,
): { value: number; nextPos: number } {
  if (pos >= end) return { value: -1, nextPos: end };
  const b0 = bytes[pos];
  if ((b0 & 0x80) === 0) {
    return { value: b0, nextPos: pos + 1 };
  }
  if ((b0 & 0xc0) === 0x80) {
    if (pos + 2 > end) return { value: -1, nextPos: end };
    return { value: ((b0 & 0x3f) << 8) | bytes[pos + 1], nextPos: pos + 2 };
  }
  if ((b0 & 0xe0) === 0xc0) {
    if (pos + 4 > end) return { value: -1, nextPos: end };
    const val =
      ((b0 & 0x1f) << 24) |
      (bytes[pos + 1] << 16) |
      (bytes[pos + 2] << 8) |
      bytes[pos + 3];
    return { value: val >>> 0, nextPos: pos + 4 };
  }
  return { value: -1, nextPos: end };
}

/**
 * Builds a valid `UnityTypeTree` AST (including string buffer and node indices)
 * from high-level schema node entries. Safe to feed straight into `readObjectByTypeTree`
 * and `writeObjectByTypeTree`.
 */
export function buildUnityTypeTreeFromSchemaNodes(
  nodeInputs: TypeTreeSchemaNodeInput[],
  formatVersion = 22,
): UnityTypeTree {
  const strChunks: Uint8Array[] = [];
  let strLen = 0;
  const strOffsetCache = new Map<string, number>();

  const internString = (s: string): number => {
    const existing = strOffsetCache.get(s);
    if (existing !== undefined) return existing;
    const off = strLen;
    const enc = textEncoder.encode(s);
    strChunks.push(enc, Uint8Array.of(0));
    strLen += enc.length + 1;
    strOffsetCache.set(s, off);
    return off;
  };

  const nodes: UnityTypeTreeNode[] = nodeInputs.map((n, idx) => {
    let refTypeHash: bigint | undefined;
    if (n.refTypeHash) {
      try {
        refTypeHash = BigInt(n.refTypeHash);
      } catch {
        refTypeHash = undefined;
      }
    }
    return {
      version: n.version ?? 1,
      level: n.level,
      typeFlags: n.typeFlags ?? (n.type === 'Array' ? 1 : 0),
      typeStrOffset: internString(n.type),
      nameStrOffset: internString(n.name),
      byteSize: n.byteSize ?? -1,
      index: n.index ?? idx,
      metaFlag: n.metaFlag ?? 0,
      ...(refTypeHash !== undefined ? { refTypeHash } : {}),
      type: n.type,
      name: n.name,
    };
  });

  const stringBuffer = new Uint8Array(strLen);
  let pos = 0;
  for (const c of strChunks) {
    stringBuffer.set(c, pos);
    pos += c.length;
  }

  return {
    formatVersion,
    nodes,
    stringBuffer,
    typeDependencies: [],
    rawBytes: new Uint8Array(0),
  };
}

function appendMonoBehaviourBaseNodes(out: TypeTreeSchemaNodeInput[], rootName: string): void {
  out.push(
    { level: 0, type: 'MonoBehaviour', name: rootName || 'Base', byteSize: -1 },
    { level: 1, type: 'PPtr<GameObject>', name: 'm_GameObject', byteSize: 12 },
    { level: 2, type: 'int', name: 'm_FileID', byteSize: 4 },
    { level: 2, type: 'SInt64', name: 'm_PathID', byteSize: 8 },
    { level: 1, type: 'UInt8', name: 'm_Enabled', byteSize: 1, metaFlag: ALIGN_BYTES_FLAG },
    { level: 1, type: 'PPtr<MonoScript>', name: 'm_Script', byteSize: 12 },
    { level: 2, type: 'int', name: 'm_FileID', byteSize: 4 },
    { level: 2, type: 'SInt64', name: 'm_PathID', byteSize: 8 },
    { level: 1, type: 'string', name: 'm_Name', byteSize: -1, metaFlag: ALIGN_BYTES_FLAG },
    { level: 2, type: 'Array', name: 'Array', byteSize: -1, typeFlags: 1, metaFlag: ALIGN_BYTES_FLAG },
    { level: 3, type: 'int', name: 'size', byteSize: 4 },
    { level: 3, type: 'char', name: 'data', byteSize: 1 },
  );
}

function appendPPtrNodes(out: TypeTreeSchemaNodeInput[], level: number, fieldName: string, targetType: string): void {
  out.push(
    { level, type: `PPtr<${targetType}>`, name: fieldName, byteSize: 12 },
    { level: level + 1, type: 'int', name: 'm_FileID', byteSize: 4 },
    { level: level + 1, type: 'SInt64', name: 'm_PathID', byteSize: 8 },
  );
}

function appendStringNodes(out: TypeTreeSchemaNodeInput[], level: number, fieldName: string): void {
  out.push(
    { level, type: 'string', name: fieldName, byteSize: -1, metaFlag: ALIGN_BYTES_FLAG },
    { level: level + 1, type: 'Array', name: 'Array', byteSize: -1, typeFlags: 1, metaFlag: ALIGN_BYTES_FLAG },
    { level: level + 2, type: 'int', name: 'size', byteSize: 4 },
    { level: level + 2, type: 'char', name: 'data', byteSize: 1 },
  );
}

const UNITY_BUILTIN_VALUE_STRUCTS: Record<string, Array<{ type: string; name: string; size: number }>> = {
  'UnityEngine.Vector2': [
    { type: 'float', name: 'x', size: 4 },
    { type: 'float', name: 'y', size: 4 },
  ],
  'UnityEngine.Vector3': [
    { type: 'float', name: 'x', size: 4 },
    { type: 'float', name: 'y', size: 4 },
    { type: 'float', name: 'z', size: 4 },
  ],
  'UnityEngine.Vector4': [
    { type: 'float', name: 'x', size: 4 },
    { type: 'float', name: 'y', size: 4 },
    { type: 'float', name: 'z', size: 4 },
    { type: 'float', name: 'w', size: 4 },
  ],
  'UnityEngine.Quaternion': [
    { type: 'float', name: 'x', size: 4 },
    { type: 'float', name: 'y', size: 4 },
    { type: 'float', name: 'z', size: 4 },
    { type: 'float', name: 'w', size: 4 },
  ],
  'UnityEngine.Color': [
    { type: 'float', name: 'r', size: 4 },
    { type: 'float', name: 'g', size: 4 },
    { type: 'float', name: 'b', size: 4 },
    { type: 'float', name: 'a', size: 4 },
  ],
  'UnityEngine.Color32': [
    { type: 'unsigned int', name: 'rgba', size: 4 },
  ],
  'UnityEngine.Rect': [
    { type: 'float', name: 'x', size: 4 },
    { type: 'float', name: 'y', size: 4 },
    { type: 'float', name: 'width', size: 4 },
    { type: 'float', name: 'height', size: 4 },
  ],
  'UnityEngine.Vector2Int': [
    { type: 'int', name: 'm_X', size: 4 },
    { type: 'int', name: 'm_Y', size: 4 },
  ],
  'UnityEngine.Vector3Int': [
    { type: 'int', name: 'm_X', size: 4 },
    { type: 'int', name: 'm_Y', size: 4 },
    { type: 'int', name: 'm_Z', size: 4 },
  ],
};

const UNITY_OBJECT_SUBCLASSES = new Set([
  'UnityEngine.Object',
  'UnityEngine.Component',
  'UnityEngine.Behaviour',
  'UnityEngine.MonoBehaviour',
  'UnityEngine.ScriptableObject',
  'UnityEngine.GameObject',
  'UnityEngine.Transform',
  'UnityEngine.RectTransform',
  'UnityEngine.Sprite',
  'UnityEngine.Texture',
  'UnityEngine.Texture2D',
  'UnityEngine.Material',
  'UnityEngine.Shader',
  'UnityEngine.AudioClip',
  'UnityEngine.TextAsset',
  'UnityEngine.Font',
  'UnityEngine.AnimationClip',
  'UnityEngine.Animator',
  'UnityEngine.Mesh',
  'UnityEngine.MonoScript',
  'TMPro.TMP_FontAsset',
  'TMPro.TMP_SpriteAsset',
  'UnityEngine.UI.Graphic',
  'UnityEngine.UI.Text',
  'UnityEngine.UI.Image',
]);

function resolveTypeDefOrRefName(
  ctx: CliMetadataContext,
  coded: number,
): { fullName: string; name: string; typeDef?: ParsedTypeDef } | null {
  const tag = coded & 0x03;
  const rid = coded >>> 2;
  if (rid <= 0) return null;
  if (tag === 0) {
    // TypeDef
    const td = ctx.typeDefs[rid - 1];
    return td ? { fullName: td.fullName, name: td.name, typeDef: td } : null;
  }
  if (tag === 1) {
    // TypeRef
    const tr = ctx.typeRefs[rid - 1];
    return tr ? { fullName: tr.fullName, name: tr.name } : null;
  }
  return null;
}

function isUnityObjectType(ctx: CliMetadataContext, fullName: string, typeDef?: ParsedTypeDef, depth = 0): boolean {
  if (depth > 8) return false;
  if (UNITY_OBJECT_SUBCLASSES.has(fullName)) return true;
  if (typeDef && typeDef.extendsCoded > 0) {
    const parent = resolveTypeDefOrRefName(ctx, typeDef.extendsCoded);
    if (parent) return isUnityObjectType(ctx, parent.fullName, parent.typeDef, depth + 1);
  }
  return false;
}

function parseCliContext(bytes: Uint8Array): { ctx: CliMetadataContext | null; error?: string } {
  if (bytes.length < 128 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) {
    return { ctx: null, error: 'Not a valid PE/CLI DLL (missing MZ header).' };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const peOffset = view.getUint32(0x3c, true);
  if (peOffset + 24 > bytes.length || view.getUint32(peOffset, true) !== 0x00004550) {
    return { ctx: null, error: 'Invalid PE signature.' };
  }
  const numSections = view.getUint16(peOffset + 6, true);
  const optHeaderSize = view.getUint16(peOffset + 20, true);
  const optStart = peOffset + 24;
  if (optStart + optHeaderSize > bytes.length) {
    return { ctx: null, error: 'Truncated PE optional header.' };
  }
  const peMagic = view.getUint16(optStart, true);
  const clrDirOffset = optStart + (peMagic === 0x20b ? 112 + 14 * 8 : 96 + 14 * 8);
  if (clrDirOffset + 8 > bytes.length) {
    return { ctx: null, error: 'No CLR data directory.' };
  }
  const clrRva = view.getUint32(clrDirOffset, true);
  if (clrRva === 0) return { ctx: null, error: 'PE image has no CLR metadata.' };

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
  if (clrOff < 0 || clrOff + 16 > bytes.length) return { ctx: null, error: 'Invalid CLR header RVA.' };
  const metaRva = view.getUint32(clrOff + 8, true);
  const metaOff = rvaToOffset(metaRva, sections);
  if (metaOff < 0 || metaOff + 16 > bytes.length || view.getUint32(metaOff, true) !== 0x424a5342) {
    return { ctx: null, error: 'Missing BSJB CLR metadata signature.' };
  }

  const verLen = view.getUint32(metaOff + 12, true);
  const streamsHeaderOff = metaOff + 16 + ((verLen + 3) & ~3);
  if (streamsHeaderOff + 4 > bytes.length) return { ctx: null, error: 'Truncated CLR streams header.' };
  const numStreams = view.getUint16(streamsHeaderOff + 2, true);

  let pos = streamsHeaderOff + 4;
  let tablesOff = -1;
  let stringsOff = -1;
  let stringsSize = 0;
  let blobOff = -1;
  let blobSize = 0;
  for (let i = 0; i < numStreams; i += 1) {
    if (pos + 8 > bytes.length) break;
    const sOff = view.getUint32(pos, true);
    const sSize = view.getUint32(pos + 4, true);
    pos += 8;
    let nameEnd = pos;
    while (nameEnd < bytes.length && bytes[nameEnd] !== 0) nameEnd += 1;
    const sName = textDecoder.decode(bytes.subarray(pos, nameEnd));
    pos = metaOff + (((nameEnd - metaOff + 1) + 3) & ~3);
    if (sName === '#~' || sName === '#-') tablesOff = metaOff + sOff;
    else if (sName === '#Strings') {
      stringsOff = metaOff + sOff;
      stringsSize = sSize;
    } else if (sName === '#Blob') {
      blobOff = metaOff + sOff;
      blobSize = sSize;
    }
  }

  if (tablesOff < 0 || stringsOff < 0 || blobOff < 0 || tablesOff + 24 > bytes.length) {
    return { ctx: null, error: 'Required CLR metadata streams (#~, #Strings, #Blob) missing.' };
  }

  const heapSizes = bytes[tablesOff + 6];
  const strIdxSz = (heapSizes & 0x01) !== 0 ? 4 : 2;
  const guidIdxSz = (heapSizes & 0x02) !== 0 ? 4 : 2;
  const blobIdxSz = (heapSizes & 0x04) !== 0 ? 4 : 2;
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

  if (rowCounts[2] > MAX_TYPE_ROWS || rowCounts[4] > MAX_FIELD_ROWS) {
    return { ctx: null, error: 'CLR metadata row count exceeds safety limits.' };
  }

  const idxSize = (bit: number): number => (rowCounts[bit] >= 65536 ? 4 : 2);
  const codedIdxSize = (tables: number[], tagBits: number): number => {
    const maxRows = Math.max(...tables.map((t) => rowCounts[t] ?? 0));
    return maxRows < (1 << (16 - tagBits)) ? 2 : 4;
  };
  const readIdx = (off: number, sz: number): number =>
    sz === 4 ? view.getUint32(off, true) : view.getUint16(off, true);

  const modRowSz = 2 + strIdxSz + guidIdxSz * 3;
  const resolutionScopeSz = codedIdxSize([0, 0x1a, 0x23, 1], 2);
  const typeRefRowSz = resolutionScopeSz + strIdxSz * 2;
  const typeDefOrRefSz = codedIdxSize([2, 1, 0x1b], 2);
  const fieldIdxSz = idxSize(4);
  const methodIdxSz = idxSize(6);
  const paramIdxSz = idxSize(8);
  const typeDefRowSz = 4 + strIdxSz * 2 + typeDefOrRefSz + fieldIdxSz + methodIdxSz;
  const fieldRowSz = 2 + strIdxSz + blobIdxSz;
  const methodRowSz = 4 + 2 + 2 + strIdxSz + blobIdxSz + paramIdxSz;
  const paramRowSz = 2 + 2 + strIdxSz;
  const ifaceImplRowSz = idxSize(2) + typeDefOrRefSz;
  const memberRefParentSz = codedIdxSize([2, 1, 0x1a, 6, 0x1b], 3);
  const memberRefRowSz = memberRefParentSz + strIdxSz + blobIdxSz;
  const constantParentSz = codedIdxSize([4, 8, 0x17], 2);
  const constantRowSz = 2 + constantParentSz + blobIdxSz;
  const hasCustomAttrSz = codedIdxSize([
    6, 4, 1, 2, 8, 9, 10, 0, 0x0e, 0x17, 0x14, 0x11, 0x1a, 0x1b, 0x20, 0x23, 0x26, 0x27, 0x28, 0x2a, 0x2b, 0x2c,
  ], 5);
  const customAttrTypeSz = codedIdxSize([0, 0, 6, 10, 0], 3);
  const customAttrRowSz = hasCustomAttrSz + customAttrTypeSz + blobIdxSz;

  // Calculate exact table starts in ECMA-335 table ID order
  const tableStarts = new Array<number>(64).fill(-1);
  const rowSizes: Record<number, number> = {
    0: modRowSz,
    1: typeRefRowSz,
    2: typeDefRowSz,
    4: fieldRowSz,
    6: methodRowSz,
    8: paramRowSz,
    9: ifaceImplRowSz,
    10: memberRefRowSz,
    11: constantRowSz,
    12: customAttrRowSz,
  };
  let curOff = tPos;
  for (let bit = 0; bit <= 12; bit += 1) {
    tableStarts[bit] = curOff;
    if (rowCounts[bit] > 0) {
      const sz = rowSizes[bit] ?? 0;
      if (sz === 0) break;
      curOff += rowCounts[bit] * sz;
    }
  }

  // Parse TypeRef (table 1)
  const typeRefs: ParsedTypeRef[] = [];
  for (let i = 0; i < rowCounts[1]; i += 1) {
    const r = tableStarts[1] + i * typeRefRowSz;
    if (r + typeRefRowSz > bytes.length) break;
    const name = readCStringHeap(bytes, stringsOff, stringsSize, readIdx(r + resolutionScopeSz, strIdxSz));
    const ns = readCStringHeap(bytes, stringsOff, stringsSize, readIdx(r + resolutionScopeSz + strIdxSz, strIdxSz));
    typeRefs.push({ namespace: ns, name, fullName: ns ? `${ns}.${name}` : name });
  }

  // Parse TypeDef (table 2)
  const typeDefs: ParsedTypeDef[] = [];
  const typeDefsByFullName = new Map<string, ParsedTypeDef>();
  for (let i = 0; i < rowCounts[2]; i += 1) {
    const r = tableStarts[2] + i * typeDefRowSz;
    if (r + typeDefRowSz > bytes.length) break;
    const flags = view.getUint32(r, true);
    const name = readCStringHeap(bytes, stringsOff, stringsSize, readIdx(r + 4, strIdxSz));
    const ns = readCStringHeap(bytes, stringsOff, stringsSize, readIdx(r + 4 + strIdxSz, strIdxSz));
    const extendsCoded = readIdx(r + 4 + strIdxSz * 2, typeDefOrRefSz);
    const fieldStart = readIdx(r + 4 + strIdxSz * 2 + typeDefOrRefSz, fieldIdxSz);
    const methodStart = readIdx(r + 4 + strIdxSz * 2 + typeDefOrRefSz + fieldIdxSz, methodIdxSz);
    const nextFieldStart =
      i + 1 < rowCounts[2] && tableStarts[2] + (i + 1) * typeDefRowSz + typeDefRowSz <= bytes.length
        ? readIdx(tableStarts[2] + (i + 1) * typeDefRowSz + 4 + strIdxSz * 2 + typeDefOrRefSz, fieldIdxSz)
        : rowCounts[4] + 1;
    const nextMethodStart =
      i + 1 < rowCounts[2] && tableStarts[2] + (i + 1) * typeDefRowSz + typeDefRowSz <= bytes.length
        ? readIdx(tableStarts[2] + (i + 1) * typeDefRowSz + 4 + strIdxSz * 2 + typeDefOrRefSz + fieldIdxSz, methodIdxSz)
        : rowCounts[6] + 1;
    const fullName = ns ? `${ns}.${name}` : name;
    const td: ParsedTypeDef = {
      index: i + 1,
      flags,
      namespace: ns,
      name,
      fullName,
      extendsCoded,
      fieldStart: Math.max(1, fieldStart),
      fieldEnd: Math.min(rowCounts[4] + 1, nextFieldStart),
      methodStart: Math.max(1, methodStart),
      methodEnd: Math.min(rowCounts[6] + 1, nextMethodStart),
      hasSerializableAttr: (flags & TYPE_SERIALIZABLE) !== 0,
    };
    typeDefs.push(td);
    typeDefsByFullName.set(fullName, td);
  }

  // Parse Field (table 4)
  const fields: ParsedField[] = [];
  for (let i = 0; i < rowCounts[4]; i += 1) {
    const r = tableStarts[4] + i * fieldRowSz;
    if (r + fieldRowSz > bytes.length) break;
    const flags = view.getUint16(r, true);
    const name = readCStringHeap(bytes, stringsOff, stringsSize, readIdx(r + 2, strIdxSz));
    const sigBlobIdx = readIdx(r + 2 + strIdxSz, blobIdxSz);
    fields.push({
      flags,
      name,
      sigBlobIdx,
      hasSerializeFieldAttr: false,
      hasNonSerializedAttr: (flags & FIELD_NOT_SERIALIZED) !== 0,
    });
  }

  // Parse MemberRef (table 10) for attribute constructor resolution (SerializeField / NonSerialized / Serializable)
  const memberRefAttrKind = new Array<string>(rowCounts[10]).fill('');
  if (tableStarts[10] >= 0 && rowCounts[10] > 0) {
    for (let i = 0; i < rowCounts[10]; i += 1) {
      const r = tableStarts[10] + i * memberRefRowSz;
      if (r + memberRefRowSz > bytes.length) break;
      const parentCoded = readIdx(r, memberRefParentSz);
      const pTag = parentCoded & 0x07;
      const pRid = parentCoded >>> 3;
      const mName = readCStringHeap(bytes, stringsOff, stringsSize, readIdx(r + memberRefParentSz, strIdxSz));
      if (mName !== '.ctor') continue;
      if (pTag === 1 && pRid > 0 && pRid <= typeRefs.length) {
        const attrType = typeRefs[pRid - 1].fullName;
        if (attrType === 'UnityEngine.SerializeField') memberRefAttrKind[i] = 'SerializeField';
        else if (attrType === 'System.NonSerializedAttribute') memberRefAttrKind[i] = 'NonSerialized';
        else if (attrType === 'System.SerializableAttribute') memberRefAttrKind[i] = 'Serializable';
      }
    }
  }

  // Parse CustomAttribute (table 12) when all preceding tables up to 12 were known
  if (tableStarts[12] >= 0 && rowCounts[12] > 0) {
    let allPrecedingKnown = true;
    for (let bit = 0; bit < 12; bit += 1) {
      if (rowCounts[bit] > 0 && !rowSizes[bit]) {
        allPrecedingKnown = false;
        break;
      }
    }
    if (allPrecedingKnown) {
      for (let i = 0; i < rowCounts[12]; i += 1) {
        const r = tableStarts[12] + i * customAttrRowSz;
        if (r + customAttrRowSz > bytes.length) break;
        const parentCoded = readIdx(r, hasCustomAttrSz);
        const typeCoded = readIdx(r + hasCustomAttrSz, customAttrTypeSz);
        const tTag = typeCoded & 0x07;
        const tRid = typeCoded >>> 3;
        if (tTag !== 3 || tRid <= 0 || tRid > memberRefAttrKind.length) continue;
        const kind = memberRefAttrKind[tRid - 1];
        if (!kind) continue;
        const pTag = parentCoded & 0x1f;
        const pRid = parentCoded >>> 5;
        if (pTag === 1 && pRid > 0 && pRid <= fields.length) {
          if (kind === 'SerializeField') fields[pRid - 1].hasSerializeFieldAttr = true;
          else if (kind === 'NonSerialized') fields[pRid - 1].hasNonSerializedAttr = true;
        } else if (pTag === 3 && pRid > 0 && pRid <= typeDefs.length) {
          if (kind === 'Serializable') typeDefs[pRid - 1].hasSerializableAttr = true;
        }
      }
    }
  }

  return {
    ctx: {
      bytes,
      view,
      stringsOff,
      stringsSize,
      blobOff,
      blobSize,
      typeRefs,
      typeDefs,
      typeDefsByFullName,
      fields,
    },
  };
}

interface SigCursor {
  bytes: Uint8Array;
  pos: number;
}

function skipCustomMods(cur: SigCursor): void {
  while (cur.pos < cur.bytes.length) {
    const b = cur.bytes[cur.pos];
    if (b === ELEMENT_TYPE_CMOD_REQD || b === ELEMENT_TYPE_CMOD_OPT) {
      cur.pos += 1;
      const tok = readCompressedUInt(cur.bytes, cur.pos, cur.bytes.length);
      cur.pos = tok.nextPos;
    } else {
      break;
    }
  }
}

interface DecodedFieldResult {
  ok: boolean;
  typeLabel: string;
  reason?: string;
}

function decodeTypeSignatureIntoNodes(
  ctx: CliMetadataContext,
  cur: SigCursor,
  out: TypeTreeSchemaNodeInput[],
  level: number,
  fieldName: string,
  depth: number,
  visitedTypes: Set<string>,
): DecodedFieldResult {
  if (depth > MAX_RECURSION_DEPTH) {
    return { ok: false, typeLabel: 'depth_overflow', reason: 'Exceeded maximum recursion depth.' };
  }
  if (out.length >= MAX_NODES_PER_TREE) {
    return { ok: false, typeLabel: 'node_overflow', reason: 'Exceeded maximum TypeTree node count.' };
  }
  skipCustomMods(cur);
  if (cur.pos >= cur.bytes.length) {
    return { ok: false, typeLabel: 'eof', reason: 'Unexpected EOF in ECMA-335 field signature.' };
  }

  const et = cur.bytes[cur.pos++];
  switch (et) {
    case ELEMENT_TYPE_BOOLEAN:
      out.push({ level, type: 'UInt8', name: fieldName, byteSize: 1, metaFlag: ALIGN_BYTES_FLAG });
      return { ok: true, typeLabel: 'bool' };
    case ELEMENT_TYPE_CHAR:
      out.push({ level, type: 'UInt16', name: fieldName, byteSize: 2, metaFlag: ALIGN_BYTES_FLAG });
      return { ok: true, typeLabel: 'char' };
    case ELEMENT_TYPE_I1:
      out.push({ level, type: 'SInt8', name: fieldName, byteSize: 1, metaFlag: ALIGN_BYTES_FLAG });
      return { ok: true, typeLabel: 'sbyte' };
    case ELEMENT_TYPE_U1:
      out.push({ level, type: 'UInt8', name: fieldName, byteSize: 1, metaFlag: ALIGN_BYTES_FLAG });
      return { ok: true, typeLabel: 'byte' };
    case ELEMENT_TYPE_I2:
      out.push({ level, type: 'SInt16', name: fieldName, byteSize: 2, metaFlag: ALIGN_BYTES_FLAG });
      return { ok: true, typeLabel: 'short' };
    case ELEMENT_TYPE_U2:
      out.push({ level, type: 'UInt16', name: fieldName, byteSize: 2, metaFlag: ALIGN_BYTES_FLAG });
      return { ok: true, typeLabel: 'ushort' };
    case ELEMENT_TYPE_I4:
      out.push({ level, type: 'int', name: fieldName, byteSize: 4 });
      return { ok: true, typeLabel: 'int' };
    case ELEMENT_TYPE_U4:
      out.push({ level, type: 'unsigned int', name: fieldName, byteSize: 4 });
      return { ok: true, typeLabel: 'uint' };
    case ELEMENT_TYPE_I8:
      out.push({ level, type: 'SInt64', name: fieldName, byteSize: 8 });
      return { ok: true, typeLabel: 'long' };
    case ELEMENT_TYPE_U8:
      out.push({ level, type: 'UInt64', name: fieldName, byteSize: 8 });
      return { ok: true, typeLabel: 'ulong' };
    case ELEMENT_TYPE_R4:
      out.push({ level, type: 'float', name: fieldName, byteSize: 4 });
      return { ok: true, typeLabel: 'float' };
    case ELEMENT_TYPE_R8:
      out.push({ level, type: 'double', name: fieldName, byteSize: 8 });
      return { ok: true, typeLabel: 'double' };
    case ELEMENT_TYPE_STRING:
      appendStringNodes(out, level, fieldName);
      return { ok: true, typeLabel: 'string' };
    case ELEMENT_TYPE_SZARRAY: {
      out.push(
        { level, type: 'vector', name: fieldName, byteSize: -1 },
        { level: level + 1, type: 'Array', name: 'Array', byteSize: -1, typeFlags: 1, metaFlag: ALIGN_BYTES_FLAG },
        { level: level + 2, type: 'int', name: 'size', byteSize: 4 },
      );
      const elem = decodeTypeSignatureIntoNodes(ctx, cur, out, level + 2, 'data', depth + 1, visitedTypes);
      return elem.ok
        ? { ok: true, typeLabel: `${elem.typeLabel}[]` }
        : { ok: false, typeLabel: `${elem.typeLabel}[]`, reason: elem.reason };
    }
    case ELEMENT_TYPE_GENERICINST: {
      if (cur.pos >= cur.bytes.length) return { ok: false, typeLabel: 'generic', reason: 'Truncated GENERICINST.' };
      const kind = cur.bytes[cur.pos++];
      if (kind !== ELEMENT_TYPE_CLASS && kind !== ELEMENT_TYPE_VALUETYPE) {
        return { ok: false, typeLabel: 'generic', reason: `Unsupported GENERICINST kind 0x${kind.toString(16)}.` };
      }
      const tok = readCompressedUInt(cur.bytes, cur.pos, cur.bytes.length);
      cur.pos = tok.nextPos;
      const argc = readCompressedUInt(cur.bytes, cur.pos, cur.bytes.length);
      cur.pos = argc.nextPos;
      const resolved = resolveTypeDefOrRefName(ctx, tok.value);
      if (resolved?.fullName === 'System.Collections.Generic.List`1' && argc.value === 1) {
        out.push(
          { level, type: 'vector', name: fieldName, byteSize: -1 },
          { level: level + 1, type: 'Array', name: 'Array', byteSize: -1, typeFlags: 1, metaFlag: ALIGN_BYTES_FLAG },
          { level: level + 2, type: 'int', name: 'size', byteSize: 4 },
        );
        const elem = decodeTypeSignatureIntoNodes(ctx, cur, out, level + 2, 'data', depth + 1, visitedTypes);
        return elem.ok
          ? { ok: true, typeLabel: `List<${elem.typeLabel}>` }
          : { ok: false, typeLabel: `List<${elem.typeLabel}>`, reason: elem.reason };
      }
      return {
        ok: false,
        typeLabel: resolved?.fullName ?? 'GenericType',
        reason: `Unsupported generic type "${resolved?.fullName ?? 'unknown'}" (only List<T> is reconstructed automatically).`,
      };
    }
    case ELEMENT_TYPE_VALUETYPE:
    case ELEMENT_TYPE_CLASS: {
      const tok = readCompressedUInt(cur.bytes, cur.pos, cur.bytes.length);
      cur.pos = tok.nextPos;
      const resolved = resolveTypeDefOrRefName(ctx, tok.value);
      if (!resolved) {
        return { ok: false, typeLabel: 'unknown_type', reason: `Unresolved TypeDefOrRef token ${tok.value}.` };
      }
      const builtin = UNITY_BUILTIN_VALUE_STRUCTS[resolved.fullName];
      if (builtin) {
        out.push({ level, type: resolved.name, name: fieldName, byteSize: -1 });
        for (const bf of builtin) {
          out.push({ level: level + 1, type: bf.type, name: bf.name, byteSize: bf.size });
        }
        return { ok: true, typeLabel: resolved.name };
      }
      if (isUnityObjectType(ctx, resolved.fullName, resolved.typeDef)) {
        appendPPtrNodes(out, level, fieldName, resolved.name);
        return { ok: true, typeLabel: `PPtr<${resolved.name}>` };
      }
      // Expand nested [Serializable] class/struct if defined in the same assembly
      const td = resolved.typeDef ?? ctx.typeDefsByFullName.get(resolved.fullName);
      if (td && (et === ELEMENT_TYPE_VALUETYPE || td.hasSerializableAttr)) {
        if (visitedTypes.has(td.fullName)) {
          return { ok: false, typeLabel: td.fullName, reason: `Cyclic reference to "${td.fullName}".` };
        }
        out.push({ level, type: td.name, name: fieldName, byteSize: -1 });
        const nextVisited = new Set(visitedTypes);
        nextVisited.add(td.fullName);
        const sub = emitSerializableFieldsOfTypeDef(ctx, td, out, level + 1, depth + 1, nextVisited);
        if (!sub.ok) {
          return { ok: false, typeLabel: td.fullName, reason: sub.reason };
        }
        return { ok: true, typeLabel: td.name };
      }
      return {
        ok: false,
        typeLabel: resolved.fullName,
        reason: `External or non-serializable type "${resolved.fullName}" cannot be reconstructed safely.`,
      };
    }
    case ELEMENT_TYPE_ARRAY:
      return { ok: false, typeLabel: 'MultiDimArray', reason: 'Multidimensional arrays are not serialized by Unity.' };
    case ELEMENT_TYPE_VAR:
    case ELEMENT_TYPE_MVAR:
      return { ok: false, typeLabel: 'GenericParam', reason: 'Open generic type parameters cannot be reconstructed without instantiation.' };
    case ELEMENT_TYPE_OBJECT:
      return { ok: false, typeLabel: 'object', reason: 'Untyped System.Object field cannot be reconstructed safely.' };
    default:
      return {
        ok: false,
        typeLabel: `0x${et.toString(16)}`,
        reason: `Unsupported ECMA-335 element type 0x${et.toString(16)}.`,
      };
  }
}

function isFieldUnitySerializable(f: ParsedField): boolean {
  if (!f.name || f.name.includes('<') || f.name.includes('k__BackingField')) return false;
  if ((f.flags & FIELD_STATIC) !== 0) return false;
  if ((f.flags & FIELD_LITERAL) !== 0) return false;
  if ((f.flags & FIELD_INIT_ONLY) !== 0) return false;
  if (f.hasNonSerializedAttr) return false;
  if (f.hasSerializeFieldAttr) return true;
  return (f.flags & FIELD_ACCESS_MASK) === FIELD_PUBLIC;
}

function emitSerializableFieldsOfTypeDef(
  ctx: CliMetadataContext,
  td: ParsedTypeDef,
  out: TypeTreeSchemaNodeInput[],
  level: number,
  depth: number,
  visitedTypes: Set<string>,
): { ok: boolean; reason?: string; unresolvedFields: string[]; serializedFields: Array<{ name: string; typeLabel: string }> } {
  const unresolvedFields: string[] = [];
  const serializedFields: Array<{ name: string; typeLabel: string }> = [];

  // Walk base class chain first (only inside same assembly, stopping at UnityEngine.MonoBehaviour/Object)
  if (td.extendsCoded > 0 && depth < MAX_RECURSION_DEPTH) {
    const parent = resolveTypeDefOrRefName(ctx, td.extendsCoded);
    if (
      parent?.typeDef &&
      !UNITY_OBJECT_SUBCLASSES.has(parent.fullName) &&
      parent.fullName !== 'System.Object' &&
      parent.fullName !== 'System.ValueType' &&
      !visitedTypes.has(parent.fullName)
    ) {
      const nextVisited = new Set(visitedTypes);
      nextVisited.add(parent.fullName);
      const baseRes = emitSerializableFieldsOfTypeDef(ctx, parent.typeDef, out, level, depth + 1, nextVisited);
      unresolvedFields.push(...baseRes.unresolvedFields);
      serializedFields.push(...baseRes.serializedFields);
      if (!baseRes.ok) {
        return { ok: false, reason: baseRes.reason, unresolvedFields, serializedFields };
      }
    }
  }

  for (let fIdx = td.fieldStart; fIdx < td.fieldEnd; fIdx += 1) {
    const f = ctx.fields[fIdx - 1];
    if (!f || !isFieldUnitySerializable(f)) continue;
    const blob = readBlobSlice(ctx, f.sigBlobIdx);
    if (!blob || blob.length < 2 || blob[0] !== 0x06) {
      unresolvedFields.push(`${f.name}: invalid field signature blob`);
      return { ok: false, reason: `Invalid signature blob on field "${f.name}".`, unresolvedFields, serializedFields };
    }
    const cur: SigCursor = { bytes: blob, pos: 1 };
    const decoded = decodeTypeSignatureIntoNodes(ctx, cur, out, level, f.name, depth, visitedTypes);
    if (!decoded.ok) {
      unresolvedFields.push(`${f.name}: ${decoded.reason ?? decoded.typeLabel}`);
      return { ok: false, reason: decoded.reason, unresolvedFields, serializedFields };
    }
    serializedFields.push({ name: f.name, typeLabel: decoded.typeLabel });
  }

  return { ok: true, unresolvedFields, serializedFields };
}

/**
 * Reconstructs Unity TypeTree ASTs from a Mono managed assembly (`.dll`) for
 * stripped-TypeTree MonoBehaviours. Only marks a class `complete: true` when every
 * serializable field's binary layout is known with certainty.
 */
export function reconstructMonoTypeTreesFromAssembly(
  bytes: Uint8Array,
  assemblyName = 'Assembly-CSharp.dll',
  options?: { filterClassNames?: Set<string> },
): {
  valid: boolean;
  trees: ReconstructedMonoTypeTree[];
  warnings: string[];
} {
  const { ctx, error } = parseCliContext(bytes);
  if (!ctx) {
    return { valid: false, trees: [], warnings: [error ?? 'Failed to parse CLR metadata.'] };
  }

  const trees: ReconstructedMonoTypeTree[] = [];
  const warnings: string[] = [];

  for (const td of ctx.typeDefs) {
    if (!td.name || td.name === '<Module>' || td.name.startsWith('<')) continue;
    if (options?.filterClassNames && options.filterClassNames.size > 0) {
      if (!options.filterClassNames.has(td.fullName) && !options.filterClassNames.has(td.name)) {
        continue;
      }
    }

    // Only reconstruct Unity MonoBehaviour / ScriptableObject subclasses (or explicitly requested classes)
    const explicitlyRequested = options?.filterClassNames?.has(td.fullName) || options?.filterClassNames?.has(td.name);
    if (!explicitlyRequested && !isUnityObjectType(ctx, td.fullName, td)) {
      continue;
    }

    const schemaNodes: TypeTreeSchemaNodeInput[] = [];
    appendMonoBehaviourBaseNodes(schemaNodes, td.name);
    const visited = new Set<string>([td.fullName]);
    const res = emitSerializableFieldsOfTypeDef(ctx, td, schemaNodes, 1, 0, visited);

    if (res.ok && res.serializedFields.length > 0) {
      trees.push({
        assemblyName,
        namespace: td.namespace,
        name: td.name,
        fullName: td.fullName,
        complete: true,
        typeTree: buildUnityTypeTreeFromSchemaNodes(schemaNodes),
        unresolvedFields: [],
        serializedFields: res.serializedFields,
        warnings: [],
      });
    } else if (!res.ok) {
      trees.push({
        assemblyName,
        namespace: td.namespace,
        name: td.name,
        fullName: td.fullName,
        complete: false,
        typeTree: null,
        unresolvedFields: res.unresolvedFields,
        serializedFields: res.serializedFields,
        warnings: res.reason ? [res.reason] : [],
      });
    }
  }

  return { valid: true, trees, warnings };
}
