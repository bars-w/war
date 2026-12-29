# ADR 0032 — Android release-candidate validation build (R8 + env-only signing)

- Статус: **release-candidate validation build собран и проверен офлайн; production-релиз не готов**.
- Дата: 2026-12-29.
- Область: `android/**`, `scripts/build-android-release.mjs`, Android build-contract тесты и документация.
  UI/JS-адаптеры и внешние незакоммиченные изменения не входят в этот срез.
- Связан с [ADR 0010](0010-android-capacitor-foundation.md) (фундамент Capacitor/нативный мост).

## Контекст

К этому срезу debug APK уже собирался, а нативный `Sector07AdsPlugin` (Yandex Mobile Ads 8.8.1 +
MyTracker 3.6.0) компилировался в debug. Для G4 нужно проверить **release-путь**: R8 shrinking/
optimization, resource shrinking, release-подпись без debug-ключа, сборку APK и AAB и статическую
проверку артефактов. Магазин (Google Play/RuStore) не выбран, production-keystore отсутствует,
устройства/эмулятора/bundletool в среде нет. Поэтому результат — **test-signed release candidate**,
не production-релиз.

## Решение

### 1. Release buildType и R8

В `android/app/build.gradle` для `release` включены `minifyEnabled true` и `shrinkResources true`;
`proguardFiles` использует `proguard-android-optimize.txt` AGP 9.4.1 + `android/app/proguard-rules.pro`.
R8 и resource shrinking не отключались ради зелёной сборки. `android/gradle.properties` не содержит
секретов и не меняет режим R8.

`proguard-rules.pro` содержит additive keep-правила (consumer-правила AAR применяются автоматически):

- `com.sector07.war.**`, `com.getcapacitor.**` и интерфейсы Capacitor;
- `@android.webkit.JavascriptInterface` методы (WebView JS bridge `androidBridge`/DisplayFeatures);
- `@CapacitorPlugin`, `@PluginMethod`, `@com.getcapacitor.annotation.**`, подклассы
  `com.getcapacitor.Plugin` и callback-аннотации — Capacitor вызывает плагины через reflection,
  а `@capacitor/android` consumer rules уже содержат аналогичный keep; наши правила явно фиксируют
  контракт `Sector07AdsPlugin`;
- атрибуты `*Annotation*,Signature,InnerClasses,EnclosingMethod,SourceFile,LineNumberTable`;
- additive keep для публичных entry points Yandex Mobile Ads (`YandexAds`, `AdRequest`,
  `rewarded`/`interstitial`/`banner`) и `com.my.tracker.MyTracker`; `-dontwarn` для уже покрытых
  consumer-rules групп. AAR Yandex 8.8.1 уже содержит `proguard.txt` (`keepnames com.yandex.mobile.ads.**`,
  `yads.**`, `-dontwarn`), MyTracker 3.6.0 — `-keep class com.my.tracker.** { *; }`; дублировать их
  полный keep не потребовалось. Запрещены `-dontshrink/-dontobfuscate/-dontoptimize/-ignorewarnings`.
- Release R8-сборка прошла без missing-class ошибок; `usage.txt` не содержит удаления
  `Sector07AdsPlugin`, `YandexAds`, `RewardedAdLoader`, `InterstitialAdLoader`, `BannerAdView`,
  `MyTracker`.

### 2. Release signing только из env/локальных свойств

`app/build.gradle` читает четыре значения из environment, затем из `project.findProperty` (локальные
`-P`/untracked Gradle properties): `ANDROID_RELEASE_KEYSTORE` (абсолютный путь),
`ANDROID_RELEASE_KEYSTORE_PASSWORD`, `ANDROID_RELEASE_KEY_ALIAS`, `ANDROID_RELEASE_KEY_PASSWORD`.
В репозитории нет паролей/alias/ключей; `android/gradle.properties` их не содержит; `android/.gitignore`
исключает `*.jks`, `*.keystore`, `*.p12`, `*.pfx`, `keystore.properties`, `signing.properties`.
Release `signingConfigs.release` создаётся **только если все четыре значения заданы**; к нему
привязан `signingConfig signingConfigs.release` (v1 off, v2 on, v3 on, v4 off), debug-подпись как
fallback не используется. Задача `validateReleaseSigning` и hook `taskGraph.whenReady` отказывают
`assembleRelease`/`bundleRelease` (и агрегирующим задачам) с понятной ошибкой, если signing не задан
или keystore не найден. Debug buildType не зависит от release signing. Прямой
`gradlew assembleRelease` без env проверен: exit 1 с сообщением «Refusing to build an unsigned or
debug-signed release…».

### 3. Скрипт и эфемерный test keystore

`scripts/build-android-release.mjs` (debug-скрипт `scripts/build-android-apk.mjs` и его контракт не
менялись) требует все четыре env-переменные, не печатает пароли и не генерирует ключи. Шаги:
`scripts/android-sync.mjs` → официальный Gradle wrapper 9.8.2 `assembleRelease bundleRelease
--no-daemon` → `apksigner verify --verbose --print-certs` с обязательными v2 и v3 → `jarsigner -verify`
для AAB → копирование в `artifacts/android-build/war-release-rc.apk` и `war-release-rc.aab` →
размер/SHA-256. Артефакты gitignored; debug APK не перезаписывается.

Для проверки создан **эфемерный TEST-ONLY keystore** в gitignored
`artifacts/android-release/war-release-test-only.keystore` (PKCS12, RSA 3072, SHA256withRSA,
alias `war-rc-test-only`, срок 30 дней, DN `CN=WAR RC TEST ONLY, OU=NOT FOR PRODUCTION,
O=Sector07 Validation, L=NA, ST=NA, C=NA`) через `keytool` из локального JDK 21. Случайный
пароль лежит только в gitignored `artifacts/android-release/TEST-ONLY-SIGNING.json`. Это
**не секрет и не production-ключ**; сертификат self-signed, истекает 2027-01-28; APK/AAB помечены
как `war-release-rc` / TEST-SIGNED и не предназначены для магазина. Для реального пилота нужен
собственный защищённый keystore в CI-секретах (или Play App Signing с upload key), а не этот файл.

### 4. Фактические результаты (29.12.2026)

Toolchain: `artifacts/android-toolchain/` (gitignored) — Temurin JDK 21.0.13.1+2, cmdline-tools 24.0,
Platform android-37.0, Build-Tools 37.0.0 (AGP дополнительно использует 36.0.0), Platform-Tools 37.0.3,
Gradle 9.8.2, AGP 9.4.1, compileSdk/targetSdk 37, minSdk 26.

| Артефакт | Размер, байт | SHA-256 | Подпись |
| --- | ---: | --- | --- |
| debug `war-debug.apk` | 78 863 955 | `df2ea44f24dde2c0474c3a5afc5ff6e273d108271bdd70f36ad004ff3a47d644` | v2, `CN=Android Debug` |
| release RC `war-release-rc.apk` | 68 822 234 | `3121b25455fbc96c0354a08e0442cf985fe8a3e8f582eda101b13ff2646d1531` | v2 + v3, test cert SHA-256 `e21cb44615a0980f0a8fe3b02757e97b6d241725d21a206002ca7109d4ebf69c` |
| release RC `war-release-rc.aab` | 71 633 890 | `ff7b8093bda1e1d5ff220b7204f0fc0cba08f5403707243f3438def968fd2892` | `jarsigner -verify`: `jar verified.`, тот же test cert |

Release APK меньше debug на 10 041 721 байт (~12.73%): 1 `classes.dex` (7 875 304 байт) против
9 dex (22 404 068 байт) в debug; 735 zip-записей против 851. AAB: 744 записи, `base/dex/classes.dex`
7 875 304 байт, `base/manifest/AndroidManifest.xml`, `base/resources.pb`, `base/assets/public/index.html`.
R8 mapping/usage/seeds лежат в `android/app/build/outputs/mapping/release/` (gitignored).

Проверки release APK: `aapt2 dump badging` — package `com.sector07.war`, versionCode 1/versionName 1.0,
compileSdk 37, minSdk 26, targetSdk 37, label `WAR · Сектор 07`, нет `application-debuggable`;
`INTERNET`, `ACCESS_NETWORK_STATE`, `AD_ID`, `BILLING` (транзитивно MyTracker).
`apkanalyzer manifest print`: `usesCleartextTraffic="false"`,
`com.yandex.mobile.ads.AUTOMATIC_SDK_INITIALIZATION=false`, `YandexAdsInitializeProvider`.
`aapt2 dump resources`: оба ресурса `mytracker_api_key` и `mytracker_api_key_injected` —
`REPLACE_WITH_MYTRACKER_API_KEY` (реального ключа нет). `apkanalyzer dex packages` и `dex code`:
в release DEX сохранены `com.sector07.war.Sector07AdsPlugin` с `@CapacitorPlugin(name="Sector07Ads")`,
шесть `@PluginMethod` (`initialize`, `getStatus`, `showRewarded`, `showInterstitial`, `showBanner`,
`hideBanner`), `YandexAds`, `RewardedAdLoader`, `InterstitialAdLoader`, `BannerAdView`, `MyTracker`,
`com.getcapacitor.BridgeActivity`, `MessageHandler`, `AppPlugin`, `PreferencesPlugin`. Это статическая
проверка DEX/аннотаций, **не runtime-проверка на устройстве**.

AAB: `jarsigner -verify` — `jar verified.`; `keytool -printcert -jarfile` показывает тот же
test-сертификат. Ожидаемые предупреждения: self-signed/invalid chain, истечение <6 месяцев,
отсутствие timestamp, информационные JarInputStream inconsistencies AAB. `bundletool` не установлен,
AAB не конвертировался в APK и не устанавливался/не загружался в магазин.

### 5. Ограничения и следующие шаги

- Нет устройства/эмулятора: release APK/AAB не запускались. Не проверены Capacitor WebView/bootstrap,
  reflection-загрузка `Sector07AdsPlugin`, consent-инициализация, показ рекламы/reward-callback,
  баннерные insets, MyTracker-сеть, AppMetrica, биллинг. R8 keep-правила проверены статически.
- Нет production-keystore/CI-секретов/Play App Signing; 30-дневный test-сертификат не для store.
- `versionCode 1/versionName 1.0`, provisional `com.sector07.war` и debug-подпись release-артефакта
  не готовы к публикации. Store (Google Play/RuStore) не выбран; data safety/consent/биллинг не закрыты.
- Release-сборка требует ручной проверки на реальном устройстве и, при необходимости, добавления
  точечных keep-правил по результатам runtime; сейчас R8-сборка и статические проверки зелёные.
- Перед `npm run check` после sync/release-build нужно удалять gitignored копии web-ассетов из
  `android/app/src/main/assets/public` (корневые ignore пока их не исключают) либо добавить пути в ignore.

Проверки: `node scripts/build-android-apk.mjs` (debug PASS), `node scripts/build-android-release.mjs`
с test-keystore (release APK+AAB PASS, повторы PASS), отказ без env, `apksigner`/`aapt2`/`apkanalyzer`/
`jarsigner`/`keytool`, Android tests, полный Vitest/tsc/lint/format/arch — см. отчёт ведущего.
