import { isSha256Hex } from './tokens';

const SAFE_PLAYER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const RESERVED_IDS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

export function assertValidDate(value: Date, label: string): void {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new RangeError(`${label} must be a valid Date`);
  }
}

export function assertSessionWindow(now: Date, expiresAt: Date): void {
  assertValidDate(now, 'now');
  assertValidDate(expiresAt, 'expiresAt');
  if (expiresAt.getTime() <= now.getTime()) {
    throw new RangeError('expiresAt must be strictly after now');
  }
}

export function assertAuthHash(value: string, label: string): void {
  if (!isSha256Hex(value)) {
    throw new RangeError(`${label} must be a lowercase SHA-256 hex digest`);
  }
}

export function assertVkUserId(value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError('vkUserId must be a positive safe integer');
  }
}

export function assertInternalPlayerId(value: string): void {
  if (
    value.length === 0 ||
    value.length > 64 ||
    !SAFE_PLAYER_ID_PATTERN.test(value) ||
    RESERVED_IDS.has(value)
  ) {
    throw new RangeError('playerId must be a 1..64 character safe ASCII id');
  }
}
