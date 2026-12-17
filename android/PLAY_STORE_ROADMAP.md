# Google Play roadmap

Step by step from a fresh developer account to THRUSTLINE live on Google Play. Tick the boxes as you
go. [README.md](README.md) explains how the app works and how to build it;
[STORE_LISTING.md](STORE_LISTING.md) holds every word and answer Play Console asks for.

## At a glance

| | |
| --- | --- |
| What ships | A Trusted Web Activity: a native shell that opens https://thrustline-drab.vercel.app full screen in Chrome |
| Package name | `io.github.arpanpatra111.thrustline` (permanent after the first upload) |
| Size | Release APK about 215 KB, App Bundle about 310 KB. Users download about 200 KB |
| Android | 7.0 (API 24) and newer, targets Android 16 (API 36) |
| Permissions | Internet, network state. No ads, no advertising ID, no in-app purchases |
| Privacy policy | https://arpan111.vercel.app/thrustline/privacy |
| Data safety page | https://arpan111.vercel.app/thrustline/data-safety |
| Privacy contact | thispc119@gmail.com |
| Cost | US$25 once, for the developer account. Hosting stays on the free tiers |

## Timeline

| Phase | Your time | Waiting |
| --- | --- | --- |
| 1. Developer account | 1 hour | 1 to 7 days for identity checks |
| 2. Keys and release build | 30 minutes | none |
| 3. Policies live | done | none |
| 4. Create the app and App content | 2 hours | none |
| 5. Store listing and graphics | 3 hours | none |
| 6. Internal testing and asset links | 1 hour | minutes |
| 7. Closed testing | 1 hour, then a few minutes a day | 14 days, at least 12 testers |
| 8. Production access | 30 minutes | about 7 days for Google's answer |
| 9. Production release | 30 minutes | 1 to 7 days for review |

Plan for about four weeks from the first step to the public listing. The 14-day closed test is the
part nobody can speed up, so start recruiting testers while the account is being verified.

---

## Phase 1. Developer account

- [ ] Go to https://play.google.com/console/signup and sign in with the Google account that will own
      THRUSTLINE for good. A separate account just for publishing is easier to hand over later.
- [ ] Choose **Personal** account. An organisation account needs a D-U-N-S number and a registered
      business, and is only worth it if you form one.
- [ ] Pay the US$25 registration fee.
- [ ] Verify your identity with a government ID. The legal name on the ID becomes the developer's
      name on record; the public developer name can be different (for example "Arpan Patra").
- [ ] Verify the contact email and phone number.
- [ ] Verify access to a real Android phone: install the **Google Play Console** app on your phone and
      sign in with the same account when Play Console asks.
- [ ] In **Settings → Developer account → Account details**, set:
  - Developer name: `Arpan Patra` (shown under the app name on Play; the privacy policy names the
    same person, which Google requires)
  - Contact email shown to users: `thispc119@gmail.com`
  - Website: `https://thrustline.pages.dev`

Android developer verification (Google's 2026 rule that every Android app is registered to a
verified developer) is covered by the steps above for apps on Play. If Play Console Home ever shows
an unregistered app, register it there.

## Phase 2. Keys and the release build

- [ ] Confirm the package name once more: `io.github.arpanpatra111.thrustline` in
      `app/build.gradle.kts`. It can never change after the first upload.
- [ ] Create the upload key (store the `.jks` file and its passwords in a password manager and one
      offline backup; never commit it):

      keytool -genkeypair -v -keystore C:/Users/Arpan/thrustline-upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000

- [ ] Create `android/keystore.properties` (already ignored by git):

      storeFile=C:/Users/Arpan/thrustline-upload.jks
      storePassword=...
      keyAlias=upload
      keyPassword=...

- [ ] Build the bundle from `android/`:

      ./gradlew clean bundleRelease

      Output: app/build/outputs/bundle/release/app-release.aab (about 310 KB)

- [ ] Note the upload key's SHA-256 for later (Phase 6):

      keytool -list -v -keystore C:/Users/Arpan/thrustline-upload.jks -alias upload

- [ ] Optional: install a signed APK on your own phone first with
      `./gradlew assembleRelease` and `adb install -r app/build/outputs/apk/release/app-release.apk`.
      Until Phase 6 it shows a URL bar above the game; that is expected.

Play only accepts `.aab` files for new apps. Google re-signs every install with its own app signing
key (Play App Signing), so a lost upload key can be reset; a lost app signing key cannot, which is
why Google keeps it.

## Phase 3. Privacy policy and data safety pages

Already live. Check both before Phase 4:

- [ ] https://arpan111.vercel.app/thrustline/privacy opens without a login, in a private browser
      window, and is not a PDF.
- [ ] https://arpan111.vercel.app/thrustline/data-safety opens the same way.
- [ ] Both say "Updated 17 December 2026" or later, name Arpan Patra as the developer, and give
      thispc119@gmail.com for deletion requests.

The same text is published on https://thrustline.pages.dev/privacy/ and
https://thrustline.pages.dev/data-safety/. Keep the four pages and STORE_LISTING.md in step: when the
game starts keeping something new, update the THRUSTLINE site first, copy the pages word for word to
the portfolio (`Svelte/src/lib/legal/docs/thrustline-*.md` in the portfolio repository, with the date
in the page files and `src/lib/seo/pages.ts`), then update the Data safety form in Play Console.

If the portfolio moves to its own domain, keep the old address redirecting and change the privacy
policy URL in Play Console the same day.

## Phase 4. Create the app and fill in App content

- [ ] **Home → Create app**
  - App name: `THRUSTLINE: Jetpack Shooter`
  - Default language: English (United States)
  - App or game: **Game**
  - Free or paid: **Free** (a free app can never become paid)
  - Accept the Developer Program Policies and US export laws declarations.

Then open **Policy and programs → App content** and answer every section. The answers are in
STORE_LISTING.md; the short version:

| Section | Answer |
| --- | --- |
| Privacy policy | `https://arpan111.vercel.app/thrustline/privacy` |
| App access | All functionality is available without special access |
| Ads | No, the app does not contain ads |
| Content rating | IARC questionnaire, category **Game**. Violence: cartoon or fantasy, no blood. Users interact: yes (callsigns, preset stickers and quick-chat lines, no free text or voice). No location sharing, no purchases, no gambling. Expect PEGI 7 / ESRB Everyone 10+ / IARC 7+ or similar |
| Target audience | **13 to 15, 16 to 17, 18 and over**. Do not pick any age under 13: that brings in the Families policy |
| Appeal to children | No, the store listing is not designed to appeal to children |
| News app | No |
| COVID-19 contact tracing | No |
| Data safety | See below |
| Government app | No |
| Financial features | None |
| Health | None |
| Advertising ID | No, the app does not use an advertising ID |

**Data safety form** (Play Console walks through it in four steps):

1. Data collection and security
   - Does your app collect or share any of the required user data types? **Yes**
   - Is all of the user data collected by your app encrypted in transit? **Yes**
   - Which of the following methods of account creation does your app support? **My app does not allow users to create an account**
   - Do you provide a way for users to request that their data is deleted? **Yes**, and give
     `https://arpan111.vercel.app/thrustline/privacy#deleting-your-data` if a URL is asked for.
2. Data types: tick exactly these
   - Personal info → **Name** (the callsign)
   - App activity → **Other user-generated content** (friends list, reports)
   - App activity → **Other actions** (progress, ranked record, wearables, fair-play records)
   - App info and performance → **Crash logs**
   - App info and performance → **Other app performance data** (connection ping)
   - Device or other IDs → **Device or other IDs** (the random player ID)
3. For each type: **Collected: yes. Shared: no. Processed ephemerally: no.** Required or optional
   and the purposes are in the table in STORE_LISTING.md. Only fair-play records add
   **Fraud prevention, security and compliance**; everything else is **App functionality** only.
4. Preview, then save. The preview should match https://arpan111.vercel.app/thrustline/data-safety.

Hosting providers (Oracle Cloud, Clockwork Labs, Vercel, Cloudflare) are service providers, which
Google does not count as sharing.

## Phase 5. Store listing

**Grow → Store presence → Main store listing.** Text from STORE_LISTING.md.

- [ ] App name, short description (80 characters) and full description (4,000 characters).
- [ ] App icon: 512 × 512 PNG, 32-bit, no transparency needed, square corners (Play rounds them).
      Export it from `client/public/icon.svg`.
- [ ] Feature graphic: 1024 × 500 PNG or JPG, no transparency. A real gameplay frame with the logo;
      keep anything important away from the edges.
- [ ] Phone screenshots: 2 to 8, landscape 16:9, at least 1080 px on the short side, from real
      matches (filmed the way promo clips are, full screen, no mock-ups or device frames).
- [ ] Optional: 7-inch and 10-inch tablet screenshots (needed to be featured on tablets and
      Chromebooks).
- [ ] Optional: a YouTube gameplay video (public or unlisted, ads off, landscape).
- [ ] **Store settings**: Category **Game → Action**; tags Action, Shooter, Multiplayer, Arcade,
      Casual; contact email `thispc119@gmail.com`; website `https://thrustline.pages.dev`.
- [ ] **Countries**: all countries, or start with India if you want a smaller first audience.

Google rejects listings with ranking claims ("best", "#1"), prices or calls to action in the
graphics, and screenshots that are not of the app. Keep the text factual, as it is now.

## Phase 6. Internal testing and asset links

- [ ] **Test and release → Testing → Internal testing → Create new release**. Upload
      `app-release.aab`. Release name `1 (1.0.0)`. Release notes from STORE_LISTING.md.
- [ ] Add yourself as a tester (an email list) and open the opt-in link on your phone. Install from
      Play.
- [ ] Open **Test and release → Setup → App signing** and copy the **app signing key certificate**
      SHA-256.
- [ ] Put both fingerprints into `client/public/.well-known/assetlinks.json` (app signing first,
      upload key second), in the format shown in README.md → Asset links.
- [ ] Deploy the game website (`npm run deploy` from the repository root) and check:

      https://thrustline-drab.vercel.app/.well-known/assetlinks.json
      https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://thrustline-drab.vercel.app&relation=delegate_permission/common.handle_all_urls

- [ ] Clear the app's storage (or reinstall), open it, and check on a real phone:
  - [ ] no URL bar above the game
  - [ ] landscape and full screen, including around a notch
  - [ ] a room invite link (`https://thrustline-drab.vercel.app/?room=ABCD`) tapped in WhatsApp or
        Gmail opens the app straight into the room
  - [ ] airplane mode shows the offline screen, and Retry works once back online
  - [ ] the back button leaves the game cleanly
  - [ ] a full match with touch controls, sound on, at steady frame rate
- [ ] Read the **pre-launch report** (Quality → Android vitals → Pre-launch report) once it
      appears. Warnings about the TWA's browser activities are normal; crashes are not.

## Phase 7. Closed testing (14 days, at least 12 testers)

Personal accounts created after 13 November 2023 must run this test before they can publish.

- [ ] Recruit 15 to 20 people, not just 12: if anyone opts out during the 14 days the count can drop
      below 12. Friends, classmates, and players from the game's community are best. They need an
      Android phone and a Google account (Gmail or Workspace).
- [ ] Make a Google Group (for example `thrustline-testers@googlegroups.com`) and add them, or use
      an email list in Play Console. A group is easier to grow.
- [ ] **Testing → Closed testing → Create track** (or use the default "Alpha"). Testers: the group.
      Countries: the same as production. Promote the internal release into it.
- [ ] Send testers the **web opt-in link** and the Play listing link, with a short message: join,
      install from Play, play a few matches every few days, and send feedback through the
      private feedback box on the listing or by email.
- [ ] Day 1: check **Closed testing → Testers** shows at least 12 opted in. Write the date down.
- [ ] During the 14 days, keep the test alive:
  - [ ] host a group match night or two, so testers actually play together
  - [ ] publish at least one update (web fixes ship with `npm run deploy`; a shell change needs a
        higher `versionCode` and a new bundle in the closed track)
  - [ ] keep notes of what testers reported and what you changed; Phase 8 asks for them
- [ ] Do not remove testers or pause the track until production access is granted.

Google has turned down applications where testers installed the app and never opened it. Real play
over the two weeks is what passes.

## Phase 8. Apply for production access

After 14 full days with 12 or more testers opted in, **Dashboard → Apply for production** unlocks.
Answer honestly and in detail; short answers are a common reason for refusal. Notes for each part:

- **About your closed test**: how you recruited testers (friends, classmates, community), how many
  joined, that they played multiplayer matches together, and how feedback came in (Play's private
  feedback, email, GitHub issues).
- **Feedback and changes**: name two or three real issues testers raised and what you changed, with
  dates.
- **About your app**: a fast online jetpack shooter for up to 12 players, free with no ads or
  purchases, for players 13 and over. It needs an internet connection; the app opens the game in
  Chrome so updates reach everyone instantly.
- **Production readiness**: what you tested (devices, Android versions, low-end phones, invite
  links, offline screen), and that crashes in Android vitals are zero or explained.

Review takes about seven days. If Google declines, it says why; run the test longer with more active
testers and apply again.

## Phase 9. Production release

- [ ] **Production → Create new release → Add from library**: pick the tested bundle.
- [ ] Countries as chosen in Phase 5.
- [ ] Staged rollout: start at 20 %. Watch Android vitals (crash rate under 1.09 %, ANR rate under
      0.47 % are Google's bad-behaviour thresholds) and reviews for two days, then go to 100 %.
- [ ] Send for review. New apps usually take one to seven days; you get an email either way.
- [ ] When it is live:
  - [ ] set `PLAY_LIVE = true` in `site/src/config.ts` and deploy the website (`npm run deploy` in
        `site/`), so the download page links to Play
  - [ ] share the Play link: `https://play.google.com/store/apps/details?id=io.github.arpanpatra111.thrustline`
  - [ ] keep the closed test group: it is a ready-made beta channel for future shell releases

## After launch

**Every week**
- [ ] Reply to reviews (Play Console → Ratings and reviews). Replies are public.
- [ ] Glance at Android vitals and the game's own crash reports.

**Data requests** (answer within 30 days, as the privacy policy promises)
- [ ] Find the player: open the tunnel (`node scripts/tunnel.mjs`) and run
      `spacetime sql thrustline --server http://127.0.0.1:3100 "SELECT identity, name, xp FROM profile WHERE name = '<callsign>'"`.
      If several share the callsign, the level (from XP) narrows it down; ask the player for more if
      it is still unclear.
- [ ] Back up first (`profile`, `season_board`, `transfer_key` into `promo/backups/<date>/`).
- [ ] Delete with `0x<identity>` in place of `X`, on the home server: `profile`, `rating_board`,
      `season_board`, `trophy` (owner), `transfer_key`, `link_code` (owner), `account_link` (owner),
      `friend` (owner, and rows where friend = X), `challenge` (owner), `client_error`, `cooldown`.
      Keep `suspect` and `ban` only while a suspension is still running. Then on Maincloud
      (`thrustline-global`): `DELETE FROM guest WHERE owner = '<identity hex>'`.
- [ ] Reply to the player that it is done.

**When something changes**
- [ ] Game changes ship with the website and need nothing on Play.
- [ ] A change inside `android/`: raise `versionCode` and `versionName` in `app/build.gradle.kts`,
      `./gradlew bundleRelease`, upload to the closed track, then promote to production.
- [ ] The game starts storing something new: update the privacy and data safety pages on both
      websites and the Data safety form in Play Console before, or with, the change.
- [ ] Each year before 31 August: raise `targetSdk` and `compileSdk` to the API level Google
      requires (API 36 now; expect API 37 in 2027) and publish an update.
- [ ] Keep the developer account active: Google may close accounts that publish nothing and do not
      sign in for a long time. Sign in every few months and answer policy emails.
- [ ] Keep the upload key, its passwords and the Google account's 2-Step Verification safe. Losing
      the account means losing the listing.

## Common reasons for rejection, and how THRUSTLINE avoids them

| Reason | Status |
| --- | --- |
| Privacy policy missing, not reachable or not naming the developer | Public, names Arpan Patra, linked in the app listing |
| Data safety form does not match what the app does | Form, pages and code checked against each other on 17 December 2026 |
| No way to ask for deletion without an account | Email, no account needed |
| Broken functionality or blank screen | Offline screen, Chrome fallback to WebView, server always on (uptime check every 15 minutes) |
| "Webview spam": an app that is only a website | The game is a full multiplayer game made for touch, with landscape lock, full screen, invite links and an offline screen; the listing describes the game, not a website |
| Misleading metadata | Screenshots and text show the real game |
| Insufficient closed testing engagement | Phase 7: more than 12 testers, real matches, an update during the test |
