// Watching a room: when the player you follow dies, you see how (a replay following the killer),
// then the view stays with the killer instead of jumping to whoever sorts first.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

const contexts: BrowserContext[] = [];
test.afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close();
});
test.skip(!!process.env.BASE_URL?.startsWith('https'), 'local only');
test.setTimeout(150_000);

const FLOOR_Y = 36 * 32;
const SHOOTER_X = 6 * 32 + 16;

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
const st = (p: Page) => p.evaluate(() => (window as any).__tl.game.debugState());
const teleport = (p: Page, x: number, y: number) => p.evaluate(([tx, ty]) => (window as any).__tl.net.conn.reducers.devTeleport({ x: tx, y: ty }), [x, y]);
const keyOf = (p: Page) => p.evaluate(() => (window as any).__tl.net.myKey);

test('a spectator sees how the watched player died, then follows the killer', async ({ browser }) => {
  const a = await openClient(browser, '?dev=1', 'Hunter');
  await a.click('#btn-create');
  await a.waitForSelector('#scr-lobby:not(.hidden)');
  await a.click('#seg-round [data-v="300"]');
  const code = (await a.textContent('#lobby-code'))!.trim();
  const b = await openClient(browser, `?room=${code}&dev=1`, 'Prey');
  await expect(a.locator('#lobby-players li.pl')).toHaveCount(2);
  await a.click('#btn-start');
  for (const p of [a, b]) await expect.poll(async () => (await st(p)).me?.alive, { timeout: 10_000 }).toBe(true);

  const watcher = await openClient(browser, '?dev=1', 'Watcher');
  await watcher.fill('#in-code', code);
  await watcher.click('#btn-watch');
  await expect(watcher.locator('#spec-bar')).toBeVisible();
  const prey = await keyOf(b);
  const hunter = await keyOf(a);
  await expect.poll(async () => (await st(watcher)).remotes.length, { timeout: 8000 }).toBe(2);
  await watcher.evaluate((k) => { (window as any).__tl.game.spectateKey = k; }, prey);
  await expect(watcher.locator('#spec-name')).toHaveText('Prey', { timeout: 3000 });
  await expect(watcher.locator('#spec-info')).toContainText('HP');

  await a.waitForTimeout(1700);
  await a.evaluate(() => (window as any).__tl.net.conn.reducers.devPower({ weapon: 7 }));
  await teleport(a, SHOOTER_X, FLOOR_Y);
  await teleport(b, SHOOTER_X + 260, FLOOR_Y);
  await a.waitForTimeout(3200); // a few seconds on tape for the replay
  const v = (await st(a)).remotes.find((r: any) => r.name === 'Prey');
  await a.mouse.move(v.sx, v.sy);
  await a.mouse.down(); await a.waitForTimeout(80); await a.mouse.up();

  await expect.poll(async () => (await st(watcher)).killcam, { timeout: 4000 }).toBe(true);
  await expect.poll(async () => (await st(watcher)).killcam, { timeout: 6000 }).toBe(false);
  expect((await st(watcher)).spectating).toBe(hunter);
  await expect(watcher.locator('#spec-name')).toHaveText('Hunter');
});
