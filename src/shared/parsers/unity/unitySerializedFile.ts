import type {
  UnityFontAssetRecord,
  UnityMonoBehaviourRecord,
  UnityMonoScriptRecord,
  UnityParsedSerializedFile,
  UnitySerializedFileExternal,
  UnitySerializedFileHeader,
  UnitySerializedObjectInfo,
  UnitySerializedScriptRef,
  UnitySerializedTypeInfo,
  UnityTextAssetRecord,
} from './unityTypes.js';
import { parseTypeTreeBlob, type UnityTypeTree } from './unityTypeTree.js';

export const UNITY_CLASS_IDS: Record<number, string> = {
  1: 'GameObject',
  4: 'Transform',
  21: 'Material',
  28: 'Texture2D',
  49: 'TextAsset',
  74: 'AnimationClip',
  83: 'AudioClip',
  114: 'MonoBehaviour',
  115: 'MonoScript',
  128: 'Font',
  142: 'AssetBundle',
  150: 'PreloadData',
  222: 'CanvasRenderer',
  224: 'RectTransform',
};

const MAX_OBJECT_COUNT = 250_000;
const MAX_STRING_BYTES = 16 * 1024 * 1024;
const MAX_SERIALIZED_FILE_BYTES = 512 * 1024 * 1024;
const SUPPORTED_WRITE_MIN_VERSION = 14;
const SUPPORTED_WRITE_MAX_VERSION = 22;

const textDecoder = new TextDecoder('utf-8', { fatal: false });
const textEncoder = new TextEncoder();

export class UnitySerializedFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnitySerializedFileError';
  }
}

class BinaryReader {
  private view: DataView;
  private bytes: Uint8Array;
  public pos = 0;
  public littleEndian: boolean;

  constructor(bytes: Uint8Array, littleEndian = false) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.littleEndian = littleEndian;
  }

  get length(): number {
    return this.bytes.length;
  }

  ensure(count: number): void {
    if (count < 0 || this.pos + count > this.bytes.length) {
      throw new UnitySerializedFileError(
        `Unexpected EOF at offset ${this.pos} (requested ${count} bytes, length ${this.bytes.length}).`,
      );
    }
  }

  align(boundary = 4): void {
    const rem = this.pos % boundary;
    if (rem !== 0) {
      this.ensure(boundary - rem);
      this.pos += boundary - rem;
    }
  }

  readU8(): number {
    this.ensure(1);
    return this.bytes[this.pos++];
  }

  readBool(): boolean {
    return this.readU8() !== 0;
  }

  readI16(): number {
    this.ensure(2);
    const v = this.view.getInt16(this.pos, this.littleEndian);
    this.pos += 2;
    return v;
  }

  readU16(): number {
    this.ensure(2);
    const v = this.view.getUint16(this.pos, this.littleEndian);
    this.pos += 2;
    return v;
  }

  readI32(): number {
    this.ensure(4);
    const v = this.view.getInt32(this.pos, this.littleEndian);
    this.pos += 4;
    return v;
  }

  readU32(): number {
    this.ensure(4);
    const v = this.view.getUint32(this.pos, this.littleEndian);
    this.pos += 4;
    return v;
  }

  readI64(): bigint {
    this.ensure(8);
    const v = this.view.getBigInt64(this.pos, this.littleEndian);
    this.pos += 8;
    return v;
  }

  readU64(): bigint {
    this.ensure(8);
    const v = this.view.getBigUint64(this.pos, this.littleEndian);
    this.pos += 8;
    return v;
  }

  readBytes(count: number): Uint8Array {
    this.ensure(count);
    const slice = this.bytes.subarray(this.pos, this.pos + count);
    this.pos += count;
    return slice;
  }

  readCString(maxLen = 4096): string {
    const start = this.pos;
    let end = start;
    while (end < this.bytes.length && this.bytes[end] !== 0) {
      end += 1;
      if (end - start > maxLen) {
        throw new UnitySerializedFileError('Null-terminated string exceeds safe length bound.');
      }
    }
    if (end >= this.bytes.length) {
      throw new UnitySerializedFileError('Unterminated C-string in Unity serialized file.');
    }
    const str = textDecoder.decode(this.bytes.subarray(start, end));
    this.pos = end + 1;
    return str;
  }

  readAlignedString(): { text: string; bytesOffset: number; byteLength: number } {
    const byteLength = this.readI32();
    if (byteLength < 0 || byteLength > MAX_STRING_BYTES) {
      throw new UnitySerializedFileError(`Invalid aligned string length: ${byteLength}`);
    }
    const bytesOffset = this.pos;
    const raw = this.readBytes(byteLength);
    this.align(4);
    return { text: textDecoder.decode(raw), bytesOffset, byteLength };
  }

  readHex(count: number): string {
    const raw = this.readBytes(count);
    let out = '';
    for (let i = 0; i < raw.length; i += 1) {
      out += raw[i].toString(16).padStart(2, '0');
    }
    return out;
  }
}

class BinaryWriter {
  private chunks: Uint8Array[] = [];
  private totalLen = 0;
  public littleEndian: boolean;

  constructor(littleEndian = false) {
    this.littleEndian = littleEndian;
  }

  get length(): number {
    return this.totalLen;
  }

  private push(chunk: Uint8Array): void {
    this.chunks.push(chunk);
    this.totalLen += chunk.length;
  }

  writeU8(v: number): void {
    this.push(Uint8Array.of(v & 0xff));
  }

  writeI16(v: number): void {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setInt16(0, v, this.littleEndian);
    this.push(b);
  }

  writeU16(v: number): void {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v, this.littleEndian);
    this.push(b);
  }

  writeI32(v: number): void {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v, this.littleEndian);
    this.push(b);
  }

  writeU32(v: number): void {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, this.littleEndian);
    this.push(b);
  }

  writeI64(v: bigint): void {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, v, this.littleEndian);
    this.push(b);
  }

  writeU64(v: bigint): void {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, v, this.littleEndian);
    this.push(b);
  }

  writeBytes(bytes: Uint8Array): void {
    this.push(bytes);
  }

  writeCString(str: string): void {
    this.push(textEncoder.encode(str));
    this.push(Uint8Array.of(0));
  }

  align(boundary = 4): void {
    const rem = this.totalLen % boundary;
    if (rem !== 0) {
      this.push(new Uint8Array(boundary - rem));
    }
  }

  writeAlignedBytes(bytes: Uint8Array): void {
    this.writeI32(bytes.length);
    this.writeBytes(bytes);
    this.align(4);
  }

  writeAlignedString(str: string): void {
    this.writeAlignedBytes(textEncoder.encode(str));
  }

  toUint8Array(): Uint8Array {
    const out = new Uint8Array(this.totalLen);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }
}

function isMostlyUtf8Text(raw: Uint8Array): boolean {
  if (raw.length === 0) return true;
  let suspiciousControl = 0;
  const checkLen = Math.min(raw.length, 4096);
  for (let i = 0; i < checkLen; i += 1) {
    const b = raw[i];
    if (b === 0) return false;
    if (b < 0x09 || (b > 0x0d && b < 0x20)) {
      suspiciousControl += 1;
    }
  }
  return suspiciousControl / checkLen < 0.02;
}

function readSerializedTypeTree(reader: BinaryReader, formatVersion: number): void {
  if (formatVersion >= 12 || formatVersion === 10) {
    const nodeCount = reader.readI32();
    const stringBufferSize = reader.readI32();
    if (nodeCount < 0 || nodeCount > 100_000 || stringBufferSize < 0 || stringBufferSize > MAX_STRING_BYTES) {
      throw new UnitySerializedFileError('Corrupted TypeTree node count or string buffer size.');
    }
    const nodeSize = formatVersion >= 19 ? 32 : 24;
    reader.readBytes(nodeCount * nodeSize + stringBufferSize);
    if (formatVersion >= 21) {
      const refCount = reader.readI32();
      if (refCount < 0 || refCount > 100_000) {
        throw new UnitySerializedFileError('Corrupted TypeTree dependencies array.');
      }
      reader.readBytes(refCount * 4);
    }
  } else {
    throw new UnitySerializedFileError(`Legacy TypeTree format (v${formatVersion}) is not supported.`);
  }
}

function readUnityVersionQuick(bytes: Uint8Array): string | null {
  try {
    if (bytes.length < 48) return null;
    const reader = new BinaryReader(bytes, false);
    const metaSize = reader.readU32();
    const fileSize = reader.readU32();
    const version = reader.readU32();
    const dataOffset = reader.readU32();
    if (version < 9 || version > 30) return null;
    if (metaSize === 0 && fileSize === 0 && version < 22) return null;
    if (version >= 22) {
      reader.readU32(); // endianness + reserved
      reader.readU32(); // metadataSize (v22+)
      reader.readU64(); // fileSize (v22+)
      reader.readU64(); // dataOffset (v22+)
      reader.readU64(); // unknown (v22+)
      reader.littleEndian = bytes[16] === 0;
    } else {
      const bigEndian = reader.readBool();
      reader.readBytes(3);
      reader.littleEndian = !bigEndian;
      void dataOffset;
    }
    const ver = reader.readCString(128);
    if (/^\d+\.\d+\.\d+[a-z]\d+/i.test(ver) || /^\d{4}\.\d+\.\d+/i.test(ver)) {
      return ver;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Extracts Unity version string (e.g. "2022.3.18f1", "6000.0.23f1") from globalgamemanagers
 * or any SerializedFile header safely.
 */
export function extractUnityVersionFromSerializedHeader(bytes: Uint8Array): string | null {
  const fromHeader = readUnityVersionQuick(bytes);
  if (fromHeader) return fromHeader;
  // Fallback: bounded scan of first 256 bytes for standard Unity version signature
  const limit = Math.min(bytes.length, 256);
  const ascii = textDecoder.decode(bytes.subarray(0, limit));
  const match = ascii.match(/\b((?:201[789]|202[0-9]|6000|[45])\.\d{1,2}\.\d{1,3}[abfp]\d{1,3})\b/);
  return match ? match[1] : null;
}

export function isLikelyUnitySerializedFile(bytes: Uint8Array): boolean {
  if (bytes.length < 24) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint32(8, false);
  if (version < 9 || version > 30) return false;
  if (version >= 22) {
    if (bytes.length < 48) return false;
    const fileSize = Number(view.getBigUint64(24, false));
    const dataOffset = Number(view.getBigUint64(32, false));
    return fileSize === bytes.length && dataOffset >= 48 && dataOffset <= fileSize;
  }
  const fileSize = view.getUint32(4, false);
  const dataOffset = view.getUint32(12, false);
  return fileSize === bytes.length && dataOffset >= 20 && dataOffset <= fileSize;
}

/**
 * Parses a Unity binary SerializedFile (format v9–v22+, both BE/LE metadata).
 * Extracts headers, object directory, external references, TextAssets, and Font assets.
 */
export function parseUnitySerializedFile(bytes: Uint8Array): UnityParsedSerializedFile {
  if (bytes.length < 24) {
    throw new UnitySerializedFileError('File is too small to be a Unity SerializedFile.');
  }
  if (bytes.length > MAX_SERIALIZED_FILE_BYTES) {
    throw new UnitySerializedFileError(
      `SerializedFile size (${bytes.length}) exceeds safety cap (${MAX_SERIALIZED_FILE_BYTES}).`,
    );
  }

  const headerReader = new BinaryReader(bytes, false);
  let metadataSize = headerReader.readU32();
  let fileSize = headerReader.readU32();
  const formatVersion = headerReader.readU32();
  let dataOffset = headerReader.readU32();
  let bigEndian = false;

  if (formatVersion < 9 || formatVersion > 30) {
    throw new UnitySerializedFileError(`Unsupported or unrecognized SerializedFile format version: ${formatVersion}`);
  }

  if (formatVersion >= 22) {
    bigEndian = headerReader.readBool();
    headerReader.readBytes(3); // reserved
    metadataSize = headerReader.readU32();
    const fileSize64 = headerReader.readU64();
    const dataOffset64 = headerReader.readU64();
    headerReader.readU64(); // unknown (0)
    if (fileSize64 > BigInt(MAX_SERIALIZED_FILE_BYTES) || dataOffset64 > fileSize64) {
      throw new UnitySerializedFileError('Invalid v22+ SerializedFile header offsets.');
    }
    fileSize = Number(fileSize64);
    dataOffset = Number(dataOffset64);
  } else {
    bigEndian = headerReader.readBool();
    headerReader.readBytes(3); // reserved
  }

  if (fileSize > bytes.length) {
    throw new UnitySerializedFileError(
      `Truncated SerializedFile: header declares ${fileSize} bytes, actual length is ${bytes.length}.`,
    );
  }
  if (dataOffset > fileSize) {
    throw new UnitySerializedFileError(`Invalid dataOffset (${dataOffset}) exceeding fileSize (${fileSize}).`);
  }

  const warnings: string[] = [];
  const metaReader = headerReader;
  metaReader.littleEndian = !bigEndian;

  const unityVersion = metaReader.readCString(128);
  const targetPlatform = metaReader.readI32();
  const enableTypeTree = formatVersion >= 13 ? metaReader.readBool() : true;

  const typeCount = metaReader.readI32();
  if (typeCount < 0 || typeCount > MAX_OBJECT_COUNT) {
    throw new UnitySerializedFileError(`Invalid type count: ${typeCount}`);
  }

  const types: UnitySerializedTypeInfo[] = [];
  const typeTreesByTypeIndex: Record<number, UnityTypeTree> = {};
  for (let i = 0; i < typeCount; i += 1) {
    const classId = metaReader.readI32();
    const isStrippedType = formatVersion >= 16 ? metaReader.readBool() : false;
    const scriptTypeIndex = formatVersion >= 17 ? metaReader.readI16() : -1;
    let scriptIdHex: string | undefined;
    let oldTypeHashHex: string | undefined;
    let rawTypeTreeBytes: Uint8Array | undefined;

    if (formatVersion >= 13) {
      if ((formatVersion < 16 && classId < 0) || (formatVersion >= 16 && classId === 114)) {
        scriptIdHex = metaReader.readHex(16);
      }
      oldTypeHashHex = metaReader.readHex(16);
    }
    if (enableTypeTree) {
      try {
        const treeRes = parseTypeTreeBlob(bytes, metaReader.pos, formatVersion, !bigEndian);
        metaReader.pos += treeRes.bytesRead;
        rawTypeTreeBytes = treeRes.typeTree.rawBytes;
        typeTreesByTypeIndex[i] = treeRes.typeTree;
      } catch {
        // Fallback: preserve skip semantics cleanly if custom legacy tree appears
        readSerializedTypeTree(metaReader, formatVersion);
      }
    }

    types.push({
      classId,
      isStrippedType,
      scriptTypeIndex,
      scriptIdHex,
      oldTypeHashHex,
      rawTypeTreeBytes,
    });
  }

  // Note: formatVersion 7..13 has bigIdEnabled flag (v14+ always uses 64-bit pathID aligned to 4)
  if (formatVersion >= 7 && formatVersion < 14) {
    metaReader.readI32(); // bigIDEnabled
  }

  const objectCount = metaReader.readI32();
  if (objectCount < 0 || objectCount > MAX_OBJECT_COUNT) {
    throw new UnitySerializedFileError(`Invalid object count: ${objectCount}`);
  }

  const objects: UnitySerializedObjectInfo[] = [];
  for (let i = 0; i < objectCount; i += 1) {
    if (formatVersion >= 14) {
      metaReader.align(4);
    }
    const pathId =
      formatVersion >= 14
        ? metaReader.readI64().toString()
        : BigInt(metaReader.readI32()).toString();
    const byteStartRel =
      formatVersion >= 22
        ? Number(metaReader.readU64())
        : metaReader.readU32();
    const byteSize = metaReader.readU32();
    const typeId = metaReader.readI32();
    let classId = typeId;
    if (formatVersion < 16) {
      classId = metaReader.readU16();
      metaReader.readU16(); // isDestroyed
    } else if (typeId >= 0 && typeId < types.length) {
      classId = types[typeId].classId;
    }

    if (formatVersion === 15 || formatVersion === 16) {
      metaReader.readU8(); // stripped
    }

    const absStart = dataOffset + byteStartRel;
    if (absStart < dataOffset || absStart + byteSize > fileSize) {
      throw new UnitySerializedFileError(
        `Object pathID=${pathId} range [${absStart}, ${absStart + byteSize}] exceeds file bounds (${fileSize}).`,
      );
    }

    objects.push({
      pathId,
      byteStart: byteStartRel,
      byteSize,
      typeId,
      classId,
      className: UNITY_CLASS_IDS[classId] ?? `Class_${classId}`,
    });
  }

  // Script types (v11+)
  const scriptTypes: UnitySerializedScriptRef[] = [];
  if (formatVersion >= 11) {
    const scriptCount = metaReader.readI32();
    if (scriptCount < 0 || scriptCount > MAX_OBJECT_COUNT) {
      throw new UnitySerializedFileError(`Invalid script type count: ${scriptCount}`);
    }
    for (let i = 0; i < scriptCount; i += 1) {
      const localSerializedFileIndex = metaReader.readI32();
      let localIdentifierInFile = '0';
      if (formatVersion >= 14) {
        metaReader.align(4);
        localIdentifierInFile = metaReader.readI64().toString();
      } else {
        localIdentifierInFile = BigInt(metaReader.readI32()).toString();
      }
      scriptTypes.push({ localSerializedFileIndex, localIdentifierInFile });
    }
  }

  // External file references
  const externalsCount = metaReader.readI32();
  if (externalsCount < 0 || externalsCount > 50_000) {
    throw new UnitySerializedFileError(`Invalid externals count: ${externalsCount}`);
  }
  const externals: UnitySerializedFileExternal[] = [];
  for (let i = 0; i < externalsCount; i += 1) {
    const tempEmpty = formatVersion >= 6 ? metaReader.readCString(512) : '';
    const guidHex = formatVersion >= 5 ? metaReader.readHex(16) : '';
    const type = formatVersion >= 5 ? metaReader.readI32() : 0;
    const pathName = metaReader.readCString(1024);
    externals.push({ tempEmpty, guidHex, type, pathName });
  }

  const textAssets: UnityTextAssetRecord[] = [];
  const fontAssets: UnityFontAssetRecord[] = [];
  const monoScripts: UnityMonoScriptRecord[] = [];
  const monoScriptByPathId = new Map<string, UnityMonoScriptRecord>();
  const monoBehaviours: UnityMonoBehaviourRecord[] = [];

  // Pass 1: parse TextAssets, Fonts, and MonoScripts (ClassID 115) so MonoBehaviours can link scripts
  for (const obj of objects) {
    const absStart = dataOffset + obj.byteStart;
    const objBytes = bytes.subarray(absStart, absStart + obj.byteSize);

    if (obj.classId === 49) {
      try {
        const objReader = new BinaryReader(objBytes, !bigEndian);
        const nameRes = objReader.readAlignedString();
        const scriptLen = objReader.readI32();
        if (scriptLen >= 0 && objReader.pos + scriptLen <= objBytes.length) {
          const scriptBytesOffset = objReader.pos;
          const scriptRaw = objReader.readBytes(scriptLen);
          const isUtf8Text = isMostlyUtf8Text(scriptRaw);
          textAssets.push({
            pathId: obj.pathId,
            name: nameRes.text,
            scriptBytesOffset,
            scriptByteLength: scriptLen,
            text: isUtf8Text ? textDecoder.decode(scriptRaw) : '',
            isUtf8Text,
            dataOffsetInFile: absStart + scriptBytesOffset,
            rawObjectByteStart: obj.byteStart,
            rawObjectByteSize: obj.byteSize,
          });
        } else {
          warnings.push(`TextAsset pathID=${obj.pathId} has unexpected m_Script length (${scriptLen}).`);
        }
      } catch (err) {
        warnings.push(`Failed to parse TextAsset pathID=${obj.pathId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else if (obj.classId === 128) {
      try {
        const fontRecord = extractLegacyFontRecord(obj, objBytes, !bigEndian);
        if (fontRecord) {
          fontAssets.push(fontRecord);
        }
      } catch (err) {
        warnings.push(`Failed to inspect Font pathID=${obj.pathId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else if (obj.classId === 115) {
      try {
        const ms = extractMonoScriptRecord(obj, objBytes, !bigEndian);
        if (ms) {
          monoScripts.push(ms);
          monoScriptByPathId.set(ms.pathId, ms);
        }
      } catch (err) {
        warnings.push(`Failed to parse MonoScript pathID=${obj.pathId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // Pass 2: parse MonoBehaviour headers (ClassID 114) linked to local MonoScript definitions
  for (const obj of objects) {
    if (obj.classId !== 114) continue;
    const absStart = dataOffset + obj.byteStart;
    const objBytes = bytes.subarray(absStart, absStart + obj.byteSize);
    try {
      const mb = extractMonoBehaviourHeader(obj, objBytes, !bigEndian, monoScriptByPathId, Boolean(typeTreesByTypeIndex[obj.typeId]));
      if (mb) monoBehaviours.push(mb);
    } catch {
      // Skip malformed/custom header safely
    }
  }

  const header: UnitySerializedFileHeader = {
    metadataSize,
    fileSize,
    formatVersion,
    dataOffset,
    bigEndian,
    unityVersion,
    targetPlatform,
    enableTypeTree,
  };

  return {
    header,
    types,
    objects,
    scriptTypes,
    externals,
    textAssets,
    fontAssets,
    monoScripts,
    monoBehaviours,
    typeTreesByTypeIndex: enableTypeTree ? typeTreesByTypeIndex : undefined,
    warnings,
  };
}

function extractMonoScriptRecord(
  obj: UnitySerializedObjectInfo,
  objBytes: Uint8Array,
  littleEndian: boolean,
): UnityMonoScriptRecord | null {
  const r = new BinaryReader(objBytes, littleEndian);
  const name = r.readAlignedString().text;
  // m_ExecutionOrder (i32) + m_PropertiesHash (16 bytes)
  if (r.pos + 20 > objBytes.length) return null;
  r.readI32();
  r.readBytes(16);
  const className = r.readAlignedString().text;
  const namespace = r.readAlignedString().text;
  const assemblyName = r.readAlignedString().text;
  return {
    pathId: obj.pathId,
    name: name || className,
    className,
    namespace,
    assemblyName,
  };
}

function extractMonoBehaviourHeader(
  obj: UnitySerializedObjectInfo,
  objBytes: Uint8Array,
  littleEndian: boolean,
  monoScripts: Map<string, UnityMonoScriptRecord>,
  hasTypeTree: boolean,
): UnityMonoBehaviourRecord | null {
  if (objBytes.length < 32) return null;
  const r = new BinaryReader(objBytes, littleEndian);
  const gameObjectFileId = r.readI32();
  const gameObjectPathId = r.readI64().toString();
  const enabled = r.readU8() !== 0;
  r.align(4);
  const scriptFileId = r.readI32();
  const scriptPathId = r.readI64().toString();
  const name = r.readAlignedString().text;
  const linked = scriptFileId === 0 ? monoScripts.get(scriptPathId) : undefined;
  return {
    pathId: obj.pathId,
    typeId: obj.typeId,
    name,
    gameObjectFileId,
    gameObjectPathId,
    enabled,
    scriptFileId,
    scriptPathId,
    scriptClassName: linked?.className,
    scriptNamespace: linked?.namespace,
    scriptAssemblyName: linked?.assemblyName,
    hasTypeTree,
    rawObjectByteStart: obj.byteStart,
    rawObjectByteSize: obj.byteSize,
  };
}

function isSfntMagic(bytes: Uint8Array, offset: number): boolean {
  if (offset + 4 > bytes.length) return false;
  const b0 = bytes[offset];
  const b1 = bytes[offset + 1];
  const b2 = bytes[offset + 2];
  const b3 = bytes[offset + 3];
  // TrueType: 0x00010000, OpenType CFF: 'OTTO', Apple TrueType: 'true'
  return (
    (b0 === 0x00 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00) ||
    (b0 === 0x4f && b1 === 0x54 && b2 === 0x54 && b3 === 0x4f) ||
    (b0 === 0x74 && b1 === 0x72 && b2 === 0x75 && b3 === 0x65)
  );
}

function extractLegacyFontRecord(
  obj: UnitySerializedObjectInfo,
  objBytes: Uint8Array,
  littleEndian: boolean,
): UnityFontAssetRecord | null {
  const reader = new BinaryReader(objBytes, littleEndian);
  const nameRes = reader.readAlignedString();

  // Simple deterministic layout check for canonical Font objects (m_Name + m_LineSpacing + ... + m_FontData)
  // Scan for length-prefixed SFNT block aligned to 4 bytes inside object payload.
  const view = new DataView(objBytes.buffer, objBytes.byteOffset, objBytes.byteLength);
  for (let off = Math.ceil(reader.pos / 4) * 4; off + 8 <= objBytes.length; off += 4) {
    const candidateLen = view.getInt32(off, littleEndian);
    if (candidateLen >= 64 && candidateLen <= objBytes.length - off - 4 && isSfntMagic(objBytes, off + 4)) {
      const sfntBytes = objBytes.slice(off + 4, off + 4 + candidateLen);
      return {
        pathId: obj.pathId,
        name: nameRes.text || `Font_${obj.pathId}`,
        kind: 'legacy_font',
        fontDataOffsetInObject: off,
        fontDataLength: candidateLen,
        sfntBytes,
        isDynamic: true,
        rawObjectByteStart: obj.byteStart,
        rawObjectByteSize: obj.byteSize,
      };
    }
  }

  return {
    pathId: obj.pathId,
    name: nameRes.text || `Font_${obj.pathId}`,
    kind: 'legacy_font',
    isDynamic: false,
    rawObjectByteStart: obj.byteStart,
    rawObjectByteSize: obj.byteSize,
  };
}

export interface SerializedFilePatchOptions {
  /** Replace TextAsset `m_Script` payload keyed by object `pathId` */
  textAssetReplacements?: Record<string, string | Uint8Array>;
  /** Replace embedded legacy Font SFNT `m_FontData` payload keyed by object `pathId` */
  fontDataReplacements?: Record<string, Uint8Array>;
  /** Replace raw MonoBehaviour (or custom object) payload bytes keyed by `pathId` */
  monoBehaviourReplacements?: Record<string, Uint8Array>;
  /** Replace raw object payload bytes keyed by `pathId` */
  rawObjectReplacements?: Record<string, Uint8Array>;
}

export interface SerializedFileRebuildResult {
  bytes: Uint8Array;
  modifiedPathIds: string[];
  untouchedObjectCount: number;
  untouchedObjectsByteIdentical: boolean;
}

/**
 * Surgically rebuilds a Unity binary SerializedFile (v14–v22), modifying only the
 * targeted TextAsset, Font, MonoBehaviour, or raw objects while keeping every other
 * object payload byte-for-byte identical, preserving TypeTrees & script references,
 * and recalculating exact offsets and alignment.
 */
export function rebuildUnitySerializedFile(
  originalBytes: Uint8Array,
  patches: SerializedFilePatchOptions,
): SerializedFileRebuildResult {
  const parsed = parseUnitySerializedFile(originalBytes);
  const { header, types, objects, scriptTypes, externals } = parsed;

  if (
    header.formatVersion < SUPPORTED_WRITE_MIN_VERSION ||
    header.formatVersion > SUPPORTED_WRITE_MAX_VERSION
  ) {
    throw new UnitySerializedFileError(
      `Safe write-back is supported only for Unity SerializedFile v${SUPPORTED_WRITE_MIN_VERSION}–v${SUPPORTED_WRITE_MAX_VERSION} (got v${header.formatVersion}).`,
    );
  }
  const canPreserveTypeTrees =
    !header.enableTypeTree || types.every((t) => t.rawTypeTreeBytes && t.rawTypeTreeBytes.length > 0);
  if (!canPreserveTypeTrees) {
    throw new UnitySerializedFileError(
      'SerializedFile contains unparsed inline TypeTrees and is kept read-only to avoid corruption.',
    );
  }

  const textReps = patches.textAssetReplacements ?? {};
  const fontReps = patches.fontDataReplacements ?? {};
  const mbReps = patches.monoBehaviourReplacements ?? {};
  const rawReps = patches.rawObjectReplacements ?? {};
  const modifiedPathIds: string[] = [];

  const textAssetByPathId = new Map<string, UnityTextAssetRecord>();
  for (const ta of parsed.textAssets) {
    textAssetByPathId.set(ta.pathId, ta);
  }
  const fontByPathId = new Map<string, UnityFontAssetRecord>();
  for (const fa of parsed.fontAssets) {
    fontByPathId.set(fa.pathId, fa);
  }

  // Build new object payloads & align each object to 8 bytes (Unity standard since v14)
  const rebuiltPayloads: Uint8Array[] = [];
  const newOffsets: number[] = [];
  let cursor = 0;

  for (const obj of objects) {
    const absStart = header.dataOffset + obj.byteStart;
    const rawPayload = originalBytes.subarray(absStart, absStart + obj.byteSize);
    let nextPayload: Uint8Array = rawPayload;

    if (obj.pathId in textReps) {
      const ta = textAssetByPathId.get(obj.pathId);
      if (!ta) {
        throw new UnitySerializedFileError(`Target pathID=${obj.pathId} is not a valid TextAsset.`);
      }
      const repVal = textReps[obj.pathId];
      const newScriptBytes = typeof repVal === 'string' ? textEncoder.encode(repVal) : repVal;
      const writer = new BinaryWriter(!header.bigEndian);
      writer.writeAlignedString(ta.name);
      writer.writeAlignedBytes(newScriptBytes);
      nextPayload = writer.toUint8Array();
      modifiedPathIds.push(obj.pathId);
    } else if (obj.pathId in fontReps) {
      const fa = fontByPathId.get(obj.pathId);
      if (!fa || fa.fontDataOffsetInObject === undefined || fa.fontDataLength === undefined) {
        throw new UnitySerializedFileError(
          `Target Font pathID=${obj.pathId} has no safely replaceable m_FontData block.`,
        );
      }
      const newSfnt = fontReps[obj.pathId];
      const prefix = rawPayload.subarray(0, fa.fontDataOffsetInObject);
      const oldPaddedLen = Math.ceil(fa.fontDataLength / 4) * 4;
      const suffixStart = fa.fontDataOffsetInObject + 4 + oldPaddedLen;
      const suffix = suffixStart <= rawPayload.length ? rawPayload.subarray(suffixStart) : new Uint8Array(0);
      const writer = new BinaryWriter(!header.bigEndian);
      writer.writeBytes(prefix);
      writer.writeAlignedBytes(newSfnt);
      writer.writeBytes(suffix);
      nextPayload = writer.toUint8Array();
      modifiedPathIds.push(obj.pathId);
    } else if (obj.pathId in mbReps) {
      if (obj.classId !== 114) {
        throw new UnitySerializedFileError(`Target pathID=${obj.pathId} is not a MonoBehaviour (classId=${obj.classId}).`);
      }
      nextPayload = mbReps[obj.pathId];
      modifiedPathIds.push(obj.pathId);
    } else if (obj.pathId in rawReps) {
      nextPayload = rawReps[obj.pathId];
      modifiedPathIds.push(obj.pathId);
    }

    // Align object start to 8-byte boundary
    const pad = cursor % 8 === 0 ? 0 : 8 - (cursor % 8);
    if (pad > 0) {
      rebuiltPayloads.push(new Uint8Array(pad));
      cursor += pad;
    }
    newOffsets.push(cursor);
    rebuiltPayloads.push(nextPayload);
    cursor += nextPayload.length;
  }

  // Serialize metadata block
  const meta = new BinaryWriter(!header.bigEndian);
  meta.writeCString(header.unityVersion);
  meta.writeI32(header.targetPlatform);
  meta.writeU8(header.enableTypeTree ? 1 : 0);

  meta.writeI32(types.length);
  for (const t of types) {
    meta.writeI32(t.classId);
    if (header.formatVersion >= 16) {
      meta.writeU8(t.isStrippedType ? 1 : 0);
    }
    if (header.formatVersion >= 17) {
      meta.writeI16(t.scriptTypeIndex);
    }
    if ((header.formatVersion < 16 && t.classId < 0) || (header.formatVersion >= 16 && t.classId === 114)) {
      meta.writeBytes(hexToBytes(t.scriptIdHex ?? '0'.repeat(32)));
    }
    meta.writeBytes(hexToBytes(t.oldTypeHashHex ?? '0'.repeat(32)));
    if (header.enableTypeTree && t.rawTypeTreeBytes) {
      meta.writeBytes(t.rawTypeTreeBytes);
    }
  }

  meta.writeI32(objects.length);
  for (let i = 0; i < objects.length; i += 1) {
    const obj = objects[i];
    meta.align(4);
    meta.writeI64(BigInt(obj.pathId));
    if (header.formatVersion >= 22) {
      meta.writeU64(BigInt(newOffsets[i]));
    } else {
      meta.writeU32(newOffsets[i]);
    }
    const payloadLen = getPayloadByteLengthForObject(rebuiltPayloads, i, newOffsets);
    meta.writeU32(payloadLen);
    meta.writeI32(obj.typeId);
    if (header.formatVersion < 16) {
      meta.writeU16(obj.classId);
      meta.writeU16(0);
    }
    if (header.formatVersion === 15 || header.formatVersion === 16) {
      meta.writeU8(0);
    }
  }

  // Script types preserved verbatim
  meta.writeI32(scriptTypes.length);
  for (const st of scriptTypes) {
    meta.writeI32(st.localSerializedFileIndex);
    meta.align(4);
    meta.writeI64(BigInt(st.localIdentifierInFile));
  }

  // Externals
  meta.writeI32(externals.length);
  for (const ext of externals) {
    meta.writeCString(ext.tempEmpty);
    meta.writeBytes(hexToBytes(ext.guidHex || '0'.repeat(32)));
    meta.writeI32(ext.type);
    meta.writeCString(ext.pathName);
  }

  const metaBytes = meta.toUint8Array();
  const headerSize = header.formatVersion >= 22 ? 48 : 20;
  const dataOffset = Math.max(headerSize + metaBytes.length, 16);
  const alignedDataOffset = Math.ceil(dataOffset / 16) * 16;
  const totalFileSize = alignedDataOffset + cursor;

  const out = new BinaryWriter(false); // Unity header fields are always big-endian
  if (header.formatVersion >= 22) {
    out.writeU32(0);
    out.writeU32(0);
    out.writeU32(header.formatVersion);
    out.writeU32(0);
    out.writeU8(header.bigEndian ? 1 : 0);
    out.writeBytes(new Uint8Array(3));
    out.writeU32(metaBytes.length);
    out.writeU64(BigInt(totalFileSize));
    out.writeU64(BigInt(alignedDataOffset));
    out.writeU64(0n);
  } else {
    out.writeU32(metaBytes.length);
    out.writeU32(totalFileSize);
    out.writeU32(header.formatVersion);
    out.writeU32(alignedDataOffset);
    out.writeU8(header.bigEndian ? 1 : 0);
    out.writeBytes(new Uint8Array(3));
  }

  out.writeBytes(metaBytes);
  const headerPad = alignedDataOffset - (headerSize + metaBytes.length);
  if (headerPad > 0) {
    out.writeBytes(new Uint8Array(headerPad));
  }
  for (const chunk of rebuiltPayloads) {
    out.writeBytes(chunk);
  }

  const finalBytes = out.toUint8Array();

  // Self-verify untouched objects are byte-for-byte identical
  const reparsed = parseUnitySerializedFile(finalBytes);
  const modSet = new Set(modifiedPathIds);
  let untouchedCount = 0;
  let allUntouchedIdentical = true;
  for (const origObj of objects) {
    if (modSet.has(origObj.pathId)) continue;
    untouchedCount += 1;
    const nextObj = reparsed.objects.find((o) => o.pathId === origObj.pathId);
    if (!nextObj || nextObj.byteSize !== origObj.byteSize) {
      allUntouchedIdentical = false;
      break;
    }
    const origSlice = originalBytes.subarray(
      header.dataOffset + origObj.byteStart,
      header.dataOffset + origObj.byteStart + origObj.byteSize,
    );
    const nextSlice = finalBytes.subarray(
      reparsed.header.dataOffset + nextObj.byteStart,
      reparsed.header.dataOffset + nextObj.byteStart + nextObj.byteSize,
    );
    for (let j = 0; j < origSlice.length; j += 1) {
      if (origSlice[j] !== nextSlice[j]) {
        allUntouchedIdentical = false;
        break;
      }
    }
    if (!allUntouchedIdentical) break;
  }

  return {
    bytes: finalBytes,
    modifiedPathIds,
    untouchedObjectCount: untouchedCount,
    untouchedObjectsByteIdentical: allUntouchedIdentical,
  };
}

function getPayloadByteLengthForObject(
  chunks: Uint8Array[],
  objectIndex: number,
  offsets: number[],
): number {
  const targetOffset = offsets[objectIndex];
  let pos = 0;
  for (const chunk of chunks) {
    if (pos === targetOffset) {
      return chunk.length;
    }
    pos += chunk.length;
  }
  return 0;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '').padEnd(32, '0').slice(0, 32);
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Helper to build a valid Unity SerializedFile (v22 or v17) containing TextAssets
 * and optional legacy Font objects. Used for packaging new resource assets and
 * deterministic round-trip regression testing without proprietary game files.
 */
export function buildUnitySerializedFile(params: {
  unityVersion: string;
  formatVersion?: number;
  targetPlatform?: number;
  textAssets: Array<{ pathId: bigint; name: string; content: string | Uint8Array }>;
  fontAssets?: Array<{ pathId: bigint; name: string; sfntBytes: Uint8Array }>;
  extraObjects?: Array<{ pathId: bigint; classId: number; payload: Uint8Array }>;
}): Uint8Array {
  const formatVersion = params.formatVersion ?? 22;
  const targetPlatform = params.targetPlatform ?? 19; // StandaloneWindows64
  const littleEndian = true;

  const types: UnitySerializedTypeInfo[] = [];
  const typeIndexByClass = new Map<number, number>();
  const ensureType = (classId: number): number => {
    const existing = typeIndexByClass.get(classId);
    if (existing !== undefined) return existing;
    const idx = types.length;
    types.push({
      classId,
      isStrippedType: false,
      scriptTypeIndex: -1,
      oldTypeHashHex: '00'.repeat(16),
    });
    typeIndexByClass.set(classId, idx);
    return idx;
  };

  interface ObjSpec {
    pathId: bigint;
    typeId: number;
    classId: number;
    payload: Uint8Array;
  }
  const objSpecs: ObjSpec[] = [];

  for (const ta of params.textAssets) {
    const typeId = ensureType(49);
    const w = new BinaryWriter(littleEndian);
    w.writeAlignedString(ta.name);
    w.writeAlignedBytes(typeof ta.content === 'string' ? textEncoder.encode(ta.content) : ta.content);
    objSpecs.push({ pathId: ta.pathId, typeId, classId: 49, payload: w.toUint8Array() });
  }

  for (const fa of params.fontAssets ?? []) {
    const typeId = ensureType(128);
    const w = new BinaryWriter(littleEndian);
    w.writeAlignedString(fa.name);
    w.writeI32(0); // m_LineSpacing stub header
    w.writeAlignedBytes(fa.sfntBytes);
    objSpecs.push({ pathId: fa.pathId, typeId, classId: 128, payload: w.toUint8Array() });
  }

  for (const ex of params.extraObjects ?? []) {
    const typeId = ensureType(ex.classId);
    objSpecs.push({ pathId: ex.pathId, typeId, classId: ex.classId, payload: ex.payload });
  }

  const dataWriter = new BinaryWriter(littleEndian);
  const offsets: number[] = [];
  for (const spec of objSpecs) {
    dataWriter.align(8);
    offsets.push(dataWriter.length);
    dataWriter.writeBytes(spec.payload);
  }
  const dataBytes = dataWriter.toUint8Array();

  const meta = new BinaryWriter(littleEndian);
  meta.writeCString(params.unityVersion);
  meta.writeI32(targetPlatform);
  meta.writeU8(0); // enableTypeTree = false
  meta.writeI32(types.length);
  for (const t of types) {
    meta.writeI32(t.classId);
    if (formatVersion >= 16) meta.writeU8(0);
    if (formatVersion >= 17) meta.writeI16(t.scriptTypeIndex);
    if ((formatVersion < 16 && t.classId < 0) || (formatVersion >= 16 && t.classId === 114)) {
      meta.writeBytes(new Uint8Array(16)); // scriptIdHash
    }
    meta.writeBytes(new Uint8Array(16)); // oldTypeHash
  }
  meta.writeI32(objSpecs.length);
  for (let i = 0; i < objSpecs.length; i += 1) {
    const spec = objSpecs[i];
    meta.align(4);
    meta.writeI64(spec.pathId);
    if (formatVersion >= 22) {
      meta.writeU64(BigInt(offsets[i]));
    } else {
      meta.writeU32(offsets[i]);
    }
    meta.writeU32(spec.payload.length);
    meta.writeI32(spec.typeId);
  }
  meta.writeI32(0); // script types
  meta.writeI32(0); // externals
  const metaBytes = meta.toUint8Array();

  const headerSize = formatVersion >= 22 ? 48 : 20;
  const alignedDataOffset = Math.ceil((headerSize + metaBytes.length) / 16) * 16;
  const totalFileSize = alignedDataOffset + dataBytes.length;

  const out = new BinaryWriter(false);
  if (formatVersion >= 22) {
    out.writeU32(0);
    out.writeU32(0);
    out.writeU32(formatVersion);
    out.writeU32(0);
    out.writeU8(0); // little-endian metadata
    out.writeBytes(new Uint8Array(3));
    out.writeU32(metaBytes.length);
    out.writeU64(BigInt(totalFileSize));
    out.writeU64(BigInt(alignedDataOffset));
    out.writeU64(0n);
  } else {
    out.writeU32(metaBytes.length);
    out.writeU32(totalFileSize);
    out.writeU32(formatVersion);
    out.writeU32(alignedDataOffset);
    out.writeU8(0);
    out.writeBytes(new Uint8Array(3));
  }
  out.writeBytes(metaBytes);
  const pad = alignedDataOffset - (headerSize + metaBytes.length);
  if (pad > 0) out.writeBytes(new Uint8Array(pad));
  out.writeBytes(dataBytes);
  return out.toUint8Array();
}

/**
 * Encodes a canonical Unity MonoScript (ClassID 115) payload linking a MonoBehaviour
 * back to its exact C# class name, namespace, and assembly.
 */
export function buildMonoScriptPayload(params: {
  name?: string;
  className: string;
  namespace: string;
  assemblyName?: string;
}): Uint8Array {
  const w = new BinaryWriter(true);
  w.writeAlignedString(params.name ?? params.className);
  w.writeI32(0); // m_ExecutionOrder
  w.writeBytes(new Uint8Array(16)); // m_PropertiesHash
  w.writeAlignedString(params.className);
  w.writeAlignedString(params.namespace);
  w.writeAlignedString(params.assemblyName ?? 'Assembly-CSharp.dll');
  return w.toUint8Array();
}

/**
 * Builds a Unity SerializedFile (v17–v22) with optional inline TypeTrees, MonoScripts,
 * MonoBehaviours, TextAssets, and legacy Fonts for realistic round-trip testing.
 */
export function buildUnitySerializedFileWithTypeTrees(params: {
  unityVersion: string;
  formatVersion?: number;
  targetPlatform?: number;
  enableTypeTree: boolean;
  types: Array<{
    classId: number;
    scriptTypeIndex?: number;
    scriptIdHex?: string;
    oldTypeHashHex?: string;
    rawTypeTreeBytes?: Uint8Array;
  }>;
  objects: Array<{
    pathId: bigint;
    typeId: number;
    payload: Uint8Array;
  }>;
  scriptTypes?: Array<{ localSerializedFileIndex: number; localIdentifierInFile: bigint }>;
}): Uint8Array {
  const formatVersion = params.formatVersion ?? 22;
  const targetPlatform = params.targetPlatform ?? 19;
  const littleEndian = true;

  const dataWriter = new BinaryWriter(littleEndian);
  const offsets: number[] = [];
  for (const obj of params.objects) {
    dataWriter.align(8);
    offsets.push(dataWriter.length);
    dataWriter.writeBytes(obj.payload);
  }
  const dataBytes = dataWriter.toUint8Array();

  const meta = new BinaryWriter(littleEndian);
  meta.writeCString(params.unityVersion);
  meta.writeI32(targetPlatform);
  meta.writeU8(params.enableTypeTree ? 1 : 0);

  meta.writeI32(params.types.length);
  for (const t of params.types) {
    meta.writeI32(t.classId);
    if (formatVersion >= 16) meta.writeU8(0);
    if (formatVersion >= 17) meta.writeI16(t.scriptTypeIndex ?? -1);
    if (t.classId === 114) {
      meta.writeBytes(hexToBytes(t.scriptIdHex ?? '0'.repeat(32)));
    }
    meta.writeBytes(hexToBytes(t.oldTypeHashHex ?? '0'.repeat(32)));
    if (params.enableTypeTree) {
      if (!t.rawTypeTreeBytes) {
        throw new UnitySerializedFileError(`Missing rawTypeTreeBytes for classId=${t.classId} when enableTypeTree=true.`);
      }
      meta.writeBytes(t.rawTypeTreeBytes);
    }
  }

  meta.writeI32(params.objects.length);
  for (let i = 0; i < params.objects.length; i += 1) {
    const obj = params.objects[i];
    meta.align(4);
    meta.writeI64(obj.pathId);
    if (formatVersion >= 22) meta.writeU64(BigInt(offsets[i]));
    else meta.writeU32(offsets[i]);
    meta.writeU32(obj.payload.length);
    meta.writeI32(obj.typeId);
  }

  const scriptTypes = params.scriptTypes ?? [];
  meta.writeI32(scriptTypes.length);
  for (const st of scriptTypes) {
    meta.writeI32(st.localSerializedFileIndex);
    meta.align(4);
    meta.writeI64(st.localIdentifierInFile);
  }

  meta.writeI32(0); // externals
  const metaBytes = meta.toUint8Array();
  const headerSize = formatVersion >= 22 ? 48 : 20;
  const alignedDataOffset = Math.ceil((headerSize + metaBytes.length) / 16) * 16;
  const totalFileSize = alignedDataOffset + dataBytes.length;

  const out = new BinaryWriter(false);
  if (formatVersion >= 22) {
    out.writeU32(0);
    out.writeU32(0);
    out.writeU32(formatVersion);
    out.writeU32(0);
    out.writeU8(0);
    out.writeBytes(new Uint8Array(3));
    out.writeU32(metaBytes.length);
    out.writeU64(BigInt(totalFileSize));
    out.writeU64(BigInt(alignedDataOffset));
    out.writeU64(0n);
  } else {
    out.writeU32(metaBytes.length);
    out.writeU32(totalFileSize);
    out.writeU32(formatVersion);
    out.writeU32(alignedDataOffset);
    out.writeU8(0);
    out.writeBytes(new Uint8Array(3));
  }
  out.writeBytes(metaBytes);
  const pad = alignedDataOffset - (headerSize + metaBytes.length);
  if (pad > 0) out.writeBytes(new Uint8Array(pad));
  out.writeBytes(dataBytes);
  return out.toUint8Array();
}
