// Player settings, saved in localStorage. Volumes are stored by the audio mixer itself.
import type { Action } from '../game/keys';

export type Quality = 'auto' | 'high' | 'low';

export interface Settings {
  quality: Quality;
  showDebug: boolean;
  lefty: boolean;
  name: string;
  /** The sticker on each number key (index into EMOTES). */
  quickStickers: number[];
  /** Comfort options, 0..1. */
  shake: number;
  particles: number;
  colorblind: boolean;
  /** The last loadout picked, used again in the next room. */
  primary: number;
  nade: number;
  /** Keys the player changed; everything else stays on the default. */
  keys: Partial<Record<Action, string>>;
  /** Jetpack trail (index into TRAILS). */
  trail: number;
  /** Finished (or skipped) the first-time training round. */
  trained: boolean;
  /** Server for new matches: 'auto' (lowest ping) or a region id. */
  region: string;
}

const KEY = 'tl:settings';

export function loadSettings(): Settings {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const defaults: Settings = { quality: 'auto', showDebug: false, lefty: false, name: '', quickStickers: [0, 1, 2, 3], shake: calm ? 0 : 1, particles: 1, colorblind: false, primary: 1, nade: 0, keys: {}, trail: 0, trained: false, region: 'auto' };
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return defaults;
  }
}

export function saveSettings(s: Settings): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}
