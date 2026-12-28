import { describe, expect, it } from 'vitest';
import { getLevel } from '../arena/config';
import { model, rack } from '../arsenal/arsenal';
import { KERNEL_STEP_SECONDS, createMatchKernel, type KernelSnapshot } from '../battle/kernel/match-kernel';
import { weaponItem } from '../roster/cast';
import {
  RemoteCamera,
  createStandbyRemoteView,
  projectRemoteSnapshot,
  type RemoteSnapshotOptions,
} from './remote-view';

const STEP = KERNEL_STEP_SECONDS;
const LEVEL = getLevel('ridge');
const CAMERA = { X: 12, Y: 34, zoom: 2 } as const;

function dominationSnapshot(): KernelSnapshot {
  const kernel = createMatchKernel({
    seed: 0x51a7,
    matchId: 42,
    mode: 'domination',
    levelId: 'ridge',
    hero: 1,
    humans: [
      { index: 0, callsign: 'Alpha' },
      { index: 1, callsign: 'Bravo' },
    ],
  });
  for (let tick = 0; tick < 120; tick += 1) {
    kernel.step({
      0: {
        move: tick < 70 ? 1 : -1,
        aimX: 1500 + Math.sin(tick / 11) * 220,
        aimY: 690 + Math.cos(tick / 13) * 30,
        fire: true,
        deploy: tick === 2 || tick === 80,
        jump: tick === 15,
        jet: tick >= 15 && tick < 21,
        up: tick >= 15 && tick < 21,
        reload: tick % 37 === 0,
        wrist: tick % 29 === 0,
        order: tick === 40 ? 1 : 0,
        spawnChoice: tick === 30 ? 1 : undefined,
      },
      1: {
        move: -1,
        aimX: 3200,
        aimY: 700,
        fire: true,
        deploy: tick === 3 || tick === 81,
        swap: tick === 50 ? 2 : false,
      },
    });
  }
  return kernel.snapshot();
}

function crystalSnapshot(): KernelSnapshot {
  const kernel = createMatchKernel({ seed: 7, matchId: 8, mode: 'crystal', hero: 2 });
  for (let tick = 0; tick < 45; tick += 1) {
    kernel.step({
      0: { move: tick < 25 ? 1 : -1, aimX: 1500, aimY: 700, fire: tick % 4 === 0 },
    });
  }
  return kernel.snapshot();
}

function survivalSnapshot(): KernelSnapshot {
  const kernel = createMatchKernel({
    seed: 11,
    matchId: 9,
    mode: 'survival',
    hero: 3,
    humans: [{ index: 0 }, { index: 1 }, { index: 2 }, { index: 3 }],
  });
  for (let tick = 0; tick < 40; tick += 1) {
    kernel.step({
      0: { move: 1, aimX: 1500, aimY: 700, fire: true },
      1: { aimX: 3000, aimY: 700, fire: tick % 5 === 0 },
    });
  }
  return kernel.snapshot();
}

function surgeSnapshot(): KernelSnapshot {
  const kernel = createMatchKernel({
    seed: 5,
    matchId: 10,
    mode: 'team',
    modifiers: { surge: { interval: 3, warning: 1, damage: 4, push: 40 } },
  });
  for (let tick = 0; tick < 30; tick += 1) kernel.step({ 0: { move: 1 } });
  return kernel.snapshot();
}

function trialSnapshot(): KernelSnapshot {
  const kernel = createMatchKernel({
    seed: 13,
    matchId: 11,
    mode: 'domination',
    course: { best: [1200, 2400] },
  });
  for (let tick = 0; tick < 20; tick += 1) {
    kernel.step({ 0: { move: 1, aimX: 1500, aimY: 700 } });
  }
  return kernel.snapshot();
}

describe('projectRemoteSnapshot', () => {
  it('projects all fighters, score, control, projectiles, devices and weapon visuals from a seeded kernel', () => {
    const snapshot = dominationSnapshot();
    expect(snapshot.mode).toBe('domination');
    expect(snapshot.control).not.toBeNull();
    expect(snapshot.projectiles.length).toBeGreaterThan(0);
    expect(snapshot.devices.length).toBeGreaterThan(0);

    const view = projectRemoteSnapshot(snapshot, { localSeat: 1, camera: CAMERA });
    expect(view.P).toHaveLength(snapshot.fighters.length);
    expect(view.p).toBe(view.P[1]);
    expect(view.p.i).toBe(1);

    for (const [position, source] of snapshot.fighters.entries()) {
      const fighter = view.P[position];
      if (!fighter) throw new Error(`Missing view fighter ${position}`);
      expect(fighter.i).toBe(source.index);
      expect(fighter.name).toBe(source.name);
      expect(fighter.r).toBe(source.team);
      expect(fighter.h).toBe(source.hero);
      const expectedRole = source.role >= 0 && source.role <= 4 ? source.role : 0;
      expect(fighter.role).toBe(expectedRole);
      expect(fighter.x).toBe(source.x);
      expect(fighter.y).toBe(source.y);
      expect(fighter.u).toBe(source.vx);
      expect(fighter.v).toBe(source.vy);
      expect(fighter.du).toBe(source.vx);
      expect(fighter.dv).toBe(source.vy);
      expect(fighter.face).toBe(source.facing);
      expect(fighter.ang).toBe(source.angle);
      expect(fighter.hp).toBe(source.hp);
      expect(fighter.max).toBe(source.maxHp);
      expect(fighter.shield).toBe(source.shield);
      expect(fighter.shieldCap).toBe(source.shieldCap);
      expect(fighter.e).toBe(source.energy);
      expect(fighter.gun).toBe(source.gun);
      expect(fighter.ammo).toEqual(source.ammo);
      expect(fighter.reserve).toEqual(source.reserve);
      expect(fighter.ammo).not.toBe(source.ammo);
      expect(fighter.reserve).not.toBe(source.reserve);
      expect(fighter.reload).toBe(source.reload);
      expect(fighter.wait).toBe(source.wait);
      expect(fighter.switchTime).toBe(source.switchTime);
      expect(fighter.deploy).toBe(source.deploy);
      expect(fighter.rocket).toBe(source.rocket);
      expect(fighter.activeCD).toEqual([source.activeCooldown[0], source.activeCooldown[1]]);
      expect(fighter.dead).toBe(source.dead);
      expect(fighter.out).toBe(source.out);
      expect(fighter.inv).toBe(source.invulnerable);
      expect(fighter.ground).toBe(source.ground);
      expect(fighter.jet).toBe(source.jet);
      expect(fighter.second).toBe(source.second);
      expect(fighter.crouch).toBe(source.crouch);
      expect(fighter.wall).toBe(source.wall);
      expect(fighter.dash).toBe(source.dash);
      expect(fighter.stun).toBe(source.stun);
      expect(fighter.jam).toBe(source.jam);
      expect(fighter.shieldBroken).toBe(source.shieldBroken);
      expect(fighter.spawnIndex).toBe(source.spawnIndex);
      expect(fighter.kills).toBe(source.kills);
      expect(fighter.deaths).toBe(source.deaths);
      expect(fighter.damage).toBe(source.damage);
      expect(fighter.assists).toBe(source.assists);
      expect(fighter.captures).toBe(source.captures);
      expect(fighter.level).toBe(LEVEL);
      if (source.bot === null) expect(fighter.robot).toBeUndefined();
      else expect(fighter.robot).toBe(source.bot);

      // Deterministic visual approximations: safe rack/weapon indices for the studio and HUD.
      expect(fighter.models).toHaveLength(10);
      expect(fighter.wristId).toBeGreaterThanOrEqual(0);
      expect(fighter.wristId).toBeLessThanOrEqual(4);
      expect(fighter.deviceId).toBeGreaterThanOrEqual(0);
      expect(fighter.deviceId).toBeLessThanOrEqual(4);
      expect(() => model(fighter, fighter.gun)).not.toThrow();
      const slots = rack(fighter);
      expect(slots.length).toBeGreaterThanOrEqual(3);
      for (const family of slots) {
        expect(weaponItem(family, model(fighter, family))).toBeDefined();
      }
      for (const effect of Object.values(fighter.effects)) expect(Array.isArray(effect)).toBe(true);
      for (const status of source.statuses) {
        const stacks = fighter.effects[status.effect];
        expect(stacks).toHaveLength(status.stacks);
        expect(stacks.at(-1)?.time).toBe(status.remaining);
      }
    }

    expect(view.score).toEqual(snapshot.score);
    expect(view.score).not.toBe(snapshot.score);
    expect(view.t).toBe(snapshot.time);
    expect(view.mode).toBe(snapshot.phase);
    expect(view.gameType).toBe(snapshot.mode);
    expect(view.level).toBe(LEVEL);
    expect(view.id).toBe(snapshot.matchId);
    expect(view.modeSeconds).toBe(snapshot.timeLimit);
    expect(view.modeLimit).toBe(snapshot.scoreLimit);
    expect({ X: view.X, Y: view.Y, zoom: view.zoom }).toEqual(CAMERA);
    expect(view.kills).toBe(view.p.kills);
    expect(view.deaths).toBe(view.p.deaths);
    expect(view.damage).toBe(view.p.damage);
    expect(view.captures).toBe(view.p.captures);
    expect(view.F).toEqual([]);
    expect(view.events).toEqual([]);
    expect(view.feed).toEqual([]);

    const control = snapshot.control;
    const projectedControl = view.control;
    if (!control || !projectedControl) throw new Error('Expected domination control');
    expect(projectedControl.level).toBe(view.level);
    expect(projectedControl.order).toBe(control.order);
    expect(projectedControl.rethink).toBe(control.rethink);
    expect(projectedControl.milestones).toEqual([control.milestones[0], control.milestones[1]]);
    expect(projectedControl.milestones).not.toBe(control.milestones);
    expect(projectedControl.points).toHaveLength(control.points.length);
    for (const [index, point] of control.points.entries()) {
      const projected = projectedControl.points[index];
      if (!projected) throw new Error(`Missing projected point ${index}`);
      expect(projected).toMatchObject({
        id: point.id,
        x: point.x,
        y: point.y,
        slope: point.slope,
        radius: point.radius,
        rate: point.rate,
        owner: point.owner,
        taking: point.taking,
        progress: point.progress,
        contested: point.contested,
        pulse: point.pulse,
        credit: point.credit,
      });
      expect(projected.occupied).toEqual([point.occupied[0], point.occupied[1]]);
      expect(projected.occupied).not.toBe(point.occupied);
      expect(projected).not.toBe(point);
    }

    expect(view.B).toHaveLength(snapshot.projectiles.length);
    for (const [index, shot] of snapshot.projectiles.entries()) {
      const projectile = view.B[index];
      if (!projectile) throw new Error(`Missing projectile ${index}`);
      const owner = view.P.find((fighter) => fighter.i === shot.owner);
      expect(projectile.a).toBe(owner);
      expect(projectile.x).toBe(shot.x);
      expect(projectile.y).toBe(shot.y);
      expect(projectile.u).toBe(shot.vx);
      expect(projectile.v).toBe(shot.vy);
      expect(projectile.age).toBe(shot.age);
      expect(projectile.l).toBe(shot.remainingLife);
      expect(projectile.n).toBe(shot.damage);
      expect(projectile.weapon).toBe(shot.weapon);
      expect(projectile.rocket).toBe(shot.rocket);
      expect(projectile.wrist).toBe(shot.wrist);
      expect(projectile).not.toBe(shot);
    }

    expect(view.devices).toHaveLength(snapshot.devices.length);
    for (const [index, device] of snapshot.devices.entries()) {
      const projected = view.devices[index];
      if (!projected) throw new Error(`Missing device ${index}`);
      expect(projected).toEqual({
        owner: device.owner,
        team: device.team,
        role: device.role,
        x: device.x,
        y: device.y,
        power: device.power,
        domeLevel: 0,
        life: device.life,
        hp: device.hp,
        wait: device.wait,
        angle: device.angle,
      });
      expect(projected).not.toBe(device);
    }

    expect(view.objective).toBeNull();
    expect(view.round).toBeNull();
    expect(view.trial).toBeNull();
    expect(view.surge).toBeUndefined();
    expect(view.P[0]).not.toBe(snapshot.fighters[0]);
  });

  it('defaults to seat 0, falls back to seat 0 for an unknown seat, and does not need fighter context', () => {
    const snapshot = dominationSnapshot();
    const defaultView = projectRemoteSnapshot(snapshot, { camera: CAMERA });
    expect(defaultView.p.i).toBe(0);
    const unknownSeat = projectRemoteSnapshot(snapshot, { localSeat: 77, camera: CAMERA });
    expect(unknownSeat.p.i).toBe(0);
    expect(unknownSeat.p.x).toBe(unknownSeat.P[0]?.x);
  });

  it('copies survivor round, objective, loot carrier links, trial and surge state', () => {
    const crystal = crystalSnapshot();
    const crystalView = projectRemoteSnapshot(crystal, { localSeat: 0, camera: CAMERA });
    const crystalObjective = crystal.objective;
    const projectedObjective = crystalView.objective;
    if (!crystalObjective || !projectedObjective) throw new Error('Expected crystal objective');
    expect(projectedObjective.mode).toBe(crystalObjective.mode);
    expect(projectedObjective.artifact).toBe(crystalObjective.artifact);
    expect(projectedObjective.time).toEqual([crystalObjective.time[0], crystalObjective.time[1]]);
    expect(projectedObjective.time).not.toBe(crystalObjective.time);
    expect(projectedObjective.bases).toEqual(
      crystalObjective.bases.map((base) => ({
        x: base.x,
        y: base.y,
        r: base.team,
        guarded: base.guarded,
      })),
    );
    expect(projectedObjective.crates).toEqual(
      crystalObjective.crates.map((crate) => ({
        x: crate.x,
        y: crate.y,
        value: crate.value,
        ready: crate.ready,
        hp: crate.hp,
        max: crate.max,
      })),
    );
    expect(projectedObjective.crates).not.toBe(crystalObjective.crates);
    expect(projectedObjective.loot).toHaveLength(crystalObjective.loot.length);
    expect(projectedObjective.marks).toEqual(
      crystalObjective.mark ? [{ x: crystalObjective.mark.x, y: crystalObjective.mark.y }] : [],
    );

    // Build a detached carrier case from a real crystal snapshot to exercise index -> Fighter links.
    const lootBase = crystalObjective.loot[0] ?? {
      value: 10,
      x: 1800,
      y: 700,
      carrier: null,
      remaining: 8,
      used: false,
    };
    const withCarrier: KernelSnapshot = {
      ...crystal,
      objective: {
        ...crystalObjective,
        mark: { x: 1777, y: 611 },
        carryClock: 4.5,
        guardClock: 2.5,
        loot: [
          {
            value: lootBase.value,
            owner: 1,
            carrier: 1,
            remaining: null,
            used: false,
          },
        ],
      },
    };
    const carriedView = projectRemoteSnapshot(withCarrier, { localSeat: 0, camera: CAMERA });
    const carriedLoot = carriedView.objective?.loot[0];
    const carrier = carriedView.P.find((fighter) => fighter.i === 1);
    if (!carriedLoot || !carrier) throw new Error('Expected carried loot and carrier');
    expect(carriedLoot.carrier).toBe(carrier);
    expect(carrier.cargo).toBe(carriedLoot);
    expect(carriedLoot.owner).toBe(1);
    expect(carriedLoot.remaining).toBeNull();
    expect(carriedLoot.used).toBe(false);
    expect(carriedView.objective?.marks).toEqual([{ x: 1777, y: 611 }]);
    expect(carriedView.objective?.mark).toEqual({ x: 1777, y: 611 });
    expect(carriedView.objective?.carryClock).toBe(4.5);
    expect(carriedView.objective?.guardClock).toBe(2.5);

    const survival = survivalSnapshot();
    const survivalView = projectRemoteSnapshot(survival, { localSeat: 0, camera: CAMERA });
    const round = survival.round;
    const projectedRound = survivalView.round;
    if (!round || !projectedRound) throw new Error('Expected survival round');
    expect(projectedRound).toMatchObject({
      siege: round.siege,
      index: round.index,
      rest: round.rest,
      waiting: round.waiting,
      difficulty: round.difficulty,
      revives: round.revives,
      alarm: round.alarm,
      bossPhase: round.bossPhase,
    });
    expect(projectedRound).not.toBe(round);
    expect(projectedRound.bomb).toEqual(round.bomb ? { ...round.bomb } : null);
    if (round.bomb) expect(projectedRound.bomb).not.toBe(round.bomb);
    expect(survivalView.control).toBeNull();
    expect(survivalView.trial).toBeNull();
    expect(survivalView.surge).toBeUndefined();

    const surge = surgeSnapshot();
    const surgeView = projectRemoteSnapshot(surge, { localSeat: 0, camera: CAMERA });
    const surgeState = surge.surge;
    const projectedSurge = surgeView.surge;
    if (!surgeState || !projectedSurge) throw new Error('Expected active surge');
    expect(projectedSurge).toEqual({ timer: surgeState.timer, warning: surgeState.warning });
    expect(projectedSurge).not.toBe(surgeState);

    const trial = trialSnapshot();
    const trialView = projectRemoteSnapshot(trial, { localSeat: 0, camera: CAMERA });
    const trialRun = trial.trial;
    const projectedTrial = trialView.trial;
    if (!trialRun || !projectedTrial) throw new Error('Expected trial run');
    expect(projectedTrial).toMatchObject({
      started: trialRun.started,
      finished: trialRun.finished,
      elapsed: trialRun.elapsed,
      delta: trialRun.delta,
    });
    expect(projectedTrial).not.toBe(trialRun);
    expect(projectedTrial.splits).toEqual(trialRun.splits);
    expect(projectedTrial.splits).not.toBe(trialRun.splits);
    expect(projectedTrial.best).toEqual(trialRun.best);
    expect(projectedTrial.best).not.toBe(trialRun.best);
    expect(trialView.control).not.toBeNull();
  });

  it('maps status snapshots into effect stacks, honours marks, and stays detached from input mutation', () => {
    const snapshot = crystalSnapshot();
    const mutable = structuredClone(snapshot) as unknown as {
      score: number[];
      time: number;
      fighters: Array<{
        x: number;
        ammo: number[];
        reserve: number[];
        statuses: Array<{ effect: 'burn' | 'defense'; stacks: number; remaining: number }>;
      }>;
      projectiles: Array<{ x: number }>;
      devices: Array<{ x: number }>;
      objective: { mark?: { x: number; y: number }; bases: Array<{ x: number }> } | null;
    };
    const first = mutable.fighters[0];
    if (!first) throw new Error('Expected first fighter');
    first.statuses = [
      { effect: 'burn', stacks: 3, remaining: 4.5 },
      { effect: 'defense', stacks: 2, remaining: 2.25 },
    ];
    if (mutable.objective) mutable.objective.mark = { x: 888, y: 777 };

    const view = projectRemoteSnapshot(mutable as unknown as KernelSnapshot, { camera: CAMERA });
    const fighter = view.P[0];
    if (!fighter) throw new Error('Expected projected fighter');
    expect(fighter.effects.burn).toHaveLength(3);
    expect(fighter.effects.burn.every((stack) => stack.by === fighter && stack.time === 4.5)).toBe(true);
    expect(fighter.effects.defense).toHaveLength(2);
    expect(fighter.effects.defense.every((stack) => stack.time === 2.25)).toBe(true);
    expect(fighter.effects.might).toEqual([]);
    expect(fighter.effects.burn).not.toBe(view.P[1]?.effects.burn);
    expect(view.objective?.marks).toEqual([{ x: 888, y: 777 }]);
    expect(view.objective?.mark).toEqual({ x: 888, y: 777 });

    const originalScore = view.score[0];
    const originalX = fighter.x;
    const originalAmmo = fighter.ammo[0];
    const originalBases = view.objective?.bases[0]?.x;
    const originalShotX = view.B[0]?.x;
    const originalDeviceX = view.devices[0]?.x;
    mutable.score[0] = (mutable.score[0] ?? 0) + 999;
    mutable.time = -999;
    first.x = 123_456;
    first.ammo[0] = -123;
    first.reserve[0] = -456;
    first.statuses[0] = { effect: 'burn', stacks: 1, remaining: 0 };
    if (mutable.projectiles[0]) mutable.projectiles[0].x = -777;
    if (mutable.devices[0]) mutable.devices[0].x = -888;
    if (mutable.objective?.bases[0]) mutable.objective.bases[0].x = -555;

    expect(view.score[0]).toBe(originalScore);
    expect(view.t).toBe(snapshot.time);
    expect(fighter.x).toBe(originalX);
    expect(fighter.ammo[0]).toBe(originalAmmo);
    expect(fighter.effects.burn).toHaveLength(3);
    expect(fighter.effects.burn[0]?.time).toBe(4.5);
    expect(view.objective?.bases[0]?.x).toBe(originalBases);
    if (view.B[0]) expect(view.B[0].x).toBe(originalShotX);
    if (view.devices[0]) expect(view.devices[0].x).toBe(originalDeviceX);
  });

  it('omits transient combat feedback safely and keeps every critical number finite', () => {
    const view = projectRemoteSnapshot(dominationSnapshot(), { localSeat: 0, camera: CAMERA });
    expect(view.F).toEqual([]);
    expect(view.events).toEqual([]);
    expect(view.feed).toEqual([]);
    expect(view.shake).toBe(0);
    expect(view.hurt).toBe(0);
    expect(view.mark).toBe(0);
    expect(view.killMark).toBe(0);
    const numericKeys = [
      'x',
      'y',
      'u',
      'v',
      'face',
      'ang',
      'hp',
      'max',
      'shield',
      'shieldCap',
      'e',
      'gun',
      'reload',
      'wait',
      'switchTime',
      'deploy',
      'rocket',
      'dead',
      'inv',
      'crouch',
      'dash',
      'stun',
      'jam',
      'run',
      'recoil',
    ] as const;
    for (const fighter of view.P) {
      for (const key of numericKeys) expect(Number.isFinite(fighter[key])).toBe(true);
      for (const value of [...fighter.ammo, ...fighter.reserve, ...fighter.activeCD]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      for (const key of Object.keys(fighter) as Array<keyof typeof fighter>) {
        expect(fighter[key]).not.toBeUndefined();
      }
    }
    for (const value of view.score) expect(Number.isFinite(value)).toBe(true);
    for (const key of ['X', 'Y', 'zoom', 't', 'mode', 'id', 'modeSeconds', 'modeLimit'] as const) {
      expect(Number.isFinite(view[key])).toBe(true);
    }
  });
});

describe('RemoteCamera and remote camera resolution', () => {
  it('starts finite, snaps to frame a fighter and follows target movement without NaN', () => {
    const camera = new RemoteCamera();
    expect([camera.X, camera.Y, camera.zoom].every(Number.isFinite)).toBe(true);
    expect(camera.zoom).toBeGreaterThan(0);

    const target = { x: 1000, y: 820, vy: 0, h: 0, level: LEVEL };
    camera.snapTo(target);
    expect([camera.X, camera.Y, camera.zoom].every(Number.isFinite)).toBe(true);
    expect(camera.X).toBeLessThanOrEqual(target.x);
    expect(camera.X + 1280 / camera.zoom).toBeGreaterThanOrEqual(target.x);
    expect(camera.Y).toBeLessThanOrEqual(target.y);
    expect(camera.Y + 720 / camera.zoom).toBeGreaterThanOrEqual(target.y);

    const startX = camera.X;
    const startY = camera.Y;
    let previous = { X: camera.X, Y: camera.Y, zoom: camera.zoom };
    for (let tick = 0; tick < 90; tick += 1) {
      camera.follow(
        {
          x: 1300 + tick * 3,
          y: 760 - Math.min(40, tick * 0.5),
          vy: tick < 45 ? -140 : 0,
          h: 1,
          level: LEVEL,
        },
        STEP,
        { mx: 880, my: 220, zoom: 2.4 },
      );
      expect([camera.X, camera.Y, camera.zoom].every(Number.isFinite)).toBe(true);
      expect(camera.zoom).toBeGreaterThan(0);
      previous = { X: camera.X, Y: camera.Y, zoom: camera.zoom };
    }
    expect(previous.X).toBeGreaterThan(startX);
    expect(previous.Y).not.toBe(startY);

    camera.follow({ x: Number.NaN, y: 0 }, STEP);
    camera.follow(target, Number.NaN);
    expect([camera.X, camera.Y, camera.zoom].every(Number.isFinite)).toBe(true);
    camera.snapTo({ x: Number.POSITIVE_INFINITY, y: 0 });
    expect([camera.X, camera.Y, camera.zoom].every(Number.isFinite)).toBe(true);
  });

  it('uses an explicit camera, then previousView camera, and otherwise frames the local fighter', () => {
    const snapshot = dominationSnapshot();
    const explicit = projectRemoteSnapshot(snapshot, {
      localSeat: 1,
      camera: { X: 100, Y: 200, zoom: 1.5 },
      previousView: { X: 900, Y: 900, zoom: 2.5 },
    });
    expect({ X: explicit.X, Y: explicit.Y, zoom: explicit.zoom }).toEqual({ X: 100, Y: 200, zoom: 1.5 });
    expect(explicit.p.i).toBe(1);

    const previous = projectRemoteSnapshot(snapshot, {
      localSeat: 1,
      camera: { X: Number.NaN, Y: 0, zoom: 1 },
      previousView: explicit,
    });
    expect({ X: previous.X, Y: previous.Y, zoom: previous.zoom }).toEqual({
      X: explicit.X,
      Y: explicit.Y,
      zoom: explicit.zoom,
    });

    const framed = projectRemoteSnapshot(snapshot, { localSeat: 1 });
    expect([framed.X, framed.Y, framed.zoom].every(Number.isFinite)).toBe(true);
    expect(framed.zoom).toBeGreaterThan(0);
    const local = framed.p;
    expect(local.x).toBeGreaterThanOrEqual(framed.X);
    expect(local.x).toBeLessThanOrEqual(framed.X + 1280 / framed.zoom);
    expect(local.y).toBeGreaterThanOrEqual(framed.Y);
    expect(local.y).toBeLessThanOrEqual(framed.Y + 720 / framed.zoom);
  });

  it('returns the requested camera copy and does not mutate input camera objects', () => {
    const snapshot = dominationSnapshot();
    const camera = Object.freeze({ X: 5, Y: 6, zoom: 1.25 });
    const view = projectRemoteSnapshot(snapshot, { camera });
    expect(view.X).toBe(5);
    expect(view.Y).toBe(6);
    expect(view.zoom).toBe(1.25);
    expect(camera).toEqual({ X: 5, Y: 6, zoom: 1.25 });
  });

  it('provides a finite standby view safe to read before the first network snapshot', () => {
    for (const localSeat of [0, 1, null, undefined] as const) {
      const view = createStandbyRemoteView(localSeat, CAMERA);
      expect(view.P.length).toBeGreaterThan(0);
      expect([view.X, view.Y, view.zoom, view.t].every(Number.isFinite)).toBe(true);
      expect(view.zoom).toBeGreaterThan(0);
      expect(
        view.P.every((fighter) => Number.isFinite(fighter.x + fighter.y + fighter.hp + fighter.max)),
      ).toBe(true);
    }
    const standbyOptions: RemoteSnapshotOptions = { camera: CAMERA };
    expect(projectRemoteSnapshot(dominationSnapshot(), standbyOptions).p.i).toBe(0);
  });
});
