/**
 * Short-lived single-use match tickets. A ticket is a bearer capability for
 * the WebSocket handshake, issued only to an active bearer session. There are
 * two kinds: lobby tickets bound to the requested room scope (mode,
 * rulesetVersion, inputClass), and resume tickets bound to an active match
 * (matchId, seat, mode, rulesetVersion, inputClass). The kind is server-side
 * and cannot be changed by the client. Only the SHA-256 hex digest of the
 * random 32-byte ticket is stored.
 *
 * This slice uses InMemoryMatchTicketStore (single process). MatchTicketStore
 * is the port for a future PostgreSQL-backed multi-instance implementation.
 */
import type { AuthService } from '../auth/auth-service';
import { generateOpaqueToken, hashOpaqueToken, isOpaqueToken, isSha256Hex } from '../auth/tokens';
import { assertAuthHash, assertInternalPlayerId, assertSessionWindow } from '../auth/validation';

export const MATCH_RULESET_VERSION = '1' as const;
export const MATCH_TICKET_TTL_SECONDS = 30;
export const MATCH_RESUME_TICKET_TTL_SECONDS = MATCH_TICKET_TTL_SECONDS;

export type MatchRulesetVersion = typeof MATCH_RULESET_VERSION;
export type MatchMode = 'duel' | 'siege';
export type InputClass = 'keyboard_mouse' | 'touch';

export const MAX_PLAYERS_BY_MODE: Readonly<Record<MatchMode, number>> = Object.freeze({
  duel: 2,
  siege: 4,
});

export type MatchTicketKind = 'lobby' | 'resume';

const MATCH_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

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

/** Server-resolved binding for a player who is currently a participant in an active match. */
export interface ActiveMatchResumeBinding {
  readonly matchId: string;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
  readonly seat: number;
}

export type ActiveMatchLookup = (playerId: string) => ActiveMatchResumeBinding | null;

export function isValidActiveMatchResumeBinding(value: ActiveMatchResumeBinding): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as unknown as Readonly<Record<string, unknown>>;
  if (typeof record.matchId !== 'string' || !MATCH_ID_PATTERN.test(record.matchId)) return false;
  if (!isMatchMode(record.mode)) return false;
  if (record.rulesetVersion !== MATCH_RULESET_VERSION) return false;
  if (!isInputClass(record.inputClass)) return false;
  const seat = record.seat;
  return (
    typeof seat === 'number' &&
    Number.isSafeInteger(seat) &&
    seat >= 0 &&
    seat < MAX_PLAYERS_BY_MODE[record.mode]
  );
}

export interface MatchTicketRecord {
  readonly ticketHash: string;
  readonly playerId: string;
  /** SHA-256 of the session token that requested the ticket; used to re-check revocation/expiry. */
  readonly sessionTokenHash: string;
  /**
   * Ticket kind. Optional for backwards compatibility with legacy lobby
   * records/tests; omitted means `lobby`. Stored/returned tickets are normalized.
   */
  readonly kind?: MatchTicketKind;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
  /** Resume tickets only: active match binding. */
  readonly matchId?: string;
  /** Resume tickets only: kernel seat 0..N-1. */
  readonly seat?: number;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

/** Narrowed resume record returned by redeem for `kind === 'resume'`. */
export interface ResumeMatchTicketRecord extends MatchTicketRecord {
  readonly kind: 'resume';
  readonly matchId: string;
  readonly seat: number;
}

/** Narrowed lobby record (`kind` omitted on legacy records is treated as lobby). */
export interface LobbyMatchTicketRecord extends MatchTicketRecord {
  readonly kind?: 'lobby';
  readonly matchId?: undefined;
  readonly seat?: undefined;
}

export function isResumeMatchTicket(ticket: MatchTicketRecord): ticket is ResumeMatchTicketRecord {
  return ticket.kind === 'resume' && typeof ticket.matchId === 'string' && typeof ticket.seat === 'number';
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

interface StoredTicket {
  readonly ticketHash: string;
  readonly playerId: string;
  readonly sessionTokenHash: string;
  readonly kind: MatchTicketKind;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
  readonly matchId?: string;
  readonly seat?: number;
  readonly createdAt: Date;
  readonly expiresAt: Date;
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
    kind: stored.kind,
    mode: stored.mode,
    rulesetVersion: stored.rulesetVersion,
    inputClass: stored.inputClass,
    ...(stored.kind === 'resume' && stored.matchId !== undefined && stored.seat !== undefined
      ? { matchId: stored.matchId, seat: stored.seat }
      : {}),
    createdAt: cloneDate(stored.createdAt),
    expiresAt: cloneDate(stored.expiresAt),
  };
}

function validateTicketRecord(ticket: MatchTicketRecord): MatchTicketKind {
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
  const kind = ticket.kind ?? 'lobby';
  if (kind !== 'lobby' && kind !== 'resume') {
    throw new RangeError('ticket: invalid kind');
  }
  if (kind === 'lobby') {
    if (ticket.matchId !== undefined || ticket.seat !== undefined) {
      throw new RangeError('ticket: lobby ticket must not carry resume binding');
    }
  } else {
    if (typeof ticket.matchId !== 'string' || !MATCH_ID_PATTERN.test(ticket.matchId)) {
      throw new RangeError('ticket: invalid resume matchId');
    }
    if (
      typeof ticket.seat !== 'number' ||
      !Number.isSafeInteger(ticket.seat) ||
      ticket.seat < 0 ||
      ticket.seat >= MAX_PLAYERS_BY_MODE[ticket.mode]
    ) {
      throw new RangeError('ticket: invalid resume seat');
    }
  }
  assertSessionWindow(ticket.createdAt, ticket.expiresAt);
  return kind;
}

/** Single-process store for tests, local runs and the current one-instance gateway. */
export class InMemoryMatchTicketStore implements MatchTicketStore {
  private readonly tickets = new Map<string, StoredTicket>();

  issue(ticket: MatchTicketRecord): Promise<void> {
    let kind: MatchTicketKind;
    try {
      kind = validateTicketRecord(ticket);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error('invalid match ticket'));
    }
    if (this.tickets.has(ticket.ticketHash)) {
      return Promise.reject(new Error('Match ticket hash collision'));
    }
    this.tickets.set(ticket.ticketHash, {
      ticketHash: ticket.ticketHash,
      playerId: ticket.playerId,
      sessionTokenHash: ticket.sessionTokenHash,
      kind,
      mode: ticket.mode,
      rulesetVersion: ticket.rulesetVersion,
      inputClass: ticket.inputClass,
      ...(kind === 'resume' ? { matchId: ticket.matchId, seat: ticket.seat } : {}),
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
  /** Ticket lifetime in seconds for both lobby and resume tickets. Default 30. */
  readonly ttlSeconds?: number;
  readonly now?: () => Date;
  readonly generateTicket?: () => string;
}

export interface IssuedMatchTicket extends MatchTicketRequest {
  /** Raw opaque ticket returned once to the caller. Only its SHA-256 is stored. */
  readonly ticket: string;
  readonly expiresAt: Date;
}

export interface IssuedResumeMatchTicket {
  readonly kind: 'resume';
  /** Raw opaque ticket returned once to the caller. Only its SHA-256 is stored. */
  readonly ticket: string;
  readonly matchId: string;
  readonly seat: number;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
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
      kind: 'lobby',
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
   * Issues a single-use resume ticket bound to an already server-resolved
   * active match seat. The HTTP layer must resolve `binding` from the
   * authenticated player's active match; callers cannot supply matchId/seat.
   * Returns null for missing/unknown/expired/revoked sessions.
   */
  async issueResumeForSession(
    sessionToken: string,
    binding: ActiveMatchResumeBinding,
  ): Promise<IssuedResumeMatchTicket | null> {
    if (!isOpaqueToken(sessionToken)) return null;
    if (!isValidActiveMatchResumeBinding(binding)) {
      throw new RangeError('Invalid resume ticket binding');
    }
    const session = await this.auth.authenticateSession(sessionToken);
    if (session === null) return null;
    const now = this.currentTime();
    const expiresAt = new Date(now.getTime() + this.ttlSeconds * 1000);
    const rawTicket = this.generateTicket();
    await this.store.issue({
      kind: 'resume',
      ticketHash: hashOpaqueToken(rawTicket),
      playerId: session.playerId,
      sessionTokenHash: hashOpaqueToken(sessionToken),
      mode: binding.mode,
      rulesetVersion: binding.rulesetVersion,
      inputClass: binding.inputClass,
      matchId: binding.matchId,
      seat: binding.seat,
      createdAt: now,
      expiresAt,
    });
    return {
      kind: 'resume',
      ticket: rawTicket,
      matchId: binding.matchId,
      seat: binding.seat,
      mode: binding.mode,
      rulesetVersion: binding.rulesetVersion,
      inputClass: binding.inputClass,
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
