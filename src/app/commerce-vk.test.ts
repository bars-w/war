import { describe, expect, it } from 'vitest';
import { CAREER_PROFILE_KEY, CareerStore } from '../features/career/career.store';
import type { CareerStorage } from '../features/career/career.store';
import type { AdCapabilities, AdOutcome, BannerOutcome, ServiceStatus } from '../platform/contracts/commerce';
import type { VkAdsBridge } from '../platform/vk/vk-ads-factory';
import { renderCommerceSection } from '../ui/hangar/commerce-ui';
import type { CommerceCreateOptions } from './commerce-types';
import { createWarCommerce as createNoneCommerce } from './commerce-none';
import { VK_REWARDED_AD, createVkCommerce, createWarCommerce } from './commerce-vk';
import type { VkAdsRuntimePort, VkCommerceRuntimeOverrides } from './commerce-vk';

const NOW = Date.UTC(2026, 11, 28, 12, 0, 0);

class MemoryStorage implements CareerStorage {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface BridgeCall {
  readonly method: string;
  readonly props: unknown;
}

/**
 * Fake VkAdsBridge: records every method/props and lets a test decide each
 * response. It implements the adapter's narrow `send` structurally without
 * importing the VK SDK in app tests (SDK imports stay inside src/platform/vk).
 */
class FakeVkBridge implements VkAdsBridge {
  readonly calls: BridgeCall[] = [];
  rewardReply: () => unknown = () => ({ result: true });
  interstitialReply: () => unknown = () => ({ result: true });
  showReply: (props: Record<string, unknown>) => unknown = () => ({ result: true });

  send(method: string, props?: unknown): Promise<unknown> {
    this.calls.push({ method, props });
    const record = isRecord(props) ? props : {};
    try {
      if (method === 'VKWebAppCheckNativeAds') {
        return Promise.resolve(record.ad_format === 'reward' ? this.rewardReply() : this.interstitialReply());
      }
      if (method === 'VKWebAppShowNativeAds') return Promise.resolve(this.showReply(record));
      return Promise.resolve({ result: false });
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error('bridge failure'));
    }
  }

  callsOf(method: string): BridgeCall[] {
    return this.calls.filter((call) => call.method === method);
  }
}

/** Fake AdsPort for timeout, pending-dispose and initialize-rejection cases. */
class FakeAdsRuntime implements VkAdsRuntimePort {
  status: ServiceStatus = 'unavailable';
  caps: AdCapabilities = { interstitial: true, rewarded: true, banner: false };
  initializeCalls = 0;
  disposed = false;
  readonly rewardedCalls: string[] = [];
  readonly interstitialCalls: string[] = [];
  initializeImpl: () => Promise<void> = () => {
    this.status = 'ready';
    return Promise.resolve();
  };
  showRewardedImpl: (requestId: string) => Promise<AdOutcome> = (requestId) =>
    Promise.resolve({ requestId, status: 'completed' });
  showInterstitialImpl: (requestId: string) => Promise<AdOutcome> = (requestId) =>
    Promise.resolve({ requestId, status: 'completed' });

  initialize(): Promise<void> {
    this.initializeCalls += 1;
    return this.initializeImpl();
  }
  capabilities(): AdCapabilities {
    if (this.status !== 'ready') return { interstitial: false, rewarded: false, banner: false };
    return { ...this.caps };
  }
  showRewarded(requestId: string): Promise<AdOutcome> {
    this.rewardedCalls.push(requestId);
    return this.showRewardedImpl(requestId);
  }
  showInterstitial(requestId: string): Promise<AdOutcome> {
    this.interstitialCalls.push(requestId);
    return this.showInterstitialImpl(requestId);
  }
  showBanner(): Promise<BannerOutcome> {
    return Promise.resolve({ status: 'unavailable' });
  }
  hideBanner(): Promise<void> {
    return Promise.resolve();
  }
  dispose(): void {
    this.disposed = true;
    this.status = 'unavailable';
  }
}

function deferred<T>(): { readonly promise: Promise<T>; resolve(value: T): void } {
  let resolveValue: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    resolveValue = resolve;
  });
  return { promise, resolve: resolveValue };
}

async function flush(): Promise<void> {
  for (let index = 0; index < 24; index += 1) await Promise.resolve();
}

function clientError(code: number): Record<string, unknown> {
  return { error_type: 'client_error', error_data: { error_code: code } };
}

/** Simulates VK Bridge rejecting with its structured (non-Error) error object. */
function rejected(error: unknown): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- VK Bridge rejects with structured non-Error objects.
    reject(error);
  });
}

function makeRuntime(
  options: {
    readonly storage?: MemoryStorage;
    readonly bridge?: FakeVkBridge;
    readonly commerce?: Partial<VkCommerceRuntimeOverrides>;
    readonly createOptions?: Partial<CommerceCreateOptions>;
  } = {},
) {
  const storage = options.storage ?? new MemoryStorage();
  const career = new CareerStore(storage, { now: () => NOW });
  const bridge = options.bridge ?? new FakeVkBridge();
  let counter = 0;
  const runtime = createVkCommerce(
    { career, ...(options.createOptions ?? {}) },
    {
      bridge,
      createRequestId: () => 'req-' + String(++counter),
      ...(options.commerce ?? {}),
    },
  );
  return { storage, career, bridge, runtime };
}

describe('VK ads-only commerce composition', () => {
  it('exports the VK rewarded config and composes through createWarCommerce; web/android stay null', () => {
    expect(VK_REWARDED_AD).toEqual({
      placement: 'rewarded_crystals',
      productId: 'rewarded_ad',
      amount: 15,
    });
    const viaAlias = createWarCommerce({ career: {} as CareerStore });
    expect(viaAlias).not.toBeNull();
    viaAlias?.dispose();
    expect(createNoneCommerce({ career: {} as CareerStore })).toBeNull();
  });

  it('is inert before start, probes only VKWebAppCheckNativeAds, and renders rewarded-only UI without purchases', async () => {
    const { bridge, career, runtime } = makeRuntime();
    expect(runtime.ui.view()).toMatchObject({
      visible: false,
      adsOnly: true,
      purchasesAvailable: false,
      catalog: 'unavailable',
      products: [],
      rewarded: null,
    });
    expect(renderCommerceSection(runtime.ui.view())).toBe('');
    expect(bridge.calls).toEqual([]);

    const started = runtime.start();
    expect(bridge.callsOf('VKWebAppCheckNativeAds')).toHaveLength(2);
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toEqual([]);
    await started;

    const view = runtime.ui.view();
    expect(view).toMatchObject({
      visible: true,
      status: 'ready',
      adsOnly: true,
      purchasesAvailable: false,
      catalog: 'unavailable',
      products: [],
      rewarded: { amount: 15, busy: false, canWatch: true },
      notice: null,
      restoring: false,
      balance: 0,
    });
    expect(bridge.calls.map((call) => call.method)).toEqual([
      'VKWebAppCheckNativeAds',
      'VKWebAppCheckNativeAds',
    ]);
    expect(bridge.calls).toContainEqual({
      method: 'VKWebAppCheckNativeAds',
      props: { ad_format: 'reward', use_waterfall: true },
    });
    expect(bridge.calls).toContainEqual({
      method: 'VKWebAppCheckNativeAds',
      props: { ad_format: 'interstitial' },
    });
    // No banner probe/show, no ad show, no purchase/order-box call on boot.
    expect(bridge.calls.some((call) => /Banner|OrderBox/i.test(call.method))).toBe(false);

    // Purchases are absent: buy/unknown ids are ignored without SDK calls.
    runtime.ui.buy('crystals_80');
    runtime.ui.buy('paint_polar_night');
    runtime.ui.open();
    await flush();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toEqual([]);
    expect(career.view.meta.crystals).toBe(0);
    expect(career.view.commerce).toBeUndefined();

    const html = renderCommerceSection(runtime.ui.view());
    expect(html).toContain('Бесплатные кристаллы за просмотр');
    expect(html).toContain('data-commerce-reward');
    expect(html).toContain('Смотреть рекламу +15 ◆');
    expect(html).toContain('◆</span> <b>0</b>');
    expect(html).toContain('role="status"');
    for (const forbidden of [
      'data-commerce-buy',
      'commerce-card',
      'commerce-grid',
      'commerce-price',
      'Купить',
      'Премиум-валюта',
      'crystals_80',
      'crystals_240',
      'paint_polar_night',
    ]) {
      expect(html).not.toContain(forbidden);
    }
    runtime.dispose();
  });

  it('shows rewarded only on explicit click, passes reward payload, grants +15 once and persists reward:<requestId>', async () => {
    const { bridge, career, runtime, storage } = makeRuntime();
    await runtime.start();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toEqual([]);
    expect(career.view.meta.crystals).toBe(0);

    runtime.ui.watchRewarded();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toEqual([
      { method: 'VKWebAppShowNativeAds', props: { ad_format: 'reward', use_waterfall: true } },
    ]);
    await flush();

    expect(career.view.meta.crystals).toBe(15);
    expect(career.view.commerce?.transactions).toEqual([
      {
        transactionId: 'reward:req-1',
        productId: 'rewarded_ad',
        status: 'applied',
        grant: { kind: 'consumable', currency: 'premium', amount: 15 },
      },
    ]);
    expect(career.view.commerce?.accounts.premium.balance).toBe(15);
    expect(runtime.ui.view().notice).toEqual({ tone: 'success', message: 'Награда +15 ◆ начислена.' });
    expect(runtime.ui.view().balance).toBe(15);
    expect(renderCommerceSection(runtime.ui.view())).toContain('◆</span> <b>15</b>');
    const saved = storage.getItem(CAREER_PROFILE_KEY) ?? '';
    expect(saved).toContain('reward:req-1');
    expect(saved).toContain('rewarded_ad');
    expect(saved).not.toContain('vk_access_token');
    runtime.dispose();
  });

  it('ignores repeated click while a rewarded ad is pending and never grants on dispose', async () => {
    const bridge = new FakeVkBridge();
    const pending = deferred<unknown>();
    bridge.showReply = () => pending.promise;
    const { career, runtime } = makeRuntime({ bridge });
    await runtime.start();

    runtime.ui.watchRewarded();
    runtime.ui.watchRewarded();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toHaveLength(1);
    expect(runtime.ui.view().rewarded).toMatchObject({ busy: true, canWatch: false });
    const busyHtml = renderCommerceSection(runtime.ui.view());
    expect(busyHtml).toMatch(/data-commerce-reward[^>]*disabled/);
    expect(busyHtml).toContain('Показ рекламы…');

    // A natural break while a rewarded ad is pending must not open a second fullscreen ad.
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toHaveLength(1);

    pending.resolve({ result: true });
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    expect(runtime.ui.view().rewarded).toMatchObject({ busy: false, canWatch: true });
    runtime.dispose();
  });

  it('does not duplicate a reward for the same requestId on repeated click, reload or fresh runtime', async () => {
    const storage = new MemoryStorage();
    const fixed = 'same-request';
    const first = makeRuntime({ storage, commerce: { createRequestId: () => fixed } });
    await first.runtime.start();
    first.runtime.ui.watchRewarded();
    await flush();
    expect(first.career.view.meta.crystals).toBe(15);
    expect(first.bridge.callsOf('VKWebAppShowNativeAds')).toHaveLength(1);

    // Same adapter: the one-shot requestId is refused before calling the SDK again.
    first.runtime.ui.watchRewarded();
    await flush();
    expect(first.bridge.callsOf('VKWebAppShowNativeAds')).toHaveLength(1);
    expect(first.career.view.meta.crystals).toBe(15);
    expect(first.career.view.commerce?.transactions).toHaveLength(1);
    first.runtime.dispose();

    // Reload: a fresh adapter really completes the same requestId again; the
    // durable ledger must reject the duplicate transaction and keep 15.
    const reloaded = makeRuntime({ storage, commerce: { createRequestId: () => fixed } });
    await reloaded.runtime.start();
    expect(reloaded.career.view.meta.crystals).toBe(15);
    reloaded.runtime.ui.watchRewarded();
    await flush();
    expect(reloaded.bridge.callsOf('VKWebAppShowNativeAds')).toHaveLength(1);
    expect(reloaded.career.view.meta.crystals).toBe(15);
    expect(reloaded.career.view.commerce?.transactions).toHaveLength(1);
    expect(reloaded.runtime.ui.view().notice).toEqual({
      tone: 'info',
      message: 'Награда за этот запрос уже начислена.',
    });
    reloaded.runtime.dispose();
  });

  it('grants nothing for result:false, dismissal, unavailable, generic SDK error or timeout', async () => {
    const { bridge, career, runtime } = makeRuntime();
    await runtime.start();

    bridge.showReply = () => ({ result: false });
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(runtime.ui.view().notice?.tone).toBe('error');
    expect(runtime.ui.view().rewarded?.canWatch).toBe(true);

    bridge.showReply = () => rejected(clientError(4));
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(runtime.ui.view().notice).toEqual({
      tone: 'info',
      message: 'Реклама закрыта досрочно. Награда не начислена.',
    });

    bridge.showReply = () => rejected(clientError(20));
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(runtime.ui.view().notice).toEqual({
      tone: 'info',
      message: 'Реклама сейчас недоступна. Награда не начислена.',
    });

    bridge.showReply = () => Promise.reject(new Error('sdk failed'));
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(runtime.ui.view().notice).toEqual({
      tone: 'error',
      message: 'Не удалось показать рекламу. Награда не начислена.',
    });

    // Malformed / false result never counts as completed.
    bridge.showReply = () => undefined;
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toHaveLength(5);
    expect(career.view.commerce).toBeUndefined();
    runtime.dispose();

    // Timeout outcome from an AdsPort: zero grant, error notice, UI usable again.
    const fake = new FakeAdsRuntime();
    fake.showRewardedImpl = (requestId) =>
      Promise.resolve({ requestId, status: 'failed', errorCode: 'timeout' });
    const timedOutCareer = new CareerStore(new MemoryStorage(), { now: () => NOW });
    const timedOut = createVkCommerce(
      { career: timedOutCareer },
      { ads: fake, createRequestId: () => 'req-timeout' },
    );
    await timedOut.start();
    timedOut.ui.watchRewarded();
    await flush();
    expect(fake.rewardedCalls).toEqual(['req-timeout']);
    expect(timedOutCareer.view.meta.crystals).toBe(0);
    expect(timedOutCareer.view.commerce).toBeUndefined();
    expect(timedOut.ui.view().notice).toEqual({
      tone: 'error',
      message: 'Не удалось показать рекламу. Награда не начислена.',
    });
    expect(timedOut.ui.view().rewarded).toMatchObject({ busy: false, canWatch: true });
    timedOut.dispose();
  });

  it('hides the rewarded UI while initialize is pending and emits once capabilities become ready', async () => {
    const bridge = new FakeVkBridge();
    const gate = deferred<unknown>();
    bridge.rewardReply = () => gate.promise;
    bridge.interstitialReply = () => gate.promise;
    const { runtime } = makeRuntime({ bridge });
    let changes = 0;
    const unsubscribe = runtime.ui.subscribe(() => {
      changes += 1;
    });
    const started = runtime.start();
    expect(bridge.callsOf('VKWebAppCheckNativeAds')).toHaveLength(2);
    expect(runtime.ui.view()).toMatchObject({
      visible: false,
      status: 'loading',
      rewarded: null,
      adsOnly: true,
    });
    expect(renderCommerceSection(runtime.ui.view())).toBe('');
    expect(changes).toBe(0);

    gate.resolve({ result: true });
    await started;
    expect(runtime.ui.view()).toMatchObject({
      visible: true,
      status: 'ready',
      rewarded: { amount: 15, busy: false, canWatch: true },
    });
    expect(changes).toBeGreaterThanOrEqual(1);
    expect(renderCommerceSection(runtime.ui.view())).toContain('Смотреть рекламу +15 ◆');
    unsubscribe();
    runtime.dispose();
  });

  it('keeps boot alive when initialize fails or finds no formats, hides rewarded, and retries on store open', async () => {
    const { bridge, career, runtime } = makeRuntime();
    bridge.rewardReply = () => {
      throw new Error('sdk down');
    };
    bridge.interstitialReply = () => {
      throw new Error('sdk down');
    };
    await expect(runtime.start()).resolves.toBeUndefined();
    expect(runtime.ui.view()).toMatchObject({
      visible: false,
      status: 'unavailable',
      rewarded: null,
      purchasesAvailable: false,
      products: [],
    });
    expect(renderCommerceSection(runtime.ui.view())).toBe('');
    runtime.ui.watchRewarded();
    runtime.ui.buy('crystals_80');
    await flush();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toEqual([]);
    expect(career.view.meta.crystals).toBe(0);

    let changes = 0;
    const unsubscribe = runtime.ui.subscribe(() => {
      changes += 1;
    });
    bridge.rewardReply = () => ({ result: true });
    bridge.interstitialReply = () => ({ result: true });
    runtime.ui.open();
    await flush();
    expect(runtime.ui.view()).toMatchObject({
      visible: true,
      status: 'ready',
      rewarded: { amount: 15, canWatch: true },
    });
    expect(bridge.callsOf('VKWebAppCheckNativeAds')).toHaveLength(4);
    expect(changes).toBeGreaterThanOrEqual(1);
    unsubscribe();
    runtime.dispose();

    // Both probes answered false → unavailable, hidden, no ads.
    const empty = makeRuntime();
    empty.bridge.rewardReply = () => ({ result: false });
    empty.bridge.interstitialReply = () => ({ result: false });
    await empty.runtime.start();
    expect(empty.runtime.ui.view()).toMatchObject({
      visible: false,
      status: 'unavailable',
      rewarded: null,
    });
    expect(renderCommerceSection(empty.runtime.ui.view())).toBe('');
    empty.runtime.notifyNaturalBreak?.();
    await flush();
    expect(empty.bridge.callsOf('VKWebAppShowNativeAds')).toEqual([]);
    empty.runtime.dispose();

    // Only interstitial is available: no rewarded button/storefront, but the
    // natural-break interstitial still works.
    const interstitialOnly = makeRuntime();
    interstitialOnly.bridge.rewardReply = () => ({ result: false });
    await interstitialOnly.runtime.start();
    expect(interstitialOnly.runtime.ui.view()).toMatchObject({
      visible: false,
      rewarded: null,
    });
    interstitialOnly.runtime.notifyNaturalBreak?.();
    await flush();
    expect(interstitialOnly.bridge.callsOf('VKWebAppShowNativeAds')).toEqual([
      { method: 'VKWebAppShowNativeAds', props: { ad_format: 'interstitial' } },
    ]);
    interstitialOnly.runtime.dispose();
  });

  it('does not reject boot when an injected ads port initialize rejects, and disposes it', async () => {
    const fake = new FakeAdsRuntime();
    fake.initializeImpl = () => Promise.reject(new Error('probe failed'));
    const career = new CareerStore(new MemoryStorage(), { now: () => NOW });
    const runtime = createVkCommerce({ career }, { ads: fake });
    expect(fake.initializeCalls).toBe(0);
    expect(runtime.ui.view().visible).toBe(false);
    await expect(runtime.start()).resolves.toBeUndefined();
    expect(fake.initializeCalls).toBe(1);
    expect(runtime.ui.view().visible).toBe(false);
    runtime.dispose();
    expect(fake.disposed).toBe(true);
  });

  it('disposes an in-flight rewarded request without granting or leaving ad activity stuck', async () => {
    const fake = new FakeAdsRuntime();
    const pending = deferred<AdOutcome>();
    fake.showRewardedImpl = () => pending.promise;
    const activity: boolean[] = [];
    const career = new CareerStore(new MemoryStorage(), { now: () => NOW });
    const runtime = createVkCommerce(
      { career, onAdActivity: (active) => activity.push(active) },
      { ads: fake, createRequestId: () => 'req-pending' },
    );
    await runtime.start();
    runtime.ui.watchRewarded();
    expect(activity).toEqual([true]);
    runtime.dispose();
    expect(fake.disposed).toBe(true);
    expect(activity).toEqual([true, false]);
    pending.resolve({ requestId: 'req-pending', status: 'completed' });
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(career.view.commerce).toBeUndefined();
  });
});

describe('VK interstitial on natural breaks', () => {
  it('shows only through notifyNaturalBreak, respects the app gate/cooldown and reports ad activity', async () => {
    let now = 1_000_000;
    let safe = false;
    const activity: boolean[] = [];
    const { bridge, career, runtime } = makeRuntime({
      createOptions: {
        isSafeToShowInterstitial: () => safe,
        onAdActivity: (active) => activity.push(active),
      },
      commerce: { now: () => now },
    });
    await runtime.start();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toEqual([]);
    expect(activity).toEqual([]);

    // Loading / active battle / pause: the app gate says no → no SDK call.
    runtime.ui.open();
    runtime.ui.watchRewarded();
    await flush();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toHaveLength(1);
    expect(bridge.callsOf('VKWebAppShowNativeAds')[0]?.props).toEqual({
      ad_format: 'reward',
      use_waterfall: true,
    });
    expect(activity).toEqual([true, false]);
    activity.length = 0;

    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toHaveLength(1);
    expect(activity).toEqual([]);
    expect(career.view.meta.crystals).toBe(15);

    // Match finished and WarApp returned to the menu: gate true → interstitial.
    safe = true;
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toHaveLength(2);
    expect(bridge.callsOf('VKWebAppShowNativeAds')[1]).toEqual({
      method: 'VKWebAppShowNativeAds',
      props: { ad_format: 'interstitial' },
    });
    expect(activity).toEqual([true, false]);

    // In-flight/cooldown: immediate and 179_999 ms later are skipped.
    runtime.notifyNaturalBreak?.();
    await flush();
    now += 179_999;
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toHaveLength(2);
    expect(activity).toEqual([true, false]);

    now += 1;
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toHaveLength(3);
    expect(activity).toEqual([true, false, true, false]);
    expect(runtime.ui.view().rewarded?.canWatch).toBe(true);
    runtime.dispose();
  });

  it('swallows a rejected/unavailable interstitial, consumes cooldown and keeps the game and store usable', async () => {
    let now = 2_000_000;
    const activity: boolean[] = [];
    const { bridge, career, runtime } = makeRuntime({
      createOptions: { onAdActivity: (active) => activity.push(active) },
      commerce: { now: () => now },
    });
    await runtime.start();
    bridge.showReply = (props) =>
      props.ad_format === 'interstitial' ? rejected(clientError(20)) : Promise.resolve({ result: true });

    expect(() => runtime.notifyNaturalBreak?.()).not.toThrow();
    await flush();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toHaveLength(1);
    expect(activity).toEqual([true, false]);
    expect(runtime.ui.view().notice).toBeNull();
    expect(runtime.ui.view()).toMatchObject({
      visible: true,
      rewarded: { amount: 15, busy: false, canWatch: true },
    });

    // The failed dispatched attempt still consumes the cooldown.
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toHaveLength(1);
    expect(activity).toEqual([true, false]);

    now += 180_000;
    bridge.showReply = () => ({ result: true });
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.callsOf('VKWebAppShowNativeAds')).toHaveLength(2);
    expect(activity).toEqual([true, false, true, false]);

    // Game/store remains usable after the rejected interstitial.
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    expect(runtime.ui.view().notice).toEqual({ tone: 'success', message: 'Награда +15 ◆ начислена.' });
    runtime.dispose();
  });

  it('never requests an interstitial synchronously throwing from an AdsPort and stays silent', async () => {
    const fake = new FakeAdsRuntime();
    fake.showInterstitialImpl = () => Promise.reject(new Error('transport down'));
    const career = new CareerStore(new MemoryStorage(), { now: () => NOW });
    const runtime = createVkCommerce({ career }, { ads: fake, now: () => 10_000 });
    await runtime.start();
    expect(() => runtime.notifyNaturalBreak?.()).not.toThrow();
    await flush();
    expect(fake.interstitialCalls).toHaveLength(1);
    expect(runtime.ui.view().notice).toBeNull();
    expect(runtime.ui.view().visible).toBe(true);
    expect(career.view.meta.crystals).toBe(0);
    runtime.dispose();
    expect(() => runtime.notifyNaturalBreak?.()).not.toThrow();
    expect(runtime.ui.view().visible).toBe(false);
  });
});
