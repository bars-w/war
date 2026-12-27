---
name: blender-game-art
description: "Author finished game-ready assets in Blender 5.x via headless Python: modeling, topology, normals, UVs, baking, collisions, pivots, GLB export and preview checks. Use for GLB creation/rework; triggers: моделирование, Blender, ассеты."
---

# Blender Game Art

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. Read `art/STYLE.md` and the asset's gameplay role/budget. Author finished, readable forms—not raw primitive dumps.

## Decide the runtime job first

- Classify: static rigid prop/environment, repeated instanced prop, separately movable part, skinned/animated character, or collision proxy. This drives separation, topology, pivots, and export.
- Set budgets before detail: starting guide 8–25k triangles for a hero prop, 0.5–4k for repeatable kit/background pieces, 1–3 materials; calibrate to camera distance/tier and [game-asset-pipeline](../game-asset-pipeline/SKILL.md).
- Judge silhouette at the gameplay camera. Detail no one can see is wasted geometry.
- Showcase pattern: the Blender-authored lighthouse GLB is `public/assets/models/skyward_beacon.glb`; the wind-up robot player is procedural. Use the right authority per asset—don't assume every character/character part is skeletal.

## Keep source and runtime separate

- Sources/generators live under `art/blender/` (e.g. `<asset>.blend`, `build_<asset>.py`); previews under `art/references/previews/`; runtime GLBs under `public/assets/models/`.
- Never ship `.blend`, preview renders, reference boards, bake caches, or WIP variants in `public/`/production. `.blend` is the editable master; `.glb` is optimized delivery.
- Prefer reproducible scripts for geometry/naming/materials/export. If manually saving, record how the GLB was produced.
- Choose [character-modeling](references/character-modeling.md), [environment-modeling](references/environment-modeling.md), [hard-surface-modeling](references/hard-surface-modeling.md), [stylized-art](references/stylized-art.md), [low-poly-art](references/low-poly-art.md), [modular-assets](references/modular-assets.md), or [procedural-assets](references/procedural-assets.md) as relevant.

## Model in deliberate passes

1. **Blockout:** proportions, landmark silhouette, ground contact, scale, pivot; compare front/side/three-quarter and gameplay camera.
2. **Secondary forms:** taper, mass balance, beveled structure, architectural logic, readable negative spaces, layered parts. The lighthouse should read as lantern/housing/gallery/base assembly, not a cylinder on a cube.
3. **Detail:** macro panel breaks, trim, braces, functional accents, material boundaries before micro ornament. Detail density follows gameplay distance.
4. **Surface:** deliberate UVs/texel density, glTF-friendly materials, baked maps. Procedural node graphs do not automatically survive GLB.
5. **Optimize/validate:** apply transforms, clean topology/normals/weights, remove helpers from export, inspect, preview, integrate.

## Contracts that prevent runtime bugs

- Stable ASCII names: `SM_<Asset>_<Part>` static; separate `SM_<Asset>_<MovingPart>` for movable pieces; `NODE_<Asset>_<Purpose>` for anchors/empties; `COL_<Asset>_<Part>` for collision proxies; `M_<Family>_<Variant>` materials; `T_<Asset>_<Map>` textures.
- Clip names are contracts too. The showcase uses baked `Beacon_Spin`; preserve exact exported action/clip names and inspect them.
- Blender is Z-up; glTF is +Y-up. Export +Y up, document/test forward axis, and use consistent real scale (typical 1 unit = 1 m).
- Apply rotation/scale to meshes; fix mirrored/negative scales and unintended parent transforms. Place static pivots at ground-contact center; movable pivots at hinges/axles/rotor center; character root at ground.
- Never merge across moving parts, skinning, morph targets, toggleable pieces, or interactive/collision needs. Static rigid meshes sharing material may merge for runtime batching.

## Surfaces and structure

- [topology](references/topology.md): edge flow for deformation, clean rigid forms, no shading-breaking n-gons/slivers. [normals](references/normals.md): winding, smooth/weighted normals, applied transforms; bevels/weighted normals help only when forms are designed.
- [uv-unwrapping](references/uv-unwrapping.md): deliberate seams, consistent texel density, packing margins, no accidental overlaps; no default primitive UVs on finished assets.
- glTF-friendly Principled materials: base color, metallic, roughness, normal, occlusion, emission. Bake procedural noise/gradients for portable GLB; see [texture-baking](references/texture-baking.md) and [game-materials-texturing](../game-materials-texturing/SKILL.md).
- Bake high-poly detail only as needed. Verify tangent-space normal convention, padding, color spaces, and actual render result.

## Run Blender 5.x headlessly

```powershell
node D:\gamedev\gamekit\tools\blender\run.mjs --script art\blender\build_beacon.py --json -- --out public\assets\models\skyward_beacon.glb
```

- `run.mjs` flags: `--script`, optional `--blender`, `--timeout`, `--cwd`, `--quiet`, `--json`; pass script args after `--`. It launches background/factory startup with Python exit code. Use `--help`/current tool output for installed truth.
- Verify Blender 5.x APIs before use: operator ids/properties, modifier props, node sockets, Principled inputs, bake/glTF export keyword arguments can differ from older versions. Introspect in a tiny background probe or feature-detect and fail loudly. See [blender-python](references/blender-python.md).
- Scripts stay deterministic: fixed seeds, explicit names/collections, no wall-clock names, scoped deletes only, logs of Blender version/args/output. No interactive GUI/add-on dependency.
- Blender MCP is optional only if already configured; CLI/Python is the baseline. No global installs or network need.

## Export, inspect, preview

1. Export a self-contained `.glb` with Blender's installed glTF exporter. Verify 5.x flags for GLB, +Y up, apply modifiers, normals/tangents, embedded images, cameras/lights exclusion, skins/animations/action names. See [glb-export](references/glb-export.md).
2. Collision is an explicit runtime contract, not automatic glTF behavior. Author simple proxies when used, name them `COL_*`, and agree with the loader whether they are exported or generated in code. See [collision-meshes](references/collision-meshes.md) and [pivots-and-origins](references/pivots-and-origins.md).
3. Inspect structural output: `node D:\gamedev\gamekit\tools\blender\inspect_asset.mjs public\assets\models\<asset>.glb --json --require-clean` (drop `--require-clean` only when warnings are reviewed).
4. Render previews: `node D:\gamedev\gamekit\tools\blender\preview.mjs --input public\assets\models\<asset>.glb --out art\references\previews\<asset> --engine CYCLES --prefix <asset>`. Use CLI `assets check` / `assets preview` for project-level checks with supported arguments.
5. Inspect actual images: hero three-quarter, front/side/back, top/detail, action poses for rigged assets, and in-engine gameplay view. Tool success is not visual approval; see [visual-quality-review](../visual-quality-review/SKILL.md).
6. Report what ran and what passed. Delivery gate: scaled/oriented/applied transforms; designed silhouette, topology/normals/UV/materials valid; skin/clips/movable nodes correct; collision contract tested; budgets met; no source/previews shipped.
