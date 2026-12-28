/**
 * Platform-neutral online contract consumed by WarApp.
 *
 * The build-time `@online` alias selects either the own-server composition
 * (`online-own-server.ts`, web/VK) or the Playgama Bridge composition
 * (`online-playgama.ts`). WarApp imports only these types and talks to the
 * selected driver through the `HangarOnline` + host-hook surface, so an
 * own-server module can never leak into the Playgama artifact (and vice versa).
 */
import type { MatchCommand, MatchState } from '../features/battle/match/model';
import type { OnlineErrorInfo } from '../features/online/online-match-client';
import type { OnlineMatchEndPayload, OnlinePlaybackStatus } from '../features/online/online-playback';
import type { MatchMode } from '../features/online/protocol';
import type { HangarOnline, OnlineNoticeView } from '../ui/components/ui.types';
import type { OnlineMatchConnectionNotice } from './online-connection';

/** Structural subset of a network playback consumed by WarApp and tests. */
export interface OnlinePlaybackLike {
  readonly snapshot: Readonly<MatchState>;
  readonly finished: boolean;
  readonly end: OnlineMatchEndPayload | null;
  readonly status: OnlinePlaybackStatus;
  readonly error: OnlineErrorInfo | null;
  step(dtSeconds: number, command?: MatchCommand): void;
  dispose(): void;
}

/** One online match started by the active transport driver. */
export interface OnlineMatchSession {
  readonly id: number;
  readonly playback: OnlinePlaybackLike;
  readonly mode: MatchMode;
  readonly matchId: string;
  readonly roomId: string;
  readonly selfPlayerId: string;
  readonly selfSeat: number;
}

export type OnlineMatchTerminal =
  | { readonly kind: 'ended'; readonly end: OnlineMatchEndPayload }
  | { readonly kind: 'aborted'; readonly notice: OnlineNoticeView };

/** Presentation hooks implemented by WarApp. */
export interface OnlineControllerHost {
  /** A match started: load combat assets and enter the match with the playback. */
  onMatchStart(session: OnlineMatchSession): void;
  /** The match ended or aborted: present the result or clean up. */
  onMatchTerminal(session: OnlineMatchSession, terminal: OnlineMatchTerminal): void;
  /**
   * Optional in-match connection/presence update from transports that support
   * reconnects (own-server). `null` means the banner must be hidden.
   */
  onMatchConnection?(session: OnlineMatchSession, notice: OnlineMatchConnectionNotice | null): void;
}

export type OnlineSnapshotWaitResult = 'ready' | 'timeout' | 'interrupted';

/**
 * Additive own-server session access for platform payments (VK). Playgama
 * drivers omit it so own-server origins/tokens can never leak into that build.
 */
export interface OnlineSessionAccess {
  readonly serverUrl: string | null;
  /** In-memory own-server token for authenticated payments; null when unavailable. Never rejects. */
  getSessionToken(): Promise<string | null>;
}

/**
 * Driver surface used by WarApp. `HangarOnline` drives the lobby dialog; the
 * remaining hooks mirror the lifecycle callbacks WarApp already needs for the
 * own-server controller (first-snapshot wait, playing/error/teardown).
 */
export interface WarOnlineDriver extends HangarOnline {
  /** Marks a prepared match as presented; late calls after match_end are ignored. */
  markPlaying(session: OnlineMatchSession): void;
  /** WarApp could not prepare the match (combat assets/first snapshot failed). */
  failMatch(session: OnlineMatchSession, notice: OnlineNoticeView): void;
  /**
   * Resolves when WarApp saw the first real snapshot for the active match, or
   * when the wait timed out / the session ended. Never hangs.
   */
  waitForFirstSnapshot(session: OnlineMatchSession, timeoutMs?: number): Promise<OnlineSnapshotWaitResult>;
  /** WarApp-level teardown of any online activity (leave match, context loss). */
  abandon(): void;
  dispose(): void;
  /**
   * Own-server-only capability (VK/web composition); absent for Playgama.
   * The VK commerce composition uses it for payments catalog/inventory calls
   * without starting an independent authorization flow.
   */
  readonly sessionAccess?: OnlineSessionAccess;
}

/** Options supplied by WarApp when it constructs the platform-selected driver. */
export interface OnlineDriverCreateOptions {
  /** Synchronous storage slice (own-server uses it for the guest recovery code only). */
  readonly storage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  readonly host: OnlineControllerHost;
  /**
   * VK-only capability: fetches fresh signed launch params from VK Bridge.
   * Present only when the selected `@platform` adapter exposes it; absent on
   * web and Playgama. Own-server exchanges them for an in-memory session.
   */
  readonly vkLaunchParams?: () => Promise<Record<string, string>>;
}

export type CreateWarOnline = (options: OnlineDriverCreateOptions) => WarOnlineDriver;
