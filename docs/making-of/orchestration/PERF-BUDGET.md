# Skyreach performance budget (binding for every slice; Hunter 2026-11-14: "make sure performance is something we are really thinking about")
QUALITY FIRST (Hunter 2026-11-14, binding): "they should be nice iphones and laptops playing though, so make sure graphical stuff is high and well done, just make it optimized, dont do that by making it crazy small and reducing cool graphical stuff". Optimise HOW things are drawn (pooling, atlases, batching, culling, cached textures, cheap shaders), never by cutting what players see.
- Default visual tier on iPhone 15 → 18 Pro Max and modern laptops = HIGH (Pro/Max models and dGPU laptops = ULTRA): full bloom, lighting, weather, particles, motion and hit effects ON, rendering at native DPR (3x on iPhone) unless a measured p95 frame time over 20 ms proves otherwise. Battery/Balanced are opt-in or measured fallbacks only.
- Art: no downscaling below what the screen shows at native DPR; webp quality ≥ 85 for sprites and backgrounds, lossless or ≥ 90 for UI icons; no visible banding or blur.
- UI: no "make it tiny" density. Compact means tight spacing and clear hierarchy, with type no smaller than the slice briefs state.
Targets: iPhone 15 → 18 Pro Max (Safari / Home Screen web app, 60 fps baseline; Home Screen apps are 60 fps by default, WebKit bug 294338) and laptop Chrome (iGPU included).
- Frame: JS ≤ 2 ms p95 per frame in battle (measure with the existing perf hook ?perf=1 / frameStats). No per-frame allocations in hot paths (pool particles, projectiles, damage numbers, arrays; reuse vectors).
- GPU: keep draw calls low. Use texture atlases/sprite sheets where possible, cap simultaneous particles by preset (core/gfx.ts PARTICLE_CAP), no full-screen filters on Battery/Balanced, and canvas backing ≤ 4096² (Safari limit) with DPR capped per tier.
- DOM: update text only on change (setText pattern), batch DOM writes in rAF, never read layout after writing in the same frame, and animate ONLY transform/opacity. No box-shadow/blur animations; no backdrop-filter on large areas (it was removed in v0.1 for a measured cost). Long lists: render visible rows only (or cap them) when > 50 rows.
- Memory: total JS heap < 150 MB and decoded textures < 200 MB on phone. Lazy-load art per stage/era/soundtrack (the SW precaches only the current set). Release Phaser textures for stages left behind.
- Network/battery:
  - polling only while visible (chat 3 s open / 20 s badge; raid 1.5 s only during an attack);
  - exponential backoff on errors;
  - no polling while the page is hidden;
  - audio context suspended when hidden.
- Load: first playable < 3 s on 4G after the first visit (SW cache); the initial JS chunk stays lean; code-split rarely used screens (Settings, Forge, Atlas, Raid, Ranks) with dynamic import().
- Every slice reports its perf numbers (JS ms/frame p95 with its feature active; heap; any new per-frame work) in its return.
