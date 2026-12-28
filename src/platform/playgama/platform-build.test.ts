import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const webDist = resolve(projectRoot, 'dist/web');
const vkDist = resolve(projectRoot, 'dist/vk');
const playgamaDist = resolve(projectRoot, 'dist/playgama');
const hasWebDist = existsSync(resolve(webDist, 'index.html'));
const hasVkDist = existsSync(resolve(vkDist, 'index.html'));
const hasPlaygamaDist = existsSync(resolve(playgamaDist, 'index.html'));
const TEXT_EXTENSIONS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.txt']);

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

describe('Playgama build configuration contract', () => {
  it('exposes only an added build:playgama script and keeps web build/test scripts intact', () => {
    const pkg: unknown = readJson(resolve(projectRoot, 'package.json'));
    expect(isRecord(pkg)).toBe(true);
    if (!isRecord(pkg) || !isRecord(pkg.scripts) || !isRecord(pkg.dependencies)) {
      throw new Error('package.json has an unexpected shape');
    }
    expect(pkg.scripts['build:playgama']).toBe('node scripts/build-playgama.mjs');
    expect(pkg.scripts.build).toBe('vite build');
    expect(pkg.scripts.test).toBe('vitest run');
    expect(pkg.dependencies['@playgama/bridge']).toBe('2.5.3');
  });

  it('registers the official Vite plugin in self-contained local mode only for platformId playgama', () => {
    const viteConfig = readText(resolve(projectRoot, 'vite.config.ts'));
    expect(viteConfig).toContain("import playgamaBridge from '@playgama/bridge/vite';");
    expect(viteConfig).toContain("const isPlaygama = platformId === 'playgama';");
    expect(viteConfig).toMatch(
      /if \(isPlaygama\) \{\s*platformPlugins\.push\(\s*playgamaBridge\(\{ mode: 'local' \}\),\s*playgamaConfigPlugin\(/,
    );
    expect(viteConfig).toContain('plugins: [moduleAuditPlugin, ...platformPlugins]');
    expect(viteConfig).not.toContain("playgamaBridge({ mode: 'cdn' })");
  });

  it('commits only an empty-token config template with the required SaaS and leaderboard ids', () => {
    const template = readJson(resolve(projectRoot, 'config/playgama-bridge-config.json'));
    expect(isRecord(template)).toBe(true);
    if (!isRecord(template) || !isRecord(template.saas) || !isRecord(template.saas.leaderboards)) {
      throw new Error('Playgama Bridge config template has an unexpected shape');
    }
    expect(template.saas.publicToken).toBe('');
    expect(template.saas.leaderboards.platforms).toEqual(['playgama', 'qa_tool']);
    expect(template.leaderboards).toEqual([{ id: 'duel_rating_net' }]);

    const platformConfig: unknown = readJson(resolve(projectRoot, 'config/platforms/playgama.json'));
    expect(isRecord(platformConfig)).toBe(true);
    if (!isRecord(platformConfig)) throw new Error('Platform config has an unexpected shape');
    expect(platformConfig.id).toBe('playgama');
    expect(platformConfig.ads).toBe(true);
    expect(platformConfig.purchases).toBe(true);
  });

  it('composes the platform-specific online driver through the @online alias', () => {
    const viteConfig = readText(resolve(projectRoot, 'vite.config.ts'));
    expect(viteConfig).toContain("'@online': onlinePath");
    expect(viteConfig).toContain("'@commerce': commercePath");
    expect(viteConfig).toContain("isPlaygama ? 'online-playgama.ts' : 'online-own-server.ts'");
    expect(viteConfig).toContain("platformId === 'playgama'");
    expect(viteConfig).toContain("platformId === 'vk'");
    expect(viteConfig).toContain("'commerce-playgama.ts'");
    expect(viteConfig).toContain("'commerce-vk.ts'");
    expect(viteConfig).toContain("'commerce-none.ts'");
    expect(viteConfig).toContain("resolve(projectRoot, 'src/platform', platformId, 'index.ts')");

    const appEntry = readText(resolve(projectRoot, 'src/app/main.ts'));
    expect(appEntry).toContain("import { createWarOnline } from '@online';");
    expect(appEntry).toContain("import { createWarCommerce } from '@commerce';");
    expect(appEntry).toContain('online: createWarOnline');
    expect(appEntry).toContain('commerce: createWarCommerce');
    expect(appEntry).not.toContain('VITE_ONLINE_SERVER_URL');
    expect(appEntry).not.toContain('resolveOnlineRuntime');
    expect(appEntry).not.toContain('online-controller');

    // WarApp depends only on the platform-neutral driver contract.
    const warApp = readText(resolve(projectRoot, 'src/app/WarApp.ts'));
    expect(warApp).toContain("from './online-types'");
    expect(warApp).not.toContain("from './online-controller'");
    expect(warApp).not.toContain('HttpMatchTicketProvider');
    expect(warApp).not.toContain('webSocketTransportFactory');

    const ownServerEntry = readText(resolve(projectRoot, 'src/app/online-own-server.ts'));
    expect(ownServerEntry).toContain("from './online-controller'");
    expect(ownServerEntry).toContain('resolveOnlineServerUrl');
    const playgamaEntry = readText(resolve(projectRoot, 'src/app/online-playgama.ts'));
    expect(playgamaEntry).toContain('PlaygamaMultiplayerAdapter');
    expect(playgamaEntry).toContain('openPlaygamaBridgeRatingSession');
    expect(playgamaEntry).toContain('readRatingLeaderboard');
    expect(playgamaEntry).not.toMatch(/from ['"][^'"]*online-controller/);
    expect(playgamaEntry).not.toContain("from './online-config'");

    const commercePlaygama = readText(resolve(projectRoot, 'src/app/commerce-playgama.ts'));
    expect(commercePlaygama).toContain('createPlaygamaCommerce');
    expect(commercePlaygama).toContain('crystals_80');
    expect(commercePlaygama).toContain('rewarded_crystals');
    expect(commercePlaygama).toContain('paint_polar_night');
    expect(commercePlaygama).not.toContain("from '@playgama/bridge'");
    const commerceNone = readText(resolve(projectRoot, 'src/app/commerce-none.ts'));
    expect(commerceNone).toContain('CreateWarCommerce = () => null');
    expect(commerceNone).not.toContain('playgama');
  });

  it('builds a release only with a token environment variable and never logs it from the script', () => {
    const script = readText(resolve(projectRoot, 'scripts/build-playgama.mjs'));
    expect(script).toContain("process.env.GAMEKIT_PLATFORM = 'playgama';");
    expect(script).toContain('PLAYGAMA_SAAS_PUBLIC_TOKEN');
    expect(script).toContain("args.includes('--release')");
    expect(script).toMatch(/if \(release && token\.length === 0\)/);
    expect(script).toMatch(/console\.error\([\s\S]*Refusing release build/);
    expect(script).not.toMatch(/console\.(?:log|warn|error)\([^)]*\$\{token\}/);
  });
});

describe('built artifacts', () => {
  it.skipIf(!hasWebDist)('web artifact contains no Playgama runtime, config, adapter or SDK modules', () => {
    const files = listFiles(webDist);
    const relativeNames = files.map((file) => posix(relative(webDist, file)));
    expect(relativeNames.filter((name) => /playgama/i.test(name))).toEqual([]);

    const offenders: string[] = [];
    const forbiddenCommerceMarkers = [
      'PlaygamaAdsAdapter',
      'PlaygamaPaymentsAdapter',
      'getCatalog',
      'consumePurchase',
      'isRewardedSupported',
      'rewarded_crystals',
      'crystals_80',
      'crystals_240',
      'crystals_600',
      'paint_polar_night',
      'AUDIO_STATE_CHANGED',
      '@playgama/bridge',
      'commerce-playgama',
      'commerce-controller',
      'VkPaymentsAdapter',
      'vk-payments-adapter',
      'vk-payments-factory',
      'vk/payments/',
      'VKWebAppShowOrderBox',
      'vk-order-',
    ];
    for (const file of files) {
      if (!TEXT_EXTENSIONS.has(extname(file).toLowerCase())) continue;
      const text = readText(file);
      if (/playgama/i.test(text)) offenders.push(posix(relative(webDist, file)) + ':playgama');
      for (const marker of forbiddenCommerceMarkers) {
        if (text.includes(marker)) offenders.push(posix(relative(webDist, file)) + ':' + marker);
      }
    }
    expect(offenders).toEqual([]);

    const modulesPath = resolve(webDist, '.vite/gamekit-modules.json');
    if (existsSync(modulesPath)) {
      const audit = readJson(modulesPath);
      expect(isRecord(audit)).toBe(true);
      if (!isRecord(audit) || !Array.isArray(audit.modules)) {
        throw new Error('Web module audit has an unexpected shape');
      }
      expect(audit.platformId).toBe('web');
      const modules = audit.modules.map((id) => posix(String(id)));
      expect(modules.some((id) => id.includes('/platform/playgama/'))).toBe(false);
      expect(modules.some((id) => id.includes('@playgama/bridge'))).toBe(false);
      expect(modules.some((id) => id.endsWith('/src/platform/web/index.ts'))).toBe(true);
      expect(modules.some((id) => id.endsWith('/src/app/online-own-server.ts'))).toBe(true);
      expect(modules.some((id) => id.endsWith('/src/app/online-controller.ts'))).toBe(true);
      expect(modules.some((id) => id.includes('playgama-room-session'))).toBe(false);
      expect(modules.some((id) => id.includes('playgama-host-match'))).toBe(false);
      expect(modules.some((id) => id.includes('playgama-rating-session'))).toBe(false);
      expect(modules.some((id) => id.includes('/src/platform/playgama/'))).toBe(false);
      expect(modules.some((id) => id.includes('/src/app/commerce-playgama.ts'))).toBe(false);
      expect(modules.some((id) => id.includes('/src/app/commerce-controller.ts'))).toBe(false);
      expect(modules.some((id) => id.includes('/src/platform/playgama/commerce'))).toBe(false);
      expect(modules.some((id) => id.includes('/src/app/commerce-vk.ts'))).toBe(false);
      expect(modules.some((id) => id.includes('vk-payments'))).toBe(false);
    }
  });

  it.skipIf(!hasVkDist)('vk artifact contains no Playgama commerce adapters, SDK markers or modules', () => {
    const files = listFiles(vkDist);
    const forbiddenMarkers = [
      'PlaygamaAdsAdapter',
      'PlaygamaPaymentsAdapter',
      'getCatalog',
      'consumePurchase',
      'isRewardedSupported',
      'crystals_80',
      'crystals_240',
      'crystals_600',
      'paint_polar_night',
      'AUDIO_STATE_CHANGED',
      '@playgama/bridge',
      'commerce-playgama',
    ];
    const offenders: string[] = [];
    for (const file of files) {
      if (!TEXT_EXTENSIONS.has(extname(file).toLowerCase())) continue;
      const text = readText(file);
      if (/playgama/i.test(text)) offenders.push(posix(relative(vkDist, file)) + ':playgama');
      for (const marker of forbiddenMarkers) {
        if (text.includes(marker)) offenders.push(posix(relative(vkDist, file)) + ':' + marker);
      }
    }
    expect(offenders).toEqual([]);
    const modulesPath = resolve(vkDist, '.vite/gamekit-modules.json');
    if (existsSync(modulesPath)) {
      const audit = readJson(modulesPath);
      expect(isRecord(audit)).toBe(true);
      if (!isRecord(audit) || !Array.isArray(audit.modules)) {
        throw new Error('VK module audit has an unexpected shape');
      }
      const modules = audit.modules.map((id) => posix(String(id)));
      for (const forbidden of [
        '/src/app/commerce-playgama.ts',
        '/src/platform/playgama/',
        '/node_modules/@playgama/bridge/',
      ]) {
        expect(modules.some((id) => id.includes(forbidden))).toBe(false);
      }
    }
  });

  it.skipIf(!hasPlaygamaDist)(
    'playgama artifact uses the Bridge multiplayer/rating composition and contains no own-server modules or markers',
    () => {
      const files = listFiles(playgamaDist);
      const textFiles = files.filter(
        (file) =>
          TEXT_EXTENSIONS.has(extname(file).toLowerCase()) &&
          posix(relative(playgamaDist, file)) !== 'playgama-bridge.js',
      );
      const forbiddenMarkers = [
        '/matches/tickets',
        'POST /matches/tickets',
        'WebSocketTransport',
        'webSocketTransportFactory',
        'HttpMatchTicketProvider',
        'sector07.online.recovery.v1',
        'resolveOnlineServerUrl',
        'resolveOnlineRuntime',
        'VITE_ONLINE_SERVER_URL',
        'VkAdsAdapter',
        'VKWebAppCheckNativeAds',
        'VKWebAppShowNativeAds',
        'commerce-vk',
        'vk-ads-factory',
        'VkPaymentsAdapter',
        'vk-payments-adapter',
        'vk-payments-factory',
        'vk/payments/',
        'vk-order-',
      ];
      const offenders: string[] = [];
      for (const file of textFiles) {
        const text = readText(file);
        for (const marker of forbiddenMarkers) {
          if (text.includes(marker)) {
            offenders.push(posix(relative(playgamaDist, file)) + ':' + marker);
          }
        }
      }
      expect(offenders).toEqual([]);

      const modulesPath = resolve(playgamaDist, '.vite/gamekit-modules.json');
      expect(existsSync(modulesPath)).toBe(true);
      const audit = readJson(modulesPath);
      expect(isRecord(audit)).toBe(true);
      if (!isRecord(audit) || !Array.isArray(audit.modules)) {
        throw new Error('Playgama module audit has an unexpected shape');
      }
      expect(audit.platformId).toBe('playgama');
      const modules = audit.modules.map((id) => posix(String(id)));
      const required = [
        '/src/app/online-playgama.ts',
        '/src/app/playgama-online-driver.ts',
        '/src/features/online/playgama-room-session.ts',
        '/src/features/online/playgama-host-match.ts',
        '/src/features/online/playgama-multiplayer-port.ts',
        '/src/features/online/playgama-room-protocol.ts',
        '/src/platform/playgama/multiplayer-adapter.ts',
        '/src/platform/playgama/playgama-bridge-rating-adapter.ts',
        '/src/features/rating/playgama-rating-session.ts',
        '/src/app/commerce-playgama.ts',
        '/src/app/commerce-controller.ts',
        '/src/platform/playgama/commerce-factory.ts',
        '/src/platform/playgama/playgama-ads-adapter.ts',
        '/src/platform/playgama/playgama-payments-adapter.ts',
        '/src/features/monetization/entitlements.ts',
        '/src/features/monetization/commerce-config.ts',
        '/src/features/monetization/cosmetics.ts',
        '/src/ui/hangar/commerce-ui.ts',
      ];
      for (const suffix of required) {
        expect(
          modules.some((id) => id.endsWith(suffix)),
          'missing Playgama module: ' + suffix,
        ).toBe(true);
      }
      const forbidden = [
        '/src/app/online-controller.ts',
        '/src/app/online-own-server.ts',
        '/src/app/online-config.ts',
        '/src/app/commerce-none.ts',
        '/src/app/commerce-vk.ts',
        '/src/platform/online/',
        '/src/features/online/online-match-client.ts',
        '/src/features/online/tickets.ts',
        '/src/features/online/auth-client.ts',
        '/src/features/online/auth-session.ts',
        '/src/features/online/transport.ts',
        '/src/platform/vk/',
      ];
      for (const suffix of forbidden) {
        expect(
          modules.some((id) => id.endsWith(suffix) || id.includes(suffix)),
          'forbidden own-server module: ' + suffix,
        ).toBe(false);
      }

      const appTexts = textFiles
        .filter((file) => extname(file).toLowerCase() === '.js')
        .map((file) => readText(file))
        .join('\n');
      for (const marker of [
        'rewarded_crystals',
        'crystals_80',
        'crystals_240',
        'crystals_600',
        'paint_polar_night',
        'AUDIO_STATE_CHANGED',
        'audioState',
      ]) {
        expect(appTexts, 'missing Playgama commerce marker: ' + marker).toContain(marker);
      }
    },
  );

  it.skipIf(!hasPlaygamaDist)(
    'playgama artifact ships index.html, local Bridge runtime and generated config in its root',
    () => {
      const indexPath = resolve(playgamaDist, 'index.html');
      const runtimePath = resolve(playgamaDist, 'playgama-bridge.js');
      const configPath = resolve(playgamaDist, 'playgama-bridge-config.json');
      expect(existsSync(indexPath)).toBe(true);
      expect(existsSync(runtimePath)).toBe(true);
      expect(existsSync(configPath)).toBe(true);
      expect(statSync(runtimePath).size).toBeGreaterThan(100_000);
      expect(existsSync(resolve(playgamaDist, 'licenses/PLAYGAMA-BRIDGE-LICENSE.txt'))).toBe(true);

      const html = readText(indexPath);
      expect(html).toMatch(/<script\b[^>]*\bsrc=["']\.\/playgama-bridge\.js["'][^>]*><\/script>/i);
      expect(html).not.toMatch(/https?:\/\/bridge\.playgama\.com/i);
      const scriptSources = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map(
        (match) => match[1] ?? '',
      );
      expect(scriptSources.length).toBeGreaterThan(0);
      expect(scriptSources.every((source) => source.startsWith('./'))).toBe(true);
      const runtimeIndex = html.search(/playgama-bridge\.js/i);
      const moduleIndex = html.search(/<script\b[^>]*\btype=["']module["']/i);
      expect(runtimeIndex).toBeGreaterThanOrEqual(0);
      expect(moduleIndex).toBeGreaterThan(runtimeIndex);

      const runtime = readText(runtimePath);
      expect(runtime).toContain('PlaygamaBridge');
      expect(runtime).toContain('game_ready');

      const config = readJson(configPath);
      expect(isRecord(config)).toBe(true);
      if (!isRecord(config) || !isRecord(config.saas) || !isRecord(config.saas.leaderboards)) {
        throw new Error('Generated Playgama Bridge config has an unexpected shape');
      }
      expect(typeof config.saas.publicToken).toBe('string');
      expect(config.saas.leaderboards.platforms).toEqual(['playgama', 'qa_tool']);
      expect(config.leaderboards).toEqual([{ id: 'duel_rating_net' }]);

      const modulesPath = resolve(playgamaDist, '.vite/gamekit-modules.json');
      if (existsSync(modulesPath)) {
        const audit = readJson(modulesPath);
        expect(isRecord(audit)).toBe(true);
        if (!isRecord(audit) || !Array.isArray(audit.modules)) {
          throw new Error('Playgama module audit has an unexpected shape');
        }
        expect(audit.platformId).toBe('playgama');
        const modules = audit.modules.map((id) => posix(String(id)));
        expect(modules.some((id) => id.endsWith('/src/platform/playgama/index.ts'))).toBe(true);
        expect(modules.some((id) => id.includes('/platform/web/'))).toBe(false);
      }
    },
  );
});
