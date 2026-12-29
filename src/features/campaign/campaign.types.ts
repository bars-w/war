import type { GameMode, MatchModifiers } from '../battle/match/model';

/** Stable mission identifiers used in profiles and DOM ids. */
export type CampaignMissionId =
  | 'first-watch'
  | 'breach'
  | 'colossus'
  | 'quiet-hour'
  | 'iron-tide'
  | 'broken-signal'
  | 'white-heat'
  | 'reactor-loop'
  | 'casting-cores'
  | 'core-echo'
  | 'foundry-warden'
  | 'three-loops'
  | 'heart-mold'
  | 'cold-shutdown';

/** Story acts: Act I is the original four shifts, Act II adds ridge/foundry, Act III ends in the reactor's cold shutdown. */
export type CampaignAct = 1 | 2 | 3;

export interface CampaignProgress {
  readonly version: 1;
  readonly completed: CampaignMissionId[];
  readonly seen: string[];
}

export type CampaignBackdrop = 'summit' | 'station' | 'rooms' | 'hangar' | 'ridge';

export interface CampaignSlide {
  readonly kicker: string;
  readonly title: string;
  readonly text: string;
  readonly backdrop: CampaignBackdrop;
  /** Optional hero portrait index from roster slots. */
  readonly hero?: number;
}

export type CampaignCondition =
  | { readonly kind: 'elapsed'; readonly seconds: number }
  | { readonly kind: 'moved'; readonly distance: number }
  | { readonly kind: 'airborne' }
  | { readonly kind: 'shots'; readonly count: number }
  | { readonly kind: 'ability' }
  | { readonly kind: 'captures'; readonly count: number }
  | { readonly kind: 'in-point' }
  | { readonly kind: 'score-ratio'; readonly ratio: number }
  | { readonly kind: 'wave'; readonly index: number }
  | { readonly kind: 'boss-down' };

export interface CampaignLesson {
  readonly id: string;
  readonly title: string;
  readonly keys: string;
  readonly body: string;
  readonly done: CampaignCondition;
}

export interface CampaignRadio {
  readonly id: string;
  readonly speaker: string;
  readonly text: string;
  readonly when: CampaignCondition;
}

export interface CampaignDebrief {
  readonly victoryTitle: string;
  readonly victoryText: string;
  readonly defeatTitle: string;
  readonly defeatText: string;
}

export interface CampaignMission {
  readonly id: CampaignMissionId;
  readonly index: number;
  readonly act: CampaignAct;
  readonly title: string;
  readonly mode: GameMode;
  readonly levelId: string;
  readonly rules: MatchModifiers;
  readonly difficulty: 0 | 1 | 2;
  readonly premise: string;
  readonly goal: string;
  readonly opening: readonly CampaignSlide[];
  readonly lessons: readonly CampaignLesson[];
  readonly radio: readonly CampaignRadio[];
  readonly debrief: CampaignDebrief;
}

export interface CampaignRadioLine {
  readonly id: string;
  readonly speaker: string;
  readonly text: string;
}

export interface CampaignFeedback {
  readonly missionId: CampaignMissionId;
  readonly missionIndex: number;
  readonly missionTitle: string;
  readonly goal: string;
  readonly lesson: CampaignLesson | null;
  readonly lessonDone: number;
  readonly lessonCount: number;
  readonly radio: CampaignRadioLine | null;
}
