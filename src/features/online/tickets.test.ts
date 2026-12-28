import { describe, expect, it } from 'vitest';

import {
  HttpMatchTicketProvider,
  HttpResumeTicketProvider,
  TicketError,
  createHttpMatchTicketProvider,
  createHttpResumeTicketProvider,
  deriveWebSocketUrl,
  type TicketFetch,
  type TicketFetchInit,
  type TicketFetchResponse,
} from './tickets';

const SESSION_TOKEN = 'session-secret_abcdefghijklmnopqrstuvwxyz012345';
const ISSUED_TICKET = 'ticket-secret_abcdefghijklmnopqrstuvwxyz012345';
const REQUEST = { mode: 'duel', rulesetVersion: '1', inputClass: 'keyboard_mouse' } as const;
const EXPIRES_AT = '2026-12-28T18:00:30.000Z';

interface RecordedCall {
  readonly url: string;
  readonly init: TicketFetchInit;
}

function response(status: number, payload: unknown, rawText?: string): TicketFetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => (rawText === undefined ? Promise.resolve(JSON.stringify(payload)) : Promise.resolve(rawText)),
  };
}

function fakeFetch(result: TicketFetchResponse | (() => Promise<TicketFetchResponse>)): {
  readonly fetch: TicketFetch;
  readonly calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetch: TicketFetch = (url, init) => {
    calls.push({ url, init });
    return typeof result === 'function' ? result() : Promise.resolve(result);
  };
  return { fetch, calls };
}

async function expectTicketError(operation: Promise<unknown> | (() => unknown)): Promise<TicketError> {
  try {
    await (typeof operation === 'function' ? operation() : operation);
  } catch (error) {
    expect(error).toBeInstanceOf(TicketError);
    return error as TicketError;
  }
  throw new Error('expected operation to throw TicketError');
}

describe('deriveWebSocketUrl', () => {
  it('maps http to ws and https to wss on the /ws root path', () => {
    expect(deriveWebSocketUrl('http://127.0.0.1:8787')).toBe('ws://127.0.0.1:8787/ws');
    expect(deriveWebSocketUrl('http://localhost:8787/')).toBe('ws://localhost:8787/ws');
    expect(deriveWebSocketUrl('https://war.example.test/api/?ignored=1#hash')).toBe(
      'wss://war.example.test/ws',
    );
    expect(deriveWebSocketUrl('https://war.example.test:9443')).toBe('wss://war.example.test:9443/ws');
  });

  it.each(['not a url', '', 'ftp://example.test', 'ws://example.test/ws'])(
    'rejects unsupported base URL %j with typed invalid_request',
    async (baseUrl) => {
      const error = await expectTicketError(() => deriveWebSocketUrl(baseUrl));
      expect(error.code).toBe('invalid_request');
      expect(error.status).toBeNull();
      expect(error.retryable).toBe(false);
    },
  );
});

describe('HttpMatchTicketProvider', () => {
  it('posts the strict ticket request with bearer auth and parses the issued scope', async () => {
    const { fetch, calls } = fakeFetch(
      response(201, {
        ticket: ISSUED_TICKET,
        mode: 'duel',
        rulesetVersion: '1',
        inputClass: 'keyboard_mouse',
        expiresAt: EXPIRES_AT,
        futureField: 'ignore me',
      }),
    );
    const provider = new HttpMatchTicketProvider({
      baseUrl: 'https://war.example.test/',
      fetchImpl: fetch,
    });

    const issued = await provider.issue(SESSION_TOKEN, REQUEST);

    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (call === undefined) throw new Error('missing fetch call');
    expect(call.url).toBe('https://war.example.test/matches/tickets');
    expect(call.init.method).toBe('POST');
    expect(call.init.headers).toEqual({
      Authorization: `Bearer ${SESSION_TOKEN}`,
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(call.init.body) as unknown).toEqual({
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
    });
    expect(issued).toEqual({
      ticket: ISSUED_TICKET,
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
      expiresAt: EXPIRES_AT,
    });
    expect(provider.webSocketUrl).toBe('wss://war.example.test/ws');
    expect(JSON.stringify(issued)).not.toContain(SESSION_TOKEN);
  });

  it('supports explicit wsUrl and touch/siege scope', async () => {
    const { fetch, calls } = fakeFetch(
      response(201, {
        ticket: ISSUED_TICKET,
        mode: 'siege',
        rulesetVersion: '1',
        inputClass: 'touch',
        expiresAt: EXPIRES_AT,
      }),
    );
    const provider = createHttpMatchTicketProvider({
      baseUrl: 'http://127.0.0.1:9000',
      wsUrl: 'wss://gateway.example.test/custom-ws',
      fetchImpl: fetch,
    });
    const issued = await provider.issue(SESSION_TOKEN, {
      mode: 'siege',
      rulesetVersion: '1',
      inputClass: 'touch',
    });
    expect(provider.webSocketUrl).toBe('wss://gateway.example.test/custom-ws');
    expect(calls[0]?.url).toBe('http://127.0.0.1:9000/matches/tickets');
    expect(calls[0]?.init.body).toBe(
      JSON.stringify({ mode: 'siege', rulesetVersion: '1', inputClass: 'touch' }),
    );
    expect(issued.inputClass).toBe('touch');
  });

  it.each([
    [400, { error: 'bad_request' }, 'bad_request', false],
    [400, { error: 'invalid_json' }, 'invalid_json', false],
    [401, { error: 'unauthorized' }, 'unauthorized', false],
    [413, { error: 'payload_too_large' }, 'payload_too_large', false],
    [415, { error: 'unsupported_media_type' }, 'unsupported_media_type', false],
    [503, { error: 'tickets_unavailable' }, 'tickets_unavailable', true],
    [503, { error: 'auth_unavailable' }, 'auth_unavailable', true],
    [500, { error: 'internal_error' }, 'internal_error', true],
  ] as const)(
    'maps HTTP %i %s to a typed, secret-free TicketError',
    async (status, payload, code, retryable) => {
      const { fetch } = fakeFetch(response(status, payload));
      const provider = new HttpMatchTicketProvider({
        baseUrl: 'http://127.0.0.1:8787',
        fetchImpl: fetch,
      });
      const error = await expectTicketError(provider.issue(SESSION_TOKEN, REQUEST));

      expect(error.code).toBe(code);
      expect(error.status).toBe(status);
      expect(error.retryable).toBe(retryable);
      expect(error.message).toContain(String(status));
      expect(error.message).not.toContain(SESSION_TOKEN);
      expect(error.message).not.toContain(ISSUED_TICKET);
    },
  );

  it('uses a generic typed http_error for unknown or non-JSON error bodies', async () => {
    const cases = [
      response(502, null, '<html>bad gateway</html>'),
      response(404, { error: 'future_error_code' }),
      response(429, {}),
    ];
    for (const reply of cases) {
      const { fetch } = fakeFetch(reply);
      const provider = new HttpMatchTicketProvider({
        baseUrl: 'http://127.0.0.1:8787',
        fetchImpl: fetch,
      });
      const error = await expectTicketError(provider.issue(SESSION_TOKEN, REQUEST));
      expect(error.code).toBe('http_error');
      expect(error.status).toBe(reply.status);
      expect(error.message).not.toContain(SESSION_TOKEN);
      expect(error.message).not.toContain('<html>');
    }
  });

  it('maps a rejecting fetch to network_error without leaking the original error text', async () => {
    const { fetch } = fakeFetch(() => {
      return Promise.reject(new Error(`socket hang up token=${SESSION_TOKEN}`));
    });
    const provider = new HttpMatchTicketProvider({
      baseUrl: 'http://127.0.0.1:8787',
      fetchImpl: fetch,
    });
    const error = await expectTicketError(provider.issue(SESSION_TOKEN, REQUEST));
    expect(error.code).toBe('network_error');
    expect(error.status).toBeNull();
    expect(error.retryable).toBe(true);
    expect(error.message).not.toContain(SESSION_TOKEN);
    expect(error.message).not.toContain('hang up');
  });

  it.each([
    ['invalid JSON', response(201, null, '{"ticket":')],
    [
      'missing ticket',
      response(201, {
        mode: 'duel',
        rulesetVersion: '1',
        inputClass: 'keyboard_mouse',
        expiresAt: EXPIRES_AT,
      }),
    ],
    [
      'empty ticket',
      response(201, {
        ticket: '',
        mode: 'duel',
        rulesetVersion: '1',
        inputClass: 'keyboard_mouse',
        expiresAt: EXPIRES_AT,
      }),
    ],
    [
      'wrong mode',
      response(201, {
        ticket: ISSUED_TICKET,
        mode: 'siege',
        rulesetVersion: '1',
        inputClass: 'keyboard_mouse',
        expiresAt: EXPIRES_AT,
      }),
    ],
    [
      'wrong ruleset',
      response(201, {
        ticket: ISSUED_TICKET,
        mode: 'duel',
        rulesetVersion: '2',
        inputClass: 'keyboard_mouse',
        expiresAt: EXPIRES_AT,
      }),
    ],
    [
      'wrong input class',
      response(201, {
        ticket: ISSUED_TICKET,
        mode: 'duel',
        rulesetVersion: '1',
        inputClass: 'touch',
        expiresAt: EXPIRES_AT,
      }),
    ],
    [
      'invalid expiry',
      response(201, {
        ticket: ISSUED_TICKET,
        mode: 'duel',
        rulesetVersion: '1',
        inputClass: 'keyboard_mouse',
        expiresAt: 'tomorrow',
      }),
    ],
    ['array body', response(201, [])],
    ['null body', response(201, null)],
  ])('rejects malformed success body: %s', async (_name, reply) => {
    const { fetch } = fakeFetch(reply);
    const provider = new HttpMatchTicketProvider({
      baseUrl: 'http://127.0.0.1:8787',
      fetchImpl: fetch,
    });
    const error = await expectTicketError(provider.issue(SESSION_TOKEN, REQUEST));
    expect(error.code).toBe('invalid_response');
    expect(error.retryable).toBe(false);
    expect(error.message).not.toContain(SESSION_TOKEN);
    expect(error.message).not.toContain(ISSUED_TICKET);
  });

  it('rejects missing session tokens and malformed requests without calling fetch', async () => {
    const { fetch, calls } = fakeFetch(response(201, {}));
    const provider = new HttpMatchTicketProvider({
      baseUrl: 'http://127.0.0.1:8787',
      fetchImpl: fetch,
    });
    const missing = await expectTicketError(provider.issue('', REQUEST));
    expect(missing.code).toBe('missing_session_token');
    const bad = await expectTicketError(
      provider.issue(SESSION_TOKEN, {
        mode: 'team',
        rulesetVersion: '1',
        inputClass: 'keyboard_mouse',
      } as unknown as typeof REQUEST),
    );
    expect(bad.code).toBe('invalid_request');
    expect(calls).toHaveLength(0);
  });

  it('rejects invalid base URLs at construction without calling fetch', () => {
    const { fetch, calls } = fakeFetch(response(201, {}));
    expect(
      () =>
        new HttpMatchTicketProvider({
          baseUrl: 'ftp://example.test',
          fetchImpl: fetch,
        }),
    ).toThrow(TicketError);
    expect(calls).toHaveLength(0);
  });
});

const RESUME_TICKET = 'resume-secret_abcdefghijklmnopqrstuvwxyz012345';
const RESUME_BODY = {
  ticket: RESUME_TICKET,
  matchId: 'match-1',
  seat: 1,
  expiresAt: EXPIRES_AT,
};

describe('resume ticket providers', () => {
  it('HttpMatchTicketProvider.createResumeTicket posts {} with bearer auth and parses exactly four fields', async () => {
    const { fetch, calls } = fakeFetch(response(201, { ...RESUME_BODY, mode: 'duel', extra: 'ignored' }));
    const provider = new HttpMatchTicketProvider({
      baseUrl: 'https://war.example.test/',
      fetchImpl: fetch,
    });

    const issued = await provider.createResumeTicket(SESSION_TOKEN);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://war.example.test/matches/resume-tickets');
    expect(calls[0]?.init).toEqual({
      method: 'POST',
      headers: {
        Authorization: `Bearer ${SESSION_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    expect(issued).toEqual(RESUME_BODY);
    expect(issued).not.toHaveProperty('mode');
    expect(JSON.stringify(issued)).not.toContain(SESSION_TOKEN);
  });

  it('supports a standalone HttpResumeTicketProvider and its factory', async () => {
    for (const provider of [
      new HttpResumeTicketProvider({
        baseUrl: 'http://127.0.0.1:9000/api/',
        fetchImpl: fakeFetch(response(201, RESUME_BODY)).fetch,
      }),
      createHttpResumeTicketProvider({
        baseUrl: 'http://127.0.0.1:9000/api/',
        fetchImpl: fakeFetch(response(201, RESUME_BODY)).fetch,
      }),
    ]) {
      await expect(provider.createResumeTicket(SESSION_TOKEN)).resolves.toEqual(RESUME_BODY);
    }
    const { fetch, calls } = fakeFetch(response(201, RESUME_BODY));
    const provider = createHttpResumeTicketProvider({ baseUrl: 'http://127.0.0.1:9000', fetchImpl: fetch });
    expect(provider).toBeInstanceOf(HttpResumeTicketProvider);
    expect(await provider.createResumeTicket(SESSION_TOKEN)).toEqual(RESUME_BODY);
    expect(calls[0]?.url).toBe('http://127.0.0.1:9000/matches/resume-tickets');
  });

  it('maps 404 no_active_match, 401 unauthorized and 503 to typed secret-free errors', async () => {
    const cases = [
      [404, { error: 'no_active_match' }, 'no_active_match', false],
      [401, { error: 'unauthorized' }, 'unauthorized', false],
      [503, { error: 'tickets_unavailable' }, 'tickets_unavailable', true],
      [503, { error: 'auth_unavailable' }, 'auth_unavailable', true],
      [500, { error: 'internal_error' }, 'internal_error', true],
    ] as const;
    for (const [status, payload, code, retryable] of cases) {
      for (const provider of [
        new HttpMatchTicketProvider({
          baseUrl: 'http://127.0.0.1:8787',
          fetchImpl: fakeFetch(response(status, payload)).fetch,
        }),
        new HttpResumeTicketProvider({
          baseUrl: 'http://127.0.0.1:8787',
          fetchImpl: fakeFetch(response(status, payload)).fetch,
        }),
      ]) {
        const error = await expectTicketError(provider.createResumeTicket(SESSION_TOKEN));
        expect(error.code).toBe(code);
        expect(error.status).toBe(status);
        expect(error.retryable).toBe(retryable);
        expect(error.message).toContain(String(status));
        expect(error.message).not.toContain(SESSION_TOKEN);
        expect(error.message).not.toContain(RESUME_TICKET);
      }
    }
  });

  it('maps rejecting fetches and request timeouts to retryable network_error without leaking details', async () => {
    const rejecting: TicketFetch = () => Promise.reject(new Error(`offline token=${SESSION_TOKEN}`));
    const provider = new HttpResumeTicketProvider({
      baseUrl: 'http://127.0.0.1:8787',
      fetchImpl: rejecting,
    });
    const error = await expectTicketError(provider.createResumeTicket(SESSION_TOKEN));
    expect(error).toMatchObject({ code: 'network_error', status: null, retryable: true });
    expect(error.message).not.toContain(SESSION_TOKEN);
    expect(error.message).not.toContain('offline');

    const hanging: TicketFetch = () => new Promise<TicketFetchResponse>(() => undefined);
    const timed = new HttpMatchTicketProvider({
      baseUrl: 'http://127.0.0.1:8787',
      fetchImpl: hanging,
      timeoutMs: 5,
    });
    const timeoutError = await expectTicketError(timed.createResumeTicket(SESSION_TOKEN));
    expect(timeoutError).toMatchObject({ code: 'network_error', retryable: true });
  });

  it('rejects malformed success bodies as invalid_response', async () => {
    const cases: TicketFetchResponse[] = [
      response(201, null, '{"ticket":'),
      response(201, []),
      response(201, null),
      response(201, { ...RESUME_BODY, ticket: '' }),
      response(201, { ...RESUME_BODY, ticket: 42 }),
      response(201, { ...RESUME_BODY, ticket: 'x'.repeat(257) }),
      response(201, { ...RESUME_BODY, matchId: '' }),
      response(201, { ...RESUME_BODY, matchId: 'bad id!' }),
      response(201, { ...RESUME_BODY, matchId: 'm'.repeat(65) }),
      response(201, { ...RESUME_BODY, matchId: 7 }),
      response(201, { ...RESUME_BODY, seat: -1 }),
      response(201, { ...RESUME_BODY, seat: 4 }),
      response(201, { ...RESUME_BODY, seat: 1.5 }),
      response(201, { ...RESUME_BODY, seat: '1' }),
      response(201, { ...RESUME_BODY, expiresAt: 'tomorrow' }),
      response(201, { ...RESUME_BODY, expiresAt: 123 }),
    ];
    for (const reply of cases) {
      const provider = new HttpMatchTicketProvider({
        baseUrl: 'http://127.0.0.1:8787',
        fetchImpl: fakeFetch(reply).fetch,
      });
      const error = await expectTicketError(provider.createResumeTicket(SESSION_TOKEN));
      expect(error.code).toBe('invalid_response');
      expect(error.status).toBe(201);
      expect(error.retryable).toBe(false);
      expect(error.message).not.toContain(SESSION_TOKEN);
      expect(error.message).not.toContain(RESUME_TICKET);
    }
  });

  it('rejects missing tokens and invalid provider options without calling fetch', async () => {
    const { fetch, calls } = fakeFetch(response(201, RESUME_BODY));
    const provider = new HttpMatchTicketProvider({ baseUrl: 'http://127.0.0.1:8787', fetchImpl: fetch });
    expect((await expectTicketError(provider.createResumeTicket(''))).code).toBe('missing_session_token');
    expect((await expectTicketError(provider.createResumeTicket('   '))).code).toBe('missing_session_token');
    expect(() => new HttpResumeTicketProvider({ baseUrl: 'ftp://example.test', fetchImpl: fetch })).toThrow(
      TicketError,
    );
    expect(
      () =>
        new HttpResumeTicketProvider({ baseUrl: 'http://127.0.0.1:8787', fetchImpl: fetch, timeoutMs: -1 }),
    ).toThrow(TicketError);
    expect(calls).toHaveLength(0);
  });
});
