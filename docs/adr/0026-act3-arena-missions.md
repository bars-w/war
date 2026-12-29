# ADR 0026 — Миссии 7–8: финал Акта II на `foundry` и открытие Акта III на `reactor`

- **Статус:** реализовано в границах `src/features/campaign/**`, `src/ui/hangar/campaign-ui.ts`, `src/i18n/**` и campaign-тестов. Это сфокусированный контентный срез: **8 миссий, 3 акта**, план G3 (14 миссий / 3 акта / 3 арены / 4 босса) не завершён.
- **Дата:** 29.12.2026.
- **База:** HEAD `52df1f0` (модель актов `1|2`, 6 миссий, арены `ridge/foundry/reactor` уже в main). Коммиты/reset/stash не выполнялись; арены, ядро, AI, внешние UI/меню/HUD/main/package/server/AUTOPILOT не затрагивались.
- **Связанные документы:** [ADR 0018](0018-i18n-online-foundation.md), [ADR 0020](0020-i18n-campaign-meta.md), [ADR 0023](0023-second-arena.md), [ADR 0024](0024-third-arena.md).

## Контекст

После предыдущего среза было 6 миссий (Акт I — 4 миссии на `ridge`; Акт II — `iron-tide` и `broken-signal` на `ridge`) и три арены (`ridge`, `foundry` шириной 5040, `reactor` шириной 4480). Новый срез добавляет две миссии с реально различными аренами, режимами/правилами и сюжетным продолжением: foundry закрывает Акт II, reactor открывает Акт III.

## Решение

### 1. `white-heat` — миссия 7, Акт II, `foundry`

- **id:** `white-heat`; **название:** «Белое каление» / “White Heat”; **индекс:** 7; **act:** 2; **арена:** `foundry`; **режим:** `domination`; **сложность:** 1 («Тяжёлая»/“Hard”).
- **Правила:** `{ seconds: 300, limit: 240, surge: { interval: 20, warning: 2.4, damage: 22, push: 200 } }`.
  - Это не `first-watch` (domination, `ridge`, 360с/300, без surge, difficulty 0): короче таймер (300с), ниже лимит (240), добавлен тепловой сброс каждые 20с с предупреждением 2.4с, урон 22, толчок 200; другая геометрия — широкий литейный двор с M-мезаниной и тремя узлами `A/B/C` в точках `x=1730/2520/3310` (y `682/842/682`).
  - Difficulty 1 задан и отображается; в движке масштабирование difficulty реально влияет только на survival-волны, поэтому сложность white-heat обеспечивается правилами, surge и геометрией. Это явно оговорено, не выдаётся за скрытое усиление ботов.
- **Сюжет:** второй передатчик ведёт в литейный двор, где Восс переплавляет ядра данных в броню для нового «Колосса»; нужно занять три узла на мезанине и остудить котлы.
- **Контент:** 3 opening-слайда (backdrops `rooms` → `station` с hero 2 → `ridge`); 4 урока: `floor` (`moved`, 160), `zone` (`captures`, 1), `hold` (`in-point`), `heat` (`ability`); 4 радио: `welcome` (`elapsed`, 1с, Риф), `first-point` (`captures`, 1, Риф), `heat` (`score-ratio`, 0.45, Риф), `final` (`score-ratio`, 0.8, Риф); victory/defeat debrief.
- **Играбельность:** `createMatchKernel`/`createMatch` на `foundry` создают domination с тремя точками `A/B/C` и surge-состоянием; лимит 240 за 300с = 0.8 очка/с, тогда как суммарный доход трёх узлов на foundry равен 4 очка/с (запас более чем достаточный, surge лишь заставляет прерываться на уклонение). В контролируемой реальной симуляции игрок в зоне A захватывает узел (`captures ≥ 1`, `score[0] > 0`, `zone.owner === 0`). Все условия уроков/радио (`moved`, `captures`, `in-point`, `ability`, `score-ratio`, `elapsed`) достижимы в domination и пройдены последовательно через `CampaignDirector`.

### 2. `reactor-loop` — миссия 8, Акт III, `reactor`

- **id:** `reactor-loop`; **название:** «Реакторный контур» / “Reactor Loop”; **индекс:** 8; **act:** 3 (открытие Акта III); **арена:** `reactor`; **режим:** `survival`; **сложность:** 2 («Кошмар»/“Nightmare”).
- **Правила:** `{ seconds: 540, surge: { interval: 18, warning: 2.2, damage: 24, push: 240 } }`.
  - В отличие от `colossus` (survival, `ridge`, 480с, difficulty 0, 5 восстановлений, без surge) и `broken-signal` (survival, `ridge`, 420с, difficulty 1, 3 восстановления, без surge): сложность 2 даёт **1 восстановление**, усиленных врагов (hp/shield ×1.22, power ×1.23, botLevel 20) и босса-волну 5; таймер увеличен до 540с (9 минут) для компенсации усиления; добавлены перегрузки контура каждые 18с (урон 24, толчок 240). Арена `reactor` компактнее (4480) с выпуклой короной, боковыми карманами и кольцами.
  - `limit` не задаётся: survival использует волны/босса, а не score-limit.
- **Сюжет:** Восс загрузил украденные данные в реакторный контур и запустил загрузку ядра нового «Колосса» на выпуклой короне; отряд держит оборону пять волн, переживает перегрузки и уничтожает ядро. Debrief открывает арку того, что находится под станцией.
- **Контент:** 3 opening-слайда (`station` → `rooms` с hero 3 → `ridge`); 5 уроков: `crown` (`moved`, 120), `suppress` (`shots`, 1), `pulse` (`ability`), `overload` (`wave`, 3), `heart` (`boss-down`); 4 радио: `welcome` (`elapsed`, 1с, Риф), `second-wave` (`wave`, 2, Восс), `third-wave` (`wave`, 3, Риф), `last-wave` (`wave`, 5, Риф); victory/defeat debrief.
- **Играбельность:** `createMatchKernel`/`createMatch` на `reactor` создают survival с `round.difficulty === 2`, `revives === 1`, `round.siege === true`, surge-состоянием и 8 бойцами; симуляция остаётся конечной/без NaN на 360 тиках; `boss-down` достижим, так как волна 5 survival реально содержит босса (`configureRobot` для слота 7 → `robot === 'boss'`). В контролируемой симуляции зачистка первой волны переводит `round.index` на 2 и начисляет `score[0] ≥ 1`. Все условия уроков/радио достижимы и пройдены через `CampaignDirector`.

### 3. Модель, прогресс и UI

- `CampaignMissionId` дополнен `'white-heat' | 'reactor-loop'`; `CampaignAct = 1 | 2 | 3`; `MISSION_SEEDS` дополнены двумя записями (`act: 2` для white-heat, `act: 3` для reactor-loop). Первые 6 миссий, их тексты, режимы, правила, условия и ассеты не изменялись (RU SHA-снапшоты всех 8 миссий закреплены; старые 6 совпадают с прежними значениями из предыдущего среза).
- `campaignOrder`/`sanitizeCampaign`/`nextCampaignMission`/`completeCampaignMission`/`campaignComplete`/`campaignProgressLabel` работают с 8 миссиями; формат профиля не менялся, старые сохранения (включая завершённые 4/6 миссий) валидны и продолжаются со следующей миссии. Сцены `white-heat:intro`/`reactor-loop:intro` принимаются санитайзером.
- Прогресс-лейблы: RU `Акт III · Смена 08 / 08`, EN `ACT III · Shift 08 / 08` (для миссий 7/8 — `Акт II · Смена 07 / 08`, `Акт III · Смена 08 / 08`); roman numeral вычисляется для I/II/III в `campaign.ts` и `campaign-ui.ts`.
- UI: лончер, aria, заголовки сцены/брифинга/дебрифинга, kicker брифинга показывают «Акт II»/«Акт III» и `NN / 08`; архив показывает 8 карточек, kicker `ОПЕРАЦИЯ «ВАХТА» · АКТЫ I–III · ИТОГИ` / `OPERATION WATCH · ACTS I–III · RESULTS`, lead об всех трёх актах, карточки `Акт II · СМЕНА 07 · Захват` и `Акт III · СМЕНА 08 · Осада`; `data-act` отражает 1/2/3. Все прежние id/классы/data-атрибуты сохранены.

### 4. i18n

- В **базовый** `src/i18n/catalog.ts` добавлено **75 новых ключей** (RU+EN): `campaign.mission.white-heat.*` — 36, `campaign.mission.reactor-loop.*` — 39. Новых UI-ключей не потребовалось: `campaign.act.label` уже параметризован `{roman}`, прогресс/модалки/архив используют его.
- Обновлены значения 2 существующих ключей: `campaign.archive.kicker` (АКТЫ I–III), `campaign.archive.lead` (три акта).
- Состояние каталога в рабочем дереве: **618 ключей** в RU (и столько же EN) в базовом каталоге, включая **16 чужих незакоммиченных `a11y.*` ключей** (они не изменялись и не затирались); наших ключей в базовом каталоге — 602, из них `campaign.*` — 301 (262 ключа контента миссий + 38 UI-строк + `campaign.act.label`). С overlay-каталогами всего 686 ключей на локаль. EN без кириллицы, плейсхолдеры согласованы, дублей нет; AST-тест покрытия и отсутствия русских литералов вне каталога проходит.
- **Строки этого среза для отдельного коммита:** все `campaign.mission.white-heat.*`, все `campaign.mission.reactor-loop.*`, обновлённые значения `campaign.archive.kicker` и `campaign.archive.lead` в `src/i18n/catalog.ts`; изменения в `src/i18n/catalog.test.ts` (required keys) и `src/features/campaign/**`, `src/ui/hangar/campaign-ui.ts`, `src/ui/hangar/campaign-ui.i18n.test.ts`, `tests/e2e/campaign.spec.ts`. Чужие `a11y.*` ключи и правки в тех же файлах не мои.

## Тесты и проверки

- Новый `src/features/campaign/campaign.act3.test.ts` (3 теста): конфигурация/правила/достижимость/контролируемая симуляция white-heat и reactor-loop, сравнение сложности survival 5/3/1, `boss-down` на 5-й волне, EN-контент.
- Обновлены `campaign.test.ts` (8 миссий, 3 акта, порядок, санитизация, сохранения), `campaign.i18n.test.ts` (SHA-256 RU-снапшоты всех 8 миссий; EN 8 миссий без кириллицы; прогресс/локаль), `campaign-ui.i18n.test.ts` (обновлены 8 миссий/акты + новый тест foundry/Act III экранов RU/EN), `i18n/catalog.test.ts` (required keys новых миссий), `tests/e2e/campaign.spec.ts` (8 миссий/архив).
- Scoped (`src/features/campaign`, `src/i18n`, `src/ui/hangar/campaign-ui.i18n.test.ts`): 10 файлов, 63 теста passed.
- Full `npx vitest run`: **134 файла, 1935/1935 passed**.
- `npx tsc --noEmit` — чисто; `eslint --max-warnings=0` и `prettier --check` по owned-файлам — чисто.
- `npm run arch:check` — 323 модуля, 1283 зависимости, нарушений нет.
- `npm run build`, `build:playgama` (preview без токена), `build:vk`, `build:android` — успешно; ключи и RU/EN-значения новых миссий (`campaign.mission.white-heat.title`, `campaign.mission.reactor-loop.title`, `White Heat`, `Reactor Loop`, `Белое каление`, `Реакторный контур`) присутствуют во всех четырёх `dist/*/assets/index-*.js`; `platform-build` тесты — 30/30.
- Playwright `tests/e2e/campaign.spec.ts` (chromium, свежий `dist/web`): **8/8 passed**.

## Что осталось до G3

- Сейчас **8 миссий, 3 акта, 3 арены** (`ridge/foundry/reactor`), **1 тип босса** («Колосс», используется в colossus/broken-signal/reactor-loop). До цели 14 миссий / 3 акта / 3 босса осталось: **6 миссий** (наполнить Акт III), **2 новых типа боссов** с механиками/условиями (и, при необходимости, отдельные арены/сцены под них). План G3 не завершён.
