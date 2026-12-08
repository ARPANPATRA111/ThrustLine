// The locker: a preview of your pilot and every wearable, with what unlocks the locked ones.
import { SLOT_NAMES, WEARABLES, isUnlocked, packLook, unlockText, unpackLook, type Record_ } from '@shared/cosmetics';
import { HAT_ANCHOR_Y, drawPart } from '../render/atlas';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const OUTLINE = '#0b1020';
/** Atlas part for an item, or null for the bare default. */
const PART = ['hat', 'eyes', 'suit', 'boot', 'medal'];
const partName = (slot: number, item: number) => (item ? `${PART[slot]}${item}` : null);

export interface LockerDeps {
  icon(name: string): string;
  /** The player's own record, or null before their first round. */
  record(): Record_ | null;
  look(): number;
  color(): string;
  wear(look: number): void;
  click(): void;
}

export class Locker {
  private slot = 0;

  constructor(private d: LockerDeps) {
    $('locker-slots').innerHTML = [...SLOT_NAMES, 'Trail'].map((n, i) => `<button type="button" class="chip${i === 0 ? ' on' : ''}" data-slot="${i}">${n}</button>`).join('');
    $('locker-slots').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-slot]');
      if (!b) return;
      d.click();
      this.slot = Number(b.dataset.slot);
      this.render();
    });
    $('locker-items').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-item]');
      if (!b || b.classList.contains('locked')) return;
      d.click();
      const items = unpackLook(d.look());
      items[this.slot] = Number(b.dataset.item);
      d.wear(packLook(items));
    });
  }

  render(): void {
    const trails = this.slot === SLOT_NAMES.length;
    document.querySelectorAll<HTMLButtonElement>('#locker-slots .chip').forEach((c) => c.classList.toggle('on', Number(c.dataset.slot) === this.slot));
    $('locker-items').classList.toggle('hidden', trails);
    $('trail-list').classList.toggle('hidden', !trails);
    drawPilot($<HTMLCanvasElement>('locker-preview'), this.d.look(), this.d.color());
    if (trails) return;
    const rec = this.d.record();
    const worn = unpackLook(this.d.look())[this.slot];
    $('locker-items').innerHTML = WEARABLES[this.slot].map((w, i) => {
      const open = i === 0 || (!!rec && isUnlocked(w.unlock, rec));
      const name = partName(this.slot, i);
      const img = name ? `<img src="${this.d.icon(name)}" alt="">` : '<i class="bare"></i>';
      return `<button type="button" data-item="${i}" class="trail item${worn === i ? ' on' : ''}${open ? '' : ' locked'}">${img}<b>${w.name}</b><small>${open ? (worn === i ? 'Wearing' : 'Unlocked') : unlockText(w.unlock)}</small></button>`;
    }).join('');
  }
}

/** The soldier as the game draws it, facing right, in the player's colour. */
export function drawPilot(canvas: HTMLCanvasElement, look: number, color: string): void {
  const g = canvas.getContext('2d')!;
  const scale = canvas.height / 72;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.translate(canvas.width / 2 - 6 * scale, canvas.height - 4 * scale);
  g.scale(scale, scale);
  const items = unpackLook(look);
  const body = (x: number, y: number, w: number, h: number, r: number, fill: string) => {
    g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = fill; g.fill(); g.lineWidth = 2; g.strokeStyle = OUTLINE; g.stroke();
  };
  drawPart(g, 'jetpack', -10, -30);
  for (const x of [-4, 4]) {
    drawPart(g, 'leg', x, -18, 0.5, 0.1);
    const boot = partName(3, items[3]);
    if (boot) drawPart(g, boot, x, -8, 0.5, 0);
  }
  body(-9, -40, 18, 24, 8, color);
  const suit = partName(2, items[2]);
  if (suit) drawPart(g, suit, 0, -28);
  const medal = partName(4, items[4]);
  if (medal) drawPart(g, medal, -3, -23);
  body(-9, -51, 20, 18, 8, color);
  drawPart(g, partName(1, items[1]) ?? 'visor', 2, -42, 0.2, 0.5);
  const hat = partName(0, items[0]);
  if (hat) drawPart(g, hat, 1, -47, 0.5, HAT_ANCHOR_Y[items[0]] ?? 1);
  body(0, -32.5, 12, 5, 2.5, color);
  drawPart(g, 'w1', 13, -30, 0.15, 0.5);
}
