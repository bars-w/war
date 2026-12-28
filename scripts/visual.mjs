#!/usr/bin/env node
// Capture review screenshots from the production build and compare deterministic
// UI-only frames with committed baselines. Baselines change only with --update-baselines.
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';

const projectRoot = resolve(import.meta.dirname, '..');
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  const candidates = [
    resolve(projectRoot, '../../gamekit/.cache/ms-playwright'),
    resolve(projectRoot, '../../.cache/ms-playwright'),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found) process.env.PLAYWRIGHT_BROWSERS_PATH = found;
}
const outputDir = resolve(projectRoot, 'artifacts/visual');
const stableDir = resolve(outputDir, 'stable');
const baselineDir = resolve(projectRoot, 'tests/visual/baselines');
const updateBaselines = process.argv.includes('--update-baselines');
const MAX_DIFF_RATIO = 0.01;
mkdirSync(stableDir, { recursive: true });
const port = Number(process.env.WAR_VISUAL_PORT ?? '4281');
const baseURL = `http://127.0.0.1:${port}`;
const server = spawn(
  process.execPath,
  ['scripts/preview-server.mjs', '--port', String(port), '--dir', 'dist/web'],
  {
    cwd: projectRoot,
    stdio: 'ignore',
  },
);
// Import after PLAYWRIGHT_BROWSERS_PATH is selected: the registry snapshots it on load.
const { chromium } = await import('@playwright/test');

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const response = await fetch(baseURL + '/index.html');
      if (response.ok) return;
    } catch {
      // server still starting
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error('Preview server did not start');
}

const browser = await chromium.launch({
  headless: true,
  args: [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--disable-gpu-sandbox',
  ],
});
const errors = [];
const shots = [];
const stableShots = [];
async function capture(page, name) {
  const path = resolve(outputDir, name + '.png');
  await page.screenshot({ path });
  shots.push({ name, path });
  console.log('[visual] captured', name);
}

/** Hide WebGL/canvas animation so only deterministic DOM/CSS UI is compared. */
async function captureStable(page, name) {
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.id = 'visual-stable';
    style.textContent = '#world,#hud{visibility:hidden!important} body{background:#06111d!important}';
    document.head.append(style);
  });
  await page.waitForTimeout(80);
  const path = resolve(stableDir, name + '.png');
  await page.screenshot({ path, animations: 'disabled' });
  await page.evaluate(() => document.getElementById('visual-stable')?.remove());
  stableShots.push({ name, path });
}

function comparePng(actualPath, baselinePath) {
  const actual = PNG.sync.read(readFileSync(actualPath));
  const baseline = PNG.sync.read(readFileSync(baselinePath));
  if (actual.width !== baseline.width || actual.height !== baseline.height) {
    return {
      ratio: 1,
      reason: `dimensions ${actual.width}x${actual.height} != ${baseline.width}x${baseline.height}`,
    };
  }
  let changed = 0;
  const total = actual.width * actual.height;
  for (let i = 0; i < actual.data.length; i += 4) {
    const delta = Math.max(
      Math.abs(actual.data[i] - baseline.data[i]),
      Math.abs(actual.data[i + 1] - baseline.data[i + 1]),
      Math.abs(actual.data[i + 2] - baseline.data[i + 2]),
      Math.abs(actual.data[i + 3] - baseline.data[i + 3]),
    );
    if (delta > 24) changed += 1;
  }
  return { ratio: changed / total, changed, total };
}

async function ready(page) {
  await page.waitForFunction(
    () => {
      const preparing = document.getElementById('preparing');
      const go = document.getElementById('go');
      return (!preparing || !preparing.isConnected) && go instanceof HTMLButtonElement && !go.disabled;
    },
    undefined,
    { timeout: 90_000 },
  );
  await page.evaluate(() => document.fonts.ready);
}

try {
  await waitForServer();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(baseURL + '/', { waitUntil: 'domcontentloaded' });
  await ready(page);
  await capture(page, '00-entry');
  const stagingSkip = page.locator('#stagingSkip');
  if (await stagingSkip.isVisible()) {
    await stagingSkip.click();
    await stagingSkip.waitFor({ state: 'hidden' });
  }
  await capture(page, '01-hangar');
  await captureStable(page, '01-hangar');

  await page.locator('#nav button').nth(1).click();
  await page.waitForTimeout(350);
  await capture(page, '02-skills');
  await captureStable(page, '02-skills');
  await page.locator('#nav button').nth(2).click();
  await page.waitForTimeout(350);
  await capture(page, '03-shop');
  await captureStable(page, '03-shop');
  await page.locator('#brand').click();
  await page.locator('#modePicker').click();
  await capture(page, '04-modes');
  await captureStable(page, '04-modes');
  await page.locator('#close').click();

  await page.locator('#go').click();
  await page.waitForFunction(() => document.getElementById('menu')?.hidden === true, undefined, {
    timeout: 90_000,
  });
  await page.waitForTimeout(1800);
  await capture(page, '05-combat');
  await page.keyboard.press('Escape');
  await page.locator('#resume').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(250);
  await capture(page, '06-pause');
  await captureStable(page, '06-pause');
  await context.close();

  mkdirSync(baselineDir, { recursive: true });
  const diffs = [];
  for (const shot of stableShots) {
    const baselinePath = resolve(baselineDir, shot.name + '.png');
    if (updateBaselines) {
      copyFileSync(shot.path, baselinePath);
      diffs.push({ name: shot.name, updated: true });
      continue;
    }
    if (!existsSync(baselinePath)) {
      diffs.push({
        name: shot.name,
        error: 'baseline missing; run npm run test:visual -- --update-baselines',
      });
      continue;
    }
    const diff = comparePng(shot.path, baselinePath);
    diffs.push({ name: shot.name, ...diff, pass: diff.ratio <= MAX_DIFF_RATIO });
  }
  writeFileSync(
    resolve(outputDir, 'diff.json'),
    JSON.stringify({ maxDiffRatio: MAX_DIFF_RATIO, diffs }, null, 2) + '\n',
  );
  console.log(
    '[visual] pixel diff:',
    diffs
      .map((diff) =>
        diff.updated
          ? `${diff.name}:baseline-updated`
          : diff.error
            ? `${diff.name}:${diff.error}`
            : `${diff.name}:${(diff.ratio * 100).toFixed(3)}%`,
      )
      .join(', '),
  );
  if (!updateBaselines && diffs.some((diff) => diff.pass !== true)) {
    console.error('[visual] UI pixel diff exceeded threshold or baseline missing');
    process.exitCode = 1;
  }

  const summary = {
    capturedAt: new Date().toISOString(),
    baseURL,
    viewport: { width: 1440, height: 900 },
    shots,
    stableShots,
    diffs,
    consoleErrors: errors,
  };
  writeFileSync(resolve(outputDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  if (errors.length) {
    console.error('[visual] browser errors:', errors);
    process.exitCode = 1;
  } else {
    console.log(`[visual] ${shots.length} screenshots -> artifacts/visual`);
  }
} finally {
  await browser.close();
  server.kill();
}
