import { describe, expect, it } from 'vitest';

import { createMatchKernel, type KernelSnapshot } from '../../../src/features/battle/kernel/match-kernel';
import {
  MATCH_PROTOCOL_VERSION as CLIENT_PROTOCOL_VERSION,
  decodeServerMessage,
  encodeClientMessage,
  type MatchResumedMessage as ClientMatchResumedMessage,
  type MatchStartMessage as ClientMatchStartMessage,
  type SnapshotDeltaMessage as ClientSnapshotDeltaMessage,
  type SnapshotMessage as ClientSnapshotMessage,
} from '../../../src/features/online/protocol';
import { createSnapshotDelta } from '../../../src/features/online/snapshot-delta';
import {
  MATCH_PROTOCOL_VERSION as SERVER_PROTOCOL_VERSION,
  parseClientMessage,
  type MatchResumedMessage as ServerMatchResumedMessage,
  type MatchStartMessage as ServerMatchStartMessage,
  type SnapshotDeltaMessage as ServerSnapshotDeltaMessage,
  type SnapshotMessage as ServerSnapshotMessage,
} from '../../src/realtime/protocol';

function snap(tick: number): KernelSnapshot {
  const kernel = createMatchKernel({ seed: 7, matchId: 1, mode: 'duel', hero: 0 });
  for (let index = 0; index < tick; index += 1) kernel.step({ 0: { move: 1 } });
  return kernel.snapshot();
}

describe('client/server realtime protocol contract for prediction metadata', () => {
  it('keeps protocol versions equal and accepts the client opt-in frame on the server', () => {
    expect(CLIENT_PROTOCOL_VERSION).toBe(SERVER_PROTOCOL_VERSION);
    const raw = encodeClientMessage({ type: 'enable_snapshot_delta' });
    expect(raw).toBe('{"type":"enable_snapshot_delta"}');
    expect(parseClientMessage(raw)).toEqual({
      ok: true,
      message: { type: 'enable_snapshot_delta' },
    });
  });

  it('shares simulation and ack field shapes between server message types and the client decoder', () => {
    const base = snap(12);
    const next = snap(24);
    const simulation = {
      seed: 0x51a7,
      matchId: 1,
      hero: 0,
      mode: 'duel',
      levelId: 'ridge',
      humans: [{ index: 0 }, { index: 1 }],
      modifiers: { seconds: 3 },
    } as const;
    const serverStart: ServerMatchStartMessage = {
      type: 'match_start',
      protocolVersion: SERVER_PROTOCOL_VERSION,
      roomId: 'room-1',
      matchId: 'match-1',
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
      tickRate: 180,
      seats: [
        { playerId: 'guest-a', seat: 0 },
        { playerId: 'guest-b', seat: 1 },
      ],
      participants: [
        { playerId: 'guest-a', ready: true, leader: true },
        { playerId: 'guest-b', ready: true, leader: false },
      ],
      simulation,
    };
    const clientStart: ClientMatchStartMessage = serverStart;
    expect(clientStart.simulation).toEqual(simulation);

    const serverFull: ServerSnapshotMessage = {
      type: 'snapshot',
      protocolVersion: SERVER_PROTOCOL_VERSION,
      roomId: 'room-1',
      matchId: 'match-1',
      seq: 1,
      tick: 12,
      serverTimeMs: 67,
      snapshot: base,
      ackedInputSeq: { '0': 5, '1': 2 },
    };
    const clientFull: ClientSnapshotMessage = serverFull;
    expect(clientFull.ackedInputSeq).toEqual({ '0': 5, '1': 2 });

    const serverDelta: ServerSnapshotDeltaMessage = {
      type: 'snapshot_delta',
      protocolVersion: SERVER_PROTOCOL_VERSION,
      roomId: 'room-1',
      matchId: 'match-1',
      baseSeq: 1,
      seq: 2,
      tick: 24,
      serverTimeMs: 133,
      patch: createSnapshotDelta(base, next),
      ackedInputSeq: { '0': 6, '1': 2 },
    };
    const clientDelta: ClientSnapshotDeltaMessage = serverDelta;
    expect(clientDelta.ackedInputSeq).toEqual({ '0': 6, '1': 2 });

    const serverResumed: ServerMatchResumedMessage = {
      type: 'match_resumed',
      protocolVersion: SERVER_PROTOCOL_VERSION,
      matchId: 'match-1',
      roomId: 'room-1',
      mode: 'duel',
      seat: 1,
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
      tickRate: 180,
      seats: [
        { playerId: 'guest-a', seat: 0 },
        { playerId: 'guest-b', seat: 1 },
      ],
      reconnected: true,
      nextSeq: 1,
      snapshot: base,
      ackedInputSeq: { '0': 5 },
      snapshotDelta: true,
    };
    const clientResumed: ClientMatchResumedMessage = serverResumed;
    expect(clientResumed.ackedInputSeq).toEqual({ '0': 5 });

    for (const message of [serverStart, serverFull, serverDelta, serverResumed]) {
      const decoded = decodeServerMessage(JSON.stringify(message));
      expect(decoded).toEqual({ ok: true, message });
    }
  });
});
