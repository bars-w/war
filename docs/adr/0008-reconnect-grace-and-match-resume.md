# ADR 0008 — Grace-период обрыва и resume активного матча через replay-чекпоинт и тикеты

- **Статус:** принято (раунд 6). Дополняет ADR 0005, 0006, 0007.
- **Дата:** 28.12.2026.
- **Контекст:** активный матч живёт в памяти процесса gateway/runtime. Обрыв сокета раньше мгновенно завершал duel как forfeit (с рейтингом) или siege как abort. Для браузерного клиента с нестабильной сетью нужен ограниченный grace-период, одноразовые resume-тикеты, привязанные к активному матчу/месту, и повторная привязка нового WebSocket-сокета с восстановлением состояния через уже существующий детерминированный replay (`exportReplay` / `restoreMatchKernel`). Клиенты `OnlineMatchClient`/UI пока не используют новый протокол; это серверный срез.

## Решение

### 1. Опция `reconnectGraceMs`

`createRealtimeGateway({ ..., reconnectGraceMs })`:

- по умолчанию **`10_000` мс** (`DEFAULT_RECONNECT_GRACE_MS = 10_000`), production-безопасное значение;
- **`0`** — прежнее немедленное поведение (duel forfeit / siege abort) для явного отключения/тестов; старый gateway-тест немедленного forfeit теперь явно передаёт `reconnectGraceMs: 0`;
- валидация: неотрицательное безопасное целое, иначе `RangeError`;
- новых переменных окружения нет. `reconnectDeadlineMs` в событии — абсолютное время epoch в миллисекундах (`Date.now() + graceMs`), а не игровое `serverTimeMs`.

### 2. Grace при неожиданном обрыве

Gateway хранит для каждого активного матча реестр мест (`ActiveRuntime.seats: Map<seat, ActiveSeat>`): `seat`, `playerId`, текущий `ClientState | null`, `graceTimer`, `reconnectDeadlineMs`. `room.members` содержит только подключённых участников. При старте матча места создаются для всех людей; `playerRooms` удерживает привязку игрока к комнате на время grace, чтобы он не мог параллельно создать/войти в другое лобби.

**Неожиданный обрыв** (закрытие сокета/ошибка соединения, `cleanupClient` → `detachFromRoom(state, explicitLeave=false)`) при `reconnectGraceMs > 0`:

1. Сокет удаляется из комнаты, `state.roomId = null`; ввод старого сокета больше не находит активный матч/место (типизированный `match_not_active`), старые сообщения не влияют на матч.
2. Место помечается `disconnected` (`seat.state = null`), `AuthoritativeMatch.suspendSeat(playerId)` заносит место в `suspendedSeats` и **удаляет последний ввод** места. Серверный тик **продолжается**; ядро получает для этого места отсутствие ввода, то есть нейтральный ввод (не последний удерживаемый `move/fire`, без управления ботом). `acceptInput` для приостановленного места возвращает `seat_suspended` (gateway → `match_not_active`). Rate-limit bucket места сохраняется.
3. Матч **не завершается**, рейтинг **не начисляется**. Другим подключённым участникам рассылается типизированное событие:
   `{"type":"participant_disconnected","playerId":"...","seat":0,"graceMs":10000,"reconnectDeadlineMs":<epoch ms>}`.
4. Запускается `setTimeout(reconnectGraceMs)` (`unref()`), хранимый в `seat.graceTimer`. Таймеры очищаются при reconnect, завершении/аннуле матча, явном leave и `gateway.close()`.

**Reconnect до дедлайна** (успешный `auth` resume-тикетом, см. ниже):

- таймер и дедлайн места очищаются; `match_resumed` отправляется новому сокету, остальные подключённые получают `participant_reconnected {playerId, seat}`;
- `AuthoritativeMatch.resumeSeat(playerId)` снимает приостановку, оставляет место нейтральным до первого нового ввода и **сбрасывает ожидаемую последовательность на `nextSeq = 1`**: внутренний `lastSeq` места устанавливается в `0`, поэтому `seq=0` отклоняется как `stale_seq`, `seq=1` принимается; старые `seq` (например 5 до обрыва) больше не блокируют новый сокет. Rate-limit bucket не сбрасывается;
- если у места ещё был живой сокет (повторный resume без обрыва/второе устройство), старый сокет снимается с комнаты (`roomId=null`), закрывается кодом **4001** `session_replaced`, его последующие кадры игнорируются; новый сокет становится единственным активным для места (`ActiveSeat.state === state` проверяется в `handleInput`).

**Истечение grace:**

- **Duel, соперник подключён:** `AuthoritativeMatch.forfeit(disconnectedPlayerId)` → `reason:'forfeit'`, победитель — оставшийся подключённый игрок (`outcome` по месту победителя). `ServerMatchRuntime.finalizeRating()` применяет ровно одну рейтинговую заявку (как раньше; кеш/in-flight/duplicate/retry — ADR 0006), подключённый соперник получает `match_end` с дельтами.
- **Duel, оба места отключены (или у соперника нет подключённого сокета):** матч аннулируется (`AuthoritativeMatch.abort`, `reason:'aborted'`, `outcome:'annulled'`, `winnerPlayerIds:[]`), рейтинг не начисляется (`rating:{status:'not_applicable'}`, заявка в ledger не отправляется). Получателей `match_end` нет; комната/runtime/таймеры очищаются. Если один из двух вернулся до своего дедлайна, таймер второго срабатывает при подключённом вернувшемся — срабатывает ветка forfeit в пользу вернувшегося.
- **Siege:** истечение grace любого отключённого человека → `AuthoritativeMatch.abort`, без рейтинга; оставшимся подключённым отправляется существующее `{"type":"match_aborted","roomId":"...","reason":"participant_left"}`, комната/runtime/все grace-таймеры очищаются. Место не заменяется ботом (ядро не поддерживает смену `humans` на лету).

**Явный `leave`** — отдельная ветка (`explicitLeave=true`) и всегда немедленное прежнее поведение при любом `reconnectGraceMs`: duel — немедленный forfeit с одной рейтинговой заявкой, siege — немедленный `match_aborted` без рейтинга. При `reconnectGraceMs:0` неожиданный обрыв идёт по тому же немедленному пути. Если явный `leave` происходит у подключённого игрока, пока соперник в grace, forfeit немедленный в пользу отсутствующего соперника (рейтинг применяется один раз), как и требует явный выход.

### 3. Replay/checkpoint при resume

Перед привязкой нового сокета gateway вызывает `AuthoritativeMatch.restoreFromReplay()`:

1. `exportReplay()` текущего ядра (существующий формат `MatchReplay`: config/seed/humans + нормализованный ввод каждого тика);
2. `restoreMatchKernel(replay)` из `src/features/battle/kernel/match-kernel.ts` переигрывает состояние с тика 0;
3. новый снимок воспроизведённого ядра сравнивается с живым (`JSON.stringify`); только при точном совпадении ядро заменяется, иначе resume отклоняется `auth_failed` без изменения живого матча.

Это детерминированное восстановление из replay-чекпоинта (стоимость O(tick), не O(1)), использующее уже существующую функцию ядра; live snapshot в `match_resumed` берётся из восстановленного/текущего ядра. Аккумулятор, номер снапшотов и rate-limit bucket обёртки сохраняются; сброс seq/нейтрального ввода делает `resumeSeat`.

### 4. Resume-тикеты и HTTP API

`MatchTicketRecord` расширен обратно-совместимыми полями `kind?: 'lobby' | 'resume'` (отсутствие = `lobby`) и для resume — `matchId`, `seat`. `InMemoryMatchTicketStore` нормализует и валидирует запись: lobby-тикет не может нести `matchId/seat`, resume-тикет обязан иметь безопасный `matchId` (`^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`) и `seat` в диапазоне `0..MAX_PLAYERS_BY_MODE[mode]-1`; также проверяются mode/ruleset/inputClass/TTL-окно. `redeem` возвращает запись с `kind`; `isResumeMatchTicket` — type guard. Lobby `issueForSession` не изменился по контракту (добавляет только серверное `kind:'lobby'` в хранимую запись).

`MatchTicketService.issueResumeForSession(sessionToken, binding: ActiveMatchResumeBinding)`:

- `binding = {matchId, mode, rulesetVersion, inputClass, seat}` приходит **только из серверного lookup активного матча**, не из тела запроса;
- невалидный binding → `RangeError` (до генерации); невалидная/отозванная/истёкшая сессия → `null`;
- тикет — CSPRNG 32 байта (`generateOpaqueToken`, base64url 43), хранится только SHA-256 hex; TTL **30 с** (`MATCH_RESUME_TICKET_TTL_SECONDS = MATCH_TICKET_TTL_SECONDS = 30`; тот же `ttlSeconds` сервиса), привязан к `playerId`, хешу сессии, `matchId`, `seat`, `mode`, `rulesetVersion`, `inputClass`; возвращает `{kind:'resume', ticket, matchId, seat, mode, rulesetVersion, inputClass, expiresAt}`;
- каждый запрос, пока матч активен (live или grace), может выдать новый независимый одноразовый тикет; погашение использованного/просроченного/повторного тикета отклоняется (`used`/`expired`), старый использованный тикет не воскресает; неиспользованные ранее тикеты не отзываются досрочно, живут до своего TTL/погашения.

HTTP-маршрут **`POST /matches/resume-tickets`** (`src/http.ts`, `ROUTE_METHODS` + CORS preflight как у остальных маршрутов):

- требует `Authorization: Bearer <session>`; без/с невалидной сессией → `401 {"error":"unauthorized"}` (+`WWW-Authenticate: Bearer`);
- тело — строго пустое **или** ровно `{}` с `application/json` (пустое тело допускается без Content-Type, как у `/auth/android/guest`); иное → `400 bad_request`/`invalid_json`, `413 payload_too_large`, `415 unsupported_media_type`; строгость `/matches/tickets` и других маршрутов не ослаблена;
- сервер аутентифицирует сессию, получает `playerId`, вызывает `activeMatchLookup(playerId)`; lookup предоставляется gateway (`RealtimeGateway.getActiveMatchForPlayer(playerId)`) через `createHttpServer({ activeMatchLookup })` (в `main.ts` — замыкание на `realtime`); учитываются только активные матчи, включая grace, но не завершающиеся/завершённые;
- нет активного матча/места → **`404 {"error":"no_active_match"}`**; сервис тикетов не подключён → `503 {"error":"tickets_unavailable"}`; сервис есть, lookup отсутствует → также `404 no_active_match`;
- успех → **`201 {"ticket","matchId","seat","expiresAt"}`** (ровно четыре поля; `expiresAt` ISO); `mode/rulesetVersion/inputClass` остаются связанными на сервере в записи тикета.

### 5. WebSocket auth resume и протокол

Первый кадр `{"type":"auth","ticket":"..."}` теперь принимает оба вида. `MatchTicketService.redeem` сначала атомарно погашает тикет и проверяет сессию (как для lobby). Для lobby — прежний `welcome {playerId, connectionId}` и лобби. Для `kind:'resume'` gateway не шлёт `welcome`:

1. Находит активный runtime по `matchId` тикета; проверяет, что матч ещё активен (не finishing/finished), комната `started`, запись места существует и `seat.playerId === ticket.playerId`, совпадают `mode/rulesetVersion/inputClass`. Любое несовпадение/истёкший матч/повтор/чужой/неизвестный/просроченный/с неактивной сессией тикет → `{"type":"error","code":"auth_failed"}` + close `1008` без раскрытия matchId/причины и без данных матча; тикет уже погашен (`redeem`).
2. Восстанавливает ядро из replay (см. §3), отменяет grace-таймер и вызывает `resumeSeat` (нейтральный ввод, `nextSeq=1`). Если у места был живой сокет — закрывает его кодом 4001 `session_replaced`.
3. Привязывает новый `ClientState` (`authenticated=true`, `ticketKind='resume'`, `ticketScope` из тикета, `roomId`) к месту, добавляет в `room.members`, сохраняет `playerRooms`.
4. Другим подключённым участникам: `{"type":"participant_reconnected","playerId":"...","seat":0}`.
5. Новому сокету ровно одно сообщение **`match_resumed`**:
   `{"type":"match_resumed","protocolVersion":1,"matchId":"...","roomId":"...","mode":"duel"|"siege","seat":0,"rulesetVersion":"1","inputClass":"keyboard_mouse"|"touch","tickRate":180,"seats":[{"playerId":"...","seat":0},...],"reconnected":true,"nextSeq":1,"snapshot":{...KernelSnapshot...}}`.
   `seats` — только человеческие места (как в `match_start`); `snapshot` — полный plain текущий снимок ядра; seed/боты/тикет/сырой токен не раскрываются. После этого новые `snapshot` идут обычным 15 Гц потоком (глобальный `seq` снапшотов не сбрасывается; `match_resumed` его не увеличивает).

Новый сокет сразу аутентифицирован для матча; клиент должен дождаться `match_resumed` и затем слать `input` с `seq=1` (дальше монотонно). Старый сокет (если был жив) закрыт/игнорируется; его ввод не принимается, поскольку `roomId=null`/он снят с `room.members`, а gateway дополнительно проверяет `seat.state === state`. `ticketKind='resume'` не даёт использовать соединение как lobby-тикет: `join` с такого сокета всегда `ticket_scope_mismatch` (даже после `match_end`), `welcome` не отправляется; lobby-тикет нельзя использовать как resume (он обрабатывается как lobby). После `match_end`/истечения grace/закрытия матча `getActiveMatchForPlayer` возвращает `null` → новые HTTP-запросы `404 no_active_match`, а уже выданный, но не использованный resume-тикет при WS-auth после конца матча погашается и даёт `auth_failed` (без данных).

## Проверка

`npm --prefix server run check` — typecheck, ESLint, Prettier, **360 тестов в 18 файлах** (327 прежних сохранены + 33 новых):

- `tests/realtime/resume-tickets.test.ts` (15): хеширование/привязка/одноразовость/30с/TTL/сессия/replay/невалидные binding; разделение `kind` lobby/resume; независимые новые тикеты; валидация store.
- `tests/realtime/http-resume-tickets.test.ts` (6): `201 {ticket,matchId,seat,expiresAt}` с пустым телом и `{}`; 404 `no_active_match`; Bearer/401/403 CORS-заголовки на новом маршруте; истечение сессии/тикета; строгие 400/413/415/JSON; 405; 503; preflight `204`; неизменность `/matches/tickets`.
- `tests/realtime/authoritative-match.test.ts` (+3, всего 38): `suspendSeat` → нейтральный ввод/`seat_suspended`, `resumeSeat` → `nextSeq=1`/сброс seq; `restoreFromReplay` через `exportReplay`/`restoreMatchKernel` без расхождения с контрольным матчем; отказ на завершённом матче.
- `tests/realtime/gateway.test.ts` (+9, всего 34; реальный `ws` loopback): disconnect A → `participant_disconnected` у B, матч тикает и не завершён/не начислен; HTTP resume-тикет A → новый сокет получает `match_resumed` с текущим plain snapshot/`nextSeq:1`/`reconnected:true`, B — `participant_reconnected`; ввод с `seq=1` принят после старого `seq=5`, повтор `seq=1` → `stale_input_seq`, матч завершается, рейтинг applied ровно один раз (draw). Истечение grace → forfeit в пользу оставшегося, rating applied один раз, старый неиспользованный resume-тикет после конца → `auth_failed`/1008. Оба отключены и никто не вернулся → annulled/no ledger; один вернулся → forfeit отсутствующего. Siege: disconnect A → B ждёт, матч тикает; resume до дедлайна возвращает место; завершение siege без рейтинга; истечение grace → `match_aborted` без рейтинга. Повтор/неизвестный/просроченный/после матча resume-тикеты → `auth_failed`/1008; повторный resume при живом сокете закрывает старый 4001 `session_replaced`; resume-сокет не может `join` (`ticket_scope_mismatch`); `gateway.close()` отменяет grace-таймер без forfeit. Старый тест немедленного forfeit явно использует `reconnectGraceMs: 0`.

## Ограничения и последствия

- **Только память и один процесс.** Комнаты, активные матчи, grace-таймеры, replay и тикеты `InMemoryMatchTicketStore` не переживают рестарт и не разделяются между экземплярами; распределённого планировщика/PostgreSQL-тикетов нет. Replay-восстановление возможно только пока живой runtime/его replay в памяти; это не crash-recovery.
- **Клиентский слой не обновлён.** `OnlineMatchClient`, UI и online-config пока не запрашивают `/matches/resume-tickets`, не обрабатывают `participant_disconnected`/`participant_reconnected`/`match_resumed` и не переподключаются автоматически; это следующий шаг. Серверный протокол для этого готов; старые lobby-клиенты работают как раньше.
- **Replay restore — O(tick)** и требует детерминизма ядра; при длинном матче/частых resume может быть дорогим. Замена ботом на лету не делается; нейтральный ввод — осознанный выбор вместо удерживания последнего ввода.
- **Grace-таймеры реального времени** (`setTimeout`), не зависят от `nowMs`/ручного `advanceMatches`; `reconnectDeadlineMs` — epoch-время сервера. `close()` отменяет таймеры и не завершает матчи с рейтингом при shutdown (как и раньше).
- WSS/TLS, reverse proxy, HTTP rate limiting, распределённые блокировки/персистентность, метрики, graceful shutdown с записью результата, защита от reconnect-шторма остаются вне среза; resume-тикет — bearer-возможность, обращаться с ним как с паролем (не логируется).
