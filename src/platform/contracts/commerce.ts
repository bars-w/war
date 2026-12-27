export type PurchaseStatus = 'purchased' | 'pending' | 'cancelled' | 'failed' | 'unavailable';

export interface PurchaseReceipt {
  readonly productId: string;
  readonly status: PurchaseStatus;
  readonly transactionId?: string;
  /** Proof passed to a server-side verifier; never a secret key. */
  readonly verificationToken?: string;
  readonly message?: string;
}

export interface PurchasePort {
  purchase(productId: string): Promise<PurchaseReceipt>;
  restore?(): Promise<readonly PurchaseReceipt[]>;
}
export type PurchaseVerifier = (receipt: PurchaseReceipt) => Promise<boolean>;

export type VerifiedPurchaseResult =
  | { readonly status: 'verified'; readonly productId: string; readonly transactionId: string }
  | { readonly status: 'duplicate'; readonly productId: string; readonly transactionId: string }
  | {
      readonly status: 'pending' | 'cancelled' | 'failed' | 'unavailable' | 'unverified';
      readonly productId: string;
    };
