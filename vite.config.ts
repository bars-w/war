import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import playgamaBridge from '@playgama/bridge/vite';
import { defineConfig, type Plugin } from 'vite';

/**
 * Build-time platform selection. Only the selected adapter is aliased into
 * the bundle; no SDK is loaded at runtime by guesswork. `GAMEKIT_OUT_DIR`
 * and `GAMEKIT_PORT` are optional overrides used by tooling and QA scripts.
 */
const projectRoot = import.meta.dirname;
const platformId = process.env.GAMEKIT_PLATFORM ?? 'web';
const isPlaygama = platformId === 'playgama';

if (!/^[a-z][a-z0-9-]*$/.test(platformId)) {
  throw new Error(`Invalid platform id: ${platformId}`);
}

const adapterPath = resolve(projectRoot, 'src/platform', platformId, 'index.ts');
// Platform composition: Playgama uses its Bridge-only online driver; web/VK
// keep the own-server controller, guest auth, tickets and WebSocket transport.
const onlinePath = resolve(
  projectRoot,
  'src/app',
  isPlaygama ? 'online-playgama.ts' : 'online-own-server.ts',
);
// Platform commerce composition: Playgama bundles its storefront/ads/payments
// adapters, VK bundles the ads-only runtime (VK Bridge ads, no VK Payments),
// Android bundles the consent-gated ads-only runtime over the native
// Sector07Ads plugin, and every other platform (web, ...) resolves a null stub.
// Only the selected composition and its platform factory enter the artifact.
const commerceFile =
  platformId === 'playgama'
    ? 'commerce-playgama.ts'
    : platformId === 'vk'
      ? 'commerce-vk.ts'
      : platformId === 'android'
        ? 'commerce-android.ts'
        : 'commerce-none.ts';
const commercePath = resolve(projectRoot, 'src/app', commerceFile);
const configPath = resolve(projectRoot, 'config/platforms', `${platformId}.json`);
if (!existsSync(adapterPath)) throw new Error(`Platform adapter not found: ${adapterPath}`);
if (!existsSync(configPath)) throw new Error(`Platform config not found: ${configPath}`);

const platformConfig: unknown = JSON.parse(readFileSync(configPath, 'utf8'));
const outDir = process.env.GAMEKIT_OUT_DIR ?? resolve(projectRoot, 'dist', platformId);
const testSurface = process.env.GAMEKIT_TEST === '1';
const previewPort = Number(process.env.GAMEKIT_PORT ?? 4173);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Builds the Playgama Bridge config emitted next to index.html. The committed
 * template has an empty token; it is filled only from the build environment.
 * A release build refuses to continue without PLAYGAMA_SAAS_PUBLIC_TOKEN.
 */
function readPlaygamaBridgeConfig(): Record<string, unknown> {
  const templatePath = resolve(projectRoot, 'config/playgama-bridge-config.json');
  if (!existsSync(templatePath)) {
    throw new Error(`Playgama Bridge config template not found: ${templatePath}`);
  }
  const parsed: unknown = JSON.parse(readFileSync(templatePath, 'utf8'));
  if (!isRecord(parsed) || !isRecord(parsed.saas)) {
    throw new Error(`Playgama Bridge config template is invalid: ${templatePath}`);
  }
  const token = process.env.PLAYGAMA_SAAS_PUBLIC_TOKEN?.trim() ?? '';
  if (process.env.GAMEKIT_PLAYAGAMA_RELEASE === '1' && token.length === 0) {
    throw new Error(
      'Playgama release build requires PLAYGAMA_SAAS_PUBLIC_TOKEN (Bridge SaaS public token). Run npm run build:playgama -- --release with the token set.',
    );
  }
  return {
    ...parsed,
    saas: { ...parsed.saas, publicToken: token },
  };
}

/**
 * Emits playgama-bridge-config.json at the root of the Playgama artifact and
 * serves the same generated file in dev. Never enabled for other platforms.
 */
function playgamaConfigPlugin(config: Record<string, unknown>): Plugin {
  const source = JSON.stringify(config, null, 2) + '\n';
  return {
    name: 'gamekit-playgama-config',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'playgama-bridge-config.json',
        source,
      });
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if ((request.url ?? '').split('?')[0] !== '/playgama-bridge-config.json') {
          next();
          return;
        }
        response.setHeader('Content-Type', 'application/json; charset=utf-8');
        response.end(source);
      });
    },
  };
}

/**
 * Rollup/Vite 8 `manifest.json` only lists chunks. The GameKit CLI also audits
 * which source modules entered the bundle (for build-time adapter isolation),
 * so emit a small sorted module inventory next to the build output.
 */
const moduleAuditPlugin: Plugin = {
  name: 'gamekit-module-audit',
  apply: 'build',
  generateBundle(_options, bundle) {
    const modules: string[] = [];
    for (const item of Object.values(bundle)) {
      if (item && item.type === 'chunk' && item.modules) modules.push(...Object.keys(item.modules));
    }
    this.emitFile({
      type: 'asset',
      fileName: '.vite/gamekit-modules.json',
      source: JSON.stringify({ platformId, modules: [...new Set(modules)].sort() }, null, 2),
    });
  },
};

/**
 * Platform-only build plugins. Web keeps its exact plugin list and never ships
 * Playgama runtime, config or SDK modules.
 */
const platformPlugins: Plugin[] = [];
if (isPlaygama) {
  platformPlugins.push(playgamaBridge({ mode: 'local' }), playgamaConfigPlugin(readPlaygamaBridgeConfig()));
}

export default defineConfig({
  root: projectRoot,
  base: './',
  plugins: [moduleAuditPlugin, ...platformPlugins],
  resolve: {
    alias: {
      '@platform': adapterPath,
      '@online': onlinePath,
      '@commerce': commercePath,
    },
  },
  define: {
    __GAMEKIT_PLATFORM_ID__: JSON.stringify(platformId),
    __GAMEKIT_PLATFORM_CONFIG__: JSON.stringify(platformConfig),
    __GAMEKIT_TEST__: JSON.stringify(testSurface),
  },
  server: {
    host: '127.0.0.1',
    port: 4174,
    strictPort: true,
    watch: {
      // Art sources and generated QA artifacts are never browser modules.
      ignored: [
        '**/art/**',
        '**/artifacts/**',
        '**/dist/**',
        '**/playwright-report/**',
        '**/test-results/**',
      ],
    },
  },
  preview: {
    host: '127.0.0.1',
    port: previewPort,
    strictPort: true,
  },
  build: {
    outDir,
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three';
          return undefined;
        },
      },
    },
  },
});
