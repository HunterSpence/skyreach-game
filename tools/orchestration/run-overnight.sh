#!/usr/bin/env bash
# Overnight art + music run for Skyreach. Waits for Hunter to be away (idle >= 10 min, no game), runs the smoke test,
# and only if the smoke passes its own checks runs the full resumable batch. Every GPU job re-checks the guard and yields.
set -u
cd C:/Users/Hunter/games/idle-climber-wt/slice-d || exit 1
LOG=C:/Users/Hunter/games/idle-climber-wt/run-overnight.log
G=C:/Users/Hunter/games/idle-climber/tools/gpu_guard.py
H=C:/Users/Hunter/games/idle-climber-wt/heavy.mjs
echo "$(date '+%F %T') waiting for the GPU (Hunter away 10 min, no game)" >> $LOG
python -X utf8 $G --wait >> $LOG 2>&1
echo "$(date '+%F %T') smoke start" >> $LOG
if node $H assets -- python -X utf8 tools/assets/overnight.py --smoke >> $LOG 2>&1; then
  echo "$(date '+%F %T') smoke PASSED -> full run" >> $LOG
  node $H assets -- python -X utf8 tools/assets/overnight.py >> $LOG 2>&1
  echo "$(date '+%F %T') full run exit=$?" >> $LOG
else
  echo "$(date '+%F %T') smoke FAILED (exit $?) -> full run NOT started" >> $LOG
fi
python -X utf8 C:/Users/Hunter/ai/scripts/gen_image.py --stop >> $LOG 2>&1
echo "$(date '+%F %T') done, GPU released" >> $LOG
