# ADR 0021 — Компактные delta-снимки для собственного WebSocket-сервера

- **Статус:** реализовано. Дополняет ADR 0006 (авторитетный серверный матч) и ADR 0008 (resume).
- **Дата:** 29.12.2026.
- **База:** HEAD `a43e407`; предыдущий срез интерполяции презентации `c4f25ed` закоммичен.
- **Область:** `src/features/online/snapshot-delta.ts` (новый pure-кодек), `src/features/online/protocol.ts`, `server/src/realtime/protocol.ts`, `server/src/realtime/gateway.ts`, `server/src/main.ts`, `src/features/online/online-match-client.ts`, тесты и `server/README.md`. UI/app, Playgama-протокол и runtime, rating/auth, Android и внешние файлы не изменялись. Коммиты не создавались.

## Контекст

Сервер отправляет полный `KernelSnapshot` каждые 12 тиков (15 Гц). На осаде это ~6–7 КБ JSON на кадр, на дуэли — ~2–3 КБ; статичные поля (состав, команды, оружие, ammo/reserve, конфигурация) дублируются 15 раз в секунду. Полный снимок остаётся авторитетным контрактом, а `OnlineMatchPlayback`/интерполяция уже работают поверх `SnapshotMessage`. Нужно сократить трафик без изменения правил ядра, частоты, содержимого восстановленного снимка и без поломки старых клиентов/серверов.

## Решение

### 1. Pure-кодек `snapshot-delta.ts`

Экспорт: `createSnapshotDelta(base, next): SnapshotDelta`, `applySnapshotDelta(base, delta): KernelSnapshot | null`, `validateSnapshotDelta(value): SnapshotDelta | null`, типы `SnapshotDelta`/`SnapshotPatchValue`, лимиты и константы формата.

Формат версии 1 — JSON-объект:

- `{"v":1,"kind":"patch","patch":{...}}` — патч относительно `base`;
- `{"v":1,"kind":"full","snapshot":{...}}` — fallback полного снимка для несовместимой/небезопасной структуры. Шлюз при `kind:"full"` отправляет обычный `snapshot`, а не дельту;
- неизменённый снимок → `{"v":1,"kind":"patch","patch":{}}`.

Внутри `patch`:

- **Объекты:** разреженный diff только изменённых ключей. Новые ключи содержат готовое значение; удалённые перечисляются в `"$d":["key",...]`. Если объект стал примитивом/массивом или наоборот — узел заменяется целиком.
- **Массивы:** узел `{"$a": {...}}`.
  - **Индексный режим** (примитивы, снаряды без id, базы/ящики и т.п.): `"u":{"<index>":patch}` — изменения существующих индексов; `"a":[...]` — литералы добавленных в хвост элементов; `"n":<newLength>` — усечение длины (`a` и `n` взаимоисключающие). Смена длины/порядка обрабатывается сравнением по индексам.
  - **Keyed режим** для массивов объектов со стабильным уникальным полем: `fighters.index`, `devices.owner`, `statuses.effect`, `control.points.id`. Поля: `"k":"index"|"owner"|"effect"|"id"`, `"u":{"<key>":patch|literal}` (для новых ключей — литерал), `"d":[...]` удалённые ключи, `"o":[...]` итоговый порядок ключей только если он не получается из порядка baseline с удалениями и добавлениями. Если стабильного уникального ключа нет/он невалиден — автоматически используется индексный режим.
- **Примитивы/строки/булевы/null:** новое значение целиком только при изменении.
- **Безопасность:** узлы `$` зарезервированы (`$a`, `$d`); `__proto__`, `constructor`, `prototype` запрещены на любом уровне. `validateSnapshotDelta` проверяет форму, конечность чисел, канонические индексы, диапазоны длин, отсутствие неизвестных control-полей, лимиты: глубина 48, 20 000 узлов, длина массива 4096, строки 65 536. `applySnapshotDelta` клонирует результат, не мутирует `base`/`delta`, при ошибке возвращает `null`. После применения клиент дополнительно прогоняет результат через `readKernelSnapshot` из протокола.
- **Сложность:** diff/apply/validate — O(размер затронутых данных) за кадр; история не накапливается. 1200 последовательных шагов create→JSON round-trip→apply проверяются тестом без роста времени последней батчи относительно первой.

### 2. Протокол и совместимость

`MATCH_PROTOCOL_VERSION` остаётся `1`: изменение аддитивное.

- Новое серверное сообщение:
  ```json
  {
    "type": "snapshot_delta",
    "protocolVersion": 1,
    "roomId": "room-...",
    "matchId": "match-...",
    "baseSeq": 1,
    "seq": 2,
    "tick": 24,
    "serverTimeMs": 133,
    "patch": { "v": 1, "kind": "patch", "patch": { "...": "..." } }
  }
  ```
  Требуется `baseSeq >= 1`, `seq > baseSeq`, валидный `patch`; иначе декодер возвращает `invalid_snapshot_delta`.
- Полный `snapshot` остаётся keyframe-сообщением без изменений.
- **Capability negotiation без поломки старых сторон:** при `snapshotDelta: true` новые `welcome` и `match_resumed` содержат дополнительное поле `"snapshotDelta": true`. Старый клиент игнорирует лишнее поле (его декодер выбирает известные поля) и никогда не просит дельты, поэтому продолжает получать полные `snapshot`. Новый клиент, увидев флаг, отправляет точное клиентское сообщение `{"type":"enable_snapshot_delta"}`; только после него сервер включает дельты для этого соединения. Старый сервер флаг не присылает — новый клиент молчит и работает по полному пути. Отдельного ACK нет; повторный `enable_snapshot_delta` идемпотентен.
- В `welcome`/`match_resumed` без флага поле отсутствует; декодеры корневого протокола принимают только булево `true`.

### 3. Сервер (`gateway.ts`, `main.ts`)

- `RealtimeGatewayOptions.snapshotDelta?: boolean` — по умолчанию `false` (legacy/full-режим для прямых вызовов и прежних тестов); **`server/src/main.ts` передаёт `snapshotDelta: true`** в production-пути. `snapshotKeyframeEvery?: number` — положительное целое, по умолчанию `15` снимков (~1 с при 15 Гц).
- Состояние соединения: `snapshotDeltaEnabled`, `snapshotBaselineSeq`, `snapshotBaselineSnapshot`. Включение возможно только после опроса; baseline сбрасывается при подключении, opt-in, resume и завершении комнаты.
- На каждый подтверждённый серверный снимок:
  - не включённому соединению всегда отправляется полный `snapshot`;
  - включённому — full, если это keyframe (`(seq - 1) % snapshotKeyframeEvery === 0`, то есть seq 1, 16, 31, …), либо нет baseline с `seq === snapshot.seq - 1`, либо `createSnapshotDelta` вернул `full`. Иначе отправляется `snapshot_delta` с `baseSeq = baselineSeq`.
  - После отправки baseline соединения обновляется на текущий снимок. Обычно baseline у всех включённых соединений совпадает, но хранение по соединению корректно обрабатывает join/opt-in/resume в разные моменты.
- `match_resumed` всегда несёт полный `snapshot`. Новое соединение после resume получает `snapshotDelta: true` (если опция включена), но до `enable_snapshot_delta` и первого регулярного полного снимка дельты ему не отправляются. `match_end.finalSnapshot` и рейтинг не меняются.

### 4. Клиент (`OnlineMatchClient`)

- После `welcome`/`match_resumed` с `snapshotDelta: true` отправляет `enable_snapshot_delta`; ошибка/недоступность отправки не фатальна — полный путь продолжает работать.
- Полный `snapshot` проходит прежнюю проверку монотонности и становится новым baseline (`deltaBaselineReady = true`).
- `snapshot_delta`: проверяются авторизация, активный матч, `roomId`/`matchId`, монотонность `seq`/`tick`, `previous !== null`, `deltaBaselineReady`, `previous.seq === message.baseSeq`. Патч применяется к `previous.snapshot`, результат валидируется `readKernelSnapshot` и упаковывается в обычный `SnapshotMessage` (`type:'snapshot'`) с новыми `seq/tick/serverTimeMs`. Поэтому hooks, `OnlineMatchPlayback` и интерполяция не меняются.
- Если baseline отсутствует/не совпал, патч битый/небезопасный/не применяется или даёт невалидный `KernelSnapshot`, дельта **игнорируется без падения сессии**; сохраняется последний подтверждённый снимок, клиент ждёт следующий full/keyframe. Структурно повреждённый `snapshot_delta` даёт код декодера `invalid_snapshot_delta`, который клиент также игнорирует (в отличие от прочих ошибок протокола).
- `match_resumed` сбрасывает `deltaBaselineReady=false`: даже дельта с `baseSeq`, совпадающим с синтетическим seq resumed-снимка, не применяется, пока не придёт регулярный полный keyframe. `match_start`, `match_end`, `match_aborted`, `room_left` и новые матчи также сбрасывают baseline-флаг; reconnecting сохраняет последний подтверждённый снимок.

### 5. Измерения

Замер выполнен тестом `snapshot-delta.test.ts` на реальных `KernelSnapshot` из `createMatchKernel` (60 последовательных снимков на режим, 15 Гц, тики 24…732, реалистичные входы: движение, прицел, огонь, прыжок/джет, deploy, wrist, reload; для осады — 8 бойцов). Считались полные UTF-8 байты JSON-сообщений с одинаковыми `roomId`/`matchId`/метаданными; при 4 keyframe из 60 (seq 16, 31, 46, 61) для keyframe учитывался полный `snapshot`, для остальных 56 — `snapshot_delta`. Это сырой JSON без gzip/permessage-deflate.

| Режим | Full avg / peak | Delta-only avg / peak (56 кадров) | Фактический wire avg / peak (60 кадров, с keyframe) | Экономия |
| --- | --- | --- | --- | --- |
| Дуэль | 2968 B / 3500 B | 1572 B / 1967 B | 1663 B / 3062 B | **44.0%** |
| Осада | 7645 B / 7979 B | 3269 B / 3662 B | 3555 B / 7647 B | **53.5%** |

Пик фактического wire-трафика включает полный keyframe (например, 3062 B на дуэли при пике full-снимка 3500 B на другом кадре; на осаде 7647 B при пике 7979 B). Значения измерены в тесте, а не оценены вручную.

## Проверки

- `npx vitest run src/features/online src/platform/online`: **16 файлов, 440/440 passed** (включая новые `snapshot-delta.test.ts` 9, `protocol-delta.test.ts` 4, +3 `online-match-client.test.ts`, +1 `online-match-client-resume.test.ts`).
- `npm --prefix server run check`: typecheck + ESLint + Prettier + **494/494 passed в 24 файлах** (включая 3 новых gateway-теста и реальный `OnlineMatchClient` delta integration).
- Полный root `npx vitest run`: **117 файлов, 1835/1835 passed**.
- `npx tsc --noEmit` — чисто; ESLint и Prettier owned-файлов — чисто; `npm run arch:check` — 305 модулей, 1215 зависимостей, 0 нарушений.
- `npm run build`, `npm run build:playgama` (preview без SaaS token), `npm run build:vk`, `npm run build:android` — успешно (только штатные предупреждения Vite о размере чанка >700 kB). В `server/package.json` отдельного `build`-скрипта нет; сервер проверен `typecheck` и тестами.
- При параллельном полном прогоне root+server один раз наблюдался таймаут существующего heartbeat-теста `gateway.test.ts` под нагрузкой; повторный отдельный `npm --prefix server run check` — 494/494 passed.

## Ограничения

- Дельта-снимки работают только в собственном WebSocket-контуре web/VK; Playgama-хост/SDK-снапшоты не изменялись.
- Нет бинарного кодека, gzip/permessage-deflate, дельт относительно подтверждённого клиентом ACK или отдельных interest-дельт на клиента; сервер считает патч на каждое включённое соединение от его baseline.
- Восстановление после пропущенной/битой дельты — ожидание следующего полного keyframe (не более ~1 с при 15 Гц и N=15); отдельного `resync_request` нет.
- Для снарядов без стабильного id используется индексный diff; при сдвиге массива он может быть менее компактным, чем keyed diff, но остаётся корректным.
- Нет предсказания/реконсиляции, это только транспортное сжатие подтверждённых серверных снимков; интерполяция презентации остаётся отдельным слоем.
