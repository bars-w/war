/**
 * Minimal Node HTTP surface for the server skeleton and auth slice.
 * Liveness is independent of PostgreSQL; readiness asks an injected check and
 * never returns raw exception text. Auth routes require an injected AuthService
 * stack (in-memory in unit tests, PostgreSQL-backed in main.ts when configured).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { TextDecoder } from 'node:util';

import type { AuthService } from './auth/auth-service';
import { isOpaqueToken } from './auth/tokens';
import { verifyVkLaunchParams } from './auth/vk-launch-params';
import { VK_PAYMENTS_MAX_BODY_BYTES, vkError, type VkNotificationResponse } from './payments/vk-payments';
import type { VkPaymentsService } from './payments/vk-payments-service';
import {
  parseMatchTicketRequest,
  type ActiveMatchLookup,
  type MatchTicketService,
} from './realtime/match-tickets';

export type ReadinessStatus = { readonly ready: true } | { readonly ready: false; readonly reason: string };

export interface HttpVkAuthConfig {
  readonly appId: number;
  readonly appSecret: string;
  /** Optional application freshness policy; null/undefined means no TTL check. */
  readonly maxAgeSeconds?: number | null;
}

export interface HttpAuthDependencies {
  readonly authService: AuthService;
  readonly vk?: HttpVkAuthConfig;
}

export interface HttpServerDependencies {
  readonly readinessCheck: () => ReadinessStatus | Promise<ReadinessStatus>;
  readonly auth?: HttpAuthDependencies;
  readonly matchTickets?: MatchTicketService;
  /**
   * Server-side lookup of the active match binding for an authenticated player.
   * Only the gateway/active-runtime registry supplies this; clients never send
   * matchId or seat to the resume-ticket endpoint.
   */
  readonly activeMatchLookup?: ActiveMatchLookup;
  /**
   * VK Games payment callback service. When omitted the callback routes are
   * not registered (404), so deployments without VK payments config are
   * unchanged. Callbacks do not use Bearer auth or CORS Origin checks.
   */
  readonly vkPayments?: VkPaymentsService;
  /** Callback URL prefix; defaults to `/vk/payments` (validated by loadConfig). */
  readonly vkPaymentsPathPrefix?: string;
  /**
   * Exact browser Origins allowed by CORS. Omitted/empty disables CORS headers
   * and preflight handling; requests without Origin work in either mode.
   */
  readonly corsAllowedOrigins?: readonly string[];
}

export const MAX_AUTH_BODY_BYTES = 16 * 1024;
export const CORS_ALLOW_METHODS = 'GET,POST,OPTIONS';
export const CORS_ALLOW_HEADERS = 'Authorization,Content-Type';
export const CORS_MAX_AGE_SECONDS = 600;

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
} as const;

const ROUTE_METHODS: ReadonlyMap<string, 'GET' | 'POST'> = new Map([
  ['/healthz', 'GET'],
  ['/readyz', 'GET'],
  ['/auth/vk', 'POST'],
  ['/auth/android/guest', 'POST'],
  ['/auth/android/recover', 'POST'],
  ['/auth/logout', 'POST'],
  ['/me', 'GET'],
  ['/matches/tickets', 'POST'],
  ['/matches/resume-tickets', 'POST'],
]);

const BEARER_TOKEN_PATTERN = /^Bearer ([A-Za-z0-9_-]{43})$/i;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

class HttpRequestError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string) {
    super(code);
    this.name = 'HttpRequestError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function sendJson(
  response: ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders: Readonly<Record<string, string>> = {},
): void {
  if (response.headersSent || response.writableEnded) return;
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    ...JSON_HEADERS,
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  response.end(body);
}

function sendNoContent(response: ServerResponse): void {
  if (response.headersSent || response.writableEnded) return;
  response.writeHead(204, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end();
}

function sendUnauthorized(response: ServerResponse): void {
  sendJson(response, 401, { error: 'unauthorized' }, { 'WWW-Authenticate': 'Bearer' });
}

interface CorsState {
  readonly configured: boolean;
  readonly originPresent: boolean;
  readonly allowed: boolean;
}

function applyCorsHeaders(
  request: IncomingMessage,
  response: ServerResponse,
  allowedOrigins: readonly string[],
): CorsState {
  const configured = allowedOrigins.length > 0;
  const originHeader = request.headers.origin;
  const originPresent = typeof originHeader === 'string';
  const origin = originHeader ?? '';
  const allowed = configured && originPresent && allowedOrigins.includes(origin);
  if (configured) response.setHeader('Vary', 'Origin');
  if (allowed) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Methods', CORS_ALLOW_METHODS);
    response.setHeader('Access-Control-Allow-Headers', CORS_ALLOW_HEADERS);
    response.setHeader('Access-Control-Max-Age', String(CORS_MAX_AGE_SECONDS));
  }
  return { configured, originPresent, allowed };
}

function sendPreflight(response: ServerResponse): void {
  if (response.headersSent || response.writableEnded) return;
  response.writeHead(204, { 'X-Content-Type-Options': 'nosniff' });
  response.end();
}

function requestPathname(request: IncomingMessage): string | null {
  try {
    return new URL(request.url ?? '/', 'http://localhost').pathname;
  } catch {
    return null;
  }
}

function parseContentLength(request: IncomingMessage): number | null {
  const raw = request.headers['content-length'];
  if (raw === undefined) return null;
  if (!/^\d+$/.test(raw)) throw new HttpRequestError(400, 'bad_request');
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) throw new HttpRequestError(400, 'bad_request');
  return value;
}

function readLimitedBody(request: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let declaredLength: number | null;
    try {
      declaredLength = parseContentLength(request);
    } catch (error) {
      reject(error instanceof Error ? error : new Error('invalid content length'));
      return;
    }
    if (declaredLength !== null && declaredLength > maxBytes) {
      reject(new HttpRequestError(413, 'payload_too_large'));
      return;
    }

    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const cleanup = (): void => {
      request.off('data', onData);
      request.off('end', onEnd);
      request.off('error', onError);
      request.off('aborted', onAborted);
    };
    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onData = (chunk: Buffer | string): void => {
      if (settled) return;
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      total += buffer.length;
      if (total > maxBytes) {
        fail(new HttpRequestError(413, 'payload_too_large'));
        return;
      }
      chunks.push(buffer);
    };
    const onEnd = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks, total));
    };
    const onError = (error: Error): void => {
      fail(error);
    };
    const onAborted = (): void => {
      fail(new HttpRequestError(400, 'bad_request'));
    };
    request.on('data', onData);
    request.on('end', onEnd);
    request.on('error', onError);
    request.on('aborted', onAborted);
  });
}

async function readJsonObject(
  request: IncomingMessage,
  allowEmpty: boolean,
): Promise<Readonly<Record<string, unknown>>> {
  const body = await readLimitedBody(request, MAX_AUTH_BODY_BYTES);
  if (body.length === 0) {
    if (allowEmpty) return {};
    throw new HttpRequestError(400, 'bad_request');
  }
  const contentType = request.headers['content-type'];
  const mediaType = contentType?.split(';')[0]?.trim().toLowerCase();
  if (mediaType !== 'application/json') {
    throw new HttpRequestError(415, 'unsupported_media_type');
  }
  let text: string;
  try {
    text = UTF8_DECODER.decode(body);
  } catch {
    throw new HttpRequestError(400, 'bad_request');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpRequestError(400, 'invalid_json');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new HttpRequestError(400, 'bad_request');
  }
  return parsed as Readonly<Record<string, unknown>>;
}

function exactlyKeys(record: Readonly<Record<string, unknown>>, allowed: readonly string[]): boolean {
  const keys = Object.keys(record);
  return keys.length === allowed.length && allowed.every((key) => Object.hasOwn(record, key));
}

function isStringMap(value: unknown): value is Readonly<Record<string, string>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Readonly<Record<string, unknown>>;
  for (const key of Object.keys(record)) {
    if (typeof record[key] !== 'string') return false;
  }
  return true;
}

function parseBearerToken(request: IncomingMessage): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = BEARER_TOKEN_PATTERN.exec(header);
  const token = match?.[1];
  return token !== undefined && isOpaqueToken(token) ? token : null;
}

async function handleAuthRoute(
  pathname: string,
  request: IncomingMessage,
  response: ServerResponse,
  auth: HttpAuthDependencies,
  tickets: MatchTicketService | undefined,
  activeMatchLookup: ActiveMatchLookup | undefined,
): Promise<void> {
  if (pathname === '/matches/resume-tickets') {
    if (tickets === undefined) {
      request.resume();
      sendJson(response, 503, { error: 'tickets_unavailable' });
      return;
    }
    const token = parseBearerToken(request);
    if (token === null) {
      request.resume();
      sendUnauthorized(response);
      return;
    }
    // Strict empty body: either no body or exactly an empty JSON object.
    const body = await readJsonObject(request, true);
    if (!exactlyKeys(body, [])) throw new HttpRequestError(400, 'bad_request');
    const session = await auth.authService.authenticateSession(token);
    if (session === null) {
      sendUnauthorized(response);
      return;
    }
    const binding = activeMatchLookup?.(session.playerId) ?? null;
    if (binding === null) {
      sendJson(response, 404, { error: 'no_active_match' });
      return;
    }
    const issued = await tickets.issueResumeForSession(token, binding);
    if (issued === null) {
      sendUnauthorized(response);
      return;
    }
    sendJson(response, 201, {
      ticket: issued.ticket,
      matchId: issued.matchId,
      seat: issued.seat,
      expiresAt: issued.expiresAt.toISOString(),
    });
    return;
  }

  if (pathname === '/matches/tickets') {
    if (tickets === undefined) {
      request.resume();
      sendJson(response, 503, { error: 'tickets_unavailable' });
      return;
    }
    const token = parseBearerToken(request);
    if (token === null) {
      request.resume();
      sendUnauthorized(response);
      return;
    }
    const body = await readJsonObject(request, false);
    const ticketRequest = parseMatchTicketRequest(body);
    if (ticketRequest === null) throw new HttpRequestError(400, 'bad_request');
    const issued = await tickets.issueForSession(token, ticketRequest);
    if (issued === null) {
      sendUnauthorized(response);
      return;
    }
    sendJson(response, 201, {
      ticket: issued.ticket,
      mode: issued.mode,
      rulesetVersion: issued.rulesetVersion,
      inputClass: issued.inputClass,
      expiresAt: issued.expiresAt.toISOString(),
    });
    return;
  }

  if (pathname === '/auth/vk') {
    const vk = auth.vk;
    if (vk === undefined) {
      request.resume();
      sendJson(response, 503, { error: 'vk_auth_not_configured' });
      return;
    }
    const body = await readJsonObject(request, false);
    if (!exactlyKeys(body, ['launchParams'])) {
      throw new HttpRequestError(400, 'bad_request');
    }
    const launchParams = body.launchParams;
    if (typeof launchParams !== 'string' && !isStringMap(launchParams)) {
      throw new HttpRequestError(400, 'bad_request');
    }
    const verification = verifyVkLaunchParams(launchParams, vk.appSecret, {
      expectedAppId: vk.appId,
      ...(vk.maxAgeSeconds === undefined || vk.maxAgeSeconds === null
        ? {}
        : { maxAgeSeconds: vk.maxAgeSeconds }),
    });
    if (!verification.ok) {
      if (verification.reason === 'invalid_configuration') {
        sendJson(response, 503, { error: 'vk_auth_not_configured' });
      } else {
        sendJson(response, 401, { error: 'invalid_launch_params' });
      }
      return;
    }
    const session = await auth.authService.signInVk(verification.launch);
    sendJson(response, 200, {
      token: session.token,
      playerId: session.playerId,
      expiresAt: session.expiresAt.toISOString(),
    });
    return;
  }

  if (pathname === '/auth/android/guest') {
    const body = await readJsonObject(request, true);
    if (!exactlyKeys(body, [])) throw new HttpRequestError(400, 'bad_request');
    const guest = await auth.authService.registerAndroidGuest();
    sendJson(response, 201, {
      token: guest.token,
      playerId: guest.playerId,
      recoveryCode: guest.recoveryCode,
      expiresAt: guest.expiresAt.toISOString(),
    });
    return;
  }

  if (pathname === '/auth/android/recover') {
    const body = await readJsonObject(request, false);
    if (!exactlyKeys(body, ['recoveryCode'])) throw new HttpRequestError(400, 'bad_request');
    const recoveryCode = body.recoveryCode;
    if (typeof recoveryCode !== 'string' || recoveryCode.length === 0) {
      throw new HttpRequestError(400, 'bad_request');
    }
    const session = await auth.authService.recoverAndroidGuest(recoveryCode);
    if (session === null) {
      sendUnauthorized(response);
      return;
    }
    sendJson(response, 200, {
      token: session.token,
      playerId: session.playerId,
      expiresAt: session.expiresAt.toISOString(),
    });
    return;
  }

  if (pathname === '/auth/logout') {
    const token = parseBearerToken(request);
    if (token === null) {
      request.resume();
      sendUnauthorized(response);
      return;
    }
    await auth.authService.revokeSession(token);
    sendNoContent(response);
    return;
  }

  if (pathname === '/me') {
    const token = parseBearerToken(request);
    if (token === null) {
      sendUnauthorized(response);
      return;
    }
    const player = await auth.authService.getCurrentPlayer(token);
    if (player === null) {
      sendUnauthorized(response);
      return;
    }
    sendJson(response, 200, { playerId: player.playerId, rating: player.rating });
  }
}

type VkPaymentsRoute = 'get_item' | 'order_status_change' | 'catalog' | 'inventory';

function resolveVkPaymentsRoute(
  pathname: string,
  dependencies: HttpServerDependencies,
): VkPaymentsRoute | null {
  if (dependencies.vkPayments === undefined) return null;
  const prefix = dependencies.vkPaymentsPathPrefix ?? '/vk/payments';
  if (pathname === `${prefix}/get_item`) return 'get_item';
  if (pathname === `${prefix}/order_status_change`) return 'order_status_change';
  if (pathname === `${prefix}/catalog`) return 'catalog';
  if (pathname === `${prefix}/inventory`) return 'inventory';
  return null;
}

async function handleVkPaymentsInventory(
  service: VkPaymentsService,
  dependencies: HttpServerDependencies,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const auth = dependencies.auth;
  if (auth === undefined) {
    request.resume();
    sendJson(response, 503, { error: 'auth_unavailable' });
    return;
  }
  const token = parseBearerToken(request);
  if (token === null) {
    request.resume();
    sendUnauthorized(response);
    return;
  }
  const session = await auth.authService.authenticateSession(token);
  if (session === null) {
    sendUnauthorized(response);
    return;
  }
  const inventory = await service.getInventoryForPlayer(session.playerId);
  sendJson(response, 200, inventory);
}

async function handleVkPaymentsRoute(
  route: VkPaymentsRoute,
  service: VkPaymentsService,
  dependencies: HttpServerDependencies,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (route === 'get_item' || route === 'order_status_change') {
    await handleVkPaymentsCallback(service, request, response);
    return;
  }
  if (route === 'catalog') {
    request.resume();
    sendJson(response, 200, service.getPublicCatalog());
    return;
  }
  await handleVkPaymentsInventory(service, dependencies, request, response);
}

async function handleVkPaymentsCallback(
  service: VkPaymentsService,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const body = await readLimitedBody(request, VK_PAYMENTS_MAX_BODY_BYTES);
  const contentType = request.headers['content-type'];
  if (contentType !== undefined) {
    const mediaType = contentType.split(';')[0]?.trim().toLowerCase();
    if (mediaType !== 'application/x-www-form-urlencoded') {
      sendJson(response, 415, { error: 'unsupported_media_type' });
      return;
    }
  }
  let text: string;
  try {
    text = UTF8_DECODER.decode(body);
  } catch {
    sendJson(response, 200, vkError(11, 'Invalid request parameters', true));
    return;
  }
  let result: VkNotificationResponse;
  try {
    result = await service.handleFormBody(text);
  } catch {
    result = vkError(2, 'Temporary server error', false);
  }
  sendJson(response, 200, result);
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  dependencies: HttpServerDependencies,
): Promise<void> {
  const cors = applyCorsHeaders(request, response, dependencies.corsAllowedOrigins ?? []);
  const pathname = requestPathname(request);
  if (pathname === null) {
    sendJson(response, 400, { error: 'bad_request' });
    return;
  }
  const vkPaymentsRoute = resolveVkPaymentsRoute(pathname, dependencies);
  const vkPaymentsMethod =
    vkPaymentsRoute === null
      ? undefined
      : vkPaymentsRoute === 'get_item' || vkPaymentsRoute === 'order_status_change'
        ? 'POST'
        : 'GET';
  const requiredMethod = ROUTE_METHODS.get(pathname) ?? vkPaymentsMethod;
  if (requiredMethod === undefined) {
    request.resume();
    sendJson(response, 404, { error: 'not_found' });
    return;
  }
  if (request.method === 'OPTIONS' && cors.configured && cors.originPresent) {
    request.resume();
    if (cors.allowed) {
      sendPreflight(response);
    } else {
      sendJson(response, 403, { error: 'origin_not_allowed' });
    }
    return;
  }
  if (request.method !== requiredMethod) {
    request.resume();
    sendJson(response, 405, { error: 'method_not_allowed' }, { Allow: requiredMethod });
    return;
  }
  if (pathname === '/healthz') {
    sendJson(response, 200, { status: 'ok' });
    return;
  }
  if (pathname === '/readyz') {
    let readiness: ReadinessStatus;
    try {
      readiness = await dependencies.readinessCheck();
    } catch {
      sendJson(response, 503, { status: 'not_ready', reason: 'readiness_check_failed' });
      return;
    }
    if (readiness.ready) {
      sendJson(response, 200, { status: 'ready' });
      return;
    }
    sendJson(response, 503, {
      status: 'not_ready',
      reason: readiness.reason.trim() === '' ? 'not_ready' : readiness.reason,
    });
    return;
  }

  if (vkPaymentsRoute !== null && dependencies.vkPayments !== undefined) {
    try {
      await handleVkPaymentsRoute(vkPaymentsRoute, dependencies.vkPayments, dependencies, request, response);
    } catch (error) {
      if (error instanceof HttpRequestError) {
        if (error.code === 'payload_too_large') request.resume();
        sendJson(response, error.statusCode, { error: error.code });
        return;
      }
      throw error;
    }
    return;
  }

  const auth = dependencies.auth;
  if (auth === undefined) {
    request.resume();
    sendJson(response, 503, { error: 'auth_unavailable' });
    return;
  }
  try {
    await handleAuthRoute(
      pathname,
      request,
      response,
      auth,
      dependencies.matchTickets,
      dependencies.activeMatchLookup,
    );
  } catch (error) {
    if (error instanceof HttpRequestError) {
      if (error.code === 'payload_too_large') request.resume();
      sendJson(response, error.statusCode, { error: error.code });
      return;
    }
    throw error;
  }
}

/** Creates an unbound HTTP server; callers own listen(), shutdown and the readiness probe. */
export function createHttpServer(dependencies: HttpServerDependencies): Server {
  return createServer((request, response) => {
    void handleRequest(request, response, dependencies).catch(() => {
      sendJson(response, 500, { error: 'internal_error' });
    });
  });
}
