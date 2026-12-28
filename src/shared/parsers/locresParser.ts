/**
 * Real Unreal Engine binary .locres parser and serializer.
 * Supports:
 *  - Legacy (version 0, no magic GUID)
 *  - Compact (version 1)
 *  - Optimized (version 2)
 *  - Optimized_CityHash64_UTF16 (version 3)
 *
 * Magic GUID: 0E 14 74 75  67 4A 03 FC  4A 15 90 9D  C3 37 7F 1B
 */
import { ueCityHash64Utf16Uint32 } from './cityHash64.js';
import {
  findUnresolvedMaskPlaceholders,
  hasUnbalancedRichTextTags,
  isInvisibleOnlyText,
} from '../tokenProtector.js';

export const LOCRES_MAGIC = new Uint8Array([
  0x0e, 0x14, 0x74, 0x75,
  0x67, 0x4a, 0x03, 0xfc,
  0x4a, 0x15, 0x90, 0x9d,
  0xc3, 0x37, 0x7f, 0x1b,
]);

export interface LocresEntry {
  namespace: string;
  key: string;
  sourceStringHash: number;
  value: string;
  /** Optional original source text used to compute UE FCrc::StrCrc32 when sourceStringHash is missing (0). */
  sourceText?: string;
}

export interface LocresIntegrityReport {
  stringArrayOffset: number | null;
  stringTableCount: number;
  refCountSum: number | null;
  outOfBoundsIndexCount: number;
  minStringIndex: number | null;
  maxStringIndex: number | null;
  trailingBytes: number;
  namespaceSectionEndOffset: number;
  stringArrayEndOffset: number | null;
  totalByteLength: number;
  valid: boolean;
}

export interface LocresFile {
  version: 0 | 1 | 2 | 3;
  headerVersionLabel: string;
  namespaceCount: number;
  uniqueValueCount: number;
  entries: LocresEntry[];
  warnings: string[];
  integrity?: LocresIntegrityReport;
}

class BinaryReader {
  private view: DataView;
  private bytes: Uint8Array;
  public offset = 0;

  constructor(buffer: ArrayBuffer | Uint8Array) {
    if (buffer instanceof Uint8Array) {
      this.bytes = buffer;
      this.view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    } else {
      this.bytes = new Uint8Array(buffer);
      this.view = new DataView(buffer);
    }
  }

  get length(): number {
    return this.bytes.byteLength;
  }

  private ensure(n: number): void {
    if (this.offset + n > this.bytes.byteLength) {
      throw new Error(`Unexpected end of .locres file at offset ${this.offset} (need ${n} bytes, total ${this.bytes.byteLength})`);
    }
  }

  readUInt8(): number {
    this.ensure(1);
    const v = this.view.getUint8(this.offset);
    this.offset += 1;
    return v;
  }

  readInt32(): number {
    this.ensure(4);
    const v = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readUInt32(): number {
    this.ensure(4);
    const v = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readInt64AsBigInt(): bigint {
    this.ensure(8);
    const v = this.view.getBigInt64(this.offset, true);
    this.offset += 8;
    return v;
  }

  readBytes(count: number): Uint8Array {
    this.ensure(count);
    const slice = this.bytes.subarray(this.offset, this.offset + count);
    this.offset += count;
    return slice;
  }

  readFString(): string {
    const length = this.readInt32();
    if (length === 0) return '';
    if (length > 0) {
      if (length > 10_000_000) throw new Error(`Invalid ANSI FString length: ${length}`);
      const raw = this.readBytes(length);
      const trimmed = raw[raw.length - 1] === 0 ? raw.subarray(0, raw.length - 1) : raw;
      // Positive length in UE .locres represents ASCII / ANSI (Windows-1252) or UTF-8 bytes.
      // Try strict UTF-8 first so valid UTF-8 passes, falling back cleanly to Windows-1252 / Latin1
      // instead of injecting U+FFFD (◆?) on single-byte ANSI characters (e.g., curly quotes, dashes).
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(trimmed);
      } catch {
        try {
          return new TextDecoder('windows-1252', { fatal: false }).decode(trimmed);
        } catch {
          return new TextDecoder('latin1', { fatal: false }).decode(trimmed);
        }
      }
    }
    // UTF-16LE string: negative length means -length UTF-16 code units
    const charCount = -length;
    if (charCount > 10_000_000) throw new Error(`Invalid UTF-16 FString length: ${charCount}`);
    const byteCount = charCount * 2;
    const raw = this.readBytes(byteCount);
    const end = byteCount >= 2 && raw[byteCount - 2] === 0 && raw[byteCount - 1] === 0 ? byteCount - 2 : byteCount;
    return new TextDecoder('utf-16le', { fatal: false }).decode(raw.subarray(0, end));
  }

  readFTextKey(version: number): { hash: number; text: string } {
    if (version >= 2) {
      const hash = this.readUInt32();
      const text = this.readFString();
      return { hash, text };
    }
    return { hash: 0, text: this.readFString() };
  }
}

class BinaryWriter {
  private chunks: Uint8Array[] = [];
  private totalLength = 0;

  writeBytes(bytes: Uint8Array): void {
    this.chunks.push(bytes);
    this.totalLength += bytes.byteLength;
  }

  writeUInt8(value: number): void {
    this.writeBytes(new Uint8Array([value & 0xff]));
  }

  writeInt32(value: number): void {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setInt32(0, value, true);
    this.writeBytes(new Uint8Array(buf));
  }

  writeUInt32(value: number): void {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setUint32(0, value >>> 0, true);
    this.writeBytes(new Uint8Array(buf));
  }

  writeBigInt64(value: bigint): void {
    const buf = new ArrayBuffer(8);
    new DataView(buf).setBigInt64(0, value, true);
    this.writeBytes(new Uint8Array(buf));
  }

  writeFString(str: string): void {
    if (str.length === 0) {
      this.writeInt32(0);
      return;
    }
    // Check if strictly ASCII (0x00..0x7F); otherwise encode UTF-16LE for full Georgian Unreal Engine compatibility!
    let isAscii = true;
    for (let i = 0; i < str.length; i += 1) {
      if (str.charCodeAt(i) > 0x7f) {
        isAscii = false;
        break;
      }
    }

    if (isAscii) {
      const bytes = new Uint8Array(str.length + 1);
      for (let i = 0; i < str.length; i += 1) bytes[i] = str.charCodeAt(i);
      bytes[str.length] = 0;
      this.writeInt32(bytes.length);
      this.writeBytes(bytes);
    } else {
      const charCount = str.length + 1;
      const buf = new ArrayBuffer(charCount * 2);
      const view = new DataView(buf);
      for (let i = 0; i < str.length; i += 1) {
        view.setUint16(i * 2, str.charCodeAt(i), true);
      }
      view.setUint16((charCount - 1) * 2, 0, true);
      this.writeInt32(-charCount);
      this.writeBytes(new Uint8Array(buf));
    }
  }

  get byteLength(): number {
    return this.totalLength;
  }

  toUint8Array(): Uint8Array {
    const out = new Uint8Array(this.totalLength);
    let pos = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, pos);
      pos += chunk.byteLength;
    }
    return out;
  }
}

function hasMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < LOCRES_MAGIC.byteLength) return false;
  for (let i = 0; i < LOCRES_MAGIC.byteLength; i += 1) {
    if (bytes[i] !== LOCRES_MAGIC[i]) return false;
  }
  return true;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let j = 0; j < 8; j += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

/**
 * Computes Unreal Engine's FCrc::StrCrc32 over UTF-16LE TCHAR code units (no null terminator).
 * Matches SourceStringHash validation performed by UE FTextLocalizationResource at runtime.
 */
export function ueStrCrc32(str: string): number {
  if (!str) return 0;
  let crc = 0xffffffff;
  for (let i = 0; i < str.length; i += 1) {
    const unit = str.charCodeAt(i);
    const lo = unit & 0xff;
    const hi = (unit >>> 8) & 0xff;
    crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ lo) & 0xff];
    crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ hi) & 0xff];
  }
  return (~crc) >>> 0;
}

/**
 * Simple FNV-1a 32-bit hash fallback when neither sourceStringHash nor sourceText is available.
 */
export function ueStringHash32(str: string): number {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

export function parseLocres(buffer: ArrayBuffer | Uint8Array): LocresFile {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const reader = new BinaryReader(bytes);
  const warnings: string[] = [];

  let version: 0 | 1 | 2 | 3 = 0;
  let localizedStringTable: string[] = [];
  let stringArrayOffsetValue: number | null = null;
  let stringArrayEndOffset: number | null = null;
  let refCountSum: number | null = null;

  if (hasMagic(bytes)) {
    reader.readBytes(16); // skip magic
    const rawVer = reader.readUInt8();
    if (rawVer !== 1 && rawVer !== 2 && rawVer !== 3) {
      throw new Error(`Unsupported .locres version: ${rawVer}`);
    }
    version = rawVer;

    const stringArrayOffset = Number(reader.readInt64AsBigInt());
    stringArrayOffsetValue = stringArrayOffset;
    if (stringArrayOffset >= 0 && stringArrayOffset < reader.length) {
      const savedOffset = reader.offset;
      reader.offset = stringArrayOffset;
      const strCount = reader.readInt32();
      if (strCount < 0 || strCount > 2_000_000) {
        throw new Error(`Invalid localized string array count: ${strCount}`);
      }
      localizedStringTable = new Array<string>(strCount);
      let refSum = 0;
      for (let i = 0; i < strCount; i += 1) {
        const text = reader.readFString();
        if (version >= 2) {
          const refCount = reader.readInt32();
          refSum += refCount;
        }
        localizedStringTable[i] = text;
      }
      if (version >= 2) {
        refCountSum = refSum;
      }
      stringArrayEndOffset = reader.offset;
      reader.offset = savedOffset;
    } else {
      warnings.push('Localized string array offset out of bounds; attempting inline parsing.');
    }
  } else {
    version = 0;
  }

  // Optimized (v2+) writes total entries count (uint32) before namespace count
  if (version >= 2) {
    reader.readUInt32();
  }

  const namespaceCount = reader.readUInt32();
  if (namespaceCount > 500_000) {
    throw new Error(`Invalid namespace count in .locres: ${namespaceCount}`);
  }

  const entries: LocresEntry[] = [];
  let outOfBoundsIndexCount = 0;
  let minStringIndex: number | null = null;
  let maxStringIndex: number | null = null;
  for (let nsIdx = 0; nsIdx < namespaceCount; nsIdx += 1) {
    const ns = reader.readFTextKey(version).text;
    const keyCount = reader.readUInt32();
    if (keyCount > 2_000_000) {
      throw new Error(`Invalid key count in namespace "${ns}": ${keyCount}`);
    }
    for (let kIdx = 0; kIdx < keyCount; kIdx += 1) {
      const keyInfo = reader.readFTextKey(version);
      const sourceStringHash = reader.readUInt32();
      let value = '';
      if (version === 0) {
        value = reader.readFString();
      } else {
        const stringIndex = reader.readInt32();
        if (minStringIndex === null || stringIndex < minStringIndex) minStringIndex = stringIndex;
        if (maxStringIndex === null || stringIndex > maxStringIndex) maxStringIndex = stringIndex;
        if (stringIndex >= 0 && stringIndex < localizedStringTable.length) {
          value = localizedStringTable[stringIndex];
        } else {
          outOfBoundsIndexCount += 1;
          warnings.push(`Out-of-bounds string index ${stringIndex} for ${ns}::${keyInfo.text}`);
        }
      }
      entries.push({
        namespace: ns,
        key: keyInfo.text,
        sourceStringHash,
        value,
      });
    }
  }

  const namespaceSectionEndOffset = reader.offset;
  let trailingBytes = 0;
  if (version === 0) {
    trailingBytes = Math.max(0, reader.length - namespaceSectionEndOffset);
  } else if (stringArrayOffsetValue !== null && stringArrayEndOffset !== null) {
    const gapBetweenSections = Math.max(0, stringArrayOffsetValue - namespaceSectionEndOffset);
    const bytesAfterStringArray = Math.max(0, reader.length - stringArrayEndOffset);
    trailingBytes = gapBetweenSections + bytesAfterStringArray;
  }
  if (trailingBytes > 0) {
    warnings.push(`Detected ${trailingBytes} unexpected trailing/gap byte(s) in .locres binary.`);
  }
  if (version >= 2 && refCountSum !== null && refCountSum !== entries.length) {
    warnings.push(`.locres string table refCount sum (${refCountSum}) differs from entry record count (${entries.length}).`);
  }

  const uniqueValues = new Set<string>();
  for (const item of entries) {
    uniqueValues.add(item.value);
  }
  const versionLabels: Record<0 | 1 | 2 | 3, string> = {
    0: 'Legacy (v0)',
    1: 'Compact (v1)',
    2: 'Optimized (v2)',
    3: 'Optimized_CityHash64_UTF16 (v3)',
  };

  return {
    version,
    headerVersionLabel: versionLabels[version],
    namespaceCount,
    uniqueValueCount: uniqueValues.size,
    entries,
    warnings,
    integrity: {
      stringArrayOffset: stringArrayOffsetValue,
      stringTableCount: localizedStringTable.length,
      refCountSum,
      outOfBoundsIndexCount,
      minStringIndex,
      maxStringIndex,
      trailingBytes,
      namespaceSectionEndOffset,
      stringArrayEndOffset,
      totalByteLength: reader.length,
      valid:
        outOfBoundsIndexCount === 0 &&
        trailingBytes === 0 &&
        (version < 2 || refCountSum === null || refCountSum === entries.length),
    },
  };
}

/**
 * Serializes entries into a valid Unreal Engine .locres Compact (v1) binary buffer.
 * Uses UTF-16LE encoding automatically for any string containing Georgian / non-ASCII glyphs.
 * Note: v1 Compact format is broadly compatible across UE4 and UE5 runtime locres loaders
 * without requiring CityHash64 hash tables. For games that strictly require v2/v3,
 * UnrealLocres CLI adapter should be used when installed.
 */
const GEORGIAN_CHAR_RE = /[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/;

function deduplicateLocresEntries(entries: LocresEntry[]): LocresEntry[] {
  // Deduplicate by (namespace, key), preferring entries with Georgian/translated text
  const deduped = new Map<string, LocresEntry>();
  for (const e of entries) {
    const ns = e.namespace ?? '';
    const dedupKey = `${ns}\0${e.key}`;
    const existing = deduped.get(dedupKey);
    if (!existing) {
      deduped.set(dedupKey, { ...e, namespace: ns });
      continue;
    }
    const curHasKa = GEORGIAN_CHAR_RE.test(e.value);
    const prevHasKa = GEORGIAN_CHAR_RE.test(existing.value);
    const curVisible = !isInvisibleOnlyText(e.value);
    const prevVisible = !isInvisibleOnlyText(existing.value);
    const curClean = curVisible && findUnresolvedMaskPlaceholders(e.value).length === 0 && !hasUnbalancedRichTextTags(e.value);
    const prevClean = prevVisible && findUnresolvedMaskPlaceholders(existing.value).length === 0 && !hasUnbalancedRichTextTags(existing.value);

    const preferCurrent =
      (curClean && !prevClean) ||
      (curClean === prevClean &&
        ((curHasKa && !prevHasKa) || (curHasKa === prevHasKa && curVisible && !prevVisible)));

    if (preferCurrent) {
      deduped.set(dedupKey, {
        ...e,
        namespace: ns,
        sourceStringHash: e.sourceStringHash || existing.sourceStringHash,
        sourceText: e.sourceText ?? existing.sourceText,
      });
    } else if (!existing.sourceStringHash && e.sourceStringHash) {
      deduped.set(dedupKey, {
        ...existing,
        sourceStringHash: e.sourceStringHash,
        sourceText: existing.sourceText ?? e.sourceText,
      });
    }
  }
  return Array.from(deduped.values());
}

function resolveLocresSourceHash(item: LocresEntry): number {
  if (item.sourceStringHash !== 0) return item.sourceStringHash >>> 0;
  if (item.sourceText !== undefined && item.sourceText.length > 0) {
    return ueStrCrc32(item.sourceText);
  }
  return 0;
}

export function writeLocresCompactV1(entries: LocresEntry[]): Uint8Array {
  const finalEntries = deduplicateLocresEntries(entries);
  const stringToIndex = new Map<string, number>();
  const uniqueStrings: string[] = [];

  for (const e of finalEntries) {
    if (!stringToIndex.has(e.value)) {
      stringToIndex.set(e.value, uniqueStrings.length);
      uniqueStrings.push(e.value);
    }
  }

  const byNamespace = new Map<string, LocresEntry[]>();
  for (const e of finalEntries) {
    const list = byNamespace.get(e.namespace) ?? [];
    list.push(e);
    byNamespace.set(e.namespace, list);
  }

  const body = new BinaryWriter();
  body.writeUInt32(byNamespace.size);
  for (const [ns, list] of byNamespace.entries()) {
    body.writeFString(ns);
    body.writeUInt32(list.length);
    for (const item of list) {
      body.writeFString(item.key);
      body.writeUInt32(resolveLocresSourceHash(item));
      body.writeInt32(stringToIndex.get(item.value) ?? 0);
    }
  }

  const headerSize = 16 + 1 + 8; // magic + version + int64 offset
  const bodyBytes = body.toUint8Array();
  const stringTableOffset = BigInt(headerSize + bodyBytes.byteLength);

  const out = new BinaryWriter();
  out.writeBytes(LOCRES_MAGIC);
  out.writeUInt8(1); // Compact v1
  out.writeBigInt64(stringTableOffset);
  out.writeBytes(bodyBytes);

  out.writeInt32(uniqueStrings.length);
  for (const s of uniqueStrings) {
    out.writeFString(s);
  }

  return out.toUint8Array();
}

/**
 * Serializes entries into Unreal Engine .locres version 3 (Optimized_CityHash64_UTF16).
 * Matches modern UE4.26+ and UE5 compiled localization binaries byte-for-byte:
 *  - CityHash64 v1.1 UTF-16LE folded to uint32 for namespace and key hashes
 *  - Empty root namespace "" encoded with hash 0 and length-1 NUL FString (01 00 00 00 00)
 *  - Per-string refCount int32 in the localized string array
 *  - UTF-16LE FString encoding automatically used for Georgian / non-ASCII glyphs
 */
export function writeLocresOptimizedV3(entries: LocresEntry[]): Uint8Array {
  const finalEntries = deduplicateLocresEntries(entries);
  const stringToIndex = new Map<string, number>();
  const uniqueStrings: { text: string; refCount: number }[] = [];

  for (const e of finalEntries) {
    const existingIdx = stringToIndex.get(e.value);
    if (existingIdx !== undefined) {
      uniqueStrings[existingIdx].refCount += 1;
    } else {
      stringToIndex.set(e.value, uniqueStrings.length);
      uniqueStrings.push({ text: e.value, refCount: 1 });
    }
  }

  const byNamespace = new Map<string, LocresEntry[]>();
  for (const e of finalEntries) {
    const list = byNamespace.get(e.namespace) ?? [];
    list.push(e);
    byNamespace.set(e.namespace, list);
  }

  const body = new BinaryWriter();
  body.writeUInt32(finalEntries.length); // Total EntriesCount (v2+)
  body.writeUInt32(byNamespace.size);

  for (const [ns, list] of byNamespace.entries()) {
    body.writeUInt32(ueCityHash64Utf16Uint32(ns));
    if (ns.length === 0) {
      // Exact match to UE5 v3 compiled root namespace: FString length 1 ("\0")
      body.writeInt32(1);
      body.writeUInt8(0);
    } else {
      body.writeFString(ns);
    }
    body.writeUInt32(list.length);
    for (const item of list) {
      body.writeUInt32(ueCityHash64Utf16Uint32(item.key));
      body.writeFString(item.key);
      body.writeUInt32(resolveLocresSourceHash(item));
      body.writeInt32(stringToIndex.get(item.value) ?? 0);
    }
  }

  const headerSize = 16 + 1 + 8; // magic + version + int64 offset
  const bodyBytes = body.toUint8Array();
  const stringTableOffset = BigInt(headerSize + bodyBytes.byteLength);

  const out = new BinaryWriter();
  out.writeBytes(LOCRES_MAGIC);
  out.writeUInt8(3); // Optimized_CityHash64_UTF16 (v3)
  out.writeBigInt64(stringTableOffset);
  out.writeBytes(bodyBytes);

  out.writeInt32(uniqueStrings.length);
  for (const s of uniqueStrings) {
    out.writeFString(s.text);
    out.writeInt32(s.refCount);
  }

  return out.toUint8Array();
}

export function writeLocresLegacyV0(entries: LocresEntry[]): Uint8Array {
  const finalEntries = deduplicateLocresEntries(entries);
  const byNamespace = new Map<string, LocresEntry[]>();
  for (const e of finalEntries) {
    const list = byNamespace.get(e.namespace) ?? [];
    list.push(e);
    byNamespace.set(e.namespace, list);
  }

  const out = new BinaryWriter();
  out.writeUInt32(byNamespace.size);
  for (const [ns, list] of byNamespace.entries()) {
    out.writeFString(ns);
    out.writeUInt32(list.length);
    for (const item of list) {
      out.writeFString(item.key);
      out.writeUInt32(resolveLocresSourceHash(item));
      out.writeFString(item.value);
    }
  }
  return out.toUint8Array();
}

export function writeLocresOptimizedV2(entries: LocresEntry[]): Uint8Array {
  const finalEntries = deduplicateLocresEntries(entries);
  const stringToIndex = new Map<string, number>();
  const uniqueStrings: { text: string; refCount: number }[] = [];

  for (const e of finalEntries) {
    const existingIdx = stringToIndex.get(e.value);
    if (existingIdx !== undefined) {
      uniqueStrings[existingIdx].refCount += 1;
    } else {
      stringToIndex.set(e.value, uniqueStrings.length);
      uniqueStrings.push({ text: e.value, refCount: 1 });
    }
  }

  const byNamespace = new Map<string, LocresEntry[]>();
  for (const e of finalEntries) {
    const list = byNamespace.get(e.namespace) ?? [];
    list.push(e);
    byNamespace.set(e.namespace, list);
  }

  const body = new BinaryWriter();
  body.writeUInt32(finalEntries.length);
  body.writeUInt32(byNamespace.size);

  for (const [ns, list] of byNamespace.entries()) {
    body.writeUInt32(ueStrCrc32(ns));
    body.writeFString(ns);
    body.writeUInt32(list.length);
    for (const item of list) {
      body.writeUInt32(ueStrCrc32(item.key));
      body.writeFString(item.key);
      body.writeUInt32(resolveLocresSourceHash(item));
      body.writeInt32(stringToIndex.get(item.value) ?? 0);
    }
  }

  const headerSize = 16 + 1 + 8;
  const bodyBytes = body.toUint8Array();
  const stringTableOffset = BigInt(headerSize + bodyBytes.byteLength);

  const out = new BinaryWriter();
  out.writeBytes(LOCRES_MAGIC);
  out.writeUInt8(2); // Optimized v2
  out.writeBigInt64(stringTableOffset);
  out.writeBytes(bodyBytes);

  out.writeInt32(uniqueStrings.length);
  for (const s of uniqueStrings) {
    out.writeFString(s.text);
    out.writeInt32(s.refCount);
  }

  return out.toUint8Array();
}

export interface LocresRoundTripResult {
  ok: boolean;
  version: number;
  reopenedCount: number;
  expectedCount: number;
  missingKeys: string[];
  mismatchedValues: string[];
  replacementCharCount: number;
  replacementCharKeys: string[];
  unresolvedPlaceholderCount?: number;
  unresolvedPlaceholderKeys?: string[];
  unbalancedMarkupCount?: number;
  unbalancedMarkupKeys?: string[];
  invisibleOnlyCount?: number;
  invisibleOnlyKeys?: string[];
  error?: string;
}

/**
 * Reopens a compiled .locres binary with parseLocres and verifies every expected (namespace, key)
 * pair and Georgian value survived serialization intact without dropping duplicate-value keys
 * or introducing U+FFFD replacement characters.
 */
export function verifyLocresRoundTrip(
  bytes: Uint8Array,
  expectedEntries: LocresEntry[],
): LocresRoundTripResult {
  const dedupedExpected = deduplicateLocresEntries(expectedEntries);
  try {
    const reopened = parseLocres(bytes);
    const byId = new Map<string, LocresEntry>();
    const replacementCharKeys: string[] = [];
    const unresolvedPlaceholderKeys: string[] = [];
    const unbalancedMarkupKeys: string[] = [];
    const invisibleOnlyKeys: string[] = [];
    let replacementCharCount = 0;
    let unresolvedPlaceholderCount = 0;
    let unbalancedMarkupCount = 0;
    let invisibleOnlyCount = 0;

    for (const item of reopened.entries) {
      const label = `${item.namespace}::${item.key}`;
      byId.set(`${item.namespace}\u0000${item.key}`, item);
      if (item.value.includes('\uFFFD')) {
        replacementCharCount += 1;
        if (replacementCharKeys.length < 25) replacementCharKeys.push(label);
      }
      if (findUnresolvedMaskPlaceholders(item.value).length > 0) {
        unresolvedPlaceholderCount += 1;
        if (unresolvedPlaceholderKeys.length < 25) unresolvedPlaceholderKeys.push(label);
      }
      if (hasUnbalancedRichTextTags(item.value)) {
        unbalancedMarkupCount += 1;
        if (unbalancedMarkupKeys.length < 25) unbalancedMarkupKeys.push(label);
      }
      if (isInvisibleOnlyText(item.value)) {
        invisibleOnlyCount += 1;
        if (invisibleOnlyKeys.length < 25) invisibleOnlyKeys.push(label);
      }
    }

    const missingKeys: string[] = [];
    const mismatchedValues: string[] = [];
    let introducedReplacementChars = 0;

    for (const exp of dedupedExpected) {
      const id = `${exp.namespace}\u0000${exp.key}`;
      const actual = byId.get(id);
      if (!actual) {
        if (missingKeys.length < 25) missingKeys.push(`${exp.namespace}::${exp.key}`);
      } else if (actual.value !== exp.value) {
        if (mismatchedValues.length < 25) mismatchedValues.push(`${exp.namespace}::${exp.key}`);
      } else if (actual.value.includes('\uFFFD') && !exp.value.includes('\uFFFD')) {
        introducedReplacementChars += 1;
      }
    }

    const ok =
      missingKeys.length === 0 &&
      mismatchedValues.length === 0 &&
      introducedReplacementChars === 0;
    return {
      ok,
      version: reopened.version,
      reopenedCount: reopened.entries.length,
      expectedCount: dedupedExpected.length,
      missingKeys,
      mismatchedValues,
      replacementCharCount,
      replacementCharKeys,
      unresolvedPlaceholderCount,
      unresolvedPlaceholderKeys,
      unbalancedMarkupCount,
      unbalancedMarkupKeys,
      invisibleOnlyCount,
      invisibleOnlyKeys,
      error: ok
        ? undefined
        : missingKeys.length > 0
          ? `Round-trip check failed: ${missingKeys.length} key(s) missing after reopening .locres.`
          : mismatchedValues.length > 0
            ? `Round-trip check failed: ${mismatchedValues.length} value(s) changed after reopening .locres.`
            : `Round-trip check failed: ${introducedReplacementChars} value(s) contain unexpected U+FFFD replacement characters.`,
    };
  } catch (err) {
    return {
      ok: false,
      version: -1,
      reopenedCount: 0,
      expectedCount: dedupedExpected.length,
      missingKeys: [],
      mismatchedValues: [],
      replacementCharCount: 0,
      replacementCharKeys: [],
      error: err instanceof Error ? err.message : 'Unable to reopen compiled .locres binary.',
    };
  }
}

/**
 * Uses a culture's original game .locres as the structural source: preserves all original
 * namespaces, keys, sourceStringHash values, and unrelated entries while overlaying matching
 * translations by exact (namespace, key) identity (never merging distinct keys with same text).
 * Also reports unmatched translation keys so non-locres/dropped entries are never hidden silently.
 */
export function mergeTranslationsIntoSourceLocres(
  sourceBytes: Uint8Array,
  translations: LocresEntry[],
): {
  entries: LocresEntry[];
  matchedCount: number;
  preservedOriginalCount: number;
  sourceVersion: number;
  unmatchedCount: number;
  unmatchedKeys: string[];
  skippedInvisibleCount: number;
} {
  const sourceFile = parseLocres(sourceBytes);
  const trById = new Map<string, LocresEntry>();
  for (const t of translations) {
    const ns = t.namespace === 'Default' ? '' : (t.namespace ?? '');
    const id = `${ns}\u0000${t.key}`;
    const prev = trById.get(id);
    if (!prev || (GEORGIAN_CHAR_RE.test(t.value) && !GEORGIAN_CHAR_RE.test(prev.value))) {
      trById.set(id, { ...t, namespace: ns });
    }
  }

  const matchedIds = new Set<string>();
  let matchedCount = 0;
  let preservedOriginalCount = 0;
  let skippedInvisibleCount = 0;
  const merged: LocresEntry[] = sourceFile.entries.map((orig) => {
    const ns = orig.namespace ?? '';
    const id = `${ns}\u0000${orig.key}`;
    const tr = trById.get(id);
    if (tr) {
      matchedIds.add(id);
      if (isInvisibleOnlyText(tr.value)) {
        if (tr.value.length > 0 && !isInvisibleOnlyText(orig.value)) {
          skippedInvisibleCount += 1;
        }
      } else if (tr.value !== orig.value) {
        matchedCount += 1;
        return {
          namespace: ns,
          key: orig.key,
          sourceStringHash: orig.sourceStringHash || tr.sourceStringHash || 0,
          sourceText: orig.sourceText ?? tr.sourceText ?? orig.value,
          value: tr.value,
        };
      }
    }
    preservedOriginalCount += 1;
    return {
      namespace: ns,
      key: orig.key,
      sourceStringHash: orig.sourceStringHash || 0,
      sourceText: orig.sourceText ?? orig.value,
      value: orig.value,
    };
  });

  const unmatchedKeys: string[] = [];
  let unmatchedCount = 0;
  for (const [id, tr] of trById.entries()) {
    if (matchedIds.has(id)) continue;
    if (isInvisibleOnlyText(tr.value)) continue;
    if (tr.sourceText !== undefined && tr.value === tr.sourceText) continue;
    unmatchedCount += 1;
    if (unmatchedKeys.length < 25) {
      unmatchedKeys.push(`${tr.namespace}::${tr.key}`);
    }
  }

  return {
    entries: merged,
    matchedCount,
    preservedOriginalCount,
    sourceVersion: sourceFile.version,
    unmatchedCount,
    unmatchedKeys,
    skippedInvisibleCount,
  };
}
