# WAR · Сектор 07 — Небесный рубеж

Одиночная браузерная боевая игра с ботами: одна арена «Небесный рубеж», четыре бойца, девять боевых режимов, забег на время, ангар с арсеналом, навыками, магазином и карьерой. Исходная игра импортирована из ветки `visuals/skyline` репозитория `bars-w/war`; подробности — в [docs/upstream.md](docs/upstream.md).

> **Статус.** Основная адаптация завершена. Игра собирается под Vite 8 + Three 0.188, весь исходный код в `src` — TypeScript strict (146 `.ts`, без legacy JS), 262 unit/contract-теста и 7 production-сценариев Playwright проходят в Chromium, Firefox и WebKit. `CareerStore`, `BattleSystem`, `WarApp`, `GameLoop`/`PauseState`, представления в `features/*/view` и lifecycle teardown подключены; UI не мутирует профиль напрямую. Исходная quality-модель `auto/eco/high` и sync-порт web-адаптера сохранены как итоговое решение; шаблонные `AdaptiveQuality`, device capabilities и async platform-сервисы остаются опциональными библиотеками. 19 старых поведенческих тестов пока остаются JS. Права на исходный код и материалы подтверждены владельцем проекта; лицензии Three.js и Open Sans сохранены. Подробности — в [.ai/AUTOPILOT.md](.ai/AUTOPILOT.md).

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
npm run check          # strict TS для мигрированных модулей, ESLint, Prettier, Vitest, depcruise, данные и ассеты
npm run verify         # check + production build + Playwright smoke
npm run verify:full    # verify + платформенные контрактные тесты
npm run test:e2e:all   # production Playwright в Chromium, Firefox и WebKit
npm run test:visual    # production build + 6 кадров для визуального ревью
npm run data:build     # пересобрать каталог из data/source
npm run assets:sync    # пересобрать public/assets/manifest.json и typed manifest
```

`npm run check` покрывает strict TypeScript, ESLint и Prettier во всём `src`. Исключением пока являются только 19 перенесённых поведенческих тестов в `tests/*.test.js` и сгенерированные данные/CSS.

## Что уже изменено

- Ветка upstream закреплена тегом `upstream/visuals-skyline-33326fd`; рабочая ветка — `architecture/gamekit-v2`, `origin` переименован в `upstream`.
- Подключён каркас GameKit V2: TypeScript strict, Vite 8, Vitest, Playwright, ESLint, Prettier, dependency-cruiser, управляемые `AGENTS.md`/`.dsh`/`.ai`.
- Runtime-ассеты перенесены в `public/assets`; стабильные имена и SHA-256 в манифесте заменили генерируемые копии `.generated`. Исходники Studio и исторические инструменты лежат только в `art/`.
- Исходные таблицы перенесены в `data/source`; сборщик каталога детерминирован и проверяется `data:check`.
- Полностью типизирована чистая доменная модель: `features/{arsenal,roster,career,battle,arena,catalog}` и `data/data.ts`. Типизированы ресурсы, аудио, ввод, весь рендер (риги, ангар, карты, эффекты, engine base и композиция `view.ts`), все DOM-экраны/HUD в `ui/*` и композиция `app/*`. `index.html` загружает `src/app/main.ts`. Также типизированы `ResourceManager`, платформенные контракты, `GameLoop`, `PauseState`, `Rng`, device capabilities и quality-профили; последние ещё не подключены к рабочему циклу.
- Бой принимает инъецируемые `random` и `now`; `main.ts` передаёт `Rng` и часы, детерминизм подтверждён отдельным тестом. `GameLoop` владеет RAF и clamp 120 мс, `PauseState` — причинами `user`/`focus`. `CareerStore` владеет профилем, сохранением и командами; UI получает замороженный `CareerView` и больше не мутирует поля профиля. Main передаёт store инъецируемые часы и отдельный `Rng`; все карьерные доменные функции требуют явные `now`/`random` и больше не читают системные часы скрыто.
- `BattleSystem` и копируемый `MatchSummary` подключены в `main`: бой создаётся через `createBattleSystem`, получает звук, RNG и часы, завершается через `finished`, освобождается через `dispose`.
- Представления вынесены в `features/{roster,arena,battle,hangar}/view`, композиция сцены — `app/GameView.ts`; `src/render` содержит только доменно-нейтральное ядро. Depcruise не имеет исключений.
- `WarApp.dispose` идемпотентно освобождает бой, view/WebGLRenderer, кэши ресурсов, подписки UI и аудио-контекст; менеджер ресурсов также утилизирует поздние результаты отменённых загрузок.
- Three обновлён до 0.188. Legacy-маркер `extras.pivot: true` в GLB нормализуется перед загрузкой: новый GLTFLoader ошибочно трактует его как вектор и портит трансформы.
- Чистые модули upstream разложены по feature-каталогам `arsenal`, `roster`, `career`, `arena`, `battle` и переведены на TypeScript strict без `@ts-nocheck` и `any`; импорты и тесты обновлены.
- 19 upstream Node-тестов портированы на Vitest; добавлены контрактные тесты платформы, тесты core/arena, детерминизма боя, CareerStore, BattleSystem и production Playwright: smoke, загрузка с бюджетом 15 МБ, desktop-layout и карьерный сценарий с ящиком, покупкой и reload.

## Управление

| Клавиши | Действие |
|---|---|
| A, D / W, пробел / S, C | движение, прыжок и особое движение, приседание |
| Мышь, ЛКМ | прицел, огонь или удар |
| ПКМ или F, G | наручный гаджет, установка на земле |
| 1–5, [ и ] | оружие и переключение по кругу |
| R, E, B | перезарядка, пополнение, смена комплекта на базе |
| Z, X | активные способности класса |
| Q | приказ напарнику в «Захвате» |
| M / Tab | карта и выбор возрождения / статистика |
| H, V | скрыть интерфейс / звук |
| Esc, Enter | пауза, возврат, продолжение, старт из меню |

Подробные правила режимов, бойцов, арсенала и карьеры сохранены в [историческом README upstream](docs/upstream/README.md) и [описании карьеры v14](docs/upstream/systems/career-v14.md); пути к коду в них относятся к исходной структуре.

## Сохранение профиля

Профиль хранится как сырой JSON формата 4 под ключом `sector07.career.v14`; читаются также ключи `v13`, `v12`, `v11`, `v10`, `v9`, `v8`, `v4`. Экспорт и импорт доступны в настройках. Документация upstream местами называла ключ `v13` — фактический ключ проверен по коду ветки. Настройки звука используют `sector09.*`, скин — `sector07.skin`.

## Материалы и права

Three.js распространяется по MIT; шрифт Open Sans — по приложенной лицензии. Права на исходный код игры, таблицы, модели, текстуры, музыку и иконки upstream подтверждены владельцем проекта `bars-w` в переписке 2026-12-27. Сторонние лицензии Three.js и Open Sans сохранены в `public/licenses`. Подробности, происхождение и контрольные суммы — в [docs/upstream.md](docs/upstream.md) и [art/README.md](art/README.md).
