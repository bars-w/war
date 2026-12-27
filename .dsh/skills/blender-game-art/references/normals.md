# Normals and shading

- Keep face winding consistent and normals outward on closed solids. Recalculate after editing, mirroring, joining, negative scaling, or booleans; inspect for holes/inside-out faces.
- Apply positive rotation/scale before judging normals. Negative scale or nonuniform parents can flip winding/distort normals; fix geometry, not material workarounds.
- Use the smooth-shading tools supported by installed Blender 5.x; older auto-smooth properties may not exist. Keep deliberate flat facets flat.
- On beveled hard-surface meshes, weighted normals usually hold large flat faces while tightening edge highlights. Correct modifier order and inspect grazing highlights on the exported GLB.
- Use custom split normals only when justified; they corrupt easily under later edits. Avoid importing accidental custom normals on rebuilt meshes.
- Smooth-angle/sharp edges should agree with silhouette and material splits. Intentional low-poly creases should stay sharp.
- If exporting normal maps, verify tangents/UV seams and tangent-space convention (OpenGL +Y vs DirectX). Incorrect green channel inverts dents; missing tangents break lighting.
- Final proof is a render of the exported GLB under hero and grazing light. Check black faces, UV-seam splits, faceted blobs, and inverted highlights.
