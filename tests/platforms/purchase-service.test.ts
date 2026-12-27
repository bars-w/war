import { describe, expect, it, vi } from 'vitest';
import type { PurchasePort, PurchaseReceipt } from '../../src/platform/contracts';
import { PurchaseService } from '../../src/platform/services/PurchaseService';

function receipt(overrides: Partial<PurchaseReceipt> = {}): PurchaseReceipt {
  return {
    productId: 'founders-pack',
    status: 'purchased',
    transactionId: 'tx-100',
    verificationToken: 'server-issued-receipt',
    ...overrides,
  };
}

function fakePort(result: PurchaseReceipt): PurchasePort {
  return { purchase: vi.fn(() => Promise.resolve(result)) };
}

describe('PurchaseService', () => {
  it('reports unavailable without a real purchase port', async () => {
    const verify = vi.fn(() => Promise.resolve(true));
    expect(await new PurchaseService(undefined, verify).purchase('founders-pack')).toEqual({
      status: 'unavailable',
      productId: 'founders-pack',
    });
    expect(verify).not.toHaveBeenCalled();
  });

  it('requires verifier confirmation and processes each transaction once', async () => {
    const port = fakePort(receipt());
    const verify = vi.fn(() => Promise.resolve(true));
    const service = new PurchaseService(port, verify);
    expect(await service.purchase('founders-pack')).toEqual({
      status: 'verified',
      productId: 'founders-pack',
      transactionId: 'tx-100',
    });
    expect(await service.purchase('founders-pack')).toEqual({
      status: 'duplicate',
      productId: 'founders-pack',
      transactionId: 'tx-100',
    });
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it('does not process an unverified or malformed receipt', async () => {
    const deny = new PurchaseService(fakePort(receipt()), () => Promise.resolve(false));
    expect(await deny.purchase('founders-pack')).toEqual({
      status: 'unverified',
      productId: 'founders-pack',
    });
    const tokenMissing = new PurchaseService(fakePort(receipt({ verificationToken: undefined })), () =>
      Promise.resolve(true),
    );
    expect(await tokenMissing.purchase('founders-pack')).toEqual({
      status: 'unverified',
      productId: 'founders-pack',
    });
    const wrongProduct = new PurchaseService(fakePort(receipt({ productId: 'other' })), () =>
      Promise.resolve(true),
    );
    expect(await wrongProduct.purchase('founders-pack')).toEqual({
      status: 'unverified',
      productId: 'founders-pack',
    });
  });

  it('maps cancellation, pending and errors without granting', async () => {
    const verify = vi.fn(() => Promise.resolve(true));
    for (const status of ['cancelled', 'pending', 'failed', 'unavailable'] as const) {
      const result = await new PurchaseService(fakePort(receipt({ status })), verify).purchase(
        'founders-pack',
      );
      expect(result.status).toBe(status);
    }
    const rejecting: PurchasePort = { purchase: () => Promise.reject(new Error('store offline')) };
    expect(await new PurchaseService(rejecting, verify).purchase('founders-pack')).toEqual({
      status: 'failed',
      productId: 'founders-pack',
    });
    expect(verify).not.toHaveBeenCalled();
  });
});
