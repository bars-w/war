---
name: game-change-review
description: "Review a game change for readiness with PASS/PARTIAL/SKIPPED/FAILED evidence across request, logic, types, performance, visuals, responsiveness and platforms. Use before delivery; triggers: чек-лист изменений, код-ревью, готовность, отчёт."
---

# Game Change Review

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. A readiness review is an evidence table, not a confidence speech. Use imported `verification-before-completion` knowledge; it does not replace inspecting the diff, running checks, or viewing images.

## Define the claim

- Restate the user's request and acceptance criteria. Separate must-have behavior, optional polish, and explicit non-goals.
- Identify the change under review: final diff/files, build/artifact, test surface. Read applicable rules/design/art/architecture contracts. A clean diff against the wrong requirement still fails.
- When reviewing others' work, inspect first and don't silently modify. When reviewing your own, be skeptical: look for uncomposed code, missing tests, skipped runtime evidence.

## Readiness checklist

| Area | Required evidence |
| --- | --- |
| Request match | Each requested behavior present and working; edge cases/acceptance criteria covered; no unrelated scope drift. |
| Logic/state | Rules/tests updated; transitions, cooldowns/timers, collision boundaries, pause/reset, seeded RNG, one-shot rewards checked where relevant. |
| Types/static checks | TypeScript passes; lint/format where project-standard; no unsafe bypass, unused code, or accidental contract break. |
| Tests | Targeted tests added/updated; relevant suites pass. Bug fix has a regression test that catches it where feasible. |
| Integration | Feature composed/imported, assets resolve, events wired, lifecycle/disposal symmetrical; no dead code existing only in diff. |
| Performance/resources | Budget impact checked for triangles/draws/textures/particles/CPU; large changes measured comparably; no obvious hot-loop allocation/leak. |
| Visual | Actual captures at relevant states/profiles inspected for composition, materials, lighting, readability, animation, UI, defects. Otherwise `VISUAL REVIEW REQUIRED`. |
| Responsive/input | Target viewports/orientations/touch/mouse/keyboard/hybrid checked; HUD fits; pointer cancel/blur safe. |
| Platform compatibility | Real web baseline works; contracts/isolation/capability fallbacks correct; other adapters honestly marked templates/unverified. |
| Architecture/security | Boundaries respected; no SDK in features/UI/core; no cycles, secrets, `.env` reads, unexpected files, debug hooks in production. |
| Diff/docs | Smallest coherent diff; no unrelated refactors/reformatting/generated noise; manifest/maps/AUTOPILOT updated factually when structure changes. |

Use rows relevant to scope/risk, but state any required row omitted; never silently drop it. Lazy-load specific skills: [game-architecture](../game-architecture/SKILL.md), [game-performance](../game-performance/SKILL.md), [visual-quality-review](../visual-quality-review/SKILL.md), [game-browser-qa](../game-browser-qa/SKILL.md), [game-platform-integration](../game-platform-integration/SKILL.md).

## Statuses

- **PASS:** criterion exercised and direct evidence supports it. Evidence names a command + result or inspected artifact + observation.
- **PARTIAL:** some verification exists, but part is unverified, incomplete, or inconclusive. State exactly what remains.
- **SKIPPED:** not run or not applicable. State which and why; if applicable, name risk/follow-up. Never use as pass.
- **FAILED:** criterion/required behavior was checked and failed, or a required check failed. Include evidence and impact.

Status rules:

- Typecheck/build proves those checks only. It is not runtime, visual, device, or platform proof.
- Code reading can prove "no adapter import in feature" (static claim), not "looks great", "animation smooth", "60 FPS on mobile", or "ads work".
- If required checks couldn't run, mark PARTIAL/SKIPPED with blocker. Core acceptance unverified means no clean PASS; use PARTIAL with remaining work or FAILED if acceptance cannot be met.
- Ban "should work", "probably passes", "tests would pass", "likely fine" from PASS rows. Not executed isn't success.
- Flaky/retried tests disclose the flake; not clean PASS until understood. CI infrastructure failure may not be a product bug, but coverage remains unverified.

## Gather evidence

- Inspect changed files and final diff, including generated/manifest changes. Check for debug logs, temporary files, stray hooks, test/mock paths in production, unrelated formatting, unused imports, incomplete cleanup.
- Run/obtain fresh relevant commands: typically `npm run typecheck`, `npm run lint`, targeted tests, `npm run test`, `npm run arch:check`, `npm run build`, plus browser/visual/device/platform/verify checks matching the change. Use real project scripts; don't invent flags or substitute weaker checks after failures. Quote actual pass/fail counts, exit state, and file/line for defects.
- Visual rows require images you inspected; record paths, state/profile, and observations. Saved-but-unviewed screenshots aren't review. Unavailable visual proof → `VISUAL REVIEW REQUIRED`.
- Performance rows need comparable before/after or budget evidence and profile limits. Platform rows distinguish real web adapter from templates/unverified SDKs. Device rows distinguish emulation/software rendering from physical hardware.
- Confirm scope: only intended areas changed, unrelated work preserved, no secrets/.env exposure, no unauthorized network/global installs/dependency changes.

## Report

- Lead with overall verdict and scope. Then compact evidence table: area, status, evidence, gap/risk. Link files and artifacts.
- List defects by priority with reproduction/evidence: blockers, significant issues, minor notes. Separate observed facts from suggested fixes.
- End with residual risk, skipped optional coverage, and next action to reach PASS. Never bury a FAILED/PARTIAL row under a confident summary.
- Overall: PASS only if all required criteria have direct evidence and no blocker. PARTIAL if verified work exists but required evidence/work remains. FAILED if a required criterion/check demonstrably fails. SKIPPED is a row status, not whole-change approval.

## Compact report template

```markdown
## Change review: <task/build>
**Verdict:** PASS | PARTIAL | FAILED
**Scope:** <reviewed / not reviewed>
| Area | Status | Evidence or gap |
| --- | --- | --- |
| Request match | PASS | <files + observed behavior> |
| Logic & tests | PASS/PARTIAL/FAILED | <command + actual result> |
| Types & build | ... | <command + result> |
| Performance | ... | <measurement or unverified> |
| Visual | ... | <artifact paths inspected; VISUAL REVIEW REQUIRED if none> |
| Responsive/input | ... | <profiles exercised> |
| Platform | ... | <web verified; templates/unverified> |
**Defects/blockers:** ...
**Residual risk/next action:** ...
```

Related: [develop-web-game](../develop-web-game/SKILL.md), [game-regression-guard](../game-regression-guard/SKILL.md), [game-browser-qa](../game-browser-qa/SKILL.md), [visual-quality-review](../visual-quality-review/SKILL.md).
