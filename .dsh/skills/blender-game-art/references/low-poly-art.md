# Low-poly art

- Low-poly is intentional simplification: readable planes and shapes. Blind decimation that ruins silhouette/UVs/weights is not the style.
- Plan facets on curved forms: enough segments to hold silhouette, remove only invisible/interior geometry. Deliberate triangles/quads support the graphic read.
- Choose shading per surface: flat for graphic facets, smooth/weighted normals for rounded read, or mixed by angle. Verify exported normals—mismatches show immediately.
- Texture efficiently: gradients, packed atlases/trim sheets, or vertex colors only if export/loader support is verified. Reuse palette materials; avoid tiny per-object textures and excess material splits.
- Place UV seams on hard/hidden edges; check stretched triangles and accidental overlaps after triangulation. Apply scale before normals/export.
- Derive LODs from the same forms; never collapse a rigged/morphing mesh without checking joints, weights, UVs, shape keys.
- Inspect three angles under game lighting. Flat shading reveals twists; smooth shading may look blobby. Fix topology/normals rather than covering with noise.
- Record triangle, material, and texture counts. Low triangles do not excuse many draw calls.
