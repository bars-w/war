# ADR 0009 — Playgama commerce adapters: реклама и покупки через Bridge 2.5.3

- **Статус:** принято; адаптеры реализованы, покрыты unit-тестами на fake bridge и подключены к приложению/магазину через композицию `@commerce` (см. [ADR 0011](0011-playgama-commerce-composition.md)). Реальный Playgama QA/Sandbox/платежи/реклама по-прежнему не проверялись; SKU/placements/цены должны быть заведены в кабинете.
- **Дата:** 28.12.2026.
- **Связанные документы:** [ADR 0001](0001-online-authority-and-rating.md), [ADR 0002](0002-commerce-boundaries.md), [план v2](../plans/2026-12-28-war-top-indie-v2-plan.md) (D0, D1 п. 3 и 6, D4, D5).

## Контекст

Порты `AdsPort`, `PurchasesPort`, `AdOutcome`, `BannerOutcome`, `PurchaseOutcome`, `PurchaseGrant`, `StoreProduct` уже определены в `src/platform/contracts/commerce.ts`. Чистый журнал прав и валюты с идемпотентностью по `transactionId` уже живёт в `src/features/monetization/entitlements.ts`. В `@playgama/bridge@2.5.3` установлены официальные типы и runtime, но адаптеров рекламы и платежей не было.

Цель ADR — зафиксировать реальные сигнатуры, события и ограничения SDK 2.5.3, на которых построены новые адаптеры, и провести границу между адаптерами и будущей композицией/UI.

## Решение

### 1. Граница и владение

Добавлены только новые файлы в `src/platform/playgama/`:

- `playgama-ads-adapter.ts` — `PlaygamaAdsAdapter implements AdsPort`;
- `playgama-payments-adapter.ts` — `PlaygamaPaymentsAdapter implements PurchasesPort`;
- `commerce-errors.ts` — `PlaygamaCommerceError` и необязательный `PlaygamaCommerceLogger`;
- `commerce-factory.ts` — необязательная `createPlaygamaCommerce({ bridge?, grantMap, ads? })`, создающая оба адаптера над одним bridge (сама не инициализирует ни bridge, ни адаптеры);
- `commerce-ads-adapter.test.ts`, `commerce-payments-adapter.test.ts`, `commerce-factory.test.ts` — тесты на fake bridge.

Существующие `src/platform/contracts/commerce.ts`, `src/features/monetization/entitlements.ts`, `src/platform/playgama/index.ts`, `storage.ts`, `multiplayer-adapter.ts`, rating adapter, `src/app/**`, `src/ui/**` не изменялись. Импорт `@playgama/bridge` остаётся только в `src/platform/playgama/*`; `src/features/**` по-прежнему не импортирует платформу. Адаптеры не подключены к web/Playgama сборке и не попадают в артефакты, пока композиция их явно не импортирует.

Оба адаптера:

- принимают инъектируемый `bridge` через опции; по умолчанию используется официальный `officialBridge` из `@playgama/bridge`;
- зависят только от узких структурных интерфейсов (`PlaygamaAdsBridge`, `PlaygamaPaymentsBridge`), не требуют DOM/window и не импортируют UI/features;
- имеют явный `initialize(): Promise<void>` (идемпотентный, не rejects). Композиция обязана вызвать его **после** `await bridge.initialize()`. До `initialize()` `status === 'unavailable'`, все capability-флаги `false`, операции не трогают SDK;
- читают capability-флаги SDK один раз в `initialize()` (snapshot). После `dispose()` адаптер терминален: `status === 'unavailable'`, все capability `false`, `initialize()` не оживляет его;
- не логируют SDK-объекты, чеки, токены или тексты ошибок. `logger` есть только у рекламы и получает исключительно фиксированные предупреждения `[playgama-commerce] ...` (например, сбой `off`/`hideBanner`); сбой самого логгера подавляется.

### 2. Реклама: `PlaygamaAdsAdapter`

#### Фактическая поверхность Bridge 2.5.3

`bridge.advertisement`:

- `isInterstitialSupported`, `isRewardedSupported`, `isBannerSupported` — уже учитывают `advertisement.*.disable` из конфига;
- `interstitialState`, `rewardedState`, `bannerState`;
- `on(eventName, listener)` / `off(eventName, listener)` — EventEmitter Bridge; listener получает **одно значение состояния строкой**, без placement/requestId;
- `showInterstitial(placement?: string | null): void`, `showRewarded(placement?: string | null): void` — возвращают `void`, результат только через события;
- `showBanner(position?: 'top' | 'bottom', placement?: string | null): void` (по умолчанию `'bottom'`), `hideBanner(): void`.

События (`EVENT_NAME`): `interstitial_state_changed`, `rewarded_state_changed`, `banner_state_changed` со значениями:

- interstitial: `loading | opened | closed | failed`;
- rewarded: `loading | opened | closed | failed | rewarded`;
- banner: `loading | shown | hidden | failed`.

Runtime-факты, важные для дизайна:

- `AdvertisementModule` сам игнорирует `show*`, если другой fullscreen-показ уже в прогрессе, и не эмитит событие в этом случае; поэтому адаптер сам сериализует запросы и не полагается на молчаливый no-op.
- `InterstitialController` применяет собственную частоту/начальную задержку и `game_ready`; при несоблюдении правил он эмитит `loading → failed` без показа. Адаптер не добавляет свой таймер частоты и транслирует это как `failed`/`sdk_failed`. Для успешного interstitial композиция должна отправить `game_ready` штатным путём Playgama-адаптера.
- В Playgama platform bridge 2.5.3 (`playgama-bridge.js`) `isBannerSupported` остаётся `false`, а платформенные `showBanner`/`hideBanner` не переопределены (базовая реализация сразу помечает баннер failed). Адаптер поэтому на Playgama честно вернёт `banner: false` и `unavailable`, а не будет имитировать показ. На площадках, где Bridge реально поддерживает баннеры, адаптер работает через тот же порт.

#### API, опции, статусы

```ts
new PlaygamaAdsAdapter({
  bridge,                 // PlaygamaAdsBridge, по умолчанию officialBridge
  timeoutMs,              // fullscreen deadline без терминального события; default 120_000 мс
  bannerTimeoutMs,        // deadline подтверждения shown; default 30_000 мс
  bannerPosition,         // 'top' | 'bottom', default 'bottom'
  placements: { interstitial?, rewarded?, banner? },
  logger,                 // { warn(message): void }, опционально
});
```

- `status`: `'unavailable'` до `initialize()`, без поддержки хотя бы одного формата и после `dispose()`; `'ready'` после `initialize()`, если поддержан хотя бы один из трёх форматов; `'failed'` при исключении чтения `bridge.advertisement` (не бросает наружу).
- `capabilities()`: реальные snapshot-флаги `isInterstitialSupported` / `isRewardedSupported` / `isBannerSupported`, если `status === 'ready'`, иначе все `false`.
- `placements.interstitial` / `placements.rewarded` передаются в `showInterstitial(placement)` / `showRewarded(placement)`; `showBanner(placement)` использует аргумент вызова, а при пустом/невалидном — `placements.banner`. Позиция баннера всегда валидная (`top`/`bottom`, по умолчанию `bottom`). Никаких захардкоженных placement/SKU в адаптере нет.
- Автоматического показа рекламы нет: только явные вызовы порта.

#### Исходы и коды

`AdOutcome.status`:

| Ситуация | `status` | `errorCode` |
|---|---|---|
| interstitial: SDK `closed` (естественное завершение показа) | `completed` | — |
| rewarded: SDK `rewarded` (подтверждённая награда) | `completed` | — |
| rewarded: SDK `closed` до `rewarded` | `dismissed` | — |
| SDK `failed` | `failed` | `sdk_failed` |
| `dispose()` во время ожидания | `failed` | `disposed` |
| таймаут без терминального события | `failed` | `timeout` |
| `show*` бросил синхронно | `failed` | `sdk_error` |
| подписка `on` бросила | `failed` | `subscribe_failed` |
| уже есть pending-показ или SDK-состояние `loading`/`opened`/`rewarded` | `failed` | `busy` |
| `requestId` уже доходил до SDK | `failed` | `duplicate_request` |
| пустой/слишком длинный/с управляющими символами `requestId` | `failed` | `invalid_request` |
| не инициализирован | `unavailable` | `not_initialized` |
| `initialize()` упал | `unavailable` | `adapter_failed` |
| формат не поддержан / нет ни одного формата | `unavailable` | `unsupported` |
| вызов после `dispose()` | `unavailable` | `disposed` |

- Для interstitial `closed` трактуется как `completed`: SDK эмитит `closed` для уже показанного объявления; отсутствие показа/ошибка приходят как `failed`. Закрытие без показа не награждается и не маскируется под успех.
- Награду разрешает **только** `showRewarded(...)` с `status: 'completed'` и точным `requestId`; `dismissed`, `failed`, `unavailable` награду не дают. Повторный показ с тем же `requestId` отклоняется `duplicate_request`; повторный показ с новым id — отдельный запрос, а идемпотентность начисления остаётся обязанностью вызывающего (ключ requestId/транзакции).
- `requestId` возвращается в outcome без изменений. Валидный id: непустая строка не длиннее 160 символов без управляющих символов.

#### Жизненный цикл показа и защита от гонок

1. Проверяются `requestId`, статус, формат, busy, дубликат id.
2. Слушатель `on(eventName, listener)` подписывается **до** вызова `show*`.
3. Выставляется таймер; вызывается `show*`; синхронные события внутри вызова обрабатываются (listener уже активен). Синхронный throw превращается в `failed`/`sdk_error`.
4. Первое терминальное событие фиксирует outcome; таймер очищается, listener снимается через `off`, повторные и поздние события игнорируются (в listener есть проверка `settled`/текущей операции, ошибки внутри callback перехватываются и превращаются в `failed`).
5. Сериализация: одновременно допускается только одна fullscreen-операция. Дополнительно перед новым показом читаются `interstitialState`/`rewardedState`: если SDK сообщает `loading`/`opened` (или `rewarded` для rewarded), возвращается `busy`. Это не даёт начать новый показ после раннего settle по `rewarded`, пока SDK не получит `closed`, а также после таймаута, пока SDK всё ещё считает рекламу открытой. После `closed`/`failed` gate снимается. События старого показа после его `closed`/`failed` SDK 2.5.3 не эмитит; payload событий не содержит requestId, поэтому защита строится на сериализации и состоянии SDK, а не на выдуманном поле.
6. После `rewarded` слушатель снимается сразу; поздние `closed`/`failed` не меняют уже выданный `completed` и не вызывают повторного settle. В реальном SDK `showRewarded`/`showInterstitial` возвращают `void`, поэтому таймаут — единственная защита от площадки, не присылающей событий; по таймауту listener и таймер очищаются.

#### Баннер

`showBanner(placement): Promise<BannerOutcome>`:

- `status: 'unavailable'` — не инициализирован/нет поддержки/`dispose()` (errorCode `not_initialized` / `unsupported` / `disposed`);
- `status: 'failed'` — `adapter_failed`, `busy` (уже идёт показ/скрытие или SDK-состояние `loading`/`shown` от внешнего вызова), `sdk_failed` (событие `failed`), `sdk_error`, `timeout`, `not_shown` (событие `hidden` до `shown`), `subscribe_failed`, `disposed`;
- `status: 'shown'` — только после события `shown`; повторный вызов при уже показанном адаптером баннере идемпотентно возвращает `shown` без повторного вызова SDK.

`hideBanner(): Promise<void>` идемпотентен и никогда не rejects: ждёт завершения pending-показа (SDK игнорирует `hide` в состоянии `loading`), затем вызывает `bridge.advertisement.hideBanner()`, ошибки SDK/логгера проглатываются с фиксированным предупреждением. После `dispose()` SDK не вызывается.

`dispose()` снимает listener'ы, очищает таймеры и завершает pending interstitial/rewarded/banner как `failed`/`disposed`; поздние события игнорируются. Pending hide после `dispose()` просто завершается без обращения к SDK.

### 3. Покупки: `PlaygamaPaymentsAdapter`

#### Фактическая поверхность Bridge 2.5.3

`bridge.payments` (`PaymentsModule`):

- `isSupported: boolean`;
- `getCatalog(): Promise<CatalogProduct[]>`, `CatalogProduct = { id: string; price?: string | number; priceValue?: number; priceCurrencyCode?: string; [key: string]: unknown }`; некоторые платформы runtime дополнительно кладут `title`/`description`/`name`;
- `purchase(id: string, options?: unknown): Promise<Purchase>`;
- `getPurchases(): Promise<Purchase[]>`;
- `consumePurchase(id: string): Promise<Purchase>`;
- `Purchase = { id: string; [key: string]: unknown }`.

Runtime-факты Playgama platform bridge 2.5.3 (модуль `6483` в `dist/playgama-bridge.js`):

- `paymentsPurchase(id)` вызывает `inGamePaymentsApi.purchase({...config product, bridgeId: id, externalId})`. Если у товара нет `externalId`, Bridge генерирует его сам как `<productId>_<timestamp>_<random>` и передаёт в платформу. При `status === 'PAID'` адаптер SDK получает `{ id: <catalog product id>, ...результат платформы }`, сам вызывает `confirmDelivery({ orderId, externalId })` и возвращает этот объект. При ином статусе SDK отклоняет promise значением `result.error` (непрозрачно).
- `paymentsGetPurchases()` берёт `inGamePaymentsApi.getPurchases()`, заменяет `bridgeId` на `id` и возвращает остальные поля покупки. `paymentsConsumePurchase(id)` ищет запись по `Purchase.id === id` и только затем вызывает `inGamePaymentsApi.consumePurchase(purchase.orderId, purchase.externalId)`. То есть **`Purchase.id` в Bridge 2.5.3 — это id товара (SKU), а не уникальный id покупки/транзакции**.
- Поэтому `transactionId` никогда не берётся из `Purchase.id`, если он совпадает с запрошенным/каталожным SKU. Приоритет полей: `externalId` → `orderId` → generic `transactionId` → generic `purchaseId`. Строка (1–160 символов без управляющих) или безопасное неотрицательное целое число преобразуется в строку. Если этих полей нет, `purchase.id` принимается как opaque id **только** когда он отличается от SKU товара (на случай другого моста); покупка только с `{ id: SKU }` не получает grant и завершается `failed`/`missing_transaction_id`. Токены чеков (`purchaseToken` и т. п.) адаптер не читает, не возвращает и не логирует; в `transactionId` они не попадают.
- `consume(grant)` вызывает `consumePurchase` с **SDK purchase id**, а не с `transactionId`: адаптер запоминает `transactionId → Purchase.id` из успешных `purchase()`/`restore()` и использует его, а при отсутствии записи (например, после перезапуска до restore) — `grant.productId`, который в runtime Playgama и есть `Purchase.id`. Передача `externalId`/`orderId` в `consumePurchase` привела бы к отказу SDK «No such purchase»/`reject`, поэтому так не делается.
- Проверка оплаты Playgama ограничена официальным потоком Bridge: SDK считает покупку успешной по `PAID` и вызывает `confirmDelivery`; собственного сервера/серверной проверки чеков в Playgama-контуре нет. `externalId`/`orderId` — стабильные идентификаторы для идемпотентного журнала, а не криптографическое подтверждение.

#### API, опции, статусы

```ts
new PlaygamaPaymentsAdapter({
  bridge,   // PlaygamaPaymentsBridge, по умолчанию officialBridge
  grantMap, // Readonly<Record<string, {kind:'entitlement', entitlementId} | {kind:'consumable', currency:'premium', amount}>>
});
```

- `grantMap` — единственный источник бизнес-смысла SKU. Адаптер не угадывает награду по имени и не содержит реальных SKU/цен. Записи валидируются при создании: ключ — идентификатор; entitlement требует валидный `entitlementId`; consumable допускает только `currency: 'premium'` и положительный безопасный целый `amount`. Невалидные записи игнорируются (SKU считается неизвестным), входной объект не мутируется.
- `status`: `'unavailable'` до `initialize()`, при `isSupported !== true` или после `dispose()`; `'ready'` при `isSupported === true`; `'failed'` при исключении чтения `bridge.payments` или отсутствии методов модуля.
- `capabilities()`: `{catalog, purchase, restore, consume}` — все `true` только при `status === 'ready'`, иначе все `false`.
- `dispose()` опционален, но реализован: запрещает новые операции; уже начатые SDK-вызовы доводятся до реального результата, чтобы оплаченная покупка не была потеряна.

#### Каталог

`listProducts()` не кэширует ответ. Если адаптер не ready или `isSupported === false` — возвращает `[]` без вызова SDK. Если SDK `getCatalog()` отклонил/бросил/вернул не массив — бросает `PlaygamaCommerceError` с `code: 'catalog_failed'` и фиксированным сообщением; адаптер остаётся `ready` (ошибка уровня операции, явный повторный вызов разрешён). Никакие сырые тексты ошибок не прикладываются.

Маппинг записи каталога в `StoreProduct`:

- `id` — валидный идентификатор (1–160 символов, без управляющих) и присутствует в `grantMap`; неизвестные/невалидные/дубликаты пропускаются;
- `title` — `title` или `name` из SDK (trim, непустые), иначе fallback на `id`; локализованные названия не сочиняются;
- `description` — `description` из SDK (trim, непустые), иначе `''`;
- `price` — строго SDK: непустая строка `price` (trim) или конечное неотрицательное числовое `price` → строка; `priceValue`/`priceCurrencyCode` не используются для синтеза цены;
- `currencyCode` — непустой `priceCurrencyCode` из SDK (trim); без него товар пропускается, валюта не подставляется по умолчанию;
- `priceValue` — включается только если `priceValue` конечное число; иначе поле отсутствует.

Товары без валидной цены/валюты, а также отсутствующие в `grantMap`, отфильтровываются: фиктивные цены и недоступные к покупке SKU в витрину не попадают.

#### Покупка, восстановление, расход

- `purchase(productId)` — только явный вызов. Сначала проверяется `grantMap` (неизвестный/невалидный id → `failed`/`unknown_product` до любого обращения к SDK), затем готовность/`isSupported` (`unavailable` с `not_initialized`/`adapter_failed`/`unsupported`/`disposed`), затем занятость (`failed`/`busy`). SDK вызывается один раз, без автоматических повторов. Возврат `grant` — только при подтверждённом `purchased`.
- Классификация результата:
  - resolved-покупка без строкового `status` или со статусом `PAID`/`COMPLETED`/`PURCHASED`/`SUCCESS`/`SUCCEEDED`/`APPROVED` считается оплаченной; неизвестный/неуспешный строковый статус (`REFUNDED`, `FAILED`, …) → `failed`/`purchase_failed`, `PENDING`/`PROCESSING` → `pending`/`sdk_pending`, `*CANCEL*` → `cancelled`/`sdk_cancelled`, `*UNSUPPORTED*`/`*UNAVAILABLE*`/`NOT_SUPPORTED` → `unavailable`/`sdk_unavailable`;
  - отклонённый promise классифицируется по строковым `status`/`code`/`errorCode`/`reason`/`type` и тексту сообщения только на наличие явных маркеров pending/cancel/unavailable; всё остальное (включая непрозрачный `error` Playgama) → `failed`/`purchase_failed`. В `errorCode` никогда не попадает исходный текст ошибки;
  - не объект в результате → `failed`/`invalid_purchase`; оплаченная покупка без выводимого `transactionId` → `failed`/`missing_transaction_id` (grant не выдумывается);
  - `purchase()` не rejects и не бросает синхронные исключения SDK наружу.
- `restore()`: при не-ready/unsupported/disposed возвращает `[]` без SDK; при занятом адаптере — `[]`; иначе вызывает `getPurchases()` и возвращает только валидные известные гранты (entitlement + consumable) с валидным `transactionId` и успешным/отсутствующим статусом. Неизвестные SKU, записи без транзакционного id, неуспешные статусы и дубликаты транзакций в ответе пропускаются. `restore()` не вызывает `consumePurchase`; повторные вызовы дают те же гранты по тем же `transactionId`, а идемпотентность обеспечивает `applyPurchase`. При отказе/синхронном throw/не-массиве SDK бросается `PlaygamaCommerceError('restore_failed')` с фиксированным сообщением; блокировка занятости снимается.
- `consume(grant)`:
  - `kind === 'entitlement'` → `'not_applicable'` без вызова SDK;
  - только валидный `consumable`: известный SKU из `grantMap` с `kind: 'consumable'`, совпадающие `currency` (`'premium'`) и `amount`, валидный `productId` и `transactionId`; иначе `'failed'` без вызова SDK;
  - не-ready/unsupported/disposed/занят → `'failed'` без вызова SDK;
  - вызывает `consumePurchase(sdkPurchaseId)` (см. выше), успех → `'consumed'`, ошибка/синхронный throw → `'failed'`. Ошибки не бросаются наружу.
- Одновременно выполняется только одна операция `purchase`/`restore`/`consume` (read-only `listProducts` не блокируется). Это защищает от особенности SDK переиспользовать один in-flight promise покупки: иначе второй параллельный `purchase` мог бы получить чужой результат/грант. Конкурентный `purchase` → `failed`/`busy`, `restore` → `[]`, `consume` → `'failed'` без вызова SDK.

#### Связь с журналом прав

Адаптер не применяет журнал сам и не импортирует `src/features/**`. Композиция (в feature/app-слое) переводит `PurchaseGrant` в `ProductDefinition` и вызывает существующий `applyPurchase(state, product, transactionId)`:

- `entitlement` → `{id: productId, kind: 'permanent', entitlementId}`;
- `consumable` → `{id: productId, kind: 'consumable', currency, amount}`.

`refund`/`revokePurchase`, `spendCurrency` и хранение состояния остаются в существующем чистом модуле; для Playgama сохранение состояния выполняется через Bridge Storage в композиции. Повторный `restore()` или повторная доставка того же гранта с тем же `transactionId` дают `duplicate_transaction` и не меняют баланс/права; разные покупки одного расходуемого SKU имеют разные `transactionId` и начисляются раздельно. После успешного начисления расходуемого товара композиция вызывает `consume(grant)` и сохраняет журнал.

### 4. Продуктовые ограничения

- `grantMap` типизирован только на постоянные права (косметика) и `consumable` с валютой `'premium'`; мягкая валюта не продаётся, боевая сила/лутбоксы/подписки в адаптер не закладываются.
- Реальные SKU, цены, локализованные названия и состав `grantMap` должны прийти из кабинета/конфига Playgama и композиции; в исходниках адаптеров и тестов нет реальных товаров/цен (тестовые id/цены — только фикстуры).
- Реклама никогда не показывается автоматически; rewarded награждает только по подтверждённому `rewarded`. Пауза/звук и причины паузы (`ad`, `menu`, visibility) остаются во владении композиции: адаптер отдаёт только исход показа и не управляет аудио/симуляцией. SDK Bridge сам сообщает платформенные pause/audio-состояния; их обработка — задача Playgama platform adapter/app.

## Последствия и что осталось для композиции/UI

1. Подключить адаптеры в Playgama composition root (новый код приложения/платформы, не в этих файлах): после `await bridge.initialize()` создать `PlaygamaPaymentsAdapter({ grantMap })` и `PlaygamaAdsAdapter({ placements, ... })`, вызвать `initialize()`, скрывать магазин/кнопки при `!capabilities().*`, использовать `getCatalog()` для цен, `restore()` на старте, `purchase()` только по явному действию пользователя, `consume(grant)` после начисления расходуемого товара и `applyPurchase`/`spendCurrency` для журнала.
2. Завести реальные SKU/`grantMap` (косметика → entitlement; пакеты кристаллов → premium consumable) и реальные placements в конфиге/кабинете Playgama; настроить `payments` в `playgama-bridge-config.json` и товары в кабинете. В текущем `config/playgama-bridge-config.json` секции `payments`/`advertisement` ещё нет.
3. Реализовать UI магазина (витрина из `StoreProduct`, кнопки покупки за премиум-валюту, отображение pending/cancelled/failed/unavailable, скрытие при `isSupported=false`/квалификационном отключении), кнопки rewarded с явным описанием награды, показ interstitial только на естественных паузах (не в бою/туре/онлайне), учёт паузы/звука и восстановление предыдущего состояния.
4. Проверить на реальном Playgama QA Tool/Sandbox: `game_ready`, фактическую поддержку рекламы/баннеров и платежей на целевой площадке, `isSupported=false`, тестовые покупки, `getCatalog`/`getPurchases` после перезапуска, `consumePurchase`, возвраты по правилам площадки. Сейчас доказательство — только unit-тесты на fake bridge; реальный SDK/сеть/кабинет не проверялись.
5. Серверная проверка чеков для VK/Android — отдельный контур (ADR 0002, план D2/D3); в Playgama-контуре собственного backend нет, а `purchase()`/`restore()` доверяют подтверждённому результату Bridge/SDK. Если для Playgama потребуется серверная верификация, это отдельное решение вне ADR 0009.
6. Ограничения 2.5.3, которые композиция должна знать: события рекламы не содержат requestId (сериализация и state-gate — единственная защита); `consumePurchase` принимает `Purchase.id`, а не `externalId`/`orderId`; покупки без `externalId`/`orderId`/`transactionId`/`purchaseId` и без отличного от SKU `Purchase.id` не получают grant (`missing_transaction_id`); на Playgama platform bridge баннеры недоступны; SDK сам управляет частотой interstitial и требует `game_ready`.
