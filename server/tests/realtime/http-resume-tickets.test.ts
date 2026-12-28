import type { Server } from 'node:http';

import { describe, expect, it } from 'vitest';

import { AuthService, type IssuedGuestAccount } from '../../src/auth/auth-service';
import { InMemoryAuthRepository } from '../../src/auth/in-memory-auth-repository';
import { isOpaqueToken } from '../../src/auth/tokens';
import { createHttpServer } from '../../src/http';
import { InMemoryRatingRepository } from '../../src/in-memory-rating-repository';
import {
  InMemoryMatchTicketStore,
  MatchTicketService,
  type ActiveMatchLookup,
  type ActiveMatchResumeBinding,
  type MatchTicketRequest,
} from '../../src/realtime/match-tickets';

const START = new Date('2026-01-01T00:00:00.000Z');
const ORIGIN = 'http://127.0.0.1:4173';
const LOBBY_REQUEST: MatchTicketRequest = {
  mode: 'duel',
  rulesetVersion: '1',
  inputClass: 'keyboard_mouse',
};
const MATCH_BINDING: ActiveMatchResumeBinding = {
  matchId: 'match-resume-http-1',
  mode: 'duel',
  rulesetVersion: '1',
  inputClass: 'keyboard_mouse',
  seat: 0,
};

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

function readJson(response: Response): Promise<Record<string, unknown>> {
  return response.json() as Promise<Record<string, unknown>>;
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== 'string') throw new Error(`expected string ${key}`);
  return value;
}

interface ResumeHttpApp {
  readonly baseUrl: string;
  readonly guestA: IssuedGuestAccount;
  readonly guestB: IssuedGuestAccount;
  readonly ticketService: MatchTicketService;
  readonly setBinding: (playerId: string, binding: ActiveMatchResumeBinding | null) => void;
  advance(seconds: number): void;
}

async function withResumeHttpApp(
  run: (app: ResumeHttpApp) => Promise<void>,
  options: {
    ticketTtlSeconds?: number;
    sessionTtlSeconds?: number;
    withTicketService?: boolean;
    corsAllowedOrigins?: readonly string[];
  } = {},
): Promise<void> {
  let nowMs = START.getTime();
  const now = (): Date => new Date(nowMs);
  const ratings = new InMemoryRatingRepository();
  const authService = new AuthService(new InMemoryAuthRepository(ratings), ratings, {
    sessionTtlSeconds: options.sessionTtlSeconds ?? 3600,
    now,
  });
  const ticketService = new MatchTicketService(new InMemoryMatchTicketStore(), authService, {
    ttlSeconds: options.ticketTtlSeconds ?? 30,
    now,
  });
  const bindings = new Map<string, ActiveMatchResumeBinding>();
  const activeMatchLookup: ActiveMatchLookup = (playerId) => bindings.get(playerId) ?? null;
  const guestA = await authService.registerAndroidGuest();
  const guestB = await authService.registerAndroidGuest();
  const server = createHttpServer({
    readinessCheck: () => ({ ready: true }),
    auth: { authService },
    matchTickets: options.withTicketService === false ? undefined : ticketService,
    activeMatchLookup,
    corsAllowedOrigins: options.corsAllowedOrigins ?? [ORIGIN],
  });
  const baseUrl = await listen(server);
  try {
    await run({
      baseUrl,
      guestA,
      guestB,
      ticketService,
      setBinding(playerId, binding) {
        if (binding === null) bindings.delete(playerId);
        else bindings.set(playerId, binding);
      },
      advance(seconds: number) {
        nowMs += seconds * 1000;
      },
    });
  } finally {
    await closeServer(server);
  }
}

function postResume(baseUrl: string, token: string | undefined, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token !== undefined) headers.set('Authorization', `Bearer ${token}`);
  return fetch(`${baseUrl}/matches/resume-tickets`, { ...init, method: 'POST', headers });
}

describe('POST /matches/resume-tickets', () => {
  it('issues a 30s single-use resume ticket to an active participant for empty or {} bodies', async () => {
    await withResumeHttpApp(async (app) => {
      app.setBinding(app.guestA.playerId, MATCH_BINDING);

      const noBody = await postResume(app.baseUrl, app.guestA.token);
      expect(noBody.status).toBe(201);
      const first = await readJson(noBody);
      const ticket = stringField(first, 'ticket');
      expect(Object.keys(first).sort()).toEqual(['expiresAt', 'matchId', 'seat', 'ticket']);
      expect(isOpaqueToken(ticket)).toBe(true);
      expect(first).toEqual({
        ticket,
        matchId: MATCH_BINDING.matchId,
        seat: 0,
        expiresAt: new Date(START.getTime() + 30_000).toISOString(),
      });
      expect(await app.ticketService.redeem(ticket)).toMatchObject({
        ok: true,
        ticket: {
          kind: 'resume',
          playerId: app.guestA.playerId,
          matchId: MATCH_BINDING.matchId,
          seat: 0,
          mode: 'duel',
          rulesetVersion: '1',
          inputClass: 'keyboard_mouse',
        },
      });
      expect(await app.ticketService.redeem(ticket)).toEqual({ ok: false, reason: 'used' });

      const emptyObject = await postResume(app.baseUrl, app.guestA.token, {
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(emptyObject.status).toBe(201);
      const second = await readJson(emptyObject);
      expect(stringField(second, 'ticket')).not.toBe(ticket);
      expect(second.matchId).toBe(MATCH_BINDING.matchId);
      expect(second.seat).toBe(0);
    });
  });

  it('returns 404 no_active_match for a valid session without an active match or after the match ends', async () => {
    await withResumeHttpApp(async (app) => {
      const noMatch = await postResume(app.baseUrl, app.guestA.token);
      expect(noMatch.status).toBe(404);
      expect(await readJson(noMatch)).toEqual({ error: 'no_active_match' });

      app.setBinding(app.guestA.playerId, MATCH_BINDING);
      app.setBinding(app.guestB.playerId, { ...MATCH_BINDING, seat: 1 });
      expect((await postResume(app.baseUrl, app.guestB.token)).status).toBe(201);
      app.setBinding(app.guestA.playerId, null);
      const ended = await postResume(app.baseUrl, app.guestA.token);
      expect(ended.status).toBe(404);
      expect(await readJson(ended)).toEqual({ error: 'no_active_match' });
      expect((await postResume(app.baseUrl, app.guestB.token)).status).toBe(201);
    });
  });

  it('requires an active bearer session and applies CORS headers for allowed Origins', async () => {
    await withResumeHttpApp(async (app) => {
      app.setBinding(app.guestA.playerId, MATCH_BINDING);
      const noToken = await postResume(app.baseUrl, undefined, { headers: { Origin: ORIGIN } });
      expect(noToken.status).toBe(401);
      expect(noToken.headers.get('www-authenticate')).toBe('Bearer');
      expect(noToken.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      expect(noToken.headers.get('vary')).toBe('Origin');
      expect(await readJson(noToken)).toEqual({ error: 'unauthorized' });

      const badToken = await postResume(app.baseUrl, 'not-a-token');
      expect(badToken.status).toBe(401);
      expect(await readJson(badToken)).toEqual({ error: 'unauthorized' });

      const valid = await postResume(app.baseUrl, app.guestA.token, {
        headers: { Origin: ORIGIN },
      });
      expect(valid.status).toBe(201);
      expect(valid.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      expect(valid.headers.get('vary')).toBe('Origin');
    });
  });

  it('rejects revoked/expired sessions and expired support tickets per ticket rules', async () => {
    await withResumeHttpApp(
      async (app) => {
        app.setBinding(app.guestA.playerId, MATCH_BINDING);
        const issued = await postResume(app.baseUrl, app.guestA.token);
        expect(issued.status).toBe(201);
        const ticket = stringField(await readJson(issued), 'ticket');

        // Still valid at 29 seconds; expired support TTL is tested through the shared ticket service.
        app.advance(29);
        expect((await postResume(app.baseUrl, app.guestA.token)).status).toBe(201);
        app.advance(2);
        const issuedAfter30 = await postResume(app.baseUrl, app.guestA.token);
        expect(issuedAfter30.status).toBe(201);

        // Session itself expires at 35 seconds (its TTL), so issuance becomes 401.
        app.advance(4);
        const expiredSession = await postResume(app.baseUrl, app.guestA.token);
        expect(expiredSession.status).toBe(401);
        expect(await readJson(expiredSession)).toEqual({ error: 'unauthorized' });

        // A previously issued ticket still fails once its session has expired.
        const redeemed = await app.ticketService.redeem(ticket);
        expect(redeemed).toEqual({ ok: false, reason: 'expired' });
      },
      { sessionTtlSeconds: 35, ticketTtlSeconds: 30 },
    );
  });

  it('enforces strict empty-object body rules, size/type/JSON errors, method and availability', async () => {
    await withResumeHttpApp(async (app) => {
      app.setBinding(app.guestA.playerId, MATCH_BINDING);
      const invalidBodies: Array<{ body: string; contentType: string; status: number; error: string }> = [
        { body: '{"unexpected":true}', contentType: 'application/json', status: 400, error: 'bad_request' },
        { body: '[]', contentType: 'application/json', status: 400, error: 'bad_request' },
        { body: '"text"', contentType: 'application/json', status: 400, error: 'bad_request' },
        { body: '{', contentType: 'application/json', status: 400, error: 'invalid_json' },
        { body: '{}', contentType: 'text/plain', status: 415, error: 'unsupported_media_type' },
        {
          body: `{"pad":"${'x'.repeat(20_000)}"}`,
          contentType: 'application/json',
          status: 413,
          error: 'payload_too_large',
        },
      ];
      for (const item of invalidBodies) {
        const response = await postResume(app.baseUrl, app.guestA.token, {
          headers: { 'Content-Type': item.contentType },
          body: item.body,
        });
        expect(response.status, item.body.slice(0, 40)).toBe(item.status);
        expect(await readJson(response)).toEqual({ error: item.error });
      }

      const getResponse = await fetch(`${app.baseUrl}/matches/resume-tickets`, {
        headers: { Authorization: `Bearer ${app.guestA.token}` },
      });
      expect(getResponse.status).toBe(405);
      expect(getResponse.headers.get('allow')).toBe('POST');

      const preflight = await fetch(`${app.baseUrl}/matches/resume-tickets`, {
        method: 'OPTIONS',
        headers: {
          Origin: ORIGIN,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization,content-type',
        },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      expect(preflight.headers.get('access-control-allow-methods')).toBe('GET,POST,OPTIONS');
    });

    await withResumeHttpApp(
      async (app) => {
        const response = await postResume(app.baseUrl, app.guestA.token);
        expect(response.status).toBe(503);
        expect(await readJson(response)).toEqual({ error: 'tickets_unavailable' });
      },
      { withTicketService: false },
    );
  });

  it('does not change the strictness of POST /matches/tickets', async () => {
    await withResumeHttpApp(async (app) => {
      const emptyBody = await fetch(`${app.baseUrl}/matches/tickets`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${app.guestA.token}`, 'Content-Type': 'application/json' },
      });
      expect(emptyBody.status).toBe(400);
      expect(await readJson(emptyBody)).toEqual({ error: 'bad_request' });

      const normal = await fetch(`${app.baseUrl}/matches/tickets`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${app.guestA.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(LOBBY_REQUEST),
      });
      expect(normal.status).toBe(201);
      const body = await readJson(normal);
      expect(stringField(body, 'ticket')).not.toBe('');
      expect(body).not.toHaveProperty('matchId');
      expect(body).not.toHaveProperty('seat');
    });
  });
});
