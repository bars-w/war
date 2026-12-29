import type {
  BossKind,
  Fighter,
  GameMode,
  HydraPattern,
  MatchState,
  RobotKind,
  RoundState,
  StatusEffect,
  SurgeState,
  TitanPattern,
} from '../match/model';
import { KERNEL_STEP_SECONDS } from './constants';

/** Combatant state without live fighters, maps, sets or particle references. */
export interface KernelFighterSnapshot {
  readonly index: number;
  readonly name: string;
  readonly team: number;
  readonly hero: number;
  readonly role: number;
  readonly isHuman: boolean;
  readonly bot: RobotKind | null;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly facing: number;
  readonly angle: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly shield: number;
  readonly shieldCap: number;
  readonly energy: number;
  readonly gun: number;
  readonly ammo: readonly number[];
  readonly reserve: readonly number[];
  readonly reload: number;
  readonly wait: number;
  readonly switchTime: number;
  readonly deploy: number;
  readonly rocket: number;
  readonly activeCooldown: readonly [number, number];
  readonly dead: number;
  readonly out: boolean;
  readonly invulnerable: number;
  readonly ground: boolean;
  readonly jet: boolean;
  readonly second: boolean;
  readonly crouch: number;
  readonly wall: boolean;
  readonly dash: number;
  readonly stun: number;
  readonly jam: number;
  readonly shieldBroken: boolean;
  readonly spawnIndex: number;
  readonly statuses: readonly KernelStatusSnapshot[];
  readonly kills: number;
  readonly deaths: number;
  readonly damage: number;
  readonly assists: number;
  readonly captures: number;
}

export interface KernelStatusSnapshot {
  readonly effect: StatusEffect;
  readonly stacks: number;
  readonly remaining: number;
}

export interface KernelProjectileSnapshot {
  readonly owner: number;
  readonly team: number;
  readonly weapon: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly age: number;
  readonly remainingLife: number;
  readonly damage: number;
  readonly rocket: boolean;
  readonly wrist: boolean;
}

export interface KernelDeviceSnapshot {
  readonly owner: number;
  readonly team: number;
  readonly role: number;
  readonly x: number;
  readonly y: number;
  readonly power: number;
  readonly life: number;
  readonly hp: number;
  readonly wait: number;
  readonly angle: number;
}

export interface KernelControlPointSnapshot {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly slope: number;
  readonly radius: number;
  readonly rate: number;
  readonly owner: number;
  readonly taking: number;
  readonly progress: number;
  readonly contested: boolean;
  readonly occupied: readonly [number, number];
  readonly pulse: number;
  readonly credit: number;
}

export interface KernelControlSnapshot {
  readonly order: number;
  readonly rethink: number;
  readonly milestones: readonly [number, number];
  readonly points: readonly KernelControlPointSnapshot[];
}

export interface KernelBombSnapshot {
  readonly x: number;
  readonly y: number;
  readonly time: number;
}

export interface KernelWardenSnapshot {
  readonly burst: number;
  readonly shot: number;
  readonly delay: number;
  readonly aimX: number;
  readonly aimY: number;
}

export interface KernelHydraSnapshot {
  /** Active armoured head: 0 = Alpha, 1 = Beta, 2 = Gamma. */
  readonly head: number;
  /** True while the active head is broken and the hull takes full damage. */
  readonly exposed: boolean;
  readonly carapace: number;
  readonly carapaceMax: number;
  readonly pattern: HydraPattern;
  readonly burst: number;
  readonly shot: number;
  readonly delay: number;
  readonly aimX: number;
  readonly aimY: number;
}

export interface KernelTitanSnapshot {
  readonly overheated: boolean;
  readonly vent: number;
  readonly step: number;
  readonly pattern: TitanPattern;
  readonly aimX: number;
  readonly aimY: number;
}

export interface KernelRoundSnapshot {
  readonly siege: boolean;
  readonly index: number;
  readonly rest: number;
  readonly waiting: boolean;
  readonly difficulty: number;
  readonly revives: number;
  readonly bomb: KernelBombSnapshot | null;
  readonly alarm: number;
  readonly bossPhase: number;
  /** Siege boss archetype; absent in snapshots produced before the Warden existed. */
  readonly bossKind?: BossKind;
  /** Warden energy aegis integrity in [0, 1]; 0 when down or not a Warden wave. */
  readonly wardenAegis?: number;
  /** Active Warden plasma sweep, or null while idle or telegraphing. */
  readonly warden?: KernelWardenSnapshot | null;
  /** Active Hydra head/attack state, or null when idle or not a Hydra wave. */
  readonly hydra?: KernelHydraSnapshot | null;
  /** Active Titan heat cycle/attack state, or null when idle or not a Titan wave. */
  readonly titan?: KernelTitanSnapshot | null;
}

export interface KernelTrialSnapshot {
  readonly started: boolean;
  readonly finished: boolean;
  readonly elapsed: number;
  readonly splits: readonly number[];
  readonly best: readonly number[];
  readonly delta: number | null;
}

export interface KernelObjectiveBaseSnapshot {
  readonly x: number;
  readonly y: number;
  readonly team: number;
  readonly guarded: boolean;
}

export interface KernelObjectiveCrateSnapshot {
  readonly x: number;
  readonly y: number;
  readonly value: number;
  readonly ready: number;
  readonly hp: number;
  readonly max: number;
}

export interface KernelObjectiveLootSnapshot {
  readonly value: number;
  readonly x?: number;
  readonly y?: number;
  readonly owner?: number;
  readonly carrier: number | null;
  readonly remaining: number | null;
  readonly used: boolean;
}

export interface KernelObjectiveSnapshot {
  readonly mode: 'crystal' | 'crystal3' | 'artifact';
  readonly artifact: boolean;
  readonly time: readonly [number, number];
  readonly carryClock?: number;
  readonly guardClock?: number;
  readonly mark?: { readonly x: number; readonly y: number };
  readonly bases: readonly KernelObjectiveBaseSnapshot[];
  readonly crates: readonly KernelObjectiveCrateSnapshot[];
  readonly loot: readonly KernelObjectiveLootSnapshot[];
}

/** Compact network-facing view of the live match. Everything here is freshly allocated plain data. */
export interface KernelSnapshot {
  readonly rulesetVersion: number;
  readonly tick: number;
  readonly elapsedSeconds: number;
  readonly matchId: number;
  readonly mode: GameMode;
  readonly levelId: string;
  readonly phase: number;
  readonly finished: boolean;
  /** Remaining countdown seconds. */
  readonly time: number;
  readonly timeLimit: number;
  readonly scoreLimit: number;
  readonly score: readonly number[];
  readonly fighters: readonly KernelFighterSnapshot[];
  readonly projectiles: readonly KernelProjectileSnapshot[];
  readonly devices: readonly KernelDeviceSnapshot[];
  readonly control: KernelControlSnapshot | null;
  readonly objective: KernelObjectiveSnapshot | null;
  readonly round: KernelRoundSnapshot | null;
  readonly trial: KernelTrialSnapshot | null;
  readonly surge: SurgeState | null;
}

const STATUS_ORDER: readonly StatusEffect[] = [
  'defense',
  'might',
  'precision',
  'swiftness',
  'regen',
  'weakness',
  'vulnerability',
  'slow',
  'bleeding',
  'burn',
];

function projectStatuses(fighter: Fighter): KernelStatusSnapshot[] {
  const statuses: KernelStatusSnapshot[] = [];
  for (const effect of STATUS_ORDER) {
    const list = fighter.effects[effect];
    if (!list || list.length === 0) continue;
    let remaining = 0;
    for (const stack of list) remaining = Math.max(remaining, stack.time);
    statuses.push({ effect, stacks: list.length, remaining: Math.max(0, remaining) });
  }
  return statuses;
}

function projectFighter(a: Fighter, isHuman: boolean): KernelFighterSnapshot {
  return {
    index: a.i,
    name: a.name,
    team: a.r,
    hero: a.h,
    role: a.role,
    isHuman,
    bot: a.robot ?? null,
    x: a.x,
    y: a.y,
    vx: a.u,
    vy: a.v,
    facing: a.face,
    angle: a.ang,
    hp: a.hp,
    maxHp: a.max,
    shield: a.shield,
    shieldCap: a.shieldCap,
    energy: a.e,
    gun: a.gun,
    ammo: [...a.ammo],
    reserve: [...a.reserve],
    reload: a.reload,
    wait: a.wait,
    switchTime: a.switchTime,
    deploy: a.deploy,
    rocket: a.rocket,
    activeCooldown: [a.activeCD[0] ?? 0, a.activeCD[1] ?? 0],
    dead: a.dead,
    out: !!a.out,
    invulnerable: a.inv,
    ground: !!a.ground,
    jet: !!a.jet,
    second: !!a.second,
    crouch: a.crouch,
    wall: !!a.wall,
    dash: a.dash,
    stun: a.stun,
    jam: a.jam,
    shieldBroken: !!a.shieldBroken,
    spawnIndex: a.spawnIndex,
    statuses: projectStatuses(a),
    kills: a.kills,
    deaths: a.deaths,
    damage: a.damage,
    assists: a.assists,
    captures: a.captures,
  };
}

function projectRound(round: RoundState | null): KernelRoundSnapshot | null {
  if (!round) return null;
  return {
    siege: round.siege,
    index: round.index,
    rest: round.rest,
    waiting: round.waiting,
    difficulty: round.difficulty,
    revives: round.revives,
    bomb: round.bomb ? { x: round.bomb.x, y: round.bomb.y, time: round.bomb.time } : null,
    alarm: round.alarm,
    bossPhase: round.bossPhase ?? 1,
    bossKind: round.bossKind ?? 'boss',
    wardenAegis: round.wardenAegis ?? 0,
    warden: round.warden
      ? {
          burst: round.warden.burst,
          shot: round.warden.shot,
          delay: round.warden.delay,
          aimX: round.warden.aimX,
          aimY: round.warden.aimY,
        }
      : null,
    hydra: round.hydra
      ? {
          head: round.hydra.head,
          exposed: round.hydra.exposed,
          carapace: round.hydra.carapace,
          carapaceMax: round.hydra.carapaceMax,
          pattern: round.hydra.pattern,
          burst: round.hydra.burst,
          shot: round.hydra.shot,
          delay: round.hydra.delay,
          aimX: round.hydra.aimX,
          aimY: round.hydra.aimY,
        }
      : null,
    titan: round.titan
      ? {
          overheated: round.titan.overheated,
          vent: round.titan.vent,
          step: round.titan.step,
          pattern: round.titan.pattern,
          aimX: round.titan.aimX,
          aimY: round.titan.aimY,
        }
      : null,
  };
}

/** Project the live legacy state into a detached, JSON-serializable snapshot. */
export function projectSnapshot(
  state: MatchState,
  tick: number,
  humans: ReadonlySet<number>,
  rulesetVersion: number,
): KernelSnapshot {
  const control = state.control
    ? {
        order: state.control.order,
        rethink: state.control.rethink,
        milestones: [state.control.milestones[0], state.control.milestones[1]] as const,
        points: state.control.points.map((point) => ({
          id: point.id,
          x: point.x,
          y: point.y,
          slope: point.slope,
          radius: point.radius,
          rate: point.rate,
          owner: point.owner,
          taking: point.taking,
          progress: point.progress,
          contested: point.contested,
          occupied: [point.occupied[0], point.occupied[1]] as const,
          pulse: point.pulse,
          credit: point.credit,
        })),
      }
    : null;
  const objective = state.objective
    ? {
        mode: state.objective.mode,
        artifact: state.objective.artifact,
        time: [state.objective.time[0] ?? 0, state.objective.time[1] ?? 0] as const,
        ...(state.objective.carryClock !== undefined ? { carryClock: state.objective.carryClock } : {}),
        ...(state.objective.guardClock !== undefined ? { guardClock: state.objective.guardClock } : {}),
        ...(state.objective.mark ? { mark: { x: state.objective.mark.x, y: state.objective.mark.y } } : {}),
        bases: state.objective.bases.map((base) => ({
          x: base.x,
          y: base.y,
          team: base.r,
          guarded: !!base.guarded,
        })),
        crates: state.objective.crates.map((crate) => ({
          x: crate.x,
          y: crate.y,
          value: crate.value,
          ready: crate.ready,
          hp: crate.hp,
          max: crate.max,
        })),
        loot: state.objective.loot.map((item) => ({
          value: item.value,
          ...(item.x !== undefined ? { x: item.x } : {}),
          ...(item.y !== undefined ? { y: item.y } : {}),
          ...(item.owner !== undefined ? { owner: item.owner } : {}),
          carrier: item.carrier ? item.carrier.i : null,
          remaining: item.remaining ?? null,
          used: !!item.used,
        })),
      }
    : null;
  return {
    rulesetVersion,
    tick,
    elapsedSeconds: tick * KERNEL_STEP_SECONDS,
    matchId: state.id,
    mode: state.gameType,
    levelId: state.level.id,
    phase: state.mode,
    finished: state.mode === 3,
    time: state.t,
    timeLimit: state.modeSeconds ?? state.t,
    scoreLimit: state.modeLimit ?? 0,
    score: [...state.score],
    fighters: state.P.map((fighter) => projectFighter(fighter, humans.has(fighter.i))),
    projectiles: state.B.map((shot) => ({
      owner: shot.a.i,
      team: shot.a.r,
      weapon: shot.weapon,
      x: shot.x,
      y: shot.y,
      vx: shot.u,
      vy: shot.v,
      age: shot.age,
      remainingLife: shot.l,
      damage: shot.n,
      rocket: !!shot.rocket,
      wrist: !!shot.wrist,
    })),
    devices: state.devices.map((device) => ({
      owner: device.owner,
      team: device.team,
      role: device.role,
      x: device.x,
      y: device.y,
      power: device.power,
      life: device.life,
      hp: device.hp,
      wait: device.wait,
      angle: device.angle,
    })),
    control,
    objective,
    round: projectRound(state.round),
    trial: state.trial
      ? {
          started: state.trial.started,
          finished: state.trial.finished,
          elapsed: state.trial.elapsed,
          splits: [...state.trial.splits],
          best: [...state.trial.best],
          delta: state.trial.delta,
        }
      : null,
    surge: state.surge ? { timer: state.surge.timer, warning: state.surge.warning } : null,
  };
}
