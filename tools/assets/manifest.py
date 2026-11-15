"""Finalize game/public/assets/manifest.json: drop entries whose files are gone, fix key order, validate picks.json.

    python tools/assets/manifest.py

post.py and music.py upsert each entry as they ship it (from picks.json), so this only normalizes. Exit 1 on a bad picks.json key.
"""
import json
import os
import sys

import common as C

ids = {e["id"] for e in json.load(open(C.QUEUE, encoding="utf-8"))}
ids |= {e["id"] for e in C.load_json(f"{C.HERE}/queue-v2.json", [])}  # wave-2 art (queue_build_v2.py)
bad = [k for k in C.load_json(C.PICKS, {}) if k not in ids]
m = C.load_json(C.MANIFEST, {})
out = {"v": 1}
for sec in ("sprites", "backgrounds", "icons", "music"):
    out[sec] = {}
    for k, v in sorted(m.get(sec, {}).items()):
        files = [l["file"] for l in v["layers"]] if sec == "backgrounds" else [v["file"]]
        if all(os.path.exists(f"{C.ASSETS}/{f}") for f in files):
            out[sec][k] = v
        else:
            C.log(f"manifest: dropped {sec}.{k} (file missing)")
if m.get("musicStyles"):  # v0.2 soundtrack styles: keep them (the default style is also the flat `music` block above)
    out["musicStyles"] = {s: {k: v for k, v in sorted(b.items()) if os.path.exists(f"{C.ASSETS}/{v['file']}")} for s, b in m["musicStyles"].items()}
C.save_json(C.MANIFEST, out)
C.log("manifest: " + ", ".join(f"{s} {len(out[s])}" for s in ("sprites", "backgrounds", "icons", "music")))
if bad:
    sys.exit(f"picks.json has unknown ids: {bad}")
