/**
 * Real binary TrueType / OpenType (SFNT) font inspector.
 * Reads `name`, `cmap` (Format 4 BMP & Format 12 Full Unicode), `head`,
 * `hhea`, `hmtx`, `OS/2`, `maxp`, and `fvar` directly from .ttf/.otf bytes.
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

export interface FontMetricsInfo {
  unitsPerEm: number;
  ascent: number;
  descent: number;
  lineGap: number;
  lineHeightNormalized: number; // (ascent - descent + lineGap) / unitsPerEm
  ascentNormalized: number;
  descentNormalized: number;
  avgAdvanceWidthNormalized: number;
  weightClass: number;
  widthClass: number;
  isBold: boolean;
  isItalic: boolean;
  fsType: number;
  embeddingAllowed: boolean;
  isVariableFont: boolean;
  variableAxes: string[];
}

export interface FontMetricComparison {
  compatible: boolean;
  lineHeightChangePct: number;
  ascentChangePct: number;
  avgWidthChangePct: number;
  weightDiff: number;
  warnings: Array<{
    code: 'height_increase' | 'height_decrease' | 'width_shift' | 'variable_font' | 'embedding_restricted' | 'weight_mismatch';
    severity: 'warning' | 'info';
    messageKa: string;
    messageEn: string;
  }>;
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
  asomtavruliComplete?: boolean;
  mkhedruliCount?: number;
  asomtavruliCount?: number;
  mtavruliCount?: number;
  nuskhuriCount?: number;
  missingMtavruliCodePoints?: string[];
  projectMissingMtavruli?: string[];
  latinComplete?: boolean;
  punctuationComplete?: boolean;
  digitsComplete?: boolean;
  missingPunctuation?: string[];
  missingDigits?: string[];
  missingLatin?: string[];
  fileSizeBytes?: number;
  overallGeorgianPct: number;
  projectUniqueCharsCount?: number;
  projectCoveragePct?: number;
  projectMissingChars: string[];
  metrics?: FontMetricsInfo;
}

const GEORGIAN_BASIC_MKHEDRULI = Array.from({ length: 33 }, (_, i) => 0x10d0 + i); // ა–ჰ (33)
const GEORGIAN_BASIC_ASOMTAVRULI = Array.from({ length: 38 }, (_, i) => 0x10a0 + i); // Ⴀ–Ⴥ (38)
// Standard Unicode 11+ Georgian Extended (Mtavruli): U+1C90..U+1CBA (43) + U+1CBD..U+1CBF (3) = 46 assigned code points
// U+1CBB and U+1CBC are reserved/unassigned in Unicode and must NOT be counted as missing.
const GEORGIAN_EXTENDED_MTAVRULI = [
  ...Array.from({ length: 43 }, (_, i) => 0x1c90 + i),
  0x1cbd,
  0x1cbe,
  0x1cbf,
];
const GEORGIAN_SUPPLEMENT_NUSKHURI = Array.from({ length: 38 }, (_, i) => 0x2d00 + i); // ⴀ–ⴥ (38)
const GEORGIAN_PUNCTUATION = [0x201e, 0x201c, 0x2013, 0x2014, 0x2026];
const ASCII_DIGITS = Array.from({ length: 10 }, (_, i) => 0x0030 + i); // 0–9
const LATIN_LETTERS = [
  ...Array.from({ length: 26 }, (_, i) => 0x0041 + i), // A–Z
  ...Array.from({ length: 26 }, (_, i) => 0x0061 + i), // a–z
];

function getU16(view: DataView, offset: number): number {
  return view.getUint16(offset, false);
}

function getI16(view: DataView, offset: number): number {
  return view.getInt16(offset, false);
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

    if (platformId === 3 && (encodingId === 1 || encodingId === 10)) {
      const value = decUtf16Be.decode(bytes.subarray(strOff, strOff + strLen)).trim();
      if (value && (!result.has(nameId) || nameId === 1 || nameId === 2 || nameId === 4 || nameId === 13 || nameId === 16 || nameId === 17)) {
        result.set(nameId, value);
      }
    } else if (platformId === 1 && encodingId === 0 && !result.has(nameId)) {
      const value = decLatin.decode(bytes.subarray(strOff, strOff + strLen)).trim();
      if (value) result.set(nameId, value);
    }
  }
  return result;
}

interface CmapFormat12Group {
  startChar: number;
  endChar: number;
  startGlyph: number;
}

interface CmapFormat4Segment {
  startCode: number;
  endCode: number;
  idDelta: number;
  idRangeOff: number;
  idRangeOffAddr: number;
}

class CmapLookup {
  private f12Groups: CmapFormat12Group[] = [];
  private f4Segments: CmapFormat4Segment[] = [];
  private view: DataView;
  private byteLength: number;
  public readonly hasSubtable: boolean;

  constructor(view: DataView, offset: number, byteLength: number) {
    this.view = view;
    this.byteLength = byteLength;
    this.hasSubtable = false;

    if (offset + 4 > byteLength) return;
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

      const isUnicode = (platformId === 3 && (encodingId === 10 || encodingId === 1)) || platformId === 0;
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

    if (bestSubtable === -1) return;
    this.hasSubtable = true;

    if (bestFormat === 12 && bestSubtable + 16 <= byteLength) {
      const numGroups = getU32(view, bestSubtable + 12);
      for (let g = 0; g < numGroups; g += 1) {
        const rec = bestSubtable + 16 + g * 12;
        if (rec + 12 > byteLength) break;
        const startChar = getU32(view, rec);
        const endChar = getU32(view, rec + 4);
        const startGlyph = getU32(view, rec + 8);
        if (endChar >= startChar) {
          this.f12Groups.push({ startChar, endChar, startGlyph });
        }
      }
    } else if (bestFormat === 4 && bestSubtable + 14 <= byteLength) {
      const segCountX2 = getU16(view, bestSubtable + 6);
      const segCount = Math.floor(segCountX2 / 2);
      const endCodesStart = bestSubtable + 14;
      const startCodesStart = endCodesStart + segCountX2 + 2;
      const idDeltaStart = startCodesStart + segCountX2;
      const idRangeOffsetStart = idDeltaStart + segCountX2;

      if (idRangeOffsetStart + segCountX2 <= byteLength) {
        for (let s = 0; s < segCount; s += 1) {
          const endCode = getU16(view, endCodesStart + s * 2);
          const startCode = getU16(view, startCodesStart + s * 2);
          const idDelta = getI16(view, idDeltaStart + s * 2);
          const idRangeOff = getU16(view, idRangeOffsetStart + s * 2);
          if (startCode === 0xffff) break;
          this.f4Segments.push({
            startCode,
            endCode,
            idDelta,
            idRangeOff,
            idRangeOffAddr: idRangeOffsetStart + s * 2,
          });
        }
      }
    }
  }

  getGlyphId(cp: number): number {
    if (!this.hasSubtable) return 0;

    if (this.f12Groups.length > 0) {
      let lo = 0;
      let hi = this.f12Groups.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const g = this.f12Groups[mid];
        if (cp < g.startChar) hi = mid - 1;
        else if (cp > g.endChar) lo = mid + 1;
        else return g.startGlyph + (cp - g.startChar);
      }
      return 0;
    }

    if (cp > 0xffff) return 0;
    let lo = 0;
    let hi = this.f4Segments.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const seg = this.f4Segments[mid];
      if (cp < seg.startCode) hi = mid - 1;
      else if (cp > seg.endCode) lo = mid + 1;
      else {
        if (seg.idRangeOff === 0) {
          return (cp + seg.idDelta) & 0xffff;
        }
        const addr = seg.idRangeOffAddr + seg.idRangeOff + (cp - seg.startCode) * 2;
        if (addr + 2 <= this.byteLength) {
          const raw = getU16(this.view, addr);
          return raw !== 0 ? (raw + seg.idDelta) & 0xffff : 0;
        }
        return 0;
      }
    }
    return 0;
  }

  has(cp: number): boolean {
    return this.getGlyphId(cp) !== 0;
  }
}

function evaluateRange(
  id: GeorgianRangeCoverage['id'],
  labelKa: string,
  labelEn: string,
  range: string,
  cps: number[],
  cmap: CmapLookup,
): GeorgianRangeCoverage {
  const missingChars: string[] = [];
  for (const cp of cps) {
    if (!cmap.has(cp)) {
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

function parseFontMetrics(
  view: DataView,
  bytes: Uint8Array,
  tables: Map<string, { offset: number; length: number }>,
  totalGlyphCount: number,
  subfamilyName: string,
): FontMetricsInfo {
  const head = tables.get('head');
  const hhea = tables.get('hhea');
  const hmtx = tables.get('hmtx');
  const os2 = tables.get('OS/2');
  const fvar = tables.get('fvar');

  const unitsPerEm = head && head.offset + 20 <= bytes.byteLength ? Math.max(16, getU16(view, head.offset + 18)) : 1000;

  let ascent = Math.round(unitsPerEm * 0.8);
  let descent = -Math.round(unitsPerEm * 0.2);
  let lineGap = 0;
  let numberOfHMetrics = 0;
  if (hhea && hhea.offset + 36 <= bytes.byteLength) {
    ascent = getI16(view, hhea.offset + 4);
    descent = getI16(view, hhea.offset + 6);
    lineGap = getI16(view, hhea.offset + 8);
    numberOfHMetrics = getU16(view, hhea.offset + 34);
  }

  let avgAdvanceWidth = Math.round(unitsPerEm * 0.55);
  if (hmtx && numberOfHMetrics > 0 && hmtx.offset + 4 <= bytes.byteLength) {
    const count = Math.min(numberOfHMetrics, totalGlyphCount || numberOfHMetrics, 256);
    let sum = 0;
    let counted = 0;
    for (let i = 0; i < count; i += 1) {
      const off = hmtx.offset + i * 4;
      if (off + 2 > bytes.byteLength) break;
      const adv = getU16(view, off);
      if (adv > 0) {
        sum += adv;
        counted += 1;
      }
    }
    if (counted > 0) {
      avgAdvanceWidth = Math.round(sum / counted);
    }
  }

  let weightClass = 400;
  let widthClass = 5;
  let fsType = 0;
  let fsSelection = 0;
  if (os2 && os2.offset + 64 <= bytes.byteLength) {
    weightClass = getU16(view, os2.offset + 4) || 400;
    widthClass = getU16(view, os2.offset + 6) || 5;
    fsType = getU16(view, os2.offset + 8);
    fsSelection = getU16(view, os2.offset + 62);
    if (os2.offset + 74 <= bytes.byteLength) {
      const typoAsc = getI16(view, os2.offset + 68);
      const typoDesc = getI16(view, os2.offset + 70);
      const typoGap = getI16(view, os2.offset + 72);
      // Prefer non-zero hhea, otherwise fallback to OS/2 typographic metrics
      if (ascent === 0 && typoAsc > 0) ascent = typoAsc;
      if (descent === 0 && typoDesc < 0) descent = typoDesc;
      if (lineGap === 0 && typoGap >= 0) lineGap = typoGap;
    }
  }

  const lowerSub = subfamilyName.toLowerCase();
  const isBold = Boolean(fsSelection & 0x20) || weightClass >= 600 || lowerSub.includes('bold');
  const isItalic = Boolean(fsSelection & 0x01) || Boolean(fsSelection & 0x200) || lowerSub.includes('italic') || lowerSub.includes('oblique');

  // Bit 1 of fsType (0x0002) indicates Restricted License embedding
  const restrictedOnly = (fsType & 0x000f) === 0x0002;

  const variableAxes: string[] = [];
  if (fvar && fvar.offset + 16 <= bytes.byteLength) {
    const axesArrayOffset = fvar.offset + getU16(view, fvar.offset + 4);
    const axisCount = getU16(view, fvar.offset + 8);
    const axisSize = getU16(view, fvar.offset + 10);
    for (let i = 0; i < Math.min(axisCount, 12); i += 1) {
      const pos = axesArrayOffset + i * axisSize;
      if (pos + 4 > bytes.byteLength) break;
      variableAxes.push(readTag(bytes, pos));
    }
  }

  const rawLineHeight = ascent - descent + lineGap;
  return {
    unitsPerEm,
    ascent,
    descent,
    lineGap,
    lineHeightNormalized: Number((rawLineHeight / unitsPerEm).toFixed(3)),
    ascentNormalized: Number((ascent / unitsPerEm).toFixed(3)),
    descentNormalized: Number((descent / unitsPerEm).toFixed(3)),
    avgAdvanceWidthNormalized: Number((avgAdvanceWidth / unitsPerEm).toFixed(3)),
    weightClass,
    widthClass,
    isBold,
    isItalic,
    fsType,
    embeddingAllowed: !restrictedOnly,
    isVariableFont: tables.has('fvar'),
    variableAxes,
  };
}

export function compareFontMetrics(
  original: FontInspectionResult | undefined,
  replacement: FontInspectionResult | undefined,
): FontMetricComparison {
  const warnings: FontMetricComparison['warnings'] = [];
  if (!replacement?.valid || !replacement.metrics) {
    return {
      compatible: true,
      lineHeightChangePct: 0,
      ascentChangePct: 0,
      avgWidthChangePct: 0,
      weightDiff: 0,
      warnings,
    };
  }

  const r = replacement.metrics;
  if (r.isVariableFont) {
    warnings.push({
      code: 'variable_font',
      severity: 'warning',
      messageKa: `ცვლადი ფონტი (${r.variableAxes.join(', ') || 'fvar'}): Unreal Engine-ის ზოგი ვერსია სტატიკურ TTF/OTF წონებს ამჯობინებს.`,
      messageEn: `Variable font (${r.variableAxes.join(', ') || 'fvar'}): static weight TTF/OTF files are safer in older Unreal builds.`,
    });
  }

  if (!r.embeddingAllowed) {
    warnings.push({
      code: 'embedding_restricted',
      severity: 'warning',
      messageKa: 'ფონტის OS/2 მეტადატა შეიცავს Restricted License ფლაგს — გადაამოწმეთ გავრცელების უფლებები.',
      messageEn: 'Font OS/2 fsType flags indicate restricted embedding — verify redistribution rights.',
    });
  }

  if (!original?.valid || !original.metrics) {
    return {
      compatible: true,
      lineHeightChangePct: 0,
      ascentChangePct: 0,
      avgWidthChangePct: 0,
      weightDiff: 0,
      warnings,
    };
  }

  const o = original.metrics;
  const lineHeightChangePct =
    o.lineHeightNormalized > 0
      ? Math.round(((r.lineHeightNormalized - o.lineHeightNormalized) / o.lineHeightNormalized) * 100)
      : 0;
  const ascentChangePct =
    o.ascentNormalized > 0
      ? Math.round(((r.ascentNormalized - o.ascentNormalized) / o.ascentNormalized) * 100)
      : 0;
  const avgWidthChangePct =
    o.avgAdvanceWidthNormalized > 0
      ? Math.round(((r.avgAdvanceWidthNormalized - o.avgAdvanceWidthNormalized) / o.avgAdvanceWidthNormalized) * 100)
      : 0;
  const weightDiff = r.weightClass - o.weightClass;

  if (lineHeightChangePct >= 15) {
    warnings.push({
      code: 'height_increase',
      severity: 'warning',
      messageKa: `სტრიქონის სიმაღლე იზრდება +${lineHeightChangePct}%-ით — შესაძლოა UI ღილაკებში ტექსტი ჩამოიჭრას.`,
      messageEn: `Line height increases by +${lineHeightChangePct}% — verify tight UI labels do not clip vertically.`,
    });
  } else if (lineHeightChangePct <= -15) {
    warnings.push({
      code: 'height_decrease',
      severity: 'info',
      messageKa: `სტრიქონის სიმაღლე მცირდება ${lineHeightChangePct}%-ით — სტრიქონებს შორის დაშორება უფრო მჭიდრო იქნება.`,
      messageEn: `Line height decreases by ${lineHeightChangePct}% — vertical spacing will appear tighter.`,
    });
  }

  if (Math.abs(avgWidthChangePct) >= 18) {
    warnings.push({
      code: 'width_shift',
      severity: 'warning',
      messageKa: `საშუალო გლიფის სიგანე იცვლება ${avgWidthChangePct > 0 ? `+${avgWidthChangePct}` : avgWidthChangePct}%-ით.`,
      messageEn: `Average glyph advance width shifts by ${avgWidthChangePct > 0 ? `+${avgWidthChangePct}` : avgWidthChangePct}% vs original font.`,
    });
  }

  if (Math.abs(weightDiff) >= 200) {
    warnings.push({
      code: 'weight_mismatch',
      severity: 'info',
      messageKa: `სისქის სხვაობა: ორიგინალი ${o.weightClass} -> შემცვლელი ${r.weightClass}.`,
      messageEn: `Font weight differs: original ${o.weightClass} vs replacement ${r.weightClass}.`,
    });
  }

  return {
    compatible: warnings.every((w) => w.severity !== 'warning' || w.code === 'height_increase' || w.code === 'width_shift'),
    lineHeightChangePct,
    ascentChangePct,
    avgWidthChangePct,
    weightDiff,
    warnings,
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
  const cmap = cmapTbl ? new CmapLookup(view, cmapTbl.offset, bytes.byteLength) : new CmapLookup(view, bytes.byteLength, bytes.byteLength);

  const basicRange = evaluateRange(
    'basic',
    'ქართული (მხედრული + ასომთავრული)',
    'Georgian (Mkhedruli + Asomtavruli)',
    'U+10A0–U+10FF',
    [...GEORGIAN_BASIC_ASOMTAVRULI, ...GEORGIAN_BASIC_MKHEDRULI],
    cmap,
  );
  const extendedRange = evaluateRange(
    'extended',
    'ქართული მთავრული',
    'Georgian Extended (Mtavruli)',
    'U+1C90–U+1CBF',
    GEORGIAN_EXTENDED_MTAVRULI,
    cmap,
  );
  const supplementRange = evaluateRange(
    'supplement',
    'ქართული ნუსხური',
    'Georgian Supplement (Nuskhuri)',
    'U+2D00–U+2D2F',
    GEORGIAN_SUPPLEMENT_NUSKHURI,
    cmap,
  );

  const mkhedruliCount = GEORGIAN_BASIC_MKHEDRULI.filter((cp) => cmap.has(cp)).length;
  const asomtavruliCount = GEORGIAN_BASIC_ASOMTAVRULI.filter((cp) => cmap.has(cp)).length;
  const missingMtavruliCps = GEORGIAN_EXTENDED_MTAVRULI.filter((cp) => !cmap.has(cp));
  const mtavruliCount = GEORGIAN_EXTENDED_MTAVRULI.length - missingMtavruliCps.length;
  const nuskhuriCount = GEORGIAN_SUPPLEMENT_NUSKHURI.filter((cp) => cmap.has(cp)).length;
  const missingMtavruliCodePoints = missingMtavruliCps.map((cp) => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`);

  const mkhedruliComplete = mkhedruliCount === GEORGIAN_BASIC_MKHEDRULI.length;
  const asomtavruliComplete = asomtavruliCount === GEORGIAN_BASIC_ASOMTAVRULI.length;
  const mtavruliComplete = missingMtavruliCps.length === 0;
  const nuskhuriComplete = nuskhuriCount === GEORGIAN_SUPPLEMENT_NUSKHURI.length;
  const missingLatin = LATIN_LETTERS
    .filter((cp) => !cmap.has(cp))
    .map((cp) => String.fromCodePoint(cp));
  const latinComplete = missingLatin.length === 0;
  const missingPunctuation = GEORGIAN_PUNCTUATION
    .filter((cp) => !cmap.has(cp))
    .map((cp) => String.fromCodePoint(cp));
  const missingDigits = ASCII_DIGITS
    .filter((cp) => !cmap.has(cp))
    .map((cp) => String.fromCodePoint(cp));
  const punctuationComplete = missingPunctuation.length === 0;
  const digitsComplete = missingDigits.length === 0;

  // Verify ALL non-whitespace unique characters used across project texts (Georgian, Latin, symbols, punctuation)
  const uniqueProjectChars = new Set<string>();
  const projectMissingSet = new Set<string>();
  const projectMissingMtavruliSet = new Set<string>();
  for (const text of extraProjectTexts) {
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp === undefined) continue;
      if (cp <= 0x20 || cp === 0x0a || cp === 0x0d || cp === 0x09) continue;
      uniqueProjectChars.add(ch);
      if (!cmap.has(cp)) {
        projectMissingSet.add(ch);
        if (cp >= 0x1c90 && cp <= 0x1cbf) {
          projectMissingMtavruliSet.add(`U+${cp.toString(16).toUpperCase().padStart(4, '0')}`);
        }
      }
    }
  }

  const totalCp = basicRange.totalCodePoints + extendedRange.totalCodePoints + supplementRange.totalCodePoints;
  const supportedCp =
    basicRange.supportedCodePoints + extendedRange.supportedCodePoints + supplementRange.supportedCodePoints;

  const familyName = names.get(16) ?? names.get(1) ?? 'Unknown Family';
  const subfamilyName = names.get(17) ?? names.get(2) ?? 'Regular';
  const metrics = parseFontMetrics(view, bytes, tables, totalGlyphCount, subfamilyName);

  const projectUniqueCharsCount = uniqueProjectChars.size;
  const projectCoveragePct =
    projectUniqueCharsCount > 0
      ? Math.round(((projectUniqueCharsCount - projectMissingSet.size) / projectUniqueCharsCount) * 100)
      : undefined;

  return {
    valid: true,
    format,
    familyName,
    subfamilyName,
    fullName: names.get(4) ?? `${familyName} ${subfamilyName}`.trim(),
    version: names.get(5) ?? '',
    license: names.get(13) ?? names.get(14) ?? 'Not embedded in font metadata',
    totalGlyphCount,
    ranges: [basicRange, extendedRange, supplementRange],
    mkhedruliComplete,
    mtavruliComplete,
    nuskhuriComplete,
    asomtavruliComplete,
    mkhedruliCount,
    asomtavruliCount,
    mtavruliCount,
    nuskhuriCount,
    missingMtavruliCodePoints,
    projectMissingMtavruli: Array.from(projectMissingMtavruliSet).sort(),
    latinComplete,
    punctuationComplete,
    digitsComplete,
    missingPunctuation,
    missingDigits,
    missingLatin,
    fileSizeBytes: bytes.byteLength,
    overallGeorgianPct: totalCp > 0 ? Math.round((supportedCp / totalCp) * 100) : 0,
    projectUniqueCharsCount,
    projectCoveragePct,
    projectMissingChars: Array.from(projectMissingSet),
    metrics,
  };
}
