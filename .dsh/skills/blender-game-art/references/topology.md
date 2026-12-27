# Topology

- Match topology to use: deformation needs loops around bending joints; rigid props need clean planes with bevel support; low-poly art needs deliberate facets. Triangle count alone is not quality.
- Prefer quads for subdivision/organic deformation; triangles where they clarify rigid planes or finish poles. Avoid long thin/degenerate faces, zero-area faces, and n-gons on curved/deforming shading surfaces.
- Add support loops where bevels, insets, cuts, and silhouette transitions need control. Remove redundant loops. Use geometry bevels for visible silhouette/edge highlights; bake finer lines.
- Clean booleans/remesh/sculpt before delivery: dissolve redundant edges, repair non-manifold junctions that cause shading errors, remove hidden interior faces where safe. Keep separate shells intentional.
- Inspect silhouette and raking-light shading. Artifacts usually mean winding, poles, nonplanar quads, or missing support—not insufficient polygon count.
- Validate with installed Blender tools or scripted checks for non-manifold edges/verts, loose geometry, inconsistent normals, zero-area UVs as applicable. Watertight is required for solid hero props, not every leaf card.
- Decimate/remesh only with the editable source preserved and UVs/normals/weights/morphs verified after. Inspect exported GLB, not only the modifier viewport.
- Exclude construction curves and helpers from export; keep deliberate collision proxies under their own contract.
