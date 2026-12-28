import { KERNEL_STEP_SECONDS } from '../battle/kernel/constants';
import type {
  KernelDeviceSnapshot,
  KernelFighterSnapshot,
  KernelProjectileSnapshot,
  KernelSnapshot,
} from '../battle/kernel/match-kernel';

/** Default presentation delay: about 1.5 snapshots at the server's 15 Hz cadence. */
export const DEFAULT_INTERPOLATION_DELAY_MS = 100;
/** Larger receipt gaps are treated as a discontinuity and snap to the newer snapshot. */
export const DEFAULT_MAX_INTERPOLATION_GAP_MS = 250;
/** Per-pair fighter movement above this is treated as a teleport / respawn. */
export const DEFAULT_MAX_FIGHTER_STEP = 420;
/** Per-pair projectile movement above this is treated as a different shot. */
export const DEFAULT_MAX_PROJECTILE_STEP = 900;
/** Per-pair device movement above this is treated as a redeploy. */
export const DEFAULT_MAX_DEVICE_STEP = 320;
/** Enough history to cover a configurable delay of several 15 Hz snapshots. */
export const DEFAULT_INTERPOLATION_HISTORY = 8;

export interface InterpolationBufferOptions {
  /** Render delay in milliseconds. Defaults to 100 ms. */
  readonly delayMs?: number;
  /** Maximum receipt-time span for a blended pair. Defaults to 250 ms. */
  readonly maxGapMs?: number;
  /** Maximum fighter translation allowed for one blended pair. */
  readonly maxFighterStep?: number;
  /** Maximum projectile translation allowed for one blended pair. */
  readonly maxProjectileStep?: number;
  /** Maximum device translation allowed for one blended pair. */
  readonly maxDeviceStep?: number;
  /** Number of confirmed snapshots retained. Defaults to 8 (minimum 2). */
  readonly historySize?: number;
  /**
   * Optional external clock in milliseconds. When omitted the buffer uses
   * `advance(dtMs)` as its presentation clock (for example from playback
   * `step(dtSeconds)`), which also freezes while gameplay is paused.
   */
  readonly nowMs?: () => number;
}

export interface InterpolationThresholds {
  readonly maxFighterStep?: number;
  readonly maxProjectileStep?: number;
  readonly maxDeviceStep?: number;
}

interface InterpolationSample {
  snapshot: KernelSnapshot;
  receivedAtMs: number;
}

interface ResolvedThresholds {
  readonly maxFighterStep: number;
  readonly maxProjectileStep: number;
  readonly maxDeviceStep: number;
}

const EPSILON = 1e-9;

function positiveFinite(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function nonNegativeFinite(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function resolveThresholds(options: InterpolationThresholds): ResolvedThresholds {
  return {
    maxFighterStep: positiveFinite(options.maxFighterStep, DEFAULT_MAX_FIGHTER_STEP),
    maxProjectileStep: positiveFinite(options.maxProjectileStep, DEFAULT_MAX_PROJECTILE_STEP),
    maxDeviceStep: positiveFinite(options.maxDeviceStep, DEFAULT_MAX_DEVICE_STEP),
  };
}

function normalizeAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function lerp(from: number, to: number, alpha: number): number {
  return from + (to - from) * alpha;
}

function lerpAngle(from: number, to: number, alpha: number): number {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return to;
  if (alpha <= 0) return from;
  if (alpha >= 1) return to;
  return normalizeAngle(from + normalizeAngle(to - from) * alpha);
}

function sameSnapshotBasis(older: KernelSnapshot, newer: KernelSnapshot): boolean {
  return (
    older.matchId === newer.matchId &&
    older.rulesetVersion === newer.rulesetVersion &&
    older.mode === newer.mode &&
    older.levelId === newer.levelId &&
    older.phase === newer.phase &&
    !older.finished &&
    !newer.finished
  );
}

function sameFighterIdentity(older: KernelFighterSnapshot, newer: KernelFighterSnapshot): boolean {
  return (
    older.index === newer.index &&
    older.name === newer.name &&
    older.team === newer.team &&
    older.hero === newer.hero &&
    older.role === newer.role &&
    older.isHuman === newer.isHuman &&
    older.bot === newer.bot
  );
}

/**
 * Match fighters by stable roster index. A changed roster (count, index,
 * team, hero, role, or bot identity) disables blending for the whole pair.
 */
function matchOlderFighters(
  older: KernelSnapshot,
  newer: KernelSnapshot,
): Map<number, KernelFighterSnapshot> | null {
  if (older.fighters.length !== newer.fighters.length) return null;
  const byIndex = new Map<number, KernelFighterSnapshot>();
  for (const fighter of older.fighters) {
    if (byIndex.has(fighter.index)) return null;
    byIndex.set(fighter.index, fighter);
  }
  const seenNewer = new Set<number>();
  for (const fighter of newer.fighters) {
    if (seenNewer.has(fighter.index)) return null;
    seenNewer.add(fighter.index);
    const previous = byIndex.get(fighter.index);
    if (previous === undefined || !sameFighterIdentity(previous, fighter)) return null;
  }
  return byIndex;
}

function canBlendFighter(
  older: KernelFighterSnapshot,
  newer: KernelFighterSnapshot,
  maxStep: number,
): boolean {
  if (older.dead > 0 || newer.dead > 0 || older.out || newer.out) return false;
  if (older.spawnIndex !== newer.spawnIndex) return false;
  // A fresh spawn resets spawn protection upward; never blend across a
  // death/respawn that happened entirely between two confirmed snapshots.
  if (newer.invulnerable > older.invulnerable + EPSILON) return false;
  if (
    !Number.isFinite(older.x) ||
    !Number.isFinite(older.y) ||
    !Number.isFinite(newer.x) ||
    !Number.isFinite(newer.y) ||
    !Number.isFinite(older.vx) ||
    !Number.isFinite(older.vy) ||
    !Number.isFinite(newer.vx) ||
    !Number.isFinite(newer.vy) ||
    !Number.isFinite(older.angle) ||
    !Number.isFinite(newer.angle)
  ) {
    return false;
  }
  return Math.hypot(newer.x - older.x, newer.y - older.y) <= maxStep;
}

function blendFighter(
  older: KernelFighterSnapshot,
  newer: KernelFighterSnapshot,
  alpha: number,
  maxStep: number,
): KernelFighterSnapshot {
  if (!canBlendFighter(older, newer, maxStep)) return newer;
  const blended: KernelFighterSnapshot = {
    ...newer,
    x: lerp(older.x, newer.x, alpha),
    y: lerp(older.y, newer.y, alpha),
    vx: lerp(older.vx, newer.vx, alpha),
    vy: lerp(older.vy, newer.vy, alpha),
    angle: lerpAngle(older.angle, newer.angle, alpha),
  };
  if (
    blended.x === newer.x &&
    blended.y === newer.y &&
    blended.vx === newer.vx &&
    blended.vy === newer.vy &&
    blended.angle === newer.angle
  ) {
    return newer;
  }
  return blended;
}

function sameProjectileIdentity(older: KernelProjectileSnapshot, newer: KernelProjectileSnapshot): boolean {
  return (
    older.owner === newer.owner &&
    older.team === newer.team &&
    older.weapon === newer.weapon &&
    older.damage === newer.damage &&
    older.rocket === newer.rocket &&
    older.wrist === newer.wrist
  );
}

function finiteProjectile(shot: KernelProjectileSnapshot): boolean {
  return (
    Number.isFinite(shot.x) &&
    Number.isFinite(shot.y) &&
    Number.isFinite(shot.vx) &&
    Number.isFinite(shot.vy) &&
    Number.isFinite(shot.age) &&
    Number.isFinite(shot.remainingLife)
  );
}

/**
 * Projectiles have no network id. Match them conservatively within the two
 * snapshots by immutable shot identity plus monotonic age/remaining life and
 * bounded movement; ambiguity picks the closest expected trajectory.
 */
function blendProjectiles(
  olderShots: readonly KernelProjectileSnapshot[],
  newerShots: readonly KernelProjectileSnapshot[],
  alpha: number,
  maxStep: number,
  simulationDeltaSeconds: number,
): KernelProjectileSnapshot[] {
  const usedOlder = new Set<number>();
  const result: KernelProjectileSnapshot[] = [];
  for (const newer of newerShots) {
    let bestIndex = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let index = 0; index < olderShots.length; index += 1) {
      if (usedOlder.has(index)) continue;
      const older = olderShots[index];
      if (older === undefined) continue;
      if (!sameProjectileIdentity(older, newer)) continue;
      if (!finiteProjectile(older) || !finiteProjectile(newer)) continue;
      if (newer.age + EPSILON < older.age) continue;
      if (newer.remainingLife > older.remainingLife + EPSILON) continue;
      const distance = Math.hypot(newer.x - older.x, newer.y - older.y);
      if (!(distance <= maxStep)) continue;
      const ageDelta = newer.age - older.age;
      const score = distance + Math.abs(ageDelta - simulationDeltaSeconds) * 1000;
      if (score < bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    }
    const previous = bestIndex >= 0 ? olderShots[bestIndex] : undefined;
    if (previous === undefined) {
      result.push(newer);
      continue;
    }
    usedOlder.add(bestIndex);
    const blended: KernelProjectileSnapshot = {
      ...newer,
      x: lerp(previous.x, newer.x, alpha),
      y: lerp(previous.y, newer.y, alpha),
      vx: lerp(previous.vx, newer.vx, alpha),
      vy: lerp(previous.vy, newer.vy, alpha),
      age: Math.max(0, lerp(previous.age, newer.age, alpha)),
      remainingLife: Math.max(0, lerp(previous.remainingLife, newer.remainingLife, alpha)),
    };
    const unchanged =
      blended.x === newer.x &&
      blended.y === newer.y &&
      blended.vx === newer.vx &&
      blended.vy === newer.vy &&
      blended.age === newer.age &&
      blended.remainingLife === newer.remainingLife;
    result.push(unchanged ? newer : blended);
  }
  return result;
}

function sameDeviceIdentity(older: KernelDeviceSnapshot, newer: KernelDeviceSnapshot): boolean {
  return older.owner === newer.owner && older.team === newer.team && older.role === newer.role;
}

function finiteDevice(device: KernelDeviceSnapshot): boolean {
  return (
    Number.isFinite(device.x) &&
    Number.isFinite(device.y) &&
    Number.isFinite(device.angle) &&
    Number.isFinite(device.life) &&
    Number.isFinite(device.hp)
  );
}

/**
 * Devices are owned one-per-fighter; pair by owner/team/role and reject
 * redeploy/repair discontinuities (a fresh device has more life/HP again).
 */
function blendDevices(
  olderDevices: readonly KernelDeviceSnapshot[],
  newerDevices: readonly KernelDeviceSnapshot[],
  alpha: number,
  maxStep: number,
): KernelDeviceSnapshot[] {
  const usedOlder = new Set<number>();
  const result: KernelDeviceSnapshot[] = [];
  for (const newer of newerDevices) {
    let bestIndex = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < olderDevices.length; index += 1) {
      if (usedOlder.has(index)) continue;
      const older = olderDevices[index];
      if (older === undefined) continue;
      if (!sameDeviceIdentity(older, newer)) continue;
      if (!finiteDevice(older) || !finiteDevice(newer)) continue;
      if (newer.life > older.life + EPSILON) continue;
      if (newer.hp > older.hp + EPSILON) continue;
      const distance = Math.hypot(newer.x - older.x, newer.y - older.y);
      if (!(distance <= maxStep)) continue;
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    const previous = bestIndex >= 0 ? olderDevices[bestIndex] : undefined;
    if (previous === undefined) {
      result.push(newer);
      continue;
    }
    usedOlder.add(bestIndex);
    const blended: KernelDeviceSnapshot = {
      ...newer,
      x: lerp(previous.x, newer.x, alpha),
      y: lerp(previous.y, newer.y, alpha),
      angle: lerpAngle(previous.angle, newer.angle, alpha),
    };
    const unchanged = blended.x === newer.x && blended.y === newer.y && blended.angle === newer.angle;
    result.push(unchanged ? newer : blended);
  }
  return result;
}

/**
 * Pure presentation-only blend of two confirmed server snapshots.
 *
 * Only local kinematics are blended: fighter x/y/vx/vy/angle, projectile
 * x/y/vx/vy/age/remainingLife, and device x/y/angle. Every authoritative or
 * discrete field (HP, shield, energy, score, ammo, dead/out, owners, teams,
 * statuses, weapon/role, phase, objective/control/round, timers) is copied
 * exactly from `newer`. Incompatible pairs, respawns, teleports and unsafe
 * projectile/device matches snap to the exact `newer` entry instead of mixing.
 */
export function interpolateSnapshots(
  older: KernelSnapshot,
  newer: KernelSnapshot,
  alpha: number,
  thresholds: InterpolationThresholds = {},
): KernelSnapshot {
  if (!Number.isFinite(alpha)) return newer;
  if (alpha <= 0) return older;
  if (alpha >= 1) return newer;
  if (!sameSnapshotBasis(older, newer)) return newer;
  const olderFighters = matchOlderFighters(older, newer);
  if (olderFighters === null) return newer;

  const resolved = resolveThresholds(thresholds);
  const elapsed = newer.elapsedSeconds - older.elapsedSeconds;
  const simulationDeltaSeconds =
    Number.isFinite(elapsed) && elapsed >= 0
      ? elapsed
      : Math.max(0, newer.tick - older.tick) * KERNEL_STEP_SECONDS;
  const fighters = newer.fighters.map((fighter) => {
    const previous = olderFighters.get(fighter.index);
    if (previous === undefined) return fighter;
    return blendFighter(previous, fighter, alpha, resolved.maxFighterStep);
  });
  const projectiles = blendProjectiles(
    older.projectiles,
    newer.projectiles,
    alpha,
    resolved.maxProjectileStep,
    simulationDeltaSeconds,
  );
  const devices = blendDevices(older.devices, newer.devices, alpha, resolved.maxDeviceStep);
  const blended =
    fighters.some((fighter, index) => fighter !== newer.fighters[index]) ||
    projectiles.some((shot, index) => shot !== newer.projectiles[index]) ||
    devices.some((device, index) => device !== newer.devices[index]);
  if (!blended) return newer;
  return {
    ...newer,
    score: [...newer.score],
    fighters,
    projectiles,
    devices,
  };
}

/**
 * Pure receipt-time interpolation buffer for confirmed `KernelSnapshot`s.
 * It never predicts or simulates: sampling before the oldest retained snapshot
 * clamps to that snapshot, sampling after the newest clamps to the newest, and
 * an unpaired timeline returns the latest confirmed snapshot.
 */
export class InterpolationBuffer {
  readonly delayMs: number;
  readonly maxGapMs: number;

  private readonly thresholds: ResolvedThresholds;
  private readonly maxHistory: number;
  private readonly externalNow: (() => number) | null;
  private internalNowMs = 0;
  private samples: InterpolationSample[] = [];

  constructor(options: InterpolationBufferOptions = {}) {
    this.delayMs = nonNegativeFinite(options.delayMs, DEFAULT_INTERPOLATION_DELAY_MS);
    this.maxGapMs = positiveFinite(options.maxGapMs, DEFAULT_MAX_INTERPOLATION_GAP_MS);
    this.thresholds = resolveThresholds(options);
    const history = positiveFinite(options.historySize, DEFAULT_INTERPOLATION_HISTORY);
    this.maxHistory = Math.max(2, Math.floor(history));
    this.externalNow = options.nowMs ?? null;
  }

  get size(): number {
    return this.samples.length;
  }

  get latest(): KernelSnapshot | null {
    return this.samples.at(-1)?.snapshot ?? null;
  }

  /** Current presentation clock in milliseconds (external clock when supplied). */
  get clockMs(): number {
    if (this.externalNow !== null) {
      const value = this.externalNow();
      if (Number.isFinite(value)) return value;
    }
    return this.internalNowMs;
  }

  /** Advance the internal presentation clock; ignored when `nowMs` is injected. */
  advance(dtMs: number): void {
    if (this.externalNow !== null) return;
    if (!Number.isFinite(dtMs) || dtMs <= 0) return;
    this.internalNowMs += dtMs;
  }

  /**
   * Store a confirmed snapshot stamped at `receivedAtMs`, or at the current
   * presentation clock when omitted. Returns false for stale/out-of-order
   * ticks or receipt times (after a new match resets the buffer).
   */
  push(snapshot: KernelSnapshot, receivedAtMs?: number): boolean {
    const received = receivedAtMs ?? this.clockMs;
    if (!Number.isFinite(received)) return false;
    const last = this.samples.at(-1);
    if (last !== undefined) {
      if (snapshot.matchId !== last.snapshot.matchId) {
        this.samples = [];
      } else {
        if (!(snapshot.tick > last.snapshot.tick)) return false;
        if (received < last.receivedAtMs) return false;
        if (received === last.receivedAtMs) {
          last.snapshot = snapshot;
          return true;
        }
      }
    }
    this.samples.push({ snapshot, receivedAtMs: received });
    while (this.samples.length > this.maxHistory) this.samples.shift();
    return true;
  }

  clear(): void {
    this.samples = [];
  }

  /**
   * Sample at an absolute render time (or `clockMs - delayMs` by default).
   * Returns null only when no confirmed snapshot is buffered.
   */
  sample(renderTimeMs: number = this.clockMs - this.delayMs): KernelSnapshot | null {
    const count = this.samples.length;
    const latest = this.samples[count - 1];
    if (latest === undefined) return null;
    const oldest = this.samples[0];
    if (oldest === undefined || count === 1) return latest.snapshot;
    if (!Number.isFinite(renderTimeMs) || renderTimeMs >= latest.receivedAtMs) return latest.snapshot;
    if (renderTimeMs <= oldest.receivedAtMs) return oldest.snapshot;

    for (let index = 1; index < count; index += 1) {
      const newer = this.samples[index];
      const older = this.samples[index - 1];
      if (newer === undefined || older === undefined || renderTimeMs > newer.receivedAtMs) continue;
      if (renderTimeMs === newer.receivedAtMs) return newer.snapshot;
      if (renderTimeMs === older.receivedAtMs) return older.snapshot;
      const span = newer.receivedAtMs - older.receivedAtMs;
      if (!(span > 0) || span > this.maxGapMs) return newer.snapshot;
      const alpha = (renderTimeMs - older.receivedAtMs) / span;
      if (alpha <= 0) return older.snapshot;
      if (alpha >= 1) return newer.snapshot;
      return interpolateSnapshots(older.snapshot, newer.snapshot, alpha, this.thresholds);
    }
    return latest.snapshot;
  }

  /** Sample at the current presentation clock minus `delayMs`. */
  sampleNow(): KernelSnapshot | null {
    return this.sample(this.clockMs - this.delayMs);
  }
}
