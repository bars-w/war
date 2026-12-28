/**
 * Application service for VK/Android sessions. It creates high-entropy opaque
 * credentials, hashes them before persistence, applies TTL/clock policy and
 * composes the auth repository with the existing rating repository for /me.
 */
import { randomUUID } from 'node:crypto';

import { DEFAULT_SESSION_TTL_SECONDS } from '../config';
import type { RatingRepository } from '../rating-repository';
import type { AuthRepository, AuthProvider } from './auth-repository';
import { generateOpaqueToken, hashOpaqueToken, isOpaqueToken, isSha256Hex } from './tokens';
import type { VerifiedVkLaunchParams } from './vk-launch-params';

export interface AuthServiceOptions {
  /** Session lifetime in seconds. Default 30 days. */
  readonly sessionTtlSeconds?: number;
  /** Injectable clock; defaults to the real system clock. */
  readonly now?: () => Date;
  /** Injectable opaque token generator; defaults to 32 CSPRNG bytes. */
  readonly generateToken?: () => string;
  /** Injectable internal guest player id generator; defaults to `guest-<uuid>`. */
  readonly generatePlayerId?: () => string;
}

export interface IssuedSession {
  /** Raw opaque token returned once to the caller. Only its hash is stored. */
  readonly token: string;
  readonly playerId: string;
  readonly expiresAt: Date;
}

export interface IssuedGuestAccount extends IssuedSession {
  /** Raw recovery code returned once; only its hash is stored. */
  readonly recoveryCode: string;
}

export interface AuthenticatedSession {
  readonly playerId: string;
  readonly provider: AuthProvider;
  readonly expiresAt: Date;
}

export interface CurrentPlayer {
  readonly playerId: string;
  readonly rating: number;
}

export class AuthService {
  private readonly sessionTtlSeconds: number;
  private readonly now: () => Date;
  private readonly generateToken: () => string;
  private readonly generatePlayerId: () => string;

  constructor(
    private readonly repository: AuthRepository,
    private readonly ratings: RatingRepository,
    options: AuthServiceOptions = {},
  ) {
    const ttl = options.sessionTtlSeconds ?? DEFAULT_SESSION_TTL_SECONDS;
    if (!Number.isSafeInteger(ttl) || ttl <= 0 || ttl > Math.floor(Number.MAX_SAFE_INTEGER / 1000)) {
      throw new RangeError('sessionTtlSeconds must be a positive safe integer');
    }
    this.sessionTtlSeconds = ttl;
    this.now = options.now ?? (() => new Date());
    this.generateToken = options.generateToken ?? generateOpaqueToken;
    this.generatePlayerId = options.generatePlayerId ?? (() => `guest-${randomUUID()}`);
  }

  private currentTime(): Date {
    const value = this.now();
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
      throw new RangeError('clock returned an invalid Date');
    }
    return new Date(value.getTime());
  }

  private expiryFrom(now: Date): Date {
    return new Date(now.getTime() + this.sessionTtlSeconds * 1000);
  }

  /** Exchanges already-verified VK launch params for our own opaque session. */
  async signInVk(launch: VerifiedVkLaunchParams): Promise<IssuedSession> {
    const now = this.currentTime();
    const token = this.generateToken();
    const expiresAt = this.expiryFrom(now);
    const result = await this.repository.createVkSession({
      vkUserId: launch.vk_user_id,
      tokenHash: hashOpaqueToken(token),
      now,
      expiresAt,
    });
    return { token, playerId: result.playerId, expiresAt };
  }

  /** Creates a fresh Android guest account and returns its token and recovery code once. */
  async registerAndroidGuest(): Promise<IssuedGuestAccount> {
    const now = this.currentTime();
    const token = this.generateToken();
    const recoveryCode = this.generateToken();
    const playerId = this.generatePlayerId();
    const expiresAt = this.expiryFrom(now);
    await this.repository.createGuestAccount({
      playerId,
      tokenHash: hashOpaqueToken(token),
      recoveryCodeHash: hashOpaqueToken(recoveryCode),
      now,
      expiresAt,
    });
    return { token, playerId, recoveryCode, expiresAt };
  }

  /** Issues a new independent session for a valid guest recovery code; the code stays reusable. */
  async recoverAndroidGuest(recoveryCode: string): Promise<IssuedSession | null> {
    if (!isOpaqueToken(recoveryCode)) return null;
    const now = this.currentTime();
    const token = this.generateToken();
    const expiresAt = this.expiryFrom(now);
    const result = await this.repository.createRecoverySession({
      recoveryCodeHash: hashOpaqueToken(recoveryCode),
      tokenHash: hashOpaqueToken(token),
      now,
      expiresAt,
    });
    if (result === null) return null;
    return { token, playerId: result.playerId, expiresAt };
  }

  async authenticateSession(token: string): Promise<AuthenticatedSession | null> {
    if (!isOpaqueToken(token)) return null;
    const active = await this.repository.findActiveSession({
      tokenHash: hashOpaqueToken(token),
      now: this.currentTime(),
    });
    if (active === null) return null;
    return {
      playerId: active.playerId,
      provider: active.provider,
      expiresAt: new Date(active.expiresAt.getTime()),
    };
  }

  /** Resolves a bearer token to the internal player id and its current authoritative rating. */
  async getCurrentPlayer(token: string): Promise<CurrentPlayer | null> {
    const session = await this.authenticateSession(token);
    if (session === null) return null;
    const player = await this.ratings.getPlayer(session.playerId);
    if (player === null) return null;
    return { playerId: session.playerId, rating: player.rating };
  }

  async revokeSession(token: string): Promise<boolean> {
    if (!isOpaqueToken(token)) return false;
    return this.repository.revokeSession({
      tokenHash: hashOpaqueToken(token),
      now: this.currentTime(),
    });
  }

  /**
   * Re-checks an active session by its stored hash without exposing the raw
   * token. Used to invalidate already-issued match tickets after logout/expiry.
   */
  async isSessionActiveHash(sessionTokenHash: string): Promise<boolean> {
    if (!isSha256Hex(sessionTokenHash)) return false;
    const active = await this.repository.findActiveSession({
      tokenHash: sessionTokenHash,
      now: this.currentTime(),
    });
    return active !== null;
  }
}
