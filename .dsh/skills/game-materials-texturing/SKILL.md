---
name: game-materials-texturing
description: "Design and QA PBR and stylized materials for Three.js: map channels, color spaces, roughness/metallic, gradients, vertex colors, baking, emissive and texture budgets. Use for material work; triggers: материалы, текстуры, PBR, шейдерный вид."
---

# Game Materials and Texturing

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. Read `art/STYLE.md`; materials serve silhouette, readability, and mood, not just sliders.

## Build materials in layers

- Define each material's job: base reflectance, roughness story, metallic mask, micro-normal, emissive role. Keep shared families few (painted metal, stone, cloud, glass/emissive, foliage, wood).
- Prefer a small reusable material set; every extra slot/map adds draw, memory, and consistency cost.
- **Albedo/base color:** reflectance only. No painted sunlight, cast shadows, or drawn specular highlights. Curate value structure, hue shifts, gradients, edge breakup—even in stylized work.
- **Metallic/roughness PBR:** glTF metal is normally 0 or 1. Dielectrics ≈0; bare metals =1; painted/rusted transitions use masks. Roughness controls highlight width: polished ~0.05–0.25, satin ~0.3–0.55, matte stone/wood ~0.65–0.95. Tune visually.
- **Normal:** tangent-space surface relief only; not a rescue for poor silhouette. Keep intensity readable at gameplay distance.
- **AO:** cavity/indirect shadow in crevices; subtle, not uniform black dirt. **Emissive:** separate color/map/intensity for self-lit surfaces; tune under real tone mapping/exposure.
- Avoid flat random colors per face/prop. Vary value first, then temperature/saturation and response. Use guided masks (height, edge, cavity/wear) over random noise.
- Starting ranges: weathered steel metallic 1, roughness 0.35–0.65; clean paint metallic 0, roughness 0.35–0.6; painted-metal chips reveal metal underneath; concrete metallic 0, roughness 0.7–0.95; fabric/cloud metallic 0, roughness ~0.85–1. These are guides, not laws.

## Color spaces and runtime textures

- Base color/albedo and emissive color are sRGB: in Three.js r188 use `THREE.SRGBColorSpace`.
- Roughness, metallic, AO, masks, height, and tangent normal maps are linear data: use `THREE.NoColorSpace`.
- glTF texture slots carry authored semantics when exported correctly. Do not flip color space twice on loaded maps. For runtime-created `CanvasTexture`/`DataTexture`, set `colorSpace` explicitly and verify `flipY`/UV orientation with the pinned loader.
- Do math, mixing, lighting in linear working space; convert/display correctly. Wrong color space looks washed out, too dark, or produces wrong normals/roughness.
- For vertex colors/`COLOR_0`, confirm export and material enable `vertexColors`; author/convert linear working values deliberately. Use for gradients, masks, dirt/moss blends, stylized bands or instance tints; test in the actual renderer.

## Stylized and procedural surfaces

- Stylized PBR: painterly gradients, controlled hue variation, simplified roughness bands, bold color blocking, stylized baked AO. Don't mix photoreal dirt noise with flat vector shapes unless the style spec asks.
- Wear follows cause: edges chip where contacts happen, dust settles upward, wetness darkens color and lowers roughness. Curvature/height/AO masks guide placement.
- Blender procedural nodes are authoring tools, not portable GLB. Bake noise/gradients/masks into images unless the runtime explicitly uses the custom shader. See [blender-game-art](../blender-game-art/SKILL.md).
- Runtime procedural materials (`onBeforeCompile`, custom shaders, procedural data textures) cost compile time and maintenance. Use only when interaction, gradients across changing geometry, or resolution independence justifies it; document uniforms/tier fallbacks and test.
- A clean procedural gradient can be a small `DataTexture`/canvas; keep it linear if used as data, sRGB if color. Avoid regenerating textures every frame.
- Tint props through palette/instance parameters where supported instead of cloning full materials per object.

## UVs, atlases, baking

- Size texel density by screen usage. Reuse tiling materials/trim sheets; pack related variants into atlases only when material/draw savings justify the added bleed risk. Keep mip padding between islands.
- High-to-low bakes transfer normals, AO, curvature, roughness/metal variation. Bake with clean unique UVs (or tested mirroring), cage/margin, and verify seams, tangent convention, and mip levels.
- Keep unique bakes non-overlapping. Mirrored UVs are fine for reuse, but bake collisions/artifacts need resolution.
- Bake static lighting only into a dedicated lightmap/occlusion path; don't bake dynamic shadows/sunlight into albedo of movable objects. See [lighting-and-lookdev](../lighting-and-lookdev/SKILL.md).
- Keep material slots few; each extra material/texture set can add a draw and memory cost.
- Keep material/texture ids consistent with the asset manifest so previews, validators, and runtime refer to the same resources.

## Reflections and emissive

- PBR metals/smooth surfaces need environment/IBL to read. Provide a coherent prefiltered environment or verified equivalent that agrees with the key light/time of day. Test grazing angles, shadowed areas, and bright/dark backgrounds—not just studio view.
- Bare metal reflects environment tinted by base color; dielectrics keep low reflectance. Don't paint chrome gradients into matte albedo as a substitute for reflections.
- Emissive beacon/spark: coordinate emissive intensity, exposure, tone mapping. A readable bright core with controlled halo beats clipped white blobs. Bloom only if lighting/post plan supports it and weak tiers degrade gracefully.
- Emissive is not a light source by itself; add limited actual lights/baked spill where nearby surfaces must illuminate. Keep signal colors reserved so glowing collectibles/hazards don't blend into decoration.

## Memory, compression, QC

- Choose resolution by display size/reuse: e.g. 512–1024 close surface, smaller distant/repeated assets; chain maps from one budget. Generate mipmaps for minified textures, cap anisotropy.
- KTX2/Basis lowers download/GPU memory only when offline pipeline, pinned Three.js loaders, and transcoder are present/tested. Track unique GPU texture bytes, not summed file sizes.
- Dispose textures with owning material/view; shared cache owns shared sets. Source ownership/budgets: [game-performance](../game-performance/SKILL.md).
- Inspect materials on the actual mesh in gameplay camera/lighting: hero/close, grazing light, bright/dark backgrounds, low tier. Check stretched UVs, seams, tiling, inverted normals, plastic uniformity, noisy detail, blown emissive, missing reflections/magenta surfaces, color-space errors.
- Never approve from a node graph or texture file alone. Record inspected views/build/tier and any unverified material behavior. Related: [game-art-direction](../game-art-direction/SKILL.md), [game-asset-pipeline](../game-asset-pipeline/SKILL.md).
