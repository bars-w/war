import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const webDist = resolve(projectRoot, 'dist/web');
const playgamaDist = resolve(projectRoot, 'dist/playgama');
const vkDist = resolve(projectRoot, 'dist/vk');
const hasWebDist = existsSync(resolve(webDist, 'index.html'));
const hasPlaygamaDist = existsSync(resolve(playgamaDist, 'index.html'));
const hasVkDist = existsSync(resolve(vkDist, 'index.html'));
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
  /\bs07_(?:c2Vj[A-Za-z0-9_-]*|[A-Za-z0-9_-]{8,})/,
  /\bs07(?:s1|m1|c1):/,
];

const VK_VENDOR_ONLY_MARKERS: readonly RegExp[] = [
  /VkPlatformAdapter|VkSyncStorage/,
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
    expect(config.ads).toBe(false);
    expect(config.purchases).toBe(false);
    expect(config.auth).toBe(false);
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

      const licensePath = resolve(vkDist, 'licenses/VK-BRIDGE-LICENSE.txt');
      expect(existsSync(licensePath)).toBe(true);
      expect(readText(licensePath)).toMatch(/MIT License[\s\S]*V Kontakte/i);

      const audit = readAudit(vkDist);
      expect(audit.platformId).toBe('vk');
      expect(audit.modules.some((id) => id.endsWith('/src/platform/vk/index.ts'))).toBe(true);
      expect(audit.modules.some((id) => id.includes('@vkontakte/vk-bridge'))).toBe(true);
      expect(audit.modules.some((id) => id.includes('/platform/playgama/'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('/platform/web/'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('@playgama/bridge'))).toBe(false);
      expect(audit.modules.some((id) => id.includes('test-double') || id.includes('.test.'))).toBe(false);
      expect(audit.modules.some((id) => id.endsWith('/src/app/main.ts'))).toBe(true);
    },
  );
});
