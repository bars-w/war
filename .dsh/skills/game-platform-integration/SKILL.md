---
name: game-platform-integration
description: "Integrate platforms behind typed adapters: lifecycle, ads, auth, cloud saves, purchases, leaderboards, analytics and isolated builds. Only web is baseline; others are templates until an official SDK is added. Triggers: платформа, SDK, реклама, сохранения."
---

# Game Platform Integration

Original GameKit V2 guidance. Workspace `AGENTS.md` and GameKit rules override this skill. **Web is the only real adapter baseline.** Other platform adapters are templates/contracts until an official SDK is explicitly added and verified; never present a template as working production integration.

## Typed adapters and isolation

- Define `src/platform/contracts` ports for only needed capabilities: init/lifecycle, capabilities, ads (rewarded/interstitial), auth/player, local/cloud saves, purchases, leaderboards, localization, analytics, sharing, platform-specific services.
- Model unsupported as explicit capability/typed error, never fake success. Adapters translate SDK data into plain domain values (`PlayerId`, `SaveEnvelope`, receipt token/id), own timeouts/retries, and never leak SDK objects/callbacks into game state.
- SDK imports, globals, and callbacks live only under `src/platform/adapters/<id>`. Features, core, render, animation, UI, assets depend only on contracts/view models—never a concrete adapter or `platform === 'x'` checks. Ask for capabilities instead.
- `src/app` composes one selected adapter via build-time selection; don't ship sibling SDKs/bundles in a platform's artifact. Follow actual project selection config; outputs are independent under `dist/<id>`.
- CLI routes include `platforms`, `platform add`, `build`, `package`; use installed help/current output for arguments. `platform add` creates scaffolding, not verified integration. Project checks include `npm run test:platforms`, `arch:check`, build/package; report only what ran.
- Add real SDKs only from official docs and pinned versions. Do not invent method names, callback payloads, server endpoints, signing, or SDK behavior. If network/SDK is unavailable, document the gap.
- Keep contracts minimal and typed; version/deprecate fields deliberately rather than leaking raw SDK responses through generic bags.
- Recompute or clearly refresh capability state after init/sign-in changes; UI and features react to a known capability snapshot.
- Persist only game-owned plain data; platform tokens, raw SDK objects, and secrets stay inside adapter/platform storage.

## Lifecycle and pause ownership

- Normalize init/focus/suspend/resume/external intent/sign-in changes into adapter facts; don't let SDK callbacks mutate simulation/UI directly. Queue or translate via app orchestration.
- States: `unavailable`, `initializing`, `ready`, `failed`; optional services may be unavailable while the game runs. Required failures show actionable messages.
- Pause is a set of independent reasons (`menu`, `ad`, `platform`, `visibility`, `tutorial`, `context-loss`). Resuming/clearing one never resumes another. An ad adds/removes only its own reason and restores exact prior state/audio.
- Init/dispose handles and async operations carry a generation/request token. Ignore stale/late callbacks after teardown/restart. Unsubscribe SDK listeners on dispose.

## Ads: reward exactly once

- Rewarded and interstitial are separate typed placements. Check capability/ready before show, hide/disable unavailable actions, block concurrent/duplicate requests, and never silently substitute success.
- **Rewarded:** explicit user action → record request/generation → show → pause gameplay via `ad` reason and mute game audio appropriately → observe SDK reward/completion and close/error outcomes. Grant only on verified completion for that request; show failure, early close, or load error grants nothing.
- Reward delivery is idempotent: atomic check-and-mark by reward/request transaction key. Duplicate reward callbacks, repeated close events, late callbacks, or retries grant at most once. Closing after a verified reward does not revoke it; closing early never grants.
- Release ad pause/unmute only once on close/error and only the ad's pause reason/audio owner. If game was already paused by menu or app backgrounded, preserve that reason.
- **Interstitial:** natural breaks only, cooldown/frequency limits, not critical inputs or every retry. Dismissal/failure continues cleanly. Handle already-showing/out-of-order events without stacking overlays.
- Test with controllable fakes: duplicate reward/close, reward-then-error, error-then-late-reward, close-before-reward, timeout, concurrent show, dispose pending, menu already paused, background interruption. See [references/adapter-contracts-and-tests.md](references/adapter-contracts-and-tests.md).

## Auth, player data, saves

- Auth capability optional for guest modes. Normalize identity to opaque player id; never store tokens/secrets/raw SDK user in saves, logs, analytics, or view state. Sign-out clears adapter scoped state; cloud/local saves isolate by user scope.
- **Versioning/validation:** envelope carries schema version, game/player scope, revision/timestamp, compact plain state. Validate types, ranges, ids, finite numbers on read; defaults only for new games, not silently for corrupt saves. No Three.js objects/payload dumps.
- **Writes/backups:** atomic strategy where storage permits (temp then swap/rename or platform equivalent); retain last-known-good backup. Surface quota/write failures; never claim saved. Preserve corrupt/future-version data rather than overwriting with defaults.
- **Migration:** pure stepwise `vN→vN+1` functions; back up before migrating; validate result. Test old valid, missing optional fields, bad values, future version. Future schema refuses destructive write.
- **Local vs cloud:** explicit conflict policy using trusted revision/timestamp—not device clock guessing. Compare, resolve deterministically, confirm upload via SDK result; never show optimistic saved state. Offline queues reconcile without overwriting newer progress. Sign-out/cross-device scope tested. Details/matrix: [adapter-contracts-and-tests.md](references/adapter-contracts-and-tests.md).
- Test save failure paths alongside happy restore: storage denied/quota, corrupt primary plus valid backup, interrupted migration, future version, and offline reconciliation.

## Purchases, leaderboards, localization, analytics, sharing

- **Purchases:** capability-gated. Entitlements require official server/platform verification; client callback, name, or price callback is not proof. Keep receipts/transaction ids opaque, verify per official flow, grant idempotently per transaction/entitlement, handle pending/cancel/already-owned/duplicate/restore/refund-revoke. No signing secrets/tokens in client. Web normally reports unsupported—never fake store success. Mocks only test/dev.
- **Leaderboards:** submit validated scores from trusted rule path with idempotent run/score id; surface offline/failure and don't show published before confirmed. Competitive integrity needs official/server validation; no client-trusted cheating path.
- **Localization:** locale from platform/browser with fallback; typed string tables including Russian, plural/gender rules, missing-key behavior, font/glyph coverage. Real localized strings drive responsive tests; don't claim languages without resources/fonts.
- **Analytics/crash/consent:** adapter-queued typed events, consent/opt-out respected, sampling/debug exclusion. Never log PII, auth tokens, full saves, receipts, secrets. Failure never blocks play; test mode doesn't pollute metrics.
- **Sharing:** explicit user action only, native share capability/fallback; handle cancel/unsupported; no auto-share or private data leaks. **Platform-specific** facets stay typed/capability-gated; web uses only verified browser APIs with graceful fallback.

## Mocks, builds, evidence

- Production adapters use real supported SDK calls or report unsupported/unavailable. Never return synthetic purchases, ad rewards, leaderboard ranks, or cloud confirmations from prod fallback. Fakes/mocks live in tests or explicit dev/test-gated code, never auto-selected for production.
- Contract-test every adapter fake/real for success/error/cancel/duplicate/late/lifecycle parity. Bundle-isolation tests: each `dist/<id>` lacks sibling SDKs and mock markers; features/UI/core/render have no concrete adapter imports.
- Keep mocks clearly named test/dev fakes; gate them by build mode and assert production artifacts cannot reach them.
- Run relevant tests/checks, inspect real build output, and report them. Templates and browser evidence do not certify external platforms; real SDK/lifecycle/ads/saves/purchases/leaderboards require target-platform verification. Related: [game-architecture](../game-architecture/SKILL.md), [game-browser-qa](../game-browser-qa/SKILL.md), [game-device-adaptation](../game-device-adaptation/SKILL.md).
