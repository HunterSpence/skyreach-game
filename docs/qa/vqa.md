# vqa: fast parallel visual QA

`vqa` screenshots every screen of the game at every target size in parallel, runs automated layout checks on each
screenshot, and writes contact sheets a reviewer (human or subagent) can read in one sitting.

```
cd game
npm run vqa                                   # every scene x the 5 default sizes (build + preview included)
npm run vqa -- --scenes "dragon-*,settings"   # a glob or a comma list of scene ids
npm run vqa -- --sizes iphone-402,desktop --engines webkit,chromium --concurrency 8
npm run vqa -- --no-build --base-url http://127.0.0.1:4173   # test a server that is already running
npm run vqa -- --list                         # the scene ids and what each expects
npm run vqa -- --self-test                    # only the positive control (planted faults)
npm run vqa:diff -- out/vqa-A out/vqa-B       # pixel diff of two runs (visual regressions between builds)
```

On this PC, run it through the heavy-job lock (it is the test accelerator, so it may take 35%):
`HEAVY_CPU_PCT=35 node C:/Users/Hunter/games/idle-climber-wt/heavy.mjs vqa -- npm run vqa`

Other flags: `--out DIR` (default `game/out`, which gets a `*` .gitignore), `--dpr 2` (phone device pixel ratio),
`--no-sheets`, `--no-control`. The exit code is 2 when the positive control fails (the checks cannot be trusted), else 0.

## How it is fast
- One `vite build` + one `vite preview` per run (on `PW_PORT` from heavy.mjs, or a free port).
- One browser process per engine, many isolated contexts (default 6 in parallel); each scene x size x engine is a task
  in one work queue. Service workers are blocked, so no context caches into another.
- No fixed sleeps: a task is ready when the expected test ids are visible, the network has been quiet for 150 ms with
  `__sky.assets()` non-zero and unchanged (sprites start loading only after the manifest parses),
  one-shot animations have finished, fonts are loaded and 2 frames have passed. The one deliberate interval is the
  500 ms layout-shift measurement.
- Measured 2026-11-14 on build 9926b25: 115 screenshots in about 80 s of task time (about 87 screens/min), 90 s end to
  end including the build, the 29 contact sheets and the report, under a 35% CPU cap.

## Sizes
`iphone-402` 402x874, `iphone-375` 375x667, `iphone-440` 440x956 (Home Screen app: `&safe=59,34` / `20,0`, ASSUMED
insets as in tests/e2e/layout.ts), `safari-402` 402x681 (a Safari tab, no insets) on WebKit with the iPhone 17 Pro
descriptor; `desktop` 1440x900 on Chromium. Not in the default set: `laptop-1280`, `laptop-1366`, `desktop-1920`,
`desktop-2560`. Sizes live in `game/scripts/vqa/scenes.mjs` (`SIZES`, `DEFAULT_SIZES`).

## Adding a scene
Append an object to `SCENES` in `game/scripts/vqa/scenes.mjs`. Every game scene boots
`/?test=1&paused=1&rscale=2&gfx=high` (+ the size's `&safe=`), with the one-time install-tip toast suppressed
(`BASE_STORAGE`).

```js
{
  id: 'gear-ui',                        // unique; names the screenshots and the sheet
  params: { gearui: 1 },                // extra URL params (dev params work too: floor, gold, embers, dev)
  steps: [                              // optional, run in order
    { tab: 'summit' },                  // click tab-<id>, wait for panel-<id>
    { tap: 'reforge-button' },          // click a data-testid
    { hook: 'setFloor', args: [27] },   // window.__sky.<hook>(...args)
    { js: '() => window.__sky.step(16)' },                       // any page function
    { tapUntil: 'tap-area', js: '() => window.__sky.state().boonOffer !== null', max: 40 },
    { wait: 'boon-offer' },             // wait for a data-testid to be visible
  ],
  expect: ['gear-screen', 'gear-slot-ring'],  // test ids that MUST be visible, on screen and not covered
  expectCanvas: true,                   // the battle canvas must exist and not be blank
  storage: {},                          // localStorage before boot ({} = a first-ever visit)
  sizes: ['iphone-402'],                // optional restriction
}
```

The v0.2 harness pages (`?gearui=1`, `?roster=1`, `?settings=1`, `?raid=1`) are already listed, commented out, at the
end of `SCENES`: uncomment them once the slice is merged into the build under test and set their `expect` ids.
A failed step is reported as a `setup` error and the screenshot is still taken.

## Checks (each finding has a severity, the element's selector, text and rects)
| check | what fires it |
|---|---|
| overlap | two visible text fragments, controls or icons intersect by > 1 px in both axes (ancestor/descendant boxes and `data-vqa-overlay-ok` are skipped; text fragments are compared even when nested). error >= 20% of the smaller element, warn >= 5%, else info. Controls covering >= 10% of the viewport are surfaces (the tap area) and never count. |
| clipped-text | text cut by a non-scrolling clipping ancestor or by its own `overflow` (error), or truncated with an ellipsis (info); text spilling out of a visible-overflow box (warn) |
| offscreen | an interactive element partly outside the viewport and not scrollable into view (error); a control inside the top safe area or the home-indicator area, or any text showing there (e.g. list content visible below the tab bar) (warn) |
| occluded | an interactive element whose centre is covered by another element (error; info when scrolling clears it) |
| tap-size / font-size | tap targets < 40x40 on touch sizes; font sizes < 12 px (warn) |
| missing-asset | `<img>` with naturalWidth 0, a CSS background whose request failed, `__sky.assets().failed` |
| expected-visible | an `expect` id missing, hidden, zero-size, off screen (error) or covered at its centre (warn) |
| blank-canvas | a canvas region of the screenshot with luma std-dev < 2 and <= 3 colours; `expectCanvas` with no canvas |
| console-error / page-error / failed-request | anything the page logged or failed to load |
| contrast | text vs its computed background < 4.5:1 (3:1 for large text); skipped over the canvas or gradients |
| layout-shift | elements that move > 3 px within 500 ms after ready (warn when > 8 px); endless animations are excluded |
| fight-visibility | a painted DOM element over the enemy (exact box from `window.__skyFx`, which `gfx=` enables) or over the crew zone (APPROXIMATED: left of the enemy, 0.75 x its height above the ground line, until the battle exposes crew bounds); error, warn inside a sheet. Mark designed edge elements with `data-vqa-overlay-ok`. report.md also lists the battle area as % of the viewport height per size. |
| grounded | the enemy's layout box does not end within 3 px of the ground line (GR1) |
| compact | on phones a header/banner taller than 15% of the viewport; any row (`*row*` test ids, list items) taller than 84 px; a `panel-*` less than 50% filled with content (8 px grid over the visible panel) |

The positive control `tests/vqa-fixtures/planted.html` (served at `/__vqa__/`) holds a deliberate overlap, a clipped
label, a broken image and a hidden expected element. It runs first in every run; report.md says PASS only when all 4
fired.

## Output: `out/vqa-<timestamp>/`
- `index.md`: the reading order. Start here.
- `report.md`: throughput, the control result, counts by check, the fight/compactness table, then findings grouped by
  severity and scene (one line per finding across sizes), ending with the Reviewer checklist.
- `sheets/NN-<scene>.png`: one sheet per scene with the portrait sizes side by side; `NN-landscape-K.png`: desktop
  shots 2x2. Long edge <= 2576 px; red-bordered tiles have errors. About 30 sheets for the default set: one subagent can
  read them all.
- `shots/<scene>__<size>__<engine>.png`, `annotated/...png` (red boxes = overlaps, violet = fight visibility, orange =
  other findings), `findings.json` (everything, with rects, canvas pixel stats and per-task timings).

## AI review step
Hand a subagent the run's `index.md`: it reads every sheet in order against the Reviewer checklist at the end of
`report.md` (alignment, hierarchy, readability, anything missing, art grounded, clutter, consistency, the fight as the
highlight, compactness) and lists problems with sheet, size and element. The automated findings point at candidates;
the sheets are the ground truth.

## vqa:diff
`npm run vqa:diff -- <runA> <runB> [--threshold 24] [--dom 0.5] [--canvas 90]` decodes both runs' screenshots, counts
pixels whose channels moved by more than `threshold`, separately outside and inside the canvas rects, and flags a task
when the DOM area changed by more than `dom`% or the canvas by more than `canvas`%, when its size changed, or when it is
missing. Flagged tasks get a diff PNG and an A | B | diff side-by-side PNG; `diff.md` is the table. The canvas animates
even while paused (two runs of one build differ by up to 78% inside it), so the DOM figure is the regression signal.
