# Ресурсы

- Runtime-ресурсы лежат в `public/assets/{models,textures,audio,fonts,icons,maps}` под стабильными именами. Модели — `.glb.gz`; загрузчик поддерживает как сжатый ответ, так и уже распакованный HTTP-сервером GLB.
- `npm run assets:sync` сканирует белый список каталогов и пишет `public/assets/manifest.json` и `src/assets/manifest.generated.ts`: ID, относительный путь, размер, SHA-256. `assets:check` обнаруживает устаревший манифест, изменение размера, плохой gzip или отсутствие сигнатуры GLB.
- URL строится относительно `document.baseURI`; к пути добавляется `?v=<hash>`, поэтому имена не меняются, а кеш можно сбрасывать по содержимому. Манифест загружается как обычный публичный ресурс Vite.
- Исходные таблицы — `data/source`; runtime-каталог — `src/features/catalog/catalog.generated.json`. Команды: `data:build`, `assets:sync`.
- Исходники Studio, исторические инструменты и ссылочный обзор — только `art/`, не `public/`.
- При обновлении Three проверять совместимость GLTFLoader: legacy-маркер `extras.pivot: true` вычищается `normalizeGlb` до разбора, иначе Three 0.188 даёт NaN в трансформах узлов.
