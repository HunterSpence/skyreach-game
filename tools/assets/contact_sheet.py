"""Labelled JPG contact sheets of every generated candidate, one per sprite/icon id and one per background band.

    python tools/assets/contact_sheet.py [--smoke]     # -> docs/assets/candidates/<id>.jpg

Rows = candidates (units: idle | attack | hit; backgrounds: far | mid | near). The picked candidate is marked PICK.
Raw images are shown as generated (flat grey background), so the picker judges the cut-out inputs, not the post result.
"""
import argparse
import collections
import json
import os

from PIL import Image, ImageDraw, ImageFont

import common as C

CELL, LABEL_H = 256, 22
FONT = ImageFont.load_default(size=13)


def thumb(path):
    im = Image.open(path).convert("RGB")
    im.thumbnail((CELL, CELL), Image.LANCZOS)
    cell = Image.new("RGB", (CELL, CELL), (60, 60, 60))
    cell.paste(im, ((CELL - im.width) // 2, (CELL - im.height) // 2))
    return cell


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--smoke", action="store_true")
    a = ap.parse_args()
    groups = collections.defaultdict(lambda: collections.defaultdict(list))  # sheet -> candidate -> [(label, entry)]
    for e in C.select(json.load(open(C.QUEUE, encoding="utf-8")), a.smoke):
        if e["kind"] == "music" or not os.path.exists(C.raw_path(e)):
            continue
        sheet = "-".join(e["id"].split("-")[:2]) if e["kind"].startswith("bg-") else e["id"]
        groups[sheet][e["candidate"]].append(e)
    os.makedirs(C.CANDIDATES, exist_ok=True)
    for sheet, cands in sorted(groups.items()):
        order = lambda e: ["unit", "pose", "bg-far", "bg-mid", "bg-near"].index(e["kind"]) if e["kind"] in ("unit", "pose", "bg-far", "bg-mid", "bg-near") else 0
        rows = {c: sorted(es, key=lambda e: (order(e), e.get("pose") or "")) for c, es in cands.items()}
        cols = max(len(r) for r in rows.values())
        img = Image.new("RGB", (cols * CELL, len(rows) * (CELL + LABEL_H)), (30, 30, 30))
        d = ImageDraw.Draw(img)
        for r, (c, es) in enumerate(sorted(rows.items())):
            y = r * (CELL + LABEL_H)
            for k, e in enumerate(es):
                img.paste(thumb(C.raw_path(e)), (k * CELL, y + LABEL_H))
                mark = "  PICK" if c == C.pick_of(e["id"]) else ""
                d.text((k * CELL + 4, y + 3), f"{e['id']}{'/' + e['pose'] if e.get('pose') else ''} c{c} seed {e['seed']}{mark}",
                       fill=(255, 215, 90) if mark else (230, 230, 230), font=FONT)
        img.save(f"{C.CANDIDATES}/{sheet}.jpg", quality=80)
    C.log(f"contact sheets: {len(groups)} -> {C.CANDIDATES}")


if __name__ == "__main__":
    main()
