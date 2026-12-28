import { describe, expect, it } from 'vitest';
import {
  createMatchKernel,
  type KernelDeviceSnapshot,
  type KernelFighterSnapshot,
  type KernelProjectileSnapshot,
  type KernelSnapshot,
} from '../battle/kernel/match-kernel';
import {
  DEFAULT_INTERPOLATION_DELAY_MS,
  DEFAULT_MAX_FIGHTER_STEP,
  DEFAULT_MAX_INTERPOLATION_GAP_MS,
  InterpolationBuffer,
  interpolateSnapshots,
} from './interpolation';

function baseSnapshot(): KernelSnapshot {
  const kernel = createMatchKernel({
    seed: 0x51a7,
    matchId: 7,
    mode: 'duel',
    levelId: 'ridge',
    hero: 0,
    humans: [
      { index: 0, callsign: 'Alpha' },
      { index: 1, callsign: 'Bravo' },
    ],
  });
  kernel.step({});
  return kernel.snapshot();
}

const BASE = baseSnapshot();
const TEMPLATE: KernelFighterSnapshot = (() => {
  const first = BASE.fighters[0];
  if (!first) throw new Error('Expected a base fighter');
  return first;
})();

function fighter(index: number, patch: Partial<KernelFighterSnapshot> = {}): KernelFighterSnapshot {
  return { ...TEMPLATE, index, name: `P${index}`, x: index * 100, y: 500, ...patch };
}

function snapshot(patch: Partial<KernelSnapshot> = {}): KernelSnapshot {
  return {
    ...BASE,
    matchId: 7,
    tick: 10,
    elapsedSeconds: 10 / 180,
    phase: 1,
    finished: false,
    score: [0, 0],
    projectiles: [],
    devices: [],
    control: null,
    objective: null,
    round: null,
    trial: null,
    surge: null,
    ...patch,
  };
}

function pairWithFighter(
  olderPatch: Partial<KernelFighterSnapshot>,
  newerPatch: Partial<KernelFighterSnapshot>,
): [KernelSnapshot, KernelSnapshot] {
  const older = snapshot({
    tick: 10,
    elapsedSeconds: 10 / 180,
    fighters: [fighter(0, olderPatch)],
  });
  const newer = snapshot({
    tick: 11,
    elapsedSeconds: 11 / 180,
    fighters: [fighter(0, newerPatch)],
  });
  return [older, newer];
}

function projectile(patch: Partial<KernelProjectileSnapshot> = {}): KernelProjectileSnapshot {
  return {
    owner: 0,
    team: 0,
    weapon: 1,
    x: 100,
    y: 50,
    vx: 900,
    vy: -100,
    age: 0.1,
    remainingLife: 0.9,
    damage: 15,
    rocket: false,
    wrist: false,
    ...patch,
  };
}

function device(patch: Partial<KernelDeviceSnapshot> = {}): KernelDeviceSnapshot {
  return {
    owner: 0,
    team: 0,
    role: 0,
    x: 50,
    y: 60,
    power: 1,
    life: 8,
    hp: 140,
    wait: 0.5,
    angle: 0.1,
    ...patch,
  };
}

describe('interpolateSnapshots', () => {
  it('linearly blends fighter, projectile and device kinematics at a mid alpha', () => {
    const older = snapshot({
      tick: 10,
      elapsedSeconds: 10 / 180,
      fighters: [
        fighter(0, {
          x: 100,
          y: 200,
          vx: 10,
          vy: 20,
          angle: 0.2,
          facing: -1,
          hp: 100,
          shield: 80,
          reload: 5,
          ammo: Array.from({ length: 10 }, () => 30),
        }),
      ],
      projectiles: [projectile()],
      devices: [device()],
    });
    const newer = snapshot({
      tick: 12,
      elapsedSeconds: 12 / 180,
      fighters: [
        fighter(0, {
          x: 200,
          y: 300,
          vx: 30,
          vy: 40,
          angle: 0.4,
          facing: 1,
          hp: 40,
          shield: 20,
          reload: 2,
          ammo: Array.from({ length: 10 }, () => 7),
        }),
      ],
      projectiles: [
        projectile({
          x: 160,
          y: 44,
          vx: 920,
          vy: -110,
          age: 0.2,
          remainingLife: 0.8,
        }),
      ],
      devices: [
        device({
          x: 60,
          y: 64,
          power: 2,
          life: 7.9,
          hp: 120,
          wait: 0.2,
          angle: 0.3,
        }),
      ],
    });

    const mid = interpolateSnapshots(older, newer, 0.5);
    expect(mid).not.toBe(older);
    expect(mid).not.toBe(newer);
    const fighterView = mid.fighters[0];
    expect(fighterView).toMatchObject({
      x: 150,
      y: 250,
      vx: 20,
      vy: 30,
      facing: 1,
      hp: 40,
      shield: 20,
      reload: 2,
    });
    expect(fighterView?.angle).toBeCloseTo(0.3, 10);
    expect(fighterView?.ammo).toEqual(newer.fighters[0]?.ammo);
    expect(mid.projectiles[0]).toMatchObject({
      x: 130,
      y: 47,
      vx: 910,
      vy: -105,
      owner: 0,
      team: 0,
      weapon: 1,
      damage: 15,
    });
    expect(mid.projectiles[0]?.age).toBeCloseTo(0.15, 10);
    expect(mid.projectiles[0]?.remainingLife).toBeCloseTo(0.85, 10);
    expect(mid.devices[0]).toMatchObject({
      x: 55,
      y: 62,
      power: 2,
      life: 7.9,
      hp: 120,
      wait: 0.2,
    });
    expect(mid.devices[0]?.angle).toBeCloseTo(0.2, 10);

    expect(interpolateSnapshots(older, newer, 0)).toBe(older);
    expect(interpolateSnapshots(older, newer, 1)).toBe(newer);
    expect(interpolateSnapshots(older, newer, -3)).toBe(older);
    expect(interpolateSnapshots(older, newer, 3)).toBe(newer);
  });

  it('takes authoritative fields from the newer confirmed edge without blending them', () => {
    const older = snapshot({
      tick: 10,
      elapsedSeconds: 10 / 180,
      score: [1, 0],
      time: 55,
      phase: 1,
      fighters: [
        fighter(0, {
          x: 0,
          y: 400,
          hp: 100,
          shield: 80,
          energy: 60,
          ammo: Array.from({ length: 10 }, () => 30),
          reserve: Array.from({ length: 10 }, () => 90),
          reload: 5,
          deploy: 12,
          activeCooldown: [7, 8],
          statuses: [{ effect: 'burn', stacks: 2, remaining: 3 }],
          kills: 1,
          deaths: 0,
        }),
      ],
      control: {
        order: 1,
        rethink: 2,
        milestones: [10, 20],
        points: [],
      },
      objective: {
        mode: 'crystal',
        artifact: false,
        time: [1, 2],
        bases: [],
        crates: [],
        loot: [],
      },
      round: {
        siege: false,
        index: 1,
        rest: 2,
        waiting: false,
        difficulty: 1,
        revives: 2,
        bomb: null,
        alarm: 0,
        bossPhase: 1,
      },
      surge: { timer: 4, warning: false },
    });
    const newer = snapshot({
      tick: 11,
      elapsedSeconds: 11 / 180,
      score: [4, 2],
      time: 50,
      phase: 1,
      fighters: [
        fighter(0, {
          x: 100,
          y: 400,
          hp: 35,
          shield: 12,
          energy: 90,
          ammo: Array.from({ length: 10 }, () => 8),
          reserve: Array.from({ length: 10 }, () => 40),
          reload: 1.25,
          deploy: 3,
          activeCooldown: [1, 2],
          statuses: [{ effect: 'slow', stacks: 1, remaining: 1.5 }],
          kills: 3,
          deaths: 1,
        }),
      ],
      control: {
        order: 3,
        rethink: 4,
        milestones: [30, 40],
        points: [],
      },
      objective: {
        mode: 'artifact',
        artifact: true,
        time: [5, 6],
        bases: [],
        crates: [],
        loot: [],
      },
      round: {
        siege: true,
        index: 4,
        rest: 5,
        waiting: true,
        difficulty: 3,
        revives: 0,
        bomb: { x: 10, y: 20, time: 3 },
        alarm: 2,
        bossPhase: 2,
      },
      surge: { timer: 1, warning: true },
    });

    const mid = interpolateSnapshots(older, newer, 0.5);
    expect(mid.score).toEqual([4, 2]);
    expect(mid.score).not.toBe(newer.score);
    expect(mid.time).toBe(50);
    expect(mid.phase).toBe(1);
    expect(mid.fighters[0]).toMatchObject({
      x: 50,
      hp: 35,
      shield: 12,
      energy: 90,
      reload: 1.25,
      deploy: 3,
      activeCooldown: [1, 2],
      statuses: [{ effect: 'slow', stacks: 1, remaining: 1.5 }],
      kills: 3,
      deaths: 1,
    });
    expect(mid.fighters[0]?.ammo).toEqual(newer.fighters[0]?.ammo);
    expect(mid.fighters[0]?.reserve).toEqual(newer.fighters[0]?.reserve);
    expect(mid.control).toEqual(newer.control);
    expect(mid.control).toBe(newer.control);
    expect(mid.objective).toBe(newer.objective);
    expect(mid.round).toBe(newer.round);
    expect(mid.surge).toBe(newer.surge);
  });

  it('interpolates fighter and device angles by the shortest normalized arc', () => {
    const [older, newer] = pairWithFighter(
      { angle: Math.PI - 0.2, x: 100 },
      { angle: -Math.PI + 0.2, x: 100 },
    );
    const withDevices = {
      ...older,
      devices: [device({ angle: Math.PI - 0.2 })],
    };
    const newerWithDevices = {
      ...newer,
      devices: [device({ angle: -Math.PI + 0.2 })],
    };
    const mid = interpolateSnapshots(withDevices, newerWithDevices, 0.5);
    expect(Math.abs(mid.fighters[0]?.angle ?? 0)).toBeCloseTo(Math.PI, 10);
    expect(Math.abs(mid.devices[0]?.angle ?? 0)).toBeCloseTo(Math.PI, 10);

    const [plainOlder, plainNewer] = pairWithFighter({ angle: 0.2, x: 100 }, { angle: 0.8, x: 100 });
    expect(interpolateSnapshots(plainOlder, plainNewer, 0.5).fighters[0]?.angle).toBeCloseTo(0.5, 10);
  });

  it('snaps to the newer snapshot for matchId, roster, phase or finished mismatches', () => {
    const [baseOlder, baseNewer] = pairWithFighter({ x: 0 }, { x: 100 });
    expect(interpolateSnapshots(baseOlder, { ...baseNewer, matchId: 8 }, 0.5).fighters[0]?.x).toBe(100);

    const rosterChanged = {
      ...baseNewer,
      fighters: [fighter(0, { x: 100, hero: 1 })],
    };
    expect(interpolateSnapshots(baseOlder, rosterChanged, 0.5)).toBe(rosterChanged);

    const missingFighter = { ...baseNewer, fighters: [] };
    expect(interpolateSnapshots(baseOlder, missingFighter, 0.5)).toBe(missingFighter);

    const phaseChanged = { ...baseNewer, phase: 2 };
    expect(interpolateSnapshots(baseOlder, phaseChanged, 0.5)).toBe(phaseChanged);

    const finished = { ...baseNewer, finished: true };
    expect(interpolateSnapshots(baseOlder, finished, 0.5)).toBe(finished);
  });

  it('skips interpolation per fighter for death, out, respawn/spawn changes and teleports', () => {
    const older = snapshot({
      fighters: [
        fighter(0, { x: 0, y: 400 }),
        fighter(1, { x: 0, y: 400, hp: 100, dead: 0 }),
        fighter(2, { x: 0, y: 400, dead: 1 }),
        fighter(3, { x: 0, y: 400 }),
        fighter(4, { x: 0, y: 400, spawnIndex: 0 }),
        fighter(5, { x: 0, y: 400, invulnerable: 0 }),
      ],
    });
    const newer = snapshot({
      tick: 11,
      fighters: [
        fighter(0, { x: 100, y: 400 }),
        fighter(1, { x: 100, y: 400, hp: 20, dead: 2 }),
        fighter(2, { x: 100, y: 400, dead: 0 }),
        fighter(3, { x: 100, y: 400, out: true }),
        fighter(4, { x: 100, y: 400, spawnIndex: 2 }),
        fighter(5, { x: 100, y: 400, invulnerable: 2.009488 }),
      ],
    });
    const mid = interpolateSnapshots(older, newer, 0.5);
    expect(mid.fighters[0]?.x).toBe(50);
    expect(mid.fighters[1]).toBe(newer.fighters[1]);
    expect(mid.fighters[2]).toBe(newer.fighters[2]);
    expect(mid.fighters[3]).toBe(newer.fighters[3]);
    expect(mid.fighters[4]).toBe(newer.fighters[4]);
    expect(mid.fighters[5]).toBe(newer.fighters[5]);

    const [teleportOlder, teleportNewer] = pairWithFighter(
      { x: 0, y: 400 },
      { x: DEFAULT_MAX_FIGHTER_STEP + 1, y: 400 },
    );
    expect(interpolateSnapshots(teleportOlder, teleportNewer, 0.5)).toBe(teleportNewer);
  });

  it('does not mix projectiles or devices with broken identity, lifetime or position continuity', () => {
    const older = snapshot({
      projectiles: [
        projectile({ x: 100, remainingLife: 0.4 }),
        projectile({ owner: 1, x: 100, remainingLife: 0.4 }),
      ],
      devices: [device({ life: 4, angle: 0.2 })],
    });
    const newer = snapshot({
      tick: 11,
      projectiles: [
        projectile({ x: 160, remainingLife: 0.3 }),
        projectile({ owner: 1, x: 2000, remainingLife: 0.3 }),
        projectile({ owner: 0, weapon: 2, x: 50, remainingLife: 0.9 }),
      ],
      devices: [device({ life: 3.9, angle: 2 }), device({ owner: 1, x: 40, life: 8 })],
    });
    const mid = interpolateSnapshots(older, newer, 0.5);
    expect(mid.projectiles[0]?.x).toBe(130);
    expect(mid.projectiles[1]).toBe(newer.projectiles[1]);
    expect(mid.projectiles[2]).toBe(newer.projectiles[2]);
    expect(mid.devices[0]).toMatchObject({ x: 50, y: 60, angle: 1.1, life: 3.9 });
    expect(mid.devices[1]).toBe(newer.devices[1]);

    const redeployed = snapshot({
      tick: 11,
      devices: [device({ life: 8, angle: 2 })],
    });
    const beforeRedeploy = snapshot({ devices: [device({ life: 4, angle: 0.2 })] });
    expect(interpolateSnapshots(beforeRedeploy, redeployed, 0.5)).toBe(redeployed);
  });

  it('prefers the matching older projectile when the array order shifted', () => {
    const older = snapshot({
      projectiles: [
        projectile({ x: 100, age: 0.5, remainingLife: 0.1 }),
        projectile({ x: 200, age: 0.1, remainingLife: 0.6 }),
      ],
    });
    const newer = snapshot({
      tick: 14,
      elapsedSeconds: 14 / 180,
      projectiles: [
        projectile({ x: 280, age: 0.2, remainingLife: 0.5 }),
        projectile({ x: 300, age: 0.1, remainingLife: 0.1 }),
      ],
    });
    const mid = interpolateSnapshots(older, newer, 0.5);
    expect(mid.projectiles[0]?.x).toBe(240);
    expect(mid.projectiles[0]?.age).toBeCloseTo(0.15, 10);
    expect(mid.projectiles[1]).toBe(newer.projectiles[1]);
  });
});

describe('InterpolationBuffer', () => {
  it('has a default 100ms delay and clamps samples to confirmed edges', () => {
    const buffer = new InterpolationBuffer();
    expect(buffer.delayMs).toBe(DEFAULT_INTERPOLATION_DELAY_MS);
    expect(buffer.maxGapMs).toBe(DEFAULT_MAX_INTERPOLATION_GAP_MS);
    expect(buffer.sample()).toBeNull();
    expect(buffer.sampleNow()).toBeNull();

    const older = snapshot({ tick: 10, fighters: [fighter(0, { x: 0 })] });
    const newer = snapshot({ tick: 11, fighters: [fighter(0, { x: 100 })] });
    expect(buffer.push(older, 0)).toBe(true);
    expect(buffer.push(newer, 100)).toBe(true);
    expect(buffer.size).toBe(2);
    expect(buffer.latest).toBe(newer);

    expect(buffer.sample(-50)).toBe(older);
    expect(buffer.sample(0)).toBe(older);
    expect(buffer.sample(25)?.fighters[0]?.x).toBe(25);
    expect(buffer.sample(50)?.fighters[0]?.x).toBe(50);
    expect(buffer.sample(75)?.fighters[0]?.x).toBe(75);
    expect(buffer.sample(100)).toBe(newer);
    expect(buffer.sample(500)).toBe(newer);
  });

  it('applies the configured render delay against the presentation clock', () => {
    const buffer = new InterpolationBuffer({ delayMs: 50 });
    const older = snapshot({ tick: 10, fighters: [fighter(0, { x: 0 })] });
    const newer = snapshot({ tick: 11, fighters: [fighter(0, { x: 100 })] });
    buffer.push(older, 0);
    buffer.push(newer, 100);

    buffer.advance(100);
    expect(buffer.clockMs).toBe(100);
    expect(buffer.sampleNow()?.fighters[0]?.x).toBe(50);
    buffer.advance(20);
    expect(buffer.sampleNow()?.fighters[0]?.x).toBe(70);
    buffer.advance(100);
    expect(buffer.sampleNow()).toBe(newer);
    buffer.advance(-50);
    buffer.advance(Number.NaN);
    expect(buffer.clockMs).toBe(220);
  });

  it('keeps one confirmed snapshot unchanged regardless of elapsed clock time', () => {
    const buffer = new InterpolationBuffer();
    const only = snapshot({ tick: 10, fighters: [fighter(0, { x: 20 })] });
    buffer.push(only);
    buffer.advance(500);
    expect(buffer.size).toBe(1);
    expect(buffer.sampleNow()).toBe(only);
  });

  it('keeps enough history to sample an older bracketing pair', () => {
    const buffer = new InterpolationBuffer({ delayMs: 100 });
    const first = snapshot({ tick: 10, fighters: [fighter(0, { x: 0 })] });
    const second = snapshot({ tick: 11, fighters: [fighter(0, { x: 50 })] });
    const third = snapshot({ tick: 12, fighters: [fighter(0, { x: 100 })] });
    buffer.push(first, 0);
    buffer.push(second, 50);
    buffer.push(third, 100);
    buffer.advance(125);
    expect(buffer.sampleNow()?.fighters[0]?.x).toBe(25);
  });

  it('coalesces equal receipt times to the latest snapshot and ignores stale input', () => {
    const buffer = new InterpolationBuffer();
    const first = snapshot({ tick: 10, fighters: [fighter(0, { x: 0 })] });
    const second = snapshot({ tick: 11, fighters: [fighter(0, { x: 100 })] });
    expect(buffer.push(first, 0)).toBe(true);
    expect(buffer.push(second, 0)).toBe(true);
    expect(buffer.size).toBe(1);
    expect(buffer.latest).toBe(second);
    expect(buffer.sample(-100)).toBe(second);
    expect(buffer.sample(0)).toBe(second);

    expect(buffer.push(snapshot({ tick: 9, fighters: [fighter(0, { x: 9 })] }), 10)).toBe(false);
    expect(buffer.push(snapshot({ tick: 11, fighters: [fighter(0, { x: 11 })] }), 20)).toBe(false);
    expect(buffer.push(snapshot({ tick: 12, fighters: [fighter(0, { x: 12 })] }), -1)).toBe(false);
    expect(buffer.size).toBe(1);
    expect(buffer.latest).toBe(second);
  });

  it('snaps across large receipt gaps and incompatible rosters without blending', () => {
    const buffer = new InterpolationBuffer();
    const first = snapshot({ tick: 10, fighters: [fighter(0, { x: 0 })] });
    const late = snapshot({ tick: 11, fighters: [fighter(0, { x: 100 })] });
    buffer.push(first, 0);
    buffer.push(late, DEFAULT_MAX_INTERPOLATION_GAP_MS + 50);
    expect(buffer.sample(100)).toBe(late);

    buffer.clear();
    const beforeRoster = snapshot({ tick: 10, fighters: [fighter(0, { x: 0 }), fighter(1, { x: 0 })] });
    const roster = snapshot({
      tick: 11,
      fighters: [fighter(0, { x: 100 }), fighter(1, { x: 100, hero: 1 })],
    });
    const afterRoster = snapshot({
      tick: 12,
      fighters: [fighter(0, { x: 200 }), fighter(1, { x: 200, hero: 1 })],
    });
    buffer.push(beforeRoster, 0);
    buffer.push(roster, 100);
    expect(buffer.sample(50)).toBe(roster);
    buffer.push(afterRoster, 200);
    expect(buffer.sample(150)?.fighters[0]?.x).toBe(150);
  });

  it('resets history for a new match, clears explicitly, and supports an injected clock', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(snapshot({ tick: 10, matchId: 1, fighters: [fighter(0, { x: 0 })] }), 0);
    buffer.push(snapshot({ tick: 11, matchId: 1, fighters: [fighter(0, { x: 100 })] }), 100);
    const nextMatch = snapshot({ tick: 1, matchId: 2, fighters: [fighter(0, { x: 500 })] });
    expect(buffer.push(nextMatch, 110)).toBe(true);
    expect(buffer.size).toBe(1);
    expect(buffer.latest).toBe(nextMatch);
    expect(buffer.sample(50)).toBe(nextMatch);
    buffer.clear();
    expect(buffer.size).toBe(0);
    expect(buffer.latest).toBeNull();
    expect(buffer.sample()).toBeNull();

    let now = 1000;
    const clocked = new InterpolationBuffer({ nowMs: () => now, delayMs: 100 });
    const clockOlder = snapshot({ tick: 10, fighters: [fighter(0, { x: 0 })] });
    const clockNewer = snapshot({ tick: 11, fighters: [fighter(0, { x: 100 })] });
    clocked.push(clockOlder);
    now = 1100;
    clocked.push(clockNewer);
    now = 1150;
    expect(clocked.clockMs).toBe(1150);
    expect(clocked.sampleNow()?.fighters[0]?.x).toBe(50);
    clocked.advance(500);
    expect(clocked.clockMs).toBe(1150);
  });
});
