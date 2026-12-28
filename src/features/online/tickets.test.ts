import { describe, expect, it } from 'vitest';

import {
  HttpMatchTicketProvider,
  TicketError,
  createHttpMatchTicketProvider,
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
