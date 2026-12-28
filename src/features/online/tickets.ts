/**
 * Match-ticket HTTP port and browser/Node fetch adapter.
 *
 * The session token is supplied by the caller (VK or Android guest session
 * already obtained elsewhere), placed only in the Authorization header and
 * never stored, logged, or embedded in thrown error messages.
 */
import {
  MATCH_RULESET_VERSION,
  MAX_PLAYERS_BY_MODE,
  isInputClass,
  isMatchMode,
  isRoomId,
  type InputClass,
  type MatchMode,
  type MatchRulesetVersion,
} from './protocol';

export interface MatchTicketRequest {
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
}

/** Raw HTTP success body from `POST /matches/tickets`, rebuilt without extra fields. */
export interface IssuedMatchTicket extends MatchTicketRequest {
  readonly ticket: string;
  /** Server ISO timestamp; the ticket is short-lived and single-use. */
  readonly expiresAt: string;
}

export interface MatchTicketProvider {
  readonly webSocketUrl: string;
  issue(sessionToken: string, request: MatchTicketRequest): Promise<IssuedMatchTicket>;
}

/** Raw HTTP success body from `POST /matches/resume-tickets`, rebuilt without extra fields. */
export interface ResumeTicket {
  readonly ticket: string;
  readonly matchId: string;
  readonly seat: number;
  /** Server ISO timestamp; resume tickets are short-lived (30 s) and single-use. */
  readonly expiresAt: string;
}

/**
 * Resume-ticket port. A provider may be supplied via
 * `OnlineMatchClientOptions.resumeTicketProvider`, or the existing
 * `HttpMatchTicketProvider` can be used directly because it implements both ports.
 */
export interface ResumeTicketProvider {
  createResumeTicket(sessionToken: string): Promise<ResumeTicket>;
}

export interface TicketFetchInit {
  readonly method: 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  /** Present only when an explicit request timeout was configured. */
  readonly signal?: AbortSignal;
}

export interface TicketFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}

/** Structural subset of WHATWG fetch so tests can inject a tiny fake without globals. */
export type TicketFetch = (url: string, init: TicketFetchInit) => Promise<TicketFetchResponse>;

export type TicketHttpErrorCode =
  | 'bad_request'
  | 'invalid_json'
  | 'unauthorized'
  | 'no_active_match'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'tickets_unavailable'
  | 'auth_unavailable'
  | 'internal_error';

export type TicketFailureCode =
  | TicketHttpErrorCode
  | 'http_error'
  | 'network_error'
  | 'invalid_response'
  | 'invalid_request'
  | 'missing_session_token';

const KNOWN_HTTP_ERROR_CODES: ReadonlySet<string> = new Set<TicketHttpErrorCode>([
  'bad_request',
  'invalid_json',
  'unauthorized',
  'no_active_match',
  'payload_too_large',
  'unsupported_media_type',
  'tickets_unavailable',
  'auth_unavailable',
  'internal_error',
]);

function ticketErrorMessage(code: TicketFailureCode, status: number | null): string {
  if (code === 'network_error') return 'Ticket request failed: network error';
  if (code === 'invalid_response') return 'Ticket request failed: invalid response';
  if (code === 'invalid_request') return 'Invalid ticket request';
  if (code === 'missing_session_token') return 'Session token is required';
  if (status !== null) return `Ticket request failed with HTTP ${status} (${code})`;
  return `Ticket request failed (${code})`;
}

/** Typed, secret-free ticket failure safe to surface in state or logs. */
export class TicketError extends Error {
  readonly code: TicketFailureCode;
  readonly status: number | null;
  readonly retryable: boolean;

  constructor(code: TicketFailureCode, status: number | null = null) {
    super(ticketErrorMessage(code, status));
    this.name = 'TicketError';
    this.code = code;
    this.status = status;
    this.retryable = code === 'network_error' || (status !== null && (status >= 500 || status === 429));
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseBaseUrl(baseUrl: string): URL {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new TicketError('invalid_request', null);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TicketError('invalid_request', null);
  }
  return url;
}

/** Derives `ws://host/ws` from http or `wss://host/ws` from https. */
export function deriveWebSocketUrl(baseUrl: string): string {
  const url = parseBaseUrl(baseUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = '/ws';
  url.search = '';
  url.hash = '';
  return url.toString();
}

function validRequest(request: MatchTicketRequest): boolean {
  if (!isRecord(request)) return false;
  return (
    isMatchMode(request.mode) &&
    request.rulesetVersion === MATCH_RULESET_VERSION &&
    isInputClass(request.inputClass)
  );
}

function readErrorCodeFromPayload(parsed: unknown): TicketHttpErrorCode | 'http_error' {
  if (!isRecord(parsed)) return 'http_error';
  const code = parsed.error;
  return typeof code === 'string' && KNOWN_HTTP_ERROR_CODES.has(code)
    ? (code as TicketHttpErrorCode)
    : 'http_error';
}

export interface HttpMatchTicketProviderOptions {
  /** API origin, e.g. `https://war.example.test` or `http://127.0.0.1:8787`. */
  readonly baseUrl: string;
  /** Optional explicit WebSocket URL; otherwise derived from `baseUrl` + `/ws`. */
  readonly wsUrl?: string;
  /** Injected fetch implementation; defaults to the platform global at call time. */
  readonly fetchImpl?: TicketFetch;
  /** Optional fetch timeout in ms; undefined/0 disables it (same behavior as lobby tickets). */
  readonly timeoutMs?: number;
}

export type HttpResumeTicketProviderOptions = Omit<HttpMatchTicketProviderOptions, 'wsUrl'>;

function readTimeoutMs(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TicketError('invalid_request', null);
  }
  return value > 0 ? value : undefined;
}

async function postTicketJson(
  endpoint: string,
  sessionToken: string,
  body: string,
  fetchImpl: TicketFetch | undefined,
  timeoutMs: number | undefined,
): Promise<TicketFetchResponse> {
  if (typeof sessionToken !== 'string' || sessionToken.trim().length === 0) {
    throw new TicketError('missing_session_token', null);
  }
  const implementation: TicketFetch | undefined = fetchImpl ?? globalThis.fetch;
  if (typeof implementation !== 'function') throw new TicketError('network_error', null);
  const init: TicketFetchInit = {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${sessionToken}`,
      'Content-Type': 'application/json',
    },
    body,
  };
  try {
    if (timeoutMs === undefined) return await implementation(endpoint, init);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new TicketError('network_error', null));
      }, timeoutMs);
    });
    try {
      return await Promise.race([implementation(endpoint, { ...init, signal: controller.signal }), timeout]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  } catch {
    throw new TicketError('network_error', null);
  }
}

async function readErrorResponse(response: TicketFetchResponse): Promise<TicketError> {
  let errorCode: TicketHttpErrorCode | 'http_error';
  try {
    const body = await response.text();
    errorCode = readErrorCodeFromPayload(JSON.parse(body) as unknown);
  } catch {
    errorCode = 'http_error';
  }
  return new TicketError(errorCode, response.status);
}

async function readSuccessJson(response: TicketFetchResponse): Promise<Record<string, unknown> | null> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return null;
  }
  return isRecord(parsed) ? parsed : null;
}

async function requestResumeTicket(
  endpoint: string,
  sessionToken: string,
  fetchImpl: TicketFetch | undefined,
  timeoutMs: number | undefined,
): Promise<ResumeTicket> {
  const response = await postTicketJson(endpoint, sessionToken, '{}', fetchImpl, timeoutMs);
  if (!response.ok) throw await readErrorResponse(response);
  const parsed = await readSuccessJson(response);
  if (parsed === null) throw new TicketError('invalid_response', response.status);
  const ticket = parsed.ticket;
  const matchId = parsed.matchId;
  const seat = parsed.seat;
  const expiresAt = parsed.expiresAt;
  if (
    typeof ticket !== 'string' ||
    ticket.length === 0 ||
    ticket.length > 256 ||
    typeof matchId !== 'string' ||
    !isRoomId(matchId) ||
    typeof seat !== 'number' ||
    !Number.isSafeInteger(seat) ||
    seat < 0 ||
    seat >= MAX_PLAYERS_BY_MODE.siege ||
    typeof expiresAt !== 'string' ||
    !Number.isFinite(Date.parse(expiresAt))
  ) {
    throw new TicketError('invalid_response', response.status);
  }
  return { ticket, matchId, seat, expiresAt };
}

/** `POST {baseUrl}/matches/tickets` and `/matches/resume-tickets` with strict response codecs. */
export class HttpMatchTicketProvider implements MatchTicketProvider, ResumeTicketProvider {
  readonly webSocketUrl: string;
  private readonly endpoint: string;
  private readonly resumeEndpoint: string;
  private readonly fetchImpl: TicketFetch | undefined;
  private readonly timeoutMs: number | undefined;

  constructor(options: HttpMatchTicketProviderOptions) {
    parseBaseUrl(options.baseUrl);
    if (options.wsUrl !== undefined && options.wsUrl.length === 0) {
      throw new TicketError('invalid_request', null);
    }
    const base = options.baseUrl.replace(/\/+$/, '');
    this.endpoint = `${base}/matches/tickets`;
    this.resumeEndpoint = `${base}/matches/resume-tickets`;
    this.webSocketUrl = options.wsUrl ?? deriveWebSocketUrl(options.baseUrl);
    this.fetchImpl = options.fetchImpl;
    this.timeoutMs = readTimeoutMs(options.timeoutMs);
  }

  async issue(sessionToken: string, request: MatchTicketRequest): Promise<IssuedMatchTicket> {
    if (typeof sessionToken !== 'string' || sessionToken.trim().length === 0) {
      throw new TicketError('missing_session_token', null);
    }
    if (!validRequest(request)) throw new TicketError('invalid_request', null);
    const body = JSON.stringify({
      mode: request.mode,
      rulesetVersion: MATCH_RULESET_VERSION,
      inputClass: request.inputClass,
    });
    const response = await postTicketJson(this.endpoint, sessionToken, body, this.fetchImpl, this.timeoutMs);
    if (!response.ok) throw await readErrorResponse(response);
    const parsed = await readSuccessJson(response);
    if (parsed === null) throw new TicketError('invalid_response', response.status);
    const ticket = parsed.ticket;
    const mode = parsed.mode;
    const rulesetVersion = parsed.rulesetVersion;
    const inputClass = parsed.inputClass;
    const expiresAt = parsed.expiresAt;
    if (
      typeof ticket !== 'string' ||
      ticket.length === 0 ||
      ticket.length > 256 ||
      mode !== request.mode ||
      rulesetVersion !== MATCH_RULESET_VERSION ||
      inputClass !== request.inputClass ||
      typeof expiresAt !== 'string' ||
      !Number.isFinite(Date.parse(expiresAt))
    ) {
      throw new TicketError('invalid_response', response.status);
    }
    return {
      ticket,
      mode: request.mode,
      rulesetVersion: MATCH_RULESET_VERSION,
      inputClass: request.inputClass,
      expiresAt,
    };
  }

  createResumeTicket(sessionToken: string): Promise<ResumeTicket> {
    return requestResumeTicket(this.resumeEndpoint, sessionToken, this.fetchImpl, this.timeoutMs);
  }
}

/** Standalone `POST {baseUrl}/matches/resume-tickets` provider for explicit injection. */
export class HttpResumeTicketProvider implements ResumeTicketProvider {
  private readonly endpoint: string;
  private readonly fetchImpl: TicketFetch | undefined;
  private readonly timeoutMs: number | undefined;

  constructor(options: HttpResumeTicketProviderOptions) {
    parseBaseUrl(options.baseUrl);
    this.endpoint = `${options.baseUrl.replace(/\/+$/, '')}/matches/resume-tickets`;
    this.fetchImpl = options.fetchImpl;
    this.timeoutMs = readTimeoutMs(options.timeoutMs);
  }

  createResumeTicket(sessionToken: string): Promise<ResumeTicket> {
    return requestResumeTicket(this.endpoint, sessionToken, this.fetchImpl, this.timeoutMs);
  }
}

export function createHttpMatchTicketProvider(
  options: HttpMatchTicketProviderOptions,
): HttpMatchTicketProvider {
  return new HttpMatchTicketProvider(options);
}

export function createHttpResumeTicketProvider(
  options: HttpResumeTicketProviderOptions,
): HttpResumeTicketProvider {
  return new HttpResumeTicketProvider(options);
}
