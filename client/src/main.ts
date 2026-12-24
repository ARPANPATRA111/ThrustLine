// Boot, loading screen and the screen router. Screens are plain DOM sections in index.html;
// the room's state (lobby / playing / ended) decides which one is visible.
import '@fontsource/russo-one/latin-400.css';
import '@fontsource/chakra-petch/latin-500.css';
import '@fontsource/chakra-petch/latin-600.css';
import '@fontsource/chakra-petch/latin-700.css';
import './style.css';
import './storage';
import { Application } from 'pixi.js';
import * as C from '@shared/config';
import { MAP_NAMES } from '@shared/map';
import { GRENADES, PRIMARIES, WEAPONS, effectiveNade, nadeOptions } from '@shared/weapons';
import { LEAVE_GRACE_SEC, PLACEMENT_ROUNDS, RATING_START, TIERS, placed, tierOf } from '@shared/rating';
import type { Player, Profile, RatingBoard, Room, SeasonBoard, Trophy } from './module_bindings/types';
import { Net, errorText } from './net/connection';
import { HOME, REGIONS, measurePing, regionById, regionOfCode, type Region } from './net/regions';
import { TimeSync } from './net/timesync';
import { buildAtlas } from './render/atlas';
import { installFont } from './render/font';
import { stickerDataURL } from './render/stickers';
import { TEAM_CSS, TEAM_NAMES, playerCss, setColorblind } from './render/soldier';
import { Audio } from './audio/audio';
import { Game } from './game/game';
import { Input } from './game/input';
import { ACTIONS, keyLabel, resolveKeys, type Action } from './game/keys';
import { Hud, escapeHtml, pingClass, rankPlayers } from './ui/hud';
import { TouchControls } from './ui/touch';
import { LobbyView } from './ui/lobby';
import { EmoteWheel } from './ui/emotewheel';
import { randomCallsign, setupHowTo } from './ui/howto';
import { loadSettings, saveSettings, type Quality } from './ui/settings';
import { installGuards, reportError, resetFatal, setErrorSink } from './ui/guard';
import { Social } from './ui/social';
import { OBJECTIVE_NAMES, RoomBrowser } from './ui/rooms';
import { rankText, tierTag } from './ui/rank';
import { Locker } from './ui/locker';
import { Toasts, type ToastAction } from './ui/toasts';
import { Modals } from './ui/modals';
import { PadNav } from './ui/padnav';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const DEV = params.get('dev') === '1';
/** Room code from an invite link (?room=ABCD). */
const INVITE = (params.get('room') ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
const isTouchDevice = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

const TIPS = [
  'Tap thrust for a hop, hold it to fly.',
  'Shotgun recoil launches you: blast-jump across the rig.',
  'A 3-kill streak makes you a gold bounty worth +50.',
  'The last minute is FRENZY: 1.5x damage.',
  'Stay out of the green acid.',
  'Grenades bounce: bank them off walls.',
  'Shields soak damage before your health does.',
  'Airdrops carry a railgun or a rocket launcher.',
  'In the last 30 seconds the acid rises: climb or burn.',
  'Pick a gun and a grenade before each round. They stay yours until you die.',
  'Impact grenades burst on the first thing they touch, including you.',
  'An EMP kills every jetpack in range for 3 seconds, yours too.',
  'Touch the enemy flag to carry it, then bring it home to score.',
  'Health and shields move every time they come back: check the minimap.',
  'Hosts can add CPU players and change the house rules.',
];

const SCREENS = ['scr-loading', 'scr-home', 'scr-lobby', 'scr-game'];
function showScreen(id: string): void {
  for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id);
  document.body.classList.toggle('in-game', id === 'scr-game');
  document.body.classList.toggle('menu-mode', id !== 'scr-game');
}
function showOverlay(id: string, on: boolean): void {
  $(id).classList.toggle('hidden', !on);
}

const toasts = new Toasts($('toasts'));
function toast(msg: string, kind: 'error' | 'info' = 'error', action?: ToastAction): void {
  toasts.show(msg, kind, action);
}
/** Messages go where they cover nothing: a free corner, the announcement lane, or the results. */
function placeToasts(top: string | null): void {
  const inMatch = !$('scr-game').classList.contains('hidden');
  const host = top === 'scr-board' ? $('board-note') : inMatch && !top ? $('tc-lane') : document.body;
  const el = $('toasts');
  if (el.parentElement !== host) host.appendChild(el);
  const menu = !$('scr-home').classList.contains('hidden') || !$('scr-lobby').classList.contains('hidden');
  el.dataset.at = host !== document.body ? 'flow' : menu && !top ? 'side' : 'bottom';
}

/** The recovery panel: shown when the game keeps failing, or the graphics device was lost. */
function showCrash(message: string): void {
  const el = document.getElementById('ov-crash');
  if (!el) return;
  document.getElementById('crash-msg')!.textContent = message;
  el.classList.remove('hidden');
}
installGuards(() => showCrash('Something keeps going wrong on this device. Reloading usually fixes it, and you will rejoin your room.'));
document.getElementById('btn-crash-reload')?.addEventListener('click', () => location.reload());
document.getElementById('btn-crash-continue')?.addEventListener('click', () => {
  resetFatal();
  document.getElementById('ov-crash')?.classList.add('hidden');
});

async function boot(): Promise<void> {
  const setProgress = (f: number, text?: string) => {
    $('load-bar').style.transform = `scaleX(${f})`;
    if (text) $('load-text').textContent = text;
  };
  let tip = Math.floor(Math.random() * TIPS.length);
  $('load-tip').textContent = TIPS[tip];
  const tipTimer = setInterval(() => { tip = (tip + 1) % TIPS.length; $('load-tip').textContent = TIPS[tip]; }, 3500);
  const settings = loadSettings();
  if (!settings.name) {
    settings.name = randomCallsign();
    saveSettings(settings);
  }

  // ---- Renderer: WebGPU where available, WebGL everywhere else ----
  const app = new Application();
  await app.init({
    preference: ['webgpu', 'webgl'],
    antialias: false,
    autoDensity: true,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
    backgroundColor: 0x070b18,
    width: window.innerWidth,
    height: window.innerHeight,
  });
  $('stage').appendChild(app.canvas);
  // Phones drop the GPU context under memory pressure; give it a moment to come back.
  app.canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    reportError('webgl', 'context lost');
    const lost = setTimeout(() => showCrash('The graphics were reset by your device. Reload to keep playing.'), 4000);
    app.canvas.addEventListener('webglcontextrestored', () => clearTimeout(lost), { once: true });
  });
  console.info(`[thrustline] renderer: ${app.renderer.name}`);
  setProgress(0.1, 'Generating sprites…');
  await nextFrame();

  installFont();
  const atlas = buildAtlas();
  setProgress(0.3, 'Baking the rig…');
  await nextFrame();

  /** Home keeps the player's progress; `net` is whichever server hosts their match. */
  const home = new Net(HOME, true);
  let net = home;
  const nets = new Map<string, Net>([[HOME.id, home]]);
  const pings = new Map<string, number>();
  const time = new TimeSync((clientMs) => void net.conn?.reducers.ping({ clientMs, rttMs: Math.round(time.rtt) }).catch(() => {}));
  const audio = new Audio();
  const input = new Input();
  const hud = new Hud();
  hud.causeIcons = { 0: atlas.iconURL('w0'), 1: atlas.iconURL('w1'), 2: atlas.iconURL('w2'), 3: atlas.iconURL('w3'), 4: atlas.iconURL('w4'), 5: atlas.iconURL('w5'), 6: atlas.iconURL('w6'), 7: atlas.iconURL('w7'), 8: atlas.iconURL('w8'), [C.CAUSE_ROCKET]: atlas.iconURL('rocket'), [C.CAUSE_ACID]: atlas.iconURL('bubbleAcid', 3), [C.CAUSE_IMPACT]: atlas.iconURL('nade1') };
  const game = new Game(app, atlas, audio, net, time, input, hud);
  game.setQuality(settings.quality);
  game.debug = settings.showDebug;
  game.setAttract(true); // the live map drifts behind the loading screen and menus
  const touch = new TouchControls($('touch'), input);
  if (isTouchDevice) {
    // Phones and tablets get the touch layout from the start (not only after the first touch).
    input.usingTouch = true;
    document.body.classList.add('touch-mode');
  }
  touch.setLefty(settings.lefty);
  setupHowTo(atlas);
  const crownURL = atlas.iconURL('crownIcon');
  // Exposed for automated tests and debugging in the console.
  (window as unknown as { __tl: unknown }).__tl = { game, get net() { return net; }, home, time, app, audio };
  game.bots.region = () => net.region;

  // Connect while the audio is being synthesised.
  const connected = home.connect();
  if (REGIONS.length > 1) for (const r of REGIONS) void measurePing(r).then((ms) => { pings.set(r.id, ms); showRegion(); renderRegions(); });
  setProgress(0.45, 'Synthesising audio…');
  await audio.generate((f) => setProgress(0.45 + f * 0.55)).catch((e) => console.warn('some sounds are missing', e));
  setProgress(1, 'Ready');
  $('tap-label').textContent = INVITE ? `Join room ${INVITE}` : 'Tap to start';
  $('btn-tap').classList.remove('hidden');
  $('load-text').textContent = INVITE ? `You've been invited to room ${INVITE}` : '';

  // ---------------------------------------------------------------- state
  let myRoomId: bigint | null = null;
  let boardHeld = false;
  let menuOpen = false;
  /** Tracks death so the picker can close on respawn; it never opens by itself. */
  let wasDead = false;
  /** Primary weapon picked on the death screen, shown immediately while the server confirms. */
  let pendingPrimary: number | null = null;
  let pendingNade: number | null = null;
  let wakeLock: { release(): Promise<void> } | null = null;
  const myRow = (): Player | undefined => (net.identity ? net.conn?.db.player.identity.find(net.identity) ?? undefined : undefined);
  const myRoom = (): Room | undefined => (myRoomId !== null ? net.conn?.db.room.id.find(myRoomId) ?? undefined : undefined);
  const roomPlayers = (): Player[] => (myRoomId === null ? [] : [...(net.conn?.db.player.iter() ?? [])].filter((p) => p.roomId === myRoomId));
  const isHost = () => !!myRoom() && !!net.identity && myRoom()!.hostIdentity.isEqual(net.identity);
  /** The scoreboard is a glance while the round runs, and a window of its own once it is over. */
  const modals = new Modals((id) => id === 'scr-board' && myRoom()?.state !== 2, (top) => {
    if (top !== 'scr-settings') input.cancelCapture();
    placeToasts(top);
  });
  const nameValue = () => ($<HTMLInputElement>('in-name').value.trim() || settings.name || randomCallsign()).slice(0, C.NAME_MAX);

  /** Wrap a reducer call: show SenderError text as a toast. */
  const call = async (p: Promise<void> | undefined): Promise<boolean> => {
    if (!p) { toast('Not connected'); return false; }
    try { await p; return true; } catch (e) { toast(errorText(e)); return false; }
  };

  // ---------------------------------------------------------------- emotes
  const emoteDock = $('emote-dock');
  let myLevel = 1;
  const sendEmote = (index: number): void => {
    if (myRoom()?.state !== 1) return;
    if (myLevel < C.STICKER_LEVELS[index]) {
      toast(`Reach level ${C.STICKER_LEVELS[index]} to unlock that sticker`, 'info');
      return;
    }
    audio.play('click');
    game.localEmote(index); // instant locally; the server echo reaches everyone else
    void call(net.conn?.reducers.emote({ emote: index }));
  };
  const wheel = new EmoteWheel($('emote-bar'), $('btn-emote'), C.EMOTES, C.EMOTES.map((_, i) => stickerDataURL(i)), {
    send: sendEmote,
    locked: (i) => myLevel < C.STICKER_LEVELS[i],
    click: () => audio.play('click'),
  });
  const chatWheel = new EmoteWheel($('chat-wheel'), $('btn-chat'), C.QUICK_CHAT, null, {
    send: (line) => {
      if (!myRoom()) return;
      audio.play('click');
      game.localChat(line);
      void call(net.conn?.reducers.quickChat({ line }));
    },
    locked: () => false,
    click: () => audio.play('click'),
  });
  const setEmoteOpen = (open: boolean): void => {
    if (open) return;
    wheel.close();
    chatWheel.close();
  };
  /** The emote button lives beside the mini leaderboard, wherever that ends up on this screen. */
  function placeEmoteDock(): void {
    if (emoteDock.classList.contains('hidden') || $('scr-game').classList.contains('hidden')) return;
    const r = $('mini-board').getBoundingClientRect();
    if (r.width < 10) return;
    // On a narrow screen the two buttons stack, and failing that they sit a row lower.
    const row = document.querySelector('.tc-row')!.getBoundingClientRect();
    const noRoom = () => r.left - 8 - emoteDock.offsetWidth < row.right + 4;
    emoteDock.classList.remove('stack');
    emoteDock.classList.toggle('stack', noRoom());
    const tight = noRoom();
    emoteDock.style.top = `${Math.round(tight ? row.bottom + 6 : r.top)}px`;
    emoteDock.style.right = `${Math.max(8, Math.round(window.innerWidth - r.left + 8))}px`;
  }
  window.addEventListener('resize', placeEmoteDock);
  const dockWatch = new ResizeObserver(placeEmoteDock);
  dockWatch.observe($('mini-board'));
  dockWatch.observe(document.querySelector('.tc-row')!);
  /** Dim the stickers this player has not earned yet. */
  const paintStickerLocks = (): void => {
    wheel.paintLocks((i) => (myLevel < C.STICKER_LEVELS[i] ? `Reach level ${C.STICKER_LEVELS[i]} to unlock` : C.EMOTES[i]));
  };
  paintStickerLocks();

  const social = new Social({
    net: home,
    play: () => net,
    name: () => nameValue(),
    settings,
    toast,
    call,
    click: () => audio.play('click'),
    level: () => myLevel,
    earned: (note) => earn(0, [note]),
    inRoom: () => myRoomId !== null,
    inviteRoom: () => { const r = myRoom(); return r && !r.quick && !watching ? r.code : null; },
    join: (code) => join(code),
  });
  const rooms = new RoomBrowser({
    dev: DEV,
    join: (code) => join(code),
    watch: (code) => void watch(code),
    rating: () => myRating,
    click: () => audio.play('click'),
    ping: (id) => (id === net.region.id && time.synced ? time.rtt : pings.get(id)),
    opened: () => { for (const r of REGIONS) void netFor(r).catch(() => {}); },
  });
  let trophies: Trophy[] = [];
  const locker = new Locker({
    icon: (name) => atlas.iconURL(name, 3),
    record: () => (myProfile ? { ...myProfile, bestMedal: trophies.reduce((m, t) => Math.max(m, t.tier), -1) } : null),
    look: () => myProfile?.look ?? 0,
    color: () => '#22D3EE',
    wear: (look) => {
      if (!myProfile) { toast('Finish a round first: there is nothing to wear yet'); return; }
      void call(home.conn?.reducers.setLook({ look })).then((ok) => { if (ok && net !== home) void passTo(net); });
    },
    click: () => audio.play('click'),
  });
  $('profile-tabs').addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest<HTMLElement>('[data-tab]')?.dataset.tab === 'locker') locker.render();
  });
  $('train-hint').classList.toggle('hidden', settings.trained);
  // The first unexpected error of each kind reaches the moderators too (see the privacy policy).
  setErrorSink((place, message) => void home.conn?.reducers.reportError({ place, message, agent: navigator.userAgent.slice(0, 160) }).catch(() => {}));

  // ---------------------------------------------------------------- profile and season
  /** This player's rating as others see it (0 while placing). */
  let myRating = 0;
  let myProfile: Profile | null = null;
  /** How far through the current level, 0 to 1. */
  const levelShare = (xp: number): number => {
    const level = C.levelOf(xp);
    const from = C.xpForLevel(level);
    return (xp - from) / (C.xpForLevel(level + 1) - from);
  };
  function renderProfile(p: Profile): void {
    myProfile = p;
    myRating = placed(p.ratedRounds) ? Math.round(p.rating) : 0;
    if (!$('locker-items').closest('.tab-body')?.classList.contains('hidden')) locker.render();
    const rank = $('pf-rank');
    rank.textContent = rankText(p.rating, p.ratedRounds);
    rank.style.color = myRating ? tierOf(myRating).color : '';
    rank.classList.toggle('hidden', p.ratedRounds === 0);
    renderRanked();
    myLevel = C.levelOf(p.xp);
    $('pf-level').textContent = `LV ${myLevel}`;
    $('pf-fill').style.transform = `scaleX(${levelShare(p.xp)})`;
    $('profile-chip').title = `${p.xp} XP · ${p.wins} wins · ${p.kills} kills · best round ${p.bestKills} kills`;
    $('profile-chip').classList.remove('hidden');
    paintStickerLocks();
    social.renderTrails();
    $('train-hint').classList.toggle('hidden', settings.trained || p.rounds > 0);
  }
  let ladderRows: RatingBoard[] = [];
  function renderRanked(): void {
    const p = myProfile;
    if (!p || p.ratedRounds === 0) {
      $('rank-card').innerHTML = '<b>Unranked</b><small>Finish a round against another person to start your placement.</small>';
    } else if (!placed(p.ratedRounds)) {
      $('rank-card').innerHTML = `<b>${rankText(p.rating, p.ratedRounds)}</b><small>Your rank shows after ${PLACEMENT_ROUNDS} rated rounds.</small>`;
    } else {
      const t = tierOf(p.rating);
      $('rank-card').innerHTML = `<b style="color:${t.color}">${t.name}</b><span class="rank-num">${Math.round(p.rating)}</span><small>Best ${Math.round(p.peakRating)} · ${p.ratedRounds} rated rounds${p.abandons ? ` · left ${p.abandons}` : ''}</small>`;
    }
    const season = C.seasonOf(Date.now());
    const next = new Date(Date.UTC(Math.floor(season / 12), (season % 12) + 1, 1));
    const days = Math.max(1, Math.ceil((next.getTime() - Date.now()) / 86_400_000));
    $('season-left').textContent = `Season ${C.seasonName(season)} ends in ${days} ${days === 1 ? 'day' : 'days'}. Your best rank this season earns its medal, then ratings ease halfway back to 1000.`;
    const past = [...trophies].sort((a, b) => b.season - a.season);
    $('trophy-list').classList.toggle('hidden', past.length === 0);
    $('trophy-list').innerHTML = past.map((t) => `<li style="color:${TIERS[t.tier]?.color ?? 'inherit'}">${C.seasonName(t.season)} · ${TIERS[t.tier]?.name ?? ''} ${t.rating}</li>`).join('');
    const rows = [...ladderRows].filter((r) => r.season === season).sort((a, b) => b.rating - a.rating);
    $('ladder-empty').classList.toggle('hidden', rows.length > 0);
    $('ladder-table').classList.toggle('hidden', rows.length === 0);
    $('ladder-body').innerHTML = rows.map((r, i) => {
      const me = r.identity.toHexString() === home.ownerKey ? ' class="me"' : '';
      return `<tr${me}><td><span class="rank r${i + 1}">${i + 1}</span></td><td>${escapeHtml(r.name)}</td><td>${tierTag(r.rating)}</td><td class="num">${r.rating}</td></tr>`;
    }).join('');
  }
  let boardRows: SeasonBoard[] = [];
  function renderSeason(): void {
    const season = C.seasonOf(Date.now());
    $('season-title').textContent = `Season · ${C.seasonName(season)}`;
    const rows = boardRows.filter((r) => r.season === season).sort((a, b) => b.score - a.score);
    $('season-empty').classList.toggle('hidden', rows.length > 0);
    $('season-table').classList.toggle('hidden', rows.length === 0);
    $('season-body').innerHTML = rows.map((r, i) => {
      const me = r.identity.toHexString() === home.ownerKey ? ' class="me"' : '';
      return `<tr${me}><td><span class="rank r${i + 1}">${i + 1}</span></td><td>${escapeHtml(r.name)}</td><td class="num">${r.level}</td><td class="num">${r.score}</td></tr>`;
    }).join('');
  }

  /** Taps that arrive while a room is already being entered do nothing. */
  let entering = false;
  async function enterOnce(go: () => Promise<boolean>): Promise<boolean> {
    if (entering) return false;
    entering = true;
    document.body.classList.add('entering');
    try {
      return await go();
    } finally {
      entering = false;
      document.body.classList.remove('entering');
    }
  }

  const lobby = new LobbyView({
    send: (mode, roundSec, teams, rules, match) => void call(net.conn?.reducers.updateRoomSettings({ mode, roundSec, teams, rules, match })),
    kick: (target) => {
      // Kicking one of our own CPU players: also close its connection.
      const bot = game.bots.get(target.toHexString());
      void call(net.conn?.reducers.kickPlayer({ target })).then((ok) => { if (ok && bot) game.bots.remove(bot); });
    },
    moveTeam: (target) => void call(net.conn?.reducers.movePlayerTeam({ target })),
    friend: (target, name) => social.addFriend(target, name),
    isFriend: (key) => social.isFriend(key),
    click: () => audio.play('click'),
  });

  // ---------------------------------------------------------------- net → game
  net.h = {
    state: (s) => {
      const text = s === 'waking' ? 'Waking up the server…' : s === 'reconnecting' ? 'Reconnecting…' : s === 'connecting' ? 'Connecting…' : s === 'offline' ? 'Offline' : '';
      $('conn-status').textContent = text;
      const notice = $('ov-reconnect');
      notice.textContent = text;
      notice.classList.toggle('hidden', s === 'connected' || !$('scr-loading').classList.contains('hidden') || s === 'connecting');
      if (s === 'connected') time.start();
    },
    reconnected: () => void rejoinSaved(),
    restarted: (which) => {
      if (which !== net || myRoomId === null) return;
      // Everything on screen came from the old connection: load the room again from scratch.
      const watched = watching !== null ? game.room?.code : undefined;
      const seat = Net.savedRoom;
      leaveLocal(false);
      if (watched) {
        void watch(watched);
        return;
      }
      Net.savedRoom = seat;
      void rejoinSaved();
    },
    chat: (e) => game.onChat(e),
    invite: (e) => social.onInvite(e),
    friends: (rows) => { social.setFriends(rows); queueRoute(); },
    challenge: (c, old) => social.onChallenge(c, old),
    trophies: (rows, fresh) => {
      trophies = rows;
      if (fresh) {
        audio.play('sting', 0.6);
        toast(`Season ${C.seasonName(fresh.season)} finished in ${TIERS[fresh.tier]?.name}: ${TIERS[fresh.tier]?.name} medal unlocked`, 'info');
      }
      renderRanked();
      if (!$('locker-items').closest('.tab-body')?.classList.contains('hidden')) locker.render();
    },
    owner: () => {
      // Linked or unlinked: the level, stickers and trails now follow another profile.
      const pf = home.owner ? home.conn?.db.profile.identity.find(home.owner) : undefined;
      if (pf) renderProfile(pf);
      else {
        myLevel = 1;
        myRating = 0;
        myProfile = null;
        $('pf-level').textContent = 'LV 1';
        $('pf-fill').style.transform = 'scaleX(0)';
        $('pf-rank').classList.add('hidden');
        paintStickerLocks();
        renderRanked();
      }
      renderSeason();
      social.renderDevices();
      social.renderDaily();
    },
    kicked: (e) => {
      toast(e.reason || `The host removed you from room ${e.roomCode}`);
      leaveLocal(false);
    },
    pong: (e) => time.onPong(e.clientMs, e.serverMicros),
    profile: (p, old) => {
      if (p.identity.toHexString() !== home.ownerKey) return;
      // After a reconnect rows arrive as new ones, and a first round creates the profile.
      const known = old ?? (myProfile?.identity.isEqual(p.identity) ? myProfile : null);
      const before = known ?? (myRoomId !== null && p.rounds === 1 ? { xp: 0, rounds: 0, ratedRounds: 0, abandons: 0, rating: RATING_START } : null);
      renderProfile(p);
      if (!before) return;
      const gained = p.xp - before.xp;
      const notes: string[] = [];
      let cheer = false;
      if (p.ratedRounds > before.ratedRounds) {
        const change = Math.round(p.rating) - Math.round(before.rating);
        const tier = tierOf(p.rating);
        if (p.abandons > before.abandons) toast(`Left a rated round: counted as a loss (${change >= 0 ? '+' : ''}${change})`);
        else if (!placed(p.ratedRounds)) notes.push(`Placement round ${p.ratedRounds} of ${PLACEMENT_ROUNDS}`);
        else if (!placed(before.ratedRounds)) { cheer = true; notes.push(`Placed: ${tier.name} ${Math.round(p.rating)}`); }
        else if (tier.min > tierOf(before.rating).min) { cheer = true; notes.push(`Promoted to ${tier.name} ${Math.round(p.rating)}`); }
        else notes.push(`Rating ${change >= 0 ? '+' : ''}${change} · ${tier.name} ${Math.round(p.rating)}`);
      }
      const was = C.levelOf(before.xp);
      if (myLevel > was) {
        cheer = true;
        const opened = C.EMOTES.filter((_, i) => C.STICKER_LEVELS[i] > was && C.STICKER_LEVELS[i] <= myLevel);
        notes.push(`Level ${myLevel}!`, ...opened.map((name) => `${name} sticker unlocked`));
      }
      if (cheer) audio.play('sting', 0.6);
      if (p.rounds > before.rounds) earn(gained, notes);
      else if (gained > 0) toast([`+${gained} XP`, ...notes].join(' · '), 'info');
    },
    seasonBoard: (rows) => {
      boardRows = rows;
      renderSeason();
    },
    ratingBoard: (rows) => {
      ladderRows = rows;
      renderRanked();
    },
    listings: (region, rows) => rooms.set(region, rows),
    pass: (pass) => { const w = passWaiters.shift(); w?.(pass); },
    roomChanged: (r) => {
      if (r && r.id === myRoomId) game.setRoom(r);
      if (!r && watching !== null && !myRoom()) {
        leaveLocal(false);
        toast('That room has closed', 'info');
      }
      queueRoute();
    },
    playerUpsert: (p, old) => {
      const mine = p.identity.toHexString() === net.myKey;
      if (mine) {
        if (p.roomId !== myRoomId) {
          enterRoom(p.roomId);
          restoreLoadout();
        } else if (watching !== null) {
          // Taking a seat in the room being watched: its rows are already here.
          stopWatching();
          restoreLoadout();
        }
        if (old && old.alive && !p.alive) game.killedBy = game.killedBy || 'Eliminated';
        if (pendingPrimary !== null && p.primary === pendingPrimary) pendingPrimary = null;
        if (pendingNade !== null && p.nade === pendingNade) pendingNade = null;
      }
      if (p.roomId === myRoomId) game.playerUpsert(p);
      queueRoute();
    },
    playerDelete: (p) => {
      if (p.identity.toHexString() === net.myKey) {
        if (myRoomId !== null && p.roomId === myRoomId) leaveLocal(false);
      } else if (p.roomId === myRoomId) {
        game.playerDelete(p);
        // One of our CPU players was removed (kicked): close its connection too.
        const bot = game.bots.get(p.identity.toHexString());
        if (bot) game.bots.remove(bot);
      }
      queueRoute();
    },
    pstateUpsert: (s) => { if (s.roomId === myRoomId) game.pstateUpsert(s); },
    pickupUpsert: (p) => { if (p.roomId === myRoomId) game.pickupUpsert(p); },
    pickupDelete: (p) => game.pickupDelete(p),
    grenadeInsert: (g) => { if (g.roomId === myRoomId) game.grenadeInsert(g); },
    grenadeDelete: (g) => game.grenadeDelete(g),
    shot: (e) => game.onShot(e),
    hit: (e) => game.onHit(e),
    kill: (e) => game.onKill(e),
    melee: (e) => game.onMelee(e),
    boom: (e) => game.onBoom(e),
    pickupTaken: (e) => game.onPickup(e),
    emote: (e) => game.onEmote(e),
    notice: (e) => game.onNotice(e),
    hillUpsert: (h) => game.hillUpsert(h),
    hillDelete: () => game.hillDelete(),
    flagUpsert: (f, old) => { if (f.roomId === myRoomId) game.flagUpsert(f, old); },
    flagDelete: (f) => game.flagDelete(f),
  };
  // The connection may already be up (it was started during loading): start the clock sync now.
  if (net.conn) time.start();

  // ---------------------------------------------------------------- what a round paid
  /** Shown inside the results; as one message if it only arrives once they are gone. */
  let earned: { xp: number; notes: string[]; shown: boolean } | null = null;
  let earnedTimer: ReturnType<typeof setTimeout> | undefined;
  function earn(xp: number, notes: string[]): void {
    if (myRoomId === null) {
      if (xp > 0 || notes.length) toast([...(xp > 0 ? [`+${xp} XP`] : []), ...notes].join(' · '), 'info');
      return;
    }
    earned ??= { xp: 0, notes: [], shown: false };
    earned.xp += xp;
    earned.notes.push(...notes);
    queueRoute();
    clearTimeout(earnedTimer);
    // The profile and the results come in separate rows, in either order.
    earnedTimer = setTimeout(() => {
      if (!earned || earned.shown) return;
      toast([...(earned.xp > 0 ? [`+${earned.xp} XP`] : []), ...earned.notes].join(' · '), 'info');
      earned = null;
    }, 900);
  }
  let rewardsHtml = '';
  function renderRewards(ended: boolean): void {
    if (!ended && earned?.shown) earned = null;
    const now = ended && !watching ? earned : null;
    if (now) now.shown = true;
    const html = !now ? '' : [
      now.xp > 0 ? `<b class="rw xp">+${now.xp} XP</b>` : '',
      myProfile ? `<span class="rw">LV ${myLevel}<span class="pf-bar"><i style="transform:scaleX(${levelShare(myProfile.xp)})"></i></span></span>` : '',
      ...now.notes.map((n) => `<span class="rw">${escapeHtml(n)}</span>`),
    ].join('');
    $('rewards').classList.toggle('hidden', !html);
    if (html !== rewardsHtml) $('rewards').innerHTML = html;
    rewardsHtml = html;
  }

  function stopWatching(): void {
    watching = null;
    game.spectating = false;
    document.body.classList.remove('spectating');
  }

  function enterRoom(roomId: bigint): void {
    // An invite can be accepted with a window open over the menu.
    for (const id of ['scr-settings', 'scr-howto', 'scr-season', 'scr-rooms', 'scr-report']) showOverlay(id, false);
    closePause();
    // An invite can also be accepted while watching, or in the middle of training.
    stopWatching();
    if (training === 'on') training = null;
    duelOpponent = '';
    game.clear();
    boardHtml = '';
    pendingPrimary = null;
    pendingNade = null;
    listedPending = null;
    myRoomId = roomId;
    net.subscribeRoom(roomId);
    const r = myRoom();
    if (r) Net.savedRoom = r.code;
  }

  function releaseWakeLock(): void {
    void wakeLock?.release().catch(() => {});
    wakeLock = null;
  }

  function leaveLocal(callServer: boolean): void {
    if (callServer && !watching) void net.conn?.reducers.leaveRoom({}).catch(() => {});
    stopWatching();
    training = null;
    duelOpponent = '';
    Net.savedRoom = null;
    myRoomId = null;
    boardHtml = '';
    pendingPrimary = null;
    pendingNade = null;
    net.subscribeRoom(null);
    game.clear();
    boardHeld = false;
    closePause();
    releaseWakeLock();
    if (INVITE) history.replaceState(null, '', location.pathname + (DEV ? '?dev=1' : ''));
    queueRoute();
  }

  async function rejoinSaved(): Promise<void> {
    const code = Net.savedRoom;
    if (!code || !(await playOn(regionOfCode(code))) || !net.conn) return;
    try {
      await net.conn.reducers.joinRoom({ code, name: nameValue(), bot: false });
    } catch {
      // Refused, so the seat is gone. If the line dropped instead, the next connection tries again.
      if (net.conn) Net.savedRoom = null;
      queueRoute();
    }
  }

  // ---------------------------------------------------------------- regions
  /** The server new matches go to: the player's pick, or the one with the lowest ping. */
  function chosenRegion(): Region {
    const picked = regionById(settings.region);
    if (picked) return picked;
    let best = HOME;
    for (const r of REGIONS) if ((pings.get(r.id) ?? Infinity) < (pings.get(best.id) ?? Infinity) - 20) best = r;
    return best;
  }

  /** The connection to one server, opened the first time it is needed. */
  async function netFor(r: Region): Promise<Net> {
    let n = nets.get(r.id);
    if (!n) {
      n = new Net(r, false);
      n.h = home.h;
      nets.set(r.id, n);
    }
    void n.connect();
    for (const start = performance.now(); !n.conn; ) {
      if (performance.now() - start > 12_000) throw new Error('timeout');
      await new Promise((done) => setTimeout(done, 50));
    }
    return n;
  }

  /** Passes from home arrive as events, in the order they were asked for. */
  const passWaiters: ((pass: string) => void)[] = [];
  /** Show a match server who this player is at home, so its rounds count there. */
  async function passTo(n: Net): Promise<void> {
    if (n === home || !home.conn || !n.conn || !n.identity) return;
    let got: (pass: string | null) => void = () => {};
    const pass = new Promise<string | null>((resolve) => { got = resolve; });
    const late = setTimeout(() => got(null), 8000);
    passWaiters.push(got);
    try {
      await home.conn.reducers.requestPass({ remote: n.identity.toHexString() });
      const signed = await pass;
      if (!signed) throw new Error('no pass');
      await n.conn.reducers.usePass({ pass: signed });
    } finally {
      clearTimeout(late);
      // A request that failed must not take the pass meant for the next one.
      const i = passWaiters.indexOf(got);
      if (i >= 0) passWaiters.splice(i, 1);
    }
  }

  /** Play on this server from now on. Leaves a room on another server first. */
  async function playOn(r: Region): Promise<boolean> {
    if (net.region.id === r.id) {
      if (net !== home) await passTo(net).catch(() => {});
      return true;
    }
    let n: Net;
    try {
      n = await netFor(r);
    } catch {
      toast(`Could not reach the ${r.name} server`);
      return false;
    }
    try {
      await passTo(n);
    } catch {
      toast('Playing as a guest: this match will not count toward your progress');
    }
    if (myRoomId !== null) leaveLocal(true);
    game.bots.cool();
    net = n;
    game.net = n;
    time.start();
    showRegion();
    return true;
  }

  /** The small server label on the home screen. */
  function showRegion(): void {
    const el = $('region-chip');
    if (REGIONS.length < 2) { el.classList.add('hidden'); return; }
    const r = chosenRegion();
    const ms = pings.get(r.id);
    el.textContent = `${r.name}${ms !== undefined && Number.isFinite(ms) ? ` · ${Math.round(ms)} ms` : ''}`;
    el.classList.remove('hidden');
  }

  // ---------------------------------------------------------------- router
  /**
   * A player row changes on almost every sync (HP, ammo, ping…), so routing per event used to
   * rebuild the lobby/scoreboard dozens of times a second and replay entry animations. Coalesce
   * all of those events into at most one route per animation frame.
   */
  let routeQueued = false;
  function queueRoute(): void {
    if (routeQueued) return;
    routeQueued = true;
    requestAnimationFrame(() => {
      routeQueued = false;
      route();
    });
  }
  /** Last scoreboard markup, so score updates redraw the table only when a value changed. */
  let boardHtml = '';
  function route(): void {
    if (!$('btn-tap').classList.contains('hidden') || !net.conn || !$('scr-loading').classList.contains('hidden')) return;
    const room = myRoom();
    const me = myRow();
    // Dev rooms allow teleporting, so nobody should join one without knowing.
    document.body.classList.toggle('dev-room', !!room?.dev);
    if (watching !== null && room && room.id === watching && (!me || me.roomId !== room.id)) {
      routeSpectator(room);
      return;
    }
    if (!room || !me || me.roomId !== room.id) {
      showScreen('scr-home');
      for (const id of ['scr-respawn', 'scr-loadout', 'scr-board', 'scr-menu']) showOverlay(id, false);
      game.stop();
      game.setAttract(true);
      setPlaying(false);
      setEmoteOpen(false);
      $('emote-dock').classList.add('hidden');
      wasDead = false;
      renderRewards(false);
      checkRotate();
      return;
    }
    if (Net.savedRoom !== room.code) Net.savedRoom = room.code;
    if (room.state === 0) {
      showScreen('scr-lobby');
      game.stop();
      game.setAttract(true);
      setPlaying(false);
      closePause();
      boardHeld = false;
      renderRewards(false);
      for (const id of ['scr-respawn', 'scr-loadout', 'scr-board']) showOverlay(id, false);
      setEmoteOpen(false);
      $('emote-dock').classList.add('hidden');
      wasDead = false;
      renderLobby(room);
      checkRotate();
      if (training === 'setup' && isHost()) void setUpTraining(room);
      if (regroup.length && isHost()) void sendRegroupInvites(room);
      return;
    }
    if ($('scr-game').classList.contains('hidden')) {
      showScreen('scr-game');
      showOverlay('scr-season', false); // the round starts whatever the lobby had open
    }
    touch.show(isTouchDevice || input.usingTouch);
    touch.setButtons(game.touchButtons());
    $('btn-fullscreen').classList.toggle('hidden', !document.fullscreenEnabled);
    game.start();
    void acquireWakeLock();
    const ended = room.state === 2;
    const choosing = room.state === 3;
    const dead = !me.alive && !ended && !choosing;
    if (ended) closePause();
    if (menuOpen) $('menu-leave-warn').classList.toggle('hidden', !leavingCosts());
    if (ended || choosing) boardHeld = false;
    setPlaying(!ended && !choosing && !menuOpen);
    document.body.classList.toggle('dead', dead);
    document.body.classList.toggle('free-ammo', room.rules.infiniteAmmo);
    // The loadout picks stay up through the killcam, or the replay would eat most of the wait.
    showOverlay('scr-respawn', dead && !menuOpen);
    $('scr-respawn').classList.toggle('replay', game.inKillcam);
    $('btn-skip-killcam').classList.toggle('hidden', !game.inKillcam);
    showOverlay('scr-loadout', choosing && !menuOpen);
    if (choosing) renderLoadout(me, room);
    // Emotes are for the match only; the dock stays above the respawn overlay while dead.
    const covered = ended || choosing || menuOpen || boardHeld;
    $('emote-dock').classList.toggle('hidden', covered);
    if (covered) setEmoteOpen(false);
    // The picker only ever opens from the button/key; dying leaves it closed. Close it on respawn
    // so it does not cover the weapon picker when the next death screen appears.
    else if (!dead && wasDead) setEmoteOpen(false);
    wasDead = dead;
    if (dead) renderRespawn(me, room);
    else game.killedBy = '';
    renderRewards(ended);
    showBoard(ended);
    placeEmoteDock();
    checkRotate();
    fillQuickRoom(room);
    duelStatus(room);
    $('training').classList.toggle('hidden', training !== 'on' || ended);
  }

  /** Hand the keyboard, mouse and sticks to the match, or take them back. */
  function setPlaying(on: boolean): void {
    if (on === input.enabled) return;
    input.enabled = on;
    if (on) {
      // A button that still has the focus would be pressed by the jetpack key.
      if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
    } else {
      input.reset();
      touch.release();
    }
  }
  /** The pause menu, and what was opened from it, never outlive the round they were opened in. */
  function closePause(): void {
    if (!menuOpen) return;
    menuOpen = false;
    for (const id of ['scr-menu', 'scr-settings', 'scr-howto']) showOverlay(id, false);
  }
  let boardEnded = false;
  let boardRoom = 0;
  function showBoard(ended: boolean): void {
    const on = ended || boardHeld;
    if (on) renderBoard(ended);
    const opening = on && ($('scr-board').classList.contains('hidden') || ended !== boardEnded);
    showOverlay('scr-board', on);
    const list = $('board-scroll');
    const room = on ? list.clientHeight : 0;
    if (on && (opening || room !== boardRoom)) {
      // The table scrolls when it has to, so keep this player's row in it: as it opens, and when
      // the rewards arrive and take some of its height.
      const mine = list.querySelector<HTMLElement>('tr.me');
      list.scrollTop = mine ? mine.offsetTop + mine.offsetHeight - list.clientHeight + 8 : 0;
    }
    boardRoom = room;
    if (ended !== boardEnded) {
      boardEnded = ended;
      modals.sync();
    }
  }

  // ---------------------------------------------------------------- spectating
  /** The room being watched without a seat in it. */
  let watching: bigint | null = null;
  function routeSpectator(room: Room): void {
    document.body.classList.add('spectating');
    $('emote-dock').classList.add('hidden');
    setPlaying(false);
    document.body.classList.remove('dead');
    if (room.state === 2) closePause();
    if (room.state !== 1) boardHeld = false;
    for (const id of ['scr-respawn', 'scr-loadout']) showOverlay(id, false);
    if (room.state === 0 || room.state === 3) {
      game.stop();
      game.setAttract(true);
    } else {
      game.start();
    }
    showScreen('scr-game');
    touch.show(false);
    game.spectating = true;
    const info = room.state === 1 ? game.spectateInfo() : null;
    $('spec-name').textContent = info?.name ?? (game.inKillcam ? 'Killcam' : room.state === 1 ? 'Waiting for players' : room.state === 2 ? 'Round over' : 'Waiting for the round to start');
    $('spec-info').textContent = info ? `${info.hp} HP${info.shield ? ` +${info.shield}` : ''} · ${WEAPONS[info.weapon]?.name ?? ''}` : '';
    $('btn-skip-killcam').classList.toggle('hidden', !game.inKillcam);
    renderRewards(false);
    showBoard(room.state === 2);
  }
  const cycleSpectate = (step: number) => {
    const list = game.spectateTargets();
    if (!list.length) return;
    const i = list.findIndex((t) => t.key === game.spectateKey);
    game.spectateKey = list[(i + step + list.length) % list.length].key;
    audio.play('click');
    queueRoute();
  };
  $('btn-spec-prev').addEventListener('click', () => cycleSpectate(-1));
  $('btn-spec-next').addEventListener('click', () => cycleSpectate(1));
  $('btn-spec-leave').addEventListener('click', () => leaveLocal(false));
  async function watch(code: string): Promise<void> {
    if (!(await playOn(regionOfCode(code)))) return;
    const room = await net.findRoom(code);
    if (!room) { toast('Room not found'); return; }
    game.clear();
    watching = room.id;
    myRoomId = room.id;
    net.subscribeRoom(room.id);
    game.setRoom(room);
    queueRoute();
  }
  $('btn-watch').addEventListener('click', () => {
    const code = inCode.value.trim().toUpperCase();
    audio.play('click');
    if (code.length !== 4) { toast('Enter the 4-letter room code to watch'); return; }
    void watch(code);
  });
  setInterval(() => { if (watching !== null) queueRoute(); }, 500);

  // ---------------------------------------------------------------- killcam
  game.onKillcamChange = () => queueRoute();
  $('btn-skip-killcam').addEventListener('click', () => { game.skipKillcam(); queueRoute(); });

  // ---------------------------------------------------------------- training
  /** 'setup' while the room is being prepared, 'on' while the checklist runs. */
  let training: 'setup' | 'on' | null = null;
  const TRAIN_STEPS: [keyof typeof game.did | 'kill', string][] = [
    ['moved', 'Move left and right'],
    ['flew', 'Hold jet to fly'],
    ['fired', 'Fire your gun'],
    ['threw', 'Throw a grenade'],
    ['knifed', 'Swing your knife'],
    ['kill', 'Take down a CPU'],
  ];
  const startTraining = async (): Promise<boolean> => {
    audio.play('click');
    settings.trained = true;
    saveSettings(settings);
    $('train-hint').classList.add('hidden');
    saveName();
    training = 'setup';
    trainingDone = false;
    game.did = { moved: false, flew: false, fired: false, threw: false, knifed: false };
    const ok = await call(net.conn?.reducers.createRoom({ name: nameValue(), mode: C.MODE_ARMS, roundSec: 180, dev: false }));
    if (!ok) training = null;
    return ok;
  };
  for (const id of ['btn-training', 'btn-train-hint']) $(id).addEventListener('click', () => void enterOnce(startTraining));
  async function setUpTraining(room: Room): Promise<void> {
    training = 'on';
    await call(net.conn?.reducers.updateRoomSettings({ mode: C.MODE_ARMS, roundSec: 180, teams: false, rules: { ...room.rules, botSkill: C.BOT_EASY }, match: { ...room.match, objective: C.OBJECTIVE_KILLS } }));
    try {
      await Promise.all([game.bots.add(room.code), game.bots.add(room.code)]);
    } catch (e) { toast(errorText(e)); }
    if (training === 'on' && myRoomId === room.id) await call(net.conn?.reducers.startRound({}));
  }
  let trainingDone = false;
  let trainingHtml = '';
  setInterval(() => {
    if (training !== 'on') return;
    const me = myRow();
    const done = (k: string) => (k === 'kill' ? (me?.kills ?? 0) > 0 : game.did[k as keyof typeof game.did]);
    const html = TRAIN_STEPS.map(([k, text]) => `<li class="${done(k) ? 'ok' : ''}">${text}</li>`).join('');
    if (html !== trainingHtml) $('training').innerHTML = trainingHtml = html;
    if (!trainingDone && TRAIN_STEPS.every(([k]) => done(k))) {
      trainingDone = true;
      audio.play('sting', 0.6);
      toast('Training complete. Try Quick Play next!', 'info');
    }
  }, 300);

  // ---------------------------------------------------------------- play again with this group
  /** People from the last Quick Play round, invited into the next room this player creates. */
  let regroup: Player[] = [];
  async function sendRegroupInvites(room: Room): Promise<void> {
    const list = regroup;
    regroup = [];
    for (const p of list) {
      await call(net.conn?.reducers.invitePlayer({ target: p.identity }));
      await new Promise((r) => setTimeout(r, (C.INVITE_COOLDOWN_SEC + 0.1) * 1000));
    }
    if (list.length) toast(`Invited ${list.length} player${list.length === 1 ? '' : 's'} to room ${room.code}`, 'info');
  }
  $('btn-regroup').addEventListener('click', async () => {
    audio.play('click');
    const group = roomPlayers().filter((p) => !p.isBot && p.identity.toHexString() !== net.myKey);
    await enterOnce(async () => {
      regroup = group;
      leaveLocal(true);
      return call(net.conn?.reducers.createRoom({ name: nameValue(), mode: C.MODE_ARMS, roundSec: C.DEFAULT_ROUND_SEC, dev: DEV }));
    });
  });

  /** Quick Play: the host's tab keeps the room lively with CPU players, and gives them up to humans. */
  let fillingRoom = false;
  function fillQuickRoom(room: Room): void {
    if (!(room.quick || room.duel) || !isHost() || fillingRoom) return;
    game.bots.warm();
    const players = roomPlayers();
    const total = players.length;
    // A duel keeps one CPU only while its host waits alone.
    const want = room.duel ? (players.filter((p) => !p.isBot).length === 1 ? 2 : 0) : C.QUICK_MIN_PLAYERS;
    if (total < want) {
      fillingRoom = true;
      void game.bots.add(room.code).catch((e) => console.warn('CPU player failed to join', e)).finally(() => {
        fillingRoom = false;
        queueRoute();
      });
    } else if (total > want && game.bots.bots.length > 0) {
      game.bots.removeOne();
    }
  }

  /** Duels: say who the opponent is when they arrive. */
  let duelOpponent = '';
  function duelStatus(room: Room): void {
    const opp = room.duel ? roomPlayers().find((p) => !p.isBot && p.identity.toHexString() !== net.myKey) : undefined;
    $('duel-wait').classList.toggle('hidden', !room.duel || !!opp || room.state === 2);
    const key = opp?.identity.toHexString() ?? '';
    if (key && key !== duelOpponent) {
      audio.play('sting', 0.6);
      toast(`Duel: ${opp!.name}${opp!.rating ? ` · ${rankText(opp!.rating, PLACEMENT_ROUNDS)}` : ''} · first to ${C.duelKills(room.dev)}`, 'info');
    }
    duelOpponent = key;
  }

  // ---------------------------------------------------------------- lobby
  function renderLobby(room: Room): void {
    const players = roomPlayers().sort((a, b) => (a.joinedAt.microsSinceUnixEpoch < b.joinedAt.microsSinceUnixEpoch ? -1 : 1));
    const host = isHost();
    if (host) game.bots.warm();
    lobby.render(room, players, net.myKey, host, crownURL, host ? game.bots.joining : 0);
    // Everyone plays on the room's server, so a far-away player feels every shot late.
    const far = players.filter((p) => !p.isBot && p.pingMs > 160);
    $('lobby-lag').classList.toggle('hidden', far.length === 0);
    $('lobby-lag').textContent = far.length === 0 ? '' : `${far.map((p) => `${p.name} ${p.pingMs} ms`).join(', ')} on this ${REGIONS.length > 1 ? `${net.region.name} ` : ''}server. ${REGIONS.length > 1 ? 'A room on the server nearer to most of you plays better: change it in Settings and make a new room.' : 'Expect them to feel some delay.'}`;
    $('btn-start').classList.toggle('hidden', !host);
    $('bot-row').classList.toggle('hidden', !host);
    $('btn-rmbot').classList.toggle('hidden', game.bots.count === 0);
    $<HTMLButtonElement>('btn-addbot').disabled = players.length + game.bots.joining >= C.MAX_PLAYERS;
    $('lobby-wait').classList.toggle('hidden', host);
    $('btn-switch-team').classList.toggle('hidden', !room.teams);
    $('btn-invite-friends').classList.toggle('hidden', room.quick);
    const listed = $<HTMLInputElement>('chk-listed');
    $('tog-listed').classList.toggle('hidden', room.quick || training !== null);
    if (listedPending === room.listed) listedPending = null;
    listed.checked = listedPending ?? room.listed;
    listed.disabled = !host;
  }
  /** The switch shows the host's choice at once; the room row confirms it. */
  let listedPending: boolean | null = null;
  $('chk-listed').addEventListener('change', () => {
    const want = $<HTMLInputElement>('chk-listed').checked;
    audio.play('click');
    listedPending = want;
    void call(net.conn?.reducers.setRoomListed({ listed: want })).then((ok) => {
      if (!ok) listedPending = null;
      else if (want) toast('Anyone can now find this room under Browse rooms', 'info');
      queueRoute();
    });
  });
  $('btn-invite-friends').addEventListener('click', () => { audio.play('click'); social.open('friends'); });

  // ---------------------------------------------------------------- respawn overlay
  function renderRespawn(me: Player, room: Room): void {
    $('killed-by').textContent = me.deaths === 0 && me.kills === 0 && !game.killedBy ? 'Deploying…' : game.killedBy || 'Eliminated';
    $('kill-recap').textContent = game.killedBy ? game.killRecap : '';
    renderPicks(me, room);
  }

  /** The respawn screen and the loadout screen offer the same choices and stay in step. */
  function renderPicks(me: Player, room: Room): void {
    const guns = room.mode === C.MODE_ARMS;
    $('primary-pick').classList.toggle('hidden', !guns);
    $('lo-guns-wrap').classList.toggle('hidden', !guns);
    const sel = pendingPrimary ?? me.primary;
    document.querySelectorAll<HTMLButtonElement>('.pick[data-w]').forEach((b) => b.classList.toggle('sel', Number(b.dataset.w) === sel));
    const nades = nadeOptions(room.mode);
    $('nade-pick').classList.toggle('hidden', nades.length === 0);
    $('lo-nades-wrap').classList.toggle('hidden', nades.length === 0);
    const nade = effectiveNade(room.mode, pendingNade ?? me.nade);
    document.querySelectorAll<HTMLButtonElement>('.pick[data-n]').forEach((b) => {
      const n = Number(b.dataset.n);
      b.classList.toggle('sel', n === nade);
      b.classList.toggle('hidden', !nades.includes(n));
    });
  }
  function renderLoadout(me: Player, room: Room): void {
    $('lo-map').textContent = MAP_NAMES[room.mapId] ?? '';
    const objective = OBJECTIVE_NAMES[room.match.objective] ?? '';
    $('lo-objective').textContent = room.teams && me.team ? `${objective} · ${TEAM_NAMES[me.team]} team` : objective;
    renderPicks(me, room);
  }
  /** Rooms start everyone on the defaults, so bring the last choice along. */
  function restoreLoadout(): void {
    const me = myRow();
    if (!me || !net.conn) return;
    social.sendTrail();
    if (PRIMARIES.includes(settings.primary) && me.primary !== settings.primary) void net.conn.reducers.choosePrimary({ weapon: settings.primary }).catch(() => {});
    if (GRENADES[settings.nade] && me.nade !== settings.nade) void net.conn.reducers.chooseGrenade({ kind: settings.nade }).catch(() => {});
  }
  let loadoutBeep = -1;
  setInterval(() => {
    const room = myRoom();
    if (!room || room.state !== 3) return;
    const left = Math.max(0, Number(room.startedAtMicros) / 1000 - time.serverNow());
    const secs = Math.ceil(left / 1000);
    $('lo-count').textContent = String(secs);
    $('lo-ring-fg').style.strokeDashoffset = String(276.5 * (1 - Math.min(1, left / (C.LOADOUT_SEC * 1000))));
    if (secs <= 3 && secs >= 1 && secs !== loadoutBeep) audio.play('beep', 0.5);
    loadoutBeep = secs;
  }, 100);
  setInterval(() => {
    if ($('scr-respawn').classList.contains('hidden')) return;
    const left = game.respawnLeft();
    const total = (myRoom()?.duel ? C.DUEL_RESPAWN_SEC : C.RESPAWN_SEC) * 1000;
    $('respawn-count').textContent = String(Math.ceil(left / 1000));
    $('ring-fg').style.strokeDashoffset = String(276.5 * (1 - Math.min(1, left / total)));
  }, 100);
  document.querySelectorAll<HTMLButtonElement>('.pick[data-n]').forEach((b) => {
    b.addEventListener('click', () => {
      const kind = Number(b.dataset.n);
      if (!GRENADES[kind]) return;
      audio.play('click');
      pendingNade = kind;
      settings.nade = kind;
      saveSettings(settings);
      const me = myRow();
      const room = myRoom();
      if (me && room) renderPicks(me, room);
      void call(net.conn?.reducers.chooseGrenade({ kind })).then((ok) => {
        if (!ok && pendingNade === kind) { pendingNade = null; queueRoute(); }
      });
    });
  });
  document.querySelectorAll<HTMLButtonElement>('.pick[data-w]').forEach((b) => {
    b.addEventListener('click', () => {
      const w = Number(b.dataset.w);
      if (!PRIMARIES.includes(w)) return;
      audio.play('click');
      // Show the pick at once instead of waiting for the server row to come back.
      pendingPrimary = w;
      settings.primary = w;
      saveSettings(settings);
      const me = myRow();
      const room = myRoom();
      if (me && room) renderPicks(me, room);
      void call(net.conn?.reducers.choosePrimary({ weapon: w })).then((ok) => {
        if (!ok && pendingPrimary === w) { pendingPrimary = null; queueRoute(); }
      });
    });
  });

  // ---------------------------------------------------------------- scoreboard / round end
  function renderBoard(ended: boolean): void {
    const room = myRoom();
    const teams = !!room?.teams;
    let ranked = rankPlayers(roomPlayers());
    let order: number[] = [];
    let heads: string[] = [];
    $('board-title').textContent = ended ? 'ROUND OVER' : 'SCOREBOARD';
    $('winner').classList.toggle('hidden', !ended || ranked.length === 0);
    if (teams) {
      // Team match: group by team, team with the higher total wins.
      const caps = game.flagCaps();
      const [red, blue] = caps ?? game.teamScores();
      const myTeam = myRow()?.team ?? 0;
      // Level on captures, the team with more points takes it, as it does for XP.
      const [tieRed, tieBlue] = game.teamScores();
      const lead = red !== blue ? red - blue : caps ? tieRed - tieBlue : 0;
      const win = lead === 0 ? 0 : lead > 0 ? C.TEAM_RED : C.TEAM_BLUE;
      order = win === C.TEAM_BLUE ? [C.TEAM_BLUE, C.TEAM_RED] : [C.TEAM_RED, C.TEAM_BLUE];
      heads = [`${red}`, `${blue}`];
      ranked = order.flatMap((team) => ranked.filter((p) => p.team === team));
      $('winner-name').innerHTML = win === 0 ? `DRAW · ${red} – ${blue}` : `<span style="color:${TEAM_CSS[win]}">${TEAM_NAMES[win]} TEAM WINS</span> · ${Math.max(red, blue)} – ${Math.min(red, blue)}${win === myTeam ? ' · VICTORY' : ''}`;
    } else if (ended && ranked[0]) {
      $('winner-name').textContent = ranked[0].identity.toHexString() === net.myKey ? 'YOU WIN!' : `${ranked[0].name} wins`;
    }
    /** A heading above each side, the one in front first. */
    const teamHead = (p: Player, i: number) => (!teams || ranked[i - 1]?.team === p.team ? '' : `<tr class="team-row" style="color:${TEAM_CSS[p.team]}"><td></td><td>${TEAM_NAMES[p.team]} TEAM</td><td class="num">${heads[p.team - 1] ?? ''}</td><td></td><td></td><td></td></tr>`);
    const boardRows = ranked.map((p, i) => {
      const me = p.identity.toHexString() === net.myKey ? ' class="me"' : '';
      const ping = p.isBot ? '<span class="cpu-tag">CPU</span>' : !p.connected ? '<span class="lost-tag">LOST</span>' : p.pingMs ? `<span class="ping ${pingClass(p.pingMs)}">${p.pingMs}</span>` : '–';
      const rank = teams ? ranked.filter((q, j) => j <= i && q.team === p.team).length : i + 1;
      const key = p.identity.toHexString();
      const tools = p.isBot || key === net.myKey || watching ? '' : `<span class="row-tools">${social.isFriend(key) ? '' : `<button class="row-btn" data-act="friend" data-id="${key}" title="Add friend" aria-label="Add ${escapeHtml(p.name)} as a friend"><svg class="ic"><use href="#i-friend" /></svg></button>`}<button class="row-btn" data-act="report" data-id="${key}" title="Report" aria-label="Report ${escapeHtml(p.name)}"><svg class="ic"><use href="#i-flag" /></svg></button></span>`;
      return `${teamHead(p, i)}<tr${me}><td><span class="rank r${rank}">${rank}</span></td><td><span class="pn"><span class="avatar" style="width:12px;height:12px;border-radius:4px;background:${playerCss(p.colorIdx, teams ? p.team : 0)};color:${playerCss(p.colorIdx, teams ? p.team : 0)}"></span><span class="pname">${escapeHtml(p.name)}</span>${tierTag(p.rating)}${tools}</span></td><td class="num">${p.score}</td><td class="num">${p.kills}</td><td class="num">${p.deaths}</td><td class="num">${ping}</td></tr>`;
    }).join('');
    if (boardRows !== boardHtml) {
      $('board-body').innerHTML = boardRows;
      boardHtml = boardRows;
    }
    $('end-actions').classList.toggle('hidden', !ended);
    $('btn-again').classList.toggle('hidden', !isHost() || !!room?.quick);
    $('btn-to-lobby').classList.toggle('hidden', !isHost() || !!room?.quick || !!room?.duel);
    $('btn-regroup').classList.toggle('hidden', !room?.quick || !!watching || roomPlayers().filter((p) => !p.isBot).length < 2);
    $('lobby-countdown').classList.toggle('hidden', !ended);
    updateCountdown();
  }
  /** "Back to the lobby in N s": every player returns automatically when it reaches zero. */
  function updateCountdown(): void {
    const room = myRoom();
    if (!room || room.state !== 2 || room.lobbyAtMicros === 0n) return;
    const left = Math.max(0, Math.ceil((Number(room.lobbyAtMicros) / 1000 - time.serverNow()) / 1000));
    $('lobby-countdown').textContent = room.quick || room.duel ? `Next round in ${left} s` : `Everyone returns to the lobby in ${left} s`;
  }
  setInterval(updateCountdown, 250);
  const holdBoard = (show: boolean) => {
    const on = show && myRoom()?.state === 1 && !menuOpen;
    if (on === boardHeld) return;
    boardHeld = on;
    queueRoute();
  };
  input.onScoreboard = holdBoard;
  input.ownsTab = () => {
    const top = modals.top();
    return !$('scr-game').classList.contains('hidden') && (top === null || (top === 'scr-board' && boardHeld));
  };
  $('mini-board').addEventListener('click', () => holdBoard(!boardHeld));
  $('scr-board').addEventListener('click', (e) => {
    if (boardHeld && !(e.target as HTMLElement).closest('button')) holdBoard(false);
  });

  // ---------------------------------------------------------------- menu & settings
  /** Would leaving now count as a loss? Mirrors penalizeLeaver on the server. */
  const leavingCosts = () => {
    const room = myRoom();
    const me = myRow();
    if (!room || !me || room.dev || room.state !== 1 || watching) return false;
    const from = Math.max(Number(me.joinedAt.microsSinceUnixEpoch), Number(room.startedAtMicros)) / 1000;
    if (time.serverNow() - from < LEAVE_GRACE_SEC * 1000) return false;
    return roomPlayers().some((p) => !p.isBot && p.connected && p.identity.toHexString() !== net.myKey && (!room.teams || p.team !== me.team));
  };
  const openMenu = (open: boolean) => {
    menuOpen = open;
    showOverlay('scr-menu', open);
    if (open) {
      boardHeld = false;
      input.reset();
      setEmoteOpen(false);
    }
    queueRoute();
  };
  const CLOSABLE = ['scr-settings', 'scr-howto', 'scr-season', 'scr-rooms', 'scr-report'];
  /** Close the window on top. False if there was none that a player may dismiss. */
  const goBack = (): boolean => {
    if (wheel.isOpen || chatWheel.isOpen) setEmoteOpen(false);
    else if (modals.top() === 'scr-menu') openMenu(false);
    else if (CLOSABLE.includes(modals.top() ?? '')) modals.close(modals.top()!);
    else if (boardHeld) holdBoard(false);
    else return false;
    return true;
  };
  /** Pausing makes sense while a round runs or is about to. */
  const pause = () => {
    const state = myRoom()?.state;
    if (state === 1 || state === 3) openMenu(true);
  };
  input.onEscape = () => { if (!goBack()) pause(); };
  new PadNav({
    scope: () => {
      const top = modals.top();
      if (top) return boardHeld && top === 'scr-board' ? null : $(top);
      if (!$('scr-respawn').classList.contains('hidden')) return $('scr-respawn');
      return ['scr-loading', 'scr-home', 'scr-lobby'].map((id) => $(id)).find((el) => !el.classList.contains('hidden')) ?? null;
    },
    back: goBack,
    menu: () => { if (menuOpen) openMenu(false); else pause(); },
  });
  input.onQuickEmote = (slot) => {
    if (!$('emote-dock').classList.contains('hidden')) sendEmote(settings.quickStickers[slot] ?? slot);
  };
  $('board-body').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
    const p = roomPlayers().find((q) => q.identity.toHexString() === b?.dataset.id);
    if (!b || !p) return;
    audio.play('click');
    if (b.dataset.act === 'friend') social.addFriend(p.identity, p.name);
    else social.report(p.identity, p.name);
  });
  input.onChat = () => {
    if (!$('emote-dock').classList.contains('hidden')) chatWheel.toggle();
  };
  input.onEmote = () => {
    if (!$('emote-dock').classList.contains('hidden')) wheel.toggle();
  };
  input.onDebug = () => {
    settings.showDebug = !settings.showDebug;
    game.debug = settings.showDebug;
    $<HTMLInputElement>('set-fps').checked = settings.showDebug;
    saveSettings(settings);
  };
  $('btn-menu').addEventListener('click', () => openMenu(true));
  $('btn-menu-resume').addEventListener('click', () => openMenu(false));
  $('btn-menu-leave').addEventListener('click', () => leaveLocal(true));
  $('btn-menu-settings').addEventListener('click', () => showOverlay('scr-settings', true));
  $('btn-menu-howto').addEventListener('click', () => showOverlay('scr-howto', true));
  $('btn-settings').addEventListener('click', () => { audio.play('click'); showOverlay('scr-settings', true); });
  $('btn-howto').addEventListener('click', () => { audio.play('click'); showOverlay('scr-howto', true); });
  $('btn-season').addEventListener('click', () => { audio.play('click'); renderSeason(); renderRanked(); social.open('daily'); });
  $('btn-season-close').addEventListener('click', () => showOverlay('scr-season', false));
  $('btn-howto-close').addEventListener('click', () => showOverlay('scr-howto', false));
  $('btn-settings-close').addEventListener('click', () => showOverlay('scr-settings', false));
  for (const id of CLOSABLE) {
    $(id).addEventListener('click', (e) => { if (e.target === $(id)) showOverlay(id, false); });
  }
  const bindRange = (id: string, key: 'master' | 'music' | 'sfx') => {
    const el = $<HTMLInputElement>(id);
    el.value = String(audio.volumes[key]);
    el.addEventListener('input', () => audio.setVolumes({ [key]: Number(el.value) }));
  };
  bindRange('set-master', 'master');
  bindRange('set-music', 'music');
  bindRange('set-sfx', 'sfx');
  const segQ = $('seg-quality');
  const renderQuality = () => {
    segQ.innerHTML = (['auto', 'high', 'low'] as Quality[]).map((q) => `<button data-q="${q}" class="${q === settings.quality ? 'on' : ''}">${q}</button>`).join('');
  };
  renderQuality();
  segQ.addEventListener('click', (e) => {
    const q = (e.target as HTMLElement).closest<HTMLButtonElement>('button')?.dataset.q as Quality | undefined;
    if (!q) return;
    settings.quality = q;
    game.setQuality(q);
    saveSettings(settings);
    renderQuality();
  });
  const segR = $('seg-region');
  function renderRegions(): void {
    const segR = $('seg-region');
    $('set-region').classList.toggle('hidden', REGIONS.length < 2);
    const label = (r: Region) => `${r.name}${pings.has(r.id) && Number.isFinite(pings.get(r.id)!) ? ` ${Math.round(pings.get(r.id)!)} ms` : ''}`;
    segR.innerHTML = [`<button data-r="auto" class="${settings.region === 'auto' ? 'on' : ''}">auto</button>`, ...REGIONS.map((r) => `<button data-r="${r.id}" class="${settings.region === r.id ? 'on' : ''}">${escapeHtml(label(r))}</button>`)].join('');

  }
  renderRegions();
  segR.addEventListener('click', (e) => {
    const id = (e.target as HTMLElement).closest<HTMLButtonElement>('button')?.dataset.r;
    if (!id) return;
    settings.region = id;
    saveSettings(settings);
    renderRegions();
    showRegion();
  });
  $('region-chip').addEventListener('click', () => { audio.play('click'); $('btn-settings').click(); });
  const chkFps = $<HTMLInputElement>('set-fps');
  chkFps.checked = settings.showDebug;
  chkFps.addEventListener('change', () => { settings.showDebug = chkFps.checked; game.debug = chkFps.checked; saveSettings(settings); });
  const bindComfort = (id: string, key: 'shake' | 'particles') => {
    const el = $<HTMLInputElement>(id);
    el.value = String(settings[key]);
    el.addEventListener('input', () => {
      settings[key] = Number(el.value);
      game.setComfort(settings.shake, settings.particles);
      saveSettings(settings);
    });
  };
  bindComfort('set-shake', 'shake');
  bindComfort('set-particles', 'particles');
  game.setComfort(settings.shake, settings.particles);
  const applyPalette = () => {
    setColorblind(settings.colorblind);
    document.body.classList.toggle('cb', settings.colorblind);
    game.refreshColors();
  };
  applyPalette();
  const chkCb = $<HTMLInputElement>('set-colorblind');
  chkCb.checked = settings.colorblind;
  chkCb.addEventListener('change', () => { settings.colorblind = chkCb.checked; saveSettings(settings); applyPalette(); queueRoute(); });

  /** The keys in the panel and the on-screen cheat sheet both follow the player's bindings. */
  function applyKeys(): void {
    input.binds = resolveKeys(settings.keys);
    const k = input.binds;
    const l = keyLabel;
    $('key-binds').innerHTML = ACTIONS.map((a) => `<button type="button" class="bind" data-act="${a.id}"><span>${a.label}</span><kbd>${escapeHtml(l(k[a.id]))}</kbd></button>`).join('');
    $('key-hints').innerHTML =
      `<div class="kh-row"><kbd>${l(k.left)}${l(k.right)}</kbd> move <kbd>${l(k.jet)}</kbd> jet <kbd>LMB</kbd> fire <kbd>RMB</kbd> knife</div>` +
      `<div class="kh-row"><kbd>${l(k.emote)}</kbd> sticker <kbd>${l(k.chat)}</kbd> chat <kbd>1-4</kbd> quick sticker <kbd>${l(k.fire)}</kbd> fire <kbd>${l(k.melee)}</kbd> knife <kbd>${l(k.grenade)}</kbd> nade <kbd>${l(k.swap)}</kbd> swap <span class="kh-reload"><kbd>${l(k.reload)}</kbd> reload</span></div>`;
    document.querySelectorAll<HTMLElement>('kbd[data-key]').forEach((el) => { el.textContent = l(k[el.dataset.key as Action]); });
  }
  applyKeys();
  $('key-binds').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
    if (!b) return;
    const action = b.dataset.act as Action;
    applyKeys(); // another one may still be waiting for its key
    const kbd = $('key-binds').querySelector(`[data-act="${action}"] kbd`)!;
    kbd.textContent = 'Press a key';
    input.captureKey((code) => {
      if (code) {
        // A key already in use swaps places, so no action is ever left without one.
        const clash = ACTIONS.find((a) => a.id !== action && input.binds[a.id] === code);
        if (clash) settings.keys[clash.id] = input.binds[action];
        settings.keys[action] = code;
        saveSettings(settings);
      }
      applyKeys();
    });
  });
  $('btn-keys-reset').addEventListener('click', () => { settings.keys = {}; saveSettings(settings); applyKeys(); });
  const quickRow = $('quick-stickers');
  quickRow.innerHTML = settings.quickStickers.map((sel, slot) =>
    `<label>${slot + 1}<select data-slot="${slot}">${C.EMOTES.map((name, i) => `<option value="${i}"${i === sel ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('')}</select></label>`).join('');
  quickRow.addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement;
    settings.quickStickers[Number(el.dataset.slot)] = Number(el.value);
    saveSettings(settings);
  });

  const chkLefty = $<HTMLInputElement>('set-lefty');
  chkLefty.checked = settings.lefty;
  chkLefty.addEventListener('change', () => { settings.lefty = chkLefty.checked; touch.setLefty(chkLefty.checked); saveSettings(settings); });

  // ---------------------------------------------------------------- home
  const inName = $<HTMLInputElement>('in-name');
  inName.value = settings.name;
  const saveName = () => { settings.name = nameValue(); saveSettings(settings); };
  inName.addEventListener('change', saveName);
  $('btn-dice').addEventListener('click', () => { inName.value = randomCallsign(); saveName(); audio.play('click'); });
  const inCode = $<HTMLInputElement>('in-code');
  inCode.value = INVITE;
  inCode.addEventListener('input', () => { inCode.value = inCode.value.toUpperCase().replace(/[^A-Z]/g, ''); });
  const enter = (id: string, go: () => Promise<void> | undefined) => {
    $(id).addEventListener('click', () => {
      audio.play('click');
      saveName();
      void enterOnce(async () => (await playOn(chosenRegion())) && call(go()));
    });
  };
  enter('btn-quick', () => net.conn?.reducers.quickPlay({ name: nameValue(), dev: DEV }));
  enter('btn-duel', () => net.conn?.reducers.duel({ name: nameValue(), dev: DEV }));
  enter('btn-create', () => net.conn?.reducers.createRoom({ name: nameValue(), mode: C.MODE_ARMS, roundSec: C.DEFAULT_ROUND_SEC, dev: DEV }));
  const join = async (code = inCode.value.trim().toUpperCase()) => {
    audio.play('click');
    if (code.length !== 4) { toast('Enter the 4-letter room code'); return false; }
    saveName();
    return enterOnce(async () => (await playOn(regionOfCode(code))) && call(net.conn?.reducers.joinRoom({ code, name: nameValue(), bot: false })));
  };
  $('btn-join').addEventListener('click', () => void join());
  $('btn-browse').addEventListener('click', () => { audio.play('click'); saveName(); rooms.open(); });
  inCode.addEventListener('keydown', (e) => { if (e.key === 'Enter') void join(); });

  // ---------------------------------------------------------------- lobby buttons
  /** Invite link: opening it joins this room directly with an automatic unique callsign. */
  const roomLink = () => `${location.origin}${location.pathname}?room=${myRoom()?.code ?? ''}${DEV ? '&dev=1' : ''}`;
  $('btn-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(roomLink()); toast('Invite link copied: paste it in your group', 'info'); } catch { toast(roomLink(), 'info'); }
  });
  $('btn-share').addEventListener('click', async () => {
    const url = roomLink();
    const data = { title: 'THRUSTLINE', text: `Join my THRUSTLINE room ${myRoom()?.code}! Tap to jump straight in:`, url };
    if (navigator.share) {
      try { await navigator.share(data); } catch { /* cancelled */ }
    } else {
      try { await navigator.clipboard.writeText(`${data.text} ${url}`); toast('Invite copied to clipboard', 'info'); } catch { toast(url, 'info'); }
    }
  });
  const startMatch = () => { audio.play('click'); void call(net.conn?.reducers.startRound({})); };
  $('btn-start').addEventListener('click', startMatch);
  $('btn-again').addEventListener('click', startMatch);
  $('btn-to-lobby').addEventListener('click', () => { audio.play('click'); void call(net.conn?.reducers.backToLobby({})); });
  $('btn-switch-team').addEventListener('click', () => { audio.play('click'); void call(net.conn?.reducers.switchTeam({})); });
  /** Leaving friends behind takes a second tap. Alone, or among strangers, one is enough. */
  for (const id of ['btn-leave', 'btn-end-leave']) {
    const b = $(id);
    const label = b.innerHTML;
    let armed: ReturnType<typeof setTimeout> | null = null;
    const disarm = () => {
      if (armed) clearTimeout(armed);
      armed = null;
      b.innerHTML = label;
      b.classList.remove('danger');
    };
    b.addEventListener('click', () => {
      const room = myRoom();
      const friends = !!room && !room.quick && !room.duel && !watching && roomPlayers().some((p) => !p.isBot && p.connected && p.identity.toHexString() !== net.myKey);
      if (armed || !friends) {
        disarm();
        leaveLocal(true);
        return;
      }
      b.textContent = 'Sure? Leave';
      b.classList.add('danger');
      armed = setTimeout(disarm, 3000);
    });
  }
  $('btn-addbot').addEventListener('click', () => {
    const room = myRoom();
    if (!room || roomPlayers().length + game.bots.joining >= C.MAX_PLAYERS) return;
    audio.play('click');
    const adding = game.bots.add(room.code);
    queueRoute(); // the placeholder row appears now, not after the join
    adding.catch((e) => toast(errorText(e))).finally(queueRoute);
  });
  $('btn-rmbot').addEventListener('click', () => { game.bots.removeOne(); queueRoute(); });

  // ---------------------------------------------------------------- mobile niceties
  $('btn-fullscreen').addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      else await document.exitFullscreen();
      await (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape');
    } catch { /* not supported */ }
  });
  /** Phones: every screen is landscape-only. */
  function checkRotate(): void {
    const portrait = isTouchDevice && window.innerHeight > window.innerWidth;
    $('ov-rotate').classList.toggle('hidden', !portrait);
  }
  window.addEventListener('resize', checkRotate);
  window.addEventListener('orientationchange', () => setTimeout(checkRotate, 200));
  checkRotate();
  let wakePending = false;
  async function acquireWakeLock(): Promise<void> {
    if (wakeLock || wakePending || !('wakeLock' in navigator)) return;
    wakePending = true;
    try {
      wakeLock = await (navigator as unknown as { wakeLock: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock.request('screen');
    } catch { wakeLock = null; }
    wakePending = false;
    if (myRoomId === null) releaseWakeLock(); // left while it was being granted
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && myRoomId !== null) { wakeLock = null; void acquireWakeLock(); } });
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent);
  const standalone = (navigator as unknown as { standalone?: boolean }).standalone === true;

  // ---------------------------------------------------------------- tap to start
  const unlock = () => audio.unlock();
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
  /**
   * The connection opens during boot, before the handlers above exist, so rows that arrived in
   * that window never fired a callback. Read what the client cache already holds.
   */
  function catchUp(): void {
    const db = home.conn?.db;
    if (!db || !home.identity) return;
    const pf = db.profile.identity.find(home.owner ?? home.identity);
    if (pf) renderProfile(pf);
    boardRows = [...db.seasonBoard.iter()];
    renderSeason();
    ladderRows = [...db.ratingBoard.iter()];
    renderRanked();
    rooms.set(HOME.id, [...db.roomListing.iter()]);
    const mine = db.player.identity.find(home.identity);
    if (mine && mine.roomId !== myRoomId) enterRoom(mine.roomId);
  }

  $('btn-tap').addEventListener('click', async () => {
    audio.unlock();
    audio.play('click');
    clearInterval(tipTimer);
    $('btn-tap').classList.add('hidden');
    $('load-text').textContent = 'Connecting…';
    await connected;
    catchUp();
    if (isTouchDevice && document.fullscreenEnabled) {
      try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch { /* optional */ }
    }
    $('scr-loading').classList.add('hidden');
    if (isIOS && !standalone && isTouchDevice) toast('Tip: Share → Add to Home Screen for fullscreen', 'info');
    if (INVITE && Net.savedRoom !== INVITE) {
      // Invite link: join straight away with the saved callsign (or a fresh random one).
      if (!(await join(INVITE))) queueRoute();
    } else {
      await rejoinSaved();
    }
    queueRoute();
  });
}

function nextFrame(): Promise<void> {
  return new Promise((r) => requestAnimationFrame(() => r()));
}

boot().catch((e) => {
  reportError('boot', e);
  const t = document.getElementById('load-text');
  if (t) t.textContent = `Failed to start: ${e instanceof Error ? e.message : e}`;
  showCrash('THRUSTLINE could not start on this device. Check your connection and reload.');
});
