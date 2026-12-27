---
name: game-camera
description: "Design and verify game cameras: perspective vs orthographic, follow, damping, collision, bounds, adaptive framing across aspects, transitions and competitive fairness. Use for camera or framing work; triggers: камера, ракурс, кадрирование, обзор."
---

# Game Camera

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. The camera is a gameplay instrument: it frames decisions and keeps the avatar legible; it never decides rules.

## Choose a mode for the mechanics

- **Follow third-person:** orbit/follow distance, target offset, yaw/pitch limits, height bias. Good for action/exploration; aim/action direction must feel predictable.
- **First-person:** eye/head anchor, tight near plane, camera-relative aim, minimal bob/shake. Handle slopes/stairs, occlusion, motion sensitivity separately.
- **Top-down/isometric/orthographic:** fixed or controllable yaw, zoom bounds, consistent projection. Suits tactics/readability; check tall-object occlusion and ortho clipping.
- **Side/2D/fixed rail:** frame jump arcs, landing, hazards. A static 16:9 composition often fails portrait; add look-ahead/dead zones only when they serve play.
- Record mode/target/limits in the rig; states like normal, cinematic, transition, modal are explicit. One rig owns the active camera transform.

## Frame what matters

- Identify must-see elements per moment: player/facing, upcoming platform/hazard, collectibles, objective. Frame action ahead of travel, not just the avatar.
- Use target offset and clamped velocity look-ahead to create space in travel direction. Prevent swinging when stopping; reset on teleport/restart.
- Keep player readable and clear of HUD/touch zones. Portrait may have ample vertical field but narrow horizontal: adjust distance/FOV/offset to show lateral threats/goals.
- Three.js perspective FOV is vertical; wide aspects reveal more horizontally. Typical gameplay vertical FOV is roughly 45–70° depending on genre—avoid extreme distortion. Orthographic camera size must adapt to aspect.
- Set near/far planes as tight as practical for depth precision; ensure gameplay objects/effects don't clip at min zoom or near walls.

## Move smoothly with explicit timing

- Use frame-rate independent damping (`1 - exp(-k*dt)`) or a critically damped spring for follow, rotation, zoom, FOV. Avoid per-frame lerp constants.
- Smooth position/rotation independently with limits; suppress target noise via dead zone/filtering without making control floaty.
- First-person attachments may follow rigidly only when appropriate; world objects use world collision. Camera bob/shake never changes authoritative movement/aim.
- On restart, scene change, or large teleport, snap/reinitialize rig intentionally. Use fade/cut for transitions a smooth interpolation would drag through geometry.

## Handle collision and bounds

- Compute desired follow position, then sweep/cast from target/pivot toward it against explicit camera blockers. Pull in before the first hit, keep a margin, and prevent wall clipping/backface peeking.
- When blocked, prefer drawing closer over clipping through walls. If too close, fade/hide avatar head or full mesh; restore smoothly when clear.
- Tag camera blockers separately from optional decorative geometry and gameplay colliders. Sweeps should not rely on skinned/animated meshes.
- Bound orbit/vertical positions inside level/camera volumes so the camera stays out of terrain, ceilings, and outside-room voids. Recovery from one obstacle must not push into another; test corners/doorways.
- Add shake/VFX after collision resolution; never store shake in the base pose or save state. See [game-vfx-and-feel](../game-vfx-and-feel/SKILL.md).

## Adapt framing across aspects

- Define reference framing at a baseline aspect (e.g. 16:9); solve for target coverage by aspect. For narrow aspects, increase distance or vertical FOV/adjust offset to preserve needed horizontal play width without over-zooming.
- On ultrawide, extra peripheral context is fine only if it doesn't grant fair-play advantage. Clamp horizontal effective view or letterbox where required.
- Test phone portrait/landscape, 4:3/16:10, 16:9, 19.5:9/21:9, browser zoom/iframe sizes. Update projection aspect and renderer canvas together on container/visual-viewport resize.
- Keep framing presets in config/rig data (distance, height, FOV, offset), not scattered magic numbers. Ensure HUD/touch safe areas don't cover target.
- Opening a large panel may reduce usable view; reframe smoothly and restore without a snap.

## Keep competitive play fair

- Players on different aspects/devices should not see more tactically relevant area. Cap horizontal advantage or fix competitive framing.
- Speed-based FOV, recoil, hit flinch, zoom punches are cosmetic; they must not enlarge aim/detection cones or be asymmetric by input device. Offer reduced-motion alternatives without making them a competitive penalty.
- For split-screen/spectator/cinematic modes, define camera/input ownership. Spectator tools must not leak forbidden info into live play.
- Keep aim sensitivity reasonably consistent across FOV changes; if cursor/right-stick maps to rays, test at extremes and state the rule.

## Verify camera as a feature

- Unit-test damping/follow math, aspect/FOV framing, look-ahead clamps, and snap/reset with manual dt.
- In browser move through corners, under overhangs, along walls, at jump apex/landing, rapid camera input, max zoom, teleport/restart. Inspect actual frames for clipping, pops, disorientation, hidden pickups.
- Capture same beats at every target aspect/tier; record build, viewport, camera mode/values, artifact. Smooth code with bad framing fails. Related: [game-device-adaptation](../game-device-adaptation/SKILL.md), [game-architecture](../game-architecture/SKILL.md), [visual-quality-review](../visual-quality-review/SKILL.md).
