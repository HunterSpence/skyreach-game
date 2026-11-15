/**
 * Adaptive render resolution (G6): the canvas backing scale steps down (dprCap -> 1.5 -> 1.25 -> 1) when the p90 frame
 * time over the last ~2 s is above 20 ms, and back up after ~10 s under 14 ms. At most one step per 2 s (hysteresis).
 * CSS size and layout never change; only the backing store does, so input (CSS px from the DOM) is unaffected.
 * The last step keeps 1x and caps the canvas at 30 renders/s: when compositing the page (not the canvas fill) is the cost,
 * as in Playwright's software WebKit at device scale 3, fewer canvas updates is the only lever left.
 */
export class RenderScale {
  static readonly DOWN_MS = 20;
  static readonly UP_MS = 14;
  static readonly WINDOW_MS = 2000;
  static readonly UP_AFTER_MS = 10000;
  static readonly MIN_GAP_MS = 2000;
  private steps: number[];
  private fpsSteps: number[];
  private i = 0;
  private times = new Float64Array(720);
  private deltas = new Float32Array(720);
  private n = 0;
  private lastChange = -Infinity;
  private firstFrame = -1;
  private goodSince = -Infinity;
  /** Backoff: a step up that has to be undone within UNDO_MS doubles the wait before the next step up (max 2 min). */
  private upAfter = RenderScale.UP_AFTER_MS;
  private lastUp = -Infinity;
  static readonly UNDO_MS = 5000;
  private sorted = new Float32Array(720);
  constructor(cap: number, private devicePixelRatio: () => number) {
    const scales = [...new Set([cap, 1.5, 1.25, 1].filter((x) => x <= cap && x >= 1))].sort((a, b) => b - a);
    this.steps = [...scales, 1];
    this.fpsSteps = [...scales.map(() => 0), RenderScale.LOW_FPS];
  }
  static readonly LOW_FPS = 30;
  /** The backing scale now: never above the device's own pixel ratio. */
  scale(): number { return Math.max(1, Math.min(this.devicePixelRatio(), this.steps[this.i])); }
  /** The canvas render-rate cap now (0 = none). */
  fps(): number { return this.fpsSteps[this.i]; }
  private key(): string { return `${this.scale()}|${this.fps()}`; }
  /** Feed one frame; returns true when the scale changed (the caller resizes the canvas). */
  frame(ms: number, now: number): boolean {
    if (!(ms > 0) || ms > 250) return false; // a resume gap or a hidden tab is not a slow frame
    if (this.firstFrame < 0) this.firstFrame = now;
    const k = this.n++ % this.times.length;
    this.times[k] = now;
    this.deltas[k] = ms;
    if (now - this.firstFrame < RenderScale.WINDOW_MS || now - this.lastChange < RenderScale.MIN_GAP_MS || this.n % 10 !== 0) return false;
    const p90 = this.p90(now - RenderScale.WINDOW_MS);
    if (p90 < 0) return false;
    const before = this.key();
    if (p90 > RenderScale.DOWN_MS) {
      this.goodSince = -Infinity;
      while (this.i < this.steps.length - 1 && this.key() === before) this.i++;
      if (this.key() !== before && now - this.lastUp < RenderScale.UNDO_MS) this.upAfter = Math.min(120000, this.upAfter * 2);
    } else if (p90 < RenderScale.UP_MS) {
      if (this.goodSince < 0) this.goodSince = now;
      if (now - this.goodSince >= this.upAfter && this.i > 0) { this.i--; this.goodSince = now; this.lastUp = now; }
    } else this.goodSince = -Infinity;
    if (this.key() === before) return false;
    this.lastChange = now;
    return true;
  }
  /** p90 of the frame times since `from`, or -1 with fewer than 20 samples. */
  private p90(from: number): number {
    let m = 0;
    const len = Math.min(this.n, this.times.length);
    for (let j = 0; j < len; j++) if (this.times[j] >= from) this.sorted[m++] = this.deltas[j];
    if (m < 20) return -1;
    const s = this.sorted.subarray(0, m).sort();
    return s[Math.min(m - 1, Math.floor(0.9 * m))];
  }
}
