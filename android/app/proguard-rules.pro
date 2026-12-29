# WAR · Сектор 07 — R8/ProGuard rules for the release-candidate build.
#
# The Android SDK consumer rules from Capacitor, Yandex Mobile Ads 8.8.1 and
# MyTracker 3.6.0 are merged automatically. The rules below are additive:
# they keep our Capacitor bridge/entry points and JS interfaces explicit, and
# pin the SDK entry points that Sector07AdsPlugin invokes directly. Keeping
# minify/shrink enabled is intentional; do not disable R8 to hide a failure.

-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Application entry points and the native Capacitor bridge.
-keep class com.sector07.war.** { *; }
-keep class com.getcapacitor.** { *; }
-keep interface com.getcapacitor.** { *; }
-dontwarn com.getcapacitor.**

# WebView JavaScript bridges (androidBridge and Capacitor feature interfaces).
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Capacitor plugins are discovered and invoked by reflection. These mirror the
# official @capacitor/android consumer rules and keep the Sector07Ads contract
# (annotation, PluginMethod public methods, callbacks) under R8 full mode.
-keep @com.getcapacitor.annotation.CapacitorPlugin public class * { *; }
-keep public class * extends com.getcapacitor.Plugin { *; }
-keep @interface com.getcapacitor.annotation.** { *; }
-keep @interface com.getcapacitor.PluginMethod { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod public <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
}

# Yandex Mobile Ads SDK 8.8.1 (RSYA). Its AAR consumer rules already preserve
# com.yandex.mobile.ads names, yads diagnostics and required -dontwarn entries.
# Additive keeps pin the public entry points called by Sector07AdsPlugin.
-keep class com.yandex.mobile.ads.common.YandexAds { *; }
-keep class com.yandex.mobile.ads.common.AdRequest { *; }
-keep class com.yandex.mobile.ads.rewarded.** { *; }
-keep class com.yandex.mobile.ads.interstitial.** { *; }
-keep class com.yandex.mobile.ads.banner.** { *; }
-dontwarn com.yandex.mobile.ads.**
-dontwarn com.monetization.ads.**
-dontwarn yads.**

# MyTracker 3.6.0. Its AAR consumer rules already keep com.my.tracker.** and
# suppress optional integration warnings; keep the invoked entry point explicit.
-keep class com.my.tracker.MyTracker { *; }
-dontwarn com.my.tracker.**
