/**
 * Playgama Bridge 2.5.3 advertisement adapter (`AdsPort`).
 *
 * Only this directory (plus the Playgama-only app composition) may import
 * `@playgama/bridge`. `app/commerce-playgama.ts` constructs this adapter from
 * the official bridge after `bridge.initialize()` has resolved and calls
 * `initialize()` before using any capability; web/VK never import it.
 *
 * Verified SDK 2.5.3 behaviour this adapter relies on:
 * - `bridge.advertisement.on(EVENT_NAME.*_STATE_CHANGED, listener)` receives
 *   the new state as its single argument: `'loading' | 'opened' | 'closed' |
 *   'failed'` for interstitial; the same plus `'rewarded'` for rewarded;
 *   `'loading' | 'shown' | 'hidden' | 'failed'` for banners. No placement or
 *   request id is included in the event payload.
 * - `showInterstitial(placement?)` / `showRewarded(placement?)` return `void`
 *   and report progress only through those events. `showBanner(position?,
 *   placement?)` accepts `'top' | 'bottom'` (default `'bottom'`) and returns
 *   `void`; `hideBanner()` returns `void`.
 * - The SDK keeps `interstitialState`, `rewardedState` and `bannerState`
 *   getters. `isInterstitialSupported`, `isRewardedSupported` and
 *   `isBannerSupported` already include the `advertisement.*.disable` config
 *   flags. The Playgama platform implementation of Bridge 2.5.3 does not
 *   implement banner methods (`isBannerSupported === false`), so a banner is
 *   reported unavailable there rather than faked.
 * - The SDK silently ignores a second `show*` while another fullscreen ad is
 *   in progress (`AdvertisementModule` checks `isInProgress`), therefore the
 *   adapter rejects concurrent requests itself and never stacks shows.
 * - Interstitial frequency/initial delay and `game_ready` gating belong to
 *   the SDK (`InterstitialController` emits `'failed'` without showing when
 *   its rules are not met). The adapter only surfaces that typed outcome; it
 *   never adds its own frequency timer and never auto-shows ads.
 * - `bridge.advertisement.hideBanner()` ignores a call while the SDK state is
 *   `'loading'`; the adapter waits for its pending show before hiding.
 *
 * Outcome semantics:
 * - Interstitial `'closed'` is natural completion -> `completed`. SDK
 *   `'failed'` / error -> `failed` (`sdk_failed`). Unsupported -> `unavailable`.
 * - Rewarded completes only after `'rewarded'`; `'closed'` before reward is
 *   `dismissed`; `'failed'` is `failed`. A late `'closed'` or `'failed'` after
 *   `'rewarded'` cannot change the settled outcome (the listener is detached).
 * - Only `completed` authorises a reward. Silent no-fill (no event at all) ends
 *   with `failed`/`timeout` after `timeoutMs`.
 * - A show request id is single-use once it reached the SDK: repeating it
 *   returns `failed`/`duplicate_request`. A busy rejection does not consume it.
 * - After a rewarded `'rewarded'` event the SDK state stays `'rewarded'` until
 *   `'closed'`; while any SDK state reports an ad in progress, new show calls
 *   return `failed`/`busy`. This serialises shows even after the reward promise
 *   has already settled and ignores late events of the previous show.
 * - `dispose()` detaches all listeners, clears timers and settles pending
 *   operations as `failed`/`disposed`; later calls return `unavailable`.
 */

import officialBridge, { EVENT_NAME } from '@playgama/bridge';
import type { BannerPosition, BannerState, InterstitialState, RewardedState } from '@playgama/bridge';
import type { AdCapabilities, AdOutcome, AdsPort, BannerOutcome, ServiceStatus } from '../contracts/commerce';
import type { PlaygamaCommerceLogger } from './commerce-errors';

/** Actual payload delivered by Bridge 2.5.3 advertisement state events. */
export type PlaygamaAdStateListener = (state: string) => void;

/** Narrow structural Bridge Advertisement surface used by this adapter. */
export interface PlaygamaAdvertisementApi {
  readonly isInterstitialSupported: boolean;
  readonly isRewardedSupported: boolean;
  readonly isBannerSupported: boolean;
  readonly interstitialState: InterstitialState;
  readonly rewardedState: RewardedState;
  readonly bannerState: BannerState;
  on(eventName: string, listener: PlaygamaAdStateListener): void;
  off(eventName: string, listener: PlaygamaAdStateListener): void;
  showInterstitial(placement?: string | null): void;
  showRewarded(placement?: string | null): void;
  showBanner(position?: BannerPosition, placement?: string | null): void;
  hideBanner(): void;
}

/** Minimal injectable bridge; the official 2.5.3 bridge satisfies it. */
export interface PlaygamaAdsBridge {
  readonly advertisement: PlaygamaAdvertisementApi;
}

export type PlaygamaAdErrorCode =
  | 'invalid_request'
  | 'not_initialized'
  | 'adapter_failed'
  | 'unsupported'
  | 'disposed'
  | 'busy'
  | 'duplicate_request'
  | 'sdk_failed'
  | 'sdk_error'
  | 'subscribe_failed'
  | 'timeout'
  | 'not_shown';

/** Optional static placements forwarded to the SDK instead of hardcoded SKU-like ids. */
export interface PlaygamaAdPlacements {
  readonly interstitial?: string;
  readonly rewarded?: string;
  readonly banner?: string;
}

export interface PlaygamaAdsAdapterOptions {
  /** Injected bridge, defaults to the official `@playgama/bridge` proxy. */
  readonly bridge?: PlaygamaAdsBridge;
  /** Deadline for a fullscreen show without a terminal state. Default 120 s. */
  readonly timeoutMs?: number;
  /** Deadline for a banner to confirm `shown`. Default 30 s. */
  readonly bannerTimeoutMs?: number;
  /** Valid SDK banner position. Default `'bottom'`. */
  readonly bannerPosition?: BannerPosition;
  /** Default placements used when the call does not provide one. */
  readonly placements?: PlaygamaAdPlacements;
  /** Optional fixed, token-free warnings (never receives SDK error objects). */
  readonly logger?: PlaygamaCommerceLogger;
}

export const DEFAULT_AD_TIMEOUT_MS = 120_000;
export const DEFAULT_BANNER_TIMEOUT_MS = 30_000;
const MAX_IDENTIFIER_LENGTH = 160;

type FullscreenKind = 'interstitial' | 'rewarded';

interface FullscreenOperation {
  readonly kind: FullscreenKind;
  readonly requestId: string;
  readonly advertisement: PlaygamaAdvertisementApi;
  readonly eventName: string;
  readonly listener: PlaygamaAdStateListener;
  readonly resolve: (outcome: AdOutcome) => void;
  readonly promise: Promise<AdOutcome>;
  timer: ReturnType<typeof setTimeout> | null;
  settled: boolean;
}

interface BannerOperation {
  readonly advertisement: PlaygamaAdvertisementApi;
  readonly listener: PlaygamaAdStateListener;
  readonly resolve: (outcome: BannerOutcome) => void;
  readonly promise: Promise<BannerOutcome>;
  timer: ReturnType<typeof setTimeout> | null;
  settled: boolean;
}

interface SupportedFormats {
  readonly interstitial: boolean;
  readonly rewarded: boolean;
  readonly banner: boolean;
}

const NO_FORMATS: SupportedFormats = Object.freeze({ interstitial: false, rewarded: false, banner: false });

function isIdentifier(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > MAX_IDENTIFIER_LENGTH) {
    return false;
  }
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

function normalizePlacement(value: unknown): string | undefined {
  if (!isIdentifier(value)) return undefined;
  return value.trim();
}

function normalizeTimeout(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.max(1, Math.floor(value));
}

function normalizeBannerPosition(value: unknown): BannerPosition {
  return value === 'top' ? 'top' : 'bottom';
}

function readSdkState(read: () => unknown): string | undefined {
  try {
    const value = read();
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

export class PlaygamaAdsAdapter implements AdsPort {
  private readonly bridge: PlaygamaAdsBridge;
  private readonly timeoutMs: number;
  private readonly bannerTimeoutMs: number;
  private readonly bannerPosition: BannerPosition;
  private readonly placements: {
    readonly interstitial: string | undefined;
    readonly rewarded: string | undefined;
    readonly banner: string | undefined;
  };
  private readonly logger: PlaygamaCommerceLogger | undefined;
  private phase: 'idle' | 'ready' | 'unavailable' | 'failed' = 'idle';
  private disposed = false;
  private advertisement: PlaygamaAdvertisementApi | null = null;
  private supported: SupportedFormats = NO_FORMATS;
  private pendingFullscreen: FullscreenOperation | null = null;
  private pendingBanner: BannerOperation | null = null;
  private bannerVisible = false;
  private hideInFlight: Promise<void> | null = null;
  private readonly dispatchedRequestIds = new Set<string>();

  constructor(options: PlaygamaAdsAdapterOptions = {}) {
    this.bridge = options.bridge ?? officialBridge;
    this.timeoutMs = normalizeTimeout(options.timeoutMs, DEFAULT_AD_TIMEOUT_MS);
    this.bannerTimeoutMs = normalizeTimeout(options.bannerTimeoutMs, DEFAULT_BANNER_TIMEOUT_MS);
    this.bannerPosition = normalizeBannerPosition(options.bannerPosition);
    this.placements = {
      interstitial: normalizePlacement(options.placements?.interstitial),
      rewarded: normalizePlacement(options.placements?.rewarded),
      banner: normalizePlacement(options.placements?.banner),
    };
    this.logger = options.logger;
  }

  get status(): ServiceStatus {
    if (this.disposed) return 'unavailable';
    if (this.phase === 'ready' && this.advertisement !== null) return 'ready';
    if (this.phase === 'failed') return 'failed';
    return 'unavailable';
  }

  /**
   * Reads the SDK capability snapshot. `status` becomes `'ready'` only when at
   * least one format is supported; otherwise it stays `'unavailable'`.
   * Never rejects; an unexpected SDK getter failure yields `'failed'`.
   */
  initialize(): Promise<void> {
    if (this.disposed || this.phase === 'ready') return Promise.resolve();
    try {
      const advertisement = this.bridge.advertisement;
      if (!advertisement) {
        this.advertisement = null;
        this.supported = NO_FORMATS;
        this.phase = 'unavailable';
        return Promise.resolve();
      }
      const supported: SupportedFormats = Object.freeze({
        interstitial: advertisement.isInterstitialSupported === true,
        rewarded: advertisement.isRewardedSupported === true,
        banner: advertisement.isBannerSupported === true,
      });
      this.advertisement = advertisement;
      this.supported = supported;
      this.phase = supported.interstitial || supported.rewarded || supported.banner ? 'ready' : 'unavailable';
    } catch {
      this.advertisement = null;
      this.supported = NO_FORMATS;
      this.phase = 'failed';
    }
    return Promise.resolve();
  }

  capabilities(): AdCapabilities {
    if (this.status !== 'ready') return { interstitial: false, rewarded: false, banner: false };
    return { ...this.supported };
  }

  showInterstitial(requestId: string): Promise<AdOutcome> {
    return this.showFullscreen('interstitial', requestId);
  }

  showRewarded(requestId: string): Promise<AdOutcome> {
    return this.showFullscreen('rewarded', requestId);
  }

  showBanner(placement: string): Promise<BannerOutcome> {
    const immediate = this.bannerBlockedOutcome();
    if (immediate !== null) return Promise.resolve(immediate);
    if (this.hideInFlight === null) return this.startBannerShow(placement);
    // A hide is still in flight; do not race the SDK banner state machine.
    return this.hideInFlight.then(() => {
      const blocked = this.bannerBlockedOutcome();
      if (blocked !== null) return blocked;
      return this.startBannerShow(placement);
    });
  }

  /**
   * Idempotent and never rejects. Calls the SDK `hideBanner()` (unless already
   * disposed), awaits an in-flight show first and swallows SDK errors.
   */
  hideBanner(): Promise<void> {
    const previous = this.hideInFlight;
    const task = this.enqueueHide(previous);
    this.hideInFlight = task;
    const clear = (): void => {
      if (this.hideInFlight === task) this.hideInFlight = null;
    };
    void task.then(clear, clear);
    return task;
  }

  /**
   * Removes every listener, clears every timer and settles pending operations
   * as `failed`/`disposed`. The adapter is terminal after this call.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const fullscreen = this.pendingFullscreen;
    if (fullscreen !== null) {
      this.settleFullscreen(fullscreen, {
        requestId: fullscreen.requestId,
        status: 'failed',
        errorCode: 'disposed',
      });
    }
    const banner = this.pendingBanner;
    if (banner !== null) this.settleBanner(banner, { status: 'failed', errorCode: 'disposed' });
    this.bannerVisible = false;
    this.advertisement = null;
    this.supported = NO_FORMATS;
    this.phase = 'unavailable';
  }

  private readinessError(): PlaygamaAdErrorCode | null {
    if (this.disposed) return 'disposed';
    if (this.phase === 'idle') return 'not_initialized';
    if (this.phase === 'failed') return 'adapter_failed';
    if (this.phase !== 'ready' || this.advertisement === null) return 'unsupported';
    return null;
  }

  private bannerBlockedOutcome(): BannerOutcome | null {
    const code = this.readinessError();
    if (code === null) {
      if (!this.supported.banner || this.advertisement === null)
        return { status: 'unavailable', errorCode: 'unsupported' };
      return null;
    }
    if (code === 'adapter_failed') return { status: 'failed', errorCode: code };
    return { status: 'unavailable', errorCode: code };
  }

  private isSdkFullscreenInProgress(advertisement: PlaygamaAdvertisementApi): boolean {
    const interstitial = readSdkState(() => advertisement.interstitialState);
    if (interstitial === 'loading' || interstitial === 'opened') return true;
    const rewarded = readSdkState(() => advertisement.rewardedState);
    return rewarded === 'loading' || rewarded === 'opened' || rewarded === 'rewarded';
  }

  private showFullscreen(kind: FullscreenKind, requestId: string): Promise<AdOutcome> {
    if (!isIdentifier(requestId)) {
      return Promise.resolve({ requestId, status: 'failed', errorCode: 'invalid_request' });
    }
    const blocked = this.readinessError();
    if (blocked !== null) {
      return Promise.resolve({ requestId, status: 'unavailable', errorCode: blocked });
    }
    const advertisement = this.advertisement;
    if (advertisement === null) {
      return Promise.resolve({ requestId, status: 'unavailable', errorCode: 'unsupported' });
    }
    if (!this.supported[kind]) {
      return Promise.resolve({ requestId, status: 'unavailable', errorCode: 'unsupported' });
    }
    if (this.pendingFullscreen !== null || this.isSdkFullscreenInProgress(advertisement)) {
      return Promise.resolve({ requestId, status: 'failed', errorCode: 'busy' });
    }
    if (this.dispatchedRequestIds.has(requestId)) {
      return Promise.resolve({ requestId, status: 'failed', errorCode: 'duplicate_request' });
    }

    const eventName =
      kind === 'interstitial' ? EVENT_NAME.INTERSTITIAL_STATE_CHANGED : EVENT_NAME.REWARDED_STATE_CHANGED;
    let resolveOutcome: (outcome: AdOutcome) => void = () => {};
    const promise = new Promise<AdOutcome>((resolve) => {
      resolveOutcome = resolve;
    });
    const op: FullscreenOperation = {
      kind,
      requestId,
      advertisement,
      eventName,
      listener: (state: string) => {
        try {
          this.onFullscreenState(op, state);
        } catch {
          this.settleFullscreen(op, { requestId, status: 'failed', errorCode: 'sdk_error' });
        }
      },
      resolve: resolveOutcome,
      promise,
      timer: null,
      settled: false,
    };

    // Subscribe BEFORE calling show so even synchronous SDK events are observed.
    try {
      advertisement.on(eventName, op.listener);
    } catch {
      return Promise.resolve({ requestId, status: 'failed', errorCode: 'subscribe_failed' });
    }

    this.dispatchedRequestIds.add(requestId);
    this.pendingFullscreen = op;
    op.timer = setTimeout(() => {
      if (this.pendingFullscreen === op) {
        this.settleFullscreen(op, { requestId, status: 'failed', errorCode: 'timeout' });
      }
    }, this.timeoutMs);

    try {
      const placement = this.placements[kind];
      if (kind === 'interstitial') {
        if (placement === undefined) advertisement.showInterstitial();
        else advertisement.showInterstitial(placement);
      } else if (placement === undefined) {
        advertisement.showRewarded();
      } else {
        advertisement.showRewarded(placement);
      }
    } catch {
      if (!op.settled) {
        this.settleFullscreen(op, { requestId, status: 'failed', errorCode: 'sdk_error' });
      }
    }
    return promise;
  }

  private onFullscreenState(op: FullscreenOperation, state: unknown): void {
    if (this.disposed || op.settled || this.pendingFullscreen !== op) return;
    if (typeof state !== 'string') return;
    const requestId = op.requestId;
    if (op.kind === 'interstitial') {
      if (state === 'closed') {
        this.settleFullscreen(op, { requestId, status: 'completed' });
      } else if (state === 'failed') {
        this.settleFullscreen(op, { requestId, status: 'failed', errorCode: 'sdk_failed' });
      }
      return;
    }
    if (state === 'rewarded') {
      this.settleFullscreen(op, { requestId, status: 'completed' });
    } else if (state === 'closed') {
      this.settleFullscreen(op, { requestId, status: 'dismissed' });
    } else if (state === 'failed') {
      this.settleFullscreen(op, { requestId, status: 'failed', errorCode: 'sdk_failed' });
    }
  }

  private settleFullscreen(op: FullscreenOperation, outcome: AdOutcome): void {
    if (op.settled) return;
    op.settled = true;
    if (op.timer !== null) {
      clearTimeout(op.timer);
      op.timer = null;
    }
    if (this.pendingFullscreen === op) this.pendingFullscreen = null;
    try {
      op.advertisement.off(op.eventName, op.listener);
    } catch {
      this.warn('advertisement listener cleanup failed');
    }
    op.resolve(outcome);
  }

  private startBannerShow(placement: string): Promise<BannerOutcome> {
    if (this.pendingBanner !== null) {
      return Promise.resolve({ status: 'failed', errorCode: 'busy' });
    }
    const advertisement = this.advertisement;
    if (advertisement === null) {
      return Promise.resolve({ status: 'unavailable', errorCode: 'unsupported' });
    }
    if (this.bannerVisible) return Promise.resolve({ status: 'shown' });

    const sdkState = readSdkState(() => advertisement.bannerState);
    if (sdkState === 'loading' || sdkState === 'shown') {
      return Promise.resolve({ status: 'failed', errorCode: 'busy' });
    }

    const chosenPlacement = normalizePlacement(placement) ?? this.placements.banner;
    let resolveOutcome: (outcome: BannerOutcome) => void = () => {};
    const promise = new Promise<BannerOutcome>((resolve) => {
      resolveOutcome = resolve;
    });
    const op: BannerOperation = {
      advertisement,
      listener: (state: string) => {
        try {
          this.onBannerState(op, state);
        } catch {
          this.settleBanner(op, { status: 'failed', errorCode: 'sdk_error' });
        }
      },
      resolve: resolveOutcome,
      promise,
      timer: null,
      settled: false,
    };

    try {
      advertisement.on(EVENT_NAME.BANNER_STATE_CHANGED, op.listener);
    } catch {
      return Promise.resolve({ status: 'failed', errorCode: 'subscribe_failed' });
    }

    this.pendingBanner = op;
    op.timer = setTimeout(() => {
      if (this.pendingBanner === op) {
        this.settleBanner(op, { status: 'failed', errorCode: 'timeout' });
      }
    }, this.bannerTimeoutMs);

    try {
      if (chosenPlacement === undefined) advertisement.showBanner(this.bannerPosition);
      else advertisement.showBanner(this.bannerPosition, chosenPlacement);
    } catch {
      if (!op.settled) this.settleBanner(op, { status: 'failed', errorCode: 'sdk_error' });
    }
    return promise;
  }

  private onBannerState(op: BannerOperation, state: unknown): void {
    if (this.disposed || op.settled || this.pendingBanner !== op) return;
    if (typeof state !== 'string') return;
    if (state === 'shown') {
      this.bannerVisible = true;
      this.settleBanner(op, { status: 'shown' });
    } else if (state === 'failed') {
      this.settleBanner(op, { status: 'failed', errorCode: 'sdk_failed' });
    } else if (state === 'hidden') {
      this.settleBanner(op, { status: 'failed', errorCode: 'not_shown' });
    }
  }

  private settleBanner(op: BannerOperation, outcome: BannerOutcome): void {
    if (op.settled) return;
    op.settled = true;
    if (op.timer !== null) {
      clearTimeout(op.timer);
      op.timer = null;
    }
    if (this.pendingBanner === op) this.pendingBanner = null;
    try {
      op.advertisement.off(EVENT_NAME.BANNER_STATE_CHANGED, op.listener);
    } catch {
      this.warn('banner listener cleanup failed');
    }
    op.resolve(outcome);
  }

  private async enqueueHide(previous: Promise<void> | null): Promise<void> {
    try {
      if (previous !== null) await previous;
      await this.performHide();
    } catch {
      this.warn('banner hide failed');
    }
  }

  private async performHide(): Promise<void> {
    const pending = this.pendingBanner;
    if (pending !== null) await pending.promise;
    this.bannerVisible = false;
    if (this.disposed) return;
    const advertisement = this.advertisement;
    if (advertisement === null) return;
    try {
      await Promise.resolve(advertisement.hideBanner());
    } catch {
      this.warn('banner hide failed');
    }
  }

  private warn(message: string): void {
    try {
      this.logger?.warn(`[playgama-commerce] ${message}`);
    } catch {
      // Logging must never break an ad flow or escape an SDK callback.
    }
  }
}
