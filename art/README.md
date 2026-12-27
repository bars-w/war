# Исходники и происхождение материалов

- `studio/upstream-tools/studio/Studio_02_Source.zip` и `costumes.patch` — неизменённые исходники из `bars-w/war@33326fd` для пересборки моделей Studio. Инструкция upstream сохранена в `docs/upstream/README.md`; для обычной сборки игры Studio не нужен.
- `studio/upstream-tools/*.py`, `*.js` — исторические инструменты автора upstream. Они перенесены как справочный архив, их пути и импорты после реорганизации не поддерживаются. В npm-проверках они не участвуют.
- `reference/ridge.jpg` — прежний обзор арены из документации upstream.
- `studio/upstream-fonts/` — неизменённые исходные TTF из upstream. Runtime-копия тяжёлого курсива собирается `studio/repair-font.py` (удаление несовместимой с Firefox legacy-таблицы `kern`); скрипт требует опциональный Python fontTools только для повторной сборки шрифта, не для игры.
- Runtime-файлы находятся только в `public/assets`; туда не входят zip, патчи, исходники и preview-рендеры. `scripts/assets-check.mjs` проверяет целостность и отсутствие повреждённого gzip/GLB.
- Провенанс: `docs/upstream.md`. Права на исходный код и материалы подтверждены владельцем проекта `bars-w` в переписке 2026-12-27; сторонние лицензии сохранены в `public/licenses`.
