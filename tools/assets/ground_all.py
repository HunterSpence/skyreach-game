"""Stand every sprite on the ground: set stance = "ground" and anchor y = its FEET row / frame height, read back from the SHIPPED
webp files. Rewrites only those two fields of manifest sprite entries (never v, backgrounds, icons or music).

Feet = the lowest opaque row, except (GROUND3, 2026-11-14: Hunter saw the floor-36 newt hover) loose pieces (a separate blob under
1% of the opaque area: debris, sparks) never count, and a sprite listed in feet.json (a tail or feathers trailing below its feet)
is measured only inside its feet columns.

    python tools/assets/ground_all.py [--check]      (--check: change nothing, exit 1 if the manifest is not already grounded)

Opaque = alpha > 24 (the same cut the game's feet test uses). Strips use frame 0 (idle). Idempotent.
"""
import os
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

import common as C

ALPHA_MIN = 24
MIN_PIECE = 0.01  # a separate opaque blob smaller than this share of the opaque area is debris, not a foot
FEET_COLS = {k: v for k, v in C.load_json(os.path.join(os.path.dirname(os.path.abspath(__file__)), "feet.json"), {}).items() if not k.startswith("_")}


def feet(path, w, h, cols=None):
    """Feet row of frame 0 + 1, over the frame height, 3 decimals (see the module doc; tests/e2e/feet.ts measures the same way)."""
    a = np.asarray(Image.open(path).convert("RGBA").crop((0, 0, w, h)).getchannel("A")) > ALPHA_MIN
    lab, n = ndimage.label(a, structure=np.ones((3, 3)))
    if n > 1:
        sizes = np.bincount(lab.ravel())[1:]
        a = np.isin(lab, 1 + np.nonzero(sizes >= MIN_PIECE * a.sum())[0])
    if cols:
        a = a[:, int(cols[0] * w):max(int(cols[0] * w) + 1, int(round(cols[1] * w)))]
    rows = np.nonzero(a.any(axis=1))[0]
    if not len(rows):
        raise SystemExit(f"{path}: frame 0 is fully transparent")
    return round(float(rows.max() + 1) / h, 3)


def main():
    check = "--check" in sys.argv
    m = C.load_json(C.MANIFEST, None)
    if m is None:
        raise SystemExit(f"no manifest at {C.MANIFEST}")
    changed = []
    for key, s in m["sprites"].items():
        path = os.path.join(C.ASSETS, s["file"])
        if not os.path.exists(path):
            raise SystemExit(f"{key}: {path} is missing")
        want = [s["anchor"][0], feet(path, s["w"], s["h"], FEET_COLS.get(key))]
        if s["stance"] != "ground" or s["anchor"] != want:
            changed.append(f"{key}: {s['stance']} {s['anchor'][1]} -> ground {want[1]}")
            s["stance"], s["anchor"] = "ground", want
    print("\n".join(changed) or "already grounded")
    if check:
        sys.exit(1 if changed else 0)
    if changed:
        C.save_json(C.MANIFEST, m)
    print(f"{len(changed)} of {len(m['sprites'])} sprites changed")


if __name__ == "__main__":
    main()
