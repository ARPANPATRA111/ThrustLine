// Short messages. One shows at a time: an error at once, news in turn, and a repeat only keeps
// the message on screen longer. Nothing here takes a click except an action button.

export interface ToastAction {
  label: string;
  run: () => void;
}

interface Item {
  msg: string;
  kind: 'error' | 'info';
  action?: ToastAction;
}

const SHOW_MS = 3500;
const ACTION_MS = 10_000;
/** The least a message stays up when others are waiting behind it. */
const DWELL_MS = 1500;
const ACTION_DWELL_MS = 5000;
const MAX_WAITING = 4;

export class Toasts {
  private waiting: Item[] = [];
  private shown: { item: Item; el: HTMLElement; since: number; timer: ReturnType<typeof setTimeout> } | null = null;

  constructor(private root: HTMLElement) {}

  show(msg: string, kind: 'error' | 'info' = 'error', action?: ToastAction): void {
    if (this.shown?.item.msg === msg) {
      this.shown.since = performance.now();
      this.schedule();
      return;
    }
    if (this.waiting.some((w) => w.msg === msg)) return;
    const item: Item = { msg, kind, action };
    if (kind === 'error' && this.shown) {
      const cut = this.shown.item;
      this.clear();
      if (cut.action) this.waiting.unshift(cut); // an invite comes back after the error
    }
    if (this.shown) {
      this.waiting.push(item);
      if (this.waiting.length > MAX_WAITING) this.waiting.shift();
      this.schedule();
    } else {
      this.paint(item);
    }
  }

  private paint(item: Item): void {
    const el = document.createElement('div');
    el.className = item.kind === 'info' ? 'toast info' : 'toast';
    el.setAttribute('role', item.kind === 'error' ? 'alert' : 'status');
    el.append(Object.assign(document.createElement('span'), { textContent: item.msg }));
    const action = item.action;
    if (action) {
      const b = document.createElement('button');
      b.className = 'btn primary sm';
      b.textContent = action.label;
      b.addEventListener('click', () => { this.next(); action.run(); });
      el.appendChild(b);
    }
    this.root.appendChild(el);
    this.shown = { item, el, since: performance.now(), timer: 0 as unknown as ReturnType<typeof setTimeout> };
    this.schedule();
  }

  /** Time the current message out, sooner when something is waiting. */
  private schedule(): void {
    const s = this.shown;
    if (!s) return;
    clearTimeout(s.timer);
    const full = s.item.action ? ACTION_MS : SHOW_MS;
    const stay = this.waiting.length ? (s.item.action ? ACTION_DWELL_MS : DWELL_MS) : full;
    s.timer = setTimeout(() => this.next(), Math.max(0, stay - (performance.now() - s.since)));
  }

  private clear(): void {
    if (!this.shown) return;
    clearTimeout(this.shown.timer);
    this.shown.el.remove();
    this.shown = null;
  }

  private next(): void {
    this.clear();
    const item = this.waiting.shift();
    if (item) this.paint(item);
  }
}
