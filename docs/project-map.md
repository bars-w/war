# Карта кода

Пути в таблице отсчитываются от `src/`.

| Задача | С чего начать | Проверка |
|---|---|---|
| Старт, переходы и пауза | `app/main.js`, `app/loading.js` | `tools/loading.py` |
| Состав команд, возрождение | `game/match/roster.js` | game, classes |
| Урон и выстрелы | `game/match/match.js`, `game/combat/projectiles.js` | game, reference |
| ИИ и маршруты | `game/ai/`, `game/physics/` | levels, motion |
| [Режим](guides/add-game-mode.md) | `game/modes/`, `ui/hangar/modes.js` | domination, v9–v13 |
| [Персонаж](guides/add-character.md) | `data/cast.js`, `render/characters/` | studio, classes |
| [Оружие](guides/add-weapon.md) | `game/equipment/`, `data/tables/`, `ui/inventory/` | loadout, reference |
| [Карта](guides/add-map.md) | `data/levels.js`, `render/maps/` | levels, resources, v13 |
| Профиль, экономика | `game/progression/career.js`, `ui/shop/`, `ui/settings/` | loadout, v4 |
| Экраны ангара | `ui/hangar/menu.js`, `training.js`, `reports.js` | layout, smoke |
| Индикация боя | `ui/hud/` | smoke |
| Модели и текстуры | `resources/groups.js`, `resources/assets.js` | resources, loading |
| [Платформа](guides/add-sdk.md) | `platforms/contract.d.ts`, `app/main.js` | check, web-test |
| Управление и звук | `input/input.js`, `input/commands.js`, `audio/audio.js` | domination, smoke |

Тесты с номерами версий содержат регрессионные сценарии. Перед удалением старого кода проверь их и ссылки в инструментах.
