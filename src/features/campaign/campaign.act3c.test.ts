import { afterEach, describe, expect, it } from 'vitest';
import { createMatch } from '../battle/match/match';
import { createMatchKernel } from '../battle/kernel/match-kernel';
import { configureRobot } from '../battle/modes/rounds';
import { strikeCrate } from '../battle/modes/objectives';
import { conditionMet, newDirectorMemory, CampaignDirector, type DirectorMemory } from './director';
import { getCampaignMission, requireCampaignMission } from './campaign';
import { campaignOrder } from './campaign.data';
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

function legacyMatch(target: CampaignMission, now = 9000) {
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

describe('Act III finale missions 11-14', () => {
  it('foundry-warden is a foundry survival mission whose fifth wave fields the Warden and whose boss-down condition is real', () => {
    const target = mission('foundry-warden');
    expect(target.id).toBe('foundry-warden');
    expect(target.index).toBe(11);
    expect(target.act).toBe(3);
    expect(target.levelId).toBe('foundry');
    expect(target.mode).toBe('survival');
    expect(target.difficulty).toBe(2);
    expect(target.rules).toEqual({
      seconds: 510,
      surge: { interval: 16, warning: 2, damage: 25, push: 230 },
    });
    expect(target.opening).toHaveLength(3);
    expect(target.lessons.map((lesson) => lesson.id)).toEqual([
      'line',
      'suppress',
      'overdrive',
      'third-wave',
      'warden',
    ]);
    expect(target.radio.map((line) => line.id)).toEqual([
      'welcome',
      'second-wave',
      'third-wave',
      'last-wave',
    ]);
    expect(target.radio.map((line) => line.speaker)).toEqual(['Риф', 'Восс', 'Риф', 'Риф']);

    const kernel = createMatchKernel({
      seed: 41,
      hero: 0,
      mode: target.mode,
      levelId: target.levelId,
      bonus: bonusFor(target),
      modifiers: target.rules,
      humans: [{ index: 0 }],
    });
    const start = kernel.snapshot();
    expect(start.mode).toBe('survival');
    expect(start.levelId).toBe('foundry');
    expect(start.timeLimit).toBe(510);
    expect(start.scoreLimit).toBe(0);
    expect(start.round?.siege).toBe(true);
    expect(start.round?.difficulty).toBe(2);
    expect(start.round?.revives).toBe(1);
    expect(start.round?.bossKind).toBe('warden');
    expect(start.surge).not.toBeNull();
    for (let tick = 0; tick < 360; tick += 1) {
      kernel.step({
        0: {
          move: tick < 100 ? 1 : tick < 200 ? -1 : 0,
          aimX: 2520 + 220 * Math.sin(tick / 22),
          aimY: 760 + 60 * Math.cos(tick / 15),
          fire: tick % 4 === 0,
          jump: tick === 40,
        },
      });
    }
    const after = kernel.snapshot();
    expect(after.tick).toBe(360);
    expect(after.levelId).toBe('foundry');
    expect(after.round?.difficulty).toBe(2);
    expect(after.round?.revives).toBe(1);
    expect(after.round?.bossKind).toBe('warden');
    expect(after.score.every(Number.isFinite)).toBe(true);
    for (const fighter of after.fighters) {
      for (const value of [fighter.x, fighter.y, fighter.vx, fighter.vy, fighter.hp, fighter.shield]) {
        expect(Number.isFinite(value), `fighter ${fighter.index}`).toBe(true);
      }
      expect(fighter.x).toBeGreaterThanOrEqual(21);
      expect(fighter.x).toBeLessThanOrEqual(5040 - 21);
    }

    const match = legacyMatch(target);
    const state = match.state;
    expect(state.level.id).toBe('foundry');
    expect(state.level.width).toBe(5040);
    expect(state.modeSeconds).toBe(510);
    expect(state.modeLimit).toBeUndefined();
    expect(state.round?.siege).toBe(true);
    expect(state.round?.difficulty).toBe(2);
    expect(state.round?.revives).toBe(1);
    expect(state.round?.bossKind).toBe('warden');
    expect(state.surge).toBeDefined();
    expect(state.surge?.timer).toBeLessThanOrEqual(10);
    for (let tick = 0; tick < 50; tick += 1) match.step(0.1, {});
    expect(match.state.surge?.timer ?? 99).toBeLessThan(10);

    // Wave five really configures a Warden (not the ridge Colossus), so boss-down is achievable.
    if (!state.round) throw new Error('missing foundry survival round');
    state.round.index = 5;
    const slot = state.P[7];
    if (!slot) throw new Error('missing foundry robot slot');
    configureRobot(slot, state.round);
    expect(slot.robot).toBe('warden');
    expect(state.round.bossKind).toBe('warden');

    // Controlled real simulation: clearing wave one advances the round, scores, and keeps the Warden archetype.
    const controlled = legacyMatch(target, 9100);
    const cs = controlled.state;
    if (!cs.round) throw new Error('missing controlled survival round');
    for (let tick = 0; tick < 330; tick += 1) {
      for (const fighter of cs.P.slice(1)) fighter.dead = 1e9;
      controlled.step(1 / 30, {});
      if (cs.round.index >= 2) break;
    }
    expect(cs.round.index).toBeGreaterThanOrEqual(2);
    expect(cs.score[0] ?? 0).toBeGreaterThanOrEqual(1);
    expect(cs.round.bossKind).toBe('warden');
    expect(cs.round.difficulty).toBe(2);

    const kinds = new Set([
      ...target.lessons.map((lesson) => lesson.done.kind),
      ...target.radio.map((line) => line.when.kind),
    ]);
    expect([...kinds].sort()).toEqual(['ability', 'boss-down', 'elapsed', 'moved', 'shots', 'wave']);
    assertConditionsReachable(target, legacyMatch(target, 9200).state);
    expect(walkLessons(target)).toEqual(['line', 'suppress', 'overdrive', 'third-wave', 'warden']);
  });

  it('three-loops is a reactor domination mission with a reachable 220-point limit in 270 seconds', () => {
    const target = mission('three-loops');
    expect(target.id).toBe('three-loops');
    expect(target.index).toBe(12);
    expect(target.act).toBe(3);
    expect(target.levelId).toBe('reactor');
    expect(target.mode).toBe('domination');
    expect(target.difficulty).toBe(2);
    expect(target.rules).toEqual({
      seconds: 270,
      limit: 220,
      surge: { interval: 13, warning: 2, damage: 27, push: 250 },
    });
    expect(target.opening).toHaveLength(3);
    expect(target.lessons.map((lesson) => lesson.id)).toEqual(['crown', 'zone', 'hold', 'pulse']);
    expect(target.radio.map((line) => line.id)).toEqual(['welcome', 'first-point', 'half', 'final']);

    const kernel = createMatchKernel({
      seed: 43,
      hero: 1,
      mode: target.mode,
      levelId: target.levelId,
      bonus: bonusFor(target),
      modifiers: target.rules,
      humans: [{ index: 0 }],
    });
    const start = kernel.snapshot();
    expect(start.mode).toBe('domination');
    expect(start.levelId).toBe('reactor');
    expect(start.timeLimit).toBe(270);
    expect(start.scoreLimit).toBe(220);
    expect(start.control?.points.map((point) => point.id)).toEqual(['A', 'B', 'C']);
    expect(start.control?.points.map((point) => point.x)).toEqual([1750, 2240, 2730]);
    expect(start.control?.points.map((point) => point.y)).toEqual([706, 594, 706]);
    expect(start.surge).not.toBeNull();
    for (let tick = 0; tick < 360; tick += 1) {
      kernel.step({
        0: {
          move: tick < 120 ? 1 : tick < 240 ? -1 : 0,
          aimX: 2240 + 220 * Math.sin(tick / 22),
          aimY: 690 + 60 * Math.cos(tick / 15),
          fire: tick % 5 === 0,
          jump: tick === 30,
        },
      });
    }
    const after = kernel.snapshot();
    expect(after.tick).toBe(360);
    expect(after.levelId).toBe('reactor');
    expect(after.score.every(Number.isFinite)).toBe(true);
    for (const fighter of after.fighters) {
      for (const value of [fighter.x, fighter.y, fighter.vx, fighter.vy, fighter.hp, fighter.shield]) {
        expect(Number.isFinite(value), `fighter ${fighter.index}`).toBe(true);
      }
      expect(fighter.x).toBeGreaterThanOrEqual(21);
      expect(fighter.x).toBeLessThanOrEqual(4480 - 21);
    }
    for (const point of after.control?.points ?? []) expect(Number.isFinite(point.progress)).toBe(true);

    const match = legacyMatch(target);
    const state = match.state;
    expect(state.level.id).toBe('reactor');
    expect(state.level.width).toBe(4480);
    expect(state.gameType).toBe('domination');
    expect(state.modeSeconds).toBe(270);
    expect(state.modeLimit).toBe(220);
    expect(state.control?.points).toHaveLength(3);
    expect(state.surge).toBeDefined();
    expect(state.surge?.timer).toBeLessThanOrEqual(10);
    const income = (state.control?.points ?? []).reduce((sum, point) => sum + point.rate, 0);
    expect(income).toBe(4);
    expect((target.rules.limit ?? 0) / (target.rules.seconds ?? 1)).toBeLessThan(income);
    for (let tick = 0; tick < 100; tick += 1) match.step(0.1, {});
    expect(match.state.surge?.timer ?? 99).toBeLessThan(10);

    // Controlled real domination: hold crown node A alone and verify capture and income.
    const controlled = legacyMatch(target, 9300);
    const cs = controlled.state;
    for (const fighter of cs.P.slice(1)) fighter.dead = 1e9;
    const zone = cs.control?.points[0];
    if (!zone) throw new Error('missing reactor control point');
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
      ...target.lessons.map((lesson) => lesson.done.kind),
      ...target.radio.map((line) => line.when.kind),
    ]);
    expect([...kinds].sort()).toEqual(['ability', 'captures', 'elapsed', 'in-point', 'moved', 'score-ratio']);
    assertConditionsReachable(target, legacyMatch(target, 9400).state);
    expect(walkLessons(target)).toEqual(['crown', 'zone', 'hold', 'pulse']);
  });

  it('heart-mold is a foundry artifact mission whose 30-point limit is reachable under accelerating heat surges', () => {
    const target = mission('heart-mold');
    expect(target.id).toBe('heart-mold');
    expect(target.index).toBe(13);
    expect(target.act).toBe(3);
    expect(target.levelId).toBe('foundry');
    expect(target.mode).toBe('artifact');
    expect(target.difficulty).toBe(2);
    expect(target.rules).toEqual({
      seconds: 300,
      limit: 30,
      surge: { interval: 11, warning: 1.8, damage: 30, push: 270 },
    });
    expect((target.rules.limit ?? 0) * 6).toBe(180);
    expect((target.rules.limit ?? 0) * 6).toBeLessThan(target.rules.seconds ?? 0);
    expect(target.opening).toHaveLength(3);
    expect(target.lessons.map((lesson) => lesson.id)).toEqual(['floor', 'mark', 'pulse', 'hold']);
    expect(target.radio.map((line) => line.id)).toEqual(['welcome', 'first-pulse', 'half', 'almost']);

    const kernel = createMatchKernel({
      seed: 47,
      hero: 0,
      mode: target.mode,
      levelId: target.levelId,
      bonus: bonusFor(target),
      modifiers: target.rules,
      humans: [{ index: 0 }],
    });
    const start = kernel.snapshot();
    expect(start.mode).toBe('artifact');
    expect(start.levelId).toBe('foundry');
    expect(start.timeLimit).toBe(300);
    expect(start.scoreLimit).toBe(30);
    expect(start.objective?.artifact).toBe(true);
    expect(start.objective?.crates).toHaveLength(0);
    expect(start.objective?.loot).toHaveLength(1);
    expect(start.objective?.bases.map((base) => base.x)).toEqual([250, 4790]);
    expect(start.surge).not.toBeNull();
    for (let tick = 0; tick < 360; tick += 1) {
      kernel.step({
        0: {
          move: tick < 100 ? 1 : tick < 200 ? -1 : 0,
          aimX: 2520 + 200 * Math.sin(tick / 20),
          aimY: 780 + 50 * Math.cos(tick / 14),
          fire: tick % 4 === 0,
          jump: tick === 35,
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

    const match = legacyMatch(target);
    const state = match.state;
    expect(state.level.id).toBe('foundry');
    expect(state.level.width).toBe(5040);
    expect(state.gameType).toBe('artifact');
    expect(state.modeSeconds).toBe(300);
    expect(state.modeLimit).toBe(30);
    expect(state.objective?.artifact).toBe(true);
    expect(state.objective?.loot).toHaveLength(1);
    expect(state.objective?.bases.map((base) => base.x)).toEqual([250, 4790]);
    expect(state.surge).toBeDefined();
    expect(state.surge?.timer).toBeLessThanOrEqual(10);
    for (let tick = 0; tick < 100; tick += 1) match.step(0.1, {});
    expect(match.state.surge?.timer ?? 99).toBeLessThan(10);

    // Controlled real artifact simulation on foundry: pick up the relic and hold it past six seconds.
    const controlled = legacyMatch(target, 9500);
    const cs = controlled.state;
    for (const fighter of cs.P.slice(1)) fighter.dead = 1e9;
    const objective = cs.objective;
    if (!objective) throw new Error('missing foundry artifact objective');
    const relic = objective.loot[0];
    if (!relic || relic.x === undefined || relic.y === undefined) {
      throw new Error('missing foundry relic');
    }
    const relicX = relic.x;
    const relicY = relic.y;
    for (let tick = 0; tick < 540; tick += 1) {
      cs.p.x = relicX;
      cs.p.y = relicY;
      cs.p.u = 0;
      cs.p.v = 0;
      controlled.step(1 / 60, {});
    }
    expect(objective.loot[0]?.carrier).toBe(controlled.state.p);
    expect(controlled.state.objective?.time[0] ?? 0).toBeGreaterThanOrEqual(6);
    expect(controlled.state.score[0] ?? 0).toBeGreaterThanOrEqual(1);

    const kinds = new Set([
      ...target.lessons.map((lesson) => lesson.done.kind),
      ...target.radio.map((line) => line.when.kind),
    ]);
    expect([...kinds].sort()).toEqual(['ability', 'elapsed', 'moved', 'score-ratio']);
    assertConditionsReachable(target, legacyMatch(target, 9600).state);
    expect(walkLessons(target)).toEqual(['floor', 'mark', 'pulse', 'hold']);
  });

  it('cold-shutdown is the reactor crystal finale: 70 points deliverable over eight minutes and an open-ending debrief', () => {
    const target = mission('cold-shutdown');
    expect(target.id).toBe('cold-shutdown');
    expect(target.index).toBe(14);
    expect(target.act).toBe(3);
    expect(target.levelId).toBe('reactor');
    expect(target.mode).toBe('crystal');
    expect(target.difficulty).toBe(2);
    expect(target.rules).toEqual({
      seconds: 480,
      limit: 70,
      surge: { interval: 12, warning: 1.9, damage: 30, push: 260 },
    });
    expect(campaignOrder.at(-1)).toBe('cold-shutdown');
    expect(target.opening).toHaveLength(3);
    expect(target.lessons.map((lesson) => lesson.id)).toEqual([
      'base',
      'crate',
      'deliver',
      'overheat',
      'last-shift',
    ]);
    expect(target.radio.map((line) => line.id)).toEqual(['welcome', 'first-core', 'half', 'almost']);
    expect(target.radio.map((line) => line.speaker)).toEqual(['Риф', 'Риф', 'Восс', 'Риф']);
    expect(target.debrief.victoryTitle).toBe('ВАХТА ОКОНЧЕНА');

    const kernel = createMatchKernel({
      seed: 53,
      hero: 0,
      mode: target.mode,
      levelId: target.levelId,
      bonus: bonusFor(target),
      modifiers: target.rules,
      humans: [{ index: 0 }],
    });
    const start = kernel.snapshot();
    expect(start.mode).toBe('crystal');
    expect(start.levelId).toBe('reactor');
    expect(start.timeLimit).toBe(480);
    expect(start.scoreLimit).toBe(70);
    expect(start.objective?.artifact).toBe(false);
    expect(start.objective?.crates.map((crate) => crate.x)).toEqual([1750, 2240, 2730]);
    expect(start.objective?.crates.map((crate) => crate.value)).toEqual([3, 10, 3]);
    expect(start.objective?.bases.map((base) => base.x)).toEqual([250, 4230]);
    expect(start.surge).not.toBeNull();
    for (let tick = 0; tick < 360; tick += 1) {
      kernel.step({
        0: {
          move: tick < 120 ? 1 : tick < 240 ? -1 : 0,
          aimX: 2240 + 220 * Math.sin(tick / 23),
          aimY: 690 + 55 * Math.cos(tick / 16),
          fire: tick % 4 === 0,
          jump: tick === 30,
        },
      });
    }
    const after = kernel.snapshot();
    expect(after.tick).toBe(360);
    expect(after.levelId).toBe('reactor');
    expect(after.score.every(Number.isFinite)).toBe(true);
    for (const fighter of after.fighters) {
      for (const value of [fighter.x, fighter.y, fighter.vx, fighter.vy, fighter.hp, fighter.shield]) {
        expect(Number.isFinite(value), `fighter ${fighter.index}`).toBe(true);
      }
      expect(fighter.x).toBeGreaterThanOrEqual(21);
      expect(fighter.x).toBeLessThanOrEqual(4480 - 21);
    }

    const match = legacyMatch(target);
    const state = match.state;
    expect(state.level.id).toBe('reactor');
    expect(state.level.width).toBe(4480);
    expect(state.gameType).toBe('crystal');
    expect(state.modeSeconds).toBe(480);
    expect(state.modeLimit).toBe(70);
    expect(state.objective?.artifact).toBe(false);
    expect(state.objective?.crates.map((crate) => crate.value)).toEqual([3, 10, 3]);
    expect(state.objective?.bases.map((base) => base.x)).toEqual([250, 4230]);
    expect(state.surge).toBeDefined();
    expect(state.surge?.timer).toBeLessThanOrEqual(10);
    for (let tick = 0; tick < 100; tick += 1) match.step(0.1, {});
    expect(match.state.surge?.timer ?? 99).toBeLessThan(10);

    // Controlled real crystal delivery on reactor: break a crate, carry its core home and score.
    const controlled = legacyMatch(target, 9700);
    const cs = controlled.state;
    for (const fighter of cs.P.slice(1)) fighter.dead = 1e9;
    const objective = cs.objective;
    if (!objective) throw new Error('missing reactor crystal objective');
    const crate = objective.crates[0];
    if (!crate) throw new Error('missing reactor crate');
    expect(strikeCrate(objective, crate.x, crate.y - 24, 1000, 0, () => {}, cs.level)).toBe(true);
    const dropped = objective.loot[0];
    if (!dropped || dropped.x === undefined || dropped.y === undefined) {
      throw new Error('reactor crate did not drop a core');
    }
    const home = objective.bases[0];
    if (!home) throw new Error('missing blue base');
    let delivered = false;
    for (let tick = 0; tick < 600 && !delivered; tick += 1) {
      const loot = objective.loot.find((item) => !item.used);
      if (!loot) break;
      if (!loot.carrier) {
        if (loot.x !== undefined && loot.y !== undefined) {
          cs.p.x = loot.x;
          cs.p.y = loot.y;
        }
      } else {
        cs.p.x = home.x;
        cs.p.y = home.y;
      }
      cs.p.u = 0;
      cs.p.v = 0;
      controlled.step(1 / 60, {});
      delivered = (controlled.state.score[0] ?? 0) >= 3;
    }
    expect(delivered).toBe(true);
    expect(controlled.state.score[0] ?? 0).toBeGreaterThanOrEqual(3);
    expect(controlled.state.p.delivered ?? 0).toBeGreaterThanOrEqual(3);

    const kinds = new Set([
      ...target.lessons.map((lesson) => lesson.done.kind),
      ...target.radio.map((line) => line.when.kind),
    ]);
    expect([...kinds].sort()).toEqual(['ability', 'elapsed', 'moved', 'score-ratio', 'shots']);
    assertConditionsReachable(target, legacyMatch(target, 9800).state);
    expect(walkLessons(target)).toEqual(['base', 'crate', 'deliver', 'overheat', 'last-shift']);
  });

  it('completes every arena/mode combination, preserves the narrative finale and localizes all four missions', () => {
    const pairs = new Map<string, number>();
    for (const id of campaignOrder) {
      const item = getCampaignMission(id, 'ru');
      if (!item) throw new Error('missing mission ' + id);
      const key = item.levelId + '/' + item.mode;
      pairs.set(key, (pairs.get(key) ?? 0) + 1);
    }
    expect(pairs.size).toBe(12);
    for (const arena of ['ridge', 'foundry', 'reactor']) {
      for (const mode of ['domination', 'artifact', 'survival', 'crystal']) {
        expect(pairs.get(arena + '/' + mode), arena + '/' + mode).toBeGreaterThanOrEqual(1);
      }
    }

    setLocale('en');
    const warden = requireCampaignMission('foundry-warden');
    expect(warden.title).toBe('Furnace Warden');
    expect(warden.goal).toContain('Warden');
    expect(warden.radio[1]?.speaker).toBe('Voss');
    expect(warden.lessons[4]?.title).toBe('THE WARDEN');
    expect(warden.debrief.victoryTitle).toBe('WARDEN FELLED');
    expect(JSON.stringify(warden)).not.toMatch(/[\u0400-\u04FF]/);

    const loops = requireCampaignMission('three-loops');
    expect(loops.title).toBe('Three Loops');
    expect(loops.lessons.map((lesson) => lesson.title)).toEqual(['THE CROWN', 'CAPTURE', 'HOLD', 'IMPULSE']);
    expect(loops.debrief.victoryTitle).toBe('CIRCUIT BROKEN');
    expect(JSON.stringify(loops)).not.toMatch(/[\u0400-\u04FF]/);

    const mold = requireCampaignMission('heart-mold');
    expect(mold.title).toBe('Heart in the Mold');
    expect(mold.lessons.map((lesson) => lesson.title)).toEqual([
      'THE LAST MOLD',
      'THE ECHO HEART',
      'OVERDRIVE',
      'HOLD THE LINE',
    ]);
    expect(mold.debrief.victoryTitle).toBe('CODE ASSEMBLED');
    expect(JSON.stringify(mold)).not.toMatch(/[\u0400-\u04FF]/);

    const finale = requireCampaignMission('cold-shutdown');
    expect(finale.title).toBe('Cold Shutdown');
    expect(finale.goal).toContain('70 points');
    expect(finale.lessons.map((lesson) => lesson.title)).toEqual([
      'BLUE BASES',
      'BREAK THE CRATE',
      'DELIVERY',
      'OVERDRIVE',
      'FINAL PUSH',
    ]);
    expect(finale.debrief.victoryTitle).toBe('THE WATCH IS OVER');
    expect(finale.debrief.victoryText).toContain('thank you for opening the door');
    expect(finale.debrief.defeatTitle).toBe('THE LOOP RUNS AWAY');
    expect(JSON.stringify(finale)).not.toMatch(/[\u0400-\u04FF]/);
  });
});
