import { afterEach, describe, expect, it } from 'vitest';
import { createMatch } from '../battle/match/match';
import { createMatchKernel } from '../battle/kernel/match-kernel';
import { configureRobot } from '../battle/modes/rounds';
import { conditionMet, newDirectorMemory, CampaignDirector, type DirectorMemory } from './director';
import { getCampaignMission, requireCampaignMission } from './campaign';
import type { CampaignCondition, CampaignMission, CampaignMissionId } from './campaign.types';
import type { CombatBonus, MatchState } from '../battle/match/model';
import { resetLocale, setLocale } from '../../i18n';

function actTwo(id: CampaignMissionId): CampaignMission {
  const mission = getCampaignMission(id, 'ru');
  if (!mission) throw new Error('missing mission ' + id);
  return mission;
}

function bonusFor(mission: CampaignMission): CombatBonus {
  return {
    role: 0,
    weaponFactor: 1,
    max: 300,
    shieldCap: 250,
    difficulty: mission.difficulty,
  };
}

function legacyMatch(mission: CampaignMission, now = 5000) {
  return createMatch(
    0,
    () => {},
    undefined,
    bonusFor(mission),
    mission.mode,
    mission.levelId,
    [],
    null,
    { random: () => 0.5, now: () => now },
    mission.rules,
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
      if (!state.round) throw new Error('wave condition requires rounds');
      state.round.index = condition.index;
      return 0;
    case 'boss-down':
      state.p.bosses = 1;
      return 0;
  }
}

function assertConditionsReachable(mission: CampaignMission, state: MatchState): void {
  const memory = newDirectorMemory(state);
  const conditions: CampaignCondition[] = [
    ...mission.lessons.map((lesson) => lesson.done),
    ...mission.radio.map((line) => line.when),
  ];
  for (const condition of conditions) {
    if (condition.kind === 'moved') state.p.x = memory.startX;
    if (condition.kind === 'shots') state.shots = 0;
    if (condition.kind === 'ability') {
      state.p.activeCD[0] = 0;
      memory.ability = false;
    }
    if (condition.kind === 'score-ratio') state.score[0] = 0;
    if (condition.kind === 'wave' && state.round) state.round.index = 1;
    if (condition.kind === 'boss-down') state.p.bosses = 0;
    expect(conditionMet(condition, state, memory, 0), condition.kind).toBe(false);
    const elapsed = applyCondition(condition, state, memory);
    expect(conditionMet(condition, state, memory, elapsed), condition.kind).toBe(true);
  }
}

function walkLessons(mission: CampaignMission): string[] {
  const state = legacyMatch(mission).state;
  const memory = newDirectorMemory(state);
  const director = new CampaignDirector(mission, state);
  const visited: string[] = [];
  for (const lesson of mission.lessons) {
    expect(director.feedback.lesson?.id, visited.join(' → ')).toBe(lesson.id);
    visited.push(lesson.id);
    const elapsed = applyCondition(lesson.done, state, memory);
    const feedback = director.update(state);
    expect(feedback.lesson?.id ?? null, lesson.id).not.toBe(lesson.id);
    if (lesson.done.kind === 'elapsed') {
      // elapsed-based lessons depend on the director's own simulation delta; new missions do not use them for lessons.
      expect(elapsed).toBeGreaterThan(0);
    }
  }
  expect(director.feedback.lesson).toBeNull();
  expect(director.feedback.lessonDone).toBe(mission.lessons.length);
  return visited;
}

afterEach(() => {
  resetLocale();
});

describe('Act II missions playability', () => {
  it('creates both new missions through kernel and legacy match paths with valid modes, levels, modifiers and difficulty', () => {
    for (const id of ['iron-tide', 'broken-signal'] as const) {
      const mission = actTwo(id);
      expect(mission.act).toBe(2);
      expect(mission.levelId).toBe('ridge');
      expect(mission.index).toBeGreaterThan(4);
      expect(mission.opening.length).toBeGreaterThanOrEqual(3);
      expect(mission.opening.length).toBeLessThanOrEqual(4);
      expect(mission.lessons.length).toBeGreaterThanOrEqual(3);
      expect(mission.lessons.length).toBeLessThanOrEqual(5);
      expect(mission.radio.length).toBeGreaterThanOrEqual(3);
      expect(mission.radio.length).toBeLessThanOrEqual(5);

      const kernel = createMatchKernel({
        seed: 7,
        hero: 0,
        mode: mission.mode,
        levelId: mission.levelId,
        bonus: bonusFor(mission),
        modifiers: mission.rules,
        humans: [{ index: 0 }],
      });
      expect(kernel.snapshot().mode).toBe(mission.mode);
      expect(kernel.snapshot().levelId).toBe('ridge');
      expect(kernel.snapshot().timeLimit).toBe(mission.rules.seconds);
      expect(kernel.snapshot().scoreLimit).toBe(mission.rules.limit ?? 0);
      for (let tick = 0; tick < 30; tick += 1) {
        kernel.step({ 0: { move: tick < 10 ? 1 : 0, fire: tick > 5 } });
      }
      expect(kernel.tick).toBe(30);
      expect(kernel.finished).toBe(false);

      const match = legacyMatch(mission);
      const initial = match.state;
      expect(initial.gameType).toBe(mission.mode);
      expect(initial.modeSeconds).toBe(mission.rules.seconds);
      expect(initial.modeLimit).toBe(mission.rules.limit);
      for (let tick = 0; tick < 30; tick += 1) match.step(1 / 60, { K: { KeyD: tick < 10 }, fire: tick > 5 });
      expect(match.state.modeSeconds).toBe(mission.rules.seconds);
      expect(match.state.round?.difficulty ?? initial.round?.difficulty ?? mission.difficulty).toBe(
        mission.difficulty,
      );
    }
  });

  it('iron-tide is a harder, distinct artifact mission with a higher achievable limit, shorter timer and stronger surge', () => {
    const breach = actTwo('breach');
    const iron = actTwo('iron-tide');
    expect(iron.mode).toBe('artifact');
    expect(iron.title).toBe('Железный прилив');
    expect(iron.opening.length).toBe(3);
    expect(iron.opening.every((slide) => typeof slide.backdrop === 'string')).toBe(true);
    expect(iron.opening.some((slide) => slide.hero !== undefined)).toBe(true);
    expect(iron.rules.seconds).toBe(360);
    expect(iron.rules.limit).toBe(45);
    expect(iron.rules.surge).toEqual({ interval: 12, warning: 2, damage: 34, push: 300 });
    expect(iron.difficulty).toBe(1);
    expect(iron.rules.seconds).toBeLessThan(breach.rules.seconds ?? 0);
    expect(iron.rules.limit).toBeGreaterThan(breach.rules.limit ?? 0);
    expect(iron.rules.surge?.interval).toBeLessThan(breach.rules.surge?.interval ?? 0);
    expect(iron.rules.surge?.warning).toBeLessThan(breach.rules.surge?.warning ?? 0);
    expect(iron.rules.surge?.damage).toBeGreaterThan(breach.rules.surge?.damage ?? 0);
    expect(iron.rules.surge?.push).toBeGreaterThan(breach.rules.surge?.push ?? 0);
    // Each point needs six seconds of holding the relic: 45 points need 270s of 360s.
    expect((iron.rules.limit ?? 0) * 6).toBe(270);
    expect((iron.rules.limit ?? 0) * 6).toBeLessThan(iron.rules.seconds ?? 0);
    expect((breach.rules.limit ?? 0) * 6).toBeLessThan((iron.rules.limit ?? 0) * 6);

    const match = legacyMatch(iron);
    const state = match.state;
    expect(state.objective?.artifact).toBe(true);
    expect(state.modeLimit).toBe(45);
    expect(state.modeSeconds).toBe(360);
    expect(state.surge).toBeDefined();
    expect(state.surge?.timer ?? Infinity).toBeLessThanOrEqual(10);
    expect(state.surge?.warning).toBe(false);
    // The turbine surge actually fires and repeats during a short real simulation window.
    const initialSurge = state.surge?.timer ?? 0;
    for (let tick = 0; tick < 130; tick += 1) match.step(0.1, {});
    expect(state.surge).toBeDefined();
    expect(state.surge?.timer ?? 0).toBeGreaterThan(0);
    expect(state.surge?.timer ?? Infinity).toBeLessThanOrEqual(12);
    expect(initialSurge).toBe(10);

    const kinds = new Set([
      ...iron.lessons.map((lesson) => lesson.done.kind),
      ...iron.radio.map((line) => line.when.kind),
    ]);
    expect([...kinds].sort()).toEqual(['ability', 'elapsed', 'moved', 'score-ratio']);
    for (const condition of [...iron.lessons.map((l) => l.done), ...iron.radio.map((r) => r.when)]) {
      if (condition.kind === 'score-ratio') {
        expect(condition.ratio).toBeGreaterThan(0);
        expect(condition.ratio).toBeLessThanOrEqual(1);
        expect(condition.ratio * (iron.rules.limit ?? 0)).toBeLessThanOrEqual(iron.rules.limit ?? 0);
      }
    }
    assertConditionsReachable(iron, legacyMatch(iron, 5100).state);
    expect(walkLessons(iron)).toEqual(['wade', 'mark', 'surge', 'hold']);
  });

  it('broken-signal is a harder survival mission: shorter timer, difficulty 1, fewer revives and a real wave-five boss', () => {
    const colossus = actTwo('colossus');
    const signal = actTwo('broken-signal');
    expect(signal.mode).toBe('survival');
    expect(signal.rules).toEqual({ seconds: 420 });
    expect(signal.difficulty).toBe(1);
    expect(signal.rules.seconds).toBeLessThan(colossus.rules.seconds ?? 0);
    expect(signal.difficulty).toBeGreaterThan(colossus.difficulty);
    expect(signal.opening.length).toBe(3);
    expect(signal.opening.some((slide) => slide.hero !== undefined)).toBe(true);

    const hard = legacyMatch(signal);
    const state = hard.state;
    expect(state.round).not.toBeNull();
    expect(state.round?.siege).toBe(true);
    expect(state.round?.index).toBe(1);
    expect(state.round?.difficulty).toBe(1);
    expect(state.round?.revives).toBe(3);
    expect(state.modeSeconds).toBe(420);
    expect(state.surge).toBeUndefined();

    const normal = legacyMatch(colossus, 5200);
    expect(normal.state.round?.difficulty).toBe(0);
    expect(normal.state.round?.revives).toBe(5);
    expect(normal.state.round?.revives ?? 0).toBeGreaterThan(state.round?.revives ?? 0);

    // Survival wave five really is the Colossus boss wave: configureRobot marks slot 4 as boss.
    if (!state.round) throw new Error('missing survival round');
    state.round.index = 5;
    const slot = state.P[7];
    if (!slot) throw new Error('missing survival robot slot');
    configureRobot(slot, state.round);
    expect(slot.robot).toBe('boss');
    expect(state.round.revives).toBe(3);

    const kinds = new Set([
      ...signal.lessons.map((lesson) => lesson.done.kind),
      ...signal.radio.map((line) => line.when.kind),
    ]);
    expect([...kinds].sort()).toEqual(['ability', 'boss-down', 'elapsed', 'moved', 'shots', 'wave']);
    assertConditionsReachable(signal, legacyMatch(signal, 5300).state);
    expect(walkLessons(signal)).toEqual(['reposition', 'suppress', 'overdrive', 'third-wave', 'core']);
    // A short real simulation run remains stable with the Act II survival rules.
    for (let tick = 0; tick < 60; tick += 1) hard.step(1 / 60, {});
    expect(state.modeSeconds).toBe(420);
    expect(state.round?.difficulty).toBe(1);
  });

  it('keeps the Act I difficulty/rule baseline intact while adding the two Act II entries', () => {
    expect(actTwo('breach').rules).toEqual({
      seconds: 480,
      limit: 40,
      surge: { interval: 16, warning: 2.6, damage: 28, push: 240 },
    });
    expect(actTwo('colossus').rules).toEqual({ seconds: 480 });
    expect(actTwo('colossus').difficulty).toBe(0);
    expect(actTwo('colossus').act).toBe(1);
    expect(actTwo('quiet-hour').act).toBe(1);
    expect(actTwo('quiet-hour').rules).toEqual({ seconds: 420, limit: 60 });
  });

  it('localizes Act II briefing content and director feedback in English', () => {
    setLocale('en');
    const iron = requireCampaignMission('iron-tide');
    expect(iron.title).toBe('Iron Tide');
    expect(iron.lessons.map((lesson) => lesson.id)).toEqual(['wade', 'mark', 'surge', 'hold']);
    expect(iron.radio.map((line) => line.id)).toEqual(['welcome', 'first-pulse', 'pressure', 'tide']);
    const state = legacyMatch(iron).state;
    const director = new CampaignDirector(iron, state);
    const feedback = director.update(state);
    expect(feedback.missionTitle).toBe('Iron Tide');
    expect(feedback.lesson?.title).toBe('KNEE-DEEP');
    expect(feedback.goal).toContain('45 points');
    expect(JSON.stringify(feedback)).not.toMatch(/[\u0400-\u04FF]/);

    const signal = requireCampaignMission('broken-signal');
    expect(signal.title).toBe('Broken Signal');
    expect(signal.lessons.map((lesson) => lesson.id)).toEqual([
      'reposition',
      'suppress',
      'overdrive',
      'third-wave',
      'core',
    ]);
    expect(signal.radio.map((line) => line.speaker)).toEqual(['Reef', 'Voss', 'Reef', 'Reef']);
    expect(JSON.stringify(signal)).not.toMatch(/[\u0400-\u04FF]/);
  });
});
