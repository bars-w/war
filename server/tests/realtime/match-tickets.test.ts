import { describe, expect, it } from 'vitest';

import { AuthService } from '../../src/auth/auth-service';
import { InMemoryAuthRepository } from '../../src/auth/in-memory-auth-repository';
import { generateOpaqueToken, hashOpaqueToken, isOpaqueToken } from '../../src/auth/tokens';
import { InMemoryRatingRepository } from '../../src/in-memory-rating-repository';
import {
  InMemoryMatchTicketStore,
  MATCH_RULESET_VERSION,
  MATCH_TICKET_TTL_SECONDS,
  MatchTicketService,
  parseMatchTicketRequest,
  type ConsumeMatchTicketResult,
  type MatchTicketRecord,
  type MatchTicketRequest,
  type MatchTicketStore,
} from '../../src/realtime/match-tickets';

const START = new Date('2026-01-01T00:00:00.000Z');
const VALID_REQUEST: MatchTicketRequest = {
  mode: 'duel',
  rulesetVersion: '1',
  inputClass: 'keyboard_mouse',
};

class RecordingTicketStore implements MatchTicketStore {
  readonly inner = new InMemoryMatchTicketStore();
  readonly issued: MatchTicketRecord[] = [];

  issue(ticket: MatchTicketRecord): Promise<void> {
    this.issued.push(ticket);
    return this.inner.issue(ticket);
  }

  consume(ticketHash: string, now: Date): Promise<ConsumeMatchTicketResult> {
    return this.inner.consume(ticketHash, now);
  }
}

interface TicketContext {
  readonly ratings: InMemoryRatingRepository;
  readonly authRepo: InMemoryAuthRepository;
  readonly authService: AuthService;
  readonly store: InMemoryMatchTicketStore;
  readonly service: MatchTicketService;
  advance(seconds: number): void;
  now(): Date;
}

function createContext(
  options: { ticketTtlSeconds?: number; sessionTtlSeconds?: number; store?: InMemoryMatchTicketStore } = {},
): TicketContext {
  let nowMs = START.getTime();
  const ratings = new InMemoryRatingRepository();
  const authRepo = new InMemoryAuthRepository(ratings);
  const authService = new AuthService(authRepo, ratings, {
    sessionTtlSeconds: options.sessionTtlSeconds ?? 3600,
    now: () => new Date(nowMs),
  });
  const store = options.store ?? new InMemoryMatchTicketStore();
  const service = new MatchTicketService(store, authService, {
    ttlSeconds: options.ticketTtlSeconds ?? 30,
    now: () => new Date(nowMs),
  });
  return {
    ratings,
    authRepo,
    authService,
    store,
    service,
    advance(seconds: number) {
      nowMs += seconds * 1000;
    },
    now: () => new Date(nowMs),
  };
}

describe('match ticket request validation', () => {
  it.each([
    ['duel', 'keyboard_mouse'],
    ['duel', 'touch'],
    ['siege', 'keyboard_mouse'],
    ['siege', 'touch'],
  ] as const)('accepts exact %s/%s body', (mode, inputClass) => {
    expect(
      parseMatchTicketRequest({
        mode,
        rulesetVersion: '1',
        inputClass,
      }),
    ).toEqual({ mode, rulesetVersion: '1', inputClass });
  });

  it.each([
    null,
    'duel',
    [],
    42,
    {},
    { mode: 'duel', rulesetVersion: '1' },
    { mode: 'duel', inputClass: 'touch' },
    { mode: 'duel', rulesetVersion: '1', inputClass: 'touch', extra: true },
    JSON.parse('{"mode":"duel","rulesetVersion":"1","inputClass":"touch","__proto__":"x"}') as unknown,
    { mode: 'battle_royale', rulesetVersion: '1', inputClass: 'touch' },
    { mode: 'duel', rulesetVersion: '2', inputClass: 'touch' },
    { mode: 'duel', rulesetVersion: 1, inputClass: 'touch' },
    { mode: 'duel', rulesetVersion: '1', inputClass: 'gamepad' },
    { mode: 'duel', rulesetVersion: '1', inputClass: 1 },
  ])('rejects malformed body %j', (value) => {
    expect(parseMatchTicketRequest(value)).toBeNull();
  });
});

describe('InMemoryMatchTicketStore and MatchTicketService', () => {
  it('issues an opaque 30-second ticket bound to player, session and lobby scope, storing only its hash', async () => {
    const recording = new RecordingTicketStore();
    const ctx = createContext({ store: recording.inner });
    const service = new MatchTicketService(recording, ctx.authService, {
      now: () => ctx.now(),
    });
    const guest = await ctx.authService.registerAndroidGuest();

    const issued = await service.issueForSession(guest.token, VALID_REQUEST);

    expect(issued).not.toBeNull();
    if (issued === null) throw new Error('expected ticket');
    expect(MATCH_TICKET_TTL_SECONDS).toBe(30);
    expect(MATCH_RULESET_VERSION).toBe('1');
    expect(issued.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(isOpaqueToken(issued.ticket)).toBe(true);
    expect(issued).toMatchObject({
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
      expiresAt: new Date(START.getTime() + 30 * 1000),
    });
    expect(recording.issued).toHaveLength(1);
    const stored = recording.issued[0];
    expect(stored).toMatchObject({
      ticketHash: hashOpaqueToken(issued.ticket),
      playerId: guest.playerId,
      sessionTokenHash: hashOpaqueToken(guest.token),
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
      expiresAt: new Date(START.getTime() + 30 * 1000),
    });
    expect(stored?.ticketHash).not.toBe(issued.ticket);
    expect(stored?.sessionTokenHash).not.toBe(guest.token);
    expect(JSON.stringify(stored)).not.toContain(issued.ticket);
    expect(JSON.stringify(stored)).not.toContain(guest.token);
  });

  it('does not issue tickets for missing, unknown, expired or revoked sessions', async () => {
    const ctx = createContext({ sessionTtlSeconds: 100 });
    const guest = await ctx.authService.registerAndroidGuest();
    const unknown = generateOpaqueToken();

    expect(await ctx.service.issueForSession('', VALID_REQUEST)).toBeNull();
    expect(await ctx.service.issueForSession('bad', VALID_REQUEST)).toBeNull();
    expect(await ctx.service.issueForSession(unknown, VALID_REQUEST)).toBeNull();
    expect(await ctx.service.issueForSession(guest.token, VALID_REQUEST)).not.toBeNull();

    const active = await ctx.authService.recoverAndroidGuest(guest.recoveryCode);
    if (active === null) throw new Error('expected recovery session');
    expect(await ctx.authService.revokeSession(active.token)).toBe(true);
    expect(await ctx.service.issueForSession(active.token, VALID_REQUEST)).toBeNull();

    ctx.advance(100);
    expect(await ctx.service.issueForSession(guest.token, VALID_REQUEST)).toBeNull();
  });

  it('redeems a ticket exactly once and returns its immutable binding', async () => {
    const ctx = createContext();
    const guest = await ctx.authService.registerAndroidGuest();
    const issued = await ctx.service.issueForSession(guest.token, {
      mode: 'siege',
      rulesetVersion: '1',
      inputClass: 'touch',
    });
    if (issued === null) throw new Error('expected ticket');

    const first = await ctx.service.redeem(issued.ticket);
    const second = await ctx.service.redeem(issued.ticket);

    expect(first).toMatchObject({
      ok: true,
      ticket: {
        playerId: guest.playerId,
        sessionTokenHash: hashOpaqueToken(guest.token),
        mode: 'siege',
        rulesetVersion: '1',
        inputClass: 'touch',
        expiresAt: issued.expiresAt,
      },
    });
    expect(second).toEqual({ ok: false, reason: 'used' });
  });

  it('consumes a ticket atomically under concurrent redemption attempts', async () => {
    const ctx = createContext();
    const guest = await ctx.authService.registerAndroidGuest();
    const issued = await ctx.service.issueForSession(guest.token, VALID_REQUEST);
    if (issued === null) throw new Error('expected ticket');

    const results = await Promise.all([
      ctx.service.redeem(issued.ticket),
      ctx.service.redeem(issued.ticket),
      ctx.service.redeem(issued.ticket),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok && result.reason === 'used')).toHaveLength(2);
  });

  it('distinguishes malformed, unknown, expired and session-invalid tickets', async () => {
    const ctx = createContext({ ticketTtlSeconds: 30 });
    const guest = await ctx.authService.registerAndroidGuest();

    expect(await ctx.service.redeem('')).toEqual({ ok: false, reason: 'invalid' });
    expect(await ctx.service.redeem('not-a-ticket')).toEqual({ ok: false, reason: 'invalid' });
    expect(await ctx.service.redeem(generateOpaqueToken())).toEqual({ ok: false, reason: 'unknown' });

    const expiring = await ctx.service.issueForSession(guest.token, VALID_REQUEST);
    if (expiring === null) throw new Error('expected ticket');
    ctx.advance(29);
    expect((await ctx.service.redeem(expiring.ticket)).ok).toBe(true);

    const toExpire = await ctx.service.issueForSession(guest.token, VALID_REQUEST);
    if (toExpire === null) throw new Error('expected ticket');
    ctx.advance(30);
    expect(await ctx.service.redeem(toExpire.ticket)).toEqual({ ok: false, reason: 'expired' });
    expect(await ctx.service.redeem(toExpire.ticket)).toEqual({ ok: false, reason: 'used' });

    const revokedSession = await ctx.authService.recoverAndroidGuest(guest.recoveryCode);
    if (revokedSession === null) throw new Error('expected recovery session');
    const revokedTicket = await ctx.service.issueForSession(revokedSession.token, VALID_REQUEST);
    if (revokedTicket === null) throw new Error('expected ticket');
    expect(await ctx.authService.revokeSession(revokedSession.token)).toBe(true);
    expect(await ctx.service.redeem(revokedTicket.ticket)).toEqual({
      ok: false,
      reason: 'session_invalid',
    });
    expect(await ctx.service.redeem(revokedTicket.ticket)).toEqual({ ok: false, reason: 'used' });
  });

  it('rejects a ticket whose session expires before the ticket is redeemed', async () => {
    const ctx = createContext({ sessionTtlSeconds: 10, ticketTtlSeconds: 30 });
    const guest = await ctx.authService.registerAndroidGuest();
    const issued = await ctx.service.issueForSession(guest.token, VALID_REQUEST);
    if (issued === null) throw new Error('expected ticket');

    ctx.advance(10);
    expect(await ctx.service.redeem(issued.ticket)).toEqual({ ok: false, reason: 'session_invalid' });
  });

  it('validates ticket TTL options', () => {
    const ratings = new InMemoryRatingRepository();
    const authService = new AuthService(new InMemoryAuthRepository(ratings), ratings);
    const store = new InMemoryMatchTicketStore();
    for (const ttl of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new MatchTicketService(store, authService, { ttlSeconds: ttl })).toThrow(RangeError);
    }
  });
});
