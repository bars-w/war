# Карта кода

| Задача | Где начинать | Примечание |
|---|---|---|
| Вход и цикл | `src/app/main.ts`, `WarApp.ts`, `WarApp.state.ts`, `GameView.ts` | тонкий boot; композиция, lifecycle, fixed 1/180, `GameLoop`/`PauseState` |
| Каталог и таблицы | `data/source/`, `scripts/build-catalog.mjs`, `src/features/catalog/` | генерируемый типизированный каталог |
| Бой | `src/features/battle/{match,combat,ai,physics,modes}/`, `battle.system.ts`, `battle.system.test.ts` | RNG/часы обязательны, живой getter snapshot, summary для карьеры |
| Карьера и сохранение | `src/features/career/career.store.ts`, `career.ts`, `meta.ts`, `career.store.test.ts` | `CareerStore`: команды, backup/quarantine, recovery, конфликт вкладок |
| Ресурсы | `public/assets/manifest.json`, `src/assets/`, `src/resources/` | SHA-256 манифест, gzip/GLB, `ResourceManager.disposeAll` |
| Рендер | `src/render/{engine,quality}` | доменно-нейтральное ядро; представления в `features/*/view` |
| UI | `src/ui/{components,hangar,hud,inventory,settings,shop}/` | DOM/HUD-контроллеры, `CareerView`, recovery/conflict/storage модалки |
| Платформа | `src/platform/contracts/web-platform.ts`, `src/platform/web/index.ts` | desktop web: sync storage, visibility pause, fullscreen |
| Unit/contract | `tests/*.test.ts` (19), `src/**/*.test.ts` | strict TS, 247 тестов, coverage thresholds |
| Browser QA | `tests/e2e/*.spec.ts` (11), `tests/e2e/helpers.ts` | Chromium/Firefox/WebKit; тяжёлые сценарии Chromium-only |
| Visual/perf | `scripts/visual.mjs`, `scripts/perf.mjs`, `tests/visual/baselines/` | pixel-diff UI, review-кадры, performance report |
| CI | `.github/workflows/verification.yml` | `npm run verify:full` + artifacts |

Состояние, ограничения и обоснования — `.ai/AUTOPILOT.md` и `docs/hardening.md`. Исторические карты upstream — `docs/upstream/`.
