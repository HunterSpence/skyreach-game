/** G4c: the class pick (gates file). Written from the contracts: api.ts, testids.ts and the test-mode note. */
import { CLASS_IDS } from '../../src/core/api';
import { engine, expect, open, rel, S, shot, test, TID, tid } from './fixture';

test('@g4c.1 a fresh game shows the picker first: 4 options, each with a name, a one-line effect and its own look', async ({ page }, info) => {
  await open(page, { picker: '1' });
  await expect(tid(page, TID.classPicker)).toBeVisible();
  const looks: string[] = [];
  for (const c of CLASS_IDS) {
    const card = tid(page, TID.classOption(c));
    await expect(card).toBeVisible();
    await expect(card.locator('.nm')).not.toHaveText('');
    const effect = (await card.locator('.eff').textContent()) ?? '';
    expect(effect.length, `${c} effect line`).toBeGreaterThan(10);
    expect(effect.includes('\n'), 'one line of text').toBe(false);
    looks.push(await card.locator('.class-mark').evaluate((el) => el.classList.contains('has-art') ? getComputedStyle(el).backgroundImage : getComputedStyle(el).getPropertyValue('--c').trim()));
  }
  expect(new Set(looks).size, `distinct looks: ${looks.join(' | ')}`).toBe(CLASS_IDS.length);
  expect((await S.view(page)).classPending).toBe(true);
  await shot(page, 'picker', info.project.name);
});

test('@g4c.2 picking applies the class: the view names it; tap damage and crew DPS equal the core within 1e-9', async ({ page }) => {
  await open(page, { picker: '1' });
  await tid(page, TID.classOption('captain')).click();
  await expect(tid(page, TID.classPicker)).toBeHidden();
  const v = await S.view(page);
  expect(v.climberClass.id).toBe('captain');
  expect(v.classPending).toBe(false);
  await expect(tid(page, TID.classBadge)).toHaveText(v.climberClass.name);
  const want = engine.view(await S.state(page));
  expect(rel(v.tapDamage, want.tapDamage)).toBeLessThanOrEqual(1e-9);
  expect(rel(v.crewDps, want.crewDps)).toBeLessThanOrEqual(1e-9);
  // The class is applied, not only named: the same state as the first class deals different crew damage.
  const asFirst = await S.state(page);
  asFirst.climberClass = CLASS_IDS[0];
  expect(engine.view(asFirst).crewDps).not.toBe(v.crewDps);
});

test('@g4c.3 ?test=1&class=<id> skips the picker and uses that class', async ({ page }) => {
  await open(page, { class: 'seeker' });
  await expect(tid(page, TID.classPicker)).toBeHidden();
  expect((await S.view(page)).climberClass.id).toBe('seeker');
  expect((await S.view(page)).classPending).toBe(false);
});

test('@g4c.3 plain ?test=1 skips the picker with the first class (existing specs stay valid)', async ({ page }) => {
  await open(page, {});
  await expect(tid(page, TID.classPicker)).toBeHidden();
  expect((await S.view(page)).climberClass.id).toBe(CLASS_IDS[0]);
});

test('@g4c.4 after a Reforge the picker offers a re-pick, and the choice applies to the new climb', async ({ page }) => {
  await open(page, { picker: '1' });
  await tid(page, TID.classOption('breaker')).click();
  await S.setFloor(page, 26);
  await tid(page, TID.tab('summit')).click();
  await tid(page, TID.reforge).click();
  await tid(page, TID.reforgeConfirm).click();
  await expect(tid(page, TID.classPicker)).toBeVisible();
  expect((await S.view(page)).classPending).toBe(true);
  await tid(page, TID.classOption('stormcaller')).click();
  await expect(tid(page, TID.classPicker)).toBeHidden();
  const st = await S.state(page);
  expect(st.climberClass).toBe('stormcaller');
  expect(st.stats.climbs).toBe(1);
  const v = await S.view(page);
  expect(v.climberClass.id).toBe('stormcaller');
  const want = engine.view(st);
  expect(rel(v.crewDps, want.crewDps)).toBeLessThanOrEqual(1e-9);
  expect(v.abilities.skyfall.unlockFloor).toBe(want.abilities.skyfall.unlockFloor);
  expect(v.abilities.skyfall.cooldownTotal).toBeLessThan(engine.view({ ...st, climberClass: 'breaker' }).abilities.skyfall.cooldownTotal);
});
