import { createMatchSimulation } from '../kernel/simulation';
import type { SeatInput } from '../kernel/simulation';
import { TEAM } from '../modes/domination';
import type { LoadoutOptions } from '../../../data/data';
import type {
  CombatBonus,
  Match,
  MatchCommand,
  MatchHistoryEntry,
  MatchModifiers,
  Sound,
  TrialCourse,
  View,
} from './model';

/** Deterministic sources injected by the application/tests; defaults keep legacy calls compatible. */
export interface BattleEnvironment {
  readonly random: () => number;
  readonly now: () => number;
}

let lastId = 0;

/** Translate the local screen-space/command contract into one world-space seat sample. */
function legacySeatInput(command: MatchCommand, view: View): SeatInput {
  const K = command.K ?? {};
  const mx = command.mx ?? 640;
  const my = command.my ?? 360;
  return {
    move: +!!K.KeyD - +!!K.KeyA,
    aimX: view.X + mx / view.zoom,
    aimY: view.Y + my / view.zoom,
    fire: !!command.fire,
    shield: !!command.shield,
    jump: !!command.jump,
    jet: !!(K.KeyW || K.Space),
    up: !!K.KeyW,
    crouch: !!K.KeyC,
    down: !!K.KeyS,
    reload: !!K.KeyR,
    interact: !!K.KeyE,
    overload: !!K.KeyZ,
    recover: !!K.KeyX,
    preset: !!K.KeyB,
    deploy: !!K.KeyG,
    wrist: !!K.KeyF,
    swap: command.swap ?? false,
    ...(command.order !== undefined ? { order: command.order } : {}),
    ...(command.spawnChoice !== undefined ? { spawnChoice: command.spawnChoice } : {}),
  };
}

/**
 * Legacy local match facade. It owns match-id allocation and the camera/command
 * mapping; simulation rules live in the shared kernel.
 */
export function createMatch(
  cls = 0,
  snd: Sound = () => {},
  kit: LoadoutOptions | undefined,
  bonus: CombatBonus | undefined,
  gameType: string = TEAM,
  levelId: unknown,
  history: readonly MatchHistoryEntry[] = [],
  course: TrialCourse | null = null,
  environment: BattleEnvironment,
  modifiers?: MatchModifiers,
): Match {
  let id = Math.max(environment.now(), lastId + 1);
  while (history.some((entry) => entry.id === id)) id++;
  lastId = id;
  const simulation = createMatchSimulation({
    id,
    random: environment.random,
    cls,
    snd,
    kit,
    bonus,
    gameType,
    levelId,
    course,
    modifiers,
    humans: [{ index: 0 }],
    presentation: true,
  });
  return {
    step(d: number, command: MatchCommand = {}): void {
      simulation.step(
        d,
        { 0: legacySeatInput(command, simulation.view) },
        { mx: command.mx, my: command.my, zoom: command.zoom },
      );
    },
    get state() {
      return simulation.state;
    },
  };
}
