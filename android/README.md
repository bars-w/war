# WAR · Сектор 07 — Android (Capacitor)

Статус: **debug APK и test-signed release-candidate (APK + AAB, R8 + shrinkResources) собраны и проверены офлайн.**
Release-кандидат подписан эфемерным **TEST-ONLY** сертификатом и не предназначен для магазина. На устройстве/
эмуляторе ничего не запускалось (adb/эмулятора нет); реальные РСЯ/MyTracker/биллинг и production-подпись не проверялись.
Это не production-релиз. Решение и ограничения release-среза — в [ADR 0032](../docs/adr/0032-android-release-build.md),
фундамент — в [ADR 0010](../docs/adr/0010-android-capacitor-foundation.md).

## Артефакты (gitignored, `artifacts/`)

| Артефакт | Размер, байт | SHA-256 | Подпись |
| --- | ---: | --- | --- |
| `artifacts/android-build/war-debug.apk` | 78 863 955 | `df2ea44f24dde2c0474c3a5afc5ff6e273d108271bdd70f36ad004ff3a47d644` | v2, `CN=Android Debug` (SHA-256 `6c9459…b5da`) |
| `artifacts/android-build/war-release-rc.apk` | 68 822 234 | `3121b25455fbc96c0354a08e0442cf985fe8a3e8f582eda101b13ff2646d1531` | v2 + v3, TEST-ONLY cert `e21cb44615a0980f0a8fe3b02757e97b6d241725d21a206002ca7109d4ebf69c` |
| `artifacts/android-build/war-release-rc.aab` | 71 633 890 | `ff7b8093bda1e1d5ff220b7204f0fc0cba08f5403707243f3438def968fd2892` | `jarsigner -verify`: `jar verified.`, тот же TEST-ONLY cert |

Package `com.sector07.war` (provisional), versionCode `1`, versionName `1.0`, compileSdk/targetSdk `37`, minSdk `26`,
label `WAR · Сектор 07`. TEST-ONLY сертификат: DN `CN=WAR RC TEST ONLY, OU=NOT FOR PRODUCTION,
O=Sector07 Validation, L=NA, ST=NA, C=NA`, RSA 3072, SHA256withRSA, self-signed, срок 30 дней (до 2027-01-28).
Он лежит только в gitignored `artifacts/android-release/war-release-test-only.keystore` вместе со случайным
паролем в `artifacts/android-release/TEST-ONLY-SIGNING.json` — **не секрет, не production-ключ, не коммитить**.

Debug APK: 851 zip-запись, 9 dex (22 404 068 байт). Release APK: 735 записей, 1 dex (7 875 304 байт) — меньше
debug на **10 041 721 байт (~12.73%)** благодаря R8/resource shrinking. Release AAB: 744 записи,
`base/dex/classes.dex` 7 875 304 байт, `base/manifest/AndroidManifest.xml`, `base/resources.pb`,
`base/assets/public/index.html`.

## Что уже есть

- Официальный Android-проект Capacitor 9.2.1 (`npx cap add android`), AGP 9.4.1, Gradle 9.8.2.
- `src/platform/android/` — изолированный адаптер: `onlineTransport: 'own-server'`, Capacitor Preferences
  (17 ключей, включая `sector07.online.recovery.v1`), `App.appStateChange` + visibility/pagehide,
  честный отказ от fullscreen. В коде адаптера нет `localStorage`/`sessionStorage`/`IndexedDB`;
  browser-fallback официальных Preferences/App заменён throwing-заглушками в Android-артефакте.
- `Sector07AdsPlugin` (`@CapacitorPlugin(name="Sector07Ads")`) зарегистрирован в `MainActivity.onCreate`
  до `super.onCreate`: `initialize` с явным `consent`, `getStatus`, `showRewarded`, `showInterstitial`,
  `showBanner`, `hideBanner`; Yandex Mobile Ads 8.8.1 (`YandexAds.initialize`, `RewardedAdLoader`,
  `InterstitialAdLoader`, `BannerAdView`) и MyTracker 3.6.0 (`MyTracker.initTracker`).
  JS-обёртка/`AdsPort` (`sector07-ads-native.ts`, `android-ads-adapter.ts`) и consent-модуль
  (`ads-consent.ts`) присутствуют в main; release-runtime на устройстве не проверялся.
- `scripts/build-android-apk.mjs` — debug-сборка (контракт сохранён).
- `scripts/build-android-release.mjs` — release-candidate APK+AAB с R8, проверкой подписи и SHA-256.
- `scripts/build-android.mjs` / `scripts/android-sync.mjs` — изолированная web-сборка `dist/android`
  и `cap sync android` без shell-зависимостей.
- Release signing — только из env/локальных Gradle properties; `android/app/proguard-rules.pro` содержит
  additive keep-правила; release buildType: `minifyEnabled true`, `shrinkResources true`.

## Toolchain (gitignored `artifacts/android-toolchain/`)

Системные `JAVA_HOME`/`ANDROID_HOME` не менялись — env задаётся только в командах/скриптах.
Установлено и реально использовано:

- Eclipse Temurin JDK `21.0.13.1+2 LTS` (`jdk21`) — официальный релиз Adoptium, SHA-256 сверен.
- Android cmdline-tools `24.0` (`android-sdk/cmdline-tools/latest`), Platform `android-37.0`,
  Build-Tools `37.0.0` и `36.0.0` (36.0.0 AGP доустановил сам), Platform-Tools `37.0.3`.
- Gradle `9.8.2` + Maven-кэш в `gradle-home` (`GRADLE_USER_HOME`).
- Команды: `android.exe --sdk=<sdk> --no-metrics sdk install platforms/android-37.0`,
  `build-tools/37.0.0`, `platform-tools`; `sdkmanager`/`--licenses` в CLI 24.0 устарели.
- `compileSdk/targetSdk 37`, AGP 9.4.1 и Gradle 9.8.2 работают без понижения.

## Воспроизведение

### Debug (как раньше)

```powershell
node scripts/build-android-apk.mjs
```

### Release-candidate с TEST-ONLY ключом

```powershell
$s = Get-Content artifacts/android-release/TEST-ONLY-SIGNING.json -Raw | ConvertFrom-Json
$env:ANDROID_RELEASE_KEYSTORE = $s.keystore
$env:ANDROID_RELEASE_KEYSTORE_PASSWORD = $s.storePassword
$env:ANDROID_RELEASE_KEY_ALIAS = $s.alias
$env:ANDROID_RELEASE_KEY_PASSWORD = $s.keyPassword
node scripts/build-android-release.mjs
Remove-Item Env:ANDROID_RELEASE_KEYSTORE,Env:ANDROID_RELEASE_KEYSTORE_PASSWORD,Env:ANDROID_RELEASE_KEY_ALIAS,Env:ANDROID_RELEASE_KEY_PASSWORD
```

Скрипт требует все четыре env-переменные, не печатает пароли и не генерирует ключи; шаги: `android:sync` →
`GradleWrapperMain assembleRelease bundleRelease --no-daemon` → `apksigner verify --verbose --print-certs`
(обязательны v2 и v3) → `jarsigner -verify` AAB → копирование в `war-release-rc.apk`/`.aab` → размер/SHA-256.
Без env скрипт завершается кодом 1 с понятным сообщением; прямой `gradlew assembleRelease` без env тоже
падает (`Refusing to build an unsigned or debug-signed release…`). Debug-сборка от release-env не зависит.
При реальном пилоте вместо TEST-ONLY ключа передайте собственный keystore из CI-секретов;
`ANDROID_RELEASE_KEYSTORE` должен быть абсолютным путём. Для инъекции tracker id: `MYTRACKER_API_KEY`.

Эфемерный TEST-ONLY keystore был создан `keytool` из JDK 21 (PKCS12, RSA 3072, SHA256withRSA, alias
`war-rc-test-only`, 30 дней) и не коммитится (`android/.gitignore`: `*.jks`, `*.keystore`, `*.p12`, `*.pfx`,
`keystore.properties`, `signing.properties`; `artifacts/` игнорируется корневым `.gitignore`).

## Release signing и R8

`android/app/build.gradle`:

- `signingConfigs.release` создаётся только если заданы `ANDROID_RELEASE_KEYSTORE`,
  `ANDROID_RELEASE_KEYSTORE_PASSWORD`, `ANDROID_RELEASE_KEY_ALIAS`, `ANDROID_RELEASE_KEY_PASSWORD`
  (сначала env, затем `project.findProperty` — локальные `-P`/untracked Gradle properties).
  Пароли/alias/ключи в репозитории отсутствуют; `android/gradle.properties` их не содержит.
- `release`: `minifyEnabled true`, `shrinkResources true`, `proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'`,
  `signingConfig signingConfigs.release` (v1 off, v2 on, v3 on, v4 off); **никакого debug fallback**.
- Задача `validateReleaseSigning` + hook `taskGraph.whenReady` отказывают `assembleRelease`/`bundleRelease`
  и агрегирующим задачам без полного signing env/существующего keystore; debug-задачи не затрагиваются.
- Первый полный `assembleRelease bundleRelease` — `BUILD SUCCESSFUL` за 2m34s, повторный — 1m06s;
  единственное предупреждение Gradle — deprecated `Configuration.setVisible(boolean)` (внутренний AGP,
  удаление в Gradle 11); R8 missing-class ошибок не было. `proguard-rules.pro` не отключает R8.

`android/app/proguard-rules.pro` (additive к consumer-правилам AAR):

- `com.sector07.war.**`, `com.getcapacitor.**`/интерфейсы, `@android.webkit.JavascriptInterface` методы
  (WebView JS bridge `androidBridge`/DisplayFeatures);
- `@CapacitorPlugin public class *`, `Plugin`-подклассы, `@PluginMethod`/`@com.getcapacitor.annotation.**`,
  callback-аннотации; сохраняются `*Annotation*,Signature,InnerClasses,EnclosingMethod,SourceFile,LineNumberTable`;
- Yandex Mobile Ads 8.8.1: его AAR `proguard.txt` уже делает `keepnames com.yandex.mobile.ads.**`,
  `yads.**`, `-dontwarn`; additive keep для `YandexAds`, `AdRequest`, `rewarded`/`interstitial`/`banner`;
- MyTracker 3.6.0: его AAR уже делает `-keep class com.my.tracker.** { *; }`; additive keep для
  `MyTracker`; `-dontshrink/-dontobfuscate/-dontoptimize/-ignorewarnings` не используются.

## Проверка release-артефактов (29.12.2026)

- `aapt2 dump badging`: package `com.sector07.war`, versionCode 1/versionName 1.0, compileSdk 37, minSdk 26,
  targetSdk 37, label `WAR · Сектор 07`; нет `application-debuggable`; разрешения `INTERNET`,
  `ACCESS_NETWORK_STATE`, `AD_ID`, `BILLING` и др. `BILLING` — транзитивно от MyTracker/Billing 9.2.1.
- `apkanalyzer manifest print`: `android:usesCleartextTraffic="false"`,
  `com.yandex.mobile.ads.AUTOMATIC_SDK_INITIALIZATION` = `false`, `YandexAdsInitializeProvider` присутствует.
- `aapt2 dump resources`: `mytracker_api_key` и `mytracker_api_key_injected` = `REPLACE_WITH_MYTRACKER_API_KEY`
  (реального tracker id в APK нет; `resources.txt` подтверждает, что строки сохранены как reachable).
- `apksigner verify --verbose --print-certs`: `Verifies`; v1 false, **v2 true, v3 true**, v4 false;
  подписант `CN=WAR RC TEST ONLY, OU=NOT FOR PRODUCTION, O=Sector07 Validation, L=NA, ST=NA, C=NA`,
  SHA-256 `e21cb44615a0980f0a8fe3b02757e97b6d241725d21a206002ca7109d4ebf69c` (совпадает с keytool).
- Release DEX (`apkanalyzer dex packages`/`dex code`): `Sector07AdsPlugin` сохранён с аннотацией
  `@CapacitorPlugin(name="Sector07Ads")` и всеми 6 `@PluginMethod` (`initialize`, `getStatus`,
  `showRewarded`, `showInterstitial`, `showBanner`, `hideBanner`); присутствуют `YandexAds`,
  `RewardedAdLoader`, `InterstitialAdLoader`, `BannerAdView`, `MyTracker`, `BridgeActivity`,
  `MessageHandler`, `AppPlugin`, `PreferencesPlugin`. В `usage.txt` эти классы не удалены;
  `mapping.txt`/`seeds.txt`/`configuration.txt` в `android/app/build/outputs/mapping/release/`.
- AAB: `jarsigner -verify` → `jar verified.`; `keytool -printcert -jarfile` показывает тот же TEST-ONLY
  сертификат. Ожидаемые предупреждения: self-signed/invalid chain, истечение <6 мес., отсутствие timestamp,
  информационные JarInputStream inconsistencies AAB. `bundletool` не установлен: AAB не конвертировался
  в APK, не устанавливался и не загружался в магазин.
- Это статические проверки; **release APK/AAB не запускались на устройстве/эмуляторе**. R8-поведение
  плагина/аннотаций в runtime и реклама/MyTracker/биллинг не проверены.

## Секреты, consent и реальные SDK

- **Yandex Mobile Ads 8.8.1:** manifest appId/ключа нет; `applicationId` — идентификатор приложения в РСЯ,
  ad unit id передаются в `showRewarded`/`showInterstitial`/`showBanner` и в репозитории не хранятся.
  Автоинициализация выключена; `initialize({consent: true})` явно выставляет `setUserConsent`,
  `setLocationTracking`, `setAgeRestricted` и вызывает `YandexAds.initialize` на main thread.
  При `consent:false`/отсутствии SDK не инициализируется, реклама отклоняется `consent_required`.
- **MyTracker 3.6.0:** tracker id — runtime-аргумент `initTracker(String, Application)`. В `app/build.gradle`
  env `MYTRACKER_API_KEY` (если задан) генерируется в `resValue mytracker_api_key_injected`; иначе
  `REPLACE_WITH_MYTRACKER_API_KEY`. Плагин читает injected-ресурс, затем `mytracker_api_key`, игнорируя
  `REPLACE_WITH_*`. Реальный ключ не коммитить; финальные APK/AAB собраны без него (плейсхолдер).
  Consent-UI/юридические требования (152-ФЗ/политики/сторы) ещё не закрыты.
- Транзитивно: AppMetrica `8.5.1` (через Yandex Ads, отдельно не подключалась), `billingclient 9.2.1`
  (через MyTracker, отсюда разрешение `BILLING`); собственного биллинга/серверной проверки чеков нет.

## Что осталось до production

1. Production-keystore в защищённом CI/Play App Signing, выбор магазина (Google Play/RuStore), политика
   ротации/хранения ключей; текущий TEST-ONLY сертификат истекает через 30 дней и не для публикации.
2. Runtime-проверка release APK/AAB на реальном устройстве/эмуляторе: запуск WebView, загрузка
   `Sector07AdsPlugin` через reflection, consent-инициализация, rewarded/interstitial/banner,
   `onRewarded`, insets/поворот, MyTracker-сеть, AppMetrica, Capacitor Preferences/App, HTTPS/WSS.
   При необходимости — точечные keep-правила по результатам runtime (сейчас R8-сборка статически зелёная).
3. `bundletool`/internal testing track/Play Console, проверка AAB, data safety, consent-UI и политики,
   реальные ad unit id и tracker id, версии `versionCode/versionName` и финальный `appId`.
4. Биллинг магазина и серверная проверка чеков, идемпотентная выдача; release smoke/нагрузка.
5. Внешний долг: общий `src/ui/hangar/campaign-ui.ts` использует `sessionStorage` для транзиентного флага
   стартового экрана (не в зоне Android, не менялся).

## Проверки среза

- `node scripts/build-android-apk.mjs` — PASS (debug 78 863 955 байт, SHA-256 `df2ea44f…47d644`, v2 debug).
- `node scripts/build-android-release.mjs` с TEST-ONLY env — PASS (APK/AAB, v2+v3, jarsigner; первый прогон 2m34s).
- Скрипт release без env — exit 1 с перечнем отсутствующих переменных; `gradlew assembleRelease` без env — exit 1.
- `npx vitest run src/platform/android` — PASS, **189/189** в 6 файлах; `platform-build.test.ts` — 15 тестов,
  включая новые проверки release-скрипта, signing/env-only, minify/shrink, keep-правил и отсутствия секретов.
- Полный `npx vitest run` — PASS: **154 файла, 2055 тестов**.
- `npx tsc --noEmit` — PASS; `npm run arch:check` — PASS (349 модулей/1426 связей, 0 нарушений);
  `npm run lint` и `npm run format:check` — PASS (после очистки сгенерированных копий).
- Prettier своих JS/TS (`scripts/build-android-release.mjs`, `scripts/build-android-apk.mjs`,
  `src/platform/android/platform-build.test.ts`) — PASS.
- Внешние незакоммиченные изменения UI/JS не трогались; `package.json` не менялся.

## Сгенерированные копии и линтеры

`android:sync`/`build-android-apk.mjs`/`build-android-release.mjs` создают gitignored копии в
`android/app/src/main/assets/public`, `assets/capacitor.*.json`, `res/xml/config.xml`,
`capacitor-cordova-android-plugins/`, а сборка — `android/app/build/` и `android/build/`. Корневые
`eslint.config.js`/`.prettierignore` их пока не исключают: после сборки APK перед `npm run check` копии
удалены в рабочем дереве (toolchain и `artifacts/android-build/`, `artifacts/android-release/` сохранены).
Для повторного `npm run check` после сборки удалите эти каталоги либо добавьте
`android/app/src/main/assets/public/**`, `android/app/src/main/assets/*.json`,
`android/app/src/main/res/xml/config.xml`, `android/capacitor-cordova-android-plugins/**`,
`android/app/build/**`, `android/build/**`, `android/.gradle/**` в ignore.
