import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import capacitorConfig from '../../../capacitor.config';

const projectRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const androidDist = resolve(projectRoot, 'dist/android');
const webDist = resolve(projectRoot, 'dist/web');
const vkDist = resolve(projectRoot, 'dist/vk');
const playgamaDist = resolve(projectRoot, 'dist/playgama');
const hasAndroidDist = existsSync(resolve(androidDist, 'index.html'));
const hasWebDist = existsSync(resolve(webDist, 'index.html'));
const hasVkDist = existsSync(resolve(vkDist, 'index.html'));
const hasPlaygamaDist = existsSync(resolve(playgamaDist, 'index.html'));
const TEXT_EXTENSIONS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.txt']);
const VK_SDK_PACKAGE = ['@vkontakte', 'vk-bridge'].join('/');
const PLAYGAMA_SDK_PACKAGE = ['@playgama', 'bridge'].join('/');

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

interface ModuleAudit {
  readonly platformId: string;
  readonly modules: readonly string[];
}

function readAudit(dist: string): ModuleAudit {
  const path = resolve(dist, '.vite/gamekit-modules.json');
  expect(existsSync(path), path).toBe(true);
  const raw = readJson(path);
  expect(isRecord(raw)).toBe(true);
  if (!isRecord(raw) || typeof raw.platformId !== 'string' || !Array.isArray(raw.modules)) {
    throw new Error('Android module audit has an unexpected shape');
  }
  return {
    platformId: raw.platformId,
    modules: raw.modules.map((id) => posix(String(id))),
  };
}

const CAPACITOR_ADAPTER_MARKERS = [
  'AndroidPlatformAdapter',
  'AndroidAdsAdapter',
  'AndroidSyncStorage',
  'AdsConsentStore',
  'commerce-android',
  'Sector07Ads',
  'sector07.ads.consent.v1',
  'loadOfficialAndroidHost',
  '@capacitor/',
  '@capacitor/core',
  '@capacitor/preferences',
  '@capacitor/app',
];

function expectNoCapacitorInArtifact(dist: string, platformId: string): void {
  const audit = readAudit(dist);
  expect(audit.platformId).toBe(platformId);
  expect(audit.modules.some((id) => id.includes('/src/platform/android/'))).toBe(false);
  expect(audit.modules.some((id) => id.includes('node_modules/@capacitor/'))).toBe(false);

  const files = listFiles(dist);
  for (const file of files) {
    const relativePath = posix(relative(dist, file));
    // The official Playgama vendor runtime is a sibling SDK bundle, not our app
    // code. Our own modules and all other platform artifacts are audited.
    if (relativePath === 'playgama-bridge.js') continue;
    if (!TEXT_EXTENSIONS.has(extname(file).toLowerCase())) continue;
    if (relativePath === '.vite/gamekit-modules.json') continue;
    const text = readText(file);
    for (const marker of CAPACITOR_ADAPTER_MARKERS) {
      expect(text.includes(marker), `${relativePath} unexpected marker ${marker}`).toBe(false);
    }
  }
}

describe('Android build configuration contract', () => {
  it('adds only the pinned official Capacitor packages/scripts while preserving existing scripts', () => {
    const pkg: unknown = readJson(resolve(projectRoot, 'package.json'));
    expect(isRecord(pkg)).toBe(true);
    if (
      !isRecord(pkg) ||
      !isRecord(pkg.scripts) ||
      !isRecord(pkg.dependencies) ||
      !isRecord(pkg.devDependencies)
    ) {
      throw new Error('package.json has an unexpected shape');
    }
    expect(pkg.scripts['build:android']).toBe('node scripts/build-android.mjs');
    expect(pkg.scripts['android:sync']).toBe('node scripts/android-sync.mjs');
    // Existing/neighbouring entries must remain intact.
    expect(pkg.scripts.build).toBe('vite build');
    expect(pkg.scripts['build:playgama']).toBe('node scripts/build-playgama.mjs');
    expect(pkg.scripts['build:vk']).toBe('node scripts/build-vk.mjs');
    expect(pkg.scripts.test).toBe('vitest run');

    expect(pkg.dependencies['@capacitor/core']).toBe('9.2.1');
    expect(pkg.dependencies['@capacitor/android']).toBe('9.2.1');
    expect(pkg.dependencies['@capacitor/preferences']).toBe('9.0.3');
    expect(pkg.dependencies['@capacitor/app']).toBe('9.0.3');
    expect(pkg.devDependencies['@capacitor/cli']).toBe('9.2.1');
    expect(pkg.dependencies['@capacitor/cli']).toBeUndefined();
    expect(
      Object.keys(pkg.dependencies).filter((name) => /yandex|mytracker|my\.tracker/i.test(name)),
    ).toEqual([]);
    expect(
      Object.keys(pkg.devDependencies).filter((name) => /yandex|mytracker|my\.tracker/i.test(name)),
    ).toEqual([]);

    const installed = [
      '@capacitor/core',
      '@capacitor/cli',
      '@capacitor/android',
      '@capacitor/preferences',
      '@capacitor/app',
    ].map((name) => {
      const info = readJson(resolve(projectRoot, 'node_modules', name, 'package.json'));
      if (!isRecord(info) || typeof info.version !== 'string') throw new Error(`missing ${name}`);
      return [name, info.version] as const;
    });
    expect(Object.fromEntries(installed)).toEqual({
      '@capacitor/core': '9.2.1',
      '@capacitor/cli': '9.2.1',
      '@capacitor/android': '9.2.1',
      '@capacitor/preferences': '9.0.3',
      '@capacitor/app': '9.0.3',
    });

    const lock: unknown = readJson(resolve(projectRoot, 'package-lock.json'));
    expect(isRecord(lock) && isRecord(lock.packages) && isRecord(lock.packages[''])).toBe(true);
    if (!isRecord(lock) || !isRecord(lock.packages) || !isRecord(lock.packages[''])) {
      throw new Error('package-lock.json has an unexpected shape');
    }
    const root = lock.packages[''];
    expect(isRecord(root.dependencies) && root.dependencies['@capacitor/core']).toBe('9.2.1');
    expect(isRecord(root.devDependencies) && root.devDependencies['@capacitor/cli']).toBe('9.2.1');
    expect(isRecord(lock.packages['node_modules/@capacitor/cli'])).toBe(true);
    const cliLock = lock.packages['node_modules/@capacitor/cli'];
    expect(isRecord(cliLock) && isRecord(cliLock.engines) && cliLock.engines.node).toBe('>=24.0.0');
  });

  it('describes a provisional Android scaffold platform config with ads env metadata and no secret fields', () => {
    const config: unknown = readJson(resolve(projectRoot, 'config/platforms/android.json'));
    expect(isRecord(config)).toBe(true);
    if (!isRecord(config)) throw new Error('Android platform config has an unexpected shape');
    expect(config.id).toBe('android');
    expect(config.integration).toBe('template');
    expect(config.base).toBe('./');
    expect(config.appId).toBe('com.sector07.war');
    expect(config.appIdStatus).toBe('provisional');
    expect(config.ads).toBe(true);
    expect(config.purchases).toBe(false);
    expect(config.auth).toBe(false);
    expect(config.cloudSaves).toBe(false);
    expect(String(config.displayName)).toMatch(/Capacitor 9\.2\.1/);
    expect(String(config.sdk)).toContain('@capacitor/core@9.2.1');
    expect(String(config.sdk)).toContain('com.yandex.android:mobileads:8.8.1');
    expect(String(config.sdk)).toContain('com.my.tracker:mytracker-sdk:3.6.0');
    expect(String(config.notes)).toMatch(/PROVISIONAL/);
    expect(String(config.notes)).toMatch(/replace/i);
    expect(String(config.notes)).toMatch(/not verified|Do not publish/i);
    expect(String(config.notes)).toContain('VITE_ANDROID_REWARDED_AD_UNIT_ID');
    expect(String(config.notes)).toContain('VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID');
    expect(String(config.notes)).toContain('commerce-android.ts');
    expect(String(config.notes)).toContain('Android billing/purchases are not implemented');
    expect(isRecord(config.adsEnv)).toBe(true);
    if (!isRecord(config.adsEnv)) throw new Error('Android adsEnv metadata is missing');
    expect(Object.keys(config.adsEnv).sort()).toEqual([
      'VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID',
      'VITE_ANDROID_REWARDED_AD_UNIT_ID',
    ]);
    for (const description of Object.values(config.adsEnv)) {
      expect(typeof description).toBe('string');
      expect(String(description)).toMatch(/Unset or invalid disables/);
    }
    expect(
      Object.keys(config).filter((key) => /secret|token|password|apikey|clientsecret/i.test(key)),
    ).toEqual([]);
  });

  it('commits a secret-free Capacitor config with relative dist/android and hardened WebView settings', () => {
    const config = readText(resolve(projectRoot, 'capacitor.config.ts'));
    expect(config).toContain("import type { CapacitorConfig } from '@capacitor/cli';");
    expect(config).toMatch(/appId:\s*'com\.sector07\.war'/);
    expect(config).toContain("appName: 'WAR · Сектор 07'");
    expect(config).toMatch(/webDir:\s*'dist\/android'/);
    expect(config).toMatch(/loggingBehavior:\s*'none'/);
    expect(config).toMatch(/androidScheme:\s*'https'/);
    expect(config).toMatch(/cleartext:\s*false/);
    expect(config).not.toMatch(/\burl\s*:/);
    expect(config).not.toMatch(/https?:\/\//);
    expect(config).not.toMatch(/process\.env|import\.meta\.env/);
    expect(config).not.toMatch(/\b(?:apiKey|secret|password|token)\s*:/i);

    expect(capacitorConfig).toMatchObject({
      appId: 'com.sector07.war',
      appName: 'WAR · Сектор 07',
      webDir: 'dist/android',
      loggingBehavior: 'none',
      server: { androidScheme: 'https', cleartext: false },
    });
    expect(Object.keys(capacitorConfig).sort()).toEqual(
      ['appId', 'appName', 'loggingBehavior', 'server', 'webDir'].sort(),
    );
  });

  it('builds and syncs cross-platform from Node scripts without shell-only env syntax', () => {
    const buildScript = readText(resolve(projectRoot, 'scripts/build-android.mjs'));
    expect(buildScript).toContain("process.env.GAMEKIT_PLATFORM = 'android';");
    expect(buildScript).toContain("const { build } = await import('vite');");
    expect(buildScript).toContain("resolve(projectRoot, 'dist', 'android')");
    expect(buildScript).toContain('verifyArtifact(outDir)');
    expect(buildScript).not.toMatch(/GAMEKIT_PLATFORM=android\s+(?:vite|npx|npm)/);
    expect(buildScript).not.toMatch(/\bexecSync\b|\bexecFileSync\b/);

    const syncScript = readText(resolve(projectRoot, 'scripts/android-sync.mjs'));
    expect(syncScript).toContain("from './build-android.mjs'");
    expect(syncScript).toContain('await buildAndroidArtifact()');
    expect(syncScript).toMatch(/spawn\(process\.execPath,\s*\[cliPath,\s*'sync',\s*'android'\]/);
    expect(syncScript).toContain('shell: false');
    expect(syncScript).toContain('node_modules/@capacitor/cli/bin/capacitor');
    expect(syncScript).not.toMatch(/GAMEKIT_PLATFORM=android\s+(?:vite|npx|npm)/);

    const pkg = readJson(resolve(projectRoot, 'package.json'));
    if (!isRecord(pkg) || !isRecord(pkg.scripts)) throw new Error('package.json has an unexpected shape');
    expect(pkg.scripts['build:android']).not.toMatch(/[&|<>]|^[A-Z_]+=/);
    expect(pkg.scripts['android:sync']).not.toMatch(/[&|<>]|^[A-Z_]+=/);

    const apkScript = readText(resolve(projectRoot, 'scripts/build-android-apk.mjs'));
    expect(apkScript).toContain('org.gradle.wrapper.GradleWrapperMain');
    expect(apkScript).toContain("'com.android.apksigner.ApkSignerTool'");
    expect(apkScript).toContain("'artifacts', 'android-build'");
    expect(apkScript).toContain("'war-debug.apk'");
    expect(apkScript).not.toMatch(/\bshell:\s*true\b/);
  });

  it('ships an env-driven release-candidate builder that never hardcodes signing secrets', () => {
    const releaseScriptPath = resolve(projectRoot, 'scripts/build-android-release.mjs');
    expect(existsSync(releaseScriptPath)).toBe(true);
    const releaseScript = readText(releaseScriptPath);
    for (const variable of [
      'ANDROID_RELEASE_KEYSTORE',
      'ANDROID_RELEASE_KEYSTORE_PASSWORD',
      'ANDROID_RELEASE_KEY_ALIAS',
      'ANDROID_RELEASE_KEY_PASSWORD',
    ]) {
      expect(releaseScript).toContain(variable);
    }
    expect(releaseScript).toContain("'assembleRelease'");
    expect(releaseScript).toContain("'bundleRelease'");
    expect(releaseScript).toContain('org.gradle.wrapper.GradleWrapperMain');
    expect(releaseScript).toContain('com.android.apksigner.ApkSignerTool');
    expect(releaseScript).toContain('Verified using v2 scheme');
    expect(releaseScript).toContain('Verified using v3 scheme');
    expect(releaseScript).toContain('jarsignerBinary');
    expect(releaseScript).toContain("'war-release-rc.apk'");
    expect(releaseScript).toContain("'war-release-rc.aab'");
    expect(releaseScript).toContain('Not for store publication');
    expect(releaseScript).not.toMatch(/\bshell:\s*true\b/);
    expect(releaseScript).not.toMatch(
      /\bANDROID_RELEASE_(?:KEYSTORE_PASSWORD|KEY_PASSWORD)\s*[:=]\s*["'][^"']+["']/,
    );
    expect(releaseScript).not.toMatch(/storePassword\s*[:=]\s*["'][^"']+["']/);
    expect(releaseScript).not.toMatch(/\bkeytool\b[\s\S]{0,80}-genkeypair/);
  });
});

describe('generated Android project configuration', () => {
  const androidRoot = resolve(projectRoot, 'android');

  it('is generated by Capacitor with the expected official Android scaffold files', () => {
    for (const file of [
      '.gitignore',
      'build.gradle',
      'settings.gradle',
      'variables.gradle',
      'gradle.properties',
      'gradlew',
      'gradlew.bat',
      'gradle/wrapper/gradle-wrapper.jar',
      'gradle/wrapper/gradle-wrapper.properties',
      'app/build.gradle',
      'app/capacitor.build.gradle',
      'capacitor.settings.gradle',
      'app/src/main/AndroidManifest.xml',
      'app/src/main/java/com/sector07/war/MainActivity.java',
      'app/src/main/java/com/sector07/war/Sector07AdsPlugin.java',
      'app/src/main/res/values/strings.xml',
      'app/src/main/res/values/sdk_placeholders.xml',
    ]) {
      expect(existsSync(resolve(androidRoot, file)), file).toBe(true);
    }
    const variables = readText(resolve(androidRoot, 'variables.gradle'));
    expect(variables).toMatch(/minSdkVersion\s*=\s*26/);
    expect(variables).toMatch(/compileSdkVersion\s*=\s*37/);
    expect(variables).toMatch(/targetSdkVersion\s*=\s*37/);
    const wrapper = readText(resolve(androidRoot, 'gradle/wrapper/gradle-wrapper.properties'));
    expect(wrapper).toContain('gradle-9.8.2-all.zip');
    const rootBuild = readText(resolve(androidRoot, 'build.gradle'));
    expect(rootBuild).toContain("classpath 'com.android.tools.build:gradle:9.4.1'");
    const mainActivity = readText(
      resolve(androidRoot, 'app/src/main/java/com/sector07/war/MainActivity.java'),
    );
    expect(mainActivity).toContain('package com.sector07.war;');
    expect(mainActivity).toContain('public class MainActivity extends BridgeActivity');
    expect(mainActivity).toContain('registerPlugin(Sector07AdsPlugin.class);');
    expect(mainActivity.indexOf('registerPlugin(Sector07AdsPlugin.class);')).toBeLessThan(
      mainActivity.indexOf('super.onCreate(savedInstanceState);'),
    );
  });

  it('declares Yandex Mobile Ads (RSYA) and MyTracker from verified Maven repositories only', () => {
    const rootBuild = readText(resolve(androidRoot, 'build.gradle'));
    expect(rootBuild).toContain('https://ads.maven.yandex.net/');
    expect(rootBuild).toContain('includeGroup("com.yandex.android")');
    expect(rootBuild).toContain('includeGroupAndSubgroups("com.yandex.ads")');
    expect(rootBuild).toContain('google()');
    expect(rootBuild).toContain('mavenCentral()');

    const appBuild = readText(resolve(androidRoot, 'app/build.gradle'));
    expect(appBuild).toContain('namespace = "com.sector07.war"');
    expect(appBuild).toContain('applicationId "com.sector07.war"');
    expect(appBuild).toContain('implementation "com.yandex.android:mobileads:8.8.1"');
    expect(appBuild).toContain('implementation "com.my.tracker:mytracker-sdk:3.6.0"');
    // No explicitly added AppMetrica/Google Ads SDK dependencies: Yandex brings
    // its own transitive dependencies; only the two official SDKs are declared here.
    expect(appBuild).not.toMatch(/^\s*(?:implementation|api)\s+["']io\.appmetrica/m);
    expect(appBuild).not.toMatch(
      /^\s*(?:implementation|api)\s+["']com\.google\.android\.gms:play-services-ads[:"']/m,
    );
    expect(appBuild).not.toMatch(/YANDEX_ADS|MYTRACKER_API_KEY\s*[:=]\s*["'][A-Za-z0-9_-]{8,}/);
    expect(appBuild).toContain('resValues = true');
    expect(appBuild).toContain('System.getenv("MYTRACKER_API_KEY")');
    expect(appBuild).toContain('resValue "string", "mytracker_api_key_injected", myTrackerApiKey');
    expect(appBuild).toContain("apply from: 'capacitor.build.gradle'");
  });

  it('enables R8 + resource shrinking and opt-in env-only release signing without debug fallback', () => {
    const appBuild = readText(resolve(androidRoot, 'app/build.gradle'));
    for (const variable of [
      'ANDROID_RELEASE_KEYSTORE',
      'ANDROID_RELEASE_KEYSTORE_PASSWORD',
      'ANDROID_RELEASE_KEY_ALIAS',
      'ANDROID_RELEASE_KEY_PASSWORD',
    ]) {
      expect(appBuild).toContain(variable);
    }
    expect(appBuild).toContain('System.getenv(name)');
    expect(appBuild).toContain('project.findProperty(name)');
    expect(appBuild).toContain('if (hasReleaseSigning)');
    expect(appBuild).toContain('signingConfig signingConfigs.release');
    expect(appBuild).toMatch(/minifyEnabled true/);
    expect(appBuild).toMatch(/shrinkResources true/);
    expect(appBuild).toContain(
      "proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'",
    );
    expect(appBuild).toContain('enableV2Signing true');
    expect(appBuild).toContain('enableV3Signing true');
    expect(appBuild).toContain('tasks.register("validateReleaseSigning")');
    expect(appBuild).toContain('Refusing to build an unsigned or debug-signed release');
    expect(appBuild).not.toContain('signingConfig signingConfigs.debug');
    expect(appBuild).not.toMatch(/\b(?:storePassword|keyPassword)\s+["'][^"']+["']/);
    expect(appBuild).not.toMatch(/\b(?:storePassword|keyPassword)\s*=\s*["'][^"']+["']/);

    const gradleProperties = readText(resolve(androidRoot, 'gradle.properties'));
    expect(gradleProperties).not.toMatch(
      /ANDROID_RELEASE|KEYSTORE|STORE_PASSWORD|KEY_PASSWORD|storePassword|keyPassword/i,
    );
    const androidIgnore = readText(resolve(androidRoot, '.gitignore'));
    for (const pattern of ['*.jks', '*.keystore', '*.p12', '*.pfx', 'keystore.properties']) {
      expect(androidIgnore).toContain(pattern);
    }
    const rootIgnore = readText(resolve(projectRoot, '.gitignore'));
    expect(rootIgnore).toContain('artifacts/');
  });

  it('keeps Capacitor bridge, plugin reflection, WebView interfaces and SDK entry points under R8', () => {
    const rules = readText(resolve(androidRoot, 'app/proguard-rules.pro'));
    for (const rule of [
      '-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod',
      '-keep class com.sector07.war.** { *; }',
      '-keep class com.getcapacitor.** { *; }',
      '-keep interface com.getcapacitor.** { *; }',
      '@android.webkit.JavascriptInterface <methods>;',
      '-keep @com.getcapacitor.annotation.CapacitorPlugin public class * { *; }',
      '-keep public class * extends com.getcapacitor.Plugin { *; }',
      '-keep @interface com.getcapacitor.annotation.** { *; }',
      '-keep @interface com.getcapacitor.PluginMethod { *; }',
      '@com.getcapacitor.PluginMethod public <methods>;',
      '-keep class com.yandex.mobile.ads.common.YandexAds { *; }',
      '-keep class com.yandex.mobile.ads.rewarded.** { *; }',
      '-keep class com.yandex.mobile.ads.interstitial.** { *; }',
      '-keep class com.yandex.mobile.ads.banner.** { *; }',
      '-keep class com.my.tracker.MyTracker { *; }',
    ]) {
      expect(rules, rule).toContain(rule);
    }
    // R8 must not be disabled or silenced in order to make the release green.
    expect(rules).not.toMatch(/^\s*-dont(?:shrink|obfuscate|optimize)\b|\b-ignorewarnings\b/m);
  });

  it('registers a compiled consent-gated Sector07Ads bridge with placeholder-safe tracker config', () => {
    const plugin = readText(
      resolve(androidRoot, 'app/src/main/java/com/sector07/war/Sector07AdsPlugin.java'),
    );
    expect(plugin).toContain('@CapacitorPlugin(name = "Sector07Ads")');
    expect(plugin).toContain('public class Sector07AdsPlugin extends Plugin');
    for (const method of [
      'public void initialize(PluginCall call)',
      'public void getStatus(PluginCall call)',
      'public void showRewarded(PluginCall call)',
      'public void showInterstitial(PluginCall call)',
      'public void showBanner(PluginCall call)',
      'public void hideBanner(PluginCall call)',
    ]) {
      expect(plugin).toContain(method);
    }
    expect(plugin).toContain('call.getBoolean("consent")');
    expect(plugin).toContain('"consent_required"');
    expect(plugin).toContain('YandexAds.setUserConsent(true)');
    expect(plugin).toContain('YandexAds.setLocationTracking(locationTracking)');
    expect(plugin).toContain('YandexAds.setAgeRestricted(ageRestricted)');
    expect(plugin).toContain('YandexAds.initialize(');
    expect(plugin).toContain('new RewardedAdLoader(activity)');
    expect(plugin).toContain('new InterstitialAdLoader(activity)');
    expect(plugin).toContain('new BannerAdView(activity)');
    expect(plugin).toContain('BannerAdSize.sticky(activity, widthDp)');
    expect(plugin).toContain('MyTracker.initTracker(trackerId, application)');
    expect(plugin).toContain('result.put("completed", rewarded[0])');
    expect(plugin).toContain('PLACEHOLDER_PREFIX = "REPLACE_WITH_"');
    expect(plugin).toContain('resolveTrackerId()');
    expect(plugin).not.toMatch(/\b(?:Log\.|System\.out|printStackTrace)\b/);
    expect(plugin).not.toMatch(/\b(?:localStorage|sessionStorage|indexedDB)\b/);
    expect(plugin).not.toMatch(/AIza[A-Za-z0-9_-]+|[a-f0-9]{32,}/i);
  });

  it('prepares manifest permissions and consent-safe SDK flags without invented secrets', () => {
    const manifest = readText(resolve(androidRoot, 'app/src/main/AndroidManifest.xml'));
    expect(manifest).toContain('xmlns:android="http://schemas.android.com/apk/res/android"');
    expect(manifest).toContain('<uses-permission android:name="android.permission.INTERNET" />');
    expect(manifest).toContain('<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />');
    expect(manifest).toContain('<uses-permission android:name="com.google.android.gms.permission.AD_ID" />');
    expect(manifest).toContain('android:usesCleartextTraffic="false"');
    expect(manifest).toMatch(
      /<meta-data\s+android:name="com\.yandex\.mobile\.ads\.AUTOMATIC_SDK_INITIALIZATION"\s+android:value="false"\s*\/>/,
    );
    // Inspected AAR manifests: neither SDK consumes a manifest appId/API key.
    // Do not add fake meta-data names; the MyTracker key is a runtime argument.
    expect(manifest).not.toMatch(/yandex_ads_app_id|mytracker_api_key|com\.my\.tracker\.API_KEY|YMAd/);
    expect(manifest).not.toMatch(/token|secret|password|AIza[A-Za-z0-9_-]+/i);
    expect(manifest).toContain('android:name=".MainActivity"');
    expect(manifest).not.toMatch(/android:usesCleartextTraffic="true"/);

    const placeholders = readText(resolve(androidRoot, 'app/src/main/res/values/sdk_placeholders.xml'));
    expect(placeholders).toContain(
      '<string name="mytracker_api_key" translatable="false">REPLACE_WITH_MYTRACKER_API_KEY</string>',
    );
    expect(placeholders).not.toMatch(/AIza[A-Za-z0-9_-]+|[a-f0-9]{32,}/i);
    expect(readText(resolve(androidRoot, 'app/src/main/res/values/strings.xml'))).toContain(
      '<string name="app_name">WAR · Сектор 07</string>',
    );
  });
});

describe('Android and sibling artifact isolation', () => {
  it.skipIf(!hasAndroidDist)(
    'dist/android contains the Android adapter, official Capacitor runtime and own-server composition only',
    () => {
      expect(existsSync(resolve(androidDist, 'index.html'))).toBe(true);
      const files = listFiles(androidDist);
      const relativeNames = files.map((file) => posix(relative(androidDist, file)));
      expect(relativeNames.some((name) => /^assets\/.*\.js$/.test(name))).toBe(true);
      expect(relativeNames.some((name) => /^assets\/.*\.css$/.test(name))).toBe(true);
      expect(relativeNames.filter((name) => /playgama|vkontakte|vk-bridge/i.test(name))).toEqual([]);
      expect(existsSync(resolve(androidDist, 'playgama-bridge.js'))).toBe(false);
      expect(existsSync(resolve(androidDist, 'playgama-bridge-config.json'))).toBe(false);

      const html = readText(resolve(androidDist, 'index.html'));
      const assetUrls = [...html.matchAll(/\b(?:src|href)=["']([^"']+)["']/gi)].map(
        (match) => match[1] ?? '',
      );
      expect(assetUrls.some((url) => /\.js(?:\?|$)/.test(url))).toBe(true);
      expect(assetUrls.every((url) => url.startsWith('./') || url.startsWith('data:'))).toBe(true);
      expect(html).not.toMatch(/https?:\/\//i);

      const audit = readAudit(androidDist);
      expect(audit.platformId).toBe('android');
      const required = [
        '/src/platform/android/index.ts',
        '/src/platform/android/errors.ts',
        '/src/platform/android/host.ts',
        '/src/platform/android/storage.ts',
        '/src/platform/android/android-ads-adapter.ts',
        '/src/platform/android/ads-consent.ts',
        '/src/platform/android/sector07-ads-native.ts',
        '/src/app/commerce-android.ts',
        '/src/app/commerce-controller.ts',
        '/src/app/online-own-server.ts',
        '/src/app/online-controller.ts',
        '/node_modules/@capacitor/core/',
        '/node_modules/@capacitor/preferences/',
        '/node_modules/@capacitor/app/',
      ];
      for (const suffix of required) {
        expect(
          audit.modules.some((id) => id.includes(suffix)),
          'missing ' + suffix,
        ).toBe(true);
      }
      const forbidden = [
        '/src/platform/vk/',
        '/src/platform/playgama/',
        '/src/platform/web/',
        '/src/app/online-playgama.ts',
        '/src/app/commerce-none.ts',
        '/src/app/commerce-vk.ts',
        '/src/app/commerce-playgama.ts',
        '/node_modules/' + VK_SDK_PACKAGE + '/',
        '/node_modules/' + PLAYGAMA_SDK_PACKAGE + '/',
        '/node_modules/@capacitor/cli/',
        '/src/features/online/playgama-room-session',
        '/src/features/rating/playgama-rating-session',
        'test-double',
        '.test.',
      ];
      for (const suffix of forbidden) {
        expect(
          audit.modules.some((id) => id.includes(suffix)),
          'unexpected ' + suffix,
        ).toBe(false);
      }
      expect(
        audit.modules.some(
          (id) =>
            id.includes('/node_modules/@capacitor/preferences/dist/esm/web.js') ||
            id.includes('/node_modules/@capacitor/app/dist/esm/web.js'),
        ),
      ).toBe(false);

      let runtime = '';
      for (const file of files) {
        const relativePath = posix(relative(androidDist, file));
        if (!TEXT_EXTENSIONS.has(extname(file).toLowerCase())) continue;
        if (relativePath === '.vite/gamekit-modules.json') continue;
        const text = readText(file);
        expect(/playgama/i.test(text), relativePath + ' contains playgama').toBe(false);
        for (const marker of [
          'VKWebAppInit',
          'VKWebAppStorageGet',
          'VKWebAppStorageSet',
          'VkPlatformAdapter',
          VK_SDK_PACKAGE,
        ]) {
          expect(text.includes(marker), relativePath + ' contains ' + marker).toBe(false);
        }
        if (/^assets\/.*\.js$/.test(relativePath)) runtime += `\n${text}`;
      }
      for (const marker of [
        'Preferences',
        'appStateChange',
        'sector07.career.v14',
        'sector07.online.recovery.v1',
        'sector07.ads.consent.v1',
        'Sector07Ads',
        'Capacitor',
      ]) {
        expect(runtime.includes(marker), 'missing runtime marker ' + marker).toBe(true);
      }
      // Ads are consent-gated in JS and no ad unit id is baked into the repo build.
      expect(runtime).toContain('AndroidAdsAdapter');
      expect(runtime).toContain('AdsConsentStore');
      expect(runtime).toContain('Реклама и аналитика');
      // Official Preferences/App browser fallbacks are replaced with throwing
      // stubs in the Android artifact; our adapter never uses browser storage.
      expect(runtime).not.toMatch(/\blocalStorage\b|\bindexedDB\b/);
      expect(runtime).toContain('Browser Capacitor fallback is excluded from the Android artifact');
    },
  );

  it.skipIf(!hasWebDist)('dist/web contains no Capacitor adapter, runtime or recovery marker', () => {
    expectNoCapacitorInArtifact(webDist, 'web');
    const audit = readAudit(webDist);
    expect(audit.modules.some((id) => id.endsWith('/src/platform/web/index.ts'))).toBe(true);
    expect(audit.modules.some((id) => id.endsWith('/src/app/online-own-server.ts'))).toBe(true);
  });

  it.skipIf(!hasVkDist)('dist/vk contains no Capacitor adapter, runtime or recovery marker', () => {
    expectNoCapacitorInArtifact(vkDist, 'vk');
    const audit = readAudit(vkDist);
    expect(audit.modules.some((id) => id.includes('/node_modules/' + VK_SDK_PACKAGE + '/'))).toBe(true);
    expect(audit.modules.some((id) => id.endsWith('/src/platform/vk/index.ts'))).toBe(true);
  });

  it.skipIf(!hasPlaygamaDist)(
    'dist/playgama contains no Capacitor adapter, runtime or recovery marker',
    () => {
      expectNoCapacitorInArtifact(playgamaDist, 'playgama');
      const audit = readAudit(playgamaDist);
      expect(audit.modules.some((id) => id.endsWith('/src/platform/playgama/index.ts'))).toBe(true);
      expect(audit.modules.some((id) => id.endsWith('/src/app/online-playgama.ts'))).toBe(true);
      expect(existsSync(resolve(playgamaDist, 'playgama-bridge.js'))).toBe(true);
    },
  );
});
