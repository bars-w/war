import { afterEach, describe, expect, it } from 'vitest';
import { createMatch } from '../battle/match/match';
import { createMatchKernel } from '../battle/kernel/match-kernel';
import { strikeCrate } from '../battle/modes/objectives';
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

function legacyMatch(target: CampaignMission, now = 8000) {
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
    case 'in-point':
      return 0;
    case 'score-ratio': {
      const limit = state.modeLimit ?? 0;
      if (limit <= 0) throw new Error('score-ratio requires a mode limit');
      state.score[0] = Math.ceil(condition.ratio * limit);
      return 0;
    }
    case 'wave':
      return 0;
    case 'boss-down':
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
    case 'score-ratio':
      state.score[0] = 0;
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

describe('Act III missions 9-10 (foundry crystal / reactor artifact)', () => {
  it('casting-cores is a foundry crystal mission with nightmare heat surges and reachable collection rules', () => {
    const casting = mission('casting-cores');
    const quiet = mission('quiet-hour');
    expect(casting.id).toBe('casting-cores');
    expect(casting.index).toBe(9);
    expect(casting.act).toBe(3);
    expect(casting.levelId).toBe('foundry');
    expect(casting.mode).toBe('crystal');
    expect(casting.difficulty).toBe(2);
    expect(casting.rules).toEqual({
      seconds: 360,
      limit: 45,
      surge: { interval: 15, warning: 2.1, damage: 26, push: 220 },
    });
    expect(casting.rules.seconds).toBeLessThan(quiet.rules.seconds ?? 0);
    expect(casting.rules.limit).toBeLessThan(quiet.rules.limit ?? 0);
    expect(casting.difficulty).toBeGreaterThan(quiet.difficulty);
    expect(casting.opening).toHaveLength(3);
    expect(casting.lessons.map((lesson) => lesson.id)).toEqual(['floor', 'crate', 'deliver', 'heat']);
    expect(casting.radio.map((line) => line.id)).toEqual(['welcome', 'first-core', 'half', 'almost']);

    const kernel = createMatchKernel({
      seed: 31,
      hero: 0,
      mode: casting.mode,
      levelId: casting.levelId,
      bonus: bonusFor(casting),
      modifiers: casting.rules,
      humans: [{ index: 0 }],
    });
    const start = kernel.snapshot();
    expect(start.mode).toBe('crystal');
    expect(start.levelId).toBe('foundry');
    expect(start.timeLimit).toBe(360);
    expect(start.scoreLimit).toBe(45);
    expect(start.objective?.artifact).toBe(false);
    expect(start.objective?.crates.map((crate) => crate.x)).toEqual([1730, 2520, 3310]);
    expect(start.objective?.crates.map((crate) => crate.value)).toEqual([3, 10, 3]);
    expect(start.objective?.bases.map((base) => base.x)).toEqual([250, 4790]);
    expect(start.surge).not.toBeNull();
    for (let tick = 0; tick < 360; tick += 1) {
      kernel.step({
        0: {
          move: tick < 120 ? 1 : tick < 240 ? -1 : 0,
          aimX: 2520 + 220 * Math.sin(tick / 24),
          aimY: 760 + 50 * Math.cos(tick / 17),
          fire: tick % 4 === 0,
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
    for (const crate of after.objective?.crates ?? []) {
      expect(Number.isFinite(crate.x + crate.y + crate.hp)).toBe(true);
    }

    const match = legacyMatch(casting);
    const state = match.state;
    expect(state.level.id).toBe('foundry');
    expect(state.level.width).toBe(5040);
    expect(state.gameType).toBe('crystal');
    expect(state.modeSeconds).toBe(360);
    expect(state.modeLimit).toBe(45);
    expect(state.objective?.artifact).toBe(false);
    expect(state.objective?.crates.map((crate) => crate.value)).toEqual([3, 10, 3]);
    expect(state.objective?.bases.map((base) => base.x)).toEqual([250, 4790]);
    expect(state.surge).toBeDefined();
    expect(state.surge?.timer).toBeLessThanOrEqual(10);
    for (let tick = 0; tick < 100; tick += 1) match.step(0.1, {});
    expect(match.state.surge?.timer ?? 99).toBeLessThan(10);

    // Controlled real objective simulation on the foundry geometry:
    // break a crate with the real strikeCrate path, pick up the dropped core and deliver it to the blue base.
    const controlled = legacyMatch(casting, 8100);
    const cs = controlled.state;
    for (const fighter of cs.P.slice(1)) fighter.dead = 1e9;
    const objective = cs.objective;
    if (!objective) throw new Error('missing foundry crystal objective');
    const crate = objective.crates[0];
    if (!crate) throw new Error('missing foundry crate');
    expect(strikeCrate(objective, crate.x, crate.y - 24, 1000, 0, () => {}, cs.level)).toBe(true);
    const dropped = objective.loot[0];
    if (!dropped || dropped.x === undefined || dropped.y === undefined) {
      throw new Error('crate did not drop a core');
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
      ...casting.lessons.map((lesson) => lesson.done.kind),
      ...casting.radio.map((line) => line.when.kind),
    ]);
    expect([...kinds].sort()).toEqual(['ability', 'elapsed', 'moved', 'score-ratio', 'shots']);
    assertConditionsReachable(casting, legacyMatch(casting, 8200).state);
    expect(walkLessons(casting)).toEqual(['floor', 'crate', 'deliver', 'heat']);
  });

  it('core-echo is a reactor artifact mission with a reactive surge, a reachable 32-point limit and controlled resonance scoring', () => {
    const echo = mission('core-echo');
    expect(echo.id).toBe('core-echo');
    expect(echo.index).toBe(10);
    expect(echo.act).toBe(3);
    expect(echo.levelId).toBe('reactor');
    expect(echo.mode).toBe('artifact');
    expect(echo.difficulty).toBe(2);
    expect(echo.rules).toEqual({
      seconds: 300,
      limit: 32,
      surge: { interval: 14, warning: 2, damage: 28, push: 260 },
    });
    // Every point needs six seconds of holding: 32 × 6 = 192s of the 300s timer.
    expect((echo.rules.limit ?? 0) * 6).toBe(192);
    expect((echo.rules.limit ?? 0) * 6).toBeLessThan(echo.rules.seconds ?? 0);
    expect(echo.opening).toHaveLength(3);
    expect(echo.lessons.map((lesson) => lesson.id)).toEqual(['crown', 'echo', 'pulse', 'hold']);
    expect(echo.radio.map((line) => line.id)).toEqual(['welcome', 'first-pulse', 'pressure', 'final']);

    const kernel = createMatchKernel({
      seed: 37,
      hero: 0,
      mode: echo.mode,
      levelId: echo.levelId,
      bonus: bonusFor(echo),
      modifiers: echo.rules,
      humans: [{ index: 0 }],
    });
    const start = kernel.snapshot();
    expect(start.mode).toBe('artifact');
    expect(start.levelId).toBe('reactor');
    expect(start.timeLimit).toBe(300);
    expect(start.scoreLimit).toBe(32);
    expect(start.objective?.artifact).toBe(true);
    expect(start.objective?.crates).toHaveLength(0);
    expect(start.objective?.loot).toHaveLength(1);
    expect(start.objective?.bases.map((base) => base.x)).toEqual([250, 4230]);
    expect(start.surge).not.toBeNull();
    for (let tick = 0; tick < 360; tick += 1) {
      kernel.step({
        0: {
          move: tick < 100 ? 1 : tick < 200 ? -1 : 0,
          aimX: 2240 + 220 * Math.sin(tick / 22),
          aimY: 690 + 70 * Math.cos(tick / 15),
          fire: tick % 4 === 0,
          jump: tick === 40,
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

    const match = legacyMatch(echo);
    const state = match.state;
    expect(state.level.id).toBe('reactor');
    expect(state.level.width).toBe(4480);
    expect(state.gameType).toBe('artifact');
    expect(state.modeSeconds).toBe(300);
    expect(state.modeLimit).toBe(32);
    expect(state.objective?.artifact).toBe(true);
    expect(state.objective?.loot).toHaveLength(1);
    expect(state.objective?.bases.map((base) => base.x)).toEqual([250, 4230]);
    expect(state.surge).toBeDefined();
    expect(state.surge?.timer).toBeLessThanOrEqual(10);
    for (let tick = 0; tick < 100; tick += 1) match.step(0.1, {});
    expect(match.state.surge?.timer ?? 99).toBeLessThan(10);

    // Controlled real artifact simulation: pick up the relic on the reactor and hold it past six seconds.
    const controlled = legacyMatch(echo, 8300);
    const cs = controlled.state;
    for (const fighter of cs.P.slice(1)) fighter.dead = 1e9;
    const objective = cs.objective;
    if (!objective) throw new Error('missing reactor artifact objective');
    const relic = objective.loot[0];
    if (!relic || relic.x === undefined || relic.y === undefined) {
      throw new Error('missing reactor relic');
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
      ...echo.lessons.map((lesson) => lesson.done.kind),
      ...echo.radio.map((line) => line.when.kind),
    ]);
    expect([...kinds].sort()).toEqual(['ability', 'elapsed', 'moved', 'score-ratio']);
    assertConditionsReachable(echo, legacyMatch(echo, 8400).state);
    expect(walkLessons(echo)).toEqual(['crown', 'echo', 'pulse', 'hold']);
  });

  it('uses a fresh mode/arena pairing for both missions and localizes them fully in English', () => {
    const combos = new Set(
      [
        'first-watch',
        'breach',
        'colossus',
        'quiet-hour',
        'iron-tide',
        'broken-signal',
        'white-heat',
        'reactor-loop',
      ].map((id) => {
        const prior = mission(id as CampaignMissionId);
        return prior.levelId + '/' + prior.mode;
      }),
    );
    expect(combos.has('foundry/crystal')).toBe(false);
    expect(combos.has('reactor/artifact')).toBe(false);
    expect(mission('casting-cores').levelId + '/' + mission('casting-cores').mode).toBe('foundry/crystal');
    expect(mission('core-echo').levelId + '/' + mission('core-echo').mode).toBe('reactor/artifact');
    expect(mission('casting-cores').act).toBe(3);
    expect(mission('core-echo').act).toBe(3);

    setLocale('en');
    const casting = requireCampaignMission('casting-cores');
    expect(casting.title).toBe('Casting Cores');
    expect(casting.lessons.map((lesson) => lesson.title)).toEqual([
      'CASTING FLOOR',
      'BREAK THE CRATE',
      'BLUE BASE',
      'OVERDRIVE',
    ]);
    expect(casting.radio[3]?.text).toContain('resonating with the reactor');
    expect(JSON.stringify(casting)).not.toMatch(/[\u0400-\u04FF]/);

    const echo = requireCampaignMission('core-echo');
    expect(echo.title).toBe('Core Echo');
    expect(echo.lessons.map((lesson) => lesson.title)).toEqual([
      'THE CROWN',
      'THE ECHO',
      'IMPULSE',
      'HOLD THE LINE',
    ]);
    expect(echo.debrief.victoryTitle).toBe('SILENCE ON AIR');
    expect(echo.debrief.defeatTitle).toBe('SIGNAL WENT DEEP');
    expect(JSON.stringify(echo)).not.toMatch(/[\u0400-\u04FF]/);
  });
});
