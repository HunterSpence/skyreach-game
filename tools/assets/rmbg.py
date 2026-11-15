#!/usr/bin/env python
"""Background removal -> clean RGBA PNGs with BiRefNet (MIT, ZhengPeng7).

    C:/Users/Hunter/ai/venvs/rmbg/Scripts/python.exe tools/assets/rmbg.py <in_dir> <out_dir> [options]

Pipeline per image: BiRefNet soft mask -> optional levels clean-up (kills faint haze,
makes the interior exactly 255 and the outside exactly 0) -> Blur-Fusion foreground
colour estimation (removes background-coloured fringes) -> RGBA PNG.

Models live in C:/Users/Hunter/ai/models/birefnet/<BiRefNet|BiRefNet_HR> (pinned HF revisions,
code reviewed 2026-11-13; override the root with $BIREFNET_DIR). Loading is offline.
Not BRIA RMBG-2.0 (non-commercial); BiRefNet weights are MIT.

Options of note:  --model general|hr   --device auto|cpu|cuda   --size 1024   --half
                  --low/--high (alpha levels)  --min-island N  --erode PX  --no-decontaminate
"""
import argparse
import os
import sys
import time

os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

import numpy as np
import torch
from PIL import Image
from scipy import ndimage

ROOT = os.environ.get("BIREFNET_DIR", r"C:\Users\Hunter\ai\models\birefnet")
MODELS = {"general": ("BiRefNet", 1024), "hr": ("BiRefNet_HR", 2048)}
EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def load_model(kind, device, half):
    from transformers import AutoModelForImageSegmentation
    path = os.path.join(ROOT, MODELS[kind][0])
    # dtype=float32: transformers 5 otherwise keeps the checkpoint's stored dtype (fp16) and fp32 inputs then fail.
    model = AutoModelForImageSegmentation.from_pretrained(path, trust_remote_code=True, low_cpu_mem_usage=False, dtype=torch.float32)
    model.eval().to(device)
    return model.half() if half and device != "cpu" else model


@torch.inference_mode()
def predict_alpha(model, img, size, device, half):
    """Returns float32 alpha in [0,1] at the image's original resolution."""
    w, h = img.size
    x = np.asarray(img.convert("RGB").resize((size, size), Image.BILINEAR), dtype=np.float32) / 255.0
    x = torch.from_numpy(((x - MEAN) / STD).transpose(2, 0, 1)).unsqueeze(0).to(device)
    if half and device != "cpu":
        x = x.half()
    pred = model(x)[-1].sigmoid().float().cpu()          # (1,1,size,size)
    pred = torch.nn.functional.interpolate(pred, size=(h, w), mode="bilinear", align_corners=False)
    return pred[0, 0].numpy()


def _box(a, r):
    return ndimage.uniform_filter(a, size=(2 * r + 1, 2 * r + 1, 1) if a.ndim == 3 else 2 * r + 1, mode="nearest")


def _fb_fusion(image, F, B, alpha, r):
    a = alpha[..., None]
    ba = _box(alpha, r)[..., None]
    blur_F = _box(F * a, r) / (ba + 1e-5)
    blur_B = _box(B * (1 - a), r) / ((1 - ba) + 1e-5)
    F = np.clip(blur_F + a * (image - a * blur_F - (1 - a) * blur_B), 0, 1)
    return F, blur_B


def estimate_foreground(rgb, alpha, r=45):
    """Blur-Fusion foreground estimation (Forte & Pitie; as used in BiRefNet's refine_foreground)."""
    F, blur_B = _fb_fusion(rgb, rgb, rgb, alpha, r)
    return _fb_fusion(rgb, F, blur_B, alpha, 6)[0]


def clean_alpha(alpha, low, high, min_island, erode):
    a = np.clip((alpha - low) / max(high - low, 1e-6), 0, 1)
    if erode > 0:
        a = ndimage.grey_erosion(a, size=(2 * erode + 1, 2 * erode + 1))
    if min_island > 0:
        lab, n = ndimage.label(a > 0.5)
        if n > 1:
            sizes = ndimage.sum(np.ones_like(a), lab, index=np.arange(1, n + 1))
            drop = np.isin(lab, 1 + np.flatnonzero(sizes < min_island))
            a[drop] = 0
    return a


def process(model, src, dst, args, device):
    img = Image.open(src)
    img.load()
    alpha = predict_alpha(model, img, args.size, device, args.half)
    alpha = clean_alpha(alpha, args.low, args.high, args.min_island, args.erode)
    rgb = np.asarray(img.convert("RGB"), dtype=np.float32) / 255.0
    if not args.no_decontaminate:
        rgb = estimate_foreground(rgb, alpha)
    out = np.dstack([(rgb * 255 + 0.5).astype(np.uint8), (alpha * 255 + 0.5).astype(np.uint8)])
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    Image.fromarray(out, "RGBA").save(dst)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("in_dir")
    p.add_argument("out_dir")
    p.add_argument("--model", choices=list(MODELS), default="general")
    p.add_argument("--device", default="auto", help="auto|cpu|cuda")
    p.add_argument("--size", type=int, help="inference resolution (default 1024 general / 2048 hr)")
    p.add_argument("--half", action="store_true", help="fp16 inference (cuda only)")
    p.add_argument("--low", type=float, default=0.03, help="alpha below this -> 0")
    p.add_argument("--high", type=float, default=0.97, help="alpha above this -> 1")
    p.add_argument("--min-island", type=int, default=0, help="drop opaque blobs smaller than N px (0 = keep all)")
    p.add_argument("--erode", type=int, default=0, help="shrink the matte by N px")
    p.add_argument("--no-decontaminate", action="store_true", help="keep original RGB under the matte")
    p.add_argument("--overwrite", action="store_true")
    args = p.parse_args()
    args.size = args.size or MODELS[args.model][1]

    device = args.device
    if device == "auto":
        device = "cuda" if torch.cuda.is_available() else "cpu"
    torch.set_float32_matmul_precision("high")

    jobs = []
    for dp, _, files in os.walk(args.in_dir):
        for f in sorted(files):
            if os.path.splitext(f)[1].lower() in EXTS:
                rel = os.path.relpath(os.path.join(dp, f), args.in_dir)
                dst = os.path.join(args.out_dir, os.path.splitext(rel)[0] + ".png")
                if args.overwrite or not os.path.exists(dst):
                    jobs.append((os.path.join(dp, f), dst))
    if not jobs:
        print("nothing to do")
        return 0

    t0 = time.time()
    model = load_model(args.model, device, args.half)
    print(f"model={args.model} device={device} size={args.size} loaded in {time.time() - t0:.1f}s, {len(jobs)} image(s)", flush=True)
    failed = 0
    for i, (src, dst) in enumerate(jobs, 1):
        t = time.time()
        try:
            process(model, src, dst, args, device)
            print(f"[{i}/{len(jobs)}] {src} -> {dst} ({time.time() - t:.1f}s)", flush=True)
        except Exception as e:  # keep an unattended batch going
            failed += 1
            print(f"[{i}/{len(jobs)}] FAIL {src}: {e!r}", file=sys.stderr, flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
