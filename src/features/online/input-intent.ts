import type { SeatInput } from '../battle/kernel/match-kernel';
import type { MatchCommand } from '../battle/match/model';

const MAX_AIM_COORDINATE = 100_000;
const MAX_ORDER = 6;
const MAX_SWAP = 6;
const MIN_SWAP = -1;
const MAX_SPAWN_CHOICE = 63;

/** Presentation camera used to translate screen-space pointer coordinates. */
export interface SeatInputCamera {
  readonly X: number;
  readonly Y: number;
  readonly zoom: number;
}

/** Current controlled fighter; kept in the context for explicit callers. */
export interface SeatInputFighter {
  readonly x: number;
  readonly y: number;
  readonly angle?: number;
  readonly ang?: number;
  readonly vx?: number;
  readonly vy?: number;
}

export interface SeatInputContext {
  /** Current presentation camera. Pointer coordinates are relative to its top-left corner. */
  readonly camera: SeatInputCamera;
  /**
   * Current controlled fighter. Mapping is intentionally camera-relative and
   * world-absolute, so the fighter position does not change the pointer target.
   */
  readonly fighter?: SeatInputFighter;
  /**
   * Precomputed bore offset, if the caller already has one. It is not applied
   * here: `aimX`/`aimY` is the world target point and the simulation adds the
   * bore offset from the fighter's live pose itself.
   */
  readonly lineOfFire?: number;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Convert the local screen-space command contract into one world-space
 * `SeatInput` sample for the authoritative kernel.
 *
 * - `mx`/`my` are logical 1280x720 screen coordinates: `world = camera + screen / zoom`.
 *   The result is an absolute world aim point, exactly like the legacy seat-0 adapter.
 *   Missing/non-finite pointer or camera data omits both aim fields so the fighter
 *   keeps its current facing (the kernel's documented neutral behaviour).
 * - Held keys and triggers are copied 1:1 from the legacy mapping, including
 *   `KeyC` crouch, `KeyS` down and `KeyE` interact which are not part of the
 *   minimal screen command but are present in the input frame.
 * - Absent edges stay absent (`order`, `spawnChoice`, aim); neutral booleans are
 *   explicit `false` and `swap` is explicit `false`, which the wire validator accepts.
 * - The returned object is freshly allocated and contains only finite numbers and
 *   protocol-valid enum values. Input is never mutated.
 */
export function mapCommandToSeatInput(command: MatchCommand, context: SeatInputContext): SeatInput {
  const K = command.K ?? {};
  const input: { -readonly [K in keyof SeatInput]: SeatInput[K] } = {
    move: (K.KeyD === true ? 1 : 0) - (K.KeyA === true ? 1 : 0),
    fire: command.fire === true,
    shield: command.shield === true,
    jump: command.jump === true,
    jet: K.KeyW === true || K.Space === true,
    up: K.KeyW === true,
    crouch: K.KeyC === true,
    down: K.KeyS === true,
    reload: K.KeyR === true,
    interact: K.KeyE === true,
    overload: K.KeyZ === true,
    recover: K.KeyX === true,
    preset: K.KeyB === true,
    deploy: K.KeyG === true,
    wrist: K.KeyF === true,
    swap: isIntegerInRange(command.swap, MIN_SWAP, MAX_SWAP) ? command.swap : false,
  };

  const aim = worldAim(command.mx, command.my, context.camera);
  if (aim !== null) {
    input.aimX = aim.x;
    input.aimY = aim.y;
  }

  if (typeof command.order === 'boolean') {
    input.order = command.order;
  } else if (isIntegerInRange(command.order, 0, MAX_ORDER)) {
    input.order = command.order;
  }
  if (isIntegerInRange(command.spawnChoice, 0, MAX_SPAWN_CHOICE)) {
    input.spawnChoice = command.spawnChoice;
  }
  return input;
}

function worldAim(
  mx: number | undefined,
  my: number | undefined,
  camera: SeatInputCamera,
): { readonly x: number; readonly y: number } | null {
  if (!isFiniteNumber(mx) || !isFiniteNumber(my)) return null;
  if (!isFiniteNumber(camera.X) || !isFiniteNumber(camera.Y) || !isFiniteNumber(camera.zoom)) {
    return null;
  }
  if (camera.zoom <= 0) return null;
  const x = camera.X + mx / camera.zoom;
  const y = camera.Y + my / camera.zoom;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return {
    x: clamp(x, -MAX_AIM_COORDINATE, MAX_AIM_COORDINATE),
    y: clamp(y, -MAX_AIM_COORDINATE, MAX_AIM_COORDINATE),
  };
}
