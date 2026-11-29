// A modified client that teleports itself is corrected on every sync, suspended within seconds,
// removed from its room, and refused at the door until the suspension ends.
import { test, expect } from '@playwright/test';

test.skip(!!process.env.BASE_URL?.startsWith('https'), 'local only');
test.setTimeout(120_000);

test('a teleport hack gets the player suspended and removed', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(() => localStorage.setItem('tl:settings', JSON.stringify({ name: 'Cheater' })));
  const page = await ctx.newPage();
  await page.goto('/');
  await page.click('#btn-tap');
  await page.waitForSelector('#scr-home:not(.hidden)', { timeout: 60_000 });
  // A normal room: test rooms allow teleporting, so they never count strikes.
  await page.click('#btn-create');
  await page.waitForSelector('#scr-lobby:not(.hidden)');
  await page.click('#btn-start');
  await page.waitForFunction(() => (window as any).__tl.game.debugState().me?.alive === true, null, { timeout: 30_000 });

  await page.evaluate(async () => {
    const tl = (window as any).__tl;
    const conn = tl.net.conn;
    const row = () => conn.db.player.identity.find(tl.net.identity);
    for (let i = 0; i < 120 && row(); i++) {
      const p = row();
      const far = i % 2 ? 300 : 2600;
      await conn.reducers.sync({
        seq: 1_000_000 + i, life: p.lifeId, corr: p.correction, t: tl.time.serverNow(),
        x: far, y: 300, vx: 0, vy: 0, aim: 0, flags: 0, weapon: p.weapon, shots: [], melee: undefined, throwG: undefined, reload: false,
      }).catch(() => {});
      await new Promise((r) => setTimeout(r, 15));
    }
  });

  await expect(page.locator('.toast', { hasText: 'Suspended for unfair play' })).toBeVisible({ timeout: 10_000 });
  await page.waitForSelector('#scr-home:not(.hidden)');
  await page.click('#btn-quick');
  await expect(page.locator('.toast', { hasText: 'Suspended for unfair play' }).last()).toBeVisible();
  await ctx.close();
});
