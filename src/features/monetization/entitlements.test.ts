import { describe, expect, it } from 'vitest';
import {
  applyPurchase,
  emptyMonetizationState,
  readMonetizationState,
  revokePurchase,
  spendCurrency,
  type ProductDefinition,
} from './entitlements';

const skin: ProductDefinition = {
  id: 'skin_selin_aurora',
  kind: 'permanent',
  entitlementId: 'skin:selin:aurora',
};

const crystalPack: ProductDefinition = {
  id: 'crystals_60',
  kind: 'consumable',
  currency: 'premium',
  amount: 60,
};

describe('monetization entitlements', () => {
  it('starts empty with stable accounts for both currencies', () => {
    const state = emptyMonetizationState();
    expect(state.ownedEntitlements).toEqual([]);
    expect(state.transactions).toEqual([]);
    expect(state.accounts.soft).toEqual({ balance: 0, debt: 0 });
    expect(state.accounts.premium).toEqual({ balance: 0, debt: 0 });
  });

  it('grants a permanent cosmetic once per transaction', () => {
    const first = applyPurchase(emptyMonetizationState(), skin, 'order-1');
    expect(first.applied).toBe(true);
    expect(first.state.ownedEntitlements).toEqual(['skin:selin:aurora']);

    const duplicate = applyPurchase(first.state, skin, 'order-1');
    expect(duplicate.applied).toBe(false);
    expect(duplicate.reason).toBe('duplicate_transaction');
    expect(duplicate.state).toBe(first.state);
  });

  it('does not grant the same permanent cosmetic twice for different transactions', () => {
    const first = applyPurchase(emptyMonetizationState(), skin, 'order-1');
    const second = applyPurchase(first.state, skin, 'order-2');
    expect(second.applied).toBe(false);
    expect(second.reason).toBe('already_owned');
    expect(second.state).toBe(first.state);
  });

  it('adds consumable premium currency and records the transaction', () => {
    const result = applyPurchase(emptyMonetizationState(), crystalPack, 'order-3');
    expect(result.applied).toBe(true);
    expect(result.state.accounts.premium).toEqual({ balance: 60, debt: 0 });
    expect(result.state.transactions).toEqual([
      {
        transactionId: 'order-3',
        productId: 'crystals_60',
        status: 'applied',
        grant: { kind: 'consumable', currency: 'premium', amount: 60 },
      },
    ]);
  });

  it('does not mutate the previous state or reuse its arrays', () => {
    const before = emptyMonetizationState();
    const result = applyPurchase(before, skin, 'order-1');
    expect(before.ownedEntitlements).toEqual([]);
    expect(before.transactions).toEqual([]);
    expect(result.state.ownedEntitlements).not.toBe(before.ownedEntitlements);
    expect(result.state.transactions).not.toBe(before.transactions);
  });

  it('rejects malformed transactions and products without changing state', () => {
    const before = emptyMonetizationState();
    for (const id of ['', '   ', 'order\u0000bad']) {
      const result = applyPurchase(before, skin, id);
      expect(result.applied).toBe(false);
      expect(result.reason).toBe('invalid_transaction');
      expect(result.state).toBe(before);
    }
    const invalid = applyPurchase(
      before,
      { id: '', kind: 'consumable', currency: 'premium', amount: 10 },
      'order-1',
    );
    expect(invalid.applied).toBe(false);
    expect(invalid.reason).toBe('invalid_product');
    expect(invalid.state).toBe(before);
    const fractional = applyPurchase(before, { ...crystalPack, amount: 1.5 }, 'order-1');
    expect(fractional.applied).toBe(false);
    expect(fractional.reason).toBe('invalid_product');
  });

  it('revokes a permanent entitlement and makes the refund idempotent', () => {
    const bought = applyPurchase(emptyMonetizationState(), skin, 'order-1').state;
    const refunded = revokePurchase(bought, 'order-1');
    expect(refunded.applied).toBe(true);
    expect(refunded.state.ownedEntitlements).toEqual([]);
    expect(refunded.state.transactions[0]).toMatchObject({ transactionId: 'order-1', status: 'refunded' });

    const again = revokePurchase(refunded.state, 'order-1');
    expect(again.applied).toBe(false);
    expect(again.reason).toBe('already_refunded');
    expect(again.state).toBe(refunded.state);

    const replay = applyPurchase(refunded.state, skin, 'order-1');
    expect(replay.applied).toBe(false);
    expect(replay.reason).toBe('duplicate_transaction');
  });

  it('ignores refunds for unknown transactions', () => {
    const before = emptyMonetizationState();
    const result = revokePurchase(before, 'missing');
    expect(result.applied).toBe(false);
    expect(result.reason).toBe('unknown_transaction');
    expect(result.state).toBe(before);
  });

  it('revokes unspent premium currency from a consumable purchase', () => {
    const bought = applyPurchase(emptyMonetizationState(), crystalPack, 'order-1').state;
    const refunded = revokePurchase(bought, 'order-1');
    expect(refunded.applied).toBe(true);
    expect(refunded.state.accounts.premium).toEqual({ balance: 0, debt: 0 });
  });

  it('turns an already-spent currency refund into debt and blocks further premium spending', () => {
    const bought = applyPurchase(emptyMonetizationState(), crystalPack, 'order-1').state;
    const spent = spendCurrency(bought, 'premium', 45);
    expect(spent.applied).toBe(true);
    expect(spent.state.accounts.premium).toEqual({ balance: 15, debt: 0 });

    const refunded = revokePurchase(spent.state, 'order-1');
    expect(refunded.applied).toBe(true);
    expect(refunded.state.accounts.premium).toEqual({ balance: 0, debt: 45 });

    const blocked = spendCurrency(refunded.state, 'premium', 1);
    expect(blocked.applied).toBe(false);
    expect(blocked.reason).toBe('debt_outstanding');
    expect(blocked.state).toBe(refunded.state);

    const nextPack = applyPurchase(refunded.state, crystalPack, 'order-2');
    expect(nextPack.applied).toBe(true);
    expect(nextPack.state.accounts.premium).toEqual({ balance: 15, debt: 0 });
  });

  it('refuses to overspend or spend non-positive amounts', () => {
    const bought = applyPurchase(emptyMonetizationState(), crystalPack, 'order-1').state;
    expect(spendCurrency(bought, 'premium', 61).applied).toBe(false);
    expect(spendCurrency(bought, 'premium', 0).applied).toBe(false);
    expect(spendCurrency(bought, 'premium', -3).applied).toBe(false);
    expect(spendCurrency(bought, 'soft', 1).applied).toBe(false);
    expect(spendCurrency(bought, 'premium', 60).state.accounts.premium).toEqual({ balance: 0, debt: 0 });
  });

  it('round-trips a persisted journal, including debt and refunded records', () => {
    const bought = applyPurchase(emptyMonetizationState(), crystalPack, 'order-1').state;
    const spent = spendCurrency(bought, 'premium', 45).state;
    const refunded = revokePurchase(spent, 'order-1').state;
    const owned = applyPurchase(refunded, skin, 'order-2').state;
    expect(readMonetizationState(JSON.parse(JSON.stringify(owned)) as unknown)).toEqual(owned);
  });

  it('rejects malformed persisted ledgers instead of dropping them silently', () => {
    const valid = applyPurchase(emptyMonetizationState(), crystalPack, 'order-1').state;
    const clone = (): Record<string, unknown> => JSON.parse(JSON.stringify(valid)) as Record<string, unknown>;
    const corruptions: unknown[] = [
      null,
      [],
      {},
      { ...clone(), version: 2 },
      { ...clone(), accounts: null },
      { ...clone(), accounts: { soft: { balance: -1, debt: 0 }, premium: { balance: 0, debt: 0 } } },
      { ...clone(), accounts: { soft: { balance: 0, debt: 0 }, premium: { balance: 1.5, debt: 0 } } },
      { ...clone(), ownedEntitlements: [''] },
      { ...clone(), ownedEntitlements: ['paint:magma', 'paint:magma'] },
      { ...clone(), transactions: 'bad' },
    ];
    for (const bad of corruptions) expect(readMonetizationState(bad)).toBeNull();
    const badTx = clone();
    badTx.transactions = [{ transactionId: 't1', productId: 'crystals_60', status: 'pending', grant: {} }];
    expect(readMonetizationState(badTx)).toBeNull();
    const duplicateTx = clone();
    const tx = (duplicateTx.transactions as unknown[])[0];
    duplicateTx.transactions = [tx, tx];
    expect(readMonetizationState(duplicateTx)).toBeNull();
  });
});
