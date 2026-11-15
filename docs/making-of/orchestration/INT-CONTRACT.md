# v0.2 integration contract (binding for INT-CORE, INT-BATTLE, INT-SERVER, INT-UI; 2026-11-14 19:00)
Hunter: finish in about 1-2 h "Dont compromise throroughness". Four parallel builders share these names so their branches merge cleanly.
Existing names (atlas, already on integrate d5cd1ea) stay as they are: the GameEvent kinds enemyStrike, enemyTelegraph, unitDown, unitUp, guard, partyDown, partyUp, atlasPoint, atlasPick; GameView.combo, GameView.party; engine.guard(s, atMs).

## GameState (INT-CORE adds; save v3)
- `s.v: 3`
- `s.gear: GearState` (core/gear-codec types)
- `s.roster: RosterState` (core/roster-codec types; includes the active ally ids [a, b], pet id, ally levels/talents, hero level/xp/talents)
- `s.sky: { tz: string; tzSetAt: number }` (Skyclock tz cooldown)
- `s.focus: number` (the focused enemy slot, default 0)

## GameView additions (INT-CORE fills; INT-BATTLE + INT-UI read)
- `v.enemies: { slot: number; sprite: string; kind: 'minion'|'elite'|'warden'|'keeper'; name: string; hp: number; maxHp: number; focused: boolean; alive: boolean }[]`
- `v.encounter: { label: 'ROUND'|'MINI-BOSS'|'BOSS'; round: number; rounds: number; wave: number; waves: number }`
- `v.boss: null | { name: string; title: string; phase: 1|2|3; shield: number; signature: string | null; affinity: 'sunborn'|'moonborn'|'twilight'|'none' }`
- `v.sky: { phase: 'dawn'|'day'|'dusk'|'night'; t: number; moon: 'new'|'waxing'|'full'|'waning'; nextInMs: number; mods: string[] }`
- `v.allies: { id: string; name: string; sprite: string; weapon: string; hp: number; maxHp: number; downUntil: number; dps: number }[]` (the 2 active)
- `v.pet: null | { id: string; name: string; sprite: string; tier: 1|2|3; level: number; buff: string }`
- `v.hero: { level: number; xp: number; xpNext: number; points: number }`
- `v.stageBg: string` (background set id for stage + era, with a fallback to the band) and `v.era: number`

## New events (INT-CORE emits; INT-BATTLE renders)
- `{ t: 'bossIntro'; slot: number; name: string; title: string; teaser: string }`
- `{ t: 'bossPhase'; phase: 2|3 }`
- `{ t: 'bossMove'; move: string; name: string; vfx: string; palette: string; signature: boolean }` (paired with enemyTelegraph)
- `{ t: 'shield'; armour: number; broken: boolean }`
- `{ t: 'encounterClear'; label: 'ROUND'|'MINI-BOSS'|'BOSS' }`
- `{ t: 'waveSpawn'; wave: number; slots: number[] }`
- `{ t: 'focus'; slot: number }`
- `{ t: 'petAttack'; dmg: number }`; `{ t: 'allyAttack'; ally: string; dmg: number; target: number }`
- `{ t: 'guardResult'; result: 'perfect'|'good'|'whiff' }` (if atlas does not already emit an equivalent, INT-CORE adds it; INT-BATTLE calls au.sfx(result) and guardFx(result))
## New engine API (INT-CORE)
`engine.focus(s, slot)`, `engine.setAllies(s, [a, b])`, `engine.setPet(s, id)`, plus the gear/roster actions taking `s` (wrappers around the pure modules that apply the results to s).

## Ownership
- INT-CORE (int-core): core/*, sim/*, scripts/playtest*, tests/unit/*. Publishes the exact types in core/api.ts EARLY (a WIP commit within about 30 min) so the others type-check against them.
- INT-BATTLE (int-battle): battle/* (scene, index, fx, boss-vfx, raid/duel scenes), tests/e2e battle specs. Renders groups/allies/pet/telegraphs/intros/captions/clear/sky, plus the settings consumers and Guard SFX, against the names above (a local typed shim until int-core's commit lands; then switch to the real types).
- INT-SERVER (int-server): tools/serve/* + its tests.
- INT-UI (int-ui): ui/* (except the battle canvas), app/* (except core-wiring blocks INT-CORE marks), style.css, main.ts, e2e UI specs, vqa scenes. Mounts everything (see its brief).
Merge order: INT-SERVER → INT-CORE → INT-BATTLE → INT-UI, by the orchestrator.
