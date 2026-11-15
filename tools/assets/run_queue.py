"""Run queue.json through local ComfyUI (C:/Users/Hunter/ai/scripts/comfy_client.py). Resumable, one GPU job at a time.

    python tools/assets/run_queue.py [--smoke] [--only id,id]

Batched by model (qwen_image -> qwen_edit -> ace15_turbo_2b) so weights load once per batch. A job whose raw output exists is
skipped. gpu_guard.wait_clear() runs before EVERY job (Hunter's games win the GPU; it stops ComfyUI, we restart it after).
An interrupted job (Hunter back at the PC, a game) is not done and not a failure: it reruns after wait_clear().
Exit 1 if any job failed 3 times (rerun to retry them). Wan 2.2 (optional) is not wired in.
"""
import argparse
import copy
import json
import os
import sys
import time
import urllib.parse
import uuid

import common as C  # first: puts ai/scripts and tools/ on sys.path
import comfy_client as cc
import gpu_guard

ORDER = ["qwen_image", "qwen_edit", "ace15_turbo_2b"]


def wf_json(name):
    return json.load(open(f"{C.WF}/{name}", encoding="utf-8"))


def build(e):
    """API-format workflow patched for one queue entry (node ids as in the workflow files)."""
    tag = os.path.basename(C.raw_path(e))[:-4]
    if e["workflow"] == "qwen_image":
        wf, (w, h) = wf_json("qwen_image_api.json"), e["size"]
        wf["5"]["inputs"]["text"], wf["6"]["inputs"]["text"] = e["prompt"], e["negative"]
        wf["8"]["inputs"].update(width=w, height=h)
        wf["9"]["inputs"]["seed"] = e["seed"]
        wf["11"]["inputs"].update(width=w, height=h)
        wf["12"]["inputs"]["filename_prefix"] = f"skyreach/img/{tag}"
    elif e["workflow"] == "qwen_edit":
        wf = wf_json("qwen_edit_api.json")
        ref = {"id": e["ref_id"], "candidate": e["ref_candidate"], "kind": "unit"} if e.get("ref_id") else {**e, "pose": None}
        wf["10"]["inputs"]["image"] = cc.upload_image(C.raw_path(ref))  # the unit candidate it edits (class looks: the picked Climber)
        wf["20"]["inputs"]["prompt"], wf["21"]["inputs"]["prompt"] = e["prompt"], e["negative"]
        wf["31"]["inputs"]["seed"] = e["seed"]
        wf["33"]["inputs"]["filename_prefix"] = f"skyreach/img/{tag}"
    else:
        wf = wf_json("ace15_turbo_2b_music_api.json")
        t = wf["94"]["inputs"]
        t.update(tags=e["prompt"], lyrics="[Instrumental]", bpm=e["bpm"], keyscale=e["keyscale"], timesignature="4",
                 seed=e["seed"], duration=float(e["duration"]))
        wf["3"]["inputs"]["seed"], wf["98"]["inputs"]["seconds"] = e["seed"], float(e["duration"])
        wf["107"]["inputs"]["filename_prefix"] = f"skyreach/music/{tag}"
    return wf


def run_audio(wf, out, timeout=3600):
    """comfy_client.run only collects images/videos; SkyreachSaveWav reports under 'audio'."""
    t0 = time.time()
    body = json.dumps({"prompt": wf, "client_id": uuid.uuid4().hex}).encode()
    pid = json.loads(cc._req("/prompt", body, {"Content-Type": "application/json"}))["prompt_id"]
    while True:
        h = cc.get_json(f"/history/{pid}").get(pid, {})
        st = h.get("status", {})
        if st.get("completed") or st.get("status_str") in ("success", "error"):
            break
        if time.time() - t0 > timeout:
            raise TimeoutError(f"job {pid} not finished after {timeout}s")
        time.sleep(3)
    files = [f for o in h.get("outputs", {}).values() for f in o.get("audio", [])]
    if st.get("status_str") != "success" or not files:
        raise RuntimeError(f"audio job {pid} failed: {json.dumps(st.get('messages', []))[-1500:]}")
    q = urllib.parse.urlencode({"filename": files[-1]["filename"], "subfolder": files[-1].get("subfolder", ""), "type": "output"})
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "wb") as f:
        f.write(cc._req(f"/view?{q}", timeout=300))
    return time.time() - t0


NODES = ("SkyreachSaveWav", "SkyreachLoadImage")  # PyAV-free custom nodes (comfy_nodes/skyreach_save_wav.py)


def ensure_nodes():
    """The Skyreach custom nodes load only at ComfyUI start: restart once (gracefully) if a running server lacks one."""
    missing = [n for n in NODES if n not in cc.get_json(f"/object_info/{n}")]
    if missing:
        C.log(f"{missing} not loaded -> restarting ComfyUI once")
        C.stop_comfy("restart to load the Skyreach custom nodes")
        time.sleep(3)
        cc.start()
        missing = [n for n in NODES if n not in cc.get_json(f"/object_info/{n}")]
        if missing:
            raise RuntimeError(f"{missing} still missing after restart: install tools/assets/comfy_nodes/skyreach_save_wav.py as custom_nodes/skyreach_save_wav/__init__.py")


def run_job(e):
    out = C.raw_path(e)
    if e["kind"] == "pose" and not os.path.exists(C.raw_path({**e, "pose": None})):
        raise RuntimeError("source unit image missing")
    fails = 0
    while fails < 3:  # a yield to Hunter or a game is not a failure: wait_clear() blocks, then the job reruns
        try:
            gpu_guard.wait_clear()
            cc.start()
            ensure_nodes()
            wf = build(e)
            secs = (run_audio if e["workflow"] == "ace15_turbo_2b" else cc.run)(wf, out + ".part")
            os.replace(out + ".part", out)
            C.save_json(out + ".json", C.raw_meta(e))
            return secs
        except Exception as ex:  # interrupted/stopped by the guard, or a real failure
            interrupted = not gpu_guard.gpu_allowed()[0]
            C.log(f"  {'interrupted by the guard' if interrupted else 'FAILED'}: {str(ex)[:300]}")
            fails += not interrupted
            time.sleep(5)
    raise RuntimeError("3 attempts failed")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--smoke", action="store_true")
    ap.add_argument("--only", help="comma-separated ids")
    a = ap.parse_args()
    entries = C.select(json.load(open(C.QUEUE, encoding="utf-8")), a.smoke)
    if a.only:
        entries = [e for e in entries if e["id"] in a.only.split(",")]
    failed, t_all = [], time.time()
    for wfname in ORDER:
        jobs = [e for e in entries if e["workflow"] == wfname and not C.raw_fresh(e)]
        C.log(f"== {wfname}: {len(jobs)} to run, {sum(e['workflow'] == wfname for e in entries) - len(jobs)} already done")
        t_batch = time.time()
        for n, e in enumerate(jobs, 1):
            name = os.path.basename(C.raw_path(e))
            try:
                C.log(f"[{n}/{len(jobs)}] {name} done in {run_job(copy.deepcopy(e)):.0f}s")
            except Exception as ex:
                C.log(f"[{n}/{len(jobs)}] {name} FAILED: {ex}")
                failed.append(name)
        if jobs:
            C.log(f"== {wfname} batch: {time.time() - t_batch:.0f}s")
    C.log(f"run_queue finished in {time.time() - t_all:.0f}s, {len(failed)} failed {failed}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
