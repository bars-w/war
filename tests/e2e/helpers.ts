import { expect, type Page } from '@playwright/test';

/** Production persistence keys owned by CareerStore. */
export const PROFILE_KEY = 'sector07.career.v14';
export const BACKUP_KEY = 'sector07.career.v14.backup';
export const QUARANTINE_KEY = 'sector07.career.v14.quarantine';

export interface StoredKit {
  main: number;
  wristId: number;
  deviceId: number;
  weaponRole?: number;
  models?: number[];
}

export interface StoredBoard {
  id: number;
  progress: number[];
  claimed: boolean[];
}

export interface StoredSeason {
  id: number;
  xp: number;
  claimed: number[];
}

export interface StoredMeta {
  version: number;
  owned: number[];
  crystals: number;
  heroXP: number[];
  mastery: Record<string, number>;
  latestMatch: number;
  /** Retired A5 fields that may still be present in old saves. */
  components?: number;
  seconds?: number;
  focus?: number;
  pity?: number[];
  daily?: StoredBoard;
  weekly?: StoredBoard;
  season?: StoredSeason;
  lastDrop?: unknown;
}

export interface StoredPreset {
  role: number;
  kit: StoredKit;
  equipped: number[];
}

/** The subset of the production v4 profile asserted by browser specs. */
export interface StoredProfile {
  version: number;
  difficulty: number;
  callsign: string;
  gameType: string;
  levelId: string;
  xp: number;
  credits: number;
  stats: Record<string, number>;
  hero: number;
  role: number;
  kit: StoredKit;
  skills: number[][];
  training: number[][];
  classXP: number[];
  owned: number[];
  equipped: number[];
  /** Archive-only pre-meta field that may still be present in old saves. */
  claimed?: number[];
  presets: Array<StoredPreset | null>;
  history: unknown[];
  trials: Record<string, number[]>;
  campaign?: { version: number; completed: string[]; seen: string[] };
  meta?: StoredMeta;
}

/** Dismiss the one-time first-run staging screen so tests that target the hangar can proceed. */
export async function skipEntry(page: Page): Promise<void> {
  const skip = page.locator('#stagingSkip');
  if (await skip.isVisible()) {
    await skip.click();
    await expect(skip).toBeHidden();
  }
}

/** Wait until the production hangar finished its first preview and #go is usable. */
export async function waitReady(page: Page): Promise<void> {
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

/** Open the production build and wait for hangar readiness. No test bridge is used. */
export async function ready(page: Page): Promise<void> {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await waitReady(page);
}

export async function reloadReady(page: Page): Promise<void> {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady(page);
}

export async function readRaw(page: Page, key: string = PROFILE_KEY): Promise<string | null> {
  return page.evaluate((name) => localStorage.getItem(name), key);
}

export async function readProfile(page: Page): Promise<StoredProfile> {
  const raw = await readRaw(page);
  if (raw === null) throw new Error('Career profile is not stored');
  return JSON.parse(raw) as StoredProfile;
}

/** Seed storage from a test. Call reloadReady() before exercising the UI. */
export async function writeStoredProfile(page: Page, profile: StoredProfile): Promise<string> {
  const raw = JSON.stringify(profile);
  await page.evaluate(
    ({ key, value }) => {
      localStorage.setItem(key, value);
    },
    { key: PROFILE_KEY, value: raw },
  );
  return raw;
}

/** Collect uncaught errors and console.error output from the production page. */
export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push('console: ' + message.text());
  });
  return errors;
}

export interface HudSnapshot {
  width: number;
  height: number;
  /** Full FNV-1a hash of the PNG data URL drawn by the HUD canvas. */
  hash: number;
  dataLength: number;
  paintedPixels: number;
}

/** Read the 2D HUD canvas without any test bridge: content hash plus painted pixel count. */
export async function hudSnapshot(page: Page): Promise<HudSnapshot> {
  return page.evaluate(() => {
    const canvas = document.getElementById('hud');
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Missing #hud canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Missing 2D context for #hud');
    const data = canvas.toDataURL('image/png');
    let hash = 2166136261;
    for (let i = 0; i < data.length; i += 1) {
      hash ^= data.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let paintedPixels = 0;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 0) paintedPixels += 1;
    return {
      width: canvas.width,
      height: canvas.height,
      hash: hash >>> 0,
      dataLength: data.length,
      paintedPixels,
    };
  });
}

export const HUD_PAINTED_MIN = 10_000;

/** Wait for the active match HUD to be visibly painted. */
export async function waitForActiveHud(page: Page, timeout = 30_000): Promise<HudSnapshot> {
  await expect
    .poll(async () => (await hudSnapshot(page)).paintedPixels, {
      timeout,
      intervals: [100, 150, 200, 250],
    })
    .toBeGreaterThan(HUD_PAINTED_MIN);
  return hudSnapshot(page);
}

/** Assert the live HUD canvas changes (the match clock/units kept advancing). */
export async function expectHudAdvance(
  page: Page,
  initial: HudSnapshot,
  timeout = 6_000,
): Promise<HudSnapshot> {
  await expect
    .poll(async () => (await hudSnapshot(page)).hash, { timeout, intervals: [120, 180, 220, 260] })
    .not.toBe(initial.hash);
  return hudSnapshot(page);
}

/** While paused or in the hangar, the frame loop clears the battle HUD canvas. */
export async function waitForHudCleared(page: Page): Promise<void> {
  await expect
    .poll(async () => (await hudSnapshot(page)).paintedPixels, { timeout: 5_000, intervals: [80, 120] })
    .toBe(0);
}

/** Use the real hangar CTA and wait until the lobby overlay is replaced by the match. */
export async function startFromHangar(page: Page): Promise<void> {
  await page.locator('#go').click();
  await expect(page.locator('#menu')).toBeHidden({ timeout: 90_000 });
}
