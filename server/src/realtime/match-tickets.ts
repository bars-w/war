/**
 * Short-lived single-use match tickets. A ticket is a bearer capability for
 * the WebSocket handshake, issued only to an active bearer session and bound
 * to that session, player and lobby scope (mode, rulesetVersion, inputClass).
 * Only the SHA-256 hex digest of the random 32-byte ticket is stored.
 *
 * This slice uses InMemoryMatchTicketStore (single process). MatchTicketStore
 * is the port for a future PostgreSQL-backed multi-instance implementation.
 */
import type { AuthService } from '../auth/auth-service';
import { generateOpaqueToken, hashOpaqueToken, isOpaqueToken, isSha256Hex } from '../auth/tokens';
import { assertAuthHash, assertInternalPlayerId, assertSessionWindow } from '../auth/validation';

export const MATCH_RULESET_VERSION = '1' as const;
export const MATCH_TICKET_TTL_SECONDS = 30;

export type MatchRulesetVersion = typeof MATCH_RULESET_VERSION;
export type MatchMode = 'duel' | 'siege';
export type InputClass = 'keyboard_mouse' | 'touch';

export const MAX_PLAYERS_BY_MODE: Readonly<Record<MatchMode, number>> = Object.freeze({
  duel: 2,
  siege: 4,
});

export interface MatchTicketRequest {
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
}

export function isMatchMode(value: unknown): value is MatchMode {
  return value === 'duel' || value === 'siege';
}

export function isInputClass(value: unknown): value is InputClass {
  return value === 'keyboard_mouse' || value === 'touch';
}

const TICKET_REQUEST_KEYS: ReadonlySet<string> = new Set(['mode', 'rulesetVersion', 'inputClass']);

/** Strictly validates the HTTP/realtime lobby scope: exactly three known fields and allowed values. */
export function parseMatchTicketRequest(value: unknown): MatchTicketRequest | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Readonly<Record<string, unknown>>;
  const keys = Object.keys(record);
  if (keys.length !== TICKET_REQUEST_KEYS.size || keys.some((key) => !TICKET_REQUEST_KEYS.has(key))) {
    return null;
  }
  const mode = record.mode;
  const rulesetVersion = record.rulesetVersion;
  const inputClass = record.inputClass;
  if (!isMatchMode(mode) || rulesetVersion !== MATCH_RULESET_VERSION || !isInputClass(inputClass)) {
    return null;
  }
  return { mode, rulesetVersion: MATCH_RULESET_VERSION, inputClass };
}

export interface MatchTicketRecord {
  readonly ticketHash: string;
  readonly playerId: string;
  /** SHA-256 of the session token that requested the ticket; used to re-check revocation/expiry. */
  readonly sessionTokenHash: string;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

export type ConsumeMatchTicketResult =
  | { readonly ok: true; readonly ticket: MatchTicketRecord }
  | { readonly ok: false; readonly reason: 'invalid' | 'unknown' | 'used' | 'expired' };

export interface MatchTicketStore {
  issue(ticket: MatchTicketRecord): Promise<void>;
  /**
   * Atomically consumes an unused, unexpired ticket. A successful or
   * session-invalid redemption always spends the ticket; expiration also
   * spends it. Subsequent calls report `used`.
   */
  consume(ticketHash: string, now: Date): Promise<ConsumeMatchTicketResult>;
}

interface StoredTicket extends MatchTicketRecord {
  usedAt: Date | null;
}

function cloneDate(value: Date): Date {
  return new Date(value.getTime());
}

function toTicketRecord(stored: StoredTicket): MatchTicketRecord {
  return {
    ticketHash: stored.ticketHash,
    playerId: stored.playerId,
    sessionTokenHash: stored.sessionTokenHash,
    mode: stored.mode,
    rulesetVersion: stored.rulesetVersion,
    inputClass: stored.inputClass,
    createdAt: cloneDate(stored.createdAt),
    expiresAt: cloneDate(stored.expiresAt),
  };
}

function validateTicketRecord(ticket: MatchTicketRecord): void {
  assertAuthHash(ticket.ticketHash, 'ticketHash');
  assertAuthHash(ticket.sessionTokenHash, 'sessionTokenHash');
  assertInternalPlayerId(ticket.playerId);
  if (
    !isMatchMode(ticket.mode) ||
    ticket.rulesetVersion !== MATCH_RULESET_VERSION ||
    !isInputClass(ticket.inputClass)
  ) {
    throw new RangeError('ticket: invalid mode/rulesetVersion/inputClass');
  }
  assertSessionWindow(ticket.createdAt, ticket.expiresAt);
}

/** Single-process store for tests, local runs and the current one-instance gateway. */
export class InMemoryMatchTicketStore implements MatchTicketStore {
  private readonly tickets = new Map<string, StoredTicket>();

  issue(ticket: MatchTicketRecord): Promise<void> {
    validateTicketRecord(ticket);
    if (this.tickets.has(ticket.ticketHash)) {
      return Promise.reject(new Error('Match ticket hash collision'));
    }
    this.tickets.set(ticket.ticketHash, {
      ticketHash: ticket.ticketHash,
      playerId: ticket.playerId,
      sessionTokenHash: ticket.sessionTokenHash,
      mode: ticket.mode,
      rulesetVersion: ticket.rulesetVersion,
      inputClass: ticket.inputClass,
      createdAt: cloneDate(ticket.createdAt),
      expiresAt: cloneDate(ticket.expiresAt),
      usedAt: null,
    });
    return Promise.resolve();
  }

  consume(ticketHash: string, now: Date): Promise<ConsumeMatchTicketResult> {
    if (!isSha256Hex(ticketHash) || !(now instanceof Date) || !Number.isFinite(now.getTime())) {
      return Promise.resolve({ ok: false, reason: 'invalid' });
    }
    const stored = this.tickets.get(ticketHash);
    if (stored === undefined) return Promise.resolve({ ok: false, reason: 'unknown' });
    if (stored.usedAt !== null) return Promise.resolve({ ok: false, reason: 'used' });
    if (now.getTime() >= stored.expiresAt.getTime()) {
      stored.usedAt = cloneDate(now);
      return Promise.resolve({ ok: false, reason: 'expired' });
    }
    stored.usedAt = cloneDate(now);
    return Promise.resolve({ ok: true, ticket: toTicketRecord(stored) });
  }
}

export interface MatchTicketServiceOptions {
  /** Ticket lifetime in seconds. Default 30. */
  readonly ttlSeconds?: number;
  readonly now?: () => Date;
  readonly generateTicket?: () => string;
}

export interface IssuedMatchTicket extends MatchTicketRequest {
  /** Raw opaque ticket returned once to the caller. Only its SHA-256 is stored. */
  readonly ticket: string;
  readonly expiresAt: Date;
}

export type RedeemMatchTicketResult =
  | { readonly ok: true; readonly ticket: MatchTicketRecord }
  | {
      readonly ok: false;
      readonly reason: 'invalid' | 'unknown' | 'used' | 'expired' | 'session_invalid';
    };

export class MatchTicketService {
  private readonly ttlSeconds: number;
  private readonly now: () => Date;
  private readonly generateTicket: () => string;

  constructor(
    private readonly store: MatchTicketStore,
    private readonly auth: AuthService,
    options: MatchTicketServiceOptions = {},
  ) {
    const ttl = options.ttlSeconds ?? MATCH_TICKET_TTL_SECONDS;
    if (!Number.isSafeInteger(ttl) || ttl <= 0 || ttl > Math.floor(Number.MAX_SAFE_INTEGER / 1000)) {
      throw new RangeError('ttlSeconds must be a positive safe integer');
    }
    this.ttlSeconds = ttl;
    this.now = options.now ?? (() => new Date());
    this.generateTicket = options.generateTicket ?? generateOpaqueToken;
  }

  private currentTime(): Date {
    const value = this.now();
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
      throw new RangeError('clock returned an invalid Date');
    }
    return new Date(value.getTime());
  }

  /** Returns null when the session token is missing, unknown, expired or revoked. */
  async issueForSession(
    sessionToken: string,
    request: MatchTicketRequest,
  ): Promise<IssuedMatchTicket | null> {
    if (!isOpaqueToken(sessionToken)) return null;
    const validRequest = parseMatchTicketRequest(request);
    if (validRequest === null) throw new RangeError('Invalid match ticket request');
    const session = await this.auth.authenticateSession(sessionToken);
    if (session === null) return null;
    const now = this.currentTime();
    const expiresAt = new Date(now.getTime() + this.ttlSeconds * 1000);
    const rawTicket = this.generateTicket();
    await this.store.issue({
      ticketHash: hashOpaqueToken(rawTicket),
      playerId: session.playerId,
      sessionTokenHash: hashOpaqueToken(sessionToken),
      mode: validRequest.mode,
      rulesetVersion: validRequest.rulesetVersion,
      inputClass: validRequest.inputClass,
      createdAt: now,
      expiresAt,
    });
    return {
      ticket: rawTicket,
      mode: validRequest.mode,
      rulesetVersion: validRequest.rulesetVersion,
      inputClass: validRequest.inputClass,
      expiresAt,
    };
  }

  /**
   * Atomically spends the ticket, then re-checks that its issuing session is
   * still active. Any ticket failure or a revoked/expired issuing session is
   * rejected; the ticket is never reusable.
   */
  async redeem(ticket: string): Promise<RedeemMatchTicketResult> {
    if (!isOpaqueToken(ticket)) return { ok: false, reason: 'invalid' };
    const consumed = await this.store.consume(hashOpaqueToken(ticket), this.currentTime());
    if (!consumed.ok) return consumed;
    const sessionActive = await this.auth.isSessionActiveHash(consumed.ticket.sessionTokenHash);
    if (!sessionActive) return { ok: false, reason: 'session_invalid' };
    return { ok: true, ticket: consumed.ticket };
  }
}
