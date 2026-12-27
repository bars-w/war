export interface SaveStoragePort {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}

export interface PlayerProfile {
  readonly id: string;
  readonly displayName: string;
  readonly isGuest: boolean;
}

export interface AuthenticationPort {
  getCurrentPlayer(): Promise<PlayerProfile | null>;
  signIn(): Promise<PlayerProfile | null>;
  signOut(): Promise<void>;
}

export interface LeaderboardEntry {
  readonly playerId: string;
  readonly displayName: string;
  readonly score: number;
  readonly rank?: number;
}

export interface LeaderboardPort {
  submitScore(
    leaderboardId: string,
    score: number,
  ): Promise<{ readonly accepted: boolean; readonly rank?: number }>;
  getEntries(leaderboardId: string, limit?: number): Promise<readonly LeaderboardEntry[]>;
}
