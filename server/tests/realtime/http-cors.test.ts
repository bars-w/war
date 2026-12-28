import type { Server } from 'node:http';

import { describe, expect, it } from 'vitest';

import { AuthService } from '../../src/auth/auth-service';
import { InMemoryAuthRepository } from '../../src/auth/in-memory-auth-repository';
import { createHttpServer } from '../../src/http';
import { InMemoryRatingRepository } from '../../src/in-memory-rating-repository';
import {
  InMemoryMatchTicketStore,
  MatchTicketService,
  type MatchTicketRequest,
} from '../../src/realtime/match-tickets';

const ALLOWED_A = 'http://127.0.0.1:4173';
const ALLOWED_B = 'https://game.example.test';
const DENIED = 'https://evil.example.test';
const ALLOWED = [ALLOWED_A, ALLOWED_B];
const DUEL_BODY: MatchTicketRequest = {
  mode: 'duel',
  rulesetVersion: '1',
  inputClass: 'keyboard_mouse',
};
const JSON_HEADERS = { 'Content-Type': 'application/json' };

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('expected a TCP address');
  return `http://127.0.0.1:${address.port}`;
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function readJson(response: Response): Promise<unknown> {
  return response.json();
}

interface CorsApp {
  readonly baseUrl: string;
  readonly guestToken: string | null;
}

async function withCorsApp(
  run: (app: CorsApp) => Promise<void>,
  options: {
    corsAllowedOrigins?: readonly string[];
    withAuth?: boolean;
    withTickets?: boolean;
  } = {},
): Promise<void> {
  const ratings = new InMemoryRatingRepository();
  const authRepo = new InMemoryAuthRepository(ratings);
  const authService = new AuthService(authRepo, ratings);
  const ticketService = new MatchTicketService(new InMemoryMatchTicketStore(), authService);
  const withAuth = options.withAuth ?? true;
  let guestToken: string | null = null;
  if (withAuth) {
    guestToken = (await authService.registerAndroidGuest()).token;
  }
  const server = createHttpServer({
    readinessCheck: () => ({ ready: true }),
    auth: withAuth ? { authService } : undefined,
    matchTickets: options.withTickets === false ? undefined : ticketService,
    corsAllowedOrigins: options.corsAllowedOrigins ?? ALLOWED,
  });
  const baseUrl = await listen(server);
  try {
    await run({ baseUrl, guestToken });
  } finally {
    await closeServer(server);
  }
}

function expectCorsHeaders(response: Response, origin: string): void {
  expect(response.headers.get('access-control-allow-origin')).toBe(origin);
  expect(response.headers.get('access-control-allow-origin')).not.toBe('*');
  expect(response.headers.get('vary')).toBe('Origin');
  expect(response.headers.get('access-control-allow-methods')).toBe('GET,POST,OPTIONS');
  expect(response.headers.get('access-control-allow-headers')).toBe('Authorization,Content-Type');
  expect(response.headers.get('access-control-max-age')).toMatch(/^\d+$/);
  expect(Number(response.headers.get('access-control-max-age'))).toBeGreaterThan(0);
}

function expectNoCorsGrant(response: Response): void {
  expect(response.headers.get('access-control-allow-origin')).toBeNull();
  expect(response.headers.get('access-control-allow-methods')).toBeNull();
  expect(response.headers.get('access-control-allow-headers')).toBeNull();
  expect(response.headers.get('access-control-max-age')).toBeNull();
}

describe('HTTP CORS: actual requests and errors', () => {
  it('adds exact Origin CORS headers (never *) to a successful authenticated response', async () => {
    await withCorsApp(async (app) => {
      if (app.guestToken === null) throw new Error('missing guest token');
      const response = await fetch(`${app.baseUrl}/me`, {
        headers: { Origin: ALLOWED_A, Authorization: `Bearer ${app.guestToken}` },
      });

      expect(response.status).toBe(200);
      expectCorsHeaders(response, ALLOWED_A);
      expect(await readJson(response)).toMatchObject({ rating: 1000 });

      const second = await fetch(`${app.baseUrl}/me`, {
        headers: { Origin: ALLOWED_B, Authorization: `Bearer ${app.guestToken}` },
      });
      expect(second.status).toBe(200);
      expectCorsHeaders(second, ALLOWED_B);
    });
  });

  it('keeps CORS headers on 401, 400, 413, 415, 404, 405 and 503 JSON errors', async () => {
    await withCorsApp(async (app) => {
      const unauthorized = await fetch(`${app.baseUrl}/me`, { headers: { Origin: ALLOWED_A } });
      expect(unauthorized.status).toBe(401);
      expect(unauthorized.headers.get('www-authenticate')).toBe('Bearer');
      expectCorsHeaders(unauthorized, ALLOWED_A);
      expect(await readJson(unauthorized)).toEqual({ error: 'unauthorized' });

      const badRequest = await fetch(`${app.baseUrl}/auth/android/guest`, {
        method: 'POST',
        headers: { Origin: ALLOWED_A, ...JSON_HEADERS },
        body: JSON.stringify({ unexpected: true }),
      });
      expect(badRequest.status).toBe(400);
      expectCorsHeaders(badRequest, ALLOWED_A);
      expect(await readJson(badRequest)).toEqual({ error: 'bad_request' });

      const invalidJson = await fetch(`${app.baseUrl}/auth/android/guest`, {
        method: 'POST',
        headers: { Origin: ALLOWED_B, ...JSON_HEADERS },
        body: '{"broken":',
      });
      expect(invalidJson.status).toBe(400);
      expectCorsHeaders(invalidJson, ALLOWED_B);
      expect(await readJson(invalidJson)).toEqual({ error: 'invalid_json' });

      if (app.guestToken === null) throw new Error('missing guest token');
      const wrongType = await fetch(`${app.baseUrl}/matches/tickets`, {
        method: 'POST',
        headers: {
          Origin: ALLOWED_A,
          Authorization: `Bearer ${app.guestToken}`,
          'Content-Type': 'text/plain',
        },
        body: JSON.stringify(DUEL_BODY),
      });
      expect(wrongType.status).toBe(415);
      expectCorsHeaders(wrongType, ALLOWED_A);
      expect(await readJson(wrongType)).toEqual({ error: 'unsupported_media_type' });

      const tooLarge = await fetch(`${app.baseUrl}/matches/tickets`, {
        method: 'POST',
        headers: {
          Origin: ALLOWED_A,
          Authorization: `Bearer ${app.guestToken}`,
          ...JSON_HEADERS,
        },
        body: JSON.stringify({ ...DUEL_BODY, pad: 'x'.repeat(20_000) }),
      });
      expect(tooLarge.status).toBe(413);
      expectCorsHeaders(tooLarge, ALLOWED_A);
      expect(await readJson(tooLarge)).toEqual({ error: 'payload_too_large' });

      const notFound = await fetch(`${app.baseUrl}/missing`, { headers: { Origin: ALLOWED_A } });
      expect(notFound.status).toBe(404);
      expectCorsHeaders(notFound, ALLOWED_A);
      expect(await readJson(notFound)).toEqual({ error: 'not_found' });

      const wrongMethod = await fetch(`${app.baseUrl}/auth/vk`, {
        method: 'GET',
        headers: { Origin: ALLOWED_A },
      });
      expect(wrongMethod.status).toBe(405);
      expect(wrongMethod.headers.get('allow')).toBe('POST');
      expectCorsHeaders(wrongMethod, ALLOWED_A);
      expect(await readJson(wrongMethod)).toEqual({ error: 'method_not_allowed' });
    });

    await withCorsApp(
      async (app) => {
        const unavailable = await fetch(`${app.baseUrl}/me`, { headers: { Origin: ALLOWED_B } });
        expect(unavailable.status).toBe(503);
        expectCorsHeaders(unavailable, ALLOWED_B);
        expect(await readJson(unavailable)).toEqual({ error: 'auth_unavailable' });
      },
      { withAuth: false },
    );

    await withCorsApp(
      async (app) => {
        const ticketsUnavailable = await fetch(`${app.baseUrl}/matches/tickets`, {
          method: 'POST',
          headers: { Origin: ALLOWED_A, ...JSON_HEADERS },
          body: JSON.stringify(DUEL_BODY),
        });
        expect(ticketsUnavailable.status).toBe(503);
        expectCorsHeaders(ticketsUnavailable, ALLOWED_A);
        expect(await readJson(ticketsUnavailable)).toEqual({ error: 'tickets_unavailable' });
      },
      { withTickets: false },
    );
  });

  it('does not add ACAO/CORS grants for a disallowed Origin, but still processes actual requests', async () => {
    await withCorsApp(async (app) => {
      if (app.guestToken === null) throw new Error('missing guest token');
      const me = await fetch(`${app.baseUrl}/me`, {
        headers: { Origin: DENIED, Authorization: `Bearer ${app.guestToken}` },
      });
      expect(me.status).toBe(200);
      expectNoCorsGrant(me);
      expect(me.headers.get('vary')).toBe('Origin');
      expect(await readJson(me)).toMatchObject({ rating: 1000 });

      const guest = await fetch(`${app.baseUrl}/auth/android/guest`, {
        method: 'POST',
        headers: { Origin: DENIED },
      });
      expect(guest.status).toBe(201);
      expectNoCorsGrant(guest);
      const health = await fetch(`${app.baseUrl}/healthz`, { headers: { Origin: DENIED } });
      expect(health.status).toBe(200);
      expectNoCorsGrant(health);
    });
  });

  it('leaves requests without Origin working as before and never emits wildcard ACAO', async () => {
    await withCorsApp(async (app) => {
      if (app.guestToken === null) throw new Error('missing guest token');
      const health = await fetch(`${app.baseUrl}/healthz`);
      expect(health.status).toBe(200);
      expect(health.headers.get('access-control-allow-origin')).toBeNull();
      expect(await readJson(health)).toEqual({ status: 'ok' });

      const me = await fetch(`${app.baseUrl}/me`, {
        headers: { Authorization: `Bearer ${app.guestToken}` },
      });
      expect(me.status).toBe(200);
      expect(me.headers.get('access-control-allow-origin')).toBeNull();
      expect(await readJson(me)).toMatchObject({ rating: 1000 });

      const guest = await fetch(`${app.baseUrl}/auth/android/guest`, { method: 'POST' });
      expect(guest.status).toBe(201);
      expect(guest.headers.get('access-control-allow-origin')).toBeNull();
    });
  });
});

describe('HTTP CORS: OPTIONS preflight', () => {
  it.each([
    '/auth/vk',
    '/auth/android/guest',
    '/auth/android/recover',
    '/auth/logout',
    '/me',
    '/matches/tickets',
  ])('answers allowed preflight for %s with 204, empty body and no auth requirement', async (path) => {
    await withCorsApp(async (app) => {
      const response = await fetch(`${app.baseUrl}${path}`, {
        method: 'OPTIONS',
        headers: {
          Origin: ALLOWED_A,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization,content-type',
        },
      });

      expect(response.status).toBe(204);
      expectCorsHeaders(response, ALLOWED_A);
      expect(await response.text()).toBe('');
    });
  });

  it('rejects preflight from a disallowed Origin with 403 JSON and no CORS grant', async () => {
    await withCorsApp(async (app) => {
      const response = await fetch(`${app.baseUrl}/auth/vk`, {
        method: 'OPTIONS',
        headers: {
          Origin: DENIED,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type',
        },
      });

      expect(response.status).toBe(403);
      expectNoCorsGrant(response);
      expect(response.headers.get('vary')).toBe('Origin');
      expect(await readJson(response)).toEqual({ error: 'origin_not_allowed' });
    });
  });

  it('keeps legacy no-Origin OPTIONS as 405 and disables CORS when the allowlist is empty', async () => {
    await withCorsApp(async (app) => {
      const noOrigin = await fetch(`${app.baseUrl}/auth/vk`, { method: 'OPTIONS' });
      expect(noOrigin.status).toBe(405);
      expect(noOrigin.headers.get('allow')).toBe('POST');
      expect(noOrigin.headers.get('access-control-allow-origin')).toBeNull();
    });

    await withCorsApp(
      async (app) => {
        const preflight = await fetch(`${app.baseUrl}/auth/vk`, {
          method: 'OPTIONS',
          headers: { Origin: ALLOWED_A, 'Access-Control-Request-Method': 'POST' },
        });
        expect(preflight.status).toBe(405);
        expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
        expect(preflight.headers.get('vary')).toBeNull();

        const actual = await fetch(`${app.baseUrl}/healthz`, { headers: { Origin: ALLOWED_A } });
        expect(actual.status).toBe(200);
        expect(actual.headers.get('access-control-allow-origin')).toBeNull();
        expect(actual.headers.get('vary')).toBeNull();
      },
      { corsAllowedOrigins: [] },
    );
  });
});
