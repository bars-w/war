# WAR · Сектор 07 — server/

Изолированный пакет для авторитетного backend-а VK/Android по плану v2 (3.4, 5.1, B2, D2) и ADR 0001.
В этом раунде реализованы **фундамент хранения рейтинга и минимальный HTTP-каркас**, а не полный игровой сервер.

## Границы

- Пакет живёт в `server/` со своими `package.json`, `package-lock.json`, `tsconfig.json`, ESLint и Prettier. Корневые `package.json`, `tsconfig.json`, lock-файлы и конфиги не изменяются.
- Серверный код импортирует из игры только чистые модули `src/features/rating/rating.ts` и `src/features/rating/rating-ledger.ts`. Elo-формулы, K-факторы, пол рейтинга, проекция нулевой суммы и правила валидации не копируются.
- Запрещённые зависимости для `server/`: Three.js, DOM/UI, VK Bridge, Playgama SDK, любые платформенные SDK и сетевые вызовы наружу. Сейчас рантайм-зависимость только `pg`.
- Вне этого раунда: VK-авторизация, Android-гостевые аккаунты, WebSocket-шлюз, игровые комнаты, матчмейкинг, профили/награды, платежи, Playgama-лестница. Публичного HTTP-эндпоинта для результатов матчей нет намеренно: рейтинг принимает только доверенный серверный код, а не клиент.
- Секретов и токенов в репозитории нет. `DATABASE_URL` читается только из окружения, не имеет значения по умолчанию и не попадает в логи и сообщения об ошибках. In-memory адаптер предназначен только для тестов и локального запуска.

## Команды

Все команды ниже выполняются из `server/` (или из корня с префиксом `npm --prefix server ...`).

```powershell
npm install                # зависимости уже зафиксированы в package-lock.json
npm test                   # vitest run: 5 файлов, 90 тестов
npm run test:watch         # watch-режим
npm run typecheck          # tsc --noEmit -p tsconfig.json (strict)
npm run lint               # eslint . --max-warnings=0
npm run format:check       # prettier --check .
npm run format             # prettier --write .
npm run check              # typecheck + lint + format:check + test
npm start                  # HTTP-каркас: tsx src/main.ts
npm run dev                # tsx watch src/main.ts
```

Требуется Node.js >= 22 (проверено на Node v24.22.1, npm 11.19.1). TypeScript, tsx, vitest, pg-mem, ESLint и Prettier установлены локально в `server/node_modules`; корневые инструменты не требуются.

Из корня проекта:

```powershell
npm --prefix server test
npm --prefix server run check
npm --prefix server start
```

### Переменные окружения

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | адрес прослушивания HTTP; наружу открывать только осознанно |
| `PORT` | `8787` | TCP-порт 0..65535; `0` — эфемерный порт (удобно для smoke) |
| `DATABASE_URL` | не задан | `postgres://...` или `postgresql://...`; без него процесс работает без БД, `/readyz` отвечает 503 `database_not_configured` |

При заданном `DATABASE_URL` создаётся ленивый `pg.Pool`; соединение открывается только при запросе `/readyz`. Импорт модулей, запуск процесса и `/healthz` не требуют реальной БД. Пул не передаётся в `PostgresRatingRepository` автоматически: это должен сделать следующий слой композиции после появления авторизованного сценария записи матча.

### Миграция

Файл [migrations/0001_rating.sql](migrations/0001_rating.sql) — обычный SQL для PostgreSQL. Автоматического мигратора и применения миграции при старте процесса нет; на реальной БД его нужно применить, например:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/0001_rating.sql
```

В этом окружении `psql`, `docker` и `podman` отсутствуют, локальный порт 5432 закрыт, поэтому на реальном PostgreSQL миграция **не запускалась** (см. раздел о проверках).

## HTTP-каркас

`src/http.ts` создаёт несвязанный `http.Server`; `src/main.ts` экспортирует `startServer(env)` и `main(env)`. Импорт `main.ts` не имеет побочных эффектов и не открывает сокет/БД; запуск происходит только при прямом вызове файла.

| Запрос | Ответ |
| --- | --- |
| `GET /healthz` | `200 {"status":"ok"}` — liveness, готовность БД не проверяется |
| `GET /readyz` | `200 {"status":"ready"}` если проверка готова; иначе `503 {"status":"not_ready","reason":"..."}` |
| другой путь | `404 {"error":"not_found"}` |
| не `GET` для известного пути | `405 {"error":"method_not_allowed"}`, `Allow: GET` |

Причины `not_ready`: `database_not_configured` (нет `DATABASE_URL`), `database_unreachable` (`SELECT 1` через `pg.Pool` не выполнен), `readiness_check_failed` (проверка бросила исключение). Текст исключения и строка подключения клиенту не возвращаются. Все ответы — JSON с `Cache-Control: no-store` и `X-Content-Type-Options: nosniff`. `started.close()` идемпотентен: закрывает сервер и пул, если он был создан. `main()` дополнительно регистрирует обработчики `SIGINT`/`SIGTERM` для graceful shutdown на POSIX-подобных системах; на Windows `child.kill('SIGTERM')` завершает процесс средствами ОС, не вызывая JS-обработчик, поэтому в тестах проверяется `close()`.

## Доменный порт рейтинга

`src/rating-repository.ts`:

```ts
interface RatingRepository {
  registerPlayer(playerId: string): Promise<RegisterPlayerResult>;
  getPlayer(playerId: string): Promise<RatingLedgerPlayer | null>;
  getMatch(matchId: string): Promise<RatingLedgerMatchRecord | null>;
  applyRatedMatch(request: RatingLedgerMatchRequest): Promise<ApplyRatedMatchResult>;
}
```

- `registerPlayer` → `{ ok: true, created, player }` или `{ ok: false, reason: 'invalid_player_id' | 'invalid_state', message }`. Повтор не сбрасывает рейтинг и возвращает `created: false` с текущим снимком.
- `getPlayer` возвращает `{ rating, matchesPlayed }` или `null`; `getMatch` возвращает запись журнала (включая `tier`, дельты, счётчики до/после) или `null`.
- `applyRatedMatch` → `{ ok: true, applied: true, record }` для нового матча; `{ ok: true, applied: false, reason: 'duplicate', record }` для точного повтора; `{ ok: false, reason, message }` для типизированного отказа (`conflict`, `unknown_player`, `same_player`, `not_rated`, `invalid_request`, `invalid_match_id`, `invalid_ruleset_version`, `invalid_player_id`, `invalid_outcome`, `invalid_state`).
- Содержимое запроса для идемпотентности: `matchId`, `rulesetVersion` (число и строка различаются, как в `rating-ledger.ts`), `playerA`, `playerB`, `outcome`. Перестановка мест A/B — уже другое содержимое.
- Решение и `draw`/`annulled`: оба журналируются с `ratingApplied: false`, нулевыми дельтами и неизменёнными счётчиками; повтор даёт `duplicate`, поздний решающий результат с тем же `matchId` — `conflict`. Только явный `rated: true`; `rated: false`/PvE/лишние поля вроде клиентского `rating` отклоняются до записи.
- Инфраструктурные ошибки БД не превращаются в типизированный отказ: транзакция откатывается, промис отклоняется, вызывающий может безопасно повторить тот же `matchId`.

### InMemoryRatingRepository

`src/in-memory-rating-repository.ts` — тонкая обёртка над `createRatingLedger` / `registerPlayer` / `applyRatedMatch` / `getRating` / `getMatch` из `rating-ledger.ts`. Состояние — неизменяемый снимок журнала; необязательный аргумент конструктора позволяет возобновить локальный снимок (и применить тестовые начальные рейтинги/счётчики). Не для production.

### PostgresRatingRepository

`src/postgres-rating-repository.ts` принимает структурный `PgPool` (`query()` + `connect()`, клиент — `query()` + `release()`); настоящий `pg.Pool` подходит без адаптера (проверено типом в тестах). Порядок `applyRatedMatch`:

1. Валидация запроса через чистый контракт `rating-ledger` (пустой журнал как валидатор: любой корректный запрос доходит до `unknown_player`, любой некорректный возвращает свой типизированный отказ). До подключения к БД.
2. `BEGIN ISOLATION LEVEL READ COMMITTED`.
3. Два `SELECT player_id, rating, rated_matches FROM rating_players WHERE player_id = $1 FOR UPDATE` в возрастающем порядке id (лексикографически по кодовым единицам JS), независимо от мест A/B. Это единый порядок блокировок для всех транзакций.
4. Проверка существующей записи `rating_matches` по `matchId`: точное совпадение → `ROLLBACK` и `duplicate`; другое содержимое → `ROLLBACK` и `conflict`. Оба без изменений рейтингов.
5. Проверка наличия обоих игроков; отсутствующий → `ROLLBACK` и `unknown_player`, `matchId` не расходуется.
6. `calculateRatedMatch` вызывается с рейтингами и счётчиками, прочитанными из заблокированных строк БД; клиентские рейтинги не принимаются. `RatingValidationError` из повреждённых данных → `ROLLBACK` и `invalid_state`.
7. `INSERT INTO rating_matches (...) VALUES (...) ON CONFLICT DO NOTHING RETURNING match_id`; затем два `UPDATE rating_players SET rating = $2, rated_matches = $3, updated_at = now() ...`; проверяется, что обновлена ровно одна строка каждого игрока; `COMMIT`.
8. Если `INSERT ... ON CONFLICT DO NOTHING` вернул 0 строк (гонка с транзакцией, блокировавшей других игроков с тем же `matchId`), транзакция откатывается, после чего `getMatch` через пул читает уже зафиксированную запись и возвращает `duplicate`/`conflict` по содержимому. Аналогично обрабатывается исключение с SQLSTATE `23505` (`unique_violation`): rollback → чтение → `duplicate`/`conflict`; если записи нет, ошибка пробрасывается.
9. Любая ошибка в транзакции → `ROLLBACK` (при ошибке самого rollback — `AggregateError` с исходной и rollback-ошибкой), `client.release()` в `finally`, исключение наружу.

`registerPlayer` валидирует id чистым журналом, выполняет `INSERT INTO rating_players (player_id, rating, rated_matches) VALUES ($1, RATING_START, 0) ON CONFLICT DO NOTHING RETURNING player_id`, затем читает строку. `created` определяется по наличию `RETURNING`; существующая строка не обновляется и рейтинг не сбрасывается.

Схема БД в `migrations/0001_rating.sql`: нормализованные `rating_players` (`player_id` PK, `rating >= 100`, `rated_matches >= 0`, timestamps) и `rating_matches` (`match_id` PK, `ruleset_version` + `ruleset_version_type` для сохранения типа числа/строки, `player_a`/`player_b` с FK на игроков, `outcome`, `rating_applied`, рейтинги/дельты/счётчики до и после для каждой стороны, `created_at`). CHECK-ограничения: непустые id, игроки различны, `rating_applied` соответствует решающему исходу, рейтинги до/после >= 100, счётчики >= 0, дельты равны разности рейтингов и нулевые по сумме, у решающего матча оба счётчика растут на 1, у нерешающего — не меняются и дельты нулевые. JSON-снимок в production-пути не используется; он остаётся только форматом in-memory журнала.

## Проверено и не проверено

**Реально выполнено в этом окружении:**

- `npm run check` в `server/`: typecheck, ESLint, Prettier, 90 тестов в 5 файлах — все зелёные.
- `npm run arch:check` в корне — 0 нарушений (152 модуля, 599 связей на момент финальной проверки; другие субагенты работали параллельно).
- Smoke прямого запуска `node_modules/tsx/dist/cli.mjs src/main.ts` без `DATABASE_URL`: процесс поднялся на эфемерном порту, `GET /healthz` → 200, `GET /readyz` → 503 `database_not_configured`, неизвестный путь → 404; процесс завершён сигналом, осиротевших процессов на порту не осталось.
- Миграция и SQL-запросы репозитория выполнялись на **pg-mem 3.0.14** (эмулятор, не настоящий PostgreSQL): применена один раз на чистой БД; проверены ограничения целостности (PK, CHECK, FK, distinct players, согласованность исходов/счётчиков) и сценарии репозитория.

**Чем именно является тестовый двойник:**

- `pg-mem` не поддерживает транзакцию через несколько отдельных вызовов `client.query()` в своём `pg`-адаптере, а `FOR UPDATE` разбирает как no-op. Поэтому `tests/helpers/pg-mem-harness.ts` оборачивает эмулятор в тестовый single-process harness: `BEGIN` берёт мьютекс и `db.backup()`, `COMMIT` отпускает, `ROLLBACK` восстанавливает снимок; при утечке транзакции `release()` откатывает и инкрементирует счётчик.
- Гонки в тестах с этим harness сериализуются целиком (грубее, чем построчные блокировки PostgreSQL). Гонка с `unique`/нулевым `RETURNING` дополнительно воспроизводится детерминированно через тестовый interceptor (`tests/helpers/pg-mem-harness.ts`): он скрывает первый `SELECT` существующего матча или подменяет ошибку вставки; это проверяет ветки кода, но не реальное блокирование СУБД.
- `pg-mem` не имеет функций `length`/`char_length`, поэтому ограничение длины id (1..64) остаётся в приложении/чистом журнале; SQL проверяет только непустоту. Повторное применение `CREATE TABLE IF NOT EXISTS` на уже существующей таблице в pg-mem падает (ограничение эмулятора); идемпотентность повторного запуска миграции на реальном PostgreSQL не проверялась.
- Тесты отката используют восстановление снимка harness и внедрённую ошибку на втором `UPDATE`; это подтверждает вызов `ROLLBACK` и итоговое состояние в двойнике, но не поведение WAL/MVCC настоящего PostgreSQL.

**Не проверялось (нужны реальный PostgreSQL и стенд):**

- Реальный PostgreSQL: миграция, блокировки строк и ожидание на них, дедлоки под нагрузкой, `ON CONFLICT DO NOTHING` при конкурентных транзакциях, MVCC/уровни изоляции, `pg.Pool` при обрывах/TLS, таймауты, резервное копирование/восстановление, производительность и планы запросов. В окружении нет `psql`/`docker`/`podman`, порт `127.0.0.1:5432` закрыт.
- Реальные VK/Android/Playgama SDK, сеть, авторизация, платежи, игровое ядро, WebSocket, комнаты и матчмейкинг.

До production необходимо поднять реальный PostgreSQL в CI/staging, применить `migrations/0001_rating.sql` и прогнать тот же набор сценариев (плюс нагрузочный тест параллельных матчей с одним игроком и одного `matchId`) против него, а не только против pg-mem/harness.

## Следующий шаг

1. **Аутентификация и сессии.** VK: проверка подписи параметров запуска на сервере официальным способом, секрет приложения только в окружении; Android: гостевой аккаунт, выдаваемый сервером, долговременный секрет в Keystore, код восстановления, короткоживущие сессии. Таблицы игроков/привязок и ревизии профиля добавить отдельными миграциями, не смешивая с рейтинговыми таблицами.
2. **Матч-тикеты и WebSocket-шлюз.** Аутентификация по короткоживущему тикету, комнаты, авторитетная симуляция чистым боевым ядром, heartbeat/таймауты/переподключение, завершение только сервером. Клиентские позиции/урон/исход не принимаются.
3. **Запись результата.** Сервер сам формирует `matchId` завершённого матча и вызывает `PostgresRatingRepository.applyRatedMatch`; награды/рейтинг идемпотентны по этому id, повторные/запоздалые доставки безопасны. Лестница Playgama остаётся отдельной и в этот backend не пишет.
4. **Матчмейкинг и эксплуатация.** Очереди по режиму, версии правил, региону и классу управления (клавиатура+мышь / touch), лимиты подключений и частоты, структурированные логи без секретов, метрики, реальный PostgreSQL-интеграционный контур, мигратор и бэкапы.

См. также [ADR 0003](../../docs/adr/0003-server-rating-storage.md) и [ADR 0001](../../docs/adr/0001-online-authority-and-rating.md).
