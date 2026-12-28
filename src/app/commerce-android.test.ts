import { describe, expect, it } from 'vitest';
import { CAREER_PROFILE_KEY, CareerStore } from '../features/career/career.store';
import type { CareerStorage } from '../features/career/career.store';
import { ADS_CONSENT_STORAGE_KEY } from '../platform/android/ads-consent';
import type {
  AndroidAdsInitializeOptions,
  AndroidAdsNative,
  AndroidAdsPluginStatus,
  AndroidAdsStatus,
  AndroidAdsUnitRequest,
  AndroidAdsBannerRequest,
  AndroidAdsBannerResponse,
  AndroidAdsHideBannerResponse,
  AndroidAdsInterstitialResponse,
  AndroidAdsRewardedResponse,
} from '../platform/android/sector07-ads-native';
import { renderCommerceSection } from '../ui/hangar/commerce-ui';
import {
  ANDROID_CONSENT_STORAGE_READ_ERROR,
  ANDROID_CONSENT_STORAGE_UNAVAILABLE_ERROR,
  ANDROID_CONSENT_WRITE_DENY_ERROR,
  ANDROID_CONSENT_WRITE_GRANT_ERROR,
  ANDROID_CONSENT_WRITE_REJECTED_ERROR,
  ANDROID_INTERSTITIAL_AD_ENV,
  ANDROID_REWARDED_AD,
  ANDROID_REWARDED_AD_ENV,
  createAndroidCommerce,
  createWarCommerce,
  normalizeAndroidAdUnitId,
  resolveAndroidAdUnitIds,
} from './commerce-android';
import type { AndroidAdsEnvLike, AndroidCommerceRuntimeOverrides } from './commerce-android';
import type { CommerceCreateOptions } from './commerce-types';

const NOW = Date.UTC(2026, 11, 29, 1, 0, 0);
const RAW_STORAGE_SECRET = 'RAW_STORAGE_SECRET_<script>alert(1)</script>';
const FULL_ENV: AndroidAdsEnvLike = Object.freeze({
  VITE_ANDROID_REWARDED_AD_UNIT_ID: 'R-UNIT-TEST',
  VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID: 'I-UNIT-TEST',
});
const REWARDED_ONLY_ENV: AndroidAdsEnvLike = Object.freeze({
  VITE_ANDROID_REWARDED_AD_UNIT_ID: 'R-UNIT-TEST',
});
const INTERSTITIAL_ONLY_ENV: AndroidAdsEnvLike = Object.freeze({
  VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID: 'I-UNIT-TEST',
});

const INIT_OK: AndroidAdsPluginStatus = Object.freeze({
  adsInitialized: true,
  consentGranted: true,
  trackerConfigured: false,
  trackerInitialized: false,
  status: 'initialized',
});
const STATUS_OK: AndroidAdsStatus = Object.freeze({
  ...INIT_OK,
  status: 'ok',
  rewardedBusy: false,
  interstitialBusy: false,
  bannerVisible: false,
  bannerLoading: false,
});

type NativeMethod =
  'initialize' | 'getStatus' | 'showRewarded' | 'showInterstitial' | 'showBanner' | 'hideBanner';

interface NativeCall {
  readonly method: NativeMethod;
  readonly options: unknown;
}

type NativeHandler = (options: unknown) => unknown;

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

  private invoke<T>(method: NativeMethod, options: unknown, fallback: () => unknown): Promise<T> {
    this.calls.push({ method, options });
    const handler = this.handlers.get(method);
    return Promise.resolve(handler ? handler(options) : fallback()) as Promise<T>;
  }

  initialize(options: AndroidAdsInitializeOptions): Promise<AndroidAdsPluginStatus> {
    return this.invoke('initialize', options, () => INIT_OK);
  }

  getStatus(): Promise<AndroidAdsStatus> {
    return this.invoke('getStatus', undefined, () => STATUS_OK);
  }

  showRewarded(options: AndroidAdsUnitRequest): Promise<AndroidAdsRewardedResponse> {
    return this.invoke('showRewarded', options, () => ({
      completed: true,
      dismissed: true,
      rewardType: 'crystals',
      rewardAmount: 15,
    }));
  }

  showInterstitial(options: AndroidAdsUnitRequest): Promise<AndroidAdsInterstitialResponse> {
    return this.invoke('showInterstitial', options, () => ({ shown: true, dismissed: true }));
  }

  showBanner(options: AndroidAdsBannerRequest): Promise<AndroidAdsBannerResponse> {
    return this.invoke('showBanner', options, () => ({ loaded: true, position: 'bottom' }));
  }

  hideBanner(): Promise<AndroidAdsHideBannerResponse> {
    return this.invoke('hideBanner', undefined, () => ({ hidden: true }));
  }
}

class FakeStorage implements CareerStorage {
  readonly data = new Map<string, string>();
  failReads = false;
  failWrites = false;

  getItem(key: string): string | null {
    if (this.failReads) throw new Error(RAW_STORAGE_SECRET);
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error(RAW_STORAGE_SECRET);
    if (value === '') this.data.delete(key);
    else this.data.set(key, value);
  }
}

interface ObservableStatus {
  readonly rejectedWrites: number;
  readonly lastRejectedKey: string | null;
}

class ObservableFakeStorage extends FakeStorage {
  readonly listeners = new Set<(status: ObservableStatus) => void>();
  private rejectedWrites = 0;
  private lastRejectedKey: string | null = null;

  get status(): ObservableStatus {
    return { rejectedWrites: this.rejectedWrites, lastRejectedKey: this.lastRejectedKey };
  }

  onChange(listener: (status: ObservableStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  simulateRejectedWrite(key: string): void {
    this.rejectedWrites += 1;
    this.lastRejectedKey = key;
    for (const listener of [...this.listeners]) listener(this.status);
  }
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

async function flush(rounds = 100): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nativeRejection(code: string, message = 'raw sdk payload'): Error {
  return Object.assign(new Error(message), { code });
}

type RuntimeOverrides = Omit<Partial<AndroidCommerceRuntimeOverrides>, 'native' | 'env'>;

interface MakeOptions {
  readonly storage?: FakeStorage;
  readonly native?: FakeAndroidAdsNative;
  readonly initialConsent?: string;
  readonly env?: AndroidAdsEnvLike;
  readonly overrides?: RuntimeOverrides;
  readonly createOptions?: Partial<CommerceCreateOptions>;
}

function makeRuntime(options: MakeOptions = {}) {
  const storage = options.storage ?? new FakeStorage();
  if (options.initialConsent !== undefined) {
    storage.data.set(ADS_CONSENT_STORAGE_KEY, options.initialConsent);
  }
  const native = options.native ?? new FakeAndroidAdsNative();
  const career = new CareerStore(storage, { now: () => NOW });
  let counter = 0;
  const runtime = createAndroidCommerce(
    { career, storage, ...(options.createOptions ?? {}) },
    {
      native,
      env: options.env ?? FULL_ENV,
      createRequestId: () => 'req-' + String(++counter),
      ...(options.overrides ?? {}),
    },
  );
  return { storage, native, career, runtime };
}

async function readyRuntime(options: MakeOptions = {}) {
  const made = makeRuntime({ initialConsent: 'granted', ...options });
  await made.runtime.start();
  return made;
}

describe('Android ads-only commerce configuration', () => {
  it('exposes the build env names and shared rewarded product without hardcoding ids', () => {
    expect(ANDROID_REWARDED_AD_ENV).toBe('VITE_ANDROID_REWARDED_AD_UNIT_ID');
    expect(ANDROID_INTERSTITIAL_AD_ENV).toBe('VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID');
    expect(ANDROID_REWARDED_AD).toEqual({ productId: 'rewarded_ad', amount: 15 });
    expect(createWarCommerce).toBeTypeOf('function');
  });

  it('normalizes only non-empty strings without whitespace/control characters', () => {
    expect(normalizeAndroidAdUnitId('  R-UNIT-1  ')).toBe('R-UNIT-1');
    expect(normalizeAndroidAdUnitId('I-UNIT-2')).toBe('I-UNIT-2');
    for (const invalid of [
      undefined,
      null,
      123,
      true,
      {},
      '',
      '   ',
      'bad id',
      'bad\tid',
      'bad\nid',
      'bad\u0000id',
      'bad\u007fid',
      'x'.repeat(257),
    ]) {
      expect(normalizeAndroidAdUnitId(invalid), String(JSON.stringify(invalid))).toBeUndefined();
    }
    expect(normalizeAndroidAdUnitId('x'.repeat(256))).toBe('x'.repeat(256));
  });

  it('resolves env ids independently and treats missing/invalid values as disabled', () => {
    expect(resolveAndroidAdUnitIds({})).toEqual({});
    expect(
      resolveAndroidAdUnitIds({
        VITE_ANDROID_REWARDED_AD_UNIT_ID: '  R-1  ',
        VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID: ' I-2 ',
      }),
    ).toEqual({ rewarded: 'R-1', interstitial: 'I-2' });
    expect(resolveAndroidAdUnitIds(REWARDED_ONLY_ENV)).toEqual({ rewarded: 'R-UNIT-TEST' });
    expect(resolveAndroidAdUnitIds(INTERSTITIAL_ONLY_ENV)).toEqual({
      interstitial: 'I-UNIT-TEST',
    });
    expect(
      resolveAndroidAdUnitIds({
        VITE_ANDROID_REWARDED_AD_UNIT_ID: 'bad id',
        VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID: 'bad\nid',
      }),
    ).toEqual({});
    expect(
      resolveAndroidAdUnitIds({
        VITE_ANDROID_REWARDED_AD_UNIT_ID: '',
        VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID: 42,
      }),
    ).toEqual({});
  });

  it('stays completely hidden and inert with no valid ad unit ids, even when stored consent is granted', async () => {
    const { storage, native, career, runtime } = makeRuntime({
      initialConsent: 'granted',
      env: {},
    });
    await expect(runtime.start()).resolves.toBeUndefined();
    expect(runtime.ui.view()).toMatchObject({
      visible: false,
      adsOnly: true,
      rewarded: null,
    });
    expect(runtime.ui.view().consent).toBeUndefined();
    expect(renderCommerceSection(runtime.ui.view())).toBe('');
    runtime.ui.open();
    runtime.ui.watchRewarded();
    runtime.ui.decideConsent?.('denied');
    runtime.ui.changeConsent?.();
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.calls).toEqual([]);
    expect(career.view.meta.crystals).toBe(0);
    expect(storage.data.get(ADS_CONSENT_STORAGE_KEY)).toBe('granted');
    expect(renderCommerceSection(runtime.ui.view())).toBe('');
    runtime.dispose();

    const invalid = makeRuntime({
      initialConsent: 'granted',
      env: {
        VITE_ANDROID_REWARDED_AD_UNIT_ID: 'not valid',
        VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID: '   ',
      },
    });
    await invalid.runtime.start();
    expect(invalid.native.calls).toEqual([]);
    expect(invalid.runtime.ui.view().visible).toBe(false);
    expect(invalid.runtime.ui.view().consent).toBeUndefined();
    invalid.runtime.dispose();
  });

  it('disables rewarded capability without a rewarded id but keeps the interstitial usable after consent', async () => {
    const { native, career, runtime } = makeRuntime({
      initialConsent: 'granted',
      env: INTERSTITIAL_ONLY_ENV,
    });
    await runtime.start();
    expect(native.count('initialize')).toBe(1);
    expect(native.callsTo('initialize')[0]?.options).toEqual({ consent: true });
    expect(native.count('getStatus')).toBe(1);
    const view = runtime.ui.view();
    expect(view).toMatchObject({
      visible: true,
      status: 'unavailable',
      consent: { state: 'granted', error: null },
      rewarded: null,
      products: [],
      purchasesAvailable: false,
    });
    const html = renderCommerceSection(view);
    expect(html).toContain('Реклама и аналитика');
    expect(html).toContain('data-commerce-consent-block="granted"');
    expect(html).not.toContain('data-commerce-reward');
    expect(html).not.toContain('Смотреть рекламу');
    runtime.ui.watchRewarded();
    await flush();
    expect(native.count('showRewarded')).toBe(0);
    expect(career.view.meta.crystals).toBe(0);

    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.callsTo('showInterstitial')).toEqual([
      { method: 'showInterstitial', options: { adUnitId: 'I-UNIT-TEST' } },
    ]);
    expect(career.view.meta.crystals).toBe(0);
    runtime.dispose();
  });

  it('shows rewarded with only a rewarded id and silently skips interstitial without its id', async () => {
    const { native, career, runtime } = makeRuntime({
      initialConsent: 'granted',
      env: REWARDED_ONLY_ENV,
    });
    await runtime.start();
    const view = runtime.ui.view();
    expect(view.rewarded).toEqual({ amount: 15, busy: false, canWatch: true });
    expect(renderCommerceSection(view)).toContain('data-commerce-reward');
    runtime.notifyNaturalBreak?.();
    runtime.ui.open();
    await flush();
    expect(native.count('showInterstitial')).toBe(0);
    runtime.ui.watchRewarded();
    await flush();
    expect(native.callsTo('showRewarded')).toEqual([
      { method: 'showRewarded', options: { adUnitId: 'R-UNIT-TEST' } },
    ]);
    expect(career.view.meta.crystals).toBe(15);
    runtime.dispose();
  });
});

describe('Android explicit ad/analytics consent', () => {
  it('unset consent shows the prompt with no native initialization, no ads and no default write', async () => {
    const { storage, native, career, runtime } = makeRuntime();
    expect(runtime.ui.view().visible).toBe(false);
    expect(runtime.ui.view().consent).toBeUndefined();
    expect(renderCommerceSection(runtime.ui.view())).toBe('');
    expect(native.calls).toEqual([]);

    await runtime.start();
    expect(native.calls).toEqual([]);
    expect(storage.data.has(ADS_CONSENT_STORAGE_KEY)).toBe(false);
    const view = runtime.ui.view();
    expect(view).toMatchObject({
      visible: true,
      status: 'unavailable',
      adsOnly: true,
      purchasesAvailable: false,
      catalog: 'unavailable',
      products: [],
      rewarded: null,
      notice: null,
      restoring: false,
      balance: 0,
      consent: { state: 'prompt', error: null },
    });
    const html = renderCommerceSection(view);
    expect(html).toContain('Реклама и аналитика');
    expect(html).toContain('бесплатных кристаллов');
    expect(html).toContain('можно отказаться');
    expect(html).toContain('хранится локально');
    expect(html).toContain('изменить');
    expect(html).toContain('data-commerce-consent="granted"');
    expect(html).toContain('data-commerce-consent="denied"');
    expect(html).toContain('>Разрешить<');
    expect(html).toContain('>Отказаться<');
    expect(html).toContain('role="group"');
    expect(html).toContain('type="button"');
    for (const forbidden of [
      'data-commerce-reward',
      'Смотреть рекламу',
      'data-commerce-buy',
      'commerce-card',
      'commerce-price',
      'Купить',
      'data-commerce-consent-change',
    ]) {
      expect(html).not.toContain(forbidden);
    }

    runtime.ui.watchRewarded();
    runtime.ui.buy('crystals_80');
    runtime.ui.open();
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.calls).toEqual([]);
    expect(career.view.meta.crystals).toBe(0);
    expect(career.view.commerce).toBeUndefined();
    expect(storage.data.has(ADS_CONSENT_STORAGE_KEY)).toBe(false);
    runtime.dispose();
  });

  it('deny persists "denied", hides every ad, shows neutral status and reopens the prompt without changing the decision', async () => {
    const { storage, native, career, runtime } = makeRuntime();
    let changes = 0;
    const unsubscribe = runtime.ui.subscribe(() => {
      changes += 1;
    });
    await runtime.start();
    const before = changes;
    runtime.ui.decideConsent?.('denied');
    expect(changes).toBeGreaterThan(before);
    expect(storage.data.get(ADS_CONSENT_STORAGE_KEY)).toBe('denied');
    expect(native.calls).toEqual([]);
    let view = runtime.ui.view();
    expect(view).toMatchObject({
      visible: true,
      rewarded: null,
      consent: { state: 'denied', error: null },
    });
    let html = renderCommerceSection(view);
    expect(html).toContain('data-commerce-consent-block="denied"');
    expect(html).toContain('Вы отказались от рекламы и аналитики');
    expect(html).toContain('data-commerce-consent-change');
    expect(html).toContain('Изменить согласие');
    expect(html).toContain('role="status"');
    expect(html).not.toContain('data-commerce-consent="granted"');
    expect(html).not.toContain('data-commerce-consent="denied"');
    expect(html).not.toContain('data-commerce-reward');
    expect(html).not.toContain('Смотреть рекламу');
    expect(html).not.toContain('data-commerce-buy');

    runtime.ui.watchRewarded();
    runtime.ui.open();
    runtime.notifyNaturalBreak?.();
    runtime.ui.buy('crystals_80');
    await flush();
    expect(native.calls).toEqual([]);
    expect(career.view.meta.crystals).toBe(0);
    expect(storage.data.get(ADS_CONSENT_STORAGE_KEY)).toBe('denied');

    runtime.ui.changeConsent?.();
    expect(storage.data.get(ADS_CONSENT_STORAGE_KEY)).toBe('denied');
    view = runtime.ui.view();
    expect(view.consent).toEqual({ state: 'prompt', error: null });
    html = renderCommerceSection(view);
    expect(html).toContain('data-commerce-consent="granted"');
    expect(html).toContain('data-commerce-consent="denied"');
    expect(html).toContain('>Разрешить<');
    expect(html).toContain('>Отказаться<');
    expect(html).not.toContain('data-commerce-reward');
    expect(native.calls).toEqual([]);

    // Choosing deny again keeps the neutral status and never touches native.
    runtime.ui.decideConsent?.('denied');
    expect(storage.data.get(ADS_CONSENT_STORAGE_KEY)).toBe('denied');
    expect(runtime.ui.view().consent).toEqual({ state: 'denied', error: null });
    expect(native.calls).toEqual([]);
    unsubscribe();
    runtime.dispose();
  });

  it('allow persists "granted", initializes native once and reveals the rewarded button without duplicate init on repeat open/grant', async () => {
    const { storage, native, career, runtime } = makeRuntime();
    await runtime.start();
    expect(native.calls).toEqual([]);
    runtime.ui.decideConsent?.('granted');
    await flush();
    expect(storage.data.get(ADS_CONSENT_STORAGE_KEY)).toBe('granted');
    expect(native.callsTo('initialize')).toEqual([{ method: 'initialize', options: { consent: true } }]);
    expect(native.count('getStatus')).toBe(1);
    expect(native.count('showRewarded')).toBe(0);
    expect(native.count('showInterstitial')).toBe(0);
    const view = runtime.ui.view();
    expect(view).toMatchObject({
      visible: true,
      status: 'ready',
      adsOnly: true,
      purchasesAvailable: false,
      consent: { state: 'granted', error: null },
      rewarded: { amount: 15, busy: false, canWatch: true },
      notice: null,
    });
    const html = renderCommerceSection(view);
    expect(html).toContain('Реклама и аналитика');
    expect(html).toContain('Согласие на рекламу и аналитику получено');
    expect(html).toContain('data-commerce-consent-change');
    expect(html).toMatch(/data-commerce-reward(?!-)/);
    expect(html).toContain('Смотреть рекламу +15 ◆');
    expect(html).not.toContain('data-commerce-consent="granted"');
    expect(html).not.toContain('data-commerce-consent="denied"');
    expect(html).not.toContain('data-commerce-buy');

    // Repeated/concurrent open and start must reuse the ready adapter.
    runtime.ui.open();
    runtime.ui.open();
    void runtime.start();
    await Promise.all([runtime.start(), runtime.start()]);
    await flush();
    expect(native.count('initialize')).toBe(1);
    expect(native.count('getStatus')).toBe(1);

    // Re-allowing while already granted writes the literal again but does not
    // initialize native anew.
    runtime.ui.changeConsent?.();
    expect(runtime.ui.view().consent).toEqual({ state: 'prompt', error: null });
    expect(runtime.ui.view().rewarded).not.toBeNull();
    runtime.ui.decideConsent?.('granted');
    await flush();
    expect(storage.data.get(ADS_CONSENT_STORAGE_KEY)).toBe('granted');
    expect(native.count('initialize')).toBe(1);
    expect(runtime.ui.view().consent).toEqual({ state: 'granted', error: null });
    expect(runtime.ui.view().rewarded).toMatchObject({ canWatch: true });
    expect(career.view.meta.crystals).toBe(0);
    runtime.dispose();
  });

  it('stored granted consent initializes from start(), keeps rewarded hidden while pending and shares one attempt', async () => {
    const native = new FakeAndroidAdsNative();
    const gate = deferred<AndroidAdsPluginStatus>();
    native.on('initialize', () => gate.promise);
    const { runtime, career } = makeRuntime({
      initialConsent: 'granted',
      native,
    });
    const started = runtime.start();
    expect(runtime.ui.view().consent).toEqual({ state: 'granted', error: null });
    expect(runtime.ui.view().visible).toBe(true);
    expect(runtime.ui.view().rewarded).toBeNull();
    expect(renderCommerceSection(runtime.ui.view())).toContain('data-commerce-consent-block="granted"');
    expect(renderCommerceSection(runtime.ui.view())).not.toContain('data-commerce-reward');
    await flush();
    expect(native.count('initialize')).toBe(1);
    runtime.ui.open();
    runtime.ui.open();
    void runtime.start();
    await flush();
    expect(native.count('initialize')).toBe(1);
    expect(career.view.meta.crystals).toBe(0);

    gate.resolve(INIT_OK);
    await started;
    await flush();
    expect(native.count('initialize')).toBe(1);
    expect(native.count('getStatus')).toBe(1);
    expect(runtime.ui.view()).toMatchObject({
      status: 'ready',
      rewarded: { amount: 15, busy: false, canWatch: true },
      consent: { state: 'granted', error: null },
    });
    runtime.dispose();
  });

  it('treats invalid stored consent as a prompt, never as consent and never rewrites it implicitly', async () => {
    for (const raw of ['true', 'GRANTED', 'yes', ' granted ', '{"consent":true}']) {
      const { storage, native, runtime } = makeRuntime({ initialConsent: raw });
      await runtime.start();
      expect(native.calls, raw).toEqual([]);
      expect(runtime.ui.view().consent, raw).toEqual({ state: 'prompt', error: null });
      expect(runtime.ui.view().rewarded).toBeNull();
      expect(storage.data.get(ADS_CONSENT_STORAGE_KEY)).toBe(raw);
      runtime.ui.watchRewarded();
      runtime.notifyNaturalBreak?.();
      await flush();
      expect(native.calls).toEqual([]);
      runtime.dispose();
    }
  });

  it('fails closed on unreadable storage with a safe error and no native initialization', async () => {
    const storage = new FakeStorage();
    storage.data.set(ADS_CONSENT_STORAGE_KEY, 'granted');
    storage.failReads = true;
    const { native, runtime, career } = makeRuntime({ storage, initialConsent: undefined });
    await runtime.start();
    expect(native.calls).toEqual([]);
    const view = runtime.ui.view();
    expect(view.consent).toEqual({ state: 'prompt', error: ANDROID_CONSENT_STORAGE_READ_ERROR });
    expect(view.rewarded).toBeNull();
    expect(view.notice).toBeNull();
    const html = renderCommerceSection(view);
    expect(html).toContain('role="alert"');
    expect(html).toContain(ANDROID_CONSENT_STORAGE_READ_ERROR);
    expect(html).not.toContain('RAW_STORAGE_SECRET');
    expect(html).not.toContain('<script>');
    expect(html).toContain('data-commerce-consent="granted"');
    expect(html).not.toContain('data-commerce-reward');
    runtime.ui.watchRewarded();
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.calls).toEqual([]);
    expect(career.view.meta.crystals).toBe(0);
    expect(storage.data.get(ADS_CONSENT_STORAGE_KEY)).toBe('granted');
    runtime.dispose();
  });

  it('does not count a failed consent write as granted, shows a safe alert and recovers on retry', async () => {
    const storage = new FakeStorage();
    storage.failWrites = true;
    const { native, runtime, career } = makeRuntime({ storage });
    await runtime.start();
    runtime.ui.decideConsent?.('granted');
    await flush();
    expect(native.calls).toEqual([]);
    expect(storage.data.has(ADS_CONSENT_STORAGE_KEY)).toBe(false);
    let view = runtime.ui.view();
    expect(view.consent).toEqual({ state: 'prompt', error: ANDROID_CONSENT_WRITE_GRANT_ERROR });
    expect(view.rewarded).toBeNull();
    const html = renderCommerceSection(view);
    expect(html).toContain('role="alert"');
    expect(html).toContain(ANDROID_CONSENT_WRITE_GRANT_ERROR);
    expect(html).not.toContain('RAW_STORAGE_SECRET');
    expect(html).toContain('data-commerce-consent="granted"');
    expect(html).not.toContain('data-commerce-reward');
    runtime.ui.watchRewarded();
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.calls).toEqual([]);
    expect(career.view.meta.crystals).toBe(0);

    storage.failWrites = false;
    runtime.ui.decideConsent?.('granted');
    await flush();
    expect(storage.data.get(ADS_CONSENT_STORAGE_KEY)).toBe('granted');
    view = runtime.ui.view();
    expect(view.consent).toEqual({ state: 'granted', error: null });
    expect(view.rewarded).toMatchObject({ canWatch: true });
    expect(native.count('initialize')).toBe(1);
    expect(renderCommerceSection(view)).not.toContain('role="alert"');
    runtime.dispose();
  });

  it('revokes ads immediately when persisting an explicit refusal fails', async () => {
    const { storage, native, runtime } = makeRuntime({ initialConsent: 'granted' });
    await runtime.start();
    expect(runtime.ui.view().rewarded).not.toBeNull();
    storage.failWrites = true;
    runtime.ui.decideConsent?.('denied');
    await flush();
    expect(runtime.ui.view().consent).toEqual({
      state: 'denied',
      error: ANDROID_CONSENT_WRITE_DENY_ERROR,
    });
    expect(runtime.ui.view().rewarded).toBeNull();
    const html = renderCommerceSection(runtime.ui.view());
    expect(html).toContain('role="alert"');
    expect(html).toContain(ANDROID_CONSENT_WRITE_DENY_ERROR);
    expect(html).not.toContain('data-commerce-reward');
    expect(html).not.toContain('RAW_STORAGE_SECRET');
    runtime.ui.watchRewarded();
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.count('showRewarded')).toBe(0);
    expect(native.count('showInterstitial')).toBe(0);
    runtime.dispose();
  });

  it('fails closed without storage and keeps the Android composition out of other platform entries', async () => {
    const native = new FakeAndroidAdsNative();
    const career = new CareerStore(new FakeStorage(), { now: () => NOW });
    const runtime = createAndroidCommerce(
      { career },
      { native, env: FULL_ENV, createRequestId: () => 'req-no-storage' },
    );
    await runtime.start();
    expect(native.calls).toEqual([]);
    expect(runtime.ui.view().consent).toEqual({
      state: 'prompt',
      error: ANDROID_CONSENT_STORAGE_UNAVAILABLE_ERROR,
    });
    expect(renderCommerceSection(runtime.ui.view())).toContain('role="alert"');
    expect(runtime.ui.view().rewarded).toBeNull();
    runtime.ui.decideConsent?.('granted');
    await flush();
    expect(native.calls).toEqual([]);
    runtime.dispose();
  });

  it('observes AndroidSyncStorage-style background write rejections and fails closed for the consent key', async () => {
    const storage = new ObservableFakeStorage();
    const { native, runtime, career } = makeRuntime({ storage });
    await runtime.start();
    runtime.ui.decideConsent?.('granted');
    await flush();
    expect(native.count('initialize')).toBe(1);
    expect(runtime.ui.view()).toMatchObject({
      status: 'ready',
      consent: { state: 'granted', error: null },
      rewarded: { amount: 15, canWatch: true },
    });

    // A rejected write of some other key is not a consent failure.
    storage.simulateRejectedWrite('sector09.music');
    await flush();
    expect(runtime.ui.view().consent).toEqual({ state: 'granted', error: null });
    expect(runtime.ui.view().rewarded).toMatchObject({ canWatch: true });

    // AndroidSyncStorage keeps the optimistic cache value after a rejected
    // Preferences write; the composition must still stop trusting it.
    storage.simulateRejectedWrite(ADS_CONSENT_STORAGE_KEY);
    await flush();
    expect(storage.data.get(ADS_CONSENT_STORAGE_KEY)).toBe('granted');
    expect(runtime.ui.view().consent).toEqual({
      state: 'prompt',
      error: ANDROID_CONSENT_WRITE_REJECTED_ERROR,
    });
    expect(runtime.ui.view().rewarded).toBeNull();
    const html = renderCommerceSection(runtime.ui.view());
    expect(html).toContain('role="alert"');
    expect(html).toContain(ANDROID_CONSENT_WRITE_REJECTED_ERROR);
    expect(html).not.toContain('data-commerce-reward');
    runtime.ui.watchRewarded();
    runtime.ui.open();
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.count('showRewarded')).toBe(0);
    expect(native.count('showInterstitial')).toBe(0);
    expect(career.view.meta.crystals).toBe(0);

    // The user can retry explicitly; the revoked adapter initializes once again.
    runtime.ui.decideConsent?.('granted');
    await flush();
    expect(native.count('initialize')).toBe(2);
    expect(runtime.ui.view()).toMatchObject({
      status: 'ready',
      consent: { state: 'granted', error: null },
      rewarded: { amount: 15, canWatch: true },
    });
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    runtime.dispose();
    expect(storage.listeners.size).toBe(0);
    storage.simulateRejectedWrite(ADS_CONSENT_STORAGE_KEY);
    await flush();
    runtime.dispose();
  });

  it('keeps ads off and reports a safe error when a persisted refusal is rejected in the background', async () => {
    const storage = new ObservableFakeStorage();
    const { native, runtime } = makeRuntime({ storage });
    await runtime.start();
    runtime.ui.decideConsent?.('denied');
    await flush();
    expect(runtime.ui.view().consent).toEqual({ state: 'denied', error: null });
    storage.simulateRejectedWrite(ADS_CONSENT_STORAGE_KEY);
    await flush();
    expect(runtime.ui.view().consent).toEqual({
      state: 'denied',
      error: ANDROID_CONSENT_WRITE_DENY_ERROR,
    });
    expect(runtime.ui.view().rewarded).toBeNull();
    expect(native.calls).toEqual([]);
    runtime.dispose();
    expect(storage.listeners.size).toBe(0);
  });
});

describe('Android rewarded ads and ledger', () => {
  it('grants +15 once only for completed and persists reward:<requestId> through the existing ledger', async () => {
    const { native, career, runtime, storage } = await readyRuntime();
    expect(native.count('showRewarded')).toBe(0);
    expect(career.view.meta.crystals).toBe(0);

    runtime.ui.watchRewarded();
    await flush();
    expect(native.callsTo('showRewarded')).toEqual([
      { method: 'showRewarded', options: { adUnitId: 'R-UNIT-TEST' } },
    ]);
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
    expect(runtime.ui.view().notice).toEqual({
      tone: 'success',
      message: 'Награда +15 ◆ начислена.',
    });
    expect(runtime.ui.view().balance).toBe(15);
    expect(renderCommerceSection(runtime.ui.view())).toContain('◆</span> <b>15</b>');
    const saved = storage.getItem(CAREER_PROFILE_KEY) ?? '';
    expect(saved).toContain('reward:req-1');
    expect(saved).toContain('rewarded_ad');
    expect(native.count('showInterstitial')).toBe(0);
    runtime.dispose();
  });

  it('grants nothing for dismissed, malformed or failed outcomes and recovers for completed', async () => {
    const { native, career, runtime } = await readyRuntime();
    native.on('showRewarded', () => ({ completed: false, dismissed: true }));
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(career.view.commerce).toBeUndefined();
    expect(runtime.ui.view().notice).toEqual({
      tone: 'info',
      message: 'Реклама закрыта досрочно. Награда не начислена.',
    });
    expect(runtime.ui.view().rewarded).toMatchObject({ busy: false, canWatch: true });

    native.on('showRewarded', () => Promise.reject(nativeRejection('rewarded_load_failed')));
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(career.view.commerce).toBeUndefined();
    expect(runtime.ui.view().notice).toEqual({
      tone: 'error',
      message: 'Не удалось показать рекламу. Награда не начислена.',
    });
    expect(JSON.stringify(runtime.ui.view())).not.toContain('raw sdk payload');

    native.on('showRewarded', () => ({ completed: false, dismissed: false }));
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(runtime.ui.view().notice).toEqual({
      tone: 'error',
      message: 'Не удалось показать рекламу. Награда не начислена.',
    });

    native.on('showRewarded', () => ({
      completed: true,
      dismissed: true,
      rewardType: 'raw reward payload',
      rewardAmount: 9999,
    }));
    runtime.ui.watchRewarded();
    await flush();
    expect(native.count('showRewarded')).toBe(4);
    expect(career.view.meta.crystals).toBe(15);
    expect(career.view.commerce?.transactions).toHaveLength(1);
    expect(career.view.commerce?.transactions[0]?.transactionId).toBe('reward:req-4');
    expect(JSON.stringify(runtime.ui.view())).not.toContain('raw reward payload');
    expect(runtime.ui.view().rewarded).toMatchObject({ busy: false, canWatch: true });
    runtime.dispose();
  });

  it('does not double-grant the same requestId on the same adapter or after reload with the durable ledger', async () => {
    const storage = new FakeStorage();
    const fixed = 'same-request';
    const first = makeRuntime({
      storage,
      initialConsent: 'granted',
      overrides: { createRequestId: () => fixed },
    });
    await first.runtime.start();
    first.runtime.ui.watchRewarded();
    await flush();
    expect(first.career.view.meta.crystals).toBe(15);
    expect(first.native.count('showRewarded')).toBe(1);
    expect(first.career.view.commerce?.transactions).toHaveLength(1);

    first.runtime.ui.watchRewarded();
    await flush();
    expect(first.native.count('showRewarded')).toBe(1);
    expect(first.career.view.meta.crystals).toBe(15);
    expect(first.career.view.commerce?.transactions).toHaveLength(1);
    first.runtime.dispose();

    const reloaded = makeRuntime({
      storage,
      initialConsent: 'granted',
      overrides: { createRequestId: () => fixed },
    });
    await reloaded.runtime.start();
    expect(reloaded.career.view.meta.crystals).toBe(15);
    expect(reloaded.native.count('initialize')).toBe(1);
    reloaded.runtime.ui.watchRewarded();
    await flush();
    expect(reloaded.native.count('showRewarded')).toBe(1);
    expect(reloaded.career.view.meta.crystals).toBe(15);
    expect(reloaded.career.view.commerce?.transactions).toHaveLength(1);
    expect(reloaded.runtime.ui.view().notice).toEqual({
      tone: 'info',
      message: 'Награда за этот запрос уже начислена.',
    });
    reloaded.runtime.dispose();
  });

  it('ignores repeated clicks while a rewarded ad is pending and disposes in-flight work without a grant', async () => {
    const native = new FakeAndroidAdsNative();
    const pending = deferred<AndroidAdsRewardedResponse>();
    native.on('showRewarded', () => pending.promise);
    const { runtime, career } = await readyRuntime({ native });
    runtime.ui.watchRewarded();
    runtime.ui.watchRewarded();
    expect(native.count('showRewarded')).toBe(1);
    expect(runtime.ui.view().rewarded).toMatchObject({ busy: true, canWatch: false });
    expect(renderCommerceSection(runtime.ui.view())).toMatch(/data-commerce-reward[^>]*disabled/);
    expect(runtime.ui.view().notice).toEqual({ tone: 'busy', message: 'Показ рекламы…' });

    // A natural break while a rewarded ad is pending must not open a second fullscreen ad.
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.count('showInterstitial')).toBe(0);

    pending.resolve({ completed: true, dismissed: true, rewardType: 'crystals', rewardAmount: 15 });
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    expect(runtime.ui.view().rewarded).toMatchObject({ busy: false, canWatch: true });

    const blocked = deferred<AndroidAdsRewardedResponse>();
    native.on('showRewarded', () => blocked.promise);
    runtime.ui.watchRewarded();
    expect(runtime.ui.view().rewarded).toMatchObject({ busy: true, canWatch: false });
    runtime.dispose();
    expect(runtime.ui.view().rewarded).toBeNull();
    blocked.resolve({ completed: true, dismissed: true });
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    expect(career.view.commerce?.transactions).toHaveLength(1);
    runtime.dispose();
  });

  it('hides ads when native initialization fails or is unavailable, stays boot-safe and retries only on a later open', async () => {
    const native = new FakeAndroidAdsNative();
    native.on('initialize', () => Promise.reject(nativeRejection('ads_init_failed', 'raw native error')));
    const { runtime, career, storage } = makeRuntime({ initialConsent: 'granted', native });
    await expect(runtime.start()).resolves.toBeUndefined();
    expect(native.count('initialize')).toBe(1);
    expect(native.count('getStatus')).toBe(0);
    expect(runtime.ui.view()).toMatchObject({
      visible: true,
      status: 'unavailable',
      rewarded: null,
      consent: { state: 'granted', error: null },
    });
    const html = renderCommerceSection(runtime.ui.view());
    expect(html).toContain('data-commerce-consent-block="granted"');
    expect(html).not.toContain('data-commerce-reward');
    expect(html).not.toContain('Смотреть рекламу');
    expect(JSON.stringify(runtime.ui.view())).not.toContain('raw native error');
    runtime.ui.watchRewarded();
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.count('showRewarded')).toBe(0);
    expect(native.count('showInterstitial')).toBe(0);
    expect(career.view.meta.crystals).toBe(0);

    // A deliberate later store open retries a failed attempt exactly once.
    runtime.ui.open();
    runtime.ui.open();
    await flush();
    expect(native.count('initialize')).toBe(2);
    expect(runtime.ui.view().rewarded).toBeNull();

    native.on('initialize', () => INIT_OK);
    runtime.ui.open();
    await flush();
    expect(native.count('initialize')).toBe(3);
    expect(native.count('getStatus')).toBe(1);
    expect(runtime.ui.view().rewarded).toMatchObject({ amount: 15, canWatch: true });
    expect(storage.data.get(ADS_CONSENT_STORAGE_KEY)).toBe('granted');
    runtime.dispose();

    const nullRuntime = createAndroidCommerce(
      {
        career: new CareerStore(new FakeStorage(), { now: () => NOW }),
        storage: new FakeStorage(),
      },
      { native: null, env: FULL_ENV },
    );
    await nullRuntime.start();
    nullRuntime.ui.decideConsent?.('granted');
    await flush();
    expect(nullRuntime.ui.view().rewarded).toBeNull();
    expect(nullRuntime.ui.view().consent).toEqual({ state: 'granted', error: null });
    nullRuntime.dispose();
  });
});

describe('Android consent lifecycle and disposal', () => {
  it('granted→denied revokes pending rewarded, hides ads and later granted reinitializes exactly once', async () => {
    const native = new FakeAndroidAdsNative();
    const activity: boolean[] = [];
    const { storage, career, runtime } = await readyRuntime({
      native,
      createOptions: { onAdActivity: (active) => activity.push(active) },
    });
    expect(native.count('initialize')).toBe(1);
    expect(activity).toEqual([]);

    // Reopening the choice without choosing keeps the current granted state.
    runtime.ui.changeConsent?.();
    expect(runtime.ui.view().consent).toEqual({ state: 'prompt', error: null });
    expect(runtime.ui.view().rewarded).toMatchObject({ canWatch: true });
    expect(native.count('initialize')).toBe(1);
    runtime.ui.decideConsent?.('granted');
    await flush();
    expect(runtime.ui.view().consent).toEqual({ state: 'granted', error: null });
    expect(native.count('initialize')).toBe(1);

    const pending = deferred<AndroidAdsRewardedResponse>();
    native.on('showRewarded', () => pending.promise);
    runtime.ui.watchRewarded();
    expect(native.count('showRewarded')).toBe(1);
    expect(activity).toEqual([true]);
    expect(runtime.ui.view().rewarded).toMatchObject({ busy: true, canWatch: false });

    runtime.ui.decideConsent?.('denied');
    await flush();
    expect(storage.data.get(ADS_CONSENT_STORAGE_KEY)).toBe('denied');
    expect(activity).toEqual([true, false]);
    expect(career.view.meta.crystals).toBe(0);
    expect(career.view.commerce).toBeUndefined();
    expect(runtime.ui.view().consent).toEqual({ state: 'denied', error: null });
    expect(runtime.ui.view().rewarded).toBeNull();
    expect(renderCommerceSection(runtime.ui.view())).not.toContain('data-commerce-reward');
    expect(native.count('initialize')).toBe(1);
    expect(native.callsTo('initialize')).toEqual([{ method: 'initialize', options: { consent: true } }]);

    // Late native completion after revocation is ignored.
    pending.resolve({ completed: true, dismissed: true });
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(career.view.commerce).toBeUndefined();
    const callsAfterDeny = native.calls.length;
    runtime.ui.watchRewarded();
    runtime.ui.open();
    runtime.notifyNaturalBreak?.();
    runtime.ui.buy('crystals_80');
    await flush();
    expect(native.calls.length).toBe(callsAfterDeny);
    expect(native.count('showInterstitial')).toBe(0);
    expect(activity).toEqual([true, false]);
    expect(career.view.meta.crystals).toBe(0);

    // Explicitly allowing again initializes the adapter once for the new grant.
    runtime.ui.decideConsent?.('granted');
    await flush();
    expect(storage.data.get(ADS_CONSENT_STORAGE_KEY)).toBe('granted');
    expect(native.count('initialize')).toBe(2);
    expect(
      native
        .callsTo('initialize')
        .every((call) => isRecord(call.options) && call.options['consent'] === true),
    ).toBe(true);
    expect(runtime.ui.view()).toMatchObject({
      status: 'ready',
      consent: { state: 'granted', error: null },
      rewarded: { amount: 15, busy: false, canWatch: true },
    });
    runtime.ui.open();
    await flush();
    expect(native.count('initialize')).toBe(2);

    native.on('showRewarded', () => ({ completed: true, dismissed: true }));
    runtime.ui.watchRewarded();
    await flush();
    expect(native.count('showRewarded')).toBe(2);
    expect(career.view.meta.crystals).toBe(15);
    expect(career.view.commerce?.transactions).toHaveLength(1);
    expect(career.view.commerce?.transactions[0]?.transactionId).toBe('reward:req-2');
    expect(activity).toEqual([true, false, true, false]);
    runtime.dispose();
  });

  it('handles a rapid granted→denied→granted race during pending native init without leaving ads stuck unavailable', async () => {
    const native = new FakeAndroidAdsNative();
    let initializeAttempt = 0;
    const first = deferred<AndroidAdsPluginStatus>();
    native.on('initialize', () => {
      initializeAttempt += 1;
      return initializeAttempt === 1 ? first.promise : INIT_OK;
    });
    const { runtime, career } = makeRuntime({ initialConsent: 'granted', native });
    const started = runtime.start();
    await flush(20);
    expect(native.count('initialize')).toBe(1);
    runtime.ui.decideConsent?.('denied');
    runtime.ui.decideConsent?.('granted');
    await started;
    await flush();
    expect(native.count('initialize')).toBe(2);
    expect(
      native
        .callsTo('initialize')
        .every((call) => isRecord(call.options) && call.options['consent'] === true),
    ).toBe(true);
    expect(runtime.ui.view().rewarded).toMatchObject({ amount: 15, canWatch: true });
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    runtime.dispose();
  });

  it('disposes listeners and the adapter, releases pending fullscreen activity and blocks further consent/ads calls', async () => {
    const native = new FakeAndroidAdsNative();
    const pending = deferred<AndroidAdsRewardedResponse>();
    native.on('showRewarded', () => pending.promise);
    const activity: boolean[] = [];
    const { runtime, career } = await readyRuntime({
      native,
      createOptions: { onAdActivity: (active) => activity.push(active) },
    });
    let changes = 0;
    runtime.ui.subscribe(() => {
      changes += 1;
    });
    runtime.ui.watchRewarded();
    expect(activity).toEqual([true]);
    expect(changes).toBeGreaterThan(0);
    runtime.dispose();
    expect(activity).toEqual([true, false]);
    expect(runtime.ui.view().rewarded).toBeNull();
    expect(runtime.ui.view().visible).toBe(false);
    expect(renderCommerceSection(runtime.ui.view())).toBe('');
    const changesAtDispose = changes;
    pending.resolve({ completed: true, dismissed: true });
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(career.view.commerce).toBeUndefined();
    expect(changes).toBe(changesAtDispose);

    const callsAtDispose = native.calls.length;
    runtime.ui.open();
    runtime.ui.watchRewarded();
    runtime.ui.decideConsent?.('granted');
    runtime.ui.decideConsent?.('denied');
    runtime.ui.changeConsent?.();
    runtime.notifyNaturalBreak?.();
    await runtime.start();
    await flush();
    expect(native.calls.length).toBe(callsAtDispose);
    expect(() => runtime.dispose()).not.toThrow();
    const unsubscribe = runtime.ui.subscribe(() => {});
    unsubscribe();
  });
});

describe('Android interstitial on natural breaks', () => {
  it('shows only through notifyNaturalBreak in the safe menu, respects cooldown and reports ad activity', async () => {
    let now = 1_000_000;
    let safe = false;
    const activity: boolean[] = [];
    const { native, career, runtime } = await readyRuntime({
      overrides: { now: () => now },
      createOptions: {
        isSafeToShowInterstitial: () => safe,
        onAdActivity: (active) => activity.push(active),
      },
    });
    expect(native.count('showInterstitial')).toBe(0);
    expect(activity).toEqual([]);

    // Boot, store open and rewarded clicks never trigger an interstitial.
    runtime.ui.open();
    await flush();
    expect(native.count('showInterstitial')).toBe(0);
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    expect(native.count('showInterstitial')).toBe(0);
    expect(native.count('showRewarded')).toBe(1);
    activity.length = 0;

    // Loading / active battle / pause: app gate false → no native call.
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.count('showInterstitial')).toBe(0);
    expect(activity).toEqual([]);

    // Returned to menu after a match: gate true → interstitial.
    safe = true;
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.callsTo('showInterstitial')).toEqual([
      { method: 'showInterstitial', options: { adUnitId: 'I-UNIT-TEST' } },
    ]);
    expect(activity).toEqual([true, false]);
    expect(runtime.ui.view().notice).toEqual({
      tone: 'success',
      message: 'Награда +15 ◆ начислена.',
    });

    // Immediate and 179_999 ms later breaks are skipped by cooldown.
    runtime.notifyNaturalBreak?.();
    await flush();
    now += 179_999;
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.count('showInterstitial')).toBe(1);
    expect(activity).toEqual([true, false]);

    now += 1;
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.count('showInterstitial')).toBe(2);
    expect(activity).toEqual([true, false, true, false]);
    expect(runtime.ui.view().rewarded).toMatchObject({ amount: 15, canWatch: true });
    runtime.dispose();
  });

  it('swallows rejected interstitials, consumes cooldown and keeps the store and rewarded usable', async () => {
    let now = 2_000_000;
    const activity: boolean[] = [];
    const { native, career, runtime } = await readyRuntime({
      overrides: { now: () => now },
      createOptions: { onAdActivity: (active) => activity.push(active) },
    });
    native.on('showInterstitial', () => Promise.reject(nativeRejection('interstitial_load_failed')));
    expect(() => runtime.notifyNaturalBreak?.()).not.toThrow();
    await flush();
    expect(native.count('showInterstitial')).toBe(1);
    expect(activity).toEqual([true, false]);
    expect(runtime.ui.view().notice).toBeNull();
    expect(runtime.ui.view().rewarded).toMatchObject({ busy: false, canWatch: true });
    expect(JSON.stringify(runtime.ui.view())).not.toContain('raw sdk payload');

    // Failed dispatched attempt still consumes the cooldown.
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.count('showInterstitial')).toBe(1);
    expect(activity).toEqual([true, false]);

    now += 180_000;
    native.on('showInterstitial', () => ({ shown: true, dismissed: true }));
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(native.count('showInterstitial')).toBe(2);
    expect(activity).toEqual([true, false, true, false]);

    // The store and rewarded remain usable after a failed interstitial.
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    expect(runtime.ui.view().notice).toEqual({
      tone: 'success',
      message: 'Награда +15 ◆ начислена.',
    });
    runtime.dispose();
  });
});
