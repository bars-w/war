import type { PurchasePort, PurchaseVerifier, VerifiedPurchaseResult } from '../contracts/commerce';

/**
 * Entitlement gate for client purchases: an adapter result alone is not enough.
 * A server/trusted verifier must confirm the receipt before processing, and each
 * transaction is processed at most once. Never embed secret keys in the client.
 */
export class PurchaseService {
  private readonly port: PurchasePort | undefined;
  private readonly verify: PurchaseVerifier;
  private readonly processed = new Set<string>();
  private readonly inFlight = new Set<string>();

  constructor(port: PurchasePort | undefined, verify: PurchaseVerifier) {
    this.port = port;
    this.verify = verify;
  }

  async purchase(productId: string): Promise<VerifiedPurchaseResult> {
    if (!this.port) return { status: 'unavailable', productId };
    if (this.inFlight.has(productId)) return { status: 'pending', productId };
    this.inFlight.add(productId);
    try {
      const receipt = await this.port.purchase(productId);
      if (receipt.status !== 'purchased')
        return {
          status:
            receipt.status === 'pending'
              ? 'pending'
              : receipt.status === 'cancelled'
                ? 'cancelled'
                : receipt.status === 'unavailable'
                  ? 'unavailable'
                  : 'failed',
          productId,
        };
      if (!receipt.transactionId || !receipt.verificationToken) return { status: 'unverified', productId };
      if (receipt.productId !== productId) return { status: 'unverified', productId };
      if (this.processed.has(receipt.transactionId)) {
        return { status: 'duplicate', productId, transactionId: receipt.transactionId };
      }
      const verified = await this.verify(receipt);
      if (!verified) return { status: 'unverified', productId };
      if (this.processed.has(receipt.transactionId)) {
        return { status: 'duplicate', productId, transactionId: receipt.transactionId };
      }
      this.processed.add(receipt.transactionId);
      return { status: 'verified', productId, transactionId: receipt.transactionId };
    } catch {
      return { status: 'failed', productId };
    } finally {
      this.inFlight.delete(productId);
    }
  }
}
