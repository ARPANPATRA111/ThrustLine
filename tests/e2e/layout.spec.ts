// Screens fit and nothing covers anything else, on a desktop and on small phones: the results
// with their rewards, the pause menu, and what a held key leaves behind when a round changes.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

const contexts: BrowserContext[] = [];
test.afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close();
});
test.skip(!!process.env.BASE_URL?.startsWith('https'), 'local only');
test.setTimeout(150_000);

async function openClient(browser: Browser, query: string, name: string, size: [number, number], touch = false): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: touch, isMobile: touch });
  contexts.push(ctx);
  await ctx.addInitScript((n) => localStorage.setItem('tl:settings', JSON.stringify({ name: n, trained: true })), name);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { throw e; });
  await page.goto(`/${query}`);
  await page.waitForSelector('#btn-tap:not(.hidden)', { timeout: 60_000 });
  await page.click('#btn-tap');
  await page.waitForSelector('#scr-home:not(.hidden), #scr-lobby:not(.hidden)', { timeout: 60_000 });
  return page;
}
const roomState = (p: Page) => p.evaluate(() => (window as any).__tl.game.room?.state);

/** Problems with a set of elements: off the screen, overlapping each other, or covered. */
const problems = (p: Page, selectors: string[]) => p.evaluate((list) => {
  const out: string[] = [];
  const seen = list.map((s) => ({ s, el: document.querySelector<HTMLElement>(s)! })).filter((o) => o.el?.checkVisibility());
  for (const { s, el } of seen) {
    const r = el.getBoundingClientRect();
    if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push(`${s} is off the screen`);
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (el.tagName === 'BUTTON' && !el.contains(top)) out.push(`${s} is covered by ${top?.id || top?.className}`);
    for (const o of seen) {
      if (o.s <= s) continue;
      const q = o.el.getBoundingClientRect();
      if (Math.min(r.right, q.right) - Math.max(r.left, q.left) > 2 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 2) out.push(`${s} overlaps ${o.s}`);
    }
  }
  return out;
}, selectors);

test('results, rewards and menus fit on every screen', async ({ browser }) => {
  const host = await openClient(browser, '?dev=1', 'Desk Host', [1280, 720]);
  await host.click('#btn-create');
  await host.waitForSelector('#scr-lobby:not(.hidden)');
  const code = (await host.textContent('#lobby-code'))!.trim();
  const phone = await openClient(browser, `?room=${code}&dev=1`, 'WWWWWWWWWWWWWWWW', [667, 375], true);
  const all = [host, phone];
  for (let i = 0; i < 6; i++) {
    await host.click('#btn-addbot');
    await expect(host.locator('#lobby-players li.pl:not(.joining)')).toHaveCount(3 + i, { timeout: 15_000 });
  }

  await host.click('#seg-round [data-v="30"]');
  await host.click('#btn-start');
  for (const p of all) await expect.poll(() => roomState(p), { timeout: 15_000 }).toBe(1);

  // Escape opens the pause menu and closes it again.
  await host.keyboard.press('Escape');
  await expect(host.locator('#scr-menu')).toBeVisible();
  await host.keyboard.press('Escape');
  await expect(host.locator('#scr-menu')).toBeHidden();

  // The round ends with the scoreboard key down on one screen and the menu open on the other.
  await host.keyboard.down('Tab');
  await expect(host.locator('#scr-board')).toBeVisible();
  await phone.locator('#btn-menu').tap();
  await expect(phone.locator('#scr-menu')).toBeVisible();
  for (const p of all) await expect.poll(() => roomState(p), { timeout: 60_000 }).toBe(2);
  await expect(phone.locator('#scr-menu')).toBeHidden();

  // A round that brings everything at once: XP, a level, a rank and a finished challenge.
  for (const p of all) {
    await p.evaluate(() => {
      const tl = (window as any).__tl;
      const me = tl.net.conn.db.profile.identity.find(tl.net.owner ?? tl.net.identity)
        ?? { identity: tl.net.identity, xp: 0, wins: 0, kills: 0, rating: 1000, ratedRounds: 0, peakRating: 1000, seasonXp: 0 };
      tl.home.h.profile({ ...me, xp: 420, rounds: 6, ratedRounds: 6, rating: 1130 }, { ...me, xp: 90, rounds: 5, ratedRounds: 5, rating: 1000 });
    });
    await expect(p.locator('#rewards .xp')).toHaveText('+330 XP');
  }
  await host.waitForTimeout(1200);
  for (const p of all) {
    expect(await problems(p, ['#winner', '#board-scroll', '#rewards', '#board-note', '#btn-again', '#btn-to-lobby', '#btn-end-leave'])).toEqual([]);
    await expect(p.locator('#btn-end-leave')).toBeInViewport({ ratio: 1 });
    await expect(p.locator('#board-body tr.me')).toBeInViewport({ ratio: 0.9 });
  }

  // Nothing is stuck once the next round runs.
  await host.click('#btn-again');
  await expect.poll(() => roomState(host), { timeout: 15_000 }).toBe(1);
  await expect(host.locator('#scr-board')).toBeHidden();
  await host.keyboard.up('Tab');
  for (const p of all) for (const id of ['#scr-board', '#scr-menu', '#rewards']) await expect(p.locator(id)).toBeHidden();
  expect(await problems(phone, ['.vitals', '#timer', '#btn-menu', '#btn-fullscreen', '#btn-emote', '#btn-chat', '#mini-board', '#weapon-box'])).toEqual([]);
});

test('someone watching can open the menu and leave', async ({ browser }) => {
  const host = await openClient(browser, '?dev=1', 'Watched', [1280, 720]);
  await host.click('#btn-create');
  await host.waitForSelector('#scr-lobby:not(.hidden)');
  const code = (await host.textContent('#lobby-code'))!.trim();
  await host.click('#seg-round [data-v="30"]');
  await host.click('#btn-start');
  const watcher = await openClient(browser, '?dev=1', 'Watcher', [667, 375], true);
  await watcher.fill('#in-code', code);
  await watcher.locator('#btn-watch').tap();
  await watcher.waitForSelector('#scr-game:not(.hidden)');
  await watcher.locator('#btn-menu').tap();
  await expect(watcher.locator('#scr-menu')).toBeVisible();
  await watcher.locator('#btn-menu-resume').tap();
  await expect(watcher.locator('#scr-menu')).toBeHidden();
  await expect(watcher.locator('#scr-board')).toBeVisible({ timeout: 60_000 }); // results
  await watcher.locator('#btn-end-leave').tap();
  await expect(watcher.locator('#scr-home')).toBeVisible();
});

test('an invite accepted while watching puts the player in the room, not in the stands', async ({ browser }) => {
  const host = await openClient(browser, '?dev=1', 'Inviter', [1280, 720]);
  await host.click('#btn-create');
  await host.waitForSelector('#scr-lobby:not(.hidden)');
  const code = (await host.textContent('#lobby-code'))!.trim();
  const guest = await openClient(browser, '?dev=1', 'Invited', [1280, 720]);
  await guest.fill('#in-code', code);
  await guest.click('#btn-watch');
  await expect(guest.locator('body')).toHaveClass(/spectating/);
  await host.evaluate((id) => {
    const tl = (window as any).__tl;
    const target = tl.net.identity.constructor.fromString(id);
    return tl.net.conn.reducers.invitePlayer({ target });
  }, await guest.evaluate(() => (window as any).__tl.net.myKey as string));
  await guest.locator('.toast button').click();
  await expect(guest.locator('#scr-lobby')).toBeVisible();
  await expect(guest.locator('body')).not.toHaveClass(/spectating/);
  await expect(host.locator('#lobby-players li.pl')).toHaveCount(2);

  // The host closes a room someone is only watching: they are told, and sent home.
  await guest.click('#btn-leave');
  await guest.click('#btn-leave');
  await expect(guest.locator('#scr-home')).toBeVisible();
  await guest.fill('#in-code', code);
  await guest.click('#btn-watch');
  await expect(guest.locator('body')).toHaveClass(/spectating/);
  await host.click('#btn-leave');
  await expect(guest.locator('#scr-home')).toBeVisible();
  await expect(guest.locator('body')).not.toHaveClass(/spectating/);
});
