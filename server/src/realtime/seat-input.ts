/**
 * Strict wire validation for the kernel's supported SeatInput fields. The
 * kernel sanitizes/clamps internally for local/Playgama callers; the
 * authoritative server additionally rejects garbage, non-finite numbers,
 * unknown fields and out-of-range values before they reach a match.
 */
import type { SeatInput } from '../../../src/features/battle/kernel/match-kernel';

export const MAX_AIM_COORDINATE = 100_000;
export const MAX_SWAP_SLOT = 6;
export const MAX_ORDER = 6;
export const MAX_SPAWN_CHOICE = 63;

export const SEAT_INPUT_BOOLEAN_KEYS = [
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

const BOOLEAN_KEYS: ReadonlySet<string> = new Set(SEAT_INPUT_BOOLEAN_KEYS);
const ALLOWED_KEYS: ReadonlySet<string> = new Set([
  ...SEAT_INPUT_BOOLEAN_KEYS,
  'move',
  'aimX',
  'aimY',
  'swap',
  'order',
  'spawnChoice',
]);

export type SeatInputValidation = { readonly ok: true; readonly input: SeatInput } | { readonly ok: false };

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isIntegerInRange(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

/** Accepts exactly the supported SeatInput keys with finite values inside documented limits. */
export function validateSeatInput(value: unknown): SeatInputValidation {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false };
  const record = value as Readonly<Record<string, unknown>>;
  const result: { -readonly [K in keyof SeatInput]: SeatInput[K] } = {};

  for (const key of Object.keys(record)) {
    if (!ALLOWED_KEYS.has(key)) return { ok: false };
    const raw = record[key];
    if (BOOLEAN_KEYS.has(key)) {
      if (typeof raw !== 'boolean') return { ok: false };
      result[key as (typeof SEAT_INPUT_BOOLEAN_KEYS)[number]] = raw;
      continue;
    }
    if (key === 'move') {
      if (!isFiniteNumber(raw) || raw < -1 || raw > 1) return { ok: false };
      result.move = raw;
      continue;
    }
    if (key === 'aimX' || key === 'aimY') {
      if (!isFiniteNumber(raw) || Math.abs(raw) > MAX_AIM_COORDINATE) return { ok: false };
      result[key] = raw;
      continue;
    }
    if (key === 'swap') {
      if (raw !== false && !isIntegerInRange(raw, -1, MAX_SWAP_SLOT)) return { ok: false };
      result.swap = raw;
      continue;
    }
    if (key === 'order') {
      if (typeof raw !== 'boolean' && !isIntegerInRange(raw, 0, MAX_ORDER)) return { ok: false };
      result.order = raw;
      continue;
    }
    if (key === 'spawnChoice') {
      if (!isIntegerInRange(raw, 0, MAX_SPAWN_CHOICE)) return { ok: false };
      result.spawnChoice = raw;
    }
  }
  return { ok: true, input: result };
}
