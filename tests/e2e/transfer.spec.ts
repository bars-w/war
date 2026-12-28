import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import {
  BACKUP_KEY,
  QUARANTINE_KEY,
  readProfile,
  readRaw,
  ready,
  reloadReady,
  trackErrors,
  type StoredProfile,
} from './helpers';

const INVALID_TOAST = 'Нужен JSON профиля «Сектора» в формате v4';

async function rename(page: Page, callsign: string): Promise<void> {
  await page.locator('#editName').click();
  await expect(page.locator('#modalTitle')).toHaveText('Позывной бойца');
  await page.locator('#callsign').fill(callsign);
  await page.locator('#finishKit').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#editName')).toContainText(callsign);
}

async function downloadText(
  page: Page,
  trigger: () => Promise<void>,
): Promise<{ name: string; text: string }> {
  const pending = page.waitForEvent('download');
  await trigger();
  const download = await pending;
  const file = await download.path();
  if (!file) throw new Error('download did not produce a local file');
  return { name: download.suggestedFilename(), text: await readFile(file, 'utf8') };
}

/** A v4 profile from before meta progression existed: no meta field at all. */
function legacyV4From(current: StoredProfile): StoredProfile {
  const legacy = JSON.parse(JSON.stringify(current)) as StoredProfile;
  delete legacy.meta;
  legacy.version = 4;
  legacy.difficulty = 1;
  legacy.callsign = 'Ветеран';
  legacy.gameType = 'domination';
  legacy.levelId = 'ridge';
  legacy.xp = 2450;
  legacy.credits = 4321;
  legacy.hero = 0;
  legacy.role = 0;
  legacy.stats = { ...legacy.stats, matches: 7, wins: 3, kills: 42, damage: 12345 };
  legacy.skills = Array.from({ length: 4 }, (_, hero) => [hero === 0 ? 1 : 0, 0, 0, 0, 0, 0, 0, 0]);
  legacy.training = Array.from({ length: 5 }, (_, role) => [role === 0 ? 1 : 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  legacy.classXP = [450, 0, 0, 0, 0];
  legacy.owned = [10, 5, 0];
  legacy.equipped = [10, 0];
  // Retired fields from an older build must be ignored without losing the profile.
  (legacy.kit as unknown as Record<string, unknown>).gear = { s140: 140001, mod: 612000 };
  legacy.claimed = [];
  legacy.presets = [null, null, null];
  legacy.history = [];
  legacy.trials = {};
  return legacy;
}

test('profile export downloads valid pretty JSON that matches the saved career', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  await rename(page, 'Экспорт-07');
  const storedRaw = await readRaw(page);
  if (storedRaw === null) throw new Error('Profile was not saved after callsign edit');
  const rawBeforeExport = storedRaw;

  await page.locator('#settings').click();
  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'settings');
  await expect(page.locator('#modalTitle')).toHaveText('Настройки');
  await expect(page.locator('#save')).toBeVisible();
  await expect(page.locator('#load')).toBeVisible();

  const file = await downloadText(page, () => page.locator('#save').click());
  expect(file.name).toBe('Sector-07-profile.json');
  expect(file.text.length).toBeGreaterThan(500);
  const exported = JSON.parse(file.text) as StoredProfile;
  const stored = JSON.parse(rawBeforeExport) as StoredProfile;
  expect(exported).toEqual(stored);
  expect(exported.version).toBe(4);
  expect(exported.callsign).toBe('Экспорт-07');
  expect(exported.credits).toBe(600);
  expect(exported.role).toBe(0);
  expect(exported.meta?.version).toBe(1);
  // Pretty-printed backup, but exporting must not rewrite or rotate the primary save.
  expect(file.text).toContain('\n  "version": 4,');
  expect(await readRaw(page)).toBe(rawBeforeExport);
  await expect(page.locator('#overlay')).toBeVisible();
  expect(errors).toEqual([]);
});

test('invalid profile files are rejected without replacing or rewriting the current save', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await ready(page);
  await rename(page, 'Целый');
  const rawBefore = await readRaw(page);
  if (rawBefore === null) throw new Error('Profile was not saved');
  const backupBefore = await readRaw(page, BACKUP_KEY);

  await page.locator('#settings').click();
  await expect(page.locator('#modalTitle')).toHaveText('Настройки');

  // 1. Truncated JSON.
  await page.locator('#file').setInputFiles({
    name: 'broken.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"version":4,"callsign":"Сломанный"'),
  });
  await expect(page.locator('#toast')).toBeVisible();
  await expect(page.locator('#toast')).toHaveText(INVALID_TOAST);
  await expect(page.locator('#commit')).toHaveCount(0);
  await expect(page.locator('#modalTitle')).toHaveText('Настройки');
  expect(await readRaw(page)).toBe(rawBefore);
  expect(await readRaw(page, BACKUP_KEY)).toBe(backupBefore);

  // Wait until the first toast auto-hides so the second failure is independently observed.
  await expect(page.locator('#toast')).toBeHidden({ timeout: 6_000 });

  // 2. Parseable JSON that is not a v4 career profile (wrong version/shape).
  await page.locator('#file').setInputFiles({
    name: 'not-a-career.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 3, callsign: 'Чужой', credits: 999999 })),
  });
  await expect(page.locator('#toast')).toBeVisible();
  await expect(page.locator('#toast')).toHaveText(INVALID_TOAST);
  await expect(page.locator('#commit')).toHaveCount(0);
  await expect(page.locator('#modalTitle')).toHaveText('Настройки');
  expect(await readRaw(page)).toBe(rawBefore);
  expect(await readRaw(page, BACKUP_KEY)).toBe(backupBefore);
  expect(await readRaw(page, QUARANTINE_KEY)).toBeNull();

  await page.locator('#close').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#editName')).toContainText('Целый');
  expect((await readProfile(page)).callsign).toBe('Целый');
  expect(await readRaw(page)).toBe(rawBefore);
  expect(errors).toEqual([]);
});

test('valid legacy v4 profile is previewed, cancel keeps current, confirmed import replaces and persists', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await ready(page);
  await rename(page, 'Текущий');
  const currentRaw = await readRaw(page);
  if (currentRaw === null) throw new Error('Current profile was not saved');
  const current = await readProfile(page);
  const backupBefore = await readRaw(page, BACKUP_KEY);
  const legacy = legacyV4From(current);
  expect('meta' in legacy).toBe(false);
  const legacyJson = JSON.stringify(legacy);
  const picker = {
    name: 'Sector-07-legacy-v4.json',
    mimeType: 'application/json',
    buffer: Buffer.from(legacyJson),
  };

  await page.locator('#settings').click();
  await expect(page.locator('#modalTitle')).toHaveText('Настройки');
  await page.locator('#file').setInputFiles(picker);
  await expect(page.locator('#modalTitle')).toHaveText('Загрузка профиля');
  await expect(page.locator('#box')).toHaveAttribute('data-screen', 'import');
  await expect(page.locator('#commit')).toHaveText('Заменить профиль');
  await expect(page.locator('#cancel')).toBeVisible();
  await expect(page.locator('#body')).toContainText('Текущий локальный профиль будет заменён.');
  await expect(page.locator('#body')).toContainText(/4[\s\u00a0\u202f]?321 кредитов/);
  await expect(page.locator('#body')).toContainText('Матчей 7');
  // Previewing alone never touches either stored slot.
  expect(await readRaw(page)).toBe(currentRaw);
  expect(await readRaw(page, BACKUP_KEY)).toBe(backupBefore);

  await page.locator('#cancel').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#editName')).toContainText('Текущий');
  expect(await readRaw(page)).toBe(currentRaw);
  expect(await readRaw(page, BACKUP_KEY)).toBe(backupBefore);

  await page.locator('#settings').click();
  await expect(page.locator('#modalTitle')).toHaveText('Настройки');
  await page.locator('#file').setInputFiles(picker);
  await expect(page.locator('#commit')).toBeVisible();
  await page.locator('#commit').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#toast')).toHaveText('Профиль загружен');
  await expect(page.locator('#editName')).toContainText('Ветеран');
  await expect(page.locator('#wallet')).toContainText('4321');
  await expect.poll(async () => (await readProfile(page)).callsign).toBe('Ветеран');

  const importedRaw = await readRaw(page);
  if (importedRaw === null) throw new Error('Imported profile was not persisted');
  expect(importedRaw).not.toBe(currentRaw);
  expect(await readRaw(page, BACKUP_KEY)).toBe(currentRaw);
  expect(await readRaw(page, QUARANTINE_KEY)).toBeNull();
  const imported = await readProfile(page);
  expect(imported.version).toBe(4);
  expect(imported.callsign).toBe('Ветеран');
  expect(imported.difficulty).toBe(1);
  expect(imported.gameType).toBe('domination');
  expect(imported.xp).toBe(2450);
  expect(imported.credits).toBe(4321);
  expect(imported.hero).toBe(0);
  expect(imported.role).toBe(0);
  expect(imported.stats.matches).toBe(7);
  expect(imported.stats.wins).toBe(3);
  expect(imported.stats.kills).toBe(42);
  expect(imported.stats.damage).toBe(12345);
  expect(imported.owned).toEqual([10]);
  expect(imported.equipped).toEqual([10]);
  expect('gear' in imported.kit).toBe(false);
  expect(imported.meta && 'gearOwned' in imported.meta).toBe(false);
  expect(imported.classXP[0]).toBe(450);
  expect(imported.skills[0]?.[0]).toBe(1);
  expect(imported.training[0]?.[0]).toBe(1);
  // Legacy import must migrate to meta schema v1, not drop the profile or restart it.
  expect(imported.meta?.version).toBe(1);
  expect(imported.meta?.owned.length).toBeGreaterThan(0);
  expect(imported.meta && 'components' in imported.meta).toBe(false);
  expect(imported.meta?.crystals).toBe(0);

  await reloadReady(page);
  await expect(page.locator('#recoveryDialog')).toHaveCount(0);
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#editName')).toContainText('Ветеран');
  await expect(page.locator('#wallet')).toContainText('4321');
  await expect(page.locator('#title')).toContainText('Селин');
  expect(await readRaw(page)).toBe(importedRaw);
  const reloaded = await readProfile(page);
  expect(reloaded.callsign).toBe('Ветеран');
  expect(reloaded.credits).toBe(4321);
  expect(reloaded.meta?.version).toBe(1);
  expect(reloaded.skills[0]?.[0]).toBe(1);
  expect(reloaded.training[0]?.[0]).toBe(1);
  expect(errors).toEqual([]);
});
