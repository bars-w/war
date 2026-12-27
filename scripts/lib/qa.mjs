// Shared Node-side helpers for visual and device QA scripts (test surface only).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  const candidates = [
    resolve(projectRoot, '../../gamekit/.cache/ms-playwright'),
    resolve(projectRoot, '../../.cache/ms-playwright'),
    resolve(projectRoot, '../.cache/ms-playwright'),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found) process.env.PLAYWRIGHT_BROWSERS_PATH = found;
}

export function ensureDir(path) {
  mkdirSync(path, { recursive: true });
  return path;
}

export function writeJson(path, value) {
  ensureDir(dirname(path));
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export function escapeHtml(value) {
  return String(value).replace(
    /[&<>'"]/g,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character],
  );
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

/** Minimal zero-dependency Vite dev server with the compile-time test bridge enabled. */
export async function startTestServer(port = 4274) {
  process.env.GAMEKIT_TEST = '1';
  process.env.GAMEKIT_DEV_PORT = String(port);
  const { createServer } = await import('vite');
  const server = await createServer({
    server: { host: '127.0.0.1', port, strictPort: true },
    logLevel: 'error',
  });
  await server.listen();
  return {
    url: `http://127.0.0.1:${port}`,
    async close() {
      await server.close();
    },
  };
}

export async function launchChromium() {
  const { chromium } = await import('@playwright/test');
  return chromium.launch({
    headless: true,
    args: [
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--disable-gpu-sandbox',
    ],
  });
}

export function watchPage(page) {
  const diagnostics = { errors: [], warnings: [], pageErrors: [], requestFailures: [], badResponses: [] };
  page.on('console', (message) => {
    if (message.type() === 'error') diagnostics.errors.push(message.text());
    else if (message.type() === 'warning') diagnostics.warnings.push(message.text());
  });
  page.on('pageerror', (error) =>
    diagnostics.pageErrors.push(error instanceof Error ? error.message : String(error)),
  );
  page.on('requestfailed', (request) => {
    const failure = request.failure()?.errorText ?? 'unknown';
    if (!failure.includes('ERR_ABORTED')) diagnostics.requestFailures.push(`${request.url()} :: ${failure}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) diagnostics.badResponses.push(`${response.status()} ${response.url()}`);
  });
  return diagnostics;
}

export async function waitForReady(page, timeout = 75_000) {
  await page.waitForFunction(
    () => Boolean(window.__GAMEKIT__) && document.querySelector('.game-root')?.dataset.mode === 'title',
    undefined,
    { timeout },
  );
}

export async function pauseAndSettle(page, seconds = 0.24) {
  await page.evaluate((dt) => {
    const game = window.__GAMEKIT__;
    if (!game) throw new Error('Test bridge missing');
    game.freeze();
    game.step(dt);
  }, seconds);
}

export function countRealIssues(diagnostics) {
  return [
    ...diagnostics.errors,
    ...diagnostics.pageErrors,
    ...diagnostics.requestFailures,
    ...diagnostics.badResponses,
  ];
}

export function htmlDocument(title, body) {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: dark; --bg:#04061a; --panel:#0b1236; --line:rgba(164,184,255,.17); --text:#f3f1ff; --muted:#96a5d0; --mint:#62ffd4; --lilac:#b595ff; --aqua:#63d8ff; --bad:#ff8c9e; --ok:#7dffd0; }
  * { box-sizing: border-box; }
  body { margin:0; background: radial-gradient(ellipse at 50% -10%, #17245e 0%, var(--bg) 50%); color:var(--text); font: 15px/1.6 "Segoe UI", system-ui, sans-serif; }
  main { max-width: 1480px; margin: 0 auto; padding: 42px clamp(18px, 4vw, 54px) 80px; }
  .kicker { color: var(--mint); font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .2em; }
  h1 { margin: 8px 0 10px; font: 600 clamp(32px, 4vw, 52px)/1.04 "Bahnschrift", "Segoe UI", sans-serif; letter-spacing: -.02em; }
  h2 { margin: 40px 0 14px; font: 600 25px/1.2 "Bahnschrift", "Segoe UI", sans-serif; }
  p.lead { color: #c6d0ee; max-width: 76ch; margin: 0 0 20px; }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 18px 0; }
  .chip { padding: 5px 11px; border-radius: 999px; border: 1px solid var(--line); background: rgba(255,255,255,.04); font-size: 12px; color: #e8ecfc; }
  .chip.ok { border-color: rgba(125,255,208,.36); color: var(--ok); }
  .chip.bad { border-color: rgba(255,140,158,.5); color: var(--bad); }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 22px; }
  figure { margin: 0; background: linear-gradient(160deg, rgba(20,31,80,.86), rgba(8,12,38,.94)); border: 1px solid var(--line); border-radius: 20px; overflow: hidden; box-shadow: 0 20px 54px rgba(1,3,18,.45); }
  figure.wide { grid-column: 1 / -1; }
  figure a { display: block; background: #04061a; }
  figure img { display: block; width: 100%; height: auto; }
  figcaption { padding: 13px 16px 15px; }
  figcaption strong { display: block; font: 600 18px/1.25 "Bahnschrift", "Segoe UI", sans-serif; margin-bottom: 3px; }
  figcaption span { color: var(--muted); font-size: 12.5px; }
  code, pre { font-family: "Cascadia Mono", Consolas, monospace; }
  code { color: var(--mint); }
  pre { background: #060b26; border: 1px solid var(--line); border-radius: 14px; padding: 16px; overflow: auto; color: #dbe3fa; font-size: 12.5px; line-height: 1.6; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0 10px; font-size: 13px; }
  th, td { text-align: left; padding: 9px 11px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { color: var(--mint); font-size: 11px; text-transform: uppercase; letter-spacing: .1em; }
  .scroll { overflow-x: auto; border: 1px solid var(--line); border-radius: 14px; }
  .scroll table { margin: 0; }
  footer { margin-top: 48px; color: #7e8fbd; font-size: 12px; border-top: 1px solid var(--line); padding-top: 16px; }
  .note { padding: 12px 15px; border-radius: 12px; border: 1px solid rgba(181,149,255,.25); background: rgba(181,149,255,.07); color: #e5dcff; font-size: 13px; }
</style>
</head>
<body><main>${body}</main></body></html>`;
}
