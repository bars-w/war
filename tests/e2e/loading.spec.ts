import { expect, test, type Page } from '@playwright/test';
import { skipEntry } from './helpers';

const MAX_COLD_HANGAR_BYTES = 15_000_000;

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
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, (image) => image.decode().catch(() => undefined)));
  });
}

/** Wait for the initial entry screen/assets without any gesture (clicking enables audio and icons). */
async function coldReady(page: Page): Promise<void> {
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
}

test('cold entry stays inside the 15 MB budget and does not prefetch battle resources', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const responses = new Map<string, number>();
  page.on('response', async (response) => {
    const url = new URL(response.url());
    if (response.request().resourceType() === 'document') return;
    if (!url.pathname.includes('/assets/')) return;
    try {
      const body = await response.body();
      responses.set(url.pathname + url.search, body.byteLength);
    } catch {
      // A superseded hero preview may be aborted; it is not part of the cold hangar.
    }
  });

  await coldReady(page);
  await expect(page.locator('#staging')).toBeVisible();
  const assetRequests = [...responses.keys()];
  const totalBytes = [...responses.values()].reduce((sum, size) => sum + size, 0);
  expect(assetRequests.length).toBeGreaterThan(5);
  expect(totalBytes).toBeLessThanOrEqual(MAX_COLD_HANGAR_BYTES);
  expect(assetRequests.filter((path) => path.split('?')[0]?.endsWith('.glb.gz'))).toHaveLength(3);
  expect(assetRequests.some((path) => path.includes('_Distance'))).toBe(false);
  expect(assetRequests.some((path) => path.includes('/maps/'))).toBe(false);
  expect(assetRequests.some((path) => path.includes('/textures/summit'))).toBe(false);
  expect(assetRequests.some((path) => path.includes('/assets/combat-'))).toBe(false);
  expect(errors).toEqual([]);
});

test('the hangar remains keyboard-operable while a preview is loading and a failed match load can be retried', async ({
  page,
}) => {
  await ready(page);
  await expect(page.locator('#go')).toBeEnabled();
  await expect(page.locator('#title')).toContainText('Селин');
  await page.locator('#hero1').click();
  await expect(page.locator('#title')).toContainText('Ноэль', { timeout: 90_000 });
  await page.locator('#hero2').click();
  await expect(page.locator('#title')).toContainText('Айра', { timeout: 90_000 });
  await expect(page.locator('#go')).toBeEnabled();

  // One failed summit texture request must leave the hangar usable and Retry must recover.
  let failed = false;
  await page.route('**/textures/summit*', async (route) => {
    if (!failed) {
      failed = true;
      await route.abort();
    } else await route.continue();
  });
  await page.locator('#go').click();
  await expect(page.locator('#retry')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#menu')).toBeVisible();
  await page.locator('#retry').click();
  await expect(page.locator('#menu')).toBeHidden({ timeout: 90_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#leave')).toBeVisible();
  await page.locator('#leave').click();
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#go')).toBeEnabled({ timeout: 30_000 });
});
