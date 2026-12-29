import { Rng } from '../../../core/Rng';
import type { LoadoutOptions } from '../../../data/data';
import type { CombatBonus, MatchModifiers, TrialCourse } from '../match/model';
import { KERNEL_RULESET_VERSION, KERNEL_STEP_SECONDS } from './constants';
import { projectSnapshot, type KernelSnapshot } from './projection';
import { createMatchSimulation, type SeatInput, type SeatInputs } from './simulation';

export { KERNEL_RULESET_VERSION, KERNEL_STEP_SECONDS };
export type { SeatInput, SeatInputs };
export type {
  KernelBombSnapshot,
  KernelControlPointSnapshot,
  KernelControlSnapshot,
  KernelDeviceSnapshot,
  KernelFighterSnapshot,
  KernelHydraSnapshot,
  KernelObjectiveBaseSnapshot,
  KernelObjectiveCrateSnapshot,
  KernelObjectiveLootSnapshot,
  KernelObjectiveSnapshot,
  KernelProjectileSnapshot,
  KernelRoundSnapshot,
  KernelSnapshot,
  KernelStatusSnapshot,
  KernelTrialSnapshot,
  KernelTitanSnapshot,
  KernelWardenSnapshot,
} from './projection';

/** A roster slot driven by a human. Every other roster slot is a bot. */
export interface KernelHumanSeat {
  /** Fighter index in the roster (duel: 0..1, co-op siege: 0..3, other modes: 0..5). */
  readonly index: number;
  /** Optional display callsign; the roster name is kept when omitted. */
  readonly callsign?: string;
}

/**
 * Plain, JSON-compatible kernel configuration.
 *
 * Seats use the existing roster slots: seat 0 keeps the legacy hero/kit/bonus
 * path, while other human seats reuse the hero, class and loadout that the
 * roster assigns to that slot (and lose the co-op bot damage handicap).
 * Arbitrary per-seat loadout/hero replacement and late seat reassignment are
 * intentionally left to the network adapter / a later slice.
 */
export interface MatchKernelConfig {
  /** Seed for the gameplay RNG; only the low 32 bits are used. */
  readonly seed: number;
  /** Stable match id used by legacy state and replay. Defaults to 1. */
  readonly matchId?: number;
  /** Hero class for seat 0, 0..3. Defaults to 0. */
  readonly hero?: number;
  /** Any existing game mode id. Defaults to `team`. */
  readonly mode?: string;
  /** Existing arena id; unknown ids follow the existing default arena. */
  readonly levelId?: string;
  readonly kit?: LoadoutOptions;
  readonly bonus?: CombatBonus;
  readonly course?: TrialCourse | null;
  readonly modifiers?: MatchModifiers;
  /** Human seats. Defaults to seat 0; an empty list creates an all-bot match. */
  readonly humans?: readonly KernelHumanSeat[];
}

/** One normalized input frame per simulated tick, stored in order from tick 0. */
export interface MatchReplay {
  readonly rulesetVersion: number;
  readonly stepSeconds: number;
  readonly config: MatchKernelConfig;
  readonly tick: number;
  readonly inputs: readonly SeatInputs[];
}

/**
 * Pure, fixed-step battle kernel for a server or Playgama host.
 *
 * `step` accepts one sample per human seat keyed by roster index; missing seats
 * or seats that are not human are neutral and never throw. After `finished`
 * becomes true, further calls are no-ops and do not append replay history.
 */
export interface MatchKernel {
  readonly rulesetVersion: number;
  readonly stepSeconds: number;
  readonly tick: number;
  readonly finished: boolean;
  readonly humanSeats: readonly number[];
  readonly config: MatchKernelConfig;
  step(inputs?: SeatInputs): void;
  snapshot(): KernelSnapshot;
  /** Replay-based checkpoint: full config/seed plus normalized inputs for every accepted tick. */
  exportReplay(): MatchReplay;
}

const BOOLEAN_INPUT_KEYS = [
  'fire',
  'shield',
  'jump',
  'jet',
  'up',
  'crouch',
  'down',
  'reload',
  'interact',
  'overload',
  'recover',
  'preset',
  'deploy',
  'wrist',
] as const;

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

/** Deep-copy JSON-like data and reject functions, cycles, class instances and non-finite numbers. */
function clonePlain<T>(value: T, label: string, seen = new WeakSet<object>()): T {
  if (value === null || typeof value === 'undefined') return value;
  const kind = typeof value;
  if (kind === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`${label} must contain only finite numbers`);
    return value;
  }
  if (kind === 'string' || kind === 'boolean') return value;
  if (kind !== 'object') throw new TypeError(`${label} must contain only plain data, got ${kind}`);
  const object = value as object;
  if (seen.has(object)) throw new TypeError(`${label} must not contain cycles`);
  seen.add(object);
  let copy: unknown;
  if (Array.isArray(object)) {
    copy = object.map((child: unknown, index) => clonePlain(child, `${label}[${index}]`, seen));
  } else {
    const prototype = Object.getPrototypeOf(object) as unknown;
    if (prototype !== Object.prototype && prototype !== null)
      throw new TypeError(`${label} must contain only plain objects or arrays`);
    const record: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(object)) {
      if (child === undefined) continue;
      record[key] = clonePlain(child, `${label}.${key}`, seen);
    }
    copy = record;
  }
  seen.delete(object);
  return copy as T;
}

interface NormalizedConfig {
  readonly config: MatchKernelConfig;
  readonly humans: readonly KernelHumanSeat[];
}

function normalizeConfig(raw: MatchKernelConfig): NormalizedConfig {
  if (!raw || typeof raw !== 'object') throw new TypeError('Kernel config must be an object');
  if (typeof raw.seed !== 'number' || !Number.isFinite(raw.seed))
    throw new TypeError('Kernel config seed must be a finite number');
  const seed = raw.seed >>> 0;
  const matchId = raw.matchId ?? 1;
  if (!Number.isInteger(matchId) || matchId < 0)
    throw new RangeError('Kernel config matchId must be a non-negative integer');
  const hero = raw.hero ?? 0;
  if (!Number.isInteger(hero) || hero < 0 || hero > 3)
    throw new RangeError('Kernel config hero must be an integer in 0..3');
  const mode = raw.mode ?? 'team';
  if (typeof mode !== 'string') throw new TypeError('Kernel config mode must be a string');
  const levelId = raw.levelId ?? 'ridge';
  if (typeof levelId !== 'string') throw new TypeError('Kernel config levelId must be a string');
  const rawHumans: unknown = raw.humans ?? [{ index: 0 }];
  if (!isUnknownArray(rawHumans)) throw new TypeError('Kernel config humans must be an array');
  const seen = new Set<number>();
  const humans: KernelHumanSeat[] = [];
  for (const [position, value] of rawHumans.entries()) {
    if (!value || typeof value !== 'object')
      throw new TypeError(`Kernel human seat ${position} must be an object`);
    const seat = value as Record<string, unknown>;
    const index = seat.index;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0)
      throw new RangeError(`Kernel human seat ${position} index must be a non-negative integer`);
    if (seen.has(index)) throw new RangeError(`Duplicate human seat index ${index}`);
    const callsign = seat.callsign;
    if (callsign !== undefined && typeof callsign !== 'string')
      throw new TypeError(`Kernel human seat ${index} callsign must be a string`);
    seen.add(index);
    humans.push({ index, ...(callsign !== undefined ? { callsign } : {}) });
  }
  const config: MatchKernelConfig = {
    seed,
    matchId,
    hero,
    mode,
    levelId,
    humans: humans.map((seat) => ({ ...seat })),
    ...(raw.kit !== undefined ? { kit: clonePlain(raw.kit, 'config.kit') } : {}),
    ...(raw.bonus !== undefined ? { bonus: clonePlain(raw.bonus, 'config.bonus') } : {}),
    ...(raw.course !== undefined ? { course: clonePlain(raw.course, 'config.course') } : {}),
    ...(raw.modifiers !== undefined ? { modifiers: clonePlain(raw.modifiers, 'config.modifiers') } : {}),
  };
  return { config, humans };
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Normalize one untrusted input sample to the small set of supported scalar fields. */
function sanitizeSeatInput(raw: unknown): SeatInput {
  if (!raw || typeof raw !== 'object') return {};
  const input = raw as Record<string, unknown>;
  const result: {
    -readonly [K in keyof SeatInput]: SeatInput[K];
  } = {};
  const move = finite(input.move);
  if (move !== undefined) result.move = Math.max(-1, Math.min(1, move));
  const aimX = finite(input.aimX);
  const aimY = finite(input.aimY);
  if (aimX !== undefined) result.aimX = aimX;
  if (aimY !== undefined) result.aimY = aimY;
  for (const key of BOOLEAN_INPUT_KEYS) if (input[key] === true) result[key] = true;
  const swap = finite(input.swap);
  if (swap !== undefined) result.swap = swap;
  if (typeof input.order === 'boolean') {
    result.order = input.order;
  } else {
    const order = finite(input.order);
    if (order !== undefined) result.order = order;
  }
  const spawnChoice = finite(input.spawnChoice);
  if (spawnChoice !== undefined && Number.isInteger(spawnChoice)) result.spawnChoice = spawnChoice;
  return result;
}

function sanitizeInputs(raw: SeatInputs | undefined, humanSeats: readonly number[]): SeatInputs {
  const result: Record<number, SeatInput> = {};
  if (!raw || typeof raw !== 'object') return result;
  const record = raw as Record<number, unknown>;
  for (const index of humanSeats) {
    if (record[index] === undefined) continue;
    const input = sanitizeSeatInput(record[index]);
    if (Object.keys(input).length > 0) result[index] = input;
  }
  return result;
}

/**
 * Create a deterministic match. No module globals, wall clock, DOM, audio,
 * camera or platform SDK participate: the same normalized config, seed and
 * per-tick seat inputs produce the same snapshots on server and host.
 */
export function createMatchKernel(rawConfig: MatchKernelConfig): MatchKernel {
  const { config, humans } = normalizeConfig(rawConfig);
  const humanSeats = humans.map((seat) => seat.index).sort((a, b) => a - b);
  const humanSet = new Set(humanSeats);
  const rng = new Rng(config.seed ?? 0);
  const simulation = createMatchSimulation({
    id: config.matchId ?? 1,
    random: () => rng.next(),
    cls: config.hero ?? 0,
    snd: () => {},
    kit: config.kit,
    bonus: config.bonus,
    gameType: config.mode ?? 'team',
    levelId: config.levelId ?? 'ridge',
    course: config.course ?? null,
    modifiers: config.modifiers,
    humans,
    presentation: false,
  });
  const rosterSize = simulation.state.P.length;
  for (const index of humanSeats) {
    if (index >= rosterSize)
      throw new RangeError(`Human seat ${index} is outside the roster (0..${rosterSize - 1} for this mode)`);
  }
  const recordConfig = clonePlain(config, 'config');
  let tick = 0;
  const inputsLog: SeatInputs[] = [];

  return {
    rulesetVersion: KERNEL_RULESET_VERSION,
    stepSeconds: KERNEL_STEP_SECONDS,
    get tick(): number {
      return tick;
    },
    get finished(): boolean {
      return simulation.finished;
    },
    get humanSeats(): readonly number[] {
      return [...humanSeats];
    },
    get config(): MatchKernelConfig {
      return clonePlain(recordConfig, 'config');
    },
    step(inputs?: SeatInputs): void {
      if (simulation.finished) return;
      const clean = sanitizeInputs(inputs, humanSeats);
      simulation.step(KERNEL_STEP_SECONDS, clean);
      inputsLog.push(clean);
      tick++;
    },
    snapshot(): KernelSnapshot {
      return projectSnapshot(simulation.state, tick, humanSet, KERNEL_RULESET_VERSION);
    },
    exportReplay(): MatchReplay {
      return {
        rulesetVersion: KERNEL_RULESET_VERSION,
        stepSeconds: KERNEL_STEP_SECONDS,
        config: clonePlain(recordConfig, 'replay.config'),
        tick,
        inputs: inputsLog.map((entry, index) => clonePlain(entry, `replay.inputs[${index}]`)),
      };
    },
  };
}

/**
 * Restore a match from a replay checkpoint by replaying its inputs from tick 0.
 * This is deterministic replay, not an O(1) full-state save: cost grows with tick.
 */
export function restoreMatchKernel(replay: MatchReplay): MatchKernel {
  if (!replay || typeof replay !== 'object') throw new TypeError('Replay must be an object');
  if (replay.rulesetVersion !== KERNEL_RULESET_VERSION)
    throw new Error(
      `Unsupported replay ruleset version ${String(replay.rulesetVersion)}; expected ${KERNEL_RULESET_VERSION}`,
    );
  if (replay.stepSeconds !== KERNEL_STEP_SECONDS)
    throw new Error(`Unsupported replay step ${String(replay.stepSeconds)}; expected ${KERNEL_STEP_SECONDS}`);
  if (!Number.isInteger(replay.tick) || replay.tick < 0)
    throw new RangeError('Replay tick must be a non-negative integer');
  const replayInputs: unknown = replay.inputs;
  if (!isUnknownArray(replayInputs) || replayInputs.length !== replay.tick)
    throw new RangeError('Replay inputs length must equal tick');
  const kernel = createMatchKernel(replay.config);
  for (let index = 0; index < replayInputs.length; index++) {
    if (kernel.finished) throw new Error(`Replay contains input after match finished at tick ${index}`);
    kernel.step(replayInputs[index] as SeatInputs | undefined);
  }
  if (kernel.tick !== replay.tick)
    throw new Error(`Replay tick mismatch: expected ${replay.tick}, restored ${kernel.tick}`);
  return kernel;
}
