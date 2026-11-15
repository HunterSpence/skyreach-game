/**
 * Where a sprite's FEET are, measured the way tools/assets/ground_all.py sets the manifest anchors (GROUND3, 2026-11-14): frame 0,
 * alpha > 24, a separate blob under 1% of the opaque area ignored (debris, sparks), and for a sprite listed in tools/assets/feet.json
 * (a tail or feathers trailing below the feet) only its feet columns. The lowest opaque pixel alone put the floor-36 newt's tail tip
 * on the ground and its legs in the air.
 */
import { readFileSync } from 'node:fs';

/** sprite id -> [x0, x1] feet columns (0..1 of the frame width). `testDir` = tests/e2e. */
export const feetCols = (testDir: string): Record<string, [number, number]> =>
  Object.fromEntries(Object.entries(JSON.parse(readFileSync(`${testDir}/../../../tools/assets/feet.json`, 'utf8')) as Record<string, unknown>).filter(([k]) => !k.startsWith('_'))) as Record<string, [number, number]>;

/** Runs IN THE PAGE (page.evaluate): the feet row + 1 of frame 0 as a 0..1 fraction of the frame height. */
export async function feetInPage(arg: { src: string; fw: number; fh: number; cols: [number, number] | null }): Promise<number> {
  const { src, fw, fh, cols } = arg;
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = fw; c.height = fh;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, fw, fh, 0, 0, fw, fh);
  const d = g.getImageData(0, 0, fw, fh).data, n = fw * fh, lab = new Int32Array(n), sizes = [0], stack: number[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) if (d[i * 4 + 3] > 24) total++;
  for (let i = 0; i < n; i++) { // 8-connected blobs of opaque pixels
    if (lab[i] || d[i * 4 + 3] <= 24) continue;
    const id = sizes.length;
    let size = 0;
    lab[i] = id; stack.push(i);
    while (stack.length) {
      const p = stack.pop()!, x = p % fw, y = (p - x) / fw;
      size++;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, q = ny * fw + nx;
        if (nx >= 0 && ny >= 0 && nx < fw && ny < fh && !lab[q] && d[q * 4 + 3] > 24) { lab[q] = id; stack.push(q); }
      }
    }
    sizes.push(size);
  }
  const x0 = cols ? Math.floor(cols[0] * fw) : 0, x1 = cols ? Math.max(x0 + 1, Math.round(cols[1] * fw)) : fw;
  for (let y = fh - 1; y >= 0; y--) for (let x = x0; x < x1; x++) { const l = lab[y * fw + x]; if (l && sizes[l] >= 0.01 * total) return (y + 1) / fh; }
  return 0;
}
