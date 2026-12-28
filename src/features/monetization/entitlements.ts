/**
 * Pure purchase ledger shared by the authoritative server and, where allowed,
 * client-side platform storage. It never talks to a store and never decides
 * whether a platform payment happened: callers pass only confirmed results.
 */

export type CurrencyId = 'soft' | 'premium';
export type PurchaseKind = 'permanent' | 'consumable';

export type ProductDefinition =
  | {
      readonly id: string;
      readonly kind: 'permanent';
      readonly entitlementId: string;
    }
  | {
      readonly id: string;
      readonly kind: 'consumable';
      readonly currency: CurrencyId;
      readonly amount: number;
    };

export interface CurrencyAccount {
  readonly balance: number;
  readonly debt: number;
}

export type ProductGrant =
  | { readonly kind: 'entitlement'; readonly entitlementId: string }
  | { readonly kind: 'consumable'; readonly currency: CurrencyId; readonly amount: number };

export interface TransactionRecord {
  readonly transactionId: string;
  readonly productId: string;
  readonly status: 'applied' | 'refunded';
  readonly grant: ProductGrant;
}

export interface MonetizationState {
  readonly version: 1;
  readonly accounts: Readonly<Record<CurrencyId, CurrencyAccount>>;
  readonly ownedEntitlements: readonly string[];
  readonly transactions: readonly TransactionRecord[];
}

export type LedgerReason =
  | 'invalid_transaction'
  | 'invalid_product'
  | 'duplicate_transaction'
  | 'already_owned'
  | 'unknown_transaction'
  | 'already_refunded'
  | 'invalid_currency'
  | 'invalid_amount'
  | 'debt_outstanding'
  | 'insufficient_funds';

export interface LedgerResult {
  readonly state: MonetizationState;
  readonly applied: boolean;
  readonly reason?: LedgerReason;
}

const CURRENCIES: readonly CurrencyId[] = ['soft', 'premium'];
const MAX_LEDGER_TRANSACTIONS = 10_000;

export function emptyMonetizationState(): MonetizationState {
  return {
    version: 1,
    accounts: {
      soft: { balance: 0, debt: 0 },
      premium: { balance: 0, debt: 0 },
    },
    ownedEntitlements: [],
    transactions: [],
  };
}

function unchanged(state: MonetizationState, reason: LedgerReason): LedgerResult {
  return { state, applied: false, reason };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIdentifier(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 160) return false;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

function validCurrency(value: unknown): value is CurrencyId {
  return value === 'soft' || value === 'premium';
}

function validProduct(value: unknown): value is ProductDefinition {
  if (!isRecord(value) || !isIdentifier(value.id)) return false;
  if (value.kind === 'permanent') return isIdentifier(value.entitlementId);
  return (
    value.kind === 'consumable' &&
    validCurrency(value.currency) &&
    typeof value.amount === 'number' &&
    Number.isSafeInteger(value.amount) &&
    value.amount > 0
  );
}

function validAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function validNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function readGrant(value: unknown): ProductGrant | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'entitlement') {
    return isIdentifier(value.entitlementId)
      ? { kind: 'entitlement', entitlementId: value.entitlementId }
      : null;
  }
  if (value.kind === 'consumable' && validCurrency(value.currency) && validAmount(value.amount)) {
    return { kind: 'consumable', currency: value.currency, amount: value.amount };
  }
  return null;
}

function readAccount(value: unknown): CurrencyAccount | null {
  if (!isRecord(value) || !validNonNegativeInteger(value.balance) || !validNonNegativeInteger(value.debt)) {
    return null;
  }
  return { balance: value.balance, debt: value.debt };
}

/**
 * Validates an untrusted persisted ledger (profile `commerce` field). The
 * whole value is rejected on any malformed account, transaction or
 * entitlement so a damaged journal is preserved for recovery instead of being
 * silently dropped (dropping processed ids could re-grant purchases).
 */
export function readMonetizationState(raw: unknown): MonetizationState | null {
  if (!isRecord(raw) || raw.version !== 1) return null;
  if (!isRecord(raw.accounts)) return null;
  const soft = readAccount(raw.accounts.soft);
  const premium = readAccount(raw.accounts.premium);
  if (soft === null || premium === null) return null;
  if (!Array.isArray(raw.transactions) || raw.transactions.length > MAX_LEDGER_TRANSACTIONS) return null;
  if (!Array.isArray(raw.ownedEntitlements)) return null;

  const transactions: TransactionRecord[] = [];
  const seenTransactions = new Set<string>();
  for (const entry of raw.transactions) {
    if (!isRecord(entry) || !isIdentifier(entry.transactionId) || !isIdentifier(entry.productId)) return null;
    if (entry.status !== 'applied' && entry.status !== 'refunded') return null;
    const grant = readGrant(entry.grant);
    if (grant === null || seenTransactions.has(entry.transactionId)) return null;
    seenTransactions.add(entry.transactionId);
    transactions.push({
      transactionId: entry.transactionId,
      productId: entry.productId,
      status: entry.status,
      grant,
    });
  }

  const owned: string[] = [];
  const seenEntitlements = new Set<string>();
  for (const entitlementId of raw.ownedEntitlements) {
    if (!isIdentifier(entitlementId) || seenEntitlements.has(entitlementId)) return null;
    seenEntitlements.add(entitlementId);
    owned.push(entitlementId);
  }

  return {
    version: 1,
    accounts: { soft, premium },
    ownedEntitlements: owned,
    transactions,
  };
}

function withAccount(
  state: MonetizationState,
  currency: CurrencyId,
  account: CurrencyAccount,
): Readonly<Record<CurrencyId, CurrencyAccount>> {
  return { ...state.accounts, [currency]: account };
}

function isKnownTransaction(state: MonetizationState, transactionId: string): boolean {
  return state.transactions.some((entry) => entry.transactionId === transactionId);
}

/**
 * Applies one confirmed purchase. A transaction id is accepted at most once,
 * even after a refund; granting must remain safe under duplicate callbacks and
 * retries. A permanent cosmetic cannot be owned twice.
 */
export function applyPurchase(
  state: MonetizationState,
  product: ProductDefinition,
  transactionId: string,
): LedgerResult {
  if (!isIdentifier(transactionId)) return unchanged(state, 'invalid_transaction');
  if (!validProduct(product)) return unchanged(state, 'invalid_product');
  if (isKnownTransaction(state, transactionId)) return unchanged(state, 'duplicate_transaction');

  if (product.kind === 'permanent') {
    if (state.ownedEntitlements.includes(product.entitlementId)) {
      return unchanged(state, 'already_owned');
    }
    return {
      applied: true,
      state: {
        ...state,
        ownedEntitlements: [...state.ownedEntitlements, product.entitlementId],
        transactions: [
          ...state.transactions,
          {
            transactionId,
            productId: product.id,
            status: 'applied',
            grant: { kind: 'entitlement', entitlementId: product.entitlementId },
          },
        ],
      },
    };
  }

  const account = state.accounts[product.currency];
  const paidTowardDebt = Math.min(account.debt, product.amount);
  const nextAccount: CurrencyAccount = {
    balance: account.balance + product.amount - paidTowardDebt,
    debt: account.debt - paidTowardDebt,
  };
  return {
    applied: true,
    state: {
      ...state,
      accounts: withAccount(state, product.currency, nextAccount),
      transactions: [
        ...state.transactions,
        {
          transactionId,
          productId: product.id,
          status: 'applied',
          grant: { kind: 'consumable', currency: product.currency, amount: product.amount },
        },
      ],
    },
  };
}

/**
 * Reverses a confirmed refund. An unknown transaction is not invented into the
 * ledger. If the refunded currency was already spent, the resulting shortfall
 * becomes debt and blocks further spending of that currency until covered.
 */
export function revokePurchase(state: MonetizationState, transactionId: string): LedgerResult {
  if (!isIdentifier(transactionId)) return unchanged(state, 'invalid_transaction');
  const transaction = state.transactions.find((entry) => entry.transactionId === transactionId);
  if (!transaction) return unchanged(state, 'unknown_transaction');
  if (transaction.status === 'refunded') return unchanged(state, 'already_refunded');

  const transactions = state.transactions.map((entry) =>
    entry.transactionId === transactionId ? { ...entry, status: 'refunded' as const } : entry,
  );
  const base: MonetizationState = { ...state, transactions };

  const grant = transaction.grant;
  if (grant.kind === 'entitlement') {
    return {
      applied: true,
      state: {
        ...base,
        ownedEntitlements: state.ownedEntitlements.filter((id) => id !== grant.entitlementId),
      },
    };
  }

  const account = state.accounts[grant.currency];
  const coveredByBalance = Math.min(account.balance, grant.amount);
  const nextAccount: CurrencyAccount = {
    balance: account.balance - coveredByBalance,
    debt: account.debt + (grant.amount - coveredByBalance),
  };
  return {
    applied: true,
    state: { ...base, accounts: withAccount(base, grant.currency, nextAccount) },
  };
}

/**
 * Spends earned or purchased currency. A refund debt must be covered first;
 * balances can never go negative.
 */
export function spendCurrency(state: MonetizationState, currency: CurrencyId, amount: number): LedgerResult {
  if (!CURRENCIES.includes(currency)) return unchanged(state, 'invalid_currency');
  if (!validAmount(amount)) return unchanged(state, 'invalid_amount');
  const account = state.accounts[currency];
  if (account.debt > 0) return unchanged(state, 'debt_outstanding');
  if (account.balance < amount) return unchanged(state, 'insufficient_funds');
  return {
    applied: true,
    state: {
      ...state,
      accounts: withAccount(state, currency, {
        balance: account.balance - amount,
        debt: 0,
      }),
    },
  };
}
