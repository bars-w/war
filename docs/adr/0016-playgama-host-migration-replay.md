# ADR 0016 — Бесшовная миграция активного матча Playgama через детерминированный replay

- **Статус:** реализовано в `src/features/online/playgama-*.ts` и покрыто unit-тестами на fake-порту; реальный Playgama relay/QA и мобильные устройства не проверялись. `src/app/**`, `src/ui/**`, `src/platform/**`, `server/**`, commerce/арт/каталог не менялись.
- **Дата:** 29.12.2026.
- **База:** HEAD `a2078f7`.
- **Связанные документы:** [ADR 0001](0001-online-authority-and-rating.md), [ADR 0006](0006-authoritative-server-match.md), [ADR 0008](0008-reconnect-grace-and-match-resume.md), [боевое ядро](../../src/features/battle/kernel/README.md), [Playgama room session](../../src/features/online/playgama-room-session.ts), [Playgama rating session](../../src/features/rating/playgama-rating-session.ts).

## Контекст

До этого среза при `host-changed`/исчезновении хоста в активном матче Playgama гости переходили в `aborted` с причиной `host_migration_unsupported`. Это было безопасно, но любой обрыв хоста убивал матч и оставлял pending-рейтинг незавершённым. В ядре уже есть детерминированный чекпоинт: `MatchKernel.exportReplay()` возвращает `{rulesetVersion, stepSeconds, config, tick, inputs}`, где `inputs[i]` — нормализованный ввод человеческих мест ровно для тика `i`, а `restoreMatchKernel(replay)` проверяет версию/шаг/длину и проигрывает входы с тика 0. Восстановление — `O(tick)` и синхронное, полного O(1)-снимка внутреннего состояния нет.

Хост и раньше рассылал только `snapshot` (10–15 Гц) и `match_end`; гости не имели ни конфига ядра, ни истории вводов и не могли восстановить состояние. Требовалось либо безопасно мигрировать активный матч, либо честно прерывать его без фейкового результата и рейтинга.

## Решение

### 1. Протокол v1 (аддитивные сообщения)

Версия конверта осталась `v: 1`, `rulesetVersion: '1'`; добавлены поле и тип сообщения:

- **`match_start.replayConfig`** (обязательное поле, host → others): канонический `MatchKernelConfig`, собранный из фактического `kernel.config`: `seed` (нормализованный `>>> 0`), числовой `matchId`, `hero`, `mode` (`duel`/`survival`), `levelId`, `humans: [{index, callsign}]`, опциональные `modifiers` (`seconds`, `limit`, `surge`). Парсер строгий: только известные поля, конечные числа, `seed` 0..2^32−1, `hero` 0..3, `humans` 1..4 с уникальными местами, `modifiers` только `seconds ∈ (0, 86400]`, `limit` — целое 1..1e6, `surge` — ровно `{interval, warning, damage, push}` с неотрицательными `warning/damage` и ограниченным `push`. `parsePlaygamaMatchStart` дополнительно сверяет `replayConfig` с `match_start`: `seed >>> 0`, режим (`duel`→`duel`, `siege`→`survival`), `levelId`, а также `humans[i].index/callsign` с местами и именами `seats[i]`. `kit/bonus/course` и любые неизвестные ключи отвергаются.
- **`replay_chunk`** (host → others): `{v, game, rulesetVersion, roomId, matchId, fromTick, toTick, changes, lastSeq}`. Семантика:
  - интервал `[fromTick, toTick)` подтверждает, что эти тики действительно просимулированы хостом; первый чанк начинается с 0, каждый следующий обязан начинаться с `toTick` предыдущего;
  - `changes: [{tick, seat, input}]` — только **изменения эффективного ввода**: `input` места `seat` действует с тика `tick` и на всех последующих тиках до следующего изменения этого места. Пустой `changes` при непустом интервале — подтверждение «тихих» тиков без ввода; полные покадровые маски не пересылаются;
  - `lastSeq: [{seat, seq}]` — последние принятые хостом `seq` по местам (кумулятивно, по возрастанию мест), чтобы новый хост продолжил проверку монотонности `seq` после миграции;
  - лимиты: `fromTick < toTick`, `toTick <= PLAYGAMA_MAX_REPLAY_TICKS = 36 000`, `toTick - fromTick <= PLAYGAMA_MAX_REPLAY_CHUNK_TICKS = 36`, `changes.length <= 144`, не более одной смены на место за тик, строгий порядок `(tick, seat)`, `SeatInput` проходит `normalizePlaygamaSeatInput` (неизвестные поля/NaN/вне диапазона отвергаются), `lastSeq` — не более 4 записей с возрастающими местами и неотрицательными `seq`.
  - Хост отправляет `replay_chunk` **перед** соответствующим `snapshot`. Чанк накапливается между снапшотами и сбрасывается при каждом `emitSnapshot` (обычно 12–18 тиков, т.е. 10–15 чанков/с); при завершении — перед финальным `snapshot`/`match_end`. В одном `advanceTicks/advanceMs` может быть несколько снапшотов; сессия чередует `replay_chunk` и `snapshot` по `toTick <= snapshot.tick`.

Гость хранит `PlaygamaReplayLog`: канонический конфиг, `tick` подтверждённых тиков, только изменения (`changes`) и ack `lastSeq` по местам. Полные покадровые `inputs` материализуются `toReplay()` только в момент миграции. `applyChunk` атомарно отвергает разрыв/дубль/обратный интервал, некорректные изменения и регресс/исчезновение ранее подтверждённого `seq`; отклонённый чанк не меняет лог. Сессия дополнительно принимает `replay_chunk` только от текущего ожидаемого хоста (по живому `port.hostId`) и только с совпадающими `roomId`/`matchId`; чужие, поддельные, устаревшие и out-of-order чанки игнорируются.

### 2. Лог хоста и `PlaygamaHostMatch`

- `PlaygamaHostMatch` обёрнут вокруг `MatchKernel`; полная история остаётся в самом ядре (`exportReplay()` делегируется ядру). Дополнительно движок держит только ограниченный буфер изменений до следующего снапшота и `previousReplayKey` по местам для дедупликации изменений.
- На каждом шаге движок сравнивает эффективный `latestInputBySeat` с предыдущим тиком; изменившиеся места попадают в `changes` с тиком, с которого они реально применены (`tickIndex` до `kernel.step`). `PlaygamaHostAdvanceBatch` получил `replayChunks`.
- `replayConfig` (getter) возвращает копию канонического конфига ядра; `exportReplay()` возвращает полный чекпоинт ядра.
- После достижения `PLAYGAMA_MAX_REPLAY_TICKS` новые чанки не формируются, но матч продолжает тикать и рассылать обычные `snapshot`. Гость в таком матче имеет лог короче последнего подтверждённого снапшота; миграция после переполнения честно падает в `replay_incomplete`.
- `advanceTicks/advanceMs`, cadence снапшотов, лимиты ввода (60/с, burst 60, монотонный `seq`), `forfeit/leave/dispose` и таймеры сохранены.

### 3. Миграция активного матча

Триггеры в `PlaygamaRoomSession`: событие `host-changed`, а также `players-changed`, если исчез/сменился `matchHostId` или порт уже сообщает локальному клиенту `isHost`. Лобби-миграция осталась прежней (новый хост, сброс ready и handshake).

**Новый хост (бывший гость).** Проверяется полнота и консистентность:

1. есть `matchStart` и `replayLog`; `replay.tick === log.tick === latestSnapshot.tick` (при отсутствии снапшотов допускается только тик 0);
2. если снапшот есть — его `matchId`, `roomId`, `mode` и `tick` совпадают с контрактом матча;
3. если в сессии задан кастомный `createKernel`, но не задан `restoreKernel`, восстановление невозможно → `aborted` с `host_migration_unsupported`;
4. `PlaygamaHostMatch` конструируется с `resume: {replay, snapshotSeq: latest.seq, lastSnapshotTick: latest.tick, confirmedSnapshot: latest.snapshot, lastAcceptedSeq: log.lastSeq()}` и теми же `matchId/roomId/mode/seats/botSeats/rating`, `seed: start.seed`, `levelId: start.levelId`, `snapshotEveryTicks: start.snapshotEveryTicks`, `hero/kernelMatchId/modifiers` из `replayConfig` (а не из локальных опций гостя), `now` сессии. По умолчанию restore — реальный `restoreMatchKernel`; для тестовых/альтернативных ядер можно передать `restoreKernel`.
5. Внутри `PlaygamaHostMatch` при `resume`: проверяются `rulesetVersion === KERNEL_RULESET_VERSION`, `stepSeconds === KERNEL_STEP_SECONDS`, `tick ≤ 36 000`, `inputs.length === tick`, строгий `replayConfig` и его точное равенство конфигу, собранному из опций матча; каждый кадр — объект с числовыми ключами только человеческих мест и валидным `SeatInput`; вызывается restore; проверяются `tick/version/stepSeconds` восстановленного ядра; если передан `confirmedSnapshot`, выполняется deep-equal сравнение `restored.snapshot()` с ним. Любое исключение/расхождение → `aborted` с `replay_incomplete`.
6. При успехе: сохраняются `matchId`, `roomId`, места, `rating` (исходная пара A/B), режим, seed, hero, modifiers; тик/время/счёт/состояние ядра те же, что в подтверждённом снапшоте. `snapshotSeq` стартует с последнего подтверждённого `seq`, поэтому следующий снапшот имеет `seq + 1`; `tick` только растёт. Последние эффективные вводы из последнего кадра replay становятся активными на первом новом тике (удержание `move/fire/...` не теряется), а `lastSeq` по местам засевается из ack, поэтому устаревшие `seq` гостей отвергаются. Новый хост запускает свой ticker; старый тикер останавливается/уничтожается.
7. Если последний подтверждённый снапшот уже `finished: true` (например, финальный `snapshot` дошёл, а `match_end` потерян), восстановленное ядро уже завершено: новый хост сразу формирует `match_end` с тем же результатом/рейтингом и рассылает его.

**Гости и старый хост.**

- Все клиенты переключают ожидаемого отправителя на живого хоста из порта (`port.hostId`); `snapshot` принимается только от него, с `seq > последнего` и `tick >= последнего`. `match_end`/`match_aborted` также только от текущего хоста. Ввод гостя по-прежнему уходит `to: 'host'`, который relay маршрутизирует новому хосту; восстановленный движок проверяет место, `SeatInput`, монотонный `seq` (с учётом ack) и token bucket.
- Если старый хост ещё присутствует в комнате (передача роли без разрыва), он останавливает тикер, отбрасывает локальный движок без рассылки фейкового `match_end`, становится ведомым с тем же `seat/perspective/rating pending` и принимает снапшоты/`match_end` нового хоста. Своего replay-лога как гость он не получал, поэтому повторно стать хостом при уходе нового хоста он уже не сможет — честный `replay_incomplete`.
- Если старый хост реально пропал (disconnect/leave), его клиент находится в `aborted` (`transport_lost`/`local_left`) и не получает `match_end`; его pending-снапшот рейтинга остаётся нетронутым до следующего запуска (существующая политика `settlePendingOnLoad` спишет ему поражение — это не фактический результат миграции, а ограничение клиентского хранения рейтинга).
- Места людей, уже отсутствовавших в комнате в момент промоушена (ушедший старый хост), запоминаются в `retiredHumanIds`: последующие `players-changed` не превращают их отсутствие в немедленный forfeit/`participant_left`; матч продолжает тикать с замороженным последним вводом этих мест. Если позже уйдёт другой присутствующий человек, действуют прежние правила (дуэль — forfeit оставшемуся, осада — `participant_left`).

### 4. Рейтинг и pending

- Миграция не меняет `matchId`, `seat`, `perspective` (A — место 0, B — место 1) и не вызывает `startMatch`/`completeMatch`/`forfeitMatch`/`settlePendingOnLoad`; pending-снапшоты на обоих клиентах остаются как были (только чтение/сравнение).
- Завершение и forfeit хоста обобщены на любую перспективу (`A` или `B`), а не только `A`: новый хост применяет к своей перспективе тот же verified `match_end.rating` (`input: {a, b, outcome}`, `proposal` из `calculateRatedMatch`). Вторая сторона получает `match_end` и применяет свою перспективу (при передаче роли старый хост остаётся в комнате; при его разрыве — не получает и не тарифицируется).
- Дельты не выдумываются: `outcome` берётся из финального счёта восстановленного ядра; `PlaygamaRatingSession` сама проверяет `verifyRatedMatchProposal`, стартовое состояние и идемпотентность по `matchId`. Ничья применяется как `applied` с нулевой дельтой, `matchesPlayed` не растёт, лидерборд `skipped`.
- Осада рейтинг не трогает: `ratingResult` остаётся `null`, у всех клиентов `storage.saveCalls === 0`, лидерборд не вызывается, даже если rating-сессии переданы.

### 5. Abort-семантика

| Ситуация | Результат |
| --- | --- |
| Нет лога/конфига, `replay.tick !== latestSnapshot.tick`, разрыв/дубль чанков, потерянные чанки, переполнение `> 36 000` тиков | `aborted`, `abortReason = 'replay_incomplete'`; `matchEnd = null`, `ratingResult = null`, pending и storage не меняются, порт отписывается |
| `restoreMatchKernel` бросил, версия/шаг не совпали, конфиг не совпал с матчем, битый кадр, восстановленный снапшот не равен подтверждённому | `aborted`, `abortReason = 'replay_incomplete'`; без `match_end`/рейтинга |
| Кастомный `createKernel` без `restoreKernel` (тестовые/альтернативные ядра) | `aborted`, `abortReason = 'host_migration_unsupported'`; поведение совместимо с прежним fallback и с `playgama-online-driver.test.ts` |
| Успешная миграция | матч продолжается с того же подтверждённого тика; `match_end` появится только при реальном завершении/forfeit |

`playgama-online-driver.ts` (чужой файл, не менялся) знает `host_migration_unsupported` и показывает для него специальный notice; новый `replay_incomplete` там попадёт в общий fallback-текст «комната закрыта». Это осознанный долг интеграции: UI-слой может добавить маппинг `replay_incomplete` отдельно.

## Объём трафика и стоимость

Замеры размера JSON на репрезентативном чанке `match-start`-подобного матча (`roomId: ROOM0001`, `matchId: pg-...`):

| Состав чанка | Размер JSON |
| --- | --- |
| Пустой интервал, только `lastSeq` | 190 Б |
| 2 изменения (по одному на место, `move/aimX/aimY/fire` и `move/aimX/aimY/shield`) | 350 Б |
| 8 изменений (2 места × 4 ввода за интервал, близко к максимуму 60 вводов/с на место) | 838 Б |

При 15 снапшотах/с это ≈2.9 КБ/с в тишине, ≈5.3 КБ/с при одном полном изменении на место за снапшот, ≈12.6 КБ/с в худшем легальном случае для дуэли (120 изменений/с суммарно) и порядка ≈24 КБ/с для 4 мест. Это не `O(tick)`-payload: каждый чанк несёт только новые изменения за последний интервал (12–18 тиков), а не всю историю. Существующие полные `snapshot` 10–15 Гц остаются без изменений и доминируют в трафике.

Память: на хосте ядро и раньше хранит `inputsLog` длины `tick`; движок добавляет лишь буфер изменений до следующего снапшота (≤ cadence). На гостях хранятся только `changes` (число принятых вводов) и ack, а не покадровые объекты; `toReplay()` создаёт временный массив длины `tick` только на новом хосте в момент миграции. Восстановление синхронное, `O(tick)`: локальный замер на машине разработки (реальное ядро, активный дуэль): 21 600 тиков ≈0.22 с, 32 400 тиков ≈0.32–0.35 с; на слабом мобильном устройстве возможна заметная пауза кадра. Предел 36 000 тиков (200 с при 180 Гц) выбран с запасом по стоимости; матчи дольше 200 с (например, полный таймер дуэли 480 с) после этого предела не мигрируют и падают в `replay_incomplete` при попытке смены хоста, но продолжают идти до конца.

## Ограничения

- Нет предсказания/дельт/rollback и O(1)-чекпоинта: миграция — это детерминированный replay с тика 0; после 36 000 тиков она недоступна.
- Состояние token-bucket (60/с) не переносится: на новом хосте корзины мест начинаются заново; монотонность `seq` переносится через `lastSeq` ack.
- Кастомные ядра должны предоставить `restoreKernel`; без него миграция честно даёт `host_migration_unsupported`.
- Старый хост при передаче роли без разрыва остаётся в комнате ведомым, но не накапливает replay-лог и не сможет снова стать хостом; его pending-рейтинг закроется только по `match_end` нового хоста (или `settlePendingOnLoad` при следующем запуске, если он пропал).
- Смешанные версии: новый `match_start` требует `replayConfig`, поэтому старый хост + новый гость не стартуют; старый гость игнорирует `replay_chunk` и не может быть повышен (нужен новый код на обоих клиентах).
- Реальный Playgama Bridge relay (лимиты размера/частоты сообщений, порядок доставки `host-changed` vs сообщений нового хоста, поведение SDK при разрывах) не проверялся; всё проверено на in-memory fake-порту. В продакшене возможна гонка событий; фильтр отправителя опирается на живой `port.hostId`, а `match_end` от нового хоста принимается и до обработки `host-changed`, если порт уже сообщает его хостом.

## Тесты и проверки

Новые/обновлённые тесты (TDD: сначала падающие, затем зелёные):

- `src/features/online/playgama-replay.test.ts` (8): строгий парсинг `replayConfig`/`modifiers`/`match_start`, валидация и отклонение битых/чужих/слишком длинных чанков, реконструкция эффективных вводов из изменений, отклонение разрывов и регресса ack без мутации, реальный `restoreMatchKernel` + идентичное продолжение ядра.
- `src/features/online/playgama-host-match.test.ts` (11): инкрементальные чанки без повторов истории, carry-forward и mid-cadence ввод, реальный restore с равным состоянием/тиком/снапшотом и монотонным `seq`, проверка подтверждённого снапшота/конфига/ack/лимитов и необходимости restore-hook, остановка чанков после 36 000 тиков при продолжающемся матче.
- `src/features/online/playgama-room-session.test.ts` (31): миграция после `leave`/disconnect; перевод роли с обоими рейтингами (реальное ядро — ничья 0:0, ненулевая проверка — scripted restore); решительная победа B ±16 для обеих перспектив; forfeit нового хоста (B) с победой старого (A); осада 3 людей с вводом оставшегося гостя и без рейтинга; fallback `host_migration_unsupported`; отсутствующие/повреждённые чанки → `replay_incomplete` без рейтинга; forged/out-of-order/чужая комната; таймеры (старый остановлен, новый запущен, dispose чистит); восстановление потерянного `match_end` по финальному снапшоту; переполнение лога; лобби-миграция без изменений.
- `playgama-room-session.test.ts` также обновлены прежние ожидания abort для активной миграции (теперь успешная миграция) и cleanup-тест (гость становится хостом, затем dispose).

Выполненные проверки на момент отчёта:

- `npx vitest run src/features/online src/platform/playgama/multiplayer-adapter.test.ts` — 14 файлов, 423 теста, все зелёные.
- `npx tsc --noEmit` — без ошибок.
- `npx eslint <7 изменённых/новых playgama-*.ts> --max-warnings=0` — без ошибок; `npx prettier --check` по ним же — clean.
- `npm run arch:check` — 0 нарушений (266 модулей, 1056 зависимостей).
- `npm run build:playgama` — собран `dist/playgama` (preview без `PLAYGAMA_SAAS_PUBLIC_TOKEN`, SaaS отключён; предупреждение о размере чанка >700 kB — существовавшее).
- `npm run build` — собран `dist/web` без ошибок.
- Полный `npx vitest run` — 93 файла, 1667 тестов, все зелёные (включая `src/app/playgama-online-driver.test.ts`, где кастомный scripted-kernel без `restoreKernel` по-прежнему даёт ожидаемый fallback `host_migration_unsupported`).

## Изменённые файлы (только зона ответственности)

- `src/features/online/playgama-room-protocol.ts`
- `src/features/online/playgama-replay.ts` (новый)
- `src/features/online/playgama-host-match.ts`
- `src/features/online/playgama-room-session.ts`
- `src/features/online/playgama-replay.test.ts` (новый)
- `src/features/online/playgama-host-match.test.ts`
- `src/features/online/playgama-room-session.test.ts`
- `docs/adr/0016-playgama-host-migration-replay.md` (этот документ)

`src/platform/playgama/multiplayer-adapter.ts`, `src/app/**`, `src/ui/**`, `server/**`, `package.json`, арт/каталог и чужие незакоммиченные изменения не трогались; `git commit/reset/stash` не выполнялись.
