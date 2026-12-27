# Pivots, origins, axes, and scale

- Use one real scale, typically 1 Blender unit = 1 m. Record it in style/manifest and check imported bounds.
- Static props: origin at ground-contact center unless a handle/attachment pivot is needed. Moving parts: origin on the logical hinge, axle, rotor center, or character root at ground between feet.
- Remember origins are object-local transforms; decide whether an action rotates around local origin or a parent pivot. Test exported node transforms, not only the Blender pose.
- Apply rotation/scale to meshes; remove negative/mirrored scales. Location may remain as placement where runtime expects child transforms—document local vs world placement.
- Blender is Z-up; glTF is +Y-up. Export +Y up per convention and don't add compensating 90° rotations in every game import unless explicitly designed.
- Fix/document forward axis (+Z or -Z in engine coordinates) and up. Verify with an asymmetric landmark or debug axis; exporter axis mapping is easy to misread.
- Use `NODE_<Asset>_<Purpose>` empties for attachment/spark/camera/label anchors and confirm loader exports/reads them. Keep them out of visible meshes.
- Preview pivot behavior for every animated part and verify hitboxes/collision alignment in gameplay. The showcase's baked `Beacon_Spin` acts on its own movable node; never merge it into static geometry.
