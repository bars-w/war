/**
 * Playgama Bridge adapter for the separate Playgama personal rating ladder.
 *
 * This directory is the only place allowed to import `@playgama/bridge`. The
 * adapter is intentionally not wired into the web application bundle: the
 * Playgama artifact will compose it from its own entry point after
 * `bridge.initialize()` has resolved.
 *
 * Bridge 2.5.3 behaviour relied on here:
 * - `bridge.storage.get([key])` parses stored JSON text by default
 *   (`tryParseJson` defaults to `true`), so a snapshot written as JSON text can
 *   come back as an object. The pure rating session owns a string-or-null
 *   snapshot contract, so `load()` re-encodes non-string values back to JSON
 *   text instead of treating them as missing or corrupt. Missing keys resolve
 *   to `null`.
 * - `bridge.storage.set([key], [json])` resolves when Bridge accepts the write
 *   into its storage pipeline; rejections propagate unchanged.
 * - `bridge.leaderboards.type` is `'in_game'` only when the SaaS leaderboards
 *   adapter is active for this platform (`playgama` / `qa_tool` with the
 *   `saas` config block). Only that mode can both submit the Sum delta and read
 *   the public table.
 * - There are no automatic retries here. `leaderboards.setScore` sends a Sum
 *   delta and is not idempotent by match id; the rating session publishes at
 *   most once and exposes a failed publication to the caller.
 */

import officialBridge from '@playgama/bridge';
import type { PlaygamaBridge } from '@playgama/bridge';
import { publicRatingFromScore } from '../../features/rating/rating';
import {
  PLAYGAMA_DUEL_LEADERBOARD_ID,
  PLAYGAMA_RATING_STORAGE_KEY,
  openPlaygamaRatingSession,
} from '../../features/rating/playgama-rating-session';
import type {
  PlaygamaLeaderboard,
  PlaygamaOpenSessionResult,
  PlaygamaRatingStorage,
} from '../../features/rating/playgama-rating-session';

/** Leaderboards mode reported by the SDK for the active platform and config. */
export type PlaygamaBridgeLeaderboardType = PlaygamaBridge['leaderboards']['type'];

/**
 * Structural shape of an entry returned by `bridge.leaderboards.getEntries`.
 * `photo` is accepted but deliberately not exposed by the rating table.
 */
export interface PlaygamaLeaderboardSourceEntry {
  readonly id: string;
  readonly name: string;
  readonly score: number;
  readonly rank: number;
  readonly photo?: string | null;
}

/** Narrow Bridge Storage surface used by the rating adapter. */
export interface PlaygamaBridgeStorageApi {
  get(keys: string[]): Promise<unknown>;
  set(keys: string[], values: unknown[]): Promise<void>;
}

/** Narrow Bridge Leaderboards surface used by the rating adapter. */
export interface PlaygamaBridgeLeaderboardsApi {
  readonly type: PlaygamaBridgeLeaderboardType;
  setScore(leaderboardId: string, score: number): Promise<unknown>;
  getEntries(leaderboardId: string): Promise<readonly PlaygamaLeaderboardSourceEntry[]>;
}

/**
 * Minimal injectable bridge the rating adapter depends on. The official
 * `PlaygamaBridge` instance satisfies it, and unit tests inject a fake.
 */
export interface PlaygamaBridgeApi {
  readonly storage: PlaygamaBridgeStorageApi;
  readonly leaderboards: PlaygamaBridgeLeaderboardsApi;
}

/**
 * One normalized row of the public Sum table. This is public platform data and
 * is never merged with the personal rating snapshot stored via Bridge Storage.
 */
export interface PlaygamaPublicRatingEntry {
  readonly id: string;
  readonly name: string;
  /** Raw Sum score: accumulated rating deltas relative to the 1000 start. */
  readonly score: number;
  /** Public ladder rating: `publicRatingFromScore(score)` = 1000 + score. */
  readonly publicRating: number;
  readonly rank: number;
}

/** Why the public table must be hidden. The personal ladder keeps working. */
export type PlaygamaRatingLeaderboardHiddenReason = 'not_available' | 'request_failed';

/**
 * Result of reading the public table. `visible: false` tells the UI to hide
 * the global table: leaderboards are unavailable on this platform/config or
 * the read failed. This does not change the rating duel's status.
 */
export type PlaygamaRatingLeaderboardReadResult =
  | { readonly visible: true; readonly entries: readonly PlaygamaPublicRatingEntry[] }
  | { readonly visible: false; readonly reason: PlaygamaRatingLeaderboardHiddenReason };

/**
 * Converts a value returned by `bridge.storage.get([key])` into the snapshot
 * text contract of `PlaygamaRatingStorage`. Missing/empty values become `null`;
 * text is returned untouched; values already parsed by Bridge (its default
 * `tryParseJson` mode) are encoded back to JSON text.
 */
function storedSnapshotText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  const text = JSON.stringify(value);
  if (text === undefined) {
    throw new Error('Playgama Bridge storage returned a value that is not serializable as JSON');
  }
  return text;
}

function firstStoredValue(response: unknown): unknown {
  if (!Array.isArray(response)) return response;
  const values: readonly unknown[] = response;
  return values[0];
}

function normalizePublicEntry(entry: PlaygamaLeaderboardSourceEntry): PlaygamaPublicRatingEntry {
  if (typeof entry.id !== 'string' || typeof entry.name !== 'string') {
    throw new Error('Playgama leaderboard entry has invalid identity fields');
  }
  if (typeof entry.rank !== 'number' || !Number.isFinite(entry.rank)) {
    throw new Error('Playgama leaderboard entry has an invalid rank');
  }
  // publicRatingFromScore rejects non-finite scores with RatingValidationError.
  const score = entry.score;
  const publicRating = publicRatingFromScore(score);
  return Object.freeze({
    id: entry.id,
    name: entry.name,
    score,
    publicRating,
    rank: entry.rank,
  });
}

/**
 * Reads and normalizes the public Sum table (`permanent` standing, the SDK
 * default period). Returns `visible: false` without calling `getEntries` when
 * the actual leaderboards type is not `in_game`, and returns
 * `visible: false, reason: 'request_failed'` when the read or normalization
 * fails. This function only reads the leaderboard; it never touches personal
 * storage and never submits a score.
 */
export async function readRatingLeaderboard(
  bridge: PlaygamaBridgeApi = officialBridge,
): Promise<PlaygamaRatingLeaderboardReadResult> {
  try {
    if (bridge.leaderboards.type !== 'in_game') {
      return { visible: false, reason: 'not_available' };
    }
    const rawEntries = await bridge.leaderboards.getEntries(PLAYGAMA_DUEL_LEADERBOARD_ID);
    if (!Array.isArray(rawEntries)) {
      return { visible: false, reason: 'request_failed' };
    }
    const sourceEntries: readonly PlaygamaLeaderboardSourceEntry[] = rawEntries;
    const entries = sourceEntries.map((entry) => normalizePublicEntry(entry));
    return { visible: true, entries: Object.freeze(entries) };
  } catch {
    return { visible: false, reason: 'request_failed' };
  }
}

/**
 * Implements both rating ports over one Bridge instance:
 * - `PlaygamaRatingStorage`: one JSON text snapshot under
 *   `PLAYGAMA_RATING_STORAGE_KEY` via `storage.get` / `storage.set`. No Web
 *   Storage, IndexedDB or other persistence is used or bypassed.
 * - `PlaygamaLeaderboard`: `setScore` sends the verified local Elo delta to the
 *   `duel_rating_net` Sum table only when `leaderboards.type === 'in_game'`.
 *   SDK errors propagate unchanged and are never retried here.
 * - `readRatingLeaderboard()` exposes the separate public table.
 */
export class PlaygamaBridgeRatingAdapter implements PlaygamaRatingStorage, PlaygamaLeaderboard {
  private readonly bridge: PlaygamaBridgeApi;

  constructor(bridge: PlaygamaBridgeApi = officialBridge) {
    this.bridge = bridge;
  }

  async load(): Promise<string | null> {
    const response: unknown = await this.bridge.storage.get([PLAYGAMA_RATING_STORAGE_KEY]);
    return storedSnapshotText(firstStoredValue(response));
  }

  async save(json: string): Promise<void> {
    await this.bridge.storage.set([PLAYGAMA_RATING_STORAGE_KEY], [json]);
  }

  isAvailable(): boolean {
    return this.bridge.leaderboards.type === 'in_game';
  }

  async submitDelta(delta: number, matchId: string): Promise<void> {
    // matchId is correlation only: the SaaS Sum API is not idempotent by it.
    void matchId;
    const type = this.bridge.leaderboards.type;
    if (type !== 'in_game') {
      throw new Error(`Playgama leaderboard is not available for rating publication: type=${type}`);
    }
    await this.bridge.leaderboards.setScore(PLAYGAMA_DUEL_LEADERBOARD_ID, delta);
  }

  readRatingLeaderboard(): Promise<PlaygamaRatingLeaderboardReadResult> {
    return readRatingLeaderboard(this.bridge);
  }
}

/**
 * Creates the Bridge ports over an injectable bridge (the real SDK instance by
 * default) and opens the real pure rating session via
 * `openPlaygamaRatingSession({ storage, leaderboard })`. Returns the session's
 * typed result unchanged: a storage read failure comes back as
 * `{ ok: false, error }`, never as silent defaults, Web Storage or a retry, so
 * the caller decides how to surface or fall back in the UI.
 *
 * Call only after `bridge.initialize()` has completed in the Playgama build.
 */
export function openPlaygamaBridgeRatingSession(
  bridge: PlaygamaBridgeApi = officialBridge,
): Promise<PlaygamaOpenSessionResult> {
  const adapter = new PlaygamaBridgeRatingAdapter(bridge);
  return openPlaygamaRatingSession({ storage: adapter, leaderboard: adapter });
}
