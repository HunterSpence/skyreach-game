"""Post-process the PICKED candidate of every id into game/public/assets (+ manifest entry + license-log entry).

    python tools/assets/post.py [--smoke] [--only id,id]

Sprites/icons: BiRefNet-general alpha (rmbg.py, in the rmbg venv) -> trim alpha bbox -> fit in the target square with 4% padding
-> Real-ESRGAN x4 only if the content is smaller than its target, else Pillow Lanczos (premultiplied) -> WebP q90 with alpha.
Backgrounds: far = opaque sky, mid/near = cut-outs; far + mid tile with a 64 px mirrored crossfade; WebP q85.
Picks come from tools/assets/picks.json (default candidate 1). Resumable: an id is redone only if its pick or raw files changed.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys

import numpy as np
from PIL import Image

import common as C

POST_VERSION = 5  # 5: every unit stands on the ground (queue stance ignored), anchor = alpha > 24 bottom (2026-11-14); 4: stance + anchors + groundY + fit_mid
STATE = f"{C.RAW}/post-state.json"
GEN = {"model": "Qwen-Image-2512 fp8 + Lightning 8-step LoRA (text-to-image); BiRefNet general (background removal)",
       "license": "Apache-2.0 (Qwen-Image-2512, Lightning LoRA); MIT (BiRefNet); BSD-3-Clause (Real-ESRGAN, only when upscaling)"}
UNIT_FLASH = {"climber": "#c4f4ee", "crew1": "#ffd5b8", "crew2": "#d6f5b8", "crew3": "#fff0b8", "crew4": "#e6ceff", "crew5": "#c8d8ff"}
UNIT_FLASH.update({"climber-breaker": "#ffd9c8", "climber-captain": "#fff0c4", "climber-seeker": "#ccf7e4", "climber-stormcaller": "#e2dbff"})
BAND_FLASH = {"meadow": "#e4ffd0", "cloud": "#fff1cc", "storm": "#d6dcff", "aurora": "#d4ffec", "orbit": "#ffe8c2", "star": "#ecdcff"}
ANIMS = {"idle": {"from": 0, "to": 0, "fps": 6, "loop": True}, "attack": {"from": 1, "to": 1, "fps": 6, "loop": False},
         "hit": {"from": 2, "to": 2, "fps": 6, "loop": False}}
_comfy_started = False


def tileable(img, band=64):
    """Make an image tile horizontally: the last `band` columns crossfade into the mirrored first `band` columns,
    so column W-1 equals column 0 and the seam is C0-continuous. Works on premultiplied RGBA."""
    a = np.asarray(img.convert("RGBA"), dtype=np.float32)
    a[..., :3] *= a[..., 3:] / 255.0
    t = np.linspace(0.0, 1.0, band, dtype=np.float32)[None, :, None]
    a[:, -band:] = a[:, -band:] * (1 - t) + a[:, :band][:, ::-1] * t
    al = a[..., 3:]
    a[..., :3] = np.where(al > 0, a[..., :3] * 255.0 / np.maximum(al, 1e-3), 0)
    return Image.fromarray(np.clip(a + 0.5, 0, 255).astype(np.uint8), "RGBA")


def feet_y(strip, S):
    """Anchor y of a ground sprite: the lowest opaque row (alpha > 24) of frame 0, as a 0..1 fraction. Same cut as ground_all.py."""
    a = np.asarray(strip.crop((0, 0, S, S)).getchannel("A")) > 24
    return round((np.nonzero(a.any(axis=1))[0].max() + 1) / S, 3)


def ground_y(im, thick=12):
    """groundY of a NEAR layer: the walkable top surface = median over the middle 60% of columns of the first row that starts an
    opaque (alpha > 128) run at least `thick` px deep (rails, rods and grass tufts thinner than that are not the floor), 0..1."""
    a = (np.asarray(im.getchannel("A"))[:, int(im.width * 0.2): int(im.width * 0.8)] > 128).astype(np.int32)
    c = np.vstack([np.zeros((1, a.shape[1]), np.int32), np.cumsum(a, axis=0)])
    solid = (c[thick:] - c[:-thick]) == thick                       # row r starts `thick` opaque rows
    cols = solid.any(axis=0)
    # +6 px: the painted top edge is soft, the surface is fully opaque ~6 source px below the first opaque run; feet land on the surface
    return round((float(np.median(solid.argmax(axis=0)[cols])) + 6) / im.height, 3)


def fit_mid(im):
    """Mid layer = distant scenery resting on the horizon: squash it vertically to <= 55% of the layer height (distance flattens
    mountains and hills) and sit it on the layer's bottom edge. x is untouched, so full-width ranges keep their tile seam."""
    b = alpha_bbox(im)
    if b is None:
        return im
    bw, bh = b[2] - b[0], b[3] - b[1]
    nh = min(bh, round(0.55 * im.height))
    out = Image.new("RGBA", im.size, (0, 0, 0, 0))
    out.paste(im.crop(b).resize((bw, nh), Image.LANCZOS), (b[0], im.height - nh))
    return out


def alpha_bbox(im):
    return im.getchannel("A").point(lambda v: 255 if v > 32 else 0).getbbox()  # >32 ignores faint haze


def esrgan(img):
    """Real-ESRGAN x4plus through ComfyUI: RGB upscaled by the model, alpha by Lanczos."""
    global _comfy_started
    import comfy_client as cc
    import gpu_guard
    src, out = f"{C.RAW}/_esrgan_in.png", f"{C.RAW}/_esrgan_out.png"
    img.convert("RGB").save(src)
    gpu_guard.wait_clear()
    _comfy_started |= cc.start()
    wf = json.load(open(f"{C.WF}/esrgan_api.json", encoding="utf-8"))
    wf["1"]["inputs"]["image"] = cc.upload_image(src)
    cc.run(wf, out)
    rgb = Image.open(out).convert("RGB")
    rgb.putalpha(img.getchannel("A").resize(rgb.size, Image.LANCZOS))
    return rgb


def compose(frames, S, feet):
    """Fit RGBA frames (same source size) into S x S cells joined as a horizontal strip, ONE shared scale and offset
    (union alpha bbox) so poses do not jitter. feet: bbox bottom on y = 0.95 S, else bbox centred. Padding 4%."""
    boxes = [alpha_bbox(f) for f in frames]
    u = (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))
    bw, bh = u[2] - u[0], u[3] - u[1]
    s = min(0.92 * S / bw, (0.91 if feet else 0.92) * S / bh)
    crops = [f.crop(u) for f in frames]
    if s > 1:  # source smaller than the target: ESRGAN x4, then Lanczos to the exact size
        crops, s = [esrgan(c) for c in crops], s / 4
    tw, th = round(bw * s), round(bh * s)
    x0, y0 = (S - tw) // 2, (round(0.95 * S) - th if feet else (S - th) // 2)
    strip = Image.new("RGBA", (S * len(frames), S), (0, 0, 0, 0))
    for i, c in enumerate(crops):
        strip.paste(c.resize((tw, th), Image.LANCZOS), (i * S + x0, y0))  # RGBA resize is premultiplied in Pillow
    return strip


def load(path, size=None):
    im = Image.open(path).convert("RGBA")
    return im.resize(size, Image.LANCZOS) if size and im.size != size else im


def cut(raw):
    return f"{C.RAW}/cut/{os.path.basename(raw)}"


def run_rmbg(raws, device="auto"):
    """BiRefNet cut-outs for every raw without one, in chunks of 12 (model loads once per chunk). On a GPU device the guard is
    re-checked before each chunk, because the watchdog cannot interrupt this subprocess; ComfyUI is stopped first to free VRAM."""
    import gpu_guard
    todo = [r for r in raws if not os.path.exists(cut(r))]
    ind = f"{C.RAW}/_rmbg_in"
    for i in range(0, len(todo), 12):
        chunk = todo[i:i + 12]
        shutil.rmtree(ind, ignore_errors=True)
        os.makedirs(ind)
        for r in chunk:
            shutil.copy(r, ind)
        if device != "cpu":
            gpu_guard.wait_clear()
            C.stop_comfy("free VRAM for rmbg")
        C.log(f"rmbg: {len(chunk)} image(s) ({i + len(chunk)}/{len(todo)}), BiRefNet general, {device}")
        subprocess.run([C.RMBG_PY, "-X", "utf8", f"{C.HERE}/rmbg.py", ind, f"{C.RAW}/cut", "--model", "general", "--device", device],
                       env={**os.environ, "TQDM_DISABLE": "1"})
    miss = [r for r in todo if not os.path.exists(cut(r))]
    if miss:
        raise RuntimeError(f"rmbg produced no cut-out for {[os.path.basename(m) for m in miss]}")


def items(entries):
    """(key, kind, raw inputs, queue entries) for the picked candidate of every id."""
    q = {(e["id"], e["kind"], e["candidate"], e.get("pose")): e for e in entries}
    out = []
    for e in entries:
        if e["kind"] in ("pose", "music") or e["candidate"] != C.pick_of(e["id"]):  # music: music.py
            continue
        k = (e["id"], e["kind"], e["candidate"], None)
        poses = [q[(e["id"], "pose", e["candidate"], p)] for p in C.POSES if (e["id"], "pose", e["candidate"], p) in q] \
            if e["kind"] == "unit" else []
        out.append((e["id"], e["kind"], [C.raw_path(x) for x in [e] + poses], [e] + poses))
    return out


def sig(inputs, pick):
    return [POST_VERSION, pick] + [[p, os.stat(p).st_mtime_ns] for p in inputs if os.path.exists(p)]


def webp(img, rel, q, cap_key):
    q = C.save_webp(img, f"{C.ASSETS}/{rel}", q, C.CAPS[cap_key])
    return q


def log_license(rel, es, toolchain):
    prompt = es[0]["prompt"] + "".join(f" || pose {x['pose']} (Qwen-Image-Edit-2511): {x['prompt']}" for x in es[1:])
    model = GEN["model"] + ("; Qwen-Image-Edit-2511 fp8 + Lightning LoRA (poses)" if len(es) > 1 else "")
    if es[0].get("ref_id"):  # pass 2 class look: an edit of the picked Climber, which Qwen-Image-2512 generated
        prompt = f"edit of {es[0]['ref_id']} candidate {es[0]['ref_candidate']} (Qwen-Image-Edit-2511): " + prompt
        model = GEN["model"] + "; Qwen-Image-Edit-2511 fp8 + Lightning LoRA (class look + poses)"
    C.license_upsert(rel, model, GEN["license"], toolchain, prompt, es[0]["seed"])


def process(key, kind, raws, es):
    base = "ComfyUI headless (local) -> Qwen-Image-2512 -> "
    if kind == "unit":
        idle = load(cut(raws[0]))
        poses = [r for r in raws[1:] if os.path.exists(r)]
        frames = [idle] + [load(cut(r), idle.size) for r in poses] if len(poses) == len(C.POSES) else [idle]
        S = C.UNITS[key]
        strip = compose(frames, S, True)
        webp(strip, f"sprites/{key}.webp", 90, "unit")
        entry = {"file": f"sprites/{key}.webp", "w": S, "h": S, "anchor": [0.5, feet_y(strip, S)], "scale": 0.5,
                 "stance": "ground", "flash": UNIT_FLASH[key]}
        if len(frames) == 3:
            entry["frames"] = {"count": 3, "anims": ANIMS}
        else:
            C.log(f"  WARN {key}: poses missing, single frame")
        C.manifest_upsert("sprites", key, entry)
        log_license(entry["file"], es[: len(frames)], base + ("Qwen-Image-Edit-2511 poses -> " if len(frames) == 3 else "")
                    + "BiRefNet alpha -> trim + 4% pad -> Lanczos -> WebP q90")
    elif kind in ("sentinel", "guardian"):
        S = C.SENTINEL_PX if kind == "sentinel" else C.GUARDIAN_PX
        band = key.split("-")[1] if kind == "sentinel" else es[0]["band"]
        strip = compose([load(cut(raws[0]))], S, True)  # every enemy stands: feet at the bottom, anchor from the alpha (queue "hover" is ignored)
        webp(strip, f"sprites/{key}.webp", 90, kind)
        entry = {"file": f"sprites/{key}.webp", "w": S, "h": S, "anchor": [0.5, feet_y(strip, S)], "scale": 0.5,
                 "stance": "ground", "flash": BAND_FLASH[band]}
        C.manifest_upsert("sprites", key, entry)
        log_license(entry["file"], es, base + "BiRefNet alpha -> trim + 4% pad -> Lanczos -> WebP q90")
    elif kind == "pet":  # pass 2: the dragon Vesper per stage; every stage stands on the ground
        strip = compose([load(cut(raws[0]))], C.PET_PX, True)
        webp(strip, f"sprites/{key}.webp", 90, kind)
        entry = {"file": f"sprites/{key}.webp", "w": C.PET_PX, "h": C.PET_PX, "anchor": [0.5, feet_y(strip, C.PET_PX)],
                 "scale": 0.5, "stance": "ground", "flash": "#ffe6c2"}
        C.manifest_upsert("sprites", key, entry)
        log_license(entry["file"], es, base + "BiRefNet alpha -> trim + 4% pad -> Lanczos -> WebP q90")
    elif kind.startswith("bg-"):
        band, layer = key.split("-")[1:]
        size = C.BG_SIZES[layer]
        im = load(raws[0], size) if layer == "far" else load(cut(raws[0]), size)
        if layer == "mid":
            im = fit_mid(im)
        if layer != "near":
            im = tileable(im)
        if layer == "far":
            im = im.convert("RGB")
        rel = f"backgrounds/{band}-{layer}.webp"
        webp(im, rel, 85, kind)
        present = [x for x in C.BG_SIZES if os.path.exists(f"{C.ASSETS}/backgrounds/{band}-{x}.webp")]
        layers = [{"file": f"backgrounds/{band}-{x}.webp", "w": C.BG_SIZES[x][0], "h": C.BG_SIZES[x][1], "parallax": C.BG_PARALLAX[x]}
                  for x in present]
        for l in layers:
            if l["file"].endswith("-near.webp"):  # the walkable surface, read back from the shipped file
                l["groundY"] = ground_y(Image.open(f"{C.ASSETS}/{l['file']}").convert("RGBA"))
        C.manifest_upsert("backgrounds", band, {"layers": layers})
        tl = {"far": "opaque sky, 64 px mirrored crossfade seam", "mid": "BiRefNet alpha, 64 px mirrored crossfade seam",
              "near": "BiRefNet alpha"}[layer]
        log_license(rel, es, f"ComfyUI headless (local) -> Qwen-Image-2512 -> {tl} -> Lanczos -> WebP q85")
    elif key == "icon-app":
        im = Image.open(raws[0]).convert("RGB")
        for px, cap in ((512, 150_000), (192, 45_000), (180, 40_000)):
            rel, path = f"icons/app-{px}.png", f"{C.ASSETS}/icons/app-{px}.png"
            os.makedirs(os.path.dirname(path), exist_ok=True)
            small = im.resize((px, px), Image.LANCZOS)
            small.save(path, optimize=True)
            if os.path.getsize(path) > cap:  # painted sky gradients PNG poorly: 256-colour palette keeps the icon budget
                small.quantize(256).save(path, optimize=True)
            log_license(rel, es, base + "Lanczos -> PNG (app icon, 1024 source kept outside the repo)")
        C.manifest_upsert("icons", "app", {"file": "icons/app-512.png", "w": 512, "h": 512})
    else:  # icon
        iid = key[5:]
        rel = f"icons/{iid}.webp"
        webp(compose([load(cut(raws[0]))], C.ICON_PX, False), rel, 90, "icon")
        C.manifest_upsert("icons", iid, {"file": rel, "w": C.ICON_PX, "h": C.ICON_PX})
        log_license(rel, es, base + "BiRefNet alpha -> trim + 4% pad -> Lanczos -> WebP q90")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--smoke", action="store_true")
    ap.add_argument("--only")
    ap.add_argument("--device", default="auto", help="rmbg device: auto|cpu|cuda (cpu = no GPU use at all)")
    a = ap.parse_args()
    entries = C.select(json.load(open(C.QUEUE, encoding="utf-8")), a.smoke)
    state, work, failed = C.load_json(STATE, {}), [], []
    for key, kind, raws, es in items(entries):
        if a.only and key not in a.only.split(","):
            continue
        if not os.path.exists(raws[0]):
            C.log(f"skip {key}: pick c{es[0]['candidate']} not generated yet")
            continue
        s = sig(raws, es[0]["candidate"])
        if state.get(key) != s:
            work.append((key, kind, raws, es, s))
    C.log(f"post: {len(work)} to do")
    run_rmbg([r for key, kind, raws, _, _ in work if key != "icon-app" and kind != "bg-far" for r in raws if os.path.exists(r)], a.device)
    for key, kind, raws, es, s in work:
        try:
            process(key, kind, raws, es)
            state[key] = s
            C.save_json(STATE, state)
            C.log(f"post {key} ok")
        except Exception as ex:
            C.log(f"post {key} FAILED: {ex}")
            failed.append(key)
    if _comfy_started:
        C.stop_comfy("post finished")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
