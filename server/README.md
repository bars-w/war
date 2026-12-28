# WAR · Сектор 07 — server/

Изолированный пакет для авторитетного backend-а VK/Android по плану v2 (3.4, 5.1, B2, D2), ADR 0001, 0003, 0004 и 0005.
Сейчас здесь три проверяемых слоя: **хранение рейтинга дуэли**, **аутентификация/сессии VK и Android** и **короткоживущие матч-тикеты + WebSocket-лобби комнат**. Боевой симуляции, снимков, урона и результатов матча ещё нет.

## Границы

- Пакет живёт в `server/` со своими `package.json`, `package-lock.json`, `tsconfig.json`, ESLint и Prettier. Корневые конфиги и `src/` не изменяются.
- Серверный код импортирует из игры только чистые модули `src/features/rating/rating.ts` и `src/features/rating/rating-ledger.ts` (Elo, стартовый рейтинг инициализации, аудит-записи). Формулы рейтинга не копируются.
- Запрещённые зависимости для `server/`: Three.js, DOM/UI, VK Bridge, Playgama SDK, любые платформенные SDK. Рантайм-зависимости: `pg` и официальный `ws`; сетевых вызовов наружу нет.
- Реализовано: проверка подписи launch params VK, выпуск/проверка/отзыв непрозрачных сессий, VK-вход, Android-гостевые аккаунты и восстановление, `POST /matches/tickets`, WebSocket-шлюз `/ws` с лобби `duel`/`siege`, `GET /me`, health/readiness.
- Не входит в этот раунд: серверная боевая симуляция/тики/снимки/урон, запись результата матча и рейтинга из WebSocket, матчмейкинг, награды, платежи, серверные вызовы VK API, Android-клиент/Keystore, Playgama-лестница, Postgres-хранилище матч-тикетов.
- Секретов и токенов в репозитории нет. `DATABASE_URL`, `VK_APP_ID`, `VK_APP_SECRET` читаются только из окружения. Публичный «защищённый ключ» из официального примера VK в тестах — не реальный секрет. Секреты, сессионные токены, матч-тикеты, recovery-коды и тела запросов не логируются и не возвращаются в ошибках.
- In-memory репозитории, `InMemoryMatchTicketStore` и комнаты gateway живут в памяти процесса и предназначены для тестов/локального запуска и одноэкземплярного MVP, не для multi-instance production.

## Команды

Все команды ниже выполняются из `server/` (или из корня с префиксом `npm --prefix server ...`).

```powershell
npm install                # зависимости зафиксированы в package-lock.json; ws 8.23.4, @types/ws 8.18.2
npm test                   # vitest run: 13 файлов, 246 тестов
npm run test:watch         # watch-режим
npm run typecheck          # tsc --noEmit -p tsconfig.json (strict)
npm run lint               # eslint . --max-warnings=0
npm run format:check       # prettier --check .
npm run format             # prettier --write .
npm run check              # typecheck + lint + format:check + test
npm start                  # HTTP + /ws: tsx src/main.ts (по умолчанию 127.0.0.1:8787)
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
| `HOST` | `127.0.0.1` | адрес HTTP/WS; наружу открывать только осознанно (HTTPS/WSS/CORS — следующий шаг) |
| `PORT` | `8787` | TCP-порт 0..65535; `0` — эфемерный порт |
| `DATABASE_URL` | не задан | `postgres://...` / `postgresql://...`; без него процесс работает без БД, `/readyz` → 503 `database_not_configured`, auth- и ticket-маршруты → 503 `auth_unavailable`, WebSocket-шлюз не подключается |
| `VK_APP_ID` | не задан | ожидаемый `vk_app_id`; VK-вход включается только если заданы и `VK_APP_ID`, и `VK_APP_SECRET`, и есть БД |
| `VK_APP_SECRET` | не задан | «Защищённый ключ» приложения VK только на сервере; не логируется и не имеет значения по умолчанию |
| `SESSION_TTL_SECONDS` | `2592000` (30 дней) | срок жизни непрозрачной сессии; положительное целое |
| `VK_LAUNCH_MAX_AGE_SECONDS` | не задан (`null`, выключено) | необязательная политика свежести launch params; `0`/пусто — выключено, иначе положительное целое. Официального TTL у VK нет — см. ниже |

Новых env-переменных для WS/тикетов нет: параметры шлюза задаются константами/опциями `createRealtimeGateway` (см. ниже) и при необходимости будут выведены в env позже.

При заданном `DATABASE_URL` создаётся ленивый `pg.Pool` и собираются `PostgresRatingRepository`, `PostgresAuthRepository`, `AuthService`, `InMemoryMatchTicketStore`, `MatchTicketService` и WebSocket-шлюз; соединение с БД открывается только при запросе. Импорт модулей, запуск и `/healthz` не требуют БД. Если `VK_APP_ID`/`VK_APP_SECRET` не заданы, `/auth/vk` отвечает 503 `vk_auth_not_configured`, а Android-гостевой вход и тикеты/лобби при наличии БД работают. При отсутствии БД все auth/ticket-маршруты отвечают 503 `auth_unavailable`, а `/ws` не обслуживается.

### Миграции

SQL-файлы применяются по порядку имён:

1. [migrations/0001_rating.sql](migrations/0001_rating.sql) — `rating_players`, `rating_matches` (рейтинг, журнал матчей, ограничения целостности).
2. [migrations/0002_accounts_sessions.sql](migrations/0002_accounts_sessions.sql) — `auth_accounts`, `auth_vk_identities`, `auth_sessions`, `auth_recovery_codes` (хеши, сроки, отзыв, FK на `rating_players`).

Матч-тикеты в этом срезе хранятся только в `InMemoryMatchTicketStore`; миграции `0003` для них нет. Автоматического мигратора нет; на реальной БД миграции нужно применить, например:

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
- <https://github.com/VKCOM/vk-apps-launch-params> — официальные примеры и история их исправлений.

Алгоритм, реализованный строго по официальным примерам:

1. Разобрать query/объект; в подпись входят **только** параметры с префиксом `vk_` (остальные, включая `hash` и произвольные параметры приложения, игнорируются). `sign` извлекается отдельно.
2. Значения декодируются из URL один раз (как в официальном Node-примере после PR #13: `decodeURIComponent`-семантика; `+` остаётся литеральным плюсом, пробелы — `%20`), затем канонически кодируются `encodeURIComponent` (запятая → `%2C`, пробел → `%20`, кириллица → UTF-8 percent-encoding).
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

- **Токены.** Сессионный токен и recovery-код — независимые 32 байта CSPRNG (`randomBytes(32)`), base64url без padding, 43 символа. В БД/памяти хранятся только `SHA-256` в hex (64 символа). Сырой токен возвращается клиенту один раз в ответе; recovery-код — один раз при регистрации гостя. Токены и коды нельзя использовать вместо друг друга.
- **Сессии.** Непрозрачный bearer-токен; срок `expiresAt = now + SESSION_TTL_SECONDS`; активна только если `revoked_at IS NULL AND expires_at > now` (строго; в момент `expiresAt` уже истекла). Несколько сессий одного игрока независимы; отзыв одной не затрагивает остальные. `revokeSession` идемпотентен: `true` только при первом отзыве. Просроченные/отозванные/неизвестные/битые токены дают `null`/401.
- **VK-вход.** Внутренний `playerId = vk-<vk_user_id>`. Первый вход создаёт строку `rating_players` со стартовым рейтингом (1000, 0 матчей), `auth_accounts(provider='vk')` и `auth_vk_identities`; повторный вход переиспользует аккаунт и не сбрасывает рейтинг/счётчик матчей. Повторные/параллельные первые входы одного VK пользователя не создают дублей.
- **Android guest.** `playerId = guest-<uuid>`. Регистрация в одной транзакции создаёт `rating_players` (1000/0), `auth_accounts(provider='android_guest')`, хеш recovery-кода, первую сессию; возвращает `token`, `recoveryCode`, `playerId`, `expiresAt`. Восстановление по `recoveryCode` создаёт новую независимую сессию для того же игрока и не меняет рейтинг. **Политика MVP:** recovery-код многоразовый; старые сессии остаются до истечения/отзыва. Ротация/отзыв recovery-кодов, ограничение попыток и rate limit — следующий шаг; энтропия кода 256 бит.
- **Порт.** `src/auth/auth-repository.ts` — `AuthRepository`. `src/auth/in-memory-auth-repository.ts` — для тестов; `src/auth/postgres-auth-repository.ts` — на том же структурном `PgPool` (реальный `pg.Pool` подходит напрямую), транзакции `READ COMMITTED`, `ROLLBACK` при ошибках. `AuthService.isSessionActiveHash(hash)` добавлен для повторной проверки сессии по хешу без раскрытия сырого токена (используется при погашении матч-тикета).
- **Схема `0002`.** `auth_accounts(player_id PK → rating_players, provider CHECK ('vk','android_guest'), created_at)`; `auth_vk_identities(vk_user_id PK, player_id UNIQUE → auth_accounts, created_at)`; `auth_sessions(token_hash PK, player_id → auth_accounts, created_at, expires_at, revoked_at, CHECK expires_at > created_at, CHECK revoked_at IS NULL OR revoked_at >= created_at)`; `auth_recovery_codes(code_hash PK, player_id → auth_accounts, created_at, revoked_at, аналогичные CHECK)`; индексы по `player_id`. Рейтинговые таблицы не изменены.

## HTTP API

`src/http.ts` создаёт несвязанный `http.Server`; `main.ts` экспортирует `startServer(env)`/`main(env)` и не имеет побочных эффектов при импорте. Все ответы JSON с `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`; у 204 тела нет.

| Метод и путь | Аутентификация | Тело запроса | Успех |
| --- | --- | --- | --- |
| `GET /healthz` | нет | — | `200 {"status":"ok"}` (БД не проверяется) |
| `GET /readyz` | нет | — | `200 {"status":"ready"}` или `503 {"status":"not_ready","reason":"..."}` |
| `POST /auth/vk` | подпись launch params | JSON `{"launchParams": "<query string>"}` или `{"launchParams": { "<key>": "<string>", ... }}` | `200 {"token","playerId","expiresAt"}` |
| `POST /auth/android/guest` | нет | пусто или `{}` | `201 {"token","playerId","recoveryCode","expiresAt"}` |
| `POST /auth/android/recover` | recovery-код | JSON `{"recoveryCode":"..."}` | `200 {"token","playerId","expiresAt"}` |
| `GET /me` | `Authorization: Bearer <session token>` | — | `200 {"playerId","rating"}` |
| `POST /auth/logout` | `Authorization: Bearer <session token>` | — | `204` без тела; идемпотентно для неизвестного/уже отозванного корректного токена |
| `POST /matches/tickets` | `Authorization: Bearer <session token>` | JSON строго `{"mode":"duel"\|"siege","rulesetVersion":"1","inputClass":"keyboard_mouse"\|"touch"}` | `201 {"ticket","mode","rulesetVersion","inputClass","expiresAt"}` |

Ошибки: `400 bad_request` / `invalid_json`, `401 invalid_launch_params` / `unauthorized` (+ `WWW-Authenticate: Bearer`), `413 payload_too_large`, `415 unsupported_media_type`, `404`, `405` с `Allow`, `500 internal_error` без деталей, `503 auth_unavailable` / `vk_auth_not_configured` / `tickets_unavailable`. Тела читаются с жёстким лимитом 16 KiB (проверяется `Content-Length` и фактический поток, включая chunked); пустое тело гостя допустимо без `Content-Type`, непустое — только JSON; UTF-8 декодируется строго (`TextDecoder(fatal)`), JSON обязан быть объектом; неизвестные поля, лишние ключи и неверные типы отклоняются. `expiresAt` — ISO-8601 UTC. CORS, HTTPS/WSS-терминация, rate limiting и защита от флуда пока не реализованы; сервер по умолчанию слушает только loopback.

## Матч-тикеты

`src/realtime/match-tickets.ts`:

- `POST /matches/tickets` принимает только активную сессию (проверка через `AuthService.authenticateSession`); отозванная/просроченная/неизвестная сессия → 401. Тело валидируется строго: ровно три поля, допустимые значения, `rulesetVersion` — строка `"1"`.
- Сервер выпускает случайный тикет — 32 байта CSPRNG (`randomBytes(32)`), base64url 43 символа; TTL по умолчанию **30 секунд** (`MATCH_TICKET_TTL_SECONDS`). Хранится только `SHA-256` hex; сырой тикет возвращается один раз в ответе и больше нигде не сохраняется/не логируется.
- Тикет привязан к `playerId`, хешу выдавшей сессии, `mode`, `rulesetVersion` и `inputClass`. При `redeem` тикет атомарно погашается, затем повторно проверяется, что сессия всё ещё активна (`AuthService.isSessionActiveHash`): logout/отзыв/истечение сессии делают неиспользованный тикет недействительным. Тикет нельзя переиспользовать даже после отказа по сессии/истечению.
- Типизированные причины отказа: `invalid` (битый формат), `unknown`, `used` (повтор), `expired`, `session_invalid`.
- `MatchTicketStore` — порт (`issue`, `consume`). Реализация этого раунда — `InMemoryMatchTicketStore` (single-process, для тестов/локального запуска и одноэкземплярного gateway). Хранилища в PostgreSQL для тикетов **пока нет**: для multi-instance развёртывания понадобится общий `MatchTicketStore` (например, миграция `0003`) и/или sticky-сессии; интерфейс для этого готов. Rate limiting выдачи тикетов не реализован.
- Тикет — bearer-возможность: кто обладает сырым тикетом до истечения, тот и получит сессию этого игрока; клиент не может подменить `playerId` (он не принимается в кадре auth). Тикет нельзя использовать как session bearer, а сессионный токен — как тикет.

## WebSocket-шлюз и лобби `/ws`

`src/realtime/gateway.ts`: `createRealtimeGateway({ server, authService, matchTicketService, ...options })` подключает официальный пакет `ws` (`WebSocketServer`, `perMessageDeflate: false`) к **существующему** `http.Server` на пути `/ws` (по умолчанию) и возвращает `{ path, close() }`. Для тестов HTTP-сервер слушает `127.0.0.1:0` (эфемерный порт). В `startServer` шлюз создаётся только при наличии БД/auth-стека и доступен как `StartedServer.realtime` (`null` без БД); `close()` сначала закрывает gateway, затем HTTP-сервер и пул. Транспорт и протокол не зависят от игровой симуляции — следующий шаг сможет подключить к `match_start` авторитетный `MatchKernel` без смены пути, кадров auth и лобби-контракта.

Параметры по умолчанию (инъектируются в `createRealtimeGateway` для тестов/настройки): `path='/ws'`, `authTimeoutMs=2000`, `heartbeatIntervalMs=30000`, `maxFrameBytes=8192`, `maxRooms=100`, `maxConnections=500`; лимит участников комнаты определяется режимом: `duel` — 2, `siege` — 4. `connectionIdFactory`/`roomIdFactory` по умолчанию используют `randomUUID`.

### Аутентификация сокета

- Тикет **никогда не передаётся в URL**. После открытия сокета клиент обязан первым текстовым кадром отправить `{"type":"auth","ticket":"<43 символа>"}` в течение `authTimeoutMs` (2 с). Поля `playerId` в auth нет; лишние поля отклоняются.
- Успех: сервер погашает тикет, запоминает `playerId` и scope тикета и отправляет `{"type":"welcome","playerId":"...","connectionId":"..."}`. Ни ticket, ни session token в welcome/ошибках не повторяются.
- Ошибки до/во время auth отправляют `{"type":"error","code":"..."}` и закрывают сокет кодом `1008` (policy violation): `auth_timeout`, `authentication_required`, `auth_failed` (любая причина отказа тикета, без деталей), `invalid_json`, `invalid_message`, `already_authenticated`. Бинарный кадр — `binary_not_supported`, close `1003`. Слишком большой кадр (> `maxFrameBytes`) отсекается `ws` (`maxPayload`) с close `1009`; сервер продолжает обслуживать остальных. При превышении `maxConnections` новый сокет получает `too_many_connections` и close `1013`.
- Активные уже аутентифицированные сокеты не отключаются автоматически при logout (событийной шины сессий нет); отзыв сессии запрещает выдачу новых тикетов и погашение ещё не использованных. Это ограничение текущего среза.

### Клиент → сервер (строгий JSON, точный набор полей)

| `type` | Поля | Действие |
| --- | --- | --- |
| `auth` | `ticket: string` | только первый кадр; обмен тикета на welcome |
| `join` | `mode: "duel"\|"siege"`, `rulesetVersion: "1"`, `inputClass: "keyboard_mouse"\|"touch"`, опционально `roomId: string` | без `roomId` — создать новую комнату и войти в неё; с `roomId` — войти в существующую. Scope (`mode`/`rulesetVersion`/`inputClass`) должен совпадать со scope тикета; для входа в существующую комнату — также с параметрами комнаты |
| `set_ready` | `ready: boolean` | изменить готовность в своей комнате; рассылается `room_state` |
| `leave` | — | покинуть комнату; отправителю `room_left`, остальным обновлённый `room_state` |
| `ping` | — | прикладной liveness: ответ `{"type":"pong"}` |

После аутентификации неизвестный `type` → `error unknown_message_type` и close `1008`; битый JSON → `invalid_json` + close `1008`; лишние/недостающие поля, неверные значения, неверный `roomId` (не `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`) → `invalid_message` + close `1008`. Прикладные отказы комнаты приходят как `{"type":"error","code":"..."}` и **не** закрывают сокет: `already_in_room`, `room_not_found`, `criteria_mismatch`, `room_started`, `room_full`, `room_limit_reached`, `ticket_scope_mismatch`, `not_in_room`. Внутреннее исключение обработчика одного клиента → `error internal_error` + close `1011`, процесс не падает.

### Сервер → клиент

- `welcome`: `{type:"welcome", playerId, connectionId}`.
- `room_state`: `{type:"room_state", roomId, mode, rulesetVersion, inputClass, maxPlayers, status:"waiting"|"started", participants:[{playerId, ready, leader}]}` — рассылается **только участникам комнаты** при join/leave/set_ready (порядок участников — порядок входа; `leader` — первый участник, при выходе лидера лидерство переходит следующему). `status` в рассылке `room_state` — `"waiting"`; после старта лобби дальнейшие `room_state` не рассылаются, комната закрыта для входа/ready.
- `match_ready`: `{type:"match_ready", roomId, mode, rulesetVersion, inputClass, participants}` — всем участникам, когда комната только что заполнилась до `maxPlayers` (после `room_state`). В `duel` — со вторым участником, в `siege` — с четвёртым. Само по себе не начинает матч.
- `match_start`: `{type:"match_start", roomId, mode, rulesetVersion, inputClass, participants}` — всем участникам, когда комната заполнена **и все** участники нажали `ready:true` (после заключительного `room_state`). Старт автоматический; отдельного сообщения `start` нет, лидер не имеет особых прав. В сообщении нет `result`/`winner`/`outcome`/`rating`/`snapshot` — сервер не выдумывает исход, урон или снимки; это только детерминированный лобби-контракт для будущего `MatchKernel`.
- `match_aborted`: `{type:"match_aborted", roomId, reason:"participant_left"}` — оставшимся участникам, если из уже начатой (`match_start`) комнаты вышел/отключился игрок. Комната удаляется, членство всех оставшихся очищается; никакого фейкового результата/победы не выдаётся.
- `room_left`: `{type:"room_left", roomId}` — подтверждение явного `leave` отправителю.
- `pong` / `error` (`{type:"error", code}`).

### Надёжность и очистка

- **Heartbeat:** сервер периодически (`heartbeatIntervalMs`) отправляет WebSocket ping control-frame; клиент обязан отвечать pong (стандартный `ws`-клиент делает это автоматически, если не отключён `autoPong`). Если pong не пришёл до следующего тика, сокет принудительно закрывается (`terminate`), соединение удаляется, комната получает `room_state` без него (или `match_aborted`, если матч уже стартовал). Прикладной `ping`/`pong` — отдельный механизм.
- **Disconnect/leave:** в ожидающей комнате участник удаляется, остальным рассылается `room_state`; пустая комната удаляется. В начатой комнате выход/обрыв приводит к `match_aborted` для оставшихся и удалению комнаты. После выхода/обрыва игрок может снова войти в комнату; карта `playerId → комната` не даёт одному игроку (в том числе со второго соединения) занимать две комнаты одновременно.
- **Лимиты:** максимум `maxRooms` комнат (иначе `room_limit_reached` при создании), `maxConnections` сокетов (иначе `too_many_connections`/1013), 2/4 участника по режиму (`room_full`), 8 KiB на кадр (`1009`), 2 с на auth. Все сокеты/таймеры/комнаты очищаются при `gateway.close()`.
- **Логирование:** gateway не пишет сырые кадры, тикеты, токены и URL с query. Ошибки клиенту — только коды.

## Проверено и не проверено

**Реально выполнено в этом окружении:**

- `npm --prefix server run check`: typecheck, ESLint, Prettier, **246 тестов в 13 файлах** — все зелёные. Из них: VK verify — 35, config — 27, in-memory rating — 29, auth service/InMemory — 23, HTTP health/base — 6, миграция рейтинга на pg-mem — 5, миграция auth на pg-mem — 5, HTTP auth — 18, Postgres auth на pg-mem — 13, Postgres rating на pg-mem — 38, матч-тикеты (unit) — 25, HTTP `/matches/tickets` — 8, WebSocket gateway — 14.
- WebSocket-тесты поднимают реальный HTTP-сервер на эфемерном `127.0.0.1:0` с реальным `ws`-клиентом и настоящими `AuthService`/`InMemoryAuthRepository`/`InMemoryRatingRepository`/`InMemoryMatchTicketStore`: ticket→auth→welcome, повтор/неизвестный/испорченный/чужого хранилища/просроченный/отозванный тикет, таймаут auth, ошибки JSON/типов/лишних полей, бинарный кадр, кадр >8 KiB (close 1009) без падения сервера, `duel` max 2 (третий `room_full`), `siege` max 4 (пятый `room_full`), `ticket_scope_mismatch`/`criteria_mismatch`/`room_not_found`/`already_in_room`/`room_started`, `room_state`/`match_ready`/`match_start` без фейкового результата, изоляция рассылки между комнатами, `leave`/`room_left`, повышение лидера, отключение и удаление пустой комнаты, `match_aborted` для начатой комнаты, heartbeat-терминация молчащего клиента, `maxRooms`, `maxConnections` (1013).
- HTTP-тесты тикетов: выдача только активной сессии, 401 после logout/истечения, строгая валидация тела (включая `__proto__`, лишние поля, неверные типы), 413 (content-length и chunked), 415, 400/`invalid_json`, 405, 503 `tickets_unavailable`/`auth_unavailable`, ответ содержит только тикет/метаданные/`expiresAt`, тикет одноразовый.
- VK-проверка и auth-тесты из предыдущих раундов сохранены (официальный пример VK, независимый вектор, подмена/неверный секрет/формат base64url, истечение/отзыв сессий, повтор recovery, pg-mem миграции 0001/0002 и репозитории).
- `npm run arch:check` в корне — 0 нарушений (проверено отдельно; другие субагенты работали параллельно).
- Прямой запуск `node_modules/tsx/dist/cli.mjs src/main.ts` без `DATABASE_URL`: `/healthz` → 200, `/readyz` → 503 `database_not_configured`, `/me`, `/auth/android/guest`, `/matches/tickets` → 503 `auth_unavailable`; WebSocket-шлюз без БД не подключается; процесс не требует PostgreSQL.

**Чем являются двойники и ограничения:**

- Все SQL-тесты (миграции 0001/0002, оба Postgres-репозитория) выполняются на **pg-mem 3.0.14** — эмуляторе, не настоящем PostgreSQL. `pg-mem` не удерживает транзакцию между отдельными вызовами `client.query()` и игнорирует `FOR UPDATE`; `tests/helpers/pg-mem-harness.ts` добавляет тестовый single-process snapshot/mutex harness. Конкурентные SQL-тесты сериализуются целиком; это проверка логики/формы SQL, а не реальных построчных блокировок, MVCC, дедлоков и WAL. `pg-mem` не имеет `length`/`char_length`, повторное применение `CREATE TABLE IF NOT EXISTS` в нём падает.
- **Матч-тикеты и комнаты — только InMemory/в процессе.** Нет Postgres-хранилища тикетов, общей очереди комнат между экземплярами, sticky-sessions, кластеризации или восстановления комнат после рестарта. Нет реального PostgreSQL-теста тикетов (его нет и в коде). Для multi-instance понадобится общий `MatchTicketStore` и внешнее состояние/маршрутизация комнат.
- **WebSocket-тесты — loopback, plain `ws://`, без TLS/WSS, reverse-proxy, CORS/Origin-проверки, rate limiting, нагрузки и реальных VK/Android клиентов.** Лимиты `maxConnections=500`, `maxRooms=100`, TTL 30 с и heartbeat 30 с не проверялись под нагрузкой; таймерные тесты используют уменьшенные интервалы. Rate limiting выдачи тикетов/сообщений и защита от флуда не реализованы.
- Реальный PostgreSQL, реальные launch params VK и сетевые вызовы VK не проверялись (см. ADR 0003/0004). CORS/HTTPS, ротация recovery-кодов, Playgama SDK/лестница, награды, боевая симуляция и матчмейкинг отсутствуют.

## Следующий шаг

1. **Интеграция с авторитетным боевым ядром.** Оставить без изменений путь `/ws`, first-frame auth по тикету и лобби-контракт; при `match_start` создавать серверную матч-комнату с одним экземпляром чистого `MatchKernel` (тик 1/180 с, только серверные состояния/снимки). Клиент шлёт ограниченный ввод, а не позицию/урон/исход; сервер рассылает снимки/события, обрабатывает таймауты/переподключение и только по завершении сам вызывает `PostgresRatingRepository.applyRatedMatch` с серверным `matchId`. Никаких фейковых результатов в лобби для этого не нужно.
2. **Persistent/multi-instance контур.** Реализовать `MatchTicketStore` на PostgreSQL (миграция `0003`, хеши/срок/одноразовость, pg-mem-тесты и затем реальный PostgreSQL), общий реестр комнат/матчей или sticky-маршрутизацию, рестарт-политику. Сейчас тикеты и комнаты живут только в памяти одного процесса.
3. **Матчмейкинг и эксплуатация.** Быстрый подбор/очереди по режиму, правилам, региону и классу управления; комнаты по коду; лимиты частоты сообщений/создания тикетов и комнат, CORS/Origin-проверка, WSS/HTTPS, ротация/отзыв recovery-кодов и сессий, структурированные метрики/логи без секретов, реальный PostgreSQL-контур в CI/staging, нагрузочный профиль.

См. также [ADR 0001](../../docs/adr/0001-online-authority-and-rating.md), [ADR 0003](../../docs/adr/0003-server-rating-storage.md), [ADR 0004](../../docs/adr/0004-server-auth-vk-android-sessions.md), [ADR 0005](../../docs/adr/0005-realtime-match-tickets-and-lobby.md).
