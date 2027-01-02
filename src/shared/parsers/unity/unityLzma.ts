/**
 * Pure-TypeScript bounded LZMA1 codec for Unity AssetBundles (UnityFS).
 *
 * Implements the standard raw LZMA1 stream format used inside UnityFS blocks:
 *   - 5-byte properties header: [propsByte, dictSizeLE (4 bytes)]
 *   - Raw range-coded LZMA1 stream (NO 8-byte uncompressed size header;
 *     uncompressed size is supplied by the UnityFS blocksInfo metadata).
 *
 * Security & Reliability:
 *   - Zero native or external dependencies (cross-platform Node/Windows/Linux).
 *   - Strict bounds checks on properties, dictionary size, output size, and
 *     stream length to prevent OOM, infinite loops, or decompression bombs.
 *   - Distinct error class (`UnityLzmaError`) for honest diagnostics.
 */

import { MAX_UNITY_DECOMPRESSED_BYTES } from './unityCompression.js';

const MAX_LZMA_DICT_BYTES = 64 * 1024 * 1024; // 64 MiB hard cap

const NUM_STATES = 12;
const NUM_POS_STATES_BITS_MAX = 4;
const NUM_POS_STATES_MAX = 1 << NUM_POS_STATES_BITS_MAX; // 16
const NUM_LEN_TO_POS_STATES = 4;
const NUM_POS_SLOT_BITS = 6;
const NUM_ALIGN_BITS = 4;
const ALIGN_TABLE_SIZE = 1 << NUM_ALIGN_BITS; // 16
const START_POS_MODEL_INDEX = 4;
const END_POS_MODEL_INDEX = 14;
const NUM_FULL_DISTANCES = 1 << (END_POS_MODEL_INDEX >>> 1); // 128

const NUM_LOW_LEN_BITS = 3;
const NUM_MID_LEN_BITS = 3;
const NUM_HIGH_LEN_BITS = 8;
const NUM_LOW_LEN_SYMBOLS = 1 << NUM_LOW_LEN_BITS; // 8
const NUM_MID_LEN_SYMBOLS = 1 << NUM_MID_LEN_BITS; // 8
const NUM_HIGH_LEN_SYMBOLS = 1 << NUM_HIGH_LEN_BITS; // 256
const MATCH_MIN_LEN = 2;
const MATCH_MAX_LEN = MATCH_MIN_LEN + NUM_LOW_LEN_SYMBOLS + NUM_MID_LEN_SYMBOLS + NUM_HIGH_LEN_SYMBOLS - 1; // 273

const NUM_BIT_MODEL_TOTAL_BITS = 11;
const BIT_MODEL_TOTAL = 1 << NUM_BIT_MODEL_TOTAL_BITS; // 2048
const INIT_PROB = BIT_MODEL_TOTAL >>> 1; // 1024
const NUM_MOVE_BITS = 5;
const TOP_VALUE = 0x01000000; // 1 << 24

const LITERAL_CODER_SIZE = 0x300; // 768

export class UnityLzmaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnityLzmaError';
  }
}

export interface UnityLzmaProperties {
  lc: number;
  lp: number;
  pb: number;
  dictSize: number;
}

/**
 * Parses and validates the 5-byte LZMA1 properties header used by UnityFS.
 */
export function parseUnityLzmaProperties(bytes: Uint8Array): UnityLzmaProperties {
  if (bytes.length < 5) {
    throw new UnityLzmaError(`Truncated LZMA properties header (${bytes.length} bytes; need 5).`);
  }
  const d = bytes[0];
  if (d >= 9 * 5 * 5) {
    throw new UnityLzmaError(`Invalid LZMA properties byte: 0x${d.toString(16)}.`);
  }
  const lc = d % 9;
  const rem = Math.floor(d / 9);
  const lp = rem % 5;
  const pb = Math.floor(rem / 5);
  if (lc + lp > 8) {
    throw new UnityLzmaError(`Unsupported LZMA parameters: lc=${lc}, lp=${lp} (lc+lp > 8).`);
  }
  let dictSize =
    (bytes[1] | (bytes[2] << 8) | (bytes[3] << 16) | (bytes[4] << 24)) >>> 0;
  if (dictSize < 4096) dictSize = 4096;
  if (dictSize > MAX_LZMA_DICT_BYTES) {
    throw new UnityLzmaError(
      `LZMA dictionary size ${dictSize} exceeds safety cap ${MAX_LZMA_DICT_BYTES}.`,
    );
  }
  return { lc, lp, pb, dictSize };
}

function encodeProperties(lc: number, lp: number, pb: number, dictSize: number): Uint8Array {
  const out = new Uint8Array(5);
  out[0] = (pb * 5 + lp) * 9 + lc;
  out[1] = dictSize & 0xff;
  out[2] = (dictSize >>> 8) & 0xff;
  out[3] = (dictSize >>> 16) & 0xff;
  out[4] = (dictSize >>> 24) & 0xff;
  return out;
}

function stateUpdateChar(s: number): number {
  if (s < 4) return 0;
  if (s < 10) return s - 3;
  return s - 6;
}

function stateUpdateMatch(s: number): number {
  return s < 7 ? 7 : 10;
}

function stateUpdateRep(s: number): number {
  return s < 7 ? 8 : 11;
}

function stateUpdateShortRep(s: number): number {
  return s < 7 ? 9 : 11;
}

function getLenToPosState(len: number): number {
  const adjusted = len - MATCH_MIN_LEN;
  return adjusted < NUM_LEN_TO_POS_STATES ? adjusted : NUM_LEN_TO_POS_STATES - 1;
}

function createProbTable(size: number): Uint16Array {
  const t = new Uint16Array(size);
  t.fill(INIT_PROB);
  return t;
}

// ============================================================================
// RANGE DECODER
// ============================================================================

class RangeDecoder {
  private readonly input: Uint8Array;
  private pos: number;
  private range = 0xffffffff;
  private code = 0;

  constructor(input: Uint8Array, offset: number) {
    this.input = input;
    this.pos = offset;
    if (offset + 5 > input.length) {
      throw new UnityLzmaError('Truncated LZMA range coder header (need at least 5 stream bytes).');
    }
    const initByte = this.readByte();
    if (initByte !== 0) {
      throw new UnityLzmaError(`Invalid LZMA range coder leading byte: 0x${initByte.toString(16)} (expected 0x00).`);
    }
    for (let i = 0; i < 4; i += 1) {
      this.code = ((this.code << 8) | this.readByte()) >>> 0;
    }
  }

  private readByte(): number {
    if (this.pos >= this.input.length) {
      throw new UnityLzmaError('Unexpected EOF inside LZMA compressed stream.');
    }
    return this.input[this.pos++];
  }

  private normalize(): void {
    if (this.range < TOP_VALUE) {
      this.range = (this.range << 8) >>> 0;
      this.code = ((this.code << 8) | this.readByte()) >>> 0;
    }
  }

  get finishedCleanly(): boolean {
    return this.code === 0;
  }

  get bytesRead(): number {
    return this.pos;
  }

  decodeBit(probs: Uint16Array, index: number): number {
    const prob = probs[index];
    const bound = ((this.range >>> NUM_BIT_MODEL_TOTAL_BITS) * prob) >>> 0;
    if (this.code < bound) {
      this.range = bound;
      probs[index] = prob + ((BIT_MODEL_TOTAL - prob) >>> NUM_MOVE_BITS);
      this.normalize();
      return 0;
    } else {
      this.range = (this.range - bound) >>> 0;
      this.code = (this.code - bound) >>> 0;
      probs[index] = prob - (prob >>> NUM_MOVE_BITS);
      this.normalize();
      return 1;
    }
  }

  decodeDirectBits(numBits: number): number {
    let res = 0;
    for (let i = numBits; i > 0; i -= 1) {
      this.range >>>= 1;
      this.code = (this.code - this.range) >>> 0;
      const t = (0 - (this.code >>> 31)) >>> 0;
      this.code = (this.code + (this.range & t)) >>> 0;
      if (this.code === this.range) {
        // Rare boundary case guarded naturally by the unsigned comparison above
      }
      this.normalize();
      res = ((res << 1) + (1 - (t & 1))) >>> 0;
    }
    return res >>> 0;
  }

  decodeBitTree(probs: Uint16Array, baseOffset: number, numBits: number): number {
    let m = 1;
    for (let i = 0; i < numBits; i += 1) {
      m = (m << 1) + this.decodeBit(probs, baseOffset + m);
    }
    return m - (1 << numBits);
  }

  decodeBitTreeReverse(probs: Uint16Array, baseOffset: number, numBits: number): number {
    let m = 1;
    let symbol = 0;
    for (let i = 0; i < numBits; i += 1) {
      const bit = this.decodeBit(probs, baseOffset + m);
      m = (m << 1) + bit;
      symbol |= bit << i;
    }
    return symbol;
  }
}

interface LenDecoderState {
  choice: Uint16Array;
  low: Uint16Array;
  mid: Uint16Array;
  high: Uint16Array;
}

function createLenDecoder(): LenDecoderState {
  return {
    choice: createProbTable(2),
    low: createProbTable(NUM_POS_STATES_MAX * NUM_LOW_LEN_SYMBOLS),
    mid: createProbTable(NUM_POS_STATES_MAX * NUM_MID_LEN_SYMBOLS),
    high: createProbTable(NUM_HIGH_LEN_SYMBOLS),
  };
}

function decodeLen(rc: RangeDecoder, ld: LenDecoderState, posState: number): number {
  if (rc.decodeBit(ld.choice, 0) === 0) {
    return rc.decodeBitTree(ld.low, posState * NUM_LOW_LEN_SYMBOLS, NUM_LOW_LEN_BITS);
  }
  if (rc.decodeBit(ld.choice, 1) === 0) {
    return NUM_LOW_LEN_SYMBOLS + rc.decodeBitTree(ld.mid, posState * NUM_MID_LEN_SYMBOLS, NUM_MID_LEN_BITS);
  }
  return (
    NUM_LOW_LEN_SYMBOLS +
    NUM_MID_LEN_SYMBOLS +
    rc.decodeBitTree(ld.high, 0, NUM_HIGH_LEN_BITS)
  );
}

/**
 * Decodes a UnityFS LZMA1 block (5-byte properties + raw LZMA1 stream).
 * Strictly enforces `uncompressedSize` and `maxAllowedBytes` bounds.
 */
export function decompressUnityLzma(
  input: Uint8Array,
  uncompressedSize: number,
  maxAllowedBytes = MAX_UNITY_DECOMPRESSED_BYTES,
): Uint8Array {
  if (!Number.isInteger(uncompressedSize) || uncompressedSize < 0) {
    throw new UnityLzmaError(`Invalid LZMA uncompressed size: ${uncompressedSize}.`);
  }
  if (uncompressedSize > maxAllowedBytes) {
    throw new UnityLzmaError(
      `LZMA decompression blocked: declared size ${uncompressedSize} exceeds safety cap ${maxAllowedBytes}.`,
    );
  }
  if (uncompressedSize === 0) {
    return new Uint8Array(0);
  }

  const props = parseUnityLzmaProperties(input);
  const rc = new RangeDecoder(input, 5);

  const posStateMask = (1 << props.pb) - 1;
  const litPosMask = (1 << props.lp) - 1;
  const numLitStates = 1 << (props.lc + props.lp);

  const isMatch = createProbTable(NUM_STATES * NUM_POS_STATES_MAX);
  const isRep = createProbTable(NUM_STATES);
  const isRepG0 = createProbTable(NUM_STATES);
  const isRepG1 = createProbTable(NUM_STATES);
  const isRepG2 = createProbTable(NUM_STATES);
  const isRep0Long = createProbTable(NUM_STATES * NUM_POS_STATES_MAX);
  const posSlot = createProbTable(NUM_LEN_TO_POS_STATES * (1 << NUM_POS_SLOT_BITS));
  const posDecoders = createProbTable(NUM_FULL_DISTANCES - END_POS_MODEL_INDEX + 1);
  const posAlign = createProbTable(ALIGN_TABLE_SIZE);
  const literalProbs = createProbTable(numLitStates * LITERAL_CODER_SIZE);
  const lenDec = createLenDecoder();
  const repLenDec = createLenDecoder();

  const out = new Uint8Array(uncompressedSize);
  let outPos = 0;
  let state = 0;
  let rep0 = 0;
  let rep1 = 0;
  let rep2 = 0;
  let rep3 = 0;

  while (outPos < uncompressedSize) {
    const posState = outPos & posStateMask;
    const isMatchIdx = (state << NUM_POS_STATES_BITS_MAX) + posState;

    if (rc.decodeBit(isMatch, isMatchIdx) === 0) {
      // Literal
      const prevByte = outPos > 0 ? out[outPos - 1] : 0;
      const litState =
        ((outPos & litPosMask) << props.lc) + (prevByte >>> (8 - props.lc));
      const base = litState * LITERAL_CODER_SIZE;
      let symbol = 1;

      if (state >= 7) {
        if (rep0 >= outPos) {
          throw new UnityLzmaError(`Invalid LZMA matchByte distance ${rep0} at position ${outPos}.`);
        }
        let matchByte = out[outPos - rep0 - 1];
        do {
          const matchBit = (matchByte >>> 7) & 1;
          matchByte = (matchByte << 1) & 0xff;
          const bit = rc.decodeBit(literalProbs, base + ((1 + matchBit) << 8) + symbol);
          symbol = (symbol << 1) | bit;
          if (matchBit !== bit) {
            break;
          }
        } while (symbol < 0x100);
      }

      while (symbol < 0x100) {
        symbol = (symbol << 1) | rc.decodeBit(literalProbs, base + symbol);
      }

      out[outPos++] = symbol & 0xff;
      state = stateUpdateChar(state);
    } else {
      // Match or Rep
      let len: number;
      if (rc.decodeBit(isRep, state) !== 0) {
        if (outPos === 0) {
          throw new UnityLzmaError('Corrupted LZMA stream: repeat match at position 0.');
        }
        if (rc.decodeBit(isRepG0, state) === 0) {
          if (rc.decodeBit(isRep0Long, isMatchIdx) === 0) {
            // ShortRep (1 byte)
            if (rep0 >= outPos) {
              throw new UnityLzmaError(`Invalid LZMA short-rep distance ${rep0} at position ${outPos}.`);
            }
            out[outPos] = out[outPos - rep0 - 1];
            outPos += 1;
            state = stateUpdateShortRep(state);
            continue;
          }
        } else {
          let dist: number;
          if (rc.decodeBit(isRepG1, state) === 0) {
            dist = rep1;
          } else {
            if (rc.decodeBit(isRepG2, state) === 0) {
              dist = rep2;
            } else {
              dist = rep3;
              rep3 = rep2;
            }
            rep2 = rep1;
          }
          rep1 = rep0;
          rep0 = dist;
        }
        len = decodeLen(rc, repLenDec, posState) + MATCH_MIN_LEN;
        state = stateUpdateRep(state);
      } else {
        // New match
        rep3 = rep2;
        rep2 = rep1;
        rep1 = rep0;
        len = decodeLen(rc, lenDec, posState) + MATCH_MIN_LEN;
        state = stateUpdateMatch(state);

        const posSlotVal = rc.decodeBitTree(
          posSlot,
          getLenToPosState(len) * (1 << NUM_POS_SLOT_BITS),
          NUM_POS_SLOT_BITS,
        );

        if (posSlotVal >= START_POS_MODEL_INDEX) {
          const numDirectBits = (posSlotVal >>> 1) - 1;
          rep0 = (2 | (posSlotVal & 1)) << numDirectBits;
          if (posSlotVal < END_POS_MODEL_INDEX) {
            const base = rep0 - posSlotVal;
            rep0 += rc.decodeBitTreeReverse(posDecoders, base, numDirectBits);
          } else {
            const highBits = rc.decodeDirectBits(numDirectBits - NUM_ALIGN_BITS);
            const lowBits = rc.decodeBitTreeReverse(posAlign, 0, NUM_ALIGN_BITS);
            rep0 = (rep0 + (highBits << NUM_ALIGN_BITS) + lowBits) >>> 0;
            if (rep0 === 0xffffffff) {
              // Explicit End-Of-Stream marker
              break;
            }
          }
        } else {
          rep0 = posSlotVal;
        }
      }

      if (rep0 >= outPos) {
        throw new UnityLzmaError(`Invalid LZMA match distance ${rep0} at position ${outPos}.`);
      }
      if (outPos + len > uncompressedSize) {
        throw new UnityLzmaError(
          `LZMA match copy overflows declared output buffer (${outPos} + ${len} > ${uncompressedSize}).`,
        );
      }
      for (let i = 0; i < len; i += 1) {
        out[outPos] = out[outPos - rep0 - 1];
        outPos += 1;
      }
    }
  }

  if (outPos !== uncompressedSize) {
    throw new UnityLzmaError(
      `LZMA decoded size mismatch: expected ${uncompressedSize} bytes, got ${outPos} bytes.`,
    );
  }

  return out;
}

// ============================================================================
// RANGE ENCODER (Standard UnityFS LZMA1 Encoder)
// ============================================================================

class RangeEncoder {
  private readonly out: number[] = [];
  private low = 0n;
  private range = 0xffffffff;
  private cacheSize = 1;
  private cache = 0;

  private shiftLow(): void {
    const lowHi = Number(this.low >> 32n);
    if (Number(this.low & 0xffffffffn) < 0xff000000 || lowHi !== 0) {
      let temp = this.cache;
      do {
        this.out.push((temp + lowHi) & 0xff);
        temp = 0xff;
        this.cacheSize -= 1;
      } while (this.cacheSize !== 0);
      this.cache = Number((this.low >> 24n) & 0xffn);
    }
    this.cacheSize += 1;
    this.low = (this.low & 0x00ffffffn) << 8n;
  }

  private normalize(): void {
    if (this.range < TOP_VALUE) {
      this.range = (this.range << 8) >>> 0;
      this.shiftLow();
    }
  }

  encodeBit(probs: Uint16Array, index: number, bit: number): void {
    const prob = probs[index];
    const bound = ((this.range >>> NUM_BIT_MODEL_TOTAL_BITS) * prob) >>> 0;
    if (bit === 0) {
      this.range = bound;
      probs[index] = prob + ((BIT_MODEL_TOTAL - prob) >>> NUM_MOVE_BITS);
    } else {
      this.low += BigInt(bound);
      this.range = (this.range - bound) >>> 0;
      probs[index] = prob - (prob >>> NUM_MOVE_BITS);
    }
    this.normalize();
  }

  encodeDirectBits(value: number, numBits: number): void {
    for (let i = numBits - 1; i >= 0; i -= 1) {
      this.range >>>= 1;
      if (((value >>> i) & 1) === 1) {
        this.low += BigInt(this.range);
      }
      this.normalize();
    }
  }

  encodeBitTree(probs: Uint16Array, baseOffset: number, numBits: number, symbol: number): void {
    let m = 1;
    for (let i = numBits - 1; i >= 0; i -= 1) {
      const bit = (symbol >>> i) & 1;
      this.encodeBit(probs, baseOffset + m, bit);
      m = (m << 1) | bit;
    }
  }

  encodeBitTreeReverse(probs: Uint16Array, baseOffset: number, numBits: number, symbol: number): void {
    let m = 1;
    for (let i = 0; i < numBits; i += 1) {
      const bit = (symbol >>> i) & 1;
      this.encodeBit(probs, baseOffset + m, bit);
      m = (m << 1) | bit;
    }
  }

  flush(): Uint8Array {
    for (let i = 0; i < 5; i += 1) {
      this.shiftLow();
    }
    return Uint8Array.from(this.out);
  }
}

function encodeLen(rc: RangeEncoder, ld: LenDecoderState, posState: number, lenVal: number): void {
  if (lenVal < NUM_LOW_LEN_SYMBOLS) {
    rc.encodeBit(ld.choice, 0, 0);
    rc.encodeBitTree(ld.low, posState * NUM_LOW_LEN_SYMBOLS, NUM_LOW_LEN_BITS, lenVal);
  } else {
    rc.encodeBit(ld.choice, 0, 1);
    if (lenVal < NUM_LOW_LEN_SYMBOLS + NUM_MID_LEN_SYMBOLS) {
      rc.encodeBit(ld.choice, 1, 0);
      rc.encodeBitTree(
        ld.mid,
        posState * NUM_MID_LEN_SYMBOLS,
        NUM_MID_LEN_BITS,
        lenVal - NUM_LOW_LEN_SYMBOLS,
      );
    } else {
      rc.encodeBit(ld.choice, 1, 1);
      rc.encodeBitTree(
        ld.high,
        0,
        NUM_HIGH_LEN_BITS,
        lenVal - NUM_LOW_LEN_SYMBOLS - NUM_MID_LEN_SYMBOLS,
      );
    }
  }
}

function getPosSlot(pos: number): number {
  if (pos < 4) return pos;
  const highestBit = 31 - Math.clz32(pos);
  return (highestBit << 1) + ((pos >>> (highestBit - 1)) & 1);
}

/**
 * Encodes raw bytes as a standard UnityFS LZMA1 stream (5-byte props + raw range-coded stream).
 * Uses a fast 4-byte hash table + repeat-distance checks for genuine LZMA compression
 * compatible with Unity, 7-Zip, AssetsTools.NET, and `decompressUnityLzma`.
 */
export function compressUnityLzma(input: Uint8Array): Uint8Array {
  const lc = 3;
  const lp = 0;
  const pb = 2;
  const dictSize = 1 << 20; // 1 MiB dictionary (compact & fast)
  const propsBytes = encodeProperties(lc, lp, pb, dictSize);

  const rc = new RangeEncoder();
  const posStateMask = (1 << pb) - 1;
  const litPosMask = (1 << lp) - 1;

  const isMatch = createProbTable(NUM_STATES * NUM_POS_STATES_MAX);
  const isRep = createProbTable(NUM_STATES);
  const isRepG0 = createProbTable(NUM_STATES);
  const isRepG1 = createProbTable(NUM_STATES);
  const isRepG2 = createProbTable(NUM_STATES);
  const isRep0Long = createProbTable(NUM_STATES * NUM_POS_STATES_MAX);
  const posSlot = createProbTable(NUM_LEN_TO_POS_STATES * (1 << NUM_POS_SLOT_BITS));
  const posDecoders = createProbTable(NUM_FULL_DISTANCES - END_POS_MODEL_INDEX + 1);
  const posAlign = createProbTable(ALIGN_TABLE_SIZE);
  const literalProbs = createProbTable((1 << (lc + lp)) * LITERAL_CODER_SIZE);
  const lenEnc = createLenDecoder();
  const repLenEnc = createLenDecoder();

  const HASH_BITS = 15;
  const HASH_SIZE = 1 << HASH_BITS;
  const HASH_MASK = HASH_SIZE - 1;
  const hashTable = new Int32Array(HASH_SIZE).fill(-1);

  const hash4 = (p: number): number => {
    const v =
      (input[p] | (input[p + 1] << 8) | (input[p + 2] << 16) | (input[p + 3] << 24)) >>> 0;
    return ((Math.imul(v, 2654435761) >>> (32 - HASH_BITS)) & HASH_MASK) >>> 0;
  };

  let pos = 0;
  let state = 0;
  let rep0 = 0;
  let rep1 = 0;
  let rep2 = 0;
  let rep3 = 0;
  const len = input.length;

  const emitLiteral = (p: number): void => {
    const posState = p & posStateMask;
    const isMatchIdx = (state << NUM_POS_STATES_BITS_MAX) + posState;
    rc.encodeBit(isMatch, isMatchIdx, 0);

    const prevByte = p > 0 ? input[p - 1] : 0;
    const litState = ((p & litPosMask) << lc) + (prevByte >>> (8 - lc));
    const base = litState * LITERAL_CODER_SIZE;
    const curByte = input[p];

    if (state >= 7 && p > rep0) {
      let matchByte = input[p - rep0 - 1];
      let context = 1;
      let matching = true;
      for (let i = 7; i >= 0; i -= 1) {
        const bit = (curByte >>> i) & 1;
        if (matching) {
          const matchBit = (matchByte >>> i) & 1;
          rc.encodeBit(literalProbs, base + ((1 + matchBit) << 8) + context, bit);
          if (bit !== matchBit) matching = false;
        } else {
          rc.encodeBit(literalProbs, base + context, bit);
        }
        context = (context << 1) | bit;
      }
    } else {
      let context = 1;
      for (let i = 7; i >= 0; i -= 1) {
        const bit = (curByte >>> i) & 1;
        rc.encodeBit(literalProbs, base + context, bit);
        context = (context << 1) | bit;
      }
    }
    state = stateUpdateChar(state);
  };

  while (pos < len) {
    const maxLen = Math.min(MATCH_MAX_LEN, len - pos);
    let bestLen = 0;
    let bestRepIdx = -1;
    let bestDist = 0;

    // Check repeat distances first (compact encoding!)
    if (pos > 0 && maxLen >= 2) {
      const reps = [rep0, rep1, rep2, rep3];
      for (let r = 0; r < 4; r += 1) {
        const d = reps[r];
        if (d >= pos) continue;
        let mLen = 0;
        const src = pos - d - 1;
        while (mLen < maxLen && input[src + mLen] === input[pos + mLen]) {
          mLen += 1;
        }
        if (mLen >= 2 && mLen > bestLen) {
          bestLen = mLen;
          bestRepIdx = r;
          bestDist = d;
        }
      }
    }

    // Check 4-byte hash match if not already a long rep match
    if (pos + 4 <= len && bestLen < 32) {
      const h = hash4(pos);
      const ref = hashTable[h];
      hashTable[h] = pos;
      if (ref >= 0 && pos - ref - 1 < dictSize && pos - ref - 1 >= 0) {
        let mLen = 0;
        while (mLen < maxLen && input[ref + mLen] === input[pos + mLen]) {
          mLen += 1;
        }
        if (mLen >= 4 && mLen > bestLen + 1) {
          bestLen = mLen;
          bestRepIdx = -1;
          bestDist = pos - ref - 1;
        }
      }
    }

    const posState = pos & posStateMask;
    const isMatchIdx = (state << NUM_POS_STATES_BITS_MAX) + posState;

    if (bestLen >= 2) {
      rc.encodeBit(isMatch, isMatchIdx, 1);
      if (bestRepIdx >= 0) {
        rc.encodeBit(isRep, state, 1);
        if (bestRepIdx === 0) {
          rc.encodeBit(isRepG0, state, 0);
          rc.encodeBit(isRep0Long, isMatchIdx, 1);
        } else {
          rc.encodeBit(isRepG0, state, 1);
          if (bestRepIdx === 1) {
            rc.encodeBit(isRepG1, state, 0);
            const t = rep1;
            rep1 = rep0;
            rep0 = t;
          } else {
            rc.encodeBit(isRepG1, state, 1);
            if (bestRepIdx === 2) {
              rc.encodeBit(isRepG2, state, 0);
              const t = rep2;
              rep2 = rep1;
              rep1 = rep0;
              rep0 = t;
            } else {
              rc.encodeBit(isRepG2, state, 1);
              const t = rep3;
              rep3 = rep2;
              rep2 = rep1;
              rep1 = rep0;
              rep0 = t;
            }
          }
        }
        encodeLen(rc, repLenEnc, posState, bestLen - MATCH_MIN_LEN);
        state = stateUpdateRep(state);
      } else {
        rc.encodeBit(isRep, state, 0);
        rep3 = rep2;
        rep2 = rep1;
        rep1 = rep0;
        rep0 = bestDist;

        encodeLen(rc, lenEnc, posState, bestLen - MATCH_MIN_LEN);
        state = stateUpdateMatch(state);

        const slot = getPosSlot(bestDist);
        rc.encodeBitTree(
          posSlot,
          getLenToPosState(bestLen) * (1 << NUM_POS_SLOT_BITS),
          NUM_POS_SLOT_BITS,
          slot,
        );
        if (slot >= START_POS_MODEL_INDEX) {
          const footerBits = (slot >>> 1) - 1;
          const baseVal = (2 | (slot & 1)) << footerBits;
          const posReduced = bestDist - baseVal;
          if (slot < END_POS_MODEL_INDEX) {
            rc.encodeBitTreeReverse(posDecoders, baseVal - slot, footerBits, posReduced);
          } else {
            rc.encodeDirectBits(posReduced >>> NUM_ALIGN_BITS, footerBits - NUM_ALIGN_BITS);
            rc.encodeBitTreeReverse(posAlign, 0, NUM_ALIGN_BITS, posReduced & (ALIGN_TABLE_SIZE - 1));
          }
        }
      }

      // Insert intermediate positions into hash table for better follow-up compression
      const endPos = pos + bestLen;
      const hashLimit = Math.min(endPos, len - 3);
      for (let i = pos + 1; i < hashLimit && i < pos + 16; i += 1) {
        hashTable[hash4(i)] = i;
      }
      pos = endPos;
    } else if (pos > 0 && rep0 < pos && input[pos] === input[pos - rep0 - 1]) {
      // ShortRep (1-byte repeat at rep0)
      rc.encodeBit(isMatch, isMatchIdx, 1);
      rc.encodeBit(isRep, state, 1);
      rc.encodeBit(isRepG0, state, 0);
      rc.encodeBit(isRep0Long, isMatchIdx, 0);
      state = stateUpdateShortRep(state);
      pos += 1;
    } else {
      emitLiteral(pos);
      pos += 1;
    }
  }

  const streamBytes = rc.flush();
  const result = new Uint8Array(5 + streamBytes.length);
  result.set(propsBytes, 0);
  result.set(streamBytes, 5);
  return result;
}
