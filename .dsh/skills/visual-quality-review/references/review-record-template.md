# Visual review record

Keep with referenced screenshots. Never fill from code inspection alone.

```markdown
# Visual review — <task/build>
- Date/reviewer/build or artifact id:
- URL or render input; production/dev; capture command:
- Test-only bridge mode (if any):
- Unverified scope/blockers:

## Evidence
| Artifact | State/time/camera/seed | Viewport, DPR, tier | Observation |
| --- | --- | --- | --- |
| artifacts/.../hero.png | idle, spawn, seed 123 | 1280x720, DPR 1, Medium | ... |

## Findings
| Dimension | Verdict (pass / concerns / fail / not reviewed) | Observation + artifact |
| --- | --- | --- |
| Composition/framing | | |
| Art direction consistency | | |
| Models/silhouettes | | |
| Materials/textures | | |
| Lighting/color | | |
| Gameplay readability | | |
| Animation/feel | | |
| UI/responsive | | |
| Defects | | |

## Issues
- [Blocker|Major|Minor] <artifact, region> — observation, probable cause, required action.

## Baselines and next captures
- Approved baseline updates and rationale:
- Missing profiles/states/physical-device captures:
- Final verdict: PASS | CONCERNS | FAIL | VISUAL REVIEW REQUIRED
```

Rules: each dimension needs an artifact reference and observation; empty tables are not approval. `VISUAL REVIEW REQUIRED` means no valid images/required scope were inspected—it is not a soft pass. Never auto-update baselines or lower thresholds to clear a failure. Clean console or passing tests are supporting evidence, not visual approval.
