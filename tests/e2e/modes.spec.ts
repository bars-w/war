import { expect, test } from '@playwright/test';
import {
  HUD_PAINTED_MIN,
  expectHudAdvance,
  hudSnapshot,
  readProfile,
  ready,
  reloadReady,
  startFromHangar,
  trackErrors,
  waitForActiveHud,
  waitForHudCleared,
} from './helpers';

interface ModeExpectation {
  readonly type: string;
  readonly name: string;
  readonly goal: string;
}

// DOM order follows the MODE_RULES declaration consumed by bindModes().
const MODES: readonly ModeExpectation[] = [
  { type: 'survival', name: 'Осада', goal: 'Отбейте 5 волн и уничтожьте «Колосс»' },
  { type: 'annihilation', name: 'Истребление', goal: 'Выиграйте 3 раунда без возрождений' },
  { type: 'team3', name: 'Три отряда', goal: 'Наберите больше устранений' },
  { type: 'crystal3', name: 'Три базы', goal: 'Доставьте кристаллы на 100 очков' },
  { type: 'team', name: 'Противостояние', goal: 'Наберите больше устранений' },
  { type: 'domination', name: 'Захват', goal: 'Займите точки и наберите 1 000 очков' },
  { type: 'crystal', name: 'Сбор ресурсов', goal: 'Доставьте кристаллы на 100 очков' },
  { type: 'artifact', name: 'Артефакт', goal: 'Удерживайте артефакт до 100 очков' },
  { type: 'duel', name: 'Дуэль', goal: 'Устраните соперника больше раз' },
];

test('all nine modes are selectable in #modePicker, persisted and survive reload', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);

  await page.locator('#modePicker').click();
  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'modes');
  await expect(page.locator('#modeList button')).toHaveCount(MODES.length);
  const listed = await page.locator('#modeList button').evaluateAll((buttons) =>
    buttons.map((button) => ({
      id: button.id,
      text: (button.textContent ?? '').replace(/\s+/g, ' ').trim(),
    })),
  );
  expect(listed.map((entry) => entry.id)).toEqual(MODES.map((mode) => 'mode-' + mode.type));
  for (const [index, mode] of MODES.entries()) {
    expect(listed[index]?.text).toContain(mode.name);
  }
  await page.locator('#close').click();
  await expect(page.locator('#overlay')).toBeHidden();

  let current = (await readProfile(page)).gameType;
  for (const mode of MODES) {
    await page.locator('#modePicker').click();
    await expect(page.locator('#box')).toHaveAttribute('data-screen', 'modes');
    // The dialog reflects the command result: only the persisted mode is pressed.
    await expect(page.locator('#mode-' + current)).toHaveAttribute('aria-pressed', 'true');
    const pick = page.locator('#mode-' + mode.type);
    await expect(pick).toBeVisible();
    await expect(pick).toContainText(mode.name);
    await expect(pick).toHaveAttribute('aria-pressed', String(current === mode.type));
    await pick.click();
    await expect(page.locator('#overlay')).toBeHidden();
    await expect(page.locator('#modePicker')).toContainText(mode.name);
    await expect(page.locator('#briefing')).toContainText(mode.goal);
    await expect.poll(async () => (await readProfile(page)).gameType).toBe(mode.type);
    expect((await readProfile(page)).version).toBe(4);
    current = mode.type;
  }

  const finalMode = MODES.at(-1);
  if (!finalMode) throw new Error('Mode table is empty');
  await reloadReady(page);
  await expect(page.locator('#modePicker')).toContainText(finalMode.name);
  await expect(page.locator('#briefing')).toContainText(finalMode.goal);
  expect((await readProfile(page)).gameType).toBe(finalMode.type);
  expect(errors).toEqual([]);
});

test('every mode starts from the hangar, paints an advancing HUD, pauses and leaves cleanly', async ({
  page,
  browserName,
}, testInfo) => {
  test.skip(
    browserName !== 'chromium',
    'Nine full matches are Chromium-only; picker coverage runs in every engine.',
  );
  test.setTimeout(420_000);
  const errors = trackErrors(page);
  await ready(page);
  const evidence: Array<{
    mode: string;
    paintedPixels: number;
    startHash: number;
    advancedHash: number;
    pausedPixels: number;
  }> = [];

  for (const mode of MODES) {
    await page.locator('#modePicker').click();
    const pick = page.locator('#mode-' + mode.type);
    await expect(pick).toBeVisible();
    await pick.click();
    await expect(page.locator('#overlay')).toBeHidden();
    await expect(page.locator('#modePicker')).toContainText(mode.name);
    expect((await readProfile(page)).gameType, 'selected mode persisted ' + mode.type).toBe(mode.type);

    await startFromHangar(page);
    const start = await waitForActiveHud(page);
    expect(start.width, mode.type + ' HUD backing width').toBeGreaterThan(300);
    expect(start.height, mode.type + ' HUD backing height').toBeGreaterThan(150);
    expect(start.dataLength, mode.type + ' HUD PNG payload').toBeGreaterThan(5_000);
    expect(start.paintedPixels, mode.type + ' painted HUD').toBeGreaterThan(HUD_PAINTED_MIN);

    // A frozen simulation leaves drawHUD() with the same timer/units frame after frame.
    const advanced = await expectHudAdvance(page, start);
    expect(advanced.hash, mode.type + ' HUD advanced').not.toBe(start.hash);

    await page.keyboard.press('Escape');
    await expect(page.locator('#resume')).toBeVisible();
    await expect(page.locator('#modalTitle')).toHaveText('Пауза');
    await expect(page.locator('#leave')).toHaveText('Выйти из матча');
    // Pausing stops the render loop, so the last painted HUD frame must stay frozen.
    const paused = await hudSnapshot(page);
    expect(paused.paintedPixels, mode.type + ' painted before pause').toBeGreaterThan(HUD_PAINTED_MIN);
    await page.waitForTimeout(250);
    expect((await hudSnapshot(page)).hash, mode.type + ' stays paused').toBe(paused.hash);
    evidence.push({
      mode: mode.type,
      paintedPixels: start.paintedPixels,
      startHash: start.hash,
      advancedHash: advanced.hash,
      pausedPixels: paused.paintedPixels,
    });

    await page.locator('#leave').click();
    await expect(page.locator('#resume')).toBeHidden();
    await expect(page.locator('#overlay')).toBeHidden();
    await expect(page.locator('#menu')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#go')).toBeEnabled({ timeout: 30_000 });
    await expect(page.locator('#title')).toBeVisible();
    await expect(page.locator('#modePicker')).toContainText(mode.name);
    await expect(page.locator('#briefing')).toContainText(mode.goal);
    await waitForHudCleared(page);
    expect((await readProfile(page)).gameType, mode.type + ' still selected after leaving').toBe(mode.type);
  }

  await testInfo.attach('modes-runtime-evidence.json', {
    body: Buffer.from(JSON.stringify(evidence, null, 2)),
    contentType: 'application/json',
  });
  expect(evidence).toHaveLength(MODES.length);
  expect(errors).toEqual([]);
});
