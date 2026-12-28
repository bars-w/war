/**
 * Match-ticket HTTP port and browser/Node fetch adapter.
 *
 * The session token is supplied by the caller (VK or Android guest session
 * already obtained elsewhere), placed only in the Authorization header and
 * never stored, logged, or embedded in thrown error messages.
 */
import {
  MATCH_RULESET_VERSION,
  isInputClass,
  isMatchMode,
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

export interface TicketFetchInit {
  readonly method: 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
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
}

/** `POST {baseUrl}/matches/tickets` implementation with a strict response codec. */
export class HttpMatchTicketProvider implements MatchTicketProvider {
  readonly webSocketUrl: string;
  private readonly endpoint: string;
  private readonly fetchImpl: TicketFetch | undefined;

  constructor(options: HttpMatchTicketProviderOptions) {
    parseBaseUrl(options.baseUrl);
    if (options.wsUrl !== undefined && options.wsUrl.length === 0) {
      throw new TicketError('invalid_request', null);
    }
    this.endpoint = `${options.baseUrl.replace(/\/+$/, '')}/matches/tickets`;
    this.webSocketUrl = options.wsUrl ?? deriveWebSocketUrl(options.baseUrl);
    this.fetchImpl = options.fetchImpl;
  }

  async issue(sessionToken: string, request: MatchTicketRequest): Promise<IssuedMatchTicket> {
    if (typeof sessionToken !== 'string' || sessionToken.trim().length === 0) {
      throw new TicketError('missing_session_token', null);
    }
    if (!validRequest(request)) throw new TicketError('invalid_request', null);
    const fetchImpl: TicketFetch | undefined = this.fetchImpl ?? globalThis.fetch;
    if (typeof fetchImpl !== 'function') throw new TicketError('network_error', null);

    let response: TicketFetchResponse;
    try {
      response = await fetchImpl(this.endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mode: request.mode,
          rulesetVersion: MATCH_RULESET_VERSION,
          inputClass: request.inputClass,
        }),
      });
    } catch {
      throw new TicketError('network_error', null);
    }

    if (!response.ok) {
      let errorCode: TicketHttpErrorCode | 'http_error';
      try {
        const body = await response.text();
        errorCode = readErrorCodeFromPayload(JSON.parse(body) as unknown);
      } catch {
        errorCode = 'http_error';
      }
      throw new TicketError(errorCode, response.status);
    }

    let text: string;
    try {
      text = await response.text();
    } catch {
      throw new TicketError('invalid_response', response.status);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      throw new TicketError('invalid_response', response.status);
    }
    if (!isRecord(parsed)) throw new TicketError('invalid_response', response.status);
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
}

export function createHttpMatchTicketProvider(
  options: HttpMatchTicketProviderOptions,
): HttpMatchTicketProvider {
  return new HttpMatchTicketProvider(options);
}
