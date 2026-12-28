import { describe, expect, it } from 'vitest';

import { AuthService } from '../../src/auth/auth-service';
import { InMemoryAuthRepository } from '../../src/auth/in-memory-auth-repository';
import { generateOpaqueToken, hashOpaqueToken, isOpaqueToken } from '../../src/auth/tokens';
import { InMemoryRatingRepository } from '../../src/in-memory-rating-repository';
import {
  InMemoryMatchTicketStore,
  MATCH_RESUME_TICKET_TTL_SECONDS,
  MATCH_TICKET_TTL_SECONDS,
  MatchTicketService,
  isResumeMatchTicket,
  type ActiveMatchResumeBinding,
  type ConsumeMatchTicketResult,
  type MatchTicketRecord,
  type MatchTicketRequest,
  type MatchTicketStore,
} from '../../src/realtime/match-tickets';

const START = new Date('2026-01-01T00:00:00.000Z');
const LOBBY_REQUEST: MatchTicketRequest = {
  mode: 'duel',
  rulesetVersion: '1',
  inputClass: 'keyboard_mouse',
};
const BINDING_A: ActiveMatchResumeBinding = {
  matchId: 'match-resume-1',
  mode: 'duel',
  rulesetVersion: '1',
  inputClass: 'keyboard_mouse',
  seat: 0,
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

async function fixture(options: { ticketTtlSeconds?: number; sessionTtlSeconds?: number } = {}) {
  let nowMs = START.getTime();
  const ratings = new InMemoryRatingRepository();
  const authRepo = new InMemoryAuthRepository(ratings);
  const authService = new AuthService(authRepo, ratings, {
    sessionTtlSeconds: options.sessionTtlSeconds ?? 3600,
    now: () => new Date(nowMs),
  });
  const store = new RecordingTicketStore();
  const service = new MatchTicketService(store, authService, {
    ttlSeconds: options.ticketTtlSeconds ?? 30,
    now: () => new Date(nowMs),
  });
  const guest = await authService.registerAndroidGuest();
  return {
    authService,
    store,
    service,
    guest,
    now: () => new Date(nowMs),
    advance(seconds: number) {
      nowMs += seconds * 1000;
    },
  };
}

describe('resume tickets: MatchTicketService and store', () => {
  it('issues a one-time hashed resume ticket bound to the player, match, seat and mode', async () => {
    const ctx = await fixture();
    expect(MATCH_RESUME_TICKET_TTL_SECONDS).toBe(30);
    expect(MATCH_RESUME_TICKET_TTL_SECONDS).toBe(MATCH_TICKET_TTL_SECONDS);

    const issued = await ctx.service.issueResumeForSession(ctx.guest.token, BINDING_A);

    expect(issued).not.toBeNull();
    if (issued === null) throw new Error('expected resume ticket');
    expect(issued).toMatchObject({
      kind: 'resume',
      matchId: 'match-resume-1',
      seat: 0,
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
      expiresAt: new Date(START.getTime() + 30_000),
    });
    expect(issued.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(isOpaqueToken(issued.ticket)).toBe(true);
    expect(ctx.store.issued).toHaveLength(1);
    const stored = ctx.store.issued[0];
    expect(stored).toMatchObject({
      kind: 'resume',
      ticketHash: hashOpaqueToken(issued.ticket),
      playerId: ctx.guest.playerId,
      sessionTokenHash: hashOpaqueToken(ctx.guest.token),
      matchId: 'match-resume-1',
      seat: 0,
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
      expiresAt: new Date(START.getTime() + 30_000),
    });
    expect(stored?.ticketHash).not.toBe(issued.ticket);
    expect(JSON.stringify(stored)).not.toContain(issued.ticket);
    expect(JSON.stringify(stored)).not.toContain(ctx.guest.token);
  });

  it('marks lobby and resume kinds so each can only be redeemed as its own kind', async () => {
    const ctx = await fixture();
    const lobby = await ctx.service.issueForSession(ctx.guest.token, LOBBY_REQUEST);
    const resume = await ctx.service.issueResumeForSession(ctx.guest.token, BINDING_A);
    if (lobby === null || resume === null) throw new Error('expected tickets');

    const redeemedLobby = await ctx.service.redeem(lobby.ticket);
    const redeemedResume = await ctx.service.redeem(resume.ticket);

    expect(redeemedLobby).toMatchObject({
      ok: true,
      ticket: { kind: 'lobby', playerId: ctx.guest.playerId, mode: 'duel' },
    });
    if (!redeemedLobby.ok) throw new Error('expected lobby redemption');
    expect(isResumeMatchTicket(redeemedLobby.ticket)).toBe(false);
    expect(redeemedLobby.ticket).not.toHaveProperty('matchId');
    expect(redeemedLobby.ticket).not.toHaveProperty('seat');

    expect(redeemedResume).toMatchObject({
      ok: true,
      ticket: {
        kind: 'resume',
        playerId: ctx.guest.playerId,
        matchId: 'match-resume-1',
        seat: 0,
        mode: 'duel',
        rulesetVersion: '1',
        inputClass: 'keyboard_mouse',
      },
    });
    if (!redeemedResume.ok) throw new Error('expected resume redemption');
    expect(isResumeMatchTicket(redeemedResume.ticket)).toBe(true);
    expect(await ctx.service.redeem(resume.ticket)).toEqual({ ok: false, reason: 'used' });
    expect(await ctx.service.redeem(lobby.ticket)).toEqual({ ok: false, reason: 'used' });
  });

  it('issues independent new resume tickets while active, each single-use, and expires after 30s', async () => {
    const ctx = await fixture();
    const first = await ctx.service.issueResumeForSession(ctx.guest.token, BINDING_A);
    const second = await ctx.service.issueResumeForSession(ctx.guest.token, {
      ...BINDING_A,
      seat: 1,
    });
    if (first === null || second === null) throw new Error('expected tickets');
    expect(first.ticket).not.toBe(second.ticket);

    expect((await ctx.service.redeem(first.ticket)).ok).toBe(true);
    expect(await ctx.service.redeem(first.ticket)).toEqual({ ok: false, reason: 'used' });
    expect((await ctx.service.redeem(second.ticket)).ok).toBe(true);
    expect(await ctx.service.redeem(second.ticket)).toEqual({ ok: false, reason: 'used' });

    const toExpire = await ctx.service.issueResumeForSession(ctx.guest.token, BINDING_A);
    if (toExpire === null) throw new Error('expected ticket');
    ctx.advance(30);
    expect(await ctx.service.redeem(toExpire.ticket)).toEqual({ ok: false, reason: 'expired' });
    expect(await ctx.service.redeem(toExpire.ticket)).toEqual({ ok: false, reason: 'used' });
  });

  it('returns null for invalid/revoked sessions and expires with its issuing session', async () => {
    const ctx = await fixture({ sessionTtlSeconds: 20 });
    expect(await ctx.service.issueResumeForSession('bad', BINDING_A)).toBeNull();
    expect(await ctx.service.issueResumeForSession(generateOpaqueToken(), BINDING_A)).toBeNull();

    const revokedSession = await ctx.authService.recoverAndroidGuest(ctx.guest.recoveryCode);
    if (revokedSession === null) throw new Error('expected recovery session');
    const revokedTicket = await ctx.service.issueResumeForSession(revokedSession.token, BINDING_A);
    if (revokedTicket === null) throw new Error('expected ticket');
    expect(await ctx.authService.revokeSession(revokedSession.token)).toBe(true);
    expect(await ctx.service.redeem(revokedTicket.ticket)).toEqual({
      ok: false,
      reason: 'session_invalid',
    });
    expect(await ctx.service.redeem(revokedTicket.ticket)).toEqual({ ok: false, reason: 'used' });

    const expiring = await ctx.service.issueResumeForSession(ctx.guest.token, BINDING_A);
    if (expiring === null) throw new Error('expected ticket');
    ctx.advance(20);
    expect(await ctx.service.redeem(expiring.ticket)).toEqual({
      ok: false,
      reason: 'session_invalid',
    });
    expect(await ctx.service.issueResumeForSession(ctx.guest.token, BINDING_A)).toBeNull();
  });

  it.each([
    { ...BINDING_A, matchId: '' },
    { ...BINDING_A, matchId: 'bad id with spaces' },
    { ...BINDING_A, matchId: 'x'.repeat(65) },
    { ...BINDING_A, mode: 'siege', seat: 4 },
    { ...BINDING_A, mode: 'duel', seat: 2 },
    { ...BINDING_A, mode: 'duel', seat: -1 },
    { ...BINDING_A, mode: 'duel', seat: 0.5 },
    { ...BINDING_A, mode: 'battle_royale' },
    { ...BINDING_A, rulesetVersion: '2' },
    { ...BINDING_A, inputClass: 'gamepad' },
  ])('rejects invalid resume binding %j', async (binding) => {
    const ctx = await fixture();
    await expect(
      ctx.service.issueResumeForSession(ctx.guest.token, binding as ActiveMatchResumeBinding),
    ).rejects.toThrow(RangeError);
  });

  it('store rejects malformed resume records and lobby records with resume binding', async () => {
    const store = new InMemoryMatchTicketStore();
    const base: MatchTicketRecord = {
      ticketHash: hashOpaqueToken(generateOpaqueToken()),
      playerId: 'guest-a',
      sessionTokenHash: hashOpaqueToken(generateOpaqueToken()),
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
      createdAt: START,
      expiresAt: new Date(START.getTime() + 30_000),
    };
    await expect(store.issue({ ...base, kind: 'resume', seat: 0 })).rejects.toThrow(RangeError);
    await expect(store.issue({ ...base, kind: 'resume', matchId: 'match-x', seat: 2 })).rejects.toThrow(
      RangeError,
    );
    await expect(store.issue({ ...base, kind: 'lobby', matchId: 'match-x', seat: 0 })).rejects.toThrow(
      RangeError,
    );
    await expect(store.issue({ ...base, kind: 'other' as unknown as 'lobby' })).rejects.toThrow(RangeError);
  });
});
