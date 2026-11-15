/** Boons, Summit and Menu tabs. */
import { engine } from '../core';
import { BOON_IDS, SUMMIT_IDS } from '../core/api';
import type { BoonId, GameState, GameView, SummitId } from '../core/api';
import { BUILD_LABEL } from '../app/platform';
import { h, setShown, setText, span } from './dom';
import { art, artFirst } from './icons';
import { paintPortrait } from './roster/art';
import { TID } from './testids';
import type { Safety } from './safety';
import type { Actions } from './types';
import type { createAbilityInfo, InfoContent } from './abilities';

import { fmt } from './fmt';

/** A glyph that is a CSS shape until its manifest icon loads; boons get a hue of their own. */
export function glyph(id: BoonId | SummitId | 'sparks' | 'embers', cls = ''): HTMLElement {
  const g = h('span', { class: `ico ${cls}`.trim(), 'data-ico': id });
  const bi = (BOON_IDS as readonly string[]).indexOf(id);
  if (bi >= 0) g.style.setProperty('--hue', String(bi * 30));
  art(g, ((BOON_IDS as readonly string[]).includes(id) ? `boon-${id}` : SUMMIT_IDS.includes(id as SummitId) ? `summit-${id}` : id) as Parameters<typeof art>[1]);
  return g;
}

/** Hunter 86: "Cost: X gold" with the gold icon; greyed when the purse is short. */
export function goldLine(el: HTMLElement, cost: number, gold: number): void {
  if (!el.firstChild) { const ic = h('span', { class: 'ico', 'data-ico': 'gold' }); art(ic, 'gold'); el.append(h('span', {}, 'Cost: '), ic, h('b', {}), h('span', {}, ' gold')); }
  setText(el.children[2] as HTMLElement, fmt(cost));
  el.classList.toggle('short', gold < cost);
}

// ---------- Atlas: the Sky Atlas chart (route + picks) and the abilities codex, Guard and combo info ----------
export function createAtlasPanel(info: ReturnType<typeof createAbilityInfo>, openAtlas: () => void, reroll: () => void = () => undefined) {
  const pts = h('b', { class: 'nm' });
  const next = h('span', { class: 'u' });
  const openBtn = h('button', { class: 'cta', type: 'button', tid: TID.atlasPanelOpen, onClick: openAtlas }, 'Open the Sky Atlas');
  const head = h('div', { class: 'card at-head' }, h('span', { class: 'ico', 'data-ico': 'atlas' }), h('span', { class: 'txt' }, pts, next), openBtn);
  const route = h('div', { class: 'at-route', tid: 'atlas-route' });
  const routeNote = h('p', { class: 'explain' }, 'Beat a Guardian to earn a pick, then ride a wind current to an island. Your path lasts until you Reforge.');
  // Hunter 86: gold buys a new route (the path clears, its picks come back to spend again)
  const rerollCost = h('span', { class: 'cost-line' });
  const rerollBtn = h('button', { class: 'ghost wide', type: 'button', tid: 'atlas-reroll', onClick: () => reroll() }, 'Reroll the path');
  const rerollBox = h('div', { class: 'at-reroll' }, rerollBtn, rerollCost);
  rerollBox.hidden = true;
  const codex = h('button', { class: 'card set-open', type: 'button', tid: TID.codexOpen, onClick: info.openCodex },
    h('span', { class: 'txt' }, h('b', { class: 'nm' }, 'Abilities'), h('span', { class: 'u' }, 'What each ability does, with its numbers')), h('span', { class: 'chev', 'aria-hidden': 'true' }, '\u203a'));
  const guardRow = h('button', { class: 'card set-open', type: 'button', tid: 'guard-info' }, h('span', { class: 'txt' }, h('b', { class: 'nm' }, 'Guard'), h('span', { class: 'u' }, 'Hold to see the timing windows')));
  const comboRow = h('button', { class: 'card set-open', type: 'button', tid: 'combo-info' }, h('span', { class: 'txt' }, h('b', { class: 'nm' }, 'Combo'), h('span', { class: 'u' }, 'Hold to see how the multiplier builds')));
  let lastV: GameView | null = null;
  info.explain(guardRow, () => guardInfo(lastV!));
  info.explain(comboRow, () => comboInfo(lastV!));
  const el = h('section', { class: 'panel scroll', role: 'tabpanel', tid: TID.panel('atlas'), id: 'panel-atlas' },
    h('h2', { class: 'ribbon' }, 'Sky Atlas'), head, route, routeNote, rerollBox, h('div', { class: 'sect' }, h('h3', {}, 'Abilities'), codex, guardRow, comboRow));
  let key = '';
  function update(v: GameView, showing: boolean): void {
    lastV = v;
    if (!showing || !v.atlas) return;
    const a = v.atlas;
    setText(pts, a.points > 0 ? `${a.points} pick${a.points === 1 ? '' : 's'} ready` : 'No picks waiting');
    setText(next, a.points > 0 ? `Spend it now · the next comes from the floor ${a.nextPickFloor} Guardian` : `Next pick: the Guardian of floor ${a.nextPickFloor}`);
    openBtn.classList.toggle('glow', a.canPick);
    const taken = a.nodes.filter((n) => n.state === 'taken');
    const cost = (v as { goldCosts?: Record<string, number> }).goldCosts?.atlasReroll;
    setShown(rerollBox, taken.length > 0 && cost !== undefined);
    if (cost !== undefined) { goldLine(rerollCost, cost, v.gold); rerollBtn.disabled = v.gold < cost; }
    const k = taken.map((n) => `${n.id}${n.rank}`).join();
    if (k === key) return;
    key = k;
    setShown(routeNote, !taken.length);
    route.replaceChildren(...taken.map((n) => h('div', { class: 'card at-node' }, h('span', { class: 'txt' },
      h('b', { class: 'nm' }, n.rank > 1 ? `${n.name} \u00d7${n.rank}` : n.name), h('span', { class: 'u' }, n.text)))));
  }
  return { el, update };
}
/** The Guard card: every tier's windows from the view (the numbers the engine uses). */
export function guardInfo(v: GameView): InfoContent {
  const g = v.guard;
  return {
    title: 'Guard', text: g.text, ico: 'guard',
    stats: [['Perfect', `\u00b1${g.perfectMs} ms`], ['Good', `\u00b1${g.goodMs} ms`], ['Miss', `Off-balance ${g.offBalanceS.toFixed(1)} s`]],
  };
}
export function comboInfo(v: GameView): InfoContent {
  const c = v.combo;
  return {
    title: 'Combo', text: c.text, ico: 'combo',
    stats: [['Now', `\u00d7${c.mult.toFixed(2)}`], ['Cap', `\u00d7${c.cap.toFixed(2)}`], ['Taps to cap', String(c.tapsToCap)], ['Holds', `${c.graceS.toFixed(1)} s`]],
  };
}

// ---------- Hero: the roster (allies, pets, the hero tree: full screen) and the gear paper-doll (mounted by the app) ----------
export function createHeroPanel(openRoster: (s: 'allies' | 'pets' | 'tree') => void) {
  const btn = (s: 'allies' | 'pets' | 'tree', label: string) =>
    h('button', { class: 'ro-open', type: 'button', tid: TID.rosterOpen(s), onClick: () => openRoster(s) }, h('span', { class: 'ico', 'data-ico': `roster-${s}` }), h('b', {}, label));
  const row = h('div', { class: 'ro-row', role: 'group', 'aria-label': 'Roster' }, btn('allies', 'Allies'), btn('pets', 'Pets'), btn('tree', 'Hero Tree'),
    // Hunter 87: the stat sheet (hero, allies, pet); the app listens for this event (release wiring, no port change)
    h('button', { class: 'ro-open', type: 'button', tid: 'stats-open', onClick: () => window.dispatchEvent(new CustomEvent('sky:open-stats')) }, h('span', { class: 'ico', 'data-ico': 'roster-tree' }), h('b', {}, 'Stats')));
  const gearSlot = h('div', { class: 'gear-slot' }, h('p', { class: 'explain', tid: 'hero-loading' }, 'Loading\u2026'));
  const pickName = h('b', { class: 'nm' });
  const pick = h('button', { class: 'card set-open pk-reopen', type: 'button', tid: 'pick-reopen' }, h('span', { class: 'txt' }, pickName, h('span', { class: 'u' }, 'A choice is waiting for you')), h('span', { class: 'chev', 'aria-hidden': 'true' }, '\u203a'));
  pick.hidden = true;
  const el = h('section', { class: 'panel scroll hero-panel', role: 'tabpanel', tid: TID.panel('hero'), id: 'panel-hero' }, pick, row, gearSlot);
  /** Hunter 85: while a choice card waits, the Hero tab leads with a way back to it. */
  function setPick(label: string | null, open: () => void): void {
    setShown(pick, !!label);
    if (label) { setText(pickName, label); pick.onclick = open; }
  }
  return { el, gearSlot, setPick };
}

// ---------- Summit ----------
export function createSummit(a: Actions) {
  // one colour and one icon per currency, everywhere it shows
  const sparksT = h('span');
  const embersT = h('span');
  const sparks = h('span', { class: 'cur', tid: TID.sparks, 'data-cur': 'sparks' }, glyph('sparks'), sparksT);
  const embers = h('span', { class: 'cur', tid: TID.embers, 'data-cur': 'embers' }, glyph('embers'), embersT);
  const currency = h('div', { class: 'currency' }, sparks, embers);

  const preview = h('b', { class: 'rf-preview', tid: TID.reforgePreview });
  const detail = h('span', { class: 'u' });
  const reforge = h('button', { class: 'cta', type: 'button', tid: TID.reforge, onClick: () => (document.documentElement.dataset.confirmBig === '0' ? a.reforge() : arm(true)) }, 'Reforge'); // Settings > Confirm big actions
  const confirm = h('button', { class: 'cta danger', type: 'button', tid: TID.reforgeConfirm, onClick: () => { arm(false); a.reforge(); } }, 'Confirm Reforge');
  const cancel = h('button', { class: 'ghost', type: 'button', onClick: () => arm(false) }, 'Cancel');
  const actions = h('div', { class: 'rf-actions' }, reforge, confirm, cancel);
  const warn = h('span', { class: 'u' }, 'Resets floor, gold, levels and Boons. Sparks, Embers, Summit and best floor stay.');
  warn.hidden = true;
  confirm.hidden = true;
  cancel.hidden = true;
  const card = h('div', { class: 'card rf' }, h('div', { class: 'rf-text' }, preview, detail, warn), actions);

  let armed = false;
  let armTimer = 0;
  function arm(on: boolean): void {
    armed = on;
    clearTimeout(armTimer);
    if (on) armTimer = window.setTimeout(() => { arm(false); }, 6000); // an unattended confirm disarms itself
    reforge.hidden = on;
    confirm.hidden = !on;
    cancel.hidden = !on;
    warn.hidden = !on;
  }

  // The dragon pet (G3g/G4d): one row from the egg on; growth spends Embers, so it lives beside the Summit perks.
  const dPortrait = h('span', { class: 'ico portrait dragon-mark', 'data-ico': 'dragon-egg' });
  dPortrait.style.setProperty('--c', '#ff9a52');
  art(dPortrait, 'dragon-egg');
  let dArt = 'dragon-egg';
  const dStage = h('b', { class: 'nm', tid: TID.dragonStage });
  const dPreview = h('span', { class: 'u', tid: TID.dragonPreview });
  const dLab = h('span', { class: 'lab' }, 'Grow');
  const dCost = h('b', { class: 'cost' });
  const dGrow = h('button', { class: 'buy', type: 'button', tid: TID.dragonGrow, onClick: () => a.growDragon() }, dLab, dCost);
  const dragon = h('div', { class: 'card node dragon', tid: TID.dragonCard }, dPortrait, h('span', { class: 'txt' }, h('span', { class: 'l1' }, dStage), dPreview), dGrow);
  dragon.hidden = true;

  const explain = h('p', { class: 'explain' });
  const nodes = h('div', { class: 'nodes' });
  const nodeEls = new Map<SummitId, { nm: HTMLElement; rank: HTMLElement; desc: HTMLElement; btn: HTMLButtonElement; lab: HTMLElement; cost: HTMLElement }>();
  for (const id of SUMMIT_IDS) {
    const nm = h('b', { class: 'nm' });
    const rank = h('span', { class: 'lv' });
    const desc = h('span', { class: 'u' });
    const lab = h('span', { class: 'lab' });
    const cost = h('b', { class: 'cost' });
    const btn = h('button', { class: 'buy', type: 'button', tid: TID.summitNode(id), onClick: () => a.buySummit(id) }, lab, cost);
    nodeEls.set(id, { nm, rank, desc, btn, lab, cost });
    nodes.append(h('div', { class: 'card node' }, glyph(id), h('span', { class: 'txt' }, h('span', { class: 'l1' }, nm, rank), desc), btn));
  }
  const el = h('section', { class: 'panel scroll', role: 'tabpanel', tid: TID.panel('summit'), id: 'panel-summit' }, h('h2', { class: 'ribbon' }, 'Summit'), currency, card, dragon, explain, nodes);

  function updateDragon(v: GameView): void {
    const d = v.dragon;
    setShown(dragon, !!d);
    if (!d) return;
    // N12: the ACTIVE pet's face and growth; only Vesper grows with Embers here (other pets level in battle, Hero > Pets)
    const pet = v.pet ?? null, pid = pet?.id ?? v.petEgg?.id ?? 'vesper', vesper = pid === 'vesper', egg = d.stage === 'egg';
    const want = egg || vesper ? `dragon-${d.stage === 'skyDragon' ? 'sky' : d.stage}` : `pet-${pid}-${pet?.tier ?? 1}`;
    if (want !== dArt) {
      dArt = want;
      dPortrait.replaceChildren();
      dPortrait.classList.remove('has-art', 'pt', 'pt-on');
      dPortrait.style.backgroundImage = '';
      dPortrait.classList.toggle('dragon-mark', egg || vesper);
      if (egg || vesper) { dPortrait.dataset.ico = want; artFirst(dPortrait, [want as Parameters<typeof art>[1]]); }
      else paintPortrait(dPortrait, 'pet', pid, { tier: (pet?.tier ?? 1) - 1 });
    }
    setText(dStage, egg ? `${d.name} · ${d.stageName}` : `${d.name} · ${d.stageName} · Lv ${d.level}`);
    const now = `${Math.round(d.power * 100)}%`;
    setText(dPreview, egg ? d.text : !vesper ? `${pet?.buff ?? d.text} · levels up in battle` : d.nextPower === null ? `Breath ${now} of team damage · fully grown` : `Breath ${now} → ${Math.round(d.nextPower * 100)}% of team damage`);
    dPreview.title = d.text;
    setShown(dGrow, !egg && vesper && d.nextCost !== null); // fully grown: the line says so (no greyed 'Grown' button)
    setText(dLab, d.nextCost === null ? 'Grown' : 'Grow');
    setText(dCost, d.nextCost === null ? '' : `${fmt(d.nextCost)} Embers`);
    dGrow.disabled = !d.affordable;
  }

  function update(v: GameView): void {
    updateDragon(v);
    setText(sparksT, `Sparks ${fmt(v.sparks)} · ×${v.sparkMult.toFixed(2)}`);
    setText(embersT, `Embers ${fmt(v.embers)}`);
    setText(preview, v.canReforge ? `Reforge now: +${fmt(v.reforgeSparks)} Sparks` : `Reach floor ${v.reforgeFloor} to unlock Reforge`);
    setText(detail, v.canReforge ? 'Start over faster with permanent Sparks.' : 'Sparks are permanent damage and gold bonuses.');
    reforge.disabled = !v.canReforge;
    { const early = !v.canReforge && v.floor < 15; setShown(card, !early); } // Hunter 104; D24: the whole card, not an empty box
    if (armed && !v.canReforge) arm(false);
    const anyRank = SUMMIT_IDS.some((id) => v.summit[id].rank > 0);
    const open = v.embers > 0 || anyRank || v.milestones.some((m) => m.reached);
    setShown(nodes, open);
    setShown(explain, !open);
    if (!open) setText(explain, `Reach floor ${v.milestones[0]?.floor ?? 5} to earn Embers. Spend them here on permanent perks.`);
    for (const id of SUMMIT_IDS) {
      const s = v.summit[id];
      const e = nodeEls.get(id)!;
      setText(e.nm, s.name);
      setText(e.rank, `${s.rank}/${s.maxRank}`);
      setText(e.desc, s.text);
      setText(e.lab, s.nextCost === null ? 'Maxed' : 'Embers');
      setText(e.cost, s.nextCost === null ? '' : fmt(s.nextCost));
      e.btn.disabled = !s.affordable;
    }
  }
  return { el, update, ready: (v: GameView) => v.canReforge || SUMMIT_IDS.some((id) => v.summit[id].affordable) || !!v.dragon?.affordable };
}

// ---------- Menu ----------
export function createMenu(a: Actions, openSettings: () => void, safety: Pick<Safety, 'askReplace' | 'openBackups'>) {
  const field = (cls: string, tid: string, ro = false) => h('textarea', { class: cls, tid, readonly: ro, rows: 3, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off' });

  // Save code
  const code = field('code', TID.saveCode, true);
  const exportBtn = h('button', { class: 'cta', type: 'button', tid: TID.saveExport, onClick: () => {
    code.value = a.exportSave();
    code.select();
    if (!navigator.clipboard) setText(importStatus, 'Select the code and copy it');
    else navigator.clipboard.writeText(code.value).then(() => setText(importStatus, 'Copied to clipboard'), () => setText(importStatus, 'Select the code and copy it'));
  } }, 'Export save');
  const input = field('code', TID.saveImportInput);
  input.setAttribute('placeholder', 'Paste a save code here');
  const importStatus = h('span', { class: 'status', tid: TID.saveImportStatus, role: 'status' });
  const importBtn = h('button', { class: 'cta', type: 'button', tid: TID.saveImport, onClick: () => {
    setText(importStatus, '');
    safety.askReplace(input.value.trim(), (msg) => {
      setText(importStatus, msg);
      if (msg === 'Loaded') input.value = '';
    });
  } }, 'Import save');
  const cloudLine = h('span', { class: 'u', tid: TID.cloudStatus });
  const backups = h('button', { class: 'card set-open', type: 'button', tid: TID.backupsOpen, onClick: safety.openBackups },
    h('span', { class: 'txt' }, h('b', { class: 'nm' }, 'Backups'), h('span', { class: 'u' }, 'Cloud, undo and older copies of your save')), h('span', { class: 'chev', 'aria-hidden': 'true' }, '\u203a'));

  // Rival
  const mine = h('input', { class: 'code', type: 'text', readonly: true, tid: TID.rivalCode, 'aria-label': 'Your rival code' });
  const rivalIn = h('input', { class: 'code', type: 'text', tid: TID.rivalInput, placeholder: 'Paste your rival\u2019s code', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Rival code' });
  const rivalCard = h('div', { class: 'card versus', tid: TID.rivalCard });
  rivalCard.hidden = true;
  const rivalNote = h('span', { class: 'status' });
  rivalIn.addEventListener('input', () => renderRival());
  function renderRival(): void {
    const them = engine.readRivalCode(rivalIn.value.trim());
    setShown(rivalCard, !!them);
    setText(rivalNote, rivalIn.value.trim() && !them ? 'That is not a Skyreach rival code' : '');
    if (!them) return;
    const me = engine.readRivalCode(engine.rivalCode(a.state() as GameState))!;
    const row = (label: string, x: number, y: number, f: (n: number) => string) =>
      h('div', { class: 'vs-row' }, h('b', { class: x >= y ? 'lead' : '' }, f(x)), h('span', { class: 'u' }, label), h('b', { class: y >= x ? 'lead' : '' }, f(y)));
    rivalCard.replaceChildren(
      h('div', { class: 'vs-row head' }, h('span', { class: 'u' }, 'You'), h('span'), h('span', { class: 'u' }, 'Rival')),
      row('Best floor', me.bestFloor, them.bestFloor, fmt), row('Sparks', me.sparks, them.sparks, fmt), row('Time played', me.playSeconds, them.playSeconds, span));
  }

  // Sound
  const slider = (tid: string, key: 'music' | 'sfx', label: string) => {
    const r = h('input', { class: 'range', type: 'range', min: '0', max: '1', step: '0.05', tid, 'aria-label': label });
    r.addEventListener('input', () => a.setSettings({ [key]: Number(r.value) }, false));
    r.addEventListener('change', () => a.setSettings({ [key]: Number(r.value) }, true));
    return r;
  };
  const music = slider(TID.musicVolume, 'music', 'Music volume');
  const sfx = slider(TID.sfxVolume, 'sfx', 'Sound effects volume');
  const toggle = (tid: string, text: string, on: (v: boolean) => void) => {
    const b = h('button', { class: 'toggle', type: 'button', tid, 'aria-pressed': 'false' }, h('span', { class: 'sw' }), text);
    b.addEventListener('click', () => { const v = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(v)); on(v); });
    return b;
  };
  const mute = toggle(TID.muteToggle, 'Mute all sound', (v) => a.setSettings({ muted: v }, true));
  const silent = toggle(TID.silentMode, 'Play sound in silent mode', (v) => a.silentMode.set(v));
  silent.setAttribute('aria-pressed', String(a.silentMode.get()));

  // Stats, install hint, errors
  const stats = h('div', { class: 'stats', tid: TID.stats });
  const install = h('p', { class: 'explain hint', tid: TID.installHint },
    'Add to Home Screen first: open this page in Safari, tap \u2022\u2022\u2022 next to the address bar, then Share, scroll down to Add to Home Screen, and open Skyreach from its icon. If it asks you to log in again, use the same username and password and your cloud save comes with you.');
  const log = h('pre', { class: 'log', tid: TID.errorLog });
  const report = h('textarea', { class: 'code', readonly: true, rows: 4, 'aria-label': 'Debug report' });
  report.hidden = true;
  const debug = h('button', { class: 'cta', type: 'button', tid: TID.debugCopy, onClick: () => {
    report.value = a.debugReport();
    report.hidden = false;
    report.select();
    navigator.clipboard?.writeText(report.value).catch(() => { /* the text stays selectable below */ });
  } }, 'Copy debug report');

  // Settings opens the sheet (src/ui/settings.ts); the build label's 7 taps switch dev mode on or off without a URL.
  const settings = h('button', { class: 'card set-open', type: 'button', tid: TID.settingsOpen, onClick: openSettings },
    h('span', { class: 'txt' }, h('b', { class: 'nm' }, 'Settings'), h('span', { class: 'u' }, 'Graphics, effects, accessibility')), h('span', { class: 'chev', 'aria-hidden': 'true' }, '\u203a'));
  let taps = 0;
  let tapAt = 0;
  const build = h('button', { class: 'build', type: 'button', tid: TID.buildLabel, onClick: () => {
    const now = performance.now();
    taps = now - tapAt < 1500 ? taps + 1 : 1;
    tapAt = now;
    if (taps >= 7) { taps = 0; a.toggleDev(); }
  } }, a.dev ? `${BUILD_LABEL} \u00b7 dev` : BUILD_LABEL);

  const sect = (title: string, ...kids: (Node | false)[]) => h('div', { class: 'sect' }, h('h3', {}, title), ...kids);
  const el = h('section', { class: 'panel scroll menu', role: 'tabpanel', tid: TID.panel('menu'), id: 'panel-menu' },
    h('h2', { class: 'ribbon' }, 'Menu'),
    h('div', { class: 'hint-slot' }, install),
    settings,
    sect('Save', cloudLine, h('div', { class: 'btn-row' }, exportBtn), code, input, h('div', { class: 'btn-row' }, importBtn, importStatus), backups),
    sect('Rival', mine, rivalIn, rivalNote, rivalCard),
    sect('Sound', h('label', { class: 'slide' }, h('span', {}, 'Music'), music), h('label', { class: 'slide' }, h('span', {}, 'Effects'), sfx), mute, silent),
    sect('Stats', stats),
    sect('Help', h('div', { class: 'btn-row' }, debug), report, log),
    build);

  let statKey = '';
  function update(v: GameView, st: Readonly<GameState>, standalone: boolean, menuOpen: boolean): void {
    setShown(install, !standalone);
    if (!menuOpen) return; // the rest only matters while the tab is showing
    setText(cloudLine, a.cloudLine());
    mine.value = engine.rivalCode(st as GameState);
    music.value = String(st.settings.music);
    sfx.value = String(st.settings.sfx);
    mute.setAttribute('aria-pressed', String(st.settings.muted));
    const rows: [string, string][] = [
      ['Best floor', fmt(st.bestFloor)], ['Time played', span(st.stats.playSeconds)], ['Climbs', fmt(st.stats.climbs)],
      ['Taps', fmt(st.stats.taps)], ['Sentinels', fmt(st.stats.kills)], ['Guardians beaten', fmt(st.stats.guardianKills)],
      ['Guardians lost to', fmt(st.stats.guardianFails)], ['Sparks', fmt(v.sparks)],
    ];
    const k = rows.map((r) => r[1]).join('|');
    if (k !== statKey) {
      statKey = k;
      stats.replaceChildren(...rows.map(([l, x]) => h('div', { class: 'stat-row' }, h('span', { class: 'u' }, l), h('b', { class: 'num' }, x))));
    }
    const errs = a.errors();
    setText(log, errs.length ? errs.join('\n') : 'No errors logged');
  }
  return { el, update };
}
