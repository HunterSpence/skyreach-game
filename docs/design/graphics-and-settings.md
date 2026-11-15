# Graphics + settings spec (Hunter, 2026-11-13: "add graphics settings… good graphics stuff and whatever else you can think of")

Research: LOW pass, 2026-11-13. Sources are inline. Phaser 4.2.1 built-ins were checked in `node_modules/phaser/skills/`:
Bloom (`Phaser.Actions.AddEffectBloom` / ParallelFilters), Glow, Vignette, ColorMatrix, GradientMap, Shadow, Displacement,
TiltShift, Bokeh, and Lights (`sprite.setLighting(true)`). Filters are WebGL only and each costs draw calls ("use sparingly";
camera/external filters are full-screen). That is why every heavy effect is a setting and Auto adapts.

## Platform facts that shape it
- **60 Hz.** iPhone Safari and Home Screen web apps render at 60 Hz by default. 120 Hz needs the user's own Safari feature flag
  ("Prefer Page Rendering Updates near 60fps" off) (MacRumors 2026-05-05; WebKit bugs 294338, 272226). We measure rAF and never assume.
- **Low Power Mode** throttles rAF and CSS animations to 30 fps (WebKit bug 168837). There's no battery or thermal API, so
  measured cadence is the only signal.
- **Flashing:** ≤ 3 flashes per second over ≥ ~20-25% of the screen is the hard limit, and saturated red counts lower
  (Xbox XAG 118, GAG).
- **Motion:** camera shake, bobbing and slow-mo need an off switch or a 0-100% slider (Xbox XAG 117). `prefers-reduced-motion` is
  Baseline and follows iOS Settings.

## Settings (Menu → Settings sheet; stored in the app's own localStorage key, not GameState; applied live, no reload)
| Group | Setting | Values | Default |
|---|---|---|---|
| Display | Quality preset | Auto · High · Balanced · Battery Saver · Custom | **Auto** (any manual change flips to Custom) |
| Display | Render resolution | Auto (adaptive) · Sharp 2× · Standard 1.5× · Light 1× | Auto |
| Display | Frame rate | 60 · 30 (+ a "120 Hz available" line only when measured rAF > 100 Hz, with how to unlock it) | 60 |
| Effects | Glow & bloom | Off · Low · High | Low |
| Effects | Dynamic lighting | On · Off (glowing cores and abilities light the crew) | On in High, Off otherwise |
| Effects | Particles | Low · Medium · High (maxAlive 80 / 180 / 300) | Medium |
| Effects | Weather & ambience | On · Off | On |
| Effects | Parallax | On · Off | On |
| Effects | Damage numbers | All · Crits only · Off (gold floaters always stay) | All |
| Effects | Screen shake | 0-100% slider | 100% (0% under reduced motion) |
| Accessibility | Reduce motion | On · Off: no shake, slow-mo, hit-stop or parallax drift; pops become fades | follows `prefers-reduced-motion` |
| Accessibility | Reduce flashing | On · Off: no full-screen or impact flashes, no lightning flashes | Off (flashes are designed under the limits regardless) |
| Accessibility | Colour-blind safe | On · Off: HP, timer and crit states get shape or pattern cues, never colour alone | Off |
| Accessibility | Text size | S · M · L | M |
| Performance | Battery saver | On · Off = 30 fps, Light 1×, particles Low, glow Off, lighting Off, weather Off | Off; a toast suggests it after 10 s of measured ~30 Hz |
| Performance | Show FPS | On · Off (the `?perf=1` overlay) | Off |

## Preset table (exact values; tests assert them)
| Preset | Resolution | FPS | Glow | Lighting | Particles | Weather | Parallax |
|---|---|---|---|---|---|---|---|
| Auto | adaptive (≤ dprCap) | 60 | Low (drops to Off when render scale ≤ 1.25) | Off | Medium | On | On |
| High | Sharp 2× fixed | 60 | High | On | High | On | On |
| Balanced | Standard 1.5× | 60 | Low | Off | Medium | On | On |
| Battery Saver | Light 1× | 30 | Off | Off | Low | Off | On |

## Visual upgrades (every one toggleable through the table above)
1. **Glow and bloom** on crystal cores, ability bursts, crits and Guardian cores (High = bloom; Low = per-object glow only).
2. **Per-band colour grade + soft vignette** (ColorMatrix/GradientMap), so each sky band has a mood: warm dawn, cool cloud,
   steel storm, green-pink aurora, amber orbit, violet star.
3. **Dynamic lighting** (High): the Sentinel's core and active abilities emit light that tints the crew and Climber (`setLighting`).
4. **Weather and ambience per band:**
   - meadow: pollen + fireflies
   - cloud: drifting mist + light rays
   - storm: rain + distant lightning (flash-safe: ≤ 1 flash/s, < 20% screen, never red)
   - aurora: shimmering curtains + snow
   - orbit: tiny satellites + meteor streaks
   - star: shooting stars + twinkle
5. **Hit-stop** (40-70 ms) on crits and kills, **impact frames** (a 1-frame white silhouette, sprite-sized only), and a camera
   punch-zoom on a Guardian kill. All off under reduce motion or reduce flashing as appropriate.
6. **Band transition:** a short camera "rise" pan plus a crossfade when the band changes, so climbing feels like rising.
7. **Number styling:** damage and crit numbers get a gradient fill with an outline (DOM/CSS), crisp at any DPR.
8. **Low Power Mode detection:** after 10 s of measured ~30 Hz, a toast suggests Battery Saver once per session. It never forces it.

## Extra quality-of-life ("whatever else you can think of"), cheap and in scope
- **A Settings sheet search-free layout:** grouped, one screen per group, with a Reset to defaults.
- **Haptic-free "feel" toggle:** none needed (iOS has no vibrate); skipped on purpose.
- **Pause on background:** already present (visibility). The 30 fps cap also applies to CSS animations via a class.
- **"What changed" line under each preset**, e.g. "Battery Saver: 30 fps, lighter effects".
