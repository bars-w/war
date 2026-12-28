#!/usr/bin/env node
// Cross-platform build entry for the isolated, self-contained Playgama artifact.
//
//   npm run build:playgama                 -> preview/local build (empty token allowed)
//   npm run build:playgama -- --release    -> release build (token is mandatory)
//
// GAMEKIT_PLATFORM is set here (no Unix "VAR=value command" shell syntax), then
// Vite is invoked in-process so the same Node process supplies the environment
// on Windows, macOS and Linux. PLAYGAMA_SAAS_PUBLIC_TOKEN is never printed.

import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = [...new Set(process.argv.slice(2))];
const allowedArgs = new Set(['--release']);
const unknownArgs = args.filter((arg) => !allowedArgs.has(arg));
if (unknownArgs.length > 0) {
  console.error(`[build:playgama] Unknown argument(s): ${unknownArgs.join(' ')}. Supported: --release`);
  process.exit(1);
}
const release = args.includes('--release');
const token = (process.env.PLAYGAMA_SAAS_PUBLIC_TOKEN ?? '').trim();

if (release && token.length === 0) {
  console.error(
    '[build:playgama] Refusing release build: PLAYGAMA_SAAS_PUBLIC_TOKEN is not set or empty. ' +
      'Set the Bridge SaaS public token from the Playgama developer dashboard in the build environment. ' +
      'It is injected into playgama-bridge-config.json and never logged. ' +
      'For a tokenless local preview run: npm run build:playgama',
  );
  process.exit(1);
}
if (!release && token.length === 0) {
  console.warn(
    '[build:playgama] PLAYGAMA_SAAS_PUBLIC_TOKEN is not set: building a PREVIEW artifact with an empty ' +
      'saas.publicToken. The game runs for local viewing, but Playgama SaaS leaderboards and rating ' +
      'publication stay disabled. Release command: npm run build:playgama -- --release (token required).',
  );
}

process.env.GAMEKIT_PLATFORM = 'playgama';
process.env.GAMEKIT_PLAYAGAMA_RELEASE = release ? '1' : '0';

const outDir = process.env.GAMEKIT_OUT_DIR
  ? resolve(projectRoot, process.env.GAMEKIT_OUT_DIR)
  : resolve(projectRoot, 'dist', 'playgama');
const display = (path) => relative(projectRoot, path).split(sep).join('/');

function fail(message) {
  console.error(`[build:playgama] ${message}`);
  process.exit(1);
}

function requireFile(path, label) {
  if (!existsSync(path) || !statSync(path).isFile() || statSync(path).size === 0) {
    fail(`Missing or empty ${label}: ${display(path)}`);
  }
}

function verifyArtifact() {
  const indexPath = resolve(outDir, 'index.html');
  const sdkPath = resolve(outDir, 'playgama-bridge.js');
  const configPath = resolve(outDir, 'playgama-bridge-config.json');
  requireFile(indexPath, 'Playgama index.html');
  requireFile(sdkPath, 'local playgama-bridge.js runtime');
  requireFile(configPath, 'playgama-bridge-config.json');

  const html = readFileSync(indexPath, 'utf8');
  if (!/<script\b[^>]*\bsrc=["']\.\/playgama-bridge\.js["'][^>]*><\/script>/i.test(html)) {
    fail('index.html does not load the local ./playgama-bridge.js runtime');
  }
  if (/https?:\/\/bridge\.playgama\.com/i.test(html)) {
    fail('index.html references the external Playgama CDN; the artifact must be self-contained');
  }
  const bridgeIndex = html.search(/playgama-bridge\.js/i);
  const moduleIndex = html.search(/<script\b[^>]*\btype=["']module["']/i);
  if (bridgeIndex === -1 || moduleIndex === -1 || bridgeIndex > moduleIndex) {
    fail('the local Bridge runtime must be included before the game module script');
  }

  let config;
  try {
    config = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (error) {
    fail(
      `playgama-bridge-config.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!config || typeof config !== 'object' || !config.saas || typeof config.saas !== 'object') {
    fail('playgama-bridge-config.json has no saas object');
  }
  if (config.saas.publicToken !== token) {
    fail('playgama-bridge-config.json does not contain the expected saas.publicToken (value not logged)');
  }
  if (release && (typeof config.saas.publicToken !== 'string' || config.saas.publicToken.length === 0)) {
    fail('release artifact has an empty saas.publicToken');
  }
  const platforms = config.saas.leaderboards?.platforms;
  if (
    !Array.isArray(platforms) ||
    platforms.length !== 2 ||
    platforms[0] !== 'playgama' ||
    platforms[1] !== 'qa_tool'
  ) {
    fail('saas.leaderboards.platforms must be ["playgama", "qa_tool"]');
  }
  const leaderboards = config.leaderboards;
  if (
    !Array.isArray(leaderboards) ||
    leaderboards.length !== 1 ||
    leaderboards[0]?.id !== 'duel_rating_net'
  ) {
    fail('leaderboards must declare exactly [{ "id": "duel_rating_net" }]');
  }
  const modulesPath = resolve(outDir, '.vite/gamekit-modules.json');
  if (existsSync(modulesPath)) {
    const audit = JSON.parse(readFileSync(modulesPath, 'utf8'));
    if (audit.platformId !== 'playgama') {
      fail('module audit reports a non-Playgama platform');
    }
    const modules = Array.isArray(audit.modules) ? audit.modules : [];
    const hasPlaygamaAdapter = modules.some((id) =>
      String(id).replace(/\\/g, '/').endsWith('/src/platform/playgama/index.ts'),
    );
    if (!hasPlaygamaAdapter) fail('module audit does not include the Playgama adapter');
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
  const sdkLicense = resolve(projectRoot, 'node_modules/@playgama/bridge/LICENSE');
  if (existsSync(sdkLicense)) {
    const target = resolve(outDir, 'licenses/PLAYGAMA-BRIDGE-LICENSE.txt');
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(sdkLicense, target);
  }
  verifyArtifact();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

console.log(
  `[build:playgama] Built ${display(outDir)} (${release ? 'release' : 'preview'}; ` +
    `saas.publicToken ${token.length > 0 ? 'injected from PLAYGAMA_SAAS_PUBLIC_TOKEN, not logged' : 'empty, SaaS disabled'}; ` +
    'local playgama-bridge.js and playgama-bridge-config.json verified).',
);
