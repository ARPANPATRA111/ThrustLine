// The windows that open over the menus and the match. This keeps track of which one is on top,
// moves the keyboard focus into it, and takes everything underneath out of the tab order.

const $ = (id: string) => document.getElementById(id)!;

/** Every window, in the order they stack. */
const STACK = ['scr-loadout', 'scr-board', 'scr-menu', 'scr-settings', 'scr-howto', 'scr-season', 'scr-rooms', 'scr-report', 'ov-crash'];
const SCREENS = ['scr-loading', 'scr-home', 'scr-lobby', 'scr-game'];

const shown = (id: string) => !$(id).classList.contains('hidden');

export class Modals {
  private last: string | null = null;
  private opener: HTMLElement | null = null;

  /** `peek`: the window is only being glanced at (a held scoreboard), so the game stays live. */
  constructor(private peek: (id: string) => boolean, private changed: (top: string | null) => void) {
    for (const id of STACK) {
      const el = $(id);
      const card = el.querySelector<HTMLElement>('.card')!;
      card.tabIndex = -1;
      if (!el.hasAttribute('role')) el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      const title = card.querySelector('h2');
      if (title && !el.hasAttribute('aria-labelledby')) {
        title.id ||= `${id}-title`;
        el.setAttribute('aria-labelledby', title.id);
      }
    }
    const watch = new MutationObserver(() => this.sync());
    for (const id of [...STACK, ...SCREENS]) watch.observe($(id), { attributes: true, attributeFilter: ['class'] });
    this.sync();
  }

  /** The window on top, if any. */
  top(): string | null {
    return STACK.filter(shown).at(-1) ?? null;
  }

  close(id: string): void {
    $(id).classList.add('hidden');
  }

  sync(): void {
    const top = this.top();
    const live = top === null || this.peek(top);
    for (const id of SCREENS) $(id).inert = !live;
    $('emote-dock').inert = !live;
    for (const id of STACK) $(id).inert = !live && id !== top;
    if (top !== this.last) {
      const active = document.activeElement;
      if (this.last === null && active instanceof HTMLButtonElement) this.opener = active;
      if (top && !live) {
        $(top).querySelector<HTMLElement>('.card')!.focus({ preventScroll: true });
      } else if (!top) {
        // Back to the button that opened it, unless the match has the keyboard now.
        const back = this.opener;
        this.opener = null;
        if (back?.isConnected && back.checkVisibility() && !shown('scr-game')) back.focus({ preventScroll: true });
        else if (active instanceof HTMLElement && active !== document.body && !(active instanceof HTMLInputElement)) active.blur();
      }
      this.last = top;
    }
    this.changed(top);
  }
}
