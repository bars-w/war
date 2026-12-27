# Adapter contracts and test matrix

Illustrative shape only; align with real `src/platform/contracts`.

```ts
type Result<T, E extends string = string> =
  | { ok: true; value: T }
  | { ok: false; error: E; retryable?: boolean };
interface PlatformAdapter {
  readonly id: string;
  init(): Promise<void>;
  getCapabilities(): Readonly<Record<string, boolean>>;
  dispose(): Promise<void> | void;
  // Dedicated facets: ads, auth, saves, purchases, leaderboards, analytics.
}
```

Keep ports narrow/plain. Translate SDK callbacks into typed facts; unknown payload fields never enter game state. Composition picks one production adapter at build time; independent outputs live under `dist/<id>`. A `platform add` template reports unsupported services until an official SDK is integrated—production never substitutes dev mocks.

## Ads rules

| Event | Pause | Reward | Audio |
| --- | --- | --- | --- |
| Load/request | No ad pause; block duplicate show | None | Unchanged |
| Shown | Add only `ad` reason | None yet | Mute; remember prior owner/state |
| Verified completion | Stay paused until SDK close | Grant once for matching active request key | Ad owns mute |
| Close/error | Release `ad` reason once; other reasons remain | Never revoke valid grant; late/second event no-ops | Restore only if no other mute owner |
| Early close/show failure/timeout | Release ad reason | None | Restore |
| Duplicate/out-of-order/stale callback | No second add/release | Idempotent / ignored by generation | No-op |

Test duplicate reward, duplicate close, reward→error, close→late reward, timeout, concurrent show, dispose while pending, menu already paused, background during ad. Rewards persist atomically in authoritative progression.

## Save envelope and recovery

- Fields: schema version, game id, optional player id, revision/timestamp from trusted source, payload, optional integrity check for corruption detection (not security).
- Validation: types, finite ranges, required collections, known ids, bounded strings; corruption isn't "new game". Preserve raw bad/future data for diagnosis/recovery.
- Recovery order: primary valid → load; primary invalid → keep/quarantine bad copy → load last-good backup; migration needed → backup → pure migrations → validate → atomic write primary/backup; future version → refuse overwrite, inform user.

| Scenario | Expected |
| --- | --- |
| Fresh profile | Defaults only when no save exists for scope |
| Corrupt JSON/partial write | Recover backup or show actionable error; don't overwrite good copy |
| Old save missing optional field | Migration derives/fills; validation passes |
| NaN/out-of-range/unknown id | Reject or sanitize by documented policy; test |
| Storage quota/write failure | Report not saved; preserve previous copy |
| Cloud newer/local newer | Resolve with explicit trusted-revision policy; never silent overwrite |
| Offline/cloud failure | Continue with explicit pending status; reconcile without data loss |
| Wrong player/sign-out | Isolated scope; no leakage |
| Interrupted migration | Backup/recovery still leaves valid data |
| Future schema | Non-destructive refusal |

## Production prohibitions

- No synthetic successful reward, entitlement, rank, cloud confirmation, or purchase from mocks/fallback.
- No SDK secrets/tokens/receipts in URLs, logs, saves, or client-bundled signing keys.
- No unverified SDK methods or invented payloads. Only the web adapter is a real baseline until another official SDK is genuinely integrated.
