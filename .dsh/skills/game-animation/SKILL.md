---
name: game-animation
description: "Author and integrate game animation: rigs, skinning, clips, timing principles, loops, blending, state machines, procedural motion and Three.js AnimationMixer. Use for character or prop motion; triggers: анимация, скелет, риг, AnimationMixer."
---

# Game Animation

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. Motion must read at the gameplay camera; clips are tools, not a score of complexity.

## Assign one authority per transform

- Use **baked skeletal clips** for characters/creatures, **baked object clips** for mechanical parts, and **procedural motion** for parametric follow-through, bobbing, aiming, or code-built characters.
- Never play a baked clip and add procedural rotation to the same transform. Gameplay owns game state/time; animation owns visual pose/transforms.
- Showcase split: the lighthouse GLB carries baked `Beacon_Spin`; the wind-up robot player is procedural. Preserve node/action names and follow each asset's actual ownership.
- Gameplay events (`Jumped`, `SparkCollected`) originate in rules. Cosmetic footstep/flash animation hooks follow those facts; animation events never grant rewards or decide hits.

## Rig and skin

- Keep clean rest pose, applied scale, root at ground, clear forward/up axes, named hierarchical bones. Exclude unnecessary constraints/helpers unless baked or needed.
- Skin with normalized weights, about four influences per vertex for WebGL. Put loops at shoulder/elbow/hip/knee/neck, eliminate unweighted vertices, test extreme bends/crouches/reaches for collapse and clothing intersections.
- Add facial/finger/detail bones only if gameplay camera sees them. Mesh density should follow deformation.
- Inspect exported GLB for skeleton, joints, skin, clip names/durations, bounds. See [blender-game-art](../blender-game-art/SKILL.md) for authoring.

## Apply animation principles

- Pose-to-pose: establish strong silhouettes at extremes, then breakdowns/timing. The pose must read at gameplay scale, not only in a close studio view.
- **Anticipation:** brief opposite motion before jump/hit/launch. Keep it compatible with responsive input; game start timing stays in rules.
- **Timing/spacing:** clear fast action, accent at contact/extremes, slower settle. Avoid uniform linear motion; use eases/arcs where weight demands.
- **Follow-through/overlap:** delayed secondary motion (antenna, cloth, trailing sparks) after the main body stops. Offset parts slightly; don't let secondary motion obscure action.
- **Squash/stretch/exaggeration:** amplify silhouette/weight without lying about collision/hit locations. Rigid hard-surface parts shouldn't rubber-band without mechanical reason.
- **Secondary action:** breathing, bob, recoil, glow pulsing—low-priority layers that don't mask telegraphs.
- Review in motion at real speed and stepped frames. Fix silhouette/arcs before curve polish.

## Loops, root motion, transitions

- Seamless loop: first/last pose, tangents, and derived values match at wrap; avoid duplicated hold frames causing hitches. Verify actual sampled clip duration in Three.js.
- Record clip contract: exact name, duration, loop type, in-place vs root motion, required bones/events, intended timeScale. Keep names stable through export.
- **Root motion:** if clip carries world displacement, gameplay extracts/applies it once through collision/movement; code must not also translate for input. In-place clips pair with code movement; check foot sliding against speed. Define horizontal root handling for turns/jumps.
- Locomotion transitions start from compatible velocity/foot phase where visible. State-driven rules, not timer piles; priorities e.g. death/hit > jump/action > locomotion > idle.
- One-shots enter, play, and either clamp or hand back. Interrupt/cancel windows live in gameplay state. Pause must not let clips advance or complete while gameplay is paused.

## Three.js AnimationMixer integration

- Load exported clips from the GLB and validate exact names at startup. Use one `AnimationMixer` per animated root; don't update the same mixer from multiple views or per fixed tick plus render frame.
- Configure loops explicitly: `THREE.LoopRepeat` for cycles; `THREE.LoopOnce` + `clampWhenFinished` for one-shots. Set action weight/timeScale/duration deliberately and call `.play()`.
- For crossfades, start/reset target and fade from current using the pinned r188 APIs; avoid popping by pre-warming poses. When timing is critical, sync by phase/state rather than blind fixed seconds.
- `finished` callbacks belong to the actor/generation that started the action. Guard stale callbacks after pooling/restart; remove listeners and stop/uncache actions+roots on destroy. Dispose only owned resources.
- `mixer.update(dt)` once per rendered frame with clamped dt and presentation time policy. Slow-mo/hit-stop must not alter cooldown/reward rules unless explicitly coupled.
- Pause reasons (`menu`, `ad`, etc.) gate mixer updates; keep bind/rest transforms sane when paused/hidden.

## Blending, procedural motion, IK

- A small explicit animation state machine (idle/locomotion/jump/fall/land/hit) beats scattered crossfade timers. Blend actions by weight; additive layers need documented masks and verified Three.js support.
- Procedural motion: frame-rate independent springs/damping (`exp`), distance/time-based phase, clamped angles, reset on teleport/pool reuse. Separate visual randomness from gameplay RNG.
- IK only when needed: foot placement on slopes/stairs, hand contact, look-at. Clamp targets/joint limits, blend in/out, keep knees/elbows stable, disable when irrelevant. IK is visual, never collision authority.
- Avoid additive motion fighting root/transform ownership; masks should exclude root/world-displacing bones where needed.

## Verify

- Watch loops ≥3 cycles; start/stop, rapid cancel/reverse, hit interruption, pause/resume, restart, teleport, one-shots from idle/running. Check pops, penetration, sliding, and restored pose.
- Test target FPS profiles where sim supports, quality tiers, reduced motion, aspects. Inspect captured frames/video and exported skeleton/clip data; clip existence/duration alone is not visual proof.
- Report builds/profiles inspected and what remains unverified. Related: [gameplay-engineering](../gameplay-engineering/SKILL.md), [game-vfx-and-feel](../game-vfx-and-feel/SKILL.md), [game-performance](../game-performance/SKILL.md).
