/**
 * Android `AdsPort` adapter over the native Capacitor plugin `Sector07Ads`
 * (Yandex Mobile Ads 8.8.1 / РСЯ + MyTracker behind `Sector07AdsPlugin.java`).
 *
 * Scope: this module only translates explicit JS calls into native plugin
 * calls and native results/errors into typed `AdOutcome`/`BannerOutcome`.
 * It never auto-shows ads, never changes the user's mute/pause settings and
 * never owns audio or UI. Game/reward orchestration stays in
 * `commerce-controller.ts`, which grants a reward only for `completed` with a
 * matching request id.
 *
 * Consent: there is no default `consent = true`. The caller must pass an
 * explicit boolean to `initialize(consentGranted)` or configure
 * `consent: boolean | (() => boolean)`. Without affirmative consent the native
 * `initialize` method is never called; the adapter stays `unavailable` with
 * zero capabilities. `initialize(false)` after a ready state revokes the
 * state, settles pending operations without reward and hides a visible banner
 * best-effort (it still never calls native `initialize`).
 *
 * Capabilities: `getStatus()` in the Java plugin does NOT report supported ad
 * formats. Therefore a format is capable only when the adapter is `ready`
 * (native `initialize(true)` AND a follow-up `getStatus()` both confirmed
 * `adsInitialized === true`, `consentGranted === true`, and status is a
 * successful initialization status / `'ok'`) AND a valid, non-empty ad unit id
 * for that format was supplied through options. No ad unit ids are hardcoded.
 * When no format has an id, `initialize(true)` does not touch the native SDK
 * at all and stays `unavailable` (`unsupported`).
 *
 * Rewarded semantics: `completed` ONLY when the native response has literal
 * `completed === true`, which the Java plugin sets solely from `onRewarded`
 * with a non-null Reward. `dismissed === true` without that confirmation is
 * `dismissed` (never a reward). Interstitial: native resolves only on
 * `onAdDismissed` with `{ shown: true, dismissed: true }` -> `completed`;
 * `{ shown: false, dismissed: true }` -> `dismissed`; malformed -> `failed`.
 *
 * Errors/timeouts never reject the game's calls: `initialize()` always
 * resolves; show calls resolve typed outcomes with fixed allowlisted error
 * codes. Native rejection messages, reward payloads and ad unit ids are never
 * logged or returned. A `requestId` is single-use once handed to the native
 * plugin (shared by rewarded and interstitial, even on failure/timeout).
 */

import type { AdCapabilities, AdOutcome, AdsPort, BannerOutcome, ServiceStatus } from '../contracts/commerce';
import { isRecord } from './errors';
import { isAndroidAdsNative, loadOfficialAndroidAdsNative } from './sector07-ads-native';
import type {
  AndroidAdsInitializeOptions,
  AndroidAdsNative,
  AndroidAdsPluginStatus,
  AndroidAdsStatus,
  AndroidBannerPosition,
} from './sector07-ads-native';

export const DEFAULT_ANDROID_AD_TIMEOUT_MS = 120_000;
export const DEFAULT_ANDROID_BANNER_TIMEOUT_MS = 30_000;
export const DEFAULT_ANDROID_INIT_TIMEOUT_MS = 30_000;
const MAX_IDENTIFIER_LENGTH = 160;
const MAX_AD_UNIT_ID_LENGTH = 256;

/** Fixed, token-free error codes produced by the adapter. */
export type AndroidAdsErrorCode =
  | 'invalid_request'
  | 'not_initialized'
  | 'unsupported'
  | 'disposed'
  | 'busy'
  | 'duplicate_request'
  | 'timeout'
  | 'consent_required'
  | 'native_unavailable'
  | 'native_error'
  | 'invalid_response'
  | 'sdk_error';

/** Optional sink for fixed, token-free warnings. It never receives native payloads. */
export interface AndroidAdsLogger {
  warn(message: string): void;
}

/**
 * Ad unit ids configured by the composition (never hardcoded here, never
 * logged). Omitted/undefined formats are disabled (`capability === false`).
 * A provided value must be a non-blank string of at most 256 characters with
 * no whitespace/control characters; surrounding whitespace is trimmed.
 */
export interface AndroidAdUnitIds {
  readonly rewarded?: string;
  readonly interstitial?: string;
  readonly banner?: string;
}

export interface AndroidAdsAdapterOptions {
  /**
   * Injected native port (tests or custom transports). `null` disables the
   * SDK explicitly. When omitted, the official `registerPlugin('Sector07Ads')`
   * is resolved lazily on the first `initialize(true)`.
   */
  readonly native?: AndroidAdsNative | null;
  /** Per-format ad unit ids; omitted formats are unsupported. */
  readonly adUnitIds?: AndroidAdUnitIds | null;
  /**
   * Optional consent source used when `initialize()` is called without an
   * explicit boolean. Never defaults to true; throwing/non-boolean values are
   * treated as denied. An explicit argument to `initialize(consentGranted)`
   * takes precedence over this option.
   */
  readonly consent?: boolean | (() => boolean);
  /** Native `locationTracking` flag; default false. Requires explicit opt-in. */
  readonly locationTracking?: boolean;
  /** Native `ageRestricted` flag; default false. */
  readonly ageRestricted?: boolean;
  /** Deadline for rewarded/interstitial show. Default 120 s. */
  readonly timeoutMs?: number;
  /** Deadline for banner show/hide. Default 30 s. */
  readonly bannerTimeoutMs?: number;
  /** Deadline for each native initialize/getStatus call. Default 30 s. */
  readonly initTimeoutMs?: number;
  /** Default banner anchor sent to native as `position`. Default `'bottom'`. */
  readonly bannerPosition?: AndroidBannerPosition;
  /**
   * Optional per-placement anchor override. `showBanner(placement)` looks up
   * the placement here; the placement label itself is never sent to native
   * because `Sector07AdsPlugin.showBanner` accepts only `adUnitId` and
   * `position` (`'top' | 'bottom'`).
   */
  readonly bannerPlacementPositions?: Readonly<Record<string, AndroidBannerPosition>>;
  /** Optional fixed warnings only; exceptions thrown by it are ignored. */
  readonly logger?: AndroidAdsLogger;
}

type FullscreenKind = 'rewarded' | 'interstitial';
type Phase = 'idle' | 'initializing' | 'ready' | 'unavailable' | 'failed';

interface SupportedFormats {
  readonly interstitial: boolean;
  readonly rewarded: boolean;
  readonly banner: boolean;
}

interface NormalizedUnitIds {
  readonly rewarded: string | undefined;
  readonly interstitial: string | undefined;
  readonly banner: string | undefined;
}

const NO_FORMATS: SupportedFormats = Object.freeze({ interstitial: false, rewarded: false, banner: false });

const READY_INIT_STATUSES: ReadonlySet<string> = new Set([
  'initialized',
  'already_initialized',
  'ads_initialized_tracker_failed',
]);

/**
 * Allowlist of fixed codes from `Sector07AdsPlugin.java` rejections and
 * Capacitor core's own unimplemented/unavailable exceptions. Messages are
 * never inspected; unknown codes collapse to `native_error`.
 */
const NATIVE_REJECTION_CODES: ReadonlyMap<string, AndroidAdsErrorCode> = new Map<string, AndroidAdsErrorCode>(
  [
    ['destroyed', 'disposed'],
    ['consent_required', 'consent_required'],
    ['not_initialized', 'not_initialized'],
    ['busy', 'busy'],
    ['ad_unit_required', 'invalid_request'],
    ['no_activity', 'native_unavailable'],
    ['no_content_view', 'native_unavailable'],
    ['rewarded_load_failed', 'sdk_error'],
    ['rewarded_show_failed', 'sdk_error'],
    ['interstitial_load_failed', 'sdk_error'],
    ['interstitial_show_failed', 'sdk_error'],
    ['banner_load_failed', 'sdk_error'],
    ['banner_create_failed', 'sdk_error'],
    ['banner_cancelled', 'sdk_error'],
    ['ads_init_failed', 'sdk_error'],
    ['ads_consent_failed', 'sdk_error'],
    ['initialization_in_progress', 'busy'],
    ['UNIMPLEMENTED', 'native_unavailable'],
    ['UNAVAILABLE', 'native_unavailable'],
  ],
);

type NativeCallResult =
  | { readonly kind: 'resolved'; readonly value: unknown }
  | { readonly kind: 'rejected'; readonly error: unknown }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'cancelled' };

interface ManagedNativeCall {
  readonly promise: Promise<NativeCallResult>;
  cancel(): void;
}

interface FullscreenOperation {
  readonly kind: FullscreenKind;
  readonly requestId: string;
  readonly generation: number;
  readonly resolve: (outcome: AdOutcome) => void;
  call: ManagedNativeCall | null;
  settled: boolean;
}

interface BannerOperation {
  readonly generation: number;
  readonly promise: Promise<BannerOutcome>;
  readonly resolve: (outcome: BannerOutcome) => void;
  call: ManagedNativeCall | null;
  settled: boolean;
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function isIdentifier(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > MAX_IDENTIFIER_LENGTH) {
    return false;
  }
  return !hasControlCharacters(value);
}

function normalizeTimeout(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.max(1, Math.floor(value));
}

function normalizePosition(value: unknown): AndroidBannerPosition {
  return value === 'top' ? 'top' : 'bottom';
}

function normalizeAdUnitId(format: keyof AndroidAdUnitIds, value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new TypeError(`AndroidAdsAdapter: adUnitIds.${format} must be a string when provided`);
  }
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_AD_UNIT_ID_LENGTH ||
    /\s/.test(trimmed) ||
    hasControlCharacters(trimmed)
  ) {
    throw new TypeError(`AndroidAdsAdapter: adUnitIds.${format} must be a valid ad unit id`);
  }
  return trimmed;
}

function normalizeUnitIds(value: unknown): NormalizedUnitIds {
  if (value === undefined || value === null) {
    return { rewarded: undefined, interstitial: undefined, banner: undefined };
  }
  if (!isRecord(value)) {
    throw new TypeError('AndroidAdsAdapter: adUnitIds must be an object when provided');
  }
  return {
    rewarded: normalizeAdUnitId('rewarded', value['rewarded']),
    interstitial: normalizeAdUnitId('interstitial', value['interstitial']),
    banner: normalizeAdUnitId('banner', value['banner']),
  };
}

function normalizePlacementPositions(value: unknown): ReadonlyMap<string, AndroidBannerPosition> {
  const result = new Map<string, AndroidBannerPosition>();
  if (value === undefined) return result;
  if (!isRecord(value)) {
    throw new TypeError('AndroidAdsAdapter: bannerPlacementPositions must be an object when provided');
  }
  for (const [placement, position] of Object.entries(value)) {
    if (position !== 'top' && position !== 'bottom') {
      throw new TypeError('AndroidAdsAdapter: bannerPlacementPositions values must be "top" or "bottom"');
    }
    result.set(placement, position);
  }
  return result;
}

function readBooleanField(record: Record<string, unknown>, key: string): boolean | null {
  try {
    const value = record[key];
    return typeof value === 'boolean' ? value : null;
  } catch {
    return null;
  }
}

function readStringField(record: Record<string, unknown>, key: string): string | null {
  try {
    const value = record[key];
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

function readPluginStatus(value: unknown): AndroidAdsPluginStatus | null {
  if (!isRecord(value)) return null;
  try {
    const { adsInitialized, consentGranted, trackerConfigured, trackerInitialized, status } = value;
    if (
      typeof adsInitialized !== 'boolean' ||
      typeof consentGranted !== 'boolean' ||
      typeof trackerConfigured !== 'boolean' ||
      typeof trackerInitialized !== 'boolean' ||
      typeof status !== 'string'
    ) {
      return null;
    }
    return { adsInitialized, consentGranted, trackerConfigured, trackerInitialized, status };
  } catch {
    return null;
  }
}

function readFullStatus(value: unknown): AndroidAdsStatus | null {
  const base = readPluginStatus(value);
  if (base === null || !isRecord(value)) return null;
  const rewardedBusy = readBooleanField(value, 'rewardedBusy');
  const interstitialBusy = readBooleanField(value, 'interstitialBusy');
  const bannerVisible = readBooleanField(value, 'bannerVisible');
  const bannerLoading = readBooleanField(value, 'bannerLoading');
  if (
    rewardedBusy === null ||
    interstitialBusy === null ||
    bannerVisible === null ||
    bannerLoading === null
  ) {
    return null;
  }
  return { ...base, rewardedBusy, interstitialBusy, bannerVisible, bannerLoading };
}

function mapNativeRejection(error: unknown): AndroidAdsErrorCode {
  try {
    if (isRecord(error)) {
      const code = error['code'];
      if (typeof code === 'string') {
        const mapped = NATIVE_REJECTION_CODES.get(code);
        if (mapped !== undefined) return mapped;
      }
    }
  } catch {
    // A throwing getter is just an unknown native failure.
  }
  return 'native_error';
}

/** Statuses for native rejections: prerequisite problems are `unavailable`, failures are `failed`. */
function rejectionStatus(code: AndroidAdsErrorCode): 'unavailable' | 'failed' {
  return code === 'consent_required' || code === 'not_initialized' || code === 'native_unavailable'
    ? 'unavailable'
    : 'failed';
}

function invalidatesReadyState(code: AndroidAdsErrorCode): boolean {
  return code === 'disposed' || code === 'not_initialized' || code === 'consent_required';
}

function mapFullscreenResponse(kind: FullscreenKind, requestId: string, value: unknown): AdOutcome {
  if (!isRecord(value)) return { requestId, status: 'failed', errorCode: 'invalid_response' };
  if (kind === 'rewarded') {
    const completed = readBooleanField(value, 'completed');
    const dismissed = readBooleanField(value, 'dismissed');
    // The only reward signal: literal boolean true, set by Java only from onRewarded.
    if (completed === true) return { requestId, status: 'completed' };
    if (dismissed === true) return { requestId, status: 'dismissed' };
    return { requestId, status: 'failed', errorCode: 'invalid_response' };
  }
  const shown = readBooleanField(value, 'shown');
  const dismissed = readBooleanField(value, 'dismissed');
  if (shown === true && dismissed === true) return { requestId, status: 'completed' };
  if (dismissed === true) return { requestId, status: 'dismissed' };
  return { requestId, status: 'failed', errorCode: 'invalid_response' };
}

function mapBannerResponse(value: unknown): BannerOutcome {
  if (!isRecord(value)) return { status: 'failed', errorCode: 'invalid_response' };
  const loaded = readBooleanField(value, 'loaded');
  if (loaded === false) return { status: 'failed', errorCode: 'sdk_error' };
  if (loaded !== true) return { status: 'failed', errorCode: 'invalid_response' };
  const position = readStringField(value, 'position');
  if (position !== 'top' && position !== 'bottom') {
    return { status: 'failed', errorCode: 'invalid_response' };
  }
  return { status: 'shown' };
}

/**
 * Invokes a native plugin call and converts settlement (including a
 * synchronous throw) into a never-rejecting tagged result. A rejection handler
 * is always attached, so late failures after timeout/cancel/dispose never
 * become unhandled rejections. `cancel()` clears the timer and ignores every
 * later settlement.
 */
function startNativeCall(invoke: () => unknown, timeoutMs: number): ManagedNativeCall {
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let resolveResult: (result: NativeCallResult) => void = () => {};
  const promise = new Promise<NativeCallResult>((resolve) => {
    resolveResult = resolve;
  });
  const finish = (result: NativeCallResult): void => {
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

export class AndroidAdsAdapter implements AdsPort {
  private readonly injectedNative: unknown;
  private readonly unitIds: NormalizedUnitIds;
  private readonly consentOption: unknown;
  private readonly locationTracking: boolean;
  private readonly ageRestricted: boolean;
  private readonly timeoutMs: number;
  private readonly bannerTimeoutMs: number;
  private readonly initTimeoutMs: number;
  private readonly defaultBannerPosition: AndroidBannerPosition;
  private readonly placementPositions: ReadonlyMap<string, AndroidBannerPosition>;
  private readonly logger: AndroidAdsLogger | undefined;
  private resolvedNative: AndroidAdsNative | null | undefined = undefined;
  private phase: Phase = 'idle';
  private lastErrorCodeValue: AndroidAdsErrorCode | null = null;
  private supported: SupportedFormats = NO_FORMATS;
  private disposed = false;
  private generation = 0;
  private initialization: Promise<void> | null = null;
  private pendingFullscreen: FullscreenOperation | null = null;
  private pendingBanner: BannerOperation | null = null;
  private bannerVisible = false;
  private hideInFlight: Promise<void> | null = null;
  private readonly activeCalls = new Set<ManagedNativeCall>();
  private readonly dispatchedRequestIds = new Set<string>();

  constructor(options: AndroidAdsAdapterOptions = {}) {
    this.injectedNative = options.native;
    this.unitIds = normalizeUnitIds(options.adUnitIds);
    this.consentOption = options.consent;
    this.locationTracking = options.locationTracking === true;
    this.ageRestricted = options.ageRestricted === true;
    this.timeoutMs = normalizeTimeout(options.timeoutMs, DEFAULT_ANDROID_AD_TIMEOUT_MS);
    this.bannerTimeoutMs = normalizeTimeout(options.bannerTimeoutMs, DEFAULT_ANDROID_BANNER_TIMEOUT_MS);
    this.initTimeoutMs = normalizeTimeout(options.initTimeoutMs, DEFAULT_ANDROID_INIT_TIMEOUT_MS);
    this.defaultBannerPosition = normalizePosition(options.bannerPosition);
    this.placementPositions = normalizePlacementPositions(options.bannerPlacementPositions);
    this.logger = options.logger;
  }

  get status(): ServiceStatus {
    if (this.disposed) return 'unavailable';
    if (this.phase === 'initializing') return 'initializing';
    if (this.phase === 'ready') return 'ready';
    if (this.phase === 'failed') return 'failed';
    return 'unavailable';
  }

  /** Fixed diagnostic code for the last failed initialization or blocking state. */
  get lastErrorCode(): AndroidAdsErrorCode | null {
    return this.lastErrorCodeValue;
  }

  /**
   * Explicit opt-in initialization. Never rejects and never shows ads.
   *
   * `consentGranted` must be literal `true` to call native
   * `initialize({ consent: true, ... })` followed by `getStatus()`. If the
   * argument is omitted, the `consent` option is consulted; when neither
   * grants consent, native is not touched, `status` becomes `unavailable`,
   * capabilities are false and `lastErrorCode` is `consent_required`.
   * Repeated calls while initializing share one attempt; a ready adapter is a
   * no-op for affirmative calls. After `failed`/`unavailable(unsupported)` a
   * later affirmative call retries.
   */
  initialize(consentGranted?: boolean): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const decision = this.resolveConsent(consentGranted);
    if (decision === 'denied') {
      this.revokeConsent();
      return Promise.resolve();
    }
    if (decision === 'unspecified') {
      if (this.phase === 'ready') return Promise.resolve();
      this.revokeConsent();
      return Promise.resolve();
    }
    if (this.phase === 'ready') return Promise.resolve();
    if (this.initialization !== null) return this.initialization;
    if (
      this.unitIds.rewarded === undefined &&
      this.unitIds.interstitial === undefined &&
      this.unitIds.banner === undefined
    ) {
      this.generation += 1;
      this.supported = NO_FORMATS;
      this.phase = 'unavailable';
      this.lastErrorCodeValue = 'unsupported';
      return Promise.resolve();
    }
    this.phase = 'initializing';
    this.lastErrorCodeValue = null;
    this.supported = NO_FORMATS;
    const generation = ++this.generation;
    const attempt = this.runInitialization(generation);
    this.initialization = attempt;
    void attempt.then(() => {
      if (this.initialization === attempt) this.initialization = null;
    });
    return attempt;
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

  /**
   * Shows the banner for the configured `adUnitIds.banner`. `placement` is a
   * logical label used only for optional `bannerPlacementPositions` lookup; it
   * is not sent to native (Java accepts only `adUnitId` and `position`).
   * A banner already confirmed visible returns `shown` without a native call;
   * a pending show returns `failed`/`busy`. After a hide is in flight, the
   * show waits for it and then re-checks state.
   */
  showBanner(placement: string): Promise<BannerOutcome> {
    const blocked = this.bannerBlockedOutcome();
    if (blocked !== null) return Promise.resolve(blocked);
    const hide = this.hideInFlight;
    if (hide !== null) return hide.then(() => this.startBannerShow(placement));
    return this.startBannerShow(placement);
  }

  /**
   * Serialized and idempotent for callers: always resolves, never rejects.
   * Waits for an in-flight show first, then calls native `hideBanner()` when
   * the adapter is ready with banner support. Native rejections, malformed
   * replies, timeouts and sync throws only produce fixed warnings. After
   * `dispose()` native is not called.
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
   * Terminal cleanup: cancels every adapter timer/wait, settles pending
   * fullscreen/banner operations as `failed`/`disposed`, clears flags and
   * makes all later operations unavailable. Late native settlements are
   * ignored. If a banner was confirmed visible or loading, a best-effort
   * native `hideBanner()` cleanup is issued so no ad overlay stays on screen.
   */
  dispose(): void {
    if (this.disposed) return;
    const wasReady = this.phase === 'ready';
    const hadBanner = this.bannerVisible || this.pendingBanner !== null;
    const native = this.resolvedNative;
    this.disposed = true;
    this.generation += 1;
    this.phase = 'unavailable';
    this.lastErrorCodeValue = 'disposed';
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
    this.hideInFlight = null;
    if (wasReady && hadBanner && native !== null && native !== undefined) {
      this.hideNativeBestEffort(native);
    }
  }

  private resolveConsent(explicit: unknown): 'granted' | 'denied' | 'unspecified' {
    if (typeof explicit === 'boolean') return explicit ? 'granted' : 'denied';
    if (explicit !== undefined) return 'denied';
    const option = this.consentOption;
    if (option === undefined) return 'unspecified';
    if (typeof option === 'boolean') return option ? 'granted' : 'denied';
    if (typeof option === 'function') {
      try {
        const provider = option as () => unknown;
        const value = provider();
        return value === true ? 'granted' : 'denied';
      } catch {
        return 'denied';
      }
    }
    return 'denied';
  }

  /**
   * Drops every ready/initializing flag without calling native `initialize`.
   * Pending operations settle without reward; a visible/loading banner gets a
   * best-effort native hide.
   */
  private revokeConsent(): void {
    const wasReady = this.phase === 'ready';
    const hadBanner = this.bannerVisible || this.pendingBanner !== null;
    const native = this.resolvedNative;
    this.generation += 1;
    this.initialization = null;
    this.phase = 'unavailable';
    this.lastErrorCodeValue = 'consent_required';
    this.supported = NO_FORMATS;
    const fullscreen = this.pendingFullscreen;
    if (fullscreen !== null) {
      this.settleFullscreen(fullscreen, {
        requestId: fullscreen.requestId,
        status: 'unavailable',
        errorCode: 'consent_required',
      });
    }
    const banner = this.pendingBanner;
    if (banner !== null) {
      this.settleBanner(banner, { status: 'unavailable', errorCode: 'consent_required' });
    }
    this.bannerVisible = false;
    for (const call of [...this.activeCalls]) call.cancel();
    this.activeCalls.clear();
    if (wasReady && hadBanner && native !== null && native !== undefined) {
      this.hideNativeBestEffort(native);
    }
  }

  private async resolveNative(): Promise<AndroidAdsNative | null> {
    if (this.resolvedNative !== undefined) return this.resolvedNative;
    const injected = this.injectedNative;
    if (injected !== undefined) {
      if (!isAndroidAdsNative(injected)) return null;
      this.resolvedNative = injected;
      return injected;
    }
    let loaded: AndroidAdsNative | null;
    try {
      loaded = await loadOfficialAndroidAdsNative();
    } catch {
      loaded = null;
    }
    if (loaded !== null && isAndroidAdsNative(loaded)) {
      this.resolvedNative = loaded;
      return loaded;
    }
    return null;
  }

  private initializeOptions(): AndroidAdsInitializeOptions {
    const options: { consent: boolean; locationTracking?: boolean; ageRestricted?: boolean } = {
      consent: true,
    };
    if (this.locationTracking) options.locationTracking = true;
    if (this.ageRestricted) options.ageRestricted = true;
    return options;
  }

  private async runInitialization(generation: number): Promise<void> {
    let resolved: AndroidAdsNative | null;
    try {
      resolved = await this.resolveNative();
    } catch {
      resolved = null;
    }
    if (this.disposed || generation !== this.generation) return;
    if (resolved === null) {
      this.failInitialization(generation, 'native_unavailable', 'Android ads native plugin is unavailable');
      return;
    }
    const native = resolved;
    const initCall = this.startCall(() => native.initialize(this.initializeOptions()), this.initTimeoutMs);
    const initResult = await initCall.promise;
    if (this.disposed || generation !== this.generation) return;
    if (initResult.kind === 'cancelled') return;
    if (initResult.kind === 'timeout') {
      this.failInitialization(generation, 'timeout', 'Android ads initialization timed out');
      return;
    }
    if (initResult.kind === 'rejected') {
      this.failInitialization(
        generation,
        mapNativeRejection(initResult.error),
        'Android ads initialization failed',
      );
      return;
    }
    const initStatus = readPluginStatus(initResult.value);
    if (initStatus === null) {
      this.failInitialization(
        generation,
        'invalid_response',
        'Android ads initialization returned an invalid response',
      );
      return;
    }
    if (initStatus.consentGranted !== true) {
      this.failInitialization(generation, 'consent_required', 'Android ads initialization failed');
      return;
    }
    if (initStatus.adsInitialized !== true) {
      this.failInitialization(generation, 'not_initialized', 'Android ads initialization failed');
      return;
    }
    if (!READY_INIT_STATUSES.has(initStatus.status)) {
      this.failInitialization(
        generation,
        initStatus.status === 'not_initialized' ? 'not_initialized' : 'invalid_response',
        'Android ads initialization failed',
      );
      return;
    }

    const statusCall = this.startCall(() => native.getStatus(), this.initTimeoutMs);
    const statusResult = await statusCall.promise;
    if (this.disposed || generation !== this.generation) return;
    if (statusResult.kind === 'cancelled') return;
    if (statusResult.kind === 'timeout') {
      this.failInitialization(generation, 'timeout', 'Android ads status check timed out');
      return;
    }
    if (statusResult.kind === 'rejected') {
      this.failInitialization(
        generation,
        mapNativeRejection(statusResult.error),
        'Android ads status check failed',
      );
      return;
    }
    const status = readFullStatus(statusResult.value);
    if (status === null) {
      this.failInitialization(
        generation,
        'invalid_response',
        'Android ads status check returned an invalid response',
      );
      return;
    }
    if (status.status === 'destroyed') {
      this.failInitialization(generation, 'disposed', 'Android ads status check failed');
      return;
    }
    if (status.status !== 'ok') {
      this.failInitialization(
        generation,
        'invalid_response',
        'Android ads status check returned an invalid response',
      );
      return;
    }
    if (status.consentGranted !== true) {
      this.failInitialization(generation, 'consent_required', 'Android ads status check failed');
      return;
    }
    if (status.adsInitialized !== true) {
      this.failInitialization(generation, 'not_initialized', 'Android ads status check failed');
      return;
    }

    const supported: SupportedFormats = Object.freeze({
      interstitial: this.unitIds.interstitial !== undefined,
      rewarded: this.unitIds.rewarded !== undefined,
      banner: this.unitIds.banner !== undefined,
    });
    this.supported = supported;
    if (supported.interstitial || supported.rewarded || supported.banner) {
      this.phase = 'ready';
      this.lastErrorCodeValue = null;
    } else {
      this.phase = 'unavailable';
      this.lastErrorCodeValue = 'unsupported';
    }
  }

  private failInitialization(generation: number, code: AndroidAdsErrorCode, warning: string): void {
    if (this.disposed || generation !== this.generation) return;
    this.phase = 'failed';
    this.lastErrorCodeValue = code;
    this.supported = NO_FORMATS;
    this.initialization = null;
    this.warn(warning);
  }

  private startCall(invoke: () => unknown, timeoutMs: number): ManagedNativeCall {
    const call = startNativeCall(invoke, timeoutMs);
    this.activeCalls.add(call);
    void call.promise.then(() => {
      this.activeCalls.delete(call);
    });
    return call;
  }

  private invalidateReadyState(generation: number, code: AndroidAdsErrorCode): void {
    if (this.disposed || generation !== this.generation) return;
    this.phase = 'failed';
    this.lastErrorCodeValue = code;
    this.supported = NO_FORMATS;
  }

  private fullscreenBlocked(kind: FullscreenKind, requestId: string): AdOutcome | null {
    if (this.disposed) return { requestId, status: 'unavailable', errorCode: 'disposed' };
    if (this.phase === 'idle' || this.phase === 'initializing') {
      return { requestId, status: 'unavailable', errorCode: 'not_initialized' };
    }
    if (this.phase === 'unavailable') {
      if (this.unitIds[kind] === undefined) {
        return { requestId, status: 'unavailable', errorCode: 'unsupported' };
      }
      return {
        requestId,
        status: 'unavailable',
        errorCode: this.lastErrorCodeValue ?? 'not_initialized',
      };
    }
    if (this.phase === 'failed') {
      return {
        requestId,
        status: 'unavailable',
        errorCode: this.lastErrorCodeValue ?? 'not_initialized',
      };
    }
    if (this.phase !== 'ready' || this.resolvedNative === null) {
      return { requestId, status: 'unavailable', errorCode: 'native_unavailable' };
    }
    if (!this.supported[kind] || this.unitIds[kind] === undefined) {
      return { requestId, status: 'unavailable', errorCode: 'unsupported' };
    }
    return null;
  }

  private showFullscreen(kind: FullscreenKind, requestId: string): Promise<AdOutcome> {
    if (!isIdentifier(requestId)) {
      return Promise.resolve({ requestId, status: 'failed', errorCode: 'invalid_request' });
    }
    const blocked = this.fullscreenBlocked(kind, requestId);
    if (blocked !== null) return Promise.resolve(blocked);
    const native = this.resolvedNative;
    const adUnitId = this.unitIds[kind];
    if (native === null || native === undefined) {
      return Promise.resolve({ requestId, status: 'unavailable', errorCode: 'native_unavailable' });
    }
    if (adUnitId === undefined) {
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
    // Consumed at dispatch: even a synchronous throw or later timeout/failure
    // keeps this id single-use for the lifetime of the adapter.
    this.dispatchedRequestIds.add(requestId);
    this.pendingFullscreen = op;
    const call = this.startCall(
      () => (kind === 'rewarded' ? native.showRewarded({ adUnitId }) : native.showInterstitial({ adUnitId })),
      this.timeoutMs,
    );
    op.call = call;
    void call.promise.then((result) => {
      this.finishFullscreen(op, result);
    });
    return promise;
  }

  private finishFullscreen(op: FullscreenOperation, result: NativeCallResult): void {
    if (this.disposed || op.settled || this.pendingFullscreen !== op || op.generation !== this.generation) {
      return;
    }
    const requestId = op.requestId;
    switch (result.kind) {
      case 'resolved':
        this.settleFullscreen(op, mapFullscreenResponse(op.kind, requestId, result.value));
        break;
      case 'rejected': {
        const code = mapNativeRejection(result.error);
        if (invalidatesReadyState(code)) this.invalidateReadyState(op.generation, code);
        this.settleFullscreen(op, { requestId, status: rejectionStatus(code), errorCode: code });
        break;
      }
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
    if (this.phase === 'idle' || this.phase === 'initializing') {
      return { status: 'unavailable', errorCode: 'not_initialized' };
    }
    if (this.phase === 'unavailable') {
      if (this.unitIds.banner === undefined) {
        return { status: 'unavailable', errorCode: 'unsupported' };
      }
      return { status: 'unavailable', errorCode: this.lastErrorCodeValue ?? 'not_initialized' };
    }
    if (this.phase === 'failed') {
      return { status: 'unavailable', errorCode: this.lastErrorCodeValue ?? 'not_initialized' };
    }
    if (this.phase !== 'ready' || this.resolvedNative === null) {
      return { status: 'unavailable', errorCode: 'native_unavailable' };
    }
    if (!this.supported.banner || this.unitIds.banner === undefined) {
      return { status: 'unavailable', errorCode: 'unsupported' };
    }
    return null;
  }

  private positionForPlacement(placement: unknown): AndroidBannerPosition {
    if (typeof placement === 'string') {
      const configured = this.placementPositions.get(placement);
      if (configured !== undefined) return configured;
    }
    return this.defaultBannerPosition;
  }

  private startBannerShow(placement: string): Promise<BannerOutcome> {
    const blocked = this.bannerBlockedOutcome();
    if (blocked !== null) return Promise.resolve(blocked);
    if (this.pendingBanner !== null) {
      return Promise.resolve({ status: 'failed', errorCode: 'busy' });
    }
    if (this.bannerVisible) return Promise.resolve({ status: 'shown' });
    const native = this.resolvedNative;
    const adUnitId = this.unitIds.banner;
    if (native === null || native === undefined) {
      return Promise.resolve({ status: 'unavailable', errorCode: 'native_unavailable' });
    }
    if (adUnitId === undefined) {
      return Promise.resolve({ status: 'unavailable', errorCode: 'unsupported' });
    }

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
    const position = this.positionForPlacement(placement);
    const call = this.startCall(() => native.showBanner({ adUnitId, position }), this.bannerTimeoutMs);
    op.call = call;
    void call.promise.then((result) => {
      this.finishBanner(op, result);
    });
    return promise;
  }

  private finishBanner(op: BannerOperation, result: NativeCallResult): void {
    if (this.disposed || op.settled || this.pendingBanner !== op || op.generation !== this.generation) {
      return;
    }
    switch (result.kind) {
      case 'resolved': {
        const outcome = mapBannerResponse(result.value);
        if (outcome.status === 'shown') this.bannerVisible = true;
        this.settleBanner(op, outcome);
        break;
      }
      case 'rejected': {
        const code = mapNativeRejection(result.error);
        if (invalidatesReadyState(code)) {
          this.invalidateReadyState(op.generation, code);
          this.bannerVisible = false;
        }
        this.settleBanner(op, { status: rejectionStatus(code), errorCode: code });
        break;
      }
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
    if (this.phase !== 'ready' || !this.supported.banner) return;
    const native = this.resolvedNative;
    if (native === null || native === undefined) return;
    const generation = this.generation;
    const call = this.startCall(() => native.hideBanner(), this.bannerTimeoutMs);
    const result = await call.promise;
    if (this.disposed || generation !== this.generation) return;
    if (result.kind === 'timeout') {
      this.warn('banner hide timed out');
    } else if (result.kind === 'rejected') {
      const code = mapNativeRejection(result.error);
      if (invalidatesReadyState(code)) this.invalidateReadyState(generation, code);
      this.warn('banner hide failed');
    } else if (result.kind === 'resolved') {
      const confirmed = isRecord(result.value) && readBooleanField(result.value, 'hidden') !== null;
      if (!confirmed) this.warn('banner hide not confirmed');
    }
  }

  private hideNativeBestEffort(native: AndroidAdsNative): void {
    const call = this.startCall(() => native.hideBanner(), this.bannerTimeoutMs);
    void call.promise.then((result) => {
      if (result.kind === 'rejected') this.warn('banner hide failed');
      else if (result.kind === 'timeout') this.warn('banner hide timed out');
    });
  }

  private warn(message: string): void {
    try {
      this.logger?.warn(`[android-ads] ${message}`);
    } catch {
      // Logging must never break an ad flow or turn an outcome into a rejection.
    }
  }
}
