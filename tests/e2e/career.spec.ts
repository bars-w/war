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

test('career shop cosmetic purchase uses crystals, keeps credits and survives reload', async ({ page }) => {
  await ready(page);
  const profile = await page.evaluate(
    (key) =>
      JSON.parse(localStorage.getItem(key) ?? 'null') as {
        version: number;
        credits: number;
        meta?: { crystals: number; owned: number[] };
      } | null,
    PROFILE_KEY,
  );
  expect(profile?.version).toBe(4);
  expect(profile?.meta).toBeTruthy();
  expect(profile?.meta && 'components' in profile.meta).toBe(false);
  await expect(page.locator('#wallet')).toContainText('600');
  await expect(page.locator('#wallet')).not.toContainText('Т');
  await expect(page.locator('#wallet .teal')).toHaveCount(0);

  await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    if (!raw) throw new Error('profile missing');
    const saved = JSON.parse(raw) as { meta: { crystals: number } };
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

  await page.locator('#nav button').nth(2).click();
  await expect(page.locator('#store')).toBeVisible();
  await page.locator('[data-buy="12"]').click();
  const afterBuy = await page.evaluate(
    (key) =>
      JSON.parse(localStorage.getItem(key) ?? 'null') as {
        credits: number;
        owned: number[];
        meta: Record<string, unknown>;
      } | null,
    PROFILE_KEY,
  );
  expect(afterBuy?.owned).toContain(12);
  expect(afterBuy?.meta.crystals).toBe(0);
  expect(afterBuy?.credits).toBe(600);
  expect(afterBuy?.meta && 'components' in afterBuy.meta).toBe(false);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () =>
      (!document.getElementById('preparing') || !document.getElementById('preparing')?.isConnected) &&
      !(document.getElementById('go') as HTMLButtonElement | null)?.disabled,
    undefined,
    { timeout: 90_000 },
  );
  const afterReload = await page.evaluate(
    (key) =>
      JSON.parse(localStorage.getItem(key) ?? 'null') as {
        credits: number;
        owned: number[];
        meta: Record<string, unknown>;
      } | null,
    PROFILE_KEY,
  );
  expect(afterReload?.owned).toContain(12);
  expect(afterReload?.meta.crystals).toBe(0);
  expect(afterReload?.credits).toBe(600);
  expect(afterReload?.meta && 'components' in afterReload.meta).toBe(false);
});
