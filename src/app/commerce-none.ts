import type { CreateWarCommerce } from './commerce-types';

/** Web and VK builds have no commerce composition; the storefront stays unchanged. */
export const createWarCommerce: CreateWarCommerce = () => null;
