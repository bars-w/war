---
name: game-performance
description: "Profile and optimize browser Three.js games: draw calls, instancing, static batching, LOD, culling, textures, shaders, pools, shadows, mobile limits and GPU cleanup. Use for frame-time or memory work; triggers: оптимизация, FPS, производительность."
---

# Game Performance

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. Measure first; optimize the actual bottleneck, not every technique at once.

## Budget and baseline

- Agree on target FPS, resolution/DPR, quality tier, device classes, and the representative scene. Asset budgets do not replace a frame budget.
- Starting guides: Low ≤60–100 calls and 80–150k triangles; Mid ≤100–180 calls and 200–350k; High ≤~300 calls and ≤750k; Ultra ≤~500 calls and ≤~1.2M. Calibrate, don't worship these.
- Measure the production build at fixed camera, seed, state, and duration. Warm up shaders/assets, then record several runs: median, p95, and hitches.
- Record `renderer.info.render.calls/.triangles/.points/.lines` and `renderer.info.memory.geometries/.textures`. They are diagnostics, not GPU time.
- For 60 FPS the frame budget is 16.7 ms including browser work; leave headroom for spikes/GC. 30 FPS gives 33.3 ms. Report the target and context.
- Headless/CI software rendering is correctness evidence only—not phone FPS or thermal proof. See [game-browser-qa](../game-browser-qa/SKILL.md) and [game-device-adaptation](../game-device-adaptation/SKILL.md).

## Cut draw calls

- Share geometry and material instances across repeated props. Unique materials multiply submissions; batch by compatible material.
- Use `InstancedMesh` for many copies of identical geometry/material (vegetation, bolts, sparks, debris). Set matrices once for static sets or on spawn for dynamic ones; update `instanceMatrix.needsUpdate` only when changed; use `count`; fix bounds/culling.
- Merge only rigid, static, non-animated meshes sharing a material. Never merge skinned/morphing meshes, movement hinges, independently interactive objects, or things needing separate transforms.
- Keep movable/animated parts as separate named nodes from authoring time. Merge/enable instancing for repeated runtime copies when measured.
- Instance/material colors can replace many hue variants; avoid per-prop unique materials and per-frame new materials.
- Remove off-screen tiny props/duplicate decor. Test whether merging blocks culling or increases overdraw before keeping it.

## Geometry, LOD, culling

- Spend triangles on silhouette/deformation visible at gameplay distance. Cut hidden faces, microscopic bevels/hardware, and subdivision never seen.
- Use LODs for repeated/distant assets, not every hero. Switch by projected size/distance with hysteresis; verify silhouettes/materials and no visible popping. Billboards/impostors fit dense distant groups, not inspected objects.
- Rely on frustum culling with correct bounds. Check/recompute bounds after edits, skinning, or instance transforms; oversize wastes work, undersize pops objects.
- Chunk large worlds so off-screen sets are excluded. Add portal/occlusion logic only if profiling shows submit/vertex cost. Pause or stagger noncritical distant animation; never pause gameplay timers.
- Overdraw matters: transparent foliage/cards, stacked particles, large translucent layers, and full-screen passes can cost more than their triangle count suggests.

## Textures, shaders, and memory

- Size textures to on-screen need: 1–2K close hero surfaces, 256–512 distant props. Share atlases/tiling materials. Use mipmaps for minified textures and anisotropy only where needed.
- KTX2/Basis compression lowers download/decompressed memory only when the pinned loaders, transcoder, and offline pipeline exist and are verified. Count unique GPU texture memory, not summed file sizes.
- Pre-warm/compile needed shader variants before gameplay; avoid first-use materials/programs mid-action. Keep the material/feature matrix small and verify compile APIs against pinned Three.js r188.
- Dispose what you own: geometry, material, texture, render target, custom GPU buffers. Removing from scene is not disposal. Shared assets need one owner/ref-count, not every view disposing the same handle.
- Define asset-cache vs view ownership. On restart, `renderer.info.memory.*` and JS heap must return to baseline; watch for leaking listeners/RAF as well as GPU handles.

## Avoid hitches and wasted CPU

- Preload/first-use warm required assets/effects behind a loading state. Don't decode large images or compile effects during combat.
- Pool bullets, pickups, particles, damage numbers, audio sources: reuse, reset all state, cap size, deactivate instead of create/dispose per event.
- Avoid allocations in hot loops: no per-frame vectors/matrices/arrays/closures; reuse scratch objects. Profile JS/GC before micro-optimizing.
- Update only active/present systems while paused/hidden, preserving pause semantics. Animation mixers advance once per rendered frame with clamped dt; skinning cost scales with vertices/bones.

## Shadows, post, mobile, adaptive quality

- Cast shadows only from meaningful nearby objects; tighten shadow-camera bounds; use the smallest acceptable map; update static shadows less often or bake where the pipeline supports it. Never enable cast/receive by reflex.
- Postprocessing is multiple full-screen passes. Keep only effects that earn their art-direction role; scale resolution/samples/levels or disable passes on low tiers. Keep UI crisp outside the 3D pass.
- Mobile: cap DPR/render scale, reduce post/shadows/particles/texture detail, and monitor thermal degradation via real-device runs. Use tiers and adaptive resolution, not UA/GPU blacklists.
- Adaptive resolution changes pixel ratio/render target scale within tier bounds with hysteresis and debounce; keep CSS size/pointer mapping correct. Update once, not every frame.
- Verify performance fixes visually: a faster frame with broken silhouettes, shadows, or missing feedback is not a win. Use [visual-quality-review](../visual-quality-review/SKILL.md).

## Diagnose before and after

- If lowering render resolution helps sharply, investigate pixels/overdraw/post/shaders. If reducing calls helps, keep batching/culling. If neither moves, inspect JS/GC, physics, UI/layout, asset decode, or timer contention.
- Change one high-leverage thing, remeasure identical conditions, and record before/after numbers plus tier/device/caveats. Budget tables, lifecycle checklist, and report format: [references/performance-checklist.md](references/performance-checklist.md). Related: [game-materials-texturing](../game-materials-texturing/SKILL.md), [game-asset-pipeline](../game-asset-pipeline/SKILL.md), imported `threejs-performance`.
