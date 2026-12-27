---
name: game-device-adaptation
description: "Adapt Three.js games to devices: capability detection, Auto quality tiers with hysteresis, resolution scaling, input modes, safe areas, context loss and WebGL2 fallback. Use for cross-device work; triggers: адаптация, мобильная версия, качество графики."
---

# Game Device Adaptation

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. Detect real capabilities and measured behavior—not user-agent strings, marketing names, or GPU blacklists.

## Probe capabilities, not device names

- At startup probe what the game uses: real WebGL2 context creation, max texture size/draw buffers/samples, required extensions, renderer limits, display/canvas size, DPR, touch/coarse-pointer support, hover capability, reduced-motion preference, storage.
- Use renderer capability APIs where available in pinned Three.js r188. `deviceMemory`, `hardwareConcurrency`, GPU renderer strings are hints only—never authorization or hard requirements.
- Touch is an input capability, not a device class: hybrid laptops/tablets can use mouse, keyboard, touch. Track active/available modalities, not `isMobile`.
- Pass detected capabilities/quality profile as data to composition. Features/UI read stable profile objects, not scattered browser globals.
- If WebGL2 truly cannot initialize, show a clear DOM message with minimum requirements and next steps (enable browser hardware acceleration/update/try another device). Never leave a blank canvas or fake gameplay.
- Distinguish initial fatal failure from temporary context loss; both need explicit UX.

## Run Auto quality with hysteresis

- Quality choices: `Auto` plus `Low`, `Medium`, `High`, `Ultra`, each mapped to a coherent knob set. Auto starts conservatively on cold/unknown hardware and raises quality only after stable measurements.
- Starting tiers: Low = render scale ~0.67–0.85/DPR cap 1, shadows off or one 512 map, little/no post, reduced particles/textures/LOD. Medium = scale ~0.85–1.0/DPR cap ~1.25, one ~1024 shadow map, light bloom optional. High = native-aware scale ~1.0–1.5, 1–2 shadows ≤2048, selective post. Ultra = up to native DPR ~2, full post, larger shadows/effects only with measured headroom. Calibrate; these are starting values.
- **Warm-up:** ignore loading, compilation, and initial unstable frames. Auto starts below Ultra and measures actual play.
- **Stable stats:** keep recent valid frame intervals (e.g. ≥60 frames and ≥1–2 s). Use rolling median + p95, ignore hidden-tab/pause gaps (>100 ms), reset after visibility resume, resize, or tier change. Account for display refresh when interpreting FPS/p95; use dropped intervals/long-frame rate rather than assuming 60 Hz.
- **Hysteresis:** step down only after sustained p95 over the down threshold; step up only after several stable windows with p95 below a lower threshold and enough headroom. Downshift sooner than upshift; reset window and enforce cooldown after any change.
- **Cooldown:** e.g. seconds between tier/scale changes; never change every noisy frame. Pause adaptation during menus/hidden state where sensible. Don't alter hazard/cooldown speeds for fairness.
- **Adaptive resolution:** separate fine-grained render-scale control within tier bounds (small debounced steps). Update pixel ratio/render targets/camera uniforms together; keep CSS canvas size and pointer mapping correct. Cap at native DPR. Do not blur UI text; render UI outside lowered 3D resolution.
- Persist automatically only `Auto`/manual choice; never overwrite manual override with Auto. Store under a versioned validated key; handle storage exceptions. Invalid stored values fall back safely.
- Expose current quality/effective settings in UI/settings; manual tier disables automatic tier switching for session/reload. Document any per-tier feature disablement.
- Log/expose effective tier, render scale, and DPR in test diagnostics so QA can correlate screenshots and frame stats with the active profile.

## Layout, resize, iframes, WebViews

- Use `viewport-fit=cover` meta, `env(safe-area-inset-*)` padding, `100dvh` with fallback, flexible layout, and intentional `touch-action` on the game surface.
- Observe the actual game root with `ResizeObserver`; also handle window resize/orientation/visualViewport changes. Address-bar show/hide, split view, embedded iframe, browser zoom, and WebView can change viewport/DPR without reload.
- Recompute renderer size, projection aspect, render targets, UI reflow, hit regions, and camera framing together. Debounce if needed, but never leave stale canvas size.
- Preserve simulation state across resize; pause/reframe only when design requires. Test live orientation/resize, not only reload at another size.
- Touch controls live in thumb-safe zones and don't cover required HUD. Safe-area insets may be 0 in iframes/desktop; physical notch/gesture testing still needed for standalone confidence.

## Touch, mouse, keyboard, hybrid

- Prefer Pointer Events or one unified input layer; avoid mixing touch + mouse + synthetic click listeners that duplicate actions.
- Normalize coordinates at CSS/backing resolution and any DPR/scale. Track `pointerId` per active contact so multi-touch (move + jump/look) works.
- For drag/sticks/look, use pointer capture deliberately and end on `pointerup`, `pointercancel`, and `lostpointercapture`. Never leave a stick/button latched after cancel.
- On `blur`, visibility loss, orientation change, menus/ads, or focus loss, clear held keys, stick vectors, presses, and drag captures. Require fresh input after resume; closing an ad/menu must not fire an action.
- Show control prompts for active/last-used modality. Don't enable hover-only affordances on touch; keep menus keyboard accessible.
- Ensure no synthetic double events trigger two jumps/attacks; add regression tests for touch→click sequences if DOM controls overlay canvas.

## Context loss and resume lifecycle

- Listen for `webglcontextlost`; where restoration is intended, request/prevent default via supported event behavior, stop/pause rendering+gameplay with a dedicated pause reason, and show clear UI. Don't keep submitting draws or advancing timed hazards.
- On restore, reinitialize renderer-owned GPU state as required by pinned Three.js, rebuild/reupload owned resources, recompile materials, reapply size/quality, then resume safely or offer restart from deterministic state.
- If restore fails/times out, show requirements/error or offer safe restart. Test real browser loss/restore—not only a synthetic event.
- Reattach listeners/observers idempotently; retries or visibility changes must not duplicate hooks. Window blur/visibility resume is distinct from context loss and has its own pause reason.

## Verify with honest evidence

- Use CLI `devices` / `npm run test:devices` for configured profiles/checks; inspect what they actually cover. Unit-test tier controller (warmup, hysteresis, cooldown, manual lock, storage, hidden gaps, resize reset), capability mapping, and resize/input cleanup.
- CI/headless SwiftShader or emulated devices prove code paths/layout, not physical-phone frame rate, thermal throttling, memory pressure, real touch latency, or notch behavior.
- Exercise screenshots/interactions for desktop, touch/hybrid, portrait/short landscape, iframe/WebView, reduced motion, each tier, blur/resize, context loss, WebGL2 failure. Report unverified hardware honestly. Related: [game-performance](../game-performance/SKILL.md), [game-ui-design](../game-ui-design/SKILL.md), [game-camera](../game-camera/SKILL.md), [game-browser-qa](../game-browser-qa/SKILL.md).
