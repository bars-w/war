import { describe, expect, it } from 'vitest';
import {
  createMatchKernel,
  type KernelFighterSnapshot,
  type KernelSnapshot,
} from '../battle/kernel/match-kernel';
import {
  applySnapshotDelta,
  createSnapshotDelta,
  validateSnapshotDelta,
  type SnapshotDelta,
} from './snapshot-delta';

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function duelKernel() {
  return createMatchKernel({
    seed: 0x51a7,
    matchId: 1,
    mode: 'duel',
    levelId: 'ridge',
    hero: 0,
    humans: [
      { index: 0, callsign: 'Alpha' },
      { index: 1, callsign: 'Bravo' },
    ],
  });
}

function siegeKernel() {
  return createMatchKernel({
    seed: 7,
    matchId: 2,
    mode: 'survival',
    levelId: 'ridge',
    hero: 1,
    humans: [{ index: 0 }, { index: 1 }],
  });
}

function baseSnapshot(): KernelSnapshot {
  const kernel = duelKernel();
  for (let tick = 0; tick < 12; tick += 1) kernel.step({ 0: { move: 1 } });
  return kernel.snapshot();
}

function firstFighter(snapshot: KernelSnapshot, index = 0): KernelFighterSnapshot {
  const fighter = snapshot.fighters[index];
  if (fighter === undefined) throw new Error(`Missing fighter ${index}`);
  return fighter;
}

describe('snapshot delta codec', () => {
  it('creates an empty patch for an unchanged snapshot and returns a detached clone on apply', () => {
    const base = baseSnapshot();
    const before = cloneJson(base);
    const delta = createSnapshotDelta(base, cloneJson(base));
    expect(delta).toEqual({ v: 1, kind: 'patch', patch: {} });
    expect(JSON.parse(JSON.stringify(delta)) as unknown).toEqual(delta);

    const restored = applySnapshotDelta(base, delta);
    expect(restored).toEqual(base);
    expect(restored).not.toBe(base);
    expect(restored?.fighters).not.toBe(base.fighters);
    expect(restored?.fighters[0]).not.toBe(base.fighters[0]);
    expect(restored?.fighters[0]?.ammo).not.toBe(base.fighters[0]?.ammo);
    expect(base).toEqual(before);
  });

  it('round-trips real duel and siege kernel snapshots across ticks through JSON', () => {
    const duel = duelKernel();
    const siege = siegeKernel();
    for (const kernel of [duel, siege]) {
      let previous = kernel.snapshot();
      for (let tick = 1; tick <= 180; tick += 1) {
        kernel.step({
          0: {
            move: tick % 45 < 25 ? 1 : -1,
            aimX: 1400 + (tick % 30) * 14,
            aimY: 610 + (tick % 11) * 6,
            fire: tick % 3 !== 0,
            jump: tick % 47 === 1,
            jet: tick % 53 > 40 && tick % 53 < 48,
            deploy: tick === 5 || tick === 95,
            wrist: tick % 41 === 0,
            reload: tick % 59 === 0,
          },
          1: {
            move: tick % 50 < 30 ? -1 : 1,
            aimX: 2200 + (tick % 23) * 9,
            aimY: 640,
            fire: tick % 4 !== 0,
            swap: tick === 60 ? 2 : false,
          },
        });
        if (tick % 12 !== 0) continue;
        const next = kernel.snapshot();
        const delta = createSnapshotDelta(previous, next);
        expect(delta.kind).toBe('patch');
        const decoded = JSON.parse(JSON.stringify(delta)) as unknown;
        expect(validateSnapshotDelta(decoded)).toEqual(delta);
        const restored = applySnapshotDelta(previous, decoded as SnapshotDelta);
        expect(restored).toEqual(next);
        previous = next;
      }
    }
  });

  it('handles added, removed and reordered status effects, projectiles, devices and fighters', () => {
    const base = baseSnapshot();
    const first = firstFighter(base, 0);
    const second = firstFighter(base, 1);
    const older: KernelSnapshot = {
      ...base,
      fighters: [
        {
          ...first,
          statuses: [
            { effect: 'burn', stacks: 2, remaining: 4.5 },
            { effect: 'slow', stacks: 1, remaining: 2 },
          ],
        },
        { ...second, statuses: [{ effect: 'defense', stacks: 3, remaining: 8 }] },
      ],
      projectiles: [
        {
          owner: 0,
          team: 0,
          weapon: 1,
          x: 100,
          y: 50,
          vx: 900,
          vy: 0,
          age: 0.1,
          remainingLife: 0.9,
          damage: 15,
          rocket: false,
          wrist: false,
        },
        {
          owner: 1,
          team: 1,
          weapon: 2,
          x: 200,
          y: 60,
          vx: -800,
          vy: 12,
          age: 0.2,
          remainingLife: 0.8,
          damage: 22,
          rocket: false,
          wrist: false,
        },
      ],
      devices: [
        { owner: 0, team: 0, role: 0, x: 10, y: 20, power: 1, life: 8, hp: 140, wait: 0.5, angle: 0 },
        { owner: 1, team: 1, role: 2, x: 30, y: 40, power: 1, life: 6, hp: 45, wait: 0.2, angle: 1 },
      ],
    };
    const olderShot0 = older.projectiles[0];
    const olderShot1 = older.projectiles[1];
    const olderDevice0 = older.devices[0];
    const olderDevice1 = older.devices[1];
    if (olderShot0 === undefined || olderShot1 === undefined) throw new Error('missing shots');
    if (olderDevice0 === undefined || olderDevice1 === undefined) throw new Error('missing devices');
    const newer: KernelSnapshot = {
      ...older,
      tick: older.tick + 1,
      fighters: [
        {
          ...second,
          hp: 77,
          statuses: [
            { effect: 'defense', stacks: 3, remaining: 7.9 },
            { effect: 'burn', stacks: 1, remaining: 1.5 },
          ],
        },
        {
          ...first,
          x: first.x + 55,
          statuses: [{ effect: 'slow', stacks: 2, remaining: 1.95 }],
        },
        { ...first, index: 2, name: 'Reserve', x: 777, statuses: [] },
      ],
      projectiles: [
        {
          ...olderShot1,
          x: 148,
          age: 0.3,
          remainingLife: 0.7,
        },
        {
          ...olderShot0,
          x: 160,
          age: 0.2,
          remainingLife: 0.8,
        },
      ],
      devices: [
        { ...olderDevice1, life: 5.9, angle: 1.2 },
        { ...olderDevice0, hp: 130, wait: 0.4 },
        { owner: 2, team: 0, role: 4, x: 55, y: 66, power: 1, life: 10, hp: 120, wait: 0.3, angle: 0 },
      ],
    };

    const delta = createSnapshotDelta(older, newer);
    expect(delta.kind).toBe('patch');
    const serialized = JSON.stringify(delta);
    expect(serialized).toContain('"k":"index"');
    expect(serialized).toContain('"k":"owner"');
    expect(serialized).toContain('"k":"effect"');
    const roundTripped = JSON.parse(serialized) as SnapshotDelta;
    expect(validateSnapshotDelta(roundTripped)).toEqual(delta);
    expect(applySnapshotDelta(older, roundTripped)).toEqual(newer);
    expect(older.fighters.map((fighter) => fighter.index)).toEqual([0, 1]);
    expect(older.projectiles).toHaveLength(2);
    expect(older.devices).toHaveLength(2);
  });

  it('round-trips optional objects, null transitions and changed array lengths', () => {
    const base = baseSnapshot();
    const next: KernelSnapshot = {
      ...base,
      tick: base.tick + 12,
      elapsedSeconds: base.elapsedSeconds + 1 / 15,
      time: base.time - 1 / 15,
      score: [3, 2],
      finished: false,
      surge: { timer: 3.5, warning: true },
      trial: {
        started: true,
        finished: false,
        elapsed: 12.25,
        splits: [4.5, 9.75],
        best: [4.1],
        delta: -0.2,
      },
      control: {
        order: 2,
        rethink: 1,
        milestones: [100, 200],
        points: [
          {
            id: 'A',
            x: 1200,
            y: 640,
            slope: 0,
            radius: 80,
            rate: 1,
            owner: 0,
            taking: -1,
            progress: 0.25,
            contested: false,
            occupied: [1, 0],
            pulse: 0.5,
            credit: 2,
          },
        ],
      },
      objective: {
        mode: 'crystal',
        artifact: false,
        time: [12, 35],
        carryClock: 1.5,
        mark: { x: 999, y: 555 },
        bases: [{ x: 100, y: 200, team: 0, guarded: true }],
        crates: [{ x: 300, y: 400, value: 12, ready: 0.5, hp: 50, max: 100 }],
        loot: [{ value: 5, x: 44, y: 55, owner: 1, carrier: null, remaining: 4, used: false }],
      },
      round: {
        siege: false,
        index: 2,
        rest: 1,
        waiting: false,
        difficulty: 1,
        revives: 1,
        bomb: { x: 33, y: 44, time: 9 },
        alarm: 0.5,
        bossPhase: 1,
      },
      fighters: base.fighters.map((fighter, index) =>
        index === 0
          ? {
              ...fighter,
              ammo: fighter.ammo.slice(0, 8),
              reserve: [...fighter.reserve, 99, 100],
            }
          : fighter,
      ),
      devices: [],
      projectiles: [],
    };
    const delta = createSnapshotDelta(base, next);
    expect(delta.kind).toBe('patch');
    expect(applySnapshotDelta(base, JSON.parse(JSON.stringify(delta)) as SnapshotDelta)).toEqual(next);

    const reversed = createSnapshotDelta(next, base);
    expect(reversed.kind).toBe('patch');
    expect(applySnapshotDelta(next, JSON.parse(JSON.stringify(reversed)) as SnapshotDelta)).toEqual(base);
  });

  it('falls back to a full delta for incompatible roots and still applies it', () => {
    const base = baseSnapshot();
    const asArray = [1, { fighters: [] }] as unknown as KernelSnapshot;
    const delta = createSnapshotDelta(base, asArray);
    expect(delta).toEqual({ v: 1, kind: 'full', snapshot: asArray });
    expect(validateSnapshotDelta(JSON.parse(JSON.stringify(delta)) as unknown)).toEqual(delta);
    expect(applySnapshotDelta(base, delta)).toEqual(asArray);
    expect(applySnapshotDelta(base, delta)).not.toBe(asArray);
  });

  it('rejects malformed, oversized and prototype-polluting patches without mutating inputs', () => {
    const base = baseSnapshot();
    const valid = createSnapshotDelta(base, { ...base, tick: base.tick + 1 });
    expect(applySnapshotDelta(base, valid)).toEqual({ ...base, tick: base.tick + 1 });
    expect(applySnapshotDelta(base, null as unknown as SnapshotDelta)).toBeNull();
    expect(
      applySnapshotDelta(base, { v: 2, kind: 'patch', patch: {} } as unknown as SnapshotDelta),
    ).toBeNull();
    expect(validateSnapshotDelta({ v: 1, kind: 'patch', patch: [] })).toBeNull();

    const polluted = [
      '{"v":1,"kind":"patch","patch":{"__proto__":{"polluted":true}}}',
      '{"v":1,"kind":"patch","patch":{"constructor":{"prototype":{"polluted":true}}}}',
      '{"v":1,"kind":"patch","patch":{"$d":["prototype"]}}',
      '{"v":1,"kind":"patch","patch":{"fighters":{"$a":{"k":"__proto__","u":{}}}}}',
      '{"v":1,"kind":"patch","patch":{"$a":{"u":{"01":1}}}}',
      '{"v":1,"kind":"patch","patch":{"$a":{"u":{"-1":1}}}}',
      '{"v":1,"kind":"patch","patch":{"$a":{"u":{"0":1},"n":0}}}',
      '{"v":1,"kind":"patch","patch":{"$a":{"a":[1],"n":2}}}',
      '{"v":1,"kind":"patch","patch":{"$a":{"wat":true}}}',
      '{"v":1,"kind":"patch","patch":{"$unknown":{}}}',
    ];
    const probe: Record<string, unknown> = {};
    for (const raw of polluted) {
      const parsed = JSON.parse(raw) as unknown;
      expect(validateSnapshotDelta(parsed)).toBeNull();
      expect(applySnapshotDelta(base, parsed as SnapshotDelta)).toBeNull();
      expect(probe.polluted).toBeUndefined();
      expect(Object.getPrototypeOf(probe)).toBe(Object.prototype);
    }
    // Index updates are only valid inside the old array length.
    const outOfRange = JSON.parse(
      '{"v":1,"kind":"patch","patch":{"score":{"$a":{"u":{"99":1}}}}}',
    ) as SnapshotDelta;
    expect(validateSnapshotDelta(outOfRange)).not.toBeNull();
    expect(applySnapshotDelta(base, outOfRange)).toBeNull();

    let deep: Record<string, unknown> = { x: 1 };
    for (let index = 0; index < 80; index += 1) deep = { a: deep };
    const deepDelta = { v: 1, kind: 'patch', patch: deep } as unknown as SnapshotDelta;
    expect(validateSnapshotDelta(deepDelta)).toBeNull();
    expect(applySnapshotDelta(base, deepDelta)).toBeNull();
  });

  it('keeps 1200 sequential create/apply steps linear and correct', () => {
    const siege = siegeKernel();
    for (let tick = 0; tick < 12; tick += 1) siege.step({ 0: { move: 1 }, 1: { move: -1 } });
    let current = siege.snapshot();
    let firstBatchMs = 0;
    let lastBatchMs = 0;
    const startedAt = performance.now();
    for (let step = 0; step < 1200; step += 1) {
      const nextBase = cloneJson(current);
      const next: KernelSnapshot = {
        ...nextBase,
        tick: nextBase.tick + 1,
        elapsedSeconds: nextBase.elapsedSeconds + 1 / 180,
        fighters: nextBase.fighters.map((fighter, index) => ({
          ...fighter,
          x: fighter.x + (index % 2 === 0 ? 1 : -1),
          angle: fighter.angle + 0.01,
          reload: Math.max(0, fighter.reload - 1 / 180),
        })),
      };
      const batchStart = performance.now();
      const delta = createSnapshotDelta(current, next);
      const restored = applySnapshotDelta(current, JSON.parse(JSON.stringify(delta)) as SnapshotDelta);
      const batchMs = performance.now() - batchStart;
      expect(restored?.fighters[0]?.x).toBe(next.fighters[0]?.x);
      if (step < 200) firstBatchMs += batchMs;
      if (step >= 1000) lastBatchMs += batchMs;
      current = restored ?? current;
    }
    const totalMs = performance.now() - startedAt;
    expect(totalMs).toBeLessThan(10_000);
    expect(lastBatchMs).toBeLessThan(firstBatchMs * 8 + 50);
  });
});

function roundTripBytes(
  base: KernelSnapshot,
  next: KernelSnapshot,
  seq: number,
  keyframe: boolean,
): {
  readonly fullBytes: number;
  readonly deltaBytes: number;
  readonly actualBytes: number;
  readonly kind: string;
} {
  const envelope = {
    type: 'snapshot',
    protocolVersion: 1,
    roomId: 'room-delta',
    matchId: 'match-delta',
    seq,
    tick: next.tick,
    serverTimeMs: Math.round((next.tick * 1000) / 180),
    snapshot: next,
  };
  const delta = createSnapshotDelta(base, next);
  const deltaEnvelope = {
    type: 'snapshot_delta',
    protocolVersion: 1,
    roomId: 'room-delta',
    matchId: 'match-delta',
    baseSeq: seq - 1,
    seq,
    tick: next.tick,
    serverTimeMs: envelope.serverTimeMs,
    patch: delta,
  };
  expect(applySnapshotDelta(base, delta)).toEqual(next);
  const fullBytes = Buffer.byteLength(JSON.stringify(envelope));
  const deltaBytes = Buffer.byteLength(JSON.stringify(deltaEnvelope));
  return {
    fullBytes,
    deltaBytes,
    actualBytes: keyframe ? fullBytes : deltaBytes,
    kind: delta.kind,
  };
}

describe('snapshot delta traffic measurement', () => {
  it.each(['duel', 'siege'] as const)(
    'reports measured wire savings over 60 real %s snapshots at 15 Hz',
    (mode) => {
      const kernel = mode === 'siege' ? siegeKernel() : duelKernel();
      for (let tick = 0; tick < 12; tick += 1) {
        kernel.step({ 0: { move: 1 }, 1: { move: -1 } });
      }
      let previous = kernel.snapshot();
      let fullTotal = 0;
      let actualTotal = 0;
      let fullPeak = 0;
      let actualPeak = 0;
      let patchTotal = 0;
      let patchPeak = 0;
      let patchCount = 0;
      let count = 0;
      let keyframes = 0;
      let patchFallbacks = 0;
      for (let tick = 13; tick <= 12 + 60 * 12; tick += 1) {
        kernel.step({
          0: {
            move: tick % 60 < 35 ? 1 : -1,
            aimX: 1450 + Math.sin(tick / 17) * 320,
            aimY: 675 + Math.cos(tick / 13) * 35,
            fire: tick % 4 !== 0,
            jet: tick % 90 > 65 && tick % 90 < 78,
            deploy: tick % 120 === 5,
            wrist: tick % 71 === 0,
          },
          1: {
            move: tick % 70 < 40 ? -1 : 1,
            aimX: 2850 + Math.cos(tick / 19) * 260,
            aimY: 675 + Math.sin(tick / 11) * 45,
            fire: tick % 3 !== 0,
            deploy: tick % 130 === 17,
          },
        });
        if ((tick - 12) % 12 !== 0) continue;
        const next = kernel.snapshot();
        const seq = count + 2;
        const keyframe = (seq - 1) % 15 === 0;
        if (keyframe) keyframes += 1;
        const measured = roundTripBytes(previous, next, seq, keyframe);
        if (measured.kind === 'full') patchFallbacks += 1;
        fullTotal += measured.fullBytes;
        actualTotal += measured.actualBytes;
        fullPeak = Math.max(fullPeak, measured.fullBytes);
        actualPeak = Math.max(actualPeak, measured.actualBytes);
        if (!keyframe) {
          patchTotal += measured.deltaBytes;
          patchPeak = Math.max(patchPeak, measured.deltaBytes);
          patchCount += 1;
        }
        count += 1;
        previous = next;
      }
      expect(count).toBe(60);
      expect(patchFallbacks).toBe(0);
      expect(keyframes).toBe(4);
      expect(patchCount).toBe(56);
      expect(actualTotal).toBeLessThan(fullTotal);
      const fullAverage = fullTotal / count;
      const actualAverage = actualTotal / count;
      const savingPercent = (1 - actualTotal / fullTotal) * 100;
      console.info(
        `[snapshot-delta] ${mode}: full avg=${fullAverage.toFixed(0)}B peak=${fullPeak}B; ` +
          `delta-only avg=${(patchTotal / patchCount).toFixed(0)}B peak=${patchPeak}B; ` +
          `wire avg=${actualAverage.toFixed(0)}B peak=${actualPeak}B; saving=${savingPercent.toFixed(1)}% ` +
          `(keyframes=${keyframes}/60)`,
      );
    },
  );
});
