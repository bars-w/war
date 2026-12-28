/**
 * Explicit environment configuration for the server skeleton.
 * No secrets are defaulted or logged; HOST defaults to loopback and
 * DATABASE_URL is optional here only until a real operation needs storage.
 */
export type ServerEnv = Readonly<Record<string, string | undefined>>;

export interface ServerConfig {
  readonly host: string;
  readonly port: number;
  /** PostgreSQL connection string, or null when the process runs without storage. */
  readonly databaseUrl: string | null;
}

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 8787;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_PORT;
  const text = raw.trim();
  if (text === '') return DEFAULT_PORT;
  if (!/^\d+$/.test(text)) {
    throw new ConfigError('PORT must be an integer between 0 and 65535');
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 0 || value > 65535) {
    throw new ConfigError('PORT must be an integer between 0 and 65535');
  }
  return value;
}

function parseDatabaseUrl(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const value = raw.trim();
  if (value === '') return null;
  if (!value.startsWith('postgres://') && !value.startsWith('postgresql://')) {
    throw new ConfigError('DATABASE_URL must start with postgres:// or postgresql://');
  }
  return value;
}

/** Reads only HOST, PORT and DATABASE_URL. Never echoes DATABASE_URL in errors. */
export function loadConfig(env: ServerEnv = process.env): ServerConfig {
  const rawHost = env.HOST;
  const host = rawHost === undefined || rawHost.trim() === '' ? DEFAULT_HOST : rawHost.trim();
  return {
    host,
    port: parsePort(env.PORT),
    databaseUrl: parseDatabaseUrl(env.DATABASE_URL),
  };
}
