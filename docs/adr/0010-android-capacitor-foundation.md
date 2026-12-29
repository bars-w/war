# ADR 0010 — Android Capacitor foundation for WAR · Сектор 07

- Статус: **debug APK и test-signed release candidate (APK/AAB, R8/shrink) собраны и проверены офлайн; production-релиз, устройство и сеть не проверены**.
- Дата: 2026-12-28 (обновлено после реальной сборки APK).
- Область: только Android-контур. Web/VK/Playgama-адаптеры и их SDK не меняются.
- Release-candidate срез (R8, env-only подпись, APK/AAB, ограничения) вынесен в [ADR 0032](0032-android-release-build.md).

## Контекст

WAR · Сектор 07 должен иметь три независимые сборки: Playgama (Bridge SDK), VK Games
(VK Bridge + собственный сервер) и Android (Capacitor WebView + собственный сервер,
Yandex Mobile Ads SDK / РСЯ, MyTracker и в перспективе биллинг магазина). Первый срез
(коммит `18a910f`) дал изолированную web-сборку, официальный Android-проект Capacitor,
адаптер с тестами и Maven-зависимости без компиляции. Второй срез должен был выяснить,
можно ли собрать настоящий debug APK, установив самодостаточный toolchain в gitignored
`artifacts/`, не меняя систему и не выдавая непроверенное за проверенное.

## Решение

### 1. Изоляция web-сборки (без изменений)

`GAMEKIT_PLATFORM=android` выбирает `src/platform/android/index.ts` через Vite alias
`@platform`; `@online` остаётся `online-own-server.ts` (гостевой вход/восстановление на
собственном сервере). `scripts/build-android.mjs` запускает Vite in-process и проверяет
`dist/android`: относительные URL, наличие Android-адаптера, официальных
`@capacitor/core|preferences|app` и own-server композиции, отсутствие Playgama/VK
адаптеров, SDK и модулей, отсутствие `@capacitor/cli` и тестовых double'ов.
Динамические browser-fallback модули официальных Preferences/App заменяются в
Android-артефакте throwing-заглушками: нативная регистрация не затрагивается, а
`localStorage`-код Capacitor в бандл не попадает. Контрактные тесты проверяют также,
что в `dist/web`, `dist/vk`, `dist/playgama` нет Capacitor-модулей/маркеров.

### 2. Android-проект, toolchain и сборка APK

`capacitor.config.ts`: `appId: 'com.sector07.war'` (provisional), `appName: 'WAR · Сектор 07'`,
`webDir: 'dist/android'`, `loggingBehavior: 'none'`, `server.androidScheme: 'https'`,
`server.cleartext: false`. `android/` создан официальным `npx cap add android` (Capacitor
9.2.1): AGP `9.4.1`, Gradle `9.8.2`, compileSdk/targetSdk `37`, minSdk `26`.

Для сборки скачан самодостаточный toolchain в `artifacts/android-toolchain/` (gitignored):

- Temurin JDK `21.0.13.1+2 LTS` (официальный релиз Adoptium, SHA-256 сверен с API);
- cmdline-tools `24.0` (официальный zip Google, SHA-1 сверен с repository XML);
- Platform `android-37.0` (compileSdk 37 принят AGP без понижения), Build-Tools `37.0.0`,
  Platform-Tools `37.0.3`; Build-Tools `36.0.0` AGP доустановил сам;
- Gradle `9.8.2` скачан wrapper'ом в локальный `GRADLE_USER_HOME`.

Системные переменные не менялись: `JAVA_HOME`, `ANDROID_HOME`, `ANDROID_SDK_ROOT`,
`GRADLE_USER_HOME`, `PATH` задаются только внутри команд/`scripts/build-android-apk.mjs`.
Новый Android CLI 24.0 помечает `sdkmanager` deprecated и не требует `--licenses`; пакеты
ставились `android.exe sdk install platforms/android-37.0|build-tools/37.0.0|platform-tools`.

`scripts/build-android-apk.mjs` воспроизводит цепочку без shell: запускает
`scripts/android-sync.mjs`, затем `java -classpath gradle-wrapper.jar
org.gradle.wrapper.GradleWrapperMain assembleDebug --no-daemon --console=plain` из `android/`,
проверяет подпись `com.android.apksigner.ApkSignerTool verify` и копирует APK в
`artifacts/android-build/war-debug.apk` с печатью размера/хеша. Первый полный
`assembleDebug` прошёл без ошибок (4m37s). При добавлении `resValue` AGP 9 потребовал
`buildFeatures { resValues = true }`; после включения плагин и APK собрались. Единственное
предупреждение — deprecation `Configuration.setVisible(boolean)` (внутренний вызов AGP,
удаление в Gradle 11), на сборку не влияет.

Итоговый APK: `74 379 999` байт, SHA-256
`a5d60b0b81bfbf15e88c34bc9ce5f19a80ad6bb9dffd14b73ef06005fa83cc05`, package
`com.sector07.war`, version `1.0 (1)`, 9 `classes*.dex`, `assets/public/index.html`.
`aapt2`/`apkanalyzer` подтверждают merged manifest с `usesCleartextTraffic="false"`,
`AUTOMATIC_SDK_INITIALIZATION=false`, `YandexAdsInitializeProvider`, разрешения
`INTERNET`/`ACCESS_NETWORK_STATE`/`AD_ID`/`BILLING` (последнее — транзитивно). `apksigner`
подтверждает APK Signature Scheme v2 с debug-сертификатом `CN=Android Debug`
(SHA-256 `6c9459cba0ec005e49af4ece2864f154d69ca42f47162a5a8933464b5ab3b5da`). Это
**debug**-подпись, не релиз.

### 3. Адаптер и хранилище (без изменений)

`AndroidPlatformAdapter` реализует `WebPlatformContract` и структурно `WarPlatform`:
`onlineTransport = 'own-server'`; `init()` лениво импортирует официальные модули,
проверяет native Android и плагины Preferences/App, затем читает 17 ключей (career
v14/backup/quarantine, legacy v13…v8/v4, dock3kit, skin, shake, music/sfx/clicks,
`sector07.online.recovery.v1`). Ненативный запуск отклоняется до обращения к Preferences.
`getItem` синхронен, `setItem` обновляет кэш и ставит запись в очередь: непустое значение →
`Preferences.set`, пустая строка → `Preferences.remove`; ошибки/очередь видны в
`storageStatus`/`onChange`. `durability` всегда `'unconfirmed'`, так как
`@capacitor/preferences@9.0.3` использует `SharedPreferences.Editor.apply()` без
подтверждения записи на диск. `lifecycle.onPause` — `App.appStateChange` (`isActive === false`)
+ `visibilitychange`/`pagehide`, идемпотентный unsubscribe; `dispose()` снимает подписки;
`ready()` — no-op; `fullscreen` честно недоступен. В коде адаптера нет
`localStorage`/`sessionStorage`/`IndexedDB`. Внешний долг: общий
`src/ui/hangar/campaign-ui.ts` использует `sessionStorage` для транзиентного флага
стартового экрана (не в зоне Android-адаптера).

### 4. Нативные SDK, consent и секреты

- **Yandex Mobile Ads 8.8.1** разрешён Gradle из официального `https://ads.maven.yandex.net/`
  и присутствует в DEX (`YandexAds`, `RewardedAdLoader`, `InterstitialAdLoader`,
  `BannerAdView`). App ID в manifest/SDK 8.8.1 не требуется: идентификатор приложения —
  `applicationId` (зарегистрированный пакет), рекламные места передаются в
  `AdRequest.Builder(adUnitId)`. Реальные ad unit id не хранятся в репозитории.
  Транзитивно приходит AppMetrica `8.5.1` (подтверждено `dependencyInsight`), отдельно она
  не подключалась и не настраивалась.
- **MyTracker 3.6.0** разрешён из Maven Central и присутствует в DEX
  (`com.my.tracker.MyTracker`). Трекер-id — первый аргумент
  `MyTracker.initTracker(String, Application)`, не manifest-ключ. В `app/build.gradle`
  `MYTRACKER_API_KEY` читается из env на этапе сборки и генерируется как
  `resValue "string", "mytracker_api_key_injected"`; без env подставляется
  `REPLACE_WITH_MYTRACKER_API_KEY`. Плагин читает injected-ресурс, затем локальный
  `mytracker_api_key`, игнорируя `REPLACE_WITH_*`. Инъекция проверена фиктивным env; финальный
  APK собран без env, `aapt2` показывает плейсхолдер в обоих ресурсах. Реальных ключей в git нет.
  Транзитивно MyTracker тянет `billingclient 9.2.1` (отсюда разрешение `BILLING`), install
  referrer и GMS; это не наша биллинговая реализация.
- **Consent:** `Sector07AdsPlugin.initialize` требует явный булев `consent`; без него —
  `consent_required`. При `false` SDK не инициализируются, запросы рекламы отклоняются.
  При `true` выставляются `YandexAds.setUserConsent(true)`,
  `setLocationTracking(locationTracking ?? false)`, `setAgeRestricted(ageRestricted ?? false)`,
  затем `YandexAds.initialize(Activity, InitializationListener)` на main thread; MyTracker
  инициализируется только при consent и валидном tracker id. Автоинициализация Yandex Ads
  выключена в manifest. Consent-UI и юридические требования (152-ФЗ/политики/сторы) ещё не сделаны.

### 5. Нативный мост `Sector07Ads`

`android/app/src/main/java/com/sector07/war/Sector07AdsPlugin.java` —
`@CapacitorPlugin(name = "Sector07Ads") extends Plugin`, зарегистрирован в
`MainActivity.onCreate` до `super.onCreate`. Скомпилирован в DEX; **на устройстве не проверялся**.

Методы: `initialize`, `getStatus`, `showRewarded`, `showInterstitial`, `showBanner`,
`hideBanner`. Все обращения к Yandex — на main thread. `showRewarded` держит вызов до
`onAdDismissed`/ошибки и возвращает `{completed, dismissed: true, rewardType, rewardAmount}`;
`completed: true` только при полученном `onRewarded` до закрытия. `showInterstitial`
возвращает `{shown: true, dismissed: true}` после закрытия. `showBanner` добавляет
`BannerAdView` с `BannerAdSize.sticky(...)` в `android.R.id.content` (top/bottom) и резолвит
`{loaded: true, position}` по `onAdLoaded`; `hideBanner` удаляет и уничтожает view.
Ошибки типизированы кодами (`consent_required`, `not_initialized`, `busy`, `destroyed`,
`ad_unit_required`, `rewarded_*`, `interstitial_*`, `banner_*`). `handleOnDestroy` отклоняет
незавершённые вызовы и освобождает загрузчики/баннер. Трекер-id не возвращается в JS и не логируется.
JS-обёртка/`AdsPort`/аналитика пока не подключены; награда в игровой логике должна выдаваться
только по `completed` и идемпотентно (ADR 0002/0009, skill platform integration).

### 6. Что сознательно не сделано

- Нет JS-интеграции `Sector07Ads`, consent-UI, реальных ad unit id и tracker id, событий MyTracker.
- Нет биллинга магазина/серверной проверки чеков; `BILLING`-разрешение и `billingclient` —
  транзитивные зависимости MyTracker.
- Production-релиз, production-keystore/CI-секреты, Play App Signing, `google-services.json`, Firebase,
  Google Mobile Ads, mediation-адаптеры и отдельный AppMetrica SDK не добавлялись. Валидационная
  R8-сборка с эфемерным test-сертификатом (APK/AAB, не для магазина) описана в [ADR 0032](0032-android-release-build.md).
- Не добавлялись фиктивные manifest-ключи `yandex_ads_app_id`/`mytracker_api_key`: AAR
  8.8.1/3.6.0 их не читают; используется runtime-аргумент/ресурс.

## Последствия и проверка

Плюсы: debug APK реально собран, подписан и исследован офлайн; toolchain воспроизводим в
gitignored `artifacts/android-toolchain/`; версии AGP/Gradle/SDK не пришлось понижать; плагин
компилируется и присутствует в DEX; секреты не закоммичены. Минусы/риски: debug-ключ и
debug-сборка не для релиза; на устройстве не проверены Capacitor WebView, Preferences/App,
Yandex Ads, rewarded-события, баннерные insets, MyTracker-сеть и AppMetrica; реальный tracker id
и ad unit id не заданы; приложение всё ещё помечено provisional package name; Consent/биллинг
не реализованы; APK содержит транзитивные `BILLING`/AppMetrica-компоненты, что нужно учесть в
политиках и data safety.

Проверки: `node scripts/build-android-apk.mjs` — PASS (sync, `assembleDebug`, `apksigner verify`,
copy/hash); `aapt2 dump badging/resources`, `apkanalyzer dex packages/manifest print`,
`dependencyInsight`; `npx cap add android`/`npm run android:sync`; `npm run build:android`;
`npm run check` (typecheck, lint, format, тесты, arch, data/assets/characters). Перед общим
lint/format сгенерированные gitignored копии web-ассетов в `android/app/src/main/assets/public`
удалены; для повторного `npm run check` после сборки APK их нужно удалить или добавить пути в
корневые ignore-конфиги (см. `android/README.md`).

**Не проверено:** запуск на устройстве/эмуляторе (включая release R8-runtime), реальные РСЯ/MyTracker/
биллинг, production-подпись и стор-публикация, HTTPS/WSS собственного сервера на устройстве.
