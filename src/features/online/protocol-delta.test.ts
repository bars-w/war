import { describe, expect, it } from 'vitest';
import { createMatchKernel, type KernelSnapshot } from '../battle/kernel/match-kernel';
import {
  MATCH_PROTOCOL_VERSION,
  decodeServerMessage,
  encodeClientMessage,
  type MatchResumedMessage,
  type SnapshotDeltaMessage,
  type SnapshotMessage,
} from './protocol';
import { createSnapshotDelta } from './snapshot-delta';

function snapshot(tick: number): KernelSnapshot {
  const kernel = createMatchKernel({ seed: 7, matchId: 1, mode: 'duel', hero: 0 });
  for (let index = 0; index < tick; index += 1) kernel.step({ 0: { move: 1 } });
  return kernel.snapshot();
}

const BASE_SNAPSHOT = snapshot(12);
const NEXT_SNAPSHOT = snapshot(24);

function deltaMessage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'snapshot_delta',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    roomId: 'room-1',
    matchId: 'match-1',
    baseSeq: 1,
    seq: 2,
    tick: NEXT_SNAPSHOT.tick,
    serverTimeMs: Math.round((NEXT_SNAPSHOT.tick * 1000) / 180),
    patch: createSnapshotDelta(BASE_SNAPSHOT, NEXT_SNAPSHOT),
    ...overrides,
  };
}

function decodeOk(raw: string) {
  const decoded = decodeServerMessage(raw);
  if (!decoded.ok) throw new Error(`expected valid frame, got ${decoded.error.code}`);
  return decoded.message;
}

describe('snapshot_delta protocol', () => {
  it('encodes the opt-in client capability exactly', () => {
    expect(JSON.parse(encodeClientMessage({ type: 'enable_snapshot_delta' }))).toEqual({
      type: 'enable_snapshot_delta',
    });
  });

  it('decodes a valid snapshot_delta with a real patch and preserves full snapshot frames', () => {
    const decoded = decodeOk(JSON.stringify(deltaMessage({ ignoredFutureField: true })));
    expect(decoded.type).toBe('snapshot_delta');
    if (decoded.type !== 'snapshot_delta') throw new Error('missing delta');
    const delta: SnapshotDeltaMessage = decoded;
    expect(delta).toMatchObject({
      type: 'snapshot_delta',
      protocolVersion: 1,
      roomId: 'room-1',
      matchId: 'match-1',
      baseSeq: 1,
      seq: 2,
      tick: 24,
    });
    expect(delta.patch.kind).toBe('patch');

    const full: SnapshotMessage = {
      type: 'snapshot',
      protocolVersion: 1,
      roomId: 'room-1',
      matchId: 'match-1',
      seq: 1,
      tick: 12,
      serverTimeMs: 67,
      snapshot: BASE_SNAPSHOT,
    };
    expect(decodeOk(JSON.stringify(full))).toEqual(full);
  });

  it('decodes optional delta capability on welcome and match_resumed only when advertised', () => {
    const oldWelcome = decodeOk(JSON.stringify({ type: 'welcome', playerId: 'p', connectionId: 'c' }));
    expect(oldWelcome).toEqual({ type: 'welcome', playerId: 'p', connectionId: 'c' });
    expect(oldWelcome).not.toHaveProperty('snapshotDelta');
    const newWelcome = decodeOk(
      JSON.stringify({ type: 'welcome', playerId: 'p', connectionId: 'c', snapshotDelta: true }),
    );
    expect(newWelcome).toEqual({
      type: 'welcome',
      playerId: 'p',
      connectionId: 'c',
      snapshotDelta: true,
    });
    const nonBoolean = decodeOk(
      JSON.stringify({ type: 'welcome', playerId: 'p', connectionId: 'c', snapshotDelta: 'yes' }),
    );
    expect(nonBoolean).not.toHaveProperty('snapshotDelta');

    const resumed: MatchResumedMessage = {
      type: 'match_resumed',
      protocolVersion: 1,
      matchId: 'match-1',
      roomId: 'room-1',
      mode: 'duel',
      seat: 1,
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
      tickRate: 180,
      seats: [
        { playerId: 'a', seat: 0 },
        { playerId: 'b', seat: 1 },
      ],
      reconnected: true,
      nextSeq: 1,
      snapshot: BASE_SNAPSHOT,
      snapshotDelta: true,
    };
    expect(decodeOk(JSON.stringify(resumed))).toEqual(resumed);
    const legacy = decodeOk(JSON.stringify({ ...resumed, snapshotDelta: undefined }));
    expect(legacy).not.toHaveProperty('snapshotDelta');
  });

  it('rejects malformed envelopes and unsafe patches with typed decode errors', () => {
    const cases: Array<Record<string, unknown>> = [
      deltaMessage({ protocolVersion: 2 }),
      deltaMessage({ baseSeq: 0 }),
      deltaMessage({ baseSeq: 2, seq: 2 }),
      deltaMessage({ baseSeq: 3, seq: 2 }),
      deltaMessage({ seq: 0 }),
      deltaMessage({ tick: -1 }),
      deltaMessage({ serverTimeMs: -1 }),
      deltaMessage({ patch: null }),
      deltaMessage({ patch: { v: 1, kind: 'bad' } }),
    ];
    for (const payload of cases) {
      const decoded = decodeServerMessage(JSON.stringify(payload));
      expect(decoded.ok).toBe(false);
      if (!decoded.ok) expect(decoded.error.code).toBe('invalid_snapshot_delta');
    }
    const polluted = JSON.stringify(deltaMessage()).replace(
      '"patch":{',
      '"patch":{"__proto__":{"polluted":true},',
    );
    const pollutedDecoded = decodeServerMessage(polluted);
    expect(pollutedDecoded.ok).toBe(false);
    if (!pollutedDecoded.ok) expect(pollutedDecoded.error.code).toBe('invalid_snapshot_delta');
    expect(decodeServerMessage('{broken').ok).toBe(false);
    expect(decodeServerMessage(JSON.stringify({ type: 'nope' }))).toEqual({
      ok: false,
      error: { code: 'unknown_message_type' },
    });
  });
});
