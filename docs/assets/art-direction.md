# Skyreach art direction: Style A, hand-painted HD (Hunter's pick, 2026-11-13)

Reference: `docs/assets/style-samples/A-painted-*.webp`. Everything below is original. Nothing is taken from the reference game:
no red-haired gauntlet hero, no hydra, no clockwork knight, no void cultist, no pixel art.

## Style prompt (prefix for every image)
`Premium mobile game art, hand-painted HD 2D fantasy illustration, rich painterly brushwork, dramatic rim lighting, vivid but
harmonious colors, clean readable silhouette`

- **Sprites** append `full body, single character, centered, plain flat light grey background, no ground shadow, no text`
  (background removal relies on the flat grey).
- **Backgrounds** append `no characters, no text, wide panoramic game background`.
- **Negative:** `blurry, low quality, deformed, extra limbs, extra fingers, text, watermark, logo, signature, pixel art, frame, border`.

## Cast (canonical names; slice A uses these strings, slice D the visual notes)
| Id | Name | Role | Stance | Signature colour | Visual notes |
|---|---|---|---|---|---|
| climber | **The Climber** | tap hero | ground | teal + gold | silver-white hair, brass goggles, teal wind cloak with gold trim, glowing crystal ice axe |
| crew1 | **Brann Ropewright** | melee | ground | rust orange | stocky mountaineer, coiled rope, iron grappling anchor as a weapon, fur-lined coat |
| crew2 | **Wren Skyarrow** | archer | ground | leaf green | lithe ranger, feathered hood, a longbow with swirling wind runes, quiver of glass arrows |
| crew3 | **Lumen Vael** | light mage | ground | warm gold | robed scholar, a lantern staff holding a small sun, floating pages |
| crew4 | **Kesh Tempest** | storm caller | ground | electric violet | wild-haired caller, lightning chains around the forearms, a storm-cloud cape |
| crew5 | **Astra Vey** | star knight | ground | deep blue + silver | armoured knight, a comet-tipped lance, a cape of starfield cloth |

## Sentinels (2 per sky band), crystalline constructs with a glowing core that cracks and shatters
Hover creatures are unmistakably non-humanoid floating objects or creatures (orbs, rings, wisps, moths, birds, serpents), never a person in mid-air. Each cell starts with its stance tag: `[ground]` stands on flat ground (the game anchors the feet on the walkway and draws the
contact shadow) or `[hover]` floats with nothing beneath it (anchored at its centre, the game draws a hover bob and a faint shadow).

| Band (floors) | -1 | -2 |
|---|---|---|
| meadow (1-9) | [ground] Mossling: a small green-crystal golem with moss and tiny flowers | [hover] Pebble Sprite: a cluster of rose-quartz stones orbiting a glowing pink core, abstract floating crystal formation |
| cloud (10-19) | [hover] Puff Warden: a round puffy cloud wrapped around a white crystal core | [hover] Gust Wisp: a swirling ribbon of wind around a sky-blue shard |
| storm (20-29) | [ground] Thunder Hound: a quadruped of dark slate crystal crackling with lightning | [ground] Static Totem: a tall stormglass pillar with a humming core |
| aurora (30-39) | [hover] Prism Moth: a moth with glass wings of shifting aurora light, green and pink | [ground] Glass Serpent: a coiled serpent of shifting aurora crystal |
| orbit (40-49) | [hover] Satellite Eye: a ring-shaped crystal drone with an amber eye core | [hover] Gravity Orb: a dark sphere with orbiting shards |
| star (50+) | [hover] Starfall Imp: a small round star-spark creature with tiny wings and no legs | [hover] Nebula Wraith: a wisp of cosmic dust spiralling around a white-hot core |

## Guardians (12, cycling via `guardianSlot`); Keeper = every 10th floor, Warden = the other 5th floors
| Slot | Floor | Kind | Stance | Name | Visual notes |
|---|---|---|---|---|---|
| 01 | 5 | Warden | ground | **Mossback Warden** | a huge moss-covered green crystal golem with a flower crown |
| 02 | 10 | Keeper | ground | **Dawnspire Keeper** | a tall golden-crystal sentinel with a sunrise halo; shield phase |
| 03 | 15 | Warden | ground | **Cumulus Ram** | a ram-horned cloud colossus of white crystal |
| 04 | 20 | Keeper | ground | **Nimbus Colossus** | a giant of storm clouds and stacked crystal plates; second core |
| 05 | 25 | Warden | hover | **Galecaller** | a great crystal bird summoning gusts |
| 06 | 30 | Keeper | ground | **Thunder Bastion** | a fortress-golem of slate crystal crowned with lightning rods |
| 07 | 35 | Warden | hover | **Aurora Wyrm** | a serpent dragon of aurora glass, coiled in the air, ribbons of green and pink light |
| 08 | 40 | Keeper | hover | **Prism Sovereign** | a colossal floating crown of faceted rainbow prism crystal, an inanimate magical artifact, rainbow beams of light splitting from its jewels |
| 09 | 45 | Warden | hover | **Orrery Sentinel** | a giant floating orrery machine, an inanimate magical artifact: concentric crystal rings and brass armillary bands orbiting a glowing blue planet core |
| 10 | 50 | Keeper | hover | **Eclipse Engine** | a dark crystal sphere eclipsing a white core, blazing light at its rim |
| 11 | 55 | Warden | ground | **Comet Titan** | a titan of starstone with a comet tail mane |
| 12 | 60 | Keeper | ground | **The Last Light** | a towering robed guardian made of white-gold starlight crystal, cathedral spires rising from its shoulders, a radiant rose-window core in its chest, glowing white and gold, the summit guardian |

## Backgrounds (one per band; far / mid / near layers; far + mid tile horizontally)
- **meadow:** dawn sky, rolling green hills far below, a flat stone wall-top walkway with ivy and banners (near)
- **cloud:** a golden sea of clouds, distant cloud-capped mountain peaks, a carved stone ledge (near)
- **storm:** dark thunderheads with lightning, rain streaks, a wet stone walkway with iron lightning-rod brackets
- **aurora:** a night sky with sweeping aurora curtains, snowy peaks below, a crystal walkway
- **orbit:** the vast curved horizon of a blue planet seen from high orbit, a thin glowing atmosphere line, black space full of stars, a metal-and-stone platform
- **star:** a deep starfield and nebula, a distant glowing star cluster, an observatory floor

**Mid layers** (distant scenery only, everything resting on the horizon; flat silhouette-style shapes, because the model draws a full opaque
scene for anything painterly and background removal then has nothing to cut; they sit on the layer's bottom edge):
- **meadow mid:** layered silhouettes of distant mountain ridges and rolling hills in blue-green mist, flat shapes rising from the bottom edge
- **cloud mid:** layered banks of golden-white cloud with soft glowing tops, flat shapes rising from the bottom edge
- **storm mid:** layered silhouettes of dark jagged mountain ridges with low storm clouds at their base, rising from the bottom edge
- **aurora mid:** layered silhouettes of snowy mountain ridges, pale blue-white with a faint green glow, rising from the bottom edge
- **orbit mid:** a low ridge of pale grey moon rock with small craters and two thin metal antenna masts
- **star mid:** layered soft bands of glowing purple and pink nebula dust, flat shapes rising from the bottom edge

**Layer rules (Hunter 2026-11-13, "things look like they float"):** NO floating islands, floating rock or any floating landmass in any
layer of any band: everything rests on the horizon or on the walkway. The NEAR layer is a long FLAT walkway or ledge seen from the
side: its top surface is one straight horizontal line across the whole image, all detail (ivy, banners, carvings, rails) hangs
BELOW that edge and nothing stands above it, no battlements or crenellations; the sprites stand on that line (`groundY` in the
manifest). MID layers are distant scenery only (list above); post squashes them to at most 55% of the layer height and sits them on
the layer's bottom edge, so nothing sits on the battle plane.

## Icons (96² at DPR 2; painted, centered, on transparent)
gold (a coin with a sky-tower emblem) · sparks (a teal four-point spark) · embers (an orange glowing ember) ·
abilities: overdrive (a fist of light), goldRush (a coin fountain), skyfall (a falling meteor) ·
12 boons (one symbol each, matching the boon name) · 3 summit (basecamp tent, a watchtower eye, steady hands) ·
app icon (1024 source): the Climber's crystal ice axe against a sunrise sky over clouds.

## Music (ACE-Step 1.5, instrumental only, 60-90 s seamless loops; v0.2 = modern hybrid adventure, 140-175 bpm)
| Id | Brief |
|---|---|
| music-title | modern hybrid cinematic adventure anthem, heavy modern drums, electric guitar riffs, soaring brass and strings, catchy heroic hook, riser into a huge drop, 150 bpm |
| music-meadow | fast upbeat celtic rock adventure, driving fiddle and electric guitar hook, punchy modern drums, thick bass, energetic and bright, 150 bpm |
| music-cloud | soaring synthwave-orchestral adventure, arpeggiated synths, four-on-the-floor kick, punchy sub bass, strings, heroic hook, risers and drops, 140 bpm |
| music-storm | aggressive taiko and distorted guitars, fast staccato strings, thunder drums, heavy bass hits, hybrid trailer impacts, 160 bpm |
| music-aurora | euphoric uplifting trance with orchestral strings, pulsing bass, big modern drums, risers and huge drops, energetic and heroic, 140 bpm |
| music-orbit | dark cyber electronic action, driving distorted bass, heroic brass, breakbeat drums, glitchy sound design, relentless, 150 bpm |
| music-star | epic cosmic trailer music, chopped synth-choir stabs, huge percussion, fast string ostinato, massive impacts and risers, 155 bpm |
| music-guardian | the most intense boss battle, hybrid metal-orchestral, double-kick drums, brass stabs, shredding lead guitar, heavy bass drops, relentless and aggressive, 175 bpm |

Every music prompt appends `instrumental, no vocals, video game soundtrack, seamless loop, high quality mix`.
v0.2 (2026-11-14, Hunter: "make much cooler music... new age stuff, more adventure not so relaxed" = modern production, not New Age): all 8 briefs rewritten as fast, hard-hitting hybrid adventure; 4 candidates each; shipped at -14 LUFS / TP <= -1 dBTP.

### Music style: synth (Synth Rush, 140-160 bpm)
| Id | Brief |
|---|---|
| music-title | driving synthwave anthem, pulsing analog bass, gated snare, soaring lead synth hook, bright arpeggios, 150 bpm |
| music-meadow | bright upbeat electro adventure, bouncy sidechained bass, sparkling plucks, punchy four-on-the-floor drums, 145 bpm |
| music-cloud | dreamy fast synthwave, shimmering arpeggios, driving bass, big gated reverb drums, uplifting lead, 140 bpm |
| music-storm | aggressive electro rock, distorted saw bass, fast arpeggiated sequences, hard snare hits, dark and urgent, 160 bpm |
| music-aurora | euphoric uplifting synthwave trance, supersaw chords, pulsing bass, risers and big drops, 145 bpm |
| music-orbit | dark cyberpunk electro, rolling sub bass, glitchy sequences, heavy industrial drums, relentless, 150 bpm |
| music-star | epic cosmic synth anthem, huge detuned lead, fast arpeggio pulse, massive impacts and risers, 155 bpm |
| music-guardian | boss battle electro, distorted bass drops, fast sequenced synths, double-time drums, aggressive lead, 160 bpm |

### Music style: metal (Metal Ascent, 150-175 bpm)
| Id | Brief |
|---|---|
| music-title | heroic orchestral power metal anthem, galloping rhythm guitars, soaring brass, double kick drums, melodic lead guitar, 160 bpm |
| music-meadow | upbeat folk metal adventure, fast fiddle and flute melody, crunchy guitars, galloping drums, 160 bpm |
| music-cloud | soaring melodic metal, shimmering lead guitar, orchestral strings, fast double kick, uplifting, 155 bpm |
| music-storm | brutal orchestral thrash, tremolo guitars, taiko and double kick, fast staccato strings, thunder, 170 bpm |
| music-aurora | epic symphonic metal, shredding lead guitar, driving drums, strings and brass swells, euphoric, 155 bpm |
| music-orbit | dark progressive metal, chugging low guitars, synth arpeggios, heroic brass, heavy drums, 165 bpm |
| music-star | epic cosmic orchestral metal, huge brass and strings, blast beats, soaring guitar leads, 165 bpm |
| music-guardian | the most brutal boss battle, orchestral metal, relentless double kick, brass stabs, shredding guitar solo, breakdowns, 175 bpm |

### Music style: classic (Classic, the gentle v0.1 set)
Kept as shipped in v0.1 (no regeneration; -16 LUFS, 90-140 bpm folk/ambient/orchestral). Its briefs stay in git history; its files moved to `music/classic/`.

The player picks a style in Settings (default = the table above, `hybrid`; the manifest's `music` block is the default style, `musicStyles` holds all four). 3 candidates per synth/metal track, 4 for hybrid.

## Pass 2: class looks and the dragon Vesper (2026-11-13 night; ids from `game/src/core/assets.ts`)
Class looks are Qwen-Image-Edit edits of the picked Climber (`climber` candidate 1), so all four classes stay one recognizable hero.
Each look gets attack + hit poses edited from itself. 2 candidates per class; 3 per dragon stage.

| class look | outfit change | attack |
|---|---|---|
| climber-breaker | a heavy ember-orange and charcoal cloak with molten glowing orange trim, a spiked dark iron pauldron on one shoulder, and the ice axe becomes a massive two-handed crystal war hammer glowing ember orange | swinging the crystal war hammer in a crushing overhead smash, leaning into the blow |
| climber-captain | a long navy-blue captain's greatcoat with gold epaulettes and gold braid, a crimson officer's sash, a small crew banner with a gold sky-tower emblem strapped to the back, and the ice axe becomes a gleaming gold-hilted crystal sabre | slashing the crystal sabre forward in a sweeping strike, coat flaring |
| climber-seeker | a hooded emerald-green explorer's cloak with jade trim, a leather satchel of rolled maps, a brass compass on the belt, a small glowing jade lantern at the hip, and the ice axe becomes a jade crystal climbing pick | striking forward with the jade crystal climbing pick, lantern swinging |
| climber-stormcaller | a flowing violet storm cloak with silver trim and small crackling lightning arcs, glowing violet runes on the bracers, and the ice axe becomes a tall staff topped with a crackling violet storm crystal | thrusting the storm staff forward, a burst of violet lightning leaping from its crystal |

| dragon stage | stance | description |
|---|---|---|
| dragon-egg | ground | one large closed oval egg covered in violet and gold scale patterns with thin glowing amber cracks, sitting upright in a small round nest of twigs and white cloud-wool, a still life object |
| dragon-hatchling | hover | a tiny adorable baby sky dragon with big round amber eyes, soft violet scales, gold belly plates and small stubby wings spread, three-quarter view |
| dragon-drake | hover | a young sky dragon in flight, sleek violet scales, small golden horns, wide open wings with amber membranes, glowing amber chest core, three-quarter view |
| dragon-sky | hover | a majestic adult sky dragon in flight, violet and midnight-blue scales, a crown of golden horns, huge wings spread wide with glowing amber edges, glowing amber chest core, wisps of cloud trailing from its tail, three-quarter view |
