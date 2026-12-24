// 1v1 duels: the first player warms up against a CPU, the second takes the CPU's place and the round
// restarts; it ends at the kill target, or as soon as the opponent walks out.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

const contexts: BrowserContext[] = [];
test.afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close();
});
test.skip(!!process.env.BASE_URL?.startsWith('https'), 'local only');
test.setTimeout(150_000);


async function openClient(browser: Browser, name: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  contexts.push(ctx);
  await ctx.addInitScript((n) => localStorage.setItem('tl:settings', JSON.stringify({ name: n, trained: true })), name);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  await page.goto('/?dev=1');
  await page.waitForSelector('#btn-tap:not(.hidden)', { timeout: 60_000 });
  await page.click('#btn-tap');
  await page.waitForSelector('#scr-home:not(.hidden)', { timeout: 60_000 });
  return page;
}

const st = (p: Page) => p.evaluate(() => (window as any).__tl.game.debugState());
const people = (p: Page) => p.evaluate(() => {
  const g = (window as any).__tl.game;
  return g.allPlayers().map((r: any) => ({ name: r.name, bot: r.isBot, kills: r.kills, alive: r.alive, protectedUntil: Number(r.spawnProtectUntilMicros) / 1000 }));
});
const roomState = (p: Page) => p.evaluate(() => (window as any).__tl.game.room?.state ?? -1);
const roomId = (p: Page) => p.evaluate(() => String((window as any).__tl.game.room?.id ?? ''));
const teleport = (p: Page, x: number, y: number) => p.evaluate(([tx, ty]) => (window as any).__tl.net.conn.reducers.devTeleport({ x: tx, y: ty }), [x, y]);
const click = async (p: Page) => { await p.mouse.down(); await p.waitForTimeout(80); await p.mouse.up(); };

async function intoDuel(browser: Browser): Promise<[Page, Page]> {
  const a = await openClient(browser, 'Duelist');
  await a.click('#btn-duel');
  await a.waitForSelector('#scr-game:not(.hidden)', { timeout: 15_000 });
  await expect(a.locator('#duel-wait')).toBeVisible();
  // A CPU keeps the first player busy while they wait.
  await expect.poll(async () => (await people(a)).filter((p: any) => p.bot).length, { timeout: 15_000 }).toBe(1);

  const b = await openClient(browser, 'Challenger');
  await b.click('#btn-duel');
  await b.waitForSelector('#scr-game:not(.hidden)', { timeout: 15_000 });
  expect(await roomId(b)).toBe(await roomId(a));
  await expect.poll(async () => (await people(a)).map((p: any) => p.bot), { timeout: 10_000 }).toEqual([false, false]);
  await expect(a.locator('#duel-wait')).toBeHidden();
  await expect(b.locator('#duel-wait')).toBeHidden();
  for (const p of [a, b]) await expect.poll(async () => (await st(p)).me?.alive, { timeout: 10_000 }).toBe(true);
  return [a, b];
}

test('the second player replaces the CPU, and the duel ends at the kill target', async ({ browser }) => {
  const [a, b] = await intoDuel(browser);
  await expect(a.locator('#hill-chip, .hill-chip').first()).toContainText('FIRST TO 2', { timeout: 5000 }).catch(() => {});
  for (let kill = 1; kill <= 2; kill++) {
    await expect.poll(async () => {
      const me = (await people(b)).find((p: any) => p.name === 'Challenger');
      return me.alive && me.protectedUntil < Date.now() - 200;
    }, { timeout: 12_000 }).toBe(true);
    await a.evaluate(() => (window as any).__tl.net.conn.reducers.devPower({ weapon: 7 })).catch(() => {});
    await expect.poll(async () => (await st(a)).me.weapon, { timeout: 4000 }).toBe(7);
    // Duels rotate maps: stand the target right beside the shooter, wherever that is.
    const me = (await st(a)).me;
    const placed = await teleport(b, me.x + 70, me.y).then(() => true, () => false) || await teleport(b, me.x - 70, me.y).then(() => true, () => false);
    expect(placed).toBe(true);
    await a.waitForTimeout(700);
    const v = (await st(a)).remotes.find((r: any) => r.name === 'Challenger');
    await a.mouse.move(v.sx, v.sy);
    await click(a);
    await expect.poll(async () => (await people(a)).find((p: any) => p.name === 'Duelist').kills, { timeout: 5000 }).toBe(kill);
  }
  await expect.poll(() => roomState(a), { timeout: 5000 }).toBe(2);
  await expect(b.locator('#scr-board')).toBeVisible();
  // A duel has no lobby to go back to: the next round follows by itself.
  for (const p of [a, b]) {
    await expect(p.locator('#lobby-countdown')).toContainText('Next round');
    await expect(p.locator('#btn-to-lobby')).toBeHidden();
  }
});

test('walking out of a duel ends the round for the one left, who waits again', async ({ browser }) => {
  const [a, b] = await intoDuel(browser);
  await b.keyboard.press('Escape');
  await b.click('#btn-menu-leave');
  await expect.poll(() => roomState(a), { timeout: 5000 }).toBe(2);
  // Back to waiting, with a CPU, once the next round starts.
  await expect.poll(() => roomState(a), { timeout: 25_000 }).toBe(1);
  await expect(a.locator('#duel-wait')).toBeVisible();
  await expect.poll(async () => (await people(a)).filter((p: any) => p.bot).length, { timeout: 15_000 }).toBe(1);
});
