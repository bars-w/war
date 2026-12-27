# Архитектура

## Принципы

Feature-based TypeScript strict: `src/app` — композиция, `features/*` владеют моделью и представлениями, `core`, `assets`, `render`, `input`, `audio`, `platform`, `ui` разделены явными контрактами. Модельные модули вне `features/*/view` не знают DOM, Three.js, рендер, UI, платформу, аудио или ресурсы. UI не мутирует состояние напрямую: команды идут через системы, представления читают снимки/view models.

## Фактическое состояние

- Точка входа: `index.html` → `src/app/main.ts` (тонкий browser boot: DOM/fonts, audio facade, типизированный web-порт, `career.store`-зависимости, `GameLoop`/`Rng`/часы, hot-dispose).
- `WarApp` (`app/WarApp.ts`) — композиционный корень: фазы, токены запросов, загрузка/повтор/превью, ввод, `GameLoop`, `PauseState`, `FixedStepAccumulator` (1/180, clamp 0.12 с), `CareerStore`, `BattleSystem`, `GameView`, звук. Порты описаны в `WarApp.types.ts`; 20 Node-тестов используют детерминированные двойники.
- Чистая модель: `features/{catalog,arsenal,roster,career,arena,battle}` и `data/data.ts`. Рендер-представления: `features/{roster,arena,battle,hangar}/view`; композиция сцены — `app/GameView.ts`; ядро `src/render/{engine,quality}` (7 файлов) доменно-нейтрально.
- `CareerStore` — владелец профиля v4 и записи `sector07.career.v14` (fallback v13…v8/v4 и `dock3kit`). UI получает глубоко замороженный `CareerView`, отправляет типизированные команды и не пишет поля профиля. Store инъецирует `now`/`random`; 16 тестов покрывают загрузку/миграцию, команды, отказ записи, ящик/trial/settle и импорт.
- `BattleSystem`/`MatchSummary` (`features/battle/battle.system.ts`): `snapshot`, `step`, `finished`, `summary`, `dispose`. `main`/`WarApp` создаёт бой только через фасад, передаёт звук и `BattleEnvironment`; `MatchSummary` копирует данные для карьерной границы и структурно совместим с `SettlementState`.
- Детерминизм: `createMatch`, `think`, `systems`, `createObjective`, `objectiveStep`, `createBattleSystem` требуют явные RNG/часы; карьерные `settle`, `restore`, `rotate`, `enableMeta`, `openCrate`, board/season claims, `rewardMatch` требуют явные `now`/`random`. `CareerStore` и main передают зависимости; `Math.random` остался только в визуальной тряске камеры. 62+59 вызовов legacy-тестов обновлены явными аргументами.
- Цикл и пауза: `GameLoop` владеет RAF и clamp 120 мс; `PauseState` хранит независимые причины `user`/`focus`; при паузе/потере фокуса ввод очищается, время матча не идёт, возврат фокуса не запускает бой сам.
- Lifecycle: `WarApp.dispose` идемпотентно останавливает цикл, снимает listeners/ввод, освобождает бой, вызывает `ViewDraw.dispose` (сцены/пулы/WebGLRenderer/forceContextLoss), `ResourceManager.disposeAll` (включая поздние загрузки), `HangarUI.dispose` (click-listener/toast/audio bindings) и `WarAudio.dispose` (деки, таймеры, AudioContext). Покрыто тестами WarApp/ResourceManager; реальный HMR-цикл с настоящим GPU отдельным браузерным тестом не проверялся.
- Ресурсы: `public/assets` со стабильными именами и SHA-256 манифестом; `assets:sync`/`assets:check`/`data:build`/`data:check`. `normalizeGlb` компенсирует несовместимость Three 0.188 с boolean `extras.pivot`. Шрифт ExtraBoldItalic прошёл совместимую очистку `kern` для Firefox.
- Границы: `.dependency-cruiser.cjs` проходит на 148 модулях / 596 связях без нарушений и исключений. `render-stays-low-level` и `feature-models-stay-pure` активны полностью.

## Осознанные ограничения

- Runtime использует структурные порты `WarApp` и legacy-совместимый экспорт типизированного web-адаптера (sync storage, lifecycle pause, fullscreen). Канонические async `SaveStoragePort`, `AdaptiveQuality` и `device/capabilities` остаются доступными типизированными библиотеками, но не подключены к рабочему циклу: исходная quality-модель `auto/eco/high` сохранена как часть проверенного UX.
- Публичный `BattleSystem.snapshot` — readonly-типизация живого `MatchState`; массивы/Map не копируются. `summary()` копирует данные для карьеры. Для дальнейшего ужесточения нужен неизменяемый view snapshot.
- 19 поведенческих наборов остаются `tests/*.test.js` под Vitest; новые тесты — TypeScript. CSS upstream и сгенерированные данные исключены из Prettier.
- Права на исходный код и ассеты upstream не подтверждены; публикация и упаковка запрещены до отдельного подтверждения.
