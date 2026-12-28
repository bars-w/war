/**
 * Platform-neutral connection/presence view derived from an own-server match
 * state. The controller publishes it through the optional host hook; WarApp
 * formats and shows it above the canvas while an online match is active.
 *
 * Priority: our own reconnect cycle always wins over a disconnected peer.
 */
import type { OnlineMatchState } from '../features/online/online-match-client';
import { getLocale, t, type Locale } from '../i18n';

export type OnlineMatchConnectionNotice =
  | {
      readonly kind: 'self_reconnecting';
      /** 1-based resume attempt; 0 when the client did not report one. */
      readonly attempt: number;
      /** Client wall-clock deadline (epoch ms) when known. */
      readonly deadlineAt: number | null;
    }
  | {
      readonly kind: 'peer_reconnecting';
      /** Other seats currently reported as disconnected, excluding the local player. */
      readonly playerIds: readonly string[];
    };

function normalizedAttempt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return 0;
  return Math.floor(value);
}

function normalizedDeadline(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value;
}

/**
 * Derives the visible connection notice for an active match. Returns null
 * outside `in-match` and when every participant is connected.
 */
export function connectionNoticeFromState(
  state: OnlineMatchState,
  selfPlayerId: string | null = state.selfPlayerId,
  selfSeat: number | null = state.selfSeat,
): OnlineMatchConnectionNotice | null {
  if (state.status !== 'in-match') return null;
  if (state.reconnecting === true) {
    return {
      kind: 'self_reconnecting',
      attempt: normalizedAttempt(state.resumeAttempt),
      deadlineAt: normalizedDeadline(state.reconnectDeadlineAt),
    };
  }

  const disconnected = new Set<string>();
  const selfId = typeof selfPlayerId === 'string' && selfPlayerId.length > 0 ? selfPlayerId : null;
  const ownSeat = typeof selfSeat === 'number' && Number.isFinite(selfSeat) ? selfSeat : null;
  for (const connection of state.participantConnections ?? []) {
    if (connection.connected !== false) continue;
    if (selfId !== null && connection.playerId === selfId) continue;
    if (selfId === null && ownSeat !== null && connection.seat === ownSeat) continue;
    disconnected.add(connection.playerId);
  }
  // Legacy/fake states may only carry the flat id list.
  if (disconnected.size === 0) {
    for (const playerId of state.disconnectedPlayerIds ?? []) {
      if (typeof playerId === 'string' && playerId.length > 0 && playerId !== selfId) {
        disconnected.add(playerId);
      }
    }
  }
  if (disconnected.size === 0) return null;
  return { kind: 'peer_reconnecting', playerIds: [...disconnected].sort() };
}

/** Safe localized status text for the in-match network banner (active locale by default). */
export function formatOnlineConnectionNotice(
  notice: OnlineMatchConnectionNotice,
  locale: Locale = getLocale(),
): string {
  if (notice.kind === 'self_reconnecting') {
    return notice.attempt > 0
      ? t('online.connection.selfReconnectingAttempt', { attempt: notice.attempt }, locale)
      : t('online.connection.selfReconnecting', undefined, locale);
  }
  return t('online.connection.peerReconnecting', undefined, locale);
}

export function sameConnectionNotice(
  left: OnlineMatchConnectionNotice | null,
  right: OnlineMatchConnectionNotice | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null || left.kind !== right.kind) return false;
  if (left.kind === 'self_reconnecting' && right.kind === 'self_reconnecting') {
    return left.attempt === right.attempt && left.deadlineAt === right.deadlineAt;
  }
  if (left.kind === 'peer_reconnecting' && right.kind === 'peer_reconnecting') {
    return (
      left.playerIds.length === right.playerIds.length &&
      left.playerIds.every((id, index) => id === right.playerIds[index])
    );
  }
  return false;
}
