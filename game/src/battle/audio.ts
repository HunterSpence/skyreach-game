/**
 * B1's own WebAudio: procedural SFX (layered, <= 16 live layers, one limiter on the master) and manifest music (<= 2 decoded
 * tracks, 1.5 s crossfade (0.5 s into the Guardian track, 1 s on a soundtrack-style swap), loop points). Four soundtrack styles
 * (`setMusicStyle`): hybrid (default) | synth | metal | classic, from the manifest's `musicStyles`.
 * Fails soft: no AudioContext -> every call is a no-op and no asset counts as attempted. No haptics.
 * Plain WebAudio (no media element), so the iPhone silent switch is respected unless B2 switches the audio session.
 */
import { ASSET_BASE, EMPTY_MANIFEST, type AssetManifest, type MusicAsset, type MusicId } from '../core/assets';
import type { GameState } from '../core/api';
import { AUDIO_STORAGE_KEY, sanitizeAudio, type AudioPrefs } from '../core/gfx';

type ACtor = typeof AudioContext;
const ACtor: ACtor | undefined =
  typeof window === 'undefined' ? undefined : window.AudioContext ?? (window as unknown as { webkitAudioContext?: ACtor }).webkitAudioContext;

/** Soundtrack styles the player picks (manifest `musicStyles`; `music` = the default style, hybrid). The pick lives in the
 *  Settings audio prefs (core/gfx AUDIO_STORAGE_KEY `.style`, the one home); the app pushes changes in with setMusicStyle. */
export type MusicStyle = 'hybrid' | 'synth' | 'metal' | 'classic';
export const MUSIC_STYLES: readonly MusicStyle[] = ['hybrid', 'synth', 'metal', 'classic'];
type StyleBlock = Partial<Record<MusicStyle, Partial<Record<MusicId, MusicAsset>>>>;
const savedStyle = (): MusicStyle => {
  try { const s = (JSON.parse(localStorage.getItem(AUDIO_STORAGE_KEY) ?? 'null') as { style?: unknown } | null)?.style; return MUSIC_STYLES.find((x) => x === s) ?? 'hybrid'; } catch { return 'hybrid'; }
};

// R2-UI (D29): Settings > Audio Master and "Mute in background" reach every live engine (battle + duel). The app pushes changes with
// setAudioPrefs (its pref store is the one home); boot reads the saved prefs so the first frame is already right.
let prefs: AudioPrefs = (() => { try { return sanitizeAudio(JSON.parse(localStorage.getItem(AUDIO_STORAGE_KEY) ?? 'null')); } catch { return sanitizeAudio(null); } })();
const live = new Set<SkyAudio>();
export function setAudioPrefs(p: AudioPrefs): void { prefs = p; for (const a of live) { a.update(); a.setMusicStyle(p.style); } }
/** Settings > Soundtrack > Preview: `ms` of `style` (the playing track, or the title theme in silence), then back to the pick. */
export function previewMusic(style: MusicStyle, ms: number): void { for (const a of live) a.preview(style, ms); }
export function stopMusicPreview(): void { for (const a of live) a.preview(null, 0); }

export const assetUrl = (f: string): string => (/^(data|blob|https?):/.test(f) ? f : ASSET_BASE + f);

/** One layer of a sound: an oscillator (f0 -> f1, or `arp` = a stepped run of pings) or filtered noise, with its own envelope. */
interface Sfx {
  src: OscillatorType | 'noise'; dur: number; vol: number; f0?: number; f1?: number; arp?: number[];
  filt?: [BiquadFilterType, number, number, number]; // [type, from Hz, to Hz, Q]: swept over the layer
  at?: number; att?: number; crunch?: boolean; pf?: number; // start offset s, attack s, via the shared distortion bus, how much the tap-speed pitch bends it
}
const osc = (src: OscillatorType, f0: number, f1: number, dur: number, vol: number, o: Partial<Sfx> = {}): Sfx => ({ src, f0, f1, dur, vol, ...o });
const nz = (filt: Sfx['filt'], dur: number, vol: number, o: Partial<Sfx> = {}): Sfx => ({ src: 'noise', filt, dur, vol, ...o });
const ping = (src: OscillatorType, arp: number[], dur: number, vol: number, o: Partial<Sfx> = {}): Sfx => ({ src, arp, dur, vol, ...o });
// Per-hit budget: <= 8 nodes (a layer = source + gain, +1 with a filter). Rare big sounds (guardianKill, ability) may exceed it.
// Impacts are layered thud (low) + hit (mid) + sparkle (high); the heavy ones use a triangle thud so its harmonics reach a phone speaker.
const SFX: Record<'tap' | 'crit' | 'kill' | 'guardianKill' | 'buy' | 'ability' | 'parry' | 'block' | 'whiff', Sfx[]> = {
  // thud (sub thump) + hit (the swing's whoosh) + sparkle (crack)
  tap: [osc('sine', 150, 46, 0.12, 0.42, { pf: 0.3 }), osc('square', 2300, 900, 0.03, 0.1), nz(['bandpass', 700, 3800, 1.2], 0.15, 0.17, { att: 0.035 })],
  // sub thump + a crunchy saw with a fast pitch drop + a distorted noise crack
  crit: [osc('triangle', 170, 42, 0.22, 0.65, { pf: 0.3 }), osc('sawtooth', 2000, 480, 0.17, 0.26, { crunch: true }), nz(['bandpass', 6500, 900, 0.9], 0.13, 0.36, { crunch: true })],
  // thump + noise burst + a coin cascade (six rising pings)
  kill: [osc('triangle', 230, 50, 0.26, 0.55, { pf: 0.3 }), nz(['lowpass', 4200, 260, 0.7], 0.22, 0.4), ping('triangle', [1568, 2093, 2349, 2637, 3136, 3520], 0.34, 0.13, { at: 0.05 })],
  // huge sub boom + long noise tail + crack + falling crunch saw + a heroic triad + a coin shower
  guardianKill: [
    osc('sine', 95, 26, 1.4, 0.85, { att: 0.006, pf: 0 }), osc('triangle', 190, 48, 0.5, 0.5, { pf: 0 }), nz(['lowpass', 5200, 110, 0.7], 1.2, 0.6), nz(['bandpass', 7500, 800, 0.9], 0.16, 0.5, { crunch: true }),
    osc('sawtooth', 420, 55, 0.55, 0.32, { crunch: true }),
    osc('triangle', 523, 523, 0.5, 0.22, { at: 0.14 }), osc('triangle', 659, 659, 0.5, 0.22, { at: 0.24 }), osc('triangle', 784, 784, 0.7, 0.24, { at: 0.34 }),
    ping('triangle', [1568, 2093, 2637, 3136, 3520, 4186], 0.5, 0.12, { at: 0.5 }),
  ],
  // a rising saw arpeggio through an opening filter + a sparkle: the level-up / milestone sting
  buy: [ping('sawtooth', [523, 659, 784, 1047, 1319], 0.3, 0.3, { filt: ['lowpass', 2500, 7000, 0.7] }), nz(['highpass', 6000, 9000, 0.7], 0.3, 0.14, { att: 0.12 })],
  // riser (noise + saw sweeping up) -> boom + noise burst + shimmer
  ability: [
    nz(['bandpass', 250, 7000, 2], 0.3, 0.4, { att: 0.28 }), osc('sawtooth', 110, 900, 0.3, 0.2, { att: 0.28, filt: ['lowpass', 500, 6000, 1] }),
    osc('sine', 110, 30, 0.8, 0.85, { at: 0.3 }), osc('triangle', 200, 55, 0.35, 0.4, { at: 0.3 }), nz(['lowpass', 6500, 200, 0.7], 0.55, 0.5, { at: 0.3 }), ping('triangle', [1319, 1760, 2093, 2637, 3136], 0.4, 0.14, { at: 0.32 }),
  ],
  // Guard (the scene calls sfx('parry' | 'block' | 'whiff') on every press): a perfect parry = a bright metallic ring (a partial at x2.76 makes it metal) + a low thump
  parry: [osc('triangle', 150, 42, 0.22, 0.5, { pf: 0 }), osc('sine', 1760, 1740, 0.55, 0.17), osc('sine', 4860, 4800, 0.38, 0.1), nz(['highpass', 4000, 9000, 0.7], 0.05, 0.3)],
  // a good block = a duller clank (muted square through a closing low-pass) + a short thud
  block: [osc('sine', 120, 55, 0.12, 0.45, { pf: 0 }), osc('square', 560, 430, 0.12, 0.16, { filt: ['lowpass', 2200, 700, 0.8] }), nz(['bandpass', 1400, 500, 1], 0.07, 0.3)],
  // a whiff = an air swish
  whiff: [nz(['bandpass', 900, 4200, 1.1], 0.2, 0.75, { att: 0.07 })],
};
export type SfxKind = keyof typeof SFX;

interface Voice { end: number; stop: () => void }
interface Track { buf: AudioBuffer | null; state: 'loading' | 'ready' | 'failed'; used: number; style: MusicStyle }
interface Playing { id: MusicId; file: string; src: AudioBufferSourceNode; gain: GainNode }
const MAX_VOICES = 16, MAX_BUFFERS = 2, FADE = 1.5, GUARD_FADE = 0.5, STYLE_FADE = 1;

export class SkyAudio {
  readonly supported = !!ACtor;
  private ctx: AudioContext | null = null;
  private sfxBus: GainNode | null = null;
  private crunchBus: WaveShaperNode | null = null;
  private musicBus: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private voices: Voice[] = [];
  private manifest: AssetManifest = EMPTY_MANIFEST;
  private style: MusicStyle = savedStyle();
  private tracks = new Map<string, Track>();
  private cur: Playing | null = null;
  private old: Playing[] = [];
  private wantId: MusicId | null = null;
  private loaded = new Set<string>();
  private failed = new Set<string>();
  private taps: number[] = [];
  private lastMusic = -1; private lastSfx = -1;
  private gestureOff: (() => void) | null = null;
  private dead = false;
  private master: GainNode | null = null; private lastMaster = -1;
  private previewStyle: MusicStyle | null = null; private previewTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private getSettings: () => GameState['settings']) {
    if (!this.supported || typeof document === 'undefined') return;
    live.add(this);
    const on = () => this.unlock();
    const opts = { capture: true, passive: true } as const;
    for (const e of ['pointerdown', 'touchend', 'keydown']) document.addEventListener(e, on, opts);
    const vis = () => { if (!this.ctx) return; if (!document.hidden) this.resume(); else if (prefs.bgMute) void this.ctx.suspend().catch(() => {}); };
    document.addEventListener('visibilitychange', vis);
    this.gestureOff = () => { for (const e of ['pointerdown', 'touchend', 'keydown']) document.removeEventListener(e, on, opts); document.removeEventListener('visibilitychange', vis); };
  }

  setManifest(m: AssetManifest): void { this.manifest = m; this.cacheStyle(); this.evaluate(); }
  musicStyle(): MusicStyle { return this.style; }
  /** Switch the soundtrack style: the current band track crossfades (~1 s) to the same id in the new style; only that style's files load. */
  setMusicStyle(style: MusicStyle): void {
    if (!MUSIC_STYLES.includes(style) || style === this.style) return;
    this.style = style;
    this.cacheStyle();
    this.evaluate();
  }
  /** Play `style` for `ms` (null = end the preview now), then crossfade back to the picked style. */
  preview(style: MusicStyle | null, ms: number): void {
    clearTimeout(this.previewTimer);
    this.previewStyle = style && MUSIC_STYLES.includes(style) ? style : null;
    if (this.previewStyle) { this.unlock(); this.previewTimer = setTimeout(() => this.preview(null, 0), ms); }
    this.evaluate();
  }
  /** The style audible now: a running preview, else the pick. */
  private liveStyle(): MusicStyle { return this.previewStyle ?? this.style; }
  /** The track for an id in the chosen style; a manifest without `musicStyles` (or a style it lacks) plays the default style. */
  private entryOf(id: MusicId): MusicAsset | undefined {
    return (this.manifest as AssetManifest & { musicStyles?: StyleBlock }).musicStyles?.[this.liveStyle()]?.[id] ?? this.manifest.music[id];
  }
  /** Tell the service worker to keep the picked style for offline play (the default style is precached at install; the others never are). */
  private cacheStyle(): void {
    const block = (this.manifest as AssetManifest & { musicStyles?: StyleBlock }).musicStyles?.[this.style];
    if (!block || this.style === 'hybrid') return;
    try { navigator.serviceWorker?.controller?.postMessage({ type: 'cache-music', urls: Object.values(block).map((e) => assetUrl(e.file)) }); } catch { /* no worker */ }
  }
  assets(): { loaded: string[]; failed: string[] } { return { loaded: [...this.loaded], failed: [...this.failed] }; }

  /** Call inside a user gesture (B2's pointerdown -> Battle.tapAt). */
  unlock(): void {
    if (!ACtor || this.dead) return;
    if (!this.ctx) {
      try {
        const ctx = new ACtor();
        this.ctx = ctx;
        // The master limiter: a soft-knee waveshaper (linear to 0.6, then saturating to 0.98), so music + layered SFX are loud but cannot clip.
        // (A DynamicsCompressor was measured first: Chromium's boosted or ducked short exponential-decay hits by -12..+4 dB depending on onset.)
        const lim = ctx.createWaveShaper();
        lim.curve = Float32Array.from({ length: 4097 }, (_, i) => { const x = Math.abs(i / 2048 - 1), y = x <= 0.6 ? x : 0.6 + 0.38 * Math.tanh((x - 0.6) / 0.38); return i < 2048 ? -y : y; });
        lim.oversample = '2x'; lim.connect(ctx.destination);
        const master = ctx.createGain(); master.gain.value = 0.9 * prefs.master; master.connect(lim); this.master = master;
        this.sfxBus = ctx.createGain(); this.sfxBus.connect(master);
        const crunch = ctx.createWaveShaper();
        crunch.curve = Float32Array.from({ length: 257 }, (_, i) => 0.55 * Math.tanh(((i / 128) - 1) * 3.5)); crunch.oversample = '2x';
        crunch.connect(this.sfxBus); this.crunchBus = crunch;
        this.musicBus = ctx.createGain(); this.musicBus.connect(master);
        const len = ctx.sampleRate;
        this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = this.noise.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        ctx.onstatechange = () => this.evaluate();
        this.lastMusic = this.lastSfx = this.lastMaster = -1;
      } catch { this.ctx = null; return; }
    }
    this.resume();
    this.evaluate();
  }
  private resume(): void {
    const c = this.ctx;
    if (c && c.state !== 'running') void c.resume().catch(() => {});
  }
  private running(): boolean { return !!this.ctx && this.ctx.state === 'running'; }

  nowPlaying(): string | null { return this.cur?.id ?? null; }
  /** The file playing now (null = silence) and the one the scene wants: a style swap shows here (specs). */
  musicFile(): string | null { return this.cur?.file ?? null; }
  musicWant(): string | null { return this.wantId ? this.entryOf(this.wantId)?.file ?? null : null; }
  state(): string { return this.ctx ? this.ctx.state : this.supported ? 'locked' : 'none'; }

  /** Per frame: apply the player's volumes. */
  update(): void {
    if (!this.ctx || !this.musicBus || !this.sfxBus) return;
    const s = this.getSettings();
    const m = s.muted ? 0 : s.music, f = s.muted ? 0 : s.sfx;
    const t = this.ctx.currentTime;
    if (m !== this.lastMusic) { this.lastMusic = m; this.musicBus.gain.setTargetAtTime(m, t, 0.05); }
    if (f !== this.lastSfx) { this.lastSfx = f; this.sfxBus.gain.setTargetAtTime(f, t, 0.02); }
    if (this.master && prefs.master !== this.lastMaster) { this.lastMaster = prefs.master; this.master.gain.setTargetAtTime(0.9 * prefs.master, t, 0.05); }
  }

  /** A tap: returns nothing; pitch rises with how fast the player is tapping. */
  tapSound(): void {
    const now = performance.now();
    this.taps.push(now);
    while (this.taps.length && now - this.taps[0] > 1000) this.taps.shift();
    this.sfx('tap', 1 + Math.min(10, this.taps.length) * 0.045);
  }

  /** Every hit varies a little (pitch +-5 %, volume +-10 %) so repeats do not sound robotic. */
  sfx(kind: SfxKind, pitch = 1): void {
    const ctx = this.ctx;
    if (!ctx || !this.running() || !this.sfxBus || this.dead) return;
    const t0 = ctx.currentTime, p = pitch * (0.95 + Math.random() * 0.1), vj = 0.9 + Math.random() * 0.2;
    for (const s of SFX[kind]) this.voice(ctx, s, t0 + (s.at ?? 0), p, vj);
  }
  private voice(ctx: AudioContext, s: Sfx, t: number, pitch: number, vj: number): void {
    this.voices = this.voices.filter((v) => v.end > ctx.currentTime);
    if (this.voices.length >= MAX_VOICES) { // drop the layer that would fall silent first
      const i = this.voices.reduce((m, v, k, a) => (v.end < a[m].end ? k : m), 0);
      this.voices.splice(i, 1)[0].stop();
    }
    if (s.src === 'noise' && !this.noise) return;
    const g = ctx.createGain(), tail = t + s.dur, p = pitch ** (s.pf ?? 1), peak = Math.max(0.0002, s.vol * vj);
    let src: AudioScheduledSourceNode, o: OscillatorNode | null = null;
    if (s.src === 'noise') { const n = ctx.createBufferSource(); n.buffer = this.noise; n.loop = true; n.start(t, Math.random()); src = n; }
    else {
      o = ctx.createOscillator(); o.type = s.src; o.start(t); src = o;
      if (!s.arp) { o.frequency.setValueAtTime((s.f0 ?? 440) * p, t); o.frequency.exponentialRampToValueAtTime(Math.max(25, (s.f1 ?? 440) * p), tail); }
    }
    if (s.filt) {
      const f = ctx.createBiquadFilter(); f.type = s.filt[0]; f.Q.value = s.filt[3];
      f.frequency.setValueAtTime(s.filt[1] * p, t); f.frequency.exponentialRampToValueAtTime(Math.max(40, s.filt[2] * p), tail);
      src.connect(f); f.connect(g);
    } else src.connect(g);
    g.gain.setValueAtTime(0.0001, t);
    if (s.arp && o) { // a run of pings: each re-triggers the envelope and rings out before the next
      const n = s.arp.length, st = s.dur / n;
      s.arp.forEach((hz, i) => {
        const ti = t + i * st;
        o.frequency.setValueAtTime(hz * p, ti); g.gain.setValueAtTime(0.0001, ti);
        g.gain.linearRampToValueAtTime(peak * (1 - i * 0.05), ti + 0.004);
        g.gain.exponentialRampToValueAtTime(i === n - 1 ? 0.0001 : peak * 0.04, ti + st * 0.96);
      });
    } else {
      g.gain.linearRampToValueAtTime(peak, t + Math.min(s.att ?? 0.004, s.dur - 0.01));
      g.gain.exponentialRampToValueAtTime(0.0001, tail);
    }
    src.stop(tail + 0.05);
    g.connect((s.crunch && this.crunchBus) || (this.sfxBus as GainNode));
    this.voices.push({ end: tail + 0.06, stop: () => { try { src.stop(); } catch { /* already stopped */ } g.disconnect(); } });
  }

  // ---------- music ----------
  /** The track the scene wants right now (null = silence). Cheap to call every frame. */
  want(id: MusicId | null): void {
    if (id === this.wantId) return;
    this.wantId = id;
    this.evaluate();
  }
  private evaluate(): void {
    const ctx = this.ctx;
    if (!ctx || this.dead) return;
    const id = this.wantId ?? (this.previewStyle ? 'music-title' : null); // a preview in silence plays the title theme
    const entry = id ? this.entryOf(id) : undefined;
    if (!id || !entry) { if (this.cur) this.fadeOut(); return; }
    if (this.cur?.file === entry.file) return;
    const tr = this.tracks.get(entry.file);
    if (!tr) { void this.load(id, entry); return; }
    tr.used = performance.now();
    if (tr.state === 'ready' && tr.buf && this.running()) this.crossfadeTo(id, entry, tr.buf);
  }
  private async load(id: MusicId, entry: MusicAsset): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;
    const tr: Track = { buf: null, state: 'loading', used: performance.now(), style: this.liveStyle() };
    this.tracks.set(entry.file, tr);
    try {
      const res = await fetch(assetUrl(entry.file));
      if (!res.ok) throw new Error(String(res.status));
      tr.buf = await ctx.decodeAudioData(await res.arrayBuffer());
      tr.state = 'ready';
      this.loaded.add(id);
      this.evict();
    } catch {
      tr.state = 'failed';
      this.failed.add(id);
    }
    this.evaluate();
  }
  /** At most MAX_BUFFERS decoded tracks (~28 MB each: 73 s x 48 kHz x 2 ch x float32) stay in memory: the playing one, the fading one, or the newest.
   *  One style at a time: a track of any other style is released as soon as it is no longer playing or fading. */
  private evict(): void {
    const live = new Set<string>([this.cur?.file, ...this.old.map((o) => o.file), this.wantId && this.entryOf(this.wantId)?.file].filter((x): x is string => !!x));
    for (const [k, t] of this.tracks) if (t.style !== this.liveStyle() && t.state !== 'loading' && !live.has(k)) { t.buf = null; this.tracks.delete(k); }
    const ready = [...this.tracks.entries()].filter(([, t]) => t.buf).sort((x, y) => x[1].used - y[1].used);
    let n = ready.length;
    for (const [k, t] of ready) {
      if (n <= MAX_BUFFERS) break;
      if (live.has(k)) continue;
      t.buf = null; this.tracks.delete(k); n--;
    }
  }
  private crossfadeTo(id: MusicId, entry: MusicAsset, buf: AudioBuffer): void {
    const ctx = this.ctx, bus = this.musicBus;
    if (!ctx || !bus) return;
    // Same band id, different file = a style swap (~1 s); a Guardian fight hits fast.
    const t = ctx.currentTime, fade = this.cur?.id === id ? STYLE_FADE : id === 'music-guardian' ? GUARD_FADE : FADE;
    this.fadeOut(fade);
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    if (entry.loopEnd > entry.loopStart && entry.loopEnd <= buf.duration + 0.01) { src.loopStart = Math.max(0, entry.loopStart); src.loopEnd = Math.min(buf.duration, entry.loopEnd); }
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(Math.max(0, Math.min(1, entry.gain)), t + fade);
    src.connect(gain); gain.connect(bus);
    src.start(t);
    this.cur = { id, file: entry.file, src, gain };
    this.evict();
  }
  private fadeOut(len = FADE): void {
    const ctx = this.ctx, c = this.cur;
    if (!ctx || !c) return;
    const t = ctx.currentTime;
    c.gain.gain.cancelScheduledValues(t);
    c.gain.gain.setValueAtTime(c.gain.gain.value, t);
    c.gain.gain.linearRampToValueAtTime(0, t + len);
    c.src.stop(t + len + 0.05);
    this.old.push(c);
    c.src.onended = () => { c.gain.disconnect(); this.old = this.old.filter((o) => o !== c); this.evict(); };
    this.cur = null;
    while (this.old.length > 1) { const o = this.old.shift(); try { o?.src.stop(); } catch { /* ended */ } o?.gain.disconnect(); }
  }

  destroy(): void {
    this.dead = true;
    live.delete(this);
    clearTimeout(this.previewTimer);
    this.gestureOff?.();
    for (const v of this.voices) v.stop();
    this.voices = [];
    for (const p of [this.cur, ...this.old]) { try { p?.src.stop(); } catch { /* ended */ } }
    this.cur = null; this.old = [];
    if (this.ctx) void this.ctx.close().catch(() => {});
    this.ctx = null;
  }
}
