# Idle climber (codename): mobile game research and build plan

Date: 2026-11-13 (Friday). Medium research run. Three searcher lanes (Fable 5.2), lane files in `docs/research/lanes/`, plus 4 conflict-resolution lookups by the report writer (Opus 5.5).
Caller check (Clawrence, 2026-11-13): three load-bearing claims were re-fetched independently and match. npm `phaser` latest = 4.2.1 and `@capacitor/core` latest = 8.6.2. Codemagic gives "500 free minutes per month on macOS M2" to personal accounts, not Teams, then $0.095/min. Play requires "a minimum of 12 testers… opted in continuously for at least 14 days" for personal accounts created after 2023-11-13.
Platform decision (Hunter, 2026-11-13): **iOS**. Android stays an optional later lane.

Labels: **V** = verified on the page this session; **P** = plausible (search snippet, third-party summary or forum only); **ASSUMED** = our estimate or judgment, with no source. 🅗 = Hunter decides or acts.

---

## 1. Bottom line

- **Stack:** Phaser 4.2.1 + Vite + TypeScript as the game, wrapped by Capacitor as the native shell. Capacitor goes in at the native milestone (about week 3), not today. Use Capacitor 9 if it has gone GA by then and our plugins support it; otherwise use 8.6.x. iPhone builds come from Codemagic's free macOS minutes.
- **Platform order:** iOS first. Hunter has an iPhone, the cousin's game is on TestFlight, and Android is blocked: the Pixel 10a is off-limits and Play needs another device plus 12 testers for 14 days. Android is a later lane.
- **Fixed cost:** 99 USD/yr (Apple) for iOS (V). Add 25 USD once (Google) if and when Android starts (V). Every other tool in the plan is $0 at our scale. All of it is 🅗.
- **Time (ASSUMED estimates, not sourced):** about 2-3 days to a playable web prototype on Hunter's iPhone in Safari, about 3 weeks to a TestFlight build, and about 5 weeks to an App Store submission. Apple's own figure for review is 50% of submissions done in under 24h and 90% in under 48h (V).
- **What makes ours better** (provisional until the cousin's video is torn down):
  1. Every run pays into permanent meta progress, even a lost one, with a light pick-1-of-3 card choice per floor.
  2. Generous capped offline earnings, a designed "welcome back" screen, and automation of chores the player has already solved.
  3. Readable on-screen spectacle, with balance curves simulated before they ship instead of tuned by feel.

---

## 2. Stack ranked 1-N (best → worst)

| # | Stack | Price | Why (lane A) |
|---|---|---|---|
| 1 | **Phaser 4.2.1 + Capacitor (Vite, TS)** | $0, MIT | All-text code, which suits Claude doing the writing. Testable on the iPhone in Safari from Windows today. Current AdMob and RevenueCat plugins exist (V) |
| 2 | PixiJS 8.23.0 + Capacitor | $0, MIT | Same pipeline, but Pixi is only a renderer, so we would hand-build scenes, input and tweens |
| 3 | Godot 4.7.2 | $0, MIT | Native runtime and text scene files, but "You must export for iOS from a computer running macOS" (V). Ads and IAP plugins are community-run |
| 4 | Expo SDK 58 + react-native-skia 2.14.0 | $0; 15 iOS builds/month free (V) | Easiest no-Mac build service; weakest game tooling |
| 5 | Flutter + Flame 1.38.2 | $0 | Code-first Dart; smaller game ecosystem |
| 6 | Defold 1.14.1 | $0 | iOS bundling "available only on Mac version" of the editor (V) |
| 7 | Unity 6000.6.9f1 | Free under $200k revenue; Pro $2,310/seat/yr (P) | Best ad SDKs, but GUI-heavy, binary-ish assets, and a poor fit for an AI author |
| 8 | Cocos Creator 3.8.8 | $0 | Editor-centric; last engine release Dec 2025 |

### Chosen stack, exact versions

| Package | Version | Note |
|---|---|---|
| phaser | 4.2.1 (2026-07-09) | Start on v4, not v3 (V npm / GitHub releases) |
| vite | 8.3.8 | V npm |
| typescript | current | — |
| break_eternity.js | 2.2.1 (2026-11-08) | Big numbers past 1e308 (V npm) |
| @capacitor/core, cli, ios (android later) | 8.6.2 now, or 9.0.x when GA | See below |
| @capacitor/preferences | 8.0.1 | Local save (V) |
| @revenuecat/purchases-capacitor | 14.1.0 | Only if we monetize (🅗). Free up to $2,500 monthly tracked revenue, then 1% (V) |
| @capacitor-community/admob | 8.3.0 | Only if we monetize (🅗); brings ATT and privacy-label work |

### Capacitor 8 vs 9 (lane A conflict, resolved)

- **Facts:**
  - npm `latest` = 8.6.2 and `next` = 9.0.0-rc.0 (V, registry read this session).
  - Ionic's "The Road to Capacitor 9" (2026-08-28) says Capacitor 9 is "forecasted to launch at the end of November" (V on the Ionic blog API; it is a forecast, so treat the date as P).
  - Cap 9 requires "NodeJS 24 or greater", "Xcode 27 or newer", "iOS 16.0 or greater", Android Studio 2026.1.4+, and min/compile/target SDK 26/37/37 (V, capacitorjs.com/docs/next/updating/9-0, a pre-release doc).
  - Breaking changes include a SwiftUI `App` entry point, AGP 9, and merged live-reload flags. Migration is `npx cap migrate` (V same page).
- **Decision:** the first 2-3 weeks are pure web (Phaser in Safari), so the choice can wait. At the native milestone (planned week of 2026-11-30):
  - use **Cap 9** if it is GA and AdMob/RevenueCat/Preferences have 9-compatible releases;
  - otherwise use **Cap 8.6.x** and migrate later.
- **Why:** this avoids starting on 8 and migrating weeks later (lane A's concern), and avoids building on an rc.
- **Toolchain catch:** Cap 9's Xcode 27 requirement favours Codemagic, which lists Xcode 27.x images (V). GitHub's `macos-26` runner defaults to Xcode 26.6 (V).

### Apple 4.2 risk for a web-wrapped game, and mitigations

Guideline 4.2 requires an app to "elevate it beyond a repackaged website" and to have "lasting entertainment value" (V). Capacitor is on Apple's privacy-manifest SDK list (V). The mitigations below are ASSUMED (judgment) unless marked:

| Mitigation | Why it helps |
|---|---|
| All code and art bundled in the app; no remote URL loading; fully playable offline | It is a game, not a website |
| Native features: haptics, local notification when offline earnings fill up, Game Center leaderboards/achievements (`@openforge/capacitor-game-connect`, P) | Shows platform integration |
| No browser chrome, respect safe areas, native splash and icon | Removes the "web page" look |
| Real depth at submission (prestige, meta tracks, 30+ min of content), no placeholders | Also covers 2.1 (completeness), Apple's top cause at "over 40% of unresolved issues" (V) |
| Confirm `PrivacyInfo.xcprivacy` is present in the built app | Privacy-manifest rule (V) |

---

## 3. How an iPhone build gets made with no Mac

1. 🅗 **Enrol in the Apple Developer Program** in a browser: "99 USD per membership year" (V).
   - Requirements: Apple Account with 2FA, legal age, legal name, which "will be displayed as the seller name" (V).
   - Pay with a card in your own name, or enrolment is delayed for a photo-ID check (V).
   - Confirmation should arrive within 24h, otherwise contact Apple (V). Forum reports mention stalls of about 4 days (P).
2. 🅗 **Create an App Store Connect API key:** Users and Access > Integrations > App Store Connect API. Download the `.p8` (it downloads only once) and note the Issuer ID and Key ID (V).
   - Claude logs it in `~/.secrets/INDEX.md` (masked) the same turn. The full value goes only into Codemagic's encrypted variables, never the repo.
3. 🅗 **Create the app record** in App Store Connect. This reserves the name (V), so the name must be final (see section 4).
4. **Claude adds Capacitor iOS.** `npx cap add ios` on Windows is UNVERIFIED (lane A). The safe path is to generate `ios/` on the macOS CI runner once and commit it.
5. **Claude writes `codemagic.yaml`** with these signing steps (V, Codemagic docs). No Mac and no 2FA prompt are needed:
   - `app-store-connect fetch-signing-files "$BUNDLE_ID" --type IOS_APP_STORE --create`
   - `keychain add-certificates`
   - `xcode-project use-profiles`
6. **Build, then upload to TestFlight**, then install on the iPhone through the TestFlight app.
   - Builds must use the Xcode 26+ / iOS 26 SDK since 2026-04-28 (V). A step to the 27 SDKs in April 2027 is P.

### Builder choice: the $ math

| Builder | Free allowance | Overage | Verdict |
|---|---|---|---|
| **Codemagic (pick)** | 500 macOS M2 min/month (V) | $0.095/min, one parallel build (V) | Most free minutes; Xcode 27 images listed |
| GitHub Actions | $12/month credit on a private repo ÷ $0.062/min ≈ 193 macOS min (V prices, lane arithmetic) | $0.062/min | Fallback. Fastlane `match` / `upload_to_testflight` take `api_key_path`, no 2FA (V) |
| Xcode Cloud | 25 h/month with membership (V) | — | Needs a Mac to configure the workflow (V). Out |

- Build time per run was not measured. If a run takes about 15 minutes (ASSUMED), Codemagic's free tier covers about 33 builds a month and GitHub's about 12.
- Making the repo public would make Actions free, but it would expose the game code. Not recommended (judgment).

---

## 4. Approval process, step by step

### Apple

| Step | Duration | Cost | Review? |
|---|---|---|---|
| 1. Enrol (individual) | ≤24h normally (V); about 4-day stalls reported (P) | 99 USD/yr | Identity check |
| 2. Internal TestFlight (up to 100 App Store Connect users) | Minutes to hours after processing (V) | 0 | None |
| 3. External TestFlight (up to 10,000, public link possible) | Only the first build needs Beta App Review (V). "Often ~24h", one report of >48h (P). No official figure found | 0 | Yes, first build |
| 4. App Review | 50% under 24h, 90% under 48h (V). Runway shows a Nov 2026 average of 20h 8m (V) | 0 | Yes |

- TestFlight builds expire after 90 days (V). Apple allows up to 6 builds per 24h into TestFlight review (V).
- **Showing the cousin:** easiest is in person on Hunter's phone. Remote, use an external TestFlight public link, which costs one Beta App Review.

### Google Play (later lane)

| Step | Duration | Cost |
|---|---|---|
| 1. Personal account; government ID and card in legal name may be required; no prepaid cards (V) | Official time NOT FOUND | 25 USD once (V) |
| 2. Device verification: "must verify access to an Android device using the Play Console mobile app" (V) | — | **Needs an Android device that is not the work Pixel 10a** (🅗) |
| 3. Closed test: ≥12 testers opted in continuously for 14 days. A tester who opts out and back in restarts their clock (V) | 14 days minimum | 0 |
| 4. Production-access application, with a summary of tester feedback (V) | "usually takes seven days or less" (V) | 0 |

- Builds must target API 36, required since 2026-08-31 (V). Cap 9 targets 37, which also satisfies this (V).
- Also required: Data safety form including SDK data (V) and an IARC content rating (V).
- The lane B estimate for both stores is about 4-5 weeks, gated by Play.

### Review-risk checklist

| Guideline | Risk for us | Action |
|---|---|---|
| 2.1 Completeness | Crashes and placeholders cause "over 40%" of unresolved issues (V) | No placeholder art or text; crash-test on device |
| 4.1 / 4.1(c) Copycats | No copying another app's name, UI, icon or brand (V) | Original name, art, characters and UI. Nothing taken from the cousin's game |
| 4.2 Minimum functionality | Web wrapper (V) | Section 2 mitigations |
| 4.3 Spam | "indistinguishable from what's already widely available" (V); crowded genre | A distinct hook (design pillars), not a reskin |
| 2.3.7 Naming | ≤30 chars, unique, no trademarked or popular names (V). "Tower Breaker" belongs to 111% (V) | 🅗 name; check by hand on tmsearch.uspto.gov |
| 3.1.1 IAP | Remove-ads and packs must be IAP; bought currency may not expire; loot-box odds disclosed (V) | Only if we monetize |
| 5.1.2 ATT | Ad SDK tracking needs ATT; rewards can't be gated on it (V) | Avoided entirely if v1 has no ads |
| Privacy manifest | Capacitor is on Apple's list (V) | Check `PrivacyInfo.xcprivacy` |
| Age rating | New 4+/9+/13+/16+/18+ tiers (V); ads and loot boxes are asked about (V) | Answer truthfully; no loot boxes keeps it simple |
| EU DSA trader | Ads + IAP point to trader status, which displays address, phone and email (V). A hobbyist "with no intention of commercializing" may not be a trader (V). Not distributing in the EU avoids it (V) | 🅗 |
| AI assets | Apple: no AI-disclosure rule (V). Play: AI-label checkbox for store-listing images/video (V) | Tick Play's box if listing art is AI-made |

**🅗 identity flag:**
- Apple shows the legal name as the seller (V).
- Play shows legal name, country and email. If the app is monetized on Play, it shows the full address (V).
- EU trader status shows address and phone (V).
- Which name, address and country to enrol under is Hunter's decision. Forms must be truthful.
- A free v1 with no ads and no IAP keeps the published personal details to a minimum on both stores (follows from the V items above).

---

## 5. What we download

**Already installed (no action):** Node 24.22 (Cap 9 needs 24+, V), pnpm, Python 3.13, git + gh, ffmpeg, adb, dotnet, ComfyUI portable with Qwen-Image-2512 + Qwen-Image-Edit-2511 + Lightning LoRAs.

| When | Item | Size (where a lane gave one) | Note |
|---|---|---|---|
| Now | `pnpm add phaser@4.2.1 break_eternity.js@2.2.1` + `vite@8.3.8 typescript` (dev) | small | Prototype needs nothing else |
| Now | Nothing to install on the iPhone | — | `vite --host`, then open the LAN URL in Safari (V). PWA install needs HTTPS (UNVERIFIED) |
| Week 1 | BiRefNet (MIT), via ComfyUI node or `rembg -m birefnet-general` | NOT FOUND | **Never rembg's default model** (see section 6) |
| Week 1 | Real-ESRGAN (BSD-3) | NOT FOUND | Upscaling |
| Week 1 | ACE-Step 1.5 (2B, MIT) | <4 GB VRAM (V) | Music |
| Week 1 | jsfxr (Unlicense) | web tool | SFX |
| Week 1 | Kenney CC0 packs | per pack | UI and icons as fallback |
| Optional | FLUX.2 klein 4B (Apache-2.0), Z-Image-Turbo (Apache-2.0) | ~13 GB VRAM / "within 16G" (V) | Over 12 GB on paper; try only if Qwen falls short |
| Optional | SpriteKiln ComfyUI suite | ~37 GB + ~36 GB disk (V) | License NOT FOUND, so check it before use |
| Week 3 | `@capacitor/*` (8.6.2 or 9.x), `@capacitor/preferences`, haptics / local-notifications | small | Native milestone |
| Week 3 | Codemagic account (free) | — | 🅗 sign-up, since it links GitHub |
| Android lane | Android Studio Rabbit 2 \| 2026.2.2 Patch 1 (bundles JDK, V) | NOT FOUND | Then SDK Platform 36 (37 for Cap 9), Build-Tools, Platform-Tools, Emulator, system image |
| Android lane | Turn on Windows Hypervisor Platform, reboot, run `emulator -accel-check` | — | Do NOT install AEHD (sunset 2026-12-31, V) |

---

## 6. Local AI asset pipeline

| Asset type | Model / tool | Fits 12 GB? | License | Commercial OK |
|---|---|---|---|---|
| Characters, backgrounds, tower art | **Qwen-Image-2512** (installed) | Q4 GGUF ~12 GiB (P); already installed here | Apache-2.0 (V) | Yes |
| Pose and variant edits, character consistency | **Qwen-Image-Edit-2511** (installed) | Same class; exact figure NOT FOUND | Apache-2.0 (V) | Yes |
| Fast generation / multi-reference | FLUX.2 klein 4B | ~13 GB, so borderline (V figure) | Apache-2.0 (V) | Yes |
| Text-to-image alternative | FLUX.1 schnell | NOT FOUND | Apache-2.0 (V) | Yes |
| HD 2D art, tiles | Z-Image-Turbo | "within 16G", so unconfirmed at 12 | Apache-2.0 (V) | Yes |
| Pixel art | SDXL + pixel LoRAs | NOT FOUND | OpenRAIL++ (V); each LoRA's license unchecked | Check each |
| Sprite animation | Phaser tweens and rigged parts (ASSUMED better for idle); Wan 2.2 I2V-A14B | Wan: 80 GB reference; 12 GB needs GGUF (UNVERIFIED) | Apache-2.0 (V) | Yes |
| Background removal | **BiRefNet** | NOT FOUND | MIT (V) | Yes |
| Upscaling | **Real-ESRGAN** | NOT FOUND | BSD-3 (V) | Yes |
| Music | **ACE-Step 1.5 (2B)**; XL 4B | 2B <4 GB (V); XL ≥12 GB with offload + quant (V), borderline | MIT (V) | Yes |
| SFX | **jsfxr** | no GPU | Unlicense (V) | Yes |
| SFX (richer) | Stable Audio Open 1.0 / Small (≤11 s) | 1.0 decoder peaks ~14.5 GB (P), so likely no; Small NOT FOUND | Stability Community (V) | Yes, under $1M annual revenue |
| UI, icons, fonts | Kenney; OpenGameArt filtered to CC0 | — | CC0 (V) | Yes |

**DO NOT USE (non-commercial or restricted):**
- **MMAudio**: checkpoints CC-BY-NC 4.0 (V).
- **TangoFlux**: "non-commercial research use only" (V).
- **FLUX.2 dev and FLUX.2 klein 9B**: non-commercial (P, deepwiki; treat as no).
- **rembg's default model `bria-rmbg`**: "requires a paid agreement for commercial use" (V). Always pass `-m birefnet-general`.
- **YuE2**: CC BY-NC, and it needs 24 GB and Linux anyway (V).

**Originality rule:** never use the cousin's art, screenshots or frames as an image-to-image reference or style input. Reference his video for genre mechanics only.

---

## 7. Design pillars that make ours better

| # | Pillar | Evidence |
|---|---|---|
| 1 | **Exponential cost against polynomial production; prestige breaks the wall** | Pecorella / Kongregate 2016 (V) |
| 2 | **Two layers:** in-run upgrades reset, meta upgrades persist | The Tower wiki (V) |
| 3 | **Every run pays, even a lost one**, into parallel meta tracks; systems unlock one at a time | Capybara Go! case study (V) |
| 4 | **Light roguelike choice:** pick 1 of 3 cards on climb milestones, over deep progression | AppGrowing on Habby (V) |
| 5 | **Generous offline cap and a designed return screen**, not a receipt | Pecorella called Egg Inc's 2h cap "a mistake" (V); gamedesign.gg (V) |
| 6 | **Automate solved actions** (auto-buy, auto-sell, auto-climb unlocks) | gamedesign.gg (V); Legend of Mushroom auto-sell (V) |
| 7 | **Readable spectacle:** many simple things drawn at once | Gnorp Apologue developer (V) |
| 8 | **Explicit goals and many progression verticals** (quests, milestones, a collection) | Deconstructor of Fun on Legend of Mushroom (V) |
| 9 | **Respectful monetization if any:** opt-in rewarded ad at the return moment; no interrupting ads; remove-ads as the flagship purchase | Rewarded-at-return (V); player complaints and remove-ads popularity (P, Reddit snippets only) |

**Numbers we design to:**

| Parameter | Target | Evidence strength |
|---|---|---|
| Cost growth per level | start at 1.07, tune within 1.07-1.15 | 1.07 = AdCap Lemonade Stand (V); the band is P |
| Prestige currency | `k · (run_earnings)^(1/2)` or `^(1/3)` | Shape V (Part III); `k` and the root are ours to tune |
| Offline cap | 8h at start, upgradable toward 24h (ASSUMED value) | Range "a handful of hours to a day" (V); 2h judged too short (V) |
| D1 / D7 / D30 aim | ≥40% / ≥8-12% / ~6% | Practitioner article (V on the page, but not a dataset). Market median D7 is 3.4-3.9% (V, GameAnalytics). The idle "D1 35-50%, D30 10-15%" figure is P and conflicts with this, so it is not used |
| Session | design a satisfying loop for 5-9 min | Median 5-6 min, top quartile 8-9 min (V) |
| Numbers | break_eternity.js from day 1 | Avoids a 1e308 overflow rewrite (judgment) |

**Cousin teardown:** once Hunter's video lands, Claude logs the core loop, upgrade and prestige layers, offline handling, ads and pacing at minutes 1/5/15/60. It then scores his game against these 9 pillars and sharpens our three "better" bets to target his weakest pillars. It records mechanics only, never names, art, characters, levels or music.

---

## 8. The plan, dated

All durations are ASSUMED estimates.

| When | HUNTER (🅗) | CLAUDE |
|---|---|---|
| **Fri 2026-11-13 (today)** | Record 3-5 min of the cousin's game: first minutes, an upgrade screen, a prestige, the return after time away. Decide on Apple enrolment (99 USD) and the identity to use | Scaffold Vite + Phaser 4.2.1 + TS in the repo. Write design doc v0 (pillars, numbers, core loop). Greybox the climb loop |
| **Sat-Sun 11-14/15** | Play the greybox on the iPhone (LAN URL in Safari) and send notes. Upload the video | Playable prototype: climb, upgrades, prestige, offline earnings, local save. **Measure fps and memory on the iPhone (risk #1).** Teardown of the cousin's game when the video is in |
| **Week 1: 11-16 → 11-22** | Enrol in Apple if approved. Play daily. Pick 2-3 art styles from samples. Shortlist names (🅗) | Balance simulator (scripted 1h/1d/1w runs). Meta tracks and card choice. Install BiRefNet, Real-ESRGAN, ACE-Step 1.5. Style tests in ComfyUI |
| **Week 2: 11-23 → 11-29** | Approve art and music direction. Final name; check it on USPTO and the App Store | Art and audio pass (Qwen → BiRefNet → Real-ESRGAN; ACE-Step; jsfxr). Juice: particles, number pops, haptic hooks. Watch for Cap 9 GA (forecast end of Nov, P) |
| **Week 3: 11-30 → 12-06** | Create the API key and app record. Sign up for Codemagic (free) | Decide Capacitor 8 vs 9. Native shell with local notifications, haptics, safe areas. `codemagic.yaml`. **First internal TestFlight build on the iPhone** |
| **Week 4: 12-07 → 12-13** | Play the TestFlight build; show the cousin (in person, or approve one external public link) | Fix crashes; review-risk checklist; privacy-manifest check; screenshots |
| **Week 5: 12-14 → 12-20** | Answer the age-rating and privacy questionnaires (Claude drafts). Decide monetization and the EU decision. Press Submit | Store metadata draft, privacy labels, final build. **App Store submission** |
| **Later (2027)** | Get a non-work Android device and 12 testers; pay 25 USD | Android Studio + WHPX, Cap Android build, 14-day closed test, production application |

---

## 9. Risks and open questions (ranked)

1. **iPhone WebView performance is unmeasured.** No WKWebView memory ceiling or Phaser 4 iPhone fps figure was found (lane A, NOT FOUND). Mitigation: measure on the device in the first 48h, keep sprite counts sane, and fall back to PixiJS only if Phaser itself is the bottleneck.
2. **4.2 / 4.3 rejection** (web wrapper, crowded genre). Mitigation: section 2 table plus a distinct hook.
3. **Capacitor 9 timing and plugin compatibility.** GA is a forecast (P). AdMob and RevenueCat 9-compatible versions are unconfirmed. Mitigation: decide at week 3.
4. **Personal details on store pages** (🅗). Mitigation: a free v1 with no ads keeps them to a minimum.
5. **Android is blocked:** no permitted device, 12 testers for 14 days, plus up to 7 days for production review (V).
6. **`npx cap add ios` on Windows is unverified.** Mitigation: generate `ios/` on the CI runner.
7. **Asset licensing slip:** a wrong model or LoRA. Mitigation: the DO-NOT-USE list; log the model and license for every shipped asset.
8. **Apple enrolment delay:** card in someone else's name, or an identity check (V/P).
9. **No iCloud cloud-save plugin found** (lane A). v1 uses local save only. Losing the phone loses progress.
10. **Unknowns:** the cousin's game is unseen, so the "better" bets are provisional. Not researched: whether Apple pauses submissions over the late-December holidays (check before planning week 5), and real CI build minutes.
11. **Godot target-36 gap** (not our pick): the Godot docs still say Platform 35. A forum answer says 4.7 defaults to target SDK 36 (P). This is moot for our stack.

---

## 10. Sources

**Lane A, stack and toolchain:**
- registry.npmjs.org/phaser
- github.com/phaserjs/phaser/releases
- phaser.io/download/stable
- capacitorjs.com/docs/updating/8-0, /docs/ios, /docs/android, /docs/getting-started/environment-setup
- npm: @capacitor-community/admob, @revenuecat/purchases-capacitor, @capacitor/preferences, break_eternity.js, break_infinity.js
- revenuecat.com/pricing
- docs.godotengine.org/en/stable/tutorials/export/exporting_for_ios.html
- godotengine.org/download/windows
- docs.godotengine.org exporting_for_android
- defold.com/manuals/ios
- expo.dev/pricing.md
- unity.com/releases/editor/whats-new
- developer.apple.com/programs/whats-included
- docs.codemagic.io/yaml-code-signing/signing-ios, /yaml-code-signing/alternative-code-signing-methods, /billing/pricing
- docs.github.com/en/billing/reference/actions-runner-pricing
- actions/runner-images macos-26-arm64 Readme
- developer.apple.com/xcode-cloud
- docs.fastlane.tools/actions/match, /upload_to_testflight
- developer.apple.com/news/upcoming-requirements
- developer.android.com/studio
- developer.android.com/studio/run/emulator-acceleration
- support.google.com/googleplay/android-developer/answer/11926878, /6112435, /14151465
- newreleases.io (P)

**Lane B, store approval:**
- https://developer.apple.com/programs/enroll/
- https://developer.apple.com/help/account/membership/program-enrollment
- https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview
- https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers
- https://developer.apple.com/distribute/app-review/
- https://www.runway.team/appreviewtimes
- https://developer.apple.com/app-store/review/guidelines/
- https://developer.apple.com/app-store/user-privacy-and-data-use/
- https://developer.apple.com/support/third-party-SDK-requirements/
- https://developer.apple.com/news/upcoming-requirements/?id=07242025a
- https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions
- https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements/
- https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app
- https://support.google.com/googleplay/android-developer/answer/6112435
- https://support.google.com/googleplay/android-developer/answer/14151465
- https://support.google.com/googleplay/android-developer/answer/13628312
- https://support.google.com/googleplay/android-developer/answer/11926878
- https://support.google.com/googleplay/android-developer/answer/10787469
- https://support.google.com/googleplay/android-developer/answer/9898843
- https://support.google.com/googleplay/android-developer/answer/17262077
- https://support.google.com/googleplay/android-developer/answer/14094294
- https://android-developers.googleblog.com/2026/06/android-developer-verification.html
- https://itunes.apple.com/lookup?id=1457283231
- https://play.google.com/store/apps/details?id=com.percent.towerbreaker
- https://tmsearch.uspto.gov

**Lane C, design and assets:**
- https://www.gamedeveloper.com/design/the-math-of-idle-games-part-i
- https://www.gamedeveloper.com/design/the-math-of-idle-games-part-iii
- https://github.com/ac2522/IdleFramework/blob/main/IDLE_GAME_MECHANICS_RESEARCH.md (P)
- https://the-tower-idle-tower-defense.game-vault.net/wiki/Workshop
- https://media.gdcvault.com/gdceurope2016/presentations/Pecorella_Anthony_Quest%20for%20Progress.pdf
- https://gamedesign.gg/articles/idle-and-incremental-game-design/
- https://gamification.gamebizconsulting.com/case-studies/capybara-go/
- https://resources.youcloud.com/agg/en/guide_en/1789/
- https://www.deconstructoroffun.com/blog/2024/4/15/the-magic-of-legend-of-mushroom
- https://www.gamedeveloper.com/design/interview-the-gnorp-apologue
- https://gamedevreports.substack.com/p/gameanalytics-mobile-gaming-benchmarks
- https://pocketgamer.biz/marketing-a-new-mobile-game-where-should-studios-start
- https://blog.playio.co/retention-by-game-genre (P)
- Reddit (P):
  - https://reddit.com/r/TheTowerGame/comments/1092qt2/
  - https://reddit.com/r/TheTowerGame/comments/1lkfz5y/
  - https://www.reddit.com/r/incremental_games/comments/tb42kh/
  - https://www.reddit.com/r/incremental_games/comments/dmp637/
- Hugging Face model cards:
  - https://huggingface.co/Qwen/Qwen-Image-2512
  - https://huggingface.co/Qwen/Qwen-Image-Edit-2511
  - https://huggingface.co/black-forest-labs/FLUX.2-klein-4B
  - https://huggingface.co/black-forest-labs/FLUX.1-schnell
  - https://huggingface.co/Tongyi-MAI/Z-Image-Turbo
  - https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0
  - https://huggingface.co/Wan-AI/Wan2.2-I2V-A14B
  - https://huggingface.co/declare-lab/TangoFlux
- https://ossmodeldb.com/models/qwen-image-2512 (P)
- https://deepwiki.com/black-forest-labs/flux2/2.2-model-variants (P)
- https://github.com/brunocpf/spritekiln
- https://github.com/ZhengPeng7/BiRefNet
- https://github.com/danielgatis/rembg
- Real-ESRGAN repo LICENSE
- https://github.com/ace-step/ACE-Step-1.5
- https://blog.comfy.org/p/ace-step-15-xl-commercial-grade-music
- https://github.com/multimodal-art-projection/YuE
- https://localmodel.run/model/stable-audio-open (P)
- https://stability.ai/license
- https://github.com/hkchengrex/MMAudio
- https://github.com/chr15m/jsfxr
- https://kenney.nl/support
- https://opengameart.org/content/faq

**Report-writer conflict lookups (2026-11-13):**
- https://registry.npmjs.org/@capacitor/core (dist-tags: latest 8.6.2, next 9.0.0-rc.0; V)
- https://ionic.io/blog/wp-json/wp/v2/posts/6904 ("The Road to Capacitor 9", 2026-08-28: "forecasted to launch at the end of November"; V)
- https://capacitorjs.com/docs/next/updating/9-0 (Cap 9 requirements; V, pre-release doc)
- https://forum.godotengine.org/t/how-to-target-latest-android-sdk/142631 (Godot 4.7 target SDK 36 default; P)
