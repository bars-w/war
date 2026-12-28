import type { ProductDefinition } from './entitlements';

/** One configured SKU: a permanent cosmetic entitlement or premium currency. */
export type CommerceGrantSpec =
  | { readonly kind: 'entitlement'; readonly entitlementId: string }
  | { readonly kind: 'consumable'; readonly currency: 'premium'; readonly amount: number };

/** SKU → grant map supplied by the platform composition (never by adapters). */
export type CommerceGrantMap = Readonly<Record<string, CommerceGrantSpec>>;

/** Reward for one confirmed rewarded-ad completion. */
export interface CommerceRewardConfig {
  readonly productId: string;
  readonly amount: number;
}

/** Converts a configured SKU into the pure ledger's product definition. */
export function productFromGrantSpec(productId: string, spec: CommerceGrantSpec): ProductDefinition {
  if (spec.kind === 'entitlement') {
    return { id: productId, kind: 'permanent', entitlementId: spec.entitlementId };
  }
  return { id: productId, kind: 'consumable', currency: spec.currency, amount: spec.amount };
}
