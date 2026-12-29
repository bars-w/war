# ADR 0023 — Second arena: Foundry Yard (Литейный двор)

- Status: accepted
- Date: 2026-12-29
- Scope: `src/features/arena/**`, `tests/v9.test.ts`, `tests/v11.test.ts`, map asset
  `public/assets/maps/map-foundry.jpg` and its generated manifest entries.

## Context

G3 needs a second full arena next to ridge (`Небесный рубеж`). The whole game
already resolves geometry through `getLevel(levelId)`: the kernel, legacy match,
career validation, reports, domination/artifact/crystal/survival, training runs
and the own-server online projection. `data.ts` still exports ridge's width and
floors as global display defaults, so ridge must stay first and remain the
fallback for unknown ids.

`GameView.prepare` calls `combat.arena(scene)` once per view session, while
`turn(time, menu, level, state)` receives the active `LevelConfig` every frame.
A session can therefore show matches on several arenas after leaving the menu.
Ridge scenery used to be built once on the first frame and kept forever, which
would either show ridge under a new arena or stack a second hall if rebuilt on
every change.

## Decision

1. **Foundry Yard is a data-level arena** (`id: 'foundry'`, `Литейный двор`,
   code `27`, accent `#ff7448`, width `5040`). Ridge's definition is untouched.
   Foundry is a 32-slab hall:
   - casting floor `base` at `y=989` across the full width, with cover stacks
     for the ground lane;
   - start decks at `y=820`, two open wells `[800,990]` / `[4050,4240]`, and a
     continuous M-shaped mezzanine `820 → 682 → 842 → 682 → 820` with three
     sites: A on the left cupola terrace (`x=1730,y=682`), B in the covered
     central casting court (`x=2520,y=842`), C on the right terrace
     (`x=3310,y=682`);
   - two `balcony` coal hoppers at `y=676` reached with the powered start pads
     at `x=600/4440`, and three overhead gantries at `y=560` (two side lofts
     plus the central crane cab) reached by jumping from the terraces;
   - ten cover stacks (`cargo`: six on the elevated landings/court, four on the
     casting floor), two hanging flue boxes (`vent`, 50-unit clearance under the
     central deck) and the boundary walls/roof. Highest walking surface is
     `y=560` versus ridge's `y=242`; the mezzanine stays below the ridge roof
     climb so existing generic bot movement keeps working.
   - three spawns `[166,820] [430,820] [300,989]`, mirrored by the roster for
     the other team; `centerSpawn` stays `[width/2, 989]` on real `base` slabs.

2. **Foundry has its own view builder** `view/foundry.ts` while ridge keeps
   `view/observatory.ts` unchanged. Foundry reuses `ironwork`, `cladding`,
   `halo`, shared atlases and textures, and adds only procedural in-memory
   data textures (a soft furnace haze panorama and a 32px tread-plate tile),
   so no scene assets beyond the map card are downloaded. Its palette is soot
   blue-black, oxidised iron/copper and molten gold-orange: three furnace
   houses, twin cupolas with glowing tap holes, a suspended pouring ladle, an
   overhead plate girder with an animated trolley, far sawtooth roofs/stacks,
   hangers, lamps, flue-duct chevrons, pads and rising embers. Measured scene
   budget is lighter than ridge (about 43 meshes / 33k triangles / 52 sprites
   versus ridge's 141 / 369k / 113 in the Node fake-scene test).

3. **`arena(scene)` owns one cached `Group` per visited level id**. On the
   first frame of a level it lazily builds `group.name = 'arena:<id>'` with the
   builder from `{ ridge: observatory, foundry }` and caches
   `{ group, turn, fog }`. Switching toggles `group.visible` (inactive arenas
   are not drawn and their update functions are not called), sets
   `scene.fog.color` (ridge `0xa699ab`, foundry `0x27171a`) and reuses the
   cached group on later switches, so there are at most two halls and no
   per-switch allocations. Repeated `arena()` calls are idempotent; the
   returned closure signature is unchanged.
   `GameView.dispose()` calls `disposeRoom(scene)` then `scene.clear()`, so the
   existing traversal disposes owned geometries/materials/textures/instances of
   every cached group once and drops them. As a safety net, if a host removes
   the active group without going through `GameView.dispose`, the next call
   detects `group.parent !== scene`, forgets the stale entry and rebuilds a
   fresh group instead of updating an orphan. No `GameView`/UI edits are
   required.

4. **Selection/reporting works through existing ids.** `career.setLevelId`
   validates via `getLevel(id).id`; reports/menu/mode picker use
   `level.name/route/team/color`. The pending external map picker reads
   `maps/map-<id>` through the asset manifest, so the original procedural card
   `public/assets/maps/map-foundry.jpg` (1280×720 JPEG) was added and
   `npm run assets:sync` regenerated only the `maps/map-foundry` entries.
   `remote-view.ts` needed no change: `projectRemoteSnapshot` already resolves
   `getLevel(snapshot.levelId)` for fighters, `control`, online camera width;
   the lone `getLevel('ridge')` there is only the ridge-labelled standby
   placeholder used when a snapshot has no level yet. Campaign missions are
   intentionally still fixed to ridge.

5. **Tests are self-contained in `src/features/arena`** plus two stale legacy
   expectations updated without weakening invariants:
   - `arena.test.ts` pins ridge (including a full-payload FNV guard), validates
     foundry bounds/enclosure/spawns/pads/sites/wells and fallback rules;
   - `gameplay.test.ts` runs the real `createMatchKernel` on foundry in
     domination/artifact/crystal/survival, projects the snapshot through the
     online remote view, and drives ordinary human inputs across the first
     well, the mezzanine and a launch pad for all four hero classes;
   - `view/arena.test.ts` builds both scenes without WebGL (minimal 2D canvas
     stand-in for the shared haze sprite), compares budgets, checks animations
     and tests ridge→foundry→ridge cycles, visibility, fog, resource disposal
     and rebuild-after-clear;
   - `tests/levels.test.ts` (already level-generic) now also proves every bot
     path, objective margin, collision cap and vent tunnel on foundry;
   - `tests/v9.test.ts` expects both arenas across all nine modes instead of
     one; `tests/v11.test.ts` expects `[ridge, foundry]`, keeps the ridge
     vertical-objective and pad assertions untouched, and adds the foundry
     site-band/height checks.

## Consequences

- Foundry is available in every mode that takes a level id, in map selection,
  training trials and online own-server rooms; no server or kernel schema
  change is needed (`levelId` is already opaque/validated by `getLevel`).
- UI strings stay Russian (`name: 'Литейный двор'`) until a separate i18n
  slice adds the English label; the level id/route/team copy are canonical.
- `battle/ai/routes.ts` still encodes ridge-shaped heuristics (well jump
  targets, roof breaks). Foundry was shaped so existing bots reach every site
  in the legacy path test, but bot pathing is not equally clever here; a
  future generic navigation ADR should replace those constants. No AI files
  were changed in this slice.
- Cached groups keep both scenes' GPU objects alive after visiting both until
  the view is disposed; that is the intentional bounded cost of instant
  switching. A third arena should join the same builder map, not add another
  cache.
- G3 is not finished by this ADR: it delivers the second of three planned
  arenas.
