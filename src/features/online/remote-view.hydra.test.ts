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

function reactorHydraSimulation(seed = 0x48d7b): MatchSimulation {
  const rng = new Rng(seed);
  return createMatchSimulation({
    id: 92,
    random: () => rng.next(),
    cls: 0,
    bonus: { ...BONUS },
    gameType: 'survival',
    levelId: 'reactor',
    humans: [{ index: 0 }],
    presentation: false,
  });
}

/** Fast-forward the real simulation to the fifth wave (see modes/hydra.test.ts). */
function reachHydra(sim: MatchSimulation): { p: Fighter; boss: Fighter } {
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
  if (!boss || boss.robot !== 'hydra' || !p) throw new Error('Hydra did not spawn');
  return { p, boss };
}

function stageOnBase(p: Fighter, boss: Fighter): void {
  Object.assign(p, {
    x: 2200,
    y: 989,
    u: 0,
    v: 0,
    ground: true,
    delay: 0,
    inv: 0,
    max: 8000,
    hp: 8000,
    shieldCap: 8000,
    shield: 8000,
  });
  Object.assign(boss, { x: 2800, y: 989, u: 0, v: 0, ground: true, delay: 10, inv: 0 });
  boss.wait = 1e6;
  boss.rocket = 1e6;
  boss.deploy = 1e6;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function hydraSnapshots(): {
  readonly idle: KernelSnapshot;
  readonly rings: KernelSnapshot;
  readonly next: KernelSnapshot;
  readonly rockets: KernelSnapshot;
} {
  const sim = reactorHydraSimulation();
  const { p, boss } = reachHydra(sim);
  const round = sim.state.round;
  if (!round) throw new Error('Missing round');
  sim.step(STEP, {});
  expect(round.hydra?.head).toBe(0);
  const idle = projectSnapshot(sim.state, 700, new Set([0]), KERNEL_RULESET_VERSION);
  stageOnBase(p, boss);
  sim.state.B.length = 0;
  round.alarm = 0;
  sim.step(STEP, {});
  let rings: KernelSnapshot | null = null;
  let ringsTick = 0;
  for (let tick = 0; tick < 500 && rings === null; tick++) {
    sim.step(STEP, {});
    if (sim.state.B.some((shot) => shot.a === boss && shot.tech === 'energy')) {
      ringsTick = 800 + tick;
      rings = projectSnapshot(sim.state, ringsTick, new Set([0]), KERNEL_RULESET_VERSION);
    }
  }
  if (!rings) throw new Error('Hydra rings were not captured');
  for (let tick = 0; tick < 3; tick++) sim.step(STEP, {});
  const next = projectSnapshot(sim.state, ringsTick + 3, new Set([0]), KERNEL_RULESET_VERSION);

  // Break Alpha, cross 67% and capture Beta's rocket salvo mid-flight.
  if (!round.hydra) throw new Error('Hydra state missing before Beta wake');
  round.hydra.carapace = 0;
  sim.step(STEP, {});
  boss.hp = 700;
  boss.shield = 500;
  sim.step(STEP, {});
  expect(round.hydra).toMatchObject({ head: 1, pattern: 'rockets', carapace: 250 });
  stageOnBase(p, boss);
  sim.state.B.length = 0;
  round.alarm = 0;
  sim.step(STEP, {});
  let rockets: KernelSnapshot | null = null;
  for (let tick = 0; tick < 500 && rockets === null; tick++) {
    sim.step(STEP, {});
    if (sim.state.B.filter((shot) => shot.a === boss && shot.rocket === true).length >= 3) {
      rockets = projectSnapshot(sim.state, 2000 + tick, new Set([0]), KERNEL_RULESET_VERSION);
    }
  }
  if (!rockets) throw new Error('Hydra rockets were not captured');
  return { idle, rings, next, rockets };
}

describe('Hydra over the remote/projection boundary', () => {
  it('projects robot hydra, carapace/head fields, energy bolts and rockets into a fresh view', () => {
    const { idle, rings, rockets } = hydraSnapshots();
    expect(idle.round?.bossKind).toBe('hydra');
    expect(idle.round?.hydra).toMatchObject({
      head: 0,
      exposed: false,
      carapace: 200,
      carapaceMax: 200,
      pattern: 'ring',
    });
    expect(idle.fighters[7]?.bot).toBe('hydra');
    expect(idle.fighters[7]?.name).toBe('Гидра');

    const decodedIdle = clone(idle);
    expect(decodedIdle).toEqual(idle);
    const idleView = projectRemoteSnapshot(decodedIdle, { localSeat: 0, camera: CAMERA });
    const hydra = idleView.P[7];
    if (!hydra) throw new Error('Missing projected Hydra');
    expect(hydra.robot).toBe('hydra');
    expect(hydra.name).toBe('Гидра');
    expect(hydra.i).toBe(7);
    expect(hydra.r).toBe(1);
    expect(hydra.max).toBe(1159);
    expect(hydra.shieldCap).toBe(830);
    expect(hydra.sphere).toBe(0);
    expect(idleView.round).toMatchObject({
      siege: true,
      index: 5,
      difficulty: 2,
      bossKind: 'hydra',
      bossPhase: 1,
      warden: null,
      wardenAegis: 0,
    });
    expect(idleView.round?.hydra).toEqual(decodedIdle.round?.hydra);
    expect(idleView.round?.hydra).not.toBe(decodedIdle.round?.hydra);

    const decodedRings = clone(rings);
    const ringState = decodedRings.round?.hydra;
    if (!ringState) throw new Error('Missing projected ring state');
    expect(ringState).toMatchObject({
      head: 0,
      exposed: false,
      carapace: 200,
      carapaceMax: 200,
      pattern: 'ring',
      burst: 1,
      shot: 1,
    });
    expect(ringState.delay).toBeGreaterThan(0);
    expect(Number.isFinite(ringState.aimX + ringState.aimY)).toBe(true);
    expect(decodedRings.projectiles.filter((shot) => shot.owner === 7 && shot.weapon === 4)).toHaveLength(10);
    const ringView = projectRemoteSnapshot(decodedRings, { localSeat: 0, camera: CAMERA });
    const ringRound = ringView.round;
    if (!ringRound) throw new Error('Missing projected round');
    expect(ringRound.bossKind).toBe('hydra');
    expect(ringRound.bossPhase).toBe(1);
    expect(ringRound.hydra).toEqual(ringState);
    expect(ringRound.hydra).not.toBe(ringState);
    const ringBoss = ringView.P[7];
    if (!ringBoss) throw new Error('Missing ring Hydra');
    const energy = ringView.B.filter((shot) => shot.tech === 'energy');
    expect(energy).toHaveLength(10);
    for (const shot of energy) {
      expect(shot.a).toBe(ringBoss);
      expect(shot.device).toBe(true);
      expect(shot.weapon).toBe(4);
      expect(shot.rocket).toBe(false);
      expect(shot.wrist).toBe(false);
      expect(shot.n).toBe(20);
      expect(Number.isFinite(shot.x + shot.y + shot.u + shot.v + shot.l)).toBe(true);
    }

    const decodedRockets = clone(rockets);
    expect(decodedRockets.round?.hydra).toMatchObject({
      head: 1,
      exposed: false,
      carapace: 250,
      carapaceMax: 250,
      pattern: 'rockets',
    });
    expect(decodedRockets.round?.hydra?.burst).toBeGreaterThanOrEqual(0);
    expect(decodedRockets.round?.hydra?.shot).toBeGreaterThanOrEqual(1);
    expect(
      decodedRockets.projectiles.filter((shot) => shot.owner === 7 && shot.rocket === true),
    ).toHaveLength(3);
    const rocketView = projectRemoteSnapshot(decodedRockets, { localSeat: 0, camera: CAMERA });
    expect(rocketView.round?.hydra).toEqual(decodedRockets.round?.hydra);
    const rocketBoss = rocketView.P[7];
    if (!rocketBoss) throw new Error('Missing rocket Hydra');
    const salvo = rocketView.B.filter((shot) => shot.rocket === true);
    expect(salvo).toHaveLength(3);
    for (const rocket of salvo) {
      expect(rocket.a).toBe(rocketBoss);
      expect(rocket.weapon).toBe(6);
      expect(rocket.n).toBe(70);
      expect(rocket.wrist).toBe(false);
      expect(rocket.tech).toBeUndefined();
      expect(Number.isFinite(rocket.x + rocket.y + rocket.u + rocket.v + rocket.l)).toBe(true);
    }
  });

  it('survives protocol validation, snapshot deltas and interpolation with Hydra fields intact', () => {
    const { rings, next } = hydraSnapshots();
    const decoded = clone(rings);
    const protocol = readKernelSnapshot(decoded);
    expect(protocol).toEqual(decoded);
    expect(protocol?.round?.bossKind).toBe('hydra');
    expect(protocol?.round?.hydra).toMatchObject({ head: 0, carapace: 200, pattern: 'ring', shot: 1 });
    expect(parseKernelSnapshotRaw(decoded)).toEqual(decoded);
    expect(parseKernelSnapshotRaw(decoded)?.fighters[7]?.bot).toBe('hydra');

    const nextDecoded = clone(next);
    expect(nextDecoded.round?.hydra?.delay).not.toBe(decoded.round?.hydra?.delay);
    const delta = createSnapshotDelta(decoded, nextDecoded);
    expect(validateSnapshotDelta(clone(delta))).toEqual(delta);
    const restored = applySnapshotDelta(decoded, clone(delta));
    expect(restored).toEqual(nextDecoded);
    expect(readKernelSnapshot(restored)).toEqual(nextDecoded);
    expect(restored?.round?.hydra).toEqual(nextDecoded.round?.hydra);
    expect(restored?.round?.bossKind).toBe('hydra');
    expect(restored?.fighters[7]?.bot).toBe('hydra');

    const mid = interpolateSnapshots(decoded, nextDecoded, 0.5);
    expect(mid.round).toEqual(nextDecoded.round);
    expect(mid.round?.hydra?.head).toBe(0);
    expect(mid.round?.hydra?.carapace).toBe(200);
    expect(mid.fighters[7]?.bot).toBe('hydra');
    const view = projectRemoteSnapshot(clone(mid), { localSeat: 0, camera: CAMERA });
    expect(view.round?.hydra).toEqual(nextDecoded.round?.hydra);
    expect(view.P[7]?.robot).toBe('hydra');
  });

  it('tolerates legacy and malformed Hydra fields without leaking NaN or invalid heads into the view', () => {
    const { rings } = hydraSnapshots();
    const legacy = clone(rings);
    if (legacy.round) delete (legacy.round as { hydra?: unknown }).hydra;
    const legacyView = projectRemoteSnapshot(legacy, { localSeat: 0, camera: CAMERA });
    expect(legacyView.round?.hydra).toBeNull();
    expect(legacyView.round?.bossKind).toBe('hydra');
    expect(legacyView.P[7]?.robot).toBe('hydra');

    const malformed = clone(rings);
    const round = malformed.round as {
      hydra: Record<string, unknown> | null;
    };
    round.hydra = {
      head: 99,
      exposed: 'yes',
      carapace: 5000,
      carapaceMax: 250,
      pattern: 'beam',
      burst: -2,
      shot: 1.9,
      delay: -5,
      aimX: Number.NaN,
      aimY: Number.POSITIVE_INFINITY,
    };
    const view = projectRemoteSnapshot(malformed, { localSeat: 0, camera: CAMERA });
    expect(view.round?.hydra).toEqual({
      head: 2,
      exposed: false,
      carapace: 250,
      carapaceMax: 250,
      pattern: 'ring',
      burst: 0,
      shot: 1,
      delay: 0,
      aimX: 0,
      aimY: 0,
    });
    for (const value of Object.values(view.round?.hydra ?? {})) {
      if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
    }
  });
});
