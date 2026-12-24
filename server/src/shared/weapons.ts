// Weapon table shared by client (feel, prediction) and server (authoritative damage).
import { EMP_BLAST_RADIUS, EMP_COOLDOWN, EMP_FUSE_MS, GRENADE_BLAST_RADIUS, GRENADE_COOLDOWN_ARMS, GRENADE_COOLDOWN_BOOM, GRENADE_FUSE_MS, GRENADE_MAX_DAMAGE, GRENADE_ZEROG_DRAG, IMPACT_BLAST_RADIUS, IMPACT_COOLDOWN, IMPACT_FUSE_MS, MODE_ARMS, MODE_BLADES, MODE_BOOM, MODE_SNIPERS, RAIL_SHOTS, ROCKET_MAX_MS, ROCKET_RADIUS, ROCKET_SPLASH_MAX } from './config';
import { PICKUP_AMMO, PICKUP_DROP, PICKUP_GRENADE, PICKUP_SHIELD } from './map';

export const W_PISTOL = 0;
export const W_AR = 1;
export const W_SHOTGUN = 2;
export const W_SNIPER = 3;
export const W_KNIFE = 4;
export const W_FRAG = 5;
/** The SMG was added after the first release, so it takes the next free id (old rows keep 0..3). */
export const W_SMG = 6;
/** Airdrop power weapons: never a loadout choice, only found in crates. */
export const W_RAIL = 7;
export const W_ROCKET = 8;

export type FireKind = 'semi' | 'auto' | 'bolt' | 'melee' | 'thrown';

export interface WeaponDef {
  id: number;
  name: string;
  kind: FireKind;
  damage: number;
  /** Shots (or swings) per second. */
  rate: number;
  mag: number;
  /** Starting reserve; -1 means infinite. */
  reserve: number;
  reloadSec: number;
  range: number;
  /** Spread half-angle in degrees while standing still / moving. */
  spreadStill: number;
  spreadMoving: number;
  pellets: number;
  /** Shotgun falloff: full damage up to this distance, then linear down to falloffMul at range. */
  falloffStart: number;
  falloffMul: number;
  /** Impulse pushing the shooter away from the aim direction. */
  recoil: number;
  /** Camera shake strength on fire (px). */
  shake: number;
}

export const WEAPONS: WeaponDef[] = [
  { id: W_PISTOL, name: 'Pistol', kind: 'semi', damage: 18, rate: 4, mag: 12, reserve: -1, reloadSec: 1.0, range: 900, spreadStill: 1.5, spreadMoving: 1.5, pellets: 1, falloffStart: 900, falloffMul: 1, recoil: 0, shake: 2 },
  { id: W_AR, name: 'AR', kind: 'auto', damage: 11, rate: 10, mag: 30, reserve: 120, reloadSec: 1.6, range: 1100, spreadStill: 1.5, spreadMoving: 3, pellets: 1, falloffStart: 1100, falloffMul: 1, recoil: 0, shake: 2 },
  // Close-range burst: all ten pellets at point blank drop a full-health pilot, and the faster
  // pump makes a second shot land before the target can fly clear at 250 ms ping.
  { id: W_SHOTGUN, name: 'Shotgun', kind: 'semi', damage: 10, rate: 1.3, mag: 7, reserve: 28, reloadSec: 2.0, range: 460, spreadStill: 13, spreadMoving: 13, pellets: 10, falloffStart: 200, falloffMul: 0.55, recoil: 540, shake: 8 },
  // One clean body hit kills; with a quarter-second of lag, two-shot kills were too hard to close.
  { id: W_SNIPER, name: 'Sniper', kind: 'bolt', damage: 100, rate: 0.85, mag: 4, reserve: 16, reloadSec: 2.5, range: 2400, spreadStill: 0, spreadMoving: 5, pellets: 1, falloffStart: 2400, falloffMul: 1, recoil: 0, shake: 9 },
  { id: W_KNIFE, name: 'Knife', kind: 'melee', damage: 55, rate: 2, mag: 0, reserve: 0, reloadSec: 0, range: 64, spreadStill: 60, spreadMoving: 60, pellets: 0, falloffStart: 64, falloffMul: 1, recoil: 0, shake: 1 },
  { id: W_FRAG, name: 'Frag', kind: 'thrown', damage: GRENADE_MAX_DAMAGE, rate: 1.25, mag: 0, reserve: 0, reloadSec: 0, range: 170, spreadStill: 0, spreadMoving: 0, pellets: 0, falloffStart: 0, falloffMul: 1, recoil: 0, shake: 10 },
  // Latency-friendly primary: many forgiving shots, so a quarter-second of lag costs a few bullets
  // rather than a whole marksman's shot. Falls off at range; the AR still wins mid-to-long fights.
  { id: W_SMG, name: 'SMG', kind: 'auto', damage: 8, rate: 14, mag: 35, reserve: 140, reloadSec: 1.3, range: 900, spreadStill: 2.5, spreadMoving: 5.5, pellets: 1, falloffStart: 450, falloffMul: 0.55, recoil: 0, shake: 1.5 },
  // Goes through every body on the line, walls still stop it. Everyone sees its laser sight, and
  // it no longer kills through a full shield, so there is something to do about it.
  { id: W_RAIL, name: 'Railgun', kind: 'bolt', damage: 120, rate: 1, mag: RAIL_SHOTS, reserve: 0, reloadSec: 0, range: 2400, spreadStill: 0, spreadMoving: 0.5, pellets: 1, falloffStart: 2400, falloffMul: 1, recoil: 240, shake: 12 },
  // No rays: each shot launches a rocket (see NADE_ROCKET), which the server flies.
  { id: W_ROCKET, name: 'Rocket', kind: 'bolt', damage: 0, rate: 1.1, mag: 4, reserve: 0, reloadSec: 0, range: 2400, spreadStill: 0, spreadMoving: 0, pellets: 0, falloffStart: 2400, falloffMul: 1, recoil: 260, shake: 10 },
];

export const PRIMARIES = [W_AR, W_SHOTGUN, W_SNIPER, W_SMG];

export const NADE_FRAG = 0;
export const NADE_IMPACT = 1;
export const NADE_EMP = 2;
/** Not a grenade anyone carries: rocket launcher shots fly as one. */
export const NADE_ROCKET = 3;

export interface GrenadeDef {
  id: number;
  name: string;
  /** Time to detonate. An impact grenade that touches something goes sooner. */
  fuseMs: number;
  radius: number;
  /** Damage at the centre of the blast, falling to nothing at the radius. */
  maxDamage: number;
  cooldownSec: number;
}

/** A player carries one type for a whole life. Grenades hurt their thrower like anyone else. */
export const GRENADES: GrenadeDef[] = [
  { id: NADE_FRAG, name: 'Frag', fuseMs: GRENADE_FUSE_MS, radius: GRENADE_BLAST_RADIUS, maxDamage: GRENADE_MAX_DAMAGE, cooldownSec: GRENADE_COOLDOWN_ARMS },
  { id: NADE_IMPACT, name: 'Impact', fuseMs: IMPACT_FUSE_MS, radius: IMPACT_BLAST_RADIUS, maxDamage: GRENADE_MAX_DAMAGE, cooldownSec: IMPACT_COOLDOWN },
  { id: NADE_EMP, name: 'EMP', fuseMs: EMP_FUSE_MS, radius: EMP_BLAST_RADIUS, maxDamage: 0, cooldownSec: EMP_COOLDOWN },
  { id: NADE_ROCKET, name: 'Rocket', fuseMs: ROCKET_MAX_MS, radius: ROCKET_RADIUS, maxDamage: ROCKET_SPLASH_MAX, cooldownSec: 0 },
];

/** Velocity kept per 120 Hz tick: floating grenades slow down, rockets do not. */
export function flightDrag(kind: number): number {
  return kind === NADE_ROCKET ? 1 : GRENADE_ZEROG_DRAG;
}

/** Grenades that burst on touching a body. */
export function burstsOnContact(kind: number): boolean {
  return kind === NADE_IMPACT || kind === NADE_ROCKET;
}

/** Can a player pick this type for their loadout? */
export function isCarriedNade(kind: number): boolean {
  return kind === NADE_FRAG || kind === NADE_IMPACT || kind === NADE_EMP;
}

/** The grenade types on offer in a mode. Boom is about blasts, so EMP stays out. */
export function nadeOptions(mode: number): number[] {
  if (mode === MODE_ARMS) return [NADE_FRAG, NADE_IMPACT, NADE_EMP];
  if (mode === MODE_BOOM) return [NADE_FRAG, NADE_IMPACT];
  return [];
}

/** The type a player really throws: a pick the mode doesn't offer falls back to a frag. */
export function effectiveNade(mode: number, nade: number): number {
  return nadeOptions(mode).includes(nade) ? nade : NADE_FRAG;
}

export function nadeCooldownSec(mode: number, nade: number): number {
  return mode === MODE_BOOM ? GRENADE_COOLDOWN_BOOM : GRENADES[effectiveNade(mode, nade)].cooldownSec;
}

export function isGun(w: number): boolean {
  return w === W_PISTOL || w === W_AR || w === W_SHOTGUN || w === W_SNIPER || w === W_SMG || isPower(w);
}

/** Airdrop weapons: a few shots, no reload, gone when empty or on death. */
export function isPower(w: number): boolean {
  return w === W_RAIL || w === W_ROCKET;
}

/** What an airdrop may carry in a mode. Snipers keeps to the railgun. */
export function powerOptions(mode: number): number[] {
  return mode === MODE_SNIPERS ? [W_RAIL] : [W_RAIL, W_ROCKET];
}

export function isPrimary(w: number): boolean {
  return w === W_AR || w === W_SHOTGUN || w === W_SNIPER || w === W_SMG;
}

/**
 * Weapons a player may hold (equip) in each mode. Grenades in Arms are thrown with their own key.
 * `power` is the shots left in the airdrop weapon `powerWeapon`.
 */
export function allowedWeapons(mode: number, primary: number, power = 0, powerWeapon = W_RAIL): number[] {
  if (mode === MODE_BLADES) return [W_KNIFE];
  if (mode === MODE_BOOM) return [W_FRAG, W_KNIFE];
  const rail = power > 0 ? [powerWeapon] : [];
  if (mode === MODE_SNIPERS) return [...rail, W_SNIPER, W_KNIFE];
  return [...rail, primary, W_PISTOL, W_KNIFE];
}

/** The primary gun actually carried: Snipers mode forces the sniper rifle. */
export function effectivePrimary(mode: number, primary: number): number {
  return mode === MODE_SNIPERS ? W_SNIPER : primary;
}

export function defaultWeapon(mode: number, primary: number): number {
  if (mode === MODE_BLADES) return W_KNIFE;
  if (mode === MODE_BOOM) return W_FRAG;
  return effectivePrimary(mode, primary);
}

/** Which pickup kinds (0 health, 1 ammo, 2 grenade, 3 shield, 4 airdrop) are active in a mode. */
export function pickupActive(mode: number, kind: number, freeAmmo = false): boolean {
  if (freeAmmo && (kind === PICKUP_AMMO || kind === PICKUP_GRENADE)) return false; // nothing to refill
  if (kind === PICKUP_SHIELD) return true;
  if (kind === PICKUP_DROP) return mode === MODE_ARMS || mode === MODE_SNIPERS;
  if (mode === MODE_ARMS) return true;
  if (mode === MODE_SNIPERS) return kind !== 2;
  return kind === 0;
}

/** Grenades can be thrown in Arms (limited) and Boom (unlimited). */
export function canThrow(mode: number): boolean {
  return mode === MODE_ARMS || mode === MODE_BOOM;
}

/**
 * Damage per pellet at distance `d`. Full damage to falloffStart, then a linear drop to
 * damage * falloffMul at the weapon's range.
 */
export function damageAtDistance(w: WeaponDef, d: number): number {
  if (d <= w.falloffStart || w.falloffMul === 1) return w.damage;
  const t = Math.min(1, (d - w.falloffStart) / Math.max(1, w.range - w.falloffStart));
  return w.damage * (1 - t * (1 - w.falloffMul));
}

/** Linear grenade falloff: max at the centre, 0 at the blast radius. */
export function grenadeDamage(maxDamage: number, radius: number, d: number): number {
  if (d >= radius) return 0;
  return maxDamage * (1 - d / radius);
}
