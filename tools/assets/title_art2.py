"""Title key art (docs/assets/art-direction-v2.md): two crops of one scene.

    python tools/assets/title_art2.py gen       # 2 candidates per crop through the ComfyUI that is already up (never stops it)
    python tools/assets/title_art2.py finish    # picked candidates (picks.json: title-keyart-wide / title-keyart-tall) -> Real-ESRGAN x4 ->
                                                # Lanczos -> backgrounds/title-keyart-{wide,tall}.webp (q88) + manifest + license log
Run inside the GPU lock (SKYREACH_GUARD_DIR = this repo's tools/). gen and finish use gpu_guard.wait_clear before each job; neither
stops ComfyUI, so they are safe beside another run that holds the lock; whoever owns the lock stops ComfyUI (gen_image.py --stop).
"""
import os
import sys

from PIL import Image

import common as C
import post as P
import queue_build_v2 as V
import run_queue as R

SIZES = {"title-keyart-wide": (2560, 1440), "title-keyart-tall": (1290, 2796)}


def main():
    q = [e for e in V.build() if e["kind"] == "title"]
    if sys.argv[1] == "gen":
        import comfy_client as cc
        import gpu_guard
        for e in q:
            if C.raw_fresh(e):
                continue
            gpu_guard.wait_clear()
            cc.start()
            secs = cc.run(R.build(e), C.raw_path(e) + ".part")
            os.replace(C.raw_path(e) + ".part", C.raw_path(e))
            C.save_json(C.raw_path(e) + ".json", C.raw_meta(e))
            C.log(f"{os.path.basename(C.raw_path(e))} done in {secs:.0f}s")
        return
    for e in q:
        if e["candidate"] != C.pick_of(e["id"]):
            continue
        w, h = SIZES[e["id"]]
        big = P.esrgan(Image.open(C.raw_path(e)).convert("RGBA")).convert("RGB").resize((w, h), Image.LANCZOS)
        rel = f"backgrounds/{e['id']}.webp"
        big.save(f"{C.ASSETS}/{rel}", "WEBP", quality=88, method=6)
        C.license_upsert(rel, P.GEN["model"].split(";")[0] + "; Real-ESRGAN x4plus (upscale)", P.GEN["license"], "ComfyUI headless (local) -> Qwen-Image-2512 -> "
                         "Real-ESRGAN x4 -> Lanczos -> WebP q88", e["prompt"], e["seed"])
        C.log(f"{rel}: {w}x{h} {os.path.getsize(f'{C.ASSETS}/{rel}') / 1000:.0f} KB")
    layers = [{"file": f"backgrounds/{i}.webp", "w": w, "h": h, "parallax": 0} for i, (w, h) in SIZES.items()
              if os.path.exists(f"{C.ASSETS}/backgrounds/{i}.webp")]
    C.manifest_upsert("backgrounds", "title-keyart", {"layers": layers})


if __name__ == "__main__":
    main()
