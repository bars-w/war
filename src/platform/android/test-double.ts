import { vi } from 'vitest';
import type { AndroidHost, AndroidPauseHandle, AndroidPreferencesApi } from './host';
import type { AndroidLogger } from './storage';

export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function createLogger(): AndroidLogger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

export async function flushMicrotasks(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
  await Promise.resolve();
}

export interface PendingWrite {
  readonly kind: 'set' | 'remove';
  readonly key: string;
  readonly value: string | null;
  settle(error?: Error): void;
}

/** Async Preferences double with controllable ordering and failures. */
export class FakePreferences implements AndroidPreferencesApi {
  readonly data = new Map<string, string>();
  readonly getCalls: string[] = [];
  readonly setCalls: Array<{ key: string; value: string }> = [];
  readonly removeCalls: string[] = [];
  readonly pendingWrites: PendingWrite[] = [];
  manualWrites = false;
  getHook: ((key: string) => unknown) | null = null;
  writeFailure: ((key: string) => Error | null) | null = null;
  setError: Error | null = null;
  removeError: Error | null = null;

  constructor(initial: Record<string, string> = {}) {
    for (const [key, value] of Object.entries(initial)) this.data.set(key, value);
  }

  async get(options: { key: string }): Promise<{ value: string | null }> {
    this.getCalls.push(options.key);
    if (this.getHook) return (await this.getHook(options.key)) as { value: string | null };
    return { value: this.data.get(options.key) ?? null };
  }

  async set(options: { key: string; value: string }): Promise<void> {
    this.setCalls.push({ ...options });
    if (this.manualWrites) {
      await this.enqueueWrite('set', options.key, options.value);
      return;
    }
    const failure = this.setError ?? this.writeFailure?.(options.key);
    if (failure) throw failure;
    this.data.set(options.key, options.value);
  }

  async remove(options: { key: string }): Promise<void> {
    this.removeCalls.push(options.key);
    if (this.manualWrites) {
      await this.enqueueWrite('remove', options.key, null);
      return;
    }
    const failure = this.removeError ?? this.writeFailure?.(options.key);
    if (failure) throw failure;
    this.data.delete(options.key);
  }

  private enqueueWrite(kind: 'set' | 'remove', key: string, value: string | null): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.pendingWrites.push({
        kind,
        key,
        value,
        settle: (error?: Error) => {
          if (error !== undefined) {
            reject(error);
            return;
          }
          if (kind === 'set' && value !== null) this.data.set(key, value);
          else this.data.delete(key);
          resolve();
        },
      });
    });
  }
}

export type FakeAppStateListener = (state: { isActive: boolean }) => void;

interface DeferredAdd {
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
}

/** Capacitor App plugin double. It records real listener registration/removal. */
export class FakeApp {
  readonly addCalls: string[] = [];
  readonly removedIds: number[] = [];
  readonly listeners = new Map<number, FakeAppStateListener>();
  readonly deferredAdds: DeferredAdd[] = [];
  mode: 'auto' | 'deferred' | 'reject' = 'auto';
  addError: Error = new Error('App plugin is unavailable');
  private nextId = 1;

  async addListener(
    eventName: 'appStateChange',
    listener: FakeAppStateListener,
  ): Promise<AndroidPauseHandle> {
    this.addCalls.push(eventName);
    if (this.mode === 'reject') throw this.addError;
    if (this.mode === 'deferred') {
      return await new Promise<AndroidPauseHandle>((resolve, reject) => {
        this.deferredAdds.push({
          reject,
          resolve: () => {
            const id = this.nextId;
            this.nextId += 1;
            this.listeners.set(id, listener);
            let removed = false;
            resolve({
              remove: () => {
                if (removed) return Promise.resolve();
                removed = true;
                this.removedIds.push(id);
                this.listeners.delete(id);
                return Promise.resolve();
              },
            });
          },
        });
      });
    }
    const id = this.nextId;
    this.nextId += 1;
    this.listeners.set(id, listener);
    let removed = false;
    return {
      remove: () => {
        if (removed) return Promise.resolve();
        removed = true;
        this.removedIds.push(id);
        this.listeners.delete(id);
        return Promise.resolve();
      },
    };
  }

  emitState(isActive: boolean): void {
    for (const listener of [...this.listeners.values()]) listener({ isActive });
  }
}

export class FakeCapacitor {
  platform = 'android';
  native = true;
  readonly availablePlugins = new Set(['Preferences', 'App']);
  probeError: Error | null = null;

  getPlatform(): string {
    if (this.probeError) throw this.probeError;
    return this.platform;
  }

  isNativePlatform(): boolean {
    if (this.probeError) throw this.probeError;
    return this.native;
  }

  isPluginAvailable(name: string): boolean {
    if (this.probeError) throw this.probeError;
    return this.availablePlugins.has(name);
  }
}

export interface FakeHostFixture {
  readonly host: AndroidHost;
  readonly preferences: FakePreferences;
  readonly app: FakeApp;
  readonly capacitor: FakeCapacitor;
}

export function createFakeHost(initial: Record<string, string> = {}): FakeHostFixture {
  const preferences = new FakePreferences(initial);
  const app = new FakeApp();
  const capacitor = new FakeCapacitor();
  const host: AndroidHost = { capacitor, preferences, app };
  return { host, preferences, app, capacitor };
}
