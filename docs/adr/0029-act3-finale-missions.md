# ADR 0029 — Финал Акта III и кампании «Вахта»: миссии 11–14

- **Статус:** реализовано в границах `src/features/campaign/**`, `src/ui/hangar/campaign-ui.ts` (+i18n-тесты), `src/i18n/**`, `tests/e2e/campaign.spec.ts`. Кампания доведена до **14/14 миссий, 3/3 актов, 3/3 арен**; сюжетная арка «Вахты» и второго передатчика завершена открытым финалом. G3 в целом не объявляется завершённым (остаются внешние хвосты: EN-оболочка, QA, биллинг и приёмка боссов).
- **Дата:** 29.12.2026.
- **База:** HEAD `1c73139` (10 миссий). Коммиты/reset/stash не выполнялись; боевой контур, арены, ядро, AI, UI menu/HUD/main/server/package/AUTOPILOT не затрагивались. `src/i18n/catalog.ts` и `catalog.test.ts` содержали чужие незакоммиченные ключи/правки (`a11y.*`, `settings.*`, `audio.*`, `keybinds.*` и др.) — они сохранены, добавлены только свои ключи.
- **Связанные документы:** [ADR 0026](0026-act3-arena-missions.md), [ADR 0027](0027-act3-missions-9-10.md), [ADR 0028](0028-warden-boss.md).

## Решение

Закрыты все четыре оставшиеся комбинации «арена × режим» (всего 12 сочетаний на 14 миссий) и сюжетная линия Восса/второго передатчика. Все четыре миссии — Акт III, индексы 11–14.

### 1. `foundry-warden` — «Страж горна» / “Furnace Warden” (миссия 11)

- **act 3, index 11, `foundry`, `survival`, difficulty 2**, **правила:** `{ seconds: 510, surge: { interval: 16, warning: 2.0, damage: 25, push: 230 } }`.
- Первая и единственная survival-миссия на `foundry`; при difficulty ≥ 1 `bossKindFor('foundry', difficulty)` выбирает **Стража/Warden**. Difficulty 2 даёт 1 восстановление, усиленных врагов (hp/shield ×1.22, power ×1.23, botLevel 20) и Warden-босса на 5-й волне. Таймер 510с (8.5 мин) длиннее `broken-signal` (420с) и короче `reactor-loop` (540с), с собственным горничным surge 16/2.0/25/230.
- **Контент:** 3 opening-слайда (`rooms` → `station` hero 3 → `ridge`); 5 уроков: `line` (`moved`, 140), `suppress` (`shots`, 1), `overdrive` (`ability`), `third-wave` (`wave`, 3), `warden` (`boss-down`); 4 радио: `welcome` (`elapsed`, 1с, Риф), `second-wave` (`wave`, 2, Восс), `third-wave` (`wave`, 3, Риф), `last-wave` (`wave`, 5, Риф); debrief «СТРАЖ ПОВЕРЖЕН» / “WARDEN FELLED”.
- **Достижимость:** `createMatchKernel`/`createMatch` на foundry с difficulty 2 дают `round.bossKind === 'warden'`, `difficulty=2`, `revives=1`, `siege=true`, surge; после 360 тиков симуляции всё конечно, координаты в пределах ширины 5040. На 5-й волне `configureRobot(P[7], round)` даёт `robot === 'warden'`, поэтому `boss-down` достижим (в `simulation.ts` учитываются `boss` и `warden`). Контролируемая симуляция зачищает первую волну → `round.index ≥ 2`, `score[0] ≥ 1`, `bossKind` остаётся `'warden'`. Все условия уроков/радио достижимы и пройдены через `CampaignDirector`.

### 2. `three-loops` — «Три контура» / “Three Loops” (миссия 12)

- **act 3, index 12, `reactor`, `domination`, difficulty 2**, **правила:** `{ seconds: 270, limit: 220, surge: { interval: 13, warning: 2.0, damage: 27, push: 250 } }`.
- Новое сочетание: `domination` на `reactor` (ширина 4480, три узла на короне x=`1750/2240/2730`, y=`706/594/706`). От `white-heat` (foundry domination 300/240, surge 20с) отличается ареной, таймером 270с, лимитом 220, более частым surge 13с/27 урона/250 толчка. Difficulty 2 отображается; в domination движок не масштабирует бойцов, жёсткость задают правила/surge/геометрия (оговорено).
- **Контент:** 3 opening-слайда (`rooms` → `station` hero 0 → `ridge`); 4 урока: `crown` (`moved`, 160), `zone` (`captures`, 1), `hold` (`in-point`), `pulse` (`ability`); 4 радио: `welcome` (`elapsed`, 1с, Риф), `first-point` (`captures`, 1, Риф), `half` (`score-ratio`, 0.45, Риф), `final` (`score-ratio`, 0.8, Риф); debrief «ЦЕПЬ НЕ ЗАМКНУТА» / “CIRCUIT BROKEN”.
- **Достижимость:** 220 очков за 270с = 0.815 очка/с; суммарный доход трёх узлов reactor = 4 очка/с (узлы компактной короны ближе, чем на foundry). Контролируемая реальная симуляция удерживает узел A: захват, рост счёта, `owner === 0`. Все условия уроков/радио достижимы и пройдены через `CampaignDirector`.

### 3. `heart-mold` — «Сердце в форме» / “Heart in the Mold” (миссия 13)

- **act 3, index 13, `foundry`, `artifact`, difficulty 2**, **правила:** `{ seconds: 300, limit: 30, surge: { interval: 11, warning: 1.8, damage: 30, push: 270 } }`.
- Новое сочетание: `artifact` на `foundry` (ширина 5040). От `breach` (ridge 480/40/surge16), `iron-tide` (ridge 360/45/surge12) и `core-echo` (reactor 300/32/surge14) отличается ареной/лимитом/более быстрым и опасным сбросом 11с/1.8с/30/270. Difficulty 2 отображается; для artifact движок не масштабирует бойцов, жёсткость — в правилах.
- **Контент:** 3 opening-слайда (`rooms` → `station` hero 2 → `ridge`); 4 урока: `floor` (`moved`, 160), `mark` (`score-ratio`, 0.07), `pulse` (`ability`), `hold` (`score-ratio`, 0.85); 4 радио: `welcome` (`elapsed`, 1с), `first-pulse` (0.2), `half` (0.55), `almost` (0.85), все Риф; debrief «КОД СОБРАН» / “CODE ASSEMBLED”.
- **Достижимость:** 30 × 6с = 180с удержания из 300с (60%, запас 120с). Kernel/legacy создают artifact с 1 реликвией, 0 ящиков, базами x=`250/4790`, лимитом 30, surge. В контролируемой реальной симуляции реликвия подобрана и удерживается: `carrier === p`, `objective.time[0] ≥ 6`, `score[0] ≥ 1`. `boss-down` не используется; условия (`moved`, `ability`, `score-ratio`, `elapsed`) достижимы и пройдены через `CampaignDirector`.

### 4. `cold-shutdown` — «Холодный останов» / “Cold Shutdown” (миссия 14, финал)

- **act 3, index 14, `reactor`, `crystal`, difficulty 2**, **правила:** `{ seconds: 480, limit: 70, surge: { interval: 12, warning: 1.9, damage: 30, push: 260 } }`.
- Новое сочетание: `crystal` на `reactor` (ширина 4480). От `quiet-hour` (ridge 420/60/d0) и `casting-cores` (foundry 360/45/d2/surge15) отличается ареной, таймером 480с (8 мин), лимитом 70, более частым и опасным surge 12с/1.9с/30/260, difficulty 2. Для crystal difficulty не масштабирует бойцов; финальная жёсткость задаётся правилами/геометрией/сбросами.
- **Контент:** 3 opening-слайда (`station` → `rooms` hero 1 → `ridge`); 5 уроков: `base` (`moved`, 160), `crate` (`shots`, 1), `deliver` (`score-ratio`, 0.05), `overheat` (`ability`), `last-shift` (`score-ratio`, 0.85); 4 радио: `welcome` (`elapsed`, 1с, Риф), `first-core` (0.18, Риф), `half` (0.5, Восс), `almost` (0.85, Риф); финальный debrief «ВАХТА ОКОНЧЕНА» / “THE WATCH IS OVER” с открытым финалом (голос из-под станции) и поражение «КОНТУР УШЁЛ В РАЗГОН» / “THE LOOP RUNS AWAY”.
- **Достижимость:** 70 очков за 480с = 0.146 очка/с — сопоставимо с `quiet-hour` (0.143), но на реакторе с более широкими пробежками между ящиками короны (`1750/2240/2730`, значения 3/10/3) и базами (`250/4230`) и с более частыми перегрузками; это осознанный финальный вызов. Kernel/legacy создают crystal с 3 ящиками, 2 базами, лимитом 70, surge. Контролируемая реальная симуляция через настоящий `strikeCrate` разбивает ящик, подбирает кристалл и доставляет на синюю базу: `score[0] ≥ 3`, `p.delivered ≥ 3`. Все условия уроков/радио достижимы и последовательно пройдены через `CampaignDirector`.

### Модель, прогресс, UI

- `CampaignMissionId` дополнен `'foundry-warden' | 'three-loops' | 'heart-mold' | 'cold-shutdown'`; `MISSION_SEEDS` дополнены четырьмя записями `act: 3` (индексы 11–14). Первые 10 миссий не менялись; SHA-256 снапшоты всех 14 RU-текстов закреплены в `campaign.i18n.test.ts`, старые 10 совпадают с прежними.
- `campaignOrder`/`sanitizeCampaign`/`nextCampaignMission`/`completeCampaignMission`/`campaignComplete`/`campaignProgressLabel` работают с 14 миссиями; формат профиля не менялся, старые сохранения валидны и продолжаются со следующей миссии. Сцены новых миссий `...:intro` принимаются санитайзером; после `cold-shutdown` кампания завершена (`campaignComplete === true`, лончер «СМЕНЫ ПРОЙДЕНЫ» / “ALL SHIFTS COMPLETE”).
- UI автоматически использует длину списка: прогресс/заголовки `NN / 14`, миссии 11–14 — `Акт III · Смена 11 / 14` … `Акт III · Смена 14 / 14` (EN `ACT III · Shift 11 / 14` … `14 / 14`), архив — 14 карточек, включая `Акт III · СМЕНА 11 · Осада`, `… 12 · Захват`, `… 13 · Артефакт`, `… 14 · Сбор ресурсов` (EN `Siege`, `Capture`, `Artifact`, `Resource Run`), `data-act="3"`. `campaign.archive.kicker`/`lead` уже говорили про I–III и три акта — их значения не менялись; ключей с зашитым числом миссий в каталоге нет.

### i18n

- Добавлено **150 новых ключей** в базовый `src/i18n/catalog.ts` (RU+EN): `campaign.mission.foundry-warden.*` — 39, `three-loops.*` — 36, `heart-mold.*` — 36, `cold-shutdown.*` — 39. Новых UI-ключей и изменений существующих значений нет.
- Состояние каталога в рабочем дереве на момент финальной проверки: **946 ключей** RU/EN (ранее 792 + 4 чужих ключа, добавленных другими агентами во время работы, + наши 150). Чужие ключи `a11y.*`, `settings.*` (включая `settings.a11y.*`), `audio.*`, `keybinds.*` и правки `catalog.test.ts` не затирались. Наш namespace `campaign.*` — **523** ключа (484 контента миссий + 38 UI + `campaign.act.label`), из них 150 добавлены этим срезом. EN без кириллицы, плейсхолдеры совпадают, дублей нет.

## Тесты и проверки

- Новый `src/features/campaign/campaign.act3c.test.ts` (5 тестов): `foundry-warden` (Warden в kernel/legacy, `configureRobot` → `warden`, контролируемая волна, условия); `three-loops` (domination reactor, контролируемый захват); `heart-mold` (artifact foundry, контролируемое удержание); `cold-shutdown` (crystal reactor, контролируемая доставка); покрытие всех 12 пар арена×режим и EN-контент финала.
- Обновлены `campaign.act3.test.ts` (reactor-loop difficulty 2 теперь ожидает `slot.robot === 'hydra'` — третий тип босса Hydra; ridge-миссии остаются `'boss'`/Колосс, foundry survival d≥1 — `'warden'`), `campaign.test.ts`, `campaign.i18n.test.ts`, `campaign-ui.i18n.test.ts` (UI-тест финальных экранов RU/EN, 14 карточек), `i18n/catalog.test.ts`, `tests/e2e/campaign.spec.ts` (14 миссий/14 карточек).
- Scoped (`src/features/campaign`, `src/i18n`, `src/ui/hangar/campaign-ui.i18n.test.ts`): **12 файлов, 73/73 passed**.
- Full `npx vitest run`: промежуточный прогон дал 145/146 файлов (чужой `warden.test.ts` ещё ожидал `'boss'` вместо нового `'hydra'` на reactor d2); после того как другой агент завершил правки Hydra, финальный полный прогон — **146/146 файлов, 2009/2009 passed**. Чужие файлы я не менял.
- `npx tsc --noEmit` — чисто (промежуточная чужая ошибка `droid.ts: missing 'hydra'` ушла после завершения правок другого агента).
- `eslint --max-warnings=0` и `prettier --check` по owned-файлам — чисто.
- `npm run arch:check` — 340 модулей, 1364 зависимости, нарушений нет.
- `npm run build`, `build:playgama` (preview без токена), `build:vk`, `build:android` — успешно. Ключи и значения (`campaign.mission.foundry-warden.title`, `…three-loops.title`, `…heart-mold.title`, `…cold-shutdown.title`; `Furnace Warden`, `Three Loops`, `Heart in the Mold`, `Cold Shutdown`, `Страж горна`, `Три контура`, `Сердце в форме`, `Холодный останов`) найдены во всех четырёх `dist/*/assets/index-*.js`; `platform-build` тесты — 30/30.
- Playwright `tests/e2e/campaign.spec.ts` (chromium, свежий `dist/web`, изолированный `--output`): **8/8 passed**. Первый запуск дал 6/8 из-за внешнего конкурентного удаления каталога артефактов (`browserContext.close: ENOENT` в trace-файлах), не из-за утверждений теста; с отдельным output-каталогом все 8 прошли.

## Что осталось до завершения G3

- Контент кампании: **14/14 миссий, 3/3 акта, 3/3 арены**, все 12 сочетаний арена×режим. В рабочем дереве на финальный прогон `bossKindFor` выбирает `'boss'` (Колосс) на ridge, `'warden'` (Страж) на foundry при difficulty ≥ 1 и `'hydra'` (Гидра) на reactor при difficulty ≥ 2 — три типа боссов присутствуют в боевом контуре и проходят общий тестовый прогон; их приёмка/тесты — зона другого агента.
- Вне этого среза остаются: полная EN-оболочка (незакоммиченные внешние ключи/UI), общий QA/визуальная приёмка, биллинг/платформенные интеграции и финальная координация коммитов разными агентами. G3 в целом не завершён.
