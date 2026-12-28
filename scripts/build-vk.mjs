#!/usr/bin/env node
// Cross-platform build entry for the isolated VK Games artifact (dist/vk).
//
//   npm run build:vk
//
// GAMEKIT_PLATFORM is set here (no Unix "VAR=value command" shell syntax),
// then Vite is invoked in-process so the same Node process supplies the
// environment on Windows, macOS and Linux. No app id, token or secret is
// needed at build time or embedded into the artifact.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);

function fail(message) {
  console.error(`[build:vk] ${message}`);
  process.exit(1);
}

if (args.length > 0) {
  fail(`Unknown argument(s): ${args.join(' ')}. npm run build:vk does not accept arguments.`);
}

process.env.GAMEKIT_PLATFORM = 'vk';

const outDir = process.env.GAMEKIT_OUT_DIR
  ? resolve(projectRoot, process.env.GAMEKIT_OUT_DIR)
  : resolve(projectRoot, 'dist', 'vk');
const display = (path) => relative(projectRoot, path).split(sep).join('/');
const textExtensions = new Set(['.html', '.js', '.mjs', '.css', '.json', '.txt']);

function requireFile(path, label) {
  if (!existsSync(path) || !statSync(path).isFile() || statSync(path).size === 0) {
    fail(`Missing or empty ${label}: ${display(path)}`);
  }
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

function verifyArtifact() {
  const indexPath = resolve(outDir, 'index.html');
  const licensePath = resolve(outDir, 'licenses/VK-BRIDGE-LICENSE.txt');
  requireFile(indexPath, 'VK index.html');
  requireFile(licensePath, 'VK Bridge MIT license');

  const html = readFileSync(indexPath, 'utf8');
  const assetUrls = [...html.matchAll(/\b(?:src|href)=["']([^"']+)["']/gi)].map((match) => match[1] ?? '');
  if (!assetUrls.some((url) => /\.js(?:\?|$)/.test(url))) {
    fail('index.html does not reference a built JavaScript module');
  }
  if (assetUrls.some((url) => !url.startsWith('./') && !url.startsWith('data:'))) {
    fail('index.html contains an absolute or external asset URL; dist/vk must use relative paths');
  }
  if (/https?:\/\//i.test(html)) {
    fail('index.html references an external URL; dist/vk must be self-contained');
  }
  const scriptUrls = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map(
    (match) => match[1] ?? '',
  );
  if (scriptUrls.length === 0 || scriptUrls.some((url) => !url.startsWith('./'))) {
    fail('index.html module scripts must use relative ./ paths');
  }

  const files = listFiles(outDir);
  const relativeNames = files.map((file) => posix(relative(outDir, file)));
  for (const forbidden of ['playgama-bridge-config.json', 'playgama-bridge.js']) {
    if (existsSync(resolve(outDir, forbidden))) {
      fail(`dist/vk contains a sibling platform file: ${forbidden}`);
    }
  }
  const playgamaName = relativeNames.find((name) => /playgama/i.test(name));
  if (playgamaName) fail(`dist/vk contains a sibling platform filename: ${playgamaName}`);
  for (const file of files) {
    if (!textExtensions.has(extname(file).toLowerCase())) continue;
    if (/playgama/i.test(readFileSync(file, 'utf8'))) {
      fail(`dist/vk contains a sibling platform marker in ${posix(relative(outDir, file))}`);
    }
  }

  let runtime = '';
  for (const name of relativeNames.filter((item) => /^assets\/.*\.js$/.test(item))) {
    runtime += `\n${readFileSync(resolve(outDir, name), 'utf8')}`;
  }
  if (!runtime) fail('dist/vk/assets contains no JavaScript bundle');
  for (const marker of ['VKWebAppInit', 'VKWebAppStorageGet', 'VKWebAppStorageSet']) {
    if (!runtime.includes(marker)) {
      fail(`dist/vk bundle is missing the official VK Bridge protocol marker ${marker}`);
    }
  }
  if (!relativeNames.some((name) => /^assets\/.*\.css$/.test(name))) {
    fail('dist/vk/assets contains no stylesheet');
  }
  if (!/MIT License[\s\S]*V Kontakte/i.test(readFileSync(licensePath, 'utf8'))) {
    fail('VK Bridge license file has unexpected contents');
  }

  const modulesPath = resolve(outDir, '.vite/gamekit-modules.json');
  requireFile(modulesPath, 'VK module audit');
  let audit;
  try {
    audit = JSON.parse(readFileSync(modulesPath, 'utf8'));
  } catch (error) {
    fail(
      `.vite/gamekit-modules.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!audit || typeof audit !== 'object' || audit.platformId !== 'vk') {
    fail('module audit reports a non-VK platform');
  }
  const modules = (Array.isArray(audit.modules) ? audit.modules : []).map((id) => posix(String(id)));
  if (!modules.some((id) => id.endsWith('/src/platform/vk/index.ts'))) {
    fail('module audit does not include the VK adapter');
  }
  if (!modules.some((id) => id.includes('/node_modules/@vkontakte/vk-bridge/'))) {
    fail('module audit does not include the bundled official @vkontakte/vk-bridge SDK');
  }
  const forbiddenModules = [
    '/src/platform/playgama/',
    '/src/platform/web/',
    '/node_modules/@playgama/bridge/',
    'test-double',
    '.test.',
  ];
  for (const forbidden of forbiddenModules) {
    if (modules.some((id) => id.includes(forbidden))) {
      fail(`module audit includes a forbidden module: ${forbidden}`);
    }
  }
}

try {
  const { build } = await import('vite');
  await build({
    root: projectRoot,
    configFile: resolve(projectRoot, 'vite.config.ts'),
    mode: 'production',
  });
} catch (error) {
  fail(`Vite build failed: ${error instanceof Error ? error.message : String(error)}`);
}

try {
  const sdkLicense = resolve(projectRoot, 'node_modules/@vkontakte/vk-bridge/LICENSE');
  if (!existsSync(sdkLicense) || !statSync(sdkLicense).isFile()) {
    fail('node_modules/@vkontakte/vk-bridge/LICENSE is missing; run npm install first');
  }
  const target = resolve(outDir, 'licenses/VK-BRIDGE-LICENSE.txt');
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(sdkLicense, target);
  verifyArtifact();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

console.log(
  `[build:vk] Built ${display(outDir)}: static relative-path VK Games artifact with bundled official ` +
    '@vkontakte/vk-bridge@3.1.0, VK adapter audit, MIT license and no sibling platform modules verified.',
);
