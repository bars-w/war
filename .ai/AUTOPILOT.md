# Current State

`project/war` — WAR · Сектор 07, импортированный из `bars-w/war@visuals/skyline` (pin `33326fd`) и адаптированный под GameKit V2. Ветка `architecture/gamekit-v2`. **Основная адаптация и доработки по аудиту завершены:** strict TypeScript, feature-архитектура, `CareerStore` с защитой сохранений, `BattleSystem`, `WarApp`, полный lifecycle, desktop web QA/CI, visual/perf/coverage-контроль.

# Implemented

- **Код:** `src` — 131 TypeScript-файл strict, ~23 тыс. строк, legacy JS нет. `features/{catalog,arsenal,roster,career,arena,battle}`; представления в `features/{roster,arena,battle,hangar}/view`; `render/{engine,quality}` — доменно-нейтральное ядро; `app/{main,WarApp,WarApp.state,GameView,combat,loading}.ts`; DOM UI/HUD в `ui/*`.
- **Gameplay:** все исходные режимы/герои/оружие/карьера сохранены. 1/180 с, быстрый бой, триалы, профиль v4, числовые ID/слоты и баланс не менялись. RNG/часы инъецируются; `Math.random` остался только в визуальной тряске камеры.
- **BattleSystem:** живой getter `snapshot` (исправлена заморозка камеры/таймера), top-level `Object.freeze`, `step/finished/summary/dispose`; `MatchSummary` копирует данные для карьеры. Вложенные коллекции состояния остаются живыми.
- **CareerStore:** единственный владелец профиля/записи; замороженный `CareerView`; команды; backup `sector07.career.v14.backup`, quarantine `…quarantine`; повреждённые данные не перезаписываются; явные restore backup / import / reset; защита от внешних изменений (conflict modal), quota/read/write errors, storage-unavailable modal. Ограничения: детект другой вкладки check-before-write без атомарного lock; backup/quarantine — одна ячейка.
- **WarApp/lifecycle:** `GameLoop`, `PauseState`, фиксированный аккумулятор, `CareerStore`, `BattleSystem`, `GameView`, звук; `dispose` снимает ввод/listeners/бой, освобождает сцены/WebGLRenderer/context, `ResourceManager` (включая late loads), audio-деки/контекст и UI-подписки. Реальный Vite HMR при изменении дочернего модуля делает full reload (проверено экспериментом); отдельного browser-теста истинного hot-replace dispose нет.
- **Платформа:** desktop-only. Минимальный typed contract `src/platform/contracts/web-platform.ts`: localStorage, visibility pause, fullscreen. Неиспользуемые AdaptiveQuality/device/ad/auth/purchase/SaveService/TestPlatformAdapter удалены. Touch/mobile не входят в продукт.
- **Данные/ассеты:** `public/assets` + SHA-256 manifest, `assets:sync/check`; `data/source` → генерируемый каталог, `data:build/check`; GLB pivot compatibility; Firefox font `kern` repair. Права подтверждены владельцем 2026-12-27, сторонние лицензии сохранены.
- **Тесты:** 29 файлов / **247 Vitest**, все тесты strict TS (19 бывших JS-наборов переведены, заголовки/ассерты сохранены); V8 coverage thresholds 40/45/45/40 (факт ≈45.5 statements / 52.1 branches / 49.0 functions / 45.7 lines). 11 Playwright-спецификаций: smoke, loading, layout, career, recovery (5), modes, trial, career-advanced (8), transfer (3), errors (3), a11y. Тяжёлая матрица 9 режимов и WebGL lose-context — Chromium-only, остальное во всех движках.
- **QA tooling:** `test:visual` — 6 review-кадров + 5 UI-only pixel baselines (`tests/visual/baselines`, порог 1%); `test:perf` — бюджеты JS ≤2 MB raw, CSS ≤120 KB, HTML ≤20 KB, холодные ассеты ≤15 MB + SwiftShader frame/draw diagnostics; axe-core a11y (wcag2a/aa critical/serious, reduced-motion). `verify:full` = check + build + все браузеры + visual + perf. GitHub Actions `.github/workflows/verification.yml` (локально workflow не исполнялся на hosted runner).

# Verification Evidence

- `npm run check` PASS: tsc, ESLint, Prettier, 247 тестов, depcruise 133 модуля / 577 связей / 0 нарушений, data:check, assets:check.
- `npm run test:coverage` PASS с порогами.
- `npm run verify:full` PASS: 86 passed, 4 intentionally skipped (Chromium-only nine-mode runtime matrix and WebGL lose-context in Firefox/WebKit), 24.3 минуты на локальной Windows-машине; затем visual diff 0.000% по пяти UI-эталонам и perf budgets PASS. Лог: `artifacts/verify-full.log`.
- Visual pixel diff 0.000% на повторном прогоне; review-кадры фактически просмотрены.
- Perf report `artifacts/perf/report.json`: JS 1 906 492 B (budget 2 000 000), CSS 66 436 B, HTML 6 649 B, холодные ассеты 14 297 825 B (budget 15 000 000), 19 ответов; hangar p50 22.8 мс / p95 247.5 мс, combat p50 36.0 мс / p95 468.7 мс; ~104 draw calls/frame; 3 цикла бой→ангар, used heap стабилен 131 MB (total 199 MB) в SwiftShader-диагностике. Это не FPS-обещание физического GPU.
- Права и ограничения — `docs/upstream.md`, `docs/hardening.md`.

# Accepted Limitations / Backlog

- Нет физического мобильного/touch-аудита, реальных GPU-FPS и ручной сертификации WCAG/скринридера.
- Pixel baselines сняты Windows Chromium; Linux CI может потребовать пересоздания эталонов.
- Нет атомарной блокировки localStorage между вкладками; окно гонки до обнаружения внешней записи теоретически возможно.
- `BattleSystem.snapshot` защищает top-level; глубокий immutable projection не вводился.
- Экранные контроллеры используют `CareerView` и чистые read-селекторы; отдельные классы-view-model на каждый экран не выделялись (осознанно, без продуктового эффекта).
- CI workflow подготовлен, но не проверен на GitHub-hosted runner.
