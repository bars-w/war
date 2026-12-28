# ADR 0010 — Playgama commerce composition, ledger sync and storefront

- **Статус:** принято; реализовано и покрыто unit/композиционными/build-contract тестами. Реальный Playgama Sandbox/QA, платежи и реклама не проверялись.
- **Дата:** 28.12.2026.
- **Связанные документы:** [ADR 0002](0002-commerce-boundaries.md), [ADR 0009](0009-playgama-commerce-adapters.md), [план v2](../plans/2026-12-28-war-top-indie-v2-plan.md).

## 1. Граница платформы и сборок

- `@commerce` — новый Vite/tsconfig alias по аналогии с `@online`:
  - Playgama → `src/app/commerce-playgama.ts` (композиция: `createPlaygamaCommerce` + `CommerceController`);
  - web/VK → `src/app/commerce-none.ts` (`createWarCommerce = () => null`).
- `WarAppDeps.commerce?: CreateWarCommerce` — необязательная фабрика композиции. `WarApp.boot()` вызывает её только после `await platform.init()` (Playgama PlatformAdapter уже дождался `bridge.initialize()`), передаёт `CareerStore` и создаёт runtime. Ошибка/отсутствие фабрики или сервиса не ломает запуск: магазин остаётся без премиум-секции.
- SDK (`@playgama/bridge`) импортируется только в `src/platform/playgama/**` и в `src/app/commerce-playgama.ts` (Playgama-only точка сборки, как `online-playgama.ts`). Компоненты UI/фичи используют только контракты/структурные типы; UI не импортирует платформу.
- `WarApp.dispose()` вызывает `runtime.dispose()`: контроллер снимает подписчиков и вызывает `dispose()` обоих адаптеров (снятие listener'ов рекламы, очистка таймеров).
- Порты `AdsPort`/`PurchasesPort` отсутствуют у web/VK; `dist/web` и `dist/vk` не содержат Playgama SDK, адаптеров, `crystals_*`/`rewarded_crystals`/`paint_polar_night` или модулей `commerce-playgama`/`commerce-controller`.

## 2. Модель прав, валюты и персистентность (один источник истины)

Выбран вариант **единого атомарного профиля**: необязательное поле `PlayerProfileV4.commerce?: MonetizationState` (формат профиля остался `version: 4`, ключ `sector07.career.v14` и прежние ключи/бэкапы не менялись).

- `commerce` — существующий чистый журнал из `src/features/monetization/entitlements.ts` (`version: 1`, `accounts`, `ownedEntitlements`, `transactions`). В нём хранятся только `transactionId`, `productId`, статус `applied|refunded` и грант. Сырые `Purchase`, чеки, токены и тексты ошибок не сохраняются и не логируются.
- Журнал лежит в том же JSON профиля, что и `meta.crystals`/`owned`, поэтому запись идёт одним `CareerStore.persist()` (с существующими backup/conflict/quarantine/import/export правилами). Отдельного sync-ключа и расхождения между двумя хранилищами нет.
- **Инвариант для профиля с commerce:** `ledger.accounts.premium.balance === meta.crystals` (кошелёк — витрина/расходуемый баланс, журнал — идемпотентный учёт). Для старого профиля без `commerce` единственным кошельком остаётся `meta.crystals`; при первом commerce-начислении журнал засевается текущим балансом (`seedCommerceLedger`), поэтому старые кристаллы не теряются и не удваиваются.
- `CareerStore.applyCommerceGrant(product, transactionId)`:
  - принимает только `consumable` с `currency: 'premium'` или `permanent` с entitlement из явной карты `src/features/monetization/cosmetics.ts` (`paint:polar_night`→10, `paint:magma`→11, `paint:quartz`→12, `paint:brass`→13); soft-валюта, оружие/статы и неизвестные entitlement отклоняются без изменений;
  - вызывает `applyPurchase`; дубликат `transactionId` (включая replay после reload/restore) возвращает `duplicate_transaction`, `already_owned` для повторного permanent — ничего не меняет;
  - consumable увеличивает `accounts.premium.balance` и синхронизирует `meta.crystals`; permanent добавляет paint-id в `owned` (без автоэкипировки и без влияния на бой);
  - во время `recovery-required`/`conflict`/`storage-unavailable` начисление отклоняется с `storage_unavailable` и ничего не пишется (контроллер не вызывает `consume`, чтобы платформа вернула покупку позже);
  - возвращает `{ applied, persisted, reason?, paintId? }`; `persisted` истинно только при `status === 'saved'`.
- `CareerStore.applyCommerceRevoke(transactionId)` (UI пока не использует) вызывает `revokePurchase`, синхронизирует кошелёк с неотрицательным балансом журнала; при нехватке средств возникает `debt`, который блокирует трату кристаллов и погашается из следующего гранта. Отрицательный баланс кошелька невозможен. Возврат краски снимает владение только если на неё не осталось другого entitlement.
- `career.buy()` для окраски за кристаллы: если `commerce` уже есть, списание идёт через `spendCurrency` (баланс и журнал меняются атомарно); без `commerce` — прежнее поведение `meta.crystals -= price`. Списание кредитов журнал не затрагивает.
- `readMonetizationState` строго валидирует сохранённый журнал. Повреждённый/неизвестной версии `commerce` не отбрасывается молча (это могло бы повторно начислить покупки): профиль уходит в штатный recovery с quarantine/backup. Старые сохранения без поля загружаются как раньше.
- `downloadProfile`/импорт переносят журнал вместе с профилем; повторный restore после импорта не начисляет обработанные `transactionId`. Сброс/новая карьера создают профиль без commerce (платформенный restore затем может вернуть постоянные покупки и необработанные consumable).

## 3. Конфигурация Playgama (провизорные значения)

Вся бизнес-конфигурация — в `src/app/commerce-playgama.ts`, адаптеры её не содержат:

| SKU (создать в кабинете Playgama) | Тип | Грант |
|---|---|---|
| `crystals_80` | consumable | +80 ◆ premium |
| `crystals_240` | consumable | +240 ◆ premium |
| `crystals_600` | consumable | +600 ◆ premium |
| `paint_polar_night` | permanent entitlement | `paint:polar_night` → окраска id 10 «Полярная ночь» (косметика) |

- ID/суммы — **провизорные**; при других ID в кабинете изменить `PLAYGAMA_GRANT_MAP`. Цены, названия и валюта берутся только из `payments.getCatalog()` SDK и показываются как есть; без записи в каталоге (или без цены/валюты) товар не появляется и не покупается. Неизвестные SKU отфильтровываются адаптером и контроллером.
- Rewarded: placement `rewarded_crystals` (`PLAYGAMA_REWARDED_AD.placement`), награда `+15 ◆` premium за один подтверждённый `completed` с совпадающим `requestId`. Ключ идемпотентности в журнале: `transactionId = "reward:" + requestId`, productId `rewarded_ad`. Награда начисляется только по явному нажатию в магазине; `dismissed`/`failed`/`unavailable`/чужой `requestId` не дают ничего. Повторный `requestId` (после reload или дубля) отклоняется журналом.
- Interstitial: подключён на естественном break (завершённый матч и возврат в меню) через `notifyNaturalBreak()` с cooldown 180 с, gate меню и временным приглушением звука; см. [ADR 0013](0013-playgama-ad-audio-lifecycle.md). На boot/загрузке/паузе/в бою и при простом `leave()` показ не запускается. SDK-частота и `game_ready` по-прежнему обрабатываются адаптером.
- `config/playgama-bridge-config.json` не меняет форму (токен/leaderboards); каталог товаров, цены и placement `rewarded_crystals` должны быть заведены в кабинете Playgama. В preview без поддержки платежей/рекламы (`isSupported=false`) секция магазина не рисуется, фейковых товаров нет.
- Никаких pay-to-win/лутбоксов/подписок: только premium-валюта для косметики и постоянная косметическая окраска; боевые характеристики не затрагиваются.

## 4. Контроллер и UX

- `src/app/commerce-controller.ts` (`CommerceController implements HangarCommerce`) — платформенно-нейтральный оркестратор над `AdsPort`/`PurchasesPort`/`CareerStore`. UI получает только `CommerceView` (title/description/price/currencyCode из SDK, benefit из конфига, состояние busy/owned/canBuy, rewarded, notice, balance) и команды `open()`, `buy(productId)`, `watchRewarded()`.
- `start()` после инициализации адаптеров загружает каталог и делает restore. Открытие магазина (`switchTab(2)`/кошелёк) вызывает `commerce.open()`: повторный restore идемпотентен по `transactionId`, ошибки restore показываются безопасным статусом и не скрывают каталог. Ошибка/пустой каталог → понятное сообщение, без кнопок покупки.
- `buy()` доступен только для товара из загруженного каталога и только при `status==='ready'`/capabilities. На время операции кнопки блокируются; `pending/cancelled/failed/unavailable` показывают безопасный статус без начисления. После `purchased` грант проверяется на соответствие конфигу, применяется через `CareerStore`, затем для consumable вызывается `purchases.consume(grant)` (только если начисление сохранено или это подтверждённый дубликат). Успех/ошибка отражаются live-region, а подписчик меню обновляет кошелёк и кнопки.
- `watchRewarded()` дополнительно проверяет gate приложения (`WarApp`: режим `menu`, не на паузе, не disposed), сериализует показ и блокирует кнопку. Во время боя/загрузки/паузы магазин недоступен, реклама не запускается автоматически.
- UI: `src/ui/hangar/commerce-ui.ts` — чистый рендерер + привязка кликов; `meta-ui.ts drawStore()` добавляет секцию «Премиум-валюта» под существующей витриной окраской только когда `CommerceView.visible`; `src/ui/hangar/commerce.css` (link в `index.html`) — в стиле игры, адаптив (desktop grid и portrait vertical scroll). Все SDK-строки экранируются. Статусы — `role="status"`/`aria-live="polite"` или `role="alert"`/`aria-live="assertive"`; кнопки имеют `aria-busy`/`aria-label`. Web/VK без контроллера рисуют прежний магазин без изменений.

## 5. Тесты и ограничения

- Pure/ledger: `entitlements.test.ts` (round-trip, повреждённые журналы), `cosmetics.test.ts` (явный маппинг, косметичность), `career.commerce.test.ts` (начисление/дубли/restore/reload, legacy-кристаллы, трата, долг/refund, recovery, backup/quarantine/import/export).
- Контроллер/UI: `commerce-controller.test.ts` (каталог SDK, покупка, pending/cancelled/failed, restore, rewarded once, dispose), `commerce-ui.test.ts` (HTML, цены, disabled/busy, ошибки/пусто, XSS-экранирование, live-region).
- Композиция: `commerce-playgama.test.ts` (fake bridge + реальные адаптеры: каталог, purchase/consume, reload/restore, rewarded placement, preview без token, NULL bridge), `WarApp.test.ts` (порядок создания после platform.init, передача UI, dispose, деградация при ошибке).
- Build-contract: `platform-build.test.ts` проверяет наличие commerce-модулей/строк в `dist/playgama` и отсутствие Playgama commerce/SDK маркеров в `dist/web`/`dist/vk`.
- **Не проверялось:** реальные Playgama платежи/чеки/возвраты, реальный показ рекламы (включая interstitial) и Sandbox/QA Tool, кабинет Playgama, серверная верификация чеков (Playgama-контур client-trusted по ADR 0009), мобильный WebView/Android, VK-платежи/реклама. Журнал растёт с каждой покупкой/reward-просмотром (ограничение объёма — возможная будущая компактификация без потери обработанных id).
