/* eslint-disable @typescript-eslint/only-throw-error -- The double reproduces VK Bridge's documented non-Error rejection objects. */
import type { AnyReceiveMethodName, VKBridgeEvent, VKBridgeSubscribeHandler } from '@vkontakte/vk-bridge';
import type { VkBridgeLike } from './transport';

export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T | PromiseLike<T>): void;
  reject(reason?: unknown): void;
}

export function deferred<T>(): Deferred<T> {
  let resolve: (value: T | PromiseLike<T>) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

export interface FakeSendCall {
  readonly method: string;
  readonly props: Record<string, unknown>;
}

export interface FakeSetCall {
  readonly key: string;
  readonly value: string;
}

/**
 * Test-only in-memory double for the documented VK Bridge 3.1.0 messages used
 * by the adapter. It is never imported by production code or bundled.
 */
export class FakeVkBridge {
  readonly calls: FakeSendCall[] = [];
  readonly events: string[] = [];
  readonly getCalls: string[][] = [];
  readonly setCalls: FakeSetCall[] = [];
  readonly values = new Map<string, string>();
  readonly listeners = new Set<VKBridgeSubscribeHandler>();

  embedded = true;
  subscribeError: unknown = null;

  initGate: Promise<void> | null = null;
  initError: unknown = null;
  initResponse: unknown = { result: true };

  getGate: Promise<void> | null = null;
  getError: unknown = null;
  /** When defined, returned verbatim instead of reading `values`. */
  getResponseOverride: unknown = undefined;

  launchGate: Promise<void> | null = null;
  launchError: unknown = null;
  launchResponse: unknown = {
    vk_user_id: 987654321,
    vk_app_id: 123456,
    vk_is_app_user: 1,
    vk_ts: 1700000000,
    vk_platform: 'desktop_web',
    vk_language: 'ru',
    sign: 'signed-launch-params',
  };

  setGate: Promise<void> | null = null;
  setError: unknown = null;
  setErrorFor: ((key: string, value: string, index: number) => unknown) | null = null;
  setResponseFor: ((key: string, value: string, index: number) => unknown) | null = null;
  /** When defined, returned verbatim instead of updating `values`. */
  setResponseOverride: unknown = undefined;

  private setIndex = 0;

  readonly send = async (method: string, props: Record<string, unknown> = {}): Promise<unknown> => {
    this.calls.push({ method, props });
    this.events.push(`${method}:start`);
    switch (method) {
      case 'VKWebAppInit': {
        if (this.initGate) await this.initGate;
        if (this.initError !== null) throw this.initError;
        this.events.push('VKWebAppInit:ack');
        return this.initResponse;
      }
      case 'VKWebAppStorageGet': {
        const rawKeys = props.keys;
        if (!Array.isArray(rawKeys) || rawKeys.some((key) => typeof key !== 'string')) {
          throw new Error('Fake VK bridge requires string[] keys');
        }
        const keys = rawKeys as string[];
        this.getCalls.push([...keys]);
        if (this.getGate) await this.getGate;
        if (this.getError !== null) throw this.getError;
        if (this.getResponseOverride !== undefined) return this.getResponseOverride;
        this.events.push('VKWebAppStorageGet:ack');
        return {
          keys: keys.map((key) => ({ key, value: this.values.get(key) ?? '' })),
        };
      }
      case 'VKWebAppGetLaunchParams': {
        if (this.launchGate) await this.launchGate;
        if (this.launchError !== null) throw this.launchError;
        this.events.push('VKWebAppGetLaunchParams:ack');
        return this.launchResponse;
      }
      case 'VKWebAppStorageSet': {
        const key = props.key;
        const value = props.value;
        if (typeof key !== 'string' || typeof value !== 'string') {
          throw new Error('Fake VK bridge requires string key and value');
        }
        const index = this.setIndex;
        this.setIndex += 1;
        this.setCalls.push({ key, value });
        if (this.setGate) await this.setGate;
        const failure =
          this.setError !== null ? this.setError : (this.setErrorFor?.(key, value, index) ?? null);
        if (failure !== null) throw failure;
        if (this.setResponseFor) return this.setResponseFor(key, value, index);
        if (this.setResponseOverride !== undefined) return this.setResponseOverride;
        if (value === '') this.values.delete(key);
        else this.values.set(key, value);
        this.events.push('VKWebAppStorageSet:ack');
        return { result: true };
      }
      default:
        throw new Error(`Fake VK bridge does not implement ${method}`);
    }
  };

  isEmbedded(): boolean {
    return this.embedded;
  }

  subscribe(listener: VKBridgeSubscribeHandler): void {
    if (this.subscribeError !== null) throw this.subscribeError;
    this.listeners.add(listener);
  }

  unsubscribe(listener: VKBridgeSubscribeHandler): void {
    this.listeners.delete(listener);
  }

  emit(type: string, data: unknown = {}): void {
    const event = { detail: { type, data } } as unknown as VKBridgeEvent<AnyReceiveMethodName>;
    for (const listener of [...this.listeners]) listener(event);
  }

  listenerCount(): number {
    return this.listeners.size;
  }

  asBridge(): VkBridgeLike {
    return this as unknown as VkBridgeLike;
  }
}
