// The game servers a player can use. The first is home: it keeps everyone's progress. Others
// only host matches, nearer to some players (see "Regions" in server/src/index.ts).
//   VITE_REGIONS='[{"id":"asia","name":"Asia","uri":"wss://...","db":"thrustline","codeFirst":"ABCDEFGHJKM"}, ...]'
// Without it there is one server, from VITE_STDB_URI and VITE_STDB_DB.

export interface Region {
  id: string;
  name: string;
  uri: string;
  db: string;
  /** First letters of this server's room codes; empty means any. */
  codeFirst: string;
}

function parse(): Region[] {
  const fallback: Region[] = [{ id: 'home', name: 'Home', uri: import.meta.env.VITE_STDB_URI ?? 'ws://localhost:3000', db: import.meta.env.VITE_STDB_DB ?? 'thrustline-dev', codeFirst: '' }];
  const raw = import.meta.env.VITE_REGIONS as string | undefined;
  if (!raw) return fallback;
  try {
    const list = JSON.parse(raw) as Region[];
    return Array.isArray(list) && list.length > 0 ? list.map((r) => ({ ...r, codeFirst: r.codeFirst ?? '' })) : fallback;
  } catch {
    return fallback;
  }
}

export const REGIONS: Region[] = parse();
export const HOME: Region = REGIONS[0];

export function regionById(id: string): Region | undefined {
  return REGIONS.find((r) => r.id === id);
}

/** The server a room code belongs to. */
export function regionOfCode(code: string): Region {
  const first = code.charAt(0).toUpperCase();
  return REGIONS.find((r) => r.codeFirst && r.codeFirst.includes(first)) ?? HOME;
}

function httpBase(uri: string): string {
  return uri.replace(/^ws/, 'http').replace(/\/+$/, '');
}

/** Round trip to a server in ms (best of a few), or Infinity if it does not answer. */
export async function measurePing(r: Region, tries = 3): Promise<number> {
  let best = Infinity;
  for (let i = 0; i < tries; i++) {
    const t0 = performance.now();
    try {
      await fetch(`${httpBase(r.uri)}/v1/ping`, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(4000) });
      best = Math.min(best, performance.now() - t0);
    } catch {
      // unreachable this time
    }
  }
  return best;
}
