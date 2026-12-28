import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { skipEntry } from './helpers';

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
  await page.evaluate(() => document.fonts.ready);
}

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  return results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
}

async function openAndAudit(page: Page, selector: string) {
  await page.locator(selector).click();
  // #box has an opening animation; audit the settled, fully opaque dialog.
  await page.waitForTimeout(400);
  expect(await seriousViolations(page), selector).toEqual([]);
  await page.locator('#close').click();
}

test('primary hangar, dialogs, and pause have no serious automated accessibility violations', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  // Reduced-motion CSS disables the opening fade, so axe measures final colors
  // deterministically even on slow software WebGL frame cadence.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await ready(page);
  expect(await seriousViolations(page), 'hangar').toEqual([]);
  await openAndAudit(page, '#modePicker');
  await openAndAudit(page, '#help');
  await openAndAudit(page, '#settings');
  await page.locator('#go').click();
  await expect(page.locator('#menu')).toBeHidden({ timeout: 90_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#resume')).toBeVisible();
  await page.waitForTimeout(300);
  expect(await seriousViolations(page), 'pause').toEqual([]);
});
async function rawReady(page: Page): Promise<void> {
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

test('first-run staging has no serious automated accessibility violations', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await rawReady(page);
  await expect(page.locator('#staging')).toBeVisible();
  await expect(page.locator('#stagingBegin')).toBeFocused();
  await page.waitForTimeout(350);
  expect(await seriousViolations(page), 'staging').toEqual([]);
});
