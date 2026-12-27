import { describe, expect, it, vi } from 'vitest';
import { PauseState } from '../../src/core/PauseState';
import { PlatformInitError } from '../../src/platform/contracts';
import { initializePlatform } from '../../src/platform/initialize';
import { AdvertisementService } from '../../src/platform/services/AdvertisementService';
import { AuthenticationService } from '../../src/platform/services/AuthenticationService';
import { TestLifecycle, TestPlatformAdapter } from '../../src/platform/testing/TestPlatformAdapter';

describe('platform initialization contracts', () => {
  it('initializes and exposes lifecycle ready', async () => {
    const lifecycle = new TestLifecycle();
    const adapter = new TestPlatformAdapter({ lifecycle });
    const events: string[] = [];
    lifecycle.on((event) => events.push(event));
    await initializePlatform(adapter, { timeoutMs: 100 });
    expect(adapter.isInitialized).toBe(true);
    expect(events).toEqual(['ready']);
  });

  it('surfaces adapter init failure as a failed PlatformInitError', async () => {
    const adapter = new TestPlatformAdapter({ initMode: 'reject' });
    await expect(initializePlatform(adapter, { timeoutMs: 100 })).rejects.toMatchObject({
      name: 'PlatformInitError',
      code: 'failed',
    });
  });

  it('reports a missing optional SDK without hanging', async () => {
    const adapter = new TestPlatformAdapter({ initMode: 'missing-sdk' });
    const error = await initializePlatform(adapter, { timeoutMs: 100 }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(PlatformInitError);
    expect((error as PlatformInitError).code).toBe('failed');
    expect(adapter.isInitialized).toBe(false);
  });

  it('times out a hanging init and clears the timer', async () => {
    vi.useFakeTimers();
    try {
      const adapter = new TestPlatformAdapter({ initMode: 'hang' });
      const pending = initializePlatform(adapter, { timeoutMs: 250 }).catch((reason: unknown) => reason);
      await vi.advanceTimersByTimeAsync(260);
      const error = await pending;
      expect(error).toMatchObject({ code: 'timeout' });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('honors abort signals', async () => {
    const controller = new AbortController();
    const adapter = new TestPlatformAdapter({ initMode: 'hang' });
    const pending = initializePlatform(adapter, { timeoutMs: 1000, signal: controller.signal }).catch(
      (reason: unknown) => reason,
    );
    controller.abort();
    expect(await pending).toMatchObject({ code: 'aborted' });
  });

  it('two testing profiles expose different capabilities; optional auth may be absent', async () => {
    const alpha = new TestPlatformAdapter({ profile: 'alpha' });
    const beta = new TestPlatformAdapter({ profile: 'beta' });
    await initializePlatform(alpha);
    await initializePlatform(beta);
    expect(alpha.integration).toBe('testing');
    expect(alpha.getCapabilities().rewardedAds).toBe(true);
    expect(alpha.getCapabilities().cloudSaves).toBe(true);
    expect(beta.getCapabilities().rewardedAds).toBe(false);
    expect(beta.getCapabilities().cloudSaves).toBe(false);
    expect(beta.getCapabilities().localization).toBe(true);
    expect(beta.auth).toBeUndefined();
    expect(await new AuthenticationService(beta.auth).current()).toBeNull();
    expect(await new AuthenticationService(beta.auth).signIn()).toBeNull();
    const auth = new AuthenticationService(alpha.auth);
    expect(await auth.current()).toBeNull();
    expect((await auth.signIn())?.displayName).toBe('Test Pilot');
    expect((await auth.current())?.id).toBe('test-player');
  });
});

describe('AdvertisementService contract (test adapters only)', () => {
  it('does not pretend an ad is available without a port', async () => {
    const pause = new PauseState();
    const service = new AdvertisementService(undefined, pause);
    const grant = vi.fn();
    expect(await service.showRewarded('extra-life', grant)).toEqual({
      status: 'unavailable',
      placementId: 'extra-life',
      granted: false,
    });
    expect(grant).not.toHaveBeenCalled();
    expect(pause.isPaused).toBe(false);
    expect(await service.showInterstitial('run-end')).toMatchObject({ status: 'unavailable' });
  });

  it('grants once after rewarded confirmation and ignores duplicate callbacks', async () => {
    const adapter = new TestPlatformAdapter({ profile: 'alpha' });
    const pause = new PauseState();
    const audio = { setMuted: vi.fn() };
    const grant = vi.fn();
    const service = new AdvertisementService(adapter.ads, pause, audio);

    const first = service.showRewarded('double-sparks', grant);
    const duplicateRequest = await service.showRewarded('double-sparks', grant);
    expect(duplicateRequest).toMatchObject({ status: 'busy', granted: false });
    expect(adapter.ads.rewardedCalls).toHaveLength(1);
    expect(pause.has('ad')).toBe(true);
    expect(audio.setMuted).toHaveBeenCalledWith(true);

    adapter.ads.completeRewarded({ status: 'rewarded', placementId: 'double-sparks' });
    // The manual adapter already delivered this callback twice; the service still granted once.
    expect(await first).toEqual({ status: 'rewarded', placementId: 'double-sparks', granted: true });
    expect(grant).toHaveBeenCalledTimes(1);
    expect(pause.has('ad')).toBe(false);
    expect(audio.setMuted).toHaveBeenLastCalledWith(false);
  });

  it.each([
    ['cancelled', { status: 'cancelled' as const, placementId: 'boost' }],
    ['unavailable', { status: 'unavailable' as const, placementId: 'boost' }],
    ['error', { status: 'error' as const, placementId: 'boost' }],
  ])('does not grant on %s and still restores ad pause', async (expected, result) => {
    const adapter = new TestPlatformAdapter({ profile: 'alpha' });
    const pause = new PauseState();
    const grant = vi.fn();
    const service = new AdvertisementService(adapter.ads, pause);
    const pending = service.showRewarded('boost', grant);
    expect(pause.has('ad')).toBe(true);
    adapter.ads.completeRewarded(result);
    expect(await pending).toEqual({ status: expected, placementId: 'boost', granted: false });
    expect(grant).not.toHaveBeenCalled();
    expect(pause.has('ad')).toBe(false);
  });

  it('handles an adapter exception without granting or leaving the game paused', async () => {
    const adapter = new TestPlatformAdapter({ profile: 'alpha' });
    const pause = new PauseState();
    const grant = vi.fn();
    const service = new AdvertisementService(adapter.ads, pause);
    const pending = service.showRewarded('boost', grant);
    adapter.ads.failRewarded(new Error('SDK exploded'));
    expect(await pending).toMatchObject({ status: 'error', granted: false });
    expect(grant).not.toHaveBeenCalled();
    expect(pause.isPaused).toBe(false);
  });

  it('never cancels user pause or a focus loss that happens during an ad', async () => {
    const adapter = new TestPlatformAdapter({ profile: 'alpha' });
    const pause = new PauseState();
    const service = new AdvertisementService(adapter.ads, pause);

    pause.set('user', true);
    const first = service.showRewarded('continue', () => undefined);
    pause.set('focus', true);
    adapter.ads.completeRewarded({ status: 'rewarded', placementId: 'continue' });
    expect(await first).toMatchObject({ status: 'rewarded', granted: true });
    expect(pause.snapshot()).toEqual(new Set(['user', 'focus']));

    pause.clear();
    const second = service.showRewarded('continue', () => undefined);
    pause.set('focus', true); // focus lost while the ad is on screen
    adapter.ads.completeRewarded({ status: 'rewarded', placementId: 'continue' });
    await second;
    expect(pause.has('ad')).toBe(false);
    expect(pause.has('focus')).toBe(true);
    pause.set('focus', false);
    expect(pause.isPaused).toBe(false);
  });

  it('rejects a mismatched placement id and restores state', async () => {
    const adapter = new TestPlatformAdapter({ profile: 'alpha' });
    const pause = new PauseState();
    const grant = vi.fn();
    const service = new AdvertisementService(adapter.ads, pause);
    const pending = service.showRewarded('slot-a', grant);
    adapter.ads.completeRewarded({ status: 'rewarded', placementId: 'slot-b' });
    expect(await pending).toMatchObject({ status: 'error', granted: false });
    expect(grant).not.toHaveBeenCalled();
    expect(pause.isPaused).toBe(false);
  });

  it('interstitial ad pauses and resumes without a reward concept', async () => {
    const adapter = new TestPlatformAdapter({ profile: 'beta' });
    const pause = new PauseState();
    const service = new AdvertisementService(adapter.ads, pause);
    const pending = service.showInterstitial('level-complete');
    expect(pause.has('ad')).toBe(true);
    adapter.ads.completeInterstitial({ status: 'shown', placementId: 'level-complete' });
    expect(await pending).toEqual({ status: 'shown', placementId: 'level-complete' });
    expect(pause.has('ad')).toBe(false);
  });
});
