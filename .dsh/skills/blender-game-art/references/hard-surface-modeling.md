# Hard-surface modeling

- Define function, scale, weight loads, and dominant masses first. Hard surface is designed structure, not arbitrary boxes with a stacked bevel modifier.
- Build large planes/chamfers, then panel breaks, insets, vents, and mechanical rhythm. Break symmetry where function or damage warrants.
- Use visible bevels sized for gameplay distance plus support geometry/weighted normals. Inspect grazing highlights; micro-bevels disappear or create noisy shading.
- Booleans can cut panels/recesses, but clean results: remove slivers, coplanar overlaps, inverted faces, and shading-breaking n-gons. Keep manifold solids where appropriate.
- Choose representation by scale: geometry for silhouette/deep recesses, baked normals for fine panel lines, texture paint for wear. See [texture-baking](texture-baking.md).
- Share trim sheets/palette materials to limit slots. Separate doors, rotors, hinges, glowing glass/buttons into nodes with logical pivots before export.
- Apply scale; use the installed Blender's smooth/weighted-normal workflow correctly and verify the GLB, not just viewport. Avoid unapplied-modifier surprises.
- Reject generic greeble soup, floating details, zero-thickness shells, and tinier-than-pixel hardware. Inspect hero, grazing-light, side/back views.
