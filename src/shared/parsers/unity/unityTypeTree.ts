/**
 * Full Unity TypeTree AST reader, writer, and lossless recursive binary object
 * deserializer / serializer.
 *
 * Supports Unity SerializedFile format v10, v12–v22+ TypeTrees including:
 * - Common string buffer (offset bit 0x80000000)
 * - Alignment meta flag (0x4000 kAlignBytesFlag)
 * - Primitives, aligned UTF-8 strings, nested structs, vectors/Arrays, maps, PPtrs, TypelessData
 * - Lossless round-tripping of booleans, enums, floats, pointers, arrays, and unknown fields
 */

const textDecoder = new TextDecoder('utf-8', { fatal: false });
const textEncoder = new TextEncoder();

const MAX_NODES = 100_000;
const MAX_STRING_BYTES = 16 * 1024 * 1024;
const MAX_ARRAY_ELEMENTS = 1_000_000;
const MAX_DEPTH = 64;

export const ALIGN_BYTES_FLAG = 0x4000;
export const COMMON_STRING_FLAG = 0x80000000;

/**
 * Subset of Unity's built-in CommonString buffer (standard across Unity 5–6).
 * Offsets match Unity's internal SerializedFile CommonString table.
 */
export const UNITY_COMMON_STRINGS: Record<number, string> = {
  0: 'AABB',
  5: 'AnimationClip',
  19: 'AnimationCurve',
  34: 'AnimationState',
  49: 'Array',
  55: 'Base',
  60: 'BitField',
  69: 'bitset',
  76: 'bool',
  81: 'char',
  86: 'ColorRGBA',
  96: 'Component',
  106: 'data',
  111: 'deque',
  117: 'double',
  124: 'dynamic_array',
  138: 'FastPropertyName',
  155: 'first',
  161: 'float',
  167: 'Font',
  172: 'GameObject',
  183: 'Generic Mono',
  196: 'GradientNEW',
  208: 'GUID',
  213: 'GUIStyle',
  222: 'int',
  226: 'list',
  231: 'long long',
  241: 'map',
  245: 'Matrix4x4f',
  256: 'MdFour',
  263: 'MonoBehaviour',
  277: 'MonoScript',
  288: 'm_ByteSize',
  299: 'm_Curve',
  307: 'm_EditorClassIdentifier',
  331: 'm_EditorHideFlags',
  349: 'm_Enabled',
  359: 'm_ExtensionPtr',
  374: 'm_GameObject',
  387: 'm_Index',
  395: 'm_IsArray',
  405: 'm_IsStatic',
  416: 'm_MetaFlag',
  427: 'm_Name',
  434: 'm_ObjectHideFlags',
  452: 'm_PrefabInternal',
  469: 'm_PrefabParentObject',
  490: 'm_Script',
  499: 'm_StaticEditorFlags',
  519: 'm_Type',
  526: 'm_Version',
  536: 'Object',
  543: 'pair',
  548: 'PPtr<Component>',
  564: 'PPtr<GameObject>',
  581: 'PPtr<Material>',
  596: 'PPtr<MonoBehaviour>',
  616: 'PPtr<MonoScript>',
  633: 'PPtr<Object>',
  646: 'PPtr<Prefab>',
  659: 'PPtr<Sprite>',
  672: 'PPtr<TextAsset>',
  688: 'PPtr<Texture>',
  702: 'PPtr<Texture2D>',
  718: 'PPtr<Transform>',
  734: 'Prefab',
  741: 'Quaternionf',
  753: 'Rectf',
  760: 'RectInt',
  768: 'RectOffset',
  779: 'second',
  786: 'set',
  790: 'short',
  796: 'SInt16',
  803: 'SInt32',
  810: 'SInt64',
  817: 'SInt8',
  823: 'staticvector',
  836: 'string',
  843: 'TextAsset',
  853: 'TextMesh',
  862: 'Texture',
  870: 'Texture2D',
  880: 'Transform',
  890: 'TypelessData',
  903: 'UInt16',
  910: 'UInt32',
  917: 'UInt64',
  924: 'UInt8',
  930: 'unsigned int',
  943: 'unsigned long long',
  962: 'unsigned short',
  977: 'vector',
  984: 'Vector2f',
  993: 'Vector3f',
  1002: 'Vector4f',
  1011: 'm_ScriptingClassIdentifier',
  1038: 'Gradient',
  1047: 'Type*',
  1053: 'int2_storage',
  1066: 'int3_storage',
  1079: 'BoundsInt',
  1089: 'm_CorrespondingSourceObject',
  1117: 'm_PrefabInstance',
  1134: 'm_PrefabAsset',
  1148: 'FileSize',
  1157: 'Hash128',
};

export interface UnityTypeTreeNode {
  version: number;
  level: number;
  typeFlags: number;
  typeStrOffset: number;
  nameStrOffset: number;
  byteSize: number;
  index: number;
  metaFlag: number;
  refTypeHash?: bigint;
  type: string;
  name: string;
}

export interface UnityTypeTree {
  formatVersion: number;
  nodes: UnityTypeTreeNode[];
  stringBuffer: Uint8Array;
  typeDependencies: number[];
  /** Original raw serialized bytes for lossless preservation on rebuild */
  rawBytes: Uint8Array;
}

export type UnityValue =
  | null
  | boolean
  | number
  | bigint
  | string
  | Uint8Array
  | UnityValue[]
  | { [key: string]: UnityValue };

export class UnityTypeTreeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnityTypeTreeError';
  }
}

function readCStringFromBuffer(buf: Uint8Array, offset: number): string {
  if (offset < 0 || offset >= buf.length) return `str_${offset}`;
  let end = offset;
  while (end < buf.length && buf[end] !== 0) {
    end += 1;
    if (end - offset > 4096) break;
  }
  return textDecoder.decode(buf.subarray(offset, end));
}

function resolveTypeTreeString(strBuf: Uint8Array, rawOffset: number): string {
  if ((rawOffset & COMMON_STRING_FLAG) !== 0) {
    const idx = rawOffset & 0x7fffffff;
    return UNITY_COMMON_STRINGS[idx] ?? `Common_${idx}`;
  }
  return readCStringFromBuffer(strBuf, rawOffset >>> 0);
}

/**
 * Parses a Unity binary TypeTree blob (v10, v12–v22+) into a structured AST
 * while retaining `rawBytes` so headers can be preserved losslessly on write-back.
 */
export function parseTypeTreeBlob(
  bytes: Uint8Array,
  startOffset: number,
  formatVersion: number,
  littleEndian: boolean,
): { typeTree: UnityTypeTree; bytesRead: number } {
  if (formatVersion < 10 || (formatVersion > 10 && formatVersion < 12)) {
    throw new UnityTypeTreeError(`Legacy TypeTree format (v${formatVersion}) is not supported.`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = startOffset;
  const ensure = (n: number): void => {
    if (n < 0 || pos + n > bytes.length) {
      throw new UnityTypeTreeError(`Unexpected EOF reading TypeTree at ${pos} (need ${n}).`);
    }
  };

  ensure(8);
  const nodeCount = view.getInt32(pos, littleEndian);
  pos += 4;
  const stringBufferSize = view.getInt32(pos, littleEndian);
  pos += 4;

  if (nodeCount < 0 || nodeCount > MAX_NODES || stringBufferSize < 0 || stringBufferSize > MAX_STRING_BYTES) {
    throw new UnityTypeTreeError(`Invalid TypeTree counts: nodes=${nodeCount}, strings=${stringBufferSize}.`);
  }

  const nodeSize = formatVersion >= 19 ? 32 : 24;
  ensure(nodeCount * nodeSize + stringBufferSize);

  const rawNodes: Array<Omit<UnityTypeTreeNode, 'type' | 'name'>> = [];
  for (let i = 0; i < nodeCount; i += 1) {
    const version = view.getUint16(pos, littleEndian);
    const level = bytes[pos + 2];
    const typeFlags = bytes[pos + 3];
    const typeStrOffset = view.getUint32(pos + 4, littleEndian);
    const nameStrOffset = view.getUint32(pos + 8, littleEndian);
    const byteSize = view.getInt32(pos + 12, littleEndian);
    const index = view.getInt32(pos + 16, littleEndian);
    const metaFlag = view.getInt32(pos + 20, littleEndian);
    let refTypeHash: bigint | undefined;
    if (formatVersion >= 19) {
      refTypeHash = view.getBigUint64(pos + 24, littleEndian);
    }
    pos += nodeSize;
    rawNodes.push({
      version,
      level,
      typeFlags,
      typeStrOffset,
      nameStrOffset,
      byteSize,
      index,
      metaFlag,
      refTypeHash,
    });
  }

  const stringBuffer = bytes.slice(pos, pos + stringBufferSize);
  pos += stringBufferSize;

  const typeDependencies: number[] = [];
  if (formatVersion >= 21) {
    ensure(4);
    const refCount = view.getInt32(pos, littleEndian);
    pos += 4;
    if (refCount < 0 || refCount > MAX_NODES) {
      throw new UnityTypeTreeError(`Invalid TypeTree dependency count: ${refCount}.`);
    }
    ensure(refCount * 4);
    for (let i = 0; i < refCount; i += 1) {
      typeDependencies.push(view.getInt32(pos, littleEndian));
      pos += 4;
    }
  }

  const nodes: UnityTypeTreeNode[] = rawNodes.map((n) => ({
    ...n,
    type: resolveTypeTreeString(stringBuffer, n.typeStrOffset),
    name: resolveTypeTreeString(stringBuffer, n.nameStrOffset),
  }));

  const rawBytes = bytes.slice(startOffset, pos);
  return {
    typeTree: {
      formatVersion,
      nodes,
      stringBuffer,
      typeDependencies,
      rawBytes,
    },
    bytesRead: pos - startOffset,
  };
}

/**
 * Helper to construct a Unity TypeTree blob from a declarative field schema.
 * Useful for building self-describing SerializedFiles and round-trip fixtures.
 */
export interface SimpleTypeTreeField {
  type: string;
  name: string;
  metaFlag?: number;
  version?: number;
  typeFlags?: number;
  children?: SimpleTypeTreeField[];
}

export function buildTypeTree(
  root: SimpleTypeTreeField,
  formatVersion = 22,
  littleEndian = true,
): UnityTypeTree {
  const stringBytes: number[] = [];
  const stringOffsets = new Map<string, number>();

  const addString = (s: string): number => {
    const existing = stringOffsets.get(s);
    if (existing !== undefined) return existing;
    const offset = stringBytes.length;
    const enc = textEncoder.encode(s);
    for (let i = 0; i < enc.length; i += 1) stringBytes.push(enc[i]);
    stringBytes.push(0);
    stringOffsets.set(s, offset);
    return offset;
  };

  const nodes: UnityTypeTreeNode[] = [];

  const visit = (field: SimpleTypeTreeField, level: number): void => {
    const byteSize = getFixedPrimitiveByteSize(field.type);
    const node: UnityTypeTreeNode = {
      version: field.version ?? 1,
      level,
      typeFlags: field.typeFlags ?? (field.type === 'Array' ? 1 : 0),
      typeStrOffset: addString(field.type),
      nameStrOffset: addString(field.name),
      byteSize,
      index: nodes.length,
      metaFlag: field.metaFlag ?? (field.type === 'string' || field.type === 'bool' || field.type === 'Array' ? ALIGN_BYTES_FLAG : 0),
      refTypeHash: formatVersion >= 19 ? 0n : undefined,
      type: field.type,
      name: field.name,
    };
    nodes.push(node);
    for (const child of field.children ?? []) {
      visit(child, level + 1);
    }
  };

  visit(root, 0);

  const stringBuffer = Uint8Array.from(stringBytes);
  const nodeSize = formatVersion >= 19 ? 32 : 24;
  const depsLen = formatVersion >= 21 ? 4 : 0;
  const rawBytes = new Uint8Array(8 + nodes.length * nodeSize + stringBuffer.length + depsLen);
  const view = new DataView(rawBytes.buffer);
  let pos = 0;
  view.setInt32(pos, nodes.length, littleEndian);
  pos += 4;
  view.setInt32(pos, stringBuffer.length, littleEndian);
  pos += 4;
  for (const n of nodes) {
    view.setUint16(pos, n.version, littleEndian);
    rawBytes[pos + 2] = n.level;
    rawBytes[pos + 3] = n.typeFlags;
    view.setUint32(pos + 4, n.typeStrOffset, littleEndian);
    view.setUint32(pos + 8, n.nameStrOffset, littleEndian);
    view.setInt32(pos + 12, n.byteSize, littleEndian);
    view.setInt32(pos + 16, n.index, littleEndian);
    view.setInt32(pos + 20, n.metaFlag, littleEndian);
    if (formatVersion >= 19) {
      view.setBigUint64(pos + 24, n.refTypeHash ?? 0n, littleEndian);
    }
    pos += nodeSize;
  }
  rawBytes.set(stringBuffer, pos);
  pos += stringBuffer.length;
  if (formatVersion >= 21) {
    view.setInt32(pos, 0, littleEndian);
  }

  return {
    formatVersion,
    nodes,
    stringBuffer,
    typeDependencies: [],
    rawBytes,
  };
}

function getFixedPrimitiveByteSize(type: string): number {
  switch (type) {
    case 'bool':
    case 'SInt8':
    case 'UInt8':
    case 'char':
      return 1;
    case 'SInt16':
    case 'short':
    case 'UInt16':
    case 'unsigned short':
      return 2;
    case 'SInt32':
    case 'int':
    case 'UInt32':
    case 'unsigned int':
    case 'Type*':
    case 'float':
      return 4;
    case 'SInt64':
    case 'long long':
    case 'UInt64':
    case 'unsigned long long':
    case 'FileSize':
    case 'double':
      return 8;
    default:
      return -1;
  }
}

function getDirectChildrenRange(nodes: UnityTypeTreeNode[], startIdx: number): number[] {
  const parentLevel = nodes[startIdx].level;
  const children: number[] = [];
  for (let i = startIdx + 1; i < nodes.length; i += 1) {
    const lvl = nodes[i].level;
    if (lvl <= parentLevel) break;
    if (lvl === parentLevel + 1) children.push(i);
  }
  return children;
}

class TreeReader {
  private view: DataView;
  public pos = 0;

  constructor(private bytes: Uint8Array, private littleEndian: boolean) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  ensure(n: number): void {
    if (n < 0 || this.pos + n > this.bytes.length) {
      throw new UnityTypeTreeError(`EOF reading TypeTree object at ${this.pos} (need ${n}, len ${this.bytes.length}).`);
    }
  }

  align(boundary = 4): void {
    const rem = this.pos % boundary;
    if (rem !== 0) {
      const pad = boundary - rem;
      if (this.pos + pad <= this.bytes.length) {
        this.pos += pad;
      }
    }
  }

  readPrimitive(type: string): UnityValue | undefined {
    switch (type) {
      case 'bool':
        this.ensure(1);
        return this.bytes[this.pos++] !== 0;
      case 'SInt8':
        this.ensure(1);
        return this.view.getInt8(this.pos++);
      case 'UInt8':
      case 'char':
        this.ensure(1);
        return this.bytes[this.pos++];
      case 'SInt16':
      case 'short': {
        this.ensure(2);
        const v = this.view.getInt16(this.pos, this.littleEndian);
        this.pos += 2;
        return v;
      }
      case 'UInt16':
      case 'unsigned short': {
        this.ensure(2);
        const v = this.view.getUint16(this.pos, this.littleEndian);
        this.pos += 2;
        return v;
      }
      case 'SInt32':
      case 'int':
      case 'Type*': {
        this.ensure(4);
        const v = this.view.getInt32(this.pos, this.littleEndian);
        this.pos += 4;
        return v;
      }
      case 'UInt32':
      case 'unsigned int': {
        this.ensure(4);
        const v = this.view.getUint32(this.pos, this.littleEndian);
        this.pos += 4;
        return v;
      }
      case 'SInt64':
      case 'long long': {
        this.ensure(8);
        const v = this.view.getBigInt64(this.pos, this.littleEndian);
        this.pos += 8;
        return v;
      }
      case 'UInt64':
      case 'unsigned long long':
      case 'FileSize': {
        this.ensure(8);
        const v = this.view.getBigUint64(this.pos, this.littleEndian);
        this.pos += 8;
        return v;
      }
      case 'float': {
        this.ensure(4);
        const v = this.view.getFloat32(this.pos, this.littleEndian);
        this.pos += 4;
        return v;
      }
      case 'double': {
        this.ensure(8);
        const v = this.view.getFloat64(this.pos, this.littleEndian);
        this.pos += 8;
        return v;
      }
      default:
        return undefined;
    }
  }

  readBytes(len: number): Uint8Array {
    this.ensure(len);
    const out = this.bytes.slice(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }
}

class TreeWriter {
  private chunks: Uint8Array[] = [];
  private len = 0;

  constructor(private littleEndian: boolean) {}

  private push(b: Uint8Array): void {
    this.chunks.push(b);
    this.len += b.length;
  }

  align(boundary = 4): void {
    const rem = this.len % boundary;
    if (rem !== 0) {
      this.push(new Uint8Array(boundary - rem));
    }
  }

  writePrimitive(type: string, value: UnityValue): boolean {
    switch (type) {
      case 'bool':
        this.push(Uint8Array.of(value ? 1 : 0));
        return true;
      case 'SInt8': {
        const b = new Uint8Array(1);
        new DataView(b.buffer).setInt8(0, Number(value ?? 0));
        this.push(b);
        return true;
      }
      case 'UInt8':
      case 'char':
        this.push(Uint8Array.of(Number(value ?? 0) & 0xff));
        return true;
      case 'SInt16':
      case 'short': {
        const b = new Uint8Array(2);
        new DataView(b.buffer).setInt16(0, Number(value ?? 0), this.littleEndian);
        this.push(b);
        return true;
      }
      case 'UInt16':
      case 'unsigned short': {
        const b = new Uint8Array(2);
        new DataView(b.buffer).setUint16(0, Number(value ?? 0), this.littleEndian);
        this.push(b);
        return true;
      }
      case 'SInt32':
      case 'int':
      case 'Type*': {
        const b = new Uint8Array(4);
        new DataView(b.buffer).setInt32(0, Number(value ?? 0), this.littleEndian);
        this.push(b);
        return true;
      }
      case 'UInt32':
      case 'unsigned int': {
        const b = new Uint8Array(4);
        new DataView(b.buffer).setUint32(0, Number(value ?? 0), this.littleEndian);
        this.push(b);
        return true;
      }
      case 'SInt64':
      case 'long long': {
        const b = new Uint8Array(8);
        const bi = typeof value === 'bigint' ? value : BigInt(Number(value ?? 0));
        new DataView(b.buffer).setBigInt64(0, bi, this.littleEndian);
        this.push(b);
        return true;
      }
      case 'UInt64':
      case 'unsigned long long':
      case 'FileSize': {
        const b = new Uint8Array(8);
        const bi = typeof value === 'bigint' ? value : BigInt(Number(value ?? 0));
        new DataView(b.buffer).setBigUint64(0, bi, this.littleEndian);
        this.push(b);
        return true;
      }
      case 'float': {
        const b = new Uint8Array(4);
        new DataView(b.buffer).setFloat32(0, Number(value ?? 0), this.littleEndian);
        this.push(b);
        return true;
      }
      case 'double': {
        const b = new Uint8Array(8);
        new DataView(b.buffer).setFloat64(0, Number(value ?? 0), this.littleEndian);
        this.push(b);
        return true;
      }
      default:
        return false;
    }
  }

  writeBytes(bytes: Uint8Array): void {
    this.push(bytes);
  }

  writeI32(v: number): void {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v, this.littleEndian);
    this.push(b);
  }

  toUint8Array(): Uint8Array {
    const out = new Uint8Array(this.len);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }
}

/**
 * Deserializes a raw Unity object payload using its TypeTree AST.
 * Returns both the decoded value tree and `trailingBytes` if any extra bytes
 * exist after the tree so round-tripping stays lossless.
 */
export function readObjectByTypeTree(
  bytes: Uint8Array,
  typeTree: UnityTypeTree,
  littleEndian = true,
): { value: { [key: string]: UnityValue }; bytesConsumed: number; trailingBytes: Uint8Array } {
  if (!typeTree.nodes.length) {
    throw new UnityTypeTreeError('TypeTree has no nodes.');
  }
  const reader = new TreeReader(bytes, littleEndian);

  const readNode = (nodeIdx: number, depth: number): UnityValue => {
    if (depth > MAX_DEPTH) {
      throw new UnityTypeTreeError('TypeTree recursion depth limit exceeded.');
    }
    const node = typeTree.nodes[nodeIdx];
    const children = getDirectChildrenRange(typeTree.nodes, nodeIdx);
    const shouldAlign = (node.metaFlag & ALIGN_BYTES_FLAG) !== 0;

    let result: UnityValue;
    const prim = reader.readPrimitive(node.type);
    if (prim !== undefined) {
      result = prim;
    } else if (node.type === 'string') {
      const size = Number(reader.readPrimitive('SInt32'));
      if (size < 0 || size > MAX_STRING_BYTES) {
        throw new UnityTypeTreeError(`Invalid TypeTree string length: ${size}`);
      }
      const raw = reader.readBytes(size);
      reader.align(4);
      result = textDecoder.decode(raw);
    } else if (node.type === 'TypelessData') {
      const size = Number(reader.readPrimitive('SInt32'));
      if (size < 0 || size > MAX_STRING_BYTES) {
        throw new UnityTypeTreeError(`Invalid TypelessData length: ${size}`);
      }
      result = reader.readBytes(size);
    } else if (node.type === 'Array') {
      const size = Number(reader.readPrimitive('SInt32'));
      if (size < 0 || size > MAX_ARRAY_ELEMENTS) {
        throw new UnityTypeTreeError(`Invalid Array size: ${size}`);
      }
      const dataChildIdx = children.find((idx) => typeTree.nodes[idx].name === 'data') ?? children[1];
      if (dataChildIdx === undefined) {
        throw new UnityTypeTreeError('Array TypeTree node is missing element definition.');
      }
      const dataNode = typeTree.nodes[dataChildIdx];
      if (dataNode.type === 'UInt8' || dataNode.type === 'SInt8' || dataNode.type === 'char') {
        result = reader.readBytes(size);
      } else {
        const arr: UnityValue[] = new Array(size);
        for (let i = 0; i < size; i += 1) {
          arr[i] = readNode(dataChildIdx, depth + 1);
        }
        result = arr;
      }
      if (shouldAlign || (dataNode.metaFlag & ALIGN_BYTES_FLAG) !== 0) {
        reader.align(4);
      }
    } else if (
      (node.type === 'vector' || node.type === 'set' || node.type === 'staticvector' || node.type === 'map') &&
      children.length === 1 &&
      typeTree.nodes[children[0]].type === 'Array'
    ) {
      result = readNode(children[0], depth + 1);
    } else {
      const obj: { [key: string]: UnityValue } = {};
      for (const childIdx of children) {
        const child = typeTree.nodes[childIdx];
        obj[child.name] = readNode(childIdx, depth + 1);
      }
      result = obj;
    }

    if (shouldAlign && node.type !== 'string' && node.type !== 'Array') {
      reader.align(4);
    }
    return result;
  };

  const root = readNode(0, 0);
  const value =
    root && typeof root === 'object' && !Array.isArray(root) && !(root instanceof Uint8Array)
      ? (root as { [key: string]: UnityValue })
      : { _root: root };
  const bytesConsumed = reader.pos;
  const trailingBytes = bytesConsumed < bytes.length ? bytes.slice(bytesConsumed) : new Uint8Array(0);
  return { value, bytesConsumed, trailingBytes };
}

/**
 * Serializes a decoded Unity value tree back into binary bytes matching the exact
 * TypeTree layout, preserving alignment flags and any `trailingBytes`.
 */
export function writeObjectByTypeTree(
  value: { [key: string]: UnityValue },
  typeTree: UnityTypeTree,
  littleEndian = true,
  trailingBytes?: Uint8Array,
): Uint8Array {
  if (!typeTree.nodes.length) {
    throw new UnityTypeTreeError('TypeTree has no nodes.');
  }
  const writer = new TreeWriter(littleEndian);

  const writeNode = (nodeIdx: number, val: UnityValue, depth: number): void => {
    if (depth > MAX_DEPTH) {
      throw new UnityTypeTreeError('TypeTree recursion depth limit exceeded.');
    }
    const node = typeTree.nodes[nodeIdx];
    const children = getDirectChildrenRange(typeTree.nodes, nodeIdx);
    const shouldAlign = (node.metaFlag & ALIGN_BYTES_FLAG) !== 0;

    if (writer.writePrimitive(node.type, val)) {
      if (shouldAlign) writer.align(4);
      return;
    }

    if (node.type === 'string') {
      const encoded = textEncoder.encode(typeof val === 'string' ? val : String(val ?? ''));
      writer.writeI32(encoded.length);
      writer.writeBytes(encoded);
      writer.align(4);
      return;
    }

    if (node.type === 'TypelessData') {
      const raw = val instanceof Uint8Array ? val : new Uint8Array(0);
      writer.writeI32(raw.length);
      writer.writeBytes(raw);
      if (shouldAlign) writer.align(4);
      return;
    }

    if (node.type === 'Array') {
      const dataChildIdx = children.find((idx) => typeTree.nodes[idx].name === 'data') ?? children[1];
      if (dataChildIdx === undefined) {
        throw new UnityTypeTreeError('Array TypeTree node is missing element definition.');
      }
      const dataNode = typeTree.nodes[dataChildIdx];
      if (val instanceof Uint8Array && (dataNode.type === 'UInt8' || dataNode.type === 'SInt8' || dataNode.type === 'char')) {
        writer.writeI32(val.length);
        writer.writeBytes(val);
      } else {
        const arr = Array.isArray(val) ? val : [];
        writer.writeI32(arr.length);
        for (let i = 0; i < arr.length; i += 1) {
          writeNode(dataChildIdx, arr[i], depth + 1);
        }
      }
      if (shouldAlign || (dataNode.metaFlag & ALIGN_BYTES_FLAG) !== 0) {
        writer.align(4);
      }
      return;
    }

    if (
      (node.type === 'vector' || node.type === 'set' || node.type === 'staticvector' || node.type === 'map') &&
      children.length === 1 &&
      typeTree.nodes[children[0]].type === 'Array'
    ) {
      writeNode(children[0], val, depth + 1);
      if (shouldAlign) writer.align(4);
      return;
    }

    const obj =
      val && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Uint8Array)
        ? (val as { [key: string]: UnityValue })
        : {};
    for (const childIdx of children) {
      const child = typeTree.nodes[childIdx];
      writeNode(childIdx, obj[child.name] ?? null, depth + 1);
    }
    if (shouldAlign) writer.align(4);
  };

  writeNode(0, value, 0);
  if (trailingBytes && trailingBytes.length > 0) {
    writer.writeBytes(trailingBytes);
  }
  return writer.toUint8Array();
}

/**
 * Resolves whether a TypeTree belongs to a specific class or contains expected field names.
 */
export function typeTreeHasFields(typeTree: UnityTypeTree | undefined, fieldNames: string[]): boolean {
  if (!typeTree) return false;
  const set = new Set(typeTree.nodes.map((n) => n.name));
  return fieldNames.every((name) => set.has(name));
}

/**
 * Converts a TypeTree's decoded value object into a plain JSON-safe value (converting
 * BigInts and Uint8Arrays cleanly for diagnostics/inspection).
 */
export function toJsonSafeUnityValue(val: UnityValue): unknown {
  if (typeof val === 'bigint') return val.toString();
  if (val instanceof Uint8Array) return `<bytes:${val.length}>`;
  if (Array.isArray(val)) return val.map(toJsonSafeUnityValue);
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = toJsonSafeUnityValue(v);
    }
    return out;
  }
  return val;
}
