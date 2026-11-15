"""ACE-Step WAVs -> seamless AAC-LC 128 kb/s .m4a loops + manifest + license-log entries.

    python tools/assets/music.py [--smoke]
    python tools/assets/music.py --classic     # one-off v0.2 migration: the v0.1 set moves to music/classic/ (kept as shipped)

Per candidate: crossfade the last 2 s into the start (equal power) so the file loops seamlessly -> ONE static gain to -14 LUFS
(measured with ffmpeg ebur128; no level step at the loop point) -> if that gain would push the true peak over -2 dBFS, a lookahead
limiter that WRAPS around the loop (no state seam) -> AAC; the encoded file is re-measured: integrated within 0.5 LU of -14 and true
peak <= -1.0 dBTP, else the ceiling is lowered and it is redone. (ffmpeg's linear loudnorm silently falls back to dynamic mode for
peaky loops, and dynamic mode leaves a level step at the seam, so it is not used.) Needs scipy (installed with the pipeline).
Every candidate is encoded to RAW/music-loops/<style>/ for listening; the PICKED one ships as
game/public/assets/music/<style>/<id>.m4a with loopStart = encoder priming (ffprobe initial_padding / rate) and loopEnd = ffprobe duration,
gain 0.8. Styles (queue field `style`, id "<style>/music-x" for the alternates): hybrid (default; also the manifest `music` block),
synth, metal -> manifest `musicStyles.<style>`; classic = the v0.1 set (--classic).
shortcut: a browser that ALSO trims the priming (edit list) starts the loop ~21 ms late; verify on Safari + Chromium in the device lane.
"""
import argparse
import json
import math
import os
import shutil
import subprocess
import re
import sys
import wave

import numpy as np
from scipy.io import wavfile
from scipy.ndimage import minimum_filter1d, uniform_filter1d
from scipy.signal import resample_poly

import common as C

STATE = f"{C.RAW}/music-state.json"
TARGET_I, CEIL_DB, TP_MAX = -14.0, -2.0, -1.0  # LUFS target; pre-AAC true-peak ceiling (AAC overshoots ~+1 dB); shipped limit
STYLES = ("hybrid", "synth", "metal", "classic")


def loop_wav(src, dst, xfade_s=C.XFADE_S):
    """Write dst = src minus its last xfade_s, whose first xfade_s are crossfaded with src's tail. Returns seconds."""
    with wave.open(src) as w:
        ch, rate, n = w.getnchannels(), w.getframerate(), w.getnframes()
        x = np.frombuffer(w.readframes(n), "<i2").reshape(-1, ch).astype(np.float32)
    k = int(xfade_s * rate)
    assert len(x) > 4 * k, "clip too short to loop"
    out = x[: len(x) - k].copy()
    t = np.linspace(0, 1, k, dtype=np.float32)[:, None] * (np.pi / 2)
    out[:k] = x[:k] * np.sin(t) + x[-k:] * np.cos(t)  # out[-1] -> out[0] continues x[n-k-1] -> x[n-k]
    with wave.open(dst, "wb") as w:
        w.setnchannels(ch)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(np.clip(out, -32768, 32767).astype("<i2").tobytes())
    return len(out) / rate


def ffmpeg(*a):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-y", *a], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(f"ffmpeg failed: {r.stderr[-600:]}")
    return r.stderr


def measure(path):
    """(integrated LUFS, true peak dBTP) of an audio file, ffmpeg ebur128."""
    err = ffmpeg("-i", path, "-af", "ebur128=peak=true", "-f", "null", "-")
    s = err[err.rindex("Summary:"):]
    return float(re.search(r"I:\s+(-?[\d.]+) LUFS", s).group(1)), float(re.search(r"Peak:\s+(-?[\d.]+) dBFS", s).group(1))


def true_peak(x):
    """Per-sample true-peak estimate of float (n, ch): the max over 4x-oversampled sub-samples and channels."""
    return np.abs(resample_poly(x, 4, 1, axis=0)).max(axis=1).reshape(-1, 4).max(axis=1)


def limit(x, rate, ceil_db):
    """Lookahead peak limiter (5 ms) on a CIRCULAR signal: gain = min over the window, then smoothed, so gain <= what each peak needs."""
    need = np.minimum(1.0, 10 ** (ceil_db / 20) / np.maximum(true_peak(x), 1e-9))
    n = int(0.005 * rate)
    g = uniform_filter1d(uniform_filter1d(minimum_filter1d(need, 2 * n + 1, mode="wrap"), n + 1, mode="wrap"), n + 1, mode="wrap")
    return (x * g[:, None]).astype(np.float32)


def encode(wav, m4a):
    """loop WAV -> -14 LUFS / <= -1 dBTP AAC. Returns (LUFS, dBTP) of the encoded file."""
    rate, raw = wavfile.read(wav)
    x = raw.astype(np.float32) / 32768
    tmp, gain, ceil, aim = wav[:-4] + ".f32.wav", TARGET_I - measure(wav)[0], CEIL_DB, TARGET_I
    try:
        for _ in range(10):
            y = x * np.float32(10 ** (gain / 20))
            if 20 * np.log10(max(true_peak(y).max(), 1e-9)) > ceil:
                y = limit(y, rate, ceil)
            wavfile.write(tmp, rate, y)
            lufs, _ = measure(tmp)
            if abs(aim - lufs) > 0.15:  # the limiter ate some loudness (or the ceiling moved): correct the one static gain and go again
                gain += aim - lufs
                continue
            # aac_mf (Windows Media Foundation AAC-LC): ffmpeg's native "aac" overshot erratically on loud loops (+0.9 to +4 dBTP from a
            # -2.5 ceiling, 4-sample spikes, even with PNS/TNS off); aac_mf stays within +0.6..+1.1 dB and its output is already delay-
            # compensated (no priming frame: loopStart 0). shortcut: Windows-only; on another OS re-measure with the encoder you use.
            ffmpeg("-i", tmp, "-ar", "48000", "-c:a", "aac_mf", "-b:a", "128k", "-movflags", "+faststart", m4a)
            lufs, tp = measure(m4a)
            if tp <= TP_MAX and abs(lufs - TARGET_I) <= 0.25:
                return lufs, tp
            if tp > TP_MAX:
                ceil -= tp - TP_MAX + 0.1  # the AAC pass overshot: lower the ceiling
            aim += TARGET_I - lufs         # the AAC pass changed the loudness: aim the float loop off by the same amount
            gain += TARGET_I - lufs
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    raise RuntimeError(f"cannot reach {TARGET_I} LUFS with true peak <= {TP_MAX} dBTP for {os.path.basename(m4a)}")


def probe(m4a):
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
                        "stream=codec_name,sample_rate,initial_padding:format=duration", "-of", "json", m4a],
                       capture_output=True, text=True, check=True)
    j = json.loads(r.stdout)
    s = j["streams"][0]
    assert s["codec_name"] == "aac" and s["sample_rate"] == "48000", s
    return int(s.get("initial_padding", 1024)) / int(s["sample_rate"]), float(j["format"]["duration"])


def ship_entry(style, base, entry):
    """manifest: musicStyles.<style>.<id>; the default style (hybrid) is ALSO the flat `music` block old code reads."""
    m = C.load_json(C.MANIFEST, {"v": 1, "sprites": {}, "backgrounds": {}, "icons": {}, "music": {}})
    m.setdefault("musicStyles", {}).setdefault(style, {})[base] = entry
    if style == "hybrid":
        m.setdefault("music", {})[base] = entry
    m["musicStyles"] = {s: dict(sorted(m["musicStyles"][s].items())) for s in STYLES if s in m["musicStyles"]}
    C.save_json(C.MANIFEST, m)


def classic():
    """One-off: the v0.1 set (manifest `music` entries at music/<id>.m4a) moves to music/classic/ unchanged, with its license rows."""
    m = C.load_json(C.MANIFEST, {})
    os.makedirs(f"{C.ASSETS}/music/classic", exist_ok=True)
    rows = {r["file"]: r for r in C.load_json(C.LICENSE_LOG, [])}
    for base, e in sorted(m.get("music", {}).items()):
        old, new = e["file"], f"music/classic/{base}.m4a"
        if old == new or not os.path.exists(f"{C.ASSETS}/{old}"):
            continue
        shutil.move(f"{C.ASSETS}/{old}", f"{C.ASSETS}/{new}")
        if old in rows:
            rows[new] = {**rows.pop(old), "file": new}
        ship_entry("classic", base, {**e, "file": new})
        C.manifest_upsert("music", base, {**e, "file": new})  # the default block stays valid (v0.1 tracks) until the hybrid picks replace it
        C.log(f"classic: {old} -> {new}")
    C.save_json(C.LICENSE_LOG, sorted(rows.values(), key=lambda r: r["file"]))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--smoke", action="store_true")
    ap.add_argument("--classic", action="store_true")
    a = ap.parse_args()
    if a.classic:
        return classic()
    entries = [e for e in C.select(json.load(open(C.QUEUE, encoding="utf-8")), a.smoke) if e["kind"] == "music"]
    state, failed = C.load_json(STATE, {}), []
    for e in entries:
        wav = C.raw_path(e)
        if not os.path.exists(wav):
            continue
        style, base = e.get("style", "hybrid"), e["id"].split("/")[-1]
        key = f"{style}/{base}-c{e['candidate']}"
        os.makedirs(f"{C.RAW}/music-loops/{style}", exist_ok=True)
        loop, m4a = f"{C.RAW}/music-loops/{key}.wav", f"{C.RAW}/music-loops/{key}.m4a"
        s = [os.stat(wav).st_mtime_ns, 3]  # 3 = the -14 LUFS chain (1 = v0.1's -16 loudnorm): bumping it re-encodes every candidate
        try:
            if state.get(key) != s or not os.path.exists(m4a):
                secs = loop_wav(wav, loop)
                lufs, tp = encode(loop, m4a)
                os.remove(loop)
                state[key] = s
                C.save_json(STATE, state)
                C.log(f"music {key}: loop {secs:.1f}s -> {os.path.getsize(m4a) / 1e6:.2f} MB, {lufs:.1f} LUFS, {tp:.1f} dBTP")
            if e["candidate"] != C.pick_of(e["id"]):
                continue
            rel = f"music/{style}/{base}.m4a"
            os.makedirs(f"{C.ASSETS}/music/{style}", exist_ok=True)
            shutil.copyfile(m4a, f"{C.ASSETS}/{rel}")
            priming, dur = probe(f"{C.ASSETS}/{rel}")
            with wave.open(wav) as w:  # the loop's own length; the AAC file carries a few ms of frame padding after it
                loop_s = w.getnframes() / w.getframerate() - C.XFADE_S
            ship_entry(style, base, {"file": rel, "loopStart": round(priming, 4), "loopEnd": min(math.floor(dur * 1000), math.floor(loop_s * 1000)) / 1000, "gain": C.MUSIC_GAIN})
            C.license_upsert(rel, "ACE-Step 1.5 turbo 2B (Qwen3 0.6B + 1.7B text encoders)",
                             "MIT (ACE-Step 1.5); Apache-2.0 (Qwen3 text encoders)",
                             "ComfyUI headless (local) -> ACE-Step 1.5 turbo 2B, 8 steps -> 2 s crossfade loop -> static gain to -14 LUFS "
                             "(limiter only if needed, true peak <= -1 dBTP) 48 kHz -> AAC-LC 128 kb/s .m4a",
                             f"{e['prompt']} (style {style}, bpm {e['bpm']}, {e['keyscale']}, {e['duration']} s, lyrics [Instrumental])", e["seed"])
        except Exception as ex:
            C.log(f"music {key} FAILED: {ex}")
            failed.append(key)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
