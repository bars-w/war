import { describe, expect, test } from 'vitest';
import { levels } from '../../arena/config';
import { createMatch } from '../match/match';
import { createMatchKernel } from '../kernel/match-kernel';
import { DOMINATION, inside } from '../modes/domination';
import { move } from '../physics/physics';
import { navigate } from './routes';
import type { BotCommand, Fighter, Match } from '../match/model';
import type { LevelConfig } from '../../arena/config';
import type { ControlPoint } from '../match/model';

const dt = 1 / 180;

function fresh(levelId: string): Match {
  return createMatch(0, undefined, undefined, undefined, DOMINATION, levelId, undefined, undefined, {
    random: Math.random,
    now: Date.now,
  });
}

function isolated(
  level: LevelConfig,
  botIndex: number,
): { bot: Fighter; point: (index: number) => ControlPoint } {
  const game = fresh(level.id);
  const bot = game.state.P[botIndex];
  if (!bot) throw new Error(`missing bot ${botIndex} on ${level.id}`);
  for (const fighter of game.state.P) if (fighter !== bot) fighter.dead = 5000;
  const control = game.state.control;
  if (!control) throw new Error(`missing control on ${level.id}`);
  return {
    bot,
    point: (index) =>
      control.points[index] ??
      (() => {
        throw new Error('missing point');
      })(),
  };
}

interface DriveResult {
  readonly ok: boolean;
  readonly ticks: number;
  readonly x: number;
  readonly y: number;
  readonly padPresses: number;
}

function drive(
  level: LevelConfig,
  botIndex: number,
  start: { readonly x: number; readonly y: number },
  goal: { readonly x: number; readonly y: number },
  limit: number,
): DriveResult {
  const game = fresh(level.id);
  const bot = game.state.P[botIndex];
  if (!bot) throw new Error(`missing bot ${botIndex} on ${level.id}`);
  for (const fighter of game.state.P) if (fighter !== bot) fighter.dead = 5000;
  Object.assign(bot, {
    x: start.x,
    y: start.y,
    u: 0,
    v: 0,
    ground: true,
    route: null,
    dead: 0,
    hp: 300,
    shield: 100,
    cargo: null,
  });
  let padPresses = 0;
  for (let tick = 0; tick < limit; tick++) {
    const cmd = navigate(bot, goal, {} as BotCommand);
    if (bot.ground && cmd.press) {
      for (const [px, py] of level.pads) {
        if (Math.abs(bot.x - px) <= 21 && Math.abs(bot.y - py) <= 3) padPresses++;
      }
    }
    move(bot, dt, { ...cmd, K: {}, pl: false, fx: () => {}, snd: () => {} });
    expect(Number.isFinite(bot.x + bot.y + bot.u + bot.v)).toBe(true);
    if (bot.ground && Math.abs(bot.x - goal.x) < 36 && Math.abs(bot.y - goal.y) < 12) {
      return { ok: true, ticks: tick, x: bot.x, y: bot.y, padPresses };
    }
  }
  return { ok: false, ticks: limit, x: bot.x, y: bot.y, padPresses };
}

describe('generic navigator on every arena', () => {
  for (const level of levels) {
    test(`${level.id}: all five bot slots reach all three sites within 20 seconds`, () => {
      const worstLimit = 20 * 180;
      let worst = 0;
      for (let index = 1; index <= 5; index++) {
        for (let destination = 0; destination < level.sites.length; destination++) {
          const { bot, point } = isolated(level, index);
          const target = point(destination);
          let ticks = 0;
          for (; ticks < worstLimit && !inside(bot, target); ticks++) {
            const cmd = navigate(bot, target, {} as BotCommand);
            move(bot, dt, { ...cmd, K: {}, pl: false, fx: () => {}, snd: () => {} });
            expect(Number.isFinite(bot.x + bot.y + bot.u + bot.v)).toBe(true);
            expect(bot.x).toBeGreaterThanOrEqual(21);
            expect(bot.x).toBeLessThanOrEqual(level.width - 21);
            expect(bot.y).toBeGreaterThanOrEqual(34 - 1e-5);
            expect(bot.y).toBeLessThanOrEqual(989 + 1e-5);
          }
          worst = Math.max(worst, ticks);
          expect(
            inside(bot, target),
            `${level.id} bot ${index} -> ${target.id} at ${bot.x.toFixed(0)},${bot.y.toFixed(0)}`,
          ).toBe(true);
          expect(ticks).toBeLessThanOrEqual(worstLimit);
        }
      }
      expect(worst).toBeGreaterThan(0);
    });

    test(`${level.id}: bots leave the main route for pockets, rings, lofts, balconies and roofs`, () => {
      const upper: readonly {
        readonly name: string;
        readonly start: readonly [number, number];
        readonly goal: readonly [number, number];
        readonly viaPad: boolean;
      }[] =
        level.id === 'ridge'
          ? [
              { name: 'roof B', start: [620, 820], goal: [900, 466], viaPad: true },
              { name: 'roof C', start: [900, 466], goal: [1780, 242], viaPad: false },
              { name: 'roof D/E', start: [1780, 242], goal: [3260, 569], viaPad: false },
              { name: 'roof G', start: [4060, 820], goal: [4440, 563], viaPad: true },
            ]
          : level.id === 'foundry'
            ? [
                { name: 'balcony L', start: [300, 820], goal: [350, 676], viaPad: false },
                { name: 'loft L', start: [1700, 682], goal: [1970, 560], viaPad: false },
                { name: 'crane', start: [1970, 560], goal: [2520, 560], viaPad: false },
                { name: 'loft R', start: [3300, 682], goal: [3070, 560], viaPad: false },
                { name: 'balcony R', start: [4700, 820], goal: [4690, 676], viaPad: false },
              ]
            : [
                { name: 'pocket L', start: [300, 840], goal: [260, 704], viaPad: false },
                { name: 'ring L', start: [1700, 706], goal: [1710, 470], viaPad: true },
                { name: 'ring R', start: [2800, 706], goal: [2770, 470], viaPad: true },
                { name: 'pocket R', start: [4200, 840], goal: [4220, 704], viaPad: false },
              ];
      for (const botIndex of [1, 4] as const) {
        for (const route of upper) {
          const result = drive(
            level,
            botIndex,
            { x: route.start[0], y: route.start[1] },
            { x: route.goal[0], y: route.goal[1] },
            6000,
          );
          expect(
            result.ok,
            `${level.id} bot ${botIndex} ${route.name} ended ${result.x.toFixed(0)},${result.y.toFixed(0)}`,
          ).toBe(true);
          if (route.viaPad) expect(result.padPresses, `${level.id} ${route.name} pad`).toBeGreaterThan(0);
          expect(result.ticks).toBeLessThan(6000);
        }
      }
    });
  }

  for (const level of levels) {
    test(`${level.id}: a real all-bot domination kernel match captures every site and both teams score`, () => {
      const kernel = createMatchKernel({
        seed: 0x51a7,
        matchId: 1,
        mode: 'domination',
        levelId: level.id,
        hero: 0,
        humans: [],
      });
      let firstCapture = -1;
      const capturingTeams = new Set<number>();
      for (let tick = 0; tick < 60 * 180; tick++) {
        kernel.step({});
        const snapshot = kernel.snapshot();
        if (!snapshot.control) throw new Error(`missing control in ${level.id} kernel`);
        for (const point of snapshot.control.points) {
          if (point.owner < 0) continue;
          capturingTeams.add(point.owner);
          if (firstCapture < 0) firstCapture = tick;
        }
      }
      const snapshot = kernel.snapshot();
      expect(snapshot.levelId).toBe(level.id);
      expect(snapshot.control?.points.map((point) => point.id)).toEqual(['A', 'B', 'C']);
      expect(snapshot.control?.points.every((point) => point.owner === 0 || point.owner === 1)).toBe(true);
      expect(capturingTeams.has(0) && capturingTeams.has(1)).toBe(true);
      expect(firstCapture).toBeGreaterThan(0);
      expect(firstCapture).toBeLessThan(15 * 180);
      expect(snapshot.score[0]).toBeGreaterThan(0);
      expect(snapshot.score[1]).toBeGreaterThan(0);
      const capturers = snapshot.fighters.filter((fighter) => fighter.captures > 0);
      expect(capturers.length).toBeGreaterThanOrEqual(3);
      expect(
        snapshot.fighters
          .filter((fighter) => fighter.team === 1)
          .every((fighter) => Number.isFinite(fighter.x + fighter.y)),
      ).toBe(true);
      for (const fighter of snapshot.fighters) {
        expect(fighter.x).toBeGreaterThanOrEqual(21);
        expect(fighter.x).toBeLessThanOrEqual(level.width - 21);
        expect(fighter.y).toBeGreaterThanOrEqual(34 - 1e-5);
        expect(fighter.y).toBeLessThanOrEqual(989 + 1e-5);
      }
      expect(snapshot.finished).toBe(false);
    });
  }
});
