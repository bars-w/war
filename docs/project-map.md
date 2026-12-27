# Карта кода (текущий срез)

| Задача | Где начинать | Статус |
|---|---|---|
| Вход, цикл, пауза | `src/app/main.ts`, `WarApp.ts`, `GameView.ts`, `src/core/{GameLoop,PauseState,Rng}.ts` | тонкий boot + WarApp-композиция; CareerStore/BattleSystem/loop/pause/RNG подключены, lifecycle GPU/UI не завершён |
| Каталог и таблицы | `data/source/`, `scripts/build-catalog.mjs`, `src/features/catalog/` | типизировано, генерируется детерминированно |
| Ресурсы | `public/assets/manifest.json`, `src/assets/`, `src/resources/` | весь слой типизирован, генерируемый манифест |
| Платформа | `src/platform/contracts/`, `src/platform/web/index.ts`, `tests/platforms/` | типизировано; legacy-экспорт ещё используется main.js |
| Бой, режимы, ИИ | `src/features/battle/{match,modes,combat,ai,physics}/`, `battle.system.ts` | строго типизирован; BattleSystem/MatchSummary подключены к main |
| Экипировка, герои, карьера | `src/features/{arsenal,roster,career}/`, `src/features/arena/config.ts`, `src/data/data.ts` | строго типизировано; CareerStore с инъецируемыми часами/ГСЧ владеет профилем, UI отправляет команды |
| Рендер и качество | `src/render/{engine,quality}`, `src/app/GameView.ts`, `src/features/{roster,arena,battle,hangar}/view` | ядро отделено от представлений; AdaptiveQuality ещё не подключён |
| Ангар, магазин, отчёты | `src/ui/`, `index.html` | все 15 модулей UI и HUD типизированы; сохраняют прямые мутации профиля |
| Звук и ввод | `src/audio/`, `src/input/` | строго типизированы, экспорт API сохранён |
| Проверки | `tests/*.test.js`, `tests/e2e/smoke.spec.ts`, `tests/platforms/`, `scripts/assets-*.mjs` | 208 unit/contract + 2 production smoke |

Состояние и долг — только в `.ai/AUTOPILOT.md`; исходные карты upstream сохранены в `docs/upstream/`.
