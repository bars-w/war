/**
 * VK-only factory for `VkPaymentsAdapter`.
 *
 * The official `@vkontakte/vk-bridge@3.1.0` import stays inside
 * `src/platform/vk/**`. `src/app/commerce-vk.ts` imports this factory rather
 * than the SDK so web/Playgama/Android bundles never resolve it.
 */

import officialBridge from '@vkontakte/vk-bridge';
import { VkPaymentsAdapter } from './vk-payments-adapter';
import type { VkPaymentsAdapterOptions, VkPaymentsBridge } from './vk-payments-adapter';

export type {
  VkPaymentsAdapterOptions,
  VkPaymentsApi,
  VkPaymentsBridge,
  VkPaymentsFetch,
  VkPaymentsFetchInit,
  VkPaymentsFetchResponse,
  VkPaymentsGrant,
  VkPaymentsTimers,
} from './vk-payments-adapter';

/** Factory options: optional bridge override for tests; production uses the official bridge. */
export type VkPaymentsFactoryOptions = Omit<VkPaymentsAdapterOptions, 'bridge'> & {
  readonly bridge?: VkPaymentsBridge | null;
};

export type VkPaymentsFactory = (options?: VkPaymentsFactoryOptions) => VkPaymentsAdapter;

/** Official Bridge 3.1.0 singleton for the VK-only commerce composition. */
export function officialVkPaymentsBridge(): VkPaymentsBridge {
  return officialBridge;
}

/** Creates an inert adapter; catalog loading starts on `initialize()`/`listProducts()`. */
export function createVkPayments(options: VkPaymentsFactoryOptions = {}): VkPaymentsAdapter {
  const bridge = options.bridge === undefined ? officialVkPaymentsBridge() : options.bridge;
  return new VkPaymentsAdapter({ ...options, bridge });
}
