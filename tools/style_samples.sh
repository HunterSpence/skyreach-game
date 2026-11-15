#!/usr/bin/env bash
# Generates 3 candidate art styles (scene + single-character sprite each) with local Qwen-Image-2512 + Lightning.
set -u
OUT="C:/Users/Hunter/games/idle-climber/docs/assets/style-samples"
GEN="python -X utf8 C:/Users/Hunter/ai/scripts/gen_image.py"
HERO="a young sky climber with brass goggles pushed up on silver-white hair, a flowing teal wind cloak with gold trim, light leather climbing gear, holding a glowing crystal ice axe"
BOSS="a towering crystalline golem guardian made of jagged sky-blue crystal plates, a glowing white-blue core in its chest, thin cracks of light across its body"
SCENE="stands on a floating stone ledge of a tall sky tower high above a sea of golden dawn clouds, facing"
declare -A STYLE=(
  [A-painted]="Premium mobile game key art, hand-painted HD 2D fantasy illustration, rich painterly brushwork, dramatic rim lighting, vivid but harmonious colors, clean readable silhouettes"
  [B-3d-chibi]="Premium mobile game key art, stylized 3D rendered chibi characters with big heads and small bodies, soft glossy materials, subsurface scattering, cute but heroic, bright cinematic lighting, high-end mobile RPG look"
  [C-cel]="Premium mobile game key art, bold cel-shaded cartoon style, thick clean outlines, flat vibrant colors with crisp two-tone shading, dynamic pose, energetic action"
)
for k in A-painted B-3d-chibi C-cel; do
  s="${STYLE[$k]}"
  python -X utf8 C:/Users/Hunter/games/idle-climber/tools/gpu_guard.py --wait
  [ -f "$OUT/$k-scene.png" ] || $GEN --prompt "$s. $HERO $SCENE $BOSS. Wide sky, depth, sense of height. No text, no logo, no UI." --width 1080 --height 1440 --seed 1111 --out "$OUT/$k-scene.png"
  python -X utf8 C:/Users/Hunter/games/idle-climber/tools/gpu_guard.py --wait
  [ -f "$OUT/$k-hero.png" ] || $GEN --prompt "$s. Full-body character design sheet of a single character, centered, standing pose, whole body visible head to boots: $HERO. Plain flat light grey background, no shadow on the ground, no text." --width 1024 --height 1024 --seed 2222 --out "$OUT/$k-hero.png"
done
python -X utf8 C:/Users/Hunter/ai/scripts/gen_image.py --stop
echo DONE
