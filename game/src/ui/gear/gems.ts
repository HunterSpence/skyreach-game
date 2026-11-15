/**
 * Gems (UI spec §7): Codex (6 types x 8 tiers, unknown cells as silhouettes), Pouch, Craft (3 -> 1 with a merge animation;
 * "Craft all" cascades upward), and the published Drop table by stage.
 */
import { h, setText } from '../dom';
import * as D from '../../core/gear-data';
import type { GemType } from '../../core/gear-data';
import { codexCount, gemValue } from '../../core/gear';
import { craftGem, gemDropTable } from '../../core/gems';
import { whereGem } from '../../core/forge';
import { stageOf } from '../../core/stages';
import { icon, setIcon } from './art';
import { btn, press, type UiCtx } from './common';
import { burst, calm, replay, Timeline } from './fx';
import { fmtNum, gemIcon, odds, roman, statValueText } from './format';
import { codexLit, craftAllPlan } from './model';
import { bar, costChip, setBar, tabs, wallet, type Sheet } from './sheet';

type Tab = 'codex' | 'pouch' | 'craft' | 'drops';
const SEEN_KEY = 'skyreach.gx.codexSeen';
/** The codex the player has looked at (per device; the Gems button's "new" dot compares against it). */
export function codexSeen(): Record<string, number> {
  if (seenMem) return seenMem;
  try { seenMem = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as Record<string, number>; } catch { seenMem = {}; }
  return seenMem!;
}
let seenMem: Record<string, number> | null = null;
export function markCodexSeen(codex: Record<string, number>): void {
  seenMem = { ...codex };
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(codex)); } catch { /* private mode: remembered for this session */ }
}
export const codexNew = (codex: Record<string, number>): boolean => {
  const seen = codexSeen();
  return D.GEM_TYPES.some((t) => (codex[t] & ~(seen[t] ?? 0)) !== 0);
};
const gemStatText = (t: GemType, tier: number) => Object.entries(gemValue(t, tier)).map(([k, v]) => `${D.STAT[k as D.StatId].name} ${statValueText(k as D.StatId, v as number)}`).join(' · ');

export function openGems(c: UiCtx, s: Sheet, arg?: string): void {
  const { host } = c;
  let tab: Tab = (arg as Tab) || 'codex';
  const upWallet = wallet(host, s.aside, ['glimmer']);
  s.el.classList.add('gx-gemsheet');
  const t = tabs(s.body, [['codex', 'Codex'], ['pouch', 'Pouch'], ['craft', 'Craft'], ['drops', 'Drops']], (v) => { tab = v; s.update(); }, 'gx-gems-tab');
  const pane = h('div', { class: 'gx-pane' });
  s.body.append(pane);
  // ---- shared 6 x 8 grid (codex and pouch) ----
  let sel: [GemType, number] | null = null;
  const prog = bar(0, '', 'gx-codexbar');
  const grid = h('div', { class: 'gx-gemgrid', tid: 'gx-codex' });
  const detail = h('div', { class: 'gx-gemdetail', tid: 'gx-gem-detail' });
  const cells = new Map<string, HTMLButtonElement>();
  grid.append(h('span', {}), ...Array.from({ length: D.GEM_TIERS }, (_, i) => h('span', { class: 'gx-colhead' }, roman(i + 1))));
  for (const ty of D.GEM_TYPES) {
    grid.append(h('span', { class: 'gx-rowhead', title: D.GEM[ty].name }, icon(host, gemIcon(ty, 2))));
    for (let tier = 1; tier <= D.GEM_TIERS; tier++) {
      const b = h('button', { class: 'gx-gcell', tid: `gx-cell-${ty}-${tier}`, 'aria-label': `${D.GEM[ty].name} tier ${tier}` }, icon(host, gemIcon(ty, tier)), h('small', {}));
      b.style.setProperty('--gc', D.GEM[ty].color);
      press(host, b, () => { sel = [ty, tier]; s.update(); });
      cells.set(`${ty}${tier}`, b);
      grid.append(b);
    }
  }
  // ---- craft ----
  let cType: GemType = 'ruby', cTier = 1;
  const typeRow = h('div', { class: 'gx-chiprow wrap' });
  const tierRow = h('div', { class: 'gx-chiprow wrap' });
  const slots = [0, 1, 2].map(() => h('span', { class: 'gx-mslot' }));
  const outSlot = h('span', { class: 'gx-mout', tid: 'gx-craft-out' });
  const merge = h('div', { class: 'gx-merge', tid: 'gx-craft-stage' }, h('div', { class: 'gx-mins' }, ...slots), h('span', { class: 'gx-arrow big' }, '→'), outSlot);
  const cinfo = h('p', { class: 'gx-split' });
  const ccost = h('div', { class: 'gx-costs' });
  const craft = btn('Craft', 'primary', 'gx-craft-go');
  const craftAll = btn('Craft all', 'secondary', 'gx-craft-all');
  for (const ty of D.GEM_TYPES) {
    const b = h('button', { class: 'gx-chip gem', tid: `gx-craft-type-${ty}`, 'data-t': ty }, icon(host, gemIcon(ty, 2)), h('span', {}, D.GEM[ty].name));
    press(host, b, () => { cType = ty; s.update(); });
    typeRow.append(b);
  }
  const doCraft = async () => {
    const quick = calm(host);
    const tl = new Timeline();
    merge.classList.add('merging');
    host.sfx('merge');
    await tl.wait(quick ? 0 : 420);
    const r = c.act((g) => craftGem(g, cType, cTier), null);
    merge.classList.remove('merging');
    if (!r.ok) return;
    host.sfx('craft');
    replay(merge, 'flash');
    replay(outSlot, 'gx-pop');
    burst(outSlot, D.GEM[cType].color, 12, host, { dist: 60 });
    if (r.events.some((e) => e.t === 'gem' && e.first)) c.layer.toast(`New codex entry: ${D.GEM[cType].name} T${cTier + 1}`, { icon: gemIcon(cType, cTier + 1), tid: 'gx-toast-codex' });
  };
  press(host, craft, () => void doCraft(), null);
  press(host, craftAll, () => {
    const g = host.gear();
    const plan = craftAllPlan(g.gems[cType], g.wallet.glimmer);
    if (!plan.crafts) return;
    c.act((gg) => {
      const ev: D.GearEvent[] = [];
      for (let tier = 1; tier < D.GEM_TIERS; tier++) while (gg.gems[cType][tier - 1] >= D.GEM_CRAFT_IN) { const r = craftGem(gg, cType, tier); if (!r.ok) break; ev.push(...r.events); }
      return { ok: true, events: ev };
    }, 'craft');
    replay(merge, 'flash');
    burst(outSlot, D.GEM[cType].color, 16, host, { dist: 70 });
    c.layer.toast(`Crafted ${plan.crafts} ${D.GEM[cType].name} gem${plan.crafts === 1 ? '' : 's'}`, { icon: gemIcon(cType, 3) });
  }, null);
  // ---- drops ----
  let dStage = stageOf(host.ctx().bestFloor).n;
  const stageRow = h('div', { class: 'gx-chiprow' });
  const chances = h('div', { class: 'gx-chances' });
  const table = h('div', { class: 'gx-droptable', tid: 'gx-drop-table' });

  s.update = () => {
    const g = host.gear();
    upWallet();
    t.set(tab);
    t.badge('codex', codexNew(g.codex));
    pane.replaceChildren();
    if (tab === 'codex' || tab === 'pouch') {
      const lit = codexCount(g);
      setBar(prog, lit / 48, `${lit} / 48 found`);
      for (const ty of D.GEM_TYPES) for (let tier = 1; tier <= D.GEM_TIERS; tier++) {
        const b = cells.get(`${ty}${tier}`)!;
        const on = codexLit(g, ty, tier);
        const n = g.gems[ty][tier - 1];
        b.classList.toggle('lit', on);
        b.classList.toggle('sel', !!sel && sel[0] === ty && sel[1] === tier);
        b.classList.toggle('zero', tab === 'pouch' && !n);
        setText(b.children[1], tab === 'pouch' ? (n ? `x${fmtNum(n)}` : '') : on ? roman(tier) : '?');
      }
      grid.dataset.mode = tab;
      pane.append(...(tab === 'codex' ? [prog] : [h('p', { class: 'gx-note' }, 'Gems in your pouch by type and tier. Socket them from an item card; swapping is free.')]), grid, detail);
      if (sel) {
        const [ty, tier] = sel;
        const on = codexLit(g, ty, tier);
        detail.replaceChildren(icon(host, gemIcon(ty, tier)), h('div', {},
          h('b', { style: `color:${D.GEM[ty].color}` }, on ? `${D.GEM[ty].name} · Tier ${tier}` : `??? · Tier ${tier}`),
          h('p', {}, gemStatText(ty, tier)), h('p', { class: 'gx-muted' }, `${whereGem(ty, tier) || 'Craft only'}${tier === 8 ? ' (Tier 8 exists only by crafting)' : ''}`),
          h('p', { class: 'gx-muted' }, `In your pouch: ${g.gems[ty][tier - 1]}`)));
        detail.hidden = false;
      } else detail.hidden = true;
      if (tab === 'codex' && codexNew(g.codex)) { markCodexSeen(g.codex); c.refresh(); } // clears the cluster's dot
    } else if (tab === 'craft') {
      for (const b of Array.from(typeRow.children) as HTMLElement[]) b.setAttribute('aria-pressed', String(b.dataset.t === cType));
      tierRow.replaceChildren(...Array.from({ length: D.GEM_TIERS - 1 }, (_, i) => {
        const tier = i + 1, n = g.gems[cType][i];
        const b = h('button', { class: `gx-chip ${n >= D.GEM_CRAFT_IN ? 'ready' : ''}`, tid: `gx-craft-tier-${tier}`, 'aria-pressed': String(tier === cTier) }, `T${tier} · ${n}`);
        press(host, b, () => { cTier = tier; s.update(); });
        return b;
      }));
      const have = g.gems[cType][cTier - 1];
      slots.forEach((sl, i) => { setIcon(host, sl, gemIcon(cType, cTier)); sl.classList.toggle('have', have > i); });
      setIcon(host, outSlot, gemIcon(cType, cTier + 1));
      outSlot.classList.toggle('known', codexLit(g, cType, cTier + 1));
      merge.style.setProperty('--gc', D.GEM[cType].color);
      const cost = D.gemCraftCost(cTier);
      setText(cinfo, `${D.GEM_CRAFT_IN} ${D.GEM[cType].name} T${cTier} → 1 T${cTier + 1} (${gemStatText(cType, cTier + 1)}). You have ${have}.`);
      ccost.replaceChildren(costChip(host, g, 'glimmer', cost));
      craft.disabled = have < D.GEM_CRAFT_IN || g.wallet.glimmer < cost;
      const plan = craftAllPlan(g.gems[cType], g.wallet.glimmer);
      craftAll.disabled = !plan.crafts;
      setText(craftAll, plan.crafts ? `Craft all (${plan.crafts})` : 'Craft all');
      pane.append(typeRow, tierRow, merge, cinfo, ccost, h('div', { class: 'gx-row2' }, craftAll, craft));
    } else {
      const now = stageOf(host.ctx().bestFloor).n;
      stageRow.replaceChildren(...D.GEM_STAGE.map((_, i) => {
        const n = i + 1;
        const b = h('button', { class: `gx-chip ${n === now ? 'here' : ''}`, tid: `gx-drop-stage-${n}`, 'aria-pressed': String(n === dStage) }, n === D.GEM_STAGE.length ? `${n}+` : String(n));
        press(host, b, () => { dStage = n; s.update(); });
        return b;
      }));
      const tbl = gemDropTable(dStage);
      chances.replaceChildren(...([['warden', 'Warden'], ['keeper', 'Keeper'], ['stageBoss', 'Stage boss'], ['elite', 'Elite']] as const).map(([k, label]) =>
        h('span', { class: 'gx-rchip' }, h('span', {}, label), h('b', {}, k === 'stageBoss' ? `${odds(tbl.chance[k])} + ${odds(D.GEM_DROP.stageBossSecond)}` : odds(tbl.chance[k])))));
      table.replaceChildren(...tbl.cells.map((cell) => h('div', { class: 'gx-droprow' }, icon(host, gemIcon(cell.gem, cell.tier)),
        h('span', {}, `${D.GEM[cell.gem].name} T${cell.tier}`), h('b', {}, odds(cell.p)))));
      pane.append(h('p', { class: 'gx-note' }, `Gems drop only from Guardians, stage bosses and elites. The stage of the boss sets the type and tier. Daily cap ${D.GEM_DROP.dailyCap}. Your stage: ${now}.`),
        stageRow, h('p', { class: 'gx-lbl' }, 'Chance of a gem per kill'), chances, h('p', { class: 'gx-lbl' }, `Stage ${dStage}${dStage === D.GEM_STAGE.length ? '+' : ''}: which gem`), table);
    }
  };
  s.update();
}
