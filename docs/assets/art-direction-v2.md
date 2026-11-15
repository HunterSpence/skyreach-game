# Skyreach art direction v2: wave 2 art (Hunter 2026-11-14), same Style A as `art-direction.md`

Style prompt, sprite and background suffixes and the negative prompt are read from `art-direction.md` (never retyped).
Everything below is original: no names, art or designs from any other game. `tools/assets/queue_build_v2.py` parses these tables
into `tools/assets/queue-v2.json` and `tools/assets/ids-v2.json` (the id list `check.mjs` reads).

**Stance rule (Hunter 2026-11-14, "stop the models from flying in the air"):** every new sprite here is `ground`. Creatures stand,
crouch, crawl or rest on flat ground with every foot touching it; nothing floats, hovers or flies, and flying animals stand with
their wings folded. The manifest anchor is the lowest opaque row of the shipped sprite (`post_v2.py` measures it).

**Posture text** appended to every creature: `standing on flat ground, three-quarter view facing left, every foot touching the
ground at the bottom of the frame`. Objects (icons) use the existing icon recipe. Candidates: 3 per id.

## Enemy groups: minions (4 per sky band, 352 px, readable in a group of 2-4 with varied silhouettes)
| Id | Name | Stance | Visual notes |
|---|---|---|---|
| minion-meadow-1 | Bramble Hedgehog | ground | a small round hedgehog whose spines are tangled thorny green vines with pink flower buds, little mossy paws, a tiny glowing green crystal on its back, four stubby legs |
| minion-meadow-2 | Acorn Scout | ground | a small goblin-sized acorn scout with a big acorn-cap helmet, bark armour patches, big curious eyes and a sharpened twig spear, a small glowing green crystal on its belt, two short legs |
| minion-meadow-3 | Dewbeetle | ground | a round chunky beetle with a glossy blue-green shell dotted with dew crystals, short antennae and six short stout legs, low and wide |
| minion-meadow-4 | Stonehop Toad | ground | a squat hunched toad made of grey lichen-covered stone with a glowing amber crystal in its forehead, a wide mouth and thick front legs |
| minion-cloud-1 | Cloudwool Lamb | ground | a fluffy round lamb with a coat of white cloud-wool, small curled golden horns, a tiny pale-blue crystal bell at its neck and four little hooves |
| minion-cloud-2 | Puffcap Walker | ground | a walking mushroom creature with a tall fluffy white cloud cap, a stout pale stem body, two tiny golden feet and big glowing blue eyes |
| minion-cloud-3 | Gale Hare | ground | a lean long-eared hare with pale blue-white fur streaked like wind, small swirling wind ribbons around its powerful hind legs, crouched low and ready to pounce |
| minion-cloud-4 | Nimbus Crab | ground | a plump crab with a shell of puffy white cloud and a pale-blue crystal core, two big crystal claws raised, eight little legs, low and wide |
| minion-storm-1 | Voltmouse | ground | a small sharp-faced rat-like creature of dark slate crystal with crackling blue-white lightning around its whiskers and a long sparking tail, hunched on four paws |
| minion-storm-2 | Gloomcrow | ground | a hunched dark crow with its wings folded against its body, feathers like jagged slate shards, glowing violet eyes and a sharp crystal beak |
| minion-storm-3 | Ironshell Tortoise | ground | a heavy tortoise with an iron-plated shell crowned with small sparking lightning rods and thick stubby legs, low and wide |
| minion-storm-4 | Rodclub Gnome | ground | a short squat storm gnome in a dark storm-cloud hood and rain slicker, a grumpy face, holding a lightning-rod club that crackles with violet light, two short legs |
| minion-aurora-1 | Frostfox | ground | a small sleek fox with pale teal fur that shimmers like aurora light, glass-ice shards along its spine, a bushy tail with a pink glow at the tip and four slender legs |
| minion-aurora-2 | Glimmer Snail | ground | a large snail with a spiral shell of shifting pink and green aurora crystal, a soft pale-blue body and two glowing eye stalks, low and wide |
| minion-aurora-3 | Snowdrift Yeti Cub | ground | a stocky shaggy white yeti cub with glowing teal eyes, icicle spikes on its shoulders and a chunky ice club, two thick legs |
| minion-aurora-4 | Prism Newt | ground | a long newt-like lizard of translucent green and pink glass with a crystal frill, crawling low on four short legs with its long tail trailing along the ground |
| minion-orbit-1 | Rivet Crawler | ground | a small spider-like maintenance drone with a round brass body, four jointed metal legs, a single glowing blue lens eye and tiny rivets |
| minion-orbit-2 | Cratermite | ground | a chunky pill-bug creature of pale grey moon rock with a crater-pocked armour shell, tiny legs and a single glowing amber eye, low and wide |
| minion-orbit-3 | Wrenchbot | ground | a small stout brass robot with a big glowing blue visor, an oversized wrench in one hand and steam puffing from a joint, two flat metal feet |
| minion-orbit-4 | Void Cat | ground | a sleek prowling cat-like creature with a black body that holds a tiny starfield inside it, glowing cyan eyes and a crystal tail tip, four paws |
| minion-star-1 | Starlit Fawn | ground | a small deer fawn with a deep indigo coat full of tiny glowing stars, a bright white star on its forehead, tiny golden hooves and four slender legs |
| minion-star-2 | Moondust Mole | ground | a round mole made of purple nebula dust with pale star-speckled fur, a soft glowing pink nose and big crystal claws, hunched low |
| minion-star-3 | Starcloak Imp | ground | a small hooded imp in a cloak of starfield cloth, a pale glowing face with two bright eyes, holding a tiny comet lantern, two small legs |
| minion-star-4 | Hootstar | ground | a plump owl with a constellation pattern across its feathers and bright gold eyes, wings folded against its body, its talons planted on the ground |

## Enemy groups: elites (1 per sky band, 480 px, bigger and armoured: the labelled sub-boss)
| Id | Name | Stance | Visual notes |
|---|---|---|---|
| elite-meadow | Thornhelm Boarlord | ground | a big armoured boar warrior upright on two thick legs, mossy bronze plate armour wrapped in vines, curved crystal tusks, a glowing green gem in its breastplate, holding a huge mossy stone maul, an imposing sub-boss |
| elite-cloud | Cirrus Lancer | ground | a tall armoured crane warrior upright on two long legs, white-and-gold plate armour, a golden crest, wings folded, holding a long crystal lance, a glowing sky-blue gem in its chest, an imposing sub-boss |
| elite-storm | Rodbearer Captain | ground | a hulking knight in riveted dark iron plate, a horned iron helm with a glowing violet visor slit, a tattered storm-grey cape, a tall tower shield and a crackling lightning-rod spear, an imposing sub-boss |
| elite-aurora | Rime Mammoth | ground | a hulking armoured woolly mammoth in pale-blue ice-plate armour, huge crystal-tipped tusks, a crown of ice shards, a glowing aurora gem on its forehead plate, four thick legs, an imposing sub-boss |
| elite-orbit | Gantry Breaker | ground | a heavy two-legged walker mech of brass and steel with a big glowing blue core in its chest, hydraulic pistons, shoulder thrusters and huge clamp arms, an imposing sub-boss |
| elite-star | Comet Bison | ground | a massive armoured bison in deep indigo and gold plate armour, curved crystal horns trailing sparks, a glowing white star on its forehead plate, four thick legs, an imposing sub-boss |

## Raid colossi (clan raids; 4 huge multi-part bosses, 768 px, 3 states each, same pose and framing)
`-plating` is generated (Qwen-Image); `-frame` and `-heart` are Qwen-Image-Edit edits of the picked plating candidate (the
class-look workflow), so the three states match. Edit text starts: `Same creature as image 1: identical design, silhouette,
pose, camera angle, framing, scale, colours and art style, the same plain flat light grey background and flat ground contact.
Change only the armour damage:`.

| Id | Name | Stance | Plating (full armour) | Frame (armour broken) | Heart (core exposed) |
|---|---|---|---|---|---|
| raid-bulwark | Bulwark Colossus | ground | a colossal two-legged fortress giant built from stacked dark granite and brass armour plates, battlement-topped shoulders, a huge riveted brass chestplate hiding its core, heavy stone fists and two small glowing blue eye slits | most of the brass and granite armour plates have been blown off and lie in pieces on the ground, the shoulder plates, chestplate and helm are gone, exposing a dark iron-and-crystal skeleton frame with dim glowing blue cracks | the chestplate is torn wide open and the remaining plates are cracked and scorched, a huge blazing white-blue heart crystal glows in its open chest with bright light streaming out |
| raid-stormhorn | Stormhorn Behemoth | ground | a colossal armoured rhino-like behemoth on four pillar legs, thick dark iron armour plates across its back and head studded with lightning rods, a giant spiralling horn crackling with violet lightning, a storm-cloud mane and a sealed plated chest | most of the iron armour plates have been shattered and lie in pieces on the ground, exposing dark crystal ribs and a glowing violet-lit inner frame, the horn cracked | the chest plating is torn open and the remaining plates are scorched, a blazing violet-white lightning heart crystal glows in its open chest with bright light streaming out |
| raid-eclipse | Eclipse Scorpion | ground | a colossal armoured scorpion titan with black starstone armour plates edged in gold across its shell and eight thick legs, two huge pincers, its tail arched overhead ending in a stinger, a sealed plated carapace with a pale violet glow in the plate seams | most of the black armour plates have cracked off and lie in pieces on the ground, exposing a dark crystal-and-bone frame underneath with dim violet cracks | the carapace is split wide open and the remaining plates are scorched, a huge blazing white-violet heart crystal glows in its open body with bright light streaming out |
| raid-heartwood | Heartwood Ancient | ground | a colossal tree giant with a gnarled bark-armoured body bound by iron bands and carved wooden plates, root-like feet gripping the ground, huge branch arms, a sealed bark chestplate, glowing green-gold eyes, moss and small flowers | the bark armour plates and iron bands have splintered off and lie in pieces on the ground, exposing bare dark inner timbers and pale glowing sap veins | the chest is split open and the remaining bark is scorched, a huge blazing green-gold heart crystal glows inside its open trunk with bright light streaming out |

## HUD, live-ops, badge and medal icons (128 px for `hud-*` and `aether`, 192 px for the rest; the existing icon recipe; 3 candidates; ids are `icon-<id>` in the queue)
| Id | Description |
|---|---|
| hud-calendar | a wall calendar block with a grid of blank day squares, one square highlighted with a golden star, gold binding rings at the top |
| hud-trophy | a gleaming golden trophy cup with two handles and a small teal crystal gem on its front |
| hud-gemCodex | an open ancient book with gold-trimmed cover and a glowing cut crystal gem floating above its pages |
| hud-settings | a chunky brass cog gear with a round hole in the centre and small teal gem inlays |
| hud-focus | an expand symbol: four chunky gold corner brackets pointing outward around a small glowing teal crystal |
| aether | a radiant faceted crystal shard, glowing pale cyan-white from within with a violet edge glow and tiny sparkles, a rare celestial gem |
| chest | a sturdy wooden treasure chest bound with gold bands and a teal crystal lock, the lid slightly ajar with a warm golden glow |
| chestKey | an ornate golden key with a glowing teal crystal in its bow and a small sky-tower shaped bit |
| skyLantern | a glowing paper sky lantern with warm golden light inside, a small wooden base and a short tassel |
| starsteel | a chunky ingot of dark indigo-silver metal speckled with tiny glowing stars, rough chipped edges, a faint violet shimmer |
| clanEmblem | a heraldic clan emblem: a gold sky-tower on a teal shield framed by laurel leaves, a small crown of stars above |
| siegeHorn | a massive curved ram's horn banded with iron and a heavy chain, a glowing ember-orange rim at its mouth |
| crown | a golden crown with five points, each tipped with a glowing teal gem, a deep red velvet band at its base |
| badge-breaker | a round heraldic class badge: a spiked dark iron shield bearing a crystal war hammer glowing ember orange, charcoal and ember-orange colours, a metal rim |
| badge-captain | a round heraldic class badge: a navy-blue shield with a gleaming golden sabre, a crimson ribbon and a small gold sky-tower, a gold rim |
| badge-seeker | a round heraldic class badge: an emerald-green shield with a brass compass over a jade crystal climbing pick, a jade rim |
| badge-stormcaller | a round heraldic class badge: a deep violet shield with a crackling lightning bolt over a storm staff crystal, a silver rim, a violet glow |
| medal-gold | a round gold medal on a short red-and-gold ribbon, an embossed laurel wreath and a star in the centre, gleaming |
| medal-silver | a round silver medal on a short blue ribbon, an embossed laurel wreath and a star in the centre, gleaming |
| medal-bronze | a round bronze medal on a short orange-brown ribbon, an embossed laurel wreath and a star in the centre |

## Title key art (Hunter 2026-11-14, a cool start screen; the logo is drawn in CSS over it)
One original painted scene in two crops. Generated at the size in the table (Qwen-Image, 2 candidates each), picked, Real-ESRGAN x4, Lanczos
down to `backgrounds/title-keyart-wide.webp` (2560x1440) and `backgrounds/title-keyart-tall.webp` (1290x2796), webp q88. No text or logo.
| Id | Generation size | Subject |
|---|---|---|
| title-keyart-wide | 1536x864 | a vast ancient sky-tower of pale stone and glowing crystal rising out of a sea of clouds and climbing past the top of the frame, golden dawn light and warm sunrise rays, a small party of four adventurers seen from behind as dark silhouettes standing on a stone ledge in the lower third of the image looking up at the tower, lots of open sky, epic scale, cinematic wide composition |
| title-keyart-tall | 768x1664 | a vast ancient sky-tower of pale stone and glowing crystal rising out of a sea of clouds and climbing past the top of the frame, golden dawn light and warm sunrise rays, a small party of four adventurers seen from behind as dark silhouettes standing on a stone ledge in the lower third of the image looking up at the tower, lots of open golden sky, epic scale, tall vertical poster composition |

## Pipeline (wave 2 art) and performance notes
```
python tools/assets/queue_build_v2.py                       # docs table -> queue-v2.json + ids-v2.json (check.mjs reads the ids)
# GPU part, ONE lock then ONE heavy slot (inner env reset: gpu.mjs exports HEAVY_LOCK=.gpu.lock HEAVY_MAX=1 to its child, so a plain nested
# `node heavy.mjs` waits on its own parent forever; measured 2026-11-14):
SKYREACH_GUARD_DIR=<repo>/tools node gpu.mjs art2 -- env HEAVY_LOCK=<wt>/.heavy.lock HEAVY_MAX=2 HEAVY_KIND=heavy \
  node heavy.mjs art2 -- python -X utf8 tools/assets/run_art2.py gen      # then `edit` once the raid plating picks are in picks.json
python tools/assets/sheet_v2.py                             # contact sheets (cut-outs over slate blue), PICK marked
python tools/assets/post_v2.py                              # picked candidates -> sprites/icons webp + manifest + license log (CPU)
node tools/assets/check.mjs
```
- Sizes (PERF-BUDGET.md + Hunter 2026-11-14 "optimized, but not crazy small"): sources are sized for the Battle Focus zoom (~1.6x) at 3x DPR so
  the art stays crisp: minion 352 px, elite 480 px, raid colossus 768 px; icons 128 px when shown at <= 40 CSS px (`hud-*`, `aether`), else 192 px.
  WebP ladder: sprites q88 then q85 (never lower), icons q92 then q90. Measured on an existing cut-out: minion ~41 KB, elite ~75 KB, raid ~147 KB,
  icon 8.7 / 15.9 KB. Decoded RGBA: minion 0.5 MB, elite 0.9 MB, raid 2.4 MB each (7.1 MB for one raid's 3 states, resident only while that
  raid is on screen: load a raid when its attack starts).
- **Atlas notes (per sky band, for the later pack):** the band's 4 minions pack 2x2 in 704x704 (2.0 MB decoded); with the elite (480x480) beside
  them the band atlas is 1184x704 (3.3 MB decoded; a power-of-two sheet would be 2048x1024 = 8.4 MB, so keep it exact). Pack the cells as
  shipped (352 and 480 px squares, anchor stays `[0.5, y]` per cell). All six bands = 20 MB decoded if all were resident: load the current band only.
- `post_v2.py` measures each anchor from the shipped sprite's alpha (lowest row with >= 1% of the width opaque); check.mjs enforces
  `stance: ground`, anchor x 0.5, 0.5 < y <= 1, scale 0.5 for every id.
