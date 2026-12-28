package com.sector07.war;

import android.app.Activity;
import android.app.Application;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.my.tracker.MyTracker;
import com.yandex.mobile.ads.banner.BannerAdEventListener;
import com.yandex.mobile.ads.banner.BannerAdSize;
import com.yandex.mobile.ads.banner.BannerAdView;
import com.yandex.mobile.ads.common.AdError;
import com.yandex.mobile.ads.common.AdRequest;
import com.yandex.mobile.ads.common.AdRequestError;
import com.yandex.mobile.ads.common.ImpressionData;
import com.yandex.mobile.ads.common.YandexAds;
import com.yandex.mobile.ads.interstitial.InterstitialAd;
import com.yandex.mobile.ads.interstitial.InterstitialAdEventListener;
import com.yandex.mobile.ads.interstitial.InterstitialAdLoadListener;
import com.yandex.mobile.ads.interstitial.InterstitialAdLoader;
import com.yandex.mobile.ads.rewarded.Reward;
import com.yandex.mobile.ads.rewarded.RewardedAd;
import com.yandex.mobile.ads.rewarded.RewardedAdEventListener;
import com.yandex.mobile.ads.rewarded.RewardedAdLoadListener;
import com.yandex.mobile.ads.rewarded.RewardedAdLoader;

/**
 * Minimal native bridge for Yandex Mobile Ads 8.8.1 (RSYA) and MyTracker 3.6.0.
 *
 * <p>This class is compiled into the debug APK, but it is not wired to the JS
 * AdsPort/analytics yet and has not been exercised on a device or against a
 * live ad network. It never auto-initializes anything: the JS caller must pass
 * an explicit boolean {@code consent}. When consent is declined no SDK is
 * initialized and ad requests are rejected. Yandex calls run on the main
 * thread. MyTracker is initialized only when consent is granted and a usable
 * tracker id is configured through resources/build environment; placeholders
 * are ignored. The plugin never returns the tracker id to JS or logs it.
 */
@CapacitorPlugin(name = "Sector07Ads")
public class Sector07AdsPlugin extends Plugin {

    private static final String PLACEHOLDER_PREFIX = "REPLACE_WITH_";
    private static final String PLACEHOLDER_TRACKER_ID = "REPLACE_WITH_MYTRACKER_API_KEY";

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private boolean destroyed = false;
    private boolean consentGranted = false;
    private boolean sdkInitialized = false;
    private boolean initializing = false;
    private boolean trackerInitialized = false;
    private PluginCall pendingInitCall = null;

    private RewardedAdLoader rewardedLoader = null;
    private RewardedAd rewardedAd = null;
    private PluginCall pendingRewardedCall = null;

    private InterstitialAdLoader interstitialLoader = null;
    private InterstitialAd interstitialAd = null;
    private PluginCall pendingInterstitialCall = null;

    private BannerAdView bannerView = null;
    private PluginCall pendingBannerCall = null;
    private String bannerPosition = "bottom";

    @PluginMethod
    public void initialize(PluginCall call) {
        Boolean consent = call.getBoolean("consent");
        if (consent == null) {
            call.reject("Explicit boolean consent is required before initializing ads or MyTracker", "consent_required");
            return;
        }
        boolean locationTracking = Boolean.TRUE.equals(call.getBoolean("locationTracking", Boolean.FALSE));
        boolean ageRestricted = Boolean.TRUE.equals(call.getBoolean("ageRestricted", Boolean.FALSE));
        boolean granted = consent.booleanValue();
        runOnMain(() -> initializeOnMain(call, granted, locationTracking, ageRestricted));
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        runOnMain(() -> {
            JSObject result = statusResult(destroyed ? "destroyed" : "ok");
            result.put("rewardedBusy", pendingRewardedCall != null);
            result.put("interstitialBusy", pendingInterstitialCall != null);
            result.put("bannerVisible", bannerView != null);
            result.put("bannerLoading", pendingBannerCall != null);
            call.resolve(result);
        });
    }

    @PluginMethod
    public void showRewarded(PluginCall call) {
        final String adUnitId = call.getString("adUnitId");
        if (adUnitId == null || adUnitId.trim().isEmpty()) {
            call.reject("adUnitId is required", "ad_unit_required");
            return;
        }
        final String unitId = adUnitId.trim();
        runOnMain(() -> {
            if (!requireAdsReady(call)) {
                return;
            }
            Activity activity = getActivity();
            if (activity == null) {
                call.reject("Activity is unavailable", "no_activity");
                return;
            }
            if (pendingRewardedCall != null || rewardedAd != null) {
                call.reject("A rewarded ad is already active", "busy");
                return;
            }
            final RewardedAdLoader loader = new RewardedAdLoader(activity);
            rewardedLoader = loader;
            pendingRewardedCall = call;
            try {
                loader.loadAd(
                    new AdRequest.Builder(unitId).build(),
                    new RewardedAdLoadListener() {
                        @Override
                        public void onAdLoaded(RewardedAd ad) {
                            runOnMain(() -> {
                                if (pendingRewardedCall != call) {
                                    return;
                                }
                                if (destroyed) {
                                    failRewarded(call, "destroyed", "Rewarded ad loaded after teardown");
                                    return;
                                }
                                rewardedAd = ad;
                                presentRewarded(activity, ad, call);
                            });
                        }

                        @Override
                        public void onAdFailedToLoad(AdRequestError error) {
                            runOnMain(() -> failRewarded(call, "rewarded_load_failed", formatAdRequestError(error)));
                        }
                    }
                );
            } catch (RuntimeException error) {
                failRewarded(call, "rewarded_load_failed", "Rewarded ad request failed: " + safeMessage(error));
            }
        });
    }

    @PluginMethod
    public void showInterstitial(PluginCall call) {
        final String adUnitId = call.getString("adUnitId");
        if (adUnitId == null || adUnitId.trim().isEmpty()) {
            call.reject("adUnitId is required", "ad_unit_required");
            return;
        }
        final String unitId = adUnitId.trim();
        runOnMain(() -> {
            if (!requireAdsReady(call)) {
                return;
            }
            Activity activity = getActivity();
            if (activity == null) {
                call.reject("Activity is unavailable", "no_activity");
                return;
            }
            if (pendingInterstitialCall != null || interstitialAd != null) {
                call.reject("An interstitial ad is already active", "busy");
                return;
            }
            final InterstitialAdLoader loader = new InterstitialAdLoader(activity);
            interstitialLoader = loader;
            pendingInterstitialCall = call;
            try {
                loader.loadAd(
                    new AdRequest.Builder(unitId).build(),
                    new InterstitialAdLoadListener() {
                        @Override
                        public void onAdLoaded(InterstitialAd ad) {
                            runOnMain(() -> {
                                if (pendingInterstitialCall != call) {
                                    return;
                                }
                                if (destroyed) {
                                    failInterstitial(call, "destroyed", "Interstitial ad loaded after teardown");
                                    return;
                                }
                                interstitialAd = ad;
                                presentInterstitial(activity, ad, call);
                            });
                        }

                        @Override
                        public void onAdFailedToLoad(AdRequestError error) {
                            runOnMain(() ->
                                failInterstitial(call, "interstitial_load_failed", formatAdRequestError(error))
                            );
                        }
                    }
                );
            } catch (RuntimeException error) {
                failInterstitial(
                    call,
                    "interstitial_load_failed",
                    "Interstitial ad request failed: " + safeMessage(error)
                );
            }
        });
    }

    @PluginMethod
    public void showBanner(PluginCall call) {
        final String adUnitId = call.getString("adUnitId");
        if (adUnitId == null || adUnitId.trim().isEmpty()) {
            call.reject("adUnitId is required", "ad_unit_required");
            return;
        }
        String requestedPosition = call.getString("position", "bottom");
        final String position = "top".equalsIgnoreCase(requestedPosition) ? "top" : "bottom";
        final String unitId = adUnitId.trim();
        runOnMain(() -> {
            if (!requireAdsReady(call)) {
                return;
            }
            Activity activity = getActivity();
            if (activity == null) {
                call.reject("Activity is unavailable", "no_activity");
                return;
            }
            if (pendingBannerCall != null || bannerView != null) {
                call.reject("A banner is already active; call hideBanner first", "busy");
                return;
            }
            final ViewGroup root = activity.findViewById(android.R.id.content);
            if (root == null) {
                call.reject("Activity content view is unavailable", "no_content_view");
                return;
            }
            final BannerAdView banner;
            try {
                DisplayMetrics metrics = activity.getResources().getDisplayMetrics();
                int widthDp = Math.max(1, Math.round(metrics.widthPixels / metrics.density));
                banner = new BannerAdView(activity);
                banner.setAdSize(BannerAdSize.sticky(activity, widthDp));
                FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    "top".equals(position) ? Gravity.TOP : Gravity.BOTTOM
                );
                banner.setLayoutParams(params);
                banner.setBannerAdEventListener(new BannerAdEventListener() {
                    @Override
                    public void onAdLoaded() {
                        runOnMain(() -> {
                            if (pendingBannerCall != call) {
                                return;
                            }
                            pendingBannerCall = null;
                            JSObject result = new JSObject();
                            result.put("loaded", true);
                            result.put("position", position);
                            call.resolve(result);
                        });
                    }

                    @Override
                    public void onAdFailedToLoad(AdRequestError error) {
                        runOnMain(() -> failBanner(call, "banner_load_failed", formatAdRequestError(error)));
                    }

                    @Override
                    public void onAdClicked() {}

                    @Override
                    public void onImpression(ImpressionData impressionData) {}
                });
                root.addView(banner);
            } catch (RuntimeException error) {
                call.reject("Banner creation failed: " + safeMessage(error), "banner_create_failed");
                return;
            }
            bannerView = banner;
            pendingBannerCall = call;
            bannerPosition = position;
            try {
                banner.loadAd(new AdRequest.Builder(unitId).build());
            } catch (RuntimeException error) {
                failBanner(call, "banner_load_failed", "Banner request failed: " + safeMessage(error));
            }
        });
    }

    @PluginMethod
    public void hideBanner(PluginCall call) {
        runOnMain(() -> {
            if (destroyed) {
                call.reject("Sector07Ads plugin is destroyed", "destroyed");
                return;
            }
            boolean hadBanner = bannerView != null || pendingBannerCall != null;
            PluginCall bannerCall = pendingBannerCall;
            pendingBannerCall = null;
            if (bannerCall != null) {
                bannerCall.reject("Banner load was cancelled", "banner_cancelled");
            }
            destroyBanner();
            JSObject result = new JSObject();
            result.put("hidden", hadBanner);
            call.resolve(result);
        });
    }

    @Override
    public void handleOnDestroy() {
        runOnMain(() -> {
            destroyed = true;
            initializing = false;
            PluginCall initCall = pendingInitCall;
            pendingInitCall = null;
            if (initCall != null) {
                initCall.reject("Sector07Ads plugin was destroyed", "destroyed");
            }
            PluginCall rewardedCall = pendingRewardedCall;
            cleanupRewarded();
            if (rewardedCall != null) {
                rewardedCall.reject("Sector07Ads plugin was destroyed", "destroyed");
            }
            PluginCall interstitialCall = pendingInterstitialCall;
            cleanupInterstitial();
            if (interstitialCall != null) {
                interstitialCall.reject("Sector07Ads plugin was destroyed", "destroyed");
            }
            PluginCall bannerCall = pendingBannerCall;
            pendingBannerCall = null;
            destroyBanner();
            if (bannerCall != null) {
                bannerCall.reject("Sector07Ads plugin was destroyed", "destroyed");
            }
        });
        super.handleOnDestroy();
    }

    private void initializeOnMain(
        PluginCall call,
        boolean consent,
        boolean locationTracking,
        boolean ageRestricted
    ) {
        if (destroyed) {
            call.reject("Sector07Ads plugin is destroyed", "destroyed");
            return;
        }
        final Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity is unavailable", "no_activity");
            return;
        }
        if (!consent) {
            consentGranted = false;
            if (sdkInitialized) {
                try {
                    YandexAds.setUserConsent(false);
                } catch (RuntimeException ignored) {
                    // Consent state in JS remains declined even if the SDK throws.
                }
            }
            call.resolve(statusResult("consent_declined"));
            return;
        }
        try {
            YandexAds.setUserConsent(true);
            YandexAds.setLocationTracking(locationTracking);
            YandexAds.setAgeRestricted(ageRestricted);
        } catch (RuntimeException error) {
            consentGranted = false;
            call.reject("Yandex Mobile Ads consent setup failed: " + safeMessage(error), "ads_consent_failed");
            return;
        }
        consentGranted = true;
        boolean trackerConfigured = resolveTrackerId() != null;
        if (sdkInitialized && (!trackerConfigured || trackerInitialized)) {
            call.resolve(statusResult("already_initialized"));
            return;
        }
        if (initializing) {
            call.reject("Initialization is already in progress", "initialization_in_progress");
            return;
        }
        initializing = true;
        pendingInitCall = call;
        if (sdkInitialized) {
            initializeTrackerIfConfigured(activity);
            finishInitialization();
            return;
        }
        try {
            YandexAds.initialize(
                activity,
                () ->
                    runOnMain(() -> {
                        sdkInitialized = true;
                        if (!destroyed) {
                            initializeTrackerIfConfigured(activity);
                        }
                        finishInitialization();
                    })
            );
        } catch (RuntimeException error) {
            initializing = false;
            pendingInitCall = null;
            call.reject("Yandex Mobile Ads initialization failed: " + safeMessage(error), "ads_init_failed");
        }
    }

    private void finishInitialization() {
        initializing = false;
        PluginCall call = pendingInitCall;
        pendingInitCall = null;
        if (call == null) {
            return;
        }
        if (destroyed) {
            call.reject("Sector07Ads plugin was destroyed during initialization", "destroyed");
            return;
        }
        String status = !sdkInitialized
            ? "not_initialized"
            : (resolveTrackerId() != null && !trackerInitialized ? "ads_initialized_tracker_failed" : "initialized");
        call.resolve(statusResult(status));
    }

    private void initializeTrackerIfConfigured(Activity activity) {
        if (trackerInitialized) {
            return;
        }
        String trackerId = resolveTrackerId();
        if (trackerId == null) {
            return;
        }
        try {
            Application application = activity.getApplication();
            if (application == null) {
                return;
            }
            MyTracker.initTracker(trackerId, application);
            trackerInitialized = true;
        } catch (RuntimeException error) {
            // Do not log or return the tracker id or arbitrary exception text here.
            trackerInitialized = false;
        }
    }

    private void presentRewarded(Activity activity, RewardedAd ad, PluginCall call) {
        final boolean[] rewarded = new boolean[] { false };
        final String[] rewardType = new String[] { "" };
        final int[] rewardAmount = new int[] { 0 };
        ad.setAdEventListener(
            new RewardedAdEventListener() {
                @Override
                public void onAdShown() {}

                @Override
                public void onAdFailedToShow(AdError error) {
                    runOnMain(() ->
                        failRewarded(call, "rewarded_show_failed", formatAdShowError("Rewarded ad failed to show", error))
                    );
                }

                @Override
                public void onAdDismissed() {
                    runOnMain(() -> {
                        if (pendingRewardedCall != call) {
                            return;
                        }
                        cleanupRewarded();
                        JSObject result = new JSObject();
                        result.put("completed", rewarded[0]);
                        result.put("dismissed", true);
                        result.put("rewardType", rewardType[0] == null ? "" : rewardType[0]);
                        result.put("rewardAmount", rewardAmount[0]);
                        call.resolve(result);
                    });
                }

                @Override
                public void onAdClicked() {}

                @Override
                public void onAdImpression(ImpressionData impressionData) {}

                @Override
                public void onRewarded(Reward reward) {
                    if (reward != null) {
                        rewarded[0] = true;
                        rewardType[0] = reward.getType();
                        rewardAmount[0] = reward.getAmount();
                    }
                }
            }
        );
        try {
            ad.show(activity);
        } catch (RuntimeException error) {
            failRewarded(call, "rewarded_show_failed", "Rewarded ad failed to show: " + safeMessage(error));
        }
    }

    private void failRewarded(PluginCall call, String code, String message) {
        if (pendingRewardedCall != call) {
            return;
        }
        cleanupRewarded();
        call.reject(message, code);
    }

    private void cleanupRewarded() {
        RewardedAd ad = rewardedAd;
        rewardedAd = null;
        if (ad != null) {
            try {
                ad.setAdEventListener(null);
            } catch (RuntimeException ignored) {
                // Releasing native resources is best-effort during failure/teardown.
            }
        }
        RewardedAdLoader loader = rewardedLoader;
        rewardedLoader = null;
        if (loader != null) {
            try {
                loader.cancelLoading();
            } catch (RuntimeException ignored) {
                // Best-effort cancellation.
            }
        }
        pendingRewardedCall = null;
    }

    private void presentInterstitial(Activity activity, InterstitialAd ad, PluginCall call) {
        ad.setAdEventListener(
            new InterstitialAdEventListener() {
                @Override
                public void onAdShown() {}

                @Override
                public void onAdFailedToShow(AdError error) {
                    runOnMain(() ->
                        failInterstitial(
                            call,
                            "interstitial_show_failed",
                            formatAdShowError("Interstitial ad failed to show", error)
                        )
                    );
                }

                @Override
                public void onAdDismissed() {
                    runOnMain(() -> {
                        if (pendingInterstitialCall != call) {
                            return;
                        }
                        cleanupInterstitial();
                        JSObject result = new JSObject();
                        result.put("shown", true);
                        result.put("dismissed", true);
                        call.resolve(result);
                    });
                }

                @Override
                public void onAdClicked() {}

                @Override
                public void onAdImpression(ImpressionData impressionData) {}
            }
        );
        try {
            ad.show(activity);
        } catch (RuntimeException error) {
            failInterstitial(call, "interstitial_show_failed", "Interstitial ad failed to show: " + safeMessage(error));
        }
    }

    private void failInterstitial(PluginCall call, String code, String message) {
        if (pendingInterstitialCall != call) {
            return;
        }
        cleanupInterstitial();
        call.reject(message, code);
    }

    private void cleanupInterstitial() {
        InterstitialAd ad = interstitialAd;
        interstitialAd = null;
        if (ad != null) {
            try {
                ad.setAdEventListener(null);
            } catch (RuntimeException ignored) {
                // Best-effort cleanup.
            }
        }
        InterstitialAdLoader loader = interstitialLoader;
        interstitialLoader = null;
        if (loader != null) {
            try {
                loader.cancelLoading();
            } catch (RuntimeException ignored) {
                // Best-effort cancellation.
            }
        }
        pendingInterstitialCall = null;
    }

    private void failBanner(PluginCall call, String code, String message) {
        if (pendingBannerCall != call) {
            return;
        }
        pendingBannerCall = null;
        destroyBanner();
        call.reject(message, code);
    }

    private void destroyBanner() {
        BannerAdView banner = bannerView;
        bannerView = null;
        if (banner == null) {
            return;
        }
        ViewGroup parent = banner.getParent() instanceof ViewGroup ? (ViewGroup) banner.getParent() : null;
        if (parent != null) {
            parent.removeView(banner);
        }
        try {
            banner.destroy();
        } catch (RuntimeException ignored) {
            // Best-effort cleanup.
        }
    }

    private boolean requireAdsReady(PluginCall call) {
        if (destroyed) {
            call.reject("Sector07Ads plugin is destroyed", "destroyed");
            return false;
        }
        if (!consentGranted) {
            call.reject("Explicit ad consent is required before requesting ads", "consent_required");
            return false;
        }
        if (!sdkInitialized) {
            call.reject("Yandex Mobile Ads is not initialized", "not_initialized");
            return false;
        }
        return true;
    }

    private JSObject statusResult(String status) {
        JSObject result = new JSObject();
        result.put("adsInitialized", sdkInitialized);
        result.put("consentGranted", consentGranted);
        result.put("trackerConfigured", resolveTrackerId() != null);
        result.put("trackerInitialized", trackerInitialized);
        result.put("status", status);
        return result;
    }

    private String resolveTrackerId() {
        String injected = readStringResource(R.string.mytracker_api_key_injected);
        if (isUsableTrackerId(injected)) {
            return injected;
        }
        String fallback = readStringResource(R.string.mytracker_api_key);
        return isUsableTrackerId(fallback) ? fallback : null;
    }

    private String readStringResource(int resourceId) {
        try {
            String value = getContext().getString(resourceId);
            return value == null ? "" : value.trim();
        } catch (RuntimeException error) {
            return "";
        }
    }

    private static boolean isUsableTrackerId(String value) {
        return (
            value != null &&
            !value.isEmpty() &&
            !value.startsWith(PLACEHOLDER_PREFIX) &&
            !value.equals(PLACEHOLDER_TRACKER_ID) &&
            !value.contains(PLACEHOLDER_PREFIX)
        );
    }

    private static String formatAdRequestError(AdRequestError error) {
        if (error == null) {
            return "Yandex ad request failed";
        }
        String description = error.getDescription();
        String suffix = description == null || description.isEmpty() ? "" : ": " + description;
        return "Yandex ad request failed (code " + error.getCode() + ")" + suffix;
    }

    private static String formatAdShowError(String prefix, AdError error) {
        if (error == null || error.getDescription() == null || error.getDescription().isEmpty()) {
            return prefix;
        }
        return prefix + ": " + error.getDescription();
    }

    private static String safeMessage(Throwable error) {
        String message = error.getMessage();
        return message == null || message.isEmpty() ? error.getClass().getSimpleName() : message;
    }

    private void runOnMain(Runnable action) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            action.run();
        } else {
            mainHandler.post(action);
        }
    }
}
