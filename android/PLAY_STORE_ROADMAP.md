# Google Play roadmap

Every step to publish THRUSTLINE on Google Play as a game, from the developer account to launch
and running it afterwards. Tick the boxes as you go. [README.md](README.md) explains how the app is
built; [STORE_LISTING.md](STORE_LISTING.md) holds every word and answer Play Console asks for.

## At a glance

| | |
| --- | --- |
| What ships | A Trusted Web Activity: a native shell that opens https://thrustline-drab.vercel.app full screen in Chrome |
| Package name | `com.arpanpatra.thrustline` (permanent after the first upload) |
| Size | App Bundle about 310 KB; players download about 220 KB |
| Android | 7.0 (API 24) and newer, targets Android 16 (API 36), landscape only |
| Category | Game → Action. Free, no ads, no in-app purchases |
| Permissions | Internet, network state. No advertising ID |
| Privacy policy | https://arpan111.vercel.app/thrustline/privacy |
| Data safety page | https://arpan111.vercel.app/thrustline/data-safety |
| Contact | `thispc119@gmail.com` |
| Servers | Home server on Oracle Cloud (India), match server on SpacetimeDB Maincloud (US East) |
| Cost | US$25 once, for the developer account. Hosting stays on free tiers |

## Where things stand (18 December 2026)

Done:

- [x] Android app shell, release build and lint
- [x] Package name `com.arpanpatra.thrustline`
- [x] Privacy policy and data safety pages, live on the portfolio and on thrustline.pages.dev
- [x] Store text and Play Console answers in STORE_LISTING.md
- [x] Feature graphic (1024 × 500) and seven landscape phone screenshots (1920 × 1080), in
      `promo/play-store/final/` on the maintainer's machine
- [x] Home screen fits small tablets and short phones
- [x] Upload key and signed release bundle (Phase 3), with release notes in STORE_LISTING.md

To do, in order: Phase 1 (game readiness) through Phase 10 (launch), skipping Phase 3.

## Timeline

| Phase | Your time | Waiting |
| --- | --- | --- |
| 1. Game readiness | 1 to 2 days | none |
| 2. Developer account | 1 hour | 1 to 7 days for identity checks |
| 3. Upload key and release bundle | 30 minutes | none |
| 4. Create the game and fill in App content | 2 hours | none |
| 5. Store listing | 2 hours | none |
| 6. Internal testing and asset links | 1 hour | minutes |
| 7. Closed testing | 1 hour, then match nights | 14 days, at least 12 testers |
| 8. Production access | 30 minutes | about 7 days |
| 9. Optional: early access or pre-registration | 30 minutes | as long as you like |
| 10. Launch | 30 minutes | 1 to 7 days for review |

Plan on four to five weeks. The 14-day closed test can't be shortened, so do Phase 1 while the
account is being verified, and start recruiting testers on day one.

---

## Phase 1. Game readiness

Things a game listing needs that the code and assets don't cover yet. Phase 7 can start without
them, but finish them before Phase 10.

**Player safety.** Google's user-generated content policy applies because other players see
callsigns.

- [ ] Add a callsign word filter on the server (`sanitizeName` in `server/src/shared/names.ts`):
      reject slurs and obvious abuse, falling back to a random callsign.
- [ ] Add a way to block a player, so their callsign and stickers are hidden from you. Reports
      already exist ("Cheating", "Offensive name", "Ruining the game").
- [ ] Add short community rules to the website (no offensive names, no cheating, what happens if
      you break them) and link them from the in-game report dialog.
- [ ] Decide how reports are handled: check the `report` table weekly, rename offensive callsigns,
      and suspend repeat offenders (see "After launch").

**Store assets.**

- [ ] Retake `07-home.png`. It was filmed before the home screen fix, and its bottom row is
      clipped.
- [ ] Make a 30 to 60 second landscape gameplay trailer and upload it to YouTube (public or
      unlisted, ads off). For games, Play autoplays the video at the top of the listing, so it is
      the most-watched asset. Use real matches only, no narration, the game's own sound (see
      `promo/README.md`).

**Server check.**

- [ ] Play a 12-player room on a real phone over mobile data and watch the Oracle VM's CPU. If one
      full room goes above about 25 % CPU, work out how many rooms the free VM can hold before
      launch.
- [ ] Confirm the uptime check (`.github/workflows/uptime.yml`) still emails you when the server
      stops answering.

## Phase 2. Developer account

- [ ] Go to https://play.google.com/console/signup and sign in with the Google account that will
      own THRUSTLINE for good.
- [ ] Choose a **Personal** account and pay the US$25 fee.
- [ ] Verify your identity with a government ID, then verify the contact email and phone.
- [ ] Verify access to a real Android phone: install the **Google Play Console** app and sign in
      with the same account when asked.
- [ ] **Settings → Developer account → Account details**:
  - Developer name: `Arpan Patra` (shown under the game's name; the privacy policy names the same
    person)
  - Contact email: `thispc119@gmail.com`
  - Website: `https://thrustline.pages.dev`
- [ ] Turn on 2-Step Verification for the Google account. Losing the account means losing the game
      listing.

## Phase 3. Upload key and release bundle

Done on 18 December 2026. The key is `C:/Users/Arpan/thrustline-upload.jks` (alias `upload`, one
password for the store and the key, in `android/keystore.properties`). Copy that password into a
password manager and keep a second copy of the `.jks` file offline; both stay out of git.

Upload key SHA-256:

    05:4C:89:3C:92:E4:0B:14:6C:0A:45:FF:2C:F2:24:B8:DD:BB:A3:31:D7:AE:C2:C9:69:73:5F:BC:99:54:92:A6

The steps, for reference or for a new machine:

- [x] Create the upload key once. Keep the `.jks` file and its passwords in a password manager and
      one offline backup. Never commit them.

      keytool -genkeypair -v -keystore C:/Users/Arpan/thrustline-upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000

- [x] Create `android/keystore.properties` (ignored by git):

      storeFile=C:/Users/Arpan/thrustline-upload.jks
      storePassword=...
      keyAlias=upload
      keyPassword=...

- [x] Build the signed bundle from `android/`:

      ./gradlew clean bundleRelease

      Output: app/build/outputs/bundle/release/app-release.aab

- [x] Note the upload key's SHA-256 for Phase 6:

      keytool -list -v -keystore C:/Users/Arpan/thrustline-upload.jks -alias upload

Google re-signs every install with its own app signing key (Play App Signing). A lost upload key
can be reset through Play support, which takes a few days.

## Phase 4. Create the game and fill in App content

- [ ] **Home → Create app**
  - App name: `THRUSTLINE: Jetpack Shooter`
  - Default language: English (United States)
  - App or game: **Game**
  - Free or paid: **Free** (a free app can never become paid)
  - Accept the declarations.

**Policy and programs → App content.** Answer every section:

| Section | Answer |
| --- | --- |
| Privacy policy | `https://arpan111.vercel.app/thrustline/privacy` |
| App access | All functionality is available without special access (no login) |
| Ads | No, the game does not contain ads |
| Content rating | See below |
| Target audience | **13 to 15, 16 to 17, 18 and over**. Never tick an age under 13; that brings in the Families policy |
| Appeal to children | No |
| News app | No |
| Government app | No |
| Financial features | None |
| Health | None |
| Advertising ID | No, the game does not use an advertising ID |
| Data safety | See below |

**Content rating (IARC questionnaire).** Category **Game**. Answer what the game contains, not
the rating you want:

| Question | Answer |
| --- | --- |
| Violence | Yes. Cartoon soldiers shoot, knife and blow each other up. Human-like characters, stylised, no blood, no gore, no dismemberment |
| Fear, sexuality, language, drugs, alcohol, tobacco, crude humour | None |
| Gambling or simulated gambling | No. No loot boxes or random paid rewards |
| Users interact | Yes. Players see each other's callsigns and send preset stickers and quick-chat lines. No free text or voice chat |
| Shares the user's location | No |
| Digital purchases | No |
| Unrestricted internet access | No (the game opens only its own site) |

Expect around PEGI 12 / ESRB Teen / IARC 12+ because the characters are human-like. That fits the
13+ target audience.

**Data safety form:**

1. Data collection and security:
   - Collects or shares any required user data types? **Yes**
   - All user data encrypted in transit? **Yes**
   - Account creation: **My app does not allow users to create an account**
   - A way for users to request data deletion? **Yes**:
     `https://arpan111.vercel.app/thrustline/privacy#deleting-your-data`
2. Data types: tick exactly these
   - Personal info → **Name** (the callsign)
   - App activity → **Other user-generated content** (friends list, reports)
   - App activity → **Other actions** (progress, ranked record, wearables, fair-play records)
   - App info and performance → **Crash logs**
   - App info and performance → **Other app performance data** (connection ping)
   - Device or other IDs → **Device or other IDs** (the random player ID)
3. For each type: **Collected: yes. Shared: no. Processed ephemerally: no.** Required or optional
   and the purposes are in STORE_LISTING.md. Only fair-play records add **Fraud prevention,
   security and compliance**; everything else is **App functionality** only.
4. Preview and save. It should match <https://arpan111.vercel.app/thrustline/data-safety>.

Oracle Cloud, Clockwork Labs (Maincloud), Vercel and Cloudflare are service providers, which
Google doesn't count as sharing.

## Phase 5. Store listing

**Grow users → Store presence → Main store listing**, text from STORE_LISTING.md:

- [ ] App name, short description (80 characters) and full description (4,000 characters).
- [ ] App icon: `app-icon-512.png` (512 × 512, 32-bit PNG). Play accepts only PNG for the icon,
      not JPG or SVG, and rounds the corners itself.
- [ ] Feature graphic: `feature-graphic-1024x500.png`.
- [ ] Video: the YouTube trailer from Phase 1.
- [ ] Phone screenshots, in this order: `01-king-of-the-hill`, `02-grenades`, `03-frenzy`,
      `04-capture-the-flag`, `05-acid-rising`, `06-loadout`, `07-home` (retaken). Play shows the
      first three in search results, so lead with action.
- [ ] Tablet screenshots (7-inch and 10-inch): reuse the same 1920 × 1080 files, or film new ones
      at 1280 × 800. Without them the game isn't shown in tablet and Chromebook collections.
- [ ] **Store settings**: Category **Game → Action**. Tags (up to 5): Action, Shooter,
      Multiplayer, Arcade, Casual. Contact email and website as in Phase 2.

Google rejects listings with ranking claims ("best", "#1"), prices, calls to action in the
graphics, or screenshots that aren't from the game. The current text and images avoid all of these.

**Form factors.** The game is landscape-only and works with touch, a gamepad, or a keyboard and
mouse:

- [ ] Phones, tablets and Chromebooks: keep them all on (the default).
- [ ] Wear OS, TV and Android Automotive: leave them off.
- [ ] Google Play Games on PC: if Play Console offers or enrols THRUSTLINE, opt out until you've
      tested it there. On PC the app has no Chrome, so it falls back to WebView.

## Phase 6. Internal testing and asset links

- [ ] **Test and release → Testing → Internal testing → Create new release**. Upload
      `app-release.aab`. Release name `1 (1.0.0)`, release notes from STORE_LISTING.md → Release
      notes (the testing block).
- [ ] Add yourself as a tester, open the opt-in link on your phone and install from Play.
- [ ] **Test and release → App integrity → App signing**: copy the **app signing key** SHA-256.
- [ ] Put both fingerprints (app signing first, upload key second) in
      `client/public/.well-known/assetlinks.json`, in the format shown in README.md → Asset links.
- [ ] Deploy the game website (`npm run build` then `vercel --prod --yes` from the repository root;
      no server change is needed), then check:

      https://thrustline-drab.vercel.app/.well-known/assetlinks.json
      https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://thrustline-drab.vercel.app&relation=delegate_permission/common.handle_all_urls

- [ ] Clear the app's storage, open it, and check on at least two real phones (one low-end):
  - [ ] no URL bar above the game; landscape and full screen, including around a notch
  - [ ] Quick Play, a 1v1 duel and a private room with friends all work
  - [ ] touch controls, a Bluetooth gamepad, and sound
  - [ ] frame rate stays smooth in a full 12-player room; the Quality setting helps on the
        low-end phone
  - [ ] a room invite link (`https://thrustline-drab.vercel.app/?room=ABCD`) tapped in WhatsApp
        opens the app straight into the room
  - [ ] airplane mode shows the offline screen, and Retry works
  - [ ] progress (level, locker) is the same in the app and in Chrome on that phone
- [ ] Read the **pre-launch report** once it appears. Crashes need fixing; warnings about the
      browser activities are normal for a TWA.

## Phase 7. Closed testing (14 days, at least 12 testers)

Personal accounts created after 13 November 2023 must run this test before publishing.

- [ ] Recruit 15 to 20 people, not just 12, in case some drop out. Friends, classmates and players
      from the game's community. They need an Android phone and a Google account.
- [ ] Make a Google Group (for example `thrustline-testers@googlegroups.com`) and add them.
- [ ] **Testing → Closed testing → Create track**. Testers: the group. Countries: the same as
      launch. Either promote the internal release into it, or upload a new bundle: each upload needs
      a higher `versionCode` than any before it. `2 (1.0.1)` was built on 18 December 2026 for this
      track, with the testing release notes.
- [ ] Send testers the web opt-in link and a short message: join, install from Play, and play a few
      matches every couple of days. Feedback goes to the private feedback box on the listing or by
      email.
- [ ] Day 1: check **Closed testing → Testers** shows at least 12 opted in. Write the date down.
- [ ] Hold a **match night** in each of the two weeks: everyone joins one room by invite link for
      30 minutes. It tests the game at 12 players, gives Google real engagement, and makes
      testers want to come back.
- [ ] Ask testers to try specific things: Quick Play, a duel, ranked, Capture the Flag, the locker,
      and the offline screen.
- [ ] Ship at least one update during the test (a web fix through the website deploy, or a new
      `versionCode` in the closed track) and note what changed and why.
- [ ] Don't remove testers or pause the track until production access is granted.

Google has turned down applications where testers installed the app and never played. Match
nights are the strongest proof that real people play the game.

## Phase 8. Apply for production access

After 14 full days with 12 or more testers opted in, **Dashboard → Apply for production**
unlocks. Answer in full sentences; short answers are a common reason for refusal.

- **About the closed test:** how you recruited testers, how many joined, that they played
  multiplayer matches together (match nights with dates), and how feedback came in.
- **What you learned and changed:** two or three real issues testers raised and what you changed,
  with dates.
- **About the game:** a fast online jetpack shooter for up to 12 players with Deathmatch, King of
  the Hill, Capture the Flag, duels and ranked seasons. Free, no ads, no purchases, for players
  13 and over. Needs an internet connection. The app opens the game in Chrome, so game updates
  reach players instantly.
- **Production readiness:** the devices and Android versions you tested, low-end phone
  performance, server monitoring, how reports and data requests are handled, and that Android
  vitals show no unexplained crashes.

Review takes about seven days. If Google declines, it says why: run the test longer with more
active testers and apply again.

## Phase 9. Optional: early access or pre-registration

Once production access is granted, games can build an audience before the full launch:

- **Open testing (early access):** anyone can join from the listing, and reviews stay private. Good
  for filling rooms and catching problems on more phones. Use it for one to four weeks.
- **Pre-registration:** players tap "Pre-register" and get the game installed or notified on launch
  day. Good if you plan to announce a launch date.

Skip both to launch straight away.

## Phase 10. Launch

- [ ] **Production → Create new release → Add from library**: pick the tested bundle. Release notes:
      the production block in STORE_LISTING.md → Release notes.
- [ ] Countries: start with India (closest to the home server, lowest ping), then add the rest of
      the world a few days later. The US East server covers the Americas and Europe.
- [ ] Staged rollout: start at 20 %. Watch Android vitals (Google's bad-behaviour thresholds are a
      1.09 % crash rate and a 0.47 % ANR rate), reviews, and the server's CPU for two days, then go
      to 100 %.
- [ ] Send for review. New games usually take one to seven days.
- [ ] When it's live:
  - [ ] set `PLAY_LIVE = true` in `site/src/config.ts` and deploy the website (`npm run deploy` in
        `site/`), so the site links to Play
  - [ ] update the portfolio's THRUSTLINE project page with the Play link
  - [ ] share `https://play.google.com/store/apps/details?id=com.arpanpatra.thrustline`
  - [ ] keep the closed testing group as the beta channel for future app releases

## After launch

### Every day for the first two weeks, then weekly

- [ ] Reply to reviews (Ratings and reviews). Replies are public, so keep them short and helpful.
- [ ] Check Android vitals and the game's crash reports (`client_error` table).
- [ ] Check the Oracle VM's CPU graph during busy hours.

### Every week

- [ ] Handle player reports (`SELECT * FROM report` through the tunnel). Rename offensive callsigns
      and suspend repeat cheaters.
- [ ] Answer emails to `thispc119@gmail.com`.

### Every month

- [ ] Ranked seasons and the season board reset by themselves. Mention the new season in the
      listing's "What's new" or on social media to bring players back.
- [ ] Look at installs and retention in Play Console statistics. If players install but don't
      stay, look at the first match (Quick Play and the training round).

### Data requests

Answer within 30 days, as the privacy policy promises.

- [ ] Find the player: open the tunnel (`node scripts/tunnel.mjs`) and run
      `spacetime sql thrustline --server http://127.0.0.1:3100 "SELECT identity, name, xp FROM profile WHERE name = '<callsign>'"`.
      If several share the callsign, use the level (from XP) or ask the player for more detail.
- [ ] Back up first (`profile`, `season_board`, `transfer_key` into `promo/backups/<date>/`).
- [ ] Delete with `0x<identity>` in place of `X` on the home server: `profile`, `rating_board`,
      `season_board`, `trophy` (owner), `transfer_key`, `link_code` (owner), `account_link` (owner),
      `friend` (owner, and rows where friend = X), `challenge` (owner), `client_error`, `cooldown`.
      Keep `suspect` and `ban` only while a suspension is still running. Then on Maincloud
      (`thrustline-global`): `DELETE FROM guest WHERE owner = '<identity hex>'`.
- [ ] Reply to the player that it is done.

### When something changes

- [ ] Game changes ship with the website and need nothing on Play.
- [ ] A change inside `android/`: raise `versionCode` and `versionName` in `app/build.gradle.kts`,
      `./gradlew bundleRelease`, upload to the closed track, then promote to production.
- [ ] The game starts storing something new: update the privacy and data safety pages on both
      websites and the Data safety form before, or with, the change.
- [ ] Each year before 31 August: raise `targetSdk` and `compileSdk` to the level Google requires
      (API 36 now, expect API 37 in 2027) and publish an update.
- [ ] Sign in to Play Console every few months and answer policy emails. Google can close inactive
      accounts.

### Later, when the game has players

- Store listing experiments: test a different first screenshot or feature graphic.
- Custom store listings per country, and translations if players arrive from non-English regions.
- Promotional content (in-store events, for example a ranked season start) once Play Console
  offers it to the game.

## Common reasons games get rejected, and how THRUSTLINE avoids them

| Reason | Status |
| --- | --- |
| Privacy policy missing, unreachable, or not naming the developer | Public, names Arpan Patra, linked in the listing |
| Data safety doesn't match what the game does | Form, pages and code checked against each other |
| No way to ask for deletion without an account | Email, no account needed |
| User-generated content without reporting, blocking or rules | Reports exist; word filter, blocking and community rules are Phase 1 |
| Broken functionality or blank screen | Offline screen, WebView fallback, uptime check every 15 minutes |
| "Webview spam": an app that only wraps a website | A full multiplayer game built for touch, with landscape lock, full screen, invite links and an offline screen; the listing describes the game |
| Misleading screenshots or metadata | Screenshots are real matches; the text describes real features |
| Content rating answers don't match the game | Answers above describe the violence honestly |
| Insufficient closed-testing engagement | More than 12 testers, two match nights, an update during the test |
