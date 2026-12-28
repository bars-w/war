/**
 * Playgama composition for the isolated Playgama artifact (selected by the
 * `@online` Vite alias only when GAMEKIT_PLATFORM=playgama).
 *
 * Everything online here goes through the official `@playgama/bridge` runtime
 * that `PlaygamaPlatformAdapter.init()` already awaited:
 * - multiplayer relay: `PlaygamaMultiplayerAdapter` -> `PlaygamaRoomSession`
 * - personal duel ladder: `openPlaygamaBridgeRatingSession` (Bridge Storage)
 * - public table: `readRatingLeaderboard` (`duel_rating_net` Sum table)
 *
 * Own-server auth, tickets, WebSocket transport and OnlineController are
 * deliberately absent from this module graph.
 */
import officialBridge from '@playgama/bridge';
import { PlaygamaMultiplayerError } from '../features/online/playgama-multiplayer-port';
import type { PlaygamaMultiplayerPort } from '../features/online/playgama-multiplayer-port';
import type { PlaygamaOpenSessionResult } from '../features/rating/playgama-rating-session';
import { PlaygamaMultiplayerAdapter } from '../platform/playgama/multiplayer-adapter';
import type { PlaygamaMultiplayerBridgeLike } from '../platform/playgama/multiplayer-adapter';
import {
  openPlaygamaBridgeRatingSession,
  readRatingLeaderboard,
} from '../platform/playgama/playgama-bridge-rating-adapter';
import type {
  PlaygamaBridgeApi,
  PlaygamaRatingLeaderboardReadResult,
} from '../platform/playgama/playgama-bridge-rating-adapter';
import type { CreateWarOnline, OnlineDriverCreateOptions } from './online-types';
import { PlaygamaOnlineDriver } from './playgama-online-driver';
import type { PlaygamaOnlineDriverOptions } from './playgama-online-driver';

/** The official Bridge instance satisfies both the multiplayer and rating adapter surfaces. */
export type PlaygamaRuntimeBridge = PlaygamaBridgeApi & PlaygamaMultiplayerBridgeLike;
const officialRuntimeBridge: PlaygamaRuntimeBridge = officialBridge;

/** Test seams: production uses the official Bridge and the real adapters. */
export interface PlaygamaOnlineCompositionOverrides {
  readonly bridge?: PlaygamaRuntimeBridge | null;
  readonly port?: PlaygamaMultiplayerPort;
  readonly openRating?: () => Promise<PlaygamaOpenSessionResult>;
  readonly readLeaderboard?: () => Promise<PlaygamaRatingLeaderboardReadResult>;
  readonly createSession?: PlaygamaOnlineDriverOptions['createSession'];
  readonly sessionOverrides?: PlaygamaOnlineDriverOptions['sessionOverrides'];
  readonly timers?: PlaygamaOnlineDriverOptions['timers'];
  readonly snapshotTimeoutMs?: number;
  readonly inputIntervalMs?: number;
  readonly now?: () => number;
  readonly inputClass?: PlaygamaOnlineDriverOptions['inputClass'];
}

/**
 * Builds the Playgama-only online driver. `createPort` is lazy so an
 * uninitialized/broken Bridge becomes a clear "unavailable" notice in the
 * dialog instead of breaking offline boot.
 */
export function createPlaygamaOnline(
  options: OnlineDriverCreateOptions,
  overrides: PlaygamaOnlineCompositionOverrides = {},
): PlaygamaOnlineDriver {
  const bridge = overrides.bridge === undefined ? officialRuntimeBridge : overrides.bridge;
  const injectedPort = overrides.port ?? null;
  const openRating =
    overrides.openRating ??
    (() =>
      bridge !== null
        ? openPlaygamaBridgeRatingSession(bridge)
        : Promise.resolve<PlaygamaOpenSessionResult>({
            ok: false,
            error: { code: 'storage-load-failed', message: 'Playgama Bridge is unavailable' },
          }));
  const readLeaderboard =
    overrides.readLeaderboard ??
    (() =>
      bridge !== null
        ? readRatingLeaderboard(bridge)
        : Promise.resolve<PlaygamaRatingLeaderboardReadResult>({
            visible: false,
            reason: 'not_available',
          }));
  return new PlaygamaOnlineDriver({
    host: options.host,
    createPort: () => {
      if (injectedPort !== null) return injectedPort;
      if (bridge === null) throw new PlaygamaMultiplayerError('sdk_unavailable', 'init');
      return new PlaygamaMultiplayerAdapter(bridge);
    },
    openRating,
    readLeaderboard,
    ...(overrides.createSession !== undefined ? { createSession: overrides.createSession } : {}),
    ...(overrides.sessionOverrides !== undefined ? { sessionOverrides: overrides.sessionOverrides } : {}),
    ...(overrides.timers !== undefined ? { timers: overrides.timers } : {}),
    ...(overrides.snapshotTimeoutMs !== undefined ? { snapshotTimeoutMs: overrides.snapshotTimeoutMs } : {}),
    ...(overrides.inputIntervalMs !== undefined ? { inputIntervalMs: overrides.inputIntervalMs } : {}),
    ...(overrides.now !== undefined ? { now: overrides.now } : {}),
    ...(overrides.inputClass !== undefined ? { inputClass: overrides.inputClass } : {}),
  });
}

/** Build-time entry selected for the Playgama artifact through the `@online` Vite alias. */
export const createWarOnline: CreateWarOnline = (options) => createPlaygamaOnline(options);
