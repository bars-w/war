import type { LoadoutOptions } from '../../data/data';
import { createMatch, type BattleEnvironment } from './match/match';
import type {
  CombatBonus,
  GameMode,
  Match,
  MatchModifiers,
  MatchCommand,
  MatchHistoryEntry,
  MatchState,
  Sound,
  TrialCourse,
  TrialRun,
} from './match/model';

/** Plain data copied out of a finished or running battle for the career boundary. */
export interface MatchSummaryPlayer {
  readonly h: number;
  readonly role?: number;
  readonly friendly?: number;
  readonly betrayals?: number;
  readonly headKills?: number;
  readonly guards?: number;
  readonly assists?: number;
  readonly carried?: number;
  readonly delivered?: number;
  readonly returns?: number;
  readonly small?: number;
  readonly large?: number;
  readonly carryArtifact?: number;
  readonly guardArtifact?: number;
  readonly escort?: number;
  readonly waves?: number;
  readonly bosses?: number;
  readonly combo?: number;
}

export interface MatchSummary {
  readonly id: number;
  readonly trial: TrialRun | null;
  readonly mode: number;
  readonly gameType: GameMode;
  readonly score: readonly number[];
  readonly kills: number;
  readonly shots: number;
  readonly hits: number;
  readonly damage: number;
  readonly heads: number;
  readonly builds: number;
  readonly deaths: number;
  readonly captures: number;
  readonly support: number;
  readonly activeSeconds: number;
  readonly weaponUse: Readonly<Record<number, number>>;
  readonly level: { readonly id: string };
  readonly p: MatchSummaryPlayer;
}

export interface BattleSetup {
  readonly hero: number;
  readonly equipment?: LoadoutOptions;
  readonly bonus?: CombatBonus;
  readonly gameType?: string;
  readonly levelId?: unknown;
  readonly history?: readonly MatchHistoryEntry[];
  readonly course?: TrialCourse | null;
  readonly modifiers?: MatchModifiers;
}

export interface BattleServices {
  readonly sound?: Sound;
  readonly environment: BattleEnvironment;
}

/** Narrow application-facing boundary around the fixed-step simulation. */
export interface BattleSystem {
  readonly snapshot: Readonly<MatchState>;
  readonly finished: boolean;
  step(dtSeconds: number, command?: MatchCommand): void;
  summary(): MatchSummary;
  dispose(): void;
}

function summarize(match: Match): MatchSummary {
  const state = match.state;
  const p = state.p;
  const player: MatchSummaryPlayer = {
    h: p.h,
    role: p.role,
    friendly: p.friendly,
    betrayals: p.betrayals,
    headKills: p.headKills,
    guards: p.guards,
    assists: p.assists,
    carried: p.carried,
    delivered: p.delivered,
    returns: p.returns,
    small: p.small,
    large: p.large,
    carryArtifact: p.carryArtifact,
    guardArtifact: p.guardArtifact,
    escort: p.escort,
    waves: p.waves,
    bosses: p.bosses,
    combo: p.combo,
  };
  return {
    id: state.id,
    trial: state.trial
      ? { ...state.trial, splits: [...state.trial.splits], best: [...state.trial.best] }
      : null,
    mode: state.mode,
    gameType: state.gameType,
    score: [...state.score],
    kills: state.kills,
    shots: state.shots,
    hits: state.hits,
    damage: state.damage,
    heads: state.heads,
    builds: state.builds,
    deaths: state.deaths,
    captures: state.captures,
    support: state.support,
    activeSeconds: state.activeSeconds,
    weaponUse: { ...state.weaponUse },
    level: { id: state.level.id },
    p: player,
  };
}

export function createBattleSystem(setup: BattleSetup, services: BattleServices): BattleSystem {
  const match = createMatch(
    setup.hero,
    services.sound,
    setup.equipment,
    setup.bonus,
    setup.gameType,
    setup.levelId,
    setup.history,
    setup.course ?? null,
    services.environment,
    setup.modifiers,
  );
  let disposed = false;
  return {
    // Match keeps its mutable runtime behind a getter; expose a fresh view on
    // every read or camera/timer/HUD consumers freeze on the initial frame. The
    // top-level record is frozen; nested collections are live simulation data.
    get snapshot(): Readonly<MatchState> {
      return Object.freeze(match.state);
    },
    get finished(): boolean {
      return match.state.mode === 3;
    },
    step(dtSeconds: number, command?: MatchCommand): void {
      if (disposed) throw new Error('BattleSystem is disposed');
      match.step(dtSeconds, command);
    },
    summary(): MatchSummary {
      return summarize(match);
    },
    dispose(): void {
      disposed = true;
    },
  };
}
