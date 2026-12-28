# WAR · Сектор 07 — Небесный рубеж

Одиночная браузерная боевая игра с ботами: стартовый экран для нового профиля и сюжетный вертикальный срез «Вахта» из четырёх смен, одна арена «Небесный рубеж», четыре бойца, девять боевых режимов, забег на время, ангар с арсеналом, навыками, магазином и карьерой. Исходная игра импортирована из ветки `visuals/skyline` репозитория `bars-w/war`; подробности — в [docs/upstream.md](docs/upstream.md).

> **Статус.** Адаптация и доработки по аудиту завершены. Игра собирается под Vite 8 + Three 0.188; `src` — 131 TypeScript-файл strict без legacy JS, 247 Vitest-тестов проходят, production-набор Playwright охватывает 11 спецификаций (smoke, loading, layout, career, recovery, modes, trial, career-advanced, transfer, errors, a11y) в Chromium/Firefox/WebKit. Добавлены защита и восстановление профиля, CI, performance/визуальный контроль и coverage-пороги. Поддерживаемая платформа — desktop web (клавиатура/мышь); мобильные touch-контролы не входят в продукт.

## Продуктовый аудит и план

- [Аудит контента и готовности к уровню топ-инди](docs/audits/2026-12-28-war-content-gap-audit.md) — что есть, чего не хватает и почему текущий объём не превращается в сильное инди-произведение.
- [План выхода на уровень топ-инди](docs/plans/2026-12-28-road-to-top-indie.md) — вертикальный срез, содержание 1.0, этапы, сроки, критерии прохождения ворот и ближайшие задачи.
- [Статус реализации плана](docs/implementation-status.md) — что уже сделано по этапам 0–1, результаты проверок и известные ограничения.
- [Нарративная библия «Вахта»](docs/narrative-bible.md) — черновик мира, героев, трёх актов, 14 смен, арен и боссов для следующего этапа.
- [Пакет для проведения Gate A](docs/playtests/gate-a-packet.md) — чек-лист ведущего, таблица метрик на 12–15 участников, классификация дефектов и шаблон отчёта.

## Запуск

Нужны Node.js 22.12+ и npm. Python для сборки, тестов и запуска больше не требуется.

```powershell
npm ci
npm run dev       # http://127.0.0.1:4174
npm run build     # dist/web
npm run preview   # статический сервер собранной игры
```

Для игры нужны WebGL 2 и `DecompressionStream`. HTTP-сервер обязателен: открытие `index.html` через `file://` не поддерживается. Сборка использует относительные URL и работает из подпапки.

## Проверки

```powershell
npm run check          # strict TS всего src/tests, ESLint, Prettier, Vitest, depcruise, данные и ассеты
npm run verify         # check + production build + Playwright smoke
npm run verify:full    # check + coverage + build + Playwright во всех 3 движках + visual pixel diff + perf budgets
npm run test:e2e:all   # production Playwright в Chromium, Firefox и WebKit
npm run test:visual    # production build + 6 кадров и pixel-diff UI-базлайнов
npm run test:perf      # production build + бюджеты размера и frame/draw diagnostics
npm run test:coverage  # Vitest + V8 coverage thresholds
npm run data:build     # пересобрать каталог из data/source
npm run assets:sync    # пересобрать public/assets/manifest.json и typed manifest
```

`npm run check` покрывает strict TypeScript, ESLint и Prettier во всём `src` и всех тестах. Исключены только сгенерированные данные, upstream CSS и public assets.

## Что уже изменено

- Ветка upstream закреплена тегом `upstream/visuals-skyline-33326fd`; рабочая ветка — `architecture/gamekit-v2`, `origin` переименован в `upstream`.
- Подключён каркас GameKit V2: TypeScript strict, Vite 8, Vitest, Playwright, ESLint, Prettier, dependency-cruiser, управляемые `AGENTS.md`/`.dsh`/`.ai`.
- Runtime-ассеты перенесены в `public/assets`; стабильные имена и SHA-256 в манифесте заменили генерируемые копии `.generated`. Исходники Studio и исторические инструменты лежат только в `art/`.
- Исходные таблицы перенесены в `data/source`; сборщик каталога детерминирован и проверяется `data:check`.
- Полностью типизированы чистая доменная модель (`features/{arsenal,roster,career,battle,arena,catalog}`, `data/data.ts`), ресурсы, аудио, ввод, рендер, представления `features/*/view`, DOM-экраны/HUD, `app/*`, `GameView`, `WarApp`, `CareerStore`, `BattleSystem`, `GameLoop`, `PauseState`, `Rng` и минимальный web-платформенный контракт. Неиспользуемые шаблонные AdaptiveQuality/ad/auth/purchase/SaveService удалены как desktop-only решение.
- Бой принимает инъецируемые `random` и `now`; `main.ts` передаёт `Rng` и часы, детерминизм подтверждён отдельным тестом. `GameLoop` владеет RAF и clamp 120 мс, `PauseState` — причинами `user`/`focus`. `CareerStore` владеет профилем, сохранением и командами; UI получает замороженный `CareerView` и больше не мутирует поля профиля. Main передаёт store инъецируемые часы и отдельный `Rng`; все карьерные доменные функции требуют явные `now`/`random` и больше не читают системные часы скрыто.
- `BattleSystem` и копируемый `MatchSummary` подключены в `main`: бой создаётся через `createBattleSystem`, получает звук, RNG и часы, завершается через `finished`, освобождается через `dispose`.
- Представления вынесены в `features/{roster,arena,battle,hangar}/view`, композиция сцены — `app/GameView.ts`; `src/render` содержит только доменно-нейтральное ядро. Depcruise не имеет исключений.
- `WarApp.dispose` идемпотентно освобождает бой, view/WebGLRenderer, кэши ресурсов, подписки UI и аудио-контекст; менеджер ресурсов также утилизирует поздние результаты отменённых загрузок.
- Three обновлён до 0.188. Legacy-маркер `extras.pivot: true` в GLB нормализуется перед загрузкой: новый GLTFLoader ошибочно трактует его как вектор и портит трансформы.
- Чистые модули upstream разложены по feature-каталогам `arsenal`, `roster`, `career`, `arena`, `battle` и переведены на TypeScript strict без `@ts-nocheck` и `any`; импорты и тесты обновлены.
- 19 upstream Node-тестов портированы на Vitest; добавлены контрактные тесты платформы, тесты core/arena, детерминизма боя, CareerStore, BattleSystem и production Playwright: smoke, загрузка с бюджетом 15 МБ, desktop-layout и карьерный сценарий с ящиком, покупкой и reload.

## Управление

| Клавиши | Действие |