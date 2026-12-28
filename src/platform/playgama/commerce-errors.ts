/**
 * Shared, SDK-free error and logging primitives for the Playgama commerce
 * adapters (`playgama-ads-adapter.ts`, `playgama-payments-adapter.ts`).
 *
 * Errors and outcomes never carry raw SDK error objects, receipts or tokens:
 * only fixed, documented codes and fixed messages leave an adapter.
 */

/** Safe, documented error codes for operations that have no error channel in the port. */
export type PlaygamaCommerceErrorCode = 'catalog_failed' | 'restore_failed';

const MESSAGES: Readonly<Record<PlaygamaCommerceErrorCode, string>> = {
  catalog_failed: 'Playgama payments catalog could not be read',
  restore_failed: 'Playgama purchases could not be restored',
};

/**
 * Typed rejection for `listProducts()` / `restore()`, whose port signatures
 * only return plain arrays. The message is fixed; raw SDK errors are never
 * attached so receipts, tokens or vendor details cannot leak to callers/logs.
 */
export class PlaygamaCommerceError extends Error {
  readonly code: PlaygamaCommerceErrorCode;

  constructor(code: PlaygamaCommerceErrorCode) {
    super(MESSAGES[code]);
    this.name = 'PlaygamaCommerceError';
    this.code = code;
  }
}

/** Optional diagnostics sink. Adapters only emit fixed, token-free warnings. */
export interface PlaygamaCommerceLogger {
  warn(message: string): void;
}
