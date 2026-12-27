import { expect, test, type Page } from '@playwright/test';
import { readProfile, readRaw, ready, reloadReady, trackErrors, writeStoredProfile } from './helpers';

async function openTab(page: Page, index: number): Promise<void> {
  await page.locator('#nav button').nth(index).click();
}

test('selecting another hero persists in profile v4 and is restored after reload', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  await expect(page.locator('#hero0')).toHaveAttribute('aria-pressed', 'true');
  const rawBefore = await readRaw(page);

  await page.locator('#hero1').click();
  await expect(page.locator('#title')).toContainText('Ноэль');
  await expect(page.locator('#hero1')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#hero0')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await readProfile(page)).hero).toBe(1);
  const rawAfter = await readRaw(page);
  expect(rawAfter).not.toBe(rawBefore);
  const saved = await readProfile(page);
  expect(saved.version).toBe(4);
  expect(saved.hero).toBe(1);

  await reloadReady(page);
  await expect(page.locator('#title')).toContainText('Ноэль');
  await expect(page.locator('#hero1')).toHaveAttribute('aria-pressed', 'true');
  expect((await readProfile(page)).hero).toBe(1);
  expect(errors).toEqual([]);
});

test('changing battle class adapts the kit, persists and survives reload', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  const rawBefore = await readRaw(page);

  await page.locator('#roleChange').click();
  await expect(page.locator('#modalTitle')).toHaveText('Боевой класс');
  await expect(page.locator('#roleGrid button')).toHaveCount(5);
  await expect(page.locator('#role0')).toHaveAttribute('aria-pressed', 'true');
  // Hero 0 cannot pick Medic; the card must stay locked.
  await expect(page.locator('#role4')).toBeDisabled();
  await page.locator('#role2').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#roleChange')).toContainText('Разрушитель');
  await expect.poll(async () => (await readProfile(page)).role).toBe(2);
  const saved = await readProfile(page);
  expect(saved.kit.wristId).toBe(2);
  expect(saved.kit.deviceId).toBe(2);
  expect(await readRaw(page)).not.toBe(rawBefore);

  await reloadReady(page);
  await expect(page.locator('#roleChange')).toContainText('Разрушитель');
  await expect(page.locator('#roleChange')).not.toContainText('Штурмовик');
  const afterReload = await readProfile(page);
  expect(afterReload.role).toBe(2);
  expect(afterReload.kit.wristId).toBe(2);
  expect(afterReload.kit.deviceId).toBe(2);

  // The role dialog reopens with the persisted class pressed, not the default.
  await page.locator('#roleChange').click();
  await expect(page.locator('#role2')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#role0')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#close').click();
  expect(errors).toEqual([]);
});

test('hero skill training spends a point, persists, and refund restores it', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  await openTab(page, 1);
  await expect(page.locator('#train')).toBeVisible();
  const firstPerk = page.locator('#perk0');
  await expect(firstPerk.locator('strong')).toHaveText('0/3');
  await expect(firstPerk).toBeEnabled();
  await expect(page.locator('#refund')).toBeDisabled();
  // One free hero point plus one unspent assault school point.
  await expect(page.locator('#skillBadge')).toHaveText('2');
  const rawBefore = await readRaw(page);

  await firstPerk.click();
  await expect(page.locator('#perk0 strong')).toHaveText('1/3');
  await expect(page.locator('#perk0')).toHaveClass(/learned/);
  await expect(page.locator('#refund')).toBeEnabled();
  await expect(page.locator('#skillBadge')).toHaveText('1');
  await expect.poll(async () => (await readProfile(page)).skills[0]?.[0]).toBe(1);
  const rawTrained = await readRaw(page);
  expect(rawTrained).not.toBe(rawBefore);
  const trained = await readProfile(page);
  expect(trained.skills[0]?.slice(0, 1)).toEqual([1]);
  expect(trained.skills[0]?.slice(1).every((value) => value === 0)).toBe(true);

  await reloadReady(page);
  await openTab(page, 1);
  await expect(page.locator('#perk0 strong')).toHaveText('1/3');
  await expect(page.locator('#perk0')).toHaveClass(/learned/);
  await expect(page.locator('#refund')).toBeEnabled();
  expect((await readProfile(page)).skills[0]?.[0]).toBe(1);

  await page.locator('#refund').click();
  await expect(page.locator('#perk0 strong')).toHaveText('0/3');
  await expect(page.locator('#perk0')).not.toHaveClass(/learned/);
  await expect(page.locator('#refund')).toBeDisabled();
  await expect(page.locator('#perk0')).toBeEnabled();
  await expect(page.locator('#skillBadge')).toHaveText('2');
  await expect.poll(async () => (await readProfile(page)).skills[0]?.[0]).toBe(0);
  const refundedRaw = await readRaw(page);
  expect(refundedRaw).not.toBe(rawTrained);
  expect((await readProfile(page)).skills[0]?.every((value) => value === 0)).toBe(true);

  await reloadReady(page);
  expect((await readProfile(page)).skills[0]?.every((value) => value === 0)).toBe(true);
  await openTab(page, 1);
  await expect(page.locator('#perk0 strong')).toHaveText('0/3');
  await expect(page.locator('#refund')).toBeDisabled();
  expect(errors).toEqual([]);
});

test('class school training persists across reload and refund resets the school row', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  const seeded = await readProfile(page);
  if (!seeded.meta) throw new Error('Fresh profile has no meta progression');
  // Give the assault class enough XP for several school points, then migrate through storage.
  seeded.classXP = [450, 0, 0, 0, 0];
  await writeStoredProfile(page, seeded);
  await reloadReady(page);

  await openTab(page, 1);
  await expect(page.locator('#schoolButton')).toContainText('Школы • Штурмовик');
  await page.locator('#schoolButton').click();
  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'classSkills');
  await expect(page.locator('#schools')).toBeVisible();
  await expect(page.locator('#modalTitle')).toContainText('Штурмовик');
  const firstSkill = page.locator('#classSkill0');
  await expect(firstSkill.locator('em')).toHaveText('0/3');
  await expect(firstSkill).toBeEnabled();
  await expect(page.locator('#xpLine')).toContainText('Свободно очков 3');
  const rawBefore = await readRaw(page);

  await firstSkill.click();
  await expect(page.locator('#classSkill0 em')).toHaveText('1/3');
  await expect(page.locator('#classSkill0')).toHaveClass(/learned/);
  await expect(page.locator('#xpLine')).toContainText('Свободно очков 2');
  await expect.poll(async () => (await readProfile(page)).training[0]?.[0]).toBe(1);
  const rawTrained = await readRaw(page);
  expect(rawTrained).not.toBe(rawBefore);
  const trained = await readProfile(page);
  expect(trained.training[0]?.[0]).toBe(1);
  expect(trained.training[0]?.slice(1).every((value) => value === 0)).toBe(true);
  await page.locator('#doneClass').click();
  await expect(page.locator('#overlay')).toBeHidden();

  await reloadReady(page);
  await openTab(page, 1);
  await page.locator('#schoolButton').click();
  await expect(page.locator('#classSkill0 em')).toHaveText('1/3');
  await expect(page.locator('#xpLine')).toContainText('Свободно очков 2');
  expect((await readProfile(page)).training[0]?.[0]).toBe(1);

  await page.locator('#refundClass').click();
  await expect(page.locator('#classSkill0 em')).toHaveText('0/3');
  await expect(page.locator('#classSkill0')).not.toHaveClass(/learned/);
  await expect(page.locator('#classSkill0')).toBeEnabled();
  await expect(page.locator('#xpLine')).toContainText('Свободно очков 3');
  await expect.poll(async () => (await readProfile(page)).training[0]?.[0]).toBe(0);
  const refundedRaw = await readRaw(page);
  expect(refundedRaw).not.toBe(rawTrained);
  expect((await readProfile(page)).training[0]?.every((value) => value === 0)).toBe(true);
  await page.locator('#doneClass').click();
  await expect(page.locator('#overlay')).toBeHidden();

  await reloadReady(page);
  expect((await readProfile(page)).training[0]?.every((value) => value === 0)).toBe(true);
  await openTab(page, 1);
  await page.locator('#schoolButton').click();
  await expect(page.locator('#classSkill0 em')).toHaveText('0/3');
  await expect(page.locator('#classSkill0')).toBeEnabled();
  await expect(page.locator('#xpLine')).toContainText('Свободно очков 3');
  await page.locator('#doneClass').click();
  expect(errors).toEqual([]);
});

test('saving and applying a kit preset restores the old class and survives reload', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  const rawBefore = await readRaw(page);

  await page.locator('#presets').click();
  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'kits');
  await expect(page.locator('#save0')).toHaveText('Сохранить');
  await expect(page.locator('#apply0')).toBeDisabled();
  await page.locator('#save0').click();
  await expect(page.locator('#save0')).toHaveText('Обновить');
  await expect(page.locator('#apply0')).toBeEnabled();
  await expect(page.locator('#toast')).toHaveText('Комплект сохранён');
  await expect.poll(async () => (await readProfile(page)).presets[0]?.role).toBe(0);
  const rawSaved = await readRaw(page);
  expect(rawSaved).not.toBe(rawBefore);
  const saved = await readProfile(page);
  expect(saved.presets[0]?.kit.wristId).toBe(0);
  expect(saved.role).toBe(0);
  await page.locator('#close').click();
  await expect(page.locator('#overlay')).toBeHidden();

  // Switch to another class so applying preset 01 is an observable kit/class change.
  await page.locator('#roleChange').click();
  await page.locator('#role2').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#roleChange')).toContainText('Разрушитель');
  await expect.poll(async () => (await readProfile(page)).role).toBe(2);
  const rawWithOtherClass = await readRaw(page);
  expect(rawWithOtherClass).not.toBe(rawSaved);

  await page.locator('#presets').click();
  await expect(page.locator('#apply0')).toBeEnabled();
  await page.locator('#apply0').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#roleChange')).toContainText('Штурмовик');
  await expect(page.locator('#roleChange')).not.toContainText('Разрушитель');
  await expect.poll(async () => (await readProfile(page)).role).toBe(0);
  const rawApplied = await readRaw(page);
  expect(rawApplied).not.toBe(rawWithOtherClass);
  // Applying the preset restores exactly the profile captured when it was saved.
  expect(rawApplied).toBe(rawSaved);
  const applied = await readProfile(page);
  expect(applied.kit.wristId).toBe(0);
  expect(applied.kit.deviceId).toBe(0);
  expect(applied.presets[0]?.role).toBe(0);

  await reloadReady(page);
  await expect(page.locator('#roleChange')).toContainText('Штурмовик');
  const restored = await readProfile(page);
  expect(restored.role).toBe(0);
  expect(restored.presets[0]?.role).toBe(0);
  await page.locator('#presets').click();
  await expect(page.locator('#save0')).toHaveText('Обновить');
  await expect(page.locator('#apply0')).toBeEnabled();
  await page.locator('#close').click();
  expect(errors).toEqual([]);
});

test('daily and weekly board rewards credit the wallet and season XP once and persist', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  const seeded = await readProfile(page);
  if (!seeded.meta) throw new Error('Fresh profile has no meta progression');
  seeded.meta.daily.progress = [1, 3500, 12];
  seeded.meta.weekly.progress = [12, 40000, 100];
  const seededRaw = await writeStoredProfile(page, seeded);
  await reloadReady(page);

  await expect(page.locator('#claimBadge')).toHaveText('6');
  await openTab(page, 3);
  await expect(page.locator('#jobs')).toBeVisible();
  const dailyFirst = page.locator('#jobs [data-contract="0"]');
  await expect(dailyFirst).toBeEnabled();
  await expect(dailyFirst).toHaveText('Забрать');

  await dailyFirst.click();
  await expect(page.locator('#jobs [data-contract="0"]')).toBeDisabled();
  await expect(page.locator('#jobs [data-contract="0"]')).toHaveText('Получено');
  await expect(page.locator('#toast')).toHaveText('Контракт выполнен');
  await expect.poll(async () => (await readProfile(page)).credits).toBe(720);
  expect(await readRaw(page)).not.toBe(seededRaw);
  const afterDaily = await readProfile(page);
  expect(afterDaily.meta?.daily.claimed).toEqual([true, false, false]);
  expect(afterDaily.meta?.weekly.claimed).toEqual([false, false, false]);
  expect(afterDaily.meta?.season.xp).toBe(100);
  await expect(page.locator('#claimBadge')).toHaveText('5');

  await page.locator('#jobs [data-job="weekly"]').click();
  const weeklyDamage = page.locator('#jobs [data-contract="1"]');
  await expect(weeklyDamage).toBeEnabled();
  await expect(weeklyDamage).toHaveText('Забрать');
  await weeklyDamage.click();
  await expect(page.locator('#jobs [data-contract="1"]')).toBeDisabled();
  await expect(page.locator('#jobs [data-contract="1"]')).toHaveText('Получено');
  await expect.poll(async () => (await readProfile(page)).credits).toBe(1220);
  await expect(page.locator('#claimBadge')).toHaveText('4');
  const afterWeekly = await readProfile(page);
  expect(afterWeekly.meta?.weekly.claimed).toEqual([false, true, false]);
  expect(afterWeekly.meta?.daily.claimed).toEqual([true, false, false]);
  expect(afterWeekly.meta?.season.xp).toBe(700);

  await reloadReady(page);
  const persistedRaw = await readRaw(page);
  await expect(page.locator('#claimBadge')).toHaveText('4');
  await openTab(page, 3);
  await expect(page.locator('#jobs [data-contract="0"]')).toBeDisabled();
  await expect(page.locator('#jobs [data-contract="0"]')).toHaveText('Получено');
  await page.locator('#jobs [data-job="weekly"]').click();
  await expect(page.locator('#jobs [data-contract="1"]')).toBeDisabled();
  await expect(page.locator('#jobs [data-contract="1"]')).toHaveText('Получено');
  const persisted = await readProfile(page);
  expect(await readRaw(page)).toBe(persistedRaw);
  expect(persisted.credits).toBe(1220);
  expect(persisted.meta?.season.xp).toBe(700);
  expect(persisted.meta?.daily.claimed).toEqual([true, false, false]);
  expect(persisted.meta?.weekly.claimed).toEqual([false, true, false]);
  expect(errors).toEqual([]);
});

test('season tier rewards can be claimed across pages and persist after reload', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  const seeded = await readProfile(page);
  if (!seeded.meta) throw new Error('Fresh profile has no meta progression');
  seeded.meta.season.xp = 5000;
  seeded.meta.season.claimed = [];
  const seededRaw = await writeStoredProfile(page, seeded);
  await reloadReady(page);

  await openTab(page, 6);
  await expect(page.locator('#season')).toBeVisible();
  const tier1 = page.locator('#season [data-tier="1"]');
  await expect(tier1).toBeEnabled();
  await expect(tier1).toHaveText('Забрать');
  const rawSeededAfterReload = await readRaw(page);
  expect(rawSeededAfterReload).toBe(seededRaw);
  await tier1.click();
  await expect(page.locator('#season [data-tier="1"]')).toBeDisabled();
  await expect(page.locator('#season [data-tier="1"]')).toHaveText('Получено');
  await expect.poll(async () => (await readProfile(page)).credits).toBe(680);
  expect(await readRaw(page)).not.toBe(rawSeededAfterReload);
  const afterTier1 = await readProfile(page);
  expect(afterTier1.meta?.season.claimed).toEqual([1]);
  expect(afterTier1.meta?.season.xp).toBe(5000);
  expect(afterTier1.meta?.components).toBe(0);
  expect(afterTier1.meta?.crystals).toBe(0);

  const tier5 = page.locator('#season [data-tier="5"]');
  await expect(tier5).toBeEnabled();
  await tier5.click();
  await expect(page.locator('#season [data-tier="5"]')).toBeDisabled();
  await expect(page.locator('#season [data-tier="5"]')).toHaveText('Получено');
  await expect.poll(async () => (await readProfile(page)).meta?.components).toBe(40);
  const afterTier5 = await readProfile(page);
  expect(afterTier5.credits).toBe(680);
  expect(afterTier5.meta?.season.claimed).toEqual([1, 5]);
  expect(afterTier5.meta?.crystals).toBe(0);

  await page.locator('#season [data-page="1"]').click();
  const tier10 = page.locator('#season [data-tier="10"]');
  await expect(tier10).toBeVisible();
  await expect(tier10).toBeEnabled();
  await expect(tier10).toHaveText('Забрать');
  await tier10.click();
  await expect(page.locator('#season [data-tier="10"]')).toBeDisabled();
  await expect(page.locator('#season [data-tier="10"]')).toHaveText('Получено');
  await expect.poll(async () => (await readProfile(page)).meta?.crystals).toBe(25);
  const afterTier10 = await readProfile(page);
  expect(afterTier10.credits).toBe(680);
  expect(afterTier10.meta?.components).toBe(40);
  expect(afterTier10.meta?.crystals).toBe(25);
  expect(afterTier10.meta?.season.claimed).toEqual([1, 5, 10]);
  expect(afterTier10.meta?.season.xp).toBe(5000);

  await reloadReady(page);
  await openTab(page, 6);
  await expect(page.locator('#season [data-tier="1"]')).toBeDisabled();
  await expect(page.locator('#season [data-tier="1"]')).toHaveText('Получено');
  await expect(page.locator('#season [data-tier="5"]')).toBeDisabled();
  await expect(page.locator('#season [data-tier="5"]')).toHaveText('Получено');
  await page.locator('#season [data-page="1"]').click();
  await expect(page.locator('#season [data-tier="10"]')).toBeDisabled();
  await expect(page.locator('#season [data-tier="10"]')).toHaveText('Получено');
  const persisted = await readProfile(page);
  expect(persisted.credits).toBe(680);
  expect(persisted.meta?.components).toBe(40);
  expect(persisted.meta?.crystals).toBe(25);
  expect(persisted.meta?.season.claimed).toEqual([1, 5, 10]);
  expect(errors).toEqual([]);
});

test('callsign edit is sanitized by the input, saved and restored after reload', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  const rawBefore = await readRaw(page);
  await expect(page.locator('#editName')).toContainText('Позывной');

  await page.locator('#editName').click();
  await expect(page.locator('#modalTitle')).toHaveText('Позывной бойца');
  await page.locator('#callsign').fill('Пилот-07');
  await page.locator('#finishKit').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#editName')).toContainText('Пилот-07');
  await expect.poll(async () => (await readProfile(page)).callsign).toBe('Пилот-07');
  const rawAfter = await readRaw(page);
  expect(rawAfter).not.toBe(rawBefore);
  expect((await readProfile(page)).version).toBe(4);

  await reloadReady(page);
  await expect(page.locator('#editName')).toContainText('Пилот-07');
  expect(await readRaw(page)).toBe(rawAfter);

  // Invalid characters never reach the store: the input handler strips them.
  await page.locator('#editName').click();
  await page.locator('#callsign').fill('Кот 07!');
  await expect(page.locator('#callsign')).toHaveValue('Кот07');
  await page.locator('#finishKit').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#editName')).toContainText('Кот07');
  await expect.poll(async () => (await readProfile(page)).callsign).toBe('Кот07');
  await reloadReady(page);
  await expect(page.locator('#editName')).toContainText('Кот07');
  expect(errors).toEqual([]);
});
