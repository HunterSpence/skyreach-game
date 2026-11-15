/**
 * PETS (Hunter order 106) in the real app: swapping an ally changes the Climb header portrait at once (also to an ally with no
 * art: the old face never lingers), a pet is renamed in the den (Enter saves, the name survives a reload, the party chip says it),
 * and the den tells where each missing pet comes from. Frames go to ../scratch/pets/ (402 phone + a 1920 desktop context).
 * Run: node ../heavy.mjs pets-e2e -- npx playwright test tests/e2e/pets.spec.ts --project=iphone-402
 */
import type { Browser, Page } from '@playwright/test';
import { recruit } from '../../src/core/allies';
import { engine, expect, openTab, S, test, TID } from './fixture';

const NS = 'skyreach.';
const QUERY = 'test=1&paused=1&rscale=2&gfx=high'; // gfx: the battle's __skyFx hook (its unit list); high pins the resolution (see ground.spec)
const SHOTS = `${process.cwd().replace(/\\/g, '/')}/../../scratch/pets`;

/** A floor-12 Breaker with Brann + Wren active, Lumen / Marro / Corin benched (Marro and Corin have no painted art yet), the
 *  Sky Whale Calf active and Vesper owned, both picks made, gold for swaps. */
function partySave(gold = 1e12): string {
  const s = engine.newGame();
  engine.pickClass(s, 'breaker');
  for (const a of ['wren', 'lumen', 'marro', 'corin'] as const) { recruit(s.roster, a, 'test', []); s.crew[a] = 5; } // hired: they fight
  s.roster.active = ['brann', 'wren'];
  Object.assign(s.roster.pets.whalecalf, { owned: true, hatch: 0, level: 6 });
  Object.assign(s.roster.pets.vesper, { owned: true, hatch: 0, level: 3 });
  s.roster.pet = 'whalecalf';
  s.roster.rev++;
  s.picked = { partner: 'wren', firstPet: 'whalecalf' };
  engine.setFloor(s, 12);
  s.gold = gold;
  return engine.exportSave(s);
}
async function boot(page: Page, code: string, extra = ''): Promise<void> {
  await page.addInitScript(([ns, c]) => {
    if (sessionStorage.getItem('pets-seeded')) return; // a reload keeps what the game saved
    sessionStorage.setItem('pets-seeded', '1');
    localStorage.clear();
    localStorage.setItem(`${ns}slot.a`, c);
    localStorage.setItem(`${ns}slot.ptr`, 'a');
  }, [NS, code] as const);
  await page.goto(`/?${QUERY}${extra}`);
  await page.waitForFunction(() => window.__sky !== undefined);
}
/** The chip's portrait (order 119, paintPortrait): `pt` names whose face it is, `bg` is the painted art (portrait icon or sprite
 *  crop, '' while none), `glyph` is the weapon glyph on the ally's gradient that an ally with no art shows instead. */
const chipArt = (page: Page, i: number) => page.getByTestId(TID.allyChip(i)).locator('.ico').evaluate((el) => ({
  pt: (el as HTMLElement).dataset.pt,
  art: el.classList.contains('pt-on'),
  bg: (el.querySelector('.pt-art') as HTMLElement | null)?.style.backgroundImage ?? '',
  glyph: !!el.querySelector('.pt-bg svg'),
}));
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, animations: 'disabled' });

async function swapSlotB(page: Page, ally: string): Promise<void> {
  await openTab(page, 'climb');
  await page.getByTestId('swap-allies').click();
  await page.getByTestId('roster-slot-b').click();
  await page.getByTestId(`roster-card-${ally}`).click();
  await expect(page.getByTestId('roster-slot-b')).toContainText(new RegExp(ally, 'i'));
  await page.getByTestId('roster-close').click();
  await expect(page.getByTestId('roster')).toHaveCount(0);
}

type Unit = { kind: string; id: string };
const battleAllies = (page: Page) => page.evaluate(() =>
  ((window as unknown as { __skyFx?: { state(): { units: Unit[] } } }).__skyFx?.state().units ?? []).filter((u) => u.kind === 'ally').map((u) => u.id).sort());

test('@order110 a swap in the menu really swaps: short gold says the price; with gold the party, the Climb rows, the battle and the top portraits all change and survive a reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await boot(page, partySave(0));
  const chip1 = page.getByTestId(TID.allyChip(1));
  await expect(chip1).toHaveAttribute('aria-label', /Ally: Wren/);
  await expect.poll(() => battleAllies(page), 'Brann and Wren fight').toEqual(['brann', 'wren']);
  // no gold: refused out loud (it used to toast "joins slot B" while the engine refused, and nothing changed)
  await openTab(page, 'climb');
  await page.getByTestId('swap-allies').click();
  await page.getByTestId('roster-slot-b').click();
  await page.getByTestId('roster-card-lumen').click();
  await expect(page.getByTestId('roster-toast')).toContainText(/Need .+ gold/);
  await expect(page.getByTestId('roster-slot-b')).toContainText(/Wren/);
  expect((await S.state(page)).roster.active).toEqual(['brann', 'wren']);
  await page.getByTestId('roster-close').click();
  // with the gold: everything follows
  await S.grant(page, 1e12);
  await swapSlotB(page, 'lumen');
  expect((await S.state(page)).roster.active).toEqual(['brann', 'lumen']);
  expect((await S.view(page)).allies.map((a) => a.id)).toEqual(['brann', 'lumen']);
  await expect(chip1).toHaveAttribute('aria-label', /Ally: Lumen/);
  await expect.poll(async () => (await chipArt(page, 1)).bg).toContain('crew3');
  await expect(page.getByTestId(TID.unitRow('lumen'))).toBeVisible();
  await expect(page.getByTestId(TID.unitRow('wren'))).toHaveCount(0);
  await expect.poll(() => battleAllies(page), 'the battle party follows').toEqual(['brann', 'lumen']);
  await shot(page, '402-order110-swapped');
  await page.reload();
  await page.waitForFunction(() => window.__sky !== undefined);
  expect((await S.state(page)).roster.active).toEqual(['brann', 'lumen']);
  await expect(page.getByTestId(TID.allyChip(1))).toHaveAttribute('aria-label', /Ally: Lumen/);
  await expect(page.getByTestId(TID.unitRow('lumen'))).toBeVisible();
  await expect.poll(() => battleAllies(page), 'after a reload too').toEqual(['brann', 'lumen']);
  expect(errors).toEqual([]);
});

test('@pets swap an ally: the top portrait follows at once (art or no art); rename a pet; the den says where pets come from', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const code = partySave();
  await boot(page, code);
  const chip1 = page.getByTestId(TID.allyChip(1));
  await expect(chip1).toHaveAttribute('aria-label', /Ally: Wren/);
  await expect.poll(async () => (await chipArt(page, 1)).art, 'Wren\'s painted portrait').toBe(true);
  expect((await chipArt(page, 1)).bg).toContain('crew2');

  // to an ally with no painted art: Wren's face must not stay
  await swapSlotB(page, 'marro');
  await expect(chip1).toHaveAttribute('aria-label', /Ally: Marro/);
  const m = await chipArt(page, 1);
  expect(m, 'no art: Marro\'s glyph on his gradient (order 119), never the last ally').toEqual({ pt: 'ally-marro', art: false, bg: '', glyph: true });
  await shot(page, '402-climb-noart');
  await expect(page.getByTestId(TID.unitRow('marro'))).toBeVisible();
  // and to one with art: its own face
  await swapSlotB(page, 'lumen');
  await expect(chip1).toHaveAttribute('aria-label', /Ally: Lumen/);
  await expect.poll(async () => (await chipArt(page, 1)).bg).toContain('crew3');
  await shot(page, '402-climb-swapped');

  // rename the pet in the den
  await page.getByTestId(TID.petChip).click();
  await expect(page.getByTestId('roster-tab-pets')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('roster-pet-name')).toHaveText('Sky Whale Calf');
  await expect(page.getByTestId('roster-pet-how-moonowl')).toContainText('stage 6');
  await page.getByTestId('roster-pet-rename').click();
  const field = page.getByTestId('roster-pet-nick');
  await expect(field).toBeFocused();
  await field.fill('');
  await field.pressSequentially('Puddle<3!');
  await expect(field).toHaveValue('Puddle3');
  await shot(page, '402-den-renaming');
  await field.press('Escape'); // cancels, and the roster stays open
  await expect(page.getByTestId('roster-pet-name')).toHaveText('Sky Whale Calf');
  await expect(page.getByTestId('roster')).toBeVisible();
  await page.getByTestId('roster-pet-rename').click();
  await field.fill('Puddle');
  await field.press('Enter');
  await expect(page.getByTestId('roster-pet-name')).toHaveText('Puddle');
  await expect(page.getByTestId('roster-pet-whalecalf')).toContainText('Puddle');
  expect((await page.evaluate(() => window.__sky!.state())).roster.pets.whalecalf.nick).toBe('Puddle');
  await shot(page, '402-den-renamed');
  await page.getByTestId('roster-pet-grid').scrollIntoViewIfNeeded();
  await shot(page, '402-den-grid');
  await page.getByTestId('roster-close').click();
  await expect(page.getByTestId(TID.petChip)).toHaveAttribute('aria-label', 'Pet: Puddle');
  // it is saved: a reload keeps the name and the swapped ally
  await page.reload();
  await page.waitForFunction(() => window.__sky !== undefined);
  await expect(page.getByTestId(TID.petChip)).toHaveAttribute('aria-label', 'Pet: Puddle');
  await expect(chip1).toHaveAttribute('aria-label', /Ally: Lumen/);
  expect(errors).toEqual([]);

  await desktopShots(browser, code);
});

/** The same save on a 1920x1080 desktop context: the Climb header after a swap, and the den with a renamed pet. */
async function desktopShots(browser: Browser, code: string): Promise<void> {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await ctx.newPage();
  await boot(page, code);
  await swapSlotB(page, 'corin');
  await expect(page.getByTestId(TID.allyChip(1))).toHaveAttribute('aria-label', /Ally: Corin/);
  expect(await chipArt(page, 1), 'no art: Corin\'s glyph (order 119)').toEqual({ pt: 'ally-corin', art: false, bg: '', glyph: true });
  await shot(page, '1920-climb-swapped');
  await page.getByTestId(TID.petChip).click();
  await page.getByTestId('roster-pet-rename').click();
  await page.getByTestId('roster-pet-nick').fill('');
  await page.getByTestId('roster-pet-nick').pressSequentially("Captain O'Spout"); // real keys: Space types, it never taps
  await shot(page, '1920-den-renaming');
  await page.getByTestId('roster-pet-nick').press('Enter');
  await expect(page.getByTestId('roster-pet-name')).toHaveText("Captain O'Spout");
  await shot(page, '1920-den-renamed');
  await ctx.close();
}

test('@pets first pet: the choice card offers three starters in one row; picking the Moon Owl brings its egg', async ({ page, browser }) => {
  const s = engine.newGame();
  engine.pickClass(s, 'breaker');
  recruit(s.roster, 'wren', 'test', []);
  s.picked = { partner: 'wren' };
  s.stats.guardianKills = 1;
  engine.setFloor(s, 6); // the due pick opens
  expect(s.pick?.options).toEqual(['vesper', 'whalecalf', 'moonowl']);
  const code = engine.exportSave(s);
  await boot(page, code, '&pick=1'); // test mode otherwise takes option 0 at once
  const card = page.getByTestId('pick-card');
  await page.getByTestId(TID.tab('hero')).click(); // D11: offered at a calm moment (camp, the break, the Hero tab), never mid-fight
  await expect(card).toBeVisible();
  const opts = card.locator('.pk-opt');
  await expect(opts).toHaveCount(3);
  const tops = await opts.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(tops).size, 'one row').toBe(1);
  const fit = await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
  expect(fit, 'nothing spills sideways').toBe(true);
  await shot(page, '402-first-pet-pick');
  await page.getByTestId('pick-option-moonowl').click();
  await expect(card).toBeHidden();
  const st = await page.evaluate(() => window.__sky!.state());
  expect([st.picked.firstPet, st.roster.pets.moonowl.owned]).toEqual(['moonowl', true]);
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const p2 = await ctx.newPage();
  await boot(p2, code, '&pick=1');
  await p2.getByTestId(TID.tab('hero')).click();
  await expect(p2.getByTestId('pick-card')).toBeVisible();
  await shot(p2, '1920-first-pet-pick');
  await ctx.close();
});
