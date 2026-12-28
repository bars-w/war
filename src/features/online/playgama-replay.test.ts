import { describe, expect, it } from 'vitest';
import { createMatchKernel, restoreMatchKernel } from '../battle/kernel/match-kernel';
import type { MatchKernelConfig, MatchReplay, SeatInput, SeatInputs } from '../battle/kernel/match-kernel';
import {
  PLAYGAMA_GAME_ID,
  PLAYGAMA_MAX_REPLAY_CHUNK_TICKS,
  PLAYGAMA_MAX_REPLAY_TICKS,
  PLAYGAMA_RULESET_VERSION,
  parsePlaygamaKernelReplayConfig,
  parsePlaygamaMatchStart,
  parsePlaygamaReplayChunk,
} from './playgama-room-protocol';
import type { PlaygamaReplayChange, PlaygamaReplayChunk } from './playgama-room-protocol';
import { PlaygamaReplayLog } from './playgama-replay';

const CONFIG: MatchKernelConfig = {
  seed: 0x51a7,
  matchId: 1,
  hero: 0,
  mode: 'duel',
  levelId: 'ridge',
  humans: [
    { index: 0, callsign: 'Alpha' },
    { index: 1, callsign: 'Bravo' },
  ],
};

const SEATS = [
  { playerId: 'p-host', seat: 0, name: 'Alpha' },
  { playerId: 'p-guest', seat: 1, name: 'Bravo' },
] as const;

const MATCH_START = {
  v: 1,
  game: PLAYGAMA_GAME_ID,
  rulesetVersion: PLAYGAMA_RULESET_VERSION,
  mode: 'duel',
  inputClass: 'keyboard_mouse',
  roomId: 'ROOM0001',
  matchId: 'match-1',
  seed: 0x51a7,
  tickRate: 180,
  snapshotEveryTicks: 12,
  levelId: 'ridge',
  maxPlayers: 2,
  seats: SEATS,
  botSeats: [],
  rating: null,
  replayConfig: CONFIG,
} as const;

function chunk(overrides: Partial<PlaygamaReplayChunk> = {}): PlaygamaReplayChunk {
  return {
    v: 1,
    game: PLAYGAMA_GAME_ID,
    rulesetVersion: PLAYGAMA_RULESET_VERSION,
    roomId: 'ROOM0001',
    matchId: 'match-1',
    fromTick: 0,
    toTick: 2,
    changes: [
      { tick: 0, seat: 0, input: { move: 1 } },
      { tick: 0, seat: 1, input: { fire: true } },
      { tick: 1, seat: 1, input: { fire: false } },
    ],
    lastSeq: [
      { seat: 0, seq: 1 },
      { seat: 1, seq: 2 },
    ],
    ...overrides,
  };
}

function chunkOf(
  fromTick: number,
  toTick: number,
  changes: readonly PlaygamaReplayChange[],
  lastSeq: PlaygamaReplayChunk['lastSeq'] = [],
): PlaygamaReplayChunk {
  return chunk({ fromTick, toTick, changes, lastSeq });
}

describe('Playgama replay wire protocol', () => {
  it('binds the canonical kernel replay config into match_start', () => {
    const withModifiers = {
      ...CONFIG,
      modifiers: { seconds: 5, limit: 3, surge: { interval: 5, warning: 1, damage: 2, push: 10 } },
    };
    const parsed = parsePlaygamaMatchStart({ ...MATCH_START, replayConfig: withModifiers });
    expect(parsed).not.toBeNull();
    expect(parsed?.replayConfig).toEqual(withModifiers);
    expect(JSON.parse(JSON.stringify(parsed))).toEqual(parsed);

    const bare = parsePlaygamaMatchStart(MATCH_START);
    expect(bare?.replayConfig).toEqual(CONFIG);
  });

  it('rejects a missing, oversized, malformed or match_start-inconsistent replay config', () => {
    const { replayConfig: _omitted, ...withoutConfig } = MATCH_START;
    void _omitted;
    expect(parsePlaygamaMatchStart(withoutConfig)).toBeNull();
    expect(parsePlaygamaMatchStart({ ...MATCH_START, replayConfig: null })).toBeNull();
    expect(parsePlaygamaMatchStart({ ...MATCH_START, replayConfig: { ...CONFIG, seed: 1 } })).toBeNull();
    expect(
      parsePlaygamaMatchStart({ ...MATCH_START, replayConfig: { ...CONFIG, mode: 'survival' } }),
    ).toBeNull();
    expect(
      parsePlaygamaMatchStart({ ...MATCH_START, replayConfig: { ...CONFIG, levelId: 'other' } }),
    ).toBeNull();
    expect(
      parsePlaygamaMatchStart({
        ...MATCH_START,
        replayConfig: {
          ...CONFIG,
          humans: [
            { index: 1, callsign: 'Alpha' },
            { index: 0, callsign: 'Bravo' },
          ],
        },
      }),
    ).toBeNull();
    expect(
      parsePlaygamaMatchStart({
        ...MATCH_START,
        replayConfig: {
          ...CONFIG,
          humans: [
            { index: 0, callsign: 'Other' },
            { index: 1, callsign: 'Bravo' },
          ],
        },
      }),
    ).toBeNull();
    expect(parsePlaygamaMatchStart({ ...MATCH_START, replayConfig: { ...CONFIG, extra: true } })).toBeNull();
    expect(parsePlaygamaMatchStart({ ...MATCH_START, replayConfig: { ...CONFIG, hero: 4 } })).toBeNull();
    expect(parsePlaygamaMatchStart({ ...MATCH_START, replayConfig: { ...CONFIG, matchId: -1 } })).toBeNull();
    expect(
      parsePlaygamaMatchStart({ ...MATCH_START, replayConfig: { ...CONFIG, seed: 0x51a7 + 2 ** 32 } }),
    ).toBeNull();
  });

  it('validates optional modifiers strictly', () => {
    const base = { ...CONFIG };
    expect(parsePlaygamaKernelReplayConfig(base)).toEqual(CONFIG);
    expect(parsePlaygamaKernelReplayConfig({ ...base, modifiers: { seconds: 0.01 } })).toEqual({
      ...CONFIG,
      modifiers: { seconds: 0.01 },
    });
    expect(parsePlaygamaKernelReplayConfig({ ...base, modifiers: {} })).toEqual({
      ...CONFIG,
      modifiers: {},
    });
    const badModifiers: unknown[] = [
      null,
      [],
      'seconds',
      { seconds: '1' },
      { seconds: Number.NaN },
      { seconds: -1 },
      { seconds: Number.POSITIVE_INFINITY },
      { seconds: 5, extra: 1 },
      { limit: -1 },
      { limit: 1.5 },
      { limit: '3' },
      { surge: null },
      { surge: { interval: 5, warning: 1, damage: 2 } },
      { surge: { interval: 0, warning: 1, damage: 2, push: 3 } },
      { surge: { interval: 5, warning: -1, damage: 2, push: 3 } },
      { surge: { interval: 5, warning: 1, damage: -2, push: 3 } },
      { surge: { interval: 5, warning: 1, damage: 2, push: Number.NaN } },
      { surge: { interval: 5, warning: 1, damage: 2, push: 3, extra: 1 } },
    ];
    for (const modifiers of badModifiers) {
      expect(parsePlaygamaKernelReplayConfig({ ...base, modifiers }), JSON.stringify(modifiers)).toBeNull();
    }
    const badConfigs: unknown[] = [
      null,
      [],
      { ...CONFIG, hero: -1 },
      { ...CONFIG, hero: 1.5 },
      { ...CONFIG, mode: 'team' },
      { ...CONFIG, levelId: 'bad id' },
      { ...CONFIG, humans: [] },
      {
        ...CONFIG,
        humans: [
          { index: 0, callsign: 'A' },
          { index: 0, callsign: 'B' },
        ],
      },
      { ...CONFIG, humans: [{ index: 0, callsign: 'A', extra: 1 }] },
      { ...CONFIG, humans: [{ index: 0 }] },
      { ...CONFIG, humans: [{ index: 0, callsign: 'bad\nname' }] },
      { ...CONFIG, humans: [{ index: 4, callsign: 'A' }] },
      { ...CONFIG, kit: {} },
    ];
    for (const config of badConfigs) {
      expect(parsePlaygamaKernelReplayConfig(config), JSON.stringify(config)).toBeNull();
    }
  });

  it('parses a contiguous replay chunk with per-seat changes and last accepted sequences', () => {
    const source = chunk();
    const parsed = parsePlaygamaReplayChunk(source);
    expect(parsed).toEqual(chunk());
    expect(parsed).not.toBeNull();
    if (parsed === null) throw new Error('missing chunk');
    // Parser returns fresh plain JSON; mutating the source does not leak in.
    const sourceChanges = source.changes as unknown as { input: { move?: number } }[];
    const firstSourceChange = sourceChanges[0];
    if (firstSourceChange === undefined) throw new Error('missing source change');
    firstSourceChange.input.move = 0;
    expect(parsed.changes[0]?.input).toEqual({ move: 1 });
    expect(JSON.parse(JSON.stringify(parsed))).toEqual(parsed);

    const empty = parsePlaygamaReplayChunk(chunk({ toTick: 1, changes: [], lastSeq: [] }));
    expect(empty).toMatchObject({ fromTick: 0, toTick: 1, changes: [], lastSeq: [] });
  });

  it('rejects malformed, forged, oversized and out-of-order replay chunks', () => {
    const good = chunk();
    const invalid: unknown[] = [
      null,
      {},
      { ...good, v: 2 },
      { ...good, game: 'other' },
      { ...good, rulesetVersion: '2' },
      { ...good, roomId: 'bad\u0001room' },
      { ...good, matchId: 'bad match!' },
      { ...good, fromTick: -1 },
      { ...good, fromTick: 0.5 },
      { ...good, fromTick: 2, toTick: 2 },
      { ...good, fromTick: 3, toTick: 2 },
      { ...good, fromTick: 0, toTick: PLAYGAMA_MAX_REPLAY_CHUNK_TICKS + 1, changes: [] },
      { ...good, fromTick: 0, toTick: 1, changes: null },
      {
        ...good,
        fromTick: 0,
        toTick: 1,
        changes: [
          { tick: 0, seat: 0, input: { move: 1 } },
          { tick: 0, seat: 0, input: { move: 0 } },
        ],
      },
      {
        ...good,
        fromTick: 0,
        toTick: 2,
        changes: [
          { tick: 0, seat: 1, input: { move: 1 } },
          { tick: 0, seat: 0, input: { move: 1 } },
        ],
      },
      {
        ...good,
        fromTick: 0,
        toTick: 2,
        changes: [
          { tick: 1, seat: 0, input: { move: 1 } },
          { tick: 0, seat: 1, input: { move: 1 } },
        ],
      },
      { ...good, changes: [{ tick: 2, seat: 0, input: { move: 1 } }] },
      {
        ...good,
        changes: [
          { tick: 0, seat: 0, input: { move: 1 } },
          { tick: 1, seat: 4, input: {} },
        ],
      },
      { ...good, changes: [{ tick: 0, seat: -1, input: {} }] },
      { ...good, changes: [{ tick: 0, seat: 1.5, input: {} }] },
      { ...good, changes: [{ tick: 0, seat: 0, input: { unknown: true } }] },
      { ...good, changes: [{ tick: 0, seat: 0, input: { move: 2 } }] },
      { ...good, changes: [{ tick: 0, seat: 0, input: null }] },
      { ...good, changes: [{ tick: 0, seat: 0, input: {}, extra: 1 }] },
      { ...good, changes: [{ tick: 0, seat: 0 }] },
      { ...good, lastSeq: null },
      {
        ...good,
        lastSeq: [
          { seat: 1, seq: 1 },
          { seat: 0, seq: 1 },
        ],
      },
      {
        ...good,
        lastSeq: [
          { seat: 0, seq: 1 },
          { seat: 0, seq: 2 },
        ],
      },
      { ...good, lastSeq: [{ seat: 4, seq: 1 }] },
      { ...good, lastSeq: [{ seat: 0, seq: -1 }] },
      { ...good, lastSeq: [{ seat: 0, seq: 1.5 }] },
      { ...good, lastSeq: [{ seat: 0, seq: 1, extra: 1 }] },
      { ...good, lastSeq: [{ seat: 0 }] },
    ];
    for (const [index, raw] of invalid.entries()) {
      expect(parsePlaygamaReplayChunk(raw), `case ${index}`).toBeNull();
    }
    // A chunk at the exact tick budget is allowed; one beyond is rejected.
    expect(
      parsePlaygamaReplayChunk(
        chunk({ fromTick: PLAYGAMA_MAX_REPLAY_TICKS - 1, toTick: PLAYGAMA_MAX_REPLAY_TICKS, changes: [] }),
      ),
    ).not.toBeNull();
    expect(
      parsePlaygamaReplayChunk(
        chunk({ fromTick: PLAYGAMA_MAX_REPLAY_TICKS, toTick: PLAYGAMA_MAX_REPLAY_TICKS + 1, changes: [] }),
      ),
    ).toBeNull();
  });
});

describe('PlaygamaReplayLog (canonical effective-input history on peers)', () => {
  it('materializes effective per-tick inputs by carrying each seat input forward until replaced', () => {
    const log = new PlaygamaReplayLog(CONFIG);
    expect(log.tick).toBe(0);
    expect(log.applyChunk(chunk())).toBe(true);
    expect(log.tick).toBe(2);
    expect(log.changeCount).toBe(3);
    expect(log.lastSeq()).toEqual([
      { seat: 0, seq: 1 },
      { seat: 1, seq: 2 },
    ]);
    // No new changes, but the tick interval is still confirmed.
    expect(
      log.applyChunk(
        chunkOf(
          2,
          3,
          [],
          [
            { seat: 0, seq: 1 },
            { seat: 1, seq: 2 },
          ],
        ),
      ),
    ).toBe(true);
    expect(log.tick).toBe(3);
    const replay = log.toReplay();
    expect(replay.rulesetVersion).toBe(1);
    expect(replay.stepSeconds).toBe(1 / 180);
    expect(replay.config).toEqual(CONFIG);
    expect(replay.tick).toBe(3);
    expect(replay.inputs).toEqual([
      { 0: { move: 1 }, 1: { fire: true } },
      { 0: { move: 1 }, 1: { fire: false } },
      { 0: { move: 1 }, 1: { fire: false } },
    ]);
    // Exported replay is a detached plain copy.
    const detached = replay as unknown as { inputs: { 0?: { move?: number } }[] };
    const firstDetachedInput = detached.inputs[0]?.[0];
    if (firstDetachedInput === undefined) throw new Error('missing detached input');
    firstDetachedInput.move = -1;
    expect(log.toReplay().inputs[0]).toEqual({ 0: { move: 1 }, 1: { fire: true } });
  });

  it('rejects out-of-order chunks and regressing or disappearing sequence acknowledgements without mutating state', () => {
    const log = new PlaygamaReplayLog(CONFIG);
    expect(log.applyChunk(chunkOf(1, 2, []))).toBe(false);
    expect(log.applyChunk(chunkOf(0, 2, [], [{ seat: 0, seq: 2 }]))).toBe(true);
    expect(log.applyChunk(chunkOf(2, 3, [], [{ seat: 0, seq: 1 }]))).toBe(false);
    expect(log.applyChunk(chunkOf(2, 3, [], []))).toBe(false);
    expect(
      log.applyChunk(
        chunkOf(
          2,
          3,
          [],
          [
            { seat: 0, seq: 1 },
            { seat: 1, seq: 1 },
          ],
        ),
      ),
    ).toBe(false);
    // Duplicate / backwards ranges are rejected too.
    expect(log.applyChunk(chunkOf(0, 2, [], [{ seat: 0, seq: 2 }]))).toBe(false);
    expect(log.applyChunk(chunkOf(3, 4, [], [{ seat: 0, seq: 2 }]))).toBe(false);
    expect(log.tick).toBe(2);
    expect(log.changeCount).toBe(0);
    expect(log.lastSeq()).toEqual([{ seat: 0, seq: 2 }]);
    // Direct typed misuse beyond the parser budget is rejected as well.
    expect(log.applyChunk(chunkOf(2, 2, []))).toBe(false);
    expect(log.applyChunk(chunk({ fromTick: 2, toTick: PLAYGAMA_MAX_REPLAY_TICKS + 1, changes: [] }))).toBe(
      false,
    );
    expect(log.tick).toBe(2);
    expect(
      log.applyChunk(
        chunkOf(
          2,
          3,
          [{ tick: 2, seat: 0, input: { move: -1 } }, { seat: 1, input: {} } as never],
          [{ seat: 0, seq: 2 }],
        ),
      ),
    ).toBe(false);
    expect(log.tick).toBe(2);
    expect(log.changeCount).toBe(0);
  });

  it('reconstructs a real MatchKernel checkpoints input-identically and continues deterministically', () => {
    const kernel = createMatchKernel(CONFIG);
    const frames: SeatInputs[] = [];
    const totalTicks = 30;
    for (let tick = 0; tick < totalTicks; tick += 1) {
      const frame: Record<number, SeatInput> = {
        0: {
          move: tick % 40 < 20 ? 1 : -1,
          aimX: 900 + tick,
          aimY: 760,
          fire: tick % 9 < 4,
          jump: tick % 17 === 0,
        },
        1: {
          move: tick % 50 < 25 ? -1 : 1,
          aimX: 3200 - tick,
          aimY: 760,
          fire: tick % 11 < 5,
          shield: tick % 13 === 0 ? false : true,
        },
      };
      frames.push(frame);
      kernel.step(frame);
    }
    const framesBefore = JSON.stringify(kernel.snapshot());
    const replay = kernel.exportReplay();
    expect(replay.tick).toBe(totalTicks);
    expect(replay.rulesetVersion).toBe(1);

    // Stream the history in several bounded, contiguous chunks and reconstruct full frames.
    const log = new PlaygamaReplayLog(CONFIG);
    const cuts = [0, 12, 24, totalTicks];
    let seq0 = 0;
    let seq1 = 0;
    for (let index = 0; index < cuts.length - 1; index += 1) {
      const fromTick = cuts[index];
      const toTick = cuts[index + 1];
      if (fromTick === undefined || toTick === undefined) throw new Error('invalid replay cuts');
      const changes: PlaygamaReplayChange[] = [];
      // The log carries only changes; recompute against every prior frame to stay exact.
      const seen = new Map<number, string>();
      for (let tick = 0; tick < toTick; tick += 1) {
        const frame = frames[tick];
        if (frame === undefined) throw new Error('missing frame');
        for (const seat of [0, 1] as const) {
          const input = frame[seat];
          if (input === undefined) throw new Error('missing seat input');
          const key = JSON.stringify(input);
          if (seen.get(seat) !== key) {
            seen.set(seat, key);
            if (tick >= fromTick) changes.push({ tick, seat, input });
          }
        }
      }
      if (fromTick < 3) seq0 += 1;
      seq1 += 2;
      const applied = log.applyChunk(
        chunkOf(fromTick, toTick, changes, [
          { seat: 0, seq: seq0 },
          { seat: 1, seq: seq1 },
        ]),
      );
      expect(applied).toBe(true);
    }
    expect(log.tick).toBe(totalTicks);
    const rebuilt = log.toReplay();
    expect(rebuilt.tick).toBe(replay.tick);
    expect(rebuilt.inputs).toHaveLength(totalTicks);
    // The raw frames carried false booleans; restore sanitizes them exactly as the live kernel did.
    const restored = restoreMatchKernel(JSON.parse(JSON.stringify(rebuilt)) as MatchReplay);
    expect(restored.tick).toBe(totalTicks);
    expect(JSON.stringify(restored.snapshot())).toBe(framesBefore);
    expect(restored.exportReplay().inputs).toEqual(replay.inputs);
    // Both continue identically after the checkpoint.
    for (let tick = 0; tick < 15; tick += 1) {
      const next: SeatInputs = {
        0: { move: 1, fire: tick % 3 === 0, aimX: 1000 + tick, aimY: 700 },
        1: { move: -1, shield: true, aimX: 3000 - tick, aimY: 700 },
      };
      kernel.step(next);
      restored.step(next);
    }
    expect(JSON.stringify(restored.snapshot())).toBe(JSON.stringify(kernel.snapshot()));
  });
});
