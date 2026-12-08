# THRUSTLINE

A side-view jetpack shooter for 1–12 players, free-for-all or red vs blue, in the browser on phones
and laptops and as an Android app. Riggers, jetpack contractors, fight over abandoned sky
refineries above an acid sea.

**Play:** https://thrustline-drab.vercel.app · **Website:** https://thrustline.pages.dev · **Android:** [android/](android/README.md) · **Servers:** SpacetimeDB on an Oracle Cloud VM in Hyderabad (home), Maincloud in Virginia (US East matches)

![Gameplay](docs/screenshots/gameplay.png)

Press **Quick Play** to join a public match at once: CPU players fill empty seats and rounds run
back to back. **1v1 Duel** finds one opponent near your rating; you warm up against a CPU until
someone arrives. **Browse** lists every public match with its players, so you can pick one. To
play with friends, **Create room** and send the invite link from the lobby; anyone who opens it lands
in your room. Switch on **Public room** in the lobby to let strangers find it too. There is no sign-up. Your level and season points stay with your
browser, and if your connection drops, your slot and score are held for 30 seconds.

## How to play

The highest score when the timer runs out wins.

| Event | Score |
| --- | --- |
| Kill | +100 |
| Kill a **bounty** (a player on a 3-kill streak, glowing gold) | +50 extra |
| Hold the hill (King of the Hill) | +10 a second |
| Bring the enemy flag home (Capture the Flag) | +300 |
| Take the enemy flag / return your own / kill the carrier | +25 / +50 / +50 extra |
| Die to acid or your own grenade, or kill a teammate | −50 |

You respawn 5 seconds after dying, with 1.5 s of spawn protection. Health does not regenerate.

### Controls

| Action | Keyboard and mouse | Touch (landscape) |
| --- | --- | --- |
| Move | A / D | Left stick |
| Jetpack (tap to hop, hold to fly) | W or Space | Push the left stick up; a gentle push hovers |
| Drop through a platform | S | Pull the left stick down |
| Aim and fire | Mouse, left click or E | Right stick, pushed past halfway |
| Knife · grenade · swap · reload | Right click or R · G · F · T | Buttons around the right stick |
| Sticker · quick chat | Q or 1–4 · C | Hold the sticker or chat button and slide |
| Scoreboard · menu | Hold Tab · Esc | Tap the mini leaderboard · ≡ |

Every key can be remapped in **Settings**, which also has a colour-blind palette and camera shake
and particle sliders. Gamepads work too.

### Modes and maps

The host sets up the room in the lobby; everyone sees the settings and the server enforces them.

- **Loadouts:** Arms (pistol, a primary of your choice, knife, grenades), Blades (knives only),
  Boom (grenades only) and Snipers.
- **Objectives:** Deathmatch, King of the Hill or Capture the Flag; free-for-all or teams up to 6v6.
- **Maps:** RIG-7, HELIOS-9, KILN-3, SKYREACH and CRYO-12, or a different one every round.
- **House rules:** round length, health, CPU skill, infinite fuel and ammo, pickups, airdrops,
  acid, Frenzy, sudden death, friendly fire and floating grenades.

Arms and Boom rounds open with an 8 second loadout screen: the gun and grenade you pick stay with
you until you die. Quick Play rotates the maps and objectives.

### What makes it THRUSTLINE

- **Jetpack:** about 2.9 s of flight, and a full tank again within 1.4 s on the ground.
- **Blast-jumping:** shotgun recoil and grenade blasts throw you; chain them with the jetpack.
- **Bounty:** a 3-kill streak makes you glow gold and worth +50 to whoever stops you.
- **Frenzy:** in the last minute damage is ×1.5 and fuel refills twice as fast. In the last 30 s
  the acid rises from the floor.
- **Pickups:** ammo and grenade crates; health, shields and an airdrop (about once a minute) that
  land somewhere new each time; the airdrop holds a railgun
  (pierces bodies, and everyone sees its laser sight) or a rocket launcher (bursts on impact; try a
  rocket jump).
- **Radar:** an enemy shows on the minimap only for a few seconds after they fire.
- **CPU players:** three skill levels with human limits. They join as real clients and obey the
  same server rules.
- **Levels and seasons:** finished rounds pay XP, levels unlock sticker emotes, and a monthly
  season board lists the top 20.
- **Ranked rating:** an Elo rating moves after every round played against other people, by where
  you finish against them. After five placement rounds it shows as a rank from Bronze to Master,
  beside your name and on a top-20 ladder. Quick Play prefers rooms near your rating. Leaving a
  rated round after 30 seconds counts as a loss. Each calendar month is a ranked season: your best
  rank earns a medal to wear, then ratings ease halfway back to 1000.
- **Locker:** hats, glasses, suits, boots and medals, unlocked by level, wins, kills and rank.
- **Duels:** 1v1, first to five kills, opponent always on the radar.
- **Daily challenges and trails:** three challenges a day pay extra XP, and levels unlock jetpack
  trails.
- **Friends and spectating:** add people from the lobby or scoreboard and invite them back later;
  anyone can watch a room by entering its code and pressing the eye button. When the player you
  watch dies, a replay shows how, then the view follows whoever got them. After a Quick Play
  round, "Play again with this group" invites everyone into a new room.
- **Killcam and training:** a short replay from your killer's side before the respawn screen, and
  a two-minute training round with a checklist for new players.
- **One player, several devices:** Profile → Devices makes a progress code; entering it on another
  device plays with the same progress.
- **Fair play:** the server checks every move and shot. Refusals add to a suspicion score that
  fades over time; a player who keeps sending impossible input is suspended for 15 minutes, then
  an hour, a day and a week. Players can report each other from the scoreboard. The owner reviews
  `suspect`, `report` and `client_error` (crash reports from browsers) and adds or lifts rows in
  `ban` with `spacetime sql`.

Every number lives in [config.ts](server/src/shared/config.ts) and
[weapons.ts](server/src/shared/weapons.ts). The full rules, the weapon table and the design are in
the **[game guide](docs/GAME_GUIDE.md)**.

## Run locally

Requirements: Node 20+ and the [SpacetimeDB CLI](https://spacetimedb.com/install) (2.14+).

```bash
npm install
spacetime start                      # local database server on :3000 (leave running)
npm run publish:local                # publish the module as "thrustline-dev"
npm run gen                          # regenerate client bindings (only after schema changes)
npm run dev                          # Vite on http://localhost:5173
```

Open several tabs to get several players: each extra tab is a separate guest. Rooms created with
`?dev=1` allow test teleports, are labelled TEST ROOM and never count for levels or the season.

```bash
npm run typecheck                    # strict TypeScript, server + client
npm test                             # Vitest unit tests for the shared simulation
npx playwright install chromium      # once
npm run e2e                          # multi-client browser tests against the local dev server
BASE_URL=https://thrustline-drab.vercel.app PLAYERS=2 npx playwright test smoke bots   # production
```

## Deploy

```bash
spacetime login                      # once (browser)
vercel login                         # once
npm run deploy                       # typecheck, tests, generate, publish to every server, build, vercel --prod
```

`npm run deploy` publishes the module to the database named in `client/.env.production` and deploys
the client from the repo root (see `vercel.json`).

**Never use `--delete-data` on production.** `profile` and `season_board` hold every player's level
and season points. Schema changes must migrate in place: add new tables, or add columns to the end
of a table with `.default()`. Try a change on a throwaway local database first.

The home server (an Oracle Cloud VM in Hyderabad) keeps every player's progress and hosts matches
for Asia. Maincloud (Virginia) can host matches for the Americas and Europe as a second region:
players there get a nearby server and their rounds still count at home. `npm run deploy` publishes
to every server in `VITE_REGIONS`; [deploy/README.md](deploy/README.md) explains the one-time
region setup and the move between servers.

### Offline LAN fallback

No internet? One laptop hosts everything on the same Wi-Fi or a phone hotspot:

```bash
spacetime start
npm run publish:local
cd client
VITE_STDB_URI=ws://<laptop-ip>:3000 VITE_STDB_DB=thrustline-dev npx vite build
npx vite preview --host              # players open http://<laptop-ip>:4173
```

That page isn't a secure context, so PixiJS uses WebGL instead of WebGPU.

## Android

[android/](android/) is the Google Play app: a Trusted Web Activity that opens this site full
screen in Chrome, so every web deploy updates the app as well. The release build is about 225 KB.
[android/README.md](android/README.md) covers building, releasing and the road to Google Play, and
[android/STORE_LISTING.md](android/STORE_LISTING.md) has the listing text.

## Website

[site/](site/README.md) is the game's home page at https://thrustline.pages.dev, with the privacy
policy and data safety pages that Google Play links to. It is a static Astro site on Cloudflare
Pages, deployed separately with `npm run deploy` inside `site/`.

## Architecture

Each client simulates its own soldier with the shared physics at a fixed 60 Hz and sends a `sync`
reducer call every 50 ms (200 ms when idle) with its position and any shots, knife swings or throws.
The SpacetimeDB module is the referee: it checks movement against the map and the physics, checks
every hit claim against cover and the target's lag-compensated history, and owns everything that
decides the match (HP, kills, score, ammo, pickups, grenades, spawns, the clock). There is no server
tick: respawns, round end, grenade fuses and pickup timers are one-shot scheduled reducers. Other
players are interpolated on the sender's own timeline with an adaptive delay, and grenades follow a
deterministic simulation that server and clients run on the same inputs.

The browser is never trusted. The server rejects impossible movement, blocked or out-of-range hits,
the wrong weapon, fire faster than the weapon allows and replayed packets, and it awards all XP and
season points itself. A modified client can still draw what it receives and aim perfectly; the
server decides whether each hit is legal. The full list is in
[the guide](docs/GAME_GUIDE.md#16-cheating-what-the-server-checks-and-what-it-trusts).

```text
server/src/index.ts        tables, reducers, scheduled jobs, event tables (the referee)
server/src/shared/         physics, map, raycasts, grenades, spawns, validation, config (server AND client)
client/src/net/            connection, subscriptions, clock sync, interpolation buffers
client/src/game/           fixed-step loop, local player (Actor), camera, input, CPU bots
client/src/render/         generated atlas, baked map, soldier animation, particles, effects
client/src/audio/          synthesised sounds and music, mixer
client/src/ui/             HUD, touch controls, settings
android/                   Google Play app (Trusted Web Activity)
site/                      website, privacy policy and data safety page (Astro)
tests/e2e/                 Playwright multi-client tests
docs/                      GAME_GUIDE.md, ALGORITHMS.md, LAB_MAPPING.md, screenshots/
```

More: [docs/GAME_GUIDE.md](docs/GAME_GUIDE.md) (full explanation) ·
[docs/ALGORITHMS.md](docs/ALGORITHMS.md) · [docs/LAB_MAPPING.md](docs/LAB_MAPPING.md) ·
[DECISIONS.md](DECISIONS.md)

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| Language | TypeScript (strict) | One language for client, server and the shared simulation |
| Client build | Vite | Fast dev server; static `dist/` that Vercel hosts directly |
| Rendering | PixiJS v8 (WebGPU → WebGL) | Batched sprites from one atlas; quality adapts to the device |
| UI | Plain DOM + CSS | Crisp text, tiny bundle, no per-frame virtual DOM |
| Audio | Web Audio API | Low latency; every sound synthesised in code |
| Backend | SpacetimeDB 2.14 TypeScript module | Tables, reducers, subscriptions and scheduling in one place |
| Client SDK | `spacetimedb` npm package | Typed bindings generated from the module |
| Android | Trusted Web Activity (Kotlin) | A tiny app that runs this site in Chrome and updates with it |
| Tests | Vitest + Playwright | Unit tests for the simulation; real multi-browser games end to end |
| Hosting | Vercel + self-hosted SpacetimeDB (Oracle Cloud Always Free) + Maincloud | Static client on a CDN; the home server near most players, a free managed server for the US |

All art and sound are generated in code at load. The only bundled assets are two open-licence (OFL)
fonts, Russo One and Chakra Petch. The whole client is about 240 KB of gzipped JavaScript and CSS
plus 37 KB of fonts.

## License

MIT, see [LICENSE](LICENSE). The original design brief is in [docs/BUILD_BRIEF.md](docs/BUILD_BRIEF.md).
