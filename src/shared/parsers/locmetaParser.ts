/**
 * Real Unreal Engine binary .locmeta (FTextLocalizationMetaDataResource) parser and serializer.
 * Supports:
 *  - Version 0 (Initial): Magic FGuid + uint8 Version + FString NativeCulture + FString NativeLocRes
 *  - Version 1 (AddedCompiledCultures): + TArray<FString> CompiledCultures
 *  - Version 2 (AddedIsUGC): + uint32 bIsUGC (FArchive bool)
 *
 * Standard Unreal Engine LocMetaMagic FGuid:
 *   FGuid(0xA14CEE4F, 0x83554868, 0xBD464C6C, 0x7C50DA70)
 *   On-disk LE bytes: 4F EE 4C A1 68 48 55 83 6C 4C 46 BD 70 DA 50 7C
 */

import {
  formatHexWindow,
  type UeSerializationAnomaly,
} from './serializationAnomaly.js';

export const LOCMETA_MAGIC_GUID = [0xa14cee4f, 0x83554868, 0xbd464c6c, 0x7c50da70] as const;
export const LOCMETA_MAGIC_WORD0_LE = LOCMETA_MAGIC_GUID[0];
export const LOCMETA_LEGACY_WRONG_MAGIC_WORD0 = 0xa14c4f43;
export const LOCMETA_EXPECTED_GUID_HEX = '0xA14CEE4F-0x83554868-0xBD464C6C-0x7C50DA70';
export const LOCMETA_EXPECTED_BYTES_HEX = '4F EE 4C A1 68 48 55 83 6C 4C 46 BD 70 DA 50 7C';

export const LOCMETA_MAGIC = new Uint8Array([
  0x4f, 0xee, 0x4c, 0xa1,
  0x68, 0x48, 0x55, 0x83,
  0x6c, 0x4c, 0x46, 0xbd,
  0x70, 0xda, 0x50, 0x7c,
]);

export type LocmetaVersion = 0 | 1 | 2;

export interface LocmetaHeaderDiagnostics {
  fileSizeBytes: number;
  readerOffsetBeforeParse: number;
  first16BytesHex: string;
  detectedGuidWords: [number, number, number, number] | null;
  detectedGuidHex: string | null;
  expectedGuidHex: string;
  matchesStandardMagic: boolean;
  matchesDeprecatedWrongMagicWord0: boolean;
  versionByte: number | null;
}

export class LocmetaParseError extends Error {
  readonly diagnostics: LocmetaHeaderDiagnostics;
  readonly anomaly?: UeSerializationAnomaly;

  constructor(
    message: string,
    diagnostics: LocmetaHeaderDiagnostics,
    anomaly?: UeSerializationAnomaly,
  ) {
    super(message);
    this.name = 'LocmetaParseError';
    this.diagnostics = diagnostics;
    this.anomaly = anomaly;
  }
}

export interface LocmetaFile {
  version: LocmetaVersion;
  nativeCulture: string;
  nativeLocRes: string;
  compiledCultures: string[];
  isUGC?: boolean;
  trailingBytes?: number;
  warnings: string[];
  diagnostics: LocmetaHeaderDiagnostics;
  anomalies?: UeSerializationAnomaly[];
}

function formatHexBytes(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += 1) {
    parts.push(bytes[i].toString(16).toUpperCase().padStart(2, '0'));
  }
  return parts.join(' ');
}

function formatGuidWordsHex(words: readonly [number, number, number, number]): string {
  return words.map((w) => `0x${(w >>> 0).toString(16).toUpperCase().padStart(8, '0')}`).join('-');
}

export function inspectLocmetaHeader(buffer: ArrayBuffer | Uint8Array): LocmetaHeaderDiagnostics {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const fileSizeBytes = bytes.byteLength;
  const first16BytesHex = formatHexBytes(bytes.subarray(0, Math.min(16, fileSizeBytes)));
  const versionByte = fileSizeBytes >= 17 ? bytes[16] : null;

  let detectedGuidWords: [number, number, number, number] | null = null;
  let detectedGuidHex: string | null = null;
  let matchesStandardMagic = false;
  let matchesDeprecatedWrongMagicWord0 = false;

  if (fileSizeBytes >= 16) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const w0 = view.getUint32(0, true);
    const w1 = view.getUint32(4, true);
    const w2 = view.getUint32(8, true);
    const w3 = view.getUint32(12, true);
    detectedGuidWords = [w0, w1, w2, w3];
    detectedGuidHex = formatGuidWordsHex(detectedGuidWords);
    matchesDeprecatedWrongMagicWord0 = w0 === LOCMETA_LEGACY_WRONG_MAGIC_WORD0;
    matchesStandardMagic =
      fileSizeBytes >= 17 &&
      w0 === LOCMETA_MAGIC_GUID[0] &&
      w1 === LOCMETA_MAGIC_GUID[1] &&
      w2 === LOCMETA_MAGIC_GUID[2] &&
      w3 === LOCMETA_MAGIC_GUID[3];
  }

  return {
    fileSizeBytes,
    readerOffsetBeforeParse: 0,
    first16BytesHex,
    detectedGuidWords,
    detectedGuidHex,
    expectedGuidHex: LOCMETA_EXPECTED_GUID_HEX,
    matchesStandardMagic,
    matchesDeprecatedWrongMagicWord0,
    versionByte,
  };
}

const LOCMETA_UTF8_FATAL = new TextDecoder('utf-8', { fatal: true });
const LOCMETA_UTF16LE = new TextDecoder('utf-16le', { fatal: false });
let LOCMETA_WIN1252: TextDecoder | null | undefined;
let LOCMETA_LATIN1: TextDecoder | null | undefined;

class LocmetaReader {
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
    if (n < 0 || this.offset + n > this.bytes.byteLength) {
      throw new Error(
        `Unexpected end of .locmeta file at offset ${this.offset} (need ${n} bytes, total ${this.bytes.byteLength})`,
      );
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
      if (length > 1_000_000) {
        throw new Error(`Invalid ANSI FString length in .locmeta: ${length}`);
      }
      const raw = this.readBytes(length);
      const trimmed = raw[raw.length - 1] === 0 ? raw.subarray(0, raw.length - 1) : raw;
      try {
        return LOCMETA_UTF8_FATAL.decode(trimmed);
      } catch {
        if (LOCMETA_WIN1252 === undefined) {
          try {
            LOCMETA_WIN1252 = new TextDecoder('windows-1252', { fatal: false });
          } catch {
            LOCMETA_WIN1252 = null;
          }
        }
        if (LOCMETA_WIN1252) return LOCMETA_WIN1252.decode(trimmed);
        if (LOCMETA_LATIN1 === undefined) {
          try {
            LOCMETA_LATIN1 = new TextDecoder('latin1', { fatal: false });
          } catch {
            LOCMETA_LATIN1 = null;
          }
        }
        if (LOCMETA_LATIN1) return LOCMETA_LATIN1.decode(trimmed);
        let s = '';
        for (let i = 0; i < trimmed.byteLength; i += 1) s += String.fromCharCode(trimmed[i]);
        return s;
      }
    }
    const charCount = -length;
    if (charCount > 1_000_000 || charCount < 0) {
      throw new Error(`Invalid UTF-16 FString length in .locmeta: ${charCount}`);
    }
    const byteCount = charCount * 2;
    const raw = this.readBytes(byteCount);
    const end =
      byteCount >= 2 && raw[byteCount - 2] === 0 && raw[byteCount - 1] === 0 ? byteCount - 2 : byteCount;
    return LOCMETA_UTF16LE.decode(raw.subarray(0, end));
  }
}

class LocmetaWriter {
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

  writeFString(str: string): void {
    if (str.length === 0) {
      this.writeInt32(0);
      return;
    }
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

export function hasLocmetaMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 17) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return (
    view.getUint32(0, true) === LOCMETA_MAGIC_GUID[0] &&
    view.getUint32(4, true) === LOCMETA_MAGIC_GUID[1] &&
    view.getUint32(8, true) === LOCMETA_MAGIC_GUID[2] &&
    view.getUint32(12, true) === LOCMETA_MAGIC_GUID[3]
  );
}

export function parseLocmeta(buffer: ArrayBuffer | Uint8Array): LocmetaFile {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const diagnostics = inspectLocmetaHeader(bytes);

  if (bytes.byteLength < 17) {
    const msg = `Invalid .locmeta binary: expected at least 17 bytes, received ${bytes.byteLength} (offset=${diagnostics.readerOffsetBeforeParse}, firstBytes=[${diagnostics.first16BytesHex || 'empty'}])`;
    throw new LocmetaParseError(msg, diagnostics, {
      code: 'locmeta_truncated_stream',
      severity: 'critical',
      subsystem: 'locmeta',
      offset: 0,
      byteLength: bytes.byteLength,
      expected: '>=17 bytes',
      actual: `${bytes.byteLength} bytes`,
      message: msg,
      likelyCause: '.locmeta file is empty or truncated during PAK/IoStore extraction.',
      suggestedFix: 'Verify archive decompression and extraction integrity.',
      contextHex: formatHexWindow(bytes, 0),
    });
  }
  if (!diagnostics.matchesStandardMagic) {
    const wrongLegacyHint = diagnostics.matchesDeprecatedWrongMagicWord0
      ? ' (detected non-Unreal synthetic signature 0xA14C4F43)'
      : '';
    const msg = `Invalid .locmeta binary: missing Unreal Engine LocMeta magic GUID (expected ${LOCMETA_EXPECTED_GUID_HEX} / [${LOCMETA_EXPECTED_BYTES_HEX}], found ${diagnostics.detectedGuidHex ?? 'unknown'} / [${diagnostics.first16BytesHex}], size=${diagnostics.fileSizeBytes}B, offset=${diagnostics.readerOffsetBeforeParse})${wrongLegacyHint}`;
    throw new LocmetaParseError(msg, diagnostics, {
      code: diagnostics.matchesDeprecatedWrongMagicWord0 ? 'locmeta_wrong_legacy_guid' : 'locmeta_magic_mismatch',
      severity: 'critical',
      subsystem: 'locmeta',
      offset: 0,
      byteLength: bytes.byteLength,
      expected: LOCMETA_EXPECTED_GUID_HEX,
      actual: diagnostics.detectedGuidHex ?? 'unknown',
      message: msg,
      likelyCause: diagnostics.matchesDeprecatedWrongMagicWord0
        ? 'File was generated with deprecated non-standard signature 0xA14C4F43.'
        : 'Stream offset mismatch, encrypted payload, or custom game header wrapper.',
      suggestedFix: 'Re-extract from decrypted archive and verify FGuid byte order.',
      contextHex: formatHexWindow(bytes, 0),
    });
  }

  const reader = new LocmetaReader(bytes);
  const warnings: string[] = [];
  const anomalies: UeSerializationAnomaly[] = [];
  reader.readBytes(16); // FGuid LocMetaMagic

  const rawVer = reader.readUInt8();
  if (rawVer !== 0 && rawVer !== 1 && rawVer !== 2) {
    const msg = `Unsupported .locmeta version: ${rawVer} (size=${diagnostics.fileSizeBytes}B, first16=[${diagnostics.first16BytesHex}])`;
    throw new LocmetaParseError(msg, diagnostics, {
      code: 'locmeta_unsupported_version',
      severity: 'critical',
      subsystem: 'locmeta',
      offset: 16,
      byteLength: bytes.byteLength,
      expected: '0 | 1 | 2',
      actual: String(rawVer),
      message: msg,
      likelyCause: 'Game uses a newer or custom-modified Unreal Engine .locmeta schema.',
      suggestedFix: 'Inspect contextHex around offset 16 and extend LocmetaVersion parser.',
      contextHex: formatHexWindow(bytes, 16),
    });
  }
  const version: LocmetaVersion = rawVer;

  try {
    const nativeCulture = reader.readFString().trim();
    const nativeLocRes = reader.readFString().trim();

    const compiledCultures: string[] = [];
    if (version >= 1) {
      const count = reader.readInt32();
      if (count < 0 || count > 2048) {
        throw new Error(`Invalid CompiledCultures count in .locmeta: ${count}`);
      }
      const seen = new Set<string>();
      for (let i = 0; i < count; i += 1) {
        const cult = reader.readFString().trim();
        if (!cult) continue;
        const lower = cult.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          compiledCultures.push(cult);
        }
      }
    } else if (nativeCulture) {
      compiledCultures.push(nativeCulture);
    }

    let isUGC: boolean | undefined;
    if (version >= 2) {
      // UE FArchive serializes bool bIsUGC as 4-byte LE uint32 (UBOOL)
      const rawIsUgc = reader.readUInt32();
      isUGC = rawIsUgc !== 0;
    }

    const trailingBytes = Math.max(0, reader.length - reader.offset);
    if (trailingBytes > 0) {
      warnings.push(`Detected ${trailingBytes} unexpected trailing byte(s) in .locmeta binary.`);
      anomalies.push({
        code: 'locmeta_trailing_bytes',
        severity: 'info',
        subsystem: 'locmeta',
        offset: reader.offset,
        byteLength: bytes.byteLength,
        expected: '0 trailing bytes',
        actual: `${trailingBytes} bytes`,
        message: `Detected ${trailingBytes} unexpected trailing byte(s) after .locmeta v${version} header`,
        likelyCause: 'Custom engine branch appended additional metadata fields after standard FLocMetaFile.',
        suggestedFix: 'Inspect contextHex to verify whether extra flags affect culture loading.',
        contextHex: formatHexWindow(bytes, reader.offset),
      });
    }

    if (!nativeCulture) {
      warnings.push('.locmeta header has an empty NativeCulture string.');
      anomalies.push({
        code: 'locmeta_empty_native_fields',
        severity: 'warning',
        subsystem: 'locmeta',
        message: '.locmeta header has an empty NativeCulture string',
        likelyCause: 'Target was compiled with stripped or blank native culture metadata.',
        suggestedFix: 'Infer fallback native culture from physical localization folder layout.',
      });
    }
    if (!nativeLocRes) {
      warnings.push('.locmeta header has an empty NativeLocRes string.');
      anomalies.push({
        code: 'locmeta_empty_native_fields',
        severity: 'warning',
        subsystem: 'locmeta',
        message: '.locmeta header has an empty NativeLocRes string',
        likelyCause: 'Target metadata lacks a native .locres relative path.',
        suggestedFix: 'Resolve companion .locres path directly under <Target>/<Culture>/<Target>.locres.',
      });
    }

    return {
      version,
      nativeCulture,
      nativeLocRes,
      compiledCultures,
      ...(isUGC !== undefined ? { isUGC } : {}),
      trailingBytes,
      warnings,
      diagnostics,
      anomalies,
    };
  } catch (err) {
    if (err instanceof LocmetaParseError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    throw new LocmetaParseError(
      `${msg} (version=${version}, size=${diagnostics.fileSizeBytes}B, first16=[${diagnostics.first16BytesHex}])`,
      diagnostics,
      {
        code: 'locmeta_truncated_stream',
        severity: 'critical',
        subsystem: 'locmeta',
        offset: reader.offset,
        byteLength: bytes.byteLength,
        message: msg,
        likelyCause: 'Truncated or malformed .locmeta payload.',
        suggestedFix: 'Inspect contextHex and re-extract from base archive.',
        contextHex: formatHexWindow(bytes, reader.offset),
      },
    );
  }
}

export function writeLocmetaV0(params: {
  nativeCulture: string;
  nativeLocRes: string;
}): Uint8Array {
  const out = new LocmetaWriter();
  out.writeBytes(LOCMETA_MAGIC);
  out.writeUInt8(0);
  out.writeFString(params.nativeCulture);
  out.writeFString(params.nativeLocRes);
  return out.toUint8Array();
}

function normalizeUniqueCultures(compiledCultures: string[]): string[] {
  const uniqueCultures: string[] = [];
  const seen = new Set<string>();
  for (const c of compiledCultures) {
    const clean = c.trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      uniqueCultures.push(clean);
    }
  }
  return uniqueCultures;
}

export function writeLocmetaV1(params: {
  nativeCulture: string;
  nativeLocRes: string;
  compiledCultures: string[];
}): Uint8Array {
  const out = new LocmetaWriter();
  out.writeBytes(LOCMETA_MAGIC);
  out.writeUInt8(1);
  out.writeFString(params.nativeCulture);
  out.writeFString(params.nativeLocRes);

  const uniqueCultures = normalizeUniqueCultures(params.compiledCultures);
  out.writeInt32(uniqueCultures.length);
  for (const c of uniqueCultures) {
    out.writeFString(c);
  }
  return out.toUint8Array();
}

export function writeLocmetaV2(params: {
  nativeCulture: string;
  nativeLocRes: string;
  compiledCultures: string[];
  isUGC?: boolean;
}): Uint8Array {
  const out = new LocmetaWriter();
  out.writeBytes(LOCMETA_MAGIC);
  out.writeUInt8(2);
  out.writeFString(params.nativeCulture);
  out.writeFString(params.nativeLocRes);

  const uniqueCultures = normalizeUniqueCultures(params.compiledCultures);
  out.writeInt32(uniqueCultures.length);
  for (const c of uniqueCultures) {
    out.writeFString(c);
  }
  out.writeUInt32(params.isUGC ? 1 : 0);
  return out.toUint8Array();
}
