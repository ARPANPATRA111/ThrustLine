// How ratings look wherever a player appears: lobby, scoreboard, room list and profile.
import { PLACEMENT_ROUNDS, placed, tierOf } from '@shared/rating';

/** A small tier badge for a shown rating (0 = still placing, which shows nothing). */
export function tierTag(rating: number, withNumber = false): string {
  if (rating <= 0) return '';
  const t = tierOf(rating);
  return `<span class="tier-tag" style="--t:${t.color}" title="Rating ${rating}">${t.name}${withNumber ? ` ${rating}` : ''}</span>`;
}

/** "Gold 1240", or how far through placement the player is. */
export function rankText(rating: number, ratedRounds: number): string {
  return placed(ratedRounds) ? `${tierOf(rating).name} ${Math.round(rating)}` : `Placement ${ratedRounds}/${PLACEMENT_ROUNDS}`;
}
