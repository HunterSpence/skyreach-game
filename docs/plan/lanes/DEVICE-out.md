# DEVICE lane: real-iPhone testing from Windows, WebKit fidelity, iOS limits (searcher, Fable 5.2, 2026-11-13)

Orchestrator re-check (2026-11-13, Playwright 1.64.1 WebKit on this PC):
- `AudioContext` and `webkitAudioContext` are undefined; WebGL2 = true; `navigator.vibrate` is undefined; `maxTouchPoints` = 0. Matches the lane.
- Newest device descriptors are iPhone 17 / 17e / 17 Pro / 17 Pro Max; there is no iPhone 18. Matches the lane.
- The pymobiledevice3 docs say: "webinspector cdp bridges Apple's Web Inspector protocol to the Chrome DevTools Protocol (CDP)". Prerequisites are "connect the device over USB, unlocked and trusted" and "no tunnel, Developer Mode or disk image is needed". The iOS ≥ 18 toggle is Settings → Apps → Safari → Advanced → Web Inspector. Matches the lane.

## Decisions this lane drives
1. **Playwright WebKit (Windows)** is for layout, logic and tap-flow regressions only. Audio, safe areas, standalone mode, haptics, WebGPU and performance are verified on the real phone.
2. **The game must run with no Web Audio** (it is absent in test WebKit). Audio must fail soft, and tests must not count audio.
3. **Real-device lane:** iTunes (apple.com build) → fix Trust → turn on Web Inspector → `pymobiledevice3 webinspector cdp`
   → Playwright `chromium.connectOverCDP('http://127.0.0.1:9222')` against Safari on Hunter's iPhone.
   - It gives console logs, JS evaluate and screenshots on the real device. Whether clicks arrive as touch events is unknown.
   - It is blocked until the phone trusts the PC.
4. **Haptics:** `navigator.vibrate` is unsupported on iOS. The switch-checkbox trick only works on a direct tap of a native switch
   on iOS 26.5+. ⇒ Treat haptics as optional; feedback must be visual and audio.
5. **Saves:** Home Screen web apps are exempt from the 7-day ITP eviction, and their storage is isolated from Safari, so a save made in
   a Safari tab does not carry into the installed app. ⇒ Call `navigator.storage.persist()`. The export code is the bridge between the two.
6. **Simulation:** delta-time based and suspend-safe. Low Power Mode throttles rAF to 30 fps (older WebKit bug; unverified on iOS 26).
7. **Phaser 4:** avoid Container `addMask()` filters (#7306 FPS drop). Check Text over transparency on the device (#7392, older iPadOS).

## Lane output (verbatim, condensed headings)
Full text was returned in the session. The key sources:
- ios-webkit-debug-proxy v1.9.3 (2026-11-09): https://github.com/google/ios-webkit-debug-proxy
- remotedebug-ios-webkit-adapter: archived 2021.
- ios-safari-remote-debug-kit (2026-09-17): https://github.com/HimbeersaftLP/ios-safari-remote-debug-kit
- pymobiledevice3 webinspector CDP: https://doronz88.github.io/pymobiledevice3/latest/guides/webview-debugging/
- inspect.dev: free tier is 2 × 15-min sessions/day; $79/yr Pro. https://inspect.dev/pricing
- Apple Trust troubleshooting: https://support.apple.com/en-us/108643 (2026-08-12) and https://support.apple.com/en-us/109054 (2025-12-04).
  Open Apple Devices/iTunes, then Reset Location & Privacy, then a data cable and another port. "The alert message appears when you back up your device" (iOS 16+).
- Playwright docs, isMobile/hasTouch: https://github.com/microsoft/playwright/blob/main/docs/src/api/params.md
- Playwright docs, WebKit ≠ branded Safari: https://github.com/microsoft/playwright/blob/main/docs/src/browsers.md
- Playwright #43004, Windows WebKit variable-font weight (fixed upstream 2026-10-27).
- WebKit tracking prevention / Home Screen exemption: https://webkit.org/tracking-prevention/
- WebKit storage policy: https://webkit.org/blog/14403/updates-to-storage-policy/
- Safari 26 Home Screen web apps: https://webkit.org/blog/17333/webkit-features-in-safari-26-0/
- MDN compat for vibrate, GPU and WebGL2 (browser-compat-data).
- ios-haptics PR #12 (2026-09-08), iOS 26.5 direct-tap requirement.
- WebKit bug 168837, rAF at 30 fps in Low Power Mode.
- Phaser #7392 and #7306: https://github.com/phaserjs/phaser/issues
