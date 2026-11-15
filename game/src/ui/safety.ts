/** Save safety: the compare sheet (import confirm, newer cloud save), the other-tab block, the notice and the Backups screen. */
import { engine } from '../core';
import { FRESH_SECONDS } from '../app/save';
import { h, setText, span } from './dom';
import { TID } from './testids';
import type { Actions, BackupEntry, Compare, SaveCard } from './types';

import { fmt } from './fmt';
const UNDO_MS = 4000;
const when = (ms: number | null): string =>
  ms ? new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
/** "Floor 25 · 1 h 23 m played": one line a player can compare at a glance. */
export const brief = (c: SaveCard): string => `Floor ${fmt(c.floor)} · ${span(c.playSeconds)} played`;

export function createSafety(a: Actions) {
  // ----- notice: stays put for its time, unlike a toast -----
  const nText = h('span', { class: 'n-text' });
  const nBtn = h('button', { class: 'n-act', type: 'button', tid: TID.noticeAction });
  const notice = h('div', { class: 'notice', tid: TID.notice, role: 'status', 'aria-live': 'polite' }, nText, nBtn);
  notice.hidden = true;
  let nTimer = 0;
  let nRun: (() => void) | null = null;
  nBtn.addEventListener('click', () => { const r = nRun; hideNotice(); r?.(); });
  function hideNotice(): void { clearTimeout(nTimer); notice.hidden = true; nRun = null; }
  function showNotice(msg: string, action: { label: string; run(): void } | null, ms: number): void {
    setText(nText, msg);
    nBtn.hidden = !action;
    setText(nBtn, action?.label ?? '');
    nRun = action?.run ?? null;
    notice.hidden = false;
    clearTimeout(nTimer);
    nTimer = window.setTimeout(hideNotice, ms);
  }

  // ----- compare sheet: two saves side by side, two choices -----
  const cTitle = h('h2', {});
  const cTable = h('div', { class: 'versus' });
  const cNote = h('p', { class: 'u center' });
  const cYes = h('button', { class: 'cta wide', type: 'button' });
  const cNo = h('button', { class: 'ghost wide', type: 'button' });
  const cmp = h('div', { class: 'scrim', role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'card sheet-card' }, cTitle, cTable, cNote, h('div', { class: 'choices' }, cYes, cNo)));
  cmp.hidden = true;
  let cOpts: Compare | null = null;
  const choose = (yes: boolean) => () => { const o = cOpts; cmp.hidden = true; cOpts = null; (yes ? o?.yes : o?.no)?.run(); };
  cYes.addEventListener('click', choose(true));
  cNo.addEventListener('click', choose(false));
  cmp.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const o = cOpts;
    if (o?.dismiss) { cmp.hidden = true; cOpts = null; o.dismiss(); } else choose(false)();
  });
  function compare(o: Compare): void {
    cOpts = o;
    cmp.setAttribute('data-testid', o.tid);
    cmp.setAttribute('aria-label', o.title);
    setText(cTitle, o.title);
    setText(cNote, o.note);
    const row = (label: string, x: number, y: number, f: (n: number) => string) =>
      h('div', { class: 'vs-row' }, h('b', { class: x > y ? 'lead' : '' }, f(x)), h('span', { class: 'u' }, label), h('b', { class: y > x ? 'lead' : '' }, f(y)));
    const L = o.left, R = o.right;
    cTable.replaceChildren(
      h('div', { class: 'vs-row head' }, h('span', { class: 'u' }, o.cols[0]), h('span'), h('span', { class: 'u' }, o.cols[1])),
      row('Floor', L.floor, R.floor, fmt), row('Best floor', L.best, R.best, fmt), row('Sparks', L.sparks, R.sparks, fmt),
      row('Time played', L.playSeconds, R.playSeconds, span));
    setText(cYes, o.yes.label);
    cYes.setAttribute('data-testid', o.yes.tid);
    cYes.classList.toggle('danger', !!o.yes.danger);
    setText(cNo, o.no.label);
    cNo.setAttribute('data-testid', o.no.tid);
    cmp.hidden = false;
    if (o.dismiss) { cmp.tabIndex = -1; cmp.focus({ preventScroll: true }); } // both buttons write: focus neither
    else cNo.focus({ preventScroll: true }); // the safe choice has focus
  }

  /** C: replace the progress with `code`, asking first unless this device has nothing to lose. `done` gets the status text. */
  function askReplace(code: string, done: (msg: string) => void): void {
    const inc = a.describeSave(code);
    if ('error' in inc) { done(inc.error); return; }
    const go = (): void => { const r = a.importSave(code); done(r.ok ? 'Loaded' : r.error); };
    if (a.state().stats.playSeconds < FRESH_SECONDS) { go(); return; } // the Undo notice still follows
    const cur = a.describeSave(a.exportSave());
    if ('error' in cur) { go(); return; } // unreachable: the live state always encodes
    compare({
      tid: TID.importConfirm, title: 'Replace your progress?', cols: ['Now', 'Incoming'], left: cur, right: inc,
      note: 'Your current progress is kept as a backup: you can undo this.',
      yes: { label: 'Replace my progress', tid: TID.importReplace, run: go, danger: true },
      no: { label: 'Cancel', tid: TID.importCancel, run: () => done('') },
    });
  }

  // ----- another tab took over: block this one -----
  const passiveEl = h('div', { class: 'scrim', tid: TID.tabPassive, role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'Open in another tab' },
    h('div', { class: 'card sheet-card' }, h('h2', {}, 'Skyreach is open in another tab.'),
      h('p', { class: 'u center' }, 'This tab stopped saving, so it can’t overwrite your progress.'),
      h('button', { class: 'cta wide', type: 'button', tid: TID.tabPlayHere, onClick: () => location.reload() }, 'Play here')));
  passiveEl.hidden = true;

  // ----- Backups screen (Menu) -----
  const list = h('div', { class: 'bk-list' });
  const copyBox = h('textarea', { class: 'code', readonly: true, rows: 3, 'aria-label': 'Save code' });
  copyBox.hidden = true;
  const done = h('button', { class: 'cta s-done', type: 'button', tid: TID.backupsClose, onClick: () => closeBackups() }, 'Done');
  const bkBody = h('div', { class: 's-body' },
    h('p', { class: 's-note' }, 'Every copy of your progress this device can reach. Restore asks before it replaces anything; Copy puts the code on your clipboard.'),
    list, copyBox);
  const bk = h('div', { class: 'set-scrim', tid: TID.backupsSheet, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Backups' },
    h('div', { class: 'set-sheet' }, h('div', { class: 'set-head' }, h('h2', {}, 'Backups'), done), bkBody));
  bk.hidden = true;
  bk.addEventListener('pointerdown', (e) => { if (e.target === bk) closeBackups(); });
  bk.addEventListener('keydown', (e) => { if (e.key === 'Escape' && cmp.hidden) closeBackups(); });
  let opener: Element | null = null;
  let gen = 0;

  function rowFor(b: BackupEntry): HTMLElement {
    const status = h('span', { class: 'status', role: 'status' });
    const line = b.card ? brief(b.card) : 'Can’t be read by this version';
    const at = when(b.at ?? b.card?.savedAt ?? null);
    const restore = h('button', { class: 'cta', type: 'button', tid: TID.backupRestore, disabled: !b.card || !!b.current, onClick: () =>
      askReplace(b.code, (msg) => { if (msg === 'Loaded') closeBackups(); else setText(status, msg); }) }, b.current ? 'In use' : 'Restore');
    const copy = h('button', { class: 'ghost', type: 'button', tid: TID.backupCopy, onClick: () => {
      const show = (): void => { copyBox.value = b.code; copyBox.hidden = false; copyBox.select(); setText(status, 'Select the code below and copy it'); };
      if (!navigator.clipboard) { show(); return; }
      navigator.clipboard.writeText(b.code).then(() => setText(status, 'Copied'), show);
    } }, 'Copy');
    return h('div', { class: 'card bk', tid: TID.backupRow, 'data-kind': b.kind },
      h('span', { class: 'txt' }, h('b', { class: 'nm' }, b.title), h('span', { class: 'u' }, line), at && h('span', { class: 'u' }, at)),
      h('div', { class: 'btn-row' }, restore, copy, status));
  }
  async function openBackups(): Promise<void> {
    opener = document.activeElement;
    const mine = ++gen;
    copyBox.hidden = true;
    list.replaceChildren(h('p', { class: 's-note' }, 'Looking for saves…'));
    bk.hidden = false;
    done.focus({ preventScroll: true });
    const all = await a.backups();
    if (mine !== gen) return; // closed or reopened meanwhile
    list.replaceChildren(...(all.length ? all.map(rowFor) : [h('p', { class: 's-note' }, 'No saves on this device yet.')]));
  }
  function closeBackups(): void {
    gen++;
    bk.hidden = true;
    if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
  }

  return {
    els: [notice, bk, cmp, passiveEl] as HTMLElement[],
    notice: showNotice, undoMs: UNDO_MS, compare, askReplace,
    passive(): void { cmp.hidden = true; bk.hidden = true; passiveEl.hidden = false; },
    openBackups(): void { void openBackups(); },
  };
}
export type Safety = ReturnType<typeof createSafety>;
