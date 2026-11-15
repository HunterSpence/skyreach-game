/** The hidden dev panel (dev mode only): a small DEV button, bottom-left, opening a sheet of test shortcuts. Every verb is
 *  DevControls (app.ts), which reuses the engine calls the test hook uses; the dev save slot keeps real progress untouched. */
import { CLASS_IDS, DEV_SPEED_MAX } from '../core/api';
import { CLASS } from '../core/balance';
import { h } from './dom';
import { TID } from './testids';
import type { Actions, DevControls } from './types';

const SPEEDS = [1, 2, 5, 10, DEV_SPEED_MAX] as const;
const EMBERS = 100;

export function createDevPanel(a: Actions, d: DevControls) {
  const btn = (id: string, text: string, onClick: () => void, cls = 'ghost') => h('button', { class: `${cls} dev-act`, type: 'button', tid: TID.dev(id), onClick }, text);
  const group = (title: string, ...kids: HTMLElement[]) => h('div', { class: 's-group' }, h('h3', {}, title), h('div', { class: 's-card dev-grid' }, ...kids));

  const speeds = SPEEDS.map((n) => h('button', { class: 'seg-btn', type: 'button', tid: TID.dev(`speed-${n}`), 'aria-pressed': 'false', onClick: () => { d.setSpeed(n); sync(); } }, `${n}×`));
  const floorIn = h('input', { class: 'code dev-num', type: 'number', inputmode: 'numeric', min: '1', placeholder: 'Floor', tid: TID.dev('floor-input'), 'aria-label': 'Floor to jump to' });
  const go = () => { const n = Number(floorIn.value); if (floorIn.value.trim() !== '' && Number.isFinite(n)) d.jumpToFloor(n); };
  const classes = CLASS_IDS.map((c) => btn(`class-${c}`, CLASS[c].name, () => d.setClass(c)));
  const fps = h('button', { class: 'toggle', type: 'button', tid: TID.dev('fps'), 'aria-pressed': 'false', onClick: () => a.gfx.patch({ showFps: !a.gfx.get().showFps }) }, h('span', { class: 'sw' }), 'Show FPS');
  const reset = btn('reset', 'Reset dev save', () => arm(true), 'ghost danger-text');
  const confirm = btn('reset-confirm', 'Confirm: new dev game', () => { arm(false); d.resetSave(); }, 'cta danger');
  confirm.hidden = true;
  let armTimer = 0;
  function arm(on: boolean): void {
    reset.hidden = on;
    confirm.hidden = !on;
    clearTimeout(armTimer);
    if (on) armTimer = window.setTimeout(() => arm(false), 5000);
  }

  const close = h('button', { class: 'cta s-done', type: 'button', tid: TID.dev('close'), onClick: () => closePanel() }, 'Done');
  const body = h('div', { class: 's-body' },
    h('p', { class: 's-note' }, 'Dev save: your real progress is not touched here.'),
    group('Game speed', h('div', { class: 'seg wrap-seg', role: 'group', 'aria-label': 'Game speed' }, ...speeds)),
    group('Resources', btn('gold', '+Gold ×10', () => d.addGold()), btn('embers', `+${EMBERS} Embers`, () => d.addEmbers(EMBERS))),
    group('Floors', h('div', { class: 'dev-floor' }, floorIn, btn('floor-go', 'Jump', go, 'cta')), btn('guardian', 'Next Guardian', () => d.nextGuardian()), btn('hour', '+1 h offline', () => d.advanceHour())),
    group('Class', ...classes),
    group('Tools', fps, reset, confirm));
  const root = h('div', { class: 'set-scrim', tid: TID.devPanel, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Dev panel' },
    h('div', { class: 'set-sheet' }, h('div', { class: 'set-head' }, h('h2', {}, 'Dev'), close), body));
  root.hidden = true;
  floorIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });

  const open = h('button', { class: 'dev-open', type: 'button', tid: TID.devButton, 'aria-label': 'Open dev panel', onClick: () => openPanel() }, 'DEV');

  function sync(): void {
    SPEEDS.forEach((n, i) => speeds[i].setAttribute('aria-pressed', String(n === d.speed())));
    fps.setAttribute('aria-pressed', String(a.gfx.get().showFps));
  }
  let unsub: (() => void) | null = null;
  function openPanel(): void {
    sync();
    root.hidden = false;
    unsub = a.gfx.subscribe(sync);
    close.focus({ preventScroll: true });
  }
  function closePanel(): void {
    root.hidden = true;
    unsub?.();
    unsub = null;
    arm(false);
    open.focus({ preventScroll: true });
  }
  root.addEventListener('pointerdown', (e) => { if (e.target === root) closePanel(); });
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePanel(); });
  return { sheet: root, open };
}
