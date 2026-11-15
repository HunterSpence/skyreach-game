#!/usr/bin/env python
"""Reproducible, hash-verified model fetcher for the Skyreach asset toolchain.

Every entry is pinned to an exact upstream revision (HF commit SHA) and, where the
source publishes one, an expected sha256 (the Hugging Face LFS oid). Files are
downloaded to <dest>.part with curl (resumable, NO rate limit), verified, then
renamed into place. Re-running is safe: files that already verify are skipped.

Usage:  python tools/assets/fetch_models.py ace wan esrgan   (groups; default: all)
        python tools/assets/fetch_models.py --list
Works with any Python 3 (stdlib only) and needs `curl` on PATH.
"""
import hashlib
import os
import subprocess
import sys
import time

COMFY = os.environ.get("COMFY_ROOT", r"C:\Users\Hunter\ai\ComfyUI_windows_portable\ComfyUI")
M = os.path.join(COMFY, "models")

ACE_REV = "371bb1680f8c88d8c1083f6ffb6330d3d55bff76"   # Comfy-Org/ACE-Step-1.5 (renamed from ace_step_1.5_ComfyUI_files)
WAN_REV = "ee6f4a40737a995bf5818954cfce6d59443b0f04"   # Comfy-Org/Wan-2.2 (renamed from Wan_2.2_ComfyUI_Repackaged)


def hf(repo, rev, path):
    return f"https://huggingface.co/{repo}/resolve/{rev}/{path}"


# group -> list of (url, dest_dir, filename, expected_sha256 or None, expected_size or None)
MANIFEST = {
    "ace": [
        (hf("Comfy-Org/ACE-Step-1.5", ACE_REV, "split_files/diffusion_models/acestep_v1.5_turbo.safetensors"),
         "diffusion_models", "acestep_v1.5_turbo.safetensors",
         "3f6e0797fad420a39bd33979eb6e840e30989e34a3794e843d23b60ec6e422d7", 4787825604),
        (hf("Comfy-Org/ACE-Step-1.5", ACE_REV, "split_files/text_encoders/qwen_0.6b_ace15.safetensors"),
         "text_encoders", "qwen_0.6b_ace15.safetensors",
         "fd4590c82153b8ddb67e15a2e7aaa8afa8b83a858c8a9b82a4831063156aa7a7", 1191588248),
        (hf("Comfy-Org/ACE-Step-1.5", ACE_REV, "split_files/text_encoders/qwen_1.7b_ace15.safetensors"),
         "text_encoders", "qwen_1.7b_ace15.safetensors",
         "ed63e9247d1f55f3ace04fa11e95b085fc82d459c82c5626f0b2e37b91ebd710", 3708523360),
        (hf("Comfy-Org/ACE-Step-1.5", ACE_REV, "split_files/vae/ace_1.5_vae.safetensors"),
         "vae", "ace_1.5_vae.safetensors",
         "6de92e3a862acd287e08b024ac90f0783a8635451b728721a33ff03565bcb2bb", 337431732),
    ],
    # Optional upgrade: 4B-param XL turbo DiT (bf16, ~10 GB). Reuses the 0.6b + 1.7b encoders above.
    "ace-xl": [
        (hf("Comfy-Org/ACE-Step-1.5", ACE_REV, "split_files/diffusion_models/acestep_v1.5_xl_turbo_bf16.safetensors"),
         "diffusion_models", "acestep_v1.5_xl_turbo_bf16.safetensors",
         "86a1afb0a1f711f0e3304ff65d874df3ae6783db683dcf982513fb9b6d14ae71", 9974719892),
    ],
    "wan": [
        (hf("Comfy-Org/Wan-2.2", WAN_REV, "split_files/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors"),
         "diffusion_models", "wan2.2_ti2v_5B_fp16.safetensors",
         "456f901338bd9eadbded3828b819109a9b68e8a525ca5cf8d0049a69fcfeca1e", 9999658848),
        (hf("Comfy-Org/Wan-2.2", WAN_REV, "split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors"),
         "text_encoders", "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
         "c3355d30191f1f066b26d93fba017ae9809dce6c627dda5f6a66eaa651204f68", 6735906897),
        (hf("Comfy-Org/Wan-2.2", WAN_REV, "split_files/vae/wan2.2_vae.safetensors"),
         "vae", "wan2.2_vae.safetensors",
         "e40321bd36b9709991dae2530eb4ac303dd168276980d3e9bc4b6e2b75fed156", 1409400960),
    ],
    # Official xinntao/Real-ESRGAN GitHub release assets (BSD-3-Clause). GitHub publishes no digest.
    "esrgan": [
        ("https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth",
         "upscale_models", "RealESRGAN_x4plus.pth", None, 67040989),
        ("https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.2.4/RealESRGAN_x4plus_anime_6B.pth",
         "upscale_models", "RealESRGAN_x4plus_anime_6B.pth", None, 17938799),
    ],
}


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(8 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch(url, sub, name, want_sha, want_size):
    dest_dir = os.path.join(M, sub)
    os.makedirs(dest_dir, exist_ok=True)
    dest = os.path.join(dest_dir, name)
    part = dest + ".part"   # not a model extension -> ComfyUI never lists half files
    if os.path.exists(dest) and (want_size is None or os.path.getsize(dest) == want_size):
        if want_sha is None or sha256_of(dest) == want_sha:
            print(f"SKIP  {name} (present, verified)", flush=True)
            return True
    for attempt in range(1, 6):
        print(f"GET   {name} (attempt {attempt})", flush=True)
        rc = subprocess.call(["curl", "-L", "--fail", "-sS", "-C", "-", "--retry", "5", "--retry-delay", "3",
                              "-o", part, url])
        if rc == 0 and os.path.exists(part) and (want_size is None or os.path.getsize(part) == want_size):
            break
        print(f"      curl rc={rc}, size={os.path.getsize(part) if os.path.exists(part) else 0}", flush=True)
        time.sleep(5)
    else:
        print(f"FAIL  {name}", flush=True)
        return False
    digest = sha256_of(part)
    if want_sha and digest != want_sha:
        print(f"BAD   {name}: sha256 {digest} != expected {want_sha}", flush=True)
        os.replace(part, part + ".bad")
        return False
    os.replace(part, dest)
    print(f"OK    {name} {os.path.getsize(dest)} sha256={digest} ({'verified vs source' if want_sha else 'computed locally; source publishes none'})", flush=True)
    return True


def main(argv):
    if "--list" in argv:
        for g, items in MANIFEST.items():
            for url, sub, name, sha, size in items:
                print(g, sub, name, size, sha or "-", url)
        return 0
    groups = argv or list(MANIFEST)
    ok = True
    for g in groups:
        for item in MANIFEST[g]:
            ok &= fetch(*item)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
