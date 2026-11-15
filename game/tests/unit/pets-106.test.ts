/** PETS (Hunter order 106): rename a pet (validation, save round-trip, old saves), pets level 2.5x slower, three starter pets.
 *  Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from '../../src/core/index';
import { rosterAct } from '../../src/core/allies';
import { petName, renamePet } from '../../src/core/pets';
import { petXpToNext } from '../../src/core/pets-data';
import { cleanNick, decodeRoster, newRoster, validateRoster } from '../../src/core/roster-codec';
import type { RosterCtx } from '../../src/core/roster-codec';
import type { GameState } from '../../src/core/api';

const ctx: RosterCtx = { bestFloor: 50, boss: false, day: 0, gold: 0, goldPerMin: 0 };
const owned = () => { const r = newRoster(); Object.assign(r.pets.whalecalf, { owned: true, hatch: 0, level: 4 }); r.pet = 'whalecalf'; return r; };

test('cleanNick: 1-16 letters, digits, spaces, - and \'; trimmed, inner spaces collapsed; blank = back to the default', () => {
  assert.equal(cleanNick('  Puddle  '), 'Puddle');
  assert.equal(cleanNick("Mr  O'Hoot-2"), "Mr O'Hoot-2");
  assert.equal(cleanNick('A'.repeat(16)), 'A'.repeat(16));
  assert.equal(cleanNick('   '), '');
  for (const bad of ['A'.repeat(17), '<b>x</b>', 'Émile', 'a_b', 'x\u200by', 42, null, undefined]) assert.equal(cleanNick(bad), null, String(bad));
});

test('renamePet: owned pets only, free, unlimited; the species name or a blank resets; bad names refused with a reason', () => {
  const r = owned();
  assert.equal(petName(r, 'whalecalf'), 'Sky Whale Calf');
  assert.ok(renamePet(r, 'whalecalf', ' Puddle ').ok);
  assert.equal(r.pets.whalecalf.nick, 'Puddle');
  assert.equal(petName(r, 'whalecalf'), 'Puddle');
  assert.ok(rosterAct(r, { t: 'rename', pet: 'whalecalf', nick: 'Big Puddle' }, ctx).ok); // the roster screens' door
  assert.equal(petName(r, 'whalecalf'), 'Big Puddle');
  assert.match(renamePet(r, 'whalecalf', 'no<script>').error ?? '', /letters/);
  assert.equal(petName(r, 'whalecalf'), 'Big Puddle', 'a refused name changes nothing');
  assert.equal(renamePet(r, 'stormhawk', 'Zap').error, 'Not found yet');
  assert.ok(renamePet(r, 'whalecalf', 'Sky Whale Calf').ok);
  assert.equal(r.pets.whalecalf.nick, undefined, 'the species name is the default, not a nick');
  renamePet(r, 'whalecalf', 'Puddle');
  assert.ok(renamePet(r, 'whalecalf', '  ').ok);
  assert.equal(r.pets.whalecalf.nick, undefined);
});

test('save: a nick round-trips through the roster codec and the full save; an old save (no nick) loads clean; a bad stored nick is dropped', () => {
  const r = owned();
  renamePet(r, 'whalecalf', "O'Splash");
  assert.deepEqual(validateRoster(r), []);
  const back = decodeRoster(JSON.parse(JSON.stringify(r)));
  assert.equal(back.state.pets.whalecalf.nick, "O'Splash");
  assert.deepEqual(back.notes, []);
  // old save: no nick field anywhere
  const old = JSON.parse(JSON.stringify(owned()));
  delete old.pets.whalecalf.nick;
  const o = decodeRoster(old);
  assert.deepEqual(o.notes, []);
  assert.equal(o.state.pets.whalecalf.nick, undefined);
  assert.equal(petName(o.state, 'whalecalf'), 'Sky Whale Calf');
  // tampered: a bad nick resets with a note; a nick on a pet not owned is dropped
  const bad = JSON.parse(JSON.stringify(r));
  bad.pets.whalecalf.nick = '<img src=x>';
  bad.pets.moonowl = { owned: false, hatch: 0, level: 1, xp: 0, skills: [0, 0, 0, 0], nick: 'Ghost' };
  const b = decodeRoster(bad);
  assert.equal(b.state.pets.whalecalf.nick, undefined);
  assert.equal(b.state.pets.moonowl.nick, undefined);
  assert.ok(b.notes.some((n) => n.includes('whalecalf nick reset')));
  // the whole game save, and the view the battle and the party chip read
  const s = engine.newGame();
  engine.pickClass(s, 'breaker');
  Object.assign(s.roster.pets.whalecalf, { owned: true, hatch: 0, level: 2 });
  s.roster.pet = 'whalecalf';
  s.roster.rev++; // a direct write: the roster mods cache keys on rev
  assert.ok(engine.renamePet(s, 'whalecalf', 'Puddle').length >= 0);
  assert.equal(s.roster.pets.whalecalf.nick, 'Puddle');
  assert.equal(engine.view(s).pet?.name, 'Puddle');
  assert.equal(engine.sheet(s, 'pet').name, 'Puddle');
  const loaded = engine.importSave(engine.exportSave(s));
  assert.ok(loaded.ok);
  assert.equal(loaded.state.roster.pets.whalecalf.nick, 'Puddle');
});

test('XP curve: 2.5x the old 65 x L at every level; an old save keeps its level and XP (the stored XP is under the new need)', () => {
  for (let L = 1; L < 30; L++) assert.equal(petXpToNext(L), Math.round(65 * L * 2.5));
  const r = newRoster();
  Object.assign(r.pets.mistwolf, { owned: true, hatch: 0, level: 12, xp: 65 * 12 - 1 }); // the most an old save could hold at Lv 12
  const d = decodeRoster(JSON.parse(JSON.stringify(r)));
  assert.deepEqual([d.state.pets.mistwolf.level, d.state.pets.mistwolf.xp], [12, 65 * 12 - 1]);
  assert.deepEqual(d.notes, []);
});

test('first pet: three starters (Vesper damage, Sky Whale Calf healer, Moon Owl guard); the Owl can be picked; an old 2-option pick still loads', () => {
  const s: GameState = engine.newGame();
  engine.pickClass(s, 'breaker');
  s.picked.partner = 'wren';
  s.roster.allies.wren.owned = true;
  s.stats.guardianKills = 1;
  engine.setFloor(s, 6); // any progress step opens the due pick
  assert.deepEqual(s.pick, { id: 'firstPet', options: ['vesper', 'whalecalf', 'moonowl'] });
  const v = engine.view(s).pick!;
  assert.equal(v.options.length, 3);
  assert.deepEqual(v.options.map((o) => o.role), ['Damage', 'Healer', 'Guard']);
  for (const o of v.options) assert.equal(o.sprite, `pet-${o.id}-0`, 'the hatchling art the manifest holds');
  // a save made before the third option (pick options = the old two) still loads, and reopens with all three
  const old = structuredClone(s);
  old.pick = { id: 'firstPet', options: ['vesper', 'whalecalf'] };
  const back = engine.importSave(engine.exportSave(old));
  assert.ok(back.ok, back.ok ? '' : String((back as { error?: string }).error));
  assert.deepEqual(back.state.pick?.options, ['vesper', 'whalecalf', 'moonowl']);
  const ev = engine.pick(s, 'firstPet', 'moonowl');
  assert.ok(ev.some((e) => e.t === 'pick'));
  assert.ok(s.roster.pets.moonowl.owned && !s.roster.pets.vesper.owned && !s.roster.pets.whalecalf.owned);
  assert.equal(s.picked.firstPet, 'moonowl');
  const again = engine.importSave(engine.exportSave(s));
  assert.ok(again.ok && again.state.picked.firstPet === 'moonowl');
});
