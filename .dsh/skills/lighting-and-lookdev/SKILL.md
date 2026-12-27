---
name: lighting-and-lookdev
description: "Light and grade a Three.js game scene deliberately: key/fill/rim/environment, shadows, atmosphere, tone mapping, exposure, color management and justified postprocessing. Use for lighting or look development; triggers: свет, освещение, лукдев, тонмаппинг."
---

# Lighting and Look Development

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. Read `art/STYLE.md`. Lighting reveals form, directs attention, and sets mood; it is not a bloom slider.

## Lock color management first

- Set renderer output to sRGB, tag textures correctly (sRGB color vs linear data), and choose one tone-mapping operator for the look. Verify defaults/APIs in pinned Three.js r188.
- Pick an exposure deliberately and hold it across comparisons. If auto-exposure is added, constrain it so gameplay objects never become unreadable.
- Define the target: time/mood, key direction, warm/cool balance, darkest readable shadow, brightest allowed highlight. Judge on a hero view with final materials and camera.
- Don't accept double-gamma wash, crushed blacks, or clipped highlights as style. Use neutral reference briefly for debugging, then return to the target look.

## Compose light roles

- **Key:** dominant directional/large source with clear direction; drives form and usually shadows. Motivate it (sun/moon, beacon lantern, furnace) and keep it consistent with sky/environment.
- **Fill:** sky/ambient/bounce or weak fill lifts shadow structure without flattening form. Use temperature/value contrast; not every face should be equally bright.
- **Rim/back:** separates player/hero silhouette from background, especially dark-on-dark or bright-on-bright. Selective, not a glowing outline on every mesh.
- **Environment/IBL:** coherent sky/ground reflection field for PBR metals and glossy dielectrics. Tune environment intensity separately if needed; reflections must agree with key direction/time of day.
- **Practicals/accents:** local lamps, windows, sparks, path markers. Limit real-time point/spot lights; many glows can be emissive geometry plus baked/cached spill. Make the beacon's warm light feel motivated and contrast with cool ambient.
- Control cost via selective real lights/layers if verified, material response, and baked light. Don't bypass engine limits with dozens of lights.

## Shape shadows intentionally

- Enable shadows only for lights whose shadows explain form/direction. Each casting light adds a depth pass and sampling cost; budget by tier.
- Cast from meaningful nearby occluders: hero, player, interactables. Keep tiny/distant decoration off; choose receivers deliberately (ground/architecture).
- Tighten shadow-camera bounds to the play volume; tune bias/normalBias against acne and peter-panning; choose map size by tier and update frequency for mostly static scenes.
- Use static/baked shadows or contact darkening when the pipeline supports it. On low tiers, replace real shadow maps with cheap blob/contact shadows to keep grounding.
- Preserve detail in shade: soft AO in crevices, enough fill/rim to read silhouette/material. Pure black is acceptable only if the style and gameplay tolerates it.

## Use atmosphere for depth and scale

- Build sky/environment gradient matching horizon and sun direction. Distance haze should shift toward sky color, not apply flat grey over everything.
- Layer foreground clarity, midground gameplay contrast, background lower contrast/cooler atmosphere. Low cloud bands or a warm glow volume can give a floating world scale.
- Tune fog in world units with near/far planes; check that critical hazards and landmarks don't pop or disappear. Keep foreground fog subtle.
- Volumetric beams/rays/cloud cards are optional costly layers. Prototype only where they improve composition, then gate by tier. A gradient sky, strong emissive core, and restrained glow often do more cheaply.

## Tone map, grade, and post last

- Compare tone mapping/exposure in the actual gameplay frame: lamps/clouds roll off without clipping, midtones preserve material hue, shadows retain detail. Filmic/AgX/Neutral style choice depends on art direction and available r188 operators—not default fashion.
- Grade to unify warm/cool relationship and saturation hierarchy. Preserve reserved signal colors/hazards and don't tint UI text unexpectedly.
- Add bloom only when emissive values/shapes justify it. Tune threshold/strength/radius so the lantern core and shape survive. Bloom cannot replace light composition.
- Evaluate AO, DOF, vignette, chromatic aberration, grain, motion blur separately. Reject those that blur play information, hurt UI, cause motion sickness, or cost too much.
- Postprocessing is multiple full-screen passes; scale internal resolution/samples/levels or disable passes per tier. Keep UI crisp outside the post chain. See [game-performance](../game-performance/SKILL.md).
- Reduced motion: reduce/disable shake, flashes, grain, strong pulses while keeping feedback. Don't rely on effects as the only state cue; see [game-vfx-and-feel](../game-vfx-and-feel/SKILL.md).

## Use HDR only when justified

- Float/HDR targets make sense when emissives, reflections, or grading/bloom need headroom beyond 0–1 before tone mapping. Verify device/framebuffer support/memory in pinned Three.js.
- LDR often suffices for modest scenes; baked lightmaps or prefiltered environment can deliver rich lighting without real-time HDR pipelines. Don't add HDR for fashion.
- Keep emissive values, exposure, and bloom coordinated. Test bright sky + glowing beacon + dark silhouette in one frame across tiers.

## Style-specific starting points

- **Bright stylized adventure:** high-key sky, soft readable shadows, saturated focal accents, cool distance haze.
- **Cozy/hopeful:** warm pools against cool ambient, gentle gradient fill, low harshness, legible silhouettes.
- **Industrial/sci-fi hard surface:** directional key, practical emissives, crisp rims, controlled cool ambient, strong structural contrast.
- **Suspense/noir/horror:** selective pools, deep negative space, hard rim/back light, limited palette—yet exits/interactables still readable.
- **Night fantasy/bioluminescence:** low cool ambient, saturated local emitters, soft bounce, restrained bloom, avoid muddy dark textures.

## Review checklist

- [ ] Output/color space, texture tags, exposure, tone mapping consistent; no double-gamma/clipping.
- [ ] Key/fill/rim/environment roles clear and support focal hierarchy.
- [ ] Metals/roughness render correctly with coherent environment reflections.
- [ ] Shadow bias/edges/casters/tier map budget are intentional; shaded areas stay readable.
- [ ] Sky/fog/horizon/background create depth without hiding play-critical objects.
- [ ] Bloom/post effects are restrained, justified, tier-scaled, reduced-motion aware.
- [ ] Actual captures across states/tiers inspected; note unverified physical-device look. Related: [game-materials-texturing](../game-materials-texturing/SKILL.md), [game-camera](../game-camera/SKILL.md), [visual-quality-review](../visual-quality-review/SKILL.md).
