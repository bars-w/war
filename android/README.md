# WAR · Сектор 07 — Android (Capacitor)

Статус: **debug APK реально собран, подписан debug-ключом и проверен офлайн; нативный плагин `Sector07Ads` скомпилирован в APK.**
На устройстве/эмуляторе APK не запускался (adb/эмулятора в среде нет), реальные РСЯ/MyTracker/биллинг не
проверялись, release-подпись и release-сборка не делались. Не считать готовым к публикации.

## Готовый артефакт

| Параметр | Значение |
| --- | --- |
| Путь (gitignored) | `artifacts/android-build/war-debug.apk` |
| Размер | `74 379 999` байт (≈70.93 MiB) |
| SHA-256 | `a5d60b0b81bfbf15e88c34bc9ce5f19a80ad6bb9dffd14b73ef06005fa83cc05` |
| Package / версия | `com.sector07.war`, versionCode `1`, versionName `1.0` |
| SDK | compileSdk/targetSdk `37`, minSdk `26` |
| Подпись | APK Signature Scheme v2, `C=US, O=Android, CN=Android Debug`, SHA-256 сертификата `6c9459cba0ec005e49af4ece2864f154d69ca42f47162a5a8933464b5ab3b5da` |
| Содержимое | 849 zip-записей, 9 `classes*.dex`, `assets/public/index.html`, `assets/capacitor.config.json`, нативных `.so` нет |
| Трекер в этой сборке | не задан: ресурсы `mytracker_api_key` и `mytracker_api_key_injected` = `REPLACE_WITH_MYTRACKER_API_KEY` |

Проверено: `aapt2 dump badging`, `apksigner verify --verbose --print-certs`, `apkanalyzer` (DEX/merged manifest),
распаковка zip, `aapt2 dump resources`. Debug-ключ не пригоден для публикации; APK не устанавливался на устройство.

## Что уже есть

- Официальный Android-проект сгенерирован `npx cap add android` (Capacitor 9.2.1):
  `android/app/build.gradle`, `android/variables.gradle`, Gradle wrapper 9.8.2, AGP 9.4.1,
  `MainActivity extends BridgeActivity`, стандартные ресурсы/иконки Capacitor.
- `npm run build:android` собирает изолированный web-артефакт `dist/android` через
  `scripts/build-android.mjs` (`GAMEKIT_PLATFORM=android`, Vite 8.4.6 in-process).
- `npm run android:sync` запускает `scripts/android-sync.mjs`: сборку + официальный
  `cap sync android` (Node `child_process.spawn`, `shell: false`, без POSIX-синтаксиса).
  Подключены `@capacitor/app@9.0.3`, `@capacitor/preferences@9.0.3`.
- `src/platform/android/` — типизированный адаптер `WarPlatform`/`WebPlatformContract`:
  `onlineTransport: 'own-server'`, Capacitor Preferences как единственное хранилище,
  App `appStateChange` + visibility/pagehide для паузы, честный отказ от fullscreen,
  отсутствие `localStorage`/`sessionStorage`/`IndexedDB` в коде адаптера.
- `android/app/src/main/java/com/sector07/war/Sector07AdsPlugin.java` — нативный Capacitor-плагин
  `Sector07Ads`, скомпилированный в APK и зарегистрированный в `MainActivity.onCreate` до
  `super.onCreate`. Использует `YandexMobileAds 8.8.1` (`YandexAds.initialize`, `RewardedAdLoader`,
  `InterstitialAdLoader`, `BannerAdView`) и `MyTracker 3.6.0` (`MyTracker.initTracker`).
  JS-порт `AdsPort`/аналитика пока не подключены; на устройстве плагин не проверялся.
- В `android/app/build.gradle` — только две официальные нативные зависимости:
  `com.yandex.android:mobileads:8.8.1` и `com.my.tracker:mytracker-sdk:3.6.0`; Maven-репозиторий РСЯ
  `https://ads.maven.yandex.net/` подключён в `android/build.gradle` с ограничением групп.
- `android/app/src/main/AndroidManifest.xml`: `INTERNET`, `ACCESS_NETWORK_STATE`, `AD_ID`,
  `usesCleartextTraffic="false"`, автоинициализация Yandex Ads выключена
  (`com.yandex.mobile.ads.AUTOMATIC_SDK_INITIALIZATION=false`). Реальных ключей/токенов нет.
- `scripts/build-android-apk.mjs` — воспроизводимая сборка debug APK на локальном toolchain,
  проверка подписи и копирование в `artifacts/android-build/war-debug.apk`.

## Версии и источник

| Компонент | Версия | Источник / факт |
| --- | --- | --- |
| `@capacitor/core`, `@capacitor/cli`, `@capacitor/android` | `9.2.1` | npm, точные версии |
| `@capacitor/preferences`, `@capacitor/app` | `9.0.3` | npm, точные версии |
| Yandex Mobile Ads SDK (РСЯ) | `8.8.1` | реально разрешён Gradle и лежит в DEX; официальный quick-start и `ads.maven.yandex.net` |
| MyTracker Android SDK | `3.6.0` | реально разрешён Gradle и лежит в DEX; Maven Central |
| Gradle wrapper / AGP | `9.8.2` / `9.4.1` | wrapper скачал Gradle 9.8.2; AGP 9.4.1 разрешён без понижения |
| compileSdk / targetSdk / minSdk | `37` / `37` / `26` | `android/variables.gradle`, без изменений |
| Транзитивно | AppMetrica `8.5.1`, Billing `9.2.1` | `dependencyInsight`: analytics `8.5.1`, billing `9.2.1` |

## Локальный toolchain (gitignored)

Всё установлено в `artifacts/android-toolchain/` (корневой `.gitignore` игнорирует `artifacts/`).
Системные `JAVA_HOME`/`ANDROID_HOME`/`PATH` не менялись — переменные задаются только в командах/скрипте.

| Компонент | Где | Откуда/проверка |
| --- | --- | --- |
| Eclipse Temurin JDK `21.0.13.1+2 LTS` (x64) | `artifacts/android-toolchain/jdk21` | официальный релиз Adoptium/Temurin; SHA-256 zip `bbebea1469996b276683c9299c227b294f85c847039c82633218186a4ad4fbf2` совпал с Adoptium API |
| Android cmdline-tools `24.0` | `android-sdk/cmdline-tools/latest` | `commandlinetools-win-17093898_latest.zip` из репозитория Google; SHA-1 `967ec3b35648fec8bb5720e2745b04073767a1ce` совпал |
| Android SDK Platform `37.0` | `android-sdk/platforms/android-37.0` | `android.exe sdk install platforms/android-37.0`; `compileSdk = 37` работает без правок |
| Build-Tools `37.0.0` | `android-sdk/build-tools/37.0.0` | установлены вручную через `android.exe sdk install build-tools/37.0.0` |
| Build-Tools `36.0.0` | `android-sdk/build-tools/36.0.0` | AGP 9.4.1 автоматически доустановил при первой сборке; лицензия принята |
| Platform-Tools `37.0.3` | `android-sdk/platform-tools` | `android.exe sdk install platform-tools` |
| Gradle `9.8.2` + Maven-кэш | `artifacts/android-toolchain/gradle-home` | wrapper скачал `gradle-9.8.2-all.zip`; `GRADLE_USER_HOME` локальный |

Новый Android CLI 24.0 помечает `sdkmanager` как deprecated и сообщает, что `--licenses` больше не нужен;
установка шла через `android.exe --sdk=<sdk> --no-metrics sdk install <package>` (формат имён
`platforms/android-37.0`, `build-tools/37.0.0`, а не `platforms;...`). Каталог toolchain занимает ~2.4+ ГБ;
в git не попадает.

## Точная команда воспроизведения

Рекомендуемый способ (сам выставляет env, делает sync, Gradle, apksigner, копирует APK и печатает SHA-256):

```powershell
node scripts/build-android-apk.mjs
```

Эквивалент вручную (PowerShell, из корня репозитория):

```powershell
$tc = (Resolve-Path 'artifacts/android-toolchain').Path
$env:JAVA_HOME = "$tc\jdk21"
$env:ANDROID_HOME = "$tc\android-sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:GRADLE_USER_HOME = "$tc\gradle-home"
$env:PATH = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:ANDROID_HOME\build-tools\37.0.0;$env:PATH"

npm run android:sync
Push-Location android
.\gradlew.bat assembleDebug --no-daemon --console=plain
Pop-Location
New-Item -ItemType Directory -Force -Path artifacts/android-build | Out-Null
Copy-Item android\app\build\outputs\apk\debug\app-debug.apk artifacts\android-build\war-debug.apk -Force
Get-FileHash artifacts\android-build\war-debug.apk -Algorithm SHA256
```

Первая полная сборка заняла 4m37s (118 задач, включая скачивание зависимостей), повторная инкрементальная — около 30–60 с.
`node scripts/build-android-apk.mjs` поддерживает `MYTRACKER_API_KEY` в окружении (см. ниже) и
`WAR_ANDROID_TOOLCHAIN` для другого пути toolchain. Установка toolchain с нуля: скачать Temurin JDK и
cmdline-tools zip в `artifacts/android-toolchain/downloads/`, распаковать JDK в `jdk21`, cmdline-tools — в
`android-sdk/cmdline-tools/latest`, затем выполнить три `android.exe sdk install` из таблицы выше; Gradle
скачает wrapper. `scripts/build-android-apk.mjs` сам toolchain не скачивает, а проверяет его наличие.

## Что было при сборке: ошибки и предупреждения

- Первый `assembleDebug` (до плагина) прошёл без ошибок компиляции/зависимостей: Gradle сам доустановил
  Build-Tools `36.0.0` и принял лицензию; `compileSdk 37`/AGP `9.4.1`/Gradle `9.8.2` менять не пришлось.
- При добавлении `resValue` для tracker id AGP 9 упал: `defaultConfig contains custom resource values, but
  the feature is disabled`. Исправлено добавлением `buildFeatures { resValues = true }` в `android/app/build.gradle`;
  после этого плагин и APK собрались (`BUILD SUCCESSFUL`).
- Единственное предупреждение успешной сборки (с `--warning-mode all`): `Configuration.setVisible(boolean)`
  deprecated, удаление в Gradle 11 (внутренний вызов AGP/шаблона, не наш код); общий текст Gradle —
  «Deprecated Gradle features ... incompatible with Gradle 10». Не исправлялось, на сборку не влияет.
- Java-компилятор ошибок/предупреждений по `Sector07AdsPlugin.java` не выдал. Позднее `sdkmanager.bat`
  разбивал аргументы с `;` — это обошли новым `android.exe sdk install`, к Gradle отношения не имеет.

## Проверка APK

- `aapt2 dump badging`: `package: name='com.sector07.war' versionCode='1' versionName='1.0'`,
  `compileSdkVersion='37'`, `minSdkVersion:'26'`, `targetSdkVersion:'37'`, label `WAR · Сектор 07`.
  Разрешения: `INTERNET`, `ACCESS_NETWORK_STATE`, `AD_ID`, `com.android.vending.BILLING` (транзитивно от
  MyTracker/Billing library, не наша биллинговая интеграция), `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`,
  `BIND_GET_INSTALL_REFERRER_SERVICE`.
- `apksigner verify --verbose --print-certs`: `Verifies`; v2 `true`, v1/v3 `false`; один подписант
  `C=US, O=Android, CN=Android Debug`, SHA-256 `6c9459cba0ec005e49af4ece2864f154d69ca42f47162a5a8933464b5ab3b5da`.
- `apkanalyzer`: в DEX есть `com.sector07.war.Sector07AdsPlugin`, `com.yandex.mobile.ads.common.YandexAds`,
  `RewardedAdLoader`, `InterstitialAdLoader`, `BannerAdView`, `com.my.tracker.MyTracker`; merged manifest
  содержит `usesCleartextTraffic="false"`, `AUTOMATIC_SDK_INITIALIZATION=false`,
  `YandexAdsInitializeProvider`, а также транзитивные AppMetrica-сервисы/провайдеры.
- `aapt2 dump resources`: строки `mytracker_api_key` и `mytracker_api_key_injected` в финальном APK —
  `REPLACE_WITH_MYTRACKER_API_KEY`, реального tracker id нет.

## Настройки SDK и секреты

**Yandex Mobile Ads 8.8.1.** В AAR и quick-start нет manifest appId/ключа: идентификатор приложения — это
`applicationId`/пакет, зарегистрированный в РСЯ, а рекламные места передаются в `showRewarded`/
`showInterstitial`/`showBanner` как `adUnitId`. Поэтому `@string/yandex_ads_app_id` и фиктивный meta-data
не добавлялись. Реальные ad unit id в репозитории не хранятся; для отладки позже можно передавать тестовые
id из консоли РСЯ/документации. Автоинициализация выключена; плагин вызывает `YandexAds.initialize` только
по явному `initialize({ consent: true, ... })`.

**MyTracker 3.6.0.** API-ключ — это tracker id, передаваемый в `MyTracker.initTracker(String, Application)`
(в AAR нет manifest-ключа). В `android/app/build.gradle` значение читается из env `MYTRACKER_API_KEY` на
этапе сборки и генерируется как строковый ресурс `mytracker_api_key_injected`; если env не задан,
подставляется `REPLACE_WITH_MYTRACKER_API_KEY`. Плагин сначала читает `mytracker_api_key_injected`, затем
`mytracker_api_key` из `sdk_placeholders.xml`, игнорируя значения с префиксом `REPLACE_WITH_`. Реальный ключ
в git не коммитить; он попадёт только в собранный APK. Проверка инъекции: сборка с фиктивным
`MYTRACKER_API_KEY=TEST_ONLY_NOT_A_REAL_TRACKER_ID` дала это значение в сгенерированном ресурсе; финальный APK
пересобран без env и содержит плейсхолдер. Для локальной сборки с реальным ключом:
`$env:MYTRACKER_API_KEY='<tracker-id>'; node scripts/build-android-apk.mjs; Remove-Item Env:MYTRACKER_API_KEY`.

**Consent.** Плагин требует явный булев `consent` в `initialize`; без него отклоняет `consent_required`.
При `consent: false` не вызывает `YandexAds.initialize`/`MyTracker.initTracker`, запросы рекламы отклоняет.
При `consent: true` выставляет `YandexAds.setUserConsent(true)`, `setLocationTracking(locationTracking ?? false)`,
`setAgeRestricted(ageRestricted ?? false)`, затем инициализирует SDK и (если настроен tracker id) MyTracker.
UI согласия/политика конфиденциальности и требования 152-ФЗ/сторов ещё не реализованы; реальный вызов без
юридически оформленного consent не выполнялся.

**Биллинг.** `com.android.vending.BILLING` в APK — следствие транзитивной зависимости MyTracker
(`billingclient 9.2.1`); собственного кода покупок, SKU, серверной проверки чеков и выдачи прав нет.
AppMetrica `8.5.1` также приходит только транзитивно через Yandex Ads; отдельно не подключалась.

## Нативный плагин `Sector07Ads` (скомпилирован, не проверен на устройстве)

Файл: `android/app/src/main/java/com/sector07/war/Sector07AdsPlugin.java`; зарегистрирован в
`MainActivity.onCreate` до `super.onCreate`. JS-обёртка/`AdsPort` пока отсутствует. Контракт методов:

- `initialize({ consent: boolean, locationTracking?: boolean, ageRestricted?: boolean })` → `{ adsInitialized,
  consentGranted, trackerConfigured, trackerInitialized, status }`. `trackerConfigured` — только флаг, трекер-id
  не возвращается. Повторный вызов идемпотентен; параллельная инициализация отклоняется `initialization_in_progress`.
- `getStatus()` → те же флаги + `rewardedBusy`, `interstitialBusy`, `bannerVisible`, `bannerLoading`.
- `showRewarded({ adUnitId })` — загружает и показывает rewarded; промис резолвится при закрытии
  `{ completed: boolean, dismissed: true, rewardType, rewardAmount }`. `completed: true` только если до закрытия
  пришёл `onRewarded`; закрытие без награды/ошибка загрузки/показа не дают `completed: true` (ошибки отклоняют
  `rewarded_load_failed`/`rewarded_show_failed`). Награда в JS должна быть идемпотентной и выдаваться только
  по `completed` (контракт «ровно один раз» — на стороне будущего JS-порта).
- `showInterstitial({ adUnitId })` — загружает и показывает; резолвит `{ shown: true, dismissed: true }` после
  закрытия; ошибки — `interstitial_load_failed`/`interstitial_show_failed`.
- `showBanner({ adUnitId, position?: 'top' | 'bottom' })` — добавляет `BannerAdView` с `BannerAdSize.sticky(...)`
  в корневой контейнер Activity и резолвит `{ loaded: true, position }` после `onAdLoaded`; `hideBanner()`
  удаляет/уничтожает view и возвращает `{ hidden: boolean }`. Перекрытие HUD/insets и поведение при повороте
  на устройстве не проверялись.
- Все методы Yandex вызываются на main thread; ошибки возвращаются кодами (`ad_unit_required`,
  `consent_required`, `not_initialized`, `busy`, `destroyed`, `no_activity`, `no_content_view`, `banner_*`).
  `handleOnDestroy` отклоняет незавершённые вызовы и освобождает загрузчики/баннер. Трекер-id и recovery-код
  не логируются; PII-события не отправляются.

## Что осталось до рабочих РСЯ / MyTracker / биллинга / релиза

1. Проверить APK на реальном устройстве/эмуляторе: запуск WebView, Capacitor Preferences/App, инициализация
   Yandex Ads с тестовыми ad unit id, показ rewarded/interstitial/banner, `onRewarded` и закрытие, пауза/мьют,
   поворот/insets, `MyTracker.initTracker` и доставка событий. Без устройства это **не проверено**.
2. Реализовать JS-порт `Sector07Ads` (`registerPlugin('Sector07Ads')`) → типизированный `AdsPort`/аналитика,
   consent-UI и конфиг рекламных мест; подключить паузу/мьют и идемпотентную выдачу награды в композиции.
3. Согласовать и заменить provisional `appId` `com.sector07.war`; зарегистрировать приложение в РСЯ/MyTracker,
   получить реальные ad unit id и tracker id; хранить их вне git (env/локальные секреты).
4. Выбрать и реализовать биллинг магазина с серверной проверкой чеков и идемпотентной выдачей; учесть
   транзитивные `BILLING`/AppMetrica в data safety/политиках.
5. Сделать release-сборку (`assembleRelease`/AAB, R8, собственная подпись, проверка утечек), скорректировать
   `allowBackup`/политику хранения recovery-кода, проверить HTTPS/WSS собственного сервера и стенд.
6. Внешний долг: общий `src/ui/hangar/campaign-ui.ts` использует `sessionStorage` для транзиентного флага
   стартового экрана (не в зоне Android-адаптера, не менялся); для строгого «без browser storage» в WebView
   его нужно перевести на память/порт.

## Проверено / не проверено

Проверено (28.12.2026):

- `node scripts/build-android-apk.mjs` — PASS: sync + `assembleDebug` + `apksigner verify` + copy;
  APK `74 379 999` байт, SHA-256 `a5d60b0b81bfbf15e88c34bc9ce5f19a80ad6bb9dffd14b73ef06005fa83cc05`.
- `npx cap add android`, `npm run android:sync` — PASS; `cap sync` находит `@capacitor/app@9.0.3`,
  `@capacitor/preferences@9.0.3`.
- `npm run build:android` — PASS (Vite 8.4.6, 166 modules); Android-артефакт содержит адаптер, официальные
  Capacitor-модули (web-fallback Preferences/App заменён throwing-заглушками) и own-server композицию;
  Playgama/VK SDK и модулей нет. `dist/web`, `dist/vk`, `dist/playgama` не содержат Capacitor-адаптера.
- `npx vitest run src/platform/android` — PASS, **44/44** теста (10 storage + 22 adapter + 12 build-contract,
  включая проверки плагина/resValue/скрипта сборки APK). Полный `npm run check` — PASS: **90 файлов,
  1472 теста**, typecheck, lint, format, arch (252 модуля / 998 связей, 0 нарушений), data/assets/characters.
- Нативный `assembleDebug` с `Sector07AdsPlugin` — PASS; `aapt2`, `apksigner`, `apkanalyzer`, распаковка zip,
  `dependencyInsight` — см. раздел «Проверка APK».

НЕ проверено:

- Запуск на Android-устройстве/эмуляторе, реальные показы РСЯ, награды, баннерная вёрстка, сеть MyTracker,
  AppMetrica-отчёты, биллинг, миграция/сохранение на устройстве, HTTPS/WSS, производительность WebView.
- Release-сборка/подпись/R8 и стор-требования. В APK только debug-подпись.
- JS-интеграция плагина, consent-UI и реальные ключи/ad unit id. В финальном APK tracker id — плейсхолдер.

## Сгенерированные копии и линтеры

`android:sync`/`build-android-apk.mjs` создают игнорируемые git копии в `android/app/src/main/assets/public`,
`assets/capacitor.*.json`, `res/xml/config.xml` и `capacitor-cordova-android-plugins/`. Корневые
`eslint.config.js`/`.prettierignore` эти пути пока не исключают, поэтому после сборки APK перед `npm run check`
их нужно удалить (в рабочем дереве среза они удалены после проверки) либо добавить в ignore:
`android/app/src/main/assets/public/**`, `android/app/src/main/assets/*.json`,
`android/app/src/main/res/xml/config.xml`, `android/capacitor-cordova-android-plugins/**`. Toolchain,
`artifacts/android-build/`, `android/app/build/` и `android/build/` уже gitignored.
