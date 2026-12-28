# WAR · Сектор 07 — server/

Изолированный пакет для авторитетного backend-а VK/Android по плану v2 (3.4, 5.1, B1/B2, D2, D3), ADR 0001, 0003–0007.
Слои: **хранение рейтинга**, **аутентификация/сессии VK и Android**, **матч-тикеты + WebSocket-лобби**, **авторитетный серверный матч на чистом `MatchKernel`**. Симуляция не переписана: сервер импортирует существующее детерминированное ядро и типы рейтинга, не изменяя корневой `src/`.

## Границы

- Пакет живёт в `server/` со своими `package.json`, `package-lock.json`, `tsconfig.json`, ESLint и Prettier. Корневые конфиги и `src/` не изменяются.
- Серверный код импортирует только чистые модули: `src/features/battle/kernel/match-kernel.ts` (тик 1/180 с, симуляция, боты, plain-снимки) и `src/features/rating/{rating,rating-ledger}.ts` (Elo, аудит-записи). Формулы рейтинга и правила боя не дублируются.
- Запрещённые зависимости для `server/`: Three.js, DOM/UI, VK Bridge, Playgama SDK, любые платформенные SDK. Рантайм-зависимости: `pg` и официальный `ws`; сетевых вызовов наружу нет.
- Реализовано: VK launch-params verify, непрозрачные сессии/refresh-recovery, `POST /matches/tickets`, WebSocket `/ws` с лобби, авторитетный матч duel/siege (ввод → тики ядра → снимки → серверный исход → рейтинг для duel), HTTP CORS и WebSocket Origin allowlist, `GET /me`, health/readiness.
- Не входит: дельта/бинарные снимки, prediction/interpolation, reconnect/resume матча, зрители, матчмейкинг, награды/платежи, PostgreSQL-хранилище тикетов/комнат, WSS/TLS, rate limiting HTTP/лобби/создания комнат, Playgama-лестница, Android-клиент.
- Секретов и токенов в репозитории нет. `DATABASE_URL`, `VK_APP_ID`, `VK_APP_SECRET` читаются только из окружения. Публичный «защищённый ключ» из официального примера VK в тестах — не реальный секрет. Секреты, сессионные токены, тикеты, recovery-коды, seed матча и ввод клиентов не логируются.
- In-memory репозитории, `InMemoryMatchTicketStore`, комнаты, активные матчи и таймеры живут в памяти процесса — тесты/локальный запуск/одноэкземплярный MVP, не multi-instance production.

## Команды

Из `server/` (или из корня с `npm --prefix server ...`):

```powershell
npm install                # зависимости зафиксированы в package-lock.json; ws 8.23.4, @types/ws 8.18.2
npm test                   # vitest run: 16 файлов, 327 тестов
npm run test:watch         # watch-режим
npm run typecheck          # tsc --noEmit -p tsconfig.json (strict)
npm run lint               # eslint . --max-warnings=0
npm run format:check       # prettier --check .
npm run format             # prettier --write .
npm run check              # typecheck + lint + format:check + test
npm start                  # HTTP + /ws: tsx src/main.ts (по умолчанию 127.0.0.1:8787)
npm run dev                # tsx watch src/main.ts
```

Node.js >= 22 (проверено на Node v24.22.1, npm 11.19.1); TypeScript, tsx, vitest, pg-mem, ESLint, Prettier — локально в `server/node_modules`.

Из корня: `npm --prefix server test`, `npm --prefix server run check`, `npm --prefix server start`.

### Переменные окружения

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | адрес HTTP/WS; наружу — только осознанно (WSS/HTTPS — следующий шаг) |
| `PORT` | `8787` | TCP-порт 0..65535; `0` — эфемерный |
| `DATABASE_URL` | не задан | `postgres://...`/`postgresql://...`; без него `/readyz` → 503 `database_not_configured`, auth/ticket-маршруты → 503 `auth_unavailable`, WS-шлюз не подключается |
| `VK_APP_ID` | не задан | ожидаемый `vk_app_id`; VK-вход включается только вместе с `VK_APP_SECRET` и БД |
| `VK_APP_SECRET` | не задан | «Защищённый ключ» VK только на сервере; не логируется |
| `SESSION_TTL_SECONDS` | `2592000` (30 дней) | срок непрозрачной сессии; положительное целое |
| `VK_LAUNCH_MAX_AGE_SECONDS` | не задан (выключено) | необязательная политика свежести launch params; `0`/пусто — выключено. Официального TTL у VK нет |
| `CORS_ALLOWED_ORIGINS` | dev allowlist: `http://127.0.0.1:4173`, `http://localhost:4173`, `http://127.0.0.1:4174`, `http://localhost:4174` | точные Origin через запятую для HTTP CORS и WebSocket upgrade. **Production обязан задать свои https-origins явно.** Пусто = отключить браузерный доступ: HTTP CORS/preflight без заголовков, WS отклоняет любой `Origin`; клиенты без `Origin` работают. Нормализуются в `URL.origin`; `*`, пути, query/fragment, credentials и не-HTTP схемы отклоняются `ConfigError` без эха значения |

Новых env для параметров матчей нет: тайминги/лимиты задаются опциями `createRealtimeGateway` (значения по умолчанию ниже). `CORS_ALLOWED_ORIGINS` читается в `loadConfig` и передаётся в `createHttpServer({ corsAllowedOrigins })` и `createRealtimeGateway({ allowedOrigins })`. При `DATABASE_URL` создаются ленивый `pg.Pool`, `PostgresRatingRepository`, `PostgresAuthRepository`, `AuthService`, `InMemoryMatchTicketStore`, `MatchTicketService` и gateway с инъекцией `ratingRepository`. Без БД auth/ticket-маршруты отвечают 503 `auth_unavailable`, `/ws` не обслуживается.

### Миграции

1. [0001_rating.sql](migrations/0001_rating.sql) — `rating_players`, `rating_matches`.
2. [0002_accounts_sessions.sql](migrations/0002_accounts_sessions.sql) — `auth_accounts`, `auth_vk_identities`, `auth_sessions`, `auth_recovery_codes`.

Матч-тикеты, комнаты и активные матчи — только in-memory; миграции `0003` нет. Применение на реальном PostgreSQL (psql/docker/podman в окружении отсутствуют, порт 5432 закрыт; миграции на реальной БД **не запускались**):

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/0001_rating.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/0002_accounts_sessions.sql
```

## Проверка launch params VK

`src/auth/vk-launch-params.ts`: `verifyVkLaunchParams(input, appSecret, options?)` — официальный алгоритм по `dev.vk.ru/ru/development/launch/launch-params-sign` и `github.com/VKCOM/vk-apps-launch-params` (сверено 28.12.2026): только `vk_*`, сортировка ключей по кодовым единицам, декодирование + каноническое `encodeURIComponent`, `HMAC-SHA256`, base64url 43 символа без padding, `timingSafeEqual`. Официальный пример `htQF...` принимается, устаревшая подпись `exTIB...` со страницы документации отклоняется. Официального TTL launch params нет: по умолчанию проверяются подпись/структура, `maxAgeSeconds`/`maxFutureSkewSeconds` — явная опция/`VK_LAUNCH_MAX_AGE_SECONDS`. Лимиты: 8192 символа/оценка объекта, 64 параметра, запрет дублей `sign`/`vk_*`, битого percent-encoding и управляющих символов. Обязательны `vk_user_id`, `vk_app_id`; результат `{vk_user_id, vk_app_id, vk_ts, vk_platform, vk_language, params}`. Канонизация следует официальному Node-примеру; экзотическая пунктуация вне официальных векторов не подтверждена.

## Аккаунты, сессии и recovery

Токен сессии и recovery-код — 32 байта CSPRNG (base64url 43 символа), в хранилище только SHA-256 hex. Сессия активна строго при `revoked_at IS NULL AND expires_at > now`; отзыв идемпотентен. Внутренние id: `vk-<vk_user_id>`, `guest-<uuid>`. VK-вход идемпотентно связывает одну запись `auth_vk_identities → auth_accounts → rating_players` и не сбрасывает рейтинг. Android guest создаётся одной транзакцией (`rating_players` 1000/0 + аккаунт + хеш recovery + сессия); recovery-код многоразовый (каждое использование — новая независимая сессия), ротация/отзыв кодов и rate limiting не реализованы. `AuthRepository` имеет InMemory/Postgres реализации на одном структурном `PgPool`; `AuthService.isSessionActiveHash` перепроверяет сессию при погашении тикета. Все SQL-тесты — только pg-mem + snapshot/mutex harness (см. ниже).

## HTTP API

`src/http.ts` + `src/main.ts`; импорт `main` без побочных эффектов. Ответы JSON с `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.

| Метод и путь | Аутентификация | Тело запроса | Успех |
| --- | --- | --- | --- |
| `GET /healthz` | нет | — | `200 {"status":"ok"}` |
| `GET /readyz` | нет | — | `200 {"status":"ready"}` / `503 {"status":"not_ready","reason"}` |
| `POST /auth/vk` | подпись launch params | `{"launchParams": "<query>" \| { ... }}` | `200 {"token","playerId","expiresAt"}` |
| `POST /auth/android/guest` | нет | пусто / `{}` | `201 {"token","playerId","recoveryCode","expiresAt"}` |
| `POST /auth/android/recover` | recovery-код | `{"recoveryCode":"..."}` | `200 {"token","playerId","expiresAt"}` |
| `GET /me` | Bearer session | — | `200 {"playerId","rating"}` |
| `POST /auth/logout` | Bearer session | — | `204` идемпотентно |
| `POST /matches/tickets` | Bearer session | ровно `{"mode":"duel"\|"siege","rulesetVersion":"1","inputClass":"keyboard_mouse"\|"touch"}` | `201 {"ticket","mode","rulesetVersion","inputClass","expiresAt"}` |

Ошибки: `400 bad_request`/`invalid_json`, `401 invalid_launch_params`/`unauthorized` (+`WWW-Authenticate: Bearer`), `413 payload_too_large`, `415 unsupported_media_type`, `404`, `405`+`Allow`, `500 internal_error` без деталей, `503 auth_unavailable`/`vk_auth_not_configured`/`tickets_unavailable`. Тело ≤16 KiB (включая chunked), непустое — только `application/json`, строгий UTF-8/JSON, точные наборы полей. HTTPS/WSS/rate limiting HTTP/лобби не реализованы; по умолчанию loopback.

### CORS и preflight

`src/http.ts`: при непустом `corsAllowedOrigins` на **всех** ответах (включая JSON-ошибки `400/401/403/404/405/413/415/500/503`) выставляется `Vary: Origin`. Для точного разрешённого `Origin` добавляются `Access-Control-Allow-Origin: <exact>` (никогда `*`), `Access-Control-Allow-Methods: GET,POST,OPTIONS`, `Access-Control-Allow-Headers: Authorization,Content-Type`, `Access-Control-Max-Age: 600`. `Access-Control-Allow-Credentials` не выставляется: используется явный bearer-заголовок, не cookie. Заголовки применяются до маршрутизации/auth, поэтому присутствуют и на `401` с `WWW-Authenticate`, и на `400 invalid_json/bad_request`, и на `503 auth_unavailable`/`tickets_unavailable`.

- `OPTIONS` с `Origin` на известном маршруте при непустом allowlist — preflight **без требования авторизации**: разрешённый Origin → `204` без тела; неразрешённый → `403 {"error":"origin_not_allowed"}` без `Access-Control-Allow-*` (но с `Vary: Origin`). Проверка `Content-Type`/размера/токена выполняется только для реального запроса и не ослаблена.
- `OPTIONS` без `Origin` → как раньше `405 method_not_allowed` + `Allow`. При пустом allowlist CORS/preflight отключён (`OPTIONS` → `405`, CORS-заголовков и `Vary` нет).
- Неразрешённый `Origin` на обычном запросе: `Access-Control-Allow-*` не добавляются; запрос обрабатывается по обычным правилам (браузер скроет ответ). Запросы без `Origin` (curl/серверные/Node) работают как раньше без CORS-заголовков. Это CORS-барьер браузера, не аутентификация и не CSRF-защита.

## Матч-тикеты

`src/realtime/match-tickets.ts`: `POST /matches/tickets` требует активную сессию; тикет — 32 байта CSPRNG (base64url 43), TTL 30 с (`MATCH_TICKET_TTL_SECONDS`), хранится только SHA-256 hex в `InMemoryMatchTicketStore`. Привязан к `playerId`, хешу сессии, `mode`, `rulesetVersion`, `inputClass`. `MatchTicketService.redeem` атомарно погашает тикет (одноразово) и повторно проверяет активность сессии по хешу: logout/истечение/отзыв сессии делают неиспользованный тикет недействительным (`session_invalid`); причины отказа `invalid|unknown|used|expired|session_invalid`. Тикет — bearer-возможность для WS-handshake; клиентский `playerId` не принимается. `MatchTicketStore` — порт для будущего Postgres-хранилища (сейчас только InMemory, single-process).

## WebSocket `/ws`: лобби и авторитетный матч

`src/realtime/gateway.ts`: `createRealtimeGateway({ server, authService, matchTicketService, ratingRepository, ...options })` подключает `ws` (`perMessageDeflate:false`) к существующему `http.Server` на `/ws` и возвращает `{ path, advanceMatches(deltaMs), close() }`. Внутри используется `WebSocketServer({ noServer:true })` и собственный `upgrade`-listener на `http.Server`. В `startServer` gateway создаётся только при наличии БД/auth/ticket/rating-стека (`StartedServer.realtime`), закрывается первым. Тесты используют реальный `ws`-клиент на `127.0.0.1:0`.

**Origin allowlist:** опция `allowedOrigins` (в `main.ts` всегда передаётся `config.corsAllowedOrigins`). Если `Origin` присутствует в upgrade-запросе и не входит точно в список — gateway отвечает сырым `HTTP/1.1 403 Forbidden` с `Connection: close` до `wss.handleUpgrade`, соединение не открывается, auth/ticket не погашаются. Без `Origin` (Node/серверные клиенты, тесты) upgrade разрешён как раньше. Пустой список отклоняет любой `Origin`. Если опция `allowedOrigins` **не передана** (прямой вызов `createRealtimeGateway` без неё), сохраняется прежнее поведение без проверки Origin. Для чужого пути upgrade → `404`. При `close()` `upgrade`-listener снимается.

**Аутентификация:** первый текстовый кадр `{"type":"auth","ticket":"<43>"}` в течение `authTimeoutMs` (2000 мс); тикет не передаётся в URL/логах. Успех → `{"type":"welcome","playerId","connectionId"}`. Отказы/нарушения → `{"type":"error","code"}` и close `1008` (`auth_timeout`, `authentication_required`, `auth_failed`, `invalid_json`, `invalid_message`, `unknown_message_type`, `already_authenticated`), бинарный кадр → `binary_not_supported` + `1003`, кадр > `maxFrameBytes` (8192) → `ws` close `1009`, превышение `maxConnections` (500) → `too_many_connections` + `1013`, внутренняя ошибка обработчика → `internal_error` + `1011` без падения процесса. Ошибки ввода матча (`invalid_input`, `stale_input_seq`, `rate_limited`, `match_not_active`) и прикладные отказы комнат (`already_in_room`, `not_in_room`, `room_not_found`, `criteria_mismatch`, `room_started`, `room_full`, `room_limit_reached`, `ticket_scope_mismatch`) приходят как `error {code}` **без закрытия** сокета.

**Лобби:** `join` без `roomId` создаёт комнату в scope тикета, с `roomId` входит в существующую (совпадение scope тикета и критериев комнаты; `duel` max 2, `siege` max 4; один игрок — одна комната). `room_state`/`match_ready` рассылаются только участникам комнаты: `room_state {roomId, mode, rulesetVersion, inputClass, maxPlayers, status:"waiting"|"started", participants:[{playerId,ready,leader}]}`; `match_ready {roomId, mode, rulesetVersion, inputClass, participants}` — при заполнении комнаты людьми. `set_ready`, `leave` (`room_left`), `ping`→`pong`. Полная комната: 2 человека в duel, 4 в siege. `duel` стартует только при двух людях и обоих `ready:true` (боты запрещены). `siege` стартует: (а) при 4 готовых людях сразу; (б) при 1–3 готовых людях — по истечении окна `siegeBotFillDelayMs` (по умолчанию **5500 мс**, для тестов короче), после чего незанятые союзные места и враги `4..7` становятся ботами ядра; изменение состава/ready отменяет или пересчитывает окно. Все присутствующие должны быть ready. `maxRooms` = 100 (`room_limit_reached`), `maxConnections` = 500.

**Сообщения клиента (строгий JSON, точные ключи):**
- `auth {ticket}` — только первый кадр;
- `join {mode:"duel"|"siege", rulesetVersion:"1", inputClass:"keyboard_mouse"|"touch", roomId?}`;
- `set_ready {ready:boolean}`; `leave {}`; `ping {}`;
- `input {seq:number, input:SeatInput}` — `seq` неотрицательное безопасное целое, строго монотонное для места; `input` — объект только с полями `SeatInput`: `move` ∈ [-1,1]; `aimX`,`aimY` конечные в ±100000; булевы `fire,shield,jump,jet,up,crouch,down,reload,interact,overload,recover,preset,deploy,wrist`; `swap` = `false` или целое −1..6; `order` = boolean или целое 0..6; `spawnChoice` целое 0..63. `seat`/`playerId` и любые лишние поля запрещены — место определяется сервером по аутентифицированному соединению. NaN/Infinity/мусор → `invalid_input`; старый/повторный `seq` → `stale_input_seq`. Сервер хранит последний валидный полный `SeatInput` каждого места (замена, не merge) и передаёт его в `kernel.step(inputs)`; истёкший/невалидный ввод не меняет состояние. Rate limit — token bucket на место: burst 60, 60/с; лишние → `rate_limited` (счётчик `rateLimitedInputs`), отклонённый ввод не расходует `seq`, сокет не закрывается.

**События сервера:**
- `match_start`: `{type:"match_start", protocolVersion:1, roomId, matchId, mode, rulesetVersion:"1", inputClass, tickRate:180, seats:[{playerId, seat}], participants}`. `seats` — только люди; `seed` и боты не раскрываются. Места: duel — люди `0,1`; siege — люди `0..N-1`, остальные союзные — боты, враги `4..7` — боты.
- `snapshot`: `{type:"snapshot", protocolVersion:1, roomId, matchId, seq, tick, serverTimeMs, snapshot}`. `snapshot` — полный свежий plain JSON `KernelSnapshot` ядра (без Map/Set/ссылок/функций), `seq` монотонен с 1, `tick` — тик ядра, `serverTimeMs` — логическое время от тика (`round(tick*1000/180)`). Частота — каждый 12-й тик (**15 Гц**; `snapshotEveryTicks`), плюс финальный снимок. Полный JSON измерен: duel ~1.85 KiB raw / ~1.95 KiB сообщение → ~29 КБ/с (~234 кбит/с) на клиента при 15 Гц; siege (8 бойцов) ~6.8 KiB raw / ~6.9 KiB сообщение → ~103 КБ/с (~828 кбит/с) на клиента. Трафик заметный; дельты/бинарное кодирование — следующий шаг.
- `match_end`: `{type:"match_end", protocolVersion:1, roomId, matchId, mode, rulesetVersion:"1", reason:"completed"|"forfeit"|"aborted", outcome:"A"|"B"|"draw"|"annulled", winnerPlayerIds, score, tick, finalSnapshot, rating:{status:"applied"|"duplicate"|"failed"|"not_applicable", deltas?}}`. Для duel `A` = победа места 0, `B` = места 1, `draw` — равенство `snapshot.score[0]`/`score[1]`; `deltas` (только applied/duplicate) — `{playerId, ratingBefore, ratingAfter, delta, matchesPlayedBefore, matchesPlayedAfter, tierId, tierName}`. Для siege `A` = победа команды людей (все люди в `winnerPlayerIds`), `B` = победа ботов (пусто), `draw` — равенство; рейтинг **никогда** не начисляется: `rating:{status:"not_applicable"}` без `deltas`, заявка в рейтинговый репозиторий не отправляется. `match_aborted {roomId, reason:"participant_left"}` остаётся для ухода/обрыва в активном siege (без рейтинга).

**Тики и завершение.** `AuthoritativeMatch.advance(deltaMs, maxTicks)` копит время в аккумуляторе и шагает ядро ровно на `1/180` с за тик; при переполнении `maxTicks` backlog сбрасывается (дрифт-коррекция). Gateway в реальном режиме (`autoAdvanceMatches:true`, по умолчанию) использует один `setInterval` 10 мс, монотонные часы и не более 30 тиков за пробуждение; для тестов `autoAdvanceMatches:false` + `await gateway.advanceMatches(deltaMs)` (или короткие `matchModifiers:{seconds:1}` — минимум ядра 1 с — для реального таймера). `matchLoopIntervalMs`, `maxTicksPerAdvance`, `snapshotEveryTicks`, `siegeBotFillDelayMs`, `matchModifiers`, `seedFactory`, `matchIdFactory`, `nowMs`, `maxRatingAttempts` инъектируются через опции; по умолчанию seed — CSPRNG 32 бита, `matchId` = `match-<uuid>`.

**Рейтинг и forfeit.** Для duel `ServerMatchRuntime` после `kernel.finished` сам вычисляет исход по счёту ядра, формирует `RatingLedgerMatchRequest {matchId, rulesetVersion:'1', players:{a: место 0, b: место 1}, outcome, rated:true}` (ничья тоже журналируется как `draw` с нулевыми дельтами) и вызывает инжектируемый `RatingRepository.applyRatedMatch` (Postgres в `main`, InMemory в тестах). Заявка одна; повторные `finalizeRating` возвращают кеш без нового вызова, конкурентные вызовы делят один in-flight promise. Брошенные ошибки репозитория ретраятся с тем же `matchId` до `maxRatingAttempts` (3): если коммит прошёл, а ответ потерян, повтор получает `duplicate` без двойного начисления. После исчерпания попыток/типизированного отказа `rating.status='failed'`, `deltas` отсутствуют — рейтинг не выдумывается; такой результат не кешируется, явный повтор возможен. **Duel forfeit:** уход/обрыв/явный `leave` в активном duel замораживает матч (`reason:'forfeit'`), оставшийся объявляется победителем (`winnerPlayerIds:[он]`), рейтинг применяется один раз как за решающую победу; ушедший исключается из получателей, оставшийся получает `match_end`. **Siege abort:** уход/обрыв в активном siege → `match_aborted` оставшимся, комната удаляется, рейтинг не начисляется. После `match_end` комната и runtime удаляются, членство освобождается, сокеты остаются аутентифицированы для нового лобби; поздние `input`/`set_ready`/`leave` получают `match_not_active`/`not_in_room` и не меняют исход. Активные уже аутентифицированные сокеты не отключаются при logout (отзыв сессии запрещает новые тикеты и погашение неиспользованных).

## Проверено и не проверено

**Реально выполнено в этом окружении:**

- `npm --prefix server run check`: typecheck, ESLint, Prettier, **327 тестов в 16 файлах** — все зелёные. Breakdown: VK verify 35, config 49, InMemory rating 29, auth service/InMemory 23, HTTP health/base 6, рейтинговая миграция pg-mem 5, auth-миграция pg-mem 5, HTTP auth 18, Postgres auth pg-mem 13, Postgres rating pg-mem 38, матч-тикеты unit 25, HTTP tickets 8, WebSocket gateway 25 (14 лобби + 8 матчевых + 3 Origin), `AuthoritativeMatch`/`ServerMatchRuntime` unit 35, HTTP CORS 12, online-client integration 1.
- **Unit `AuthoritativeMatch`/`ServerMatchRuntime`:** конфиг/места/боты, реальное ядро (независимые `move`/`fire` двух мест 0/1 двигают и стреляют независимо), реальный таймер-лимит 1 с → 15 снимков (тики 12..180), plain/монотонные seq/tick/serverTimeMs, дробный аккумулятор и сброс backlog, лимиты ввода/NaN/лишние поля, монотонный seq, token bucket 60/с и счётчик, forfeit/abort, исходы по счёту (fake-kernel seam), реальный siege с 2 людьми и ботами (поражение 0:5 без рейтинга), draw с нулевыми дельтами, rating applied ровно один раз, кеш повторов, потерянный ответ → duplicate без двойного начисления, исчерпание ретраев → failed без дельт и последующий успешный повтор, отказ `finalizeRating` до конца.
- **CORS/Origin-тесты:** config (default/explicit/empty/`*`/пути/секреты/нормализация), HTTP CORS (разрешённый/запрещённый/без Origin, точные `ACAO`/`Vary`/`Allow-Methods`/`Allow-Headers`/`Max-Age`, `OPTIONS` 204 без тела без auth для `/auth/vk`, `/auth/android/guest`, `/auth/android/recover`, `/auth/logout`, `/me`, `/matches/tickets`, запрещённый preflight 403, CORS-заголовки на `401/400/413/415/404/405/503`, отключение при пустом списке), WS Origin на реальном loopback `ws` (`origin` и `headers.Origin`, точное совпадение, HTTP 403 до открытия/auth, неиспользованный тикет, no-Origin, legacy без опции, пустой список). Подробности — [ADR 0007](../../docs/adr/0007-cors-and-websocket-origin.md).

- **Gateway integration (реальный `ws` на loopback):** полный duel: ticket→auth→join→ready→`match_start`→`input`→15 Гц `snapshot`→`match_end` (draw, rating applied, одна запись в ledger)→поздние сообщения отклонены→комната освобождена/удалена; изоляция snapshot/match_end от постороннего клиента; siege с 1 человеком после окна ботов (с отменой окна при unready и повторным запуском), с 2 людьми после окна и ботами на местах 2..7, с 4 готовыми людьми — немедленно (окно 5000 мс не ждётся); siege завершается без рейтинга; реальный auto-планировщик (1 с) тикает, шлёт ≥10 снимков, завершает матч и очищает таймер; явный `leave` в duel → forfeit с рейтингом оставшемуся; `leave` в siege → `match_aborted` без рейтинга и удаление комнаты; invalid input/extra seat-поля/out-of-range/stale seq/rate limit → типизированные ошибки без закрытия сокета и без влияния на другого игрока; oversize кадр → 1009, бинарный → 1003, лишние поля/неизвестные типы лобби → 1008; auth timeout, heartbeat-терминация, maxRooms/maxConnections; старые лобби/auth/ticket/VK/rating-тесты сохранены (два лобби-теста осознанно обновлены под новый `match_start` и forfeit-контракт).
- `npm run arch:check` в корне — проверяется отдельно; сервер импортирует только чистые модули ядра/рейтинга.
- Smoke без БД: `/healthz` 200, `/readyz` 503 `database_not_configured`, `/me`, `/auth/android/guest`, `/matches/tickets` 503 `auth_unavailable`; `/ws` без БД не обслуживается.

**Чем являются двойники и ограничения:**

- **SQL/postgres-путь только pg-mem:** миграции 0001/0002 и оба Postgres-репозитория проверены на `pg-mem 3.0.14` + snapshot/mutex harness; реальный PostgreSQL, его блокировки/MVCC/rollback WAL и `pg.Pool` под нагрузкой не проверялись. Gateway-тесты рейтинга используют `InMemoryRatingRepository`; Postgres-адаптер в `main` подключён типом и pg-mem-тестами репозитория, но не живым gateway-тестом с реальной БД.
- **Только память/один процесс:** тикеты, комнаты, активные матчи, аккумуляторы и таймеры не переживают рестарт/не разделяются между экземплярами. Нет PostgreSQL-тикетов/комнат и распределённого планировщика.
- **Матч-слой:** полный JSON-снимок на 15 Гц (измеренный трафик выше) без дельт/бинарного кодирования/interest management; нет предсказания/интерполяции/ресинхронизации; нет reconnect/resume и зрителей (disconnect в duel — forfeit, в siege — abort; `restoreMatchKernel` в серверный runtime не подключён); `serverTimeMs` — логическое время от тика. `maxTicksPerAdvance=30` отбрасывает избыточный backlog при длительной остановке event loop (осознанная деградация вместо зависания).
- **Безопасность/эксплуатация:** CORS и WebSocket Origin allowlist реализованы (ADR 0007), но это браузерный барьер, а не аутентификация; WSS/TLS, reverse proxy, rate limiting HTTP/тикетов/создания комнат, метрики/алерты, graceful shutdown активных матчей с записью результата не реализованы; есть только input token bucket и лимиты размеров/количества. Default-origins предназначены только для loopback-разработки; production обязан явно задать https-origins. Активные WS-сокеты не отключаются автоматически при logout; recovery-код многоразовый. Реальные VK/Android клиенты и сеть VK не проверялись.

## Следующий шаг

1. **Компактная сеть:** дельта/бинарные снимки (или отдельные каналы), interest management, клиентское предсказание своего ввода/интерполяция удалённых и плавная реконсиляция; `serverTimeMs`/tick уже есть для интерполяции.
2. **Reconnect/resume:** чекпоинт/реплей (`exportReplay`/`restoreMatchKernel`), короткоживущий resume-тикет, возврат в активный матч/место в пределах окна, таймауты/замена ботом, защита от дублей ввода; сейчас disconnect = forfeit/abort.
3. **Persistent/multi-instance контур:** `MatchTicketStore` и реестр комнат/матчей в PostgreSQL (миграция `0003`), распределённый планировщик/sticky-маршрутизация, восстановление после рестарта; реальный PostgreSQL-контур в CI/staging и нагрузочный профиль (100 дуэлей/50 кооперативов).
4. **Матчмейкинг/эксплуатация:** очереди по режиму/правилам/региону/классу управления, комнаты по коду, WSS/TLS и reverse proxy, rate limiting HTTP/тикетов/комнат, метрики/алерты, graceful shutdown с завершением/аннулированием активных матчей, ротация recovery-кодов; production-политика `CORS_ALLOWED_ORIGINS` с явными https-origins и проверка в браузерном e2e.

См. также [ADR 0001](../../docs/adr/0001-online-authority-and-rating.md), [ADR 0003](../../docs/adr/0003-server-rating-storage.md), [ADR 0004](../../docs/adr/0004-server-auth-vk-android-sessions.md), [ADR 0005](../../docs/adr/0005-realtime-match-tickets-and-lobby.md), [ADR 0006](../../docs/adr/0006-authoritative-server-match.md), [ADR 0007](../../docs/adr/0007-cors-and-websocket-origin.md).
