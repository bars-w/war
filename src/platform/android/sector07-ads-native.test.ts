import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AndroidAdsAdapter } from './android-ads-adapter';
import {
  ANDROID_ADS_PLUGIN_NAME,
  isAndroidAdsNative,
  loadOfficialAndroidAdsNative,
} from './sector07-ads-native';
import type {
  AndroidAdsBannerResponse,
  AndroidAdsHideBannerResponse,
  AndroidAdsInitializeOptions,
  AndroidAdsInterstitialResponse,
  AndroidAdsNative,
  AndroidAdsPluginStatus,
  AndroidAdsRewardedResponse,
  AndroidAdsStatus,
} from './sector07-ads-native';

const SECRET = 'RAW_SECRET_TOKEN_9f3a';

const core = vi.hoisted(() => {
  const state: {
    platform: string;
    nativePlatform: boolean;
    pluginAvailable: boolean;
    throwOnRegister: boolean;
    registerCalls: { name: string; implementations: unknown }[];
    proxy: unknown;
  } = {
    platform: 'android',
    nativePlatform: true,
    pluginAvailable: true,
    throwOnRegister: false,
    registerCalls: [],
    proxy: null,
  };
  return state;
});

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    getPlatform: () => core.platform,
    isNativePlatform: () => core.nativePlatform,
    isPluginAvailable: (name: string) => core.pluginAvailable && name === 'Sector07Ads',
  },
  registerPlugin: (name: string, implementations?: unknown) => {
    core.registerCalls.push({ name, implementations });
    if (core.throwOnRegister) throw new Error(SECRET);
    return core.proxy;
  },
}));

const INIT_OK: AndroidAdsPluginStatus = {
  adsInitialized: true,
  consentGranted: true,
  trackerConfigured: false,
  trackerInitialized: false,
  status: 'initialized',
};

const STATUS_OK: AndroidAdsStatus = {
  ...INIT_OK,
  status: 'ok',
  rewardedBusy: false,
  interstitialBusy: false,
  bannerVisible: false,
  bannerLoading: false,
};

interface RegisteredProbe {
  readonly native: AndroidAdsNative;
  readonly counts: {
    initialize: number;
    getStatus: number;
    showRewarded: number;
    showInterstitial: number;
    showBanner: number;
    hideBanner: number;
  };
  readonly initializeOptions: AndroidAdsInitializeOptions[];
}

function createRegisteredProbe(): RegisteredProbe {
  const counts = {
    initialize: 0,
    getStatus: 0,
    showRewarded: 0,
    showInterstitial: 0,
    showBanner: 0,
    hideBanner: 0,
  };
  const initializeOptions: AndroidAdsInitializeOptions[] = [];
  const native: AndroidAdsNative = {
    initialize: (options: AndroidAdsInitializeOptions): Promise<AndroidAdsPluginStatus> => {
      counts.initialize += 1;
      initializeOptions.push(options);
      return Promise.resolve(INIT_OK);
    },
    getStatus: (): Promise<AndroidAdsStatus> => {
      counts.getStatus += 1;
      return Promise.resolve(STATUS_OK);
    },
    showRewarded: (_options: { adUnitId: string }): Promise<AndroidAdsRewardedResponse> => {
      counts.showRewarded += 1;
      return Promise.resolve({ completed: true, dismissed: true, rewardType: 'test', rewardAmount: 1 });
    },
    showInterstitial: (_options: { adUnitId: string }): Promise<AndroidAdsInterstitialResponse> => {
      counts.showInterstitial += 1;
      return Promise.resolve({ shown: true, dismissed: true });
    },
    showBanner: (_options: {
      adUnitId: string;
      position?: 'top' | 'bottom';
    }): Promise<AndroidAdsBannerResponse> => {
      counts.showBanner += 1;
      return Promise.resolve({ loaded: true, position: 'bottom' });
    },
    hideBanner: (): Promise<AndroidAdsHideBannerResponse> => {
      counts.hideBanner += 1;
      return Promise.resolve({ hidden: true });
    },
  };
  return { native, counts, initializeOptions };
}

let registered: RegisteredProbe;

beforeEach(() => {
  core.platform = 'android';
  core.nativePlatform = true;
  core.pluginAvailable = true;
  core.throwOnRegister = false;
  core.registerCalls = [];
  registered = createRegisteredProbe();
  core.proxy = registered.native;
  vi.clearAllMocks();
});

describe('official Sector07Ads registration port', () => {
  it('exposes the exact native plugin name used by @CapacitorPlugin', () => {
    expect(ANDROID_ADS_PLUGIN_NAME).toBe('Sector07Ads');
  });

  it('returns the registered proxy on native Android when the plugin header is present', async () => {
    const native = await loadOfficialAndroidAdsNative();
    expect(native).toBe(registered.native);
    expect(core.registerCalls).toEqual([{ name: 'Sector07Ads', implementations: undefined }]);
  });

  it('does not call registerPlugin on web or non-Android runtimes', async () => {
    core.nativePlatform = false;
    core.platform = 'web';
    expect(await loadOfficialAndroidAdsNative()).toBeNull();
    core.nativePlatform = true;
    core.platform = 'ios';
    expect(await loadOfficialAndroidAdsNative()).toBeNull();
    expect(core.registerCalls).toEqual([]);
  });

  it('does not call registerPlugin when the native Android bridge has no Sector07Ads header', async () => {
    core.pluginAvailable = false;
    expect(await loadOfficialAndroidAdsNative()).toBeNull();
    expect(core.registerCalls).toEqual([]);
  });

  it('returns null when registerPlugin throws, a proxy is malformed or a probe throws', async () => {
    core.throwOnRegister = true;
    expect(await loadOfficialAndroidAdsNative()).toBeNull();
    core.throwOnRegister = false;
    expect(core.registerCalls).toHaveLength(1);

    core.proxy = { initialize: vi.fn() };
    expect(await loadOfficialAndroidAdsNative()).toBeNull();

    core.proxy = registered.native;
    core.pluginAvailable = false;
    expect(await loadOfficialAndroidAdsNative()).toBeNull();
  });

  it('accepts only objects with all six callable native methods', () => {
    expect(isAndroidAdsNative(registered.native)).toBe(true);
    expect(isAndroidAdsNative(null)).toBe(false);
    expect(isAndroidAdsNative('Sector07Ads')).toBe(false);
    expect(isAndroidAdsNative({})).toBe(false);

    const broken: Record<string, unknown> = {
      initialize: vi.fn(),
      getStatus: vi.fn(),
      showRewarded: vi.fn(),
      showInterstitial: vi.fn(),
      showBanner: 'not a function',
      hideBanner: vi.fn(),
    };
    expect(isAndroidAdsNative(broken)).toBe(false);
    broken['showBanner'] = vi.fn();
    expect(isAndroidAdsNative(broken)).toBe(true);

    const throwing = {};
    Object.defineProperty(throwing, 'initialize', {
      get() {
        throw new Error(SECRET);
      },
    });
    expect(isAndroidAdsNative(throwing)).toBe(false);
  });
});

describe('AndroidAdsAdapter default native loader', () => {
  it('registers Sector07Ads lazily only on initialize(true), never on construction or status reads', async () => {
    const adapter = new AndroidAdsAdapter({
      adUnitIds: { rewarded: 'R-UNIT-1', interstitial: 'I-UNIT-1', banner: 'B-UNIT-1' },
    });
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    await adapter.hideBanner();
    expect(core.registerCalls).toEqual([]);
    expect(registered.counts.initialize).toBe(0);

    await adapter.initialize(true);
    expect(core.registerCalls).toEqual([{ name: 'Sector07Ads', implementations: undefined }]);
    expect(registered.counts.initialize).toBe(1);
    expect(registered.initializeOptions).toEqual([{ consent: true }]);
    expect(registered.counts.getStatus).toBe(1);
    expect(adapter.status).toBe('ready');
    expect(adapter.capabilities()).toEqual({ interstitial: true, rewarded: true, banner: true });
    expect(registered.counts.showRewarded).toBe(0);
    expect(registered.counts.showInterstitial).toBe(0);
    expect(registered.counts.showBanner).toBe(0);
  });

  it('fails typed and safely when the plugin is not available on web or not Android', async () => {
    core.nativePlatform = false;
    core.platform = 'web';
    const adapter = new AndroidAdsAdapter({ adUnitIds: { rewarded: 'R-UNIT-1' } });
    await expect(adapter.initialize(true)).resolves.toBeUndefined();
    expect(adapter.status).toBe('failed');
    expect(adapter.lastErrorCode).toBe('native_unavailable');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    await expect(adapter.showRewarded('req-web')).resolves.toEqual({
      requestId: 'req-web',
      status: 'unavailable',
      errorCode: 'native_unavailable',
    });
    expect(core.registerCalls).toEqual([]);
  });

  it('does not fall back to registerPlugin when the native is injected as null', async () => {
    const adapter = new AndroidAdsAdapter({
      native: null,
      adUnitIds: { rewarded: 'R-UNIT-1', interstitial: 'I-UNIT-1', banner: 'B-UNIT-1' },
    });
    await adapter.initialize(true);
    expect(adapter.status).toBe('failed');
    expect(adapter.lastErrorCode).toBe('native_unavailable');
    await expect(adapter.showBanner('hangar')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'native_unavailable',
    });
    expect(core.registerCalls).toEqual([]);
    expect(registered.counts.initialize).toBe(0);
  });

  it('never exposes a registration error message or falls back to a JS implementation', async () => {
    core.throwOnRegister = true;
    const adapter = new AndroidAdsAdapter({ adUnitIds: { rewarded: 'R-UNIT-1' } });
    await adapter.initialize(true);
    expect(adapter.status).toBe('failed');
    expect(adapter.lastErrorCode).toBe('native_unavailable');
    expect(JSON.stringify(adapter.capabilities())).not.toContain(SECRET);
    expect(String(adapter.lastErrorCode)).not.toContain(SECRET);
  });
});
