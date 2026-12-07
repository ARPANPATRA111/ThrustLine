import { describe, expect, it } from 'vitest';
import { K_NEW, K_SETTLED, PLACEMENT_ROUNDS, RATING_FLOOR, applyChange, expected, ffaChanges, kFactor, leaverChange, placed, teamChanges, tierOf } from './rating';

const settled = (rating: number) => ({ rating, ratedRounds: 50 });
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe('expected score', () => {
  it('is even between equals and adds up to one', () => {
    expect(expected(1200, 1200)).toBe(0.5);
    expect(expected(1400, 1000) + expected(1000, 1400)).toBeCloseTo(1);
    expect(expected(1400, 1000)).toBeCloseTo(0.909, 2);
  });
});

describe('free-for-all', () => {
  it('moves the winner up and the loser down by the same amount', () => {
    const [a, b] = ffaChanges([{ ...settled(1000), place: 0 }, { ...settled(1000), place: 1 }]);
    expect(a).toBeCloseTo(K_SETTLED / 2);
    expect(b).toBeCloseTo(-K_SETTLED / 2);
  });

  it('pays more for an upset than for the expected result', () => {
    const [upset] = ffaChanges([{ ...settled(1000), place: 0 }, { ...settled(1400), place: 1 }]);
    const [favourite] = ffaChanges([{ ...settled(1400), place: 0 }, { ...settled(1000), place: 1 }]);
    expect(upset).toBeGreaterThan(favourite);
  });

  it('is zero-sum when everyone has the same K', () => {
    const changes = ffaChanges([1100, 950, 1300, 1000].map((r, place) => ({ ...settled(r), place })));
    expect(sum(changes)).toBeCloseTo(0);
    expect(changes[0]).toBeGreaterThan(0);
    expect(changes[3]).toBeLessThan(0);
  });

  it('treats a shared place as a draw', () => {
    expect(ffaChanges([{ ...settled(1000), place: 0 }, { ...settled(1000), place: 0 }])).toEqual([0, 0]);
  });

  it('needs two players', () => {
    expect(ffaChanges([{ ...settled(1000), place: 0 }])).toEqual([0]);
  });
});

describe('teams', () => {
  it('uses team averages, so everyone on a side moves the same way', () => {
    const players = [
      { ...settled(1000), team: 1 },
      { ...settled(1200), team: 1 },
      { ...settled(1100), team: 2 },
    ];
    const [a, b, c] = teamChanges(players, 1);
    expect(a).toBeCloseTo(K_SETTLED / 2);
    expect(b).toBeCloseTo(a);
    expect(c).toBeCloseTo(-K_SETTLED / 2);
  });

  it('does nothing when only one side has rated players', () => {
    expect(teamChanges([{ ...settled(1000), team: 1 }, { ...settled(1000), team: 1 }], 1)).toEqual([0, 0]);
  });

  it('moves the favourite down on a draw', () => {
    const [fav, under] = teamChanges([{ ...settled(1400), team: 1 }, { ...settled(1000), team: 2 }], 0);
    expect(fav).toBeLessThan(0);
    expect(under).toBeGreaterThan(0);
  });
});

describe('progression', () => {
  it('moves new players faster', () => {
    expect(kFactor(0)).toBe(K_NEW);
    expect(kFactor(100)).toBe(K_SETTLED);
  });

  it('shows a rank only after placement', () => {
    expect(placed(PLACEMENT_ROUNDS - 1)).toBe(false);
    expect(placed(PLACEMENT_ROUNDS)).toBe(true);
  });

  it('never drops below the floor', () => {
    expect(applyChange(RATING_FLOOR + 5, -40)).toBe(RATING_FLOOR);
  });

  it('names a tier for every rating', () => {
    expect(tierOf(0).name).toBe('Bronze');
    expect(tierOf(1000).name).toBe('Silver');
    expect(tierOf(1100).name).toBe('Gold');
    expect(tierOf(2500).name).toBe('Master');
  });
});

describe('leaving a rated round', () => {
  it('costs what finishing last would have', () => {
    const others = [1000, 1200, 900];
    const last = ffaChanges([{ ...settled(1000), place: 3 }, ...others.map((r, i) => ({ ...settled(r), place: i }))])[0];
    expect(leaverChange(settled(1000), others)).toBeCloseTo(last);
  });

  it('is never a gain, and costs nothing with nobody left to play', () => {
    expect(leaverChange(settled(1600), [800])).toBeLessThan(0);
    expect(leaverChange(settled(1000), [])).toBe(0);
  });
});
