# Modular assets

- Define kit grid, snap increments, unit scale, and connectors before modeling. Record them in `art/STYLE.md`/manifest so new modules stay compatible.
- Pool purposeful pieces: walls, floors, stairs, columns, railings, rock/cloud forms, vegetation. Each should contribute silhouette or function.
- Place pivots at snap points/bases (ground center, wall corner, hinge); apply transforms; keep forward/up axes consistent. Test snapping, not just coordinate math.
- Hide junctions with trims, overlapping foundations, corner caps, terrain skirts. Avoid coplanar faces/z-fighting; offset decorative layers deliberately.
- Share trim sheets/palette atlases and a small material library. Budget draw calls for the composed set, not unique modules alone.
- Separate decor, collision, lights, doors, destructibles, moving parts. Never merge animated gates or pickups into static kit meshes.
- Assemble a test scene from kit pieces only; inspect normal gameplay cameras for gaps, repetition, floaters, scale drift. Vary orientation/asymmetry and set dressing.
- Version generated kits with manifest/previews. Changing a module's dimensions/pivot silently breaks existing scenes.
