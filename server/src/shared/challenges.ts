// Daily challenges: three a day, the same for everyone, picked from the pool by the UTC date.
// Progress comes from finished rounds, so a challenge can only move when a round pays out.

export type ChallengeKind = 'kills' | 'wins' | 'rounds' | 'bestRound' | 'roundScore' | 'positive';

export interface Challenge {
  text: string;
  kind: ChallengeKind;
  goal: number;
  xp: number;
}

export const CHALLENGES: Challenge[] = [
  { text: 'Get 15 kills', kind: 'kills', goal: 15, xp: 60 },
  { text: 'Get 30 kills', kind: 'kills', goal: 30, xp: 100 },
  { text: 'Win a round', kind: 'wins', goal: 1, xp: 80 },
  { text: 'Win 2 rounds', kind: 'wins', goal: 2, xp: 120 },
  { text: 'Finish 3 rounds', kind: 'rounds', goal: 3, xp: 50 },
  { text: 'Get 6 kills in one round', kind: 'bestRound', goal: 6, xp: 70 },
  { text: 'Get 10 kills in one round', kind: 'bestRound', goal: 10, xp: 110 },
  { text: 'Score 800 in one round', kind: 'roundScore', goal: 800, xp: 80 },
  { text: 'Finish 2 rounds with more kills than deaths', kind: 'positive', goal: 2, xp: 90 },
];

export const CHALLENGES_PER_DAY = 3;

export function dayOf(ms: number): number {
  return Math.floor(ms / 86_400_000);
}

/** Today's picks: indexes into CHALLENGES, all different, the same for every player. */
export function dailyChallenges(day: number): number[] {
  const picks: number[] = [];
  let seed = (day * 2654435761) >>> 0;
  while (picks.length < CHALLENGES_PER_DAY) {
    seed = (Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9e3779b9) >>> 0;
    const i = seed % CHALLENGES.length;
    // At most one challenge of a kind, so a day never asks for the same thing twice.
    if (!picks.some((p) => CHALLENGES[p].kind === CHALLENGES[i].kind)) picks.push(i);
  }
  return picks;
}

export interface RoundStats {
  kills: number;
  deaths: number;
  score: number;
  won: boolean;
}

/** New progress on one challenge after a finished round. */
export function advance(c: Challenge, progress: number, r: RoundStats): number {
  switch (c.kind) {
    case 'kills': return progress + r.kills;
    case 'wins': return progress + (r.won ? 1 : 0);
    case 'rounds': return progress + 1;
    case 'bestRound': return Math.max(progress, r.kills);
    case 'roundScore': return Math.max(progress, r.score);
    case 'positive': return progress + (r.kills > r.deaths ? 1 : 0);
  }
}
