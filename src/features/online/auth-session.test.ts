import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  OnlineAuthClient,
  OnlineAuthError,
  type AndroidGuestSession,
  type AuthFetch,
  type AuthFetchInit,
  type AuthFetchResponse,
  type OnlineAuthErrorCode,
} from './auth-client';
import {
  DEFAULT_SESSION_EXPIRY_SKEW_MS,
  ONLINE_AUTH_RECOVERY_STORAGE_KEY,
  OnlineAuthSessionStore,
  OnlineIdentity,
  type OnlineAuthStorage,
} from './auth-session';

const BASE_URL = 'https://war.example.test';
const STORAGE_KEY = 'sector07.online.recovery.v1';
const OLD_TOKEN = 'old-guest-token_abcdefghijklmnopqrstuvwxyz0123456789';
const NEW_TOKEN = 'new-guest-token_abcdefghijklmnopqrstuvwxyz0123456789';
const RECOVERED_TOKEN = 'recovered-token_abcdefghijklmnopqrstuvwxyz0123456789';
const VK_TOKEN = 'vk-session-token_abcdefghijklmnopqrstuvwxyz0123456789ab';
const VK_TOKEN_FRESH = 'vk-fresh-token_abcdefghijklmnopqrstuvwxyz0123456789abcd';
const OLD_CODE = 'guest-recovery-old_abcdefghijklmnopqrstuvwxyz0123456789';
const NEW_CODE = 'guest-recovery-new_abcdefghijklmnopqrstuvwxyz0123456789';
const PLAYER_ID = 'guest-player-1';
const PLAYER_ID_2 = 'guest-player-2';
const VK_PLAYER_ID = 'vk-42';
const LAUNCH_STRING = 'vk_user_id=42&vk_app_id=1234&vk_ts=1700000000&sign=signedPayloadSignature';
const T0 = Date.parse('2026-12-28T12:00:00.000Z');

function iso(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

interface RecordedCall {
  readonly url: string;
  readonly init: AuthFetchInit;
}

type Reply = AuthFetchResponse | ((url: string, init: AuthFetchInit) => Promise<AuthFetchResponse>);

function jsonResponse(status: number, payload: unknown): AuthFetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(JSON.stringify(payload)),
  };
}

function textResponse(status: number, body: string): AuthFetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(body),
  };
}

function guestPayload(overrides: Partial<AndroidGuestSession> = {}): Record<string, unknown> {
  return {
    token: OLD_TOKEN,
    playerId: PLAYER_ID,
    recoveryCode: OLD_CODE,
    expiresAt: iso(T0 + 3_600_000),
    ...overrides,
  };
}

async function captureAuthError(operation: Promise<unknown>): Promise<OnlineAuthError> {
  try {
    await operation;
  } catch (error) {
    expect(error).toBeInstanceOf(OnlineAuthError);
    return error as OnlineAuthError;
  }
  throw new Error('expected operation to throw OnlineAuthError');
}

function expectSyncAuthError(action: () => unknown): OnlineAuthError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(OnlineAuthError);
    return error as OnlineAuthError;
  }
  throw new Error('expected action to throw OnlineAuthError');
}

function expectNoSecrets(error: OnlineAuthError, secrets: readonly string[]): void {
  const representations = [error.message, String(error), JSON.stringify(error), error.stack ?? ''];
  for (const secret of secrets) {
    for (const representation of representations) expect(representation).not.toContain(secret);
  }
}

class MemoryStorage implements OnlineAuthStorage {
  readonly values = new Map<string, string>();
  readonly reads: string[] = [];
  readonly writes: Array<{ readonly key: string; readonly value: string }> = [];
  failReads = false;
  failWrites = false;

  getItem(key: string): string | null {
    this.reads.push(key);
    if (this.failReads) throw new Error('quota exceeded while reading secret storage');
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('quota exceeded while writing secret storage');
    this.writes.push({ key, value });
    this.values.set(key, value);
  }

  snapshot(): Record<string, string> {
    return Object.fromEntries(this.values);
  }
}

function setup(
  options: {
    readonly code?: string;
    readonly initialNow?: number;
    readonly expirySkewMs?: number;
  } = {},
): {
  readonly storage: MemoryStorage;
  readonly identity: OnlineIdentity;
  readonly calls: RecordedCall[];
  readonly enqueue: (...replies: readonly Reply[]) => void;
  readonly setNow: (value: number) => void;
  readonly advance: (ms: number) => void;
} {
  const storage = new MemoryStorage();
  if (options.code !== undefined) storage.values.set(ONLINE_AUTH_RECOVERY_STORAGE_KEY, options.code);
  let currentNow = options.initialNow ?? T0;
  const calls: RecordedCall[] = [];
  const queue: Reply[] = [];
  const fetch: AuthFetch = (url, init) => {
    calls.push({ url, init });
    const next = queue.shift();
    if (next === undefined) return Promise.reject(new Error('unexpected auth fetch call'));
    return typeof next === 'function' ? next(url, init) : Promise.resolve(next);
  };
  const auth = new OnlineAuthClient({ baseUrl: BASE_URL, fetchImpl: fetch });
  const identity = new OnlineIdentity({
    auth,
    storage,
    now: () => currentNow,
    ...(options.expirySkewMs === undefined ? {} : { expirySkewMs: options.expirySkewMs }),
  });
  return {
    storage,
    identity,
    calls,
    enqueue: (...replies) => {
      queue.push(...replies);
    },
    setNow: (value) => {
      currentNow = value;
    },
    advance: (ms) => {
      currentNow += ms;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('OnlineAuthSessionStore', () => {
  it('uses the fixed sector07.online.recovery.v1 key and stores only the recovery code', () => {
    expect(STORAGE_KEY).toBe('sector07.online.recovery.v1');
    expect(ONLINE_AUTH_RECOVERY_STORAGE_KEY).toBe(STORAGE_KEY);
    const storage = new MemoryStorage();
    const store = new OnlineAuthSessionStore(storage);
    expect(store.key).toBe(STORAGE_KEY);

    store.saveRecoveryCode(OLD_CODE);

    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: OLD_CODE });
    expect(storage.writes).toEqual([{ key: STORAGE_KEY, value: OLD_CODE }]);
    expect(storage.reads).toEqual([]);
    expect(store.readRecoveryCode()).toBe(OLD_CODE);
    expect(storage.reads).toEqual([STORAGE_KEY]);
    expect(JSON.stringify(storage.snapshot())).not.toContain(OLD_TOKEN);
  });

  it('treats missing, empty, blank, non-string and oversized values as absent and trims reads', () => {
    const storage = new MemoryStorage();
    const store = new OnlineAuthSessionStore(storage);
    expect(store.readRecoveryCode()).toBeNull();

    storage.values.set(STORAGE_KEY, '');
    expect(store.readRecoveryCode()).toBeNull();
    storage.values.set(STORAGE_KEY, '   \t\n ');
    expect(store.readRecoveryCode()).toBeNull();
    storage.values.set(STORAGE_KEY, `  ${OLD_CODE}  `);
    expect(store.readRecoveryCode()).toBe(OLD_CODE);
    storage.values.set(STORAGE_KEY, 'x'.repeat(8193));
    expect(store.readRecoveryCode()).toBeNull();

    const corrupt: OnlineAuthStorage = {
      getItem: () => undefined as unknown as string | null,
      setItem: () => undefined,
    };
    expect(new OnlineAuthSessionStore(corrupt).readRecoveryCode()).toBeNull();
  });

  it.each(['', '   ', 42, null, 'x'.repeat(8193)] as const)(
    'rejects invalid recovery code %j on save without writing',
    (code) => {
      const storage = new MemoryStorage();
      const store = new OnlineAuthSessionStore(storage);
      const error = expectSyncAuthError(() => store.saveRecoveryCode(code as unknown as string));
      expect(error.code).toBe('invalid_request');
      expect(error.status).toBeNull();
      expect(error.retryable).toBe(false);
      expect(storage.writes).toEqual([]);
      expect(storage.snapshot()).toEqual({});
    },
  );

  it('clears the recovery code by overwriting it with an empty string', () => {
    const storage = new MemoryStorage();
    const store = new OnlineAuthSessionStore(storage);
    store.saveRecoveryCode(OLD_CODE);

    store.clearRecoveryCode();

    expect(storage.writes).toEqual([
      { key: STORAGE_KEY, value: OLD_CODE },
      { key: STORAGE_KEY, value: '' },
    ]);
    expect(store.readRecoveryCode()).toBeNull();
    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: '' });
    store.clearRecoveryCode();
    expect(store.readRecoveryCode()).toBeNull();
  });

  it('maps storage read and write failures to typed, secret-free storage_error', () => {
    const storage = new MemoryStorage();
    const store = new OnlineAuthSessionStore(storage);

    storage.failReads = true;
    const readError = expectSyncAuthError(() => store.readRecoveryCode());
    expect(readError.code).toBe('storage_error');
    expect(readError.status).toBeNull();
    expect(readError.retryable).toBe(false);
    expectNoSecrets(readError, ['quota exceeded', OLD_CODE, OLD_TOKEN]);

    storage.failReads = false;
    storage.failWrites = true;
    const saveError = expectSyncAuthError(() => store.saveRecoveryCode(OLD_CODE));
    expect(saveError.code).toBe('storage_error');
    const clearError = expectSyncAuthError(() => store.clearRecoveryCode());
    expect(clearError.code).toBe('storage_error');
    expectNoSecrets(saveError, ['quota exceeded', OLD_CODE, OLD_TOKEN]);
    expect(storage.writes).toEqual([]);
  });

  it('rejects a missing storage port or blank key with typed invalid_request', () => {
    const storage = new MemoryStorage();
    const missing = expectSyncAuthError(
      () => new OnlineAuthSessionStore(undefined as unknown as OnlineAuthStorage),
    );
    expect(missing.code).toBe('invalid_request');
    const partial = expectSyncAuthError(
      () => new OnlineAuthSessionStore({ getItem: () => null } as unknown as OnlineAuthStorage),
    );
    expect(partial.code).toBe('invalid_request');
    const blankKey = expectSyncAuthError(() => new OnlineAuthSessionStore(storage, ''));
    expect(blankKey.code).toBe('invalid_request');
    expect(storage.writes).toEqual([]);
    expect(storage.reads).toEqual([]);
  });
});

describe('OnlineIdentity: Android guest restoreOrRegister', () => {
  it('registers a new guest when no code is stored, saves only recoveryCode and keeps the token in memory', async () => {
    const { identity, storage, calls, enqueue } = setup();
    enqueue(jsonResponse(201, guestPayload()));

    const session = await identity.restoreOrRegister();

    expect(session).toEqual({
      token: OLD_TOKEN,
      playerId: PLAYER_ID,
      expiresAt: iso(T0 + 3_600_000),
    });
    expect('recoveryCode' in session).toBe(false);
    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (call === undefined) throw new Error('missing fetch call');
    expect(call.url).toBe(`${BASE_URL}/auth/android/guest`);
    expect(call.init.method).toBe('POST');
    expect(call.init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(call.init.body).toBe('{}');

    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: OLD_CODE });
    expect(storage.writes).toEqual([{ key: STORAGE_KEY, value: OLD_CODE }]);
    expect(storage.reads).toEqual([STORAGE_KEY]);
    expect(JSON.stringify(storage.snapshot())).not.toContain(OLD_TOKEN);
    expect(JSON.stringify(storage.writes)).not.toContain(OLD_TOKEN);

    expect(identity.currentSession()).toEqual(session);
    expect(identity.currentProvider()).toBe('android_guest');
    expect(identity.currentSession()).not.toHaveProperty('recoveryCode');
    expect(JSON.stringify(identity.currentSession())).not.toContain(OLD_CODE);
  });

  it('recovers with the stored code unchanged and does not register another guest', async () => {
    const { identity, storage, calls, enqueue } = setup({ code: OLD_CODE });
    enqueue(
      jsonResponse(200, {
        token: RECOVERED_TOKEN,
        playerId: PLAYER_ID,
        expiresAt: iso(T0 + 7_200_000),
        recoveryCode: 'server-echo-must-be-dropped',
        extra: true,
      }),
    );

    const session = await identity.restoreOrRegister();

    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (call === undefined) throw new Error('missing fetch call');
    expect(call.url).toBe(`${BASE_URL}/auth/android/recover`);
    expect(call.init.method).toBe('POST');
    expect(call.init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(call.init.body).toBe(JSON.stringify({ recoveryCode: OLD_CODE }));
    expect(call.init.body).toBe(`{"recoveryCode":"${OLD_CODE}"}`);
    expect(calls.some((entry) => entry.url.endsWith('/auth/android/guest'))).toBe(false);
    expect(session).toEqual({
      token: RECOVERED_TOKEN,
      playerId: PLAYER_ID,
      expiresAt: iso(T0 + 7_200_000),
    });
    expect('recoveryCode' in session).toBe(false);
    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: OLD_CODE });
    expect(storage.writes).toEqual([]);
    expect(JSON.stringify(storage.snapshot())).not.toContain(RECOVERED_TOKEN);
    expect(identity.currentSession()?.token).toBe(RECOVERED_TOKEN);
    expect(identity.currentProvider()).toBe('android_guest');
    expect(JSON.stringify(identity.currentSession())).not.toContain('server-echo-must-be-dropped');
  });

  it('returns the active guest session on repeated restoreOrRegister/ensureSession calls without new requests', async () => {
    const { identity, storage, calls, enqueue } = setup();
    enqueue(jsonResponse(201, guestPayload()));

    const first = await identity.restoreOrRegister();
    const second = await identity.restoreOrRegister();
    const third = await identity.ensureSession();

    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(calls).toHaveLength(1);
    expect(storage.writes).toHaveLength(1);
    expect(storage.reads).toEqual([STORAGE_KEY]);
  });

  const preservedCodeCases: ReadonlyArray<{
    readonly name: string;
    readonly reply: Reply;
    readonly code: OnlineAuthErrorCode;
    readonly status: number | null;
    readonly retryable: boolean;
  }> = [
    {
      name: 'network error',
      reply: () => Promise.reject(new Error(`offline ${OLD_CODE} ${OLD_TOKEN}`)),
      code: 'network_error',
      status: null,
      retryable: true,
    },
    {
      name: '503 auth_unavailable',
      reply: jsonResponse(503, { error: 'auth_unavailable' }),
      code: 'auth_unavailable',
      status: 503,
      retryable: true,
    },
    {
      name: '503 vk_auth_not_configured',
      reply: jsonResponse(503, { error: 'vk_auth_not_configured' }),
      code: 'vk_auth_not_configured',
      status: 503,
      retryable: true,
    },
    {
      name: '500 internal_error',
      reply: jsonResponse(500, { error: 'internal_error' }),
      code: 'internal_error',
      status: 500,
      retryable: true,
    },
    {
      name: '429 rate limit',
      reply: jsonResponse(429, { error: 'too_many_requests' }),
      code: 'http_error',
      status: 429,
      retryable: true,
    },
    {
      name: 'invalid JSON success body',
      reply: textResponse(200, `{"token":"${RECOVERED_TOKEN}"`),
      code: 'invalid_response',
      status: 200,
      retryable: false,
    },
    {
      name: 'incomplete success body',
      reply: jsonResponse(200, { token: RECOVERED_TOKEN }),
      code: 'invalid_response',
      status: 200,
      retryable: false,
    },
    {
      name: 'HTML 401 body',
      reply: textResponse(401, `<html>gateway ${OLD_CODE}</html>`),
      code: 'http_error',
      status: 401,
      retryable: false,
    },
    {
      name: 'JSON 400 invalid_json',
      reply: jsonResponse(400, { error: 'invalid_json' }),
      code: 'invalid_json',
      status: 400,
      retryable: false,
    },
    {
      name: 'JSON 400 with unknown error code',
      reply: jsonResponse(400, { error: 'future_error_code' }),
      code: 'http_error',
      status: 400,
      retryable: false,
    },
    {
      name: 'JSON 403 forbidden',
      reply: jsonResponse(403, { error: 'forbidden' }),
      code: 'forbidden',
      status: 403,
      retryable: false,
    },
    {
      name: 'JSON 413 payload_too_large',
      reply: jsonResponse(413, { error: 'payload_too_large' }),
      code: 'payload_too_large',
      status: 413,
      retryable: false,
    },
  ];

  it.each(preservedCodeCases)(
    '$name during recovery keeps the stored code and never registers silently',
    async ({ reply, code, status, retryable }) => {
      const { identity, storage, calls, enqueue } = setup({ code: OLD_CODE });
      enqueue(reply);

      const error = await captureAuthError(identity.restoreOrRegister());

      expect(error.code).toBe(code);
      expect(error.status).toBe(status);
      expect(error.retryable).toBe(retryable);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe(`${BASE_URL}/auth/android/recover`);
      expect(calls.some((entry) => entry.url.endsWith('/auth/android/guest'))).toBe(false);
      expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: OLD_CODE });
      expect(storage.writes).toEqual([]);
      expect(identity.currentSession()).toBeNull();
      expect(identity.currentProvider()).toBeNull();
      expectNoSecrets(error, [OLD_CODE, OLD_TOKEN, RECOVERED_TOKEN, 'offline', '<html>', 'gateway']);
    },
  );

  it.each([
    [401, { error: 'unauthorized' }],
    [400, { error: 'bad_request' }],
    [401, { error: 'invalid_recovery_code' }],
  ] as const)(
    'clears the stored code and registers a new guest after an explicit HTTP %i %j rejection',
    async (status, payload) => {
      const { identity, storage, calls, enqueue } = setup({ code: OLD_CODE });
      enqueue(
        jsonResponse(status, payload),
        jsonResponse(
          201,
          guestPayload({
            token: NEW_TOKEN,
            playerId: PLAYER_ID_2,
            recoveryCode: NEW_CODE,
            expiresAt: iso(T0 + 7_200_000),
          }),
        ),
      );

      const session = await identity.restoreOrRegister();

      expect(calls.map((entry) => entry.url)).toEqual([
        `${BASE_URL}/auth/android/recover`,
        `${BASE_URL}/auth/android/guest`,
      ]);
      expect(calls[0]?.init.body).toBe(JSON.stringify({ recoveryCode: OLD_CODE }));
      expect(calls[1]?.init.body).toBe('{}');
      expect(session).toEqual({
        token: NEW_TOKEN,
        playerId: PLAYER_ID_2,
        expiresAt: iso(T0 + 7_200_000),
      });
      expect('recoveryCode' in session).toBe(false);
      expect(storage.writes).toEqual([
        { key: STORAGE_KEY, value: '' },
        { key: STORAGE_KEY, value: NEW_CODE },
      ]);
      expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: NEW_CODE });
      expect(JSON.stringify(storage.snapshot())).not.toContain(NEW_TOKEN);
      expect(JSON.stringify(storage.writes)).not.toContain(NEW_TOKEN);
      expect(identity.currentSession()).toEqual(session);
      expect(identity.currentProvider()).toBe('android_guest');
    },
  );

  it('keeps the stale code cleared and propagates the error when replacement registration fails', async () => {
    const { identity, storage, calls, enqueue } = setup({ code: OLD_CODE });
    enqueue(jsonResponse(401, { error: 'unauthorized' }), () =>
      Promise.reject(new Error(`offline ${NEW_TOKEN}`)),
    );

    const error = await captureAuthError(identity.restoreOrRegister());

    expect(error.code).toBe('network_error');
    expect(error.status).toBeNull();
    expect(error.retryable).toBe(true);
    expect(calls).toHaveLength(2);
    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: '' });
    expect(identity.currentSession()).toBeNull();
    expectNoSecrets(error, [OLD_CODE, NEW_CODE, NEW_TOKEN, 'offline']);
  });

  it('maps storage read failure to storage_error before any network call', async () => {
    const storage = new MemoryStorage();
    storage.values.set(STORAGE_KEY, OLD_CODE);
    storage.failReads = true;
    const calls: RecordedCall[] = [];
    const fetch: AuthFetch = (url, init) => {
      calls.push({ url, init });
      return Promise.reject(new Error('fetch must not be called'));
    };
    const identity = new OnlineIdentity({
      auth: new OnlineAuthClient({ baseUrl: BASE_URL, fetchImpl: fetch }),
      storage,
    });

    const error = await captureAuthError(identity.restoreOrRegister());

    expect(error.code).toBe('storage_error');
    expect(error.status).toBeNull();
    expect(error.retryable).toBe(false);
    expect(calls).toHaveLength(0);
    expect(identity.currentSession()).toBeNull();
    expectNoSecrets(error, [OLD_CODE, OLD_TOKEN, 'quota exceeded']);
  });

  it('does not publish a newly registered session when saving its recovery code fails', async () => {
    const { identity, storage, calls, enqueue } = setup();
    storage.failWrites = true;
    enqueue(jsonResponse(201, guestPayload()));

    const error = await captureAuthError(identity.restoreOrRegister());

    expect(error.code).toBe('storage_error');
    expect(error.retryable).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${BASE_URL}/auth/android/guest`);
    expect(identity.currentSession()).toBeNull();
    expect(identity.currentProvider()).toBeNull();
    expect(storage.snapshot()).toEqual({});
    expectNoSecrets(error, [OLD_CODE, OLD_TOKEN, 'quota exceeded']);
  });
});

describe('OnlineIdentity: expiry, refresh and ensureSession', () => {
  it('uses a 30 second default expiry skew', () => {
    expect(DEFAULT_SESSION_EXPIRY_SKEW_MS).toBe(30_000);
  });

  it('treats a session as active until the expiry skew boundary and drops it afterwards', async () => {
    const { identity, calls, enqueue, setNow } = setup({
      initialNow: T0,
      expirySkewMs: 10_000,
    });
    enqueue(jsonResponse(201, guestPayload({ expiresAt: iso(T0 + 60_000) })));
    await identity.restoreOrRegister();

    setNow(T0 + 49_999);
    expect(identity.currentSession()?.token).toBe(OLD_TOKEN);
    expect(await identity.ensureSession()).toMatchObject({ token: OLD_TOKEN });

    setNow(T0 + 50_000);
    expect(identity.currentSession()).toBeNull();
    expect(identity.currentProvider()).toBe('android_guest');

    setNow(T0 + 60_000);
    expect(identity.currentSession()).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('re-recovers an expiring Android guest via ensureSession using the saved code', async () => {
    const { identity, storage, calls, enqueue, setNow } = setup({
      initialNow: T0,
      expirySkewMs: 10_000,
    });
    enqueue(
      jsonResponse(201, guestPayload({ expiresAt: iso(T0 + 60_000) })),
      jsonResponse(200, {
        token: RECOVERED_TOKEN,
        playerId: PLAYER_ID,
        expiresAt: iso(T0 + 7_200_000),
      }),
    );
    await identity.restoreOrRegister();

    setNow(T0 + 50_000);
    const refreshed = await identity.ensureSession();

    expect(refreshed).toEqual({
      token: RECOVERED_TOKEN,
      playerId: PLAYER_ID,
      expiresAt: iso(T0 + 7_200_000),
    });
    expect(calls.map((entry) => entry.url)).toEqual([
      `${BASE_URL}/auth/android/guest`,
      `${BASE_URL}/auth/android/recover`,
    ]);
    expect(calls[1]?.init.body).toBe(JSON.stringify({ recoveryCode: OLD_CODE }));
    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: OLD_CODE });
    expect(storage.writes).toEqual([{ key: STORAGE_KEY, value: OLD_CODE }]);
    expect(identity.currentSession()).toEqual(refreshed);
    expect(identity.currentProvider()).toBe('android_guest');
    // The refreshed session is reused without another request.
    expect(await identity.ensureSession()).toEqual(refreshed);
    expect(calls).toHaveLength(2);
  });

  it('ensureSession starts a guest registration on a fresh identity and reuses the active session', async () => {
    const { identity, storage, calls, enqueue } = setup();
    enqueue(jsonResponse(201, guestPayload()));

    const session = await identity.ensureSession();

    expect(session.token).toBe(OLD_TOKEN);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${BASE_URL}/auth/android/guest`);
    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: OLD_CODE });
    expect(await identity.ensureSession()).toEqual(session);
    expect(calls).toHaveLength(1);
  });

  it('keeps the stored code when an expiry refresh hits a transient network error', async () => {
    const { identity, storage, calls, enqueue, setNow } = setup({
      initialNow: T0,
      expirySkewMs: 10_000,
    });
    enqueue(jsonResponse(201, guestPayload({ expiresAt: iso(T0 + 60_000) })), () =>
      Promise.reject(new Error(`offline ${OLD_CODE} ${OLD_TOKEN} ${RECOVERED_TOKEN}`)),
    );
    await identity.restoreOrRegister();

    setNow(T0 + 55_000);
    const error = await captureAuthError(identity.ensureSession());

    expect(error.code).toBe('network_error');
    expect(error.retryable).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.url).toBe(`${BASE_URL}/auth/android/recover`);
    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: OLD_CODE });
    expect(identity.currentSession()).toBeNull();
    expect(identity.currentProvider()).toBe('android_guest');
    expectNoSecrets(error, [OLD_CODE, OLD_TOKEN, RECOVERED_TOKEN, 'offline']);
  });
});

describe('OnlineIdentity: VK session', () => {
  it('exchanges VK launch params into a memory-only session without touching recovery storage', async () => {
    const { identity, storage, calls, enqueue } = setup();
    const launch = { vk_user_id: '42', vk_app_id: '1234', sign: 'signedPayloadSignature' };
    enqueue(
      jsonResponse(200, {
        token: VK_TOKEN,
        playerId: VK_PLAYER_ID,
        expiresAt: iso(T0 + 3_600_000),
        recoveryCode: 'must-not-be-kept',
      }),
    );

    const session = await identity.signInVk(launch);

    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (call === undefined) throw new Error('missing fetch call');
    expect(call.url).toBe(`${BASE_URL}/auth/vk`);
    expect(call.init.method).toBe('POST');
    expect(call.init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(call.init.body).toBe(JSON.stringify({ launchParams: launch }));
    expect(session).toEqual({
      token: VK_TOKEN,
      playerId: VK_PLAYER_ID,
      expiresAt: iso(T0 + 3_600_000),
    });
    expect('recoveryCode' in session).toBe(false);
    expect(identity.currentSession()).toEqual(session);
    expect(identity.currentProvider()).toBe('vk');
    expect(JSON.stringify(identity.currentSession())).not.toContain('must-not-be-kept');
    expect(storage.snapshot()).toEqual({});
    expect(storage.reads).toEqual([]);
    expect(storage.writes).toEqual([]);
    expect(await identity.ensureSession()).toEqual(session);
    expect(calls).toHaveLength(1);
  });

  it('rejects invalid launch params locally without fetching or storing anything', async () => {
    const { identity, storage, calls } = setup();

    const error = await captureAuthError(identity.signInVk(''));

    expect(error.code).toBe('invalid_request');
    expect(error.status).toBeNull();
    expect(error.retryable).toBe(false);
    expect(calls).toHaveLength(0);
    expect(identity.currentSession()).toBeNull();
    expect(identity.currentProvider()).toBeNull();
    expect(storage.reads).toEqual([]);
    expect(storage.writes).toEqual([]);
    expectNoSecrets(error, [LAUNCH_STRING, VK_TOKEN, 'signedPayloadSignature']);
  });

  it('rejects server-refused launch params as a typed error without creating a session', async () => {
    const { identity, storage, calls, enqueue } = setup();
    enqueue(jsonResponse(401, { error: 'invalid_launch_params', echo: LAUNCH_STRING }));

    const error = await captureAuthError(identity.signInVk(LAUNCH_STRING));

    expect(error.code).toBe('invalid_launch_params');
    expect(error.status).toBe(401);
    expect(error.retryable).toBe(false);
    expect(calls).toHaveLength(1);
    expect(identity.currentSession()).toBeNull();
    expect(identity.currentProvider()).toBeNull();
    expect(storage.snapshot()).toEqual({});
    expect(storage.writes).toEqual([]);
    expectNoSecrets(error, [LAUNCH_STRING, 'signedPayloadSignature', 'echo']);
  });

  it('requires fresh launch params from the UI after the VK session expires (reauth_required)', async () => {
    const { identity, storage, calls, enqueue, setNow } = setup({
      initialNow: T0,
      expirySkewMs: 10_000,
    });
    enqueue(
      jsonResponse(200, {
        token: VK_TOKEN,
        playerId: VK_PLAYER_ID,
        expiresAt: iso(T0 + 60_000),
      }),
    );
    const first = await identity.signInVk(LAUNCH_STRING);
    expect(first.token).toBe(VK_TOKEN);

    setNow(T0 + 50_000);
    expect(identity.currentSession()).toBeNull();
    expect(identity.currentProvider()).toBe('vk');
    const error = await captureAuthError(identity.ensureSession());
    expect(error.code).toBe('reauth_required');
    expect(error.status).toBeNull();
    expect(error.retryable).toBe(false);
    expect(error.message).toContain('sign in again');
    // No silent guest registration/recovery and no fabricated VK refresh.
    expect(calls).toHaveLength(1);
    expect(storage.reads).toEqual([]);
    expect(storage.writes).toEqual([]);
    expect(storage.snapshot()).toEqual({});

    enqueue(
      jsonResponse(200, {
        token: VK_TOKEN_FRESH,
        playerId: VK_PLAYER_ID,
        expiresAt: iso(T0 + 7_200_000),
      }),
    );
    const refreshed = await identity.signInVk(LAUNCH_STRING);
    expect(refreshed.token).toBe(VK_TOKEN_FRESH);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.url).toBe(`${BASE_URL}/auth/vk`);
    expect(await identity.ensureSession()).toEqual(refreshed);
    expect(calls).toHaveLength(2);
    expect(storage.snapshot()).toEqual({});
  });

  it('keeps the previous session when a repeated VK sign-in fails', async () => {
    const { identity, calls, enqueue } = setup();
    enqueue(
      jsonResponse(200, {
        token: VK_TOKEN,
        playerId: VK_PLAYER_ID,
        expiresAt: iso(T0 + 3_600_000),
      }),
      jsonResponse(503, { error: 'vk_auth_not_configured' }),
    );

    const first = await identity.signInVk(LAUNCH_STRING);
    const error = await captureAuthError(identity.signInVk(LAUNCH_STRING));

    expect(error.code).toBe('vk_auth_not_configured');
    expect(error.status).toBe(503);
    expect(error.retryable).toBe(true);
    expect(calls).toHaveLength(2);
    expect(identity.currentSession()).toEqual(first);
    expect(identity.currentProvider()).toBe('vk');
  });
});

describe('OnlineIdentity: logoutAndForget', () => {
  it('revokes the token, clears memory and erases the stored recovery code', async () => {
    const { identity, storage, calls, enqueue } = setup();
    enqueue(jsonResponse(201, guestPayload()), textResponse(204, ''));
    const session = await identity.restoreOrRegister();
    expect(session.token).toBe(OLD_TOKEN);

    await expect(identity.logoutAndForget()).resolves.toBeUndefined();

    expect(calls.map((entry) => entry.url)).toEqual([
      `${BASE_URL}/auth/android/guest`,
      `${BASE_URL}/auth/logout`,
    ]);
    const logoutCall = calls[1];
    if (logoutCall === undefined) throw new Error('missing logout call');
    expect(logoutCall.init.method).toBe('POST');
    expect(logoutCall.init.headers).toEqual({ Authorization: `Bearer ${OLD_TOKEN}` });
    expect(logoutCall.init.body).toBeUndefined();
    expect(identity.currentSession()).toBeNull();
    expect(identity.currentProvider()).toBeNull();
    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: '' });
    expect(storage.writes).toEqual([
      { key: STORAGE_KEY, value: OLD_CODE },
      { key: STORAGE_KEY, value: '' },
    ]);
    expect(JSON.stringify(storage.snapshot())).not.toContain(OLD_TOKEN);

    // A later ensureSession is a deliberate fresh start: no code exists, so a new guest is registered.
    enqueue(
      jsonResponse(
        201,
        guestPayload({
          token: NEW_TOKEN,
          playerId: PLAYER_ID_2,
          recoveryCode: NEW_CODE,
          expiresAt: iso(T0 + 7_200_000),
        }),
      ),
    );
    const restarted = await identity.ensureSession();
    expect(restarted.token).toBe(NEW_TOKEN);
    expect(calls).toHaveLength(3);
    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: NEW_CODE });
    expect(JSON.stringify(storage.snapshot())).not.toContain(NEW_TOKEN);
  });

  it.each([
    ['204 no content', textResponse(204, '')],
    ['401 unauthorized JSON', jsonResponse(401, { error: 'unauthorized' })],
    ['401 HTML', textResponse(401, '<html>unauthorized</html>')],
  ] as const)('treats a %s logout answer as safe and forgets local state', async (_name, reply) => {
    const { identity, storage, calls, enqueue } = setup();
    enqueue(jsonResponse(201, guestPayload()), reply);
    await identity.restoreOrRegister();

    await expect(identity.logoutAndForget()).resolves.toBeUndefined();

    expect(calls).toHaveLength(2);
    expect(identity.currentSession()).toBeNull();
    expect(identity.currentProvider()).toBeNull();
    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: '' });
  });

  it('clears memory and recovery code even when the logout request fails, then rethrows the typed error', async () => {
    const { identity, storage, calls, enqueue } = setup();
    enqueue(jsonResponse(201, guestPayload()), () =>
      Promise.reject(new Error(`offline ${OLD_TOKEN} ${OLD_CODE}`)),
    );
    await identity.restoreOrRegister();

    const error = await captureAuthError(identity.logoutAndForget());

    expect(error.code).toBe('network_error');
    expect(error.status).toBeNull();
    expect(error.retryable).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.url).toBe(`${BASE_URL}/auth/logout`);
    expect(identity.currentSession()).toBeNull();
    expect(identity.currentProvider()).toBeNull();
    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: '' });
    expect(JSON.stringify(storage.snapshot())).not.toContain(OLD_TOKEN);
    expectNoSecrets(error, [OLD_TOKEN, OLD_CODE, 'offline']);
  });

  it('forgets a stored code without fetching when there is no in-memory session, and is idempotent', async () => {
    const { identity, storage, calls, setNow } = setup({ code: OLD_CODE });

    await expect(identity.logoutAndForget()).resolves.toBeUndefined();

    expect(calls).toHaveLength(0);
    expect(identity.currentSession()).toBeNull();
    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: '' });
    expect(storage.writes).toEqual([{ key: STORAGE_KEY, value: '' }]);

    setNow(T0 + 1_000);
    await expect(identity.logoutAndForget()).resolves.toBeUndefined();
    expect(calls).toHaveLength(0);
    expect(storage.writes).toHaveLength(2);
    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: '' });
  });

  it('forgets a VK session and resets the provider without writing to storage', async () => {
    const { identity, storage, calls, enqueue } = setup();
    enqueue(
      jsonResponse(200, {
        token: VK_TOKEN,
        playerId: VK_PLAYER_ID,
        expiresAt: iso(T0 + 3_600_000),
      }),
      textResponse(204, ''),
    );
    await identity.signInVk(LAUNCH_STRING);

    await identity.logoutAndForget();

    expect(calls.map((entry) => entry.url)).toEqual([`${BASE_URL}/auth/vk`, `${BASE_URL}/auth/logout`]);
    expect(calls[1]?.init.headers).toEqual({ Authorization: `Bearer ${VK_TOKEN}` });
    expect(identity.currentSession()).toBeNull();
    expect(identity.currentProvider()).toBeNull();
    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: '' });
    expect(storage.reads).toEqual([]);
    expect(JSON.stringify(storage.snapshot())).not.toContain(VK_TOKEN);
  });

  it('rethrows storage_error from forgetting when the logout request itself succeeded', async () => {
    const { identity, storage, enqueue } = setup();
    enqueue(jsonResponse(201, guestPayload()), textResponse(204, ''));
    await identity.restoreOrRegister();
    storage.failWrites = true;

    const error = await captureAuthError(identity.logoutAndForget());

    expect(error.code).toBe('storage_error');
    expect(error.status).toBeNull();
    expect(error.retryable).toBe(false);
    // Memory is cleared regardless; the storage write failure means the old code could not be erased.
    expect(identity.currentSession()).toBeNull();
    expect(identity.currentProvider()).toBeNull();
    expect(storage.snapshot()).toEqual({ [STORAGE_KEY]: OLD_CODE });
    expectNoSecrets(error, [OLD_CODE, OLD_TOKEN, 'quota exceeded']);
  });
});

describe('OnlineIdentity: construction', () => {
  it('rejects invalid options with typed invalid_request', () => {
    const storage = new MemoryStorage();
    const auth = new OnlineAuthClient({
      baseUrl: BASE_URL,
      fetchImpl: () => Promise.reject(new Error('must not fetch')),
    });
    const badAuth = expectSyncAuthError(
      () => new OnlineIdentity({ auth: undefined as unknown as OnlineAuthClient, storage }),
    );
    expect(badAuth.code).toBe('invalid_request');
    const badStorage = expectSyncAuthError(
      () => new OnlineIdentity({ auth, storage: undefined as unknown as MemoryStorage }),
    );
    expect(badStorage.code).toBe('invalid_request');
    const badSkew = expectSyncAuthError(() => new OnlineIdentity({ auth, storage, expirySkewMs: -1 }));
    expect(badSkew.code).toBe('invalid_request');
    const nanSkew = expectSyncAuthError(
      () => new OnlineIdentity({ auth, storage, expirySkewMs: Number.NaN }),
    );
    expect(nanSkew.code).toBe('invalid_request');
    expect(storage.reads).toEqual([]);
    expect(storage.writes).toEqual([]);
  });
});
