# WAR · Сектор 07 — server/

Изолированный пакет для авторитетного backend-а VK/Android по плану v2 (3.4, 5.1, B2, D2), ADR 0001, 0003 и 0004.
Сейчас здесь два проверяемых слоя: **хранение рейтинга дуэли** и **аутентификация/сессии VK и Android**. Это ещё не полный игровой сервер.

## Границы

- Пакет живёт в `server/` со своими `package.json`, `package-lock.json`, `tsconfig.json`, ESLint и Prettier. Корневые конфиги и `src/` не изменяются.
- Серверный код импортирует из игры только чистые модули `src/features/rating/rating.ts` и `src/features/rating/rating-ledger.ts` (Elo, стартовый рейтинг инициализации, аудит-записи). Формулы рейтинга не копируются.
- Запрещённые зависимости для `server/`: Three.js, DOM/UI, VK Bridge, Playgama SDK, любые платформенные SDK. Рантайм-зависимость только `pg`; сетевых вызовов наружу нет.
- Реализовано: проверка подписи launch params VK, выпуск/проверка/отзыв непрозрачных сессий, VK-вход, Android-гостевые аккаунты и восстановление по коду, `GET /me`, health/readiness.
- Не входит в этот раунд: WebSocket-шлюз, матч-тикеты, игровые комнаты, матчмейкинг, профили/награды, платежи, серверные вызовы VK API, Android-клиент/Keystore, Playgama-лестница.
- Секретов и токенов в репозитории нет. `DATABASE_URL`, `VK_APP_ID`, `VK_APP_SECRET` читаются только из окружения. Публичный «защищённый ключ» из официального примера VK в тестах — не реальный секрет. Секреты, токены, recovery-коды и тела запросов не логируются и не возвращаются в ошибках.
- In-memory репозитории предназначены только для тестов/локального запуска, не для production.

## Команды

Все команды ниже выполняются из `server/` (или из корня с префиксом `npm --prefix server ...`).

```powershell
npm install                # зависимости зафиксированы в package-lock.json
npm test                   # vitest run: 10 файлов, 199 тестов
npm run test:watch         # watch-режим
npm run typecheck          # tsc --noEmit -p tsconfig.json (strict)
npm run lint               # eslint . --max-warnings=0
npm run format:check       # prettier --check .
npm run format             # prettier --write .
npm run check              # typecheck + lint + format:check + test
npm start                  # HTTP-сервер: tsx src/main.ts (по умолчанию 127.0.0.1:8787)
npm run dev                # tsx watch src/main.ts
```

Требуется Node.js >= 22 (проверено на Node v24.22.1, npm 11.19.1). TypeScript, tsx, vitest, pg-mem, ESLint и Prettier установлены локально в `server/node_modules`.

Из корня проекта:

```powershell
npm --prefix server test
npm --prefix server run check
npm --prefix server start
```

### Переменные окружения

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | адрес HTTP; наружу открывать только осознанно (HTTPS/CORS — следующий шаг) |
| `PORT` | `8787` | TCP-порт 0..65535; `0` — эфемерный порт |
| `DATABASE_URL` | не задан | `postgres://...` / `postgresql://...`; без него процесс работает без БД, `/readyz` → 503 `database_not_configured`, auth-маршруты → 503 `auth_unavailable` |
| `VK_APP_ID` | не задан | ожидаемый `vk_app_id`; VK-вход включается только если заданы и `VK_APP_ID`, и `VK_APP_SECRET`, и есть БД |
| `VK_APP_SECRET` | не задан | «Защищённый ключ» приложения VK только на сервере; не логируется и не имеет значения по умолчанию |
| `SESSION_TTL_SECONDS` | `2592000` (30 дней) | срок жизни непрозрачной сессии; положительное целое |
| `VK_LAUNCH_MAX_AGE_SECONDS` | не задан (`null`, выключено) | необязательная политика свежести launch params; `0`/пусто — выключено, иначе положительное целое. Официального TTL у VK нет — см. ниже |

При заданном `DATABASE_URL` создаётся ленивый `pg.Pool` и собираются `PostgresRatingRepository`, `PostgresAuthRepository` и `AuthService`; соединение открывается только при запросе. Импорт модулей, запуск и `/healthz` не требуют БД. Если `VK_APP_ID`/`VK_APP_SECRET` не заданы, `/auth/vk` отвечает 503 `vk_auth_not_configured`, а Android-гостевой вход при наличии БД продолжает работать. При отсутствии БД все auth-маршруты отвечают 503 `auth_unavailable`.

### Миграции

SQL-файлы применяются по порядку имён:

1. [migrations/0001_rating.sql](migrations/0001_rating.sql) — `rating_players`, `rating_matches` (рейтинг, журнал матчей, ограничения целостности).
2. [migrations/0002_accounts_sessions.sql](migrations/0002_accounts_sessions.sql) — `auth_accounts`, `auth_vk_identities`, `auth_sessions`, `auth_recovery_codes` (хеши, сроки, отзыв, FK на `rating_players`).

Автоматического мигратора и применения при старте нет; на реальной БД миграции нужно применить, например:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/0001_rating.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/0002_accounts_sessions.sql
```

В этом окружении `psql`, `docker` и `podman` отсутствуют, порт 5432 закрыт: на реальном PostgreSQL миграции **не запускались** (см. раздел о проверках).

## Проверка launch params VK

Модуль `src/auth/vk-launch-params.ts`: `verifyVkLaunchParams(input, appSecret, options?)`. Вход — строка query (с `?` или без) либо объект `Record<string, string>`; возвращает типизированный `{ ok: true, launch } | { ok: false, reason, message }`. Никогда не логирует и не возвращает секрет/подпись в сообщениях.

Официальные источники, сверенные 28.12.2026:

- <https://dev.vk.ru/ru/development/launch/launch-params> — список параметров, `vk_user_id`, `vk_app_id`, `vk_ts`, `vk_platform` и др.
- <https://dev.vk.ru/ru/development/launch/launch-params-sign> — алгоритм подписи и примеры.
- <https://github.com/VKCOM/vk-apps-launch-params> — официальные примеры (`examples/node.js`, `typescript.ts`, `python3.py`, `php.php`, `golang.go`) и история их исправлений.

Алгоритм, реализованный строго по официальным примерам:

1. Разобрать query/объект; в подпись входят **только** параметры с префиксом `vk_` (остальные, включая `hash` и произвольные параметры приложения, игнорируются). `sign` извлекается отдельно.
2. Значения декодируются из URL один раз (как в официальном Node-примере после исправления PR #13: `decodeURIComponent`-семантика; `+` остаётся литеральным плюсом, пробелы — `%20`), затем канонически кодируются `encodeURIComponent` (запятая → `%2C`, пробел → `%20`, кириллица → UTF-8 percent-encoding).
3. Ключи `vk_*` сортируются по возрастанию кодовых единиц (детерминированно, без locale-зависимого `localeCompare`), пары `ключ=значение` соединяются через `&`.
4. `HMAC-SHA256(secret = защищённый ключ приложения, message = каноническая строка)`, результат кодируется в base64url **без padding** (43 символа `[A-Za-z0-9_-]`).
5. Подпись проверяется сравнением полной канонической base64url-строки через `crypto.timingSafeEqual` (constant-time); принимается только каноническая запись без `=`, `+`, `/` и неканонических хвостовых битов.

Важные наблюдения из официальных источников:

- На странице документации PHP/Java-сниппеты для примера печатают устаревшую подпись `exTIB...`; официальный репозиторий VK и независимый расчёт Node crypto для тех же параметров дают `htQF...`. Тест проверяет, что официальный пример с `htQF...` проходит, а устаревшая подпись отклоняется.
- Официальная страница описывает `vk_ts` как время генерации подписи, но **не задаёт срок жизни подписи и не требует проверки TTL**. В официальном Go-примере комментарий упоминает истечение срока, однако код (и остальные примеры) TTL не проверяют; конкретного допустимого интервала в документации нет. Поэтому по умолчанию проверяется подпись/структура, а не выдуманный срок. Для приложения доступна явная политика свежести: `options.maxAgeSeconds` (и переменная `VK_LAUNCH_MAX_AGE_SECONDS` для HTTP); при её включении `vk_ts` обязателен, проверяется `now - vk_ts > maxAgeSeconds` → `timestamp_expired` и `vk_ts - now > maxFutureSkewSeconds` (по умолчанию 60 с) → `timestamp_in_future`. Рекомендуется включить политику в production и сразу обменивать launch params на короткоживущую серверную сессию; без TTL подписанные launch params сами по себе можно повторно предъявить.
- Канонизация следует официальному Node-примеру (`encodeURIComponent`). Официальные примеры на разных языках расходятся в экзотической пунктуации (`! ' ( ) * ~`); официальных векторов с ней нет. Проверены векторы с запятой, пробелом, плюсом, кириллицей и percent-encoding разного регистра.

Ограничения и валидация входа:

- максимум 8192 символа строки запроса (или оценённый размер строкового объекта) и 64 параметра; иначе `too_large`;
- отклоняются пустые/битые пары, некорректный percent-encoding, управляющие символы, дубли `sign` и любых `vk_*` (`malformed_query`);
- отсутствие/пустой `sign` → `missing_signature`; отсутствие `vk_*` → `missing_vk_params`; неверная подпись/формат base64url → `invalid_signature`;
- после проверки подписи обязательны `vk_user_id` и `vk_app_id` — положительные безопасные целые в канонической десятичной записи; `vk_ts` (если есть) — неотрицательное безопасное целое; `vk_platform`/`vk_language` (если есть) — непустые ASCII-значения допустимого формата;
- `options.expectedAppId` (в HTTP — `VK_APP_ID`) требует совпадения `vk_app_id`; `options.nowSeconds` инъектируется для тестов;
- `launch` содержит доверенные `vk_user_id`, `vk_app_id`, `vk_ts`, `vk_platform`, `vk_language` и `params` — все декодированные подписанные `vk_*` (включая будущие поля). `vk_user_id`/`vk_app_id` — числа, безопасные для JS (`Number.isSafeInteger`); в БД VK id хранится строкой.

## Аккаунты, сессии и recovery

- **Токены.** Сессионный токен и recovery-код — независимые 32 байта CSPRNG (`randomBytes(32)`), base64url без padding, 43 символа. В БД/памяти хранятся только `SHA-256` в hex (64 символа). Сырой токен возвращается клиенту один раз в ответе; recovery-код — один раз при регистрации гостя. Токены и коды нельзя использовать вместо друг друга (разные таблицы/пространства хешей, разные проверки).
- **Сессии.** Непрозрачный bearer-токен; срок `expiresAt = now + SESSION_TTL_SECONDS`; активна только если `revoked_at IS NULL AND expires_at > now` (строго; в момент `expiresAt` уже истекла). Несколько сессий одного игрока независимы; отзыв одной не затрагивает остальные. `revokeSession` идемпотентен: `true` только при первом отзыве. Просроченные/отозванные/неизвестные/битые токены дают `null`/401.
- **VK-вход.** Внутренний `playerId = vk-<vk_user_id>`. Первый вход создаёт строку `rating_players` со стартовым рейтингом (1000, 0 матчей), `auth_accounts(provider='vk')` и `auth_vk_identities`; повторный вход переиспользует аккаунт и не сбрасывает рейтинг/счётчик матчей. Повторные/параллельные первые входы одного VK пользователя не создают дублей.
- **Android guest.** `playerId = guest-<uuid>`. Регистрация в одной транзакции создаёт `rating_players` (1000/0), `auth_accounts(provider='android_guest')`, хеш recovery-кода, первую сессию; возвращает `token`, `recoveryCode`, `playerId`, `expiresAt`. Восстановление по `recoveryCode` создаёт новую независимую сессию для того же игрока и не меняет рейтинг. **Политика MVP:** recovery-код многоразовый (повторный вход с тем же кодом снова выдаёт новую сессию; старые сессии остаются до истечения/отзыва). Ротация/отзыв recovery-кодов, ограничение попыток и rate limit — следующий шаг; энтропия кода 256 бит. В схеме есть `revoked_at` для будущего отзыва кодов.
- **Порт.** `src/auth/auth-repository.ts` — `AuthRepository`: `createVkSession`, `createGuestAccount`, `createRecoverySession`, `findActiveSession`, `revokeSession`. В репозиторий передаются только хеши и даты.
  - `src/auth/in-memory-auth-repository.ts` — для тестов/локального запуска; регистрирует внутренних игроков через переданный `RatingRepository.registerPlayer` (в тестах — `InMemoryRatingRepository`) и не хранит сырые секреты. Если генераторы выдали одинаковый хеш токена и recovery-кода, регистрация отклоняется.
  - `src/auth/postgres-auth-repository.ts` — принимает тот же структурный `PgPool`, что и рейтинговый репозиторий (реальный `pg.Pool` подходит напрямую). `createVkSession` идемпотентно создаёт/находит VK-привязку и сессию в транзакции `READ COMMITTED`; `createGuestAccount` создаёт игрока/аккаунт/recovery/сессию в одной транзакции; `createRecoverySession` ищет неотозванный recovery-хеш, привязанный к `android_guest`, и вставляет сессию в транзакции; `findActiveSession`/`revokeSession` — атомарные запросы. Ошибки откатывают транзакцию (`ROLLBACK`), соединение возвращается в пул в `finally`.
- **Схема `0002`.** `auth_accounts(player_id PK → rating_players, provider CHECK ('vk','android_guest'), created_at)`; `auth_vk_identities(vk_user_id PK, player_id UNIQUE → auth_accounts, created_at)`; `auth_sessions(token_hash PK, player_id → auth_accounts, created_at, expires_at, revoked_at, CHECK expires_at > created_at, CHECK revoked_at IS NULL OR revoked_at >= created_at)`; `auth_recovery_codes(code_hash PK, player_id → auth_accounts, created_at, revoked_at, аналогичные CHECK)`; индексы по `player_id`. `RatingRepository` и его таблицы не изменены.

## HTTP API

`src/http.ts` создаёт несвязанный `http.Server`; `main.ts` экспортирует `startServer(env)`/`main(env)` и не имеет побочных эффектов при импорте. Все ответы JSON с `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`; у 204 тела нет.

| Метод и путь | Аутентификация | Тело запроса | Успех |
| --- | --- | --- | --- |
| `GET /healthz` | нет | — | `200 {"status":"ok"}` (БД не проверяется) |
| `GET /readyz` | нет | — | `200 {"status":"ready"}` или `503 {"status":"not_ready","reason":"..."}` |
| `POST /auth/vk` | подпись launch params | JSON `{"launchParams": "<query string>"}` или `{"launchParams": { "<key>": "<string>", ... }}` | `200 {"token","playerId","expiresAt"}` |
| `POST /auth/android/guest` | нет | пусто или `{}` | `201 {"token","playerId","recoveryCode","expiresAt"}` |
| `POST /auth/android/recover` | recovery-код | JSON `{"recoveryCode":"..."}` | `200 {"token","playerId","expiresAt"}` |
| `GET /me` | `Authorization: Bearer <sesion token>` | — | `200 {"playerId","rating"}` — внутренний id и текущий рейтинг из БД |
| `POST /auth/logout` | `Authorization: Bearer <session token>` | — | `204` без тела; идемпотентно для неизвестного/уже отозванного корректного токена |

Ошибки: `400 {"error":"bad_request"}` (неверная форма/ключи/типы), `400 {"error":"invalid_json"}`, `413 {"error":"payload_too_large"}` (тело > 16 KiB, включая chunked), `415 {"error":"unsupported_media_type"}` (непустое тело не `application/json`, параметр `charset` допускается), `401 {"error":"invalid_launch_params"}` (любая причина отказа проверки VK, без деталей), `401 {"error":"unauthorized"}` (битый/неизвестный/просроченный/отозванный bearer или неизвестный recovery-код; для bearer — `WWW-Authenticate: Bearer`), `404 {"error":"not_found"}`, `405 {"error":"method_not_allowed"}` с `Allow`, `500 {"error":"internal_error"}` (без текста исключения), `503 {"error":"auth_unavailable"}` / `{"error":"vk_auth_not_configured"}`. `expiresAt` — ISO-8601 UTC.

Тела читаются с жёстким лимитом 16 KiB (проверяется и `Content-Length`, и фактический поток); пустое тело гостя допустимо без `Content-Type`, непустое — только JSON; UTF-8 декодируется строго (`TextDecoder(fatal)`), JSON обязан быть объектом; неизвестные поля и лишние ключи отклоняются. CORS, HTTPS-терминация, rate limiting и защита от флуда пока не реализованы; сервер по умолчанию слушает только loopback.

## Проверено и не проверено

**Реально выполнено в этом окружении:**

- `npm --prefix server run check`: typecheck, ESLint, Prettier, **199 тестов в 10 файлах** — все зелёные. Из них: VK verify — 35, config — 27, in-memory rating — 29, auth service/InMemory — 23, HTTP health/base — 6, миграция рейтинга на pg-mem — 5, миграция auth на pg-mem — 5, HTTP auth — 18, Postgres auth на pg-mem — 13, Postgres rating на pg-mem — 38.
- VK-проверка: официальный пример VK (`htQF...`), независимо вычисленный вектор с запятой/пробелом/плюсом/кириллицей, подмена параметров, неверный секрет, формат base64url/padding/неканонические хвостовые биты, отсутствующие поля, лимиты входа, опциональная свежесть.
- Auth: выпуск/повтор/истечение/отзыв сессий, повторное использование recovery, неизвестные/битые токены, коллизия хешей, откат транзакций при внедрённой ошибке, конкурентные вход/восстановление/отзыв, хеши вместо сырых секретов в БД (pg-mem), HTTP-контракты, лимит тела (включая chunked), JSON/UTF-8/типы, отсутствие утечки секрета в 500.
- `npm run arch:check` в корне — 0 нарушений (на момент проверки; другие субагенты работали параллельно).
- Прямой запуск `node_modules/tsx/dist/cli.mjs src/main.ts` без `DATABASE_URL`: `/healthz` → 200, `/readyz` → 503 `database_not_configured`, `/me` и `/auth/android/guest` → 503 `auth_unavailable`; процесс не требует БД.

**Чем является тестовый двойник (важно):**

- Все SQL-тесты (миграции 0001/0002 и оба Postgres-репозитория) выполняются на **pg-mem 3.0.14** — эмуляторе, не настоящем PostgreSQL.
- `pg-mem` не удерживает транзакцию между отдельными вызовами `client.query()` и игнорирует `FOR UPDATE`. `tests/helpers/pg-mem-harness.ts` добавляет тестовый single-process harness: `BEGIN` берёт мьютекс и `db.backup()`, `COMMIT` отпускает, `ROLLBACK` восстанавливает снимок; утечка транзакции при `release()` откатывается и считается. Для auth добавлены сценарии с внедрением ошибки на `INSERT auth_sessions` (проверяется вызов `ROLLBACK` и отсутствие частичных строк в двойнике) и interceptor для гонок.
- Конкурентные тесты в этом harness сериализуются целиком (грубее построчных блокировок PostgreSQL); это проверка логики и SQL-формы, а не реального блокирования/MVCC/дедлоков.
- `pg-mem` не имеет `length`/`char_length`, поэтому ограничения длины id в SQL нет (проверяются приложением/чистым журналом); повторное применение `CREATE TABLE IF NOT EXISTS` на существующей таблице в pg-mem падает — идемпотентность повторного запуска миграций на реальном PostgreSQL не проверялась.

**Не проверялось (нужны реальный PostgreSQL и стенд):**

- Реальный PostgreSQL: применение обеих миграций, FK/CHECK под настоящим движком, построчные блокировки и ожидания, `ON CONFLICT` при реальной конкуренции, MVCC/rollback WAL, `pg.Pool` при обрывах/TLS, бэкапы/восстановление, нагрузка.
- Реальные launch params, приходящие от VK, и сетевые вызовы VK; проверка ограничена официальным примером и независимыми векторами. Официальный TTL подписи не определён; экзотическая пунктуация в canonical-кодировании следует официальному Node-примеру (`encodeURIComponent`) и отдельными официальными векторами не подтверждена.
- Rate limiting, CORS, HTTPS, ротация/отзыв recovery-кодов, защита от replay launch params (кроме опциональной свежести), WebSocket, матч-тикеты, комнаты, матчмейкинг, награды, Playgama SDK/лестница, реальные VK/Android клиенты.

До production: применить `0001` и `0002` на реальном PostgreSQL в CI/staging, повторить там конкурентные сценарии репозиториев и откатов, добавить мигратор/бэкапы, включить `VK_LAUNCH_MAX_AGE_SECONDS` (и при необходимости короткий `SESSION_TTL_SECONDS`), закрыть rate limiting/CORS/HTTPS и проверить реальные launch params VK.

## Следующий шаг

1. **WebSocket-шлюз и матч-тикеты.** Короткоживущий тикет на матч привязан к аутентифицированному `playerId` и текущей сессии; аутентификация сокета по тикету без передачи долговременного bearer в URL; комнаты, авторитетная симуляция чистым боевым ядром, heartbeat/таймауты/переподключение, завершение только сервером.
2. **Запись результата.** Сервер сам формирует `matchId` завершённого матча и вызывает `PostgresRatingRepository.applyRatedMatch`; клиент не присылает исход/рейтинг. Награды/рейтинг идемпотентны по серверному id; Playgama остаётся отдельной лестницей.
3. **Матчмейкинг и эксплуатация.** Очереди по режиму/версии правил/региону/классу управления, лимиты подключений и частоты, rate limiting auth-маршрутов, ротация и отзыв recovery-кодов, структурированные логи без секретов, метрики, реальный PostgreSQL-интеграционный контур, мигратор и бэкапы.

См. также [ADR 0001](../../docs/adr/0001-online-authority-and-rating.md), [ADR 0003](../../docs/adr/0003-server-rating-storage.md), [ADR 0004](../../docs/adr/0004-server-auth-vk-android-sessions.md).
