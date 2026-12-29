# ADR 0022 — Проверка серверного PostgreSQL-контура на настоящем PostgreSQL 17.12

- **Статус:** выполнено для локального настоящего PostgreSQL (Windows x64, одиночный узел); production deployment/бэкапы/TLS/пулы/мультиинстанс не проверялись.
- **Дата:** 2026-12-29.
- **Связанные документы:** ADR 0003 (рейтинг в PostgreSQL), ADR 0004 (VK/Android auth), ADR 0017 (VK Payments), [server/README.md](../../server/README.md).

## 1. Получение и запуск настоящего PostgreSQL

До этого среза SQL рейтинга, auth и VK Payments проверялся только на `pg-mem 3.0.14` + harness. Теперь поднят отдельный настоящий кластер:

- **Дистрибутив:** официальные Windows x64 binaries PostgreSQL **17.12** от EDB (PostgreSQL Global Development Group-сборка, распространяемая EDB): [postgresql-17.12-4-windows-x64-binaries.zip](https://get.enterprisedb.com/postgresql/postgresql-17.12-4-windows-x64-binaries.zip), файл `.sha256` взят с того же официального каталога EDB. Страница загрузки: [enterprisedb.com/download-postgresql-binaries](https://www.enterprisedb.com/download-postgresql-binaries) (на момент проверки актуальны 17.12, 18.7, 19.0; выбран стабильный 17.x).
- **Контроль целостности:** SHA-256 `a8cc32b7b87f849fe02f53a07a08f5f3fea1941bd607d347f1454e0502806a08`; `Get-FileHash -Algorithm SHA256` совпал с официальным `.sha256`. Размер zip 386 261 230 байт; распаковано в `artifacts/real-postgres/binaries/pgsql/` (~1 ГБ, 19 тыс. файлов).
- **Версия:** `postgres.exe --version` → `postgres (PostgreSQL) 17.12`; лог сервера: `PostgreSQL 17.12 on x86_64-windows, compiled by msvc-19.44.35230, 64-bit`.
- **Расположение:** только gitignored `artifacts/real-postgres/` (`artifacts/` уже в `.gitignore`); системные сервисы, реестр, PATH и чужие порты не изменялись; ничего из toolchain/данных не коммитилось.
- **Кластер:** `initdb -D artifacts/real-postgres/data -U postgres -A trust -E UTF8 --locale=C`; запуск `pg_ctl -D artifacts/real-postgres/data -l artifacts/real-postgres/postgres.log -o "-p 55432 -h 127.0.0.1" -w start`. Trust-аутентификация только для loopback на нестандартном порту **55432** (порт 5432 не использовался). PID/лог: `artifacts/real-postgres/postgres.log`; версия/БД проверялись запросом `SELECT current_setting('server_version'), current_database()`.
- **Тестовая БД:** `war_real_test`, создана `createdb -h 127.0.0.1 -p 55432 -U postgres -E UTF8 -T template0 war_real_test`. Кластер после проверок остановлен командой `pg_ctl -D artifacts/real-postgres/data -m fast stop`; процесс не остаётся работать в фоне.

Команды воспроизведения (PowerShell, из корня репозитория; бинарники уже скачаны в artifacts):

```powershell
$root = 'D:\gamedev\project\war\artifacts\real-postgres'
$bin  = "$root\binaries\pgsql\bin"
& "$bin\initdb.exe" -D "$root\data" -U postgres -A trust -E UTF8 --locale=C
& "$bin\pg_ctl.exe" -D "$root\data" -l "$root\postgres.log" -o "-p 55432 -h 127.0.0.1" -w start
& "$bin\createdb.exe" -h 127.0.0.1 -p 55432 -U postgres -E UTF8 -T template0 war_real_test
# после проверок:
& "$bin\pg_ctl.exe" -D "$root\data" -m fast stop
```

Если кластер разворачивается заново, вместо повторного `initdb` в уже непустой `data` нужно использовать новый каталог данных.

## 2. Реальные миграции

Миграции применялись напрямую к настоящему PostgreSQL двумя способами:

1. **psql (ручная проверка):** `0001_rating.sql`, `0002_accounts_sessions.sql`, `0003_vk_payments.sql` по порядку с `-v ON_ERROR_STOP=1 -f`; затем все три повторно. Повторный запуск проходит идемпотентно (только штатные `NOTICE: relation ... already exists, skipping`), состав таблиц не меняется.
2. **Опциональный интеграционный набор:** `tests/helpers/real-postgres.ts` (`resetAndApplyRealMigrations`, `reapplyRealMigrations`) читает `server/migrations/*.sql` в лексикографическом порядке, сбрасывает только `public` schema и применяет их через `pg` simple query. На чистой БД созданы все 10 таблиц: `rating_players`, `rating_matches`, `auth_accounts`, `auth_vk_identities`, `auth_sessions`, `auth_recovery_codes`, `server_purchase_orders`, `server_purchase_order_events`, `server_entitlements`, `server_currency_ledger`. Повторное применение всех трёх файлов в тесте также прошло без ошибок.

Изменений в `0001`–`0003` не потребовалось; новая миграция не добавлялась. Проверено, что реальный `CHECK` (`rating_players_rating_floor`, rating >= 100) действительно отклоняет некорректную вставку; после `ROLLBACK` частичных строк нет. Тестовый helper отказывается сбрасывать schema у БД, имя которой не заканчивается на `_test`, если явно не задан `REAL_POSTGRES_ALLOW_RESET=1` — **этот набор предназначен только для одноразовой тестовой БД**.

## 3. Опциональные real-PostgreSQL тесты

Новый файл: [`server/tests/postgres/real-postgres.integration.test.ts`](../../server/tests/postgres/real-postgres.integration.test.ts) (8 тестов) + helper [`server/tests/helpers/real-postgres.ts`](../../server/tests/helpers/real-postgres.ts).

Запуск с env (порт 55432, БД `war_real_test`):

```powershell
$env:REAL_POSTGRES_DATABASE_URL = 'postgres://postgres@127.0.0.1:55432/war_real_test'
npm --prefix server test -- tests/postgres/real-postgres.integration.test.ts
```

Без `REAL_POSTGRES_DATABASE_URL` весь файл помечается skipped; обычный `npm --prefix server run check` БД не требует. При заданном env файл сбрасывает `public` schema тестовой БД и заново применяет миграции. Обычные pg-mem тесты не ослаблялись и не изменялись.

Фактический результат против PostgreSQL 17.12: **8 passed (8)**; три последовательных повторных прогона также дали 8/8 (≈1.4–1.5 с каждый; первый прогон после правок фикстур — 0.9 с). Покрытые сценарии:

1. **Миграции:** чистая schema → `0001..0003` → ровно 10 таблиц → повторное применение идемпотентно → реальный CHECK-отказ и rollback без остатка.
2. **Auth на реальном PG:** 8 одновременно `signInVk` одного VK-пользователя → одна строка `rating_players`/`auth_accounts`/`auth_vk_identities`, 8 разных сессий, в БД только hashes (сырой токен не найден); `authenticateSession`/`getCurrentPlayer`; Android guest; 6 одновременных `recoverAndroidGuest` → 6 разных сессий того же игрока; отзыв одной сессии идемпотентен/не затрагивает остальные.
3. **Рейтинг:** 8 одновременных одинаковых `applyRatedMatch` → ровно одно применение Elo, остальные duplicate с тем же record; повторный duplicate/конфликт не меняют рейтинг; VK-сессия видит обновлённый рейтинг 1016; **гонка одного `matchId` от непересекающихся пар игроков** (блокировки строк игроков не сериализуют) → один applied, второй typed `conflict`, рейтинги проигравшей пары не тронуты; **треугольник** из трёх разных одновременных матчей, разделяющих игроков → все три applied, без deadlock/потери обновлений, у каждого игрока `matchesPlayed=2`, итоговый рейтинг равен сумме дельт; откат при инъекции сбоя на втором `UPDATE rating_players` (первый UPDATE реально выполнен и откатан).
4. **VK Payments flow на реальном PG:** charge/duplicate entitlement и premium, stable `app_order_id`, разные игроки, test/live с одинаковым `order_id`, проверка строк в `server_purchase_orders`/`server_purchase_order_events`/`server_entitlements`/`server_currency_ledger`, `getInventoryForPlayer` (live orders, активные entitlements, подтверждённые credits), неизвестный игрок/товар и неверная сумма → 22/20/100 без записей; refund entitlement/premium + повторные refund (ровно один revoke/debit), поздний charge → 100; refund-before-charge → refunded без credit, повторный charge → 100; test-заказы не попадают в live inventory.
5. **Конкурентность VK:** 10 одновременных charge premium → один заказ, один `app_order_id`, одно событие, один credit, баланс 100; 8 одновременных charge entitlement → одна активная строка entitlement; 10 одновременных refund → одно событие refunded и один debit; **8 итераций гонки charge vs refund** на новом заказе → всегда итог `refunded`, баланс 0, подтверждённых credits нет; если charge успел — ровно credit+debit и события `chargeable`+`refunded`, если refund успел первым — ledger пуст и только событие `refunded`. Deadlock/timeout/retry exhaustion не наблюдались (выборка небольшая, не бенчмарк).
6. **Реальный `startServer` с `DATABASE_URL` на PostgreSQL + HTTP + WS/reconnect smoke:** `GET /readyz` → 200 (реальный `SELECT 1`), `/healthz`, `GET /vk/payments/catalog` из example catalog с `no-store`; подписанный настоящий HTTP `POST /vk/payments/order_status_change` сохраняет заказ через пул сервера, `GET /me` и `GET /vk/payments/inventory` с VK-сессией возвращают заказ/entitlement; два Android guest регистрируются через реальный HTTP и сохраняются в PG; `POST /matches/tickets`; два реальных WebSocket-клиента проходят auth/welcome, join, ready, `match_start`, `input`, получают `snapshot` после ручного `advanceMatches(120)`; `terminate()` второго → первый получает `participant_disconnected`; `POST /matches/resume-tickets` → 201; второй клиент с resume-ticket получает `match_resumed`, первый — `participant_reconnected`, ping/pong работает. Матч в этом smoke **не доводился до `match_end`** (тайминги по умолчанию 180 с; рейтинговое завершение проверено напрямую через реальный репозиторий в пп. 3). Тикеты/лобби/матчи по-прежнему in-memory; в PostgreSQL персистятся auth/rating/VK.
7. **Реальный rollback при сбое:** рейтинг — injected Error на втором `UPDATE rating_players` после успешного первого → ни match-строки, ни изменений рейтинга, повтор того же запроса успешно применяет; VK — injected Error на `INSERT INTO server_currency_ledger` после вставки заказа и события → сервис отвечает VK `error_code:2, critical:false`, в БД нет ни заказа, ни события, ни ledger, баланс 0, повтор успешно создаёт заказ/credit 100 и запись в inventory. Обе проверки выполнены на настоящих транзакциях PostgreSQL (обёртка пула только бросает ошибку в выбранный момент).
8. **Согласованность InMemory и настоящего Postgres:** одинаковый public catalog; одинаковые успешные ответы charge/duplicate/refund/refund-first/test (сравнение нормализует per-store `app_order_id`, который намеренно различается: InMemory начинает с 1, PostgreSQL использует `SERIAL`), одинаковые live-orders/active entitlements/currencyCredits после charge и после refund, test-изоляция. Это эталонная проверка контракта, а не замена интеграционных тестов PG.

Во время разработки тестов исправлялись только предположения фикстур (не серверный код): актуальный example catalog от другого среза содержит `paint_polar_night`/`paint_magma` с entitlement id `paint:polar_night`/`paint:magma`; helper возвращает имена файлов миграций, а не абсолютные пути; ожидаемые текст ошибки 22 (`User does not exist`), поля `match_start` без `seat`, допустимое значение рейтинга для CHECK (попытка 9999 не нарушала CHECK >= 100 — использовано 99), и нормализация `app_order_id` между разными хранилищами. **Реальных дефектов серверного кода/миграций 0001–0003 на PostgreSQL 17.12 эти тесты не выявили; серверный код и SQL не изменялись.** Поведение, которое раньше проверялось только эмулятором и теперь подтверждено настоящим PostgreSQL: `INSERT ... ON CONFLICT DO NOTHING RETURNING` возвращает 0 строк при конфликте; `SELECT ... FOR UPDATE` сериализует конкурентов и после ожидания читает зафиксированную версию строки в READ COMMITTED; `SERIAL`, bigint/numeric-строки и `TIMESTAMPTZ` корректно преобразуются `pg`-адаптерами; CHECK/FK и rollback реальны; LEFT JOIN-фильтр возвратов VK работает; при малой конкурентной нагрузке дедлоков и потери обновлений не было.

## 4. Ограничения

- Проверен только PostgreSQL **17.12 Windows x64** (локальный одноузловой кластер, trust на `127.0.0.1`). Другие версии/ОС, production deployment, TLS/сертификаты, сетевые ACL, резервное копирование/PITR, репликация, failover, PgBouncer/настройка `pg.Pool`, таймауты и лимиты соединений, ротация логов, системный сервис/автозапуск — не проверялись.
- Нагрузка небольшая (до 10 одновременных запросов VK/rating, 8 итераций charge/refund race, три повторных прогона), это smoke/конкурентная проверка, а не бенчмарк и не доказательство отсутствия дедлоков при произвольной нагрузке. Реальная multi-instance архитектура и распределённый планировщик отсутствуют; WS-комнаты/матчи in-memory, реальный HTTP+WS smoke не доводил матч до `match_end`.
- Настоящий VK sandbox/order box и доставка callback от VK не проверялись (как и раньше), реальные платежи/миграция production-БД не выполнялись. В `server/` включён опциональный набор; в CI без PostgreSQL он skipped. Реальный портативный PostgreSQL и его данные лежат только в gitignored `artifacts/real-postgres/` и не поставляются с репозиторием; после проверки кластер остановлен.
- Обычный `npm --prefix server run check` остаётся зелёным без БД: `494 passed | 8 skipped` (25 файлов: 24 passed + 1 skipped real-PG файл). С `REAL_POSTGRES_DATABASE_URL` полный `npm --prefix server test` дал **502 passed (502)** в 25 файлах (494 обычных + 8 real-PG).
