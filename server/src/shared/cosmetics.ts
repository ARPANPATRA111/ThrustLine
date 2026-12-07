// What a pilot can wear, and what unlocks each piece. A look is packed into one number so it fits
// a single column: six bits per slot.
import { levelOf } from './config';
import { TIERS, placed, tierOf } from './rating';

export const SLOT_HEAD = 0;
export const SLOT_EYES = 1;
export const SLOT_SUIT = 2;
export const SLOT_BOOTS = 3;
export const SLOT_BADGE = 4;
export const SLOT_NAMES = ['Head', 'Eyes', 'Suit', 'Boots', 'Medal'];

/** Any one condition is enough; an item with none is free. `tier` and `medal` index TIERS. */
export interface Unlock {
  level?: number;
  wins?: number;
  kills?: number;
  /** Reach this rank (highest rating ever, once placed). */
  tier?: number;
  /** Finish a ranked season at this rank or higher. */
  medal?: number;
}

export interface Wearable {
  name: string;
  unlock: Unlock;
}

const t = (name: string) => TIERS.findIndex((x) => x.name === name);

/** Index 0 of every slot is the default, always available. */
export const WEARABLES: Wearable[][] = [
  [
    { name: 'None', unlock: {} },
    { name: 'Cap', unlock: { level: 2 } },
    { name: 'Beanie', unlock: { level: 3 } },
    { name: 'Headphones', unlock: { level: 4 } },
    { name: 'Mohawk', unlock: { level: 6 } },
    { name: 'Top hat', unlock: { level: 8 } },
    { name: 'Horns', unlock: { level: 10 } },
    { name: 'Antenna', unlock: { wins: 10 } },
    { name: 'Halo', unlock: { tier: t('Platinum') } },
    { name: 'Crest', unlock: { tier: t('Master') } },
  ],
  [
    { name: 'Visor', unlock: {} },
    { name: 'Round specs', unlock: { level: 3 } },
    { name: 'Goggles', unlock: { level: 5 } },
    { name: 'Cyclops', unlock: { level: 7 } },
    { name: 'Shades', unlock: { tier: t('Silver') } },
    { name: 'Star specs', unlock: { wins: 25 } },
    { name: 'Laser eye', unlock: { tier: t('Diamond') } },
  ],
  [
    { name: 'Plain', unlock: {} },
    { name: 'Stripes', unlock: { level: 2 } },
    { name: 'Chevron', unlock: { level: 4 } },
    { name: 'Camo', unlock: { level: 6 } },
    { name: 'Circuit', unlock: { level: 9 } },
    { name: 'Hazard', unlock: { kills: 250 } },
    { name: 'Gilded', unlock: { tier: t('Gold') } },
    { name: 'Starfield', unlock: { tier: t('Master') } },
  ],
  [
    { name: 'Standard', unlock: {} },
    { name: 'Sneakers', unlock: { level: 3 } },
    { name: 'Hi-tops', unlock: { level: 5 } },
    { name: 'Spurs', unlock: { wins: 50 } },
    { name: 'Gold boots', unlock: { tier: t('Gold') } },
    { name: 'Jet boots', unlock: { kills: 500 } },
  ],
  [{ name: 'None', unlock: {} }, ...TIERS.map((x, i) => ({ name: `${x.name} medal`, unlock: { medal: i } }))],
];

const BITS = 6;
const MASK = (1 << BITS) - 1;

export function unpackLook(look: number): number[] {
  return WEARABLES.map((_, slot) => (look >>> (slot * BITS)) & MASK);
}

export function packLook(items: number[]): number {
  return items.reduce((acc, item, slot) => acc | ((item & MASK) << (slot * BITS)), 0) >>> 0;
}

/** What a player has done, as far as unlocks care. */
export interface Record_ {
  xp: number;
  wins: number;
  kills: number;
  peakRating: number;
  ratedRounds: number;
  /** Best rank finished in any season, or -1. */
  bestMedal: number;
}

export function peakTier(r: { peakRating: number; ratedRounds: number }): number {
  return placed(r.ratedRounds) ? TIERS.indexOf(tierOf(r.peakRating)) : -1;
}

export function isUnlocked(u: Unlock, r: Record_): boolean {
  const any = u.level !== undefined || u.wins !== undefined || u.kills !== undefined || u.tier !== undefined || u.medal !== undefined;
  if (!any) return true;
  return (u.level !== undefined && levelOf(r.xp) >= u.level)
    || (u.wins !== undefined && r.wins >= u.wins)
    || (u.kills !== undefined && r.kills >= u.kills)
    || (u.tier !== undefined && peakTier(r) >= u.tier)
    || (u.medal !== undefined && r.bestMedal >= u.medal);
}

/** A look with every piece the player may not wear put back to the default. */
export function allowedLook(look: number, r: Record_): number {
  return packLook(unpackLook(look).map((item, slot) => (WEARABLES[slot][item] && isUnlocked(WEARABLES[slot][item].unlock, r) ? item : 0)));
}

/** "Level 4", "Reach Gold", "25 wins"… */
export function unlockText(u: Unlock): string {
  if (u.level !== undefined) return `Level ${u.level}`;
  if (u.wins !== undefined) return `${u.wins} wins`;
  if (u.kills !== undefined) return `${u.kills} kills`;
  if (u.tier !== undefined) return `Reach ${TIERS[u.tier].name}`;
  if (u.medal !== undefined) return `Finish a season in ${TIERS[u.medal].name}`;
  return '';
}

/** Ratings move halfway back to the start when a season ends. */
export function seasonReset(rating: number, start: number): number {
  return start + (rating - start) / 2;
}
