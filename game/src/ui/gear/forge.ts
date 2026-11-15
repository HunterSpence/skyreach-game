/**
 * The Forge (UI spec §13): recipes grouped Epic · Legendary · Celestial (locked ones as "???" silhouettes with their hint),
 * the requirement CHECKLIST from forgeStatus (have / need / where, progress bars), Ascension, Refine, and the craft
 * animation: BUILD-UP (darken, gems fly in from the checklist and orbit) -> three anvil strikes -> BURST (a Celestial ends in
 * a white-cyan flash with the gold ring filling the screen) -> the item card. Skippable. Loaded with import() (code split).
 */
import { h, setText } from '../dom';
import * as D from '../../core/gear-data';
import type { Item, Recipe } from '../../core/gear-data';
import { isEquipped, kindOf } from '../../core/gear';
import { forge, forgeList, forgeStatus, refine, type ForgeStatus, type Req } from '../../core/forge';
import { icon } from './art';
import { btn, press, tile, type UiCtx } from './common';
import { burst, calm, Timeline } from './fx';
import { fmtNum, gemIcon, procText } from './format';
import { tabs, wallet, type Sheet } from './sheet';

type Tab = 'recipes' | 'refine';
const GROUPS: [string, (r: Recipe) => boolean][] = [['Epic', (r) => r.out.rarity === 3], ['Legendary', (r) => r.out.rarity === 4], ['Celestial', (r) => r.out.rarity === 5]];

/** A display-only item for a recipe's output (maxed rolls; never stored). */
const preview = (r: Recipe): Item => ({
  id: -1, base: r.out.base, rarity: r.out.rarity, ilvl: r.floor, main: { stat: 'tap', roll: 1 }, subs: [], set: r.out.set ?? null, unique: r.out.unique ?? null,
  plus: 0, fails: 0, reshapes: 0, spent: { glimmer: 0, starsilver: 0 }, sockets: Array.from({ length: D.RARITY[r.out.rarity].sockets }, () => null),
  extraSocket: false, locked: false, fresh: false,
});

export function openForge(c: UiCtx, s: Sheet, arg?: string): void {
  const { host } = c;
  let tab: Tab = arg === 'refine' ? 'refine' : 'recipes';
  const upWallet = wallet(host, s.aside, ['glimmer', 'skyhearts']);
  s.el.classList.add('gx-forgesheet');
  const t = tabs(s.body, [['recipes', 'Recipes'], ['refine', 'Refine']], (v) => { tab = v; s.update(); }, 'gx-forge-tab');
  const pane = h('div', { class: 'gx-pane' });
  s.body.append(pane);
  s.update = () => {
    const g = host.gear(), ctx = host.ctx();
    upWallet();
    t.set(tab);
    pane.replaceChildren();
    if (tab === 'recipes') {
      const all = forgeList(g, ctx);
      for (const [label, pick] of GROUPS) {
        const list = all.filter((st) => pick(st.recipe));
        pane.append(h('h4', { class: `gx-group ${label === 'Celestial' ? 'cel' : ''}` }, label), ...list.map((st) => recipeRow(c, st)));
      }
    } else {
      pane.append(h('p', { class: 'gx-note' }, `Refine ${D.REFINE_IN} shards into 1 bar of the same stage. Shards drop only from the bosses and elites of their stage.`));
      for (const m of D.SHARD_IDS) {
        const n = g.mats[m], out = D.MATERIALS[m].refined!, can = Math.floor(n / D.REFINE_IN);
        const cost = D.refineGlimmer(D.MATERIALS[m].stages[0]);
        const one = btn('Refine', 'secondary', `gx-refine-${m}`), all = btn(can > 1 ? `All (${can})` : 'All', 'secondary', `gx-refine-all-${m}`);
        one.disabled = !can || g.wallet.glimmer < cost;
        all.disabled = !can || g.wallet.glimmer < cost * can;
        press(host, one, () => c.act((gg) => refine(gg, m, 1), 'craft'), null);
        press(host, all, () => c.act((gg) => refine(gg, m, can), 'craft'), null);
        pane.append(h('div', { class: 'gx-refrow' }, icon(host, `mat-${m}`), h('div', { class: 'gx-reftxt' }, h('b', {}, D.MATERIALS[m].name), h('span', {}, `x${n} · ${D.MATERIALS[out].name} x${g.mats[out]} · ${cost} Glimmer each`)), one, all));
      }
    }
  };
  s.update();
  if (arg && arg !== 'refine' && D.RECIPES.some((r) => r.id === arg)) recipeSheet(c, arg);
}

function recipeRow(c: UiCtx, st: ForgeStatus): HTMLElement {
  const { host } = c;
  const r = st.recipe;
  const met = st.reqs.filter((q) => q.met).length;
  const done = st.reqs.find((q) => q.kind === 'unique')!.have === 0;
  const tl = tile(host, preview(r), { size: 'sm' });
  if (!st.visible) tl.classList.add('locked');
  const ring = h('span', { class: `gx-mini-ring ${st.canCraft ? 'ready' : ''}`, style: `--p:${met / st.reqs.length}` }, h('b', {}, done ? '✓' : `${met}/${st.reqs.length}`));
  const row = h('button', { class: `gx-reciperow ${st.visible ? '' : 'locked'} ${st.canCraft ? 'ready' : ''}`, tid: `gx-recipe-${r.id}`, 'data-r': r.out.rarity }, tl,
    h('div', { class: 'gx-rtxt' }, h('b', {}, st.visible ? r.name : '???'), h('span', {}, st.visible ? (done ? ((host.gear().metrics[`forge:${r.id}`] ?? 0) > 0 ? 'Forged' : 'Already yours') : `Floor ${r.floor} · ${D.RARITY[r.out.rarity].name}${r.out.set ? ` · ${D.SETS[r.out.set].name}` : ''}`) : st.hint!)),
    st.visible ? ring : h('span', { class: 'gx-lockico', 'aria-hidden': 'true' }));
  press(host, row, () => { if (st.visible) recipeSheet(c, r.id); else c.layer.toast(st.hint!); });
  return row;
}

const REQ_ICON = (q: Req, r: Recipe): string => {
  switch (q.kind) {
    case 'gem': { const g = r.gems.find(([ty, tier, n]) => q.label === `${n} ${D.GEM[ty].name} T${tier}`); return g ? gemIcon(g[0], g[1]) : 'hud-gempouch'; }
    case 'mat': { const m = r.mats.find(([id]) => q.label.endsWith(D.MATERIALS[id].name)); return m ? `mat-${m[0]}` : 'forge'; }
    case 'gold': return 'gold';
    case 'skyhearts': return 'cur-skyhearts';
    case 'boss': return 'trophy-gold';
    case 'elite': return 'trophy-silver';
    case 'floor': return 'kind-boots';
    case 'ascend': return 'kind-weapon';
    default: return 'forge';
  }
};

/** The recipe sheet: the requirement checklist and the Forge button. */
function recipeSheet(c: UiCtx, id: string): void {
  const { host } = c;
  const s = c.layer.open({ id: 'recipe', title: 'Forge', cls: 'gx-recipesheet' });
  const r = D.RECIPES.find((x) => x.id === id)!;
  let ascendId: number | null = null;
  const big = tile(host, preview(r), { size: 'lg', tid: 'gx-recipe-tile' });
  const u = r.out.unique ? D.UNIQUES[r.out.unique] : null;
  s.body.append(h('div', { class: 'gx-rhead', 'data-r': r.out.rarity }, big, h('div', {},
    h('h3', { class: 'gx-iname', 'data-r': r.out.rarity }, r.name),
    h('p', { class: 'gx-isub' }, `${D.RARITY[r.out.rarity].name} weapon${r.out.set ? ` · ${D.SETS[r.out.set].name} set` : ''}${r.out.rarity === D.CELESTIAL ? ' · every roll maxed · enchants to +20' : ''}`),
    u ? h('p', { class: 'gx-effect-line' }, procText(u.text, u.procs[0])) : null)));
  const list = h('div', { class: 'gx-checklist', tid: 'gx-checklist' });
  const asc = h('div', { class: 'gx-ascend' });
  s.body.append(h('p', { class: 'gx-lbl' }, 'Requirements'), list, asc);
  const go = btn('Forge', 'primary wide forge', 'gx-forge-go');
  s.foot.hidden = false;
  s.el.classList.add('gx-has-foot');
  s.foot.append(go);
  press(host, go, () => void craft(), null);

  const craft = async () => {
    const st = forgeStatus(host.gear(), id, host.ctx(), ascendId === null ? {} : { ascend: ascendId });
    if (!st?.canCraft) return;
    const rows = Array.from(list.querySelectorAll<HTMLElement>('.gx-req[data-k="gem"] .gx-ico'));
    const res = c.act((g, ctx, rng) => forge(g, id, ctx, rng, ascendId === null ? {} : { ascend: ascendId }), null);
    if (!res.ok) return;
    await forgeFx(c, r, rows);
    s.close();
    if (res.value) void c.open('item', res.value);
  };

  s.update = () => {
    const g = host.gear();
    const st = forgeStatus(g, id, host.ctx(), ascendId === null ? {} : { ascend: ascendId })!;
    list.replaceChildren(...st.reqs.map((q) => {
      const p = q.need > 0 ? Math.min(1, q.have / q.need) : 1;
      const showBar = !q.met && q.need > 1;
      const fill = h('i', { class: 'gx-fill' });
      fill.style.transform = `scaleX(${p})`;
      const have = q.kind === 'gold' ? `${fmtNum(q.have)} / ${fmtNum(q.need)}` : q.kind === 'unique' ? (q.met ? 'Ready' : 'Forged') : q.need === 1 && (q.kind === 'boss' || q.kind === 'elite' || q.kind === 'ascend') ? (q.met ? 'Done' : 'Not yet') : `${fmtNum(q.have)} / ${fmtNum(q.need)}`;
      return h('div', { class: `gx-req ${q.met ? 'met' : ''}`, 'data-k': q.kind, tid: `gx-req-${q.kind}` }, icon(host, REQ_ICON(q, r)),
        h('div', { class: 'gx-reqtxt' }, h('b', {}, q.label), h('span', {}, q.where), showBar ? h('div', { class: 'gx-track' }, fill) : null),
        h('span', { class: 'gx-have' }, have), h('i', { class: `gx-check ${q.met ? 'on' : ''}`, 'aria-label': q.met ? 'met' : 'missing' }));
    }));
    // Ascension: give up a Legendary weapon to halve every material
    asc.replaceChildren();
    if (r.ascend) {
      const legs = g.items.filter((i) => i.rarity === 4 && kindOf(i) === 'weapon' && !i.locked && !isEquipped(g, i.id));
      const sw = h('button', { class: 'gx-switch', role: 'switch', tid: 'gx-ascend', 'aria-checked': String(ascendId !== null) }, h('i', {}), h('span', {}, 'Ascend a Legendary weapon (halves every material)'));
      sw.disabled = !legs.length && ascendId === null;
      press(host, sw, () => { ascendId = ascendId === null ? legs[0]?.id ?? null : null; s.update(); });
      asc.append(sw);
      if (!legs.length) asc.append(h('p', { class: 'gx-note' }, 'Needs an unequipped, unlocked Legendary weapon.'));
      if (ascendId !== null) asc.append(h('div', { class: 'gx-chiprow wrap' }, ...legs.map((it) => {
        const b = h('button', { class: 'gx-pickrow', 'aria-pressed': String(it.id === ascendId) }, tile(host, it, { size: 'sm' }));
        press(host, b, () => { ascendId = it.id; s.update(); });
        return b;
      })));
    }
    go.disabled = !st.canCraft;
    setText(go, st.canCraft ? `Forge ${r.name}` : `${st.reqs.filter((q) => !q.met).length} requirement${st.reqs.filter((q) => !q.met).length === 1 ? '' : 's'} left`);
  };
  s.update();
}

/** The craft animation overlay; resolves when it has played (or was skipped). */
async function forgeFx(c: UiCtx, r: Recipe, gemSrc: HTMLElement[]): Promise<void> {
  const { host } = c;
  const quick = calm(host);
  const cel = r.out.rarity === D.CELESTIAL;
  const tl = new Timeline();
  const anvil = icon(host, 'forge', 'gx-fanvil');
  const orbit = h('div', { class: 'gx-orbit' });
  const ingot = h('i', { class: 'gx-ingot' });
  const ring = h('i', { class: 'gx-celring' });
  const skip = h('button', { class: 'gx-skip', tid: 'gx-forge-skip' }, 'Skip');
  const fx = h('div', { class: `gx-forgefx ${cel ? 'cel' : ''}`, tid: 'gx-forge-fx', 'data-r': r.out.rarity }, h('i', { class: 'gx-fdark' }), orbit, ingot, anvil, ring, skip);
  c.layer.root.append(fx);
  press(host, skip, () => tl.skip(), null);
  // gems fly in from the checklist rows and orbit the anvil
  const cx = innerWidth / 2, cy = innerHeight / 2;
  r.gems.forEach(([ty, tier], i) => {
    const g = icon(host, gemIcon(ty, tier), 'gx-orb');
    g.style.setProperty('--a', `${(i / r.gems.length) * 360}deg`);
    const src = gemSrc[i]?.getBoundingClientRect();
    if (src && !quick) { g.style.setProperty('--fx', `${src.left + src.width / 2 - cx}px`); g.style.setProperty('--fy', `${src.top + src.height / 2 - cy}px`); }
    orbit.append(g);
  });
  await tl.wait(quick ? 0 : 900);
  for (let k = 0; k < 3; k++) {
    host.sfx('anvil');
    fx.classList.remove('strike'); void fx.offsetWidth; fx.classList.add('strike');
    burst(fx, cel ? '#bffcff' : '#ffd27a', 10, host, { dist: 90 });
    try { navigator.vibrate?.(25); } catch { /* not on iOS */ }
    await tl.wait(quick ? 0 : 420);
  }
  fx.classList.add('melt');
  await tl.wait(quick ? 0 : 300);
  fx.classList.add('done');
  host.sfx(cel ? 'celestial' : 'forge');
  burst(fx, D.RARITY[r.out.rarity].color, cel ? 28 : 18, host, { dist: 160, confetti: true });
  await tl.wait(quick ? 80 : cel ? 900 : 500);
  fx.remove();
}
