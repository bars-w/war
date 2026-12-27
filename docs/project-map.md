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
| Позы, мимика и навесная броня | `render/characters/animation.js`, `footwork.js`, `response.js`, `hardware.js` | studio, studio-smoke |
| Подвижное снаряжение и след клинка | `render/characters/gear.js`, `sweep.js`, `fitting.mjs` | studio, studio-smoke |
| Дым, искры и ударные волны | `render/effects/effects.js`, `impact.js` | smoke |
| Походка роботов | `render/characters/droid.js`, `stride.js` | studio, smoke |
| [Оружие](guides/add-weapon.md) | `game/equipment/`, `data/tables/`, `ui/inventory/` | loadout, reference |
| [Карта](guides/add-map.md) | `data/levels.js`, `render/maps/` | levels, resources, v13 |
| Облицовка и механизмы обсерватории | `render/maps/arena.js`, `gallery.js`, `cladding.js`, `observatory.js`, `rooftops.js`, `signals.js` | overview, scout, smoke |
| Сад, грузовой кран и приборы станций | `render/maps/garden.js`, `freight.js`, `station.js` | overview, scout |
| [Карьера, экономика и монетизация v14](systems/career-v14.md) | `game/progression/meta.js`, `career.js`, `game/equipment/variants.js`, `game/equipment/access.js`, `ui/hangar/meta-ui.js` | meta (классы и слоты), loadout, v4, meta-smoke |
| Осмотр бойцов, камера и показ способностей | `render/hangar/inspection.js`, `showcase.js`, `platform.js` | studio, studio-smoke |
| Экраны ангара | `ui/hangar/menu.js`, `meta-ui.js`, `meta.css`, `training.js`, `reports.js` | layout, smoke, meta-smoke |
| Индикация боя | `ui/hud/` | smoke |
| Модели и текстуры | `resources/groups.js`, `resources/assets.js` | resources, loading |
| [Платформа](guides/add-sdk.md) | `platforms/contract.d.ts`, `app/main.js` | check, web-test |
| Управление | `input/input.js`, `input/commands.js` | input, domination, smoke |
| Музыка и звуки | `audio/audio.js`, `audio/score.js`, `audio/effects.js`, `audio/cues.json`, `audio/ambience.js` | audio, smoke |

Тесты с номерами версий содержат регрессионные сценарии. Перед удалением старого кода проверь их и ссылки в инструментах.
