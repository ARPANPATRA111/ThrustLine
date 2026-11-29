import { describe, expect, it } from 'vitest';
import { SUSPECT_HALF_LIFE_SEC, SUSPECT_LIMIT, banMinutes, banText, decayScore, strikeWeight } from './anticheat';

/** Score after `n` refusals of one kind, `gapSec` apart. */
function run(what: string, n: number, gapSec: number): number {
  let s = 0;
  for (let i = 0; i < n; i++) s = decayScore(s, gapSec) + strikeWeight(what);
  return s;
}

describe('anti-cheat scoring', () => {
  it('ignores what bad networks cause on their own', () => {
    expect(strikeWeight('sync: stale sequence')).toBe(0);
    expect(strikeWeight('hit claim: target is behind cover now')).toBe(0);
  });

  it('never suspends a laggy player: a corrected move every two seconds', () => {
    expect(run('move to (1,2) from (3,4) in 0.05 s', 600, 2)).toBeLessThan(SUSPECT_LIMIT);
  });

  it('suspends a speed hack within seconds', () => {
    // Every sync (20 a second) is corrected.
    let s = 0;
    let t = 0;
    while (s < SUSPECT_LIMIT && t < 30) { s = decayScore(s, 0.05) + strikeWeight('move'); t += 0.05; }
    expect(t).toBeLessThan(3);
  });

  it('suspends a rapid-fire hack', () => {
    expect(run('shot: too fast', 30, 0.1)).toBeGreaterThanOrEqual(SUSPECT_LIMIT);
  });

  it('suspends a tampered client on two malformed packets', () => {
    expect(run('sync: malformed shot', 2, 0.05)).toBeGreaterThanOrEqual(SUSPECT_LIMIT);
  });

  it('decays by half each half-life', () => {
    expect(decayScore(80, SUSPECT_HALF_LIFE_SEC)).toBeCloseTo(40);
    expect(decayScore(80, 0)).toBe(80);
  });

  it('makes repeat suspensions longer', () => {
    expect([1, 2, 3, 4, 9].map(banMinutes)).toEqual([15, 60, 1440, 10080, 10080]);
  });

  it('says how long is left', () => {
    expect(banText(15 * 60000, 0)).toContain('15 min');
    expect(banText(2 * 3600000, 0)).toContain('2 h');
    expect(banText(7 * 86400000, 0)).toContain('7 days');
  });
});
