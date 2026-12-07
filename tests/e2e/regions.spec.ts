// Two servers: a home server that keeps progress and a match server elsewhere. Needs a client built
// with VITE_REGIONS listing both (the "us" region second) and the region rows set up (see
// deploy/README.md), so it is skipped unless REGIONS_TEST is set.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

test.skip(!process.env.REGIONS_TEST, 'needs two configured servers');
test.setTimeout(300_000);

const contexts: BrowserContext[] = [];
test.afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close();
});

async function openClient(browser: Browser, query: string, name: string, region = 'auto'): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  contexts.push(ctx);
  await ctx.addInitScript(([n, r]) => localStorage.setItem('tl:settings', JSON.stringify({ name: n, trained: true, region: r })), [name, region]);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  await page.goto(`/${query}`);
  await page.waitForSelector('#btn-tap:not(.hidden)', { timeout: 60_000 });
  await page.click('#btn-tap');
  await page.waitForSelector('#scr-home:not(.hidden), #scr-lobby:not(.hidden)', { timeout: 60_000 });
  return page;
}
const regionOf = (p: Page) => p.evaluate(() => (window as any).__tl.net.region.id);
const homeKey = (p: Page) => p.evaluate(() => (window as any).__tl.home.owner?.toHexString() ?? (window as any).__tl.home.identity.toHexString());
const myRow = (p: Page) => p.evaluate(() => {
  const net = (window as any).__tl.net;
  const r = net.conn.db.player.identity.find(net.identity);
  return r ? { homeId: r.homeId, roomId: String(r.roomId) } : null;
});

test('a room on the far server carries your home identity, and its code leads others there', async ({ browser }) => {
  const a = await openClient(browser, '?dev=1', 'Far Host', 'us');
  await a.click('#btn-create');
  await a.waitForSelector('#scr-lobby:not(.hidden)', { timeout: 30_000 });
  expect(await regionOf(a)).toBe('us');
  const code = (await a.textContent('#lobby-code'))!.trim();
  expect('NPQRSTUVWXYZ').toContain(code[0]);
  await expect.poll(async () => (await myRow(a))?.homeId, { timeout: 10_000 }).toBe(await homeKey(a));

  const b = await openClient(browser, `?room=${code}&dev=1`, 'Visitor');
  await b.waitForSelector('#scr-lobby:not(.hidden)', { timeout: 30_000 });
  expect(await regionOf(b)).toBe('us');
  expect((await myRow(b))?.roomId).toBe((await myRow(a))?.roomId);
  await expect(a.locator('#lobby-players li.pl')).toHaveCount(2);
});

test('a duel waiting on the far server shows in Browse, labelled with its server', async ({ browser }) => {
  const a = await openClient(browser, '?dev=1', 'Duel Far', 'us');
  await a.click('#btn-duel');
  await a.waitForSelector('#scr-game:not(.hidden)', { timeout: 30_000 });
  const c = await openClient(browser, '?dev=1', 'Browser', 'in');
  await c.click('#btn-browse');
  const row = c.locator('.room-row', { hasText: 'Duel Far' });
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row).toContainText('US East');
  await row.locator('button[data-act="join"]').click();
  await c.waitForSelector('#scr-game:not(.hidden)', { timeout: 30_000 });
  expect(await regionOf(c)).toBe('us');
});

test('a round finished on the far server counts at home', async ({ browser }) => {
  const a = await openClient(browser, '', 'Far Player', 'us');
  const before = await a.evaluate(() => {
    const h = (window as any).__tl.home;
    return h.conn.db.profile.identity.find(h.owner ?? h.identity)?.xp ?? 0;
  });
  await a.click('#btn-create');
  await a.waitForSelector('#scr-lobby:not(.hidden)', { timeout: 30_000 });
  await a.click('#seg-round [data-v="120"]');
  await a.click('#btn-addbot');
  await expect(a.locator('#lobby-players li.pl')).toHaveCount(2, { timeout: 20_000 });
  await a.click('#btn-start');
  await a.waitForSelector('#scr-board:not(.hidden)', { timeout: 170_000 });
  await expect.poll(async () => a.evaluate(() => {
    const h = (window as any).__tl.home;
    return h.conn.db.profile.identity.find(h.owner ?? h.identity)?.xp ?? 0;
  }), { timeout: 30_000 }).toBeGreaterThan(before);
});
