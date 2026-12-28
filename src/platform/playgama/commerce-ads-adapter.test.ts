import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BannerPosition, BannerState, InterstitialState, RewardedState } from '@playgama/bridge';
import { PlaygamaAdsAdapter } from './playgama-ads-adapter';
import type {
  PlaygamaAdStateListener,
  PlaygamaAdsAdapterOptions,
  PlaygamaAdsBridge,
  PlaygamaAdvertisementApi,
} from './playgama-ads-adapter';

class FakeAdvertisement implements PlaygamaAdvertisementApi {
  isInterstitialSupported = true;
  isRewardedSupported = true;
  isBannerSupported = true;
  interstitialState: InterstitialState = 'closed';
  rewardedState: RewardedState = 'closed';
  bannerState: BannerState = 'hidden';
  readonly showInterstitialCalls: (readonly unknown[])[] = [];
  readonly showRewardedCalls: (readonly unknown[])[] = [];
  readonly showBannerCalls: (readonly unknown[])[] = [];
  hideCalls = 0;
  onError: Error | null = null;
  offError: Error | null = null;
  hideError: Error | null = null;
  showInterstitialImpl: ((placement?: string | null) => void) | null = null;
  showRewardedImpl: ((placement?: string | null) => void) | null = null;
  showBannerImpl: ((position?: BannerPosition, placement?: string | null) => void) | null = null;
  hideBannerImpl: (() => void) | null = null;
  private readonly listeners = new Map<string, Set<PlaygamaAdStateListener>>();

  on(eventName: string, listener: PlaygamaAdStateListener): void {
    if (this.onError !== null) throw this.onError;
    let set = this.listeners.get(eventName);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(eventName, set);
    }
    set.add(listener);
  }

  off(eventName: string, listener: PlaygamaAdStateListener): void {
    if (this.offError !== null) throw this.offError;
    this.listeners.get(eventName)?.delete(listener);
  }

  listenerCount(eventName?: string): number {
    if (eventName !== undefined) return this.listeners.get(eventName)?.size ?? 0;
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }

  emit(eventName: string, state: string | Record<string, unknown>): void {
    if (typeof state === 'string') {
      if (eventName === 'interstitial_state_changed') this.interstitialState = state as InterstitialState;
      else if (eventName === 'rewarded_state_changed') this.rewardedState = state as RewardedState;
      else if (eventName === 'banner_state_changed') this.bannerState = state as BannerState;
    }
    const set = this.listeners.get(eventName);
    if (set === undefined) return;
    for (const listener of [...set]) listener(state as string);
  }

  showInterstitial(placement?: string | null): void {
    this.showInterstitialCalls.push(placement === undefined ? [] : [placement]);
    this.showInterstitialImpl?.(placement);
  }

  showRewarded(placement?: string | null): void {
    this.showRewardedCalls.push(placement === undefined ? [] : [placement]);
    this.showRewardedImpl?.(placement);
  }

  showBanner(position?: BannerPosition, placement?: string | null): void {
    if (position === undefined && placement === undefined) this.showBannerCalls.push([]);
    else if (placement === undefined) this.showBannerCalls.push([position]);
    else this.showBannerCalls.push([position, placement]);
    this.showBannerImpl?.(position, placement);
  }

  hideBanner(): void {
    this.hideCalls += 1;
    if (this.hideError !== null) throw this.hideError;
    if (this.hideBannerImpl !== null) this.hideBannerImpl();
    this.bannerState = 'hidden';
  }
}

function createAdapter(
  advertisement: FakeAdvertisement,
  options: Omit<PlaygamaAdsAdapterOptions, 'bridge'> = {},
): PlaygamaAdsAdapter {
  return new PlaygamaAdsAdapter({ bridge: { advertisement }, ...options });
}

async function isPending(promise: Promise<unknown>): Promise<boolean> {
  const sentinel = Symbol('pending');
  const result = await Promise.race([promise, Promise.resolve(sentinel)]);
  return result === sentinel;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('PlaygamaAdsAdapter initialization', () => {
  it('stays unavailable before initialize and never calls the SDK from a blocked request', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);

    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });

    await expect(adapter.showInterstitial('before-1')).resolves.toEqual({
      requestId: 'before-1',
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    await expect(adapter.showRewarded('before-2')).resolves.toEqual({
      requestId: 'before-2',
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    await expect(adapter.showBanner('menu')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    expect(advertisement.showInterstitialCalls).toHaveLength(0);
    expect(advertisement.showRewardedCalls).toHaveLength(0);
    expect(advertisement.showBannerCalls).toHaveLength(0);
    expect(advertisement.listenerCount()).toBe(0);
  });

  it('becomes ready after initialize when at least one format is supported and never auto-shows', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);

    await adapter.initialize();
    expect(adapter.status).toBe('ready');
    expect(adapter.capabilities()).toEqual({ interstitial: true, rewarded: true, banner: true });
    await adapter.initialize();
    expect(adapter.status).toBe('ready');
    expect(advertisement.showInterstitialCalls).toHaveLength(0);
    expect(advertisement.showRewardedCalls).toHaveLength(0);
    expect(advertisement.showBannerCalls).toHaveLength(0);
    expect(advertisement.hideCalls).toBe(0);
  });

  it('reports per-format capabilities and rejects unsupported formats without calling the SDK', async () => {
    const advertisement = new FakeAdvertisement();
    advertisement.isInterstitialSupported = false;
    advertisement.isBannerSupported = false;
    const adapter = createAdapter(advertisement);

    await adapter.initialize();
    expect(adapter.status).toBe('ready');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: true, banner: false });

    await expect(adapter.showInterstitial('no-interstitial')).resolves.toEqual({
      requestId: 'no-interstitial',
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    await expect(adapter.showBanner('menu')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    expect(advertisement.showInterstitialCalls).toHaveLength(0);
    expect(advertisement.showBannerCalls).toHaveLength(0);

    const pending = adapter.showRewarded('reward-ok');
    expect(advertisement.showRewardedCalls).toEqual([[]]);
    advertisement.emit('rewarded_state_changed', 'rewarded');
    await expect(pending).resolves.toEqual({ requestId: 'reward-ok', status: 'completed' });
  });

  it('stays unavailable when no format is supported', async () => {
    const advertisement = new FakeAdvertisement();
    advertisement.isInterstitialSupported = false;
    advertisement.isRewardedSupported = false;
    advertisement.isBannerSupported = false;
    const adapter = createAdapter(advertisement);

    await adapter.initialize();
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    await expect(adapter.showRewarded('none')).resolves.toEqual({
      requestId: 'none',
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    expect(advertisement.showRewardedCalls).toHaveLength(0);
  });

  it('turns a bridge getter failure into failed status instead of rejecting initialize', async () => {
    const brokenBridge: PlaygamaAdsBridge = {
      get advertisement(): PlaygamaAdvertisementApi {
        throw new Error('runtime not loaded');
      },
    };
    const adapter = new PlaygamaAdsAdapter({ bridge: brokenBridge });

    await expect(adapter.initialize()).resolves.toBeUndefined();
    expect(adapter.status).toBe('failed');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    await expect(adapter.showInterstitial('failed-adapter')).resolves.toEqual({
      requestId: 'failed-adapter',
      status: 'unavailable',
      errorCode: 'adapter_failed',
    });
    await expect(adapter.showBanner('menu')).resolves.toEqual({
      status: 'failed',
      errorCode: 'adapter_failed',
    });
  });

  it('validates request ids and echoes the exact input without touching the SDK', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    for (const requestId of ['', '   ', 'x'.repeat(161), 'line\nbreak']) {
      await expect(adapter.showInterstitial(requestId)).resolves.toEqual({
        requestId,
        status: 'failed',
        errorCode: 'invalid_request',
      });
      await expect(adapter.showRewarded(requestId)).resolves.toEqual({
        requestId,
        status: 'failed',
        errorCode: 'invalid_request',
      });
    }
    expect(advertisement.showInterstitialCalls).toHaveLength(0);
    expect(advertisement.showRewardedCalls).toHaveLength(0);
    expect(advertisement.listenerCount()).toBe(0);
  });
});

describe('PlaygamaAdsAdapter interstitial', () => {
  it('subscribes before showing, completes on closed and ignores late duplicate events', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    const pending = adapter.showInterstitial('solo-result');
    expect(advertisement.showInterstitialCalls).toEqual([[]]);
    expect(advertisement.listenerCount('interstitial_state_changed')).toBe(1);

    advertisement.emit('interstitial_state_changed', 'loading');
    advertisement.emit('interstitial_state_changed', 'opened');
    expect(await isPending(pending)).toBe(true);

    advertisement.emit('interstitial_state_changed', 'closed');
    await expect(pending).resolves.toEqual({ requestId: 'solo-result', status: 'completed' });
    expect(advertisement.listenerCount()).toBe(0);

    // Late duplicate events after settle are ignored and cannot throw or change the result.
    expect(() => {
      advertisement.emit('interstitial_state_changed', 'closed');
      advertisement.emit('interstitial_state_changed', 'failed');
      advertisement.emit('interstitial_state_changed', 'opened');
    }).not.toThrow();
    await expect(pending).resolves.toEqual({ requestId: 'solo-result', status: 'completed' });
  });

  it('uses the configured placement and tolerates synchronous SDK events inside show', async () => {
    const advertisement = new FakeAdvertisement();
    advertisement.showInterstitialImpl = () => {
      expect(advertisement.listenerCount('interstitial_state_changed')).toBe(1);
      advertisement.emit('interstitial_state_changed', 'opened');
      advertisement.emit('interstitial_state_changed', 'closed');
    };
    const adapter = createAdapter(advertisement, { placements: { interstitial: 'solo_finish' } });
    await adapter.initialize();

    await expect(adapter.showInterstitial('sync-close')).resolves.toEqual({
      requestId: 'sync-close',
      status: 'completed',
    });
    expect(advertisement.showInterstitialCalls).toEqual([['solo_finish']]);
    expect(advertisement.listenerCount()).toBe(0);
  });

  it('maps the SDK failed state to failed/sdk_failed', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    const pending = adapter.showInterstitial('no-fill');
    advertisement.emit('interstitial_state_changed', 'loading');
    advertisement.emit('interstitial_state_changed', 'failed');
    await expect(pending).resolves.toEqual({
      requestId: 'no-fill',
      status: 'failed',
      errorCode: 'sdk_failed',
    });
    expect(advertisement.listenerCount()).toBe(0);
    // Late events for the settled request are ignored.
    advertisement.emit('interstitial_state_changed', 'closed');
    await expect(pending).resolves.toEqual({
      requestId: 'no-fill',
      status: 'failed',
      errorCode: 'sdk_failed',
    });
  });

  it('times out with cleanup and keeps the SDK-busy gate until the timed-out ad closes', async () => {
    vi.useFakeTimers();
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement, { timeoutMs: 40 });
    await adapter.initialize();

    const pending = adapter.showInterstitial('slow');
    advertisement.emit('interstitial_state_changed', 'opened');
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(39);
    expect(await isPending(pending)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual({
      requestId: 'slow',
      status: 'failed',
      errorCode: 'timeout',
    });
    expect(advertisement.listenerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    // SDK still reports the timed-out ad as opened. A second show must not start
    // and cannot consume events of the old show.
    await expect(adapter.showInterstitial('too-early')).resolves.toEqual({
      requestId: 'too-early',
      status: 'failed',
      errorCode: 'busy',
    });
    expect(advertisement.showInterstitialCalls).toHaveLength(1);

    advertisement.emit('interstitial_state_changed', 'closed');
    const next = adapter.showInterstitial('after-close');
    expect(advertisement.showInterstitialCalls).toHaveLength(2);
    advertisement.emit('interstitial_state_changed', 'closed');
    await expect(next).resolves.toEqual({ requestId: 'after-close', status: 'completed' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cleans timers and listeners on timeout even without SDK state progress', async () => {
    vi.useFakeTimers();
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement, { timeoutMs: 25 });
    await adapter.initialize();
    advertisement.isRewardedSupported = true;

    const pending = adapter.showInterstitial('silent');
    expect(vi.getTimerCount()).toBe(1);
    expect(advertisement.listenerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(25);
    await expect(pending).resolves.toEqual({ requestId: 'silent', status: 'failed', errorCode: 'timeout' });
    expect(advertisement.listenerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    // A late event for the timed-out request is ignored.
    expect(() => advertisement.emit('interstitial_state_changed', 'closed')).not.toThrow();
    await expect(pending).resolves.toEqual({ requestId: 'silent', status: 'failed', errorCode: 'timeout' });
  });

  it('rejects concurrent interstitial/rewarded calls as busy and keeps the id reusable after busy', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    const first = adapter.showInterstitial('first');
    await expect(adapter.showRewarded('second')).resolves.toEqual({
      requestId: 'second',
      status: 'failed',
      errorCode: 'busy',
    });
    await expect(adapter.showInterstitial('third')).resolves.toEqual({
      requestId: 'third',
      status: 'failed',
      errorCode: 'busy',
    });
    expect(advertisement.showInterstitialCalls).toHaveLength(1);
    expect(advertisement.showRewardedCalls).toHaveLength(0);

    advertisement.emit('interstitial_state_changed', 'closed');
    await expect(first).resolves.toEqual({ requestId: 'first', status: 'completed' });

    // 'second' was rejected as busy before reaching the SDK, so it is not burned.
    const reward = adapter.showRewarded('second');
    expect(advertisement.showRewardedCalls).toEqual([[]]);
    advertisement.emit('rewarded_state_changed', 'rewarded');
    await expect(reward).resolves.toEqual({ requestId: 'second', status: 'completed' });
  });

  it('rejects reuse of a settled request id', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    const first = adapter.showInterstitial('same-id');
    advertisement.emit('interstitial_state_changed', 'closed');
    await expect(first).resolves.toEqual({ requestId: 'same-id', status: 'completed' });

    await expect(adapter.showInterstitial('same-id')).resolves.toEqual({
      requestId: 'same-id',
      status: 'failed',
      errorCode: 'duplicate_request',
    });
    await expect(adapter.showRewarded('same-id')).resolves.toEqual({
      requestId: 'same-id',
      status: 'failed',
      errorCode: 'duplicate_request',
    });
    expect(advertisement.showInterstitialCalls).toHaveLength(1);
    expect(advertisement.showRewardedCalls).toHaveLength(0);
  });

  it('converts a synchronous SDK throw into failed/sdk_error and removes the listener', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();
    advertisement.showInterstitialImpl = () => {
      throw new Error('sdk exploded');
    };

    await expect(adapter.showInterstitial('throws')).resolves.toEqual({
      requestId: 'throws',
      status: 'failed',
      errorCode: 'sdk_error',
    });
    expect(advertisement.listenerCount()).toBe(0);
    expect(advertisement.interstitialState).toBe('closed');
  });

  it('converts a subscription failure into failed/subscribe_failed without calling show', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();
    advertisement.onError = new Error('event bus broken');

    await expect(adapter.showInterstitial('no-subscribe')).resolves.toEqual({
      requestId: 'no-subscribe',
      status: 'failed',
      errorCode: 'subscribe_failed',
    });
    expect(advertisement.showInterstitialCalls).toHaveLength(0);
    expect(advertisement.listenerCount()).toBe(0);
  });
});

describe('PlaygamaAdsAdapter rewarded', () => {
  it('completes only on the verified rewarded state; late closed/failed cannot change it', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    const pending = adapter.showRewarded('double-reward');
    expect(advertisement.showRewardedCalls).toEqual([[]]);
    advertisement.emit('rewarded_state_changed', 'loading');
    advertisement.emit('rewarded_state_changed', 'opened');
    expect(await isPending(pending)).toBe(true);

    advertisement.emit('rewarded_state_changed', 'rewarded');
    await expect(pending).resolves.toEqual({ requestId: 'double-reward', status: 'completed' });
    expect(advertisement.listenerCount()).toBe(0);

    // SDK reports 'rewarded' (still in progress) until closed: no new show may start.
    await expect(adapter.showRewarded('too-early')).resolves.toEqual({
      requestId: 'too-early',
      status: 'failed',
      errorCode: 'busy',
    });
    expect(advertisement.showRewardedCalls).toHaveLength(1);

    // Late closed/failed after the reward are ignored and do not downgrade the outcome.
    expect(() => {
      advertisement.emit('rewarded_state_changed', 'closed');
      advertisement.emit('rewarded_state_changed', 'failed');
    }).not.toThrow();
    await expect(pending).resolves.toEqual({ requestId: 'double-reward', status: 'completed' });
    expect(advertisement.listenerCount()).toBe(0);
  });

  it('treats closed before reward as dismissed and ignores a later rewarded event', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    const pending = adapter.showRewarded('closed-early');
    advertisement.emit('rewarded_state_changed', 'opened');
    advertisement.emit('rewarded_state_changed', 'closed');
    await expect(pending).resolves.toEqual({ requestId: 'closed-early', status: 'dismissed' });
    expect(advertisement.listenerCount()).toBe(0);

    advertisement.emit('rewarded_state_changed', 'rewarded');
    await expect(pending).resolves.toEqual({ requestId: 'closed-early', status: 'dismissed' });
  });

  it('maps SDK failed before or without reward to failed/sdk_failed and ignores a late rewarded', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    const pending = adapter.showRewarded('load-error');
    advertisement.emit('rewarded_state_changed', 'loading');
    advertisement.emit('rewarded_state_changed', 'failed');
    await expect(pending).resolves.toEqual({
      requestId: 'load-error',
      status: 'failed',
      errorCode: 'sdk_failed',
    });
    advertisement.emit('rewarded_state_changed', 'rewarded');
    await expect(pending).resolves.toEqual({
      requestId: 'load-error',
      status: 'failed',
      errorCode: 'sdk_failed',
    });
    expect(advertisement.listenerCount()).toBe(0);
  });

  it('ignores non-string payloads (for example a different request object) until the real reward arrives', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    const pending = adapter.showRewarded('mine');
    expect(() => {
      advertisement.emit('rewarded_state_changed', { requestId: 'other', status: 'rewarded' });
      advertisement.emit('rewarded_state_changed', { state: 'rewarded' });
      advertisement.emit('banner_state_changed', 'shown');
    }).not.toThrow();
    expect(await isPending(pending)).toBe(true);

    advertisement.emit('rewarded_state_changed', 'opened');
    advertisement.emit('rewarded_state_changed', 'rewarded');
    await expect(pending).resolves.toEqual({ requestId: 'mine', status: 'completed' });
    expect(advertisement.listenerCount()).toBe(0);
  });

  it('rejects concurrent rewarded requests, burns the id after dispatch and allows a fresh id after close', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement, { placements: { rewarded: 'double_reward' } });
    await adapter.initialize();

    const first = adapter.showRewarded('reward-1');
    expect(advertisement.showRewardedCalls).toEqual([['double_reward']]);
    await expect(adapter.showRewarded('reward-2')).resolves.toEqual({
      requestId: 'reward-2',
      status: 'failed',
      errorCode: 'busy',
    });

    advertisement.emit('rewarded_state_changed', 'rewarded');
    await expect(first).resolves.toEqual({ requestId: 'reward-1', status: 'completed' });
    advertisement.emit('rewarded_state_changed', 'closed');

    await expect(adapter.showRewarded('reward-1')).resolves.toEqual({
      requestId: 'reward-1',
      status: 'failed',
      errorCode: 'duplicate_request',
    });
    await expect(adapter.showInterstitial('reward-1')).resolves.toEqual({
      requestId: 'reward-1',
      status: 'failed',
      errorCode: 'duplicate_request',
    });
    expect(advertisement.showRewardedCalls).toHaveLength(1);
    expect(advertisement.showInterstitialCalls).toHaveLength(0);

    const next = adapter.showRewarded('reward-3');
    advertisement.emit('rewarded_state_changed', 'opened');
    advertisement.emit('rewarded_state_changed', 'closed');
    await expect(next).resolves.toEqual({ requestId: 'reward-3', status: 'dismissed' });
    expect(advertisement.showRewardedCalls).toHaveLength(2);
  });

  it('handles synchronous rewarded events emitted from inside show without double settlement', async () => {
    const advertisement = new FakeAdvertisement();
    advertisement.showRewardedImpl = () => {
      expect(advertisement.listenerCount('rewarded_state_changed')).toBe(1);
      advertisement.emit('rewarded_state_changed', 'opened');
      advertisement.emit('rewarded_state_changed', 'rewarded');
      // The late close must not reach a second settlement or throw.
      advertisement.emit('rewarded_state_changed', 'closed');
    };
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    await expect(adapter.showRewarded('sync').then((value) => value)).resolves.toEqual({
      requestId: 'sync',
      status: 'completed',
    });
    expect(advertisement.listenerCount()).toBe(0);
    expect(advertisement.rewardedState).toBe('closed');
  });

  it('fails with sdk_error when the SDK throws synchronously from showRewarded', async () => {
    const advertisement = new FakeAdvertisement();
    advertisement.showRewardedImpl = () => {
      throw new Error('boom');
    };
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    await expect(adapter.showRewarded('sync-throw')).resolves.toEqual({
      requestId: 'sync-throw',
      status: 'failed',
      errorCode: 'sdk_error',
    });
    expect(advertisement.listenerCount()).toBe(0);
  });
});

describe('PlaygamaAdsAdapter banner', () => {
  it('shows a banner at bottom with the requested placement and waits for shown', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    const pending = adapter.showBanner('lobby_banner');
    expect(advertisement.showBannerCalls).toEqual([['bottom', 'lobby_banner']]);
    expect(advertisement.listenerCount('banner_state_changed')).toBe(1);

    advertisement.emit('banner_state_changed', 'loading');
    expect(await isPending(pending)).toBe(true);
    advertisement.emit('banner_state_changed', 'shown');
    await expect(pending).resolves.toEqual({ status: 'shown' });
    expect(advertisement.listenerCount()).toBe(0);

    // Already visible: idempotent show does not call the SDK again.
    await expect(adapter.showBanner('lobby_banner')).resolves.toEqual({ status: 'shown' });
    expect(advertisement.showBannerCalls).toHaveLength(1);

    await adapter.hideBanner();
    expect(advertisement.hideCalls).toBe(1);
    const again = adapter.showBanner('other_placement');
    expect(advertisement.showBannerCalls).toHaveLength(2);
    advertisement.emit('banner_state_changed', 'shown');
    await expect(again).resolves.toEqual({ status: 'shown' });
  });

  it('uses custom position/top and option placement fallback for empty arguments', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement, {
      bannerPosition: 'top',
      placements: { banner: 'fallback_banner' },
    });
    await adapter.initialize();

    const pending = adapter.showBanner('   ');
    expect(advertisement.showBannerCalls).toEqual([['top', 'fallback_banner']]);
    advertisement.emit('banner_state_changed', 'shown');
    await expect(pending).resolves.toEqual({ status: 'shown' });
  });

  it('omits the placement argument when none is given and uses bottom by default', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    const pending = adapter.showBanner('');
    expect(advertisement.showBannerCalls).toEqual([['bottom']]);
    advertisement.emit('banner_state_changed', 'shown');
    await expect(pending).resolves.toEqual({ status: 'shown' });
  });

  it('rejects unsupported banners without calling showBanner', async () => {
    const advertisement = new FakeAdvertisement();
    advertisement.isBannerSupported = false;
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    await expect(adapter.showBanner('menu')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    expect(advertisement.showBannerCalls).toHaveLength(0);
    expect(advertisement.listenerCount()).toBe(0);
  });

  it('maps SDK failed, synchronous throws and hidden-before-shown cleanly', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    const failed = adapter.showBanner('failed_banner');
    advertisement.emit('banner_state_changed', 'loading');
    advertisement.emit('banner_state_changed', 'failed');
    await expect(failed).resolves.toEqual({ status: 'failed', errorCode: 'sdk_failed' });
    expect(advertisement.listenerCount()).toBe(0);

    const hidden = adapter.showBanner('hidden_banner');
    advertisement.emit('banner_state_changed', 'hidden');
    await expect(hidden).resolves.toEqual({ status: 'failed', errorCode: 'not_shown' });
    expect(advertisement.listenerCount()).toBe(0);

    advertisement.showBannerImpl = () => {
      throw new Error('show banner exploded');
    };
    await expect(adapter.showBanner('throws')).resolves.toEqual({
      status: 'failed',
      errorCode: 'sdk_error',
    });
    expect(advertisement.listenerCount()).toBe(0);
  });

  it('times out with listener/timer cleanup and ignores late shown', async () => {
    vi.useFakeTimers();
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement, { bannerTimeoutMs: 30 });
    await adapter.initialize();

    const pending = adapter.showBanner('slow_banner');
    expect(vi.getTimerCount()).toBe(1);
    expect(advertisement.listenerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(30);
    await expect(pending).resolves.toEqual({ status: 'failed', errorCode: 'timeout' });
    expect(advertisement.listenerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    expect(() => advertisement.emit('banner_state_changed', 'shown')).not.toThrow();
    await expect(pending).resolves.toEqual({ status: 'failed', errorCode: 'timeout' });
  });

  it('rejects concurrent banner shows as busy and reports busy while an external banner is loading', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    const first = adapter.showBanner('first_banner');
    await expect(adapter.showBanner('second_banner')).resolves.toEqual({
      status: 'failed',
      errorCode: 'busy',
    });
    expect(advertisement.showBannerCalls).toHaveLength(1);
    advertisement.emit('banner_state_changed', 'shown');
    await expect(first).resolves.toEqual({ status: 'shown' });

    // Fresh adapter observes an SDK banner already loading.
    advertisement.bannerState = 'loading';
    const fresh = createAdapter(advertisement);
    await fresh.initialize();
    await expect(fresh.showBanner('external')).resolves.toEqual({
      status: 'failed',
      errorCode: 'busy',
    });
    expect(advertisement.showBannerCalls).toHaveLength(1);
  });

  it('hideBanner waits for a pending show, calls the SDK and is idempotent', async () => {
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement);
    await adapter.initialize();

    const show = adapter.showBanner('lobby_banner');
    const hide = adapter.hideBanner();
    expect(advertisement.hideCalls).toBe(0);
    advertisement.emit('banner_state_changed', 'shown');
    await expect(show).resolves.toEqual({ status: 'shown' });
    await expect(hide).resolves.toBeUndefined();
    expect(advertisement.hideCalls).toBe(1);

    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(advertisement.hideCalls).toBe(3);
    expect(advertisement.listenerCount()).toBe(0);
  });

  it('swallows SDK hide errors and logger failures without rejecting or leaking raw messages', async () => {
    const advertisement = new FakeAdvertisement();
    advertisement.hideError = new Error('secret token in sdk text');
    const warnings: string[] = [];
    const adapter = createAdapter(advertisement, {
      logger: { warn: (message: string) => warnings.push(message) },
    });
    await adapter.initialize();

    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(advertisement.hideCalls).toBe(2);
    expect(warnings.length).toBe(2);
    expect(warnings.every((message) => !message.includes('secret token'))).toBe(true);
    expect(warnings.every((message) => message.startsWith('[playgama-commerce] '))).toBe(true);

    const throwingLogger = {
      warn: (): void => {
        throw new Error('logger broken');
      },
    };
    const tolerant = createAdapter(advertisement, { logger: throwingLogger });
    await tolerant.initialize();
    await expect(tolerant.hideBanner()).resolves.toBeUndefined();
  });

  it('still cleans up a settled operation when off throws and ignores events for it afterwards', async () => {
    const advertisement = new FakeAdvertisement();
    const warnings: string[] = [];
    const adapter = createAdapter(advertisement, {
      logger: { warn: (message: string) => warnings.push(message) },
    });
    await adapter.initialize();
    advertisement.offError = new Error('off failed');

    const pending = adapter.showBanner('broken_off');
    advertisement.emit('banner_state_changed', 'failed');
    await expect(pending).resolves.toEqual({ status: 'failed', errorCode: 'sdk_failed' });
    expect(warnings).toEqual(['[playgama-commerce] banner listener cleanup failed']);

    // Listener could not be removed from the fake, but the settled operation ignores further events.
    expect(() => {
      advertisement.emit('banner_state_changed', 'shown');
      advertisement.emit('banner_state_changed', 'failed');
    }).not.toThrow();
    await expect(pending).resolves.toEqual({ status: 'failed', errorCode: 'sdk_failed' });
  });
});

describe('PlaygamaAdsAdapter dispose', () => {
  it('detaches listeners, clears timers and settles pending fullscreen/banner operations as failed/disposed', async () => {
    vi.useFakeTimers();
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement, { timeoutMs: 500, bannerTimeoutMs: 600 });
    await adapter.initialize();

    const rewarded = adapter.showRewarded('pending-reward');
    const banner = adapter.showBanner('pending-banner');
    expect(advertisement.listenerCount()).toBe(2);
    expect(vi.getTimerCount()).toBe(2);

    adapter.dispose();
    adapter.dispose();
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
    await expect(rewarded).resolves.toEqual({
      requestId: 'pending-reward',
      status: 'failed',
      errorCode: 'disposed',
    });
    await expect(banner).resolves.toEqual({ status: 'failed', errorCode: 'disposed' });
    expect(advertisement.listenerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    expect(() => {
      advertisement.emit('rewarded_state_changed', 'rewarded');
      advertisement.emit('banner_state_changed', 'shown');
    }).not.toThrow();

    await expect(adapter.showInterstitial('after-dispose')).resolves.toEqual({
      requestId: 'after-dispose',
      status: 'unavailable',
      errorCode: 'disposed',
    });
    await expect(adapter.showRewarded('after-dispose')).resolves.toEqual({
      requestId: 'after-dispose',
      status: 'unavailable',
      errorCode: 'disposed',
    });
    await expect(adapter.showBanner('after-dispose')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'disposed',
    });
    await expect(adapter.hideBanner()).resolves.toBeUndefined();
    expect(advertisement.hideCalls).toBe(0);
    expect(advertisement.showInterstitialCalls).toHaveLength(0);

    await adapter.initialize();
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({ interstitial: false, rewarded: false, banner: false });
  });

  it('finishes a pending hide after a pending show without leaving timers behind', async () => {
    vi.useFakeTimers();
    const advertisement = new FakeAdvertisement();
    const adapter = createAdapter(advertisement, { bannerTimeoutMs: 1000 });
    await adapter.initialize();

    const show = adapter.showBanner('lobby_banner');
    const hide = adapter.hideBanner();
    advertisement.emit('banner_state_changed', 'shown');
    await vi.advanceTimersByTimeAsync(0);
    await expect(show).resolves.toEqual({ status: 'shown' });
    await expect(hide).resolves.toBeUndefined();
    expect(advertisement.hideCalls).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(advertisement.listenerCount()).toBe(0);
  });
});
