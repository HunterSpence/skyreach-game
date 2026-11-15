"""Post-process the PICKED candidate of every wave-2 art id (queue-v2.json) into game/public/assets + manifest + license log.

    python tools/assets/post_v2.py [--only id,id]        # CPU only; needs the cut-outs run_art2.py made

Ground sprites (minion, elite, raid): BiRefNet cut-out -> trim -> fit feet-down in an S x S cell (4% pad) -> WebP, manifest
stance "ground", anchor [0.5, y] with y = the lowest opaque row of the SHIPPED sprite (measured, not assumed). The 3 states of a raid
colossus share ONE crop and scale (union bbox), so plating/frame/heart line up when the game swaps them. Icons: the existing recipe at V.icon_px. Backgrounds (batch C): post.process (far/mid/near, groundY) with the q90/88/85 ladder.
Sizes follow the Battle Focus zoom at 3x DPR (V.PX, V.icon_px); WebP ladder sprites q88/85, icons q92/90 (never lower), per-kind byte caps.
Prints each band's pack-size need (one atlas per band: 4 minions 2x2 + the elite) and the MB added.
"""
import argparse
import os
import sys

import numpy as np
from PIL import Image

import common as C
import post as P
import queue_build_v2 as V

CAPS = {"minion": 42_000, "elite": 76_000, "raid": 150_000, "icon": 26_000, "ally": 330_000, "pet": 130_000}  # bytes; the quality ladder below never goes under its floor
QUALITY = {"sprite": (88, 85), "icon": (92, 90), "bg": (90, 88, 85)}  # Hunter 2026-11-14: sprites >= q85, icons >= q90; no visible blur or banding
ALLY_FLASH = {"ally-marro": "#f2e2c4", "ally-sela": "#cdf5f0", "ally-nix": "#e2d4ff", "ally-hale": "#d0e0f4", "ally-corin": "#ffd9e4",
              "ally-dagny": "#ffd5b8", "ally-sorrel": "#d8e8f8"}
FLASH = {"raid-bulwark": "#ffe3b8", "raid-stormhorn": "#e2d6ff", "raid-eclipse": "#dcd2ff", "raid-heartwood": "#dcffc4"}
GEN_TOOL = "ComfyUI headless (local) -> Qwen-Image-2512 -> BiRefNet alpha -> trim + 4% pad -> Lanczos -> WebP"


def refuse_esrgan(img):
    raise RuntimeError("fit needs Real-ESRGAN (GPU): rerun this post under the GPU lock, or pick another candidate")


def save(img, path, ladder, cap):
    """WebP at the first quality of `ladder` whose file fits `cap` bytes, else at the ladder's floor. Returns the quality used."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for q in ladder:
        img.save(path, "WEBP", quality=q, alpha_quality=q, method=6)
        if os.path.getsize(path) <= cap:
            break
    return q


def alpha_bottom(cell):
    """Lowest row with a real body of opaque pixels (>= 1% of the width, min 2 px; a stray speck is not a foot), 0..1 of the cell height."""
    a = np.asarray(cell.getchannel("A")) > 128
    rows = np.nonzero(a.sum(axis=1) >= max(2, round(0.01 * a.shape[1])))[0]
    return round((rows.max() + 1) / a.shape[0], 3)


def write_sprite(sid, kind, cell, es, flash):
    S = V.PX[kind]
    rel = f"sprites/{sid}.webp"
    q = save(cell, f"{C.ASSETS}/{rel}", QUALITY["sprite"], CAPS[kind])
    ay = alpha_bottom(cell)
    C.manifest_upsert("sprites", sid, {"file": rel, "w": S, "h": S, "anchor": [0.5, ay], "scale": 0.5, "stance": "ground", "flash": flash})
    P.log_license(rel, es, GEN_TOOL + f" q{q}")
    n = os.path.getsize(f"{C.ASSETS}/{rel}")
    C.log(f"{sid}: {S}px q{q} {n / 1000:.1f} KB anchor y {ay} (middle-columns feet_y {P.feet_y(cell, S)})")
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only")
    a = ap.parse_args()
    P.esrgan = refuse_esrgan
    q = C.load_json(V.QUEUE_V2, [])
    picked = {e["id"]: e for e in q if e["candidate"] == C.pick_of(e["id"]) and e["kind"] != "pose"}
    poses = {(e["id"], e["pose"], e["candidate"]): e for e in q if e["kind"] == "pose"}
    want = lambda i: not a.only or i in a.only.split(",")
    total, bands, failed = 0, {}, []

    def ready(es):
        miss = [e["id"] for e in es if not os.path.exists(P.cut(C.raw_path(e)))]
        if miss:
            C.log(f"skip {miss}: no cut-out yet (run run_art2.py)")
        return not miss

    for sid, e in picked.items():
        if e["kind"] in ("minion", "elite") and want(sid) and ready([e]):
            n = write_sprite(sid, e["kind"], P.compose([P.load(P.cut(C.raw_path(e)))], V.PX[e["kind"]], True), [e], P.BAND_FLASH[e["band"]])
            total += n
            bands[e["band"]] = bands.get(e["band"], 0) + n
        elif e["kind"] == "icon" and want(sid) and ready([e]):
            rel, px = f"icons/{sid[5:]}.webp", V.icon_px(sid[5:])
            q = save(P.compose([P.load(P.cut(C.raw_path(e)))], px, False), f"{C.ASSETS}/{rel}", QUALITY["icon"], CAPS["icon"])
            C.manifest_upsert("icons", sid[5:], {"file": rel, "w": px, "h": px})
            P.log_license(rel, [e], GEN_TOOL + f" q{q}")
            total += os.path.getsize(f"{C.ASSETS}/{rel}")
            C.log(f"{sid}: {px}px q{q} {os.path.getsize(f'{C.ASSETS}/{rel}') / 1000:.1f} KB")
    for sid, e in picked.items():  # allies: idle|attack|hit strip; pets: one frame; both also write a head-and-shoulders portrait
        if e["kind"] not in ("ally", "pet") or not want(sid):
            continue
        es = [e] + ([poses[(sid, p, e["candidate"])] for p in C.POSES if (sid, p, e["candidate"]) in poses] if e["kind"] == "ally" else [])
        if not ready(es):
            continue
        S = V.PX[e["kind"]]
        idle = P.load(P.cut(C.raw_path(e)))
        strip = P.compose([idle] + [P.load(P.cut(C.raw_path(x)), idle.size) for x in es[1:]], S, True)
        rel, ay = f"sprites/{sid}.webp", alpha_bottom(strip.crop((0, 0, S, S)))
        q_ = save(strip, f"{C.ASSETS}/{rel}", QUALITY["sprite"], CAPS[e["kind"]] * len(es) // (3 if e["kind"] == "ally" else 1))
        entry = {"file": rel, "w": S, "h": S, "anchor": [0.5, ay], "scale": 0.5, "stance": "ground", "flash": ALLY_FLASH.get(sid, "#ffe6c2")}
        if len(es) == 3:
            entry["frames"] = {"count": 3, "anims": P.ANIMS}
        elif e["kind"] == "ally":
            C.log(f"  WARN {sid}: poses missing, single frame")
        C.manifest_upsert("sprites", sid, entry)
        P.log_license(rel, es, GEN_TOOL + f" q{q_}" + (" + Qwen-Image-Edit-2511 poses" if len(es) == 3 else ""))
        side = round(0.45 * S)  # ally portrait = the top 45% of frame 0, centred square (roster-art.md), 256 px
        prel = f"icons/{sid}-portrait.webp"
        if e["kind"] == "ally":
            card = strip.crop(((S - side) // 2, 0, (S + side) // 2, side)).resize((256, 256), Image.LANCZOS)
        else:  # pets: the head is not reliably in the top 45% (a lying whale calf, butterflies on a flower), so the card shows the whole animal
            card = P.compose([strip.crop((0, 0, S, S))], 256, False)
        save(card, f"{C.ASSETS}/{prel}", QUALITY["icon"], CAPS["icon"])
        C.manifest_upsert("icons", f"{sid}-portrait", {"file": prel, "w": 256, "h": 256})
        P.log_license(prel, [e], GEN_TOOL + f" (head-and-shoulders crop of {sid})")
        n = os.path.getsize(f"{C.ASSETS}/{rel}")
        total += n + os.path.getsize(f"{C.ASSETS}/{prel}")
        C.log(f"{sid}: {len(es)} frame(s) of {S}px q{q_} {n / 1000:.1f} KB anchor y {ay}")
    P.webp = lambda img, rel, q, cap_key: save(img, f"{C.ASSETS}/{rel}", QUALITY["bg"], C.CAPS[cap_key])  # backgrounds: post.process, our ladder
    for sid, e in picked.items():
        if e["kind"].startswith("bg-") and want(sid):
            raw = C.raw_path(e)
            if os.path.exists(raw) if e["kind"] == "bg-far" else ready([e]):
                P.process(sid, e["kind"], [raw], [e])  # far = opaque sky, mid/near = cut-outs, groundY measured on near; manifest + license written
                total += os.path.getsize(f"{C.ASSETS}/backgrounds/{sid[3:]}.webp")
    for name in sorted({i.rsplit("-", 1)[0] for i in picked if i.startswith("raid-")}):
        es = [picked.get(f"{name}-{s}") for s in V.STATES]
        if None in es or not want(name) and not any(want(e["id"]) for e in es) or not ready(es):
            continue
        base = P.load(P.cut(C.raw_path(es[0])))
        strip = P.compose([base] + [P.load(P.cut(C.raw_path(e)), base.size) for e in es[1:]], V.PX["raid"], True)
        S = V.PX["raid"]
        for k, e in enumerate(es):
            total += write_sprite(e["id"], "raid", strip.crop((k * S, 0, (k + 1) * S, S)), [e], FLASH[name])
    m = C.load_json(C.MANIFEST, {})
    for new, old in V.reuse().items():  # roster `reuse` rows: the new id copies the existing asset's manifest entry (same file, no new bytes)
        if old in m.get("sprites", {}) and want(new):
            C.manifest_upsert("sprites", new, dict(m["sprites"][old]))
    C.log(f"post_v2 done: {total / 1e6:.3f} MB written this run")
    for b, n in bands.items():
        C.log(f"  band {b}: minion+elite files {n / 1000:.0f} KB")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
