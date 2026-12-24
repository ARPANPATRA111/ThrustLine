// Sticker wheel. Hold the emote button, slide toward a sticker and let go: one gesture, even
// with the other thumb on a stick. A quick tap opens the wheel so a sticker can be tapped instead.
// Direction is measured from where the finger came down, so the wheel can sit anywhere on screen.

const DEAD_ZONE = 18;
/** Shorter than this with no slide counts as a tap. */
const TAP_MS = 280;

export interface WheelOptions {
  send(index: number): void;
  locked(index: number): boolean;
  click(): void;
}

export class EmoteWheel {
  private items: HTMLButtonElement[];
  private label: HTMLElement;
  private originX = 0;
  private originY = 0;
  private pressedAt = 0;
  private dragId: number | null = null;
  private sel = -1;
  private sticky = false;

  /** `images` gives each item a picture; without one the item shows its name. */
  constructor(private wheel: HTMLElement, private button: HTMLElement, private names: readonly string[], images: readonly string[] | null, private opts: WheelOptions) {
    const n = names.length;
    wheel.innerHTML = names.map((name, i) => {
      const a = -90 + (360 / n) * i;
      const [x, y] = [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)].map((v) => v.toFixed(3));
      const face = images ? `<img src="${images[i]}" alt="" draggable="false">` : `<span>${name}</span>`;
      return `<button type="button" data-emote="${i}" role="menuitem" aria-label="${name}" style="--a:${a}deg;--x:${x};--y:${y}"${images ? '' : ' class="text"'}>${face}</button>`;
    }).join('') + '<span class="ew-label"></span>';
    this.items = [...wheel.querySelectorAll<HTMLButtonElement>('button[data-emote]')];
    this.label = wheel.querySelector('.ew-label')!;

    button.addEventListener('pointerdown', (e) => this.down(e));
    button.addEventListener('pointermove', (e) => this.move(e));
    button.addEventListener('pointerup', (e) => this.up(e));
    button.addEventListener('pointercancel', () => this.close());
    button.addEventListener('click', (e) => { if (e.detail === 0) this.toggle(); }); // keyboard
    // Open by a tap: the stickers themselves take the next tap.
    wheel.addEventListener('pointerdown', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-emote]');
      e.preventDefault();
      e.stopPropagation();
      if (b) this.fire(Number(b.dataset.emote));
      else this.close();
    });
    wheel.addEventListener('click', (e) => {
      if (e.detail !== 0) return;
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-emote]');
      if (b) this.fire(Number(b.dataset.emote));
    });
    window.addEventListener('pointerdown', (e) => {
      if (this.isOpen && this.sticky && !wheel.contains(e.target as Node) && !button.contains(e.target as Node)) this.close();
    }, true);
  }

  get isOpen(): boolean {
    return !this.wheel.classList.contains('hidden');
  }

  /** Locked stickers are drawn dimmed and say what unlocks them. */
  paintLocks(title: (i: number) => string): void {
    this.items.forEach((b, i) => {
      b.classList.toggle('locked', this.opts.locked(i));
      b.title = title(i);
    });
  }

  /** Open in the middle of the screen (keyboard and gamepad), or close. */
  toggle(): void {
    if (this.isOpen) { this.close(); return; }
    this.opts.click();
    this.openAt(window.innerWidth / 2, window.innerHeight / 2, true);
  }

  close(): void {
    this.wheel.classList.add('hidden');
    this.button.classList.remove('on');
    this.dragId = null;
    this.highlight(-1);
  }

  private openAt(x: number, y: number, sticky: boolean): void {
    this.sticky = sticky;
    this.wheel.classList.remove('hidden');
    this.button.classList.add('on');
    // Keep the whole wheel on screen, however close to an edge the button sits.
    const rx = this.wheel.offsetWidth / 2 + 6;
    const ry = this.wheel.offsetHeight / 2 + 6;
    const cx = Math.min(Math.max(x, rx), window.innerWidth - rx);
    const cy = Math.min(Math.max(y, ry), window.innerHeight - ry);
    this.wheel.style.left = `${Math.round(cx)}px`;
    this.wheel.style.top = `${Math.round(cy)}px`;
    this.highlight(-1);
  }

  private down(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    if (this.isOpen && this.sticky) { this.close(); return; }
    this.button.setPointerCapture(e.pointerId);
    this.dragId = e.pointerId;
    this.originX = e.clientX;
    this.originY = e.clientY;
    this.pressedAt = performance.now();
    this.opts.click();
    this.openAt(e.clientX, e.clientY, false);
  }

  private move(e: PointerEvent): void {
    if (e.pointerId !== this.dragId) return;
    const dx = e.clientX - this.originX;
    const dy = e.clientY - this.originY;
    if (Math.hypot(dx, dy) < DEAD_ZONE) { this.highlight(-1); return; }
    const n = this.items.length;
    const step = (Math.PI * 2) / n;
    // Item 0 is at the top and the rest run clockwise.
    const a = Math.atan2(dy, dx) + Math.PI / 2;
    this.highlight(((Math.round(a / step) % n) + n) % n);
  }

  private up(e: PointerEvent): void {
    if (e.pointerId !== this.dragId) return;
    this.dragId = null;
    if (this.sel >= 0) { this.fire(this.sel); return; }
    if (performance.now() - this.pressedAt < TAP_MS) this.sticky = true; // stays open for a tap
    else this.close();
  }

  private highlight(i: number): void {
    if (i === this.sel) return;
    this.sel = i;
    this.items.forEach((b, k) => b.classList.toggle('sel', k === i));
    this.label.textContent = i >= 0 ? this.names[i] : '';
    if (i >= 0) navigator.vibrate?.(8);
  }

  private fire(i: number): void {
    this.close();
    this.opts.send(i);
  }
}
