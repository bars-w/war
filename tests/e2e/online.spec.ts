import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { skipEntry } from './helpers';

/** Production preview has no VITE_ONLINE_SERVER_URL, so the dialog must explain that online is off. */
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

test('online entry opens a styled dialog, switches modes, closes with Escape and keeps offline play working', async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await ready(page);

  // In-match reconnect/presence banner: accessible status, hidden by default outside a match.
  const networkNotice = page.locator('#networkNotice');
  await expect(networkNotice).toBeHidden();
  await expect(networkNotice).toHaveAttribute('role', 'status');
  await expect(networkNotice).toHaveAttribute('aria-live', 'polite');
  await expect(networkNotice).toHaveAttribute('aria-atomic', 'true');

  const online = page.locator('#online');
  await expect(online).toBeVisible();
  await expect(online).toContainText('Онлайн');
  // The new button must sit inside the footer launch strip without overlapping its neighbours.
  const geometry = await page.evaluate(() => {
    const ids = ['trial', 'online', 'go'] as const;
    const rects = ids.map((id) => {
      const element = document.getElementById(id);
      return element ? element.getBoundingClientRect() : null;
    });
    return rects.map((rect) =>
      rect ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } : null,
    );
  });
  for (const rect of geometry) expect(rect).not.toBeNull();
  const [trial, onlineRect, go] = geometry;
  if (!trial || !onlineRect || !go) throw new Error('launch buttons missing');
  expect(onlineRect.left).toBeGreaterThanOrEqual(trial.right - 1);
  expect(onlineRect.right).toBeLessThanOrEqual(go.left + 1);
  expect(Math.abs(onlineRect.top - trial.top)).toBeLessThanOrEqual(1);
  expect(Math.abs(onlineRect.bottom - trial.bottom)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath('01-hangar-online.png') });

  await online.click();
  const panel = page.locator('#onlinePanel');
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute('data-phase', 'unavailable');
  await expect(page.locator('#onlineStatusText')).toHaveText('Онлайн-сервер не настроен');
  await expect(page.locator('#onlineErrorText')).toContainText('не настроен');
  await expect(page.locator('#onlineErrorCode')).toContainText('server_not_configured');
  await expect(page.locator('#onlineFind')).toBeHidden();
  await expect(page.locator('#onlineRetry')).toBeHidden();
  await expect(page.locator('#close')).toBeVisible();
  // The dialog is a real modal: the hangar behind it is inert, and the primary action owns focus.
  await expect(page.locator('#onlineClose')).toBeFocused();
  await expect(page.locator('#base')).toHaveAttribute('inert', '');
  await page.screenshot({ path: testInfo.outputPath('online-dialog-unavailable.png') });
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  const serious = axe.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious',
  );
  expect(serious, 'online dialog').toEqual([]);

  // Both modes are selectable in the lobby even when the server is not configured.
  const duel = page.locator('#onlineDuel');
  const siege = page.locator('#onlineSiege');
  await expect(duel).toHaveAttribute('aria-pressed', 'true');
  await expect(siege).toHaveAttribute('aria-pressed', 'false');
  await siege.click();
  await expect(siege).toHaveAttribute('aria-pressed', 'true');
  await expect(duel).toHaveAttribute('aria-pressed', 'false');
  await expect(panel).toHaveAttribute('data-mode', 'siege');
  await expect(page.locator('#onlineSiege b')).toHaveText('Совместная осада');
  await expect(page.locator('#onlineDuel b')).toHaveText('Дуэль 1×1');
  await duel.click();
  await expect(duel).toHaveAttribute('aria-pressed', 'true');
  await expect(panel).toHaveAttribute('data-mode', 'duel');

  // Escape closes the online dialog and restores the hangar.
  await page.keyboard.press('Escape');
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#base')).toBeVisible();
  await expect(page.locator('#base')).not.toHaveAttribute('inert', '');

  // The X button closes it as well.
  await online.click();
  await expect(panel).toBeVisible();
  await page.locator('#close').click();
  await expect(page.locator('#overlay')).toBeHidden();

  // Keyboard opening: Tab/Shift+Tab back onto the online button and press Enter.
  await online.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(online).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel).toBeVisible();
  await expect(page.locator('#onlineClose')).toBeFocused();
  // Enter on the focused close action closes the dialog.
  await page.keyboard.press('Enter');
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#base')).toBeVisible();

  // Offline play is untouched by the unconfigured online mode.
  await page.locator('#go').click();
  await expect(page.locator('#menu')).toBeHidden({ timeout: 90_000 });
  await page.waitForTimeout(500);
  await expect(networkNotice).toBeHidden();
  expect(errors).toEqual([]);
});
