import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CareerStore } from '../features/career/career.store';
import type { CareerStorage } from '../features/career/career.store';
import { createAndroidCommerce } from './commerce-android';
import type { AndroidAdsEnvLike } from './commerce-android';

const core = vi.hoisted(() => {
  const state: {
    nativePlatform: boolean;
    platform: string;
    pluginAvailable: boolean;
    registerCalls: Array<{ name: string; implementations: unknown }>;
    nativeCalls: string[];
    initializeOptions: unknown[];
  } = {
    nativePlatform: true,
    platform: 'android',
    pluginAvailable: true,
    registerCalls: [],
    nativeCalls: [],
    initializeOptions: [],
  };
  return state;
});

vi.mock('@capacitor/core', () => {
  const native = {
    initialize: (options: unknown) => {
      core.nativeCalls.push('initialize');
      core.initializeOptions.push(options);
      return Promise.resolve({
        adsInitialized: true,
        consentGranted: true,
        trackerConfigured: false,
        trackerInitialized: false,
        status: 'initialized',
      });
    },
    getStatus: () => {
      core.nativeCalls.push('getStatus');
      return Promise.resolve({
        adsInitialized: true,
        consentGranted: true,
        trackerConfigured: false,
        trackerInitialized: false,
        status: 'ok',
        rewardedBusy: false,
        interstitialBusy: false,
        bannerVisible: false,
        bannerLoading: false,
      });
    },
    showRewarded: (options: unknown) => {
      core.nativeCalls.push('showRewarded');
      core.initializeOptions.push(options);
      return Promise.resolve({ completed: true, dismissed: true, rewardType: 'crystals', rewardAmount: 15 });
    },
    showInterstitial: (options: unknown) => {
      core.nativeCalls.push('showInterstitial');
      core.initializeOptions.push(options);
      return Promise.resolve({ shown: true, dismissed: true });
    },
    showBanner: () => Promise.resolve({ loaded: true, position: 'bottom' }),
    hideBanner: () => Promise.resolve({ hidden: true }),
  };
  return {
    Capacitor: {
      getPlatform: () => core.platform,
      isNativePlatform: () => core.nativePlatform,
      isPluginAvailable: (name: string) => core.pluginAvailable && name === 'Sector07Ads',
    },
    registerPlugin: (name: string, implementations?: unknown) => {
      core.registerCalls.push({ name, implementations });
      return native;
    },
  };
});

class MemoryStorage implements CareerStorage {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (value === '') this.data.delete(key);
    else this.data.set(key, value);
  }
}

const ENV: AndroidAdsEnvLike = Object.freeze({
  VITE_ANDROID_REWARDED_AD_UNIT_ID: 'R-NATIVE-UNIT',
  VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID: 'I-NATIVE-UNIT',
});

async function flush(rounds = 80): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

beforeEach(() => {
  core.nativePlatform = true;
  core.platform = 'android';
  core.pluginAvailable = true;
  core.registerCalls = [];
  core.nativeCalls = [];
  core.initializeOptions = [];
});

describe('Android commerce default official Sector07Ads registration', () => {
  it('registers lazily only after explicit granted consent and drives the real adapter against the registered proxy', async () => {
    const storage = new MemoryStorage();
    const career = new CareerStore(storage, { now: () => 1_000 });
    const runtime = createAndroidCommerce(
      { career, storage },
      { env: ENV, createRequestId: () => 'req-register' },
    );
    expect(core.registerCalls).toEqual([]);
    expect(core.nativeCalls).toEqual([]);
    await runtime.start();
    expect(core.registerCalls).toEqual([]);
    expect(core.nativeCalls).toEqual([]);
    expect(runtime.ui.view().consent).toEqual({ state: 'prompt', error: null });

    runtime.ui.decideConsent?.('granted');
    await flush();
    expect(core.registerCalls).toEqual([{ name: 'Sector07Ads', implementations: undefined }]);
    expect(core.nativeCalls).toEqual(['initialize', 'getStatus']);
    expect(core.initializeOptions).toEqual([{ consent: true }]);
    expect(runtime.ui.view().rewarded).toMatchObject({ amount: 15, canWatch: true });

    runtime.ui.watchRewarded();
    await flush();
    expect(core.nativeCalls).toEqual(['initialize', 'getStatus', 'showRewarded']);
    expect(career.view.meta.crystals).toBe(15);
    expect(career.view.commerce?.transactions[0]?.transactionId).toBe('reward:req-register');
    expect(storage.getItem('sector07.ads.consent.v1')).toBe('granted');
    runtime.dispose();
  });

  it('reports native_unavailable safely when the official plugin bridge is missing on a non-native runtime', async () => {
    core.nativePlatform = false;
    core.platform = 'web';
    const storage = new MemoryStorage();
    const career = new CareerStore(storage, { now: () => 1_000 });
    const runtime = createAndroidCommerce({ career, storage }, { env: ENV });
    await runtime.start();
    runtime.ui.decideConsent?.('granted');
    await flush();
    expect(core.registerCalls).toEqual([]);
    expect(core.nativeCalls).toEqual([]);
    expect(runtime.ui.view().rewarded).toBeNull();
    expect(runtime.ui.view().consent).toEqual({ state: 'granted', error: null });
    runtime.ui.watchRewarded();
    await flush();
    expect(core.nativeCalls).toEqual([]);
    expect(career.view.meta.crystals).toBe(0);
    runtime.dispose();
  });
});
