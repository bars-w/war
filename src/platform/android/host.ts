import type { AppPlugin } from '@capacitor/app';
import type { CapacitorGlobal } from '@capacitor/core';
import type { PreferencesPlugin } from '@capacitor/preferences';
import { AndroidPlatformError, describeAndroidError } from './errors';

/**
 * Injectable Capacitor port for the Android adapter.
 *
 * Production uses the official lazy loader below. Unit tests inject a fake
 * with the same structural surface, so no native bridge is needed in Node.
 */
export interface AndroidCapacitorApi {
  getPlatform(): string;
  isNativePlatform(): boolean;
  isPluginAvailable(name: string): boolean;
}

export interface AndroidPreferencesApi {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
}

export interface AndroidAppState {
  readonly isActive: boolean;
}

export interface AndroidPauseHandle {
  remove(): Promise<void>;
}

export interface AndroidAppApi {
  addListener(
    eventName: 'appStateChange',
    listener: (state: AndroidAppState) => void,
  ): Promise<AndroidPauseHandle>;
}

export interface AndroidHost {
  readonly capacitor: AndroidCapacitorApi;
  readonly preferences: AndroidPreferencesApi;
  readonly app: AndroidAppApi;
}

type OfficialCapacitorSurface = Pick<
  CapacitorGlobal,
  'getPlatform' | 'isNativePlatform' | 'isPluginAvailable'
>;
type OfficialPreferencesSurface = Pick<PreferencesPlugin, 'get' | 'set' | 'remove'>;
type OfficialAppSurface = Pick<AppPlugin, 'addListener'>;

/**
 * Loads the official Capacitor packages only when the adapter needs its
 * production host. Type-only imports above make `tsc` check the real package
 * surfaces without adding any Capacitor code to non-Android bundles.
 */
export async function loadOfficialAndroidHost(): Promise<AndroidHost> {
  try {
    const [core, preferencesModule, appModule] = await Promise.all([
      import('@capacitor/core'),
      import('@capacitor/preferences'),
      import('@capacitor/app'),
    ]);
    const capacitor: OfficialCapacitorSurface = core.Capacitor;
    const preferences: OfficialPreferencesSurface = preferencesModule.Preferences;
    const app: OfficialAppSurface = appModule.App;
    return {
      capacitor: {
        getPlatform: () => capacitor.getPlatform(),
        isNativePlatform: () => capacitor.isNativePlatform(),
        isPluginAvailable: (name) => capacitor.isPluginAvailable(name),
      },
      preferences: {
        get: (options) => preferences.get(options),
        set: (options) => preferences.set(options),
        remove: (options) => preferences.remove(options),
      },
      app: {
        addListener: (eventName, listener) => app.addListener(eventName, listener),
      },
    };
  } catch (error: unknown) {
    throw new AndroidPlatformError(
      'runtime-unavailable',
      `Capacitor runtime is unavailable: ${describeAndroidError(error)}`,
      { cause: error },
    );
  }
}
