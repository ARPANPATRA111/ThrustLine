import { describe, expect, it } from 'vitest';
import { CHALLENGES, CHALLENGES_PER_DAY, advance, dailyChallenges, dayOf } from './challenges';

describe('daily challenges', () => {
  it('picks three different kinds every day, the same for everyone', () => {
    for (let day = 20_000; day < 20_400; day++) {
      const picks = dailyChallenges(day);
      expect(picks).toHaveLength(CHALLENGES_PER_DAY);
      expect(new Set(picks.map((i) => CHALLENGES[i].kind)).size).toBe(CHALLENGES_PER_DAY);
      expect(dailyChallenges(day)).toEqual(picks);
    }
  });

  it('changes from one day to the next', () => {
    const days = Array.from({ length: 30 }, (_, d) => dailyChallenges(20_000 + d).join());
    expect(new Set(days).size).toBeGreaterThan(10);
  });

  it('uses every challenge in the pool over a month or two', () => {
    const seen = new Set<number>();
    for (let d = 0; d < 60; d++) dailyChallenges(20_000 + d).forEach((i) => seen.add(i));
    expect(seen.size).toBe(CHALLENGES.length);
  });

  it('counts a round toward each kind', () => {
    const round = { kills: 7, deaths: 3, score: 650, won: true };
    const by = (kind: string) => CHALLENGES.find((c) => c.kind === kind)!;
    expect(advance(by('kills'), 10, round)).toBe(17);
    expect(advance(by('wins'), 0, round)).toBe(1);
    expect(advance(by('rounds'), 2, round)).toBe(3);
    expect(advance(by('bestRound'), 9, round)).toBe(9);
    expect(advance(by('roundScore'), 300, round)).toBe(650);
    expect(advance(by('positive'), 0, { ...round, deaths: 7 })).toBe(0);
  });

  it('starts a new day at midnight UTC', () => {
    expect(dayOf(Date.UTC(2026, 10, 29, 23, 59))).toBe(dayOf(Date.UTC(2026, 10, 29, 0, 0)));
    expect(dayOf(Date.UTC(2026, 10, 30, 0, 0))).toBe(dayOf(Date.UTC(2026, 10, 29)) + 1);
  });
});
