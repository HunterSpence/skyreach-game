# Skyreach asset pipeline (slice D)

Run from the repo root. Everything is resumable; raw generations live OUTSIDE the repo in
`C:/Users/Hunter/games/idle-climber-wt/assets-raw/` (`$SKYREACH_RAW` overrides).

```
node C:/Users/Hunter/games/idle-climber-wt/heavy.mjs assets -- python tools/assets/overnight.py          # the overnight run
node C:/Users/Hunter/games/idle-climber-wt/heavy.mjs assets -- python tools/assets/overnight.py --smoke  # 7-id GPU proof run
python tools/assets/selftest.py                                                                           # no GPU: geometry, loop, queue, check
node tools/assets/check.mjs [--partial]                                                                   # the G8 gate
```

| Stage | Script | Output |
|---|---|---|
| queue | `queue_build.py` | `tools/assets/queue.json` (210 jobs, parsed from `art-direction.md`) |
| generate | `run_queue.py` | `assets-raw/img/*.png`, `assets-raw/music/*.wav` (guard before every job; ComfyUI via `comfy_client`) |
| post | `post.py` (BiRefNet via `rmbg.py`, Lanczos, Real-ESRGAN only when upscaling) | `game/public/assets/{sprites,backgrounds,icons}`, manifest + `license-log.json` entries |
| music | `music.py` | `game/public/assets/music/*.m4a` (candidates for listening: `assets-raw/music-loops/`) |
| sheets | `contact_sheet.py` | `docs/assets/candidates/<id>.jpg` |
| manifest | `manifest.py` | normalizes `manifest.json` |
| gate | `check.mjs` | exit 1 on any miss |

**GPU rules (2026-11-13):** every GPU job first calls `gpu_guard.wait_clear()` (imported from the MAIN checkout,
`C:/Users/Hunter/games/idle-climber/tools/gpu_guard.py`): no game running AND Hunter idle >= 10 min (or the `tools/.gpu_ok` override).
When Hunter returns the watchdog interrupts the job and frees VRAM; `run_queue.py` treats that job as not done and reruns it after
`wait_clear()`. The pipeline never hard-kills ComfyUI (`common.stop_comfy` = interrupt + /free + stop). Start it with
`python C:/Users/Hunter/games/idle-climber/tools/gpu_guard.py --wait && node <heavy.mjs> assets -- python tools/assets/overnight.py`
so the heavy-lock slot is only taken once the GPU is free. `post.py --device cpu` runs background removal with no GPU use.

**Picking:** `tools/assets/picks.json` maps an id to a candidate number (default 1), e.g. `{"climber": 2, "bg-storm-far": 2}`.
Ids are the queue ids (`sentinel-cloud-1`, `guardian-07`, `icon-boon-keenEye`, `music-star`, one per background LAYER `bg-<band>-<far|mid|near>`).
Rerun `overnight.py` (or `post.py` / `music.py`): only the changed ids are rebuilt, nothing is regenerated.
Each raw has a `<raw>.json` sidecar (prompt, seed, size); if `queue_build` later changes an entry's prompt, `run_queue` moves the stale raw to `assets-raw/_stale/` and regenerates it.

**Stance and ground (2026-11-13):** every sprite carries `stance` (`ground` | `hover`, from the Stance column / `[tag]` in `art-direction.md`).
Ground sprites (all units, 4 Sentinels, 7 Guardians) are composed feet-down and anchored at `[0.5, y]` where y = the lowest opaque row
(alpha > 128) of frame 0 within the middle 50% of columns; hover sprites are centred, anchor `[0.5, 0.5]`. The NEAR background layer
carries `groundY` = the walkable top surface (median first row starting a 12 px opaque run over the middle 60% of columns, 0..1 of the layer
height); the game stands ground sprites on it and draws the contact shadow. MID layers are distant silhouette-style scenery: `post.fit_mid` squashes them to <= 55% of the layer height and sits them on the layer's bottom edge (the horizon). No background layer has floating islands.
`game/src/core/assets.ts` gains these optional fields from the classes slice; `check.mjs` already accepts and validates them.

**Units** ship as a 3-frame strip (idle | attack | hit, `frames.count = 3`, one shared scale so poses do not jitter); Sentinels and
Guardians are single frames. Anchor feet `[0.5, 0.95]` (units) or centre (enemies), `scale 0.5`. App icon ships as
`icons/app-{512,192,180}.png` (manifest entry = the 512; the 180/192 are for the PWA manifest and apple-touch-icon).

**Not wired:** Wan 2.2 idle/attack loops (optional in the plan; the frame strip comes from Qwen-Image-Edit poses instead).
**Known limit:** if a browser also trims the AAC priming (edit list), the music loop starts ~21 ms late; check on the device lane.
