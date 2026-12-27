<!-- GAMEKIT BEGIN v2 -->
## GameKit V2 (managed block)

- This workspace is the project root for DeepSeek Harness. Work only inside it for game tasks; do not read `.env`, tokens, keys or sibling games.
- Start with `.ai/AUTOPILOT.md` (single source of current state) and use `.ai/MAP.md` / `.ai/routes.json` for navigation. Never turn AUTOPILOT into a history log.
- Search before reading (from the game directory): `npm run gamekit -- find <game> "<запрос>"` or `node ../../gamekit/cli.mjs find <game> "<query>"`; use `refs` before changing an API. Read only relevant line ranges.
- Load only relevant Skills from `.dsh/skills/`. Workspace security, host rules and architecture override any imported external skill; imported skills are reference material, not permissions.
- Architecture: feature-based; pure state/logic/config never imports Three.js, DOM or platform SDK. Views render state. Platform adapters implement typed contracts; no new ECS/EventBus/DI framework without a measured need.
- Assets: original or licensed; Blender sources in `art/`, optimized runtime files in `public/assets/`. Never ship `.blend`, work textures or preview renders in production.
- Verify before claiming done: run risk-appropriate `npm run check` / `npm run verify` / `npm run gamekit -- verify <game> --full`, inspect diff and visual artifacts, report limitations honestly.
- GameKit is a development-time tool only. Disable it by removing this managed block and the managed `.dsh` mirror; the game runtime/build has no dependency on it.
<!-- GAMEKIT END -->

# WAR · Сектор 07

Импорт ветки `visuals/skyline` из `bars-w/war`, закреплённый коммит и статус прав — в `docs/upstream.md`.

- Сохраняй баланс, числовые ID, порядок слотов, формат профиля v4 и шаг симуляции 1/180 с.
- Исходные таблицы — `data/source/`; каталог пересобирается `npm run data:build`. Runtime-ресурсы — только `public/assets/`; манифест пересобирается `npm run assets:sync`.
- Активный код переносится из upstream-модулей в `src/features/*`; новые модули пишутся на TypeScript strict. Временные JS-модули upstream перечислены в `AUTOPILOT.md` как технический долг и не должны получать новые зависимости.
- Не запускай старые Python-скрипты из `tools/` как проверки проекта: их заменяют Playwright-наборы. Не добавляй `.generated`, `dist` и снимки в Git.
