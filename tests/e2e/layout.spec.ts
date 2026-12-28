import { expect, test, type Page } from '@playwright/test';
import { skipEntry } from './helpers';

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
  await page.evaluate(() => document.fonts.ready);
}

test('hangar controls stay inside the layout at supported desktop viewports', async ({ page }) => {
  await ready(page);
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1366, height: 768 },
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
    { width: 1024, height: 768 },
  ]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(150);
    const errors = await page.evaluate(() => {
      const problems: string[] = [];
      const main = document.querySelector<HTMLElement>('main');
      if (!main) return ['missing main'];
      const bounds = main.getBoundingClientRect();
      const selectors = [
        '#title',
        '#roster',
        '#loadout',
        '#roleChange',
        '#help',
        '#settings',
        '#go',
        '#trial',
        '#modePicker',
        '#rules',
        '#brand',
        '#nav',
      ];
      for (const selector of selectors) {
        const element = document.querySelector<HTMLElement>(selector);
        if (!element) {
          problems.push(`missing ${selector}`);
          continue;
        }
        const box = element.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) {
          problems.push(`hidden ${selector}`);
          continue;
        }
        if (
          box.left < bounds.left - 1 ||
          box.right > bounds.right + 1 ||
          box.top < bounds.top - 1 ||
          box.bottom > bounds.bottom + 1
        ) {
          problems.push(`outside ${selector}`);
        }
      }
      if (document.documentElement.scrollWidth > window.innerWidth + 1)
        problems.push('document horizontal overflow');
      if (document.documentElement.scrollHeight > window.innerHeight + 1)
        problems.push('document vertical overflow');
      return problems;
    });
    expect(errors, `viewport ${viewport.width}x${viewport.height}`).toEqual([]);
  }
});

test('mode, rules and settings dialogs fit without hidden controls', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await ready(page);
  for (const trigger of ['#modePicker', '#rules', '#settings', '#trial', '#help']) {
    const button = page.locator(trigger);
    await button.click();
    const problems = await page.evaluate(() => {
      const panel =
        document.querySelector<HTMLElement>('#menu [role="dialog"], #box') ??
        document.querySelector<HTMLElement>('#box');
      if (!panel) return ['dialog panel missing'];
      const result: string[] = [];
      if (panel.scrollWidth > panel.clientWidth + 1 || panel.scrollHeight > panel.clientHeight + 1) {
        result.push('dialog overflow');
      }
      for (const control of panel.querySelectorAll<HTMLElement>('button, select, input')) {
        if (!control.getClientRects().length) continue;
        const box = control.getBoundingClientRect();
        const outer = panel.getBoundingClientRect();
        if (
          box.left < outer.left - 2 ||
          box.right > outer.right + 2 ||
          box.top < outer.top - 2 ||
          box.bottom > outer.bottom + 2
        ) {
          result.push(
            `control outside: ${control.id || control.textContent?.slice(0, 20) || control.tagName}`,
          );
        }
      }
      return result;
    });
    expect(problems, trigger).toEqual([]);
    await page.locator('#close').click();
    await expect(page.locator('#base')).toBeVisible();
  }
});

test('collection tabs, armory, catalog and awards stay inside the desktop viewport', async ({ page }) => {
  await ready(page);
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1024, height: 768 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(150);
    await page.locator('#nav button').nth(3).click();
    for (const tab of ['catalog', 'armory', 'awards']) {
      await page.locator(`[data-collection-tab="${tab}"]`).click();
      const problems = await page.evaluate(() => {
        const root = document.querySelector<HTMLElement>('#collection');
        if (!root) return ['missing #collection'];
        const result: string[] = [];
        if (root.scrollWidth > root.clientWidth + 1 || root.scrollHeight > root.clientHeight + 1) {
          result.push('collection overflow');
        }
        const outer = root.getBoundingClientRect();
        for (const control of root.querySelectorAll<HTMLElement>('button, .meta-card')) {
          if (!control.getClientRects().length) continue;
          const box = control.getBoundingClientRect();
          if (
            box.left < outer.left - 2 ||
            box.right > outer.right + 2 ||
            box.top < outer.top - 2 ||
            box.bottom > outer.bottom + 2
          ) {
            result.push(
              `control outside: ${control.id || control.dataset.collectionTab || control.textContent?.trim().slice(0, 24) || control.tagName}`,
            );
          }
        }
        return result;
      });
      expect(problems, `${viewport.width}x${viewport.height} ${tab}`).toEqual([]);
    }
  }
});
