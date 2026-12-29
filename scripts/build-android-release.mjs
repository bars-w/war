#!/usr/bin/env node
// Release-candidate validation build (TEST-SIGNED, NOT FOR STORE PUBLICATION).
//
// Builds a minified/shrunk release APK + AAB with the local toolchain under
// artifacts/android-toolchain/ and an explicitly supplied release keystore.
// Signing inputs are never hardcoded, printed or generated here; use a local
// ephemeral TEST keystore (see android/README.md) or, for a future store build,
// a production keystore supplied through CI secrets:
//
//   ANDROID_RELEASE_KEYSTORE           absolute path to PKCS12/JKS keystore
//   ANDROID_RELEASE_KEYSTORE_PASSWORD  store password
//   ANDROID_RELEASE_KEY_ALIAS          key alias
//   ANDROID_RELEASE_KEY_PASSWORD       key password
//
// Usage:
//   node scripts/build-android-release.mjs
//
// The debug build script/contract (scripts/build-android-apk.mjs) is unchanged.
// Outputs (gitignored, debug APK is not overwritten):
//   artifacts/android-build/war-release-rc.apk
//   artifacts/android-build/war-release-rc.aab
//
// NOTE: `cap sync` also creates gitignored web copies in
// android/app/src/main/assets/public; remove them before root lint/format
// checks unless those paths are added to the root ignore configs.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const isWindows = process.platform === 'win32';
const toolchainRoot = resolve(
  process.env.WAR_ANDROID_TOOLCHAIN ?? join(projectRoot, 'artifacts/android-toolchain'),
);
const jdkHome = join(toolchainRoot, 'jdk21');
const sdkHome = join(toolchainRoot, 'android-sdk');
const gradleUserHome = join(toolchainRoot, 'gradle-home');
const buildTools = join(sdkHome, 'build-tools', '37.0.0');
const javaBinary = join(jdkHome, 'bin', isWindows ? 'java.exe' : 'java');
const jarsignerBinary = join(jdkHome, 'bin', isWindows ? 'jarsigner.exe' : 'jarsigner');
const gradleWrapperJar = join(projectRoot, 'android', 'gradle', 'wrapper', 'gradle-wrapper.jar');
const apksignerJar = join(buildTools, 'lib', 'apksigner.jar');
const platformJar = join(sdkHome, 'platforms', 'android-37.0', 'android.jar');
const syncScript = join(projectRoot, 'scripts', 'android-sync.mjs');
const releaseApkSource = join(
  projectRoot,
  'android',
  'app',
  'build',
  'outputs',
  'apk',
  'release',
  'app-release.apk',
);
const releaseAabSource = join(
  projectRoot,
  'android',
  'app',
  'build',
  'outputs',
  'bundle',
  'release',
  'app-release.aab',
);
const outputDir = join(projectRoot, 'artifacts', 'android-build');
const apkOutput = join(outputDir, 'war-release-rc.apk');
const aabOutput = join(outputDir, 'war-release-rc.aab');
const SIGNING_VARIABLES = [
  'ANDROID_RELEASE_KEYSTORE',
  'ANDROID_RELEASE_KEYSTORE_PASSWORD',
  'ANDROID_RELEASE_KEY_ALIAS',
  'ANDROID_RELEASE_KEY_PASSWORD',
];

function fail(message) {
  console.error(`[build-android-release] ${message}`);
  process.exit(1);
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

const args = process.argv.slice(2);
if (args.length > 0) {
  fail(`Unknown argument(s): ${args.join(' ')}. Usage: node scripts/build-android-release.mjs`);
}

const missing = SIGNING_VARIABLES.filter((name) => {
  const value = process.env[name];
  return value === undefined || value.trim().length === 0;
});
if (missing.length > 0) {
  fail(
    `Release signing is required; missing environment variable(s): ${missing.join(', ')}. ` +
      'Pass explicit ANDROID_RELEASE_KEYSTORE (absolute path), ANDROID_RELEASE_KEYSTORE_PASSWORD, ' +
      'ANDROID_RELEASE_KEY_ALIAS and ANDROID_RELEASE_KEY_PASSWORD. Never commit the keystore or passwords.',
  );
}

const keystorePath = resolve(projectRoot, process.env.ANDROID_RELEASE_KEYSTORE);
if (!existsSync(keystorePath) || !statSync(keystorePath).isFile()) {
  fail('ANDROID_RELEASE_KEYSTORE does not point to an existing file.');
}
if (!existsSync(javaBinary)) {
  fail(`Local JDK 21 not found at ${jdkHome}. See android/README.md for toolchain setup.`);
}
if (!existsSync(platformJar)) {
  fail(`Android platform 37.0 not found under ${sdkHome}. See android/README.md for SDK setup.`);
}
if (!existsSync(apksignerJar)) {
  fail(`apksigner.jar not found at ${apksignerJar}.`);
}
if (!existsSync(jarsignerBinary)) {
  fail(`jarsigner not found at ${jarsignerBinary}.`);
}

const env = {
  ...process.env,
  ANDROID_RELEASE_KEYSTORE: keystorePath,
  JAVA_HOME: jdkHome,
  ANDROID_HOME: sdkHome,
  ANDROID_SDK_ROOT: sdkHome,
  GRADLE_USER_HOME: gradleUserHome,
  PATH: [join(jdkHome, 'bin'), join(sdkHome, 'platform-tools'), buildTools, process.env.PATH ?? ''].join(
    delimiter,
  ),
};

function run(command, commandArgs, cwd) {
  const result = spawnSync(command, commandArgs, {
    cwd,
    env,
    stdio: 'inherit',
  });
  if (result.error) throw new Error(`${command} could not start: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} exited with code ${result.status ?? 'unknown'}`);
}

function capture(command, commandArgs, cwd, echo = true) {
  const result = spawnSync(command, commandArgs, {
    cwd,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error) throw new Error(`${command} could not start: ${result.error.message}`);
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  if (echo) {
    if (stdout) process.stdout.write(stdout);
    if (stderr) process.stderr.write(stderr);
  }
  return { status: result.status, output: `${stdout}\n${stderr}` };
}

try {
  console.log('[build-android-release] 1/6 sync web assets (npm run android:sync)');
  run(process.execPath, [syncScript], projectRoot);

  console.log('[build-android-release] 2/6 Gradle assembleRelease bundleRelease (R8 + resource shrinking)');
  run(
    javaBinary,
    [
      '-classpath',
      gradleWrapperJar,
      'org.gradle.wrapper.GradleWrapperMain',
      'assembleRelease',
      'bundleRelease',
      '--no-daemon',
      '--console=plain',
    ],
    join(projectRoot, 'android'),
  );
  if (!existsSync(releaseApkSource)) fail(`Release APK was not produced at ${releaseApkSource}`);
  if (!existsSync(releaseAabSource)) fail(`Release AAB was not produced at ${releaseAabSource}`);

  mkdirSync(outputDir, { recursive: true });
  copyFileSync(releaseApkSource, apkOutput);
  copyFileSync(releaseAabSource, aabOutput);

  console.log('[build-android-release] 3/6 apksigner verify (v2 + v3 required)');
  const apkVerify = capture(
    javaBinary,
    [
      '-classpath',
      apksignerJar,
      'com.android.apksigner.ApkSignerTool',
      'verify',
      '--verbose',
      '--print-certs',
      apkOutput,
    ],
    projectRoot,
  );
  if (apkVerify.status !== 0) fail('apksigner verify failed for the release APK.');
  if (!/Verified using v2 scheme \(APK Signature Scheme v2\): true/.test(apkVerify.output)) {
    fail('Release APK is not verified with APK Signature Scheme v2.');
  }
  if (!/Verified using v3 scheme \(APK Signature Scheme v3\): true/.test(apkVerify.output)) {
    fail('Release APK is not verified with APK Signature Scheme v3.');
  }

  console.log('[build-android-release] 4/6 jarsigner verify AAB');
  const aabVerify = capture(jarsignerBinary, ['-verify', aabOutput], projectRoot, false);
  if (aabVerify.status !== 0 || !/jar verified\./.test(aabVerify.output)) {
    if (aabVerify.output.trim().length > 0) process.stderr.write(`${aabVerify.output}\n`);
    fail('jarsigner verify failed for the release AAB.');
  }
  console.log(
    '[build-android-release] AAB: jar verified. (self-signed/expiry warnings expected for an ephemeral test cert; ' +
      'JarInputStream inconsistency notices on AAB are informational)',
  );

  console.log('[build-android-release] 5/6 hashes + sizes');
  console.log(`[build-android-release] APK=${apkOutput}`);
  console.log(`[build-android-release] apk_size_bytes=${statSync(apkOutput).size}`);
  console.log(`[build-android-release] apk_sha256=${sha256(apkOutput)}`);
  console.log(`[build-android-release] AAB=${aabOutput}`);
  console.log(`[build-android-release] aab_size_bytes=${statSync(aabOutput).size}`);
  console.log(`[build-android-release] aab_sha256=${sha256(aabOutput)}`);
  console.log(
    '[build-android-release] 6/6 TEST-SIGNED release-candidate validation build complete. ' +
      'Not for store publication; debug APK was not modified. Not installed/run on a device.',
  );
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
