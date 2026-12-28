import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const webDist = resolve(projectRoot, 'dist/web');
const playgamaDist = resolve(projectRoot, 'dist/playgama');
const vkDist = resolve(projectRoot, 'dist/vk');
const androidDist = resolve(projectRoot, 'dist/android');
const hasWebDist = existsSync(resolve(webDist, 'index.html'));
const hasPlaygamaDist = existsSync(resolve(playgamaDist, 'index.html'));
const hasVkDist = existsSync(resolve(vkDist, 'index.html'));
const hasAndroidDist = existsSync(resolve(androidDist, 'index.html'));
const TEXT_EXTENSIONS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.txt']);

/**
 * Strings that can only come from this VK integration or the official
 * @vkontakte/vk-bridge runtime. Generic "vk" is intentionally not a marker.
 */
const VK_RUNTIME_MARKERS: readonly RegExp[] = [
  /VKWebAppInit/i,
  /VKWebAppStorage(?:Get|Set)/i,
  /@vkontakte\/vk-bridge/i,
  /src[\\/]+platform[\\/]+vk[\\/]/i,
  /VkPlatformAdapter|VkSyncStorage/,
  /VkAdsAdapter|VkAdsFactory|createVkAds/,
  /vk-ads-adapter|vk-ads-factory|commerce-vk/,
  /VKWebApp(?:Check|Show)NativeAds/i,
  /VkPaymentsAdapter|VkPaymentsFactory|createVkPayments/,
  /vk-payments-adapter|vk-payments-factory/,
  /\/vk\/payments\/(?:catalog|inventory)/,
  /vk-order-/,
  /\bs07_(?:c2Vj[A-Za-z0-9_-]*|[A-Za-z0-9_-]{8,})/,
  /\bs07(?:s1|m1|c1):/,
];

const VK_VENDOR_ONLY_MARKERS: readonly RegExp[] = [
  /VkPlatformAdapter|VkSyncStorage/,
  /VkAdsAdapter|VkAdsFactory|vk-ads-(?:adapter|factory)|commerce-vk/,
  /VkPaymentsAdapter|VkPaymentsFactory|vk-payments-(?:adapter|factory)|createVkPayments/,
  /src[\\/]+platform[\\/]+vk[\\/]/i,
  /\bs07(?:s1|m1|c1):/,
  /\bs07_c2Vj[A-Za-z0-9_-]*/,
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function readJson(path: string): unknown {
  return JSON.parse(readText(path)) as unknown;
}

function listFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(fullPath));
    else if (statSync(fullPath).isFile()) files.push(fullPath);
  }
  return files;
}

function posix(path: string): string {
  return path.replace(/\\/g, '/');
}

function readAudit(dist: string): { platformId: string; modules: string[] } {
  const path = resolve(dist, '.vite/gamekit-modules.json');
  expect(existsSync(path)).toBe(true);
  const audit = readJson(path);
  expect(isRecord(audit)).toBe(true);
  if (!isRecord(audit) || typeof audit.platformId !== 'string' || !Array.isArray(audit.modules)) {
    throw new Error('Module audit has an unexpected shape');
  }
  return {
    platformId: audit.platformId,
    modules: audit.modules.map((id) => posix(String(id))),
  };
}

function markerOffenders(directory: string, files: string[], markers: readonly RegExp[]): string[] {
  const offenders: string[] = [];
  for (const file of files) {
    if (!TEXT_EXTENSIONS.has(extname(file).toLowerCase())) continue;
    const text = readText(file);
    if (markers.some((marker) => marker.test(text))) offenders.push(posix(relative(directory, file)));
  }
  return offenders;
}

describe('VK build configuration contract', () => {
  it('exposes build:vk with the exact official VK Bridge dependency and keeps other scripts intact', () => {
    const pkg: unknown = readJson(resolve(projectRoot, 'package.json'));
    expect(isRecord(pkg)).toBe(true);
    if (!isRecord(pkg) || !isRecord(pkg.scripts) || !isRecord(pkg.dependencies)) {
      throw new Error('package.json has an unexpected shape');
    }
    expect(pkg.scripts['build:vk']).toBe('node scripts/build-vk.mjs');
    expect(pkg.scripts.build).toBe('vite build');
    expect(pkg.scripts['build:playgama']).toBe('node scripts/build-playgama.mjs');
    expect(pkg.scripts.test).toBe('vitest run');
    expect(pkg.dependencies['@vkontakte/vk-bridge']).toBe('3.1.0');
    expect(pkg.dependencies['@playgama/bridge']).toBe('2.5.3');
    const installed: unknown = readJson(
      resolve(projectRoot, 'node_modules/@vkontakte/vk-bridge/package.json'),
    );
    expect(isRecord(installed) && installed.version).toBe('3.1.0');
  });

  it('describes VK as an isolated static HTTPS-hosted platform without embedded credentials', () => {
    const config: unknown = readJson(resolve(projectRoot, 'config/platforms/vk.json'));
    expect(isRecord(config)).toBe(true);
    if (!isRecord(config)) throw new Error('VK platform config has an unexpected shape');
    expect(config.id).toBe('vk');
    expect(typeof config.displayName).toBe('string');
    expect(String(config.displayName)).toMatch(/VK/i);
    expect(config.integration).toBe('production');
    expect(config.base).toBe('./');
    expect(config.sdk).toBe('@vkontakte/vk-bridge@3.1.0 (bundled npm, no CDN)');
    expect(config.cloudSaves).toBe(true);
    expect(config.ads).toBe(true);
    expect(config.purchases).toBe(false);
    expect(config.auth).toBe(true);
    expect(typeof config.notes).toBe('string');
    const forbiddenKeys = Object.keys(config).filter((key) =>
      /secret|token|appid|clientid|password|key/i.test(key),
    );
    expect(forbiddenKeys).toEqual([]);
    expect(JSON.stringify(config)).not.toMatch(/access_token|client_secret|vk_app_id/i);
  });

  it('keeps the official SDK inside src/platform/vk and the Vite platform guard for sibling plugins', () => {
    const srcRoot = resolve(projectRoot, 'src');
    const sourceFiles = listFiles(srcRoot).filter((file) => /\.(?:ts|js|mjs)$/.test(file));
    const sdkImporters = sourceFiles
      .filter((file) => readText(file).includes('@vkontakte/vk-bridge'))
      .map((file) => posix(relative(projectRoot, file)));
    expect(sdkImporters.length).toBeGreaterThanOrEqual(3);
    expect(sdkImporters.every((file) => file.startsWith('src/platform/vk/'))).toBe(true);

    const appEntry = readText(resolve(projectRoot, 'src/app/main.ts'));
    expect(appEntry).toContain("import platform from '@platform';");
    expect(appEntry).not.toContain('@vkontakte/vk-bridge');

    const viteConfig = readText(resolve(projectRoot, 'vite.config.ts'));
    expect(viteConfig).toContain("const isPlaygama = platformId === 'playgama';");
    expect(viteConfig).toMatch(
      /if \(isPlaygama\) \{\s*platformPlugins\.push\(\s*playgamaBridge\(\{ mode: 'local' \}\),\s*playgamaConfigPlugin\(/,
    );
    expect(viteConfig).toContain('plugins: [moduleAuditPlugin, ...platformPlugins]');
    expect(viteConfig).toContain("resolve(projectRoot, 'src/platform', platformId, 'index.ts')");
    expect(viteConfig).not.toContain('@vkontakte');
    expect(viteConfig).not.toContain('isVk');
  });

  it('builds VK cross-platform in-process by setting GAMEKIT_PLATFORM=vk without shell-only syntax', () => {
    const script = readText(resolve(projectRoot, 'scripts/build-vk.mjs'));
    expect(script).toContain("process.env.GAMEKIT_PLATFORM = 'vk';");
    expect(script).toContain("const { build } = await import('vite');");
    expect(script).toContain("resolve(projectRoot, 'dist', 'vk')");
    expect(script).toContain('VK-BRIDGE-LICENSE.txt');
    expect(script).toContain('verifyArtifact()');
    expect(script).not.toMatch(/GAMEKIT_PLATFORM=vk\s+(?:vite|npx|npm)/);
    expect(script).not.toMatch(/\b(?:child_process|execSync|spawnSync)\b/);
    expect(script).not.toMatch(/process\.env\.[A-Z_]*(?:TOKEN|SECRET|PASSWORD)/);
  });

  it('selects the VK ads + optional payments commerce composition via @commerce and keeps the SDK inside src/platform/vk', () => {
    const viteConfig = readText(resolve(projectRoot, 'vite.config.ts'));
    expect(viteConfig).toContain("'@commerce': commercePath");
    expect(viteConfig).toContain("platformId === 'vk'");
    expect(viteConfig).toContain("'commerce-vk.ts'");
    expect(viteConfig).toContain("'commerce-playgama.ts'");
    expect(viteConfig).toContain("'commerce-none.ts'");
    expect(viteConfig).not.toContain('@vkontakte');

    const commerceVk = readText(resolve(projectRoot, 'src/app/commerce-vk.ts'));
    expect(commerceVk).toContain("from '../platform/vk/vk-ads-factory'");
    expect(commerceVk).toContain('createVkAds');
    expect(commerceVk).toContain('createVkPayments');
    expect(commerceVk).toContain('catalogGrants');
    expect(commerceVk).toContain('rewarded_ad');
    expect(commerceVk).toContain('rewarded_crystals');
    expect(commerceVk).toContain('notifyNaturalBreak');
    expect(commerceVk).not.toContain('@vkontakte/vk-bridge');
    expect(commerceVk).not.toContain("from '../platform/vk/vk-ads-adapter'");
    expect(commerceVk).not.toContain('new VkAdsAdapter');
    expect(commerceVk).not.toContain("from '../platform/vk/vk-payments-adapter'");
    expect(commerceVk).not.toContain('new VkPaymentsAdapter');

    const factory = readText(resolve(projectRoot, 'src/platform/vk/vk-ads-factory.ts'));
    expect(factory).toContain("from '@vkontakte/vk-bridge'");
    expect(factory).toContain('new VkAdsAdapter');
    expect(factory).toContain('officialVkAdsBridge');

    const paymentsFactory = readText(resolve(projectRoot, 'src/platform/vk/vk-payments-factory.ts'));
    expect(paymentsFactory).toContain("from '@vkontakte/vk-bridge'");
    expect(paymentsFactory).toContain('new VkPaymentsAdapter');
    expect(paymentsFactory).toContain('officialVkPaymentsBridge');
    const paymentsAdapter = readText(resolve(projectRoot, 'src/platform/vk/vk-payments-adapter.ts'));
    expect(paymentsAdapter).toContain("from '@vkontakte/vk-bridge'");
    expect(paymentsAdapter).toContain("'/vk/payments/catalog'");
    expect(paymentsAdapter).toContain("'/vk/payments/inventory'");
    expect(paymentsAdapter).toContain("'VKWebAppShowOrderBox'");
    expect(paymentsAdapter).toContain('vk-order-');

    const appEntry = readText(resolve(projectRoot, 'src/app/main.ts'));
    const warApp = readText(resolve(projectRoot, 'src/app/WarApp.ts'));
    for (const text of [appEntry, warApp]) {
      expect(text).not.toContain('@vkontakte/vk-bridge');
      expect(text).not.toContain('VkAdsAdapter');
      expect(text).not.toContain('VkPaymentsAdapter');
      expect(text).not.toContain('vk-ads-factory');
      expect(text).not.toContain('vk-payments-factory');
      expect(text).not.toContain('commerce-vk');
    }
    expect(appEntry).toContain("import { createWarCommerce } from '@commerce';");
    expect(appEntry).toContain('commerce: createWarCommerce');

    // Default typecheck (web) alias stays the null stub; Vite selects per platform.
    const tsconfig = readJson(resolve(projectRoot, 'tsconfig.json'));
    expect(isRecord(tsconfig) && isRecord(tsconfig.compilerOptions)).toBe(true);
    if (isRecord(tsconfig) && isRecord(tsconfig.compilerOptions)) {
      const paths = tsconfig.compilerOptions.paths;
      expect(isRecord(paths) && paths['@commerce']).toEqual(['./src/app/commerce-none.ts']);
    }
  });
});

describe('built artifacts', () => {
  it.skipIf(!hasWebDist)('web artifact contains no VK SDK, adapter or runtime markers', () => {
    const files = listFiles(webDist);
    const relativeNames = files.map((file) => posix(relative(webDist, file)));
    expect(relativeNames.filter((name) => /vk-bridge|platform\/vk|vkontakte/i.test(name))).toEqual([]);
    expect(markerOffenders(webDist, files, VK_RUNTIME_MARKERS)).toEqual([]);
    const audit = readAudit(webDist);
    expect(audit.platformId).toBe('web');
    expect(audit.modules.some((id) => id.includes('/platform/vk/'))).toBe(false);
    expect(audit.modules.some((id) => id.includes('@vkontakte/vk-bridge'))).toBe(false);
    expect(audit.modules.some((id) => id.endsWith('/src/platform/web/index.ts'))).toBe(true);
    expect(audit.modules.some((id) => id.endsWith('/src/app/commerce-none.ts'))).toBe(true);
    expect(audit.modules.some((id) => id.includes('/src/app/commerce-vk.ts'))).toBe(false);
    expect(audit.modules.some((id) => id.includes('/src/platform/vk/vk-ads'))).toBe(false);
    expect(audit.modules.some((id) => id.includes('/src/platform/vk/vk-payments'))).toBe(false);
    expect(audit.modules.some((id) => id.includes('/src/app/commerce-controller.ts'))).toBe(false);
  });

  it.skipIf(!hasPlaygamaDist)(
    'playgama app modules contain no VK SDK/adapter; only its vendored runtime keeps its own pre-existing VK strings',
    () => {
      const files = listFiles(playgamaDist);
      const relativeNames = files.map((file) => posix(relative(playgamaDist, file)));
      expect(relativeNames).toContain('playgama-bridge.js');
      expect(
        relativeNames.filter((name) => /platform\/vk|vk-bridge-config|licenses\/VK-BRIDGE/.test(name)),
      ).toEqual([]);

      // The official Playgama runtime is a vendor bundle with its own VK
      // platform code (including VKWebApp* strings and an official unpkg URL).
      // It is neither our VK Bridge SDK nor our adapter. Audit every other file
      // with the full markers and the vendor file for our integration markers.
      const appFiles = files.filter((file) => posix(relative(playgamaDist, file)) !== 'playgama-bridge.js');
      expect(markerOffenders(playgamaDist, appFiles, VK_RUNTIME_MARKERS)).toEqual([]);
      const vendor = readText(resolve(playgamaDist, 'playgama-bridge.js'));
      for (const marker of VK_VENDOR_ONLY_MARKERS) expect(vendor).not.toMatch(marker);

      const audit = readAudit(playgamaDist);
      expect(audit.platformId).toBe('playgama');
      expect(audit.modules.some((id) => id.includes('/platform/vk/'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('@vkontakte/vk-bridge'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('test-double'))).toBe(false);
      expect(audit.modules.some((id) => id.endsWith('/src/platform/playgama/index.ts'))).toBe(true);
    },
  );

  it.skipIf(!hasVkDist)(
    'vk artifact is a relative static build with VK Bridge, its license and no Playgama SDK/config/adapter',
    () => {
      const files = listFiles(vkDist);
      const relativeNames = files.map((file) => posix(relative(vkDist, file)));
      expect(existsSync(resolve(vkDist, 'index.html'))).toBe(true);
      expect(relativeNames.filter((name) => /playgama/i.test(name))).toEqual([]);
      expect(existsSync(resolve(vkDist, 'playgama-bridge-config.json'))).toBe(false);
      expect(existsSync(resolve(vkDist, 'playgama-bridge.js'))).toBe(false);
      const offenders = markerOffenders(vkDist, files, [/playgama/i]);
      expect(offenders).toEqual([]);

      const html = readText(resolve(vkDist, 'index.html'));
      const assetUrls = [...html.matchAll(/\b(?:src|href)=["']([^"']+)["']/gi)].map(
        (match) => match[1] ?? '',
      );
      expect(assetUrls.some((url) => /\.js(?:\?|$)/.test(url))).toBe(true);
      expect(assetUrls.every((url) => url.startsWith('./') || url.startsWith('data:'))).toBe(true);
      expect(html).not.toMatch(/https?:\/\//i);
      expect(relativeNames.some((name) => /^assets\/.*\.js$/.test(name))).toBe(true);
      expect(relativeNames.some((name) => /^assets\/.*\.css$/.test(name))).toBe(true);

      const builtJs = files.filter((file) => file.endsWith('.js'));
      const runtime = builtJs.map((file) => readText(file)).join('\n');
      expect(runtime).toContain('VKWebAppInit');
      expect(runtime).toContain('VKWebAppStorageGet');
      expect(runtime).toContain('VKWebAppStorageSet');
      expect(runtime).toContain('VKWebAppViewHide');
      expect(runtime).toMatch(/not running inside VK|VK Bridge runtime is unavailable/);
      expect(runtime.includes('VKWebAppCheckNativeAds')).toBe(true);
      expect(runtime.includes('VKWebAppShowNativeAds')).toBe(true);
      expect(runtime.includes('rewarded_ad')).toBe(true);
      expect(runtime.includes('Бесплатные кристаллы за просмотр')).toBe(true);
      expect(runtime.includes('/vk/payments/catalog')).toBe(true);
      expect(runtime.includes('/vk/payments/inventory')).toBe(true);
      expect(runtime.includes('VKWebAppShowOrderBox')).toBe(true);
      expect(runtime.includes('vk-order-')).toBe(true);

      const licensePath = resolve(vkDist, 'licenses/VK-BRIDGE-LICENSE.txt');
      expect(existsSync(licensePath)).toBe(true);
      expect(readText(licensePath)).toMatch(/MIT License[\s\S]*V Kontakte/i);

      const audit = readAudit(vkDist);
      expect(audit.platformId).toBe('vk');
      expect(audit.modules.some((id) => id.endsWith('/src/platform/vk/index.ts'))).toBe(true);
      expect(audit.modules.some((id) => id.endsWith('/src/platform/vk/vk-ads-adapter.ts'))).toBe(true);
      expect(audit.modules.some((id) => id.endsWith('/src/platform/vk/vk-ads-factory.ts'))).toBe(true);
      expect(audit.modules.some((id) => id.endsWith('/src/platform/vk/vk-payments-adapter.ts'))).toBe(true);
      expect(audit.modules.some((id) => id.endsWith('/src/platform/vk/vk-payments-factory.ts'))).toBe(true);
      expect(audit.modules.some((id) => id.endsWith('/src/app/commerce-vk.ts'))).toBe(true);
      expect(audit.modules.some((id) => id.endsWith('/src/app/commerce-controller.ts'))).toBe(true);
      expect(audit.modules.some((id) => id.endsWith('/src/app/commerce-none.ts'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('/src/app/commerce-playgama.ts'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('@vkontakte/vk-bridge'))).toBe(true);
      expect(audit.modules.some((id) => id.includes('/platform/playgama/'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('/platform/web/'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('@playgama/bridge'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('test-double') || id.includes('.test.'))).toBe(false);
      expect(audit.modules.some((id) => id.endsWith('/src/app/main.ts'))).toBe(true);
      // VK keeps the own-server online composition and never bundles Playgama online modules.
      expect(audit.modules.some((id) => id.endsWith('/src/app/online-own-server.ts'))).toBe(true);
      expect(audit.modules.some((id) => id.endsWith('/src/app/online-controller.ts'))).toBe(true);
      expect(audit.modules.some((id) => id.includes('playgama-room-session'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('playgama-rating-session'))).toBe(false);
      expect(audit.modules.some((id) => id.endsWith('/src/app/online-playgama.ts'))).toBe(false);
      // Server code must never enter the client VK artifact: only the client
      // adapter/fetcher above is shipped; the order service stays on the server.
      expect(
        audit.modules.some(
          (id) =>
            id.includes('/server/') ||
            id.includes('vk-payments-service') ||
            id.includes('vk-order-repository') ||
            id.includes('vk-payments.ts'),
        ),
      ).toBe(false);
    },
  );

  it.skipIf(!hasAndroidDist)(
    'android artifact contains no VK ads adapter, VK commerce composition or VK Bridge SDK markers',
    () => {
      const files = listFiles(androidDist);
      const relativeNames = files.map((file) => posix(relative(androidDist, file)));
      expect(relativeNames.filter((name) => /vk-bridge|platform\/vk|vkontakte/i.test(name))).toEqual([]);
      expect(markerOffenders(androidDist, files, VK_RUNTIME_MARKERS)).toEqual([]);
      const audit = readAudit(androidDist);
      expect(audit.platformId).toBe('android');
      expect(audit.modules.some((id) => id.includes('/platform/vk/'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('@vkontakte/vk-bridge'))).toBe(false);
      expect(audit.modules.some((id) => id.endsWith('/src/app/commerce-vk.ts'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('vk-ads-'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('vk-payments'))).toBe(false);
      // Android has its own consent-gated ads-only composition and controller,
      // never VK's commerce or Playgama's storefront.
      expect(audit.modules.some((id) => id.endsWith('/src/app/commerce-android.ts'))).toBe(true);
      expect(audit.modules.some((id) => id.endsWith('/src/app/commerce-controller.ts'))).toBe(true);
      expect(audit.modules.some((id) => id.includes('android-ads-adapter'))).toBe(true);
      expect(audit.modules.some((id) => id.endsWith('/src/app/commerce-none.ts'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('/platform/playgama/'))).toBe(false);
    },
  );
});
