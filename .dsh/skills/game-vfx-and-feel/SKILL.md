---
name: game-vfx-and-feel
description: "Design gameplay feedback and VFX: particles, trails, impacts, decals, hit flash, squash/stretch, recoil, camera shake, reduced motion and weak-device scaling. Use for game feel; triggers: VFX, эффекты, отклик, сочность, тряска камеры."
---

# Game VFX and Feel

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. Feedback makes cause and effect legible and satisfying; it never becomes the rule system.

## Drive presentation from committed facts

- Rules emit typed events (`Jumped`, `Landed`, `SparkCollected`, `Damaged`, `BeaconCharged`).
- A presentation layer maps events to particles, trails, sounds, flashes, shakes, UI pulses, and transitions.
- One accepted action produces one feedback beat. Deduplicate rewards in rules before celebration; presentation doesn't decide value.
- VFX must not delay, cancel, or authorize gameplay. Gameplay state commits first; visuals may catch up.
- Missing cosmetic assets may remove polish, not break the loop. Keep simple fallback cues (scale pulse, emissive flash, HUD text) when heavy effects are off.

## Shape an event: anticipation → impact → settle

- Give meaningful actions a readable sequence: brief telegraph/build-up, contact accent, follow-through/decay. Match timing to tone; avoid single-frame noise and long unskippable flourishes.
- **Collectibles/rewards:** reserved glow color, crisp burst, short trail toward player/HUD, scale pop, restrained counter pulse. Object disappearance aligns with reward event; no lingering active-looking pickup.
- **Hits/impacts:** directional sparks/debris along contact normal, brief hit flash/emissive pulse, recoil/squash, optional decal. Hit-stop only if gameplay time policy supports it. Keep silhouettes visible.
- **Jump/land/movement:** takeoff/landing squash, dust ring, fall stretch, turn lean. Apply squash/stretch to a visual node/root, never the collision shape; settle promptly.
- **Destruction/explosions:** staged flash, expanding burst, debris, smoke, decal/afterglow. Logic removes/updates the object atomically; cosmetic fragments never imply remaining damage/collision.
- **Pickups/transitions:** scale, fade, slide, or energy flow. Menu/hud transitions stay fast and focused; see [game-ui-design](../game-ui-design/SKILL.md).
- **State cues:** combine flash/shape, sound, and HUD change so no-action, damage, shield, and reward read without relying on color alone.
- **Interactive animations:** hover/focus/press/hold/charge responses on controls and world objects give immediate embodied feedback, without implying an action completed before its committed state.
- Do not use every effect for every action. Establish a restrained language and exaggerate only high-value moments.

## Bound, pool, and own effects

- Pool or instance particles; cap live count, emission rate, lifetime, and overdraw. Reset position, velocity, age, color, scale, visibility, and parent on reuse.
- Trails sample past positions only while active, have capped samples, and clear history on reuse/teleport.
- Additive glow only where it won't white-out shapes or hide hazards. Alpha cards need sorting/overdraw control.
- Decals cap active count, align to surface with small offset, fade/expire, and never z-fight or obscure gameplay markings.
- Hit flash temporarily boosts emissive/color or uses overlay; restore originals. Shared materials need cloned/per-instance handling with clear disposal ownership.
- Recoil/squash/glow pulses use bounded, frame-rate independent curves and clamped dt; clear transient offsets on pause/restart/pool reuse.
- Every effect has an owner: spawner, coordinate space/parent, lifetime, pool, cleanup. Never grow scene nodes/listeners per shot.

## Keep camera shake and feedback safe

- Camera shake is additive presentation on a separate offset/rotation layer: small amplitude, smooth decay, restore base every frame. Never inject into gameplay aim, camera collision solve, or saved state; coordinate with [game-camera](../game-camera/SKILL.md).
- Respect reduced motion (OS and/or in-game): replace large shakes, zooms, flashes, and rapid particles with small fades/pulses/icons/audio while preserving state information. Do not merely delete confirmation.
- Avoid strobing, full-screen white flashes, and repetitive high-contrast patterns. Combine color with shape, motion, icon/label, and audio.
- Weak devices scale cost, not meaning: particle count, decal/trail budget, secondary bounces, post/bloom, actual light flashes, shake amplitude. Every tier still confirms each gameplay event.
- Prefer fewer/bigger readable effects over faint particle soup. Gate expensive bloom/extra real lights before dropping core hit/reward cues. See [game-performance](../game-performance/SKILL.md).

## Respect pause and lifecycle

- Pause freezes/hides world VFX consistently with the pause reason; UI still updates. Slow-mo uses its own presentation clock and never changes gameplay timing.
- Restart/scene exit clears active pools, trails, decals, shake offsets, and timers before new effects begin.
- Bind effects to actor generation/pool slot so a stale burn/trail cannot follow a reused object.
- Audio alignment uses the same committed event; don't play reward audio twice for a duplicated collision callback.

## Verify feel

1. Trigger each meaningful action and failure (jump/land, collect, hit/no-action feedback); inspect action frame, ~100 ms after, and settle via captures/video.
2. Check promptness after input/event, clear attribution, player/hazard/cursor visibility, and clean ending. Logs don't prove this; actual images do.
3. Repeat with pause, restart, rapid-fire, overlapping pickups, resize, tier switches, and reduced motion. Watch pooled instances/trails/shake for leftovers.
4. Check draw/pass/particle counts and budgets on configured profiles. Headless results don't prove physical-device feel.
5. Report inspected states/build/tier and any missing/disabled effects. Related: [gameplay-engineering](../gameplay-engineering/SKILL.md), [game-animation](../game-animation/SKILL.md), [game-art-direction](../game-art-direction/SKILL.md).
