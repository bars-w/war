import { expect, test } from '@playwright/test';
import { readProfile, ready, reloadReady, trackErrors, writeStoredProfile } from './helpers';

const EXPECTED_TABS = ['Ангар', 'Навыки', 'Магазин', 'Арсенал', 'Коллекция'];
const RETIRED_META_KEYS = ['daily', 'weekly', 'season', 'seconds', 'pity', 'focus', 'lastDrop'];

test('navigation has only the five active tabs and no retired contract, loot or season pages', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await ready(page);

  const html = await (await page.request.get('/')).text();
  for (const marker of ['id="jobs"', 'id="loot"', 'id="season"', 'claimBadge', 'crateBadge'])
    expect(html).not.toContain(marker);
  for (const label of ['Контракты', 'Добыча', 'Сезон']) expect(html).not.toContain(label);

  await expect(page.locator('#jobs, #loot, #season, #claimBadge, #crateBadge, #openCrate')).toHaveCount(0);
  const tabs = await page.locator('#nav button').evaluateAll((buttons) =>
    buttons.map((button) => {
      const copy = button.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('i').forEach((badge) => badge.remove());
      return copy.textContent?.trim() ?? '';
    }),
  );
  expect(tabs).toEqual(EXPECTED_TABS);
  await expect(page.locator('#nav button i')).toHaveCount(1);
  await expect(page.locator('#skillBadge')).toBeVisible();
  expect(errors).toEqual([]);
});

test('skills, shop, armory and collection open by index and the hangar arsenal CTA opens armory', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await ready(page);
  const nav = page.locator('#nav button');

  await expect(nav).toHaveCount(EXPECTED_TABS.length);
  await expect(page.locator('#hangar')).toBeVisible();
  await expect(nav.nth(0)).toHaveClass(/\bon\b/);

  await nav.nth(1).click();
  await expect(page.locator('#train')).toBeVisible();
  await expect(page.locator('#base')).toHaveClass(/\btrain\b/);
  await expect(nav.nth(1)).toHaveClass(/\bon\b/);
  await expect(page.locator('#perk0')).toBeVisible();

  await nav.nth(2).click();
  await expect(page.locator('#store')).toBeVisible();
  await expect(page.locator('#base')).toHaveClass(/\bstore\b/);
  await expect(nav.nth(2)).toHaveClass(/\bon\b/);
  await expect(page.locator('#store [data-buy]').first()).toBeVisible();

  await nav.nth(3).click();
  await expect(page.locator('#armory')).toBeVisible();
  await expect(page.locator('#base')).toHaveClass(/\barmory\b/);
  await expect(nav.nth(3)).toHaveClass(/\bon\b/);
  await expect(page.locator('#armory h2')).toHaveText('Арсенал');
  await expect(page.locator('#armory #armLoot, #armory [data-focus]')).toHaveCount(0);

  await nav.nth(4).click();
  await expect(page.locator('#collection')).toBeVisible();
  await expect(page.locator('#base')).toHaveClass(/\bcollection\b/);
  await expect(nav.nth(4)).toHaveClass(/\bon\b/);
  await expect(page.locator('#collection h2')).toHaveText('Коллекция');
  await expect(page.locator('#collection .collection-card').first()).toBeVisible();

  await page.locator('#brand').click();
  await expect(page.locator('#hangar')).toBeVisible();
  await expect(nav.nth(0)).toHaveClass(/\bon\b/);
  await page.locator('#arsenal').click();
  await expect(page.locator('#armory')).toBeVisible();
  await expect(page.locator('#base')).toHaveClass(/\barmory\b/);
  await expect(nav.nth(3)).toHaveClass(/\bon\b/);

  await page.locator('#wallet').click();
  await expect(page.locator('#store')).toBeVisible();
  await page.locator('#level').click();
  await expect(page.locator('#train')).toBeVisible();
  await expect(page.locator('.meta-page:visible')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('old profile with daily, weekly, season and crate fields loads and keeps active progress', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await ready(page);
  const seeded = await readProfile(page);
  if (!seeded.meta) throw new Error('Fresh profile has no meta progression');
  const trainingRow = seeded.training[0];
  const models = seeded.kit.models;
  if (!trainingRow || !models) throw new Error('Fresh profile is missing training or kit models');

  const weapon = 299101;
  seeded.callsign = 'Ветеран';
  seeded.credits = 4321;
  seeded.xp = 2450;
  seeded.owned = [10];
  seeded.equipped = [10];
  seeded.classXP = [450, 0, 0, 0, 0];
  trainingRow[0] = 1;
  seeded.stats = { ...seeded.stats, matches: 7, wins: 3, kills: 42, damage: 12345 };
  seeded.campaign = {
    version: 1,
    completed: ['first-watch'],
    seen: ['sector07:entry', 'first-watch:intro'],
  };
  seeded.meta.components = 160;
  seeded.meta.crystals = 75;
  seeded.meta.heroXP[0] = 900;
  if (!seeded.meta.owned.includes(weapon)) seeded.meta.owned.push(weapon);
  seeded.meta.mastery[String(weapon)] = 240;
  models[0] = weapon;
  seeded.meta.seconds = 2160;
  seeded.meta.focus = 0;
  seeded.meta.pity = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  seeded.meta.daily = { id: 1, progress: [1, 3500, 12], claimed: [true, false, false] };
  seeded.meta.weekly = { id: 1, progress: [12, 40000, 100], claimed: [false, true, false] };
  seeded.meta.season = { id: 1, xp: 5000, claimed: [1, 5] };
  seeded.meta.lastDrop = { id: weapon, duplicate: false, components: 0 };

  await writeStoredProfile(page, seeded);
  await reloadReady(page);

  await expect(page.locator('#jobs, #loot, #season')).toHaveCount(0);
  const loaded = await readProfile(page);
  const meta = loaded.meta as unknown as Record<string, unknown> | undefined;
  if (!meta) throw new Error('Normalized profile lost meta');
  expect(loaded.callsign).toBe('Ветеран');
  expect(loaded.credits).toBe(4321);
  expect(loaded.xp).toBe(2450);
  expect(loaded.owned).toEqual([10]);
  expect(loaded.equipped).toEqual([10]);
  expect(loaded.classXP[0]).toBe(450);
  expect(loaded.training[0]?.[0]).toBe(1);
  expect(loaded.stats.matches).toBe(7);
  expect(loaded.stats.wins).toBe(3);
  expect(loaded.stats.kills).toBe(42);
  expect(loaded.stats.damage).toBe(12345);
  expect(loaded.campaign?.completed).toEqual(['first-watch']);
  expect(loaded.campaign?.seen).toEqual(['sector07:entry', 'first-watch:intro']);
  expect(loaded.meta?.components).toBe(160);
  expect(loaded.meta?.crystals).toBe(75);
  expect(loaded.meta?.heroXP[0]).toBe(900);
  expect(loaded.meta?.owned).toContain(weapon);
  expect(loaded.meta?.mastery[String(weapon)]).toBe(240);
  expect(loaded.kit.models?.[0]).toBe(weapon);
  for (const key of RETIRED_META_KEYS) expect(meta[key], key).toBeUndefined();

  await expect(page.locator('#wallet')).toContainText('4321');
  await expect(page.locator('#wallet')).toContainText('160');
  await expect(page.locator('#wallet')).toContainText('75');
  await page.locator('#nav button').nth(2).click();
  await expect(page.locator('#store [data-buy="10"]')).toHaveText('Снять');
  await page.locator('#nav button').nth(3).click();
  await expect(page.locator('#armory [data-equip="299101"]')).toHaveCount(1);
  expect(errors).toEqual([]);
});
