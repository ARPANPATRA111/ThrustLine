// Menus with a gamepad: the D-pad moves between buttons, A presses, B goes back, Start opens the
// pause menu. During play the D-pad is unused, so on the death screen it can pick a loadout.

const PAD_A = 0, PAD_B = 1, PAD_START = 9, PAD_UP = 12, PAD_DOWN = 13, PAD_LEFT = 14, PAD_RIGHT = 15;
const REPEAT_FIRST_MS = 380;
const REPEAT_MS = 130;

export interface PadNavDeps {
  /** Where the D-pad moves right now, or null while the match has the pad. */
  scope(): HTMLElement | null;
  back(): void;
  menu(): void;
}

interface Spot {
  el: HTMLElement;
  x: number;
  y: number;
}

export class PadNav {
  private was: boolean[] = [];
  private repeatAt = 0;
  private running = false;

  constructor(private d: PadNavDeps) {
    window.addEventListener('gamepadconnected', () => this.start());
    window.addEventListener('pointerdown', () => document.body.classList.remove('pad-nav'), true);
    if (navigator.getGamepads?.().some((p) => p?.connected)) this.start();
  }

  private start(): void {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      const pad = navigator.getGamepads?.().find((p) => p?.connected);
      if (!pad) {
        this.running = false;
        return;
      }
      this.poll(pad);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private poll(pad: Gamepad): void {
    const held = pad.buttons.map((b) => b.pressed);
    const hit = (i: number) => !!held[i] && !this.was[i];
    const dir = [PAD_UP, PAD_DOWN, PAD_LEFT, PAD_RIGHT].find((i) => held[i]);
    const now = performance.now();
    let step = false;
    if (dir !== undefined) {
      if (hit(dir)) {
        step = true;
        this.repeatAt = now + REPEAT_FIRST_MS;
      } else if (now >= this.repeatAt) {
        step = true;
        this.repeatAt = now + REPEAT_MS;
      }
    }
    const [a, b, start] = [hit(PAD_A), hit(PAD_B), hit(PAD_START)];
    this.was = held;
    if (start) {
      this.d.menu();
      return;
    }
    const scope = this.d.scope();
    if (!scope) return;
    if (step) this.move(scope, dir!);
    else if (a) this.press(scope);
    else if (b) this.d.back();
  }

  private spots(scope: HTMLElement): Spot[] {
    const out: Spot[] = [];
    for (const el of scope.querySelectorAll<HTMLElement>('button, input, select')) {
      if ((el as HTMLButtonElement).disabled || el.closest('[inert]')) continue;
      const box = el.closest<HTMLElement>('label.tog') ?? el; // the checkbox itself is invisible
      if (!box.checkVisibility()) continue;
      const r = box.getBoundingClientRect();
      if (r.width > 0) out.push({ el, x: r.left + r.width / 2, y: r.top + r.height / 2 });
    }
    return out;
  }

  private move(scope: HTMLElement, dir: number): void {
    document.body.classList.add('pad-nav');
    const spots = this.spots(scope);
    if (!spots.length) return;
    const from = spots.find((s) => s.el === document.activeElement);
    if (!from) {
      const first = spots.find((s) => s.el.matches('.sel, .primary')) ?? spots[0];
      first.el.focus();
      return;
    }
    const across = dir === PAD_LEFT || dir === PAD_RIGHT;
    const sign = dir === PAD_RIGHT || dir === PAD_DOWN ? 1 : -1;
    if (across && from.el instanceof HTMLInputElement && from.el.type === 'range') {
      if (sign > 0) from.el.stepUp();
      else from.el.stepDown();
      from.el.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    let best: Spot | null = null;
    let bestCost = Infinity;
    for (const s of spots) {
      const ahead = (across ? s.x - from.x : s.y - from.y) * sign;
      const aside = Math.abs(across ? s.y - from.y : s.x - from.x);
      if (ahead < 4) continue;
      const cost = ahead + aside * (across ? 4 : 1.5);
      if (cost < bestCost) {
        best = s;
        bestCost = cost;
      }
    }
    if (best) {
      best.el.focus();
      best.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  private press(scope: HTMLElement): void {
    const el = document.activeElement;
    if (el instanceof HTMLElement && el !== scope && scope.contains(el) && el.matches('button, input')) el.click();
  }
}
