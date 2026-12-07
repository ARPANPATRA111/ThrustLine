// Public rooms and ranked rating.
//   - A host makes a room public; a stranger finds it under Browse rooms and joins it.
//   - Quick Play rooms are always in the list.
//   - A finished round between two people counts as a rated round for both, and the rating
//     points one gains the other loses.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

const contexts: BrowserContext[] = [];
test.afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close();
});
test.skip(!!process.env.BASE_URL?.startsWith('https'), 'local only');

async function openClient(browser: Browser, query: string, name: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  contexts.push(ctx);
  await ctx.addInitScript((n) => localStorage.setItem('tl:settings', JSON.stringify({ name: n, trained: true })), name);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  await page.goto(`/${query}`);
  await page.waitForSelector('#btn-tap:not(.hidden)', { timeout: 60_000 });
  await page.click('#btn-tap');
  await page.waitForSelector('#scr-home:not(.hidden), #scr-lobby:not(.hidden)', { timeout: 60_000 });
  return page;
}

const roomId = (p: Page) => p.evaluate(() => String((window as any).__tl.game.room?.id ?? ''));
const myProfile = (p: Page) => p.evaluate(() => {
  const net = (window as any).__tl.net;
  const pf = net.conn.db.profile.identity.find(net.owner ?? net.identity);
  return pf ? { rating: pf.rating as number, ratedRounds: pf.ratedRounds as number } : null;
});

test('a public room shows up in Browse rooms and a stranger joins it from there', async ({ browser }) => {
  const host = await openClient(browser, '?dev=1', 'Lister');
  await host.click('#btn-create');
  await host.waitForSelector('#scr-lobby:not(.hidden)');
  await expect(host.locator('#tog-listed')).toBeVisible();
  await expect(host.locator('#chk-listed')).not.toBeChecked();

  const guest = await openClient(browser, '?dev=1', 'Drifter');
  await guest.click('#btn-browse');
  await expect(guest.locator('#room-list')).not.toContainText("Lister's room");

  await host.click('#tog-listed');
  await expect(host.locator('#chk-listed')).toBeChecked();
  const row = guest.locator('.room-row', { hasText: "Lister's room" });
  await expect(row).toBeVisible({ timeout: 5000 });
  await expect(row).toContainText('1 player');
  await expect(row).toContainText('In the lobby');
  await expect(guest.locator('#browse-live')).toBeVisible();

  await row.locator('button[data-act="join"]').click();
  await guest.waitForSelector('#scr-lobby:not(.hidden)');
  expect(await roomId(guest)).toBe(await roomId(host));
  await expect(host.locator('#lobby-players li.pl')).toHaveCount(2);
  // Only the host can change it.
  await expect(guest.locator('#chk-listed')).toBeDisabled();

  // Taking it off the list hides it from everyone else.
  const third = await openClient(browser, '?dev=1', 'Watcher');
  await third.click('#btn-browse');
  await expect(third.locator('.room-row', { hasText: "Lister's room" })).toContainText('2 players');
  await host.click('#tog-listed');
  await expect(third.locator('.room-row', { hasText: "Lister's room" })).toHaveCount(0, { timeout: 5000 });
});

test('Quick Play rooms are listed and can be joined from the list', async ({ browser }) => {
  const a = await openClient(browser, '?dev=1', 'Runner');
  await a.click('#btn-quick');
  await a.waitForSelector('#scr-game:not(.hidden)', { timeout: 15_000 });
  const b = await openClient(browser, '?dev=1', 'Finder');
  await b.click('#btn-browse');
  const row = b.locator('.room-row', { hasText: 'Quick Play' }).first();
  await expect(row).toBeVisible({ timeout: 5000 });
  await row.locator('button[data-act="join"]').click();
  await b.waitForSelector('#scr-game:not(.hidden)', { timeout: 15_000 });
  expect(await roomId(b)).toBe(await roomId(a));
});

test('a round between two people is rated for both, and what one gains the other loses', async ({ browser }) => {
  test.setTimeout(240_000);
  // Not a test room: those never count.
  const host = await openClient(browser, '', 'Rated One');
  await host.click('#btn-create');
  await host.waitForSelector('#scr-lobby:not(.hidden)');
  await host.click('#seg-round [data-v="120"]');
  const code = (await host.textContent('#lobby-code'))!.trim();
  const guest = await openClient(browser, `?room=${code}`, 'Rated Two');
  await expect(host.locator('#lobby-players li.pl')).toHaveCount(2);
  await host.click('#btn-start');
  for (const p of [host, guest]) await p.waitForSelector('#scr-game:not(.hidden)');

  await host.waitForSelector('#scr-board:not(.hidden)', { timeout: 160_000 });
  await expect.poll(async () => (await myProfile(host))?.ratedRounds, { timeout: 10_000 }).toBe(1);
  await expect.poll(async () => (await myProfile(guest))?.ratedRounds, { timeout: 10_000 }).toBe(1);
  const one = (await myProfile(host))!;
  const two = (await myProfile(guest))!;
  expect(one.rating + two.rating).toBeCloseTo(2000, 3);
  await expect(host.locator('#pf-rank')).toHaveText('Placement 1/5');
});

test('walking out of a rated round counts as a loss', async ({ browser }) => {
  test.setTimeout(150_000);
  const host = await openClient(browser, '', 'Stayer');
  await host.click('#btn-create');
  await host.waitForSelector('#scr-lobby:not(.hidden)');
  await host.click('#seg-round [data-v="120"]');
  const code = (await host.textContent('#lobby-code'))!.trim();
  const guest = await openClient(browser, `?room=${code}`, 'Quitter');
  await expect(host.locator('#lobby-players li.pl')).toHaveCount(2);
  await host.click('#btn-start');
  for (const p of [host, guest]) await p.waitForSelector('#scr-game:not(.hidden)');
  await guest.waitForTimeout(44_000);

  await guest.keyboard.press('Escape');
  await expect(guest.locator('#menu-leave-warn')).toBeVisible();
  await guest.click('#btn-menu-leave');
  await expect.poll(async () => (await myProfile(guest))?.ratedRounds, { timeout: 10_000 }).toBe(1);
  const left = (await myProfile(guest))!;
  expect(left.rating).toBeLessThan(1000);
  expect(await guest.evaluate(() => {
    const net = (window as any).__tl.net;
    return net.conn.db.profile.identity.find(net.owner ?? net.identity)?.abandons;
  })).toBe(1);
  // The one who stayed has nothing taken.
  expect((await myProfile(host))?.ratedRounds ?? 0).toBe(0);
});
