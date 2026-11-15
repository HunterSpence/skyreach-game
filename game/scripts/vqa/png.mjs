// Minimal PNG decode/encode on Node's zlib: 8-bit greyscale/RGB/RGBA (+alpha), non-interlaced, which is what Playwright writes.
// shortcut: no palette, 16-bit or interlaced PNGs; upgrade if vqa ever reads PNGs it did not produce.
import { deflateSync, inflateSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };

/** -> { width, height, data: Uint8Array RGBA } */
export function decodePng(buf) {
  if (typeof buf === 'string') buf = readFileSync(buf);
  if (!buf.subarray(0, 8).equals(SIG)) throw new Error('not a PNG');
  let off = 8, width = 0, height = 0, depth = 0, ctype = 0, interlace = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString('latin1', off + 4, off + 8), body = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; ctype = body[9]; interlace = body[12]; }
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  const ch = CHANNELS[ctype];
  if (depth !== 8 || !ch || interlace) throw new Error(`unsupported PNG (depth ${depth}, colour type ${ctype}, interlace ${interlace})`);
  const raw = inflateSync(Buffer.concat(idat)), stride = width * ch, px = new Uint8Array(stride * height);
  for (let y = 0, p = 0; y < height; y++) {
    const f = raw[p++], row = y * stride, prev = row - stride;
    for (let x = 0; x < stride; x++, p++) {
      const a = x >= ch ? px[row + x - ch] : 0, b = y ? px[prev + x] : 0, c = x >= ch && y ? px[prev + x - ch] : 0;
      let v = raw[p];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[row + x] = v & 255;
    }
  }
  if (ch === 4) return { width, height, data: px };
  const data = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += ch) {
    const g = px[j];
    data[i * 4] = ch >= 3 ? px[j] : g; data[i * 4 + 1] = ch >= 3 ? px[j + 1] : g; data[i * 4 + 2] = ch >= 3 ? px[j + 2] : g;
    data[i * 4 + 3] = ch === 2 ? px[j + 1] : 255;
  }
  return { width, height, data };
}

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (b) => { let c = -1; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type, body) => {
  const t = Buffer.from(type, 'latin1'), len = Buffer.alloc(4), crc = Buffer.alloc(4);
  len.writeUInt32BE(body.length); crc.writeUInt32BE(crc32(Buffer.concat([t, body])));
  return Buffer.concat([len, t, body, crc]);
};

/** RGBA -> PNG buffer (filter 0 rows; fast enough for diff images). */
export function encodePng({ width, height, data }) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) { raw[y * (width * 4 + 1)] = 0; Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 3 })), chunk('IEND', Buffer.alloc(0))]);
}
export const writePng = (path, img) => writeFileSync(path, encodePng(img));

/** Pixel statistics inside a device-px rect: luminance std-dev and the number of distinct 5-bit colours (sampled grid). */
export function regionStats(img, { x, y, w, h }, step = 3) {
  const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(img.width, Math.ceil(x + w)), y1 = Math.min(img.height, Math.ceil(y + h));
  let n = 0, sum = 0, sq = 0;
  const colours = new Set();
  for (let yy = y0; yy < y1; yy += step) for (let xx = x0; xx < x1; xx += step) {
    const i = (yy * img.width + xx) * 4, d = img.data;
    const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    n++; sum += l; sq += l * l;
    if (colours.size < 64) colours.add(((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3));
  }
  const mean = n ? sum / n : 0;
  return { n, mean, std: n ? Math.sqrt(Math.max(0, sq / n - mean * mean)) : 0, colours: colours.size };
}

/** Per-pixel diff of two same-size images. Returns the changed fractions (overall, outside and inside the `mask` rects) and a diff image. */
export function diffImages(a, b, { threshold = 24, mask = [] } = {}) {
  const { width, height } = a, out = new Uint8Array(width * height * 4);
  const inMask = (x, y) => mask.some((m) => x >= m.x && x < m.x + m.w && y >= m.y && y < m.y + m.h);
  let changed = 0, changedOut = 0, totalOut = 0, changedIn = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4, A = a.data, B = b.data;
    const d = Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2]));
    const masked = mask.length && inMask(x, y);
    if (!masked) totalOut++;
    const grey = (0.2126 * A[i] + 0.7152 * A[i + 1] + 0.0722 * A[i + 2]) * 0.35 + 140;
    if (d > threshold) { changed++; if (!masked) changedOut++; else changedIn++; out[i] = 255; out[i + 1] = masked ? 160 : 0; out[i + 2] = masked ? 0 : 60; }
    else { out[i] = out[i + 1] = out[i + 2] = grey; }
    out[i + 3] = 255;
  }
  const totalIn = width * height - totalOut;
  return { changed: changed / (width * height), changedOutsideMask: totalOut ? changedOut / totalOut : 0, changedInsideMask: totalIn ? changedIn / totalIn : 0, image: { width, height, data: out } };
}
