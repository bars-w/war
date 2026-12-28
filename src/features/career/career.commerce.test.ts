import { describe, expect, it } from 'vitest';
import { CAREER_BACKUP_KEY, CAREER_PROFILE_KEY, CAREER_QUARANTINE_KEY, CareerStore } from './career.store';
import { crystalPrice, paints } from './career';
import type { MonetizationState, ProductDefinition } from '../monetization/entitlements';
import type { CareerStorage } from './career.store';
import type { CareerProfileV4 } from './career.types';

const NOW = Date.UTC(2026, 11, 28, 12, 0, 0);
const clock = { now: () => NOW };

function memory(initialData: Record<string, string> = {}) {
  const data = new Map(Object.entries(initialData));
  const storage: CareerStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
  return { storage, data };
}

const pack80: ProductDefinition = {
  id: 'crystals_80',
  kind: 'consumable',
  currency: 'premium',
  amount: 80,
};
const pack240: ProductDefinition = {
  id: 'crystals_240',
  kind: 'consumable',
  currency: 'premium',
  amount: 240,
};
const polarNight: ProductDefinition = {
  id: 'paint_polar_night',
  kind: 'permanent',
  entitlementId: 'paint:polar_night',
};

function rawProfile(storage: CareerStorage): CareerProfileV4 {
  const raw = storage.getItem(CAREER_PROFILE_KEY);
  if (raw === null) throw new Error('missing profile');
  return JSON.parse(raw) as CareerProfileV4;
}

function seedCrystals(storage: CareerStorage, crystals: number): void {
  const raw = rawProfile(storage);
  raw.meta.crystals = crystals;
  delete raw.commerce;
  storage.setItem(CAREER_PROFILE_KEY, JSON.stringify(raw));
}

describe('CareerStore commerce grants', () => {
  it('credits a premium consumable once, persists the journal and survives reload', () => {
    const { storage } = memory();
    const store = new CareerStore(storage, clock);
    expect(store.view.meta.crystals).toBe(0);
    expect(store.view.commerce).toBeUndefined();

    const result = store.applyCommerceGrant(pack80, 'order-1');
    expect(result).toEqual({ applied: true, persisted: true });
    expect(store.view.meta.crystals).toBe(80);
    expect(store.view.commerce?.accounts.premium).toEqual({ balance: 80, debt: 0 });
    expect(store.view.commerce?.transactions).toEqual([
      {
        transactionId: 'order-1',
        productId: 'crystals_80',
        status: 'applied',
        grant: { kind: 'consumable', currency: 'premium', amount: 80 },
      },
    ]);
    expect(store.saved).toBe(true);

    const reloaded = new CareerStore(storage, clock);
    expect(reloaded.view.meta.crystals).toBe(80);
    expect(reloaded.view.commerce?.transactions).toHaveLength(1);
    expect(reloaded.view.commerce?.accounts.premium.balance).toBe(80);
  });

  it('makes duplicate transactions, restore replays and reload replays idempotent', () => {
    const { storage } = memory();
    const store = new CareerStore(storage, clock);
    expect(store.applyCommerceGrant(pack80, 'order-1').applied).toBe(true);

    const duplicate = store.applyCommerceGrant(pack80, 'order-1');
    expect(duplicate.applied).toBe(false);
    expect(duplicate.reason).toBe('duplicate_transaction');
    expect(store.view.meta.crystals).toBe(80);
    expect(store.view.commerce?.transactions).toHaveLength(1);

    const reloaded = new CareerStore(storage, clock);
    const restoredAgain = reloaded.applyCommerceGrant(pack80, 'order-1');
    expect(restoredAgain.applied).toBe(false);
    expect(restoredAgain.reason).toBe('duplicate_transaction');
    expect(reloaded.view.meta.crystals).toBe(80);
    expect(reloaded.view.commerce?.transactions).toHaveLength(1);

    expect(reloaded.applyCommerceGrant(pack240, 'order-2').applied).toBe(true);
    expect(reloaded.view.meta.crystals).toBe(320);
    expect(reloaded.view.commerce?.transactions).toHaveLength(2);
  });

  it('keeps legacy crystals when seeding the journal on the first commerce grant', () => {
    const { storage } = memory();
    const boot = new CareerStore(storage, clock);
    seedCrystals(storage, 50);
    const store = new CareerStore(storage, clock);
    expect(store.view.meta.crystals).toBe(50);
    expect(store.view.commerce).toBeUndefined();

    expect(store.applyCommerceGrant(pack80, 'order-legacy').applied).toBe(true);
    expect(store.view.meta.crystals).toBe(130);
    expect(store.view.commerce?.accounts.premium).toEqual({ balance: 130, debt: 0 });
    expect(boot.view.meta.crystals).toBe(0);
  });

  it('grants a mapped permanent cosmetic paint without touching combat stats', () => {
    const { storage } = memory();
    const store = new CareerStore(storage, clock);
    const before = store.spec();
    const result = store.applyCommerceGrant(polarNight, 'order-paint');
    expect(result).toEqual({ applied: true, persisted: true, paintId: 10 });
    expect(store.view.owned).toContain(10);
    expect(store.view.equipped).not.toContain(10);
    expect(store.view.commerce?.ownedEntitlements).toEqual(['paint:polar_night']);
    expect(store.view.meta.crystals).toBe(0);
    const after = store.spec();
    expect(after.max).toBe(before.max);
    expect(after.shieldCap).toBe(before.shieldCap);
    expect(after.power).toBe(before.power);
    expect(after.weaponFactor).toBe(before.weaponFactor);

    // Owned paints can be equipped through the regular shop command at no charge.
    expect(store.shopItem(10)).toBe(true);
    expect(store.view.equipped).toEqual([10]);
    expect(store.view.meta.crystals).toBe(0);

    // Replayed restore or a second paid order for the same permanent paint is a no-op.
    const duplicate = store.applyCommerceGrant(polarNight, 'order-paint');
    expect(duplicate.applied).toBe(false);
    expect(duplicate.reason).toBe('duplicate_transaction');
    const anotherOrder = store.applyCommerceGrant(polarNight, 'order-paint-2');
    expect(anotherOrder.applied).toBe(false);
    expect(anotherOrder.reason).toBe('already_owned');
    expect(store.view.commerce?.transactions).toHaveLength(1);

    const reloaded = new CareerStore(storage, clock);
    expect(reloaded.view.owned).toContain(10);
    expect(reloaded.view.equipped).toEqual([10]);
    expect(reloaded.view.commerce?.ownedEntitlements).toEqual(['paint:polar_night']);
  });

  it('rejects unknown entitlements, soft currency and malformed grants without changing state', () => {
    const { storage } = memory();
    const store = new CareerStore(storage, clock);
    const before = JSON.stringify(store.view);
    const unknown = store.applyCommerceGrant(
      { id: 'weapon_pack', kind: 'permanent', entitlementId: 'weapon:railgun' },
      'order-x',
    );
    expect(unknown.applied).toBe(false);
    expect(unknown.reason).toBe('unknown_entitlement');
    const soft = store.applyCommerceGrant(
      { id: 'credits_pack', kind: 'consumable', currency: 'soft', amount: 500 },
      'order-soft',
    );
    expect(soft.applied).toBe(false);
    expect(soft.reason).toBe('invalid_currency');
    const badAmount = store.applyCommerceGrant(
      { id: 'bad', kind: 'consumable', currency: 'premium', amount: 0 },
      'order-bad',
    );
    expect(badAmount.applied).toBe(false);
    expect(badAmount.reason).toBe('invalid_product');
    const badTx = store.applyCommerceGrant(pack80, 'bad\u0000tx');
    expect(badTx.applied).toBe(false);
    expect(badTx.reason).toBe('invalid_transaction');
    expect(JSON.stringify(store.view)).toBe(before);
  });

  it('keeps the ledger premium account and the spendable wallet in lockstep', () => {
    const { storage } = memory();
    const store = new CareerStore(storage, clock);
    expect(store.applyCommerceGrant(pack80, 'order-1').applied).toBe(true);
    const quartzPrice = crystalPrice(12);
    expect(quartzPrice).toBe(50);

    // 80 crystals → buy the 50-crystal paint → both balances are 30.
    expect(store.shopItem(12)).toBe(true);
    expect(store.view.owned).toContain(12);
    expect(store.view.meta.crystals).toBe(30);
    expect(store.view.commerce?.accounts.premium).toEqual({ balance: 30, debt: 0 });

    const reloaded = new CareerStore(storage, clock);
    expect(reloaded.view.meta.crystals).toBe(30);
    expect(reloaded.view.commerce?.accounts.premium).toEqual({ balance: 30, debt: 0 });
    // Too expensive now: neither wallet nor journal changes.
    expect(reloaded.shopItem(13)).toBe(false);

    // Credits-priced paints still spend credits and never touch the crystal journal.
    const creditPaint = paints.find((item) => crystalPrice(item.id) === null);
    expect(creditPaint).toBeDefined();
    if (creditPaint) {
      const beforeCredits = reloaded.view.credits;
      expect(reloaded.view.credits).toBeGreaterThanOrEqual(creditPaint.price);
      expect(reloaded.shopItem(creditPaint.id)).toBe(true);
      expect(reloaded.view.credits).toBe(beforeCredits - creditPaint.price);
      expect(reloaded.view.commerce?.accounts.premium.balance).toBe(30);
    }
  });

  it('handles refunds with debt without negative balances and recovers on the next grant', () => {
    const { storage } = memory();
    const store = new CareerStore(storage, clock);
    expect(store.applyCommerceGrant(pack80, 'order-1').applied).toBe(true);
    expect(store.shopItem(12)).toBe(true);
    expect(store.view.meta.crystals).toBe(30);

    const refund = store.applyCommerceRevoke('order-1');
    expect(refund.applied).toBe(true);
    expect(refund.persisted).toBe(true);
    expect(store.view.meta.crystals).toBe(0);
    expect(store.view.commerce?.accounts.premium).toEqual({ balance: 0, debt: 50 });
    expect(store.applyCommerceRevoke('order-1').reason).toBe('already_refunded');
    expect(store.applyCommerceRevoke('missing').reason).toBe('unknown_transaction');

    // Debt blocks crystal spending; the next confirmed grant pays it down first.
    expect(store.shopItem(13)).toBe(false);
    expect(store.applyCommerceGrant(pack80, 'order-2').applied).toBe(true);
    expect(store.view.commerce?.accounts.premium).toEqual({ balance: 30, debt: 0 });
    expect(store.view.meta.crystals).toBe(30);
    expect(store.view.meta.crystals).toBeGreaterThanOrEqual(0);

    const reloaded = new CareerStore(storage, clock);
    expect(reloaded.view.meta.crystals).toBe(30);
    expect(reloaded.view.commerce?.transactions.map((tx) => tx.status)).toEqual(['refunded', 'applied']);

    // Refunding an entitlement removes paint ownership only when no other
    // entitlement still maps to it.
    expect(reloaded.applyCommerceGrant(polarNight, 'order-paint').applied).toBe(true);
    expect(reloaded.view.owned).toContain(10);
    expect(reloaded.applyCommerceRevoke('order-paint').applied).toBe(true);
    expect(reloaded.view.owned).not.toContain(10);
    expect(reloaded.view.commerce?.ownedEntitlements).toEqual([]);
  });

  it('refuses grants while the profile is in recovery instead of pretending to persist', () => {
    const { storage, data } = memory();
    new CareerStore(storage, clock);
    data.set(CAREER_PROFILE_KEY, '{"version":4,"broken":true}');
    const store = new CareerStore(storage, clock);
    expect(store.loadStatus).toBe('recovery-required');
    const result = store.applyCommerceGrant(pack80, 'order-1');
    expect(result).toEqual({ applied: false, reason: 'storage_unavailable', persisted: false });
    expect(store.view.commerce).toBeUndefined();
    expect(data.get(CAREER_PROFILE_KEY)).toBe('{"version":4,"broken":true}');
  });

  it('keeps the journal through export/import, backup rotation and quarantine recovery', () => {
    const { storage, data } = memory();
    const store = new CareerStore(storage, clock);
    expect(store.applyCommerceGrant(pack80, 'order-1').applied).toBe(true);
    store.setCallsign('Ace');
    const exported: unknown = JSON.parse(JSON.stringify(store.view));

    // Import into a fresh save (as a downloaded profile would).
    const fresh = memory();
    const imported = new CareerStore(fresh.storage, clock);
    expect(imported.inspectProfile(exported)).not.toBeNull();
    expect(imported.replaceProfile(exported)).toBe(true);
    expect(imported.view.meta.crystals).toBe(80);
    expect(imported.view.commerce?.transactions).toHaveLength(1);
    expect(imported.applyCommerceGrant(pack80, 'order-1').reason).toBe('duplicate_transaction');
    expect(imported.view.meta.crystals).toBe(80);

    // A damaged optional journal must fail closed and remain recoverable.
    const raw = data.get(CAREER_PROFILE_KEY);
    expect(raw).toBeDefined();
    const broken = JSON.parse(raw ?? '{}') as Record<string, unknown>;
    const commerce = broken.commerce as Record<string, unknown>;
    commerce.version = 2;
    const brokenRaw = JSON.stringify(broken);
    data.set(CAREER_PROFILE_KEY, brokenRaw);
    const recovered = new CareerStore(storage, clock);
    expect(recovered.loadStatus).toBe('recovery-required');
    expect(recovered.recovery?.reason).toBe('corrupt');
    expect(recovered.recovery?.backupAvailable).toBe(true);
    expect(recovered.recovery?.corruptRaw).toBe(brokenRaw);
    expect(recovered.inspectProfile({ ...broken, commerce: { version: 2 } })).toBeNull();
    expect(recovered.replaceProfile({ ...broken, commerce: { version: 2 } })).toBe(false);

    expect(recovered.restoreBackup()).toBe(true);
    expect(recovered.status).toBe('saved');
    expect(data.get(CAREER_QUARANTINE_KEY)).toBe(brokenRaw);
    expect(recovered.view.meta.crystals).toBe(80);
    expect(recovered.view.commerce?.transactions).toHaveLength(1);
    expect(data.get(CAREER_BACKUP_KEY)).toBeDefined();

    // Replaying the restored transaction after recovery does not double-credit.
    expect(recovered.applyCommerceGrant(pack80, 'order-1').reason).toBe('duplicate_transaction');
    expect(recovered.view.meta.crystals).toBe(80);
    const persisted = JSON.parse(data.get(CAREER_PROFILE_KEY) ?? '{}') as {
      commerce?: MonetizationState;
    };
    expect(persisted.commerce?.accounts.premium.balance).toBe(80);
  });
});
