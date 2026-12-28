import { expect, test } from '@playwright/test';
import { readProfile, readRaw, ready, reloadReady, trackErrors, writeStoredProfile } from './helpers';

const EXPECTED_TABS = ['Ангар', 'Навыки', 'Магазин', 'Коллекция'];
const RETIRED_META_KEYS = ['components', 'daily', 'weekly', 'season', 'seconds', 'pity', 'focus', 'lastDrop'];
const weapon = (family: number, index: number): number => 299100 + family * 10 + index;

test('navigation has four active tabs, no retired pages and a credits-only earned wallet', async ({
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
  await expect(page.locator('#nav button')).toHaveCount(4);
  await expect(page.locator('#nav button i')).toHaveCount(1);
  await expect(page.locator('#skillBadge')).toBeVisible();

  const wallet = page.locator('#wallet');
  await expect(wallet).toContainText('К');
  await expect(wallet).toContainText('600');
  await expect(wallet).toContainText('◆');
  await expect(wallet).not.toContainText('Т');
  await expect(wallet.locator('.teal')).toHaveCount(0);
  expect(await wallet.innerHTML()).not.toContain('components');
  expect(errors).toEqual([]);
});

test('skills, shop and collection open by index; arsenal and medals open collection sections', async ({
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
  await expect(page.locator('#store [data-buy]')).toHaveCount(4);

  await nav.nth(3).click();
  await expect(page.locator('#collection')).toBeVisible();
  await expect(page.locator('#base')).toHaveClass(/\bcollection\b/);
  await expect(nav.nth(3)).toHaveClass(/\bon\b/);
  await expect(page.locator('#collectionTabs [data-collection-tab]')).toHaveCount(3);
  await expect(page.locator('#collectionCatalog')).toBeVisible();
  await expect(page.locator('#collection h2')).toHaveText('Коллекция');
  await expect(page.locator('#collectionCatalog .collection-card')).toHaveCount(6);
  await page.locator('#collectionCatalog [data-page="1"]').click();
  await expect(page.locator('#collectionCatalog .collection-card')).toHaveCount(6);
  await page.locator('#collectionCatalog [data-page="-1"]').click();

  await page.locator('[data-collection-tab="armory"]').click();
  await expect(page.locator('#armory')).toBeVisible();
  await expect(page.locator('#armory h2')).toHaveText('Арсенал');
  await expect(page.locator('#armory #armLoot, #armory [data-focus]')).toHaveCount(0);
  await expect(page.locator('#collection #armory [data-craft]').first()).toBeVisible();

  await page.locator('[data-collection-tab="awards"]').click();
  await expect(page.locator('#awards')).toBeVisible();
  await expect(page.locator('#awards h2')).toHaveText('Награды');
  await expect(page.locator('#awardTabs button')).toHaveCount(2);
  await expect(page.locator('#badges section').first()).toBeVisible();
  await page.locator('#aw1').click();
  await expect(page.locator('#aw1')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#badges section').first()).toBeVisible();

  await page.locator('#brand').click();
  await expect(page.locator('#hangar')).toBeVisible();
  await expect(nav.nth(0)).toHaveClass(/\bon\b/);
  await page.locator('#arsenal').click();
  await expect(page.locator('#collection')).toBeVisible();
  await expect(page.locator('#armory')).toBeVisible();
  await expect(page.locator('#base')).toHaveClass(/\bcollection\b/);
  await expect(nav.nth(3)).toHaveClass(/\bon\b/);
  await expect(page.locator('[data-collection-tab="armory"]')).toHaveAttribute('aria-pressed', 'true');

  await page.locator('#brand').click();
  await page.locator('#sidearms button').nth(1).click();
  await expect(page.locator('#armory [data-slot="2"]')).toHaveClass(/\bon\b/);

  await page.locator('#brand').click();
  await page.locator('#medals').click();
  await expect(page.locator('#collection')).toBeVisible();
  await expect(page.locator('#awards')).toBeVisible();
  await expect(page.locator('#base')).toHaveClass(/\bcollection\b/);
  await expect(nav.nth(3)).toHaveClass(/\bon\b/);
  await expect(page.locator('[data-collection-tab="awards"]')).toHaveAttribute('aria-pressed', 'true');

  await page.locator('#wallet').click();
  await expect(page.locator('#store')).toBeVisible();
  await page.locator('#level').click();
  await expect(page.locator('#train')).toBeVisible();
  await expect(page.locator('.meta-page:visible')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('armory prices variants in credits, disables unaffordable fire and crafts it after earning credits', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await ready(page);
  const chemical = weapon(0, 1);
  const fire = weapon(0, 3);
  await page.locator('#arsenal').click();
  await expect(page.locator('#armory')).toBeVisible();
  await expect(page.locator('#wallet')).toContainText('600');
  const collectionText = await page.locator('#collection').innerText();
  expect(collectionText.toLowerCase()).not.toContain('компонент');
  expect(collectionText).not.toContain('Не создаётся');

  const chemicalButton = page.locator(`#armory [data-craft="${chemical}"]`);
  await expect(chemicalButton).toBeEnabled();
  await expect(chemicalButton).toHaveText('Создать · К 450');
  const fireButton = page.locator(`#armory [data-craft="${fire}"]`);
  await expect(fireButton).toHaveText('Создать · К 700');
  await expect(fireButton).toBeDisabled();
  const craftLabels = await page.locator('#armory [data-craft]').allTextContents();
  expect(craftLabels.length).toBeGreaterThan(0);
  for (const label of craftLabels) {
    expect(label).toContain('К ');
    expect(label).not.toContain('Т');
  }

  await chemicalButton.click();
  await expect(page.locator('#wallet')).toContainText('150');
  await expect(page.locator('#armory [data-equip="' + chemical + '"]')).toHaveText('Выбрать');
  await page.locator('#armory [data-equip="' + chemical + '"]').click();
  await expect(page.locator('#armory [data-equip="' + chemical + '"]')).toHaveText('Выбрано');
  let saved = await readProfile(page);
  expect(saved.credits).toBe(150);
  expect(saved.meta?.owned).toContain(chemical);
  expect(saved.kit.models?.[0]).toBe(chemical);
  expect(saved.meta && 'components' in saved.meta).toBe(false);

  await page.evaluate(() => {
    const key = 'sector07.career.v14';
    const raw = localStorage.getItem(key);
    if (!raw) throw new Error('profile missing');
    const stored = JSON.parse(raw) as { credits: number };
    stored.credits = 700;
    localStorage.setItem(key, JSON.stringify(stored));
  });
  await reloadReady(page);
  await page.locator('#arsenal').click();
  const affordableFire = page.locator(`#armory [data-craft="${fire}"]`);
  await expect(affordableFire).toBeEnabled();
  await expect(affordableFire).toHaveText('Создать · К 700');
  await affordableFire.click();
  await expect(page.locator('#wallet')).toContainText('0');
  await expect(page.locator('#armory [data-equip="' + fire + '"]')).toHaveText('Выбрать');
  saved = await readProfile(page);
  expect(saved.credits).toBe(0);
  expect(saved.meta?.owned).toContain(fire);
  expect(saved.meta && 'components' in saved.meta).toBe(false);
  expect(errors).toEqual([]);
});

test('old profile converts components to credits once and keeps active progress', async ({ page }) => {
  const errors = trackErrors(page);
  await ready(page);
  const seeded = await readProfile(page);
  if (!seeded.meta) throw new Error('Fresh profile has no meta progression');
  const trainingRow = seeded.training[0];
  const models = seeded.kit.models;
  if (!trainingRow || !models) throw new Error('Fresh profile is missing training or kit models');

  const savedWeapon = weapon(0, 1);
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
  if (!seeded.meta.owned.includes(savedWeapon)) seeded.meta.owned.push(savedWeapon);
  seeded.meta.mastery[String(savedWeapon)] = 240;
  models[0] = savedWeapon;
  seeded.meta.seconds = 2160;
  seeded.meta.focus = 0;
  seeded.meta.pity = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  seeded.meta.daily = { id: 1, progress: [1, 3500, 12], claimed: [true, false, false] };
  seeded.meta.weekly = { id: 1, progress: [12, 40000, 100], claimed: [false, true, false] };
  seeded.meta.season = { id: 1, xp: 5000, claimed: [1, 5] };
  seeded.meta.lastDrop = { id: savedWeapon, duplicate: false, components: 0 };

  const seededRaw = await writeStoredProfile(page, seeded);
  expect(seededRaw).toContain('"components":160');
  await reloadReady(page);

  await expect(page.locator('#jobs, #loot, #season')).toHaveCount(0);
  const loaded = await readProfile(page);
  const meta = loaded.meta as unknown as Record<string, unknown> | undefined;
  if (!meta) throw new Error('Normalized profile lost meta');
  const convertedCredits = 4321 + 160 * 10;
  expect(loaded.callsign).toBe('Ветеран');
  expect(loaded.credits).toBe(convertedCredits);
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
  expect(loaded.meta?.crystals).toBe(75);
  expect(loaded.meta?.heroXP[0]).toBe(900);
  expect(loaded.meta?.owned).toContain(savedWeapon);
  expect(loaded.meta?.mastery[String(savedWeapon)]).toBe(240);
  expect(loaded.kit.models?.[0]).toBe(savedWeapon);
  for (const key of RETIRED_META_KEYS) expect(meta[key], key).toBeUndefined();
  const normalizedRaw = await readRaw(page);
  expect(normalizedRaw).not.toContain('"components"');

  await expect(page.locator('#wallet')).toContainText('5921');
  await expect(page.locator('#wallet')).toContainText('75');
  await expect(page.locator('#wallet')).not.toContainText('Т');
  await page.locator('#nav button').nth(2).click();
  await expect(page.locator('#store [data-buy="10"]')).toHaveText('Снять');
  await page.locator('#nav button').nth(3).click();
  await expect(page.locator('#collectionCatalog')).toBeVisible();
  await page.locator('[data-collection-tab="armory"]').click();
  await expect(page.locator('#armory')).toBeVisible();
  await expect(page.locator('#armory [data-equip="' + savedWeapon + '"]')).toHaveCount(1);

  await reloadReady(page);
  const reloaded = await readProfile(page);
  expect(reloaded.credits).toBe(convertedCredits);
  expect(reloaded.meta?.crystals).toBe(75);
  expect(await readRaw(page)).toBe(normalizedRaw);
  const reloadedMeta = reloaded.meta as unknown as Record<string, unknown>;
  for (const key of RETIRED_META_KEYS) expect(reloadedMeta[key], key).toBeUndefined();
  expect(errors).toEqual([]);
});
