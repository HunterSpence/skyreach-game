# Lane B — TestFlight, App Store review, Google Play (searcher, Fable 5.2, 2026-11-13) — VERBATIM

**Agent:** web-searcher subagent, model `claude-fable-5-2`. All pages read 2026-11-13; Apple and Google help pages carry no publish date unless one is given.

## (a) Timeline: no accounts to live on both stores

| Step | Duration | Cost |
|---|---|---|
| 1. Apple Developer Program, individual | Apple: contact them if no confirmation "within 24 hours of your purchase". Forum reports of 4-day identity-verification stalls (PLAUSIBLE). | 99 USD/yr |
| 2. Play Console personal account | Identity + device verification time NOT FOUND on official pages. | US$25 once |
| 3. App Store Connect record, internal TestFlight | Minutes to hours after build processing; no review. | 0 |
| 4. Play closed test | 14 continuous days with 12 testers; start this early, it is the critical path. | 0 |
| 5. External TestFlight (optional) | First build needs review; "often ~24h" per third parties (PLAUSIBLE). One forum report of more than 48h waiting. | 0 |
| 6. Play production-access application | "usually takes seven days or less" | 0 |
| 7. App Store review | Apple: 50% under 24h, 90% under 48h. Runway (third-party) average wait in Nov 2026: 20h 8m. | 0 |

Realistic total is about 4–5 weeks, gated by Play. Fixed cost is 124 USD in year one.

Sources, all VERIFIED:
- **Apple fee and enrollment:** "The Apple Developer Program is 99 USD per membership year." You need an Apple Account with two-factor authentication, legal age of majority, and your legal name, which "will be displayed as the seller name". https://developer.apple.com/programs/enroll/
- **Card must be your own:** otherwise "your enrollment will be delayed and you'll be asked for a copy of your government-issued photo identification". https://developer.apple.com/help/account/membership/program-enrollment
- **TestFlight limits:** "external testers (up to 10,000 people) and internal testers (up to 100 App Store Connect users)"; "You can test a build for up to 90 days"; "A review is required only for the first build." https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview
- **Public links:** tester limit "between 1 and 10,000"; "up to six builds for TestFlight App Review within a 24-hour period". https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers
- **Review time:** "at least 50% of submissions in less than 24 hours and 90% in less than 48 hours". https://developer.apple.com/distribute/app-review/ and https://www.runway.team/appreviewtimes
- **Play fee:** "US$25 one-time registration fee"; "does not accept prepaid cards"; you "may be asked for a valid government ID and a credit card, both under your legal name". https://support.google.com/googleplay/android-developer/answer/6112435

## (b) Apple review-risk checklist

Guidelines page: https://developer.apple.com/app-store/review/guidelines/ ("Last Updated: October 16, 2026"). All VERIFIED unless marked.

- **2.1 App Completeness, top rejection cause:** "over 40% of unresolved issues are related to guideline 2.1" (crashes, placeholder content). https://developer.apple.com/distribute/app-review/ A third-party analysis of 285 cases puts 2.1 at 24%, 4.3 at 12%, 5.1.1 at 8% (PLAUSIBLE, dev.to snippet only).
- **4.2 Minimum Functionality (Capacitor risk):** the app must "elevate it beyond a repackaged website"; needs "lasting entertainment value". A real game with bundled local assets is the defence.
- **4.1 Copycats:** "Don't simply copy the latest popular app… or make some minor changes to another app's name or UI". 4.1(c): you cannot use another developer's "icon, brand, or product name in your app's icon or name".
- **4.3 Spam:** "Don't submit apps that are indistinguishable from what's already widely available." Idle and tower games are a crowded category.
- **2.3.7 Naming:** "Choose a unique app name… App names must be limited to 30 characters"; no "trademarked terms, popular app names".
- **3.1.1 IAP:** remove-ads and starter packs must use in-app purchase; purchased currencies "may not expire". Loot boxes "must disclose the odds of receiving each type of item to customers prior to purchase".
- **5.1.2 Tracking and ad SDKs:** "You must receive explicit permission from users via the App Tracking Transparency APIs to track their activity." The app may not gate functionality or rewards on enabling tracking. Privacy labels must cover SDK data. https://developer.apple.com/app-store/user-privacy-and-data-use/
- **Privacy manifests:** "You must include the privacy manifest for any SDK listed below when you submit new apps". Capacitor and Cordova are on the list. https://developer.apple.com/support/third-party-SDK-requirements/
- **Age rating:** the new system (4+, 9+, 13+, 16+, 18+) has been in force "Since January 31, 2026". https://developer.apple.com/news/upcoming-requirements/?id=07242025a The questionnaire covers Advertising and Loot Boxes; loot boxes appear under the 9+ tier. https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions Social-media questions were added July 9, 2026 and required from September 2026 (PLAUSIBLE, MacObserver 2026-09-13, not read on apple.com).
- **EU DSA trader status:** self-assessed. "if you're a hobbyist… with no intention of commercializing it, you may not be considered a trader". Ads plus IAP point to trader. Individual traders must display "Address or P.O. Box, Phone number, Email address". Distributing outside the EU avoids it. https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements/

## (c) Play-specific gotchas (all VERIFIED)

- **Closed test is 12 testers for 14 days, not 20.** "At least 12 testers must be opted in… continuously for the preceding 14 days." A tester who opts out and back in restarts their count. Open testing only unlocks after production access. You must summarize tester feedback in the application. https://support.google.com/googleplay/android-developer/answer/14151465
- **Device verification:** personal owners "must verify access to an Android device using the Play Console mobile app before publishing". (answer/6112435)
- **Home address goes public:** Google shows "your legal name, your country… and developer email address"; "If you decide to monetize on Google Play then Google will display your full address." https://support.google.com/googleplay/android-developer/answer/13628312
- **Target API:** "Starting August 31, 2026: New apps and app updates must target Android 16 (API level 36) or higher". The extension window to November 1, 2026 has passed. https://support.google.com/googleplay/android-developer/answer/11926878
- **Data safety form:** required for closed, open and production tracks, internal testing exempt; it must include "data collected and handled through any third-party libraries or SDKs". https://support.google.com/googleplay/android-developer/answer/10787469
- **IARC rating:** "Apps without a content rating will be removed from the Play Store." https://support.google.com/googleplay/android-developer/answer/9898843
- **Android developer verification:** Play apps must be registered in Play Console ("99% of apps on Play have been registered automatically"). Enforcement began September 30, 2026 in Brazil, Indonesia, Singapore and Thailand, with global expansion "in 2027". https://android-developers.googleblog.com/2026/06/android-developer-verification.html (posted 18 June 2026, updated July 15, 2026)

## Naming and trademark

- **App Store name check:** creating the app record reserves the name. "If another developer is using the app name and you have trademark rights to it, you can submit a claim." https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app
- **Existing "Tower Breaker":** Apple's lookup API shows "Tower Breaker - Hack & Slash" (id1457283231, bundle `com.percent.towerbreaker`, released 2019-04-06, last updated 2025-02-06) with seller "Crater Co., Ltd." and artist "111%". Play lists it under "111%" with 1M+ downloads, updated Nov 25, 2025. https://itunes.apple.com/lookup?id=1457283231 and https://play.google.com/store/apps/details?id=com.percent.towerbreaker
- **Other uses of the phrase:** "Tenga Tower Breaker" and "Corn Tower Breaker" coexist on the App Store (search API). The bare identical name is taken, and 4.1(c)/2.3.7 make a near-identical name a rejection and takedown risk.
- **USPTO:** the free search is at https://tmsearch.uspto.gov. My unofficial query of its backend returned no "TOWER BREAKER" wordmark (PLAUSIBLE only, the query syntax is unverified; repeat by hand). "TOWER DEFENSE" is a live class 9 registration held by COM2US (sn 77204813). Unregistered common-law rights from seven years of use were not assessed.

## AI-generated assets

- **Apple:** the guidelines contain no "AI-generated" or "generative" asset-disclosure rule (full-text search of the page). The only AI mention is 5.1.2, sharing personal data "with third-party AI".
- **Play store-listing assets:** a self-declaration checkbox applies to "Images and videos used in your Store listings, Promotional content"; "Declared assets will be AI-labeled on the Google Play Store". https://support.google.com/googleplay/android-developer/answer/17262077 (undated; an "April 2026" start is third-party, UNVERIFIED)
- **Play in-app content:** the AI-Generated Content policy targets apps that generate content (chatbots, image generators), not games shipping pre-made AI art. https://support.google.com/googleplay/android-developer/answer/14094294

## Not found / dead ends

- Official Beta App Review duration.
- Official Play identity-verification duration.
- `apps.apple.com` product page returned empty to curl (fetcher issue; used the iTunes lookup API instead).
- Web search for a "TOWER BREAKER" USPTO registration returned nothing relevant.

## DISCOVERIES
- apple.com review-time wording: the live page now says 50% under 24h and 90% under 48h, weaker than the older "90% in 24h" most blogs still repeat.
- itunes.apple.com lookup/search API returns seller, bundle ID and dates as JSON when `apps.apple.com` pages come back empty to curl.
- tmsearch.uspto.gov backend POST `/prod-stage-v1-0-0/tmsearch` accepts Elasticsearch-style `query_string` JSON without auth; field names undocumented, so zero hits = weak evidence.
- support.google.com answer/17262077: new Play Console AI-label checkbox for store-listing assets, absent from most 2026 guides.
