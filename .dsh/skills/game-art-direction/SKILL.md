---
name: game-art-direction
description: "Create and enforce art direction for a browser game: art/STYLE.md, palette, silhouettes, hierarchy, cross-discipline consistency and a vertical slice. Use when defining or reviewing visual style; triggers: арт-дирекшн, визуальный стиль, палитра."
---

# Game Art Direction

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. Read the brief, existing art, and gameplay constraints. Art direction is a small decision system, not a mood-board word salad.

## Write the spec before mass content

- Create `art/STYLE.md` from [the art-bible template](references/art-bible-template.md); delete unused sections. It is the contract for environment, characters, materials, lighting, VFX, UI, and motion.
- Express decisions observably: shapes, palette roles, light behavior, detail density, "avoid" examples. Replace "beautiful/AAA" with what a reviewer can see.
- Ground style in the fantasy and mechanics. For a sky-island beacon, decide what must read at gameplay camera—player, route, sparks, hazard, landmark—before ornament.
- If citing the showcase or existing art, inspect it first. Never invent palette values or asset facts for `skyward-beacon`; record only observed/approved direction.

## Define the system

- **Pillars/references:** 3–5 priorities with references for mood, shape, color, material, light, UI, motion. Extract principles; don't copy a protected character or scene.
- **Palette:** name 5–8 core tokens with values, surfaces, roles. Set temperature contrast, value steps, saturation hierarchy, and reserved signal colors. Add non-color cues (shape, motion, icon, sound) for colorblind accessibility.
- **Value/contrast:** decide lightest, darkest, most saturated in normal play. Spend strongest contrast/edge/saturation on gameplay affordances and the primary focal point.
- **Shape language:** define a consistent grammar—e.g. rounded/compact = safe, sharp/asymmetric = threat, repeated structure = place. Apply across characters, props, architecture, UI icons.
- **Silhouette:** important objects must read in solid black at gameplay distance. Separate player, enemy/hazard, pickup, and prop silhouettes; exaggerate distinctive features.
- **Materials/light:** list soft, chipped, polished, painted, translucent, luminous families; highlight/reflection logic; dominant time of day/atmosphere and contrast target. See [game-materials-texturing](../game-materials-texturing/SKILL.md), [lighting-and-lookdev](../lighting-and-lookdev/SKILL.md).
- **Motion:** prescribe weight, timing, arcs, overshoot, feedback intensity. Animation, VFX, camera, UI share it; see [game-animation](../game-animation/SKILL.md), [game-vfx-and-feel](../game-vfx-and-feel/SKILL.md).
- **Density:** set detail limits by distance/scale, state where surfaces stay calm, and relate environment, particle, and UI density.
- **Exclusions:** list clichés, materials, shapes, and compositions that would break the chosen style.

## Keep every discipline consistent

- Environment uses the palette, motifs, material families, and shape grammar. Architecture reflects purpose and scale, not reskinned boxes.
- Characters get the clearest silhouettes and limited accents. Costume/detail follows the same wear and value logic; no photoreal noise pasted onto stylized forms.
- UI shares color meanings, corner/shape language, icon grid/stroke, and motion accent. HUD stays readable over the brightest/busiest scenes even if quieter in ornament.
- VFX reserves signal colors/shapes. Ambient decoration never steals reward or danger colors or hides hazards in particle noise.
- Update `STYLE.md` before intentional deviations; don't ship exceptions and retrofit the document.

## Avoid default-primitive look

- Do not stack raw cubes/spheres/cylinders as final art. Build designed masses: taper, bevels, layered silhouette, structural logic, insets, purposeful proportions, readable joints.
- Add secondary forms before surface detail: silhouette breakup → big material blocks → trim/functional accents → micro detail.
- Give each hero one memorable feature and clear hierarchy. Remove detail invisible at gameplay distance or competing with the focal read.
- If an object is recognizable only by color/label, redesign the form. Random greebles/high-frequency noise cannot save generic shapes.

## Choose dials that fit the genre

- **Arcade action:** exaggerated silhouettes, high contrast, saturated signals, snappy motion, bold VFX.
- **Cozy/puzzle:** rounded friendly shapes, soft value range with clear controls, tactile materials, calm secondary motion.
- **Stylized low-poly adventure:** deliberate facets, curated palette, strong atmosphere/light gradients, simplified designed geometry.
- **Hard-surface sci-fi/industrial:** functional bevels, panel logic, repeated trim, disciplined material breakup, precise emissive accents.
- **Atmospheric exploration:** depth layers, silhouette landmarks, restrained palette, environmental storytelling, strong light/shadow composition.
- **Minimal/geometric:** proportion/rhythm, limited palette, one accent, negative space and motion carry interest.

State the chosen direction and any deliberate blend. Gameplay camera and target tiers constrain detail, translucency, particles, and post.

## Prove it with a vertical slice

1. Build a representative slice: player, one interaction, hero landmark/environment chunk, HUD in final camera/lighting.
2. Capture at gameplay resolution and one alternate target aspect; inspect actual images against the spec and [visual-quality-review](../visual-quality-review/SKILL.md).
3. Fix silhouette, palette/value, scale, material, or feedback failures in the slice; record what changed.
4. Only then mass-produce kit modules, variants, levels, secondary effects, and UI screens. Re-review consistency as content grows; use [blender-game-art](../blender-game-art/SKILL.md) for modeling.
