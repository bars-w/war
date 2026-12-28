# ADR 0014 — Android AdsPort: JS-обёртка над нативным плагином `Sector07Ads` и consent-store

- **Статус:** JS-порт, consent-хранилище и unit-тесты на fake native реализованы. В `src/platform/android/index.ts`, Android-commerce композицию, магазин и UI **не подключены**; APK не пересобирался; устройство/эмулятор и реальные РСЯ/MyTracker не проверялись.
- **Дата:** 29.12.2026.
- **База:** HEAD `69b0062`; нативный `Sector07AdsPlugin.java` уже скомпилирован в debug APK и не изменялся; Capacitor core 9.2.1.
- **Связанные документы:** [ADR 0002](0002-commerce-boundaries.md), [ADR 0009](0009-playgama-commerce-adapters.md), [ADR 0010](0010-android-capacitor-foundation.md), [ADR 0012](0012-vk-ads-adapter.md), [порт коммерции](../../src/platform/contracts/commerce.ts).

## Контекст

В Android-контуре уже есть скомпилированный нативный мост `Sector07AdsPlugin` (`@CapacitorPlugin(name = "Sector07Ads")`, зарегистрирован в `MainActivity.onCreate` до `super.onCreate`) и порт `AdsPort` в `src/platform/contracts/commerce.ts`. До этого среза JS-обёртки не было: `AndroidPlatformAdapter` не создавал `AdsPort`, а `@commerce` для всех сборок указывал на `commerce-none`. Нужен был минимальный адаптер за существующим портом и отдельное consent-хранилище без изменения чужих файлов и без реального SDK/DOM в тестах.

## Решение

### 1. Добавленные файлы (только новые)

- `src/platform/android/sector07-ads-native.ts` — узкий типизированный порт `AndroidAdsNative` с точными сигнатурами Java-плагина, runtime-проверка формы `isAndroidAdsNative`, ленивый официальный загрузчик `loadOfficialAndroidAdsNative()`.
- `src/platform/android/android-ads-adapter.ts` — `AndroidAdsAdapter implements AdsPort`, опции, коды ошибок, маппинг исходов, таймауты, очередь hide/dispose.
- `src/platform/android/ads-consent.ts` — `AdsConsentStore` поверх синхронного `{getItem, setItem}` и фиксированный ключ.
- `src/platform/android/android-ads-adapter.test.ts` — 105 тестов на fake native.
- `src/platform/android/sector07-ads-native.test.ts` — 10 тестов загрузчика/регистрации с mock `@capacitor/core` (без реального Capacitor/DOM).
- `src/platform/android/ads-consent.test.ts` — 27 тестов consent-store.
- `docs/adr/0014-android-ads-port.md` — этот документ.

Существующие `src/platform/android/{index,storage,host,errors,test-double,platform-build.test}.ts`, `android/**`, `package.json`, `src/app/**`, `src/ui/**`, `vite.config.ts`, `src/features/online/**` и чужие незакоммиченные изменения не трогались; `git commit/reset/stash` не выполнялись. Android-сборка и её проверка (`buildAndroidArtifact`/`platform-build.test.ts`) остаются зелёными; новые модули никем не импортированы из entrypoint/composition и потому в артефакты пока не попадают.

### 2. Точный контракт нативного плагина (из `Sector07AdsPlugin.java`)

Плагин: `@CapacitorPlugin(name = "Sector07Ads")`, все методы — `@PluginMethod public void ...(PluginCall call)` (Capacitor JS-прокси возвращает Promise; ошибка — отклонённый Promise с фиксированным `code`, сообщение произвольное и адаптером не читается/не логируется/не возвращается).

| JS-метод | Аргументы (ключи `PluginCall`) | Resolve (поля `JSObject`) | Reject `code` из Java |
|---|---|---|---|
| `initialize` | `{ consent: boolean, locationTracking?: boolean = false, ageRestricted?: boolean = false }` | `statusResult(status)`: `{ adsInitialized: boolean, consentGranted: boolean, trackerConfigured: boolean, trackerInitialized: boolean, status: string }`. Успешные `status`: `initialized`, `already_initialized`, `ads_initialized_tracker_failed`; также возможны `not_initialized` и `consent_declined` (последний — только при `consent=false`) | `consent_required` (нет boolean `consent`), `destroyed`, `no_activity`, `ads_consent_failed`, `initialization_in_progress`, `ads_init_failed` |
| `getStatus` | нет | `statusResult(destroyed ? "destroyed" : "ok")` + `{ rewardedBusy: boolean, interstitialBusy: boolean, bannerVisible: boolean, bannerLoading: boolean }` | в Java всегда resolve |
| `showRewarded` | `{ adUnitId: string }` (обязателен, trim) | только в `onAdDismissed`: `{ completed: boolean, dismissed: true, rewardType: string, rewardAmount: number }`; `completed=true` только если до закрытия пришёл `onRewarded` с non-null `Reward` | `ad_unit_required`, `destroyed`, `consent_required`, `not_initialized`, `no_activity`, `busy`, `rewarded_load_failed`, `rewarded_show_failed` |
| `showInterstitial` | `{ adUnitId: string }` (обязателен, trim) | только в `onAdDismissed`: `{ shown: true, dismissed: true }`; естественное закрытие | `ad_unit_required`, `destroyed`, `consent_required`, `not_initialized`, `no_activity`, `busy`, `interstitial_load_failed`, `interstitial_show_failed` |
| `showBanner` | `{ adUnitId: string, position?: "top" \| "bottom" = "bottom" }`; Java: `"top".equalsIgnoreCase(position) ? "top" : "bottom"`; **никакого `placement`/`variant` в Java нет** | в `onAdLoaded`: `{ loaded: true, position: "top" \| "bottom" }`; баннер остаётся на экране до `hideBanner`/уничтожения Activity | `ad_unit_required`, `destroyed`, `consent_required`, `not_initialized`, `no_activity`, `busy`, `no_content_view`, `banner_create_failed`, `banner_load_failed`, `banner_cancelled` (при `hideBanner` во время загрузки) |
| `hideBanner` | нет | `{ hidden: boolean }`: `true`, если баннер был видим или ещё загружался | `destroyed` |

Важные факты Java, учтённые в адаптере:

- `getStatus()` **не возвращает поддерживаемые форматы**. Он сообщает только `adsInitialized`, `consentGranted`, `trackerConfigured`, `trackerInitialized`, `status: "ok" | "destroyed"` и четыре busy/visible-флага. Поэтому capability формата вычисляется как «адаптер `ready` + валидный `adUnitId` этого формата передан в опциях», а не из несуществующего поля.
- `initialize` без `consent` отклоняет `consent_required`. При `consent=false` Java не инициализирует SDK, но адаптер в этот метод с `false` не ходит вовсе (см. §4).
- Java держит один pending на rewarded и один на interstitial независимо; адаптер сериализует все полноэкранные показы одним слотом, как VK/Playgama-адаптеры.
- `onRewarded` без last `Reward`/без `onRewarded` → `completed:false`; `rewardType`/`rewardAmount` — сырые поля, адаптер их не возвращает и не логирует.
- `getStatus` при уничтоженном плагине возвращает `status:"destroyed"`, а не reject.

### 3. `AndroidAdsNative` и ленивая регистрация

`AndroidAdsNative` в `sector07-ads-native.ts` содержит ровно шесть методов с формами из таблицы: `initialize(options)`, `getStatus()`, `showRewarded({adUnitId})`, `showInterstitial({adUnitId})`, `showBanner({adUnitId, position?})`, `hideBanner()`. Экспортированы типы параметров/ответов (`AndroidAdsInitializeOptions`, `AndroidAdsPluginStatus`, `AndroidAdsStatus`, `AndroidAdsUnitRequest`, `AndroidAdsBannerRequest`, `AndroidAdsRewardedResponse`, `AndroidAdsInterstitialResponse`, `AndroidAdsBannerResponse`, `AndroidAdsHideBannerResponse`), имя плагина `ANDROID_ADS_PLUGIN_NAME = 'Sector07Ads'` и type guard `isAndroidAdsNative`.

`loadOfficialAndroidAdsNative()`:

1. Динамически импортирует `@capacitor/core` только в момент первого `initialize(true)` (type-only импорт в остальном модуле; `@capacitor/core` не входит в web/VK/Playgama бандлы).
2. Проверяет `Capacitor.isNativePlatform()`, `getPlatform() === 'android'`, `isPluginAvailable('Sector07Ads')`.
3. Вызывает официальный `registerPlugin<AndroidAdsNative>('Sector07Ads')` **без JS-реализации** (compile-time проверка типа через `CapacitorGlobal['registerPlugin']`), поэтому отсутствие нативного плагина не подменяется фейком.
4. При web/не-Android/отсутствии plugin header/исключении возвращает `null`; адаптер переходит в `failed` с `lastErrorCode = 'native_unavailable'` и не роняет игру.

Примечание: в `android/app/src/main/assets/capacitor.plugins.json` есть только `@capacitor/app` и `@capacitor/preferences`, но `Sector07AdsPlugin` регистрируется в `MainActivity.onCreate` до `super.onCreate`; `Bridge` включает `initialPlugins` в `JSExport.getPluginJS(plugins.values())`, который инжектит `window.Capacitor.PluginHeaders` при старте WebView. Поэтому на устройстве `isPluginAvailable('Sector07Ads')` должен быть `true`; на реальном устройстве это не проверялось, и загрузчик при любом расхождении безопасно вернёт `null`. В тестах `native` инжектируется fake-объектом; реальный `@capacitor/core` в Node не исполняется.

### 4. `AndroidAdsAdapter`: API, consent, статусы

```ts
new AndroidAdsAdapter({
  native,                    // AndroidAdsNative | null; undefined → ленивый официальный registerPlugin
  adUnitIds: { rewarded?, interstitial?, banner? },
  consent,                   // boolean | (() => boolean), опционально; НИКАКОГО default true
  locationTracking,          // default false, передаётся только при true
  ageRestricted,             // default false, передаётся только при true
  timeoutMs,                 // rewarded/interstitial, default 120_000 мс
  bannerTimeoutMs,           // showBanner/hideBanner, default 30_000 мс
  initTimeoutMs,             // каждый initialize/getStatus, default 30_000 мс
  bannerPosition,            // 'top' | 'bottom', default 'bottom' (иное → 'bottom')
  bannerPlacementPositions,  // { [placement]: 'top' | 'bottom' }, опционально
  logger,                    // { warn(message) }, только фиксированные строки
});
```

Публичные члены: `status: ServiceStatus`, `lastErrorCode: AndroidAdsErrorCode | null`, `capabilities()`, `initialize(consentGranted?: boolean): Promise<void>`, `showRewarded(requestId)`, `showInterstitial(requestId)`, `showBanner(placement)`, `hideBanner()`, `dispose()`. `implements AdsPort` проверено компилятором; `lastErrorCode` — дополнительная диагностика, не входящая в порт.

**Валидация `adUnitIds`.** `undefined`/отсутствующий ключ или `adUnitIds: null` → формат выключен (`capability=false`, `unavailable/unsupported`). Переданное значение обязано быть строкой; после trim длина 1..256, без пробельных/управляющих символов; иначе конструктор бросает `TypeError` (значение не печатается). Строки с краевым пробелом тримятся и в native уходят уже trim. Реальные id нигде не захардкожены и не логируются. Если не настроен ни один формат, `initialize(true)` не вызывает native вообще и остаётся `unavailable` (`lastErrorCode='unsupported'`).

**Consent и `initialize`.** `initialize` никогда не отклоняется и сам рекламу не показывает.

- Явный аргумент `initialize(true|false)` имеет приоритет над опцией `consent`; при аргументе `undefined` читается `consent` (boolean или функция, вызываемая на каждой попытке). Строго только литерал `true` означает согласие; `false`, отсутствие источника, throw из функции, не-boolean результат → отказ. Вызова `initialize()` без consent и опции → также отказ (никакого default acceptance).
- При отказе native `initialize` не вызывается; `phase='unavailable'`, `status='unavailable'`, `lastErrorCode='consent_required'`, все capability `false`. Если адаптер уже был `ready` (например, consent отозван через `initialize(false)`), состояние сбрасывается, generation инкрементируется, pending-операции завершаются без награды (`unavailable/consent_required` для баннера и fullscreen), а видимый/загружающийся баннер получает best-effort native `hideBanner()` (native `initialize` при этом всё равно не вызывается).
- При согласии: `phase='initializing'`, `status='initializing'`, capabilities `false`; затем ровно `native.initialize({ consent: true, ...опциональные true-флаги })` и после успеха `native.getStatus()`. Оба вызова ограничены `initTimeoutMs`. Готовность подтверждается только если:
  - `initialize` вернул объект с boolean-полями, `consentGranted === true`, `adsInitialized === true`, `status ∈ {initialized, already_initialized, ads_initialized_tracker_failed}`;
  - `getStatus` вернул все 9 полей корректных типов, `status === 'ok'`, `adsInitialized === true`, `consentGranted === true`.
  Тогда `phase='ready'`, `status='ready'`, capabilities = наличие валидного id для каждого формата; при хотя бы одном формате `ready`, иначе `unavailable/unsupported`. `ads_initialized_tracker_failed` не мешает рекламе (трекер — отдельная ответственность).
- Любой reject/timeout/malformed-ответ → `status='failed'`, `lastErrorCode` из безопасного словаря (см. ниже), capabilities `false`, фиксированный warn без сырых данных; игра не падает. После `failed` или `unavailable` следующий `initialize(true)` — новая попытка (новый generation, снова native `initialize` + `getStatus`). Параллельные вызовы во время `initializing` разделяют один Promise; для уже `ready` утвердительный вызов — no-op.
- `dispose()` во время `initialize` отменяет локальный таймер/ожидание, `initialize` резолвится, поздние ответы native игнорируются; адаптер терминален.

**Коды `AndroidAdsErrorCode`:** `invalid_request`, `not_initialized`, `unsupported`, `disposed`, `busy`, `duplicate_request`, `timeout`, `consent_required`, `native_unavailable`, `native_error`, `invalid_response`, `sdk_error`.

**Маппинг reject из native** (читается только `error.code` по allowlist; `message` никогда):

| `error.code` Java/Capacitor | Код адаптера | Статус исхода |
|---|---|---|
| `busy`, `initialization_in_progress` | `busy` | `failed` |
| `consent_required` | `consent_required` | `unavailable` |
| `not_initialized` | `not_initialized` | `unavailable` |
| `destroyed` | `disposed` | `failed` |
| `ad_unit_required` | `invalid_request` | `failed` |
| `no_activity`, `no_content_view`, `UNIMPLEMENTED`, `UNAVAILABLE` | `native_unavailable` | `unavailable` |
| `rewarded_load_failed`, `rewarded_show_failed`, `interstitial_load_failed`, `interstitial_show_failed`, `banner_load_failed`, `banner_create_failed`, `banner_cancelled`, `ads_init_failed`, `ads_consent_failed` | `sdk_error` | `failed` |
| неизвестный код, не-Error, синхронный throw | `native_error` | `failed` |

Если во время показа native сообщает `destroyed`, `not_initialized` или `consent_required`, адаптер дополнительно переводит себя в `failed` с этим `lastErrorCode` (capabilities `false`), чтобы UI перестал предлагать рекламу до нового `initialize(true)`. `busy`, load/show-ошибки и `no_activity` состояние `ready` не ломают. Для `initialize/getStatus` те же коды становятся `lastErrorCode` фазы `failed`; `ads_init_failed`/`ads_consent_failed` → `sdk_error`.

### 5. Исходы показов

**`showRewarded(requestId)`** → native `showRewarded({ adUnitId: adUnits.rewarded })`:

- `resolved` с `completed === true` (строгий boolean) → `{ requestId, status: 'completed' }` — единственный случай награды; `rewardType/rewardAmount` не покидают адаптер.
- `completed !== true` и `dismissed === true` → `{ requestId, status: 'dismissed' }` (без `errorCode`), в т.ч. `completed:false`, `completed:"true"`, `completed:1`.
- иной объект/не объект/бросающий getter → `failed/invalid_response`.
- reject → маппинг из таблицы (статус `failed` или `unavailable`), `errorCode` — код адаптера.

**`showInterstitial(requestId)`** → native `showInterstitial({ adUnitId: adUnits.interstitial })`:

- `shown === true && dismissed === true` → `completed` (естественное закрытие; Java резолвит только по `onAdDismissed`).
- `dismissed === true` без `shown === true` (например `{shown:false,dismissed:true}`) → `dismissed`.
- `shown:true, dismissed:false`, отсутствующие/не-boolean поля, не объект → `failed/invalid_response`.
- reject → как у rewarded; `interstitial_load_failed`/`interstitial_show_failed` → `failed/sdk_error`, `busy` → `failed/busy`, неизвестное → `failed/native_error`.

**Общие защиты fullscreen:**

1. `requestId` валидируется как непустая не-whitespace строка длины ≤160 без управляющих символов (<0x20, 0x7f); иначе `failed/invalid_request`, native не вызывается, id не расходуется.
2. Проверки готовности до отправки: `disposed` → `unavailable/disposed`; `idle`/`initializing` → `unavailable/not_initialized`; `unavailable` → `unavailable` с `unsupported` (нет id формата) либо `consent_required`/`native_unavailable`; `failed` → `unavailable` с `lastErrorCode`; формат без id → `unavailable/unsupported`. Это «до отправки» и id не расходует.
3. Один pending на rewarded+interstitial: второй полноэкранный запрос (включая тот же id) → `failed/busy`, его id не расходуется. Проверка busy раньше duplicate.
4. `requestId` одноразовый на весь срок жизни адаптера, общий для rewarded/interstitial: расходуется в момент вызова native (после всех проверок), даже если native синхронно бросил/отклонил/таймаутнул. Повтор → `failed/duplicate_request` без native-вызова. После `dispose` проверка disposed идёт раньше duplicate → `unavailable/disposed`.
5. Таймаут по умолчанию 120 000 мс (настраивается `timeoutMs`, положительное число, floor, иное → default). По таймауту pending очищается, исход `failed/timeout`; поздние resolve/reject поглощаются (обработчик reject всегда подключён — unhandled rejection нет) и состояние не меняют. Отмены нативного запроса в Java API нет; следующий показ с новым id разрешён, а native может ответить `busy` — это штатно станет `failed/busy`.
6. `dispose()` идемпотентен и терминален: pending fullscreen → `failed/disposed`, pending banner → `failed/disposed`, все таймеры очищаются, флаги/pending сбрасываются, поздние ответы игнорируются. После dispose: `show*` → `unavailable/disposed` (валидный id), `initialize`/`hideBanner` — безопасный no-op, native не вызывается (кроме cleanup-hide, инициированного самим dispose при видимом/загружающемся баннере).
7. Автопоказа нет: `initialize`, `getStatus`, `capabilities`, конструктор не вызывают show*. Адаптер не трогает mute/паузу/аудио/симуляцию — это остаётся у композиции (`CommerceController.onAdActivity`).

**`showBanner(placement)`** → native `showBanner({ adUnitId: adUnits.banner, position })`:

- `placement` — логическая метка для опционального `bannerPlacementPositions` (Map, копируется из own enumerable entries; prototype-ключи вроде `constructor` игнорируются). Если метки нет в map — берётся `bannerPosition` (default `bottom`). В native `placement` не передаётся: Java принимает только `adUnitId` и `position` (`top`/`bottom`); вариант/формат баннера native не поддерживает.
- `resolved {loaded:true, position:'top'|'bottom'}` → `{status:'shown'}`, локальный флаг `bannerVisible=true`.
- `resolved {loaded:false,...}` → `failed/sdk_error`; `loaded:true` без валидной position или иная форма → `failed/invalid_response`.
- reject → маппинг кодов: `banner_load_failed`/`banner_create_failed`/`banner_cancelled` → `failed/sdk_error`; `no_activity`/`no_content_view` → `unavailable/native_unavailable`; `busy` → `failed/busy`; `destroyed`/`not_initialized`/`consent_required` → как в таблице + перевод адаптера в `failed`.
- до готовности: `idle/initializing` → `unavailable/not_initialized`; нет banner id → `unavailable/unsupported`; consent denied → `unavailable/consent_required`; `failed` → `unavailable/lastErrorCode`.
- pending show → второй вызов `failed/busy`; уже подтверждённый видимый баннер → идемпотентно `{status:'shown'}` без native-вызова до `hideBanner()` (как VK/Playgama). Таймаут `bannerTimeoutMs` (default 30 000 мс, настраивается) → `failed/timeout`, pending очищается, поздний `loaded` игнорируется; следующий показ разрешён и может получить от native `busy`.

**`hideBanner()`** — сериализованная очередь, промис никогда не отклоняется:

- если есть pending show, сначала ждётся его завершение (исход show не меняется), затем при `ready` и поддержке баннера вызывается ровно один `native.hideBanner()`; после dispose/не-ready native не вызывается;
- `{hidden:true|false}` — валидный успех (false значит «скрывать было нечего»), предупреждений нет; malformed → фиксированный warn `banner hide not confirmed`;
- reject/синхронный throw → warn `banner hide failed` (если код `destroyed`/`not_initialized`/`consent_required`, адаптер также переходит в `failed`); таймаут `bannerTimeoutMs` → warn `banner hide timed out`; исключения logger подавляются;
- `showBanner` во время выполняющегося hide ждёт его, затем заново проверяет состояние и показывает;
- все warn имеют префикс `[android-ads] ` и фиксированный текст, без ad unit id, reward-полей, `error.message` и иных сырых данных.

### 6. Consent-store: ключ и политика

`src/platform/android/ads-consent.ts`:

```ts
export const ADS_CONSENT_STORAGE_KEY = 'sector07.ads.consent.v1';
export type AdsConsentDecision = 'granted' | 'denied';
export type AdsConsentState = 'granted' | 'denied' | 'unset' | 'invalid';
interface AdsConsentStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
class AdsConsentStore {
  constructor(storage: AdsConsentStorage);
  read(): AdsConsentState;
  write(decision: AdsConsentDecision): void;
  clear(): void;
  resolve(): boolean;
  requiresPrompt(): boolean;
}
```

- Пишутся только литералы `granted` или `denied` в единственный фиксированный ключ `sector07.ads.consent.v1`. `write` принимает только эти два значения (иначе `TypeError` до обращения к storage). `clear()` пишет `''` в тот же ключ — `AndroidSyncStorage` трактует пустую строку как `remove`, поэтому следов решения не остаётся.
- `read()`: `null`/`undefined`/`''` → `unset`; ровно `granted` → `granted`; ровно `denied` → `denied`; всё остальное (`true`, `1`, `GRANTED`, `' granted'`, JSON, пробелы и т.п.) → `invalid`. Никакого trim/приведения регистра/угадывания. Исключение storage из `read()` пробрасывается.
- `resolve()` — fail-closed политика для игры/адаптера: `true` только для литерала `granted`; `denied`, `unset`, `invalid` и throw из storage → `false`. `requiresPrompt()` → `true` для `unset`, `invalid` и throw; для `granted`/`denied` → `false`. `resolve()`/`requiresPrompt()` ничего не пишут и не спрашивают пользователя сами.
- PII, timestamp, userId, рекламные id, токены не сохраняются; хранилище не кэширует значение (каждый `read` идёт в storage).
- `clear`/`write`: ошибки `setItem` пробрасываются вызывающему (UI/композиция должна показать ошибку сохранения и не считать согласие сохранённым).

### 7. Что осталось подключить (следующие отдельные шаги, вне этого среза)

1. **Preload в `AndroidPlatformAdapter` — выполнено.** `ADS_CONSENT_STORAGE_KEY` добавлен в `ANDROID_SYNC_STORAGE_KEYS` (18 ключей) и покрыт тестами; остаётся UI сбора согласия и Android-композиция `AdsConsentStore`/`AndroidAdsAdapter` с реальными ad unit id.
2. **Android-commerce композиция** (новый Android-only файл, например `src/app/commerce-android.ts`, и переключение `@commerce` только для Android-сборки в `vite.config.ts`/`scripts/build-android.mjs` — отдельный шаг, не в этом срезе):
   - после успешного `platform.init()` получить `platform.storage`, создать `consentStore = new AdsConsentStore(storage)`; если `consentStore.requiresPrompt()` — показать consent UI (сейчас его нет; юридические тексты/152-ФЗ/политики не готовы); по явному выбору пользователя вызвать `consentStore.write('granted' | 'denied')`;
   - создать `new AndroidAdsAdapter({ adUnitIds: <реальные id из конфигурации/ресурсов сборки, не из репозитория>, consent: () => consentStore.resolve(), ... })`; реальных ad unit id в репозитории нет — без них все capability останутся `false`, что честно;
   - вызвать `await ads.initialize(consentStore.resolve())` (не блокируя запуск игры; `initialize` не rejects); при отказе consent native `initialize` не вызывается; при изменении решения пользователя вызывать `initialize(true/false)` соответственно; после `failed` — повторный `initialize(true)`;
   - передать `ads` в `CommerceController` (`ads`, `purchases`, ...), пробросить `onAdActivity` в существующий механизм временного подавления звука, `dispose()` вызывать из `WarCommerce.dispose()` (адаптер сам hide-ит видимый баннер best-effort);
   - баннеры подключать только если продукт их использует: `showBanner(placement)` по явному сценарию, `hideBanner()` при уходе с экрана; `placement` настраивается через `bannerPlacementPositions`.
3. **Награды и аналитика.** Начисление — только в `CommerceController` по `outcome.status === 'completed'` с точным `requestId` (идемпотентный журнал `reward:<requestId>`), не в адаптере. MyTracker инициализируется нативным плагином при `initialize(true)` при валидном tracker id; событий аналитики в JS-порте нет. Серверная проверка наград не входила в срез.
4. **Реальная проверка на устройстве** после подключения: consent granted/denied, initialize/retry, rewarded `onRewarded`/`onAdDismissed`/`onAdFailedToShow`, interstitial, banner top/bottom, hide во время загрузки, `busy` после таймаута, `destroyed` при пересоздании Activity, поведение при отсутствии сети/заполнения, отсутствие утечек и ложных наград.

### 8. Ограничения

- Устройство и эмулятор недоступны; проверялись только TypeScript strict, fake native в Node и отдельные сборки Vite. Реальный Capacitor-мост, РСЯ (Yandex Mobile Ads 8.8.1), MyTracker 3.6.0, сеть и рекламный инвентарь не проверялись; APK не пересобирался, нативный Java/Gradle/AndroidManifest не менялись.
- `@capacitor/core` в тестах замокирован; реальный `registerPlugin`/`PluginHeaders` на устройстве не исполнялся. Успешность `isPluginAvailable('Sector07Ads')` выведена из исходников Capacitor Android 9.2.1 (`MainActivity.registerPlugin` → `initialPlugins` → `Bridge.registerAllPlugins` → `JSExport.getPluginJS(plugins.values())` → `window.Capacitor.PluginHeaders`), но не подтверждена запуском.
- Адаптер — только транспорт исходов: без consent UI, без реальных ad unit id, без магазина/платежей/биллинга, без событий MyTracker, без автоматического скрытия баннера при уходе с экрана (это должен делать UI/композиция через `hideBanner`). Временное отключение звука остаётся за композицией.
- Новые модули пока не импортируются из entrypoint, поэтому в текущие артефакты не входят; после подключения в Android-композиции они появятся только в `dist/android` (импорт `@capacitor/core` — динамический только в `sector07-ads-native.ts`).

## Проверки этого среза

- `npx vitest run src/platform/android` — **6 файлов, 186/186 passed**: существующие 44 (storage 10, index 22, platform-build 12) + новые 142 (`android-ads-adapter.test.ts` 105, `ads-consent.test.ts` 27, `sector07-ads-native.test.ts` 10). Покрыто: consent true/false/option/provider/revoke, валидация id, initialize error/timeout/retry, getStatus errors/malformed, capability по форматам, rewarded completed только при `completed===true` и dismissed/failed/invalid/busy/duplicate/timeout+late resolve/reject/dispose, interstitial completed/dismissed/malformed/errors/timeout/dispose, banner shown/position/mapping/unsupported/busy/timeout/hide/очередь hide-show/dispose/revoke, отсутствие сырых сообщений/наград в исходах и warn, consent-store ключ/значения/invalid/clear/throw.
- `npx tsc --noEmit` — exit 0 (весь проект, включая новые файлы).
- `npx eslint <6 новых файлов> --max-warnings=0` — без ошибок/предупреждений; `npx prettier --check <6 новых файлов>` — passed.
- `npm run arch:check` — `no dependency violations found (264 modules, 1035 dependencies cruised)`.
- Изолированные сборки в gitignored `artifacts/qa-android-ads/`: `GAMEKIT_OUT_DIR=artifacts/qa-android-ads/android node scripts/build-android.mjs` — exit 0, встроенная верификация Android-артефакта прошла (166 модулей в audit), `adsHits=0`; `build:vk` (170 модулей), `build:playgama` (171), web `vite build` (159) — exit 0, по 0 вхождений новых ads-модулей и 0 модулей `src/platform/android/**`/`@capacitor/**`. Существующие `dist/*` не перезаписывались этими проверками.
- Внешние незакоммиченные изменения дерева (арт/каталог/AUTOPILOT/package.json и работа других субагентов в `src/app/**`, `src/ui/**`, `vite.config.ts`, `src/features/online/**`) не изменялись; своих изменений в отслеживаемых файлах нет — только перечисленные новые файлы.
