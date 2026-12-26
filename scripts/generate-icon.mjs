import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const SIZES = [16, 20, 24, 32, 48, 64, 256];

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

function renderIconRgba(size) {
  const buf = Buffer.alloc(size * size * 4);
  const aa = 1.25 / size;

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      const u = (px + 0.5) / size;
      const v = (py + 0.5) / size;

      // Rounded dark background tile
      const bgSdf = roundedRectSdf(u, v, 0.5, 0.5, 0.46, 0.46, 0.2);
      const bgAlpha = clamp01(0.5 - bgSdf / aa);

      // Border ring inside tile
      const borderBand = clamp01(1 - Math.abs(bgSdf + 0.018) / (0.014 + aa * 0.5));

      // Diagonal cyan->violet gradient background
      const gradT = clamp01(u * 0.65 + v * 0.35);
      let r = lerp(11, 16, gradT);
      let g = lerp(15, 22, gradT);
      let b = lerp(23, 38, gradT);

      // Subtle inner top glow
      const glow = clamp01(1 - Math.hypot(u - 0.3, v - 0.22) / 0.65);
      r = lerp(r, 30, glow * 0.25);
      g = lerp(g, 58, glow * 0.25);
      b = lerp(b, 96, glow * 0.32);

      // Apply subtle slate border
      const br = lerp(56, 139, gradT);
      const bg = lerp(189, 92, gradT);
      const bb = lerp(248, 246, gradT);
      r = lerp(r, br, borderBand * 0.42);
      g = lerp(g, bg, borderBand * 0.42);
      b = lerp(b, bb, borderBand * 0.42);

      // Geometric Q ring + tail
      const ringDist = Math.abs(Math.hypot(u - 0.48, v - 0.47) - 0.245) - 0.058;
      const tailDist = distToSegment(u, v, 0.55, 0.56, 0.74, 0.74) - 0.058;
      const qSdf = Math.min(ringDist, tailDist);
      const qAlpha = clamp01(0.5 - qSdf / aa);

      // Inner accent dot symbolizing Georgian ქ curvature
      const dotDist = Math.hypot(u - 0.48, v - 0.47) - 0.075;
      const dotAlpha = clamp01(0.5 - dotDist / aa);

      r = lerp(r, br, qAlpha);
      g = lerp(g, bg, qAlpha);
      b = lerp(b, bb, qAlpha);

      r = lerp(r, 241, dotAlpha * 0.92);
      g = lerp(g, 245, dotAlpha * 0.92);
      b = lerp(b, 249, dotAlpha * 0.92);

      const idx = (py * size + px) * 4;
      buf[idx] = Math.round(Math.max(0, Math.min(255, r)));
      buf[idx + 1] = Math.round(Math.max(0, Math.min(255, g)));
      buf[idx + 2] = Math.round(Math.max(0, Math.min(255, b)));
      buf[idx + 3] = Math.round(bgAlpha * 255);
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
const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0b0f17"/>
      <stop offset="100%" stop-color="#17152e"/>
    </linearGradient>
    <linearGradient id="q" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#38bdf8"/>
      <stop offset="100%" stop-color="#8b5cf6"/>
    </linearGradient>
  </defs>
  <rect x="10" y="10" width="236" height="236" rx="52" fill="url(#bg)" stroke="url(#q)" stroke-opacity="0.45" stroke-width="6"/>
  <circle cx="123" cy="120" r="62" fill="none" stroke="url(#q)" stroke-width="26"/>
  <line x1="142" y1="143" x2="190" y2="190" stroke="url(#q)" stroke-width="26" stroke-linecap="round"/>
  <circle cx="123" cy="120" r="19" fill="#f1f5f9"/>
</svg>
`;
fs.writeFileSync(svgOutPath, iconSvg, 'utf-8');

// Also place accessible assets in public directory for direct download/viewing
const publicDir = path.resolve('public');
fs.mkdirSync(publicDir, { recursive: true });
fs.writeFileSync(path.join(publicDir, 'icon.ico'), ico);
fs.writeFileSync(path.join(publicDir, 'logo.svg'), iconSvg, 'utf-8');

const png256 = encodePng(256, renderIconRgba(256));
const png512 = encodePng(512, renderIconRgba(512));
fs.writeFileSync(path.join(publicDir, 'logo-256.png'), png256);
fs.writeFileSync(path.join(publicDir, 'logo.png'), png512);

console.log(`Generated ${outPath} (${ico.length} bytes, sizes: ${SIZES.join(', ')}px) and public logo assets (PNG, SVG, ICO).`);
