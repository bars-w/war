/**
 * In-process implementation of the auth repository for tests and local runs.
 * Only SHA-256 digests are held; raw bearer/recovery secrets never reach this
 * class. Internal players are registered in the injected rating repository.
 */
import type { RatingRepository } from '../rating-repository';
import type {
  ActiveSessionRecord,
  AuthProvider,
  AuthRepository,
  CreateGuestAccountInput,
  CreateGuestAccountResult,
  CreateRecoverySessionInput,
  CreateVkSessionInput,
  CreateVkSessionResult,
  FindActiveSessionInput,
  RecoverySessionResult,
  RevokeSessionInput,
} from './auth-repository';
import {
  assertAuthHash,
  assertInternalPlayerId,
  assertSessionWindow,
  assertValidDate,
  assertVkUserId,
} from './validation';

interface AccountRecord {
  readonly provider: AuthProvider;
}

interface SessionRecord {
  readonly playerId: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  revokedAt: Date | null;
}

interface RecoveryRecord {
  readonly playerId: string;
  readonly createdAt: Date;
  revokedAt: Date | null;
}

type PlayerRegistrar = Pick<RatingRepository, 'registerPlayer'>;

function cloneDate(value: Date): Date {
  return new Date(value.getTime());
}

export class InMemoryAuthRepository implements AuthRepository {
  private readonly accounts = new Map<string, AccountRecord>();
  private readonly vkIdentities = new Map<string, string>();
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly recoveryCodes = new Map<string, RecoveryRecord>();

  constructor(private readonly ratings: PlayerRegistrar) {}

  private assertNewSessionHash(tokenHash: string): void {
    if (this.sessions.has(tokenHash)) {
      throw new Error('Session token hash collision');
    }
  }

  async createVkSession(input: CreateVkSessionInput): Promise<CreateVkSessionResult> {
    assertVkUserId(input.vkUserId);
    assertAuthHash(input.tokenHash, 'tokenHash');
    assertSessionWindow(input.now, input.expiresAt);
    const vkKey = String(input.vkUserId);
    const playerId = `vk-${vkKey}`;
    this.assertNewSessionHash(input.tokenHash);

    let existing = this.vkIdentities.get(vkKey);
    let createdAccount = false;
    if (existing === undefined) {
      const registration = await this.ratings.registerPlayer(playerId);
      if (!registration.ok) {
        throw new Error(`Could not register VK rating player: ${registration.reason}`);
      }
      const raced = this.vkIdentities.get(vkKey);
      if (raced === undefined) {
        if (!this.accounts.has(playerId)) {
          this.accounts.set(playerId, { provider: 'vk' });
        }
        this.vkIdentities.set(vkKey, playerId);
        existing = playerId;
        createdAccount = true;
      } else {
        existing = raced;
      }
    }
    if (this.sessions.has(input.tokenHash)) {
      throw new Error('Session token hash collision');
    }
    this.sessions.set(input.tokenHash, {
      playerId: existing,
      createdAt: cloneDate(input.now),
      expiresAt: cloneDate(input.expiresAt),
      revokedAt: null,
    });
    return { playerId: existing, createdAccount };
  }

  async createGuestAccount(input: CreateGuestAccountInput): Promise<CreateGuestAccountResult> {
    assertInternalPlayerId(input.playerId);
    assertAuthHash(input.tokenHash, 'tokenHash');
    assertAuthHash(input.recoveryCodeHash, 'recoveryCodeHash');
    assertSessionWindow(input.now, input.expiresAt);
    if (input.tokenHash === input.recoveryCodeHash) {
      throw new RangeError('tokenHash and recoveryCodeHash must be different digests');
    }
    if (this.accounts.has(input.playerId)) {
      throw new Error('Guest player id already exists');
    }
    if (this.recoveryCodes.has(input.recoveryCodeHash)) {
      throw new Error('Recovery code hash collision');
    }
    this.assertNewSessionHash(input.tokenHash);

    const registration = await this.ratings.registerPlayer(input.playerId);
    if (!registration.ok) {
      throw new Error(`Could not register guest rating player: ${registration.reason}`);
    }
    if (!registration.created || this.accounts.has(input.playerId)) {
      throw new Error('Guest player id already exists');
    }
    this.accounts.set(input.playerId, { provider: 'android_guest' });
    this.recoveryCodes.set(input.recoveryCodeHash, {
      playerId: input.playerId,
      createdAt: cloneDate(input.now),
      revokedAt: null,
    });
    this.sessions.set(input.tokenHash, {
      playerId: input.playerId,
      createdAt: cloneDate(input.now),
      expiresAt: cloneDate(input.expiresAt),
      revokedAt: null,
    });
    return { playerId: input.playerId };
  }

  createRecoverySession(input: CreateRecoverySessionInput): Promise<RecoverySessionResult | null> {
    assertAuthHash(input.recoveryCodeHash, 'recoveryCodeHash');
    assertAuthHash(input.tokenHash, 'tokenHash');
    assertSessionWindow(input.now, input.expiresAt);
    if (input.tokenHash === input.recoveryCodeHash) {
      throw new RangeError('tokenHash and recoveryCodeHash must be different digests');
    }
    this.assertNewSessionHash(input.tokenHash);

    const recovery = this.recoveryCodes.get(input.recoveryCodeHash);
    if (recovery === undefined || recovery.revokedAt !== null) return Promise.resolve(null);
    const account = this.accounts.get(recovery.playerId);
    if (account === undefined || account.provider !== 'android_guest') return Promise.resolve(null);
    this.sessions.set(input.tokenHash, {
      playerId: recovery.playerId,
      createdAt: cloneDate(input.now),
      expiresAt: cloneDate(input.expiresAt),
      revokedAt: null,
    });
    return Promise.resolve({ playerId: recovery.playerId });
  }

  findActiveSession(input: FindActiveSessionInput): Promise<ActiveSessionRecord | null> {
    assertAuthHash(input.tokenHash, 'tokenHash');
    assertValidDate(input.now, 'now');
    const session = this.sessions.get(input.tokenHash);
    if (
      session === undefined ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= input.now.getTime()
    ) {
      return Promise.resolve(null);
    }
    const account = this.accounts.get(session.playerId);
    if (account === undefined) return Promise.resolve(null);
    return Promise.resolve({
      playerId: session.playerId,
      provider: account.provider,
      expiresAt: cloneDate(session.expiresAt),
    });
  }

  revokeSession(input: RevokeSessionInput): Promise<boolean> {
    assertAuthHash(input.tokenHash, 'tokenHash');
    assertValidDate(input.now, 'now');
    const session = this.sessions.get(input.tokenHash);
    if (session === undefined || session.revokedAt !== null) return Promise.resolve(false);
    session.revokedAt = cloneDate(input.now);
    return Promise.resolve(true);
  }
}
