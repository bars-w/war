# ADR 0027 — Миссии 9–10 Акта III: `casting-cores` на `foundry` и `core-echo` на `reactor`

- **Статус:** реализовано в границах `src/features/campaign/**`, `src/ui/hangar/campaign-ui.ts`, `src/i18n/**` и campaign-тестов. Сфокусированный контентный срез: кампания доведена до **10 миссий / 3 актов / 3 арен**; план G3 (14 миссий / 3 акта / 3 босса) не завершён.
- **Дата:** 29.12.2026.
- **База:** HEAD `ff59b9b` (8 миссий, Акт III открыт `reactor-loop`). Коммиты/reset/stash не выполнялись; арены, ядро, AI/боссы другого субагента, внешние UI/меню/HUD/main/server/package/AUTOPILOT не затрагивались.
- **Связанные документы:** [ADR 0020](0020-i18n-campaign-meta.md), [ADR 0023](0023-second-arena.md), [ADR 0024](0024-third-arena.md), [ADR 0026](0026-act3-arena-missions.md).

## Решение

### 1. `casting-cores` — миссия 9, Акт III, `foundry` / `crystal`

- **id:** `casting-cores`; **название:** «Литейные ядра» / “Casting Cores”; **индекс:** 9; **act:** 3; **арена:** `foundry` (ширина 5040); **режим:** `crystal`; **сложность:** 2 («Кошмар»/“Nightmare”).
- **Правила:** `{ seconds: 360, limit: 45, surge: { interval: 15, warning: 2.1, damage: 26, push: 220 } }`.
  - Новая для foundry сочетание режима и правил: ранее foundry использовался только в `white-heat` (`domination`, 300с/240, surge 20/2.4/22/200). От `quiet-hour` (`crystal`, `ridge`, 420с/60, difficulty 0, без surge) отличается ареной, более коротким таймером 360с, меньшим лимитом 45, difficulty 2 и тепловым сбросом каждые 15с (урон 26, толчок 220). Difficulty в движке масштабирует только survival-волны, поэтому сложность здесь задаётся правилами/surge/широкой геометрией; в отчёте это оговорено.
- **Сюжет:** под литейным мостом остывают ядра данных, залитые Воссом в формы; они резонируют с реакторным контуром. Отряд собирает уцелевшие ядра на синюю базу, пока перегрев не уничтожил двор.
- **Контент:** 3 opening-слайда (`rooms` → `station` hero 1 → `ridge`); 4 урока: `floor` (`moved`, 160), `crate` (`shots`, 1), `deliver` (`score-ratio`, 0.05), `heat` (`ability`); 4 радио: `welcome` (`elapsed`, 1с), `first-core` (`score-ratio`, 0.18), `half` (`score-ratio`, 0.5), `almost` (`score-ratio`, 0.85); victory/defeat debrief.
- **Играбельность:** `createMatchKernel`/`createMatch` на foundry создают `crystal` с тремя ящиками в x=`1730/2520/3310` (значения `3/10/3`), синей/красной базами x=`250/4790`, лимитом 45 и surge. Цель 45 очков за 360с = 0.125 очка/с — мягче, чем у `quiet-hour` (60/420 ≈ 0.143), с запасом на возросшую ширину и сбросы. В контролируемой реальной симуляции через настоящий `strikeCrate` разбивается ящик, выпавшее ядро подбирается и доставляется на синюю базу: `score[0] ≥ 3`, `p.delivered ≥ 3`. Все условия уроков/радио (`moved`, `shots`, `ability`, `score-ratio`, `elapsed`) достижимы в crystal и последовательно пройдены через `CampaignDirector`.

### 2. `core-echo` — миссия 10, Акт III, `reactor` / `artifact`

- **id:** `core-echo`; **название:** «Эхо ядра» / “Core Echo”; **индекс:** 10; **act:** 3; **арена:** `reactor` (ширина 4480); **режим:** `artifact`; **сложность:** 2 («Кошмар»/“Nightmare”).
- **Правила:** `{ seconds: 300, limit: 32, surge: { interval: 14, warning: 2, damage: 28, push: 260 } }`.
  - Новое сочетание для reactor (ранее только `survival` в `reactor-loop`). От артефактных миссий на ridge отличается ареной и параметрами: `breach` 480с/40/surge 16с, `iron-tide` 360с/45/surge 12с; здесь 300с/32/surge 14с с уроном 28 и толчком 260.
- **Сюжет:** ядра указали на реакторный контур, но Восс подключил эхо-ядро к выпуклой короне как ретранслятор сигнала вниз, под станцию. Отряд удерживает эхо на себе, настраивая контур и пытаясь заглушить передатчик.
- **Контент:** 3 opening-слайда (`station` → `rooms` hero 2 → `ridge`); 4 урока: `crown` (`moved`, 160), `echo` (`score-ratio`, 0.07), `pulse` (`ability`), `hold` (`score-ratio`, 0.85); 4 радио: `welcome` (`elapsed`, 1с), `first-pulse` (`score-ratio`, 0.22), `pressure` (`score-ratio`, 0.55), `final` (`score-ratio`, 0.85); debrief.
- **Играбельность:** kernel/legacy-матч на reactor создают `artifact` с пулом ящиков 0, одной реликвией, базами x=`250/4230`, лимитом 32 и surge. 32 очка × 6с = 192с удержания из 300с (64% времени) — достижимо с запасом 108с на потери/перемещения и уклонение от сбросов. В контролируемой реальной симуляции реликвия подбирается на короне и удерживается: `carrier === p`, `objective.time[0] ≥ 6`, `score[0] ≥ 1`. Условия уроков/радио (`moved`, `ability`, `score-ratio`, `elapsed`) достижимы и пройдены через `CampaignDirector`. `boss-down` не используется.

### 3. Модель, прогресс, UI

- `CampaignMissionId` дополнен `'casting-cores' | 'core-echo'`; `MISSION_SEEDS` дополнены двумя записями `act: 3`, индексы 9 и 10. Первые 8 миссий (их тексты, режимы, правила, условия, ассеты) не менялись; RU SHA-256 снапшоты всех 10 миссий закреплены в тесте, старые 8 совпадают с прежними.
- `campaignOrder`/`sanitizeCampaign`/`nextCampaignMission`/`completeCampaignMission`/`campaignComplete`/`campaignProgressLabel` работают с 10 миссиями; формат профиля не менялся, старые сохранения валидны и продолжаются со следующей миссии. Сцены `casting-cores:intro`/`core-echo:intro` принимаются санитайзером.
- UI автоматически использует длину списка миссий: прогресс/заголовки показывают `NN / 10`, `Акт III · Смена 09 / 10` → `Акт III · Смена 10 / 10` (EN `ACT III · Shift 09 / 10` → `10 / 10`), архив — 10 карточек, карточки `Акт III · СМЕНА 09 · Сбор ресурсов` / `Акт III · СМЕНА 10 · Артефакт` (EN `Resource Run` / `Artifact`). `data-act="3"` сохраняется. Тексты `campaign.archive.kicker` (`АКТЫ I–III`) и `campaign.archive.lead` (три акта) уже были актуальны и не менялись; ключей с зашитым `/ 08` в каталоге не было.

### 4. i18n

- В **базовый** `src/i18n/catalog.ts` добавлено **72 новых ключа** (RU+EN): `campaign.mission.casting-cores.*` — **36**, `campaign.mission.core-echo.*` — **36**. Новых UI-ключей и изменений существующих значений не потребовалось.
- Состояние каталога в рабочем дереве: на момент замера — **784 ключа** в RU (и столько же EN) в базовом каталоге, к концу среза другие агенты добавили ещё 8 чужих ключей (итого 792); среди них **40 чужих незакоммиченных ключей `a11y.*`/`settings.a11y.*`**, а также `audio.*`/`keybinds.*`/`settings.*` — они не изменялись и не затирались. Наш namespace `campaign.*` — **373** ключа (334 контента миссий + 38 UI + `campaign.act.label`), из них 72 добавлены в этом срезе. С overlay-каталогами на момент замера было 852 ключа на локаль (+8 чужих позже). EN без кириллицы, плейсхолдеры согласованы, дублей нет.
- **Строки этого среза для отдельного коммита:** все `campaign.mission.casting-cores.*` и `campaign.mission.core-echo.*` в `src/i18n/catalog.ts`; в `src/i18n/catalog.test.ts` — только добавленные required keys/EN-проверки новых миссий. Чужие `a11y.*`/`settings.a11y.*` и их правки не мои.

## Тесты и проверки

- Новый `src/features/campaign/campaign.act3b.test.ts` (3 теста): foundry crystal (конфиг kernel/legacy, координаты ящиков/баз, контролируемая доставка реальным `strikeCrate`, достижимость условий, уроки), reactor artifact (конфиг, лимит 32 за 300с, контролируемый подхват/удержание, условия, уроки), уникальность пар арена/режим и полный EN-контент.
- Обновлены `campaign.test.ts`, `campaign.i18n.test.ts`, `campaign-ui.i18n.test.ts` (10 миссий, 4 UI-теста + новый тест экранов 9/10 RU/EN), `i18n/catalog.test.ts`, `tests/e2e/campaign.spec.ts` (10 миссий/10 карточек архива).
- Scoped (`src/features/campaign`, `src/i18n`, `src/ui/hangar/campaign-ui.i18n.test.ts`): **11 файлов, 67/67 passed**.
- Full `npx vitest run`: первый прогон — **139/141 файлов, 1980/1982 passed** (два внешних тяжёлых теста `tests/game.test.ts` и `tests/v4.test.ts` упали по таймауту 30с под нагрузкой; отдельным запуском оба прошли — 17/17). Повторные полные прогоны под параллельной активностью других агентов давали по одному внешнему падению: transient-рассинхрон `catalog.test` с чужими `audio.*` ключами (после стабилизации `catalog.test` прошёл 7/7) и transient-отсутствие dist-артефакта в `platform/android/platform-build.test` (отдельно прошёл 12/12 вместе с `game`/`v4` — 29/29). Наши scoped-тесты зелёные во всех прогонах; чужие файлы не исправлялись.
- `npx tsc --noEmit` — чисто; `eslint --max-warnings=0` и `prettier --check` по owned-файлам — чисто.
- `npm run arch:check` — 334 модуля, 1319 зависимостей, нарушений нет.
- `npm run build`, `build:playgama` (preview без токена), `build:vk`, `build:android` — успешно. Ключи и RU/EN-значения новых миссий (`campaign.mission.casting-cores.title`, `campaign.mission.core-echo.title`, `Casting Cores`, `Core Echo`, `Литейные ядра`, `Эхо ядра`) присутствуют во всех четырёх `dist/*/assets/index-*.js`; `platform-build` тесты — 30/30.
- Playwright `tests/e2e/campaign.spec.ts` (chromium, свежий `dist/web`): **8/8 passed** (включая архив с 10 миссиями/Акт III).

## Что осталось до G3

- Сейчас **10 миссий, 3 акта, 3 арены** (`ridge/foundry/reactor`). До цели 14 миссий / 3 акта / 3 босса осталось **4 миссии** Акта III и **боссы**: на момент среза в коде подтверждён только «Колосс»; возможные новые типы боссов от субагента `boss-warden` в этом срезе не заявлялись и не проверялись. План G3 не завершён.
