"""Build tools/assets/queue.json from docs/assets/art-direction.md (tables parsed, not retyped), one entry per candidate.

    python tools/assets/queue_build.py        # writes queue.json, prints the count per kind (--music: music entries only)

Entry: {id, kind, prompt, negative, seed, size, workflow, candidate} plus pose/ref (poses) or duration/bpm/keyscale (music).
unit/sentinel/guardian entries carry stance (ground|hover) from the art-direction tables.
Kinds: unit, pose, sentinel, guardian, bg-far, bg-mid, bg-near, icon, music. Candidates: 3 for units and Guardians, else 2.
"""
import collections
import os
import re
import sys

import common as C

# Hand-authored where art-direction.md gives no per-item text.
CREW_ROLE = {"climber": "sky climber hero", "crew1": "mountaineer warrior"}
ATTACK = {
    "climber": "swinging the glowing crystal ice axe in a powerful overhead strike, leaning into the blow",
    "crew1": "swinging the iron grappling anchor in a heavy overhead smash",
    "crew2": "drawing the longbow and releasing a glowing wind-rune arrow",
    "crew3": "thrusting the lantern staff forward, releasing a burst of golden light",
    "crew4": "arms thrown wide, lightning chains arcing from the forearms",
    "crew5": "lunging forward with the comet-tipped lance in a piercing thrust",
}
HIT = "flinching backward in pain, one arm raised to shield the face, eyes squeezed shut, body recoiling"
STANCE = {"ground": "standing firmly on flat ground, full body, both feet visible at the bottom of the frame",
          "hover": "floating in mid-air, nothing beneath it"}
# Near layers are a bare flat ledge: Qwen draws a scene unless told "ledge tile ... side elevation". Mid layers (parsed from the md,
# "- **<band> mid:**") are distant scenery resting on the horizon; Qwen ignores negations, so no "no floating ..." wording anywhere.
WALKWAY = ("built as a bare flat horizontal ledge running off the left and right edges of the image along the bottom, its top surface "
           "flat and level, ivy and banners hanging on the front face below the top, completely empty and clear above the ledge")


ICONS = {
    "app": "square mobile app icon, a glowing crystal ice axe against a sunrise sky over a sea of clouds",
    "gold": "a gold coin with a sky-tower emblem", "sparks": "a teal four-point spark",
    "embers": "an orange glowing ember", "ability-overdrive": "a fist of light",
    "ability-goldRush": "a fountain of gold coins", "ability-skyfall": "a falling meteor with a fiery trail",
    "boon-keenEye": "a keen golden eye with a bright pupil", "boon-twinStrike": "two crossed glowing blades",
    "boon-rallyCry": "a battle horn with sound waves", "boon-goldVein": "a rock with a vein of gold running through it",
    "boon-stillAir": "a calm white feather floating inside a ring of still air",
    "boon-stormCharge": "a lightning bolt inside a glowing orb", "boon-tailwind": "swirling wind streaks carrying a small leaf",
    "boon-heavyHand": "a mailed fist hammering down", "boon-brightCore": "a radiant glowing crystal core",
    "boon-downpour": "a rain cloud pouring crystal-clear raindrops", "boon-quickHands": "a pair of nimble hands with speed lines",
    "boon-luckyFind": "a four-leaf clover with a small gem",
    "summit-basecamp": "a basecamp tent on a mountain ledge", "summit-longWatch": "a watchtower with a large watching eye",
    "summit-steadyHands": "two steady hands holding a glowing crystal",
}
KEYSCALE = {"title": "D major", "meadow": "G major", "cloud": "D major", "storm": "D minor", "aurora": "E minor",
            "orbit": "A minor", "star": "D minor", "guardian": "E minor"}
BAND_OF_FLOOR = [(1, "meadow"), (10, "cloud"), (20, "storm"), (30, "aurora"), (40, "orbit"), (50, "star")]


def band_of(floor):
    return [b for lo, b in BAND_OF_FLOOR if floor >= lo][-1]


def tick(text, pattern):
    return " ".join(re.search(pattern, text, re.S).group(1).split())


def build_gear():
    """v0.2 gear art: the `## Queue table` of docs/assets/gear-art.md (`| id | kind | subject |`), same recipes as below."""
    t = open(C.ART, encoding="utf-8").read()
    prefix = tick(t, r"## Style prompt[^\n]*\n`([^`]+)`")
    sprite = tick(t, r"\*\*Sprites\*\* append `([^`]+)`")
    bgsfx = tick(t, r"\*\*Backgrounds\*\* append `([^`]+)`")
    neg = tick(t, r"\*\*Negative:\*\* `([^`]+)`")
    obj = sprite.replace("full body, single character", "single object")
    grey = "isolated on a plain flat light grey background"
    rows = open(os.path.join(os.path.dirname(C.ART), "gear-art.md"), encoding="utf-8").read().split("## Queue table")[1]
    recipe = {
        "icon": lambda s: f"{prefix}, game UI icon: {s}, {obj}",
        "scene": lambda s: f"{prefix}, {s}, {bgsfx}",
        "bg-far": lambda s: f"{prefix}, {s}, distant view only, everything resting on the horizon, nothing in the foreground, far background layer, {bgsfx}",
        "bg-mid": lambda s: f"{prefix}, {s}, along the bottom of the image, {grey}, {bgsfx}",
        "bg-near": lambda s: f"{prefix}, a straight ledge tile from a 2D platformer in strict side elevation: {s}, {WALKWAY}, {grey} above it, {bgsfx}",
    }
    q = []
    for i, kind, subject in re.findall(r"^\| ((?:icon|bg)-[\w-]+) \| (icon|scene|bg-far|bg-mid|bg-near) \| (.+) \|$", rows, re.M):
        for c in (1, 2):
            q.append({"id": i, "kind": "bg-far" if kind == "scene" else kind, "candidate": c, "seed": C.seed_for(i, c), "negative": neg,
                      "workflow": "qwen_image", "size": [1344, 672] if kind == "bg-near" else [1024, 1024], "prompt": recipe[kind](subject)})
    return q


if __name__ == "__main__" and "--gear" in sys.argv:  # gear art only: its own queue file, never the main queue.json
    _q = build_gear()
    _out = os.environ.get("SKYREACH_QUEUE") or os.path.join(os.path.dirname(C.QUEUE), "queue-gear.json")
    C.save_json(_out, _q)
    sys.exit(print(f"{len(_q)} gear jobs ({len(_q) // 2} assets) -> {_out}"))


def build():
    t = open(C.ART, encoding="utf-8").read()
    prefix = tick(t, r"## Style prompt[^\n]*\n`([^`]+)`")
    sprite = tick(t, r"\*\*Sprites\*\* append `([^`]+)`")
    bgsfx = tick(t, r"\*\*Backgrounds\*\* append `([^`]+)`")
    neg = tick(t, r"\*\*Negative:\*\* `([^`]+)`")
    music_sfx = tick(t, r"Every music prompt appends `([^`]+)`")
    obj = sprite.replace("full body, single character", "single object")  # icons: same flat-grey cut-out recipe
    # Hover subjects must never read as a person in mid-air: no "character" / "construct" wording for them (descriptions say what they are).
    core = lambda st: "crystalline construct with a glowing core, " if st == "ground" else ""
    suffix = lambda st: sprite if st == "ground" else sprite.replace("full body, single character", "single subject")
    cells = lambda m: [c.strip() for c in m.group(0).strip("|").split("|")]
    q = []

    def add(**e):
        e.setdefault("negative", neg)
        e.setdefault("size", [1024, 1024])
        e.setdefault("workflow", "qwen_image")
        for c in range(1, e.pop("n") + 1):
            q.append({**e, "candidate": c, "seed": C.seed_for(e["id"] + e.get("pose", ""), c)})

    for m in re.finditer(r"^\| (climber|crew\d) \|.*\|$", t, re.M):
        i, _, role, stance, _, notes = cells(m)
        add(id=i, kind="unit", n=3, stance=stance, prompt=f"{prefix}, fantasy {CREW_ROLE.get(i, role)} character, {notes}, {sprite}")
        for pose, what in (("attack", ATTACK[i]), ("hit", HIT)):
            for c in range(1, 4):  # poses come from each unit candidate
                q.append({"id": i, "kind": "pose", "pose": pose, "candidate": c, "workflow": "qwen_edit", "negative": "",
                          "size": [1024, 1024], "seed": C.seed_for(i + pose, c),
                          "prompt": "Same character as image 1: identical design, outfit, colours and art style, the same plain flat "
                                    f"light grey background, framing and scale. Change only the pose: the character is {what}."})
    for m in re.finditer(r"^\| (meadow|cloud|storm|aurora|orbit|star) \(\d+[^)]*\) \|.*\|$", t, re.M):
        band, *two = cells(m)
        band = band.split()[0]
        for k, cell in enumerate(two, 1):
            stance, name, desc = re.match(r"\[(ground|hover)\] ([^:]+): (.+)$", cell).groups()
            add(id=f"sentinel-{band}-{k}", kind="sentinel", n=2, stance=stance,
                prompt=f"{prefix}, {desc}, {core(stance)}{STANCE[stance]}, {suffix(stance)}")
    for m in re.finditer(r"^\| (\d\d) \| (\d+) \| (?:Keeper|Warden) \| (?:ground|hover) \| \*\*[^*]+\*\* \|.*\|$", t, re.M):
        slot, floor, _, stance, _, notes = cells(m)
        add(id=f"guardian-{slot}", kind="guardian", n=3, band=band_of(int(floor)), stance=stance,
            prompt=f"{prefix}, {notes.split(';')[0]}, imposing boss, {core(stance)}{STANCE[stance]}, {suffix(stance)}")
    bgsec = t.split("## Backgrounds")[1].split("## Icons")[0]
    mids = dict(re.findall(r"^- \*\*(\w+) mid:\*\* (.+)$", bgsec, re.M))
    for m in re.finditer(r"^- \*\*(\w+):\*\* (.+)$", bgsec, re.M):
        band, desc = m.groups()
        *far, near = [s.replace(" (near)", "") for s in desc.split(", ")]
        grey = "isolated on a plain flat light grey background"
        add(id=f"bg-{band}-far", kind="bg-far", n=2,
            prompt=f"{prefix}, {', '.join(far)}, distant view only, everything resting on the horizon, nothing in the foreground, far background layer, {bgsfx}")
        add(id=f"bg-{band}-mid", kind="bg-mid", n=2,
            prompt=f"{prefix}, {mids[band]}, along the bottom of the image, {grey}, {bgsfx}")
        add(id=f"bg-{band}-near", kind="bg-near", n=2, size=[1344, 672],
            prompt=f"{prefix}, a straight ledge tile from a 2D platformer in strict side elevation: {near}, {WALKWAY}, {grey} above it, {bgsfx}")
    for i, what in ICONS.items():
        add(id=f"icon-{i}", kind="icon", n=2, prompt=f"{prefix}, game UI icon: {what}, {obj}" if i != "app"
            else f"{prefix}, {what}, centered composition, no text")
    # Pass 2 (2026-11-13 night): class looks = edits of the picked Climber; dragon stages = new images.
    for m in re.finditer(r"^\| (climber-\w+) \| (.+) \| (.+) \|$", t, re.M):
        i, outfit, attack = m.groups()
        for c in range(1, 3):
            q.append({"id": i, "kind": "unit", "stance": "ground", "candidate": c, "workflow": "qwen_edit", "negative": "",
                      "size": [1024, 1024], "seed": C.seed_for(i, c), "ref_id": "climber", "ref_candidate": C.pick_of("climber"),
                      "prompt": "Same character as image 1: identical face, silver-white hair, brass goggles, build and art style, the same "
                                f"plain flat light grey background, framing, pose and scale. Change only the outfit and weapon: {outfit}."})
            for pose, what in (("attack", attack), ("hit", HIT)):
                q.append({"id": i, "kind": "pose", "pose": pose, "candidate": c, "workflow": "qwen_edit", "negative": "",
                          "size": [1024, 1024], "seed": C.seed_for(i + pose, c),
                          "prompt": "Same character as image 1: identical design, outfit, colours and art style, the same plain flat "
                                    f"light grey background, framing and scale. Change only the pose: the character is {what}."})
    for m in re.finditer(r"^\| (dragon-\w+) \| (ground|hover) \| (.+) \|$", t, re.M):
        i, stance, desc = m.groups()
        # Objects (the egg) must not get the creature wording "both feet visible": that painted claws under the nest.
        where = "resting on flat ground, the whole object visible" if stance == "ground" else STANCE[stance]
        add(id=i, kind="pet", n=3, stance=stance, prompt=f"{prefix}, {desc}, {where}, {suffix('hover')}")
    # Music styles (v0.2): the main table = hybrid (the default, id music-<band>, 4 candidates); "### Music style: <s>" tables = the alternates
    # (id <s>/music-<band>, 3 candidates). classic = the v0.1 set, kept as shipped (no rows, nothing to generate).
    mus = t.split("\n## Music")[1].split("\n## ")[0]
    parts = re.split(r"^### Music style: (\w+).*$", mus, flags=re.M)
    for style, text in [("hybrid", parts[0]), *zip(parts[1::2], parts[2::2])]:
        for m in re.finditer(r"^\| (music-\w+) \| (.+) \|$", text, re.M):
            i, brief = m.groups()
            add(id=i if style == "hybrid" else f"{style}/{i}", style=style, kind="music", n=4 if style == "hybrid" else 3,
                workflow="ace15_turbo_2b", negative="", size=None, duration=C.MUSIC_S,
                bpm=int(re.search(r"(\d+) bpm", brief).group(1)), keyscale=KEYSCALE[i[6:]], prompt=f"{brief}, {music_sfx}")
    return q


if __name__ == "__main__":
    q = build()
    if "--music" in sys.argv:  # music-only queue (v0.2 sound pass): write it to SKYREACH_QUEUE, skip the all-kinds count check
        q = [e for e in q if e["kind"] == "music"]
        C.save_json(C.QUEUE, q)
        sys.exit(print(f"{len(q)} music jobs -> {C.QUEUE}"))
    C.save_json(C.QUEUE, q)
    n = collections.Counter(e["kind"] for e in q)
    print(f"{len(q)} jobs -> {C.QUEUE}")
    for k, v in n.items():
        print(f"  {k:9} {v}")
    expect = {"unit": 26, "pose": 52, "pet": 12, "sentinel": 24, "guardian": 36, "bg-far": 12, "bg-mid": 12, "bg-near": 12, "icon": 44, "music": 80}
    if dict(n) != expect:
        sys.exit(f"queue counts differ from the art-direction tables: {dict(n)} != {expect}")
