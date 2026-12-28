import { expect, test, type Page } from '@playwright/test';
import { skipEntry } from './helpers';

/** Production smoke. No test bridge: only visible DOM, network and native APIs. */
async function ready(page: Page): Promise<void> {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => {
      const preparing = document.getElementById('preparing');
      const go = document.getElementById('go');
      return (!preparing || !preparing.isConnected) && go instanceof HTMLButtonElement && !go.disabled;
    },
    undefined,
    { timeout: 90_000 },
  );
  await skipEntry(page);
}

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

test('production boots with real WebGL2, manifest and no test bridge', async ({ page }, testInfo) => {
  const errors = trackErrors(page);
  await ready(page);
  expect(await page.evaluate(() => typeof (window as { __GAMEKIT__?: unknown }).__GAMEKIT__)).toBe(
    'undefined',
  );
  await expect(page.locator('#title')).toContainText('Селин');
  const webgl = await page.locator('#world').evaluate((canvas) => {
    if (!(canvas instanceof HTMLCanvasElement)) return null;
    const gl = canvas.getContext('webgl2');
    return gl
      ? {
          version: gl.getParameter(gl.VERSION) as string,
          lost: gl.isContextLost(),
          width: gl.drawingBufferWidth,
        }
      : null;
  });
  expect(webgl?.version).toContain('WebGL 2');
  expect(webgl?.lost).toBe(false);
  expect(Number(webgl?.width ?? 0)).toBeGreaterThan(300);
  const manifest = await page.request.get('/assets/manifest.json');
  expect(manifest.ok()).toBe(true);
  const asset = await page.request.get('/assets/models/Selin_Lite.glb.gz');
  expect(asset.ok()).toBe(true);
  expect((await asset.body()).byteLength).toBeGreaterThan(1_000_000);
  await page.waitForTimeout(800);
  await page.screenshot({ path: testInfo.outputPath('production-hangar.png') });
  expect(errors).toEqual([]);
});

test('production keyboard flow: start, pause, resume, leave to hangar', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  await page.locator('#go').click();
  await expect(page.locator('#menu')).toBeHidden({ timeout: 90_000 });
  await page.waitForTimeout(600);
  const hudBefore = await page.evaluate(() => {
    const canvas = document.getElementById('hud');
    return canvas instanceof HTMLCanvasElement ? canvas.toDataURL() : '';
  });
  await page.waitForTimeout(1200);
  const hudAfter = await page.evaluate(() => {
    const canvas = document.getElementById('hud');
    return canvas instanceof HTMLCanvasElement ? canvas.toDataURL() : '';
  });
  // A frozen initial MatchState leaves the HUD/camera on the first frame. The
  // clock and camera must keep progressing while the battle is active.
  expect(hudBefore.length).toBeGreaterThan(1000);
  expect(hudAfter).not.toBe(hudBefore);
  await page.keyboard.press('Escape');
  await expect(page.locator('#resume')).toBeVisible();
  const before = await page.evaluate(() => document.getElementById('hud')?.getAttribute('width'));
  expect(before).toBeTruthy();
  await page.waitForTimeout(350);
  await page.locator('#resume').click();
  await expect(page.locator('#resume')).toBeHidden();
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  await page.locator('#leave').click();
  await expect(page.locator('#menu')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#go')).toBeEnabled({ timeout: 30_000 });
  expect(errors).toEqual([]);
});
