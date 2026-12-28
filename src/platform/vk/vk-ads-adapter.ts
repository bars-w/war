/**
 * VK Bridge 3.1.0 advertisement adapter (`AdsPort`) for VK Games.
 *
 * Only `src/platform/vk/**` may import `@vkontakte/vk-bridge`. This adapter
 * defaults to the official bundled bridge and accepts a narrow `send`-like
 * bridge for tests. It never touches DOM/window, never shows ads during
 * `initialize()` and never shows anything without an explicit port call.
 *
 * Official VK documentation this adapter relies on (dev.vk.ru, checked
 * 2026-12-28; `dev.vk.com` redirects there):
 * - `VKWebAppCheckNativeAds({ ad_format: 'reward' | 'interstitial',
 *   use_waterfall? })` resolves `{ result: boolean }`: `true` when materials
 *   are preloaded, `false` otherwise (it may request loading when empty).
 *   `use_waterfall` applies only to `reward`; VK default is `true`.
 * - `VKWebAppShowNativeAds({ ad_format, use_waterfall? })` resolves
 *   `{ result: boolean }`: `true` when the ad was shown, `false` otherwise.
 *   A rejected Promise is a platform/protocol error, with the common VK error
 *   object `{ error_type, error_data: { error_code, ... } }`.
 * - VK documents no separate "watched to the end / reward earned" signal for
 *   rewarded ads: `result: true` is the only success confirmation exposed by
 *   Bridge. Therefore `completed` for a rewarded request means "VK confirmed
 *   the ad was shown", never a guess derived from a rejection or a timeout.
 *   Whether VK reports an early close of a rewarded ad as `false`/rejection
 *   is not specified in the docs and must be verified in real VK QA.
 * - `VKWebAppShowBannerAd({ banner_location: 'top' | 'bottom', ... })`
 *   resolves banner metadata with `result: true` when a banner is displayed.
 *   VK Games docs list banner ads as available on VK and OK for Android, iOS,
 *   Mobile Web and Web. `VKWebAppCheckBannerAd` is NOT a preflight
 *   availability probe: it only reports whether a banner already opened by
 *   `VKWebAppShowBannerAd` is on screen. There is no documented way to know
 *   banner fill before showing, so `initialize()` never calls banner APIs;
 *   only an explicit `showBanner()` does, and its SDK result is authoritative.
 * - `VKWebAppHideBannerAd()` resolves banner metadata; it can reject when no
 *   banner is found. `hideBanner()` is serialized, swallows SDK failures and
 *   never rejects.
 * - Bridge emits no ad-state events used here. Show calls settle through
 *   their own Promise; the adapter owns deadlines and race protection.
 *
 * Error codes are fixed, token-free strings. Raw SDK error objects/messages
 * are never returned, logged or attached as `cause`. Only the documented
 * `client_error` numeric `error_code` is classified; unknown/non-matching
 * errors fail conservatively without granting a reward.
 */

import officialBridge from '@vkontakte/vk-bridge';
import type { CheckNativeAdsRequest, ShowBannerAdRequest, ShowNativeAdsRequest } from '@vkontakte/vk-bridge';
import type { AdCapabilities, AdOutcome, AdsPort, BannerOutcome, ServiceStatus } from '../contracts/commerce';
import { isRecord } from './transport';

/**
 * Narrow structural bridge used by this adapter. The official VK Bridge 3.1.0
 * `send` is checked against it at compile time below; tests inject a fake.
 */
export interface VkAdsBridge {
  send(method: 'VKWebAppCheckNativeAds', props: CheckNativeAdsRequest): Promise<unknown>;
  send(method: 'VKWebAppShowNativeAds', props: ShowNativeAdsRequest): Promise<unknown>;
  send(method: 'VKWebAppShowBannerAd', props: ShowBannerAdRequest): Promise<unknown>;
  send(method: 'VKWebAppHideBannerAd'): Promise<unknown>;
}

/** Compile-time check that the installed official bridge still matches. */
const officialBridgeForAdapter: VkAdsBridge = officialBridge;

export type VkAdsErrorCode =
  | 'invalid_request'
  | 'not_initialized'
  | 'unsupported'
  | 'disposed'
  | 'busy'
  | 'duplicate_request'
  | 'sdk_cancelled'
  | 'sdk_unavailable'
  | 'sdk_error'
  | 'timeout';

/** Optional sink for fixed, token-free warnings. It never receives SDK data. */
export interface VkAdsLogger {
  warn(message: string): void;
}

export interface VkAdsAdapterOptions {
  /** Injected bridge (defaults to the official bundled `@vkontakte/vk-bridge`). */
  readonly bridge?: VkAdsBridge | null;
  /** Deadline for a fullscreen show Promise. Default 120 s. */
  readonly timeoutMs?: number;
  /** Deadline for each capability check during `initialize()`. Default 15 s. */
  readonly checkTimeoutMs?: number;
  /** Deadline for a banner show/hide Promise. Default 30 s. */
  readonly bannerTimeoutMs?: number;
  /**
   * Sent for `reward` requests only. VK docs: allows interstitial materials
   * when rewarded materials are absent; VK default is `true`.
   */
  readonly useWaterfall?: boolean;
  /** Banner anchor passed to `VKWebAppShowBannerAd`. Default `'bottom'`. */
  readonly bannerLocation?: 'top' | 'bottom';
  /**
   * Whether VK Games banner support is offered once the SDK responds. Banner
   * availability is never probed during `initialize()`; set `false` to keep
   * banners completely disabled. Default `true`.
   */
  readonly bannerEnabled?: boolean;
  /** Optional fixed warnings only; throw inside it is ignored. */
  readonly logger?: VkAdsLogger;
}

export const DEFAULT_VK_AD_TIMEOUT_MS = 120_000;
export const DEFAULT_VK_ADS_CHECK_TIMEOUT_MS = 15_000;
export const DEFAULT_VK_BANNER_TIMEOUT_MS = 30_000;
const MAX_IDENTIFIER_LENGTH = 160;

type FullscreenKind = 'rewarded' | 'interstitial';
type Phase = 'idle' | 'initializing' | 'ready' | 'unavailable' | 'failed';
type ProbeResult = 'available' | 'unavailable' | 'error';
type RejectionKind = 'cancelled' | 'unavailable' | 'failed';

interface SupportedFormats {
  readonly interstitial: boolean;
  readonly rewarded: boolean;
  readonly banner: boolean;
}

const NO_FORMATS: SupportedFormats = Object.freeze({ interstitial: false, rewarded: false, banner: false });

type SdkCallResult =
  | { readonly kind: 'resolved'; readonly value: unknown }
  | { readonly kind: 'rejected'; readonly error: unknown }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'cancelled' };

interface ManagedSdkCall {
  readonly promise: Promise<SdkCallResult>;
  cancel(): void;
}

interface FullscreenOperation {
  readonly kind: FullscreenKind;
  readonly requestId: string;
  readonly generation: number;
  readonly resolve: (outcome: AdOutcome) => void;
  call: ManagedSdkCall | null;
  settled: boolean;
}

interface BannerOperation {
  readonly generation: number;
  readonly promise: Promise<BannerOutcome>;
  readonly resolve: (outcome: BannerOutcome) => void;
  call: ManagedSdkCall | null;
  settled: boolean;
}

function isIdentifier(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > MAX_IDENTIFIER_LENGTH) {
    return false;
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

function normalizeTimeout(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.max(1, Math.floor(value));
}

/** Reads only a strict boolean `result`; malformed or throwing responses are `null`. */
function readBooleanResult(value: unknown): boolean | null {
  if (!isRecord(value)) return null;
  try {
    return typeof value.result === 'boolean' ? value.result : null;
  } catch {
    return null;
  }
}

/**
 * Classifies only the documented structured VK client errors. Cancellation is
 * recognised exclusively as `client_error` code 4 (User denied); API/auth
 * error code spaces differ, so they are never mapped by number. No message
 * text is inspected. Anything unrecognised is a conservative failure.
 */
function classifyVkAdRejection(error: unknown): RejectionKind {
  try {
    if (!isRecord(error) || error.error_type !== 'client_error') return 'failed';
    const data: unknown = error.error_data;
    if (!isRecord(data)) return 'failed';
    const code: unknown = data.error_code;
    if (code === 4) return 'cancelled';
    if (code === 6 || code === 10 || code === 20) return 'unavailable';
    return 'failed';
  } catch {
    return 'failed';
  }
}

function fullscreenRejectionOutcome(requestId: string, error: unknown): AdOutcome {
  switch (classifyVkAdRejection(error)) {
    case 'cancelled':
      return { requestId, status: 'dismissed', errorCode: 'sdk_cancelled' };
    case 'unavailable':
      return { requestId, status: 'unavailable', errorCode: 'sdk_unavailable' };
    default:
      return { requestId, status: 'failed', errorCode: 'sdk_error' };
  }
}

function bannerRejectionOutcome(error: unknown): BannerOutcome {
  switch (classifyVkAdRejection(error)) {
    case 'unavailable':
      return { status: 'unavailable', errorCode: 'sdk_unavailable' };
    case 'cancelled':
      return { status: 'failed', errorCode: 'sdk_cancelled' };
    default:
      return { status: 'failed', errorCode: 'sdk_error' };
  }
}

/**
 * Invokes an SDK call and converts settlement (including a synchronous throw)
 * into a never-rejecting tagged result. `cancel()` clears the timer and makes
 * every later SDK resolution/rejection a no-op.
 */
function startSdkCall(invoke: () => unknown, timeoutMs: number): ManagedSdkCall {
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let resolveResult: (result: SdkCallResult) => void = () => {};
  const promise = new Promise<SdkCallResult>((resolve) => {
    resolveResult = resolve;
  });
  const finish = (result: SdkCallResult): void => {
    if (settled) return;
    settled = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    resolveResult(result);
  };
  timer = setTimeout(() => {
    finish({ kind: 'timeout' });
  }, timeoutMs);
  const cancel = (): void => {
    finish({ kind: 'cancelled' });
  };
  let pending: unknown;
  try {
    pending = invoke();
  } catch (error: unknown) {
    finish({ kind: 'rejected', error });
    return { promise, cancel };
  }
  try {
    // The rejection handler is always attached, so late SDK failures after a
    // timeout/cancel/dispose never become unhandled rejections.
    void Promise.resolve(pending).then(
      (value: unknown) => {
        finish({ kind: 'resolved', value });
      },
      (error: unknown) => {
        finish({ kind: 'rejected', error });
      },
    );
  } catch (error: unknown) {
    finish({ kind: 'rejected', error });
  }
  return { promise, cancel };
}

export class VkAdsAdapter implements AdsPort {
  private readonly bridge: VkAdsBridge | null;
  private readonly timeoutMs: number;
  private readonly checkTimeoutMs: number;
  private readonly bannerTimeoutMs: number;
  private readonly useWaterfall: boolean;
  private readonly bannerLocation: 'top' | 'bottom';
  private readonly bannerEnabled: boolean;
  private readonly logger: VkAdsLogger | undefined;
  private phase: Phase = 'idle';
  private supported: SupportedFormats = NO_FORMATS;
  private disposed = false;
  private generation = 0;
  private initialization: Promise<void> | null = null;
  private pendingFullscreen: FullscreenOperation | null = null;
  private pendingBanner: BannerOperation | null = null;
  private bannerVisible = false;
  private hideInFlight: Promise<void> | null = null;
  private readonly activeCalls = new Set<ManagedSdkCall>();
  private readonly dispatchedRequestIds = new Set<string>();

  constructor(options: VkAdsAdapterOptions = {}) {
    this.bridge = options.bridge === undefined ? officialBridgeForAdapter : options.bridge;
    this.timeoutMs = normalizeTimeout(options.timeoutMs, DEFAULT_VK_AD_TIMEOUT_MS);
    this.checkTimeoutMs = normalizeTimeout(options.checkTimeoutMs, DEFAULT_VK_ADS_CHECK_TIMEOUT_MS);
    this.bannerTimeoutMs = normalizeTimeout(options.bannerTimeoutMs, DEFAULT_VK_BANNER_TIMEOUT_MS);
    this.useWaterfall = options.useWaterfall !== false;
    this.bannerLocation = options.bannerLocation === 'top' ? 'top' : 'bottom';
    this.bannerEnabled = options.bannerEnabled !== false;
    this.logger = options.logger;
  }

  get status(): ServiceStatus {
    if (this.disposed) return 'unavailable';
    if (this.phase === 'initializing') return 'initializing';
    if (this.phase === 'ready') return 'ready';
    if (this.phase === 'failed') return 'failed';
    return 'unavailable';
  }

  /**
   * Probes rewarded and interstitial availability through
   * `VKWebAppCheckNativeAds` in parallel. Never rejects; a failed check just
   * clears that capability. Repeated calls while a check is running share one
   * attempt; a ready adapter is a no-op. After `'failed'`/`'unavailable'` a
   * later call retries the probe. Banner APIs are never called here.
   */
  initialize(): Promise<void> {
    if (this.disposed || this.phase === 'ready') return Promise.resolve();
    if (this.initialization !== null) return this.initialization;
    const bridge = this.bridge;
    if (!this.canSend(bridge)) {
      this.supported = NO_FORMATS;
      this.phase = 'failed';
      this.warn('VK ads bridge is unavailable');
      return Promise.resolve();
    }
    this.phase = 'initializing';
    this.supported = NO_FORMATS;
    const generation = ++this.generation;
    const attempt = this.runCapabilityCheck(bridge, generation);
    this.initialization = attempt;
    void attempt.then(() => {
      if (this.initialization === attempt) this.initialization = null;
    });
    return attempt;
  }

  capabilities(): AdCapabilities {
    if (this.status !== 'ready') return { interstitial: false, rewarded: false, banner: false };
    return {
      interstitial: this.supported.interstitial,
      rewarded: this.supported.rewarded,
      banner: this.supported.banner,
    };
  }

  showInterstitial(requestId: string): Promise<AdOutcome> {
    return this.showFullscreen('interstitial', requestId);
  }

  showRewarded(requestId: string): Promise<AdOutcome> {
    return this.showFullscreen('rewarded', requestId);
  }

  /**
   * `placement` is accepted for `AdsPort` parity but VK Bridge has no named
   * banner placement parameter, so it is not forwarded. Location comes from
   * `bannerLocation` (default `'bottom'`). Never called automatically.
   */
  showBanner(_placement: string): Promise<BannerOutcome> {
    const immediate = this.bannerBlockedOutcome();
    if (immediate !== null) return Promise.resolve(immediate);
    if (this.hideInFlight === null) return this.startBannerShow();
    // A hide is still in flight; wait so banner state changes never race.
    return this.hideInFlight.then(() => {
      const blocked = this.bannerBlockedOutcome();
      if (blocked !== null) return blocked;
      return this.startBannerShow();
    });
  }

  /**
   * Serialized and idempotent: always resolves, waits for a pending show and
   * never calls the SDK after dispose. SDK rejections/false results only emit
   * a fixed warning.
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
   * Terminal cleanup: cancels every adapter timer/SDK wait, settles pending
   * fullscreen/banner operations as `failed`/`disposed`, and makes all later
   * operations unavailable. Late SDK settlements are ignored.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation += 1;
    this.phase = 'unavailable';
    this.supported = NO_FORMATS;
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
    for (const call of [...this.activeCalls]) call.cancel();
    this.activeCalls.clear();
    this.initialization = null;
    this.bannerVisible = false;
  }

  private canSend(bridge: VkAdsBridge | null): bridge is VkAdsBridge {
    if (bridge === null) return false;
    try {
      return typeof bridge.send === 'function';
    } catch {
      return false;
    }
  }

  private startCall(invoke: () => unknown, timeoutMs: number): ManagedSdkCall {
    const call = startSdkCall(invoke, timeoutMs);
    this.activeCalls.add(call);
    void call.promise.then(() => {
      this.activeCalls.delete(call);
    });
    return call;
  }

  private async runCapabilityCheck(bridge: VkAdsBridge, generation: number): Promise<void> {
    try {
      const [rewardedProbe, interstitialProbe] = await Promise.all([
        this.probeNative(bridge, 'rewarded'),
        this.probeNative(bridge, 'interstitial'),
      ]);
      if (this.disposed || generation !== this.generation) return;
      const rewarded = rewardedProbe === 'available';
      const interstitial = interstitialProbe === 'available';
      if (rewardedProbe === 'error' && interstitialProbe === 'error') {
        this.supported = NO_FORMATS;
        this.phase = 'failed';
        this.warn('VK ads capability check failed');
        return;
      }
      const banner = this.bannerEnabled;
      this.supported = Object.freeze({ interstitial, rewarded, banner });
      this.phase = rewarded || interstitial || banner ? 'ready' : 'unavailable';
    } catch {
      if (!this.disposed && generation === this.generation) {
        this.supported = NO_FORMATS;
        this.phase = 'failed';
        this.warn('VK ads capability check failed');
      }
    }
  }

  private async probeNative(bridge: VkAdsBridge, format: FullscreenKind): Promise<ProbeResult> {
    const request: CheckNativeAdsRequest =
      format === 'rewarded'
        ? { ad_format: 'reward', use_waterfall: this.useWaterfall }
        : { ad_format: 'interstitial' };
    const call = this.startCall(() => bridge.send('VKWebAppCheckNativeAds', request), this.checkTimeoutMs);
    const result = await call.promise;
    if (result.kind !== 'resolved') return 'error';
    const available = readBooleanResult(result.value);
    if (available === null) return 'error';
    return available ? 'available' : 'unavailable';
  }

  private showFullscreen(kind: FullscreenKind, requestId: string): Promise<AdOutcome> {
    if (!isIdentifier(requestId)) {
      return Promise.resolve({ requestId, status: 'failed', errorCode: 'invalid_request' });
    }
    const blocked = this.fullscreenBlocked(requestId);
    if (blocked !== null) return Promise.resolve(blocked);
    const bridge = this.bridge;
    if (!this.canSend(bridge)) {
      return Promise.resolve({ requestId, status: 'unavailable', errorCode: 'sdk_error' });
    }
    if (!this.supported[kind]) {
      return Promise.resolve({ requestId, status: 'unavailable', errorCode: 'unsupported' });
    }
    if (this.pendingFullscreen !== null) {
      return Promise.resolve({ requestId, status: 'failed', errorCode: 'busy' });
    }
    if (this.dispatchedRequestIds.has(requestId)) {
      return Promise.resolve({ requestId, status: 'failed', errorCode: 'duplicate_request' });
    }

    let resolveOutcome: (outcome: AdOutcome) => void = () => {};
    const promise = new Promise<AdOutcome>((resolve) => {
      resolveOutcome = resolve;
    });
    const op: FullscreenOperation = {
      kind,
      requestId,
      generation: this.generation,
      resolve: resolveOutcome,
      call: null,
      settled: false,
    };
    const request: ShowNativeAdsRequest =
      kind === 'rewarded'
        ? { ad_format: 'reward', use_waterfall: this.useWaterfall }
        : { ad_format: 'interstitial' };

    // Mark as dispatched before touching the bridge: even a synchronous throw
    // consumed this id for the lifetime of the adapter.
    this.dispatchedRequestIds.add(requestId);
    this.pendingFullscreen = op;
    const call = this.startCall(() => bridge.send('VKWebAppShowNativeAds', request), this.timeoutMs);
    op.call = call;
    void call.promise.then((result) => {
      this.finishFullscreen(op, result);
    });
    return promise;
  }

  private fullscreenBlocked(requestId: string): AdOutcome | null {
    if (this.disposed) {
      return { requestId, status: 'unavailable', errorCode: 'disposed' };
    }
    if (this.phase === 'failed') {
      return { requestId, status: 'unavailable', errorCode: 'sdk_error' };
    }
    if (this.phase === 'idle' || this.phase === 'initializing') {
      return { requestId, status: 'unavailable', errorCode: 'not_initialized' };
    }
    if (this.phase !== 'ready' || !this.canSend(this.bridge)) {
      return { requestId, status: 'unavailable', errorCode: 'unsupported' };
    }
    return null;
  }

  private finishFullscreen(op: FullscreenOperation, result: SdkCallResult): void {
    if (this.disposed || op.settled || this.pendingFullscreen !== op || op.generation !== this.generation) {
      return;
    }
    const requestId = op.requestId;
    switch (result.kind) {
      case 'resolved':
        if (readBooleanResult(result.value) === true) {
          this.settleFullscreen(op, { requestId, status: 'completed' });
        } else {
          this.settleFullscreen(op, { requestId, status: 'failed', errorCode: 'sdk_error' });
        }
        break;
      case 'rejected':
        this.settleFullscreen(op, fullscreenRejectionOutcome(requestId, result.error));
        break;
      case 'timeout':
        this.settleFullscreen(op, { requestId, status: 'failed', errorCode: 'timeout' });
        break;
      case 'cancelled':
        break;
    }
  }

  private settleFullscreen(op: FullscreenOperation, outcome: AdOutcome): void {
    if (op.settled) return;
    op.settled = true;
    if (this.pendingFullscreen === op) this.pendingFullscreen = null;
    op.call?.cancel();
    op.resolve(outcome);
  }

  private bannerBlockedOutcome(): BannerOutcome | null {
    if (this.disposed) return { status: 'unavailable', errorCode: 'disposed' };
    if (this.phase === 'failed') return { status: 'failed', errorCode: 'sdk_error' };
    if (this.phase === 'idle' || this.phase === 'initializing') {
      return { status: 'unavailable', errorCode: 'not_initialized' };
    }
    if (this.phase !== 'ready' || !this.canSend(this.bridge)) {
      return { status: 'unavailable', errorCode: 'unsupported' };
    }
    if (!this.supported.banner) return { status: 'unavailable', errorCode: 'unsupported' };
    return null;
  }

  private startBannerShow(): Promise<BannerOutcome> {
    const blocked = this.bannerBlockedOutcome();
    if (blocked !== null) return Promise.resolve(blocked);
    const bridge = this.bridge;
    if (!this.canSend(bridge)) return Promise.resolve({ status: 'unavailable', errorCode: 'sdk_error' });
    if (this.pendingBanner !== null) return Promise.resolve({ status: 'failed', errorCode: 'busy' });
    if (this.bannerVisible) return Promise.resolve({ status: 'shown' });

    let resolveOutcome: (outcome: BannerOutcome) => void = () => {};
    const promise = new Promise<BannerOutcome>((resolve) => {
      resolveOutcome = resolve;
    });
    const op: BannerOperation = {
      generation: this.generation,
      promise,
      resolve: resolveOutcome,
      call: null,
      settled: false,
    };
    this.pendingBanner = op;
    const call = this.startCall(
      () => bridge.send('VKWebAppShowBannerAd', { banner_location: this.bannerLocation }),
      this.bannerTimeoutMs,
    );
    op.call = call;
    void call.promise.then((result) => {
      this.finishBanner(op, result);
    });
    return promise;
  }

  private finishBanner(op: BannerOperation, result: SdkCallResult): void {
    if (this.disposed || op.settled || this.pendingBanner !== op || op.generation !== this.generation) return;
    switch (result.kind) {
      case 'resolved':
        if (readBooleanResult(result.value) === true) {
          this.bannerVisible = true;
          this.settleBanner(op, { status: 'shown' });
        } else {
          this.settleBanner(op, { status: 'failed', errorCode: 'sdk_error' });
        }
        break;
      case 'rejected':
        this.settleBanner(op, bannerRejectionOutcome(result.error));
        break;
      case 'timeout':
        this.settleBanner(op, { status: 'failed', errorCode: 'timeout' });
        break;
      case 'cancelled':
        break;
    }
  }

  private settleBanner(op: BannerOperation, outcome: BannerOutcome): void {
    if (op.settled) return;
    op.settled = true;
    if (this.pendingBanner === op) this.pendingBanner = null;
    op.call?.cancel();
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
    const bridge = this.bridge;
    if (this.phase !== 'ready' || !this.supported.banner || !this.canSend(bridge)) return;
    const call = this.startCall(() => bridge.send('VKWebAppHideBannerAd'), this.bannerTimeoutMs);
    const result = await call.promise;
    if (this.disposed) return;
    if (result.kind === 'timeout') {
      this.warn('banner hide timed out');
    } else if (result.kind === 'rejected') {
      this.warn('banner hide failed');
    } else if (result.kind === 'resolved' && readBooleanResult(result.value) !== true) {
      this.warn('banner hide not confirmed');
    }
  }

  private warn(message: string): void {
    try {
      this.logger?.warn(`[vk-ads] ${message}`);
    } catch {
      // Logging must never break an ad flow or turn an outcome into a rejection.
    }
  }
}
