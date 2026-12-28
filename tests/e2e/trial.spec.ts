import { expect, test } from '@playwright/test';
import {
  expectHudAdvance,
  hudSnapshot,
  readProfile,
  readRaw,
  ready,
  trackErrors,
  waitForActiveHud,
  waitForHudCleared,
} from './helpers';

/** Parse the production timeLabel format MM:SS.ss into milliseconds. */
function trialMilliseconds(label: string): number {
  const match = /^(\d{2}):(\d{2})\.(\d{2})$/.exec(label.trim());
  if (!match) throw new Error('Unexpected trial timer label: ' + label);
  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  const centiseconds = Number(match[3]);
  return (minutes * 60 + seconds) * 1000 + centiseconds * 10;
}

test('time trial starts its timer on input, pauses with trial-specific dialog and leaves without rewards', async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const errors = trackErrors(page);
  await ready(page);
  const savedBefore = await readRaw(page);
  if (savedBefore === null) throw new Error('Fresh boot did not persist a career profile');
  const profileBefore = await readProfile(page);
  const walletBefore = (await page.locator('#wallet').textContent())?.trim() ?? '';

  await page.locator('#trial').click();
  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'course');
  await expect(page.locator('#modalTitle')).toHaveText('Забег на время');
  await expect(page.locator('#startRun')).toBeVisible();
  await expect(page.locator('#body')).toContainText('Время пойдёт с первого шага или прыжка');

  await page.locator('#startRun').click();
  await expect(page.locator('#menu')).toBeHidden({ timeout: 90_000 });
  const hud = await waitForActiveHud(page);

  // Entering the course must not start the clock: only a movement/jump key does.
  await page.keyboard.press('Escape');
  await expect(page.locator('#resume')).toBeVisible();
  await expect(page.locator('#modalTitle')).toHaveText('Забег на паузе');
  await expect(page.locator('#leave')).toHaveText('В ангар');
  await expect(page.locator('#body')).toContainText('Пройдите точки по порядку');
  const timer = page.locator('#body p b').first();
  await expect(timer).toHaveText('00:00.00');
  // Pausing freezes the render loop: the last HUD frame remains on screen byte-for-byte.
  const pausedAtStart = await hudSnapshot(page);
  expect(pausedAtStart.paintedPixels).toBeGreaterThan(10_000);
  await page.waitForTimeout(350);
  expect((await hudSnapshot(page)).hash, 'paused trial stays paused').toBe(pausedAtStart.hash);

  await page.locator('#resume').click();
  await expect(page.locator('#resume')).toBeHidden();
  await expect(page.locator('#menu')).toBeHidden();
  const resumedHud = await waitForActiveHud(page);

  // Real keyboard input moves the fighter and starts the trial clock.
  await page.keyboard.down('KeyD');
  try {
    // Give the 180 Hz accumulator enough wall time under software WebGL/headless
    // frame clamping to clear the 250 ms assertion below.
    await page.waitForTimeout(1800);
  } finally {
    await page.keyboard.up('KeyD');
  }
  const movedHud = await expectHudAdvance(page, resumedHud);
  expect(movedHud.hash).not.toBe(resumedHud.hash);

  await page.keyboard.press('Escape');
  await expect(page.locator('#resume')).toBeVisible();
  await expect(page.locator('#modalTitle')).toHaveText('Забег на паузе');
  const timerAfterInput = ((await timer.textContent()) ?? '').trim();
  const elapsedMs = trialMilliseconds(timerAfterInput);
  expect(elapsedMs, 'timer value after 1.8s of movement: ' + timerAfterInput).toBeGreaterThanOrEqual(250);
  expect(elapsedMs, 'timer must reflect real elapsed trial time: ' + timerAfterInput).toBeLessThan(10_000);
  const pausedAfterInput = await hudSnapshot(page);
  await page.waitForTimeout(250);
  expect((await hudSnapshot(page)).hash, 'paused trial HUD stays frozen').toBe(pausedAfterInput.hash);

  await page.locator('#leave').click();
  await expect(page.locator('#resume')).toBeHidden();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#menu')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#go')).toBeEnabled({ timeout: 30_000 });
  await expect(page.locator('#title')).toBeVisible();
  await expect(page.locator('#trial')).toBeVisible();
  await expect(page.locator('#wallet')).toContainText('К');
  expect((await page.locator('#wallet').textContent())?.trim(), 'wallet unchanged').toBe(walletBefore);
  await waitForHudCleared(page);

  // An abandoned run grants nothing: primary bytes, backup and every reward counter match.
  const savedAfter = await readRaw(page);
  expect(savedAfter, 'leaving an unfinished trial must not rewrite the profile').toBe(savedBefore);
  const profileAfter = await readProfile(page);
  expect(profileAfter.xp).toBe(profileBefore.xp);
  expect(profileAfter.credits).toBe(profileBefore.credits);
  expect(profileAfter.stats.matches).toBe(profileBefore.stats.matches);
  expect(profileAfter.history).toHaveLength(profileBefore.history.length);
  expect(profileAfter.trials).toEqual(profileBefore.trials);

  await testInfo.attach('trial-evidence.json', {
    body: Buffer.from(
      JSON.stringify(
        {
          initialHud: { paintedPixels: hud.paintedPixels, hash: hud.hash },
          pausedHudHash: pausedAtStart.hash,
          resumedHudHash: resumedHud.hash,
          movedHudHash: movedHud.hash,
          timerBeforeInput: '00:00.00',
          timerAfterInput: timerAfterInput,
          elapsedMs,
          profileBytesUnchanged: savedAfter === savedBefore,
          xp: profileAfter.xp,
          credits: profileAfter.credits,
        },
        null,
        2,
      ),
    ),
    contentType: 'application/json',
  });
  expect(movedHud.paintedPixels).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
