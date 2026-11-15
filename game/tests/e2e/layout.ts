/** Layout checks shared by G4.9 (plain boot) and G4b.10 (the same checks with &safe=59,34). */
import type { Page, TestInfo } from '@playwright/test';
import { artifact, expect, openTab, S, settled, TABS, TID, PANELS } from './fixture';

export const SAFE_INSETS: [number, number] = [59, 34]; // iPhone standalone top/bottom (ASSUMED values, G4b.10)

interface Overflow { sw: number; iw: number; bsw: number; sh: number; ih: number; offenders: string[] }

/** Horizontal overflow of the document and of every visible element (an element clipped by a fitting ancestor does not count). */
const measureOverflow = (page: Page): Promise<Overflow> =>
  page.evaluate(() => {
    const W = window.innerWidth;
    const doc = document.documentElement;
    const offenders: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.left >= -1 && r.right <= W + 1) continue;
      let clipped = false;
      for (let a = el.parentElement; a && a !== doc; a = a.parentElement) {
        if (getComputedStyle(a).overflowX === 'visible') continue;
        const ar = a.getBoundingClientRect();
        if (ar.left >= -1 && ar.right <= W + 1) { clipped = true; break; }
      }
      if (!clipped) offenders.push(`${el.tagName.toLowerCase()}[${el.getAttribute('data-testid') ?? ''}] x ${Math.round(r.left)}..${Math.round(r.right)}`);
    }
    return { sw: doc.scrollWidth, iw: W, bsw: document.body.scrollWidth, sh: doc.scrollHeight, ih: window.innerHeight, offenders };
  });

export async function checkLayout(page: Page, info: TestInfo, label: string, safe?: [number, number]): Promise<void> {
  const project = info.project.name;
  await S.setFloor(page, 30); // every crew row unlocked: the Climb list is as long as it ever gets in v0.1

  // Every tab renders, fits, is never empty, and is screenshotted.
  for (const t of PANELS) {
    const panel = await openTab(page, t);
    for (const other of PANELS.filter((x) => x !== t)) await expect(page.getByTestId(TID.panel(other))).toBeHidden();
    expect((await panel.innerText()).trim().length, `panel-${t} must never be empty`).toBeGreaterThan(0);
    const o = await measureOverflow(page);
    expect(o.offenders, `elements outside the ${o.iw}px viewport on tab ${t}`).toEqual([]);
    expect(o.sw, 'documentElement.scrollWidth').toBeLessThanOrEqual(o.iw);
    expect(o.bsw, 'body.scrollWidth').toBeLessThanOrEqual(o.iw);
    expect(o.sh, 'the document itself never scrolls vertically').toBeLessThanOrEqual(o.ih + 1);
    await page.screenshot({ path: artifact(info, 'g4.9', project, `${label}-${t}.png`) });
  }

  // The unit list scrolls inside its panel.
  await openTab(page, 'climb');
  const list = page.getByTestId(TID.unitList);
  await expect(list).toBeVisible();
  const m = await list.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const p = el.closest('[data-testid="panel-climb"]')?.getBoundingClientRect() ?? null;
    return { oy: getComputedStyle(el).overflowY, sh: el.scrollHeight, ch: el.clientHeight, top: r.top, bottom: r.bottom, p: p && { top: p.top, bottom: p.bottom }, ih: window.innerHeight };
  });
  expect(m.p, 'unit-list must sit inside panel-climb').not.toBeNull();
  expect(['auto', 'scroll'], 'unit-list overflow-y').toContain(m.oy);
  expect(m.top).toBeGreaterThanOrEqual(m.p!.top - 1);
  expect(m.bottom).toBeLessThanOrEqual(m.p!.bottom + 1);
  expect(m.bottom).toBeLessThanOrEqual(m.ih + 1);
  // v0.3 roster: the list is the Climber + 2 active allies + the swap entry (was six crew rows), so it may fit without scrolling even
  // at 375x667; when it does not overflow every row must be whole (G4b.6's "no vacuous pass" now reads: fits whole, or scrolls).
  if (m.sh <= m.ch) expect(await list.evaluate((el) => Array.from(el.children).every((c) => { const r = c.getBoundingClientRect(), l = el.getBoundingClientRect(); return r.top >= l.top - 1 && r.bottom <= l.bottom + 1; })), 'every row whole').toBe(true);
  if (m.sh > m.ch) {
    // mouse.wheel is not supported in mobile WebKit (@probe input), so scroll programmatically; the fault (overflow removed) leaves scrollTop at 0.
    const s = await list.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return { st: el.scrollTop, win: window.scrollY, doc: document.scrollingElement?.scrollTop ?? 0 };
    });
    expect(s.st, 'unit-list scrolled').toBeGreaterThan(0);
    expect(s.win, 'window did not scroll').toBe(0);
    expect(s.doc, 'document did not scroll').toBe(0);
    const [lb, last] = [await list.boundingBox(), await page.getByTestId('swap-allies').boundingBox()];
    expect(last!.y + last!.height, 'last row reachable inside the list').toBeLessThanOrEqual(lb!.y + lb!.height + 1);
    await list.evaluate((el) => { el.scrollTop = 0; });
  }

  if (safe) {
    // Safe-area insets: the HUD stays below the notch, the tab bar above the home indicator.
    const [top, bottom] = safe;
    const label0 = await page.getByTestId(TID.floorLabel).boundingBox();
    expect(label0!.y, 'floor-label below the top inset').toBeGreaterThanOrEqual(top - 0.5);
    const ih = await page.evaluate(() => window.innerHeight);
    for (const t of TABS) {
      const b = await page.getByTestId(TID.tab(t)).boundingBox();
      expect(b!.y + b!.height, `tab-${t} above the bottom inset`).toBeLessThanOrEqual(ih - bottom + 0.5);
    }
  }
}

// ---------- v0.2 (2026-11-14): overlap checker ----------
/** Deliberate overlays: they float over the game on purpose (each has its own placement check). Inside a scoped check (a sheet),
 *  the scope root itself is never treated as an overlay. */
export const DELIBERATE = ['.toast', '.notice', '.scrim', '.sheet', '.set-scrim', '.perf', '[data-testid="tap-area"]', '.hatch-moment', '.stage', '[data-fx]', '.ticker-slot'];

export interface Overlaps { overlaps: string[]; spills: string[]; checked: number }

/**
 * Every visible text-bearing element, control and badge inside `scope`, clipped by its scrolling/clipping ancestors and the
 * viewport, compared pairwise (a parent and its own child never count): an intersection over 1 px in both directions is an
 * overlap. A text element whose text runs past its own box (overflow visible) is a spill; text cut by a box that hides its
 * overflow without an ellipsis is a cut (reported as a spill too).
 */
export const findOverlaps = (page: Page, scope = 'body', ignore: string[] = []): Promise<Overlaps> =>
  page.evaluate(({ scope, ignore }) => {
    const root = document.querySelector(scope);
    if (!root) return { overlaps: [`scope ${scope} not found`], spills: [], checked: 0 };
    const W = innerWidth, H = innerHeight;
    const shown = (el: Element): boolean => {
      for (let e: Element | null = el; e; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if ((e as HTMLElement).hidden || cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return false;
      }
      return true;
    };
    const skip = (el: Element): boolean => ignore.some((sel) => {
      for (let a: Element | null = el; a && a !== root; a = a.parentElement) if (a.matches(sel)) return true;
      return false;
    });
    const ownText = (el: Element): boolean => Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').trim() !== '');
    const BADGE = 'button,[role="button"],[role="tab"],input,textarea,select,.best-tag,.class-badge,.dot,.tab-badge,.hc-badge,.chip,.auto-chip,.hc-chip';
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      let [x0, y0, x1, y1] = [Math.max(r.left, 0), Math.max(r.top, 0), Math.min(r.right, W), Math.min(r.bottom, H)];
      for (let a = el.parentElement; a; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
        const ar = a.getBoundingClientRect();
        [x0, y0, x1, y1] = [Math.max(x0, ar.left), Math.max(y0, ar.top), Math.min(x1, ar.right), Math.min(y1, ar.bottom)];
      }
      return x1 - x0 > 0.5 && y1 - y0 > 0.5 ? { x0, y0, x1, y1 } : null;
    };
    const name = (el: Element) => `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : el.className && typeof el.className === 'string' ? `.${el.className.split(' ')[0]}` : ''}"${(el.textContent ?? '').trim().slice(0, 18)}"`;
    const items: { el: Element; b: { x0: number; y0: number; x1: number; y1: number } }[] = [];
    const spills: string[] = [];
    for (const el of Array.from(root.querySelectorAll('*'))) {
      if (el instanceof SVGElement || skip(el) || !(el.matches(BADGE) || ownText(el)) || !shown(el)) continue;
      const r = el.getBoundingClientRect();
      let [cx0, cx1] = [r.left, r.right]; // clipped by its ancestors only: what is left must sit inside the viewport
      for (let a = el.parentElement; a; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
        const ar = a.getBoundingClientRect();
        if (ar.left <= 0.5 && ar.right >= W - 0.5) continue; // a full-width clipper (#app, the battle) hides a cut, it does not fix it
        [cx0, cx1] = [Math.max(cx0, ar.left), Math.min(cx1, ar.right)];
      }
      if (r.width > 0 && cx1 - cx0 > 0.5 && (cx0 < -1 || cx1 > W + 1)) spills.push(`${name(el)} off-screen: x ${Math.round(cx0)}..${Math.round(cx1)} of ${W}`);
      const b = box(el);
      if (!b) continue;
      items.push({ el, b });
      const cs = getComputedStyle(el);
      if (ownText(el) && cs.display !== 'inline' && cs.display !== 'contents' && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {
        const hides = cs.overflowX !== 'visible';
        if (!hides || cs.textOverflow !== 'ellipsis') spills.push(`${name(el)} ${hides ? 'cut' : 'spills'}: ${el.scrollWidth} > ${el.clientWidth}`);
      }
    }
    const overlaps: string[] = [];
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      const [a, b] = [items[i], items[j]];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.b.x1, b.b.x1) - Math.max(a.b.x0, b.b.x0), hh = Math.min(a.b.y1, b.b.y1) - Math.max(a.b.y0, b.b.y0);
      if (w > 1 && hh > 1) overlaps.push(`${name(a.el)} x ${name(b.el)} (${w.toFixed(1)}x${hh.toFixed(1)})`);
    }
    return { overlaps, spills, checked: items.length };
  }, { scope, ignore: scope === 'body' ? [...DELIBERATE, ...ignore] : ignore });

/** Assert a screen is clean: no overlaps and no spilled or cut text. */
export async function expectNoOverlaps(page: Page, label: string, scope = 'body', ignore: string[] = []): Promise<void> {
  await settled(page); // entrances (sheets rising, a tab sliding in) have landed
  const r = await findOverlaps(page, scope, ignore);
  expect(r.checked, `${label}: elements checked`).toBeGreaterThan(0);
  expect(r.overlaps, `${label}: overlapping elements`).toEqual([]);
  expect(r.spills, `${label}: text past its box`).toEqual([]);
}

/** Complete upgrade rows inside the unit list's visible box (PA2). */
export const completeRows = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const list = document.querySelector('[data-testid="unit-list"]')!;
    const L = list.getBoundingClientRect();
    return Array.from(list.querySelectorAll('.row')).filter((r) => {
      const b = r.getBoundingClientRect();
      return b.height > 0 && b.top >= L.top - 0.5 && b.bottom <= L.bottom + 0.5 && b.bottom <= innerHeight;
    }).length;
  });
