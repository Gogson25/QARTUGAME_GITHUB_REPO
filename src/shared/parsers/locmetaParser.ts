/**
 * Real Unreal Engine binary .locmeta (FTextLocalizationMetaDataResource) parser and serializer.
 * Supports:
 *  - Version 0 (Initial): Magic FGuid + uint8 Version + FString NativeCulture + FString NativeLocRes
 *  - Version 1 (AddedCompiledCultures): + TArray<FString> CompiledCultures
 *
 * Magic FGuid starts with 0xA14C4F43 (LE bytes: 43 4F 4C A1, or BE signature A1 4C 4F 43 in synthetic/custom tools).
 */

export const LOCMETA_MAGIC_WORD0_LE = 0xa14c4f43;
export const LOCMETA_MAGIC = new Uint8Array([
  // FGuid(0xA14C4F43, 0x4D455441, 0x494E464F, 0x55453400) in UE little-endian uint32 words
  0x43, 0x4f, 0x4c, 0xa1,
  0x41, 0x54, 0x45, 0x4d,
  0x4f, 0x46, 0x4e, 0x49,
  0x00, 0x34, 0x45, 0x55,
]);

export interface LocmetaFile {
  version: 0 | 1;
  nativeCulture: string;
  nativeLocRes: string;
  compiledCultures: string[];
  warnings: string[];
}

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
    if (this.offset + n > this.bytes.byteLength) {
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
        return new TextDecoder('utf-8', { fatal: true }).decode(trimmed);
      } catch {
        try {
          return new TextDecoder('windows-1252', { fatal: false }).decode(trimmed);
        } catch {
          return new TextDecoder('latin1', { fatal: false }).decode(trimmed);
        }
      }
    }
    const charCount = -length;
    if (charCount > 1_000_000) {
      throw new Error(`Invalid UTF-16 FString length in .locmeta: ${charCount}`);
    }
    const byteCount = charCount * 2;
    const raw = this.readBytes(byteCount);
    const end =
      byteCount >= 2 && raw[byteCount - 2] === 0 && raw[byteCount - 1] === 0 ? byteCount - 2 : byteCount;
    return new TextDecoder('utf-16le', { fatal: false }).decode(raw.subarray(0, end));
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
  const word0Le = view.getUint32(0, true);
  const word0Be = view.getUint32(0, false);
  // Real UE4/UE5 FGuid::A == 0xA14C4F43 (LE: 43 4F 4C A1, BE: A1 4C 4F 43)
  return word0Le === LOCMETA_MAGIC_WORD0_LE || word0Be === LOCMETA_MAGIC_WORD0_LE;
}

export function parseLocmeta(buffer: ArrayBuffer | Uint8Array): LocmetaFile {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 17) {
    throw new Error(`Invalid .locmeta binary: expected at least 17 bytes, received ${bytes.byteLength}`);
  }
  if (!hasLocmetaMagic(bytes)) {
    throw new Error('Invalid .locmeta binary: missing Unreal Engine LocMeta magic GUID (0xA14C4F43)');
  }

  const reader = new LocmetaReader(bytes);
  const warnings: string[] = [];
  reader.readBytes(16); // FGuid Magic

  const rawVer = reader.readUInt8();
  if (rawVer !== 0 && rawVer !== 1) {
    throw new Error(`Unsupported .locmeta version: ${rawVer}`);
  }
  const version: 0 | 1 = rawVer;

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

  if (!nativeCulture) {
    warnings.push('.locmeta header has an empty NativeCulture string.');
  }
  if (!nativeLocRes) {
    warnings.push('.locmeta header has an empty NativeLocRes string.');
  }

  return {
    version,
    nativeCulture,
    nativeLocRes,
    compiledCultures,
    warnings,
  };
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

  const uniqueCultures: string[] = [];
  const seen = new Set<string>();
  for (const c of params.compiledCultures) {
    const clean = c.trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      uniqueCultures.push(clean);
    }
  }
  out.writeInt32(uniqueCultures.length);
  for (const c of uniqueCultures) {
    out.writeFString(c);
  }
  return out.toUint8Array();
}
