/**
 * Pure-TypeScript bounded LZ4 block compression/decompression for Unity AssetBundles (UnityFS).
 * Designed with strict decompression size caps and bounds checks to guard against
 * malformed archives or decompression bombs. Zero native or external dependencies.
 */

export const MAX_UNITY_DECOMPRESSED_BYTES = 256 * 1024 * 1024; // 256 MiB hard safety cap

export class UnityCompressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnityCompressionError';
  }
}

/**
 * Decodes a raw LZ4 block (as used inside UnityFS blocksInfo and storage blocks).
 * Strictly enforces `uncompressedSize` bounds and throws on truncated or malicious input.
 */
export function decompressLz4Block(
  input: Uint8Array,
  uncompressedSize: number,
  maxAllowedBytes = MAX_UNITY_DECOMPRESSED_BYTES,
): Uint8Array {
  if (!Number.isInteger(uncompressedSize) || uncompressedSize < 0) {
    throw new UnityCompressionError(`Invalid LZ4 uncompressed size: ${uncompressedSize}`);
  }
  if (uncompressedSize > maxAllowedBytes) {
    throw new UnityCompressionError(
      `LZ4 decompression blocked: declared size ${uncompressedSize} exceeds safety cap ${maxAllowedBytes}.`,
    );
  }
  if (uncompressedSize === 0) {
    return new Uint8Array(0);
  }

  const out = new Uint8Array(uncompressedSize);
  let ip = 0;
  let op = 0;
  const iLen = input.length;

  while (ip < iLen) {
    const token = input[ip++];
    let literalLength = token >>> 4;

    if (literalLength === 15) {
      let s: number;
      do {
        if (ip >= iLen) {
          throw new UnityCompressionError('Truncated LZ4 literal length extension.');
        }
        s = input[ip++];
        literalLength += s;
        if (op + literalLength > uncompressedSize) {
          throw new UnityCompressionError('LZ4 literal length overflows declared output buffer.');
        }
      } while (s === 255);
    }

    if (ip + literalLength > iLen) {
      throw new UnityCompressionError('Truncated LZ4 literal data.');
    }
    if (op + literalLength > uncompressedSize) {
      throw new UnityCompressionError('LZ4 literal copy overflows declared output buffer.');
    }

    out.set(input.subarray(ip, ip + literalLength), op);
    ip += literalLength;
    op += literalLength;

    if (ip >= iLen) {
      break;
    }

    if (ip + 2 > iLen) {
      throw new UnityCompressionError('Truncated LZ4 match offset.');
    }
    const offset = input[ip] | (input[ip + 1] << 8);
    ip += 2;
    if (offset === 0 || offset > op) {
      throw new UnityCompressionError(`Invalid LZ4 match offset ${offset} at output position ${op}.`);
    }

    let matchLength = (token & 0x0f) + 4;
    if ((token & 0x0f) === 15) {
      let s: number;
      do {
        if (ip >= iLen) {
          throw new UnityCompressionError('Truncated LZ4 match length extension.');
        }
        s = input[ip++];
        matchLength += s;
        if (op + matchLength > uncompressedSize) {
          throw new UnityCompressionError('LZ4 match length overflows declared output buffer.');
        }
      } while (s === 255);
    }

    if (op + matchLength > uncompressedSize) {
      throw new UnityCompressionError('LZ4 match copy overflows declared output buffer.');
    }

    // Byte-by-byte copy handles overlapping matches (offset < matchLength) cleanly.
    let matchPos = op - offset;
    for (let i = 0; i < matchLength; i += 1) {
      out[op++] = out[matchPos++];
    }
  }

  if (op !== uncompressedSize) {
    throw new UnityCompressionError(
      `LZ4 decoded size mismatch: expected ${uncompressedSize} bytes, got ${op} bytes.`,
    );
  }

  return out;
}

/**
 * Encodes raw bytes as a valid standard LZ4 block (hash-table accelerated).
 * Guaranteed round-trip compatible with `decompressLz4Block` and standard UnityFS readers.
 */
export function compressLz4Block(input: Uint8Array): Uint8Array {
  const len = input.length;
  if (len === 0) return new Uint8Array(0);

  // Small inputs are emitted as literals for simplicity and zero overhead.
  if (len < 13) {
    return emitLiteralsOnly(input);
  }

  const HASH_BITS = 14;
  const HASH_SIZE = 1 << HASH_BITS;
  const HASH_MASK = HASH_SIZE - 1;
  const hashTable = new Int32Array(HASH_SIZE).fill(-1);

  const hash4 = (pos: number): number => {
    const v =
      (input[pos] |
        (input[pos + 1] << 8) |
        (input[pos + 2] << 16) |
        (input[pos + 3] << 24)) >>>
      0;
    return ((Math.imul(v, 2654435761) >>> (32 - HASH_BITS)) & HASH_MASK) >>> 0;
  };

  const out: number[] = [];
  let anchor = 0;
  let ip = 0;
  const matchLimit = len - 5;
  const mfLimit = len - 12;

  while (ip <= mfLimit) {
    const h = hash4(ip);
    const ref = hashTable[h];
    hashTable[h] = ip;

    if (
      ref < 0 ||
      ip - ref > 65535 ||
      input[ref] !== input[ip] ||
      input[ref + 1] !== input[ip + 1] ||
      input[ref + 2] !== input[ip + 2] ||
      input[ref + 3] !== input[ip + 3]
    ) {
      ip += 1;
      continue;
    }

    // Found a 4-byte match — extend match length within matchLimit.
    let matchLen = 4;
    while (ip + matchLen < matchLimit && input[ref + matchLen] === input[ip + matchLen]) {
      matchLen += 1;
    }

    const literalLen = ip - anchor;
    const tokenLit = literalLen >= 15 ? 15 : literalLen;
    const tokenMat = matchLen - 4 >= 15 ? 15 : matchLen - 4;
    out.push((tokenLit << 4) | tokenMat);

    if (literalLen >= 15) {
      let rem = literalLen - 15;
      while (rem >= 255) {
        out.push(255);
        rem -= 255;
      }
      out.push(rem);
    }

    for (let i = anchor; i < ip; i += 1) {
      out.push(input[i]);
    }

    const offset = ip - ref;
    out.push(offset & 0xff, (offset >>> 8) & 0xff);

    if (matchLen - 4 >= 15) {
      let rem = matchLen - 4 - 15;
      while (rem >= 255) {
        out.push(255);
        rem -= 255;
      }
      out.push(rem);
    }

    ip += matchLen;
    anchor = ip;

    if (ip <= mfLimit) {
      hashTable[hash4(ip - 2)] = ip - 2;
    }
  }

  // Emit trailing literals.
  const trailingLen = len - anchor;
  const tokenLit = trailingLen >= 15 ? 15 : trailingLen;
  out.push(tokenLit << 4);
  if (trailingLen >= 15) {
    let rem = trailingLen - 15;
    while (rem >= 255) {
      out.push(255);
      rem -= 255;
    }
    out.push(rem);
  }
  for (let i = anchor; i < len; i += 1) {
    out.push(input[i]);
  }

  return Uint8Array.from(out);
}

function emitLiteralsOnly(input: Uint8Array): Uint8Array {
  const len = input.length;
  const out: number[] = [];
  const tokenLit = len >= 15 ? 15 : len;
  out.push(tokenLit << 4);
  if (len >= 15) {
    let rem = len - 15;
    while (rem >= 255) {
      out.push(255);
      rem -= 255;
    }
    out.push(rem);
  }
  for (let i = 0; i < len; i += 1) {
    out.push(input[i]);
  }
  return Uint8Array.from(out);
}
