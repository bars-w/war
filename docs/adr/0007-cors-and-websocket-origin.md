# ADR 0007 — CORS для браузерного HTTP-клиента и Origin allowlist для WebSocket

- **Статус:** принято (раунд 5). Дополняет ADR 0004, 0005, 0006.
- **Дата:** 28.12.2026.
- **Контекст:** web-клиент на `http://127.0.0.1:4173` / `http://127.0.0.1:4174` (и `localhost`-варианты) должен делать `fetch` к `/auth/*`, `/me`, `/matches/tickets` на `http://127.0.0.1:8787` с `Authorization: Bearer …` и `Content-Type: application/json`, а также открывать WebSocket `/ws`. Раньше HTTP не отдавал CORS-заголовки, а `ws` gateway не проверял `Origin` на upgrade. Нужен точный allowlist без wildcard, с сохранением работы curl/серверных/Node-клиентов без `Origin`.

## Решение

### 1. Конфигурация `CORS_ALLOWED_ORIGINS`

`loadConfig` читает `CORS_ALLOWED_ORIGINS` и возвращает `corsAllowedOrigins: readonly string[]`; `startServer` передаёт список в `createHttpServer({ corsAllowedOrigins })` и `createRealtimeGateway({ allowedOrigins })`.

- **Не задано** (переменная отсутствует) → dev-allowlist по умолчанию: `http://127.0.0.1:4173`, `http://localhost:4173`, `http://127.0.0.1:4174`, `http://localhost:4174`. Это только локальная разработка; **production обязан явно задать свои https-origins** (например `CORS_ALLOWED_ORIGINS=https://game.example.com,https://admin.example.com`).
- **Пустое/пробельное значение** → `[]`: HTTP CORS выключен (никаких CORS-заголовков и preflight-обработки), а WS-шлюз с `allowedOrigins: []` отклоняет **любой браузерный `Origin`**; клиенты без `Origin` (Node/curl/серверные) продолжают работать. Это сознательно безопасное значение: пустой allowlist не открывает браузерный доступ «кому угодно».
- **Явный список** — через запятую, записи обрезаются по краям, нормализуются через `new URL(...).origin` (нижний регистр схемы/хоста, удаление порта по умолчанию, например `:443` для https), дубликаты удаляются с сохранением порядка. Допускаются только `http://`/`https://` с хостом (DNS, IPv4 или bracket-IPv6) и опциональным портом.
- **Отклоняются с `ConfigError`:** `*`, подстановочные домены, пути (включая завершающий `/`), query/fragment, userinfo/секреты (`user:pass@host`), не-HTTP схемы, пустые элементы списка, невалидные хосты/порты. Текст ошибки не эхо-воспроизводит отклонённое значение (оно может ошибочно содержать секрет). Секреты/тикеты не логируются.

### 2. HTTP CORS

Заголовки применяются в начале `handleRequest`, до маршрутизации/аутентификации, поэтому попадают и на успешные ответы, и на JSON-ошибки `400/401/403/404/405/413/415/500/503`.

- Если allowlist непуст, на всех ответах (даже без `Origin` и для неразрешённого Origin) выставляется `Vary: Origin` — кэширование должно различать варианты по Origin.
- Для **точного разрешённого `Origin`** (сравнение строки заголовка с нормализованным списком):
  - `Access-Control-Allow-Origin: <точный origin>` — никогда `*`;
  - `Access-Control-Allow-Methods: GET,POST,OPTIONS`;
  - `Access-Control-Allow-Headers: Authorization,Content-Type`;
  - `Access-Control-Max-Age: 600` (10 минут);
  - `Vary: Origin`.
  Заголовки присутствуют и на `401` с `WWW-Authenticate: Bearer`, и на `400/413/415`, и на `503 auth_unavailable`/`tickets_unavailable`, чтобы браузер мог показать тело ошибки. `Access-Control-Allow-Credentials` не выставляется: клиент использует явный bearer-токен в `Authorization`, cookie/credential-mode не задействованы.
- **Preflight:** `OPTIONS` с заголовком `Origin` на известном маршруте при непустом allowlist обрабатывается до проверки auth/Content-Type/лимита тела. Разрешённый Origin → `204 No Content` без тела и без требования авторизации; на ответе все CORS-заголовки выше. Неразрешённый Origin → `403 {"error":"origin_not_allowed"}` (JSON), без `Access-Control-Allow-*`, но с `Vary: Origin`. `OPTIONS` без `Origin` сохраняет прежнее поведение — `405 method_not_allowed` с `Allow`. При пустом allowlist CORS/preflight отключён: `OPTIONS` проходит обычную проверку метода (`405`), CORS-заголовков нет.
- **Неразрешённый Origin на обычном (не preflight) запросе:** сервер не добавляет `Access-Control-Allow-*`; запрос обрабатывается по обычным правилам (например, `GET /me` с валидным Bearer вернёт `200`, но браузер скроет ответ из-за отсутствия ACAO). Отклонять preflight `403` — стандартная CORS-защита браузера; это не аутентификация и не CSRF-защита для не-браузерных клиентов.
- **Без `Origin`:** поведение как раньше — без `Access-Control-Allow-*`, серверные/curl/Node-запросы работают. Строгая проверка `Content-Type`/размера/`Authorization` не изменена.

### 3. WebSocket Origin check

`createRealtimeGateway` использует `WebSocketServer({ noServer: true })` и собственный `http.Server` listener `upgrade` на путь `/ws`.

- Опция `allowedOrigins?: readonly string[]`:
  - **не задана (`undefined`) и `createRealtimeGateway` вызван без неё** → прежнее поведение, `Origin` не проверяется (совместимость существующих тестов/встраиваний);
  - **`[]`** → любой upgrade с заголовком `Origin` отклоняется; без `Origin` — разрешается;
  - **непустой список** → если `Origin` отсутствует, upgrade разрешается как раньше; если присутствует — требуется точное вхождение в список.
- `main.ts` всегда передаёт `allowedOrigins: config.corsAllowedOrigins`, поэтому production/dev-запуск защищён конфигом; default dev allowlist разрешает стенд на 4173/4174 и отклоняет остальные браузерные Origin.
- Отказ происходит **до** `wss.handleUpgrade`, открытия WebSocket, аутентификации и погашения тикета: gateway отвечает сырым `HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n` и закрывает сокет. Для чужого пути upgrade — `404 Not Found`. Тикет отклонённого соединения остаётся неиспользованным. Неверный Origin не логируется как секрет; тикеты/токены не логируются.
- При `gateway.close()` listener `upgrade` снимается с HTTP-сервера, WebSocket-сервер и таймеры закрываются; подключение нового `allowedOrigins`-фильтра не оставляет висящих обработчиков.

## Тесты и проверка

- `tests/config.test.ts` (49 тестов): default dev allowlist, explicit список, пустое значение → `[]`, нормализация/дедупликация, IPv6/localhost, отказ `*`/подстановок/путей/query/fragment/секретов/не-HTTP/невалидных портов/пустых элементов без эха значения.
- `tests/realtime/http-cors.test.ts` (12): разрешённый Origin на `/me`/ошибках `401/400/413/415/404/405/503`, точные значения `ACAO`/`Vary`/`Allow-Methods`/`Allow-Headers`/`Max-Age`, отсутствие wildcard; запрещённый Origin без ACAO на обычном запросе; отсутствие `Origin` как раньше; `OPTIONS` → `204` без тела и без auth для всех затронутых маршрутов; запрещённый preflight → `403`; `OPTIONS` без Origin → `405`; пустой allowlist отключает CORS.
- `tests/realtime/gateway.test.ts` (25, +3 новых): реальный `ws`-клиент на loopback с `origin` и `headers.Origin` — разрешённые подключаются и аутентифицируются; запрещённые получают HTTP `403` до открытия соединения, тикет остаётся неиспользованным; без `Origin` разрешается; без опции `allowedOrigins` сохраняется прежнее поведение; пустой список отклоняет любой `Origin`, но не no-Origin.
- Полный `npm --prefix server run check`: typecheck, ESLint, Prettier, **327 тестов в 16 файлах** — все зелёные (290 прежних + 37 новых в этом срезе). Зависимости не добавлены.

## Ограничения

- Allowlist — только точные Origin; поддомены/шаблоны не поддерживаются намеренно. Его нужно явно настроить в production; default — только loopback dev.
- `Origin` — браузерный барьер, а не аутентификация: не-браузерный клиент может подделать/не прислать `Origin`; реальная защита данных по-прежнему в тикете/сессии/`Authorization`. Нет WSS/TLS/reverse proxy, HTTP rate limiting, CSRF-токенов/cookie-сессий (bearer-токен не отправляется автоматически) и политики `Access-Control-Allow-Credentials`.
- CORS не влияет на строгость JSON/Content-Type/лимитов и не открывает preflight неизвестных маршрутов. Пустой `CORS_ALLOWED_ORIGINS` отключает браузерный доступ (HTTP CORS-заголовки и WS Origin), оставляя серверные/Node-клиенты без `Origin`; это задокументировано, но production обычно задаёт список явно.
- Впереди: WSS/TLS, reverse proxy, rate limiting HTTP/лобби/создания комнат, метрики/алерты, graceful shutdown матчей, реальный PostgreSQL и нагрузочный профиль.
