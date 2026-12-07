// Ranked seasons: a season that ended while the player was away pays its medal when they come
// back, eases the rating halfway to 1000, and the medal can then be worn.
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';

test.skip(!!process.env.BASE_URL?.startsWith('https'), 'local only');
test.setTimeout(90_000);

const SERVER = process.env.STDB_SERVER ?? 'local';
const sql = (query: string) => execFileSync('spacetime', ['sql', 'thrustline-dev', '--server', SERVER, '--yes', query], { encoding: 'utf8' });

test('a finished season becomes a medal and the rating eases back', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(() => localStorage.setItem('tl:settings', JSON.stringify({ name: 'Returner', trained: true })));
  const page = await ctx.newPage();
  await page.goto('/?dev=1');
  await page.waitForSelector('#btn-tap:not(.hidden)', { timeout: 60_000 });
  await page.click('#btn-tap');
  await page.waitForSelector('#scr-home:not(.hidden)', { timeout: 60_000 });
  // Play as a profile from last season: placed, peaking in Platinum.
  const owner = /0x([0-9a-f]{64})/.exec(sql('SELECT identity FROM profile'))?.[1];
  test.skip(!owner, 'needs at least one profile on the test server');
  const now = new Date();
  const season = now.getUTCFullYear() * 12 + now.getUTCMonth();
  sql(`DELETE FROM trophy WHERE owner = 0x${owner}`);
  sql(`UPDATE profile SET rank_season = ${season - 1}, season_peak = 1340, rating = 1300, rated_rounds = 12, peak_rating = 1340 WHERE identity = 0x${owner}`);
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const code = Array.from({ length: 12 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
  sql(`DELETE FROM link_code WHERE owner = 0x${owner}`);
  sql(`INSERT INTO link_code (owner, code) VALUES (0x${owner}, '${code}')`);
  await page.evaluate((c) => (window as any).__tl.net.conn.reducers.useLinkCode({ code: c }), code);
  await expect(page.locator('#toasts')).toContainText('medal unlocked', { timeout: 10_000 });
  const pf = await page.evaluate(() => {
    const net = (window as any).__tl.net;
    const p = net.conn.db.profile.identity.find(net.owner ?? net.identity);
    return { rating: p.rating, rankSeason: p.rankSeason };
  });
  expect(pf.rating).toBeCloseTo(1150, 0);
  expect(pf.rankSeason).toBe(season);
  await page.click('#btn-season');
  await page.click('#profile-tabs [data-tab="locker"]');
  await page.click('#locker-slots [data-slot="4"]');
  await expect(page.locator('#locker-items [data-item="4"]')).not.toHaveClass(/locked/);
  await expect(page.locator('#locker-items [data-item="5"]')).toHaveClass(/locked/);
  await ctx.close();
});
