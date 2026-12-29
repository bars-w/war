# ADR 0017 — Серверный контур заказов VK Games (голоса ВКонтакте): get_item / order_status_change

- **Статус:** принято для серверного контура заказов и серверного purchase-ledger (раунд 7). Реальный VK sandbox/order box, клиентский адаптер и синхронизация с игровым инвентарём — следующие шаги.
- **Дата:** 2026-12-29.
- **Связанные документы:** ADR 0001/0003 (рейтинг и PostgreSQL), 0004 (VK auth), 0009/0011 (Playgama commerce), 0012 (VK ads + границы VK Games commerce).

## Официальные источники (проверены 2026-12-29)

Страницы доступны на `dev.vk.ru` (старые `dev.vk.com`/`vk.com/dev` адреса перенаправляют/404):

- [Платежи виртуальной валютой — обзор](https://dev.vk.ru/ru/api/payments/overview)
- [Продажа виртуальных ценностей ВКонтакте](https://dev.vk.ru/ru/api/payments/virtual-goods/vk)
- [Обработка платёжных уведомлений ВКонтакте](https://dev.vk.ru/ru/api/payments/notifications/vk) — формат тела, подпись, ошибки/коды, примеры
- [`get_item`](https://dev.vk.ru/ru/api/payments/notifications/get-item) — поля уведомления и ответа
- [`order_status_change`](https://dev.vk.ru/ru/api/payments/notifications/order-status-change) — поля, статусы, ответ
- [Тестирование платежей](https://dev.vk.ru/ru/api/payments/testing) — суффикс `_test` и совпадение test/live `order_id`
- [Подключение платежей (настройки игры)](https://dev.vk.ru/ru/games/settings/payments/setting-up) — URL callback, версия API 5.132+
- [`VKWebAppShowOrderBox`](https://dev.vk.ru/ru/bridge/VKWebAppShowOrderBox)
- [Продажа игровых товаров](https://dev.vk.ru/ru/games/monetization/digital-goods)
- Установленный клиентский пакет `@vkontakte/vk-bridge@3.1.0`: `dist/types/data.d.ts` и `src/types/data.ts` (`OrderRequestOptions`, `VKWebAppShowOrderBoxResponse`, `OrderBoxShowingStatus`, `OrderRequestOptions { type:'item'; item:string }`).

## Установленные факты протокола (без домыслов)

1. **Уведомления** — `POST` с телом в UTF-8 `application/x-www-form-urlencoded` (пары `key=value`, разделитель `&`). Строковые значения закодированы в PHP-стиле (`+` = пробел, `%XX`); перед проверкой подписи их нужно декодировать.
2. **Подпись `sig`:** все пары `key=value`, **кроме `sig`**, сортируются по имени параметра, склеиваются без разделителей, к строке добавляется «защищённый ключ» приложения, вычисляется MD5 (нижний hex). Сравнение — с переданным `sig`. Ошибка подписи по таблице ошибок — код **`10`**, `critical: true`. В JS-примере на странице уведомлений для неверной подписи ошибочно указан код `20`; следуем таблице кодов (`10`). Опубликованные в примерах значения `sig` (`a71e…`, `ab87…`) не воспроизводятся с демо-ключом `abcdEFGHji12345` из PHP/JS-примеров (неизвестен ключ, которым подписаны примеры); в тестах используются независимо вычисленные MD5-векторы для известного тестового секрета и официальные тела примеров для проверки парсинга/полей.
3. **Формат ошибки:** `{"error":{"error_code":<integer>,"error_msg":"...","critical":<boolean>}}`. Коды: `2` временная ошибка (`critical:false`, VK повторит), `10` несовпадение подписи, `11` неверная структура/обязательные параметры, `20` товара не существует, `21` нет в наличии, `22` пользователя не существует, `100..999` ошибки приложения с обязательным `error_msg`.
4. **`get_item` / `get_item_test`:** параметры примера — `app_id, item, lang, notification_type, order_id, receiver_id, user_id, version, sig`; `site` (`VK`/по умолчанию `OK`) в таблице указан, но в официальном примере отсутствует. Ответ успеха: `{"response":{"title","price","photo_url","discount","item_id","expiration"}}`; обязательны `title` (до 48 символов) и `price` (целое, голоса); `photo_url` — полный URL; `discount` — `1..1000` и меньше `price` (либо `0`/нет); `item_id` — то же, что `item`; `expiration` — секунды кэша (документированный диапазон `600..604800`; если не передан/`0..599`, платформа использует `3600`). **В актуальной официальной странице поле называется `expiration`, а не `exp_date`.** Товар отсутствует → ошибка `20`.
5. **`order_status_change` / `order_status_change_test`:** параметры — `app_id, date (unix seconds), item, item_discount, item_id (внутренний id проданного товара от VK), item_photo_url, item_price, item_title, notification_type, order_id, receiver_id, status, user_id, version, sig`. `status` принимает **`chargeable`** (подтверждение оплаты; выдать товар) и **`refunded`** (возврат; отозвать выданное); других статусов в документации нет. Ответ успеха: `{"response":{"order_id":<integer>,"app_order_id":<integer>}}`; `app_order_id` уникален для заказа и стабилен при повторах; при ошибке VK может автоматически отменить заказ. `receiver_id` сейчас совпадает с `user_id`, но документация допускает различие в будущем. **Test-режим:** к `notification_type` добавляется `_test`, ответы должны быть такими же, а `order_id` тестовых и боевых уведомлений **могут совпадать**.
6. **Клиентский вызов:** `VKWebAppShowOrderBox({type:'item', item:'<id до 64 символов>'})`. Официальная страница описывает результат `{success:boolean, order_id:string}` (а установленные типы `@vkontakte/vk-bridge@3.1.0` — `{status:'cancel'|'success'|'fail', order_id:string}`); на Android/Mobile Web успех приходит даже при ошибке сервера. Клиентский `success`/`order_id` **не является доказательством оплаты**; источник истины — проверенный `order_status_change`.
7. В документации нет отдельного статуса `chargeback` или иного возврата, кроме `refunded`; возврат инициирует поддержка VK, приложение/пользователь — нет.

## Что реализовано

### 1. Чистый протокол/каталог/машина состояний — `server/src/payments/vk-payments.ts`

- `parseVkFormUrlEncoded(raw)` — строгий PHP-совместимый декодер (`+`→пробел, percent-decoding до проверки подписи), UTF-8; лимит тела **32 KiB**, ≤64 полей, значение ≤8192 символов, ключ `[A-Za-z0-9_.-]{1,64}`; отклоняет пустое тело, пустые сегменты, отсутствие `=`, битый `%`/UTF-8, дубли ключей, NUL/управляющие символы; результат без прототипа (защита от `__proto__`).
- `computeVkSignature` / `verifyVkSignature` — MD5 (Node `crypto`) отсортированных decoded-пар без `sig` + секрет; проверка формата `sig` (32 lowercase hex) и `timingSafeEqual`; пустой секрет запрещён; секрет/подпись не возвращаются в ошибках.
- `parseVkNotification` — строгие парсеры `get_item(_test)` и `order_status_change(_test)`: только документированные поля (для `get_item` опциональный `site`; для `order_status_change` ровно 15 полей), безопасные целые (safe integers, canonical decimal без ведущих нулей), версия `N.N`, URL только http(s), непустые строки/контроль длины, `discount` `0..1000` и `< item_price`, `status` только `chargeable|refunded`, `notification_type` только четыре поддерживаемых значения; `site` допускается `VK` или отсутствует, явный `OK` отклоняется как неподдерживаемая площадка; `get_item_test`/`order_status_change_test` дают `environment:'test'`, остальные — `'live'`.
- `parseVkPaymentsCatalog` / `loadVkPaymentsCatalogFile`: каталог — **только серверный**. Схема: `{version:1, currency:'VK', products:[{itemId,title,description?,titles?,photoUrl?,price,discount?,expiration?,grant}]}`; `description` — optional 1..160 printable characters (клиент может использовать `title` как fallback). `grant` — `entitlement` (`entitlementId`) для косметической окраски/предмета или `premium_currency` (`amount`) для внутренней премиум-валюты; никаких лутбоксов/наборов случайных наград и товаров, влияющих на баланс боя, в примере каталога нет. Проверяются уникальность `itemId`, длина/формат, title ≤48, цена `1..2147483647`, скидка, URL, срок кэша, суммы/вид grant. Ошибка `VkCatalogError` не эхо-воспроизводит содержимое файла. `config/vk-payments-catalog.example.json` — пример с `paint_polar_night`, `paint_magma` (скидка 3) и `premium_credits_100`; **ID/цены/URL провизорны**, требуют настройки в кабинете VK и реальных ассетов.
- `getVkItemResponse` — локализация заголовка по `lang` (`titles[lang] ?? title`), ответ ровно с `item_id/title/price/discount/photo_url?/expiration?` (`description` в ответ VK `get_item` не добавляется). `getVkPublicCatalog(catalog)` — клиентская live-проекция: `{environment:'live',currency:'VK',products:[{itemId,title,description?,photoUrl?,price,discount,expiration?,grant}]}`; внутренние `titles`/пути/секреты не попадают, grant повторно валидируется (только `entitlement` с `entitlementId` или `premium_currency` с положительным `amount`, лишние поля grant отклоняются).
- `applyVkOrder(existing, event, newAppOrderId, nowIso)` — чистая машина состояний заказа:
  - ключ заказа — **(environment, orderId)** из-за официального предупреждения о совпадении test/live `order_id`;
  - первый `chargeable`: создать заказ `status:'chargeable'`, `effect:'grant'`, `result:'charged'`; `amount = item_price` (голоса), `item_discount` хранится отдельно — формула «итог = price − discount» в документации не описана и не выдумывается;
  - повтор `chargeable` с теми же параметрами (включая `itemTitle`/`itemPhotoUrl`, цену, скидку, игрока, `vk_item_id`, environment): `applied:false, effect:'none', result:'duplicate_charge'`, возвращается исходный заказ и тот же `app_order_id`;
  - любое расхождение (сумма, скидка, товар, VK item id, игрок, environment, title/photo) → `order_conflict`, без мутации;
  - `refunded` после `chargeable`: один переход `status:'refunded'`, `refundedAt`, `effect:'revoke'`, `result:'refunded'`; повтор `refunded` → `duplicate_refund`, без повторного отзыва; `chargeable` после `refunded` → `order_already_refunded`, без grant;
  - `refunded` при отсутствии заказа (refund-before-charge): создаётся запись `status:'refunded'`, `chargedAt:null`, `effect:'none'` (без выдачи) и последующий `chargeable` отклоняется;
  - `amount !== item_price`, невалидный `appOrderId`/время → `invalid_event`.

### 2. Сервис callback — `server/src/payments/vk-payments-service.ts`

`handleFormBody(raw)` / `handleNotificationParams(decoded)`:

1. Разбор формы (ошибка → `11`) → проверка подписи (`10`) → разбор уведомления (`11`; неизвестный тип/площадка → app-defined `100`).
2. `app_id` должен совпадать с настроенным `VK_APP_ID` (иначе `100`).
3. `get_item` → ответ из серверного каталога или `20`.
4. `order_status_change`: `user_id` должен совпадать с `receiver_id` (подарки в этом срезе не поддерживаются → `100`); товар из каталога (иначе `20`); `item_price` и `item_discount` обязаны точно совпасть с каталогом (иначе `100`, без заказа/grant); `playerId = vk-<user_id>`, проверяется существование аккаунта (`auth_accounts`) → иначе `22`. После этого вызывается `repository.applyOrderEvent(event)`; результат `order` → `{"response":{"order_id":Number(orderId),"app_order_id":appOrderId}}` для charge, duplicate, refund и duplicate refund. `order_conflict`/`order_already_refunded` → `100 critical:true`; инфраструктурная ошибка репозитория → `2 critical:false` (VK повторит); никакие секреты/подписи/тела не логируются и не возвращаются в ошибках.

### 3. Хранилище и ledger

Порт `VkOrderRepository` (`server/src/payments/vk-order-repository.ts`): `playerExists`, `applyOrderEvent`, `getOrder`, `listOrderEvents`, `listEntitlements(playerId, environment='live')`, `getPremiumCurrencyBalance(playerId, environment='live')`, плюс аддитивные read-методы для клиентского инвентаря: `listOrders(playerId, environment='live')` (все заказы, включая refunded, сортировка по `app_order_id`), `listActiveEntitlements(playerId, environment='live')` (`revoked_at IS NULL`, с `itemId` из заказа), `listConfirmedCurrencyCredits(playerId, environment='live')` (только credit live-заказов в статусе `chargeable` и без debit-записи; refund-before-charge кредита не имеет).

- **`InMemoryVkOrderRepository`** — тесты/локально; мьютекс сериализует `applyOrderEvent`; регистрация игроков (`vk-<id>`); хранит заказы/события/entitlements/currency ledger, возвращает копии.
- **`PostgresVkOrderRepository`** + миграция **`server/migrations/0003_vk_payments.sql`**:
  - `server_purchase_orders` (PK `(environment, order_id)`, `app_order_id SERIAL UNIQUE`, FK `player_id → auth_accounts`, `status CHECK IN ('chargeable','refunded')`, `environment CHECK`, `currency='VK'`, `amount/item_price/item_discount >= 0`, `amount = item_price`, discount check, `grant_kind`/`grant_key`/`grant_amount` snapshots, `vk_date`, `notification_type`, timestamps and status/timestamp constraints);
  - `server_purchase_order_events` (PK `(environment, order_id, status)`, FK на заказ) — по одной записи на charge/refund;
  - `server_entitlements` (PK `(environment, order_id, entitlement_id)`, FK заказ/аккаунт; `revoked_at` заполняется ровно один раз при возврате);
  - `server_currency_ledger` (PK `(environment, order_id, direction)`, `direction IN ('credit','debit')`, `currency='premium_currency'`, `amount > 0`; баланс = credit − debit по live/test раздельно).
  - **Атомарность:** одна транзакция READ COMMITTED: проверка аккаунта → `SELECT ... FOR UPDATE` существующего заказа → `applyVkOrder`; для нового заказа `INSERT ... ON CONFLICT (environment,order_id) DO NOTHING RETURNING app_order_id`, при гонке — откат и повторное чтение; запись order/event/entitlement или currency credit/debit и `COMMIT`; любая ошибка → `ROLLBACK` и reject (сервис отвечает VK `error_code:2, critical:false`).
  - Официальный test-mode: всё хранится с `environment='test'`, не смешивается с `live`; будущий игровой профиль обязан читать только live (или явно тестовый контур).
  - **Это серверный purchase-ledger + read-only клиентская проекция, а не игровой инвентарь.** Начисление зафиксировано в `server_purchase_orders`/`server_entitlements`/`server_currency_ledger`; read API отдаёт подтверждённые live-данные, но игровой профиль/бой пока не читают их и не выдают окраски; списание premium-валюты отсутствует — интеграция с игровым state/storage и выдача косметики в бой остаются следующими шагами. Баланс premium currency начисляется/сторнируется в ledger, spending endpoint отсутствует; «дважды потратить» через сервер пока невозможно, т.к. траты не реализованы и не выдаются за готовые.

### 4. HTTP и конфигурация

- Маршруты (POST, URL-encoded): `<prefix>/get_item` и `<prefix>/order_status_change`, prefix из **`VK_PAYMENTS_PATH_PREFIX`** (default `/vk/payments`). Регистрируются только когда сервис создан: `VK_PAYMENTS_ENABLED=true` **и** `VK_APP_ID`, `VK_APP_SECRET`, `VK_PAYMENTS_CATALOG_FILE` заданы, **и** есть PostgreSQL pool в `main.ts`. Без включения оба пути дают прежний `404 not_found`; запуск без новых env не изменён.
- `VK_PAYMENTS_ENABLED`: default `false`; принимает `true/1` и `false/0/пусто`, иные значения → `ConfigError`; при `true` отсутствие `VK_APP_ID`/`VK_APP_SECRET`/`VK_PAYMENTS_CATALOG_FILE` → `ConfigError` без эха секрета.
- `VK_PAYMENTS_CATALOG_FILE`: путь к JSON каталогу (обязателен при enabled; файл читается в `startServer`, ошибка чтения/валидации останавливает запуск); пример — `server/config/vk-payments-catalog.example.json`. Путь не имеет значения по умолчанию.
- `VK_PAYMENTS_PATH_PREFIX`: абсолютный путь без завершающего `/`, допустимые сегменты `[A-Za-z0-9/_-]`, default `/vk/payments`.
- HTTP-разбор callbacks отдельный от JSON API: тело читается с лимитом **32 KiB** (`readLimitedBody`, `413 payload_too_large`); `Content-Type`, если указан, обязан быть `application/x-www-form-urlencoded` (с параметрами `; charset=utf-8` допустим; иначе `415 unsupported_media_type`); отсутствие `Content-Type` допускается для совместимости; не-UTF-8/битая форма → HTTP 200 с VK `error_code:11` (VK ждёт JSON); неверный метод → `405` + `Allow: POST`; callback не требует Bearer/сессии и не блокируется проверкой CORS/Origin (VK — серверный POST без Origin; при настроенном CORS-allowlist обычные заголовки применяются как для всех маршрутов, `OPTIONS` с разрешённым Origin получает 204). Успех/ошибки бизнес-логики — HTTP 200 с документированным JSON VK. Callback URL для кабинета VK: `https://<host><prefix>/get_item` и `.../order_status_change` (или единый URL, обрабатывающий оба типа; наш сервер слушает оба пути).
- `main.ts` передаёт `vkPayments` и `vkPaymentsPathPrefix` в `createHttpServer`; без `vkPayments` пути не зарегистрированы. `VK_APP_SECRET` — тот же защищённый ключ приложения, что и для VK launch params; в логи не попадает (логируется только `database: configured/not_configured`).

### 5. Клиентский read API: `GET <prefix>/catalog` и `GET <prefix>/inventory`

Оба маршрута используют тот же `VK_PAYMENTS_PATH_PREFIX` и включаются/отключаются тем же conditional-payments блоком, что callbacks (без сервиса/`VK_PAYMENTS_ENABLED` → `404 not_found`). `Cache-Control: no-store`, `Content-Type: application/json; charset=utf-8`, `X-Content-Type-Options: nosniff`; CORS/preflight работают через общий механизм, `GET` без `Origin` разрешён. Неверный метод → `405` + `Allow: GET`. Ошибки не содержат сырых исключений/секретов.

**`GET <prefix>/catalog`** — без авторизации, только live-каталог из того же проверенного `VkPaymentsCatalog`:

```json
{
  "environment": "live",
  "currency": "VK",
  "products": [
    {
      "itemId": "paint_magma",
      "title": "Закат",
      "description": "Косметическая окраска брони «Закат».",
      "photoUrl": "https://example.com/war/vk-payments/paint-ember.png",
      "price": 18,
      "discount": 3,
      "expiration": 3600,
      "grant": { "kind": "entitlement", "entitlementId": "paint_magma" }
    },
    {
      "itemId": "premium_credits_100",
      "title": "100 премиум-кредитов",
      "price": 7,
      "discount": 0,
      "grant": { "kind": "premium_currency", "amount": 100 }
    }
  ]
}
```

`description`/`photoUrl`/`expiration` опускаются, если не заданы в каталоге; `discount` всегда присутствует (`0` при отсутствии скидки); внутренние `titles`, путь к файлу каталога, `VK_APP_ID/SECRET` не отдаются. Небезопасные/неизвестные grant kinds и extra-поля grant отклоняются и парсером каталога, и повторной проверкой `getVkPublicCatalog` (иначе `VkCatalogError` → generic 500 без деталей).

**`GET <prefix>/inventory`** — `Authorization: Bearer <session token>` (тот же `AuthService.authenticateSession`, что `/me`). Без/битый/чужая/отозванная/истёкшая сессия → `401 {"error":"unauthorized"}` + `WWW-Authenticate: Bearer` в существующем формате; без auth-стека → `503 auth_unavailable`; ошибка чтения репозитория → generic `500 internal_error` без деталей. Для валидной сессии возвращается только `session.playerId` и только `environment:'live'`:

```json
{
  "playerId": "vk-1",
  "environment": "live",
  "orders": [
    {
      "orderId": 2044861,
      "itemId": "paint_magma",
      "status": "chargeable",
      "amount": 18,
      "currency": "VK",
      "createdAt": "2026-12-29T00:00:00.000Z",
      "updatedAt": "2026-12-29T00:00:00.000Z"
    }
  ],
  "entitlements": [
    {
      "orderId": 2044861,
      "itemId": "paint_magma",
      "entitlementId": "paint_magma",
      "grantedAt": "2026-12-29T00:00:00.000Z"
    }
  ],
  "currencyCredits": [
    {
      "orderId": 2044862,
      "itemId": "premium_credits_100",
      "amount": 100,
      "grantedAt": "2026-12-29T00:00:00.000Z"
    }
  ]
}
```

- `orders`: все live-заказы игрока (включая `refunded`), `orderId` — JSON integer (из canonical decimal БД), сортировка по `app_order_id ASC`; поля ровно `orderId,itemId,status,amount,currency,createdAt,updatedAt`. После refund заказ остаётся в истории со статусом `refunded` и обновлённым `updatedAt`.
- `entitlements`: только live-записи с `revoked_at IS NULL`; `orderId,itemId,entitlementId,grantedAt`. После refund соответствующая запись исчезает; повторный refund не создаёт дублей; новая покупка того же товара другим заказом снова даёт активную запись.
- `currencyCredits`: только live credit-записи `premium_currency`, чей заказ остаётся `chargeable` и для которых нет debit-записи; `orderId,itemId,amount,grantedAt`. После refund кредит исчезает (и debit, и статус заказа исключают его); refund-before-charge не даёт credit; дубликаты charge/refund не размножают записи.
- Test-режим (`environment='test'`) никогда не попадает в live inventory, даже при совпадении `order_id`; другой игрок не видит чужие заказы/права/кредиты. Токены/секреты/подписи в ответ не входят.
- Клиент маппит: entitlement → `PurchaseGrant{kind:'entitlement',productId:itemId,entitlementId,transactionId:'vk-order-${orderId}'}`; currencyCredit → `PurchaseGrant{kind:'consumable',currency:'premium',amount,transactionId:'vk-order-${orderId}'}`. `ShowOrderBox`-ответ с `order_id` остаётся только сигналом ожидания: клиент ждёт появления заказа в inventory/подтверждённого entitlement/credit (поллинг inventory или отдельный статус-запрос — следующий шаг), не выдавая grant самостоятельно.
- SQL read-запросы: `SELECT ... FROM server_purchase_orders WHERE player_id=$1 AND environment=$2 ORDER BY app_order_id`; active entitlements — join с orders + `revoked_at IS NULL`; confirmed credits — join с orders + `LEFT JOIN server_currency_ledger d` (debit) + `d.order_id IS NULL` (pg-mem не исполняет коррелированный `NOT EXISTS` в этом запросе, поэтому LEFT JOIN). Существующих индексов 0003 (`player_id, environment, ...`) достаточно для фильтрации; новая миграция `0004` не требуется.

## Проверка

`npm --prefix server run check` — **490 тестов в 23 файлах**, все зелёные (362 прежних, включая 2 интеграционных resume-теста другого агента, + 128 новых/обновлённых; из них 10 добавлено в read-API срезе):

- `tests/payments/vk-payments.test.ts` (73): официальные тела `get_item_test`/`order_status_change_test` (декодирование UTF-8/кириллицы/URL), независимые MD5-векторы, tamper/подмена полей/uppercase/otсутствие sig, все документированные поля и ошибки парсинга, лимиты формы/прототип, каталог (пример и негативные кейсы, optional `description`, `getVkPublicCatalog` exact shape и отказ неизвестных/невалидных grant kinds/extra-полей), машина `applyVkOrder` (grant/duplicate/conflict/refund/refund-before-charge/charge-after-refund), локализация `get_item`.
- `tests/payments/vk-payments-service.test.ts` (19): get_item success/20/100, подпись/10, форма/11, локальный/тестовый режим, успешный charge/duplicate/refund/duplicate refund/refund-before-charge/conflict, premium ledger, test/live одинаковый `order_id`, неизвестный товар/игрок (`20`/`22`), mismatch суммы/скидки/получателя/app_id (`100`), ошибка репозитория (`2 critical:false`), конкурентные `Promise.all` (8×charge, 8×refund, charge/refund race), отсутствие частичных изменений в InMemory при сбое до мутации; read-проекции: точный public catalog без `titles`/секретов, пустой inventory, live orders/active entitlements/currency credits, refund/refund-before-charge, test/чужой игрок.
- `tests/payments/vk-payments-postgres.test.ts` (8, pg-mem): применение 0003 и CHECK/FK/PK ограничений, Postgres-репозиторий с сервисом — order/events/entitlement/ledger, стабильный `app_order_id`, duplicate/refund/revoke, test/live namespace, конкурентные duplicate/refund/race, откат при сбое `INSERT` события/ledger через `interceptPool` и успешный повтор, прямой отказ `unknown_player` без записей; read-запросы инвентаря: live orders/active entitlements/confirmed credits, refund/refund-before-charge, test-изоляция, чужой игрок.
- `tests/payments/vk-payments-http.test.ts` (10): реальный HTTP loopback — URL-encoded form callbacks, `get_item` локализация, order charge/duplicate/refund/premium, VK JSON ошибок 10/11/20/22/100/2, битый UTF-8/проценты, `415` для JSON, `413` >32KiB, `405`, custom prefix, disabled routes → 404, preflight 204, repository failure → code 2 без секрета; запуск `startServer` с `VK_PAYMENTS_ENABLED=true`, fake lazy `DATABASE_URL`, example catalog и реальный подписанный `get_item`; read API: GET public catalog (exact shape/JSON/no-store/CORS/no secrets/405/prefix/disabled 404/preflight), inventory 401 без/битого/отозванного токена, пустой/подтверждённый/дубликаты/refund/refund-before-charge/test/чужой игрок, JSON content-type/cache, отсутствие токенов/секретов.
- `tests/config.test.ts` (67, +18): новые поля/env default/false/true/blank/invalid/requirements/path prefix/catalog path без эха секрета.
- Регресс: все прежние 362 теста (включая http-cors, resume/reconnect, gateway, auth, rating) зелёные; `npm run arch:check` в корне проверяется отдельно и не затронут.

**Не проверено:** реальный VK sandbox/тестовые голоса, реальная доставка callback от VK, реальный `VKWebAppShowOrderBox` на Android/Mobile Web/Web, реальный PostgreSQL (локально проверен на 17.12 вместе с миграциями, блокировками, rollback и конкурентными сценариями — см. [ADR 0022](0022-real-postgres-validation.md); production deployment/большая нагрузка не проверялись), реальный каталог/ассеты/цены в кабинете VK.

## Ограничения и следующие шаги

1. **Клиентский read API готов; адаптер/UI — вне server/** (параллельная работа другого субагента).** Контракт для `src/platform/vk/vk-payments-adapter.ts` / `PurchasesPort` (`status`, `capabilities`, `listProducts`, `purchase`, `restore`, `consume`):
   - `purchase(productId)`: вызвать `bridge.send('VKWebAppShowOrderBox',{type:'item', item:productId})`; `cancel/fail` → `{status:'cancelled'|'failed'}`; `success`/`order_id` → **никогда** не `{status:'purchased', grant:...}`, только `{status:'pending'}` (ожидание подтверждения сервером). Клиентский `success` на Android приходит даже при ошибке сервера.
   - `listProducts`: читать `GET <prefix>/catalog` (без авторизации; live `environment/currency/products`, поля `itemId,title,description?,photoUrl?,price,discount,expiration?,grant`; цены в голосах — только из серверного каталога).
   - `restore`: читать `GET <prefix>/inventory` с Bearer-сессией; маппить `entitlements[]` (только активные) в `PurchaseGrant{kind:'entitlement',productId:itemId,entitlementId,transactionId:'vk-order-${orderId}'}` и `currencyCredits[]` (только подтверждённые) в `{kind:'consumable',currency:'premium',amount,transactionId:'vk-order-${orderId}'}`; `orders[]` использовать для pending-подтверждения (сравнить `String(orderId)` с `order_id` из `ShowOrderBox`, дождаться `status==='chargeable'` и наличия entitlement/credit).
   - `consume`: `not_applicable` для постоянных окрасок/косметики; для premium currency списание выполняет серверный ledger-контур после появления игрового инвентаря/спендинга, не клиент.
   - UI: показывать товар/цену из каталога, после `pending` — статус «ожидает подтверждения» и опрос `GET inventory` до подтверждения/refund/ошибки; ошибки/неподдерживаемая платформа → `unavailable`/`failed`.
2. **Игровой профиль/инвентарь:** подключить `GET inventory`/`server_entitlements` (активные окраски) и `server_currency_ledger` (баланс premium currency) к игровому профилю/бою, реализовать серверное списание валюты и выдачу косметики в бой; до этого read API отдаёт только подтверждённый серверный purchase-ledger, а игровое состояние/выдача остаются следующими шагами. Никаких pay-to-win/лутбоксов в каталоге; оператор обязан проверять закупки/ассеты.
3. **Реальный VK:** зарегистрировать игру, получить «защищённый ключ»/`VK_APP_ID`, указать URL callback в кабинете, версия API 5.132+, тестировщики платежей, тестовые голоса, проверить реальные `get_item`/`order_status_change(_test)`, `VKWebAppShowOrderBox`; проверить, приходит ли `site`/`item_discount`/`item_title` в реальных уведомлениях именно так, как в примерах; при необходимости расширить whitelist языка/полей. Каталог в example провизорный.
4. **PostgreSQL:** `0001..0003` и Postgres-репозитории проверены на локальном настоящем PostgreSQL 17.12 (миграции/идемпотентность/rollback/конкурентные charge/refund и rating-гонки/HTTP+WS smoke) — см. [ADR 0022](0022-real-postgres-validation.md). Остаются production/staging deployment, TLS/бэкапы/PgBouncer, реальный нагрузочный профиль и эксплуатационные ретеншен/индексы при необходимости.
5. **Возвраты/списания:** документированный `refunded` создаёт ровно один reversal (entitlement `revoked_at`, ledger debit) и блокирует поздний charge; если premium currency уже потрачена гипотетическим будущим спендингом, потребуется политика отрицательного баланса/долга/ограничения — сейчас спендинга нет. Отдельного chargeback-статуса в официальной документации нет.
