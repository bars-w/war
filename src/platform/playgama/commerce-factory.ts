/**
 * Convenience factory for the Playgama commerce adapters.
 *
 * It only constructs the adapters over one shared bridge; it does not call
 * `bridge.initialize()` and does not initialize the adapters. The composition
 * root must first await `bridge.initialize()`, then call `initialize()` on both
 * returned adapters before using their capabilities.
 */

import officialBridge from '@playgama/bridge';
import { PlaygamaAdsAdapter } from './playgama-ads-adapter';
import type { PlaygamaAdsAdapterOptions, PlaygamaAdsBridge } from './playgama-ads-adapter';
import { PlaygamaPaymentsAdapter } from './playgama-payments-adapter';
import type { PlaygamaGrantMap, PlaygamaPaymentsBridge } from './playgama-payments-adapter';

/** The official Bridge 2.5.3 instance satisfies both narrow surfaces. */
export interface PlaygamaCommerceBridge extends PlaygamaAdsBridge, PlaygamaPaymentsBridge {}

export interface PlaygamaCommerceOptions {
  /** Injected bridge shared by both adapters; defaults to the official bridge. */
  readonly bridge?: PlaygamaCommerceBridge;
  /** Real Playgama SKUs mapped to cosmetic entitlements or premium currency. */
  readonly grantMap: PlaygamaGrantMap;
  /** Advertising options except `bridge` (timeouts, placements, logger). */
  readonly ads?: Omit<PlaygamaAdsAdapterOptions, 'bridge'>;
}

export interface PlaygamaCommerce {
  readonly ads: PlaygamaAdsAdapter;
  readonly payments: PlaygamaPaymentsAdapter;
}

/**
 * Official Bridge singleton for the Playgama-only app composition. Keeping
 * this accessor here means app code never imports the SDK package directly.
 */
export function officialPlaygamaCommerceBridge(): PlaygamaCommerceBridge {
  return officialBridge;
}

export function createPlaygamaCommerce(options: PlaygamaCommerceOptions): PlaygamaCommerce {
  const bridge: PlaygamaCommerceBridge = options.bridge ?? officialBridge;
  return {
    ads: new PlaygamaAdsAdapter({ ...options.ads, bridge }),
    payments: new PlaygamaPaymentsAdapter({ bridge, grantMap: options.grantMap }),
  };
}
