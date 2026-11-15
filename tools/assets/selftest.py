"""Assert-based self-check of the pipeline's pure logic (no GPU, no ComfyUI): python tools/assets/selftest.py"""
import json
import os
import subprocess
import sys
import tempfile
import wave

import numpy as np
from PIL import Image

import common as C
import music
import post
import queue_build


def test_tileable():
    rng = np.random.default_rng(1)
    base = Image.fromarray(rng.integers(0, 255, (64, 512, 4), dtype=np.uint8), "RGBA")
    t = np.asarray(post.tileable(base), dtype=float)
    b = np.asarray(base, dtype=float)
    assert t.shape == b.shape
    pm = lambda x: np.concatenate([x[..., :3] * x[..., 3:] / 255, x[..., 3:]], -1)  # RGB at alpha ~0 is meaningless: compare premultiplied
    assert np.abs(pm(t)[:, -1] - pm(b)[:, 0]).max() <= 3, "right edge must meet the left edge"
    assert np.abs(pm(t)[:, : 512 - 64] - pm(b)[:, : 512 - 64]).max() <= 1, "only the last 64 columns may change"


def test_compose():
    for feet, S in ((True, 192), (False, 288)):
        f = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
        f.paste((200, 50, 50, 255), (300, 100, 600, 900))  # 300 x 800 figure, off-centre
        strip = post.compose([f, f, f], S, feet)
        assert strip.size == (3 * S, S)
        for i in range(3):
            x0, y0, x1, y1 = strip.crop((i * S, 0, (i + 1) * S, S)).getchannel("A").getbbox()
            assert abs((x0 + x1) / 2 - S / 2) <= 1, "centred horizontally"
            assert feet and abs(y1 - round(0.95 * S)) <= 1 or not feet and abs((y0 + y1) / 2 - S / 2) <= 1, "anchor"
            assert x0 >= 0.04 * S - 2 and y0 >= 0.04 * S - 2 and x1 <= 0.96 * S + 2, "4% padding"


def test_loop():
    rate = 48000
    n = rate * 10
    x = (np.sin(2 * np.pi * 220 * np.arange(n) / rate) * 20000).astype("<i2")
    with tempfile.TemporaryDirectory() as d:
        src, dst = f"{d}/a.wav", f"{d}/b.wav"
        with wave.open(src, "wb") as w:
            w.setnchannels(1), w.setsampwidth(2), w.setframerate(rate), w.writeframes(x.tobytes())
        assert abs(music.loop_wav(src, dst) - 8.0) < 1e-6
        with wave.open(dst) as w:
            y = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(int)
    assert len(y) == rate * 8
    assert abs(y[0] - y[-1]) <= 20000 * 2 * np.pi * 220 / rate * 1.5, "loop point step no bigger than a normal sample step"


def test_queue():
    q = queue_build.build()
    ids = {(e["id"], e["candidate"], e.get("pose")) for e in q}
    assert len(ids) == len(q), "queue entries are unique"
    base = [e for e in q if e["kind"] != "pose"]
    assert len({e["seed"] for e in base}) == len(base), "every id/candidate has its own seed"
    assert not any(k in json.dumps(q).lower() for k in ("bria", "mmaudio", "tangoflux", "yue"))


def test_ground_geometry():
    f = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    f.paste((200, 50, 50, 255), (300, 100, 600, 900))
    strip = post.compose([f], 288, True)
    assert abs(post.feet_y(strip, 288) - 0.95) < 0.01, "ground sprite: feet anchor from the alpha"
    near = Image.new("RGBA", (1024, 512), (0, 0, 0, 0))
    near.paste((90, 90, 90, 255), (0, 300, 1024, 512))
    near.paste((90, 90, 90, 255), (400, 200, 500, 300))      # a post standing above the walkway must not move groundY
    assert abs(post.ground_y(near) - 300 / 512) < 0.01, "groundY = median first opaque row in the middle 60%"
    near.paste((40, 40, 40, 255), (0, 90, 1024, 94))          # a 4 px rail/line across the top is not the floor
    assert abs(post.ground_y(near) - 300 / 512) < 0.01, "thin lines above the walkway are ignored"
    mid = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    mid.paste((10, 120, 10, 255), (100, 300, 900, 800))       # a tall range that floats mid-layer
    out = post.alpha_bbox(post.fit_mid(mid))
    assert out[3] == 1024, "mid scenery rests on the layer's bottom edge (the horizon)"
    assert out[3] - out[1] <= 0.55 * 1024 + 1 and out[0] == 100 and out[2] == 900, "mid is squashed vertically only; x untouched"


def test_raw_staleness():
    old_raw = C.RAW
    with tempfile.TemporaryDirectory() as d:
        C.RAW = d
        try:
            e = {"id": "x", "kind": "icon", "candidate": 1, "prompt": "a", "seed": 1, "size": [8, 8]}
            os.makedirs(f"{d}/img"), os.makedirs(f"{d}/cut")
            Image.new("RGB", (8, 8)).save(C.raw_path(e)), Image.new("RGBA", (8, 8)).save(f"{d}/cut/x-c1.png")
            assert C.raw_fresh(e), "legacy raw (no sidecar) is fresh"
            C.save_json(C.raw_path(e) + ".json", C.raw_meta(e))
            assert C.raw_fresh(e), "matching sidecar is fresh"
            assert not C.raw_fresh({**e, "prompt": "b"}) and not os.path.exists(C.raw_path(e)), "changed prompt: raw moved aside"
            assert not os.path.exists(f"{d}/cut/x-c1.png"), "stale cut-out dropped"
        finally:
            C.RAW = old_raw


def test_post_never_sees_music():
    q = queue_build.build()
    got = post.items(q)
    assert not any(kind in ("music", "pose") for _, kind, _, _ in got), "post.py handles images only (music.py owns music)"
    assert {k for k, kind, _, _ in got if kind == "unit"} == set(C.UNITS)


def test_check_fails_on_bad_manifest():
    with tempfile.TemporaryDirectory() as d:
        os.makedirs(f"{d}/game/public/assets"), os.makedirs(f"{d}/docs/assets")
        json.dump({"v": 1, "sprites": {"climber": {"file": "sprites/climber.webp", "w": 192, "h": 192, "anchor": [0.5, 0.95],
                   "scale": 0.5, "flash": "#ffffff"}}, "backgrounds": {}, "icons": {}, "music": {}},
                  open(f"{d}/game/public/assets/manifest.json", "w"))
        open(f"{d}/docs/assets/license-log.json", "w").write("[]")
        r = subprocess.run(["node", f"{C.HERE}/check.mjs", "--partial", "--root", d], capture_output=True, text=True)
        assert r.returncode == 1 and "file missing" in r.stderr, r.stderr


if __name__ == "__main__":
    for name, fn in sorted(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
