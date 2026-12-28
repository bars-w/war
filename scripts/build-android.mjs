#!/usr/bin/env node
// Cross-platform build entry for the isolated Capacitor Android web artifact
// (dist/android). The generated native project lives in android/ and is only
// populated with this output by `npm run android:sync` (or `npx cap sync android`).
//
//   npm run build:android
//
// GAMEKIT_PLATFORM is set here (no Unix "VAR=value command" shell syntax), then
// Vite is invoked in-process so the same Node process supplies the environment
// on Windows, macOS and Linux. No secret, token, ad unit id or tracker key is
// needed at web-build time or embedded into the artifact.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const textExtensions = new Set(['.html', '.js', '.mjs', '.css', '.json', '.txt']);

function display(path) {
  return relative(projectRoot, path).split(sep).join('/');
}

function listFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(fullPath));
    else if (statSync(fullPath).isFile()) files.push(fullPath);
  }
  return files;
}

function posix(path) {
  return path.replace(/\\/g, '/');
}

function requireFile(path, label) {
  if (!existsSync(path) || !statSync(path).isFile() || statSync(path).size === 0) {
    throw new Error(`Missing or empty ${label}: ${display(path)}`);
  }
}

function verifyArtifact(outDir) {
  const indexPath = resolve(outDir, 'index.html');
  requireFile(indexPath, 'Android index.html');

  const html = readFileSync(indexPath, 'utf8');
  const assetUrls = [...html.matchAll(/\b(?:src|href)=["']([^"']+)["']/gi)].map((match) => match[1] ?? '');
  if (!assetUrls.some((url) => /\.js(?:\?|$)/.test(url))) {
    throw new Error('index.html does not reference a built JavaScript module');
  }
  if (assetUrls.some((url) => !url.startsWith('./') && !url.startsWith('data:'))) {
    throw new Error(
      'index.html contains an absolute or external asset URL; dist/android must use relative paths',
    );
  }
  if (/https?:\/\//i.test(html)) {
    throw new Error('index.html references an external URL; dist/android must be self-contained');
  }

  const files = listFiles(outDir);
  const relativeNames = files.map((file) => posix(relative(outDir, file)));
  for (const forbidden of ['playgama-bridge-config.json', 'playgama-bridge.js']) {
    if (existsSync(resolve(outDir, forbidden))) {
      throw new Error(`dist/android contains a sibling platform file: ${forbidden}`);
    }
  }
  const siblingName = relativeNames.find((name) => /playgama|vkontakte|vk-bridge/i.test(name));
  if (siblingName) throw new Error(`dist/android contains a forbidden sibling filename: ${siblingName}`);

  const runtimeFiles = relativeNames.filter((name) => /^assets\/.*\.js$/.test(name));
  if (runtimeFiles.length === 0) throw new Error('dist/android/assets contains no JavaScript bundle');
  if (!relativeNames.some((name) => /^assets\/.*\.css$/.test(name))) {
    throw new Error('dist/android/assets contains no stylesheet');
  }

  // The Capacitor adapter is loaded lazily through the Android-only @platform
  // alias. Its official npm runtime and the own-server online composition must
  // be in the module inventory; sibling SDKs must never be bundled.
  const modulesPath = resolve(outDir, '.vite/gamekit-modules.json');
  requireFile(modulesPath, 'Android module audit');
  let audit;
  try {
    audit = JSON.parse(readFileSync(modulesPath, 'utf8'));
  } catch (error) {
    throw new Error(
      `.vite/gamekit-modules.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!audit || typeof audit !== 'object' || audit.platformId !== 'android') {
    throw new Error('module audit reports a non-Android platform');
  }
  const modules = (Array.isArray(audit.modules) ? audit.modules : []).map((id) => posix(String(id)));
  const requiredModules = [
    '/src/platform/android/index.ts',
    '/src/platform/android/host.ts',
    '/src/platform/android/storage.ts',
    '/src/app/online-own-server.ts',
    '/src/app/online-controller.ts',
    '/node_modules/@capacitor/core/',
    '/node_modules/@capacitor/preferences/',
    '/node_modules/@capacitor/app/',
  ];
  for (const required of requiredModules) {
    if (!modules.some((id) => id.includes(required))) {
      throw new Error(`module audit is missing required Android module: ${required}`);
    }
  }
  const forbiddenModules = [
    '/src/platform/vk/',
    '/src/platform/playgama/',
    '/src/platform/web/',
    '/src/app/online-playgama.ts',
    '/node_modules/@vkontakte/vk-bridge/',
    '/node_modules/@playgama/bridge/',
    '/node_modules/@capacitor/cli/',
    '/src/features/online/playgama-',
    'test-double',
    '.test.',
  ];
  for (const forbidden of forbiddenModules) {
    if (modules.some((id) => id.includes(forbidden))) {
      throw new Error(`module audit includes a forbidden module: ${forbidden}`);
    }
  }
  for (const webFallback of [
    '/node_modules/@capacitor/preferences/dist/esm/web.js',
    '/node_modules/@capacitor/app/dist/esm/web.js',
  ]) {
    if (modules.some((id) => id.includes(webFallback))) {
      throw new Error(`module audit includes a browser-only Capacitor fallback: ${webFallback}`);
    }
  }

  const forbiddenMarkers = [
    'PlaygamaPlatformAdapter',
    'playgama-bridge-config.json',
    '@playgama/bridge',
    'VKWebAppInit',
    'VKWebAppStorageGet',
    'VKWebAppStorageSet',
    'VkPlatformAdapter',
    '@vkontakte/vk-bridge',
  ];
  const offenders = [];
  for (const file of files) {
    const relativePath = posix(relative(outDir, file));
    if (relativePath === '.vite/gamekit-modules.json') continue;
    if (!textExtensions.has(extname(file).toLowerCase())) continue;
    const text = readFileSync(file, 'utf8');
    if (/playgama/i.test(text)) offenders.push(`${relativePath}:playgama`);
    for (const marker of forbiddenMarkers) {
      if (marker !== '@playgama/bridge' && text.includes(marker)) {
        offenders.push(`${relativePath}:${marker}`);
      }
    }
  }
  if (offenders.length > 0) {
    throw new Error(`dist/android contains sibling platform markers: ${offenders.join(', ')}`);
  }

  let runtime = '';
  for (const name of runtimeFiles) runtime += `\n${readFileSync(resolve(outDir, name), 'utf8')}`;
  for (const marker of ['Preferences', 'appStateChange', 'sector07.career.v14', 'Capacitor']) {
    if (!runtime.includes(marker)) {
      throw new Error(`dist/android bundle is missing the Android runtime marker ${marker}`);
    }
  }
  if (/\blocalStorage\b|\bindexedDB\b/.test(runtime)) {
    throw new Error(
      'dist/android bundle contains browser-only storage code; native Capacitor fallbacks must stay excluded',
    );
  }
}

const CAPACITOR_WEB_PLUGIN_ENTRY =
  /[\\/]node_modules[\\/]@capacitor[\\/](?:preferences|app)[\\/]dist[\\/]esm[\\/]index\.js$/;

/**
 * The official Preferences/App packages carry dynamic browser fallbacks; on
 * Android native they are never selected. Replace those `./web` modules with
 * throwing stubs in the Android artifact only, so no browser-storage code can
 * be shipped or accidentally reached even if platform detection were bypassed.
 * Official native plugin registration and all native calls remain untouched.
 */
function androidNativeOnlyCapacitorPlugin() {
  const stubId = '\0war-android-native-only-web-fallback';
  return {
    name: 'war-android-native-only-capacitor-web-stubs',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === './web' && typeof importer === 'string' && CAPACITOR_WEB_PLUGIN_ENTRY.test(importer)) {
        return stubId;
      }
      return null;
    },
    load(id) {
      if (id !== stubId) return null;
      return [
        'class AndroidNativeOnlyWebFallback {',
        "  constructor() { throw new Error('Browser Capacitor fallback is excluded from the Android artifact'); }",
        '}',
        'export class PreferencesWeb extends AndroidNativeOnlyWebFallback {}',
        'export class AppWeb extends AndroidNativeOnlyWebFallback {}',
      ].join('\n');
    },
  };
}

/**
 * Builds the isolated Capacitor web artifact. Throws on build or verification
 * failure; the CLI wrapper below prints a concise error and exits non-zero.
 */
export async function buildAndroidArtifact() {
  process.env.GAMEKIT_PLATFORM = 'android';
  const outDir = process.env.GAMEKIT_OUT_DIR
    ? resolve(projectRoot, process.env.GAMEKIT_OUT_DIR)
    : resolve(projectRoot, 'dist', 'android');

  try {
    const { build } = await import('vite');
    await build({
      root: projectRoot,
      configFile: resolve(projectRoot, 'vite.config.ts'),
      mode: 'production',
      plugins: [androidNativeOnlyCapacitorPlugin()],
    });
  } catch (error) {
    throw new Error(`Vite build failed: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }

  verifyArtifact(outDir);
  return outDir;
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (invokedPath === import.meta.url) {
  const args = process.argv.slice(2);
  if (args.length > 0) {
    console.error(
      `[build:android] Unknown argument(s): ${args.join(' ')}. npm run build:android does not accept arguments.`,
    );
    process.exit(1);
  }
  try {
    const outDir = await buildAndroidArtifact();
    console.log(
      `[build:android] Built ${display(outDir)}: static relative-path Capacitor web artifact with the Android adapter, ` +
        'official Capacitor runtime and own-server online composition; no Playgama/VK SDK or modules verified.',
    );
  } catch (error) {
    console.error(`[build:android] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
