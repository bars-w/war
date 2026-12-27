---
name: game-browser-qa
description: "Verify browser games with Playwright: real WebGL2 context, console/network/page errors, input, resize, restart, test-only state bridge, screenshots and production smoke. Use for browser QA; triggers: браузерное тестирование, Playwright, смоук, проверка билда."
---

# Game Browser QA

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. Unit tests and a successful compile don't prove the game runs. Inspect the real application and report only what you observed.

## Launch and readiness

- Use Playwright through available browser tooling or project tests. Load imported `webapp-testing` and Playwright browser tools where exposed; don't assume browser/server is running until observed.
- Run the real project server/script; never replace the game with a fixture. Project commands include `npm run test:e2e`, `test:functional`, `test:visual`, `test:devices`, `test:platforms`, `verify`; use relevant ones and inspect results.
- Navigate to the exact URL reported by the environment/terminal. If you must start a server, use a managed background job and clean up only what you started.
- Wait for readiness signals: nonzero canvas backing size, loader gone, expected scene/HUD/game state. `networkidle` alone isn't gameplay ready; prefer condition waits over sleeps.
- Verify a real WebGL2 context exists, not a 2D/placeholder canvas. Record whether rendering is hardware/ANGLE or software SwiftShader; don't claim GPU acceleration without evidence.
- Record browser/version, headed vs headless, URL/build id, and renderer context in evidence.
- If readiness never arrives, capture the blocking overlay/console/network evidence instead of waiting indefinitely.

## Errors and behavior

- Collect `pageerror`, console errors/warnings (separate expected noise), failed requests, HTTP 4xx/5xx, asset failures, WebGL context loss, uncaught exceptions during load and interactions.
- Exercise the core loop with real input: start/restart, move/jump/aim/interact, trigger reward/collision/failure, pause/resume, menu open/close. Assert visible outcomes and state, not just "no exception".
- Cross-check HUD counts/state against visible objects after actions; mismatches expose split-brain presentation.
- Test keyboard/pointer on desktop. For touch use Playwright touch/device emulation with real pointer/touch dispatch; exercise simultaneous controls, cancel/capture loss where possible, menu taps. UA emulation isn't physical hardware.
- Resize/orient while running (not only reload at another size); test iframe/fullscreen variants where targeted. Check canvas, projection, HUD, and touch zones update together.
- Trigger pause/menu during motion; closing it must not fire the action key/pointer or resume while another pause reason remains.
- Check cache-cold/reload asset loading and the fallback shown when WebGL2 cannot start where that path can be exercised.
- Exercise start/restart via both on-screen buttons and keyboard/touch where offered; controls must not conflict or double-activate.
- Confirm DOM inputs overlay the game without leaking keys into gameplay; test focus return and text entry during active play.
- Reload after save/quality/state changes where persistence is promised; verify the same values hydrate UI/runtime.
- Restart/retry/level transition: reset score/collectibles/timers, no duplicate listeners/RAF/canvas, no stale UI, memory/resources reasonable, fresh input works.
- Blur/tab hide/focus return: pause reasons correct, no stuck keys/sticks, no catch-up burst. Context loss/restore fallback checked where supported.
- Capture screenshots at meaningful beats: ready/idle, action, reward/feedback, failure/pause/menu, restart, small/weak and large profiles. Save artifacts; actually inspect images. No visual pass from DOM/logs alone. See [visual-quality-review](../visual-quality-review/SKILL.md).

## Test-only state access

- Prefer visible assertions (HUD text, score, screenshots, console clean). A narrow read-only bridge such as `window.__GAME_TEST__` may expose things pixels can't prove: phase, player position, seed, collected ids, running tier.
- Include it only under an explicit test/dev compile-time gate or project test-surface config. Never enable it by production URL query parameter; never expose cheats/secrets/tokens/arbitrary eval.
- Keep surface minimal; setup hooks (seed, teleport, pause) only where deterministic tests need them. Don't let tests rely on private internals not meant as contracts.
- Keep helpers deterministic and read-only by default; never add user-facing cheats to the bridge.
- Vite build-time flags/defines should allow dead-code elimination; runtime `NODE_ENV` checks alone are weaker. Search/inspect the production bundle and verify the bridge is absent/undefined there.
- Production smoke drives real input/visible state; don't inject debug code into production to make tests pass.

## Production build smoke

- Build through the real project path (`npm run build` and/or CLI `build`/`package`). Serve/inspect the built output via intended preview/static host, not dev server.
- Confirm runtime paths/base prefixes for JS/CSS/GLB/textures/audio; missing built assets fail even if dev worked. Check no development-only bridge/mock/service worker surprises.
- Smoke production: load, WebGL2, start, one real interaction, resize, restart, console/network clean, screenshots. Verify built artifact actually contains current changes (no stale preview server/cache).
- Test subpath/base deployment and reload against cached assets where the project supports them.
- Confirm audio/game start respects browser user-gesture policy; report what couldn't be verified in headless mode.
- If build/browser/serving is blocked, report phase and blocker; a dev-only pass isn't production proof. Don't silently shrink scope.

## Limits and reporting

- Headless Chromium often uses software SwiftShader/ANGLE: proves rendering paths, WebGL validity, layout, basic smoke—not phone FPS, thermals, GPU memory, real touch latency, iOS Safari/WebView quirks, or audio unlock.
- Device emulation approximates viewport/touch/DPR/UA only; it doesn't reproduce GPU, physical notch/gesture, browser chrome resize, or platform SDK/app lifecycle. State physical-device gaps.
- Report checks individually and honestly; "QA passed" cannot cover unrun profiles/states, and harness failures aren't product passes.
- Record URL/build/mode, viewport/profile, actions, expected vs observed state, console/network results, artifacts, and unverified coverage. Commands/scripts not run aren't passes.
- Related: [game-device-adaptation](../game-device-adaptation/SKILL.md), [game-regression-guard](../game-regression-guard/SKILL.md), [game-change-review](../game-change-review/SKILL.md), [game-platform-integration](../game-platform-integration/SKILL.md).
