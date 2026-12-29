import { afterEach, describe, expect, it } from 'vitest';
import { createMatch } from '../battle/match/match';
import { createMatchKernel } from '../battle/kernel/match-kernel';
import { configureRobot } from '../battle/modes/rounds';
import { conditionMet, newDirectorMemory, CampaignDirector, type DirectorMemory } from './director';
import { getCampaignMission, requireCampaignMission } from './campaign';
import type { CampaignCondition, CampaignMission, CampaignMissionId } from './campaign.types';
import type { CombatBonus, MatchState } from '../battle/match/model';
import { resetLocale, setLocale } from '../../i18n';

function mission(id: CampaignMissionId): CampaignMission {
  const found = getCampaignMission(id, 'ru');
  if (!found) throw new Error('missing mission ' + id);
  return found;
}

function bonusFor(target: CampaignMission): CombatBonus {
  return { role: 0, weaponFactor: 1, max: 300, shieldCap: 250, difficulty: target.difficulty };
}

function legacyMatch(target: CampaignMission, now = 7000) {
  return createMatch(
    0,
    () => {},
    undefined,
    bonusFor(target),
    target.mode,
    target.levelId,
    [],
    null,
    { random: () => 0.5, now: () => now },
    target.rules,
  );
}

function applyCondition(condition: CampaignCondition, state: MatchState, memory: DirectorMemory): number {
  switch (condition.kind) {
    case 'elapsed':
      return condition.seconds;
    case 'moved':
      state.p.x = memory.startX + condition.distance;
      return 0;
    case 'airborne':
      state.p.ground = false;
      memory.airborne = true;
      return 0;
    case 'shots':
      state.shots = condition.count;
      return 0;
    case 'ability':
      state.p.activeCD[0] = 1;
      memory.ability = true;
      return 0;
    case 'captures':
      state.captures = condition.count;
      return 0;
    case 'in-point': {
      const point = state.control?.points[0];
      if (!point) throw new Error('in-point requires control points');
      state.p.x = point.x;
      state.p.y = point.y;
      return 0;
    }
    case 'score-ratio': {
      const limit = state.modeLimit ?? 0;
      if (limit <= 0) throw new Error('score-ratio requires a mode limit');
      state.score[0] = Math.ceil(condition.ratio * limit);
      return 0;
    }
    case 'wave':
      if (!state.round) throw new Error('wave condition requires rounds');
      state.round.index = condition.index;
      return 0;
    case 'boss-down':
      state.p.bosses = 1;
      return 0;
  }
}

function resetCondition(condition: CampaignCondition, state: MatchState, memory: DirectorMemory): void {
  switch (condition.kind) {
    case 'moved':
      state.p.x = memory.startX;
      break;
    case 'shots':
      state.shots = 0;
      break;
    case 'ability':
      state.p.activeCD[0] = 0;
      memory.ability = false;
      break;
    case 'captures':
      state.captures = 0;
      break;
    case 'in-point':
      state.p.x = 0;
      break;
    case 'score-ratio':
      state.score[0] = 0;
      break;
    case 'wave':
      if (state.round) state.round.index = 1;
      break;
    case 'boss-down':
      state.p.bosses = 0;
      break;
    default:
      break;
  }
}

function assertConditionsReachable(target: CampaignMission, state: MatchState): void {
  const memory = newDirectorMemory(state);
  const conditions: CampaignCondition[] = [
    ...target.lessons.map((lesson) => lesson.done),
    ...target.radio.map((line) => line.when),
  ];
  for (const condition of conditions) {
    resetCondition(condition, state, memory);
    expect(conditionMet(condition, state, memory, 0), condition.kind).toBe(false);
    const elapsed = applyCondition(condition, state, memory);
    expect(conditionMet(condition, state, memory, elapsed), condition.kind).toBe(true);
  }
}

function walkLessons(target: CampaignMission): string[] {
  const state = legacyMatch(target).state;
  const memory = newDirectorMemory(state);
  const director = new CampaignDirector(target, state);
  const visited: string[] = [];
  for (const lesson of target.lessons) {
    expect(director.feedback.lesson?.id, visited.join(' → ')).toBe(lesson.id);
    visited.push(lesson.id);
    applyCondition(lesson.done, state, memory);
    const feedback = director.update(state);
    expect(feedback.lesson?.id ?? null, lesson.id).not.toBe(lesson.id);
  }
  expect(director.feedback.lesson).toBeNull();
  expect(director.feedback.lessonDone).toBe(target.lessons.length);
  return visited;
}

afterEach(() => {
  resetLocale();
});

describe('Act II finale and Act III opener (foundry / reactor)', () => {
  it('white-heat is a foundry domination mission with heat surges and reaches its three control points', () => {
    const white = mission('white-heat');
    expect(white.id).toBe('white-heat');
    expect(white.index).toBe(7);
    expect(white.act).toBe(2);
    expect(white.levelId).toBe('foundry');
    expect(white.mode).toBe('domination');
    expect(white.difficulty).toBe(1);
    expect(white.rules).toEqual({
      seconds: 300,
      limit: 240,
      surge: { interval: 20, warning: 2.4, damage: 22, push: 200 },
    });
    expect(white.opening).toHaveLength(3);
    expect(white.lessons.map((lesson) => lesson.id)).toEqual(['floor', 'zone', 'hold', 'heat']);
    expect(white.radio.map((line) => line.id)).toEqual(['welcome', 'first-point', 'heat', 'final']);

    const kernel = createMatchKernel({
      seed: 17,
      hero: 0,
      mode: white.mode,
      levelId: white.levelId,
      bonus: bonusFor(white),
      modifiers: white.rules,
      humans: [{ index: 0 }],
    });
    const start = kernel.snapshot();
    expect(start.mode).toBe('domination');
    expect(start.levelId).toBe('foundry');
    expect(start.timeLimit).toBe(300);
    expect(start.scoreLimit).toBe(240);
    expect(start.control?.points.map((point) => point.id)).toEqual(['A', 'B', 'C']);
    expect(start.control?.points.map((point) => point.x)).toEqual([1730, 2520, 3310]);
    expect(start.control?.points.map((point) => point.y)).toEqual([682, 842, 682]);
    expect(start.surge).not.toBeNull();
    for (let tick = 0; tick < 360; tick += 1) {
      kernel.step({
        0: {
          move: tick < 120 ? 1 : tick < 240 ? -1 : 0,
          aimX: 2520 + 200 * Math.sin(tick / 24),
          aimY: 760 + 40 * Math.cos(tick / 17),
          fire: tick % 5 === 0,
          jump: tick === 30,
        },
      });
    }
    const after = kernel.snapshot();
    expect(after.tick).toBe(360);
    expect(after.levelId).toBe('foundry');
    expect(after.score.every(Number.isFinite)).toBe(true);
    for (const fighter of after.fighters) {
      for (const value of [fighter.x, fighter.y, fighter.vx, fighter.vy, fighter.hp, fighter.shield]) {
        expect(Number.isFinite(value), `fighter ${fighter.index}`).toBe(true);
      }
      expect(fighter.x).toBeGreaterThanOrEqual(21);
      expect(fighter.x).toBeLessThanOrEqual(5040 - 21);
    }
    for (const point of after.control?.points ?? []) {
      expect(Number.isFinite(point.progress)).toBe(true);
      expect(typeof point.id).toBe('string');
    }

    const match = legacyMatch(white);
    const state = match.state;
    expect(state.level.id).toBe('foundry');
    expect(state.level.width).toBe(5040);
    expect(state.gameType).toBe('domination');
    expect(state.modeSeconds).toBe(300);
    expect(state.modeLimit).toBe(240);
    expect(state.control?.points).toHaveLength(3);
    expect(state.surge).toBeDefined();
    expect(state.surge?.timer).toBeLessThanOrEqual(10);
    // Max control income is 4 points/s on the three foundry nodes; 240/300 = 0.8 points/s is realistic.
    const income = (state.control?.points ?? []).reduce((sum, point) => sum + point.rate, 0);
    expect(income).toBe(4);
    expect((white.rules.limit ?? 0) / (white.rules.seconds ?? 1)).toBeLessThan(income);
    for (let tick = 0; tick < 100; tick += 1) match.step(0.1, {});
    expect(match.state.surge?.timer ?? 99).toBeLessThan(10);
    expect(match.state.surge?.timer ?? 0).toBeGreaterThanOrEqual(0);

    // Controlled real simulation: hold node A alone and verify capture + income on foundry geometry.
    const controlled = legacyMatch(white, 7100);
    const cs = controlled.state;
    for (const fighter of cs.P.slice(1)) fighter.dead = 1e9;
    const zone = cs.control?.points[0];
    if (!zone) throw new Error('missing foundry control point');
    for (let tick = 0; tick < 360; tick += 1) {
      cs.p.x = zone.x;
      cs.p.y = zone.y;
      cs.p.u = 0;
      cs.p.v = 0;
      controlled.step(1 / 60, {});
    }
    expect(controlled.state.captures).toBeGreaterThanOrEqual(1);
    expect(controlled.state.score[0] ?? 0).toBeGreaterThan(0);
    expect(zone.owner).toBe(0);

    const kinds = new Set([
      ...white.lessons.map((lesson) => lesson.done.kind),
      ...white.radio.map((line) => line.when.kind),
    ]);
    expect([...kinds].sort()).toEqual(['ability', 'captures', 'elapsed', 'in-point', 'moved', 'score-ratio']);
    assertConditionsReachable(white, legacyMatch(white, 7200).state);
    expect(walkLessons(white)).toEqual(['floor', 'zone', 'hold', 'heat']);
  });

  it('reactor-loop opens Act III on reactor with nightmare survival, core overloads and a wave-five boss', () => {
    const loop = mission('reactor-loop');
    expect(loop.id).toBe('reactor-loop');
    expect(loop.index).toBe(8);
    expect(loop.act).toBe(3);
    expect(loop.levelId).toBe('reactor');
    expect(loop.mode).toBe('survival');
    expect(loop.difficulty).toBe(2);
    expect(loop.rules).toEqual({
      seconds: 540,
      surge: { interval: 18, warning: 2.2, damage: 24, push: 240 },
    });
    expect(loop.opening).toHaveLength(3);
    expect(loop.lessons.map((lesson) => lesson.id)).toEqual([
      'crown',
      'suppress',
      'pulse',
      'overload',
      'heart',
    ]);
    expect(loop.radio.map((line) => line.speaker)).toEqual(['Риф', 'Восс', 'Риф', 'Риф']);
    expect(loop.radio.map((line) => line.id)).toEqual(['welcome', 'second-wave', 'third-wave', 'last-wave']);

    const kernel = createMatchKernel({
      seed: 23,
      hero: 0,
      mode: loop.mode,
      levelId: loop.levelId,
      bonus: bonusFor(loop),
      modifiers: loop.rules,
      humans: [{ index: 0 }],
    });
    const start = kernel.snapshot();
    expect(start.mode).toBe('survival');
    expect(start.levelId).toBe('reactor');
    expect(start.timeLimit).toBe(540);
    expect(start.scoreLimit).toBe(0);
    expect(start.round?.siege).toBe(true);
    expect(start.round?.difficulty).toBe(2);
    expect(start.round?.revives).toBe(1);
    expect(start.surge).not.toBeNull();
    for (let tick = 0; tick < 360; tick += 1) {
      kernel.step({
        0: {
          move: tick < 100 ? 1 : tick < 200 ? -1 : 0,
          aimX: 2240 + 220 * Math.sin(tick / 22),
          aimY: 700 + 60 * Math.cos(tick / 15),
          fire: tick % 4 === 0,
          jump: tick === 40,
        },
      });
    }
    const after = kernel.snapshot();
    expect(after.tick).toBe(360);
    expect(after.levelId).toBe('reactor');
    expect(after.round?.difficulty).toBe(2);
    expect(after.round?.revives).toBe(1);
    expect(after.score.every(Number.isFinite)).toBe(true);
    for (const fighter of after.fighters) {
      for (const value of [fighter.x, fighter.y, fighter.vx, fighter.vy, fighter.hp, fighter.shield]) {
        expect(Number.isFinite(value), `fighter ${fighter.index}`).toBe(true);
      }
      expect(fighter.x).toBeGreaterThanOrEqual(21);
      expect(fighter.x).toBeLessThanOrEqual(4480 - 21);
    }

    const match = legacyMatch(loop);
    const state = match.state;
    expect(state.level.id).toBe('reactor');
    expect(state.level.width).toBe(4480);
    expect(state.modeSeconds).toBe(540);
    expect(state.modeLimit).toBeUndefined();
    expect(state.round?.siege).toBe(true);
    expect(state.round?.difficulty).toBe(2);
    expect(state.round?.revives).toBe(1);
    expect(state.surge).toBeDefined();
    expect(state.surge?.timer).toBeLessThanOrEqual(10);
    for (let tick = 0; tick < 50; tick += 1) match.step(0.1, {});
    expect(match.state.surge?.timer ?? 99).toBeLessThan(10);

    // Compare the difficulty progression across survival missions: 5/3/1 revives for 0/1/2.
    const colossus = legacyMatch(mission('colossus'), 7300);
    const hard = legacyMatch(mission('broken-signal'), 7400);
    expect(colossus.state.round?.revives).toBe(5);
    expect(hard.state.round?.revives).toBe(3);
    expect(state.round?.revives).toBe(1);
    expect(colossus.state.round?.difficulty).toBe(0);
    expect(hard.state.round?.difficulty).toBe(1);
    expect(loop.rules.seconds).toBeGreaterThan(mission('broken-signal').rules.seconds ?? 0);
    expect(loop.rules.seconds).toBeGreaterThan(mission('colossus').rules.seconds ?? 0);

    // Survival wave five really is the Colossus wave; boss-down is therefore achievable.
    if (!state.round) throw new Error('missing reactor survival round');
    state.round.index = 5;
    const slot = state.P[7];
    if (!slot) throw new Error('missing reactor robot slot');
    configureRobot(slot, state.round);
    // Reactor survival at difficulty 2 (>= 2) fields the third boss type, Hydra.
    expect(slot.robot).toBe('hydra');

    // Controlled real simulation: clearing wave one advances the round and awards the wave point.
    const controlled = legacyMatch(loop, 7500);
    const cs = controlled.state;
    if (!cs.round) throw new Error('missing controlled survival round');
    for (let tick = 0; tick < 330; tick += 1) {
      for (const fighter of cs.P.slice(1)) fighter.dead = 1e9;
      controlled.step(1 / 30, {});
      if (cs.round.index >= 2) break;
    }
    expect(cs.round.index).toBeGreaterThanOrEqual(2);
    expect(cs.score[0] ?? 0).toBeGreaterThanOrEqual(1);
    expect(cs.round.difficulty).toBe(2);

    const kinds = new Set([
      ...loop.lessons.map((lesson) => lesson.done.kind),
      ...loop.radio.map((line) => line.when.kind),
    ]);
    expect([...kinds].sort()).toEqual(['ability', 'boss-down', 'elapsed', 'moved', 'shots', 'wave']);
    assertConditionsReachable(loop, legacyMatch(loop, 7600).state);
    expect(walkLessons(loop)).toEqual(['crown', 'suppress', 'pulse', 'overload', 'heart']);
  });

  it('keeps prior missions and arenas untouched while localizing the new ones in English', () => {
    expect(mission('iron-tide').levelId).toBe('ridge');
    expect(mission('broken-signal').levelId).toBe('ridge');
    expect(mission('white-heat').levelId).toBe('foundry');
    expect(mission('reactor-loop').levelId).toBe('reactor');
    setLocale('en');
    const white = requireCampaignMission('white-heat');
    expect(white.title).toBe('White Heat');
    expect(white.act).toBe(2);
    expect(white.lessons.map((lesson) => lesson.title)).toEqual([
      'FOUNDRY BRIDGE',
      'CAPTURE',
      'HOLD',
      'OVERDRIVE',
    ]);
    expect(JSON.stringify(white)).not.toMatch(/[\u0400-\u04FF]/);
    const loop = requireCampaignMission('reactor-loop');
    expect(loop.title).toBe('Reactor Loop');
    expect(loop.act).toBe(3);
    expect(loop.difficulty).toBe(2);
    expect(loop.radio[1]?.speaker).toBe('Voss');
    expect(loop.lessons.map((lesson) => lesson.title)).toEqual([
      'THE CROWN',
      'SUPPRESSION',
      'IMPULSE',
      'OVERLOAD',
      'THE COLOSSUS HEART',
    ]);
    expect(JSON.stringify(loop)).not.toMatch(/[\u0400-\u04FF]/);
  });
});
