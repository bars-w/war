/**
 * Persistence port for internal accounts, opaque sessions and guest recovery
 * codes. Implementations receive only SHA-256 hex digests and timestamps; raw
 * tokens and recovery codes never reach the repository.
 */
export type AuthProvider = 'vk' | 'android_guest';

export interface CreateVkSessionInput {
  readonly vkUserId: number;
  readonly tokenHash: string;
  readonly now: Date;
  readonly expiresAt: Date;
}

export interface CreateVkSessionResult {
  readonly playerId: string;
  /** True only when this call created the VK identity/account link. */
  readonly createdAccount: boolean;
}

export interface CreateGuestAccountInput {
  readonly playerId: string;
  readonly tokenHash: string;
  readonly recoveryCodeHash: string;
  readonly now: Date;
  readonly expiresAt: Date;
}

export interface CreateGuestAccountResult {
  readonly playerId: string;
}

export interface CreateRecoverySessionInput {
  readonly recoveryCodeHash: string;
  readonly tokenHash: string;
  readonly now: Date;
  readonly expiresAt: Date;
}

export interface RecoverySessionResult {
  readonly playerId: string;
}

export interface FindActiveSessionInput {
  readonly tokenHash: string;
  readonly now: Date;
}

export interface ActiveSessionRecord {
  readonly playerId: string;
  readonly provider: AuthProvider;
  readonly expiresAt: Date;
}

export interface RevokeSessionInput {
  readonly tokenHash: string;
  readonly now: Date;
}

export interface AuthRepository {
  /** Finds or creates the VK-linked internal player and stores a session atomically. */
  createVkSession(input: CreateVkSessionInput): Promise<CreateVkSessionResult>;
  /** Creates internal player + rating row, guest account, recovery hash and first session atomically. */
  createGuestAccount(input: CreateGuestAccountInput): Promise<CreateGuestAccountResult>;
  /** Stores a new session for a non-revoked guest recovery hash, or returns null. */
  createRecoverySession(input: CreateRecoverySessionInput): Promise<RecoverySessionResult | null>;
  /** Returns the session only when it is not revoked and expiresAt is strictly after now. */
  findActiveSession(input: FindActiveSessionInput): Promise<ActiveSessionRecord | null>;
  /** Marks a not-yet-revoked session revoked; returns true only for that transition. */
  revokeSession(input: RevokeSessionInput): Promise<boolean>;
}
