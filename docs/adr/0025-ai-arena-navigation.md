# ADR 0025 — Arena-agnostic bot navigation from `LevelConfig`

- Status: accepted
- Date: 2026-12-29
- Scope: `src/features/battle/ai/routes.ts`, new `routes.graph.test.ts` and
  `routes.simulation.test.ts`, additive checks in `tests/levels.test.ts`.

## Context

`navigate(a, goal, cmd)` was a ridge-only routine: it assumed `shafts[0..1]`
flank a central bridge, hardcoded roof-break x coordinates and only knew how
to vault cargo, crouch under vents or launch from a start pad. Foundry Yard and
Reactor Containment could still be completed by bots only because both arenas
were deliberately shaped around that ridge skeleton; bots never used pads,
lofts, pockets or ring galleries intentionally or chased targets onto them.
The contract is small and widely used (`think`, `steer`, `guideRunner`, trial
controls, legacy tests), so it must stay synchronous, renderer/DOM-free and
cheap enough to call every tick for every bot. Ridge balance is also sensitive:
the seeded full-match reward test in `tests/v4.test.ts` depends on bot timing.

## Decision

1. **Build a compact platform graph from `level.floors` at runtime.**
   - Every non-wall/roof/vent/cargo floor is a walkable slab. Slabs that touch
     at matching ramp/deck vertices are merged with union-find into one `Run`
     (ridge 11, foundry 9, reactor 8 runs). A run stores its piecewise height
     function, attached `cargo` obstacles, hanging `vent` obstacles (clearance
     43–66 over the walkable surface → crouch gate) and powered pads.
   - Portals are derived analytically per speed class (`light`, `heavy`):
     * `gap` — running jump across an open horizontal gap, checked with the
       projectile landing time for the height difference and the slowest speed
       of the class;
     * `leap` — jump up onto an overhanging slab that overlaps the source run
       (terrace→loft, start deck→pocket, and other overhang jumps). The
       candidate takeoff is enumerated on the source surface and accepted
       only if the head clears the lip before overlap and the predicted
       landing lies inside the target run;
     * `climb` — from the base run through each `level.shafts` open well onto
       an adjacent deck no more than 190 units above, only when the vertical
       column is not obstructed by a slab in the jump envelope;
     * `drop` — gravity simulation stepping off each run end (1/120 s steps,
       class speed) finds the first run actually caught below; narrow landings
       must absorb the class speed drift;
     * `pad` — analytic powered-pad flight (guided lift, steering after
       `liftTime <= 0.36 s`) to higher runs wholly to one side of the pad,
       with the aim inside the target lip. Pads carry a cost penalty so a
       normal walk/jump route wins when one exists.
   - `light` uses `0.81 × min(hero pace)` = 230.85 u/s (slowest hero-3 bot);
     `heavy` halves it (115.425 u/s) for any cargo carrier. This keeps every
     edge conservative for all real bots/heroes at that class.

2. **Cache and route cheaply.**
   - The compiled graph (runs, portals, outgoing lists and `toGoal` distance
     tables) is cached in a `WeakMap<LevelConfig, Map<'light'|'heavy', graph>>`.
     Building is lazy on first `navigate`/`routeGraph` call per arena object
     and speed class, never per tick or per match; cloned configs get their
     own entry. No DOM/Three.js is imported (`data/data.ts` only supplies the
     hero pace table, already pulled in by physics).
   - `toGoal[portalId][goalRun]` is computed once per graph with a small
     Dijkstra on the portal-landing state graph using walk cost (distance /
     class speed + cargo/vault and crouch penalties) plus portal weight.
     Each tick `navigate` locates the actor's run, picks the best outgoing
     portal from the current x (walk cost to its takeoff + edge + cached
     tail), or walks directly when already on the goal run.

3. **Execute locally with the existing `BotCommand`/`a.route` contract.**
   - While grounded, `navigate` clears the previous route, walks/vaults cargo
     (`press` in the 13–45 px approach window, route to the far side, matching
     the legacy timing), crouches (`down`) within 46 px of a vent, presses
     jump at the right takeoff for gap/leap/climb/pad portals, runs a short
     back-up when an overhang leap is attempted from the wrong side, or walks
     off the edge for drops. `a.route` stores the airborne steering/landing
     target; the existing `!a.ground` branch simply steers toward it until
     landing, even if the combat target changes mid-flight.
   - `think`, `steer`, `guideRunner`, tactics and simulation were not edited.
   - Gap timing (`lead = 24` when margin ≥ 30, otherwise 0), cargo windows and
     climb thresholds were aligned with the legacy ridge behavior. This keeps
     the seeded full-match reward test and all ridge balance/trial/delivery
     tests intact while route decisions still come from the graph.

4. **Exports for tooling/tests.** `routeGraph(level, speedClass)` returns a
   plain read-only snapshot of runs and portals; `navigate` signature,
   `RouteActor`, `RouteGoal` are unchanged.

## Behavior per arena

- **Ridge:** 11 runs / 36 light portals (4 climb, 13 gap, 16 drop, 3 pad) —
  start decks jump the 190 px wells to the main run, roof chains connect by
  gap/drop/gap/drop, and start pads throw bots onto the roofs. Heavy: 23
  portals (4 climb, 3 gap, 16 drop), trunk (base, both start decks, main run)
  connected via wells/drops; roofs are not required for sites.
- **Foundry:** 9 runs / 34 light portals (4 climb, 8 gap, 6 leap, 14 drop,
  2 pad). Bots leap from the mezzanine onto both lofts and from the start
  decks onto the coal balconies, cross loft↔crane by gap, use start pads as
  an alternative balcony route, vault capacitor cells and crouch under the
  two flue boxes. Heavy bots connect base/start decks/main and both lofts but
  cannot clear the 240 px loft→crane gap; crane stays a light-only showpiece.
- **Reactor:** 8 runs / 24 light portals (4 climb, 4 gap, 4 leap, 10 drop,
  2 pad). Bots jump crown/box gaps, leap from the start decks onto both side
  pockets, take the pod pads to both ring galleries (slow h-3 cannot clear the
  220 px crown→ring leap, so pads are the guaranteed route), and drop back
  from pockets/rings to the main run/base. Heavy: 22 portals (4 climb, 4 leap,
  12 drop, 2 pad); heavy bots also reach the rings through the pads (short
  steering distance) and all trunk runs.

## Verification and measured metrics

- `routes.graph.test.ts` (14 tests): run extraction/floor coverage for all
  three arenas, strong connectivity (light: every run; heavy: base + spawn +
  objective trunk), portal validity, kind/count invariants, per-level well,
  loft/crane/pocket/ring/pad assertions, mirror symmetry of foundry/reactor
  portals around arena centre, WeakMap cache behavior.
- `routes.simulation.test.ts` (9 tests): direct `navigate`+`move` with the
  real Fighter physics — all 5 bot slots reach all 3 sites within 20 s on
  every arena (measured worst: ridge 14.0 s, foundry 13.8 s, reactor 12.2 s);
  h-1 and h-3 bots (lightest and slowest) reach every upper route listed per
  arena, including pad launches (asserted `padPresses > 0`); an all-bot
  `createMatchKernel` domination match on each arena captures all three
  points (both teams score, first capture < 15 s, ≥ 3 bots capture).
- `tests/levels.test.ts` extended with graph connectivity/objective coverage
  for every arena; original 14 collision/path tests untouched and passing.
- Legacy suites `tests/v4`, `tests/v12`, `tests/v13` pass unchanged
  (seeded full match, 12 trial routes across 3 arenas × 4 heroes, heavy
  crystal deliveries across ridge, etc.).
- Baseline comparison, same harness (fresh match per bot/site, 6 bots minus
  dead others, `navigate`+`move` at 1/180 s), old ridge-shaped function vs
  new generic graph:

  | arena   | old reached | old avg / worst | new reached | new avg / worst |
  |---------|-------------|-----------------|-------------|-----------------|
  | ridge   | 15/15       | 7.93 s / 12.85 s | 15/15       | 8.64 s / 13.51 s |
  | foundry | 15/15       | 8.97 s / 13.42 s | 15/15       | 9.09 s / 13.73 s |
  | reactor | 15/15       | 8.44 s / 11.82 s | 15/15       | 8.51 s / 11.96 s |

  (Before numbers are exact from the legacy function; new numbers were
  measured with the generic graph just before the final ridge timing
  alignment, which only moves gap takeoff/cargo-vault windows closer to the
  legacy timing and preserves all site-time assertions (< 20 s per bot/site).
  Old navigation
  never reached upper lofts/rings/roofs/pockets directly: 0 upper routes;
  new: 28/28 upper-route checks succeeded in the probe, all with pads where
  required.)

## Consequences / limitations

- Bots now route through the graph on all three arenas; no ridge coordinates
  exist in the navigator. Combat (`think` fire/shield behavior), orders and
  tactical waypoints are unchanged.
- Heavy cargo carriers intentionally cannot reach the foundry crane and use
  the slower base/well route instead of direct 190–210 px gap jumps; this is
  a physical envelope (115 u/s × jump airtime), not a stuck state — their
  trunk/site routes are connected and tested.
- The graph is platform-level, not a mesh/steering solver: aim in the air is
  a single horizontal target, ramps are treated as continuous walks, and
  enemies hovering in front of nothing are approached by horizontal goal.x
  fallback. Fine-grained combat movement inside a zone remains `think`'s job.
- A new arena automatically gets walking/jump/fall/climb/pad edges from its
  `LevelConfig`; unusual geometry (moving platforms, breakable floors, slopes
  steeper than a jump envelope) would need new portal kinds.
- Internal `tsc --noEmit` currently also reports unrelated WIP errors under
  `src/ui/settings/accessibility-copy.ts` owned by the parallel campaign/i18n
  slice; the AI/levels files type-check cleanly. This closes arena AI quality
  only — G3 overall is still open (missions/acts, bosses, EN, device QA).
