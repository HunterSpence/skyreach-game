# Lane C — idle design SOTA + local AI asset pipeline (searcher, Fable 5.2, 2026-11-13) — VERBATIM

**Agent:** searcher lane C, Fable 5.2 (`claude-fable-5-2`). All pages read 2026-11-13 unless noted. VERIFIED = read on the page; PLAUSIBLE = search snippet only.

## (a) Design principles, ranked

1. **Exponential cost against linear/polynomial production, with prestige to break the wall.** VERIFIED. "costs grow exponentially while production grows at a linear or polynomial rate"; AdVenture Capitalist Lemonade Stand growth rate = 1.07. Kongregate, Pecorella, 2016-10-13: https://www.gamedeveloper.com/design/the-math-of-idle-games-part-i
   - Typical exponent band 1.07–1.15: PLAUSIBLE (snippets only; https://github.com/ac2522/IdleFramework/blob/main/IDLE_GAME_MECHANICS_RESEARCH.md).
2. **Prestige currency grows by a fractional exponent of run earnings.** VERIFIED. "Most prestiges are a fractional exponent (e.g. a square or cube root)". Part III, 2017-02-01: https://www.gamedeveloper.com/design/the-math-of-idle-games-part-iii
3. **Two-layer run structure: in-run upgrades reset, meta upgrades persist (The Tower).** VERIFIED. "Upgrades bought with coins are permanent while upgrades bought with cash will reset each round." Wiki, undated: https://the-tower-idle-tower-defense.game-vault.net/wiki/Workshop
4. **Generous offline earnings, capped, with a designed return screen.** VERIFIED.
   - Pecorella on Egg Inc.: "Has a 2 hour limit on offline earning - I think this was a mistake, I churned out myself largely because of this". GDC Europe 2016 slides: https://media.gdcvault.com/gdceurope2016/presentations/Pecorella_Anthony_Quest%20for%20Progress.pdf
   - "capped at some window (a handful of hours to a day)… Treat the return screen as designed content, not a receipt." Undated: https://gamedesign.gg/articles/idle-and-incremental-game-design/
5. **Every run, even a lost one, feeds parallel meta tracks; systems unlock one at a time.** VERIFIED. "Whatever a run earns, even a lost one, turns into talents, equipment, and pets… new parts of the game open one at a time". Capybara Go! teaser, May 2026 (full study paywalled): https://gamification.gamebizconsulting.com/case-studies/capybara-go/
6. **Light roguelike choice on top of deep progression.** VERIFIED. "choose one skill card from three options"; Habby formula "light gameplay + mid/hard-core progression"; equipment, talents, pets; tower climbing unlocks later. AppGrowing, 2024-11-05: https://resources.youcloud.com/agg/en/guide_en/1789/
7. **Automate solved actions.** VERIFIED.
   - "Automate solved actions; keep choices whose consequences still matter" (gamedesign.gg, above).
   - Legend of Mushroom added auto-sell because manual gear review "is extremely tedious after a long session". Deconstructor of Fun, 2024-04-15: https://www.deconstructoroffun.com/blog/2024/4/15/the-magic-of-legend-of-mushroom
8. **Readable visual spectacle.** VERIFIED. Gnorp Apologue's developer: "simple visuals that become more than the sum of their parts thanks to the ridiculous number of things being drawn on screen at once". 2024-03-07: https://www.gamedeveloper.com/design/interview-the-gnorp-apologue
9. **Explicit goals plus many progression verticals.** VERIFIED. Legend of Mushroom "engages players through explicit goals… numerous progression verticals… battle passes and gacha" (Deconstructor of Fun, above).

## (b) Retention and monetization

**Retention**

| Metric | Value | Label | Source |
|---|---|---|---|
| D1, all mobile games, top 25% | 26.48–27.69% (iOS 31–33%, Android 25–27%) | VERIFIED | GameAnalytics 2025 report, as summarised 2025-02-17: https://gamedevreports.substack.com/p/gameanalytics-mobile-gaming-benchmarks |
| D1, bottom 25% | 10–11.5% | VERIFIED | same |
| D7, median / top 25% | 3.42–3.94% / 7–8% | VERIFIED | same |
| D28 | "75% of projects have a D28 Retention lower than 3%" | VERIFIED | same |
| Session length, median / top 25% | 5–6 min / 8–9 min | VERIFIED | same |
| Idle/tycoon targets (practitioner article, not a dataset) | D1 ≥40%, D3 20–25%, D7 ≥8–12%, D30 ~6% | VERIFIED | 2026-10-21: https://pocketgamer.biz/marketing-a-new-mobile-game-where-should-studios-start |

Two blogs give Idle/AFK as D1 35–50%, D30 10–15% (https://blog.playio.co/retention-by-game-genre). PLAUSIBLE only, and it conflicts with the PocketGamer D30 of ~6%; treat it as weak.

**Monetization**

- **Rewarded ad at the return moment.** VERIFIED. "watch a thirty-second video to double your offline earnings… sits at the return moment" (gamedesign.gg).
- **Hybrid IAP + ads.** VERIFIED. Habby "IAP+IAA hybrid monetization" (AppGrowing).
- **Remove-ads pack is the best-liked purchase (The Tower).** PLAUSIBLE; Reddit could not be opened.
  - "No ads is 100% worth it": https://reddit.com/r/TheTowerGame/comments/1092qt2/
  - Ad-free pack includes 1.5x coins; packs stack 1.5 × 2.0 × 3.0 = 9x: https://reddit.com/r/TheTowerGame/comments/1lkfz5y/
- **What players hate.** PLAUSIBLE.
  - "Optional" ads with oversized boosts: https://www.reddit.com/r/incremental_games/comments/tb42kh/
  - Interrupting ads, and games too slow without paying: https://www.reddit.com/r/incremental_games/comments/dmp637/

## (c) Asset pipeline (12 GB VRAM)

| Model | Task | VRAM | License | Commercial? |
|---|---|---|---|---|
| Qwen-Image-2512 | Text-to-image art | Q4 GGUF ~12 GiB (PLAUSIBLE, https://ossmodeldb.com/models/qwen-image-2512) | Apache-2.0 (VERIFIED, https://huggingface.co/Qwen/Qwen-Image-2512) | Yes |
| Qwen-Image-Edit-2511 | Pose edits; "improved character consistency" | Same class; NOT FOUND exactly | Apache-2.0 (VERIFIED, https://huggingface.co/Qwen/Qwen-Image-Edit-2511) | Yes |
| FLUX.2 klein 4B | Fast generation plus multi-reference edit | "~13GB VRAM" | Apache-2.0 (VERIFIED, https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) | Yes |
| FLUX.2 klein 9B / dev | Higher quality | Larger | Non-commercial (PLAUSIBLE, https://deepwiki.com/black-forest-labs/flux2/2.2-model-variants) | No |
| FLUX.1 schnell | Text-to-image | NOT FOUND | Apache-2.0 (VERIFIED, https://huggingface.co/black-forest-labs/FLUX.1-schnell) | Yes |
| Z-Image-Turbo | HD 2D art, tiles | "fits… within 16G VRAM" | Apache-2.0 (VERIFIED, https://huggingface.co/Tongyi-MAI/Z-Image-Turbo) | Yes |
| SDXL base (+ pixel LoRAs) | Pixel art | NOT FOUND | OpenRAIL++ (VERIFIED, https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0) | Commercial terms not read; check each LoRA |
| Wan 2.2 I2V-A14B | Sprite animation | Reference command "at least 80GB"; 12 GB needs GGUF (UNVERIFIED) | Apache-2.0 (VERIFIED, https://huggingface.co/Wan-AI/Wan2.2-I2V-A14B) | Yes |
| SpriteKiln (ComfyUI suite) | Rotations, walk sheets, rig parts, tilesets using klein 4B / Qwen-Edit / Wan / Z-Image | ~37 GB + ~36 GB disk; VRAM NOT FOUND | NOT FOUND (https://github.com/brunocpf/spritekiln) | Check |
| BiRefNet | Background removal | NOT FOUND | MIT (VERIFIED, https://github.com/ZhengPeng7/BiRefNet) | Yes |
| rembg | Background-removal runner | CPU/GPU | Code MIT; **default model `bria-rmbg`** "requires a paid agreement for commercial use" (VERIFIED, https://github.com/danielgatis/rembg) | Only with `-m birefnet-general` |
| Real-ESRGAN | Upscaling | NOT FOUND | BSD-3-Clause (VERIFIED, repo LICENSE) | Yes |
| ACE-Step 1.5 (2B) | Music | "<4GB" | MIT (VERIFIED, https://github.com/ace-step/ACE-Step-1.5) | Yes |
| ACE-Step 1.5 XL (4B), released 2026-04-02 | Music, higher quality | "≥12GB VRAM (with offload + quantization)" | MIT (VERIFIED, https://blog.comfy.org/p/ace-step-15-xl-commercial-grade-music) | Yes |
| YuE2 | Songs | "24 GB VRAM", Linux | Weights CC BY-NC + creator permission (VERIFIED, https://github.com/multimodal-art-projection/YuE) | Individuals may monetize outputs; companies need a license; does not fit 12 GB |
| Stable Audio Open 1.0 / Small | SFX; Small does up to 11 s | Decoder peak ~14.5 GB for 1.0 (PLAUSIBLE, https://localmodel.run/model/stable-audio-open) | Stability Community (VERIFIED, https://stability.ai/license) | Yes, under $1M annual revenue |
| MMAudio | Video-to-audio SFX | NOT FOUND | Code MIT; checkpoints CC-BY-NC 4.0 (VERIFIED, https://github.com/hkchengrex/MMAudio) | **No** |
| TangoFlux | SFX | NOT FOUND | "non-commercial research use only" (VERIFIED, https://huggingface.co/declare-lab/TangoFlux) | No |
| jsfxr | Procedural SFX | None | Unlicense / public domain (VERIFIED, https://github.com/chr15m/jsfxr) | Yes |
| Kenney | CC0 assets | — | "public domain licensed (CC0)… even in commercial projects" (VERIFIED, https://kenney.nl/support) | Yes |
| OpenGameArt | Mixed assets | — | Per asset; filter to CC0 (VERIFIED, https://opengameart.org/content/faq) | CC0 items yes |

## Not found or not covered

- No dated industry dataset with idle-genre D1/D7/D30; GameAnalytics' per-genre tables were not reached.
- No primary design sources read for Idle Slayer, Tap Titans 2, Melvor Idle or Cookie Clicker; nothing on onboarding / first 10 minutes or live-ops cadence.
- "Juice" search returned only generic articles, none read.
- ChipTone license, pixel-art LoRA licenses and Stable Audio 3.0 details not checked.
- Reddit: curl returned an empty body and `unblock.py` returned 403, so all Reddit claims are snippet-level.

## DISCOVERIES

- ai/local-genai: MMAudio checkpoints CC-BY-NC 4.0, TangoFlux non-commercial ⇒ neither can ship SFX in a paid game; use Stable Audio Open (under $1M revenue) or jsfxr.
- ai/local-genai: rembg default model is BRIA RMBG-2.0 (paid agreement for commercial) ⇒ always `-m birefnet-general` (MIT).
- ai/local-genai: ACE-Step 1.5 XL (4B, MIT, 2026-04-02) fits 12 GB only with offload + quantization; YuE2 needs 24 GB + Linux ⇒ ACE-Step is the music pick.
- ai/local-genai: SpriteKiln packages klein-4B / Qwen-Edit-2511 / Wan 2.2 / Z-Image sprite workflows for ComfyUI; license and 12 GB fit unverified.
- ai/web-search-stack: Reddit 403 to unblock.py (chrome-cdp) and empty body to curl today.
