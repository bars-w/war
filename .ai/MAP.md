# war · карта проекта

> Обновляется командой `npm run gamekit -- map .` / `node gamekit/cli.mjs map <game>`. Указатель: `.ai/routes.json`. Состояние разработки — только в `.ai/AUTOPILOT.md`.

## Точки входа

- `index.html`
- `src/app/main.ts`

## Механики и фичи

### arena

- Тесты: `src/features/arena/arena.test.ts`
- Ключевые слова: arena

### arsenal

- Ключевые слова: arsenal

### battle

- Логика: `src/features/battle/battle.system.ts`
- Тесты: `src/features/battle/battle.determinism.test.ts`, `src/features/battle/battle.system.test.ts`, `src/features/battle/combat/jammer.test.ts`, `src/features/battle/match/feedback.test.ts`, `src/features/battle/match/surge.test.ts`, `src/features/battle/modes/rounds.test.ts`
- Ключевые слова: battle

### campaign

- Тесты: `src/features/campaign/campaign.test.ts`, `src/features/campaign/director.test.ts`, `tests/e2e/campaign.spec.ts`
- Ключевые слова: campaign

### career

- Тесты: `src/features/career/career.store.test.ts`, `tests/e2e/career.spec.ts`
- Ключевые слова: career

### catalog

- Ключевые слова: catalog

### hangar

- Ключевые слова: hangar

### roster

- Ключевые слова: roster

## Системы и слои

### Управление и ввод

- `src/input/commands.ts`
- `src/input/input.ts`

### Интерфейс и HUD

- `src/ui/components/dom.ts`
- `src/ui/components/icons.ts`
- `src/ui/components/previews.ts`
- `src/ui/components/ui.types.ts`
- `src/ui/hangar/campaign-ui.ts`
- `src/ui/hangar/campaign.css`
- `src/ui/hangar/hangar.css`
- `… +15`

### Платформы, сохранения и SDK-контракты

- `src/platform/contracts/web-platform.ts`
- `src/platform/web/index.ts`

### Ассеты и Blender-пайплайн

- `public/assets/audio/aurora.mp3`
- `public/assets/audio/azimuth.mp3`
- `public/assets/audio/foley.mp3`
- `public/assets/audio/furnace.mp3`
- `public/assets/audio/iron-choir.wav`
- `public/assets/audio/lanterns.mp3`
- `public/assets/audio/parallax.mp3`
- `… +102`

## Конфигурации

- `config/platforms/web.json`
- `eslint.config.js`
- `playwright.config.ts`
- `vite.config.ts`
- `vitest.config.ts`

## Ассеты

- Нет файлов в `public/assets/`.

## Тесты

- `src/app/WarApp.state.test.ts`
- `src/app/WarApp.test.ts`
- `src/assets/ResourceManager.test.ts`
- `src/core/GameLoop.test.ts`
- `src/core/math.test.ts`
- `src/core/PauseState.test.ts`
- `src/features/arena/arena.test.ts`
- `src/features/battle/battle.determinism.test.ts`
- `src/features/battle/battle.system.test.ts`
- `src/features/battle/combat/jammer.test.ts`
- `src/features/battle/match/feedback.test.ts`
- `src/features/battle/match/surge.test.ts`
- `src/features/battle/modes/rounds.test.ts`
- `src/features/campaign/campaign.test.ts`
- `src/features/campaign/director.test.ts`
- `src/features/career/career.store.test.ts`
- `tests/audio.test.ts`
- `tests/classes.test.ts`
- `tests/disposal.test.ts`
- `tests/domination.test.ts`
- `tests/e2e/a11y.spec.ts`
- `tests/e2e/campaign.spec.ts`
- `tests/e2e/career-advanced.spec.ts`
- `tests/e2e/career.spec.ts`
- `tests/e2e/errors.spec.ts`
- `tests/e2e/helpers.ts`
- `tests/e2e/layout.spec.ts`
- `tests/e2e/loading.spec.ts`
- `tests/e2e/modes.spec.ts`
- `tests/e2e/recovery.spec.ts`

## Типовой маршрут изменения

1. `find <game> "<понятие или символ>"` → определение и зависимости.
2. `refs <game> <symbol>` → семантические использования.
3. Прочитать только нужные диапазоны строк и внести минимальное изменение.
4. `verify <game>` (или точечные проверки по риску).
5. Обновить `.ai/AUTOPILOT.md` и при необходимости повторить `map`.
