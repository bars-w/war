import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { skipEntry } from './helpers';

const PROFILE_KEY = 'sector07.career.v14';
const BACKUP_KEY = 'sector07.career.v14.backup';
const QUARANTINE_KEY = 'sector07.career.v14.quarantine';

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

async function readStored(page: Page, key: string): Promise<string | null> {
  return page.evaluate((storageKey) => localStorage.getItem(storageKey), key);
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

test('corrupt save keeps raw bytes, offers a download and archives before an explicit new career', async ({
  page,
}) => {
  const corrupt = '{"version":4,"callsign":"Сломанный",BROKEN';
  await page.addInitScript(
    ({ key, raw }) => {
      if (sessionStorage.getItem('recovery.seeded') === '1') return;
      localStorage.setItem(key, raw);
      sessionStorage.setItem('recovery.seeded', '1');
    },
    { key: PROFILE_KEY, raw: corrupt },
  );
  await ready(page);

  await expect(page.locator('#recoveryDialog')).toBeVisible();
  await expect(page.locator('#recoveryDialog')).toHaveAttribute('data-reason', 'corrupt');
  await expect(page.locator('#modalTitle')).toHaveText('Сохранение профиля повреждено');
  await expect(page.locator('#recoveryDownload')).toBeVisible();
  await expect(page.locator('#recoveryImport')).toBeVisible();
  await expect(page.locator('#recoveryReset')).toBeVisible();
  await expect(page.locator('#recoveryRestore')).toHaveCount(0);
  await expect(page.locator('#close')).toBeHidden();
  expect(await readStored(page, PROFILE_KEY)).toBe(corrupt);
  expect(await readStored(page, QUARANTINE_KEY)).toBeNull();

  // Booting, preview loading and blocked commands must not touch the damaged bytes.
  await page.waitForTimeout(300);
  expect(await readStored(page, PROFILE_KEY)).toBe(corrupt);

  const damaged = await downloadText(page, () => page.locator('#recoveryDownload').click());
  expect(damaged.name).toBe('Sector-07-damaged-sector07.career.v14.txt');
  expect(damaged.text).toBe(corrupt);
  expect(await readStored(page, PROFILE_KEY)).toBe(corrupt);

  await page.locator('#recoveryReset').click();
  await expect(page.locator('#recoveryDialog')).toBeHidden();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#go')).toBeEnabled();

  const afterReset = await page.evaluate(
    ({ primary, quarantine }) => ({
      primary: localStorage.getItem(primary),
      quarantine: localStorage.getItem(quarantine),
    }),
    { primary: PROFILE_KEY, quarantine: QUARANTINE_KEY },
  );
  expect(afterReset.quarantine).toBe(corrupt);
  const profile = JSON.parse(afterReset.primary ?? 'null') as {
    version: number;
    callsign: string;
    meta?: { version: number };
  };
  expect(profile.version).toBe(4);
  expect(profile.callsign).toBe('');
  expect(profile.meta?.version).toBe(1);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => {
      const go = document.getElementById('go');
      return go instanceof HTMLButtonElement && !go.disabled;
    },
    undefined,
    { timeout: 90_000 },
  );
  await expect(page.locator('#recoveryDialog')).toHaveCount(0);
  await expect(page.locator('#overlay')).toBeHidden();
});

test('valid backup is offered for explicit recovery and restored without being overwritten', async ({
  page,
}) => {
  await ready(page);
  const raw0 = await readStored(page, PROFILE_KEY);
  if (raw0 === null) throw new Error('fresh boot did not write a profile');

  const rename = async (callsign: string): Promise<void> => {
    await page.locator('#editName').click();
    await page.locator('#callsign').fill(callsign);
    await page.locator('#finishKit').click();
    await expect(page.locator('#overlay')).toBeHidden();
  };
  await rename('Пилот');
  const raw1 = await readStored(page, PROFILE_KEY);
  if (raw1 === null) throw new Error('first save did not write a profile');
  expect(raw1).not.toBe(raw0);
  expect(await readStored(page, BACKUP_KEY)).toBe(raw0);

  await rename('Ветеран');
  const raw2 = await readStored(page, PROFILE_KEY);
  if (raw2 === null) throw new Error('second save did not write a profile');
  expect(await readStored(page, BACKUP_KEY)).toBe(raw1);
  expect((JSON.parse(raw2) as { callsign: string }).callsign).toBe('Ветеран');

  const corrupt = '{"version":4,"credits":';
  await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: PROFILE_KEY, raw: corrupt });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => {
      const go = document.getElementById('go');
      return go instanceof HTMLButtonElement && !go.disabled;
    },
    undefined,
    { timeout: 90_000 },
  );

  await expect(page.locator('#recoveryDialog')).toBeVisible();
  await expect(page.locator('#recoveryRestore')).toBeVisible();
  expect(await readStored(page, PROFILE_KEY)).toBe(corrupt);
  expect(await readStored(page, BACKUP_KEY)).toBe(raw1);

  await page.locator('#recoveryRestore').click();
  await expect(page.locator('#recoveryDialog')).toBeHidden();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#editName')).toContainText('Пилот');

  const primary = await readStored(page, PROFILE_KEY);
  if (primary === null) throw new Error('restored primary missing');
  expect((JSON.parse(primary) as { callsign: string }).callsign).toBe('Пилот');
  expect(await readStored(page, BACKUP_KEY)).toBe(raw1);
  expect(await readStored(page, QUARANTINE_KEY)).toBe(corrupt);
});

test('recovery modal imports another profile after archiving corrupt raw and cancel returns to recovery', async ({
  page,
}) => {
  await ready(page);
  const raw0 = await readStored(page, PROFILE_KEY);
  if (raw0 === null) throw new Error('fresh boot did not write a profile');
  const imported = JSON.parse(raw0) as { callsign: string; credits: number };
  imported.callsign = 'Импорт';
  imported.credits = 4321;
  const importedJson = JSON.stringify(imported);
  const corrupt = '{"version":4,"truncated":';
  await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: PROFILE_KEY, raw: corrupt });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => {
      const go = document.getElementById('go');
      return go instanceof HTMLButtonElement && !go.disabled;
    },
    undefined,
    { timeout: 90_000 },
  );
  await expect(page.locator('#recoveryDialog')).toBeVisible();

  const picker = {
    name: 'Sector-07-profile.json',
    mimeType: 'application/json',
    buffer: Buffer.from(importedJson),
  };
  await page.locator('#file').setInputFiles(picker);
  await expect(page.locator('#commit')).toBeVisible();
  await expect(page.locator('#modalTitle')).toHaveText('Загрузка профиля');
  await page.locator('#cancel').click();
  await expect(page.locator('#recoveryDialog')).toBeVisible();
  expect(await readStored(page, PROFILE_KEY)).toBe(corrupt);
  expect(await readStored(page, QUARANTINE_KEY)).toBeNull();

  const choosing = page.waitForEvent('filechooser');
  await page.locator('#recoveryImport').click();
  const chooser = await choosing;
  await chooser.setFiles(picker);
  await expect(page.locator('#commit')).toBeVisible();
  await page.locator('#commit').click();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#recoveryDialog')).toHaveCount(0);
  await expect(page.locator('#go')).toBeEnabled();

  expect(await readStored(page, QUARANTINE_KEY)).toBe(corrupt);
  expect(await readStored(page, BACKUP_KEY)).toBeNull();
  const primary = await readStored(page, PROFILE_KEY);
  if (primary === null) throw new Error('imported primary missing');
  const saved = JSON.parse(primary) as { callsign: string; credits: number; version: number };
  expect(saved.version).toBe(4);
  expect(saved.callsign).toBe('Импорт');
  expect(saved.credits).toBe(4321);
});

test('storage read failure shows a storage-unavailable dialog, never crashes and can retry safely', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    const original = Storage.prototype.getItem.bind(localStorage);
    Storage.prototype.getItem = function (key: string) {
      if (key === 'sector07.career.v14' && original('recovery.allowRead') !== '1') {
        throw new DOMException('blocked for test', 'SecurityError');
      }
      return original(key);
    };
  });
  await ready(page);

  await expect(page.locator('#storageDialog')).toBeVisible();
  await expect(page.locator('#modalTitle')).toHaveText('Хранилище браузера недоступно');
  await expect(page.locator('#storageError')).toContainText('Не удалось прочитать хранилище');
  await expect(page.locator('#storageRetry')).toBeVisible();
  await expect(page.locator('#storageContinue')).toBeVisible();
  await expect(page.locator('#close')).toBeHidden();
  // The test override throws for the primary key, so count keys instead of reading it.
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
  expect(pageErrors).toEqual([]);

  await page.evaluate(() => localStorage.setItem('recovery.allowRead', '1'));
  await page.locator('#storageRetry').click();
  await expect(page.locator('#storageDialog')).toBeHidden();
  await expect(page.locator('#overlay')).toBeHidden();
  const saved = await readStored(page, PROFILE_KEY);
  expect(saved).not.toBeNull();
  expect((JSON.parse(saved ?? 'null') as { version: number }).version).toBe(4);
  expect(pageErrors).toEqual([]);
});

test('external primary modification is never clobbered; conflict dialog exports local version and can adopt the newer one', async ({
  page,
}) => {
  await ready(page);
  const raw0 = await readStored(page, PROFILE_KEY);
  if (raw0 === null) throw new Error('fresh boot did not write a profile');
  const external = JSON.parse(raw0) as { callsign: string; credits: number };
  external.callsign = 'Другая';
  external.credits = 9999;
  const externalRaw = JSON.stringify(external);
  await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), {
    key: PROFILE_KEY,
    raw: externalRaw,
  });

  await page.locator('#editName').click();
  await page.locator('#callsign').fill('Моя');
  await page.locator('#finishKit').click();

  await expect(page.locator('#conflictDialog')).toBeVisible();
  await expect(page.locator('#modalTitle')).toHaveText('Профиль изменён в другой вкладке');
  await expect(page.locator('#conflictDownload')).toBeVisible();
  await expect(page.locator('#conflictReload')).toBeVisible();
  await expect(page.locator('#close')).toBeHidden();
  expect(await readStored(page, PROFILE_KEY)).toBe(externalRaw);
  expect(await readStored(page, BACKUP_KEY)).toBeNull();

  const local = await downloadText(page, () => page.locator('#conflictDownload').click());
  expect(local.name).toBe('Sector-07-profile.json');
  const exported = JSON.parse(local.text) as { callsign: string; credits: number };
  expect(exported.callsign).toBe('Моя');
  expect(exported.credits).toBe(600);
  expect(await readStored(page, PROFILE_KEY)).toBe(externalRaw);

  await page.locator('#conflictReload').click();
  await expect(page.locator('#conflictDialog')).toBeHidden();
  await expect(page.locator('#overlay')).toBeHidden();
  await expect(page.locator('#editName')).toContainText('Другая');
  expect(await readStored(page, PROFILE_KEY)).toBe(externalRaw);

  // Saves after accepting the newer version build on it and rotate it into backup.
  await page.locator('#editName').click();
  await page.locator('#callsign').fill('После');
  await page.locator('#finishKit').click();
  await expect(page.locator('#overlay')).toBeHidden();
  const latest = await readStored(page, PROFILE_KEY);
  if (latest === null) throw new Error('save after conflict recovery missing');
  const saved = JSON.parse(latest) as { callsign: string; credits: number };
  expect(saved.callsign).toBe('После');
  expect(saved.credits).toBe(9999);
  expect(await readStored(page, BACKUP_KEY)).toBe(externalRaw);
});
