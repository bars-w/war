# ADR 0010 — Android Capacitor foundation for WAR · Сектор 07

- Статус: **принято как каркас (native uncompiled)**; не production-ready.
- Дата: 2026-12-28.
- Область: только Android-контур. Web/VK/Playgama-адаптеры и их SDK не меняются.

## Контекст

WAR · Сектор 07 должен иметь три независимые сборки: Playgama (Bridge SDK), VK Games
(VK Bridge + собственный сервер) и Android (Capacitor WebView + собственный сервер,
в дальнейшем Yandex Mobile Ads SDK / РСЯ, MyTracker и биллинг магазина). В текущей
среде нет Android SDK/adb/Gradle, поэтому цель первого среза — проверяемый фундамент:
изолированная web-сборка, официально сгенерированный Android-проект, Capacitor-адаптер
с тестами и честно подготовленная нативная конфигурация без выдуманных API и секретов.

## Решение

### 1. Изоляция сборки

`GAMEKIT_PLATFORM=android` выбирает `src/platform/android/index.ts` через существующий
Vite alias `@platform`. `@online` для Android остаётся `online-own-server.ts`, поэтому
клиент идёт в собственный сервер (гостевой вход/восстановление), а не в Playgama Bridge.
`scripts/build-android.mjs` запускает Vite in-process и после сборки проверяет:

- `dist/android`: `index.html`, `assets/*.js`, `assets/*.css`, относительные URL;
- `.vite/gamekit-modules.json`: есть Android-адаптер, официальные Capacitor-модули и
  own-server композиция; нет `@playgama/bridge`, `@vkontakte/vk-bridge`, их адаптеров,
  Playgama online-модулей, `@capacitor/cli`, тестовых double'ов;
- тексты артефакта не содержат маркеров Playgama/VK SDK.

Официальные `@capacitor/core`, `@capacitor/preferences`, `@capacitor/app` подключаются
только динамическими импортами из `src/platform/android/host.ts`. В web/VK/Playgama
этот модуль не входит в граф импортов; отсутствие Capacitor в их `dist/*` проверяется
контрактными тестами. `@capacitor/cli` — devDependency, в бандл не попадает.
Для Android-сборки `scripts/build-android.mjs` подменяет динамические `./web` модули
официальных Preferences/App заглушками, которые бросают ошибку:
нативная регистрация плагинов не затрагивается, а браузерный fallback (включая
`localStorage` в Preferences) в `dist/android` не попадает и не может быть случайно
вызван. Это defense-in-depth поверх проверки `isNativePlatform()` в адаптере.

### 2. Android-проект и конфигурация

`capacitor.config.ts`: `appId: 'com.sector07.war'` (provisional, заменить до стор/РСЯ/
MyTracker), `appName: 'WAR · Сектор 07'`, `webDir: 'dist/android'`,
`loggingBehavior: 'none'`, `server.androidScheme: 'https'`, `server.cleartext: false`.
Секретов и URL внешних серверов в конфиге нет.

`android/` создан официальным `npx cap add android` (Capacitor 9.2.1), не вручную:
AGP 9.4.1, Gradle wrapper 9.8.2, compileSdk/targetSdk 37, minSdk 26. `npm run android:sync`
собирает `dist/android` и запускает локальный официальный CLI (`cap sync android`)
через `spawn(process.execPath, …, { shell: false })` — одинаково на Windows/macOS/Linux.
Capacitor 9.2.1 требует Node >= 24 для CLI; Vite 8.4.6 сохранён.

### 3. Адаптер и хранилище

`AndroidPlatformAdapter` реализует `WebPlatformContract` и структурно `WarPlatform`:

- `onlineTransport = 'own-server'`, `getOnlineLaunchParams` отсутствует → гостевой
  вход на собственном сервере.
- `init()` ждёт ленивой загрузки официальных модулей, проверяет
  `isNativePlatform() === true`, `getPlatform() === 'android'` и доступность плагинов
  `Preferences`/`App`. Иначе — типизированная `AndroidPlatformError`
  (`runtime-unavailable`/`plugin-unavailable`), WarApp показывает fail. Официальный
  Capacitor не имеет отдельного `ready()`-промиса: глобальный `window.Capacitor`
  создаётся/инжектируется до запуска скриптов, а `@capacitor/core` синхронно определяет
  платформу; адаптер честно проверяет результат, а не ждёт несуществующее событие.
- `AndroidSyncStorage` читает 17 ключей (career v14/backup/quarantine, legacy
  v13…v8/v4, dock3kit, skin, shake, music/sfx/clicks и
  `sector07.online.recovery.v1`) одним `Promise.all` вызовов `Preferences.get`.
  Recovery-ключ обязателен: Android использует собственный сервер и гостевой
  вход; Playgama-рейтинг/recovery туда не входит. Сбой чтения/формата отклоняет
  `init()` с `storage-preload-failed` и не оставляет пустой кэш.
- `getItem` синхронен; `setItem` обновляет кэш и ставит запись в очередь по ключу.
  Непустое значение → `Preferences.set`, пустая строка → `Preferences.remove`.
  Ошибки фоновых записей не бросаются в UI, а логируются и видны в
  `storageStatus`/`onChange`. `durability` всегда `'unconfirmed'`, потому что
  `@capacitor/preferences@9.0.3` вызывает `SharedPreferences.Editor.apply()` и
  резолвит промис до подтверждения записи на диск. Принятый вызов ≠ гарантия
  сохранения; для строгой durability нужен отдельный нативный `commit()`-плагин.
- Никаких `localStorage`/`sessionStorage`/`IndexedDB` в коде адаптера нет.
  Web-fallback официальных npm-плагинов исключён из Android-бандла (throwing-заглушки
  в `scripts/build-android.mjs`), а ненативный запуск отклоняется до обращения к
  плагинам. Внешний долг: общий `src/ui/hangar/campaign-ui.ts` использует
  `sessionStorage` для транзиентного флага стартового экрана; файл не входит в зону
  Android-адаптера и не менялся. Для полного отсутствия browser storage в WebView его
  нужно перевести на память/порт отдельной задачей.
- `lifecycle.onPause` использует `App.addListener('appStateChange')` (`isActive === false`)
  и дублирует паузу на `visibilitychange`/`pagehide`; возвращает идемпотентный
  unsubscribe. `dispose()` снимает все подписки (включая поздно разрешившиеся handles)
  и переводит адаптер в `disposed`. `ready()` — локальный no-op.
  `fullscreen` недоступен: `capabilities.fullscreen === false`,
  `fullscreen.toggle()` отклоняется `AndroidFullscreenUnsupportedError`. Capacitor
  StatusBar не устанавливался и не подменяет fullscreen.
- `AndroidHost` — инъектируемый порт (Capacitor/Preferences/App); тесты используют
  fake с управляемыми задержками/ошибками. Официальные defaults загружаются лениво.

### 4. Нативная подготовка РСЯ, MyTracker и биллинга

Проверены официальные источники и артефакты (28.12.2026):

- Yandex Mobile Ads SDK: quick-start
  https://ads.yandex.com/helpcenter/en/dev/android/quick-start предписывает Maven
  `https://ads.maven.yandex.net/` (группы `com.yandex.android`, `com.yandex.ads`),
  зависимость `com.yandex.android:mobileads:8.8.1`. POM 8.8.1 подтверждает транзитивный
  `io.appmetrica.analytics:analytics [8.5.1,9.0.0)`; отдельно AppMetrica не добавляется.
  AAR 8.8.1 не содержит manifest appId/ключа: идентификатор приложения — `applicationId`,
  рекламные места передаются в `AdRequest.Builder(adUnitId)`. Поэтому фиктивные
  `yandex_ads_app_id` meta-data/ресурс не добавлялись.
- MyTracker: Maven Central `com.my.tracker:mytracker-sdk:3.6.0` (POM/AAR загружены и
  изучены). AAR не содержит manifest API-key meta-data. Публичная сигнатура в
  `classes.jar`: `public static void initTracker(String, android.app.Application)`;
  также есть `trackEvent(String)`, `trackEvent(String, Map<String,String>)` и др.
  В репозитории только строковый плейсхолдер `mytracker_api_key`; реальный tracker id
  должен приходить из локального/CI-секрета в будущем нативном мосте.
- Manifest: `INTERNET`, `ACCESS_NETWORK_STATE`, `AD_ID` (явно, хотя AAR обоих SDK
  добавляют его сами), `usesCleartextTraffic="false"`,
  `com.yandex.mobile.ads.AUTOMATIC_SDK_INITIALIZATION=false`. Автоинициализация
  выключена, пока нет consent-потока и нативного кода; `MyTracker.initTracker` никто
  не вызывает. Реальных ключей/токенов в репозитории нет.
- MyTracker 3.6.0 POM тянет `com.android.billingclient:billing [9.1.0,10.0.0)` и др.;
  это его транзитивные зависимости, не наша реализация биллинга. Биллинг магазина
  (выбор Google Play Billing/иного магазина, серверная проверка чеков, идемпотентная
  выдача) остаётся отдельным этапом.

### 5. План нативного моста (ещё не написан)

Класс, например `android/app/src/main/java/com/sector07/war/Sector07CommercePlugin.java`,
аннотировать `@CapacitorPlugin(name = "Sector07Commerce")`; методы `@PluginMethod`
выполнять на main thread и возвращать типизированные ошибки, не фейковый успех.
Проверенные по AAR 8.8.1 сигнатуры для реализации:

- Инициализация: `YandexAds.initialize(Context, InitializationListener)` после
  consent-настройки (`YandexAds.setUserConsent`, `setLocationTracking`,
  `setAgeRestricted`, при необходимости) — только нативно, не в web/VK/Playgama.
- Rewarded: `new RewardedAdLoader(Context)`,
  `loadAd(AdRequest, RewardedAdLoadListener)` (`onAdLoaded(RewardedAd)`,
  `onAdFailedToLoad(AdRequestError)`), `RewardedAd.setAdEventListener(...)`
  (`onAdShown`, `onAdFailedToShow(AdError)`, `onAdDismissed`, `onAdClicked`,
  `onAdImpression`, `onRewarded(Reward)`), `RewardedAd.show(Activity)`. Награда в JS —
  только по подтверждённому `onRewarded` и ровно один раз на транзакцию; закрытие без
  reward не награждает; ошибка/ранний close не дают награду; освобождать listener.
- Interstitial: `new InterstitialAdLoader(Context)`,
  `loadAd(AdRequest, InterstitialAdLoadListener)`, `InterstitialAd.setAdEventListener(...)`
  (`onAdShown`, `onAdFailedToShow`, `onAdDismissed`, `onAdClicked`, `onAdImpression`),
  `show(Activity)`; только на естественных паузах, с cooldown и паузой/мьютом игры.
- Banner: `new BannerAdView(Context)`, `setAdSize(BannerAdSize.sticky/inline/fixed(...))`,
  `setBannerAdEventListener(...)`, `loadAd(new AdRequest.Builder(adUnitId).build())`,
  `destroy()`; нативный view поверх WebView, а не фейковый DOM-баннер.
- MyTracker: `MyTracker.initTracker(trackerId, getApplication())` (или `Application`
  в `onCreate`), далее типизированные события; без PII/токенов/recovery-кода в логах.
- События/результаты моста → `notifyListeners`/resolve/reject; JS-порт реализует
  `AdsPort`/аналитику и контракт «награда ровно один раз» (ADR 0002/0009, skill
  platform integration). Пока моста нет, адаптер не объявляет рекламу доступной.

### 6. Что сознательно не сделано

- Не писали Java/Kotlin-классы с ненативным API «на глаз»: без Android SDK/компиляции
  любой такой файл был бы непроверяемым. Вместо этого — точный план и проверенные
  сигнатуры; `MainActivity` остаётся стандартным Capacitor.
- Не добавляли AppMetrica как отдельный SDK, Google Mobile Ads, mediation-адаптеры,
  Firebase, Play Billing код и прочие SDK.
- Не добавляли manifest-ключи `yandex_ads_app_id`/`mytracker_api_key` как meta-data:
  официальные AAR 8.8.1/3.6.0 их не читают. Строковый плейсхолдер MyTracker — только
  заготовка для будущего явного чтения в нативном коде.

## Последствия и проверка

Плюсы: Android-контур реально начат, сборка/синк воспроизводимы без Android SDK,
адаптер изолирован и покрыт тестами, нативные зависимости зафиксированы по официальным
источникам, ограничения явны. Минусы: APK не собран; нативный Gradle-конфиг не
компилировался; реклама/аналитика/биллинг не работают; `appId` временный; Capacitor 9
требует JDK 21 (локально JDK 17) и Android SDK 37. Следующий шаг — установить SDK/JDK 21,
собрать debug APK, проверить слияние manifest и транзитивные зависимости, затем
реализовать нативный мост и consent-поток.

Проверки этого среза: `npm run build:android`, `npm run android:sync`, unit/build-contract
тесты `src/platform/android`, полный `npx tsc --noEmit`, lint/format своих файлов,
`npm run arch:check`; сборки web/VK/Playgama и проверка отсутствия Capacitor-модулей.
Нативная компиляция, Gradle-задачи, ad-hoc/эмулятор, реальные РСЯ/MyTracker/биллинг —
**не выполнялись**.
