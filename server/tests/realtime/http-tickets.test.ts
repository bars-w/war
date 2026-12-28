import type { Server } from 'node:http';

import { describe, expect, it } from 'vitest';

import { AuthService } from '../../src/auth/auth-service';
import { InMemoryAuthRepository } from '../../src/auth/in-memory-auth-repository';
import { generateOpaqueToken, isOpaqueToken } from '../../src/auth/tokens';
import { createHttpServer } from '../../src/http';
import { InMemoryRatingRepository } from '../../src/in-memory-rating-repository';
import {
  InMemoryMatchTicketStore,
  MatchTicketService,
  type MatchTicketRequest,
} from '../../src/realtime/match-tickets';

const START = new Date('2026-01-01T00:00:00.000Z');
const VALID_BODY: MatchTicketRequest = {
  mode: 'duel',
  rulesetVersion: '1',
  inputClass: 'keyboard_mouse',
};

type JsonObject = Record<string, unknown>;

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

function asRecord(value: unknown): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('expected a JSON object');
  }
  return value as JsonObject;
}

function stringField(record: JsonObject, key: string): string {
  const value = record[key];
  if (typeof value !== 'string') throw new Error(`expected string field ${key}`);
  return value;
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

function postTicket(baseUrl: string, token: string | undefined, payload: unknown): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token !== undefined) headers.Authorization = `Bearer ${token}`;
  return fetch(`${baseUrl}/matches/tickets`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

interface TicketApp {
  readonly baseUrl: string;
  readonly guestToken: string;
  readonly playerId: string;
  readonly authService: AuthService;
  readonly ticketService: MatchTicketService;
  advance(seconds: number): void;
}

async function withTicketApp(
  run: (app: TicketApp) => Promise<void>,
  options: { sessionTtlSeconds?: number; ticketTtlSeconds?: number; withTicketService?: boolean } = {},
): Promise<void> {
  let nowMs = START.getTime();
  const ratings = new InMemoryRatingRepository();
  const authRepo = new InMemoryAuthRepository(ratings);
  const authService = new AuthService(authRepo, ratings, {
    sessionTtlSeconds: options.sessionTtlSeconds ?? 3600,
    now: () => new Date(nowMs),
  });
  const ticketService = new MatchTicketService(new InMemoryMatchTicketStore(), authService, {
    ttlSeconds: options.ticketTtlSeconds ?? 30,
    now: () => new Date(nowMs),
  });
  const guest = await authService.registerAndroidGuest();
  const server = createHttpServer({
    readinessCheck: () => ({ ready: true }),
    auth: { authService },
    matchTickets: options.withTicketService === false ? undefined : ticketService,
  });
  const baseUrl = await listen(server);
  try {
    await run({
      baseUrl,
      guestToken: guest.token,
      playerId: guest.playerId,
      authService,
      ticketService,
      advance(seconds: number) {
        nowMs += seconds * 1000;
      },
    });
  } finally {
    await closeServer(server);
  }
}

describe('POST /matches/tickets', () => {
  it('issues a short-lived single-use opaque ticket for an authenticated session', async () => {
    await withTicketApp(async (app) => {
      const response = await postTicket(app.baseUrl, app.guestToken, VALID_BODY);

      expect(response.status).toBe(201);
      expect(response.headers.get('cache-control')).toBe('no-store');
      const body = asRecord(await readJson(response));
      const ticket = stringField(body, 'ticket');
      expect(isOpaqueToken(ticket)).toBe(true);
      expect(body).toEqual({
        ticket,
        mode: 'duel',
        rulesetVersion: '1',
        inputClass: 'keyboard_mouse',
        expiresAt: new Date(START.getTime() + 30 * 1000).toISOString(),
      });
      expect(JSON.stringify(body)).not.toContain(app.guestToken);
      expect(await app.ticketService.redeem(ticket)).toMatchObject({
        ok: true,
        ticket: {
          playerId: app.playerId,
          mode: 'duel',
          rulesetVersion: '1',
          inputClass: 'keyboard_mouse',
        },
      });
      expect(await app.ticketService.redeem(ticket)).toEqual({ ok: false, reason: 'used' });
    });
  });

  it.each([
    ['duel', 'touch'],
    ['siege', 'keyboard_mouse'],
    ['siege', 'touch'],
  ] as const)('accepts %s/%s and issues independent tickets', async (mode, inputClass) => {
    await withTicketApp(async (app) => {
      const first = await postTicket(app.baseUrl, app.guestToken, {
        mode,
        rulesetVersion: '1',
        inputClass,
      });
      const second = await postTicket(app.baseUrl, app.guestToken, {
        mode,
        rulesetVersion: '1',
        inputClass,
      });

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      const firstBody = asRecord(await readJson(first));
      const secondBody = asRecord(await readJson(second));
      expect(firstBody).toMatchObject({ mode, rulesetVersion: '1', inputClass });
      expect(secondBody).toMatchObject({ mode, rulesetVersion: '1', inputClass });
      expect(stringField(firstBody, 'ticket')).not.toBe(stringField(secondBody, 'ticket'));
    });
  });

  it('rejects missing, malformed and unknown bearer tokens with 401', async () => {
    await withTicketApp(async (app) => {
      const cases: Array<[string | undefined, string | undefined]> = [
        [undefined, undefined],
        ['Basic abc', undefined],
        ['Bearer short', undefined],
        [`Bearer ${generateOpaqueToken()}`, undefined],
      ];
      for (const [authorization] of cases) {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authorization !== undefined) headers.Authorization = authorization;
        const response = await fetch(`${app.baseUrl}/matches/tickets`, {
          method: 'POST',
          headers,
          body: JSON.stringify(VALID_BODY),
        });
        expect(response.status).toBe(401);
        expect(response.headers.get('www-authenticate')).toBe('Bearer');
        expect(await readJson(response)).toEqual({ error: 'unauthorized' });
      }
    });
  });

  it('stops issuing tickets after logout or session expiry', async () => {
    await withTicketApp(
      async (app) => {
        const beforeLogout = await postTicket(app.baseUrl, app.guestToken, VALID_BODY);
        expect(beforeLogout.status).toBe(201);
        expect(await app.authService.revokeSession(app.guestToken)).toBe(true);

        const afterLogout = await postTicket(app.baseUrl, app.guestToken, VALID_BODY);
        expect(afterLogout.status).toBe(401);
        expect(await readJson(afterLogout)).toEqual({ error: 'unauthorized' });

        app.advance(100);
        const expired = await postTicket(app.baseUrl, app.guestToken, VALID_BODY);
        expect(expired.status).toBe(401);
      },
      { sessionTtlSeconds: 100 },
    );

    await withTicketApp(
      async (app) => {
        app.advance(100);
        const expired = await postTicket(app.baseUrl, app.guestToken, VALID_BODY);
        expect(expired.status).toBe(401);
      },
      { sessionTtlSeconds: 100 },
    );
  });

  it('validates the exact body shape and rejects malformed requests before issuing', async () => {
    await withTicketApp(async (app) => {
      const invalidPayloads: unknown[] = [
        null,
        [],
        'duel',
        42,
        {},
        { ...VALID_BODY, extra: true },
        { mode: 'duel', rulesetVersion: '1' },
        { mode: 'duel', rulesetVersion: '1', inputClass: 'gamepad' },
        { mode: 'solo', rulesetVersion: '1', inputClass: 'touch' },
        { mode: 'duel', rulesetVersion: '2', inputClass: 'touch' },
        { mode: 'duel', rulesetVersion: 1, inputClass: 'touch' },
        JSON.parse('{"mode":"duel","rulesetVersion":"1","inputClass":"touch","__proto__":"x"}') as unknown,
      ];
      for (const payload of invalidPayloads) {
        const response = await postTicket(app.baseUrl, app.guestToken, payload);
        expect(response.status, JSON.stringify(payload)).toBe(400);
        expect(await readJson(response)).toEqual({ error: 'bad_request' });
      }

      const emptyBody = await fetch(`${app.baseUrl}/matches/tickets`, {
        method: 'POST',
        headers: bearer(app.guestToken),
      });
      expect(emptyBody.status).toBe(400);
      expect(await readJson(emptyBody)).toEqual({ error: 'bad_request' });

      const invalidJson = await fetch(`${app.baseUrl}/matches/tickets`, {
        method: 'POST',
        headers: bearer(app.guestToken),
        body: '{"mode":',
      });
      expect(invalidJson.status).toBe(400);
      expect(await readJson(invalidJson)).toEqual({ error: 'invalid_json' });

      const wrongType = await fetch(`${app.baseUrl}/matches/tickets`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${app.guestToken}`, 'Content-Type': 'text/plain' },
        body: JSON.stringify(VALID_BODY),
      });
      expect(wrongType.status).toBe(415);
      expect(await readJson(wrongType)).toEqual({ error: 'unsupported_media_type' });

      const tooLarge = await fetch(`${app.baseUrl}/matches/tickets`, {
        method: 'POST',
        headers: bearer(app.guestToken),
        body: JSON.stringify({ ...VALID_BODY, pad: 'x'.repeat(20_000) }),
      });
      expect(tooLarge.status).toBe(413);
      expect(await readJson(tooLarge)).toEqual({ error: 'payload_too_large' });

      const valid = await postTicket(app.baseUrl, app.guestToken, VALID_BODY);
      expect(valid.status).toBe(201);
    });
  });

  it('answers 405 for non-POST methods and 503 when ticket storage is not wired', async () => {
    await withTicketApp(async (app) => {
      const response = await fetch(`${app.baseUrl}/matches/tickets`);
      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe('POST');
      expect(await readJson(response)).toEqual({ error: 'method_not_allowed' });
    });

    await withTicketApp(
      async (app) => {
        const response = await postTicket(app.baseUrl, app.guestToken, VALID_BODY);
        expect(response.status).toBe(503);
        expect(await readJson(response)).toEqual({ error: 'tickets_unavailable' });
      },
      { withTicketService: false },
    );

    const noAuthServer = createHttpServer({ readinessCheck: () => ({ ready: true }) });
    const baseUrl = await listen(noAuthServer);
    try {
      const response = await fetch(`${baseUrl}/matches/tickets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(VALID_BODY),
      });
      expect(response.status).toBe(503);
      expect(await readJson(response)).toEqual({ error: 'auth_unavailable' });
    } finally {
      await closeServer(noAuthServer);
    }
  });
});
