---
title: Game-dev playbook 04 — art and audio pipeline (local GPU, licences, sizing, originality)
domain: projects
tags: [game-dev, playbook, skyreach, comfyui, qwen-image, ace-step, assets, licences]
status: active
updated: 2026-11-14
permalink: clawrence/projects/game-dev-playbook/04-art-audio
---

# 04 Art and audio

Shorthand: [[projects/game-dev-playbook/00-index]]. Sources:
- `REPO/docs/assets/pipeline.md`, `toolchain.md` and `art-direction.md`;
- `WT/slice-art2/docs/assets/{art-direction-v2,gear-art,roster-art}.md`;
- the commits cited below.

Wider local GenAI stack: [[ai/local-genai-video-stack-2026-10]].

## Pipeline (resumable, one command)
`node WT/heavy.mjs assets -- python tools/assets/overnight.py` (or `--smoke` for a 7-id GPU proof run).
| Stage | Script | Notes |
|---|---|---|
| queue | `queue_build.py` | parses `art-direction.md` tables into jobs (v0.1: 210) |
| generate | `run_queue.py` | ComfyUI API, batched by model, `gpu_guard.wait_clear()` before every job; each raw gets a `<raw>.json` sidecar (prompt, seed, size); a changed prompt moves the stale raw to `_stale/` |
| post | `post.py` | BiRefNet alpha → trim/pad → Real-ESRGAN only when upscaling → WebP; writes the manifest + `license-log.json` |
| music | `music.py` | seamless loop, loudnorm, AAC |
| sheets / curate | `contact_sheet.py`, `picks.json` | vision pre-pick from contact sheets, then a picked candidate number per id; a rerun rebuilds only the changed ids |
| gate | `check.mjs` | manifest, files, licence log, byte budget, dimensions, deny list, ffprobe; exit 1 on any miss |
Raws live OUTSIDE the repo (`WT/assets-raw/`). Code never waits for art: assets are optional at runtime, and a failed asset falls back without a page error (plan D7).

## Models: allowed vs denied (commercial licences only)
- **Allowed** (licences checked on the model cards on 2026-11-13; detail in `toolchain.md`). Qwen-Image-2512 runs as fp8 + the Lightning 8-step LoRA:
  - images: Qwen-Image / Qwen-Image-2512 (t2i) and Qwen-Image-Edit (poses, class looks);
  - matting: BiRefNet general + HR (MIT);
  - upscaling: Real-ESRGAN x4plus (BSD-3-Clause);
  - music: ACE-Step 1.5 turbo (MIT; Qwen3 encoders Apache-2.0);
  - video: Wan 2.2 TI2V-5B (Apache-2.0; installed, not wired).
- **Denied, hard no:**
  - BRIA RMBG-2.0 / `rembg` default: non-commercial;
  - 4x-UltraSharp: CC-BY-NC-SA;
  - MMAudio, TangoFlux, YuE (and ComfyUI's `mmaudio`, `yue2`, `minimax_music` packages): non-commercial or API-only weights;
  - FLUX.2 dev / klein 9B: non-commercial.
- Proposed and NOT downloaded (need Hunter's yes): Qwen-Image-Layered, SeedVR2 3B, Stable Audio Open 1.0 (its community licence has a revenue cap).

## Prompting and grounding gotchas
- **Style prefix** for every image. Sprites add "full body, single character, centered, plain flat light grey background, no ground shadow, no text"; the flat grey makes matting clean.
- **Stance tag per sprite** (`ground` | `hover`). A ground sprite's anchor y is the lowest opaque row (alpha > 128) in the middle 50% of columns.
- **Near background layer** carries `groundY`, the walkable surface. Mid layers are squashed to ≤ 55% of the height and sit on the horizon.
- **No floating landmasses** in any background (8888b3a).
- **Hunter hates floating units.** Order 1: "stop the models from flying in the Air". v0.2 grounded EVERY unit (`tools/assets/ground_all.py`, 5948175; 17 sprites re-anchored). Gate GR1: feet within 3 CSS px of the ground line at every size; GR2: no idle vertical drift.
- **The word "ground" with "both feet visible"** painted claws under an object (the dragon egg). Objects need "resting on flat ground" with no creature words (752f34c, d3fc639).
- **Persons in the air:** hover creatures must be unmistakably non-humanoid (orbs, wisps, moths); never a person in mid-air.

## Sizing for DPR 3 (and Focus zoom)
- Size for the largest on-screen size × 3 DPR × the zoom (b6de216):
  - minion 352 px, elite 480 px, raid colossus 768 px;
  - icons 128 / 192 px.
- WebP ladder: sprites q88/85, icons q92/90. `WT/PERF-BUDGET.md` sets the floor: sprites ≥ 85, UI icons ≥ 90, never downscaled below the native-DPR display size.
- **Gotcha:** the v0.1 crew art was 160 px, which upscales visibly under Battle Focus (1.8-2.15x). Regenerate larger (V02-PLAN 61).
- Units ship as a 3-frame strip (idle | attack | hit) at one shared scale, so poses do not jitter.

## Music and SFX
- **v0.1:** 8 loops, picked by measurement.
- **v0.2 (f23f765):**
  - 80 candidates generated, 32 shipped: 4 styles (hybrid, synth, metal, classic) × 8 tracks;
  - 38.0 MB in all, -14 LUFS, true peak ≤ -1 dBTP;
  - every track ≥ 140 bpm, measured with librosa against gate SO1 (≥ 135 bpm, ±10% of the brief, ≤ 1.3 MB per track, no vocals);
  - a style switch crossfades in ≤ 1 s; the service worker precaches only the default and the chosen style.
- **Hunter's ears:** "more adrenaline", "much cooler", "new age … adventure, not so relaxed". Brief the tempo and energy as numbers, not adjectives.
- **SFX:** WebAudio with a waveshaper limiter, layered impacts (low thud + mid hit + high sparkle, a bass boost), and distinct parry/block/whiff sounds.
  - Audio fails soft: there is no AudioContext in test WebKit. Unlock it on the first touch.
- **Loop seam gotcha:** a browser that trims the AAC priming starts the loop about 21 ms late. Check it on the device (pipeline.md).

## Originality rule (gate G5, never softened)
- Never copy a reference game's names, art, strings or layout. Never use reference frames as an image input.
- An originality grep runs at every integration (plan §9), plus a blue-verify review against the teardown.
- Video and teardown studies give mechanics and presentation numbers only. Every idea is rewritten in our own language (`WT/scratch/videos/v3-out.md` header).
- The cousin's TestFlight build cannot be inspected: it is FairPlay-encrypted, and decrypting it breaks the terms and this rule (V02-PLAN 35). The legitimate route is the cousin sharing the repo voluntarily, and even then we compare features and never copy code.
- `REPO/docs/assets/license-log.json` records every shipped asset: file, model, modelLicense, commercialOk, toolchain and prompt (88 entries on main).
