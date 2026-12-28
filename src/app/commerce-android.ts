/**
 * Android ads-only commerce composition (selected by the `@commerce` Vite
 * alias only for GAMEKIT_PLATFORM=android).
 *
 * - No Android billing/purchases are invented: `CommerceController` receives
 *   `purchases: undefined`, so the storefront renders only the rewarded block
 *   and the consent slice. Rewarded completion grants +15 premium crystals
 *   through the existing `CareerStore.applyCommerceGrant` ledger with the
 *   idempotent transaction id `reward:<requestId>` (the same product/amount as
 *   Playgama/VK).
 * - Ad unit ids are build-time Vite env values, never repository constants:
 *   `VITE_ANDROID_REWARDED_AD_UNIT_ID` and
 *   `VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID`. Only a non-empty trimmed string
 *   without whitespace/control characters (at most 256 chars) is accepted;
 *   anything else disables that format. With no valid id at all the consent
 *   block and the whole commerce section stay hidden and the native SDK is
 *   never touched.
 * - Consent is explicit and fail-closed. `AdsConsentStore` reads the fixed
 *   key from the storage passed by WarApp after `platform.init()` completed.
 *   `unset`/`invalid`/unreadable state shows the «Реклама и аналитика» prompt;
 *   nothing is initialized and no ad can be shown before literal `granted`.
 *   Storage errors become fixed localized messages (raw exceptions are never
 *   surfaced) and never count as consent.
 * - With `granted`, `adapter.initialize(true)` runs only from `start()` (or a
 *   later explicit grant) through one shared in-flight promise. Repeated
 *   `start()`/`open()` calls never duplicate native initialize. On
 *   granted→denied the adapter's `initialize(false)` revokes the JS state
 *   immediately (no native `initialize(false)` call; the adapter only hides a
 *   visible banner best-effort), pending operations settle without reward and
 *   the UI hides all ad buttons. A later grant retries once for that grant.
 * - Interstitial uses only the existing `notifyNaturalBreak()` hook and the
 *   controller's menu gate/cooldown; without an interstitial id its capability
 *   is false and the hook silently does nothing.
 * - `dispose()` releases listeners and the adapter. `onAdActivity` is passed
 *   through to the controller so WarApp suppresses game audio during ads.
 */

import {
  ADS_CONSENT_STORAGE_KEY,
  AdsConsentStore,
  type AdsConsentState,
} from '../platform/android/ads-consent';
import { AndroidAdsAdapter } from '../platform/android/android-ads-adapter';
import type {
  AndroidAdUnitIds,
  AndroidAdsAdapterOptions,
  AndroidAdsLogger,
} from '../platform/android/android-ads-adapter';
import type { AndroidAdsNative } from '../platform/android/sector07-ads-native';
import { CommerceController, DEFAULT_INTERSTITIAL_COOLDOWN_MS } from './commerce-controller';
import type { CommerceCreateOptions, CreateWarCommerce, WarCommerce } from './commerce-types';
import type { CommerceConsentState, CommerceConsentView, CommerceView } from '../ui/components/ui.types';
import { t, translate, type MessageKey } from '../i18n';

export const ANDROID_REWARDED_AD_ENV = 'VITE_ANDROID_REWARDED_AD_UNIT_ID';
export const ANDROID_INTERSTITIAL_AD_ENV = 'VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID';

/** Rewarded configuration shared with the VK/Playgama ledger product. */
export const ANDROID_REWARDED_AD = Object.freeze({
  productId: 'rewarded_ad',
  amount: 15,
});

export interface AndroidRewardedAdConfig {
  readonly productId: string;
  readonly amount: number;
}

/** Build-time Vite env source; tests inject a plain object. */
export interface AndroidAdsEnvLike {
  readonly VITE_ANDROID_REWARDED_AD_UNIT_ID?: unknown;
  readonly VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID?: unknown;
}

export interface AndroidCommerceRuntimeOverrides {
  /**
   * Injected native port. `undefined` uses the lazy official
   * `registerPlugin('Sector07Ads')` loader; `null` disables the SDK.
   */
  readonly native?: AndroidAdsNative | null;
  /** Env source; defaults to `import.meta.env` (Vite build-time values). */
  readonly env?: AndroidAdsEnvLike;
  readonly rewarded?: AndroidRewardedAdConfig;
  readonly createRequestId?: () => string;
  readonly isSafeToShowRewarded?: () => boolean;
  readonly isSafeToShowInterstitial?: () => boolean;
  readonly interstitialCooldownMs?: number;
  readonly now?: () => number;
  readonly onAdActivity?: (active: boolean) => void;
  readonly logger?: AndroidAdsLogger;
}

type EffectiveConsent = AdsConsentState | 'error';

const MAX_AD_UNIT_ID_LENGTH = 256;

/**
 * Fixed consent-error messages in the Russian source locale, kept as exported
 * references for existing consumers/tests. Runtime UI resolves the same keys
 * through `t()` in the active locale (see `consentView`).
 */
export const ANDROID_CONSENT_STORAGE_READ_ERROR = translate('ru', 'commerce.consent.error.read');
export const ANDROID_CONSENT_STORAGE_UNAVAILABLE_ERROR = translate(
  'ru',
  'commerce.consent.error.unavailable',
);
export const ANDROID_CONSENT_WRITE_GRANT_ERROR = translate('ru', 'commerce.consent.error.writeGrant');
export const ANDROID_CONSENT_WRITE_DENY_ERROR = translate('ru', 'commerce.consent.error.writeDeny');
export const ANDROID_CONSENT_WRITE_REJECTED_ERROR = translate('ru', 'commerce.consent.error.writeRejected');

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function readRejectedCount(value: unknown): number | null {
  if (typeof value !== 'object' || value === null) return null;
  const count = (value as { rejectedWrites?: unknown }).rejectedWrites;
  return typeof count === 'number' && Number.isFinite(count) ? count : null;
}

function readRejectedKey(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const key = (value as { lastRejectedKey?: unknown }).lastRejectedKey;
  return typeof key === 'string' ? key : null;
}

/**
 * AndroidSyncStorage reports queued Preferences write rejections through
 * `status`/`onChange` instead of throwing from `setItem`. Observe that
 * optional surface (and fake storages implementing it) so a background
 * rejection of the consent key still fails closed in the current session.
 * Storages without it (plain synchronous fakes/adapters) stay unaffected.
 */
function observeStorageRejections(
  storage: NonNullable<CommerceCreateOptions['storage']>,
  onConsentRejected: () => void,
): () => void {
  const candidate = storage as unknown as { readonly status?: unknown; readonly onChange?: unknown };
  if (typeof candidate !== 'object' || candidate === null) return () => {};
  if (typeof candidate.onChange !== 'function') return () => {};
  const initialRejected = readRejectedCount(candidate.status);
  if (initialRejected === null) return () => {};
  let lastRejected = initialRejected;
  const listener = (status: unknown): void => {
    const rejected = readRejectedCount(status);
    if (rejected === null || rejected <= lastRejected) return;
    const key = readRejectedKey(status);
    lastRejected = rejected;
    if (key === ADS_CONSENT_STORAGE_KEY) onConsentRejected();
  };
  try {
    const unsubscribe = (candidate.onChange as (listener: (status: unknown) => void) => unknown).call(
      storage,
      listener,
    );
    if (typeof unsubscribe !== 'function') return () => {};
    return () => {
      try {
        (unsubscribe as () => void)();
      } catch {
        // Unsubscribing from a failing storage must not break teardown.
      }
    };
  } catch {
    return () => {};
  }
}

/**
 * Normalizes one build-time ad unit id. Only a non-empty string without
 * whitespace or control characters (after trimming surrounding whitespace) and
 * at most 256 characters is valid; everything else returns `undefined`.
 * Invalid env values never fail the build and never surface in logs.
 */
export function normalizeAndroidAdUnitId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_AD_UNIT_ID_LENGTH) return undefined;
  if (/\s/.test(trimmed) || hasControlCharacters(trimmed)) return undefined;
  return trimmed;
}

/** Resolves normalized rewarded/interstitial ids from the given env source. */
export function resolveAndroidAdUnitIds(env: AndroidAdsEnvLike): AndroidAdUnitIds {
  const ids: { rewarded?: string; interstitial?: string } = {};
  const rewarded = normalizeAndroidAdUnitId(env.VITE_ANDROID_REWARDED_AD_UNIT_ID);
  if (rewarded !== undefined) ids.rewarded = rewarded;
  const interstitial = normalizeAndroidAdUnitId(env.VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID);
  if (interstitial !== undefined) ids.interstitial = interstitial;
  return ids;
}

/** Reads only the two Android ad env keys injected by Vite at build time. */
function readBuildEnv(): AndroidAdsEnvLike {
  const env: Record<string, unknown> = import.meta.env;
  return {
    VITE_ANDROID_REWARDED_AD_UNIT_ID: env['VITE_ANDROID_REWARDED_AD_UNIT_ID'],
    VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID: env['VITE_ANDROID_INTERSTITIAL_AD_UNIT_ID'],
  };
}

export function createAndroidCommerce(
  options: CommerceCreateOptions,
  overrides: AndroidCommerceRuntimeOverrides = {},
): WarCommerce {
  const env: AndroidAdsEnvLike = overrides.env ?? readBuildEnv();
  const adUnitIds = resolveAndroidAdUnitIds(env);
  const adsConfigured = adUnitIds.rewarded !== undefined || adUnitIds.interstitial !== undefined;
  const rewarded = overrides.rewarded ?? ANDROID_REWARDED_AD;
  const safeToShow = overrides.isSafeToShowRewarded ?? options.isSafeToShowRewarded;
  const safeToShowInterstitial = overrides.isSafeToShowInterstitial ?? options.isSafeToShowInterstitial;
  const onAdActivity = overrides.onAdActivity ?? options.onAdActivity;

  const consentStore = options.storage === undefined ? null : new AdsConsentStore(options.storage);

  let disposed = false;
  let started = false;
  let consentLoaded = false;
  let effectiveConsent: EffectiveConsent = 'unset';
  let promptOpen = false;
  let consentErrorKey: MessageKey | null = null;
  let startPromise: Promise<void> | null = null;
  let initInFlight: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  const adapterOptions: AndroidAdsAdapterOptions = {
    native: overrides.native,
    adUnitIds,
    consent: () => effectiveConsent === 'granted',
    ...(overrides.logger !== undefined ? { logger: overrides.logger } : {}),
  };
  const adapter = new AndroidAdsAdapter(adapterOptions);

  const controller = new CommerceController({
    ads: adapter,
    career: options.career,
    // No purchases port/grantMap: ads-only Android slice.
    rewarded: { productId: rewarded.productId, amount: rewarded.amount },
    ...(overrides.createRequestId !== undefined ? { createRequestId: overrides.createRequestId } : {}),
    ...(safeToShow !== undefined ? { isSafeToShowRewarded: safeToShow } : {}),
    ...(safeToShowInterstitial !== undefined ? { isSafeToShowInterstitial: safeToShowInterstitial } : {}),
    interstitialCooldownMs: overrides.interstitialCooldownMs ?? DEFAULT_INTERSTITIAL_COOLDOWN_MS,
    ...(overrides.now !== undefined ? { now: overrides.now } : {}),
    ...(onAdActivity !== undefined ? { onAdActivity } : {}),
    onDispose: () => {
      adapter.dispose();
    },
  });

  function emit(): void {
    if (disposed) return;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // UI listener failures must not break consent or commerce state.
      }
    }
  }

  controller.subscribe(() => {
    emit();
  });

  function loadConsent(): void {
    consentLoaded = true;
    promptOpen = false;
    if (!adsConfigured) {
      effectiveConsent = 'unset';
      consentErrorKey = null;
      return;
    }
    if (consentStore === null) {
      effectiveConsent = 'error';
      consentErrorKey = 'commerce.consent.error.unavailable';
      return;
    }
    try {
      effectiveConsent = consentStore.read();
      consentErrorKey = null;
    } catch {
      // Fail closed: unreadable storage is never treated as consent and the
      // raw exception text never reaches the UI.
      effectiveConsent = 'error';
      consentErrorKey = 'commerce.consent.error.read';
    }
  }

  /**
   * Initializes (or retries, when not already ready/in-flight) the adapter
   * for the current affirmative consent. Shared by start/open/grant so
   * parallel or repeated calls never duplicate native initialize.
   */
  function ensureInitialized(): Promise<void> {
    if (disposed || !adsConfigured || effectiveConsent !== 'granted') return Promise.resolve();
    if (initInFlight !== null) return initInFlight;
    if (adapter.status === 'ready' || adapter.status === 'initializing') return Promise.resolve();
    const task = (async () => {
      while (!disposed && effectiveConsent === 'granted') {
        try {
          await adapter.initialize(true);
        } catch {
          // AndroidAdsAdapter.initialize never rejects; keep optional commerce
          // failure-safe even if that contract ever changes.
          break;
        }
        if (disposed || effectiveConsent !== 'granted') break;
        if (adapter.status === 'unavailable' && adapter.lastErrorCode === 'consent_required') {
          // A revoke raced with this attempt (for example granted→denied→
          // granted while native initialization was pending). Retry once for
          // the renewed explicit grant instead of staying unavailable.
          continue;
        }
        break;
      }
      if (!disposed) controller.refresh();
    })();
    initInFlight = task;
    const clear = (): void => {
      if (initInFlight === task) initInFlight = null;
    };
    void task.then(clear, clear);
    return task;
  }

  /** Revokes the adapter's JS state without calling native initialize(false). */
  function revokeNative(): void {
    try {
      void adapter.initialize(false);
    } catch {
      // initialize(false) never rejects; revocation stays fail-safe.
    }
  }

  function handleStorageRejection(): void {
    if (disposed) return;
    if (effectiveConsent === 'granted') {
      effectiveConsent = 'error';
      promptOpen = false;
      consentErrorKey = 'commerce.consent.error.writeRejected';
      revokeNative();
      if (started) emit();
      return;
    }
    if (effectiveConsent === 'denied') {
      consentErrorKey = 'commerce.consent.error.writeDeny';
      if (started) emit();
    }
  }

  function start(): Promise<void> {
    if (disposed) return Promise.resolve();
    if (startPromise !== null) return startPromise;
    const task = (async () => {
      if (!consentLoaded) loadConsent();
      started = true;
      try {
        await controller.start();
      } catch {
        // Optional commerce must never break game boot.
      }
      if (disposed) return;
      // Controller.start emits synchronously on its first call; emit again
      // after the await so listeners attached during boot receive the
      // consent-aware view.
      emit();
      if (adsConfigured && effectiveConsent === 'granted') {
        await ensureInitialized();
      }
    })();
    startPromise = task;
    return task;
  }

  function decideConsent(decision: 'granted' | 'denied'): void {
    if (disposed || !adsConfigured) return;
    if (decision !== 'granted' && decision !== 'denied') return;
    consentLoaded = true;
    if (consentStore === null) {
      consentErrorKey = 'commerce.consent.error.unavailable';
      if (started) emit();
      return;
    }
    if (decision === 'granted') {
      try {
        consentStore.write('granted');
      } catch {
        consentErrorKey = 'commerce.consent.error.writeGrant';
        if (started) emit();
        return;
      }
      effectiveConsent = 'granted';
      promptOpen = false;
      consentErrorKey = null;
      if (!started) {
        void start();
        return;
      }
      emit();
      void ensureInitialized();
      return;
    }
    // Explicit refusal: write when possible, but never keep showing ads in
    // this session just because persisting the refusal failed.
    let writeFailed = false;
    try {
      consentStore.write('denied');
    } catch {
      writeFailed = true;
    }
    effectiveConsent = 'denied';
    promptOpen = false;
    consentErrorKey = writeFailed ? 'commerce.consent.error.writeDeny' : null;
    revokeNative();
    if (!started) {
      void start();
      return;
    }
    emit();
  }

  function changeConsent(): void {
    if (disposed || !started || !adsConfigured) return;
    promptOpen = true;
    consentErrorKey = null;
    emit();
  }

  function consentView(): CommerceConsentView {
    let state: CommerceConsentState;
    if (effectiveConsent === 'granted' || effectiveConsent === 'denied') {
      state = promptOpen ? 'prompt' : effectiveConsent;
    } else {
      state = 'prompt';
    }
    return { state, error: consentErrorKey === null ? null : t(consentErrorKey) };
  }

  function view(): CommerceView {
    const base = controller.view();
    if (disposed || !started || !adsConfigured) {
      return { ...base, adsOnly: true };
    }
    return {
      ...base,
      adsOnly: true,
      // The consent block must stay reachable even before ads are ready,
      // after a refusal or when native initialization failed.
      visible: true,
      consent: consentView(),
    };
  }

  const stopStorageObserver =
    options.storage === undefined
      ? () => {}
      : observeStorageRejections(options.storage, handleStorageRejection);

  return {
    ui: {
      view,
      subscribe: (listener) => {
        if (disposed) return () => {};
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      open: () => {
        if (disposed) return;
        if (!started) {
          void start().then(() => {
            if (!disposed) controller.open();
          });
          return;
        }
        controller.open();
        if (adsConfigured && effectiveConsent === 'granted') {
          // Ready adapters no-op; a failed/unavailable previous attempt is
          // deliberately retried when the player opens the store.
          void ensureInitialized();
        }
      },
      buy: (productId) => {
        controller.buy(productId);
      },
      watchRewarded: () => {
        if (disposed || effectiveConsent !== 'granted') return;
        controller.watchRewarded();
      },
      decideConsent,
      changeConsent,
    },
    start,
    notifyNaturalBreak: () => {
      if (disposed || effectiveConsent !== 'granted') return;
      controller.notifyNaturalBreak();
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      stopStorageObserver();
      controller.dispose();
    },
  };
}

/** Build-time entry selected for the Android artifact through the `@commerce` alias. */
export const createWarCommerce: CreateWarCommerce = (options) => createAndroidCommerce(options);
