/** Hero (paper-doll): 8 slots around the climber, Power, the 4 multiples, set bonuses and the GearMods line (UI spec §3). */
import { h, setText } from '../dom';
import * as D from '../../core/gear-data';
import type { SlotId } from '../../core/gear-data';
import { activeMult, equipBest, gearModsCached, gearScore, idleMult, itemById, survivalMult } from '../../core/gear';
import { icon, portrait, setIcon } from './art';
import { btn, press, tile, updateTile, type UiCtx } from './common';
import { countTo, replay } from './fx';
import { fmtNum, modsSummary, pct, SLOT_NAME } from './format';
import { DOLL_LEFT, DOLL_RIGHT, setChips } from './model';

const x2 = (v: number) => `x${v >= 10 ? v.toFixed(1) : v.toFixed(2)}`;

export function heroView(c: UiCtx, parent: HTMLElement): { update(): void } {
  const { host } = c;
  // the hub row: the rarely used screens open from here so the bottom bar stays at 5 tabs (UI spec §2)
  const hub = h('div', { class: 'gx-hubrow' });
  for (const [scr, ic, label] of [['summon', 'summon', 'Summon'], ['quests', 'quests', 'Quests'], ['forge', 'forge', 'Forge'], ['caches', 'cache-drift', 'Caches'], ['trader', 'trader', 'Trader']] as const) {
    const b = h('button', { class: 'gx-hubbtn', tid: `gx-hero-${scr}` }, icon(host, ic), h('span', {}, label));
    press(host, b, () => void c.open(scr));
    hub.append(b);
  }
  const slots = new Map<SlotId, HTMLElement>();
  const col = (ids: readonly SlotId[]) => h('div', { class: 'gx-dollcol' }, ...ids.map((s) => {
    const t = tile(host, null, { size: 'md', tid: `gx-slot-${s}` });
    t.classList.add('gx-slot');
    t.setAttribute('role', 'button');
    (t.children[1] as HTMLElement).dataset.kind = D.kindOfSlot(s);
    press(host, t, () => {
      const id = host.gear().equipped[s];
      if (id !== null) void c.open('item', id); else void c.open('inventory', D.kindOfSlot(s));
    });
    slots.set(s, t);
    return t;
  }));
  const pic = h('div', { class: 'gx-portrait', 'aria-hidden': 'true' });
  const power = h('b', { class: 'gx-power-n', tid: 'gx-power' });
  const centre = h('div', { class: 'gx-dollmid' }, h('div', { class: 'gx-pedestal' }), pic,
    h('div', { class: 'gx-power' }, h('span', {}, 'Power'), power));
  const doll = h('div', { class: 'gx-doll' }, col(DOLL_LEFT), centre, col(DOLL_RIGHT));
  const mult = (label: string, tid: string) => {
    const v = h('b', { tid });
    return [h('div', { class: 'gx-mult' }, h('span', {}, label), v), v] as const;
  };
  const [mTap, vTap] = mult('Tap', 'gx-mult-tap');
  const [mCrit, vCrit] = mult('Crit', 'gx-mult-crit');
  const [mCrew, vCrew] = mult('Crew', 'gx-mult-crew');
  const [mHp, vHp] = mult('HP', 'gx-mult-hp');
  const sets = h('div', { class: 'gx-setchips' });
  const mods = h('p', { class: 'gx-mods', tid: 'gx-mods' });
  const auto = btn('Auto-equip', 'secondary', 'gx-auto-equip');
  const inv = btn('Inventory', 'primary', 'gx-open-inventory');
  press(host, auto, () => {
    const r = c.act((g) => equipBest(g), 'equip');
    if (r.ok && !r.events.length) c.layer.toast('Already wearing your best');
  }, null);
  press(host, inv, () => void c.open('inventory'));
  parent.append(hub, doll, h('div', { class: 'gx-mults' }, mTap, mCrit, mCrew, mHp), sets, mods, h('div', { class: 'gx-row2' }, auto, inv));

  let lastPower = -1;
  const update = () => {
    const g = host.gear();
    portrait(host, pic);
    for (const [s, t] of slots) {
      const id = g.equipped[s];
      const it = id === null ? null : itemById(g, id) ?? null;
      updateTile(host, t, it, null);
      if (!it) setIcon(host, t.children[1] as HTMLElement, `kind-${D.kindOfSlot(s)}`);
      t.setAttribute('aria-label', `${SLOT_NAME[s]}: ${it ? `${D.RARITY[it.rarity].name}${it.plus ? ` +${it.plus}` : ''}` : 'empty'}`);
    }
    const m = gearModsCached(g);
    const p = gearScore(g);
    countTo(power, p, fmtNum, host);
    if (lastPower >= 0 && p > lastPower) replay(power.parentElement!, 'gx-bump');
    lastPower = p;
    setText(vTap, x2(activeMult(m)));
    setText(vCrit, pct(0.05 + m.critChance));
    setText(vCrew, x2(idleMult(m)));
    setText(vHp, x2(survivalMult(m)));
    sets.replaceChildren(...setChips(g).map((sc) => {
      const s = D.SETS[sc.set];
      const chip = h('span', { class: `gx-setchip ${sc.four ? 'four' : sc.two ? 'two' : ''}`, title: sc.four ? s.four.text : s.two.text },
        icon(host, `set-${sc.set}`), h('span', {}, `${s.name} ${Math.min(sc.n, 4)}/4`));
      chip.style.setProperty('--set', s.color);
      return chip;
    }));
    const lines = modsSummary(m);
    setText(mods, lines.length ? lines.join(' · ') : 'Equip gear to grow your climber.');
  };
  update();
  return { update };
}
