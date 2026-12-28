#!/usr/bin/env node
// Production performance/budget smoke. Software WebGL timings are diagnostic; static/cold bytes are gated.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, resolve, relative } from 'node:path';

const projectRoot = resolve(import.meta.dirname, '..');
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  for (const candidate of [
    resolve(projectRoot, '../../gamekit/.cache/ms-playwright'),
    resolve(projectRoot, '../../.cache/ms-playwright'),
  ]) {
    if (existsSync(candidate)) {
      process.env.PLAYWRIGHT_BROWSERS_PATH = candidate;
      break;
    }
  }
}
const { chromium } = await import('@playwright/test');
const outDir = resolve(projectRoot, 'artifacts/perf');
mkdirSync(outDir, { recursive: true });

const budgets = {
  totalJsBytes: 2_000_000,
  totalCssBytes: 120_000,
  htmlBytes: 20_000,
  coldHangarAssetBytes: 15_000_000,
};

function collectBuildBytes(dir) {
  let files = [];
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    if (statSync(full).isDirectory()) files = files.concat(collectBuildBytes(full));
    else
      files.push({
        path: relative(resolve(projectRoot, 'dist/web'), full).replaceAll('\\', '/'),
        bytes: statSync(full).size,
      });
  }
  return files;
}
const buildFiles = collectBuildBytes(resolve(projectRoot, 'dist/web'));
const bundle = buildFiles.reduce(
  (acc, file) => {
    if (file.path.endsWith('.js')) acc.js += file.bytes;
    else if (file.path.endsWith('.css')) acc.css += file.bytes;
    else if (file.path.endsWith('.html')) acc.html += file.bytes;
    return acc;
  },
  { js: 0, css: 0, html: 0 },
);

const port = Number(process.env.WAR_PERF_PORT ?? '4282');
const baseURL = `http://127.0.0.1:${port}`;
const server = spawn(
  process.execPath,
  ['scripts/preview-server.mjs', '--port', String(port), '--dir', 'dist/web'],
  { cwd: projectRoot, stdio: 'ignore' },
);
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
let report;
try {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      if ((await fetch(baseURL + '/index.html')).ok) break;
    } catch {
      /* starting */
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.addInitScript(() => {
    const state = { frames: [], draws: 0 };
    Object.defineProperty(window, '__warPerf', { value: state });
    const nativeRaf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) =>
      nativeRaf((timestamp) => {
        state.frames.push(performance.now());
        callback(timestamp);
      });
    for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const proto = WebGL2RenderingContext.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, name);
      const original = proto[name];
      if (typeof original !== 'function') continue;
      Object.defineProperty(proto, name, {
        ...descriptor,
        value: function (...args) {
          state.draws += 1;
          return original.apply(this, args);
        },
      });
    }
  });
  const assetResponses = new Map();
  page.on('response', async (response) => {
    const url = new URL(response.url());
    if (!url.pathname.includes('/assets/')) return;
    try {
      const body = await response.body();
      assetResponses.set(url.pathname + url.search, body.byteLength);
    } catch {
      /* superseded */
    }
  });
  await page.goto(baseURL + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => {
      const preparing = document.getElementById('preparing');
      const go = document.getElementById('go');
      return (!preparing || !preparing.isConnected) && go instanceof HTMLButtonElement && !go.disabled;
    },
    undefined,
    { timeout: 90_000 },
  );
  // Cold-entry bytes are measured before any click: the first gesture enables
  // menu audio and reveals the hangar's portrait/icon images.
  const coldAssetBytes = [...assetResponses.values()].reduce((sum, bytes) => sum + bytes, 0);
  const coldAssetCount = assetResponses.size;
  const stagingSkip = page.locator('#stagingSkip');
  if (await stagingSkip.isVisible()) {
    await stagingSkip.click();
    await stagingSkip.waitFor({ state: 'hidden' });
  }
  await page.evaluate(() => document.fonts.ready);

  async function sampleFrames(required = 12, timeout = 60_000) {
    await page.evaluate(() => {
      if (window.__warPerf) {
        window.__warPerf.frames = [];
        window.__warPerf.draws = 0;
      }
    });
    await page.waitForFunction((count) => (window.__warPerf?.frames.length ?? 0) >= count, required, {
      timeout,
    });
    return page.evaluate(() => {
      const state = window.__warPerf;
      if (!state) throw new Error('perf state missing');
      const frames = state.frames.slice();
      const intervals = frames.slice(1).map((time, index) => time - frames[index]);
      const sorted = [...intervals].sort((a, b) => a - b);
      const pick = (q) =>
        sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : null;
      return {
        frames: frames.length,
        avgMs: intervals.length ? intervals.reduce((a, b) => a + b, 0) / intervals.length : null,
        p50Ms: pick(0.5),
        p95Ms: pick(0.95),
        draws: state.draws,
        drawsPerFrame: frames.length ? state.draws / frames.length : null,
      };
    });
  }

  const hangar = await sampleFrames();
  await page.locator('#go').click();
  await page.waitForFunction(() => document.getElementById('menu')?.hidden === true, undefined, {
    timeout: 90_000,
  });
  await page.waitForTimeout(800);
  const combat = await sampleFrames(16, 90_000);
  const readHeap = () =>
    page.evaluate(() => {
      const info = performance.memory;
      return info
        ? { usedHeapBytes: info.usedJSHeapSize ?? null, totalHeapBytes: info.totalJSHeapSize ?? null }
        : null;
    });
  const memory = await readHeap();
  const requestedCycles = Number(process.env.WAR_PERF_CYCLES ?? '3');
  const cycleCount = Number.isFinite(requestedCycles)
    ? Math.max(1, Math.min(10, Math.floor(requestedCycles)))
    : 3;
  const cycleHeap = [];
  for (let cycle = 0; cycle < cycleCount; cycle += 1) {
    await page.keyboard.press('Escape');
    await page.locator('#leave').waitFor({ state: 'visible', timeout: 15_000 });
    await page.locator('#leave').click();
    await page.waitForFunction(
      () =>
        document.getElementById('menu')?.hidden === false &&
        document.getElementById('go')?.disabled === false,
      undefined,
      { timeout: 90_000 },
    );
    await page.locator('#go').click();
    await page.waitForFunction(() => document.getElementById('menu')?.hidden === true, undefined, {
      timeout: 90_000,
    });
    await page.waitForTimeout(700);
    cycleHeap.push(await readHeap());
  }

  const thresholds = {
    totalJsBytes: {
      actual: bundle.js,
      budget: budgets.totalJsBytes,
      pass: bundle.js <= budgets.totalJsBytes,
    },
    totalCssBytes: {
      actual: bundle.css,
      budget: budgets.totalCssBytes,
      pass: bundle.css <= budgets.totalCssBytes,
    },
    htmlBytes: { actual: bundle.html, budget: budgets.htmlBytes, pass: bundle.html <= budgets.htmlBytes },
    coldHangarAssetBytes: {
      actual: coldAssetBytes,
      budget: budgets.coldHangarAssetBytes,
      pass: coldAssetBytes <= budgets.coldHangarAssetBytes,
    },
  };
  report = {
    capturedAt: new Date().toISOString(),
    mode: 'production',
    renderer: 'Chromium headless SwiftShader (diagnostic timings, not a hardware FPS claim)',
    browserVersion: browser.version(),
    viewport: { width: 1440, height: 900 },
    bundle,
    topFiles: buildFiles
      .filter((file) => /\.(js|css|html)$/.test(file.path))
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 10),
    coldHangarAssetBytes: coldAssetBytes,
    coldAssetCount,
    hangar,
    combat,
    combatCycles: { requested: cycleCount, heapAfterEach: cycleHeap },
    memory,
    thresholds,
    consoleErrors: errors,
  };
  writeFileSync(resolve(outDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log('[perf] build JS/CSS/HTML bytes:', bundle.js, bundle.css, bundle.html);
  console.log(`[perf] cold hangar assets: ${coldAssetBytes} bytes in ${coldAssetCount} responses`);
  console.log(
    `[perf] hangar frames=${hangar.frames} p50=${hangar.p50Ms?.toFixed(1)}ms p95=${hangar.p95Ms?.toFixed(1)}ms draws/frame=${hangar.drawsPerFrame?.toFixed(1)}`,
  );
  console.log(
    `[perf] combat frames=${combat.frames} p50=${combat.p50Ms?.toFixed(1)}ms p95=${combat.p95Ms?.toFixed(1)}ms draws/frame=${combat.drawsPerFrame?.toFixed(1)}`,
  );
  console.log(`[perf] combat cycles=${cycleCount} heap samples=${JSON.stringify(cycleHeap)}`);
  const failed = Object.entries(thresholds).filter(([, value]) => !value.pass);
  if (failed.length) console.error('[perf] budget failures:', failed);
  if (failed.length || errors.length) process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
}
