# Running the game on your own server

Since 2026-12-03 production runs on an Oracle Cloud Always Free VM in Hyderabad
(`https://129-225-104-157.sslip.io`, database `thrustline`), about 40 ms from India. It used to run
on SpacetimeDB Maincloud in Virginia, about 250 ms away. Any Linux VM works, from any provider: this
page is both the record of that move and the way to repeat it.

Measured from the developer's laptop (one round trip, TCP connect):

| Server | Round trip |
| --- | --- |
| Oracle Cloud Hyderabad (`ap-hyderabad-1`) | ~25 ms |
| Oracle Cloud Mumbai (`ap-mumbai-1`) | ~38 ms |
| AWS Mumbai | ~67 ms |
| Cloudflare Durable Object (routed via Singapore / Hong Kong / Tokyo) | 87–235 ms, varies per connection |
| SpacetimeDB Maincloud (Virginia, USA) | ~245–305 ms |

## Before you start: what happens to player progress

A new server cannot read Maincloud's login tokens (it answers `401 InvalidSignature`), so every
player arrives there as a new identity and would lose their level. To carry progress across, each
player's browser keeps a private transfer key:

1. On connecting, a browser registers its key against that player's profile (`registerTransfer`).
2. `scripts/move-data.mjs export` pairs each key with its profile. `import` stores those rows on the
   new server in the private `legacy_profile` table.
3. The browser sends the same key to the new server on its first visit, and the module hands that
   profile to the new identity, once.

Two limits follow from this:

- **A player is only covered if they visited after transfer keys shipped.** The longer that release
  is live before the move, the more players carry over. Anyone else starts fresh on the new server.
- **The key lives in the browser, under the site's address.** Keep `thrustline-drab.vercel.app` as
  the player-facing URL through the move. A new domain would mean a new, empty `localStorage`.

Check coverage at any time. The export prints how many profiles have a key:

```bash
node scripts/move-data.mjs export maincloud thrustline-zhtm
```

## 1. Create the server

You need a small Ubuntu 22.04 or 24.04 VM with a public IPv4 address, in or near India, with TCP
ports 22, 80 and 443 open in the provider's firewall. Then, from the repo folder:

```bash
scp deploy/setup-server.sh <user>@<public-ip>:~
ssh <user>@<public-ip> "bash setup-server.sh"                   # free <ip-with-dashes>.sslip.io address
ssh <user>@<public-ip> "bash setup-server.sh game.example.com"  # or your own domain
```

The script prints the server's address; below it is `https://<host>`. It sets up:

- SpacetimeDB as a service under its own `spacetime` user, listening on 127.0.0.1 only.
- Caddy for HTTPS, passing on only what a player's browser uses (`/v1/ping`,
  `/v1/identity/websocket-token`, `/v1/database/thrustline/subscribe`). Everything else answers 404,
  so nobody can publish, run SQL or read logs over the internet.
- A firewall with ports 22 (rate limited), 80 and 443 open, SSH by key only, automatic security
  updates (rebooting at 22:00 UTC when needed), 2 GB of swap, and a nightly copy of the database in
  `/var/backups/thrustline` (the last 7).

Admin work goes through SSH. Add the VM to `~/.ssh/config` on your machine:

```
Host thrustline-game
  HostName <public-ip>
  User ubuntu
  IdentityFile ~/.ssh/<your-key>
```

`node scripts/tunnel.mjs` then keeps a tunnel open at `http://127.0.0.1:3100`, for commands such as
`spacetime sql thrustline --server http://127.0.0.1:3100 "SELECT * FROM ban"`. The deploy and move
scripts open their own tunnel.

## 2. Publish the module there

Players are not affected yet: this only prepares the new server.

```bash
npm run typecheck && npm test
node scripts/tunnel.mjs          # in a second terminal
spacetime publish thrustline --server http://127.0.0.1:3100 --module-path server --yes
curl https://<host>/v1/ping
```

Whoever publishes first owns the database, so run this while logged in as yourself. Check it with a
real client before moving anyone:

```bash
VITE_STDB_URI=wss://<host> VITE_STDB_DB=thrustline npm run dev
```

## 3. Copy the progress, then switch

Do these together, so little progress is earned on Maincloud in between. The export file holds every
transfer key: never commit it (it is git-ignored) and delete it when you are done.

```bash
node scripts/move-data.mjs export maincloud thrustline-zhtm
node scripts/move-data.mjs import tunnel thrustline
```

Edit `client/.env.production` (`STDB_SSH` is the `~/.ssh/config` name; it is not sent to players):

```env
VITE_STDB_URI=https://<host>
VITE_STDB_DB=thrustline
STDB_SSH=thrustline-game
```

Then `npm run deploy`. It publishes to the new server and redeploys the client. Players move over the
next time they load the page.

Running the export and import again later is safe: profiles already waiting are skipped. Do it once
more after a day or so to pick up players who were still on an old tab.

## 4. Check it

- Open the live site in a browser that has played before. Your level should be there.
- Run the live checks against production:
  `BASE_URL=https://thrustline-drab.vercel.app PLAYERS=2 npx playwright test tests/e2e/smoke.spec.ts tests/e2e/latency.spec.ts`
- Watch the first full room: `ssh thrustline-game "journalctl -u spacetimedb -f"`, with `top` beside it.

## Going back

Keep the Maincloud database for at least two weeks. To roll back, set `client/.env.production`
back to `VITE_STDB_URI=https://maincloud.spacetimedb.com` and `VITE_STDB_DB=thrustline-zhtm` and
run `npm run deploy`. Anything earned on the new server stays there.

## Running the server

- **Players far from it** can play on a second region (see the end of this page).
- **If the address changes** (a new IP, or a domain of your own): rerun `setup-server.sh` with the
  new hostname and update `VITE_STDB_URI` and `VITE_REGIONS`. Browsers keep their saved login,
  because it is stored under the server's name (`in:thrustline`), not its address, so nobody loses
  progress as long as the database itself is the same. A domain is still nicer than
  `<ip>.sslip.io` if you have one.
- **Backups:** `profile` and `season_board` hold every player's level and season points and cannot be
  rebuilt. The VM keeps a nightly copy in `/var/backups/thrustline`, but that dies with the VM, so
  also back them up off the machine before each deploy.
- **Updates:** `ssh thrustline-game "sudo -u spacetime -H /var/lib/spacetime/.local/bin/spacetime version upgrade && sudo systemctl restart spacetimedb"`.
- **Schema changes:** the same rule as Maincloud. Never pass `--delete-data`.

## Oracle Cloud Always Free

What production uses. Nothing here is billed as long as the account is never upgraded to Pay As You
Go and only resources marked **Always Free-eligible** are created, in the home region.

1. Sign up at <https://www.oracle.com/cloud/free/> with **India South (Hyderabad)** or **India West
   (Mumbai)** as the home region. Add a budget (Billing → Budgets, amount 1, alert at 100%) as a
   tripwire.
2. **Networking → Virtual cloud networks → Start VCN Wizard → Create VCN with Internet
   Connectivity.** Creating the network inside the instance form leaves the public IP switch locked.
3. In that VCN's **Default Security List**, add ingress rules from `0.0.0.0/0`, TCP, destination
   ports **80** and **443**.
4. **Compute → Instances → Create instance**: Canonical Ubuntu 24.04, shape **VM.Standard.A1.Flex**
   (up to 2 OCPUs and 12 GB free) or **VM.Standard.E2.1.Micro** (1 GB; Ampere is often out of
   capacity in India). Pick the existing VCN and its public subnet, turn on the public IPv4 address,
   upload your SSH public key, and leave storage at its defaults.
5. Run `setup-server.sh` as in step 1.

Oracle may stop an Always Free VM it considers idle (over 7 days: 95th percentile CPU, network and,
on Ampere, memory all below 20%). It emails first, the disk is kept, and the VM can be started again
from the console. The public IP stays with the VM unless it is terminated. Three things keep the game
up when nobody is playing:

- **Keep-alive** (`thrustline-keepalive` service): holds CPU at about 22% at the lowest priority, so
  the game always comes first. On Ampere it also holds a quarter of the memory. Above about 25% the
  Micro shape's hypervisor starts taking time back, which players would feel as lag.
- **Watchdog** (`thrustline-watchdog.timer`): every minute, restarts SpacetimeDB or Caddy if either
  stops answering. `journalctl -t thrustline-watchdog` shows when it did.
- **Uptime check** (`.github/workflows/uptime.yml`): GitHub pings the server and the game page every
  15 minutes, and a failed run emails you. If the server is down and the VM shows **Stopped** in the
  console, press **Start**. GitHub pauses scheduled workflows after 60 days without a commit; re-enable
  it from the Actions tab if that happens.

Check the CPU graph under **Instance → Monitoring** after a week: it should sit above 20%.

## A second region

Players far from the home server can play on a match server near them. Their rounds still count
on the home server, which keeps all progress. Any SpacetimeDB server works; Maincloud (Virginia) is
free and needs no setup beyond publishing.

1. Add the region to `VITE_REGIONS` in `client/.env.production`. The first entry is home and must
   match `VITE_STDB_URI` and `VITE_STDB_DB`. `codeFirst` splits room codes between servers, so an
   invite link says where its room is:

   ```
   VITE_REGIONS='[{"id":"in","name":"India","uri":"https://<home-host>","db":"thrustline","codeFirst":"ABCDEFGHJKM"},{"id":"us","name":"US East","uri":"https://maincloud.spacetimedb.com","db":"thrustline-global","codeFirst":"NPQRSTUVWXYZ"}]'
   ```

2. `npm run deploy` publishes to every server in the list.
3. Make a shared secret and a login for the home server on the match server, then configure both.
   Keep the secret and the token out of the repository.

   ```bash
   SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
   curl -s -X POST https://maincloud.spacetimedb.com/v1/identity   # {"identity": ..., "token": ...}
   spacetime sql thrustline-global --server maincloud "INSERT INTO region (id, role, secret, code_first, peer_url, peer_db, peer_token, last_pulled, last_hit_micros, trusted) VALUES (0, 'match', '$SECRET', 'NPQRSTUVWXYZ', '', '', '', 0, 0, '<identity>')"
   node scripts/tunnel.mjs   # in another terminal
   spacetime sql thrustline --server http://127.0.0.1:3100 "INSERT INTO region (id, role, secret, code_first, peer_url, peer_db, peer_token, last_pulled, last_hit_micros, trusted) VALUES (0, 'home', '$SECRET', 'ABCDEFGHJKM', 'https://maincloud.spacetimedb.com', 'thrustline-global', '<token>', 0, 0, '')"
   ```

The home server collects finished rounds from the match server over HTTPS (every 5 s while rounds
come in, once a minute when it has been quiet for ten minutes), so it
needs no new public address. A match server checks each player's level, rating and outfit against a
pass the home server signed with the secret.
