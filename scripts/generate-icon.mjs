import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const BUILD_DIR = path.resolve(process.cwd(), 'build');
fs.mkdirSync(BUILD_DIR, { recursive: true });

// Colors matching UNSLOP Cutter mark
const BG = [0x14, 0x14, 0x15];
const BORDER = [0x2c, 0x2c, 0x30];
const WHITE = [0xed, 0xed, 0xed];
const ACCENT = [0xe8, 0x5d, 0x3f];

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function blend(dst, src, a) {
  const ia = 1 - a;
  dst[0] = dst[0] * ia + src[0] * a;
  dst[1] = dst[1] * ia + src[1] * a;
  dst[2] = dst[2] * ia + src[2] * a;
  dst[3] = Math.min(255, dst[3] + a * (255 - dst[3]));
}

function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - hw + r;
  const dy = Math.abs(py - cy) - hh + r;
  const out = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return out + inside - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function renderIconRGBA(size) {
  const buf = Buffer.alloc(size * size * 4);
  const s = size;
  const half = s / 2;
  const pad = s * 0.06;
  const hw = half - pad;
  const hh = half - pad;
  const cornerR = s * 0.2;
  const borderW = Math.max(1, s * 0.025);

  // Viewfinder bracket & cut coordinates (normalized on 20x20 grid matching TopBar.tsx)
  const scale = (s * 0.66) / 20;
  const ox = half - 10 * scale;
  const oy = half - 10 * scale;
  const stroke = Math.max(1.1, 1.85 * scale);
  const hStroke = stroke / 2;

  const pt = (x, y) => [ox + x * scale, oy + y * scale];

  const [tlA_x, tlA_y] = pt(3, 8.2);
  const [tlC_x, tlC_y] = pt(3, 3);
  const [tlB_x, tlB_y] = pt(8.2, 3);

  const [brA_x, brA_y] = pt(17, 11.8);
  const [brC_x, brC_y] = pt(17, 17);
  const [brB_x, brB_y] = pt(11.8, 17);

  const [cutA_x, cutA_y] = pt(4.4, 15.6);
  const [cutB_x, cutB_y] = pt(15.6, 4.4);

  const aa = 1.0;

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const pixel = [0, 0, 0, 0];

      // Outer rounded graphite square
      const dBox = sdRoundedBox(px, py, half, half, hw, hh, cornerR);
      const aBg = clamp01(0.5 - dBox / aa);
      if (aBg > 0) {
        pixel[0] = BG[0];
        pixel[1] = BG[1];
        pixel[2] = BG[2];
        pixel[3] = aBg * 255;

        // Subtle inner hairline border
        const dBorder = Math.abs(dBox + borderW / 2) - borderW / 2;
        const aBorder = clamp01(0.5 - dBorder / aa) * aBg;
        if (aBorder > 0) {
          blend(pixel, BORDER, aBorder);
        }

        // Top-left & bottom-right crisp off-white viewfinder brackets
        const dTL = Math.min(
          sdSegment(px, py, tlA_x, tlA_y, tlC_x, tlC_y),
          sdSegment(px, py, tlC_x, tlC_y, tlB_x, tlB_y),
        ) - hStroke;
        const dBR = Math.min(
          sdSegment(px, py, brA_x, brA_y, brC_x, brC_y),
          sdSegment(px, py, brC_x, brC_y, brB_x, brB_y),
        ) - hStroke;
        const dBrackets = Math.min(dTL, dBR);
        const aBrackets = clamp01(0.5 - dBrackets / aa);
        if (aBrackets > 0) {
          blend(pixel, WHITE, aBrackets);
        }

        // Diagonal tally-vermilion cut line
        const dCut = sdSegment(px, py, cutA_x, cutA_y, cutB_x, cutB_y) - hStroke;
        const aCut = clamp01(0.5 - dCut / aa);
        if (aCut > 0) {
          blend(pixel, ACCENT, aCut);
        }
      }

      const idx = (y * s + x) * 4;
      buf[idx] = Math.round(clamp01(pixel[0] / 255) * 255);
      buf[idx + 1] = Math.round(clamp01(pixel[1] / 255) * 255);
      buf[idx + 2] = Math.round(clamp01(pixel[2] / 255) * 255);
      buf[idx + 3] = Math.round(clamp01(pixel[3] / 255) * 255);
    }
  }
  return buf;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([t, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, t, data, crcBuf]);
}

function encodePNG(size, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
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
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function encodeICO(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // icon type
  header.writeUInt16LE(entries.length, 4);

  const dir = Buffer.alloc(entries.length * 16);
  let offset = 6 + dir.length;

  entries.forEach((e, i) => {
    const off = i * 16;
    dir[off] = e.size >= 256 ? 0 : e.size;
    dir[off + 1] = e.size >= 256 ? 0 : e.size;
    dir[off + 2] = 0;
    dir[off + 3] = 0;
    dir.writeUInt16LE(1, off + 4); // planes
    dir.writeUInt16LE(32, off + 6); // bpp
    dir.writeUInt32LE(e.png.length, off + 8);
    dir.writeUInt32LE(offset, off + 12);
    offset += e.png.length;
  });

  return Buffer.concat([header, dir, ...entries.map((e) => e.png)]);
}

const sizes = [16, 32, 48, 64, 128, 256];
const entries = sizes.map((size) => {
  const rgba = renderIconRGBA(size);
  const png = encodePNG(size, rgba);
  return { size, png };
});

const png256 = entries[entries.length - 1].png;
const ico = encodeICO(entries);

fs.writeFileSync(path.join(BUILD_DIR, 'icon.png'), png256);
fs.writeFileSync(path.join(BUILD_DIR, 'icon.ico'), ico);

console.log(`Generated icon.png (${png256.length} bytes) and icon.ico (${ico.length} bytes)`);
