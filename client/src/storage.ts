// Some browsers refuse storage outright (all cookies blocked) and throw on every access. The
// game then keeps its settings and login in memory, for this visit only.
class MemoryStorage implements Storage {
  [name: string]: unknown;
  private items = new Map<string, string>();
  get length(): number { return this.items.size; }
  key(i: number): string | null { return [...this.items.keys()][i] ?? null; }
  getItem(k: string): string | null { return this.items.get(k) ?? null; }
  setItem(k: string, v: string): void { this.items.set(k, String(v)); }
  removeItem(k: string): void { this.items.delete(k); }
  clear(): void { this.items.clear(); }
}

for (const name of ['localStorage', 'sessionStorage'] as const) {
  try {
    window[name].setItem('tl:probe', '1');
    window[name].removeItem('tl:probe');
  } catch {
    Object.defineProperty(window, name, { value: new MemoryStorage(), configurable: true });
  }
}

export {};
