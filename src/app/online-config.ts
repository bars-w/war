/**
 * Build-time configuration of the online mode. The server origin never carries
 * secrets and is validated before it reaches the network layer.
 *
 * Resolution order:
 * 1. Explicit `VITE_ONLINE_SERVER_URL` from the Vite environment (any build).
 * 2. Local development only (`DEV === true` on a loopback host): the default
 *    local server `http://127.0.0.1:8787`.
 * 3. Otherwise the online mode is not configured and the UI says so without
 *    touching offline play.
 */
export const DEFAULT_LOCAL_ONLINE_SERVER_URL = 'http://127.0.0.1:8787';

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export interface OnlineEnvLike {
  readonly VITE_ONLINE_SERVER_URL?: unknown;
  readonly DEV?: unknown;
  readonly PROD?: unknown;
  readonly MODE?: unknown;
}

export interface OnlineLocationLike {
  readonly hostname?: string;
  readonly protocol?: string;
}

export type OnlineConfigSource = 'env' | 'local-dev' | 'none' | 'invalid-env';

export interface OnlineRuntimeConfig {
  /** Normalized http(s) origin, or null when the online mode is not configured. */
  readonly serverUrl: string | null;
  readonly source: OnlineConfigSource;
}

/**
 * Which online transport a platform build may use. Only `own-server` builds
 * may call the game's HTTP/WebSocket backend; Playgama must stay inside its
 * Bridge SDK and never receive an own-server URL.
 */
export type OnlineTransportKind = 'own-server' | 'playgama' | 'none';

/** Normalizes one candidate origin; returns null for invalid or non-origin URLs. */
export function normalizeOnlineServerUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username.length > 0 || url.password.length > 0) return null;
  if (url.pathname !== '' && url.pathname !== '/') return null;
  if (url.search.length > 0 || url.hash.length > 0) return null;
  return url.origin;
}

function isLoopbackHost(hostname: string | undefined): boolean {
  if (typeof hostname !== 'string') return false;
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

/**
 * Resolves the online server origin from the Vite env and the current page
 * location. Pure and deterministic so tests can cover every branch.
 */
export function resolveOnlineServerUrl(
  env: OnlineEnvLike,
  location?: OnlineLocationLike | null,
): OnlineRuntimeConfig {
  const explicit = env.VITE_ONLINE_SERVER_URL;
  if (explicit !== undefined && explicit !== null) {
    if (typeof explicit === 'string' && explicit.trim().length === 0) {
      // An exported-but-empty variable behaves like an unset one.
    } else {
      const normalized = normalizeOnlineServerUrl(explicit);
      if (normalized === null) return { serverUrl: null, source: 'invalid-env' };
      return { serverUrl: normalized, source: 'env' };
    }
  }

  const devBuild = env.DEV === true && env.PROD !== true;
  if (devBuild && isLoopbackHost(location?.hostname) && location?.protocol !== 'file:') {
    return { serverUrl: DEFAULT_LOCAL_ONLINE_SERVER_URL, source: 'local-dev' };
  }
  return { serverUrl: null, source: 'none' };
}

/**
 * Runtime online wiring for WarApp. Non-own-server platforms deliberately get
 * no own-backend dependencies even if VITE_ONLINE_SERVER_URL is present in
 * their build environment.
 */
export function resolveOnlineRuntime(
  transport: OnlineTransportKind | undefined,
  env: OnlineEnvLike,
  location?: OnlineLocationLike | null,
): { readonly serverUrl: string | null } | undefined {
  if ((transport ?? 'own-server') !== 'own-server') return undefined;
  return { serverUrl: resolveOnlineServerUrl(env, location).serverUrl };
}
