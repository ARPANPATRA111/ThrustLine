// The profile panel (daily challenges, trails, friends, season, devices), player reports and
// room invites.
import type { Identity } from 'spacetimedb';
import * as C from '@shared/config';
import { CHALLENGES, dailyChallenges, dayOf } from '@shared/challenges';
import type { Challenge, Friend, InviteEv } from '../module_bindings/types';
import type { Net } from '../net/connection';
import { escapeHtml } from './hud';
import { saveSettings, type Settings } from './settings';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export interface SocialDeps {
  /** The home server: progress, friends, invites. */
  net: Net;
  /** The server hosting the current room. */
  play(): Net;
  /** This player's callsign, for invites. */
  name(): string;
  settings: Settings;
  toast(msg: string, kind?: 'error' | 'info', action?: { label: string; run: () => void }): void;
  call(p: Promise<void> | undefined): Promise<boolean>;
  click(): void;
  level(): number;
  /** A finished challenge is part of what the round paid. */
  earned(note: string): void;
  inRoom(): boolean;
  /** The code of the private room this player is in, if any (invites need one). */
  inviteRoom(): string | null;
  join(code: string): Promise<boolean>;
}

/** A fresh progress code, made in the browser so only this device ever shows it. */
function makeCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(C.LINK_CODE_LEN));
  return [...bytes].map((b) => C.LINK_CODE_LETTERS[b % C.LINK_CODE_LETTERS.length]).join('');
}

export class Social {
  friends: Friend[] = [];
  private challenge: Challenge | null = null;
  private reportTarget: { id: Identity; name: string } | null = null;

  constructor(private d: SocialDeps) {
    $('profile-tabs').addEventListener('click', (e) => {
      const tab = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-tab]')?.dataset.tab;
      if (tab) { d.click(); this.show(tab); }
    });
    $('trail-list').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-trail]');
      if (!b) return;
      const i = Number(b.dataset.trail);
      if (d.level() < C.TRAILS[i].level) { d.toast(`Reach level ${C.TRAILS[i].level} to unlock ${C.TRAILS[i].name}`, 'info'); return; }
      d.click();
      d.settings.trail = i;
      saveSettings(d.settings);
      this.sendTrail();
      this.renderTrails();
    });
    $('friend-list').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
      const f = this.friends.find((x) => x.id.toString() === b?.dataset.id);
      if (!b || !f) return;
      d.click();
      if (b.dataset.act === 'invite') {
        const code = d.inviteRoom();
        if (code) void d.call(d.net.conn?.reducers.inviteToRoom({ target: f.friend, code, from: d.name() })).then((ok) => { if (ok) d.toast(`Invite sent to ${f.name}`, 'info'); });
      } else {
        void d.call(d.net.conn?.reducers.removeFriend({ target: f.friend }));
      }
    });
    $('btn-make-code').addEventListener('click', () => {
      d.click();
      const code = makeCode();
      void d.call(d.net.conn?.reducers.setLinkCode({ code })).then((ok) => {
        if (!ok) return;
        $('link-code').textContent = code.replace(/(.{4})(?=.)/g, '$1-');
        void navigator.clipboard?.writeText(code).then(() => d.toast('Code copied. Enter it on your other device.', 'info'), () => {});
      });
    });
    $('btn-use-code').addEventListener('click', () => {
      const code = $<HTMLInputElement>('in-link').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      d.click();
      void d.call(d.net.conn?.reducers.useLinkCode({ code })).then((ok) => {
        if (!ok) return;
        $<HTMLInputElement>('in-link').value = '';
        d.toast('This device now plays with that progress', 'info');
      });
    });
    $('btn-unlink').addEventListener('click', () => {
      d.click();
      void d.call(d.net.conn?.reducers.unlinkDevice({}));
    });
    $('report-reasons').innerHTML = C.REPORT_REASONS.map((r, i) => `<button type="button" class="btn ghost" data-reason="${i}">${escapeHtml(r)}</button>`).join('');
    $('report-reasons').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-reason]');
      const t = this.reportTarget;
      if (!b || !t) return;
      $('scr-report').classList.add('hidden');
      void d.call(d.play().conn?.reducers.reportPlayer({ target: t.id, reason: Number(b.dataset.reason) })).then((ok) => {
        if (ok) d.toast(`Thanks. ${t.name} has been reported.`, 'info');
      });
    });
    $('btn-report-cancel').addEventListener('click', () => $('scr-report').classList.add('hidden'));
  }

  open(tab = 'daily'): void {
    this.show(tab);
    $('scr-season').classList.remove('hidden');
  }

  private show(tab: string): void {
    document.querySelectorAll<HTMLButtonElement>('#profile-tabs .tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    document.querySelectorAll<HTMLElement>('[data-pbody]').forEach((el) => el.classList.toggle('hidden', el.dataset.pbody !== tab));
    if (tab === 'daily') this.renderDaily();
    if (tab === 'locker') this.renderTrails();
    if (tab === 'friends') this.renderFriends();
    if (tab === 'devices') this.renderDevices();
  }

  /** Tell the room which trail this player flies with (after joining, or after picking one). */
  sendTrail(): void {
    const t = this.d.settings.trail;
    if (t > 0 && this.d.level() >= (C.TRAILS[t]?.level ?? 99)) void this.d.play().conn?.reducers.setTrail({ trail: t }).catch(() => {});
  }

  renderDaily(): void {
    this.dropOthers();
    const day = dayOf(Date.now());
    const row = this.challenge && this.challenge.day === day ? this.challenge : null;
    $('daily-list').innerHTML = dailyChallenges(day).map((ci, i) => {
      const c = CHALLENGES[ci];
      const got = Math.min(c.goal, row?.progress[i] ?? 0);
      const done = row?.done[i] ?? false;
      return `<li class="${done ? 'done' : ''}"><div><b>${escapeHtml(c.text)}</b><span class="xp">+${c.xp} XP</span></div><span class="track"><i style="transform:scaleX(${got / c.goal})"></i></span><small>${done ? 'Done' : `${got} / ${c.goal}`}</small></li>`;
    }).join('');
  }

  /** Linking to another device's progress swaps whose challenges these are. */
  dropOthers(): void {
    if (this.challenge && this.challenge.owner.toHexString() !== this.d.net.ownerKey) this.challenge = null;
  }

  onChallenge(c: Challenge, old: Challenge | undefined): void {
    this.dropOthers();
    // After a reconnect the row arrives as a new one.
    const before = old ?? this.challenge;
    const first = !old && !this.challenge && !this.d.inRoom();
    this.challenge = c;
    const picks = dailyChallenges(c.day);
    c.done.forEach((done, i) => {
      if (done && !first && !(before && before.day === c.day && before.done[i])) this.d.earned(`Challenge done: ${CHALLENGES[picks[i]].text}`);
    });
    this.renderDaily();
  }

  renderTrails(): void {
    const lvl = this.d.level();
    $('trail-list').innerHTML = C.TRAILS.map((t, i) => {
      const locked = lvl < t.level;
      const on = this.d.settings.trail === i;
      const css = `#${t.color.toString(16).padStart(6, '0')}`;
      return `<button type="button" data-trail="${i}" class="trail${on ? ' on' : ''}${locked ? ' locked' : ''}" style="--c:${css}"><i></i><b>${t.name}</b><small>${locked ? `Level ${t.level}` : on ? 'Equipped' : 'Unlocked'}</small></button>`;
    }).join('');
  }

  setFriends(rows: Friend[]): void {
    this.friends = rows.sort((a, b) => a.name.localeCompare(b.name));
    this.renderFriends();
  }

  isFriend(key: string): boolean {
    return this.friends.some((f) => f.friend.toHexString() === key);
  }

  renderFriends(): void {
    const room = this.d.inviteRoom();
    $('friends-note').textContent = this.friends.length
      ? room ? `Invite friends to room ${room}.` : 'Create a room to invite friends into it.'
      : 'No friends yet. Add people from the lobby or the scoreboard with the + button.';
    $('friend-list').innerHTML = this.friends.map((f) => `<li><span>${escapeHtml(f.name)}</span>${room ? `<button type="button" class="btn secondary sm" data-act="invite" data-id="${f.id}">Invite</button>` : ''}<button type="button" class="row-btn danger" data-act="remove" data-id="${f.id}" title="Remove friend" aria-label="Remove ${escapeHtml(f.name)}"><svg class="ic"><use href="#i-close" /></svg></button></li>`).join('');
  }

  renderDevices(): void {
    const net = this.d.net;
    const linked = !!net.owner && !!net.identity && !net.owner.isEqual(net.identity);
    $('link-state').textContent = linked ? 'This device plays with progress from another device.' : '';
    $('btn-unlink').classList.toggle('hidden', !linked);
  }

  /** Ask why, then report. */
  report(id: Identity, name: string): void {
    this.reportTarget = { id, name };
    $('report-title').textContent = `Report ${name}`;
    $('scr-report').classList.remove('hidden');
  }

  addFriend(id: Identity, name: string): void {
    const play = this.d.play();
    // On a match server the room knows each player's home identity, which is what friends keep.
    const homeId = play === this.d.net ? '' : play.conn?.db.player.identity.find(id)?.homeId ?? '';
    if (play !== this.d.net && !homeId) { this.d.toast('That player is not signed in to a home profile'); return; }
    const done = homeId ? this.d.net.conn?.reducers.addFriendById({ target: homeId, name }) : this.d.net.conn?.reducers.addFriend({ target: id });
    void this.d.call(done).then((ok) => { if (ok) this.d.toast(`${name} added to friends`, 'info'); });
  }

  onInvite(e: InviteEv): void {
    this.d.toast(`${e.from} invited you to room ${e.roomCode}`, 'info', { label: 'Join', run: () => void this.d.join(e.roomCode) });
  }
}
