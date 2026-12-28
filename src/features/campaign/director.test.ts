import { describe, expect, it } from 'vitest';
import { CampaignDirector, conditionMet, newDirectorMemory } from './director';
import { CAMPAIGN_MISSIONS } from './campaign.data';
import { createMatch } from '../battle/match/match';
import type { CampaignCondition, CampaignMission, CampaignMissionId } from './campaign.types';
import type { MatchState } from '../battle/match/model';

function mission(id: CampaignMissionId): CampaignMission {
  const found = CAMPAIGN_MISSIONS.find((m) => m.id === id);
  if (!found) throw new Error('Missing mission ' + id);
  return found;
}

function baseState(mode = mission('first-watch').mode): MatchState {
  return createMatch(0, () => {}, undefined, undefined, mode, 'ridge', [], null, {
    random: () => 0.5,
    now: () => 1000,
  }).state;
}

describe('campaign conditions', () => {
  it('evaluates movement, airborne, shots, ability, captures and zone presence', () => {
    const state = baseState();
    const memory = newDirectorMemory(state);
    const start = state.p.x;
    state.p.x = start + 50;
    expect(conditionMet({ kind: 'moved', distance: 100 }, state, memory, 0)).toBe(false);
    state.p.x = start + 120;
    expect(conditionMet({ kind: 'moved', distance: 100 }, state, memory, 0)).toBe(true);
    expect(conditionMet({ kind: 'airborne' }, state, memory, 0)).toBe(false);
    memory.airborne = true;
    expect(conditionMet({ kind: 'airborne' }, state, memory, 0)).toBe(true);
    state.shots = 2;
    expect(conditionMet({ kind: 'shots', count: 1 }, state, memory, 0)).toBe(true);
    expect(conditionMet({ kind: 'shots', count: 3 }, state, memory, 0)).toBe(false);
    expect(conditionMet({ kind: 'ability' }, state, memory, 0)).toBe(false);
    state.p.activeCD[0] = 20;
    expect(conditionMet({ kind: 'ability' }, state, memory, 0)).toBe(true);
    state.captures = 1;
    expect(conditionMet({ kind: 'captures', count: 1 }, state, memory, 0)).toBe(true);
    expect(conditionMet({ kind: 'captures', count: 2 }, state, memory, 0)).toBe(false);
  });

  it('evaluates zone, score ratio, wave and boss conditions against the live state', () => {
    const state = baseState('domination');
    const memory = newDirectorMemory(state);
    const zone = state.control?.points[0];
    if (!zone) throw new Error('Missing control point');
    state.p.x = zone.x;
    state.p.y = zone.y;
    expect(conditionMet({ kind: 'in-point' }, state, memory, 0)).toBe(true);
    state.p.x = 100;
    expect(conditionMet({ kind: 'in-point' }, state, memory, 0)).toBe(false);
    state.modeLimit = 300;
    state.score = [150, 0];
    expect(conditionMet({ kind: 'score-ratio', ratio: 0.5 }, state, memory, 0)).toBe(true);
    expect(conditionMet({ kind: 'score-ratio', ratio: 0.9 }, state, memory, 0)).toBe(false);
    state.round = {
      siege: true,
      index: 5,
      rest: 0,
      waiting: false,
      difficulty: 0,
      revives: 0,
      bomb: null,
      alarm: 5,
    };
    expect(conditionMet({ kind: 'wave', index: 5 }, state, memory, 0)).toBe(true);
    expect(conditionMet({ kind: 'wave', index: 6 }, state, memory, 0)).toBe(false);
    expect(conditionMet({ kind: 'boss-down' }, state, memory, 0)).toBe(false);
    state.p.bosses = 1;
    expect(conditionMet({ kind: 'boss-down' }, state, memory, 0)).toBe(true);
  });

  it('uses elapsed simulation time rather than wall clock', () => {
    const state = baseState();
    const memory = newDirectorMemory(state);
    const condition: CampaignCondition = { kind: 'elapsed', seconds: 2.5 };
    expect(conditionMet(condition, state, memory, 2.49)).toBe(false);
    expect(conditionMet(condition, state, memory, 2.5)).toBe(true);
  });
});

describe('CampaignDirector', () => {
  it('advances lessons sequentially and reports the first unfinished one', () => {
    const m = mission('first-watch');
    const state = baseState();
    const director = new CampaignDirector(m, state);
    const initial = director.update(state);
    expect(initial.lesson?.id).toBe('move');
    expect(initial.lessonDone).toBe(0);
    expect(initial.lessonCount).toBe(5);

    const moved = { ...state, p: state.p };
    moved.p.x += 120;
    expect(director.update(moved).lesson?.id).toBe('jump');

    // Firing before the jump lesson is done must not skip the sequence.
    const shotEarly = { ...moved, shots: 1 };
    expect(director.update(shotEarly).lesson?.id).toBe('jump');

    shotEarly.p.ground = false;
    expect(director.update(shotEarly).lesson?.id).toBe('ability');
    expect(director.update(shotEarly).lesson?.id).toBe('ability');
    shotEarly.p.activeCD[0] = 20;
    expect(director.update(shotEarly).lesson?.id).toBe('zone');
    shotEarly.captures = 1;
    const done = director.update(shotEarly);
    expect(done.lesson).toBeNull();
    expect(done.lessonDone).toBe(5);
  });

  it('delivers radio lines by simulation conditions, once each, through a queue', () => {
    const m = mission('first-watch');
    const state = baseState();
    const director = new CampaignDirector(m, state);
    let t = state.t;
    const tick = (dt: number, extra: Partial<MatchState> = {}) => {
      t -= dt;
      return director.update({ ...state, ...extra, t });
    };
    expect(tick(0.4).radio).toBeNull();
    expect(tick(0.4).radio).toBeNull();
    expect(tick(0.4).radio).toBeNull();
    expect(tick(0.3).radio?.id).toBe('welcome');
    expect(director.log.map((line) => line.id)).toEqual(['welcome']);
    // The welcome line stays on screen for its display time instead of expiring instantly.
    expect(tick(0.5).radio?.id).toBe('welcome');
    for (let i = 0; i < 12; i++) tick(0.5);
    expect(tick(0.1).radio).toBeNull();

    // Moving triggers the next authored line exactly once.
    state.p.x += 180;
    expect(tick(0.1).radio?.id).toBe('moved');
    // Capturing queues the following line while the current one is still on screen.
    expect(tick(0.1, { captures: 1 }).radio?.id).toBe('moved');
    expect(tick(0.1, { captures: 1 }).radio?.id).toBe('moved');
    for (let i = 0; i < 10; i++) tick(0.5);
    expect(tick(0.1).radio?.id).toBe('first-capture');
    for (let i = 0; i < 12; i++) tick(0.5);
    expect(tick(0.1).radio).toBeNull();
  });

  it('treats second and third missions as shorter authored sequences ending in a boss lesson', () => {
    const breach = mission('breach');
    const bState = baseState('artifact');
    const bDirector = new CampaignDirector(breach, bState);
    bState.modeLimit = 40;
    bState.score = [2, 0];
    const bOut = bDirector.update(bState);
    expect(bOut.lesson).toBeNull();
    expect(bOut.lessonDone).toBe(1);

    const colossus = mission('colossus');
    const cState = baseState('survival');
    cState.round = {
      siege: true,
      index: 4,
      rest: 0,
      waiting: false,
      difficulty: 0,
      revives: 5,
      bomb: null,
      alarm: 5,
    };
    const cDirector = new CampaignDirector(colossus, cState);
    expect(cDirector.update(cState).lesson?.id).toBe('hold');
    cState.round.index = 5;
    expect(cDirector.update(cState).lesson?.id).toBe('core');
    cState.p.bosses = 1;
    expect(cDirector.update(cState).lesson).toBeNull();
  });

  it('completes the data-core lesson after the first delivered objective points', () => {
    const quiet = mission('quiet-hour');
    const qState = baseState('crystal');
    qState.modeLimit = 60;
    const qDirector = new CampaignDirector(quiet, qState);
    qState.score = [0, 0];
    const initial = qDirector.update(qState);
    expect(initial.lesson?.id).toBe('data');
    expect(initial.goal).toContain('60 очков');
    qState.score = [3, 0];
    const done = qDirector.update(qState);
    expect(done.lesson).toBeNull();
    expect(done.lessonDone).toBe(1);
  });
});
