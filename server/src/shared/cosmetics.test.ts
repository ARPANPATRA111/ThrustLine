import { describe, expect, it } from 'vitest';
import { WEARABLES, allowedLook, isUnlocked, packLook, seasonReset, unpackLook, type Record_ } from './cosmetics';

const fresh: Record_ = { xp: 0, wins: 0, kills: 0, peakRating: 1000, ratedRounds: 0, bestMedal: -1 };

describe('looks', () => {
  it('pack and unpack every slot', () => {
    const items = [9, 6, 7, 5, 6];
    expect(unpackLook(packLook(items))).toEqual(items);
    expect(unpackLook(0)).toEqual([0, 0, 0, 0, 0]);
  });

  it('fit every catalogue index in a slot', () => {
    for (const slot of WEARABLES) expect(slot.length).toBeLessThan(64);
  });

  it('strip pieces a new player has not earned', () => {
    expect(allowedLook(packLook([5, 3, 2, 1, 2]), fresh)).toBe(0);
  });

  it('keep pieces unlocked by level, wins, rank and season medals', () => {
    const vet: Record_ = { xp: 100 * 100, wins: 12, kills: 10, peakRating: 1320, ratedRounds: 20, bestMedal: 2 };
    expect(allowedLook(packLook([7, 4, 6, 4, 3]), vet)).toBe(packLook([7, 4, 6, 4, 3]));
    expect(isUnlocked(WEARABLES[0][9].unlock, vet)).toBe(false); // Master crest
    expect(isUnlocked(WEARABLES[4][4].unlock, vet)).toBe(false); // Platinum medal
  });

  it('do not count a peak before placement', () => {
    expect(isUnlocked(WEARABLES[1][4].unlock, { ...fresh, peakRating: 1600, ratedRounds: 2 })).toBe(false);
  });
});

describe('season reset', () => {
  it('moves ratings halfway back to the start', () => {
    expect(seasonReset(1400, 1000)).toBe(1200);
    expect(seasonReset(800, 1000)).toBe(900);
  });
});
