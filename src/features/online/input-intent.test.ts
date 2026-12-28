import { describe, expect, it } from 'vitest';
import type { SeatInput } from '../battle/kernel/match-kernel';
import type { MatchCommand } from '../battle/match/model';
import { mapCommandToSeatInput, type SeatInputContext } from './input-intent';
import { normalizeSeatInput } from './protocol';

const camera = { X: 100, Y: 200, zoom: 2 } as const;

function map(command: MatchCommand, context: SeatInputContext = { camera }): SeatInput {
  return mapCommandToSeatInput(command, context);
}

describe('mapCommandToSeatInput', () => {
  it('turns screen-space pointer coordinates into an absolute world aim point for any camera', () => {
    expect(map({ mx: 640, my: 360 })).toMatchObject({ aimX: 420, aimY: 380 });
    expect(map({ mx: 640, my: 360 }, { camera: { X: 30, Y: -40, zoom: 1.25 } })).toMatchObject({
      aimX: 542,
      aimY: 248,
    });
    expect(
      map(
        { mx: 900, my: 500 },
        {
          camera: { X: 30, Y: -40, zoom: 1.25 },
          fighter: { x: 3600, y: 900, angle: -1.2 },
          lineOfFire: 47.1,
        },
      ),
    ).toMatchObject({ aimX: 750, aimY: 360 });
  });

  it('maps held keys, triggers and one-shot fields without inventing new semantics', () => {
    const command: MatchCommand = {
      K: {
        KeyD: true,
        KeyW: true,
        Space: true,
        KeyS: true,
        KeyC: true,
        KeyF: true,
        KeyG: true,
        KeyR: true,
        KeyE: true,
        KeyZ: true,
        KeyX: true,
        KeyB: true,
      },
      mx: 800,
      my: 400,
      fire: true,
      shield: true,
      jump: true,
      swap: 3,
      order: 2,
      spawnChoice: 1,
    };
    const input = map(command);
    expect(input).toMatchObject({
      move: 1,
      aimX: 500,
      aimY: 400,
      fire: true,
      shield: true,
      jump: true,
      jet: true,
      up: true,
      crouch: true,
      down: true,
      wrist: true,
      deploy: true,
      reload: true,
      interact: true,
      overload: true,
      recover: true,
      preset: true,
      swap: 3,
      order: 2,
      spawnChoice: 1,
    });
    expect(normalizeSeatInput(input).ok).toBe(true);
  });

  it('derives horizontal movement from D minus A and keeps Space out of the up modifier', () => {
    expect(map({ K: { KeyD: true } }).move).toBe(1);
    expect(map({ K: { KeyA: true } }).move).toBe(-1);
    expect(map({ K: { KeyA: true, KeyD: true } }).move).toBe(0);
    const space = map({ K: { Space: true } });
    expect(space).toMatchObject({ jet: true, up: false });
    const w = map({ K: { KeyW: true } });
    expect(w).toMatchObject({ jet: true, up: true });
  });

  it('returns finite neutral input when the command is empty', () => {
    const input = map({});
    expect(input).toMatchObject({
      move: 0,
      fire: false,
      shield: false,
      jump: false,
      jet: false,
      up: false,
      crouch: false,
      down: false,
      reload: false,
      interact: false,
      overload: false,
      recover: false,
      preset: false,
      deploy: false,
      wrist: false,
      swap: false,
    });
    expect(input).not.toHaveProperty('aimX');
    expect(input).not.toHaveProperty('aimY');
    expect(input).not.toHaveProperty('order');
    expect(input).not.toHaveProperty('spawnChoice');
    expect(Object.values(input).every((value) => value !== undefined)).toBe(true);
    for (const value of Object.values(input)) {
      if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
    }
    expect(normalizeSeatInput(input)).toEqual({ ok: true, input });
  });

  it('keeps boolean and zero orders, falsy swap and spawn choice, and valid cycle swaps', () => {
    expect(map({ order: false }).order).toBe(false);
    expect(map({ order: true }).order).toBe(true);
    expect(map({ order: 0 }).order).toBe(0);
    expect(map({ spawnChoice: 0 }).spawnChoice).toBe(0);
    expect(map({ swap: false }).swap).toBe(false);
    expect(map({ swap: -1 }).swap).toBe(-1);
    expect(map({ swap: 6 }).swap).toBe(6);
  });

  it('omits non-finite aim and clamps extreme world points to the protocol range', () => {
    const nonFinitePointer = map({ mx: Number.NaN, my: 360 });
    expect(nonFinitePointer).not.toHaveProperty('aimX');
    expect(nonFinitePointer).not.toHaveProperty('aimY');

    const nonFiniteCamera = map(
      { mx: 640, my: 360 },
      { camera: { X: 0, Y: 0, zoom: Number.POSITIVE_INFINITY } },
    );
    expect(nonFiniteCamera).not.toHaveProperty('aimX');
    expect(nonFiniteCamera).not.toHaveProperty('aimY');

    const extreme = map({ mx: 0, my: 0 }, { camera: { X: 250_000, Y: -400_000, zoom: 1 } });
    expect(extreme.aimX).toBe(100_000);
    expect(extreme.aimY).toBe(-100_000);
    expect(normalizeSeatInput(extreme).ok).toBe(true);
  });

  it('drops out-of-protocol edge values instead of sending invalid_input', () => {
    const invalidOrderNumber = map({ order: 7 });
    expect(invalidOrderNumber).not.toHaveProperty('order');
    const negativeOrder = map({ order: -1 });
    expect(negativeOrder).not.toHaveProperty('order');
    const fractionalSpawn = map({ spawnChoice: 1.5 });
    expect(fractionalSpawn).not.toHaveProperty('spawnChoice');
    const negativeSpawn = map({ spawnChoice: -1 });
    expect(negativeSpawn).not.toHaveProperty('spawnChoice');
    const invalidSwap = map({ swap: 99 });
    expect(invalidSwap.swap).toBe(false);
    expect(normalizeSeatInput(invalidSwap).ok).toBe(true);
  });

  it('does not mutate the command, keys, camera or fighter context', () => {
    const keys = Object.freeze({ KeyD: true, KeyW: true });
    const command: MatchCommand = Object.freeze({
      K: keys,
      mx: 900,
      my: 500,
      fire: true,
      swap: 2,
      order: 1,
      spawnChoice: 1,
    });
    const frozenCamera = Object.freeze({ X: 10, Y: 20, zoom: 1.5 });
    const frozenFighter = Object.freeze({ x: 500, y: 600 });
    const context: SeatInputContext = Object.freeze({
      camera: frozenCamera,
      fighter: frozenFighter,
      lineOfFire: 40,
    });

    const input = mapCommandToSeatInput(command, context);
    expect(input.aimX).toBe(610);
    expect(input.aimY).toBeCloseTo(353.3333333333333, 10);
    expect(command).toEqual({
      K: { KeyD: true, KeyW: true },
      mx: 900,
      my: 500,
      fire: true,
      swap: 2,
      order: 1,
      spawnChoice: 1,
    });
    expect(frozenCamera).toEqual({ X: 10, Y: 20, zoom: 1.5 });
    expect(frozenFighter).toEqual({ x: 500, y: 600 });
  });
});
