# Procedural assets in Blender

- Use generation for consistent variation (islands, gears, fences, cloud puffs, simple robots), not raw primitive output. Parameterize designed silhouette/secondary-form rules first.
- Seed every generator; record seed/parameters in the build log/manifest. Make iteration deterministic—avoid unordered sets/dicts changing geometry/naming.
- Bound dimensions, segment counts, taper, and detail rules. Reject degenerate/impossible inputs early.
- Create explicit collections/names (`SM_<Asset>_<Part>`), reset a known scene/file, apply transforms, set origins, and keep scratch objects/curves/materials out of export selection. Delete only your own generated data.
- Prefer `bpy.data` mesh construction for determinism; operators need correct context/mode. Verify Blender 5.x modifier/node properties by introspection.
- Procedural shader trees are not portable glTF. Bake gradients/noise/edge masks to textures using intended UVs, or implement/verify an explicit runtime shader. See [texture-baking](texture-baking.md).
- Cap generated complexity before bevel/subdivision. Clean topology/normals/UVs; inspect the actual GLB.
- Review multiple key variants; if seeds change only noise while silhouette stays boring, revise the generator rules. Keep scripts in `art/blender/` and regenerate outputs rather than hand-editing GLBs.
