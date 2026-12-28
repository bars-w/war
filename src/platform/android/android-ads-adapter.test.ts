import { afterEach, describe, expect, it, vi } from 'vitest';
import { isRecord } from './errors';
import { AndroidAdsAdapter } from './android-ads-adapter';
import type { AndroidAdsAdapterOptions, AndroidAdsLogger } from './android-ads-adapter';
import type {
  AndroidAdsBannerRequest,
  AndroidAdsBannerResponse,
  AndroidAdsHideBannerResponse,
  AndroidAdsInitializeOptions,
  AndroidAdsInterstitialResponse,
  AndroidAdsNative,
  AndroidAdsPluginStatus,
  AndroidAdsRewardedResponse,
  AndroidAdsStatus,
  AndroidAdsUnitRequest,
  AndroidBannerPosition,
} from './sector07-ads-native';

const SENSITIVE = 'RAW_SECRET_TOKEN_9f3a';
const UNITS = Object.freeze({
  rewarded: 'R-UNIT-REWARDED',
  interstitial: 'I-UNIT-INTERSTITIAL',
  banner: 'B-UNIT-BANNER',
});

type NativeMethod =
  'initialize' | 'getStatus' | 'showRewarded' | 'showInterstitial' | 'showBanner' | 'hideBanner';

type NativeHandler = (options: unknown) => unknown;

interface NativeCall {
  readonly method: NativeMethod;
  readonly options: unknown;
}

const DEFAULT_HANDLERS: Record<NativeMethod, NativeHandler> = {
  initialize: () => initialized(),
  getStatus: () => okStatus(),
  showRewarded: () => ({ completed: true, dismissed: true, rewardType: 'crystals', rewardAmount: 5 }),
  showInterstitial: () => ({ shown: true, dismissed: true }),
  showBanner: (options) => ({
    loaded: true,
    position: isRecord(options) && options['position'] === 'top' ? 'top' : 'bottom',
  }),
  hideBanner: () => ({ hidden: true }),
};

class FakeAndroidAdsNative implements AndroidAdsNative {
  readonly calls: NativeCall[] = [];
  private readonly handlers = new Map<NativeMethod, NativeHandler>();

  on(method: NativeMethod, handler: NativeHandler): this {
    this.handlers.set(method, handler);
    return this;
  }

  callsTo(method: NativeMethod): readonly NativeCall[] {
    return this.calls.filter((call) => call.method === method);
  }

  count(method: NativeMethod): number {
    return this.callsTo(method).length;
  }

  lastOptions(method: NativeMethod): unknown {
    const matching = this.callsTo(method);
    const last = matching[matching.length - 1];
    if (last === undefined) throw new Error(`No native ${method} call was recorded`);
    return last.options;
  }

  private dispatch(method: NativeMethod, options: unknown): unknown {
    this.calls.push({ method, options });
    const handler = this.handlers.get(method) ?? DEFAULT_HANDLERS[method];
    return handler(options);
  }

  initialize(options: AndroidAdsInitializeOptions): Promise<AndroidAdsPluginStatus> {
    return this.dispatch('initialize', options) as Promise<AndroidAdsPluginStatus>;
  }

  getStatus(): Promise<AndroidAdsStatus> {
    return this.dispatch('getStatus', undefined) as Promise<AndroidAdsStatus>;
  }

  showRewarded(options: AndroidAdsUnitRequest): Promise<AndroidAdsRewardedResponse> {
    return this.dispatch('showRewarded', options) as Promise<AndroidAdsRewardedResponse>;
  }

  showInterstitial(options: AndroidAdsUnitRequest): Promise<AndroidAdsInterstitialResponse> {
    return this.dispatch('showInterstitial', options) as Promise<AndroidAdsInterstitialResponse>;
  }

  showBanner(options: AndroidAdsBannerRequest): Promise<AndroidAdsBannerResponse> {
    return this.dispatch('showBanner', options) as Promise<AndroidAdsBannerResponse>;
  }

  hideBanner(): Promise<AndroidAdsHideBannerResponse> {
    return this.dispatch('hideBanner', undefined) as Promise<AndroidAdsHideBannerResponse>;
  }
}

interface WarningSpy extends AndroidAdsLogger {
  readonly messages: string[];
}

function createLogger(): WarningSpy {
  const messages: string[] = [];
  return {
    messages,
    warn(message: string): void {
      messages.push(message);
    },
  };
}

function initialized(status = 'initialized', overrides: Partial<AndroidAdsPluginStatus> = {}): unknown {
  return {
    adsInitialized: true,
    consentGranted: true,
    trackerConfigured: false,
    trackerInitialized: false,
    status,
    ...overrides,
  };
}

function okStatus(overrides: Partial<AndroidAdsStatus> = {}): unknown {
  return {
    adsInitialized: true,
    consentGranted: true,
    trackerConfigured: false,
    trackerInitialized: false,
    status: 'ok',
    rewardedBusy: false,
    interstitialBusy: false,
    bannerVisible: false,
    bannerLoading: false,
    ...overrides,
  };
}

function createAdapter(
  native: AndroidAdsNative | null = new FakeAndroidAdsNative(),
  options: Omit<AndroidAdsAdapterOptions, 'native'> = {},
): AndroidAdsAdapter {
  return new AndroidAdsAdapter({ native, adUnitIds: UNITS, ...options });
}

async function readyAdapter(
  native: FakeAndroidAdsNative,
  options: Omit<AndroidAdsAdapterOptions, 'native'> = {},
): Promise<AndroidAdsAdapter> {
  const adapter = createAdapter(native, options);
  await adapter.initialize(true);
  expect(adapter.status).toBe('ready');
  return adapter;
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 6; index += 1) await Promise.resolve();
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolveFn: (value: T | PromiseLike<T>) => void = () => {};
  let rejectFn: (reason?: unknown) => void = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return {
    promise,
    resolve: (value: T) => {
      resolveFn(value);
    },
    reject: (reason: unknown) => {
      rejectFn(reason);
    },
  };
}

async function isPending(promise: Promise<unknown>): Promise<boolean> {
  const sentinel = Symbol('pending');
  const result = await Promise.race([promise, Promise.resolve(sentinel)]);
  return result === sentinel;
}

function nativeError(code: string, message = `native details ${SENSITIVE}`): Error & { code?: string } {
  const error = new Error(message) as Error & { code?: string };
  error.code = code;
  return error;
}

/** Capacitor native rejections are Error-like objects; plain values are tested too. */
function rejectWith(reason: unknown): Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(reason);
}

const ALL_FALSE = Object.freeze({ interstitial: false, rewarded: false, banner: false });

afterEach(() => {
  vi.useRealTimers();
});

describe('AndroidAdsAdapter initialization, consent and capability mapping', () => {
  it('stays unavailable with zero capabilities before initialize and never touches native', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = createAdapter(native);
    expect(adapter.status).toBe('unavailable');
    expect(adapter.lastErrorCode).toBeNull();
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
    await expect(adapter.showRewarded('req-before')).resolves.toEqual({
      requestId: 'req-before',
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    await expect(adapter.showInterstitial('int-before')).resolves.toEqual({
      requestId: 'int-before',
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    await expect(adapter.showBanner('hangar')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    await adapter.hideBanner();
    expect(native.calls).toEqual([]);
  });

  it('calls native.initialize({consent:true}) then getStatus and exposes configured formats only', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = createAdapter(native);
    await adapter.initialize(true);
    expect(native.calls.map((call) => call.method)).toEqual(['initialize', 'getStatus']);
    expect(native.lastOptions('initialize')).toEqual({ consent: true });
    expect(native.lastOptions('getStatus')).toBeUndefined();
    expect(adapter.status).toBe('ready');
    expect(adapter.lastErrorCode).toBeNull();
    expect(adapter.capabilities()).toEqual({ interstitial: true, rewarded: true, banner: true });
    expect(native.count('showRewarded')).toBe(0);
    expect(native.count('showInterstitial')).toBe(0);
    expect(native.count('showBanner')).toBe(0);
  });

  it('forwards locationTracking/ageRestricted only when explicitly enabled', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = createAdapter(native, { locationTracking: true, ageRestricted: true });
    await adapter.initialize(true);
    expect(native.lastOptions('initialize')).toEqual({
      consent: true,
      locationTracking: true,
      ageRestricted: true,
    });
  });

  it('marks each unconfigured format unsupported even after successful native initialization', async () => {
    const rewardedOnlyNative = new FakeAndroidAdsNative();
    const rewardedOnly = await readyAdapter(rewardedOnlyNative, {
      adUnitIds: { rewarded: 'R-only' },
    });
    expect(rewardedOnly.capabilities()).toEqual({ interstitial: false, rewarded: true, banner: false });
    await expect(rewardedOnly.showInterstitial('int-no-unit')).resolves.toEqual({
      requestId: 'int-no-unit',
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    await expect(rewardedOnly.showBanner('hangar')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    expect(rewardedOnlyNative.count('showInterstitial')).toBe(0);
    expect(rewardedOnlyNative.count('showBanner')).toBe(0);

    const mixedNative = new FakeAndroidAdsNative();
    const mixed = await readyAdapter(mixedNative, {
      adUnitIds: { interstitial: 'I-only', banner: 'B-only' },
    });
    expect(mixed.capabilities()).toEqual({ interstitial: true, rewarded: false, banner: true });
    await expect(mixed.showRewarded('req-no-unit')).resolves.toEqual({
      requestId: 'req-no-unit',
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    expect(mixedNative.count('showRewarded')).toBe(0);
  });

  it('does not initialize the native SDK when no ad unit id is configured', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = createAdapter(native, { adUnitIds: {} });
    await adapter.initialize(true);
    expect(native.calls).toEqual([]);
    expect(adapter.status).toBe('unavailable');
    expect(adapter.lastErrorCode).toBe('unsupported');
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
    await expect(adapter.showRewarded('req-empty')).resolves.toEqual({
      requestId: 'req-empty',
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    await expect(adapter.showBanner('hangar')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'unsupported',
    });
  });

  it('validates ad unit ids strictly at construction without echoing values', () => {
    const native = new FakeAndroidAdsNative();
    const invalid: unknown[] = [
      '',
      '   ',
      123,
      null,
      true,
      ['R-1'],
      { id: 'R-1' },
      'R 1',
      'R\t1',
      'R\n1',
      'R\u00001',
      'R\u007f1',
      'R'.repeat(257),
      'x'.repeat(256) + ' raw',
    ];
    for (const value of invalid) {
      expect(() => new AndroidAdsAdapter({ native, adUnitIds: { rewarded: value as string } })).toThrow(
        TypeError,
      );
      expect(() => new AndroidAdsAdapter({ native, adUnitIds: { interstitial: value as string } })).toThrow(
        TypeError,
      );
      expect(() => new AndroidAdsAdapter({ native, adUnitIds: { banner: value as string } })).toThrow(
        TypeError,
      );
    }
    for (const value of ['not-an-object', [], 42, true]) {
      expect(
        () => new AndroidAdsAdapter({ native, adUnitIds: value as AndroidAdsAdapterOptions['adUnitIds'] }),
      ).toThrow(TypeError);
    }
    expect(native.calls).toEqual([]);
  });

  it('trims configured ad unit ids before sending them to native', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = createAdapter(native, {
      adUnitIds: { rewarded: '  R-trimmed  ', banner: '\tB-trimmed\n' },
    });
    await adapter.initialize(true);
    await adapter.showRewarded('req-trim');
    await adapter.showBanner('hangar');
    expect(native.lastOptions('showRewarded')).toEqual({ adUnitId: 'R-trimmed' });
    expect(native.lastOptions('showBanner')).toEqual({ adUnitId: 'B-trimmed', position: 'bottom' });
  });

  it('never calls native.initialize when initialize(false) is explicit', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = createAdapter(native);
    await expect(adapter.initialize(false)).resolves.toBeUndefined();
    expect(native.calls).toEqual([]);
    expect(adapter.status).toBe('unavailable');
    expect(adapter.lastErrorCode).toBe('consent_required');
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
    await expect(adapter.showRewarded('req-denied')).resolves.toEqual({
      requestId: 'req-denied',
      status: 'unavailable',
      errorCode: 'consent_required',
    });
    await expect(adapter.showInterstitial('int-denied')).resolves.toEqual({
      requestId: 'int-denied',
      status: 'unavailable',
      errorCode: 'consent_required',
    });
    await expect(adapter.showBanner('hangar')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'consent_required',
    });
  });

  it('has no default consent=true: initialize() without argument or option denies', async () => {
    const native = new FakeAndroidAdsNative();
    const logger = createLogger();
    const adapter = createAdapter(native, { logger });
    await expect(adapter.initialize()).resolves.toBeUndefined();
    expect(native.calls).toEqual([]);
    expect(adapter.status).toBe('unavailable');
    expect(adapter.lastErrorCode).toBe('consent_required');
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
  });

  it('reads the optional consent provider strictly and treats throwing/non-boolean values as denied', async () => {
    const falseNative = new FakeAndroidAdsNative();
    const fixedFalse = createAdapter(falseNative, { consent: false });
    await fixedFalse.initialize();
    expect(falseNative.calls).toEqual([]);
    expect(fixedFalse.lastErrorCode).toBe('consent_required');

    const dynamicNative = new FakeAndroidAdsNative();
    let allowed = false;
    const dynamic = createAdapter(dynamicNative, { consent: () => allowed });
    await dynamic.initialize();
    expect(dynamicNative.calls).toEqual([]);
    expect(dynamic.lastErrorCode).toBe('consent_required');
    allowed = true;
    await dynamic.initialize();
    expect(dynamic.status).toBe('ready');
    expect(dynamicNative.count('initialize')).toBe(1);
    expect(dynamicNative.lastOptions('initialize')).toEqual({ consent: true });

    const throwingNative = new FakeAndroidAdsNative();
    const throwing = createAdapter(throwingNative, {
      consent: () => {
        throw new Error(SENSITIVE);
      },
    });
    await throwing.initialize();
    expect(throwingNative.calls).toEqual([]);
    expect(throwing.status).toBe('unavailable');
    expect(throwing.lastErrorCode).toBe('consent_required');

    const truthyNative = new FakeAndroidAdsNative();
    const truthy = createAdapter(truthyNative, {
      consent: (() => 'yes') as unknown as () => boolean,
    });
    await truthy.initialize();
    expect(truthyNative.calls).toEqual([]);
    expect(truthy.status).toBe('unavailable');
  });

  it('lets an explicit boolean argument override the consent option in both directions', async () => {
    const grantedNative = new FakeAndroidAdsNative();
    const granted = createAdapter(grantedNative, { consent: false });
    await granted.initialize(true);
    expect(granted.status).toBe('ready');
    expect(grantedNative.lastOptions('initialize')).toEqual({ consent: true });

    const deniedNative = new FakeAndroidAdsNative();
    const denied = createAdapter(deniedNative, { consent: true });
    await denied.initialize(false);
    expect(deniedNative.calls).toEqual([]);
    expect(denied.status).toBe('unavailable');
    expect(denied.lastErrorCode).toBe('consent_required');
  });

  it('revoking consent after ready clears capabilities, settles pending work and never calls native.initialize', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    const pending = deferred<unknown>();
    native.on('showRewarded', () => pending.promise);
    const outcome = adapter.showRewarded('req-revoked');
    await flushMicrotasks();
    await adapter.initialize(false);
    await expect(outcome).resolves.toEqual({
      requestId: 'req-revoked',
      status: 'unavailable',
      errorCode: 'consent_required',
    });
    expect(adapter.status).toBe('unavailable');
    expect(adapter.lastErrorCode).toBe('consent_required');
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
    expect(native.count('initialize')).toBe(1);
    pending.resolve({ completed: true, dismissed: true });
    await flushMicrotasks();
    expect(adapter.status).toBe('unavailable');
    await expect(adapter.showRewarded('req-after-revoke')).resolves.toEqual({
      requestId: 'req-after-revoke',
      status: 'unavailable',
      errorCode: 'consent_required',
    });
    expect(native.count('showRewarded')).toBe(1);

    // Re-granting is an explicit new initialize(true), never automatic.
    native.on('showRewarded', DEFAULT_HANDLERS['showRewarded']);
    await adapter.initialize(true);
    expect(adapter.status).toBe('ready');
    expect(native.count('initialize')).toBe(2);
    await expect(adapter.showRewarded('req-regranted')).resolves.toEqual({
      requestId: 'req-regranted',
      status: 'completed',
    });
  });

  it('revoking consent hides a visible banner best-effort without native.initialize', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    await expect(adapter.showBanner('hangar')).resolves.toEqual({ status: 'shown' });
    await adapter.initialize(false);
    await flushMicrotasks();
    expect(native.count('initialize')).toBe(1);
    expect(native.count('hideBanner')).toBe(1);
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
    await expect(adapter.showBanner('hangar')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'consent_required',
    });
  });

  it('shares one initialization attempt for concurrent calls and is a no-op when already ready', async () => {
    const native = new FakeAndroidAdsNative();
    const init = deferred<unknown>();
    native.on('initialize', () => init.promise);
    const adapter = createAdapter(native);
    const first = adapter.initialize(true);
    const second = adapter.initialize(true);
    expect(adapter.status).toBe('initializing');
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
    await flushMicrotasks();
    expect(native.count('initialize')).toBe(1);
    await expect(adapter.showRewarded('req-during-init')).resolves.toEqual({
      requestId: 'req-during-init',
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    expect(native.count('showRewarded')).toBe(0);
    init.resolve(initialized());
    await Promise.all([first, second]);
    expect(adapter.status).toBe('ready');
    expect(native.count('initialize')).toBe(1);
    expect(native.count('getStatus')).toBe(1);
    await adapter.initialize(true);
    expect(native.count('initialize')).toBe(1);
    expect(native.count('getStatus')).toBe(1);
  });

  it.each(['initialized', 'already_initialized', 'ads_initialized_tracker_failed'])(
    'accepts native initialize status %s when consent and ads are both confirmed',
    async (status) => {
      const native = new FakeAndroidAdsNative();
      native.on('initialize', () =>
        initialized(status, {
          trackerConfigured: true,
          trackerInitialized: status !== 'ads_initialized_tracker_failed',
        }),
      );
      const adapter = await readyAdapter(native);
      expect(adapter.capabilities()).toEqual({ interstitial: true, rewarded: true, banner: true });
      expect(adapter.lastErrorCode).toBeNull();
    },
  );

  it('keeps trackerConfigured/trackerInitialized out of capabilities and tolerates tracker failure', async () => {
    const native = new FakeAndroidAdsNative();
    native.on('initialize', () =>
      initialized('ads_initialized_tracker_failed', { trackerConfigured: true, trackerInitialized: false }),
    );
    native.on('getStatus', () =>
      okStatus({ trackerConfigured: true, trackerInitialized: false, status: 'ok' }),
    );
    const adapter = await readyAdapter(native);
    expect(adapter.capabilities()).toEqual({ interstitial: true, rewarded: true, banner: true });
    expect(JSON.stringify(adapter.capabilities())).not.toMatch(/tracker/i);
  });

  it.each([
    ['consent_declined', { adsInitialized: false, consentGranted: false }, 'consent_required'],
    ['consent_declined', { adsInitialized: true, consentGranted: false }, 'consent_required'],
    ['not_initialized', { adsInitialized: false }, 'not_initialized'],
    ['unexpected_status', {}, 'invalid_response'],
  ] as const)(
    'treats initialize resolution %s with non-ready fields as failed (%s)',
    async (status, overrides, expectedCode) => {
      const native = new FakeAndroidAdsNative();
      const logger = createLogger();
      native.on('initialize', () => initialized(status, overrides));
      const adapter = createAdapter(native, { logger });
      await expect(adapter.initialize(true)).resolves.toBeUndefined();
      expect(adapter.status).toBe('failed');
      expect(adapter.lastErrorCode).toBe(expectedCode);
      expect(adapter.capabilities()).toEqual(ALL_FALSE);
      expect(native.count('getStatus')).toBe(0);
      expect(logger.messages.length).toBe(1);
      expect(logger.messages[0]).toMatch(/^\[android-ads\] Android ads initialization/);
    },
  );

  it('treats malformed initialize responses (including throwing getters) as failed/invalid_response', async () => {
    const throwing = {};
    Object.defineProperty(throwing, 'adsInitialized', {
      enumerable: true,
      get() {
        throw new Error(SENSITIVE);
      },
    });
    const malformed: unknown[] = [
      null,
      'initialized',
      [],
      {},
      { ...(initialized() as Record<string, unknown>), adsInitialized: 'true' },
      { ...(initialized() as Record<string, unknown>), consentGranted: 1 },
      { ...(initialized() as Record<string, unknown>), status: 123 },
      { adsInitialized: true, consentGranted: true, status: 'initialized' },
      throwing,
    ];
    for (const value of malformed) {
      const native = new FakeAndroidAdsNative();
      const logger = createLogger();
      native.on('initialize', () => value);
      const adapter = createAdapter(native, { logger });
      await adapter.initialize(true);
      expect(adapter.status).toBe('failed');
      expect(adapter.lastErrorCode).toBe('invalid_response');
      expect(adapter.capabilities()).toEqual(ALL_FALSE);
      expect(native.count('getStatus')).toBe(0);
      expect(logger.messages).toContain(
        '[android-ads] Android ads initialization returned an invalid response',
      );
    }
  });

  it.each([
    ['reports destroyed', okStatus({ status: 'destroyed' }), 'disposed'],
    ['reports ok with adsInitialized false', okStatus({ adsInitialized: false }), 'not_initialized'],
    ['reports ok with consentGranted false', okStatus({ consentGranted: false }), 'consent_required'],
  ] as const)('fails initialization when getStatus %s', async (_label, statusResponse, expectedCode) => {
    const native = new FakeAndroidAdsNative();
    const logger = createLogger();
    native.on('getStatus', () => statusResponse);
    const adapter = createAdapter(native, { logger });
    await adapter.initialize(true);
    expect(adapter.status).toBe('failed');
    expect(adapter.lastErrorCode).toBe(expectedCode);
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
    expect(logger.messages).toEqual(['[android-ads] Android ads status check failed']);
  });

  it.each([
    ['adsInitialized false', okStatus({ adsInitialized: false }), 'not_initialized'],
    ['consentGranted false', okStatus({ consentGranted: false }), 'consent_required'],
    ['unknown status', okStatus({ status: 'weird' }), 'invalid_response'],
    ['malformed busy flag', okStatus({ rewardedBusy: 'no' as unknown as boolean }), 'invalid_response'],
    [
      'malformed bannerLoading flag',
      okStatus({ bannerLoading: undefined as unknown as boolean }),
      'invalid_response',
    ],
    ['null response', null, 'invalid_response'],
    [
      'missing tracker fields',
      { status: 'ok', adsInitialized: true, consentGranted: true },
      'invalid_response',
    ],
  ] as const)('fails initialization on getStatus %s', async (_label, statusResponse, expectedCode) => {
    const native = new FakeAndroidAdsNative();
    const logger = createLogger();
    native.on('getStatus', () => statusResponse);
    const adapter = createAdapter(native, { logger });
    await adapter.initialize(true);
    expect(adapter.status).toBe('failed');
    expect(adapter.lastErrorCode).toBe(expectedCode);
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
    expect(logger.messages.length).toBe(1);
  });

  it.each([
    ['ads_init_failed', 'sdk_error'],
    ['ads_consent_failed', 'sdk_error'],
    ['destroyed', 'disposed'],
    ['no_activity', 'native_unavailable'],
    ['initialization_in_progress', 'busy'],
    ['UNIMPLEMENTED', 'native_unavailable'],
    ['unexpected_native_code', 'native_error'],
  ] as const)('maps native initialize rejection %s to failed/%s', async (nativeCode, expectedCode) => {
    const native = new FakeAndroidAdsNative();
    const logger = createLogger();
    native.on('initialize', () => rejectWith(nativeError(nativeCode)));
    const adapter = createAdapter(native, { logger });
    await expect(adapter.initialize(true)).resolves.toBeUndefined();
    expect(adapter.status).toBe('failed');
    expect(adapter.lastErrorCode).toBe(expectedCode);
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
    expect(native.count('getStatus')).toBe(0);
    expect(logger.messages).toEqual(['[android-ads] Android ads initialization failed']);
    expect(logger.messages.join(' ')).not.toContain(SENSITIVE);
    await expect(adapter.showRewarded('req-after-fail')).resolves.toEqual({
      requestId: 'req-after-fail',
      status: 'unavailable',
      errorCode: expectedCode,
    });
  });

  it('handles synchronous native.initialize throw and non-Error rejection without leaking raw text', async () => {
    const syncNative = new FakeAndroidAdsNative();
    const syncLogger = createLogger();
    syncNative.on('initialize', () => {
      throw new Error(SENSITIVE);
    });
    const syncAdapter = createAdapter(syncNative, { logger: syncLogger });
    await syncAdapter.initialize(true);
    expect(syncAdapter.status).toBe('failed');
    expect(syncAdapter.lastErrorCode).toBe('native_error');
    expect(syncLogger.messages).toEqual(['[android-ads] Android ads initialization failed']);
    expect(syncLogger.messages.join(' ')).not.toContain(SENSITIVE);

    const plainNative = new FakeAndroidAdsNative();
    plainNative.on('initialize', () => rejectWith(SENSITIVE));
    const plainAdapter = createAdapter(plainNative, { logger: createLogger() });
    await plainAdapter.initialize(true);
    expect(plainAdapter.status).toBe('failed');
    expect(plainAdapter.lastErrorCode).toBe('native_error');
  });

  it('fails getStatus rejections safely and allows a retry to become ready', async () => {
    const native = new FakeAndroidAdsNative();
    const logger = createLogger();
    let statusCalls = 0;
    native.on('getStatus', () => {
      statusCalls += 1;
      return statusCalls === 1 ? rejectWith(nativeError('no_activity')) : okStatus();
    });
    const adapter = createAdapter(native, { logger });
    await adapter.initialize(true);
    expect(adapter.status).toBe('failed');
    expect(adapter.lastErrorCode).toBe('native_unavailable');
    expect(logger.messages).toEqual(['[android-ads] Android ads status check failed']);
    await adapter.initialize(true);
    expect(adapter.status).toBe('ready');
    expect(adapter.lastErrorCode).toBeNull();
    expect(native.count('initialize')).toBe(2);
    expect(native.count('getStatus')).toBe(2);
  });

  it('times out native.initialize, ignores a late resolution and permits a retry', async () => {
    vi.useFakeTimers();
    const native = new FakeAndroidAdsNative();
    const logger = createLogger();
    const firstAttempt = deferred<unknown>();
    let attempts = 0;
    native.on('initialize', () => {
      attempts += 1;
      return attempts === 1 ? firstAttempt.promise : initialized();
    });
    const adapter = createAdapter(native, { logger, initTimeoutMs: 1_000 });
    const pendingInit = adapter.initialize(true);
    await flushMicrotasks();
    expect(adapter.status).toBe('initializing');
    expect(native.count('initialize')).toBe(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(adapter.status).toBe('initializing');
    await vi.advanceTimersByTimeAsync(1);
    await pendingInit;
    expect(adapter.status).toBe('failed');
    expect(adapter.lastErrorCode).toBe('timeout');
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
    expect(logger.messages).toEqual(['[android-ads] Android ads initialization timed out']);
    expect(vi.getTimerCount()).toBe(0);

    firstAttempt.resolve(initialized());
    await flushMicrotasks();
    expect(adapter.status).toBe('failed');
    expect(native.count('getStatus')).toBe(0);

    await adapter.initialize(true);
    expect(adapter.status).toBe('ready');
    expect(adapter.lastErrorCode).toBeNull();
    expect(native.count('initialize')).toBe(2);
    expect(native.count('getStatus')).toBe(1);
  });

  it('times out getStatus, ignores a late status response and permits a retry', async () => {
    vi.useFakeTimers();
    const native = new FakeAndroidAdsNative();
    const logger = createLogger();
    const firstStatus = deferred<unknown>();
    let statusCalls = 0;
    native.on('getStatus', () => {
      statusCalls += 1;
      return statusCalls === 1 ? firstStatus.promise : okStatus();
    });
    const adapter = createAdapter(native, { logger, initTimeoutMs: 500 });
    const pendingInit = adapter.initialize(true);
    await flushMicrotasks();
    expect(adapter.status).toBe('initializing');
    await vi.advanceTimersByTimeAsync(500);
    await pendingInit;
    expect(adapter.status).toBe('failed');
    expect(adapter.lastErrorCode).toBe('timeout');
    expect(logger.messages).toEqual(['[android-ads] Android ads status check timed out']);
    firstStatus.resolve(okStatus());
    await flushMicrotasks();
    expect(adapter.status).toBe('failed');
    await adapter.initialize(true);
    expect(adapter.status).toBe('ready');
    expect(native.count('getStatus')).toBe(2);
  });

  it('dispose during initialize cancels the wait, clears timers and blocks later initialization', async () => {
    vi.useFakeTimers();
    const native = new FakeAndroidAdsNative();
    const pendingInit = deferred<unknown>();
    native.on('initialize', () => pendingInit.promise);
    const adapter = createAdapter(native);
    const initPromise = adapter.initialize(true);
    await flushMicrotasks();
    expect(adapter.status).toBe('initializing');
    adapter.dispose();
    await expect(initPromise).resolves.toBeUndefined();
    expect(adapter.status).toBe('unavailable');
    expect(adapter.lastErrorCode).toBe('disposed');
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
    expect(vi.getTimerCount()).toBe(0);
    pendingInit.resolve(initialized());
    await flushMicrotasks();
    expect(adapter.status).toBe('unavailable');
    await adapter.initialize(true);
    expect(native.count('initialize')).toBe(1);
    expect(native.count('getStatus')).toBe(0);
  });

  it('ignores throwing loggers during failed initialization', async () => {
    const native = new FakeAndroidAdsNative();
    native.on('initialize', () => rejectWith(nativeError('ads_init_failed')));
    const adapter = createAdapter(native, {
      logger: {
        warn: () => {
          throw new Error(SENSITIVE);
        },
      },
    });
    await expect(adapter.initialize(true)).resolves.toBeUndefined();
    expect(adapter.status).toBe('failed');
    expect(adapter.lastErrorCode).toBe('sdk_error');
  });
});

describe('AndroidAdsAdapter rewarded outcomes', () => {
  it('returns completed only for native completed===true and sends only the configured ad unit id', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    await expect(adapter.showRewarded('req-rewarded-ok')).resolves.toEqual({
      requestId: 'req-rewarded-ok',
      status: 'completed',
    });
    expect(native.lastOptions('showRewarded')).toEqual({ adUnitId: UNITS.rewarded });
    const outcome = await adapter.showRewarded('req-rewarded-ok-2');
    expect(JSON.stringify(outcome)).not.toContain('crystals');
    expect(JSON.stringify(outcome)).not.toContain('rewardAmount');
    expect(native.count('showRewarded')).toBe(2);
  });

  it.each([
    [
      'completed false, dismissed true',
      { completed: false, dismissed: true, rewardType: '', rewardAmount: 0 },
    ],
    ['string completed', { completed: 'true', dismissed: true }],
    ['numeric completed', { completed: 1, dismissed: true }],
    ['only dismissed true', { dismissed: true }],
  ])('never grants a reward for %s', async (_label, response) => {
    const native = new FakeAndroidAdsNative();
    native.on('showRewarded', () => response);
    const adapter = await readyAdapter(native);
    await expect(adapter.showRewarded('req-not-granted')).resolves.toEqual({
      requestId: 'req-not-granted',
      status: 'dismissed',
    });
    expect(native.count('showRewarded')).toBe(1);
  });

  it('maps malformed and throwing rewarded responses to failed/invalid_response', async () => {
    const throwing = {};
    Object.defineProperty(throwing, 'completed', {
      enumerable: true,
      get() {
        throw new Error(SENSITIVE);
      },
    });
    const malformed: unknown[] = [
      null,
      [],
      'completed',
      42,
      {},
      { completed: false, dismissed: false },
      { completed: false },
      { completed: 'yes', dismissed: 'yes' },
      { completed: 'yes' },
      throwing,
    ];
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    for (const [index, value] of malformed.entries()) {
      native.on('showRewarded', () => value);
      const requestId = `req-malformed-${index}`;
      const outcome = await adapter.showRewarded(requestId);
      expect(outcome).toEqual({ requestId, status: 'failed', errorCode: 'invalid_response' });
      expect(JSON.stringify(outcome)).not.toContain(SENSITIVE);
    }
    expect(native.count('showRewarded')).toBe(malformed.length);
    expect(adapter.status).toBe('ready');
  });

  it.each([
    ['rewarded_load_failed', 'failed', 'sdk_error', 'ready'],
    ['rewarded_show_failed', 'failed', 'sdk_error', 'ready'],
    ['busy', 'failed', 'busy', 'ready'],
    ['no_activity', 'unavailable', 'native_unavailable', 'ready'],
    ['mystery_code', 'failed', 'native_error', 'ready'],
    ['not_initialized', 'unavailable', 'not_initialized', 'failed'],
    ['consent_required', 'unavailable', 'consent_required', 'failed'],
    ['destroyed', 'failed', 'disposed', 'failed'],
  ] as const)(
    'maps rewarded rejection %s to %s/%s and adapter phase %s',
    async (nativeCode, expectedStatus, expectedCode, expectedPhase) => {
      const native = new FakeAndroidAdsNative();
      native.on('showRewarded', () => rejectWith(nativeError(nativeCode)));
      const adapter = await readyAdapter(native);
      const outcome = await adapter.showRewarded('req-rejected');
      expect(outcome).toEqual({ requestId: 'req-rejected', status: expectedStatus, errorCode: expectedCode });
      expect(JSON.stringify(outcome)).not.toContain(SENSITIVE);
      expect(adapter.status).toBe(expectedPhase);
      if (expectedPhase === 'failed') {
        expect(adapter.lastErrorCode).toBe(expectedCode);
        expect(adapter.capabilities()).toEqual(ALL_FALSE);
      } else {
        expect(adapter.lastErrorCode).toBeNull();
      }
    },
  );

  it('maps plain non-Error rejections and synchronous throws to failed/native_error', async () => {
    const plainNative = new FakeAndroidAdsNative();
    plainNative.on('showRewarded', () => rejectWith({ message: SENSITIVE }));
    const plainAdapter = await readyAdapter(plainNative);
    const plainOutcome = await plainAdapter.showRewarded('req-plain');
    expect(plainOutcome).toEqual({ requestId: 'req-plain', status: 'failed', errorCode: 'native_error' });
    expect(JSON.stringify(plainOutcome)).not.toContain(SENSITIVE);
    expect(plainAdapter.status).toBe('ready');

    const syncNative = new FakeAndroidAdsNative();
    syncNative.on('showRewarded', () => {
      throw new Error(SENSITIVE);
    });
    const syncAdapter = await readyAdapter(syncNative);
    const syncOutcome = await syncAdapter.showRewarded('req-sync');
    expect(syncOutcome).toEqual({ requestId: 'req-sync', status: 'failed', errorCode: 'native_error' });
    expect(syncAdapter.status).toBe('ready');
    syncNative.on('showRewarded', DEFAULT_HANDLERS['showRewarded']);
    await expect(syncAdapter.showRewarded('req-sync-next')).resolves.toEqual({
      requestId: 'req-sync-next',
      status: 'completed',
    });
  });

  it('times out rewarded after the default 120s and ignores the late completed resolution', async () => {
    vi.useFakeTimers();
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    const pending = deferred<unknown>();
    native.on('showRewarded', () => pending.promise);
    const outcomePromise = adapter.showRewarded('req-timeout');
    await flushMicrotasks();
    expect(await isPending(outcomePromise)).toBe(true);
    await vi.advanceTimersByTimeAsync(119_999);
    expect(await isPending(outcomePromise)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await expect(outcomePromise).resolves.toEqual({
      requestId: 'req-timeout',
      status: 'failed',
      errorCode: 'timeout',
    });
    expect(vi.getTimerCount()).toBe(0);
    pending.resolve({ completed: true, dismissed: true, rewardType: 'crystals', rewardAmount: 10 });
    await flushMicrotasks();
    expect(adapter.status).toBe('ready');
    expect(native.count('showRewarded')).toBe(1);

    native.on('showRewarded', () => ({ completed: false, dismissed: true }));
    await expect(adapter.showRewarded('req-after-timeout')).resolves.toEqual({
      requestId: 'req-after-timeout',
      status: 'dismissed',
    });
    expect(native.count('showRewarded')).toBe(2);
  });

  it('ignores a late native rejection after timeout without unhandled rejection or state change', async () => {
    vi.useFakeTimers();
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    const pending = deferred<unknown>();
    native.on('showRewarded', () => pending.promise);
    const outcomePromise = adapter.showRewarded('req-late-reject');
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(outcomePromise).resolves.toEqual({
      requestId: 'req-late-reject',
      status: 'failed',
      errorCode: 'timeout',
    });
    pending.reject(nativeError('destroyed'));
    await flushMicrotasks();
    expect(adapter.status).toBe('ready');
    expect(adapter.lastErrorCode).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('honours a custom timeoutMs', async () => {
    vi.useFakeTimers();
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native, { timeoutMs: 25 });
    const pending = deferred<unknown>();
    native.on('showRewarded', () => pending.promise);
    const outcomePromise = adapter.showRewarded('req-custom-timeout');
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(24);
    expect(await isPending(outcomePromise)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await expect(outcomePromise).resolves.toEqual({
      requestId: 'req-custom-timeout',
      status: 'failed',
      errorCode: 'timeout',
    });
  });

  it('enforces single-use request ids shared by rewarded/interstitial even after failures', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    await expect(adapter.showRewarded('req-once')).resolves.toEqual({
      requestId: 'req-once',
      status: 'completed',
    });
    await expect(adapter.showRewarded('req-once')).resolves.toEqual({
      requestId: 'req-once',
      status: 'failed',
      errorCode: 'duplicate_request',
    });
    await expect(adapter.showInterstitial('req-once')).resolves.toEqual({
      requestId: 'req-once',
      status: 'failed',
      errorCode: 'duplicate_request',
    });
    expect(native.count('showRewarded')).toBe(1);
    expect(native.count('showInterstitial')).toBe(0);

    native.on('showRewarded', () => rejectWith(nativeError('rewarded_load_failed')));
    await expect(adapter.showRewarded('req-failed-once')).resolves.toEqual({
      requestId: 'req-failed-once',
      status: 'failed',
      errorCode: 'sdk_error',
    });
    await expect(adapter.showRewarded('req-failed-once')).resolves.toEqual({
      requestId: 'req-failed-once',
      status: 'failed',
      errorCode: 'duplicate_request',
    });
    expect(native.count('showRewarded')).toBe(2);
  });

  it('rejects invalid request ids before native and does not consume the id', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    const invalid: unknown[] = [
      '',
      '   ',
      'x'.repeat(161),
      'bad\u0000id',
      'bad\nid',
      'bad\u007fid',
      42,
      null,
      undefined,
    ];
    for (const value of invalid) {
      await expect(adapter.showRewarded(value as string)).resolves.toEqual({
        requestId: value,
        status: 'failed',
        errorCode: 'invalid_request',
      });
      await expect(adapter.showInterstitial(value as string)).resolves.toEqual({
        requestId: value,
        status: 'failed',
        errorCode: 'invalid_request',
      });
    }
    expect(native.count('showRewarded')).toBe(0);
    expect(native.count('showInterstitial')).toBe(0);
    expect(native.calls.map((call) => call.method)).toEqual(['initialize', 'getStatus']);
    await expect(adapter.showRewarded('x'.repeat(160))).resolves.toEqual({
      requestId: 'x'.repeat(160),
      status: 'completed',
    });
  });

  it('reports busy for concurrent fullscreen requests without consuming their ids', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    const first = deferred<unknown>();
    native.on('showRewarded', () => first.promise);
    const rewarded = adapter.showRewarded('req-first');
    const secondRewarded = adapter.showRewarded('req-second');
    const interstitial = adapter.showInterstitial('req-third');
    const sameIdAgain = adapter.showRewarded('req-first');
    await expect(secondRewarded).resolves.toEqual({
      requestId: 'req-second',
      status: 'failed',
      errorCode: 'busy',
    });
    await expect(interstitial).resolves.toEqual({
      requestId: 'req-third',
      status: 'failed',
      errorCode: 'busy',
    });
    await expect(sameIdAgain).resolves.toEqual({
      requestId: 'req-first',
      status: 'failed',
      errorCode: 'busy',
    });
    expect(native.count('showRewarded')).toBe(1);
    expect(native.count('showInterstitial')).toBe(0);
    first.resolve({ completed: true, dismissed: true });
    await expect(rewarded).resolves.toEqual({ requestId: 'req-first', status: 'completed' });
    await expect(adapter.showInterstitial('req-third')).resolves.toEqual({
      requestId: 'req-third',
      status: 'completed',
    });
    await expect(adapter.showRewarded('req-second')).resolves.toEqual({
      requestId: 'req-second',
      status: 'completed',
    });
    expect(native.count('showInterstitial')).toBe(1);
    expect(native.count('showRewarded')).toBe(2);
  });

  it('dispose settles a pending rewarded request as failed/disposed and ignores late success', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    const pending = deferred<unknown>();
    native.on('showRewarded', () => pending.promise);
    const outcomePromise = adapter.showRewarded('req-dispose');
    await flushMicrotasks();
    adapter.dispose();
    adapter.dispose();
    await expect(outcomePromise).resolves.toEqual({
      requestId: 'req-dispose',
      status: 'failed',
      errorCode: 'disposed',
    });
    expect(adapter.status).toBe('unavailable');
    expect(adapter.lastErrorCode).toBe('disposed');
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
    pending.resolve({ completed: true, dismissed: true });
    await flushMicrotasks();
    expect(adapter.status).toBe('unavailable');
    await expect(adapter.showRewarded('req-after-dispose')).resolves.toEqual({
      requestId: 'req-after-dispose',
      status: 'unavailable',
      errorCode: 'disposed',
    });
    await expect(adapter.showInterstitial('int-after-dispose')).resolves.toEqual({
      requestId: 'int-after-dispose',
      status: 'unavailable',
      errorCode: 'disposed',
    });
    await expect(adapter.showBanner('hangar')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'disposed',
    });
    await adapter.hideBanner();
    await adapter.initialize(true);
    expect(native.count('showRewarded')).toBe(1);
    expect(native.count('showInterstitial')).toBe(0);
    expect(native.count('showBanner')).toBe(0);
    expect(native.count('initialize')).toBe(1);
    expect(native.count('hideBanner')).toBe(0);
  });
});

describe('AndroidAdsAdapter interstitial outcomes', () => {
  it('returns completed for native {shown:true,dismissed:true} with the interstitial ad unit id', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    await expect(adapter.showInterstitial('int-ok')).resolves.toEqual({
      requestId: 'int-ok',
      status: 'completed',
    });
    expect(native.lastOptions('showInterstitial')).toEqual({ adUnitId: UNITS.interstitial });
    expect(native.count('showRewarded')).toBe(0);
  });

  it('maps closed-without-shown confirmation to dismissed and never to completed', async () => {
    const native = new FakeAndroidAdsNative();
    native.on('showInterstitial', () => ({ shown: false, dismissed: true }));
    const adapter = await readyAdapter(native);
    await expect(adapter.showInterstitial('int-closed')).resolves.toEqual({
      requestId: 'int-closed',
      status: 'dismissed',
    });
    native.on('showInterstitial', () => ({ shown: 'true', dismissed: true }));
    await expect(adapter.showInterstitial('int-string-shown')).resolves.toEqual({
      requestId: 'int-string-shown',
      status: 'dismissed',
    });
  });

  it('maps malformed interstitial responses to failed/invalid_response', async () => {
    const malformed: unknown[] = [
      null,
      [],
      'shown',
      {},
      { shown: true },
      { shown: true, dismissed: false },
      { shown: false, dismissed: false },
      { shown: 'true', dismissed: 'true' },
    ];
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    for (const [index, value] of malformed.entries()) {
      native.on('showInterstitial', () => value);
      const requestId = `int-malformed-${index}`;
      await expect(adapter.showInterstitial(requestId)).resolves.toEqual({
        requestId,
        status: 'failed',
        errorCode: 'invalid_response',
      });
    }
    expect(native.count('showInterstitial')).toBe(malformed.length);
    expect(adapter.status).toBe('ready');
  });

  it.each([
    ['interstitial_load_failed', 'failed', 'sdk_error', 'ready'],
    ['interstitial_show_failed', 'failed', 'sdk_error', 'ready'],
    ['busy', 'failed', 'busy', 'ready'],
    ['mystery_code', 'failed', 'native_error', 'ready'],
    ['not_initialized', 'unavailable', 'not_initialized', 'failed'],
    ['destroyed', 'failed', 'disposed', 'failed'],
  ] as const)(
    'maps interstitial rejection %s to %s/%s and adapter phase %s',
    async (nativeCode, expectedStatus, expectedCode, expectedPhase) => {
      const native = new FakeAndroidAdsNative();
      native.on('showInterstitial', () => rejectWith(nativeError(nativeCode)));
      const adapter = await readyAdapter(native);
      const outcome = await adapter.showInterstitial('int-rejected');
      expect(outcome).toEqual({
        requestId: 'int-rejected',
        status: expectedStatus,
        errorCode: expectedCode,
      });
      expect(JSON.stringify(outcome)).not.toContain(SENSITIVE);
      expect(adapter.status).toBe(expectedPhase);
    },
  );

  it('times out an interstitial after timeoutMs and ignores a late completed resolution', async () => {
    vi.useFakeTimers();
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native, { timeoutMs: 50 });
    const pending = deferred<unknown>();
    native.on('showInterstitial', () => pending.promise);
    const outcomePromise = adapter.showInterstitial('int-timeout');
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(49);
    expect(await isPending(outcomePromise)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await expect(outcomePromise).resolves.toEqual({
      requestId: 'int-timeout',
      status: 'failed',
      errorCode: 'timeout',
    });
    pending.resolve({ shown: true, dismissed: true });
    await flushMicrotasks();
    expect(adapter.status).toBe('ready');
    expect(vi.getTimerCount()).toBe(0);
    native.on('showInterstitial', () => ({ shown: true, dismissed: true }));
    await expect(adapter.showInterstitial('int-next')).resolves.toEqual({
      requestId: 'int-next',
      status: 'completed',
    });
  });

  it('dispose settles a pending interstitial as failed/disposed and ignores late close', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    const pending = deferred<unknown>();
    native.on('showInterstitial', () => pending.promise);
    const outcomePromise = adapter.showInterstitial('int-dispose');
    await flushMicrotasks();
    adapter.dispose();
    await expect(outcomePromise).resolves.toEqual({
      requestId: 'int-dispose',
      status: 'failed',
      errorCode: 'disposed',
    });
    pending.resolve({ shown: true, dismissed: true });
    await flushMicrotasks();
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
  });
});

describe('AndroidAdsAdapter banner outcomes', () => {
  it('shows the configured banner at bottom by default, maps loaded:true to shown and does not forward placement', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    await expect(adapter.showBanner('hangar-top-slot')).resolves.toEqual({ status: 'shown' });
    expect(native.lastOptions('showBanner')).toEqual({ adUnitId: UNITS.banner, position: 'bottom' });
    expect(JSON.stringify(native.lastOptions('showBanner'))).not.toContain('hangar-top-slot');
  });

  it('resolves top/bottom from bannerPosition and per-placement overrides safely', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native, {
      bannerPosition: 'top',
      bannerPlacementPositions: {
        hangar: 'bottom',
        'shop:bottom': 'bottom',
        'shop:top': 'top',
      },
    });
    await expect(adapter.showBanner('unknown')).resolves.toEqual({ status: 'shown' });
    expect(native.lastOptions('showBanner')).toEqual({ adUnitId: UNITS.banner, position: 'top' });
    await adapter.hideBanner();
    await expect(adapter.showBanner('hangar')).resolves.toEqual({ status: 'shown' });
    expect(native.lastOptions('showBanner')).toEqual({ adUnitId: UNITS.banner, position: 'bottom' });
    await adapter.hideBanner();
    await expect(adapter.showBanner('shop:top')).resolves.toEqual({ status: 'shown' });
    expect(native.lastOptions('showBanner')).toEqual({ adUnitId: UNITS.banner, position: 'top' });
    await adapter.hideBanner();
    // Inherited Object.prototype keys are never treated as placement configuration.
    await expect(adapter.showBanner('constructor')).resolves.toEqual({ status: 'shown' });
    expect(native.lastOptions('showBanner')).toEqual({ adUnitId: UNITS.banner, position: 'top' });

    const fallbackNative = new FakeAndroidAdsNative();
    const fallback = await readyAdapter(fallbackNative, {
      bannerPosition: 'middle' as unknown as AndroidBannerPosition,
    });
    await expect(fallback.showBanner('hangar')).resolves.toEqual({ status: 'shown' });
    expect(fallbackNative.lastOptions('showBanner')).toEqual({
      adUnitId: UNITS.banner,
      position: 'bottom',
    });
  });

  it('rejects invalid bannerPlacementPositions configuration', () => {
    const native = new FakeAndroidAdsNative();
    expect(
      () =>
        new AndroidAdsAdapter({
          native,
          adUnitIds: UNITS,
          bannerPlacementPositions: { hangar: 'center' as unknown as AndroidBannerPosition },
        }),
    ).toThrow(TypeError);
    expect(
      () =>
        new AndroidAdsAdapter({
          native,
          adUnitIds: UNITS,
          bannerPlacementPositions: 'top' as unknown as Record<string, AndroidBannerPosition>,
        }),
    ).toThrow(TypeError);
    expect(native.calls).toEqual([]);
  });

  it('is idempotently shown while visible without another native call, and busy while a show is pending', async () => {
    const native = new FakeAndroidAdsNative();
    const pending = deferred<unknown>();
    native.on('showBanner', () => pending.promise);
    const adapter = await readyAdapter(native);
    const first = adapter.showBanner('hangar');
    const second = adapter.showBanner('hangar');
    await expect(second).resolves.toEqual({ status: 'failed', errorCode: 'busy' });
    expect(native.count('showBanner')).toBe(1);
    pending.resolve({ loaded: true, position: 'bottom' });
    await expect(first).resolves.toEqual({ status: 'shown' });
    await expect(adapter.showBanner('other-placement')).resolves.toEqual({ status: 'shown' });
    expect(native.count('showBanner')).toBe(1);
  });

  it('maps loaded:false to failed/sdk_error and malformed loaded/position replies to failed/invalid_response', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    native.on('showBanner', () => ({ loaded: false, position: 'bottom' }));
    await expect(adapter.showBanner('hangar')).resolves.toEqual({
      status: 'failed',
      errorCode: 'sdk_error',
    });
    const malformed: unknown[] = [
      null,
      [],
      'loaded',
      {},
      { loaded: true },
      { loaded: true, position: 'middle' },
      { loaded: true, position: 1 },
      { loaded: 'true', position: 'bottom' },
      { loaded: 'yes', position: 'top' },
      { position: 'bottom' },
    ];
    for (const value of malformed) {
      native.on('showBanner', () => value);
      await expect(adapter.showBanner('hangar')).resolves.toEqual({
        status: 'failed',
        errorCode: 'invalid_response',
      });
      await adapter.hideBanner();
    }
    expect(adapter.status).toBe('ready');
  });

  it.each([
    ['banner_load_failed', 'failed', 'sdk_error', 'ready'],
    ['banner_create_failed', 'failed', 'sdk_error', 'ready'],
    ['banner_cancelled', 'failed', 'sdk_error', 'ready'],
    ['busy', 'failed', 'busy', 'ready'],
    ['no_content_view', 'unavailable', 'native_unavailable', 'ready'],
    ['no_activity', 'unavailable', 'native_unavailable', 'ready'],
    ['mystery_code', 'failed', 'native_error', 'ready'],
    ['not_initialized', 'unavailable', 'not_initialized', 'failed'],
    ['consent_required', 'unavailable', 'consent_required', 'failed'],
    ['destroyed', 'failed', 'disposed', 'failed'],
  ] as const)(
    'maps banner rejection %s to %s/%s and adapter phase %s',
    async (nativeCode, expectedStatus, expectedCode, expectedPhase) => {
      const native = new FakeAndroidAdsNative();
      native.on('showBanner', () => rejectWith(nativeError(nativeCode)));
      const adapter = await readyAdapter(native);
      const outcome = await adapter.showBanner('hangar');
      expect(outcome).toEqual({ status: expectedStatus, errorCode: expectedCode });
      expect(JSON.stringify(outcome)).not.toContain(SENSITIVE);
      expect(adapter.status).toBe(expectedPhase);
      if (expectedPhase === 'failed') {
        expect(adapter.lastErrorCode).toBe(expectedCode);
        expect(adapter.capabilities()).toEqual(ALL_FALSE);
      }
    },
  );

  it('maps a synchronous showBanner throw to failed/native_error and keeps the adapter usable', async () => {
    const native = new FakeAndroidAdsNative();
    native.on('showBanner', () => {
      throw new Error(SENSITIVE);
    });
    const adapter = await readyAdapter(native);
    await expect(adapter.showBanner('hangar')).resolves.toEqual({
      status: 'failed',
      errorCode: 'native_error',
    });
    expect(adapter.status).toBe('ready');
    native.on('showBanner', DEFAULT_HANDLERS['showBanner']);
    await expect(adapter.showBanner('hangar')).resolves.toEqual({ status: 'shown' });
  });

  it('times out banner show, ignores a late loaded resolution and allows a later show', async () => {
    vi.useFakeTimers();
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native, { bannerTimeoutMs: 1_000 });
    const pending = deferred<unknown>();
    native.on('showBanner', () => pending.promise);
    const showPromise = adapter.showBanner('hangar');
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(999);
    expect(await isPending(showPromise)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await expect(showPromise).resolves.toEqual({ status: 'failed', errorCode: 'timeout' });
    expect(vi.getTimerCount()).toBe(0);
    pending.resolve({ loaded: true, position: 'bottom' });
    await flushMicrotasks();
    // Late loaded reply must not flip the local visible flag to shown.
    await expect(adapter.showBanner('hangar')).resolves.toEqual({ status: 'shown' });
    expect(native.count('showBanner')).toBe(2);
  });

  it('hideBanner calls native.hideBanner idempotently for callers and restores show after hide', async () => {
    const native = new FakeAndroidAdsNative();
    const logger = createLogger();
    const adapter = await readyAdapter(native, { logger });
    await expect(adapter.showBanner('hangar')).resolves.toEqual({ status: 'shown' });
    native.on('hideBanner', () => ({ hidden: true }));
    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(native.count('hideBanner')).toBe(1);
    native.on('hideBanner', () => ({ hidden: false }));
    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(native.count('hideBanner')).toBe(2);
    expect(logger.messages).toEqual([]);
    await expect(adapter.showBanner('hangar')).resolves.toEqual({ status: 'shown' });
    expect(native.count('showBanner')).toBe(2);
  });

  it('hideBanner swallows native rejection and sync throw with fixed token-free warnings', async () => {
    const rejectNative = new FakeAndroidAdsNative();
    const rejectLogger = createLogger();
    rejectNative.on('hideBanner', () => rejectWith(nativeError('banner_load_failed')));
    const rejectAdapter = await readyAdapter(rejectNative, { logger: rejectLogger });
    await expect(rejectAdapter.hideBanner()).resolves.toBeUndefined();
    expect(rejectLogger.messages).toEqual(['[android-ads] banner hide failed']);
    expect(rejectLogger.messages.join(' ')).not.toContain(SENSITIVE);

    const throwNative = new FakeAndroidAdsNative();
    const throwLogger = createLogger();
    throwNative.on('hideBanner', () => {
      throw new Error(SENSITIVE);
    });
    const throwAdapter = await readyAdapter(throwNative, { logger: throwLogger });
    await expect(throwAdapter.hideBanner()).resolves.toBeUndefined();
    expect(throwLogger.messages).toEqual(['[android-ads] banner hide failed']);
    expect(throwLogger.messages.join(' ')).not.toContain(SENSITIVE);

    const malformedNative = new FakeAndroidAdsNative();
    const malformedLogger = createLogger();
    malformedNative.on('hideBanner', () => ({ hidden: 'yes' }));
    const malformedAdapter = await readyAdapter(malformedNative, { logger: malformedLogger });
    await expect(malformedAdapter.hideBanner()).resolves.toBeUndefined();
    expect(malformedLogger.messages).toEqual(['[android-ads] banner hide not confirmed']);
  });

  it('hideBanner warns on timeout and never rejects even if the logger throws', async () => {
    vi.useFakeTimers();
    const native = new FakeAndroidAdsNative();
    const logger = createLogger();
    const pending = deferred<unknown>();
    native.on('hideBanner', () => pending.promise);
    const adapter = await readyAdapter(native, { logger, bannerTimeoutMs: 100 });
    const hidePromise = adapter.hideBanner();
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(100);
    await expect(hidePromise).resolves.toBeUndefined();
    expect(logger.messages).toEqual(['[android-ads] banner hide timed out']);
    expect(vi.getTimerCount()).toBe(0);

    const throwingLoggerNative = new FakeAndroidAdsNative();
    throwingLoggerNative.on('hideBanner', () => rejectWith(nativeError('destroyed')));
    const throwingLoggerAdapter = await readyAdapter(throwingLoggerNative, {
      logger: {
        warn: () => {
          throw new Error(SENSITIVE);
        },
      },
    });
    await expect(throwingLoggerAdapter.hideBanner()).resolves.toBeUndefined();
  });

  it('hideBanner does not call native before initialize, when unsupported by config, or after dispose', async () => {
    const native = new FakeAndroidAdsNative();
    const logger = createLogger();
    const adapter = createAdapter(native, { adUnitIds: { rewarded: 'R-only' }, logger });
    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(native.calls).toEqual([]);
    await adapter.initialize(true);
    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(native.count('hideBanner')).toBe(0);
    expect(logger.messages).toEqual([]);
    adapter.dispose();
    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(native.count('hideBanner')).toBe(0);
  });

  it('hideBanner waits for a pending show before calling native.hideBanner', async () => {
    const native = new FakeAndroidAdsNative();
    const pendingShow = deferred<unknown>();
    native.on('showBanner', () => pendingShow.promise);
    const adapter = await readyAdapter(native);
    const showPromise = adapter.showBanner('hangar');
    const hidePromise = adapter.hideBanner();
    await flushMicrotasks();
    expect(native.count('hideBanner')).toBe(0);
    pendingShow.resolve({ loaded: true, position: 'bottom' });
    await expect(showPromise).resolves.toEqual({ status: 'shown' });
    await expect(hidePromise).resolves.toBeUndefined();
    expect(native.count('hideBanner')).toBe(1);
  });

  it('showBanner during an in-flight hide waits for hide to finish and then shows again', async () => {
    const native = new FakeAndroidAdsNative();
    const pendingHide = deferred<unknown>();
    native.on('hideBanner', () => pendingHide.promise);
    const adapter = await readyAdapter(native);
    await expect(adapter.showBanner('hangar')).resolves.toEqual({ status: 'shown' });
    const hidePromise = adapter.hideBanner();
    await flushMicrotasks();
    expect(native.count('hideBanner')).toBe(1);
    const reshown = adapter.showBanner('hangar');
    await flushMicrotasks();
    expect(native.count('showBanner')).toBe(1);
    expect(await isPending(reshown)).toBe(true);
    pendingHide.resolve({ hidden: true });
    await hidePromise;
    await expect(reshown).resolves.toEqual({ status: 'shown' });
    expect(native.count('showBanner')).toBe(2);
    expect(native.count('hideBanner')).toBe(1);
  });

  it('dispose settles a pending banner show as failed/disposed, hides best-effort and ignores late loaded', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    const pendingShow = deferred<unknown>();
    native.on('showBanner', () => pendingShow.promise);
    const showPromise = adapter.showBanner('hangar');
    await flushMicrotasks();
    adapter.dispose();
    await expect(showPromise).resolves.toEqual({ status: 'failed', errorCode: 'disposed' });
    expect(native.count('hideBanner')).toBe(1);
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual(ALL_FALSE);
    pendingShow.resolve({ loaded: true, position: 'bottom' });
    await flushMicrotasks();
    expect(adapter.status).toBe('unavailable');
    await expect(adapter.showBanner('hangar')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'disposed',
    });
    await adapter.hideBanner();
    expect(native.count('hideBanner')).toBe(1);
  });

  it('dispose hides a confirmed visible banner best-effort exactly once', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    await expect(adapter.showBanner('hangar')).resolves.toEqual({ status: 'shown' });
    expect(native.count('hideBanner')).toBe(0);
    adapter.dispose();
    await flushMicrotasks();
    expect(native.count('hideBanner')).toBe(1);
    adapter.dispose();
    await flushMicrotasks();
    expect(native.count('hideBanner')).toBe(1);
  });

  it('revoking consent during a pending banner show settles it unavailable and hides best-effort', async () => {
    const native = new FakeAndroidAdsNative();
    const adapter = await readyAdapter(native);
    const pendingShow = deferred<unknown>();
    native.on('showBanner', () => pendingShow.promise);
    const showPromise = adapter.showBanner('hangar');
    await flushMicrotasks();
    await adapter.initialize(false);
    await expect(showPromise).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'consent_required',
    });
    expect(native.count('hideBanner')).toBe(1);
    expect(native.count('initialize')).toBe(1);
    pendingShow.resolve({ loaded: true, position: 'bottom' });
    await flushMicrotasks();
    expect(adapter.status).toBe('unavailable');
    await expect(adapter.showBanner('hangar')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'consent_required',
    });
  });
});
