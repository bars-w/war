import type {
  AdOutcome,
  AdCapabilities,
  AdsPort,
  PurchaseCapabilities,
  PurchaseGrant,
  PurchaseOutcome,
  PurchasesPort,
  StoreProduct,
} from '../platform/contracts/commerce';
import type { CareerStore } from '../features/career/career.store';
import { paint } from '../features/career/career';
import type { ProductDefinition } from '../features/monetization/entitlements';
import { productFromGrantSpec } from '../features/monetization/commerce-config';
import type { CommerceGrantMap, CommerceRewardConfig } from '../features/monetization/commerce-config';
import { resolveCosmeticPaint } from '../features/monetization/cosmetics';
import type {
  CommerceCatalogState,
  CommerceNoticeView,
  CommerceProductView,
  CommerceView,
  HangarCommerce,
} from '../ui/components/ui.types';

/** Default minimum interval between dispatched interstitial attempts. */
export const DEFAULT_INTERSTITIAL_COOLDOWN_MS = 180_000;

export interface CommerceControllerOptions {
  readonly ads: AdsPort;
  /**
   * Optional purchases port. Omitted for ads-only platforms (VK): the
   * controller never loads a catalog, restores, buys or consumes then, and the
   * storefront renders only the rewarded section.
   */
  readonly purchases?: PurchasesPort;
  readonly career: CareerStore;
  /** Trusted SKU configuration from the platform composition; empty when purchases are absent. */
  readonly grantMap?: CommerceGrantMap;
  /** Reward for one confirmed rewarded-ad completion. */
  readonly rewarded: CommerceRewardConfig;
  /** Injectable id generator for deterministic tests. */
  readonly createRequestId?: () => string;
  /** App gate: rewarded ads are only allowed while the menu is a safe place. */
  readonly isSafeToShowRewarded?: () => boolean;
  /** App gate: natural-break interstitials are only allowed in the safe menu. */
  readonly isSafeToShowInterstitial?: () => boolean;
  /** Minimum interval between dispatched interstitial attempts. Default 180 s. */
  readonly interstitialCooldownMs?: number;
  /** Injectable wall clock in milliseconds for deterministic cooldown tests. */
  readonly now?: () => number;
  /**
   * Called with `true` when a fullscreen ad (rewarded or interstitial) starts
   * and exactly once with `false` when it settles, fails or the controller is
   * disposed. Used to temporarily suppress game audio.
   */
  readonly onAdActivity?: (active: boolean) => void;
  /** Releases platform adapters/listeners owned by the composition. */
  readonly onDispose?: () => void;
}

interface InternalGrantResult {
  readonly applied: boolean;
  readonly persisted: boolean;
  readonly reason?: string;
  readonly paintId?: number;
}

const NO_PURCHASE_CAPABILITIES: PurchaseCapabilities = Object.freeze({
  catalog: false,
  purchase: false,
  restore: false,
  consume: false,
});

const NO_AD_CAPABILITIES: AdCapabilities = Object.freeze({
  interstitial: false,
  rewarded: false,
  banner: false,
});

const EMPTY_GRANT_MAP: CommerceGrantMap = Object.freeze({});

function defaultRequestId(): string {
  const cryptoRef = globalThis.crypto;
  if (cryptoRef && typeof cryptoRef.randomUUID === 'function') {
    return 'ad_' + cryptoRef.randomUUID();
  }
  return 'ad_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function normalizeCooldown(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return DEFAULT_INTERSTITIAL_COOLDOWN_MS;
  }
  return value;
}

/**
 * Platform-neutral orchestration of the premium storefront and rewarded ads.
 *
 * - Only explicit `buy`/`watchRewarded` calls reach the ports.
 * - Every granted value goes through `CareerStore.applyCommerceGrant`, whose
 *   ledger is idempotent by transactionId and persisted inside the profile.
 * - Prices/titles come from `listProducts()` (SDK catalog); unknown SKUs and
 *   failed/empty catalogs are never rendered as buyable products.
 * - Messages never contain SDK payloads, tokens or raw error text.
 */
export class CommerceController implements HangarCommerce {
  private readonly ads: AdsPort;
  private readonly purchases: PurchasesPort | null;
  private readonly career: CareerStore;
  private readonly grantMap: CommerceGrantMap;
  private readonly rewardedConfig: CommerceRewardConfig;
  private readonly createRequestId: () => string;
  private readonly isSafeToShowRewarded: (() => boolean) | undefined;
  private readonly isSafeToShowInterstitial: (() => boolean) | undefined;
  private readonly interstitialCooldownMs: number;
  private readonly now: () => number;
  private readonly onAdActivity: ((active: boolean) => void) | undefined;
  private readonly onDispose: (() => void) | undefined;
  private readonly listeners = new Set<() => void>();

  private phase: 'idle' | 'ready' = 'idle';
  private started = false;
  private startPromise: Promise<void> | null = null;
  private disposed = false;
  private catalogState: CommerceCatalogState = 'unavailable';
  private catalogProducts: readonly StoreProduct[] = [];
  private catalogInFlight: Promise<void> | null = null;
  private restoreInFlight: Promise<void> | null = null;
  private restoring = false;
  private paymentBusy = false;
  private busyProductId: string | null = null;
  private adBusy = false;
  private adActivity = false;
  private lastInterstitialAt: number | null = null;
  private notice: CommerceNoticeView | null = null;
  private lastRestoreFailed = false;

  constructor(options: CommerceControllerOptions) {
    this.ads = options.ads;
    this.purchases = options.purchases ?? null;
    this.career = options.career;
    this.grantMap = options.grantMap ?? EMPTY_GRANT_MAP;
    this.rewardedConfig = options.rewarded;
    this.createRequestId = options.createRequestId ?? defaultRequestId;
    this.isSafeToShowRewarded = options.isSafeToShowRewarded;
    this.isSafeToShowInterstitial = options.isSafeToShowInterstitial;
    this.interstitialCooldownMs = normalizeCooldown(options.interstitialCooldownMs);
    this.now = options.now ?? Date.now;
    this.onAdActivity = options.onAdActivity;
    this.onDispose = options.onDispose;
  }

  /** Called once after the platform adapters were initialized. Never rejects. */
  start(): Promise<void> {
    if (this.startPromise) return this.startPromise;
    if (this.disposed) return Promise.resolve();
    this.started = true;
    const task = (async () => {
      if (this.disposed) return;
      this.phase = 'ready';
      this.emit();
      if (this.purchases !== null) await Promise.all([this.loadCatalog(), this.restorePurchases()]);
    })();
    this.startPromise = task;
    return task;
  }

  view(): CommerceView {
    const caps = this.purchaseCapabilities();
    const purchasesAvailable =
      this.purchases !== null &&
      this.purchases.status === 'ready' &&
      (caps.catalog || caps.purchase || caps.restore);
    const adsReady =
      this.ads.status === 'ready' && this.adCapabilities().rewarded && this.rewardProduct() !== null;
    const catalog: CommerceCatalogState =
      purchasesAvailable && caps.catalog ? this.catalogState : 'unavailable';
    const products: CommerceProductView[] = [];
    if (catalog === 'ready') {
      for (const product of this.catalogProducts) {
        const spec = this.grantSpec(product.id);
        if (spec !== null) products.push(this.productView(product, spec, caps));
      }
    }
    const rewarded = adsReady
      ? {
          amount: this.rewardedConfig.amount,
          busy: this.adBusy,
          canWatch:
            !this.disposed &&
            !this.adBusy &&
            !this.paymentBusy &&
            !this.restoring &&
            this.ads.status === 'ready' &&
            this.adCapabilities().rewarded &&
            (this.isSafeToShowRewarded ? this.isSafeToShowRewarded() : true),
        }
      : null;
    const visible =
      this.phase === 'ready' &&
      (products.length > 0 ||
        rewarded !== null ||
        (purchasesAvailable && (catalog === 'loading' || catalog === 'empty' || catalog === 'error')));
    return {
      visible,
      status: this.phase === 'ready' ? (purchasesAvailable || adsReady ? 'ready' : 'unavailable') : 'loading',
      adsOnly: this.purchases === null,
      purchasesAvailable,
      catalog,
      products,
      rewarded,
      notice: this.notice ? { ...this.notice } : null,
      restoring: this.restoring,
      balance: this.career.view.meta.crystals,
    };
  }

  subscribe(listener: () => void): () => void {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Re-emits the current view after an external dependency changed (for
   * example a rewarded/interstitial capability probe finished after a retry).
   */
  refresh(): void {
    this.emit();
  }

  /** Store opened or app warmed: idempotent restore + lazy catalog retry. */
  open(): void {
    if (this.disposed) return;
    if (!this.started) {
      void this.start();
      return;
    }
    if (this.phase !== 'ready') return;
    if (this.purchases === null) return;
    const caps = this.purchaseCapabilities();
    if (this.purchases.status === 'ready' && caps.restore) {
      void this.restorePurchases();
    }
    if (
      this.purchases.status === 'ready' &&
      caps.catalog &&
      this.catalogState !== 'loading' &&
      this.catalogState !== 'ready'
    ) {
      void this.loadCatalog();
    }
  }

  /** Explicit user purchase action from the storefront. */
  buy(productId: string): void {
    if (this.disposed || this.paymentBusy || this.restoring || this.adBusy) return;
    const caps = this.purchaseCapabilities();
    const purchases = this.purchases;
    if (!caps.purchase || purchases === null || purchases.status !== 'ready') return;
    if (this.grantSpec(productId) === null) return;
    if (this.catalogState !== 'ready' || !this.catalogProducts.some((product) => product.id === productId)) {
      return;
    }
    this.paymentBusy = true;
    this.busyProductId = productId;
    this.notice = { tone: 'busy', message: 'Покупка обрабатывается…' };
    this.emit();
    void (async () => {
      let outcome: PurchaseOutcome;
      try {
        outcome = await purchases.purchase(productId);
      } catch {
        outcome = { status: 'failed', errorCode: 'exception' };
      }
      if (this.disposed) return;
      try {
        await this.handlePurchaseOutcome(productId, outcome);
      } catch {
        if (!this.disposed) {
          this.notice = { tone: 'error', message: 'Покупка не подтверждена. Баланс не изменён.' };
        }
      } finally {
        if (!this.disposed) {
          this.paymentBusy = false;
          this.busyProductId = null;
          this.emit();
        }
      }
    })();
  }

  /** Explicit user action: show a rewarded ad and grant only on confirmed completion. */
  watchRewarded(): void {
    if (this.disposed || this.adBusy || this.paymentBusy || this.restoring) return;
    if (this.isSafeToShowRewarded && !this.isSafeToShowRewarded()) return;
    if (this.ads.status !== 'ready' || !this.adCapabilities().rewarded) return;
    const product = this.rewardProduct();
    if (product === null) return;
    let requestId: string;
    try {
      requestId = this.createRequestId();
    } catch {
      requestId = '';
    }
    if (
      typeof requestId !== 'string' ||
      requestId.trim().length === 0 ||
      requestId.length > 160 ||
      hasControlCharacters(requestId)
    ) {
      this.notice = { tone: 'error', message: 'Не удалось начать показ рекламы. Награда не начислена.' };
      this.emit();
      return;
    }
    this.adBusy = true;
    this.beginAdActivity();
    this.notice = { tone: 'busy', message: 'Показ рекламы…' };
    this.emit();
    void (async () => {
      let outcome: AdOutcome;
      try {
        outcome = await this.ads.showRewarded(requestId);
      } catch {
        outcome = { requestId, status: 'failed', errorCode: 'exception' };
      }
      if (this.disposed) return;
      try {
        this.handleRewardedOutcome(requestId, outcome, product);
      } catch {
        if (!this.disposed) {
          this.notice = { tone: 'error', message: 'Не удалось начислить награду. Баланс не изменён.' };
        }
      } finally {
        if (!this.disposed) this.finishAd();
      }
    })();
  }

  /**
   * Natural-break hook called by the app after a match has finished and the
   * game has returned to the menu. This is the only place an interstitial can
   * be triggered: never on boot, `start()`, `open()`, loading or pause.
   *
   * Shows only when the controller is ready, ads are ready with interstitial
   * capability, no ad/purchase/restore is in flight, the app gate allows it and
   * the cooldown since the previous dispatched attempt has elapsed. Outcomes
   * (completed/dismissed/failed/unavailable) are deliberately swallowed: the
   * cooldown is stamped on settle and the player returns to the menu silently.
   */
  notifyNaturalBreak(): void {
    if (this.disposed || !this.started || this.phase !== 'ready') return;
    if (this.adBusy || this.paymentBusy || this.restoring) return;
    if (this.ads.status !== 'ready' || this.adCapabilities().interstitial !== true) return;
    if (this.isSafeToShowInterstitial !== undefined) {
      try {
        if (!this.isSafeToShowInterstitial()) return;
      } catch {
        return;
      }
    }
    const now = this.readNow();
    if (now === null) return;
    if (this.lastInterstitialAt !== null && now - this.lastInterstitialAt < this.interstitialCooldownMs) {
      return;
    }
    let requestId: string;
    try {
      requestId = this.createRequestId();
    } catch {
      return;
    }
    if (
      typeof requestId !== 'string' ||
      requestId.trim().length === 0 ||
      requestId.length > 160 ||
      hasControlCharacters(requestId)
    ) {
      return;
    }
    this.adBusy = true;
    this.beginAdActivity();
    this.emit();
    void (async () => {
      try {
        await this.ads.showInterstitial(requestId);
      } catch {
        // An unavailable or failed interstitial must never disturb the menu.
      }
      if (this.disposed) return;
      // Any dispatched attempt consumes the cooldown, including failed,
      // dismissed and unavailable outcomes, so repeated breaks cannot hammer
      // the ad SDK. Pre-check rejections above never reach this point.
      this.lastInterstitialAt = this.readNow() ?? now;
      this.finishAd();
    })();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners.clear();
    this.catalogInFlight = null;
    this.restoreInFlight = null;
    this.adBusy = false;
    this.endAdActivity();
    try {
      this.onDispose?.();
    } catch {
      // Disposal must never throw into app teardown.
    }
  }

  private finishAd(): void {
    this.adBusy = false;
    this.endAdActivity();
    this.emit();
  }

  private beginAdActivity(): void {
    if (this.adActivity) return;
    this.adActivity = true;
    try {
      this.onAdActivity?.(true);
    } catch {
      // Audio/app notifications must never break an ad flow.
    }
  }

  private endAdActivity(): void {
    if (!this.adActivity) return;
    this.adActivity = false;
    try {
      this.onAdActivity?.(false);
    } catch {
      // Audio/app notifications must never break teardown or an ad outcome.
    }
  }

  private readNow(): number | null {
    try {
      const value = this.now();
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    } catch {
      return null;
    }
  }

  private handleRewardedOutcome(requestId: string, outcome: AdOutcome, product: ProductDefinition): void {
    if (outcome.requestId !== requestId) {
      this.notice = { tone: 'error', message: 'Не удалось подтвердить показ рекламы. Награда не начислена.' };
      return;
    }
    if (outcome.status === 'completed') {
      const amount = product.kind === 'consumable' ? product.amount : 0;
      const result = this.career.applyCommerceGrant(product, 'reward:' + requestId);
      if (result.applied) {
        this.notice = result.persisted
          ? { tone: 'success', message: 'Награда +' + amount + ' ◆ начислена.' }
          : {
              tone: 'error',
              message:
                'Награда +' +
                amount +
                ' ◆ начислена, но сохранить прогресс не удалось. Скачайте профиль в настройках.',
            };
      } else if (result.reason === 'duplicate_transaction') {
        this.notice = { tone: 'info', message: 'Награда за этот запрос уже начислена.' };
      } else if (result.reason === 'storage_unavailable') {
        this.notice = {
          tone: 'error',
          message: 'Не удалось сохранить награду. Решите проблему с сохранением и попробуйте снова.',
        };
      } else {
        this.notice = { tone: 'error', message: 'Не удалось начислить награду. Баланс не изменён.' };
      }
      return;
    }
    if (outcome.status === 'dismissed') {
      this.notice = { tone: 'info', message: 'Реклама закрыта досрочно. Награда не начислена.' };
    } else if (outcome.status === 'unavailable') {
      this.notice = { tone: 'info', message: 'Реклама сейчас недоступна. Награда не начислена.' };
    } else {
      this.notice = { tone: 'error', message: 'Не удалось показать рекламу. Награда не начислена.' };
    }
  }

  private async handlePurchaseOutcome(productId: string, outcome: PurchaseOutcome): Promise<void> {
    if (outcome.status === 'purchased') {
      const grant = outcome.grant;
      const spec = grant ? this.grantSpec(grant.productId) : null;
      if (!grant || spec === null || grant.productId !== productId) {
        this.notice = {
          tone: 'error',
          message: 'Не удалось подтвердить состав покупки. Начисление не выполнено.',
        };
        return;
      }
      const result = await this.applyPlatformGrant(grant);
      if (result === null) {
        this.notice = {
          tone: 'error',
          message: 'Не удалось подтвердить состав покупки. Начисление не выполнено.',
        };
        return;
      }
      if (result.applied) {
        if (spec.kind === 'consumable') {
          const amount = spec.amount;
          this.notice = result.persisted
            ? { tone: 'success', message: 'Начислено +' + amount + ' ◆.' }
            : {
                tone: 'error',
                message:
                  'Начислено +' +
                  amount +
                  ' ◆, но сохранить прогресс не удалось. Скачайте профиль в настройках.',
              };
        } else {
          const paintId = resolveCosmeticPaint(spec.entitlementId);
          const name = paintId !== null ? paint(paintId)?.name : undefined;
          const added = name
            ? 'Окраска «' + name + '» добавлена в коллекцию.'
            : 'Окраска добавлена в коллекцию.';
          this.notice = result.persisted
            ? { tone: 'success', message: added }
            : {
                tone: 'error',
                message:
                  'Окраска добавлена в коллекцию, но сохранить прогресс не удалось. Скачайте профиль в настройках.',
              };
        }
      } else if (result.reason === 'duplicate_transaction') {
        this.notice = { tone: 'info', message: 'Покупка уже учтена. Повторного начисления нет.' };
      } else if (result.reason === 'already_owned') {
        this.notice = { tone: 'info', message: 'Этот товар уже есть в профиле.' };
      } else if (result.reason === 'storage_unavailable') {
        this.notice = {
          tone: 'error',
          message:
            'Покупка подтверждена платформой, но профиль сейчас нельзя сохранить. Покупка восстановится после решения проблемы с сохранением.',
        };
      } else {
        this.notice = { tone: 'error', message: 'Покупка не может быть начислена. Баланс не изменён.' };
      }
      return;
    }
    if (outcome.status === 'pending') {
      this.notice = {
        tone: 'info',
        message:
          'Оплата ещё обрабатывается. Если покупка завершится, она восстановится при следующем открытии магазина.',
      };
    } else if (outcome.status === 'cancelled') {
      this.notice = { tone: 'info', message: 'Покупка отменена. Кристаллы не начислены.' };
    } else if (outcome.status === 'unavailable') {
      this.notice = { tone: 'info', message: 'Покупки сейчас недоступны. Баланс не изменён.' };
    } else if (outcome.errorCode === 'missing_transaction_id') {
      this.notice = {
        tone: 'error',
        message:
          'Платформа не вернула идентификатор покупки. Начисление не выполнено — обратитесь в поддержку.',
      };
    } else if (outcome.errorCode === 'busy') {
      this.notice = {
        tone: 'error',
        message: 'Предыдущая операция ещё завершается. Повторите через несколько секунд.',
      };
    } else {
      this.notice = { tone: 'error', message: 'Покупка не подтверждена. Баланс не изменён.' };
    }
  }

  private async applyPlatformGrant(grant: PurchaseGrant): Promise<InternalGrantResult | null> {
    const spec = this.grantSpec(grant.productId);
    if (spec === null || !this.grantMatchesSpec(grant, spec)) return null;
    const product = productFromGrantSpec(grant.productId, spec);
    const result = this.career.applyCommerceGrant(product, grant.transactionId);
    const canConsume =
      grant.kind === 'consumable' &&
      result.persisted &&
      (result.applied || result.reason === 'duplicate_transaction');
    if (canConsume) {
      try {
        if (this.purchases !== null) await this.purchases.consume(grant);
      } catch {
        // Credits are already recorded in the ledger; a failed consume is not
        // re-granted and will be retried best-effort on the next restore.
      }
    }
    return result;
  }

  private grantMatchesSpec(
    grant: PurchaseGrant,
    spec: NonNullable<ReturnType<CommerceController['grantSpec']>>,
  ): boolean {
    if (spec.kind === 'entitlement') {
      return grant.kind === 'entitlement' && grant.entitlementId === spec.entitlementId;
    }
    return grant.kind === 'consumable' && grant.currency === spec.currency && grant.amount === spec.amount;
  }

  private loadCatalog(): Promise<void> {
    if (this.catalogInFlight) return this.catalogInFlight;
    if (this.disposed) return Promise.resolve();
    const purchases = this.purchases;
    const caps = this.purchaseCapabilities();
    if (purchases === null || purchases.status !== 'ready' || !caps.catalog) {
      this.catalogState = 'unavailable';
      this.catalogProducts = [];
      return Promise.resolve();
    }
    const task = Promise.resolve().then(async () => {
      let state: CommerceCatalogState;
      let products: readonly StoreProduct[];
      try {
        const raw = await purchases.listProducts();
        if (this.disposed) return;
        products = raw.filter((product) => this.grantSpec(product.id) !== null);
        state = products.length > 0 ? 'ready' : 'empty';
      } catch {
        if (this.disposed) return;
        products = [];
        state = 'error';
      }
      this.catalogProducts = products;
      this.catalogState = state;
      this.emit();
    });
    this.catalogInFlight = task;
    const clear = (): void => {
      if (this.catalogInFlight === task) this.catalogInFlight = null;
    };
    void task.then(clear, clear);
    this.catalogState = 'loading';
    this.emit();
    return task;
  }

  private restorePurchases(): Promise<void> {
    if (this.restoreInFlight) return this.restoreInFlight;
    if (this.disposed) return Promise.resolve();
    const purchases = this.purchases;
    const caps = this.purchaseCapabilities();
    if (purchases === null || purchases.status !== 'ready' || !caps.restore) return Promise.resolve();
    this.restoring = true;
    this.emit();
    const task = Promise.resolve().then(async () => {
      try {
        const grants = await purchases.restore();
        if (this.disposed) return;
        let credited = 0;
        for (const grant of grants) {
          if (this.disposed) return;
          const result = await this.applyPlatformGrant(grant);
          if (result?.applied) credited += 1;
        }
        if (this.disposed) return;
        if (credited > 0) {
          this.notice = { tone: 'success', message: 'Восстановлено покупок: ' + credited + '.' };
          this.lastRestoreFailed = false;
        } else if (this.lastRestoreFailed) {
          this.lastRestoreFailed = false;
          if (this.notice?.tone === 'error') this.notice = null;
        }
      } catch {
        if (this.disposed) return;
        this.lastRestoreFailed = true;
        this.notice = {
          tone: 'error',
          message: 'Не удалось проверить ранее оформленные покупки. Попробуйте открыть магазин ещё раз.',
        };
      } finally {
        if (!this.disposed) {
          this.restoring = false;
          this.emit();
        }
      }
    });
    this.restoreInFlight = task;
    const clear = (): void => {
      if (this.restoreInFlight === task) this.restoreInFlight = null;
    };
    void task.then(clear, clear);
    return task;
  }

  private grantSpec(productId: string): CommerceGrantMap[string] | null {
    if (!Object.prototype.hasOwnProperty.call(this.grantMap, productId)) return null;
    const spec = this.grantMap[productId];
    return spec ?? null;
  }

  private rewardProduct(): ProductDefinition | null {
    const config = this.rewardedConfig;
    if (
      typeof config.productId !== 'string' ||
      config.productId.trim().length === 0 ||
      config.productId.length > 160 ||
      hasControlCharacters(config.productId)
    ) {
      return null;
    }
    if (!Number.isSafeInteger(config.amount) || config.amount <= 0) return null;
    return { id: config.productId, kind: 'consumable', currency: 'premium', amount: config.amount };
  }

  private productView(
    product: StoreProduct,
    spec: NonNullable<ReturnType<CommerceController['grantSpec']>>,
    caps: PurchaseCapabilities,
  ): CommerceProductView {
    const paintId = spec.kind === 'entitlement' ? resolveCosmeticPaint(spec.entitlementId) : null;
    const paintName = paintId !== null ? paint(paintId)?.name : undefined;
    const owned = paintId !== null && this.career.view.owned.includes(paintId);
    const benefit =
      spec.kind === 'entitlement'
        ? paintName
          ? 'Окраска «' + paintName + '»'
          : 'Косметическая окраска'
        : '+' + spec.amount + ' ◆';
    const canBuy =
      caps.purchase &&
      this.purchases !== null &&
      this.purchases.status === 'ready' &&
      !this.paymentBusy &&
      !this.restoring &&
      !this.adBusy &&
      !owned &&
      !this.disposed;
    return {
      id: product.id,
      title: product.title,
      description: product.description,
      price: product.price,
      currencyCode: product.currencyCode,
      kind: spec.kind === 'entitlement' ? 'entitlement' : 'consumable',
      benefit,
      owned,
      busy: this.busyProductId === product.id,
      canBuy,
    };
  }

  private purchaseCapabilities(): PurchaseCapabilities {
    if (this.purchases === null) return NO_PURCHASE_CAPABILITIES;
    try {
      return this.purchases.capabilities();
    } catch {
      return NO_PURCHASE_CAPABILITIES;
    }
  }

  private adCapabilities(): AdCapabilities {
    try {
      return this.ads.capabilities();
    } catch {
      return NO_AD_CAPABILITIES;
    }
  }

  private emit(): void {
    if (this.disposed) return;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // UI listener failures must never break a purchase/reward flow.
      }
    }
  }
}
