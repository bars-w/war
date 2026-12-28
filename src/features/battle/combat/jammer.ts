import type { Fighter } from '../match/model';

export const JAMMER_RADIUS = 520;
export const JAMMER_COOLDOWN = 9;
export const JAMMER_WINDUP = 4.5;
export const JAMMER_RETRY = 0.75;
export const JAMMER_DURATION = 2.8;

export interface JammerPulse {
  /** Seconds until the next pulse attempt. */
  readonly timer: number;
  /** Living, vulnerable opponents disabled by this pulse. */
  readonly targets: readonly Fighter[];
}

/**
 * Advance one jammer clock. If its field is empty when ready, the emitter
 * retries shortly instead of burning a full cooldown.
 */
export function jammerPulse(
  owner: Fighter,
  players: readonly Fighter[],
  timer: number,
  dt: number,
): JammerPulse {
  const next = timer - dt;
  if (next > 0) return { timer: next, targets: [] };
  const targets = players.filter(
    (b) =>
      b.r !== owner.r &&
      b.inv <= 0 &&
      b.dead <= 0 &&
      Math.hypot(b.x - owner.x, b.y - owner.y) <= JAMMER_RADIUS,
  );
  return targets.length ? { timer: JAMMER_COOLDOWN, targets } : { timer: JAMMER_RETRY, targets: [] };
}
