import {
  compressLz4Block,
  decompressLz4Block,
  MAX_UNITY_DECOMPRESSED_BYTES,
} from './unityCompression.js';
import {
  compressUnityLzma,
  decompressUnityLzma,
} from './unityLzma.js';
import type {
  UnityBundleBlockInfo,
  UnityBundleNode,
  UnityCompressionType,
  UnityParsedAssetBundle,
} from './unityTypes.js';

const ARCHIVE_FLAGS_COMPRESSION_MASK = 0x3f;
const ARCHIVE_FLAGS_BLOCKS_INFO_AT_END = 0x80;
const ARCHIVE_FLAGS_BLOCK_INFO_NEED_PADDING_AT_START = 0x200;

const MAX_BUNDLE_BLOCKS = 200_000;
const MAX_BUNDLE_NODES = 100_000;

const textDecoder = new TextDecoder('utf-8', { fatal: false });
const textEncoder = new TextEncoder();

export class UnityAssetBundleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnityAssetBundleError';
  }
}

function mapCompressionType(flags: number): UnityCompressionType {
  switch (flags & ARCHIVE_FLAGS_COMPRESSION_MASK) {
    case 0:
      return 'none';
    case 1:
      return 'lzma';
    case 2:
      return 'lz4';
    case 3:
      return 'lz4hc';
    case 4:
      return 'lzham';
    default:
      return 'unknown';
  }
}

function isSafeBundleNodePath(nodePath: string): boolean {
  if (!nodePath || nodePath.includes('\0')) return false;
  const normalized = nodePath.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return false;
  const segments = normalized.split('/');
  return !segments.some((s) => s === '..');
}

class BeReader {
  private view: DataView;
  private bytes: Uint8Array;
  public pos = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  ensure(n: number): void {
    if (n < 0 || this.pos + n > this.bytes.length) {
      throw new UnityAssetBundleError(`Unexpected EOF in UnityFS bundle at offset ${this.pos} (need ${n}).`);
    }
  }

  align(boundary: number): void {
    const rem = this.pos % boundary;
    if (rem !== 0) {
      this.ensure(boundary - rem);
      this.pos += boundary - rem;
    }
  }

  readU16(): number {
    this.ensure(2);
    const v = this.view.getUint16(this.pos, false);
    this.pos += 2;
    return v;
  }

  readU32(): number {
    this.ensure(4);
    const v = this.view.getUint32(this.pos, false);
    this.pos += 4;
    return v;
  }

  readI32(): number {
    this.ensure(4);
    const v = this.view.getInt32(this.pos, false);
    this.pos += 4;
    return v;
  }

  readU64(): bigint {
    this.ensure(8);
    const v = this.view.getBigUint64(this.pos, false);
    this.pos += 8;
    return v;
  }

  readBytes(count: number): Uint8Array {
    this.ensure(count);
    const out = this.bytes.subarray(this.pos, this.pos + count);
    this.pos += count;
    return out;
  }

  readCString(maxLen = 2048): string {
    const start = this.pos;
    let end = start;
    while (end < this.bytes.length && this.bytes[end] !== 0) {
      end += 1;
      if (end - start > maxLen) {
        throw new UnityAssetBundleError('C-string exceeds maximum allowed length in UnityFS bundle.');
      }
    }
    if (end >= this.bytes.length) {
      throw new UnityAssetBundleError('Unterminated C-string in UnityFS bundle.');
    }
    const str = textDecoder.decode(this.bytes.subarray(start, end));
    this.pos = end + 1;
    return str;
  }
}

class BeWriter {
  private chunks: Uint8Array[] = [];
  private len = 0;

  get length(): number {
    return this.len;
  }

  private push(chunk: Uint8Array): void {
    this.chunks.push(chunk);
    this.len += chunk.length;
  }

  writeU16(v: number): void {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v, false);
    this.push(b);
  }

  writeU32(v: number): void {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, false);
    this.push(b);
  }

  writeU64(v: bigint): void {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, v, false);
    this.push(b);
  }

  writeBytes(bytes: Uint8Array): void {
    this.push(bytes);
  }

  writeCString(str: string): void {
    this.push(textEncoder.encode(str));
    this.push(Uint8Array.of(0));
  }

  align(boundary: number): void {
    const rem = this.len % boundary;
    if (rem !== 0) {
      this.push(new Uint8Array(boundary - rem));
    }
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
 * Checks whether a buffer starts with a genuine Unity AssetBundle signature
 * (UnityFS, UnityRaw, or UnityWeb). Never treats bundles as ZIP files.
 */
export function detectUnityAssetBundleSignature(
  bytes: Uint8Array,
): 'UnityFS' | 'UnityRaw' | 'UnityWeb' | null {
  if (bytes.length < 8) return null;
  const head = textDecoder.decode(bytes.subarray(0, 9));
  if (head.startsWith('UnityFS\0')) return 'UnityFS';
  if (head.startsWith('UnityRaw\0')) return 'UnityRaw';
  if (head.startsWith('UnityWeb\0')) return 'UnityWeb';
  return null;
}

export interface UnityAssetBundleHeaderInfo {
  signature: 'UnityFS' | 'UnityRaw' | 'UnityWeb';
  formatVersion?: number;
  playerVersion?: string;
  engineVersion?: string;
  totalFileSize?: number;
  compressedBlocksInfoSize?: number;
  uncompressedBlocksInfoSize?: number;
  flags?: number;
  blocksInfoCompression?: UnityCompressionType;
  blocksInfoAtEnd?: boolean;
  needsPaddingAtStart?: boolean;
}

/**
 * Inspects a Unity AssetBundle header without decompressing its storage blocks.
 * Useful for diagnostics, compression reporting (distinguishing LZMA vs LZHAM),
 * and safe handling of legacy UnityRaw/UnityWeb archives.
 */
export function inspectUnityAssetBundleHeader(bytes: Uint8Array): UnityAssetBundleHeaderInfo | null {
  const sig = detectUnityAssetBundleSignature(bytes);
  if (!sig) return null;
  if (sig !== 'UnityFS') {
    return { signature: sig };
  }
  const reader = new BeReader(bytes);
  reader.readCString(16);
  const formatVersion = reader.readU32();
  const playerVersion = reader.readCString(64);
  const engineVersion = reader.readCString(64);
  const totalFileSize = Number(reader.readU64());
  const compressedBlocksInfoSize = reader.readU32();
  const uncompressedBlocksInfoSize = reader.readU32();
  const flags = reader.readU32();
  return {
    signature: 'UnityFS',
    formatVersion,
    playerVersion,
    engineVersion,
    totalFileSize,
    compressedBlocksInfoSize,
    uncompressedBlocksInfoSize,
    flags,
    blocksInfoCompression: mapCompressionType(flags),
    blocksInfoAtEnd: (flags & ARCHIVE_FLAGS_BLOCKS_INFO_AT_END) !== 0,
    needsPaddingAtStart: (flags & ARCHIVE_FLAGS_BLOCK_INFO_NEED_PADDING_AT_START) !== 0,
  };
}

/**
 * Parses a UnityFS AssetBundle archive (v6, v7, v8), supporting None, LZ4, LZ4HC,
 * and Unity-compatible LZMA1 compression. LZHAM blocks are explicitly identified
 * and rejected with a distinct error (never misclassified as LZMA).
 */
export function parseUnityAssetBundle(
  bytes: Uint8Array,
  options?: { maxDecompressedBytes?: number },
): UnityParsedAssetBundle {
  const sig = detectUnityAssetBundleSignature(bytes);
  if (!sig) {
    throw new UnityAssetBundleError('Buffer does not begin with a valid Unity AssetBundle signature.');
  }
  if (sig !== 'UnityFS') {
    throw new UnityAssetBundleError(
      `Legacy bundle signature "${sig}" is detected as read-only; UnityFS rebuilding supports UnityFS archives.`,
    );
  }

  const maxBytes = options?.maxDecompressedBytes ?? MAX_UNITY_DECOMPRESSED_BYTES;
  const reader = new BeReader(bytes);
  const warnings: string[] = [];

  reader.readCString(16); // UnityFS\0
  const formatVersion = reader.readU32();
  const playerVersion = reader.readCString(64);
  const engineVersion = reader.readCString(64);
  const totalFileSize = Number(reader.readU64());
  const compressedBlocksInfoSize = reader.readU32();
  const uncompressedBlocksInfoSize = reader.readU32();
  const flags = reader.readU32();

  if (totalFileSize > bytes.length) {
    throw new UnityAssetBundleError(
      `Truncated UnityFS bundle: declares ${totalFileSize} bytes, actual length is ${bytes.length}.`,
    );
  }
  if (compressedBlocksInfoSize > bytes.length) {
    throw new UnityAssetBundleError('Invalid compressedBlocksInfoSize exceeding file length.');
  }
  if (uncompressedBlocksInfoSize > maxBytes) {
    throw new UnityAssetBundleError(
      `Blocks info uncompressed size (${uncompressedBlocksInfoSize}) exceeds safety cap (${maxBytes}).`,
    );
  }

  // UnityFS v7+ aligns header to 16 bytes before reading blocksInfo/data
  if (formatVersion >= 7) {
    reader.align(16);
  }

  const blocksInfoAtEnd = (flags & ARCHIVE_FLAGS_BLOCKS_INFO_AT_END) !== 0;
  const blocksInfoCompression = mapCompressionType(flags);
  let compressedBlocksInfo: Uint8Array;
  let dataSectionOffset = reader.pos;

  if (blocksInfoAtEnd) {
    const infoStart = totalFileSize - compressedBlocksInfoSize;
    if (infoStart < reader.pos) {
      throw new UnityAssetBundleError('Corrupted blocksInfoAtEnd offset.');
    }
    compressedBlocksInfo = bytes.subarray(infoStart, totalFileSize);
  } else {
    compressedBlocksInfo = reader.readBytes(compressedBlocksInfoSize);
    if ((flags & ARCHIVE_FLAGS_BLOCK_INFO_NEED_PADDING_AT_START) !== 0) {
      reader.align(16);
    }
    dataSectionOffset = reader.pos;
  }

  let blocksInfoRaw: Uint8Array;
  if (blocksInfoCompression === 'none') {
    if (compressedBlocksInfo.length !== uncompressedBlocksInfoSize) {
      throw new UnityAssetBundleError('Uncompressed blocksInfo size mismatch.');
    }
    blocksInfoRaw = compressedBlocksInfo;
  } else if (blocksInfoCompression === 'lz4' || blocksInfoCompression === 'lz4hc') {
    blocksInfoRaw = decompressLz4Block(compressedBlocksInfo, uncompressedBlocksInfoSize, maxBytes);
  } else if (blocksInfoCompression === 'lzma') {
    blocksInfoRaw = decompressUnityLzma(compressedBlocksInfo, uncompressedBlocksInfoSize, maxBytes);
  } else if (blocksInfoCompression === 'lzham') {
    throw new UnityAssetBundleError(
      `Unsupported UnityFS blocksInfo compression: LZHAM (flags=0x${flags.toString(16)}). LZHAM is distinct from LZMA and is not supported by the built-in pure-TS codec; native LZHAM tooling is required.`,
    );
  } else {
    throw new UnityAssetBundleError(
      `Unsupported UnityFS blocksInfo compression: ${blocksInfoCompression} (flags=0x${flags.toString(16)}).`,
    );
  }

  const infoReader = new BeReader(blocksInfoRaw);
  infoReader.readBytes(16); // uncompressedDataHash (16 bytes)
  const blockCount = infoReader.readI32();
  if (blockCount < 0 || blockCount > MAX_BUNDLE_BLOCKS) {
    throw new UnityAssetBundleError(`Invalid UnityFS block count: ${blockCount}`);
  }
  const remainingForBlocks = blocksInfoRaw.length - infoReader.pos;
  if (blockCount * 10 > remainingForBlocks) {
    throw new UnityAssetBundleError(
      `UnityFS block count ${blockCount} exceeds blocksInfo bounds (${remainingForBlocks} bytes remaining).`,
    );
  }

  const blocks: UnityBundleBlockInfo[] = [];
  let totalUncompressed = 0;
  for (let i = 0; i < blockCount; i += 1) {
    const uncompressedSize = infoReader.readU32();
    const compressedSize = infoReader.readU32();
    const blockFlags = infoReader.readU16();
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxBytes) {
      throw new UnityAssetBundleError(
        `Bundle total decompressed size (${totalUncompressed}) exceeds safety cap (${maxBytes}).`,
      );
    }
    blocks.push({
      uncompressedSize,
      compressedSize,
      flags: blockFlags,
      compression: mapCompressionType(blockFlags),
    });
  }

  const nodeCount = infoReader.readI32();
  if (nodeCount < 0 || nodeCount > MAX_BUNDLE_NODES) {
    throw new UnityAssetBundleError(`Invalid UnityFS directory node count: ${nodeCount}`);
  }
  const remainingForNodes = blocksInfoRaw.length - infoReader.pos;
  if (nodeCount * 21 > remainingForNodes) {
    throw new UnityAssetBundleError(
      `UnityFS directory node count ${nodeCount} exceeds blocksInfo bounds (${remainingForNodes} bytes remaining).`,
    );
  }

  const nodes: UnityBundleNode[] = [];
  for (let i = 0; i < nodeCount; i += 1) {
    const offset = Number(infoReader.readU64());
    const size = Number(infoReader.readU64());
    const nodeFlags = infoReader.readU32();
    const nodePath = infoReader.readCString(1024);
    if (!isSafeBundleNodePath(nodePath)) {
      throw new UnityAssetBundleError(`Blocked unsafe UnityFS node path: "${nodePath}".`);
    }
    if (offset < 0 || size < 0 || offset + size > totalUncompressed) {
      throw new UnityAssetBundleError(
        `Bundle node "${nodePath}" range [${offset}, ${offset + size}] exceeds decompressed data (${totalUncompressed}).`,
      );
    }
    nodes.push({ offset, size, flags: nodeFlags, path: nodePath });
  }

  // Decompress storage blocks into contiguous stream
  const decompressedData = new Uint8Array(totalUncompressed);
  let readCursor = dataSectionOffset;
  let writeCursor = 0;
  const maxDataEnd = blocksInfoAtEnd ? totalFileSize - compressedBlocksInfoSize : totalFileSize;

  for (const blk of blocks) {
    if (readCursor + blk.compressedSize > maxDataEnd) {
      throw new UnityAssetBundleError(
        `Truncated UnityFS storage block at offset ${readCursor} (need ${blk.compressedSize}, end ${maxDataEnd}).`,
      );
    }
    const compChunk = bytes.subarray(readCursor, readCursor + blk.compressedSize);
    readCursor += blk.compressedSize;

    if (blk.compression === 'none') {
      if (blk.compressedSize !== blk.uncompressedSize) {
        throw new UnityAssetBundleError('Uncompressed UnityFS block size mismatch.');
      }
      decompressedData.set(compChunk, writeCursor);
    } else if (blk.compression === 'lz4' || blk.compression === 'lz4hc') {
      const dec = decompressLz4Block(compChunk, blk.uncompressedSize, maxBytes);
      decompressedData.set(dec, writeCursor);
    } else if (blk.compression === 'lzma') {
      const dec = decompressUnityLzma(compChunk, blk.uncompressedSize, maxBytes);
      decompressedData.set(dec, writeCursor);
    } else if (blk.compression === 'lzham') {
      throw new UnityAssetBundleError(
        `Unsupported UnityFS storage block compression: LZHAM (flags=0x${blk.flags.toString(16)}). LZHAM is distinct from LZMA and requires native LZHAM tooling.`,
      );
    } else {
      throw new UnityAssetBundleError(
        `Unsupported UnityFS storage block compression: ${blk.compression} (flags=0x${blk.flags.toString(16)}).`,
      );
    }
    writeCursor += blk.uncompressedSize;
  }

  return {
    signature: 'UnityFS',
    formatVersion,
    playerVersion,
    engineVersion,
    totalFileSize,
    compressedBlocksInfoSize,
    uncompressedBlocksInfoSize,
    flags,
    blocksInfoCompression,
    blocksInfoAtEnd,
    blocks,
    nodes,
    dataSectionOffset,
    decompressedData,
    warnings,
  };
}

export function extractUnityBundleNodeBytes(
  bundle: UnityParsedAssetBundle,
  nodePath: string,
): Uint8Array {
  const node = bundle.nodes.find((n) => n.path === nodePath);
  if (!node) {
    throw new UnityAssetBundleError(`Bundle node not found: ${nodePath}`);
  }
  return bundle.decompressedData.subarray(node.offset, node.offset + node.size);
}

/**
 * Builds a valid UnityFS archive from explicit directory nodes, supporting None, LZ4,
 * LZ4HC, and Unity-compatible LZMA1 storage. Preserves engine/player version,
 * blocksInfoAtEnd (0x80), start padding (0x200), and UnityFS v7+ 16-byte header alignment.
 */
export function buildUnityAssetBundle(params: {
  nodes: Array<{ path: string; data: Uint8Array; flags?: number }>;
  engineVersion?: string;
  playerVersion?: string;
  formatVersion?: number;
  compression?: 'none' | 'lz4' | 'lz4hc' | 'lzma';
  blocksInfoAtEnd?: boolean;
  needsPaddingAtStart?: boolean;
}): Uint8Array {
  const formatVersion = params.formatVersion ?? 7;
  const playerVersion = params.playerVersion ?? '5.x.x';
  const engineVersion = params.engineVersion ?? '2022.3.18f1';
  const compression = params.compression ?? 'lz4';
  const blocksInfoAtEnd = params.blocksInfoAtEnd ?? false;
  const needsPaddingAtStart = params.needsPaddingAtStart ?? false;
  const compFlag =
    compression === 'lzma' ? 1
    : compression === 'lz4' ? 2
    : compression === 'lz4hc' ? 3
    : 0;
  const archiveFlags =
    compFlag |
    (blocksInfoAtEnd ? ARCHIVE_FLAGS_BLOCKS_INFO_AT_END : 0) |
    (needsPaddingAtStart ? ARCHIVE_FLAGS_BLOCK_INFO_NEED_PADDING_AT_START : 0);

  // Concatenate nodes sequentially
  let totalUncompressed = 0;
  const builtNodes: UnityBundleNode[] = [];
  for (const n of params.nodes) {
    if (!isSafeBundleNodePath(n.path)) {
      throw new UnityAssetBundleError(`Unsafe node path refused: "${n.path}"`);
    }
    builtNodes.push({
      offset: totalUncompressed,
      size: n.data.length,
      flags: n.flags ?? 4,
      path: n.path,
    });
    totalUncompressed += n.data.length;
  }

  const rawData = new Uint8Array(totalUncompressed);
  let pos = 0;
  for (const n of params.nodes) {
    rawData.set(n.data, pos);
    pos += n.data.length;
  }

  // Split into 128 KiB storage blocks (standard UnityFS chunk size; single block for LZMA when <= 2 MiB)
  const CHUNK_SIZE = 128 * 1024;
  const blockInfos: Array<{ uncompressedSize: number; compressedSize: number; flags: number }> = [];
  const blockPayloads: Uint8Array[] = [];

  for (let off = 0; off < rawData.length || off === 0; off += CHUNK_SIZE) {
    const end = Math.min(off + CHUNK_SIZE, rawData.length);
    const slice = rawData.subarray(off, end);
    if (slice.length === 0 && off > 0) break;
    if (compression === 'lz4' || compression === 'lz4hc') {
      const comp = compressLz4Block(slice);
      if (comp.length < slice.length) {
        blockInfos.push({ uncompressedSize: slice.length, compressedSize: comp.length, flags: compFlag });
        blockPayloads.push(comp);
      } else {
        blockInfos.push({ uncompressedSize: slice.length, compressedSize: slice.length, flags: 0 });
        blockPayloads.push(slice);
      }
    } else if (compression === 'lzma' && slice.length > 0) {
      const comp = compressUnityLzma(slice);
      if (comp.length < slice.length) {
        blockInfos.push({ uncompressedSize: slice.length, compressedSize: comp.length, flags: 1 });
        blockPayloads.push(comp);
      } else {
        blockInfos.push({ uncompressedSize: slice.length, compressedSize: slice.length, flags: 0 });
        blockPayloads.push(slice);
      }
    } else {
      blockInfos.push({ uncompressedSize: slice.length, compressedSize: slice.length, flags: 0 });
      blockPayloads.push(slice);
    }
    if (end === rawData.length) break;
  }

  // Build blocksInfo metadata
  const info = new BeWriter();
  info.writeBytes(new Uint8Array(16)); // hash placeholder
  info.writeU32(blockInfos.length);
  for (const b of blockInfos) {
    info.writeU32(b.uncompressedSize);
    info.writeU32(b.compressedSize);
    info.writeU16(b.flags);
  }
  info.writeU32(builtNodes.length);
  for (const n of builtNodes) {
    info.writeU64(BigInt(n.offset));
    info.writeU64(BigInt(n.size));
    info.writeU32(n.flags);
    info.writeCString(n.path);
  }
  const blocksInfoRaw = info.toUint8Array();
  const blocksInfoEncoded =
    compression === 'lz4' || compression === 'lz4hc'
      ? compressLz4Block(blocksInfoRaw)
      : compression === 'lzma'
        ? compressUnityLzma(blocksInfoRaw)
        : blocksInfoRaw;

  const dataTotalLen = blockPayloads.reduce((acc, p) => acc + p.length, 0);

  // Measure header size with alignment & optional start padding after blocksInfo
  const headerProbe = new BeWriter();
  headerProbe.writeCString('UnityFS');
  headerProbe.writeU32(formatVersion);
  headerProbe.writeCString(playerVersion);
  headerProbe.writeCString(engineVersion);
  headerProbe.writeU64(0n);
  headerProbe.writeU32(blocksInfoEncoded.length);
  headerProbe.writeU32(blocksInfoRaw.length);
  headerProbe.writeU32(archiveFlags);
  if (formatVersion >= 7) {
    headerProbe.align(16);
  }
  let postInfoPad = 0;
  if (!blocksInfoAtEnd && needsPaddingAtStart) {
    const rem = (headerProbe.length + blocksInfoEncoded.length) % 16;
    if (rem !== 0) postInfoPad = 16 - rem;
  }
  const totalFileSize = headerProbe.length + blocksInfoEncoded.length + postInfoPad + dataTotalLen;

  const out = new BeWriter();
  out.writeCString('UnityFS');
  out.writeU32(formatVersion);
  out.writeCString(playerVersion);
  out.writeCString(engineVersion);
  out.writeU64(BigInt(totalFileSize));
  out.writeU32(blocksInfoEncoded.length);
  out.writeU32(blocksInfoRaw.length);
  out.writeU32(archiveFlags);
  if (formatVersion >= 7) {
    out.align(16);
  }
  if (blocksInfoAtEnd) {
    for (const p of blockPayloads) out.writeBytes(p);
    out.writeBytes(blocksInfoEncoded);
  } else {
    out.writeBytes(blocksInfoEncoded);
    if (needsPaddingAtStart) {
      out.align(16);
    }
    for (const p of blockPayloads) out.writeBytes(p);
  }
  return out.toUint8Array();
}

/**
 * Surgically rebuilds a UnityFS bundle replacing only the specified node(s), keeping
 * every untouched node byte-for-byte identical, preserving original compression format
 * (None, LZ4, LZ4HC, LZMA) and header flags, and verifying the rebuilt bundle by reparsing.
 */
export function rebuildUnityAssetBundle(
  originalBytes: Uint8Array,
  replacements: Record<string, Uint8Array>,
): {
  bytes: Uint8Array;
  replacedNodes: string[];
  untouchedNodesVerified: boolean;
  compressionUsed: 'none' | 'lz4' | 'lz4hc' | 'lzma';
} {
  const parsed = parseUnityAssetBundle(originalBytes);
  const replacedNodes: string[] = [];

  const nextNodes = parsed.nodes.map((node) => {
    if (node.path in replacements) {
      replacedNodes.push(node.path);
      return { path: node.path, data: replacements[node.path], flags: node.flags };
    }
    return {
      path: node.path,
      data: parsed.decompressedData.slice(node.offset, node.offset + node.size),
      flags: node.flags,
    };
  });

  const rebuiltCompression: 'none' | 'lz4' | 'lz4hc' | 'lzma' =
    parsed.blocksInfoCompression === 'lzma'
      ? 'lzma'
      : parsed.blocksInfoCompression === 'lz4hc'
        ? 'lz4hc'
        : parsed.blocksInfoCompression === 'lz4'
          ? 'lz4'
          : 'none';

  const needsPaddingAtStart = (parsed.flags & ARCHIVE_FLAGS_BLOCK_INFO_NEED_PADDING_AT_START) !== 0;

  const bytes = buildUnityAssetBundle({
    nodes: nextNodes,
    engineVersion: parsed.engineVersion,
    playerVersion: parsed.playerVersion,
    formatVersion: parsed.formatVersion,
    compression: rebuiltCompression,
    blocksInfoAtEnd: parsed.blocksInfoAtEnd,
    needsPaddingAtStart,
  });

  // Round-trip verify untouched nodes byte-for-byte
  const reparsed = parseUnityAssetBundle(bytes);
  let untouchedNodesVerified = true;
  const repSet = new Set(replacedNodes);
  for (const node of parsed.nodes) {
    if (repSet.has(node.path)) continue;
    const origSlice = parsed.decompressedData.subarray(node.offset, node.offset + node.size);
    const nextNode = reparsed.nodes.find((n) => n.path === node.path);
    if (!nextNode || nextNode.size !== node.size) {
      untouchedNodesVerified = false;
      break;
    }
    const nextSlice = reparsed.decompressedData.subarray(nextNode.offset, nextNode.offset + nextNode.size);
    for (let i = 0; i < origSlice.length; i += 1) {
      if (origSlice[i] !== nextSlice[i]) {
        untouchedNodesVerified = false;
        break;
      }
    }
    if (!untouchedNodesVerified) break;
  }

  return { bytes, replacedNodes, untouchedNodesVerified, compressionUsed: rebuiltCompression };
}
