/**
 * Platform-neutral commerce ports. Adapters own every SDK call and translate
 * results into these plain outcomes; UI and game features never see SDK types.
 */

export type ServiceStatus = 'unavailable' | 'initializing' | 'ready' | 'failed';

export interface AdCapabilities {
  readonly interstitial: boolean;
  readonly rewarded: boolean;
  readonly banner: boolean;
}

export type AdStatus = 'completed' | 'dismissed' | 'unavailable' | 'failed';

/**
 * A request id ties one explicit user request to one outcome. A reward may be
 * granted only for `completed` with the matching request id, never for
 * `dismissed`, `unavailable` or `failed`.
 */
export interface AdOutcome {
  readonly requestId: string;
  readonly status: AdStatus;
  readonly errorCode?: string;
}

export interface BannerOutcome {
  readonly status: 'shown' | 'unavailable' | 'failed';
  readonly errorCode?: string;
}

export interface AdsPort {
  readonly status: ServiceStatus;
  capabilities(): AdCapabilities;
  showInterstitial(requestId: string): Promise<AdOutcome>;
  showRewarded(requestId: string): Promise<AdOutcome>;
  showBanner(placement: string): Promise<BannerOutcome>;
  hideBanner(): Promise<void>;
}

export interface PurchaseCapabilities {
  readonly catalog: boolean;
  readonly purchase: boolean;
  readonly restore: boolean;
  readonly consume: boolean;
}

/** Display-only product data. The price always comes from the platform SDK. */
export interface StoreProduct {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly price: string;
  readonly currencyCode: string;
  readonly priceValue?: number;
}

export type PurchaseStatus = 'purchased' | 'pending' | 'cancelled' | 'unavailable' | 'failed';

export type PurchaseGrant =
  | {
      readonly kind: 'entitlement';
      readonly productId: string;
      readonly entitlementId: string;
      readonly transactionId: string;
    }
  | {
      readonly kind: 'consumable';
      readonly productId: string;
      readonly currency: 'soft' | 'premium';
      readonly amount: number;
      readonly transactionId: string;
    };

export interface PurchaseOutcome {
  readonly status: PurchaseStatus;
  readonly grant?: PurchaseGrant;
  readonly errorCode?: string;
}

export type ConsumeStatus = 'consumed' | 'not_applicable' | 'failed';

export interface PurchasesPort {
  readonly status: ServiceStatus;
  capabilities(): PurchaseCapabilities;
  listProducts(): Promise<readonly StoreProduct[]>;
  /** Must be called only from an explicit user purchase action. */
  purchase(productId: string): Promise<PurchaseOutcome>;
  /** Permanent owned products and paid-but-unprocessed consumables. */
  restore(): Promise<readonly PurchaseGrant[]>;
  /** Only for platforms where the game consumes a granted consumable. */
  consume(grant: PurchaseGrant): Promise<ConsumeStatus>;
  /**
   * Optional transaction ids whose grants are revoked according to the latest
   * authenticated platform reconciliation snapshot (for example VK server
   * inventory orders with status `refunded`). The list is replaced on each
   * successful reconciliation and is not cumulative. Adapters without
   * server-confirmed refunds omit this method, so existing platforms keep
   * their behaviour unchanged.
   */
  revocations?(): readonly string[];
}
