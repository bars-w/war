/**
 * Narrow JavaScript port over the compiled native Capacitor plugin
 * `com.sector07.war.Sector07AdsPlugin` (`@CapacitorPlugin(name = "Sector07Ads")`).
 *
 * Every request/response shape below mirrors `Sector07AdsPlugin.java` exactly:
 * - `initialize({ consent, locationTracking?, ageRestricted? })`;
 * - `getStatus()` — `statusResult(...)` plus rewardedBusy, interstitialBusy,
 *   bannerVisible and bannerLoading;
 * - `showRewarded({ adUnitId })` — resolves only on `onAdDismissed` with
 *   `{ completed, dismissed, rewardType, rewardAmount }`, where `completed`
 *   is `true` only after `onRewarded` delivered a non-null Reward;
 * - `showInterstitial({ adUnitId })` — resolves only on `onAdDismissed` with
 *   `{ shown: true, dismissed: true }`;
 * - `showBanner({ adUnitId, position })` — resolves on `onAdLoaded` with
 *   `{ loaded: true, position: 'top' | 'bottom' }`; there is no placement or
 *   variant argument in the native plugin;
 * - `hideBanner()` — resolves `{ hidden: boolean }` (true when a banner was
 *   visible or still loading).
 *
 * Native rejections are Capacitor errors carrying a fixed `code` string such as
 * `busy`, `not_initialized`, `rewarded_load_failed`, etc. The adapter never
 * exposes raw rejection messages.
 *
 * The official `@capacitor/core` module is imported lazily and only inside this
 * Android-only directory (default loader below); tests inject a fake
 * `AndroidAdsNative` and never evaluate the real SDK module. Non-Android or
 * standalone browser runtimes resolve to `null` instead of throwing.
 */

import type { CapacitorGlobal } from '@capacitor/core';

/** Name passed to Capacitor `registerPlugin`; matches `@CapacitorPlugin(name = "Sector07Ads")`. */
export const ANDROID_ADS_PLUGIN_NAME = 'Sector07Ads';

export type AndroidBannerPosition = 'top' | 'bottom';

export interface AndroidAdsInitializeOptions {
  /** Required explicit boolean; the native plugin rejects a missing value with `consent_required`. */
  readonly consent: boolean;
  /** Optional, native default `false`. */
  readonly locationTracking?: boolean;
  /** Optional, native default `false`. */
  readonly ageRestricted?: boolean;
}

/** `JSObject statusResult(status)` returned by both `initialize` and `getStatus`. */
export interface AndroidAdsPluginStatus {
  readonly adsInitialized: boolean;
  readonly consentGranted: boolean;
  readonly trackerConfigured: boolean;
  readonly trackerInitialized: boolean;
  /** `initialized`, `already_initialized`, `ads_initialized_tracker_failed`, `not_initialized`, `consent_declined` for initialize. */
  readonly status: string;
}

/** Extra fields added only by `getStatus()`: `status` is `'ok'` or `'destroyed'` there. */
export interface AndroidAdsStatus extends AndroidAdsPluginStatus {
  readonly rewardedBusy: boolean;
  readonly interstitialBusy: boolean;
  readonly bannerVisible: boolean;
  readonly bannerLoading: boolean;
}

export interface AndroidAdsUnitRequest {
  readonly adUnitId: string;
}

export interface AndroidAdsBannerRequest {
  readonly adUnitId: string;
  readonly position?: AndroidBannerPosition;
}

/** Resolved by `showRewarded` on `onAdDismissed`; raw fields stay inside the adapter. */
export interface AndroidAdsRewardedResponse {
  readonly completed: boolean;
  readonly dismissed: boolean;
  readonly rewardType?: string;
  readonly rewardAmount?: number;
}

/** Resolved by `showInterstitial` on `onAdDismissed`. */
export interface AndroidAdsInterstitialResponse {
  readonly shown: boolean;
  readonly dismissed: boolean;
}

/** Resolved by `showBanner` on `onAdLoaded`. */
export interface AndroidAdsBannerResponse {
  readonly loaded: boolean;
  readonly position: AndroidBannerPosition;
}

export interface AndroidAdsHideBannerResponse {
  readonly hidden: boolean;
}

/**
 * Exact callable surface of the native `Sector07Ads` plugin as seen from JS.
 * Capacitor resolves `@PluginMethod` calls as Promises; rejections carry a
 * fixed `code` (read defensively by the adapter, never returned raw).
 */
export interface AndroidAdsNative {
  initialize(options: AndroidAdsInitializeOptions): Promise<AndroidAdsPluginStatus>;
  getStatus(): Promise<AndroidAdsStatus>;
  showRewarded(options: AndroidAdsUnitRequest): Promise<AndroidAdsRewardedResponse>;
  showInterstitial(options: AndroidAdsUnitRequest): Promise<AndroidAdsInterstitialResponse>;
  showBanner(options: AndroidAdsBannerRequest): Promise<AndroidAdsBannerResponse>;
  hideBanner(): Promise<AndroidAdsHideBannerResponse>;
}

const NATIVE_METHODS = [
  'initialize',
  'getStatus',
  'showRewarded',
  'showInterstitial',
  'showBanner',
  'hideBanner',
] as const;

/** Runtime shape check for injected objects or a proxy returned by `registerPlugin`. */
export function isAndroidAdsNative(value: unknown): value is AndroidAdsNative {
  if (typeof value !== 'object' || value === null) return false;
  try {
    const record = value as Record<string, unknown>;
    return NATIVE_METHODS.every((method) => typeof record[method] === 'function');
  } catch {
    return false;
  }
}

/** Compile-time check against the installed official Capacitor 9.2.1 typings. */
type OfficialRegisterPlugin = CapacitorGlobal['registerPlugin'];

/**
 * Lazily loads `@capacitor/core`, verifies that Capacitor is running natively
 * on Android and that the native bridge injected the `Sector07Ads` plugin
 * header, then calls the official `registerPlugin('Sector07Ads')` with no JS
 * implementation (so an absent native plugin can never be silently faked).
 *
 * Returns `null` on web, non-Android native platforms, a missing plugin or any
 * import/probe failure. Never throws, never touches DOM/window directly and
 * never shows ads by itself.
 */
export async function loadOfficialAndroidAdsNative(): Promise<AndroidAdsNative | null> {
  try {
    const core = await import('@capacitor/core');
    const officialRegister: OfficialRegisterPlugin = core.registerPlugin;
    if (typeof officialRegister !== 'function') return null;
    const capacitor = core.Capacitor;
    if (!capacitor.isNativePlatform()) return null;
    if (capacitor.getPlatform() !== 'android') return null;
    if (!capacitor.isPluginAvailable(ANDROID_ADS_PLUGIN_NAME)) return null;
    const registered = officialRegister<AndroidAdsNative>(ANDROID_ADS_PLUGIN_NAME);
    return isAndroidAdsNative(registered) ? registered : null;
  } catch {
    return null;
  }
}
