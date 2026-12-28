/**
 * HTTP authentication client for WAR's own server (ADR 0004).
 *
 * Covers Android guest registration/recovery, VK launch-params exchange,
 * logout and the current-player lookup. The client is transport-injected and
 * free of DOM/Node imports: production relies on the global fetch when it is
 * available, tests inject a structural fake.
 *
 * Secrets policy: the opaque session token, recovery code and VK launch
 * params travel only in request bodies / Authorization headers and in the
 * returned session objects. They are never logged, persisted by this module
 * or embedded in thrown OnlineAuthError messages; error codes and messages are
 * static and safe to surface in UI state or logs.
 */
export interface AuthSession {
  /** Opaque server session token; keep it in memory only. */
  readonly token: string;
  readonly playerId: string;
  /** Server ISO timestamp, validated with `Date.parse` on receipt. */
  readonly expiresAt: string;
}

/** Guest registration response: the only place the recovery code is exposed. */
export interface AndroidGuestSession extends AuthSession {
  readonly recoveryCode: string;
}

/** Response of `GET /me`; `rating` is the server-authoritative rating. */
export interface AuthPlayer {
  readonly playerId: string;
  readonly rating: number;
}

export interface AuthFetchInit {
  readonly method: 'GET' | 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal?: AbortSignal;
}

export interface AuthFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}

/** Structural subset of WHATWG fetch so tests can inject a tiny fake without globals. */
export type AuthFetch = (url: string, init: AuthFetchInit) => Promise<AuthFetchResponse>;

/** Operation surface consumed by the session manager and by UI code. */
export interface OnlineAuthApi {
  registerAndroidGuest(): Promise<AndroidGuestSession>;
  recoverAndroidGuest(recoveryCode: string): Promise<AuthSession>;
  signInVk(launchParams: string | Readonly<Record<string, string>>): Promise<AuthSession>;
  logout(token: string): Promise<void>;
  checkSession(token: string): Promise<AuthPlayer>;
}

/**
 * `invalid_recovery_code` is produced only for an explicit JSON 400/401 answer
 * to `POST /auth/android/recover`; the session manager may clear the stored
 * code only for that code. `timeout`, `reauth_required` and `storage_error`
 * are client-side conditions and never parsed from a server body.
 */
export type OnlineAuthErrorCode =
  | 'bad_request'
  | 'invalid_json'
  | 'invalid_recovery_code'
  | 'invalid_launch_params'
  | 'unauthorized'
  | 'forbidden'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'vk_auth_not_configured'
  | 'auth_unavailable'
  | 'internal_error'
  | 'not_found'
  | 'method_not_allowed'
  | 'http_error'
  | 'network_error'
  | 'timeout'
  | 'invalid_response'
  | 'invalid_request'
  | 'missing_session_token'
  | 'reauth_required'
  | 'storage_error';

const KNOWN_HTTP_ERROR_CODES: ReadonlySet<string> = new Set<OnlineAuthErrorCode>([
  'bad_request',
  'invalid_json',
  'invalid_recovery_code',
  'invalid_launch_params',
  'unauthorized',
  'forbidden',
  'payload_too_large',
  'unsupported_media_type',
  'vk_auth_not_configured',
  'auth_unavailable',
  'internal_error',
  'not_found',
  'method_not_allowed',
]);

function isRetryable(code: OnlineAuthErrorCode, status: number | null): boolean {
  if (code === 'network_error' || code === 'timeout') return true;
  if (status === null) return false;
  return status >= 500 || status === 429 || status === 408;
}

function authErrorMessage(code: OnlineAuthErrorCode, status: number | null): string {
  if (code === 'network_error') return 'Auth request failed: network error';
  if (code === 'timeout') return 'Auth request failed: timeout';
  if (code === 'invalid_response') {
    return status === null
      ? 'Auth request failed: invalid response'
      : `Auth request failed: invalid response (HTTP ${status})`;
  }
  if (code === 'invalid_request') return 'Invalid auth request';
  if (code === 'missing_session_token') return 'Session token is required';
  if (code === 'storage_error') return 'Auth storage operation failed';
  if (code === 'reauth_required') return 'Session expired: sign in again';
  if (status !== null) return `Auth request failed with HTTP ${status} (${code})`;
  return `Auth request failed (${code})`;
}

/**
 * Typed, secret-free auth failure safe to surface in state or logs.
 * The constructor takes only a code and an optional HTTP status — never a
 * response body, token, recovery code or launch params.
 */
export class OnlineAuthError extends Error {
  readonly code: OnlineAuthErrorCode;
  readonly status: number | null;
  readonly retryable: boolean;

  constructor(code: OnlineAuthErrorCode, status: number | null = null) {
    super(authErrorMessage(code, status));
    this.name = 'OnlineAuthError';
    this.code = code;
    this.status = status;
    this.retryable = isRetryable(code, status);
  }
}

export const DEFAULT_ONLINE_AUTH_TIMEOUT_MS = 15_000;
const MAX_TIMEOUT_MS = 2_147_483_647;
const MAX_TOKEN_LENGTH = 512;
const MAX_PLAYER_ID_LENGTH = 64;
const MAX_PASS_THROUGH_LENGTH = 8192;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Non-empty string without ASCII control characters or whitespace (safe for headers/ids). */
function isHeaderSafeText(value: unknown, maxLength: number): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x20 || code >= 0x7f) return false;
  }
  return true;
}

function isNonBlankString(value: unknown, maxLength: number): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= maxLength && value.trim().length > 0
  );
}

function isExpiryString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value));
}

function parseSession(record: Readonly<Record<string, unknown>>, status: number): AuthSession {
  const token = record.token;
  const playerId = record.playerId;
  const expiresAt = record.expiresAt;
  if (
    !isHeaderSafeText(token, MAX_TOKEN_LENGTH) ||
    !isHeaderSafeText(playerId, MAX_PLAYER_ID_LENGTH) ||
    !isExpiryString(expiresAt)
  ) {
    throw new OnlineAuthError('invalid_response', status);
  }
  // Rebuild from whitelisted fields; extra or misplaced server fields are dropped.
  return { token, playerId, expiresAt };
}

function parseGuestSession(record: Readonly<Record<string, unknown>>, status: number): AndroidGuestSession {
  const session = parseSession(record, status);
  const recoveryCode = record.recoveryCode;
  if (!isHeaderSafeText(recoveryCode, MAX_TOKEN_LENGTH)) {
    throw new OnlineAuthError('invalid_response', status);
  }
  return { ...session, recoveryCode };
}

function parsePlayer(record: Readonly<Record<string, unknown>>, status: number): AuthPlayer {
  const playerId = record.playerId;
  const rating = record.rating;
  if (
    !isHeaderSafeText(playerId, MAX_PLAYER_ID_LENGTH) ||
    typeof rating !== 'number' ||
    !Number.isFinite(rating)
  ) {
    throw new OnlineAuthError('invalid_response', status);
  }
  return { playerId, rating };
}

function readErrorCode(parsed: unknown): OnlineAuthErrorCode | null {
  if (!isRecord(parsed)) return null;
  const code = parsed.error;
  if (typeof code !== 'string' || !KNOWN_HTTP_ERROR_CODES.has(code)) return null;
  return code as OnlineAuthErrorCode;
}

async function readJsonRecord(response: AuthFetchResponse): Promise<Record<string, unknown>> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new OnlineAuthError('invalid_response', response.status);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new OnlineAuthError('invalid_response', response.status);
  }
  if (!isRecord(parsed)) throw new OnlineAuthError('invalid_response', response.status);
  return parsed;
}

async function readHttpError(response: AuthFetchResponse): Promise<OnlineAuthError> {
  let code: OnlineAuthErrorCode;
  try {
    const text = await response.text();
    try {
      code = readErrorCode(JSON.parse(text) as unknown) ?? 'http_error';
    } catch {
      code = 'http_error';
    }
  } catch {
    code = 'http_error';
  }
  return new OnlineAuthError(code, response.status);
}

function isRecoverRejection(error: OnlineAuthError): boolean {
  if (error.status !== 400 && error.status !== 401) return false;
  return (
    error.code === 'bad_request' || error.code === 'unauthorized' || error.code === 'invalid_recovery_code'
  );
}

function isFetchResponse(value: unknown): value is AuthFetchResponse {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<AuthFetchResponse>;
  return (
    typeof candidate.ok === 'boolean' &&
    typeof candidate.status === 'number' &&
    Number.isInteger(candidate.status) &&
    typeof candidate.text === 'function'
  );
}

function defaultFetch(): AuthFetch | undefined {
  const candidate: unknown = Reflect.get(globalThis, 'fetch');
  return typeof candidate === 'function' ? (candidate as AuthFetch) : undefined;
}

function requireToken(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > MAX_TOKEN_LENGTH) {
    throw new OnlineAuthError('missing_session_token', null);
  }
  if (!isHeaderSafeText(value, MAX_TOKEN_LENGTH)) throw new OnlineAuthError('missing_session_token', null);
  return value;
}

/**
 * Copies a VK launch-params object without changing its keys or values, so
 * the raw map reaches the server untouched for signature verification.
 */
function copyVkLaunchParams(
  launchParams: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  if (!isRecord(launchParams)) throw new OnlineAuthError('invalid_request', null);
  const copy: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const key of Object.keys(launchParams)) {
    const value: unknown = (launchParams as Readonly<Record<string, unknown>>)[key];
    if (typeof value !== 'string') throw new OnlineAuthError('invalid_request', null);
    copy[key] = value;
  }
  return copy;
}

export interface OnlineAuthClientOptions {
  /** API origin, e.g. `https://war.example.test` or `http://127.0.0.1:8787`. */
  readonly baseUrl: string;
  /** Injected fetch implementation; defaults to the global at call time when present. */
  readonly fetchImpl?: AuthFetch;
  /**
   * Optional abort timeout for waiting on the fetch response, in milliseconds.
   * The timer is always cleared once fetch settles. Defaults to 15 seconds; pass
   * a finite positive integer up to 2^31-1.
   */
  readonly timeoutMs?: number;
}

/** Auth HTTP endpoints of the WAR server with a strict, secret-free response codec. */
export class OnlineAuthClient implements OnlineAuthApi {
  private readonly endpointBase: string;
  private readonly fetchImpl: AuthFetch | undefined;
  private readonly timeoutMs: number;

  constructor(options: OnlineAuthClientOptions) {
    if (typeof options.baseUrl !== 'string') throw new OnlineAuthError('invalid_request', null);
    let url: URL;
    try {
      url = new URL(options.baseUrl);
    } catch {
      throw new OnlineAuthError('invalid_request', null);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new OnlineAuthError('invalid_request', null);
    }
    const timeoutMs = options.timeoutMs ?? DEFAULT_ONLINE_AUTH_TIMEOUT_MS;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
      throw new OnlineAuthError('invalid_request', null);
    }
    this.endpointBase = options.baseUrl.replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  /** `POST /auth/android/guest` → 201 with token, player and recovery code. */
  async registerAndroidGuest(): Promise<AndroidGuestSession> {
    const response = await this.send(this.url('/auth/android/guest'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!response.ok) throw await readHttpError(response);
    const payload = await readJsonRecord(response);
    return parseGuestSession(payload, response.status);
  }

  /**
   * `POST /auth/android/recover` with the supplied code, passed as-is.
   * An explicit JSON 400/401 answer is normalized to `invalid_recovery_code`;
   * network, 5xx and malformed answers keep their own code so the caller does
   * not discard a possibly valid code.
   */
  async recoverAndroidGuest(recoveryCode: string): Promise<AuthSession> {
    if (!isNonBlankString(recoveryCode, MAX_PASS_THROUGH_LENGTH)) {
      throw new OnlineAuthError('invalid_request', null);
    }
    const response = await this.send(this.url('/auth/android/recover'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recoveryCode }),
    });
    if (!response.ok) {
      const error = await readHttpError(response);
      if (isRecoverRejection(error)) throw new OnlineAuthError('invalid_recovery_code', error.status);
      throw error;
    }
    const payload = await readJsonRecord(response);
    // Rebuilt without a recovery field: recovery never returns a code.
    return parseSession(payload, response.status);
  }

  /**
   * `POST /auth/vk` with the launch params passed through untouched: a query
   * string is sent verbatim, an object is copied key-for-key as a string map.
   * Signature, app id and freshness are verified exclusively by the server.
   */
  async signInVk(launchParams: string | Readonly<Record<string, string>>): Promise<AuthSession> {
    let body: string;
    if (typeof launchParams === 'string') {
      if (!isNonBlankString(launchParams, MAX_PASS_THROUGH_LENGTH)) {
        throw new OnlineAuthError('invalid_request', null);
      }
      body = JSON.stringify({ launchParams });
    } else {
      const copy = copyVkLaunchParams(launchParams);
      body = JSON.stringify({ launchParams: copy });
    }
    const response = await this.send(this.url('/auth/vk'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    if (!response.ok) throw await readHttpError(response);
    const payload = await readJsonRecord(response);
    return parseSession(payload, response.status);
  }

  /**
   * `POST /auth/logout` with `Authorization: Bearer <token>`.
   * Resolves for 204 and also for 401, because an invalid, expired or already
   * revoked token is already logged out from the client's point of view.
   * Network failures and other non-2xx answers reject with OnlineAuthError.
   */
  async logout(token: string): Promise<void> {
    const checked = requireToken(token);
    const response = await this.send(this.url('/auth/logout'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${checked}` },
    });
    if (response.status === 401) {
      await discardBody(response);
      return;
    }
    if (!response.ok) throw await readHttpError(response);
    await discardBody(response);
  }

  /** `GET /me` with Bearer auth → `{playerId, rating}`; other fields are dropped. */
  async checkSession(token: string): Promise<AuthPlayer> {
    const checked = requireToken(token);
    const response = await this.send(this.url('/me'), {
      method: 'GET',
      headers: { Authorization: `Bearer ${checked}` },
    });
    if (!response.ok) throw await readHttpError(response);
    const payload = await readJsonRecord(response);
    return parsePlayer(payload, response.status);
  }

  private url(path: string): string {
    return `${this.endpointBase}${path}`;
  }

  private async send(url: string, request: Omit<AuthFetchInit, 'signal'>): Promise<AuthFetchResponse> {
    const fetchImpl = this.fetchImpl ?? defaultFetch();
    if (typeof fetchImpl !== 'function') throw new OnlineAuthError('network_error', null);

    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    try {
      let controller: AbortController | undefined;
      if (typeof AbortController === 'function') controller = new AbortController();
      if (controller !== undefined) {
        const activeController = controller;
        timer = setTimeout(() => {
          timedOut = true;
          activeController.abort();
        }, this.timeoutMs);
      }
      const init: AuthFetchInit =
        controller === undefined ? request : { ...request, signal: controller.signal };
      const response: unknown = await fetchImpl(url, init);
      if (!isFetchResponse(response)) throw new OnlineAuthError('invalid_response', null);
      return response;
    } catch (error) {
      if (error instanceof OnlineAuthError) throw error;
      if (timedOut) throw new OnlineAuthError('timeout', null);
      throw new OnlineAuthError('network_error', null);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
}

async function discardBody(response: AuthFetchResponse): Promise<void> {
  try {
    await response.text();
  } catch {
    // The status already decided the outcome; a body-read failure cannot change it.
  }
}

export function createOnlineAuthClient(options: OnlineAuthClientOptions): OnlineAuthClient {
  return new OnlineAuthClient(options);
}
