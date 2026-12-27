# Проверки

```powershell
npm ci
npm run check       # tsc, ESLint, Prettier, Vitest, depcruise, data:check, assets:check
npm run verify      # check + production build + Playwright Chromium smoke
npm run verify:full # verify + tests/platforms
```

## Что проверяется

- 262 Vitest-теста: 175 перенесённых поведенческих тестов upstream (19 наборов), 6 тестов AdaptiveQuality, 27 платформенных и контрактных, 11 core/arena, 2 детерминизма боя, 16 CareerStore, 3 BattleSystem и 20 WarApp (state/flow на Node-двойниках) и 2 ResourceManager. 19 поведенческих наборов пока находятся в `tests/*.test.js` под Vitest и пока не входят в strict tsc/ESLint; новые тесты — `*.test.ts`. Полный матч в `v4.test.js` закреплён seed-ом, чтобы боты не делали набор случайно красным.
- `tests/e2e/smoke.spec.ts`: production-сборка без тестового моста; реальный WebGL2; загрузка ангара и GLB через новый манифест; вход в бой, пауза, продолжение, выход в ангар.
- `tests/e2e/loading.spec.ts`: холодный ангар ≤15 000 000 байт, ровно три GLB, отсутствие боевых ассетов; переключение героев, сбой загрузки и успешный повтор.
- `tests/e2e/layout.spec.ts`: пять desktop-вьюпортов, границы основных органов управления и диалогов.
- `tests/e2e/career.spec.ts`: открытие заработанного ящика, покупка предмета за кристаллы, сохранение изменений профиля v4 и reload. Все четыре набора — 7/7 PASS в Chromium.
- `data:check`: 1984 строки предметов и 387 записей оружия, повторная генерация совпадает с отслеживаемым JSON.
- `assets:check`: 107 runtime-записей, SHA-256 манифеста, gzip-сигнатура и GLB-заголовок после распаковки.

## Чего пока нет

Python-сценарии upstream портированы частично: базовые loading и desktop-layout уже покрыты, но meta-smoke, studio-smoke, визуальные снимки, полный device-аудит, тест производительности и functional-мост `__GAMEKIT__` ещё не портированы. Слова «полный аудит» или «все платформы» к текущему срезу неприменимы. Ограничения и следующие шаги — в `.ai/AUTOPILOT.md`.

Production Playwright: Chromium 7/7, Firefox 7/7, WebKit 7/7 без test bridge.

## Визуальный smoke

`npm run test:visual` собирает production-версию и сохраняет шесть кадров 1440×900 в `artifacts/visual` (ангар, навыки, магазин, режимы, бой, пауза) вместе с `summary.json`. Кадры проверяются человеком/агентом; автоматический pixel-diff и обновление эталонов не выполняются. При переходе между экранами скрипт ждёт завершения CSS-переходов.

## Шрифт для Firefox

Runtime-копия `OpenSans-ExtraBoldItalic.ttf` собрана из архивного оригинала удалением слишком большой legacy-таблицы `kern` (см. `art/studio/repair-font.py`). После изменения `assets:sync`/`assets:check` обязательны.

## Регрессия камеры

`battle.system.test.ts` проверяет, что после шагов меняются `snapshot.t`, `X/Y` камеры; production smoke сравнивает HUD-канвас до/после 1.2 с боя. Ранее `BattleSystem` кэшировал первый `MatchState`, поэтому камера/таймер/HUD оставались на стартовом кадре. Исправлено живым getter `snapshot`; Firefox/WebKit/Chromium suite повторно пройдены.
