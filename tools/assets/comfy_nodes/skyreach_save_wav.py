"""Skyreach nodes that avoid PyAV (blocked by Windows Smart App Control on this PC, 2026-10-25; ComfyUI runs through
ai/scripts/comfy_noav.py with an inert `av`).

SkyreachSaveWav: every stock Save/Preview Audio node encodes through PyAV, so a finished ACE-Step generation would die at the
save step. This node uses only the stdlib `wave` module + numpy.
SkyreachLoadImage: stock LoadImage ALWAYS calls InputImpl.VideoFromFile(path).get_components() -> av.open(), which the inert stub
turns into "'_Inert' object does not support the context manager protocol" (every Qwen-Image-Edit job failed on it, 2026-11-13).
This is its PIL-only fallback path (comfy nodes.py LoadImage), taking the filename as a plain string.
Own code, no network.

Install: copy this file to ComfyUI/custom_nodes/skyreach_save_wav/__init__.py, then restart ComfyUI.
"""
import hashlib
import os
import wave

import comfy.model_management
import folder_paths
import node_helpers
import numpy as np
import torch
from PIL import Image, ImageOps, ImageSequence


class SkyreachSaveWav:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"audio": ("AUDIO",),
                             "filename_prefix": ("STRING", {"default": "skyreach/music/track"})}}

    RETURN_TYPES = ()
    FUNCTION = "save"
    OUTPUT_NODE = True
    CATEGORY = "audio"

    def save(self, audio, filename_prefix):
        wav, rate = audio["waveform"], int(audio["sample_rate"])   # wav: (batch, channels, samples) float
        full, name, counter, sub, _ = folder_paths.get_save_image_path(filename_prefix, folder_paths.get_output_directory())
        os.makedirs(full, exist_ok=True)
        results = []
        for clip in wav:
            pcm = (clip.float().cpu().clamp(-1, 1).numpy().T * 32767.0).round().astype("<i2")   # (samples, channels)
            fn = f"{name}_{counter:05}_.wav"
            with wave.open(os.path.join(full, fn), "wb") as w:
                w.setnchannels(pcm.shape[1])
                w.setsampwidth(2)
                w.setframerate(rate)
                w.writeframes(pcm.tobytes())
            results.append({"filename": fn, "subfolder": sub, "type": "output"})
            counter += 1
        return {"ui": {"audio": results}}


class SkyreachLoadImage:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"image": ("STRING", {"default": ""})}}  # a name in ComfyUI/input (comfy_client.upload_image)

    RETURN_TYPES = ("IMAGE", "MASK")
    FUNCTION = "load_image"
    CATEGORY = "image"

    def load_image(self, image):
        path = folder_paths.get_annotated_filepath(image)
        dtype, device = comfy.model_management.intermediate_dtype(), comfy.model_management.intermediate_device()
        img = node_helpers.pillow(Image.open, path)
        images, masks, size = [], [], None
        for frame in ImageSequence.Iterator(img):
            frame = node_helpers.pillow(ImageOps.exif_transpose, frame)
            rgb = frame.convert("RGB")
            size = size or rgb.size
            if rgb.size != size:
                continue
            images.append(torch.from_numpy(np.array(rgb).astype(np.float32) / 255.0)[None,])
            if "A" in frame.getbands():  # MASK = 1 - alpha, like the stock node
                masks.append((1.0 - torch.from_numpy(np.array(frame.getchannel("A")).astype(np.float32) / 255.0)).unsqueeze(0))
            else:
                masks.append(torch.zeros((1, 64, 64), dtype=torch.float32))
        return torch.cat(images, 0).to(device=device, dtype=dtype), torch.cat(masks, 0).to(device=device, dtype=dtype)

    @classmethod
    def IS_CHANGED(cls, image):
        with open(folder_paths.get_annotated_filepath(image), "rb") as f:
            return hashlib.sha256(f.read()).hexdigest()

    @classmethod
    def VALIDATE_INPUTS(cls, image):
        return True if folder_paths.exists_annotated_filepath(image) else f"Invalid image file: {image}"


NODE_CLASS_MAPPINGS = {
    "SkyreachSaveWav": SkyreachSaveWav,
    "SkyreachLoadImage": SkyreachLoadImage,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "SkyreachSaveWav": "Skyreach Save WAV (no PyAV)",
    "SkyreachLoadImage": "Skyreach Load Image (no PyAV)",
}
