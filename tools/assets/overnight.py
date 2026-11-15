"""The whole overnight asset run in one command: queue -> post -> music -> contact sheets -> manifest -> check.

    node C:/Users/Hunter/games/idle-climber-wt/heavy.mjs assets -- python tools/assets/overnight.py [--smoke]

Logs every line with a timestamp to tools/assets/overnight.log. Resumable: each stage skips finished work (raw files, post-state),
so after a crash or a game pause (gpu_guard blocks inside run_queue) just run the same command again. A failed stage does not
stop the later ones; the exit code is 1 if any stage failed. --smoke = the small GPU proof run (ids in common.SMOKE, 20 s music).
"""
import argparse
import datetime
import os
import subprocess
import sys
import time

import common as C

LOG = f"{C.HERE}/overnight.log"


def say(msg, f):
    line = f"{datetime.datetime.now():%Y-%m-%d %H:%M:%S} {msg}"
    print(line, flush=True)
    f.write(line + "\n")
    f.flush()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--smoke", action="store_true")
    smoke = ap.parse_args().smoke
    py, flag = [sys.executable, "-X", "utf8"], (["--smoke"] if smoke else [])
    stages = [("queue_build", py + [f"{C.HERE}/queue_build.py"]),
              ("run_queue", py + [f"{C.HERE}/run_queue.py"] + flag),
              ("post", py + [f"{C.HERE}/post.py"] + flag),
              ("music", py + [f"{C.HERE}/music.py"] + flag),
              ("contact_sheet", py + [f"{C.HERE}/contact_sheet.py"] + flag),
              ("manifest", py + [f"{C.HERE}/manifest.py"]),
              ("check", ["node", f"{C.HERE}/check.mjs"] + (["--partial"] if smoke else []))]
    results = []
    with open(LOG, "a", encoding="utf-8") as f:
        say(f"=== overnight {'SMOKE ' if smoke else ''}start ===", f)
        for name, cmd in stages:
            t0 = time.time()
            say(f"--- {name} ---", f)
            p = subprocess.Popen(cmd, cwd=C.REPO, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                 encoding="utf-8", errors="replace", env={**os.environ, "PYTHONUNBUFFERED": "1"})
            for line in p.stdout:
                say(f"  {line.rstrip()}", f)
            results.append((name, p.wait(), time.time() - t0))
            say(f"--- {name} rc={results[-1][1]} in {results[-1][2]:.0f}s ---", f)
        say("=== summary: " + ", ".join(f"{n} rc={rc} {s:.0f}s" for n, rc, s in results) + " ===", f)
    sys.exit(1 if any(rc for _, rc, _ in results) else 0)


if __name__ == "__main__":
    main()
