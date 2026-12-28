import { describe, expect, it } from 'vitest';

import {
  OPAQUE_TOKEN_BYTES,
  OPAQUE_TOKEN_LENGTH,
  generateOpaqueToken,
  hashOpaqueToken,
  isOpaqueToken,
} from '../../src/auth/tokens';
import { AuthService, type AuthServiceOptions } from '../../src/auth/auth-service';
import { InMemoryAuthRepository } from '../../src/auth/in-memory-auth-repository';
import type { VerifiedVkLaunchParams } from '../../src/auth/vk-launch-params';
import { InMemoryRatingRepository } from '../../src/in-memory-rating-repository';

const START = new Date('2026-01-01T00:00:00.000Z');

function vkLaunch(vkUserId = 494075): VerifiedVkLaunchParams {
  return {
    vk_user_id: vkUserId,
    vk_app_id: 6736218,
    vk_ts: 1_700_000_000,
    vk_platform: 'android',
    vk_language: 'ru',
    params: Object.freeze({
      vk_user_id: String(vkUserId),
      vk_app_id: '6736218',
      vk_ts: '1700000000',
      vk_platform: 'android',
      vk_language: 'ru',
    }),
  };
}

interface TestContext {
  readonly ratings: InMemoryRatingRepository;
  readonly repo: InMemoryAuthRepository;
  readonly service: AuthService;
  advance(seconds: number): void;
  now(): Date;
}

function createContext(
  options: {
    ttlSeconds?: number;
    tokens?: string[];
    playerIds?: string[];
  } = {},
): TestContext {
  let nowMs = START.getTime();
  const ratings = new InMemoryRatingRepository();
  const repo = new InMemoryAuthRepository(ratings);
  const pendingTokens = options.tokens === undefined ? null : [...options.tokens];
  const pendingPlayerIds = options.playerIds === undefined ? null : [...options.playerIds];
  const serviceOptions: AuthServiceOptions = {
    sessionTtlSeconds: options.ttlSeconds ?? 3600,
    now: () => new Date(nowMs),
    generateToken:
      pendingTokens === null
        ? undefined
        : () => {
            const next = pendingTokens.shift();
            if (next === undefined) throw new Error('test token queue exhausted');
            return next;
          },
    generatePlayerId:
      pendingPlayerIds === null
        ? undefined
        : () => {
            const next = pendingPlayerIds.shift();
            if (next === undefined) throw new Error('test player id queue exhausted');
            return next;
          },
  };
  return {
    ratings,
    repo,
    service: new AuthService(repo, ratings, serviceOptions),
    advance(seconds: number) {
      nowMs += seconds * 1000;
    },
    now: () => new Date(nowMs),
  };
}

describe('opaque tokens', () => {
  it('generates 256-bit base64url tokens without padding', () => {
    const first = generateOpaqueToken();
    const second = generateOpaqueToken();

    expect(OPAQUE_TOKEN_BYTES).toBe(32);
    expect(OPAQUE_TOKEN_LENGTH).toBe(43);
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(first, 'base64url')).toHaveLength(32);
    expect(isOpaqueToken(first)).toBe(true);
    expect(isOpaqueToken(second)).toBe(true);
    expect(first).not.toBe(second);
  });

  it('hashes tokens with SHA-256 hex and rejects malformed token formats', () => {
    expect(hashOpaqueToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(hashOpaqueToken(generateOpaqueToken())).toMatch(/^[0-9a-f]{64}$/);
    for (const malformed of ['', 'short', `${generateOpaqueToken()}=`, 'x'.repeat(42), '!'.repeat(43)]) {
      expect(isOpaqueToken(malformed)).toBe(false);
    }
  });
});

describe('InMemoryAuthRepository account linking', () => {
  it('creates the internal VK player once and reports createdAccount only for the first link', async () => {
    const ratings = new InMemoryRatingRepository();
    const repo = new InMemoryAuthRepository(ratings);
    const now = START;
    const expiresAt = new Date(START.getTime() + 3600 * 1000);
    const firstHash = hashOpaqueToken(generateOpaqueToken());
    const secondHash = hashOpaqueToken(generateOpaqueToken());

    const first = await repo.createVkSession({ vkUserId: 494075, tokenHash: firstHash, now, expiresAt });
    const second = await repo.createVkSession({ vkUserId: 494075, tokenHash: secondHash, now, expiresAt });

    expect(first).toEqual({ playerId: 'vk-494075', createdAccount: true });
    expect(second).toEqual({ playerId: 'vk-494075', createdAccount: false });
    expect(await ratings.getPlayer('vk-494075')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(await repo.findActiveSession({ tokenHash: firstHash, now })).toEqual({
      playerId: 'vk-494075',
      provider: 'vk',
      expiresAt,
    });
    expect(await repo.findActiveSession({ tokenHash: secondHash, now })).toEqual({
      playerId: 'vk-494075',
      provider: 'vk',
      expiresAt,
    });
  });
});

describe('AuthService: VK launch exchange', () => {
  it('exchanges verified launch params for an opaque session bound to one internal player', async () => {
    const ctx = createContext({ ttlSeconds: 3600 });

    const session = await ctx.service.signInVk(vkLaunch(494075));

    expect(session.playerId).toBe('vk-494075');
    expect(session.expiresAt).toEqual(new Date(START.getTime() + 3600 * 1000));
    expect(isOpaqueToken(session.token)).toBe(true);
    expect(await ctx.ratings.getPlayer('vk-494075')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(await ctx.service.authenticateSession(session.token)).toEqual({
      playerId: 'vk-494075',
      provider: 'vk',
      expiresAt: session.expiresAt,
    });
    expect(await ctx.service.getCurrentPlayer(session.token)).toEqual({
      playerId: 'vk-494075',
      rating: 1000,
    });
  });

  it('reuses the internal VK player across sign-ins and never resets ladder progress', async () => {
    const ctx = createContext();
    const first = await ctx.service.signInVk(vkLaunch());
    await ctx.ratings.registerPlayer('rival');
    const applied = await ctx.ratings.applyRatedMatch({
      matchId: 'vk-duel-1',
      rulesetVersion: 1,
      players: { a: 'vk-494075', b: 'rival' },
      outcome: 'A',
      rated: true,
    });
    expect(applied.ok).toBe(true);
    const progress = await ctx.ratings.getPlayer('vk-494075');
    expect(progress).toEqual({ rating: 1016, matchesPlayed: 1 });

    const second = await ctx.service.signInVk(vkLaunch());

    expect(second.playerId).toBe('vk-494075');
    expect(second.token).not.toBe(first.token);
    expect(await ctx.service.getCurrentPlayer(second.token)).toEqual({
      playerId: 'vk-494075',
      rating: 1016,
    });
    expect(await ctx.service.authenticateSession(first.token)).not.toBeNull();
    expect(await ctx.service.getCurrentPlayer(first.token)).toEqual({
      playerId: 'vk-494075',
      rating: 1016,
    });
  });

  it('expires and revokes VK sessions independently', async () => {
    const ctx = createContext({ ttlSeconds: 100 });
    const session = await ctx.service.signInVk(vkLaunch());

    ctx.advance(99);
    expect(await ctx.service.authenticateSession(session.token)).not.toBeNull();
    ctx.advance(1);
    expect(await ctx.service.authenticateSession(session.token)).toBeNull();
    expect(await ctx.service.getCurrentPlayer(session.token)).toBeNull();

    const fresh = await ctx.service.signInVk(vkLaunch());
    expect(await ctx.service.revokeSession(fresh.token)).toBe(true);
    expect(await ctx.service.revokeSession(fresh.token)).toBe(false);
    expect(await ctx.service.authenticateSession(fresh.token)).toBeNull();
    expect(await ctx.service.getCurrentPlayer(fresh.token)).toBeNull();
  });
});

describe('AuthService: Android guest and recovery', () => {
  it('registers a guest account, returns token and recovery code once, and exposes its rating', async () => {
    const ctx = createContext();
    const guest = await ctx.service.registerAndroidGuest();

    expect(guest.playerId).toMatch(/^guest-[0-9a-f-]{36}$/);
    expect(isOpaqueToken(guest.token)).toBe(true);
    expect(isOpaqueToken(guest.recoveryCode)).toBe(true);
    expect(guest.token).not.toBe(guest.recoveryCode);
    expect(guest.expiresAt).toEqual(new Date(START.getTime() + 3600 * 1000));
    expect(await ctx.ratings.getPlayer(guest.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(await ctx.service.authenticateSession(guest.token)).toEqual({
      playerId: guest.playerId,
      provider: 'android_guest',
      expiresAt: guest.expiresAt,
    });
    expect(await ctx.service.getCurrentPlayer(guest.token)).toEqual({
      playerId: guest.playerId,
      rating: 1000,
    });
  });

  it('reuses a recovery code to issue fresh sessions for the same player without resetting rating', async () => {
    const ctx = createContext();
    const guest = await ctx.service.registerAndroidGuest();
    await ctx.ratings.registerPlayer('opponent');
    const applied = await ctx.ratings.applyRatedMatch({
      matchId: 'guest-duel-1',
      rulesetVersion: 1,
      players: { a: guest.playerId, b: 'opponent' },
      outcome: 'B',
      rated: true,
    });
    expect(applied.ok).toBe(true);
    const progress = await ctx.ratings.getPlayer(guest.playerId);
    expect(progress).toEqual({ rating: 984, matchesPlayed: 1 });

    ctx.advance(10);
    const recoveredFirst = await ctx.service.recoverAndroidGuest(guest.recoveryCode);
    ctx.advance(10);
    const recoveredSecond = await ctx.service.recoverAndroidGuest(guest.recoveryCode);

    if (recoveredFirst === null || recoveredSecond === null) throw new Error('expected recovery to succeed');
    expect(recoveredFirst.playerId).toBe(guest.playerId);
    expect(recoveredSecond.playerId).toBe(guest.playerId);
    expect(new Set([guest.token, recoveredFirst.token, recoveredSecond.token]).size).toBe(3);
    expect(recoveredFirst.expiresAt).toEqual(new Date(START.getTime() + (3600 + 10) * 1000));
    expect(recoveredSecond.expiresAt).toEqual(new Date(START.getTime() + (3600 + 20) * 1000));
    for (const token of [guest.token, recoveredFirst.token, recoveredSecond.token]) {
      expect(await ctx.service.authenticateSession(token)).toMatchObject({
        playerId: guest.playerId,
        provider: 'android_guest',
      });
      expect(await ctx.service.getCurrentPlayer(token)).toEqual({
        playerId: guest.playerId,
        rating: 984,
      });
    }
  });

  it('does not treat session tokens as recovery codes or recovery codes as bearer tokens', async () => {
    const ctx = createContext();
    const guest = await ctx.service.registerAndroidGuest();

    expect(await ctx.service.recoverAndroidGuest(guest.token)).toBeNull();
    expect(await ctx.service.authenticateSession(guest.recoveryCode)).toBeNull();
    expect(await ctx.service.getCurrentPlayer(guest.recoveryCode)).toBeNull();
  });

  it.each(['', 'not-a-token', 'x'.repeat(42), `${'A'.repeat(43)}=`, `${'!'.repeat(43)}`])(
    'returns null for malformed credential %j',
    async (credential) => {
      const ctx = createContext();
      const guest = await ctx.service.registerAndroidGuest();

      expect(await ctx.service.recoverAndroidGuest(credential)).toBeNull();
      expect(await ctx.service.authenticateSession(credential)).toBeNull();
      expect(await ctx.service.getCurrentPlayer(credential)).toBeNull();
      expect(await ctx.service.revokeSession(credential)).toBe(false);
      expect(await ctx.service.authenticateSession(guest.token)).not.toBeNull();
    },
  );

  it('returns null for well-formed but unknown tokens and recovery codes', async () => {
    const ctx = createContext();
    const unknown = generateOpaqueToken();

    expect(await ctx.service.recoverAndroidGuest(unknown)).toBeNull();
    expect(await ctx.service.authenticateSession(unknown)).toBeNull();
    expect(await ctx.service.getCurrentPlayer(unknown)).toBeNull();
    expect(await ctx.service.revokeSession(unknown)).toBe(false);
  });

  it('expires sessions strictly at expiresAt while the recovery code can establish a fresh one', async () => {
    const ctx = createContext({ ttlSeconds: 100 });
    const guest = await ctx.service.registerAndroidGuest();

    ctx.advance(100);
    expect(await ctx.service.authenticateSession(guest.token)).toBeNull();
    expect(await ctx.service.getCurrentPlayer(guest.token)).toBeNull();

    const fresh = await ctx.service.recoverAndroidGuest(guest.recoveryCode);
    if (fresh === null) throw new Error('expected fresh recovery session');
    expect(fresh.expiresAt).toEqual(new Date(START.getTime() + 200 * 1000));
    expect(await ctx.service.getCurrentPlayer(fresh.token)).toEqual({
      playerId: guest.playerId,
      rating: 1000,
    });
    expect(await ctx.service.authenticateSession(guest.token)).toBeNull();
  });

  it('revokes only the addressed session and treats repeated revocation as an idempotent false', async () => {
    const ctx = createContext();
    const guest = await ctx.service.registerAndroidGuest();
    const second = await ctx.service.recoverAndroidGuest(guest.recoveryCode);
    if (second === null) throw new Error('expected recovery to succeed');

    expect(await ctx.service.revokeSession(guest.token)).toBe(true);
    expect(await ctx.service.revokeSession(guest.token)).toBe(false);
    expect(await ctx.service.authenticateSession(guest.token)).toBeNull();
    expect(await ctx.service.getCurrentPlayer(guest.token)).toBeNull();
    expect(await ctx.service.getCurrentPlayer(second.token)).toEqual({
      playerId: guest.playerId,
      rating: 1000,
    });
    expect(await ctx.service.revokeSession(second.token)).toBe(true);
    expect(await ctx.service.authenticateSession(second.token)).toBeNull();
  });
});

describe('AuthService configuration', () => {
  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('rejects invalid session TTL %s', (ttl) => {
    const ratings = new InMemoryRatingRepository();
    const repo = new InMemoryAuthRepository(ratings);
    expect(() => new AuthService(repo, ratings, { sessionTtlSeconds: ttl })).toThrow(RangeError);
  });

  it('refuses to create a guest when token and recovery generators collide', async () => {
    const repeated = generateOpaqueToken();
    const ctx = createContext({ tokens: [repeated, repeated], playerIds: ['guest-collision'] });

    await expect(ctx.service.registerAndroidGuest()).rejects.toThrow(RangeError);
    expect(await ctx.ratings.getPlayer('guest-collision')).toBeNull();
  });
});
