---
name: game-architecture
description: "Design or refactor a feature-based Three.js game architecture: state/logic/view boundaries, lifecycle, SDK isolation, explicit dependencies, naming and review. Use for architecture changes or coupling; triggers: архитектура игры, границы модулей."
---

# Game Architecture

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. Read them before changing code.

## Start feature-first

- Organize by player-facing capability: `src/features/player`, `collectibles`, `world`; not global piles like `managers/` or `models/`.
- Keep one feature's config, plain state, pure rules, system, view, and tests together.
- Share code only after a second real consumer; never create a dumping-ground `utils/`.
- Follow the repository's actual layout. Use [the tree and checklist](references/template-tree-and-review.md) as a target, not proof folders exist.
- The planned template at `D:\gamedev\gamekit\templates\threejs` is not an API guarantee; inspect its files.

## Separate state, logic, and view

- **State:** plain serializable data—positions, counters, timers, ids, cooldown values, seeds. No `Object3D`, DOM, or SDK handles.
- **Logic:** pure rules/state machines that map state + input + elapsed time to next state + typed events, e.g. `{type:'spark-collected', id}`.
- **System:** orchestrates one feature—consume input intents, call rules, emit events, schedule pause, call view. No rendering details.
- **View:** projects state into Three.js/UI. It may smooth visuals, but never decides hits, rewards, damage, or score.
- **Config:** typed tunables and asset ids. Keep balance numbers out of views and shader constants.
- Views may read state every frame; gameplay never reads mesh transforms to decide outcomes.

## Make dependencies explicit and acyclic

- `src/app` is the composition root: constructs renderer, assets, input, device profile, platform adapter, features, and UI; it alone knows concrete implementations.
- Pass collaborators as arguments (clock, config, logger, event sink, input source, assets). Avoid hidden mutable module globals.
- Direction stays `app -> features -> core`, with views also using `render`. Feature-to-feature calls go through narrow public commands/events or contracts wired by `app`.
- `src/core`: math, ids, deterministic clock/RNG, small result/event types. No DOM, Three.js scene, or adapters.
- `src/render`: renderer, scene composition, materials/passes. Never owns score, collision, or reward rules.
- `src/device`: capability probes, quality profile; `src/input`: raw browser input to normalized intents. Neither imports features.
- `src/animation`: playback/procedural helpers; `src/assets`: manifest loading, cache, disposal. No gameplay decisions.
- `src/ui`: screens/HUD bound to view models, sending explicit commands. No simulation mutation or SDK imports.
- `src/platform/contracts`: pure typed ports shared by all adapters. Features/UI depend only on these contracts; SDK code lives in adapters selected by `app`.
- Cross-feature reactions use typed callbacks or a small event emitter. Avoid a universal EventBus where direct calls are clearer.

## Lifecycle and ownership

- Stateful pieces expose `init`/`create`, `update(dt)`, optional `pause(reason)` / `resume(reason)`, and idempotent `dispose`.
- Allocate in init; register listeners, timers, RAF, and observers in one place; release them in dispose.
- Restart removes owned objects, clears subscriptions, and disposes owned GPU resources. Shared caches need an owner/reference count.
- Track pause reasons in a set (`menu`, `ad`, `visibility`); resuming one never clears another.

## Avoid architecture cosplay

- A `GameManager` that owns score rules, scene graph, saves, ads, and input is a God Object. Split by behavior and ownership.
- Do not add ECS unless many heterogeneous entities and query-driven systems clearly justify it and profiling/tests support the change.
- Do not add a DI container, reactive framework, plugin kernel, or event bus for a small game. Plain typed functions/objects suffice.
- Avoid premature abstractions with one consumer and generic layers that hide simple data flow.

## Use predictable names

- `<feature>.config.ts` tuning/assets; `.state.ts` serializable state; `.logic.ts` pure rules; `.system.ts` orchestration/update.
- `<feature>.view.ts` Three.js projection; `types.ts` local contracts/events; `*.test.ts` focused unit tests. Follow existing repository placement for browser specs.
- Runtime node names stay stable (`Player_View`, `SM_Lighthouse_Base`); file names describe role, not dates or "final".

## Work in this order

1. Read rules and the nearest map; identify the owning feature and in-scope files.
2. State ownership, data flow, and any new dependency edge before coding.
3. Update types/rules and focused tests first; then wire view/system and compose in `app`.
4. Run relevant checks such as `npm run typecheck`, `lint`, `test`, `arch:check`, and `verify` for broader validation. Report only executed commands.
5. Review the diff for back-edges, hidden globals, unowned subscriptions, and scope drift.

Compact tree, boundary matrix, and review checklist: [references/template-tree-and-review.md](references/template-tree-and-review.md). Related: [gameplay-engineering](../gameplay-engineering/SKILL.md), [game-code-navigation](../game-code-navigation/SKILL.md), [game-platform-integration](../game-platform-integration/SKILL.md).
