---
name: game-ui-design
description: "Design and QA game HUDs, menus and panels: hierarchy, typography, icons, button states, transitions, responsive layout, touch/keyboard and accessibility. Use for UI work; triggers: интерфейс, HUD, меню, UI/UX, доступность."
---

# Game UI Design

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. UI is part of art direction and input design, not raw browser controls over a canvas.

## Use the project's UI system

- Build from existing UI components/tokens; if DOM/CSS, style real controls consistently. Never ship raw default HTML buttons, inputs, or blue links in a finished game UI.
- Extend shared tokens: palette, spacing, radius, stroke, shadow, type scale, motion. Match `art/STYLE.md` but prioritize legibility over bright/dark gameplay.
- Separate HUD bindings/view models from rules. UI sends explicit commands (`start`, `restart`, `selectQuality`, `resume`), never mutates simulation objects.
- Keep UI outside 3D postprocessing/bloom so text stays crisp. Decide pointer ownership between canvas and overlay per region.

## Hierarchy and content

- One primary task per screen. HUD: primary objective/status, then counters/meters, then controls/help. Group related info, align to a grid, use whitespace.
- Keep persistent HUD compact near edges/safe areas; never cover player, route, hazards, crosshair, or touch steering. Collapse optional help.
- Menus: clear title/value, one dominant primary action, quieter secondary actions, separated/confirmed destructive actions. Settings expose only real supported capabilities.
- Show truth: loading = in progress; disabled/unavailable derives from capability; errors give next step. Never fake ad/purchase/save success in UI.
- Inventory/panels: consistent item card anatomy (icon, name, quantity/status, action), clear selection, empty states, scroll/paging. Add search/grouping only at real scale.
- HUD values come from authoritative state/view model. Tweening numbers must end at the committed value and reset on restart.

## Typography and icons

- Pair a display/title face with a legible UI/body face covering Cyrillic and every shipped locale. Limit families/weights; verify bundled fonts/fallbacks.
- Pick sizes for viewing distance. Mobile body often ≥14–16 CSS px; touch actions/controls around 44 CSS px targets, never impractically small. Allow wrapping; avoid clipped instructions. Use tabular figures for changing timers/scores where available.
- Keep line length/leading comfortable for scanning. Reserve caps/tracking for short labels. Check contrast: ~4.5:1 for normal text, ~3:1 for large text/UI boundaries; verify over bright sky and emissive VFX using scrims/outlines/panels.
- Use one coherent icon family/grid/stroke/corner language derived from game motifs. Avoid mixed packs/emoji chrome. Label unfamiliar icons and give accessible names.
- Never encode status by color alone. UI sound/haptics reinforce visual/label cues; support zoom/text scaling without broken layout. Don't disable browser zoom merely to prevent scaling.

## Define every interactive state

- Cover default, hover (when hover exists), focus-visible, pressed/active, disabled, selected/toggled, loading/busy, and error as applicable. Focus must be clearly distinct from hover/selected.
- Pointer controls activate on valid release; disabled is semantic and visibly clear, not just slightly dimmer. Busy/loading prevents duplicate activation without losing focus context.
- In DOM use real buttons/links, labels tied to inputs, Enter/Space activation, logical Tab order, Escape for safe dismissal, visible initial focus for menus. Restore focus when a modal closes.
- Opening menus/inventory/dialog adds a pause reason; closing removes only its reason. Opening UI must not fire jump/action on the canvas. Clear held inputs on focus loss.
- Prompts adapt to active input: keyboard glyphs, mouse buttons, or touch gestures. On hybrid devices switch on last-used/available modality, not UA guessing.

## Motion and transitions

- Keep responses prompt: press feedback often ~80–150 ms, small transitions ~150–250 ms as starting points; tune to tone. Prefer transform/opacity; avoid layout thrash and perpetual motion near text.
- Enter/exit states are unambiguous; don't crossfade conflicting actions or let clicks pass through closing overlays. Commit game commands from explicit input, not animation completion.
- Reduced motion/low tier: replace slides/bounces/shake/parallax with short fades or instant changes while preserving confirmation.
- Pause/screen state and animation ownership stay in sync; reopening a menu never leaves stale progress indicators.

## Responsive layout

- Use `viewport-fit=cover`, safe-area env padding, `100dvh` with fallback, and flexible grids/clamp/minmax rather than fixed desktop pixels.
- Use media/container queries and `ResizeObserver` on the actual game root. Handle iframe embedding, split view, address-bar resize, portrait narrow, short landscape, ultrawide, and DPR changes.
- Reprioritize HUD groups by screen: compact counters on small displays, collapse secondary legends, move touch controls to thumb zones, keep required info out of notches. Panels scroll internally with actions reachable.
- Test with longest shipped Russian/English strings, not placeholder text. Real text reveals clipping/overflow that mocked screenshots hide.

## Visual QA checklist

- [ ] No default/unstyled HTML controls; tokens, icons, type, and palette match `art/STYLE.md`.
- [ ] Every applicable state is visible and distinguishable: hover, focus, pressed, disabled, selected, loading, error.
- [ ] HUD text/controls remain readable over brightest, darkest, and busiest gameplay frames; contrast holds.
- [ ] No clipped/truncated labels, unintended overlap, orphan controls, or missed safe-area padding at target viewports.
- [ ] Layout tested in phone portrait/landscape, tablet/desktop, iframe/narrow, and longest strings.
- [ ] Touch targets comfortable; keyboard navigation/focus visible; controls have names; no hover-only action.
- [ ] Menu overlays pause correctly, focus doesn't leak to canvas, restart resets HUD/menus/counters.
- [ ] Reduced-motion variants keep state feedback; animations don't obscure actionable elements.
- [ ] Actual screenshots inspected at relevant states/profiles; console/runtime checks clean; UI stays crisp when render resolution scales down. See [visual-quality-review](../visual-quality-review/SKILL.md), [game-browser-qa](../game-browser-qa/SKILL.md), [game-device-adaptation](../game-device-adaptation/SKILL.md).

Related: [game-art-direction](../game-art-direction/SKILL.md), imported `frontend-design`.
