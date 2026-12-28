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
    if (magicIdx + 24 <= buffer.length) {
      const off = buffer.readBigInt64LE(magicIdx + 8);
      const sz = buffer.readBigInt64LE(magicIdx + 16);
      if (off >= 0n && off <= BigInt(stat.size)) indexOffset = Number(off);
      if (sz >= 0n && sz <= BigInt(stat.size)) indexSize = Number(sz);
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
      encryptionKeyGuid,
      compressionMethods: compressionMethods.length > 0 ? compressionMethods : undefined,
      footerSize,
    };
  } finally {
    fs.closeSync(fd);
  }
}
