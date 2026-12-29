import { loadout, type Loadout } from '../../data/data';
import { getLevel, type LevelConfig } from '../arena/config';
import { rangedForRole, validWeaponRole } from '../arsenal/access';
import { freshEffects } from '../battle/combat/status';
import { KERNEL_RULESET_VERSION } from '../battle/kernel/constants';
import type {
  KernelControlSnapshot,
  KernelDeviceSnapshot,
  KernelFighterSnapshot,
  KernelObjectiveSnapshot,
  KernelProjectileSnapshot,
  KernelRoundSnapshot,
  KernelSnapshot,
  KernelStatusSnapshot,
  KernelTrialSnapshot,
} from '../battle/kernel/match-kernel';
import type {
  Device,
  DominationControl,
  EffectStack,
  Fighter,
  HydraPattern,
  LootItem,
  MatchState,
  Objective,
  Projectile,
  RoundState,
  StatusEffect,
  SurgeState,
  TitanPattern,
  TrialRun,
  View,
} from '../battle/match/model';
import { follow as followCamera, type CameraTarget } from '../battle/physics/camera';

// Presentation-only camera defaults. Kept local so the online view does not
// depend on internal constants of the battle camera module (which the offline
// camera refactor may move or rename without changing the network protocol).
const BASE_VIEW = Object.freeze({ X: 0, Y: 482, zoom: 2.05 });
const FIELD_W = 1280;
const FIELD_H = 720;

const STATUS_EFFECTS: readonly StatusEffect[] = [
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
const STATUS_EFFECT_SET: ReadonlySet<string> = new Set(STATUS_EFFECTS);

/** Presentation camera values consumed by the projection (for example a `RemoteCamera` or a view). */
export interface RemoteCameraSource {
  readonly X: number;
  readonly Y: number;
  readonly zoom: number;
}

/** Server-side fighter data used to drive the existing local-style follow camera. */
export interface RemoteCameraTarget {
  readonly x: number;
  readonly y: number;
  readonly vx?: number;
  readonly vy?: number;
  readonly h?: number;
  readonly level?: { readonly width?: number } | null;
}

export interface RemoteCameraAim {
  readonly mx?: number;
  readonly my?: number;
  readonly zoom?: number;
}

export interface RemoteSnapshotOptions {
  /** Local fighter index used as `MatchState.p`. Defaults to seat/index 0. */
  readonly localSeat?: number | null;
  /** Explicit camera values. A `RemoteCamera` itself satisfies this interface. */
  readonly camera?: RemoteCameraSource | null;
  /** Camera fallback when `camera` is omitted or invalid; also accepted for buffer reuse. */
  readonly previousView?: Readonly<Pick<MatchState, 'X' | 'Y' | 'zoom'>> | null;
}

/**
 * View-only projection consumed by `ViewDraw`, `drawHUD`, `matchAssets` and
 * the effects/beacons painters. It is a fresh plain object compatible with
 * `MatchState`, never a `KernelSnapshot` and never accepted by the kernel.
 * Missing presentation fields are deterministic approximations documented at
 * the fighter and top-level projection sites below.
 */
export type RemoteMatchView = MatchState;

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function finiteCameraValues(X: number, Y: number, zoom: number): boolean {
  return Number.isFinite(X) && Number.isFinite(Y) && Number.isFinite(zoom) && zoom > 0;
}

function isFiniteCamera(source: RemoteCameraSource | null | undefined): source is RemoteCameraSource {
  return source !== null && source !== undefined && finiteCameraValues(source.X, source.Y, source.zoom);
}

function cameraTargetOf(target: RemoteCameraTarget): CameraTarget | null {
  if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) return null;
  return {
    x: target.x,
    y: target.y,
    v: finiteOr(target.vy, 0),
    ...(target.h !== undefined ? { h: target.h } : {}),
    level: target.level ?? null,
  };
}

function aimValues(aim: RemoteCameraAim): {
  readonly mx: number;
  readonly my: number;
  readonly zoom: number | undefined;
} {
  return {
    mx: finiteOr(aim.mx, FIELD_W / 2),
    my: finiteOr(aim.my, FIELD_H / 2),
    zoom: typeof aim.zoom === 'number' && Number.isFinite(aim.zoom) && aim.zoom > 0 ? aim.zoom : undefined,
  };
}

/**
 * Presentation-side follow camera for remote snapshots. It reuses the shipped
 * local camera rig (`follow`) but keeps its state on the instance: no hidden
 * globals, no simulation state. The server snapshot itself contains no camera.
 */
export class RemoteCamera {
  /** Mutable camera buffer owned by this instance; pass it as `options.camera` to projections. */
  readonly view: View;

  constructor(initial?: Partial<View> | null) {
    const zoom =
      initial && typeof initial.zoom === 'number' && Number.isFinite(initial.zoom) && initial.zoom > 0
        ? initial.zoom
        : BASE_VIEW.zoom;
    this.view = {
      X: finiteOr(initial?.X, BASE_VIEW.X),
      Y: finiteOr(initial?.Y, BASE_VIEW.Y),
      zoom,
    };
  }

  get X(): number {
    return this.view.X;
  }

  get Y(): number {
    return this.view.Y;
  }

  get zoom(): number {
    return this.view.zoom;
  }

  /** Reset to the same base view the local match starts with. */
  reset(): void {
    this.view.X = BASE_VIEW.X;
    this.view.Y = BASE_VIEW.Y;
    this.view.zoom = BASE_VIEW.zoom;
  }

  /**
   * Smoothly follow a remote local fighter for `dtSeconds`. `aim` carries the
   * local pointer/zoom presentation hints; it never changes authoritative aim.
   * Invalid dt or non-finite target coordinates leave the camera unchanged.
   */
  follow(target: RemoteCameraTarget, dtSeconds: number, aim: RemoteCameraAim = {}): void {
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return;
    const cameraTarget = cameraTargetOf(target);
    if (cameraTarget === null) return;
    const { mx, my, zoom } = aimValues(aim);
    followCamera(this.view, cameraTarget, dtSeconds, mx, my, zoom);
    if (!isFiniteCamera(this.view)) this.reset();
  }

  /** Immediately frame a target, e.g. on the first snapshot of a new match. */
  snapTo(target: RemoteCameraTarget, aim: RemoteCameraAim = {}): void {
    const cameraTarget = cameraTargetOf(target);
    if (cameraTarget === null) return;
    const { mx, my, zoom } = aimValues(aim);
    const probe: View = { X: BASE_VIEW.X, Y: BASE_VIEW.Y, zoom: BASE_VIEW.zoom };
    followCamera(probe, cameraTarget, 1, mx, my, zoom);
    followCamera(probe, cameraTarget, 1, mx, my, zoom);
    if (!isFiniteCamera(probe)) return;
    this.view.X = probe.X;
    this.view.Y = probe.Y;
    this.view.zoom = probe.zoom;
  }
}

function normalizeSeat(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}

function normalizeHero(value: number): number {
  return Number.isInteger(value) && value >= 0 && value < 4 ? value : 0;
}

function normalizeRole(value: number): number {
  // The server snapshot currently carries role -1 for a free/legacy human
  // seat (the roster does not bind a class yet). Rendering that sentinel
  // would label every remote player as "Без класса (архив)" and hide class
  // reads; use the assault slot as the same deterministic visual fallback
  // already used for the weapon/device stand-in. Bots keep roles 0..4.
  return Number.isInteger(value) && value >= 0 && value <= 4 ? value : 0;
}

/**
 * Deterministic stand-in for the unseen loadout: class role chooses the same
 * first ranged family the career class kit would use, and its wrist/device
 * slot. Free builds fall back to the hero slot for the gadget index. Models
 * stay on the valid base IDs, so any active gun family resolves safely.
 */
function visualLoadout(role: number, hero: number): Loadout {
  const classRole = validWeaponRole(role) ? role : null;
  const gadget = classRole ?? normalizeHero(hero) % 5;
  const main = rangedForRole(gadget)[0];
  return loadout({
    main,
    wristId: gadget,
    deviceId: gadget,
    ...(classRole !== null ? { weaponRole: classRole } : {}),
  });
}

function copyNumbers(values: readonly number[], minLength = 0): number[] {
  const source: readonly number[] = Array.isArray(values) ? values : [];
  const length = Math.max(minLength, source.length);
  const result: number[] = [];
  for (let index = 0; index < length; index += 1) {
    result.push(finiteOr(source[index], 0));
  }
  return result;
}

function isStatusEffect(value: string): value is StatusEffect {
  return STATUS_EFFECT_SET.has(value);
}

function applyStatuses(fighter: Fighter, statuses: readonly KernelStatusSnapshot[]): void {
  const source: readonly KernelStatusSnapshot[] = Array.isArray(statuses) ? statuses : [];
  for (const status of source) {
    if (!isStatusEffect(status.effect)) continue;
    const stacks = Number.isInteger(status.stacks) && status.stacks > 0 ? status.stacks : 0;
    if (stacks === 0) continue;
    const remaining = Number.isFinite(status.remaining) ? Math.max(0, status.remaining) : 0;
    const list: EffectStack[] = fighter.effects[status.effect];
    for (let index = 0; index < stacks; index += 1) {
      list.push({ by: fighter, time: remaining, next: 1 });
    }
  }
}

function projectFighter(source: KernelFighterSnapshot, level: LevelConfig): Fighter {
  const hero = normalizeHero(source.hero);
  const role = normalizeRole(source.role);
  const kit = visualLoadout(role, hero);
  const gun = finiteOr(source.gun, 0);
  const vx = finiteOr(source.vx, 0);
  const vy = finiteOr(source.vy, 0);
  const ground = source.ground === true;
  const fighter: Fighter = {
    ...kit,
    i: finiteOr(source.index, 0),
    name: typeof source.name === 'string' ? source.name : '',
    botLevel: source.isHuman ? 0 : 1,
    r: finiteOr(source.team, 0),
    h: hero,
    spawnIndex: finiteOr(source.spawnIndex, 0),
    friendly: 0,
    betrayals: 0,
    assists: finiteOr(source.assists, 0),
    headKills: 0,
    guards: 0,
    role,
    ...(source.bot !== null ? { robot: source.bot } : {}),
    builds: 0,
    support: 0,
    kills: finiteOr(source.kills, 0),
    deaths: finiteOr(source.deaths, 0),
    damage: finiteOr(source.damage, 0),
    captures: finiteOr(source.captures, 0),
    level,
    x: finiteOr(source.x, 0),
    y: finiteOr(source.y, 0),
    route: null,
    u: vx,
    v: vy,
    // Dash direction is not snapshotted; current velocity is the closest finite stand-in
    // and keeps the dash effect painter away from NaN transforms.
    du: vx,
    dv: vy,
    hp: finiteOr(source.hp, 0),
    max: finiteOr(source.maxHp, 1),
    shieldCap: finiteOr(source.shieldCap, 1),
    shield: finiteOr(source.shield, 0),
    inv: finiteOr(source.invulnerable, 0),
    effects: freshEffects(),
    exposure: 0,
    float: 0,
    jam: finiteOr(source.jam, 0),
    activeCD: [finiteOr(source.activeCooldown[0], 0), finiteOr(source.activeCooldown[1], 0)],
    effectTick: 0,
    attackers: new Map<Fighter, number>(),
    stun: finiteOr(source.stun, 0),
    shieldHP: 0,
    stockTime: 0,
    delay: 0,
    dead: finiteOr(source.dead, 0),
    out: source.out === true,
    e: finiteOr(source.energy, 0),
    wait: finiteOr(source.wait, 0),
    gun,
    deploy: finiteOr(source.deploy, 0),
    sphere: 0,
    guard: 0,
    toxin: 0,
    poisonTicks: 0,
    liftTime: 0,
    guidedLift: false,
    snare: 0,
    root: 0,
    shieldRoot: 0,
    slash: 0,
    reload: finiteOr(source.reload, 0),
    rocket: finiteOr(source.rocket, 0),
    face: finiteOr(source.facing, 1),
    ang: finiteOr(source.angle, 0),
    ground,
    jet: source.jet === true,
    second: source.second === true,
    dash: finiteOr(source.dash, 0),
    hit: 0,
    shieldFlash: 0,
    shieldBroken: source.shieldBroken === true,
    assistAmount: 0,
    assistTime: 0,
    phase: 0,
    run: ground ? Math.min(1, Math.abs(vx) / 262) : 0,
    airTime: 0,
    pitchVelocity: 0,
    impact: 0,
    crouch: finiteOr(source.crouch, 0),
    switchTime: finiteOr(source.switchTime, 0),
    land: 0,
    flash: 0,
    ai: 0,
    target: null,
    patient: null,
    objective: null,
    crossing: false,
    hold: 0,
    lock: false,
    wall: source.wall === true,
    flip: 0,
    kickOff: 0,
    launchX: 0,
    launchY: 0,
    flipDir: 1,
    recoil: 0,
    cargo: null,
    ammo: copyNumbers(source.ammo, 10),
    reserve: copyNumbers(source.reserve, 10),
  };
  applyStatuses(fighter, source.statuses);
  return fighter;
}

function projectProjectiles(
  sources: readonly KernelProjectileSnapshot[],
  fightersByIndex: ReadonlyMap<number, Fighter>,
  fallbackOwner: Fighter,
): Projectile[] {
  const list: readonly KernelProjectileSnapshot[] = Array.isArray(sources) ? sources : [];
  return list.map((shot) => {
    const owner = fightersByIndex.get(shot.owner) ?? fallbackOwner;
    const weapon = finiteOr(shot.weapon, 0);
    const rocket = shot.rocket === true;
    const wrist = shot.wrist === true;
    // The wire snapshot has no element tag. The Warden's authored bolt is the
    // only non-rocket, non-wrist weapon-0 projectile a warden robot fires and
    // the Hydra's energy rings/spiral are its only weapon-4 ones, so rebuilding
    // their element tags here keeps local and remote visuals equal.
    const wardenPlasma = owner.robot === 'warden' && weapon === 0 && !rocket && !wrist;
    const hydraEnergy = owner.robot === 'hydra' && weapon === 4 && !rocket && !wrist;
    const titanStrike = owner.robot === 'titan' && weapon === 8 && !rocket && !wrist;
    return {
      a: owner,
      x: finiteOr(shot.x, 0),
      y: finiteOr(shot.y, 0),
      u: finiteOr(shot.vx, 0),
      v: finiteOr(shot.vy, 0),
      age: finiteOr(shot.age, 0),
      l: finiteOr(shot.remainingLife, 0),
      n: finiteOr(shot.damage, 0),
      weapon,
      rocket,
      wrist,
      ...(wardenPlasma
        ? { tech: 'plasma' as const, device: true }
        : hydraEnergy
          ? { tech: 'energy' as const, device: true }
          : titanStrike
            ? { tracer: 1, device: true }
            : {}),
    };
  });
}

function projectDevices(sources: readonly KernelDeviceSnapshot[]): Device[] {
  const list: readonly KernelDeviceSnapshot[] = Array.isArray(sources) ? sources : [];
  return list.map((device) => ({
    owner: finiteOr(device.owner, 0),
    team: finiteOr(device.team, 0),
    role: finiteOr(device.role, 0),
    x: finiteOr(device.x, 0),
    y: finiteOr(device.y, 0),
    power: finiteOr(device.power, 0),
    // The network snapshot does not carry dome tier; the view only reads the role.
    domeLevel: 0,
    life: finiteOr(device.life, 0),
    hp: finiteOr(device.hp, 0),
    wait: finiteOr(device.wait, 0),
    angle: finiteOr(device.angle, 0),
  }));
}

function projectControl(source: KernelControlSnapshot | null, level: LevelConfig): DominationControl | null {
  if (source === null) return null;
  return {
    level,
    order: finiteOr(source.order, 0),
    rethink: finiteOr(source.rethink, 0),
    milestones: [finiteOr(source.milestones[0], 0), finiteOr(source.milestones[1], 0)],
    points: source.points.map((point) => ({
      id: point.id,
      x: finiteOr(point.x, 0),
      y: finiteOr(point.y, 0),
      slope: finiteOr(point.slope, 0),
      radius: finiteOr(point.radius, 0),
      rate: finiteOr(point.rate, 0),
      owner: finiteOr(point.owner, -1),
      taking: finiteOr(point.taking, -1),
      progress: finiteOr(point.progress, 0),
      contested: point.contested === true,
      occupied: [finiteOr(point.occupied[0], 0), finiteOr(point.occupied[1], 0)],
      pulse: finiteOr(point.pulse, 0),
      credit: finiteOr(point.credit, 0),
    })),
  };
}

function projectObjective(
  source: KernelObjectiveSnapshot | null,
  fightersByIndex: ReadonlyMap<number, Fighter>,
): Objective | null {
  if (source === null) return null;
  const mark = source.mark ? { x: finiteOr(source.mark.x, 0), y: finiteOr(source.mark.y, 0) } : undefined;
  const loot: LootItem[] = source.loot.map((item) => {
    const carrier = item.carrier === null ? null : (fightersByIndex.get(item.carrier) ?? null);
    return {
      value: finiteOr(item.value, 0),
      ...(item.x !== undefined ? { x: finiteOr(item.x, 0) } : {}),
      ...(item.y !== undefined ? { y: finiteOr(item.y, 0) } : {}),
      ...(item.owner !== undefined ? { owner: finiteOr(item.owner, 0) } : {}),
      carrier,
      remaining: item.remaining ?? null,
      used: item.used === true,
    };
  });
  for (const item of loot) {
    if (item.carrier) item.carrier.cargo = item;
  }
  return {
    mode: source.mode,
    bases: source.bases.map((base) => ({
      x: finiteOr(base.x, 0),
      y: finiteOr(base.y, 0),
      r: finiteOr(base.team, 0),
      guarded: base.guarded === true,
    })),
    marks: mark ? [{ ...mark }] : [],
    crates: source.crates.map((crate) => ({
      x: finiteOr(crate.x, 0),
      y: finiteOr(crate.y, 0),
      value: finiteOr(crate.value, 0),
      ready: finiteOr(crate.ready, 0),
      hp: finiteOr(crate.hp, 0),
      max: finiteOr(crate.max, 1),
    })),
    loot,
    artifact: source.artifact === true,
    time: [finiteOr(source.time[0], 0), finiteOr(source.time[1], 0)],
    ...(source.carryClock !== undefined ? { carryClock: finiteOr(source.carryClock, 0) } : {}),
    ...(source.guardClock !== undefined ? { guardClock: finiteOr(source.guardClock, 0) } : {}),
    ...(mark !== undefined ? { mark } : {}),
  };
}

function projectRound(source: KernelRoundSnapshot | null): RoundState | null {
  if (source === null) return null;
  const aegis = finiteOr(source.wardenAegis, 0);
  const hydra = source.hydra;
  const hydraMax = Math.max(0, finiteOr(hydra?.carapaceMax, 0));
  const pattern: HydraPattern =
    hydra?.pattern === 'rockets' || hydra?.pattern === 'spiral' ? hydra.pattern : 'ring';
  const titan = source.titan;
  const titanPattern: TitanPattern = titan?.pattern === 'seismic' ? 'seismic' : 'rail';
  return {
    siege: source.siege === true,
    index: finiteOr(source.index, 0),
    rest: finiteOr(source.rest, 0),
    waiting: source.waiting === true,
    difficulty: finiteOr(source.difficulty, 0),
    revives: finiteOr(source.revives, 0),
    bomb: source.bomb
      ? { x: finiteOr(source.bomb.x, 0), y: finiteOr(source.bomb.y, 0), time: finiteOr(source.bomb.time, 0) }
      : null,
    alarm: finiteOr(source.alarm, 0),
    bossPhase: finiteOr(source.bossPhase, 1),
    bossKind:
      source.bossKind === 'warden' || source.bossKind === 'hydra' || source.bossKind === 'titan'
        ? source.bossKind
        : 'boss',
    wardenAegis: Math.max(0, Math.min(1, aegis)),
    warden: source.warden
      ? {
          burst: Math.max(0, Math.floor(finiteOr(source.warden.burst, 0))),
          shot: Math.max(0, Math.floor(finiteOr(source.warden.shot, 0))),
          delay: finiteOr(source.warden.delay, 0),
          aimX: finiteOr(source.warden.aimX, 0),
          aimY: finiteOr(source.warden.aimY, 0),
        }
      : null,
    hydra: hydra
      ? {
          head: Math.max(0, Math.min(2, Math.floor(finiteOr(hydra.head, 0)))),
          exposed: hydra.exposed === true,
          carapace: Math.max(0, Math.min(hydraMax, finiteOr(hydra.carapace, 0))),
          carapaceMax: hydraMax,
          pattern,
          burst: Math.max(0, Math.floor(finiteOr(hydra.burst, 0))),
          shot: Math.max(0, Math.floor(finiteOr(hydra.shot, 0))),
          delay: Math.max(0, finiteOr(hydra.delay, 0)),
          aimX: finiteOr(hydra.aimX, 0),
          aimY: finiteOr(hydra.aimY, 0),
        }
      : null,
    titan: titan
      ? {
          overheated: titan.overheated === true,
          vent: Math.max(0, finiteOr(titan.vent, 0)),
          step: Math.max(0, Math.floor(finiteOr(titan.step, 0))),
          pattern: titanPattern,
          aimX: finiteOr(titan.aimX, 0),
          aimY: finiteOr(titan.aimY, 0),
        }
      : null,
  };
}

function projectTrial(source: KernelTrialSnapshot | null): TrialRun | null {
  if (source === null) return null;
  return {
    started: source.started === true,
    finished: source.finished === true,
    elapsed: finiteOr(source.elapsed, 0),
    splits: copyNumbers(source.splits),
    best: copyNumbers(source.best),
    delta: source.delta ?? null,
  };
}

function resolveCamera(options: RemoteSnapshotOptions, local: Fighter, level: LevelConfig): View {
  if (isFiniteCamera(options.camera)) {
    return { X: options.camera.X, Y: options.camera.Y, zoom: options.camera.zoom };
  }
  const previous = options.previousView;
  if (
    previous !== null &&
    previous !== undefined &&
    finiteCameraValues(previous.X, previous.Y, previous.zoom)
  ) {
    return { X: previous.X, Y: previous.Y, zoom: previous.zoom };
  }
  const camera = new RemoteCamera();
  camera.snapTo({ x: local.x, y: local.y, vy: local.v, h: local.h, level });
  return { X: camera.X, Y: camera.Y, zoom: camera.zoom };
}

function standbyFighterSnapshot(seat: number): KernelFighterSnapshot {
  const level = getLevel('ridge');
  const spawn = level.spawns[0];
  return {
    index: seat,
    name: '—',
    team: 0,
    hero: 0,
    role: 0,
    isHuman: true,
    bot: null,
    x: spawn?.[0] ?? 166,
    y: spawn?.[1] ?? 820,
    vx: 0,
    vy: 0,
    facing: 1,
    angle: 0,
    hp: 1,
    maxHp: 1,
    shield: 0,
    shieldCap: 1,
    energy: 0,
    gun: 0,
    ammo: Array.from({ length: 10 }, () => 0),
    reserve: Array.from({ length: 10 }, () => 0),
    reload: 0,
    wait: 0,
    switchTime: 0,
    deploy: 0,
    rocket: 0,
    activeCooldown: [0, 0],
    dead: 0,
    out: false,
    invulnerable: 0,
    ground: true,
    jet: false,
    second: true,
    crouch: 0,
    wall: false,
    dash: 0,
    stun: 0,
    jam: 0,
    shieldBroken: false,
    spawnIndex: 0,
    statuses: [],
    kills: 0,
    deaths: 0,
    damage: 0,
    assists: 0,
    captures: 0,
  };
}

function standbyKernelSnapshot(seat: number): KernelSnapshot {
  return {
    rulesetVersion: KERNEL_RULESET_VERSION,
    tick: 0,
    elapsedSeconds: 0,
    matchId: 0,
    mode: 'duel',
    levelId: 'ridge',
    phase: 0,
    finished: false,
    time: 0,
    timeLimit: 60,
    scoreLimit: 0,
    score: [0, 0],
    fighters: [standbyFighterSnapshot(seat)],
    projectiles: [],
    devices: [],
    control: null,
    objective: null,
    round: null,
    trial: null,
    surge: null,
  };
}

/**
 * Convert a detached `KernelSnapshot` into a fresh, plain-compatible
 * `MatchState` projection for the local renderer/HUD. No kernel object, array
 * map or fighter is shared with the result. Missing server data (events,
 * particles, feeds, presentation timers, bonus/preset data and aggregate
 * career telemetry) becomes safe neutral values instead of fabricated history.
 */
export function projectRemoteSnapshot(
  snapshot: KernelSnapshot,
  options: RemoteSnapshotOptions = {},
): RemoteMatchView {
  const level = getLevel(snapshot.levelId);
  const seat = normalizeSeat(options.localSeat);
  const sourceFighters: readonly KernelFighterSnapshot[] = Array.isArray(snapshot.fighters)
    ? snapshot.fighters
    : [];
  const players: Fighter[] = sourceFighters.map((fighter) => projectFighter(fighter, level));
  const fightersByIndex = new Map<number, Fighter>();
  for (const fighter of players) fightersByIndex.set(fighter.i, fighter);

  let local = fightersByIndex.get(seat) ?? fightersByIndex.get(0) ?? players[0];
  if (local === undefined) {
    local = projectFighter(standbyFighterSnapshot(seat), level);
    players.push(local);
    fightersByIndex.set(local.i, local);
  }

  const score = snapshot.score.map((value) => finiteOr(value, 0));
  while (score.length < 2) score.push(0);

  const surge: SurgeState | null = snapshot.surge
    ? { timer: finiteOr(snapshot.surge.timer, 0), warning: snapshot.surge.warning === true }
    : null;
  const camera = resolveCamera(options, local, level);
  const trial = projectTrial(snapshot.trial);
  const control = projectControl(snapshot.control, level);
  const objective = projectObjective(snapshot.objective, fightersByIndex);
  const round = projectRound(snapshot.round);
  // Projection-only cue: the droid rig paints its aegis bubble from `sphere`.
  // Remote views are never simulated, so this cannot absorb or block anything.
  if (round?.siege && round.index === 5 && round.bossKind === 'warden' && (round.wardenAegis ?? 0) > 0)
    for (const fighter of players)
      if (fighter.robot === 'warden' && !fighter.dead) fighter.sphere = Math.max(fighter.sphere, 1);

  return {
    P: players,
    B: projectProjectiles(snapshot.projectiles, fightersByIndex, local),
    F: [],
    p: local,
    score,
    level,
    gameType: snapshot.mode,
    trial,
    control,
    objective,
    round,
    captures: local.captures,
    t: finiteOr(snapshot.time, 0),
    X: camera.X,
    Y: camera.Y,
    zoom: camera.zoom,
    events: [],
    devices: projectDevices(snapshot.devices),
    kills: local.kills,
    id: finiteOr(snapshot.matchId, 0),
    damage: local.damage,
    support: 0,
    heads: 0,
    builds: 0,
    deaths: local.deaths,
    shake: 0,
    hurt: 0,
    mark: 0,
    feed: [],
    shots: 0,
    activeSeconds: 0,
    weaponUse: {},
    hits: 0,
    mode: finiteOr(snapshot.phase, 0),
    modeSeconds: finiteOr(snapshot.timeLimit, 0),
    modeLimit: finiteOr(snapshot.scoreLimit, 0),
    killMark: 0,
    ...(surge !== null ? { surge } : {}),
  };
}

/** Safe first frame for HUD/render code before the authoritative snapshot arrives. */
export function createStandbyRemoteView(
  localSeat: number | null | undefined = 0,
  camera?: RemoteCameraSource | null,
): RemoteMatchView {
  const seat = normalizeSeat(localSeat);
  return projectRemoteSnapshot(standbyKernelSnapshot(seat), {
    localSeat: seat,
    ...(camera !== null && camera !== undefined ? { camera } : {}),
  });
}
