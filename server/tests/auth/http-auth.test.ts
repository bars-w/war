import { createHmac } from 'node:crypto';
import { request as httpRequest, type Server } from 'node:http';

import { describe, expect, it } from 'vitest';

import { AuthService } from '../../src/auth/auth-service';
import { InMemoryAuthRepository } from '../../src/auth/in-memory-auth-repository';
import { generateOpaqueToken, isOpaqueToken } from '../../src/auth/tokens';
import { createHttpServer, type HttpAuthDependencies } from '../../src/http';
import { startServer } from '../../src/main';
import { InMemoryRatingRepository } from '../../src/in-memory-rating-repository';

const OFFICIAL_QUERY =
  'vk_user_id=494075&vk_app_id=6736218&vk_is_app_user=1&vk_are_notifications_enabled=1&vk_language=ru&vk_access_token_settings=&vk_platform=android&sign=htQFduJpLxz7ribXRZpDFUH-XEUhC9rBPTJkjUFEkRA';
const OFFICIAL_SECRET = 'wvl68m4dR1UpLrVRli';
const OFFICIAL_APP_ID = 6736218;
const START = new Date('2026-01-01T00:00:00.000Z');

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

function jsonPost(baseUrl: string, path: string, payload: unknown): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

interface TestApp {
  readonly baseUrl: string;
  readonly ratings: InMemoryRatingRepository;
  advance(seconds: number): void;
}

async function withTestApp(
  run: (app: TestApp) => Promise<void>,
  options: { ttlSeconds?: number; vk?: Partial<NonNullable<HttpAuthDependencies['vk']>> | null } = {},
): Promise<void> {
  let nowMs = START.getTime();
  const ratings = new InMemoryRatingRepository();
  const authRepo = new InMemoryAuthRepository(ratings);
  const service = new AuthService(authRepo, ratings, {
    sessionTtlSeconds: options.ttlSeconds ?? 3600,
    now: () => new Date(nowMs),
  });
  const httpAuth: HttpAuthDependencies = {
    authService: service,
    vk:
      options.vk === null
        ? undefined
        : {
            appId: OFFICIAL_APP_ID,
            appSecret: OFFICIAL_SECRET,
            maxAgeSeconds: null,
            ...options.vk,
          },
  };
  const server = createHttpServer({
    readinessCheck: () => ({ ready: true }),
    auth: httpAuth,
  });
  const baseUrl = await listen(server);
  try {
    await run({
      baseUrl,
      ratings,
      advance(seconds: number) {
        nowMs += seconds * 1000;
      },
    });
  } finally {
    await closeServer(server);
  }
}

async function registerGuest(
  baseUrl: string,
): Promise<{ token: string; recoveryCode: string; playerId: string }> {
  const response = await fetch(`${baseUrl}/auth/android/guest`, { method: 'POST' });
  expect(response.status).toBe(201);
  const body = asRecord(await readJson(response));
  return {
    token: stringField(body, 'token'),
    recoveryCode: stringField(body, 'recoveryCode'),
    playerId: stringField(body, 'playerId'),
  };
}

function signVkParams(params: Readonly<Record<string, string>>, secret = OFFICIAL_SECRET): string {
  const canonical = Object.keys(params)
    .filter((key) => key.startsWith('vk_'))
    .sort()
    .map((key) => `${key}=${encodeURIComponent(params[key] ?? '')}`)
    .join('&');
  const signature = createHmac('sha256', secret).update(canonical, 'utf8').digest('base64url');
  return `${Object.entries(params)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&')}&sign=${signature}`;
}

describe('HTTP auth: availability and /me bearer contract', () => {
  it('serves auth routes as 503 auth_unavailable when no auth stack is wired', async () => {
    const server = createHttpServer({ readinessCheck: () => ({ ready: true }) });
    const baseUrl = await listen(server);
    try {
      for (const [method, path] of [
        ['GET', '/me'],
        ['POST', '/auth/vk'],
        ['POST', '/auth/android/guest'],
        ['POST', '/auth/android/recover'],
        ['POST', '/auth/logout'],
      ] as const) {
        const response = await fetch(`${baseUrl}${path}`, { method });
        expect(response.status, `${method} ${path}`).toBe(503);
        expect(await readJson(response)).toEqual({ error: 'auth_unavailable' });
      }
    } finally {
      await closeServer(server);
    }
  });

  it('answers /me 401 without leaking details for missing, malformed and unknown bearer tokens', async () => {
    await withTestApp(async (app) => {
      for (const headers of [
        {},
        { Authorization: 'Basic abc' },
        { Authorization: 'Bearer short' },
        { Authorization: `Bearer ${generateOpaqueToken()}` },
        { Authorization: `Bearer ${generateOpaqueToken()} ` },
      ]) {
        const response = await fetch(`${app.baseUrl}/me`, { headers });
        expect(response.status).toBe(401);
        expect(response.headers.get('www-authenticate')).toBe('Bearer');
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(await readJson(response)).toEqual({ error: 'unauthorized' });
      }
    });
  });

  it('returns only internal playerId and current rating from /me for an active session', async () => {
    await withTestApp(async (app) => {
      const guest = await registerGuest(app.baseUrl);

      const response = await fetch(`${app.baseUrl}/me`, { headers: bearer(guest.token) });

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await readJson(response)).toEqual({ playerId: guest.playerId, rating: 1000 });
    });
  });

  it('returns 503 auth_unavailable for /me and guest registration from startServer without DATABASE_URL', async () => {
    const started = await startServer({ HOST: '127.0.0.1', PORT: '0' });
    try {
      const baseUrl = `http://127.0.0.1:${started.port}`;
      const me = await fetch(`${baseUrl}/me`, { headers: bearer(generateOpaqueToken()) });
      expect(me.status).toBe(503);
      expect(await readJson(me)).toEqual({ error: 'auth_unavailable' });

      const guest = await fetch(`${baseUrl}/auth/android/guest`, { method: 'POST' });
      expect(guest.status).toBe(503);
      expect(await readJson(guest)).toEqual({ error: 'auth_unavailable' });
    } finally {
      await started.close();
    }
  });
});

describe('HTTP auth: POST /auth/vk', () => {
  it('exchanges the official VK sample for an opaque session and reuses the internal account', async () => {
    await withTestApp(async (app) => {
      const firstResponse = await jsonPost(app.baseUrl, '/auth/vk', { launchParams: OFFICIAL_QUERY });
      expect(firstResponse.status).toBe(200);
      expect(firstResponse.headers.get('cache-control')).toBe('no-store');
      const first = asRecord(await readJson(firstResponse));
      const firstToken = stringField(first, 'token');
      expect(isOpaqueToken(firstToken)).toBe(true);
      expect(first.playerId).toBe('vk-494075');
      expect(first.expiresAt).toBe(new Date(START.getTime() + 3600 * 1000).toISOString());
      expect(first).not.toHaveProperty('vk_user_id');

      const me = await fetch(`${app.baseUrl}/me`, { headers: bearer(firstToken) });
      expect(me.status).toBe(200);
      expect(await readJson(me)).toEqual({ playerId: 'vk-494075', rating: 1000 });

      const secondResponse = await jsonPost(app.baseUrl, '/auth/vk', {
        launchParams: `?${OFFICIAL_QUERY}`,
      });
      expect(secondResponse.status).toBe(200);
      const second = asRecord(await readJson(secondResponse));
      expect(second.playerId).toBe('vk-494075');
      expect(stringField(second, 'token')).not.toBe(firstToken);
      expect(await app.ratings.getPlayer('vk-494075')).toEqual({ rating: 1000, matchesPlayed: 0 });
    });
  });

  it('accepts launch params supplied as a string-valued JSON object', async () => {
    await withTestApp(async (app) => {
      const response = await jsonPost(app.baseUrl, '/auth/vk', {
        launchParams: {
          vk_user_id: '494075',
          vk_app_id: '6736218',
          vk_is_app_user: '1',
          vk_are_notifications_enabled: '1',
          vk_language: 'ru',
          vk_access_token_settings: '',
          vk_platform: 'android',
          sign: 'htQFduJpLxz7ribXRZpDFUH-XEUhC9rBPTJkjUFEkRA',
        },
      });
      expect(response.status).toBe(200);
      expect(asRecord(await readJson(response)).playerId).toBe('vk-494075');
    });
  });

  it('rejects tampered params, wrong app id and expired params with a generic 401', async () => {
    await withTestApp(async (app) => {
      const tampered = OFFICIAL_QUERY.replace('vk_user_id=494075', 'vk_user_id=494076');
      const badSignature = await jsonPost(app.baseUrl, '/auth/vk', { launchParams: tampered });
      expect(badSignature.status).toBe(401);
      expect(await readJson(badSignature)).toEqual({ error: 'invalid_launch_params' });
      expect(await app.ratings.getPlayer('vk-494075')).toBeNull();
      expect(await app.ratings.getPlayer('vk-494076')).toBeNull();

      const wrongSecret = await jsonPost(app.baseUrl, '/auth/vk', {
        launchParams: signVkParams(
          {
            vk_user_id: '494075',
            vk_app_id: '6736218',
            vk_is_app_user: '1',
            vk_are_notifications_enabled: '1',
            vk_language: 'ru',
            vk_access_token_settings: '',
            vk_platform: 'android',
          },
          'wrong-secret',
        ),
      });
      expect(wrongSecret.status).toBe(401);
    });

    await withTestApp(
      async (app) => {
        const response = await jsonPost(app.baseUrl, '/auth/vk', { launchParams: OFFICIAL_QUERY });
        expect(response.status).toBe(401);
        expect(await readJson(response)).toEqual({ error: 'invalid_launch_params' });
      },
      { vk: { appId: 1 } },
    );

    await withTestApp(
      async (app) => {
        const expired = signVkParams({
          vk_user_id: '494075',
          vk_app_id: '6736218',
          vk_ts: '1700000000',
          vk_platform: 'android',
        });
        const expiredResponse = await jsonPost(app.baseUrl, '/auth/vk', { launchParams: expired });
        expect(expiredResponse.status).toBe(401);
        expect(await readJson(expiredResponse)).toEqual({ error: 'invalid_launch_params' });

        const noTimestamp = await jsonPost(app.baseUrl, '/auth/vk', { launchParams: OFFICIAL_QUERY });
        expect(noTimestamp.status).toBe(401);
        expect(await app.ratings.getPlayer('vk-494075')).toBeNull();

        const now = Math.floor(Date.now() / 1000);
        const fresh = signVkParams({
          vk_user_id: '494076',
          vk_app_id: '6736218',
          vk_ts: String(now),
          vk_platform: 'android',
        });
        const freshResponse = await jsonPost(app.baseUrl, '/auth/vk', { launchParams: fresh });
        expect(freshResponse.status).toBe(200);
        expect(asRecord(await readJson(freshResponse)).playerId).toBe('vk-494076');
        expect(await app.ratings.getPlayer('vk-494076')).toEqual({ rating: 1000, matchesPlayed: 0 });

        const future = signVkParams({
          vk_user_id: '494077',
          vk_app_id: '6736218',
          vk_ts: String(now + 3600),
          vk_platform: 'android',
        });
        const futureResponse = await jsonPost(app.baseUrl, '/auth/vk', { launchParams: future });
        expect(futureResponse.status).toBe(401);
        expect(await app.ratings.getPlayer('vk-494077')).toBeNull();
      },
      { vk: { maxAgeSeconds: 3600 } },
    );
  });

  it('returns 503 vk_auth_not_configured when VK credentials are absent', async () => {
    await withTestApp(
      async (app) => {
        const vk = await jsonPost(app.baseUrl, '/auth/vk', { launchParams: OFFICIAL_QUERY });
        expect(vk.status).toBe(503);
        expect(await readJson(vk)).toEqual({ error: 'vk_auth_not_configured' });

        const guest = await fetch(`${app.baseUrl}/auth/android/guest`, { method: 'POST' });
        expect(guest.status).toBe(201);
      },
      { vk: null },
    );
  });
});

describe('HTTP auth: Android guest, recovery and logout', () => {
  it('creates a guest with no body, returns credentials once and serves /me', async () => {
    await withTestApp(async (app) => {
      const response = await fetch(`${app.baseUrl}/auth/android/guest`, { method: 'POST' });

      expect(response.status).toBe(201);
      expect(response.headers.get('cache-control')).toBe('no-store');
      const body = asRecord(await readJson(response));
      const token = stringField(body, 'token');
      const recoveryCode = stringField(body, 'recoveryCode');
      const playerId = stringField(body, 'playerId');
      expect(playerId).toMatch(/^guest-[0-9a-f-]{36}$/);
      expect(isOpaqueToken(token)).toBe(true);
      expect(isOpaqueToken(recoveryCode)).toBe(true);
      expect(token).not.toBe(recoveryCode);
      expect(body.expiresAt).toBe(new Date(START.getTime() + 3600 * 1000).toISOString());

      const me = await fetch(`${app.baseUrl}/me`, { headers: bearer(token) });
      expect(me.status).toBe(200);
      expect(await readJson(me)).toEqual({ playerId, rating: 1000 });
    });
  });

  it('recovers a guest repeatedly into fresh sessions and logs out individual sessions', async () => {
    await withTestApp(async (app) => {
      const guest = await registerGuest(app.baseUrl);
      const firstRecoveryResponse = await jsonPost(app.baseUrl, '/auth/android/recover', {
        recoveryCode: guest.recoveryCode,
      });
      expect(firstRecoveryResponse.status).toBe(200);
      const firstRecovery = asRecord(await readJson(firstRecoveryResponse));
      const secondToken = stringField(firstRecovery, 'token');
      expect(firstRecovery.playerId).toBe(guest.playerId);
      expect(secondToken).not.toBe(guest.token);

      const secondRecoveryResponse = await jsonPost(app.baseUrl, '/auth/android/recover', {
        recoveryCode: guest.recoveryCode,
      });
      expect(secondRecoveryResponse.status).toBe(200);
      const thirdToken = stringField(asRecord(await readJson(secondRecoveryResponse)), 'token');
      expect(new Set([guest.token, secondToken, thirdToken]).size).toBe(3);

      const logout = await fetch(`${app.baseUrl}/auth/logout`, {
        method: 'POST',
        headers: bearer(guest.token),
      });
      expect(logout.status).toBe(204);
      expect(await logout.text()).toBe('');
      const loggedOutMe = await fetch(`${app.baseUrl}/me`, { headers: bearer(guest.token) });
      expect(loggedOutMe.status).toBe(401);
      expect((await fetch(`${app.baseUrl}/me`, { headers: bearer(secondToken) })).status).toBe(200);
      expect((await fetch(`${app.baseUrl}/me`, { headers: bearer(thirdToken) })).status).toBe(200);

      const secondLogout = await fetch(`${app.baseUrl}/auth/logout`, {
        method: 'POST',
        headers: bearer(guest.token),
      });
      expect(secondLogout.status).toBe(204);
    });
  });

  it('returns 401 unauthorized for unknown or session-derived recovery codes', async () => {
    await withTestApp(async (app) => {
      const guest = await registerGuest(app.baseUrl);
      const unknown = await jsonPost(app.baseUrl, '/auth/android/recover', {
        recoveryCode: generateOpaqueToken(),
      });
      expect(unknown.status).toBe(401);
      expect(await readJson(unknown)).toEqual({ error: 'unauthorized' });

      const sessionAsRecovery = await jsonPost(app.baseUrl, '/auth/android/recover', {
        recoveryCode: guest.token,
      });
      expect(sessionAsRecovery.status).toBe(401);
      expect(await readJson(sessionAsRecovery)).toEqual({ error: 'unauthorized' });
    });
  });

  it('expires sessions over HTTP strictly at expiresAt while recovery returns a working token', async () => {
    await withTestApp(
      async (app) => {
        const guest = await registerGuest(app.baseUrl);
        app.advance(100);
        const expired = await fetch(`${app.baseUrl}/me`, { headers: bearer(guest.token) });
        expect(expired.status).toBe(401);

        const freshResponse = await jsonPost(app.baseUrl, '/auth/android/recover', {
          recoveryCode: guest.recoveryCode,
        });
        expect(freshResponse.status).toBe(200);
        const fresh = asRecord(await readJson(freshResponse));
        const freshToken = stringField(fresh, 'token');
        expect(fresh.expiresAt).toBe(new Date(START.getTime() + 200 * 1000).toISOString());
        const me = await fetch(`${app.baseUrl}/me`, { headers: bearer(freshToken) });
        expect(me.status).toBe(200);
        expect(await readJson(me)).toEqual({ playerId: guest.playerId, rating: 1000 });
      },
      { ttlSeconds: 100 },
    );
  });

  it('requires a well-formed bearer token for logout and treats unknown tokens as idempotent success', async () => {
    await withTestApp(async (app) => {
      for (const headers of [{}, { Authorization: 'Basic x' }, { Authorization: 'Bearer short' }]) {
        const response = await fetch(`${app.baseUrl}/auth/logout`, { method: 'POST', headers });
        expect(response.status).toBe(401);
        expect(await readJson(response)).toEqual({ error: 'unauthorized' });
      }
      const unknown = await fetch(`${app.baseUrl}/auth/logout`, {
        method: 'POST',
        headers: bearer(generateOpaqueToken()),
      });
      expect(unknown.status).toBe(204);
    });
  });
});

describe('HTTP auth: JSON body validation and limits', () => {
  it('rejects oversized bodies with 413 payload_too_large', async () => {
    await withTestApp(async (app) => {
      const response = await jsonPost(app.baseUrl, '/auth/vk', {
        launchParams: 'x'.repeat(20_000),
      });
      expect(response.status).toBe(413);
      expect(await readJson(response)).toEqual({ error: 'payload_too_large' });

      const guest = await jsonPost(app.baseUrl, '/auth/android/guest', { pad: 'x'.repeat(20_000) });
      expect(guest.status).toBe(413);
      expect(await readJson(guest)).toEqual({ error: 'payload_too_large' });
      expect(await app.ratings.getPlayer('vk-494075')).toBeNull();

      const chunked = await new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
        const request = httpRequest(
          `${app.baseUrl}/auth/vk`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' },
          },
          (response) => {
            let body = '';
            response.setEncoding('utf8');
            response.on('data', (chunk: string) => {
              body += chunk;
            });
            response.on('end', () => resolve({ status: response.statusCode, body }));
          },
        );
        request.on('error', reject);
        request.write('{"launchParams":"');
        request.write('x'.repeat(20_000));
        request.end('"}');
      });
      expect(chunked.status).toBe(413);
      expect(JSON.parse(chunked.body)).toEqual({ error: 'payload_too_large' });
    });
  });

  it('requires application/json for non-empty bodies and rejects malformed UTF-8/JSON', async () => {
    await withTestApp(async (app) => {
      const wrongType = await fetch(`${app.baseUrl}/auth/vk`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ launchParams: OFFICIAL_QUERY }),
      });
      expect(wrongType.status).toBe(415);
      expect(await readJson(wrongType)).toEqual({ error: 'unsupported_media_type' });

      const invalidJson = await fetch(`${app.baseUrl}/auth/vk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"launchParams":',
      });
      expect(invalidJson.status).toBe(400);
      expect(await readJson(invalidJson)).toEqual({ error: 'invalid_json' });

      const invalidUtf8 = await fetch(`${app.baseUrl}/auth/android/guest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: new Uint8Array([0xff, 0xfe, 0xfd]),
      });
      expect(invalidUtf8.status).toBe(400);
      expect(await readJson(invalidUtf8)).toEqual({ error: 'bad_request' });

      const emptyJsonTypeOk = await fetch(`${app.baseUrl}/auth/android/guest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(emptyJsonTypeOk.status).toBe(201);

      const jsonWithCharset = await fetch(`${app.baseUrl}/auth/android/guest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: '{}',
      });
      expect(jsonWithCharset.status).toBe(201);
    });
  });

  it('validates exact request object shapes for every auth endpoint', async () => {
    await withTestApp(async (app) => {
      for (const payload of [
        null,
        [],
        'string',
        42,
        {},
        { launchParams: 1 },
        { launchParams: ['x'] },
        { launchParams: { vk_user_id: 1 } },
        { launchParams: OFFICIAL_QUERY, extra: true },
      ]) {
        const response = await jsonPost(app.baseUrl, '/auth/vk', payload);
        expect(response.status, JSON.stringify(payload)).toBe(400);
        expect(await readJson(response)).toEqual({ error: 'bad_request' });
      }

      for (const payload of [
        null,
        [],
        {},
        { recoveryCode: 1 },
        { recoveryCode: '' },
        { recoveryCode: 'x', extra: 1 },
        { recoveryCode: null },
      ]) {
        const response = await jsonPost(app.baseUrl, '/auth/android/recover', payload);
        expect(response.status, JSON.stringify(payload)).toBe(400);
        expect(await readJson(response)).toEqual({ error: 'bad_request' });
      }

      const emptyBodyRecover = await fetch(`${app.baseUrl}/auth/android/recover`, {
        method: 'POST',
      });
      expect(emptyBodyRecover.status).toBe(400);

      for (const payload of [{ unexpected: true }, [], 'string', 42]) {
        const response = await jsonPost(app.baseUrl, '/auth/android/guest', payload);
        expect(response.status, JSON.stringify(payload)).toBe(400);
        expect(await readJson(response)).toEqual({ error: 'bad_request' });
      }
      const emptyJsonObject = await jsonPost(app.baseUrl, '/auth/android/guest', {});
      expect(emptyJsonObject.status).toBe(201);
    });
  });

  it('sets Allow on 405 and returns 404 for unknown auth paths', async () => {
    await withTestApp(async (app) => {
      const getVk = await fetch(`${app.baseUrl}/auth/vk`);
      expect(getVk.status).toBe(405);
      expect(getVk.headers.get('allow')).toBe('POST');
      expect(await readJson(getVk)).toEqual({ error: 'method_not_allowed' });

      const postMe = await fetch(`${app.baseUrl}/me`, { method: 'POST' });
      expect(postMe.status).toBe(405);
      expect(postMe.headers.get('allow')).toBe('GET');
      expect(await readJson(postMe)).toEqual({ error: 'method_not_allowed' });

      const missing = await fetch(`${app.baseUrl}/auth/unknown`);
      expect(missing.status).toBe(404);
      expect(await readJson(missing)).toEqual({ error: 'not_found' });
    });
  });

  it('does not leak secret values or unexpected exception details through 500 responses', async () => {
    const ratings = new InMemoryRatingRepository();
    const repo = new InMemoryAuthRepository(ratings);
    const service = new AuthService(repo, ratings);
    service.signInVk = () => Promise.reject(new Error(`database failed with ${OFFICIAL_SECRET}`));
    const server = createHttpServer({
      readinessCheck: () => ({ ready: true }),
      auth: { authService: service, vk: { appId: OFFICIAL_APP_ID, appSecret: OFFICIAL_SECRET } },
    });
    const baseUrl = await listen(server);
    try {
      const response = await jsonPost(baseUrl, '/auth/vk', { launchParams: OFFICIAL_QUERY });
      const text = await response.text();
      expect(response.status).toBe(500);
      expect(JSON.parse(text)).toEqual({ error: 'internal_error' });
      expect(text).not.toContain(OFFICIAL_SECRET);
    } finally {
      await closeServer(server);
    }
  });
});
