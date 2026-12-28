# ADR 0012 — VK Ads adapter: реклама VK Games через VK Bridge 3.1.0

- **Статус:** принято; адаптер реализован и покрыт unit-тестами на fake bridge. В VK-композицию, магазин и UI **не подключён**; реальный VK QA (тестовые/боевые показы, отмена, баннеры) не выполнялся.
- **Дата:** 28.12.2026.
- **База:** HEAD `8395358`, установленный официальный `@vkontakte/vk-bridge@3.1.0`.
- **Связанные документы:** [ADR 0002](0002-commerce-boundaries.md), [ADR 0009](0009-playgama-commerce-adapters.md), [порт коммерции](../../src/platform/contracts/commerce.ts).

## Контекст

В `src/platform/contracts/commerce.ts` уже есть `AdsPort` и типы `AdOutcome`, `BannerOutcome`, `AdCapabilities`. Эталон семантики — [PlaygamaAdsAdapter](../../src/platform/playgama/playgama-ads-adapter.ts). Для VK-сборки нужен реальный адаптер за тем же портом, но VK Bridge устроен иначе: реклама вызывается методами `bridge.send(...)`, возвращающими Promise, событий состояния рекламы нет. Документация VK переехала с `dev.vk.com` на `dev.vk.ru` (старые адреса `/ru/method/...` отдают 404).

Цель ADR — зафиксировать проверенные официальные сигнатуры/семантику и границу между адаптером и будущей VK-композицией, не выдумывая награды, платежи, баннеры или поведение SDK.

## Решение

### 1. Граница и публичное API

Добавлены только новые файлы:

- `src/platform/vk/vk-ads-adapter.ts` — `VkAdsAdapter implements AdsPort`, типы `VkAdsBridge`, `VkAdsAdapterOptions`, `VkAdsErrorCode`, `VkAdsLogger`, константы таймаутов;
- `src/platform/vk/vk-ads-adapter.test.ts` — fake bridge, 100 тестов;
- `docs/adr/0012-vk-ads-adapter.md` — этот документ.

Существующие `src/platform/vk/index.ts`, `storage.ts`, `transport.ts`, `errors.ts`, контракты, Playgama, app/UI не изменялись. Импорт `@vkontakte/vk-bridge` остаётся только в `src/platform/vk/**`; адаптер не использует DOM/window. SDK-импорт только типовой плюс default `officialBridge` как значение по умолчанию; compile-time проверка `const officialBridgeForAdapter: VkAdsBridge = officialBridge` гарантирует совместимость `send` с установленной версией. Пока модуль никем не импортирован из entrypoint/композиции, он не попадает в артефакты.

```ts
new VkAdsAdapter({
  bridge,              // VkAdsBridge | null, по умолчанию officialBridge из @vkontakte/vk-bridge@3.1.0
  timeoutMs,           // fullscreen show Promise; default 120_000 мс
  checkTimeoutMs,      // каждый VKWebAppCheckNativeAds в initialize(); default 15_000 мс
  bannerTimeoutMs,     // show/hide баннера; default 30_000 мс
  useWaterfall,        // только для reward; default true (как в VK)
  bannerLocation,      // 'top' | 'bottom', default 'bottom', иное значение → 'bottom'
  bannerEnabled,       // предлагать ли баннеры; default true
  logger,              // { warn(message): void }, опционально; только фиксированные сообщения
});
```

`VkAdsBridge` — узкий `send`-подобный интерфейс с перегрузками ровно для четырёх методов (`VKWebAppCheckNativeAds`, `VKWebAppShowNativeAds`, `VKWebAppShowBannerAd`, `VKWebAppHideBannerAd`), типы запросов берутся из официального пакета (`CheckNativeAdsRequest`, `ShowNativeAdsRequest`, `ShowBannerAdRequest`). Возврат намеренно `Promise<unknown>`: адаптер сам валидирует форму ответа.

Публичные члены: `status: ServiceStatus`, `capabilities(): AdCapabilities`, `initialize(): Promise<void>`, `showRewarded(requestId)`, `showInterstitial(requestId)`, `showBanner(placement)`, `hideBanner()`, `dispose()`. Никакого автопоказа рекламы нет: `initialize()` вызывает только `VKWebAppCheckNativeAds`.

### 2. Проверенные официальные факты VK Bridge 3.1.0

Типы (`node_modules/@vkontakte/vk-bridge/dist/types/data.d.ts`):

- `ShowNativeAdsRequest = { ad_format: 'reward' | 'interstitial'; use_waterfall?: boolean }`;
- `CheckNativeAdsRequest` — та же форма;
- `ShowBannerAdRequest = { banner_location: 'top' | 'bottom'; banner_align?; layout_type?; height_type?; orientation?; can_close? }`;
- `VKWebAppShowNativeAds` → `{ result: true }` в типах; `VKWebAppCheckNativeAds` → `{ result: boolean }`;
- `VKWebAppShowBannerAd` / `CheckBannerAd` / `HideBannerAd` → `{ result: boolean; banner_width; banner_height; banner_location; layout_type; height_type; ... }`.

Runtime (`src/promisifySend.ts`): `bridge.send(method, props)` создаёт Promise и сопоставляет ответ по `request_id`; успешный ответ без `error_type` резолвит Promise, ответ с `error_type` (или `Failed`-событие) **отклоняет Promise структурированным объектом** `{ error_type, error_data, request_id? }`, а не `Error`. Поэтому таймаут обязателен: вне VK или при сбое хоста Promise может не завершиться.

Официальные страницы (проверены 28.12.2026):

- [VKWebAppShowNativeAds](https://dev.vk.ru/ru/bridge/VKWebAppShowNativeAds): `result: boolean` — «`true`, если реклама была показана, или `false` в ином случае». `catch` — ошибка обращения к платформе (например, некорректный `ad_format`). `use_waterfall` применим только к `reward`, значение по умолчанию `true`: разрешает использовать `interstitial`-материалы, если `reward`-материалов нет. Примечание: VK Bridge сам предзагружает материалы при старте и после показа; если предзагруженных нет, запрос на загрузку может задержать показ или не удаться.
- [VKWebAppCheckNativeAds](https://dev.vk.ru/ru/bridge/VKWebAppCheckNativeAds): `result: true` — предзагруженные материалы нужного вида есть; `false` — иначе (при этом Bridge может отправить запрос на загрузку). Проверка особенно важна для rewarded: по требованиям VK игра должна получить согласие пользователя, а `CheckNativeAds` помогает понять, можно ли показывать кнопку просмотра. VK рекомендует вызывать проверку периодически; адаптер сам таймеров опроса не заводит.
- [Как добавить рекламу в игру](https://dev.vk.ru/ru/games/monetization/ad/implementation): rewarded и interstitial — через `VKWebAppCheckNativeAds` + `VKWebAppShowNativeAds`; баннеры — через `VKWebAppShowBannerAd`. Пока игра не прошла модерацию, реклама идёт в тестовом режиме.
- [Рекомендации по показу рекламы](https://dev.vk.ru/ru/games/monetization/ad/recommendations): нельзя показывать рекламу при старте игры или автоматически вызывать её; rewarded — только по инициативе пользователя (кнопка + подтверждение с описанием награды); нужны собственные лимиты частоты; interstitial — на переходах между экранами, не в середине игрового процесса.
- [Первые шаги VK Bridge](https://dev.vk.ru/ru/bridge/getting-started): таблица кодов `client_error` для `error_data.error_code`: `1` Unknown error, `2` Missing required params, `3` Connection lost, `4` User denied, `5` Invalid params, `6` Unsupported platform, `9` background, `10` Requests limit reached, `11` Access denied, `12` Uninitialized App, `20` No ads. У `api_error` и `auth_error` другая структура/пространство кодов.

#### Семантика `result: true` для rewarded — важное ограничение

В официальной документации `VKWebAppShowNativeAds` **нет отдельного сигнала «пользователь досмотрел ролик до конца / награда начислена»**: описаны только `result: boolean` «реклама была показана» и отклонение Promise при ошибке платформы. Нет события `rewarded`, аналогичного Playgama. Поэтому:

- `completed` для `showRewarded` означает **«VK Bridge подтвердил показ рекламы (`result === true`)»** — это единственное подтверждение, которое предоставляет SDK, и только оно разрешает награду в композиции; `requestId` должен передаваться в журнал наград идемпотентно.
- `result: false`, любой reject, невалидный ответ, таймаут или dispose **никогда** не дают `completed`.
- Как именно VK сообщает о раннем закрытии rewarded (отдельный reject, `result:false` или всё равно `result:true`) в документации не сказано. Адаптер не выдумывает клиентскую проверку длительности/фокуса и не читает сырые тексты. Это обязательный пункт реального VK QA на тестовых показах; если VK подтвердит, что `result:true` приходит при недосмотре, потребуется отдельное продуктовое решение/серверная проверка, а не догадка в адаптере.
- `use_waterfall: true` (по умолчанию) разрешён документацией VK для rewarded; вместо видеоролика может быть показано статичное изображение с меньшим временем — это штатное поведение rewarded-запроса. `useWaterfall: false` отключает подстановку interstitial-материалов.

### 3. `initialize()`, статусы, capabilities

- До `initialize()`: `phase='idle'`, `status='unavailable'`, все capabilities `false`.
- `initialize()` идемпотентен и **никогда не отклоняется**. Во время проверки `status='initializing'`, capabilities все `false`; повторные вызовы возвращают тот же Promise и не шлют новые `CheckNativeAds`.
- Параллельно отправляются ровно два запроса:
  - `VKWebAppCheckNativeAds({ ad_format: 'reward', use_waterfall: this.useWaterfall })`;
  - `VKWebAppCheckNativeAds({ ad_format: 'interstitial' })` (без `use_waterfall` — он применим только к reward).
- Каждый probe ограничен `checkTimeoutMs`. `true` → формат доступен; `false` → формат недоступен; reject, таймаут, отмена, не объект или не-булево `result` → ошибка probe (capability `false`).
- Итог:
  - оба probe завершились ошибкой → `status='failed'`, все capabilities `false`, фиксированное предупреждение `[vk-ads] VK ads capability check failed`; игра не блокируется, `initialize()` резолвится;
  - иначе `banner = bannerEnabled` (официальная поддержка баннеров VK Games, см. ниже), `rewarded`/`interstitial` — по `true` от VK; `status='ready'`, если доступен хотя бы один формат (включая баннер), иначе `'unavailable'` (возможно при `bannerEnabled:false` и обоих `false`).
  - Если один probe упал/таймаутнул, а второй вернул `false`, статус будет `ready` только за счёт баннера (`rewarded:false, interstitial:false, banner:true`) — это осознанно: SDK ответил, нативный полноэкранный инвентарь сейчас недоступен.
- `failed` и `unavailable` можно повторить последующим `initialize()` (новые два probe). `ready` — no-op (snapshot). Отдельного периодического refresh в этом срезе нет.
- `capabilities()` возвращает копию `{interstitial, rewarded, banner}` только при `status==='ready'`, иначе все `false`.
- `dispose()` во время `initialize()` отменяет оба таймера, `initialize()` резолвится, поздние ответы игнорируются, адаптер терминален.

### 4. Полноэкранная реклама: алгоритм и исходы

`showRewarded(requestId)` / `showInterstitial(requestId)`:

1. Валидация `requestId`: непустая не-whitespace строка длиной ≤ 160 без управляющих символов (< 0x20 и 0x7f). Иначе `failed`/`invalid_request` без SDK.
2. Проверка готовности: disposed → `unavailable`/`disposed`; idle или initializing → `unavailable`/`not_initialized`; failed → `unavailable`/`sdk_error`; нет формата → `unavailable`/`unsupported`. Во всех случаях SDK show не вызывается.
3. `pendingFullscreen !== null` → `failed`/`busy`. Занятость проверяется раньше дубликата id, поэтому одновременный повтор с тем же id получает `busy` и не расходует id (он уже расходуется первым запросом).
4. `requestId` уже отправлялся в SDK → `failed`/`duplicate_request`. Идентификаторы одноразовые на весь срок жизни адаптера, общие для rewarded/interstitial; id расходуется в момент отправки, даже если вызов синхронно бросил или завершился ошибкой/таймаутом. Неуспешные проверки до отправки (invalid/not_initialized/unsupported/busy) id не расходуют.
5. Ровно один вызов `bridge.send('VKWebAppShowNativeAds', payload)`:
   - rewarded: `{ ad_format: 'reward', use_waterfall: this.useWaterfall }`;
   - interstitial: `{ ad_format: 'interstitial' }`.
6. Ожидание ограничено `timeoutMs`; таймер очищается при любом завершении, `dispose()` или `dispose`-отмене. `pendingFullscreen` допускает только одну операцию.

Маппинг завершения (первое завершение фиксирует outcome; поздние resolve/reject после таймаута/отмены игнорируются через `settled`, `pendingFullscreen === op` и `generation`):

| Ситуация | `status` | `errorCode` |
|---|---|---|
| Promise resolved `{result: true}` (rewarded и interstitial) | `completed` | — |
| Promise resolved `{result: false}`, не объект, отсутствует/не булево `result` | `failed` | `sdk_error` |
| Reject: `client_error`, `error_code: 4` (User denied) | `dismissed` | `sdk_cancelled` |
| Reject: `client_error`, `error_code: 6` (Unsupported platform) / `10` (Requests limit reached) / `20` (No ads) | `unavailable` | `sdk_unavailable` |
| Reject: прочие `client_error` коды (1,2,3,5,9,11,12,…), `api_error`/`auth_error` с любыми кодами, `Error`, строка, `null`, объект без `error_type`/`error_data`, бросающий getter | `failed` | `sdk_error` |
| Синхронный throw из `bridge.send` | `failed` | `sdk_error` |
| Нет завершения за `timeoutMs` | `failed` | `timeout` |
| `dispose()` при pending | `failed` | `disposed` |
| Вызов после `dispose()` | `unavailable` | `disposed` |
| До `initialize()` / во время `initialize()` | `unavailable` | `not_initialized` |
| Формат не подтверждён check / `bannerEnabled:false` и нет форматов | `unavailable` | `unsupported` |
| Адаптер в `failed` (initialize не смог опросить SDK) | `unavailable` | `sdk_error` |
| Уже есть pending | `failed` | `busy` |
| Повторно отправленный `requestId` | `failed` | `duplicate_request` |
| Невалидный `requestId` | `failed` | `invalid_request` |

Безопасность ошибок: классифицируются только `error.error_type === 'client_error'` и числовой `error.error_data.error_code`. Коды `api_error`/`auth_error` не сравниваются с client-кодами (у них иное значение, например код 4 в API — не «User denied»). Тексты `error_msg`/`error_reason`/`error_description` и `Error.message` не читаются, не логируются и не попадают в `errorCode`/`cause`. Если SDK не даёт распознаваемой причины, исход консервативно `failed`/`sdk_error`.

Таймаут не отменяет уже отправленный запрос в VK Bridge (API отмены нет): адаптер очищает pending/таймер и игнорирует поздний ответ, разрешая новый показ с новым id. Реальный хост может в этот момент ещё считать старую рекламу открытой и отклонить новый показ — это штатно преобразуется в безопасный исход; композиция не должна автоматически ретраить показ.

### 5. Баннеры

Официальные источники:

- [Баннерная реклама в играх](https://dev.vk.ru/ru/games/monetization/ad/banners): баннеры размещаются в нижней/верхней части экрана, доступны на всех платформах (Android, iOS, Mobile Web, Web) в ВКонтакте и Одноклассниках; используются `VKWebAppShowBannerAd`, `VKWebAppCheckBannerAd`, `VKWebAppHideBannerAd`, события `Updated`/`ClosedByUser`.
- [VKWebAppShowBannerAd](https://dev.vk.ru/ru/bridge/VKWebAppShowBannerAd): `banner_location` `'top' | 'bottom'` (по умолчанию `'bottom'`; `'top'` работает только в играх с настройкой «Отображение → Мобильный формат → Элементы управления = Над окном»), `layout_type` по умолчанию `'resize'` (экран игры уменьшается на высоту баннера), `banner_align`, `height_type`, `orientation`, `can_close` опциональны. Promise резолвит `{result: boolean, banner_width, banner_height, banner_location, layout_type, height_type, ...}`; `false` — баннер не отобразился. Событие `ShowBannerAdFailed` также означает «баннер не найден или уже показан».
- [VKWebAppCheckBannerAd](https://dev.vk.ru/ru/bridge/VKWebAppCheckBannerAd): проверяет, **показана ли баннерная реклама, уже открытая событием `VKWebAppShowBannerAd`**, а не доступность баннеров до показа. Поэтому адаптер не использует его как preflight и не вызывает в `initialize()`.
- [VKWebAppHideBannerAd](https://dev.vk.ru/ru/bridge/VKWebAppHideBannerAd): скрывает баннер, открытый `ShowBannerAd`; может отклонить Promise, если баннер не найден.

Дизайн адаптера:

- `bannerEnabled` (default `true`) отражает документированную поддержку формата в VK Games; при `initialize()` баннерные методы не вызываются. Нет документированного способа узнать fill баннера до показа, поэтому `capabilities().banner === true` после успешного `initialize()` означает «формат поддерживается платформой и разрешён настройкой», а не «баннер гарантированно загружен». Если SDK при probe вообще не отвечает (оба нативных probe — ошибка), статус `failed` и баннеры недоступны. Композиция может передать `bannerEnabled:false`, если баннеры не нужны.
- `showBanner(placement)`: `placement` принимается для совместимости с портом, но **не отправляется**: в VK Bridge нет именованного placement у баннера. Вызывается ровно один `VKWebAppShowBannerAd({ banner_location })` с `bannerLocation` (default `'bottom'`). Показ происходит только по явному вызову; `initialize()` и `showRewarded/Interstitial` баннер не показывают.
- `result: true` → `{status:'shown'}`, баннер помечается видимым; повторный `showBanner` при видимом баннере идемпотентно возвращает `shown` без SDK-вызова до `hideBanner()`.
- `result: false`/невалидный ответ/синхронный throw → `{status:'failed', errorCode:'sdk_error'}`; reject `client_error` 6/10/20 → `unavailable`/`sdk_unavailable`; `client_error` 4 → `failed`/`sdk_cancelled` (в `BannerOutcome` нет статуса `dismissed`); прочие/`api_error` → `failed`/`sdk_error`. Баннер не считается видимым.
- Пока идёт показ, второй `showBanner` → `failed`/`busy`. `showBanner` во время выполняющегося `hideBanner` ждёт его завершения и затем показывает снова.
- `hideBanner()`: сериализован очередью, ждёт pending-показ, затем вызывает `VKWebAppHideBannerAd()` без параметров (если адаптер ready и не disposed). Промис никогда не отклоняется: reject/синхронный throw/`result!==true`/таймаут `bannerTimeoutMs` дают только фиксированное предупреждение (`banner hide failed` / `banner hide timed out` / `banner hide not confirmed`). Каждый явный вызов `hideBanner()` при готовом адаптере делает SDK-вызов; внешне идемпотентно — повторные и конкурентные вызовы безопасны и резолвятся. После `dispose()` SDK не вызывается. Ошибки logger подавляются.
- Нет подписки на `VKWebAppBannerAdUpdated`/`ClosedByUser`: адаптер не отслеживает внешнее закрытие баннера пользователем; после такого закрытия `showBanner` может вернуть `shown` по своему флагу, пока не вызван `hideBanner`. Это ограничение среза; для UI, где пользователь может закрыть баннер, потребуется отдельная обработка событий (не входит в `AdsPort`).

### 6. Таймауты, гонки, dispose

Внутренний `startSdkCall` оборачивает любой `bridge.send` в управляемый вызов: синхронный throw, resolve, reject, таймаут или отмена превращаются в тегированный результат; обработчик reject всегда подключён, поэтому поздние ошибки после таймаута/отмены не становятся unhandled rejection. `cancel()` очищает таймер и делает позднее завершение no-op. Адаптер хранит активные вызовы в `Set`; `settleFullscreen`/`settleBanner` и `dispose()` отменяют их. `generation` увеличивается на каждый `initialize()`/`dispose()`, операции проверяют generation и тождество текущей pending-операции.

`dispose()` идемпотентен и терминален: `status='unavailable'`, capabilities все `false`; pending rewarded/interstitial/banner завершаются `failed`/`disposed`; queued/in-flight hide резолвится без SDK; все таймеры очищены; поздние ответы SDK игнорируются; последующие `initialize()`/`show*` не трогают SDK и возвращают `unavailable` (`disposed`/`unsupported` для баннера). Автоматических повторов и таймеров частоты адаптер не создаёт.

## VK-платежи: не реализовано, что нужно (план)

Адаптер платежей в этом срезе не добавлялся. Официальный поток для VK Games (проверено по документации):

- [Продажа игровых товаров](https://dev.vk.ru/ru/games/monetization/digital-goods) и [Платежи виртуальной валютой](https://dev.vk.ru/ru/api/payments/overview): в играх продажа идёт только за голоса ВКонтакте или ОКи; реальные товары/услуги за деньги в играх не продаются (VK Pay — механизм мини-приложений, не целевой VK Games). Пока игра не в каталоге — тестовый режим; подписки — отдельный поток, в ассортимент игры 1.0 не входят.
- Клиент: [VKWebAppShowOrderBox](https://dev.vk.ru/ru/bridge/VKWebAppShowOrderBox) с `{ type: 'item', item: '<id>' }` (строка ≤ 64 символов; id товара). Ответ `{ success: boolean, order_id: string }`. Возможна ошибка фонового режима. `item` — идентификатор, а не цена/награда; цены в голосах задаёт сервер в `get_item`.
- Сервер: [Продажа виртуальных ценностей ВКонтакте](https://dev.vk.ru/ru/api/payments/virtual-goods/vk) и [Обработка платёжных уведомлений](https://dev.vk.ru/ru/api/payments/notifications/vk): VK шлёт POST-уведомления на URL из настроек приложения. `get_item` (информация о товаре для окна покупки: название, цена, изображение), `order_status_change` (оплата, отмена, возврат), в тестовом режиме — варианты `*_test`. Сервер обязан отвечать JSON; начисление товара — по уникальному `order_id`, идемпотентно, повторные уведомления с тем же статусом возвращают тот же успешный ответ.
- Подпись: каждое уведомление содержит `sig`; сервер обязан проверить подпись: декодировать значения, отсортировать все пары `ключ=значение` кроме `sig`, склеить без разделителей, добавить защищённый ключ приложения и взять MD5; сравнить с `sig`, при несовпадении вернуть ошибку кода 10. Защищённый ключ хранится только на сервере (переменные окружения/секреты), не в клиенте и не в репозитории.
- Важно для начисления: на Android и мобильном веб (`VKWebAppShowOrderBoxResult`) клиент получает успех после подтверждения пользователем, даже если сервер вернул ошибку; на десктопе ошибка сервера приходит как `VKWebAppShowOrderBoxFailed`. Поэтому `result.success`/`order_id` на клиенте — не доказательство оплаты и не основание выдавать товар. Нужен серверный журнал заказов и выдача прав только после проверенного `order_status_change`; клиентский `PurchaseOutcome` может быть только `pending` до подтверждения сервера (или отдельный серверный endpoint статуса заказа).
- Что понадобится для реализации: настройки приложения (URL для платёжных уведомлений, версия API, тестировщики платежей с правом тестирования), серверные обработчики `get_item`/`order_status_change` с проверкой подписи и идемпотентностью по `order_id`, каталог SKU на сервере (не в клиенте), при необходимости — серверный endpoint для клиента, чтобы узнать подтверждённый статус заказа; реальные SKU/цены/тесты в тестовом режиме. Без этого добавлять `VkPaymentsAdapter` нельзя — он бы либо фейково выдавал награды по клиентскому `success`, либо был бы нерабочей заглушкой.

## Последствия и что осталось

1. Подключить `VkAdsAdapter` в VK-композицию (отдельный новый модуль, не в этих файлах): после успешного `VKWebAppInit` (и не блокируя запуск игры — `initialize()` можно вызвать без `await` или параллельно с загрузкой, но до показа) создать адаптер с нужными `useWaterfall`/`bannerEnabled`/таймаутами, пробросить его как `AdsPort` в `commerce-controller`/UI. Сейчас `@commerce` для VK — `commerce-none`, поэтому магазин/реклама в VK-сборке не подключены.
2. UI: rewarded-кнопка с явным описанием награды (+15 ◆ в существующей модели) только при `capabilities().rewarded && status==='ready'` и только по явному нажатию/подтверждению пользователя; начисление — только за `outcome.status==='completed'` с точным `requestId`, идемпотентно (`reward:<requestId>`); показывать `dismissed`/`failed`/`timeout` без награды. Interstitial — только на естественных переходах экранов/паузах, не в бою/онлайне и не при старте; собственные лимиты частоты и пауза/мьют на время показа остаются обязанностью композиции (порт не управляет симуляцией/звуком). Баннеры — только если продукт решит их использовать; `placement` в VK не передаётся, расположение задаёт `bannerLocation`.
3. Реальный VK QA (обязательно, сейчас только fake bridge): тестовые и немодерированные показы rewarded/interstitial на целевых платформах (VK Web/iframe, мобильные клиенты, OK при необходимости) — `CheckNativeAds` true/false, задержка загрузки, `result:false`, отмена/ранний выход из rewarded (подтвердить, приходит ли `result:true`), лимит показов, фон/возврат, отсутствие рекламы, повторный показ после таймаута; баннеры — `bottom`/`top` с учётом ограничения `top` для «Элементы управления = Над окном», уменьшение экрана `resize`, повторный показ/скрытие, поведение при закрытии пользователем; проверить, что тестовый режим не начисляет реальные деньги. Без этого adapter не считается проверенным на реальном VK.
4. Платежи VK — отдельный срез по плану выше (сервер + клиентский адаптер с серверным подтверждением); до него в VK-сборке не должно быть фейковых покупок.

## Проверки этого среза

- `npx vitest run src/platform/vk/vk-ads-adapter.test.ts` — 100/100 passed (fake bridge: initialize/status/capabilities, точные payloads, rewarded/interstitial успех/`false`/malformed, reject-коды и отсутствие утечек, timeout + поздние resolve/reject, busy/duplicate/invalid id, dispose, баннеры show/hide/timeout/ошибки, отсутствие таймеров).
- `npx vitest run src/platform/vk` — 5 файлов, 182/182 passed (100 новых + 82 существующих VK-теста).
- `npx eslint src/platform/vk/vk-ads-adapter.ts src/platform/vk/vk-ads-adapter.test.ts --max-warnings=0` — passed; `prettier --check` — passed.
- `npm run arch:check` — passed (251 modules, 997 dependencies, no violations).
- `tsc --noEmit`: на момент проверки единственная ошибка была в чужом незакоммиченном `src/app/commerce-controller.test.ts` (неиспользуемый параметр `requestId`); в новых файлах ошибок нет. Внешние незакоммиченные изменения дерева не трогались.
