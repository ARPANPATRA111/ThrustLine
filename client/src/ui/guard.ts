// Keeps one bad frame or one odd server row from taking the whole game down. Errors are logged
// once each and kept in localStorage for bug reports; only a steady stream of them (the game is
// clearly stuck) asks the player to reload.

const LOG_KEY = 'tl:errors';
const WINDOW_MS = 5000;
const FATAL_COUNT = 60;

const seen = new Set<string>();
const recent: number[] = [];
let fatal: ((message: string) => void) | null = null;
let sink: ((place: string, message: string) => void) | null = null;
let fatalShown = false;

function remember(where: string, message: string): void {
  try {
    const log = JSON.parse(localStorage.getItem(LOG_KEY) ?? '[]') as unknown[];
    log.push({ t: new Date().toISOString(), where, message: message.slice(0, 240) });
    localStorage.setItem(LOG_KEY, JSON.stringify(log.slice(-20)));
  } catch { /* storage full or blocked */ }
}

export function reportError(where: string, e: unknown): void {
  const message = e instanceof Error ? e.message : String(e);
  const key = `${where}:${message}`;
  if (!seen.has(key)) {
    seen.add(key);
    console.error(`[thrustline] ${where}`, e);
    remember(where, message);
    try { sink?.(where, message); } catch { /* reporting must never throw */ }
  }
  const now = performance.now();
  recent.push(now);
  while (recent.length && now - recent[0] > WINDOW_MS) recent.shift();
  if (recent.length >= FATAL_COUNT && !fatalShown) {
    fatalShown = true;
    fatal?.(message);
  }
}

/** Run `fn`, reporting instead of throwing. */
export function guard<A extends unknown[]>(where: string, fn: (...args: A) => void): (...args: A) => void {
  return (...args: A) => {
    try {
      fn(...args);
    } catch (e) {
      reportError(where, e);
    }
  };
}

/** Where the first report of each error goes besides the console (the server). */
export function setErrorSink(fn: (place: string, message: string) => void): void {
  sink = fn;
}

/** The last errors this device saw, newest last. */
export function errorLog(): unknown[] {
  try { return JSON.parse(localStorage.getItem(LOG_KEY) ?? '[]') as unknown[]; } catch { return []; }
}

export function installGuards(onFatal: (message: string) => void): void {
  fatal = onFatal;
  window.addEventListener('error', (e) => reportError('window', e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => reportError('promise', e.reason));
}

/** Let the player carry on after the recovery panel was dismissed. */
export function resetFatal(): void {
  fatalShown = false;
  recent.length = 0;
}
