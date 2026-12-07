// The match behind the menus: CPU pilots fighting on this device only, with no server.
// It reuses the real physics, weapons and bot brains, so what plays here is how the game plays.
import { WEARABLES, packLook } from '@shared/cosmetics';
import { Container, Sprite, type Texture } from 'pixi.js';
import { Identity } from 'spacetimedb';
import * as C from '@shared/config';
import { type GameMap, MAP_H, T_ACID, boxTouchesTile, spawnWorldPos } from '@shared/map';
import { fuseTicks, grenadePath } from '@shared/grenade';
import { GRENADES, PRIMARIES, WEAPONS, W_KNIFE, W_SNIPER, defaultWeapon, nadeOptions } from '@shared/weapons';
import { SoldierView } from '../render/soldier';
import { stickerTextures } from '../render/stickers';
import { ChatBubble } from '../render/bubble';
import { randomCallsign } from '../ui/howto';
import { Actor, type FxSink, type SimRules, type Target, type WorldView } from './actor';
import { BotBrain } from './bot';

const STEP = 1 / C.SIM_HZ;
const RESPAWN_MS = 2500;
const EMOTE_PX = 96;
const CHAT_SEC = 2.4;
/** Quick-chat lines (indexes into C.QUICK_CHAT) a CPU pilot might call out. */
const HELP = 0;
const ATTACK = 1;
const ON_MY_WAY = 3;
const NICE_SHOT = 4;

/** Drawing hooks into the real game's effect layers. Nothing here makes a sound. */
export interface DemoFx {
  tracer(x0: number, y0: number, x1: number, y1: number, weapon: number): void;
  flash(x: number, y: number, angle: number, big: boolean): void;
  sparks(x: number, y: number, color: number, n: number): void;
  slash(x: number, y: number, angle: number, color: number): void;
  death(x: number, y: number, color: number): void;
  explosion(x: number, y: number, radius: number): void;
  damage(x: number, y: number, amount: number, killed: boolean): void;
  ring(x: number, y: number, radius: number, color: number): void;
  color(colorIdx: number, team: number): number;
  trail(x: number, y: number, trail: number, facingRight: boolean): void;
}

export interface DemoOptions {
  pilots: number;
  teams: boolean;
  mode: number;
  skill: number;
}

/** Something worth hearing, for anyone recording the match (see `events`). */
export interface DemoEvent {
  t: number;
  kind: 'shot' | 'boom' | 'death' | 'knife' | 'emote' | 'chat';
  x: number;
  y: number;
  weapon: number;
}

interface Pilot {
  actor: Actor;
  brain: BotBrain;
  view: SoldierView;
  hp: number;
  respawnAt: number;
  lastHitAt: number;
  sticker: Sprite;
  stickerAt: number;
  trail: number;
  bubble: ChatBubble;
  chatAt: number;
}

interface Nade {
  path: Float32Array;
  ticks: number;
  tick: number;
  kind: number;
  owner: Pilot;
  sprite: Sprite;
}

export class DemoMatch implements WorldView {
  root = new Container();
  mode: number = C.MODE_ARMS;
  rules: SimRules = { infiniteFuel: true, infiniteAmmo: true, acid: true, botSkill: C.BOT_HARD, teams: false, friendlyFire: false };
  map: GameMap;
  /** Set to an array to log what happens, with times on the match clock (ms). */
  events: DemoEvent[] | null = null;
  private opts: DemoOptions = { pilots: 6, teams: false, mode: C.MODE_ARMS, skill: C.BOT_HARD };
  private pilots: Pilot[] = [];
  private nades: Nade[] = [];
  private nadeLayer = new Container();
  private pilotLayer = new Container();
  private stickerLayer = new Container();
  private acc = 0;
  private clock = 0;
  private syncs = 0;
  private claims = new Map<string, number>();
  private pool: Target[] = [];
  /** The pilot the camera is watching, and until when before it may cut away. */
  private star: Pilot | null = null;
  private starUntil = 0;

  constructor(private tex: Record<string, Texture>, private fx: DemoFx, map: GameMap) {
    this.map = map;
    this.root.addChild(this.nadeLayer, this.pilotLayer, this.stickerLayer);
    this.configure({});
  }

  /** Change who is fighting and how; everyone respawns. */
  configure(o: Partial<DemoOptions>): void {
    const next = { ...this.opts, ...o };
    const same = (Object.keys(next) as (keyof DemoOptions)[]).every((k) => next[k] === this.opts[k]);
    if (same && this.pilots.length) return;
    this.opts = next;
    this.mode = this.opts.mode;
    this.rules = { ...this.rules, teams: this.opts.teams, botSkill: this.opts.skill };
    for (const p of this.pilots) { p.view.destroy(); p.sticker.destroy(); p.bubble.destroy(); }
    this.pilots = [];
    for (let i = 0; i < this.opts.pilots; i++) {
      const actor = new Actor(new Identity(BigInt(0xde70 + i)), null);
      actor.colorIdx = i;
      actor.team = this.opts.teams ? 1 + (i % 2) : 0;
      const view = new SoldierView(this.tex, randomCallsign(), i);
      view.setColor(i, actor.team, false);
      // The pilots behind the menus show off what can be unlocked.
      view.setLook(packLook(WEARABLES.map((slot) => (Math.random() < 0.6 ? Math.floor(Math.random() * slot.length) : 0))));
      this.pilotLayer.addChild(view.root);
      const sticker = new Sprite(stickerTextures()[0]);
      sticker.anchor.set(0.5, 1);
      sticker.visible = false;
      this.stickerLayer.addChild(sticker);
      const bubble = new ChatBubble();
      bubble.root.visible = false;
      this.stickerLayer.addChild(bubble.root);
      const trail = Math.floor(Math.random() * C.TRAILS.length);
      const p: Pilot = { actor, brain: new BotBrain(), view, hp: C.MAX_HP, respawnAt: 0, lastHitAt: 0, sticker, stickerAt: -1e9, trail, bubble, chatAt: -1e9 };
      actor.fx = this.sink(p);
      this.pilots.push(p);
    }
    this.reset(this.map);
  }

  serverNow(): number {
    return this.clock;
  }

  /** New map (or a fresh start): everyone drops in at a different spawn. */
  reset(map: GameMap): void {
    this.map = map;
    for (const n of this.nades) n.sprite.destroy();
    this.nades = [];
    const spawns = [...map.spawns].sort(() => Math.random() - 0.5);
    this.pilots.forEach((p, i) => this.spawn(p, spawns[i % spawns.length]));
    this.star = null;
  }

  private spawn(p: Pilot, at = this.map.spawns[Math.floor(Math.random() * this.map.spawns.length)]): void {
    const pos = spawnWorldPos(at);
    const a = p.actor;
    Object.assign(a.body, { x: pos.x, y: pos.y, vx: 0, vy: 0, fuel: C.FUEL_MAX, grounded: false, jetting: false });
    a.prevX = pos.x;
    a.prevY = pos.y;
    a.alive = true;
    a.primary = this.mode === C.MODE_SNIPERS ? W_SNIPER : PRIMARIES[Math.floor(Math.random() * PRIMARIES.length)];
    a.weapon = defaultWeapon(this.mode, a.primary);
    a.mag = WEAPONS[a.primary].mag;
    const nades = nadeOptions(this.mode).filter((n) => n !== 2); // EMP needs the server's jetpack lockout
    a.nade = nades[Math.random() < 0.75 ? 0 : nades.length - 1] ?? 0;
    a.grenades = 2;
    p.hp = C.MAX_HP;
    p.brain = new BotBrain();
    if (Math.random() < 0.15) this.chat(p, Math.random() < 0.5 ? ATTACK : ON_MY_WAY);
  }

  private chat(p: Pilot, line: number): void {
    if (this.clock - p.chatAt < 4000) return;
    p.bubble.set(C.QUICK_CHAT[line], this.colorOf(p));
    p.chatAt = this.clock;
    this.log('chat', p.actor.body.x, p.actor.centerY, line);
  }

  private log(kind: DemoEvent['kind'], x: number, y: number, weapon = 0): void {
    this.events?.push({ t: this.clock, kind, x, y, weapon });
  }

  private sink(p: Pilot): FxSink {
    return {
      shot: (w, ox, oy, ends, wallHits) => {
        for (let i = 0; i + 1 < ends.length; i += 2) {
          this.fx.tracer(ox, oy, ends[i], ends[i + 1], w);
          if (wallHits[i / 2]) this.fx.sparks(ends[i], ends[i + 1], 0xcfd8ff, 2);
        }
        this.fx.flash(ox, oy, p.actor.aim, w === 2);
        this.log('shot', ox, oy, w);
      },
      melee: (x, y, angle) => {
        this.fx.slash(x, y, angle, this.colorOf(p));
        this.log('knife', x, y);
      },
      throwG: () => {},
      empty: () => {},
      reload: () => {},
      shake: () => {},
    };
  }

  private colorOf(p: Pilot): number {
    return this.fx.color(p.actor.colorIdx, p.actor.team);
  }

  targets(selfKey: string, out: Target[]): number {
    let n = 0;
    for (const p of this.pilots) {
      if (!p.actor.alive || p.actor.key === selfKey) continue;
      const t = (this.pool[n] ??= { id: p.actor.identity, key: '', x: 0, y: 0, team: 0, viewMs: 0 });
      t.id = p.actor.identity;
      t.key = p.actor.key;
      t.x = p.actor.body.x;
      t.y = p.actor.body.y;
      t.team = p.actor.team;
      t.viewMs = this.clock;
      out[n++] = t;
    }
    out.length = n;
    return n;
  }

  goal(): null { return null; }
  flagGoal(): null { return null; }
  hillRect(): null { return null; }
  acidLine(): number { return Infinity; }

  private byKey(key: string): Pilot | undefined {
    return this.pilots.find((p) => p.actor.key === key);
  }

  private hurt(victim: Pilot, by: Pilot, dmg: number, x: number, y: number): void {
    if (!victim.actor.alive) return;
    if (by !== victim && this.opts.teams && by.actor.team === victim.actor.team) return;
    victim.hp -= dmg;
    victim.lastHitAt = this.clock;
    by.lastHitAt = this.clock;
    const killed = victim.hp <= 0;
    if (!killed && victim.hp < 40 && by !== victim && Math.random() < 0.3) this.chat(victim, HELP);
    if (by !== victim) {
      this.fx.sparks(x, y, this.colorOf(victim), 5);
      this.fx.damage(x, y - 20, Math.round(dmg), killed);
    }
    if (!killed) return;
    victim.actor.alive = false;
    victim.respawnAt = this.clock + RESPAWN_MS;
    victim.sticker.visible = false;
    victim.bubble.root.visible = false;
    this.fx.death(victim.actor.body.x, victim.actor.centerY, this.colorOf(victim));
    this.log('death', victim.actor.body.x, victim.actor.centerY);
    // Winners like to say so, and teammates nearby agree.
    if (by !== victim && Math.random() < 0.4) this.emote(by, Math.floor(Math.random() * C.EMOTES.length));
    if (by !== victim && this.opts.teams && Math.random() < 0.35) {
      const mate = this.pilots.find((q) => q !== by && q.actor.alive && q.actor.team === by.actor.team && Math.hypot(q.actor.body.x - by.actor.body.x, q.actor.body.y - by.actor.body.y) < 700);
      if (mate) this.chat(mate, NICE_SHOT);
    }
    // Stay on the winner of the fight for a moment.
    if (this.star === victim) this.setStar(by, 3500);
  }

  private emote(p: Pilot, index: number): void {
    p.sticker.texture = stickerTextures()[index];
    p.stickerAt = this.clock;
    this.log('emote', p.actor.body.x, p.actor.centerY, index);
  }

  private setStar(p: Pilot, ms: number): void {
    this.star = p;
    this.starUntil = this.clock + ms;
  }

  /** Advance the match by `dt` seconds of real time. */
  update(dt: number): void {
    this.acc += Math.min(dt, 0.1);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.clock += STEP * 1000;
      this.tick();
    }
    const alpha = this.acc / STEP;
    for (const p of this.pilots) {
      const a = p.actor;
      p.view.root.visible = a.alive;
      if (!a.alive) continue;
      const b = a.body;
      const x = a.prevX + (b.x - a.prevX) * alpha;
      const y = a.prevY + (b.y - a.prevY) * alpha;
      const flags = (b.grounded ? C.FLAG_GROUNDED : 0) | (b.jetting ? C.FLAG_JETTING : 0);
      p.view.update(x, y, a.aim, b.vx, flags, a.weapon, dt, false, false, 0);
      if (b.jetting) this.fx.trail(x, y, p.trail, Math.cos(a.aim) >= 0);
      this.drawSticker(p, x, y);
      const chatAge = (this.clock - p.chatAt) / 1000;
      p.bubble.root.visible = chatAge < CHAT_SEC;
      if (p.bubble.root.visible) p.bubble.pose(x, y - C.PLAYER_H / 2 - 74, chatAge, CHAT_SEC - chatAge);
    }
  }

  /** The same pop and wobble as a player's sticker in a real match. */
  private drawSticker(p: Pilot, x: number, y: number): void {
    const age = (this.clock - p.stickerAt) / 1000;
    const s = p.sticker;
    s.visible = age < C.EMOTE_SHOW_SEC;
    if (!s.visible) return;
    const pop = Math.min(1, age * 12);
    s.scale.set((EMOTE_PX / s.texture.width) * (0.55 + 0.45 * pop) * (1 + 0.08 * Math.sin(pop * Math.PI)));
    s.rotation = Math.sin(age * 3.2) * 0.055 * pop;
    s.position.set(Math.round(x), Math.round(y - C.PLAYER_H / 2 - 46 - Math.sin(age * 2.4) * 3));
    s.alpha = Math.min(1, (C.EMOTE_SHOW_SEC - age) / 0.4);
  }

  private tick(): void {
    const now = this.clock;
    const runMul = this.mode === C.MODE_BLADES ? C.BLADES_RUN_MUL : 1;
    this.claims.clear();
    for (const p of this.pilots) {
      if (p.brain.targetKey) this.claims.set(p.brain.targetKey, (this.claims.get(p.brain.targetKey) ?? 0) + 1);
    }
    for (const p of this.pilots) {
      const a = p.actor;
      if (!a.alive) {
        if (now >= p.respawnAt) {
          this.spawn(p);
          this.fx.ring(a.body.x, a.centerY, 60, this.colorOf(p));
        }
        continue;
      }
      const input = p.brain.think(a, this, this.claims);
      a.step(input, STEP, this, runMul, 1);
      const b = a.body;
      if (b.y > MAP_H + 100) this.hurt(p, p, 999, b.x, a.centerY);
      else if (boxTouchesTile(this.map, b.x - C.PLAYER_W / 2, b.y - C.PLAYER_H, b.x + C.PLAYER_W / 2, b.y, T_ACID)) this.hurt(p, p, C.ACID_DPS * STEP, b.x, a.centerY);
      // Every step drains the action queue, so hits land on the step they were fired.
      const out = a.takeSync(++this.syncs * 1000, input, now);
      if (!out) continue;
      for (const s of out.shots) {
        const def = WEAPONS[s.weapon];
        for (const h of s.hits) {
          const v = this.byKey(h.target.toHexString());
          if (v) this.hurt(v, p, def.damage * h.pellets, v.actor.body.x, v.actor.centerY);
        }
      }
      if (out.melee !== undefined) {
        for (const v of this.pilots) {
          if (v === p || !v.actor.alive) continue;
          if (Math.hypot(v.actor.body.x - a.body.x, v.actor.centerY - a.centerY) < C.MELEE_SERVER_RANGE) this.hurt(v, p, WEAPONS[W_KNIFE].damage, v.actor.body.x, v.actor.centerY);
        }
      }
      if (out.throwG !== undefined) this.throwNade(p, out.throwG);
    }
    this.stepNades();
  }

  private throwNade(p: Pilot, angle: number): void {
    const a = p.actor;
    const kind = a.nade;
    const x0 = a.body.x + Math.cos(angle) * C.HAND_OFFSET;
    const y0 = a.centerY + Math.sin(angle) * C.HAND_OFFSET;
    const vx = Math.cos(angle) * C.GRENADE_THROW_SPEED + a.body.vx * C.GRENADE_INHERIT;
    const vy = Math.sin(angle) * C.GRENADE_THROW_SPEED + a.body.vy * C.GRENADE_INHERIT;
    const ticks = fuseTicks(GRENADES[kind].fuseMs);
    const sprite = new Sprite(this.tex[kind === 1 ? 'nade1' : 'w5']);
    sprite.anchor.set(0.5);
    this.nadeLayer.addChild(sprite);
    this.nades.push({ path: grenadePath(this.map, x0, y0, vx, vy, ticks, false), ticks, tick: 0, kind, owner: p, sprite });
  }

  private stepNades(): void {
    const perStep = C.GRENADE_TICK_HZ / C.SIM_HZ;
    for (let i = this.nades.length - 1; i >= 0; i--) {
      const n = this.nades[i];
      n.tick = Math.min(n.ticks, n.tick + perStep);
      const k = Math.floor(n.tick);
      const x = n.path[k * 2];
      const y = n.path[k * 2 + 1];
      n.sprite.position.set(x, y);
      n.sprite.rotation += 0.2;
      // Impact grenades burst on the first pilot they touch.
      const touched = n.kind === 1 && n.tick > 26 && this.pilots.some((v) => v.actor.alive && v !== n.owner && Math.abs(v.actor.body.x - x) < 18 && y > v.actor.body.y - C.PLAYER_H && y < v.actor.body.y);
      if (n.tick < n.ticks && !touched) continue;
      const radius = GRENADES[n.kind].radius;
      this.fx.explosion(x, y, radius);
      this.log('boom', x, y);
      for (const v of this.pilots) {
        if (!v.actor.alive) continue;
        const d = Math.hypot(v.actor.body.x - x, v.actor.centerY - y);
        if (d < radius) {
          this.hurt(v, n.owner, C.GRENADE_MAX_DAMAGE * (1 - d / radius), v.actor.body.x, v.actor.centerY);
          v.actor.knockback(this.map, x, y, n.kind);
        }
      }
      n.sprite.destroy();
      this.nades.splice(i, 1);
    }
  }

  /** Where the camera should look: the pilot in the thick of it. */
  focus(): { x: number; y: number; aim: number } | null {
    const now = this.clock;
    const busy = (p: Pilot) => p.actor.alive && now - p.lastHitAt < 1500;
    if (!this.star || !this.star.actor.alive || (now > this.starUntil && !busy(this.star))) {
      const live = this.pilots.filter((p) => p.actor.alive);
      const pick = live.find(busy) ?? live[Math.floor(Math.random() * live.length)];
      if (pick) this.setStar(pick, 6000 + Math.random() * 3000);
    }
    const s = this.star;
    if (!s || !s.actor.alive) return null;
    return { x: s.actor.body.x, y: s.actor.centerY, aim: s.actor.aim };
  }

  set visible(on: boolean) {
    this.root.visible = on;
  }
}
