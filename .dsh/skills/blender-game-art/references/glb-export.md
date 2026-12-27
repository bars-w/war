# GLB export and inspection

- Export one self-contained `.glb` per asset unless the project explicitly splits modules. Keep `.blend`, generator scripts, previews, and references out of `public/` and the build.
- Use Blender's installed glTF exporter and introspect 5.x keywords first. Verify GLB format, +Y-up behavior, apply-modifiers timing, selection/collection scope, normals/tangents, embedded materials/images, camera/light exclusion, skins, shape keys, and animation mode/action naming.
- Export only intended objects. Hidden/locked is not a guarantee of exclusion; select or configure the export collection from verified exporter options. Include collision empties/proxies only if the loader contract expects them.
- Animations: inspect clip names, frame range/duration, loop convention, root motion, and channels. Blender's active-action/NLA behavior matters; set deliberately and re-read the GLB. Preserve names such as baked `Beacon_Spin`.
- Don't apply/bake away pivots, skinning, shape keys, or clips unless intended. Test exported transforms/bounds at runtime scale.
- Validate with `node D:\gamedev\gamekit\tools\blender\inspect_asset.mjs <file.glb> --json [--require-clean]`; read warnings, counts, material/texture entries, bounds, clips, skin. `--require-clean` is a gate only when the asset is expected clean.
- Preview with `node D:\gamedev\gamekit\tools\blender\preview.mjs --input <model.blend|model.glb> --out <dir> --engine CYCLES --prefix <name>` plus CLI `assets check` / `assets preview` where supported. Inspect hero/front/side/back/detail/action views from the exported GLB.
- Report actual export/check results. A `.glb` existing is not proof of clean structure, budget, or visual quality.
