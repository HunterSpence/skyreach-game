/** "Choose your climber": the free class pick at a new game and after every Reforge (G3c.5, G4c). */
import { CLASS_IDS } from '../core/api';
import type { ClassId, GameView } from '../core/api';
import { CLASS_TINT } from '../core/assets';
import type { ClassSpriteId } from '../core/assets';
import { CLASS } from '../core/balance';
import { h, setShown } from './dom';
import { art } from './icons';
import { TID } from './testids';
import type { Actions } from './types';

export const classSprite = (c: ClassId): ClassSpriteId => `climber-${c}`;

export function createPicker(a: Actions) {
  const sub = h('p', { class: 'u center' });
  const cards = CLASS_IDS.map((c) => {
    const mark = h('span', { class: 'ico portrait class-mark', 'data-ico': `class-${c}` });
    mark.style.setProperty('--c', CLASS_TINT[classSprite(c)]);
    art(mark, classSprite(c));
    const effect = h('span', { class: 'u eff' });
    const btn = h('button', { class: 'class-card', type: 'button', tid: TID.classOption(c), onClick: () => a.pickClass(c) },
      mark, h('b', { class: 'nm' }, CLASS[c].name), h('span', { class: 'blurb' }, CLASS[c].blurb), effect);
    btn.style.setProperty('--c', CLASS_TINT[classSprite(c)]);
    return { c, btn, effect };
  });
  const el = h('div', { class: 'scrim picker', tid: TID.classPicker, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Choose your climber' },
    h('div', { class: 'card sheet-card picker-card' }, h('h2', {}, 'Choose your climber'), sub, h('div', { class: 'class-grid' }, ...cards.map((x) => x.btn))));
  el.hidden = true;
  let wasOpen = false;

  function update(v: GameView, allowed: boolean): void {
    const open = v.classPending && allowed;
    setShown(el, open);
    if (!open) { wasOpen = false; return; }
    sub.textContent = v.sparks > 0 ? 'A new climb: pick again for free.' : 'Free to change at every Reforge.';
    for (const x of cards) {
      const t = v.classes.find((k) => k.id === x.c)?.text ?? '';
      if (x.effect.textContent !== t) x.effect.textContent = t;
      x.btn.setAttribute('aria-pressed', String(x.c === v.climberClass.id));
    }
    if (!wasOpen) cards.find((x) => x.c === v.climberClass.id)?.btn.focus({ preventScroll: true });
    wasOpen = true;
  }
  return { el, update, open: () => !el.hidden };
}
