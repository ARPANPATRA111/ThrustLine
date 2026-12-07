// Shield pickups and airdrops: the shield soaks damage before HP, crates parachute in with a
// railgun or a rocket launcher, the railgun pierces and shows a laser, rockets burst on contact.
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
  await ctx.addInitScript((n) => localStorage.setItem('tl:settings', JSON.stringify({ name: n })), name);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  await page.goto(`/${query}`);
  await page.waitForSelector('#btn-tap:not(.hidden)', { timeout: 60_000 });
  await page.click('#btn-tap');
  await page.waitForSelector(query.includes('room=') ? '#scr-lobby:not(.hidden)' : '#scr-home:not(.hidden)', { timeout: 60_000 });
  return page;
}

const st = (p: Page) => p.evaluate(() => (window as any).__tl.game.debugState());
const row = (p: Page) => p.evaluate(() => {
  const r = (window as any).__tl.game.localRow;
  return { hp: r.hp, shield: r.shield, power: r.power, weapon: r.weapon, alive: r.alive };
});
const teleport = (p: Page, x: number, y: number) => p.evaluate(([tx, ty]) => (window as any).__tl.net.conn.reducers.devTeleport({ x: tx, y: ty }), [x, y]);
const aimAt = async (shooter: Page, name: string) => {
  const v = (await st(shooter)).remotes.find((r: any) => r.name === name);
  await shooter.mouse.move(v.sx, v.sy);
};
const click = async (p: Page) => { await p.mouse.down(); await p.waitForTimeout(80); await p.mouse.up(); };

async function startMatch(browser: Browser, extra = 1): Promise<Page[]> {
  const a = await openClient(browser, '?dev=1', 'Alpha');
  await a.click('#btn-create');
  await a.waitForSelector('#scr-lobby:not(.hidden)');
  await a.click('#seg-round [data-v="300"]');
  const code = (await a.textContent('#lobby-code'))!.trim();
  const pages = [a];
  const names = ['Bravo', 'Charlie'];
  for (let i = 0; i < extra; i++) pages.push(await openClient(browser, `?room=${code}&dev=1`, names[i]));
  await expect(a.locator('#lobby-players li.pl')).toHaveCount(extra + 1);
  await a.evaluate(() => (window as any).__tl.net.conn.reducers.choosePrimary({ weapon: 3 })); // sniper
  await a.click('#btn-start');
  for (const p of pages) await p.waitForSelector('#scr-game:not(.hidden)');
  for (const p of pages) await expect.poll(async () => (await st(p)).me?.alive, { timeout: 8000 }).toBe(true);
  await a.waitForTimeout(1700); // spawn protection
  return pages;
}

test('a shield soaks damage before health', async ({ browser }) => {
  const [a, b] = await startMatch(browser);
  const before = await row(b);
  expect(before.shield).toBe(0);

  // Shields appear on a random spot, so go to wherever this one landed.
  const spot = (await st(b)).pickups.find((k: any) => k.kind === 3);
  await teleport(b, (spot.tx + 0.5) * 32, (spot.ty + 1) * 32);
  await expect.poll(async () => (await row(b)).shield, { timeout: 4000 }).toBe(50);
  await expect(b.locator('#notice')).toContainText('SHIELD UP');

  // A 100-damage sniper shot: 50 goes into the shield, 50 into health, so the target lives.
  await teleport(a, SHOOTER_X, FLOOR_Y);
  await teleport(b, SHOOTER_X + 260, FLOOR_Y);
  await a.waitForTimeout(700);
  await aimAt(a, 'Bravo');
  await click(a);
  await expect.poll(async () => (await row(b)).shield, { timeout: 4000 }).toBe(0);
  const hurt = await row(b);
  expect(hurt.alive, 'a shield survives a one-shot weapon').toBe(true);
  expect(hurt.hp).toBeCloseTo(50, 0);
});

test('an airdrop lands with a power weapon inside', async ({ browser }) => {
  const [a] = await startMatch(browser);
  // Dev rooms announce the first crate 3 s in; it lands 4 s after that.
  await expect.poll(async () => (await st(a)).pickups.some((k: any) => k.kind === 4), { timeout: 9000 }).toBe(true);
  await expect.poll(async () => (await st(a)).pickups.find((k: any) => k.kind === 4)?.ready, { timeout: 8000 }).toBe(true);
  const crate = (await st(a)).pickups.find((k: any) => k.kind === 4);
  expect([7, 8]).toContain(crate.content);

  await teleport(a, (crate.tx + 0.5) * 32, (crate.ty + 1) * 32);
  await expect.poll(async () => (await row(a)).power, { timeout: 4000 }).toBe(4);
  await expect.poll(async () => (await st(a)).me.weapon).toBe(crate.content);
  await expect.poll(async () => (await st(a)).pickups.some((k: any) => k.kind === 4), { timeout: 4000 }).toBe(false);
  await expect(a.locator('#notice')).toContainText(crate.content === 8 ? 'ROCKET LAUNCHER' : 'RAILGUN');
});

test('the railgun pierces everyone on the line, shows its laser, and runs out after four shots', async ({ browser }) => {
  const [a, b, c] = await startMatch(browser, 2);
  await a.evaluate(() => (window as any).__tl.net.conn.reducers.devPower({ weapon: 7 }));
  await expect.poll(async () => (await st(a)).me.weapon, { timeout: 4000 }).toBe(7);
  await expect.poll(async () => (await st(b)).lasers, { timeout: 4000 }).toBeGreaterThan(0);

  // Line both targets up on the floor, one behind the other.
  await teleport(a, SHOOTER_X, FLOOR_Y);
  await teleport(b, SHOOTER_X + 200, FLOOR_Y);
  await teleport(c, SHOOTER_X + 300, FLOOR_Y);
  await a.waitForTimeout(800);
  const hits0 = (await st(a)).hitsDealt;
  await aimAt(a, 'Bravo');
  await click(a);
  await expect.poll(async () => (await st(a)).hitsDealt, { timeout: 4000 }).toBeGreaterThanOrEqual(hits0 + 2);
  expect((await row(b)).alive, 'first in line dies').toBe(false);
  expect((await row(c)).alive, 'second in line dies too').toBe(false);
  await expect.poll(async () => (await row(a)).power).toBe(3);

  // Three more shots, then the railgun is gone and the primary comes back.
  for (const left of [2, 1, 0]) {
    await a.waitForTimeout(1150);
    await click(a);
    await expect.poll(async () => (await row(a)).power, { timeout: 3000 }).toBe(left);
  }
  await expect.poll(async () => (await st(a)).me.weapon, { timeout: 3000 }).toBe(3);
  await expect.poll(async () => (await row(a)).weapon, { timeout: 3000 }).toBe(3);
  await expect.poll(async () => (await st(b)).lasers, { timeout: 3000 }).toBe(0);
});

test('a rocket to the body kills, and your own costs you half', async ({ browser }) => {
  const [a, b] = await startMatch(browser);
  await a.evaluate(() => (window as any).__tl.net.conn.reducers.devPower({ weapon: 8 }));
  await expect.poll(async () => (await st(a)).me.weapon, { timeout: 4000 }).toBe(8);
  await teleport(a, SHOOTER_X, FLOOR_Y);
  await teleport(b, SHOOTER_X + 320, FLOOR_Y);
  await a.waitForTimeout(800);
  await aimAt(a, 'Bravo');
  await click(a);
  await expect.poll(async () => (await st(b)).rockets, { timeout: 3000 }).toBeGreaterThan(0);
  await expect.poll(async () => (await row(b)).alive, { timeout: 4000 }).toBe(false);
  await expect.poll(async () => (await row(a)).power).toBe(3);
  await expect(a.locator('#killfeed li').first()).toBeVisible();

  // Straight down at your own feet: hurt, thrown, but alive.
  await a.waitForTimeout(1000);
  const me = (await st(a)).me;
  await a.mouse.move(me.sx + 4, Math.min(me.sy + 120, 700));
  await click(a);
  await expect.poll(async () => (await row(a)).hp, { timeout: 4000 }).toBeLessThan(100);
  const after = await row(a);
  expect(after.alive).toBe(true);
  expect(after.hp).toBeGreaterThanOrEqual(100 - 40);
});
