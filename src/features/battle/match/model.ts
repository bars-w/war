import type { LevelConfig } from '../../arena/config';
import type { Loadout } from '../../../data/data';

/** Modes are stable identifiers shared by career, UI and match state. */
export type GameMode =
  | 'team'
  | 'domination'
  | 'crystal'
  | 'artifact'
  | 'duel'
  | 'survival'
  | 'annihilation'
  | 'team3'
  | 'crystal3';

export type RobotKind =
  'scout' | 'rifle' | 'rocket' | 'heavy' | 'jammer' | 'boss' | 'warden' | 'hydra' | 'titan';
/**
 * Heavy siege bosses that can lead the fifth survival wave. `'boss'` is the
 * Colossus, `'warden'` the foundry aegis guard, `'hydra'` the reactor serpent,
 * `'titan'` the ridge siege mech.
 */
export type BossKind = 'boss' | 'warden' | 'hydra' | 'titan';
/** Active plasma sweep of the Warden boss; null while idle or telegraphing. */
export interface WardenState {
  /** Volleys still to release in the current sweep. */
  burst: number;
  /** Volleys already released in this sweep. */
  shot: number;
  /** Seconds until the next volley. */
  delay: number;
  /** World-space aim point locked when the sweep began. */
  aimX: number;
  aimY: number;
}
/** Signature attack of one Hydra head: Alpha rings, Beta rockets, Gamma spiral. */
export type HydraPattern = 'ring' | 'rockets' | 'spiral';
/** Three-headed Hydra boss: armoured active head, exposed core windows between heads. */
export interface HydraState {
  /** Active armoured head: 0 = Alpha, 1 = Beta, 2 = Gamma. */
  head: number;
  /** True while the active head is broken and the body takes full damage. */
  exposed: boolean;
  /** Remaining energy carapace of the active head; 0 while exposed. */
  carapace: number;
  /** Carapace capacity of the active head. */
  carapaceMax: number;
  /** Attack pattern of the active head. */
  pattern: HydraPattern;
  /** Volleys (rings, rockets or spiral arms) left in the current attack. */
  burst: number;
  /** Volleys already released in this attack. */
  shot: number;
  /** Seconds until the next volley of the current attack. */
  delay: number;
  /** World-space aim point captured when the attack was locked. */
  aimX: number;
  aimY: number;
}
/** Signature attack of the Titan siege mech. */
export type TitanPattern = 'rail' | 'seismic';
/** Siege-mech boss: cool armored gun cycles alternate with open overheat windows. */
export interface TitanState {
  /** True while the vents are open: no attacks, armor dropped, direct damage amplified. */
  overheated: boolean;
  /** Seconds left in the overheat window; 0 while armored. */
  vent: number;
  /** Index of the next attack in the current phase's cool-cycle sequence. */
  step: number;
  /** Attack currently telegraphed or just fired. */
  pattern: TitanPattern;
  /** World-space lock: railgun lane height / quake origin. */
  aimX: number;
  aimY: number;
}
export type DamageElement = 'physical' | 'energy' | 'chemical' | 'biological';
export type StatusEffect =
  | 'defense'
  | 'might'
  | 'precision'
  | 'swiftness'
  | 'regen'
  | 'weakness'
  | 'vulnerability'
  | 'slow'
  | 'bleeding'
  | 'burn';

export interface EffectStack {
  by: Fighter;
  time: number;
  next: number;
}

export type Effects = Record<StatusEffect, EffectStack[]>;

export interface PresetPackage {
  number: number;
  kit: Loadout;
  bonus: CombatBonus;
}

/**
 * Career combat snapshot consumed by the simulation. Optional fields have
 * gameplay defaults in battle code; required fields drive formulas directly.
 */
export interface CombatBonus {
  role: number;
  weaponFactor: number;
  max: number;
  shieldCap: number;
  baseShield?: number;
  actions?: readonly number[];
  grenadeLevel?: number;
  rootLevel?: number;
  domeLevel?: number;
  stationHP?: number;
  wristFactor?: number;
  stationFactor?: number;
  resistRoot?: number;
  healing?: number;
  radius?: number;
  recovery?: number;
  spread?: number;
  switchDuration?: number;
  callsign?: string;
  difficulty?: number;
  botLevel?: number;
  pace?: number;
  regen?: number;
  jumpFactor?: number;
  jetCost?: number;
  dashCost?: number;
  reloadFactor?: number;
  resist?: Partial<Record<DamageElement, number>>;
  presets?: readonly PresetPackage[];
  main?: number;
  models?: readonly number[];
  style?: number;
  power?: number;
  density?: number;
  swap?: number;
  health?: number;
  speed?: number;
  reload?: number;
  delay?: number;
}

export interface Positioned {
  x: number;
  y: number;
}

export interface ControlPoint extends Positioned {
  id: string;
  slope: number;
  radius: number;
  rate: number;
  owner: number;
  taking: number;
  progress: number;
  contested: boolean;
  occupied: [number, number];
  pulse: number;
  credit: number;
}

export interface DominationControl {
  level: LevelConfig;
  points: ControlPoint[];
  order: number;
  rethink: number;
  milestones: [number, number];
}

export interface LootItem {
  value: number;
  x?: number;
  y?: number;
  owner?: number;
  carrier?: Fighter | null;
  remaining?: number | null;
  used?: boolean;
}

export interface PositionedLoot extends LootItem {
  x: number;
  y: number;
}

export type ObjectiveMark = Positioned;

export interface ObjectiveBase extends Positioned {
  r: number;
  guarded?: boolean;
}

export interface ObjectiveCrate extends Positioned {
  value: number;
  ready: number;
  hp: number;
  max: number;
}

export interface Objective {
  mode: 'crystal' | 'crystal3' | 'artifact';
  bases: ObjectiveBase[];
  marks: ObjectiveMark[];
  crates: ObjectiveCrate[];
  loot: LootItem[];
  artifact: boolean;
  time: number[];
  carryClock?: number;
  guardClock?: number;
  mark?: ObjectiveMark;
}

export interface Bomb {
  x: number;
  y: number;
  time: number;
}

export interface RoundState {
  siege: boolean;
  index: number;
  rest: number;
  waiting: boolean;
  difficulty: number;
  revives: number;
  bomb: Bomb | null;
  alarm: number;
  /** Boss escalation stage 1..3 (by pool ratio; Hydra uses the active head instead). */
  bossPhase?: number;
  /** Siege boss archetype for wave five; absent means the Colossus. */
  bossKind?: BossKind;
  /** Warden energy aegis integrity in [0, 1]; 0 once broken or in later phases. */
  wardenAegis?: number;
  /** Active Warden plasma sweep, or null while idle/telegraphing. */
  warden?: WardenState | null;
  /** Active Hydra segments and attack, or null when idle/not a Hydra wave. */
  hydra?: HydraState | null;
  /** Active Titan heat cycle and attack, or null when idle/not a Titan wave. */
  titan?: TitanState | null;
}

export interface TrialRun {
  started: boolean;
  finished: boolean;
  elapsed: number;
  splits: number[];
  best: number[];
  delta: number | null;
}

export interface TrialCourse {
  readonly best?: readonly number[] | null;
}

/** Optional per-attempt rule overrides used by authored campaign missions. */
export interface MatchModifiers {
  readonly seconds?: number;
  readonly limit?: number;
  /** Periodic turbine pressure surge authored for the "breach" mission. */
  readonly surge?: SurgeSpec;
}

export interface SurgeSpec {
  readonly interval: number;
  readonly warning: number;
  readonly damage: number;
  readonly push: number;
}

/** Live countdown exposed to the HUD while a surge hazard is active. */
export interface SurgeState {
  readonly timer: number;
  readonly warning: boolean;
}

export interface BattleLevel extends LevelConfig {
  readonly gravity?: number;
}

/** A complete combatant as spawned by the roster and mutated by the match. */
export interface Fighter extends Loadout {
  i: number;
  name: string;
  botLevel: number;
  r: number;
  h: number;
  spawnIndex: number;
  friendly: number;
  betrayals: number;
  assists: number;
  headKills: number;
  guards: number;
  role: number;
  robot?: RobotKind;
  chassis?: [number, number];
  force?: number;
  bonus?: CombatBonus;

  builds: number;
  support: number;
  kills: number;
  deaths: number;
  damage: number;
  captures: number;
  returns?: number;
  carried?: number;
  delivered?: number;
  small?: number;
  large?: number;
  escort?: number;
  carryArtifact?: number;
  guardArtifact?: number;
  waves?: number;
  bosses?: number;
  combo?: number;
  streak?: number;
  chain?: number;
  lastKill?: number | null;
  selectedKit?: number;
  warn?: number;
  post?: number;
  nearSpawn?: boolean;

  level: BattleLevel;
  x: number;
  y: number;
  route: number | null;
  u: number;
  v: number;
  du?: number;
  dv?: number;
  hp: number;
  max: number;
  shieldCap: number;
  shield: number;
  inv: number;
  effects: Effects;
  exposure: number;
  float: number;
  jam: number;
  activeCD: [number, number];
  effectTick: number;
  attackers: Map<Fighter, number>;
  stun: number;
  shieldHP: number;
  shieldAngle?: number;
  stockTime: number;
  delay: number;
  dead: number;
  out: boolean;
  e: number;
  wait: number;
  gun: number;
  deploy: number;
  sphere: number;
  guard: number;
  toxin: number;
  poisonTicks: number;
  poisonTick?: number;
  poisonedBy?: number;
  liftTime: number;
  guidedLift: boolean;
  snare: number;
  root: number;
  shieldRoot: number;
  slash: number;
  reload: number;
  rocket: number;
  face: number;
  ang: number;
  ground: boolean;
  jet: boolean;
  second: boolean;
  dash: number;
  hit: number;
  shieldFlash: number;
  shieldBroken: boolean;
  assistAmount: number;
  assistTime: number;
  phase: number;
  run: number;
  airTime: number;
  pitchVelocity: number;
  impact: number;
  crouch: number;
  switchTime: number;
  land: number;
  flash: number;
  ai: number;
  target: Fighter | null;
  patient: Fighter | null;
  objective: ControlPoint | null;
  crossing: boolean;
  hold: number;
  lock: boolean;
  wall: boolean;
  flip: number;
  kickOff: number;
  launchX: number;
  launchY: number;
  flipDir: number;
  recoil: number;
  cargo?: LootItem | null;
  ammo: number[];
  reserve: number[];
}

export interface HitTrace {
  tech?: string | null;
  n?: number;
  dot?: boolean;
  poison?: boolean;
  device?: boolean | string;
  fixedVariant?: boolean;
}

export interface DamageImpact extends HitTrace {
  x: number;
  y: number;
  u?: number;
  v?: number;
  rocket?: boolean | number;
}

export interface Projectile {
  a: Fighter;
  x: number;
  y: number;
  u: number;
  v: number;
  age: number;
  l: number;
  n: number;
  weapon: number;
  charge?: boolean;
  gravity?: number;
  bounce?: number;
  pierce?: number;
  fragment?: boolean;
  radius?: number;
  width?: number;
  arc?: boolean;
  healGrenade?: boolean;
  wrist?: boolean;
  rocket?: boolean;
  stunLevel?: number;
  poison?: boolean;
  tech?: string | null;
  fixedVariant?: boolean;
  tracer?: number;
  device?: boolean;
  passed?: Set<Fighter>;
}

/** Blast payload accepted by match explosions from shots, devices and waves. */
export interface Blast {
  x: number;
  y: number;
  a: Fighter;
  n: number;
  radius?: number;
  fragment?: boolean;
  tech?: string | null;
  stunLevel?: number;
  time?: number;
}

export interface Device {
  owner: number;
  team: number;
  role: number;
  x: number;
  y: number;
  power: number;
  domeLevel: number;
  life: number;
  hp: number;
  wait: number;
  angle: number;
}

export interface ShieldHit {
  a: Fighter;
  weapon: number;
  u: number;
  v: number;
  n: number;
  healGrenade?: boolean;
  rocket?: boolean;
}

export type ShootFn = (a: Fighter, wrist: boolean) => void;

export interface DeviceField {
  readonly devices: Device[];
  deploy(a: Fighter): void;
  wrist(a: Fighter, shoot: ShootFn): void;
  update(dt: number): void;
  absorb(b: ShieldHit, x: number, y: number): boolean;
  healSplash(b: Projectile): void;
}

export interface Particle {
  x: number;
  y: number;
  f: string | undefined;
  u: number;
  v: number;
  l: number;
}

export interface PulseEvent {
  type: 'pulse';
  x: number;
  y: number;
  team: number;
  age: number;
  tint: string;
}

export interface MetalEvent {
  type: 'metal';
  x: number;
  y: number;
  age: number;
}

export interface CaseEvent {
  type: 'case';
  x: number;
  y: number;
  age: number;
  angle: number;
  weapon: number;
  vx: number;
  vy: number;
}

export interface BurstEvent {
  type: 'burst';
  x: number;
  y: number;
  age: number;
  scale: number;
}

export type BattleEvent = PulseEvent | MetalEvent | CaseEvent | BurstEvent;

export interface FeedMessage {
  txt: string;
  r: number | undefined;
  l: number;
}

export interface View {
  X: number;
  Y: number;
  zoom: number;
}

export interface SoundOptions {
  dx?: number;
  dy?: number;
  remote?: boolean;
  gain?: number;
  pan?: number;
  pitch?: number;
}

export type Sound = (cue: string, options?: SoundOptions) => void;
export type Fx = (x: number, y: number, color: string | undefined, n: number, speed?: number) => void;
export type DamageFn = (a: Fighter, b: Fighter, n: number, head?: boolean, impact?: DamageImpact) => void;
export type Announce = (txt: string, r: number) => void;

export type KeyState = Readonly<Record<string, boolean | undefined>>;

export interface NavigationCommand {
  dx?: number;
  dy?: number;
  dir?: number;
  j?: boolean;
  press?: boolean;
  s?: boolean;
  q?: boolean;
  down?: boolean;
}

export interface BotCommand extends NavigationCommand {
  dx: number;
  dy: number;
  dir: number;
  j: boolean;
  press: boolean;
  s: boolean;
  q: boolean;
  down: boolean;
}

export interface MatchCommand {
  K?: KeyState;
  mx?: number;
  my?: number;
  fire?: boolean;
  shield?: boolean;
  jump?: boolean;
  swap?: number | false;
  order?: number | boolean;
  zoom?: number;
  spawnChoice?: number;
}

export interface MatchHistoryEntry {
  readonly id: number;
}

export interface WaypointTarget extends Positioned {
  r?: number;
  carrier?: Fighter | null;
}

export interface WaypointPlayer extends Positioned {
  dead?: number;
  cargo?: { readonly value?: number } | null;
}

export interface MatchState {
  P: Fighter[];
  B: Projectile[];
  F: Particle[];
  p: Fighter;
  score: number[];
  level: LevelConfig;
  gameType: GameMode;
  trial: TrialRun | null;
  control: DominationControl | null;
  objective: Objective | null;
  round: RoundState | null;
  captures: number;
  t: number;
  X: number;
  Y: number;
  zoom: number;
  events: BattleEvent[];
  devices: Device[];
  kills: number;
  id: number;
  damage: number;
  support: number;
  heads: number;
  builds: number;
  deaths: number;
  shake: number;
  hurt: number;
  mark: number;
  feed: FeedMessage[];
  shots: number;
  activeSeconds: number;
  weaponUse: Record<number, number>;
  hits: number;
  mode: number;
  /** Effective match duration and score limit (defaults to the mode rule). */
  modeSeconds?: number;
  modeLimit?: number;
  surge?: SurgeState;
  /** Short-lived player kill confirmation pulse (seconds remaining). */
  killMark?: number;
}

export interface Match {
  step(d: number, command?: MatchCommand): void;
  readonly state: MatchState;
}

/** Narrow an indexed or optional value at a point where the invariant requires it. */
export function required<T>(value: T | null | undefined, label: string): T {
  if (value === undefined || value === null) throw new Error('Missing ' + label);
  return value;
}
