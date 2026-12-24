/**
 * Pure TypeScript implementation of Google's CityHash64 (v1.1) and Unreal Engine's
 * FTextKey UTF-16LE 32-bit folding helper used in .locres version 3
 * (Optimized_CityHash64_UTF16).
 *
 * Verified bit-for-bit against real UE5 .locres files:
 *   ueCityHash64Utf16Uint32("AFA121544FA6E0C661913CAC2728AB97") === 0xB9142995
 */

const MASK64 = (1n << 64n) - 1n;
const K0 = 0xc3a5c85c97cb3127n;
const K1 = 0xb492b66fbe98f273n;
const K2 = 0x9ae16a3b2f90404fn;

function u64(x: bigint): bigint {
  return x & MASK64;
}

function rotr64(val: bigint, shift: number): bigint {
  if (shift === 0) return u64(val);
  const v = u64(val);
  return u64((v >> BigInt(shift)) | (v << BigInt(64 - shift)));
}

function shiftMix(val: bigint): bigint {
  const v = u64(val);
  return u64(v ^ (v >> 47n));
}

function bswap64(val: bigint): bigint {
  const x = u64(val);
  return u64(
    ((x & 0x00000000000000ffn) << 56n) |
      ((x & 0x000000000000ff00n) << 40n) |
      ((x & 0x0000000000ff0000n) << 24n) |
      ((x & 0x00000000ff000000n) << 8n) |
      ((x >> 8n) & 0x00000000ff000000n) |
      ((x >> 24n) & 0x0000000000ff0000n) |
      ((x >> 40n) & 0x000000000000ff00n) |
      ((x >> 56n) & 0x00000000000000ffn),
  );
}

function fetch64(bytes: Uint8Array, offset: number): bigint {
  let out = 0n;
  for (let i = 7; i >= 0; i -= 1) {
    out = (out << 8n) | BigInt(bytes[offset + i]);
  }
  return out;
}

function fetch32(bytes: Uint8Array, offset: number): bigint {
  return (
    BigInt(bytes[offset]) |
    (BigInt(bytes[offset + 1]) << 8n) |
    (BigInt(bytes[offset + 2]) << 16n) |
    (BigInt(bytes[offset + 3]) << 24n)
  );
}

function hashLen16(u: bigint, v: bigint, mul: bigint): bigint {
  let a = u64((u ^ v) * mul);
  a = u64(a ^ (a >> 47n));
  let b = u64((v ^ a) * mul);
  b = u64(b ^ (b >> 47n));
  b = u64(b * mul);
  return b;
}

function hashLen16Default(u: bigint, v: bigint): bigint {
  const kMul = 0x9ddfea08eb382d69n;
  let a = u64((u ^ v) * kMul);
  a = u64(a ^ (a >> 47n));
  let b = u64((v ^ a) * kMul);
  b = u64(b ^ (b >> 47n));
  b = u64(b * kMul);
  return b;
}

function hashLen0to16(bytes: Uint8Array): bigint {
  const len = bytes.length;
  if (len >= 8) {
    const mul = u64(K2 + BigInt(len * 2));
    const a = u64(fetch64(bytes, 0) + K2);
    const b = fetch64(bytes, len - 8);
    const c = u64(rotr64(b, 37) * mul + a);
    const d = u64((rotr64(a, 25) + b) * mul);
    return hashLen16(c, d, mul);
  }
  if (len >= 4) {
    const mul = u64(K2 + BigInt(len * 2));
    const a = fetch32(bytes, 0);
    return hashLen16(u64(BigInt(len) + (a << 3n)), fetch32(bytes, len - 4), mul);
  }
  if (len > 0) {
    const a = bytes[0];
    const b = bytes[len >>> 1];
    const c = bytes[len - 1];
    const y = (a + (b << 8)) >>> 0;
    const z = (len + (c << 2)) >>> 0;
    return u64(shiftMix(u64(BigInt(y) * K2) ^ u64(BigInt(z) * K0)) * K2);
  }
  return K2;
}

function hashLen17to32(bytes: Uint8Array): bigint {
  const len = bytes.length;
  const mul = u64(K2 + BigInt(len * 2));
  const a = u64(fetch64(bytes, 0) * K1);
  const b = fetch64(bytes, 8);
  const c = u64(fetch64(bytes, len - 8) * mul);
  const d = u64(fetch64(bytes, len - 16) * K2);
  return hashLen16(
    u64(rotr64(u64(a + b), 43) + rotr64(c, 30) + d),
    u64(a + rotr64(u64(b + K2), 18) + c),
    mul,
  );
}

function hashLen33to64(bytes: Uint8Array): bigint {
  const len = bytes.length;
  const mul = u64(K2 + BigInt(len * 2));
  let a = u64(fetch64(bytes, 0) * K2);
  let b = fetch64(bytes, 8);
  const c = fetch64(bytes, len - 24);
  const d = fetch64(bytes, len - 32);
  const e = u64(fetch64(bytes, 16) * K2);
  const f = u64(fetch64(bytes, 24) * 9n);
  const g = fetch64(bytes, len - 8);
  const h = u64(fetch64(bytes, len - 16) * mul);
  const u = u64(rotr64(u64(a + g), 43) + u64((rotr64(b, 30) + c) * 9n));
  const v = u64(u64((a + g) ^ d) + f + 1n);
  const w = u64(bswap64(u64((u + v) * mul)) + h);
  const x = u64(rotr64(u64(e + f), 42) + c);
  const y = u64(u64(bswap64(u64((v + w) * mul)) + g) * mul);
  const z = u64(e + f + c);
  a = u64(bswap64(u64((x + z) * mul + y)) + b);
  b = u64(shiftMix(u64((z + a) * mul + d + h)) * mul);
  return u64(b + x);
}

function weakHashLen32WithSeeds(
  w: bigint,
  x: bigint,
  y: bigint,
  z: bigint,
  a: bigint,
  b: bigint,
): [bigint, bigint] {
  a = u64(a + w);
  b = rotr64(u64(b + a + z), 21);
  const c = a;
  a = u64(a + x);
  a = u64(a + y);
  b = u64(b + rotr64(a, 44));
  return [u64(a + z), u64(b + c)];
}

function weakHashLen32WithSeedsFromBuf(
  bytes: Uint8Array,
  offset: number,
  a: bigint,
  b: bigint,
): [bigint, bigint] {
  return weakHashLen32WithSeeds(
    fetch64(bytes, offset),
    fetch64(bytes, offset + 8),
    fetch64(bytes, offset + 16),
    fetch64(bytes, offset + 24),
    a,
    b,
  );
}

export function cityHash64(bytes: Uint8Array): bigint {
  const len = bytes.length;
  if (len <= 32) {
    if (len <= 16) return hashLen0to16(bytes);
    return hashLen17to32(bytes);
  }
  if (len <= 64) {
    return hashLen33to64(bytes);
  }

  let x = fetch64(bytes, len - 40);
  let y = u64(fetch64(bytes, len - 16) + fetch64(bytes, len - 56));
  let z = hashLen16Default(
    u64(fetch64(bytes, len - 48) + BigInt(len)),
    fetch64(bytes, len - 24),
  );
  let v = weakHashLen32WithSeedsFromBuf(bytes, len - 64, BigInt(len), z);
  let w = weakHashLen32WithSeedsFromBuf(bytes, len - 32, u64(y + K1), x);
  x = u64(x * K1 + fetch64(bytes, 0));

  let remaining = (len - 1) & ~63;
  let offset = 0;
  do {
    x = u64(rotr64(u64(x + y + v[0] + fetch64(bytes, offset + 8)), 37) * K1);
    y = u64(rotr64(u64(y + v[1] + fetch64(bytes, offset + 48)), 42) * K1);
    x = u64(x ^ w[1]);
    y = u64(y + v[0] + fetch64(bytes, offset + 40));
    z = u64(rotr64(u64(z + w[0]), 33) * K1);
    v = weakHashLen32WithSeedsFromBuf(bytes, offset, u64(v[1] * K1), u64(x + w[0]));
    w = weakHashLen32WithSeedsFromBuf(
      bytes,
      offset + 32,
      u64(z + w[1]),
      u64(y + fetch64(bytes, offset + 16)),
    );
    const tmp = z;
    z = x;
    x = tmp;
    offset += 64;
    remaining -= 64;
  } while (remaining !== 0);

  return hashLen16Default(
    u64(hashLen16Default(v[0], w[0]) + shiftMix(y) * K1 + z),
    u64(hashLen16Default(v[1], w[1]) + x),
  );
}

/**
 * Computes Unreal Engine's FTextKey hash (CityHash64 over UTF-16LE bytes, folded to uint32).
 * Empty string always yields 0.
 */
export function ueCityHash64Utf16Uint32(str: string): number {
  if (!str || str.length === 0) return 0;
  const bytes = new Uint8Array(str.length * 2);
  for (let i = 0; i < str.length; i += 1) {
    const unit = str.charCodeAt(i);
    bytes[i * 2] = unit & 0xff;
    bytes[i * 2 + 1] = (unit >>> 8) & 0xff;
  }
  const h = cityHash64(bytes);
  const lo = Number(h & 0xffffffffn) >>> 0;
  const hi = Number((h >> 32n) & 0xffffffffn) >>> 0;
  return (lo + Math.imul(hi, 23)) >>> 0;
}
