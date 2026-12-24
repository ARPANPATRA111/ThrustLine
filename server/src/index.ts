// THRUSTLINE SpacetimeDB module: the referee.
// Clients simulate and own their own movement; this module validates every update and owns
// everything that decides the match (HP, deaths, kills, score, ammo, pickups, grenades,
// spawns, teams and the clock). There is no continuous tick: timed things are one-shot
// schedules, and everything else happens inside the 20 Hz `sync` reducer.
import { schema, table, t, SenderError, type Infer, type InferSchema, type ReducerCtx } from 'spacetimedb/server';
import { Identity, ScheduleAt } from 'spacetimedb';
import { SUSPECT_LIMIT, banMinutes, banText, decayScore, strikeWeight } from './shared/anticheat';
import { CHALLENGES, type RoundStats, advance, dailyChallenges, dayOf } from './shared/challenges';
import * as C from './shared/config';
import * as R from './shared/rating';
import { type Record_, allowedLook, seasonReset } from './shared/cosmetics';
import { hmacSha256, sameHex } from './shared/hmac';
import { MAPS, MAP_H, MAP_W, inZone, PICKUP_AMMO, PICKUP_DROP, PICKUP_GRENADE, PICKUP_HEALTH, PICKUP_SHIELD, T_ACID, T_SOLID, boxTouchesTile, movesAround, restingY, spawnWorldPos, type TilePos } from './shared/map';
import { GRENADES, NADE_EMP, NADE_IMPACT, NADE_ROCKET, WEAPONS, W_FRAG, W_KNIFE, W_PISTOL, W_RAIL, W_ROCKET, PRIMARIES, allowedWeapons, burstsOnContact, canThrow, damageAtDistance, defaultWeapon, effectiveNade, effectivePrimary, flightDrag, grenadeDamage, isCarriedNade, isGun, isPower, isPrimary, nadeCooldownSec, nadeOptions, pickupActive, powerOptions } from './shared/weapons';
import { bodyContact, firstTouchTick, fuseTicks, simulateGrenade, stepGrenade, ticksToFuseMs } from './shared/grenade';
import { pickSpawn, pickSpot, shuffledSpawnOrder, type Point } from './shared/spawn';
import { lineOfSight } from './shared/raycast';
import { isStandingOn } from './shared/physics';
import { randomCallsign, sanitizeName } from './shared/names';
import { type MoveCredit, addBoost, canSeeBody, fireRateOk, freshMoveCredit, hitClaimDistance, isStaleSeq, isValidPosition, maxPelletsAt, meleeHits, shotOriginOk, spendMove, spendRise, validateMove } from './shared/validate';

// ============================================================================
// Tables
// ============================================================================

const ROOM_LOBBY = 0;
const ROOM_PLAYING = 1;
const ROOM_ENDED = 2;
/** Everyone is choosing a loadout; the round starts when the timer runs out. */
const ROOM_LOADOUT = 3;

/** House rules the host can change in the lobby. */
const Rules = t.object('Rules', {
  /** Jetpack never runs out of fuel. */
  infiniteFuel: t.bool(),
  /** Guns never run dry and never need reloading. */
  infiniteAmmo: t.bool(),
  /** Health / ammo / grenade crates on the map. */
  pickups: t.bool(),
  /** The acid pit burns. */
  acid: t.bool(),
  /** Last-minute Frenzy (damage x1.5, fuel x2). */
  frenzy: t.bool(),
  maxHp: t.u16(),
  respawnSec: t.u8(),
  /** CPU difficulty: 0 easy, 1 normal, 2 hard. */
  botSkill: t.u8(),
  /** Teams only: teammates can hurt each other. */
  friendlyFire: t.bool(),
  /** Grenades ignore gravity and drift where they are thrown. */
  floatingGrenades: t.bool(),
});
type RulesRow = Infer<typeof Rules>;

/** Arena options the host can change in the lobby. */
const MatchRules = t.object('MatchRules', {
  airdrops: t.bool(),
  suddenDeath: t.bool(),
  /** C.OBJECTIVE_KILLS, C.OBJECTIVE_HILL or C.OBJECTIVE_FLAG. */
  objective: t.u8(),
  /** An index into MAPS, or C.MAP_ROTATE. */
  map: t.u8(),
});

const room = table(
  { name: 'room', public: true },
  {
    id: t.u64().primaryKey().autoInc(),
    code: t.string().unique(),
    hostIdentity: t.identity(),
    state: t.u8(),
    mode: t.u8(),
    roundSec: t.u32(),
    dev: t.bool(),
    /** Team match (red vs blue) instead of free-for-all. */
    teams: t.bool(),
    rules: Rules,
    startedAtMicros: t.i64(),
    endsAtMicros: t.i64(),
    /** When an ended round automatically returns everyone to the lobby (0 = not ended). */
    lobbyAtMicros: t.i64(),
    roundNo: t.u32(),
    createdAt: t.timestamp(),
    /** Quick Play: open to anyone, no lobby, rounds run on a loop. */
    quick: t.bool().default(false),
    match: MatchRules.default({ ...C.DEFAULT_MATCH }),
    /** The map being played (index into MAPS). */
    mapId: t.u8().default(0),
    /** Shown in the public room list (Quick Play rooms always are). */
    listed: t.bool().default(false),
    /** A 1v1 duel: two people, first to DUEL_KILLS. One person waiting plays a CPU meanwhile. */
    duel: t.bool().default(false),
  },
);

// Cold player data: stats, health and ammo. Changes a few times per second at most.
const player = table(
  { name: 'player', public: true },
  {
    identity: t.identity().primaryKey(),
    roomId: t.u64().index('btree'),
    name: t.string(),
    colorIdx: t.u8(),
    /** 0 = no team (free-for-all), 1 = red, 2 = blue. */
    team: t.u8(),
    isBot: t.bool(),
    joinedAt: t.timestamp(),
    alive: t.bool(),
    hp: t.f32(),
    lifeId: t.u32(),
    kills: t.u32(),
    deaths: t.u32(),
    score: t.i32(),
    streak: t.u32(),
    primary: t.u8(),
    weapon: t.u8(),
    mag: t.u16(),
    pistolMag: t.u16(),
    reserve: t.u16(),
    grenades: t.u8(),
    reloadUntilMicros: t.i64(),
    spawnProtectUntilMicros: t.i64(),
    respawnAtMicros: t.i64(),
    correction: t.u32(),
    cx: t.f32(),
    cy: t.f32(),
    /** Round-trip time reported by the player's client, shown to everyone. */
    pingMs: t.u16(),
    /** False while the slot is being held for a dropped player (see RECONNECT_GRACE_SEC). */
    connected: t.bool().default(true),
    /** Extra hit points from a shield pickup: damage takes these first. */
    shield: t.f32().default(0),
    /** Railgun shots left from an airdrop. */
    power: t.u8().default(0),
    /** The grenade type this player carries (see GRENADES). */
    nade: t.u8().default(0),
    /** Until when an EMP has their jetpack offline. */
    empUntilMicros: t.i64().default(0n),
    /** Jetpack trail (see C.TRAILS), unlocked by level. */
    trail: t.u8().default(0),
    /** Skill rating shown to the room; 0 while the player is still placing. */
    rating: t.u16().default(0),
    /** Which airdrop weapon `power` counts shots for. */
    powerWeapon: t.u8().default(W_RAIL),
    /** What this pilot wears (see shared/cosmetics.ts). */
    look: t.u32().default(0),
    /** Match servers: the player's identity on the home server (hex), for friend requests. */
    homeId: t.string().default(''),
  },
);

// Hot movement data, rewritten ~20 times per second per player.
const pstate = table(
  { name: 'pstate', public: true },
  {
    identity: t.identity().primaryKey(),
    roomId: t.u64().index('btree'),
    x: t.f32(),
    y: t.f32(),
    vx: t.f32(),
    vy: t.f32(),
    aim: t.f32(),
    flags: t.u8(),
    weapon: t.u8(),
    seq: t.u32(),
    serverMicros: t.i64(),
    /**
     * When this state was simulated, on the sender's clock (its estimate of server time, ms).
     * Other clients interpolate on this timeline, so network jitter between the sender and the
     * server doesn't make the movement stutter.
     */
    sentMs: t.f64(),
  },
);

// Private bookkeeping the clients never see.
const pmeta = table(
  { name: 'pmeta' },
  {
    identity: t.identity().primaryKey(),
    connId: t.option(t.connectionId()),
    lastSyncMicros: t.i64(),
    lastHazardMicros: t.i64(),
    prevX: t.f32(),
    prevY: t.f32(),
    prevMicros: t.i64(),
    /** Client clock (ms) of the last accepted movement; 0 = none yet. */
    lastClientMs: t.f64(),
    /** How much more time (ms) the client has claimed than the server observed, capped. */
    timeDebtMs: t.f64(),
    /** Recent accepted positions on the client timeline, for lag-compensated hit checks. */
    histT: t.array(t.f64()),
    histX: t.array(t.f32()),
    histY: t.array(t.f32()),
    /** Last fire time per gun, indexed by weapon id 0..6. */
    lastFire: t.array(t.i64()),
    lastMeleeMicros: t.i64(),
    lastThrowMicros: t.i64(),
    hasDeath: t.bool(),
    deathX: t.f32(),
    deathY: t.f32(),
    /** Movement credit (px) per axis and the speed bonus from recent impulses (see spendMove). */
    creditX: t.f32().default(C.MOVE_BUDGET_PX),
    creditUp: t.f32().default(C.MOVE_BUDGET_PX),
    boost: t.f32().default(0),
    /** Lift left while the jetpack is offline (see spendRise). */
    empRise: t.f32().default(0),
  },
);

/** Per-identity spam guard. Kept outside `pmeta` so it also covers clients that never join. */
const throttle = table(
  { name: 'throttle' },
  {
    identity: t.identity().primaryKey(),
    lastRoomMicros: t.i64(),
    lastJoinMicros: t.i64(),
    lastPingMicros: t.i64(),
  },
);

/**
 * Anti-cheat: how suspicious each identity has looked lately (see shared/anticheat.ts). Private,
 * so only the database owner can read it: `spacetime sql <db> "SELECT * FROM suspect"`.
 */
const suspect = table(
  { name: 'suspect' },
  {
    identity: t.identity().primaryKey(),
    name: t.string(),
    score: t.f32(),
    lastMicros: t.i64(),
    strikes: t.u32(),
    bans: t.u32(),
    lastReason: t.string(),
    /** Reports from other players. They add to the score but never suspend anyone alone. */
    reports: t.u32().default(0),
  },
);
/** Player reports, for the owner to review: `spacetime sql <db> "SELECT * FROM report"`. */
const report = table(
  { name: 'report' },
  {
    id: t.u64().primaryKey().autoInc(),
    reporter: t.identity().index('btree'),
    target: t.identity(),
    name: t.string(),
    reason: t.u8(),
    roomId: t.u64(),
    roomCode: t.string(),
    atMicros: t.i64(),
  },
);
/** Short per-player cooldowns for the social reducers. */
const cooldown = table(
  { name: 'cooldown' },
  {
    identity: t.identity().primaryKey(),
    reportMicros: t.i64(),
    inviteMicros: t.i64(),
    linkMicros: t.i64(),
    errorWindowMicros: t.i64(),
    errorCount: t.u32(),
  },
);
/**
 * A device playing with someone else's progress, after entering their progress code. Public so a
 * device can find which profile is its own.
 */
const accountLink = table(
  { name: 'account_link', public: true },
  {
    identity: t.identity().primaryKey(),
    owner: t.identity().index('btree'),
  },
);
/** The current progress code of each player. Private: the code is the only proof of ownership. */
const linkCode = table(
  { name: 'link_code' },
  {
    owner: t.identity().primaryKey(),
    code: t.string().unique(),
  },
);
/** Friends, saved per player. */
const friend = table(
  { name: 'friend', public: true },
  {
    id: t.u64().primaryKey().autoInc(),
    owner: t.identity().index('btree'),
    friend: t.identity(),
    name: t.string(),
  },
);
/** Today's challenge progress per player (see shared/challenges.ts). */
const challenge = table(
  { name: 'challenge', public: true },
  {
    owner: t.identity().primaryKey(),
    day: t.u32(),
    progress: t.array(t.u32()),
    done: t.array(t.bool()),
  },
);
/** Errors sent in by players' browsers, newest kept. Private. */
const clientError = table(
  { name: 'client_error' },
  {
    id: t.u64().primaryKey().autoInc(),
    identity: t.identity(),
    atMicros: t.i64(),
    place: t.string(),
    message: t.string(),
    agent: t.string(),
  },
);
/** Suspensions, automatic or added by the owner with `spacetime sql`. */
const ban = table(
  { name: 'ban' },
  {
    identity: t.identity().primaryKey(),
    untilMicros: t.i64(),
    reason: t.string(),
  },
);
/** Removes a just-suspended player once the reducer that caught them has finished. */
const banJob = table(
  { name: 'ban_job' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    identity: t.identity(),
  },
);

const pickup = table(
  { name: 'pickup', public: true },
  {
    id: t.u64().primaryKey().autoInc(),
    roomId: t.u64().index('btree'),
    kind: t.u8(),
    tx: t.u16(),
    ty: t.u16(),
    availableAtMicros: t.i64(),
    /** Airdrops: the weapon inside. */
    content: t.u8().default(W_RAIL),
  },
);

const grenade = table(
  { name: 'grenade', public: true },
  {
    id: t.u64().primaryKey().autoInc(),
    roomId: t.u64().index('btree'),
    owner: t.identity().index('btree'),
    x0: t.f32(),
    y0: t.f32(),
    vx0: t.f32(),
    vy0: t.f32(),
    thrownMicros: t.i64(),
    fuseMs: t.u32(),
    /** Floating (zero-g) grenade: no gravity, drifts to a stop. */
    zeroG: t.bool(),
    /** Which of GRENADES this is. */
    kind: t.u8().default(0),
  },
);

/** King of the Hill: where the zone is and who holds it (one row per room). */
const hill = table(
  { name: 'hill', public: true },
  {
    roomId: t.u64().primaryKey(),
    idx: t.u8(),
    state: t.u8(),
    /** The player holding the zone (free-for-all). */
    holder: t.option(t.identity()),
    /** The team holding the zone (team match). */
    team: t.u8(),
    movesAtMicros: t.i64(),
  },
);

/** Capture the Flag: one row per team's flag. */
const flag = table(
  { name: 'flag', public: true },
  {
    id: t.u64().primaryKey().autoInc(),
    roomId: t.u64().index('btree'),
    /** Whose flag this is. */
    team: t.u8(),
    state: t.u8(),
    carrier: t.option(t.identity()),
    /** Where it rests (feet position). Clients draw a carried flag on its carrier. */
    x: t.f32(),
    y: t.f32(),
    returnAtMicros: t.i64(),
    /** Captures scored by this flag's team. */
    caps: t.u32(),
  },
);

/** Players the host removed from a room; they cannot rejoin it. */
const kicked = table(
  { name: 'kicked' },
  {
    id: t.u64().primaryKey().autoInc(),
    roomId: t.u64().index('btree'),
    identity: t.identity(),
  },
);

/** A player's lifetime record. Unlike everything else here this is kept between visits. */
const profile = table(
  { name: 'profile', public: true },
  {
    identity: t.identity().primaryKey(),
    name: t.string(),
    xp: t.u32(),
    kills: t.u32(),
    deaths: t.u32(),
    wins: t.u32(),
    rounds: t.u32(),
    bestKills: t.u32(),
    /** Which season seasonScore belongs to (see C.seasonOf). */
    season: t.u32(),
    seasonScore: t.u32(),
    lastPlayed: t.timestamp(),
    /** Skill rating (see shared/rating.ts). */
    rating: t.f32().default(R.RATING_START),
    ratedRounds: t.u32().default(0),
    peakRating: t.f32().default(R.RATING_START),
    /** Rated rounds left early, each counted as a loss. */
    abandons: t.u32().default(0),
    /** Chosen wearables, packed (see shared/cosmetics.ts). */
    look: t.u32().default(0),
    /** The ranked season (C.seasonOf) the rating belongs to; 0 before the first. */
    rankSeason: t.u32().default(0),
    /** Highest placed rating this ranked season, which decides its medal. */
    seasonPeak: t.f32().default(0),
  },
);

/** How each player finished each ranked season. Public: the profile shows its own history. */
const trophy = table(
  { name: 'trophy', public: true },
  {
    id: t.u64().primaryKey().autoInc(),
    owner: t.identity().index('btree'),
    season: t.u32(),
    tier: t.u8(),
    rating: t.u16(),
  },
);

/** The highest ratings among players who have finished their placement rounds. */
const ratingBoard = table(
  { name: 'rating_board', public: true },
  {
    identity: t.identity().primaryKey(),
    name: t.string(),
    rating: t.u16(),
    ratedRounds: t.u32(),
    season: t.u32().default(0),
  },
);

/**
 * Rooms anyone may join: every Quick Play room and the custom rooms their host listed. Kept apart
 * from `room` so the home screen can show them without learning private room codes.
 */
const roomListing = table(
  { name: 'room_listing', public: true },
  {
    roomId: t.u64().primaryKey(),
    code: t.string(),
    quick: t.bool(),
    dev: t.bool(),
    hostName: t.string(),
    state: t.u8(),
    humans: t.u8(),
    bots: t.u8(),
    mapId: t.u8(),
    objective: t.u8(),
    mode: t.u8(),
    teams: t.bool(),
    /** Average rating of the placed players in the room, 0 if none. */
    rating: t.u16(),
    duel: t.bool().default(false),
  },
);

/** The top of the current season, small enough for every client to subscribe to. */
const seasonBoard = table(
  { name: 'season_board', public: true },
  {
    identity: t.identity().primaryKey(),
    name: t.string(),
    level: t.u16(),
    season: t.u32(),
    score: t.u32(),
  },
);

/**
 * A secret each player's browser keeps. A new server cannot read this server's login tokens, so
 * this is what proves who owns which progress after a move (see scripts/move-data.mjs). Private.
 */
const transferKey = table(
  { name: 'transfer_key' },
  {
    identity: t.identity().primaryKey(),
    key: t.string().unique(),
  },
);

/** Profiles brought over from an old server, each waiting for the browser that holds its key. */
const legacyProfile = table(
  { name: 'legacy_profile' },
  {
    key: t.string().primaryKey(),
    name: t.string(),
    xp: t.u32(),
    kills: t.u32(),
    deaths: t.u32(),
    wins: t.u32(),
    rounds: t.u32(),
    bestKills: t.u32(),
    season: t.u32(),
    seasonScore: t.u32(),
  },
);

/** Private per-player cooldown for emotes (keeps a held key from flooding the room). */
const emoteLog = table(
  { name: 'emote_log' },
  {
    identity: t.identity().primaryKey(),
    lastMicros: t.i64(),
  },
);

// ---------- Scheduled (one-shot) job tables, all private ----------
const respawnJob = table(
  { name: 'respawn_job' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    identity: t.identity().index('btree'),
    roomId: t.u64().index('btree'),
    lifeId: t.u32(),
  },
);
const roundEndJob = table(
  { name: 'round_end_job' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    roomId: t.u64().index('btree'),
    roundNo: t.u32(),
  },
);
const lobbyJob = table(
  { name: 'lobby_job' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    roomId: t.u64().index('btree'),
    roundNo: t.u32(),
  },
);
const detonateJob = table(
  { name: 'detonate_job' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    grenadeId: t.u64().index('btree'),
    roomId: t.u64().index('btree'),
  },
);
const pickupJob = table(
  { name: 'pickup_job' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    pickupId: t.u64(),
    roomId: t.u64().index('btree'),
  },
);
const flagJob = table(
  { name: 'flag_job' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    flagId: t.u64(),
    roomId: t.u64().index('btree'),
    returnAtMicros: t.i64(),
  },
);
const loadoutJob = table(
  { name: 'loadout_job' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    roomId: t.u64().index('btree'),
    roundNo: t.u32(),
  },
);
const airdropJob = table(
  { name: 'airdrop_job' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    roomId: t.u64().index('btree'),
    roundNo: t.u32(),
    /** Where the previous crate landed (0, 0 for none), so the next one lands elsewhere. */
    lastTx: t.u16().default(0),
    lastTy: t.u16().default(0),
  },
);
const hillJob = table(
  { name: 'hill_job' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    roomId: t.u64().index('btree'),
    roundNo: t.u32(),
  },
);
const dropJob = table(
  { name: 'drop_job' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    identity: t.identity().index('btree'),
  },
);

// ---------- Event tables: broadcast on commit, never stored ----------
const shotEv = table(
  { name: 'shot_ev', public: true, event: true },
  { roomId: t.u64(), shooter: t.identity(), weapon: t.u8(), x0: t.f32(), y0: t.f32(), ends: t.array(t.f32()) },
);
const hitEv = table(
  { name: 'hit_ev', public: true, event: true },
  { roomId: t.u64(), attacker: t.identity(), target: t.identity(), dmg: t.f32(), x: t.f32(), y: t.f32(), killed: t.bool() },
);
const killEv = table(
  { name: 'kill_ev', public: true, event: true },
  { roomId: t.u64(), killer: t.identity(), victim: t.identity(), cause: t.u8(), bounty: t.bool(), teamkill: t.bool() },
);
const meleeEv = table(
  { name: 'melee_ev', public: true, event: true },
  { roomId: t.u64(), attacker: t.identity(), x: t.f32(), y: t.f32(), dir: t.f32() },
);
const boomEv = table(
  { name: 'boom_ev', public: true, event: true },
  { roomId: t.u64(), owner: t.identity(), x: t.f32(), y: t.f32(), kind: t.u8().default(0) },
);
const pickupEv = table(
  { name: 'pickup_ev', public: true, event: true },
  { roomId: t.u64(), identity: t.identity(), kind: t.u8(), pickupId: t.u64(), content: t.u8().default(W_RAIL) },
);
const pongEv = table(
  { name: 'pong_ev', public: true, event: true },
  { to: t.identity(), clientMs: t.f64(), serverMicros: t.i64() },
);
/** A room invite for one player. */
const inviteEv = table(
  { name: 'invite_ev', public: true, event: true },
  { to: t.identity(), from: t.string(), roomCode: t.string() },
);
/** A quick-chat line. Team matches show it to the sender's team only. */
const chatEv = table(
  { name: 'chat_ev', public: true, event: true },
  { roomId: t.u64(), identity: t.identity(), line: t.u8(), team: t.u8() },
);
/** Tells a player they were removed: by the host, or (with a reason) by the anti-cheat. */
const kickEv = table(
  { name: 'kick_ev', public: true, event: true },
  { to: t.identity(), roomCode: t.string(), reason: t.string().default('') },
);
/**
 * An emote above a player's head. Dead players emote at their death spot (x/y is the centre),
 * which is also where their camera stays until respawn.
 */
const emoteEv = table(
  { name: 'emote_ev', public: true, event: true },
  { roomId: t.u64(), identity: t.identity(), emote: t.u8(), x: t.f32(), y: t.f32() },
);

/** Something the whole room should notice (x/y locate it). */
const noticeEv = table(
  { name: 'notice_ev', public: true, event: true },
  { roomId: t.u64(), kind: t.u8(), x: t.f32(), y: t.f32() },
);

// ---------- Regions (see "Regions" below) ----------
/** How this server takes part. Private, one row (id 0), set by the owner with `spacetime sql`. */
const region = table(
  { name: 'region' },
  {
    id: t.u8().primaryKey(),
    /** 'home' keeps everyone's progress; 'match' only hosts rounds and reports them home. */
    role: t.string(),
    /** Shared by every server: signs the passes players carry between them. */
    secret: t.string(),
    /** First letters this server gives its room codes, so a code says which server it is on. */
    codeFirst: t.string(),
    /** Home: the match server to collect finished rounds from, and a login there. */
    peerUrl: t.string(),
    peerDb: t.string(),
    peerToken: t.string(),
    /** Home: the last result already collected, and when results last came in. */
    lastPulled: t.u64(),
    lastHitMicros: t.i64(),
    /** Match servers: the home server's login there (hex), allowed to clear collected results. */
    trusted: t.string(),
  },
);
/** Match servers: what each visiting player's home server vouched for. Private. */
const guest = table(
  { name: 'guest' },
  {
    identity: t.identity().primaryKey(),
    /** Their identity on the home server, hex. */
    owner: t.string(),
    name: t.string(),
    xp: t.u32(),
    wins: t.u32(),
    kills: t.u32(),
    rating: t.f32(),
    ratedRounds: t.u32(),
    peakRating: t.f32(),
    look: t.u32(),
  },
);
/**
 * Match servers: finished rounds waiting for the home server to collect them. Public, so home can
 * read it over HTTP; it holds nothing but round stats.
 */
const outbox = table(
  { name: 'outbox', public: true },
  {
    id: t.u64().primaryKey().autoInc(),
    owner: t.string(),
    name: t.string(),
    kills: t.u32(),
    deaths: t.u32(),
    score: t.i32(),
    won: t.bool(),
    contested: t.bool(),
    rated: t.bool(),
    change: t.f32(),
    abandon: t.bool(),
  },
);
const pullJob = table(
  { name: 'pull_job' },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
  },
);
/** A signed pass for one player, to show a match server. */
const passEv = table(
  { name: 'pass_ev', public: true, event: true },
  { to: t.identity(), pass: t.string() },
);

const spacetimedb = schema({
  region,
  guest,
  outbox,
  pullJob,
  passEv,
  room,
  player,
  pstate,
  pmeta,
  throttle,
  suspect,
  ban,
  banJob,
  report,
  cooldown,
  accountLink,
  linkCode,
  friend,
  challenge,
  clientError,
  inviteEv,
  chatEv,
  pickup,
  grenade,
  hill,
  flag,
  kicked,
  profile,
  seasonBoard,
  ratingBoard,
  trophy,
  roomListing,
  transferKey,
  legacyProfile,
  emoteLog,
  respawnJob,
  roundEndJob,
  lobbyJob,
  detonateJob,
  pickupJob,
  flagJob,
  loadoutJob,
  airdropJob,
  hillJob,
  dropJob,
  shotEv,
  hitEv,
  killEv,
  meleeEv,
  boomEv,
  pickupEv,
  pongEv,
  kickEv,
  emoteEv,
  noticeEv,
});
export default spacetimedb;

type Ctx = ReducerCtx<InferSchema<typeof spacetimedb>>;
type RoomRow = Infer<typeof room.rowType>;
type PlayerRow = Infer<typeof player.rowType>;
type MetaRow = Infer<typeof pmeta.rowType>;
type PStateRow = Infer<typeof pstate.rowType>;
type GrenadeRow = Infer<typeof grenade.rowType>;
type FlagRow = Infer<typeof flag.rowType>;
type ProfileRow = Infer<typeof profile.rowType>;

// ============================================================================
// Small helpers
// ============================================================================

const SEC = 1_000_000n; // microseconds per second
const mapOf = (r: { mapId: number }) => MAPS[r.mapId] ?? MAPS[0];
const secToMicros = (s: number) => BigInt(Math.round(s * 1e6));
const nowMicros = (ctx: Ctx) => ctx.timestamp.microsSinceUnixEpoch;
const nowMs = (ctx: Ctx) => Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;
const atMicros = (micros: bigint) => ScheduleAt.time(micros);

/** Trim to 16 chars, remove invisible characters and collapse whitespace. */
function cleanName(raw: string): string {
  return sanitizeName(raw, C.NAME_MAX);
}

/**
 * Per-identity spam guard for cheap, repeatable actions. Returns false (and does not record
 * anything) while the cooldown is running. A zero timestamp means "never used".
 */
function throttleOk(ctx: Ctx, kind: 'room' | 'join' | 'ping', gapMicros: bigint): boolean {
  const now = nowMicros(ctx);
  const row = ctx.db.throttle.identity.find(ctx.sender);
  const last = row ? (kind === 'room' ? row.lastRoomMicros : kind === 'join' ? row.lastJoinMicros : row.lastPingMicros) : 0n;
  if (last !== 0n && now - last < gapMicros) return false;
  const next = row
    ? { ...row }
    : { identity: ctx.sender, lastRoomMicros: 0n, lastJoinMicros: 0n, lastPingMicros: 0n };
  if (kind === 'room') next.lastRoomMicros = now;
  else if (kind === 'join') next.lastJoinMicros = now;
  else next.lastPingMicros = now;
  if (row) ctx.db.throttle.identity.update(next);
  else ctx.db.throttle.insert(next);
  return true;
}

/**
 * Room codes are exactly ROOM_CODE_LEN letters from the unambiguous alphabet. Cheap to check
 * before touching the room index, and it keeps arbitrary strings out of the lookup.
 */
function validRoomCode(raw: string): string | null {
  // Cap before trim so an attacker cannot make the module copy a huge string.
  if (raw.length > 32) return null;
  const code = raw.trim().toUpperCase();
  if (code.length !== C.ROOM_CODE_LEN) return null;
  for (const ch of code) if (!C.ROOM_CODE_LETTERS.includes(ch)) return null;
  return code;
}

/**
 * A name nobody else in the room is using. If the requested name is empty or taken, the player
 * gets a completely different random callsign (e.g. "Volt Hawk"), so no two players look alike.
 */
function uniqueName(ctx: Ctx, roomId: bigint, raw: string, self: Identity): string {
  const taken = new Set(roomPlayers(ctx, roomId).filter((p) => !p.identity.isEqual(self)).map((p) => p.name.toLowerCase()));
  const wanted = cleanName(raw);
  if (wanted.length > 0 && !taken.has(wanted.toLowerCase())) return wanted;
  for (let i = 0; i < 60; i++) {
    const candidate = randomCallsign(() => ctx.random());
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${wanted || 'Rigger'} ${ctx.random.integerInRange(10, 99)}`.slice(0, C.NAME_MAX);
}

/** Where the rising acid is right now, or Infinity outside sudden death. */
function acidLine(r: RoomRow, now: bigint): number {
  if (!r.match.suddenDeath || !r.rules.acid || r.match.objective === C.OBJECTIVE_FLAG) return Infinity;
  return C.acidSurface(Number(now) / 1000, Number(r.endsAtMicros) / 1000, r.roundSec);
}

function frenzyMul(r: RoomRow, now: bigint): number {
  if (!r.rules.frenzy) return 1;
  return C.isFrenzy(Number(now) / 1000, Number(r.endsAtMicros) / 1000) ? C.FRENZY_DAMAGE_MUL : 1;
}

function roomPlayers(ctx: Ctx, roomId: bigint): PlayerRow[] {
  return [...ctx.db.player.roomId.filter(roomId)];
}

/** A player's centre point (pstate stores the feet). */
function centreOf(ctx: Ctx, identity: Identity): Point | null {
  const ps = ctx.db.pstate.identity.find(identity);
  return ps ? { x: ps.x, y: ps.y - C.PLAYER_H / 2 } : null;
}

function primaryMag(primary: number): number {
  return WEAPONS[primary].mag;
}
function primaryReserve(primary: number): number {
  return WEAPONS[primary].reserve;
}

/** Same team in a team match (never true in free-for-all). */
function sameTeam(r: RoomRow, a: PlayerRow, b: PlayerRow): boolean {
  return r.teams && a.team !== C.TEAM_NONE && a.team === b.team;
}

/** May `attacker` damage `target`? Teammates only with friendly fire on; yourself always. */
function canHurt(r: RoomRow, attacker: PlayerRow, target: PlayerRow): boolean {
  if (attacker.identity.isEqual(target.identity)) return true;
  return !sameTeam(r, attacker, target) || r.rules.friendlyFire;
}

/** A round is under way: settings and teams stay locked from the loadout screen onward. */
function inRound(r: RoomRow): boolean {
  return r.state === ROOM_PLAYING || r.state === ROOM_LOADOUT;
}

/** Seconds of loadout choice before a round. Modes with nothing to choose start straight away. */
function loadoutSec(r: RoomRow): number {
  if (r.mode !== C.MODE_ARMS && nadeOptions(r.mode).length === 0) return 0;
  return r.dev ? C.LOADOUT_DEV_SEC : C.LOADOUT_SEC;
}

/**
 * Something the sender claimed was refused. In dev rooms, log why (move rejections are logged
 * everywhere). Elsewhere it counts toward the sender's suspicion score; past the limit they are
 * suspended and removed as soon as this reducer finishes.
 */
function rejected(ctx: Ctx, r: RoomRow, what: string): void {
  if (r.dev || what.startsWith('move')) console.info(`[${r.code}] rejected ${what}`);
  if (r.dev) return;
  const weight = strikeWeight(what);
  if (weight <= 0) return;
  const now = nowMicros(ctx);
  const { old, row } = suspicion(ctx, ctx.sender, weight, what);
  row.strikes += 1;
  if (row.score >= SUSPECT_LIMIT) {
    row.bans += 1;
    row.score = 0;
    const until = now + secToMicros(banMinutes(row.bans) * 60);
    const reason = `auto: ${what.slice(0, 100)}`;
    if (ctx.db.ban.identity.find(ctx.sender)) ctx.db.ban.identity.update({ identity: ctx.sender, untilMicros: until, reason });
    else ctx.db.ban.insert({ identity: ctx.sender, untilMicros: until, reason });
    ctx.db.banJob.insert({ scheduledId: 0n, scheduledAt: atMicros(now), identity: ctx.sender });
    console.warn(`[${r.code}] suspended ${row.name} (${ctx.sender.toHexString().slice(0, 8)}) for ${banMinutes(row.bans)} min: ${what}`);
  }
  if (old) ctx.db.suspect.identity.update(row);
  else ctx.db.suspect.insert(row);
}

/** The sender's suspect row with `weight` more suspicion, ready to write. */
function suspicion(ctx: Ctx, who: Identity, weight: number, why: string) {
  const now = nowMicros(ctx);
  const old = ctx.db.suspect.identity.find(who);
  const row = {
    identity: who,
    name: ctx.db.player.identity.find(who)?.name ?? old?.name ?? '',
    score: decayScore(old?.score ?? 0, old ? Number(now - old.lastMicros) / 1e6 : 0) + weight,
    lastMicros: now,
    strikes: old?.strikes ?? 0,
    bans: old?.bans ?? 0,
    lastReason: why.slice(0, 120),
    reports: old?.reports ?? 0,
  };
  return { old, row };
}

/** Whose progress this device plays with: its own, or the player whose code it entered. */
function ownerOf(ctx: Ctx, id: Identity): Identity {
  return ctx.db.accountLink.identity.find(id)?.owner ?? id;
}

/** Per-player cooldown for the social reducers. */
function cooldownOk(ctx: Ctx, kind: 'reportMicros' | 'inviteMicros' | 'linkMicros', sec: number): boolean {
  const now = nowMicros(ctx);
  const row = ctx.db.cooldown.identity.find(ctx.sender) ?? { identity: ctx.sender, reportMicros: 0n, inviteMicros: 0n, linkMicros: 0n, errorWindowMicros: 0n, errorCount: 0 };
  if (now - row[kind] < secToMicros(sec)) return false;
  const next = { ...row, [kind]: now };
  if (ctx.db.cooldown.identity.find(ctx.sender)) ctx.db.cooldown.identity.update(next);
  else ctx.db.cooldown.insert(next);
  return true;
}

/** Refuse a suspended identity at the door. */
function requireNotBanned(ctx: Ctx): void {
  const b = ctx.db.ban.identity.find(ctx.sender);
  const now = nowMicros(ctx);
  if (b && b.untilMicros > now) throw new SenderError(banText(Number(b.untilMicros) / 1000, Number(now) / 1000));
}

/** Forget a player's movement timeline (spawn, teleport): the next sync starts fresh. */
function resetMotion(meta: MetaRow, x: number, y: number, now: bigint): MetaRow {
  const c = freshMoveCredit();
  return { ...meta, prevX: x, prevY: y, prevMicros: now, lastSyncMicros: now, lastClientMs: 0, timeDebtMs: 0, histT: [], histX: [], histY: [], creditX: c.x, creditUp: c.up, boost: c.boost };
}

/** A client's own velocity is untrusted: keep it inside what physics can produce. */
function clampVel(vx: number, vy: number): { vx: number; vy: number } {
  return {
    vx: Math.max(-C.MAX_IMPULSE_SPEED_X, Math.min(C.MAX_IMPULSE_SPEED_X, vx)),
    vy: Math.max(-C.MAX_IMPULSE_SPEED_UP, Math.min(C.MAX_FALL, vy)),
  };
}

// ============================================================================
// Spawning
// ============================================================================

/** Put a player into the world at a spawn point with a fresh life and loadout. */
function spawnAt(ctx: Ctx, r: RoomRow, p: PlayerRow, tile: TilePos): PlayerRow {
  const now = nowMicros(ctx);
  const pos = spawnWorldPos(tile);
  const updated: PlayerRow = {
    ...p,
    alive: true,
    hp: r.rules.maxHp,
    lifeId: p.lifeId + 1,
    weapon: defaultWeapon(r.mode, p.primary),
    mag: primaryMag(effectivePrimary(r.mode, p.primary)),
    reserve: primaryReserve(effectivePrimary(r.mode, p.primary)),
    pistolMag: WEAPONS[W_PISTOL].mag,
    grenades: r.mode === C.MODE_ARMS ? C.GRENADE_ARMS_PER_LIFE : 0,
    reloadUntilMicros: 0n,
    spawnProtectUntilMicros: now + secToMicros(C.SPAWN_PROTECT_SEC),
    respawnAtMicros: 0n,
    cx: pos.x,
    cy: pos.y,
    shield: 0,
    power: 0,
    empUntilMicros: 0n,
  };
  ctx.db.player.identity.update(updated);
  const ps = ctx.db.pstate.identity.find(p.identity);
  if (ps) {
    ctx.db.pstate.identity.update({ ...ps, x: pos.x, y: pos.y, vx: 0, vy: 0, flags: C.FLAG_GROUNDED, weapon: updated.weapon, serverMicros: now, sentMs: nowMs(ctx) });
  }
  const meta = ctx.db.pmeta.identity.find(p.identity);
  if (meta) ctx.db.pmeta.identity.update({ ...resetMotion(meta, pos.x, pos.y, now), lastHazardMicros: now, hasDeath: false });
  return updated;
}

/** A player's home in Capture the Flag; undefined in every other kind of round. */
function baseOf(r: RoomRow, p: { team: number }) {
  return r.match.objective === C.OBJECTIVE_FLAG && p.team !== C.TEAM_NONE ? mapOf(r).bases[p.team - 1] : undefined;
}

/** Living players' feet, for keeping pickups from appearing right on top of someone. */
function livePositions(ctx: Ctx, roomId: bigint): Point[] {
  const out: Point[] = [];
  for (const p of roomPlayers(ctx, roomId)) {
    const ps = p.alive ? ctx.db.pstate.identity.find(p.identity) : null;
    if (ps) out.push({ x: ps.x, y: ps.y });
  }
  return out;
}

/** A fresh spot for a pickup. `self` is the row being moved, if it already exists. */
function freshSpot(ctx: Ctx, r: RoomRow, spots: readonly TilePos[], self?: bigint, last?: TilePos): TilePos {
  const others = [...ctx.db.pickup.roomId.filter(r.id)].filter((pk) => pk.id !== self);
  const moving = others.filter((pk) => movesAround(pk.kind) || pk.kind === PICKUP_DROP);
  const fixed = others.filter((pk) => !movesAround(pk.kind) && pk.kind !== PICKUP_DROP);
  // Leave a body's height of margin over the rising acid.
  return pickSpot(spots, moving, livePositions(ctx, r.id), () => ctx.random(), acidLine(r, nowMicros(ctx)) - C.PLAYER_H, fixed, last);
}

/** A whole number of seconds somewhere in [lo, hi]. */
function secondsIn(ctx: Ctx, [lo, hi]: number[]): number {
  return ctx.random.integerInRange(lo, hi);
}

/** Choose a spawn with the smart-spawn rules (section 4) and spawn the player there. */
function respawnPlayer(ctx: Ctx, r: RoomRow, p: PlayerRow): void {
  const meta = ctx.db.pmeta.identity.find(p.identity);
  const death = meta && meta.hasDeath ? { x: meta.deathX, y: meta.deathY } : null;
  const enemies: Point[] = [];
  for (const other of roomPlayers(ctx, r.id)) {
    // Teammates are not a threat: only enemies push spawns away.
    if (other.alive && !other.identity.isEqual(p.identity) && !sameTeam(r, other, p)) {
      const ps = ctx.db.pstate.identity.find(other.identity);
      if (ps) enemies.push({ x: ps.x, y: ps.y });
    }
  }
  // Capture the Flag: always from your own base. Never spawn under the rising acid (leave a
  // player's height of margin).
  const pool = baseOf(r, p)?.spawns ?? mapOf(r).spawns;
  const idx = pickSpawn(pool, death, enemies, () => ctx.random(), acidLine(r, nowMicros(ctx)) - C.PLAYER_H);
  spawnAt(ctx, r, p, pool[idx]);
}

function scheduleRespawn(ctx: Ctx, p: PlayerRow, delaySec: number): bigint {
  const at = nowMicros(ctx) + secToMicros(delaySec);
  ctx.db.respawnJob.insert({ scheduledId: 0n, scheduledAt: atMicros(at), identity: p.identity, roomId: p.roomId, lifeId: p.lifeId });
  return at;
}

// ============================================================================
// Damage and scoring
// ============================================================================

interface KillResult {
  killed: boolean;
  bounty: boolean;
  teamkill: boolean;
  /** The victim was carrying a flag. */
  carrier: boolean;
}

/**
 * applyDamage: subtract HP from `victim` (a mutable copy the caller writes back), emit hit_ev,
 * and on death handle everything about the victim's side of the kill. Kill credit for the
 * attacker is applied by the caller via creditKill(), because the caller may hold the
 * attacker's row as an unsaved local copy.
 */
function applyDamage(ctx: Ctx, victim: PlayerRow, amount: number, attacker: Identity, cause: number, teamkill = false): KillResult {
  const result: KillResult = { killed: false, bounty: false, teamkill, carrier: false };
  if (!victim.alive || amount <= 0) return result;
  const pos = ctx.db.pstate.identity.find(victim.identity);
  const px = pos ? pos.x : 0;
  const py = pos ? pos.y - C.PLAYER_H / 2 : 0;
  // A shield takes weapon damage first; acid eats straight through it.
  const soaked = cause === C.CAUSE_ACID ? 0 : Math.min(victim.shield, amount);
  victim.shield -= soaked;
  victim.hp = Math.max(0, victim.hp - (amount - soaked));
  const killed = victim.hp <= 0;
  ctx.db.hitEv.insert({ roomId: victim.roomId, attacker, target: victim.identity, dmg: amount, x: px, y: py, killed });
  if (!killed) return result;

  const selfInflicted = attacker.isEqual(victim.identity) || cause === C.CAUSE_ACID;
  result.killed = true;
  result.bounty = victim.streak >= C.BOUNTY_STREAK && !selfInflicted && !teamkill;
  victim.alive = false;
  victim.deaths += 1;
  victim.streak = 0;
  victim.reloadUntilMicros = 0n;
  victim.shield = 0;
  victim.power = 0;
  result.carrier = dropFlag(ctx, victim);
  if (selfInflicted) victim.score += C.SCORE_SELF_DEATH;
  victim.respawnAtMicros = scheduleRespawn(ctx, victim, ctx.db.room.id.find(victim.roomId)?.duel ? C.DUEL_RESPAWN_SEC : C.RESPAWN_SEC);
  const meta = ctx.db.pmeta.identity.find(victim.identity);
  if (meta && pos) ctx.db.pmeta.identity.update({ ...meta, hasDeath: true, deathX: pos.x, deathY: pos.y });
  ctx.db.killEv.insert({ roomId: victim.roomId, killer: attacker, victim: victim.identity, cause, bounty: result.bounty, teamkill: teamkill && !selfInflicted });
  return result;
}

/** Credit the attacker for a kill: +100 (+50 bounty), or a penalty for killing a teammate. */
function creditKill(p: PlayerRow, res: KillResult): void {
  if (res.teamkill) {
    p.score += C.SCORE_TEAMKILL;
    return;
  }
  p.kills += 1;
  p.score += C.SCORE_KILL + (res.bounty ? C.SCORE_BOUNTY_BONUS : 0) + (res.carrier ? C.SCORE_CARRIER_KILL : 0);
  p.streak += 1;
}

/** Send a flag back to its stand. */
function sendFlagHome(ctx: Ctx, r: RoomRow, f: FlagRow): void {
  const home = spawnWorldPos(mapOf(r).bases[f.team - 1].flag);
  ctx.db.flag.id.update({ ...f, state: C.FLAG_HOME, carrier: undefined, x: home.x, y: home.y, returnAtMicros: 0n });
}

/**
 * A carrier is gone: the flag falls to the ground where they were, and goes home by itself if
 * nobody picks it up. Lost in the acid, it goes home at once. Returns whether they had a flag.
 */
function dropFlag(ctx: Ctx, p: PlayerRow): boolean {
  const r = ctx.db.room.id.find(p.roomId);
  if (!r || r.match.objective !== C.OBJECTIVE_FLAG) return false;
  const f = [...ctx.db.flag.roomId.filter(r.id)].find((q) => q.carrier?.isEqual(p.identity));
  if (!f) return false;
  const ps = ctx.db.pstate.identity.find(p.identity);
  const y = ps ? restingY(mapOf(r), ps.x, ps.y) : null;
  if (!ps || y === null) {
    sendFlagHome(ctx, r, f);
    return true;
  }
  const at = nowMicros(ctx) + secToMicros(r.dev ? C.FLAG_RETURN_DEV_SEC : C.FLAG_RETURN_SEC);
  ctx.db.flag.id.update({ ...f, state: C.FLAG_DROPPED, carrier: undefined, x: ps.x, y, returnAtMicros: at });
  ctx.db.flagJob.insert({ scheduledId: 0n, scheduledAt: atMicros(at), flagId: f.id, roomId: r.id, returnAtMicros: at });
  return true;
}

/** Damage another player identified by row; writes the victim; returns whether they died. */
function damageOther(ctx: Ctx, r: RoomRow, attacker: PlayerRow, target: PlayerRow, amount: number, cause: number): KillResult {
  const victim = { ...target };
  const teamkill = sameTeam(r, attacker, target) && !attacker.identity.isEqual(target.identity);
  const res = applyDamage(ctx, victim, amount, attacker.identity, cause, teamkill);
  ctx.db.player.identity.update(victim);
  return res;
}

function isProtected(p: PlayerRow, now: bigint): boolean {
  return p.spawnProtectUntilMicros > now;
}

// ============================================================================
// Room membership and teams
// ============================================================================

function lowestFreeColor(ctx: Ctx, roomId: bigint): number {
  const used = new Set(roomPlayers(ctx, roomId).map((p) => p.colorIdx));
  for (let i = 0; i < C.MAX_PLAYERS; i++) if (!used.has(i)) return i;
  return 0;
}

/** The team with fewer players (red on a tie). */
function smallerTeam(players: PlayerRow[], except?: Identity): number {
  let red = 0, blue = 0;
  for (const p of players) {
    if (except && p.identity.isEqual(except)) continue;
    if (p.team === C.TEAM_RED) red++;
    else if (p.team === C.TEAM_BLUE) blue++;
  }
  return blue < red ? C.TEAM_BLUE : C.TEAM_RED;
}

/** Split everyone into balanced teams by join order (or clear teams for free-for-all). */
function assignTeams(ctx: Ctx, r: RoomRow, on: boolean): void {
  const players = roomPlayers(ctx, r.id).sort((a, b) => (a.joinedAt.microsSinceUnixEpoch < b.joinedAt.microsSinceUnixEpoch ? -1 : 1));
  players.forEach((p, i) => {
    const team = on ? (i % 2 === 0 ? C.TEAM_RED : C.TEAM_BLUE) : C.TEAM_NONE;
    if (p.team !== team) ctx.db.player.identity.update({ ...p, team });
  });
}

function addPlayerToRoom(ctx: Ctx, r: RoomRow, name: string, isBot: boolean): void {
  const now = nowMicros(ctx);
  const start = spawnWorldPos(mapOf(r).spawns[0]);
  const primary = PRIMARIES[0];
  ctx.db.player.insert({
    identity: ctx.sender,
    roomId: r.id,
    name: uniqueName(ctx, r.id, name, ctx.sender),
    colorIdx: lowestFreeColor(ctx, r.id),
    team: r.teams ? smallerTeam(roomPlayers(ctx, r.id)) : C.TEAM_NONE,
    isBot,
    joinedAt: ctx.timestamp,
    alive: false,
    hp: r.rules.maxHp,
    lifeId: 0,
    kills: 0,
    deaths: 0,
    score: 0,
    streak: 0,
    primary,
    weapon: defaultWeapon(r.mode, primary),
    mag: primaryMag(primary),
    pistolMag: WEAPONS[W_PISTOL].mag,
    reserve: primaryReserve(primary),
    grenades: 0,
    reloadUntilMicros: 0n,
    spawnProtectUntilMicros: 0n,
    respawnAtMicros: 0n,
    correction: 0,
    cx: start.x,
    cy: start.y,
    pingMs: 0,
    connected: true,
    shield: 0,
    power: 0,
    nade: 0,
    empUntilMicros: 0n,
    trail: 0,
    rating: isBot ? 0 : shownRating(profileFor(ctx, ctx.sender)),
    powerWeapon: W_RAIL,
    look: isBot ? 0 : lookOf(ctx, ctx.sender),
    homeId: (!isBot && isMatchServer(ctx) && ctx.db.guest.identity.find(ctx.sender)?.owner) || '',
  });
  ctx.db.pstate.insert({ identity: ctx.sender, roomId: r.id, x: start.x, y: start.y, vx: 0, vy: 0, aim: 0, flags: 0, weapon: 0, seq: 0, serverMicros: now, sentMs: nowMs(ctx) });
  ctx.db.pmeta.insert({
    identity: ctx.sender,
    connId: ctx.connectionId ?? undefined,
    lastSyncMicros: 0n,
    lastHazardMicros: now,
    prevX: start.x,
    prevY: start.y,
    prevMicros: now,
    lastClientMs: 0,
    timeDebtMs: 0,
    histT: [],
    histX: [],
    histY: [],
    lastFire: WEAPONS.map(() => 0n),
    lastMeleeMicros: 0n,
    lastThrowMicros: 0n,
    hasDeath: false,
    deathX: 0,
    deathY: 0,
    creditX: C.MOVE_BUDGET_PX,
    creditUp: C.MOVE_BUDGET_PX,
    boost: 0,
    empRise: 0,
  });
  // Arriving while the host's connection is down: someone has to be able to run the room.
  const host = ctx.db.player.identity.find(r.hostIdentity);
  if (!isBot && host && !host.connected) passHost(ctx, ctx.db.room.id.find(r.id) ?? r, roomPlayers(ctx, r.id));
  refreshListing(ctx, r.id);
}

/** Remove a player and everything they own; hand over host or close an empty room. */
function removePlayer(ctx: Ctx, identity: Identity): void {
  const p = ctx.db.player.identity.find(identity);
  if (p) dropFlag(ctx, p);
  ctx.db.pstate.identity.delete(identity);
  ctx.db.pmeta.identity.delete(identity);
  ctx.db.emoteLog.identity.delete(identity);
  for (const g of [...ctx.db.grenade.owner.filter(identity)]) {
    for (const job of [...ctx.db.detonateJob.grenadeId.filter(g.id)]) ctx.db.detonateJob.scheduledId.delete(job.scheduledId);
    ctx.db.grenade.id.delete(g.id);
  }
  for (const job of [...ctx.db.respawnJob.identity.filter(identity)]) ctx.db.respawnJob.scheduledId.delete(job.scheduledId);
  for (const job of [...ctx.db.dropJob.identity.filter(identity)]) ctx.db.dropJob.scheduledId.delete(job.scheduledId);
  if (!p) return;
  ctx.db.player.identity.delete(identity);

  let r = ctx.db.room.id.find(p.roomId);
  if (!r) return;
  const rest = roomPlayers(ctx, r.id);
  // A duel needs two people: the one left wins nothing but waits for the next opponent.
  if (r.duel && !p.isBot && r.state === ROOM_PLAYING && rest.filter((q) => !q.isBot).length === 1) {
    finishRound(ctx, r);
    r = ctx.db.room.id.find(r.id)!;
  }
  if (rest.length === 0 || rest.every((q) => q.isBot)) {
    // Bots alone can't host: their owner (a human) has left, so close the room.
    for (const b of rest) removePlayer(ctx, b.identity);
    deleteRoom(ctx, r.id);
  } else if (r.hostIdentity.isEqual(identity)) {
    passHost(ctx, r, rest);
  }
  refreshListing(ctx, r.id);
}

/** Hand host to the earliest-joined human who is still connected (or any human if none is). */
function passHost(ctx: Ctx, r: RoomRow, players: PlayerRow[]): void {
  const humans = players.filter((q) => !q.isBot).sort((a, b) => (a.joinedAt.microsSinceUnixEpoch < b.joinedAt.microsSinceUnixEpoch ? -1 : 1));
  const next = humans.find((q) => q.connected) ?? humans[0];
  if (next) ctx.db.room.id.update({ ...r, hostIdentity: next.identity });
  refreshListing(ctx, r.id);
}

/**
 * The connection dropped: take the soldier out of the world (so nobody farms a frozen player) and
 * hold the slot and stats. The drop job removes them if they do not come back.
 */
function holdForReconnect(ctx: Ctx, p: PlayerRow): void {
  dropFlag(ctx, p);
  for (const job of [...ctx.db.respawnJob.identity.filter(p.identity)]) ctx.db.respawnJob.scheduledId.delete(job.scheduledId);
  ctx.db.player.identity.update({ ...p, connected: false, alive: false, respawnAtMicros: 0n, reloadUntilMicros: 0n });
  const r = ctx.db.room.id.find(p.roomId);
  if (!r) return;
  const grace = r.dev ? C.RECONNECT_GRACE_DEV_SEC : C.RECONNECT_GRACE_SEC;
  ctx.db.dropJob.insert({ scheduledId: 0n, scheduledAt: atMicros(nowMicros(ctx) + secToMicros(grace)), identity: p.identity });
  // The room must not wait for an absent host: the lobby start button lives on their screen.
  if (r.hostIdentity.isEqual(p.identity)) passHost(ctx, r, roomPlayers(ctx, r.id).filter((q) => !q.identity.isEqual(p.identity)));
  refreshListing(ctx, r.id);
}

function clearRoomJobs(ctx: Ctx, roomId: bigint, includePickups: boolean): void {
  for (const j of [...ctx.db.respawnJob.roomId.filter(roomId)]) ctx.db.respawnJob.scheduledId.delete(j.scheduledId);
  for (const j of [...ctx.db.detonateJob.roomId.filter(roomId)]) ctx.db.detonateJob.scheduledId.delete(j.scheduledId);
  for (const g of [...ctx.db.grenade.roomId.filter(roomId)]) ctx.db.grenade.id.delete(g.id);
  if (includePickups) {
    for (const j of [...ctx.db.pickupJob.roomId.filter(roomId)]) ctx.db.pickupJob.scheduledId.delete(j.scheduledId);
    for (const j of [...ctx.db.flagJob.roomId.filter(roomId)]) ctx.db.flagJob.scheduledId.delete(j.scheduledId);
    for (const j of [...ctx.db.loadoutJob.roomId.filter(roomId)]) ctx.db.loadoutJob.scheduledId.delete(j.scheduledId);
    for (const j of [...ctx.db.airdropJob.roomId.filter(roomId)]) ctx.db.airdropJob.scheduledId.delete(j.scheduledId);
    for (const j of [...ctx.db.hillJob.roomId.filter(roomId)]) ctx.db.hillJob.scheduledId.delete(j.scheduledId);
    for (const j of [...ctx.db.roundEndJob.roomId.filter(roomId)]) ctx.db.roundEndJob.scheduledId.delete(j.scheduledId);
    for (const j of [...ctx.db.lobbyJob.roomId.filter(roomId)]) ctx.db.lobbyJob.scheduledId.delete(j.scheduledId);
  }
}

/** Keep a room's entry in the public list in step with the room, or take it off. */
function refreshListing(ctx: Ctx, roomId: bigint): void {
  const r = ctx.db.room.id.find(roomId);
  const old = ctx.db.roomListing.roomId.find(roomId);
  if (!r || !(r.quick || r.listed || r.duel)) {
    if (old) ctx.db.roomListing.roomId.delete(roomId);
    return;
  }
  const players = roomPlayers(ctx, roomId);
  // Someone who closed the game holds their seat for a while, but is nobody to play with.
  const humans = players.filter((p) => !p.isBot && p.connected);
  if (humans.length === 0) {
    if (old) ctx.db.roomListing.roomId.delete(roomId);
    return;
  }
  const ranked = humans.filter((p) => p.rating > 0);
  const row = {
    roomId,
    code: r.code,
    quick: r.quick,
    dev: r.dev,
    hostName: players.find((p) => p.identity.isEqual(r.hostIdentity))?.name ?? '',
    state: r.state,
    humans: humans.length,
    bots: players.filter((p) => p.isBot).length,
    mapId: r.mapId,
    objective: r.match.objective,
    mode: r.mode,
    teams: r.teams,
    rating: ranked.length ? Math.round(ranked.reduce((s, p) => s + p.rating, 0) / ranked.length) : 0,
    duel: r.duel,
  };
  if (!old) ctx.db.roomListing.insert(row);
  else if ((Object.keys(row) as (keyof typeof row)[]).some((k) => row[k] !== old[k])) ctx.db.roomListing.roomId.update(row);
}

/** The rating a player shows others: 0 until their placement rounds are done. */
function shownRating(pf: ProfileRow | null | undefined): number {
  return pf && R.placed(pf.ratedRounds) ? Math.round(pf.rating) : 0;
}

/** Compare two sort keys element by element: is `a` strictly ahead of `b`? */
function outranks(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/** Humans outrank CPU players in Quick Play: a full room gives up a bot (its host's client closes it). */
function makeRoomForHuman(ctx: Ctx, r: RoomRow): boolean {
  const players = roomPlayers(ctx, r.id);
  if (players.length < C.MAX_PLAYERS) return true;
  const bot = r.quick ? players.find((p) => p.isBot) : undefined;
  if (bot) removePlayer(ctx, bot.identity);
  return !!bot;
}

function deleteRoom(ctx: Ctx, roomId: bigint): void {
  ctx.db.roomListing.roomId.delete(roomId);
  clearRoomJobs(ctx, roomId, true);
  for (const pk of [...ctx.db.pickup.roomId.filter(roomId)]) ctx.db.pickup.id.delete(pk.id);
  for (const k of [...ctx.db.kicked.roomId.filter(roomId)]) ctx.db.kicked.id.delete(k.id);
  ctx.db.hill.roomId.delete(roomId);
  for (const f of [...ctx.db.flag.roomId.filter(roomId)]) ctx.db.flag.id.delete(f.id);
  ctx.db.room.id.delete(roomId);
}

function requireMember(ctx: Ctx): { p: PlayerRow; r: RoomRow } {
  const p = ctx.db.player.identity.find(ctx.sender);
  if (!p) throw new SenderError('You are not in a room');
  const r = ctx.db.room.id.find(p.roomId);
  if (!r) throw new SenderError('Room not found');
  return { p, r };
}

function requireHost(ctx: Ctx): { p: PlayerRow; r: RoomRow } {
  const m = requireMember(ctx);
  if (!m.r.hostIdentity.isEqual(ctx.sender)) throw new SenderError('Only the host can do that');
  return m;
}

function validRoundSec(sec: number, dev: boolean): boolean {
  return C.ROUND_LENGTHS_SEC.includes(sec) || (dev && sec === C.DEV_ROUND_SEC);
}

function validRules(rules: RulesRow): boolean {
  return C.HP_OPTIONS.includes(rules.maxHp) && rules.botSkill <= C.BOT_HARD;
}

/** Ended round → back to the lobby for everyone (stats stay visible until the next start). */
function toLobby(ctx: Ctx, r: RoomRow): void {
  for (const j of [...ctx.db.lobbyJob.roomId.filter(r.id)]) ctx.db.lobbyJob.scheduledId.delete(j.scheduledId);
  ctx.db.room.id.update({ ...r, state: ROOM_LOBBY, lobbyAtMicros: 0n });
  refreshListing(ctx, r.id);
}

// ============================================================================
// Lobby reducers
// ============================================================================

/** Create a room with a unique code, seed its pickups and add the sender as its host. */
function openRoom(ctx: Ctx, name: string, mode: number, roundSec: number, dev: boolean, quick: boolean, duel = false): RoomRow {
  // Unique 4-letter code from letters without O, I or L.
  let code = '';
  for (let attempt = 0; attempt < 100; attempt++) {
    const first = ctx.db.region.id.find(0)?.codeFirst || C.ROOM_CODE_LETTERS;
    code = first[ctx.random.integerInRange(0, first.length - 1)];
    for (let i = 1; i < C.ROOM_CODE_LEN; i++) {
      code += C.ROOM_CODE_LETTERS[ctx.random.integerInRange(0, C.ROOM_CODE_LETTERS.length - 1)];
    }
    if (!ctx.db.room.code.find(code)) break;
  }
  if (ctx.db.room.code.find(code)) throw new SenderError('Could not allocate a room code, try again');

  const r = ctx.db.room.insert({
    id: 0n,
    code,
    hostIdentity: ctx.sender,
    state: ROOM_LOBBY,
    mode,
    roundSec,
    dev,
    teams: false,
    rules: { ...C.DEFAULT_RULES },
    startedAtMicros: 0n,
    endsAtMicros: 0n,
    lobbyAtMicros: 0n,
    roundNo: 0,
    createdAt: ctx.timestamp,
    quick,
    // Short test rounds would otherwise spend all their time under the acid.
    match: { ...C.DEFAULT_MATCH, suddenDeath: !dev, map: quick || duel ? C.MAP_ROTATE : C.DEFAULT_MATCH.map },
    mapId: 0,
    listed: false,
    duel,
  });
  addPlayerToRoom(ctx, r, name, false);
  console.info(`room ${code} created`);
  return r;
}

/** A player came back (reload, reconnect or a reopened tab): keep their stats, use this connection. */
function adoptConnection(ctx: Ctx, p: PlayerRow, r: RoomRow): void {
  const meta = ctx.db.pmeta.identity.find(p.identity);
  if (meta) ctx.db.pmeta.identity.update({ ...meta, connId: ctx.connectionId ?? undefined });
  // The new page starts its packet counter at zero; accept it again.
  const ps = ctx.db.pstate.identity.find(p.identity);
  if (ps) ctx.db.pstate.identity.update({ ...ps, seq: 0 });
  if (p.connected) return;
  for (const job of [...ctx.db.dropJob.identity.filter(p.identity)]) ctx.db.dropJob.scheduledId.delete(job.scheduledId);
  const back = { ...p, connected: true };
  if (r.state === ROOM_PLAYING && !back.alive) back.respawnAtMicros = scheduleRespawn(ctx, back, C.JOIN_SPAWN_SEC);
  ctx.db.player.identity.update(back);
  const host = ctx.db.player.identity.find(r.hostIdentity);
  if (!host?.connected && !p.isBot) passHost(ctx, ctx.db.room.id.find(r.id)!, [back]);
  refreshListing(ctx, r.id);
}

/** Put the sender into a room that is already running: they deploy a moment later. */
function joinInProgress(ctx: Ctx, r: RoomRow, name: string, isBot: boolean): void {
  addPlayerToRoom(ctx, r, name, isBot);
  if (r.state === ROOM_PLAYING) {
    const p = ctx.db.player.identity.find(ctx.sender)!;
    const at = scheduleRespawn(ctx, p, loadoutSec(r) > 0 && !r.dev ? C.JOIN_PICK_SEC : C.JOIN_SPAWN_SEC);
    ctx.db.player.identity.update({ ...p, respawnAtMicros: at });
  }
}

export const createRoom = spacetimedb.reducer(
  { name: t.string(), mode: t.u8(), roundSec: t.u32(), dev: t.bool() },
  (ctx, { name, mode, roundSec, dev }) => {
    requireNotBanned(ctx);
    if (mode > C.MODE_SNIPERS) throw new SenderError('Unknown mode');
    if (!validRoundSec(roundSec, dev)) throw new SenderError('Invalid round length');
    // Creating, leaving and creating again churns rooms and pickup rows; one room per 5 s is plenty.
    if (!throttleOk(ctx, 'room', secToMicros(C.ROOM_CREATE_COOLDOWN_SEC))) throw new SenderError('Slow down: try again in a few seconds');
    walkOut(ctx, ctx.sender); // leave any current room first
    openRoom(ctx, name, mode, roundSec, dev, false);
  },
);

/**
 * Quick Play: join a public room with space, or open one. Rooms of players near your rating come
 * first, then the busiest, but an existing room always beats opening an empty one. Public rooms
 * skip the lobby, so a player who arrives alone is in a match seconds later (their client adds
 * CPU players).
 */
export const quickPlay = spacetimedb.reducer({ name: t.string(), dev: t.bool() }, (ctx, { name, dev }) => {
  requireNotBanned(ctx);
  if (!throttleOk(ctx, 'join', secToMicros(C.ROOM_JOIN_COOLDOWN_SEC))) throw new SenderError('Slow down: try again in a moment');
  const myRating = shownRating(profileFor(ctx, ctx.sender)) || R.RATING_START;
  let best: RoomRow | undefined;
  let bestKey: number[] = [];
  for (const r of ctx.db.room.iter()) {
    if (!r.quick || r.dev !== dev) continue;
    const seats = roomPlayers(ctx, r.id).filter((p) => !p.isBot);
    if (seats.length >= C.QUICK_MAX_HUMANS) continue;
    const humans = seats.filter((p) => p.connected);
    if (humans.length === 0) continue; // everyone in it has gone
    const ranked = humans.filter((p) => p.rating > 0);
    const avg = ranked.length ? ranked.reduce((s, p) => s + p.rating, 0) / ranked.length : myRating;
    const gap = Math.abs(avg - myRating);
    const key = [gap <= R.MATCH_RANGE ? 1 : 0, humans.length, -gap];
    if (!best || outranks(key, bestKey)) {
      best = r;
      bestKey = key;
    }
  }
  const current = ctx.db.player.identity.find(ctx.sender);
  if (current && best && current.roomId === best.id) return;
  walkOut(ctx, ctx.sender);
  if (best) {
    makeRoomForHuman(ctx, best);
    joinInProgress(ctx, best, name, false);
    return;
  }
  prepareRound(ctx, openRoom(ctx, name, C.MODE_ARMS, dev ? C.DEV_ROUND_SEC : C.QUICK_ROUND_SEC, dev, true));
});

export const joinRoom = spacetimedb.reducer(
  { code: t.string(), name: t.string(), bot: t.bool() },
  (ctx, { code, name, bot }) => {
    requireNotBanned(ctx);
    const wanted = validRoomCode(code);
    if (!wanted) throw new SenderError('Invalid room code');
    const r = ctx.db.room.code.find(wanted);
    if (!r) throw new SenderError('Room not found');
    if ([...ctx.db.kicked.roomId.filter(r.id)].some((k) => k.identity.isEqual(ctx.sender))) {
      throw new SenderError('The host removed you from this room');
    }
    const existing = ctx.db.player.identity.find(ctx.sender);
    if (existing && existing.roomId === r.id) {
      adoptConnection(ctx, existing, r);
      return;
    }
    if (!throttleOk(ctx, 'join', secToMicros(C.ROOM_JOIN_COOLDOWN_SEC))) throw new SenderError('Slow down: try again in a moment');
    if (r.duel) {
      const humans = roomPlayers(ctx, r.id).filter((q) => !q.isBot).length;
      if (bot ? roomPlayers(ctx, r.id).length >= 2 || humans !== 1 : humans >= 2) throw new SenderError('This duel is full: you can watch it');
      walkOut(ctx, ctx.sender);
      if (bot) joinInProgress(ctx, r, name, true);
      else startDuel(ctx, r, name);
      return;
    }
    if (bot ? roomPlayers(ctx, r.id).length >= C.MAX_PLAYERS : !makeRoomForHuman(ctx, r)) throw new SenderError('Room is full');
    walkOut(ctx, ctx.sender);
    joinInProgress(ctx, r, name, bot);
  },
);

/**
 * 1v1: take on the waiting player nearest your rating, or open a duel room and play a CPU until
 * someone arrives.
 */
export const duel = spacetimedb.reducer({ name: t.string(), dev: t.bool() }, (ctx, { name, dev }) => {
  requireNotBanned(ctx);
  if (!throttleOk(ctx, 'join', secToMicros(C.ROOM_JOIN_COOLDOWN_SEC))) throw new SenderError('Slow down: try again in a moment');
  const current = ctx.db.player.identity.find(ctx.sender);
  const myRating = shownRating(profileFor(ctx, ctx.sender)) || R.RATING_START;
  let best: RoomRow | undefined;
  let bestKey: number[] = [];
  for (const r of ctx.db.room.iter()) {
    if (!r.duel || r.dev !== dev) continue;
    const humans = roomPlayers(ctx, r.id).filter((p) => !p.isBot);
    if (humans.length !== 1 || !humans[0].connected || ownerOf(ctx, humans[0].identity).isEqual(ownerOf(ctx, ctx.sender))) continue;
    const gap = Math.abs((humans[0].rating || R.RATING_START) - myRating);
    // Near your rating first, then whoever has waited longest.
    const key = [gap <= R.MATCH_RANGE ? 1 : 0, -Number(humans[0].joinedAt.microsSinceUnixEpoch / 1000n), -gap];
    if (!best || outranks(key, bestKey)) {
      best = r;
      bestKey = key;
    }
  }
  if (current && !best && ctx.db.room.id.find(current.roomId)?.duel) return; // already waiting
  walkOut(ctx, ctx.sender);
  if (best) return startDuel(ctx, best, name);
  prepareRound(ctx, openRoom(ctx, name, C.MODE_ARMS, dev ? C.DEV_ROUND_SEC : C.DUEL_ROUND_SEC, dev, false, true));
});

/** The second person arrives: the warm-up CPU goes and a fresh round starts. */
function startDuel(ctx: Ctx, r: RoomRow, name: string): void {
  for (const b of roomPlayers(ctx, r.id).filter((p) => p.isBot)) removePlayer(ctx, b.identity);
  addPlayerToRoom(ctx, r, name, false);
  prepareRound(ctx, ctx.db.room.id.find(r.id)!);
}

/** The duel ends as soon as someone reaches the kill target. */
function checkDuelWin(ctx: Ctx, roomId: bigint): void {
  const r = ctx.db.room.id.find(roomId);
  if (!r || !r.duel || r.state !== ROOM_PLAYING) return;
  if (roomPlayers(ctx, r.id).some((p) => p.kills >= C.duelKills(r.dev))) finishRound(ctx, r);
}

/** Host only: show this room in the public room list, or take it off. */
export const setRoomListed = spacetimedb.reducer({ listed: t.bool() }, (ctx, { listed }) => {
  const { r } = requireHost(ctx);
  if (r.quick || r.duel) throw new SenderError('This room is always public');
  ctx.db.room.id.update({ ...r, listed });
  refreshListing(ctx, r.id);
});

export const leaveRoom = spacetimedb.reducer((ctx) => {
  walkOut(ctx, ctx.sender);
});

/** Host only: remove a player (or CPU) from the room; they can't rejoin this room. */
export const kickPlayer = spacetimedb.reducer({ target: t.identity() }, (ctx, { target }) => {
  const { r } = requireHost(ctx);
  // Hosts of public rooms are just whoever arrived first.
  if (r.quick || r.duel) throw new SenderError('Public rooms have no kicks');
  if (target.isEqual(ctx.sender)) throw new SenderError("You can't kick yourself");
  const victim = ctx.db.player.identity.find(target);
  if (!victim || victim.roomId !== r.id) throw new SenderError('That player is not in your room');
  removePlayer(ctx, target);
  if (!victim.isBot) ctx.db.kicked.insert({ id: 0n, roomId: r.id, identity: target });
  ctx.db.kickEv.insert({ to: target, roomCode: r.code, reason: '' });
});

export const updateRoomSettings = spacetimedb.reducer(
  { mode: t.u8(), roundSec: t.u32(), teams: t.bool(), rules: Rules, match: MatchRules },
  (ctx, { mode, roundSec, teams, rules, match }) => {
    const { r } = requireHost(ctx);
    if (r.quick || r.duel) throw new SenderError('Public rooms use the standard rules');
    if (inRound(r)) throw new SenderError('Round in progress');
    if (mode > C.MODE_SNIPERS) throw new SenderError('Unknown mode');
    if (!validRoundSec(roundSec, r.dev)) throw new SenderError('Invalid round length');
    if (!validRules(rules)) throw new SenderError('Invalid house rules');
    if (match.map !== C.MAP_ROTATE && match.map >= MAPS.length) throw new SenderError('Unknown map');
    if (match.objective > C.OBJECTIVE_FLAG) throw new SenderError('Unknown objective');
    // Respawn delay is fixed at five seconds, whatever an older client sends.
    // Show the chosen map behind the lobby straight away.
    const mapId = match.map === C.MAP_ROTATE ? r.mapId : match.map;
    // Capture the Flag is always red against blue.
    const onTeams = teams || match.objective === C.OBJECTIVE_FLAG;
    const updated = { ...r, mode, roundSec, teams: onTeams, match, mapId, rules: { ...rules, respawnSec: C.RESPAWN_SEC } };
    ctx.db.room.id.update(updated);
    if (onTeams !== r.teams) assignTeams(ctx, updated, onTeams);
    refreshListing(ctx, r.id);
  },
);

/** Team match: move yourself to the other team (lobby only). */
export const switchTeam = spacetimedb.reducer((ctx) => {
  const { p, r } = requireMember(ctx);
  if (!r.teams) throw new SenderError('This room is free-for-all');
  if (inRound(r)) throw new SenderError('Round in progress');
  ctx.db.player.identity.update({ ...p, team: p.team === C.TEAM_RED ? C.TEAM_BLUE : C.TEAM_RED });
});

/** Host only: move any player (or CPU) to the other team (lobby only). */
export const movePlayerTeam = spacetimedb.reducer({ target: t.identity() }, (ctx, { target }) => {
  const { r } = requireHost(ctx);
  if (!r.teams) throw new SenderError('This room is free-for-all');
  if (inRound(r)) throw new SenderError('Round in progress');
  const p = ctx.db.player.identity.find(target);
  if (!p || p.roomId !== r.id) throw new SenderError('That player is not in your room');
  ctx.db.player.identity.update({ ...p, team: p.team === C.TEAM_RED ? C.TEAM_BLUE : C.TEAM_RED });
});

/** Host only: return everyone to the lobby right away after a round. */
export const backToLobby = spacetimedb.reducer((ctx) => {
  const { r } = requireHost(ctx);
  if (r.state !== ROOM_ENDED) throw new SenderError('The round is not over');
  if (r.quick || r.duel) throw new SenderError('Public rooms have no lobby');
  toLobby(ctx, r);
});

export const startRound = spacetimedb.reducer((ctx) => {
  const { r } = requireHost(ctx);
  if (inRound(r)) throw new SenderError('Round already running');
  prepareRound(ctx, r);
});

const hillMoveMicros = (r: RoomRow) => secToMicros(r.dev ? C.HILL_MOVE_DEV_SEC : C.HILL_MOVE_SEC);

const QUICK_OBJECTIVES = [C.OBJECTIVE_KILLS, C.OBJECTIVE_HILL, C.OBJECTIVE_FLAG];

/** Choose the next map and objective, and give everyone time to pick a loadout for them. */
function prepareRound(ctx: Ctx, r: RoomRow): void {
  clearRoomJobs(ctx, r.id, true);
  for (const pk of [...ctx.db.pickup.roomId.filter(r.id)]) ctx.db.pickup.id.delete(pk.id);

  // Rotation walks through the maps; public rooms also alternate what each round is played for.
  const roundNo = r.roundNo + 1;
  const mapId = r.match.map === C.MAP_ROTATE ? r.roundNo % MAPS.length : r.match.map;
  const objective = r.quick ? QUICK_OBJECTIVES[(roundNo - 1) % QUICK_OBJECTIVES.length] : r.match.objective;
  // Public rooms split into teams for the flag rounds only.
  const teams = r.quick ? objective === C.OBJECTIVE_FLAG : r.teams;
  const next: RoomRow = { ...r, roundNo, mapId, teams, lobbyAtMicros: 0n, match: { ...r.match, objective } };
  if (teams !== r.teams) assignTeams(ctx, next, teams);
  const wait = loadoutSec(next);
  if (wait === 0) return beginRound(ctx, next);
  // While choosing, startedAtMicros is when the round will begin.
  const startAt = nowMicros(ctx) + secToMicros(wait);
  ctx.db.room.id.update({ ...next, state: ROOM_LOADOUT, startedAtMicros: startAt, endsAtMicros: startAt });
  ctx.db.loadoutJob.insert({ scheduledId: 0n, scheduledAt: atMicros(startAt), roomId: r.id, roundNo });
  refreshListing(ctx, r.id);
}

export const openRound = spacetimedb.reducer({ onSchedule: loadoutJob }, { job: loadoutJob.rowType }, (ctx, { job }) => {
  if (!ctx.senderAuth.isInternal) throw new SenderError('Scheduler only');
  const r = ctx.db.room.id.find(job.roomId);
  if (r && r.roundNo === job.roundNo && r.state === ROOM_LOADOUT) beginRound(ctx, r);
});

/** Reset the map and everyone's stats, spawn the players and start the clock. */
function beginRound(ctx: Ctx, r: RoomRow): void {
  const now = nowMicros(ctx);
  const started: RoomRow = { ...r, state: ROOM_PLAYING, startedAtMicros: now, endsAtMicros: now + BigInt(r.roundSec) * SEC };
  ctx.db.room.id.update(started);
  refreshListing(ctx, r.id);

  // The map's markers say what is on it; health and shields then pick their own spot.
  for (const pk of [...ctx.db.pickup.roomId.filter(r.id)]) ctx.db.pickup.id.delete(pk.id);
  for (const m of mapOf(started).pickups) {
    const at = movesAround(m.kind) ? freshSpot(ctx, started, mapOf(started).spots) : m;
    ctx.db.pickup.insert({ id: 0n, roomId: r.id, kind: m.kind, tx: at.tx, ty: at.ty, availableAtMicros: 0n, content: 0 });
  }

  // Reset stats and spawn everyone at distinct points. Team match: red starts on the left half
  // of the map, blue on the right.
  const spawns = mapOf(started).spawns;
  const order = shuffledSpawnOrder(spawns.length, () => ctx.random());
  const left = order.filter((i) => spawnWorldPos(spawns[i]).x < MAP_W / 2);
  const right = order.filter((i) => spawnWorldPos(spawns[i]).x >= MAP_W / 2);
  let li = 0, ri = 0, ai = 0, bi = 0;
  for (const p of roomPlayers(ctx, r.id)) {
    const reset: PlayerRow = { ...p, kills: 0, deaths: 0, score: 0, streak: 0 };
    // A player mid-reconnect deploys when they return.
    if (!p.connected) {
      ctx.db.player.identity.update(reset);
      continue;
    }
    const base = baseOf(started, p);
    if (base) {
      spawnAt(ctx, started, reset, base.spawns[bi++ % base.spawns.length]);
      continue;
    }
    let idx: number;
    if (r.teams && p.team === C.TEAM_RED) idx = left[li++ % left.length];
    else if (r.teams && p.team === C.TEAM_BLUE) idx = right[ri++ % right.length];
    else idx = order[ai++ % order.length];
    spawnAt(ctx, started, reset, spawns[idx]);
  }
  ctx.db.roundEndJob.insert({ scheduledId: 0n, scheduledAt: atMicros(started.endsAtMicros), roomId: r.id, roundNo: started.roundNo });
  for (const f of [...ctx.db.flag.roomId.filter(r.id)]) ctx.db.flag.id.delete(f.id);
  if (started.match.objective === C.OBJECTIVE_FLAG) {
    for (const team of [C.TEAM_RED, C.TEAM_BLUE]) {
      const home = spawnWorldPos(mapOf(started).bases[team - 1].flag);
      ctx.db.flag.insert({ id: 0n, roomId: r.id, team, state: C.FLAG_HOME, carrier: undefined, x: home.x, y: home.y, returnAtMicros: 0n, caps: 0 });
    }
  }
  ctx.db.hill.roomId.delete(r.id);
  if (started.match.objective === C.OBJECTIVE_HILL) {
    const idx = ctx.random.integerInRange(0, mapOf(started).hills.length - 1);
    ctx.db.hill.insert({ roomId: r.id, idx, state: C.HILL_EMPTY, holder: undefined, team: C.TEAM_NONE, movesAtMicros: now + hillMoveMicros(started) });
    ctx.db.hillJob.insert({ scheduledId: 0n, scheduledAt: atMicros(now + SEC), roomId: r.id, roundNo: started.roundNo });
  }
  if (started.match.airdrops && started.rules.pickups && pickupActive(started.mode, PICKUP_DROP)) {
    const first = started.dev ? C.AIRDROP_FIRST_DEV_SEC : secondsIn(ctx, C.AIRDROP_FIRST_SEC);
    ctx.db.airdropJob.insert({ scheduledId: 0n, scheduledAt: atMicros(now + secToMicros(first)), roomId: r.id, roundNo: started.roundNo, lastTx: 0, lastTy: 0 });
  }
}

export const choosePrimary = spacetimedb.reducer({ weapon: t.u8() }, (ctx, { weapon }) => {
  const { p, r } = requireMember(ctx);
  if (!isPrimary(weapon)) throw new SenderError('Not a primary weapon');
  // Allowed weapons follow `primary`, so changing it mid-life would be an instant swap to a gun
  // the player never spawned with, carrying the old gun's magazine. Right after spawning, before
  // the first shot, a late pick still counts: the player gets the new gun fully loaded.
  if (r.state === ROOM_PLAYING && p.alive) {
    if (!justSpawned(ctx, p)) throw new SenderError('Pick your primary while respawning');
    const gun = effectivePrimary(r.mode, weapon);
    const next = { ...p, primary: weapon, weapon: defaultWeapon(r.mode, weapon), mag: primaryMag(gun), reserve: primaryReserve(gun), reloadUntilMicros: 0n };
    ctx.db.player.identity.update(next);
    const ps = ctx.db.pstate.identity.find(p.identity);
    if (ps) ctx.db.pstate.identity.update({ ...ps, weapon: next.weapon });
    return;
  }
  ctx.db.player.identity.update({ ...p, primary: weapon });
});

/** Still inside spawn protection, which the first shot ends: a fresh life nobody has used yet. */
function justSpawned(ctx: Ctx, p: PlayerRow): boolean {
  return p.alive && p.power === 0 && isProtected(p, nowMicros(ctx));
}

/** One grenade type per life, for the same reason as the gun: pick it while waiting to deploy. */
export const chooseGrenade = spacetimedb.reducer({ kind: t.u8() }, (ctx, { kind }) => {
  const { p, r } = requireMember(ctx);
  if (!isCarriedNade(kind)) throw new SenderError('Unknown grenade');
  if (r.state === ROOM_PLAYING && p.alive && !justSpawned(ctx, p)) throw new SenderError('Pick your grenade while respawning');
  ctx.db.player.identity.update({ ...p, nade: kind });
});

/**
 * Broadcast a short emote. Alive players emote above themselves (clients keep it following);
 * dead players emote at their death spot, where their camera is waiting.
 */
export const emote = spacetimedb.reducer({ emote: t.u8() }, (ctx, { emote: which }) => {
  const { p, r } = requireMember(ctx);
  if (r.state !== ROOM_PLAYING) throw new SenderError('Emotes are for the match');
  if (which >= C.EMOTES.length) throw new SenderError('Unknown emote');
  const level = C.levelOf(profileFor(ctx, ctx.sender)?.xp ?? 0);
  if (level < C.STICKER_LEVELS[which]) throw new SenderError(`Reach level ${C.STICKER_LEVELS[which]} to unlock that sticker`);
  const now = nowMicros(ctx);
  const last = ctx.db.emoteLog.identity.find(ctx.sender);
  if (last && now - last.lastMicros < secToMicros(C.EMOTE_COOLDOWN_SEC)) return;
  if (last) ctx.db.emoteLog.identity.update({ ...last, lastMicros: now });
  else ctx.db.emoteLog.insert({ identity: ctx.sender, lastMicros: now });

  const ps = ctx.db.pstate.identity.find(ctx.sender);
  const meta = ctx.db.pmeta.identity.find(ctx.sender);
  const centre = p.alive
    ? ps ? { x: ps.x, y: ps.y - C.PLAYER_H / 2 } : { x: p.cx, y: p.cy }
    : meta?.hasDeath
      ? { x: meta.deathX, y: meta.deathY - C.PLAYER_H / 2 }
      : ps ? { x: ps.x, y: ps.y - C.PLAYER_H / 2 } : { x: p.cx, y: p.cy };
  ctx.db.emoteEv.insert({ roomId: r.id, identity: p.identity, emote: which, x: centre.x, y: centre.y });
});

/** Clock-sync ping. The client also reports its last measured round trip, which everyone can see. */
export const ping = spacetimedb.reducer({ clientMs: t.f64(), rttMs: t.u16() }, (ctx, { clientMs, rttMs }) => {
  if (!Number.isFinite(clientMs)) return;
  // Pings are cheap but they write an event row; a modified client must not be able to flood them.
  if (!throttleOk(ctx, 'ping', BigInt(C.PING_MIN_GAP_MS) * 1000n)) return;
  ctx.db.pongEv.insert({ to: ctx.sender, clientMs, serverMicros: nowMicros(ctx) });
  const p = ctx.db.player.identity.find(ctx.sender);
  if (p && rttMs > 0 && Math.abs(p.pingMs - rttMs) >= 3) ctx.db.player.identity.update({ ...p, pingMs: Math.min(rttMs, 9999) });
});

/** Test-only: move yourself. Only dev rooms (created with ?dev=1) accept it. */
export const devTeleport = spacetimedb.reducer({ x: t.f32(), y: t.f32() }, (ctx, { x, y }) => {
  const { p, r } = requireMember(ctx);
  if (!r.dev) throw new SenderError('Teleport is only allowed in dev rooms');
  if (!p.alive) throw new SenderError('Dead players cannot teleport');
  if (!isValidPosition(mapOf(r), x, y)) throw new SenderError('Invalid position');
  const now = nowMicros(ctx);
  const ps = ctx.db.pstate.identity.find(ctx.sender);
  if (ps) ctx.db.pstate.identity.update({ ...ps, x, y, vx: 0, vy: 0, serverMicros: now, sentMs: nowMs(ctx) });
  const meta = ctx.db.pmeta.identity.find(ctx.sender);
  if (meta) ctx.db.pmeta.identity.update(resetMotion(meta, x, y, now));
  // A correction makes the owning client snap its local simulation to (cx, cy).
  ctx.db.player.identity.update({ ...p, correction: p.correction + 1, cx: x, cy: y });
});

/** Test-only: put an airdrop weapon in your hands. Only dev rooms accept it. */
export const devPower = spacetimedb.reducer({ weapon: t.u8() }, (ctx, { weapon }) => {
  const { p, r } = requireMember(ctx);
  if (!r.dev) throw new SenderError('Only dev rooms hand out weapons');
  if (!p.alive || !isPower(weapon)) throw new SenderError('Not now');
  ctx.db.player.identity.update({ ...p, power: WEAPONS[weapon].mag, powerWeapon: weapon, weapon, reloadUntilMicros: 0n });
});

// ============================================================================
// sync: the 20 Hz movement-and-actions call
// ============================================================================

/**
 * One claimed target per shot. `angle` is the (average) direction of the rays that hit it;
 * `viewMs` is the time (sender's estimate of server time) of the target position the shooter
 * saw on screen, used for lag compensation.
 */
const HitClaim = t.object('HitClaim', { target: t.identity(), pellets: t.u8(), angle: t.f32(), viewMs: t.f64() });
const ShotIn = t.object('ShotIn', {
  weapon: t.u8(),
  ox: t.f32(),
  oy: t.f32(),
  angle: t.f32(),
  /** Tracer end points [x1, y1, x2, y2, ...] for other clients' visuals. */
  ends: t.array(t.f32()),
  hits: t.array(HitClaim),
});
type ShotRow = Infer<typeof ShotIn>;

/** Reject NaN/Infinity and absurd arrays before any of it reaches physics or a broadcast table. */
function finiteShot(s: ShotRow): boolean {
  if (!Number.isFinite(s.ox) || !Number.isFinite(s.oy) || !Number.isFinite(s.angle)) return false;
  if (s.ends.length > MAX_ENDS_FLOATS || s.ends.length % 2 !== 0) return false;
  if (s.hits.length > MAX_HITS_PER_SHOT) return false;
  for (const n of s.ends) if (!Number.isFinite(n)) return false;
  for (const h of s.hits) if (!Number.isFinite(h.angle) || !Number.isFinite(h.viewMs)) return false;
  return true;
}

const MAX_SHOTS_PER_SYNC = 4;
/** There can be at most MAX_PLAYERS - 1 targets; more claims than that are not honest. */
const MAX_HITS_PER_SHOT = C.MAX_PLAYERS;
/** Tracer end points relayed to the room: two floats per shotgun pellet. */
const MAX_TRACER_FLOATS = 20;
/** Upper bound on the untrusted tracer array before it is parsed or relayed. */
const MAX_ENDS_FLOATS = 42;
/** Fire-rate "burst allowance": a token bucket that forgives shots bundled into one sync. */
const FIRE_BURST_MICROS = 200_000n;
/** Below this gap a sync is treated as a duplicate burst and its movement is not applied. */
const FLOOD_GAP_MICROS = 8_000n;

export const sync = spacetimedb.reducer(
  {
    seq: t.u32(),
    life: t.u32(),
    corr: t.u32(),
    /** When this state was simulated: the client's estimate of server time (ms). */
    t: t.f64(),
    x: t.f32(),
    y: t.f32(),
    vx: t.f32(),
    vy: t.f32(),
    aim: t.f32(),
    flags: t.u8(),
    weapon: t.u8(),
    shots: t.array(ShotIn),
    melee: t.option(t.f32()),
    throwG: t.option(t.f32()),
    reload: t.bool(),
  },
  (ctx, a) => {
    // ---- 1. Ignore calls from outside a playing room, from the dead, or from an old life ----
    const me = ctx.db.player.identity.find(ctx.sender);
    if (!me || !me.alive || a.life !== me.lifeId) return;
    const r = ctx.db.room.id.find(me.roomId);
    if (!r || r.state !== ROOM_PLAYING) return;
    const ps = ctx.db.pstate.identity.find(ctx.sender);
    const meta0 = ctx.db.pmeta.identity.find(ctx.sender);
    if (!ps || !meta0) return;
    const now = nowMicros(ctx);
    const p: PlayerRow = { ...me };
    const meta: MetaRow = { ...meta0, lastFire: [...meta0.lastFire], histT: [...meta0.histT], histX: [...meta0.histX], histY: [...meta0.histY] };
    const fmul = frenzyMul(r, now);

    // ---- 1b. Untrusted numbers must be finite (NaN would poison pstate, events and grenades) ----
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(a.vx) || !Number.isFinite(a.vy) || !Number.isFinite(a.aim)) {
      return rejected(ctx, r, 'sync: non-finite movement');
    }
    if (a.melee !== undefined && !Number.isFinite(a.melee)) return rejected(ctx, r, 'sync: non-finite melee angle');
    if (a.throwG !== undefined && !Number.isFinite(a.throwG)) return rejected(ctx, r, 'sync: non-finite throw angle');
    for (const s of a.shots) if (!finiteShot(s)) return rejected(ctx, r, 'sync: malformed shot');
    // Replays and late packets: only a packet newer than the last accepted one may act.
    if (isStaleSeq(a.seq, ps.seq)) return rejected(ctx, r, 'sync: stale sequence');

    // ---- 2. Movement check, on the CLIENT's timeline ----
    // Packets bunch up on real networks (two syncs sent 50 ms apart can arrive 5 ms apart), so
    // the time between two positions is measured with the client's own timestamps. To stop a
    // client from claiming extra time (a speed hack), the total extra time it may claim over
    // the server's own clock is capped (time debt, 350 ms).
    // `corr` must match the server's correction counter: until the client has snapped back,
    // its positions are stale.
    let pos = { x: ps.x, y: ps.y };
    const start = pos;
    let moved: { t0: number; t1: number } | null = null;
    const gap = now - meta.lastSyncMicros;
    if (gap >= FLOOD_GAP_MICROS && a.corr === p.correction && Number.isFinite(a.t)) {
      meta.lastSyncMicros = now;
      const serverDt = Math.min(Number(now - ps.serverMicros) / 1e6, C.MOVE_MAX_DT_SEC);
      let clientDt = meta.lastClientMs > 0 ? (a.t - meta.lastClientMs) / 1000 : serverDt;
      clientDt = Math.max(0, Math.min(clientDt, C.MOVE_MAX_DT_SEC));
      let debt = meta.timeDebtMs / 1000 + (clientDt - serverDt);
      const maxDebt = C.TIME_DEBT_MAX_MS / 1000;
      if (debt > maxDebt) {
        rejected(ctx, r, 'time: client clock running ahead');
        clientDt = Math.max(0, clientDt - (debt - maxDebt));
        debt = maxDebt;
      }
      debt = Math.max(-1, debt);
      const dt = Math.max(clientDt, Math.min(serverDt, clientDt + 0.1));
      const credit: MoveCredit = { x: meta.creditX, up: meta.creditUp, boost: meta.boost };
      // Recoil moves the client in the same packet that reports it. The knife lunge needs no
      // allowance: it never takes a body past lunge speed, which is slower than running.
      for (const s of a.shots.slice(0, MAX_SHOTS_PER_SYNC)) {
        const w = WEAPONS[s.weapon];
        if (w && (s.weapon === p.weapon || s.weapon === a.weapon) && w.recoil > 0 && fireRateOk(meta.lastFire[s.weapon] ?? 0n, now, w.rate)) addBoost(credit, w.recoil);
      }
      const runMul = r.mode === C.MODE_BLADES ? C.BLADES_RUN_MUL : 1;
      let legal = validateMove(mapOf(r), pos, { x: a.x, y: a.y }, dt) && spendMove(credit, a.x - pos.x, a.y - pos.y, dt, runMul);
      // Jetpack offline: nothing but a jump (or a blast) can lift this player.
      if (legal && p.empUntilMicros > now) {
        const enforced = now >= p.empUntilMicros - secToMicros(C.EMP_SEC - C.EMP_GRACE_SEC);
        const rise = enforced ? spendRise(meta.empRise, a.y - pos.y, isStandingOn(mapOf(r), a.x, a.y)) : C.EMP_RISE_PX;
        if (rise < 0 && credit.boost <= 0) legal = false;
        else meta.empRise = Math.max(0, rise);
      }
      meta.creditX = credit.x;
      meta.creditUp = credit.up;
      meta.boost = credit.boost;
      if (legal) {
        meta.prevX = ps.x;
        meta.prevY = ps.y;
        meta.prevMicros = ps.serverMicros;
        const lastClient = meta.lastClientMs;
        meta.lastClientMs = a.t;
        meta.timeDebtMs = debt * 1000;
        // The client's timestamp may not be far from the server's clock.
        const sentMs = Math.min(Math.max(a.t, Number(now) / 1000 - 1500), Number(now) / 1000 + 150);
        meta.histT.push(sentMs);
        meta.histX.push(a.x);
        meta.histY.push(a.y);
        if (meta.histT.length > C.HISTORY_LEN) {
          meta.histT.shift();
          meta.histX.shift();
          meta.histY.shift();
        }
        pos = { x: a.x, y: a.y };
        moved = { t0: lastClient > 0 ? lastClient : sentMs - C.SYNC_INTERVAL_MS, t1: sentMs };
        const reloading = p.reloadUntilMicros > 0n ? C.FLAG_RELOADING : 0;
        ctx.db.pstate.identity.update({
          ...ps,
          x: a.x,
          y: a.y,
          ...clampVel(a.vx, a.vy),
          aim: a.aim,
          flags: (a.flags & ~C.FLAG_RELOADING) | reloading,
          weapon: p.weapon,
          seq: a.seq,
          serverMicros: now,
          sentMs,
        });
      } else {
        // Rejected: tell the client to snap back to the last accepted position.
        rejected(ctx, r, `move to (${a.x.toFixed(0)},${a.y.toFixed(0)}) from (${ps.x.toFixed(0)},${ps.y.toFixed(0)}) in ${dt.toFixed(3)} s`);
        p.correction += 1;
        p.cx = ps.x;
        p.cy = ps.y;
      }
    }

    // ---- 3. Finish a pending reload ----
    if (p.reloadUntilMicros > 0n && now >= p.reloadUntilMicros) finishReload(p);

    // ---- 4. Acid hazard ----
    const hazardDt = Math.min(Number(now - meta.lastHazardMicros) / 1e6, C.SYNC_MAX_DT_SEC);
    meta.lastHazardMicros = now;
    const inPit = r.rules.acid && boxTouchesTile(mapOf(r), pos.x - C.PLAYER_W / 2, pos.y - C.PLAYER_H, pos.x + C.PLAYER_W / 2, pos.y, T_ACID);
    if (inPit || pos.y > acidLine(r, now)) {
      applyDamage(ctx, p, C.ACID_DPS * hazardDt, p.identity, C.CAUSE_ACID);
      // `meta` is written back at the end of this reducer, so it must carry the death spot too.
      if (!p.alive) {
        meta.hasDeath = true;
        meta.deathX = pos.x;
        meta.deathY = pos.y;
      }
    }

    // ---- 5. Pickups ----
    if (p.alive) collectPickups(ctx, r, p, pos, now);

    // ---- 6. Actions: weapon switch, reload, shots, melee, throw ----
    if (p.alive) {
      const allowed = allowedWeapons(r.mode, p.primary, p.power, p.powerWeapon);
      if (a.weapon !== p.weapon && allowed.includes(a.weapon)) {
        p.weapon = a.weapon;
        p.reloadUntilMicros = 0n; // switching cancels a reload
      }
      if (a.reload && !r.rules.infiniteAmmo) startReload(p, now);
      for (const shot of a.shots.slice(0, MAX_SHOTS_PER_SYNC)) {
        if (!p.alive) break;
        handleShot(ctx, r, p, meta, pos, shot, now, fmul, me.weapon);
      }
      if (a.melee !== undefined && p.alive) handleMelee(ctx, r, p, meta, pos, a.melee, now, fmul);
      if (a.throwG !== undefined && p.alive) handleThrow(ctx, r, p, meta, pos, ps, a.throwG, now);
    }

    ctx.db.player.identity.update(p);
    ctx.db.pmeta.identity.update(meta);
    // Last, because a blast writes player rows and the copies above must not overwrite it.
    if (moved && p.alive) {
      checkImpacts(ctx, r, p.identity, start, pos, moved.t0, moved.t1);
      checkFlags(ctx, r, p.identity, start, pos);
    }
    checkDuelWin(ctx, r.id);
  },
);

/**
 * Impact grenades burst on the first body they touch. Bodies are only known from each player's own
 * packets, so each packet checks the stretch of flight it covers, on the sender's timeline: if the
 * grenade reached you on your screen, it hit you. Grenades that cannot hurt you pass through.
 */
function checkImpacts(ctx: Ctx, r: RoomRow, identity: Identity, from: Point, to: Point, t0: number, t1: number): void {
  for (const g of [...ctx.db.grenade.roomId.filter(r.id)]) {
    if (!burstsOnContact(g.kind)) continue;
    const p = ctx.db.player.identity.find(identity);
    if (!p || !p.alive || isProtected(p, nowMicros(ctx))) return;
    const thrown = Number(g.thrownMicros) / 1000;
    if (g.owner.isEqual(identity) && t1 - thrown < C.IMPACT_ARM_MS) continue;
    const owner = ctx.db.player.identity.find(g.owner);
    if (owner && !canHurt(r, owner, p)) continue;
    const hit = bodyContact(mapOf(r), { ...g, drag: flightDrag(g.kind) }, fuseTicks(g.fuseMs), from, to, t0 - thrown, t1 - thrown);
    if (!hit) continue;
    for (const job of [...ctx.db.detonateJob.grenadeId.filter(g.id)]) ctx.db.detonateJob.scheduledId.delete(job.scheduledId);
    ctx.db.grenade.id.delete(g.id);
    explode(ctx, r, g, hit.x, hit.y, identity);
  }
}

/** Did a body moving from `a` to `b` come within reach of a spot on the ground? */
function reached(a: Point, b: Point, spot: Point, reachX: number, reachUp: number): boolean {
  for (const k of [0, 0.5, 1]) {
    const x = a.x + (b.x - a.x) * k;
    const y = a.y + (b.y - a.y) * k;
    if (Math.abs(x - spot.x) <= reachX && y <= spot.y + C.TILE && y >= spot.y - reachUp) return true;
  }
  return false;
}

/**
 * Capture the Flag happens here: touch the enemy flag to pick it up, touch your own dropped flag to
 * send it home, and reach your own stand with the enemy flag to score. Your own flag does not have
 * to be home, which stops two carriers from stalling a round.
 */
function checkFlags(ctx: Ctx, r: RoomRow, identity: Identity, from: Point, to: Point): void {
  if (r.match.objective !== C.OBJECTIVE_FLAG) return;
  const p = ctx.db.player.identity.find(identity);
  if (!p || !p.alive || p.team === C.TEAM_NONE) return;
  const flags = [...ctx.db.flag.roomId.filter(r.id)];
  const mine = flags.find((f) => f.team === p.team);
  const theirs = flags.find((f) => f.team !== p.team);
  if (!mine || !theirs) return;

  if (mine.state === C.FLAG_DROPPED && reached(from, to, mine, C.FLAG_TOUCH_X, C.FLAG_TOUCH_UP)) {
    sendFlagHome(ctx, r, mine);
    ctx.db.player.identity.update({ ...p, score: p.score + C.SCORE_FLAG_RETURN });
    return;
  }
  if (theirs.carrier?.isEqual(identity)) {
    const home = spawnWorldPos(mapOf(r).bases[p.team - 1].flag);
    if (!reached(from, to, home, C.FLAG_BASE_X, C.FLAG_BASE_UP)) return;
    sendFlagHome(ctx, r, theirs);
    const caps = mine.caps + 1;
    ctx.db.flag.id.update({ ...ctx.db.flag.id.find(mine.id)!, caps });
    ctx.db.player.identity.update({ ...p, score: p.score + C.SCORE_FLAG_CAPTURE });
    if (caps >= C.FLAG_CAPS_TO_WIN) finishRound(ctx, ctx.db.room.id.find(r.id)!);
    return;
  }
  if (theirs.state !== C.FLAG_CARRIED && reached(from, to, theirs, C.FLAG_TOUCH_X, C.FLAG_TOUCH_UP)) {
    ctx.db.flag.id.update({ ...theirs, state: C.FLAG_CARRIED, carrier: identity, returnAtMicros: 0n });
    // Carrying the flag ends spawn protection, or a fresh spawn could run it home untouched.
    ctx.db.player.identity.update({ ...p, score: p.score + C.SCORE_FLAG_TAKEN, spawnProtectUntilMicros: 0n });
  }
}

function finishReload(p: PlayerRow): void {
  p.reloadUntilMicros = 0n;
  if (p.weapon === W_PISTOL) {
    p.pistolMag = WEAPONS[W_PISTOL].mag;
  } else if (isPrimary(p.weapon)) {
    const need = WEAPONS[p.weapon].mag - p.mag;
    const take = Math.min(need, p.reserve);
    p.mag += take;
    p.reserve -= take;
  }
}

function startReload(p: PlayerRow, now: bigint): void {
  if (!isGun(p.weapon) || isPower(p.weapon) || p.reloadUntilMicros > 0n) return;
  const w = WEAPONS[p.weapon];
  if (p.weapon === W_PISTOL) {
    if (p.pistolMag >= w.mag) return;
  } else if (p.mag >= w.mag || p.reserve <= 0) {
    return;
  }
  p.reloadUntilMicros = now + secToMicros(w.reloadSec);
}

function collectPickups(ctx: Ctx, r: RoomRow, p: PlayerRow, pos: { x: number; y: number }, now: bigint): void {
  if (!r.rules.pickups) return;
  const left = pos.x - C.PLAYER_W / 2;
  const right = pos.x + C.PLAYER_W / 2;
  const top = pos.y - C.PLAYER_H;
  for (const pk of [...ctx.db.pickup.roomId.filter(r.id)]) {
    if (pk.availableAtMicros !== 0n) continue;
    if (!pickupActive(r.mode, pk.kind, r.rules.infiniteAmmo)) continue;
    const px = pk.tx * C.TILE;
    const py = pk.ty * C.TILE;
    if (right <= px || left >= px + C.PICKUP_SIZE || pos.y <= py || top >= py + C.PICKUP_SIZE) continue;

    // Only consume a pickup that actually helps.
    if (pk.kind === PICKUP_HEALTH) {
      if (p.hp >= r.rules.maxHp) continue;
      p.hp = Math.min(r.rules.maxHp, p.hp + C.HEALTH_PACK_HP);
    } else if (pk.kind === PICKUP_AMMO) {
      const full = primaryReserve(effectivePrimary(r.mode, p.primary));
      if (p.reserve >= full) continue;
      p.reserve = full;
    } else if (pk.kind === PICKUP_GRENADE) {
      if (p.grenades >= C.GRENADE_CRATE_MAX) continue;
      p.grenades += 1;
    } else if (pk.kind === PICKUP_SHIELD) {
      if (p.shield >= C.SHIELD_MAX) continue;
      p.shield = C.SHIELD_MAX;
    } else if (pk.kind === PICKUP_DROP) {
      if (p.power > 0) continue;
      // A one-off: the crate is gone and its weapon goes straight into the player's hands.
      const weapon = isPower(pk.content) ? pk.content : W_RAIL;
      p.power = WEAPONS[weapon].mag;
      p.powerWeapon = weapon;
      p.weapon = weapon;
      p.reloadUntilMicros = 0n;
      ctx.db.pickup.id.delete(pk.id);
      ctx.db.pickupEv.insert({ roomId: r.id, identity: p.identity, kind: pk.kind, pickupId: pk.id, content: weapon });
      continue;
    }
    const at = now + secToMicros(pk.kind === PICKUP_SHIELD ? C.SHIELD_RESPAWN_SEC : C.PICKUP_RESPAWN_SEC);
    ctx.db.pickup.id.update({ ...pk, availableAtMicros: at });
    ctx.db.pickupJob.insert({ scheduledId: 0n, scheduledAt: atMicros(at), pickupId: pk.id, roomId: r.id });
    ctx.db.pickupEv.insert({ roomId: r.id, identity: p.identity, kind: pk.kind, pickupId: pk.id, content: 0 });
  }
}

/**
 * Lag compensation: where could the target have been when the shooter saw it?
 * The shooter tells us the time of the target position it saw (viewMs). We look that time up in
 * the target's recent position history (interpolating between samples), and also accept the
 * neighbouring samples and the current/previous positions, all within LAGCOMP_MAX_MS.
 */
function lagCompPositions(meta: MetaRow | null, ps: PStateRow, viewMs: number, nowMs_: number): Point[] {
  const out: Point[] = [{ x: ps.x, y: ps.y }];
  if (!meta) return out;
  out.push({ x: meta.prevX, y: meta.prevY });
  const view = Math.min(Math.max(viewMs, nowMs_ - C.LAGCOMP_MAX_MS), nowMs_ + 50);
  const T = meta.histT;
  for (let i = 0; i < T.length; i++) {
    if (Math.abs(T[i] - view) <= 120) out.push({ x: meta.histX[i], y: meta.histY[i] });
    if (i + 1 < T.length && T[i] <= view && view <= T[i + 1] && T[i + 1] > T[i]) {
      const f = (view - T[i]) / (T[i + 1] - T[i]);
      out.push({ x: meta.histX[i] + (meta.histX[i + 1] - meta.histX[i]) * f, y: meta.histY[i] + (meta.histY[i + 1] - meta.histY[i]) * f });
    }
  }
  return out;
}

/** Validate one shot (section 6, "favour the shooter within tolerances") and apply its hits. */
function handleShot(ctx: Ctx, r: RoomRow, p: PlayerRow, meta: MetaRow, pos: { x: number; y: number }, shot: ShotRow, now: bigint, fmul: number, heldBefore: number): void {
  const wid = shot.weapon;
  // One packet covers up to 50 ms: a shot fired just before a swap carries the gun held when the
  // packet began, not the one it ends on.
  const held = wid === p.weapon || wid === heldBefore;
  if (!isGun(wid) || !held || !allowedWeapons(r.mode, p.primary, p.power, p.powerWeapon).includes(wid)) return rejected(ctx, r, 'shot: weapon not equipped');
  if (p.reloadUntilMicros > 0n) return rejected(ctx, r, 'shot: reloading');
  const w = WEAPONS[wid];
  if (!fireRateOk(meta.lastFire[wid] ?? 0n, now, w.rate)) return rejected(ctx, r, 'shot: too fast');
  const magLeft = isPower(wid) ? p.power : wid === W_PISTOL ? p.pistolMag : p.mag;
  if (magLeft <= 0 && (isPower(wid) || !r.rules.infiniteAmmo)) return rejected(ctx, r, 'shot: empty');
  // The shot may have been fired before this sync's movement (e.g. shotgun recoil moved the
  // shooter since), so the origin may be near the current OR the previous accepted position.
  if (!shotOriginOk(pos, shot.ox, shot.oy) && !shotOriginOk({ x: meta.prevX, y: meta.prevY }, shot.ox, shot.oy)) return rejected(ctx, r, `shot: origin (${shot.ox.toFixed(0)},${shot.oy.toFixed(0)}) far from (${pos.x.toFixed(0)},${pos.y.toFixed(0)})`);

  // Accepted: spend ammo and advance the fire-rate token bucket. Infinite ammo never covers the
  // railgun: its three shots are the whole point of the crate.
  if (isPower(wid)) p.power -= 1;
  else if (!r.rules.infiniteAmmo) {
    if (wid === W_PISTOL) p.pistolMag -= 1;
    else p.mag -= 1;
  }
  const minGap = secToMicros(C.FIRE_RATE_TOLERANCE / w.rate);
  const floor = now - FIRE_BURST_MICROS;
  const advanced = (meta.lastFire[wid] ?? 0n) + minGap;
  meta.lastFire[wid] = advanced > floor ? advanced : floor;
  p.spawnProtectUntilMicros = 0n; // firing ends spawn protection
  if (wid === W_ROCKET) {
    launchRocket(ctx, r, p, shot, now);
    if (p.power <= 0) p.weapon = defaultWeapon(r.mode, p.primary);
    return;
  }

  const nowMs_ = Number(now) / 1000;
  const seen = new Set<string>();
  // Each pellet stops at one body, so a shot cannot hit more targets than it has pellets.
  // Only the railgun goes through people.
  let pelletsLeft = wid === W_RAIL ? Infinity : w.pellets;
  for (const claim of shot.hits.slice(0, MAX_HITS_PER_SHOT)) {
    if (pelletsLeft <= 0) break;
    const key = claim.target.toHexString();
    if (seen.has(key)) continue;
    seen.add(key);
    if (claim.target.isEqual(p.identity)) continue;
    const target = ctx.db.player.identity.find(claim.target);
    if (!target || target.roomId !== r.id || !target.alive || isProtected(target, now)) continue;
    if (!canHurt(r, p, target)) continue; // teammate with friendly fire off
    const tps = ctx.db.pstate.identity.find(target.identity);
    const tmeta = ctx.db.pmeta.identity.find(target.identity) ?? null;
    if (!tps) continue;
    // Cover wins: some part of the target's CURRENT body must be exposed to the shot.
    if (!canSeeBody(mapOf(r), shot.ox, shot.oy, tps)) { rejected(ctx, r, 'hit claim: target is behind cover now'); continue; }
    // The ray and range are checked against where the shooter saw the target (lag compensation).
    let d = -1;
    for (const at of lagCompPositions(tmeta, tps, claim.viewMs, nowMs_)) {
      d = hitClaimDistance(mapOf(r), w, shot.ox, shot.oy, claim.angle, at);
      if (d >= 0) break;
    }
    if (d < 0) { rejected(ctx, r, 'hit claim: out of range or off the ray'); continue; }
    const pellets = Math.max(1, Math.min(claim.pellets, maxPelletsAt(w, d), pelletsLeft));
    pelletsLeft -= pellets;
    const dmg = pellets * damageAtDistance(w, d) * fmul;
    const res = damageOther(ctx, r, p, target, dmg, wid);
    if (res.killed) creditKill(p, res);
  }
  ctx.db.shotEv.insert({ roomId: r.id, shooter: p.identity, weapon: wid, x0: shot.ox, y0: shot.oy, ends: shot.ends.slice(0, MAX_TRACER_FLOATS) });
  if (isPower(wid) && p.power <= 0) p.weapon = defaultWeapon(r.mode, p.primary);
}

/** A rocket flies straight on and bursts on the first wall (its fuse) or body (checkImpacts). */
function launchRocket(ctx: Ctx, r: RoomRow, p: PlayerRow, shot: ShotRow, now: bigint): void {
  const x0 = Math.fround(shot.ox);
  const y0 = Math.fround(shot.oy);
  const vx0 = Math.fround(Math.cos(shot.angle) * C.ROCKET_SPEED);
  const vy0 = Math.fround(Math.sin(shot.angle) * C.ROCKET_SPEED);
  const fuseMs = ticksToFuseMs(firstTouchTick(mapOf(r), x0, y0, vx0, vy0, fuseTicks(C.ROCKET_MAX_MS), true, flightDrag(NADE_ROCKET)));
  const g = ctx.db.grenade.insert({ id: 0n, roomId: r.id, owner: p.identity, x0, y0, vx0, vy0, thrownMicros: now, fuseMs, zeroG: true, kind: NADE_ROCKET });
  ctx.db.detonateJob.insert({ scheduledId: 0n, scheduledAt: atMicros(now + BigInt(fuseMs) * 1000n), grenadeId: g.id, roomId: r.id });
  ctx.db.shotEv.insert({ roomId: r.id, shooter: p.identity, weapon: W_ROCKET, x0, y0, ends: [] });
}

/** Melee: the server finds targets itself. */
function handleMelee(ctx: Ctx, r: RoomRow, p: PlayerRow, meta: MetaRow, pos: { x: number; y: number }, angle: number, now: bigint, fmul: number): void {
  const knife = WEAPONS[W_KNIFE];
  if (!fireRateOk(meta.lastMeleeMicros, now, knife.rate)) return;
  meta.lastMeleeMicros = now;
  p.spawnProtectUntilMicros = 0n;
  ctx.db.meleeEv.insert({ roomId: r.id, attacker: p.identity, x: pos.x, y: pos.y - C.PLAYER_H / 2, dir: angle });
  const attackerPositions = [pos, { x: meta.prevX, y: meta.prevY }];
  for (const target of roomPlayers(ctx, r.id)) {
    if (target.identity.isEqual(p.identity) || !target.alive || isProtected(target, now) || !canHurt(r, p, target)) continue;
    const tps = ctx.db.pstate.identity.find(target.identity);
    const tmeta = ctx.db.pmeta.identity.find(target.identity);
    if (!tps) continue;
    const targetPositions = [{ x: tps.x, y: tps.y }];
    if (tmeta) targetPositions.push({ x: tmeta.prevX, y: tmeta.prevY });
    const hit = attackerPositions.some((ap) => targetPositions.some((tp) => meleeHits(mapOf(r), ap, angle, tp)));
    if (!hit) continue;
    const res = damageOther(ctx, r, p, target, knife.damage * fmul, W_KNIFE);
    if (res.killed) creditKill(p, res);
  }
}

function handleThrow(ctx: Ctx, r: RoomRow, p: PlayerRow, meta: MetaRow, pos: { x: number; y: number }, ps: PStateRow, angle: number, now: bigint): void {
  if (!canThrow(r.mode)) return;
  const kind = effectiveNade(r.mode, p.nade);
  if (!fireRateOk(meta.lastThrowMicros, now, 1 / nadeCooldownSec(r.mode, kind))) return;
  if (r.mode === C.MODE_ARMS) {
    if (p.grenades <= 0 && !r.rules.infiniteAmmo) return;
  } else {
    const live = [...ctx.db.grenade.owner.filter(p.identity)].length;
    if (live >= C.GRENADE_BOOM_MAX_LIVE) return;
  }
  meta.lastThrowMicros = now;
  if (r.mode === C.MODE_ARMS && !r.rules.infiniteAmmo) p.grenades -= 1;
  p.spawnProtectUntilMicros = 0n;

  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const cx = pos.x;
  const cy = pos.y - C.PLAYER_H / 2;
  let x0 = cx + dx * C.HAND_OFFSET;
  let y0 = cy + dy * C.HAND_OFFSET;
  // Never start a grenade inside a wall: fall back to the player's centre.
  const R = C.GRENADE_RADIUS;
  if (boxTouchesTile(mapOf(r), x0 - R, y0 - R, x0 + R, y0 + R, T_SOLID) || !lineOfSight(mapOf(r), cx, cy, x0, y0)) {
    x0 = cx;
    y0 = cy;
  }
  const v = clampVel(ps.vx, ps.vy);
  const vx0 = dx * C.GRENADE_THROW_SPEED + v.vx * C.GRENADE_INHERIT;
  const vy0 = dy * C.GRENADE_THROW_SPEED + v.vy * C.GRENADE_INHERIT;
  const zeroG = r.rules.floatingGrenades;
  // Touching the map is a pure function of the throw, so an impact grenade just gets a shorter fuse.
  // The flight is computed on the f32 values the row will hold, like every client's copy of it.
  const fuseMs = kind === NADE_IMPACT
    ? ticksToFuseMs(firstTouchTick(mapOf(r), Math.fround(x0), Math.fround(y0), Math.fround(vx0), Math.fround(vy0), fuseTicks(GRENADES[kind].fuseMs), zeroG))
    : GRENADES[kind].fuseMs;
  const g = ctx.db.grenade.insert({ id: 0n, roomId: r.id, owner: p.identity, x0, y0, vx0, vy0, thrownMicros: now, fuseMs, zeroG, kind });
  ctx.db.detonateJob.insert({ scheduledId: 0n, scheduledAt: atMicros(now + BigInt(fuseMs) * 1000n), grenadeId: g.id, roomId: r.id });
}

// ============================================================================
// Scheduled reducers (private: only the scheduler can call them)
// ============================================================================

export const doRespawn = spacetimedb.reducer({ onSchedule: respawnJob }, { job: respawnJob.rowType }, (ctx, { job }) => {
  if (!ctx.senderAuth.isInternal) throw new SenderError('Scheduler only');
  const p = ctx.db.player.identity.find(job.identity);
  if (!p || p.alive || p.lifeId !== job.lifeId || p.roomId !== job.roomId) return;
  const r = ctx.db.room.id.find(p.roomId);
  if (!r || r.state !== ROOM_PLAYING) return;
  respawnPlayer(ctx, r, p);
});

/**
 * Pay out a finished round. Dev rooms can teleport, so they never count. Season points need a
 * human opponent: a room of your own CPU players earns XP but cannot climb the board.
 */
function awardRound(ctx: Ctx, r: RoomRow): void {
  if (r.dev) return;
  const everyone = roomPlayers(ctx, r.id);
  const humans = everyone.filter((p) => !p.isBot && p.connected && p.lifeId > 0);
  if (humans.length === 0) return;
  const contested = humans.length >= 2;
  const top = [...everyone].sort(byStanding)[0];
  const teamScore = (team: number) => everyone.filter((p) => p.team === team).reduce((n, p) => n + p.score, 0);
  const flags = [...ctx.db.flag.roomId.filter(r.id)];
  const capsOf = (team: number) => flags.find((f) => f.team === team)?.caps ?? 0;
  // Flags decide a Capture the Flag round; score only separates a tie.
  const red = teamScore(C.TEAM_RED) + capsOf(C.TEAM_RED) * 1_000_000;
  const blue = teamScore(C.TEAM_BLUE) + capsOf(C.TEAM_BLUE) * 1_000_000;
  const winningTeam = red === blue ? C.TEAM_NONE : red > blue ? C.TEAM_RED : C.TEAM_BLUE;
  const ratingChanges = roundRatings(ctx, r, humans, winningTeam);

  const remote = isMatchServer(ctx);
  for (const p of humans) {
    const won = r.teams ? p.team === winningTeam : p.identity.isEqual(top.identity);
    const key = ownerOf(ctx, p.identity).toHexString();
    const change = ratingChanges.get(key);
    ratingChanges.delete(key);
    const result: RoundResult = { name: p.name, kills: p.kills, deaths: p.deaths, score: p.score, won, contested, change };
    const shown = remote ? reportRound(ctx, p.identity, result) : creditRound(ctx, ownerOf(ctx, p.identity), result);
    if (change !== undefined && shown !== null) {
      const row = ctx.db.player.identity.find(p.identity);
      if (row) ctx.db.player.identity.update({ ...row, rating: shown });
    }
  }
}

interface RoundResult {
  name: string;
  kills: number;
  deaths: number;
  score: number;
  won: boolean;
  /** Another person was in the round, so it counts for the season board. */
  contested: boolean;
  /** Rating change, if the round was rated for this player. */
  change: number | undefined;
}

/** Add one finished round to a profile. Returns the rating others now see. */
function creditRound(ctx: Ctx, owner: Identity, res: RoundResult): number {
  const season = C.seasonOf(nowMs(ctx));
  const gain = C.roundXp(res.kills, res.won) + advanceChallenges(ctx, owner, { kills: res.kills, deaths: res.deaths, score: res.score, won: res.won });
  const old = ctx.db.profile.identity.find(owner);
  const base = rollSeason(ctx, old ?? newProfile(ctx, owner, res.name));
  const rating = res.change === undefined ? base.rating : R.applyChange(base.rating, res.change);
  const next: ProfileRow = withPeak({
    ...base,
    name: res.name,
    xp: base.xp + gain,
    kills: base.kills + res.kills,
    deaths: base.deaths + res.deaths,
    wins: base.wins + (res.won ? 1 : 0),
    rounds: base.rounds + 1,
    bestKills: Math.max(base.bestKills, res.kills),
    season,
    seasonScore: (base.season === season ? base.seasonScore : 0) + (res.contested ? gain : 0),
    lastPlayed: ctx.timestamp,
    rating,
    ratedRounds: base.ratedRounds + (res.change === undefined ? 0 : 1),
  });
  if (old) ctx.db.profile.identity.update(next);
  else ctx.db.profile.insert(next);
  if (res.contested) postToBoard(ctx, next);
  if (res.change !== undefined) postRating(ctx, next);
  return shownRating(next);
}

function newProfile(ctx: Ctx, owner: Identity, name: string): ProfileRow {
  return {
    identity: owner, name, xp: 0, kills: 0, deaths: 0, wins: 0, rounds: 0, bestKills: 0, season: C.seasonOf(nowMs(ctx)), seasonScore: 0,
    lastPlayed: ctx.timestamp, rating: R.RATING_START, ratedRounds: 0, peakRating: R.RATING_START, abandons: 0,
    look: 0, rankSeason: C.seasonOf(nowMs(ctx)), seasonPeak: 0,
  };
}

/** What unlocks care about: the profile plus the best season medal. */
function recordOf(ctx: Ctx, pf: ProfileRow): Record_ {
  let bestMedal = -1;
  for (const tr of ctx.db.trophy.owner.filter(pf.identity)) bestMedal = Math.max(bestMedal, tr.tier);
  return { xp: pf.xp, wins: pf.wins, kills: pf.kills, peakRating: pf.peakRating, ratedRounds: pf.ratedRounds, bestMedal };
}

function lookOf(ctx: Ctx, identity: Identity): number {
  const g = isMatchServer(ctx) ? ctx.db.guest.identity.find(identity) : null;
  if (g) return g.look;
  const pf = ctx.db.profile.identity.find(ownerOf(ctx, identity));
  return pf ? allowedLook(pf.look, recordOf(ctx, pf)) : 0;
}

/**
 * A new month is a new ranked season: the last one's best rank becomes a medal, and the rating
 * eases halfway back to the start so everyone has a climb ahead of them.
 */
function rollSeason(ctx: Ctx, pf: ProfileRow): ProfileRow {
  const season = C.seasonOf(nowMs(ctx));
  if (pf.rankSeason === season) return pf;
  const placed = R.placed(pf.ratedRounds);
  if (pf.rankSeason === 0) return { ...pf, rankSeason: season, seasonPeak: placed ? pf.rating : 0 };
  if (placed && pf.seasonPeak > 0) {
    ctx.db.trophy.insert({ id: 0n, owner: pf.identity, season: pf.rankSeason, tier: R.TIERS.indexOf(R.tierOf(pf.seasonPeak)), rating: Math.round(pf.seasonPeak) });
  }
  const rating = placed ? seasonReset(pf.rating, R.RATING_START) : pf.rating;
  return { ...pf, rankSeason: season, rating, seasonPeak: placed ? rating : 0 };
}

/** The season's high mark, counted once placed. */
function withPeak(pf: ProfileRow): ProfileRow {
  return R.placed(pf.ratedRounds) ? { ...pf, seasonPeak: Math.max(pf.seasonPeak, pf.rating), peakRating: Math.max(pf.peakRating, pf.rating) } : pf;
}

/**
 * Walking out of a rated round counts as a loss to everyone still in it. A few seconds in, or a
 * round with no other person to beat, costs nothing.
 */
function penalizeLeaver(ctx: Ctx, identity: Identity): void {
  const p = ctx.db.player.identity.find(identity);
  if (!p || p.isBot) return;
  const r = ctx.db.room.id.find(p.roomId);
  if (!r || r.dev || r.state !== ROOM_PLAYING) return;
  const now = nowMicros(ctx);
  const joined = p.joinedAt.microsSinceUnixEpoch;
  const from = joined > r.startedAtMicros ? joined : r.startedAtMicros;
  if (now - from < secToMicros(R.LEAVE_GRACE_SEC)) return;
  const owner = ownerOf(ctx, identity);
  const ratingOf = (q: PlayerRow) => profileFor(ctx, q.identity)?.rating ?? R.RATING_START;
  const opponents = roomPlayers(ctx, r.id)
    .filter((q) => !q.isBot && q.connected && !ownerOf(ctx, q.identity).isEqual(owner))
    .filter((q) => !r.teams || q.team !== p.team)
    .map(ratingOf);
  if (opponents.length === 0) return;
  if (isMatchServer(ctx)) {
    const me = profileFor(ctx, identity);
    if (me) reportLeave(ctx, identity, p.name, R.leaverChange(me, opponents));
    return;
  }
  const base = ctx.db.profile.identity.find(owner) ?? newProfile(ctx, owner, p.name);
  creditLeave(ctx, owner, p.name, R.leaverChange(base, opponents));
}

function creditLeave(ctx: Ctx, owner: Identity, name: string, change: number): void {
  const old = ctx.db.profile.identity.find(owner);
  const base = rollSeason(ctx, old ?? newProfile(ctx, owner, name));
  const rating = R.applyChange(base.rating, change);
  const next = withPeak({ ...base, rating, ratedRounds: base.ratedRounds + 1, abandons: base.abandons + 1, lastPlayed: ctx.timestamp });
  if (old) ctx.db.profile.identity.update(next);
  else ctx.db.profile.insert(next);
  postRating(ctx, next);
}

/** Leave the current room of one's own accord (not kicked or suspended). */
function walkOut(ctx: Ctx, identity: Identity): void {
  penalizeLeaver(ctx, identity);
  removePlayer(ctx, identity);
}

/** Higher score first, then more kills, then fewer deaths. */
const byStanding = (a: PlayerRow, b: PlayerRow) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths;

/**
 * Rating changes for a finished round, by owner. It counts only between people who each played
 * at least half of it, and a team round needs people on both sides.
 */
function roundRatings(ctx: Ctx, r: RoomRow, humans: PlayerRow[], winningTeam: number): Map<string, number> {
  const out = new Map<string, number>();
  const now = nowMicros(ctx);
  const length = Number(now - r.startedAtMicros);
  if (length <= 0) return out;
  const owners = new Set<string>();
  const rated = humans.filter((p) => {
    const joined = p.joinedAt.microsSinceUnixEpoch;
    const from = joined > r.startedAtMicros ? joined : r.startedAtMicros;
    const owner = ownerOf(ctx, p.identity).toHexString();
    if (Number(now - from) < length * R.RATED_MIN_SHARE || owners.has(owner)) return false;
    owners.add(owner);
    return true;
  });
  if (rated.length < 2) return out;
  if (r.teams && new Set(rated.map((p) => p.team)).size !== 2) return out;
  const current = rated.map((p) => {
    const pf = profileFor(ctx, p.identity);
    return { rating: pf?.rating ?? R.RATING_START, ratedRounds: pf?.ratedRounds ?? 0 };
  });
  let changes: number[];
  if (r.teams) {
    changes = R.teamChanges(rated.map((p, i) => ({ ...current[i], team: p.team })), winningTeam);
  } else {
    const order = [...rated].sort(byStanding);
    changes = R.ffaChanges(rated.map((p, i) => ({ ...current[i], place: order.findIndex((q) => byStanding(q, p) === 0) })));
  }
  rated.forEach((p, i) => out.set(ownerOf(ctx, p.identity).toHexString(), changes[i]));
  return out;
}

/** Keep the rating board to the highest ratings among placed players. */
function postRating(ctx: Ctx, pr: ProfileRow): void {
  if (!R.placed(pr.ratedRounds)) return;
  for (const row of [...ctx.db.ratingBoard.iter()]) if (row.season !== pr.rankSeason) ctx.db.ratingBoard.identity.delete(row.identity);
  const entry = { identity: pr.identity, name: pr.name, rating: Math.round(pr.rating), ratedRounds: pr.ratedRounds, season: pr.rankSeason };
  if (ctx.db.ratingBoard.identity.find(pr.identity)) ctx.db.ratingBoard.identity.update(entry);
  else ctx.db.ratingBoard.insert(entry);
  const rows = [...ctx.db.ratingBoard.iter()].sort((a, b) => b.rating - a.rating);
  for (const row of rows.slice(R.RATING_BOARD_SIZE)) ctx.db.ratingBoard.identity.delete(row.identity);
}

/** Move today's challenges on by one finished round; returns the XP for any just completed. */
function advanceChallenges(ctx: Ctx, owner: Identity, round: RoundStats): number {
  const day = dayOf(nowMs(ctx));
  const picks = dailyChallenges(day);
  const old = ctx.db.challenge.owner.find(owner);
  const fresh = !old || old.day !== day;
  const progress = fresh ? picks.map(() => 0) : [...old.progress];
  const done = fresh ? picks.map(() => false) : [...old.done];
  let xp = 0;
  picks.forEach((ci, i) => {
    const c = CHALLENGES[ci];
    if (done[i]) return;
    progress[i] = Math.min(c.goal, advance(c, progress[i], round));
    if (progress[i] >= c.goal) {
      done[i] = true;
      xp += c.xp;
    }
  });
  const row = { owner, day, progress, done };
  if (old) ctx.db.challenge.owner.update(row);
  else ctx.db.challenge.insert(row);
  return xp;
}

/**
 * Sent by a player's main browser on connecting. If this key has progress waiting from an old
 * server, it joins this identity's profile, once. The key is then kept for the next move.
 */
export const registerTransfer = spacetimedb.reducer({ key: t.string() }, (ctx, { key }) => {
  if (!/^[0-9a-f]{32}$/.test(key)) throw new SenderError('Invalid transfer key');
  const old = ctx.db.legacyProfile.key.find(key);
  if (old) {
    ctx.db.legacyProfile.key.delete(key);
    const season = C.seasonOf(nowMs(ctx));
    const mine = ctx.db.profile.identity.find(ctx.sender);
    const merged: ProfileRow = {
      identity: ctx.sender,
      name: mine?.name ?? old.name,
      xp: (mine?.xp ?? 0) + old.xp,
      kills: (mine?.kills ?? 0) + old.kills,
      deaths: (mine?.deaths ?? 0) + old.deaths,
      wins: (mine?.wins ?? 0) + old.wins,
      rounds: (mine?.rounds ?? 0) + old.rounds,
      bestKills: Math.max(mine?.bestKills ?? 0, old.bestKills),
      season,
      seasonScore: (mine?.season === season ? mine.seasonScore : 0) + (old.season === season ? old.seasonScore : 0),
      lastPlayed: ctx.timestamp,
      rating: mine?.rating ?? R.RATING_START,
      ratedRounds: mine?.ratedRounds ?? 0,
      peakRating: mine?.peakRating ?? R.RATING_START,
      abandons: mine?.abandons ?? 0,
      look: mine?.look ?? 0,
      rankSeason: mine?.rankSeason ?? 0,
      seasonPeak: mine?.seasonPeak ?? 0,
    };
    if (mine) ctx.db.profile.identity.update(merged);
    else ctx.db.profile.insert(merged);
    if (merged.seasonScore > 0) postToBoard(ctx, merged);
  }
  // Only progress is worth carrying, which also keeps drive-by visitors out of the table.
  if (!ctx.db.profile.identity.find(ctx.sender) || ctx.db.transferKey.identity.find(ctx.sender) || ctx.db.transferKey.key.find(key)) return;
  ctx.db.transferKey.insert({ identity: ctx.sender, key });
});

/** Keep the season board to the top scores of the current season. */
function postToBoard(ctx: Ctx, pr: ProfileRow): void {
  for (const row of [...ctx.db.seasonBoard.iter()]) if (row.season !== pr.season) ctx.db.seasonBoard.identity.delete(row.identity);
  const entry = { identity: pr.identity, name: pr.name, level: C.levelOf(pr.xp), season: pr.season, score: pr.seasonScore };
  if (ctx.db.seasonBoard.identity.find(pr.identity)) ctx.db.seasonBoard.identity.update(entry);
  else ctx.db.seasonBoard.insert(entry);
  const rows = [...ctx.db.seasonBoard.iter()].sort((a, b) => b.score - a.score);
  for (const row of rows.slice(C.SEASON_BOARD_SIZE)) ctx.db.seasonBoard.identity.delete(row.identity);
}

export const endRound = spacetimedb.reducer({ onSchedule: roundEndJob }, { job: roundEndJob.rowType }, (ctx, { job }) => {
  if (!ctx.senderAuth.isInternal) throw new SenderError('Scheduler only');
  const r = ctx.db.room.id.find(job.roomId);
  if (r && r.roundNo === job.roundNo && r.state === ROOM_PLAYING) finishRound(ctx, r);
});

/** The round is over: time ran out, or a team made its last capture. */
function finishRound(ctx: Ctx, r: RoomRow): void {
  // Show the results for a few seconds, then everyone returns to the lobby automatically.
  const lobbyAt = nowMicros(ctx) + secToMicros(C.LOBBY_RETURN_SEC);
  ctx.db.room.id.update({ ...r, state: ROOM_ENDED, lobbyAtMicros: lobbyAt });
  awardRound(ctx, r);
  ctx.db.lobbyJob.insert({ scheduledId: 0n, scheduledAt: atMicros(lobbyAt), roomId: r.id, roundNo: r.roundNo });
  clearRoomJobs(ctx, r.id, false);
  // Stats stay for the leaderboard; mark everyone dead so nobody keeps playing.
  for (const p of roomPlayers(ctx, r.id)) {
    ctx.db.player.identity.update({ ...p, alive: false, respawnAtMicros: 0n, reloadUntilMicros: 0n });
  }
  refreshListing(ctx, r.id);
}

export const enforceBan = spacetimedb.reducer({ onSchedule: banJob }, { job: banJob.rowType }, (ctx, { job }) => {
  if (!ctx.senderAuth.isInternal) throw new SenderError('Scheduler only');
  const b = ctx.db.ban.identity.find(job.identity);
  const p = ctx.db.player.identity.find(job.identity);
  if (!b || !p) return;
  const r = ctx.db.room.id.find(p.roomId);
  removePlayer(ctx, job.identity);
  ctx.db.kickEv.insert({ to: job.identity, roomCode: r?.code ?? '', reason: banText(Number(b.untilMicros) / 1000, Number(nowMicros(ctx)) / 1000) });
});

export const returnToLobby = spacetimedb.reducer({ onSchedule: lobbyJob }, { job: lobbyJob.rowType }, (ctx, { job }) => {
  if (!ctx.senderAuth.isInternal) throw new SenderError('Scheduler only');
  const r = ctx.db.room.id.find(job.roomId);
  if (!r || r.roundNo !== job.roundNo || r.state !== ROOM_ENDED) return;
  if (r.quick || r.duel) prepareRound(ctx, r);
  else toLobby(ctx, r);
});

/** Drop a crate on a random landing point (one at a time), then schedule the next. */
export const airdrop = spacetimedb.reducer({ onSchedule: airdropJob }, { job: airdropJob.rowType }, (ctx, { job }) => {
  if (!ctx.senderAuth.isInternal) throw new SenderError('Scheduler only');
  const r = ctx.db.room.id.find(job.roomId);
  if (!r || r.roundNo !== job.roundNo || r.state !== ROOM_PLAYING) return;
  const now = nowMicros(ctx);
  let landed = { tx: job.lastTx, ty: job.lastTy };
  if (![...ctx.db.pickup.roomId.filter(r.id)].some((pk) => pk.kind === PICKUP_DROP)) {
    const spot = freshSpot(ctx, r, mapOf(r).drops, undefined, job.lastTx || job.lastTy ? landed : undefined);
    landed = spot;
    const landAt = now + secToMicros(C.AIRDROP_FALL_SEC);
    const options = powerOptions(r.mode);
    const content = options[ctx.random.integerInRange(0, options.length - 1)];
    const pk = ctx.db.pickup.insert({ id: 0n, roomId: r.id, kind: PICKUP_DROP, tx: spot.tx, ty: spot.ty, availableAtMicros: landAt, content });
    ctx.db.pickupJob.insert({ scheduledId: 0n, scheduledAt: atMicros(landAt), pickupId: pk.id, roomId: r.id });
    ctx.db.noticeEv.insert({ roomId: r.id, kind: content === W_ROCKET ? C.NOTICE_AIRDROP_ROCKET : C.NOTICE_AIRDROP, x: spot.tx * C.TILE, y: spot.ty * C.TILE });
  }
  ctx.db.airdropJob.insert({ scheduledId: 0n, scheduledAt: atMicros(now + secToMicros(secondsIn(ctx, C.AIRDROP_EVERY_SEC))), roomId: r.id, roundNo: r.roundNo, lastTx: landed.tx, lastTy: landed.ty });
});

/** Once a second during a King of the Hill round: score whoever holds the zone, move it on time. */
export const hillTick = spacetimedb.reducer({ onSchedule: hillJob }, { job: hillJob.rowType }, (ctx, { job }) => {
  if (!ctx.senderAuth.isInternal) throw new SenderError('Scheduler only');
  const r = ctx.db.room.id.find(job.roomId);
  if (!r || r.roundNo !== job.roundNo || r.state !== ROOM_PLAYING) return;
  const h = ctx.db.hill.roomId.find(r.id);
  if (!h) return;
  const now = nowMicros(ctx);
  const next = { ...h };

  // Move on schedule, or early if the acid has reached the zone.
  const surface = acidLine(r, now);
  const zoneBottom = (z: { ty: number; th: number }) => (z.ty + z.th) * C.TILE;
  if (now >= h.movesAtMicros || zoneBottom(mapOf(r).hills[h.idx]) > surface) {
    const options = mapOf(r).hills.map((z, i) => ({ z, i })).filter(({ z, i }) => i !== h.idx && zoneBottom(z) <= surface);
    if (options.length > 0) {
      const pick = options[ctx.random.integerInRange(0, options.length - 1)];
      next.idx = pick.i;
      ctx.db.noticeEv.insert({ roomId: r.id, kind: C.NOTICE_HILL_MOVED, x: pick.z.tx * C.TILE, y: pick.z.ty * C.TILE });
    }
    next.movesAtMicros = now + hillMoveMicros(r);
  }

  // Who is standing in it? One player (or one team) scores; two sides contest it.
  const zone = mapOf(r).hills[next.idx];
  const inside: PlayerRow[] = [];
  for (const p of roomPlayers(ctx, r.id)) {
    const c = p.alive ? centreOf(ctx, p.identity) : null;
    if (c && inZone(zone, c.x, c.y)) inside.push(p);
  }
  const held = r.teams ? new Set(inside.map((p) => p.team)).size === 1 : inside.length === 1;
  next.state = inside.length === 0 ? C.HILL_EMPTY : held ? C.HILL_HELD : C.HILL_CONTESTED;
  next.holder = held && !r.teams ? inside[0].identity : undefined;
  next.team = held && r.teams ? inside[0].team : C.TEAM_NONE;
  if (held) for (const p of inside) ctx.db.player.identity.update({ ...p, score: p.score + C.HILL_POINTS_PER_SEC });

  ctx.db.hill.roomId.update(next);
  ctx.db.hillJob.insert({ scheduledId: 0n, scheduledAt: atMicros(now + SEC), roomId: r.id, roundNo: r.roundNo });
});

/** The grace period ran out: the player is not coming back. */
export const dropPlayer = spacetimedb.reducer({ onSchedule: dropJob }, { job: dropJob.rowType }, (ctx, { job }) => {
  if (!ctx.senderAuth.isInternal) throw new SenderError('Scheduler only');
  const p = ctx.db.player.identity.find(job.identity);
  if (p && !p.connected) walkOut(ctx, job.identity);
});

export const detonate = spacetimedb.reducer({ onSchedule: detonateJob }, { job: detonateJob.rowType }, (ctx, { job }) => {
  if (!ctx.senderAuth.isInternal) throw new SenderError('Scheduler only');
  const g = ctx.db.grenade.id.find(job.grenadeId);
  if (!g) return;
  ctx.db.grenade.id.delete(g.id);
  const r = ctx.db.room.id.find(g.roomId);
  if (!r || r.state !== ROOM_PLAYING) return;
  // A body it passed before reaching the wall, which that player's own packets did not report in time.
  const met = burstsOnContact(g.kind) ? firstBodyMet(ctx, r, g) : null;
  if (met) explode(ctx, r, g, met.x, met.y, met.identity);
  else {
    // Re-run the exact client simulation on the stored f32 start values to find the blast point.
    const end = simulateGrenade(mapOf(r), g.x0, g.y0, g.vx0, g.vy0, fuseTicks(g.fuseMs), { x: 0, y: 0, vx: 0, vy: 0 }, g.zeroG, flightDrag(g.kind));
    explode(ctx, r, g, Math.min(Math.max(end.x, 0), MAP_W), Math.min(Math.max(end.y, 0), MAP_H));
  }
  checkDuelWin(ctx, r.id);
});

/** Where a player's feet were at `tMs` (sender's timeline), from their recent positions. */
function feetAt(meta: MetaRow | undefined, ps: PStateRow, tMs: number): Point {
  const T = meta?.histT ?? [];
  if (!meta || T.length === 0 || tMs >= T[T.length - 1]) return { x: ps.x, y: ps.y };
  if (tMs <= T[0]) return { x: meta.histX[0], y: meta.histY[0] };
  for (let i = 0; i + 1 < T.length; i++) {
    if (T[i] <= tMs && tMs <= T[i + 1] && T[i + 1] > T[i]) {
      const f = (tMs - T[i]) / (T[i + 1] - T[i]);
      return { x: meta.histX[i] + (meta.histX[i + 1] - meta.histX[i]) * f, y: meta.histY[i] + (meta.histY[i + 1] - meta.histY[i]) * f };
    }
  }
  return { x: ps.x, y: ps.y };
}

/** Follow a contact grenade's flight and find the first body it touched, if any. */
function firstBodyMet(ctx: Ctx, r: RoomRow, g: GrenadeRow): { x: number; y: number; identity: Identity } | null {
  const now = nowMicros(ctx);
  const owner = ctx.db.player.identity.find(g.owner);
  const bodies = roomPlayers(ctx, r.id)
    .filter((p) => p.alive && !isProtected(p, now) && (!owner || canHurt(r, owner, p)))
    .map((p) => ({ p, ps: ctx.db.pstate.identity.find(p.identity), meta: ctx.db.pmeta.identity.find(p.identity) ?? undefined }))
    .filter((b): b is { p: PlayerRow; ps: PStateRow; meta: MetaRow | undefined } => !!b.ps);
  if (bodies.length === 0) return null;
  const thrown = Number(g.thrownMicros) / 1000;
  const reachX = C.PLAYER_W / 2 + C.GRENADE_RADIUS + C.IMPACT_HIT_PAD;
  const pad = C.GRENADE_RADIUS + C.IMPACT_HIT_PAD;
  const flight = { x: g.x0, y: g.y0, vx: g.vx0, vy: g.vy0 };
  const ticks = fuseTicks(g.fuseMs);
  for (let i = 1; i <= ticks; i++) {
    stepGrenade(mapOf(r), flight, g.zeroG, flightDrag(g.kind));
    const tMs = thrown + (i * 1000) / C.GRENADE_TICK_HZ;
    for (const b of bodies) {
      if (b.p.identity.isEqual(g.owner) && tMs - thrown < C.IMPACT_ARM_MS) continue;
      const at = feetAt(b.meta, b.ps, tMs);
      if (Math.abs(flight.x - at.x) < reachX && flight.y > at.y - C.PLAYER_H - pad && flight.y < at.y + pad) return { x: flight.x, y: flight.y, identity: b.p.identity };
    }
  }
  return null;
}

/** An EMP knocks out every jetpack it can reach, the thrower's too, and hurts nobody. */
function empBlast(ctx: Ctx, r: RoomRow, owner: PlayerRow | null, bx: number, by: number): void {
  const now = nowMicros(ctx);
  for (const target of roomPlayers(ctx, r.id)) {
    if (!target.alive || isProtected(target, now) || (owner && !canHurt(r, owner, target))) continue;
    const c = centreOf(ctx, target.identity);
    if (!c || Math.hypot(c.x - bx, c.y - by) >= C.EMP_BLAST_RADIUS || !lineOfSight(mapOf(r), bx, by, c.x, c.y)) continue;
    ctx.db.player.identity.update({ ...target, empUntilMicros: now + secToMicros(C.EMP_SEC) });
    const meta = ctx.db.pmeta.identity.find(target.identity);
    if (meta) ctx.db.pmeta.identity.update({ ...meta, empRise: C.EMP_RISE_PX });
  }
}

/** Set a grenade off. `struck` is the player an impact grenade hit: they take the full blast. */
function explode(ctx: Ctx, r: RoomRow, g: GrenadeRow, bx: number, by: number, struck?: Identity): void {
  const now = nowMicros(ctx);
  const def = GRENADES[g.kind] ?? GRENADES[0];
  ctx.db.boomEv.insert({ roomId: r.id, owner: g.owner, x: bx, y: by, kind: g.kind });
  const owner = ctx.db.player.identity.find(g.owner);
  if (g.kind === NADE_EMP) return empBlast(ctx, r, owner, bx, by);

  const fmul = frenzyMul(r, now);
  const cause = g.kind === NADE_IMPACT ? C.CAUSE_IMPACT : g.kind === NADE_ROCKET ? C.CAUSE_ROCKET : W_FRAG;
  // Everyone near the blast may be thrown by it, whether or not it can hurt them.
  for (const target of roomPlayers(ctx, r.id)) {
    const c = target.alive ? centreOf(ctx, target.identity) : null;
    const meta = c ? ctx.db.pmeta.identity.find(target.identity) : null;
    if (!c || !meta || Math.hypot(c.x - bx, c.y - by) > def.radius + C.BLAST_BOOST_MARGIN_PX) continue;
    const credit: MoveCredit = { x: meta.creditX, up: meta.creditUp, boost: meta.boost };
    addBoost(credit, C.BLAST_BOOST);
    ctx.db.pmeta.identity.update({ ...meta, boost: credit.boost });
  }
  for (const target of roomPlayers(ctx, r.id)) {
    if (!target.alive || isProtected(target, now)) continue;
    if (owner && !canHurt(r, owner, target)) continue;
    const c = centreOf(ctx, target.identity);
    if (!c) continue;
    const direct = !!struck && target.identity.isEqual(struck);
    const d = direct ? 0 : Math.hypot(c.x - bx, c.y - by);
    if (d >= def.radius || (!direct && !lineOfSight(mapOf(r), bx, by, c.x, c.y))) continue;
    // The cap holds through Frenzy: a grenade never one-shots a full-health pilot. A rocket to
    // the body is the one blast that can.
    let dmg = direct && g.kind === NADE_ROCKET ? C.ROCKET_DIRECT_DAMAGE : Math.min(def.maxDamage, grenadeDamage(def.maxDamage, def.radius, d) * fmul);
    if (g.kind === NADE_ROCKET && target.identity.isEqual(g.owner)) dmg *= C.ROCKET_SELF_MUL;
    if (!owner) {
      // The thrower left the room: the blast still hurts, but nobody gets credit.
      const victim = { ...target };
      applyDamage(ctx, victim, dmg, g.owner, cause);
      ctx.db.player.identity.update(victim);
      continue;
    }
    const res = damageOther(ctx, r, owner, target, dmg, cause);
    if (res.killed && !target.identity.isEqual(g.owner)) {
      const killer = ctx.db.player.identity.find(g.owner);
      if (killer) {
        const k = { ...killer };
        creditKill(k, res);
        ctx.db.player.identity.update(k);
      }
    }
  }
}

/** Nobody picked a dropped flag up in time. */
export const returnFlag = spacetimedb.reducer({ onSchedule: flagJob }, { job: flagJob.rowType }, (ctx, { job }) => {
  if (!ctx.senderAuth.isInternal) throw new SenderError('Scheduler only');
  const f = ctx.db.flag.id.find(job.flagId);
  const r = ctx.db.room.id.find(job.roomId);
  if (f && r && f.state === C.FLAG_DROPPED && f.returnAtMicros === job.returnAtMicros) sendFlagHome(ctx, r, f);
});

export const restorePickup = spacetimedb.reducer({ onSchedule: pickupJob }, { job: pickupJob.rowType }, (ctx, { job }) => {
  if (!ctx.senderAuth.isInternal) throw new SenderError('Scheduler only');
  const pk = ctx.db.pickup.id.find(job.pickupId);
  if (!pk) return;
  const r = ctx.db.room.id.find(pk.roomId);
  const at = r && movesAround(pk.kind) ? freshSpot(ctx, r, mapOf(r).spots, pk.id, pk) : pk;
  ctx.db.pickup.id.update({ ...pk, tx: at.tx, ty: at.ty, availableAtMicros: 0n });
});

// ============================================================================
// Social: quick chat, trails, reports, friends, invites
// ============================================================================

export const quickChat = spacetimedb.reducer({ line: t.u8() }, (ctx, { line }) => {
  const { p, r } = requireMember(ctx);
  if (line >= C.QUICK_CHAT.length) throw new SenderError('Unknown line');
  // Shares the sticker cooldown, so the two together cannot flood the room.
  const now = nowMicros(ctx);
  const last = ctx.db.emoteLog.identity.find(ctx.sender);
  if (last && now - last.lastMicros < secToMicros(C.EMOTE_COOLDOWN_SEC)) return;
  if (last) ctx.db.emoteLog.identity.update({ ...last, lastMicros: now });
  else ctx.db.emoteLog.insert({ identity: ctx.sender, lastMicros: now });
  ctx.db.chatEv.insert({ roomId: r.id, identity: p.identity, line, team: r.teams ? p.team : C.TEAM_NONE });
});

/** Wear these pieces (each must be unlocked). The room sees the change at once. */
export const setLook = spacetimedb.reducer({ look: t.u32() }, (ctx, { look }) => {
  const owner = ownerOf(ctx, ctx.sender);
  const pf = ctx.db.profile.identity.find(owner);
  if (!pf) throw new SenderError('Finish a round first: there is nothing to wear yet');
  if (allowedLook(look, recordOf(ctx, pf)) !== look) throw new SenderError('That piece is still locked');
  if (pf.look !== look) ctx.db.profile.identity.update({ ...pf, look });
  const p = ctx.db.player.identity.find(ctx.sender);
  if (p && p.look !== look) ctx.db.player.identity.update({ ...p, look });
});

/** Called on connecting: settles a ranked season that ended while this player was away. */
export const checkSeason = spacetimedb.reducer({}, (ctx) => {
  const pf = ctx.db.profile.identity.find(ownerOf(ctx, ctx.sender));
  if (!pf) return;
  const next = rollSeason(ctx, pf);
  if (next === pf) return;
  ctx.db.profile.identity.update(next);
  postRating(ctx, next);
});

export const setTrail = spacetimedb.reducer({ trail: t.u8() }, (ctx, { trail }) => {
  const want = C.TRAILS[trail];
  if (!want) throw new SenderError('Unknown trail');
  const level = C.levelOf(profileFor(ctx, ctx.sender)?.xp ?? 0);
  if (level < want.level) throw new SenderError(`Reach level ${want.level} to unlock the ${want.name} trail`);
  const p = ctx.db.player.identity.find(ctx.sender);
  if (p && p.trail !== trail) ctx.db.player.identity.update({ ...p, trail });
});

export const reportPlayer = spacetimedb.reducer({ target: t.identity(), reason: t.u8() }, (ctx, { target, reason }) => {
  if (reason >= C.REPORT_REASONS.length) throw new SenderError('Unknown reason');
  const { p: me, r } = requireMember(ctx);
  const them = ctx.db.player.identity.find(target);
  if (!them || them.roomId !== me.roomId) throw new SenderError('That player is not in your room');
  if (target.isEqual(ctx.sender) || them.isBot) throw new SenderError("You can't report that player");
  if ([...ctx.db.report.reporter.filter(ctx.sender)].some((x) => x.target.isEqual(target) && x.roomId === r.id)) {
    throw new SenderError('You already reported that player');
  }
  if (!cooldownOk(ctx, 'reportMicros', C.REPORT_COOLDOWN_SEC)) throw new SenderError('Slow down: one report at a time');
  ctx.db.report.insert({ id: 0n, reporter: ctx.sender, target, name: them.name, reason, roomId: r.id, roomCode: r.code, atMicros: nowMicros(ctx) });
  // Reports raise the score the anti-cheat watches, but only refused moves and shots suspend.
  const { old, row } = suspicion(ctx, target, C.REPORT_WEIGHT, `report: ${C.REPORT_REASONS[reason]}`);
  row.reports += 1;
  if (old) ctx.db.suspect.identity.update(row);
  else ctx.db.suspect.insert(row);
});

export const addFriend = spacetimedb.reducer({ target: t.identity() }, (ctx, { target }) => {
  const { p: me } = requireMember(ctx);
  const them = ctx.db.player.identity.find(target);
  if (!them || them.roomId !== me.roomId || them.isBot || target.isEqual(ctx.sender)) throw new SenderError('You can add people in your room');
  const owner = ownerOf(ctx, ctx.sender);
  const mine = [...ctx.db.friend.owner.filter(owner)];
  if (mine.some((f) => f.friend.isEqual(target))) return;
  if (mine.length >= C.FRIENDS_MAX) throw new SenderError(`Friends list is full (${C.FRIENDS_MAX})`);
  ctx.db.friend.insert({ id: 0n, owner, friend: target, name: them.name });
});

export const removeFriend = spacetimedb.reducer({ target: t.identity() }, (ctx, { target }) => {
  for (const f of [...ctx.db.friend.owner.filter(ownerOf(ctx, ctx.sender))]) {
    if (f.friend.isEqual(target)) ctx.db.friend.id.delete(f.id);
  }
});

export const invitePlayer = spacetimedb.reducer({ target: t.identity() }, (ctx, { target }) => {
  const { p, r } = requireMember(ctx);
  if (r.quick) throw new SenderError('Quick Play rooms are open to everyone already');
  if (target.isEqual(ctx.sender)) return;
  if (!cooldownOk(ctx, 'inviteMicros', C.INVITE_COOLDOWN_SEC)) throw new SenderError('Slow down: try again in a moment');
  ctx.db.inviteEv.insert({ to: target, from: p.name, roomCode: r.code });
});

// ============================================================================
// Progress codes: the same player on several devices
// ============================================================================

const validLinkCode = (code: string) => code.length === C.LINK_CODE_LEN && [...code].every((ch) => C.LINK_CODE_LETTERS.includes(ch));

/** Set this player's progress code. The browser makes it, so only that browser ever shows it. */
export const setLinkCode = spacetimedb.reducer({ code: t.string() }, (ctx, { code }) => {
  if (!validLinkCode(code)) throw new SenderError('Invalid code');
  const owner = ownerOf(ctx, ctx.sender);
  if (!ctx.db.profile.identity.find(owner)) throw new SenderError('Finish a round first: there is no progress to save yet');
  if (!cooldownOk(ctx, 'linkMicros', C.LINK_COOLDOWN_SEC)) throw new SenderError('Slow down: try again in a moment');
  const taken = ctx.db.linkCode.code.find(code);
  if (taken && !taken.owner.isEqual(owner)) throw new SenderError('Please try again');
  if (ctx.db.linkCode.owner.find(owner)) ctx.db.linkCode.owner.update({ owner, code });
  else ctx.db.linkCode.insert({ owner, code });
});

/**
 * Play with the progress behind a code on this device. Anything this device earned on its own
 * is added to it, so nothing is lost by linking late.
 */
export const useLinkCode = spacetimedb.reducer({ code: t.string() }, (ctx, { code }) => {
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!validLinkCode(clean)) throw new SenderError('That code is not valid');
  if (!cooldownOk(ctx, 'linkMicros', C.LINK_COOLDOWN_SEC)) throw new SenderError('Slow down: try again in a moment');
  const row = ctx.db.linkCode.code.find(clean);
  if (!row) throw new SenderError('No progress has that code');
  const owner = row.owner;
  if (ownerOf(ctx, ctx.sender).isEqual(owner)) return;
  if (owner.isEqual(ctx.sender)) {
    ctx.db.accountLink.identity.delete(ctx.sender);
    return;
  }
  // This device's own progress, if any, joins the owner's.
  const mine = ctx.db.profile.identity.find(ctx.sender);
  const theirs = ctx.db.profile.identity.find(owner);
  if (mine && theirs) {
    const season = C.seasonOf(nowMs(ctx));
    // Two ratings cannot be added up: keep the one with more rounds behind it.
    const rated = mine.ratedRounds > theirs.ratedRounds ? mine : theirs;
    const merged: ProfileRow = {
      ...theirs,
      rating: rated.rating,
      ratedRounds: rated.ratedRounds,
      peakRating: Math.max(theirs.peakRating, mine.peakRating),
      abandons: rated.abandons,
      rankSeason: rated.rankSeason,
      seasonPeak: rated.seasonPeak,
      xp: theirs.xp + mine.xp,
      kills: theirs.kills + mine.kills,
      deaths: theirs.deaths + mine.deaths,
      wins: theirs.wins + mine.wins,
      rounds: theirs.rounds + mine.rounds,
      bestKills: Math.max(theirs.bestKills, mine.bestKills),
      season,
      seasonScore: (theirs.season === season ? theirs.seasonScore : 0) + (mine.season === season ? mine.seasonScore : 0),
    };
    ctx.db.profile.identity.update(merged);
    ctx.db.profile.identity.delete(ctx.sender);
    ctx.db.seasonBoard.identity.delete(ctx.sender);
    ctx.db.ratingBoard.identity.delete(ctx.sender);
    if (merged.seasonScore > 0) postToBoard(ctx, merged);
    postRating(ctx, merged);
  }
  for (const f of [...ctx.db.friend.owner.filter(ctx.sender)]) ctx.db.friend.id.update({ ...f, owner });
  for (const tr of [...ctx.db.trophy.owner.filter(ctx.sender)]) ctx.db.trophy.id.update({ ...tr, owner });
  ctx.db.challenge.owner.delete(ctx.sender);
  ctx.db.linkCode.owner.delete(ctx.sender);
  // Devices that were linked to this one follow it.
  for (const l of [...ctx.db.accountLink.owner.filter(ctx.sender)]) ctx.db.accountLink.identity.update({ ...l, owner });
  if (ctx.db.accountLink.identity.find(ctx.sender)) ctx.db.accountLink.identity.update({ identity: ctx.sender, owner });
  else ctx.db.accountLink.insert({ identity: ctx.sender, owner });
});

/** Stop playing with another device's progress; this device starts fresh. */
export const unlinkDevice = spacetimedb.reducer({}, (ctx) => {
  ctx.db.accountLink.identity.delete(ctx.sender);
});

// ============================================================================
// Regions
// ============================================================================
// Players everywhere keep one progress, on the home server. Other servers (match servers, nearer
// to some players) only host rounds. A player brings a pass, signed by the home server, saying
// who they are there and what they have earned; the match server reports each finished round
// home, where it counts like any other. With no region row a server is simply home to itself.

const PASS_SEC = 15 * 60;

function isMatchServer(ctx: Ctx): boolean {
  return ctx.db.region.id.find(0)?.role === 'match';
}

/** The progress that counts for this player here: their own profile, or what their pass said. */
function profileFor(ctx: Ctx, identity: Identity): ProfileRow | null {
  if (!isMatchServer(ctx)) return ctx.db.profile.identity.find(ownerOf(ctx, identity)) ?? null;
  const g = ctx.db.guest.identity.find(identity);
  if (!g) return null;
  return { ...newProfile(ctx, identity, g.name), xp: g.xp, wins: g.wins, kills: g.kills, rating: g.rating, ratedRounds: g.ratedRounds, peakRating: g.peakRating, look: g.look };
}

function queueOutbox(ctx: Ctx, row: Omit<Infer<typeof outbox.rowType>, 'id'>): void {
  ctx.db.outbox.insert({ ...row, id: 0n });
}

/** Match server: send a finished round home. Returns the rating the room should now show. */
function reportRound(ctx: Ctx, identity: Identity, res: RoundResult): number | null {
  const g = ctx.db.guest.identity.find(identity);
  if (!g) return null;
  queueOutbox(ctx, { owner: g.owner, name: res.name, kills: res.kills, deaths: res.deaths, score: res.score, won: res.won, contested: res.contested, rated: res.change !== undefined, change: res.change ?? 0, abandon: false });
  if (res.change === undefined) return null;
  const next = { ...g, rating: R.applyChange(g.rating, res.change), ratedRounds: g.ratedRounds + 1 };
  next.peakRating = R.placed(next.ratedRounds) ? Math.max(next.peakRating, next.rating) : next.peakRating;
  ctx.db.guest.identity.update(next);
  return R.placed(next.ratedRounds) ? Math.round(next.rating) : 0;
}

function reportLeave(ctx: Ctx, identity: Identity, name: string, change: number): void {
  const g = ctx.db.guest.identity.find(identity);
  if (!g) return;
  queueOutbox(ctx, { owner: g.owner, name, kills: 0, deaths: 0, score: 0, won: false, contested: true, rated: true, change, abandon: true });
  ctx.db.guest.identity.update({ ...g, rating: R.applyChange(g.rating, change), ratedRounds: g.ratedRounds + 1 });
}

/** Home: a pass for the identity this player has on a match server. */
export const requestPass = spacetimedb.reducer({ remote: t.string() }, (ctx, { remote }) => {
  const reg = ctx.db.region.id.find(0);
  if (!reg || reg.role === 'match' || !reg.secret) throw new SenderError('This server does not hand out passes');
  if (!/^[0-9a-f]{64}$/.test(remote)) throw new SenderError('Invalid identity');
  if (!cooldownOk(ctx, 'linkMicros', 1)) throw new SenderError('Slow down: try again in a moment');
  const owner = ownerOf(ctx, ctx.sender);
  const pf = ctx.db.profile.identity.find(owner);
  const payload = JSON.stringify({
    o: owner.toHexString(), r: remote, n: pf?.name ?? '', x: pf?.xp ?? 0, w: pf?.wins ?? 0, k: pf?.kills ?? 0,
    t: pf?.rating ?? R.RATING_START, q: pf?.ratedRounds ?? 0, p: pf?.peakRating ?? R.RATING_START,
    l: pf ? allowedLook(pf.look, recordOf(ctx, pf)) : 0, e: nowMs(ctx) + PASS_SEC * 1000,
  });
  ctx.db.passEv.insert({ to: ctx.sender, pass: `${payload}|${hmacSha256(reg.secret, payload)}` });
});

/** Match server: show the pass from home. Rounds played here then count there. */
export const usePass = spacetimedb.reducer({ pass: t.string() }, (ctx, { pass }) => {
  const reg = ctx.db.region.id.find(0);
  if (!reg || reg.role !== 'match') throw new SenderError('This server keeps its own progress');
  const cut = pass.lastIndexOf('|');
  const payload = pass.slice(0, cut);
  if (cut < 0 || pass.length > 2000 || !sameHex(hmacSha256(reg.secret, payload), pass.slice(cut + 1))) throw new SenderError('That pass is not valid');
  const v = JSON.parse(payload) as { o: string; r: string; n: string; x: number; w: number; k: number; t: number; q: number; p: number; l: number; e: number };
  if (v.r !== ctx.sender.toHexString()) throw new SenderError('That pass belongs to someone else');
  if (v.e < nowMs(ctx)) throw new SenderError('That pass has expired');
  const row = { identity: ctx.sender, owner: v.o, name: v.n, xp: v.x, wins: v.w, kills: v.k, rating: v.t, ratedRounds: v.q, peakRating: v.p, look: v.l };
  if (ctx.db.guest.identity.find(ctx.sender)) ctx.db.guest.identity.update(row);
  else ctx.db.guest.insert(row);
  const p = ctx.db.player.identity.find(ctx.sender);
  if (p) {
    const pf = profileFor(ctx, ctx.sender);
    ctx.db.player.identity.update({ ...p, look: v.l, rating: shownRating(pf), homeId: v.o });
  }
});

/** Home: befriend someone met on a match server, by their home identity. */
export const addFriendById = spacetimedb.reducer({ target: t.string(), name: t.string() }, (ctx, { target, name }) => {
  if (!/^[0-9a-f]{64}$/.test(target)) throw new SenderError('Invalid player');
  const them = Identity.fromString(target);
  const owner = ownerOf(ctx, ctx.sender);
  if (them.isEqual(owner) || them.isEqual(ctx.sender)) return;
  const mine = [...ctx.db.friend.owner.filter(owner)];
  if (mine.some((f) => f.friend.isEqual(them))) return;
  if (mine.length >= C.FRIENDS_MAX) throw new SenderError(`Friends list is full (${C.FRIENDS_MAX})`);
  ctx.db.friend.insert({ id: 0n, owner, friend: them, name: cleanName(name) });
});

/** Home: invite a friend to a room on any server; the code says which. */
export const inviteToRoom = spacetimedb.reducer({ target: t.identity(), code: t.string(), from: t.string() }, (ctx, { target, code, from }) => {
  const wanted = validRoomCode(code);
  if (!wanted) throw new SenderError('Invalid room code');
  if (target.isEqual(ctx.sender)) return;
  if (!cooldownOk(ctx, 'inviteMicros', C.INVITE_COOLDOWN_SEC)) throw new SenderError('Slow down: try again in a moment');
  ctx.db.inviteEv.insert({ to: target, from: cleanName(from), roomCode: wanted });
});

type OutboxRow = Infer<typeof outbox.rowType>;

/** Home: count a round collected from a match server, like one played here. */
function applyResult(ctx: Ctx, a: OutboxRow): void {
  if (!/^[0-9a-f]{64}$/.test(a.owner) || !Number.isFinite(a.change) || Math.abs(a.change) > 100) return;
  const owner = Identity.fromString(a.owner);
  const name = cleanName(a.name);
  if (a.abandon) return creditLeave(ctx, owner, name, a.change);
  creditRound(ctx, owner, { name, kills: Math.min(a.kills, 500), deaths: a.deaths, score: a.score, won: a.won, contested: a.contested, change: a.rated ? a.change : undefined });
}

/** Match server: home has collected everything up to `upTo`. */
export const ackResults = spacetimedb.reducer({ upTo: t.u64() }, (ctx, { upTo }) => {
  const reg = ctx.db.region.id.find(0);
  if (!reg || reg.role !== 'match' || !reg.trusted.split(',').map((x) => x.trim()).includes(ctx.sender.toHexString())) throw new SenderError('Not the home server');
  for (const row of [...ctx.db.outbox.iter()]) if (row.id <= upTo) ctx.db.outbox.id.delete(row.id);
});

/** Collect often while rounds are coming in, rarely once the match server has gone quiet. */
const PULL_BUSY_SEC = 5;
const PULL_QUIET_SEC = 60;
const PULL_QUIET_AFTER_SEC = 600;

/** Home: keep collecting while a match server is configured. */
function startPulling(ctx: Ctx): void {
  const reg = ctx.db.region.id.find(0);
  if (!reg || reg.role === 'match' || !reg.peerUrl || ctx.db.pullJob.count() > 0n) return;
  ctx.db.pullJob.insert({ scheduledId: 0n, scheduledAt: atMicros(nowMicros(ctx) + secToMicros(1)) });
}

/** Read one SQL result over HTTP into plain objects keyed by column name. */
function sqlRows(body: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const results = JSON.parse(body) as { schema: { elements: { name: { some?: string } | string }[] }; rows: unknown[][] }[];
  for (const res of results) {
    const names = res.schema.elements.map((e) => (typeof e.name === 'string' ? e.name : e.name.some ?? ''));
    for (const r of res.rows) out.push(Object.fromEntries(names.map((n, i) => [n, r[i]])));
  }
  return out;
}

/** Home: collect finished rounds from the match server, count them, then let it clear them. */
export const pullResults = spacetimedb.procedure({ onSchedule: pullJob }, { job: pullJob.rowType }, t.unit(), (ctx) => {
  const reg = ctx.withTx((tx) => tx.db.region.id.find(0));
  let collected: OutboxRow[] = [];
  if (reg && reg.role !== 'match' && reg.peerUrl) {
    try {
      const res = ctx.http.fetch(`${reg.peerUrl}/v1/database/${reg.peerDb}/sql`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${reg.peerToken}`, 'Content-Type': 'text/plain' },
        body: `SELECT * FROM outbox WHERE id > ${reg.lastPulled}`,
      });
      if (res.status === 200) {
        collected = sqlRows(res.text()).map((r) => ({
          id: BigInt(r.id as number | string), owner: String(r.owner), name: String(r.name), kills: Number(r.kills), deaths: Number(r.deaths),
          score: Number(r.score), won: !!r.won, contested: !!r.contested, rated: !!r.rated, change: Number(r.change), abandon: !!r.abandon,
        })).sort((a, b) => (a.id < b.id ? -1 : 1));
      } else console.error(`collect results: ${res.status} ${res.text().slice(0, 200)}`);
    } catch (e) {
      console.error(`collect results: ${String(e).slice(0, 200)}`);
    }
  }
  const upTo = ctx.withTx((tx) => {
    const now = tx.db.region.id.find(0);
    let last = now?.lastPulled ?? 0n;
    for (const row of collected) {
      if (row.id <= last) continue;
      applyResult(tx as unknown as Ctx, row);
      last = row.id;
    }
    const at = tx.timestamp.microsSinceUnixEpoch;
    const hit = collected.length > 0 ? at : now?.lastHitMicros ?? 0n;
    if (now && (last !== now.lastPulled || hit !== now.lastHitMicros)) tx.db.region.id.update({ ...now, lastPulled: last, lastHitMicros: hit });
    for (const j of [...tx.db.pullJob.iter()]) tx.db.pullJob.scheduledId.delete(j.scheduledId);
    const busy = at - hit < secToMicros(PULL_QUIET_AFTER_SEC);
    if (now && now.role !== 'match' && now.peerUrl) tx.db.pullJob.insert({ scheduledId: 0n, scheduledAt: atMicros(at + secToMicros(busy ? PULL_BUSY_SEC : PULL_QUIET_SEC)) });
    return collected.length ? last : 0n;
  });
  if (reg && upTo > 0n) {
    try {
      ctx.http.fetch(`${reg.peerUrl}/v1/database/${reg.peerDb}/call/ack_results`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${reg.peerToken}`, 'Content-Type': 'application/json' },
        body: `[${upTo}]`,
      });
    } catch {
      // Cleared next time: the ids are remembered, so nothing counts twice.
    }
  }
  return {};
});

// ============================================================================
// Crash reports from browsers
// ============================================================================

export const reportError = spacetimedb.reducer({ place: t.string(), message: t.string(), agent: t.string() }, (ctx, { place, message, agent }) => {
  const now = nowMicros(ctx);
  const row = ctx.db.cooldown.identity.find(ctx.sender) ?? { identity: ctx.sender, reportMicros: 0n, inviteMicros: 0n, linkMicros: 0n, errorWindowMicros: 0n, errorCount: 0 };
  const fresh = now - row.errorWindowMicros > secToMicros(3600);
  const next = { ...row, errorWindowMicros: fresh ? now : row.errorWindowMicros, errorCount: fresh ? 1 : row.errorCount + 1 };
  if (ctx.db.cooldown.identity.find(ctx.sender)) ctx.db.cooldown.identity.update(next);
  else ctx.db.cooldown.insert(next);
  if (next.errorCount > C.ERROR_REPORTS_PER_HOUR) return;
  ctx.db.clientError.insert({ id: 0n, identity: ctx.sender, atMicros: now, place: place.slice(0, 40), message: message.slice(0, 300), agent: agent.slice(0, 160) });
  // Keep the newest few hundred: the table is for spotting patterns, not an archive.
  const rows = [...ctx.db.clientError.iter()];
  if (rows.length > C.ERROR_REPORTS_KEPT) {
    rows.sort((a, b) => (a.id < b.id ? -1 : 1));
    for (const old of rows.slice(0, rows.length - C.ERROR_REPORTS_KEPT)) ctx.db.clientError.id.delete(old.id);
  }
});

// ============================================================================
// Lifecycle
// ============================================================================

export const onConnect = spacetimedb.clientConnected((ctx) => {
  startPulling(ctx);
  console.info(`client connected ${ctx.sender.toHexString().slice(0, 8)}`);
  // Still in a room from before (a reopened tab has no saved room code): straight back in.
  const p = ctx.db.player.identity.find(ctx.sender);
  const r = p ? ctx.db.room.id.find(p.roomId) : undefined;
  if (p && r) adoptConnection(ctx, p, r);
});

export const onDisconnect = spacetimedb.clientDisconnected((ctx) => {
  const meta = ctx.db.pmeta.identity.find(ctx.sender);
  // Only clean up if this connection is the one that owns the player row. A page reload may
  // already have rejoined on a new connection before the old one's disconnect arrives.
  if (meta && meta.connId && ctx.connectionId && !meta.connId.isEqual(ctx.connectionId)) return;
  ctx.db.throttle.identity.delete(ctx.sender);
  const p = ctx.db.player.identity.find(ctx.sender);
  if (!p) return;
  // CPU players never reconnect; people on phones usually do.
  if (p.isBot) removePlayer(ctx, ctx.sender);
  else holdForReconnect(ctx, p);
});
