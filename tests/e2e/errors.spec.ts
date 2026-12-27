import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import {
  BACKUP_KEY,
  PROFILE_KEY,
  QUARANTINE_KEY,
  expectHudAdvance,
  hudSnapshot,
  readProfile,
  readRaw,
  ready,
  reloadReady,
  startFromHangar,
  trackErrors,
  waitForActiveHud,
  waitForHudCleared,
  type StoredProfile,
} from './helpers';

const LOST_TIP = 'Графический контекст потерян. Ожидание восстановления…';
const SAVED_CAPTION = 'Прогресс сохраняется в этом браузере. Для переноса скачайте профиль.';
const WRITE_FAILED_CAPTION =
  'Не удалось сохранить прогресс: хранилище переполнено или недоступно. Скачайте профиль в настройках.';
const WRITE_FAILED_TOAST = 'Не удалось сохранить прогресс. Скачайте профиль в настройках.';

test('WebGL context loss during a match returns to the hangar, blocks start, and recovers after restore', async ({
  page,
  browserName,
}, testInfo) => {
  test.skip(browserName !== 'chromium', 'WEBGL_lose_context recovery is exercised in Chromium.');
  test.setTimeout(180_000);
  const errors = trackErrors(page);
  await ready(page);
  await startFromHangar(page);
  const firstHud = await waitForActiveHud(page);
  expect(firstHud.paintedPixels).toBeGreaterThan(10_000);

  const lostResult = await page.evaluate(() => {
    const canvas = document.getElementById('world');
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Missing #world canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) throw new Error('Missing real WebGL2 context');
    const extension = gl.getExtension('WEBGL_lose_context');
    if (!extension)
      return { supported: false, lostImmediately: false, renderer: String(gl.getParameter(gl.RENDERER)) };
    Reflect.set(window, '__e2eLoseContextExtension', extension);
    extension.loseContext();
    return {
      supported: true,
      lostImmediately: gl.isContextLost(),
      renderer: String(gl.getParameter(gl.RENDERER)),
    };
  });
  expect(lostResult.supported, 'WEBGL_lose_context extension must be available').toBe(true);
  expect(lostResult.lostImmediately).toBe(true);

  // App-level reaction: active match is abandoned, lobby returns and start is blocked.
  await expect(page.locator('#tip')).toHaveText(LOST_TIP, { timeout: 15_000 });
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#resume')).toHaveCount(0);
  await expect(page.locator('#go')).toBeDisabled();
  await expect(page.locator('#title')).toBeVisible();
  // With the context lost the render loop stops, so the last HUD frame stays frozen.
  const frozenLostHud = await hudSnapshot(page);
  expect(frozenLostHud.paintedPixels).toBeGreaterThan(10_000);
  const lostState = await page.evaluate(() => {
    const canvas = document.getElementById('world');
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Missing #world canvas');
    const gl = canvas.getContext('webgl2');
    return gl ? { lost: gl.isContextLost(), width: gl.drawingBufferWidth } : null;
  });
  expect(lostState?.lost).toBe(true);
  await page.waitForTimeout(400);
  expect((await hudSnapshot(page)).hash, 'lost context stops HUD redraws').toBe(frozenLostHud.hash);
  await expect(page.locator('#tip')).toHaveText(LOST_TIP);
  await expect(page.locator('#go')).toBeDisabled();
  await expect(page.locator('#toast')).toBeHidden();

  const restoreCalled = await page.evaluate(() => {
    const extension = Reflect.get(window, '__e2eLoseContextExtension') as
      { restoreContext?: () => void } | undefined;
    if (!extension || typeof extension.restoreContext !== 'function') return false;
    extension.restoreContext();
    return true;
  });
  expect(restoreCalled).toBe(true);

  // Restore re-enables the hangar CTA and replaces the loss notice with the hero tip.
  await expect(page.locator('#go')).toBeEnabled({ timeout: 20_000 });
  await expect(page.locator('#tip')).not.toHaveText(LOST_TIP);
  await expect(page.locator('#tip')).toContainText('Удерживай прыжок');
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#overlay')).toBeHidden();
  // The restored menu loop resumes and clears the stale battle HUD from the canvas.
  await waitForHudCleared(page);
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const canvas = document.getElementById('world');
          if (!(canvas instanceof HTMLCanvasElement)) return null;
          const gl = canvas.getContext('webgl2');
          return gl ? { lost: gl.isContextLost(), width: gl.drawingBufferWidth } : null;
        }),
      { timeout: 15_000 },
    )
    .toMatchObject({ lost: false });
  const restoredWidth = await page.evaluate(() => {
    const canvas = document.getElementById('world');
    return canvas instanceof HTMLCanvasElement ? canvas.width : 0;
  });
  expect(restoredWidth).toBeGreaterThan(300);

  // A fresh match can start after restore and its HUD keeps advancing.
  await startFromHangar(page);
  const recoveredHud = await waitForActiveHud(page);
  const advanced = await expectHudAdvance(page, recoveredHud);
  expect(advanced.hash).not.toBe(recoveredHud.hash);
  expect(advanced.paintedPixels).toBeGreaterThan(10_000);
  await page.keyboard.press('Escape');
  await expect(page.locator('#resume')).toBeVisible();
  await expect(page.locator('#modalTitle')).toHaveText('Пауза');
  const pausedHud = await hudSnapshot(page);
  await page.waitForTimeout(250);
  expect((await hudSnapshot(page)).hash, 'pause freezes the HUD canvas').toBe(pausedHud.hash);
  await page.locator('#leave').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#go')).toBeEnabled({ timeout: 30_000 });
  await waitForHudCleared(page);

  await testInfo.attach('webgl-context-loss-evidence.json', {
    body: Buffer.from(
      JSON.stringify(
        {
          renderer: lostResult.renderer,
          extensionSupported: lostResult.supported,
          lostImmediately: lostResult.lostImmediately,
          lostTip: LOST_TIP,
          restoredHud: { paintedPixels: recoveredHud.paintedPixels, hash: recoveredHud.hash },
          recoveredHudHash: advanced.hash,
          errors,
        },
        null,
        2,
      ),
    ),
    contentType: 'application/json',
  });
  expect(errors).toEqual([]);
});

test('quota write failure never claims a save, exposes export recovery, and saves after storage recovers', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const descriptor = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem');
    if (!descriptor || typeof descriptor.value !== 'function') {
      throw new Error('Storage.prototype.setItem is unavailable');
    }
    const originalSetItem = descriptor.value as (this: Storage, key: string, value: string) => void;
    Storage.prototype.setItem = function (this: Storage, key: string, value: string): void {
      if (key.startsWith('sector07.career.v14') && this.getItem('e2e.storageWritable') !== '1') {
        throw new DOMException('Quota exceeded for E2E write-failure test', 'QuotaExceededError');
      }
      originalSetItem.call(this, key, value);
    };
  });
  const errors = trackErrors(page);
  await ready(page);

  // Boot write failed: nothing was stored and the UI already knows progress is unsaved.
  expect(await readRaw(page, PROFILE_KEY)).toBeNull();
  expect(await readRaw(page, BACKUP_KEY)).toBeNull();
  expect(await readRaw(page, QUARANTINE_KEY)).toBeNull();
  await expect(page.locator('#storage')).toHaveText(WRITE_FAILED_CAPTION);
  await expect(page.locator('#storage')).not.toContainText('Прогресс сохраняется');

  // A real UI mutation still applies in memory, but persistence reports the failure loudly.
  await page.locator('#editName').click();
  await expect(page.locator('#modalTitle')).toHaveText('Позывной бойца');
  await page.locator('#callsign').fill('Пилот');
  await page.locator('#finishKit').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#editName')).toContainText('Пилот');
  await expect(page.locator('#toast')).toBeVisible();
  await expect(page.locator('#toast')).toHaveText(WRITE_FAILED_TOAST);
  await expect(page.locator('#toast')).not.toContainText('Профиль загружен');
  await expect(page.locator('#toast')).not.toContainText('сохранён');
  expect(await readRaw(page, PROFILE_KEY)).toBeNull();
  expect(await readRaw(page, BACKUP_KEY)).toBeNull();

  // Settings shows the persistent warning (not the green "saved" caption).
  await page.locator('#settings').click();
  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'settings');
  await expect(page.locator('#options')).toBeVisible();
  await expect(page.locator('#storage')).toBeVisible();
  await expect(page.locator('#storage')).toHaveText(WRITE_FAILED_CAPTION);
  await expect(page.locator('#storage')).not.toContainText('Прогресс сохраняется');

  // Documented recovery: the in-memory profile can still be downloaded and is current.
  const pending = page.waitForEvent('download');
  await page.locator('#save').click();
  const download = await pending;
  const file = await download.path();
  if (!file) throw new Error('Write-failure export did not produce a file');
  expect(download.suggestedFilename()).toBe('Sector-07-profile.json');
  const exported = JSON.parse(await readFile(file, 'utf8')) as StoredProfile;
  expect(exported.version).toBe(4);
  expect(exported.callsign).toBe('Пилот');
  expect(exported.credits).toBe(600);
  expect(exported.xp).toBe(0);
  expect(exported.history).toEqual([]);
  expect(exported.meta?.version).toBe(1);
  expect(await readRaw(page, PROFILE_KEY)).toBeNull();

  // Storage recovers (quota freed / permission restored): repeating the action now saves.
  await page.evaluate(() => localStorage.setItem('e2e.storageWritable', '1'));
  await page.locator('#close').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await page.locator('#editName').click();
  await page.locator('#callsign').fill('Сохранён');
  await page.locator('#finishKit').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#editName')).toContainText('Сохранён');
  await expect.poll(async () => (await readProfile(page)).callsign).toBe('Сохранён');
  const savedRaw = await readRaw(page);
  if (savedRaw === null) throw new Error('Profile was not saved after storage recovered');
  expect(JSON.parse(savedRaw) as StoredProfile).toMatchObject({
    version: 4,
    callsign: 'Сохранён',
    credits: 600,
    xp: 0,
  });

  await page.locator('#settings').click();
  await expect(page.locator('#storage')).toBeVisible();
  await expect(page.locator('#storage')).toHaveText(SAVED_CAPTION);
  await page.locator('#close').click();
  await expect(page.locator('#overlay')).toBeHidden();

  // The recovered save survives a reload, and no recovery dialog remains.
  await reloadReady(page);
  await expect(page.locator('#recoveryDialog')).toHaveCount(0);
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#editName')).toContainText('Сохранён');
  await expect(page.locator('#storage')).toHaveText(SAVED_CAPTION);
  expect(await readRaw(page)).toBe(savedRaw);
  expect(await readRaw(page, QUARANTINE_KEY)).toBeNull();

  await testInfo.attach('storage-write-failure-evidence.json', {
    body: Buffer.from(
      JSON.stringify(
        {
          primaryDuringFailure: null,
          warningToast: WRITE_FAILED_TOAST,
          warningCaption: WRITE_FAILED_CAPTION,
          exportCallsign: exported.callsign,
          savedAfterRecovery: JSON.parse(savedRaw) as unknown,
        },
        null,
        2,
      ),
    ),
    contentType: 'application/json',
  });
  expect(errors).toEqual([]);
});

test('clean profile edit rotates the backup and reloads the same saved state without errors', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await ready(page);
  const raw0 = await readRaw(page);
  if (raw0 === null) throw new Error('Fresh boot did not write a profile');
  expect(await readRaw(page, BACKUP_KEY)).toBeNull();
  await expect(page.locator('#storage')).toHaveText(SAVED_CAPTION);

  await page.locator('#editName').click();
  await page.locator('#callsign').fill('Пилот-07');
  await page.locator('#finishKit').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#editName')).toContainText('Пилот-07');
  const raw1 = await readRaw(page);
  if (raw1 === null) throw new Error('Edited profile was not written');
  expect(raw1).not.toBe(raw0);
  expect((JSON.parse(raw1) as StoredProfile).callsign).toBe('Пилот-07');
  expect(await readRaw(page, BACKUP_KEY)).toBe(raw0);
  expect(await readRaw(page, QUARANTINE_KEY)).toBeNull();

  await reloadReady(page);
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#editName')).toContainText('Пилот-07');
  await expect(page.locator('#storage')).toHaveText(SAVED_CAPTION);
  expect(await readRaw(page)).toBe(raw1);
  expect(await readRaw(page, BACKUP_KEY)).toBe(raw0);
  const profile = await readProfile(page);
  expect(profile.version).toBe(4);
  expect(profile.callsign).toBe('Пилот-07');
  expect(profile.credits).toBe(600);
  expect(profile.xp).toBe(0);
  expect(profile.history).toEqual([]);
  expect(errors).toEqual([]);
});
