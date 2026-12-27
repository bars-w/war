---
name: game-asset-pipeline
description: "Move art from source to runtime: Blender export, GLB validation, geometry/texture budgets, manifests, dependencies, licenses, previews and gated checks. Use for asset import/export or release; triggers: пайплайн ассетов, оптимизация моделей, манифест."
---

# Game Asset Pipeline

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. Moving art from source to runtime is a controlled, reproducible pipeline—not copying the newest `art/` file into `public/`.

## Separate source, evidence, and runtime

- `art/` holds editable sources (`.blend`, generators, high-poly/sculpt sources, source textures, references, `STYLE.md`) and review previews under `art/references/previews/`.
- `public/assets/` holds only optimized runtime artifacts actually referenced by the game: GLBs, compressed runtime textures, fonts, audio, runtime JSON.
- Showcase: `public/assets/models/skyward_beacon.glb` is runtime delivery; its `.blend` source, scripts, and previews stay outside public delivery.
- Never ship `.blend`, high-poly sources, preview renders/contact sheets, unused variants, bake caches, or reference images. Anything under `public/` is copied into the build—check `dist/` too.
- Update generator scripts and exported binaries together. Never hand-edit a GLB; regenerate and record source/Blender/tool version.

## Manifest, dependencies, licenses, budgets

- Maintain a manifest for every runtime asset: logical id/path, type, source/generator, owner, license/attribution, geometry/material/texture stats, clip names/durations, collision/attachment conventions, LODs, dependencies, preview refs.
- Use the repository's actual manifest format (may live in `config/` or be generated); inspect before adding. Do not create a competing schema.
- Map dependencies: models → materials/textures/skins/clips; materials → texture sets; scenes → model ids/collision. Missing textures, stale clip names, and orphan assets should fail validation, not appear as white/magenta surfaces.
- Record third-party source/license/attribution; never ingest unclear-license/private assets or send project assets to external services without consent. Preserve license text with the manifest.
- Set budgets by asset class/tier (hero vs repeatable kit vs background LOD; mobile vs desktop texture sizes). Calibrate with [game-performance](../game-performance/SKILL.md) and `STYLE.md`; budget composed visible sets and draw calls, not only unique bytes.

## Pipeline gates

| Gate | Evidence |
| --- | --- |
| Author/export | Reproducible Blender run; intended objects/materials/clips only; source separate |
| Structural GLB | `inspect_asset.mjs <file.glb> --json [--require-clean]`; CLI `assets check` |
| Previews | `preview.mjs --input <file> --out <dir> ...`; CLI `assets preview`; actually inspect images |
| Integration | Real Three.js import: scale/axes/pivots, material slots/colorSpace, clips, collision |
| Release | Real `npm run build` (+ relevant `verify`), built output contains no missing/unwanted files |

Available helpers: `D:\gamedev\gamekit\tools\blender\run.mjs`, `inspect_asset.mjs`, `preview.mjs`; use current help for flags. See [blender-game-art](../blender-game-art/SKILL.md).

Read inspection details: bounds/scale, node names/transforms, triangle/material counts, texture dimensions/embedding, empty slots, skins/joints, clip names/durations, warnings. Reject or explicitly waive helpers/cameras/lights, unexplained nodes, missing textures, or oversized unused images.

## Optimize without breaking

- **Geometry:** remove hidden/redundant faces, invisible micro-detail, excessive bevel/subdivision, unused slots. Use deliberate LODs for repeatable/distant assets; verify silhouettes at switch thresholds. Decimation must preserve UVs, normals, weights, morph targets, animations—test after each destructive step.
- **Materials/textures:** consolidate families, share atlases/trim sheets, size textures to screen need, mipmap and compress only where supported. Track GPU memory; see [game-materials-texturing](../game-materials-texturing/SKILL.md).
- **Animation/skin:** verify clip names/sampled durations, strip unused test actions, preserve required bones/root motion/skinning/shape keys; test exported animation in Three.js.
- **Compression:** Draco/meshopt/KTX2 only when pinned r188 loaders/transcoders/decoders are bundled and verified. A compressed file still decompresses into GPU memory. Never export to a format the loader cannot read.
- **Merge/instance:** static rigid meshes may merge only when sharing material and never moving/deforming. Keep skinned, morphing, hinged, collectible, interactive nodes separate. Use instancing for repeated runtime copies.

## Preview and review

- Render comparable multi-angle views from actual exports: hero three-quarter, front/side, back, top/detail; include action poses for rigged assets. Inspect images; success exit codes/counts don't prove finished art.
- Name preview sets by asset/version or captured build state so review evidence can be matched to the exported binary.
- Also inspect in the real Three.js scene at gameplay camera/lighting/scale with HUD/effects. Studio previews catch form/normal/UV issues; gameplay captures catch depth/readability/material issues. Record viewed states/build.
- Keep previews/contact sheets as frozen review evidence, never referenced by runtime code or copied into public output.

## Release gates and honesty

- Run available checks: inspect tool, CLI `assets check`/`assets preview`, `npm run typecheck`, `npm run test`, `npm run build`, relevant `verify`/visual checks. Report actual commands/results.
- Fail or explicitly waive budget overruns (triangles, materials, GPU texture memory, clips, bytes) with owner/reason/target; never quietly raise budgets or delete required feedback/animation to meet a number.
- Inspect the production bundle for missing/stale/unreferenced assets and base-path issues (subpath/iframe/platform builds). Ensure no `.blend`/preview/source leakage.
- Verify reload/restart uses cached assets correctly and disposal doesn't break shared resources. Report unverified reality honestly. Related: [visual-quality-review](../visual-quality-review/SKILL.md), [game-browser-qa](../game-browser-qa/SKILL.md), imported `blender-game-optimization`/`blender-export-pipelines`.
