#!/usr/bin/env python
"""Offline check of API-format ComfyUI workflows against the on-disk install. No server, no GPU.

    python tools/assets/validate_workflow.py tools/assets/workflows/*_api.json

Checks: class_type exists in this ComfyUI build, every link points at a real node, every model
filename exists in the right models/ folder, plus the few shape rules that break overnight runs
(Wan: 32-px sizes and 4n+1 frames; ACE: latent seconds == conditioning duration).
Limit: does not know a node's input NAMES; the live /object_info check (comfy_run.check_nodes) does.
"""
import glob
import json
import os
import re
import sys

COMFY = os.environ.get("COMFY_ROOT", r"C:\Users\Hunter\ai\ComfyUI_windows_portable\ComfyUI")
FILE_INPUTS = {  # input name -> models/ folders to look in
    "unet_name": ["diffusion_models", "unet"], "clip_name": ["text_encoders", "clip"],
    "clip_name1": ["text_encoders", "clip"], "clip_name2": ["text_encoders", "clip"],
    "vae_name": ["vae"], "lora_name": ["loras"], "ckpt_name": ["checkpoints"],
    "model_name": ["upscale_models"], "bg_removal_name": ["background_removal"],
}


def known_nodes():
    names = set()
    srcs = [os.path.join(COMFY, "nodes.py")] + glob.glob(os.path.join(COMFY, "comfy_extras", "*.py")) + glob.glob(os.path.join(COMFY, "custom_nodes", "*", "__init__.py"))
    for p in srcs:
        t = open(p, encoding="utf-8", errors="replace").read()
        names |= set(re.findall(r'node_id="([^"]+)"', t))
        names |= set(re.findall(r'^\s*"([A-Za-z0-9_.]+)":\s*[A-Za-z_]\w*,?\s*$', t, re.M))
    return names


def check(path, nodes):
    wf = json.load(open(path, encoding="utf-8"))
    errs, warns = [], []
    for nid, n in wf.items():
        ct = n.get("class_type")
        if ct not in nodes:
            errs.append(f"node {nid}: unknown class_type {ct!r}")
        for k, v in n.get("inputs", {}).items():
            if isinstance(v, list) and len(v) == 2 and isinstance(v[1], int):
                if str(v[0]) not in wf:
                    errs.append(f"node {nid}.{k}: link to missing node {v[0]}")
            elif k in FILE_INPUTS and isinstance(v, str):
                if not any(os.path.exists(os.path.join(COMFY, "models", d, v)) for d in FILE_INPUTS[k]):
                    errs.append(f"node {nid}.{k}: {v} not found in models/{'|'.join(FILE_INPUTS[k])}")
            elif k == "image" and ct in ("LoadImage", "SkyreachLoadImage") and v.startswith("INPUT_IMAGE"):
                warns.append(f"node {nid}: {ct} is still the placeholder {v!r}; set it per job")
        i = n.get("inputs", {})
        if ct == "Wan22ImageToVideoLatent":
            if i["width"] % 32 or i["height"] % 32 or (i["length"] - 1) % 4:
                errs.append(f"node {nid}: Wan needs width/height % 32 == 0 and length = 4n+1")
    ace = {n["class_type"]: n["inputs"] for n in wf.values() if n.get("class_type", "").startswith(("EmptyAceStep1.5", "TextEncodeAceStepAudio1.5"))}
    if len(ace) == 2 and ace["EmptyAceStep1.5LatentAudio"]["seconds"] != ace["TextEncodeAceStepAudio1.5"]["duration"]:
        errs.append("ACE: latent seconds != conditioning duration")
    print(("OK   " if not errs else "FAIL ") + os.path.basename(path), *[f"\n   ERR  {e}" for e in errs], *[f"\n   WARN {w}" for w in warns])
    return not errs


if __name__ == "__main__":
    nodes = known_nodes()
    sys.exit(0 if all([check(p, nodes) for p in sys.argv[1:]]) else 1)
