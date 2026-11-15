# Lane A — engine/stack + no-Mac iOS pipeline + Windows install list (searcher, Fable 5.2, 2026-11-13) — VERBATIM

**Agent:** web searcher (lane A), model `claude-fable-5-2`. All pages read 2026-11-13. Ranking order is my judgment from the facts below; labels: V = VERIFIED on page, P = PLAUSIBLE (search snippet only).

## (a) Ranked stacks

| # | Stack | Cost | Why |
|---|---|---|---|
| 1 | **Phaser 4.2.1 + Capacitor 8.6.2** (Vite, TypeScript) | $0, MIT | All-text code, iPhone-testable in Safari from Windows, current ads/IAP plugins |
| 2 | PixiJS 8.23.0 + Capacitor | $0, MIT | Same pipeline; renderer only, so more hand-built game plumbing |
| 3 | Godot 4.7.2 | $0, MIT | Native runtime and text scene files, but iOS export needs a Mac and plugins are community-run |
| 4 | Expo SDK 58 + react-native-skia 2.14.0 | $0; 15 iOS builds/month free | Easiest no-Mac build service; weakest game tooling |
| 5 | Flutter + Flame 1.38.2 | $0 | Code-first Dart; smaller game ecosystem |
| 6 | Defold 1.14.1 | $0 | iOS bundling is Mac-only; Lua plus editor |
| 7 | Unity 6000.6.9f1 | Free under $200k revenue; Pro $2,310/seat/yr (P) | Best ad SDKs, but GUI-heavy and binary-ish assets |
| 8 | Cocos Creator 3.8.8 | $0 | Editor-centric; last engine release was Dec 2025 |

- **Phaser:** 4.0.0 shipped 2026-04-10; latest is 4.2.1 (2026-07-09), so start on v4, not v3 (V: registry.npmjs.org/phaser; github.com/phaserjs/phaser/releases; phaser.io/download/stable). Phaser says v4 is "built on a brand-new, highly efficient WebGL renderer" (P, changelog snippet).
- **Capacitor:** 8.6.2 published 2026-11-12; 9.0.0-rc.0 is dated 2026-11-12, so stay on 8 for now (V npm; P newreleases.io). It needs "NodeJS 22 or greater", "Xcode 26.0+", "Android Studio Otter | 2025.2.1 or newer"; iOS 15+, Android API 24+; "uses WKWebView" (V: capacitorjs.com/docs/updating/8-0, /docs/ios, /docs/android).
- **Plugins (npm, V):**
  - `@capacitor-community/admob` 8.3.0 (2026-10-29)
  - `@revenuecat/purchases-capacitor` 14.1.0 (2026-11-05), wrapping StoreKit and Play Billing
  - `@capacitor/preferences` 8.0.1 for local saves
  - `break_eternity.js` 2.2.1 (2026-11-08); `break_infinity.js` 2.2.0 (2023-02-26, stale but stable)
- **RevenueCat:** "Pay nothing for up to $2,500 in monthly tracked revenue. Then pay 1%" (V: revenuecat.com/pricing).
- **Cloud save:** `@openforge/capacitor-game-connect` covers sign-in, leaderboards and achievements only; `@idleflowgames/capacitor-play-games` has `saveSnapshot` but is Android-only (P). I found no maintained iCloud save plugin.
- **Godot:** "You must export for iOS from a computer running macOS with Xcode installed" (V: docs.godotengine.org/en/stable/tutorials/export/exporting_for_ios.html). 4.7.2 is dated 2026-08-18; 4.8 is in beta (V godotengine.org/download/windows; P). AdMob plugin poingstudios v5.1.0 (2026-09-13); RevenueCat via community `godot-x/revenuecat` (P).
- **Defold:** "Bundling a game for iOS is available only on Mac version of the Defold Editor" (V: defold.com/manuals/ios).
- **Expo:** Free plan gives "15 Android and 15 iOS builds", low-priority queue (V: expo.dev/pricing.md).
- **Unity:** 6000.6.9f1 released 2026-11-12 (V: unity.com/releases/editor/whats-new). Build Automation free tier: one snippet says 100 Mac minutes/month, but the support article I read (updated 2026-02-25) lists only "200 Windows build minutes". Sources disagree.
- **NOT FOUND:** any quantified WKWebView memory ceiling or measured Phaser 4 fps on iPhone. Only forum threads and Phaser's 3.60-era mobile benchmarks turned up. Test on the real device early.

## (b) No-Mac iOS pipeline

1. **Apple Developer Program: "99 USD per membership year"** (V: developer.apple.com/programs/whats-included). Enrol in a browser.
2. **App Store Connect API key.** Users and Access > Integrations > App Store Connect API; download the `.p8` once and note the Issuer ID and Key ID (V: docs.codemagic.io/yaml-code-signing/signing-ios).
3. **Pick a builder:**
   - **Codemagic free (recommended):** "500 free minutes per month on macOS M2 machines", then $0.095/min, one parallel build (V: docs.codemagic.io/billing/pricing). Signing with no Mac: `app-store-connect fetch-signing-files "$BUNDLE_ID" --type IOS_APP_STORE --create`, then `keychain add-certificates` and `xcode-project use-profiles` (V: /yaml-code-signing/alternative-code-signing-methods). Xcode 26.x and 27.x images are listed.
   - **GitHub Actions:** macOS standard runner is $0.062/min. GitHub Free includes "$12 USD" of compute per month for private repos, "a monetary amount, not a fixed number of minutes" (V: docs.github.com/en/billing/reference/actions-runner-pricing; .../product-billing/github-actions). My arithmetic: $12 ÷ $0.062 ≈ 193 macOS minutes, roughly a 10x burn rate versus Linux at $0.006. Public repos are free. `macos-26` has Xcode 26.6 as default (V: actions/runner-images macos-26-arm64 Readme).
   - **Xcode Cloud:** 25 compute hours/month included with membership, but "configure a workflow in Xcode", so it needs a Mac to set up (V: developer.apple.com/xcode-cloud).
4. **Signing and upload on GitHub Actions:** fastlane `match` and `upload_to_testflight` both accept `api_key_path`: "Uses official App Store Connect API / No need for 2FA" (V: docs.fastlane.tools/actions/match, /upload_to_testflight).
5. **TestFlight** on the iPhone installs the build.
6. **SDK floor:** "Since April 28, 2026 Apps uploaded to App Store Connect must be built with Xcode 26 or later using an SDK for iOS 26"; uploads must also target iOS 13 or later (V: developer.apple.com/news/upcoming-requirements). An April 2027 step to the 27 SDKs is P only.

UNVERIFIED: whether `npx cap add ios` runs cleanly on Windows. Safest is to generate the `ios/` folder on the CI runner and commit it.

## (c) Windows install list (stack 1; Godot extras after)

1. **Node 24 and pnpm:** already installed; Capacitor needs 22 or higher (V).
2. **Project packages:** `phaser@4.2.1`, `vite@8.3.8`, `typescript`, `@capacitor/core`, `@capacitor/cli`, `@capacitor/android`, `@capacitor/ios` (all 8.6.2), plus the plugins in (a) (V npm).
3. **Android Studio Rabbit 2 | 2026.2.2 Patch 1** from developer.android.com/studio (V). No separate JDK: "Android Studio will automatically install the proper JDK for you" (V: capacitorjs.com/docs/getting-started/environment-setup). Third-party guides say JDK 21 (P).
4. **SDK Manager:** Android SDK Platform 36, Build-Tools, Platform-Tools, Emulator, and an API 36 system image. Play requires "New apps and app updates must target Android 16 (API level 36)" since 2026-08-31 (V: support.google.com/googleplay/android-developer/answer/11926878).
5. **Emulator acceleration:** "Turn Windows features on or off", tick "Windows Hypervisor Platform", reboot; check with `emulator -accel-check`. Do not install AEHD: it "will be sunset on December 31, 2026" (V: developer.android.com/studio/run/emulator-acceleration). The existing adb also works with a real Android phone.
6. **iPhone without a Mac:** run `vite --host` and open the LAN URL in iPhone Safari. Service-worker/PWA install needs HTTPS (a dev certificate or tunnel); UNVERIFIED this session. Native plugins (ads, IAP) can only be tested via TestFlight.
7. **Google Play:** "US$25 one-time registration fee" (V: answer/6112435). New personal accounts need a closed test with "a minimum of 12 testers… for at least 14 days" before production (V: answer/14151465). Plan for this early.

**Godot alternative:** Godot 4.7.2 from godotengine.org; OpenJDK 17; `sdkmanager "platform-tools" "build-tools;35.0.1" "platforms;android-35" "cmdline-tools;latest" "cmake;3.10.2.4988404" "ndk;28.1.13356709"` (V: docs.godotengine.org exporting_for_android). The docs still say Platform 35 while Play requires target 36. I did not resolve that.

**Searches that found nothing useful:** WKWebView memory limits and real-world fps for Capacitor games; an iCloud save plugin for Capacitor; an official RevenueCat SDK for Godot.

## DISCOVERIES
- docs.github.com: Actions free allowance is now stated in dollars ($12/month on Free, $18 on Pro), not minutes or multipliers ⇒ old "2,000 minutes, 10x macOS" figures are stale; convert using $0.062/min.
- docs.codemagic.io, expo.dev: both serve Markdown for agents (append `.md`; `/pricing.md`).
- developer.android.com: AEHD sunset 2026-12-31; WHPX is the only Windows emulator accelerator going forward.
- capacitorjs.com: Capacitor 9 at rc.0 as of 2026-11-12, stable forecast late November (P) ⇒ starting on 8.6.x means a migration within weeks.
