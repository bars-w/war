import type { AuthenticationPort, PlayerProfile } from '../contracts/player';

/** Guest-first identity boundary. A missing optional auth backend is never an error. */
export class AuthenticationService {
  private readonly port: AuthenticationPort | undefined;

  constructor(port: AuthenticationPort | undefined) {
    this.port = port;
  }

  async current(): Promise<PlayerProfile | null> {
    if (!this.port) return null;
    try {
      return await this.port.getCurrentPlayer();
    } catch {
      return null;
    }
  }

  async signIn(): Promise<PlayerProfile | null> {
    if (!this.port) return null;
    try {
      return await this.port.signIn();
    } catch {
      return null;
    }
  }

  async signOut(): Promise<void> {
    if (!this.port) return;
    try {
      await this.port.signOut();
    } catch {
      // A failed sign-out leaves the current local session untouched; callers can retry.
    }
  }
}
