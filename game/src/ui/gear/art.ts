/**
 * Icons for the gear screens: manifest art when slice-art2 has generated the id, else a procedural SVG placeholder (a
 * silhouette per slot kind / gem cut / currency) so every screen reads well before the art lands. Item placeholders draw in
 * currentColor: the tile's rarity colour.
 */
import * as D from '../../core/gear-data';
import type { GearUiHost } from './host';

const S = (inner: string): string => `<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">${inner}</svg>`;
const HI = 'fill="#fff" fill-opacity=".38"';
const SH = 'fill="#000" fill-opacity=".28"';

/** Slot-kind silhouettes in currentColor with a light and a shade facet. */
const KIND_SVG: Record<D.SlotKind, string> = {
  weapon: S(`<path d="M39 5l4 4-23 26-4-4z" fill="currentColor"/><path d="M39 5l2 2-23 26-2-2z" ${HI}/><path d="M10 26l12 12-3 3L7 29z" fill="currentColor"/><path d="M10 26l12 12-1.5 1.5L8.5 27.5z" ${SH}/><path d="M13 37l-6 6 2 2 6-6z" fill="currentColor"/>`),
  helm: S(`<path d="M9 31C9 16 17 8 24 8s15 8 15 23v5H9z" fill="currentColor"/><path d="M24 8c-7 0-15 8-15 23h6c0-12 4-20 9-23z" ${HI}/><path d="M13 27h22v4H13z" ${SH}/><path d="M22 4h4v10h-4z" fill="currentColor"/>`),
  armor: S(`<path d="M14 9l6-2q4 5 8 0l6 2 7 8-5 6-2-3v21H14V20l-2 3-5-6z" fill="currentColor"/><path d="M14 9l6-2q4 5 4 5v29H14V20l-2 3-5-6z" ${HI}/><path d="M18 30h12v3H18z" ${SH}/>`),
  boots: S(`<path d="M13 7h12v22l12 3c3 1 4 3 4 6v3H13z" fill="currentColor"/><path d="M13 7h5v34h-5z" ${HI}/><path d="M13 36h28v5H13z" ${SH}/>`),
  ring: S(`<circle cx="24" cy="29" r="11" fill="none" stroke="currentColor" stroke-width="5"/><path d="M14 25a11 11 0 0 1 9-7" fill="none" stroke="#fff" stroke-opacity=".4" stroke-width="2"/><path d="M24 6l7 7-7 7-7-7z" fill="currentColor"/><path d="M24 6l7 7h-7z" ${HI}/>`),
  necklace: S(`<path d="M9 7q15 24 30 0" fill="none" stroke="currentColor" stroke-width="2.6" stroke-dasharray="3 2"/><path d="M24 22l8 9-8 12-8-12z" fill="currentColor"/><path d="M24 22l8 9h-8z" ${HI}/><path d="M24 43l-8-12h8z" ${SH}/>`),
  relic: S(`<circle cx="24" cy="26" r="14" fill="currentColor"/><circle cx="24" cy="26" r="9.5" fill="#000" fill-opacity=".35"/><path d="M24 17l3 9-3 9-3-9z" fill="#fff" fill-opacity=".85"/><path d="M21 7h6v6h-6z" fill="currentColor"/><path d="M14 18a14 14 0 0 1 8-5" fill="none" stroke="#fff" stroke-opacity=".4" stroke-width="2"/>`),
};
const gemSvg = (c: string, cut: number): string =>
  cut === 1
    ? S(`<path d="M15 13l15-4 9 13-6 17-17-2-7-13z" fill="${c}"/><path d="M15 13l15-4-4 14-15 2z" ${HI}/><path d="M26 23l13-1-6 17z" ${SH}/>`)
    : cut === 2
      ? S(`<path d="M24 5l15 9v19l-15 10-15-10V14z" fill="${c}"/><path d="M17 17l7-4 7 4v12l-7 4-7-4z" fill="#fff" fill-opacity=".22"/><path d="M24 5L9 14l8 3 7-4z" ${HI}/><path d="M24 43l15-10-8-4-7 4z" ${SH}/>`)
      : S(`<path d="M10 17l7-9h14l7 9-14 24z" fill="${c}"/><path d="M10 17h28L24 41z" fill="#000" fill-opacity=".18"/><path d="M17 8l-7 9h10l4-9zM24 8l4 9h10l-7-9z" ${HI}/><path d="M40 4l1.5 4 4 1.5-4 1.5L40 15l-1.5-4-4-1.5 4-1.5zM7 30l1 3 3 1-3 1-1 3-1-3-3-1 3-1z" fill="#fff"/>`);
const chest = (body: string, trim: string): string =>
  S(`<path d="M7 22h34v18H7z" fill="${body}"/><path d="M7 22c0-9 8-13 17-13s17 4 17 13z" fill="${body}"/><path d="M7 22c0-9 8-13 17-13v13z" ${HI}/><path d="M7 21h34v4H7zM21 9h6v31h-6z" fill="${trim}"/><path d="M21 25h6v6h-6z" fill="#1a1405"/><path d="M7 34h34v6H7z" ${SH}/>`);
const cup = (c: string): string =>
  S(`<path d="M14 7h20v11c0 7-4 12-10 12s-10-5-10-12z" fill="${c}"/><path d="M14 7h7v23c-4-1-7-6-7-12z" ${HI}/><path d="M14 11H8c0 7 3 10 7 10M34 11h6c0 7-3 10-7 10" fill="none" stroke="${c}" stroke-width="2.6"/><path d="M21 30h6v6h-6zM15 36h18v5H15z" fill="${c}"/><path d="M15 39h18v2H15z" ${SH}/>`);
const shard = (c: string): string => S(`<path d="M24 4l9 17-9 23-9-23z" fill="${c}"/><path d="M24 4v40l-9-23z" ${HI}/><path d="M24 44l9-23H24z" ${SH}/>`);
const bar = (c: string): string => S(`<path d="M6 30l8-12h20l8 12z" fill="${c}"/><path d="M6 30h36v8H6z" fill="${c}"/><path d="M14 18h20l-3 4H17z" ${HI}/><path d="M6 34h36v4H6z" ${SH}/>`);

const MAT_COLOR: Record<string, string> = {
  meadow: '#7fd36a', cloud: '#e8f2ff', storm: '#6f9bff', aurora: '#9dffd6', orbit: '#c3c9d6', star: '#ffe08a', comet: '#8fd8ff', crown: '#ffd45c',
};

/** The placeholder SVG for an art id (unknown ids get a neutral sparkle). */
export function placeholder(id: string): string {
  if (id.startsWith('gear-')) {
    const base = id.slice(5);
    const kind = (D.UNIQUES as Record<string, { kind: D.SlotKind }>)[base]?.kind ?? D.BASES[base]?.kind;
    return kind ? KIND_SVG[kind] : S(`<path d="M24 6l15 9v18l-15 9-15-9V15z" fill="currentColor" fill-opacity=".5"/><text x="24" y="31" text-anchor="middle" font-size="18" font-weight="800" fill="#fff">?</text>`);
  }
  if (id.startsWith('kind-')) return KIND_SVG[id.slice(5) as D.SlotKind] ?? '';
  if (id.startsWith('gem-')) {
    const [, type, cut] = id.split('-');
    return gemSvg((D.GEM as Record<string, { color: string }>)[type]?.color ?? '#ddd', Number(cut) || 1);
  }
  if (id.startsWith('mat-')) {
    const m = id.slice(4);
    const c = MAT_COLOR[m.replace(/(Shard|Bar|Bolt|Ingot|Prism|Plate|Core|Heart|Sigil)$/, '')] ?? '#ccc';
    return (D.MATERIALS as Record<string, { refined?: string }>)[m]?.refined ? shard(c) : bar(c);
  }
  switch (id) {
    case 'cur-skyglass': return S(`<path d="M12 40l6-24 8 6-4 18z" fill="#9fd8ff"/><path d="M22 40l6-34 9 12-5 22z" fill="#cdeeff"/><path d="M28 6l9 12-5 1z" ${HI}/><path d="M32 40l5-14 6 6-3 8z" fill="#7cc3ff"/>`);
    case 'cur-glimmer': return S(`<path d="M6 40c3-9 10-14 18-14s15 5 18 14z" fill="#d7def0"/><path d="M6 40c3-9 10-14 18-14v14z" ${HI}/><path d="M24 6l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM38 14l1 3 3 1-3 1-1 3-1-3-3-1 3-1zM11 16l1 3 3 1-3 1-1 3-1-3-3-1 3-1z" fill="#fff"/>`);
    case 'cur-starsilver': return bar('#e6ecf7').replace('</svg>', '<path d="M24 22l1 2 2 1-2 1-1 2-1-2-2-1 2-1z" fill="#8ff7ff"/></svg>');
    case 'cur-skyhearts': return S(`<path d="M24 3l12 14-12 28-12-28z" fill="#ff6fb0"/><path d="M24 3l12 14H24z" fill="#ffd0e6"/><path d="M24 3L12 17h12z" fill="#ff9acb"/><path d="M12 17h24L24 45z" fill="#c03a8a"/><path d="M24 17l12 0-12 28z" fill="#8e2470"/><path d="M39 5l1.4 3.6L44 10l-3.6 1.4L39 15l-1.4-3.6L34 10l3.6-1.4zM9 30l1 2.6 2.6 1-2.6 1L9 37l-1-2.4-2.6-1 2.6-1z" fill="#fff"/>`); // a crystal, not a heart: Skyhearts are a currency, never lives (Hunter 113)
    case 'cache-key': return S(`<circle cx="15" cy="17" r="9" fill="none" stroke="#e7b75a" stroke-width="5"/><path d="M21 22l20 20-4 4-3-3-3 3-3-3 3-3-13-13z" fill="#e7b75a"/><path d="M21 22l20 20-2 2-20-20z" ${HI}/>`);
    case 'sigil': return S(`<circle cx="24" cy="24" r="18" fill="#e9eef7"/><circle cx="24" cy="24" r="13" fill="none" stroke="#5ab0ff" stroke-width="2"/><path d="M24 13l4 11-4 11-4-11zM13 24h22" stroke="#5ab0ff" stroke-width="2.5" fill="#5ab0ff"/><path d="M8 18a18 18 0 0 1 10-11" fill="none" stroke="#fff" stroke-width="2.5"/>`);
    case 'cache-drift': return chest('#a0703f', '#d9b27a');
    case 'cache-gale': return chest('#3f73c9', '#c9d6ea');
    case 'cache-zenith': return chest('#f2ecdf', '#f0c24a');
    case 'gold': return S(`<circle cx="24" cy="24" r="17" fill="#ffc94a"/><circle cx="24" cy="24" r="12" fill="none" stroke="#b7811f" stroke-width="2"/><path d="M12 16a17 17 0 0 1 12-9" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="3"/>`);
    case 'trophy-bronze': return cup(D.TROPHY_TIER[0].color);
    case 'trophy-silver': return cup(D.TROPHY_TIER[1].color);
    case 'trophy-gold': return cup(D.TROPHY_TIER[2].color);
    case 'trophy-platinum': return cup(D.TROPHY_TIER[3].color);
    case 'hud-calendar': return S(`<path d="M8 11h32v30H8z" fill="#f4ecdc"/><path d="M8 11h32v9H8z" fill="#ff5d6c"/><path d="M15 6h4v9h-4zM29 6h4v9h-4z" fill="#3a3f4f"/><circle cx="24" cy="31" r="6" fill="#ffb93a"/>`);
    case 'hud-gempouch': return S(`<path d="M12 18c-5 6-5 22 12 22s17-16 12-22z" fill="#a8743f"/><path d="M14 12h20l-3 7H17z" fill="#8a5b2e"/><path d="M12 18c-5 6-5 22 12 22V18z" ${HI}/><path d="M18 22l4-4 4 4-4 4z" fill="#ff4d6a"/><path d="M26 25l4-4 4 4-4 4z" fill="#3ddc84"/><path d="M22 30l3-3 3 3-3 3z" fill="#4d7cff"/>`);
    case 'hud-trophy': return cup(D.TROPHY_TIER[2].color);
    case 'trophy-hidden': return cup('#3d4459').replace('</svg>', '<text x="24" y="24" text-anchor="middle" font-size="14" font-weight="900" fill="#9aa3bd">?</text></svg>');
    case 'vfx-cardback': return S(`<path d="M24 4l4 10h-8z" fill="#ffd27a"/><path d="M18 14h12l3 26H15z" fill="#ffd27a" fill-opacity=".85"/><path d="M21 20h6v6h-6zM21 30h6v6h-6z" fill="#22307a"/><circle cx="24" cy="44" r="2" fill="#ffd27a"/>`);
    case 'forge': return S(`<path d="M8 22h30l-4 6h-6v6h8v6H12v-6h8v-6h-6z" fill="#9aa6bd"/><path d="M8 22h30l-1 2H9z" ${HI}/><path d="M31 6l8 8-4 4-8-8z" fill="#ffb347"/><path d="M27 10l-12 12" stroke="#c9b28a" stroke-width="3"/>`);
    case 'summon': return S(`<circle cx="24" cy="24" r="16" fill="none" stroke="#8fd0ff" stroke-width="3"/><circle cx="24" cy="24" r="9" fill="none" stroke="#ffd27a" stroke-width="2" stroke-dasharray="3 3"/><path d="M24 14l2.5 7.5L34 24l-7.5 2.5L24 34l-2.5-7.5L14 24l7.5-2.5z" fill="#fff"/>`);
    case 'quests': return S(`<path d="M11 6h22l4 4v32H11z" fill="#efe6d2"/><path d="M16 15h16M16 22h16M16 29h10" stroke="#7a6a4c" stroke-width="2.5"/><path d="M30 31l3 3 6-7" fill="none" stroke="#3ddc84" stroke-width="3.5" stroke-linecap="round"/>`);
    case 'trader': return S(`<path d="M8 18h32l-3 22H11z" fill="#c9905a"/><path d="M6 12h36l-2 6H8z" fill="#ff8a5c"/><path d="M18 26h12v6H18z" fill="#ffd45c"/>`);
    default:
      if (id.startsWith('set-')) {
        const s = (D.SETS as Record<string, { color: string }>)[id.slice(4)];
        return S(`<circle cx="24" cy="24" r="17" fill="${s?.color ?? '#aaa'}"/><circle cx="24" cy="24" r="12" fill="#000" fill-opacity=".3"/><path d="M24 13l3 8h8l-6 5 2 8-7-5-7 5 2-8-6-5h8z" fill="#fff"/>`);
      }
      return S(`<path d="M24 6l4 14 14 4-14 4-4 14-4-14-14-4 14-4z" fill="#dfe8ff"/>`);
  }
}

const imgState = new Map<string, Promise<boolean>>();
const imgOk = new Set<string>();
function loadImg(url: string): Promise<boolean> {
  let p = imgState.get(url);
  if (!p) {
    p = new Promise((res) => {
      const im = new Image();
      im.onload = () => { imgOk.add(url); res(true); };
      im.onerror = () => res(false);
      im.src = url;
    });
    imgState.set(url, p);
  }
  return p;
}
function paint(el: HTMLElement, url: string, frames?: number): void {
  el.style.backgroundImage = `url("${url}")`;
  el.style.backgroundSize = frames && frames > 1 ? `${frames * 100}% 100%` : '';
  el.classList.add('has-art');
}
/** Point an icon element at an art id: placeholder now, the manifest image once it has loaded (instantly when cached). */
export function setIcon(host: GearUiHost, el: HTMLElement, id: string): void {
  if (el.dataset.ico === id) return;
  el.dataset.ico = id;
  el.classList.remove('has-art');
  el.style.backgroundImage = '';
  el.innerHTML = placeholder(id);
  const a = host.art(id);
  if (!a) return;
  if (imgOk.has(a.url)) { paint(el, a.url, a.frames); return; }
  void loadImg(a.url).then((ok) => { if (ok && el.dataset.ico === id) paint(el, a.url, a.frames); });
}
export function icon(host: GearUiHost, id: string, cls = ''): HTMLElement {
  const el = document.createElement('span');
  el.className = `gx-ico ${cls}`.trim();
  setIcon(host, el, id);
  return el;
}
/** The Hero portrait: the first sprite id the manifest has (frame 0 of its strip), else a climber silhouette. */
export function portrait(host: GearUiHost, el: HTMLElement): void {
  const id = host.climber().find((s) => host.art(s));
  if (id && el.dataset.ico === id) return;
  el.innerHTML = S(`<circle cx="24" cy="12" r="7" fill="currentColor"/><path d="M13 44l3-20c1-4 4-6 8-6s7 2 8 6l3 20h-6l-2-12-1 12h-4l-1-12-2 12z" fill="currentColor"/><path d="M30 19l9-9 2 2-9 9z" fill="currentColor" fill-opacity=".7"/>`);
  el.classList.remove('has-art');
  if (!id) return;
  el.dataset.ico = id;
  const a = host.art(id)!;
  void loadImg(a.url).then((ok) => { if (ok && el.dataset.ico === id) paint(el, a.url, a.frames); });
}
