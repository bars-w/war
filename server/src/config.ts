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
  /**
   * Exact browser Origins allowed for HTTP CORS and WebSocket upgrades.
   * Empty means browser cross-origin access is disabled (no CORS headers and
   * no browser WebSocket Origin accepted); requests without Origin still work.
   */
  readonly corsAllowedOrigins: readonly string[];
  /** VK Games vote payments callbacks are enabled only when this flag and all VK payment config are present. */
  readonly vkPaymentsEnabled: boolean;
  /** Path to the server-side VK payments catalog JSON, or null when not configured. */
  readonly vkPaymentsCatalogFile: string | null;
  /** URL prefix for VK payment callback routes (default `/vk/payments`). */
  readonly vkPaymentsPathPrefix: string;
}

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 8787;
export const DEFAULT_SESSION_TTL_SECONDS = 2_592_000;

/** Local Vite/web development origins only. Production must set CORS_ALLOWED_ORIGINS explicitly. */
export const DEFAULT_CORS_ALLOWED_ORIGINS: readonly string[] = Object.freeze([
  'http://127.0.0.1:4173',
  'http://localhost:4173',
  'http://127.0.0.1:4174',
  'http://localhost:4174',
]);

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

function parseVkPaymentsEnabled(raw: string | undefined): boolean {
  if (raw === undefined) return false;
  const text = raw.trim().toLowerCase();
  if (text === '' || text === 'false' || text === '0') return false;
  if (text === 'true' || text === '1') return true;
  throw new ConfigError('VK_PAYMENTS_ENABLED must be true or false');
}

function parseVkPaymentsCatalogFile(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const value = raw.trim();
  if (value === '') return null;
  if (value.length > 4096 || value.includes('\0') || value.includes('\r') || value.includes('\n')) {
    throw new ConfigError('VK_PAYMENTS_CATALOG_FILE must be a valid file path');
  }
  return value;
}

function parseVkPaymentsPathPrefix(raw: string | undefined): string {
  if (raw === undefined || raw.trim() === '') return '/vk/payments';
  const value = raw.trim();
  if (
    !/^\/[A-Za-z0-9/_-]{1,120}$/.test(value) ||
    value === '/' ||
    value.endsWith('/') ||
    value.includes('//') ||
    value.split('/').includes('..')
  ) {
    throw new ConfigError('VK_PAYMENTS_PATH_PREFIX must be an absolute URL prefix without a trailing slash');
  }
  return value;
}

const EXACT_ORIGIN_PATTERN = /^https?:\/\/(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9.-]+)(?::\d{1,5})?$/i;
const CORS_ERROR_MESSAGE =
  'CORS_ALLOWED_ORIGINS must be a comma-separated list of exact http(s) origins without paths, credentials, queries, fragments or wildcards';

function parseCorsAllowedOrigins(raw: string | undefined): readonly string[] {
  if (raw === undefined) return [...DEFAULT_CORS_ALLOWED_ORIGINS];
  if (raw.trim() === '') return [];
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw.split(',')) {
    const candidate = entry.trim();
    if (candidate === '' || !EXACT_ORIGIN_PATTERN.test(candidate)) {
      throw new ConfigError(CORS_ERROR_MESSAGE);
    }
    let origin: string;
    try {
      const url = new URL(candidate);
      origin = url.origin;
    } catch {
      throw new ConfigError(CORS_ERROR_MESSAGE);
    }
    if (origin === 'null' || !origin.startsWith('http')) {
      throw new ConfigError(CORS_ERROR_MESSAGE);
    }
    if (!seen.has(origin)) {
      seen.add(origin);
      normalized.push(origin);
    }
  }
  return Object.freeze(normalized);
}

/**
 * Reads HOST, PORT, DATABASE_URL, VK_APP_ID, VK_APP_SECRET, SESSION_TTL_SECONDS,
 * VK_LAUNCH_MAX_AGE_SECONDS, CORS_ALLOWED_ORIGINS, VK_PAYMENTS_ENABLED,
 * VK_PAYMENTS_CATALOG_FILE and VK_PAYMENTS_PATH_PREFIX. Never echoes secret
 * values or rejected origin/catalog data in errors.
 */
export function loadConfig(env: ServerEnv = process.env): ServerConfig {
  const rawHost = env.HOST;
  const host = rawHost === undefined || rawHost.trim() === '' ? DEFAULT_HOST : rawHost.trim();
  const vkAppId = parseOptionalPositiveInteger('VK_APP_ID', env.VK_APP_ID);
  const vkAppSecret = parseAppSecret(env.VK_APP_SECRET);
  const vkPaymentsEnabled = parseVkPaymentsEnabled(env.VK_PAYMENTS_ENABLED);
  const vkPaymentsCatalogFile = parseVkPaymentsCatalogFile(env.VK_PAYMENTS_CATALOG_FILE);
  const vkPaymentsPathPrefix = parseVkPaymentsPathPrefix(env.VK_PAYMENTS_PATH_PREFIX);
  if (vkPaymentsEnabled && (vkAppId === null || vkAppSecret === null || vkPaymentsCatalogFile === null)) {
    throw new ConfigError(
      'VK_PAYMENTS_ENABLED requires VK_APP_ID, VK_APP_SECRET and VK_PAYMENTS_CATALOG_FILE',
    );
  }
  return {
    host,
    port: parsePort(env.PORT),
    databaseUrl: parseDatabaseUrl(env.DATABASE_URL),
    vkAppId,
    vkAppSecret,
    sessionTtlSeconds: parseSessionTtl(env.SESSION_TTL_SECONDS),
    vkLaunchMaxAgeSeconds: parseLaunchMaxAge(env.VK_LAUNCH_MAX_AGE_SECONDS),
    corsAllowedOrigins: parseCorsAllowedOrigins(env.CORS_ALLOWED_ORIGINS),
    vkPaymentsEnabled,
    vkPaymentsCatalogFile,
    vkPaymentsPathPrefix,
  };
}
