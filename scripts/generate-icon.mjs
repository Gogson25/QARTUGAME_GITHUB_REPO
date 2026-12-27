import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const SIZES = [16, 20, 24, 32, 48, 64, 256];

const EMBLEM_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" fill="none">
  <defs>
    <linearGradient id="qg-bg" x1="24" y1="20" x2="232" y2="236" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#172033" />
      <stop offset="100%" stop-color="#0B0F17" />
    </linearGradient>
    <linearGradient id="qg-accent" x1="56" y1="52" x2="204" y2="204" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#38BDF8" />
      <stop offset="100%" stop-color="#8B5CF6" />
    </linearGradient>
  </defs>
  <rect x="12" y="12" width="232" height="232" rx="52" fill="url(#qg-bg)" stroke="#26334D" stroke-width="4" />
  <path
    d="M128 54C87.131 54 54 87.131 54 128C54 168.869 87.131 202 128 202C145.6 202 161.76 195.85 174.46 185.59L196 204L210 189L188.62 170.73C197.08 158.62 202 143.89 202 128C202 87.131 168.869 54 128 54Z"
    stroke="url(#qg-accent)"
    stroke-width="18"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  <path
    d="M99 102V130C99 146.016 111.984 159 128 159C144.016 159 157 146.016 157 130C157 113.984 144.016 101 128 101H116"
    stroke="#F1F5F9"
    stroke-width="14"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  <path
    d="M128 84V170"
    stroke="#38BDF8"
    stroke-width="10"
    stroke-linecap="round"
  />
  <circle cx="99" cy="96" r="7" fill="#38BDF8" />
</svg>
`;

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(size, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type None
    rgba.copy(raw, rowStart + 1, y * stride, y * stride + stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function gradColor(c0, c1, t) {
  const k = clamp01(t);
  return [lerp(c0[0], c1[0], k), lerp(c0[1], c1[1], k), lerp(c0[2], c1[2], k)];
}

function linearGradT(x, y, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  return ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy);
}

function roundedRectSdf(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - hw + r;
  const dy = Math.abs(y - cy) - hh + r;
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - r;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : clamp01(((px - x1) * dx + (py - y1) * dy) / lenSq);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distToArc(px, py, cx, cy, r, aStart, aEnd) {
  const twoPi = Math.PI * 2;
  const norm = (a) => ((a % twoPi) + twoPi) % twoPi;
  const span = norm(aEnd - aStart);
  const rel = norm(Math.atan2(py - cy, px - cx) - aStart);
  if (rel <= span) {
    return Math.abs(Math.hypot(px - cx, py - cy) - r);
  }
  const d1 = Math.hypot(px - (cx + r * Math.cos(aStart)), py - (cy + r * Math.sin(aStart)));
  const d2 = Math.hypot(px - (cx + r * Math.cos(aEnd)), py - (cy + r * Math.sin(aEnd)));
  return Math.min(d1, d2);
}

function compositeOver(dst, src, alpha) {
  const sa = clamp01(alpha);
  if (sa <= 0) return dst;
  const da = dst[3];
  const oa = sa + da * (1 - sa);
  if (oa <= 0) return [0, 0, 0, 0];
  return [
    (src[0] * sa + dst[0] * da * (1 - sa)) / oa,
    (src[1] * sa + dst[1] * da * (1 - sa)) / oa,
    (src[2] * sa + dst[2] * da * (1 - sa)) / oa,
    oa,
  ];
}

// Palette matching the official blue-violet Q + ქ emblem (public/favicon.svg)
const BG_START = hexToRgb('#172033');
const BG_END = hexToRgb('#0B0F17');
const BORDER_COLOR = hexToRgb('#26334D');
const ACCENT_START = hexToRgb('#38BDF8');
const ACCENT_END = hexToRgb('#8B5CF6');
const INNER_COLOR = hexToRgb('#F1F5F9');
const STEM_DOT_COLOR = hexToRgb('#38BDF8');

const Q_ARC_START = Math.atan2(185.59 - 128, 174.46 - 128);
const Q_ARC_END = Math.atan2(170.73 - 128, 188.62 - 128);

function renderIconRgba(size) {
  const buf = Buffer.alloc(size * size * 4);
  const aa = 0.85 * (256 / size);
  const ss = size <= 48 ? 4 : 2;
  const sampleCount = ss * ss;

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < ss; sy += 1) {
        for (let sx = 0; sx < ss; sx += 1) {
          const x = ((px + (sx + 0.5) / ss) / size) * 256;
          const y = ((py + (sy + 0.5) / ss) / size) * 256;
          let col = [0, 0, 0, 0];

          // Rounded dark background tile + slate border (rx=52, strokeWidth=4)
          const rectSdf = roundedRectSdf(x, y, 128, 128, 116, 116, 52);
          const fillAlpha = clamp01(0.5 - rectSdf / aa);
          if (fillAlpha > 0) {
            const bt = linearGradT(x, y, 24, 20, 232, 236);
            col = compositeOver(col, gradColor(BG_START, BG_END, bt), fillAlpha);
          }
          const borderAlpha = clamp01(0.5 - (Math.abs(rectSdf) - 2) / aa);
          if (borderAlpha > 0) {
            col = compositeOver(col, BORDER_COLOR, borderAlpha);
          }

          // Outer Q ring + stylized tail (strokeWidth=18)
          const qArc = distToArc(x, y, 128, 128, 74, Q_ARC_START, Q_ARC_END);
          const qSeg1 = distToSegment(x, y, 174.46, 185.59, 196, 204);
          const qSeg2 = distToSegment(x, y, 196, 204, 210, 189);
          const qSeg3 = distToSegment(x, y, 210, 189, 188.62, 170.73);
          const qSdf = Math.min(qArc, qSeg1, qSeg2, qSeg3) - 9;
          const qAlpha = clamp01(0.5 - qSdf / aa);
          if (qAlpha > 0) {
            const at = linearGradT(x, y, 56, 52, 204, 204);
            col = compositeOver(col, gradColor(ACCENT_START, ACCENT_END, at), qAlpha);
          }

          // Inner Georgian ქ curve (strokeWidth=14)
          const kSeg1 = distToSegment(x, y, 99, 102, 99, 130);
          const kArc = distToArc(x, y, 128, 130, 29, -Math.PI / 2, Math.PI);
          const kSeg2 = distToSegment(x, y, 128, 101, 116, 101);
          const kSdf = Math.min(kSeg1, kArc, kSeg2) - 7;
          const kAlpha = clamp01(0.5 - kSdf / aa);
          if (kAlpha > 0) {
            col = compositeOver(col, INNER_COLOR, kAlpha);
          }

          // Vertical accent stem (strokeWidth=10)
          const stemSdf = distToSegment(x, y, 128, 84, 128, 170) - 5;
          const stemAlpha = clamp01(0.5 - stemSdf / aa);
          if (stemAlpha > 0) {
            col = compositeOver(col, STEM_DOT_COLOR, stemAlpha);
          }

          // Accent dot (cx=99, cy=96, r=7)
          const dotSdf = Math.hypot(x - 99, y - 96) - 7;
          const dotAlpha = clamp01(0.5 - dotSdf / aa);
          if (dotAlpha > 0) {
            col = compositeOver(col, STEM_DOT_COLOR, dotAlpha);
          }

          accR += col[0] * col[3];
          accG += col[1] * col[3];
          accB += col[2] * col[3];
          accA += col[3];
        }
      }

      const fa = accA / sampleCount;
      const idx = (py * size + px) * 4;
      if (fa > 0) {
        buf[idx] = Math.round(Math.max(0, Math.min(255, accR / accA)));
        buf[idx + 1] = Math.round(Math.max(0, Math.min(255, accG / accA)));
        buf[idx + 2] = Math.round(Math.max(0, Math.min(255, accB / accA)));
        buf[idx + 3] = Math.round(Math.max(0, Math.min(255, fa * 255)));
      }
    }
  }
  return buf;
}

function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(images.length, 4);

  const dirEntries = [];
  let offset = 6 + images.length * 16;

  for (const img of images) {
    const entry = Buffer.alloc(16);
    entry[0] = img.size >= 256 ? 0 : img.size;
    entry[1] = img.size >= 256 ? 0 : img.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(img.png.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += img.png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...images.map((i) => i.png)]);
}

const outPath = path.resolve('build', 'icon.ico');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
const images = SIZES.map((size) => ({ size, png: encodePng(size, renderIconRgba(size)) }));
const ico = buildIco(images);
fs.writeFileSync(outPath, ico);

const svgOutPath = path.resolve('build', 'icon.svg');
fs.writeFileSync(svgOutPath, EMBLEM_SVG, 'utf-8');

// Keep all public web/downloadable logo assets in sync with the official blue-violet Q + ქ emblem
const publicDir = path.resolve('public');
fs.mkdirSync(publicDir, { recursive: true });
fs.writeFileSync(path.join(publicDir, 'icon.ico'), ico);
fs.writeFileSync(path.join(publicDir, 'logo.svg'), EMBLEM_SVG, 'utf-8');
fs.writeFileSync(path.join(publicDir, 'favicon.svg'), EMBLEM_SVG, 'utf-8');

const png256 = images.find((img) => img.size === 256)?.png ?? encodePng(256, renderIconRgba(256));
const png512 = encodePng(512, renderIconRgba(512));
fs.writeFileSync(path.join(publicDir, 'logo-256.png'), png256);
fs.writeFileSync(path.join(publicDir, 'logo.png'), png512);
fs.writeFileSync(path.join(publicDir, 'logo-emblem-blue-512.png'), png512);

console.log(
  `Generated ${outPath} (${ico.length} bytes, sizes: ${SIZES.join(', ')}px), ${svgOutPath}, and synced public emblem assets (PNG, SVG, ICO).`,
);
