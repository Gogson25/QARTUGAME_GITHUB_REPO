/**
 * Real binary TrueType / OpenType (SFNT) font inspector.
 * Reads actual `name` and `cmap` tables (Format 4 BMP & Format 12 Full Unicode)
 * directly from .ttf/.otf bytes without external native dependencies.
 */

export interface GeorgianRangeCoverage {
  id: 'basic' | 'extended' | 'supplement';
  labelKa: string;
  labelEn: string;
  range: string;
  totalCodePoints: number;
  supportedCodePoints: number;
  coveragePct: number;
  missingChars: string[];
}

export interface FontInspectionResult {
  valid: boolean;
  error?: string;
  format: 'TTF' | 'OTF' | 'TTC' | 'Unknown';
  familyName: string;
  subfamilyName: string;
  fullName: string;
  version: string;
  license: string;
  totalGlyphCount: number;
  ranges: GeorgianRangeCoverage[];
  mkhedruliComplete: boolean;
  mtavruliComplete: boolean;
  nuskhuriComplete?: boolean;
  punctuationComplete?: boolean;
  digitsComplete?: boolean;
  missingPunctuation?: string[];
  missingDigits?: string[];
  fileSizeBytes?: number;
  overallGeorgianPct: number;
  projectMissingChars: string[];
}

const GEORGIAN_BASIC_MKHEDRULI = Array.from({ length: 33 }, (_, i) => 0x10d0 + i); // ა–ჰ
const GEORGIAN_BASIC_ASOMTAVRULI = Array.from({ length: 38 }, (_, i) => 0x10a0 + i);
const GEORGIAN_EXTENDED_MTAVRULI = Array.from({ length: 48 }, (_, i) => 0x1c90 + i);
const GEORGIAN_SUPPLEMENT_NUSKHURI = Array.from({ length: 38 }, (_, i) => 0x2d00 + i);
const GEORGIAN_PUNCTUATION = [0x201e, 0x201c, 0x2013, 0x2014, 0x2026]; // „ “ – — …
const ASCII_DIGITS = Array.from({ length: 10 }, (_, i) => 0x0030 + i); // 0–9

function getU16(view: DataView, offset: number): number {
  return view.getUint16(offset, false);
}

function getU32(view: DataView, offset: number): number {
  return view.getUint32(offset, false);
}

function readTag(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

function parseNameTable(view: DataView, bytes: Uint8Array, offset: number, length: number): Map<number, string> {
  const result = new Map<number, string>();
  if (offset + 6 > bytes.byteLength || length < 6) return result;

  const count = getU16(view, offset + 2);
  const stringStorageOffset = offset + getU16(view, offset + 4);
  const decUtf16Be = new TextDecoder('utf-16be', { fatal: false });
  const decLatin = new TextDecoder('latin1', { fatal: false });

  for (let i = 0; i < count; i += 1) {
    const rec = offset + 6 + i * 12;
    if (rec + 12 > bytes.byteLength) break;
    const platformId = getU16(view, rec);
    const encodingId = getU16(view, rec + 2);
    const nameId = getU16(view, rec + 6);
    const strLen = getU16(view, rec + 8);
    const strOff = stringStorageOffset + getU16(view, rec + 10);
    if (strOff + strLen > bytes.byteLength) continue;

    // Prefer Windows Unicode (platform 3) over Mac Roman (platform 1)
    if (platformId === 3 && (encodingId === 1 || encodingId === 10)) {
      const value = decUtf16Be.decode(bytes.subarray(strOff, strOff + strLen)).trim();
      if (value && (!result.has(nameId) || nameId === 1 || nameId === 4 || nameId === 13)) {
        result.set(nameId, value);
      }
    } else if (platformId === 1 && encodingId === 0 && !result.has(nameId)) {
      const value = decLatin.decode(bytes.subarray(strOff, strOff + strLen)).trim();
      if (value) result.set(nameId, value);
    }
  }
  return result;
}

function parseCmapTable(view: DataView, offset: number, byteLength: number): Set<number> {
  const codePoints = new Set<number>();
  if (offset + 4 > byteLength) return codePoints;

  const numTables = getU16(view, offset + 2);
  let bestSubtable = -1;
  let bestFormat = -1;

  for (let i = 0; i < numTables; i += 1) {
    const rec = offset + 4 + i * 8;
    if (rec + 8 > byteLength) break;
    const platformId = getU16(view, rec);
    const encodingId = getU16(view, rec + 2);
    const subOff = offset + getU32(view, rec + 4);
    if (subOff + 2 > byteLength) continue;
    const format = getU16(view, subOff);

    const isUnicode =
      (platformId === 3 && (encodingId === 10 || encodingId === 1)) || platformId === 0;
    if (isUnicode) {
      if (format === 12 && bestFormat !== 12) {
        bestSubtable = subOff;
        bestFormat = 12;
      } else if (format === 4 && bestFormat === -1) {
        bestSubtable = subOff;
        bestFormat = 4;
      }
    }
  }

  if (bestSubtable === -1) return codePoints;

  if (bestFormat === 12 && bestSubtable + 16 <= byteLength) {
    const numGroups = getU32(view, bestSubtable + 12);
    for (let g = 0; g < numGroups; g += 1) {
      const rec = bestSubtable + 16 + g * 12;
      if (rec + 12 > byteLength) break;
      const startChar = getU32(view, rec);
      const endChar = getU32(view, rec + 4);
      const startGlyph = getU32(view, rec + 8);
      if (endChar < startChar) continue;
      // Glyph 0 is .notdef; if startGlyph is 0, the first char in the group is unmapped
      const effectiveStart = startGlyph === 0 ? startChar + 1 : startChar;
      if (effectiveStart > endChar) continue;
      // Collect ranges intersecting Georgian, Latin-1/ASCII digits, and common punctuation
      if (endChar >= 0x10a0 && effectiveStart <= 0x2d2f) {
        for (let cp = Math.max(effectiveStart, 0x10a0); cp <= Math.min(endChar, 0x2d2f); cp += 1) {
          codePoints.add(cp);
        }
      }
      if (effectiveStart <= 0x00ff) {
        for (let cp = effectiveStart; cp <= Math.min(endChar, 0x00ff); cp += 1) {
          codePoints.add(cp);
        }
      }
      if (endChar >= 0x2010 && effectiveStart <= 0x2030) {
        for (let cp = Math.max(effectiveStart, 0x2010); cp <= Math.min(endChar, 0x2030); cp += 1) {
          codePoints.add(cp);
        }
      }
    }
  } else if (bestFormat === 4 && bestSubtable + 14 <= byteLength) {
    const segCountX2 = getU16(view, bestSubtable + 6);
    const segCount = segCountX2 / 2;
    const endCodesStart = bestSubtable + 14;
    const startCodesStart = endCodesStart + segCountX2 + 2;
    const idDeltaStart = startCodesStart + segCountX2;
    const idRangeOffsetStart = idDeltaStart + segCountX2;

    if (idRangeOffsetStart + segCountX2 <= byteLength) {
      for (let s = 0; s < segCount; s += 1) {
        const endCode = getU16(view, endCodesStart + s * 2);
        const startCode = getU16(view, startCodesStart + s * 2);
        const idDelta = view.getInt16(idDeltaStart + s * 2, false);
        const idRangeOff = getU16(view, idRangeOffsetStart + s * 2);
        if (startCode === 0xffff) break;

        for (let cp = startCode; cp <= endCode; cp += 1) {
          if (cp > 0x2d2f && cp !== 0xffff) break;
          let glyphId = 0;
          if (idRangeOff === 0) {
            glyphId = (cp + idDelta) & 0xffff;
          } else {
            const addr = idRangeOffsetStart + s * 2 + idRangeOff + (cp - startCode) * 2;
            if (addr + 2 <= byteLength) {
              const raw = getU16(view, addr);
              glyphId = raw !== 0 ? (raw + idDelta) & 0xffff : 0;
            }
          }
          if (glyphId !== 0) {
            codePoints.add(cp);
          }
        }
      }
    }
  }

  return codePoints;
}

function evaluateRange(
  id: GeorgianRangeCoverage['id'],
  labelKa: string,
  labelEn: string,
  range: string,
  cps: number[],
  supported: Set<number>,
): GeorgianRangeCoverage {
  const missingChars: string[] = [];
  for (const cp of cps) {
    if (!supported.has(cp)) {
      missingChars.push(String.fromCodePoint(cp));
    }
  }
  const supportedCodePoints = cps.length - missingChars.length;
  return {
    id,
    labelKa,
    labelEn,
    range,
    totalCodePoints: cps.length,
    supportedCodePoints,
    coveragePct: cps.length > 0 ? Math.round((supportedCodePoints / cps.length) * 100) : 0,
    missingChars,
  };
}

export function inspectFontBinary(buffer: ArrayBuffer | Uint8Array, extraProjectTexts: string[] = []): FontInspectionResult {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (bytes.byteLength < 12) {
    return {
      valid: false,
      error: 'File is too small to be a valid SFNT (.ttf/.otf) font.',
      format: 'Unknown',
      familyName: '',
      subfamilyName: '',
      fullName: '',
      version: '',
      license: '',
      totalGlyphCount: 0,
      ranges: [],
      mkhedruliComplete: false,
      mtavruliComplete: false,
      overallGeorgianPct: 0,
      fileSizeBytes: bytes.byteLength,
      projectMissingChars: [],
    };
  }

  const sfntTag = getU32(view, 0);
  let format: FontInspectionResult['format'] = 'Unknown';
  if (sfntTag === 0x00010000 || sfntTag === 0x74727565) format = 'TTF';
  else if (sfntTag === 0x4f54544f) format = 'OTF';
  else if (readTag(bytes, 0) === 'ttcf') format = 'TTC';
  else {
    return {
      valid: false,
      error: `Unrecognized font signature (0x${sfntTag.toString(16)}). Only TTF/OTF binaries can be inspected directly.`,
      format: 'Unknown',
      familyName: '',
      subfamilyName: '',
      fullName: '',
      version: '',
      license: '',
      totalGlyphCount: 0,
      ranges: [],
      mkhedruliComplete: false,
      mtavruliComplete: false,
      overallGeorgianPct: 0,
      fileSizeBytes: bytes.byteLength,
      projectMissingChars: [],
    };
  }

  if (format === 'TTC') {
    return {
      valid: false,
      error: 'TrueType Collection (.ttc) files require unpacking individual faces first.',
      format: 'TTC',
      familyName: 'Collection',
      subfamilyName: '',
      fullName: '',
      version: '',
      license: '',
      totalGlyphCount: 0,
      ranges: [],
      mkhedruliComplete: false,
      mtavruliComplete: false,
      overallGeorgianPct: 0,
      fileSizeBytes: bytes.byteLength,
      projectMissingChars: [],
    };
  }

  const numTables = getU16(view, 4);
  const tables = new Map<string, { offset: number; length: number }>();
  for (let i = 0; i < numTables; i += 1) {
    const rec = 12 + i * 16;
    if (rec + 16 > bytes.byteLength) break;
    const tag = readTag(bytes, rec);
    const offset = getU32(view, rec + 8);
    const length = getU32(view, rec + 12);
    tables.set(tag, { offset, length });
  }

  const nameTbl = tables.get('name');
  const names = nameTbl ? parseNameTable(view, bytes, nameTbl.offset, nameTbl.length) : new Map<number, string>();

  const maxpTbl = tables.get('maxp');
  const totalGlyphCount = maxpTbl && maxpTbl.offset + 6 <= bytes.byteLength ? getU16(view, maxpTbl.offset + 4) : 0;

  const cmapTbl = tables.get('cmap');
  const supported = cmapTbl ? parseCmapTable(view, cmapTbl.offset, bytes.byteLength) : new Set<number>();

  const basicRange = evaluateRange(
    'basic',
    'ქართული (მხედრული + ასომთავრული)',
    'Georgian (Mkhedruli + Asomtavruli)',
    'U+10A0–U+10FF',
    [...GEORGIAN_BASIC_ASOMTAVRULI, ...GEORGIAN_BASIC_MKHEDRULI],
    supported,
  );
  const extendedRange = evaluateRange(
    'extended',
    'ქართული მთავრული',
    'Georgian Extended (Mtavruli)',
    'U+1C90–U+1CBF',
    GEORGIAN_EXTENDED_MTAVRULI,
    supported,
  );
  const supplementRange = evaluateRange(
    'supplement',
    'ქართული ნუსხური',
    'Georgian Supplement (Nuskhuri)',
    'U+2D00–U+2D2F',
    GEORGIAN_SUPPLEMENT_NUSKHURI,
    supported,
  );

  const mkhedruliComplete = GEORGIAN_BASIC_MKHEDRULI.every((cp) => supported.has(cp));
  const mtavruliComplete = GEORGIAN_EXTENDED_MTAVRULI.every((cp) => supported.has(cp));
  const nuskhuriComplete = GEORGIAN_SUPPLEMENT_NUSKHURI.every((cp) => supported.has(cp));
  const missingPunctuation = GEORGIAN_PUNCTUATION
    .filter((cp) => !supported.has(cp))
    .map((cp) => String.fromCodePoint(cp));
  const missingDigits = ASCII_DIGITS
    .filter((cp) => !supported.has(cp))
    .map((cp) => String.fromCodePoint(cp));
  const punctuationComplete = missingPunctuation.length === 0;
  const digitsComplete = missingDigits.length === 0;

  const projectMissingSet = new Set<string>();
  for (const text of extraProjectTexts) {
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp !== undefined && cp >= 0x10a0 && cp <= 0x2d2f && !supported.has(cp)) {
        projectMissingSet.add(ch);
      }
    }
  }

  const totalCp = basicRange.totalCodePoints + extendedRange.totalCodePoints + supplementRange.totalCodePoints;
  const supportedCp =
    basicRange.supportedCodePoints + extendedRange.supportedCodePoints + supplementRange.supportedCodePoints;

  return {
    valid: true,
    format,
    familyName: names.get(1) ?? 'Unknown Family',
    subfamilyName: names.get(2) ?? 'Regular',
    fullName: names.get(4) ?? names.get(1) ?? 'Unknown Font',
    version: names.get(5) ?? '',
    license: names.get(13) ?? 'Not embedded in font metadata',
    totalGlyphCount,
    ranges: [basicRange, extendedRange, supplementRange],
    mkhedruliComplete,
    mtavruliComplete,
    nuskhuriComplete,
    punctuationComplete,
    digitsComplete,
    missingPunctuation,
    missingDigits,
    fileSizeBytes: bytes.byteLength,
    overallGeorgianPct: totalCp > 0 ? Math.round((supportedCp / totalCp) * 100) : 0,
    projectMissingChars: Array.from(projectMissingSet),
  };
}
