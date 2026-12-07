// The public room list: Quick Play rooms and the custom rooms their hosts made public.
import * as C from '@shared/config';
import { MAP_NAMES } from '@shared/map';
import { RATING_START } from '@shared/rating';
import type { RoomListing } from '../module_bindings/types';
import { escapeHtml } from './hud';
import { tierTag } from './rank';

/** Indexed by the room's objective. */
export const OBJECTIVE_NAMES = ['Deathmatch', 'King of the Hill', 'Capture the Flag'];
const STATE_NAMES = ['In the lobby', 'Playing', 'Round over', 'Starting'];

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export interface RoomBrowserDeps {
  dev: boolean;
  join(code: string): Promise<boolean>;
  watch(code: string): void;
  /** This player's shown rating (0 while placing). */
  rating(): number;
  click(): void;
}

export class RoomBrowser {
  private rows: RoomListing[] = [];

  constructor(private d: RoomBrowserDeps) {
    $('room-list').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-code]');
      if (!b) return;
      if (b.dataset.act === 'watch') {
        d.click();
        this.close();
        d.watch(b.dataset.code!);
        return;
      }
      b.disabled = true;
      void d.join(b.dataset.code!).then((ok) => {
        if (ok) this.close();
        else b.disabled = false;
      });
    });
    $('btn-rooms-close').addEventListener('click', () => this.close());
    $('btn-rooms-quick').addEventListener('click', () => { this.close(); $('btn-quick').click(); });
    $('btn-rooms-create').addEventListener('click', () => { this.close(); $('btn-create').click(); });
  }

  open(): void {
    $('scr-rooms').classList.remove('hidden');
    this.render();
  }

  close(): void {
    $('scr-rooms').classList.add('hidden');
  }

  set(rows: RoomListing[]): void {
    this.rows = rows;
    this.render();
  }

  /** Rooms this client may join: test rooms only show to test clients. */
  private visible(): RoomListing[] {
    return this.rows.filter((r) => r.dev === this.d.dev);
  }

  private render(): void {
    const rows = this.visible();
    const playing = rows.reduce((n, r) => n + r.humans, 0);
    $('browse-live').textContent = playing ? `${playing} playing` : '';
    $('browse-live').classList.toggle('hidden', playing === 0);
    if ($('scr-rooms').classList.contains('hidden')) return;

    const mine = this.d.rating() || RATING_START;
    const open = (r: RoomListing) => (r.duel ? r.humans < 2 : r.humans + r.bots < C.MAX_PLAYERS || (r.quick && r.bots > 0));
    const gap = (r: RoomListing) => Math.abs((r.rating || mine) - mine);
    rows.sort((a, b) => Number(open(b)) - Number(open(a)) || b.humans - a.humans || gap(a) - gap(b));
    $('rooms-empty').classList.toggle('hidden', rows.length > 0);
    $('room-list').innerHTML = rows.map((r) => {
      const title = r.duel ? `1v1 Duel · ${escapeHtml(r.hostName)}` : r.quick ? 'Quick Play' : `${escapeHtml(r.hostName)}'s room`;
      const what = r.duel ? `First to ${C.duelKills(r.dev)} · ${MAP_NAMES[r.mapId]}` : [OBJECTIVE_NAMES[r.objective], MAP_NAMES[r.mapId], r.mode !== C.MODE_ARMS ? C.MODE_NAMES[r.mode] : ''].filter(Boolean).join(' · ');
      const who = r.duel ? (r.humans < 2 ? 'Waiting for you' : '1 vs 1') : `${r.humans} ${r.humans === 1 ? 'player' : 'players'}${r.bots ? ` + ${r.bots} CPU` : ''}`;
      const full = !open(r);
      return `<li class="room-row"><div class="room-main"><b>${title}</b>${tierTag(r.rating)}<small>${escapeHtml(what)}</small></div>` +
        `<div class="room-side"><span class="room-who">${who}</span><small>${STATE_NAMES[r.state] ?? ''}</small></div>` +
        `<button type="button" class="btn ghost icon" data-act="watch" data-code="${r.code}" title="Watch" aria-label="Watch ${title}"><svg class="ic"><use href="#i-eye" /></svg></button>` +
        `<button type="button" class="btn secondary" data-act="join" data-code="${r.code}"${full ? ' disabled' : ''}>${full ? 'Full' : 'Join'}</button></li>`;
    }).join('');
  }
}
