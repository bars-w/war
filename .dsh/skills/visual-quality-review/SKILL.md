---
name: visual-quality-review
description: "Review rendered visuals with evidence: composition, assets, materials, lighting, readability, animation, UI and defects across profiles; fixed captures, no auto-baseline updates. Triggers: визуальная проверка, визуальное ревью, скриншоты."
---

# Visual Quality Review

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. **Never make a visual claim without inspecting actual rendered images.** Code, DOM text, scene stats, clean console, and passing screenshot diffs are not visual proof.

## Capture controllable evidence

- Capture real frames from the running game; production build for release evidence. Use Playwright screenshots, `npm run test:visual` / CLI `visual` artifacts where available. Blender previews supplement asset checks but don't replace in-game views.
- Fix comparison inputs: build/artifact id, viewport/DPR, camera/pose, gameplay state, seed, time-of-day, animation time, quality tier, loaded fonts/assets. Use a test-only state hook or deterministic scripted input; never inject debug hooks into production.
- Capture a coherent set, not one hero shot: ready/idle gameplay; action (move, collect, hit); busiest/densest view; pause/menu/inventory; failure/restart; weak and high profiles; portrait/narrow and wide aspects where supported.
- For animation/transition/VFX review, capture impact and settle frames. For UI, capture focus, pressed, disabled, selected, loading, error and long localized strings. For models, view hero/side/back/top or gameplay-relevant angles.
- Store artifacts with meaningful names under the review/evidence location. Use a labeled contact sheet for overview when useful, but inspect individual full-resolution images for defects. Record what each image represents.
- Record browser/renderer context (hardware vs software) alongside artifacts; anti-aliasing and color can differ.
- Judge from full frames at fit-to-screen for composition and at 100% for pixel defects. Zoom crops support diagnosis but don't replace the whole view.
- Do not judge motion from a single still; capture ordered frames/video for timing and transient artifacts.

## Review dimensions

1. **Composition/framing:** focal hierarchy, silhouette read, foreground/midground/background, negative space, leading lines, avatar/goal/hazard visible in camera.
2. **Art direction:** palette roles/contrast distribution, shape grammar, value structure, material families, motif consistency across environment/characters/VFX/UI versus `STYLE.md` and approved slice.
3. **Models/silhouettes:** designed finished forms vs primitive dumps/cutouts; proportions/scale; bevel/highlight quality; no floating/intersecting parts, gaps, placeholders, bad LOD transitions.
4. **Materials/textures:** albedo value/hue structure, metal/roughness distinction, environment reflections, normal direction, tiling/stretch/seams, missing/magenta/black surfaces, color-space errors, plastic uniformity, emissive clipping.
5. **Lighting/color:** key/fill/rim/environment roles, shadows and contact grounding, horizon/sky/fog agreement, exposure/tone mapping, crushed blacks/clipped highlights, banding/noise, over-bloom/halos, UI unaffected by post.
6. **Gameplay readability:** can player identify avatar/facing, walkable route, objective, collectibles, hazards, and reward/hit confirmation at a glance over sky, shadows, busy clusters and effects? Check grayscale/color-vision approximations where useful.
7. **Animation/feel:** readable poses/timing at play speed, no pops/T-pose/sliding/penetration, loops and transitions settle, weight/feedback supports mechanics, VFX/flash/shake don't obscure. Inspect frames/video, not clip names.
8. **UI:** hierarchy/alignment/spacing, typography crispness, icons, contrast over bright/dark scenes, all interactive states, safe areas, touch target sizes, localization fit, clipping/overlap, reduced-motion feedback.
9. **Defects:** blank/black canvas, context loss, missing assets, flicker, z-fighting, shadow acne/peter-panning, floating objects, tile repetition, jaggies/blur from bad upscaling, stuck overlay, inaccessible contrast. View at 100% where feasible.

## Compare resolutions and profiles

- Use the supported matrix: desktop 1280×720/1920×1080, ultrawide if supported; phone portrait/landscape/narrow/wide; tablet; low/medium/high/ultra tiers. At minimum inspect one weak/small and one high/large relevant profile.
- Capture reduced-motion and low-tier fallback feedback where relevant; verify cue loss isn't mistaken for elegance.
- Compare the same beat/camera state. Aspect may legitimately change framing; verify core content and readability, not pixel-identical composition.
- Weak tiers may drop effects only if hierarchy, silhouette, affordances, UI contrast, and impact confirmation survive. A clean high-tier image doesn't excuse hazards vanishing on Low.
- Distinguish environment noise (fonts, GPU AA, software render, DPR) from defects. Record renderer/profile context; emulated mobile is not physical-device visual proof.
- Inspect portal/transition states before, during, and after to catch half-rendered frames, stuck overlays, or flicker.

## Baseline and regression discipline

- Baselines/snapshots are approved references, not truth. Never run auto-update/accept-all/update-snapshots to turn a failing diff green. Never loosen thresholds to mask unintended change.
- Compare against a prior approved slice where relevant and state whether visual differences are intentional.
- Inspect current vs baseline; classify as intended change, environment noise, or regression. Update a baseline only after visual approval of the new state; record why and what changed.
- Keep baseline approval separate from code approval: cite old/new artifacts and reviewer/date for intentional updates.
- Screenshot-diff tolerances should reflect rendering variance, never mask structural changes or missing elements.
- Missing reference/renderer is a blocked check, not a pass. Don't rewrite baselines because another GPU/OS anti-aliased differently; fix conditions or scope.
- Report issues by severity/location: Blocker (broken/unreadable core view), Major (clear visual defect/inconsistency), Minor (polish), Note. Fix high-impact issues before adding decoration.
- Record concrete observations and artifact references. "Looks good" without an inspected file is not review.

## Required fallback

- If no valid render can be produced/inspected (server/browser/renderer blocked, load fails, artifacts unavailable), issue **`VISUAL REVIEW REQUIRED`** explicitly. Name missing captures/profiles and unverified checks.
- Do not write "visually verified", "looks good", or visual PASS from code/DOM/asset metadata. Passing automated tests only proves the suite passed under its thresholds; still record inspected profiles/states/build and limits.
- If only some captures exist, state what they cover and mark uncovered profiles; partial review is not full PASS.
- Phrase issues concretely ("pickup loses contrast against bright sky") rather than taste-only judgments.
- Broken/missing/blank renders are blockers for visual review, not minor style notes.
- Use [references/review-record-template.md](references/review-record-template.md). Related: [game-browser-qa](../game-browser-qa/SKILL.md), [game-art-direction](../game-art-direction/SKILL.md), [game-change-review](../game-change-review/SKILL.md), [game-device-adaptation](../game-device-adaptation/SKILL.md).
