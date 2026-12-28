import { describe, expect, it } from 'vitest';

import type { KernelSnapshot } from '../battle/kernel/match-kernel';
import {
  MATCH_PROTOCOL_VERSION,
  MATCH_RULESET_VERSION,
  MATCH_TICK_RATE,
  REALTIME_ERROR_CODES,
  decodeServerMessage,
  encodeClientMessage,
  type ClientMessage,
  type MatchEndMessage,
  type MatchResumedMessage,
  type MatchStartMessage,
  type ParticipantDisconnectedMessage,
  type ParticipantReconnectedMessage,
  type ServerMessage,
} from './protocol';

function kernelSnapshot(tick = 12): KernelSnapshot {
  return {
    rulesetVersion: 1,
    tick,
    elapsedSeconds: tick / 180,
    matchId: 1,
    mode: 'duel',
    levelId: 'ridge',
    phase: 0,
    finished: false,
    time: 59.9,
    timeLimit: 60,
    scoreLimit: 30,
    score: [0, 0],
    fighters: [],
    projectiles: [],
    devices: [],
    control: null,
    objective: null,
    round: null,
    trial: null,
    surge: null,
  };
}

const PARTICIPANTS = [
  { playerId: 'guest-a', ready: false, leader: true },
  { playerId: 'guest-b', ready: false, leader: false },
] as const;

const START: MatchStartMessage = {
  type: 'match_start',
  protocolVersion: MATCH_PROTOCOL_VERSION,
  roomId: 'room-1',
  matchId: 'match-1',
  mode: 'duel',
  rulesetVersion: MATCH_RULESET_VERSION,
  inputClass: 'keyboard_mouse',
  tickRate: MATCH_TICK_RATE,
  seats: [
    { playerId: 'guest-a', seat: 0 },
    { playerId: 'guest-b', seat: 1 },
  ],
  participants: PARTICIPANTS,
};

const MATCH_END: MatchEndMessage = {
  type: 'match_end',
  protocolVersion: 1,
  roomId: 'room-1',
  matchId: 'match-1',
  mode: 'duel',
  rulesetVersion: '1',
  reason: 'completed',
  outcome: 'draw',
  winnerPlayerIds: [],
  score: [0, 0],
  tick: 180,
  finalSnapshot: { ...kernelSnapshot(180), finished: true },
  rating: {
    status: 'applied',
    deltas: [
      {
        playerId: 'guest-a',
        ratingBefore: 1000,
        ratingAfter: 1016,
        delta: 16,
        matchesPlayedBefore: 0,
        matchesPlayedAfter: 1,
        tierId: 'operator',
        tierName: 'Оператор',
      },
      {
        playerId: 'guest-b',
        ratingBefore: 1000,
        ratingAfter: 984,
        delta: -16,
        matchesPlayedBefore: 0,
        matchesPlayedAfter: 1,
        tierId: 'operator',
        tierName: 'Оператор',
      },
    ],
  },
};

const PARTICIPANT_DISCONNECTED: ParticipantDisconnectedMessage = {
  type: 'participant_disconnected',
  playerId: 'guest-b',
  seat: 1,
  graceMs: 10_000,
  reconnectDeadlineMs: 1_797_000_000_000,
};

const PARTICIPANT_RECONNECTED: ParticipantReconnectedMessage = {
  type: 'participant_reconnected',
  playerId: 'guest-b',
  seat: 1,
};

const MATCH_RESUMED: MatchResumedMessage = {
  type: 'match_resumed',
  protocolVersion: MATCH_PROTOCOL_VERSION,
  matchId: 'match-1',
  roomId: 'room-1',
  mode: 'duel',
  seat: 1,
  rulesetVersion: MATCH_RULESET_VERSION,
  inputClass: 'keyboard_mouse',
  tickRate: MATCH_TICK_RATE,
  seats: [
    { playerId: 'guest-a', seat: 0 },
    { playerId: 'guest-b', seat: 1 },
  ],
  reconnected: true,
  nextSeq: 1,
  snapshot: kernelSnapshot(42),
};

function serverFrames(): ServerMessage[] {
  return [
    { type: 'welcome', playerId: 'guest-a', connectionId: 'conn-1' },
    {
      type: 'room_state',
      roomId: 'room-1',
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
      maxPlayers: 2,
      status: 'waiting',
      participants: [...PARTICIPANTS],
    },
    {
      type: 'match_ready',
      roomId: 'room-1',
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
      participants: [...PARTICIPANTS],
    },
    START,
    {
      type: 'snapshot',
      protocolVersion: 1,
      roomId: 'room-1',
      matchId: 'match-1',
      seq: 1,
      tick: 12,
      serverTimeMs: 67,
      snapshot: kernelSnapshot(12),
    },
    MATCH_END,
    { type: 'match_aborted', roomId: 'room-1', reason: 'participant_left' },
    PARTICIPANT_DISCONNECTED,
    PARTICIPANT_RECONNECTED,
    MATCH_RESUMED,
    { type: 'room_left', roomId: 'room-1' },
    { type: 'pong' },
    { type: 'error', code: 'room_full' },
  ];
}

function decodeOk(raw: string): ServerMessage {
  const decoded = decodeServerMessage(raw);
  if (!decoded.ok) throw new Error(`expected valid frame, got ${decoded.error.code}`);
  return decoded.message;
}

describe('client message encoder', () => {
  it('encodes auth, join, ready, leave, ping and input with exact server keys', () => {
    const messages: ClientMessage[] = [
      { type: 'auth', ticket: 'ticket-abc' },
      { type: 'join', mode: 'duel', rulesetVersion: '1', inputClass: 'keyboard_mouse' },
      {
        type: 'join',
        mode: 'siege',
        rulesetVersion: '1',
        inputClass: 'touch',
        roomId: 'room-1',
      },
      { type: 'set_ready', ready: true },
      { type: 'leave' },
      { type: 'ping' },
      { type: 'input', seq: 1, input: { move: 1, aimX: 12.5, aimY: -7, fire: true } },
    ];

    expect(messages.map((message) => JSON.parse(encodeClientMessage(message)) as unknown)).toEqual([
      { type: 'auth', ticket: 'ticket-abc' },
      { type: 'join', mode: 'duel', rulesetVersion: '1', inputClass: 'keyboard_mouse' },
      { type: 'join', mode: 'siege', rulesetVersion: '1', inputClass: 'touch', roomId: 'room-1' },
      { type: 'set_ready', ready: true },
      { type: 'leave' },
      { type: 'ping' },
      { type: 'input', seq: 1, input: { move: 1, aimX: 12.5, aimY: -7, fire: true } },
    ]);
  });

  it('omits undefined roomId and strips unknown fields including seat/playerId', () => {
    const join = JSON.parse(
      encodeClientMessage({
        type: 'join',
        mode: 'duel',
        rulesetVersion: '1',
        inputClass: 'touch',
        roomId: undefined,
        extra: true,
      } as unknown as ClientMessage),
    ) as Record<string, unknown>;
    expect(join).toEqual({
      type: 'join',
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'touch',
    });

    const rawInput = {
      type: 'input',
      seq: 2,
      seat: 1,
      input: {
        move: -1,
        aimX: 10,
        aimY: 20,
        fire: true,
        shield: false,
        jump: true,
        jet: true,
        up: false,
        crouch: true,
        down: false,
        reload: true,
        interact: false,
        overload: true,
        recover: false,
        preset: true,
        deploy: false,
        wrist: true,
        swap: 6,
        order: true,
        spawnChoice: 0,
        seat: 0,
        playerId: 'guest-b',
        unknown: 'drop-me',
      },
    };
    const encoded = JSON.parse(encodeClientMessage(rawInput as unknown as ClientMessage)) as {
      type: string;
      seq: number;
      input: Record<string, unknown>;
    };
    expect(Object.keys(encoded).sort()).toEqual(['input', 'seq', 'type']);
    expect(encoded.input).toEqual({
      move: -1,
      aimX: 10,
      aimY: 20,
      fire: true,
      shield: false,
      jump: true,
      jet: true,
      up: false,
      crouch: true,
      down: false,
      reload: true,
      interact: false,
      overload: true,
      recover: false,
      preset: true,
      deploy: false,
      wrist: true,
      swap: 6,
      order: true,
      spawnChoice: 0,
    });
    expect(encoded.input).not.toHaveProperty('seat');
    expect(encoded.input).not.toHaveProperty('playerId');
  });

  it('rejects malformed client messages before serialization', () => {
    const invalid: unknown[] = [
      { type: 'auth', ticket: '' },
      { type: 'auth', ticket: 'x'.repeat(257) },
      { type: 'join', mode: 'duel', rulesetVersion: '2', inputClass: 'touch' },
      { type: 'join', mode: 'duel', rulesetVersion: '1', inputClass: 'touch', roomId: '../escape' },
      { type: 'join', mode: 'duel', rulesetVersion: '1', inputClass: 'gamepad' },
      { type: 'set_ready', ready: 'yes' },
      { type: 'input', seq: -1, input: {} },
      { type: 'input', seq: 1.5, input: {} },
      { type: 'input', seq: 1, input: { move: 1.01 } },
      { type: 'input', seq: 1, input: { move: Number.NaN } },
      { type: 'input', seq: 1, input: { aimX: 100_001 } },
      { type: 'input', seq: 1, input: { swap: 7 } },
      { type: 'input', seq: 1, input: { swap: true } },
      { type: 'input', seq: 1, input: { order: 7 } },
      { type: 'input', seq: 1, input: { spawnChoice: 64 } },
      { type: 'input', seq: 1, input: { fire: 'true' } },
      { type: 'input', seq: 1, input: null },
      { type: 'unknown' },
    ];
    for (const message of invalid) {
      expect(() => encodeClientMessage(message as ClientMessage)).toThrow();
    }
    expect(encodeClientMessage.bind(null, { type: 'ping' } as ClientMessage)).not.toThrow();
  });
});

describe('server message decoder', () => {
  it('decodes every server message emitted by protocol version 1', () => {
    for (const message of serverFrames()) {
      expect(decodeOk(JSON.stringify(message))).toEqual(message);
    }
  });

  it('accepts every realtime error code mirrored from the server', () => {
    for (const code of REALTIME_ERROR_CODES) {
      expect(decodeOk(JSON.stringify({ type: 'error', code }))).toEqual({ type: 'error', code });
    }
    expect(REALTIME_ERROR_CODES).toContain('rate_limited');
    expect(REALTIME_ERROR_CODES).toContain('stale_input_seq');
    expect(REALTIME_ERROR_CODES).toContain('match_not_active');
    expect(REALTIME_ERROR_CODES).toContain('criteria_mismatch');
    expect(REALTIME_ERROR_CODES).toContain('ticket_scope_mismatch');
  });

  it('accepts failed and not_applicable rating without deltas, and duplicate with deltas', () => {
    for (const status of ['failed', 'not_applicable'] as const) {
      const end = { ...MATCH_END, mode: 'siege', rating: { status } };
      expect(decodeOk(JSON.stringify(end))).toEqual(end);
    }
    const duplicate = { ...MATCH_END, rating: { ...MATCH_END.rating, status: 'duplicate' } };
    expect(decodeOk(JSON.stringify(duplicate))).toEqual(duplicate);
  });

  it('ignores extra fields on envelopes, participants, seats, rating and snapshot', () => {
    const noisy = (message: ServerMessage): Record<string, unknown> => {
      const copy = JSON.parse(JSON.stringify(message)) as Record<string, unknown>;
      copy.futureEnvelopeField = { anything: true };
      if (Array.isArray(copy.participants)) {
        copy.participants = copy.participants.map((participant: Record<string, unknown>) => ({
          ...participant,
          rank: 99,
        }));
      }
      if (Array.isArray(copy.seats)) {
        copy.seats = copy.seats.map((seat: Record<string, unknown>) => ({ ...seat, team: 0 }));
      }
      if (copy.type === 'snapshot') {
        const snapshot = copy.snapshot as Record<string, unknown>;
        snapshot.futureSnapshotField = 'ignored';
      }
      if (copy.type === 'match_end') {
        const rating = copy.rating as Record<string, unknown>;
        rating.futureRatingField = true;
      }
      return copy;
    };

    for (const message of serverFrames()) {
      const decoded = decodeOk(JSON.stringify(noisy(message)));
      expect(decoded).toEqual(message);
    }
  });

  it('returns typed errors for broken JSON, non-objects and unknown types without throwing', () => {
    expect(decodeServerMessage('{broken')).toEqual({ ok: false, error: { code: 'invalid_json' } });
    for (const raw of ['null', '[]', '"str"', '42', '{}', '{"type":1}']) {
      expect(decodeServerMessage(raw)).toEqual({ ok: false, error: { code: 'invalid_message' } });
    }
    expect(decodeServerMessage('{"type":"future_event"}')).toEqual({
      ok: false,
      error: { code: 'unknown_message_type' },
    });
  });

  it.each([
    ['missing playerId', { type: 'welcome', connectionId: 'c' }],
    ['room_state wrong maxPlayers', { ...serverFrames()[1], maxPlayers: 4 }],
    ['room_state wrong status', { ...serverFrames()[1], status: 'paused' }],
    [
      'match_ready missing participant ready',
      {
        type: 'match_ready',
        roomId: 'room-1',
        mode: 'duel',
        rulesetVersion: '1',
        inputClass: 'touch',
        participants: [{ playerId: 'a', leader: true }],
      },
    ],
    [
      'snapshot with non-positive seq',
      {
        type: 'snapshot',
        protocolVersion: 1,
        roomId: 'room-1',
        matchId: 'match-1',
        seq: 0,
        tick: 12,
        serverTimeMs: 67,
        snapshot: kernelSnapshot(12),
      },
    ],
    [
      'snapshot garbage payload',
      {
        type: 'snapshot',
        protocolVersion: 1,
        roomId: 'room-1',
        matchId: 'match-1',
        seq: 1,
        tick: 12,
        serverTimeMs: 67,
        snapshot: {},
      },
    ],
    [
      'snapshot array payload',
      {
        type: 'snapshot',
        protocolVersion: 1,
        roomId: 'room-1',
        matchId: 'match-1',
        seq: 1,
        tick: 12,
        serverTimeMs: 67,
        snapshot: [],
      },
    ],
    [
      'snapshot wrong protocolVersion',
      {
        type: 'snapshot',
        protocolVersion: 2,
        roomId: 'room-1',
        matchId: 'match-1',
        seq: 1,
        tick: 12,
        serverTimeMs: 67,
        snapshot: kernelSnapshot(12),
      },
    ],
    ['match_end bad outcome', { ...MATCH_END, outcome: 'win' }],
    ['match_end bad rating status', { ...MATCH_END, rating: { status: 'pending' } }],
    [
      'match_end failed with deltas',
      { ...MATCH_END, rating: { status: 'failed', deltas: MATCH_END.rating.deltas } },
    ],
    [
      'match_end not_applicable with deltas',
      { ...MATCH_END, rating: { status: 'not_applicable', deltas: MATCH_END.rating.deltas } },
    ],
    [
      'match_end malformed delta',
      { ...MATCH_END, rating: { status: 'applied', deltas: [{ playerId: 'guest-a' }] } },
    ],
    ['match_aborted bad reason', { type: 'match_aborted', roomId: 'room-1', reason: 'timeout' }],
    ['room_left missing roomId', { type: 'room_left' }],
    ['unknown error code', { type: 'error', code: 'made_up' }],
  ])('rejects malformed frame: %s', (_name, frame) => {
    expect(decodeServerMessage(JSON.stringify(frame))).toEqual({
      ok: false,
      error: { code: 'invalid_message' },
    });
  });

  it('rejects garbage or inconsistent match_start frames', () => {
    const base = START as unknown as Record<string, unknown>;
    const invalidStarts: Record<string, unknown>[] = [
      { ...base, protocolVersion: 2 },
      { ...base, tickRate: 120 },
      { ...base, rulesetVersion: '2' },
      { ...base, mode: 'survival' },
      { ...base, matchId: '' },
      { ...base, roomId: 7 },
      { ...base, seats: undefined },
      { ...base, seats: [] },
      { ...base, seats: [{ playerId: 'guest-a', seat: 0 }] },
      {
        ...base,
        seats: [
          { playerId: 'guest-a', seat: 0 },
          { playerId: 'guest-a', seat: 1 },
        ],
      },
      {
        ...base,
        seats: [
          { playerId: 'guest-a', seat: 0 },
          { playerId: 'guest-b', seat: 0 },
        ],
      },
      {
        ...base,
        seats: [
          { playerId: 'guest-a', seat: 0 },
          { playerId: 'guest-b', seat: 5 },
        ],
      },
      {
        ...base,
        seats: [
          { playerId: 'guest-a', seat: 1 },
          { playerId: 'guest-b', seat: 2 },
        ],
      },
      { ...base, seats: [{ playerId: 'guest-a' }, { playerId: 'guest-b', seat: 1 }] },
      { ...base, participants: [] },
      { ...base, participants: [{ playerId: 'guest-a', ready: false, leader: true }] },
      {
        ...base,
        participants: [
          { playerId: 'guest-a', ready: false },
          { playerId: 'guest-b', ready: false, leader: false },
        ],
      },
      { ...base, participants: [...PARTICIPANTS, { playerId: 'guest-c', ready: true, leader: false }] },
    ];
    for (const frame of invalidStarts) {
      expect(decodeServerMessage(JSON.stringify(frame))).toEqual({
        ok: false,
        error: { code: 'invalid_message' },
      });
    }
    const validSiege = {
      ...base,
      mode: 'siege',
      seats: [{ playerId: 'guest-a', seat: 0 }],
      participants: [{ playerId: 'guest-a', ready: true, leader: true }],
    };
    expect(decodeServerMessage(JSON.stringify(validSiege)).ok).toBe(true);
  });

  it('validates required top-level KernelSnapshot fields while tolerating unknown ones', () => {
    const snapshot = kernelSnapshot(24);
    const requiredFailures: [string, unknown][] = [
      ['rulesetVersion', { ...snapshot, rulesetVersion: '1' }],
      ['tick', { ...snapshot, tick: -1 }],
      ['elapsedSeconds', { ...snapshot, elapsedSeconds: Number.NaN }],
      ['matchId', { ...snapshot, matchId: '1' }],
      ['mode', { ...snapshot, mode: null }],
      ['levelId', { ...snapshot, levelId: 7 }],
      ['phase', { ...snapshot, phase: 'zero' }],
      ['finished', { ...snapshot, finished: 1 }],
      ['time', { ...snapshot, time: '60' }],
      ['timeLimit', { ...snapshot, timeLimit: Number.POSITIVE_INFINITY }],
      ['scoreLimit', { ...snapshot, scoreLimit: undefined }],
      ['score', { ...snapshot, score: '0-0' }],
      ['score element', { ...snapshot, score: [0, '0'] }],
      ['fighters', { ...snapshot, fighters: {} }],
      ['projectiles', { ...snapshot, projectiles: null }],
      ['devices', { ...snapshot, devices: 'none' }],
      ['control', { ...snapshot, control: 1 }],
      ['objective', { ...snapshot, objective: [] }],
      ['round', { ...snapshot, round: 'none' }],
      ['trial', { ...snapshot, trial: false }],
      ['surge', { ...snapshot, surge: 7 }],
    ];
    for (const [name, value] of requiredFailures) {
      const frame = {
        type: 'snapshot',
        protocolVersion: 1,
        roomId: 'room-1',
        matchId: 'match-1',
        seq: 1,
        tick: 24,
        serverTimeMs: 133,
        snapshot: value,
      };
      expect(decodeServerMessage(JSON.stringify(frame)), name).toEqual({
        ok: false,
        error: { code: 'invalid_message' },
      });
    }
    const extras = { ...snapshot, extraTopLevel: { tolerated: true } };
    const frame = {
      type: 'snapshot',
      protocolVersion: 1,
      roomId: 'room-1',
      matchId: 'match-1',
      seq: 1,
      tick: 24,
      serverTimeMs: 133,
      snapshot: extras,
    };
    const decoded = decodeServerMessage(JSON.stringify(frame));
    expect(decoded.ok).toBe(true);
    if (decoded.ok && decoded.message.type === 'snapshot') {
      expect(decoded.message.snapshot.tick).toBe(24);
    }
  });

  it('decodes the three reconnect messages with only their typed fields', () => {
    const disconnected = decodeOk(JSON.stringify({ ...PARTICIPANT_DISCONNECTED, ticket: 'leak', extra: 1 }));
    expect(disconnected).toEqual(PARTICIPANT_DISCONNECTED);
    expect(disconnected).not.toHaveProperty('ticket');

    const reconnected = decodeOk(JSON.stringify({ ...PARTICIPANT_RECONNECTED, extra: true }));
    expect(reconnected).toEqual(PARTICIPANT_RECONNECTED);

    const resumedNoisy = {
      ...MATCH_RESUMED,
      ticket: 'resume-secret',
      extraTop: 1,
      seats: MATCH_RESUMED.seats.map((seat) => ({ ...seat, extraSeat: true })),
      snapshot: { ...MATCH_RESUMED.snapshot, extraSnapshotField: 'ignored' },
    };
    const resumed = decodeOk(JSON.stringify(resumedNoisy));
    expect(resumed).toEqual(MATCH_RESUMED);
    expect(resumed).not.toHaveProperty('ticket');
    if (resumed.type === 'match_resumed') {
      expect(resumed.snapshot).not.toHaveProperty('extraSnapshotField');
    }
  });

  it('accepts siege match_resumed and participant events for human seats 0..3', () => {
    const siegeResumed: MatchResumedMessage = {
      ...MATCH_RESUMED,
      mode: 'siege',
      seats: [
        { playerId: 'guest-a', seat: 0 },
        { playerId: 'guest-b', seat: 1 },
      ],
      inputClass: 'touch',
      seat: 0,
      nextSeq: 7,
    };
    expect(decodeOk(JSON.stringify(siegeResumed))).toEqual(siegeResumed);
    expect(decodeOk(JSON.stringify({ ...PARTICIPANT_RECONNECTED, playerId: 'guest-d', seat: 3 }))).toEqual({
      ...PARTICIPANT_RECONNECTED,
      playerId: 'guest-d',
      seat: 3,
    });
  });

  it('rejects malformed participant connection events', () => {
    const baseDisconnected = PARTICIPANT_DISCONNECTED as unknown as Record<string, unknown>;
    const baseReconnected = PARTICIPANT_RECONNECTED as unknown as Record<string, unknown>;
    const invalid: Record<string, unknown>[] = [
      { ...baseDisconnected, playerId: '' },
      { ...baseDisconnected, playerId: 42 },
      { ...baseDisconnected, playerId: 'x'.repeat(257) },
      { ...baseDisconnected, seat: -1 },
      { ...baseDisconnected, seat: 4 },
      { ...baseDisconnected, seat: 1.5 },
      { ...baseDisconnected, seat: '1' },
      { ...baseDisconnected, graceMs: -1 },
      { ...baseDisconnected, graceMs: Number.NaN },
      { ...baseDisconnected, graceMs: '10000' },
      { ...baseDisconnected, graceMs: 10.5 },
      { ...baseDisconnected, reconnectDeadlineMs: -1 },
      { ...baseDisconnected, reconnectDeadlineMs: Number.POSITIVE_INFINITY },
      { ...baseDisconnected, reconnectDeadlineMs: null },
      { type: 'participant_disconnected', playerId: 'guest-b', seat: 1 },
      { ...baseReconnected, playerId: '' },
      { ...baseReconnected, playerId: null },
      { ...baseReconnected, seat: -1 },
      { ...baseReconnected, seat: 4 },
      { ...baseReconnected, seat: 0.5 },
      { type: 'participant_reconnected', playerId: 'guest-b' },
    ];
    for (const frame of invalid) {
      expect(decodeServerMessage(JSON.stringify(frame))).toEqual({
        ok: false,
        error: { code: 'invalid_message' },
      });
    }
  });

  it('rejects malformed match_resumed envelopes, seats, nextSeq and snapshot payloads', () => {
    const base = MATCH_RESUMED as unknown as Record<string, unknown>;
    const snapshot = MATCH_RESUMED.snapshot;
    const invalid: Record<string, unknown>[] = [
      { ...base, protocolVersion: 2 },
      { ...base, tickRate: 120 },
      { ...base, rulesetVersion: '2' },
      { ...base, mode: 'survival' },
      { ...base, inputClass: 'gamepad' },
      { ...base, matchId: '' },
      { ...base, matchId: 7 },
      { ...base, roomId: '' },
      { ...base, roomId: ['room-1'] },
      { ...base, seats: undefined },
      { ...base, seats: [] },
      { ...base, seats: [{ playerId: 'guest-a', seat: 0 }] },
      {
        ...base,
        seats: [
          { playerId: 'guest-a', seat: 1 },
          { playerId: 'guest-b', seat: 2 },
        ],
      },
      {
        ...base,
        seats: [
          { playerId: 'guest-a', seat: 0 },
          { playerId: 'guest-b', seat: 0 },
        ],
      },
      { ...base, seat: -1 },
      { ...base, seat: 2 },
      { ...base, seat: 0.5 },
      { ...base, seat: '1' },
      { ...base, reconnected: false },
      { ...base, reconnected: undefined },
      { ...base, nextSeq: 0 },
      { ...base, nextSeq: -1 },
      { ...base, nextSeq: 1.5 },
      { ...base, nextSeq: '1' },
      { ...base, nextSeq: undefined },
      { ...base, snapshot: undefined },
      { ...base, snapshot: {} },
      { ...base, snapshot: [] },
      { ...base, snapshot: { ...snapshot, fighters: null } },
      { ...base, snapshot: { ...snapshot, control: 1 } },
      { ...base, snapshot: { ...snapshot, tick: -1 } },
      { ...base, snapshot: { ...snapshot, mode: null } },
      { ...base, snapshot: { ...snapshot, score: [0, '0'] } },
    ];
    for (const frame of invalid) {
      expect(decodeServerMessage(JSON.stringify(frame))).toEqual({
        ok: false,
        error: { code: 'invalid_message' },
      });
    }
  });
});
