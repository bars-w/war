/**
 * Recovery-code persistence and in-memory session management for WAR's own
 * auth server (ADR 0004, Android guest and VK providers).
 *
 * Storage contract: only the Android guest `recoveryCode` is persisted, as the
 * raw value under `sector07.online.recovery.v1`. The session token, player id,
 * expiry and VK launch params never touch storage. The port is the synchronous
 * `{getItem,setItem}` shape of the platform storage contract; because it has
 * no `removeItem`, a forgotten code is represented by an empty string.
 *
 * Recovery policy (`restoreOrRegister`):
 * 1. An active Android guest session already held in memory is returned.
 * 2. A stored code is exchanged via `recoverAndroidGuest(code)` unchanged.
 * 3. Only an explicit `invalid_recovery_code` (server answered JSON 400/401)
 *    clears the stored code and registers a fresh guest; that guest's code is
 *    saved before its session is published in memory.
 * 4. Network errors, timeouts, 5xx/503, malformed or non-JSON answers and
 *    storage read failures propagate as OnlineAuthError and keep the stored
 *    code untouched; no new account is created silently.
 * 5. Without a stored code a new guest is registered and its recovery code is
 *    saved. If saving fails, `storage_error` is thrown and no session is kept.
 *
 * Session policy: the opaque token lives only in this instance. `expiresAt` is
 * checked with an injectable millisecond clock and a refresh skew
 * (default 30 s). `ensureSession()` re-recovers/re-registers an Android guest
 * when the session is missing or about to expire. A VK session cannot be
 * refreshed without fresh launch params, so `ensureSession()` throws
 * `reauth_required` after a VK session expires and the UI must call
 * `signInVk(launchParams)` again with new launch params obtained from VK
 * Bridge / the launch URL. VK sign-in never reads or writes recovery storage.
 */
import { OnlineAuthError, type OnlineAuthApi, type AuthSession } from './auth-client';

/** Fixed logical key; the stored value is exactly the Android guest recovery code. */
export const ONLINE_AUTH_RECOVERY_STORAGE_KEY = 'sector07.online.recovery.v1';

/** Skew before `expiresAt` at which a session is treated as no longer usable. */
export const DEFAULT_SESSION_EXPIRY_SKEW_MS = 30_000;

const MAX_RECOVERY_CODE_LENGTH = 8192;

/** Synchronous storage subset compatible with `WebPlatformStorage`. */
export interface OnlineAuthStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function isStoragePort(value: unknown): value is OnlineAuthStorage {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<OnlineAuthStorage>;
  return typeof candidate.getItem === 'function' && typeof candidate.setItem === 'function';
}

/**
 * Persists only the Android guest recovery code under a fixed key.
 * Blank, missing, oversized or non-string values are treated as absent.
 */
export class OnlineAuthSessionStore {
  readonly key: string;
  private readonly storage: OnlineAuthStorage;

  constructor(storage: OnlineAuthStorage, key: string = ONLINE_AUTH_RECOVERY_STORAGE_KEY) {
    if (!isStoragePort(storage) || typeof key !== 'string' || key.length === 0) {
      throw new OnlineAuthError('invalid_request', null);
    }
    this.storage = storage;
    this.key = key;
  }

  /** Returns the stored code (trimmed) or null when absent/corrupt. Never returns a token. */
  readRecoveryCode(): string | null {
    let raw: string | null;
    try {
      raw = this.storage.getItem(this.key);
    } catch {
      throw new OnlineAuthError('storage_error', null);
    }
    if (typeof raw !== 'string') return null;
    const code = raw.trim();
    if (code.length === 0 || code.length > MAX_RECOVERY_CODE_LENGTH) return null;
    return code;
  }

  /** Stores the code verbatim (trimmed reads are only for tolerance of old/corrupt data). */
  saveRecoveryCode(recoveryCode: string): void {
    if (
      typeof recoveryCode !== 'string' ||
      recoveryCode.length === 0 ||
      recoveryCode.length > MAX_RECOVERY_CODE_LENGTH ||
      recoveryCode.trim().length === 0
    ) {
      throw new OnlineAuthError('invalid_request', null);
    }
    try {
      this.storage.setItem(this.key, recoveryCode);
    } catch {
      throw new OnlineAuthError('storage_error', null);
    }
  }

  /** Forgets the code by writing an empty string (the port has no removeItem). */
  clearRecoveryCode(): void {
    try {
      this.storage.setItem(this.key, '');
    } catch {
      throw new OnlineAuthError('storage_error', null);
    }
  }
}

export type OnlineIdentityProvider = 'android_guest' | 'vk';

export interface OnlineIdentityOptions {
  readonly auth: OnlineAuthApi;
  /** Synchronous storage port, e.g. the platform storage adapter. */
  readonly storage: OnlineAuthStorage;
  /** Injectable clock in epoch milliseconds; defaults to `Date.now`. */
  readonly now?: () => number;
  /** Sessions expiring within this many milliseconds are treated as expired. */
  readonly expirySkewMs?: number;
}

/**
 * In-memory session manager for Android guest and VK identities.
 * It does not know about tickets, matchmaking or UI; callers read
 * `currentSession()?.token` and hand it to `HttpMatchTicketProvider`.
 */
export class OnlineIdentity {
  private readonly auth: OnlineAuthApi;
  private readonly sessionStore: OnlineAuthSessionStore;
  private readonly now: () => number;
  private readonly expirySkewMs: number;
  private session: AuthSession | null = null;
  private providerKind: OnlineIdentityProvider | null = null;

  constructor(options: OnlineIdentityOptions) {
    if (typeof options.auth !== 'object' || options.auth === null) {
      throw new OnlineAuthError('invalid_request', null);
    }
    this.auth = options.auth;
    this.sessionStore = new OnlineAuthSessionStore(options.storage);
    const expirySkewMs = options.expirySkewMs ?? DEFAULT_SESSION_EXPIRY_SKEW_MS;
    if (typeof expirySkewMs !== 'number' || !Number.isFinite(expirySkewMs) || expirySkewMs < 0) {
      throw new OnlineAuthError('invalid_request', null);
    }
    this.expirySkewMs = expirySkewMs;
    this.now = options.now ?? (() => Date.now());
  }

  /** Provider of the current or most recent session in this instance, if any. */
  currentProvider(): OnlineIdentityProvider | null {
    return this.providerKind;
  }

  /** Recovery-code store used for the Android guest identity. */
  recoveryStore(): OnlineAuthSessionStore {
    return this.sessionStore;
  }

  /**
   * Returns the live in-memory session, or null when there is none or it is
   * within `expirySkewMs` of `expiresAt`. An expired token is dropped from
   * memory; the provider kind is retained so VK expiry can request re-auth.
   */
  currentSession(): AuthSession | null {
    const session = this.session;
    if (session === null) return null;
    const expiresAtMs = Date.parse(session.expiresAt);
    if (!Number.isFinite(expiresAtMs) || expiresAtMs - this.clockNow() <= this.expirySkewMs) {
      this.session = null;
      return null;
    }
    return session;
  }

  /**
   * Returns a usable Android guest session:
   * - an already active guest session (no extra request),
   * - a recovered session for the stored recovery code,
   * - or a newly registered guest whose recovery code is persisted first.
   * Calls `signInVk` -> `restoreOrRegister` explicitly to switch a VK-bound
   * manager to a guest identity.
   */
  async restoreOrRegister(): Promise<AuthSession> {
    if (this.providerKind !== 'vk') {
      const active = this.currentSession();
      if (active !== null) return active;
    }

    const recoveryCode = this.sessionStore.readRecoveryCode();
    if (recoveryCode !== null) {
      try {
        const recovered = await this.auth.recoverAndroidGuest(recoveryCode);
        return this.publish('android_guest', recovered);
      } catch (error) {
        if (!(error instanceof OnlineAuthError) || error.code !== 'invalid_recovery_code') {
          throw error;
        }
        // Explicit server rejection of the code (JSON 400/401): forget it and
        // fall through to registering a new guest by policy.
        this.sessionStore.clearRecoveryCode();
      }
    }

    const guest = await this.auth.registerAndroidGuest();
    this.sessionStore.saveRecoveryCode(guest.recoveryCode);
    // publish() rebuilds the object, so recoveryCode is never kept in memory.
    return this.publish('android_guest', guest);
  }

  /**
   * Ensures a usable session: returns the active one, re-recover/registers for
   * the Android guest provider, and throws `reauth_required` for VK because a
   * new session needs fresh launch params supplied by the UI via `signInVk`.
   */
  async ensureSession(): Promise<AuthSession> {
    const active = this.currentSession();
    if (active !== null) return active;
    if (this.providerKind === 'vk') throw new OnlineAuthError('reauth_required', null);
    return this.restoreOrRegister();
  }

  /**
   * Exchanges VK launch params for a session held only in memory. On failure
   * the previous session (if any) is left untouched; recovery storage is
   * neither read nor written.
   */
  async signInVk(launchParams: string | Readonly<Record<string, string>>): Promise<AuthSession> {
    const session = await this.auth.signInVk(launchParams);
    return this.publish('vk', session);
  }

  /**
   * Revokes the current token on the server (best effort; 204 and 401 are
   * both safe per `OnlineAuthClient.logout`) and forgets the local identity:
   * memory is cleared and the stored recovery code is erased. A network error
   * is rethrown after cleanup so the UI can report that the server was not
   * reached; local state is already signed out either way.
   */
  async logoutAndForget(): Promise<void> {
    const token = this.session?.token ?? null;
    this.session = null;
    this.providerKind = null;

    let serverFailure: OnlineAuthError | null = null;
    if (token !== null) {
      try {
        await this.auth.logout(token);
      } catch (error) {
        serverFailure = error instanceof OnlineAuthError ? error : new OnlineAuthError('network_error', null);
      }
    }

    let storageFailure: OnlineAuthError | null = null;
    try {
      this.sessionStore.clearRecoveryCode();
    } catch (error) {
      storageFailure = error instanceof OnlineAuthError ? error : new OnlineAuthError('storage_error', null);
    }

    if (serverFailure !== null) throw serverFailure;
    if (storageFailure !== null) throw storageFailure;
  }

  private publish(provider: OnlineIdentityProvider, session: AuthSession): AuthSession {
    const sanitized: AuthSession = {
      token: session.token,
      playerId: session.playerId,
      expiresAt: session.expiresAt,
    };
    this.session = sanitized;
    this.providerKind = provider;
    return sanitized;
  }

  private clockNow(): number {
    const value = this.now();
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new OnlineAuthError('invalid_request', null);
    }
    return value;
  }
}
