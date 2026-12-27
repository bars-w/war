# Art bible template

Copy relevant headings into `art/STYLE.md`; replace prompts with short, observable decisions.

```markdown
# Art direction: <game>
## Premise and pillars
- World / player fantasy in one sentence:
- Three visual pillars: <airy altitude, warm beacon hope, weathered makers, ...>
- Non-goals / exclusions:
## References
- <reference> -> take <shape language / palette behavior / lighting>; never copy its characters/logos/compositions.
## Palette and value
- Core tokens: <name, value, surfaces, role, rough share>
- Lightest / darkest / most saturated in normal play:
- Signal colors + non-color backups: <collectible / danger / reward / selected>
- Temperature contrast; colorblind/low-contrast risks:
## Shape and silhouette
- Player / friendly / hazard / collectible grammars:
- Environment motifs, architecture logic, scale cues:
- Hero silhouettes that read solid black at <distance>:
- Detail hierarchy: macro / mid / micro limits:
## Materials and lighting
- Dominant surfaces + wear logic:
- Roughness/metallic/emissive rules; material bans:
- Time of day, key/fill/rim/environment plan, contrast/exposure target:
## Composition and environment
- Primary landmark/focal rule; secondary focal points:
- Route/affordance cues; foreground-midground-background plan:
- Density rule: where detail concentrates; how distance simplifies:
## UI, motion, technical
- Typography tone/sizes; icon family/grid/stroke; UI over bright/dark scenes:
- Motion timing/easing character; feedback intensity; reduced-motion variants:
- Target cameras/aspects; low/mid/high budgets for materials, textures, particles, shadows:
- Source/runtime formats and pipeline constraints:
## Slice acceptance
- Exemplar state/camera to capture:
- Must-read-at-a-glance list:
- Review criteria that a screenshot can pass/fail:
```

## Review checklist

- Player silhouette separates from background in the normal gameplay view.
- Collectible/hazard signals use reserved contrast and remain visible over sky, structures, and effects.
- Hero landmark reads in thumbnail and grayscale; no equal-weight competing focal point.
- Environment, characters, UI, and VFX use the named palette/grammar consistently.
- Materials follow one wear/roughness logic; no flat random hues unless intentionally unlit and specified.
- Low/mid/high tiers preserve hierarchy and affordances even as detail/effects drop.
- Every exception has a reason and scope; the spec is updated before intentional drift.

Do not approve mass content from prose alone. Inspect captured slice images at gameplay camera/aspects and at least one weak tier; record reviewed artifacts with [visual-quality-review](../../visual-quality-review/SKILL.md).
