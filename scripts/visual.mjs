#!/usr/bin/env node
// Capture review screenshots from the production build. No pixel-diff baseline is updated automatically.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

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
mkdirSync(outputDir, { recursive: true });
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
async function capture(page, name) {
  const path = resolve(outputDir, name + '.png');
  await page.screenshot({ path });
  shots.push({ name, path });
  console.log('[visual] captured', name);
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(baseURL + '/', { waitUntil: 'domcontentloaded' });
  await ready(page);
  await capture(page, '01-hangar');

  await page.locator('#nav button').nth(1).click();
  await page.waitForTimeout(350);
  await capture(page, '02-skills');
  await page.locator('#nav button').nth(2).click();
  await page.waitForTimeout(350);
  await capture(page, '03-shop');
  await page.locator('#brand').click();
  await page.locator('#modePicker').click();
  await capture(page, '04-modes');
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
  await context.close();

  const summary = {
    capturedAt: new Date().toISOString(),
    baseURL,
    viewport: { width: 1440, height: 900 },
    shots,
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
