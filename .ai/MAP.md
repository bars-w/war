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
- Тесты: `src/features/battle/battle.determinism.test.ts`, `src/features/battle/battle.system.test.ts`
- Ключевые слова: battle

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

### Качество графики и адаптация

- `src/render/quality/AdaptiveQuality.test.ts`
- `src/render/quality/AdaptiveQuality.ts`
- `src/render/quality/qualityProfiles.ts`

### Управление и ввод

- `src/input/commands.ts`
- `src/input/input.ts`

### Интерфейс и HUD

- `src/ui/components/dom.ts`
- `src/ui/components/icons.ts`
- `src/ui/components/previews.ts`
- `src/ui/components/ui.types.ts`
- `src/ui/hangar/hangar.css`
- `src/ui/hangar/menu.css`
- `src/ui/hangar/menu.ts`
- `… +13`

### Платформы, сохранения и SDK-контракты

- `src/platform/contracts/advertisement.ts`
- `src/platform/contracts/commerce.ts`
- `src/platform/contracts/index.ts`
- `src/platform/contracts/platform.ts`
- `src/platform/contracts/player.ts`
- `src/platform/contracts/services.ts`
- `src/platform/initialize.ts`
- `… +6`

### Ассеты и Blender-пайплайн

- `public/assets/audio/aurora.mp3`
- `public/assets/audio/azimuth.mp3`
- `public/assets/audio/foley.mp3`
- `public/assets/audio/furnace.mp3`
- `public/assets/audio/lanterns.mp3`
- `public/assets/audio/parallax.mp3`
- `public/assets/audio/slipstream.mp3`
- `… +101`

## Конфигурации

- `config/platforms/web.json`
- `config/quality/profiles.json`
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
- `src/features/career/career.store.test.ts`
- `src/render/quality/AdaptiveQuality.test.ts`
- `tests/audio.test.js`
- `tests/classes.test.js`
- `tests/disposal.test.js`
- `tests/domination.test.js`
- `tests/e2e/career.spec.ts`
- `tests/e2e/layout.spec.ts`
- `tests/e2e/loading.spec.ts`
- `tests/e2e/smoke.spec.ts`
- `tests/game.test.js`
- `tests/input.test.js`
- `tests/levels.test.js`
- `tests/loadout.test.js`
- `tests/meta.test.js`
- `tests/motion.test.js`
- `tests/platforms/contracts.test.ts`
- `tests/platforms/purchase-service.test.ts`
- `tests/platforms/save-service.test.ts`
- `tests/reference.test.js`
- `tests/resources.test.js`

## Типовой маршрут изменения

1. `find <game> "<понятие или символ>"` → определение и зависимости.
2. `refs <game> <symbol>` → семантические использования.
3. Прочитать только нужные диапазоны строк и внести минимальное изменение.
4. `verify <game>` (или точечные проверки по риску).
5. Обновить `.ai/AUTOPILOT.md` и при необходимости повторить `map`.
