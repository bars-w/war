import { expect, test, type Page } from '@playwright/test';
import { skipEntry } from './helpers';

const PROFILE_KEY = 'sector07.career.v14';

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

test('career commands update profile v4, open the earned crate and survive reload', async ({ page }) => {
  await ready(page);
  const profile = await page.evaluate(
    (key) =>
      JSON.parse(localStorage.getItem(key) ?? 'null') as {
        version: number;
        meta?: { seconds: number; components: number; crystals: number; owned: number[] };
      } | null,
    PROFILE_KEY,
  );
  expect(profile?.version).toBe(4);
  expect(profile?.meta).toBeTruthy();
  const ownedBefore = profile?.meta?.owned.length ?? 0;

  await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    if (!raw) throw new Error('profile missing');
    const saved = JSON.parse(raw) as { meta: { seconds: number; components: number; crystals: number } };
    saved.meta.seconds = 1080;
    saved.meta.components = 160;
    saved.meta.crystals = 50;
    localStorage.setItem(key, JSON.stringify(saved));
  }, PROFILE_KEY);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () =>
      (!document.getElementById('preparing') || !document.getElementById('preparing')?.isConnected) &&
      !(document.getElementById('go') as HTMLButtonElement | null)?.disabled,
    undefined,
    { timeout: 90_000 },
  );
  await skipEntry(page);
  await page.locator('#nav button').nth(5).click();
  await page.locator('#openCrate').click();
  await expect(page.locator('#dropDone')).toBeVisible();
  await page.locator('#dropDone').click();
  const afterCrate = await page.evaluate(
    (key) =>
      JSON.parse(localStorage.getItem(key) ?? 'null') as {
        meta: { seconds: number; owned: number[] };
      } | null,
    PROFILE_KEY,
  );
  expect(afterCrate?.meta.seconds).toBe(0);
  expect(afterCrate?.meta.owned.length).toBeGreaterThanOrEqual(ownedBefore);

  await page.locator('#nav button').nth(2).click();
  await page.locator('[data-buy="12"]').click();
  const afterBuy = await page.evaluate(
    (key) =>
      JSON.parse(localStorage.getItem(key) ?? 'null') as {
        owned: number[];
        meta: { crystals: number };
      } | null,
    PROFILE_KEY,
  );
  expect(afterBuy?.owned).toContain(12);
  expect(afterBuy?.meta.crystals).toBe(0);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () =>
      (!document.getElementById('preparing') || !document.getElementById('preparing')?.isConnected) &&
      !(document.getElementById('go') as HTMLButtonElement | null)?.disabled,
    undefined,
    { timeout: 90_000 },
  );
  const afterReload = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? 'null') as { owned: number[] } | null,
    PROFILE_KEY,
  );
  expect(afterReload?.owned).toContain(12);
});
