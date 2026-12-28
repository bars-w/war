import { describe, expect, it } from 'vitest';
import type { OnlineMatchState } from '../features/online/online-match-client';
import {
  connectionNoticeFromState,
  formatOnlineConnectionNotice,
  sameConnectionNotice,
} from './online-connection';

const SELF = 'player-self';
const PEER = 'player-peer';
const ALLY = 'player-ally';

function state(patch: Partial<OnlineMatchState> = {}): OnlineMatchState {
  return {
    status: 'in-match',
    welcome: null,
    room: null,
    match: null,
    snapshot: null,
    matchEnd: null,
    matchAborted: null,
    lastError: null,
    selfPlayerId: SELF,
    selfSeat: 1,
    reconnecting: false,
    reconnectDeadlineAt: null,
    resumeAttempt: 0,
    disconnectedPlayerIds: [],
    participantConnections: [],
    ...patch,
  };
}

describe('online connection notice derivation', () => {
  it('reports our own reconnect with attempt and deadline, formatted clearly', () => {
    const notice = connectionNoticeFromState(
      state({ reconnecting: true, resumeAttempt: 3, reconnectDeadlineAt: 12_345 }),
    );
    expect(notice).toEqual({ kind: 'self_reconnecting', attempt: 3, deadlineAt: 12_345 });
    if (notice === null) throw new Error('notice missing');
    expect(formatOnlineConnectionNotice(notice)).toBe('Связь потеряна. Переподключаемся… Попытка 3');
  });

  it('omits the attempt suffix when the client has not reported one yet', () => {
    const missing = connectionNoticeFromState(state({ reconnecting: true }));
    expect(missing).toMatchObject({ kind: 'self_reconnecting', attempt: 0, deadlineAt: null });
    if (missing === null) throw new Error('notice missing');
    expect(formatOnlineConnectionNotice(missing)).toBe('Связь потеряна. Переподключаемся…');
    const invalid = connectionNoticeFromState(
      state({ reconnecting: true, resumeAttempt: Number.NaN, reconnectDeadlineAt: Infinity }),
    );
    expect(invalid).toEqual({ kind: 'self_reconnecting', attempt: 0, deadlineAt: null });
  });

  it('reports a disconnected opponent from participantConnections and ignores our own seat', () => {
    const notice = connectionNoticeFromState(
      state({
        participantConnections: [
          { playerId: SELF, seat: 1, connected: false, graceMs: 5000, reconnectDeadlineMs: 9000 },
          { playerId: PEER, seat: 0, connected: false, graceMs: 5000, reconnectDeadlineMs: 9000 },
          { playerId: ALLY, seat: 2, connected: true, graceMs: null, reconnectDeadlineMs: null },
        ],
      }),
    );
    expect(notice).toEqual({ kind: 'peer_reconnecting', playerIds: [PEER] });
    if (notice === null) throw new Error('notice missing');
    expect(formatOnlineConnectionNotice(notice)).toBe('Соперник переподключается…');
  });

  it('gives our own reconnect priority when a peer is also disconnected', () => {
    const notice = connectionNoticeFromState(
      state({
        reconnecting: true,
        resumeAttempt: 1,
        participantConnections: [
          { playerId: SELF, seat: 1, connected: true, graceMs: null, reconnectDeadlineMs: null },
          { playerId: PEER, seat: 0, connected: false, graceMs: 5000, reconnectDeadlineMs: 9000 },
        ],
      }),
    );
    expect(notice?.kind).toBe('self_reconnecting');
    expect(notice).toMatchObject({ attempt: 1 });
  });

  it('falls back to disconnectedPlayerIds and never reports the local player', () => {
    const notice = connectionNoticeFromState(state({ disconnectedPlayerIds: [PEER, SELF, ALLY] }), SELF, 1);
    expect(notice).toEqual({ kind: 'peer_reconnecting', playerIds: [ALLY, PEER] });
    expect(connectionNoticeFromState(state({ disconnectedPlayerIds: [SELF] }))).toBeNull();
  });

  it('returns null when everyone is connected or outside an active match', () => {
    expect(connectionNoticeFromState(state())).toBeNull();
    expect(
      connectionNoticeFromState(
        state({
          participantConnections: [
            { playerId: SELF, seat: 1, connected: true, graceMs: null, reconnectDeadlineMs: null },
            { playerId: PEER, seat: 0, connected: true, graceMs: null, reconnectDeadlineMs: null },
          ],
        }),
      ),
    ).toBeNull();
    expect(connectionNoticeFromState(state({ status: 'lobby' }))).toBeNull();
    expect(connectionNoticeFromState(state({ status: 'failed' }))).toBeNull();
    expect(connectionNoticeFromState(state({ status: 'ended', reconnecting: true }))).toBeNull();
  });

  it('compares notices structurally', () => {
    expect(sameConnectionNotice(null, null)).toBe(true);
    expect(sameConnectionNotice(null, { kind: 'peer_reconnecting', playerIds: [PEER] })).toBe(false);
    expect(
      sameConnectionNotice(
        { kind: 'self_reconnecting', attempt: 1, deadlineAt: 10 },
        { kind: 'self_reconnecting', attempt: 1, deadlineAt: 10 },
      ),
    ).toBe(true);
    expect(
      sameConnectionNotice(
        { kind: 'self_reconnecting', attempt: 1, deadlineAt: 10 },
        { kind: 'self_reconnecting', attempt: 2, deadlineAt: 10 },
      ),
    ).toBe(false);
    expect(
      sameConnectionNotice(
        { kind: 'peer_reconnecting', playerIds: [PEER] },
        { kind: 'peer_reconnecting', playerIds: [PEER] },
      ),
    ).toBe(true);
    expect(
      sameConnectionNotice(
        { kind: 'peer_reconnecting', playerIds: [PEER] },
        { kind: 'peer_reconnecting', playerIds: [ALLY] },
      ),
    ).toBe(false);
  });
});
