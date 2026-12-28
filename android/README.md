# WAR · Сектор 07 — Android (Capacitor)

Статус: **каркас Android-контура начат и проверен в web/CLI-части; нативный APK не собирался и не компилировался.**
Рекламные/аналитические SDK подготовлены частично: Maven-зависимости и manifest-разрешения добавлены, но
нативные вызовы РСЯ/MyTracker и биллинг ещё не реализованы. Не считать этот каталог готовым к публикации.

## Что уже есть

- Официальный Android-проект сгенерирован `npx cap add android` (Capacitor 9.2.1):
  `android/app/build.gradle`, `android/variables.gradle`, Gradle wrapper 9.8.2, AGP 9.4.1,
  `MainActivity extends BridgeActivity`, стандартные ресурсы/иконки Capacitor.
- `npm run build:android` собирает изолированный web-артефакт `dist/android` через
  `scripts/build-android.mjs` (`GAMEKIT_PLATFORM=android`, Vite 8.4.6 in-process).
- `npm run android:sync` запускает `scripts/android-sync.mjs`: сборку + официальный
  `cap sync android` (Node `child_process.spawn`, `shell: false`, без POSIX-синтаксиса).
  Команда скопировала web-ассеты в `android/app/src/main/assets/public` и подключила
  официальные плагины `@capacitor/app@9.0.3`, `@capacitor/preferences@9.0.3`.
- `src/platform/android/` — типизированный адаптер `WarPlatform`/`WebPlatformContract`:
  `onlineTransport: 'own-server'`, Capacitor Preferences как единственное хранилище,
  App `appStateChange` + visibility/pagehide для паузы, честный отказ от fullscreen,
  отсутствие `localStorage`/`sessionStorage`/`IndexedDB` в коде адаптера.
- В `android/app/build.gradle` добавлены только две официальные нативные зависимости:
  `com.yandex.android:mobileads:8.8.1` и `com.my.tracker:mytracker-sdk:3.6.0`.
  В `android/build.gradle` добавлен официальный Maven-репозиторий РСЯ
  `https://ads.maven.yandex.net/` с ограничением групп, как в quick-start.
- `android/app/src/main/AndroidManifest.xml`: `INTERNET`, `ACCESS_NETWORK_STATE`, `AD_ID`,
  `usesCleartextTraffic="false"`, автоматическая инициализация Yandex Mobile Ads выключена
  (`com.yandex.mobile.ads.AUTOMATIC_SDK_INITIALIZATION=false`). Реальных ключей/токенов нет.
- `android/app/src/main/res/values/sdk_placeholders.xml`: строковый плейсхолдер
  `mytracker_api_key = REPLACE_WITH_MYTRACKER_API_KEY` (пока никем не читается).

## Версии и источник

| Компонент | Версия | Источник |
| --- | --- | --- |
| `@capacitor/core`, `@capacitor/cli`, `@capacitor/android` | `9.2.1` | npm, точные версии |
| `@capacitor/preferences`, `@capacitor/app` | `9.0.3` | npm, точные версии |
| Yandex Mobile Ads SDK (РСЯ) | `8.8.1` | официальный quick-start https://ads.yandex.com/helpcenter/en/dev/android/quick-start и AAR из `ads.maven.yandex.net` |
| MyTracker Android SDK | `3.6.0` | Maven Central (`maven-metadata.xml`), POM/AAR проверены локально |
| Gradle wrapper / AGP | `9.8.2` / `9.4.1` | официальный шаблон Capacitor 9.2.1 |
| compileSdk / targetSdk / minSdk | `37` / `37` / `26` | `android/variables.gradle` |

Требования Yandex Mobile Ads 8.8.1 по документации (AGP >= 8.7, compileSdk >= 34,
minSdk >= 21) перекрываются шаблоном Capacitor. MyTracker 3.6.0 требует minSdk >= 21.
Официальные пакеты Capacitor требуют Node >= 24 (локально 24.22.1); Vite остался 8.4.6,
конфликта зависимостей нет (`npm ls vite` показывает один 8.4.6).

## Команды

```powershell
npm run build:android   # dist/android: web-сборка + проверка изоляции артефакта
npm run android:sync    # build:android + cap sync android (web-ассеты и плагины)
npx vitest run src/platform/android
```

`cap sync` не компилирует APK и не требует Android SDK. Для нативной сборки в среде
разработчика нужны Android SDK Platform 37, Build Tools, `ANDROID_HOME`/`local.properties`
и JDK 21: официальный шаблон Capacitor 9.2.1 задаёт `sourceCompatibility`/`targetCompatibility`
`JavaVersion.VERSION_21` в `android/app/capacitor.build.gradle`, а в `capacitor/build.gradle`
используется AGP 9.4.1. В текущей среде есть только JDK 17 и **нет** Android SDK/adb/Gradle,
поэтому `./gradlew :app:assembleDebug` не запускался.

`cap sync` создаёт игнорируемые git копии в `android/app/src/main/assets/public`,
`assets/capacitor.*.json`, `res/xml/config.xml` и `capacitor-cordova-android-plugins/`.
Корневые `eslint.config.js`/`.prettierignore` пока не исключают эти сгенерированные
копии, поэтому после `android:sync` общий `npm run lint`/`format:check` будет ругаться
на минифицированные ассеты, пока владелец конфигов не добавит
`android/app/src/main/assets/public/**`, `android/app/src/main/assets/*.json` и
`android/app/src/main/res/xml/config.xml` в ignore. В этом срезе после проверки sync
сгенерированные копии удалены, чтобы рабочее дерево проходило общий lint/format.

## Provisional appId

`com.sector07.war` — **временный** package name. До регистрации в магазине/РСЯ/MyTracker
его нужно согласовать и заменить согласованно:

1. `capacitor.config.ts` → `appId`.
2. `android/app/build.gradle` → `namespace` и `applicationId`.
3. `android/app/src/main/res/values/strings.xml` → `package_name`, `custom_url_scheme`.
4. `android/app/src/main/java/com/sector07/war/MainActivity.java` → `package` и путь каталога.
5. `config/platforms/android.json` → `appId`, `appIdStatus`, описание.
6. `src/platform/android/platform-build.test.ts` → ожидаемые строки тестов.

После этого `npm run android:sync` (он не перезаписывает manifest/build.gradle, но
перегенерирует `capacitor.build.gradle` и копии ассетов).

## Настройки SDK без секретов

**Yandex Mobile Ads 8.8.1.** В AAR и официальном quick-start нет manifest appId или
meta-data с ключом: идентификатор приложения — это `applicationId`/пакет, зарегистрированный
в РСЯ, а рекламные места передаются в будущих запросах как `adUnitId`. Поэтому
`@string/yandex_ads_app_id` и фиктивный meta-data не добавлялись. Ключ/токен для РСЯ в
клиент не кладётся. Автоинициализация намеренно выключена, пока нет согласия на обработку
данных и нативного моста; будущий мост должен явно вызвать `YandexAds.initialize(...)`
на main thread после consent-настройки.

**MyTracker 3.6.0.** API-ключ (tracker id) не читается из manifest: в AAR его нет.
Официальный публичный метод — `MyTracker.initTracker(String trackerId, Application)`
(сигнатура проверена в `classes.jar` 3.6.0). В репозитории лежит только заведомо
непригодный плейсхолдер `REPLACE_WITH_MYTRACKER_API_KEY` в `sdk_placeholders.xml`.
Будущий нативный мост должен получать tracker id из локальной конфигурации/CI-секрета
(например, untracked `android/local.properties` или переменная окружения сборки,
проброшенная в `BuildConfig`/ресурс) и вызывать `initTracker` только на Android-слое.
Реальный ключ в git, JS-бандл, web/VK/Playgama или логи не попадает.

Транзитивные зависимости: `mobileads:8.8.1` приносит `io.appmetrica.analytics:analytics`
(диапазон `[8.5.1,9.0.0)`) как runtime-зависимость; отдельно AppMetrica не подключалась
и не настраивалась. `mytracker-sdk:3.6.0` приносит свои billing/installreferrer/
play-services зависимости. Это не наша биллинговая интеграция и не проверялось компиляцией.

## Хранилище и жизненный цикл адаптера

Фасад `AndroidSyncStorage` читает 17 ключей — те же, что VK/Playgama, плюс обязательный
для собственного сервера `sector07.online.recovery.v1`: Android использует гостевой
вход/восстановление на своём сервере, а не Playgama Bridge. Токен доступа остаётся
только в памяти `OnlineIdentity`; в Preferences лежит только recovery-креденшел.

`setItem(key, value)` синхронно обновляет кэш и ставит запись в очередь по ключу:
непустое значение → `Preferences.set`, пустая строка → `Preferences.remove` (семантика
очистки как в VK/Playgama). Ошибки не бросаются из синхронного метода, а логируются и
видны в `adapter.storageStatus` / `onChange`: `pendingWrites`, `acceptedWrites`,
`rejectedWrites`, `lastWriteState`, `lastRejectedKey`, `lastError`.

**Честная durability:** в `@capacitor/preferences@9.0.3` Android-реализация вызывает
`SharedPreferences.Editor.apply()` и сразу.resolve'ит промис. `apply()` обновляет память
процесса и лишь планирует запись на диск без подтверждения. Поэтому `durability` всегда
`'unconfirmed'`; `acceptedWrites` означает принятую заявку плагином, а не гарантию
сохранения после убийства процесса. Для строгого `commit()`/собственного нативного
хранилища нужен отдельный нативный плагин и отдельная проверка на устройстве.

`init()` динамически импортирует официальные пакеты и до чтения Preferences проверяет
`Capacitor.isNativePlatform()`, `getPlatform() === 'android'`, наличие плагинов
`Preferences` и `App`. В обычном браузере/предпросмотре он отклоняет запуск типизированной
`AndroidPlatformError('runtime-unavailable')`, чтобы WarApp показал экран ошибки, а не
перешёл на localStorage-реализацию Preferences. Ошибки чтения/формата отклоняют `init`
с `storage-preload-failed` и не оставляют пустой кэш как «новый профиль».

`lifecycle.onPause` подписывается на `App.addListener('appStateChange', ...)` и вызывает
обработчик только при `isActive === false`, плюс дублирует паузу на
`visibilitychange`/`pagehide`. Возвращаемая функция идемпотентна; `dispose()` снимает все
активные подписки и делает дальнейшие `init`/`storage`/`onPause` типизированно
недоступными. `ready()` — локальный no-op. `capabilities.fullscreen === false`,
`fullscreen.toggle()` отклоняется `AndroidFullscreenUnsupportedError`.

Официальные npm-плагины содержат динамические web-fallback модули (`./web`). В
`scripts/build-android.mjs` для Android-артефакта они заменяются маленькими
заглушками, которые бросают ошибку: нативные регистрация и вызовы Capacitor не
меняются, а браузерный код Preferences (`localStorage`) и App в `dist/android` не
попадает. Это дополнительная защита к проверке `isNativePlatform()` в адаптере.
`dist/android` не содержит `localStorage`/`indexedDB` и маркеров Playgama/VK; в
`dist/web`, `dist/vk`, `dist/playgama` нет модулей/строк Capacitor — всё это проверяют
`scripts/build-android.mjs` и `src/platform/android/platform-build.test.ts`.

Внешний долг вне зоны Android-адаптера: общий `src/ui/hangar/campaign-ui.ts` хранит
транзиентный флаг «Осмотреть ангар» в `sessionStorage` (не профиль и не критические
данные). Этот файл принадлежит другому владельцу и здесь не менялся; для строгого
«никакого browser storage в Android WebView» его нужно перевести на память/порт
отдельной задачей.

## Что осталось до реальных РСЯ / MyTracker / биллинга / APK

1. Установить Android SDK Platform 37 + Build Tools, JDK 21, задать SDK path; выполнить
   `./gradlew :app:assembleDebug` и только потом исправлять возможные ошибки зависимостей.
   Проверить слияние manifest и конфликт версий транзитивных AndroidX/AppMetrica/MyTracker.
2. Реализовать нативный Capacitor-плагин (план и проверенные сигнатуры — в
   `docs/adr/0010-android-capacitor-foundation.md`), затем типизированный JS-порт
   `AdsPort`/аналитики. Не выдавать `unavailable`/ошибку за успешный показ или награду.
3. Настроить consent (РСЯ privacy policy, рекламный идентификатор, возрастные/детские
   ограничения, 152-ФЗ/политика конфиденциальности), включить ручную инициализацию
   `YandexAds.initialize` только после согласия; проверить тестовые ad unit id на устройстве.
4. Создать приложение и tracker в РСЯ/MyTracker, выдать реальные ad unit id и tracker id
   через локальные/CI-секреты; инициализировать `MyTracker.initTracker` нативно; события
   аналитики — только типизированные, без PII/токенов/recovery-кода.
5. Выбрать и реализовать биллинг магазина (с серверной проверкой чеков и идемпотентной
   выдачей прав); в этом каркасе биллинга нет.
6. Проверить сохранение прогресса на реальном устройстве (включая kill process), паузу
   при сворачивании/рекламе, HTTPS/WSS собственного сервера, восстановление гостя,
   WebGL2/производительность WebView, подпись release и стор-требования.

## Проверено / не проверено

Проверено в этой среде:

- `npm run build:android` — PASS (Vite 8.4.6, 165 modules; `dist/android` с
  `index.html`, `assets/*.js|css`, `.vite/gamekit-modules.json`; официальные Capacitor
  модули и Android-адаптер присутствуют, Playgama/VK SDK и модулей нет).
- `npx cap add android` и `npm run android:sync` — PASS (Capacitor CLI 9.2.1, найдены
  плагины `@capacitor/app@9.0.3`, `@capacitor/preferences@9.0.3`; web-ассеты скопированы).
- `npx vitest run src/platform/android` — PASS (43 теста: 32 unit-теста
  адаптера/хранилища + 11 build-contract тестов).
- Web/VK/Playgama артефакты после пересборки не содержат модулей/строк Capacitor-адаптера.

НЕ проверено:

- Компиляция Java/Kotlin, разрешение Gradle-зависимостей и слияние manifest, запуск на
  эмуляторе/устройстве, получение/показ рекламы, доставка событий MyTracker, биллинг,
  подпись и сборка APK/AAB. `npx cap sync` — это копирование/обновление плагинов, а не
  доказательство нативной сборки.
