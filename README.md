# WAR · Сектор 07 — Небесный рубеж

Одиночная браузерная боевая игра с ботами: одна арена «Небесный рубеж», четыре бойца, девять боевых режимов, забег на время, ангар с арсеналом, навыками, магазином и карьерой. Исходная игра импортирована из ветки `visuals/skyline` репозитория `bars-w/war`; подробности — в [docs/upstream.md](docs/upstream.md).

> **Статус.** Адаптация и доработки по аудиту завершены. Игра собирается под Vite 8 + Three 0.188; `src` — 131 TypeScript-файл strict без legacy JS, 247 Vitest-тестов проходят, production-набор Playwright охватывает 11 спецификаций (smoke, loading, layout, career, recovery, modes, trial, career-advanced, transfer, errors, a11y) в Chromium/Firefox/WebKit. Добавлены защита и восстановление профиля, CI, performance/визуальный контроль и coverage-пороги. Поддерживаемая платформа — desktop web (клавиатура/мышь); мобильные touch-контролы не входят в продукт.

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

## Надёжность и аудит

Полный список закрытых пунктов аудита, принятые ограничения и команды проверки — в [docs/hardening.md](docs/hardening.md). Кратко: повреждённый профиль не перезаписывается, хранится backup, предусмотрены явные UI-действия восстановления/импорта/сброса и защита от перезаписи изменений из другой вкладки. `verify:full` включает check, production build, Playwright во всех трёх движках, visual pixel-diff и performance-бюджеты; GitHub Actions workflow находится в `.github/workflows/verification.yml`.
