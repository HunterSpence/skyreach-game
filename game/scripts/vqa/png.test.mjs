// node --test scripts/vqa/png.test.mjs : the PNG codec vqa's blank-canvas and diff checks stand on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { decodePng, diffImages, encodePng, regionStats } from './png.mjs';

const W = 9, H = 6;
const pixels = new Uint8Array(W * H * 4).map((_, i) => (i * 37 + (i >> 5) * 11) & 255);

test('encode -> decode round-trips RGBA', () => {
  const back = decodePng(encodePng({ width: W, height: H, data: pixels }));
  assert.equal(back.width, W); assert.equal(back.height, H);
  assert.deepEqual(Buffer.from(back.data), Buffer.from(pixels));
});

test('decodes every PNG row filter (Sub, Up, Average, Paeth), as browsers write them', () => {
  const bpp = 4, stride = W * bpp, raw = [];
  const at = (y, x) => (y < 0 || x < 0 ? 0 : pixels[y * stride + x]);
  for (let y = 0; y < H; y++) {
    const f = 1 + (y % 4);
    raw.push(f);
    for (let x = 0; x < stride; x++) {
      const v = at(y, x), a = at(y, x - bpp), b = at(y - 1, x), c = at(y - 1, x - bpp);
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const pred = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      raw.push((v - pred) & 255);
    }
  }
  // Swap the IDAT of a filter-0 file for the filtered one.
  const plain = encodePng({ width: W, height: H, data: pixels });
  const idat = deflateSync(Buffer.from(raw)), len = Buffer.alloc(4);
  len.writeUInt32BE(idat.length);
  const ihdrEnd = 8 + 12 + 13;
  const file = Buffer.concat([plain.subarray(0, ihdrEnd), len, Buffer.from('IDAT'), idat, Buffer.alloc(4), plain.subarray(plain.length - 12)]);
  assert.deepEqual(Buffer.from(decodePng(file).data), Buffer.from(pixels));
});

test('regionStats sees a flat region as blank and a varied one as not', () => {
  const flat = { width: 10, height: 10, data: new Uint8Array(400).fill(90) };
  assert.ok(regionStats(flat, { x: 0, y: 0, w: 10, h: 10 }, 1).std < 0.01);
  assert.ok(regionStats({ width: W, height: H, data: pixels }, { x: 0, y: 0, w: W, h: H }, 1).std > 10);
});

test('diffImages splits changes inside and outside the mask', () => {
  const a = { width: 10, height: 10, data: new Uint8Array(400).fill(90) }, b = { width: 10, height: 10, data: a.data.slice() };
  b.data[0] = 255; // pixel (0,0): outside the mask
  b.data[(6 * 10 + 6) * 4] = 255; // pixel (6,6): inside
  const d = diffImages(a, b, { mask: [{ x: 5, y: 5, w: 5, h: 5 }] });
  assert.equal(d.changed, 0.02);
  assert.equal(d.changedOutsideMask, 1 / 75);
  assert.equal(d.changedInsideMask, 1 / 25);
});
