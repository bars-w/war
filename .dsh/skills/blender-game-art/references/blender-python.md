# Blender 5.x Python in headless runs

- Author deterministic scripts under `art/blender/`: explicit names, collections, dimensions, seeds, materials, outputs. Never depend on current editor selection/layout or an open UI.
- Run through `node D:\gamedev\gamekit\tools\blender\run.mjs --script <script.py> [--json] [--timeout <ms>] -- [script args]`. It uses background/factory startup and Python exit-code propagation; use `--help` for installed flags.
- Parse args after `--`, validate required values, resolve outputs within intended project/art directories. Fail clearly on missing args or unavailable APIs; don't hide errors in broad `try/except`.
- Verify Blender 5.x by introspection before use: operator ids/properties, data properties, modifier names, node inputs/sockets, bake settings, glTF exporter keywords. Old 3.x/4.x snippets may not work.
- Prefer `bpy.data` for meshes/materials/images/collections; operators require correct context/mode. Use the dedicated background process, helpers in an explicit collection, and remove only data created for the job.
- Save the editable `.blend` separately from optimized GLB. Keep generator scripts/version/args/seed in a build log or manifest; do not encode timestamps in runtime names.
- Review exit code, script log, structural asset inspection, and previews. Process success does not prove art/visual quality.
- No network/add-on assumptions. Blender MCP/editor tooling is optional only if already configured and never required by the pipeline.
