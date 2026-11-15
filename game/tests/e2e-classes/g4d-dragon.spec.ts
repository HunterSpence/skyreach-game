/** G4d: the dragon pet (gates file). Real path: beat the first Guardian for the egg, fight on until it hatches. */
import type { Page } from '@playwright/test';
import type { GameState } from '../../src/core/api';
import { engine, expect, open, rel, S, shot, test, TID, tid } from './fixture';

const TICK = 0.05;
/** The hook's step() in Node: whole TICK steps, then the remainder. */
function stepLike(s: GameState, seconds: number): ReturnType<typeof engine.tick> {
  const ev: ReturnType<typeof engine.tick> = [];
  const r = engine.rng(1); // only kills and Boons draw; the measured interval has neither
  const n = Math.floor(seconds / TICK + 1e-9);
  for (let i = 0; i < n; i++) ev.push(...engine.tick(s, TICK, r));
  if (seconds - n * TICK > 1e-9) ev.push(...engine.tick(s, seconds - n * TICK, r));
  return ev;
}

/** A modest crew, the first Guardian beaten (the egg), then battles until it hatches. Returns which events were seen. */
async function hatchDragon(page: Page): Promise<{ egg: boolean; hatch: boolean }> {
  await S.grant(page, 2000);
  await tid(page, TID.buyMode('max')).click();
  await tid(page, TID.buy('crew1')).click();
  await S.setFloor(page, 5);
  const seen = { egg: false, hatch: false };
  for (let i = 0; i < 240 && (await S.state(page)).dragon.level < 1; i++) {
    await S.step(page, 0.5);
    for (const e of await S.events(page)) if (e.t === 'dragon') seen[e.what === 'egg' ? 'egg' : e.what === 'hatch' ? 'hatch' : 'egg'] ||= e.what !== 'grow';
  }
  expect((await S.state(page)).dragon.level, 'hatched within 120 s of play').toBeGreaterThanOrEqual(1);
  return seen;
}
/** The Guardians' Boon sheet covers the tabs: answer it. */
async function closeBoon(page: Page): Promise<void> {
  if ((await S.view(page)).boonOffer) await tid(page, TID.boonOption(0)).click();
}

test('@g4d.1 the dragon appears on its unlock event: the egg hatches with a visible moment and a toast', async ({ page }, info) => {
  await open(page);
  const seen = await hatchDragon(page);
  expect(seen).toEqual({ egg: true, hatch: true });
  await expect(tid(page, TID.hatch)).toBeVisible();
  await shot(page, 'hatch', info.project.name);
  await expect(tid(page, TID.toast)).toContainText('hatched');
  expect((await S.view(page)).dragon?.stage).toBe('hatchling');
  await closeBoon(page);
});

test('@g4d.2 it attacks on its own: enemy HP drops by the breath the core computes, within 1e-9', async ({ page }, info) => {
  await open(page);
  await hatchDragon(page);
  await closeBoon(page);
  await S.setFloor(page, 16); // ~8.8K HP vs ~1K damage in the interval: no kill (no Rng draw), exact float maths
  const s0 = await S.state(page);
  expect(s0.dragon.level).toBeGreaterThanOrEqual(1);
  const seconds = s0.dragon.breathIn + 0.2; // one breath inside the interval
  await S.step(page, seconds);
  const s1 = await S.state(page);
  const withDragon = structuredClone(s0);
  const ev = stepLike(withDragon, seconds);
  const breaths = ev.filter((e) => e.t === 'breath');
  expect(breaths.length).toBe(1);
  const noDragon = structuredClone(s0);
  noDragon.dragon.level = 0;
  stepLike(noDragon, seconds);
  expect(s1.floor).toBe(s0.floor);
  expect(rel(s1.enemyHp, withDragon.enemyHp)).toBeLessThanOrEqual(1e-9);
  const breath = breaths[0].t === 'breath' ? breaths[0].amount : 0;
  expect(breath).toBeGreaterThan(0);
  expect(rel(noDragon.enemyHp - s1.enemyHp, breath)).toBeLessThanOrEqual(1e-9);
  const seen = (await S.events(page)).filter((e) => e.t === 'breath').at(-1);
  expect(seen && seen.t === 'breath' && rel(seen.amount, breath)).toBeLessThanOrEqual(1e-9);
  await shot(page, 'battle-dragon', info.project.name);
});

test('@g4d.3 the growth UI shows the effect before it is bought, and buying grows the dragon', async ({ page }, info) => {
  await open(page);
  await hatchDragon(page);
  await closeBoon(page);
  await S.grantEmbers(page, 20);
  await tid(page, TID.tab('summit')).click();
  const card = tid(page, TID.dragonCard);
  await expect(card).toBeVisible();
  const v0 = (await S.view(page)).dragon!;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  await expect(tid(page, TID.dragonPreview)).toContainText(`${pct(v0.power)} → ${pct(v0.nextPower!)}`);
  await expect(tid(page, TID.dragonGrow)).toBeEnabled();
  const e0 = (await S.state(page)).embers;
  await shot(page, 'dragon-card', info.project.name);
  await tid(page, TID.dragonGrow).click();
  const st = await S.state(page);
  expect(st.dragon.level).toBe(v0.level + 1);
  expect(st.embers).toBe(e0 - v0.nextCost!);
  const v1 = (await S.view(page)).dragon!;
  expect(v1.power).toBe(v0.nextPower);
  await expect(tid(page, TID.dragonStage)).toContainText(`Lv ${v1.level}`);
});
