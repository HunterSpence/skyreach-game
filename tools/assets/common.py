"""Shared paths, tables and helpers for the Skyreach asset pipeline (Python 3.13, stdlib + Pillow + numpy)."""
import datetime
import json
import os
import sys
import time
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
ASSETS = os.path.join(REPO, "game", "public", "assets")
MANIFEST = os.path.join(ASSETS, "manifest.json")
LICENSE_LOG = os.path.join(REPO, "docs", "assets", "license-log.json")
CANDIDATES = os.path.join(REPO, "docs", "assets", "candidates")
ART = os.path.join(REPO, "docs", "assets", "art-direction.md")
QUEUE = os.environ.get("SKYREACH_QUEUE", os.path.join(HERE, "queue.json"))  # SKYREACH_QUEUE: a scratch queue (e.g. music-only)
PICKS = os.path.join(HERE, "picks.json")
WF = os.path.join(HERE, "workflows")
# Raw generations live outside the repo (shared by every worktree, never committed).
RAW = os.environ.get("SKYREACH_RAW", "C:/Users/Hunter/games/idle-climber-wt/assets-raw")
RMBG_PY = "C:/Users/Hunter/ai/venvs/rmbg/Scripts/python.exe"
COMFY_OUT = "C:/Users/Hunter/ai/ComfyUI_windows_portable/ComfyUI/output"

BANDS = ["meadow", "cloud", "storm", "aurora", "orbit", "star"]
UNITS = {"climber": 192, "crew1": 160, "crew2": 160, "crew3": 160, "crew4": 160, "crew5": 160}  # id -> frame px
UNITS.update({f"climber-{c}": 192 for c in ("breaker", "captain", "seeker", "stormcaller")})  # pass 2 class looks
PET_PX = 288  # dragon stages (pass 2)
SENTINEL_PX, GUARDIAN_PX, ICON_PX = 288, 448, 96
BG_SIZES = {"far": (1024, 1024), "mid": (1024, 1024), "near": (1024, 512)}
BG_PARALLAX = {"far": 0.1, "mid": 0.4, "near": 1.0}
MUSIC_S, MUSIC_GAIN, XFADE_S = 75, 0.8, 2.0
POSES = ("attack", "hit")

# Smoke run: id -> highest candidate generated (everything else is skipped). Music is cut to SMOKE_MUSIC_S.
SMOKE = {"climber": 1, "sentinel-meadow-1": 1, "sentinel-meadow-2": 1, "bg-meadow-far": 1, "bg-meadow-mid": 1, "bg-meadow-near": 2,
         "icon-gold": 2, "music-meadow": 1}
SMOKE_MUSIC_S = 20

# Per-file byte caps that keep every kind inside the plan's size budget (post lowers WebP quality to fit).
CAPS = {"unit": 160_000, "sentinel": 100_000, "guardian": 145_000, "bg-far": 450_000, "bg-mid": 350_000,
        "bg-near": 350_000, "icon": 11_000, "pet": 100_000}

# The guard is imported from the main checkout (one live copy: games win, Hunter idle >= 10 min, graceful yield). Not edited here.
sys.path.insert(0, os.environ.get("SKYREACH_GUARD_DIR", "C:/Users/Hunter/games/idle-climber/tools"))
sys.path.insert(0, "C:/Users/Hunter/ai/scripts")


def log(msg):
    print(f"{datetime.datetime.now():%H:%M:%S} {msg}", flush=True)


def stop_comfy(reason):
    """Stop ComfyUI the guard's way (interrupt + /free + stop). Never a bare kill: that crashed a game on 2026-11-13."""
    import comfy_client as cc
    import gpu_guard
    if cc.is_up():
        gpu_guard.graceful_yield(reason)


def seed_for(key, cand):
    return zlib.crc32(f"skyreach:{key}:{cand}".encode()) % 2**31


def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def save_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".tmp", "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(path + ".tmp", path)


def pick_of(key):
    return int(load_json(PICKS, {}).get(key, 1))


def raw_path(e):
    """Where a queue entry's raw generation lives (the resume key)."""
    if e["kind"] == "music":  # id "synth/music-title" lands in RAW/music/synth/ (hybrid keeps the flat v0.1 names)
        return f"{RAW}/music/{e['id']}-c{e['candidate']}-{e['duration']}s.wav"
    return f"{RAW}/img/{e['id']}-c{e['candidate']}" + (f"-{e['pose']}" if e.get("pose") else "") + ".png"


def raw_meta(e):
    return {k: e.get(k) for k in ("prompt", "seed", "size", "duration")}


def raw_fresh(e):
    """True if the raw exists and was made from this entry's prompt/seed/size/duration (sidecar <raw>.json, written after each job).
    A raw WITHOUT a sidecar predates the check and counts as fresh. A stale one (the prompt changed) is moved to RAW/_stale and its
    cut-out cache is dropped, so the job reruns and post never ships art that does not match its license-log prompt."""
    p = raw_path(e)
    if not os.path.exists(p):
        return False
    meta = load_json(p + ".json", None)
    if meta is None or meta == raw_meta(e):
        return True
    os.makedirs(f"{RAW}/_stale", exist_ok=True)
    os.replace(p, f"{RAW}/_stale/{time.time_ns()}-{os.path.basename(p)}")
    for f in (p + ".json", f"{RAW}/cut/{os.path.basename(p)}"):
        if os.path.exists(f):
            os.remove(f)
    log(f"stale raw (prompt changed) moved aside: {os.path.basename(p)}")
    return False


def select(entries, smoke):
    """Apply the smoke filter (and its 20 s music) to queue entries; a no-op for the full run."""
    if not smoke:
        return entries
    out = [dict(e) for e in entries if e["id"] in SMOKE and e["candidate"] <= SMOKE[e["id"]]]
    for e in out:
        if e["kind"] == "music":
            e["duration"] = SMOKE_MUSIC_S
    return out


def manifest_upsert(section, key, entry):
    m = load_json(MANIFEST, {"v": 1, "sprites": {}, "backgrounds": {}, "icons": {}, "music": {}})
    m.setdefault(section, {})[key] = entry
    save_json(MANIFEST, m)


def license_upsert(file, model, model_license, toolchain, prompt, seed):
    """One entry per shipped file (replaces the old entry, so reruns never duplicate)."""
    rows = [r for r in load_json(LICENSE_LOG, []) if r["file"] != file]
    rows.append({"file": file, "model": model, "modelLicense": model_license, "commercialOk": True,
                 "toolchain": toolchain, "prompt": prompt, "seed": seed,
                 "date": datetime.date.today().isoformat()})
    save_json(LICENSE_LOG, sorted(rows, key=lambda r: r["file"]))


def save_webp(img, path, q, cap):
    """WebP at quality q, stepping q down by 5 (floor 60) until the file fits `cap` bytes."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    while True:
        img.save(path, "WEBP", quality=q, alpha_quality=q, method=6)
        if os.path.getsize(path) <= cap or q <= 60:
            return q
        q -= 5
