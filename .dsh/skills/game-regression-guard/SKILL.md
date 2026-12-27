---
name: game-regression-guard
description: "Guard a fix or change against regressions: dependency impact, reproduce before fixing, regression test first, adjacent mechanics, minimal diff and evidence. Use when fixing bugs; triggers: регрессия, багфикс, тест перед исправлением, защита от регрессий."
---

# Game Regression Guard

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. Use imported `systematic-debugging`, `test-driven-development`, and `verification-before-completion` as working methods; naming them is not evidence. A fix is done when the cause is proven, guarded, and neighbors still work.

## Reproduce before editing

- State the bug as an observable contract: setup/input/build → actual result → expected result. "Feels bad" becomes a concrete case (a press one tick before landing never triggers buffered jump).
- Reproduce on current code with the smallest deterministic setup. Save the command/seed/state, failing test, output, screenshot, or log. No reproduction means no proof of fix yet.
- Find the root cause before patching: trace owning feature, config/values, simulation time, input/adapter path, and recent diff. Use [game-code-navigation](../game-code-navigation/SKILL.md) for narrow search and semantic confirmation.
- Prefer a small probe/test that isolates the cause over speculative multi-file edits. Check whether the report is a symptom of an earlier boundary violation.
- Read the failing path yourself; don't trust the bug report's diagnosis or guessed line numbers without confirming in current code.

## Add the regression guard first

- Write a focused test that fails for the reproduced cause, run it, record the red result. Pure logic bugs get pure simulation tests with manual time—no renderer, DOM, or real waits.
- State the expected failure mode before running. If the test fails for an unrelated setup reason, fix the test first; it hasn't reproduced the bug yet.
- Reuse existing fixtures/builders; don't reimplement game logic inside the test, or the test can pass while runtime is wrong.
- Assert behavior/invariants, not implementation trivia: equal results at 30/60/144 FPS, exact cooldown/buffer boundary, duplicate pickup pays once, pause leaves zero hidden ticks, restart clears state/listeners, missing asset fails loudly, Auto never overwrites manual tier.
- For browser/DOM/visual/timing bugs, add the narrowest browser interaction or controlled screenshot that exposes it. Inspect baseline/current images; never auto-accept a visual update. See [visual-quality-review](../visual-quality-review/SKILL.md).
- A test that passes before the fix does not guard this bug. If automation is truly blocked, document the manual reproduction and why; label it unverified, not green.

## Map the affected neighborhood

- Use semantic references/imports, CLI `refs` (`npm run gamekit -- refs`) when available, and `npm run arch:check` to find callers/consumers of changed functions, state/events, types/config, assets/clips, or contracts.
- Check plausible adjacent mechanics: frame pacing, collision boundaries, one-shot rewards, pause/reset, input modality, camera framing, UI binding, save format/capabilities, asset manifest.
- Asset changes: dependents of renamed nodes/materials/clips, collision contract, LOD/preview, build bundle. Platform changes: contract semantics across adapters/fakes, lifecycle cleanup, bundle/mocks isolation.
- Add/execute adjacent regression tests at the other side of the boundary (e.g. press exactly at buffer expiry vs one tick after). Don't run unrelated suites by ritual; choose from impact.
- For config/balance changes, test through the runtime consumer, not only a JSON snapshot.
- Check teardown/pool/listener cleanup in tests; leaked state can hide or create the failure.

## Make the smallest correct change

- Fix at the owning boundary. Reject symptom patches: arbitrary timers for scheduling bugs, speed tweaks in views, blanket catches hiding errors, loosened thresholds to get green.
- Avoid unrelated refactors, renames, formatting, dependency upgrades, balance changes, or generated-file churn. If a supporting change expands scope, explain why and verify its consumers.
- Preserve unrelated user edits. Never revert/overwrite files outside the task or use destructive git cleanup. Inspect only your changes in the final diff.
- Comment only non-obvious invariants/decisions. Remove probes, debug logs, unused imports, temporary hooks, and stray artifacts before final checks.

## Verify fix and guardrails

1. Re-run the regression test; it must pass. Evidence includes the earlier red failure and now-green pass, not only a final green suite.
2. Run focused existing tests for affected modules; then relevant `npm run test`, `npm run typecheck`, `npm run lint`, `npm run arch:check`, and applicable `verify`/browser/device/platform checks. Report only executed commands and real results.
3. Reproduce the original scenario end-to-end where practical: real browser input for feel/UI, production smoke for bundling. Unit tests don't prove browser/runtime behavior.
4. Review final diff: each line serves the fix/tests/evidence; cleanup symmetrical; no secrets, debug hooks, mock production fallbacks, or new cycles/SDK leakage.
5. Record reproduction, root cause, fix, red→green test, actual command results, impact checked, residual risk. Use [game-change-review](../game-change-review/SKILL.md) for reporting.

- If the regression test now passes without a fix, inspect the test/setup for false positives and rerun from clean state; don't accept the green.
- Leave the regression test discoverable with a descriptive name and the exact invocation in your evidence.

## Stop and report instead of guessing

- Reproduction/root cause unknown: don't stack speculative patches. Report evidence and next diagnostic.
- Fix touches shared contracts/many consumers: map impact, add contract tests, escalate scope/risk before broad edits.
- Flaky/environment-dependent test: unresolved evidence; don't hide with sleeps, retries, larger timeouts, or skipped assertions.
- Visual changes without inspectable captures: status **`VISUAL REVIEW REQUIRED`**, not PASS. No physical-device proof from headless/emulation.

Related: [gameplay-engineering](../gameplay-engineering/SKILL.md), [game-architecture](../game-architecture/SKILL.md), [game-browser-qa](../game-browser-qa/SKILL.md), [game-performance](../game-performance/SKILL.md).
