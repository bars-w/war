# WAR · Сектор 07 — статус реализации плана v2

**Обновлено:** 28.12.2026, седьмой раунд исполнения [плана доработки v2](plans/2026-12-28-war-top-indie-v2-plan.md).  
**Аудит:** [готовность v2](audits/2026-12-28-war-top-indie-v2-audit.md).  
**Ветка:** `architecture/gamekit-v2`. Последние коммиты: `61de68f` — вход VK/Android guest и адаптер воспроизведения; `3e666ce` — CORS/WS Origin; `cd0c405` — играбельный онлайн-интерфейс в ангаре и WarApp. В рабочем дереве параллельно идёт **внешний незавершённый рефакторинг арта/персонажей/анимации/камеры/рендера** (не наши файлы); из-за него корневой `npm run check` временно падает на форматировании внешнего `scripts/character-check.mjs`, а визуальный эталон ангара не обновлялся.

## Сводка по плану v2

| Этап | Статус | Сделано | Остаётся |
|---|---|---|---|
| **G0. Контракт и старт** | **Частично** | Решения, план, ADR 0001–0007; базовые коммиты | Магазин Android/биллинг, каталог SKU/цены, регион и реальный PostgreSQL, владельцы приватности/эксплуатации |
| **G1. Чистое ядро** | **Кодовая часть выполнена** | Экипировка удалена, щит сохранён; legacy-мета удалена; кредиты — единая заработанная валюта; все варианты оружия доступны; 4 раздела навигации | Живой плейтест 4 смен; компенсация старой экипировки; реальные покупки для кристаллов |
| **G2. Сеть: PvE и PvP** | **Онлайн-режим в браузере запускается и играется** | Чистое многоместное ядро; серверный рейтинг/auth/тикеты/WS-матч/CORS/Origin; клиент сети, вход guest, лобби Дуэль/Осада, **реальный рендер серверных снимков в браузере**, результат/рейтинг без локальной карьеры | VK launch sign-in, reconnect/resume, интерполяция/prediction, delta/бинарные снимки, Playgama Multiplayer через SDK, реальный PostgreSQL/WSS, полный PvP-дизайн bo3/нормализация |
| **G3. Кампания и глубина** | **4 смены из 14** | Прежний срез «Вахта» | 10 смен, 2 арены, 3 босса, новые враги, оружие/навыки, звук, EN |
| **G4. Три продукта** | **Каркасы Playgama и VK; Android не начат** | Изолированные `build:playgama`, `build:vk` с официальными SDK; адаптеры WarApp используют в онлайне гостевой вход собственного сервера | Реальные VK/Playgama QA и аккаунты, VK launch-auth, Playgama ads/payments/EN/leaderboard UI/Multiplayer через SDK, Android Capacitor/РСЯ/MyTracker/биллинг |

## G2: играбельный онлайн-режим на собственном сервере (коммит `cd0c405`)

### Пользовательский поток

- В ангаре появилась кнопка **«Онлайн»** в блоке запуска (`Забег · Онлайн · Свободный бой`), открывающая диалог **«Сетевой бой»** в стиле игры: выбор **«Дуэль 1×1»** или **«Совместная осада»**, статус, состав комнаты с готовностью, действия «Найти игру/Готов/Покинуть комнату/Повторить поиск/В лобби/В ангар».
- Поток: guest-сессия (`POST /auth/android/guest`, recovery-код в `platform.storage` под `sector07.online.recovery.v1`) → матч-тикет → WebSocket `/ws` → `auth`/`welcome` → `join` → `room_state` → `set_ready` → `match_start` → загрузка боевого модуля и ассетов под первый реальный серверный снимок → матч через `OnlineMatchPlayback` (локальной симуляции нет) → `match_end` → экран результата с исходом, счётом и рейтингом/дельтой для дуэли. Для осады рейтинг `not_applicable`.
- Локальная карьера, кредиты, статистика и награды за онлайн **не начисляются**: `CareerStore.settleMatch`/`hangarUi.finish` не вызываются. Результат показывает только серверный `match_end`; `aborted`/`failed`/`disconnected` показываются как ошибка без фейкового рейтинга.
- Escape/blur — пауза с заголовком «Сетевой бой на паузе», пояснением, что сервер не останавливается, «Продолжить»/«Выйти из матча». Выход закрывает сокет/клиент/подписки; сервер обрабатывает forfeit/abort. «В лобби» оставляет сокет для `join` новой комнаты. Закрытие/повторный поиск и dispose идемпотентны.
- Конфиг сервера: `VITE_ONLINE_SERVER_URL` (http/https origin) на сборке; в Vite DEV на loopback по умолчанию `http://127.0.0.1:8787`. Production без env показывает понятное «Онлайн-сервер не настроен», офлайн-режимы работают как прежде. Секретов/прод-доменов в коде нет.
- UI: [online-ui.ts](../src/ui/hangar/online-ui.ts), [online.css](../src/ui/hangar/online.css), [online-controller.ts](../src/app/online-controller.ts), [online-config.ts](../src/app/online-config.ts), интеграция в [WarApp.ts](../src/app/WarApp.ts), [menu.ts](../src/ui/hangar/menu.ts), [index.html](../index.html), [main.ts](../src/app/main.ts). `WarAppDeps.online?` необязателен, поэтому offline-тесты могут работать без сети.

### Вход и клиентский транспорт (коммит `61de68f`)

- `OnlineAuthClient` (`auth-client.ts`): `registerAndroidGuest`, `recoverAndroidGuest`, `signInVk(launchParams)`, `checkSession`, `logout`; строгий разбор ответов, типизированные `OnlineAuthError` без токенов/кодов в сообщениях, таймаут с очисткой таймера, отсутствие секретов в логах. `OnlineIdentity` (`auth-session.ts`): хранит только recovery-код в переданном sync-хранилище, токен — только в памяти; `restoreOrRegister`/`ensureSession`/`signInVk`/`logoutAndForget`; сетевые/5xx ошибки не стирают recovery-код, только явный `invalid_recovery_code`; VK-сессия после истечения требует повторного `signInVk`. 193 теста.
- `OnlineMatchClient`/`protocol`/`tickets`/`WebSocketTransport` (ранее): 109 тестов. Серверные 327 тестов включают интеграционный тест двух клиентов против реального HTTP+WS.
- `input-intent.ts`: `MatchCommand` → `SeatInput`; `aimX/aimY` — абсолютная мировая точка `camera + mx/zoom, my/zoom`; движение/held-клавиши/импульсы; нейтральный ввод и конечные числа.
- `remote-view.ts`: `KernelSnapshot` → view-only `MatchState` для существующих `ViewDraw`/`drawHUD`/`matchAssets`; `RemoteCamera`/`follow`, `projectRemoteSnapshot`, `createStandbyRemoteView`. Визуальный loadout, скины, `bonus`, VFX/feed/events и часть таймеров — детерминированные приближения; активные способности Z/X и подсказки спавна HUD не рисует. Для human-места с ролью `-1` (сервер пока не передаёт выбранный класс) view использует визуальный fallback роли 0, чтобы HUD не писал «Без класса (архив)».
- `online-playback.ts`: `OnlineMatchPlayback` — `snapshot`, `finished`, `end`, `status`, `error`, `step(dt, command)`, `dispose()`; ведёт камеру, переводит ввод, сохраняет короткие нажатия между 30 Гц отправками, не симулирует бой; `match_end` даёт финальный снимок/рейтинг, авария не выдаёт фейковый результат. 27 тестов адаптеров (8 input + 9 view + 10 playback).

### Важная исправленная ошибка (найдена реальным браузерным прогоном)

- `WarApp.beginOnlineMatch` сначала запрашивал `matchAssets` по standby-виду с одним placeholder-бойцом, и только потом ждал первый реальный снимок. В реальном WebGL-рендере это давало `Model not loaded: Noel_Battle` для ботов/других героев. Теперь сначала загружается `loadCombat()`, затем ожидается первый реальный `KernelSnapshot`, и только после этого `matchAssets`/`loadGroup('match', ids)` строятся по полному составу ростера. Тесты порядка загрузки обновлены; реальный браузерный матч после исправления отрисовался без ошибок.

### Реальный браузерный прогон (не только unit/fake)

- Собран `dist/web` с `VITE_ONLINE_SERVER_URL=http://127.0.0.1:8791`; поднят временный harness (`artifacts/online-verify/browser-server.ts`, gitignored) из настоящего `server/` кода: `InMemoryRatingRepository`, `InMemoryAuthRepository`, `AuthService`, `MatchTicketService`, `createHttpServer` с `corsAllowedOrigins`, `createRealtimeGateway` с Origin allowlist и реальным тиком 1/180. 
- Chromium (SwiftShader) открыл production-сборку, нажал «Онлайн» → «Совместная осада» → «Найти игру» → зарегистрировался гостем (recovery-код в localStorage) → после «Готов» сервер через ~5,5 с запустил осаду с ботами → браузер получил `match_start` и непрерывные `snapshot` → загрузил модели, вошёл в бой, отрисовал HUD «СЕЛИН / ШТУРМОВИК», здоровье/щит/энергию, волну 1/5, врагов, карту, оружие; отправил `input`; Escape открыл «СЕТЕВОЙ БОЙ НА ПАУЗЕ»; «Выйти из матча» отправил `leave` и вернул ангар. Ошибок страницы/консоли/запросов и внешних запросов нет. Скриншоты: `artifacts/online-verify/browser-room.png`, `browser-match.png`, `browser-pause.png`; лог — `browser-smoke.log` (артефакты не коммитятся).
- Это проверяет собственный серверный путь в web-сборке, а не реальный PostgreSQL/VK/Android.

## Сервер: CORS и Origin (коммит `3e666ce`)

- `CORS_ALLOWED_ORIGINS` — точные origin через запятую. Dev default: `http://127.0.0.1:4173`, `http://localhost:4173`, `http://127.0.0.1:4174`, `http://localhost:4174`; production должен задать явный https-origin. Пустое значение отключает CORS. `*`, пути, query/fragment, credentials, не-http(s) и пустые элементы отклоняются `ConfigError` без эха значения.
- Для разрешённого Origin: `Access-Control-Allow-Origin: <exact>` (никогда `*`), `Vary: Origin`, методы GET/POST/OPTIONS, заголовки Authorization/Content-Type, Max-Age 600; preflight OPTIONS на известных маршрутах → 204 без авторизации; запрещённый Origin → 403 `origin_not_allowed` без ACAO; CORS-заголовки присутствуют и на JSON-ошибках 400/401/413/415/404/405/500/503. No-Origin запросы (curl/сервер) идут как раньше. WS gateway проверяет точный Origin до upgrade/auth; запрещённый → HTTP 403 и тикет не расходуется; no-Origin разрешён; без опции gateway сохраняет прежнее поведение. `Access-Control-Allow-Credentials` не выставляется — используется Bearer, не cookie. Это браузерный барьер, не замена аутентификации/CSRF/WSS. Подробности — [ADR 0007](adr/0007-cors-and-websocket-origin.md).
- `server/`: **327 тестов в 16 файлах** (config 49, http-cors 12, gateway 25, прежние 290).

## G4: платформы

- **Playgama (`9407285`, `61de68f`):** `npm run build:playgama` → `dist/playgama` с локальным `playgama-bridge.js@2.5.3` до module-скрипта, `playgama-bridge-config.json` рядом с index, лицензией; preview с пустым `saas.publicToken`, `--release` требует `PLAYGAMA_SAAS_PUBLIC_TOKEN`. Адаптер: await initialize → один preload теперь **17 ключей** (добавлен `sector07.online.recovery.v1`), sync cache/запись через Bridge, `game_ready`, pause event, fullscreen честно недоступен. Durability записи SDK не подтверждается; `CareerStore.saved` — оптимистичное «в очереди Bridge». В `campaign-ui.ts` остаётся прямой sessionStorage для временного флага стартового экрана. Реклама/платежи/EN/audio-state/Multiplayer через SDK/рейтинговый UI не подключены; онлайн-диалог использует браузерный WebSocket собственного сервера, не Playgama Multiplayer.
- **VK (`0109a94`, `61de68f`):** `npm run build:vk` → `dist/vk` (официальный `@vkontakte/vk-bridge@3.1.0`, 141 модуль при сборке до онлайн-UI), относительные пути/лицензия, web/Playgama без VK-адаптера. Адаптер: `isEmbedded` (вне VK typed failure), `VKWebAppInit`, preload теперь 17 ключей, mapping/chunking с манифестом и FNV, `VKWebAppViewHide/Restore`, fullscreen недоступен. Реальный VK/iframe/HTTPS не проверялся; реклама/платежи/auth/серверный профиль/EN не подключены. В онлайне VK-сборка пока использует гостевой вход, а не VK launch params.
- **Android:** не начат; нужны Capacitor/Kotlin, РСЯ (Yandex Mobile Ads SDK), MyTracker, стор-биллинг, собственный серверный профиль.

## G1/A5 и общие фундаменты (без изменений по существу)

- Экипировка и 1454 предмета удалены; `armor`→`shield`, вторая полоса/регенерация 48/с/лечение/Медик/Защитник/щиты врагов/фазы «Колосса» сохранены. Старые профили с надетой экипировкой теряют бонусы, компенсация не начислялась; новые профили не менялись.
- Контракты/контейнеры/сезон/компоненты удалены из активного UI; старые `components` конвертируются один раз 1→10 кредитов; все не стартовые варианты оружия доступны за кредиты (стволы 450/500/700, ближний бой 450–650); навигация «Ангар · Навыки · Магазин · Коллекция» с Арсенал/Коллекция/Награды; магазин — 4 косметические окраски (кристаллы — премиальная валюта без реального заработка до покупок).
- Рейтинг: чистый Elo, журнал, Playgama-сессия и Bridge adapter Storage/Leaderboards (не в web). Покупки: чистый журнал прав/валюты и типы портов; реальные платежи/реклама не подключены.
- Сервер: комнаты/тикеты/матчи InMemory; SQL проверен на pg-mem 3.0.14, реальный PostgreSQL не проверялся; WSS/TLS/reverse proxy, HTTP/лобби rate limiting, метрики, распределённый планировщик и reconnect/resume отсутствуют. Внешние untracked docs и изменения арта/ростера/рендера не являются нашей работой.

## Проверки

| Проверка | Результат |
|---|---|
| `npx vitest run` | **PASS — 69 файлов, 1062 теста** (включая все online/auth/playback/UI/WarApp.online и внешние актуальные тесты на момент прогона) |
| `npx tsc --noEmit`, `npm run lint`, `npm run arch:check` | **PASS**; arch **203 модуля, 784 связи, 0 нарушений** |
| `npm --prefix server run check` | **PASS — 327 тестов в 16 файлах** (typecheck, ESLint, Prettier); SQL только pg-mem |
| `npx vitest run src/features/online src/platform/online src/platform/playgama src/platform/vk` | **PASS — 465 тестов в 15 файлах** (online 317, platform-online 12, Playgama 61, VK 75) |
| `npm run build` / `build:vk` / `build:playgama` | **PASS:** web 149 модулей (включая online UI), vk и Playgama-артефакты собираются; Playgama preview с пустым SaaS-токеном |
| Playwright Chromium | **8/8 PASS** (`online.spec.ts`, `smoke.spec.ts` 2, `a11y.spec.ts` 2, `layout.spec.ts` 3). Полный e2e-набор после раунда 7 не перезапускался |
| Реальный браузерный онлайн-матч | **PASS** на локальном InMemory-harness с реальным HTTP+WS+CORS+тикером: guest → осада → бот-филл → матч → рендер/HUD → pause → leave; ошибок/внешних запросов нет (см. выше и `artifacts/online-verify/`) |
| `npm run check` в корне | **Не зелёный из-за внешнего файла:** typecheck/lint прошли, `format:check` падает только на `scripts/character-check.mjs` (чужой незакоммиченный файл). Мы его не форматировали и не коммитили |
| Визуальные эталоны | 01-hangar изменился из-за кнопки «Онлайн» **и** внешнего арт-рефакторинга; эталон намеренно не обновлялся в этом срезе, чтобы не смешивать чужие изменения. Скриншоты нового ангара/диалогов/боя сняты и просмотрены (артефакты gitignored) |
| Не проверялось | Реальные VK/Playgama/Android сервисы и QA, реальный PostgreSQL, WSS/прокси/нагрузка, полный e2e 69 файлов в браузере, reconnect/resume, дуэль двух реальных людей в браузере (дуэль покрыта integration/unit-тестами; браузерный прогон — осада с ботами), VFX/feed/интерполяция, мобильный UX |

## Следующий шаг

1. **Сетевой матч дальше:** reconnect/resume (replay/чекпоинт уже есть), интерполяция/предсказание своего ввода, компактные/бинарные снимки, серверные доменные события для VFX/звука/фида, per-seat loadout/герой/класс и PvP-нормализация bo3; реальный PostgreSQL/WSS и нагрузочные лимиты.
2. **Платформы:** VK launch-param вход в UI и реальный VK QA; Playgama Multiplayer через SDK (а не browser WS) + рейтинговый UI/leaderboard, EN, audio-state, реклама, платежи; Android Capacitor/РСЯ/MyTracker/биллинг; обновить визуальные эталоны после завершения внешнего арт-рефакторинга.
3. **G1/G3:** живой плейтест 4 смен, компенсация старой экипировки, затем контент 10 смен/2 арены/3 босса/враги/оружие/навыки/звук.
