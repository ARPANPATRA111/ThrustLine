// Quick chat, friends and invites, reports, watching a room, and the training round.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

const contexts: BrowserContext[] = [];
test.afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close();
});
test.skip(!!process.env.BASE_URL?.startsWith('https'), 'local only');
test.setTimeout(180_000);

async function openClient(browser: Browser, query: string, name: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  contexts.push(ctx);
  await ctx.addInitScript((n) => localStorage.setItem('tl:settings', JSON.stringify({ name: n, trained: true })), name);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  await page.goto(`/${query}`);
  await page.waitForSelector('#btn-tap:not(.hidden)', { timeout: 60_000 });
  await page.click('#btn-tap');
  await page.waitForSelector(query.includes('room=') ? '#scr-lobby:not(.hidden)' : '#scr-home:not(.hidden)', { timeout: 60_000 });
  return page;
}

const st = (p: Page) => p.evaluate(() => (window as any).__tl.game.debugState());
const keyOf = (p: Page) => p.evaluate(() => (window as any).__tl.net.myKey as string);

test('friends, invites, quick chat, reports and spectators', async ({ browser }) => {
  const host = await openClient(browser, '?dev=1', 'Captain');
  await host.click('#btn-create');
  await host.waitForSelector('#scr-lobby:not(.hidden)');
  await host.click('#seg-round [data-v="300"]');
  const code = (await host.textContent('#lobby-code'))!.trim();
  const guest = await openClient(browser, `?room=${code}&dev=1`, 'Wingman');
  await expect(host.locator('#lobby-players li.pl')).toHaveCount(2);

  // Add a friend from the lobby; the button disappears once they are on the list.
  const guestKey = await keyOf(guest);
  await host.click(`#lobby-players button[data-act="friend"][data-id="${guestKey}"]`);
  await expect(host.locator(`#lobby-players button[data-act="friend"][data-id="${guestKey}"]`)).toHaveCount(0);

  // The friend leaves; an invite from the profile panel brings them back with one tap.
  // Leaving a room with people in it asks once.
  await guest.click('#btn-leave');
  await guest.click('#btn-leave');
  await guest.waitForSelector('#scr-home:not(.hidden)');
  await host.click('#btn-invite-friends');
  await expect(host.locator('#friend-list li')).toHaveCount(1);
  await host.click('#friend-list button[data-act="invite"]');
  const invite = guest.locator('.toast', { hasText: `invited you to room ${code}` });
  await expect(invite).toBeVisible();
  await invite.locator('button').click();
  await guest.waitForSelector('#scr-lobby:not(.hidden)');
  await host.click('#btn-season-close');

  // A third browser watches without taking a seat.
  const watcher = await openClient(browser, '?dev=1', 'Watcher');
  await watcher.fill('#in-code', code);
  await watcher.click('#btn-watch');
  await expect(watcher.locator('#spec-name')).toHaveText(/round to start/);
  await expect(host.locator('#lobby-players li.pl')).toHaveCount(2);

  await host.click('#btn-start');
  for (const p of [host, guest]) await p.waitForSelector('#scr-game:not(.hidden)');
  for (const p of [host, guest]) await expect.poll(async () => (await st(p)).me?.alive, { timeout: 8000 }).toBe(true);

  // The spectator follows a player and sees no controls of their own.
  await expect.poll(async () => (await st(watcher)).spectating, { timeout: 8000 }).toMatch(/^[0-9a-f]+$/);
  await expect(watcher.locator('#spec-bar')).toBeVisible();
  await expect(watcher.locator('.hud-tl')).toBeHidden();
  await expect(watcher.locator('#spec-name')).toHaveText(/Captain|Wingman/);

  // Quick chat: hold the chat button and slide right to "Defend!" (the third line).
  const hostKey = await keyOf(host);
  const btn = (await host.locator('#btn-chat').boundingBox())!;
  await host.mouse.move(btn.x + btn.width / 2, btn.y + btn.height / 2);
  await host.mouse.down();
  await host.mouse.move(btn.x + btn.width / 2 + 40, btn.y + btn.height / 2, { steps: 4 });
  await host.mouse.move(btn.x + btn.width / 2 + 70, btn.y + btn.height / 2, { steps: 4 });
  await host.mouse.up();
  for (const p of [host, guest, watcher]) {
    await expect.poll(async () => (await st(p)).chats.find((c: any) => c.key === hostKey)?.line, { timeout: 5000 }).toBe(2);
  }
  // The C key opens it too.
  await host.keyboard.press('KeyC');
  await expect(host.locator('#chat-wheel')).toBeVisible();
  await host.keyboard.press('KeyC');
  await expect(host.locator('#chat-wheel')).toBeHidden();

  // Report from the scoreboard.
  await guest.keyboard.down('Tab');
  await guest.click(`#board-body button[data-act="report"][data-id="${hostKey}"]`);
  await guest.keyboard.up('Tab');
  await expect(guest.locator('#scr-report')).toBeVisible();
  await guest.click('#report-reasons button[data-reason="0"]');
  await expect(guest.locator('.toast', { hasText: 'Captain has been reported' })).toBeVisible();
  const again = await guest.evaluate((k) => {
    const tl = (window as any).__tl;
    const target = [...tl.net.conn.db.player.iter()].find((p: any) => p.identity.toHexString() === k).identity;
    return tl.net.conn.reducers.reportPlayer({ target, reason: 1 }).then(() => 'ok', (e: Error) => e.message);
  }, hostKey);
  expect(again).toContain('already reported');

  // Leaving the spectator view does not touch the room.
  await watcher.click('#btn-spec-leave');
  await watcher.waitForSelector('#scr-home:not(.hidden)');
  await expect(host.locator('#scr-game')).toBeVisible();
});

test('training: easy CPU players, and a checklist that ticks off', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  contexts.push(ctx);
  const page = await ctx.newPage();
  await page.goto('/');
  await page.waitForSelector('#btn-tap:not(.hidden)', { timeout: 60_000 });
  await page.click('#btn-tap');
  await page.waitForSelector('#scr-home:not(.hidden)');
  // A brand-new player is offered the training round.
  await expect(page.locator('#train-hint')).toBeVisible();
  await page.click('#btn-train-hint');
  await page.waitForSelector('#scr-game:not(.hidden)', { timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => (window as any).__tl.game.room?.rules.botSkill), { timeout: 10_000 }).toBe(0);
  await expect.poll(async () => (await st(page)).remotes.length, { timeout: 10_000 }).toBe(2);
  await expect.poll(async () => (await st(page)).me?.alive, { timeout: 15_000 }).toBe(true);
  await expect(page.locator('#training li')).toHaveCount(6);
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(400);
  await page.keyboard.up('KeyD');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(400);
  await page.keyboard.up('KeyW');
  await expect(page.locator('#training li.ok')).toHaveCount(2);
  // The hint does not come back once the player has tried it.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('tl:settings')!).trained)).toBe(true);
});
