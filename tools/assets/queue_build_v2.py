"""Build tools/assets/queue-v2.json (+ ids-v2.json for check.mjs) from docs/assets/art-direction-v2.md, one entry per candidate.

    python tools/assets/queue_build_v2.py        # writes both files, prints the count per kind

Same entry shape as queue_build.py, so run_queue.py runs it (via run_queue_v2.py). The style recipe is parsed from art-direction.md.
Kinds: minion, elite (3 candidates, ground), raid (plating = 3 text-to-image candidates; frame/heart = 2 edits of the PICKED plating
candidate, so build this again after picking plating), icon (3 candidates). Every entry carries batch A (the tables above), B (gear,
gem, material, currency, trophy... icons) or C (stage backgrounds, era skies, the Forge scene): B and C are the `## Queue table` of
docs/assets/gear-art.md (slice-gear), 2 candidates each, the same recipes as queue_build.build_gear. Does not touch queue.json (music).
"""
import collections
import json
import re
import sys

import common as C
import queue_build as Q

V2 = f"{C.REPO}/docs/assets/art-direction-v2.md"
QUEUE_V2 = f"{C.HERE}/queue-v2.json"
IDS_V2 = f"{C.HERE}/ids-v2.json"
# Frame px per kind, sized for the Battle Focus zoom (~1.6x) at 3x DPR so art stays crisp (Hunter 2026-11-14); check.mjs reads them via ids-v2.json.
PX = {"minion": 352, "elite": 480, "raid": 768, "ally": 768, "pet": 640}  # ally: a 3-frame strip (idle|attack|hit) of 768 cells; pet: single frames
# Icon px: 128 where it shows at <= ~44 CSS px (HUD cluster, chips, gem/material/set tiles), 192 for item/badge/medal/trophy/chest art, 256 card back
ICON_SMALL = ("talent-", "roster-", "hud-", "aether", "cur-", "gem-", "mat-", "set-", "cache-key", "vfx-sparkle", "vfx-starburst")
icon_px = lambda i: 256 if i == "vfx-cardback" else 128 if i.startswith(ICON_SMALL) else 192
GEAR = f"{C.REPO}/docs/assets/gear-art.md"
ROSTER = f"{C.REPO}/docs/assets/roster-art.md"  # slice-roster: allies, pets, talent icons (batch D; pet growth edits = batch E)
PORTRAIT = "head and face in the upper third of the frame, centred, nothing covering the face"
# Qwen ignores negations: "nothing covering the face" painted black voids over the faces of marro/corin (2026-11-14), so those two say it positively
PORTRAIT_FIX = {"ally-marro", "ally-corin"}
PORTRAIT_OK = "head and face in the upper third of the frame, centred, face clearly visible and well lit"
POSE = ("Same character as image 1: identical design, outfit, colours and art style, the same plain flat light grey background, framing "
        "and scale. Change only the pose: the character is ")
GROW = ("Same animal as image 1: identical species, colours and art style, the same plain flat light grey background and flat ground "
        "contact. Change only its growth stage: it has grown into ")
ROSTER_ROWS = r"^\| ([\w-]+) \| (unit|pose:attack|pose:hit|pet|icon|reuse) \| (.+) \|$"


def reuse():
    """roster-art.md `reuse` rows: new id -> the existing asset id its manifest entry copies (no generation)."""
    rows = open(ROSTER, encoding="utf-8").read().split("## Queue table")[1]
    return {i: re.match(r"[\w-]+", sub).group() for i, kind, sub in re.findall(ROSTER_ROWS, rows, re.M) if kind == "reuse"}
STATES = ("plating", "frame", "heart")
EDIT = ("Same creature as image 1: identical design, silhouette, pose, camera angle, framing, scale, colours and art style, the same "
        "plain flat light grey background and flat ground contact. Change only the armour damage: ")


def build():
    t = open(C.ART, encoding="utf-8").read()
    v = open(V2, encoding="utf-8").read()
    prefix = Q.tick(t, r"## Style prompt[^\n]*\n`([^`]+)`")
    sprite = Q.tick(t, r"\*\*Sprites\*\* append `([^`]+)`")
    neg = Q.tick(t, r"\*\*Negative:\*\* `([^`]+)`")
    posture = Q.tick(v, r"\*\*Posture text\*\* appended to every creature: `([^`]+)`")
    obj = sprite.replace("full body, single character", "single object")
    q = []

    def add(**e):
        e.setdefault("negative", neg)
        e.setdefault("size", [1024, 1024])
        e.setdefault("workflow", "qwen_image")
        e.setdefault("batch", "A")
        for c in range(1, e.pop("n") + 1):
            q.append({**e, "candidate": c, "seed": C.seed_for(e["id"], c)})

    for m in re.finditer(r"^\| ((minion)-(\w+)-\d|(elite)-(\w+)) \| [^|]+ \| ground \| (.+) \|$", v, re.M):
        i, kind = m.group(1), m.group(2) or m.group(4)
        band = m.group(3) or m.group(5)
        add(id=i, kind=kind, n=3, stance="ground", band=band, prompt=f"{prefix}, {m.group(6)}, {posture}, {sprite}")
    for m in re.finditer(r"^\| (raid-\w+) \| [^|]+ \| ground \| ([^|]+) \| ([^|]+) \| ([^|]+) \|$", v, re.M):
        i, *cells = m.groups()
        cells = [c.strip() for c in cells]
        add(id=f"{i}-plating", kind="raid", n=3, stance="ground", state="plating",
            prompt=f"{prefix}, {cells[0]}, a colossal imposing raid boss, front three-quarter view, standing on flat ground with every foot "
                   f"touching the ground, the whole body visible, {sprite}")
        for state, text in zip(STATES[1:], cells[1:]):
            add(id=f"{i}-{state}", kind="raid", n=2, stance="ground", state=state, workflow="qwen_edit", negative="",
                ref_id=f"{i}-plating", ref_candidate=C.pick_of(f"{i}-plating"), prompt=f"{EDIT}{text}.")
    for i, w, h, text in re.findall(r"^\| (title-keyart-(?:wide|tall)) \| (\d+)x(\d+) \| (.+) \|$", v, re.M):  # no cut-out: a full scene
        add(id=i, kind="title", n=2, batch="T", size=[int(w), int(h)], prompt=f"{prefix}, {text}")
    sec = v.split("## HUD, live-ops")[1].split("\n## ")[0]
    for m in re.finditer(r"^\| ([\w-]+) \| (.+) \|$", sec, re.M):
        if m.group(1) not in ("Id", "---"):
            add(id=f"icon-{m.group(1)}", kind="icon", n=3, batch="A", prompt=f"{prefix}, game UI icon: {m.group(2)}, {obj}")
    bgsfx = Q.tick(t, r"\*\*Backgrounds\*\* append `([^`]+)`")
    grey = "isolated on a plain flat light grey background"
    recipe = {
        "icon": lambda x: f"{prefix}, game UI icon: {x}, {obj}",
        "scene": lambda x: f"{prefix}, {x}, {bgsfx}",
        "bg-far": lambda x: f"{prefix}, {x}, distant view only, everything resting on the horizon, nothing in the foreground, far background layer, {bgsfx}",
        "bg-mid": lambda x: f"{prefix}, {x}, along the bottom of the image, {grey}, {bgsfx}",
        "bg-near": lambda x: f"{prefix}, a straight ledge tile from a 2D platformer in strict side elevation: {x}, {Q.WALKWAY}, {grey} above it, {bgsfx}",
    }
    have = {e["id"] for e in q}
    rows = open(GEAR, encoding="utf-8").read().split("## Queue table")[1]
    for i, kind, subject in re.findall(r"^\| ((?:icon|bg)-[\w-]+) \| (icon|scene|bg-far|bg-mid|bg-near) \| (.+) \|$", rows, re.M):
        if i in have:
            continue  # icon-hud-calendar is defined in batch A (same id, same file)
        add(id=i, kind="bg-far" if kind == "scene" else kind, n=2, batch="B" if kind == "icon" else "C", prompt=recipe[kind](subject),
            size=[1344, 672] if kind == "bg-near" else [1024, 1024])
    rows = open(ROSTER, encoding="utf-8").read().split("## Queue table")[1]
    for i, kind, subject in re.findall(ROSTER_ROWS, rows, re.M):
        if kind == "unit":
            add(id=i, kind="ally", n=3, stance="ground", batch="D",
                prompt=f"{prefix}, fantasy adventurer character, {subject}, standing firmly on flat ground, full body, both feet visible at the "
                       f"bottom of the frame, {PORTRAIT_OK if i in PORTRAIT_FIX else PORTRAIT}, {sprite}")
        elif kind.startswith("pose:"):  # one edit per unit candidate, from that candidate (the crew1-5 recipe)
            for c in (1, 2, 3):
                q.append({"id": i, "kind": "pose", "pose": kind[5:], "candidate": c, "workflow": "qwen_edit", "negative": "", "size": [1024, 1024],
                          "seed": C.seed_for(i + kind[5:], c), "batch": "D", "prompt": f"{POSE}{subject}."})
        elif kind == "pet":
            text = re.sub(r"^\[(ground|perch)\] ", "", subject)
            if i.endswith("-0"):
                add(id=i, kind="pet", n=3, stance="ground", batch="D",
                    prompt=f"{prefix}, {text}, resting on flat ground, the whole animal visible, {PORTRAIT}, {sprite}")
            else:  # tiers 1-2: edits of the picked tier-0 candidate, so every tier is clearly the same animal
                t0 = i.rsplit("-", 1)[0] + "-0"
                add(id=i, kind="pet", n=1, stance="ground", batch="E", workflow="qwen_edit", negative="", ref_id=t0, ref_candidate=C.pick_of(t0),
                    prompt=f"{GROW}{text}.")
        elif kind == "icon":
            add(id=i, kind="icon", n=2, batch="D", prompt=recipe["icon"](subject))
    return q


def ids(q):
    """What check.mjs must accept: every sprite id with its frame px, and every icon id."""
    bgs = {}
    for e in q:
        if e["kind"].startswith("bg-") and e["candidate"] == 1:
            _, band, layer = e["id"].split("-")
            bgs.setdefault(band, []).append(layer)
    out = {"sprites": {e["id"]: PX[e["kind"]] for e in q if e["kind"] in PX},
            "icons": {e["id"][5:]: icon_px(e["id"][5:]) for e in q if e["kind"] == "icon"}, "backgrounds": bgs, "reuse": reuse()}
    for new, old in reuse().items():  # reused assets keep their own frame size (crew strips 160, dragon stages 288)
        out["sprites"][new] = 160 if old.startswith("crew") else 288
    for e in q:  # head-and-shoulders crops post_v2 writes for every new ally and pet (icons section, 256 px)
        if e["kind"] in ("ally", "pet") and e["candidate"] == 1:
            out["icons"][f"{e['id']}-portrait"] = 256
    return out


if __name__ == "__main__":
    q = build()
    C.save_json(QUEUE_V2, q)
    C.save_json(IDS_V2, ids(q))
    n = collections.Counter(e["kind"] for e in q)
    print(f"{len(q)} jobs -> {QUEUE_V2}")
    for k, c in n.items():
        print(f"  {k:7} {c}")
    a = collections.Counter(e["kind"] for e in q if e["batch"] == "A")
    expect = {"minion": 72, "elite": 18, "raid": 12 + 16, "icon": 60}
    if dict(a) != expect:
        sys.exit(f"batch A counts differ from the art-direction-v2 tables: {dict(a)} != {expect}")
