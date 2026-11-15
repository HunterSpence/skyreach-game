/**
 * The DOM feel overlay (D5: all text is DOM). pointer-events none, transform/opacity only, at most 6 floaters alive and
 * 9 pooled nodes in total: damage-lane (container) > floater x6, floor-banner, guardian-plate.
 * Driven by the scene's update with REAL seconds (slow-mo and hit-stop do not slow the numbers).
 * Layout (2026-11-13 FX slice): everything sits below the top HUD (`clear`); the banner is on the left, the Guardian plate
 * on the right, the Guardian's total beside its ring (never under the plate); crits are measured and clamped inside the lane.
 */
import { TID } from '../ui/testids';
import type { DamageNumbers } from '../core/gfx';
import { CALL_LIFE, HIT_MERGE_S, calloutWins, showsNumber, type CallPrio } from './fx';

export interface FeelLayout {
  /** Lane box in overlay-local CSS px; it never reaches the HUD (the scene keeps it between them). */
  lane: { x: number; y: number; w: number; h: number };
  /** The enemy's visual centre and, on Guardian floors, its timer ring radius (overlay-local). */
  enemyX: number; enemyY: number; ringR: number;
  /** Where a Sentinel's rolling total sits (centre; left edge when totalLeft: the compact side column), overlay-local. */
  totalX: number; totalY: number; totalLeft?: boolean;
  /** The total right-aligned at totalX (a lone boss: beside its name tag, so no row above the tag is needed). */
  totalRight?: boolean;
  /** QA D14: the lead foe's bar bottom: hit and crit numbers stay below it (overlay-local; none = no bar). */
  numTop?: number;
  /** QA N13: the heal lane's left edge and row (heals never share the red hurt numbers' spots). */
  healX?: number; healY?: number;
  /** Callout lane x range (left / right controls standing in the lane, e.g. the status chips). */
  callMinX?: number; callMaxX?: number;
  bannerX: number; bannerY: number;
  /** The plate's right edge and top. */
  plateX: number; plateY: number; width: number;
  /** One-line plate (tag then name), for the compact layout. */
  plateInline?: boolean;
  /** Direction a gold floater drifts (toward the gold bar), unit-ish. */
  goldDx: number; goldDy: number;
  accent: string;
  /** Battle Focus: the numbers grow with the units (1 = normal). */
  scale?: number;
  /** The move-callout lane's bottom edge (overlay-local): a strip under the HUD that no tag, bar or number enters (QA D01/D26). */
  callY?: number;
}

const STYLE_ID = 'sk-battle-style';
// Numbers: the element's own text is the dark outline (text-stroke); ::after repeats it (data-t) with the gradient fill on top.
const CSS = `
.sk-feel{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:3;font-family:ui-rounded,"SF Pro Rounded","Avenir Next",system-ui,-apple-system,"Segoe UI",sans-serif;font-weight:800;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;--sk-accent:#ffc864}
.sk-feel [hidden]{display:none!important}
.sk-feel [data-testid="damage-lane"]{position:absolute;overflow:visible}
.sk-feel [data-testid="floater"]{position:absolute;left:0;top:0;white-space:nowrap;line-height:1;letter-spacing:.2px;font-variant-numeric:tabular-nums;color:#0b0e22;opacity:0;will-change:transform,opacity;-webkit-text-stroke:5px rgba(11,14,34,.92);text-shadow:0 3px 0 rgba(0,0,0,.3);--g:linear-gradient(180deg,#fff 35%,#cfe2ff)}
.sk-feel [data-testid="floater"]::after{content:attr(data-t);position:absolute;right:0;top:0;-webkit-text-stroke:0;text-shadow:none;color:transparent;background:var(--g);-webkit-background-clip:text;background-clip:text}
.sk-feel.sk-flat [data-testid="floater"]{color:#fff}.sk-feel.sk-flat [data-kind="crit"]{color:#ffd24a}.sk-feel.sk-flat [data-kind="gold"]{color:#ffd96a}.sk-feel.sk-flat [data-testid="floater"]::after{content:none}
.sk-feel [data-testid="floater"]{paint-order:stroke fill}
.sk-feel [data-kind="damage"]{font-size:calc(26px*var(--sk-f,1))}
.sk-feel [data-kind="crit"]{font-size:calc(32px*var(--sk-f,1));letter-spacing:.6px;--g:linear-gradient(180deg,#fff7c8 10%,#ffd24a 50%,#ff9c2e)}
.sk-feel [data-kind="crit"] b{font-size:15px;letter-spacing:.12em;vertical-align:5px;margin-right:5px;color:#ffe27a;-webkit-text-stroke:4px rgba(11,14,34,.92);paint-order:stroke fill}
.sk-feel [data-kind="hurt"]{font-size:calc(24px*var(--sk-f,1));--g:linear-gradient(180deg,#ffd8d0 10%,#ff6a5a 55%,#d02020)}
.sk-feel [data-kind="hurt"][data-tone="parry"]{--g:linear-gradient(180deg,#ffffff 20%,#9ad8ff)}
.sk-feel.sk-flat [data-kind="hurt"]{color:#ff6a5a}.sk-feel.sk-flat [data-tone="parry"]{color:#bfe6ff}
.sk-feel [data-kind="gold"]{font-size:calc(20px*var(--sk-f,1));--g:linear-gradient(180deg,#fff4b8 20%,#ffc43a)}
.sk-feel [data-testid="floor-banner"],.sk-feel [data-testid="guardian-plate"]{position:absolute;left:0;top:0;white-space:nowrap;color:#fff;border-radius:14px;opacity:0;will-change:transform,opacity;background:linear-gradient(180deg,rgba(22,27,60,.94),rgba(10,13,32,.88));border:1px solid rgba(255,255,255,.18);box-shadow:inset 0 -2px 0 var(--sk-accent),0 6px 18px rgba(0,0,0,.3);text-shadow:0 1px 2px rgba(0,0,0,.6)}
.sk-feel [data-testid="floor-banner"]{padding:6px 12px;font-size:16px;letter-spacing:.2px}
.sk-feel [data-testid="guardian-plate"]{display:flex;flex-direction:column;align-items:flex-end;padding:5px 12px 7px;font-size:17px;line-height:1.15}
.sk-feel [data-testid="guardian-plate"].sk-inline{flex-direction:row;align-items:baseline;gap:8px;padding:5px 10px 6px;font-size:15px}
.sk-feel [data-testid="guardian-plate"] .t{font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:var(--sk-accent)}
.sk-feel [data-kind="hurt"][data-tone="heal"]{font-size:calc(15px*var(--sk-f,1));--g:linear-gradient(180deg,#e8ffe0 10%,#7dff8a 55%,#1fbf4a)}
.sk-feel.sk-flat [data-tone="heal"]{color:#7dff8a}
.sk-feel [data-testid="move-callout"]{position:absolute;left:0;top:0;white-space:nowrap;opacity:0;will-change:transform,opacity;font-weight:900;font-size:max(13px,calc(13px*var(--sk-f,1)));letter-spacing:.06em;text-transform:uppercase;color:#fff;padding:3px 9px 4px;border-radius:8px;background:linear-gradient(180deg,rgba(18,14,34,.92),rgba(8,6,18,.86));border:1px solid var(--mc,#ffd36b);box-shadow:0 0 12px var(--mc,#ffd36b);text-shadow:0 1px 2px rgba(0,0,0,.7)}
.sk-feel [data-kind="hit"]{font-size:calc(17px*var(--sk-f,1));--g:linear-gradient(180deg,#fff 30%,#bfe0ff)}
.sk-feel [data-kind="hit"][data-tier="2"]{font-size:calc(21px*var(--sk-f,1));--g:linear-gradient(180deg,#fff 25%,#ffe9a8)}
.sk-feel.sk-flat [data-kind="hit"]{color:#eaf4ff}
.sk-feel [data-testid="enemy-tag"]{position:absolute;left:0;top:0;display:flex;flex-direction:column;align-items:center;white-space:nowrap;line-height:1.05;opacity:0;will-change:transform,opacity;text-shadow:0 1px 2px rgba(0,0,0,.85),0 0 4px rgba(0,0,0,.6);pointer-events:none}
.sk-feel [data-testid="enemy-tag"] .n{font-size:max(11px,calc(11px*var(--sk-f,1)));font-weight:800;color:#f2f4ff;letter-spacing:.2px;overflow:hidden;text-overflow:ellipsis;max-width:var(--tw,96px)}
.sk-feel [data-testid="enemy-tag"] .l{font-size:max(9.5px,calc(9.5px*var(--sk-f,1)));font-weight:900;letter-spacing:.16em;padding:1px 5px 0;border-radius:4px;margin-bottom:1px;color:#1a1206;text-shadow:none}
.sk-feel [data-testid="enemy-tag"][data-kind="elite"] .l{background:linear-gradient(180deg,#ffe58a,#ffb52e)}
.sk-feel [data-testid="enemy-tag"][data-kind="warden"] .l{background:linear-gradient(180deg,#ffb08a,#ff6a3d);color:#1a0806}
.sk-feel [data-testid="enemy-tag"][data-kind="elite"] .n{color:#ffe6a0}
.sk-feel [data-testid="enemy-tag"][data-kind="warden"] .n{color:#ffd0b8;font-size:max(12px,calc(12px*var(--sk-f,1)))}
.sk-feel [data-testid="enemy-tag"][data-kind="keeper"] .l{background:linear-gradient(180deg,#ff8a7a,#e0302a);color:#fff;text-shadow:0 1px 0 rgba(0,0,0,.4)}
.sk-feel [data-testid="enemy-tag"][data-kind="keeper"] .n{color:#ffe0d8;font-size:max(13px,calc(13px*var(--sk-f,1)))}
`;

const easeOutBack = (t: number) => 1 + 2.7 * Math.pow(t - 1, 3) + 1.7 * Math.pow(t - 1, 2);
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
const clamp = (v: number, a: number, b: number) => (a > b ? (a + b) / 2 : v < a ? a : v > b ? b : v);

interface Floater {
  el: HTMLElement; kind: 'damage' | 'crit' | 'gold' | 'hurt' | 'hit'; on: boolean; t: number; life: number;
  x: number; y: number; dx: number; dy: number; text: string; tx: number; ty: number; to: number; ts: number; w: number;
  /** The number's own node (crit floaters carry a small CRIT label before it). */
  num: HTMLElement;
}

export class Feel {
  readonly root: HTMLElement;
  private lane: HTMLElement;
  private fl: Floater[] = [];
  private bannerEl: HTMLElement;
  private plateEl: HTMLElement;
  private plateName: HTMLElement; private plateTag: HTMLElement; private plateW = 0; private plateH = 0; // measured once per text change, not per frame
  private L: FeelLayout | null = null; private laneBox = [NaN, NaN, NaN, NaN];
  private fmt: (n: number) => string;
  private numbers: DamageNumbers = 'all';
  private calm = false; // reduce motion: pops become fades
  private rich = true; // gradient numbers (off with glow: each repaint of a number then paints its text once, not twice)
  // damage total
  private total = 0; private shown = 0; private pop = 1; private fadeHold = 0; private dying = false; private critSlot = 0; private textT = 0;
  // banner / plate
  private bannerT = -1; private bannerW = 0; private plateK = 0; private plateState: 'off' | 'in' | 'on' | 'out' = 'off';

  constructor(parent: HTMLElement, fmt: (n: number) => string) {
    this.fmt = fmt;
    const doc = parent.ownerDocument;
    let s = doc.getElementById(STYLE_ID);
    if (!s) {
      s = doc.createElement('style');
      s.id = STYLE_ID;
      doc.head.appendChild(s);
    }
    if (s.textContent !== CSS) s.textContent = CSS;
    this.root = doc.createElement('div');
    this.root.className = 'sk-feel';
    this.root.setAttribute('aria-hidden', 'true');
    this.lane = doc.createElement('div');
    this.lane.dataset.testid = TID.damageLane;
    this.root.appendChild(this.lane);
    // 6 damage numbers at most (the noise budget): the rolling total, 2 crit callouts, 3 small hit numbers; gold and hurt are their own
    const kinds: Floater['kind'][] = ['damage', 'crit', 'crit', 'gold', 'gold', 'gold', 'hurt', 'hurt', 'hit', 'hit', 'hit', 'hurt', 'hurt']; // 11-12: heals
    for (const kind of kinds) {
      const el = doc.createElement('div');
      el.dataset.testid = TID.floater;
      el.dataset.kind = kind;
      el.hidden = true;
      let num: HTMLElement = el;
      if (kind === 'crit') { const b = doc.createElement('b'); b.textContent = 'CRIT'; num = doc.createElement('span'); el.append(b, num); }
      this.lane.appendChild(el);
      this.fl.push({ el, kind, on: false, t: 0, life: 1, x: 0, y: 0, dx: 0, dy: 0, text: '', tx: NaN, ty: NaN, to: -1, ts: -1, w: 0, num });
    }
    this.bannerEl = doc.createElement('div');
    this.bannerEl.dataset.testid = TID.floorBanner;
    this.bannerEl.hidden = true;
    this.plateEl = doc.createElement('div');
    this.plateEl.dataset.testid = TID.guardianPlate;
    this.plateEl.hidden = true;
    this.plateName = doc.createElement('span'); this.plateName.className = 'n';
    this.plateTag = doc.createElement('span'); this.plateTag.className = 't';
    this.plateEl.append(this.plateTag, this.plateName);
    for (let i = 0; i < 4; i++) {
      const el = doc.createElement('div'), l = doc.createElement('span'), n = doc.createElement('span');
      el.dataset.testid = 'enemy-tag'; el.hidden = true; l.className = 'l'; n.className = 'n'; l.hidden = true;
      el.append(l, n);
      this.tags.push({ el, l, n, on: false, key: '', pos: '', o: -1 });
    }
    this.root.append(this.bannerEl, this.plateEl, ...this.tags.map((t) => t.el));
    parent.appendChild(this.root);
  }
  private tags: { el: HTMLElement; l: HTMLElement; n: HTMLElement; on: boolean; key: string; pos: string; o: number }[] = [];
  private calls: { el: HTMLElement; t: number; x: number; y: number; prio: number }[] = [];
  private callHold = 0;
  /** A named move at its caster's x (Hook & Haul, Breath, Noonfall...): ONE callout at a time, in its own lane under the HUD (callY),
   *  never over a name tag or a number (QA D01/D26). A lower-priority move never replaces a higher one that is still up. */
  callout(text: string, x: number, color = '#ffd36b', prio: CallPrio = 0): void {
    const doc = this.root.ownerDocument;
    if (!this.calls.length) { const el = doc.createElement('div'); el.dataset.testid = 'move-callout'; el.hidden = true; this.root.appendChild(el); this.calls.push({ el, t: 9, x: 0, y: 0, prio: 0 }); }
    const c = this.calls[0];
    if (!calloutWins(c.t < CALL_LIFE || this.callHold > 0 ? (this.callHold > 0 ? 3 : c.prio) : -1, prio)) return;
    if (c.el.textContent !== text) c.el.textContent = text;
    c.el.style.setProperty('--mc', color);
    const L = this.L, w = (text.length * 9.4 + 22) * (L?.scale ?? 1); // estimated width: no forced layout per callout
    c.el.hidden = false; c.t = 0; c.prio = prio;
    c.x = L ? clamp(x, (L.callMinX ?? 0) + w / 2 + 6, (L.callMaxX ?? L.width) - w / 2 - 6) : x; c.y = L?.callY ?? (L ? L.lane.y : 0);
  }
  /** The lane is taken for `s` seconds (a Guardian's signature caption shows there): callouts wait. */
  holdCalls(s: number): void { this.callHold = Math.max(this.callHold, s); const c = this.calls[0]; if (c && c.t < CALL_LIFE) { c.t = CALL_LIFE; c.el.hidden = true; } }
  /** Visible callouts' texts (test/debug). */
  callouts(): string[] { return this.calls.filter((c) => c.t < CALL_LIFE).map((c) => c.el.textContent ?? ''); }
  private updateCalls(dt: number): void {
    this.callHold = Math.max(0, this.callHold - dt);
    for (const c of this.calls) {
      if (c.t >= CALL_LIFE) continue;
      c.t += dt;
      if (c.t >= CALL_LIFE) { c.el.hidden = true; continue; }
      const t = c.t, pop = this.calm ? 1 : t < 0.1 ? 0.7 + 0.4 * (t / 0.1) : t < 0.16 ? 1.1 - 0.1 * ((t - 0.1) / 0.06) : 1;
      const o = t < 0.06 ? t / 0.06 : t > CALL_LIFE - 0.22 ? Math.max(0, (CALL_LIFE - t) / 0.22) : 1; // no rise: the lane is the lane
      c.el.style.transform = `translate3d(${c.x.toFixed(1)}px,${c.y.toFixed(1)}px,0) translate(-50%,-100%) scale(${pop.toFixed(3)})`;
      c.el.style.opacity = o.toFixed(3);
    }
  }
  /** A foe's name tag (ELITE / MINI-BOSS label over the name), centred at x with its bottom at y (overlay-local); DOM writes only on change. */
  tag(i: number, show: boolean, label = '', name = '', kind = '', x = 0, y = 0, maxW = 96, o = 1): void {
    const t = this.tags[i];
    if (!t) return;
    if (!show) { if (t.on) { t.on = false; t.el.hidden = true; t.o = -1; t.pos = ''; } return; }
    const key = `${label}|${name}|${kind}|${Math.round(maxW)}`;
    if (key !== t.key) {
      t.key = key; t.l.textContent = label; t.l.hidden = !label; t.n.textContent = name; t.el.dataset.kind = kind;
      t.el.style.setProperty('--tw', `${Math.round(maxW)}px`);
    }
    if (!t.on) { t.on = true; t.el.hidden = false; }
    const pos = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-100%)`;
    if (pos !== t.pos) { t.pos = pos; t.el.style.transform = pos; }
    const q = Math.round(o * 20) / 20;
    if (q !== t.o) { t.o = q; t.el.style.opacity = String(q); }
  }
  /** Overlay-local boxes of the visible name tags (test/debug). */
  tagBoxes(): { i: number; x0: number; y0: number; x1: number; y1: number; text: string }[] {
    const out: { i: number; x0: number; y0: number; x1: number; y1: number; text: string }[] = [];
    const r0 = this.root.getBoundingClientRect();
    this.tags.forEach((t, i) => { if (t.on) { const r = t.el.getBoundingClientRect(); out.push({ i, x0: r.left - r0.left, y0: r.top - r0.top, x1: r.right - r0.left, y1: r.bottom - r0.top, text: t.el.textContent ?? '' }); } });
    return out;
  }
  /** A small hit number over a foe (an ally's or the pet's hit: tier 1; tier 2 = a heavier one). Only with numbers = all; the oldest is reused. */
  num(text: string, x: number, y: number, tier: 1 | 2): boolean {
    if (!this.L || !showsNumber(this.numbers, 'damage')) return false;
    // rapid hits merge into the rolling total (they are already counted there): no pile of small numbers over the lead foe
    for (let i = 8; i < 11; i++) if (this.fl[i].on && this.fl[i].t < HIT_MERGE_S) return false;
    let f = this.fl[8];
    for (let i = 8; i < 11; i++) { const g = this.fl[i]; if (!g.on) { f = g; break; } if (g.t > f.t) f = g; }
    f.el.dataset.tier = String(tier);
    const s = this.L.scale ?? 1, nt = this.L.numTop;
    this.start(f, 0.75, x - this.L.lane.x, (nt !== undefined && Math.abs(x - this.L.enemyX) < 400 ? Math.max(y, nt + 26 * s) : y) - this.L.lane.y, text);
    f.dx = (Math.random() - 0.5) * 8; f.dy = -12; // its lane is its lane: a short drift, never up into the bar or the tag
    return true;
  }

  /** Live settings: which numbers show (gold always does) and Reduce motion. */
  setGfx(numbers: DamageNumbers, reduceMotion: boolean, rich = true): void {
    this.numbers = numbers;
    this.calm = reduceMotion;
    if (rich !== this.rich) {
      this.rich = rich;
      this.root.classList.toggle('sk-flat', !rich);
      for (const f of this.fl) if (rich) f.el.dataset.t = f.text; else delete f.el.dataset.t;
    }
    if (!showsNumber(numbers, 'damage') && this.fl[0].on) this.off(this.fl[0]);
    if (!showsNumber(numbers, 'crit')) for (const f of [this.fl[1], this.fl[2]]) if (f.on) this.off(f);
  }

  setLayout(L: FeelLayout): void {
    if (!!L.plateInline !== this.plateEl.classList.contains('sk-inline')) { this.plateEl.classList.toggle('sk-inline', !!L.plateInline); this.plateW = 0; }
    this.L = L;
    const s = this.lane.style, b = this.laneBox, l = L.lane;
    if (b[0] !== l.x || b[1] !== l.y || b[2] !== l.w || b[3] !== l.h) { // style writes only when the lane moved
      b[0] = l.x; b[1] = l.y; b[2] = l.w; b[3] = l.h;
      s.left = `${l.x}px`; s.top = `${l.y}px`; s.width = `${l.w}px`; s.height = `${l.h}px`;
    }
    this.root.style.setProperty('--sk-accent', L.accent);
    const f = String(Math.round((L.scale ?? 1) * 100) / 100);
    if (this.root.style.getPropertyValue('--sk-f') !== f) this.root.style.setProperty('--sk-f', f);
  }

  /** A new enemy: the rolling total restarts from 0 on its next hit. */
  resetEnemy(): void {
    this.total = 0; this.shown = 0; this.dying = false; this.fadeHold = 0;
    const f = this.fl[0];
    if (f.on) this.off(f);
  }
  /** The enemy died: keep the final total up for a beat, then fade it. */
  enemyDied(): void { this.dying = true; this.fadeHold = 0.45; }

  addDamage(amount: number, tap: boolean): void {
    if (!(amount > 0)) return;
    this.total += amount;
    this.dying = false;
    if (!showsNumber(this.numbers, 'damage')) return;
    const f = this.fl[0];
    if (!f.on) { f.on = true; f.el.hidden = false; f.t = 0; f.life = 1e9; f.text = ''; }
    if (tap && !this.calm) this.pop = 0;
  }

  crit(amount: number): void {
    if (!this.L || !showsNumber(this.numbers, 'crit')) return;
    // reuse the older of the two crit nodes; they take alternate slots (offset in x AND y) so two never share a spot
    const a = this.fl[1], b = this.fl[2];
    const f = !a.on ? a : !b.on ? b : a.t >= b.t ? a : b;
    const L = this.L, slot = (this.critSlot = 1 - this.critSlot);
    const text = this.fmt(amount);
    if (f.text !== text) { f.text = text; f.num.textContent = text; if (this.rich) f.el.dataset.t = text; f.w = 0; }
    f.on = true; f.el.hidden = false; f.t = 0; f.life = 0.95; f.dx = 0; f.dy = 0;
    if (!f.w) f.w = 60 + text.length * 20; // CRIT label + ~0.62em per glyph at 32 px: an over-estimate, and no forced layout
    const half = f.w * 0.55 + 4; // the pop peaks at 1.1x
    const sc = L.scale ?? 1; // the slots grow with the text (desktop crits are ~3x): two crits never share a spot
    f.x = clamp(L.enemyX - L.lane.x + (slot ? 34 : -34) * sc, half * sc, L.lane.w - half * sc);
    f.y = clamp(Math.max(L.enemyY + (slot ? 40 : 2) * sc, L.numTop !== undefined ? L.numTop + 58 * sc : -Infinity) - L.lane.y, 20, L.lane.h - 20); // under the small-number lanes (the upper body), never on the bar (D14)
    f.tx = NaN;
  }

  /** Overlay-local spawn point. Gold from kills in quick succession rolls into one floater instead of piling up. */
  gold(amount: number, x: number, y: number): void {
    if (!this.L) return;
    for (let i = 3; i < 6; i++) {
      const g = this.fl[i];
      if (g.on && g.t < 0.3) { this.goldSum[i - 3] += amount; g.t = Math.min(g.t, 0.12); this.setText(g, `+${this.fmt(this.goldSum[i - 3])}`); return; }
    }
    let f: Floater | null = null, n = 3;
    for (let i = 3; i < 6; i++) if (!this.fl[i].on) { f = this.fl[i]; n = i; break; }
    if (!f) { f = this.fl[3]; for (let i = 4; i < 6; i++) if (this.fl[i].t > f.t) { f = this.fl[i]; n = i; } }
    this.goldSum[n - 3] = amount;
    this.start(f, 0.95, x - this.L.lane.x + (Math.random() - 0.5) * 30, y - this.L.lane.y, `+${this.fmt(amount)}`);
    f.dx = this.L.goldDx * 58; f.dy = this.L.goldDy * 58;
  }
  private goldSum = [0, 0, 0]; private hurtN = 0;
  /** A number or word over a unit the enemy hit ('-12%', or 'PARRY'): always shown (it is damage taken, not the damage numbers setting). */
  hurt(text: string, x: number, y: number, tone: 'hurt' | 'parry' | 'heal' = 'hurt'): void {
    if (!this.L) return;
    let f = this.fl[6];
    if (f.on) { const g = this.fl[7]; f = !g.on || g.t > f.t ? g : f; }
    f.el.dataset.tone = tone;
    // every other one a row up (or, with no room above, a column left): two hits on nearby heads never print on each other
    const s = this.L.scale ?? 1, alt = (this.hurtN++ & 1) === 1, ly = y - this.L.lane.y, up = alt && ly - 32 * s >= 14;
    this.start(f, 0.9, x - this.L.lane.x + (Math.random() - 0.5) * 10 - (alt && !up ? 60 * s : 0), Math.max(12, up ? ly - 32 * s : ly), text);
    f.dx = -18; f.dy = -34;
  }

  banner(text: string): void {
    if (!this.L) return;
    if (this.bannerEl.textContent !== text) { this.bannerEl.textContent = text; this.bannerW = 0; }
    this.bannerEl.hidden = false;
    this.bannerEl.style.opacity = '0';
    this.bannerT = 0;
  }

  plate(show: boolean, name = '', tag = ''): void {
    if (show) {
      if (this.plateName.textContent !== name) { this.plateName.textContent = name; this.plateW = 0; }
      if (this.plateTag.textContent !== tag) { this.plateTag.textContent = tag; this.plateW = 0; }
      if (this.plateState === 'off' || this.plateState === 'out') { this.plateState = 'in'; this.plateEl.hidden = false; this.plateW = 0; }
    } else if (this.plateState === 'in' || this.plateState === 'on') this.plateState = 'out';
  }
  private guardianUp(): boolean { return this.plateState === 'in' || this.plateState === 'on'; }
  private setText(f: Floater, text: string): void {
    if (f.text !== text) { f.text = text; f.num.textContent = text; if (this.rich) f.el.dataset.t = text; }
  }
  /** A heal ('+1 HP · Bubbles'): its own two floaters on its own lane by the party HP, left-aligned, the second a row lower. */
  private healN = 0;
  heal(text: string): void {
    const L = this.L;
    if (!L) return;
    const i = 11 + (this.healN++ & 1), f = this.fl[i], s = L.scale ?? 1;
    f.el.dataset.tone = 'heal'; f.el.dataset.align = 'left';
    this.start(f, 1.1, (L.healX ?? 10) - L.lane.x, Math.max(12, (L.healY ?? L.lane.y + 16) - L.lane.y + (i - 11) * 20 * s), text);
    f.dy = -8;
  }
  private start(f: Floater, life: number, x: number, y: number, text: string): void {
    f.on = true; f.el.hidden = false; f.t = 0; f.life = life; f.x = x; f.y = y; f.dx = 0; f.dy = 0;
    this.setText(f, text);
  }
  private off(f: Floater): void { f.on = false; f.el.hidden = true; f.tx = NaN; f.to = -1; }
  private put(f: Floater, x: number, y: number, s: number, o: number, align: 'center' | 'left' | 'right' = 'center'): void {
    const el = f.el;
    if (x !== f.tx || y !== f.ty || s !== f.ts) {
      f.tx = x; f.ty = y; f.ts = s;
      el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(${align === 'right' ? -100 : align === 'left' ? 0 : -50}%,-50%) scale(${s.toFixed(3)})`;
    }
    if (o !== f.to) { f.to = o; el.style.opacity = o.toFixed(3); }
  }

  update(dt: number): void {
    const L = this.L;
    if (!L) return;
    const lx = L.lane.x, ly = L.lane.y;
    // rolling total: counts up toward the real sum, never respawns
    const f0 = this.fl[0];
    if (f0.on) {
      f0.t += dt;
      this.shown += (this.total - this.shown) * Math.min(1, dt * 16);
      if (this.total - this.shown < this.total * 0.004) this.shown = this.total;
      // The count-up repaints the number's layer: ~20 text updates a second read as smooth and cost a third of 60
      this.textT += dt;
      if (this.textT >= 0.05 || this.shown === this.total) { this.textT = 0; this.setText(f0, this.fmt(this.shown)); }
      this.pop = Math.min(1, this.pop + dt / 0.13);
      let o = clamp01(f0.t / 0.08);
      if (this.dying) {
        this.fadeHold -= dt;
        if (this.fadeHold < 0) o *= clamp01(1 + this.fadeHold / 0.4);
        if (this.fadeHold < -0.4) { this.off(f0); this.shown = 0; this.total = 0; }
      }
      if (f0.on) {
        // A Guardian's plate owns the row above it: the total sits beside the ring (right-aligned to its left edge) instead.
        const g = this.guardianUp() && L.ringR > 0, left = !g && !!L.totalLeft, right = g || !!L.totalRight;
        const x = g ? Math.max(70, L.enemyX - L.ringR - 10) - lx : L.totalX - lx;
        const y = (g ? Math.max(L.lane.y + 16, L.enemyY - L.ringR * 0.5) : L.totalY) - ly; // never above the lane (the HUD)
        const ew = (f0.text.length * 16.5 + 10) * (L.scale ?? 1) * 1.16, lw = L.lane.w; // ~0.62 em per glyph at 26 px, at the pop's peak
        const cx = right ? Math.max(ew + 2, x) : left ? Math.min(lw - ew - 2, x) : Math.max(ew / 2 + 2, Math.min(lw - ew / 2 - 2, x));
        const tr = right ? '100% 50%' : left ? '0% 50%' : '50% 50%';
        if (f0.el.style.transformOrigin !== tr) { f0.el.style.transformOrigin = tr; f0.tx = NaN; }
        this.put(f0, cx, y, 1 + 0.16 * (1 - this.pop), o, right ? 'right' : left ? 'left' : 'center');
      }
    }
    for (let i = 1; i < this.fl.length; i++) {
      const f = this.fl[i];
      if (!f.on) continue;
      f.t += dt;
      const k = f.t / f.life;
      if (k >= 1) { this.off(f); continue; }
      if (f.kind === 'crit') {
        const pk = clamp01(f.t / 0.16);
        const sc = this.calm ? 1 : 1 + 0.3 * (1 - easeOutBack(pk));
        const rise = f.t > 0.5 ? (f.t - 0.5) * 36 : 0;
        const o = f.t > 0.62 ? clamp01(1 - (f.t - 0.62) / 0.33) : this.calm ? clamp01(f.t / 0.1) : 1;
        this.put(f, f.x, Math.max(18, f.y - rise), sc, o);
      } else {
        const m = k * k * (2 - k); // eases out, so the number lingers where the player looks
        const w = L.lane.w, h = L.lane.h;
        const x = Math.max(24, Math.min(w - 24, f.x + f.dx * m)), y = Math.max(12, Math.min(h - 12, f.y + f.dy * m - (1 - k) * 14));
        const sc = this.calm ? 0.94 : 0.84 + 0.2 * Math.sin(Math.min(1, k * 4) * Math.PI * 0.5);
        this.put(f, f.el.dataset.align === 'left' ? Math.max(4, f.x) : x, y, sc, k > 0.62 ? clamp01(1 - (k - 0.62) / 0.38) : clamp01(k * 10), f.el.dataset.align === 'left' ? 'left' : 'center');
      }
    }
    if (this.bannerT !== -1) {
      this.bannerT += dt;
      const t = this.bannerT, o = t < 0.14 ? t / 0.14 : t > 1.15 ? clamp01(1 - (t - 1.15) / 0.3) : 1;
      const el = this.bannerEl;
      const x = L.bannerX - (this.calm ? 0 : (1 - clamp01(t / 0.2)) * 16);
      if (!this.bannerW) this.bannerW = 26 + (el.textContent ?? '').length * 9.5; // estimated: no forced layout per floor
      // a narrow phone with a Guardian plate up: the banner takes the row under the plate instead of touching it
      const pl = this.plateState !== 'off' ? this.plateLeft() : Infinity;
      const y = L.bannerX + this.bannerW + 8 > pl && L.plateY + this.plateH > L.bannerY ? L.plateY + this.plateH + 6 : L.bannerY; // a plate up in the HUD strip leaves the row free
      el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
      el.style.opacity = o.toFixed(3);
      if (t > 1.45) { this.bannerT = -1; el.hidden = true; }
    }
    this.updatePlate(dt);
    if (this.calls.length) this.updateCalls(dt);
  }
  private updatePlate(dt: number): void {
    const L = this.L;
    if (!L) return;
    if (this.plateState !== 'off') {
      const el = this.plateEl;
      if (this.plateState === 'in') { this.plateK = Math.min(1, this.plateK + dt / 0.28); if (this.plateK >= 1) this.plateState = 'on'; }
      else if (this.plateState === 'out') { this.plateK = Math.max(0, this.plateK - dt / 0.12); if (this.plateK <= 0) { this.plateState = 'off'; el.hidden = true; } }
      if (this.plateState !== 'off') {
        const k = this.plateK;
        const x = this.plateLeft();
        el.style.transform = `translate3d(${x.toFixed(1)}px,${(L.plateY - (this.calm ? 0 : (1 - k) * 10)).toFixed(1)}px,0)`;
        el.style.opacity = k.toFixed(3);
      }
    }
  }

  private plateLeft(): number {
    const L = this.L;
    if (!L) return 0;
    if (!this.plateW) { this.plateW = this.plateEl.offsetWidth; this.plateH = this.plateEl.offsetHeight; }
    return Math.max(8, Math.min(L.width - 8, L.plateX) - this.plateW);
  }

  destroy(): void { this.root.remove(); }
}
