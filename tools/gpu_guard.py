"""GPU guard: Hunter's games always win the GPU.

  python gpu_guard.py --check            exit 0 = no game running, 1 = a game is running
  python gpu_guard.py --wait             if a game runs: stop ComfyUI (frees VRAM), then block until no game for CLEAR_S
  python gpu_guard.py --wait --then CMD  same, then run CMD (detached-friendly; logs to tools/gpu_guard.log)

A "game" = any running process whose executable lives under a game-library folder (Steam, Epic, Riot, GOG, EA,
Ubisoft, Xbox, Battle.net titles incl. Warcraft III), or the GPU busy above BUSY_PCT while ComfyUI is not running.
"""
import argparse, datetime, os, subprocess, sys, time

GAME_DIRS = ("\\steamapps\\common\\", "\\epic games\\", "\\riot games\\", "\\gog games\\", "\\gog galaxy\\games\\",
             "\\ea games\\", "\\ubisoft game launcher\\games\\", "\\xboxgames\\", "\\warcraft iii\\", "\\world of warcraft\\",
             "\\diablo", "\\overwatch\\", "\\starcraft")
BUSY_PCT, CLEAR_S, POLL_S = 35, 180, 15
# 2026-11-13: an art job holding VRAM + a hard kill at game launch caused nvlddmkm 153 driver resets and an Enshrouded crash.
# So the GPU is ours only when Hunter has been away IDLE_REQ_S, and any keyboard/mouse input makes us yield gracefully.
IDLE_REQ_S, ACTIVE_S = 600, 30
OVERRIDE = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".gpu_ok")  # Hunter-approved daytime run: file exists


def user_idle_seconds():
    import ctypes
    class LASTINPUTINFO(ctypes.Structure):
        _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", ctypes.c_uint)]
    li = LASTINPUTINFO(ctypes.sizeof(LASTINPUTINFO), 0)
    if not ctypes.windll.user32.GetLastInputInfo(ctypes.byref(li)):
        return 0.0
    return ((ctypes.windll.kernel32.GetTickCount() - li.dwTime) & 0xFFFFFFFF) / 1000.0


def graceful_yield(reason):
    """Interrupt the running job and unload models through the API first; a hard kill mid-CUDA upset the driver."""
    import json, urllib.request
    log(f"yield: {reason}")
    for path, body in (("/interrupt", b"{}"), ("/free", json.dumps({"unload_models": True, "free_memory": True}).encode())):
        try:
            urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:8188" + path, data=body,
                                   headers={"Content-Type": "application/json"}), timeout=5).read()
        except Exception as e:
            log(f"  {path} failed: {e}")
    time.sleep(4)
    subprocess.run(COMFY_STOP, capture_output=True)


def gpu_allowed():
    """(ok, why-not). Games always win; Hunter at the keyboard wins unless he dropped the .gpu_ok override."""
    games = game_processes()
    if games:
        return False, f"game {games[:2]}"
    if not os.path.exists(OVERRIDE) and user_idle_seconds() < IDLE_REQ_S:
        return False, "Hunter is active"
    if not comfy_running() and gpu_util() > BUSY_PCT:
        return False, "GPU busy with something else"
    return True, ""
LOG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "gpu_guard.log")
COMFY_STOP = [sys.executable, "-X", "utf8", r"C:\Users\Hunter\ai\scripts\gen_image.py", "--stop"]


def log(msg):
    line = f"{datetime.datetime.now():%Y-%m-%d %H:%M:%S} {msg}"
    print(line, flush=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(line + "\n")


def _ps(cmd):
    return subprocess.run(["powershell", "-NoProfile", "-Command", cmd], capture_output=True, text=True, timeout=60).stdout


def game_processes():
    paths = _ps("Get-Process | Where-Object Path | Select-Object -ExpandProperty Path").splitlines()
    return sorted({p.strip() for p in paths if any(d in p.lower() for d in GAME_DIRS)})


def comfy_running():
    return "ComfyUI" in _ps("Get-CimInstance Win32_Process -Filter \"Name='python.exe'\" | Select-Object -ExpandProperty CommandLine")


def gpu_util():
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=20).stdout
        return int(out.split()[0])
    except Exception:
        return 0


def game_running():
    games = game_processes()
    if games:
        return games
    if not comfy_running() and gpu_util() > BUSY_PCT:
        return ["<gpu busy with something other than our jobs>"]
    return []


def wait_clear():
    ok, why = gpu_allowed()
    if ok:
        return
    log(f"waiting for the GPU: {why}")
    if comfy_running():
        graceful_yield(why)
    clear_since = None
    while True:
        time.sleep(POLL_S)  # shortcut: polls every 15 s; fine for a human-scale wait
        if not gpu_allowed()[0]:
            clear_since = None
            continue
        clear_since = clear_since or time.time()
        if time.time() - clear_since >= CLEAR_S:
            log(f"no game for {CLEAR_S}s -> resuming")
            return


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--watchdog", action="store_true", help="loop forever: stop ComfyUI within ~10 s of any game starting")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--wait", action="store_true")
    ap.add_argument("--then", nargs=argparse.REMAINDER, help="command + args to run after the wait (no shell)")
    a = ap.parse_args()
    if a.watchdog:
        log("watchdog started (yields on any game or on keyboard/mouse input)")
        while True:
            if comfy_running():
                games = game_processes()
                active = not os.path.exists(OVERRIDE) and user_idle_seconds() < ACTIVE_S
                if games or active:
                    graceful_yield(f"game {games[:2]}" if games else "Hunter is at the PC")
            time.sleep(3)
    if a.check:
        ok, why = gpu_allowed()
        print("CLEAR" if ok else f"BLOCKED: {why}", f"(user idle {user_idle_seconds():.0f}s)")
        sys.exit(0 if ok else 1)
    if a.wait:
        wait_clear()
        if a.then:
            log(f"running: {a.then}")
            sys.exit(subprocess.run(a.then).returncode)
