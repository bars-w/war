import { describe, expect, it } from 'vitest';
import { paint, paints, spec } from '../career/career';
import { freshProfile } from '../career/career';
import { COSMETIC_ENTITLEMENTS, resolveCosmeticPaint } from './cosmetics';

describe('cosmetic entitlements', () => {
  it('maps only explicit paint entitlements to known cosmetic paints', () => {
    expect(Object.keys(COSMETIC_ENTITLEMENTS).length).toBeGreaterThan(0);
    for (const [entitlementId, paintId] of Object.entries(COSMETIC_ENTITLEMENTS)) {
      expect(paint(paintId)?.id).toBe(paintId);
      expect(resolveCosmeticPaint(entitlementId)).toBe(paintId);
    }
    expect(new Set(Object.values(COSMETIC_ENTITLEMENTS))).toEqual(new Set(paints.map((item) => item.id)));
  });

  it('rejects unknown, malformed and weapon-like entitlement ids', () => {
    for (const id of ['', 'paint:unknown', 'weapon:railgun', 'paint:magma ', '__proto__', 'toString']) {
      expect(resolveCosmeticPaint(id)).toBeNull();
    }
  });

  it('ownership of a cosmetic never changes combat stats', () => {
    const profile = freshProfile();
    const before = spec(profile);
    for (const entitlementId of Object.keys(COSMETIC_ENTITLEMENTS)) {
      const paintId = resolveCosmeticPaint(entitlementId);
      expect(paintId).not.toBeNull();
      if (paintId !== null && !profile.owned.includes(paintId)) profile.owned.push(paintId);
    }
    const after = spec(profile);
    expect(after.max).toBe(before.max);
    expect(after.shieldCap).toBe(before.shieldCap);
    expect(after.weaponFactor).toBe(before.weaponFactor);
    expect(after.power).toBe(before.power);
    expect(after.pace).toBe(before.pace);
    expect(after.main).toBe(before.main);
  });
});
