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
const BONUS: CombatBonus = { role: 0, weaponFactor: 1, max: 300, shieldCap: 250, difficulty: 1 };

function foundryWardenSimulation(seed = 0x51a7d): MatchSimulation {
  const rng = new Rng(seed);
  return createMatchSimulation({
    id: 91,
    random: () => rng.next(),
    cls: 0,
    bonus: { ...BONUS },
    gameType: 'survival',
    levelId: 'foundry',
    humans: [{ index: 0 }],
    presentation: false,
  });
}

/** Fast-forward the real simulation to the fifth wave (see modes/warden.test.ts). */
function reachWarden(sim: MatchSimulation): Fighter {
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
  if (!boss || boss.robot !== 'warden') throw new Error('Warden did not spawn');
  return boss;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function wardenSnapshots(): {
  readonly aegis: KernelSnapshot;
  readonly sweep: KernelSnapshot;
  readonly next: KernelSnapshot;
} {
  const sim = foundryWardenSimulation();
  const boss = reachWarden(sim);
  const round = sim.state.round;
  if (!round) throw new Error('Missing round');
  sim.step(STEP, {});
  const aegis = projectSnapshot(sim.state, 720, new Set([0]), KERNEL_RULESET_VERSION);
  expect(round.wardenAegis).toBe(1);
  expect(boss.sphere).toBeGreaterThan(0);

  // Phase II keeps the visible sweep alive between its volleys.
  boss.hp = 600;
  boss.shield = 300;
  sim.step(STEP, {});
  round.alarm = 0;
  let sweep: KernelSnapshot | null = null;
  let capturedTick = 0;
  for (let tick = 0; tick < 900 && sweep === null; tick++) {
    sim.step(STEP, {});
    if (round.warden && round.warden.shot === 1) {
      capturedTick = 800 + tick;
      sweep = projectSnapshot(sim.state, capturedTick, new Set([0]), KERNEL_RULESET_VERSION);
    }
  }
  if (!sweep) throw new Error('Warden sweep was not captured');
  for (let tick = 0; tick < 3; tick++) sim.step(STEP, {});
  const next = projectSnapshot(sim.state, capturedTick + 3, new Set([0]), KERNEL_RULESET_VERSION);
  return { aegis, sweep, next };
}

describe('Warden over the remote/projection boundary', () => {
  it('projects the Warden robot, plasma projectiles and all round fields into a fresh view', () => {
    const { aegis, sweep } = wardenSnapshots();
    expect(aegis.round?.bossKind).toBe('warden');
    expect(aegis.round?.wardenAegis).toBe(1);
    expect(aegis.round?.warden).toBeNull();
    expect(aegis.fighters[7]?.bot).toBe('warden');
    expect(aegis.fighters[7]?.name).toBe('Страж');

    const decodedAegis = clone(aegis);
    expect(decodedAegis).toEqual(aegis);
    const aegisView = projectRemoteSnapshot(decodedAegis, { localSeat: 0, camera: CAMERA });
    const warden = aegisView.P[7];
    if (!warden) throw new Error('Missing projected Warden');
    expect(warden.robot).toBe('warden');
    expect(warden.name).toBe('Страж');
    expect(warden.i).toBe(7);
    expect(warden.r).toBe(1);
    expect(warden.max).toBe(1080);
    expect(warden.shieldCap).toBe(620);
    expect(warden.sphere).toBeGreaterThan(0);
    expect(warden.guard).toBe(0);
    expect(aegisView.P.filter((fighter) => fighter.sphere > 0).map((fighter) => fighter.robot)).toEqual([
      'warden',
    ]);
    expect(aegisView.round).toMatchObject({
      siege: true,
      index: 5,
      difficulty: 1,
      bossKind: 'warden',
      bossPhase: 1,
      wardenAegis: 1,
      warden: null,
    });
    expect(aegisView.round).not.toBe(decodedAegis.round);

    const decodedSweep = clone(sweep);
    expect(decodedSweep.round?.bossKind).toBe('warden');
    expect(decodedSweep.round?.bossPhase).toBe(2);
    expect(decodedSweep.round?.wardenAegis).toBe(0);
    const sweepState = decodedSweep.round?.warden;
    if (!sweepState) throw new Error('Missing projected sweep state');
    expect(sweepState).toMatchObject({ burst: 2, shot: 1 });
    expect(sweepState.delay).toBeGreaterThan(0);
    expect(Number.isFinite(sweepState.aimX + sweepState.aimY)).toBe(true);
    const plasma = decodedSweep.projectiles.filter((shot) => shot.owner === 7 && shot.weapon === 0);
    expect(plasma.length).toBeGreaterThanOrEqual(5);

    const sweepView = projectRemoteSnapshot(decodedSweep, { localSeat: 0, camera: CAMERA });
    const sweepRound = sweepView.round;
    if (!sweepRound) throw new Error('Missing projected round');
    expect(sweepRound.bossKind).toBe('warden');
    expect(sweepRound.bossPhase).toBe(2);
    expect(sweepRound.wardenAegis).toBe(0);
    expect(sweepRound.warden).toEqual(sweepState);
    expect(sweepRound.warden).not.toBe(sweepState);
    const sweepBoss = sweepView.P[7];
    if (!sweepBoss) throw new Error('Missing sweep Warden');
    expect(sweepBoss.robot).toBe('warden');
    expect(sweepBoss.sphere).toBe(0);
    const projectedPlasma = sweepView.B.filter((shot) => shot.tech === 'plasma');
    expect(projectedPlasma.length).toBeGreaterThanOrEqual(5);
    for (const shot of projectedPlasma) {
      expect(shot.a).toBe(sweepBoss);
      expect(shot.device).toBe(true);
      expect(shot.weapon).toBe(0);
      expect(shot.rocket).toBe(false);
      expect(shot.wrist).toBe(false);
      expect(shot.n).toBeGreaterThan(0);
      expect(Number.isFinite(shot.x + shot.y + shot.u + shot.v + shot.l)).toBe(true);
    }
  });

  it('survives protocol validation, snapshot deltas and interpolation with Warden fields intact', () => {
    const { sweep, next } = wardenSnapshots();
    const decoded = clone(sweep);
    // Both runtime validators keep the opaque round object, including new fields.
    const protocol = readKernelSnapshot(decoded);
    expect(protocol).toEqual(decoded);
    expect(protocol?.round?.bossKind).toBe('warden');
    expect(protocol?.round?.warden).toMatchObject({ burst: 2, shot: 1 });
    expect(parseKernelSnapshotRaw(decoded)).toEqual(decoded);
    expect(parseKernelSnapshotRaw(decoded)?.fighters[7]?.bot).toBe('warden');

    const nextDecoded = clone(next);
    expect(nextDecoded.round?.warden?.delay).not.toBe(decoded.round?.warden?.delay);
    const delta = createSnapshotDelta(decoded, nextDecoded);
    expect(validateSnapshotDelta(clone(delta))).toEqual(delta);
    const restored = applySnapshotDelta(decoded, clone(delta));
    expect(restored).toEqual(nextDecoded);
    expect(readKernelSnapshot(restored)).toEqual(nextDecoded);
    expect(restored?.round?.warden).toEqual(nextDecoded.round?.warden);
    expect(restored?.round?.bossKind).toBe('warden');
    expect(restored?.fighters[7]?.bot).toBe('warden');

    const mid = interpolateSnapshots(decoded, nextDecoded, 0.5);
    expect(mid.round).toEqual(nextDecoded.round);
    expect(mid.round?.bossKind).toBe('warden');
    expect(mid.round?.warden?.shot).toBe(1);
    expect(mid.fighters[7]?.bot).toBe('warden');
    const view = projectRemoteSnapshot(clone(mid), { localSeat: 0, camera: CAMERA });
    expect(view.round?.warden).toEqual(nextDecoded.round?.warden);
    expect(view.P[7]?.robot).toBe('warden');
  });

  it('tolerates legacy and malformed round fields without leaking NaN into the view', () => {
    const { sweep } = wardenSnapshots();
    const legacy = clone(sweep);
    if (legacy.round) {
      delete (legacy.round as { bossKind?: unknown }).bossKind;
      delete (legacy.round as { wardenAegis?: unknown }).wardenAegis;
      delete (legacy.round as { warden?: unknown }).warden;
    }
    const legacyView = projectRemoteSnapshot(legacy, { localSeat: 0, camera: CAMERA });
    expect(legacyView.round).toMatchObject({ bossKind: 'boss', wardenAegis: 0, warden: null });
    expect(legacyView.P[7]?.robot).toBe('warden');
    expect(legacyView.P[7]?.sphere).toBe(0);

    const malformed = clone(sweep);
    const round = malformed.round as {
      bossKind: unknown;
      wardenAegis: unknown;
      warden: Record<string, unknown> | null;
    };
    round.bossKind = 'rogue-boss';
    round.wardenAegis = Number.POSITIVE_INFINITY;
    round.warden = { burst: -3, shot: 1.7, delay: Number.NaN, aimX: Number.POSITIVE_INFINITY, aimY: 'bad' };
    const view = projectRemoteSnapshot(malformed, { localSeat: 0, camera: CAMERA });
    expect(view.round?.bossKind).toBe('boss');
    expect(view.round?.wardenAegis).toBe(0);
    expect(view.round?.warden).toEqual({ burst: 0, shot: 1, delay: 0, aimX: 0, aimY: 0 });
    for (const value of Object.values(view.round?.warden ?? {})) expect(Number.isFinite(value)).toBe(true);
  });
});
