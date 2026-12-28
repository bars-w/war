import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Rng } from '../../../core/Rng';
import { loadout } from '../../../data/data';
import { createMatch } from '../match/match';
import type { CombatBonus, MatchCommand, MatchState, View } from '../match/model';
import {
  KERNEL_RULESET_VERSION,
  KERNEL_STEP_SECONDS,
  createMatchKernel,
  restoreMatchKernel,
} from './match-kernel';
import type {
  KernelFighterSnapshot,
  KernelSnapshot,
  MatchKernel,
  MatchKernelConfig,
  MatchReplay,
  SeatInput,
  SeatInputs,
} from './match-kernel';

const STEP = 1 / 180;
const NOW = 1_700_000_000_000;

function fighter(snapshot: KernelSnapshot, index: number): KernelFighterSnapshot {
  const value = snapshot.fighters[index];
  if (!value) throw new Error(`Missing fighter ${index}`);
  return value;
}

function ammoOf(value: KernelFighterSnapshot): number {
  return value.ammo[value.gun] ?? 0;
}

function scriptedInputs(tick: number): SeatInputs {
  const right = Math.sin(tick / 15) > 0;
  const left = Math.cos(tick / 17) > 0;
  return {
    0: {
      move: right ? 1 : -1,
      aimX: 1400 + Math.cos(tick / 20) * 260,
      aimY: 700 + Math.sin(tick / 25) * 80,
      fire: tick % 7 === 0,
      jump: tick > 0 && tick % 61 === 0,
      jet: tick % 90 < 10,
      up: tick % 90 < 10,
      crouch: tick % 110 < 12,
      down: tick % 75 >= 65,
      swap: tick % 173 === 0 ? (tick % 346 === 0 ? 2 : 3) : false,
      reload: tick % 97 === 0,
      interact: tick % 131 === 0,
      overload: tick % 211 === 0,
      recover: tick % 223 === 0,
      deploy: tick % 149 === 0,
      wrist: tick % 151 === 0,
      order: tick % 199 === 0 ? 1 : 0,
      spawnChoice: tick % 227 === 0 ? 1 : undefined,
    },
    1: {
      move: left ? -1 : 1,
      aimX: 3200 + Math.sin(tick / 19) * 240,
      aimY: 720 + Math.cos(tick / 23) * 60,
      fire: tick % 11 === 0,
      shield: tick % 37 === 0,
      jump: tick > 0 && tick % 53 === 0,
      reload: tick % 89 === 0,
      swap: tick % 157 === 0 ? 3 : false,
      deploy: tick % 139 === 0,
      wrist: tick % 141 === 0,
    },
  };
}

function commandFor(tick: number): MatchCommand {
  return {
    K: {
      KeyD: tick % 240 < 120,
      KeyA: tick % 240 >= 120,
      KeyG: tick % 180 === 0,
      KeyF: tick % 173 === 0,
      KeyR: tick % 97 === 0,
      KeyC: tick % 300 < 30,
      KeyS: tick % 260 >= 240,
      KeyW: (tick % 130 < 20 || tick % 90 < 10) && tick % 2 === 0,
      Space: tick % 130 >= 20 && tick % 130 < 30,
      KeyZ: tick % 400 === 0,
      KeyX: tick % 450 === 0,
      KeyB: tick % 500 === 0,
      KeyE: tick % 320 === 0,
    },
    mx: 640 + Math.sin(tick / 30) * 500,
    my: 360 + Math.cos(tick / 45) * 200,
    fire: tick % 11 === 0,
    shield: tick % 173 === 0,
    jump: tick > 0 && tick % 138 === 0,
    swap: tick % 500 === 0 ? 4 : 0,
    order: tick % 700 === 0 ? 1 : 0,
    spawnChoice: tick % 300 === 0 ? 1 : undefined,
    zoom: tick % 1000 === 0 ? 2.2 : undefined,
  };
}

/** Public, UI-agnostic mapping the legacy camera adapter performs every tick. */
function legacySeatInput(command: MatchCommand, view: View): SeatInput {
  const K = command.K ?? {};
  const mx = command.mx ?? 640;
  const my = command.my ?? 360;
  const input: {
    -readonly [P in keyof SeatInput]: SeatInput[P];
  } = {
    move: +!!K.KeyD - +!!K.KeyA,
    aimX: view.X + mx / view.zoom,
    aimY: view.Y + my / view.zoom,
    fire: !!command.fire,
    shield: !!command.shield,
    jump: !!command.jump,
    jet: !!(K.KeyW || K.Space),
    up: !!K.KeyW,
    crouch: !!K.KeyC,
    down: !!K.KeyS,
    reload: !!K.KeyR,
    interact: !!K.KeyE,
    overload: !!K.KeyZ,
    recover: !!K.KeyX,
    preset: !!K.KeyB,
    deploy: !!K.KeyG,
    wrist: !!K.KeyF,
  };
  if (command.swap !== undefined) input.swap = command.swap;
  if (command.order !== undefined) input.order = command.order;
  if (command.spawnChoice !== undefined) input.spawnChoice = command.spawnChoice;
  return input;
}

function expectSameAsLegacy(snapshot: KernelSnapshot, state: MatchState, humans: readonly number[]): void {
  expect(snapshot.score).toEqual(state.score);
  expect(snapshot.time).toBe(state.t);
  expect(snapshot.phase).toBe(state.mode);
  expect(snapshot.finished).toBe(state.mode === 3);
  expect(snapshot.fighters).toHaveLength(state.P.length);
  for (const [index, actor] of state.P.entries()) {
    const value = fighter(snapshot, index);
    expect(value).toMatchObject({
      index: actor.i,
      name: actor.name,
      team: actor.r,
      hero: actor.h,
      role: actor.role,
      isHuman: humans.includes(actor.i),
      bot: actor.robot ?? null,
      x: actor.x,
      y: actor.y,
      vx: actor.u,
      vy: actor.v,
      facing: actor.face,
      angle: actor.ang,
      hp: actor.hp,
      maxHp: actor.max,
      shield: actor.shield,
      shieldCap: actor.shieldCap,
      energy: actor.e,
      gun: actor.gun,
      ammo: actor.ammo,
      reserve: actor.reserve,
      reload: actor.reload,
      wait: actor.wait,
      switchTime: actor.switchTime,
      deploy: actor.deploy,
      rocket: actor.rocket,
      activeCooldown: actor.activeCD,
      dead: actor.dead,
      out: actor.out,
      invulnerable: actor.inv,
      ground: actor.ground,
      jet: actor.jet,
      second: actor.second,
      crouch: actor.crouch,
      wall: actor.wall,
      dash: actor.dash,
      stun: actor.stun,
      jam: actor.jam,
      shieldBroken: actor.shieldBroken,
      spawnIndex: actor.spawnIndex,
      kills: actor.kills,
      deaths: actor.deaths,
      damage: actor.damage,
      assists: actor.assists,
      captures: actor.captures,
    });
  }
  expect(snapshot.projectiles).toHaveLength(state.B.length);
  for (const [index, shot] of state.B.entries()) {
    const value = snapshot.projectiles[index];
    expect(value).toBeDefined();
    if (!value) continue;
    expect(value).toMatchObject({
      owner: shot.a.i,
      team: shot.a.r,
      weapon: shot.weapon,
      x: shot.x,
      y: shot.y,
      vx: shot.u,
      vy: shot.v,
      age: shot.age,
      remainingLife: shot.l,
      damage: shot.n,
      wrist: !!shot.wrist,
    });
  }
  expect(snapshot.devices).toHaveLength(state.devices.length);
  expect(snapshot.round?.siege).toBe(state.round?.siege ?? undefined);
  if (snapshot.round && state.round) {
    expect(snapshot.round.index).toBe(state.round.index);
    expect(snapshot.round.waiting).toBe(state.round.waiting);
    expect(snapshot.round.revives).toBe(state.round.revives);
    expect(snapshot.round.bossPhase).toBe(state.round.bossPhase ?? 1);
  }
  if (snapshot.control && state.control) {
    expect(snapshot.control.order).toBe(state.control.order);
    expect(snapshot.control.points.map((point) => [point.owner, point.progress, point.contested])).toEqual(
      state.control.points.map((point) => [point.owner, point.progress, point.contested]),
    );
  }
}

function assertPlainData(root: unknown): void {
  const seen = new WeakSet<object>();
  const visit = (value: unknown, path: string): void => {
    expect(value, path).not.toBeUndefined();
    if (value === null) return;
    const kind = typeof value;
    if (kind === 'number') {
      expect(Number.isFinite(value), path).toBe(true);
      return;
    }
    if (kind === 'string' || kind === 'boolean') return;
    expect(['object'], `${path} has forbidden ${kind}`).toContain(kind);
    if (kind !== 'object') return;
    const object = value as object;
    expect(seen.has(object), `${path} is cyclic or shared`).toBe(false);
    seen.add(object);
    if (Array.isArray(object)) {
      for (const [index, child] of object.entries()) visit(child, `${path}[${index}]`);
      return;
    }
    expect(Object.getPrototypeOf(object), `${path} is not a plain object`).toBe(Object.prototype);
    for (const [key, child] of Object.entries(object)) visit(child, `${path}.${key}`);
  };
  visit(root, 'snapshot');
}

describe('network-ready match kernel', () => {
  test('(a) duel: two human seats move, aim, fire and use wrist independently', () => {
    const config: MatchKernelConfig = {
      seed: 0x51a7,
      mode: 'duel',
      levelId: 'ridge',
      humans: [
        { index: 0, callsign: 'Alpha' },
        { index: 1, callsign: 'Bravo' },
      ],
    };
    const kernel = createMatchKernel(config);
    expect(kernel.stepSeconds).toBe(KERNEL_STEP_SECONDS);
    expect(kernel.stepSeconds).toBe(STEP);
    expect(kernel.humanSeats).toEqual([0, 1]);
    expect(kernel.tick).toBe(0);
    expect(kernel.finished).toBe(false);

    const initial = kernel.snapshot();
    expect(initial.rulesetVersion).toBe(KERNEL_RULESET_VERSION);
    expect(initial.fighters).toHaveLength(2);
    expect(initial.fighters.map((value) => value.isHuman)).toEqual([true, true]);
    expect(fighter(initial, 0).name).toBe('Alpha');
    expect(fighter(initial, 1).name).toBe('Bravo');
    const start0 = fighter(initial, 0);
    const start1 = fighter(initial, 1);

    const aim0 = { aimX: start0.x + 320, aimY: start0.y - 20 };
    const aim1 = { aimX: start1.x - 320, aimY: start1.y - 20 };
    for (let tick = 0; tick < 30; tick++) {
      kernel.step({
        0: { ...aim0, move: 1 },
        1: { ...aim1, move: 0 },
      });
    }
    let state = kernel.snapshot();
    expect(fighter(state, 0).x).toBeGreaterThan(start0.x + 20);
    expect(fighter(state, 0).vx).toBeGreaterThan(100);
    expect(fighter(state, 0).facing).toBe(1);
    expect(fighter(state, 1).x).toBe(start1.x);
    expect(fighter(state, 1).vx).toBe(0);
    expect(fighter(state, 1).facing).toBe(-1);

    const beforeShot = state;
    kernel.step({
      0: { ...aim0, fire: true },
      1: { ...aim1, shield: true },
    });
    state = kernel.snapshot();
    expect(ammoOf(fighter(state, 0))).toBeLessThan(ammoOf(fighter(beforeShot, 0)));
    expect(ammoOf(fighter(state, 1))).toBe(ammoOf(fighter(beforeShot, 1)));
    expect(state.projectiles.some((shot) => shot.owner === 0 && !shot.wrist)).toBe(true);
    expect(state.projectiles.some((shot) => shot.owner === 1 && shot.wrist)).toBe(true);
    expect(fighter(state, 1).rocket).toBeGreaterThan(0);
    expect(fighter(state, 0).rocket).toBeLessThanOrEqual(0);

    const beforeReply = state;
    kernel.step({ 1: { ...aim1, fire: true } });
    state = kernel.snapshot();
    expect(ammoOf(fighter(state, 1))).toBeLessThan(ammoOf(fighter(beforeReply, 1)));
    expect(ammoOf(fighter(state, 0))).toBe(ammoOf(fighter(beforeReply, 0)));
    expect(fighter(state, 0).jet).toBe(false);

    kernel.step({ 1: { ...aim1, jump: true } });
    state = kernel.snapshot();
    expect(fighter(state, 1).vy).toBeLessThan(0);
    expect(fighter(state, 1).ground).toBe(false);
    expect(fighter(state, 0).ground).toBe(true);
  });

  test('(b) cooperative siege: four human seats and bots on enemies', () => {
    const config: MatchKernelConfig = {
      seed: 0xc00b,
      mode: 'survival',
      levelId: 'ridge',
      humans: [{ index: 0 }, { index: 1 }, { index: 2 }, { index: 3 }],
    };
    const kernel = createMatchKernel(config);
    const idle = createMatchKernel(config);
    const initial = kernel.snapshot();
    expect(kernel.humanSeats).toEqual([0, 1, 2, 3]);
    expect(initial.fighters).toHaveLength(8);
    expect(initial.fighters.map((value) => value.isHuman)).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(initial.round?.siege).toBe(true);
    const enemies = initial.fighters.slice(4);
    expect(enemies.every((value) => value.bot !== null && value.team === 1)).toBe(true);

    const start0 = fighter(initial, 0);
    const start1 = fighter(initial, 1);
    const start2 = fighter(initial, 2);
    const start3 = fighter(initial, 3);
    let jumped = false;
    let fired = false;
    for (let tick = 0; tick < 60; tick++) {
      kernel.step({
        0: { move: 1, aimX: start0.x + 250, aimY: start0.y - 20 },
        1: { move: -1, aimX: start1.x - 250, aimY: start1.y - 20 },
        2: { jump: tick === 10, aimX: start2.x + 250, aimY: start2.y - 20 },
        3: { fire: tick === 5, aimX: start3.x + 500, aimY: start3.y - 20 },
      });
      idle.step();
      if (tick === 6) {
        fired = kernel.snapshot().projectiles.some((shot) => shot.owner === 3);
      }
      if (tick === 14) {
        expect(fighter(kernel.snapshot(), 2).y).toBeLessThan(fighter(idle.snapshot(), 2).y);
        jumped = true;
      }
    }
    expect(jumped).toBe(true);
    expect(fired).toBe(true);
    const state = kernel.snapshot();
    const reference = idle.snapshot();
    expect(fighter(state, 0).x).toBeGreaterThan(fighter(reference, 0).x + 20);
    expect(fighter(state, 0).vx).toBeGreaterThan(100);
    expect(fighter(state, 1).x).toBeLessThan(fighter(reference, 1).x - 20);
    expect(fighter(state, 1).vx).toBeLessThan(-100);
    expect(fighter(state, 2).x).toBeCloseTo(fighter(reference, 2).x, 9);
    expect(fighter(state, 3).x).toBeCloseTo(fighter(reference, 3).x, 9);
    expect(ammoOf(fighter(state, 3))).toBeLessThan(ammoOf(fighter(reference, 3)));
    expect(ammoOf(fighter(state, 2))).toBe(ammoOf(fighter(reference, 2)));
    expect(
      state.fighters.slice(4).some((enemy, offset) => {
        const before = enemies[offset];
        return (
          !!before &&
          (enemy.x !== before.x || enemy.vx !== 0 || enemy.vy !== 0 || enemy.angle !== before.angle)
        );
      }),
    ).toBe(true);
  });

  test('(c) empty or missing input is neutral, foreign-seat input is ignored, finish freezes the tick', () => {
    const config: MatchKernelConfig = {
      seed: 7,
      mode: 'team',
      levelId: 'ridge',
      humans: [{ index: 0 }, { index: 1 }],
    };
    const kernel = createMatchKernel(config);
    const neutral = createMatchKernel(config);
    const botOnly = createMatchKernel(config);
    const started = kernel.snapshot();
    for (let tick = 0; tick < 20; tick++) {
      kernel.step();
      neutral.step({ 0: {}, 1: undefined });
      botOnly.step({ 2: { fire: true, move: 1 }, 99: { jump: true } });
    }
    expect(kernel.tick).toBe(20);
    expect(kernel.snapshot()).toEqual(neutral.snapshot());
    expect(botOnly.snapshot()).toEqual(neutral.snapshot());
    expect(kernel.snapshot().time).toBeCloseTo(started.time - 20 * STEP, 9);
    for (const actor of kernel.snapshot().fighters) {
      for (const value of [actor.x, actor.y, actor.vx, actor.vy, actor.hp, actor.shield, actor.energy]) {
        expect(Number.isFinite(value)).toBe(true);
      }
    }
    expect(kernel.snapshot().projectiles).toHaveLength(0);

    const malformed = createMatchKernel(config);
    malformed.step({
      0: { move: Number.NaN, aimX: Number.POSITIVE_INFINITY, aimY: Number.NaN, swap: -Infinity },
    });
    malformed.step({});
    malformed.step();
    expect(malformed.tick).toBe(3);
    expect(
      malformed.snapshot().fighters.every((actor) => Number.isFinite(actor.x + actor.y + actor.angle)),
    ).toBe(true);

    const short = createMatchKernel({
      seed: 1,
      mode: 'team',
      levelId: 'ridge',
      humans: [{ index: 0 }],
      modifiers: { seconds: 0.01 },
    });
    for (let tick = 0; tick < 190; tick++) short.step();
    expect(short.finished).toBe(true);
    const finalTick = short.tick;
    const finalState = short.snapshot();
    expect(finalTick).toBeGreaterThan(0);
    expect(finalState.finished).toBe(true);
    expect(finalState.phase).not.toBe(1);
    expect(short.exportReplay().inputs).toHaveLength(finalTick);
    short.step({ 0: { fire: true, move: 1 } });
    short.step();
    expect(short.tick).toBe(finalTick);
    expect(short.snapshot()).toEqual(finalState);
    expect(short.finished).toBe(true);
  });

  test('(d) same seed and history produce the same plain snapshot; seed or input changes diverge', () => {
    const config: MatchKernelConfig = {
      seed: 0x12345678,
      mode: 'team',
      levelId: 'ridge',
      humans: [{ index: 0 }, { index: 1 }],
    };
    const run = (
      kernel: MatchKernel,
      ticks: number,
      inputs: (tick: number) => SeatInputs = scriptedInputs,
    ): void => {
      for (let tick = 0; tick < ticks; tick++) kernel.step(inputs(tick));
    };
    const first = createMatchKernel(config);
    const second = createMatchKernel(config);
    run(first, 1800);
    run(second, 1800);
    const state = first.snapshot();
    expect(state).toEqual(second.snapshot());
    expect(JSON.stringify(state)).toBe(JSON.stringify(second.snapshot()));
    expect(first.tick).toBe(1800);
    expect(state.tick).toBe(1800);
    expect(state.elapsedSeconds).toBeCloseTo(1800 * STEP, 12);
    assertPlainData(state);
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);

    const otherSeed = createMatchKernel({ ...config, seed: config.seed + 1 });
    run(otherSeed, 1800);
    expect(otherSeed.snapshot()).not.toEqual(state);

    const otherInput = createMatchKernel(config);
    run(otherInput, 1800, (tick) => ({
      ...scriptedInputs(tick),
      0: { ...scriptedInputs(tick)[0], move: -1, fire: true },
    }));
    expect(otherInput.snapshot()).not.toEqual(state);

    // Snapshot mutation cannot reach live fighters or internal arrays.
    const detached = JSON.stringify(state);
    const damaged = state as unknown as {
      score: number[];
      fighters: { x: number; ammo: number[]; vx: number }[];
    };
    const firstFighter = damaged.fighters[0];
    if (!firstFighter) throw new Error('Missing first fighter');
    damaged.score[0] = 999;
    firstFighter.x = -100;
    firstFighter.vx = 777;
    firstFighter.ammo[0] = -1;
    expect(JSON.stringify(first.snapshot())).toBe(detached);
  });

  test('seat inputs cover abilities, wrist, deployment, swap, reload, rearm, orders and spawn choice', () => {
    const bonus: CombatBonus = {
      role: 0,
      weaponFactor: 1,
      max: 312,
      shieldCap: 274,
      actions: [1, 1],
      switchDuration: 0.1,
    };
    const kernel = createMatchKernel({
      seed: 5,
      mode: 'duel',
      levelId: 'ridge',
      hero: 0,
      bonus,
      humans: [{ index: 0 }, { index: 1 }],
    });
    const start = kernel.snapshot();
    const p0 = fighter(start, 0);
    const p1 = fighter(start, 1);
    const aim0 = { aimX: p0.x + 220, aimY: p0.y - 30 };
    const aim1 = { aimX: p1.x - 220, aimY: p1.y - 30 };

    kernel.step({
      0: { ...aim0, overload: true, recover: true, deploy: true, wrist: true, reload: true, spawnChoice: 1 },
      1: { ...aim1, spawnChoice: 2 },
    });
    let state = kernel.snapshot();
    let a0 = fighter(state, 0);
    const a1 = fighter(state, 1);
    expect(a0.activeCooldown[0]).toBeGreaterThan(0);
    expect(a0.activeCooldown[1]).toBeGreaterThan(0);
    expect(a0.statuses.map((status) => status.effect)).toEqual(
      expect.arrayContaining(['might', 'precision', 'swiftness', 'defense', 'regen']),
    );
    expect(a1.activeCooldown).toEqual([0, 0]);
    expect(a1.statuses).toHaveLength(0);
    expect(a0.deploy).toBeGreaterThan(0);
    expect(state.devices.map((device) => device.owner)).toEqual([0]);
    expect(a0.rocket).toBeGreaterThan(0);
    expect(a1.rocket).toBeLessThanOrEqual(0);
    expect(a0.spawnIndex).toBe(1);
    expect(a1.spawnIndex).toBe(2);
    expect(a1.reload).toBe(0);

    kernel.step({ 0: { ...aim0, fire: true }, 1: { ...aim1, swap: 2 } });
    state = kernel.snapshot();
    a0 = fighter(state, 0);
    expect(ammoOf(a0)).toBeLessThan(ammoOf(p0));
    expect(fighter(state, 1).gun).not.toBe(p1.gun);
    expect(a0.gun).toBe(p0.gun);

    // Seat 1 switched to a slower firearm; let its switch animation finish before firing.
    for (let tick = 0; tick < 50; tick++) kernel.step();
    const beforeReload = state;
    state = kernel.snapshot();
    expect(ammoOf(fighter(state, 1))).toBe(ammoOf(fighter(beforeReload, 1)));
    kernel.step({ 0: { ...aim0, reload: true }, 1: { ...aim1, fire: true } });
    state = kernel.snapshot();
    expect(fighter(state, 0).reload).toBeGreaterThan(0);
    expect(ammoOf(fighter(state, 1))).toBeLessThan(ammoOf(fighter(beforeReload, 1)));
    expect(ammoOf(fighter(state, 0))).toBe(ammoOf(fighter(beforeReload, 0)));

    const rearm = createMatchKernel({ seed: 8, mode: 'duel', levelId: 'ridge' });
    const rearmStart = fighter(rearm.snapshot(), 0);
    rearm.step({ 0: { fire: true, aimX: rearmStart.x + 250, aimY: rearmStart.y - 20 } });
    const spent = ammoOf(fighter(rearm.snapshot(), 0));
    expect(spent).toBeLessThan(ammoOf(rearmStart));
    rearm.step({ 0: { interact: true, aimX: rearmStart.x + 250, aimY: rearmStart.y - 20 } });
    expect(ammoOf(fighter(rearm.snapshot(), 0))).toBeGreaterThan(spent);

    const dom = createMatchKernel({ seed: 9, mode: 'domination', levelId: 'ridge', humans: [{ index: 0 }] });
    expect(dom.snapshot().control?.order).toBe(0);
    dom.step({ 0: { order: 1 } });
    expect(dom.snapshot().control?.order).toBe(1);

    const presetBonus: CombatBonus = {
      role: 0,
      weaponFactor: 1,
      max: 312,
      shieldCap: 274,
      switchDuration: 0.1,
      presets: [
        {
          number: 7,
          kit: loadout({ main: 1, wristId: 1, deviceId: 1 }),
          bonus: { role: 0, weaponFactor: 1.1, max: 320, shieldCap: 280, switchDuration: 0.1 },
        },
      ],
    };
    const presetKernel = createMatchKernel({
      seed: 11,
      mode: 'duel',
      levelId: 'ridge',
      hero: 0,
      bonus: presetBonus,
      humans: [{ index: 0 }, { index: 1 }],
    });
    const beforePreset = presetKernel.snapshot();
    presetKernel.step({ 0: { preset: true }, 1: { preset: true } });
    const afterPreset = presetKernel.snapshot();
    expect(fighter(afterPreset, 0).maxHp).toBe(320);
    expect(fighter(afterPreset, 0).shieldCap).toBe(280);
    expect(fighter(afterPreset, 0).gun).not.toBe(fighter(beforePreset, 0).gun);
    expect(fighter(afterPreset, 0).ammo[fighter(afterPreset, 0).gun]).toBeGreaterThan(0);
    expect(fighter(afterPreset, 1).maxHp).toBe(fighter(beforePreset, 1).maxHp);
    expect(fighter(afterPreset, 1).gun).toBe(fighter(beforePreset, 1).gun);
  });

  test('(e) kernel runtime dependency graph contains no DOM, Three.js, SDK, wall clock or random globals', () => {
    const kernelDir = dirname(fileURLToPath(import.meta.url));
    const sourceRoot = resolve(kernelDir, '../../../..');
    const entry = resolve(kernelDir, 'match-kernel.ts');
    const visited = new Map<string, string>();
    const pending = [entry];
    const forbiddenModule =
      /^(three(?:\/|$)|@playgama\/|playgama|node:)|[\\/](platform|ui|render|app|assets|audio|resources)[\\/]|[\\/]view[\\/]/;
    const forbiddenApi = [
      /\b(?:document|window|localStorage|sessionStorage|navigator)\s*\./,
      /\bperformance\s*\.\s*now\b/,
      /\bMath\s*\.\s*random\b/,
      /\bDate\s*\.\s*now\b/,
      /\bset(?:Timeout|Interval)\s*\(/,
      /\brequestAnimationFrame\s*\(/,
      /\bnew\s+Worker\s*\(/,
    ];
    while (pending.length > 0) {
      const file = pending.pop();
      if (!file || visited.has(file)) continue;
      const source = readFileSync(file, 'utf8');
      visited.set(file, source);
      for (const pattern of forbiddenApi)
        expect(source, `${relative(sourceRoot, file)} matches ${pattern}`).not.toMatch(pattern);
      const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);
      for (const specifier of imports) {
        if (!specifier) continue;
        expect(specifier.startsWith('.'), `${relative(sourceRoot, file)} imports package ${specifier}`).toBe(
          true,
        );
        expect(specifier, `${relative(sourceRoot, file)} imports ${specifier}`).not.toMatch(forbiddenModule);
        const base = resolve(dirname(file), specifier);
        const candidates = [base, `${base}.ts`, resolve(base, 'index.ts')];
        const resolved = candidates.find(
          (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
        );
        expect(resolved, `${relative(sourceRoot, file)} imports unknown ${specifier}`).toBeDefined();
        if (!resolved) continue;
        if (!resolved.endsWith('.ts')) continue;
        const target = resolved.replaceAll(sep, '/');
        expect(target).not.toMatch(forbiddenModule);
        pending.push(target);
      }
    }
    const files = [...visited.keys()].map((file) => relative(sourceRoot, file).replaceAll(sep, '/'));
    expect(files).toContain('src/features/battle/kernel/match-kernel.ts');
    expect(files).toContain('src/features/battle/kernel/simulation.ts');
    expect(files.some((file) => file.endsWith('/match/match.ts'))).toBe(false);
    expect(files.some((file) => file.includes('/platform/'))).toBe(false);
  });

  test('(f) legacy createMatch maps camera commands to the same single-seat evolution as the kernel', () => {
    expect(STEP).toBe(1 / 180);
    const seed = 0x51a7;
    const rb = new Rng(seed);
    const battle = createMatch(2, undefined, undefined, undefined, 'domination', 'ridge', [], null, {
      random: () => rb.next(),
      now: () => NOW,
    });
    const kernel = createMatchKernel({
      seed,
      matchId: battle.state.id,
      hero: 2,
      mode: 'domination',
      levelId: 'ridge',
      humans: [{ index: 0 }],
    });
    expect(kernel.snapshot().matchId).toBe(battle.state.id);
    for (let tick = 0; tick < 520; tick++) {
      const command = commandFor(tick);
      const input = legacySeatInput(command, battle.state);
      battle.step(STEP, command);
      kernel.step({ 0: input });
      if (tick % 7 === 0 || tick === 519) expectSameAsLegacy(kernel.snapshot(), battle.state, [0]);
    }
    expect(kernel.tick).toBe(520);
    expect(battle.state.mode).toBe(1);
    expect(battle.state.P.some((actor) => actor.ammo.some((value) => value !== 0))).toBe(true);
  });

  test('(g) replay checkpoint restores the exact running match and continues identically', () => {
    const config: MatchKernelConfig = {
      seed: 0x5eed,
      mode: 'survival',
      levelId: 'ridge',
      humans: [{ index: 0 }, { index: 1 }],
    };
    const original = createMatchKernel(config);
    const history: SeatInput[] = [];
    for (let tick = 0; tick < 90; tick++) {
      const input = scriptedInputs(tick)[0] ?? {};
      history.push(input);
      original.step({ 0: input, 1: scriptedInputs(tick)[1] });
    }
    // Mutating the caller's input after a tick cannot rewrite the recorded log.
    const mutable = history[0];
    if (mutable) {
      (mutable as { move?: number }).move = 999;
    }
    const replay = original.exportReplay();
    expect(replay.rulesetVersion).toBe(KERNEL_RULESET_VERSION);
    expect(replay.stepSeconds).toBe(STEP);
    expect(replay.tick).toBe(90);
    expect(replay.inputs).toHaveLength(90);
    expect(replay.inputs[0]?.[0]?.move).not.toBe(999);
    assertPlainData(replay);

    const encoded = JSON.stringify(replay);
    const decoded = JSON.parse(encoded) as unknown as MatchReplay;
    const restored = restoreMatchKernel(decoded);
    expect(restored.tick).toBe(original.tick);
    expect(restored.humanSeats).toEqual(original.humanSeats);
    expect(restored.snapshot()).toEqual(original.snapshot());

    for (let tick = 90; tick < 180; tick++) {
      const inputs = scriptedInputs(tick);
      original.step(inputs);
      restored.step(inputs);
      if (tick % 9 === 0) expect(restored.snapshot()).toEqual(original.snapshot());
    }
    expect(restored.snapshot()).toEqual(original.snapshot());

    // A full replay from tick 0 gives the same final state; corrupt versions are rejected.
    const full = restoreMatchKernel(JSON.parse(JSON.stringify(original.exportReplay())) as MatchReplay);
    expect(full.snapshot()).toEqual(original.snapshot());
    expect(() => restoreMatchKernel({ ...replay, rulesetVersion: KERNEL_RULESET_VERSION + 1 })).toThrow(
      /ruleset/i,
    );
    expect(() => restoreMatchKernel({ ...replay, tick: replay.tick + 1 })).toThrow(/tick|input|replay/i);
  });
});
