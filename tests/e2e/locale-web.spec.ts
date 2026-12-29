import { expect, test } from '@playwright/test';
import { trackErrors, waitReady } from './helpers';

test.skip(({ browserName }) => browserName !== 'chromium', 'English locale smoke uses Chromium');

test('?lang=en switches the live hangar to English for localized domain layers', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  await page.goto('/?lang=en', { waitUntil: 'domcontentloaded' });
  await waitReady(page);
  const body = await page.locator('body').innerText();
  for (const expected of [
    'Assault',
    'Rocket and turret for fire support',
    'Rocket',
    'Turret',
    'Hold jump to fly. Release to recover thrust.',
    'DOMINATION',
    'SKYLINE RIDGE',
    'Selin',
    'Noel',
    'Aira',
    'Ren',
    'SELIN',
    'VLR-7 Tact',
    'PD-9 Chance',
    'K-1 Thorn',
    'KSR-4 Rumble',
    'OSA-9 Swift',
  ]) {
    expect(body).toContain(expected);
  }
  expect(body).not.toContain('Ракета и турель для огневой поддержки');
  expect(body).not.toContain('Селин');
  expect(body).not.toContain('VLR-7 Такт');
  expect(body).not.toContain('PD-9 Шанс');
  expect(errors).toEqual([]);
});

test('stored web language survives reload and ?lang= overrides it', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  await page.addInitScript(() => window.localStorage.setItem('sector07.locale', 'en'));
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await waitReady(page);
  await expect(page.locator('body')).toContainText('Rocket and turret for fire support');
  await page.goto('/?lang=ru', { waitUntil: 'domcontentloaded' });
  await waitReady(page);
  const russian = await page.locator('body').innerText();
  expect(russian).toContain('Штурмовик');
  expect(russian).toContain('Ракета и турель для огневой поддержки');
  expect(russian).not.toContain('Rocket and turret for fire support');
  expect(russian).toContain('Селин');
  expect(russian).toContain('СЕЛИН');
  expect(russian).toContain('VLR-7 Такт');
  expect(russian).toContain('PD-9 Шанс');
  expect(russian).not.toContain('VLR-7 Tact');
  expect(errors).toEqual([]);
});
