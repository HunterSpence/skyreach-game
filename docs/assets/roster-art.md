# Roster art list: allies, pets, talent icons (v0.2 wave 2; slice-roster, 2026-11-14)

Everything here is original and uses the Style A recipe of `docs/assets/art-direction.md` (same style prefix, negative and
flat-grey cut-out). slice-art2 generates it. Until a file lands, the screens draw built-in SVGs (`src/ui/roster/art.ts`) and swap
to the painted art through `RosterUiHost.art(id)` (ids below), so nothing blocks on the GPU.

## Rules for every sprite (binding)
- **Ground stance, nothing floats** (Hunter). Allies stand on flat ground, both feet visible at the bottom of the frame, holding
  their weapon. Pets stand, sit, lie or perch on the ground: the hawk perches on a low rock, the owl on a stump, the butterflies on
  a flower cluster rooted in the ground, the whale calf lies on its belly with its flippers propping it up. No mid-air bodies.
- **Portrait crop** (coordinator, 2026-11-14): every ally and pet sprite must crop well to a head-and-shoulders portrait for the
  leaderboard team banner and the roster cards: **the face inside the top 35 % of the frame, centred horizontally**. Prompt suffix:
  `head and face in the upper third of the frame, centred, nothing covering the face`. post.py writes the full sprite plus a
  `-portrait` crop (top 45 %, centred square).
- **The fight is the highlight** (Hunter: "the highlight should be seeing the fight between your units and the enemies"): in
  battle the 2 active allies and the pet are drawn **large and readable next to the Climber**. Sprites must stay crisp at that
  size: generate at 1024², keep ≥ 768 px tall after the cut-out (about 260 CSS px at DPR 3), webp quality ≥ 85, no downscale
  below the on-screen size at native DPR (PERF-BUDGET.md).
- Each ally's silhouette reads at thumbnail size by its weapon alone (12 distinct weapon shapes); its signature colour matches
  `ALLIES[id].color` in `game/src/core/allies-data.ts`.
- Pet growth tiers are **separate paintings** (young, grown, evolved), not one image scaled: tier 0 is a young animal, tier 1
  the adult, tier 2 the evolved form with its element showing (frost, storm, embers…). The battle also scales them 0.72 / 0.86
  / 1 from the feet.

## How the queue is built
`python tools/assets/queue_build.py --roster` (slice-art2 adds the flag on the `--gear` pattern) parses the table below and writes
`$SKYREACH_QUEUE`, else `tools/assets/queue-roster.json`.
- `unit` rows: `{style prefix}, fantasy {role} character, {subject}, standing firmly on flat ground, full body, both feet visible
  at the bottom of the frame, {portrait suffix}, {sprite suffix}`. 3 candidates.
- `pose:attack` / `pose:hit` rows: the qwen_edit pose recipe already used for crew1-5 (`Same character as image 1 … Change only the
  pose: the character is {subject}`), one per unit candidate.
- `pet` rows: `{style prefix}, {subject}, resting on flat ground, the whole animal visible, {portrait suffix}, {sprite suffix}`.
  3 candidates. The subject starts with its stance tag `[ground]` or `[perch]` (perched on the object named in the row).
- `icon` rows: the existing icon recipe (96 px, DPR 2, lossless or ≥ 90). 2 candidates.
- `reuse` rows: no generation; the manifest maps the new id onto the existing asset.

## Counts
| group | assets | notes |
|---|---|---|
| Allies, new | 7 units + 14 poses | Marro, Sela, Nix, Hale, Corin, Dagny, Sorrel (attack + hit each) |
| Allies, reused | 5 (+10 poses) | crew1-5 already hold the right weapons (anchor, longbow, lantern staff, chains, comet lance) |
| Pets | 30 | 10 animals × 3 growth tiers |
| Vesper, reused | 4 | egg, hatchling, drake, sky dragon (v0.1 dragon art) = egg + tiers 0/1/2 |
| Talent icons | 21 | 6 branch glyphs, 12 keystones, the Basecamp hub, a treat, a den egg |
| **Total to generate** | **72** | 7 + 14 + 30 + 21 (≈ 186 generations with candidates) |

## Queue table
| id | kind | subject |
|---|---|---|
| ally-brann | reuse | crew1 (+ crew1 attack/hit poses) |
| ally-wren | reuse | crew2 (+ poses) |
| ally-lumen | reuse | crew3 (+ poses) |
| ally-kesh | reuse | crew4 (+ poses) |
| ally-astra | reuse | crew5 (+ poses) |
| ally-marro | unit | Marro Stonewake, a broad-shouldered mountain swordsman with a weathered sand-brown coat and stone-grey pauldrons, holding a huge two-handed greatsword with a jagged ridge-shaped blade resting on his shoulder, warm tan and slate colours |
| ally-marro | pose:attack | swinging the greatsword in a wide horizontal cleave, feet planted on the ground |
| ally-marro | pose:hit | recoiling from a blow, guarding with the flat of the greatsword, feet still on the ground |
| ally-sela | unit | Sela Farshot, a calm sharpshooter in a teal hooded long coat with brass goggles on her brow, holding a heavy long-sight crossbow with a scope and a glowing teal bolt, teal and brass colours |
| ally-sela | pose:attack | kneeling on one knee on the ground, aiming the crossbow and loosing a bolt |
| ally-sela | pose:hit | stumbling back a step, crossbow lowered, one hand raised |
| ally-nix | unit | Nix Duskfeather, a nimble masked skirmisher in a violet feathered cloak, holding twin curved daggers with dusk-purple glowing edges, violet and black colours |
| ally-nix | pose:attack | lunging low with both daggers crossing in a fast slash, one foot forward on the ground |
| ally-nix | pose:hit | twisting away from a hit, cloak flaring, both feet on the ground |
| ally-hale | unit | Hale Ironwall, a towering armoured guardian in steel-blue plate, holding a tall rectangular tower shield with a mountain emblem and a short flanged mace, steel blue and silver colours |
| ally-hale | pose:attack | bashing forward with the tower shield raised, braced on both feet |
| ally-hale | pose:hit | absorbing a heavy blow behind the shield, knees bent, feet planted |
| ally-corin | unit | Corin Lilt, a cheerful travelling bard in a rose-pink scarf and green vest, holding a pale wooden lute carved with wind swirls, rose and leaf-green colours |
| ally-corin | pose:attack | strumming the lute with a burst of glowing music notes, standing tall |
| ally-corin | pose:hit | flinching, clutching the lute protectively, feet on the ground |
| ally-dagny | unit | Dagny Emberhand, a muscular brawler with braided red hair, wearing heavy rune-etched gauntlets glowing with orange ember runes, ember orange and iron colours |
| ally-dagny | pose:attack | throwing a straight punch with a glowing gauntlet, rear foot planted |
| ally-dagny | pose:hit | guarding her face with both gauntlets, staggering back a step |
| ally-sorrel | unit | Sorrel Mournwind, a tall quiet reaper in a pale-blue hooded cloak, holding a long scythe with a crescent-moon blade that glows silver-blue, pale blue and silver colours |
| ally-sorrel | pose:attack | sweeping the scythe in a low wide arc, cloak trailing |
| ally-sorrel | pose:hit | leaning back from a blow, scythe held across the body |
| pet-vesper-0 | reuse | dragon-hatchling (egg = dragon-egg) |
| pet-vesper-1 | reuse | dragon-drake |
| pet-vesper-2 | reuse | dragon-sky |
| pet-stormhawk-0 | pet | [perch] a fluffy blue hawk fledgling perched on a low mossy rock, wings tucked, big bright eyes |
| pet-stormhawk-1 | pet | [perch] a sleek storm-blue hawk perched on a low rock, wings half open mid-flap low to the ground, sharp gold beak |
| pet-stormhawk-2 | pet | [perch] a large thunder hawk with lightning-streaked wings half spread, perched on a low cracked rock, tiny sparks along its feathers |
| pet-emberfox-0 | pet | [ground] a small orange fox kit sitting on the ground with an oversized fluffy tail with a white tip |
| pet-emberfox-1 | pet | [ground] a slender ember-orange fox standing on the ground, tail tip glowing like a coal |
| pet-emberfox-2 | pet | [ground] a proud blaze fox standing on the ground, three flame-tipped tails, ember sparks drifting near its fur |
| pet-frostlynx-0 | pet | [ground] a round ice-blue lynx cub sitting on the ground, tufted ears, frosty whiskers |
| pet-frostlynx-1 | pet | [ground] a powerful frost lynx standing on the ground, pale blue spotted fur, long ear tufts |
| pet-frostlynx-2 | pet | [ground] a large glacier lynx standing on the ground with ice-crystal plates along its back and a frosty breath |
| pet-moonowl-0 | pet | [perch] a fluffy grey owlet perched on a short tree stump, huge round eyes |
| pet-moonowl-1 | pet | [perch] a lavender moon owl perched on a tree stump, crescent markings on its chest |
| pet-moonowl-2 | pet | [perch] a majestic eclipse owl perched on a stump, wings partly open, a pale halo of moonlight behind its head |
| pet-ironboar-0 | pet | [ground] a sturdy piglet with tiny tusks and grey bristles standing on the ground |
| pet-ironboar-1 | pet | [ground] a stocky iron boar with metal-plated hide and curved tusks standing on the ground |
| pet-ironboar-2 | pet | [ground] a huge siege boar with riveted iron armour plates and long tusks, head lowered, standing on the ground |
| pet-whalecalf-0 | pet | [ground] a tiny sky-blue whale calf lying on its belly on the ground, flippers propping it up, a cloud-white belly |
| pet-whalecalf-1 | pet | [ground] a sky whale lying on its belly on the ground, flippers propping it up, cloud swirls on its skin |
| pet-whalecalf-2 | pet | [ground] a large cloud leviathan resting on its belly on the ground, tail flukes curled up, misty cloud wisps on its back |
| pet-cliffgoat-0 | pet | [ground] a fluffy cream goat kid standing on the ground with tiny nub horns |
| pet-cliffgoat-1 | pet | [ground] a sure-footed cliff goat with curved horns and a small beard standing on the ground |
| pet-cliffgoat-2 | pet | [ground] a mighty summit ram-goat with long swept-back horns and a wind-blown mane standing on the ground |
| pet-mistwolf-0 | pet | [ground] a soft grey-blue wolf pup sitting on the ground, oversized paws |
| pet-mistwolf-1 | pet | [ground] a lean mist wolf standing on the ground, smoky grey-blue fur fading to mist at the tail |
| pet-mistwolf-2 | pet | [ground] a large fog alpha wolf standing on the ground, mist curling around its legs, pale glowing eyes |
| pet-thunderram-0 | pet | [ground] a woolly white lamb standing on the ground with tiny curled horn buds |
| pet-thunderram-1 | pet | [ground] a thunder ram standing on the ground, thick storm-grey wool and big curled gold horns |
| pet-thunderram-2 | pet | [ground] a huge storm bighorn standing on the ground, wool crackling with yellow lightning, massive spiral horns |
| pet-glasswing-0 | pet | [perch] two small glass-winged butterflies perched on a single flower growing from the ground |
| pet-glasswing-1 | pet | [perch] a swarm of five glass-winged butterflies perched on a cluster of flowers growing from the ground, translucent mint wings |
| pet-glasswing-2 | pet | [perch] a prism swarm of glass-winged butterflies with rainbow-refracting wings perched on a tall flower cluster growing from the ground |
| icon-talent-blade | icon | a crossed short sword with a red-glowing edge, emblem style |
| icon-talent-bulwark | icon | a blue kite shield with a vertical silver stripe, emblem style |
| icon-talent-gale | icon | three teal wind swirls curling into a spiral, emblem style |
| icon-talent-beastbond | icon | an amber paw print inside a ring of leaves, emblem style |
| icon-talent-warband | icon | a purple banner on a pole with a small mountain sigil, emblem style |
| icon-talent-fortune | icon | a stack of gold coins with a sun sigil on the top coin, emblem style |
| icon-talent-hub | icon | a small campfire at the foot of a mountain peak, emblem style |
| icon-keystone-glassEdge | icon | a cracked glass sword glowing red, diamond-shaped frame |
| icon-keystone-thousandCuts | icon | a fan of many thin red slashes, diamond-shaped frame |
| icon-keystone-ironVow | icon | an iron gauntlet gripping a heart-shaped blue gem, diamond-shaped frame |
| icon-keystone-riposte | icon | a shield deflecting a sword with a white spark, diamond-shaped frame |
| icon-keystone-overcharge | icon | a teal battery-like crystal overflowing with energy, diamond-shaped frame |
| icon-keystone-eyeOfTheStorm | icon | a calm eye at the centre of a teal storm spiral, diamond-shaped frame |
| icon-keystone-packLeader | icon | three amber paw prints in a triangle under a crown, diamond-shaped frame |
| icon-keystone-apexBond | icon | a fierce amber beast eye with a fang, diamond-shaped frame |
| icon-keystone-vanguard | icon | a single purple banner planted alone on a hilltop, diamond-shaped frame |
| icon-keystone-sharedRhythm | icon | two purple drumsticks crossing over a drum, diamond-shaped frame |
| icon-keystone-hearthHoard | icon | a gold-filled chest beside a small hearth fire, diamond-shaped frame |
| icon-keystone-gildedClimb | icon | a golden rope climbing a mountain with coins along it, diamond-shaped frame |
| icon-roster-treat | icon | a small wrapped meat-and-berry pet treat tied with string |
| icon-roster-egg | icon | a speckled cream egg resting in a little nest of straw |
