# UV unwrapping

- Give every textured mesh deliberate UVs; default primitive projections rarely survive seams/gradients. glTF standard textures use UV0; extra channels only if runtime expects them.
- Mark seams on hard edges, inside corners, undersides, or hidden/overlap boundaries. Unwrap connected islands, relax/pack with padding. Avoid cuts through focal uninterrupted surfaces.
- Keep texel density consistent on prominent surfaces; give hero focal areas more when useful. Large walls and tiny props need not share the same density.
- Orient islands predictably (upright where practical) for painted textures, trim sheets, and debugging. Reduce extreme stretch/slivers.
- For atlases/trim sheets follow the kit layout and padding rules. Choose texture resolution from screen size/budget.
- Overlaps only when intentional (mirrored symmetric pieces, tiling trim, stacked equal details). Unique bakes need non-overlapping UVs; mirroring can cause bake conflicts.
- Inspect with a checker/key gradient, then under the final material and low mip levels. Fix seams/bleed with padding/margins or UV changes, not by hiding through blur.
- Make UV scale/orientation explicit in procedural materials; bake them for GLB unless the runtime's documented shader path is deliberately used.
