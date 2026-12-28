/**
 * VK-only factory for `VkAdsAdapter`.
 *
 * Only `src/platform/vk/**` may import `@vkontakte/vk-bridge`. The VK
 * composition (`src/app/commerce-vk.ts`, selected by the `@commerce` alias
 * only for `GAMEKIT_PLATFORM=vk`) imports this factory rather than the SDK or
 * the adapter class directly. Web/Playgama/Android never resolve this module,
 * so neither the official bridge nor the adapter enters their bundles.
 */

import officialBridge from '@vkontakte/vk-bridge';
import { VkAdsAdapter } from './vk-ads-adapter';
import type { VkAdsAdapterOptions, VkAdsBridge } from './vk-ads-adapter';

export type { VkAdsAdapterOptions, VkAdsBridge } from './vk-ads-adapter';

/** Adapter options with an optional injected bridge (tests use a fake bridge). */
export type VkAdsFactoryOptions = Omit<VkAdsAdapterOptions, 'bridge'> & {
  readonly bridge?: VkAdsBridge | null;
};

export type VkAdsFactory = (options?: VkAdsFactoryOptions) => VkAdsAdapter;

/**
 * Official Bridge 3.1.0 singleton for the VK-only app composition. Keeping
 * this accessor here means app code never imports the SDK package directly.
 */
export function officialVkAdsBridge(): VkAdsBridge {
  return officialBridge;
}

/**
 * Creates an inert adapter: `initialize()` is not called here. The VK
 * composition must call it only after `platform.init()` acknowledged
 * `VKWebAppInit`, and must not block game boot on its result.
 */
export function createVkAds(options: VkAdsFactoryOptions = {}): VkAdsAdapter {
  const bridge = options.bridge === undefined ? officialVkAdsBridge() : options.bridge;
  return new VkAdsAdapter({ ...options, bridge });
}
