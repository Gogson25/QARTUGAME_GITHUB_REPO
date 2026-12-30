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
import {
  formatHexWindow,
  type UeSerializationAnomaly,
} from './serializationAnomaly.js';

export class LocresParseError extends Error {
  readonly anomaly: UeSerializationAnomaly;

  constructor(message: string, anomaly: UeSerializationAnomaly) {
    super(message);
    this.name = 'LocresParseError';
    this.anomaly = anomaly;
  }
}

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
  anomalies?: UeSerializationAnomaly[];
}

const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true });
const UTF16LE_DECODER = new TextDecoder('utf-16le', { fatal: false });
let WIN1252_DECODER: TextDecoder | null | undefined;
let LATIN1_DECODER: TextDecoder | null | undefined;

function decodeAnsiOrUtf8(trimmed: Uint8Array): { text: string; isAscii: boolean } {
  const len = trimmed.byteLength;
  let isAscii = true;
  for (let i = 0; i < len; i += 1) {
    if (trimmed[i] > 0x7f) {
      isAscii = false;
      break;
    }
  }
  if (isAscii) {
    if (len <= 64) {
      let s = '';
      for (let i = 0; i < len; i += 1) {
        s += String.fromCharCode(trimmed[i]);
      }
      return { text: s, isAscii: true };
    }
    return { text: UTF8_FATAL_DECODER.decode(trimmed), isAscii: true };
  }
  try {
    return { text: UTF8_FATAL_DECODER.decode(trimmed), isAscii: false };
  } catch {
    if (WIN1252_DECODER === undefined) {
      try {
        WIN1252_DECODER = new TextDecoder('windows-1252', { fatal: false });
      } catch {
        WIN1252_DECODER = null;
      }
    }
    if (WIN1252_DECODER) {
      return { text: WIN1252_DECODER.decode(trimmed), isAscii: false };
    }
    if (LATIN1_DECODER === undefined) {
      try {
        LATIN1_DECODER = new TextDecoder('latin1', { fatal: false });
      } catch {
        LATIN1_DECODER = null;
      }
    }
    if (LATIN1_DECODER) {
      return { text: LATIN1_DECODER.decode(trimmed), isAscii: false };
    }
    let fallback = '';
    for (let i = 0; i < len; i += 1) {
      fallback += String.fromCharCode(trimmed[i]);
    }
    return { text: fallback, isAscii: false };
  }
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

  public replacementCharCount = 0;

  readFString(): string {
    const startOffset = this.offset;
    const length = this.readInt32();
    if (length === 0) return '';
    if (length > 0) {
      if (length > 10_000_000) {
        throw new LocresParseError(
          `Invalid ANSI FString length: ${length} at offset ${startOffset}`,
          {
            code: 'locres_fstring_length_corrupt',
            severity: 'critical',
            subsystem: 'locres',
            offset: startOffset,
            byteLength: this.bytes.byteLength,
            expected: '0..10000000',
            actual: String(length),
            message: `Invalid ANSI FString length (${length}) at offset ${startOffset}`,
            likelyCause: 'Stream alignment drifted due to version mismatch, custom header field, or truncated archive payload.',
            suggestedFix: 'Verify base .pak version, decryption key, and whether the game uses a customized .locres binary variant.',
            contextHex: formatHexWindow(this.bytes, startOffset),
          },
        );
      }
      const raw = this.readBytes(length);
      const trimmed = raw[raw.length - 1] === 0 ? raw.subarray(0, raw.length - 1) : raw;
      // Positive length in UE .locres represents ASCII / ANSI (Windows-1252) or UTF-8 bytes.
      // Try strict UTF-8 first so valid UTF-8 passes, falling back cleanly to Windows-1252 / Latin1
      // instead of injecting U+FFFD (◆?) on single-byte ANSI characters (e.g., curly quotes, dashes).
      const { text: decoded, isAscii } = decodeAnsiOrUtf8(trimmed);
      if (!isAscii && decoded.includes('\uFFFD')) this.replacementCharCount += 1;
      return decoded;
    }
    // UTF-16LE string: negative length means -length UTF-16 code units
    const charCount = -length;
    if (charCount > 10_000_000 || charCount < 0) {
      throw new LocresParseError(
        `Invalid UTF-16 FString length: ${charCount} at offset ${startOffset}`,
        {
          code: 'locres_fstring_length_corrupt',
          severity: 'critical',
          subsystem: 'locres',
          offset: startOffset,
          byteLength: this.bytes.byteLength,
          expected: '-10000000..-1',
          actual: String(length),
          message: `Invalid UTF-16 FString length (${charCount}) at offset ${startOffset}`,
          likelyCause: 'Stream alignment drifted or integer sign overflow occurred in custom cooker output.',
          suggestedFix: 'Inspect contextHex around this offset to verify .locres version and encoding.',
          contextHex: formatHexWindow(this.bytes, startOffset),
        },
      );
    }
    const byteCount = charCount * 2;
    const raw = this.readBytes(byteCount);
    const end = byteCount >= 2 && raw[byteCount - 2] === 0 && raw[byteCount - 1] === 0 ? byteCount - 2 : byteCount;
    const decoded = UTF16LE_DECODER.decode(raw.subarray(0, end));
    if (decoded.includes('\uFFFD')) this.replacementCharCount += 1;
    return decoded;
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
  private buf: Uint8Array;
  private view: DataView;
  private pos = 0;

  constructor(initialCapacity = 16 * 1024) {
    this.buf = new Uint8Array(initialCapacity);
    this.view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
  }

  private ensure(extra: number): void {
    const needed = this.pos + extra;
    if (needed <= this.buf.byteLength) return;
    let nextCap = this.buf.byteLength * 2;
    while (nextCap < needed) nextCap *= 2;
    const next = new Uint8Array(nextCap);
    next.set(this.buf.subarray(0, this.pos), 0);
    this.buf = next;
    this.view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
  }

  writeBytes(bytes: Uint8Array): void {
    this.ensure(bytes.byteLength);
    this.buf.set(bytes, this.pos);
    this.pos += bytes.byteLength;
  }

  writeUInt8(value: number): void {
    this.ensure(1);
    this.buf[this.pos] = value & 0xff;
    this.pos += 1;
  }

  writeInt32(value: number): void {
    this.ensure(4);
    this.view.setInt32(this.pos, value, true);
    this.pos += 4;
  }

  writeUInt32(value: number): void {
    this.ensure(4);
    this.view.setUint32(this.pos, value >>> 0, true);
    this.pos += 4;
  }

  writeBigInt64(value: bigint): void {
    this.ensure(8);
    this.view.setBigInt64(this.pos, value, true);
    this.pos += 8;
  }

  writeFString(str: string): void {
    const len = str.length;
    if (len === 0) {
      this.writeInt32(0);
      return;
    }
    // Check if strictly ASCII (0x00..0x7F); otherwise encode UTF-16LE for full Georgian Unreal Engine compatibility!
    let isAscii = true;
    for (let i = 0; i < len; i += 1) {
      if (str.charCodeAt(i) > 0x7f) {
        isAscii = false;
        break;
      }
    }

    if (isAscii) {
      const byteLen = len + 1;
      this.ensure(4 + byteLen);
      this.view.setInt32(this.pos, byteLen, true);
      this.pos += 4;
      for (let i = 0; i < len; i += 1) {
        this.buf[this.pos + i] = str.charCodeAt(i);
      }
      this.buf[this.pos + len] = 0;
      this.pos += byteLen;
    } else {
      const charCount = len + 1;
      const byteLen = charCount * 2;
      this.ensure(4 + byteLen);
      this.view.setInt32(this.pos, -charCount, true);
      this.pos += 4;
      for (let i = 0; i < len; i += 1) {
        this.view.setUint16(this.pos + i * 2, str.charCodeAt(i), true);
      }
      this.view.setUint16(this.pos + len * 2, 0, true);
      this.pos += byteLen;
    }
  }

  get byteLength(): number {
    return this.pos;
  }

  toUint8Array(): Uint8Array {
    return this.buf.slice(0, this.pos);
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
  const anomalies: UeSerializationAnomaly[] = [];
  const MAX_DETAILED_ANOMALIES = 40;
  const pushAnomaly = (a: UeSerializationAnomaly) => {
    if (anomalies.length < MAX_DETAILED_ANOMALIES) {
      anomalies.push(a);
    }
  };

  let version: 0 | 1 | 2 | 3 = 0;
  let localizedStringTable: string[] = [];
  let stringArrayOffsetValue: number | null = null;
  let stringArrayEndOffset: number | null = null;
  let refCountSum: number | null = null;

  try {
  if (hasMagic(bytes)) {
    reader.readBytes(16); // skip magic
    const rawVer = reader.readUInt8();
    if (rawVer !== 1 && rawVer !== 2 && rawVer !== 3) {
      throw new LocresParseError(`Unsupported .locres version: ${rawVer}`, {
        code: 'locres_unsupported_version',
        severity: 'critical',
        subsystem: 'locres',
        offset: 16,
        byteLength: bytes.byteLength,
        expected: '1 | 2 | 3',
        actual: String(rawVer),
        message: `Unsupported .locres version byte ${rawVer} at offset 16`,
        likelyCause: 'Game uses a newer or custom-forked Unreal Engine .locres format version.',
        suggestedFix: 'Capture this anomaly report and inspect contextHex to add version support.',
        contextHex: formatHexWindow(bytes, 16),
      });
    }
    version = rawVer;

    const stringArrayOffset = Number(reader.readInt64AsBigInt());
    stringArrayOffsetValue = stringArrayOffset;
    if (stringArrayOffset >= 0 && stringArrayOffset < reader.length) {
      const savedOffset = reader.offset;
      reader.offset = stringArrayOffset;
      const strCount = reader.readInt32();
      if (strCount < 0 || strCount > 2_000_000) {
        throw new LocresParseError(`Invalid localized string array count: ${strCount}`, {
          code: 'locres_fstring_length_corrupt',
          severity: 'critical',
          subsystem: 'locres',
          offset: stringArrayOffset,
          byteLength: bytes.byteLength,
          expected: '0..2000000',
          actual: String(strCount),
          message: `Invalid localized string array count (${strCount}) at offset ${stringArrayOffset}`,
          likelyCause: 'stringArrayOffset points to wrong location or file uses custom header padding.',
          suggestedFix: 'Check archive extraction/decompression integrity and inspect contextHex.',
          contextHex: formatHexWindow(bytes, stringArrayOffset),
        });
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
      pushAnomaly({
        code: 'locres_string_array_offset_oob',
        severity: 'warning',
        subsystem: 'locres',
        offset: 17,
        byteLength: bytes.byteLength,
        expected: `0..${reader.length - 1}`,
        actual: String(stringArrayOffset),
        message: `stringArrayOffset (${stringArrayOffset}) is outside file bounds (${reader.length} bytes)`,
        likelyCause: 'Truncated .locres extraction or non-standard header offset in custom UE4/UE5 fork.',
        suggestedFix: 'Verify container decompression and inspect header bytes via contextHex.',
        contextHex: formatHexWindow(bytes, 17),
      });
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
  const seenByNamespace = new Map<string, Set<string>>();
  let duplicateKeyCount = 0;
  let zeroHashCount = 0;
  let outOfBoundsIndexCount = 0;
  let minStringIndex: number | null = null;
  let maxStringIndex: number | null = null;
  for (let nsIdx = 0; nsIdx < namespaceCount; nsIdx += 1) {
    const ns = reader.readFTextKey(version).text;
    let nsSeen = seenByNamespace.get(ns);
    if (!nsSeen) {
      nsSeen = new Set<string>();
      seenByNamespace.set(ns, nsSeen);
    }
    const keyCount = reader.readUInt32();
    if (keyCount > 2_000_000) {
      throw new LocresParseError(`Invalid key count in namespace "${ns}": ${keyCount}`, {
        code: 'locres_fstring_length_corrupt',
        severity: 'critical',
        subsystem: 'locres',
        offset: Math.max(0, reader.offset - 4),
        byteLength: bytes.byteLength,
        expected: '0..2000000',
        actual: String(keyCount),
        message: `Invalid key count (${keyCount}) in namespace "${ns}"`,
        likelyCause: 'Namespace section stream drifted out of alignment before keyCount.',
        suggestedFix: 'Check previous FString length/encoding using contextHex.',
        contextHex: formatHexWindow(bytes, Math.max(0, reader.offset - 4)),
      });
    }
    for (let kIdx = 0; kIdx < keyCount; kIdx += 1) {
      const keyInfo = reader.readFTextKey(version);
      const sourceStringHash = reader.readUInt32();
      if (version >= 2 && sourceStringHash === 0) zeroHashCount += 1;
      if (nsSeen.has(keyInfo.text)) duplicateKeyCount += 1;
      else nsSeen.add(keyInfo.text);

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
          pushAnomaly({
            code: 'locres_string_index_oob',
            severity: 'warning',
            subsystem: 'locres',
            offset: Math.max(0, reader.offset - 4),
            byteLength: bytes.byteLength,
            expected: `0..${Math.max(0, localizedStringTable.length - 1)}`,
            actual: String(stringIndex),
            sampleKey: `${ns}::${keyInfo.text}`,
            message: `Out-of-bounds string index ${stringIndex} for ${ns}::${keyInfo.text}`,
            likelyCause: 'Entry index references outside localized string table (corrupt repack or mismatched cooker table).',
            suggestedFix: 'Rebuild .locres from clean source or verify string table serialization.',
          });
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
    const anomalyOffset =
      version === 0 ? namespaceSectionEndOffset : Math.min(bytes.byteLength - 1, stringArrayEndOffset ?? namespaceSectionEndOffset);
    pushAnomaly({
      code: 'locres_trailing_or_gap_bytes',
      severity: 'info',
      subsystem: 'locres',
      offset: anomalyOffset,
      byteLength: bytes.byteLength,
      expected: '0 trailing/gap bytes',
      actual: `${trailingBytes} bytes`,
      message: `Detected ${trailingBytes} unexpected trailing/gap byte(s) in .locres (v${version})`,
      likelyCause: 'Alignment padding or extra metadata appended by a custom UE4/UE5 localization tool or game branch.',
      suggestedFix: 'Confirm parsed entries round-trip cleanly; inspect contextHex if in-game text is missing.',
      contextHex: formatHexWindow(bytes, anomalyOffset),
    });
  }
  if (version >= 2 && refCountSum !== null && refCountSum !== entries.length) {
    warnings.push(`.locres string table refCount sum (${refCountSum}) differs from entry record count (${entries.length}).`);
    pushAnomaly({
      code: 'locres_refcount_mismatch',
      severity: 'warning',
      subsystem: 'locres',
      byteLength: bytes.byteLength,
      expected: String(entries.length),
      actual: String(refCountSum),
      message: `String table refCount sum (${refCountSum}) differs from entry count (${entries.length})`,
      likelyCause: 'Common in third-party locres editors or custom UE4.21–4.25 cookers (e.g., Days Gone-style branches) that leave stale refCounts.',
      suggestedFix: 'Recompile cleanly with QartuGame writeLocresByVersion to recalculate exact refCounts.',
    });
  }
  if (duplicateKeyCount > 0) {
    pushAnomaly({
      code: 'locres_duplicate_namespace_key',
      severity: 'warning',
      subsystem: 'locres',
      expected: '0 duplicate (namespace, key) pairs',
      actual: String(duplicateKeyCount),
      message: `Detected ${duplicateKeyCount} duplicate (namespace, key) record(s) inside a single .locres`,
      likelyCause: 'Multiple source packages emitted identical FText keys during cook or merge.',
      suggestedFix: 'QartuGame deduplicates keys automatically on recompile; review conflicting strings if text appears wrong.',
    });
  }
  if (reader.replacementCharCount > 0) {
    pushAnomaly({
      code: 'locres_encoding_replacement_char',
      severity: 'warning',
      subsystem: 'locres',
      actual: String(reader.replacementCharCount),
      message: `${reader.replacementCharCount} FString(s) contained U+FFFD replacement characters during decoding`,
      likelyCause: 'Non-standard single-byte codepage (e.g. Cyrillic/ANSI) or malformed UTF-16LE surrogate pair.',
      suggestedFix: 'Verify source culture encoding and re-export translations in UTF-16LE.',
    });
  }
  if (version >= 2 && entries.length >= 20 && zeroHashCount / entries.length > 0.5) {
    pushAnomaly({
      code: 'locres_unusual_hash_zero',
      severity: 'info',
      subsystem: 'locres',
      expected: 'mostly non-zero FCrc::StrCrc32 hashes',
      actual: `${zeroHashCount}/${entries.length} zero hashes`,
      message: `${zeroHashCount}/${entries.length} entries have sourceStringHash=0 in v${version} .locres`,
      likelyCause: 'File was synthesized without original sourceText hashes (some strict UE builds check SourceStringHash).',
      suggestedFix: 'Merge translations into the original base .locres when available to preserve authentic source hashes.',
    });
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
    anomalies,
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
  } catch (err) {
    if (err instanceof LocresParseError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    throw new LocresParseError(msg, {
      code: 'locres_truncated_stream',
      severity: 'critical',
      subsystem: 'locres',
      offset: reader.offset,
      byteLength: bytes.byteLength,
      message: msg,
      likelyCause: 'Binary .locres stream ended unexpectedly or header was corrupted during archive extraction.',
      suggestedFix: 'Inspect contextHex and verify archive decompression/AES key integrity.',
      contextHex: formatHexWindow(bytes, reader.offset),
    });
  }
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
  preParsed?: LocresFile,
): LocresRoundTripResult {
  const dedupedExpected = deduplicateLocresEntries(expectedEntries);
  try {
    const reopened = preParsed ?? parseLocres(bytes);
    const byNs = new Map<string, Map<string, LocresEntry>>();
    const replacementCharKeys: string[] = [];
    const unresolvedPlaceholderKeys: string[] = [];
    const unbalancedMarkupKeys: string[] = [];
    const invisibleOnlyKeys: string[] = [];
    let replacementCharCount = 0;
    let unresolvedPlaceholderCount = 0;
    let unbalancedMarkupCount = 0;
    let invisibleOnlyCount = 0;

    for (const item of reopened.entries) {
      let nsMap = byNs.get(item.namespace);
      if (!nsMap) {
        nsMap = new Map<string, LocresEntry>();
        byNs.set(item.namespace, nsMap);
      }
      nsMap.set(item.key, item);
      if (item.value.includes('\uFFFD')) {
        replacementCharCount += 1;
        if (replacementCharKeys.length < 25) replacementCharKeys.push(`${item.namespace}::${item.key}`);
      }
      if (item.value.includes('⟦') && findUnresolvedMaskPlaceholders(item.value).length > 0) {
        unresolvedPlaceholderCount += 1;
        if (unresolvedPlaceholderKeys.length < 25) unresolvedPlaceholderKeys.push(`${item.namespace}::${item.key}`);
      }
      if (item.value.includes('<') && hasUnbalancedRichTextTags(item.value)) {
        unbalancedMarkupCount += 1;
        if (unbalancedMarkupKeys.length < 25) unbalancedMarkupKeys.push(`${item.namespace}::${item.key}`);
      }
      if (isInvisibleOnlyText(item.value)) {
        invisibleOnlyCount += 1;
        if (invisibleOnlyKeys.length < 25) invisibleOnlyKeys.push(`${item.namespace}::${item.key}`);
      }
    }

    const missingKeys: string[] = [];
    const mismatchedValues: string[] = [];
    let introducedReplacementChars = 0;

    for (const exp of dedupedExpected) {
      const actual = byNs.get(exp.namespace)?.get(exp.key);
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

const SYNTHETIC_FTEXT_NAMESPACES = new Set([
  'default',
  'normalexport',
  'functionexport',
  'blueprintgeneratedclass',
  'widgetblueprintgeneratedclass',
  'userwidget',
  'actor',
  'object',
  'class',
  'datatable',
  'stringtable',
]);

/**
 * Resolves the real Unreal Engine FTextLocalizationManager (namespace, key) pair for
 * Blueprint/UAsset FText entries so compiled .locres files actually match game lookups.
 * Strips extraction context prefixes like "TextBlock_0.Text::A1B2..." or
 * "ExecuteUbergraph.EX_TextConst[0]::KEY" and converts synthetic helper fallback namespaces
 * ("Default", "NormalExport", etc.) back to Unreal's empty root namespace "".
 */
export function resolveFTextLocresIdentity(entry: {
  namespace?: string;
  key: string;
  assetType?: string;
  sourceKind?: string;
}): { namespace: string; key: string; normalized: boolean } {
  const origNs = (entry.namespace ?? '').trim();
  const origKey = (entry.key ?? '').trim();
  const isFTextOrUasset =
    entry.assetType === 'uasset' ||
    entry.sourceKind === 'ftext' ||
    /\.EX_TextConst\[\d+\]::/i.test(origKey);

  if (!isFTextOrUasset) {
    return { namespace: origNs, key: origKey, normalized: false };
  }

  let resolvedNs = origNs;
  let resolvedKey = origKey;
  let normalized = false;

  if (SYNTHETIC_FTEXT_NAMESPACES.has(origNs.toLowerCase())) {
    resolvedNs = '';
    normalized = true;
  }

  const isBinaryFallback = /^BinaryFallback\.([A-Za-z0-9_-]{6,})$/i.exec(resolvedKey);
  if (isBinaryFallback) {
    resolvedKey = isBinaryFallback[1];
    normalized = true;
  }

  const sepIdx = resolvedKey.lastIndexOf('::');
  if (sepIdx > 0 && sepIdx + 2 < resolvedKey.length) {
    const prefix = resolvedKey.slice(0, sepIdx);
    const suffix = resolvedKey.slice(sepIdx + 2).trim();
    const looksLikeUeKey =
      /^[0-9a-fA-F]{16,}$/.test(suffix) ||
      /\.EX_TextConst\[\d+\]$/i.test(prefix) ||
      /\.[A-Za-z_][A-Za-z0-9_]*(?:\[\d+\])?$/.test(prefix);
    if (suffix.length > 0 && looksLikeUeKey) {
      resolvedKey = suffix;
      normalized = true;
    }
  }

  return { namespace: resolvedNs, key: resolvedKey, normalized };
}

/**
 * Reads the binary .locres format version (0–3) quickly from the header without full parsing.
 */
export function detectLocresVersionByte(bytes: Uint8Array): 0 | 1 | 2 | 3 | null {
  if (!bytes || bytes.byteLength < 17) return null;
  let matchesMagic = true;
  for (let i = 0; i < LOCRES_MAGIC.length; i += 1) {
    if (bytes[i] !== LOCRES_MAGIC[i]) {
      matchesMagic = false;
      break;
    }
  }
  if (!matchesMagic) return null;
  const ver = bytes[16];
  if (ver === 0 || ver === 1 || ver === 2 || ver === 3) return ver;
  return null;
}

/**
 * Serializes entries into a valid Unreal Engine .locres binary matching the requested format version.
 * Use v1 (Compact) for pre-UE4.21 games, v2 (Optimized) for UE4.21-4.25, and v3 for UE4.26+/UE5.
 */
export function writeLocresByVersion(entries: LocresEntry[], version: 0 | 1 | 2 | 3): Uint8Array {
  switch (version) {
    case 0:
      return writeLocresLegacyV0(entries);
    case 1:
      return writeLocresCompactV1(entries);
    case 2:
      return writeLocresOptimizedV2(entries);
    case 3:
    default:
      return writeLocresOptimizedV3(entries);
  }
}

