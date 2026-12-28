import { inside, rules } from '../battle/modes/domination';
import type {
  CampaignCondition,
  CampaignFeedback,
  CampaignMission,
  CampaignRadio,
  CampaignRadioLine,
} from './campaign.types';
import type { MatchState } from '../battle/match/model';

export interface DirectorMemory {
  startX: number;
  airborne: boolean;
  ability: boolean;
}

export function newDirectorMemory(state: Readonly<MatchState>): DirectorMemory {
  return {
    startX: state.p.x,
    airborne: !state.p.ground,
    ability: (state.p.activeCD[0] ?? 0) > 0,
  };
}

export function conditionMet(
  condition: CampaignCondition,
  state: Readonly<MatchState>,
  memory: DirectorMemory,
  elapsed: number,
): boolean {
  switch (condition.kind) {
    case 'elapsed':
      return elapsed >= condition.seconds;
    case 'moved':
      return Math.abs(state.p.x - memory.startX) >= condition.distance;
    case 'airborne':
      return memory.airborne || !state.p.ground;
    case 'shots':
      return state.shots >= condition.count;
    case 'ability':
      return memory.ability || (state.p.activeCD[0] ?? 0) > 0;
    case 'captures':
      return state.captures >= condition.count;
    case 'in-point':
      return Boolean(state.control?.points.some((zone) => inside(state.p, zone)));
    case 'score-ratio': {
      const limit = state.modeLimit ?? rules[state.gameType].limit ?? 0;
      if (limit <= 0) return false;
      return (state.score[0] ?? 0) / limit >= condition.ratio;
    }
    case 'wave':
      return (state.round?.index ?? 0) >= condition.index;
    case 'boss-down':
      return (state.p.bosses ?? 0) > 0;
  }
}

interface ActiveLine {
  line: CampaignRadio;
  remaining: number;
}

const RADIO_SECONDS = 5.2;

/**
 * Pure per-attempt director for a campaign mission. It owns only presentation
 * state (lesson index, fired radio beats) and never mutates MatchState.
 */
export class CampaignDirector {
  readonly mission: CampaignMission;
  private readonly memory: DirectorMemory;
  private lessonIndex = 0;
  private readonly fired = new Set<string>();
  private readonly queue: CampaignRadio[] = [];
  private readonly spoken: CampaignRadioLine[] = [];
  private active: ActiveLine | null = null;
  private lastT: number | undefined;
  private elapsed = 0;

  constructor(mission: CampaignMission, state: Readonly<MatchState>) {
    this.mission = mission;
    this.memory = newDirectorMemory(state);
  }

  get feedback(): CampaignFeedback {
    const lesson = this.mission.lessons[this.lessonIndex] ?? null;
    let radio: CampaignRadioLine | null = null;
    if (this.active) {
      radio = {
        id: this.active.line.id,
        speaker: this.active.line.speaker,
        text: this.active.line.text,
      };
    }
    return {
      missionId: this.mission.id,
      missionIndex: this.mission.index,
      missionTitle: this.mission.title,
      goal: this.mission.goal,
      lesson,
      lessonDone: this.lessonIndex,
      lessonCount: this.mission.lessons.length,
      radio,
    };
  }

  /** Radio lines already delivered in this attempt, in display order. */
  get log(): readonly CampaignRadioLine[] {
    return this.spoken;
  }

  update(state: Readonly<MatchState>): CampaignFeedback {
    const dt = this.lastT === undefined ? 0 : Math.max(0, this.lastT - state.t);
    this.lastT = state.t;
    this.elapsed += dt;
    if (!state.p.ground) this.memory.airborne = true;
    if ((state.p.activeCD[0] ?? 0) > 0) this.memory.ability = true;

    while (
      this.lessonIndex < this.mission.lessons.length &&
      conditionMet(
        this.mission.lessons[this.lessonIndex]?.done ?? { kind: 'elapsed', seconds: 0 },
        state,
        this.memory,
        this.elapsed,
      )
    ) {
      this.lessonIndex += 1;
    }

    for (const line of this.mission.radio) {
      if (this.fired.has(line.id)) continue;
      if (conditionMet(line.when, state, this.memory, this.elapsed)) {
        this.fired.add(line.id);
        this.queue.push(line);
      }
    }

    if (this.active) {
      this.active.remaining -= dt;
      if (this.active.remaining <= 0) this.active = null;
    }
    if (!this.active && this.queue.length > 0) {
      const line = this.queue.shift();
      if (line) {
        this.active = { line, remaining: RADIO_SECONDS };
        this.spoken.push({ id: line.id, speaker: line.speaker, text: line.text });
      }
    }
    return this.feedback;
  }
}
