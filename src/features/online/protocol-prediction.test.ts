import { describe, expect, it } from 'vitest';
import { createMatchKernel, type KernelSnapshot } from '../battle/kernel/match-kernel';
import {
  MATCH_PROTOCOL_VERSION,
  decodeServerMessage,
  type MatchResumedMessage,
  type MatchStartMessage,
  type ServerMessage,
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

const START: MatchStartMessage = {
  type: 'match_start',
  protocolVersion: MATCH_PROTOCOL_VERSION,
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
};

const SIMULATION = {
  seed: 0x12345678,
  matchId: 1,
  hero: 2,
  mode: 'survival',
  levelId: 'ridge',
  humans: [{ index: 0, callsign: 'Alpha' }, { index: 1 }],
  kit: { main: 1, backup: [0, 2], models: [1, 2], basic: true },
  bonus: { role: 1, weaponFactor: 1, max: 100, shieldCap: 50, actions: [1, 2] },
  course: { best: [100, 200] },
  modifiers: { seconds: 60, limit: 5, surge: { interval: 3, warning: 1, damage: 4, push: 40 } },
} as const;

function snapshotMessage(overrides: Record<string, unknown> = {}): SnapshotMessage {
  return {
    type: 'snapshot',
    protocolVersion: 1,
    roomId: 'room-1',
    matchId: 'match-1',
    seq: 1,
    tick: 12,
    serverTimeMs: 67,
    snapshot: BASE_SNAPSHOT,
    ...overrides,
  };
}

function deltaMessage(overrides: Record<string, unknown> = {}): SnapshotDeltaMessage {
  return {
    type: 'snapshot_delta',
    protocolVersion: 1,
    roomId: 'room-1',
    matchId: 'match-1',
    baseSeq: 1,
    seq: 2,
    tick: 24,
    serverTimeMs: 133,
    patch: createSnapshotDelta(BASE_SNAPSHOT, NEXT_SNAPSHOT),
    ...overrides,
  };
}

function resumedMessage(overrides: Record<string, unknown> = {}): MatchResumedMessage {
  return {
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
      { playerId: 'guest-a', seat: 0 },
      { playerId: 'guest-b', seat: 1 },
    ],
    reconnected: true,
    nextSeq: 1,
    snapshot: BASE_SNAPSHOT,
    ...overrides,
  };
}

function decodeOk(raw: string): ServerMessage {
  const decoded = decodeServerMessage(raw);
  if (!decoded.ok) throw new Error(`expected valid frame, got ${decoded.error.code}`);
  return decoded.message;
}

describe('prediction contract: match_start simulation config', () => {
  it('round-trips a valid plain deterministic simulation config and detaches it', () => {
    const decoded = decodeOk(JSON.stringify({ ...START, simulation: SIMULATION }));
    expect(decoded.type).toBe('match_start');
    if (decoded.type !== 'match_start') throw new Error('expected match_start');
    expect(decoded.simulation).toEqual(SIMULATION);
    expect(decoded.simulation).not.toBe(SIMULATION);
    expect(decoded.simulation?.humans).not.toBe(SIMULATION.humans);
    expect(decoded.simulation?.modifiers).not.toBe(SIMULATION.modifiers);
    expect(JSON.parse(JSON.stringify(decoded))).toEqual({ ...START, simulation: SIMULATION });
  });

  it('normalizes seed like the kernel and accepts a minimal simulation without optional fields', () => {
    const decoded = decodeOk(
      JSON.stringify({
        ...START,
        simulation: { seed: -1, humans: [], course: null, modifiers: { seconds: 3 } },
      }),
    );
    if (decoded.type !== 'match_start') throw new Error('expected match_start');
    expect(decoded.simulation).toEqual({
      seed: 0xffffffff,
      humans: [],
      course: null,
      modifiers: { seconds: 3 },
    });
  });

  it('keeps legacy match_start frames without simulation valid', () => {
    const decoded = decodeOk(JSON.stringify(START));
    expect(decoded).toEqual(START);
    expect(decoded).not.toHaveProperty('simulation');
  });

  it('rejects malformed, non-finite, unknown or prototype-polluting simulation payloads', () => {
    const invalid: unknown[] = [
      null,
      [],
      'simulation',
      {},
      { seed: '7' },
      { seed: null },
      { seed: 7, matchId: -1 },
      { seed: 7, matchId: 1.5 },
      { seed: 7, hero: 4 },
      { seed: 7, hero: 1.5 },
      { seed: 7, mode: '' },
      { seed: 7, mode: 4 },
      { seed: 7, levelId: '' },
      { seed: 7, humans: 'none' },
      { seed: 7, humans: [{ index: -1 }] },
      { seed: 7, humans: [{ index: 0 }, { index: 0 }] },
      { seed: 7, humans: [{ index: 0, callsign: 7 }] },
      { seed: 7, humans: [{ index: 0, extra: true }] },
      { seed: 7, kit: [] },
      { seed: 7, bonus: null },
      { seed: 7, modifiers: 'fast' },
      { seed: 7, course: 'short' },
      { seed: 7, unknownField: true },
      { seed: 7, kit: { constructor: { polluted: true } } },
    ];
    for (const simulation of invalid) {
      const decoded = decodeServerMessage(JSON.stringify({ ...START, simulation }));
      expect(decoded.ok).toBe(false);
    }
    for (const token of ['1e999', '-1e999']) {
      const nonFiniteBonus = JSON.stringify({
        ...START,
        simulation: { seed: 7, bonus: { role: 1 } },
      }).replace('"role":1', `"role":${token}`);
      const nonFiniteModifier = JSON.stringify({
        ...START,
        simulation: { seed: 7, modifiers: { seconds: 1 } },
      }).replace('"seconds":1', `"seconds":${token}`);
      expect(decodeServerMessage(nonFiniteBonus).ok).toBe(false);
      expect(decodeServerMessage(nonFiniteModifier).ok).toBe(false);
    }
    const nonFiniteSeed = JSON.stringify({ ...START, simulation: { seed: 7 } }).replace(
      '"seed":7',
      '"seed":1e999',
    );
    expect(decodeServerMessage(nonFiniteSeed).ok).toBe(false);
    const polluted = JSON.stringify({ ...START, simulation: { seed: 7 } }).replace(
      '"simulation":{"seed":7}',
      '"simulation":{"seed":7,"__proto__":{"polluted":true}}',
    );
    expect(decodeServerMessage(polluted).ok).toBe(false);
    const probe: Record<string, unknown> = {};
    expect(probe.polluted).toBeUndefined();
  });
});

describe('prediction contract: ackedInputSeq metadata', () => {
  it('round-trips ack maps on snapshot, snapshot_delta and match_resumed without changing payloads', () => {
    const acknowledged = { '0': 5, '1': 2 };
    const snapshotDecoded = decodeOk(JSON.stringify(snapshotMessage({ ackedInputSeq: acknowledged })));
    if (snapshotDecoded.type !== 'snapshot') throw new Error('expected snapshot');
    expect(snapshotDecoded.ackedInputSeq).toEqual(acknowledged);
    expect(snapshotDecoded.ackedInputSeq).not.toBe(acknowledged);
    expect(snapshotDecoded.snapshot).toEqual(BASE_SNAPSHOT);

    const deltaDecoded = decodeOk(JSON.stringify(deltaMessage({ ackedInputSeq: acknowledged })));
    if (deltaDecoded.type !== 'snapshot_delta') throw new Error('expected snapshot_delta');
    expect(deltaDecoded.ackedInputSeq).toEqual(acknowledged);
    expect(deltaDecoded.patch).toEqual(createSnapshotDelta(BASE_SNAPSHOT, NEXT_SNAPSHOT));

    const resumedDecoded = decodeOk(JSON.stringify(resumedMessage({ ackedInputSeq: { '1': 2 } })));
    if (resumedDecoded.type !== 'match_resumed') throw new Error('expected match_resumed');
    expect(resumedDecoded.ackedInputSeq).toEqual({ '1': 2 });
  });

  it('keeps legacy frames without ack valid and allows an empty ack map', () => {
    for (const message of [snapshotMessage(), deltaMessage(), resumedMessage()]) {
      const decoded = decodeOk(JSON.stringify(message));
      expect(decoded).not.toHaveProperty('ackedInputSeq');
    }
    const empty = decodeOk(JSON.stringify(snapshotMessage({ ackedInputSeq: {} })));
    if (empty.type !== 'snapshot') throw new Error('expected snapshot');
    expect(empty.ackedInputSeq).toEqual({});
  });

  it('rejects malformed ack maps, unsafe keys, invalid seats and non-integer or negative values', () => {
    const invalid: unknown[] = [
      null,
      [],
      'none',
      { ['__proto__']: 1 },
      { constructor: 1 },
      { prototype: 1 },
      { '01': 1 },
      { '-1': 1 },
      { '1.5': 1 },
      { '4': 1 },
      { '0': -1 },
      { '0': 1.5 },
      { '0': '1' },
      { '0': null },
    ];
    for (const ackedInputSeq of invalid) {
      const snapshotDecoded = decodeServerMessage(JSON.stringify(snapshotMessage({ ackedInputSeq })));
      expect(snapshotDecoded.ok).toBe(false);
      const deltaDecoded = decodeServerMessage(JSON.stringify(deltaMessage({ ackedInputSeq })));
      expect(deltaDecoded.ok).toBe(false);
      if (!deltaDecoded.ok) expect(deltaDecoded.error.code).toBe('invalid_snapshot_delta');
      const resumedDecoded = decodeServerMessage(JSON.stringify(resumedMessage({ ackedInputSeq })));
      expect(resumedDecoded.ok).toBe(false);
    }
    // JSON.stringify drops an object-literal __proto__ key, so inject raw JSON text.
    const raw = `${JSON.stringify(snapshotMessage()).slice(0, -1)},"ackedInputSeq":{"__proto__":1}}`;
    expect(decodeServerMessage(raw).ok).toBe(false);

    const infiniteValue = `${JSON.stringify(deltaMessage()).slice(0, -1)},"ackedInputSeq":{"0":1e999}}`;
    const decodedInfinite = decodeServerMessage(infiniteValue);
    expect(decodedInfinite.ok).toBe(false);
    if (!decodedInfinite.ok) expect(decodedInfinite.error.code).toBe('invalid_snapshot_delta');
  });
});
