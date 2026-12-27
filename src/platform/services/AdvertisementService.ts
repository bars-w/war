import type { AdvertisementPort, InterstitialAdResult, RewardedAdResult } from '../contracts/advertisement';
import type { PauseState } from '../../core/PauseState';

export type RewardedOutcome =
  | { readonly status: 'rewarded'; readonly placementId: string; readonly granted: true }
  | {
      readonly status: 'cancelled' | 'unavailable' | 'error' | 'busy';
      readonly placementId: string;
      readonly granted: false;
    };

export interface AdAudioHook {
  setMuted(muted: boolean): void;
}

/**
 * Owns ad pause/mute and the "grant exactly once" rule. The caller supplies the
 * reward callback; it runs only after a verified rewarded result and only once.
 */
export class AdvertisementService {
  private readonly port: AdvertisementPort | undefined;
  private readonly pause: PauseState;
  private readonly audio: AdAudioHook | undefined;
  private rewardedPending: Promise<RewardedOutcome> | null = null;
  private interstitialPending = false;

  constructor(port: AdvertisementPort | undefined, pause: PauseState, audio?: AdAudioHook) {
    this.port = port;
    this.pause = pause;
    this.audio = audio;
  }

  get hasRewarded(): boolean {
    return this.port !== undefined;
  }

  showRewarded(placementId: string, grant: () => void | Promise<void>): Promise<RewardedOutcome> {
    if (this.rewardedPending) {
      return Promise.resolve({ status: 'busy', placementId, granted: false });
    }
    if (!this.port) {
      return Promise.resolve({ status: 'unavailable', placementId, granted: false });
    }
    const port = this.port;
    this.pause.set('ad', true);
    this.audio?.setMuted(true);
    const task = this.runRewarded(port, placementId, grant);
    this.rewardedPending = task;
    return task;
  }

  private async runRewarded(
    port: AdvertisementPort,
    placementId: string,
    grant: () => void | Promise<void>,
  ): Promise<RewardedOutcome> {
    try {
      let result: RewardedAdResult;
      try {
        result = await port.showRewarded(placementId);
      } catch {
        return { status: 'error', placementId, granted: false };
      }
      if (result.status !== 'rewarded' || result.placementId !== placementId) {
        return {
          status: result.status === 'rewarded' ? 'error' : result.status,
          placementId,
          granted: false,
        };
      }
      try {
        await grant();
      } catch {
        return { status: 'error', placementId, granted: false };
      }
      return { status: 'rewarded', placementId, granted: true };
    } finally {
      this.pause.set('ad', false);
      this.audio?.setMuted(false);
      this.rewardedPending = null;
    }
  }

  async showInterstitial(placementId: string): Promise<InterstitialAdResult> {
    if (this.interstitialPending) return { status: 'unavailable', placementId, message: 'busy' };
    if (!this.port) return { status: 'unavailable', placementId };
    this.interstitialPending = true;
    this.pause.set('ad', true);
    this.audio?.setMuted(true);
    try {
      return await this.port.showInterstitial(placementId);
    } catch {
      return { status: 'error', placementId };
    } finally {
      this.pause.set('ad', false);
      this.audio?.setMuted(false);
      this.interstitialPending = false;
    }
  }
}
