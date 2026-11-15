/**
 * Item card with COMPARE (UI spec §5; video lane V1: the equipped item above a "NEW" card, green/red arrows per stat) and
 * the socket picker (§7: free swaps, slot-typed sockets, one gem of each type per item).
 */
import { h, setText } from '../dom';
import * as D from '../../core/gear-data';
import type { GemType, Item } from '../../core/gear-data';
import { equip, isEquipped, itemById, itemName, itemScore, kindOf, unequip, gemValue } from '../../core/gear';
import { salvage, setLock } from '../../core/enchant';
import { openSocket, socketGem, unsocketGem } from '../../core/gems';
import { icon } from './art';
import { btn, press, rarityAttr, tile, updateTile, type UiCtx } from './common';
import { burst, replay } from './fx';
import { deltaText, fmtNum, gemIcon, itemSubline, roman, statValueText, uniqueLines } from './format';
import { compareLines, compareTarget } from './model';
import { wallet, type Sheet } from './sheet';

let compareOn = true;

export function openItem(c: UiCtx, s: Sheet, id: number): void {
  const { host } = c;
  if (host.gear().items.find((i) => i.id === id)?.fresh) c.act((g) => { const it = itemById(g, id); if (it) it.fresh = false; return { ok: true, events: [] }; }, null);
  s.el.classList.add('gx-itemsheet');
  const upWallet = wallet(host, s.aside, ['glimmer', 'starsilver']);
  // equipped strip (compare against)
  const eqTile = tile(host, null, { size: 'sm' });
  const eqName = h('b', { class: 'gx-eqname' });
  const eqPow = h('span', { class: 'gx-eqpow' });
  const cmpToggle = h('button', { class: 'gx-switch', tid: 'gx-cmp-toggle', role: 'switch' }, h('i', {}), h('span', {}, 'vs equipped'));
  const eqStrip = h('div', { class: 'gx-eqstrip', tid: 'gx-cmp-equipped' }, h('span', { class: 'gx-eqlabel' }, 'Equipped'), eqTile, h('div', { class: 'gx-eqtxt' }, eqName, eqPow));
  // the card
  const big = tile(host, null, { size: 'lg', tid: 'gx-item-tile' });
  const ribbon = h('span', { class: 'gx-ribbon', tid: 'gx-item-new' }, 'NEW');
  const name = h('h3', { class: 'gx-iname', tid: 'gx-item-name' });
  const sub = h('p', { class: 'gx-isub' });
  const setLine = h('p', { class: 'gx-iset' });
  const powN = h('b', { class: 'gx-ipow-n' });
  const powD = h('span', { class: 'gx-delta' });
  const head = h('div', { class: 'gx-ihead' }, big, h('div', { class: 'gx-ititle' }, name, sub, setLine), h('div', { class: 'gx-ipow' }, h('span', {}, 'Power'), powN, powD));
  const statsHead = h('div', { class: 'gx-shead' }, h('span', { class: 'gx-lbl' }, 'Stats'), cmpToggle);
  const stats = h('div', { class: 'gx-stats', tid: 'gx-item-stats' });
  const effect = h('div', { class: 'gx-effect', tid: 'gx-item-effect' });
  const socks = h('div', { class: 'gx-sockets', tid: 'gx-item-sockets' });
  const card = h('div', { class: 'gx-icard' }, ribbon, head, statsHead, stats, effect, socks);
  // actions
  const eqBtn = btn('Equip', 'primary wide', 'gx-item-equip');
  const acts = {
    enchant: btn('Enchant', 'secondary', 'gx-item-enchant'), gems: btn('Gems', 'secondary', 'gx-item-gems'),
    reshape: btn('Reshape', 'secondary', 'gx-item-reshape'), rebind: btn('Rebind', 'secondary', 'gx-item-rebind'),
    lock: btn('Lock', 'secondary', 'gx-item-lock'), salvage: btn('Salvage', 'danger', 'gx-item-salvage'),
  };
  const why = h('p', { class: 'gx-why', tid: 'gx-item-why' });
  s.body.append(eqStrip, card, why);
  s.foot.hidden = false;
  s.el.classList.add('gx-has-foot');
  s.foot.classList.add('gx-actions');
  s.foot.append(eqBtn, h('div', { class: 'gx-actgrid' }, ...Object.values(acts)));

  const live = (): Item | undefined => itemById(host.gear(), id);
  press(host, cmpToggle, () => { compareOn = !compareOn; s.update(); });
  press(host, eqBtn, () => {
    const g = host.gear(), it = live();
    if (!it) return;
    if (isEquipped(g, id)) {
      const slot = D.SLOT_IDS.find((x) => g.equipped[x] === id)!;
      c.act((gg) => unequip(gg, slot), 'unequip');
    } else {
      const { slot } = compareTarget(g, it);
      if (c.act((gg) => equip(gg, slot, id), 'equip').ok) {
        replay(big, 'gx-pop');
        burst(big, D.RARITY[it.rarity].color, 10, host);
      }
    }
  }, null);
  press(host, acts.enchant, () => void c.open('enchant', `${id}:enchant`));
  press(host, acts.reshape, () => void c.open('enchant', `${id}:reshape`));
  press(host, acts.rebind, () => void c.open('enchant', `${id}:rebind`));
  press(host, acts.gems, () => { const it = live(); if (it) socketPicker(c, id, Math.max(0, it.sockets.findIndex((x) => !x))); });
  press(host, acts.lock, () => { const it = live(); if (it) c.act((g) => setLock(g, id, !it.locked), 'lock'); }, null);
  press(host, acts.salvage, async () => {
    const it = live();
    if (!it) return;
    const ok = await c.layer.confirm({ title: `Salvage ${itemName(it)}?`, ok: 'Salvage', danger: true, tid: 'gx-confirm-salvage1', text: 'It turns into Glimmer (and Starsilver for Rare+). Its gems return to your pouch.' });
    if (ok && c.act((g) => salvage(g, [id]), 'salvage').ok) s.close();
  }, null);

  s.update = () => {
    const g = host.gear();
    const it = live();
    if (!it) { s.close(); return; }
    upWallet();
    const kind = kindOf(it);
    const eq = isEquipped(g, id);
    const { other } = compareTarget(g, it);
    const vs = compareOn && other && other !== it ? other : null;
    s.setTitle(eq ? 'Equipped' : 'Item');
    // equipped strip
    eqStrip.hidden = !other || other === it;
    if (other && other !== it) {
      updateTile(host, eqTile, other, null);
      setText(eqName, itemName(other));
      rarityAttr(eqName, other.rarity);
      setText(eqPow, `Power ${fmtNum(itemScore(other))}${other.plus ? ` · +${other.plus}` : ''}`);
    }
    cmpToggle.setAttribute('aria-checked', String(compareOn));
    cmpToggle.hidden = !other || other === it;
    ribbon.hidden = !(other !== it && !eq);
    setText(ribbon, other ? 'NEW' : 'EMPTY SLOT');
    // header
    updateTile(host, big, it, null);
    setText(name, itemName(it));
    rarityAttr(name, it.rarity);
    rarityAttr(card, it.rarity);
    setText(sub, itemSubline(it, kind));
    if (it.set) {
      const set = D.SETS[it.set];
      const n = Object.values(g.equipped).filter((x) => x !== null && itemById(g, x)?.set === it.set).length + (eq ? 0 : 1);
      setLine.replaceChildren(h('b', { style: `color:${set.color}` }, `${set.name} set · ${Math.min(n, 4)}/4`),
        h('span', { class: n >= 2 ? 'on' : '' }, `2: ${set.two.text}`), h('span', { class: n >= 4 ? 'on' : '' }, `4: ${set.four.text}`));
      setLine.hidden = false;
    } else setLine.hidden = true;
    const sc = itemScore(it);
    setText(powN, fmtNum(sc));
    const pd = vs ? sc - itemScore(vs) : 0;
    setText(powD, vs && pd ? `${pd > 0 ? '▲' : '▼'} ${fmtNum(Math.abs(pd))}` : '');
    powD.className = `gx-delta ${pd > 0 ? 'up' : pd < 0 ? 'down' : ''}`;
    // stats
    const lines = compareLines(it, vs);
    const own = new Set([it.main.stat, ...it.subs.map((l) => l.stat)]);
    stats.replaceChildren(...lines.map((l) => {
      const role = l.stat === it.main.stat ? 'main' : own.has(l.stat) ? 'sub' : l.value ? 'gem' : 'lost';
      const d = vs ? l.delta : 0;
      return h('div', { class: `gx-sline ${role}` },
        h('span', { class: 'gx-sname' }, D.STAT[l.stat].name),
        h('b', { class: 'gx-sval' }, l.value ? statValueText(l.stat, l.value) : '—'),
        h('span', { class: `gx-delta ${d > 1e-9 ? 'up' : d < -1e-9 ? 'down' : ''}` }, Math.abs(d) > 1e-9 ? `${d > 0 ? '▲' : '▼'} ${deltaText(l.stat, d)}` : ''));
    }));
    // unique / Celestial effect
    const u = uniqueLines(it);
    effect.hidden = !u;
    if (u) effect.replaceChildren(h('b', {}, it.rarity === D.CELESTIAL ? 'Celestial signature' : 'Unique effect'), h('p', {}, u.now), ...(u.next ? [h('p', { class: 'gx-next' }, u.next)] : []));
    // sockets
    socks.replaceChildren(h('span', { class: 'gx-lbl' }, 'Gems'), ...it.sockets.map((sk, i) => {
      const b = h('button', { class: `gx-socket ${sk ? 'full' : ''}`, tid: `gx-socket-${i}`, 'aria-label': sk ? `${D.GEM[sk[0]].name} T${sk[1]}` : 'Empty socket' },
        sk ? icon(host, gemIcon(sk[0], sk[1])) : h('i', {}), sk ? h('small', {}, `T${sk[1]}`) : null);
      press(host, b, () => socketPicker(c, id, i));
      return b;
    }));
    if (!it.sockets.length) socks.append(h('span', { class: 'gx-note' }, 'No sockets (Uncommon and up)'));
    if (it.rarity >= 2 && !it.extraSocket) {
      const o = h('button', { class: 'gx-pill gold', tid: 'gx-open-socket' }, `Open socket · ${D.EXTRA_SOCKET_SKYHEARTS}`, icon(host, 'cur-skyhearts'));
      o.toggleAttribute('disabled', g.wallet.skyhearts < D.EXTRA_SOCKET_SKYHEARTS);
      press(host, o, async () => {
        if (await c.layer.confirm({ title: 'Open a socket?', ok: `Open · ${D.EXTRA_SOCKET_SKYHEARTS} Skyhearts`, text: `An extra gem socket on this item for ${D.EXTRA_SOCKET_SKYHEARTS} Skyhearts.`, tid: 'gx-confirm-socket' })) c.act((gg) => openSocket(gg, id), 'socket');
      }, null);
      socks.append(o);
    }
    // actions + why-not lines
    setText(eqBtn, eq ? 'Unequip' : other ? 'Equip (swap)' : 'Equip');
    eqBtn.classList.toggle('primary', !eq);
    eqBtn.classList.toggle('secondary', eq);
    const cap = D.RARITY[it.rarity].cap;
    const reasons: string[] = [];
    acts.enchant.disabled = it.plus >= cap;
    if (it.plus >= cap) reasons.push(`Enchant: at its cap (+${cap}).`);
    acts.reshape.hidden = it.rarity === D.CELESTIAL;
    acts.reshape.disabled = !it.subs.length;
    const peers = g.items.filter((o) => o.id !== id && kindOf(o) === kind && o.plus !== it.plus);
    acts.rebind.disabled = !peers.length;
    if (!peers.length) reasons.push(`Rebind: no other ${kind === 'weapon' ? 'weapon' : kind} with a different level.`);
    acts.gems.disabled = !it.sockets.length;
    setText(acts.lock, it.locked ? 'Unlock' : 'Lock');
    acts.salvage.hidden = it.locked;
    acts.salvage.disabled = eq;
    if (eq && !it.locked) reasons.push('Salvage: unequip it first.');
    if (it.locked) reasons.push('Locked: never salvaged, by hand or in bulk.');
    setText(why, reasons.join(' '));
  };
  s.update();
}

/** Socketing: the pouch filtered to what this slot accepts; others greyed with the reason. Swaps are free. */
export function socketPicker(c: UiCtx, id: number, index: number): void {
  const { host } = c;
  const s = c.layer.open({ id: 'socket', title: 'Socket a gem' });
  const info = h('p', { class: 'gx-note' });
  const cur = h('div', { class: 'gx-sockcur' });
  const list = h('div', { class: 'gx-gemlist', tid: 'gx-socket-list' });
  s.body.append(info, cur, list);
  s.update = () => {
    const g = host.gear(), it = itemById(g, id);
    if (!it || index >= it.sockets.length) { s.close(); return; }
    const kind = kindOf(it);
    const fits = D.SOCKET_TYPES[kind];
    setText(info, `Socket ${index + 1} of ${it.sockets.length}. ${kind[0].toUpperCase()}${kind.slice(1)} sockets take ${fits.map((t) => D.GEM[t].name).join(', ')}. Swapping is free: the old gem returns to your pouch.`);
    const now = it.sockets[index];
    cur.replaceChildren();
    if (now) {
      const rm = h('button', { class: 'gx-btn secondary', tid: 'gx-unsocket' }, 'Remove');
      press(host, rm, () => c.act((gg) => unsocketGem(gg, id, index), 'socket'), null);
      cur.append(icon(host, gemIcon(now[0], now[1])), h('b', {}, `${D.GEM[now[0]].name} T${now[1]} socketed`), rm);
    }
    const rows: HTMLElement[] = [];
    for (const t of D.GEM_TYPES) for (let tier = D.GEM_TIERS; tier >= 1; tier--) {
      const n = g.gems[t][tier - 1];
      if (!n) continue;
      const fit = fits.includes(t);
      const dupe = it.sockets.some((x, i) => i !== index && x?.[0] === t);
      const v = gemValue(t, tier);
      const b = h('button', { class: `gx-gemrow ${fit && !dupe ? '' : 'nofit'}`, tid: `gx-gem-${t}-${tier}` },
        icon(host, gemIcon(t, tier)), h('span', { class: 'gx-gname' }, `${D.GEM[t].name} T${tier}`),
        h('span', { class: 'gx-gval' }, !fit ? "doesn't fit" : dupe ? 'one per item' : Object.entries(v).map(([k, x]) => `${D.STAT[k as D.StatId].name} ${statValueText(k as D.StatId, x as number)}`).join(', ')),
        h('b', { class: 'gx-gcount' }, `x${n}`));
      b.disabled = !fit || dupe;
      press(host, b, () => {
        if (c.act((gg) => socketGem(gg, id, index, t as GemType, tier), 'socket').ok) s.close();
      }, null);
      rows.push(b);
    }
    list.replaceChildren(...(rows.length ? rows : [h('p', { class: 'gx-empty' }, 'Your pouch is empty. Gems drop from Guardians, stage bosses and elites.')]));
  };
  s.update();
}
