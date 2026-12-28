/**
 * Own-server composition for the web and VK artifacts.
 *
 * This is the only app module that reaches the authoritative HTTP/WebSocket
 * backend. The Vite `@online` alias points here for non-Playgama builds, so
 * neither guest auth, tickets, WebSocket transport nor the own-server
 * controller can enter the Playgama bundle.
 */
import { resolveOnlineServerUrl, type OnlineEnvLike, type OnlineLocationLike } from './online-config';
import { OnlineController } from './online-controller';
import type { CreateWarOnline, OnlineDriverCreateOptions, WarOnlineDriver } from './online-types';

export interface OwnServerOnlineEnvironment {
  readonly env: OnlineEnvLike;
  readonly location?: OnlineLocationLike | null;
}

/** Resolves the server origin once and composes the existing OnlineController. */
export function createOwnServerOnline(
  options: OnlineDriverCreateOptions,
  environment: OwnServerOnlineEnvironment = {
    env: import.meta.env,
    location: typeof window === 'undefined' ? null : window.location,
  },
): WarOnlineDriver {
  const { serverUrl } = resolveOnlineServerUrl(environment.env, environment.location);
  return new OnlineController({
    serverUrl,
    storage: options.storage,
    host: options.host,
    ...(options.vkLaunchParams !== undefined ? { vkLaunchParams: options.vkLaunchParams } : {}),
  });
}

/** Build-time entry selected for web/VK through the `@online` Vite alias. */
export const createWarOnline: CreateWarOnline = (options) => createOwnServerOnline(options);
