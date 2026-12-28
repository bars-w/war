import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveCosmeticPaint } from '../../features/monetization/cosmetics';

interface ExampleCatalog {
  readonly version: number;
  readonly currency: string;
  readonly products: readonly {
    readonly itemId: string;
    readonly price: number;
    readonly discount?: number;
    readonly grant:
      | { readonly kind: 'entitlement'; readonly entitlementId: string }
      | { readonly kind: 'premium_currency'; readonly amount: number };
  }[];
}

const catalog = JSON.parse(
  readFileSync(resolve(process.cwd(), 'server/config/vk-payments-catalog.example.json'), 'utf8'),
) as ExampleCatalog;

describe('VK payments example catalog matches the game cosmetics grant contract', () => {
  it('keeps the example in VK votes and only offers cosmetic or premium grants', () => {
    expect(catalog.version).toBe(1);
    expect(catalog.currency).toBe('VK');
    expect(catalog.products.length).toBeGreaterThanOrEqual(3);
    for (const product of catalog.products) {
      expect(Number.isSafeInteger(product.price)).toBe(true);
      expect(product.price).toBeGreaterThan(0);
      expect(product.discount ?? 0).toBeLessThanOrEqual(product.price);
      expect(['entitlement', 'premium_currency']).toContain(product.grant.kind);
    }
  });

  it('resolves every example entitlement to a real purchasable cosmetic paint', () => {
    const entitlements = catalog.products.filter((product) => product.grant.kind === 'entitlement');
    expect(entitlements.map((product) => product.itemId)).toEqual(['paint_polar_night', 'paint_magma']);
    for (const product of entitlements) {
      if (product.grant.kind !== 'entitlement') continue;
      expect(product.grant.entitlementId).toMatch(/^paint:/);
      expect(resolveCosmeticPaint(product.grant.entitlementId)).not.toBeNull();
    }
  });

  it('gives the example premium product a positive integer credit amount', () => {
    const premium = catalog.products.filter((product) => product.grant.kind === 'premium_currency');
    expect(premium.map((product) => product.itemId)).toEqual(['premium_credits_100']);
    for (const product of premium) {
      if (product.grant.kind !== 'premium_currency') continue;
      expect(Number.isSafeInteger(product.grant.amount)).toBe(true);
      expect(product.grant.amount).toBeGreaterThan(0);
    }
  });
});
