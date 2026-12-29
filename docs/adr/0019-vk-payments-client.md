# ADR 0019 — Клиентский VK Payments adapter и покупки за голоса в VK-магазине

- **Статус:** принято; клиентский `VkPaymentsAdapter` и интеграция в `commerce-vk` реализованы и покрыты тестами на fake bridge/fetch/token. Реальный VK order box / callback / QA не проверялись. Серверные read-endpoints (`GET /vk/payments/catalog`, `GET /vk/payments/inventory`) реализуются параллельным серверным срезом (ADR 0017); клиентский контракт ниже зафиксирован по его типам/маршрутам в рабочем дереве и проверяется fake fetch.
- **Дата:** 2026-12-29.
- **База:** `ed85714` (поверх серверного среза `8c86df6` и клиентского ads-only среза `5b69186`).
- **Связанные документы:** ADR 0012 (VK Ads adapter), ADR 0017 (серверные заказы VK), ADR 0004 (VK auth / сессии), ADR 0002/0009/0011 (границы commerce и Playgama), ADR 0018 (i18n).

## Контекст и цель

ADS-only срез VK (`commerce-vk.ts`) намеренно не показывал товары и покупки: без серверного подтверждения клиентский `VKWebAppShowOrderBox` не является доказательством оплаты (на Android/Mobile Web `success` приходит даже при ошибке сервера). Серверный срез ADR 0017 добавил проверенный `order_status_change` ledger и read-проекции каталога/инвентаря. Цель этого среза — подключить покупки за голоса VK к существующему storefront/ledger **строго без grant по клиентскому success**, сохранить rewarded/interstitial и не сломать Playgama/web/Android.

## 1. Серверный контракт, который использует клиент

Все запросы — `GET` без тела; base URL — нормализованный own-server origin (тот же, что у онлайн-режима, `VITE_ONLINE_SERVER_URL`), пути добавляются как есть.

### `GET <base>/vk/payments/catalog`

Без Authorization. Ответ `200`:

```ts
{
  environment: 'live';
  currency: 'VK';
  products: Array<{
    itemId: string;          // [A-Za-z0-9._:-]{1,64}
    title: string;           // непустой printable, <= 48 у сервера
    description?: string;    // опционально; клиент подставляет title при отсутствии
    photoUrl?: string;       // http(s), не отображается в StoreProduct
    price: number;           // целые голоса VK, 1..2147483647
    discount: number;        // 0..1000, < price; не вычитается клиентом
    expiration?: number;     // 1..604800 секунд
    grant:
      | { kind: 'entitlement'; entitlementId: string }
      | { kind: 'premium_currency'; amount: number };
  }>;
}
```

- `404` (payments disabled / сервер без VK payments config) и любые ошибки/невалидный корень → `status` адаптера `unavailable` (404) или `failed`, capabilities все `false`, `listProducts()` возвращает `[]`; фейковых товаров/цен нет.
- Валидные товары фильтруются: невалидные/дублирующиеся `itemId`, пустой/слишком длинный/управляющий `title`/`description`, нецелая/нулевая/огромная цена, некорректная скидка/`expiration`/`photoUrl`, неизвестный `grant` — пропускаются. `StoreProduct.price = String(price)`, `priceValue = price`, `currencyCode = 'VK'`, `description = description || title`. Цена и скидка не пересчитываются локально.

### `GET <base>/vk/payments/inventory`

Заголовок `Authorization: Bearer <own-server session token>`. Ответ `200`:

```ts
{
  playerId: string;
  environment: 'live';
  orders: Array<{
    orderId: number;         // сервер отдаёт safe integer
    itemId: string;
    status: 'chargeable' | 'refunded';
    amount: number;
    currency: 'VK';
    createdAt: string;
    updatedAt: string;
  }>;
  entitlements: Array<{ orderId: number; itemId: string; entitlementId: string; grantedAt: string }>;
  currencyCredits: Array<{ orderId: number; itemId: string; amount: number; grantedAt: string }>;
}
```

- Сервер отдаёт только live-окружение; возвраты скрывают entitlement/credit и помечают заказ `refunded`. Клиент дополнительно проверяет `order.status === 'chargeable'`, совпадение `itemId`, наличие соответствующей строки entitlement/credit и точное совпадение с grant из загруженного каталога.
- `orderId` нормализуется в каноническую десятичную строку без преобразования строк в `number` (JSON number принимается только как положительный safe integer); ведущие нули канонизируются. Это исключает потерю точности для больших VK `order_id`; unsafe number отклоняется.
- `401/403`, сеть, таймаут, malformed-корень → для `restore()` `[]`; для polling после успешного order box — безопасный `pending`/`failed` без grant.

### `VKWebAppShowOrderBox`

`bridge.send('VKWebAppShowOrderBox', { type: 'item', item: productId })` — ровно один вызов на явную попытку покупки, без автоматического retry платежа. Ответ:

- `{ status: 'success', order_id: string }` (установленные типы VK Bridge 3.1.0); дополнительно принимается задокументированная в официальной странице форма `{ success: true, order_id: string }`.
- `cancel` / `success:false` → `cancelled`/`failed` без polling, токена и grant.
- `fail`, reject, синхронный throw, таймаут order box, malformed ответ → `failed` с фиксированным кодом без grant.
- `success` + валидный `order_id` **не даёт grant**. Адаптер получает токен и опрашивает inventory.

## 2. `VkPaymentsAdapter` (`src/platform/vk/vk-payments-adapter.ts`)

Реализует `PurchasesPort`; конструктор:

```ts
new VkPaymentsAdapter({
  bridge,              // VkPaymentsBridge | null; по умолчанию официальный @vkontakte/vk-bridge@3.1.0
  api,                 // { baseUrl, getAccessToken } | null; без api транспорт недоступен
  fetch,               // injectable GET-fetch; default globalThis.fetch; null отключает сеть
  pollDelaysMs,        // default [0, 400, 800, 1500, 2500] мс — задержка перед каждой попыткой inventory
  pollTimeoutMs,       // default 10_000 мс; deadline по injectable clock
  requestTimeoutMs,    // default 8_000 мс на один GET (catalog/inventory)
  orderBoxTimeoutMs,   // default 120_000 мс на Promise VKWebAppShowOrderBox
  now,                 // injectable clock (default Date.now), используется для poll deadline
  timers,              // injectable { setTimeout, clearTimeout } для детерминированных тестов
});
```

- Официальный импорт SDK остаётся только в `src/platform/vk/**`; `vk-payments-factory.ts` (`createVkPayments`/`officialVkPaymentsBridge`) — точка входа для `commerce-vk`, чтобы app не импортировал SDK/класс адаптера напрямую. Без DOM.
- `status`: `unavailable` до загрузки, `initializing` во время загрузки каталога, `ready` только после успешного валидного каталога (даже пустого), `failed`/`unavailable` при ошибках; после `dispose()` — `unavailable`.
- `initialize()`: идемпотентно загружает каталог (`listProducts()` на свежем адаптере тоже загружает его). Никогда не rejects. Повторный вызов после `failed`/`unavailable` повторяет загрузку (используется при открытии магазина).
- `capabilities()`: `catalog` = готовый каталог + транспорт; `purchase` = catalog + доступный bridge + провайдер токена; `restore` = catalog + провайдер токена; `consume: false`.
- `listProducts()`: возвращает защитную копию загруженных валидных товаров; до готовности/после dispose — `[]`.
- `catalogGrants()`: снимок `Map<itemId, VkPaymentsGrant>` из валидного каталога; используется `commerce-vk` для динамического `grantMap` без захардкоженных SKU/цен/сумм.
- `purchase(productId)`:
  - проверяет готовность/наличие товара в загруженном каталоге/bridge/`purchaseInFlight` до VK-вызова (unknown → `failed/unknown_product`; not ready → `unavailable/not_ready`; disposed → `unavailable/disposed`; занято → `failed/busy`);
  - один раз вызывает order box; `cancel/fail/reject/malformed/timeout/throw` → без polling и grant;
  - после `success` читает токен; если токена нет/пустой/с управляющими символами/провайдер бросил — `{ status: 'pending', errorCode: 'auth_required' }`, inventory не вызывается;
  - polling: для каждой задержки (первая `0`) делает `GET inventory` с Bearer; `401/403` → `pending/unauthorized`; `404` → `pending/inventory_unavailable`; сеть/5xx/malformed → следующие попытки до окна; заказ не найден → `pending/confirmation_timeout`; заказ `refunded` → `cancelled/order_refunded`; заказ `chargeable`, но `itemId`/entitlement/credit/amount не совпал с каталогом или строка отсутствует → `failed/grant_mismatch`; точное совпадение → `purchased` с grant из **inventory** и `transactionId = vk-order-<orderId>`;
  - после успешного order box grant возможен только из подтверждённого inventory; повторный клик во время операции → `busy`, bridge не вызывается; после завершения попытки новая явная попытка разрешена (это новый order box, не автоматический retry).
- `restore()`: загружает токен и inventory; возвращает только live `chargeable` заказы с совпадающими активными entitlement/credit и catalog grant; `transactionId = vk-order-<orderId>`; дедуплицирует по transactionId; refunded/mismatched/unknown/duplicate пропускаются; order box не вызывается; ошибки/401/malformed → `[]`. После каждого валидного authenticated inventory (в `restore()` и purchase polling) адаптер заменяет снимок `revocations()` transaction id заказов со статусом `refunded`; `CommerceController.restorePurchases()` применяет их через `CareerStore.applyCommerceRevoke` (идемпотентный ledger, debt при потраченной валюте, снятие окраски/экипировки). Детали и ограничения — [ADR 0033](0033-refund-reconciliation.md).
- `consume()`: всегда `not_applicable` (серверный ledger — владелец валюты; клиентского consume нет).
- `dispose()`: идемпотентно, терминально; отменяет таймеры ожидания, aborts fetch-контроллеры и завершает pending операции без grant; поздние ответы игнорируются.
- Токен используется только в заголовке `Authorization: Bearer …`; адаптер не логирует его, не сохраняет, не возвращает в outcome/error; коды ошибок фиксированные, сырые тексты SDK/сети не пробрасываются.

## 3. Сессия и проводка в `commerce-vk`

- `OnlineController` получил additive `sessionAccess: { serverUrl, getSessionToken() }` и `getSessionToken(): Promise<string|null>`. Токен живёт только в in-memory `OnlineIdentity`, как и раньше; ничего не persisted/не логируется.
- `getSessionToken()`: при `serverUrl === null`/disposed → `null`; если `identity.currentSession()` живой — возвращает его токен без нового входа; иначе для VK вызывает существующий `signInWithVk` (свежие launch params через `vkLaunchParams`), для guest — `identity.ensureSession()`. Ошибки → `null`, без reject.
- `online-controller.ts` добавляет общий in-flight `requestSession(identity, mode)`, поэтому одновременные `open()` онлайн-диалога и `getSessionToken()`/restore/purchase используют один VK sign-in, а не две независимые авторизации. Поведение `open()`/`find()` сохранено (fresh VK sign-in при open, ensure/current при find/getSessionToken).
- `WarApp.boot()` теперь создаёт online-driver **до** commerce и передаёт в `CommerceCreateOptions` additive `serverUrl` и `getSessionToken` только если driver предоставляет `sessionAccess` (`OnlineController`/own-server). Playgama-driver `sessionAccess` не имеет → в Playgama-сборку не попадают own-server URL/токены. Web/Android commerce эти поля игнорируют.
- `commerce-vk.ts`: payments-адаптер создаётся через `createVkPayments` только при наличии непустого `serverUrl` и провайдера токена (или при тестовом `overrides.payments`). `begin()` сначала выполняет `ads.initialize()` → `controller.start()` (rewarded UI доступен, не дожидаясь каталога), затем `payments.initialize()`, синхронизирует mutable `grantMap` из `catalogGrants()` и открывает/восстанавливает магазин. `open()` после `failed`/`unavailable` повторяет initialize; при `ready` — no-op + refresh/restore. `ui.view()` пока payments не ready и товаров нет возвращает `adsOnly: true` (компактный rewarded-блок как раньше, без фейковых товаров). Покупка/restore идут через существующий `CommerceController` и `CareerStore.applyCommerceGrant` (`vk-order-<orderId>` идемпотентен, повторная загрузка/restore не дублирует); возвраты применяются через `applyCommerceRevoke` (ADR 0033). Rewarded/interstitial не изменены; при активной покупке/restore ad busy-гейты контроллера сохраняются.
- UI: существующий full-storefront Playgama-рендер уже показывает товары/цены/«Купить» и rewarded-блок; для VK при готовом каталоге он используется без изменений (`commerce-ui.ts` не менялся). Без payments/при unavailable — прежний ads-only вид. В этом срезе добавлены только три ключа уведомлений возврата `commerce.notice.refundsApplied`, `commerce.notice.restoredAndRefunded`, `commerce.notice.refundNotSaved` (RU/EN, см. ADR 0033); `commerce-vk.ts`/`vk-payments-*.ts` не содержат пользовательской кириллицы (добавлены в проверяемый список i18n-теста).

## 4. Изоляция сборок

- `dist/vk` включает `src/platform/vk/vk-payments-adapter.ts`, `src/platform/vk/vk-payments-factory.ts`, `src/app/commerce-vk.ts`, `src/app/commerce-controller.ts`, официальный `@vkontakte/vk-bridge`; runtime содержит `/vk/payments/catalog`, `/vk/payments/inventory`, `VKWebAppShowOrderBox`, `vk-order-`. Серверные модули (`server/**`, `vk-payments-service`, `vk-order-repository`) в клиентский бандл не входят.
- `dist/web`, `dist/playgama` (app-файлы; vendor `playgama-bridge.js` проверяется отдельно), `dist/android` не содержат VK payments adapter/factory/commerce-vk/SDK/endpoint-маркеров. Playgama остаётся на `commerce-playgama`/`commerce-none` без изменений.

## 5. Проверки

- `npx vitest run src/platform/vk/vk-payments-adapter.test.ts` — 31 тест (fake bridge/fetch/token/timers: mapping/validation/disabled/retry, capabilities, grant only from inventory, polling/delayed callback/timeout, order_id precision, cancel/fail/reject/throw/malformed, missing token/401/network/malformed/refunded/mismatch, busy, dispose during poll/order box, no token logging, restore/duplicates/refund/unknown, consume not_applicable; снимок `revocations()` из authenticated inventory, ошибки/401/malformed его не меняют, успешный новый снимок заменяет/очищает, purchase polling регистрирует refunded, dispose очищает).
- `npx vitest run src/app/commerce-controller.test.ts` — 29 тестов (включая 6 новых: refunded entitlement снимает owned/equipped, refunded premium уменьшает баланс и создаёт debt при потраченных кристаллах, смешанные active grants + несколько refunds, `storage_unavailable` повторяется на следующем restore, failed restore/брошенный revocations accessor безопасны, RU/EN уведомления).
- `npx vitest run src/app/commerce-vk-payments.test.ts` — 12 тестов (rewarded во время незавершённой загрузки каталога, каталог→UI/`grantMap`, rewarded+interstitial, entitlement paint + premium_credits_100 через ledger, reload/open idempotency, pending→restore после callback, restore on start, refund reconciliation через реальный адаптер после возврата окраски и кредитов, смешанный active+refunded restore, payments disabled→ads-only fallback и retry on open, no server/token→ads-only, missing token, cancelled/refunded, dispose).
- `npx vitest run src/app/online-session-token.test.ts` — 7 тестов (sessionAccess/serverUrl, кэш активной сессии, shared VK sign-in между open и commerce, guest ensure, ошибки→null, null server/disposed, createOwnServerOnline).
- `npx vitest run src/app/WarApp.test.ts` — 22 теста, включая передачу sessionAccess в commerce и отсутствие полей у driver без sessionAccess.
- `npx vitest run src/platform/vk/platform-build.test.ts src/platform/playgama/platform-build.test.ts` — build-contract зелёный (VK payments модули/маркеры в VK; отсутствие в web/playgama/android; server-модули не в VK).
- `npx vitest run src/i18n/catalog.test.ts` — 7 тестов; новые модули включены в проверку отсутствия кириллицы вне каталогов.
- Итоговые прогоны `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `prettier`, `npm run arch:check` и сборки `build`, `build:vk`, `build:playgama`, `build:android` — см. отчёт субагента в сессии.

## 6. Ограничения и следующие шаги

- **Реальный VK не проверялся:** order box в VK iframe/WebView (включая Android/Mobile Web, где `success` приходит и при ошибке сервера), реальные callback-и `order_status_change(_test)`, задержки callback, лимиты/ошибки SDK, реальный PostgreSQL — только fake bridge/fetch/timers и контракт рабочего дерева сервера. Перед релизом нужен sandbox QA с тестовыми голосами и настроенным каталогом в кабинете VK.
- **Параллельный серверный срез:** read-endpoints и форма ответов на момент реализации находятся в незакоммиченных изменениях `server/**` (ADR 0017 обновляется server-foundation); если итоговый контракт изменится, адаптер/тесты нужно синхронизировать (ожидаемые поля/пути зафиксированы в §1).
- **Соответствие каталога entitlement (обновлено в раунде 17):** `server/config/vk-payments-catalog.example.json` приведён к известным игровым id: `paint_polar_night` → `paint:polar_night` (цена 15 голосов) и `paint_magma` → `paint:magma` (18 голосов, скидка 3), плюс `premium_credits_100` → +100 ◆. Оба entitlement входят в `COSMETIC_ENTITLEMENTS`, поэтому локальный `CareerStore.applyCommerceGrant` принимает серверный grant; для других id по-прежнему нужен согласованный каталог. `premium_currency` работает с любым положительным amount.
- **Возвраты:** adapter/restore исключают refunded заказы и не выдают grant; снимок `revocations()` из authenticated inventory и `CommerceController.restorePurchases()` отзывают ранее начисленные локальные гранты через `CareerStore.applyCommerceRevoke` (идемпотентно, с debt для потраченной валюты и снятием окраски/экипировки). Детали — [ADR 0033](0033-refund-reconciliation.md). Серверный возврат денег VK и серверное списание/спендинг остаются отдельным контуром; реальный VK refund callback/QA не проверялись.
- **Polling semantics:** grant/pending определяется опросом inventory после success в пределах окна `[0,400,800,1500,2500]` мс (deadline 10с); поздний callback после `pending` подтягивается только при следующем `open()`/restore/перезагрузке. Автоматического фонового опроса после `pending` нет. Повторный явный клик после завершения попытки открывает новый order box (приложение не блокирует повторную покупку навсегда).
- **VK Payments ≠ Android billing:** Android использует собственный consent/ads-контур (ADR 0014/0015); VK payments adapter в Android/web/Playgama не входит. Реальный Android billing не реализован.
- Серверный ledger и локальный профиль — две записи; идемпотентность обеспечивается `vk-order-<orderId>` в локальном ledger, а при новом устройстве/профиле restore из authenticated inventory повторно применяет активные grant-ы (локальный ledger пуст → начисление произойдёт; повторные restore на том же профиле не дублируют).
