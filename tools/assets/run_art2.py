"""The GPU part of the wave-2 art run (run it INSIDE the GPU lock + heavy slot; see docs/assets/art-direction-v2.md):

    python tools/assets/run_art2.py gen|edit|all [--batch A,D] [--only id,id]     (batch A by default)

queue_build_v2 (re-read picks) -> run_queue.py on queue-v2.json (gen = text-to-image jobs, edit = Qwen-Image-Edit jobs, all = both) ->
BiRefNet-general cut-outs of every raw made (not far backgrounds) -> graceful ComfyUI stop (interrupt + /free + stop, never a kill).
Edit jobs that start from a PICKED candidate (raid frame/heart, pet growth tiers) run only once their source id is in picks.json, so
curate the source first; ally pose edits need no pick (one per unit candidate). Batches: A enemies/raids/HUD icons, D allies + pets +
talent icons, E pet growth edits, B gear icons, C backgrounds. Resumable: finished raws and cut-outs are skipped. Exit 1 if a job
failed 3 times. Set SKYREACH_GUARD_DIR to this repo's tools/ so the guard honours this worktree's tools/.gpu_ok (a daytime override:
it skips the idle wait only, running games still win).
"""
import argparse
import os
import sys

import common as C
import post as P
import queue_build_v2 as V
import run_queue as R

ap = argparse.ArgumentParser()
ap.add_argument("stage", choices=["gen", "edit", "all"])
ap.add_argument("--batch", default="A")
ap.add_argument("--only")
a = ap.parse_args()
q = V.build()
C.save_json(V.QUEUE_V2, q)
C.save_json(V.IDS_V2, V.ids(q))
C.QUEUE = V.QUEUE_V2
picks = C.load_json(C.PICKS, {})
batches = a.batch.split(",")
rc, done, wanted = 0, [], 0
for wf in {"gen": ["qwen_image"], "edit": ["qwen_edit"], "all": ["qwen_image", "qwen_edit"]}[a.stage]:
    mine = [e for e in q if e["workflow"] == wf and e["batch"] in batches and (not a.only or e["id"] in a.only.split(","))
            and (not e.get("ref_id") or e["ref_id"] in picks)]
    ids = list(dict.fromkeys(e["id"] for e in mine))
    C.log(f"art2 {wf} batch {a.batch}: {len(mine)} jobs over {len(ids)} ids")
    wanted += len(mine)
    if not mine:
        continue
    sys.argv = ["run_queue.py", "--only", ",".join(ids)]
    try:
        R.main()
    except SystemExit as ex:
        rc = rc or (ex.code or 0)
    done += [e for e in mine if os.path.exists(C.raw_path(e))]
P.run_rmbg([C.raw_path(e) for e in done if e["kind"] != "bg-far"], "auto")  # far layers are used uncut
C.stop_comfy(f"art2 {a.stage} finished")
C.log(f"art2 {a.stage} batch {a.batch} done: {len(done)}/{wanted} raws, rc={rc}")
sys.exit(rc)
