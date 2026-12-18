# Google Play listing

Text and answers for Play Console. Character limits are Google's; every field below fits.

## Store listing

**App name** (30 max)

```text
THRUSTLINE: Jetpack Shooter
```

**Short description** (80 max)

```text
Fly, fight and capture the flag in 12-player jetpack battles with your friends.
```

**Full description** (4000 max)

```text
Strap on a jetpack and fight over abandoned sky refineries above an acid sea. THRUSTLINE is a fast side-view shooter for up to 12 players, made to run well on budget phones too.

JUMP IN SECONDS
• Quick Play drops you into a live match straight away. CPU players fill empty seats, so there is always a fight.
• No sign-up and no account. Pick a callsign and play.
• Create a room and send the invite link to your group. Friends who tap it land in your room.

FLY AND FIGHT
• Analog jetpack: tap to hop, hold to fly, ease off to hover and drift.
• A pistol plus your pick of AR, SMG, shotgun or sniper, a knife, and frag, impact or EMP grenades.
• Shotgun recoil and grenade blasts throw you across the map. Chain them to move fast.
• Railgun and rocket launcher airdrops, shields, health, ammo and grenade crates.
• Get three kills in a row and you become a glowing gold bounty.

MODES AND MAPS
• Free-for-all, Red vs Blue teams up to 6v6, and 1v1 duels.
• Deathmatch, King of the Hill and Capture the Flag.
• Four loadouts: Arms, Blades (knives only), Boom (grenades only) and Snipers.
• Five maps: RIG-7, HELIOS-9, KILN-3, SKYREACH and CRYO-12.
• The final minute is FRENZY, and in the last 30 seconds the acid rises.
• Hosts set the house rules: round length, health, CPU skill, infinite fuel and ammo, pickups, friendly fire and more.

PLAY YOUR WAY
• Twin-stick touch controls built for landscape.
• Gamepad support, and keyboard and mouse on Chromebooks.
• Remappable controls, a colour-blind palette, and camera shake and particle sliders.
• Level up to unlock sticker emotes and wearables, play ranked for a rating and season medals, and climb the monthly season board.

LIGHT ON YOUR PHONE
• The app is under 1 MB.
• Graphics adjust to your device automatically.
• Game updates arrive the moment they ship, with no app update to install.

FAIR AND OPEN
• The server referees every match and checks each move and every hit.
• No ads and no in-app purchases.
• THRUSTLINE is open source: github.com/ARPANPATRA111/ThrustLine

THRUSTLINE needs an internet connection.
```

**Category:** Game → Action

**Tags** (up to 5, from Google's list): Action, Shooter, Multiplayer, Arcade, Casual

**Contact details**

- Website: `https://thrustline.pages.dev`
- Email: `thispc119@gmail.com` (shown publicly; the privacy policy gives the same address)

**Graphics**

All files are in `promo/play-store/final/` on the maintainer's machine. Play Console does not accept SVG.

| Asset | File | Format | Notes |
| --- | --- | --- | --- |
| App icon | `app-icon-512.png` | 512 × 512, 32-bit PNG, sRGB, under 1 MB | PNG only: Play does not accept JPG or SVG for the icon. Full square with no rounded corners or shadow; Play adds them. Same design as the launcher icon. |
| Feature graphic | `feature-graphic-1024x500.png` | 1024 × 500 PNG or JPG, no transparency | Shown above the screenshots. Text is clear of the edges. |
| Phone screenshots | `01-king-of-the-hill.png` to `07-home.png` | 1920 × 1080 PNG or JPG, no transparency | Real matches, filmed at phone size with the touch controls. Upload in number order. |

## App content

**Privacy policy:** `https://arpan111.vercel.app/thrustline/privacy`

The same answers are public at `https://arpan111.vercel.app/thrustline/data-safety`. Both pages are
word-for-word copies of `https://thrustline.pages.dev/privacy/` and `/data-safety/`; keep all four in step
with this file.

**Ads:** No, the app contains no ads.

**App access:** All functionality is available without special access. There is no login.

**Content rating** (IARC questionnaire, category Game). What the game contains:

- Violence: stylised, cartoon soldiers shoot and knife each other. No blood or gore.
- Users interact: yes. Players see each other's callsigns and send preset stickers. There is no
  text or voice chat.
- Shares the user's location: no.
- Digital purchases: no. Gambling or simulated gambling: no.
- Sexual content, crude humour, drugs, alcohol, tobacco: none.

**Target audience:** 13 and over. The store listing does not target children.

**Data safety**

| Question | Answer |
| --- | --- |
| Does the app collect or share user data? | Yes, it collects data. Nothing is shared. |
| Is all data encrypted in transit? | Yes (HTTPS and secure WebSockets) |
| Account creation | The app does not let users create an account |
| Can users ask for their data to be deleted? | Yes, by email to `thispc119@gmail.com`, no account needed |

| Data type | Collected | Why | Required |
| --- | --- | --- | --- |
| Personal info → Name (the callsign) | Yes | App functionality | No: a random callsign is given if the player picks none |
| Device or other IDs (the random player ID) | Yes | App functionality | Yes |
| App activity → Other actions (XP, kills, wins, season points, ranked rating and medals, rated rounds left early, chosen wearables) | Yes | App functionality | Yes |
| App activity → Other actions (fair-play records: suspicion score, suspensions) | Yes | Fraud prevention, security and compliance | Yes |
| App info and performance → Other (connection ping) | Yes | App functionality | Yes |
| App info and performance → Crash logs (short error message, place in the game, browser version) | Yes | App functionality | Yes |
| App activity → Other user-generated content (friends list, reports sent about other players) | Yes | App functionality | No |

For every row: shared **no**, processed ephemerally **no**.

None of this data is used for advertising, analytics or personalisation. Hosting by Oracle Cloud (the home
server in Hyderabad), SpacetimeDB Maincloud (US East matches), Vercel and Cloudflare counts as a service
provider, not sharing.

**Advertising ID:** No. The app does not use it and does not declare the permission.

**Government, financial, health or news app:** No.

## Release notes

Paste one block into **Release notes** when you create the release. Play Console allows 500
characters per language; the text between the tags is under 400 in both.

**Internal and closed testing** (release `1 (1.0.0)`)

```text
<en-US>
Thanks for testing THRUSTLINE!
• Jetpack battles for up to 12 players
• Deathmatch, King of the Hill and Capture the Flag
• Free-for-all, teams up to 6v6 and 1v1 duels
• Five maps and four loadouts
• Invite links drop friends straight into your room
Join the weekly match nights posted in the tester group. Found a bug or a crash? Email thispc119@gmail.com with your phone model.
</en-US>
```

**Production** (release `1 (1.0.0)`, or the next version if the closed test needed a new build)

```text
<en-US>
THRUSTLINE is on Google Play!
• Fly and fight in jetpack battles for up to 12 players
• Deathmatch, King of the Hill and Capture the Flag
• Free-for-all, teams up to 6v6 and 1v1 duels
• Five maps, four loadouts, ranked play and season medals
• No account, no ads and no in-app purchases
New maps, modes and fixes arrive without an app update.
</en-US>
```

Later updates only need new notes when something inside `android/` changes. Game updates go live on
the website and need no Play release.
