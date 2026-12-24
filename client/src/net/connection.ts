// Connection to the SpacetimeDB database: connect/reconnect, room-scoped subscriptions and
// thin wrappers around reducer calls.
import type { Identity } from 'spacetimedb';
import { DbConnection, tables, type EventContext, type SubscriptionHandle } from '../module_bindings';
import type {
  BoomEv, Challenge, ChatEv, Trophy, EmoteEv, Flag, Friend, Grenade, Hill, HitEv, InviteEv, KickEv, KillEv, MeleeEv, NoticeEv, Pickup, PickupEv, Player, PongEv, Profile, Pstate, RatingBoard, Room, RoomListing, SeasonBoard, ShotEv,
} from '../module_bindings/types';
import { guard } from '../ui/guard';
import { HOME, type Region } from './regions';

const ROOM_KEY = 'tl:room';
/** Outlives any one server: this is how progress finds its owner after the game moves. */
const TRANSFER_KEY = 'tl:transfer';
/** Initial-connection retry delays (ms), then every 8 s. */
const BACKOFF = [500, 1000, 2000, 4000, 8000];
/** How long a new tab waits for the last one to give up the saved login. */
const OWNER_WAIT_MS = 1500;

export type ConnState = 'connecting' | 'waking' | 'connected' | 'reconnecting' | 'offline';

/** Callbacks the game registers. Every handler is optional. */
export interface NetHandlers {
  roomChanged?: (r: Room | undefined) => void;
  playerUpsert?: (p: Player, old: Player | undefined) => void;
  playerDelete?: (p: Player) => void;
  pstateUpsert?: (s: Pstate) => void;
  pstateDelete?: (s: Pstate) => void;
  pickupUpsert?: (p: Pickup) => void;
  pickupDelete?: (p: Pickup) => void;
  hillUpsert?: (h: Hill) => void;
  hillDelete?: () => void;
  flagUpsert?: (f: Flag, old: Flag | undefined) => void;
  flagDelete?: (f: Flag) => void;
  grenadeInsert?: (g: Grenade) => void;
  grenadeDelete?: (g: Grenade) => void;
  shot?: (e: ShotEv) => void;
  hit?: (e: HitEv) => void;
  kill?: (e: KillEv) => void;
  melee?: (e: MeleeEv) => void;
  boom?: (e: BoomEv) => void;
  pickupTaken?: (e: PickupEv) => void;
  emote?: (e: EmoteEv) => void;
  notice?: (e: NoticeEv) => void;
  pong?: (e: PongEv) => void;
  kicked?: (e: KickEv) => void;
  profile?: (p: Profile, old: Profile | undefined) => void;
  seasonBoard?: (rows: SeasonBoard[]) => void;
  ratingBoard?: (rows: RatingBoard[]) => void;
  /** The public room list of one server changed. */
  listings?: (region: string, rows: RoomListing[]) => void;
  /** Home: a signed pass for playing on another server. */
  pass?: (pass: string) => void;
  chat?: (e: ChatEv) => void;
  invite?: (e: InviteEv) => void;
  friends?: (rows: Friend[]) => void;
  challenge?: (c: Challenge, old: Challenge | undefined) => void;
  /** This player's finished ranked seasons; `fresh` marks one just awarded. */
  trophies?: (rows: Trophy[], fresh: Trophy | null) => void;
  /** This device started (or stopped) playing with another device's progress. */
  owner?: () => void;
  state?: (s: ConnState) => void;
  reconnected?: () => void;
  /** The old connection could not be recovered: this is a new one, with nothing loaded yet. */
  restarted?: (which: Net) => void;
}

export class Net {
  conn: DbConnection | null = null;
  private readonly tokenKey: string;
  /** Held for the life of the page by the one tab that owns the saved identity. */
  private readonly ownerLock: string;

  /**
   * One server's connection. The home connection (`account`) also follows the player's progress,
   * friends and the boards; the others only carry rooms.
   */
  constructor(public readonly region: Region = HOME, public readonly account = true) {
    // Keyed by the server's name, not its address: a new address (an IP change, a domain) keeps
    // every browser's saved login, and with it the player's progress.
    this.tokenKey = `tl:token:${region.id}:${region.db}`;
    this.ownerLock = `tl:owner:${region.id}:${region.db}`;
    adoptAddressKeyedToken(this.tokenKey, region.db);
  }

  identity: Identity | null = null;
  /** Whose progress this device plays with (itself unless linked with a progress code). */
  owner: Identity | null = null;
  private ownerSub: SubscriptionHandle | null = null;
  h: NetHandlers = {};
  /** The handlers, each wrapped so a throw cannot break the SDK's update loop. */
  private safe = new Proxy({} as NetHandlers, {
    get: (_t, k: string) => {
      const f = (this.h as Record<string, ((...a: unknown[]) => void) | undefined>)[k];
      return f && guard(`net:${k}`, f);
    },
  });
  private roomSub: SubscriptionHandle | null = null;
  private roomSubId: bigint | null = null;
  /** True when this tab owns the saved identity, so its token should outlive the tab. */
  private ownsSaved = false;
  private ownerChecked = false;
  /** Trophies that arrive after the first load are new ones, worth announcing. */
  private trophiesLoaded = false;

  get myKey(): string {
    return this.identity ? this.identity.toHexString() : '';
  }

  /**
   * Which identity this tab plays as. Levels live on the identity, so the first tab reuses the
   * saved one; further tabs stay separate players on their own session identity (handy for
   * testing). A tab that already has a session identity keeps it across reloads.
   */
  private async pickToken(): Promise<string | undefined> {
    const session = sessionStorage.getItem(this.tokenKey) ?? undefined;
    const saved = localStorage.getItem(this.tokenKey) ?? undefined;
    if (!this.ownerChecked) {
      this.ownerChecked = true;
      // Web Locks need a secure context; plain-http LAN play simply stays per-tab.
      if ('locks' in navigator) {
        this.ownsSaved = await new Promise<boolean>((resolve) => {
          // A tab that crashed a moment ago may still hold it, so wait before calling this one
          // a guest.
          const wait = new AbortController();
          setTimeout(() => wait.abort(), OWNER_WAIT_MS);
          navigator.locks.request(this.ownerLock, { signal: wait.signal }, () => {
            resolve(true);
            // Hold until the page closes. A closing page is slow to give up its locks by itself.
            return new Promise<void>((free) => window.addEventListener('pagehide', () => free(), { once: true }));
          }).catch(() => resolve(false));
        });
      }
    }
    if (!this.ownsSaved) return session;
    if (session && saved && session !== saved) this.ownsSaved = false; // a guest tab reloading
    return session ?? saved;
  }

  private saveToken(token: string): void {
    sessionStorage.setItem(this.tokenKey, token);
    if (this.ownsSaved) localStorage.setItem(this.tokenKey, token);
  }

  /**
   * Connect (retrying with backoff until it works). Resolves on the first successful connection.
   * Asking again joins the attempt already running.
   */
  connect(): Promise<void> {
    return (this.connecting ??= this.keepConnected());
  }
  private connecting: Promise<void> | null = null;

  private keepConnected(): Promise<void> {
    return new Promise((resolve) => {
      let attempt = 0;
      let connectedBefore = false;
      const tryOnce = async () => {
        const savedToken = await this.pickToken();
        this.h.state?.(attempt === 0 ? 'connecting' : 'reconnecting');
        // Maincloud pauses idle databases; if the handshake is slow, say so.
        const wake = setTimeout(() => this.h.state?.('waking'), 3000);
        let established = false;
        /** Automatic recovery gave up: start over with a fresh connection object. */
        const startOver = () => {
          this.conn = null;
          this.roomSub = null;
          this.roomSubId = null;
          this.ownerSub = null;
          this.trophiesLoaded = false;
          attempt = 1;
          this.h.state?.('reconnecting');
          setTimeout(() => void tryOnce(), 1000);
        };
        DbConnection.builder()
          .withUri(this.region.uri)
          .withDatabaseName(this.region.db)
          .withToken(savedToken)
          .withConfirmedReads(false) // updates arrive as soon as they commit in memory
          .withAutomaticReconnect({ minDelayMs: 500, maxDelayMs: 8000 })
          .onConnect((conn, identity, token) => {
            established = true;
            clearTimeout(wake);
            this.saveToken(token);
            this.conn = conn;
            this.identity = identity;
            this.register(conn);
            if (connectedBefore) this.safe.restarted?.(this);
            connectedBefore = true;
            this.subscribeSelf(conn, identity);
            // Spare tabs are separate players, not this browser's returning one.
            if (this.ownsSaved && this.account) void conn.reducers.registerTransfer({ key: transferKey() }).catch(() => {});
            this.h.state?.('connected');
            resolve();
          })
          .onAutomaticReconnect((_conn, _identity, token) => {
            this.saveToken(token);
            this.h.state?.('connected');
            this.h.reconnected?.();
          })
          .onDisconnect((_ctx, _err, next) => {
            this.h.state?.(next !== undefined ? 'reconnecting' : 'offline');
            if (next === undefined && established) startOver();
          })
          .onConnectError((_ctx, err, next) => {
            clearTimeout(wake);
            if (next !== undefined) return; // the SDK is still trying by itself
            console.warn('connect failed', err);
            // Only a login the server really refuses is thrown away: it holds the player's progress,
            // and a server that is restarting fails the same request with a 5xx.
            const status = (err as { status?: number }).status;
            if (status === 401 || status === 403) {
              sessionStorage.removeItem(this.tokenKey);
              localStorage.removeItem(this.tokenKey);
            }
            if (established) return startOver();
            const delay = BACKOFF[Math.min(attempt, BACKOFF.length - 1)];
            attempt++;
            this.h.state?.('reconnecting');
            setTimeout(() => void tryOnce(), delay);
          })
          .build();
      };
      void tryOnce();
    });
  }

  /** Forward row and event callbacks from the SDK to the game's handlers. */
  private register(conn: DbConnection): void {
    const db = conn.db;
    const h = () => this.safe;
    db.room.onInsert((_c: EventContext, r) => h().roomChanged?.(r));
    db.room.onUpdate((_c: EventContext, _o, r) => h().roomChanged?.(r));
    db.room.onDelete((_c: EventContext) => h().roomChanged?.(undefined));
    db.player.onInsert((_c: EventContext, p) => h().playerUpsert?.(p, undefined));
    db.player.onUpdate((_c: EventContext, o, p) => h().playerUpsert?.(p, o));
    db.player.onDelete((_c: EventContext, p) => h().playerDelete?.(p));
    db.pstate.onInsert((_c: EventContext, s) => h().pstateUpsert?.(s));
    db.pstate.onUpdate((_c: EventContext, _o, s) => h().pstateUpsert?.(s));
    db.pstate.onDelete((_c: EventContext, s) => h().pstateDelete?.(s));
    db.pickup.onInsert((_c: EventContext, p) => h().pickupUpsert?.(p));
    db.pickup.onUpdate((_c: EventContext, _o, p) => h().pickupUpsert?.(p));
    db.pickup.onDelete((_c: EventContext, p) => h().pickupDelete?.(p));
    db.hill.onInsert((_c: EventContext, r) => h().hillUpsert?.(r));
    db.hill.onUpdate((_c: EventContext, _o, r) => h().hillUpsert?.(r));
    db.hill.onDelete((_c: EventContext) => h().hillDelete?.());
    db.flag.onInsert((_c: EventContext, f) => h().flagUpsert?.(f, undefined));
    db.flag.onUpdate((_c: EventContext, o, f) => h().flagUpsert?.(f, o));
    db.flag.onDelete((_c: EventContext, f) => h().flagDelete?.(f));
    db.grenade.onInsert((_c: EventContext, g) => h().grenadeInsert?.(g));
    db.grenade.onDelete((_c: EventContext, g) => h().grenadeDelete?.(g));
    db.shotEv.onInsert((_c: EventContext, e) => h().shot?.(e));
    db.hitEv.onInsert((_c: EventContext, e) => h().hit?.(e));
    db.killEv.onInsert((_c: EventContext, e) => h().kill?.(e));
    db.meleeEv.onInsert((_c: EventContext, e) => h().melee?.(e));
    db.boomEv.onInsert((_c: EventContext, e) => h().boom?.(e));
    db.pickupEv.onInsert((_c: EventContext, e) => h().pickupTaken?.(e));
    db.emoteEv.onInsert((_c: EventContext, e) => h().emote?.(e));
    db.noticeEv.onInsert((_c: EventContext, e) => h().notice?.(e));
    db.pongEv.onInsert((_c: EventContext, e) => h().pong?.(e));
    db.kickEv.onInsert((_c: EventContext, e) => h().kicked?.(e));
    db.profile.onInsert((_c: EventContext, p) => h().profile?.(p, undefined));
    db.profile.onUpdate((_c: EventContext, o, p) => h().profile?.(p, o));
    db.chatEv.onInsert((_c: EventContext, e) => h().chat?.(e));
    db.inviteEv.onInsert((_c: EventContext, e) => h().invite?.(e));
    const friends = () => h().friends?.([...db.friend.iter()].filter((f) => this.owner && f.owner.isEqual(this.owner)));
    db.friend.onInsert(friends);
    db.friend.onUpdate(friends);
    db.friend.onDelete(friends);
    db.challenge.onInsert((_c: EventContext, c) => h().challenge?.(c, undefined));
    db.challenge.onUpdate((_c: EventContext, o, c) => h().challenge?.(c, o));
    const mine = () => [...db.trophy.iter()].filter((t) => this.owner && t.owner.isEqual(this.owner));
    db.trophy.onInsert((_c: EventContext, t) => h().trophies?.(mine(), this.trophiesLoaded ? t : null));
    db.trophy.onUpdate(() => h().trophies?.(mine(), null));
    db.trophy.onDelete(() => h().trophies?.(mine(), null));
    const link = () => this.followOwner(conn);
    db.accountLink.onInsert(link);
    db.accountLink.onUpdate(link);
    db.accountLink.onDelete(link);
    const board = () => h().seasonBoard?.([...db.seasonBoard.iter()]);
    db.seasonBoard.onInsert(board);
    db.seasonBoard.onUpdate(board);
    db.seasonBoard.onDelete(board);
    const ladder = () => h().ratingBoard?.([...db.ratingBoard.iter()]);
    db.ratingBoard.onInsert(ladder);
    db.ratingBoard.onUpdate(ladder);
    db.ratingBoard.onDelete(ladder);
    db.passEv.onInsert((_c: EventContext, e) => h().pass?.(e.pass));
    const listings = () => h().listings?.(this.region.id, [...db.roomListing.iter()]);
    db.roomListing.onInsert(listings);
    db.roomListing.onUpdate(listings);
    db.roomListing.onDelete(listings);
  }

  /** Always-on subscription: my own player row (tells me my room), pongs and kick notices for me. */
  private subscribeSelf(conn: DbConnection, me: Identity): void {
    conn.subscriptionBuilder()
      .onError((ctx) => console.error('self subscription failed', ctx.event))
      .subscribe([
        tables.player.where((r) => r.identity.eq(me)),
        tables.pongEv.where((r) => r.to.eq(me)),
        tables.kickEv.where((r) => r.to.eq(me)),
        tables.inviteEv.where((r) => r.to.eq(me)),
      ]);
    conn.subscriptionBuilder()
      .onError((ctx) => console.error('room list subscription failed', ctx.event))
      .subscribe(['SELECT * FROM room_listing']);
    if (!this.account) return;
    conn.subscriptionBuilder()
      .onError((ctx) => console.error('account subscription failed', ctx.event))
      .subscribe([
        tables.accountLink.where((r) => r.identity.eq(me)),
        tables.passEv.where((r) => r.to.eq(me)),
      ]);
    this.followOwner(conn);
    conn.subscriptionBuilder()
      .onError((ctx) => console.error('board subscription failed', ctx.event))
      .subscribe(['SELECT * FROM season_board', 'SELECT * FROM rating_board']);
  }

  /** The owner key as a hex string, for comparing with rows. */
  get ownerKey(): string {
    return this.owner?.toHexString() ?? this.myKey;
  }

  /** Subscribe to the progress, friends and challenges of whoever this device plays as. */
  private followOwner(conn: DbConnection): void {
    if (!this.identity) return;
    const owner = conn.db.accountLink.identity.find(this.identity)?.owner ?? this.identity;
    if (this.owner && this.owner.isEqual(owner) && this.ownerSub) return;
    this.owner = owner;
    const old = this.ownerSub;
    this.ownerSub = conn.subscriptionBuilder()
      .onApplied(() => {
        this.safe.friends?.([...conn.db.friend.iter()].filter((f) => f.owner.isEqual(owner)));
        this.safe.trophies?.([...conn.db.trophy.iter()].filter((t) => t.owner.isEqual(owner)), null);
        this.trophiesLoaded = true;
        this.safe.owner?.();
        // A season may have ended while this player was away.
        void conn.reducers.checkSeason({}).catch(() => {});
      })
      .onError((ctx) => console.error('profile subscription failed', ctx.event))
      .subscribe([
        tables.profile.where((r) => r.identity.eq(owner)),
        tables.friend.where((r) => r.owner.eq(owner)),
        tables.challenge.where((r) => r.owner.eq(owner)),
        tables.trophy.where((r) => r.owner.eq(owner)),
      ]);
    if (old && !old.isEnded()) old.unsubscribe();
  }

  /** Look a room up by its code without joining it (spectating). */
  findRoom(code: string): Promise<Room | null> {
    const conn = this.conn;
    if (!conn) return Promise.resolve(null);
    return new Promise((resolve) => {
      const done = (r: Room | null) => { clearTimeout(timer); resolve(r); };
      const timer = setTimeout(() => done(null), 6000);
      const sub = conn.subscriptionBuilder()
        .onApplied(() => {
          const r = [...conn.db.room.iter()].find((x) => x.code === code) ?? null;
          done(r);
          // The room subscription that follows carries this row from now on.
          setTimeout(() => { if (!sub.isEnded()) sub.unsubscribe(); }, 2000);
        })
        .onError(() => done(null))
        .subscribe([tables.room.where((r) => r.code.eq(code))]);
    });
  }

  /** Subscribe to exactly one room's rows and events; switching rooms swaps the subscription. */
  subscribeRoom(roomId: bigint | null): void {
    if (!this.conn || roomId === this.roomSubId) return;
    const old = this.roomSub;
    this.roomSub = null;
    this.roomSubId = roomId;
    if (roomId !== null) {
      // Subscribe to the new room before dropping the old one (recommended ordering).
      this.roomSub = this.conn.subscriptionBuilder()
        .onError((ctx) => console.error('room subscription failed', ctx.event))
        .subscribe([
          tables.room.where((r) => r.id.eq(roomId)),
          tables.player.where((r) => r.roomId.eq(roomId)),
          tables.pstate.where((r) => r.roomId.eq(roomId)),
          tables.pickup.where((r) => r.roomId.eq(roomId)),
          tables.grenade.where((r) => r.roomId.eq(roomId)),
          tables.hill.where((r) => r.roomId.eq(roomId)),
          tables.flag.where((r) => r.roomId.eq(roomId)),
          tables.shotEv.where((r) => r.roomId.eq(roomId)),
          tables.hitEv.where((r) => r.roomId.eq(roomId)),
          tables.killEv.where((r) => r.roomId.eq(roomId)),
          tables.meleeEv.where((r) => r.roomId.eq(roomId)),
          tables.boomEv.where((r) => r.roomId.eq(roomId)),
          tables.pickupEv.where((r) => r.roomId.eq(roomId)),
          tables.emoteEv.where((r) => r.roomId.eq(roomId)),
          tables.noticeEv.where((r) => r.roomId.eq(roomId)),
          tables.chatEv.where((r) => r.roomId.eq(roomId)),
        ]);
    }
    if (old && !old.isEnded()) old.unsubscribe();
  }

  // ---- Remembered room code (sessionStorage) for reconnect / reload ----
  static get savedRoom(): string | null {
    return sessionStorage.getItem(ROOM_KEY);
  }
  static set savedRoom(code: string | null) {
    if (code) sessionStorage.setItem(ROOM_KEY, code);
    else sessionStorage.removeItem(ROOM_KEY);
  }
}

/**
 * Logins used to be saved under the server's address (`tl:token:<uri>/<db>`). Carry one over to
 * the name-keyed slot, whatever address it was saved under; the old entry stays for a rollback.
 */
function adoptAddressKeyedToken(key: string, db: string): void {
  for (const store of [localStorage, sessionStorage]) {
    if (store.getItem(key)) continue;
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k && k.startsWith('tl:token:') && k.endsWith(`/${db}`) && k.includes('://')) {
        const token = store.getItem(k);
        if (token) store.setItem(key, token);
        break;
      }
    }
  }
}

/** This browser's transfer key, made the first time it is needed. */
function transferKey(): string {
  let key = localStorage.getItem(TRANSFER_KEY);
  if (!key) {
    key = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(TRANSFER_KEY, key);
  }
  return key;
}

/** A short error message from a failed reducer call (SenderError text). */
export function errorText(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e);
  return s.replace(/^.*?:\s*(?=[A-Z])/, '').slice(0, 120) || 'Something went wrong';
}

/**
 * Open an extra, throwaway connection with a brand-new identity (no saved token).
 * Used by CPU players: each bot is a real client that joins the room and calls `sync`.
 */
export function openBotConnection(region: Region): Promise<{ conn: DbConnection; identity: Identity }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Bot connection timed out')), 15000);
    DbConnection.builder()
      .withUri(region.uri)
      .withDatabaseName(region.db)
      .withConfirmedReads(false)
      .onConnect((conn, identity) => {
        clearTimeout(timer);
        resolve({ conn, identity });
      })
      .onConnectError((_c, e) => {
        clearTimeout(timer);
        reject(e);
      })
      .build();
  });
}
