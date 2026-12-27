# Texture baking

- Bake only when high-poly/procedural detail must travel on a lower-cost runtime mesh. Keep albedo separate from normals/roughness/metal/AO; never bake dynamic gameplay lighting into base color.
- Use the bake path supported by installed Blender 5.x; verify engine/bake properties rather than copying older snippets. Cycles is the conventional high-to-low baker.
- High-to-low normals: editable high source, low target with clean unique UVs/smoothing, suitable cage/extrusion/ray distance, selected-to-active or explicit cage. Inspect projection errors; prevent rays hitting neighboring geometry.
- Pick resolution from gameplay distance/budget (512 distant prop, 1024 support, 2048 only real close-up hero detail). Count every map, not only base color.
- Color spaces: base color/emission are color; normal/roughness/metallic/AO/masks are linear data. Choose formats/bit depth that preserve normals; avoid lossy blocking on them.
- Add margin/bleed around islands; inspect mip levels and grazing angles. Pack channels only when the material/exporter contract expects packing.
- glTF expects tangent-space OpenGL-style (+Y) normal maps. Keep exporter/renderer convention aligned; don't flip green twice. Verify tangents/UV seams in Three.js.
- Pack intended textures in GLB or through the deliberate pipeline; exclude unused bake images. Inspect each pass and combined material for mirrored-UV blotches, cage misses, inverted relief, painted highlights, and noisy roughness.
