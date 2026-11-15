# Gear, live-ops and stage art list (v0.2 wave 2; slice-gear, 2026-11-14)

Everything here is original and uses the Style A recipe of `docs/assets/art-direction.md` (same style prefix, negative and
flat-grey cut-out). Item icons are **rarity-neutral**: the rarity frame, glow and beam are CSS from the `RARITY` tokens in
`game/src/core/gear-data.ts` (Celestial adds an animated conic border, see the UI doc), so one painted icon serves every rarity.

## How the queue is built
`python tools/assets/queue_build.py --gear` parses the table below (it does not touch the main queue) and writes
`$SKYREACH_QUEUE`, else `tools/assets/queue-gear.json`. Run the GPU passes with `SKYREACH_QUEUE=tools/assets/queue-gear.json`.
- `icon` rows: `{style prefix}, game UI icon: {subject}, single object, centered, plain flat light grey background, …` (the
  existing icon recipe; post.py writes `icons/<id without "icon-">.webp` at 96 px, DPR 2). 2 candidates each.
- `bg-far`, `bg-mid`, `bg-near` rows: the existing background recipes (far = distant view on the horizon; mid = flat shapes on
  the bottom edge; near = a straight side-elevation ledge with everything hanging below the top edge). Ids are
  `bg-<set>-<layer>`, the shape post.py splits. 2 candidates each.
- `scene` rows: a full painted screen background (the Forge), processed as a far layer.
- Layer rules from art-direction.md apply unchanged: no floating landmass anywhere; near layers have one flat top line.

## Counts
| group | icons | notes |
|---|---|---|
| Item bases (7 slot kinds) | 23 | 3-4 looks per slot kind |
| Legendary uniques | 10 | each its own look |
| Celestial weapons | 6 | radiant white-cyan crystal with a gold edge |
| Gems | 18 | 6 types × 3 cuts (rough T1-3, cut T4-6, radiant T7-8) |
| Caches, key, sigil | 5 | |
| Currencies | 4 | Skyglass, Glimmer, Starsilver, Skyhearts |
| Set emblems | 4 | |
| Summon VFX | 4 | card back, starburst, portal, sparkle (beams are CSS) |
| Trophy cups | 4 | Bronze, Silver, Gold, Platinum |
| HUD | 2 | calendar, gem pouch (the trophy button uses the Gold cup) |
| Forge materials | 16 | 8 shards + 8 refined |
| Forge background | 1 | scene |
| Stage backgrounds | 24 | stages 7-11 + 3 Endless Sky sets × far/mid/near (stages 1-6 are the shipped band sets) |
| Era sky layers | 4 | Dusk, Starfall, Eclipse, Celestial (Dawn = each stage's own far layer) |
| **Total** | **125** | 250 generations at 2 candidates |
Slot placeholders (empty paper-doll slots) are CSS glyphs, not art.

## Queue table
| id | kind | subject |
|---|---|---|
| icon-gear-stormglassEdge | icon | a curved blade of pale blue storm glass with tiny lightning veins and a wrapped leather grip, a small charm tied to the pommel |
| icon-gear-emberFang | icon | a short fang-shaped dagger of dark obsidian glowing orange along its edge, a few ember sparks |
| icon-gear-cirrusSpike | icon | a slender silver ice-pick spike with a wisp of white cloud curling around the shaft |
| icon-gear-duskwireHook | icon | a brass grappling hook on a coil of violet-glowing wire, a dusk-purple gem at the eye |
| icon-gear-aviatorCowl | icon | a leather aviator cap with brass goggles pushed up and fur-lined ear flaps |
| icon-gear-gullcrestHelm | icon | a polished steel helm with white gull-wing crests on both sides |
| icon-gear-starveilCirclet | icon | a thin silver circlet with a hanging veil of tiny glowing stars |
| icon-gear-galeCuirass | icon | a teal steel breastplate engraved with swirling wind lines and brass rivets |
| icon-gear-ropewovenVest | icon | a rugged climber's vest woven from thick rope with brass buckles and carabiners |
| icon-gear-auroraPlate | icon | a layered chest plate of iridescent green and pink aurora crystal |
| icon-gear-cloudstepBoots | icon | a pair of soft white boots with small feathered wings at the ankles and cloud puffs under the soles |
| icon-gear-cragGrips | icon | a pair of heavy climbing boots with iron crampon spikes and red laces |
| icon-gear-zephyrGreaves | icon | a pair of sleek silver greaves with teal wind-swirl inlays |
| icon-gear-driftBand | icon | a plain silver ring with a band of drifting blue cloud enamel |
| icon-gear-sunwheelRing | icon | a gold ring set with a radiant sun-wheel disc |
| icon-gear-cometLoop | icon | a ring shaped like a small comet circling, a glowing white head and a blue tail |
| icon-gear-thornglassSignet | icon | a dark signet ring set with thorny green glass |
| icon-gear-featherTorc | icon | a bronze torc necklace hung with three white feathers |
| icon-gear-lanternLocket | icon | a small brass locket shaped like a lantern with a warm flame inside, on a fine chain |
| icon-gear-starfallChain | icon | a fine silver chain with a pendant of a falling star |
| icon-gear-brassCompass | icon | an ornate brass compass with a glowing teal needle |
| icon-gear-orreryShard | icon | a small brass orrery with crystal planets orbiting a glowing core |
| icon-gear-windBell | icon | a silver bell with wind-swirl engravings and a blue ribbon |
| icon-gear-thunderclap | icon | a weapon charm of a crackling thunderbolt caged in gold filigree, bright blue lightning arcs |
| icon-gear-twinfang | icon | two crossed curved fangs of white crystal joined by a silver ring charm |
| icon-gear-farsight | icon | a golden crown with one large all-seeing sapphire eye at the front |
| icon-gear-embermantle | icon | a short shoulder mantle of smouldering ember-orange cloth with glowing cinder edges |
| icon-gear-galestriders | icon | a pair of boots made of swirling wind and pale translucent feathers |
| icon-gear-gildgrasp | icon | a gold ring shaped like a small hand clasping a coin |
| icon-gear-stormecho | icon | a ring of dark storm cloud with a tiny trapped lightning bolt as its jewel |
| icon-gear-wyrmheart | icon | a locket shaped like a dragon's heart of violet scales with an amber glow |
| icon-gear-hearthward | icon | a round pendant with a warm hearth fire behind a crystal window |
| icon-gear-sunsand | icon | an hourglass of golden sun-sand with a tiny sun glowing in the upper bulb |
| icon-gear-skysunder | icon | a celestial glaive of white-cyan starlight crystal with a gold edge, storm clouds and lightning swirling around the blade, radiant |
| icon-gear-emberward | icon | a celestial broadsword of white-cyan crystal with a molten gold edge and a warm hearth flame burning in the hilt, radiant |
| icon-gear-vesperfang | icon | a celestial curved sword shaped like a dragon fang, white-cyan crystal and gold, a small violet dragon coiled around the hilt, radiant |
| icon-gear-dawnwake | icon | a celestial scepter of white-cyan crystal crowned with a golden rising sun, wind ribbons, radiant |
| icon-gear-polaris | icon | a celestial lance of white-cyan crystal tipped with a brilliant north star, gold filigree, radiant |
| icon-gear-eventide | icon | a celestial scythe with a crescent blade of white-cyan twilight crystal and a gold edge, dusk stars trailing, radiant |
| icon-gem-ruby-1 | icon | a rough uncut red ruby crystal |
| icon-gem-ruby-2 | icon | a faceted cut red ruby |
| icon-gem-ruby-3 | icon | a radiant brilliant-cut red ruby glowing with inner light, sparkles |
| icon-gem-sapphire-1 | icon | a rough uncut deep blue sapphire crystal |
| icon-gem-sapphire-2 | icon | a faceted cut deep blue sapphire |
| icon-gem-sapphire-3 | icon | a radiant brilliant-cut deep blue sapphire glowing with inner light, sparkles |
| icon-gem-topaz-1 | icon | a rough uncut golden yellow topaz crystal |
| icon-gem-topaz-2 | icon | a faceted cut golden yellow topaz |
| icon-gem-topaz-3 | icon | a radiant brilliant-cut golden topaz glowing with inner light, sparkles |
| icon-gem-emerald-1 | icon | a rough uncut green emerald crystal |
| icon-gem-emerald-2 | icon | a faceted cut green emerald |
| icon-gem-emerald-3 | icon | a radiant brilliant-cut green emerald glowing with inner light, sparkles |
| icon-gem-amethyst-1 | icon | a rough uncut violet amethyst crystal |
| icon-gem-amethyst-2 | icon | a faceted cut violet amethyst |
| icon-gem-amethyst-3 | icon | a radiant brilliant-cut violet amethyst glowing with inner light, sparkles |
| icon-gem-diamond-1 | icon | a rough uncut clear white diamond crystal |
| icon-gem-diamond-2 | icon | a faceted cut clear white diamond |
| icon-gem-diamond-3 | icon | a radiant brilliant-cut white diamond blazing with rainbow sparkles |
| icon-cache-drift | icon | a small wooden chest bound with rope and a carved cloud emblem |
| icon-cache-gale | icon | a sturdy blue steel chest with wind-swirl engravings and silver corners |
| icon-cache-zenith | icon | an ornate white and gold chest with a radiant sun emblem and glowing seams |
| icon-cache-key | icon | a brass key with a cloud-shaped bow |
| icon-sigil | icon | a round summoning token of white stone with a glowing blue sky rune |
| icon-cur-skyglass | icon | a cluster of clear blue-white glass shards glowing softly |
| icon-cur-glimmer | icon | a small heap of glittering silver dust with sparkles |
| icon-cur-starsilver | icon | a small bar of bright silver metal flecked with tiny stars |
| icon-cur-skyhearts | icon | a faceted heart-shaped crystal, pink and gold, with a tiny sunrise glowing inside |
| icon-set-tempest | icon | an emblem of a violet lightning bolt inside a ring of storm cloud |
| icon-set-hearthguard | icon | an emblem of a round shield with a warm orange hearth flame |
| icon-set-wyrmfire | icon | an emblem of a red dragon head breathing a plume of fire |
| icon-set-gilded | icon | an emblem of golden wind swirls around a coin |
| icon-vfx-cardback | icon | the back of a tall card with a deep blue night-sky pattern, a gold sky-tower emblem and an ornate gold border |
| icon-vfx-starburst | icon | a bright eight-point starburst of white light |
| icon-vfx-portal | icon | a circular summoning portal of swirling blue light ringed with gold runes |
| icon-vfx-sparkle | icon | a small cluster of bright four-point sparkles |
| icon-trophy-bronze | icon | a bronze trophy cup with a small wing on each handle |
| icon-trophy-silver | icon | a silver trophy cup with a small wing on each handle and a star on the front |
| icon-trophy-gold | icon | a gold trophy cup with wings on the handles and a sky-tower emblem on the front |
| icon-trophy-platinum | icon | a platinum trophy cup with icy cyan crystal inlays and wide wings |
| icon-hud-calendar | icon | a small parchment calendar page with a sun emblem and a red ribbon bookmark |
| icon-hud-gempouch | icon | a small leather pouch spilling colourful gems |
| icon-mat-meadowShard | icon | a mossy green stone shard with tiny flowers |
| icon-mat-meadowBar | icon | a smooth bar of green meadowstone with a leaf inlay |
| icon-mat-cloudShard | icon | a strand of shimmering white cloud silk |
| icon-mat-cloudBolt | icon | a rolled bolt of white cloudsilk cloth tied with a blue ribbon |
| icon-mat-stormShard | icon | a jagged dark slate shard crackling with blue lightning |
| icon-mat-stormIngot | icon | a dark steel ingot with glowing blue lightning veins |
| icon-mat-auroraShard | icon | a shard of iridescent green and pink aurora glass |
| icon-mat-auroraPrism | icon | a polished triangular prism of aurora glass casting small rainbows |
| icon-mat-orbitShard | icon | a twisted scrap of pale grey space alloy with rivets |
| icon-mat-orbitPlate | icon | a clean plate of pale grey space alloy stamped with a ring emblem |
| icon-mat-starShard | icon | a small glowing ember of white-gold starfire |
| icon-mat-starCore | icon | a sphere of white-gold starfire held in a brass cage |
| icon-mat-cometShard | icon | a pinch of sparkling blue comet dust |
| icon-mat-cometHeart | icon | a glowing blue-white comet heart crystal with a short trailing tail |
| icon-mat-crownShard | icon | a tiny mote of crown-gold light |
| icon-mat-crownSigil | icon | a gold disc engraved with a crown of stars, glowing |
| bg-forge-far | scene | a sky forge inside a mountain-top observatory, a great anvil under a domed window full of stars, glowing furnace light, chains and tools hanging on the walls, no characters |
| bg-comet-far | bg-far | a deep blue night sky crossed by a bright comet with a long glowing tail, scattered stars and faint planets |
| bg-comet-mid | bg-mid | layered soft bands of blue-white comet dust cloud, flat shapes rising from the bottom edge |
| bg-comet-near | bg-near | a road of pale grey comet ice paved with blue glowing stones, frost crystals hanging on the front face |
| bg-nebula-far | bg-far | a vast pink and violet nebula with glowing gas pillars and newborn stars |
| bg-nebula-mid | bg-mid | layered flat silhouettes of dark violet nebula gas clouds rising from the bottom edge |
| bg-nebula-near | bg-near | a walkway of dark violet crystal with glowing pink seams, crystal drips hanging on the front face |
| bg-pulsar-far | bg-far | a spinning pulsar star sweeping two bright beams of white light across a black sky ringed with blue |
| bg-pulsar-mid | bg-mid | low arcs of pale blue energy rising from the bottom edge, layered flat shapes |
| bg-pulsar-near | bg-near | a stepped walkway of white stone with blue glowing pulse lines, cables hanging on the front face |
| bg-eventide-far | bg-far | a twilight sky at the rim of the world, a deep orange horizon fading to indigo, a huge setting sun and the first stars |
| bg-eventide-mid | bg-mid | layered silhouettes of distant dark purple cliffs at dusk rising from the bottom edge |
| bg-eventide-near | bg-near | a weathered bronze and stone ledge with lanterns hanging on the front face in warm dusk light |
| bg-crown-far | bg-far | a ring of bright golden stars forming a giant crown in a deep blue sky, soft golden light rays |
| bg-crown-mid | bg-mid | layered flat bands of golden starlight haze rising from the bottom edge |
| bg-crown-near | bg-near | a white marble walkway with gold star inlays, golden banners hanging on the front face |
| bg-drift-far | bg-far | an ocean of slowly turning spiral galaxies in a deep teal void |
| bg-drift-mid | bg-mid | layered flat bands of teal galaxy dust rising from the bottom edge |
| bg-drift-near | bg-near | a walkway of dark glass reflecting the stars, thin silver chains hanging below the edge |
| bg-rift-far | bg-far | a cracked night sky with brilliant white light pouring through a jagged rift with violet edges |
| bg-rift-mid | bg-mid | layered flat silhouettes of shattered dark rock ridges rising from the bottom edge, violet rim light |
| bg-rift-near | bg-near | a walkway of black stone with glowing white cracks, broken chains hanging on the front face |
| bg-halo-far | bg-far | a dark planet ringed by a halo of small suns, warm golden light, black space |
| bg-halo-mid | bg-mid | layered flat bands of warm golden dust rising from the bottom edge |
| bg-halo-near | bg-near | a walkway of polished gold-veined stone with sun discs hanging on the front face |
| bg-dusk-far | bg-far | a warm dusk sky of deep orange and rose clouds, a low red sun, paper lanterns drifting upward |
| bg-starfall-far | bg-far | a deep indigo night sky full of falling stars with bright streaks, a large pale moon |
| bg-eclipse-far | bg-far | a dark sky with a black eclipsed sun ringed by a blazing red-gold corona, drifting ash clouds |
| bg-celestial-far | bg-far | a radiant pale cyan sky with sweeping aurora ribbons, golden light rays and glowing white clouds |
