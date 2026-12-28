import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_ONLINE_AUTH_TIMEOUT_MS,
  OnlineAuthClient,
  OnlineAuthError,
  createOnlineAuthClient,
  type AuthFetch,
  type AuthFetchInit,
  type AuthFetchResponse,
  type OnlineAuthErrorCode,
} from './auth-client';

const BASE_URL = 'https://war.example.test';
const GUEST_TOKEN = 'guest-session-token_abcdefghijklmnopqrstuvwxyz0123456789';
const RECOVERY_CODE = 'recovery-code_secret_abcdefghijklmnopqrstuvwxyz012345';
const RECOVERED_TOKEN = 'recovered-session-token_abcdefghijklmnopqrstuvwxyz012345';
const VK_TOKEN = 'vk-session-token_abcdefghijklmnopqrstuvwxyz0123456789abcd';
const PLAYER_ID = 'guest-1';
const VK_PLAYER_ID = 'vk-42';
const EXPIRES_AT = '2027-01-27T18:00:00.000Z';
const LAUNCH_STRING =
  'vk_user_id=42&vk_app_id=1234&vk_ts=1700000000&sign=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
const LAUNCH_OBJECT: Readonly<Record<string, string>> = Object.freeze({
  vk_user_id: '42',
  vk_app_id: '1234',
  vk_ts: '1700000000',
  sign: 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG',
});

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

function fakeFetch(replies: readonly Reply[]): {
  readonly fetch: AuthFetch;
  readonly calls: RecordedCall[];
  readonly pendingReplies: () => number;
} {
  const calls: RecordedCall[] = [];
  const queue: Reply[] = [...replies];
  const fetch: AuthFetch = (url, init) => {
    calls.push({ url, init });
    const next = queue.shift();
    if (next === undefined) return Promise.reject(new Error('unexpected auth fetch call'));
    return typeof next === 'function' ? next(url, init) : Promise.resolve(next);
  };
  return { fetch, calls, pendingReplies: () => queue.length };
}

function clientWith(
  replies: readonly Reply[],
  options: { readonly timeoutMs?: number } = {},
): {
  readonly client: OnlineAuthClient;
  readonly calls: RecordedCall[];
  readonly pendingReplies: () => number;
} {
  const fake = fakeFetch(replies);
  const client = new OnlineAuthClient({
    baseUrl: BASE_URL,
    fetchImpl: fake.fetch,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  return { client, calls: fake.calls, pendingReplies: fake.pendingReplies };
}

async function expectAuthError(operation: Promise<unknown>): Promise<OnlineAuthError> {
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

/** Asserts that no representation of the error echoes any supplied secret. */
function expectNoSecrets(error: OnlineAuthError, secrets: readonly string[]): void {
  const representations = [error.message, String(error), JSON.stringify(error), error.stack ?? ''];
  for (const secret of secrets) {
    for (const representation of representations) expect(representation).not.toContain(secret);
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('OnlineAuthClient: Android guest registration and recovery', () => {
  it('posts an empty JSON object to /auth/android/guest and returns the typed guest session', async () => {
    const { client, calls } = clientWith([
      jsonResponse(201, {
        token: GUEST_TOKEN,
        playerId: PLAYER_ID,
        recoveryCode: RECOVERY_CODE,
        expiresAt: EXPIRES_AT,
        futureField: 'ignored',
      }),
    ]);

    const session = await client.registerAndroidGuest();

    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (call === undefined) throw new Error('missing fetch call');
    expect(call.url).toBe(`${BASE_URL}/auth/android/guest`);
    expect(call.init.method).toBe('POST');
    expect(call.init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(call.init.body).toBe('{}');
    expect(call.init.signal).toBeInstanceOf(AbortSignal);
    expect(session).toEqual({
      token: GUEST_TOKEN,
      playerId: PLAYER_ID,
      expiresAt: EXPIRES_AT,
      recoveryCode: RECOVERY_CODE,
    });
    expect('futureField' in session).toBe(false);
  });

  it('strips trailing slashes from baseUrl and exposes createOnlineAuthClient', async () => {
    const fake = fakeFetch([
      jsonResponse(201, {
        token: GUEST_TOKEN,
        playerId: PLAYER_ID,
        recoveryCode: RECOVERY_CODE,
        expiresAt: EXPIRES_AT,
      }),
    ]);
    const client = createOnlineAuthClient({
      baseUrl: `${BASE_URL}/`,
      fetchImpl: fake.fetch,
    });
    await client.registerAndroidGuest();
    expect(fake.calls[0]?.url).toBe(`${BASE_URL}/auth/android/guest`);
  });

  it.each([
    ['invalid JSON echoing the token', textResponse(201, `{"token":"${GUEST_TOKEN}"`)],
    ['HTML body', textResponse(201, `<html><body>${GUEST_TOKEN}</body></html>`)],
    ['empty body', textResponse(201, '')],
    ['array body', jsonResponse(201, [])],
    ['null body', jsonResponse(201, null)],
    ['string body', jsonResponse(201, GUEST_TOKEN)],
    [
      'missing token',
      jsonResponse(201, {
        playerId: PLAYER_ID,
        recoveryCode: RECOVERY_CODE,
        expiresAt: EXPIRES_AT,
      }),
    ],
    [
      'empty token',
      jsonResponse(201, {
        token: '',
        playerId: PLAYER_ID,
        recoveryCode: RECOVERY_CODE,
        expiresAt: EXPIRES_AT,
      }),
    ],
    [
      'token with whitespace',
      jsonResponse(201, {
        token: `${GUEST_TOKEN} extra`,
        playerId: PLAYER_ID,
        recoveryCode: RECOVERY_CODE,
        expiresAt: EXPIRES_AT,
      }),
    ],
    [
      'numeric token',
      jsonResponse(201, {
        token: 42,
        playerId: PLAYER_ID,
        recoveryCode: RECOVERY_CODE,
        expiresAt: EXPIRES_AT,
      }),
    ],
    [
      'missing playerId',
      jsonResponse(201, { token: GUEST_TOKEN, recoveryCode: RECOVERY_CODE, expiresAt: EXPIRES_AT }),
    ],
    [
      'empty playerId',
      jsonResponse(201, {
        token: GUEST_TOKEN,
        playerId: '',
        recoveryCode: RECOVERY_CODE,
        expiresAt: EXPIRES_AT,
      }),
    ],
    [
      'numeric playerId',
      jsonResponse(201, {
        token: GUEST_TOKEN,
        playerId: 7,
        recoveryCode: RECOVERY_CODE,
        expiresAt: EXPIRES_AT,
      }),
    ],
    [
      'missing expiresAt',
      jsonResponse(201, { token: GUEST_TOKEN, playerId: PLAYER_ID, recoveryCode: RECOVERY_CODE }),
    ],
    [
      'unparseable expiresAt',
      jsonResponse(201, {
        token: GUEST_TOKEN,
        playerId: PLAYER_ID,
        recoveryCode: RECOVERY_CODE,
        expiresAt: '2027-13-45T99:99:99Z',
      }),
    ],
    [
      'numeric expiresAt',
      jsonResponse(201, {
        token: GUEST_TOKEN,
        playerId: PLAYER_ID,
        recoveryCode: RECOVERY_CODE,
        expiresAt: 1_800_000_000_000,
      }),
    ],
    [
      'missing recoveryCode',
      jsonResponse(201, { token: GUEST_TOKEN, playerId: PLAYER_ID, expiresAt: EXPIRES_AT }),
    ],
    [
      'empty recoveryCode',
      jsonResponse(201, {
        token: GUEST_TOKEN,
        playerId: PLAYER_ID,
        recoveryCode: '',
        expiresAt: EXPIRES_AT,
      }),
    ],
    [
      'numeric recoveryCode',
      jsonResponse(201, {
        token: GUEST_TOKEN,
        playerId: PLAYER_ID,
        recoveryCode: 123,
        expiresAt: EXPIRES_AT,
      }),
    ],
  ] as const)('rejects a malformed guest success response: %s', async (_name, reply) => {
    const { client } = clientWith([reply]);
    const error = await expectAuthError(client.registerAndroidGuest());
    expect(error.code).toBe('invalid_response');
    expect(error.status).toBe(201);
    expect(error.retryable).toBe(false);
    expect(error.message).toContain('invalid response');
    expectNoSecrets(error, [GUEST_TOKEN, RECOVERY_CODE, PLAYER_ID, '<html>']);
  });

  it('recovers a guest session and never exposes a recoveryCode field in the result', async () => {
    const { client, calls } = clientWith([
      jsonResponse(200, {
        token: RECOVERED_TOKEN,
        playerId: PLAYER_ID,
        expiresAt: EXPIRES_AT,
        recoveryCode: 'server-echoed-code-must-be-dropped',
        extra: true,
      }),
    ]);

    const session = await client.recoverAndroidGuest(RECOVERY_CODE);

    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (call === undefined) throw new Error('missing fetch call');
    expect(call.url).toBe(`${BASE_URL}/auth/android/recover`);
    expect(call.init.method).toBe('POST');
    expect(call.init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(call.init.body).toBe(JSON.stringify({ recoveryCode: RECOVERY_CODE }));
    expect(session).toEqual({ token: RECOVERED_TOKEN, playerId: PLAYER_ID, expiresAt: EXPIRES_AT });
    expect('recoveryCode' in session).toBe(false);
    expect(JSON.stringify(session)).not.toContain(RECOVERY_CODE);
    expect(JSON.stringify(session)).not.toContain('server-echoed-code-must-be-dropped');
  });

  it.each([
    ['empty code', ''],
    ['blank code', '   '],
    ['newline code', '\t\n'],
    ['non-string code', 123],
    ['oversized code', 'x'.repeat(8193)],
  ] as const)('rejects an invalid local recovery code (%s) without fetching', async (_name, code) => {
    const { client, calls } = clientWith([]);
    const error = await expectAuthError(client.recoverAndroidGuest(code as unknown as string));
    expect(error.code).toBe('invalid_request');
    expect(error.status).toBeNull();
    expect(error.retryable).toBe(false);
    expect(calls).toHaveLength(0);
    if (typeof code === 'string' && code.trim().length > 0) {
      expectNoSecrets(error, [code.slice(0, 20)]);
    }
  });

  it.each([
    [400, { error: 'bad_request' }],
    [401, { error: 'unauthorized' }],
    [401, { error: 'invalid_recovery_code' }],
  ] as const)(
    'normalizes an explicit JSON HTTP %i recovery rejection %j to invalid_recovery_code',
    async (status, payload) => {
      const { client } = clientWith([jsonResponse(status, payload)]);
      const error = await expectAuthError(client.recoverAndroidGuest(RECOVERY_CODE));
      expect(error.code).toBe('invalid_recovery_code');
      expect(error.status).toBe(status);
      expect(error.retryable).toBe(false);
      expect(error.message).toContain(String(status));
      expectNoSecrets(error, [RECOVERY_CODE, RECOVERED_TOKEN, GUEST_TOKEN]);
    },
  );

  it.each([
    [400, { error: 'invalid_json' }, 'invalid_json', false],
    [401, { error: 'invalid_launch_params' }, 'invalid_launch_params', false],
    [400, { error: 'future_error' }, 'http_error', false],
    [403, { error: 'forbidden' }, 'forbidden', false],
    [503, { error: 'auth_unavailable' }, 'auth_unavailable', true],
  ] as const)(
    'does not turn other JSON HTTP %i recovery failures %j into invalid_recovery_code',
    async (status, payload, code, retryable) => {
      const { client } = clientWith([jsonResponse(status, payload)]);
      const error = await expectAuthError(client.recoverAndroidGuest(RECOVERY_CODE));
      expect(error.code).toBe(code);
      expect(error.status).toBe(status);
      expect(error.retryable).toBe(retryable);
      expectNoSecrets(error, [RECOVERY_CODE, 'future_error']);
    },
  );

  it.each([400, 401] as const)(
    'keeps a non-JSON HTTP %i recovery rejection as generic http_error, not invalid_recovery_code',
    async (status) => {
      const { client } = clientWith([textResponse(status, `<html>gateway ${RECOVERY_CODE}</html>`)]);
      const error = await expectAuthError(client.recoverAndroidGuest(RECOVERY_CODE));
      expect(error.code).toBe('http_error');
      expect(error.status).toBe(status);
      expect(error.retryable).toBe(false);
      expectNoSecrets(error, [RECOVERY_CODE, '<html>', 'gateway']);
    },
  );
});

describe('OnlineAuthClient: VK sign-in', () => {
  it('posts a launch-params query string verbatim and returns a session without recoveryCode', async () => {
    const { client, calls } = clientWith([
      jsonResponse(200, {
        token: VK_TOKEN,
        playerId: VK_PLAYER_ID,
        expiresAt: EXPIRES_AT,
        recoveryCode: 'must-not-leak-into-vk-session',
      }),
    ]);

    const session = await client.signInVk(LAUNCH_STRING);

    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (call === undefined) throw new Error('missing fetch call');
    expect(call.url).toBe(`${BASE_URL}/auth/vk`);
    expect(call.init.method).toBe('POST');
    expect(call.init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(call.init.body).toBe(JSON.stringify({ launchParams: LAUNCH_STRING }));
    expect(JSON.parse(call.init.body ?? '') as unknown).toEqual({ launchParams: LAUNCH_STRING });
    expect(session).toEqual({ token: VK_TOKEN, playerId: VK_PLAYER_ID, expiresAt: EXPIRES_AT });
    expect('recoveryCode' in session).toBe(false);
    expect(JSON.stringify(session)).not.toContain('must-not-leak-into-vk-session');
  });

  it('posts an object map key-for-key without mutating or normalizing it', async () => {
    const { client, calls } = clientWith([
      jsonResponse(200, { token: VK_TOKEN, playerId: VK_PLAYER_ID, expiresAt: EXPIRES_AT }),
    ]);

    const session = await client.signInVk(LAUNCH_OBJECT);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.init.body).toBe(JSON.stringify({ launchParams: LAUNCH_OBJECT }));
    expect(calls[0]?.init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(session.token).toBe(VK_TOKEN);
    expect(LAUNCH_OBJECT).toEqual({
      vk_user_id: '42',
      vk_app_id: '1234',
      vk_ts: '1700000000',
      sign: 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG',
    });
  });

  it('preserves unusual string-map keys such as __proto__ as ordinary JSON data', async () => {
    const { client, calls } = clientWith([
      jsonResponse(200, { token: VK_TOKEN, playerId: VK_PLAYER_ID, expiresAt: EXPIRES_AT }),
    ]);
    const launch = JSON.parse('{"vk_user_id":"42","__proto__":"literal","sign":"abc"}') as Record<
      string,
      string
    >;

    await client.signInVk(launch);

    const sent = JSON.parse(calls[0]?.init.body ?? '{}') as { launchParams: Record<string, unknown> };
    expect(Object.keys(sent.launchParams)).toEqual(['vk_user_id', '__proto__', 'sign']);
    expect(sent.launchParams.vk_user_id).toBe('42');
    expect(Object.getOwnPropertyDescriptor(sent.launchParams, '__proto__')?.value).toBe('literal');
    expect(sent.launchParams.sign).toBe('abc');
  });

  it.each([
    ['empty string', ''],
    ['blank string', '   '],
    ['oversized string', 'x'.repeat(8193)],
    ['number', 42],
    ['null', null],
    ['array', ['vk_user_id=42']],
    ['object with numeric value', { vk_user_id: 42 }],
    ['object with null value', { vk_user_id: '42', sign: null }],
    ['object with nested object', { vk_user_id: '42', sign: { value: 'abc' } }],
  ] as const)('rejects invalid local VK launch params (%s) without fetching', async (_name, launch) => {
    const { client, calls } = clientWith([]);
    const error = await expectAuthError(client.signInVk(launch as unknown as string));
    expect(error.code).toBe('invalid_request');
    expect(error.status).toBeNull();
    expect(error.retryable).toBe(false);
    expect(calls).toHaveLength(0);
    expectNoSecrets(error, [LAUNCH_STRING, 'vk_user_id', 'value']);
  });

  it.each([
    [400, { error: 'bad_request' }, 'bad_request', false],
    [401, { error: 'invalid_launch_params' }, 'invalid_launch_params', false],
    [403, { error: 'forbidden' }, 'forbidden', false],
    [413, { error: 'payload_too_large' }, 'payload_too_large', false],
    [415, { error: 'unsupported_media_type' }, 'unsupported_media_type', false],
    [500, { error: 'internal_error' }, 'internal_error', true],
    [503, { error: 'vk_auth_not_configured' }, 'vk_auth_not_configured', true],
    [503, { error: 'auth_unavailable' }, 'auth_unavailable', true],
  ] as const)(
    'maps VK HTTP %i %j to typed error %s (retryable=%s) without leaking launch params',
    async (status, payload, code, retryable) => {
      const { client } = clientWith([jsonResponse(status, payload)]);
      const error = await expectAuthError(client.signInVk(LAUNCH_OBJECT));
      expect(error.code).toBe(code);
      expect(error.status).toBe(status);
      expect(error.retryable).toBe(retryable);
      expect(error.message).toContain(String(status));
      expectNoSecrets(error, [
        LAUNCH_STRING,
        'vk_user_id',
        'vk_app_id',
        'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG',
        VK_TOKEN,
      ]);
    },
  );

  it('treats a 401 invalid_launch_params answer as a typed failure, never a session', async () => {
    const { client } = clientWith([
      jsonResponse(401, { error: 'invalid_launch_params', detail: LAUNCH_STRING }),
    ]);
    const error = await expectAuthError(client.signInVk(LAUNCH_STRING));
    expect(error.code).toBe('invalid_launch_params');
    expect(error.status).toBe(401);
    expect(error.retryable).toBe(false);
    expectNoSecrets(error, [LAUNCH_STRING, 'detail', 'sign=']);
  });

  it.each([
    ['invalid JSON echoing launch params', textResponse(200, `{"token":"${LAUNCH_STRING}"`)],
    ['HTML body', textResponse(200, `<html>${VK_TOKEN}</html>`)],
    ['missing token', jsonResponse(200, { playerId: VK_PLAYER_ID, expiresAt: EXPIRES_AT })],
    ['empty token', jsonResponse(200, { token: '', playerId: VK_PLAYER_ID, expiresAt: EXPIRES_AT })],
    ['missing playerId', jsonResponse(200, { token: VK_TOKEN, expiresAt: EXPIRES_AT })],
    ['bad expiresAt', jsonResponse(200, { token: VK_TOKEN, playerId: VK_PLAYER_ID, expiresAt: 'soon' })],
  ] as const)('rejects a malformed VK success response: %s', async (_name, reply) => {
    const { client } = clientWith([reply]);
    const error = await expectAuthError(client.signInVk(LAUNCH_OBJECT));
    expect(error.code).toBe('invalid_response');
    expect(error.status).toBe(200);
    expect(error.retryable).toBe(false);
    expectNoSecrets(error, [LAUNCH_STRING, VK_TOKEN, VK_PLAYER_ID, '<html>', 'vk_user_id']);
  });
});

describe('OnlineAuthClient: logout and /me', () => {
  it('posts /auth/logout with Bearer auth and no body, resolving on 204', async () => {
    const { client, calls } = clientWith([textResponse(204, '')]);

    await expect(client.logout(GUEST_TOKEN)).resolves.toBeUndefined();

    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (call === undefined) throw new Error('missing fetch call');
    expect(call.url).toBe(`${BASE_URL}/auth/logout`);
    expect(call.init.method).toBe('POST');
    expect(call.init.headers).toEqual({ Authorization: `Bearer ${GUEST_TOKEN}` });
    expect(call.init.body).toBeUndefined();
    expect(call.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('treats 401 as an already-finished logout, even with non-JSON or unreadable bodies', async () => {
    const unreadable: AuthFetchResponse = {
      ok: false,
      status: 401,
      text: () => Promise.reject(new Error(`body failed ${GUEST_TOKEN}`)),
    };
    const replies: readonly Reply[] = [
      jsonResponse(401, { error: 'unauthorized' }),
      textResponse(401, `<html>${GUEST_TOKEN}</html>`),
      unreadable,
    ];
    for (const reply of replies) {
      const { client, calls } = clientWith([reply]);
      await expect(client.logout(GUEST_TOKEN)).resolves.toBeUndefined();
      expect(calls).toHaveLength(1);
    }
  });

  it('ignores an unreadable body after a successful logout status', async () => {
    const { client } = clientWith([
      { ok: true, status: 204, text: () => Promise.reject(new Error(`secret ${GUEST_TOKEN}`)) },
    ]);
    await expect(client.logout(GUEST_TOKEN)).resolves.toBeUndefined();
  });

  it.each([
    [400, { error: 'bad_request' }, 'bad_request', false],
    [413, { error: 'payload_too_large' }, 'payload_too_large', false],
    [415, { error: 'unsupported_media_type' }, 'unsupported_media_type', false],
    [500, { error: 'internal_error' }, 'internal_error', true],
    [503, { error: 'auth_unavailable' }, 'auth_unavailable', true],
  ] as const)('maps logout HTTP %i %j to typed error %s', async (status, payload, code, retryable) => {
    const { client } = clientWith([jsonResponse(status, payload)]);
    const error = await expectAuthError(client.logout(GUEST_TOKEN));
    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
    expect(error.retryable).toBe(retryable);
    expectNoSecrets(error, [GUEST_TOKEN, 'echo-secret']);
  });

  it.each([
    ['empty token', ''],
    ['blank token', '   '],
    ['token with embedded whitespace', `${GUEST_TOKEN} extra`],
    ['token with newline', `${GUEST_TOKEN}\nX-Injected: yes`],
    ['non-string token', 42],
  ] as const)('rejects a missing/invalid token for logout (%s) without fetching', async (_name, token) => {
    const { client, calls } = clientWith([]);
    const error = await expectAuthError(client.logout(token as unknown as string));
    expect(error.code).toBe('missing_session_token');
    expect(error.status).toBeNull();
    expect(error.retryable).toBe(false);
    expect(calls).toHaveLength(0);
    expect(error.message).not.toContain('X-Injected');
    expect(JSON.stringify(error)).not.toContain(GUEST_TOKEN);
  });

  it('checks the session with GET /me and returns only playerId and rating', async () => {
    const { client, calls } = clientWith([
      jsonResponse(200, { playerId: VK_PLAYER_ID, rating: 0, extra: 'ignored', token: VK_TOKEN }),
    ]);

    const player = await client.checkSession(VK_TOKEN);

    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (call === undefined) throw new Error('missing fetch call');
    expect(call.url).toBe(`${BASE_URL}/me`);
    expect(call.init.method).toBe('GET');
    expect(call.init.headers).toEqual({ Authorization: `Bearer ${VK_TOKEN}` });
    expect(call.init.body).toBeUndefined();
    expect(player).toEqual({ playerId: VK_PLAYER_ID, rating: 0 });
    expect('extra' in player).toBe(false);
    expect('token' in player).toBe(false);
  });

  it.each([
    [401, { error: 'unauthorized' }, 'unauthorized', false],
    [503, { error: 'auth_unavailable' }, 'auth_unavailable', true],
    [500, { error: 'internal_error' }, 'internal_error', true],
    [404, { error: 'not_found' }, 'not_found', false],
  ] as const)('maps /me HTTP %i %j to typed error %s', async (status, payload, code, retryable) => {
    const { client } = clientWith([jsonResponse(status, payload)]);
    const error = await expectAuthError(client.checkSession(VK_TOKEN));
    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
    expect(error.retryable).toBe(retryable);
    expectNoSecrets(error, [VK_TOKEN]);
  });

  it.each([
    ['invalid JSON echoing token', textResponse(200, `{"token":"${VK_TOKEN}"`)],
    ['HTML body', textResponse(200, `<html>${VK_TOKEN}</html>`)],
    ['array body', jsonResponse(200, [])],
    ['null body', jsonResponse(200, null)],
    ['missing playerId', jsonResponse(200, { rating: 1000 })],
    ['empty playerId', jsonResponse(200, { playerId: '', rating: 1000 })],
    ['numeric playerId', jsonResponse(200, { playerId: 7, rating: 1000 })],
    ['missing rating', jsonResponse(200, { playerId: VK_PLAYER_ID })],
    ['string rating', jsonResponse(200, { playerId: VK_PLAYER_ID, rating: '1000' })],
    ['null rating', jsonResponse(200, { playerId: VK_PLAYER_ID, rating: null })],
    ['boolean rating', jsonResponse(200, { playerId: VK_PLAYER_ID, rating: true })],
  ] as const)('rejects a malformed /me success response: %s', async (_name, reply) => {
    const { client } = clientWith([reply]);
    const error = await expectAuthError(client.checkSession(VK_TOKEN));
    expect(error.code).toBe('invalid_response');
    expect(error.status).toBe(200);
    expect(error.retryable).toBe(false);
    expectNoSecrets(error, [VK_TOKEN, VK_PLAYER_ID, '<html>', '1000']);
  });

  it.each(['', '   ', 42, null] as const)(
    'rejects an invalid local token for /me (%j) without fetching',
    async (token) => {
      const { client, calls } = clientWith([]);
      const error = await expectAuthError(client.checkSession(token as unknown as string));
      expect(error.code).toBe('missing_session_token');
      expect(error.status).toBeNull();
      expect(error.retryable).toBe(false);
      expect(calls).toHaveLength(0);
      if (typeof token === 'string' && token.trim().length > 0) {
        expectNoSecrets(error, [token]);
      }
    },
  );
});

describe('OnlineAuthClient: HTTP error mapping, transport failures and secrecy', () => {
  it.each([
    [400, { error: 'bad_request' }, 'bad_request', false],
    [401, { error: 'unauthorized' }, 'unauthorized', false],
    [403, { error: 'forbidden' }, 'forbidden', false],
    [413, { error: 'payload_too_large' }, 'payload_too_large', false],
    [415, { error: 'unsupported_media_type' }, 'unsupported_media_type', false],
    [500, { error: 'internal_error' }, 'internal_error', true],
    [503, { error: 'auth_unavailable' }, 'auth_unavailable', true],
    [503, { error: 'vk_auth_not_configured' }, 'vk_auth_not_configured', true],
    [429, { error: 'too_many_requests' }, 'http_error', true],
    [418, { error: 'teapot' }, 'http_error', false],
    [422, {}, 'http_error', false],
  ] as const)(
    'maps guest HTTP %i %j to %s (retryable=%s) without echoing the body',
    async (status, payload, code, retryable) => {
      const { client } = clientWith([jsonResponse(status, payload)]);
      const error = await expectAuthError(client.registerAndroidGuest());
      expect(error).toBeInstanceOf(OnlineAuthError);
      expect(error.name).toBe('OnlineAuthError');
      expect(error.code).toBe(code);
      expect(error.status).toBe(status);
      expect(error.retryable).toBe(retryable);
      expect(error.message).toContain(String(status));
      expectNoSecrets(error, [GUEST_TOKEN, RECOVERY_CODE, 'teapot', 'too_many_requests']);
      const json = JSON.parse(JSON.stringify(error)) as Record<string, unknown>;
      expect(json.code).toBe(code);
      expect(json.status).toBe(status);
      expect(json.retryable).toBe(retryable);
    },
  );

  it.each([
    [400, false],
    [401, false],
    [403, false],
    [413, false],
    [415, false],
    [502, true],
    [503, true],
  ] as const)(
    'maps a non-JSON HTML HTTP %i response to generic http_error (retryable=%s)',
    async (status, retryable) => {
      const { client } = clientWith([
        textResponse(status, `<html><body>proxy failure ${GUEST_TOKEN} ${RECOVERY_CODE}</body></html>`),
      ]);
      const error = await expectAuthError(client.registerAndroidGuest());
      expect(error.code).toBe('http_error');
      expect(error.status).toBe(status);
      expect(error.retryable).toBe(retryable);
      expectNoSecrets(error, [GUEST_TOKEN, RECOVERY_CODE, '<html>', 'proxy failure']);
    },
  );

  it.each([
    ['registerAndroidGuest', (client: OnlineAuthClient) => client.registerAndroidGuest()],
    ['recoverAndroidGuest', (client: OnlineAuthClient) => client.recoverAndroidGuest(RECOVERY_CODE)],
    ['signInVk', (client: OnlineAuthClient) => client.signInVk(LAUNCH_STRING)],
    ['logout', (client: OnlineAuthClient) => client.logout(GUEST_TOKEN)],
    ['checkSession', (client: OnlineAuthClient) => client.checkSession(GUEST_TOKEN)],
  ] as const)(
    'maps a rejecting fetch in %s to retryable network_error and hides the original error text',
    async (_name, operation) => {
      const thrown = new Error(
        `socket hang up token=${GUEST_TOKEN} recovery=${RECOVERY_CODE} launch=${LAUNCH_STRING}`,
      );
      const { client } = clientWith([() => Promise.reject(thrown)]);
      const error = await expectAuthError(operation(client));
      expect(error.code).toBe('network_error');
      expect(error.status).toBeNull();
      expect(error.retryable).toBe(true);
      expect(error.message).toContain('network error');
      expectNoSecrets(error, [GUEST_TOKEN, RECOVERY_CODE, LAUNCH_STRING, 'socket hang up', 'recovery=']);
    },
  );

  it('maps an unreadable success body to invalid_response with the HTTP status', async () => {
    const { client } = clientWith([
      {
        ok: true,
        status: 201,
        text: () => Promise.reject(new Error(`stream failed ${GUEST_TOKEN} ${RECOVERY_CODE}`)),
      },
    ]);
    const error = await expectAuthError(client.registerAndroidGuest());
    expect(error.code).toBe('invalid_response');
    expect(error.status).toBe(201);
    expect(error.retryable).toBe(false);
    expectNoSecrets(error, [GUEST_TOKEN, RECOVERY_CODE, 'stream failed']);
  });

  it('maps an unreadable error body to generic http_error with the HTTP status', async () => {
    const { client } = clientWith([
      {
        ok: false,
        status: 503,
        text: () => Promise.reject(new Error(`stream failed ${GUEST_TOKEN}`)),
      },
    ]);
    const error = await expectAuthError(client.signInVk(LAUNCH_STRING));
    expect(error.code).toBe('http_error');
    expect(error.status).toBe(503);
    expect(error.retryable).toBe(true);
    expectNoSecrets(error, [GUEST_TOKEN, LAUNCH_STRING, 'stream failed']);
  });

  it('maps a malformed fetch result to invalid_response without leaking anything', async () => {
    const fetch: AuthFetch = () => Promise.resolve(undefined as unknown as AuthFetchResponse);
    const client = new OnlineAuthClient({ baseUrl: BASE_URL, fetchImpl: fetch });
    const error = await expectAuthError(client.registerAndroidGuest());
    expect(error.code).toBe('invalid_response');
    expect(error.status).toBeNull();
    expect(error.retryable).toBe(false);
  });

  it('uses the global fetch only when available and prefers an injected implementation', async () => {
    const globalCalls: RecordedCall[] = [];
    const globalFetch: AuthFetch = (url, init) => {
      globalCalls.push({ url, init });
      return Promise.resolve(
        jsonResponse(201, {
          token: GUEST_TOKEN,
          playerId: PLAYER_ID,
          recoveryCode: RECOVERY_CODE,
          expiresAt: EXPIRES_AT,
        }),
      );
    };
    vi.stubGlobal('fetch', globalFetch);

    const defaulted = new OnlineAuthClient({ baseUrl: BASE_URL });
    expect((await defaulted.registerAndroidGuest()).token).toBe(GUEST_TOKEN);
    expect(globalCalls).toHaveLength(1);

    const injected = clientWith([
      jsonResponse(201, {
        token: RECOVERED_TOKEN,
        playerId: PLAYER_ID,
        recoveryCode: RECOVERY_CODE,
        expiresAt: EXPIRES_AT,
      }),
    ]);
    expect((await injected.client.registerAndroidGuest()).token).toBe(RECOVERED_TOKEN);
    expect(globalCalls).toHaveLength(1);

    vi.stubGlobal('fetch', undefined);
    const missing = await expectAuthError(defaulted.registerAndroidGuest());
    expect(missing.code).toBe('network_error');
    expect(missing.status).toBeNull();
    expect(missing.retryable).toBe(true);
  });

  it('never writes tokens, recovery codes or launch params to the console', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    const { client: failing } = clientWith([
      () => Promise.reject(new Error(`offline ${GUEST_TOKEN} ${RECOVERY_CODE} ${LAUNCH_STRING}`)),
    ]);
    const networkError = await expectAuthError(failing.signInVk(LAUNCH_STRING));
    expect(networkError.code).toBe('network_error');
    const { client: rejecting } = clientWith([
      jsonResponse(401, { error: 'invalid_launch_params', echo: LAUNCH_STRING }),
    ]);
    const httpError = await expectAuthError(rejecting.signInVk(LAUNCH_STRING));
    expect(httpError.code).toBe('invalid_launch_params');
    const { client: succeeding } = clientWith([
      jsonResponse(201, {
        token: GUEST_TOKEN,
        playerId: PLAYER_ID,
        recoveryCode: RECOVERY_CODE,
        expiresAt: EXPIRES_AT,
      }),
    ]);
    await succeeding.registerAndroidGuest();

    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe('OnlineAuthClient: construction and timeout', () => {
  it('uses a 15 second default timeout', () => {
    expect(DEFAULT_ONLINE_AUTH_TIMEOUT_MS).toBe(15_000);
  });

  it.each(['', 'not a url', 'ftp://example.test', 'ws://example.test/ws', 'file:///tmp/auth'])(
    'rejects invalid base URL %j at construction with typed invalid_request',
    (baseUrl) => {
      const fake = fakeFetch([]);
      const error = expectSyncAuthError(() => new OnlineAuthClient({ baseUrl, fetchImpl: fake.fetch }));
      expect(error.code).toBe('invalid_request');
      expect(error.status).toBeNull();
      expect(error.retryable).toBe(false);
      expect(fake.calls).toHaveLength(0);
    },
  );

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648, '1000'])(
    'rejects invalid timeoutMs %j at construction without starting a timer',
    (timeoutMs) => {
      vi.useFakeTimers();
      const fake = fakeFetch([]);
      const error = expectSyncAuthError(
        () =>
          new OnlineAuthClient({
            baseUrl: BASE_URL,
            fetchImpl: fake.fetch,
            timeoutMs: timeoutMs as unknown as number,
          }),
      );
      expect(error.code).toBe('invalid_request');
      expect(error.status).toBeNull();
      expect(error.retryable).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      expect(fake.calls).toHaveLength(0);
    },
  );

  it('aborts a hanging fetch after timeoutMs, maps it to retryable timeout and clears the timer', async () => {
    vi.useFakeTimers();
    let observedSignal: AbortSignal | undefined;
    const fetch: AuthFetch = (_url, init) => {
      observedSignal = init.signal;
      return new Promise<AuthFetchResponse>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new Error(`aborted while authenticating ${GUEST_TOKEN} ${RECOVERY_CODE}`));
        });
      });
    };
    const client = new OnlineAuthClient({ baseUrl: BASE_URL, fetchImpl: fetch, timeoutMs: 1_000 });
    const pending = client.registerAndroidGuest();
    const captured = pending.then(
      () => null,
      (error: unknown) => error,
    );

    await vi.advanceTimersByTimeAsync(999);
    expect(observedSignal?.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    const error = await captured;

    expect(error).toBeInstanceOf(OnlineAuthError);
    if (!(error instanceof OnlineAuthError)) throw new Error('expected OnlineAuthError');
    expect(error.code).toBe('timeout');
    expect(error.status).toBeNull();
    expect(error.retryable).toBe(true);
    expect(error.message).toContain('timeout');
    expectNoSecrets(error, [GUEST_TOKEN, RECOVERY_CODE, 'aborted while authenticating']);
    expect(observedSignal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears the timeout timer after a fast successful fetch', async () => {
    vi.useFakeTimers();
    const { client } = clientWith(
      [
        jsonResponse(201, {
          token: GUEST_TOKEN,
          playerId: PLAYER_ID,
          recoveryCode: RECOVERY_CODE,
          expiresAt: EXPIRES_AT,
        }),
      ],
      { timeoutMs: 1_000 },
    );
    const session = await client.registerAndroidGuest();
    expect(session.token).toBe(GUEST_TOKEN);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears the timeout timer and maps rejection to network_error', async () => {
    vi.useFakeTimers();
    const { client } = clientWith([() => Promise.reject(new Error(`offline ${GUEST_TOKEN}`))], {
      timeoutMs: 1_000,
    });
    const captured = client.registerAndroidGuest().then(
      () => null,
      (error: unknown) => error,
    );
    const error = await captured;
    expect(error).toBeInstanceOf(OnlineAuthError);
    if (!(error instanceof OnlineAuthError)) throw new Error('expected OnlineAuthError');
    expect(error.code).toBe('network_error');
    expect(error.retryable).toBe(true);
    expectNoSecrets(error, [GUEST_TOKEN, 'offline']);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('OnlineAuthError', () => {
  it('derives retryability from code and HTTP status', () => {
    const cases: ReadonlyArray<readonly [OnlineAuthErrorCode, number | null, boolean]> = [
      ['network_error', null, true],
      ['timeout', null, true],
      ['invalid_response', 201, false],
      ['invalid_response', null, false],
      ['invalid_request', null, false],
      ['missing_session_token', null, false],
      ['invalid_recovery_code', 401, false],
      ['unauthorized', 401, false],
      ['forbidden', 403, false],
      ['http_error', 429, true],
      ['http_error', 408, true],
      ['http_error', 503, true],
      ['http_error', 400, false],
      ['reauth_required', null, false],
      ['storage_error', null, false],
    ];
    for (const [code, status, retryable] of cases) {
      const error = new OnlineAuthError(code, status);
      expect(error.code).toBe(code);
      expect(error.status).toBe(status);
      expect(error.retryable).toBe(retryable);
      expect(error.name).toBe('OnlineAuthError');
      expect(error).toBeInstanceOf(Error);
    }
  });

  it('keeps messages and JSON serialization free of supplied secrets', () => {
    const error = new OnlineAuthError('invalid_recovery_code', 401);
    expect(JSON.stringify(error)).not.toContain(RECOVERY_CODE);
    expect(JSON.parse(JSON.stringify(error)) as unknown).toMatchObject({
      code: 'invalid_recovery_code',
      status: 401,
      retryable: false,
    });
    expect(Object.keys(error).sort()).toEqual(['code', 'name', 'retryable', 'status']);
  });
});
