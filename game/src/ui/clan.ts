/** Social building blocks shared by the Ranks and Chat panels: the display-name editor and the "My Clan" panel.
 *  All state lives in the shared SocialStore (app/social-client.ts); every string from the host is shown through textContent. */
import './clan.css';
import {
  CARD_TID, CLAN_TID, EMBLEM, EMBLEM_PALETTE, EMBLEM_TID, GIFT_TID, classLabel, clanNameProblem, defaultEmblem, emblemSpecOk, failText, getSocial, isHex, profileProblem, randomEmblem, tagProblem, tagged, timeLeft,
} from '../app/social-client';
import type { ClanInfo, Emblem, EmblemSpec, Fail, Gift, Out, PlayerInfo, SocialStore } from '../app/social-client';
import { h, setShown, setText } from './dom';
import { crestSvg, cropArt, frameFor, loadSprites, paintName, portraitEl, setFrame, spriteCount, titleEl } from './identity';

export { CARD_TID, CLAN_TID, EMBLEM_TID, GIFT_TID };

const bad = (error: string): Fail => ({ ok: false, reason: 'rejected', error });
const ROLE_LABEL = { owner: 'Owner', officer: 'Officer', member: 'Member' } as const;

// ---------- emblem rendering: inline SVG from a design spec (no innerHTML), or the uploaded image ----------
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag: string, attrs: Record<string, string> = {}, ...kids: SVGElement[]): SVGElement => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
};
const SHAPE_D: Record<string, string> = {
  shield: 'M50 4 L90 16 V50 C90 74 72 90 50 98 C28 90 10 74 10 50 V16 Z', round: 'M50 4 a46 46 0 1 0 0.01 0 Z', hex: 'M50 4 L90 27 V73 L50 96 L10 73 V27 Z', diamond: 'M50 3 L92 50 L50 97 L8 50 Z',
  banner: 'M14 4 H86 V80 L50 96 L14 80 Z', kite: 'M50 3 L88 38 L50 97 L12 38 Z', octagon: 'M32 4 H68 L96 32 V68 L68 96 H32 L4 68 V32 Z', crest: 'M12 8 Q50 22 88 8 V52 C88 76 70 90 50 98 C30 90 12 76 12 52 Z',
};
// Original glyphs on a 24 x 24 grid.
const GLYPH: Record<string, string> = {
  wings: 'M12 9 C10 5 5 4 1 7 C3 8 4 10 4 13 C6 12 8 13 9 15 C10 13 11 12 12 12 Z M12 9 C14 5 19 4 23 7 C21 8 20 10 20 13 C18 12 16 13 15 15 C14 13 13 12 12 12 Z M10.5 14 H13.5 L12 22 Z',
  dragon: 'M2 19 L7 8 L10 10 L14 5 L22 5 L19 9 L22 12 L16 13 L14 19 L9 16 L5 21 Z',
  sword: 'M12 1 L14.2 4 V15 H9.8 V4 Z M6 15 H18 V17.2 H6 Z M11 17 H13 V21 H11 Z M12 20.2 a1.9 1.9 0 1 0 0.01 0 Z',
  crown: 'M3 18 L2 7 L8 12 L12 4 L16 12 L22 7 L21 18 Z M3 19.5 H21 V22 H3 Z',
  flame: 'M12 1 C13 6 19 9 19 15 C19 19 16 22 12 22 C8 22 5 19 5 15 C5 12 7 10 8 8 C9 10 10 10 10 8 C10 6 11 4 12 1 Z',
  storm: 'M6 14 C3 14 2 11 4 9.5 C4 6.5 8 5.5 10 7.5 C12 4.5 17 5.5 17 9.5 C20 9.5 21 13.5 18 14 Z M13 15 L9 22 H12 L11 24 L17 16.5 H13.5 Z',
  gem: 'M7 3 H17 L22 9 L12 22 L2 9 Z', mountain: 'M1 21 L9 6 L13 13 L16 9 L23 21 Z',
  star: 'M12 2 L14.8 8.6 L22 9.3 L16.6 14 L18.2 21 L12 17.4 L5.8 21 L7.4 14 L2 9.3 L9.2 8.6 Z', moon: 'M16 2 A10 10 0 1 0 16 22 A8 8 0 1 1 16 2 Z',
  sun: 'M12 6.5 a5.5 5.5 0 1 0 0.01 0 Z M11 1 H13 V4.2 H11 Z M11 19.8 H13 V23 H11 Z M1 11 H4.2 V13 H1 Z M19.8 11 H23 V13 H19.8 Z M4 5.4 L5.4 4 L7.7 6.3 L6.3 7.7 Z M16.3 17.7 L17.7 16.3 L20 18.6 L18.6 20 Z M18.6 4 L20 5.4 L17.7 7.7 L16.3 6.3 Z M5.4 20 L4 18.6 L6.3 16.3 L7.7 17.7 Z',
  tower: 'M5 22 V8 H7 V5 H9.5 V8 H11 V5 H13 V8 H14.5 V5 H17 V8 H19 V22 Z M10 22 V16.5 a2 2 0 0 1 4 0 V22 Z',
  axe: 'M11 3 H13 V22 H11 Z M13 4 C19 4 22 8 22 12 C19 11 16 11 13 11 Z M11 4 C5 4 2 8 2 12 C5 11 8 11 11 11 Z',
  key: 'M12 1.5 a4.5 4.5 0 1 0 0.01 0 Z M10.8 10 H13.2 V22 H10.8 Z M13.2 16 H17 V18.2 H13.2 Z M13.2 19.5 H16 V21.7 H13.2 Z',
  claws: 'M4 3 C7 9 8 15 7 21 C3 15 2 9 4 3 Z M11.5 2 C14.5 8 15.5 15 14.5 22 C10 16 9.5 8 11.5 2 Z M19 3 C22 9 22 15 21 21 C17 15 16 9 19 3 Z',
  eye: 'M1 12 C5 5 19 5 23 12 C19 19 5 19 1 12 Z M12 8 a4 4 0 1 0 0.01 0 Z',
  skull: 'M12 2 C6 2 3 6 3 10 C3 13 5 14 6 16 V19 H9 V17 H11 V19 H13 V17 H15 V19 H18 V16 C19 14 21 13 21 10 C21 6 18 2 12 2 Z M8.5 9 a2 2 0 1 0 0.01 0 Z M15.5 9 a2 2 0 1 0 0.01 0 Z',
  tree: 'M12 1 L19 11 H15 L20 18 H13 V23 H11 V18 H4 L9 11 H5 Z',
  tide: 'M1 10 Q4 5 7 10 T13 10 T19 10 T25 10 V13 Q22 18 19 13 T13 13 T7 13 T1 13 Z M1 17 Q4 12 7 17 T13 17 T19 17 T25 17 V19.5 Q22 24 19 19.5 T13 19.5 T7 19.5 T1 19.5 Z',
  hammer: 'M3 3 H19 V9 H3 Z M9.5 9 H12.5 V22 H9.5 Z', arrow: 'M2 11 H17 V13 H2 Z M17 7 L23 12 L17 17 Z M2 8 L6 11 H2 Z M2 16 L6 13 H2 Z',
  bolt: 'M14 1 L5 14 H11 L9 23 L19 9 H13 Z', feather: 'M20 2 C10 2 4 8 4 16 L2 22 L8 20 C16 20 22 14 20 2 Z', wolf: 'M3 4 L8 8 H16 L21 4 L20 13 L15 21 H9 L4 13 Z',
};
const HOLES = new Set(['tower', 'eye', 'skull']); // glyphs whose inner shapes are cut out
const STAR = 'M0 -9 L2.6 -3 L9 -2.8 L4 1.5 L5.6 8 L0 4.5 L-5.6 8 L-4 1.5 L-9 -2.8 L-2.6 -3 Z';
const hex = (c: string, fallback: string): string => (isHex(c) ? c : fallback);

function patternOf(id: string, c: string): SVGElement[] {
  const rect = (x: number, y: number, w: number, hh: number): SVGElement => svg('rect', { x: String(x), y: String(y), width: String(w), height: String(hh), fill: c });
  switch (id) {
    case 'split': return [rect(50, 0, 50, 100)];
    case 'quartered': return [rect(0, 0, 50, 50), rect(50, 50, 50, 50)];
    case 'chevron': return [svg('path', { d: 'M0 56 L50 28 L100 56 V76 L50 48 L0 76 Z', fill: c })];
    case 'stars': return [[22, 24], [78, 24], [50, 86]].map(([x, y]) => svg('path', { d: STAR, fill: c, transform: `translate(${x} ${y})` }));
    case 'waves': return [svg('path', { d: 'M0 62 Q12.5 50 25 62 T50 62 T75 62 T100 62 V100 H0 Z', fill: c })];
    case 'stripes': return [rect(14, 0, 12, 100), rect(44, 0, 12, 100), rect(74, 0, 12, 100)];
    case 'dots': return [[22, 24], [78, 24], [22, 76], [78, 76], [50, 90]].map(([x, y]) => svg('circle', { cx: String(x), cy: String(y), r: '6', fill: c }));
    default: return [];
  }
}
let emblemUid = 0;
/** The design as an inline SVG, size x size px. Colours are re-checked here too (a bad value becomes grey). */
export function emblemSvg(spec: EmblemSpec, size = 40): SVGElement {
  const id = `emb${++emblemUid}`, shape = SHAPE_D[spec.shape] ?? SHAPE_D.shield, c1 = hex(spec.c1, '#4a7bff'), c2 = hex(spec.c2, '#2ec4b6'), c3 = hex(spec.c3, '#f4f1e8');
  return svg('svg', { viewBox: '0 0 100 100', width: String(size), height: String(size), class: 'emb-svg', 'aria-hidden': 'true', focusable: 'false' },
    svg('defs', {}, svg('clipPath', { id }, svg('path', { d: shape }))),
    svg('g', { 'clip-path': `url(#${id})` }, svg('rect', { width: '100', height: '100', fill: c1 }), ...patternOf(spec.pattern, c2)),
    svg('path', { d: shape, fill: 'none', stroke: c3, 'stroke-width': '4', 'stroke-linejoin': 'round' }),
    svg('path', { d: GLYPH[spec.symbol] ?? GLYPH.star, transform: 'translate(25 23) scale(2.1)', fill: c3, stroke: 'rgba(0,0,0,0.4)', 'stroke-width': '0.5', 'fill-rule': HOLES.has(spec.symbol) ? 'evenodd' : 'nonzero' }));
}
const IMG_URL = /^\/__clan\/emblem\/[0-9a-f]{24}(\?v=\d+)?$/;
/** A clan emblem wherever a clan shows: the design as SVG, or the uploaded picture (only our own emblem urls are ever loaded). `seed` picks the default design when there is none. */
export function emblemEl(e: Emblem | null | undefined, size = 28, seed = 0): HTMLElement {
  const box = h('span', { class: 'emb', 'data-kind': e?.kind ?? 'default', style: `width:${size}px;height:${size}px` });
  const design = (spec: EmblemSpec): void => { box.replaceChildren(emblemSvg(spec, size)); };
  if (e?.kind === 'image' && IMG_URL.test(e.url)) {
    const img = h('img', { class: 'emb-img', src: e.url, alt: '', width: size, height: size, decoding: 'async', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => design(defaultEmblem(seed))); // a broken file never breaks the page
    box.append(img);
  } else design(e?.kind === 'design' && emblemSpecOk(e.spec) ? e.spec : defaultEmblem(seed));
  return box;
}

// ---------- sprites, class badges and lineup portraits: head-and-shoulders crops of the manifest art (the sprite store lives in identity.ts) ----------
export { loadSprites, spriteCount };
export function classBadge(classId: string | null): HTMLElement {
  loadSprites();
  const b = h('span', { class: 'rk-badge', 'data-class': classId, 'aria-hidden': 'true' });
  if (classId && cropArt(b, `climber-${classId}`, 1.8, () => b.classList.add('has-art'))) b.classList.add('has-art'); else if (classId) setText(b, classLabel(classId).charAt(0));
  return b;
}
/** A lineup portrait: head and shoulders of `spriteId` (a class as `climber-<class>`, a crew id, a pet id) in a circle; a silhouette when there is no art or no id. */
export function portrait(spriteId: string | null, title = ''): HTMLElement {
  loadSprites();
  const p = h('span', { class: 'lu-p', role: 'img', 'aria-label': title || 'empty slot', title });
  if (!cropArt(p, spriteId, 2, () => p.classList.remove('is-empty'))) p.classList.add('is-empty');
  return p;
}
/** One emblem glyph, for banners and ranks (same library as the clan emblems). */
export function glyphSvg(symbol: string, color: string, size: number): SVGElement {
  return svg('svg', { viewBox: '0 0 24 24', width: String(size), height: String(size), 'aria-hidden': 'true', focusable: 'false' },
    svg('path', { d: GLYPH[symbol] ?? GLYPH.star, fill: color, 'fill-rule': HOLES.has(symbol) ? 'evenodd' : 'nonzero' }));
}
/** A small laurel wreath (two leafy arcs) for the medal ranks. */
export function laurelSvg(color: string, size = 22): SVGElement {
  const leaf = (x: number, y: number, r: number): SVGElement => svg('ellipse', { cx: String(x), cy: String(y), rx: '1.7', ry: '3.4', transform: `rotate(${r} ${x} ${y})`, fill: color });
  return svg('svg', { viewBox: '0 0 24 24', width: String(size), height: String(size), 'aria-hidden': 'true', focusable: 'false' },
    ...[[5, 17, -35], [3.5, 12.5, -15], [4, 8, 10], [6.5, 4.5, 30]].flatMap(([x, y, r]) => [leaf(x, y, r), leaf(24 - x, y, -r)]));
}

// ---------- the player card: tap a name in chat, the ticker or the leaderboard ----------
export interface PlayerCardActions { onChallenge?: () => void; onClose: () => void }
/** The card itself (pure DOM, reusable by the PvP slice): class badge, name with clan tag, class, best floor, Challenge (not on your own card) and Close. */
export function playerCard(info: PlayerInfo, actions: PlayerCardActions): HTMLElement {
  const floor = info.bestFloor === null ? 'Best floor \u2026' : info.bestFloor > 0 ? `Best floor ${info.bestFloor.toLocaleString('en-US')}${info.rank ? ` \u00b7 #${info.rank} on the board` : ''}` : 'No floor reached yet';
  const name = h('div', { class: 'pc-name', tid: CARD_TID.name }, tagged(info.tag, info.displayName));
  paintName(name, info.ident);
  const head = h('div', { class: 'pc-head' }, portraitEl(info.ident?.portraitId, { classId: info.classId, size: 52, label: `${info.displayName}'s portrait` }),
    h('div', { class: 'pc-who' }, name, titleEl(info.ident, 'pc-title'), h('div', { class: 'pc-class' }, classBadge(info.classId), info.classId ? classLabel(info.classId) : 'Class unknown')));
  const frame = frameFor({ rank: info.rank, seasonFrameId: info.ident?.seasonFrameId });
  setFrame(head, frame);
  if (frame === 'zenith') name.prepend(crestSvg(26));
  return h('div', { class: 'pc', role: 'dialog', 'aria-label': `${info.displayName}`, tid: CARD_TID.card },
    head,
    h('p', { class: 'pc-info', tid: CARD_TID.info }, floor),
    h('div', { class: 'pc-btns' },
      info.own || !actions.onChallenge ? null : h('button', { class: 'cl-btn', type: 'button', tid: CARD_TID.challenge, onClick: actions.onChallenge }, 'Challenge'),
      h('button', { class: 'cl-btn ghost', type: 'button', tid: CARD_TID.close, onClick: actions.onClose }, 'Close')));
}
/** Open the card in a modal over everything; missing details (class, best floor) are fetched from the host. Challenge calls `onChallenge(displayName)` and closes. */
export function showPlayerCard(info: PlayerInfo, onChallenge?: (displayName: string) => void): { close(): void } {
  const store = getSocial();
  let own = info.own ?? (info.displayName.toLowerCase() === (store.state.profile?.displayName ?? '').toLowerCase());
  const modal = h('div', { class: 'pc-modal' });
  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') close(); };
  const close = (): void => { modal.remove(); document.removeEventListener('keydown', onKey); };
  const build = (i: PlayerInfo): HTMLElement => playerCard({ ...i, own }, { onChallenge: onChallenge ? () => { close(); onChallenge(i.displayName); } : undefined, onClose: close });
  let card = build(info);
  modal.append(card);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(modal);
  if (info.bestFloor === null || info.classId === null || info.ident === undefined) {
    void store.player(info.displayName).then((r) => {
      if (!modal.isConnected || !r.ok) return;
      own = r.data.own ?? own;
      const next = build({ ...info, ...r.data, tag: r.data.tag ?? info.tag });
      card.replaceWith(next);
      card = next;
    });
  }
  return { close };
}

/** "[TAG] Name" + a pencil. The pencil opens an inline editor that answers taken / too short / bad characters. `prefix` keeps test ids
 *  unique when two editors are in the DOM at once (Ranks uses '', Chat uses 'chat-'). */
export function nameEditor(store: SocialStore, prefix = ''): HTMLElement {
  const id = (k: string): string => `${prefix}${k}`;
  const shown = h('span', { class: 'ne-shown', tid: id('name-shown') });
  const edit = h('button', { class: 'ne-edit', type: 'button', 'aria-label': 'Change name', title: 'Change name', tid: id('name-edit') }, '✎');
  const input = h('input', { class: 'ne-input', type: 'text', maxlength: 16, autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', 'aria-label': 'Display name', tid: id('name-input') });
  const save = h('button', { class: 'ne-save', type: 'submit', tid: id('name-save') }, 'Save');
  const cancel = h('button', { class: 'ne-cancel', type: 'button', tid: id('name-cancel') }, 'Cancel');
  const msg = h('p', { class: 'ne-msg', role: 'alert', tid: id('name-msg') });
  const form = h('form', { class: 'ne-form', novalidate: true }, input, save, cancel, msg);
  const el = h('div', { class: 'ne' }, h('div', { class: 'ne-line' }, shown, edit), form);
  let editing = false, busy = false;
  const say = (t: string): void => { setText(msg, t); setShown(msg, !!t); };
  const render = (): void => {
    const p = store.state.profile, dead = store.state.status === 'unauth' || store.state.status === 'off';
    setText(shown, p ? tagged(p.tag, p.displayName) : 'You');
    setShown(edit, !!p && !dead && !editing);
    setShown(form, editing);
  };
  const close = (): void => { editing = false; say(''); render(); };
  edit.addEventListener('click', () => { editing = true; input.value = store.state.profile?.displayName ?? ''; say(''); render(); input.focus(); input.select(); });
  cancel.addEventListener('click', close);
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return;
    const v = input.value.replace(/\s+/g, ' ').trim(), problem = profileProblem(v);
    if (problem) return say(failText(bad(problem)));
    if (v === store.state.profile?.displayName) return close();
    busy = true; save.disabled = true;
    void store.rename(v).then((r) => { busy = false; save.disabled = false; if (r.ok) close(); else say(failText(r)); });
  });
  store.on(render);
  render();
  return el;
}

export interface ClanPanel { el: HTMLElement; /** Re-render from the store (cheap when nothing changed). */ sync(): void }
export interface ClanHooks { /** Called with the gifts a Claim took out of the mailbox: the shell credits them. */ onGift?: (gifts: Gift[]) => void }

/** Crop to a square, resize to 256 x 256 and re-encode (WebP, else PNG): this also strips every piece of metadata. Null = could not make a small enough picture. */
async function emblemBlob(file: File): Promise<Blob | null> {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return null;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  if (!g) return null;
  const side = Math.min(bmp.width, bmp.height);
  g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256);
  bmp.close?.();
  for (const [type, q] of [['image/webp', 0.9], ['image/webp', 0.7], ['image/png', undefined]] as const) {
    const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, type, q));
    if (b && b.type === type && b.size <= 200_000) return b; // Safari cannot encode WebP: it hands back a PNG, which the next round takes
  }
  return null;
}

/** Create form, incoming invites, member list with roles, emblem designer, invite box with name suggestions, daily gifts, leave / kick / promote behind a confirm. */
export function buildClanPanel(store: SocialStore, names: () => string[], hooks: ClanHooks = {}): ClanPanel {
  const el = h('div', { class: 'clan', tid: CLAN_TID.panel });
  const msg = h('p', { class: 'cl-msg', role: 'status', tid: CLAN_TID.msg });
  const say = (t: string, isBad = false): void => { setText(msg, t); setShown(msg, !!t); msg.dataset.kind = isBad ? 'bad' : 'ok'; };
  say('');
  // inputs live for the panel's lifetime: a re-render never eats what the player is typing
  const nameIn = h('input', { class: 'cl-in', type: 'text', maxlength: 20, placeholder: 'Clan name', autocomplete: 'off', 'aria-label': 'Clan name', tid: CLAN_TID.createName });
  const tagIn = h('input', { class: 'cl-in cl-tag', type: 'text', maxlength: 4, placeholder: 'TAG', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', 'aria-label': 'Clan tag', tid: CLAN_TID.createTag });
  const createBtn = h('button', { class: 'cl-btn', type: 'submit', tid: CLAN_TID.create }, 'Create clan');
  const createForm = h('form', { class: 'cl-form', novalidate: true }, nameIn, tagIn, createBtn);
  const listId = `clan-names-${Math.random().toString(36).slice(2, 7)}`;
  const options = h('datalist', { id: listId });
  const inviteIn = h('input', { class: 'cl-in', type: 'text', maxlength: 16, placeholder: 'Invite by name', autocomplete: 'off', list: listId, 'aria-label': 'Invite a player by name', tid: CLAN_TID.inviteInput });
  const inviteBtn = h('button', { class: 'cl-btn', type: 'submit', tid: CLAN_TID.invite }, 'Invite');
  const inviteForm = h('form', { class: 'cl-form', novalidate: true }, inviteIn, inviteBtn, options);
  const file = h('input', { class: 'em-file', type: 'file', accept: 'image/png,image/jpeg,image/webp', 'aria-label': 'Upload an emblem picture', tid: EMBLEM_TID.file });
  let busy = false;
  let designing = false;
  let draft: EmblemSpec | null = null;
  let confirmAsk: { text: string; yes: string; run: () => Promise<Out<unknown>> } | null = null;
  let lastKey = '';

  async function run(fn: () => Promise<Out<unknown>>, okText: string): Promise<boolean> {
    if (busy) return false;
    busy = true; el.dataset.busy = '1';
    const r = await fn();
    busy = false; delete el.dataset.busy;
    if (r.ok) say(okText); else say(failText(r), true);
    lastKey = ''; render();
    return r.ok;
  }
  const ask = (text: string, yes: string, run2: () => Promise<Out<unknown>>): void => { confirmAsk = { text, yes, run: run2 }; lastKey = ''; render(); };
  const redo = (): void => { lastKey = ''; render(); };

  createForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = nameIn.value.replace(/\s+/g, ' ').trim(), tag = tagIn.value.trim().toUpperCase();
    const problem = clanNameProblem(name) ?? tagProblem(tag);
    if (problem) return say(failText(bad(problem)), true);
    void run(() => store.createClan(name, tag), 'Clan created.').then((ok) => { if (ok) { nameIn.value = ''; tagIn.value = ''; } });
  });
  inviteForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const n = inviteIn.value.replace(/\s+/g, ' ').trim();
    if (!n) return;
    void run(() => store.invite(n), `Invited ${n}.`).then((ok) => { if (ok) inviteIn.value = ''; });
  });
  file.addEventListener('change', () => {
    const f = file.files?.[0];
    if (!f) return;
    say('Preparing the picture\u2026');
    void emblemBlob(f).then((blob) => {
      file.value = '';
      if (!blob) return say('Could not make a small enough picture from that file. Try another one.', true);
      void run(() => store.uploadEmblem(blob), 'Emblem uploaded.').then((ok) => { if (ok) { designing = false; draft = null; redo(); } });
    });
  });

  const btn = (label: string, cls: string, tid: string | undefined, onClick: () => void): HTMLButtonElement =>
    h('button', { class: cls, type: 'button', tid, onClick }, label);

  function designer(c: ClanInfo): HTMLElement {
    draft ??= c.emblem?.kind === 'design' && emblemSpecOk(c.emblem.spec) ? { ...c.emblem.spec } : defaultEmblem(c.id);
    const d = draft;
    const mini = (patch: Partial<EmblemSpec>): HTMLElement => emblemEl({ kind: 'design', spec: { ...d, ...patch } }, 34);
    const opt = (kind: 'shape' | 'pattern' | 'symbol', id: string, tid: string): HTMLButtonElement =>
      h('button', { class: 'em-opt', type: 'button', 'aria-label': id, 'aria-pressed': String(d[kind] === id), tid, onClick: () => { d[kind] = id; redo(); } }, mini({ [kind]: id }));
    const colours = (n: 1 | 2 | 3, label: string): HTMLElement => {
      const key = `c${n}` as 'c1' | 'c2' | 'c3';
      const picker = h('input', { class: 'em-picker', type: 'color', value: d[key], 'aria-label': `${label} colour`, tid: EMBLEM_TID.colour(n) });
      picker.addEventListener('input', () => { d[key] = picker.value.toLowerCase(); redo(); });
      return h('div', { class: 'em-row' }, h('span', { class: 'em-lab' }, label),
        h('span', { class: 'em-sws' }, ...EMBLEM_PALETTE.map((p) => h('button', { class: 'em-sw', type: 'button', 'aria-label': p, 'aria-pressed': String(d[key] === p), style: `background:${p}`, onClick: () => { d[key] = p; redo(); } })), picker));
    };
    return h('section', { class: 'cl-sec em-designer', tid: EMBLEM_TID.designer },
      h('h4', {}, 'Emblem'),
      h('div', { class: 'em-top' }, h('div', { class: 'em-preview', tid: EMBLEM_TID.preview }, emblemEl({ kind: 'design', spec: d }, 88)),
        h('div', { class: 'em-top-btns' },
          btn('Randomise', 'cl-mini ghost', EMBLEM_TID.random, () => { draft = randomEmblem(); redo(); }),
          h('label', { class: 'cl-mini ghost em-up', tid: EMBLEM_TID.upload }, 'Upload picture', file))),
      h('h5', {}, 'Shape'), h('div', { class: 'em-opts' }, ...EMBLEM.shapes.map((id) => opt('shape', id, EMBLEM_TID.shape(id)))),
      h('h5', {}, 'Pattern'), h('div', { class: 'em-opts' }, ...EMBLEM.patterns.map((id) => opt('pattern', id, EMBLEM_TID.pattern(id)))),
      h('h5', {}, 'Symbol'), h('div', { class: 'em-opts' }, ...EMBLEM.symbols.map((id) => opt('symbol', id, EMBLEM_TID.symbol(id)))),
      h('h5', {}, 'Colours'), colours(1, 'Base'), colours(2, 'Pattern'), colours(3, 'Symbol'),
      h('div', { class: 'cl-form' },
        btn('Save emblem', 'cl-btn', EMBLEM_TID.save, () => void run(() => store.setEmblem(d), 'Emblem saved.').then((ok) => { if (ok) { designing = false; draft = null; redo(); } })),
        btn('Cancel', 'cl-btn ghost', EMBLEM_TID.cancel, () => { designing = false; draft = null; redo(); })));
  }

  function head(c: ClanInfo): HTMLElement {
    return h('div', { class: 'cl-head', tid: CLAN_TID.head }, emblemEl(c.emblem, 56, c.id),
      h('div', { class: 'cl-hmain' }, h('h3', { class: 'cl-title' }, tagged(c.tag, c.name)),
        h('p', { class: 'cl-sub' }, `${c.members.length} members \u00b7 you are ${ROLE_LABEL[c.myRole].toLowerCase()}`)),
      c.myRole === 'member' ? null : btn(designing ? 'Close' : 'Edit emblem', 'cl-mini ghost', EMBLEM_TID.edit, () => { designing = !designing; if (!designing) draft = null; redo(); }));
  }
  function memberRow(c: ClanInfo, m: ClanInfo['members'][number], me: string): HTMLElement {
    const mine = m.displayName === me, owner = c.myRole === 'owner', mail = store.state.mail;
    const acts = h('span', { class: 'cl-acts' });
    if (!mine) {
      const sent = !!mail && (mail.sentTo.includes(m.displayName) || mail.sentToday >= mail.limit);
      const g = btn(mail?.sentTo.includes(m.displayName) ? 'Gifted' : 'Gift', 'cl-mini ghost', GIFT_TID.send, () => void run(() => store.sendGift(m.displayName), `Gift sent to ${m.displayName}.`));
      g.disabled = sent;
      g.title = 'Send a free daily gift';
      acts.append(g);
    }
    if (owner && !mine) {
      if (m.role === 'member') acts.append(btn('Promote', 'cl-mini', CLAN_TID.promote, () => ask(`Promote ${m.displayName} to officer? Officers can invite players.`, 'Promote', () => store.promote(m.displayName))));
      acts.append(btn('Kick', 'cl-mini danger', CLAN_TID.kick, () => ask(`Kick ${m.displayName} from ${c.name}?`, 'Kick', () => store.kick(m.displayName))));
    }
    const nm = h('span', { class: 'cl-nm' }, m.displayName);
    paintName(nm, m.ident);
    return h('li', { class: 'cl-member', tid: CLAN_TID.member, 'data-role': m.role, 'data-me': mine ? '1' : null },
      portraitEl(m.ident?.portraitId, { size: 28, label: `${m.displayName}'s portrait` }),
      h('span', { class: 'cl-name' }, nm, titleEl(m.ident)), m.role === 'member' ? null : h('span', { class: `cl-role r-${m.role}` }, ROLE_LABEL[m.role]),
      h('span', { class: 'cl-floor' }, `Floor ${m.bestFloor}`), acts);
  }
  function incoming(): HTMLElement | null {
    const inv = store.state.invites;
    if (!inv.length) return null;
    return h('section', { class: 'cl-sec', tid: CLAN_TID.incoming }, h('h4', {}, 'Invites'),
      ...inv.map((i) => h('div', { class: 'cl-invite' }, emblemEl(i.emblem, 26, i.clanId),
        h('span', { class: 'cl-itext' }, `${tagged(i.tag, i.name)} \u00b7 from ${i.by} \u00b7 ${timeLeft(i.expiresAt, Date.now())} left`),
        btn('Accept', 'cl-mini', CLAN_TID.accept, () => void run(() => store.accept(i.clanId), `Joined ${i.name}.`)),
        btn('Decline', 'cl-mini ghost', CLAN_TID.decline, () => void run(() => store.decline(i.clanId), 'Invite declined.')))));
  }
  function mailbox(): HTMLElement | null {
    const n = store.state.mail?.gifts.length ?? 0;
    if (!n) return null;
    return h('section', { class: 'cl-sec cl-mail', tid: GIFT_TID.mail },
      h('span', { class: 'cl-itext' }, `Mailbox: ${n} gift${n === 1 ? '' : 's'} waiting`),
      btn('Claim', 'cl-mini', GIFT_TID.claim, () => {
        if (busy) return;
        busy = true; el.dataset.busy = '1';
        void store.claimMail().then((r) => {
          busy = false; delete el.dataset.busy;
          if (!r.ok) say(failText(r), true);
          else if (!r.data.claimed.length) say('Nothing to claim.');
          else { say(`Claimed ${r.data.claimed.map((g) => (g.kind === 'key' ? `${g.amount} chest key` : `${g.amount} gold`)).join(', ')}.`); hooks.onGift?.(r.data.claimed); }
          redo();
        });
      }));
  }

  function render(): void {
    const st = store.state, c = st.clan;
    const sugg = names(), key = JSON.stringify([st.status, st.profile?.displayName, c, st.invites, st.mail, confirmAsk?.text, c ? sugg : 0, designing, draft]);
    if (key === lastKey) return;
    lastKey = key;
    const me = st.profile?.displayName ?? '';
    const parts: (Node | null)[] = [];
    if (st.status === 'unauth' || st.status === 'off') parts.push(h('p', { class: 'cl-note' }, failText({ ok: false, reason: st.status })));
    else if (!c) {
      parts.push(mailbox(), incoming(), h('section', { class: 'cl-sec' }, h('h4', {}, 'Start a clan'),
        h('p', { class: 'cl-note' }, 'Name: 3-20 characters. Tag: 2-4 letters or numbers. You can be in one clan.'), createForm));
    } else {
      const canInvite = c.myRole !== 'member';
      parts.push(head(c), designing && canInvite ? designer(c) : null, mailbox(), h('ul', { class: 'cl-members' }, ...c.members.map((m) => memberRow(c, m, me))));
      if (canInvite) {
        options.replaceChildren(...sugg.filter((n) => n !== me && !c.members.some((m) => m.displayName === n)).map((n) => h('option', { value: n })));
        parts.push(h('section', { class: 'cl-sec' }, h('h4', {}, 'Invite a player'), inviteForm,
          ...(c.invites.length ? [h('ul', { class: 'cl-pending', tid: CLAN_TID.pending }, ...c.invites.map((i) => h('li', {}, `${i.displayName} \u00b7 expires in ${timeLeft(i.expiresAt, Date.now())}`)))] : [])));
      }
      const last = c.members.length === 1;
      parts.push(btn('Leave clan', 'cl-btn danger wide', CLAN_TID.leave, () => ask(
        c.myRole === 'owner' ? (last ? `Leave ${c.name}? You are the last member, so the clan will be disbanded.` : `Leave ${c.name}? The longest-serving member becomes the owner.`) : `Leave ${c.name}?`,
        'Leave', () => store.leave())));
    }
    parts.push(msg);
    if (confirmAsk) {
      const a = confirmAsk;
      parts.push(h('div', { class: 'cl-modal' }, h('div', { class: 'cl-confirm', role: 'alertdialog', tid: CLAN_TID.confirm },
        h('p', {}, a.text), h('div', { class: 'cl-confirm-btns' },
          btn(a.yes, 'cl-btn danger', CLAN_TID.confirmYes, () => { confirmAsk = null; void run(a.run, `${a.yes} done.`); }),
          btn('Cancel', 'cl-btn ghost', CLAN_TID.confirmNo, () => { confirmAsk = null; lastKey = ''; render(); })))));
    }
    el.replaceChildren(...parts.filter((p): p is Node => !!p));
  }
  store.on(render);
  render();
  return { el, sync: render };
}
