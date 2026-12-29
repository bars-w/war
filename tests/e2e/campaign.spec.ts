import { test, expect, type Page } from '@playwright/test';
import {
  PROFILE_KEY,
  readProfile,
  ready,
  reloadReady,
  startFromHangar,
  trackErrors,
  waitForActiveHud,
  waitForHudCleared,
} from './helpers';

test('campaign is the primary entry: opening scenes, briefing, mission, pause and return', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await ready(page);

  await expect(page.locator('#campaignStart')).toBeVisible();
  await expect(page.locator('#campaignStart')).toContainText('НАЧАТЬ СМЕНУ');
  await expect(page.locator('#campaignStart')).toContainText(/Акт I · Смена 01 \/ 14/i);
  await expect(page.locator('#go')).toContainText('Свободный бой');

  await page.locator('#campaignStart').click();
  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'campaignScene');
  await expect(page.locator('#box')).toContainText('Первая смена');
  await expect(page.locator('.scene-count')).toHaveText('01 / 03');

  await page.locator('#campaignNext').click();
  await expect(page.locator('#box')).toContainText('Сначала осмотрись');
  await expect(page.locator('.scene-count')).toHaveText('02 / 03');
  await expect(page.locator('.scene-hero')).toBeVisible();

  await page.locator('#campaignNext').click();
  await expect(page.locator('#box')).toContainText('Удержать рубеж');
  await page.locator('#campaignNext').click();

  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'campaignBriefing');
  await expect(page.locator('#box')).toContainText('300 очков');
  await expect(page.locator('#box')).toContainText('6 мин');
  await expect(page.locator('#campaignLaunch')).toHaveText('Начать смену');
  await expect(page.locator('.campaign-step.done')).toHaveCount(0);

  await page.locator('#campaignLaunch').click();
  await expect(page.locator('#menu')).toBeHidden({ timeout: 90_000 });
  await waitForActiveHud(page);
  await page.keyboard.down('d');
  await page.waitForTimeout(500);
  await page.keyboard.up('d');
  await page.keyboard.press('Escape');
  await expect(page.locator('#resume')).toBeVisible();
  await expect(page.locator('#modalTitle')).toHaveText('Смена на паузе');
  await expect(page.locator('#box')).toContainText('Первая смена');
  await expect(page.locator('#box')).toContainText('300 очков');
  await expect(page.locator('#leave')).toHaveText('Выйти из смены');

  await page.locator('#leave').click();
  await expect(page.locator('#menu')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#base')).toBeVisible();
  await expect(page.locator('#campaignStart')).toContainText('НАЧАТЬ СМЕНУ');
  await waitForHudCleared(page);

  const stored = await readProfile(page);
  const campaign = (stored as unknown as { campaign?: { seen?: string[]; completed?: string[] } }).campaign;
  expect(campaign?.seen).toContain('first-watch:intro');
  expect(campaign?.completed).toEqual([]);

  // Seen opening is skipped on the next visit; the mission is still available.
  await page.locator('#campaignStart').click();
  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'campaignBriefing');
  await page.locator('#campaignBack').click();
  await expect(page.locator('#overlay')).toBeHidden();
  expect(errors).toEqual([]);
});

test('skipping the opening still marks it seen and keeps the mission uncompleted', async ({ page }) => {
  await ready(page);
  await page.locator('#campaignStart').click();
  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'campaignScene');
  await page.locator('#campaignSkip').click();
  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'campaignBriefing');

  const raw = await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY);
  expect(raw).not.toBeNull();
  const campaign = (JSON.parse(raw ?? '{}') as { campaign?: { seen?: string[]; completed?: string[] } })
    .campaign;
  expect(campaign?.seen).toContain('first-watch:intro');
  expect(campaign?.completed).toEqual([]);
});

test('completed campaign exposes the operation archive with replayable briefings', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  await page.evaluate(
    ({ key, completed, seen }) => {
      const raw = localStorage.getItem(key);
      if (!raw) throw new Error('Missing profile');
      const profile = JSON.parse(raw) as { campaign?: unknown };
      profile.campaign = { version: 1, completed, seen };
      localStorage.setItem(key, JSON.stringify(profile));
    },
    {
      key: PROFILE_KEY,
      completed: [
        'first-watch',
        'breach',
        'colossus',
        'quiet-hour',
        'iron-tide',
        'broken-signal',
        'white-heat',
        'reactor-loop',
        'casting-cores',
        'core-echo',
        'foundry-warden',
        'three-loops',
        'heart-mold',
        'cold-shutdown',
      ],
      seen: [
        'first-watch:intro',
        'breach:intro',
        'colossus:intro',
        'quiet-hour:intro',
        'iron-tide:intro',
        'broken-signal:intro',
        'white-heat:intro',
        'reactor-loop:intro',
        'casting-cores:intro',
        'core-echo:intro',
        'foundry-warden:intro',
        'three-loops:intro',
        'heart-mold:intro',
        'cold-shutdown:intro',
      ],
    },
  );
  await reloadReady(page);
  await expect(page.locator('#campaignStart')).toContainText('СМЕНЫ ПРОЙДЕНЫ');
  await page.locator('#campaignStart').click();
  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'campaignArchive');
  await expect(page.locator('.campaign-archive article')).toHaveCount(14);
  await expect(page.locator('.campaign-archive')).toContainText(/Акт II/i);
  await expect(page.locator('.campaign-archive')).toContainText(/Акт III/i);
  await expect(page.locator('.campaign-step.done')).toHaveCount(14);
  await expect(page.locator('[data-campaign-replay="first-watch"]')).toBeEnabled();
  await page.locator('[data-campaign-replay="first-watch"]').click();
  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'campaignBriefing');
  await expect(page.locator('#campaignLaunch')).toHaveText('Повторить смену');
  await expect(page.locator('.campaign-step.done')).toHaveCount(14);
  expect(errors).toEqual([]);
});

test('free-play CTA remains available alongside the campaign', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  await expect(page.locator('#campaignStart')).toBeVisible();
  await startFromHangar(page);
  await waitForActiveHud(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('#modalTitle')).toHaveText('Пауза');
  await page.locator('#leave').click();
  await expect(page.locator('#campaignStart')).toBeVisible();
  expect(errors).toEqual([]);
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

test('fresh profile first meets the staging screen; Begin opens the authored opening', async ({ page }) => {
  const errors = trackErrors(page);
  await rawReady(page);
  await expect(page.locator('#staging')).toBeVisible();
  await expect(page.locator('#base')).toBeHidden();
  await expect(page.locator('#stagingTitle')).toHaveText('ВАХТА');
  await expect(page.locator('#stagingBegin')).toBeFocused();
  await expect(page.locator('#staging')).toContainText('ОПЕРАЦИЯ «ВАХТА»');
  await expect(page.locator('#staging')).toContainText('Первая смена начинается там');

  await page.locator('#stagingBegin').click();
  await expect(page.locator('#staging')).toBeHidden();
  await expect(page.locator('#base')).toBeVisible();
  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'campaignScene');
  await expect(page.locator('#box')).toContainText('Первая смена');

  const raw = await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY);
  const profile = JSON.parse(raw ?? '{}') as {
    stats?: { matches?: number };
    campaign?: { seen?: string[]; completed?: string[] };
  };
  expect(profile.campaign?.seen).toContain('sector07:entry');
  expect(profile.campaign?.seen).not.toContain('first-watch:intro');
  expect(profile.campaign?.completed).toEqual([]);
  expect(profile.stats?.matches ?? 0).toBe(0);

  await page.locator('#close').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await reloadReady(page);
  await expect(page.locator('#staging')).toBeHidden();
  await expect(page.locator('#base')).toBeVisible();
  await expect(page.locator('#campaignStart')).toContainText('НАЧАТЬ СМЕНУ');
  expect(errors).toEqual([]);
});

test('Escape on staging dismisses it for the tab session without touching the profile', async ({ page }) => {
  const errors = trackErrors(page);
  await rawReady(page);
  await expect(page.locator('#staging')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#staging')).toBeHidden();
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#base')).toBeVisible();
  await expect(page.locator('#campaignStart')).toBeFocused();
  await expect(page.locator('#go')).toBeEnabled();
  const raw = await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY);
  const campaign = (JSON.parse(raw ?? '{}') as { campaign?: { seen?: string[] } }).campaign;
  expect(campaign?.seen).not.toContain('sector07:entry');
  expect(campaign?.seen).not.toContain('first-watch:intro');
  expect(await page.evaluate(() => sessionStorage.getItem('sector07.entry.dismissed'))).toBe('1');

  await reloadReady(page);
  await expect(page.locator('#staging')).toBeHidden();
  await expect(page.locator('#base')).toBeVisible();
  expect(errors).toEqual([]);
});
test('camera shake preference persists across reloads', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  await page.locator('#settings').click();
  const shake = page.locator('#shake');
  await expect(shake).toBeChecked();
  await shake.uncheck();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('sector07.shake'))).toBe('off');

  await reloadReady(page);
  await page.locator('#settings').click();
  await expect(page.locator('#shake')).not.toBeChecked();
  await page.locator('#shake').check();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('sector07.shake'))).toBe('on');
  await page.locator('#close').click();
  await expect(page.locator('#overlay')).toBeHidden();
  expect(errors).toEqual([]);
});
test('campaign pause exposes the radio journal for spoken lines', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  await page.locator('#campaignStart').click();
  await page.locator('#campaignSkip').click();
  await expect(page.locator('#campaignLaunch')).toBeVisible();
  await page.locator('#campaignLaunch').click();
  await expect(page.locator('#menu')).toBeHidden({ timeout: 90_000 });
  await waitForActiveHud(page);
  // The welcome line fires after one simulated second; wait generously under software WebGL.
  await page.waitForTimeout(4500);
  await page.keyboard.press('Escape');
  await expect(page.locator('#resume')).toBeVisible();
  await expect(page.locator('.pause-log')).toBeVisible();
  await expect(page.locator('.pause-log')).toContainText('Журнал эфира');
  await page.locator('.pause-log summary').click();
  await expect(page.locator('.pause-log')).toContainText('Риф');
  await expect(page.locator('.pause-log p').first()).toBeVisible();
  await expect(page.locator('#leave')).toBeVisible();
  await page.locator('#leave').click();
  await expect(page.locator('#menu')).toBeVisible({ timeout: 30_000 });
  expect(errors).toEqual([]);
});
