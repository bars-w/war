---
name: develop-web-game
description: "Original GameKit method for end-to-end browser game delivery: scope, slice, art direction, core loop, adaptive UX, integration, QA, visual review, performance, evidence. Use for new games or features; triggers: сделать игру, разработать веб-игру, полный цикл."
---

# Develop a Web Game

Original GameKit V2 methodology for end-to-end browser game delivery. It is not a port of any external repository or playbook. Workspace `AGENTS.md` and GameKit rules override this skill. Use it for a whole game, new playable mode, or feature spanning design → code → runtime proof.

## Operating contract

- Deliver one small finished loop before expanding content. "Done" means the request works in a real browser, visuals/UX follow an explicit direction, evidence exists, and gaps are stated.
- Read request, rules, current `.ai/AUTOPILOT`/`.ai/MAP.md`, and project state. CLI routes include `doctor|list|new|sync|map|find|refs|verify|assets check|assets preview|visual|devices|platforms|platform add|build|package`; use installed help/current output. Never overwrite unrelated work, read `.env`, install globally, or replace a running server without need.
- Real stack: TypeScript strict, Three.js r188, Vite 8, WebGL2, Vitest, Playwright, ESLint/Prettier; Blender 5.x headless for custom 3D when justified. The planned generic template lives at `D:\gamedev\gamekit\templates\threejs`—inspect actual files/APIs before relying on them.
- Showcase `D:\gamedev\project\skyward-beacon` demonstrates a delivered slice: floating sky island, Blender lighthouse GLB, procedural robot player, three sparks, reactive HUD/touch controls, adaptive camera/quality. Borrow patterns, not its theme; do not assume undocumented APIs.
- Scope by risk. Write acceptance/non-goals and identify unknowns (art pipeline, touch, performance, optional SDK). Do not add ECS, backend, DI framework, or every service to a small game.
- Keep `.ai/AUTOPILOT` current after verified milestones: objective, done/evidence, next action, blockers. Update maps after structural changes. Resume by reading them and checking actual state.

## 1. Request → playable vertical slice

- Turn the brief into the smallest loop: boot → move/input → one interaction/challenge → reward/failure → restart.
- Scaffold/inspect through supported GameKit routes. Get a gray-box loop running in a browser before polish; temporary primitives are scaffolding, not final art.
- Exit: real browser boots, input changes state, loop completes/fails/resets, no blocking errors. Capture first evidence.

## 2. Art direction

- Write `art/STYLE.md`: pillars, palette tokens, value/contrast, silhouette/shape grammar, materials/light, motion/UI tone, technical limits, exclusions. Follow [game-art-direction](../game-art-direction/SKILL.md).
- Define the slice look: hero landmark/silhouette, player, key pickup/hazard, environment, HUD, final camera/lighting. Avoid generic primitive stacks/default UI. Author custom models with [blender-game-art](../blender-game-art/SKILL.md) when procedural geometry is not the deliberate style.
- Exit: slice images reviewed against the spec at gameplay camera/tier; documented style rules.

## 3. Core loop

- Separate state/logic/view; implement deterministic rules first: movement, collision, progression, scoring, failure/restart, FSMs/cooldowns/time control, seeded RNG, atomic one-shot rewards. Use fixed timestep where accumulation matters.
- Views may interpolate but never decide outcomes. Config holds tunables. Follow [gameplay-engineering](../gameplay-engineering/SKILL.md) and [game-architecture](../game-architecture/SKILL.md).
- Exit: pure tests pass for core invariants (FPS independence, collision boundary, duplicate reward, restart); playable in dev.

## 4. Adaptive UI, input, camera, feel

- Build HUD/menus/panels with complete states, responsive safe layouts, keyboard/touch/hybrid input, camera follow/limits, animation/VFX feedback. Follow [game-ui-design](../game-ui-design/SKILL.md), [game-camera](../game-camera/SKILL.md), [game-animation](../game-animation/SKILL.md), [game-vfx-and-feel](../game-vfx-and-feel/SKILL.md).
- Add capability detection, quality tiers/Auto hysteresis, manual override persistence, adaptive resolution, reduced motion, WebGL2 fallback/context loss. Follow [game-device-adaptation](../game-device-adaptation/SKILL.md).
- Exit: beats readable on weak/high tiers and target aspects; no synthetic double input/stuck controls; pause/restart/blur safe; reduced-motion feedback still confirms state.

## 5. Platform integration where real

- Web is the supported real adapter baseline. Add platforms only as requested via typed contracts; CLI `platforms`, `platform add`, `build`, `package` apply. Other adapters are templates until an official SDK is genuinely integrated/tested.
- Keep SDKs in adapters; preserve independent pause reasons, exactly-once ad reward, versioned/validated/migrated saves, verified/idempotent purchases, no secrets, no fake production success. Follow [game-platform-integration](../game-platform-integration/SKILL.md).
- Exit: web build runs without SDKs; unavailable services show honest states. Never claim external-platform verification without target evidence.

## 6. Browser verification

- Run relevant unit/integration tests, then real Playwright QA: WebGL2 context, console/page/network errors, actual input, resize, restart, screenshots, production-build smoke. Bridge state only under a test/dev compile-time gate; verify absent in production. Follow [game-browser-qa](../game-browser-qa/SKILL.md).
- Exercise acceptance criteria as a user and inspect artifacts. Fix failures at root cause with a regression guard: [game-regression-guard](../game-regression-guard/SKILL.md).
- Exit: real browser passes core flow + production smoke; evidence lists URL/build, actions, expected/observed state, console/network, captures.

## 7. Visual review

- Capture fixed-state images across beats, resolutions, tiers, and UI states; inspect against `STYLE.md` and the rubric. Follow [visual-quality-review](../visual-quality-review/SKILL.md). Fix silhouette/readability/composition/UI defects before adding polish.
- Never auto-update baselines to hide regressions. If images can't be inspected, report `VISUAL REVIEW REQUIRED`, not a visual pass.
- Exit: inspected artifacts support aesthetic/readability verdict; unverified profiles stated.

## 8. Performance and resources

- Profile representative gameplay on target profiles; inspect draw calls/triangles, textures/memory, JS frame time, pools, shadow/post cost. Apply measured fixes via [game-performance](../game-performance/SKILL.md).
- Validate GLBs using `inspect_asset.mjs`/CLI `assets check`; inspect previews; keep `.blend`, previews, unused sources out of production. Follow [game-asset-pipeline](../game-asset-pipeline/SKILL.md). Browsers/headless software rendering aren't phone performance proof.
- Exit: before/after or budget evidence, weak-tier usability intact, restart/leak check done.

## 9. Final evidence

- Run scope-relevant checks such as `npm run typecheck`, `lint`, `test`, `arch:check`, `build`, `verify`, browser/visual/device/platform scripts. Don't omit required checks to shorten report.
- Produce a [game-change-review](../game-change-review/SKILL.md) table with PASS/PARTIAL/SKIPPED/FAILED and concrete evidence, blockers, residual risk. Inspect final diff for stray files, debug hooks, `.blend`/previews in public, secrets, scope drift. Leave `.ai/AUTOPILOT` with verified state/next action.

## Escape hatch for blocked work

- Optional dependency unavailable (network/SDK/device/renderer): keep the game playable, implement typed unavailable state or reduced fallback, disable unsupported affordance. Record blocker, attempted checks, and evidence required to enable later. Never fake production success or install/network without authorization.
- Required acceptance criterion blocked: deliver verified partial work honestly with PARTIAL/FAILED, reproduction/blocker, next action. Never lower done or bury the gap.
- If a required visual check cannot be viewed, mark `VISUAL REVIEW REQUIRED`. No invented Harness/SDK APIs, no global installs, no secret access, no destructive git cleanup, no visual claim without images, no claim that an unrun command passed.
