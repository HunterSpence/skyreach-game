/** Pet den: the chosen pet's model, level and XP, buff and attack with live numbers, the evolution preview at three sizes, its
 *  four skills, Set active and Feed; below, every pet as a tile (eggs and locked pets included). */
import { h } from '../dom';
import { petBuffNow, rosterModsCached } from '../../core/allies';
import { petCombat, petName } from '../../core/pets';
import { PETS, PET_IDS, PET_MAX_LEVEL, PET_SKILL, PET_SKILL_RANKS, PET_SKILL_UNLOCK, PET_TIER_AT, RARITY_COLORS, RARITY_NAMES, petSkillPoints, petTier, petXpToNext } from '../../core/pets-data';
import type { PetId } from '../../core/pets-data';
import { sourceText } from '../../core/allies-data';
import { PET_NICK_MAX } from '../../core/roster-codec';
import type { RosterState } from '../../core/roster-codec';
import { eggSvg, petSvg } from './art';
import type { ScreenPart, Shell } from './index';
import { bar, svgSpan } from './index';

const r1 = (x: number): string => String(Math.round(x * 10) / 10);
/** N5 (Hunter 129 "Full color + padlock"): a locked pet keeps its full-colour art; the tile's .locked padlock says it is locked. */
function petArt(shell: Shell, id: PetId, tier: 0 | 1 | 2, size: number): HTMLElement {
  const url = shell.host.art(`pet-${id}-${tier}`) || shell.host.art(`pet-${id}-0`); // most pets have only their first-tier art yet
  if (url) {
    const img = h('img', { class: 'ro-pimg', src: url, alt: '', loading: 'lazy', decoding: 'async' });
    img.style.width = `${size}px`;
    img.style.setProperty('--s', String([0.72, 0.86, 1][tier]));
    return h('span', { class: 'ro-pet-art' }, img);
  }
  return svgSpan('ro-pet-art', petSvg(id, PETS[id].color, tier, size));
}

export function petDen(shell: Shell): ScreenPart {
  const host = shell.host;
  const el = h('section', { class: 'ro-screen ro-pets', tid: 'roster-pets' });
  const show = h('div', { class: 'ro-pshow', tid: 'roster-pet-show' });
  const grid = h('div', { class: 'ro-pgrid', tid: 'roster-pet-grid' });
  const head = h('div', { class: 'ro-listhead' });
  el.append(show, head, grid);
  let sel: PetId | null = null;
  // PETS (order 106): the pet being renamed (an inline field under the showcase name; Enter or leaving the field saves, Esc cancels)
  let editing: PetId | null = null;
  const PENCIL = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z M13.5 6.5l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
  function nameRow(r: RosterState, id: PetId): HTMLElement {
    const d = PETS[id];
    const nm = petName(r, id);
    const rar = h('span', { class: 'ro-rar', style: `--rc:${RARITY_COLORS[d.rarity]}` }, RARITY_NAMES[d.rarity]);
    if (!r.pets[id].owned) return h('div', { class: 'ro-card-top' }, h('h2', { class: 'ro-h1' }, d.name), rar);
    if (editing !== id) {
      const pen = h('button', { class: 'ro-nick-edit', type: 'button', tid: 'roster-pet-rename', 'aria-label': `Rename ${nm}`, title: 'Rename',
        onClick: () => { editing = id; part.update(); } });
      pen.innerHTML = PENCIL;
      return h('div', { class: 'ro-card-top' }, h('span', { class: 'ro-nick-wrap' }, h('h2', { class: 'ro-h1', tid: 'roster-pet-name' }, nm), pen), rar);
    }
    const input = h('input', { class: 'ro-nick', type: 'text', tid: 'roster-pet-nick', maxlength: String(PET_NICK_MAX), value: nm, autocomplete: 'off',
      spellcheck: 'false', enterkeyhint: 'done', 'aria-label': `Name for your ${d.animal.toLowerCase()}` });
    let done = false;
    const finish = (save: boolean): void => {
      if (done) return;
      done = true;
      editing = null;
      if (save && input.value.trim() !== nm && shell.run({ t: 'rename', pet: id, nick: input.value }).ok) shell.toast(`Named ${petName(host.state(), id)}`);
      part.update();
    };
    // only the allowed characters get in (letters, digits, spaces, - and ')
    input.addEventListener('input', () => { const v = input.value.replace(/[^A-Za-z0-9 '-]/g, ''); if (v !== input.value) input.value = v; });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } // Esc here must not close the roster
    });
    input.addEventListener('blur', () => finish(true));
    queueMicrotask(() => { input.focus({ preventScroll: true }); input.select(); });
    return h('div', { class: 'ro-card-top ro-nickrow' }, input,
      h('button', { class: 'ro-btn sm', type: 'button', tid: 'roster-pet-nick-save', onClick: () => finish(true) }, 'Save'));
  }

  function showcase(r: RosterState, id: PetId): void {
    const d = PETS[id];
    const p = r.pets[id];
    const m = rosterModsCached(r);
    const tier = petTier(p.level);
    const isEgg = p.owned && p.hatch > 0;
    show.style.setProperty('--c', d.color);
    const model = h('div', { class: 'ro-pmodel', tid: 'roster-pet-model' },
      isEgg ? svgSpan('ro-pet-art', eggSvg(d.color, 180)) : petArt(shell, id, tier, 180));
    const txt = h('div', { class: 'ro-pinfo' },
      nameRow(r, id),
      h('span', { class: 'ro-sub' }, `${p.nick ? d.name : d.animal} · ${isEgg ? 'Egg' : d.tiers[tier]}${p.owned && !isEgg ? ` · Lv ${p.level}` : ''}`));
    if (isEgg) txt.append(h('span', { class: 'ro-p' }, `Hatches after ${p.hatch} more ${p.hatch === 1 ? 'battle' : 'battles'}`), bar(d.hatch - p.hatch, d.hatch));
    else if (p.owned) txt.append(h('span', { class: 'ro-num ro-sub' }, p.level < PET_MAX_LEVEL ? `${host.fmt(p.xp)} / ${host.fmt(petXpToNext(p.level))} XP` : 'Fully grown'), bar(p.level < PET_MAX_LEVEL ? p.xp : 1, p.level < PET_MAX_LEVEL ? petXpToNext(p.level) : 1));
    else txt.append(h('span', { class: 'ro-unlock' }, `Find it: ${d.sources.map(sourceText).join(' or ')}`));
    const lv = p.owned ? p.level : 1;
    const cp = petCombat(id, { ...p, level: lv }, m.petEvery);
    const buffNow = p.owned ? petBuffNow(r, id) : d.buff.from;
    const every = cp.trigger === 'timer' ? `every ${cp.every} s` : `every ${cp.every} taps`;
    const lines = h('div', { class: 'ro-pnums' },
      h('div', { class: 'ro-pline', tid: 'roster-pet-buff' }, h('span', { class: 'ro-stat-k' }, 'Team buff'), h('span', { class: 'ro-stat-v' }, d.buff.text(buffNow))),
      h('div', { class: 'ro-pline', tid: 'roster-pet-attack' }, h('span', { class: 'ro-stat-k' }, d.attackName),
        h('span', { class: 'ro-stat-v' }, `${every} · ${r1(cp.share * m.petPower * 100)}% of the team's damage since its last ${d.attackName.toLowerCase()} · ${d.type}${cp.guardianMult !== 1 ? ` · ×${cp.guardianMult} on Guardians` : ''}`)),
      h('div', { class: 'ro-pline' }, h('span', { class: 'ro-stat-k' }, 'Extra'), h('span', { class: 'ro-stat-v' }, d.extraText)),
      p.owned && !isEgg && p.level < PET_MAX_LEVEL
        ? h('div', { class: 'ro-pline dim' }, h('span', { class: 'ro-stat-k' }, `At Lv ${p.level + 1}`), h('span', { class: 'ro-stat-v' }, d.buff.text(petBuffNow({ ...r, pets: { ...r.pets, [id]: { ...p, level: p.level + 1 } } }, id))))
        : null);
    const acts = h('div', { class: 'ro-btnrow' });
    if (p.owned && !isEgg) {
      acts.append(
        h('button', { class: `ro-btn${r.pet === id ? ' ghost' : ''}`, tid: 'roster-pet-activate', disabled: r.pet === id, onClick: () => { if (shell.run({ t: 'pet', pet: id }).ok) shell.toast(`${petName(r, id)} joins the party`); } },
          r.pet === id ? 'With you' : 'Set active'),
        h('button', { class: 'ro-btn ghost', tid: 'roster-pet-feed', disabled: r.treats < 1 || p.level >= PET_MAX_LEVEL, onClick: () => { if (shell.run({ t: 'feed', pet: id, n: 1 }).ok) shell.toast('+150 XP'); } },
          `Feed treat (${r.treats})`));
    }
    // Evolution preview: the three sizes with their names and levels.
    const evo = h('div', { class: 'ro-evo', tid: 'roster-pet-evo' }, ...([0, 1, 2] as const).map((t) =>
      h('div', { class: `ro-evo-step${p.owned && !isEgg && t === tier ? ' on' : ''}${p.owned && !isEgg && t <= tier ? '' : ' later'}` },
        petArt(shell, id, t, 72), h('span', { class: 'ro-evo-name' }, d.tiers[t]), h('span', { class: 'ro-sub ro-num' }, `Lv ${PET_TIER_AT[t]}`))));
    show.replaceChildren(h('div', { class: 'ro-pshow-top' }, model, txt), lines, acts, h('h3', { class: 'ro-h3' }, 'Growth'), evo, skills(r, id));
  }

  function skills(r: RosterState, id: PetId): HTMLElement {
    const d = PETS[id];
    const p = r.pets[id];
    const pts = petSkillPoints(p.level);
    const used = p.skills.reduce((a, b) => a + b, 0);
    const desc = [
      ['Bond', `Team buff +${PET_SKILL.bond * 100}% per rank`],
      ['Fang', `Attack share +${PET_SKILL.fang * 100}% per rank`],
      ['Instinct', d.extra ? `${d.extraText}: +${PET_SKILL.instinct * 100}% per rank` : `+${PET_SKILL.instinctGuardian * 100}% damage on Guardians per rank`],
      [d.signature, d.trigger === 'timer' ? `Attacks ${PET_SKILL.timer * 100}% sooner per rank` : `${PET_SKILL.taps} tap sooner per rank`],
    ];
    const ok = p.owned && p.hatch === 0;
    return h('div', { class: 'ro-block' },
      h('div', { class: 'ro-rowhead' }, h('h3', { class: 'ro-h3' }, 'Skills'), h('span', { class: 'ro-count ro-num', tid: 'roster-pet-points' }, `${ok ? used : 0} / ${ok ? pts : 0} points`)),
      ...desc.map(([name, text], i) => {
        const locked = !ok || p.level < PET_SKILL_UNLOCK[i];
        const pips = h('span', { class: 'ro-pips', 'aria-label': `${p.skills[i]} of ${PET_SKILL_RANKS}` },
          ...Array.from({ length: PET_SKILL_RANKS }, (_, k) => h('span', { class: `ro-pip${k < p.skills[i] ? ' on' : ''}` })));
        return h('div', { class: `ro-skill${locked ? ' locked' : ''}` },
          h('span', { class: 'ro-skill-txt' }, h('b', {}, name), h('span', { class: 'ro-sub' }, locked && ok ? `Unlocks at Lv ${PET_SKILL_UNLOCK[i]}` : text)),
          pips,
          h('button', { class: 'ro-btn sm', tid: `roster-pet-skill-${i}`, 'aria-label': `Raise ${name}`, disabled: locked || p.skills[i] >= PET_SKILL_RANKS || used >= pts, onClick: () => shell.run({ t: 'petSkill', pet: id, node: i }) }, '+'));
      }));
  }

  function tile(r: RosterState, id: PetId): HTMLElement {
    const d = PETS[id];
    const p = r.pets[id];
    const isEgg = p.owned && p.hatch > 0;
    const t = h('button', { class: `ro-ptile${sel === id ? ' sel' : ''}${r.pet === id ? ' active' : ''}${p.owned ? '' : ' locked'}`, tid: `roster-pet-${id}`, 'aria-pressed': String(sel === id) });
    t.style.setProperty('--c', d.color);
    t.append(isEgg ? svgSpan('ro-pet-art', eggSvg(d.color, 76)) : petArt(shell, id, p.owned ? petTier(p.level) : 2, 76),
      h('span', { class: 'ro-ptile-name' }, petName(r, id)),
      // PETS (order 106): a pet not found yet says where to get it
      !p.owned ? h('span', { class: 'ro-sub ro-ptile-how', tid: `roster-pet-how-${id}` }, d.sources.map(sourceText).join(' · '))
        : h('span', { class: 'ro-sub ro-num' }, isEgg ? `Egg · ${p.hatch} left` : `Lv ${p.level}${r.pet === id ? ' · Active' : ''}`));
    t.addEventListener('click', () => { sel = id; part.update(); });
    return t;
  }

  const part: ScreenPart = {
    el,
    update() {
      const r = host.state();
      const scroll = el.parentElement?.scrollTop ?? 0;
      if (!sel) sel = r.pet ?? PET_IDS.find((p) => r.pets[p].owned) ?? 'vesper';
      if (!editing || !show.querySelector('.ro-nick')) showcase(r, sel); // a live tick never rebuilds the field being typed in
      head.replaceChildren(h('h2', { class: 'ro-h2' }, 'Den'), h('span', { class: 'ro-count ro-num' }, `${PET_IDS.filter((p) => r.pets[p].owned).length} / ${PET_IDS.length} found · ${r.treats} treats`));
      const order = [...PET_IDS].sort((a, b) => Number(r.pets[b].owned) - Number(r.pets[a].owned));
      grid.replaceChildren(...order.map((id) => tile(r, id)));
      if (el.parentElement) el.parentElement.scrollTop = scroll;
    },
    open(arg) { if ((PET_IDS as readonly string[]).includes(arg)) { sel = arg as PetId; part.update(); } },
  };
  return part;
}
