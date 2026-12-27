import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Use the workspace-local Playwright browser cache in both the template folder
// and games generated directly under project/<name>. An explicit env var wins.
const projectRoot = import.meta.dirname;
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  const candidates = [
    resolve(projectRoot, '../../gamekit/.cache/ms-playwright'),
    resolve(projectRoot, '../../.cache/ms-playwright'),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found) process.env.PLAYWRIGHT_BROWSERS_PATH = found;
}

// Non-default local ports keep template/verify runs independent from other
// games that may be verified at the same time on the same machine.
const port = Number(process.env.GAMEKIT_E2E_PORT ?? '4273');

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { outputFolder: 'artifacts/playwright-report', open: 'never' }]],
  outputDir: 'artifacts/playwright-results',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  webServer: {
    command: `node scripts/preview-server.mjs --port ${port} --dir dist/web`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 20_000,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        launchOptions: {
          args: [
            '--use-angle=swiftshader',
            '--enable-unsafe-swiftshader',
            '--ignore-gpu-blocklist',
            '--disable-gpu-sandbox',
          ],
        },
      },
    },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1440, height: 900 } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } } },
  ],
});
