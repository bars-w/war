# ADR 0033 — Reconciliation возвратов VK: server-confirmed refund отзывает локальный грант

- **Статус:** принято; реализовано в клиентском commerce-контуре VK и покрыто unit/integration тестами на fake inventory/CareerStore. Реальный VK refund callback и QA не проверялись; серверный протокол не изменялся.
- **Дата:** 2026-12-29.
- **База:** `c089d38` (поверх VK payments adapter/магазина и серверных read-endpoints).
- **Связанные документы:** [ADR 0017](0017-vk-payments-orders.md) (серверный ledger заказов/возвратов), [ADR 0019](0019-vk-payments-client.md) (клиентский VK Payments adapter и магазин), ADR 0002/0011 (границы commerce и ledger), ADR 0032 (последний использованный номер).

## Контекст

Серверный `GET /vk/payments/inventory` возвращает все live-заказы игрока, включая `status: 'refunded'`; возвращённые entitlement/credit в активные проекции больше не попадают. До этого среза `VkPaymentsAdapter.restore()` отдавал только активные grants, а `CommerceController.restorePurchases()` умел только начислять. Поэтому после возврата уже выданные локально окраска или премиум-кристаллы оставались в профиле, хотя серверный ledger уже зафиксировал возврат. В `CareerStore` уже есть `applyCommerceRevoke(transactionId)`, который через `revokePurchase` помечает транзакцию `refunded`, снимает entitlement/экипировку (если окраска больше не принадлежит другому активному гранту) и для premium-валюты уменьшает баланс, а при уже потраченных средствах создаёт `debt` (баланс не уходит в минус). Нужно было связать серверный refund с этим существующим локальным механизмом без изменения серверного протокола и без влияния на Playgama/web/Android.

## Решение

### 1. Additive optional порт

В `PurchasesPort` (`src/platform/contracts/commerce.ts`) добавлен **необязательный** метод:

```ts
revocations?(): readonly string[];
```

- Возвращает **снимок** transaction id (`vk-order-<canonicalOrderId>`), которые по последнему успешному аутентифицированному reconciliation-снимку платформы считаются возвращёнными. Список не кумулятивный: каждый новый успешный снимок заменяет предыдущий (включая очистку, если возвратов больше нет).
- Метод опционален: Playgama/web/Android адаптеры его не реализуют и сохраняют прежнее поведение; `CommerceController` проверяет наличие метода (`typeof purchases.revocations === 'function'`).
- Никаких изменений серверного API/схемы не требуется.

### 2. `VkPaymentsAdapter.revocations()` (`src/platform/vk/vk-payments-adapter.ts`)

- Адаптер хранит неизменяемый снимок `revokedTransactions`; `revocations()` возвращает его защитную копию.
- Снимок заполняется/заменяется **только** после успешного разбора валидного authenticated inventory (`GET <base>/vk/payments/inventory` с `Authorization: Bearer …`, `environment: 'live'`):
  - в `restore()` — после `parseInventory(...) !== null`;
  - в polling `confirmOrder()` при покупке — на каждом валидном inventory-ответе (включая случай, когда целевой заказ сам оказался `refunded` → `cancelled/order_refunded`).
- В снимок попадают только заказы со статусом `refunded`; transaction id строится из канонического `orderId` (`vk-order-<orderId>`), дубликаты схлопываются, порядок детерминирован (порядок `orders` в inventory). `itemId`/catalog-match для возврата не требуется: важен сам факт возврата ранее выданного заказа.
- Клиентский ответ `VKWebAppShowOrderBox` (success/order_id), публичный каталог, ошибки, `401/403`, сеть, таймаут и malformed inventory **не** заполняют и **не** очищают снимок. Следующий успешный валидный inventory без `refunded` строк очищает снимок; новый снимок с другим набором заменяет его, не накапливая устаревшие id.
- `dispose()` терминально очищает снимок. Токен/приватные данные в снимок не попадают: только transaction id.

### 3. `CommerceController.restorePurchases()` (`src/app/commerce-controller.ts`)

После обработки активных grants контроллер читает `purchases.revocations()` (если метод есть; исключение/не-массив безопасно игнорируются) и для каждого уникального transaction id вызывает `career.applyCommerceRevoke(tx)`:

- учитываются только `applied === true`; `unknown_transaction`, `already_refunded`, `invalid_transaction` и прочие false-результаты просто игнорируются (локальный ledger сам идемпотентен по transaction id — повторный restore/reload с тем же refunded tx не уменьшает баланс/не снимает окраску второй раз);
- `storage_unavailable`/конфликт хранилища (`applied: false`, `reason: 'storage_unavailable'`) и синхронное исключение при revoke **не считаются применёнными**: снимок адаптера ещё содержит этот tx, поэтому следующий restore (открытие магазина/повторный `open()`) повторит попытку; restore при этом не падает и продолжает обрабатывать остальные grants/refunds;
- по завершении (`finally`) контроллер, как и раньше, выставляет `restoring=false` и вызывает `emit()`, поэтому подписанные магазин/кошелёк/коллекция обновляются (кошелёк/owned/equipped уже изменены `CareerStore`, а меню перерисовывается по подписке на commerce);
- уведомления (ключи добавлены в `src/i18n/catalog.ts`, RU и EN):
  - только активные grants: существующий `commerce.notice.restored`;
  - только успешные refunds: `commerce.notice.refundsApplied` — RU «Возврат покупок учтён: {count}.», EN «Refunds applied: {count}.» (tone `info`);
  - и grants, и refunds: `commerce.notice.restoredAndRefunded` — RU «Восстановлено покупок: {restored}, возвратов учтено: {revoked}.», EN «Restored purchases: {restored}; refunds applied: {revoked}.» (tone `success`);
  - есть незавершённый из-за хранилища/исключения revoke: `commerce.notice.refundNotSaved` — RU «Возврат покупок подтверждён, но профиль сейчас нельзя сохранить. Возврат применится при следующем открытии магазина.», EN «Refunds are confirmed, but the profile cannot be saved right now. They will be applied the next time you open the shop.» (tone `error`).
- Если снимков возвратов нет или все id неизвестны/уже отозваны, поведение уведомлений остаётся прежним (в т.ч. очистка старого restore-error при успешном restore).

### 4. Последствия для данных

- Возврат окраски: `applyCommerceRevoke` помечает транзакцию `refunded`, удаляет entitlement из журнала, снимает окраску из `owned` и `equipped`, если на неё больше не ссылается другой активный entitlement; боевые характеристики не затрагиваются.
- Возврат premium-валюты: если баланс ещё содержит кристаллы — они списываются; если часть уже потрачена — списывается доступный остаток, а разница становится `debt` (`accounts.premium.debt`). Отрицательного баланса нет; долг блокирует дальнейшие траты кристаллов до покрытия новым подтверждённым грантом (существующая логика `spendCurrency`/`applyPurchase`).
- Повторный restore/reload: ledger-транзакция уже `refunded`, `revokePurchase` возвращает `already_refunded` → повторного списания/снятия нет. После перезагрузки профиля из хранилища статус `refunded` сохраняется.
- Локальный ledger остаётся клиентским (внутри профиля); источник истины возврата — серверный authenticated inventory. Серверное списание/возврат денег VK и серверный spending-контур не входят в этот срез.

## Тесты

- `src/platform/vk/vk-payments-adapter.test.ts` (+5 тестов, всего 31): restore с refunded orders заполняет `revocations()` точными каноническими `vk-order-*` (включая дубликаты/большой string orderId), публичный каталог не влияет; 401/сеть/malformed не выдумывают и не очищают прежний снимок; успешный снимок без refunded очищает; новый снимок заменяет; purchase polling при refunded целевом заказе не даёт grant и регистрирует revocation; валидный polling-снимок с другим refunded заказом обновляет снимок, а malformed/401 после него его сохраняют; dispose очищает снимок.
- `src/app/commerce-controller.test.ts` (+6 тестов, всего 29): refunded entitlement снимает owned/equipped и эмитит обновление, повторный restore идемпотентен; refunded premium уменьшает баланс, при потраченных кристаллах создаёт debt и не списывает дважды; смешанные active grants + несколько refunded (включая дубликаты и неизвестный tx) дают корректный ledger/комбинированное уведомление; `storage_unavailable` не теряет refund, показывает ошибку и успешно повторяется на следующем `open()`; failed restore не читает revocations, а исключение в optional-аксессоре не мешает начислить grants; RU/EN уведомления (refund-only и combined).
- `src/app/commerce-vk-payments.test.ts` (+2 теста, всего 12): интеграция с реальным `VkPaymentsAdapter`/fake fetch/bridge/CareerStore — покупка окраски и +100 ◆, затем серверный возврат обеих позиций: `open()` снимает owned/equipped и списывает баланс, показывает «Возврат покупок учтён: 2.», повторный `open()` идемпотентен; стартовый restore смеси active grant + refunded credit + refunded paint применяет активный grant, отзывает оба возврата (снимает экипированную окраску), показывает комбинированное уведомление.
- `src/i18n/catalog.test.ts` — все три новых ключа в RU/EN автоматически покрыты проверками полноты/плейсхолдеров/использования в owned-модулях; `commerce-controller.ts` не содержит кириллицы вне каталога.

## Ограничения

- Реальный VK refund callback (`order_status_change` со `status=refunded`), реальный inventory и QA не проверялись — только fake fetch/inventory и существующий серверный контракт; серверный ledger/протокол в этом срезе не менялись.
- Reconciliation выполняется при `restore()` (старт магазина/открытие/повторный open) и обновляет снимок при purchase polling; отдельного фонового опроса возвратов нет. Если возврат пришёл после последнего открытия магазина, он применится при следующем открытии/загрузке.
- `applyCommerceRevoke` — клиентское применение возврата к локальному профилю; серверный возврат денег VK и серверное списание уже потраченной валюты — отдельный серверный контур (ADR 0017), не реализованный здесь. Локальный ledger по-прежнему client-side и может быть изменён владельцем устройства.
- Playgama/web/Android не реализуют `revocations()` и сохраняют прежнее поведение; для Playgama возвраты/реконсиляция не входят в срез.
- Если `applyCommerceRevoke` вернул `applied:true`, но `persisted:false` (ошибка резервного сохранения при успешной записи в памяти), возврат считается применённым в текущей сессии, а не откатывается; сообщение об ошибке сохранения профиля остаётся ответственностью существующего статуса хранилища.
