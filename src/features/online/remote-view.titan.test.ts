import { describe, expect, it } from 'vitest';
import { Rng } from '../../core/Rng';
import { KERNEL_RULESET_VERSION, type KernelSnapshot } from '../battle/kernel/match-kernel';
import { projectSnapshot } from '../battle/kernel/projection';
import { createMatchSimulation, type MatchSimulation } from '../battle/kernel/simulation';
import type { CombatBonus, Fighter } from '../battle/match/model';
import { interpolateSnapshots } from './interpolation';
import { parseKernelSnapshotRaw } from './playgama-room-protocol';
import { readKernelSnapshot } from './protocol';
import { projectRemoteSnapshot } from './remote-view';
import { applySnapshotDelta, createSnapshotDelta, validateSnapshotDelta } from './snapshot-delta';

const STEP = 1 / 180;
const CAMERA = { X: 12, Y: 34, zoom: 2 } as const;
const BONUS: CombatBonus = { role: 0, weaponFactor: 1, max: 300, shieldCap: 250, difficulty: 2 };

function ridgeTitanSimulation(seed = 0x717a5): MatchSimulation {
  const rng = new Rng(seed);
  return createMatchSimulation({
    id: 93,
    random: () => rng.next(),
    cls: 0,
    bonus: { ...BONUS },
    gameType: 'survival',
    levelId: 'ridge',
    humans: [{ index: 0 }],
    presentation: false,
  });
}

/** Fast-forward the real simulation to the fifth wave (see modes/titan.test.ts). */
function reachTitan(sim: MatchSimulation): { p: Fighter; boss: Fighter } {
  const dt = 1 / 30;
  for (let guard = 0; guard < 1200; guard++) {
    const round = sim.state.round;
    if (!round) throw new Error('Survival round missing');
    if (round.index === 5) break;
    for (const a of sim.state.P)
      if (a.i !== 0 && a.dead <= 0 && !a.out) {
        a.dead = 1e9;
        a.out = true;
      }
    sim.step(dt, {});
  }
  const boss = sim.state.P[7];
  const p = sim.state.P[0];
  if (!boss || boss.robot !== 'titan' || !p) throw new Error('Titan did not spawn');
  return { p, boss };
}

function stageOnBase(p: Fighter, boss: Fighter): void {
  Object.assign(p, {
    x: 2000,
    y: 989,
    u: 0,
    v: 0,
    ground: true,
    delay: 0,
    inv: 0,
    max: 10000,
    hp: 10000,
    shieldCap: 10000,
    shield: 10000,
  });
  Object.assign(boss, { x: 2700, y: 989, u: 0, v: 0, ground: true, delay: 10, inv: 0 });
  boss.wait = 1e6;
  boss.rocket = 1e6;
  boss.deploy = 1e6;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function titanSnapshots(): {
  readonly idle: KernelSnapshot;
  readonly attack: KernelSnapshot;
  readonly next: KernelSnapshot;
  readonly overheated: KernelSnapshot;
} {
  const sim = ridgeTitanSimulation();
  const { p, boss } = reachTitan(sim);
  const round = sim.state.round;
  if (!round) throw new Error('Missing round');
  sim.step(STEP, {});
  expect(round.titan).toMatchObject({ overheated: false, vent: 0, step: 0, pattern: 'rail' });
  const idle = projectSnapshot(sim.state, 700, new Set([0]), KERNEL_RULESET_VERSION);
  stageOnBase(p, boss);
  sim.state.B.length = 0;
  round.alarm = 0;
  sim.step(STEP, {});
  let attack: KernelSnapshot | null = null;
  let attackTick = 0;
  for (let tick = 0; tick < 500 && attack === null; tick++) {
    sim.step(STEP, {});
    if (round.titan?.step === 1 && sim.state.B.some((shot) => shot.a === boss && shot.weapon === 8)) {
      attackTick = 800 + tick;
      attack = projectSnapshot(sim.state, attackTick, new Set([0]), KERNEL_RULESET_VERSION);
    }
  }
  if (!attack) throw new Error('Titan rail was not captured');
  for (let tick = 0; tick < 3; tick++) sim.step(STEP, {});
  const next = projectSnapshot(sim.state, attackTick + 3, new Set([0]), KERNEL_RULESET_VERSION);

  // Force the hull across 67%: the phase-II vent window opens with a blast.
  boss.hp = 800;
  boss.shield = 450;
  sim.state.events.length = 0;
  sim.step(STEP, {});
  expect(round.titan).toMatchObject({ overheated: true, vent: 2.8, step: 0, pattern: 'rail' });
  const overheated = projectSnapshot(sim.state, 2000, new Set([0]), KERNEL_RULESET_VERSION);
  return { idle, attack, next, overheated };
}

describe('Titan over the remote/projection boundary', () => {
  it('projects robot titan, heat-cycle fields and gold traced rail slugs into a fresh view', () => {
    const { idle, attack, overheated } = titanSnapshots();
    expect(idle.round?.bossKind).toBe('titan');
    expect(idle.round?.titan).toMatchObject({ overheated: false, vent: 0, step: 0, pattern: 'rail' });
    expect(idle.fighters[7]?.bot).toBe('titan');
    expect(idle.fighters[7]?.name).toBe('Титан');

    const decodedIdle = clone(idle);
    expect(decodedIdle).toEqual(idle);
    const idleView = projectRemoteSnapshot(decodedIdle, { localSeat: 0, camera: CAMERA });
    const titan = idleView.P[7];
    if (!titan) throw new Error('Missing projected Titan');
    expect(titan.robot).toBe('titan');
    expect(titan.name).toBe('Титан');
    expect(titan.i).toBe(7);
    expect(titan.r).toBe(1);
    expect(titan.max).toBe(1440);
    expect(titan.shieldCap).toBe(927);
    expect(titan.sphere).toBe(0);
    expect(idleView.round).toMatchObject({
      siege: true,
      index: 5,
      difficulty: 2,
      bossKind: 'titan',
      bossPhase: 1,
      warden: null,
      hydra: null,
    });
    expect(idleView.round?.titan).toEqual(decodedIdle.round?.titan);
    expect(idleView.round?.titan).not.toBe(decodedIdle.round?.titan);

    const decodedAttack = clone(attack);
    const attackState = decodedAttack.round?.titan;
    if (!attackState) throw new Error('Missing projected Titan attack state');
    expect(attackState).toMatchObject({
      overheated: false,
      vent: 0,
      step: 1,
      pattern: 'rail',
      aimX: 2000,
      aimY: 955,
    });
    const rail = decodedAttack.projectiles.find((shot) => shot.owner === 7 && shot.weapon === 8);
    expect(rail).toBeDefined();
    if (rail) {
      expect(rail.damage).toBe(85);
      expect(rail.rocket).toBe(false);
      expect(Number.isFinite(rail.vx + rail.vy + rail.remainingLife)).toBe(true);
    }
    const attackView = projectRemoteSnapshot(decodedAttack, { localSeat: 0, camera: CAMERA });
    const attackRound = attackView.round;
    if (!attackRound) throw new Error('Missing projected round');
    expect(attackRound.bossKind).toBe('titan');
    expect(attackRound.bossPhase).toBe(1);
    expect(attackRound.titan).toEqual(attackState);
    expect(attackRound.titan).not.toBe(attackState);
    const attackBoss = attackView.P[7];
    if (!attackBoss) throw new Error('Missing attack Titan');
    const strikes = attackView.B.filter((shot) => shot.weapon === 8);
    expect(strikes).toHaveLength(1);
    const strike = strikes[0];
    if (!strike) throw new Error('Missing projected rail slug');
    expect(strike.a).toBe(attackBoss);
    expect(strike.tracer).toBe(1);
    expect(strike.device).toBe(true);
    expect(strike.rocket).toBe(false);
    expect(strike.wrist).toBe(false);
    expect(strike.n).toBe(85);
    expect(strike.tech).toBeUndefined();
    expect(Number.isFinite(strike.x + strike.y + strike.u + strike.v + strike.l)).toBe(true);

    const decodedHot = clone(overheated);
    expect(decodedHot.round?.bossPhase).toBe(2);
    expect(decodedHot.round?.titan).toMatchObject({
      overheated: true,
      vent: 2.8,
      step: 0,
      pattern: 'rail',
    });
    const hotView = projectRemoteSnapshot(decodedHot, { localSeat: 0, camera: CAMERA });
    expect(hotView.round?.titan).toEqual(decodedHot.round?.titan);
    expect(hotView.round?.titan?.overheated).toBe(true);
    expect(hotView.round?.bossKind).toBe('titan');
  });

  it('survives protocol validation, snapshot deltas and interpolation with Titan fields intact', () => {
    const { attack, next } = titanSnapshots();
    const decoded = clone(attack);
    const protocol = readKernelSnapshot(decoded);
    expect(protocol).toEqual(decoded);
    expect(protocol?.round?.bossKind).toBe('titan');
    expect(protocol?.round?.titan).toMatchObject({ overheated: false, step: 1, pattern: 'rail' });
    expect(parseKernelSnapshotRaw(decoded)).toEqual(decoded);
    expect(parseKernelSnapshotRaw(decoded)?.fighters[7]?.bot).toBe('titan');

    const nextDecoded = clone(next);
    expect(nextDecoded.projectiles).not.toEqual(decoded.projectiles);
    const delta = createSnapshotDelta(decoded, nextDecoded);
    expect(validateSnapshotDelta(clone(delta))).toEqual(delta);
    const restored = applySnapshotDelta(decoded, clone(delta));
    expect(restored).toEqual(nextDecoded);
    expect(readKernelSnapshot(restored)).toEqual(nextDecoded);
    expect(restored?.round?.titan).toEqual(nextDecoded.round?.titan);
    expect(restored?.round?.bossKind).toBe('titan');
    expect(restored?.fighters[7]?.bot).toBe('titan');

    const mid = interpolateSnapshots(decoded, nextDecoded, 0.5);
    expect(mid.round).toEqual(nextDecoded.round);
    expect(mid.round?.titan?.step).toBe(1);
    expect(mid.round?.titan?.pattern).toBe('rail');
    expect(mid.fighters[7]?.bot).toBe('titan');
    const view = projectRemoteSnapshot(clone(mid), { localSeat: 0, camera: CAMERA });
    expect(view.round?.titan).toEqual(nextDecoded.round?.titan);
    expect(view.P[7]?.robot).toBe('titan');
    expect(view.B.some((shot) => shot.tracer === 1 && shot.device === true)).toBe(true);
  });

  it('tolerates legacy and malformed Titan fields without leaking NaN into the view', () => {
    const { attack } = titanSnapshots();
    const legacy = clone(attack);
    if (legacy.round) delete (legacy.round as { titan?: unknown }).titan;
    const legacyView = projectRemoteSnapshot(legacy, { localSeat: 0, camera: CAMERA });
    expect(legacyView.round?.titan).toBeNull();
    expect(legacyView.round?.bossKind).toBe('titan');
    expect(legacyView.P[7]?.robot).toBe('titan');
    expect(legacyView.B.some((shot) => shot.tracer === 1 && shot.device === true)).toBe(true);

    const malformed = clone(attack);
    const round = malformed.round as { titan: Record<string, unknown> | null };
    round.titan = {
      overheated: 'yes',
      vent: -4,
      step: 2.9,
      pattern: 'orbital',
      aimX: Number.NaN,
      aimY: Number.POSITIVE_INFINITY,
    };
    const view = projectRemoteSnapshot(malformed, { localSeat: 0, camera: CAMERA });
    expect(view.round?.titan).toEqual({
      overheated: false,
      vent: 0,
      step: 2,
      pattern: 'rail',
      aimX: 0,
      aimY: 0,
    });
    for (const value of Object.values(view.round?.titan ?? {})) {
      if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
    }

    // A valid seismic pattern and positive overheat window survive projection.
    const seismicRound = clone(attack).round;
    if (seismicRound?.titan) {
      const cloneSnapshot = clone(attack) as unknown as {
        round: { titan: { pattern: string; step: number; aimX: number; aimY: number } };
      };
      cloneSnapshot.round.titan.pattern = 'seismic';
      cloneSnapshot.round.titan.step = 1;
      cloneSnapshot.round.titan.aimX = 2345;
      cloneSnapshot.round.titan.aimY = 969;
      const seismicView = projectRemoteSnapshot(cloneSnapshot as unknown as KernelSnapshot, {
        localSeat: 0,
        camera: CAMERA,
      });
      expect(seismicView.round?.titan).toMatchObject({
        pattern: 'seismic',
        step: 1,
        aimX: 2345,
        aimY: 969,
      });
    }
  });
});
