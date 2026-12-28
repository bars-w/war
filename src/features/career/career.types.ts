import type { Loadout } from '../../data/data';
import type { GearSelection } from '../arsenal/equipment';
import type { CombatBonus, GameMode, TrialRun } from '../battle/match/model';
import type { CampaignProgress } from '../campaign/campaign.types';
import type { TrialRecords } from '../battle/modes/trial';
import type { CareerPreset, RoleState } from '../roster/classes';
import type { TrainingResistances } from '../roster/schools';

/** Career difficulty index retained by profile format v4. */
export type Difficulty = 0 | 1 | 2;

export type AdditionalStatKey =
  'returns' | 'small' | 'large' | 'carryArtifact' | 'guardArtifact' | 'escort' | 'waves' | 'bosses' | 'combo';

export type CareerStatKey =
  | AdditionalStatKey
  | 'matches'
  | 'heads'
  | 'kills'
  | 'wins'
  | 'builds'
  | 'damage'
  | 'support'
  | 'captures'
  | 'deaths'
  | 'shots'
  | 'hits'
  | 'draws'
  | 'friendly'
  | 'betrayals'
  | 'guards'
  | 'headKills'
  | 'assists'
  | 'delivered'
  | 'carried';

export type CareerStats = Record<CareerStatKey, number>;

export type BoardStatKey = 'matches' | 'damage' | 'contribution';
export type BoardType = 'daily' | 'weekly';
export type BoardDefinition = readonly [
  title: string,
  description: string,
  stat: BoardStatKey,
  target: number,
  credits: number,
  seasonXP: number,
];

export type ContractStatKey =
  | 'matches'
  | 'heads'
  | 'kills'
  | 'wins'
  | 'builds'
  | 'damage'
  | 'captures'
  | 'delivered'
  | 'carryArtifact'
  | 'guardArtifact'
  | 'waves'
  | 'bosses';

export type ContractDefinition = readonly [
  name: string,
  description: string,
  stat: ContractStatKey,
  target: number,
  reward: number,
  repeat: 0 | 1,
  icon: string,
];

export interface ContractProgress {
  current: number;
  target: number;
  reward: number;
  done: boolean;
  ready: boolean;
}

export type FeatStatKey =
  | 'matches'
  | 'wins'
  | 'headKills'
  | 'builds'
  | 'support'
  | 'captures'
  | 'guardArtifact'
  | 'returns'
  | 'waves'
  | 'bosses';

export type FeatDefinition = readonly [
  title: string,
  description: string,
  stat: FeatStatKey,
  goal: number,
  icon: string,
];

export type CatalogType = 0 | 1 | 2;
/** Primary/secondary RGB values, CSS glow colour and trim RGB. */
export type DyePalette = readonly [primary: number, secondary: number, glow: string, trim: number];
export type CatalogEntry = readonly [
  name: string,
  type: CatalogType,
  price: number,
  effect: string,
  icon: string,
  palette?: DyePalette,
];
export type PerkEntry = readonly [name: string, description: string, icon: string];

export interface AwardBase {
  title: string;
  text: string;
  icon: string;
  goal: number;
  value: number;
  earned: boolean;
}
export interface FeatAward extends AwardBase {
  unit: string;
}
export interface ClassAward extends AwardBase {
  classId: number;
}
export type Award = FeatAward | ClassAward;

export interface CareerBoard {
  id: number;
  progress: number[];
  claimed: boolean[];
}

export interface SeasonProgress {
  id: number;
  xp: number;
  claimed: number[];
}

export interface CrateDrop {
  id: number;
  duplicate: boolean;
  components: number;
}

export type TierRewardKind = 'crystals' | 'components' | 'credits';

export interface TierReward {
  readonly kind: TierRewardKind;
  readonly amount: number;
}

/** Meta progression stored under profile.meta (meta schema version 1). */
export interface CareerMetaV1 {
  version: 1;
  owned: number[];
  components: number;
  crystals: number;
  seconds: number;
  focus: number;
  pity: number[];
  heroXP: number[];
  mastery: Record<number, number>;
  gearOwned: number[];
  latestMatch: number;
  daily: CareerBoard;
  weekly: CareerBoard;
  season: SeasonProgress;
  lastDrop: CrateDrop | null;
}

export interface RankProgress {
  level: number;
  current: number;
  need: number;
}

export interface MatchMetaReward {
  xp: number;
  credits: number;
  seasonXP: number;
  activeSeconds: number;
  eligible: boolean;
  masteryXP: number;
}

/** One settled match as persisted in profile.history and returned by settle(). */
export interface MatchReport extends CareerStats {
  meta?: MatchMetaReward;
  difficulty: Difficulty;
  gameType: GameMode;
  levelId: string | null;
  hero: number;
  role: number;
  score: number[];
  xp: number;
  credits: number;
  before: number;
  level: number;
  bonus: number;
  id: number;
}

/** Profile format v4; meta is absent until the career migration is enabled. */
export interface PlayerProfileV4 {
  version: 4;
  difficulty: Difficulty;
  callsign: string;
  gameType: GameMode;
  levelId: string;
  xp: number;
  credits: number;
  stats: CareerStats;
  hero: number;
  role: RoleState;
  custom: Loadout | null;
  kit: Loadout;
  skills: number[][];
  owned: number[];
  equipped: number[];
  claimed: number[];
  presets: Array<CareerPreset | null>;
  history: MatchReport[];
  trials: TrialRecords;
  campaign: CampaignProgress;
  classXP: number[];
  training: number[][];
  meta?: CareerMetaV1;
}

/** Profile after enableMeta(); all rewarded meta systems require this shape. */
export interface CareerProfileV4 extends PlayerProfileV4 {
  meta: CareerMetaV1;
}

/** Read-only, detached snapshot of the current career profile supplied to the UI. */
export type CareerView = Readonly<CareerProfileV4>;

/** Combat snapshot consumed by createMatch; all gameplay modifiers are resolved here. */
export interface CareerSpec extends CombatBonus {
  role: RoleState;
  power: number;
  density: number;
  swap: number;
  health: number;
  armor: number;
  healing: number;
  delay: number;
  radius: number;
  stationHP: number;
  speed: number;
  reload: number;
  resistRoot: number;
  resist: TrainingResistances;
  gear: GearSelection;
  actions: number[];
  headResist: number;
  proc: number;
  grenadeLevel: number;
  rootLevel: number;
  domeLevel: number;
  pierce: number;
  wristPower: number;
  stationPower: number;
  callsign: string;
  difficulty: Difficulty;
  botLevel: number;
  models: readonly number[];
  max: number;
  baseCap: number;
  cap: number;
  pace: number;
  regen: number;
  jumpFactor: number;
  jetCost: number;
  dashCost: number;
  recovery: number;
  switchDuration: number;
  reloadFactor: number;
  mainReload: number;
  spread: number;
  weaponFactor: number;
  mainFactor: number;
  interval: number;
  wristFactor: number;
  stationFactor: number;
  style: number;
  main: number;
}

/** The subset of a fighter read while settling a match. */
export type SettlementPlayer = Partial<Record<AdditionalStatKey, number>> & {
  readonly h: number;
  readonly role?: number;
  readonly friendly?: number;
  readonly betrayals?: number;
  readonly headKills?: number;
  readonly guards?: number;
  readonly assists?: number;
  readonly carried?: number;
  readonly delivered?: number;
};

/** Minimal structural input accepted by settle(); MatchState satisfies it. */
export interface SettlementState {
  readonly id?: number;
  readonly trial?: TrialRun | null;
  readonly mode?: number;
  readonly gameType: GameMode;
  readonly score: readonly number[];
  readonly kills: number;
  readonly shots: number;
  readonly hits: number;
  readonly damage: number;
  readonly heads: number;
  readonly builds: number;
  readonly deaths: number;
  readonly captures?: number;
  readonly support?: number;
  readonly activeSeconds?: number;
  readonly weaponUse?: Readonly<Record<number, number>>;
  readonly level?: { readonly id: string } | null;
  readonly p: SettlementPlayer;
}

export type RewardMatchState = Pick<SettlementState, 'id' | 'activeSeconds' | 'gameType' | 'weaponUse'>;
export type RewardMatchInput = CareerStats & { readonly hero: number };

export interface ObjectiveXPInput {
  readonly small?: number;
  readonly large?: number;
  readonly returns?: number;
  readonly escort?: number;
  readonly carryArtifact?: number;
  readonly guardArtifact?: number;
  readonly waves?: number;
  readonly bosses?: number;
}

export interface ExperienceInput extends ObjectiveXPInput {
  readonly kills: number;
  readonly headKills: number;
  readonly assists: number;
  readonly damage: number;
  readonly support: number;
  readonly friendly: number;
  readonly betrayals: number;
  readonly captures: number;
  readonly guards: number;
  readonly combo?: number;
}
