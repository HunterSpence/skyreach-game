"""Contact sheets for the wave-2 art: every candidate of every id, grouped so one look judges a whole set.

    python tools/assets/sheet_v2.py [outdir]     # default C:/Users/Hunter/games/idle-climber-wt/scratch/art2/sheets

minions-<band>.jpg (4 minions + the elite, rows = ids, columns = candidates), raid-<name>.jpg (rows = plating/frame/heart),
ally-<name>.jpg (rows idle/attack/hit), pet-<animal>.jpg (rows tier 0/1/2), icons-A*/B*/D*.jpg (12 icons per sheet, one tile per icon), bg-C*.jpg (3 background sets per sheet, rows far/mid/near). Shows the BiRefNet cut-out over a slate blue (what the game draws), else the raw.
The picked candidate (picks.json) is marked PICK. Uses contact_sheet.py's font and label style; nothing is committed.
"""
import os
import sys

from PIL import Image, ImageDraw

import common as C
import contact_sheet as CS
import queue_build_v2 as V

BG = (74, 92, 120)


def thumb(e, cell):
    raw = C.raw_path(e)
    cut = f"{C.RAW}/cut/{os.path.basename(raw)}"
    if os.path.exists(cut):
        fg = Image.open(cut).convert("RGBA")
        im = Image.new("RGB", fg.size, BG)
        im.paste(fg, mask=fg.getchannel("A"))
    elif os.path.exists(raw):
        im = Image.open(raw).convert("RGB")
    else:
        return None
    im.thumbnail((cell, cell), Image.LANCZOS)
    out = Image.new("RGB", (cell, cell), (40, 40, 40))
    out.paste(im, ((cell - im.width) // 2, (cell - im.height) // 2))
    return out


def sheet(path, tiles, cell, per_row):
    """tiles: [(title, [entry, ...])]; each tile is one row of candidates; `per_row` tiles side by side."""
    w = max(len(es) for _, es in tiles)
    lab = 20
    rows = -(-len(tiles) // per_row)
    img = Image.new("RGB", (per_row * w * cell, rows * (cell + lab)), (24, 24, 24))
    d = ImageDraw.Draw(img)
    for n, (title, es) in enumerate(tiles):
        x0, y0 = (n % per_row) * w * cell, (n // per_row) * (cell + lab)
        for k, e in enumerate(es):
            t = thumb(e, cell)
            if t is None:
                continue
            img.paste(t, (x0 + k * cell, y0 + lab))
            pick = e["candidate"] == C.pick_of(e["id"])
            d.text((x0 + k * cell + 4, y0 + 3), f"{title} c{e['candidate']}{'  PICK' if pick else ''}",
                   fill=(255, 215, 90) if pick else (230, 230, 230), font=CS.FONT)
    img.save(path, quality=82)
    print(path)


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "C:/Users/Hunter/games/idle-climber-wt/scratch/art2/sheets"
    os.makedirs(out, exist_ok=True)
    q = C.load_json(V.QUEUE_V2, [])
    by = {}
    for e in q:
        by.setdefault(e["id"] + (":" + e["pose"] if e.get("pose") else ""), []).append(e)
    for band in C.BANDS:
        ids = [f"minion-{band}-{i}" for i in range(1, 5)] + [f"elite-{band}"]
        sheet(f"{out}/minions-{band}.jpg", [(i, by[i]) for i in ids], 256, 1)
    for name in sorted({i.rsplit("-", 1)[0] for i in by if i.startswith("raid-")}):
        sheet(f"{out}/{name}.jpg", [(f"{name}-{s}", by[f"{name}-{s}"]) for s in V.STATES], 300, 1)
    for i in [i for i in by if i.startswith("ally-") and ":" not in i]:  # rows: idle, attack, hit
        sheet(f"{out}/{i}.jpg", [(i, by[i]), (i + " attack", by[i + ":attack"]), (i + " hit", by[i + ":hit"])], 256, 1)
    for animal in sorted({i.split("-")[1] for i in by if i.startswith("pet-")}):  # rows: tier 0, 1, 2
        sheet(f"{out}/pet-{animal}.jpg", [(f"pet-{animal}-{t}", by[f"pet-{animal}-{t}"]) for t in range(3)], 256, 1)
    for b in "ABD":
        icons = [i for i, es in by.items() if i.startswith("icon-") and es[0]["batch"] == b]
        for n in range(0, len(icons), 12):
            sheet(f"{out}/icons-{b}{n // 12 + 1}.jpg", [(i[5:], by[i]) for i in icons[n:n + 12]], 176, 3)
    sets = sorted({i.split("-")[1] for i, es in by.items() if i.startswith("bg-")})
    for n in range(0, len(sets), 3):  # 3 sets per sheet: rows far/mid/near per set
        tiles = [(i, by[i]) for st in sets[n:n + 3] for ly in ("far", "mid", "near") if (i := f"bg-{st}-{ly}") in by]
        sheet(f"{out}/bg-C{n // 3 + 1}.jpg", tiles, 280, 1)


if __name__ == "__main__":
    main()
