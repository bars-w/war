---
name: environment-art
description: "Build readable, atmospheric game environments: composition layers, landmarks, routes, visual storytelling, modular terrain, vegetation, architecture, set dressing and density. Use for level art; triggers: окружение, левел-арт, композиция мира."
---

# Environment Art

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. Read `art/STYLE.md`, gameplay loop, and camera constraints. An environment is a play space with mood, not a prop gallery.

## Design around play

- Sketch the critical route first: spawn, first read, traversal beats, objectives, hazards, rest points, vista. Ensure interactables are visible from the normal camera.
- Separate **critical path** (clear goal), **optional space** (exploration/reward/risk), and **backdrop** (depth, no collision promise). Not every surface deserves equal detail.
- Provide affordances: paths show direction, ledges imply traversal only if supported, light/trim marks interactive foci, sightlines frame choices. Don't imply mechanics the game lacks.
- Build a grayblock/top-down route plan at player scale. Test movement, camera clearance, landing zones, spawn-to-goal readability before decorating.
- For a floating sky island, design the underside silhouette too: layered rock, hanging roots/ropes, broken edges, cloud depth. Walkable top must read differently from non-walkable edge.

## Compose in depth layers

- **Foreground:** sparse framing silhouettes/edges/props/particles; never hide avatar, route, or critical hazards. Keep camera-colliding clutter off the main path.
- **Midground:** gameplay space, platforms, landmarks, interactables. Spend most geometry, lighting clarity, and contrast here.
- **Background:** distant islands, peaks, clouds, skyline. Lower contrast/texture frequency, simplified shapes, value/atmosphere shift for depth and scale.
- Use overlap, occlusion, scale cues, perspective, haze, and light falloff—not just a skybox gradient. Check thumbnail and grayscale at the real camera.
- Balance asymmetry and negative space. A large calm sky/cloud field can make a small beacon monumental; don't fill every gap.

## Make landmarks and routes readable

- Primary landmark: distinctive silhouette, visible from key approaches, anchored in world logic. Secondary landmarks aid direction/distance; tertiary detail rewards looking.
- Give routes rhythm: repeated motifs, sightline to goal, light pools, broken path edges, elevation echoes. Vary direction/height without hiding the next step.
- Reserve strongest contrast/saturation/signal color for interactables, hazards, exits, objectives. Ambient decoration must not compete with sparks or danger telegraphs.
- Compose reveals at real beats: spawn, turn, jump apex, objective approach. Solve composition in blockout instead of adding detail over a weak frame.
- Use redundant cues (light + shape + silhouette + placement), not color alone. Check grayscale and weak tier.

## Tell stories through causes

- Put wear where use happens: scuffed thresholds, repaired rails, patched fabric, chipped handles, dust on up-facing surfaces. Wear should be plausible, not uniform noise.
- Cluster functional props by activity/chronology (maintenance corner, old control station, newer repair, aftermath). Give the place history, not random scatter.
- Make architecture/machinery plausible: supports meet ground/rock, roofs shed rain, machinery has linkages, paths connect doors. Avoid floating parts and purposeless intersections.
- Carry a few motifs from the art bible (lantern shapes, scroll curves, maker's marks) across environment/material/UI. Too many unrelated motifs read as asset soup.
- Keep narrative props secondary to play cues; reward looking without misleading navigation or affordances.

## Terrain, vegetation, architecture as systems

- Terrain/islands: block walkable planes and silhouette, then shelves, erosion, cracks, strata, supporting undersides. Separate walkable collision from decorative rock.
- Modular kits: consistent grid/scale/pivots/connectors; vary orientation/combinations within rules. Break joints with trims, footing, terrain overlap, or cover; no gaps/z-fighting.
- Architecture: strong roof/portal/silhouette shapes, structural rhythm, inset boundaries, believable door/window scale. Repeat for economy, break monotony at hero junctions.
- Vegetation: cluster by light/water/wind/slope logic; mix 2–3 canopy silhouettes, sizes, frequencies. Wind only on suitable separate/instanced assets, never baked into merged rigid meshes.
- Rocks/clouds: build large/medium/small families with directional rhythm, hero clusters and quiet gaps; avoid uniform blobs/even scatter.
- Use chunks, LODs, instancing/impostors deliberately; see [game-performance](../game-performance/SKILL.md) and [blender-game-art](../blender-game-art/SKILL.md).

## Distribute detail deliberately

- Put hero detail along the player path, interaction points, and landmark. At distance simplify geometry/texture frequency; let silhouette/value carry recognition.
- Use macro (landmarks/terrain), mid (architecture/props/clusters), micro (trim/scratches/decals/particles); each scale has a role. Avoid micro noise everywhere.
- Create rhythm: dense focal cluster → breathing room → secondary accent → reveal. Random scatter with seeded jitter is only a base; curate hero groups.
- Break repetition with variants, rotation, missing/replaced parts, wear/dirt patterns, temperature shifts. Keep gameplay-relevant instances unmistakable.
- Never hide collectibles, hazards, collision edges, or routes behind foliage/decor. Thin, move, or fade occluders.

## Sign-off checklist

- [ ] Spawn-to-goal route understandable at normal camera without metagame knowledge.
- [ ] Landmark hierarchy reads in thumbnail/grayscale; secondary detail doesn't compete.
- [ ] Foreground frames without blocking; background depth/atmosphere supports the view.
- [ ] Palette, shapes, wear, materials match `STYLE.md` across all layers.
- [ ] Terrain/props have believable scale, support, contact, and no unintended intersections.
- [ ] Gameplay objects/hazards remain readable on every background and weak tier.
- [ ] Collision matches apparent walkable surfaces; decor doesn't mislead.
- [ ] Modular reuse not robotic; seams/joints hidden; no z-fighting or visible LOD pops.
- [ ] Gameplay screenshots inspected via [visual-quality-review](../visual-quality-review/SKILL.md); record artifact/build/tier.

Related: [game-art-direction](../game-art-direction/SKILL.md), [lighting-and-lookdev](../lighting-and-lookdev/SKILL.md), [game-camera](../game-camera/SKILL.md), [game-asset-pipeline](../game-asset-pipeline/SKILL.md).
