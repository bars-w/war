import { describe, expect, it } from 'vitest';
import type { AuthSession, OnlineAuthApi } from '../features/online/auth-client';
import { OnlineAuthError } from '../features/online/auth-client';
import { OnlineController } from './online-controller';
import type { OnlineControllerOptions, OnlineIdentityLike } from './online-controller';
import { createOwnServerOnline } from './online-own-server';

const SESSION: AuthSession = {
  token: 'shared-session-token-value',
  playerId: 'vk-1',
  expiresAt: '2099-01-01T00:00:00.000Z',
};

class FakeIdentity implements OnlineIdentityLike {
  restoreCalls = 0;
  ensureCalls = 0;
  readonly signInCalls: Array<Readonly<Record<string, string>>> = [];
  current: AuthSession | null = null;
  restoreImpl: () => Promise<AuthSession> = () => {
    this.current = SESSION;
    return Promise.resolve(SESSION);
  };
  ensureImpl: () => Promise<AuthSession> = () => {
    this.current = SESSION;
    return Promise.resolve(SESSION);
  };
  signInImpl: (params: Readonly<Record<string, string>>) => Promise<AuthSession> = () => {
    this.current = SESSION;
    return Promise.resolve(SESSION);
  };

  restoreOrRegister(): Promise<AuthSession> {
    this.restoreCalls += 1;
    return this.restoreImpl();
  }
  ensureSession(): Promise<AuthSession> {
    this.ensureCalls += 1;
    return this.ensureImpl();
  }
  currentSession(): AuthSession | null {
    return this.current;
  }
  logoutAndForget(): Promise<void> {
    this.current = null;
    return Promise.resolve();
  }
  signInVk(launchParams: Readonly<Record<string, string>>): Promise<AuthSession> {
    this.signInCalls.push({ ...launchParams });
    return this.signInImpl(launchParams);
  }
}

function deferred<T>(): {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
} {
  let resolveValue: (value: T | PromiseLike<T>) => void = () => {};
  let rejectValue: (reason?: unknown) => void = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    resolveValue = resolve;
    rejectValue = reject;
  });
  return { promise, resolve: resolveValue, reject: rejectValue };
}

function createHarness(
  options: {
    readonly serverUrl?: string | null;
    readonly vkLaunchParams?: () => Promise<Record<string, string>>;
    readonly identity?: FakeIdentity;
  } = {},
) {
  const identity = options.identity ?? new FakeIdentity();
  const created = { auth: 0, client: 0, playback: 0 };
  const controllerOptions: OnlineControllerOptions = {
    serverUrl: options.serverUrl === undefined ? 'https://online.test' : options.serverUrl,
    storage: { getItem: () => null, setItem: () => {} },
    createAuth: () => {
      created.auth += 1;
      return {} as OnlineAuthApi;
    },
    createIdentity: () => identity,
    createClient: () => {
      created.client += 1;
      throw new Error('createClient must not be called by sessionAccess');
    },
    createPlayback: () => {
      created.playback += 1;
      throw new Error('createPlayback must not be called by sessionAccess');
    },
    ...(options.vkLaunchParams !== undefined ? { vkLaunchParams: options.vkLaunchParams } : {}),
  };
  return { controller: new OnlineController(controllerOptions), identity, created };
}

async function flush(rounds = 20): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

describe('OnlineController shared session access for platform payments', () => {
  it('exposes the configured own-server origin and returns a cached VK launch-param session token', async () => {
    const identity = new FakeIdentity();
    let launchCalls = 0;
    const h = createHarness({
      identity,
      vkLaunchParams: () => {
        launchCalls += 1;
        return Promise.resolve({ vk_user_id: '1', sign: 'signed' });
      },
    });
    expect(h.controller.sessionAccess.serverUrl).toBe('https://online.test');
    expect(identity.current).toBeNull();
    const token = await h.controller.sessionAccess.getSessionToken();
    expect(token).toBe(SESSION.token);
    expect(launchCalls).toBe(1);
    expect(identity.signInCalls).toEqual([{ vk_user_id: '1', sign: 'signed' }]);
    expect(identity.restoreCalls).toBe(0);
    expect(identity.ensureCalls).toBe(0);
    // A live in-memory session is reused without another VK auth/launch call.
    expect(await h.controller.getSessionToken()).toBe(SESSION.token);
    expect(launchCalls).toBe(1);
    expect(identity.signInCalls).toHaveLength(1);
    expect(h.created.client).toBe(0);
    expect(h.created.playback).toBe(0);
  });

  it('shares one in-flight VK sign-in between the online dialog open() and the payments token provider', async () => {
    const identity = new FakeIdentity();
    let launchCalls = 0;
    const gate = deferred<AuthSession>();
    identity.signInImpl = () => gate.promise;
    const h = createHarness({
      identity,
      vkLaunchParams: () => {
        launchCalls += 1;
        return Promise.resolve({ vk_user_id: '1', sign: 'signed' });
      },
    });
    h.controller.open();
    const payToken = h.controller.sessionAccess.getSessionToken();
    const payTokenAgain = h.controller.getSessionToken();
    await flush();
    expect(launchCalls).toBe(1);
    expect(identity.signInCalls).toHaveLength(1);
    gate.resolve(SESSION);
    await flush();
    expect(await payToken).toBe(SESSION.token);
    expect(await payTokenAgain).toBe(SESSION.token);
    expect(h.controller.view().phase).toBe('ready');
    expect(launchCalls).toBe(1);
    expect(identity.signInCalls).toHaveLength(1);
  });

  it('returns the already active session without refreshing VK launch params', async () => {
    const identity = new FakeIdentity();
    identity.current = SESSION;
    let launchCalls = 0;
    const h = createHarness({
      identity,
      vkLaunchParams: () => {
        launchCalls += 1;
        return Promise.resolve({ vk_user_id: '1', sign: 'signed' });
      },
    });
    expect(await h.controller.getSessionToken()).toBe(SESSION.token);
    expect(launchCalls).toBe(0);
    expect(identity.signInCalls).toHaveLength(0);
  });

  it('never rejects and returns null on auth failures, then retries with the existing identity', async () => {
    const identity = new FakeIdentity();
    let launchCalls = 0;
    identity.signInImpl = () => Promise.reject(new OnlineAuthError('vk_auth_not_configured', null));
    const h = createHarness({
      identity,
      vkLaunchParams: () => {
        launchCalls += 1;
        return Promise.resolve({ vk_user_id: '1', sign: 'signed' });
      },
    });
    await expect(h.controller.getSessionToken()).resolves.toBeNull();
    expect(launchCalls).toBe(1);
    expect(identity.signInCalls).toHaveLength(1);

    identity.signInImpl = () => Promise.resolve(SESSION);
    expect(await h.controller.getSessionToken()).toBe(SESSION.token);
    expect(identity.signInCalls).toHaveLength(2);
    expect(launchCalls).toBe(2);

    // Launch params failure is also mapped to null (no throw, no token).
    const failing = createHarness({
      vkLaunchParams: () => Promise.reject(new Error('launch params unavailable SECRET')),
    });
    expect(await failing.controller.getSessionToken()).toBeNull();
    expect(failing.identity.signInCalls).toHaveLength(0);
  });

  it('uses the guest ensureSession flow only when no VK launch-params capability exists', async () => {
    const identity = new FakeIdentity();
    const h = createHarness({ identity });
    expect(await h.controller.getSessionToken()).toBe(SESSION.token);
    expect(identity.ensureCalls).toBe(1);
    expect(identity.restoreCalls).toBe(0);
    expect(identity.signInCalls).toHaveLength(0);
    expect(await h.controller.getSessionToken()).toBe(SESSION.token);
    expect(identity.ensureCalls).toBe(1);

    identity.current = null;
    identity.ensureImpl = () => Promise.reject(new OnlineAuthError('network_error', null));
    expect(await h.controller.getSessionToken()).toBeNull();
    expect(identity.ensureCalls).toBe(2);
  });

  it('returns null without touching identity when the server is not configured or the controller is disposed', async () => {
    const identity = new FakeIdentity();
    const h = createHarness({ identity, serverUrl: null });
    expect(h.controller.sessionAccess.serverUrl).toBeNull();
    expect(await h.controller.getSessionToken()).toBeNull();
    expect(identity.restoreCalls + identity.ensureCalls + identity.signInCalls.length).toBe(0);

    const disposed = createHarness({ identity: new FakeIdentity() });
    disposed.controller.dispose();
    expect(await disposed.controller.getSessionToken()).toBeNull();
    expect(disposed.identity.ensureCalls).toBe(0);
    expect(disposed.identity.restoreCalls).toBe(0);
  });

  it('createOwnServerOnline exposes sessionAccess with the resolved origin and null when unconfigured', () => {
    const options = {
      storage: { getItem: () => null, setItem: () => {} },
      host: {
        onMatchStart: () => {},
        onMatchTerminal: () => {},
      },
    };
    const configured = createOwnServerOnline(options, {
      env: { VITE_ONLINE_SERVER_URL: 'https://online.example.test/' },
    });
    expect(configured.sessionAccess?.serverUrl).toBe('https://online.example.test');
    configured.dispose();
    const unconfigured = createOwnServerOnline(options, { env: {} });
    expect(unconfigured.sessionAccess?.serverUrl).toBeNull();
    unconfigured.dispose();
  });
});
