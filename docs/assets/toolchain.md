# Skyreach asset toolchain (installed 2026-11-13)

Models and tools for the unattended overnight art/music run. Nothing here generates game assets; everything was installed, hash-checked and smoke-tested on **CPU only** (the GPU was off-limits at install time, so no GPU run has been done; see "First-run checks").

Paths: `COMFY` = `C:/Users/Hunter/ai/ComfyUI_windows_portable/ComfyUI`, `M` = `COMFY/models`, `REPO` = `C:/Users/Hunter/games/idle-climber`.
Re-create or re-verify any file: `python REPO/tools/assets/fetch_models.py [ace ace-xl wan esrgan]` (pinned revisions, sha256-checked, resumable, no rate limit).

## Read this first (things that will bite an unattended run)

1. **PyAV is blocked on this PC** (Windows Smart App Control: `import av` raises "An Application Control policy has blocked this file", re-checked 2026-11-13). ComfyUI therefore runs through `C:/Users/Hunter/ai/scripts/comfy_noav.py` (inert `av`; flags `--reserve-vram 2 --cache-ram 8`; or `comfy_client.start()`). **Every stock Save/Preview Audio node and Save Video node encodes through PyAV and fails.** An ACE-Step run would generate the song and then die at the save step.
   - Music: use the new node **`SkyreachSaveWav`** (own code, stdlib `wave` + numpy, 16-bit PCM WAV, 48 kHz stereo). Source `REPO/tools/assets/comfy_nodes/skyreach_save_wav.py`, installed at `COMFY/custom_nodes/skyreach_save_wav/__init__.py`. **Needs a ComfyUI restart to load.**
   - Video: the Wan workflow saves **PNG frames** (`SaveImage`); assemble with ffmpeg (see "Post-processing"). `CreateVideo`/`SaveVideo` are not used.
2. **Restart ComfyUI once** (custom node). Model dropdowns refresh without a restart; the custom node does not. After restart, confirm `SkyreachSaveWav` appears in `/object_info`.
3. The two ACE workflows carry the same duration in two places (`98.seconds` and `94.duration`); change both together. `python tools/assets/validate_workflow.py tools/assets/workflows/*_api.json` checks this, every model filename and every class name offline.
4. ACE-Step has no loop-point control; make loops by trimming or crossfading in post (ffmpeg `acrossfade`).
5. The earlier session saw two NVIDIA driver recoveries (nvlddmkm 153) at about 11 GB used; the `--reserve-vram 2` flag in `comfy_noav.py` is the guard. Keep it for the XL and Wan jobs.

## Table

| # | Item | File (under `M` unless noted) | Size (bytes) | sha256 | Source | License (URL) | Commercial OK | VRAM fit (12 GB) | How to invoke |
|---|------|------|------|------|------|------|------|------|------|
| 1 | ACE-Step 1.5 turbo DiT (2.39B params, 8 steps, no CFG) | `diffusion_models/acestep_v1.5_turbo.safetensors` | 4,787,825,604 | `3f6e0797fad420a39bd33979eb6e840e30989e34a3794e843d23b60ec6e422d7` (matches HF LFS oid) | https://huggingface.co/Comfy-Org/ACE-Step-1.5 (rev `371bb16`, repack of ACE-Step/Ace-Step1.5) | MIT: https://github.com/ace-step/ACE-Step-1.5/blob/main/LICENSE ; HF card `license: mit` https://huggingface.co/ACE-Step/Ace-Step1.5 ; Comfy-Org repack card says Apache-2.0 (either is allowed) | Yes. Card: "Commercial-Ready", trained on licensed, royalty-free and synthetic data (vendor claim, not independently verified) | Fits easily: 4.8 GB bf16 weights; vendor says under 4 GB VRAM | `UNETLoader` > `ModelSamplingAuraFlow` (shift 3) > `KSampler` (8 steps, cfg 1, euler/simple). Workflow `workflows/ace15_turbo_2b_music_api.json` |
| 2 | ACE text encoder Qwen3-0.6B (caption encoder) | `text_encoders/qwen_0.6b_ace15.safetensors` | 1,191,588,248 | `fd4590c82153b8ddb67e15a2e7aaa8afa8b83a858c8a9b82a4831063156aa7a7` | same Comfy-Org repo | Apache-2.0 (Qwen3-Embedding-0.6B) https://huggingface.co/Qwen/Qwen3-Embedding-0.6B ; shipped inside the MIT ACE-Step repo | Yes | 1.2 GB | `DualCLIPLoader` clip_name1, type `ace` |
| 3 | ACE LM Qwen3-1.7B (writes audio codes) | `text_encoders/qwen_1.7b_ace15.safetensors` | 3,708,523,360 | `ed63e9247d1f55f3ace04fa11e95b085fc82d459c82c5626f0b2e37b91ebd710` | same | Apache-2.0 (Qwen3-1.7B) https://huggingface.co/Qwen/Qwen3-1.7B ; ACE-Step MIT | Yes | 3.7 GB; ComfyUI offloads it after encoding | `DualCLIPLoader` clip_name2, type `ace`; `TextEncodeAceStepAudio1.5` |
| 4 | ACE-Step 1.5 VAE (48 kHz stereo) | `vae/ace_1.5_vae.safetensors` | 337,431,732 | `6de92e3a862acd287e08b024ac90f0783a8635451b728721a33ff03565bcb2bb` | same | MIT (ACE-Step repo), link as row 1 | Yes | 0.3 GB | `VAELoader` > `VAEDecodeAudio` |
| 5 | ACE-Step 1.5 **XL** turbo DiT (4B, optional upgrade) | `diffusion_models/acestep_v1.5_xl_turbo_bf16.safetensors` | 9,974,719,892 | `86a1afb0a1f711f0e3304ff65d874df3ae6783db683dcf982513fb9b6d14ae71` | same Comfy-Org repo | MIT: https://huggingface.co/ACE-Step/acestep-v15-xl-turbo | Yes | **Borderline, not run.** Vendor card: "12 GB: with CPU offload + INT8 quantization; 16 GB: CPU offload; 20 GB: no offload". The Comfy repack is bf16 (no INT8), so it relies on ComfyUI layer offload. Treat 2B turbo as the safe default | Same graph as row 1 with this UNET: `workflows/ace15_xl_turbo_music_api.json` (uses the 1.7B LM; the card says 0.6B/1.7B/4B LMs are all XL-compatible, so the 8.4 GB 4B encoder was skipped) |
| 6 | BiRefNet general, standalone (0.22B, 1024 px) | `C:/Users/Hunter/ai/models/birefnet/BiRefNet/{model.safetensors, birefnet.py, BiRefNet_config.py, config.json}` | 444,473,596 (weights) | `9ab37426bf4de0567af6b5d21b16151357149139362e6e8992021b8ce356a154` (matches HF LFS oid; identical to Comfy-Org/BiRefNet birefnet.safetensors) | https://huggingface.co/ZhengPeng7/BiRefNet pinned `e2bf8e4` | MIT: https://github.com/ZhengPeng7/BiRefNet/blob/main/LICENSE ; HF card `license: mit`. Weights licence is MIT; the card says nothing about the licences of the public segmentation datasets it was trained on | Yes (MIT). Do **not** swap in BRIA RMBG-2.0 | Not measured on GPU. 1024 px inference of a 0.22B model is a few GB; `--half` available | `C:/Users/Hunter/ai/venvs/rmbg/Scripts/python.exe REPO/tools/assets/rmbg.py <in_dir> <out_dir>` |
| 7 | BiRefNet **HR** standalone (2048 px) | `C:/Users/Hunter/ai/models/birefnet/BiRefNet_HR/` (same 4 files) | 444,473,596 | `9d678bafec0b0019fbb073b7fd02f05ede25dc4b15254f23b2fb0be333200c0d` (matches HF LFS oid) | https://huggingface.co/ZhengPeng7/BiRefNet_HR pinned `a7a562f` | MIT (same repo family), HF card `license: mit` | Yes | 2048 px costs ~4x the activations of row 6; not measured on GPU. Use `--half`, or fall back to general if it OOMs | `rmbg.py <in> <out> --model hr` |
| 8 | BiRefNet for ComfyUI native nodes | `background_removal/birefnet.safetensors` | 444,473,596 | `9ab37426bf4de0567af6b5d21b16151357149139362e6e8992021b8ce356a154` (identical to row 6 and to https://huggingface.co/Comfy-Org/BiRefNet) | copied from row 6 | MIT (Comfy-Org card `license: mit`) | Yes | same as row 6 | `LoadBackgroundRemovalModel` > `RemoveBackground` (mask) > `JoinImageWithAlpha`. No colour decontamination: use `rmbg.py` for the quality path. Not exercised in a live ComfyUI |
| 9 | Real-ESRGAN x4plus | `upscale_models/RealESRGAN_x4plus.pth` | 67,040,989 | `4fa0d38905f75ac06eb49a7951b426670021be3018265fd191d2125df9d682f1` (no published hash; GitHub gives no digest. Matches the independent mirror lllyasviel/Annotators LFS oid) | https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth | BSD-3-Clause: https://github.com/xinntao/Real-ESRGAN/blob/master/LICENSE | Yes | Tiled by the node, ~1-2 GB | `UpscaleModelLoader` > `ImageUpscaleWithModel` (4x); follow with `ImageScaleBy` 0.5 for a 2x net result. Painterly / photoreal art |
| 10 | Real-ESRGAN x4plus anime 6B | `upscale_models/RealESRGAN_x4plus_anime_6B.pth` | 17,938,799 | `f872d837d3c90ed2e05227bed711af5671a6fd1c9f7d7e91c911a61f155e99da` (no published hash; matches mirrors ximso/ and gemasai/RealESRGAN_x4plus_anime_6B LFS oids) | https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.2.4/RealESRGAN_x4plus_anime_6B.pth | BSD-3-Clause (same repo) | Yes | <1 GB | Same nodes as row 9. Flat-colour / cartoon / line art |
| 11 | Wan 2.2 TI2V-5B DiT (fp16; no fp8 build exists in the repack) | `diffusion_models/wan2.2_ti2v_5B_fp16.safetensors` | 9,999,658,848 | `456f901338bd9eadbded3828b819109a9b68e8a525ca5cf8d0049a69fcfeca1e` (matches HF LFS oid) | https://huggingface.co/Comfy-Org/Wan-2.2 rev `ee6f4a4` (repack of Wan-AI/Wan2.2-TI2V-5B) | Apache-2.0: https://github.com/Wan-Video/Wan2.2/blob/main/LICENSE.txt ; https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B | Yes | 10 GB fp16 + ComfyUI offload. **Prior record on this PC (2026-09-30, `C:/Users/Hunter/ai/wan5b_ac.log`)**: 832x480, 49 frames, 20 steps ran in 181 s, peak 11,304 MiB total GPU used. Default workflow is 640x640x49 (similar pixel count) | `UNETLoader` > `ModelSamplingSD3` (shift 8) > `KSampler` (20 steps, cfg 5, uni_pc/simple) with `Wan22ImageToVideoLatent`. Workflow `workflows/wan22_ti2v_5b_i2v_api.json` |
| 12 | umt5-xxl text encoder, fp8 scaled | `text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors` | 6,735,906,897 | `c3355d30191f1f066b26d93fba017ae9809dce6c627dda5f6a66eaa651204f68` (matches HF LFS oid) | https://huggingface.co/Comfy-Org/Wan-2.2 | Apache-2.0 (google/umt5-xxl) https://huggingface.co/google/umt5-xxl ; Comfy-Org card Apache-2.0 | Yes | 6.7 GB, offloaded after encoding; needs RAM headroom (32 GB box) | `CLIPLoader` type `wan` |
| 13 | Wan 2.2 VAE (48-ch, 16x) | `vae/wan2.2_vae.safetensors` | 1,409,400,960 | `e40321bd36b9709991dae2530eb4ac303dd168276980d3e9bc4b6e2b75fed156` (matches HF LFS oid) | https://huggingface.co/Comfy-Org/Wan-2.2 | Apache-2.0 (Wan2.2 repo, row 11) | Yes | 1.4 GB | `VAELoader` > `VAEDecode` |
| 14 | `SkyreachSaveWav` custom node | `COMFY/custom_nodes/skyreach_save_wav/__init__.py` (source: `REPO/tools/assets/comfy_nodes/skyreach_save_wav.py`) | 1,928 | no published hash (own code) | written for this project | n/a (project code) | Yes | CPU | `SkyreachSaveWav` (audio, filename_prefix) writes `COMFY/output/<prefix>_00001_.wav` |
| 15 | `rmbg` Python venv | `C:/Users/Hunter/ai/venvs/rmbg` (Python 3.13.17 from Python313) | n/a | pins in `REPO/tools/assets/requirements-rmbg.txt` | PyPI + download.pytorch.org/whl/cu130 | torch BSD-3, transformers/timm/kornia Apache-2.0, einops/scipy BSD/MIT | Yes | torch 2.14.0+cu130, arch list includes **sm_120** | run `rmbg.py` with this interpreter |

Workflow JSON files (API format, load with `/prompt`) are in `REPO/tools/assets/workflows/`; the official UI-format templates they were derived from (from the bundled `comfyui_workflow_templates_json` package, Comfy-Org) are in `workflows/official-ui-templates/`.

## How to drive each tool

**Music (rows 1-5, 14).** Patch these keys of `workflows/ace15_turbo_2b_music_api.json`, then POST to `/prompt`:
`94.inputs.tags` (genre, mood, instruments, comma separated) · `94.inputs.lyrics` (`[Instrumental]` for game music) · `94.inputs.bpm` · `94.inputs.keyscale` (for example `E minor`) · `94.inputs.timesignature` (`"4"`) · `94.inputs.seed` and `3.inputs.seed` · `94.inputs.duration` and `98.inputs.seconds` (same value) · `107.inputs.filename_prefix`.
`generate_audio_codes` (node 94) is on: the 1.7B LM plans the song first, which is slower and better. Output: `COMFY/output/skyreach/music/<name>_00001_.wav`. Start with a 10-30 s test before queueing long tracks.

**Background removal (rows 6-8).**
```
C:/Users/Hunter/ai/venvs/rmbg/Scripts/python.exe C:/Users/Hunter/games/idle-climber/tools/assets/rmbg.py <in_dir> <out_dir> [--model general|hr] [--device auto|cpu|cuda] [--half]
```
Per image: BiRefNet soft matte, levels clean-up (alpha below 0.03 becomes 0, above 0.97 becomes 1; `--low/--high`), Blur-Fusion foreground colour estimation so no background-coloured fringe survives, RGBA PNG out (same relative path). Optional `--min-island N` drops stray blobs (default off, because floating gems and sparks are legitimate), `--erode PX`, `--no-decontaminate`. Skips existing outputs unless `--overwrite`; a bad image is logged and the batch continues (exit code 1 at the end). Loading is offline (`HF_HUB_OFFLINE=1`). Tip: ask the image model for a plain flat background; BiRefNet is much cleaner on it.

**Upscaling (rows 9-10).** Nodes `UpscaleModelLoader` (`model_name`) > `ImageUpscaleWithModel`. Upscale the matte-cut RGBA only after splitting alpha (upscale RGB, upscale or resize the alpha separately), or upscale first and run `rmbg.py` afterwards.

**Animation (rows 11-13).** Patch `workflows/wan22_ti2v_5b_i2v_api.json`: `56.inputs.image` (a file in `COMFY/input`; `comfy_client.upload_image()` puts it there), `6.inputs.text` (motion prompt), `55.inputs.width/height` (multiples of 32), `55.inputs.length` (4n+1; 49 = 2 s at 24 fps), `3.inputs.seed`. Output: PNG frames at `COMFY/output/skyreach/anim/frames/f_00001_.png`. Wan does not loop by itself: make a loop by ping-pong (see below) or crossfade. Run `rmbg.py` over the frame folder for transparent frames.

## Post-processing (ffmpeg 9.0.2, `C:/Users/Hunter/AppData/Local/Microsoft/WinGet/Links/ffmpeg`)

- WAV to game OGG, normalised: `ffmpeg -i in.wav -af loudnorm=I=-16:TP=-1.5:LRA=11 -ar 48000 -c:a libvorbis -q:a 6 out.ogg`. **`-ar 48000` is required**: `loudnorm` alone resamples to 192 kHz (seen in the smoke test).
- Frames to video: `ffmpeg -framerate 24 -i f_%05d_.png -c:v libx264 -pix_fmt yuv420p out.mp4` (use `-c:v libvpx-vp9 -pix_fmt yuva420p out.webm` to keep alpha).
- Ping-pong loop of a frame folder: `ffmpeg -i f_%05d_.png -filter_complex "[0:v]split[a][b];[b]reverse[r];[a][r]concat=n=2:v=1" -c:v libx264 -pix_fmt yuv420p loop.mp4`.

## First-run checks (cannot be done while the GPU is off-limits)

1. After restart: `/object_info` lists `SkyreachSaveWav`, `TextEncodeAceStepAudio1.5`, `EmptyAceStep1.5LatentAudio`, `Wan22ImageToVideoLatent`, `UpscaleModelLoader`, `LoadBackgroundRemovalModel`.
2. Queue the 2B turbo workflow with `duration`/`seconds` = 15 and confirm a WAV appears (this proves the no-PyAV save path inside the live server).
3. Queue one Wan job at the default 640x640x49 and watch VRAM; the XL music job last, and only if the first two are clean.
4. `rmbg.py --device cuda` on one image; confirm no OOM at `--model hr`.

## Not downloaded, and why

| Item | Why not |
|------|---------|
| ACE-Step 1.5 AIO checkpoint (`ace_step_1.5_turbo_aio.safetensors`, 10.0 GB) | Redundant: the split files above are the same weights. |
| ACE-Step XL base / SFT (10 GB each), `acestep_v1.5_base` (4.8 GB) | Only needed for extract/lego/complete tasks or 50-step runs; turbo covers text-to-music. |
| `qwen_4b_ace15` (8.4 GB) | The XL template uses it, but the card says 0.6B/1.7B LMs work with XL; 4B adds RAM pressure on a 32 GB box. Add it only if XL is adopted and quality needs it. |
| Wan 2.2 14B I2V/T2V (fp8, 14.3 GB per expert, two experts) | Does not fit 12 GB comfortably and is much slower; 5B is the requested model. The 4-step lightx2v LoRAs in the repo are for the 14B only. |
| `umt5_xxl_fp16` (11.4 GB) | fp8 scaled is the template default; fp16 will not fit alongside the DiT in 32 GB RAM. |
| BiRefNet-matting / Comfy-Org `lucida.safetensors` (885 MB) | General + HR cover the need; matting variant is optional for hair-like detail. |
| BRIA RMBG-2.0, `rembg` default model | Non-commercial. Hard no. `rembg` is not installed. |
| 4x-UltraSharp | CC-BY-NC-SA. Hard no. |
| MMAudio, TangoFlux, YuE (and the `mmaudio` / `yue2` / `minimax_music` packages ComfyUI ships) | Non-commercial or API-only weights. Not downloaded. |
| FLUX.2 dev / klein 9B | Non-commercial. Not downloaded. |

## Proposed extras (NOT downloaded; need Hunter's yes)

| Proposal | Why it helps | Size | License (verified on the HF card, 2026-11-13) | Notes |
|----------|--------------|------|------------------|-------|
| **Qwen-Image-Layered** (Comfy-Org/Qwen-Image-Layered: `qwen_image_layered_fp8mixed.safetensors` + `qwen_image_layered_vae.safetensors`) | Decomposes an image into separate RGBA layers, i.e. native transparency without matting; useful for characters over backgrounds | 20.5 GB + 0.25 GB | Apache-2.0 https://huggingface.co/Qwen/Qwen-Image-Layered | Same family as the installed Qwen-Image; 12 GB fit untested, expect heavy offload. https://huggingface.co/Comfy-Org/Qwen-Image-Layered |
| **Qwen-Image-2512 Pixel-Art LoRA** (prithivMLmods) | Consistent sprite/pixel look on the installed Qwen-Image 2512 | 1.18 GB | Apache-2.0 (card tag) https://huggingface.co/prithivMLmods/Qwen-Image-2512-Pixel-Art-LoRA | Third-party individual author, not an official org: inspect before use, only if the style samples call for it. My Hugging Face search for "qwen-image sprite lora" returned nothing; no official-org Apache/MIT sprite LoRA found. |
| **SeedVR2 3B fp8** (Comfy-Org/SeedVR2, `seedvr2_3b_fp8_e4m3fn.safetensors`) | Diffusion upscaler/restorer for hero art and backgrounds; ComfyUI has a native `seedvr` package | 3.4 GB | Apache-2.0 https://huggingface.co/Comfy-Org/SeedVR2 | Heavier and slower than Real-ESRGAN; use for key art only. |
| **Stable Audio Open 1.0** (Comfy-Org/stable-audio-open-1.0) | Sound effects and ambience (ACE-Step is music-only); up to ~47 s clips | 4.85 GB | Stability AI Community License https://huggingface.co/Comfy-Org/stable-audio-open-1.0/blob/main/LICENSE.md (read 2026-11-13): free commercial use only under USD 1M annual revenue (licence terminates above it); commercial use requires registering at https://stability.ai/community-license; shipping requires a Notice file and a visible "Powered by Stability AI" line | Fits the project licence rule, but the registration and attribution duties are real. Not in the requested scope. |
| Palette / pixel-snap and sprite-sheet packing scripts | Turn rmbg frames into atlases; no model needed | n/a | n/a | Small script work, not a download. |

## Smoke tests (all CPU-only; exact commands and output)

Smoke-test image: `C:/Users/Hunter/ai/outputs/qwen-image-test.png` (1920x1080 fox photo with fur edges, snow and bokeh, a hard case for matting).

### 1. rmbg.py, BiRefNet general, CPU
First attempt failed: `RuntimeError('Input type (float) and bias type (struct c10::Half) should be the same')`. Cause: transformers 5 loads the checkpoint's stored fp16 dtype. Fixed by `dtype=torch.float32` in `load_model`. Second run:
```
$ OMP_NUM_THREADS=6 MKL_NUM_THREADS=6 TQDM_DISABLE=1 C:/Users/Hunter/ai/venvs/rmbg/Scripts/python.exe -X utf8 tools/assets/rmbg.py <scratch>/smoke/in <scratch>/smoke/out --device cpu --overwrite
model=general device=cpu size=1024 loaded in 34.4s, 1 image(s)
[1/1] .../smoke/in\qwen-image-test.png -> .../smoke/out\qwen-image-test.png (15.0s)
```
Result check (PIL + numpy): `(1920, 1080) RGBA PNG`; alpha min/max 0/255; 79.0% of pixels exactly 0, 19.3% exactly 255, 1.69% partial (anti-aliased edge); alpha bounding box (295, 158, 1222, 1014). Composited on magenta and viewed: the fox, whiskers, ear tufts and tail fur are cut cleanly, the gaps between the legs and tail are fully transparent, no background-coloured halo.

### 2. rmbg.py, BiRefNet HR (2048 px), CPU
```
$ OMP_NUM_THREADS=4 MKL_NUM_THREADS=4 TQDM_DISABLE=1 .../rmbg/Scripts/python.exe -X utf8 tools/assets/rmbg.py <scratch>/smoke/in <scratch>/smoke/out_hr --model hr --device cpu --overwrite
model=hr device=cpu size=2048 loaded in 3.2s, 1 image(s)
[1/1] ... (65.3s)
```
Mask agreement with the general model: IoU 0.9881 (foreground 20.1% in both).

### 3. Environment (no CUDA context created)
```
$ .../rmbg/Scripts/python.exe -I -X utf8 -c "import torch; print(torch.__version__, torch.version.cuda, torch.cuda.get_arch_list())"
2.14.0+cu130 13.0 ['sm_75', 'sm_80', 'sm_86', 'sm_90', 'sm_100', 'sm_120']
```
Other versions: torchvision 0.29.0+cu130, transformers 5.23.0, timm 1.0.31, kornia 0.9.0, einops 0.8.2, scipy 1.18.1, numpy 2.5.4, pillow 13.0.0.

### 4. Model recognition by ComfyUI itself, CPU (`verify_models.py`)
Run with the embedded Python and `--cpu` forced inside the script (CUDA never initialised; GPU memory stayed at the 1.6 GB desktop baseline):
```
$ C:/Users/Hunter/ai/ComfyUI_windows_portable/python_embeded/python.exe -X utf8 tools/assets/verify_models.py
OK   diffusion_models/acestep_v1.5_turbo.safetensors: 677 tensors, 2.394B params -> ACEStep15
OK   diffusion_models/acestep_v1.5_xl_turbo_bf16.safetensors: 829 tensors, 4.987B params -> ACEStep15
OK   diffusion_models/wan2.2_ti2v_5B_fp16.safetensors: 825 tensors, 5.000B params -> WAN22_T2V
OK   text_encoders/qwen_0.6b_ace15.safetensors: 310 tensors, 0.596B params -> TEModel.QWEN3_06B
OK   text_encoders/qwen_1.7b_ace15.safetensors: 310 tensors, 1.854B params -> TEModel.QWEN3_2B
OK   text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors: 412 tensors, 5.685B params -> TEModel.T5_XXL
OK   vae/ace_1.5_vae.safetensors: loaded on CPU, AudioOobleckVAE
OK   vae/wan2.2_vae.safetensors: loaded on CPU, WanVAE
OK   upscale_models/RealESRGAN_x4plus.pth: ESRGAN x4, 64px -> (1, 3, 256, 256)
OK   upscale_models/RealESRGAN_x4plus_anime_6B.pth: ESRGAN x4, 64px -> (1, 3, 256, 256)
```
DiTs and text encoders: safetensors header to meta tensors to ComfyUI's `model_config_from_unet` / `detect_te_model` (the XL checkpoint is recognised as the same `ACEStep15` class, 4.99B params, 829 tensors). VAEs and both upscalers were really loaded on CPU and run once.

### 5. SkyreachSaveWav, harness test (no server)
2 s stereo 48 kHz bf16 test tone through the node's `save()` twice (counter increments), then `ffprobe`:
```
{'ui': {'audio': [{'filename': 'test_00001_.wav', 'subfolder': 'skyreach\\music', 'type': 'output'}]}}
{'ui': {'audio': [{'filename': 'test_00002_.wav', 'subfolder': 'skyreach\\music', 'type': 'output'}]}}
codec_name=pcm_s16le  sample_rate=48000  channels=2  duration=2.000000
```
This tests the node code and `folder_paths`, not loading inside a live ComfyUI (see First-run checks).

### 6. ffmpeg post path
```
$ ffmpeg -i test_00001_.wav -af loudnorm=I=-16:TP=-1.5:LRA=11 -c:a libvorbis -q:a 6 test.ogg   -> sample_rate=192000  (wrong)
$ ffmpeg -i test_00001_.wav -af loudnorm=I=-16:TP=-1.5:LRA=11 -ar 48000 -c:a libvorbis -q:a 6 test.ogg -> vorbis, 48000, 2 ch
$ ffmpeg -framerate 24 -i f_%05d_.png -c:v libx264 -pix_fmt yuv420p t.mp4  -> h264 960x540, 4 frames
```

### 7. Offline workflow validation
```
$ python tools/assets/validate_workflow.py tools/assets/workflows/*_api.json
OK   ace15_turbo_2b_music_api.json
OK   ace15_xl_turbo_music_api.json
OK   wan22_ti2v_5b_i2v_api.json 
   WARN node 56: LoadImage is still the placeholder 'INPUT_IMAGE.png'; set it per job
```
The only warning is the intended `LoadImage` placeholder in the Wan workflow. Input names of every node were checked by hand against the node source (`TextEncodeAceStepAudio1.5`, `EmptyAceStep1.5LatentAudio`, `ModelSamplingAuraFlow`, `Wan22ImageToVideoLatent`, `ConditioningZeroOut`, `DualCLIPLoader`); the earlier session's working Wan script uses the same loader/KSampler inputs.

### 8. What was NOT run
No ComfyUI generation of any kind (server stopped, GPU reserved): ACE music, Wan video, native BiRefNet and native upscale nodes have not been executed end to end. Evidence for them is: hash-verified files, ComfyUI's own model-type detection, successful CPU loads of VAEs and upscalers, the node classes existing in this ComfyUI build, workflow graphs validated offline, and the earlier session's successful Wan 5B run (2026-09-30) plus `outputs/music-test-2b.wav` from the same model family.

## Provenance and review notes

- Downloads came only from Comfy-Org, ACE-Step (via the Comfy-Org repack of their weights), ZhengPeng7, xinntao/Real-ESRGAN GitHub releases and Wan-AI (via the Comfy-Org repack). All `.safetensors` except the two Real-ESRGAN `.pth` files (loaded with `weights_only=True`).
- Repo renames noted: `Comfy-Org/ace_step_1.5_ComfyUI_files` is now `Comfy-Org/ACE-Step-1.5`; `Comfy-Org/Wan_2.2_ComfyUI_Repackaged` is now `Comfy-Org/Wan-2.2`. Revisions pinned in `fetch_models.py`.
- BiRefNet loads remote code (`trust_remote_code=True`) from the **local reviewed copy**, not from the hub. Review of `birefnet.py` (91,896 bytes at `e2bf8e4`): no network, subprocess or shell calls; `eval()` only on hard-coded config strings; `torch.load` only when `bb_pretrained` is true (it is false). The HR file differs from the general one by comments only (`diff`).
- Third-party custom nodes installed: none. Own code: `SkyreachSaveWav` (30 lines).
- Real-ESRGAN: GitHub publishes no digest; the hashes above were computed locally and cross-checked against independent Hugging Face mirrors (same size and sha256).
