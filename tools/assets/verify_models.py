#!/usr/bin/env python
"""CPU-only check that ComfyUI recognises every installed Skyreach model. Never touches the GPU.

    C:/Users/Hunter/ai/ComfyUI_windows_portable/python_embeded/python.exe -X utf8 tools/assets/verify_models.py

DiTs / text encoders: read the safetensors header, build meta-device tensors, run ComfyUI's own
detect functions (no weights are loaded). VAEs and Real-ESRGAN: actually load on CPU and run a tiny
forward pass. This proves "ComfyUI will pick the right model class", not "a GPU run fits"; it is
launched with --cpu so comfy.model_management never initialises CUDA. Not a ComfyUI start.
"""
import json
import os
import struct
import sys

COMFY = os.environ.get("COMFY_ROOT", r"C:\Users\Hunter\ai\ComfyUI_windows_portable\ComfyUI")
sys.path.insert(0, COMFY)
sys.argv = [sys.argv[0], "--cpu"]  # comfy's arg parser reads sys.argv; --cpu = never init CUDA
os.environ["CUDA_VISIBLE_DEVICES"] = ""

import torch  # noqa: E402

DT = {"BF16": torch.bfloat16, "F16": torch.float16, "F32": torch.float32, "F8_E4M3": torch.float8_e4m3fn,
      "I8": torch.int8, "I64": torch.int64, "U8": torch.uint8}
MODELS = os.path.join(COMFY, "models")
UNETS = ["diffusion_models/acestep_v1.5_turbo.safetensors", "diffusion_models/acestep_v1.5_xl_turbo_bf16.safetensors",
         "diffusion_models/wan2.2_ti2v_5B_fp16.safetensors"]
TEXT_ENCODERS = ["text_encoders/qwen_0.6b_ace15.safetensors", "text_encoders/qwen_1.7b_ace15.safetensors",
                 "text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors"]
VAES = ["vae/ace_1.5_vae.safetensors", "vae/wan2.2_vae.safetensors"]


def meta_state_dict(path):
    with open(path, "rb") as f:
        header = json.loads(f.read(struct.unpack("<Q", f.read(8))[0]))
    return {k: torch.empty(v["shape"], dtype=DT.get(v["dtype"], torch.float32), device="meta")
            for k, v in header.items() if k != "__metadata__"}


def main():
    import comfy.model_detection as md
    import comfy.sd
    import comfy.utils
    ok = True
    for rel in UNETS + TEXT_ENCODERS:
        p = os.path.join(MODELS, rel)
        if not os.path.exists(p):
            print(f"MISSING {rel}")
            ok = False
            continue
        sd = meta_state_dict(p)
        n = sum(t.numel() for t in sd.values()) / 1e9
        if rel in UNETS:
            cfg = md.model_config_from_unet(sd, "")
            what = type(cfg).__name__ if cfg is not None else None
        else:
            what = str(comfy.sd.detect_te_model(sd))
        ok &= bool(what) and what != "None"
        print(f"{'OK  ' if what and what != 'None' else 'FAIL'} {rel}: {len(sd)} tensors, {n:.3f}B params -> {what}")
    for rel in VAES:
        p = os.path.join(MODELS, rel)
        try:
            vae = comfy.sd.VAE(sd=comfy.utils.load_torch_file(p))
            print(f"OK   {rel}: loaded on CPU, {type(vae.first_stage_model).__name__}")
        except Exception as e:  # report and carry on
            ok = False
            print(f"FAIL {rel}: {e!r}")
    # Real-ESRGAN through spandrel (the loader ComfyUI's UpscaleModelLoader uses), 64px tile, CPU
    from spandrel import ModelLoader
    for name in ["RealESRGAN_x4plus.pth", "RealESRGAN_x4plus_anime_6B.pth"]:
        m = ModelLoader().load_from_state_dict(torch.load(os.path.join(MODELS, "upscale_models", name), map_location="cpu", weights_only=True)).eval()
        with torch.inference_mode():
            y = m(torch.rand(1, 3, 64, 64))
        good = tuple(y.shape) == (1, 3, 256, 256) and bool(torch.isfinite(y).all())
        ok &= good
        print(f"{'OK  ' if good else 'FAIL'} upscale_models/{name}: {m.architecture.name} x{m.scale}, 64px -> {tuple(y.shape)}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
