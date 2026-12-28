import { afterEach, describe, expect, it, vi } from 'vitest';
import { VkAdsAdapter } from './vk-ads-adapter';
import type { VkAdsAdapterOptions, VkAdsBridge } from './vk-ads-adapter';
import { isRecord } from './transport';

const SENSITIVE = 'RAW_SECRET_TOKEN_9f3a';
const BANNER_SHOWN = Object.freeze({
  result: true,
  banner_width: 320,
  banner_height: 50,
  banner_location: 'bottom',
  layout_type: 'resize',
  height_type: 'regular',
});

type VkMethod =
  'VKWebAppCheckNativeAds' | 'VKWebAppShowNativeAds' | 'VKWebAppShowBannerAd' | 'VKWebAppHideBannerAd';

interface RecordedCall {
  readonly method: VkMethod;
  readonly props: unknown;
}

type SendHandler = (method: VkMethod, props: unknown) => unknown;

const defaultHandler: SendHandler = (method, props) => {
  if (method === 'VKWebAppCheckNativeAds') {
    const format = isRecord(props) ? props.ad_format : undefined;
    return { result: format === 'reward' || format === 'interstitial' };
  }
  if (method === 'VKWebAppShowNativeAds') return { result: true };
  if (method === 'VKWebAppShowBannerAd') return BANNER_SHOWN;
  if (method === 'VKWebAppHideBannerAd') return BANNER_SHOWN;
  return undefined;
};

class FakeVkBridge implements VkAdsBridge {
  readonly calls: RecordedCall[] = [];
  handler: SendHandler;

  constructor(handler: SendHandler = defaultHandler) {
    this.handler = handler;
  }

  send(method: string, props?: unknown): Promise<unknown> {
    const typed = method as VkMethod;
    this.calls.push({ method: typed, props });
    return Promise.resolve(this.handler(typed, props));
  }

  callsTo(method: VkMethod): RecordedCall[] {
    return this.calls.filter((call) => call.method === method);
  }

  showCalls(): RecordedCall[] {
    return this.callsTo('VKWebAppShowNativeAds');
  }
}

function bridgeWith(overrides: Partial<Record<VkMethod, SendHandler>>): FakeVkBridge {
  return new FakeVkBridge((method, props) => {
    const override = overrides[method];
    return override === undefined ? defaultHandler(method, props) : override(method, props);
  });
}

function createAdapter(
  bridge: VkAdsBridge | null = new FakeVkBridge(),
  options: Omit<VkAdsAdapterOptions, 'bridge'> = {},
): VkAdsAdapter {
  return new VkAdsAdapter({ bridge, ...options });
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

function clientError(code: number): Record<string, unknown> {
  return {
    error_type: 'client_error',
    error_data: {
      error_code: code,
      error_reason: `User denied: ${SENSITIVE}`,
      error_description: `sensitive details ${SENSITIVE}`,
    },
    request_id: 7,
  };
}

function apiError(code: number): Record<string, unknown> {
  return {
    error_type: 'api_error',
    error_data: { error_code: code, error_msg: SENSITIVE, request_params: ['secret'] },
  };
}

function expectNoSensitive(outcome: unknown): void {
  expect(JSON.stringify(outcome)).not.toContain(SENSITIVE);
}

/** VK Bridge rejects with plain structured objects, not `Error` instances. */
function rejectWith(reason: unknown): Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(reason);
}

afterEach(() => {
  vi.useRealTimers();
});

describe('VkAdsAdapter initialization', () => {
  it('stays unavailable before initialize and never calls the SDK from a blocked request', async () => {
    const bridge = new FakeVkBridge();
    const adapter = createAdapter(bridge);

    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });

    await expect(adapter.showInterstitial('before-interstitial')).resolves.toEqual({
      requestId: 'before-interstitial',
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    await expect(adapter.showRewarded('before-reward')).resolves.toEqual({
      requestId: 'before-reward',
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    await expect(adapter.showBanner('menu')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(bridge.calls).toHaveLength(0);
  });

  it('checks both formats with exact payloads, becomes ready and never auto-shows', async () => {
    const bridge = new FakeVkBridge();
    const adapter = createAdapter(bridge);

    await adapter.initialize();
    expect(bridge.calls).toEqual([
      { method: 'VKWebAppCheckNativeAds', props: { ad_format: 'reward', use_waterfall: true } },
      { method: 'VKWebAppCheckNativeAds', props: { ad_format: 'interstitial' } },
    ]);
    expect(adapter.status).toBe('ready');
    expect(adapter.capabilities()).toEqual({ interstitial: true, rewarded: true, banner: true });
    expect(bridge.showCalls()).toHaveLength(0);
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toHaveLength(0);
    expect(bridge.callsTo('VKWebAppHideBannerAd')).toHaveLength(0);

    // Ready adapters are idempotent: no new checks, no shows.
    await expect(adapter.initialize()).resolves.toBeUndefined();
    expect(bridge.calls).toHaveLength(2);
  });

  it('sends use_waterfall:false for reward checks when configured and omits it for interstitial', async () => {
    const bridge = new FakeVkBridge();
    const adapter = createAdapter(bridge, { useWaterfall: false });

    await adapter.initialize();
    expect(bridge.calls).toEqual([
      { method: 'VKWebAppCheckNativeAds', props: { ad_format: 'reward', use_waterfall: false } },
      { method: 'VKWebAppCheckNativeAds', props: { ad_format: 'interstitial' } },
    ]);
  });

  it('reports rewarded-only capability and rejects interstitial without calling show', async () => {
    const bridge = bridgeWith({
      VKWebAppCheckNativeAds: (_method, props) => ({
        result: isRecord(props) && props.ad_format === 'reward',
      }),
    });
    const adapter = createAdapter(bridge);

    await adapter.initialize();
    expect(adapter.status).toBe('ready');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: true, banner: true });
    await expect(adapter.showInterstitial('no-interstitial')).resolves.toEqual({
      requestId: 'no-interstitial',
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    expect(bridge.showCalls()).toHaveLength(0);

    const pending = adapter.showRewarded('reward-ok');
    expect(bridge.showCalls()).toEqual([
      { method: 'VKWebAppShowNativeAds', props: { ad_format: 'reward', use_waterfall: true } },
    ]);
    await expect(pending).resolves.toEqual({ requestId: 'reward-ok', status: 'completed' });
  });

  it('reports interstitial-only capability and rejects rewarded without calling show', async () => {
    const bridge = bridgeWith({
      VKWebAppCheckNativeAds: (_method, props) => ({
        result: isRecord(props) && props.ad_format === 'interstitial',
      }),
    });
    const adapter = createAdapter(bridge);

    await adapter.initialize();
    expect(adapter.status).toBe('ready');
    expect(adapter.capabilities()).toEqual({ interstitial: true, rewarded: false, banner: true });
    await expect(adapter.showRewarded('no-reward')).resolves.toEqual({
      requestId: 'no-reward',
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    expect(bridge.showCalls()).toHaveLength(0);
    await expect(adapter.showInterstitial('inter-ok')).resolves.toEqual({
      requestId: 'inter-ok',
      status: 'completed',
    });
  });

  it('stays ready for banners when both native checks return false', async () => {
    const bridge = bridgeWith({ VKWebAppCheckNativeAds: () => ({ result: false }) });
    const adapter = createAdapter(bridge);

    await adapter.initialize();
    expect(adapter.status).toBe('ready');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: true });
    await expect(adapter.showRewarded('none')).resolves.toEqual({
      requestId: 'none',
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    await expect(adapter.showInterstitial('none-either')).resolves.toEqual({
      requestId: 'none-either',
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    expect(bridge.showCalls()).toHaveLength(0);
  });

  it('is unavailable when no native format is available and banners are disabled', async () => {
    const bridge = bridgeWith({ VKWebAppCheckNativeAds: () => ({ result: false }) });
    const adapter = createAdapter(bridge, { bannerEnabled: false });

    await adapter.initialize();
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    await expect(adapter.showRewarded('none')).resolves.toEqual({
      requestId: 'none',
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    await expect(adapter.showBanner('menu')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    expect(bridge.callsTo('VKWebAppShowNativeAds')).toHaveLength(0);
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toHaveLength(0);
  });

  it('turns one rejected check into a false capability while the other format stays available', async () => {
    const bridge = bridgeWith({
      VKWebAppCheckNativeAds: (_method, props) => {
        if (isRecord(props) && props.ad_format === 'reward') return rejectWith(clientError(20));
        return { result: true };
      },
    });
    const adapter = createAdapter(bridge);

    await expect(adapter.initialize()).resolves.toBeUndefined();
    expect(adapter.status).toBe('ready');
    expect(adapter.capabilities()).toEqual({ interstitial: true, rewarded: false, banner: true });
  });

  it('treats malformed check responses as errors and fails safely when both probes are unusable', async () => {
    const malformed: unknown[] = [undefined, null, {}, { result: 'true' }, { result: 1 }, []];
    for (const value of malformed) {
      const bridge = bridgeWith({ VKWebAppCheckNativeAds: () => value });
      const adapter = createAdapter(bridge);
      await expect(adapter.initialize()).resolves.toBeUndefined();
      expect(adapter.status).toBe('failed');
      expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
      await expect(adapter.showRewarded('after-malformed')).resolves.toEqual({
        requestId: 'after-malformed',
        status: 'unavailable',
        errorCode: 'sdk_error',
      });
      expect(bridge.showCalls()).toHaveLength(0);
    }
  });

  it('keeps a valid capability when the other check returns a malformed response', async () => {
    const bridge = bridgeWith({
      VKWebAppCheckNativeAds: (_method, props) =>
        isRecord(props) && props.ad_format === 'interstitial' ? { result: 'yes' } : { result: true },
    });
    const adapter = createAdapter(bridge);

    await adapter.initialize();
    expect(adapter.status).toBe('ready');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: true, banner: true });
  });

  it('never rejects initialize when both checks fail and logs only fixed warnings', async () => {
    const warnings: string[] = [];
    const bridge = bridgeWith({
      VKWebAppCheckNativeAds: () => rejectWith(clientError(1)),
    });
    const adapter = createAdapter(bridge, {
      logger: { warn: (message: string) => warnings.push(message) },
    });

    await expect(adapter.initialize()).resolves.toBeUndefined();
    expect(adapter.status).toBe('failed');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    expect(bridge.calls).toHaveLength(2);

    await expect(adapter.showRewarded('after-fail')).resolves.toEqual({
      requestId: 'after-fail',
      status: 'unavailable',
      errorCode: 'sdk_error',
    });
    await expect(adapter.showBanner('after-fail')).resolves.toEqual({
      status: 'failed',
      errorCode: 'sdk_error',
    });
    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(bridge.calls).toHaveLength(2);
    expect(warnings).toEqual(['[vk-ads] VK ads capability check failed']);
    expect(warnings.join(' ')).not.toContain(SENSITIVE);
  });

  it('fails safely with a missing or broken bridge and never throws from initialize', async () => {
    const warnings: string[] = [];
    const nullAdapter = createAdapter(null, {
      logger: { warn: (message: string) => warnings.push(message) },
    });
    await expect(nullAdapter.initialize()).resolves.toBeUndefined();
    expect(nullAdapter.status).toBe('failed');
    expect(nullAdapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    await expect(nullAdapter.showRewarded('no-bridge')).resolves.toEqual({
      requestId: 'no-bridge',
      status: 'unavailable',
      errorCode: 'sdk_error',
    });
    await expect(nullAdapter.showBanner('no-bridge')).resolves.toEqual({
      status: 'failed',
      errorCode: 'sdk_error',
    });

    const broken = { send: null } as unknown as VkAdsBridge;
    const brokenAdapter = createAdapter(broken);
    await expect(brokenAdapter.initialize()).resolves.toBeUndefined();
    expect(brokenAdapter.status).toBe('failed');
    expect(brokenAdapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    expect(warnings).toEqual(['[vk-ads] VK ads bridge is unavailable']);
  });

  it('reports initializing, shares one probe between concurrent callers and blocks shows meanwhile', async () => {
    const checks: Deferred<unknown>[] = [];
    const bridge = bridgeWith({
      VKWebAppCheckNativeAds: () => {
        const pending = deferred<unknown>();
        checks.push(pending);
        return pending.promise;
      },
    });
    const adapter = createAdapter(bridge);

    const first = adapter.initialize();
    const second = adapter.initialize();
    expect(first).toBe(second);
    expect(adapter.status).toBe('initializing');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    expect(bridge.calls).toHaveLength(2);

    await expect(adapter.showRewarded('during-init')).resolves.toEqual({
      requestId: 'during-init',
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    await expect(adapter.showBanner('during-init')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    expect(bridge.showCalls()).toHaveLength(0);

    checks[0]?.resolve({ result: true });
    checks[1]?.resolve({ result: true });
    await expect(first).resolves.toBeUndefined();
    await expect(second).resolves.toBeUndefined();
    expect(adapter.status).toBe('ready');
    expect(adapter.capabilities()).toEqual({ interstitial: true, rewarded: true, banner: true });
    expect(bridge.calls).toHaveLength(2);
  });

  it('bounds capability checks, ignores late check results and cleans up timers', async () => {
    vi.useFakeTimers();
    const checks: Deferred<unknown>[] = [];
    const bridge = bridgeWith({
      VKWebAppCheckNativeAds: () => {
        const pending = deferred<unknown>();
        checks.push(pending);
        return pending.promise;
      },
    });
    const adapter = createAdapter(bridge, { checkTimeoutMs: 250 });

    const init = adapter.initialize();
    expect(vi.getTimerCount()).toBe(2);
    await vi.advanceTimersByTimeAsync(250);
    await expect(init).resolves.toBeUndefined();
    expect(adapter.status).toBe('failed');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    expect(vi.getTimerCount()).toBe(0);

    for (const check of checks) check.resolve({ result: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(adapter.status).toBe('failed');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    expect(bridge.showCalls()).toHaveLength(0);
  });

  it('keeps the capability confirmed by a responsive check when the other check times out', async () => {
    vi.useFakeTimers();
    const pendingReward = deferred<unknown>();
    const bridge = bridgeWith({
      VKWebAppCheckNativeAds: (_method, props) =>
        isRecord(props) && props.ad_format === 'reward' ? pendingReward.promise : { result: true },
    });
    const adapter = createAdapter(bridge, { checkTimeoutMs: 100 });

    const init = adapter.initialize();
    await vi.advanceTimersByTimeAsync(100);
    await expect(init).resolves.toBeUndefined();
    expect(adapter.status).toBe('ready');
    expect(adapter.capabilities()).toEqual({ interstitial: true, rewarded: false, banner: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retries after failed and unavailable outcomes and can become ready on a later probe', async () => {
    let mode: 'reject' | 'false' | 'true' = 'reject';
    const bridge = bridgeWith({
      VKWebAppCheckNativeAds: () => {
        if (mode === 'reject') return rejectWith(clientError(1));
        return { result: mode === 'true' };
      },
    });
    const adapter = createAdapter(bridge, { bannerEnabled: false });

    await adapter.initialize();
    expect(adapter.status).toBe('failed');
    expect(bridge.calls).toHaveLength(2);

    mode = 'false';
    await adapter.initialize();
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    expect(bridge.calls).toHaveLength(4);

    mode = 'true';
    await adapter.initialize();
    expect(adapter.status).toBe('ready');
    expect(adapter.capabilities()).toEqual({ interstitial: true, rewarded: true, banner: false });
    expect(bridge.calls).toHaveLength(6);
  });

  it('dispose during initialization cancels timers, ignores late checks and stays terminal', async () => {
    vi.useFakeTimers();
    const checks: Deferred<unknown>[] = [];
    const bridge = bridgeWith({
      VKWebAppCheckNativeAds: () => {
        const pending = deferred<unknown>();
        checks.push(pending);
        return pending.promise;
      },
    });
    const adapter = createAdapter(bridge, { checkTimeoutMs: 500 });

    const init = adapter.initialize();
    expect(vi.getTimerCount()).toBe(2);
    adapter.dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    await expect(init).resolves.toBeUndefined();

    for (const check of checks) check.resolve({ result: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });

    await expect(adapter.initialize()).resolves.toBeUndefined();
    expect(bridge.calls).toHaveLength(2);
  });

  it('leaves no timers after successful initialization', async () => {
    vi.useFakeTimers();
    const adapter = createAdapter(new FakeVkBridge());

    await adapter.initialize();
    expect(adapter.status).toBe('ready');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('VkAdsAdapter fullscreen ads', () => {
  it('sends exactly one rewarded request and completes only after the SDK resolves result true', async () => {
    vi.useFakeTimers();
    const show = deferred<unknown>();
    const bridge = bridgeWith({ VKWebAppShowNativeAds: () => show.promise });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    const pending = adapter.showRewarded('reward-1');
    expect(bridge.showCalls()).toEqual([
      { method: 'VKWebAppShowNativeAds', props: { ad_format: 'reward', use_waterfall: true } },
    ]);
    expect(vi.getTimerCount()).toBe(1);
    await expect(isPending(pending)).resolves.toBe(true);

    show.resolve({ result: true });
    await expect(pending).resolves.toEqual({ requestId: 'reward-1', status: 'completed' });
    expect(bridge.showCalls()).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('sends an interstitial request without reward-only use_waterfall and completes on result true', async () => {
    vi.useFakeTimers();
    const show = deferred<unknown>();
    const bridge = bridgeWith({ VKWebAppShowNativeAds: () => show.promise });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    const pending = adapter.showInterstitial('inter-1');
    expect(bridge.showCalls()).toEqual([
      { method: 'VKWebAppShowNativeAds', props: { ad_format: 'interstitial' } },
    ]);
    expect(vi.getTimerCount()).toBe(1);
    await expect(isPending(pending)).resolves.toBe(true);

    show.resolve({ result: true });
    await expect(pending).resolves.toEqual({ requestId: 'inter-1', status: 'completed' });
    expect(bridge.showCalls()).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('sends use_waterfall:false for reward shows when configured and omits it for interstitial', async () => {
    const bridge = new FakeVkBridge();
    const adapter = createAdapter(bridge, { useWaterfall: false });
    await adapter.initialize();

    await expect(adapter.showRewarded('reward-explicit')).resolves.toEqual({
      requestId: 'reward-explicit',
      status: 'completed',
    });
    await expect(adapter.showInterstitial('inter-explicit')).resolves.toEqual({
      requestId: 'inter-explicit',
      status: 'completed',
    });
    expect(bridge.showCalls()).toEqual([
      { method: 'VKWebAppShowNativeAds', props: { ad_format: 'reward', use_waterfall: false } },
      { method: 'VKWebAppShowNativeAds', props: { ad_format: 'interstitial' } },
    ]);
  });

  it('never completes rewarded when VK resolves result:false', async () => {
    const bridge = bridgeWith({ VKWebAppShowNativeAds: () => ({ result: false }) });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    await expect(adapter.showRewarded('reward-false')).resolves.toEqual({
      requestId: 'reward-false',
      status: 'failed',
      errorCode: 'sdk_error',
    });
    expect(bridge.showCalls()).toHaveLength(1);
  });

  it('never completes interstitial when VK resolves result:false', async () => {
    const bridge = bridgeWith({ VKWebAppShowNativeAds: () => ({ result: false }) });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    await expect(adapter.showInterstitial('inter-false')).resolves.toEqual({
      requestId: 'inter-false',
      status: 'failed',
      errorCode: 'sdk_error',
    });
  });

  it.each([
    ['missing result', {}],
    ['string result', { result: 'true' }],
    ['numeric result', { result: 1 }],
    ['null response', null],
    ['undefined response', undefined],
    ['boolean response', true],
    ['array response', []],
  ])('treats a malformed show response (%s) as failed, never completed', async (_label, value) => {
    const bridge = bridgeWith({ VKWebAppShowNativeAds: () => value });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    await expect(adapter.showRewarded('reward-malformed')).resolves.toEqual({
      requestId: 'reward-malformed',
      status: 'failed',
      errorCode: 'sdk_error',
    });
    expect(bridge.showCalls()).toHaveLength(1);
  });

  it('maps VK client_error code 4 (user denied) to dismissed/sdk_cancelled without leaking raw text', async () => {
    const warnings: string[] = [];
    const bridge = bridgeWith({
      VKWebAppShowNativeAds: () => rejectWith(clientError(4)),
    });
    const adapter = createAdapter(bridge, { logger: { warn: (message: string) => warnings.push(message) } });
    await adapter.initialize();

    const outcome = await adapter.showRewarded('cancel-reward');
    expect(outcome).toEqual({ requestId: 'cancel-reward', status: 'dismissed', errorCode: 'sdk_cancelled' });
    expectNoSensitive(outcome);
    expect(warnings).toEqual([]);
    await expect(adapter.showInterstitial('cancel-inter')).resolves.toEqual({
      requestId: 'cancel-inter',
      status: 'dismissed',
      errorCode: 'sdk_cancelled',
    });
  });

  it.each([
    [20, { status: 'unavailable', errorCode: 'sdk_unavailable' }],
    [6, { status: 'unavailable', errorCode: 'sdk_unavailable' }],
    [10, { status: 'unavailable', errorCode: 'sdk_unavailable' }],
    [1, { status: 'failed', errorCode: 'sdk_error' }],
    [2, { status: 'failed', errorCode: 'sdk_error' }],
    [3, { status: 'failed', errorCode: 'sdk_error' }],
    [5, { status: 'failed', errorCode: 'sdk_error' }],
    [9, { status: 'failed', errorCode: 'sdk_error' }],
    [11, { status: 'failed', errorCode: 'sdk_error' }],
    [12, { status: 'failed', errorCode: 'sdk_error' }],
    [99, { status: 'failed', errorCode: 'sdk_error' }],
  ] as const)('maps VK client_error code %i to %o without raw text', async (code, expected) => {
    const bridge = bridgeWith({
      VKWebAppShowNativeAds: () => rejectWith(clientError(code)),
    });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    const outcome = await adapter.showRewarded(`reject-${code}`);
    expect(outcome).toEqual({ requestId: `reject-${code}`, ...expected });
    expectNoSensitive(outcome);
  });

  it('maps an interstitial rejection with client_error 20 (no ads) to unavailable/sdk_unavailable', async () => {
    const bridge = bridgeWith({
      VKWebAppShowNativeAds: () => rejectWith(clientError(20)),
    });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    await expect(adapter.showInterstitial('inter-no-ads')).resolves.toEqual({
      requestId: 'inter-no-ads',
      status: 'unavailable',
      errorCode: 'sdk_unavailable',
    });
  });

  it.each([
    {
      label: 'api_error with numeric code 4',
      rejection: apiError(4),
    },
    {
      label: 'api_error with numeric code 20',
      rejection: apiError(20),
    },
    {
      label: 'auth_error with numeric code 4',
      rejection: { error_type: 'auth_error', error_data: { error_code: 4, error_reason: SENSITIVE } },
    },
    {
      label: 'plain Error',
      rejection: new Error(`User denied ${SENSITIVE}`),
    },
    {
      label: 'string',
      rejection: `client_error error_code 4 ${SENSITIVE}`,
    },
    {
      label: 'null',
      rejection: null,
    },
    {
      label: 'client_error without error_data',
      rejection: { error_type: 'client_error' },
    },
    {
      label: 'client_error with string error_code "4"',
      rejection: { error_type: 'client_error', error_data: { error_code: '4', error_reason: SENSITIVE } },
    },
    {
      label: 'throwing getter',
      rejection: Object.defineProperty({}, 'error_type', {
        get(): never {
          throw new Error(SENSITIVE);
        },
      }),
    },
  ])('does not classify $label as cancellation or unavailability', async ({ rejection }) => {
    const warnings: string[] = [];
    const bridge = bridgeWith({
      VKWebAppShowNativeAds: () => rejectWith(rejection),
    });
    const adapter = createAdapter(bridge, { logger: { warn: (message: string) => warnings.push(message) } });
    await adapter.initialize();

    const outcome = await adapter.showRewarded('opaque-error');
    expect(outcome).toEqual({ requestId: 'opaque-error', status: 'failed', errorCode: 'sdk_error' });
    expectNoSensitive(outcome);
    expect(warnings).toEqual([]);
  });

  it('converts a synchronous bridge.send throw into failed/sdk_error and frees the busy gate', async () => {
    let shouldThrow = true;
    const bridge = bridgeWith({
      VKWebAppShowNativeAds: () => {
        if (shouldThrow) throw new Error(SENSITIVE);
        return { result: true };
      },
    });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    const failed = await adapter.showRewarded('throw-id');
    expect(failed).toEqual({ requestId: 'throw-id', status: 'failed', errorCode: 'sdk_error' });
    expectNoSensitive(failed);
    expect(bridge.showCalls()).toHaveLength(1);

    shouldThrow = false;
    await expect(adapter.showRewarded('after-throw')).resolves.toEqual({
      requestId: 'after-throw',
      status: 'completed',
    });
    // The id that reached the SDK (even though it threw synchronously) is consumed.
    await expect(adapter.showRewarded('throw-id')).resolves.toEqual({
      requestId: 'throw-id',
      status: 'failed',
      errorCode: 'duplicate_request',
    });
    expect(bridge.showCalls()).toHaveLength(2);
  });

  it('times out a rewarded show, cleans up and ignores a late successful resolve', async () => {
    vi.useFakeTimers();
    const show = deferred<unknown>();
    const bridge = bridgeWith({ VKWebAppShowNativeAds: () => show.promise });
    const adapter = createAdapter(bridge, { timeoutMs: 1000 });
    await adapter.initialize();

    const pending = adapter.showRewarded('timeout-reward');
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toEqual({
      requestId: 'timeout-reward',
      status: 'failed',
      errorCode: 'timeout',
    });
    expect(vi.getTimerCount()).toBe(0);

    show.resolve({ result: true });
    await Promise.resolve();
    await Promise.resolve();
    await expect(pending).resolves.toEqual({
      requestId: 'timeout-reward',
      status: 'failed',
      errorCode: 'timeout',
    });

    // The timed-out operation was cleared, so a new id can be shown.
    await expect(adapter.showRewarded('after-timeout')).resolves.toEqual({
      requestId: 'after-timeout',
      status: 'completed',
    });
    expect(bridge.showCalls()).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores a late rejection after timeout without unhandled rejection or outcome changes', async () => {
    vi.useFakeTimers();
    const show = deferred<unknown>();
    const bridge = bridgeWith({ VKWebAppShowNativeAds: () => show.promise });
    const adapter = createAdapter(bridge, { timeoutMs: 500 });
    await adapter.initialize();

    const pending = adapter.showInterstitial('timeout-inter');
    await vi.advanceTimersByTimeAsync(500);
    await expect(pending).resolves.toEqual({
      requestId: 'timeout-inter',
      status: 'failed',
      errorCode: 'timeout',
    });

    show.reject(clientError(4));
    await Promise.resolve();
    await Promise.resolve();
    await expect(pending).resolves.toEqual({
      requestId: 'timeout-inter',
      status: 'failed',
      errorCode: 'timeout',
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects concurrent fullscreen requests as busy without consuming the second request id', async () => {
    const show = deferred<unknown>();
    const bridge = bridgeWith({ VKWebAppShowNativeAds: () => show.promise });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    const first = adapter.showRewarded('first');
    await expect(adapter.showRewarded('second')).resolves.toEqual({
      requestId: 'second',
      status: 'failed',
      errorCode: 'busy',
    });
    await expect(adapter.showInterstitial('second')).resolves.toEqual({
      requestId: 'second',
      status: 'failed',
      errorCode: 'busy',
    });
    await expect(adapter.showRewarded('first')).resolves.toEqual({
      requestId: 'first',
      status: 'failed',
      errorCode: 'busy',
    });
    expect(bridge.showCalls()).toHaveLength(1);

    show.resolve({ result: true });
    await expect(first).resolves.toEqual({ requestId: 'first', status: 'completed' });
    await expect(adapter.showRewarded('second')).resolves.toEqual({
      requestId: 'second',
      status: 'completed',
    });
    expect(bridge.showCalls()).toHaveLength(2);
  });

  it('consumes a request id after it reaches the SDK and rejects reuse across formats', async () => {
    const bridge = new FakeVkBridge();
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    await expect(adapter.showRewarded('used-id')).resolves.toEqual({
      requestId: 'used-id',
      status: 'completed',
    });
    expect(bridge.showCalls()).toHaveLength(1);

    await expect(adapter.showRewarded('used-id')).resolves.toEqual({
      requestId: 'used-id',
      status: 'failed',
      errorCode: 'duplicate_request',
    });
    await expect(adapter.showInterstitial('used-id')).resolves.toEqual({
      requestId: 'used-id',
      status: 'failed',
      errorCode: 'duplicate_request',
    });
    expect(bridge.showCalls()).toHaveLength(1);
  });

  it('keeps a request id consumed after a failed result:false show', async () => {
    let accept = false;
    const bridge = bridgeWith({ VKWebAppShowNativeAds: () => ({ result: accept }) });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    await expect(adapter.showRewarded('failed-id')).resolves.toEqual({
      requestId: 'failed-id',
      status: 'failed',
      errorCode: 'sdk_error',
    });
    accept = true;
    await expect(adapter.showRewarded('failed-id')).resolves.toEqual({
      requestId: 'failed-id',
      status: 'failed',
      errorCode: 'duplicate_request',
    });
    expect(bridge.showCalls()).toHaveLength(1);
  });

  it('does not consume a request id blocked before initialization', async () => {
    const bridge = new FakeVkBridge();
    const adapter = createAdapter(bridge);

    await expect(adapter.showRewarded('reuse-after-init')).resolves.toEqual({
      requestId: 'reuse-after-init',
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    await adapter.initialize();
    await expect(adapter.showRewarded('reuse-after-init')).resolves.toEqual({
      requestId: 'reuse-after-init',
      status: 'completed',
    });
    expect(bridge.showCalls()).toHaveLength(1);
  });

  it.each([
    ['empty', ''],
    ['whitespace only', '   \t  '],
    ['too long', 'a'.repeat(161)],
    ['newline', 'bad\nid'],
    ['nul control', 'bad\0id'],
    ['del control', 'bad\x7fid'],
    ['carriage return', 'bad\rid'],
  ])('rejects an invalid request id (%s) without touching the SDK', async (_label, requestId) => {
    const bridge = new FakeVkBridge();
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    await expect(adapter.showRewarded(requestId)).resolves.toEqual({
      requestId,
      status: 'failed',
      errorCode: 'invalid_request',
    });
    await expect(adapter.showInterstitial(requestId)).resolves.toEqual({
      requestId,
      status: 'failed',
      errorCode: 'invalid_request',
    });
    expect(bridge.showCalls()).toHaveLength(0);
  });

  it('rejects a non-string runtime request id as invalid_request without throwing', async () => {
    const bridge = new FakeVkBridge();
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    const badId = 42 as unknown as string;
    await expect(adapter.showRewarded(badId)).resolves.toEqual({
      requestId: badId,
      status: 'failed',
      errorCode: 'invalid_request',
    });
    await expect(adapter.showBanner('menu')).resolves.toEqual({ status: 'shown' });
    expect(bridge.showCalls()).toHaveLength(0);
  });

  it('accepts an identifier of exactly 160 characters and returns it unchanged', async () => {
    const bridge = new FakeVkBridge();
    const adapter = createAdapter(bridge);
    await adapter.initialize();
    const requestId = 'r'.repeat(160);

    const outcome = await adapter.showRewarded(requestId);
    expect(outcome).toEqual({ requestId, status: 'completed' });
    expect(outcome.requestId).toBe(requestId);
  });

  it('allows a new show after the previous different request completed', async () => {
    const bridge = new FakeVkBridge();
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    await expect(adapter.showRewarded('seq-1')).resolves.toEqual({ requestId: 'seq-1', status: 'completed' });
    await expect(adapter.showInterstitial('seq-2')).resolves.toEqual({
      requestId: 'seq-2',
      status: 'completed',
    });
    expect(bridge.showCalls()).toHaveLength(2);
  });

  it('dispose settles a pending rewarded show as failed/disposed, clears timers and ignores late success', async () => {
    vi.useFakeTimers();
    const show = deferred<unknown>();
    const bridge = bridgeWith({ VKWebAppShowNativeAds: () => show.promise });
    const adapter = createAdapter(bridge, { timeoutMs: 5000 });
    await adapter.initialize();

    const pending = adapter.showRewarded('pending-dispose');
    expect(vi.getTimerCount()).toBe(1);
    adapter.dispose();
    adapter.dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    await expect(pending).resolves.toEqual({
      requestId: 'pending-dispose',
      status: 'failed',
      errorCode: 'disposed',
    });

    show.resolve({ result: true });
    await Promise.resolve();
    await Promise.resolve();
    await expect(pending).resolves.toEqual({
      requestId: 'pending-dispose',
      status: 'failed',
      errorCode: 'disposed',
    });

    await expect(adapter.showRewarded('after-dispose')).resolves.toEqual({
      requestId: 'after-dispose',
      status: 'unavailable',
      errorCode: 'disposed',
    });
    await expect(adapter.showInterstitial('after-dispose')).resolves.toEqual({
      requestId: 'after-dispose',
      status: 'unavailable',
      errorCode: 'disposed',
    });
    await expect(adapter.showBanner('after-dispose')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'disposed',
    });
    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    await expect(adapter.initialize()).resolves.toBeUndefined();
    expect(adapter.status).toBe('unavailable');
    expect(bridge.showCalls()).toHaveLength(1);
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toHaveLength(0);
    expect(bridge.callsTo('VKWebAppHideBannerAd')).toHaveLength(0);
  });
});

describe('VkAdsAdapter banners', () => {
  it('shows a bottom banner only on explicit call with exact arguments and confirms on result true', async () => {
    vi.useFakeTimers();
    const show = deferred<unknown>();
    const bridge = bridgeWith({ VKWebAppShowBannerAd: () => show.promise });
    const adapter = createAdapter(bridge);
    await adapter.initialize();
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toHaveLength(0);

    const pending = adapter.showBanner('lobby_banner');
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toEqual([
      { method: 'VKWebAppShowBannerAd', props: { banner_location: 'bottom' } },
    ]);
    expect(vi.getTimerCount()).toBe(1);
    await expect(isPending(pending)).resolves.toBe(true);

    show.resolve(BANNER_SHOWN);
    await expect(pending).resolves.toEqual({ status: 'shown' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the configured top location and does not forward the port placement argument', async () => {
    const bridge = new FakeVkBridge();
    const adapter = createAdapter(bridge, { bannerLocation: 'top' });
    await adapter.initialize();

    await expect(adapter.showBanner('menu')).resolves.toEqual({ status: 'shown' });
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toEqual([
      { method: 'VKWebAppShowBannerAd', props: { banner_location: 'top' } },
    ]);
  });

  it('falls back to bottom for an invalid bannerLocation option', async () => {
    const bridge = new FakeVkBridge();
    const adapter = createAdapter(bridge, { bannerLocation: 'left' as unknown as 'top' });
    await adapter.initialize();

    await expect(adapter.showBanner('menu')).resolves.toEqual({ status: 'shown' });
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toEqual([
      { method: 'VKWebAppShowBannerAd', props: { banner_location: 'bottom' } },
    ]);
  });

  it.each([
    ['result false', { result: false }],
    ['missing result', {}],
    ['string result', { result: 'true' }],
    ['numeric result', { result: 1 }],
    ['null response', null],
    ['undefined response', undefined],
  ])('fails banner show on %s without marking the banner visible', async (_label, value) => {
    const bridge = bridgeWith({ VKWebAppShowBannerAd: () => value });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    await expect(adapter.showBanner('menu')).resolves.toEqual({
      status: 'failed',
      errorCode: 'sdk_error',
    });
    // Not visible: a later explicit show must reach the SDK again.
    bridge.handler = defaultHandler;
    await expect(adapter.showBanner('menu')).resolves.toEqual({ status: 'shown' });
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toHaveLength(2);
  });

  it.each([
    ['no ads (client_error 20)', clientError(20), { status: 'unavailable', errorCode: 'sdk_unavailable' }],
    [
      'unsupported platform (client_error 6)',
      clientError(6),
      { status: 'unavailable', errorCode: 'sdk_unavailable' },
    ],
    [
      'limit reached (client_error 10)',
      clientError(10),
      { status: 'unavailable', errorCode: 'sdk_unavailable' },
    ],
    ['user denied (client_error 4)', clientError(4), { status: 'failed', errorCode: 'sdk_cancelled' }],
    ['generic client_error 1', clientError(1), { status: 'failed', errorCode: 'sdk_error' }],
    ['background client_error 9', clientError(9), { status: 'failed', errorCode: 'sdk_error' }],
    ['api_error code 20', apiError(20), { status: 'failed', errorCode: 'sdk_error' }],
    ['plain Error', new Error(SENSITIVE), { status: 'failed', errorCode: 'sdk_error' }],
  ])('maps banner rejection %s safely without raw text', async (_label, rejection, expected) => {
    const bridge = bridgeWith({ VKWebAppShowBannerAd: () => rejectWith(rejection) });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    const outcome = await adapter.showBanner('menu');
    expect(outcome).toEqual(expected);
    expectNoSensitive(outcome);
  });

  it('converts a synchronous banner throw into failed/sdk_error and clears pending', async () => {
    let shouldThrow = true;
    const bridge = bridgeWith({
      VKWebAppShowBannerAd: () => {
        if (shouldThrow) throw new Error(SENSITIVE);
        return BANNER_SHOWN;
      },
    });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    await expect(adapter.showBanner('menu')).resolves.toEqual({
      status: 'failed',
      errorCode: 'sdk_error',
    });
    shouldThrow = false;
    await expect(adapter.showBanner('menu')).resolves.toEqual({ status: 'shown' });
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toHaveLength(2);
  });

  it('times out a banner show, clears state/timers and ignores a late shown response', async () => {
    vi.useFakeTimers();
    const show = deferred<unknown>();
    const bridge = bridgeWith({ VKWebAppShowBannerAd: () => show.promise });
    const adapter = createAdapter(bridge, { bannerTimeoutMs: 500 });
    await adapter.initialize();

    const pending = adapter.showBanner('menu');
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(500);
    await expect(pending).resolves.toEqual({ status: 'failed', errorCode: 'timeout' });
    expect(vi.getTimerCount()).toBe(0);

    show.resolve(BANNER_SHOWN);
    await Promise.resolve();
    await Promise.resolve();
    await expect(pending).resolves.toEqual({ status: 'failed', errorCode: 'timeout' });

    bridge.handler = defaultHandler;
    await expect(adapter.showBanner('menu')).resolves.toEqual({ status: 'shown' });
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toHaveLength(2);
  });

  it('rejects concurrent banner shows as busy and treats repeated show while visible as shown', async () => {
    const show = deferred<unknown>();
    const bridge = bridgeWith({ VKWebAppShowBannerAd: () => show.promise });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    const first = adapter.showBanner('first');
    await expect(adapter.showBanner('second')).resolves.toEqual({
      status: 'failed',
      errorCode: 'busy',
    });
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toHaveLength(1);

    show.resolve(BANNER_SHOWN);
    await expect(first).resolves.toEqual({ status: 'shown' });
    await expect(adapter.showBanner('other')).resolves.toEqual({ status: 'shown' });
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toHaveLength(1);
  });

  it('reports banner unavailable before initialize, with banners disabled and on failed init', async () => {
    const bridge = new FakeVkBridge();
    const adapter = createAdapter(bridge);
    await expect(adapter.showBanner('menu')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    expect(bridge.calls).toHaveLength(0);

    const disabledBridge = new FakeVkBridge();
    const disabled = createAdapter(disabledBridge, { bannerEnabled: false });
    await disabled.initialize();
    expect(disabled.status).toBe('ready');
    expect(disabled.capabilities()).toEqual({ interstitial: true, rewarded: true, banner: false });
    await expect(disabled.showBanner('menu')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    expect(disabledBridge.callsTo('VKWebAppShowBannerAd')).toHaveLength(0);

    const failing = createAdapter(bridgeWith({ VKWebAppCheckNativeAds: () => rejectWith(clientError(1)) }));
    await failing.initialize();
    await expect(failing.showBanner('menu')).resolves.toEqual({
      status: 'failed',
      errorCode: 'sdk_error',
    });
  });

  it('hideBanner calls VKWebAppHideBannerAd after shown, is idempotent and allows showing again', async () => {
    const bridge = new FakeVkBridge();
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    await expect(adapter.showBanner('menu')).resolves.toEqual({ status: 'shown' });
    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(bridge.callsTo('VKWebAppHideBannerAd')).toEqual([
      { method: 'VKWebAppHideBannerAd', props: undefined },
    ]);

    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(bridge.callsTo('VKWebAppHideBannerAd')).toHaveLength(2);

    await expect(adapter.showBanner('menu')).resolves.toEqual({ status: 'shown' });
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toHaveLength(2);
  });

  it('hideBanner waits for a pending banner show before calling the SDK', async () => {
    vi.useFakeTimers();
    const show = deferred<unknown>();
    const bridge = bridgeWith({ VKWebAppShowBannerAd: () => show.promise });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    const shown = adapter.showBanner('menu');
    const hide = adapter.hideBanner();
    await Promise.resolve();
    expect(bridge.callsTo('VKWebAppHideBannerAd')).toHaveLength(0);

    show.resolve(BANNER_SHOWN);
    await expect(shown).resolves.toEqual({ status: 'shown' });
    await expect(hide).resolves.toBeUndefined();
    expect(bridge.callsTo('VKWebAppHideBannerAd')).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('hideBanner waits when a pending show fails and still attempts hide without rejecting', async () => {
    const show = deferred<unknown>();
    const bridge = bridgeWith({ VKWebAppShowBannerAd: () => show.promise });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    const shown = adapter.showBanner('menu');
    const hide = adapter.hideBanner();
    show.resolve({ result: false });
    await expect(shown).resolves.toEqual({ status: 'failed', errorCode: 'sdk_error' });
    await expect(hide).resolves.toBeUndefined();
    expect(bridge.callsTo('VKWebAppHideBannerAd')).toHaveLength(1);
  });

  it('hideBanner swallows SDK rejections, false results, synchronous throws and logger failures', async () => {
    const warnings: string[] = [];
    const bridge = bridgeWith({
      VKWebAppHideBannerAd: () => rejectWith(clientError(20)),
    });
    const adapter = createAdapter(bridge, { logger: { warn: (message: string) => warnings.push(message) } });
    await adapter.initialize();

    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(warnings).toEqual(['[vk-ads] banner hide failed']);
    expect(warnings.join(' ')).not.toContain(SENSITIVE);

    bridge.handler = () => ({ result: false });
    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(warnings[1]).toBe('[vk-ads] banner hide not confirmed');

    bridge.handler = () => {
      throw new Error(SENSITIVE);
    };
    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(warnings[2]).toBe('[vk-ads] banner hide failed');
    expect(warnings.join(' ')).not.toContain(SENSITIVE);

    const throwingLogger = createAdapter(new FakeVkBridge(), {
      logger: {
        warn: (): void => {
          throw new Error(SENSITIVE);
        },
      },
    });
    await throwingLogger.initialize();
    await expect(throwingLogger.hideBanner()).resolves.toBeUndefined();
  });

  it('bounds hideBanner with bannerTimeoutMs, warns with a fixed message and ignores a late rejection', async () => {
    vi.useFakeTimers();
    const hideGate = deferred<unknown>();
    const warnings: string[] = [];
    const bridge = bridgeWith({ VKWebAppHideBannerAd: () => hideGate.promise });
    const adapter = createAdapter(bridge, {
      bannerTimeoutMs: 100,
      logger: { warn: (message: string) => warnings.push(message) },
    });
    await adapter.initialize();

    const hide = adapter.hideBanner();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(100);
    await expect(hide).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    expect(warnings).toEqual(['[vk-ads] banner hide timed out']);

    hideGate.reject(clientError(4));
    await Promise.resolve();
    await Promise.resolve();
    expect(warnings).toEqual(['[vk-ads] banner hide timed out']);
  });

  it('showBanner waits for an in-flight hide before calling VKWebAppShowBannerAd again', async () => {
    const hideGate = deferred<unknown>();
    const bridge = bridgeWith({ VKWebAppHideBannerAd: () => hideGate.promise });
    const adapter = createAdapter(bridge);
    await adapter.initialize();
    await expect(adapter.showBanner('menu')).resolves.toEqual({ status: 'shown' });

    const hide = adapter.hideBanner();
    expect(bridge.callsTo('VKWebAppHideBannerAd')).toHaveLength(1);
    const shownAgain = adapter.showBanner('menu');
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toHaveLength(1);
    await expect(isPending(shownAgain)).resolves.toBe(true);

    hideGate.resolve(BANNER_SHOWN);
    await expect(hide).resolves.toBeUndefined();
    await expect(shownAgain).resolves.toEqual({ status: 'shown' });
    expect(bridge.callsTo('VKWebAppShowBannerAd')).toHaveLength(2);
  });

  it('dispose settles a pending banner as failed/disposed, clears timers, ignores late shown and does not hide', async () => {
    vi.useFakeTimers();
    const show = deferred<unknown>();
    const bridge = bridgeWith({ VKWebAppShowBannerAd: () => show.promise });
    const adapter = createAdapter(bridge, { bannerTimeoutMs: 5000 });
    await adapter.initialize();

    const pending = adapter.showBanner('pending-banner');
    const hide = adapter.hideBanner();
    expect(vi.getTimerCount()).toBe(1);
    adapter.dispose();
    expect(vi.getTimerCount()).toBe(0);
    await expect(pending).resolves.toEqual({ status: 'failed', errorCode: 'disposed' });
    await expect(hide).resolves.toBeUndefined();

    show.resolve(BANNER_SHOWN);
    await Promise.resolve();
    await Promise.resolve();
    await expect(pending).resolves.toEqual({ status: 'failed', errorCode: 'disposed' });

    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(bridge.callsTo('VKWebAppHideBannerAd')).toHaveLength(0);
  });

  it('dispose cancels an in-flight hide call without warnings and clears its timer', async () => {
    vi.useFakeTimers();
    const hideGate = deferred<unknown>();
    const warnings: string[] = [];
    const bridge = bridgeWith({ VKWebAppHideBannerAd: () => hideGate.promise });
    const adapter = createAdapter(bridge, {
      bannerTimeoutMs: 5000,
      logger: { warn: (message: string) => warnings.push(message) },
    });
    await adapter.initialize();

    const hide = adapter.hideBanner();
    expect(vi.getTimerCount()).toBe(1);
    adapter.dispose();
    expect(vi.getTimerCount()).toBe(0);
    await expect(hide).resolves.toBeUndefined();
    expect(warnings).toEqual([]);

    hideGate.reject(clientError(4));
    await Promise.resolve();
    await Promise.resolve();
    expect(warnings).toEqual([]);
  });

  it('does not classify malformed banner success payloads as shown after a rejected request', async () => {
    const bridge = bridgeWith({
      VKWebAppShowBannerAd: () => rejectWith({ error_type: 'client_error' }),
    });
    const adapter = createAdapter(bridge);
    await adapter.initialize();

    const outcome = await adapter.showBanner('menu');
    expect(outcome).toEqual({ status: 'failed', errorCode: 'sdk_error' });
    expectNoSensitive(outcome);
  });
});
