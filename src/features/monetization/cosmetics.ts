import { paint } from '../career/career';

/**
 * Explicit permanent-entitlement → cosmetic paint mapping. Only these ids may
 * be delivered by a permanent commerce grant; none of them affects combat.
 */
export const COSMETIC_ENTITLEMENTS: Readonly<Record<string, number>> = Object.freeze({
  'paint:polar_night': 10,
  'paint:magma': 11,
  'paint:quartz': 12,
  'paint:brass': 13,
});

/** Resolves an entitlement id to a known cosmetic paint id, or null. */
export function resolveCosmeticPaint(entitlementId: string): number | null {
  if (!Object.prototype.hasOwnProperty.call(COSMETIC_ENTITLEMENTS, entitlementId)) return null;
  const paintId = COSMETIC_ENTITLEMENTS[entitlementId];
  if (typeof paintId !== 'number' || !Number.isInteger(paintId)) return null;
  return paint(paintId) === undefined ? null : paintId;
}
