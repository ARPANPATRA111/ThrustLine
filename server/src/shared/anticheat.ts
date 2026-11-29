// Anti-cheat scoring. The server already refuses anything impossible (a move too fast, a shot
// through a wall, a gun firing too quickly), so a cheat only ever gets corrected. This turns
// those refusals into a suspicion score: lag and packet loss cause a few, a speed hack or a
// modified client causes them all the time. The score decays, so honest players never pile up.

/** Suspicion that gets a player removed and suspended. */
export const SUSPECT_LIMIT = 100;
/** The score halves every this many seconds. */
export const SUSPECT_HALF_LIFE_SEC = 45;

/**
 * Weight per kind of refusal, matched by prefix. Refusals that bad networks cause on their own
 * (late packets, a target that moved behind cover) weigh nothing.
 */
const WEIGHTS: [prefix: string, weight: number][] = [
  ['sync: non-finite', 60],
  ['sync: malformed', 60],
  ['sync: stale', 0],
  ['move', 2],
  ['time:', 0.5],
  ['shot: too fast', 5],
  ['shot: origin', 4],
  ['shot: weapon not equipped', 3],
  ['shot: empty', 2],
  ['shot: reloading', 1],
  ['hit claim: target is behind cover', 0],
  ['hit claim', 0.25],
];

export function strikeWeight(what: string): number {
  for (const [prefix, w] of WEIGHTS) if (what.startsWith(prefix)) return w;
  return 1;
}

export function decayScore(score: number, elapsedSec: number): number {
  if (elapsedSec <= 0) return score;
  return score * Math.pow(0.5, elapsedSec / SUSPECT_HALF_LIFE_SEC);
}

/** Each suspension is longer than the last: 15 min, 1 h, 1 day, then a week. */
export function banMinutes(bans: number): number {
  if (bans <= 1) return 15;
  if (bans === 2) return 60;
  if (bans === 3) return 24 * 60;
  return 7 * 24 * 60;
}

/** "Suspended for unfair play for 14 more minutes" style wording. */
export function banText(untilMs: number, nowMs: number): string {
  const min = Math.max(1, Math.ceil((untilMs - nowMs) / 60000));
  const left = min < 60 ? `${min} min` : min < 48 * 60 ? `${Math.ceil(min / 60)} h` : `${Math.ceil(min / 1440)} days`;
  return `Suspended for unfair play. Try again in ${left}.`;
}
