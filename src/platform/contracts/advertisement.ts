export type AdFailureReason = 'cancelled' | 'unavailable' | 'error';

export type RewardedAdResult =
  | { readonly status: 'rewarded'; readonly placementId: string }
  | { readonly status: AdFailureReason; readonly placementId: string; readonly message?: string };

export type InterstitialAdResult =
  | { readonly status: 'shown'; readonly placementId: string }
  | { readonly status: AdFailureReason; readonly placementId: string; readonly message?: string };

/**
 * Real platform adapters resolve exactly one outcome per call. Game code never
 * receives ad callbacks directly and never decides whether a reward was earned.
 */
export interface AdvertisementPort {
  showRewarded(placementId: string): Promise<RewardedAdResult>;
  showInterstitial(placementId: string): Promise<InterstitialAdResult>;
}
