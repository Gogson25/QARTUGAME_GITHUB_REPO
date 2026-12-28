import crypto from 'crypto';
import fs from 'fs';

const HEX_256BIT_KEY = /^(?:0x)?[0-9a-fA-F]{64}$/;

/**
 * Validates AES-256 key formatting locally and checks whether a Pak archive appears encrypted.
 * Does NOT perform brute force, key cracking, DRM bypass, or network upload.
 */
export function validateLocalAesKeyFormat(rawKey: string): { validFormat: boolean; normalized: string; reason?: string } {
  const cleaned = rawKey.trim();
  if (!cleaned) {
    return { validFormat: false, normalized: '', reason: 'AES გასაღები ცარიელია.' };
  }
  if (!HEX_256BIT_KEY.test(cleaned)) {
    return {
      validFormat: false,
      normalized: '',
      reason: 'AES-256 გასაღები უნდა იყოს ზუსტად 64 თექვსმეტობითი (hex) სიმბოლო.',
    };
  }
  const normalized = cleaned.replace(/^0x/i, '').toUpperCase();
  return { validFormat: true, normalized };
}

export function maskAesKeyForDisplay(hexKey: string): string {
  const clean = hexKey.replace(/^0x/i, '');
  if (clean.length < 12) return '••••';
  return `${clean.slice(0, 4)}…${clean.slice(-4)}`;
}

/**
 * Inspects the tail of an Unreal .pak file for the FPakInfo magic (0x5A6F12E1)
 * and decodes PAK version (v1-v11), encryption flag, key GUID, index bounds,
 * and compression method slots without attempting decryption or cracking.
 */
export function inspectPakFooter(pakPath: string): {
  isPak: boolean;
  hasEncryptionFlag: boolean;
  version?: number;
  indexOffset?: number;
  indexSize?: number;
  indexHash?: string;
  encryptionKeyGuid?: string;
  compressionMethods?: string[];
  footerSize?: number;
  reason?: string;
} {
  if (!fs.existsSync(pakPath)) {
    return { isPak: false, hasEncryptionFlag: false, reason: 'Archive file not found.' };
  }
  const stat = fs.statSync(pakPath);
  if (stat.size < 44) {
    return { isPak: false, hasEncryptionFlag: false, reason: 'File too small to be a valid Pak archive.' };
  }
  const fd = fs.openSync(pakPath, 'r');
  try {
    const readSize = Math.min(512, stat.size);
    const buffer = Buffer.alloc(readSize);
    fs.readSync(fd, buffer, 0, readSize, stat.size - readSize);
    const magic = Buffer.from([0xe1, 0x12, 0x6f, 0x5a]); // Little-endian 0x5A6F12E1
    const magicIdx = buffer.lastIndexOf(magic);
    if (magicIdx === -1) {
      return { isPak: false, hasEncryptionFlag: false, reason: 'Unreal Pak magic signature not found.' };
    }
    const rawVersion = magicIdx + 8 <= buffer.length ? buffer.readUInt32LE(magicIdx + 4) : undefined;
    const version = rawVersion !== undefined && rawVersion > 0 && rawVersion < 30 ? rawVersion : undefined;
    const encryptedFlag = version !== undefined && version < 4 ? false : magicIdx > 0 ? buffer[magicIdx - 1] === 1 : false;

    let encryptionKeyGuid: string | undefined;
    if ((version === undefined || version >= 7) && magicIdx >= 17) {
      const guidBytes = buffer.subarray(magicIdx - 17, magicIdx - 1);
      const nonZero = guidBytes.some((b) => b !== 0);
      if (nonZero) {
        encryptionKeyGuid = Buffer.from(guidBytes).toString('hex').toUpperCase();
      }
    }

    let indexOffset: number | undefined;
    let indexSize: number | undefined;
    let indexHash: string | undefined;
    if (magicIdx + 24 <= buffer.length) {
      const off = buffer.readBigInt64LE(magicIdx + 8);
      const sz = buffer.readBigInt64LE(magicIdx + 16);
      if (off >= 0n && off <= BigInt(stat.size)) indexOffset = Number(off);
      if (sz >= 0n && sz <= BigInt(stat.size)) indexSize = Number(sz);
    }
    if (magicIdx + 44 <= buffer.length) {
      indexHash = Buffer.from(buffer.subarray(magicIdx + 24, magicIdx + 44)).toString('hex').toLowerCase();
    }

    const compressionMethods: string[] = [];
    if (version !== undefined && version >= 8) {
      const compStart = magicIdx + 44; // Magic(4) + Version(4) + IndexOffset(8) + IndexSize(8) + SHA1(20)
      const slotSize = 32;
      const availableSlots = Math.floor((buffer.length - compStart) / slotSize);
      for (let slot = 0; slot < Math.min(5, Math.max(0, availableSlots)); slot += 1) {
        const rawSlot = buffer.subarray(compStart + slot * slotSize, compStart + (slot + 1) * slotSize);
        const nul = rawSlot.indexOf(0);
        const label = rawSlot
          .subarray(0, nul === -1 ? slotSize : nul)
          .toString('ascii')
          .trim();
        if (label && /^[A-Za-z0-9_.-]+$/.test(label)) {
          compressionMethods.push(label);
        }
      }
    }

    const footerStart =
      version !== undefined && version < 4
        ? magicIdx
        : version !== undefined && version < 7
          ? Math.max(0, magicIdx - 1)
          : Math.max(0, magicIdx - 17);
    const footerSize = buffer.length - footerStart;

    return {
      isPak: true,
      hasEncryptionFlag: encryptedFlag,
      version,
      indexOffset,
      indexSize,
      indexHash,
      encryptionKeyGuid,
      compressionMethods: compressionMethods.length > 0 ? compressionMethods : undefined,
      footerSize,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export interface PakV11StructureReport {
  valid: boolean;
  isPak: boolean;
  pakVersion?: number;
  fileSizeBytes: number;
  footerSize?: number;
  encryptedIndex: boolean;
  encryptionKeyGuid?: string;
  compressionMethods?: string[];
  primaryIndexOffset?: number;
  primaryIndexSize?: number;
  primaryIndexHash?: string;
  primaryIndexHashValid?: boolean;
  mountPoint?: string;
  entryCount?: number;
  pathHashIndexPresent?: boolean;
  pathHashIndexOffset?: number;
  pathHashIndexSize?: number;
  pathHashIndexHash?: string;
  pathHashIndexHashValid?: boolean;
  fullDirectoryIndexPresent?: boolean;
  fullDirectoryIndexOffset?: number;
  fullDirectoryIndexSize?: number;
  fullDirectoryIndexHash?: string;
  fullDirectoryIndexHashValid?: boolean;
  fullDirectoryFiles?: string[];
  errors: string[];
  warnings: string[];
}

function readPakFString(buf: Buffer, state: { offset: number }): string {
  if (state.offset + 4 > buf.length) {
    throw new Error(`Unexpected end of PAK index FString length at offset ${state.offset}`);
  }
  const len = buf.readInt32LE(state.offset);
  state.offset += 4;
  if (len === 0) return '';
  if (len > 0) {
    if (len > 1_000_000 || state.offset + len > buf.length) {
      throw new Error(`Invalid PAK FString ANSI length: ${len}`);
    }
    const raw = buf.subarray(state.offset, state.offset + len);
    state.offset += len;
    const end = raw[raw.length - 1] === 0 ? raw.length - 1 : raw.length;
    return raw.subarray(0, end).toString('utf8');
  }
  const charCount = -len;
  const byteCount = charCount * 2;
  if (charCount > 1_000_000 || state.offset + byteCount > buf.length) {
    throw new Error(`Invalid PAK FString UTF-16 length: ${charCount}`);
  }
  const raw = buf.subarray(state.offset, state.offset + byteCount);
  state.offset += byteCount;
  const end = byteCount >= 2 && raw[byteCount - 2] === 0 && raw[byteCount - 1] === 0 ? byteCount - 2 : byteCount;
  return raw.subarray(0, end).toString('utf16le');
}

function sha1Hex(buf: Buffer): string {
  return crypto.createHash('sha1').update(buf).digest('hex').toLowerCase();
}

/**
 * Inspects an Unreal Engine PAK v11 container: validates FPakInfo footer (221B),
 * unencrypted Primary Index + SHA-1, Path Hash Index + SHA-1, and Full Directory Index + SHA-1.
 */
export function inspectPakV11Structure(pakPath: string): PakV11StructureReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!fs.existsSync(pakPath)) {
    return { valid: false, isPak: false, fileSizeBytes: 0, encryptedIndex: false, errors: ['File not found.'], warnings };
  }
  const stat = fs.statSync(pakPath);
  const footer = inspectPakFooter(pakPath);
  if (!footer.isPak) {
    return {
      valid: false,
      isPak: false,
      fileSizeBytes: stat.size,
      encryptedIndex: false,
      errors: [footer.reason || 'Not a valid PAK archive.'],
      warnings,
    };
  }
  if (footer.hasEncryptionFlag) {
    warnings.push('PAK index is AES-encrypted; structural index inspection skipped without decryption.');
    return {
      valid: true,
      isPak: true,
      pakVersion: footer.version,
      fileSizeBytes: stat.size,
      footerSize: footer.footerSize,
      encryptedIndex: true,
      encryptionKeyGuid: footer.encryptionKeyGuid,
      compressionMethods: footer.compressionMethods,
      primaryIndexOffset: footer.indexOffset,
      primaryIndexSize: footer.indexSize,
      primaryIndexHash: footer.indexHash,
      errors,
      warnings,
    };
  }
  if (footer.indexOffset === undefined || footer.indexSize === undefined || footer.indexOffset + footer.indexSize > stat.size) {
    errors.push('PAK Primary Index bounds exceed file size.');
    return {
      valid: false,
      isPak: true,
      pakVersion: footer.version,
      fileSizeBytes: stat.size,
      footerSize: footer.footerSize,
      encryptedIndex: false,
      errors,
      warnings,
    };
  }

  const fd = fs.openSync(pakPath, 'r');
  try {
    const primaryBuf = Buffer.alloc(footer.indexSize);
    fs.readSync(fd, primaryBuf, 0, footer.indexSize, footer.indexOffset);
    const actualPrimarySha1 = sha1Hex(primaryBuf);
    const primaryIndexHashValid = footer.indexHash ? actualPrimarySha1 === footer.indexHash : undefined;
    if (primaryIndexHashValid === false) {
      errors.push(`Primary Index SHA-1 mismatch (expected ${footer.indexHash}, actual ${actualPrimarySha1}).`);
    }

    const st = { offset: 0 };
    const mountPoint = readPakFString(primaryBuf, st);
    if (st.offset + 16 > primaryBuf.length) {
      errors.push('Primary Index truncated before NumEntries / PathHashSeed.');
      return {
        valid: false,
        isPak: true,
        pakVersion: footer.version,
        fileSizeBytes: stat.size,
        footerSize: footer.footerSize,
        encryptedIndex: false,
        primaryIndexOffset: footer.indexOffset,
        primaryIndexSize: footer.indexSize,
        primaryIndexHash: footer.indexHash,
        primaryIndexHashValid,
        mountPoint,
        errors,
        warnings,
      };
    }

    const entryCount = primaryBuf.readInt32LE(st.offset);
    st.offset += 4;
    st.offset += 8; // PathHashSeed uint64

    const hasPathHash = primaryBuf.readUInt32LE(st.offset) !== 0;
    st.offset += 4;
    let pathHashIndexOffset: number | undefined;
    let pathHashIndexSize: number | undefined;
    let pathHashIndexHash: string | undefined;
    let pathHashIndexHashValid: boolean | undefined;
    if (hasPathHash && st.offset + 36 <= primaryBuf.length) {
      pathHashIndexOffset = Number(primaryBuf.readBigInt64LE(st.offset));
      pathHashIndexSize = Number(primaryBuf.readBigInt64LE(st.offset + 8));
      pathHashIndexHash = Buffer.from(primaryBuf.subarray(st.offset + 16, st.offset + 36)).toString('hex').toLowerCase();
      st.offset += 36;
      if (pathHashIndexOffset >= 0 && pathHashIndexSize >= 0 && pathHashIndexOffset + pathHashIndexSize <= stat.size) {
        const phBuf = Buffer.alloc(pathHashIndexSize);
        fs.readSync(fd, phBuf, 0, pathHashIndexSize, pathHashIndexOffset);
        pathHashIndexHashValid = sha1Hex(phBuf) === pathHashIndexHash;
        if (!pathHashIndexHashValid) {
          errors.push(`Path Hash Index SHA-1 mismatch (expected ${pathHashIndexHash}).`);
        }
      } else {
        pathHashIndexHashValid = false;
        errors.push('Path Hash Index bounds exceed PAK file size.');
      }
    }

    let fullDirectoryIndexPresent = false;
    let fullDirectoryIndexOffset: number | undefined;
    let fullDirectoryIndexSize: number | undefined;
    let fullDirectoryIndexHash: string | undefined;
    let fullDirectoryIndexHashValid: boolean | undefined;
    let fullDirectoryFiles: string[] | undefined;

    if (st.offset + 4 <= primaryBuf.length) {
      fullDirectoryIndexPresent = primaryBuf.readUInt32LE(st.offset) !== 0;
      st.offset += 4;
      if (fullDirectoryIndexPresent && st.offset + 36 <= primaryBuf.length) {
        fullDirectoryIndexOffset = Number(primaryBuf.readBigInt64LE(st.offset));
        fullDirectoryIndexSize = Number(primaryBuf.readBigInt64LE(st.offset + 8));
        fullDirectoryIndexHash = Buffer.from(primaryBuf.subarray(st.offset + 16, st.offset + 36)).toString('hex').toLowerCase();
        st.offset += 36;
        if (
          fullDirectoryIndexOffset >= 0 &&
          fullDirectoryIndexSize >= 0 &&
          fullDirectoryIndexOffset + fullDirectoryIndexSize <= stat.size
        ) {
          const fdiBuf = Buffer.alloc(fullDirectoryIndexSize);
          fs.readSync(fd, fdiBuf, 0, fullDirectoryIndexSize, fullDirectoryIndexOffset);
          fullDirectoryIndexHashValid = sha1Hex(fdiBuf) === fullDirectoryIndexHash;
          if (!fullDirectoryIndexHashValid) {
            errors.push(`Full Directory Index SHA-1 mismatch (expected ${fullDirectoryIndexHash}).`);
          }
          const fdiSt = { offset: 0 };
          const dirCount = fdiBuf.readInt32LE(fdiSt.offset);
          fdiSt.offset += 4;
          const files: string[] = [];
          const cleanMount = mountPoint.replace(/\\/g, '/').replace(/^(\.\.\/)+/, '').replace(/^\/+|\/+$/g, '');
          for (let d = 0; d < dirCount && fdiSt.offset < fdiBuf.length; d += 1) {
            const dirName = readPakFString(fdiBuf, fdiSt);
            const fileCount = fdiBuf.readInt32LE(fdiSt.offset);
            fdiSt.offset += 4;
            const cleanDir = dirName.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
            for (let f = 0; f < fileCount && fdiSt.offset < fdiBuf.length; f += 1) {
              const fileName = readPakFString(fdiBuf, fdiSt);
              fdiSt.offset += 4; // EncodedEntryOffset
              const joined = [cleanMount, cleanDir, fileName].filter(Boolean).join('/');
              files.push(joined);
            }
          }
          fullDirectoryFiles = files;
          if (entryCount > 0 && files.length !== entryCount) {
            warnings.push(`Primary Index NumEntries (${entryCount}) differs from Full Directory Index file count (${files.length}).`);
          }
        } else {
          fullDirectoryIndexHashValid = false;
          errors.push('Full Directory Index bounds exceed PAK file size.');
        }
      }
    }

    return {
      valid: errors.length === 0,
      isPak: true,
      pakVersion: footer.version,
      fileSizeBytes: stat.size,
      footerSize: footer.footerSize,
      encryptedIndex: false,
      compressionMethods: footer.compressionMethods,
      primaryIndexOffset: footer.indexOffset,
      primaryIndexSize: footer.indexSize,
      primaryIndexHash: footer.indexHash,
      primaryIndexHashValid,
      mountPoint,
      entryCount,
      pathHashIndexPresent: hasPathHash,
      pathHashIndexOffset,
      pathHashIndexSize,
      pathHashIndexHash,
      pathHashIndexHashValid,
      fullDirectoryIndexPresent,
      fullDirectoryIndexOffset,
      fullDirectoryIndexSize,
      fullDirectoryIndexHash,
      fullDirectoryIndexHashValid,
      fullDirectoryFiles,
      errors,
      warnings,
    };
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return {
      valid: false,
      isPak: true,
      pakVersion: footer.version,
      fileSizeBytes: stat.size,
      footerSize: footer.footerSize,
      encryptedIndex: false,
      primaryIndexOffset: footer.indexOffset,
      primaryIndexSize: footer.indexSize,
      primaryIndexHash: footer.indexHash,
      errors,
      warnings,
    };
  } finally {
    fs.closeSync(fd);
  }
}
