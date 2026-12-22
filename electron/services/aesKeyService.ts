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
 * and basic encryption flag marker without attempting decryption or cracking.
 */
export function inspectPakFooter(pakPath: string): {
  isPak: boolean;
  hasEncryptionFlag: boolean;
  version?: number;
  reason?: string;
} {
  if (!fs.existsSync(pakPath)) {
    return { isPak: false, hasEncryptionFlag: false, reason: 'Archive file not found.' };
  }
  const stat = fs.statSync(pakPath);
  if (stat.size < 256) {
    return { isPak: false, hasEncryptionFlag: false, reason: 'File too small to be a valid Pak archive.' };
  }
  const fd = fs.openSync(pakPath, 'r');
  try {
    const readSize = Math.min(256, stat.size);
    const buffer = Buffer.alloc(readSize);
    fs.readSync(fd, buffer, 0, readSize, stat.size - readSize);
    const magic = Buffer.from([0xe1, 0x12, 0x6f, 0x5a]); // Little-endian 0x5A6F12E1
    const magicIdx = buffer.lastIndexOf(magic);
    if (magicIdx === -1) {
      return { isPak: false, hasEncryptionFlag: false, reason: 'Unreal Pak magic signature not found.' };
    }
    const encryptedFlag = magicIdx > 0 ? buffer[magicIdx - 1] === 1 : false;
    const version = magicIdx + 8 <= buffer.length ? buffer.readUInt32LE(magicIdx + 4) : undefined;
    return {
      isPak: true,
      hasEncryptionFlag: encryptedFlag,
      version: version !== undefined && version > 0 && version < 30 ? version : undefined,
    };
  } finally {
    fs.closeSync(fd);
  }
}
