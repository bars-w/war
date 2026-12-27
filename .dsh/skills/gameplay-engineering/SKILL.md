---
name: gameplay-engineering
description: "Implement and test deterministic game mechanics: FSMs, fixed timestep, cooldowns, input buffering, time control, balance configs, seeded RNG and one-shot rewards. Use for gameplay logic; triggers: игровая механика, физика/логика, детерминизм."
---

# Gameplay Engineering

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. Pair it with [game-architecture](../game-architecture/SKILL.md). Mechanics must feel the same at 30/60/144 FPS, replay from state, and be testable without a canvas.

## Model transitions, not frames

- Keep authoritative state plain and serializable: position/velocity, active state id, timers, cooldown values, collected ids, RNG state.
- Accept normalized commands (`move`, `jump`, `dash`, `use`), not DOM events or mutable Three.js vectors.
- Prefer pure `step(state, commands, fixedDt, config) -> { state, events }`. The system owns current state/scheduling; the view renders.
- Commit state first, then emit typed facts (`Jumped`, `Landed`, `SparkCollected`, `Damaged`). Audio/VFX/UI subscribe to facts and never authorize rewards.
- A view may read state every frame. Gameplay never reads scene transforms or animation poses for hits, distance, or score.

## Run time explicitly

- Use a fixed timestep for movement, collisions, cooldowns, buffers, and accumulating effects; render at display rate and interpolate if needed.
- Add clamped real elapsed time to an accumulator; run whole fixed ticks (e.g. 1/60 s), cap catch-up steps, and discard excess time rather than spiral. Clear accumulated time on pause.
- Never use raw RAF deltas, `Date.now()`, or frame counts inside rules. Inject elapsed time; for variable-step decay use `v *= Math.exp(-rate * dt)` or bounded integration, not per-frame `v *= 0.9`.
- Large gaps from hidden tabs, focus loss, or pause resume must not become gameplay ticks. Do not let a paused ad/menu interval count toward cooldown or hazard timers.

```ts
accumulator += Math.min(Math.max(rawDt, 0), MAX_FRAME_DT); // e.g. 0.1 s
let n = 0;
while (accumulator >= FIXED_DT && n++ < MAX_STEPS) {
  const result = step(state, input.consumeCommands(), FIXED_DT, config);
  state = result.state; emit(result.events); accumulator -= FIXED_DT;
}
if (n > MAX_STEPS) accumulator = 0;
```

`consumeCommands()` latches input edges for exactly one simulation tick.

## Get mechanics right

- **FSM:** explicit states and guarded transitions (`idle -> run -> jump -> fall -> land`); run entry/exit once. Avoid overlapping booleans with no invariant.
- **Cooldowns:** store remaining time/ticks per ability; decrement only on the relevant sim clock, clamp at zero, emit completion once. Start on accepted activation, not key press.
- **Buffering/coyote time:** queue a press for a short sim-time window; consume exactly once; expire it on time or state reset. Clear buffers on death/restart/teleport.
- **Jump/movement:** use one unit system and impulse/velocity model; apply gravity, integrate, resolve ground, then set grounded. Render bob/rotation never feeds back.
- **Time control:** pause, slow-mo, hit-stop are explicit multipliers/reasons over the simulation clock. Menu pause and cosmetic hit-stop are not one flag; never let slow-mo change hazard legality or cooldown ticks unless intended.
- **Collision:** document coordinate space and boundary rule (touching counts or not). Use consistent shapes (circle/sphere/AABB). At high speed add substeps/sweep so pickups/thin walls cannot be tunneled. Normalize diagonal input.
- **One-shot rewards:** in one transition, check membership, add reward id, update score, emit event once. Repeated overlap or duplicate callbacks become no-ops. Remove the view only from the committed event.
- **Balance:** keep tunables in typed configs/presets with units and valid ranges; validate on load. Tune numbers without touching render/animation code. One authoritative source per value.

## Use randomness reproducibly

- Inject a seeded PRNG into rules; never call `Math.random()` there. Store its state or seed + consumed steps in snapshots.
- Keep cosmetic streams separate so a particle jitter cannot shift gameplay rolls. Use shuffle bags/pity where uniform chance would feel unfair; test bounds.
- Determinism means same initial state + inputs + config + dt sequence gives identical outcomes on the same implementation.

## Write tests at the boundaries

- **Frame pacing:** advance 1/30, 1/60, 1/144 s frames through one accumulator for equal simulated time; assert equal ticks, state, events, and distance within explicit float tolerance. Include a long pause and a huge frame spike.
- **Cooldown/buffer:** press during cooldown ignored; accepted first ready tick; one press fires once; press shortly before landing succeeds; one tick after expiry fails.
- **Collision:** exact touching, slight overlap/separation per axis, diagonal normalization, high-speed crossing, corner/wall contact.
- **One-shot reward:** repeated overlap and duplicate events pay once; restart clears collected ids/score exactly; RNG replay matches.
- **Serialization:** restore snapshot and continue; next events/positions match an uninterrupted run.
- Run `npm run test`, `npm run typecheck`, then real interaction tests when feel changes. Numeric tests cannot prove animation/VFX timing; use [game-browser-qa](../game-browser-qa/SKILL.md). Tie fixes to [game-regression-guard](../game-regression-guard/SKILL.md); coordinate presentation with [game-animation](../game-animation/SKILL.md) and [game-vfx-and-feel](../game-vfx-and-feel/SKILL.md).
