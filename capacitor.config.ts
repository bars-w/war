import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Native Capacitor shell for WAR · Сектор 07.
 *
 * `appId` is intentionally provisional: com.sector07.war must be agreed and
 * replaced consistently in the generated Android project before store or
 * partner-account registration. No tokens, ad unit ids or tracker keys live
 * here or in the committed web build.
 */
const config: CapacitorConfig = {
  appId: 'com.sector07.war',
  appName: 'WAR · Сектор 07',
  webDir: 'dist/android',
  loggingBehavior: 'none',
  server: {
    androidScheme: 'https',
    cleartext: false,
  },
};

export default config;
