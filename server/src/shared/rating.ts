// Skill rating (Elo). A free-for-all round counts as a match between every pair of rated
// players, decided by who finished higher; a team round is one match between the two teams'
// average ratings. Only people count: CPU players never move anyone's rating.

export const RATING_START = 1000;
export const RATING_FLOOR = 100;
/** Rated rounds before a player shows a rank. */
export const PLACEMENT_ROUNDS = 5;
/** Ratings move faster for new players, then settle. */
export const K_NEW = 40;
export const K_SETTLED = 20;
export const K_NEW_ROUNDS = 15;
/** A player has to be in a round for at least this share of it for it to count. */
export const RATED_MIN_SHARE = 0.5;
export const RATING_BOARD_SIZE = 20;
/** Quick Play prefers rooms whose players are within this many points of you. */
export const MATCH_RANGE = 300;
/** Leaving a rated round after this long in it counts as a loss. */
export const LEAVE_GRACE_SEC = 30;

export const TIERS = [
  { name: 'Bronze', min: 0, color: '#d08b57' },
  { name: 'Silver', min: 900, color: '#c5cde6' },
  { name: 'Gold', min: 1100, color: '#ffc94a' },
  { name: 'Platinum', min: 1300, color: '#5ee8d0' },
  { name: 'Diamond', min: 1500, color: '#7fb4ff' },
  { name: 'Master', min: 1700, color: '#ff6fd8' },
];

/** The chance that a player rated `a` beats one rated `b`. */
export function expected(a: number, b: number): number {
  return 1 / (1 + 10 ** ((b - a) / 400));
}

export function kFactor(ratedRounds: number): number {
  return ratedRounds < K_NEW_ROUNDS ? K_NEW : K_SETTLED;
}

export const placed = (ratedRounds: number) => ratedRounds >= PLACEMENT_ROUNDS;

export function tierOf(rating: number): (typeof TIERS)[number] {
  let tier = TIERS[0];
  for (const t of TIERS) if (rating >= t.min) tier = t;
  return tier;
}

export interface Rated {
  rating: number;
  ratedRounds: number;
}

/**
 * Rating changes for a free-for-all round. `place` is where each player finished (0 = first);
 * equal places are a draw between those two.
 */
export function ffaChanges(players: (Rated & { place: number })[]): number[] {
  const n = players.length;
  if (n < 2) return players.map(() => 0);
  return players.map((p, i) => {
    let sum = 0;
    players.forEach((q, j) => {
      if (i === j) return;
      const score = p.place < q.place ? 1 : p.place === q.place ? 0.5 : 0;
      sum += score - expected(p.rating, q.rating);
    });
    return (kFactor(p.ratedRounds) * sum) / (n - 1);
  });
}

/** Rating changes for a two-team round. `winner` is the winning team, or 0 for a draw. */
export function teamChanges(players: (Rated & { team: number })[], winner: number): number[] {
  const teams = [...new Set(players.map((p) => p.team))];
  if (teams.length !== 2) return players.map(() => 0);
  const avg = (team: number) => {
    const on = players.filter((p) => p.team === team);
    return on.reduce((s, p) => s + p.rating, 0) / on.length;
  };
  const ratingOf = new Map(teams.map((t) => [t, avg(t)]));
  return players.map((p) => {
    const other = teams.find((t) => t !== p.team)!;
    const score = winner === 0 ? 0.5 : winner === p.team ? 1 : 0;
    return kFactor(p.ratedRounds) * (score - expected(ratingOf.get(p.team)!, ratingOf.get(other)!));
  });
}

/** Leaving a rated round: a loss to every opponent still playing. */
export function leaverChange(me: Rated, opponents: number[]): number {
  if (opponents.length === 0) return 0;
  const sum = opponents.reduce((s, r) => s - expected(me.rating, r), 0);
  return (kFactor(me.ratedRounds) * sum) / opponents.length;
}

export function applyChange(rating: number, change: number): number {
  return Math.max(RATING_FLOOR, rating + change);
}
