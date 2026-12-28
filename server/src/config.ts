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
  /** Expected VK application id, or null when VK sign-in is not configured. */
  readonly vkAppId: number | null;
  /** VK protected key from the app settings, or null when VK sign-in is not configured. */
  readonly vkAppSecret: string | null;
  /** Lifetime of opaque server sessions in seconds. */
  readonly sessionTtlSeconds: number;
  /**
   * Optional application freshness policy for VK launch params. Null disables
   * the policy: official VK docs describe no TTL for the launch signature.
   */
  readonly vkLaunchMaxAgeSeconds: number | null;
}

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 8787;
export const DEFAULT_SESSION_TTL_SECONDS = 2_592_000;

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

function parseOptionalPositiveInteger(name: string, raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const text = raw.trim();
  if (text === '') return null;
  if (!/^[1-9]\d{0,15}$/.test(text)) {
    throw new ConfigError(`${name} must be a positive safe integer`);
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value)) {
    throw new ConfigError(`${name} must be a positive safe integer`);
  }
  return value;
}

function parseSessionTtl(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_SESSION_TTL_SECONDS;
  const text = raw.trim();
  if (text === '') return DEFAULT_SESSION_TTL_SECONDS;
  if (!/^[1-9]\d{0,15}$/.test(text)) {
    throw new ConfigError('SESSION_TTL_SECONDS must be a positive safe integer');
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value > Math.floor(Number.MAX_SAFE_INTEGER / 1000)) {
    throw new ConfigError('SESSION_TTL_SECONDS must be a positive safe integer');
  }
  return value;
}

function parseLaunchMaxAge(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const text = raw.trim();
  if (text === '' || text === '0') return null;
  return parseOptionalPositiveInteger('VK_LAUNCH_MAX_AGE_SECONDS', text);
}

function parseAppSecret(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const value = raw.trim();
  return value === '' ? null : value;
}

/**
 * Reads HOST, PORT, DATABASE_URL, VK_APP_ID, VK_APP_SECRET, SESSION_TTL_SECONDS
 * and VK_LAUNCH_MAX_AGE_SECONDS. Never echoes secret values in errors.
 */
export function loadConfig(env: ServerEnv = process.env): ServerConfig {
  const rawHost = env.HOST;
  const host = rawHost === undefined || rawHost.trim() === '' ? DEFAULT_HOST : rawHost.trim();
  return {
    host,
    port: parsePort(env.PORT),
    databaseUrl: parseDatabaseUrl(env.DATABASE_URL),
    vkAppId: parseOptionalPositiveInteger('VK_APP_ID', env.VK_APP_ID),
    vkAppSecret: parseAppSecret(env.VK_APP_SECRET),
    sessionTtlSeconds: parseSessionTtl(env.SESSION_TTL_SECONDS),
    vkLaunchMaxAgeSeconds: parseLaunchMaxAge(env.VK_LAUNCH_MAX_AGE_SECONDS),
  };
}
