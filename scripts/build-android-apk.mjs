#!/usr/bin/env node
// Reproducible local debug APK build using the self-contained toolchain under
// artifacts/android-toolchain/ (gitignored):
//   - jdk21/          Eclipse Temurin 21.0.13.1+2 LTS (Windows x64)
//   - android-sdk/    cmdline-tools 24.0, platform android-37.0, build-tools 37.0.0/36.0.0, platform-tools
//   - gradle-home/    GRADLE_USER_HOME (Gradle 9.8.2 wrapper + Maven caches)
//
// Usage:
//   node scripts/build-android-apk.mjs
//   MYTRACKER_API_KEY=<real tracker id> node scripts/build-android-apk.mjs
//
// The script never prints the tracker id. It runs `npm run android:sync`,
// `gradlew assembleDebug`, verifies the debug signature with apksigner and
// copies the APK to artifacts/android-build/war-debug.apk. It does not
// install/run on a device (adb/emulator are not available here).
// NOTE: cap sync also creates gitignored web copies under
// android/app/src/main/assets/public; remove them before running the root
// eslint/prettier checks until those paths are added to their ignore lists.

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
const gradleWrapperJar = join(projectRoot, 'android', 'gradle', 'wrapper', 'gradle-wrapper.jar');
const apksignerJar = join(buildTools, 'lib', 'apksigner.jar');
const sdkManagerCheck = existsSync(join(sdkHome, 'platforms', 'android-37.0', 'android.jar'));
const apkSource = join(projectRoot, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const outputDir = join(projectRoot, 'artifacts', 'android-build');
const apkOutput = join(outputDir, 'war-debug.apk');

function fail(message) {
  console.error(`[build-android-apk] ${message}`);
  process.exit(1);
}

if (!existsSync(javaBinary)) {
  fail(`Local JDK 21 not found at ${jdkHome}. See android/README.md for the toolchain setup.`);
}
if (!sdkManagerCheck) {
  fail(`Android platform 37.0 not found under ${sdkHome}. See android/README.md for the SDK setup.`);
}
if (!existsSync(join(buildTools, 'apksigner.bat')) && !existsSync(join(buildTools, 'apksigner'))) {
  fail(`Android build-tools 37.0.0 not found under ${sdkHome}.`);
}

const env = {
  ...process.env,
  JAVA_HOME: jdkHome,
  ANDROID_HOME: sdkHome,
  ANDROID_SDK_ROOT: sdkHome,
  GRADLE_USER_HOME: gradleUserHome,
  PATH: [join(jdkHome, 'bin'), join(sdkHome, 'platform-tools'), buildTools, process.env.PATH ?? ''].join(
    delimiter,
  ),
};

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
  });
  if (result.error) throw new Error(`${command} could not start: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} exited with code ${result.status ?? 'unknown'}`);
}

try {
  console.log('[build-android-apk] 1/4 npm run android:sync');
  run(process.execPath, [join(projectRoot, 'scripts', 'android-sync.mjs')], projectRoot);

  console.log('[build-android-apk] 2/4 Gradle wrapper assembleDebug');
  run(
    javaBinary,
    [
      '-classpath',
      gradleWrapperJar,
      'org.gradle.wrapper.GradleWrapperMain',
      'assembleDebug',
      '--no-daemon',
      '--console=plain',
    ],
    join(projectRoot, 'android'),
  );
  if (!existsSync(apkSource)) fail(`APK was not produced at ${apkSource}`);

  console.log('[build-android-apk] 3/4 apksigner verify');
  run(
    javaBinary,
    ['-classpath', apksignerJar, 'com.android.apksigner.ApkSignerTool', 'verify', '--verbose', apkSource],
    projectRoot,
  );

  console.log('[build-android-apk] 4/4 copy + hash');
  mkdirSync(outputDir, { recursive: true });
  copyFileSync(apkSource, apkOutput);
  const bytes = readFileSync(apkOutput);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  console.log(`[build-android-apk] APK=${apkOutput}`);
  console.log(`[build-android-apk] size_bytes=${statSync(apkOutput).size}`);
  console.log(`[build-android-apk] sha256=${sha256}`);
  console.log(
    '[build-android-apk] Debug APK built and v2/pass signature check passed; not installed/run on a device.',
  );
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
