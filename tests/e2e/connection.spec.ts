// Bad connections: a server that is restarting must not cost anyone their saved progress, and a
// connection lost in the middle of a round comes back into the same round.
import { test, expect, type Browser, type BrowserContext, type Page, type WebSocketRoute } from '@playwright/test';

const contexts: BrowserContext[] = [];
test.afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close();
});
test.skip(!!process.env.BASE_URL?.startsWith('https'), 'local only');
test.setTimeout(120_000);

async function newPage(browser: Browser, name: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  contexts.push(ctx);
  await ctx.addInitScript((n) => localStorage.setItem('tl:settings', JSON.stringify({ name: n, trained: true })), name);
  return ctx.newPage();
}
async function enter(page: Page): Promise<void> {
  await page.waitForSelector('#btn-tap:not(.hidden)', { timeout: 60_000 });
  await page.click('#btn-tap');
  await page.waitForSelector('#scr-home:not(.hidden), #scr-lobby:not(.hidden)', { timeout: 60_000 });
}
const identity = (p: Page) => p.evaluate(() => (window as any).__tl.home.myKey as string);
const connected = (p: Page) => p.waitForFunction(() => (window as any).__tl?.home.myKey, null, { timeout: 30_000 });

test('a restarting server does not cost the player their saved login', async ({ browser }) => {
  const page = await newPage(browser, 'Keeper');
  await page.goto('/?dev=1');
  await connected(page);
  const me = await identity(page);

  // The login check answers 502 twice, like a proxy whose server is still coming up.
  let refused = 0;
  await page.route('**/v1/identity/websocket-token', async (route) => {
    if (route.request().method() === 'OPTIONS' || refused >= 2) return route.continue();
    refused++;
    return route.fulfill({ status: 502, body: 'Bad Gateway', headers: { 'access-control-allow-origin': '*' } });
  });
  await page.reload();
  await connected(page);
  expect(refused).toBe(2);
  expect(await identity(page), 'still the same player').toBe(me);
});

for (const [how, code] of [['drops', 1011], ['is closed for good', 1008]] as const) {
  test(`a connection that ${how} mid-round comes back into the round`, async ({ browser }) => {
    const page = await newPage(browser, 'Comeback');
    const sockets: WebSocketRoute[] = [];
    await page.routeWebSocket(/\/subscribe/, (ws) => {
      ws.connectToServer();
      sockets.push(ws);
    });
    await page.goto('/?dev=1');
    await enter(page);
    await page.click('#btn-create');
    await page.waitForSelector('#scr-lobby:not(.hidden)');
    await page.click('#seg-round [data-v="300"]');
    await page.click('#btn-start');
    const alive = () => page.evaluate(() => { const g = (window as any).__tl.game; return g.room?.state === 1 && !!g.local?.alive && !!g.localRow?.connected; });
    await expect.poll(alive, { timeout: 20_000 }).toBe(true);
    const before = await page.evaluate(() => ({ code: (window as any).__tl.game.room.code, life: (window as any).__tl.game.localRow.lifeId }));

    await sockets[0].close({ code, reason: 'test' });
    await expect(page.locator('#ov-reconnect')).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).__tl.game.localRow?.lifeId ?? 0), { timeout: 30_000 }).toBeGreaterThan(before.life);
    await expect.poll(alive, { timeout: 20_000 }).toBe(true);
    await expect(page.locator('#ov-reconnect')).toBeHidden();
    await expect(page.locator('#scr-game')).toBeVisible();
    expect(await page.evaluate(() => (window as any).__tl.game.room.code)).toBe(before.code);

    // And it is live: moving is accepted by the server.
    const x = await page.evaluate(() => (window as any).__tl.game.local.body.x);
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(700);
    await page.keyboard.up('KeyD');
    const row = await page.evaluate(() => { const tl = (window as any).__tl; return tl.net.conn.db.pstate.identity.find(tl.net.identity); });
    expect(Math.abs(row.x - x)).toBeGreaterThan(20);
  });
}

test('someone watching a match returns to it after losing the connection for good', async ({ browser }) => {
  const host = await newPage(browser, 'Watched');
  await host.goto('/?dev=1');
  await enter(host);
  await host.click('#btn-create');
  await host.waitForSelector('#scr-lobby:not(.hidden)');
  await host.click('#seg-round [data-v="300"]');
  await host.click('#btn-start');
  const roomCode = (p: Page) => p.evaluate(() => (window as any).__tl.game.room?.code ?? '');
  const code = await roomCode(host);

  const page = await newPage(browser, 'Watcher');
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/subscribe/, (ws) => {
    ws.connectToServer();
    sockets.push(ws);
  });
  await page.goto('/?dev=1');
  await enter(page);
  await page.fill('#in-code', code);
  await page.click('#btn-watch');
  await expect(page.locator('body')).toHaveClass(/spectating/);
  await sockets[0].close({ code: 1008, reason: 'test' });
  await expect(page.locator('#ov-reconnect')).toBeVisible();
  await expect(page.locator('#ov-reconnect')).toBeHidden({ timeout: 30_000 });
  await expect.poll(() => roomCode(page), { timeout: 20_000 }).toBe(code);
  await expect(page.locator('body')).toHaveClass(/spectating/);
});
