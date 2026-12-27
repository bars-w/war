# Architecture reference

Target convention, not proof of existing folders. Create only what the game needs.

```text
src/
  app/        main.ts, create-game.ts (composition + lifecycle)
  core/       math, clock, rng, result, events (pure)
  device/     detect.ts, quality.ts, profile.ts
  input/      intents.ts, keyboard.ts, pointer.ts, touch.ts
  assets/     manifest.ts, loader.ts, cache.ts, dispose.ts
  render/     renderer.ts, scene.ts, camera-rig.ts, materials.ts, passes.ts
  animation/  mixer.ts, procedural.ts
  features/player/    config, state, logic, system, view, types, logic.test
  features/collectibles/ ...    features/world/ ...
  ui/         hud/, menus/, components/, tokens.css
  platform/   contracts/ (pure ports); adapters/web/ (real baseline); adapters/<id>/ (templates/SDK)
public/assets/   optimized runtime only
art/             sources (.blend), previews, references, STYLE.md
tests/           unit, platform, visual, e2e as the project organizes them
```

## Boundary matrix

| Layer | Owns | May depend on | Must not |
| --- | --- | --- | --- |
| `core` | Math, ids, clock/RNG, plain types | Nothing game-specific | Three.js, DOM, adapters |
| `feature.logic` | Rules and pure transitions | `core`, own config/types | Scene graph, DOM, wall clock, SDK |
| `feature.system` | Orchestration/lifecycle | Own logic, injected collaborators | Another feature's private files |
| `render`, `animation` | Projection, materials, playback | Three.js, `core`, assets | Decide reward/hit/score |
| `device`, `input` | Capability profile, normalized intents | Browser probes/events | Import features or UI |
| `ui` | HUD/menus and bindings | View models, tokens, contracts | Concrete SDK or simulation ownership |
| `platform/contracts` | Capability ports, typed errors | Pure shared types | Leak SDK objects |
| `platform/adapters/*` | One SDK's calls/mapping | Its SDK and contracts | Be imported by features/UI/render/core |
| `app` | Composition, startup, global lifecycle | Public ports above | Become a second rules engine |

## Composition shape (illustrative, not a fixed API)

```ts
export function createGame(host: RootElements) {
  const device = detectDevice();
  const assets = createAssetCache(host.renderer);
  const input = createInput(host.canvas);
  const player = createPlayerFeature({ config: playerConfig, input, assets });
  const sparks = createCollectiblesFeature({ config: sparkConfig, assets, events });
  return { start, update, dispose }; // app wires outputs to inputs
}
```

## Red flags and review checklist

- [ ] Change belongs to a named feature; shared code has a real consumer or ownership reason.
- [ ] Persistent state is serializable; rendering/SDK handles stay outside it.
- [ ] Rules are testable without a browser, canvas, or real clock.
- [ ] Dependency edges point toward stable contracts; no new cycle.
- [ ] SDK calls appear only in adapters; production never uses a mock fallback that fakes success.
- [ ] Init registration matches cleanup; restart does not duplicate listeners or GPU objects.
- [ ] Pause reasons are independent; one resume cannot clear another.
- [ ] Naming follows role conventions; runtime node/clip names remain stable contracts.
- [ ] No speculative ECS/DI/event framework; diff is the smallest coherent change.
- [ ] Relevant checks actually ran; evidence and remaining gaps are reported.
