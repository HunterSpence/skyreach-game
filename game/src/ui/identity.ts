/**
 * Identity UI (slice-identity): portraits, titles, name colours and rank / season frames, the building blocks every social surface uses
 * (chat, player card, leaderboard rows + podium, clan members, the Arena and the duel), plus the Titles & Portraits screen and the HUD
 * profile chip. Data rules live in core/identity.ts + core/achievements.ts; this file only draws.
 *
 * Merge contract (the shell): `setIdentitySource(() => IdentityCtx)` once at boot (GearState metrics + trophies, roster allies + pets);
 * `mountProfileChip()` where the HUD wants it; the Arena feeds the PvP record itself (setPvpRecord) on every sync.
 * Frames are CSS (layered gradient rings, a transform-only sweep, a few fixed sparks); every animation stops under reduced motion.
 * Host strings only ever go in through text nodes.
 */
import './identity.css';
import { fetchManifest } from '../app/assets';
import { failText, getSocial } from '../app/social-client';
import type { Fail } from '../app/social-client';
import { TITLE_FAMILIES, TITLE_TIERS, titleViews } from '../core/achievements';
import type { IdentityCtx, PvpRecord } from '../core/achievements';
import {
  CLASS_PORTRAITS, FRAME_NAME, NAME_COLOR_DEFS, colorsUnlocked, frameFor, nameColorOf, portraitById, portraitList, portraitSprite, portraitsUnlocked,
  seasonFrameName, seasonFrameOf, titleOf,
} from '../core/identity';
import type { FrameKey, Ident } from '../core/identity';
import { hueOf } from '../app/chat-client';
import { h, setShown, setText } from './dom';

export type { FrameKey, Ident, IdentityCtx };
export { frameFor };

export const IDENT_TID = {
  screen: 'identity-screen', open: 'identity-open', close: 'identity-close', tab: (t: string): string => `identity-tab-${t}`, item: 'identity-item', preview: 'identity-preview',
  msg: 'identity-msg', chip: 'profile-chip', portrait: 'id-portrait', title: 'id-title', plate: 'id-plate', frame: 'id-frame', vs: 'duel-vs', lineup: 'id-lineup',
} as const;

// ---------- the identity source (what is unlocked) ----------
let source: () => IdentityCtx = () => ({ metrics: {}, trophies: {}, allies: [], pets: [] });
let pvpRecord: PvpRecord | null = null;
/** The shell: how to read the player's progress (GearState.metrics / trophies, roster allies / pets, the current class). */
export function setIdentitySource(fn: () => IdentityCtx): void { source = fn; }
/** The Arena: the latest PvP record from the host (peak, best streak, season awards). */
export function setPvpRecord(r: PvpRecord | null): void { pvpRecord = r; }
const ctxNow = (): IdentityCtx => { const c = source(); return { ...c, pvp: c.pvp ?? pvpRecord }; };

// ---------- sprites: head-and-shoulders crops of the manifest art ----------
interface Sprite { url: string; frames: number }
const sprites: Record<string, Sprite> = {};
let spritesLoading = false, spritesLoaded = false;
const spriteCbs = new Set<() => void>();
/** Crops asked for before the manifest arrived: applied once it does (so a surface that never re-renders still gets its art). */
let late: { el: HTMLElement; sprite: string; z: number; done?: () => void }[] = [];
export const spriteCount = (): number => Object.keys(sprites).length;
export function loadSprites(cb?: () => void): void {
  if (cb) spriteCbs.add(cb);
  if (spritesLoading) return;
  spritesLoading = true;
  fetchManifest().then((m) => {
    for (const [k, a] of Object.entries(m.sprites)) if (a && /^[\w./-]+$/.test(a.file)) sprites[k] = { url: `/assets/${a.file}`, frames: Math.max(1, a.frames?.count ?? 1) };
    spritesLoaded = true;
    const q = late; late = [];
    for (const x of q) if (cropArt(x.el, x.sprite, x.z)) x.done?.();
    if (spriteCount()) for (const f of spriteCbs) f();
  }).catch(() => undefined);
}
/** Crop the first frame of a sprite sheet (frames side by side) to its upper part, zoomed `z` times. False when there is no such art. */
export function cropArt(el: HTMLElement, spriteId: string | null | undefined, z: number, done?: () => void): boolean {
  const sp = spriteId && Object.hasOwn(sprites, spriteId) ? sprites[spriteId] : null;
  if (!sp) { if (spriteId && !spritesLoaded) { late.push({ el, sprite: spriteId, z, done }); loadSprites(); } return false; } // queued until the manifest arrives
  el.style.backgroundImage = `url("${sp.url}")`;
  el.style.backgroundSize = `${sp.frames * z * 100}% ${z * 100}%`;
  el.style.backgroundPosition = `${((100 * (z - 1)) / (2 * (sp.frames * z - 1))).toFixed(1)}% 4%`; // frame 0, centred sideways, top-aligned
  return true;
}
const hue = (s: string): number => { let x = 2166136261; for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619) >>> 0; return x % 360; };

/** A round portrait: the art crop, or a procedural silhouette tinted per id when the art is missing. `id` is a portrait id (or null:
 *  the class portrait of `classId`). Pass `sprite` to draw a raw sprite key instead (lineups: crew ids, pets). */
export function portraitEl(id: string | null | undefined, o: { classId?: string | null; size?: number; label?: string; sprite?: string | null; cls?: string; seed?: string } = {}): HTMLElement {
  loadSprites();
  const sprite = o.sprite !== undefined ? o.sprite : portraitSprite(id, o.classId) ?? 'climber'; // N7: no portrait and no class known (chat rows): the Climber's art, never a blank silhouette
  const def = portraitById(id);
  const p = h('span', { class: `idp${o.cls ? ` ${o.cls}` : ''}`, role: 'img', tid: IDENT_TID.portrait, 'aria-label': o.label ?? def?.name ?? 'portrait', 'data-portrait': id ?? null, 'data-kind': def?.kind ?? null });
  if (o.size) p.style.setProperty('--ps', `${o.size}px`);
  if (!cropArt(p, sprite, def?.kind === 'boss' ? 1.6 : 2, () => p.classList.remove('is-sil'))) { p.classList.add('is-sil'); p.style.setProperty('--sh', String(o.seed !== undefined ? hueOf(o.seed) : hue(id ?? sprite ?? 'x'))); }
  return p;
}

/** The equipped title as one line in its tier's look, or null (none set, or an id this client does not know). */
export function titleEl(ident: Ident | null | undefined, cls = ''): HTMLElement | null {
  const t = titleOf(ident);
  return t ? h('span', { class: `idt${cls ? ` ${cls}` : ''}`, tid: IDENT_TID.title, 'data-tier': TITLE_TIERS[t.tier].id, title: t.name }, t.name) : null;
}
/** Colour a name element by the equipped name colour (no-op without one). */
export function paintName(el: HTMLElement, ident: Ident | null | undefined): void {
  const c = nameColorOf(ident);
  if (c) { el.style.color = c; el.dataset.ncolor = ident!.nameColorId!; } else { el.style.removeProperty('color'); delete el.dataset.ncolor; }
}

// ---------- frames ----------
const NS = 'http://www.w3.org/2000/svg';
let crestN = 0;
/** The Zenith crest: a small crown on spread wings (original), drawn beside a name or above a #1 rank, never over text or portraits. */
export function crestSvg(w = 30): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 40 16'); s.setAttribute('width', String(w)); s.setAttribute('height', String(Math.round((w * 16) / 40))); s.setAttribute('aria-hidden', 'true');
  s.classList.add('idf-crest');
  const p = (d: string, fill: string): void => { const e = document.createElementNS(NS, 'path'); e.setAttribute('d', d); e.setAttribute('fill', fill); s.append(e); };
  const gid = `idf-gold-${++crestN}`; // one gradient per crest: ids stay unique in the page
  p('M14 11 C10 4 4 3 0 5 C3 6 4 8 5 10 C7 9 10 10 12 12 Z M26 11 C30 4 36 3 40 5 C37 6 36 8 35 10 C33 9 30 10 28 12 Z', `url(#${gid})`);
  p('M14 13 L13 5 L17 8 L20 2 L23 8 L27 5 L26 13 Z', '#ffe08a');
  p('M14 13.6 H26 V15.4 H14 Z', '#d99a1e');
  const defs = document.createElementNS(NS, 'defs'), g = document.createElementNS(NS, 'linearGradient');
  g.id = gid; g.setAttribute('x1', '0'); g.setAttribute('x2', '0'); g.setAttribute('y1', '0'); g.setAttribute('y2', '1');
  for (const [o, c] of [['0', '#fff3c0'], ['1', '#e0a21f']]) { const st = document.createElementNS(NS, 'stop'); st.setAttribute('offset', o); st.setAttribute('stop-color', c); g.append(st); }
  defs.append(g); s.prepend(defs);
  return s;
}
// The top 3 and the two highest season tiers carry a glint sweep; Zenith, Emberbronze and Apex add a few fixed sparks.
const SWEEP: ReadonlySet<FrameKey> = new Set(['zenith', 'moonsilver', 'emberbronze', 'skyborn', 'apex']);
const SPARKS: Partial<Record<FrameKey, number>> = { zenith: 4, emberbronze: 3, apex: 3 };
/** Draw (or clear) a frame on `host`: a ring along its edge (inside its box, so nothing outside is covered), plus the tier's motion.
 *  Idempotent: calling it again with another key swaps the frame. */
export function setFrame(host: HTMLElement, key: FrameKey): void {
  if ((host.dataset.frame ?? 'none') === key && (key === 'none' || host.querySelector(':scope > .idf'))) return;
  host.querySelector(':scope > .idf')?.remove();
  if (key === 'none') { delete host.dataset.frame; return; }
  host.dataset.frame = key;
  host.classList.add('idf-host');
  const f = h('span', { class: 'idf', 'aria-hidden': 'true', tid: IDENT_TID.frame, 'data-frame': key, title: FRAME_NAME[key] }, h('i', { class: 'idf-ring' }), SWEEP.has(key) ? h('i', { class: 'idf-sweep' }) : null,
    ...Array.from({ length: SPARKS[key] ?? 0 }, (_, i) => h('i', { class: `idf-spark k${i}` })));
  host.append(f);
}

// ---------- name plate: portrait + name (+ crest) + title, framed ----------
/** crest: the Zenith crest beside the name (default: when the plate's own frame is Zenith; pass true when the frame is on a parent banner). */
export interface PlateOpts { name: string; ident?: Ident | null; classId?: string | null; frame?: FrameKey; size?: 'sm' | 'md' | 'lg'; sub?: string | Node | null; tid?: string; nameTid?: string; right?: boolean; crest?: boolean; portrait?: boolean }
export function namePlate(o: PlateOpts): HTMLElement {
  const frame = o.frame ?? 'none';
  const nm = h('span', { class: 'idn-name', tid: o.nameTid }, (o.crest ?? frame === 'zenith') ? crestSvg(o.size === 'lg' ? 30 : 22) : null, h('span', { class: 'idn-nm' }, o.name));
  paintName(nm.lastChild as HTMLElement, o.ident);
  const el = h('div', { class: `idn s-${o.size ?? 'md'}${o.right ? ' is-right' : ''}`, tid: o.tid ?? IDENT_TID.plate },
    o.portrait === false ? null : portraitEl(o.ident?.portraitId, { classId: o.classId, label: `${o.name}'s portrait` }),
    h('span', { class: 'idn-text' }, nm, titleEl(o.ident), o.sub ? h('span', { class: 'idn-sub' }, o.sub) : null));
  setFrame(el, frame);
  return el;
}
/** A horizontal team strip: the lead portrait (their chosen one, else their class), then the crew, overlapped. */
export function lineupEl(lead: { ident?: Ident | null; classId?: string | null }, crew: readonly (string | null)[], size = 30): HTMLElement {
  return h('span', { class: 'idl', tid: IDENT_TID.lineup, style: `--ls:${size}px` },
    portraitEl(lead.ident?.portraitId, { classId: lead.classId, cls: 'is-lead' }),
    ...crew.slice(0, 3).map((id) => portraitEl(null, { sprite: id, label: id ?? 'empty slot' })));
}

// ---------- the Titles & Portraits screen ----------
type Tab = 'portraits' | 'titles' | 'colours' | 'frames';
const TABS: [Tab, string][] = [['portraits', 'Portraits'], ['titles', 'Titles'], ['colours', 'Colours'], ['frames', 'Frames']];
let openScreen: { close(): void } | null = null;
/** Open the Titles & Portraits screen over everything. Locked items show how to earn them; tapping an unlocked one equips it on the host. */
export function openIdentityScreen(start: Tab = 'portraits'): { close(): void } {
  openScreen?.close();
  const store = getSocial();
  if (store.state.status === 'loading') void store.refresh();
  let tab: Tab = start, busy = false, note = '';
  const tabs = TABS.map(([t, label]) => h('button', { class: 'ids-tab', type: 'button', role: 'tab', tid: IDENT_TID.tab(t), onClick: () => { tab = t; render(); } }, label));
  const preview = h('div', { class: 'ids-preview', tid: IDENT_TID.preview });
  const msg = h('p', { class: 'ids-msg', role: 'status', tid: IDENT_TID.msg });
  const body = h('div', { class: 'ids-body' });
  const close = (): void => { modal.remove(); document.removeEventListener('keydown', onKey); unsub(); if (openScreen === handle) openScreen = null; };
  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') close(); };
  const sheet = h('div', { class: 'ids', role: 'dialog', 'aria-label': 'Titles and portraits', tid: IDENT_TID.screen },
    h('div', { class: 'ids-head' }, h('h3', {}, 'Titles & Portraits'), h('button', { class: 'ids-x', type: 'button', 'aria-label': 'Close', tid: IDENT_TID.close, onClick: () => close() }, '×')),
    preview, h('div', { class: 'ids-tabs', role: 'tablist' }, ...tabs), msg, body);
  const modal = h('div', { class: 'ids-modal' }, sheet);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(modal);
  const handle = { close };
  openScreen = handle;

  const mine = (): Ident => ({ portraitId: null, titleId: null, nameColorId: null, seasonFrameId: null, ...(store.state.profile?.ident ?? {}) });
  const canSave = (): boolean => !!store.state.profile && store.state.status !== 'unauth' && store.state.status !== 'off';
  async function equip(patch: Partial<Ident>, label: string): Promise<void> {
    if (busy) return;
    if (!canSave()) { note = 'Equipping works on the shared Skyreach link.'; return render(); }
    busy = true; note = 'Saving…'; render();
    const r = await store.setIdentity(patch);
    busy = false; note = r.ok ? `${label} equipped.` : failText(r as Fail);
    render();
  }
  const item = (o: { key: string; on: boolean; locked: boolean; label: string; how: string; art: Node | null; onPick: () => void; progress?: [number, number] | null; extra?: string }): HTMLElement => {
    const b = h('button', { class: `ids-item${o.locked ? ' is-locked' : ''}`, type: 'button', tid: IDENT_TID.item, 'data-key': o.key, 'aria-pressed': String(o.on), 'aria-disabled': o.locked ? 'true' : null, title: o.how },
      o.art, o.label ? h('span', { class: 'ids-lab' }, o.label) : null, o.locked ? h('span', { class: 'ids-how' }, o.how) : o.extra ? h('span', { class: 'ids-how' }, o.extra) : null,
      o.locked && o.progress ? h('span', { class: 'ids-bar', style: `--p:${Math.min(1, o.progress[0] / Math.max(1, o.progress[1])).toFixed(3)}` }) : null);
    b.addEventListener('click', () => { if (!o.locked && !o.on) o.onPick(); });
    return b;
  };
  function render(): void {
    const c = ctxNow(), me = mine(), p = store.state.profile;
    tabs.forEach((b, i) => b.setAttribute('aria-selected', String(TABS[i][0] === tab)));
    preview.replaceChildren(namePlate({ name: p?.displayName ?? 'You', ident: me, classId: c.classId ?? null, frame: frameFor({ seasonFrameId: me.seasonFrameId }), size: 'lg' }));
    setText(msg, note); setShown(msg, !!note);
    const kids: (Node | null)[] = [];
    if (tab === 'portraits') {
      const have = new Set(portraitsUnlocked(c));
      for (const kind of ['class', 'ally', 'pet', 'boss'] as const) {
        const list = portraitList().filter((x) => x.kind === kind);
        if (!list.length) continue;
        kids.push(h('h4', { class: 'ids-sec' }, { class: 'Climber classes', ally: 'Allies', pet: 'Pets', boss: 'Guardians you have beaten' }[kind]),
          h('div', { class: 'ids-grid' }, ...list.map((x) => item({ key: x.id, on: me.portraitId === x.id || (!me.portraitId && kind === 'class' && c.classId === x.id.slice(6)), locked: !have.has(x.id), label: x.name, how: x.how,
            art: portraitEl(x.id, { size: 52 }), onPick: () => void equip({ portraitId: x.id }, 'Portrait') }))));
      }
    } else if (tab === 'titles') {
      const views = titleViews(c);
      kids.push(h('div', { class: 'ids-list' }, item({ key: 'none', on: !me.titleId, locked: false, label: 'No title', how: '', art: null, onPick: () => void equip({ titleId: null }, 'No title') })));
      for (const f of TITLE_FAMILIES) {
        const vs = views.filter((v) => v.def.family === f.id);
        if (!vs.length) continue;
        kids.push(h('h4', { class: 'ids-sec' }, `${f.name} · ${vs.filter((v) => v.unlocked).length}/${vs.length}`),
          h('div', { class: 'ids-list' }, ...vs.map((v) => item({ key: v.def.id, on: me.titleId === v.def.id, locked: !v.unlocked, label: '', how: `${TITLE_TIERS[v.def.tier].name} · ${v.def.how}`, extra: `${TITLE_TIERS[v.def.tier].name} · ${v.def.how}`,
            art: h('span', { class: 'idt', 'data-tier': TITLE_TIERS[v.def.tier].id }, v.def.name), progress: v.have !== null && v.target !== null ? [v.have, v.target] : null,
            onPick: () => void equip({ titleId: v.def.id }, 'Title') }))));
      }
    } else if (tab === 'colours') {
      const have = new Set(colorsUnlocked(c));
      kids.push(h('div', { class: 'ids-grid' }, item({ key: 'none', on: !me.nameColorId, locked: false, label: 'Your own hue', how: '', art: h('span', { class: 'ids-sw is-auto' }), onPick: () => void equip({ nameColorId: null }, 'Name colour') }),
        ...NAME_COLOR_DEFS.map((x) => item({ key: x.id, on: me.nameColorId === x.id, locked: !have.has(x.id), label: x.name, how: x.how, art: h('span', { class: 'ids-sw', style: `background:${x.color}` }), onPick: () => void equip({ nameColorId: x.id }, 'Name colour') }))));
    } else {
      const owned = p?.seasonFrames ?? [];
      kids.push(h('p', { class: 'ids-note' }, 'Rank frames follow your place on each board: #1 Zenith, #2 Moonsilver, #3 Emberbronze, top 10 Skysteel. Season frames are yours to keep.'),
        h('div', { class: 'ids-grid ids-frames' }, ...(['zenith', 'moonsilver', 'emberbronze', 'skysteel'] as const).map((k, i) => {
          const sw = h('span', { class: 'ids-fsw' }); setFrame(sw, k);
          return item({ key: k, on: false, locked: true, label: FRAME_NAME[k], how: i < 3 ? `Hold #${i + 1} on a board` : 'Hold a top-10 place', art: sw, onPick: () => undefined });
        })),
        h('h4', { class: 'ids-sec' }, 'Season frames'),
        h('div', { class: 'ids-grid ids-frames' }, item({ key: 'none', on: !me.seasonFrameId, locked: false, label: 'None', how: '', art: h('span', { class: 'ids-fsw' }), onPick: () => void equip({ seasonFrameId: null }, 'Frame') }),
          ...(owned.length ? owned : []).map((id) => { const sw = h('span', { class: 'ids-fsw' }); setFrame(sw, seasonFrameOf(id)?.tier ?? 'none');
            return item({ key: id, on: me.seasonFrameId === id, locked: false, label: seasonFrameName(id), how: '', art: sw, onPick: () => void equip({ seasonFrameId: id }, 'Frame') }); })),
        owned.length ? null : h('p', { class: 'ids-note' }, 'Reach Gale (1,100), Tempest (1,250) or Skyborn (1,400) duel rating in a 4-week PvP season to keep its frame.'));
    }
    body.replaceChildren(...kids.filter((k): k is Node => !!k));
  }
  const unsub = store.on(render);
  render();
  return handle;
}

// ---------- the HUD profile chip ----------
/** A small chip: your portrait, name and title; tap opens Titles & Portraits. The shell (panels2) places `el` in the HUD. */
export function mountProfileChip(): { el: HTMLElement; refresh(): void } {
  const store = getSocial();
  if (!store.state.profile) void store.refresh();
  const el = h('button', { class: 'idc', type: 'button', tid: IDENT_TID.chip, 'aria-label': 'Your profile: titles and portraits', onClick: () => openIdentityScreen() });
  let sig = '';
  const refresh = (): void => {
    const p = store.state.profile, c = source(), s = JSON.stringify([p?.displayName, p?.tag, p?.ident, c.classId, spriteCount()]);
    if (s === sig) return;
    sig = s;
    const nm = h('span', { class: 'idc-name' }, p?.displayName ?? 'You');
    paintName(nm, p?.ident);
    el.replaceChildren(portraitEl(p?.ident?.portraitId, { classId: c.classId ?? CLASS_PORTRAITS[0][0], size: 28 }), h('span', { class: 'idc-text' }, nm, titleEl(p?.ident)));
    setFrame(el, frameFor({ seasonFrameId: p?.ident?.seasonFrameId }));
  };
  store.on(refresh);
  loadSprites(refresh);
  refresh();
  return { el, refresh };
}
