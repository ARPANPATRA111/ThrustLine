// Browsers that hold something back: no Web Audio, or storage blocked. The game still plays.
import { test, expect } from '@playwright/test';

test.skip(!!process.env.BASE_URL?.startsWith('https'), 'local only');
test.setTimeout(90_000);

const LIMITS: Record<string, () => void> = {
  'no Web Audio': () => {
    delete (window as any).AudioContext;
    delete (window as any).OfflineAudioContext;
  },
  'blocked storage': () => {
    for (const name of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, name, { configurable: true, get() { throw new DOMException('blocked', 'SecurityError'); } });
    }
  },
};

for (const [name, limit] of Object.entries(LIMITS)) {
  test(`the game starts and plays with ${name}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(limit);
    await page.goto('/?dev=1');
    await page.waitForSelector('#btn-tap:not(.hidden)', { timeout: 60_000 });
    await page.click('#btn-tap');
    await page.waitForSelector('#scr-home:not(.hidden)', { timeout: 30_000 });
    await page.click('#btn-create');
    await page.waitForSelector('#scr-lobby:not(.hidden)');
    await page.click('#btn-start');
    await expect.poll(() => page.evaluate(() => !!(window as any).__tl.game.local?.alive), { timeout: 20_000 }).toBe(true);
    await page.mouse.move(900, 200);
    await page.mouse.down();
    await page.waitForTimeout(500);
    await page.mouse.up();
    expect(errors).toEqual([]);
  });
}
